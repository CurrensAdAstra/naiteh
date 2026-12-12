# sync Specification

## Purpose

Required behaviour of vault sync (git-based backup destination). Facts
about the sync phases, sidecars and the pending merge live in
[vault/wiki/concurrency-safety.md](../../../vault/wiki/concurrency-safety.md)
and [vault/wiki/ipc-api.md → Sync](../../../vault/wiki/ipc-api.md).

## Requirements

### Requirement: Sync never overwrites a file changed outside naiteh

When a sync brings remote changes into the vault (adopting the remote,
fast-forward, clean merge, or a merge with conflicts), it SHALL NOT
overwrite, delete or replace a working-tree file whose content differs
from the last local commit and from the incoming version, nor an
untracked or ignored file at a path the remote adds. In that case the sync SHALL fail with a conflict error, leave the
branch, index and working tree unchanged, and write no conflict files.

#### Scenario: Outside edit during a fast-forward

- **GIVEN** the remote has a newer version of `notes/x.md` and the local branch is behind
- **AND** another program changes `notes/x.md` after the sync committed local changes
- **WHEN** the sync applies the remote changes
- **THEN** the sync fails with a conflict error
- **AND** `notes/x.md` still holds the other program's content
- **AND** the local branch has not moved

#### Scenario: Untracked file where the remote adds one

- **GIVEN** the remote adds `notes/new.md`
- **AND** another program creates `notes/new.md` locally after the sync committed local changes
- **WHEN** the sync applies the remote changes
- **THEN** the sync fails with a conflict error and the local `notes/new.md` is unchanged

#### Scenario: Outside edit during a clean merge

- **GIVEN** local and remote changed different files
- **AND** another program changes a file the remote also changed, after the sync committed local changes
- **WHEN** the sync merges
- **THEN** the sync fails with a conflict error, the file keeps the other program's content and no merge commit is made

#### Scenario: Outside edit during a conflicted merge

- **GIVEN** local and remote changed `notes/x.md` in incompatible ways and the remote also adds `notes/y.md`
- **AND** another program creates `notes/y.md` locally after the sync committed local changes
- **WHEN** the sync merges
- **THEN** the sync fails with a conflict error, `notes/y.md` keeps the other program's content, no conflict sidecar exists and no pending merge is saved

#### Scenario: The next sync succeeds

- **GIVEN** a sync failed because of an outside edit
- **WHEN** the user syncs again
- **THEN** the outside edit is committed and merged with the remote changes

#### Scenario: Ignored local file where the remote tracks one

- **GIVEN** the local `.gitignore` ignores `notes/private.md` and the remote tracks it
- **AND** another program creates `notes/private.md` locally during the sync
- **WHEN** the sync applies the remote changes
- **THEN** the sync fails with a conflict error and the local file is unchanged

### Requirement: Machine-local state never comes from the remote

A sync SHALL NOT write the remote's version of machine-local files
(`.naiteh/sync-state.json`, `.naiteh/workspace.json`, `.naiteh/tags.json`)
into the vault, even when the remote tracks them.

#### Scenario: An older client committed machine-local state

- **GIVEN** the remote tracks `.naiteh/workspace.json` and a `.naiteh/sync-state.json` with a pending merge
- **AND** the local vault has its own `.naiteh/workspace.json`
- **WHEN** the local vault syncs
- **THEN** the sync succeeds, the local `workspace.json` is unchanged and no pending merge is loaded from the remote

### Requirement: Conflict files always belong to a pending merge

A sync that writes conflict sidecars SHALL either save the pending merge
that lists them or remove them again before it reports the error, naming
any it could not remove. A sidecar that exists but cannot be inspected
SHALL keep the merge pending and be reported with its path.

#### Scenario: Saving the pending merge fails

- **GIVEN** a sync merge produces conflicts
- **AND** saving the pending merge fails
- **WHEN** the sync returns its error
- **THEN** no `*.conflict-*` file written by that sync remains in the vault
