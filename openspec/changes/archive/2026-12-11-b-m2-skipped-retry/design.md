# Design: b-m2-skipped-retry

## 1. Stored field

`StoredTarget.last_skipped: usize`, `#[serde(default)]`, camelCase
`lastSkipped`. Old `backup-targets` files load with 0. The view copies it.

## 2. Recording

`services::backup::record_run_outcome(t, now, err, skipped)`, called from
the `modify_target` closure in `commands/backup.rs` after a run:

```rust
t.last_attempt_at = Some(now);
if err.is_none() {
    t.last_backup_at = Some(now);
    t.last_skipped = skipped;   // the run's count
}
t.last_error = err;
```

A failed run leaves `last_skipped` as it was.

`run_one` stores the outcome inside the same blocking worker that holds the
per-target run guard, so a later run cannot start (and save) before this
run's outcome is written; an older outcome can never overwrite a newer one
(review R3). If `modify_target` fails, the result's `error` becomes "Backup
finished, but its status could not be saved: …" so the user is told the
retry state is not recorded (review R2).

## 3. Scheduler

```rust
let retry = t.last_error.is_some() || t.last_skipped > 0;
if !(t.enabled && t.auto_backup && t.runnable() && (vault_changed || retry)) { return false; }
```

The interval check is unchanged, so a file that stays unreadable is retried
at most once per interval.

## 4. UI

`BackupTarget.lastSkipped: number` in TS. In the target status line, after
"Last backup", when `lastSkipped > 0`: `· N skipped (unreadable) on last run`
in the warning style.

## 5. Review fixes for b-m2

- `plan_protected` folds the protected set and each candidate key with
  `fold_case` (`to_uppercase().to_lowercase()`, so `ς`/`Σ`/`σ` meet;
  review R1 of this change) before `is_protected`. Skipped entirely when nothing is
  protected, so a clean run allocates nothing extra.
- `walk_files_detailed`: a `folder_counted` flag per directory, so nameless
  iteration errors add 1 per folder.
- Non-UTF-8 names: `entry.file_type()` is checked first; a symlink is
  ignored like any other symlink.

## 6. Interfaces

- IPC: `BackupTarget` gains `lastSkipped: number`. No new command.
- Config file: target JSON gains `"lastSkipped": 0`.
