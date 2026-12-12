# backup Specification

## Purpose

Required behaviour of in-app backups (one-way mirrors to Drive / SFTP targets).
Facts about IPC shapes and the backup layout live in
[vault/wiki/ipc-api.md → Backup targets](../../../vault/wiki/ipc-api.md) and
[vault/wiki/vault-and-data.md → Backup](../../../vault/wiki/vault-and-data.md).

## Requirements

### Requirement: Unreadable local files are never trashed on the target

A backup run SHALL move a target file to trash only when the matching vault
file no longer exists. If a vault file or folder exists but cannot be read
(for example permission denied, a sharing violation, or a metadata failure),
the run MUST keep the target copy of that path, and of every path under that
folder, and MUST keep their manifest entries unchanged.

#### Scenario: File exists but cannot be read

- **GIVEN** a target holds a backup of `notes/a.md` and `notes/b.md`
- **AND** `notes/b.md` still exists in the vault but reading it fails with an error other than "not found"
- **WHEN** a backup run executes
- **THEN** the target still holds `notes/b.md` and nothing for it is written under `.naiteh-backup/trash/`
- **AND** the manifest still lists `notes/b.md` with its previous hash
- **AND** the run result reports `trashed = 0` and `skipped = 1`

#### Scenario: Subfolder cannot be listed

- **GIVEN** a target holds backups of `notes/p/x.md` and `notes/p/y.md`
- **AND** listing the vault folder `notes/p` fails with an error other than "not found"
- **WHEN** a backup run executes
- **THEN** neither `notes/p/x.md` nor `notes/p/y.md` is moved to trash, and both keep their manifest entries

#### Scenario: Real deletion is still trashed

- **GIVEN** a target holds a backup of `notes/gone.md`
- **AND** `notes/gone.md` was deleted from the vault
- **WHEN** a backup run executes
- **THEN** the target copy moves to `.naiteh-backup/trash/<stamp>/notes/gone.md` and leaves the manifest, as before

### Requirement: Skipped files are reported

A backup run SHALL report, in its result, how many vault items it could not
back up: each unreadable file (during the scan or during upload), each
folder that could not be listed (counted once, whatever it contains), and
each non-UTF-8 name that would otherwise be backed up. A run whose only problem is skipped files
SHALL still complete without an error. The Backup settings summary SHALL
show the skipped count when it is greater than zero.

#### Scenario: Upload-time read failure is counted

- **GIVEN** `notes/c.md` is new or changed, and reading it fails when the run tries to upload it
- **WHEN** the backup run executes
- **THEN** `notes/c.md` is not uploaded, its previous manifest entry (if any) is kept, and the result reports it in `skipped`
- **AND** the result's `error` is null

#### Scenario: Summary shows skipped files

- **GIVEN** a run result with `uploaded = 2`, `trashed = 0`, `unchanged = 5`, `skipped = 1`, `error = null`
- **WHEN** the Backup settings section renders the summary
- **THEN** the text includes "1 skipped (unreadable)"
- **AND** a result with `skipped = 0` renders the same text as before this change
