//! In-memory tag index, populated on demand and invalidated by writes.
//!
//! vault/wiki/vault-and-data.md reserves `.naiteh/tags.json` for a
//! future on-disk tag cache. Before this module nothing populated it, so
//! every `tags_list` / `tags_notes` call re-scanned every Markdown file in
//! the vault. On a 1000-note vault this turned every tab click into an
//! O(N) disk fan-out.
//!
//! This module is the cheap version of that promise: an in-process
//! per-vault `TagSnapshot` (one frontmatter parse per note, kept in
//! memory) that the tags IPC commands read from. The on-disk
//! `tags.json` form can be added later as a separate persistence layer
//! without touching consumers.
//!
//! ## Invalidation contract
//!
//! Every IPC command that mutates files inside the vault MUST call
//! `TagIndex::invalidate(&vault_root)` after the write succeeds. The
//! next read rebuilds the snapshot lazily.
//!
//! Rebuilds run **without** the vault lock (reads never take it), so a
//! write + invalidate can land while a rebuild is scanning. To stop the
//! rebuild from then installing its now-stale snapshot, each vault slot
//! carries a generation counter: `invalidate` bumps it, and a rebuild
//! only installs its snapshot if the generation it started from is
//! still current. Otherwise it rescans (a few times) and, if writes keep
//! racing, serves its result uncached.
//!
//! ## Search content cache
//!
//! `search_text` reads note *contents*, which the snapshot doesn't hold.
//! [`ContentCache`] keeps each searched file's text and its lowercased
//! form in memory, keyed by `(rel_path, mtime, size)`, so a repeat search
//! only re-reads files whose metadata changed. It is memory-only on
//! purpose: a disk copy under `.naiteh/` would duplicate every note into
//! Drive / Git sync and backups. It holds one vault at a time (switching
//! vaults drops it) and is pruned to the snapshot's files on every use.
//! Being keyed on file metadata, it needs no invalidation by writes.
//!
//! `TagIndex` is a cheap `Clone` handle (shared `Arc` inside) so async
//! commands can move it into a `spawn_blocking` closure.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::SystemTime;

use chrono::{DateTime, Local, NaiveDate, NaiveDateTime, TimeZone};

use crate::domain::{AppError, DocKind, NoteMeta};
use crate::services::notes;

/// How many times `get_or_build` rescans when invalidations keep racing
/// its build before giving up on caching.
const MAX_BUILD_ATTEMPTS: usize = 3;

#[derive(Default, Clone)]
pub struct TagIndex {
    inner: Arc<StdMutex<HashMap<PathBuf, Slot>>>,
    contents: Arc<StdMutex<ContentCache>>,
    tasks: Arc<StdMutex<crate::services::tasks::TaskCache>>,
}

/// A file's text plus its lowercased form (lowercased once per read).
#[derive(Debug)]
pub struct CachedText {
    pub text: String,
    pub lower: String,
}

struct ContentEntry {
    mtime: Option<SystemTime>,
    size: u64,
    text: Arc<CachedText>,
}

/// In-memory search content cache for one vault; see the module docs.
#[derive(Default)]
pub struct ContentCache {
    vault: Option<PathBuf>,
    entries: HashMap<String, ContentEntry>,
    /// Files read from disk (cache misses) since creation; for tests.
    reads: u64,
}

impl ContentCache {
    /// The text of `abs` (vault-relative `rel_path`), from memory when
    /// its mtime and size are unchanged, else read fresh. `None` (and the
    /// entry dropped) when the file can't be read.
    pub fn get(&mut self, rel_path: &str, abs: &Path) -> Option<Arc<CachedText>> {
        let Ok(md) = std::fs::metadata(abs) else {
            self.entries.remove(rel_path);
            return None;
        };
        let (mtime, size) = (md.modified().ok(), md.len());
        if let Some(e) = self.entries.get(rel_path) {
            if e.mtime == mtime && e.size == size && mtime.is_some() {
                return Some(e.text.clone());
            }
        }
        self.reads += 1;
        let Ok(text) = std::fs::read_to_string(abs) else {
            self.entries.remove(rel_path);
            return None;
        };
        let lower = text.to_lowercase();
        let text = Arc::new(CachedText { text, lower });
        self.entries.insert(
            rel_path.to_string(),
            ContentEntry {
                mtime,
                size,
                text: text.clone(),
            },
        );
        Some(text)
    }

    /// Drop entries for files no longer in the index (deleted, renamed).
    pub fn retain(&mut self, keep: impl Fn(&str) -> bool) {
        self.entries.retain(|k, _| keep(k));
    }

