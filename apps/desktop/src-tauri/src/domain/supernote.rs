//! Supernote viewer / import types — see vault/wiki/domain-model.md ("Supernote").

use serde::{Deserialize, Serialize};

/// A `.note` file opened in the viewer. `doc_id` is the handle the
/// webview uses to ask for pages; it never sees the file path.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SupernoteDoc {
    pub doc_id: u64,
    pub file_name: String,
    pub page_count: u32,
    /// Size of the first page in pixels (pages can differ in orientation).
    pub page_width: u32,
    pub page_height: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SupernoteImportReport {
    pub imported_count: u32,
    pub failed_count: u32,
    pub notes: Vec<SupernoteImportedNote>,
    /// One entry per file that could not be imported.
    pub errors: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SupernoteImportedNote {
    /// The `.note` file name without its extension.
    pub source_title: String,
    /// Vault-relative path of the note (`notes/supernote/<slug>/index.md`).
    pub rel_path: String,
    pub page_count: u32,
    pub warnings: Vec<String>,
}
