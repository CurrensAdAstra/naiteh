# Proposal: b-m2-skipped-retry

## Why

`b-m2-backup-read-errors` made a run keep the backup of a file it could not
read and report it as `skipped`. Its code review (R1) found that the
scheduler does not come back for those files: a run with `skipped > 0` has
`error: None`, so it counts as a success, and auto-backup only runs again
after another edit (`changed_since_last_run`) or after a failed run
(`last_error`). The skipped count is also not stored, so after a restart
nothing says the mirror is incomplete. The user decided on 2026-12-11
("do it all", choosing the recommended option) that skipped files should
make the target due again.

## Current behaviour

- `services/backup.rs` `is_due`: due only when enabled, auto, runnable,
  `(vault_changed || last_error.is_some())`, and the interval has passed.
- `commands/backup.rs` run: stores `last_attempt_at`, `last_backup_at`
  (success only) and `last_error`. `skipped` lives only in the in-memory
  result and the `backup:done` event.
- Backup settings show `Last backup: …` and `Last error: …` per target.

## What changes

- `StoredTarget` gains `lastSkipped: number` (persisted, default 0). A run
  stores the count it reported; a failed run keeps the previous value
  (nothing was re-checked).
- `is_due` treats `lastSkipped > 0` like `lastError`: the target is due again
  after the interval without another edit.
- `BackupTarget` (IPC view) gains `lastSkipped`. The target row shows
  "N skipped (unreadable) on last run" when it is greater than zero.

### Cross-model review of b-m2 (Codex, 2026-12-11)

The archived change was reviewed again by Codex
(`archive/2026-11-26-b-m2-backup-read-errors/reviews/code-codex.md`). Its
three findings are fixed here:

- R1: protected paths are matched case-insensitively, so a folder whose
  spelling changed only in letter case on a case-insensitive vault still
  keeps its backup.
- R2: a folder whose listing yields several errors is counted once.
- R3: a non-UTF-8 symlink is not counted as skipped (symlinks are never
  backed up).

## Out of scope

- Retrying sooner than the interval.
- Listing which files were skipped.

## Impact

- Rust: `services/backup.rs`, `commands/backup.rs`.
- TS: `lib/api/backup.ts`, `features/settings/sections/BackupSection.tsx`.
- Wiki: `ipc-api.md` (BackupTarget), `app-config.md` (target JSON),
  `vault-and-data.md` (scheduler).
