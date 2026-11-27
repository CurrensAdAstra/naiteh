//! Task overview IPC command — see vault/wiki/ipc-api.md ("Tasks").
//!
//! Lists every GFM task item in `notes/` and `journal/`. The file list and
//! titles come from the in-memory index (like `search_text`); parsed tasks
//! come from a task-only cache (`services::tasks::TaskCache`, keyed by
//! path + mtime + size) that keeps no file text, so it does not fill the
//! search `ContentCache` (ADR 0005) or share its lock.
//! Read-only; takes no renderer-supplied paths.

use std::path::PathBuf;

use crate::domain::{AppError, TaskItem, TaskList};
use crate::services::config;
use crate::services::fs as fsx;
use crate::services::index::{TagIndex, TagSnapshot};
use crate::services::session::{require_session, ActiveSession};
use crate::services::tasks::TaskCache;

/// Most items one listing returns; beyond it the list is `truncated`.
pub const MAX_TASKS: usize = 5000;

#[tauri::command]
pub async fn tasks_list(
    active: tauri::State<'_, ActiveSession>,
    index: tauri::State<'_, TagIndex>,
) -> Result<TaskList, AppError> {
    require_session(&active)?;
    let index = index.inner().clone();
    fsx::run_blocking(move || {
        let vault_root = config::current_vault_root()?;
        let snap = index.get_or_build(&vault_root)?;
        Ok(index.with_tasks(&vault_root, |cache| {
            let list = collect_tasks(&snap, cache, MAX_TASKS);
            let live: std::collections::HashSet<&str> = snap
                .notes
                .iter()
                .map(|d| d.meta.rel_path.as_str())
                .collect();
            cache.retain(|rel| live.contains(rel));
            list
        }))
    })
    .await
}

/// Every task in the snapshot's documents, in `rel_path` then line order,
/// at most `cap` items.
fn collect_tasks(snap: &TagSnapshot, cache: &mut TaskCache, cap: usize) -> TaskList {
    let mut docs: Vec<_> = snap.notes.iter().collect();
    docs.sort_by(|a, b| a.meta.rel_path.cmp(&b.meta.rel_path));
    let mut items = Vec::new();
    for doc in docs {
        // A file deleted since the index was built is skipped.
        let Some(tasks) = cache.get(&doc.meta.rel_path, &PathBuf::from(&doc.meta.path)) else {
            continue;
        };
        for t in tasks.iter() {
            if items.len() >= cap {
                return TaskList {
                    items,
                    truncated: true,
                };
            }
            items.push(TaskItem {
                rel_path: doc.meta.rel_path.clone(),
                title: doc.meta.title.clone(),
                line: t.line,
                text: t.text.clone(),
                done: t.done,
                due: t.due.clone(),
            });
        }
    }
    TaskList {
        items,
        truncated: false,
    }
}

