# Design: p1-incremental-tag-index

## 1. Per-vault build state

```rust
struct Slot {
    generation: u64,
    snapshot: Option<Arc<TagSnapshot>>,
    /// Single-flight lock for builds of this vault; also owns the
    /// per-file document cache the builds reuse.
    builder: Arc<StdMutex<DocCache>>,
}

pub(crate) struct DocCache {
    entries: HashMap<PathBuf, CachedDoc>,   // abs path →
    reads: u64,                             // test counter
}
struct CachedDoc { modified: Option<SystemTime>, size: u64, doc: Option<IndexedDoc> }
```

`doc: None` remembers a file whose meta failed to parse, so it is not
re-read either.

Review changes (Codex): entries no longer own an `IndexedDoc`. Each holds
`at: Option<usize>`, a position in `prev: Arc<TagSnapshot>` — the snapshot
the last incremental build produced, which is the same `Arc` the slot
serves — so documents are resident once. `build_incremental` builds a new
entry map and sets `staged`; `get_or_build_cached` adopts the new `Arc` as
`prev` right after the build, even when a racing write stops it from being
installed. A file whose read failed, or whose mtime/size changed between the
stat and the read, is not cached (review R1).

## 2. Build

`build_incremental(root, &mut DocCache)`:

1. `collect_taggable_files(root)` (unchanged walk).
2. Per file: `fs::metadata`; on hit (same `modified` and `len`) clone the
   cached doc; otherwise read, parse as today, store.
3. Remove cache entries for paths not seen this walk.

The old `build(root)` stays for the injectable test builder path.

## 3. Single-flight

`get_or_build_with` keeps its signature (existing tests unchanged) and
delegates to `get_or_build_cached(root, FnMut(&Path, &mut DocCache))`:

```
loop up to MAX_BUILD_ATTEMPTS:
  map lock: snapshot? → return; else (generation, builder Arc)
  lock builder (waits for a running build)
  map lock: snapshot now installed? → return it
  build with the cache; map lock: generation unchanged → install & return
```

Waiting readers re-check after the running build finishes, so N concurrent
misses cost one build. Retries after a racing write are now cheap (only the
changed file is re-read).

Lock order: the map lock is never held while waiting for a builder lock.

## 4. Interfaces

No IPC change. `TagIndex` public API unchanged.
