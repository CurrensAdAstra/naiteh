# Proposal: p1-incremental-tag-index

## Why

The 2026-11-26 assessment (item 2, "new P1") found that every write drops
the whole tag snapshot and the next read re-reads and re-parses every
Markdown file under `notes/` and `journal/`. Autosave fires a write every
few seconds while typing, and Home, the notes list and the timeline read the
index after each save, so the vault-size I/O repeats constantly. The
home-dashboard performance review (P2) added that concurrent readers each
run their own full build, and retry it up to three times when a write lands
mid-build.

## Current behaviour (confirmed in `services/index.rs`)

- `invalidate(root)` bumps the slot generation and drops the snapshot.
- `get_or_build` with no snapshot runs `build()` outside any lock: every
  file is read (`read_to_string`) and parsed, even if unchanged.
- Several readers that miss at the same time each run `build()`. A
  generation change during a build makes each of them rescan, up to 3 times.
- 24 write paths call `invalidate`; the watcher calls it for external
  changes.

## What changes

- Rebuilds are incremental: each vault keeps the last parsed document per
  file, keyed by full-precision modification time and size. A rebuild still
  lists the folders and stats every file, but reads and parses only new or
  changed files and drops deleted ones.
- Rebuilds are single-flight per vault: a reader that misses waits for a
  build already running and then uses its snapshot.
- The invalidation contract is unchanged (no write path changes).

## Out of scope

- Updating the snapshot in place from the write path (no full directory
  walk). Listing and stat-ing stays O(N) but without reads.
- Coarse-timestamp filesystems: an external edit that keeps the size and
  lands within the same timestamp tick is not seen until the next change
  (same trade-off as the existing search `ContentCache` and `TaskCache`).
- Unreadable notes (assessment M4) and failing subfolders (D2).

## Impact

Rust `services/index.rs` only. Wiki `vault-and-data.md` / `ipc-api.md`
(index caching note) if they describe rebuild cost.
