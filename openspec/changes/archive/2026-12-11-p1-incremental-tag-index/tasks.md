# Tasks: p1-incremental-tag-index

```
Roles: Lead Architect=Claude Code (main session) · Developer=Claude Code (main session)
       Test Engineer=Claude Code (main session; tests written and seen failing first)
       Code Reviewer=Codex CLI (cross-model)
       Performance=Codex CLI (cross-model; index path)
       Security=n/a (no IPC, paths, credentials or network change)
```

## 1. Failing tests (red)

- [x] 1.1 `rebuild_rereads_only_new_or_changed_files` (scenarios "Nothing changed", "One note edited, one deleted"; snippet equals a full build)
- [x] 1.2 `concurrent_misses_share_one_build` (scenario "Four readers at once")
- [x] 1.3 `deleting_and_recreating_with_same_size_is_reread` (guards the mtime key; passes before and after)
- [x] 1.4 Existing index tests unchanged and green (`invalidate_during_rebuild_does_not_install_stale_snapshot`, `persistent_racing_writes_serve_uncached_result`, …)

## 2. Implementation

- [x] 2.1 `Slot.builder: Arc<Mutex<DocCache>>` (design §1)
- [x] 2.2 `build_incremental` + shared `index_file` (design §2)
- [x] 2.3 `get_or_build_cached` single-flight; `get_or_build_with` kept for tests (design §3)

## 3. Verify and docs

- [x] 3.1 `pnpm check`
- [x] 3.2 Wiki: concurrency-safety.md (Tag index)
- [x] 3.3 Codex code + performance review (reviews/code-performance-codex.md): R1 failed/raced reads not cached (test `a_failed_read_is_not_cached`, seen failing first), R2 wording qualified, R3 cache points into the served snapshot
