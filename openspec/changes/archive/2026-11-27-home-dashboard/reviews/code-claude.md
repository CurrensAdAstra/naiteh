---
reviewer: Claude Code code-reviewer subagent (Claude / Anthropic, Opus 5.5)
role: code
homogeneous: true
base: 86538f9
date: 2026-11-27
---

Scope: working-tree diff on `feat/home-dashboard` for the files the change
owns (Rust `domain/task.rs`, `services/tasks.rs`, `commands/tasks.rs`,
module/registration edits; TS `lib/api/tasks.ts`, `lib/types.ts` Task types,
`features/home/*`, `shell/AppShell.module.css`, Home tests). The user's
unrelated WIP files were ignored.

Overall: the data-loss rules of design §3 hold. Disk writes always carry the
version just read and the originating vault root; a changed line, an already
flipped box or a changed text returns `"moved"` and writes nothing. The
open-document path changes only the live CodeMirror view, and the existing
BlockEditor content sync (`shell/BlockEditor.tsx:167-183`) picks the change
up. Offsets are UTF-16 on both sides of `taskOffset`/`toggleTaskAt`, and
Rust sends only a 1-based line number, so CJK or emoji text gives no offset
mismatch. CRLF is handled on both sides (`tasks.rs:30`, `taskActions.ts:43`),
and CodeMirror's LF normalisation keeps the line count the same. Both sides
cap text at 300 code points (Rust `chars()`, JS `Array.from`). The existing
`HomePage.test.tsx` changes add mocks only (diff checked). CSS uses tokens
only: no hex literals, `font-family: var(--font-mono)`, and every `var(--…)`
in `HomeDashboard.module.css` exists in `styles/tokens.css`. The wiki pages
(`ipc-api`, `domain-model`, `product-overview`, `glossary`) and the baseline
FR-19/FR-20 are updated.

## Findings

