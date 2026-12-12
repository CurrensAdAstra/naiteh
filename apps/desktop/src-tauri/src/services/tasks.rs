//! GFM task-item parser for the task overview — see vault/wiki/ipc-api.md
//! ("Tasks") and openspec/changes/home-dashboard/design.md §1.
//!
//! Pure and line-based: no I/O. The marker set matches
//! `apps/desktop/src/lib/markdownTasks.ts`.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::SystemTime;

/// Longest task text returned (in chars); longer text is cut, no ellipsis.
pub const TEXT_MAX_CHARS: usize = 300;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedTask {
    /// 1-based line over the whole file text, front matter included.
    pub line: u32,
    pub text: String,
    pub done: bool,
    pub due: Option<String>,
}

/// Every task item in `text`, outside fenced code blocks, in line order.
pub fn parse_tasks(text: &str) -> Vec<ParsedTask> {
    let mut out = Vec::new();
    // Open fence: (char, length, indent columns).
    let mut fence: Option<(char, usize, usize)> = None;
    for (idx, raw) in text.lines().enumerate() {
        let line = raw.strip_suffix('\r').unwrap_or(raw);
        if let Some((ch, len, open_indent)) = fence {
            if let Some((c, n, rest, indent)) = fence_marker(line) {
                if c == ch
                    && n >= len
                    && indent <= closer_limit(open_indent)
                    && blank_trim(rest).is_empty()
                {
                    fence = None;
                }
            }
            continue;
        }
        if let Some((c, n, info, indent)) = fence_marker(line) {
            // A backtick fence's info string cannot contain a backtick, so
            // "```npm i```" is inline code, not a fence (CommonMark).
            if !(c == '`' && info.contains('`')) {
                fence = Some((c, n, indent));
                continue;
            }
        }
        if let Some((done, body)) = task_body(line) {
            let body = blank_trim(body);
            out.push(ParsedTask {
                line: (idx + 1) as u32,
                text: body.chars().take(TEXT_MAX_CHARS).collect(),
                done,
                due: due_date(body),
            });
        }
    }
    out
}

/// Trim spaces and tabs only — the same rule as the frontend twin
/// (`features/home/taskParse.ts`), so both sides agree on a task's text.
fn blank_trim(s: &str) -> &str {
    s.trim_matches([' ', '\t'])
}

/// A code fence opener/closer: any spaces or tabs, then 3+ backticks or
/// tildes. Any indent (not CommonMark's 0–3) so a fence nested in a list
/// item is seen; the cost is that an indented code block starting with
/// ```` ``` ```` also opens one.
/// Deepest indent (columns) a closer may have. An opener indented 0–3 is
/// top-level, so its closer is too (0–3, so an indented "```" inside the
/// block is content). A deeper opener sits in a list item whose column we
/// don't track: allow 3 columns past the opener. Same rule in
/// `features/home/taskParse.ts`.
fn closer_limit(open_indent: usize) -> usize {
    if open_indent <= 3 {
        3
    } else {
        open_indent + 3
    }
}

/// Returns `(char, run length, rest, indent columns)`; a tab counts as 4.
fn fence_marker(line: &str) -> Option<(char, usize, &str, usize)> {
    let rest = line.trim_start_matches([' ', '\t']);
    let indent = line[..line.len() - rest.len()]
        .chars()
        .map(|c| if c == '\t' { 4 } else { 1 })
        .sum();
    let ch = rest.chars().next().filter(|c| *c == '`' || *c == '~')?;
    let n = rest.len() - rest.trim_start_matches(ch).len();
    (n >= 3).then(|| (ch, n, &rest[n..], indent))
}

