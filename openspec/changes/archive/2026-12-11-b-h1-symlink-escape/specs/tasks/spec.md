## ADDED Requirements

### Requirement: Only files inside the vault are indexed

The index (tags, search, timeline, tasks) SHALL NOT include files whose
resolved location is outside the vault, even when `notes/` or `journal/`
itself is a symlink.

#### Scenario: notes is a symlink to outside
- **GIVEN** `<vault>/notes` is a symlink to a folder outside the vault containing `x.md` with `- [ ] secret`
- **WHEN** tasks are listed
- **THEN** no item from `x.md` is returned
