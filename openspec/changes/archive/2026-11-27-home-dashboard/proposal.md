# Proposal: home-dashboard

Redesign Home into a daily dashboard: today's schedule and the vault's open
tasks first, storage stats demoted to a compact line, captures and the
scratchpad kept.

Addresses: FR-01 (Home), and adds new FR-19 (task overview) / FR-20 (Home
agenda) to `docs/requirements/baseline-2026-11-26.md`.

## Current behaviour

Observed facts:

- Home renders a header with an "Your workspace / Home" heading, four stat
  cards (Notes, Journal entries, Markdown storage, Sync), a capture list from
  `notes/_inbox/`, and today's journal as the scratchpad editor
  (`apps/desktop/src/features/home/HomePage.tsx:137-262`,
  `apps/desktop/src/shell/AppShell.tsx:62-96`,
  `vault/wiki/product-overview.md` → "Home and Daily Scratchpad").
- Home reloads totals on mount, on vault content changes and after every
  successful autosave (`HomePage.tsx:79-89`).
- There is no task feature. Tasks exist only as GFM `- [ ]` / `- [x]` items
  inside notes; the viewer toggles one item by source offset
  (`apps/desktop/src/lib/markdownTasks.ts:16`,
  `apps/desktop/src/shell/MarkdownViewer.tsx:49`).
- Calendar data is read-only iCal subscriptions, read through
  `calendar_events(start, end)` (`vault/wiki/ipc-api.md` → "Calendar
  subscriptions"). Nothing on Home shows events.
- The tag index (`services/index.rs` `TagSnapshot`) lists every Markdown file
  under `notes/` and `journal/`; `search_text` reads file text through the
  in-memory `ContentCache` keyed by path + mtime + size
  (`commands/search.rs:26-46`, ADR 0005).
- The source CodeMirror view stays mounted in every mode so task edits flow
  through one document (`apps/desktop/src/shell/EditorPanel.tsx:125-128`).

Assumptions:

- [추론] "Schedule management" means seeing what is due/planned today and
  this week, not editing remote calendars (subscriptions stay read-only by
  product decision, `vault/wiki/product-overview.md` non-goals).

## What changes

1. **Task overview (new backend read).** A new gated IPC command
   `tasks_list` returns every GFM task item in `notes/` and `journal/`
   (outside fenced code), with its document, line, text, done state and an
   optional due date written as `@YYYY-MM-DD` or `📅 YYYY-MM-DD` in the item.
2. **Home task panel.** Open tasks grouped Overdue / Today / Upcoming / No
   date, with a checkbox to complete them and a click to open the source.
   A quick-add field appends `- [ ] <text>` to today's journal (the
   scratchpad). A "Show completed" toggle (off by default) also lists done
   items. Toggling writes the source Markdown:
   - in the open document, through the live editor (no disk race);
   - otherwise read → toggle → `notes_write`/`journal_save` with the read
     version, so a concurrent edit gives `StaleWrite` instead of lost data.
3. **Home agenda.** Today and the next 6 days: subscribed calendar events
   (from `calendar_events`) and due tasks in one list; clicking an event
   opens the Calendar on that day.
4. **Visual redesign.** Greeting header with the local date, the agenda and
   task panels as cards on top, captures below, storage + sync as one compact
   status row (same labels and values as today). Tokens only (no hex,
   font tokens), works in all palettes including dark, and keeps the
   existing narrow-window layout.

## Out of scope

- Creating, editing or deleting calendar events; any write to a calendar.
- Recurring tasks, priorities, reminders/notifications, task IDs in files.
- Changing how the Calendar, Notes or Journal modes show tasks.
- A persistent task database: tasks are always derived from the Markdown.

## Must stay unchanged

- Home stays the start view; the scratchpad keeps its open/autosave/midnight
  behaviour; the capture list, filter, "New capture" and paging behave as now.
- Stats keep their labels/values ("Note storage status", Notes, Journal
  entries, Markdown storage, Sync), so the existing `HomePage.test.tsx`
  assertions stay valid unchanged.
- Markdown files are only changed by an explicit checkbox click or quick-add.
