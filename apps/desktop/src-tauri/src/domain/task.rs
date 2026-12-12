//! Task overview types — see vault/wiki/domain-model.md ("Tasks").
//!
//! A task is a GFM task-list item (`- [ ]` / `- [x]`) found in a Markdown
//! file under `notes/` or `journal/`. Tasks are always derived from the
//! Markdown; there is no task store.

use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskItem {
    pub rel_path: String,
    pub title: String,
    /// 1-based line in the whole file (front matter included).
    pub line: u32,
    pub text: String,
    pub done: bool,
    /// `YYYY-MM-DD` from `@YYYY-MM-DD` / `📅 YYYY-MM-DD`, if valid.
    pub due: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskList {
    pub items: Vec<TaskItem>,
    pub truncated: bool,
}
