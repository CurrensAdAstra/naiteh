# Tasks: b-m2-backup-read-errors

```
Roles: Lead Architect=Claude Code (main session) · Developer=Claude Code (main session)
       Test Engineer=test-engineer subagent (separate context)
       Code Reviewer=Codex CLI if installed, else code-reviewer subagent (homogeneous: true)
       Security=n/a (no renderer-supplied paths, IPC gating, credentials or network touched)
       Performance=performance-engineer subagent (backup scanning path)
```

## 1. Failing tests (red)

- [x] 1.1 Rust `plan_protected`: a protected file and a file under a protected folder are not trashed; an unprotected missing file is trashed; `plan` with no protection gives the same result as today (pure, runs on all OSes)
- [x] 1.2 Rust `#[cfg(unix)]` `run_keeps_backup_of_unreadable_file`: scenario "File exists but cannot be read" (`chmod 000`, skip the assertions if the file is still readable, e.g. when running as root)
- [x] 1.3 Rust `#[cfg(unix)]` `run_keeps_backup_of_unlistable_folder`: scenario "Subfolder cannot be listed"
- [x] 1.4 Rust: the existing `run_uploads_incrementally_and_trashes_instead_of_deleting` still passes unchanged (scenario "Real deletion is still trashed"), and `RunOutcome.skipped == 0` on a clean run
- [x] 1.5 Vitest `BackupSection`: summary shows "1 skipped (unreadable)" when `skipped = 1`, and the text is unchanged when `skipped = 0`
- [x] 1.6 Confirm each new test fails for the expected reason before implementing

## 2. Implementation

- [x] 2.1 `walk_files_detailed`, with `walk_files` kept as a wrapper (design §1)
- [x] 2.2 `LocalScan` and `scan_local_detailed`, with `scan_local` kept as a wrapper
- [x] 2.3 `plan_protected`, with `plan` delegating to it (design §2)
- [x] 2.4 `run_backup`: use the detailed scan and plan, count upload-time skips, add `RunOutcome.skipped` (design §3)
- [x] 2.5 `BackupRunResult.skipped` in Rust and TS; existing fixtures get `skipped: 0`; summary text change (design §4)

## 3. Verify

- [x] 3.1 Run the narrow tests, then `pnpm check`

## 4. Review (step 9)

- [x] 4.1 Code review: `reviews/code-<agent>.md`
- [x] 4.2 Performance review: `reviews/performance-<agent>.md` (the scan cost must stay O(files), with no extra reads)
- [x] 4.3 Fix findings with regression tests first, then re-run `pnpm check`

## 5. Docs and close

- [x] 5.1 `vault/wiki/ipc-api.md`: `BackupRunResult.skipped`
- [x] 5.2 `vault/wiki/vault-and-data.md` Backup: unreadable files keep their backup and are reported
- [x] 5.3 Tick B-M2 in `docs/code-review-2026-10-13.md` with the commit
- [x] 5.4 Archive the change (requirements go to `openspec/specs/backup/spec.md`)

## Notes

- 4.1/4.2 were homogeneous reviews (Claude reviewing Claude); Codex/Gemini CLI not installed. Findings R1–R6 and P1–P2 are all closed in `reviews/`.
- Added during step 10: `run_counts_upload_time_read_failures_and_keeps_old_backup` (R3), `non_utf8_names_count_as_skipped_unless_excluded` (R5).
- Follow-up for the user: R1, whether a run with `skipped > 0` should keep the target due for the scheduler.
