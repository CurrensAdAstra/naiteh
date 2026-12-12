# Proposal: b-m2-backup-read-errors

Addresses review item **B-M2** (`docs/code-review-2026-10-13.md`) and assessment
rank 1 (`docs/architecture/assessment-2026-11-26.md`). Requirements touched:
FR-10, BR-14, NFR-02 (`docs/requirements/baseline-2026-11-26.md`).

## Current behaviour

Observed in code at `082c9cc` (verified by reading the code):

- `services/backup.rs:753-788` `walk_files` builds the local file list.
  - If `read_dir` fails on the vault root it returns `Io` (`:762`).
  - If `read_dir` fails on a **subdirectory** it skips that whole subtree
    without telling anyone (`:763`).
  - A name that is not valid UTF-8 is skipped (`:766-768`).
  - An entry whose `symlink_metadata` fails is skipped (`:777-779`).
- `services/backup.rs:791-807` `scan_local` skips any file whose
  `std::fs::read` fails, for any reason: permission denied, a sharing
  violation (an antivirus or Drive lock on Windows), or the file vanishing
  (`:794-796`, comment "vanished / unreadable — next run").
- `services/backup.rs:817-831` `plan` marks for trash every manifest entry
  that is absent from the local listing (`:825-829`).
- `services/backup.rs:1016-1029` `run_backup` then moves each of those remote
  copies into `.naiteh-backup/trash/<stamp>/` and removes them from the
  manifest.
- In the upload loop, a read failure skips the file silently but still counts
  it as done (`:998-1011`).
- The run reports success, and `BackupRunResult` has no field for files that
  were skipped (`commands/backup.rs:40-48`). The UI summary shows only
  uploaded / trashed / unchanged (`features/settings/sections/BackupSection.tsx:42-45`).

Consequence: one transient I/O error on a file, or on a folder, moves the
remote copy of that file or folder to trash and reports success. Data is not
lost, because trash keeps it (BR-14), but the mirror no longer holds the file
and the user is not told. [확인됨]

Inferred:

- On Windows, sharing violations from antivirus or Drive are the realistic
  trigger. [추론]
- Non-UTF-8 names cannot appear in the manifest, whose keys are `String`, so
  they cannot cause a trash. They are only silently not backed up. [추론,
  based on `Manifest.files: BTreeMap<String, _>` at `:738`]

## Why

A backup must never shrink because the app failed to *read* a file. Only
files that are really gone from the vault should go to the target's trash.
Skipped files must be visible, so the user knows the mirror is incomplete.

## What changes

1. The local scan tells two cases apart:
   - **missing** (`NotFound`): the file was really deleted; trash its remote
     copy as today.
   - **unreadable** (any other error on a file, a subdirectory, or its
     metadata): protected.
2. A protected path, or anything under a protected folder, is never planned
   for trash. Its manifest entry is kept as is.
3. A run counts the files it could not read or upload as `skipped`. The count
   appears in the run result: a new `BackupRunResult.skipped` field, an
   additive IPC change. The Backup settings summary shows it when it is
   non-zero.
4. Names that are not valid UTF-8 are counted as skipped instead of being
   ignored.

## Must not change

- Real local deletions are still moved to remote trash.
- Exclusion rules (`is_excluded`), the manifest format, the vault-mismatch
  refusal and the "never delete" behaviour stay the same.
- A failure to read the **vault root** still fails the whole run with `Io`.
- Compare (`backup_compare`), restore, and remote listing
  (`LocalDirFs::list_files`) behave exactly as before.
- No existing test is removed, skipped or loosened.

## Out of scope

- B-M1 (a backup is not a snapshot), B-H1 (symlink escape on the target),
  B-L1 (concurrent runs against the same folder).
- Showing *which* files were skipped. Only the count is surfaced; listing
  paths is a later UX change.
- Making Compare tell unreadable files apart from missing ones.

## Open questions

None that change scope. Decision: a run with `skipped > 0` and no other
error is still a **successful** run (`error: null`), so auto-backup timing is
unchanged. A skipped file is retried on the next run that happens — a manual
run, or an automatic run after the next vault change. It is **not** retried by
the scheduler on its own, and the skipped count is not persisted across
restarts (review R1). Making `skipped > 0` keep a target due is a follow-up
for the user to decide.
