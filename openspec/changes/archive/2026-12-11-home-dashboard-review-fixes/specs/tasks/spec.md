## ADDED Requirements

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