    #[cfg(test)]
    pub fn len(&self) -> usize {
        self.entries.len()
    }

    #[cfg(test)]
    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    #[cfg(test)]
    pub fn reads(&self) -> u64 {
        self.reads
    }
}

#[derive(Default)]
struct Slot {
    /// Bumped by every `invalidate`.
    generation: u64,
    snapshot: Option<Arc<TagSnapshot>>,
    /// Single-flight lock for this vault's builds. It also owns the
    /// per-file cache those builds reuse, so a rebuild after a write
    /// re-reads only new or changed files.
    builder: Arc<StdMutex<DocCache>>,
}

/// Where each file of one vault sits in the previous incremental build,
/// keyed by absolute path and validated by full-precision mtime + size.
/// The documents themselves live only in that build's snapshot (`prev`,
/// the same `Arc` the slot serves), so the cache adds no second copy.
#[derive(Default)]
pub(crate) struct DocCache {
    entries: HashMap<PathBuf, CachedDoc>,
    /// The snapshot `entries` index into.
    prev: Option<Arc<TagSnapshot>>,
    /// Set by [`build_incremental`]: the snapshot just returned is the one
    /// `entries` now describe, so it must become `prev`.
    staged: bool,
    /// Files read by builds (tests check that unchanged files aren't).
    reads: u64,
}

#[derive(Clone, Copy)]
struct CachedDoc {
    modified: Option<SystemTime>,
    size: u64,
    /// Position in `prev.notes`; `None`: the file's meta could not be
    /// built, and it is not re-read until it changes.
    at: Option<usize>,
}

#[derive(Debug, Clone, Default)]
pub struct TagSnapshot {
    /// One entry per taggable file (under `notes/` or `journal/`),
    /// computed once at build time. Backs `tags_*` **and** the
    /// timeline/activity commands (`services::timeline`), so neither
    /// re-reads the vault per call.
    pub notes: Vec<IndexedDoc>,
}

/// A cached document: its full `NoteMeta` plus a body snippet, both
/// derived from a single read at build time.
#[derive(Debug, Clone)]
pub struct IndexedDoc {
    pub meta: NoteMeta,
    pub snippet: String,
    /// Front-matter `event_id` (calendar meeting notes), if any.
    pub event_id: Option<String>,
    /// Parsed front-matter `created`, if it parses.
    pub created: Option<Created>,
    /// `Note` or `Clip` (journal classification is by path, in
    /// `services::timeline`).
    pub doc_kind: DocKind,
    /// Host of front-matter `source_url`, if any.
    pub source_host: Option<String>,
}

/// A parsed front-matter `created` value.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Created {
    /// A full timestamp (RFC 3339, or a naive local date-time).
    At(DateTime<Local>),
    /// Date only: the document has a day but no time of day.
    Date(NaiveDate),
}

/// Parse a front-matter `created` value. Accepts RFC 3339
/// (`2026-05-09T14:30:00+02:00`, `…Z`), a naive local
/// `YYYY-MM-DD HH:MM[:SS]` (space or `T`), or a bare `YYYY-MM-DD`.
pub fn parse_created(raw: &str) -> Option<Created> {
    let s = raw.trim();
    if let Ok(dt) = DateTime::parse_from_rfc3339(s) {
        return Some(Created::At(dt.with_timezone(&Local)));
    }
    for fmt in [
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%d %H:%M",
        "%Y-%m-%dT%H:%M:%S",
        "%Y-%m-%dT%H:%M",
    ] {
        if let Ok(naive) = NaiveDateTime::parse_from_str(s, fmt) {
            // A DST gap has no such local time: fall through to None.
            return Local
                .from_local_datetime(&naive)
                .earliest()
                .map(Created::At);
        }
    }
    if s.len() == 10 {
        if let Ok(d) = NaiveDate::parse_from_str(s, "%Y-%m-%d") {
            return Some(Created::Date(d));
        }
    }
    None
}

/// A web clipping: front matter has `source_url`, `clip_type`, or
/// `imported_from: web-clipper`.
pub fn is_clip(fm: &notes::FrontMatter) -> bool {
    fm.source_url.is_some()
        || fm.clip_type
        || fm
            .imported_from
            .as_deref()
            .is_some_and(|v| v.eq_ignore_ascii_case("web-clipper"))
}

