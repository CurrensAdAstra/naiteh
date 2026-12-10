# tasks Specification

IPC shape: [vault/wiki/ipc-api.md](../../../vault/wiki/ipc-api.md) →
"Tasks"; DTO: [vault/wiki/domain-model.md](../../../vault/wiki/domain-model.md) → "Tasks".

## Purpose

Tasks are GFM task-list items derived from the vault's Markdown; naiteh lists them read-only and never keeps a separate task store.

## Requirements

### Requirement: Vault task listing

The app SHALL list every GFM task item (`- [ ]`, `* [x]`, `1. [ ]`, …) in
Markdown files under `notes/` and `journal/`, with its document, 1-based
line, text and done state. Items inside fenced code blocks SHALL NOT be
listed. The listing SHALL require an unlocked session and SHALL NOT modify
any file.

#### Scenario: Open and done items are listed
- **GIVEN** `notes/a.md` contains `- [ ] buy milk` on line 3 and `- [x] call mom` on line 4
- **WHEN** tasks are listed
- **THEN** both items are returned for `notes/a.md` with lines 3 and 4, texts `buy milk` / `call mom`, and done `false` / `true`

#### Scenario: Code blocks are ignored
- **GIVEN** a note whose only `- [ ] x` line is inside a ```` ``` ```` fence
- **WHEN** tasks are listed
- **THEN** no item is returned for that note

#### Scenario: Locked session
- **GIVEN** no unlocked session
- **WHEN** tasks are listed
- **THEN** the call fails with the session error and reads no file

### Requirement: Due dates

A task item containing `@YYYY-MM-DD` or `📅 YYYY-MM-DD` with a valid
calendar date SHALL report that date as its due date; the first valid one
wins and the text is returned unchanged. An invalid date SHALL be ignored.

#### Scenario: Due date parsed
- **GIVEN** `- [ ] send report @2026-11-30`
- **WHEN** tasks are listed
- **THEN** the item's due date is `2026-11-30`

#### Scenario: Invalid date ignored
- **GIVEN** `- [ ] fix @2026-02-30`
- **WHEN** tasks are listed
- **THEN** the item has no due date

### Requirement: Bounded result

The listing SHALL return at most 5000 items, in document path order then line
order, and SHALL report whether items were cut off.

#### Scenario: Cap reached
- **GIVEN** a vault with 5001 task items
- **WHEN** tasks are listed
- **THEN** 5000 items are returned and the result is marked truncated

### Requirement: Fences nested in list items

A code fence marker SHALL be recognised whatever its indentation, so task
items inside a fenced block nested in a list item are not listed.

#### Scenario: Fence inside an ordered list item
- **GIVEN** a note with `100. Example` followed by a fence, `- [ ] sample` and a closing fence, all indented five spaces
- **WHEN** tasks are listed
- **THEN** `sample` is not returned

#### Scenario: Deeper marker inside a top-level fence
- **GIVEN** a top-level ```` ``` ```` fence containing a line of four spaces then ```` ``` ````, then `- [ ] sample`, then the real closing fence
- **WHEN** tasks are listed
- **THEN** `sample` is not returned

### Requirement: Due dates in early years

Frontend and backend SHALL agree on the validity of a due date for every
year from 0000 to 9999.

#### Scenario: Year below 100
- **GIVEN** `- [ ] old @0099-01-01`
- **WHEN** it is parsed by either side
- **THEN** the due date is `0099-01-01`

### Requirement: Only files inside the vault are indexed

The index (tags, search, timeline, tasks) SHALL NOT include files whose
resolved location is outside the vault, even when `notes/` or `journal/`
itself is a symlink.

#### Scenario: notes is a symlink to outside
- **GIVEN** `<vault>/notes` is a symlink to a folder outside the vault containing `x.md` with `- [ ] secret`
- **WHEN** tasks are listed
- **THEN** no item from `x.md` is returned
