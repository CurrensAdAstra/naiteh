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