/// The host part of a URL (`https://user@Example.com:8080/x` →
/// `example.com`); `None` when there is none.
pub fn url_host(url: &str) -> Option<String> {
    let rest = url.trim().split_once("://").map_or(url.trim(), |(_, r)| r);
    let authority = rest.split(['/', '?', '#']).next()?;
    let host_port = authority.rsplit_once('@').map_or(authority, |(_, h)| h);
    let host = if host_port.starts_with('[') {
        host_port.split_once(']').map(|(h, _)| &h[1..])?
    } else {
        host_port.split(':').next()?
    };
    let host = host.trim().to_ascii_lowercase();
    (!host.is_empty()).then_some(host)
}

impl TagIndex {
    /// Returns the cached snapshot, building it from disk if missing.
    /// The returned `Arc` lets callers iterate without holding the
    /// outer map lock.
    pub fn get_or_build(&self, vault_root: &Path) -> Result<Arc<TagSnapshot>, AppError> {
        self.get_or_build_cached(vault_root, build_incremental)
    }

    /// `get_or_build` with an injectable builder so tests can simulate a
    /// write racing the scan. The builder does not see the per-file cache.
    #[cfg(test)]
    fn get_or_build_with(
        &self,
        vault_root: &Path,
        mut build_fn: impl FnMut(&Path) -> Result<TagSnapshot, AppError>,
    ) -> Result<Arc<TagSnapshot>, AppError> {
        self.get_or_build_cached(vault_root, |root, _| build_fn(root))
    }

    /// Single-flight, generation-checked build. A reader that misses
    /// waits for a build already running for this vault, then uses its
    /// snapshot instead of scanning again.
    ///
    /// Lock order: the map lock is never held while waiting for (or
    /// holding) a builder lock across a build.
    fn get_or_build_cached(
        &self,
        vault_root: &Path,
        mut build_fn: impl FnMut(&Path, &mut DocCache) -> Result<TagSnapshot, AppError>,
    ) -> Result<Arc<TagSnapshot>, AppError> {
        let key = canonical_or_owned(vault_root);
        let mut last_build: Option<Arc<TagSnapshot>> = None;
        for _ in 0..MAX_BUILD_ATTEMPTS {
            let builder = {
                let mut map = self.lock_map();
                let slot = map.entry(key.clone()).or_default();
                if let Some(snap) = &slot.snapshot {
                    return Ok(snap.clone());
                }
                slot.builder.clone()
            };
            // Waits here while another reader builds this vault.
            let mut docs = builder.lock().unwrap_or_else(|p| p.into_inner());
            let started_at = {
                let mut map = self.lock_map();
                let slot = map.entry(key.clone()).or_default();
                if let Some(snap) = &slot.snapshot {
                    // The build we waited for installed a current one.
                    return Ok(snap.clone());
                }
                slot.generation
            };
            // Build outside the map lock — file IO is slow and we don't
            // want to block other vaults' reads.
            let snap = Arc::new(build_fn(vault_root, &mut docs)?);
            if std::mem::take(&mut docs.staged) {
                // Adopt even if a racing write keeps it from being
                // installed: `entries` already point into it.
                docs.prev = Some(snap.clone());
            }
            let mut map = self.lock_map();
            let slot = map.entry(key.clone()).or_default();
            if slot.generation == started_at {
                // No invalidation since we started scanning, so our
                // snapshot is current. Another reader may have installed
                // an equally current one meanwhile; share theirs.
                return Ok(slot.snapshot.get_or_insert(snap).clone());
            }
            // A write landed mid-scan: our snapshot may predate it.
            // Never install it; rescan.
            last_build = Some(snap);
        }
        // Writes kept racing every attempt. Serve the freshest scan
        // without caching it; the next read will try again.
        Ok(last_build.expect("MAX_BUILD_ATTEMPTS > 0"))
    }

    /// Drop the cached snapshot for `vault_root` and bump its
    /// generation so any in-flight rebuild won't install a stale scan.
    /// Called from every write IPC after the mutation completes.
    pub fn invalidate(&self, vault_root: &Path) {
        let key = canonical_or_owned(vault_root);
        let mut map = self.lock_map();
        let slot = map.entry(key).or_default();
        slot.generation = slot.generation.wrapping_add(1);
        slot.snapshot = None;
    }

    /// Run `f` with the search content cache for `vault_root`. The cache
    /// holds a single vault: a different root empties it first.
    pub fn with_contents<R>(&self, vault_root: &Path, f: impl FnOnce(&mut ContentCache) -> R) -> R {
        let key = canonical_or_owned(vault_root);
        let mut cache = self.contents.lock().unwrap_or_else(|p| p.into_inner());
        if cache.vault.as_deref() != Some(key.as_path()) {
            cache.entries.clear();
            cache.vault = Some(key);
        }
        f(&mut cache)
    }