/// `<indent><marker><gap>[ ]<gap><text>` → (done, text). Same marker set
/// as `lib/markdownTasks.ts`: `-`, `*`, `+`, or 1–9 digits then `.`/`)`.
fn task_body(line: &str) -> Option<(bool, &str)> {
    let s = line.trim_start_matches([' ', '\t']);
    let digits = s.len() - s.trim_start_matches(|c: char| c.is_ascii_digit()).len();
    let s = if digits > 0 {
        if digits > 9 {
            return None;
        }
        s[digits..].strip_prefix(['.', ')'])?
    } else {
        s.strip_prefix(['-', '*', '+'])?
    };
    let after_gap = s.trim_start_matches([' ', '\t']);
    if after_gap.len() == s.len() {
        return None;
    }
    let mut chars = after_gap.chars();
    if chars.next() != Some('[') {
        return None;
    }
    let done = match chars.next()? {
        ' ' => false,
        'x' | 'X' => true,
        _ => return None,
    };
    if chars.next() != Some(']') {
        return None;
    }
    let rest = chars.as_str();
    let body = rest.trim_start_matches([' ', '\t']);
    if body.len() == rest.len() || blank_trim(body).is_empty() {
        return None;
    }
    Some((done, body))
}

/// First valid `@YYYY-MM-DD` or `📅 YYYY-MM-DD` in `text`.
fn due_date(text: &str) -> Option<String> {
    for (i, c) in text.char_indices() {
        let candidate = match c {
            '@' => &text[i + 1..],
            '📅' => text[i + c.len_utf8()..].trim_start_matches([' ', '\t']),
            _ => continue,
        };
        if let Some(date) = candidate.get(..10) {
            let boundary = candidate[10..]
                .chars()
                .next()
                .is_none_or(|n| !n.is_alphanumeric());
            let shape = date.bytes().enumerate().all(|(k, b)| {
                if k == 4 || k == 7 {
                    b == b'-'
                } else {
                    b.is_ascii_digit()
                }
            });
            if boundary && shape && chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d").is_ok() {
                return Some(date.to_string());
            }
        }
    }
    None
}

/// Parsed tasks per file for one vault, keyed by `(rel_path, mtime, size)`
/// like the search `ContentCache`, but holding only the parsed items —
/// never the file text — so the task overview costs memory in proportion
/// to the tasks, not the vault. In memory only.
#[derive(Default)]
pub struct TaskCache {
    pub(crate) vault: Option<PathBuf>,
    entries: HashMap<String, TaskEntry>,
    /// Files read from disk (cache misses) since creation; for tests.
    reads: u64,
}

struct TaskEntry {
    mtime: Option<SystemTime>,
    size: u64,
    tasks: Arc<Vec<ParsedTask>>,
}

impl TaskCache {
    /// Tasks of `abs` (vault-relative `rel_path`), from memory when its
    /// mtime and size are unchanged, else parsed from a fresh read. `None`
    /// (and the entry dropped) when the file can't be read.
    pub fn get(&mut self, rel_path: &str, abs: &Path) -> Option<Arc<Vec<ParsedTask>>> {
        let Ok(md) = std::fs::metadata(abs) else {
            self.entries.remove(rel_path);
            return None;
        };
        let (mtime, size) = (md.modified().ok(), md.len());
        if let Some(e) = self.entries.get(rel_path) {
            if e.mtime == mtime && e.size == size && mtime.is_some() {
                return Some(e.tasks.clone());
            }
        }
        self.reads += 1;
        let Ok(text) = std::fs::read_to_string(abs) else {
            self.entries.remove(rel_path);
            return None;
        };
        // Cheap pre-check: no `[` means no task box.
        let tasks = Arc::new(if text.contains('[') {
            parse_tasks(&text)
        } else {
            Vec::new()
        });
        self.entries.insert(
            rel_path.to_string(),
            TaskEntry {
                mtime,
                size,
                tasks: tasks.clone(),
            },
        );
        Some(tasks)
    }

    /// Drop entries for files no longer in the index (deleted, renamed).
    pub fn retain(&mut self, keep: impl Fn(&str) -> bool) {
        self.entries.retain(|k, _| keep(k));
    }

    pub(crate) fn clear(&mut self) {
        self.entries.clear();
    }

