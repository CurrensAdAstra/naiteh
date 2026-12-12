import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../lib/api/notes", () => ({ notesRead: vi.fn(), notesWrite: vi.fn() }));
vi.mock("../../../lib/api/journal", () => ({ journalSave: vi.fn(), journalOpen: vi.fn() }));

import { journalOpen, journalSave } from "../../../lib/api/journal";
import { notesRead, notesWrite } from "../../../lib/api/notes";
import { journalRelPathFor } from "../../../lib/journalPath";
import type { NoteDocument, TaskItem } from "../../../lib/types";
import { useEditorStore } from "../../../state/editorStore";
import { useVaultStore } from "../../../state/vaultStore";
import { todayLocal } from "../../calendar/dateUtils";
import { addTaskToScratchpad, quickAddBlocker, toggleTask } from "../taskActions";

// jsdom layout shims CodeMirror needs.
if (typeof Range.prototype.getClientRects !== "function") {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
}
if (typeof Range.prototype.getBoundingClientRect !== "function") {
  Range.prototype.getBoundingClientRect = () => new DOMRect();
}

const NOTE_TEXT = "# A\n\n- [ ] buy milk\n- [x] call mom\n";
const BUY_MILK: TaskItem = { relPath: "notes/a.md", title: "A", line: 3, text: "buy milk", done: false, due: null };
const CALL_MOM: TaskItem = { ...BUY_MILK, line: 4, text: "call mom", done: true };

let views: EditorView[] = [];

function mountView(doc: string): EditorView {
  const view = new EditorView({ state: EditorState.create({ doc }) });
  views.push(view);
  useEditorStore.getState().setView(view);
  return view;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

function expectNoIpc() {
  expect(notesRead).not.toHaveBeenCalled();
  expect(notesWrite).not.toHaveBeenCalled();
  expect(journalSave).not.toHaveBeenCalled();
  expect(journalOpen).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.resetAllMocks();
  useEditorStore.getState().resetEditor();
  useVaultStore.setState({ active: { root: "/v", name: "My notes", initialized: true } });
  vi.mocked(notesWrite).mockImplementation(async (relPath, _content, _version) => ({
    meta: { path: `/v/${relPath}`, relPath, title: "A", tags: [], size: 1, mtime: 1, pinned: false },
    version: "written",
  }));
  vi.mocked(journalSave).mockResolvedValue({ path: "/v/j.md", mtime: 1, version: "written" });
});

afterEach(() => {
  for (const v of views) v.destroy();
  views = [];
  useEditorStore.getState().resetEditor();
});

describe("toggleTask in the open document", () => {
  it("dispatches the box change into the live editor and writes nothing itself", async () => {
    useEditorStore.getState().openNote("notes/a.md", NOTE_TEXT, "v1");
    const view = mountView(NOTE_TEXT);

    await expect(toggleTask(BUY_MILK)).resolves.toBe("toggled");

    expect(view.state.doc.toString()).toBe("# A\n\n- [x] buy milk\n- [x] call mom\n");
    expectNoIpc();
  });

  it("unchecks a done item", async () => {
    useEditorStore.getState().openNote("notes/a.md", NOTE_TEXT, "v1");
    const view = mountView(NOTE_TEXT);
    await expect(toggleTask(CALL_MOM)).resolves.toBe("toggled");
    expect(view.state.doc.toString()).toBe("# A\n\n- [ ] buy milk\n- [ ] call mom\n");
    expectNoIpc();
  });

  it("keeps unsaved scratchpad text and does not race the autosave with a disk write", async () => {
    const today = todayLocal();
    const relPath = journalRelPathFor(today);
    useEditorStore.getState().openJournal(today, relPath, "Daily\n- [ ] stretch\n", "v1");
    const view = mountView("Draft not saved yet\nDaily\n- [ ] stretch\n");
    const stretch: TaskItem = { relPath, title: today, line: 3, text: "stretch", done: false, due: null };

    await expect(toggleTask(stretch)).resolves.toBe("toggled");

    expect(view.state.doc.toString()).toBe("Draft not saved yet\nDaily\n- [x] stretch\n");
    expectNoIpc();
  });

  it("returns moved and leaves the editor untouched when the line no longer holds the task", async () => {
    const live = "# A\n\n- [ ] buy oat milk\n";
    useEditorStore.getState().openNote("notes/a.md", live, "v1");
    const view = mountView(live);
    await expect(toggleTask(BUY_MILK)).resolves.toBe("moved");
    expect(view.state.doc.toString()).toBe(live);
    expectNoIpc();
  });

  it("flips an indented, ordered item at the right offset", async () => {
    const live = "intro\n  3. [ ] nested step\n";
    useEditorStore.getState().openNote("notes/a.md", live, "v1");
    const view = mountView(live);
    await expect(toggleTask({ ...BUY_MILK, line: 2, text: "nested step" })).resolves.toBe("toggled");
    expect(view.state.doc.toString()).toBe("intro\n  3. [x] nested step\n");
  });
});