    /// Run `f` with the task cache for `vault_root` (`tasks_list`). Like
    /// [`Self::with_contents`] it holds a single vault, but it has its own
    /// lock, so a task listing never blocks a search.
    pub fn with_tasks<R>(
        &self,
        vault_root: &Path,
        f: impl FnOnce(&mut crate::services::tasks::TaskCache) -> R,
    ) -> R {
        let key = canonical_or_owned(vault_root);
        let mut cache = self.tasks.lock().unwrap_or_else(|p| p.into_inner());
        if cache.vault.as_deref() != Some(key.as_path()) {
            cache.clear();
            cache.vault = Some(key);
        }
        f(&mut cache)
    }

    /// Files read by builds of `vault_root` so far (tests).
    #[cfg(test)]
    fn doc_reads(&self, vault_root: &Path) -> u64 {
        let key = canonical_or_owned(vault_root);
        let builder = self.lock_map().entry(key).or_default().builder.clone();
        let reads = builder.lock().unwrap_or_else(|p| p.into_inner()).reads;
        reads
    }

    fn lock_map(&self) -> std::sync::MutexGuard<'_, HashMap<PathBuf, Slot>> {
        // A panic while holding this lock can only leave a slot
        // half-updated in a way that is still valid (worst case a
        // missing snapshot), so recover from poisoning.
        self.inner.lock().unwrap_or_else(|p| p.into_inner())
    }
}

/// Full build: every taggable file read and parsed. Reference for
/// [`build_incremental`] and the injectable test builder.
#[cfg(test)]
fn build(vault_root: &Path) -> Result<TagSnapshot, AppError> {
    Ok(TagSnapshot {
        notes: collect_taggable_files(vault_root)?
            .iter()
            .filter_map(|path| index_file(vault_root, path))
            .collect(),
    })
}

/// [`build`] that reuses `docs` for files whose mtime and size are
/// unchanged, reads the rest, and forgets files that are gone. Produces
/// the same snapshot as a full build.
fn build_incremental(vault_root: &Path, docs: &mut DocCache) -> Result<TagSnapshot, AppError> {
    let files = collect_taggable_files(vault_root)?;
    let prev = docs.prev.clone();
    let mut next: HashMap<PathBuf, CachedDoc> = HashMap::with_capacity(files.len());
    let mut notes_out: Vec<IndexedDoc> = Vec::with_capacity(files.len());
    for path in files {
        let (modified, size) = match std::fs::metadata(&path) {
            Ok(m) => (m.modified().ok(), m.len()),
            // Vanished since the walk: like a full build, skip it.
            Err(_) => continue,
        };
        let hit = docs
            .entries
            .get(&path)
            .filter(|c| c.modified.is_some() && c.modified == modified && c.size == size)
            .and_then(|c| match c.at {
                None => Some(None),
                Some(i) => prev
                    .as_ref()
                    .and_then(|p| p.notes.get(i))
                    .map(|d| Some(d.clone())),
            });
        let (doc, cacheable) = match hit {
            Some(doc) => (doc, true),
            None => {
                docs.reads += 1;
                let (doc, read_ok) = index_file_checked(vault_root, &path);
                // Cache only a clean read of the file the key describes: a
                // failed read (indexed as empty, like a full build) or one
                // that raced a change must be retried next build.
                let unchanged = std::fs::metadata(&path)
                    .is_ok_and(|m| m.modified().ok() == modified && m.len() == size);
                // A file whose meta could not be built is not cached
                // either: the failure may be transient.
                let cacheable = read_ok && unchanged && doc.is_some();
                (doc, cacheable)
            }
        };
        let at = doc.as_ref().map(|_| notes_out.len());
        if cacheable {
            next.insert(path, CachedDoc { modified, size, at });
        }
        notes_out.extend(doc);
    }
    docs.entries = next;
    docs.staged = true;
    Ok(TagSnapshot { notes: notes_out })
}

/// One file's index entry (one read, reused for meta and snippet), or
/// `None` when its meta can't be built.
#[cfg(test)]
fn index_file(vault_root: &Path, path: &Path) -> Option<IndexedDoc> {
    index_file_checked(vault_root, path).0
}

/// [`index_file`] plus whether the read succeeded (a failed read is
/// indexed as empty content, as before).
fn index_file_checked(vault_root: &Path, path: &Path) -> (Option<IndexedDoc>, bool) {
    let (content, read_ok) = match std::fs::read_to_string(path) {
        Ok(c) => (c, true),
        Err(_) => (String::new(), false),
    };
    (index_from_content(vault_root, path, &content), read_ok)
}

