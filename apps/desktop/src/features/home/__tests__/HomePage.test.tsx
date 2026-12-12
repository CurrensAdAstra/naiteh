import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../lib/api/notes", () => ({ notesList: vi.fn(), notesRead: vi.fn(), notesWrite: vi.fn() }));
vi.mock("../../../lib/api/journal", () => ({ journalOpen: vi.fn(), journalSave: vi.fn(), quickCreate: vi.fn() }));
vi.mock("../../../lib/api/workspace", () => ({ workspaceGet: vi.fn(), workspaceSetLastOpened: vi.fn() }));
vi.mock("../../../lib/api/sync", () => ({ syncStatus: vi.fn() }));
vi.mock("../../../lib/api/tasks", () => ({ tasksList: vi.fn() }));
vi.mock("../../../lib/api/calendar", () => ({ calendarEvents: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("../../../shell/PanelRouter", () => ({
  PanelRouter: ({ mode }: { mode: string }) => <div data-testid={`list-panel-${mode}`} />,
}));

import { listen } from "@tauri-apps/api/event";
import { calendarEvents } from "../../../lib/api/calendar";
import { journalOpen, journalSave, quickCreate } from "../../../lib/api/journal";
import { notesList, notesRead, notesWrite } from "../../../lib/api/notes";
import { syncStatus } from "../../../lib/api/sync";
import { tasksList } from "../../../lib/api/tasks";
import { workspaceGet, workspaceSetLastOpened } from "../../../lib/api/workspace";
import type { JournalOpenResult, NoteMeta, WorkspaceState } from "../../../lib/types";
import { AppShell } from "../../../shell/AppShell";
import { flushPendingSave, hasPendingSave, resetAutosaveForTests } from "../../../state/autosave";
import { isDirty, useEditorStore } from "../../../state/editorStore";
import { useSyncStore } from "../../../state/syncStore";
import { useUIStore } from "../../../state/uiStore";
import { notifyVaultContentChanged } from "../../../state/vaultContentStore";
import { useVaultStore } from "../../../state/vaultStore";
import { todayLocal } from "../../calendar/dateUtils";

// Run the real editor/autosave workflow; jsdom only needs these layout shims.
if (typeof Range.prototype.getClientRects !== "function") {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
}
if (typeof Range.prototype.getBoundingClientRect !== "function") {
  Range.prototype.getBoundingClientRect = () => new DOMRect();
}

const TODAY = todayLocal();
const NOTE = { path: "/v/notes/work.md", relPath: "notes/work.md", title: "Work", tags: [], size: 1024, mtime: 100, pinned: false };
const OLDER = { ...NOTE, path: "/v/notes/_inbox/old.md", relPath: "notes/_inbox/old.md", title: "Older thought", tags: ["writing"], size: 512, mtime: 200 };
const NEWER = { ...NOTE, path: "/v/notes/_inbox/new.md", relPath: "notes/_inbox/new.md", title: "Newest idea", size: 512, mtime: 300 };
const JOURNAL = { ...NOTE, relPath: `journal/${TODAY.slice(0, 4)}/${TODAY.slice(5, 7)}/${TODAY}.md`, title: TODAY };
let dailyContent: string;
let dailyVersion: string;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

async function ready() {
  // The initial Scratchpad heading can belong to its loading state;
  // wait for the lazily loaded editor before checking the live view.
  await screen.findByTestId("editor-panel", {}, { timeout: 5000 });
  await waitFor(() => expect(useEditorStore.getState().view).not.toBeNull());
  await screen.findByText("3 KB");
}

function typeInScratchpad(text: string) {
  act(() => {
    const view = useEditorStore.getState().view!;
    view.dispatch({ changes: { from: view.state.doc.length, insert: text } });
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  resetAutosaveForTests();
  useEditorStore.getState().resetEditor();
  useSyncStore.getState().reset();
  useUIStore.setState({ viewMode: "home", editorMode: "view", settingsOpen: false, commandPaletteOpen: false, chatRequest: null });
  useVaultStore.setState({ active: { root: "/v", name: "My notes", initialized: true } });
  dailyContent = "Daily thoughts";
  dailyVersion = "v1";
  vi.mocked(listen).mockResolvedValue(() => {});
  vi.mocked(notesList).mockImplementation(async (dir) => dir === "journal" ? [JOURNAL] : [OLDER, NOTE, NEWER]);
  vi.mocked(notesRead).mockResolvedValue({ content: "Capture body", version: "capture-v1" });
  vi.mocked(journalOpen).mockImplementation(async () => ({ path: "/v/day.md", content: dailyContent, version: dailyVersion, exists: true }));
  vi.mocked(journalSave).mockImplementation(async (_date, content) => {
    dailyContent = content;
    dailyVersion = "v2";
    return { path: "/v/day.md", mtime: 1000, version: dailyVersion };
  });
  vi.mocked(workspaceGet).mockResolvedValue({ lastOpened: { kind: "Note", relPath: NOTE.relPath } });
  vi.mocked(workspaceSetLastOpened).mockResolvedValue({ lastOpened: null });
  vi.mocked(syncStatus).mockResolvedValue({ remoteUrl: null, branch: "main", ahead: 0, behind: 0, dirty: false, lastSync: null, mergePending: false });
  vi.mocked(tasksList).mockResolvedValue({ items: [], truncated: false });
  vi.mocked(calendarEvents).mockResolvedValue([]);
});

afterEach(() => {
  resetAutosaveForTests();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Home page", () => {
  it("starts with real storage totals, newest-first captures, and today's scratchpad instead of restoring a hidden note", async () => {
    render(<AppShell />);
    await ready();

    expect(screen.getByRole("button", { name: "Home", current: "page" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Home" })).toBeInTheDocument();
    const storage = screen.getByLabelText("Note storage status");
    expect(within(storage).getByText("Notes").parentElement).toHaveTextContent("3");
    expect(within(storage).getByText("Journal entries").parentElement).toHaveTextContent("1");
    expect(storage).toHaveTextContent("3 KB");
    expect(storage).toHaveTextContent("excludes attachments");
    const captures = within(screen.getByTestId("home-captures")).getAllByRole("listitem");
    expect(captures[0]).toHaveTextContent(NEWER.title);
    expect(captures[1]).toHaveTextContent(OLDER.title);
    expect(journalOpen).toHaveBeenCalledWith(TODAY);
    expect(useEditorStore.getState().open?.source).toMatchObject({ kind: "journal", date: TODAY });
    expect(useUIStore.getState().editorMode).toBe("edit");
    expect(journalSave).not.toHaveBeenCalled();
    expect(workspaceGet).not.toHaveBeenCalled();
  });

  it("filters captures by title or tag without including ordinary notes", async () => {
    render(<AppShell />);
    await ready();
    const filter = screen.getByRole("searchbox", { name: "Filter captures" });
    fireEvent.change(filter, { target: { value: "WRITING" } });
    const captures = screen.getByTestId("home-captures");
    expect(within(captures).getAllByRole("listitem")).toHaveLength(1);
    expect(captures).toHaveTextContent(OLDER.title);
    fireEvent.change(filter, { target: { value: "Work" } });
    expect(within(captures).queryAllByRole("listitem")).toHaveLength(0);
    expect(captures).toHaveTextContent("No captures match");
  });

  it("flushes scratchpad edits to the journal before opening a capture, then restores the saved scratchpad on Home", async () => {
    const user = userEvent.setup();
    render(<AppShell />);
    await ready();
    const editor = screen.getByTestId("editor-panel");
    typeInScratchpad(" and a new idea");
    expect(journalSave).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: /Newest idea/ }));
    await waitFor(() => expect(useEditorStore.getState().open?.source).toMatchObject({ kind: "note", relPath: NEWER.relPath }));
    expect(journalSave).toHaveBeenCalledWith(TODAY, "Daily thoughts and a new idea", "v1", "/v");
    expect(vi.mocked(journalSave).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(notesRead).mock.invocationCallOrder[0]!);
    expect(useUIStore.getState().viewMode).toBe("notes");
    expect(useUIStore.getState().editorMode).toBe("view");

    await user.click(screen.getByRole("button", { name: "Home" }));
    await waitFor(() => expect(useEditorStore.getState().open?.content).toBe("Daily thoughts and a new idea"));
    expect(screen.getByTestId("editor-panel")).toBe(editor);
    expect(useUIStore.getState().editorMode).toBe("edit");
  });

  it("keeps an already-open scratchpad draft when returning Home without re-reading it", async () => {
    const user = userEvent.setup();
    render(<AppShell />);
    await ready();
    typeInScratchpad(" unsaved");
    const view = useEditorStore.getState().view;
    await user.click(screen.getByRole("button", { name: "Notes" }));
    await user.click(screen.getByRole("button", { name: "Home" }));
    expect(useEditorStore.getState().open?.content).toBe("Daily thoughts unsaved");
    expect(useEditorStore.getState().view).toBe(view);
    expect(journalOpen).toHaveBeenCalledTimes(1);
  });

  it("creates a capture in the inbox and opens it ready to type", async () => {
    const created = { ...NEWER, relPath: "notes/_inbox/created.md", title: "Created" };
    vi.mocked(quickCreate).mockResolvedValue(created);
    const user = userEvent.setup();
    render(<AppShell />);
    await ready();
    await user.click(screen.getByRole("button", { name: "New capture" }));
    await waitFor(() => expect(useEditorStore.getState().open?.source).toMatchObject({ kind: "note", relPath: created.relPath }));
    expect(quickCreate).toHaveBeenCalledTimes(1);
    expect(useUIStore.getState().editorMode).toBe("edit");
    expect(useUIStore.getState().viewMode).toBe("notes");
  });

  it("shows unavailable totals after a load failure and supports retry", async () => {
    vi.mocked(notesList).mockRejectedValueOnce(new Error("Storage disconnected"));
    const user = userEvent.setup();
    render(<AppShell />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Storage disconnected");
    expect(screen.getByLabelText("Note storage status")).not.toHaveTextContent("0 B");
    expect(screen.getByTestId("home-captures")).not.toHaveTextContent("A place for your next idea");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("3 KB")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps a delayed new capture in the inbox when its originating Home view has been left", async () => {
    const delayed = deferred<NoteMeta>();
    vi.mocked(quickCreate).mockReturnValue(delayed.promise);
    const user = userEvent.setup();
    render(<AppShell />);
    await ready();
    await user.click(screen.getByRole("button", { name: "New capture" }));
    await user.click(screen.getByRole("button", { name: "Notes" }));
    await act(async () => { delayed.resolve(NEWER); });
    expect(notesRead).not.toHaveBeenCalled();
    expect(useEditorStore.getState().open?.source).toMatchObject({ kind: "journal", date: TODAY });
    expect(useUIStore.getState().viewMode).toBe("notes");
  });

  it("shows a useful empty inbox and zero storage without creating an empty journal file", async () => {
    vi.mocked(notesList).mockResolvedValue([]);
    render(<AppShell />);
    expect(await screen.findByText("A place for your next idea")).toBeInTheDocument();
    expect(screen.getByLabelText("Note storage status")).toHaveTextContent("0 B");
    await waitFor(() => expect(useEditorStore.getState().view).not.toBeNull());
    expect(journalSave).not.toHaveBeenCalled();
    expect(notesWrite).not.toHaveBeenCalled();
  });

  it("refreshes totals after a vault change and after a successful scratchpad save", async () => {
    render(<AppShell />);
    await ready();
    vi.mocked(notesList).mockImplementation(async (dir) => dir === "journal" ? [JOURNAL] : [{ ...NOTE, size: 4096 }]);
    act(() => { notifyVaultContentChanged(); });
    expect(await screen.findByText("5 KB")).toBeInTheDocument();
    vi.mocked(notesList).mockImplementation(async (dir) => dir === "journal" ? [{ ...JOURNAL, size: 2048 }] : [{ ...NOTE, size: 4096 }]);
    typeInScratchpad(" saved");
    await act(async () => { await flushPendingSave(); });
    expect(await screen.findByText("6 KB")).toBeInTheDocument();
    expect(isDirty(useEditorStore.getState().open!)).toBe(false);
  });

  it("does not report pending sync changes as up to date", async () => {
    vi.mocked(syncStatus).mockResolvedValue({ remoteUrl: "https://example.com/vault", branch: "main", ahead: 2, behind: 0, dirty: false, lastSync: 100, mergePending: false });
    const user = userEvent.setup();
    render(<AppShell />);
    await user.click(await screen.findByRole("button", { name: /Sync: Changes pending/ }));
    expect(useUIStore.getState().viewMode).toBe("sync");
  });

  it("ignores a delayed scratchpad read after the user leaves Home", async () => {
    const delayed = deferred<JournalOpenResult>();
    vi.mocked(journalOpen).mockReturnValue(delayed.promise);
    const user = userEvent.setup();
    render(<AppShell />);
    await waitFor(() => expect(journalOpen).toHaveBeenCalled());
    await user.click(screen.getByRole("button", { name: "Notes" }));
    await act(async () => { delayed.resolve({ path: "/v/day.md", content: "Late scratchpad", version: "v1", exists: true }); });
    expect(useEditorStore.getState().open).toBeNull();
    expect(useUIStore.getState().viewMode).toBe("notes");
  });

  it("keeps Home's scratchpad request ahead of delayed last-opened restoration", async () => {
    const workspace = deferred<WorkspaceState>();
    const journal = deferred<JournalOpenResult>();
    vi.mocked(workspaceGet).mockReturnValue(workspace.promise);
    vi.mocked(journalOpen).mockReturnValue(journal.promise);
    useUIStore.setState({ viewMode: "notes" });
    const user = userEvent.setup();
    render(<AppShell />);
    await waitFor(() => expect(workspaceGet).toHaveBeenCalled());

    await user.click(screen.getByRole("button", { name: "Home" }));
    await waitFor(() => expect(journalOpen).toHaveBeenCalledWith(TODAY));
    await act(async () => {
      workspace.resolve({ lastOpened: { kind: "Note", relPath: NOTE.relPath } });
    });
    expect(notesRead).not.toHaveBeenCalled();
    await act(async () => {
      journal.resolve({ path: "/v/day.md", content: "Today's writing", version: "v1", exists: true });
    });
    expect(useUIStore.getState().viewMode).toBe("home");
    expect(useEditorStore.getState().open?.content).toBe("Today's writing");
  });

  it("offers scratchpad retry when its opening was interrupted by a failed capture request", async () => {
    const journal = deferred<JournalOpenResult>();
    vi.mocked(journalOpen).mockReturnValueOnce(journal.promise);
    vi.mocked(notesRead).mockRejectedValueOnce(new Error("Capture is unreadable"));
    const user = userEvent.setup();
    render(<AppShell />);
    await screen.findByText("3 KB");
    await waitFor(() => expect(journalOpen).toHaveBeenCalled());

    await user.click(screen.getByRole("button", { name: /Newest idea/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Capture is unreadable");
    await act(async () => {
      journal.resolve({ path: "/v/day.md", content: "Late scratchpad", version: "v1", exists: true });
    });

    await user.click(await screen.findByRole("button", { name: "Retry scratchpad" }));
    await waitFor(() => expect(useEditorStore.getState().open?.source).toMatchObject({ kind: "journal", date: TODAY }));
    expect(useEditorStore.getState().open?.content).toBe("Daily thoughts");
    expect(useUIStore.getState().viewMode).toBe("home");
    expect(screen.queryByText("Opening today’s scratchpad…")).not.toBeInTheDocument();
  });

  it("flushes yesterday's draft before opening today's scratchpad after the computer wakes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const midnight = new Date(`${TODAY}T00:00:00`);
    midnight.setDate(midnight.getDate() + 1);
    const tomorrow = todayLocal(midnight);
    vi.setSystemTime(midnight.getTime() - 60_000);
    vi.mocked(journalOpen).mockImplementation(async (date) => ({
      path: "/v/day.md", content: date === TODAY ? "Daily thoughts" : "", version: date === TODAY ? "v1" : "", exists: date === TODAY,
    }));
    render(<AppShell />);
    await ready();
    typeInScratchpad(" before sleep");

    vi.setSystemTime(midnight.getTime() + 60_000);
    fireEvent.focus(window);
    await waitFor(() => expect(useEditorStore.getState().open?.source).toMatchObject({ kind: "journal", date: tomorrow }));
    expect(journalSave).toHaveBeenCalledWith(TODAY, "Daily thoughts before sleep", "v1", "/v");
    // The vault watcher's focus safety net can also re-read yesterday.
    const nextOpen = vi.mocked(journalOpen).mock.calls.findIndex(([date]) => date === tomorrow);
    expect(vi.mocked(journalSave).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(journalOpen).mock.invocationCallOrder[nextOpen]!);
    expect(useEditorStore.getState().open?.content).toBe("");
    expect(useUIStore.getState().viewMode).toBe("home");
    expect(useUIStore.getState().editorMode).toBe("edit");
  });

  it("ignores a scratchpad read that crosses midnight before the date timer or focus event", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const midnight = new Date(`${TODAY}T00:00:00`);
    midnight.setDate(midnight.getDate() + 1);
    const tomorrow = todayLocal(midnight);
    vi.setSystemTime(midnight.getTime() - 60_000);
    const journal = deferred<JournalOpenResult>();
    vi.mocked(journalOpen).mockReturnValueOnce(journal.promise);
    render(<AppShell />);
    await waitFor(() => expect(journalOpen).toHaveBeenCalledWith(TODAY));

    vi.setSystemTime(midnight.getTime() + 60_000);
    await act(async () => {
      journal.resolve({ path: "/v/day.md", content: "Yesterday", version: "v1", exists: true });
    });
    expect(useEditorStore.getState().open).toBeNull();
    expect(useUIStore.getState().viewMode).toBe("home");

    fireEvent.focus(window);
    await waitFor(() => expect(useEditorStore.getState().open?.source).toMatchObject({ kind: "journal", date: tomorrow }));
    expect(useUIStore.getState().viewMode).toBe("home");
  });

  it("lets the user retry a failed scratchpad read independently of storage loading", async () => {
    vi.mocked(journalOpen).mockRejectedValueOnce(new Error("Entry is unreadable"));
    const user = userEvent.setup();
    render(<AppShell />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Entry is unreadable");
    expect(await screen.findByText("3 KB")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry scratchpad" }));
    await waitFor(() => expect(useEditorStore.getState().open?.source).toMatchObject({ kind: "journal", date: TODAY }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps failed scratchpad saves in the existing draft/retry workflow", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(journalSave).mockRejectedValue(new Error("Disk is full"));
    render(<AppShell />);
    await ready();
    typeInScratchpad(" keep this draft");
    await act(async () => { await flushPendingSave(); });
    expect(screen.getByTestId("editor-save-error")).toHaveTextContent("Disk is full");
    expect(useEditorStore.getState().open?.content).toBe("Daily thoughts keep this draft");
    expect(hasPendingSave()).toBe(true);
  });

  it("keeps captures beyond the first page accessible", async () => {
    const many: NoteMeta[] = Array.from({ length: 55 }, (_, i) => ({ ...NEWER, relPath: `notes/_inbox/${i}.md`, title: `Capture ${i}`, mtime: i + 1 }));
    vi.mocked(notesList).mockImplementation(async (dir) => dir === "journal" ? [] : many);
    const user = userEvent.setup();
    render(<AppShell />);
    const more = await screen.findByRole("button", { name: /Show more captures/ });
    expect(within(screen.getByTestId("home-captures")).getAllByRole("listitem")).toHaveLength(50);
    await user.click(more);
    expect(within(screen.getByTestId("home-captures")).getAllByRole("listitem")).toHaveLength(55);
  });
});
