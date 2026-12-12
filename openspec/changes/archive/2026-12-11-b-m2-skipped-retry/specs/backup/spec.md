## ADDED Requirements

### Requirement: Skipped files keep a target due

The app SHALL store, per backup target, how many items the last successful
run skipped. While that count is greater than zero, automatic backup SHALL
treat the target as due once its interval has passed, even if the vault has
not changed. The Backup settings SHALL show the stored count while it is
greater than zero, including after a restart.

#### Scenario: Skipped run is retried without another edit

- **GIVEN** an auto-backup target whose last run succeeded with `skipped = 1`
- **AND** the vault has not changed since that run
- **WHEN** the scheduler checks the target after the interval has passed
- **THEN** the target is due

#### Scenario: Clean run goes idle again

- **GIVEN** a target whose previous run skipped 1 item
- **WHEN** a later run succeeds with `skipped = 0`
- **THEN** the stored count is 0 and an unchanged vault no longer makes the target due

#### Scenario: Failed run keeps the previous count

- **GIVEN** a target whose last run skipped 2 items
- **WHEN** a later run fails with an error
- **THEN** the stored count is still 2

#### Scenario: Settings show the stored count

- **GIVEN** a target with `lastSkipped = 3`
- **WHEN** the Backup settings are shown
- **THEN** the target status says "3 skipped (unreadable) on last run"

### Requirement: Protection ignores letter case

When deciding whether a target file may be trashed, a backup run SHALL treat
an unreadable vault path as protecting every manifest path that matches it,
or lies under it, ignoring letter case.

#### Scenario: Folder spelling differs only in case

- **GIVEN** the manifest lists `notes/Project/a.md`
- **AND** the vault folder is now listed as `notes/project` and cannot be read
- **WHEN** a backup run executes
- **THEN** `notes/Project/a.md` is not moved to trash
