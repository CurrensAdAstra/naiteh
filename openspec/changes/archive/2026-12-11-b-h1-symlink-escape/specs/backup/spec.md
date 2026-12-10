## ADDED Requirements

### Requirement: Backup folder containment

Every file operation on a folder backup target (read, write, rename,
delete) SHALL stay inside the target folder after resolving symlinks. An
operation whose path resolves outside it SHALL fail with an invalid-path
error and SHALL NOT touch the outside file.

#### Scenario: Symlink to outside in the target folder
- **GIVEN** the target folder contains `notes` as a symlink to a folder outside the target
- **WHEN** a backup run uploads `notes/a.md`, or the user reads `notes/a.md` from that target
- **THEN** the operation fails with an invalid-path error and no file outside the target is read or written
