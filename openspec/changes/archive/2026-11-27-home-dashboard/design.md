# Design: home-dashboard

## 1. Backend: `tasks_list`

New module `commands/tasks.rs` + pure parser `services/tasks.rs`; registered in
`lib.rs` `generate_handler!` (the CI guard then requires it in the wiki).

```rust
#[tauri::command]
pub async fn tasks_list(active, index) -> Result<TaskList, AppError>
// camelCase on the wire
pub struct TaskItem { rel_path: String, title: String, line: u32, text: String, done: bool, due: Option<String> }
pub struct TaskList { items: Vec<TaskItem>, truncated: bool }
```

- `require_session` first (covered by `every_registered_command_is_gated`).
- `index.get_or_build` for the file list and titles, on `fsx::run_blocking`;
  parsed tasks through `index.with_tasks` (`services::tasks::TaskCache`,
  path + mtime + size → parsed items, own lock). *Revised after review P3/P4:*
  the first draft reused the search `ContentCache`, which would have kept the
  whole vault's text (plus a lowercase copy) in memory from app start. No file
  writes, no renderer-supplied paths (the command takes no arguments).
- Parser (`services/tasks.rs`, pure, unit-tested): line-based; tracks
  ```` ``` ```` / `~~~` fences (opening fence length and char); a task line is
  `^\s*([-*+]|\d{1,9}[.)])[ \t]+\[([ xX])\][ \t]+(.+)$` — the same marker set
  as `lib/markdownTasks.ts`. Due: first `@YYYY-MM-DD` or `📅 YYYY-MM-DD`
  validated with `chrono::NaiveDate`. Text is trimmed, capped at 300 chars.
- Cap 5000 items (`truncated: true`), path order then line order.

Wiki: `vault/wiki/ipc-api.md` new "Tasks" section; `domain-model.md` new
"Tasks" DTO block; `product-overview.md` "Home and Daily Scratchpad" updated
with the task/agenda behaviour and due-date syntax; `glossary.md` "Task".

## 2. Frontend data

- `lib/api/tasks.ts`: `tasksList()`; types `TaskItem`, `TaskList` in
  `lib/types.ts`.
- `features/home/taskGroups.ts` (pure): group/sort by local date
  (`todayLocal()` from `calendar/dateUtils`), agenda merge with
  `eventsForDay` from `calendar/eventUtils` (reused, not copied).
- `features/home/useHomeDashboard.ts`: loads `tasksList()` and
  `calendarEvents(today, today+7)` independently (one failing does not hide
  the other), refreshes on the same triggers as the storage totals
  (mount, `contentVersion`, `onSaved`) with request tickets like
  `HomePage.refresh`. Calendar reload on mount/date change only (feeds are
  cached in the backend; no network per keystroke).

## 3. Toggling and adding (data-loss rules)

`features/home/taskActions.ts`:

- **Open document** (`editorStore.open.relPath === item.relPath`): take the
  live CodeMirror `view` from `editorStore`, check that line `item.line`
  still matches the task text, and `view.dispatch` a one-char change on the
  box. The update listener mirrors into the store → normal autosave. No IPC
  write. (`EditorPanel.tsx:125-128` keeps the view mounted in every mode.)
- **Other document**: `notesRead(relPath)` → verify line → `toggleTaskAt`
  (existing helper) at the line's offset → `notesWrite(relPath, next,
  version, vaultRoot)` for notes, or `journalSave(date, next, version,
  vaultRoot)` for `journal/` files. `StaleWrite` / mismatch → notice +
  refresh, nothing overwritten. Vault-switch guard like `openCapture`.
- **Quick add**: requires the scratchpad to be the open document
  (`journal:<today>`); dispatches an insert at the end of the view
  (prefixing `\n` when the doc does not end with one). Disabled while the
  scratchpad is not ready.
- Journal rel path ↔ date mapping: reuse whatever `journal_open` returns
  (`relPath`) / the existing helper in `lib/api/journal.ts`; implementation
  confirms the exact helper before use.

Concurrency: writes use the existing optimistic-version + originating-vault
checks (`vault/wiki/concurrency-safety.md`); the sync gate and vault lock
apply as for any save. No new on-disk format: tasks stay plain GFM.

## 4. Layout and visuals

- `HomePage.tsx` split into `HomeHeader` (greeting + local date, compact
  status row with the four existing stats keeping their labels, aria-label
  "Note storage status", values and Retry), `AgendaCard`, `TasksCard`,
  existing captures section. Same grid areas in `AppShell.module.css`
  (overview row + list column); the scratchpad stays in the editor column.
- Cards: `--surface-*`, `--border-*`, radius/shadow tokens from
  `styles/tokens.css`; new tokens, if any, added there. Checkbox, hover and
  focus-visible states; due badges (overdue uses the existing danger/accent
  token). Icons from `lucide-react` (already a dependency).
- Narrow windows: the existing single-column media query keeps working;
  cards stack.

## 5. Tests

- Existing `HomePage.test.tsx`: assertions unchanged; its invoke mock gets
  cases for `tasks_list` / `calendar_events` returning empty results.
- New: Rust parser/command tests; Vitest for `taskGroups`, `taskActions`
  (open-doc dispatch, read-verify-write, mismatch, StaleWrite), and Home
  rendering (groups, show completed, quick add, agenda, calendar error).

## 7. Changes after review (step 10)

- Open-document tasks are derived from the live editor text
  (`taskParse.ts`, the TS twin of the Rust parser) instead of optimistic
  overrides (R2, R10); the toggle line check uses the same parser (R5).
- Refresh: a save re-lists only if its task lines differ from the listing;
  saves and vault changes coalesce (300 ms, one in flight) (P1, P5).
- Inline-code backtick runs are not fences (R3); limitations R4/R8 are
  documented in the wiki. Home's date follows the scratchpad's midnight
  schedule (R6). Checkbox ids are position based (R1).

## ADR

Not needed: tasks are derived views over Markdown with no new storage
format. The due-date syntax is a product fact recorded in the wiki.

## Risks

- Performance: a vault-wide pass per Home listing. Mitigated by the task
  cache (only changed files re-read), change detection on save and
  coalescing (§7). Concurrent index rebuilds (review P2) are pre-existing and
  left to `p1-incremental-tag-index`. Performance Engineer reviews (refresh triggers fire on every
  scratchpad autosave).
- Security: new IPC command, read-only, no arguments; Markdown task text is
  rendered as plain text (no HTML/Markdown rendering on Home).

## 6. Interface contract (fixed before step 6)

Rust
- `domain/task.rs` (re-exported from `domain`): `TaskItem { rel_path, title, line: u32, text, done: bool, due: Option<String> }`, `TaskList { items: Vec<TaskItem>, truncated: bool }`, both `#[serde(rename_all = "camelCase")]`, `Serialize, Debug, Clone, PartialEq`.
- `services/tasks.rs`: `pub const TEXT_MAX_CHARS: usize = 300;` `pub struct ParsedTask { pub line: u32, pub text: String, pub done: bool, pub due: Option<String> }`; `pub fn parse_tasks(text: &str) -> Vec<ParsedTask>` (line numbers are 1-based over the whole file text, front matter included; text = trimmed remainder after `[ ]`, capped to 300 chars with no ellipsis).
- `commands/tasks.rs`: `pub const MAX_TASKS: usize = 5000;` `#[tauri::command] pub async fn tasks_list(active, index) -> Result<TaskList, AppError>`; testable `fn collect_tasks(snap: &TagSnapshot, cache: &mut ContentCache, cap: usize) -> TaskList` and `#[cfg(test)] fn tasks_list_impl(vault_root: &Path, cap: usize) -> Result<TaskList, AppError>` (mirrors `search_text_impl`).

