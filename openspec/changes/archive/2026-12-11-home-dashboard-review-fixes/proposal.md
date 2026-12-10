# Proposal: home-dashboard-review-fixes

## Why

`home-dashboard` was reviewed only by Claude (homogeneous). On 2026-12-11 the
user installed Codex, and a cross-model review
(`archive/2026-11-27-home-dashboard/reviews/code-codex.md`) found eight
issues. This change fixes the ones in Home and the task parser. R1 (a
symlinked `notes/` or `journal/` folder) is fixed together with the other
symlink findings in `b-h1-symlink-escape`.

## Current behaviour (confirmed in code at 34956e9)

- `taskActions.ts` `taskOffset` re-checks only the target line with
  `parseTaskLine`, so a line that is now inside a code fence still matches
  (R2).
- Both parsers accept a fence only with ≤3 spaces of indent, so a fence
  nested in a list item (5 spaces under `100. `) is not seen and the sample
  task inside it is listed (R3).
- `TasksCard` renders 50 items per group and shows "+N more" with no way to
  reach the rest (R4).
- Quick add appends inside an unclosed fence and reports success (R5).
- A save compares the document's task signature with the listing; when the
  listing was cut at 5000 the document's tasks may be absent, so every
  prose save re-lists the vault (R6).
- The live selector re-parses the open document on every editor-store
  change, not only content changes (R7).
- `validDate` uses `Date.UTC`, which maps years 0–99 to 1900–1999, so the
  frontend and backend disagree on `@0099-01-01` (R8).

## What changes

- Toggling re-parses the whole document (fence-aware) and requires a task at
  the same line with the same text and state.
- A fence marker may be indented by any amount of spaces or tabs.
- Each task group has "Show all N" / "Show fewer".
- Quick add refuses to append when the line would land inside an open code
  fence, and says why.
- The save check compares against the last signature seen for that file,
  from a save or from the listing, so a cut-off listing costs at most one
  refresh per file.
- The live signature is memoised per content string.
- Valid dates are checked with `setUTCFullYear`.

## Out of scope

- A change that is only after character 300 of a task's text is still not
  detected before a toggle (the list carries the first 300 characters). The
  toggle flips only that line's box, and a non-open file is written with the
  version just read, so no edit is overwritten.

## Impact

Rust `services/tasks.rs`; TS `features/home/` (taskParse, taskActions,
useHomeDashboard, TasksCard); wiki `ipc-api.md` (Tasks parsing rules),
`product-overview.md` (Home).
