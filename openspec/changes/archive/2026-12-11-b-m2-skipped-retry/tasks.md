# Tasks: b-m2-skipped-retry

```
Roles: Lead Architect=Claude Code (main session) · Developer=Claude Code (main session)
       Test Engineer=Claude Code (main session; small change, tests written first)
       Code Reviewer=Codex CLI (cross-model)
       Security=n/a (no paths, IPC gating, credentials or network touched)
       Performance=n/a (constant-time scheduler check)
```

## 1. Failing tests (red)

- [x] 1.1 Rust `is_due_retries_skipped_runs`: scenarios "Skipped run is retried" and "Clean run goes idle"
- [x] 1.2 Rust `record_run_outcome`: success stores the count, failure keeps it ("Failed run keeps the previous count")
- [x] 1.3 Rust: old target JSON without `lastSkipped` loads with 0
- [x] 1.5 Rust `plan_protected_ignores_case_when_matching_protected_paths` (review R1)
- [x] 1.6 Rust unix `non_utf8_symlinks_are_not_counted_as_skipped` (review R3); R2 (iterator errors) verified by inspection, it cannot be triggered from a test
- [x] 1.4 Vitest `BackupSection`: status line shows "3 skipped (unreadable) on last run"; nothing when 0

## 2. Implementation

- [x] 2.1 `StoredTarget.last_skipped`, view field, `record_run_outcome` helper (design §1–2)
- [x] 2.2 `is_due` (design §3)
- [x] 2.4 Review fixes (design §5)
- [x] 2.3 TS type and status line (design §4)

## 3. Verify and docs

- [x] 2.5 Codex review fixes R1–R3 (reviews/code-codex.md)
- [x] 3.1 `pnpm check`
- [x] 3.2 Wiki: ipc-api.md, app-config.md, vault-and-data.md
