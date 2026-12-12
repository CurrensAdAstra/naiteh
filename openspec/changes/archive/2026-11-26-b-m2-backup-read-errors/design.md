# Design: b-m2-backup-read-errors

## Approach

Keep the existing functions and their signatures, and add a detailed scan
alongside them. All changes stay inside `services/backup.rs`, plus one
additive DTO field.

### 1. Scan with protection info (`services/backup.rs`)

```rust
pub struct LocalScan {
    pub files: Listing,               // as today
    pub protected: BTreeSet<String>,  // rel paths (files or folders) that exist but could not be read
    pub skipped: usize,               // unreadable files + folders + non-UTF-8 names
}

fn walk_files_detailed(root, keep) -> Result<(Vec<(String, PathBuf, Metadata)>, BTreeSet<String>, usize), AppError>
pub fn scan_local_detailed(vault_root: &Path) -> Result<LocalScan, AppError>
```

- **`walk_files_detailed`** follows the current `walk_files` logic, with
  these differences:
  - The vault root failing `read_dir` is still a hard `Err(Io)`.
  - A subdirectory whose `read_dir` fails with an error other than
    `NotFound` is added to `protected` as a folder prefix and counted as
    skipped. If it fails with `NotFound`, it is ignored, as today.
  - An entry whose `symlink_metadata` fails with an error other than
    `NotFound` is added to `protected`.
  - A name that is not valid UTF-8 counts as skipped. There is nothing to
    protect, because it cannot be a manifest key.
  - Entries the `.flatten()` call drops (iterator errors) are counted as
    skipped. They have no name, so they cannot be protected individually.
    Because of that, their parent folder is added to `protected`.
- **`walk_files`** becomes a thin wrapper over `walk_files_detailed` that
  discards the extra data. `LocalDirFs::list_files` keeps calling it and
  behaves exactly as before.
- **`scan_local_detailed`** reads each file as `scan_local` does today:
  - A read that fails with `NotFound` leaves the file absent, so it is a real
    deletion and gets trashed.
  - A read that fails with any other error adds the file to `protected` and
    counts it as skipped.
- **`scan_local`** stays as is, as a wrapper that returns `.files`, so
  `backup_compare` (`commands/backup.rs:535`) is unchanged.

### 2. Planning

```rust
pub fn plan_protected(local: &Listing, remote: &BTreeMap<String, ManifestEntry>, protected: &BTreeSet<String>) -> Plan
```

`plan_protected` works like `plan`, but drops a remote key from `trash` when
`is_protected(key, protected)` holds: the key, one of its ancestor folders,
or `""` (the vault root) is in the set. It is checked with set lookups per
ancestor, O(depth · log P) per key (review P1). `plan` delegates to it with an
empty set and is now `#[cfg(test)]`, because no runtime caller remains; the
existing test `plan_classifies_new_changed_deleted_unchanged` is unchanged
(review R6).

### 3. Run

In `run_backup`:

- Use `scan_local_detailed` and `plan_protected`.
- In the upload loop, a read that fails with an error other than `NotFound`
  increments `skipped`. A read that fails with `NotFound` keeps today's
  behaviour: it is not uploaded, and its manifest entry is trashed on the
  next run.
- `RunOutcome` gains `pub skipped: usize`. It is the scan's count plus the
  upload-time count.
- The run still returns `Ok`.

### 4. IPC and UI (additive)

- `commands/backup.rs` `BackupRunResult` gains `skipped: usize`. It is
  serialized as `skipped`. It is `0` on the error path.
- `src/lib/api/backup.ts` `BackupRunResult` gains `skipped: number`, as a
  required field. Existing test fixtures that build this type get
  `skipped: 0` added. That edits the fixtures without changing any
  assertion.
- `BackupSection.tsx`:
  - `resultSummary` appends `, N skipped (unreadable)` when `N > 0`.
  - The aggregate summary (`:346-349`) sums `skipped` the same way.
  - When `skipped = 0`, the output is exactly the same as today.

### Facts to update

- `vault/wiki/ipc-api.md` → Backup targets: add `skipped` to the
  `BackupRunResult` shape.
- `vault/wiki/vault-and-data.md` → Backup: state that unreadable files keep
  their backup and are reported as skipped.
- No change to `architecture.md`. No ADR is needed: this is a local rule that
  follows from the existing "never delete" decision.

## Concurrency, platforms, data-loss risk

- No locks are added. The run is still guarded per target (`try_begin`).
- A path is protected only within a single run, so nothing persists.
- Error kinds: Windows sharing violations surface as `Other` or
  `PermissionDenied`, never `NotFound`, so they are protected. On Windows a
  file that is pending delete can return `PermissionDenied`. It is then
  protected for one run and trashed on a later run, once `NotFound` is
  reported. That is acceptable.
- Tests simulate an unreadable file with Unix permissions (`chmod 000`)
  under `#[cfg(unix)]`. On Windows they are skipped by `cfg`, which is not
  the same as `#[ignore]`. The pure planning tests (`plan_protected`) run on
  every OS.
- Root user: `chmod 000` does not block root. Each unix test checks that the
  file really is unreadable before asserting, and returns early if it is not,
  so CI runners that run as root don't give false failures.

## Alternatives considered

- **Fail the whole run on any read error.** One locked file would block every
  backup, so this is rejected.
- **Persist the protected set in the manifest.** It is unnecessary, because
  the manifest entry is simply kept.
