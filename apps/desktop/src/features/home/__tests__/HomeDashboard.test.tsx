import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../lib/api/notes", () => ({ notesList: vi.fn(), notesRead: vi.fn(), notesWrite: vi.fn() }));
// Calendar mode (opened from the agenda) mounts the day timeline, which lists entries.
vi.mock("../../../lib/api/journal", () => ({ journalOpen: vi.fn(), journalSave: vi.fn(), quickCreate: vi.fn(), timelineRange: vi.fn(), timelinePinned: vi.fn() }));
vi.mock("../../../lib/api/workspace", () => ({ workspaceGet: vi.fn(), workspaceSetLastOpened: vi.fn() }));
vi.mock("../../../lib/api/sync", () => ({ syncStatus: vi.fn() }));
vi.mock("../../../lib/api/tasks", () => ({ tasksList: vi.fn() }));
vi.mock("../../../lib/api/calendar", () => ({ calendarEvents: vi.fn(), calendarList: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("../../../shell/PanelRouter", () => ({
  PanelRouter: ({ mode }: { mode: string }) => <div data-testid={`list-panel-${mode}`} />,
}));

import { listen } from "@tauri-apps/api/event";
import { calendarEvents, calendarList } from "../../../lib/api/calendar";
import { journalOpen, journalSave, timelinePinned, timelineRange } from "../../../lib/api/journal";
import { notesList, notesRead, notesWrite } from "../../../lib/api/notes";
import { syncStatus } from "../../../lib/api/sync";
import { tasksList } from "../../../lib/api/tasks";
import { workspaceGet, workspaceSetLastOpened } from "../../../lib/api/workspace";
import { journalRelPathFor } from "../../../lib/journalPath";
import type { CalendarEvent, TaskItem, TaskList } from "../../../lib/types";
import { AppShell } from "../../../shell/AppShell";
import { flushPendingSave, resetAutosaveForTests } from "../../../state/autosave";
import { useCalendarStore } from "../../../state/calendarStore";
import { useEditorStore } from "../../../state/editorStore";
import { useSyncStore } from "../../../state/syncStore";
import { useUIStore } from "../../../state/uiStore";
import { notifyVaultContentChanged } from "../../../state/vaultContentStore";
import { useVaultStore } from "../../../state/vaultStore";
import { todayLocal } from "../../calendar/dateUtils";
import { addDays } from "../../calendar/eventUtils";

// Run the real editor/autosave workflow; jsdom only needs these layout shims.
if (typeof Range.prototype.getClientRects !== "function") {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
}
if (typeof Range.prototype.getBoundingClientRect !== "function") {
  Range.prototype.getBoundingClientRect = () => new DOMRect();
}

const TODAY = todayLocal();
const JOURNAL_REL = journalRelPathFor(TODAY);
const NOTE = { path: "/v/notes/work.md", relPath: "notes/work.md", title: "Work", tags: [], size: 1024, mtime: 100, pinned: false };
const JOURNAL = { ...NOTE, relPath: JOURNAL_REL, title: TODAY };

function task(partial: Partial<TaskItem> & Pick<TaskItem, "text">): TaskItem {
  return { relPath: "notes/a.md", title: "A", line: 1, done: false, due: null, ...partial };
}

function localTs(date: string, hh: number, mm: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d, hh, mm).toISOString();
}

function timedEvent(id: string, title: string, date: string, hh: number, mm: number): CalendarEvent {
  return {
    id, calendarId: "cal", title, start: localTs(date, hh, mm), end: localTs(date, hh, mm + 15),
    allDay: false, cancelled: false, location: null, description: null, noteRelPath: null,
  };
}

const OVERDUE = task({ text: "pay bills", due: addDays(TODAY, -1), relPath: "notes/a.md", line: 1 });
const DUE_TODAY = task({ text: "ship release", due: TODAY, relPath: "notes/a.md", line: 2 });
const UPCOMING = task({ text: "book flights", due: addDays(TODAY, 4), relPath: "notes/a.md", line: 3 });
const UNDATED = task({ text: "read a book", relPath: "notes/b.md", line: 1 });
const DONE = task({ text: "filed taxes", done: true, relPath: "notes/b.md", line: 2 });

let dailyContent: string;
let taskList: TaskList;

function list(...items: TaskItem[]): TaskList {
  return { items, truncated: false };
}

function before(a: Element, b: Element): boolean {
  return (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

async function tasksPanel(): Promise<HTMLElement> {
  return screen.findByTestId("home-tasks", {}, { timeout: 5000 });
}

async function scratchpadReady() {
  await screen.findByTestId("editor-panel", {}, { timeout: 5000 });
  await waitFor(() => expect(useEditorStore.getState().view).not.toBeNull());
}

beforeEach(() => {
  vi.resetAllMocks();
  resetAutosaveForTests();
  useEditorStore.getState().resetEditor();
  useSyncStore.getState().reset();
  useUIStore.setState({ viewMode: "home", editorMode: "view", settingsOpen: false, commandPaletteOpen: false, chatRequest: null });
  useVaultStore.setState({ active: { root: "/v", name: "My notes", initialized: true } });
  useCalendarStore.setState({ selectedDate: TODAY });
  dailyContent = "Daily thoughts";
  taskList = list(OVERDUE, DUE_TODAY, UPCOMING, UNDATED, DONE);
  vi.mocked(listen).mockResolvedValue(() => {});
  vi.mocked(notesList).mockImplementation(async (dir) => dir === "journal" ? [JOURNAL] : [NOTE]);
  vi.mocked(notesRead).mockResolvedValue({ content: "", version: "x" });
  vi.mocked(journalOpen).mockImplementation(async () => ({ path: "/v/day.md", content: dailyContent, version: "v1", exists: true }));
  vi.mocked(journalSave).mockImplementation(async (_date, content) => {
    dailyContent = content;
    return { path: "/v/day.md", mtime: 1000, version: "v2" };
  });
  vi.mocked(workspaceGet).mockResolvedValue({ lastOpened: null });
  vi.mocked(workspaceSetLastOpened).mockResolvedValue({ lastOpened: null });
  vi.mocked(syncStatus).mockResolvedValue({ remoteUrl: null, branch: "main", ahead: 0, behind: 0, dirty: false, lastSync: null, mergePending: false });
  vi.mocked(tasksList).mockImplementation(async () => taskList);
  vi.mocked(calendarEvents).mockResolvedValue([]);
  vi.mocked(calendarList).mockResolvedValue([]);
  vi.mocked(timelineRange).mockResolvedValue([]);
  vi.mocked(timelinePinned).mockResolvedValue([]);
});

afterEach(() => {
  resetAutosaveForTests();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// Lazy editor load + panel waits can exceed the 5 s default together.
describe("Home task panel", { timeout: 15_000 }, () => {
  it("groups open tasks under Overdue, Today, Upcoming and No date", async () => {
    render(<AppShell />);
    const panel = await tasksPanel();
    const box = (name: string) => within(panel).getByRole("checkbox", { name });
    await waitFor(() => expect(box("pay bills")).toBeInTheDocument());

    const heads = ["Overdue", "Today", "Upcoming", "No date"].map((name) => within(panel).getByRole("heading", { name }));
    const [hOver, hToday, hUp, hNone] = heads as [HTMLElement, HTMLElement, HTMLElement, HTMLElement];
    expect(before(hOver, box("pay bills"))).toBe(true);
    expect(before(box("pay bills"), hToday)).toBe(true);
    expect(before(hToday, box("ship release"))).toBe(true);
    expect(before(box("ship release"), hUp)).toBe(true);
    expect(before(hUp, box("book flights"))).toBe(true);
    expect(before(box("book flights"), hNone)).toBe(true);
    expect(before(hNone, box("read a book"))).toBe(true);
    for (const name of ["pay bills", "ship release", "book flights", "read a book"]) {
      expect(box(name)).not.toBeChecked();
    }
  });

  it("hides completed tasks until Show completed is turned on", async () => {
    const user = userEvent.setup();
    render(<AppShell />);
    const panel = await tasksPanel();
    await within(panel).findByRole("checkbox", { name: "pay bills" });
    expect(within(panel).queryByRole("checkbox", { name: "filed taxes" })).not.toBeInTheDocument();

    await user.click(within(panel).getByRole("checkbox", { name: "Show completed" }));
    expect(within(panel).getByRole("checkbox", { name: "filed taxes" })).toBeChecked();
  });

  it("checking a task in another note writes that line with the version just read, then drops it from the open list", async () => {
    const source = "- [ ] pay bills\n- [ ] ship release\n- [ ] book flights\n";
    vi.mocked(notesRead).mockImplementation(async (relPath) =>
      relPath === "notes/a.md" ? { content: source, version: "a-v1" } : { content: "", version: "x" });
    vi.mocked(notesWrite).mockImplementation(async (relPath) => {
      taskList = list({ ...OVERDUE, done: true }, DUE_TODAY, UPCOMING, UNDATED, DONE);
      return { meta: { ...NOTE, relPath }, version: "a-v2" };
    });
    const user = userEvent.setup();
    render(<AppShell />);
    const panel = await tasksPanel();
    await user.click(await within(panel).findByRole("checkbox", { name: "pay bills" }));

    await waitFor(() => expect(notesWrite).toHaveBeenCalledWith(
      "notes/a.md", "- [x] pay bills\n- [ ] ship release\n- [ ] book flights\n", "a-v1", "/v"));
    expect(notesWrite).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(within(panel).queryByRole("checkbox", { name: "pay bills" })).not.toBeInTheDocument());
  });

  it("checking a scratchpad task goes through the editor and keeps unsaved text", async () => {
    dailyContent = "Daily thoughts\n- [ ] stretch";
    taskList = list(task({ text: "stretch", relPath: JOURNAL_REL, title: TODAY, line: 2 }));
    const user = userEvent.setup();
    render(<AppShell />);
    await scratchpadReady();
    act(() => {
      useEditorStore.getState().view!.dispatch({ changes: { from: 0, insert: "Unsaved " } });
    });
    const panel = await tasksPanel();
    await user.click(await within(panel).findByRole("checkbox", { name: "stretch" }));

    await waitFor(() => expect(useEditorStore.getState().open?.content).toBe("Unsaved Daily thoughts\n- [x] stretch"));
    expect(journalSave).not.toHaveBeenCalled();
    expect(notesWrite).not.toHaveBeenCalled();
    expect(notesRead).not.toHaveBeenCalledWith(JOURNAL_REL);
  });

  it("does not write when the task line changed underneath, says it moved and refreshes", async () => {
    vi.mocked(notesRead).mockImplementation(async (relPath) =>
      relPath === "notes/a.md" ? { content: "- [ ] pay all bills\n", version: "a-v1" } : { content: "", version: "x" });
    const user = userEvent.setup();
    render(<AppShell />);
    const panel = await tasksPanel();
    await within(panel).findByRole("checkbox", { name: "pay bills" });
    const listed = vi.mocked(tasksList).mock.calls.length;
    await user.click(within(panel).getByRole("checkbox", { name: "pay bills" }));

    await waitFor(() => expect(screen.getAllByRole("status").some((s) => /moved/i.test(s.textContent ?? ""))).toBe(true));
    expect(notesWrite).not.toHaveBeenCalled();
    expect(journalSave).not.toHaveBeenCalled();
    await waitFor(() => expect(vi.mocked(tasksList).mock.calls.length).toBeGreaterThan(listed));
  });

  it("does not retry or overwrite after a StaleWrite, and refreshes the list", async () => {
    vi.mocked(notesRead).mockImplementation(async (relPath) =>
      relPath === "notes/a.md" ? { content: "- [ ] pay bills\n", version: "a-v1" } : { content: "", version: "x" });
    vi.mocked(notesWrite).mockRejectedValue({ kind: "StaleWrite", message: "a-v2" });
    const user = userEvent.setup();
    render(<AppShell />);
    const panel = await tasksPanel();
    await within(panel).findByRole("checkbox", { name: "pay bills" });
    const listed = vi.mocked(tasksList).mock.calls.length;
    await user.click(within(panel).getByRole("checkbox", { name: "pay bills" }));

    await waitFor(() => expect(vi.mocked(tasksList).mock.calls.length).toBeGreaterThan(listed));
    expect(notesWrite).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole("status").length).toBeGreaterThan(0);
  });

  it("quick add appends a task line to the scratchpad and lists it under Upcoming after autosave", async () => {
    const user = userEvent.setup();
    render(<AppShell />);
    await scratchpadReady();
    const panel = await tasksPanel();
    const input = within(panel).getByRole("textbox", { name: "Add a task" });
    // Relative to today so the item stays "Upcoming" whenever the test runs.
    const due = addDays(TODAY, 3);
    const line = `pay rent @${due}`;

    await user.type(input, `${line}{Enter}`);
    expect(useEditorStore.getState().open?.content).toBe(`Daily thoughts\n- [ ] ${line}`);

    taskList = list(UPCOMING, task({ text: line, due, relPath: JOURNAL_REL, title: TODAY, line: 2 }));
    await act(async () => { await flushPendingSave(); });
    expect(journalSave).toHaveBeenCalledWith(TODAY, `Daily thoughts\n- [ ] ${line}`, "v1", "/v");
    const added = await within(panel).findByRole("checkbox", { name: line });
    expect(before(within(panel).getByRole("heading", { name: "Upcoming" }), added)).toBe(true);
  });

  it("quick add ignores whitespace-only text", async () => {
    const user = userEvent.setup();
    render(<AppShell />);
    await scratchpadReady();
    const panel = await tasksPanel();
    await user.type(within(panel).getByRole("textbox", { name: "Add a task" }), "   {Enter}");
    expect(useEditorStore.getState().open?.content).toBe("Daily thoughts");
  });
});

describe("Home agenda", { timeout: 15_000 }, () => {
  it("lists today's timed event as 'HH:MM title' before the task due today", async () => {
    vi.mocked(calendarEvents).mockResolvedValue([timedEvent("e1", "Standup", TODAY, 9, 30)]);
    render(<AppShell />);
    const agenda = await screen.findByTestId("home-agenda", {}, { timeout: 5000 });
    expect(within(agenda).getByRole("heading", { name: "Agenda" })).toBeInTheDocument();
    await waitFor(() => expect(agenda).toHaveTextContent(/09:30\s*Standup/));
    expect(within(agenda).getAllByText(/Today/).length).toBeGreaterThan(0);
    const standup = within(agenda).getByText(/Standup/);
    const release = within(agenda).getByText(/ship release/);
    expect(before(standup, release)).toBe(true);
    expect(calendarEvents).toHaveBeenCalledWith(TODAY, addDays(TODAY, 7));
  });

  it("says nothing is scheduled today when there are no events or due tasks", async () => {
    taskList = list(UNDATED);
    render(<AppShell />);
    const agenda = await screen.findByTestId("home-agenda", {}, { timeout: 5000 });
    await waitFor(() => expect(agenda).toHaveTextContent("Nothing scheduled"));
  });

  it("keeps listing due tasks when the calendar fails", async () => {
    vi.mocked(calendarEvents).mockRejectedValue(new Error("feed down"));
    render(<AppShell />);
    const agenda = await screen.findByTestId("home-agenda", {}, { timeout: 5000 });
    await waitFor(() => expect(within(agenda).getByRole("status")).toHaveTextContent(/^Calendar unavailable/));
    expect(agenda).toHaveTextContent("ship release");
    const panel = await tasksPanel();
    expect(within(panel).getByRole("checkbox", { name: "ship release" })).toBeInTheDocument();
  });

  it("opens the Calendar on an event's day when the event is clicked", async () => {
    const day = addDays(TODAY, 2);
    vi.mocked(calendarEvents).mockResolvedValue([timedEvent("e2", "Dentist", day, 14, 0)]);
    const user = userEvent.setup();
    render(<AppShell />);
    const agenda = await screen.findByTestId("home-agenda", {}, { timeout: 5000 });
    await user.click(await within(agenda).findByRole("button", { name: /Dentist/ }));
    expect(useUIStore.getState().viewMode).toBe("calendar");
    expect(useCalendarStore.getState().selectedDate).toBe(day);
  });
});

describe("Home dashboard review fixes", { timeout: 15_000 }, () => {
  it("R1: names a task's checkbox by its text even when the note path has spaces", async () => {
    taskList = list(task({ text: "plan week", relPath: "notes/Weekly plan.md", line: 4 }));
    render(<AppShell />);
    const panel = await tasksPanel();
    expect(await within(panel).findByRole("checkbox", { name: "plan week" })).toBeInTheDocument();
  });

  it("R2: a ticked scratchpad task stays ticked when another toggle re-lists the old disk state", async () => {
    dailyContent = "Daily\n- [ ] stretch";
    taskList = list(task({ text: "stretch", relPath: JOURNAL_REL, title: TODAY, line: 2 }), OVERDUE);
    vi.mocked(notesRead).mockImplementation(async (relPath) =>
      relPath === "notes/a.md" ? { content: "- [ ] pay bills\n", version: "a-v1" } : { content: "", version: "x" });
    vi.mocked(notesWrite).mockImplementation(async (relPath) => {
      // The scratchpad's autosave has not run yet: disk still says [ ].
      taskList = list(task({ text: "stretch", relPath: JOURNAL_REL, title: TODAY, line: 2 }), { ...OVERDUE, done: true });
      return { meta: { ...NOTE, relPath }, version: "a-v2" };
    });
    const user = userEvent.setup();
    render(<AppShell />);
    await scratchpadReady();
    const panel = await tasksPanel();
    await user.click(await within(panel).findByRole("checkbox", { name: "stretch" }));
    await user.click(within(panel).getByRole("checkbox", { name: "pay bills" }));
    await waitFor(() => expect(notesWrite).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(within(panel).queryByRole("checkbox", { name: "pay bills" })).not.toBeInTheDocument());
    await user.click(within(panel).getByRole("checkbox", { name: "Show completed" }));
    expect(within(panel).getByRole("checkbox", { name: "stretch" })).toBeChecked();
    expect(useEditorStore.getState().open?.content).toBe("Daily\n- [x] stretch");
  });

  it("P1: a save that changes no task line does not re-list tasks; one that does re-lists once", async () => {
    dailyContent = "Daily";
    taskList = list(UNDATED);
    render(<AppShell />);
    await scratchpadReady();
    await tasksPanel();
    await waitFor(() => expect(tasksList).toHaveBeenCalledTimes(1));

    act(() => {
      const view = useEditorStore.getState().view!;
      view.dispatch({ changes: { from: view.state.doc.length, insert: " more prose" } });
    });
    await act(async () => { await flushPendingSave(); });
    await new Promise((r) => setTimeout(r, 450));
    expect(tasksList).toHaveBeenCalledTimes(1);

    act(() => {
      const view = useEditorStore.getState().view!;
      view.dispatch({ changes: { from: view.state.doc.length, insert: "\n- [ ] new task" } });
    });
    await act(async () => { await flushPendingSave(); });
    await waitFor(() => expect(tasksList).toHaveBeenCalledTimes(2));
  });

  it("Codex R4: a group over the display limit can show every task", async () => {
    taskList = list(...Array.from({ length: 51 }, (_, i) => task({ text: `chore ${i + 1}`, relPath: "notes/c.md", line: i + 1 })));
    const user = userEvent.setup();
    render(<AppShell />);
    const panel = await tasksPanel();
    await within(panel).findByRole("checkbox", { name: "chore 50" });
    expect(within(panel).queryByRole("checkbox", { name: "chore 51" })).not.toBeInTheDocument();
    await user.click(within(panel).getByRole("button", { name: "Show all 51" }));
    expect(within(panel).getByRole("checkbox", { name: "chore 51" })).toBeInTheDocument();
    await user.click(within(panel).getByRole("button", { name: "Show fewer" }));
    expect(within(panel).queryByRole("checkbox", { name: "chore 51" })).not.toBeInTheDocument();
  });

  it("Codex R5: quick add keeps the text and explains when the scratchpad ends in a code block", async () => {
    dailyContent = "Daily\n```\ncode";
    const user = userEvent.setup();
    render(<AppShell />);
    await scratchpadReady();
    const panel = await tasksPanel();
    const input = within(panel).getByRole("textbox", { name: "Add a task" });
    await user.type(input, "pay rent{Enter}");
    expect(useEditorStore.getState().open?.content).toBe("Daily\n```\ncode");
    expect(input).toHaveValue("pay rent");
    expect(within(panel).getByRole("status")).toHaveTextContent(/code block/);
    expect(within(panel).getByRole("status")).not.toHaveTextContent("```");
  });

  it("Codex R6: with a cut-off listing, prose saves re-list at most once", async () => {
    // Prose is typed on the last line, after the task.
    dailyContent = "- [ ] stretch\nDaily";
    // The listing stopped before today's scratchpad, so its task is absent.
    taskList = { items: [UNDATED], truncated: true };
    render(<AppShell />);
    await scratchpadReady();
    await tasksPanel();
    await waitFor(() => expect(tasksList).toHaveBeenCalledTimes(1));
    for (const words of [" more", " prose"]) {
      act(() => {
        const view = useEditorStore.getState().view!;
        view.dispatch({ changes: { from: view.state.doc.length, insert: words } });
      });
      await act(async () => { await flushPendingSave(); });
      await new Promise((r) => setTimeout(r, 450));
    }
    expect(vi.mocked(tasksList).mock.calls.length).toBeLessThanOrEqual(2);
  });

  it("Codex fix-review R2: with a cut-off listing, prose lines inserted above a task do not re-list", async () => {
    dailyContent = "Top\n- [ ] stretch";
    taskList = { items: [UNDATED], truncated: true };
    render(<AppShell />);
    await scratchpadReady();
    await tasksPanel();
    await waitFor(() => expect(tasksList).toHaveBeenCalledTimes(1));
    for (let i = 0; i < 3; i += 1) {
      act(() => {
        useEditorStore.getState().view!.dispatch({ changes: { from: 0, insert: "prose\n" } });
      });
      await act(async () => { await flushPendingSave(); });
      await new Promise((r) => setTimeout(r, 400));
    }
    expect(vi.mocked(tasksList).mock.calls.length).toBeLessThanOrEqual(2);
  });

  it("Codex fix-review R3: after a failed re-list, the next save retries", async () => {
    dailyContent = "Daily";
    taskList = list(UNDATED);
    render(<AppShell />);
    await scratchpadReady();
    await tasksPanel();
    await waitFor(() => expect(tasksList).toHaveBeenCalledTimes(1));
    vi.mocked(tasksList).mockRejectedValueOnce(new Error("busy"));
    act(() => {
      const view = useEditorStore.getState().view!;
      view.dispatch({ changes: { from: view.state.doc.length, insert: "\n- [ ] new task" } });
    });
    await act(async () => { await flushPendingSave(); });
    await waitFor(() => expect(tasksList).toHaveBeenCalledTimes(2));
    // Prose only (the task line is unchanged), but the last listing failed,
    // so the list is still stale and must be fetched again.
    act(() => {
      useEditorStore.getState().view!.dispatch({ changes: { from: 0, insert: "prose " } });
    });
    await act(async () => { await flushPendingSave(); });
    await waitFor(() => expect(tasksList).toHaveBeenCalledTimes(3));
  });

  it("Codex re-review R6: a save compared with a newer listing re-lists, not with an older save", async () => {
    dailyContent = "x\n- [ ] stretch";
    taskList = list(task({ text: "stretch", relPath: JOURNAL_REL, title: TODAY, line: 2 }));
    render(<AppShell />);
    await scratchpadReady();
    await tasksPanel();
    await waitFor(() => expect(tasksList).toHaveBeenCalledTimes(1));
    const prose = async (insert: string) => {
      act(() => { useEditorStore.getState().view!.dispatch({ changes: { from: 0, insert } }); });
      await act(async () => { await flushPendingSave(); });
      await new Promise((r) => setTimeout(r, 400));
    };
    await prose("a");
    expect(tasksList).toHaveBeenCalledTimes(1);
    // Elsewhere the file was changed (disk now says done) and Home re-listed.
    taskList = list(task({ text: "stretch", relPath: JOURNAL_REL, title: TODAY, line: 2, done: true }));
    act(() => { notifyVaultContentChanged(); });
    await waitFor(() => expect(tasksList).toHaveBeenCalledTimes(2));
    // The editor still says [ ]: this save differs from the new listing.
    await prose("b");
    expect(tasksList).toHaveBeenCalledTimes(3);
  });
});
