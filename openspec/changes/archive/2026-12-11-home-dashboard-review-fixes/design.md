# Design: home-dashboard-review-fixes

## 1. Fence indentation (R3)

`fence_marker` (Rust) and `FENCE` (TS) accept any run of leading spaces or
tabs. Consequence: a 4-space indented code block whose line starts with
```` ``` ```` now opens a fence. Indented code blocks were already a
documented limit (tasks inside them are listed); list-nested fences are far
more common in notes.

A closing marker may be indented at most `closer_limit(opener)` columns (tab
= 4): 3 when the opener is indented 0–3 (a top-level block), otherwise the
opener's indent + 3 (a block nested in a list item, whose column is not
tracked). So an indented ```` ``` ```` inside a top-level block is content
(fix-review R1, re-review R1).

## 2. Toggle check (R2)

`taskOffset(source, item)` calls `parseTasks(source)` and looks for the item
at `item.line`; it must exist with the same `text` and `done`. The marker
offset is then computed from that line as before. Cost: one parse of one
document per click.

## 3. Group limit (R4)

`TasksCard` keeps `expanded: Set<string>` of group titles. A group longer
than `GROUP_LIMIT` (50) shows a button "Show all N" (or "Show fewer" when
expanded).

## 4. Quick add in a fence (R5)

`quickAddBlocker(today): "unavailable" | "in-code" | null` parses
`doc + separator + "- [ ] x"` and checks that the last line is a task; if
not, the line would land inside an open fence. `tryAddTask` returns
`"added" | "empty" | "unavailable" | "in-code"` with one parse;
`addTaskToScratchpad` stays a boolean wrapper (existing tests unchanged).
TasksCard shows "Today’s scratchpad ends inside an open code block — close
the code block first." (no marker named: the opener may be `~~~` or a longer
run; fix-review R5) and keeps the draft.

`trimBlank` is a loop: the `[ \t]+$` regex backtracked quadratically on long
inner whitespace runs (fix-review R4).

## 5. Save check (R6, R7)

`useHomeDashboard` keeps `savedSig: Map<relPath, string>`. On save:

- `omitted` = the listing is truncated and has no item for this file. Then
  the signature drops line numbers (`o:` prefix): a re-list could not show
  the file anyway, and moving a task down a line is not a change worth a
  vault-wide listing (fix-review R2).
- `prev` = `savedSig[rel]`, else the listing's signature for the file.
- Store the new signature; re-list when it differs.
- A failed listing clears `savedSig`, so the next save compares against the
  (stale) listing and retries (fix-review R3).
- A successful listing drops `savedSig` for every file it covers (all files
  when not truncated), so the next save compares against the newest listing,
  not an older save (re-review R6).

`liveSignature` memoises the last `(content, signature)` pair so selector
re-runs on unrelated store changes cost a string compare.

## 6. Dates (R8)

`validDate` builds `new Date(0)` and calls `setUTCFullYear(y, m - 1, d)`.

## 7. Interfaces

No IPC change. New internal exports `quickAddBlocker`, `tryAddTask`.
