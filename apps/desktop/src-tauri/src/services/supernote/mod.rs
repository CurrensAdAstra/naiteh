//! Ratta Supernote `.note` files: a read-only parser, a page renderer
//! and the import into the vault. Facts: vault/wiki/ipc-api.md
//! ("Supernote") and vault/wiki/vault-and-data.md ("Supernote import").
//!
//! - [`parser`]: the `.note` container → pages and layer byte ranges.
//! - [`render`]: one page → a greyscale PNG.
//! - [`import`]: a `.note` file → `notes/supernote/<slug>/index.md` with
//!   one PNG per page beside it.
//! - [`SupernoteSession`]: the one document open in the viewer. The
//!   webview holds only its `doc_id`; it never names a file path.

pub mod import;
pub mod parser;
pub mod render;
#[cfg(test)]
mod testkit;
#[cfg(test)]
mod tests;

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use chrono::{DateTime, Utc};

use crate::domain::AppError;

/// A `.note` file held in memory for the viewer.
#[derive(Clone)]
pub struct OpenDoc {
    pub id: u64,
    /// File name without its extension.
    pub title: String,
    /// Modification time of the source file, when the OS reported one.
    pub created: Option<DateTime<Utc>>,
    pub notebook: Arc<parser::Notebook>,
}

static NEXT_DOC_ID: AtomicU64 = AtomicU64::new(1);

/// Tauri-managed state: at most one open document. Opening another
/// replaces it, so memory is bounded by one file.
#[derive(Default)]
pub struct SupernoteSession(Mutex<Option<OpenDoc>>);

impl SupernoteSession {
    fn slot(&self) -> std::sync::MutexGuard<'_, Option<OpenDoc>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Make `notebook` the open document and return its new id.
    pub fn open(
        &self,
        title: String,
        created: Option<DateTime<Utc>>,
        notebook: parser::Notebook,
    ) -> u64 {
        let id = NEXT_DOC_ID.fetch_add(1, Ordering::Relaxed);
        *self.slot() = Some(OpenDoc {
            id,
            title,
            created,
            notebook: Arc::new(notebook),
        });
        id
    }

    /// The open document, if `id` still names it.
    pub fn get(&self, id: u64) -> Result<OpenDoc, AppError> {
        match &*self.slot() {
            Some(doc) if doc.id == id => Ok(doc.clone()),
            _ => Err(AppError::NotFound(
                "the Supernote file is no longer open".into(),
            )),
        }
    }

    /// Release whatever is open (the app was locked).
    pub fn clear(&self) {
        *self.slot() = None;
    }

    /// Release the document if `id` still names it.
    pub fn close(&self, id: u64) {
        let mut slot = self.slot();
        if slot.as_ref().is_some_and(|d| d.id == id) {
            *slot = None;
        }
    }
}
