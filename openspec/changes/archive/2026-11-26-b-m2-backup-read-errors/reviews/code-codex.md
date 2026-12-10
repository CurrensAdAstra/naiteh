---
reviewer: codex (OpenAI GPT family)
role: code
homogeneous: false
base: 082c9cc
date: 2026-12-11
---

## Findings

| ID | Severity | File:line | Finding | Failure scenario | Status |
|---|---|---|---|---|---|
| R1 | major (lead: the copy goes to trash, which is never deleted, so no data loss) | `apps/desktop/src-tauri/src/services/backup.rs:907`, `apps/desktop/src-tauri/src/services/backup.rs:934` | Protection uses exact string comparisons for paths and ancestors. On a case-insensitive vault filesystem, an unreadable path can still resolve under the spelling stored in the manifest while failing the protection check. | Back up `notes/Project/a.md`, change the folder spelling to `project`, then lose permission to list it. The scan protects `notes/project`, but the run moves the target copy of `notes/Project/a.md` to trash and removes its manifest entry. | fixed in b-m2-skipped-retry (plan_protected_ignores_case_when_matching_protected_paths) |
| R2 | minor | `apps/desktop/src-tauri/src/services/backup.rs:793`, `apps/desktop/src-tauri/src/services/backup.rs:800` | An unnamed directory iteration failure adds one skip per error, even though protection is recorded per folder and the spec counts an unlistable folder once. | A directory iterator returns two errors for one folder. The summary reports two skips for that folder. | fixed in b-m2-skipped-retry (counted once per folder; inspection only) |
| R3 | minor | `apps/desktop/src-tauri/src/services/backup.rs:812`, `apps/desktop/src-tauri/src/services/backup.rs:833` | The non-UTF-8 branch increments `skipped` before checking the entry type. It counts entries the backup would omit even if their names were valid UTF-8. | A Unix vault contains a symlink with a non-UTF-8 name that passes the exclusion filter. The run reports an unreadable item even though symlinks are outside the backup file set. | fixed in b-m2-skipped-retry (non_utf8_symlinks_are_not_counted_as_skipped) |

## Not checked

I used the supplied `pnpm check` result of 566 Rust and 895 frontend tests. I did not rerun the suite, exercise filesystem error paths on Windows or macOS, run a live Drive or SFTP backup, or benchmark large vaults. The review excluded uncommitted changes and the pre-existing target symlink, snapshot consistency, and concurrent-run issues.