describe("toggleTask in a document that is not open", () => {
  it("reads, verifies the line and writes the note back with the version just read", async () => {
    // Another note is open in the editor; it must not be touched.
    useEditorStore.getState().openNote("notes/other.md", "- [ ] buy milk\n", "o1");
    const otherView = mountView("- [ ] buy milk\n");
    vi.mocked(notesRead).mockResolvedValue({ content: NOTE_TEXT, version: "ver-7" });

    await expect(toggleTask(BUY_MILK)).resolves.toBe("toggled");

    expect(notesRead).toHaveBeenCalledWith("notes/a.md");
    expect(notesWrite).toHaveBeenCalledTimes(1);
    expect(notesWrite).toHaveBeenCalledWith("notes/a.md", "# A\n\n- [x] buy milk\n- [x] call mom\n", "ver-7", "/v");
    expect(journalSave).not.toHaveBeenCalled();
    expect(otherView.state.doc.toString()).toBe("- [ ] buy milk\n");
  });

  it("returns moved and writes nothing when the line is now inside a code fence (Codex R2)", async () => {
    vi.mocked(notesRead).mockResolvedValue({ content: "# A\n```\n- [ ] buy milk\n```\n", version: "ver-7" });
    await expect(toggleTask(BUY_MILK)).resolves.toBe("moved");
    expect(notesWrite).not.toHaveBeenCalled();
  });

  it("uses the disk path when the open document has no live view", async () => {
    useEditorStore.getState().openNote("notes/a.md", NOTE_TEXT, "v1");
    vi.mocked(notesRead).mockResolvedValue({ content: NOTE_TEXT, version: "ver-1" });
    await expect(toggleTask(BUY_MILK)).resolves.toBe("toggled");
    expect(notesWrite).toHaveBeenCalledWith("notes/a.md", "# A\n\n- [x] buy milk\n- [x] call mom\n", "ver-1", "/v");
  });

  it("saves a journal file through journal_save with its date and version", async () => {
    const relPath = "journal/2026/11/2026-11-20.md";
    vi.mocked(notesRead).mockResolvedValue({ content: "# 2026-11-20\n- [ ] water plants\n", version: "jv-3" });
    const item: TaskItem = { relPath, title: "2026-11-20", line: 2, text: "water plants", done: false, due: null };

    await expect(toggleTask(item)).resolves.toBe("toggled");

    expect(journalSave).toHaveBeenCalledTimes(1);
    expect(journalSave).toHaveBeenCalledWith("2026-11-20", "# 2026-11-20\n- [x] water plants\n", "jv-3", "/v");
    expect(notesWrite).not.toHaveBeenCalled();
  });

  it("returns moved and writes nothing when the line changed on disk", async () => {
    vi.mocked(notesRead).mockResolvedValue({ content: "# A\n\n- [ ] buy oat milk\n- [x] call mom\n", version: "ver-8" });
    await expect(toggleTask(BUY_MILK)).resolves.toBe("moved");
    expect(notesWrite).not.toHaveBeenCalled();
    expect(journalSave).not.toHaveBeenCalled();
  });

  it("returns moved when the file is now shorter than the task's line", async () => {
    vi.mocked(notesRead).mockResolvedValue({ content: "# A\n", version: "ver-9" });
    await expect(toggleTask(BUY_MILK)).resolves.toBe("moved");
    expect(notesWrite).not.toHaveBeenCalled();
  });

  it("returns moved when the line is no longer a task item", async () => {
    vi.mocked(notesRead).mockResolvedValue({ content: "# A\n\nbuy milk\n", version: "ver-9" });
    await expect(toggleTask(BUY_MILK)).resolves.toBe("moved");
    expect(notesWrite).not.toHaveBeenCalled();
  });

  it("reports StaleWrite as stale without retrying or overwriting", async () => {
    vi.mocked(notesRead).mockResolvedValue({ content: NOTE_TEXT, version: "ver-7" });
    vi.mocked(notesWrite).mockRejectedValue({ kind: "StaleWrite", message: "ver-8" });

    await expect(toggleTask(BUY_MILK)).resolves.toBe("stale");

    expect(notesWrite).toHaveBeenCalledTimes(1);
    expect(notesWrite).toHaveBeenCalledWith("notes/a.md", expect.any(String), "ver-7", "/v");
    expect(notesWrite).not.toHaveBeenCalledWith(expect.anything(), expect.anything(), null, expect.anything());
    expect(notesRead).toHaveBeenCalledTimes(1);
  });

  it("reports a stale journal save as stale", async () => {
    const relPath = "journal/2026/11/2026-11-20.md";
    vi.mocked(notesRead).mockResolvedValue({ content: "- [ ] water plants\n", version: "jv-3" });
    vi.mocked(journalSave).mockRejectedValue({ kind: "StaleWrite", message: "jv-4" });
    const item: TaskItem = { relPath, title: "2026-11-20", line: 1, text: "water plants", done: false, due: null };
    await expect(toggleTask(item)).resolves.toBe("stale");
    expect(journalSave).toHaveBeenCalledTimes(1);
  });

  it("rethrows other write errors", async () => {
    vi.mocked(notesRead).mockResolvedValue({ content: NOTE_TEXT, version: "ver-7" });
    vi.mocked(notesWrite).mockRejectedValue({ kind: "Io", message: "disk full" });
    await expect(toggleTask(BUY_MILK)).rejects.toMatchObject({ kind: "Io" });
  });

  it("keeps CRLF line endings when writing back", async () => {
    vi.mocked(notesRead).mockResolvedValue({ content: "# A\r\n\r\n- [ ] buy milk\r\n", version: "ver-2" });
    await expect(toggleTask(BUY_MILK)).resolves.toBe("toggled");
    expect(notesWrite).toHaveBeenCalledWith("notes/a.md", "# A\r\n\r\n- [x] buy milk\r\n", "ver-2", "/v");
  });

  it("never writes into a different vault than the one the toggle started in", async () => {
    const read = deferred<NoteDocument>();
    vi.mocked(notesRead).mockReturnValue(read.promise);
    const pending = toggleTask(BUY_MILK);
    useVaultStore.setState({ active: { root: "/w", name: "Other", initialized: true } });
    read.resolve({ content: NOTE_TEXT, version: "ver-7" });
    await pending.catch(() => undefined);
    for (const call of vi.mocked(notesWrite).mock.calls) {
      expect(call[3]).toBe("/v");
    }
    expect(notesRead).toHaveBeenCalledWith("notes/a.md");
  });
});