fn index_from_content(vault_root: &Path, path: &Path, content: &str) -> Option<IndexedDoc> {
    let meta = notes::note_meta_from_content(vault_root, path, content).ok()?;
    let (fm, body) = notes::parse_front_matter(content);
    let snippet = notes::make_snippet(body);
    let doc_kind = if is_clip(&fm) {
        DocKind::Clip
    } else {
        DocKind::Note
    };
    Some(IndexedDoc {
        meta,
        snippet,
        created: fm.created.as_deref().and_then(parse_created),
        doc_kind,
        source_host: fm.source_url.as_deref().and_then(url_host),
        event_id: fm.event_id,
    })
}

fn collect_taggable_files(vault_root: &Path) -> Result<Vec<PathBuf>, AppError> {
    let mut files = notes::collect_vault_md_files(vault_root, &vault_root.join("notes"))?;
    files.extend(notes::collect_vault_md_files(
        vault_root,
        &vault_root.join("journal"),
    )?);
    Ok(files)
}

fn canonical_or_owned(path: &Path) -> PathBuf {
    path.canonicalize().unwrap_or_else(|_| path.to_path_buf())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::fs as fsx;
    use tempfile::tempdir;

    fn vault_with_tags() -> tempfile::TempDir {
        let v = tempdir().unwrap();
        fsx::atomic_write(
            &v.path().join("notes/a.md"),
            b"---\ntags: [work, idea]\n---\nbody",
        )
        .unwrap();
        fsx::atomic_write(
            &v.path().join("notes/b.md"),
            b"---\ntags: [work]\n---\nbody",
        )
        .unwrap();
        fsx::atomic_write(
            &v.path().join("journal/2026/05/2026-05-09.md"),
            b"---\ntags: [work, daily]\n---\nbody",
        )
        .unwrap();
        v
    }

    #[test]
    fn get_or_build_returns_one_indexed_entry_per_taggable_file() {
        let v = vault_with_tags();
        let idx = TagIndex::default();
        let snap = idx.get_or_build(v.path()).unwrap();
        assert_eq!(snap.notes.len(), 3);
    }

    #[test]
    fn subsequent_calls_return_the_same_arc() {
        let v = vault_with_tags();
        let idx = TagIndex::default();
        let a = idx.get_or_build(v.path()).unwrap();
        let b = idx.get_or_build(v.path()).unwrap();
        assert!(Arc::ptr_eq(&a, &b), "expected cache hit");
    }

    #[test]
    fn invalidate_forces_a_rebuild_on_next_read() {
        let v = vault_with_tags();
        let idx = TagIndex::default();
        let initial = idx.get_or_build(v.path()).unwrap();
        assert_eq!(initial.notes.len(), 3);

        // Add a new tagged file then invalidate.
        fsx::atomic_write(&v.path().join("notes/c.md"), b"---\ntags: [new]\n---\nbody").unwrap();
        idx.invalidate(v.path());

        let after = idx.get_or_build(v.path()).unwrap();
        assert_eq!(after.notes.len(), 4);
        assert!(!Arc::ptr_eq(&initial, &after));
    }

    #[test]
    fn different_vaults_get_independent_snapshots() {
        let v1 = vault_with_tags();
        let v2 = tempdir().unwrap();
        fsx::atomic_write(&v2.path().join("notes/x.md"), b"---\ntags: [other]\n---\n").unwrap();

        let idx = TagIndex::default();
        let s1 = idx.get_or_build(v1.path()).unwrap();
        let s2 = idx.get_or_build(v2.path()).unwrap();
        assert!(!Arc::ptr_eq(&s1, &s2));
        assert_eq!(s2.notes.len(), 1);
    }

    #[test]
    fn invalidate_during_rebuild_does_not_install_stale_snapshot() {
        let v = vault_with_tags();
        let idx = TagIndex::default();
        let mut calls = 0;
        let snap = idx
            .get_or_build_with(v.path(), |root| {
                calls += 1;
                let scanned = build(root);
                if calls == 1 {
                    // Simulate a concurrent notes_write that lands after
                    // our scan read the disk but before we install.
                    fsx::atomic_write(&root.join("notes/late.md"), b"---\ntags: [late]\n---\n")
                        .unwrap();
                    idx.invalidate(root);
                }
                scanned
            })
            .unwrap();
        assert_eq!(calls, 2, "stale first scan must trigger a rescan");
        assert_eq!(snap.notes.len(), 4, "returned snapshot includes the write");
        let cached = idx.get_or_build(v.path()).unwrap();
        assert!(Arc::ptr_eq(&snap, &cached), "fresh rescan is cached");
    }

    #[test]
    fn persistent_racing_writes_serve_uncached_result() {
        let v = vault_with_tags();
        let idx = TagIndex::default();
        let mut calls = 0;
        let snap = idx
            .get_or_build_with(v.path(), |root| {
                calls += 1;
                idx.invalidate(root);
                build(root)
            })
            .unwrap();
        assert_eq!(calls, MAX_BUILD_ATTEMPTS);
        assert_eq!(snap.notes.len(), 3);
        // Nothing was cached, so the next read rebuilds.
        let next = idx.get_or_build(v.path()).unwrap();
        assert!(!Arc::ptr_eq(&snap, &next));
    }

    #[test]
    fn rebuild_rereads_only_new_or_changed_files() {
        let v = vault_with_tags();
        let idx = TagIndex::default();
        assert_eq!(idx.get_or_build(v.path()).unwrap().notes.len(), 3);
        assert_eq!(idx.doc_reads(v.path()), 3);

        // Nothing changed: an invalidated rebuild reads no file.
        idx.invalidate(v.path());
        assert_eq!(idx.get_or_build(v.path()).unwrap().notes.len(), 3);
        assert_eq!(idx.doc_reads(v.path()), 3);

        // `a` gets new tags (and a new size), `b` is deleted.
        fsx::atomic_write(
            &v.path().join("notes/a.md"),
            b"---\ntags: [changed, tags, here]\n---\nnew body",
        )
        .unwrap();
        std::fs::remove_file(v.path().join("notes/b.md")).unwrap();
        idx.invalidate(v.path());
        let snap = idx.get_or_build(v.path()).unwrap();
        assert_eq!(idx.doc_reads(v.path()), 4, "only a.md is re-read");
        let mut rels: Vec<_> = snap.notes.iter().map(|d| d.meta.rel_path.clone()).collect();
        rels.sort();
        assert_eq!(rels, vec!["journal/2026/05/2026-05-09.md", "notes/a.md"]);
        let a = snap
            .notes
            .iter()
            .find(|d| d.meta.rel_path == "notes/a.md")
            .unwrap();
        assert_eq!(a.meta.tags, vec!["changed", "tags", "here"]);
        assert_eq!(
            a.snippet,
            build(v.path())
                .unwrap()
                .notes
                .iter()
                .find(|d| d.meta.rel_path == "notes/a.md")
                .unwrap()
                .snippet
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_failed_read_is_not_cached() {
        use std::os::unix::fs::PermissionsExt;
        let v = vault_with_tags();
        let a = v.path().join("notes/a.md");
        std::fs::set_permissions(&a, std::fs::Permissions::from_mode(0o000)).unwrap();
        if std::fs::read(&a).is_ok() {
            return; // running as root: permissions are not enforced
        }
        let idx = TagIndex::default();
        idx.get_or_build(v.path()).unwrap();
        // Readable again; chmod keeps mtime and size.
        std::fs::set_permissions(&a, std::fs::Permissions::from_mode(0o644)).unwrap();
        idx.invalidate(v.path());
        let snap = idx.get_or_build(v.path()).unwrap();
        let doc = snap
            .notes
            .iter()
            .find(|d| d.meta.rel_path == "notes/a.md")
            .unwrap();
        assert_eq!(doc.meta.tags, vec!["work", "idea"]);
    }

    #[test]
    fn concurrent_misses_share_one_build() {
        let v = vault_with_tags();
        let idx = TagIndex::default();
        let calls = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let barrier = Arc::new(std::sync::Barrier::new(4));
        let handles: Vec<_> = (0..4)
            .map(|_| {
                let (idx, calls, barrier) = (idx.clone(), calls.clone(), barrier.clone());
                let root = v.path().to_path_buf();
                std::thread::spawn(move || {
                    barrier.wait();
                    idx.get_or_build_with(&root, |r| {
                        calls.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                        std::thread::sleep(std::time::Duration::from_millis(50));
                        build(r)
                    })
                    .unwrap()
                })
            })
            .collect();
        let snaps: Vec<_> = handles.into_iter().map(|h| h.join().unwrap()).collect();
        assert_eq!(calls.load(std::sync::atomic::Ordering::SeqCst), 1);
        assert!(snaps.windows(2).all(|w| Arc::ptr_eq(&w[0], &w[1])));
    }

    #[test]
    fn deleting_and_recreating_with_same_size_is_reread() {
        // Same size, different content and a later mtime: must be seen.
        let v = vault_with_tags();
        let idx = TagIndex::default();
        idx.get_or_build(v.path()).unwrap();
        let path = v.path().join("notes/b.md");
        let old = std::fs::metadata(&path).unwrap().modified().unwrap();
        fsx::atomic_write(&path, b"---\ntags: [xyzw]\n---\nbody").unwrap();
        let f = std::fs::File::options().write(true).open(&path).unwrap();
        f.set_modified(old + std::time::Duration::from_secs(2))
            .unwrap();
        idx.invalidate(v.path());
        let snap = idx.get_or_build(v.path()).unwrap();
        let b = snap
            .notes
            .iter()
            .find(|d| d.meta.rel_path == "notes/b.md")
            .unwrap();
        assert_eq!(b.meta.tags, vec!["xyzw"]);
    }

    #[cfg(unix)]
    #[test]
    fn symlinked_notes_folder_outside_the_vault_is_not_indexed() {
        let v = tempdir().unwrap();
        let outside = tempdir().unwrap();
        fsx::atomic_write(&outside.path().join("x.md"), b"- [ ] secret").unwrap();
        std::os::unix::fs::symlink(outside.path(), v.path().join("notes")).unwrap();
        fsx::atomic_write(&v.path().join("journal/2026/05/2026-05-09.md"), b"day").unwrap();
        let snap = TagIndex::default().get_or_build(v.path()).unwrap();
        let rels: Vec<_> = snap
            .notes
            .iter()
            .map(|d| d.meta.rel_path.as_str())
            .collect();
        assert_eq!(rels, vec!["journal/2026/05/2026-05-09.md"]);
    }

    #[cfg(unix)]
    #[test]
    fn symlinked_notes_folder_inside_the_vault_is_indexed() {
        let v = tempdir().unwrap();
        fsx::atomic_write(&v.path().join("real-notes/x.md"), b"x").unwrap();
        std::os::unix::fs::symlink(v.path().join("real-notes"), v.path().join("notes")).unwrap();
        let snap = TagIndex::default().get_or_build(v.path()).unwrap();
        assert_eq!(snap.notes.len(), 1);
        assert_eq!(snap.notes[0].meta.rel_path, "notes/x.md");
    }

    #[test]
    fn clones_share_the_same_cache() {
        let v = vault_with_tags();
        let idx = TagIndex::default();
        let handle = idx.clone();
        let a = idx.get_or_build(v.path()).unwrap();
        let b = handle.get_or_build(v.path()).unwrap();
        assert!(Arc::ptr_eq(&a, &b));
        handle.invalidate(v.path());
        let c = idx.get_or_build(v.path()).unwrap();
        assert!(!Arc::ptr_eq(&a, &c));
    }

    #[test]
    fn parse_created_accepts_rfc3339_naive_and_date_only() {
        let at = |s: &str| match parse_created(s) {
            Some(Created::At(dt)) => dt,
            other => panic!("{s}: expected At, got {other:?}"),
        };
        let utc = at("2026-05-09T12:30:00Z");
        assert_eq!(utc.timestamp(), 1_778_329_800);
        let off = at("2026-05-09T14:30:00+02:00");
        assert_eq!(off.timestamp(), utc.timestamp());
        let naive = at("2026-05-09 14:30");
        assert_eq!(
            naive.format("%Y-%m-%d %H:%M").to_string(),
            "2026-05-09 14:30"
        );
        let naive_s = at("2026-05-09 14:30:15");
        assert_eq!(naive_s.format("%H:%M:%S").to_string(), "14:30:15");
        let naive_t = at("2026-05-09T08:05");
        assert_eq!(naive_t.format("%H:%M").to_string(), "08:05");
        assert_eq!(
            parse_created("2026-05-09"),
            Some(Created::Date(NaiveDate::from_ymd_opt(2026, 5, 9).unwrap()))
        );
        assert_eq!(parse_created("yesterday"), None);
        assert_eq!(parse_created("2026-13-40"), None);
        assert_eq!(parse_created(""), None);
    }

    #[test]
    fn clip_detection_and_host() {
        let fm = |h: &str| notes::parse_front_matter(h).0;
        assert!(is_clip(&fm("---
source_url: https://a.com/x
---
")));
        assert!(is_clip(&fm("---
clip_type: article
---
")));
        assert!(is_clip(&fm("---
imported_from: web-clipper
---
")));
        assert!(!is_clip(&fm("---
imported_from: evernote
---
")));
        assert!(!is_clip(&fm("---
title: x
---
")));
        assert_eq!(
            url_host("https://user@Example.COM:8080/a?b#c").as_deref(),
            Some("example.com")
        );
        assert_eq!(url_host("http://[::1]:80/").as_deref(), Some("::1"));
        assert_eq!(url_host("example.org/path").as_deref(), Some("example.org"));
        assert_eq!(url_host("https:///x"), None);
    }

    #[test]
    fn index_carries_created_kind_and_source_host() {
        let v = tempdir().unwrap();
        fsx::atomic_write(
            &v.path().join("notes/clip.md"),
            b"---
created: \"2026-05-09 14:30\"
source_url: \"https://news.example.com/a\"
---
body",
        )
        .unwrap();
        fsx::atomic_write(
            &v.path().join("notes/plain.md"),
            b"---
created: 2026-05-09
---
",
        )
        .unwrap();
        let snap = TagIndex::default().get_or_build(v.path()).unwrap();
        let by = |rel: &str| snap.notes.iter().find(|d| d.meta.rel_path == rel).unwrap();
        let clip = by("notes/clip.md");
        assert_eq!(clip.doc_kind, DocKind::Clip);
        assert_eq!(clip.source_host.as_deref(), Some("news.example.com"));
        assert!(matches!(clip.created, Some(Created::At(_))));
        let plain = by("notes/plain.md");
        assert_eq!(plain.doc_kind, DocKind::Note);
        assert_eq!(plain.source_host, None);
        assert!(matches!(plain.created, Some(Created::Date(_))));
    }

    #[test]
    fn block_list_tags_are_indexed() {
        let v = tempdir().unwrap();
        fsx::atomic_write(
            &v.path().join("notes/obs.md"),
            b"---\r\ntags:\r\n  - alpha\r\n  - \"beta gamma\"\r\npinned: true\r\n---\r\nbody",
        )
        .unwrap();
        let snap = TagIndex::default().get_or_build(v.path()).unwrap();
        assert_eq!(snap.notes[0].meta.tags, vec!["alpha", "beta gamma"]);
        assert!(snap.notes[0].meta.pinned);
    }

    #[test]
    fn content_cache_hits_rereads_changed_and_drops_deleted() {
        let v = tempdir().unwrap();
        let abs = v.path().join("notes/a.md");
        fsx::atomic_write(&abs, b"Hello").unwrap();
        let idx = TagIndex::default();
        idx.with_contents(v.path(), |c| {
            assert_eq!(c.get("notes/a.md", &abs).unwrap().lower, "hello");
            assert_eq!(c.get("notes/a.md", &abs).unwrap().text, "Hello");
            assert_eq!(c.reads(), 1, "second get is a hit");
        });
        // A changed size (and mtime) forces a re-read.
        fsx::atomic_write(&abs, b"Hello World").unwrap();
        let mtime = std::fs::metadata(&abs).unwrap().modified().unwrap();
        idx.with_contents(v.path(), |c| {
            assert_eq!(c.get("notes/a.md", &abs).unwrap().lower, "hello world");
            assert_eq!(c.reads(), 2);
        });
        // Same size, new mtime: also re-read.
        fsx::atomic_write(&abs, b"HELLO WORLD").unwrap();
        let f = std::fs::File::options().write(true).open(&abs).unwrap();
        f.set_modified(mtime + std::time::Duration::from_secs(5))
            .unwrap();
        drop(f);
        idx.with_contents(v.path(), |c| {
            assert_eq!(c.get("notes/a.md", &abs).unwrap().text, "HELLO WORLD");
            assert_eq!(c.reads(), 3);
        });
        std::fs::remove_file(&abs).unwrap();
        idx.with_contents(v.path(), |c| {
            assert!(c.get("notes/a.md", &abs).is_none());
            assert!(c.is_empty(), "deleted file dropped");
        });
    }

    #[test]
    fn content_cache_is_dropped_on_vault_switch_and_pruned() {
        let v1 = tempdir().unwrap();
        let v2 = tempdir().unwrap();
        let a = v1.path().join("notes/a.md");
        let b = v1.path().join("notes/b.md");
        fsx::atomic_write(&a, b"a").unwrap();
        fsx::atomic_write(&b, b"b").unwrap();
        let idx = TagIndex::default();
        idx.with_contents(v1.path(), |c| {
            c.get("notes/a.md", &a);
            c.get("notes/b.md", &b);
            c.retain(|rel| rel == "notes/a.md");
            assert_eq!(c.len(), 1);
        });
        idx.with_contents(v2.path(), |c| assert!(c.is_empty()));
        idx.with_contents(v1.path(), |c| assert!(c.is_empty()));
    }

    #[test]
    fn missing_notes_and_journal_dirs_return_empty_not_error() {
        let v = tempdir().unwrap();
        let idx = TagIndex::default();
        let snap = idx.get_or_build(v.path()).unwrap();
        assert!(snap.notes.is_empty());
    }
}
