# home Specification

Behaviour reference: [vault/wiki/product-overview.md](../../../vault/wiki/product-overview.md)
→ "Home and Daily Scratchpad".

## Purpose

Home is the start view: a daily dashboard with a 7-day agenda, the vault's tasks, captures, storage status and today's scratchpad.

## Requirements

### Requirement: Task panel

Home SHALL show open vault tasks grouped as Overdue (due before today),
Today, Upcoming (due after today) and No date, each sorted by due date then
document path then line. Completed tasks SHALL be hidden unless "Show
completed" is on.

#### Scenario: Grouping by local date
- **GIVEN** today is 2026-11-27 and open tasks due 2026-11-26, 2026-11-27, 2026-12-01 and one with no date
- **WHEN** Home is shown
- **THEN** they appear under Overdue, Today, Upcoming and No date respectively

#### Scenario: Completed tasks hidden by default
- **GIVEN** a done task
- **WHEN** Home is shown
- **THEN** it is not listed until "Show completed" is turned on

### Requirement: Completing a task from Home

Checking a task on Home SHALL flip exactly that item's `[ ]`/`[x]` in its
source file and nothing else. If the file is the open document, the change
SHALL go through the live editor (and its autosave); otherwise the write SHALL
carry the version read just before, and a concurrent change SHALL be reported
without overwriting it. If the line no longer holds the same task, nothing
SHALL be written and the list SHALL refresh.

#### Scenario: Task in another note
- **GIVEN** `notes/a.md` line 3 is `- [ ] buy milk` and it is not open
- **WHEN** the user checks "buy milk" on Home
- **THEN** `notes/a.md` line 3 becomes `- [x] buy milk`, written with the version just read, and the item leaves the open list

#### Scenario: Task in the scratchpad
- **GIVEN** today's journal is the open scratchpad with unsaved text and contains `- [ ] stretch`
- **WHEN** the user checks "stretch" on Home
- **THEN** the editor text shows `- [x] stretch`, the unsaved text is kept, and no separate disk write races the autosave

#### Scenario: File changed underneath
- **GIVEN** the listed line no longer matches the task — its text changed, or its box was already flipped elsewhere
- **WHEN** the user checks it
- **THEN** no file is written, a notice says the task moved, and the list refreshes

### Requirement: Quick add

Home SHALL offer a field that appends `- [ ] <text>` as a new line at the end
of today's journal through the scratchpad editor. Empty or whitespace-only
text SHALL add nothing.

#### Scenario: Add a task
- **GIVEN** the scratchpad is open
- **WHEN** the user types "pay rent @2026-12-01" and presses Enter
- **THEN** the scratchpad ends with the line `- [ ] pay rent @2026-12-01` and the task appears under Upcoming after the next autosave

### Requirement: Agenda

Home SHALL show today and the next 6 days with subscribed calendar events and
open tasks due on each day, events first by start time (all-day first), then
tasks. Days with nothing SHALL be collapsed into "Nothing scheduled" for
today only and omitted for later days. Calendar errors SHALL NOT hide tasks.

#### Scenario: Event and due task today
- **GIVEN** a timed event "Standup" today at 09:30 and an open task due today
- **WHEN** Home is shown
- **THEN** Today lists "09:30 Standup" followed by the task

#### Scenario: Calendar unavailable
- **GIVEN** `calendar_events` fails
- **WHEN** Home is shown
- **THEN** the agenda shows a short calendar error and still lists due tasks

#### Scenario: Open an event's day
- **WHEN** the user clicks an agenda event
- **THEN** the app switches to Calendar on that event's date

### Requirement: Existing Home behaviour preserved

The storage stats (Notes, Journal entries, Markdown storage, Sync), the
capture list with filter, "New capture" and paging, and the scratchpad SHALL
behave as before this change.

#### Scenario: Existing tests
- **WHEN** `features/home/__tests__/HomePage.test.tsx` runs
- **THEN** every existing assertion passes without being changed (only mocks for the two new reads are added)

### Requirement: Every listed task is reachable

A task group with more items than its display limit SHALL offer a control
that shows all of its items.

#### Scenario: Group over the limit
- **GIVEN** 51 open tasks with no date
- **WHEN** the user presses "Show all 51"
- **THEN** the 51st task is shown and can be checked

### Requirement: Toggle respects code fences

Checking a task on Home SHALL write nothing when the task's line is now
inside a code fence.

#### Scenario: Line fenced after listing
- **GIVEN** a listed task whose surrounding lines were changed into fence markers
- **WHEN** the user checks it
- **THEN** no file is written and a notice says the task moved

### Requirement: Quick add never writes into code

Quick add SHALL NOT append a task when the new line would be inside an open
code fence; it SHALL keep the typed text and say why.

#### Scenario: Scratchpad ends in an open fence
- **GIVEN** today's scratchpad ends inside an unclosed ```` ``` ```` block
- **WHEN** the user submits "pay rent"
- **THEN** the scratchpad is unchanged, the field still holds "pay rent", and a notice mentions the code block

### Requirement: Prose saves stay cheap when the list is cut off

When the task listing was truncated, saving a document whose task lines did
not change SHALL NOT re-list the vault more than once for that document.

#### Scenario: Truncated listing
- **GIVEN** the listing is truncated and omits today's scratchpad
- **WHEN** the user saves prose-only edits twice
- **THEN** at most one extra listing is requested
