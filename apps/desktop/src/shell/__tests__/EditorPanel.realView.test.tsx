import { act, render, screen, waitFor, within } from "@testing-library/react";
import { undo } from "@codemirror/commands";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Unlike EditorPanel.test.tsx this suite runs the *real* CodeMirror view,
// so dispatches fire the updateListener synchronously exactly as in the
// app (the behaviour that fake views hid).

// jsdom has no layout: give Range the measuring methods CodeMirror calls
// when scrolling the cursor into view, so it doesn't log TypeErrors.
if (typeof Range.prototype.getClientRects !== "function") {
  Range.prototype.getClientRects = () =>
    [] as unknown as DOMRectList;
}
if (typeof Range.prototype.getBoundingClientRect !== "function") {
  Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
}

vi.mock("../../lib/api/notes", () => ({
  notesWrite: vi.fn(),
  notesRead: vi.fn(),
}));
vi.mock("../../lib/api/journal", () => ({
  journalSave: vi.fn(),
  journalOpen: vi.fn(),
}));
vi.mock("../../lib/api/attachments", () => ({
  attachmentsImport: vi.fn(),
  attachmentsImportBytes: vi.fn(),
  attachmentsReadImage: vi.fn().mockResolvedValue("data:image/png;base64,AAA"),
}));

import { attachmentsImport } from "../../lib/api/attachments";
import { notesRead, notesWrite } from "../../lib/api/notes";
import { openDocument, reloadOpenDocument } from "../../lib/openDocument";
import { flushPendingSave, resetAutosaveForTests } from "../../state/autosave";
import { isDirty, useEditorStore } from "../../state/editorStore";
import { useUIStore } from "../../state/uiStore";
import { EditorPanel } from "../EditorPanel";

const mockedWrite = vi.mocked(notesWrite);
const mockedRead = vi.mocked(notesRead);
const mockedAttachmentsImport = vi.mocked(attachmentsImport);

const META = {
  path: "",
  relPath: "",
  title: "",
  tags: [],
  mtime: 0,
  size: 0,
  pinned: false,
};

function view() {
  const v = useEditorStore.getState().view;
  if (v === null) throw new Error("no view mounted");
  return v;
}

/** Simulate the user typing `text` at the end of the document. */
function typeAtEnd(text: string) {
  act(() => {
    const v = view();
    const end = v.state.doc.length;
    v.dispatch({
      changes: { from: end, to: end, insert: text },
      selection: { anchor: end + text.length },
    });
  });
}