#[cfg(test)]
fn tasks_list_impl(vault_root: &std::path::Path, cap: usize) -> Result<TaskList, AppError> {
    let snap = TagIndex::default().get_or_build(vault_root)?;
    Ok(collect_tasks(&snap, &mut TaskCache::default(), cap))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::fs as fsx;
    use tempfile::tempdir;

    fn summary(list: &TaskList) -> Vec<(&str, u32, &str, bool)> {
        list.items
            .iter()
            .map(|t| (t.rel_path.as_str(), t.line, t.text.as_str(), t.done))
            .collect()
    }

    #[test]
    fn open_and_done_items_of_a_note_are_listed() {
        let v = tempdir().unwrap();
        fsx::atomic_write(
            &v.path().join("notes/a.md"),
            b"# A\n\n- [ ] buy milk\n- [x] call mom\n",
        )
        .unwrap();
        let list = tasks_list_impl(v.path(), MAX_TASKS).unwrap();
        assert!(!list.truncated);
        assert_eq!(
            list.items,
            vec![
                TaskItem {
                    rel_path: "notes/a.md".into(),
                    title: "A".into(),
                    line: 3,
                    text: "buy milk".into(),
                    done: false,
                    due: None,
                },
                TaskItem {
                    rel_path: "notes/a.md".into(),
                    title: "A".into(),
                    line: 4,
                    text: "call mom".into(),
                    done: true,
                    due: None,
                },
            ]
        );
    }

    #[test]
    fn notes_and_journal_are_listed_in_path_then_line_order() {
        let v = tempdir().unwrap();
        fsx::atomic_write(&v.path().join("notes/b.md"), b"- [ ] b one\n- [ ] b two\n").unwrap();
        fsx::atomic_write(&v.path().join("notes/a.md"), b"x\n- [x] a done\n").unwrap();
        fsx::atomic_write(&v.path().join("notes/sub/c.md"), b"- [ ] nested\n").unwrap();
        fsx::atomic_write(
            &v.path().join("journal/2026/11/2026-11-27.md"),
            b"# 2026-11-27\n- [ ] stretch @2026-11-27\n",
        )
        .unwrap();
        let list = tasks_list_impl(v.path(), MAX_TASKS).unwrap();
        assert_eq!(
            summary(&list),
            vec![
                (
                    "journal/2026/11/2026-11-27.md",
                    2,
                    "stretch @2026-11-27",
                    false
                ),
                ("notes/a.md", 2, "a done", true),
                ("notes/b.md", 1, "b one", false),
                ("notes/b.md", 2, "b two", false),
                ("notes/sub/c.md", 1, "nested", false),
            ]
        );
        assert_eq!(list.items[0].due.as_deref(), Some("2026-11-27"));
        assert!(!list.truncated);
    }

    #[test]
    fn titles_come_from_the_index() {
        let v = tempdir().unwrap();
        fsx::atomic_write(
            &v.path().join("notes/fm.md"),
            b"---\ntitle: \"From FM\"\n---\n- [ ] t\n",
        )
        .unwrap();
        fsx::atomic_write(&v.path().join("notes/raw.md"), b"- [ ] r\n").unwrap();
        let list = tasks_list_impl(v.path(), MAX_TASKS).unwrap();
        let titles: Vec<(&str, u32, &str)> = list
            .items
            .iter()
            .map(|t| (t.rel_path.as_str(), t.line, t.title.as_str()))
            .collect();
        assert_eq!(
            titles,
            vec![("notes/fm.md", 4, "From FM"), ("notes/raw.md", 1, "raw")]
        );
    }

    #[test]
    fn fenced_only_task_yields_no_item_for_that_note() {
        let v = tempdir().unwrap();
        fsx::atomic_write(&v.path().join("notes/code.md"), b"```\n- [ ] x\n```\n").unwrap();
        fsx::atomic_write(&v.path().join("notes/real.md"), b"- [ ] y\n").unwrap();
        let list = tasks_list_impl(v.path(), MAX_TASKS).unwrap();
        assert_eq!(summary(&list), vec![("notes/real.md", 1, "y", false)]);
    }

    #[test]
    fn cap_cuts_off_in_order_and_marks_truncated() {
        let v = tempdir().unwrap();
        fsx::atomic_write(&v.path().join("notes/a.md"), b"- [ ] 1\n- [ ] 2\n").unwrap();
        fsx::atomic_write(&v.path().join("notes/b.md"), b"- [ ] 3\n- [ ] 4\n").unwrap();
        let list = tasks_list_impl(v.path(), 3).unwrap();
        assert!(list.truncated);
        assert_eq!(
            summary(&list),
            vec![
                ("notes/a.md", 1, "1", false),
                ("notes/a.md", 2, "2", false),
                ("notes/b.md", 1, "3", false),
            ]
        );
    }

    #[test]
    fn exactly_cap_items_is_not_truncated() {
        let v = tempdir().unwrap();
        fsx::atomic_write(&v.path().join("notes/a.md"), b"- [ ] 1\n- [ ] 2\n- [ ] 3\n").unwrap();
        let list = tasks_list_impl(v.path(), 3).unwrap();
        assert_eq!(list.items.len(), 3);
        assert!(!list.truncated);
    }

    #[test]
    fn max_tasks_cap_is_5000_and_5001_items_truncate() {
        assert_eq!(MAX_TASKS, 5000);
        let v = tempdir().unwrap();
        let body: String = (0..5001).map(|i| format!("- [ ] t{i}\n")).collect();
        fsx::atomic_write(&v.path().join("notes/many.md"), body.as_bytes()).unwrap();
        let list = tasks_list_impl(v.path(), MAX_TASKS).unwrap();
        assert_eq!(list.items.len(), 5000);
        assert!(list.truncated);
        assert_eq!(list.items[4999].text, "t4999");
    }

    #[test]
    fn listing_does_not_modify_files() {
        let v = tempdir().unwrap();
        let path = v.path().join("notes/a.md");
        fsx::atomic_write(&path, b"- [ ] keep\n").unwrap();
        let before = std::fs::metadata(&path).unwrap().modified().unwrap();
        let list = tasks_list_impl(v.path(), MAX_TASKS).unwrap();
        assert_eq!(list.items.len(), 1);
        assert_eq!(std::fs::read(&path).unwrap(), b"- [ ] keep\n");
        assert_eq!(
            std::fs::metadata(&path).unwrap().modified().unwrap(),
            before
        );
    }

    #[test]
    fn task_cache_rereads_only_changed_files() {
        let v = tempdir().unwrap();
        fsx::atomic_write(&v.path().join("notes/a.md"), b"- [ ] a\n").unwrap();
        fsx::atomic_write(&v.path().join("notes/b.md"), b"prose only\n").unwrap();
        let index = TagIndex::default();
        let mut cache = TaskCache::default();
        let snap = index.get_or_build(v.path()).unwrap();
        assert_eq!(collect_tasks(&snap, &mut cache, MAX_TASKS).items.len(), 1);
        assert_eq!(cache.reads(), 2);
        assert_eq!(collect_tasks(&snap, &mut cache, MAX_TASKS).items.len(), 1);
        assert_eq!(cache.reads(), 2, "unchanged files come from memory");
        fsx::atomic_write(&v.path().join("notes/b.md"), b"- [x] now a task\n").unwrap();
        let list = collect_tasks(&snap, &mut cache, MAX_TASKS);
        assert_eq!(cache.reads(), 3, "only the changed file is re-read");
        assert_eq!(list.items.len(), 2);
        assert!(list.items[1].done);
    }

    #[test]
    fn camel_case_serialization() {
        let list = TaskList {
            items: vec![TaskItem {
                rel_path: "notes/a.md".into(),
                title: "A".into(),
                line: 3,
                text: "x".into(),
                done: false,
                due: None,
            }],
            truncated: false,
        };
        let json = serde_json::to_string(&list).unwrap();
        assert!(json.contains("\"relPath\":\"notes/a.md\""));
        assert!(json.contains("\"due\":null"));
        assert!(json.contains("\"truncated\":false"));
    }
}