TypeScript
- `lib/types.ts`: `TaskItem { relPath; title; line: number; text; done: boolean; due: string | null }`, `TaskList { items: TaskItem[]; truncated: boolean }`.
- `lib/api/tasks.ts`: `tasksList(): Promise<TaskList>` → `invoke("tasks_list")`.
- `features/home/taskGroups.ts`:
  - `groupTasks(items, today) -> { overdue, today, upcoming, noDate, done }` (open items in the first four; done items in `done`; each sorted by due, relPath, line).
  - `buildAgenda(events, tasks, today, days = 7) -> AgendaDay[]`, `AgendaDay { date; events: CalendarEvent[]; tasks: TaskItem[] }`: events via `eventsForDay` (all-day then timed), cancelled events dropped; open tasks with `due === date`; today always present, later days only when non-empty.
  - `journalDateFor(relPath) -> string | null` (`journal/YYYY/MM/YYYY-MM-DD.md` → date).
- `features/home/taskActions.ts`:
  - `toggleTask(item) -> Promise<"toggled" | "moved" | "stale">`. Open document (`editorStore.open.source.relPath === item.relPath` and `view !== null`): verify line, `view.dispatch` the box char, no IPC. Otherwise `notesRead` → verify → flip → `journalSave(date, next, version, root)` for journal paths, else `notesWrite(relPath, next, version, root)`; `AppError` kind `StaleWrite` → `"stale"`; line mismatch → `"moved"` with no write; other errors throw.
  - `addTaskToScratchpad(text) -> boolean`: false (no change) for blank text or when the open doc key is not `journal:<todayLocal()>` / view is null; else appends `- [ ] <trimmed>` as a new last line.
- Home UI hooks for tests: tasks section `data-testid="home-tasks"` with group headings "Overdue", "Today", "Upcoming", "No date"; each task is a checkbox whose accessible name is its text; "Show completed" checkbox; text input labelled "Add a task" (Enter submits). Agenda section `data-testid="home-agenda"`, heading "Agenda", today labelled "Today", timed events shown as `<HH:MM> <title>` using `formatClock`; calendar failure shown with `role="status"` text starting "Calendar unavailable"; toggle notices use `role="status"`.