    #[cfg(test)]
    pub fn reads(&self) -> u64 {
        self.reads
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn task(line: u32, text: &str, done: bool, due: Option<&str>) -> ParsedTask {
        ParsedTask {
            line,
            text: text.to_string(),
            done,
            due: due.map(str::to_string),
        }
    }

    #[test]
    fn open_and_done_items_report_one_based_lines() {
        let got = parse_tasks("# A\n\n- [ ] buy milk\n- [x] call mom\n");
        assert_eq!(
            got,
            vec![
                task(3, "buy milk", false, None),
                task(4, "call mom", true, None),
            ]
        );
    }

    #[test]
    fn every_marker_kind_is_recognised() {
        let src = "- [ ] dash\n\
                   * [ ] star\n\
                   + [ ] plus\n\
                   1. [ ] dot\n\
                   23) [X] paren upper\n\
                   \x20\x20- [ ] indented\n\
                   \t* [x] tab indented\n\
                   -\t[ ] tab gap\n";
        let got = parse_tasks(src);
        let summary: Vec<(u32, &str, bool)> = got
            .iter()
            .map(|t| (t.line, t.text.as_str(), t.done))
            .collect();
        assert_eq!(
            summary,
            vec![
                (1, "dash", false),
                (2, "star", false),
                (3, "plus", false),
                (4, "dot", false),
                (5, "paren upper", true),
                (6, "indented", false),
                (7, "tab indented", true),
                (8, "tab gap", false),
            ]
        );
    }

    #[test]
    fn non_task_lines_are_ignored() {
        let src = "-[ ] no gap\n\
                   - [y] bad mark\n\
                   - [] empty box\n\
                   [ ] no marker\n\
                   - [ ]no gap after box\n\
                   1234567890. [ ] marker too long\n\
                   - plain item\n\
                   - [ ] real\n";
        let got = parse_tasks(src);
        assert_eq!(got, vec![task(8, "real", false, None)]);
    }

    #[test]
    fn line_numbers_count_front_matter() {
        let src = "---\ntitle: T\ntags:\n  - a\n---\n- [ ] after fm\n";
        assert_eq!(parse_tasks(src), vec![task(6, "after fm", false, None)]);
    }

    #[test]
    fn items_inside_fenced_code_are_ignored() {
        let src = "```\n- [ ] in backticks\n```\n\
                   ~~~md\n- [ ] in tildes\n~~~\n\
                   - [ ] outside\n";
        assert_eq!(parse_tasks(src), vec![task(7, "outside", false, None)]);
    }

    #[test]
    fn note_whose_only_task_is_fenced_has_none() {
        assert!(parse_tasks("intro\n```\n- [ ] x\n```\n").is_empty());
    }

    #[test]
    fn fence_closes_only_with_same_char_and_at_least_opening_length() {
        let src = "````\n```\n- [ ] still code\n````\n\
                   ~~~\n```\n- [ ] still code too\n~~~\n\
                   - [ ] out\n";
        assert_eq!(parse_tasks(src), vec![task(9, "out", false, None)]);
    }

    #[test]
    fn indented_fence_is_still_a_fence() {
        let src = "  ```\n- [ ] code\n  ```\n- [ ] out\n";
        assert_eq!(parse_tasks(src), vec![task(4, "out", false, None)]);
    }

    #[test]
    fn fence_nested_in_a_list_item_is_seen_whatever_its_indent() {
        let src = "100. Example\n     ```\n     - [ ] sample\n     ```\n- [ ] real\n\
                   \t```\n- [ ] tab code\n\t```\n";
        assert_eq!(parse_tasks(src), vec![task(5, "real", false, None)]);
    }

    #[test]
    fn deeper_indented_marker_does_not_close_a_top_level_fence() {
        let src = "```\n    ```\n- [ ] sample\n```\n- [ ] real\n";
        assert_eq!(parse_tasks(src), vec![task(5, "real", false, None)]);
    }

    #[test]
    fn top_level_closer_stays_within_three_columns_even_after_an_indented_opener() {
        let src = " ```\n    ```\n- [ ] sample\n```\n- [ ] real\n";
        assert_eq!(parse_tasks(src), vec![task(5, "real", false, None)]);
    }

    #[test]
    fn due_dates_in_early_years_match_the_frontend() {
        let got: Vec<_> =
            parse_tasks("- [ ] old @0099-01-01\n- [ ] zero @0000-02-29\n- [ ] bad @0099-02-29\n")
                .into_iter()
                .map(|t| t.due)
                .collect();
        assert_eq!(
            got,
            vec![Some("0099-01-01".into()), Some("0000-02-29".into()), None]
        );
    }

    #[test]
    fn unclosed_fence_hides_the_rest_of_the_file() {
        let src = "- [ ] before\n```\n- [ ] after\n";
        assert_eq!(parse_tasks(src), vec![task(1, "before", false, None)]);
    }

    #[test]
    fn at_due_date_is_parsed_and_text_kept_unchanged() {
        let got = parse_tasks("- [ ] send report @2026-11-30\n");
        assert_eq!(
            got,
            vec![task(
                1,
                "send report @2026-11-30",
                false,
                Some("2026-11-30")
            )]
        );
    }

    #[test]
    fn calendar_emoji_due_date_is_parsed() {
        let got = parse_tasks("- [ ] dentist 📅 2026-12-03\n");
        assert_eq!(
            got,
            vec![task(1, "dentist 📅 2026-12-03", false, Some("2026-12-03"))]
        );
    }

    #[test]
    fn invalid_calendar_date_is_ignored() {
        let got = parse_tasks("- [ ] fix @2026-02-30\n- [ ] also @2026-13-01\n");
        assert_eq!(got.len(), 2);
        assert_eq!(got[0].due, None);
        assert_eq!(got[1].due, None);
        assert_eq!(got[0].text, "fix @2026-02-30");
    }

    #[test]
    fn first_valid_due_date_wins() {
        let got = parse_tasks("- [ ] x @2026-02-30 @2026-12-01 📅 2026-12-05\n");
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].due.as_deref(), Some("2026-12-01"));
    }

    #[test]
    fn done_items_keep_their_due_date() {
        let got = parse_tasks("- [x] paid @2026-11-01\n");
        assert_eq!(
            got,
            vec![task(1, "paid @2026-11-01", true, Some("2026-11-01"))]
        );
    }

    #[test]
    fn text_is_trimmed_and_crlf_tolerated() {
        let got = parse_tasks("intro\r\n- [ ]   spaced out   \r\n- [x] next\r\n");
        assert_eq!(
            got,
            vec![
                task(2, "spaced out", false, None),
                task(3, "next", true, None)
            ]
        );
    }

    #[test]
    fn non_ascii_text_is_kept() {
        let got = parse_tasks("- [ ] 우유 사기 @2026-11-28\n");
        assert_eq!(
            got,
            vec![task(1, "우유 사기 @2026-11-28", false, Some("2026-11-28"))]
        );
    }

    #[test]
    fn long_text_is_capped_by_chars_without_ellipsis() {
        let long: String = "가".repeat(TEXT_MAX_CHARS + 100);
        let got = parse_tasks(&format!("- [ ] {long}\n"));
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].text.chars().count(), TEXT_MAX_CHARS);
        assert_eq!(got[0].text, "가".repeat(TEXT_MAX_CHARS));
    }

    #[test]
    fn one_line_inline_code_is_not_a_fence() {
        let src = "Run ```npm i``` first\n```npm i```\n- [ ] after inline code\n";
        assert_eq!(
            parse_tasks(src),
            vec![task(3, "after inline code", false, None)]
        );
    }

    #[test]
    fn only_spaces_and_tabs_are_trimmed() {
        let got = parse_tasks("- [ ] a\u{a0}\n- [ ] \u{2028}\n");
        assert_eq!(got.len(), 2);
        assert_eq!(got[0].text, "a\u{a0}");
        assert_eq!(got[1].text, "\u{2028}");
    }

    #[test]
    fn text_max_is_300() {
        assert_eq!(TEXT_MAX_CHARS, 300);
    }
}