describe("EditorPanel with a real CodeMirror view", () => {
  beforeEach(() => {
    resetAutosaveForTests();
    mockedWrite.mockReset();
    mockedWrite.mockResolvedValue({ meta: META, version: "v2" });
    mockedRead.mockReset();
    mockedAttachmentsImport.mockReset();
    useEditorStore.setState({ open: null, view: null, saveError: null });
    useUIStore.setState({ editorMode: "edit" });
  });

  afterEach(() => {
    resetAutosaveForTests();
  });

  it("typing mirrors into the store; the attach button inserts exactly once", async () => {
    mockedAttachmentsImport.mockResolvedValue({
      relPath: "attachments/a.png",
      fileName: "a.png",
      markdown: "![a](attachments/a.png)",
    });
    act(() => useEditorStore.getState().openNote("notes/x.md", "body", "v1"));
    render(<EditorPanel />);
    typeAtEnd("!");
    expect(useEditorStore.getState().open?.content).toBe("body!");

    act(() => screen.getByTestId("editor-attach-button").click());
    await waitFor(() =>
      expect(view().state.doc.toString()).toBe("body!![a](attachments/a.png)"),
    );
    expect(useEditorStore.getState().open?.content).toBe(
      "body!![a](attachments/a.png)",
    );
  });

  it("updates the live preview as Markdown is typed, then keeps the draft, cursor, and undo history across layout changes", () => {
    const initial = "# Draft\n\n";
    useEditorStore.getState().openNote("notes/draft.md", initial, "v1");
    render(<EditorPanel />);
    const originalView = view();
    const viewer = screen.getByTestId("markdown-viewer");
    typeAtEnd("**A new thought**");
    expect(within(viewer).getByText("A new thought").tagName).toBe("STRONG");
    expect(isDirty(useEditorStore.getState().open!)).toBe(true);
    const cursor = originalView.state.selection.main.head;

    act(() => screen.getByRole("button", { name: "View only" }).click());
    expect(screen.getByTestId("editor-source")).not.toBeVisible();
    expect(screen.getByTestId("markdown-viewer")).toBe(viewer);
    expect(view()).toBe(originalView);
    expect(view().state.readOnly).toBe(true);

    act(() => screen.getByRole("button", { name: "Edit + preview" }).click());
    expect(screen.getByTestId("editor-source")).toBeVisible();
    expect(view()).toBe(originalView);
    expect(view().state.readOnly).toBe(false);
    expect(view().state.selection.main.head).toBe(cursor);
    expect(useEditorStore.getState().open?.content).toBe(`${initial}**A new thought**`);
    expect(mockedWrite).not.toHaveBeenCalled();

    act(() => { expect(undo(view())).toBe(true); });
    expect(view().state.doc.toString()).toBe(initial);
    expect(within(viewer).queryByText("A new thought")).not.toBeInTheDocument();
  });

  it("applies live-preview task toggles to the editor and saves the complete unsaved document", async () => {
    const initial = "---\ntitle: Tasks\n---\n- [ ] Follow up\n";
    useEditorStore.getState().openNote("notes/tasks.md", initial, "v1");
    render(<EditorPanel />);
    typeAtEnd("\nMore unsaved writing");
    act(() => screen.getByRole("checkbox", { name: "Mark task as done" }).click());
    const expected = "---\ntitle: Tasks\n---\n- [x] Follow up\n\nMore unsaved writing";
    expect(view().state.doc.toString()).toBe(expected);
    expect(useEditorStore.getState().open?.content).toBe(expected);
    expect(screen.getByRole("checkbox", { name: "Mark task as not done" })).toBeChecked();
    await act(async () => { await flushPendingSave(); });
    expect(mockedWrite).toHaveBeenCalledWith("notes/tasks.md", expected, "v1", null);
  });

  it("switching notes with a pending debounce writes the edits to the original path", async () => {
    act(() => useEditorStore.getState().openNote("notes/a.md", "A", "v1"));
    render(<EditorPanel />);
    typeAtEnd(" edited");
    // Debounce (800ms) has not fired yet.
    expect(mockedWrite).not.toHaveBeenCalled();

    mockedRead.mockResolvedValue({ content: "B body", version: "v1" });
    await act(async () => {
      await openDocument({ kind: "note", relPath: "notes/b.md" });
    });

    expect(mockedWrite).toHaveBeenCalledTimes(1);
    expect(mockedWrite).toHaveBeenCalledWith("notes/a.md", "A edited", "v1", null);
    expect(useEditorStore.getState().open?.key).toBe("note:notes/b.md");
    await waitFor(() => expect(view().state.doc.toString()).toBe("B body"));
  });

  it("re-opening the same path reloads the view with disk text", async () => {
    act(() => useEditorStore.getState().openNote("notes/a.md", "v1", "v1"));
    render(<EditorPanel />);
    mockedRead.mockResolvedValue({ content: "v2 from disk", version: "v1" });
    await act(async () => {
      await openDocument({ kind: "note", relPath: "notes/a.md" });
    });
    await waitFor(() =>
      expect(view().state.doc.toString()).toBe("v2 from disk"),
    );
  });

  it("an external reload (after sync) updates the view and the next edit never writes old text", async () => {
    act(() => useEditorStore.getState().openNote("notes/a.md", "old text", "v1"));
    render(<EditorPanel />);

    mockedRead.mockResolvedValue({ content: "pulled text", version: "v1" });
    await act(async () => {
      await reloadOpenDocument();
    });
    await waitFor(() =>
      expect(view().state.doc.toString()).toBe("pulled text"),
    );
    expect(isDirty(useEditorStore.getState().open!)).toBe(false);

    typeAtEnd("!");
    await act(async () => {
      await flushPendingSave();
    });
    expect(mockedWrite).toHaveBeenCalledTimes(1);
    expect(mockedWrite).toHaveBeenCalledWith("notes/a.md", "pulled text!", "v1", null);
  });

  it("a remount while dirty shows the current (unsaved) content", () => {
    act(() => useEditorStore.getState().openNote("notes/a.md", "saved", "v1"));
    act(() => useEditorStore.getState().setContent("unsaved edit"));
    render(<EditorPanel />);
    expect(view().state.doc.toString()).toBe("unsaved edit");
  });

  it("surfaces an autosave failure and keeps the note dirty", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockedWrite.mockRejectedValue({ kind: "Io", message: "disk full" });
    act(() => useEditorStore.getState().openNote("notes/a.md", "a", "v1"));
    render(<EditorPanel />);
    typeAtEnd("b");
    await act(async () => {
      await flushPendingSave();
    });
    expect(screen.getByTestId("editor-save-error")).toHaveTextContent(
      /disk full/,
    );
    expect(screen.getByTestId("editor-status")).toHaveTextContent(
      /save failed/i,
    );
    expect(isDirty(useEditorStore.getState().open!)).toBe(true);
    errorSpy.mockRestore();
  });
});
