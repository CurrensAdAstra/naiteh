//! Supernote viewer and import IPC — see vault/wiki/ipc-api.md ("Supernote").
//!
//! The webview never names a file: the backend opens the native picker
//! and hands back a `docId` for the one document held in
//! [`SupernoteSession`].

use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Runtime};
use tauri_plugin_dialog::DialogExt;
use tokio::sync::Mutex as AsyncMutex;

use crate::domain::{AppError, SupernoteDoc, SupernoteImportReport, SupernoteImportedNote};
use crate::services::config;
use crate::services::fs as fsx;
use crate::services::index::TagIndex;
use crate::services::session::{require_session, ActiveSession};
use crate::services::supernote::{import, render, OpenDoc, SupernoteSession};
use crate::services::vault_lock::VaultLocks;

/// Per-page progress, emitted on `supernote-import-progress`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ImportProgress {
    /// 0-based index of the file currently being imported.
    file_index: usize,
    total_files: usize,
    file_name: String,
    page_done: usize,
    page_total: usize,
}

const PROGRESS_EVENT: &str = "supernote-import-progress";
const FILTER_NAME: &str = "Supernote note";
const FILTER_EXT: &[&str] = &["note"];

fn into_path(fp: tauri_plugin_dialog::FilePath) -> Result<PathBuf, AppError> {
    fp.into_path()
        .map_err(|e| AppError::InvalidPath(e.to_string()))
}

/// Pick one `.note` file, parse it and make it the open document.
/// A dismissed dialog is `AppError::Cancelled`.
#[tauri::command]
pub async fn supernote_open<R: Runtime>(
    active: tauri::State<'_, ActiveSession>,
    app: AppHandle<R>,
    session: tauri::State<'_, SupernoteSession>,
) -> Result<SupernoteDoc, AppError> {
    require_session(&active)?;
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .add_filter(FILTER_NAME, FILTER_EXT)
        .pick_file(move |file| {
            let _ = tx.send(file);
        });
    let picked = rx
        .await
        .map_err(|e| AppError::Io(format!("dialog channel closed: {e}")))?;
    let Some(picked) = picked else {
        return Err(AppError::Cancelled);
    };
    let path = into_path(picked)?;
    let file_name = display_name(&path);

    let (title, created, notebook) = fsx::run_blocking(move || import::load(&path)).await?;
    let page_count = notebook.page_count() as u32;
    let (page_width, page_height) = notebook.page_size(0).unwrap_or((0, 0));
    let doc_id = session.open(title, created, notebook);
    Ok(SupernoteDoc {
        doc_id,
        file_name,
        page_count,
        page_width,
        page_height,
    })
}

/// Page `page` (0-based) of the open document as a PNG `data:` URL.
#[tauri::command]
pub async fn supernote_page(
    active: tauri::State<'_, ActiveSession>,
    session: tauri::State<'_, SupernoteSession>,
    doc_id: u64,
    page: u32,
) -> Result<String, AppError> {
    require_session(&active)?;
    let doc = session.get(doc_id)?;
    fsx::run_blocking(move || {
        use base64::Engine as _;
        let rendered = render::render_page(&doc.notebook, page as usize)?;
        let encoded = base64::engine::general_purpose::STANDARD.encode(rendered.png);
        Ok(format!("data:image/png;base64,{encoded}"))
    })
    .await
}

/// Release the open document (no-op when `doc_id` is stale).
#[tauri::command]
pub fn supernote_close(
    active: tauri::State<'_, ActiveSession>,
    session: tauri::State<'_, SupernoteSession>,
    doc_id: u64,
) -> Result<(), AppError> {
    require_session(&active)?;
    session.close(doc_id);
    Ok(())
}

enum Source {
    File(PathBuf),
    Open(OpenDoc),
}

/// Import `.note` files into the active vault. With `doc_id`, the
/// viewer's open document is imported; without it a native multi-file
/// picker opens (a dismissed dialog is `AppError::Cancelled`).
#[tauri::command]
pub async fn supernote_import<R: Runtime>(
    active: tauri::State<'_, ActiveSession>,
    app: AppHandle<R>,
    locks: tauri::State<'_, VaultLocks>,
    index: tauri::State<'_, TagIndex>,
    session: tauri::State<'_, SupernoteSession>,
    doc_id: Option<u64>,
) -> Result<SupernoteImportReport, AppError> {
    require_session(&active)?;
    let sources: Vec<Source> = match doc_id {
        Some(id) => vec![Source::Open(session.get(id)?)],
        None => {
            let (tx, rx) = tokio::sync::oneshot::channel();
            app.dialog()
                .file()
                .add_filter(FILTER_NAME, FILTER_EXT)
                .pick_files(move |files| {
                    let _ = tx.send(files);
                });
            let picked = rx
                .await
                .map_err(|e| AppError::Io(format!("dialog channel closed: {e}")))?
                .unwrap_or_default();
            if picked.is_empty() {
                return Err(AppError::Cancelled);
            }
            picked
                .into_iter()
                .map(|fp| into_path(fp).map(Source::File))
                .collect::<Result<_, _>>()?
        }
    };

    let vault_root = config::current_vault_root()?;
    // The lock is taken per write inside the import (`blocking_lock` on
    // the blocking thread), so autosave interleaves with a long import.
    let lock = locks.for_vault(&vault_root);
    let index = index.inner().clone();
    fsx::run_blocking(move || Ok(import_sources(&app, &vault_root, &lock, &index, sources))).await
}

fn display_name(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

fn import_sources<R: Runtime>(
    app: &AppHandle<R>,
    vault_root: &Path,
    lock: &AsyncMutex<()>,
    index: &TagIndex,
    sources: Vec<Source>,
) -> SupernoteImportReport {
    let total_files = sources.len();
    let mut report = SupernoteImportReport::default();
    for (file_index, source) in sources.into_iter().enumerate() {
        let file_name = match &source {
            Source::File(p) => display_name(p),
            Source::Open(doc) => doc.title.clone(),
        };
        let on_progress = |page_done: usize, page_total: usize| {
            let _ = app.emit(
                PROGRESS_EVENT,
                ImportProgress {
                    file_index,
                    total_files,
                    file_name: file_name.clone(),
                    page_done,
                    page_total,
                },
            );
        };
        // We're on a blocking-pool thread, so `blocking_lock` is safe.
        let acquire = || lock.blocking_lock();
        let result: Result<SupernoteImportedNote, AppError> = match &source {
            Source::File(p) => import::import_file(vault_root, p, acquire, on_progress),
            Source::Open(doc) => import::import_notebook(
                vault_root,
                &doc.title,
                doc.created,
                &doc.notebook,
                acquire,
                on_progress,
            ),
        };
        match result {
            Ok(note) => {
                report.imported_count += 1;
                report.notes.push(note);
                // The note is on disk; let tags/search/timeline see it now.
                index.invalidate(vault_root);
            }
            Err(e) => {
                report.failed_count += 1;
                report.errors.push(format!("{file_name}: {e}"));
            }
        }
    }
    report
}
