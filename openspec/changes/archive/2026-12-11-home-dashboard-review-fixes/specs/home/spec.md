## ADDED Requirements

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
