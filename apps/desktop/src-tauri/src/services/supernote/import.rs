//! Import a `.note` file into the vault as a note bundle:
//!
//! ```text
//! notes/supernote/<slug>/
//!     index.md          front matter + one image link per page
//!     page-001.png
//!     page-002.png
//! ```
//!
//! `<slug>` comes from the file name; a taken name gets `-2`, `-3`, ….
//!
//! Locking and atomicity: `acquire()` is called for the folder
//! reservation and for each file write, and its guard is dropped right
//! after, so the IPC command can hold the vault lock per write while the
//! (slow) page rendering runs unlocked. `index.md` is written last — a
//! bundle without it is not a note — and any failure removes the folder,
//! which did not exist before this import.

use std::path::{Path, PathBuf};

use chrono::{DateTime, SecondsFormat, Utc};

use super::parser::Notebook;
use super::render::render_page;
use crate::domain::{AppError, SupernoteImportedNote};
use crate::services::fs as fsx;
use crate::services::notes;

/// Vault folder that receives imported notebooks.
pub const IMPORT_DIR: &str = "notes/supernote";
const NOTE_FILE: &str = "index.md";

/// Most bytes one import may write: 64 MiB plus eight times the source
/// file. Page images of a real notebook are far smaller than the file;
/// this stops a small crafted file from filling the disk (layers may be
/// shared between pages, so pages × image size is not bounded by the
/// input).
pub fn output_budget(notebook: &Notebook) -> u64 {
    (64 * 1024 * 1024u64).saturating_add(notebook.source_len().saturating_mul(8))
}

/// Read `source` and return its title (file stem), modification time
/// and parsed contents.
pub fn load(source: &Path) -> Result<(String, Option<DateTime<Utc>>, Notebook), AppError> {
    let title = source
        .file_stem()
        .map(|s| s.to_string_lossy().trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Supernote".to_string());
    let created = std::fs::metadata(source)
        .and_then(|m| m.modified())
        .ok()
        .map(DateTime::<Utc>::from);
    Ok((title, created, Notebook::open(source)?))
}

/// Import the file at `source`. `on_progress(done, total)` counts pages.
pub fn import_file<G>(
    vault_root: &Path,
    source: &Path,
    acquire: impl FnMut() -> G,
    on_progress: impl FnMut(usize, usize),
) -> Result<SupernoteImportedNote, AppError> {
    let (title, created, notebook) = load(source)?;
    import_notebook(vault_root, &title, created, &notebook, acquire, on_progress)
}

/// Import an already parsed notebook (the viewer's open document).
pub fn import_notebook<G>(
    vault_root: &Path,
    title: &str,
    created: Option<DateTime<Utc>>,
    notebook: &Notebook,
    acquire: impl FnMut() -> G,
    on_progress: impl FnMut(usize, usize),
) -> Result<SupernoteImportedNote, AppError> {
    let budget = output_budget(notebook);
    import_notebook_limited(
        vault_root,
        title,
        created,
        notebook,
        budget,
        acquire,
        on_progress,
    )
}

/// `import_notebook` with an explicit cap on the bytes written.
pub(super) fn import_notebook_limited<G>(
    vault_root: &Path,
    title: &str,
    created: Option<DateTime<Utc>>,
    notebook: &Notebook,
    budget: u64,
    mut acquire: impl FnMut() -> G,
    mut on_progress: impl FnMut(usize, usize),
) -> Result<SupernoteImportedNote, AppError> {
    let total = notebook.page_count();
    on_progress(0, total);

    let (note_rel, note_dir) = {
        let _guard = acquire();
        reserve_folder(vault_root, title)?
    };

    let written = write_bundle(
        vault_root,
        &note_rel,
        title,
        created,
        notebook,
        budget,
        &mut acquire,
        &mut on_progress,
    );
    match written {
        Ok(warnings) => Ok(SupernoteImportedNote {
            source_title: title.to_string(),
            rel_path: format!("{note_rel}/{NOTE_FILE}"),
            page_count: total as u32,
            warnings,
        }),
        Err(e) => {
            // The folder was created by `reserve_folder` just above, so
            // this only discards our own partial output.
            let _guard = acquire();
            match fsx::remove_dir_all(&note_dir) {
                Ok(()) => Err(e),
                Err(_) => Err(AppError::Io(format!(
                    "{e}; the incomplete folder {note_rel} could not be removed"
                ))),
            }
        }
    }
}

/// Create a new, empty `notes/supernote/<slug>` folder and return its
/// vault-relative and absolute paths.
fn reserve_folder(vault_root: &Path, title: &str) -> Result<(String, PathBuf), AppError> {
    // Containment first: nothing below may probe or create a path when
    // `notes/` leads out of the vault.
    notes::resolve_in_vault(vault_root, IMPORT_DIR)?;
    let base = notes::slugify(title);
    for i in 1..10_000 {
        let slug = if i == 1 {
            base.clone()
        } else {
            format!("{base}-{i}")
        };
        let rel = format!("{IMPORT_DIR}/{slug}");
        let dir = notes::resolve_in_vault(vault_root, &rel)?;
        if std::fs::symlink_metadata(&dir).is_ok() {
            continue;
        }
        fsx::ensure_dir(&dir)?;
        return Ok((rel, dir));
    }
    Err(AppError::Conflict(format!(
        "could not find a free folder name for {title}"
    )))
}

#[allow(clippy::too_many_arguments)]
fn write_bundle<G>(
    vault_root: &Path,
    note_rel: &str,
    title: &str,
    created: Option<DateTime<Utc>>,
    notebook: &Notebook,
    mut budget: u64,
    acquire: &mut impl FnMut() -> G,
    on_progress: &mut impl FnMut(usize, usize),
) -> Result<Vec<String>, AppError> {
    let total = notebook.page_count();
    let mut warnings = Vec::new();
    let mut body = String::new();
    for index in 0..total {
        // Rendering is the slow part and runs without the lock.
        let page = render_page(notebook, index)?;
        warnings.extend(
            page.warnings
                .into_iter()
                .map(|w| format!("page {}: {w}", index + 1)),
        );
        budget = budget.checked_sub(page.png.len() as u64).ok_or_else(|| {
            AppError::Validation(
                "the page images are far larger than the file itself; the import was stopped"
                    .into(),
            )
        })?;
        let file_name = format!("page-{:03}.png", index + 1);
        {
            let _guard = acquire();
            let target = notes::resolve_in_vault(vault_root, &format!("{note_rel}/{file_name}"))?;
            fsx::atomic_write(&target, &page.png)?;
        }
        body.push_str(&format!("![Page {}]({file_name})\n\n", index + 1));
        on_progress(index + 1, total);
    }

    let mut text = String::from("---\n");
    text.push_str(&format!("title: {}\n", notes::yaml_quote(title)));
    if let Some(created) = created {
        text.push_str(&format!(
            "created: {}\n",
            created.to_rfc3339_opts(SecondsFormat::Secs, true)
        ));
    }
    text.push_str("imported_from: supernote\n");
    if !warnings.is_empty() {
        text.push_str("import_warnings:\n");
        for w in &warnings {
            text.push_str(&format!("  - {}\n", notes::yaml_quote(w)));
        }
    }
    text.push_str("---\n\n");
    text.push_str(&body);

    let _guard = acquire();
    let target = notes::resolve_in_vault(vault_root, &format!("{note_rel}/{NOTE_FILE}"))?;
    fsx::atomic_write(&target, text.as_bytes())?;
    Ok(warnings)
}
