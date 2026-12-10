---
reviewer: codex (OpenAI GPT family)
role: code+security+performance
homogeneous: false
base: 4399037
date: 2026-12-11
---

## Findings

| ID | Severity | File:line | Finding | Failure scenario | Status |
|---|---|---|---|---|---|
| R1 | blocking | `apps/desktop/src-tauri/src/commands/journal.rs:858`, `apps/desktop/src-tauri/src/commands/journal.rs:885`, `.github/workflows/ci.yml:93` | Both new journal regression tests use `std::fs::write` outside `services/`. The CI filesystem-write guard scans test code too. `pnpm check` omits that guard. | The CI Guards job rejects `3673a2a` even when all 917 frontend and 594 Rust tests pass. | fixed (fixtures use fsx::atomic_write; guard run locally: clean) |
| R2 | blocking | `apps/desktop/src-tauri/src/commands/search.rs:101`, `apps/desktop/src-tauri/src/services/watcher.rs:252`, `apps/desktop/src-tauri/src/services/watcher.rs:267`, `apps/desktop/src-tauri/src/services/watcher.rs:332` | The deferred search containment issue can persist after the watcher flushes. The watcher drops paths that now resolve outside the vault. If it drops the entire batch, it keeps the old snapshot, and search still opens its lexical paths without a containment check. | A filesystem update replaces a previously indexed Markdown file with an outside symlink. If all paths in the watcher batch are filtered, subsequent searches can return outside excerpts until an unrelated change invalidates the snapshot. The link can stay fixed throughout those searches. | fixed (the watcher invalidates the index when a vault path no longer resolves inside; test a_path_that_now_resolves_outside_still_invalidates_the_index, seen failing first) |
| R3 | major | `apps/desktop/src-tauri/src/services/index.rs:432`, `apps/desktop/src-tauri/src/services/index.rs:448`, `apps/desktop/src-tauri/src/services/index.rs:480`, `apps/desktop/src-tauri/src/services/notes.rs:421` | The failed-read fix can still cache a missing document when the content read succeeds and the separate metadata lookup fails. Cache admission checks the read and the final stat, so it can store `at: None` after a transient metadata failure. | During a rebuild, a note moves away after its content is read and returns after metadata construction fails but before the final stat. Its original mtime and size match, so the next rebuild reuses the cached omission and keeps the note out of the index until the key changes or the entry is evicted. | fixed (a file whose meta could not be built is never cached; inspection only — the race cannot be triggered from a test) |

## Not checked

- Relied on the supplied `pnpm check` result. Did not rerun the suite, exercise watcher delivery or index races at runtime, or benchmark memory and rebuild latency.
- Excluded SFTP, Windows junction and UNC runtime behavior, and link swaps between a fresh containment check and filesystem I/O.