describe("addTaskToScratchpad", () => {
  function openScratchpad(doc: string): EditorView {
    const today = todayLocal();
    useEditorStore.getState().openJournal(today, journalRelPathFor(today), doc, "v1");
    return mountView(doc);
  }

  it("appends the task as a new last line of the scratchpad", () => {
    const view = openScratchpad("Daily thoughts");
    expect(addTaskToScratchpad("pay rent @2026-12-01")).toBe(true);
    expect(view.state.doc.toString()).toBe("Daily thoughts\n- [ ] pay rent @2026-12-01");
    expectNoIpc();
  });

  it("does not add a blank line when the scratchpad already ends with a newline", () => {
    const view = openScratchpad("Daily\n");
    expect(addTaskToScratchpad("call bank")).toBe(true);
    expect(view.state.doc.toString()).toBe("Daily\n- [ ] call bank");
  });

  it("writes the first line of an empty scratchpad", () => {
    const view = openScratchpad("");
    expect(addTaskToScratchpad("first")).toBe(true);
    expect(view.state.doc.toString()).toBe("- [ ] first");
  });

  it("trims the text", () => {
    const view = openScratchpad("x");
    expect(addTaskToScratchpad("   pay rent  ")).toBe(true);
    expect(view.state.doc.toString()).toBe("x\n- [ ] pay rent");
  });

  it("adds nothing for empty or whitespace-only text", () => {
    const view = openScratchpad("Daily");
    expect(addTaskToScratchpad("")).toBe(false);
    expect(addTaskToScratchpad(" \t ")).toBe(false);
    expect(view.state.doc.toString()).toBe("Daily");
  });

  it("adds nothing when a note is open instead of the scratchpad", () => {
    useEditorStore.getState().openNote("notes/a.md", "note", "v1");
    const view = mountView("note");
    expect(addTaskToScratchpad("task")).toBe(false);
    expect(view.state.doc.toString()).toBe("note");
  });

  it("adds nothing when another day's journal is open", () => {
    useEditorStore.getState().openJournal("2020-01-01", journalRelPathFor("2020-01-01"), "old", "v1");
    const view = mountView("old");
    expect(addTaskToScratchpad("task")).toBe(false);
    expect(view.state.doc.toString()).toBe("old");
  });

  it("adds nothing while the scratchpad view is not ready", () => {
    const today = todayLocal();
    useEditorStore.getState().openJournal(today, journalRelPathFor(today), "Daily", "v1");
    expect(addTaskToScratchpad("task")).toBe(false);
    expectNoIpc();
  });

  it("adds nothing when the scratchpad ends inside an open code fence (Codex R5)", () => {
    const view = openScratchpad("Notes\n```js\nconst a = 1;");
    expect(quickAddBlocker()).toBe("in-code");
    expect(addTaskToScratchpad("pay rent")).toBe(false);
    expect(view.state.doc.toString()).toBe("Notes\n```js\nconst a = 1;");
  });

  it("reports why quick add is not possible", () => {
    expect(quickAddBlocker()).toBe("unavailable");
    openScratchpad("Notes\n```\ncode\n```\n");
    expect(quickAddBlocker()).toBeNull();
  });
});