| ID | Severity | File:line | Finding | Failure scenario | Status |
|---|---|---|---|---|---|
| R1 | major | apps/desktop/src/features/home/TasksCard.tsx:152,160 | The checkbox is named through `aria-labelledby={textId}`, and `textId` is `${headingId}-${relPath}:${line}`. `aria-labelledby` is a space-separated IDREF list, so a path that contains a space breaks the reference. This also breaks the design §6 contract that "each task is a checkbox whose accessible name is its text". | A task in `notes/Weekly plan.md` line 3 gives `aria-labelledby="«r1»-notes/Weekly plan.md:3"`. This resolves to the two IDs `«r1»-notes/Weekly` and `plan.md:3`, and neither exists. The checkbox has no accessible name, so screen readers announce "checkbox, not checked" and `getByRole("checkbox", { name })` fails. The tests pass only because every fixture path has no spaces (`HomeDashboard.test.tsx:46-69`). Fix: use `aria-label={item.text}`, or build the id from an index or hash. | fixed — position-based ids; test R1 |
| R2 | major | apps/desktop/src/features/home/TasksCard.tsx:41, :66-67 | The optimistic override for a live-editor toggle is cleared on any new `tasks` listing, not only on the listing that follows that document's autosave. | (1) The user checks "stretch" in the open scratchpad. This is the live path: override set, no refresh. (2) Before the scratchpad's autosave debounce fires, the user checks "buy milk" in `notes/a.md`. This is the disk path, so `onRefresh()` runs. A `contentVersion` bump from the watcher has the same effect. (3) The new listing still has the old disk state of the journal, and `setOverrides(new Map())` drops the "stretch" override, so its box shows unchecked again (it reappears under its group) although the editor holds `- [x] stretch`. (4) If the user clicks it again, `shown=false` is compared with `[x]` in the live doc, so the result is `"moved"` and a misleading notice. No data is lost, but the display is wrong in a normal mixed-toggle flow. Fix: clear only the overrides that the new listing confirms (`item.done === override`), or drop live overrides only from the `onSaved` of that key. | fixed — open document tasks come from live editor text, no overrides; test R2 |
| R3 | minor | apps/desktop/src-tauri/src/services/tasks.rs:57-65 | `fence_marker` accepts a backtick fence whose info string contains backticks. CommonMark says that is not a fence (it is inline code). | A note line `` ```npm i``` `` (one-line inline code at the start of a line) opens a "fence" that only a later bare `` ``` `` line closes. Every task between those two lines is missing from Home, or the rest of the file if no bare fence follows. The viewer still shows those tasks. Fix: for `` ` `` fences, reject when `rest` contains `` ` ``. Add a parser test. | fixed — backtick info string with a backtick is not a fence (Rust + TS); tests |
| R4 | minor | apps/desktop/src-tauri/src/services/tasks.rs:59; apps/desktop/src/features/home/taskActions.ts:35-50 | A fence indented 4 or more spaces (the usual way to nest a code block in a list item) is not treated as a fence, so `- [ ]` lines inside it are listed. `taskOffset` does no fence check, so a Home toggle then edits text inside a code block. | `1. Step\n\n    ```\n    - [ ] example\n    ```` lists "example" on Home. The viewer renders it as code. Checking it on Home rewrites the code sample to `- [x] example`. This is an unintended content change, though the user asked for it. Fix: track fence indentation relative to the list-item content, or document the limit in the wiki. | waived — indented code under list items not detected; limitation documented in wiki |
| R5 | minor | apps/desktop/src-tauri/src/services/tasks.rs:44 vs apps/desktop/src/features/home/taskActions.ts:21,45 | The Rust and TS checks of the task text are not equivalent. Rust `str::trim` treats U+0085 (NEL) as whitespace but not U+FEFF. JS `String.prototype.trim` does the reverse. JS `.` in `(.*)$` does not match U+2028/U+2029 or a stray `\r` (a line ending `\r\r\n` leaves one `\r` after the strip on line 43), while Rust keeps or trims them. | `- [ ] call bob ` (pasted from a web page), or a trailing U+0085 / U+FEFF: Rust lists text X, but `taskOffset` never matches. Every click returns `"moved"` and the task can't be completed from Home. Fix: use `/s` (dotAll) and define one explicit whitespace set on both sides. Add a parity test per character. | fixed — both sides trim spaces/tabs only and accept any non-LF text; TS twin parser shared by toggle; tests |
| R6 | minor | apps/desktop/src/features/home/HomePage.tsx:58-67; TasksCard.tsx:38, :85; taskActions.ts:87 | There are two date clocks. The scratchpad rolls over at midnight + 100 ms (`useHomeScratchpad.ts:25-28`), but Home's `today` is polled every 60 s. `scratchpadReady` uses the `today` prop, while `addTaskToScratchpad` uses `todayLocal()`. A `false` result from quick add is silently ignored (no notice). | At 00:00:00.1 the scratchpad opens the new day, but the `today` prop is still the old day for up to 60 s. Quick add is then disabled ("Opening today’s scratchpad…"), and Overdue/Today/Agenda are grouped against yesterday. In the reverse case (`today` already new, the scratchpad not yet switched, for example a slow `journal_open` after wake), the input is enabled for the new date. Enter then returns `false` (`open.relPath` is the old day), and the text stays in the field with no message. Fix: derive the readiness and the add target from the same date, schedule `useToday` at midnight like `useHomeScratchpad`, and show a notice when the add fails. | fixed — Home date uses the scratchpad's midnight + focus schedule; quick add takes Home's date and shows a notice when not ready |
| R7 | minor | apps/desktop/src-tauri/src/commands/tasks.rs:53; services/index.rs:97 | A Home toggle is a size-preserving write (`[ ]` to `[x]`). `ContentCache` keys entries on mtime + size, so on a file system with coarse mtime (FAT/exFAT USB vaults, some SMB/NFS mounts) a toggle within the same mtime tick as the cached read is invisible to `tasks_list`. | Vault on exFAT: autosave of the scratchpad at t, then a Home toggle of another task in it within the mtime resolution, then another autosave. `tasks_list` returns the cached pre-toggle text, the override is cleared, and the item shows unchecked again. A second click reads disk (`[x]`), so the result is `"moved"`. Search has the same cache limit, but this change makes size-preserving edits the common case. Fix: also compare the content hash or version on a size match, or invalidate the cache entry from `notes_write`/`journal_save`. | deferred — same mtime/size limit as search ContentCache; coarse-mtime file systems only; toggle stays safe ("moved") |
| R8 | minor | apps/desktop/src-tauri/src/services/tasks.rs:70-72 | Task items inside block quotes (`> - [ ] x`) or nested under `>` are never listed. The spec says "every GFM task item" (`specs/tasks/spec.md`, "Vault task listing"), and the viewer renders them as toggleable tasks. | A note with `> - [ ] reply to Ann` shows the task in the viewer but not on Home. Fix: either support a `>` prefix (TS `TASK_LINE` must match too) or state the limit in the spec and in the wiki "Tasks" section. | waived — block-quote tasks not listed; limitation documented in wiki |
| R9 | nit | apps/desktop/src/features/home/taskActions.ts:67 | A vault switch during `notesRead` returns `"stale"`, so the notice says "That note changed on disk…", which is not what happened. | Switch vault while a toggle is in flight: the notice is misleading, nothing is written (correct). | accepted — vault switch remounts the shell, notice never shown; nothing written |
| R10 | nit | apps/desktop/src/features/home/HomePage.tsx:228 | `AgendaCard` gets the raw `dashboard.tasks.items` without the TasksCard overrides. | After the user checks a task in the live scratchpad that is due today, it leaves the Tasks card at once but stays in the Agenda's Today row until the autosave and the re-list. | fixed — agenda uses the same live-merged items |

## Not checked

- I did not run `pnpm check`, Vitest or `cargo test`. No test result was in
  the packet. I only read the tests, not their output.
- No manual run in `pnpm tauri:dev`: palette/dark-mode rendering and the
  narrow-window layout were checked only by reading the CSS (tokens, the
  existing 820 px / 1100 px media queries kept).
- Performance of the vault-wide scan on every `onSaved` and `contentVersion`
  change is left to the Performance Engineer. Security of the new IPC
  command (gated by `require_session`, no arguments, included in
  `every_registered_command_is_gated` via `lib.rs:427`) is left to the
  Security Reviewer.
- `[architecture]` commit split: not applicable. `architecture.md` is not
  touched and nothing is committed yet.
- Recurring-event `id` uniqueness within one agenda day (React key in
  `AgendaCard.tsx`) was not verified against the backend expansion code.
