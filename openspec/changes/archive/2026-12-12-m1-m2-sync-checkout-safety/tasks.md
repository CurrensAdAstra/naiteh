# Tasks: m1-m2-sync-checkout-safety

```
Roles: Lead Architect=Claude Code (main session) · Developer=Claude Code (main session)
       Test Engineer=Claude Code (main session; tests written first)
       Code Reviewer=Codex CLI (cross-model)
       Security=Codex CLI (working-tree writes, sidecar paths)
       Performance=n/a (same checkouts, no new scans)
```

## 1. Failing tests (red)

- [x] 1.1 `outside_edit_during_fast_forward_is_not_overwritten`
- [x] 1.2 `untracked_file_where_remote_adds_one_is_not_overwritten`
- [x] 1.3 `outside_edit_during_clean_merge_is_not_overwritten`
- [x] 1.4 `outside_edit_during_conflicted_merge_writes_no_sidecars`
- [x] 1.5 `sync_after_refused_checkout_merges_the_outside_edit`
- [x] 1.6 `failed_pending_merge_save_removes_the_sidecars`

## 2. Implementation

- [x] 2.1 test hook, `safe_checkout`, reorder adopt / fast-forward / clean merge (design §1, §4)
- [x] 2.2 `plan_sidecars` / `write_planned_sidecars`, conflict order (design §2)

## 3. Verify and docs

- [x] 3.1 `pnpm check` and CI guards
- [x] 3.2 Codex code + security review, fixes (R1, R5–R8 fixed; R2–R4 accepted, design §3)
- [x] 3.4 Review tests: first sync, join, ignored file, machine-local state, uninspectable sidecar
- [x] 3.5 Codex re-review: N1, N3, N5, N6 and R5 remainder fixed; N2, N4 accepted
- [x] 3.3 Wiki: vault-and-data.md (sync), concurrency-safety.md
