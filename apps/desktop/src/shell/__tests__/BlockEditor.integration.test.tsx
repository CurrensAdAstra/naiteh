import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/api/notes", () => ({ notesWrite: vi.fn(), notesRead: vi.fn() }));
vi.mock("../../lib/api/journal", () => ({ journalSave: vi.fn(), journalOpen: vi.fn() }));
vi.mock("../../lib/api/attachments", () => ({ attachmentsImport: vi.fn(), attachmentsImportBytes: vi.fn(), attachmentsReadImage: vi.fn() }));
vi.mock("../../lib/renderMermaid", () => ({ renderMermaid: vi.fn().mockResolvedValue("<svg><text>A to B</text></svg>") }));

import { notesWrite } from "../../lib/api/notes";
import { splitFrontMatterBody } from "../../lib/frontMatter";
import { flushPendingSave, resetAutosaveForTests } from "../../state/autosave";
import { appendToDocument, insertAtCursor, readCurrentDoc, useEditorStore } from "../../state/editorStore";
import { useAuthStore } from "../../state/authStore";
import { useUIStore } from "../../state/uiStore";
import { EditorPanel } from "../EditorPanel";

if (typeof Range.prototype.getClientRects !== "function") Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
if (typeof Range.prototype.getBoundingClientRect !== "function") Range.prototype.getBoundingClientRect = () => new DOMRect();

const HEADER = '---\r\ntitle: "My draft"\r\ntags:\r\n  - writing\r\ncustom: retained\r\n---\r\n';
const META = { path: "", relPath: "notes/draft.md", title: "", tags: [], mtime: 0, size: 0, pinned: false };

beforeEach(() => {
  resetAutosaveForTests();
  vi.clearAllMocks();
  useEditorStore.getState().resetEditor();
  useUIStore.setState({ editorKind: "markdown", editorMode: "edit", chatRequest: null });
  useAuthStore.setState({ busy: null });
  vi.mocked(notesWrite).mockResolvedValue({ meta: META, version: "v2" });
});
afterEach(() => { resetAutosaveForTests(); });

async function showBlocks(body = "") {
  useEditorStore.getState().openNote("notes/draft.md", HEADER + body, "v1");
  render(<EditorPanel />);
  await userEvent.click(screen.getByRole("button", { name: "Blocks" }));
  const textbox = await screen.findByRole("textbox", { name: "Block editor" }, { timeout: 5000 });
  await waitFor(() => expect(useEditorStore.getState().blockEditor).not.toBeNull());
  return textbox;
}

describe("block editing in the normal document workflow", () => {
  it("opens without rewriting the note, edits into the one Markdown buffer, and autosaves its original front matter", async () => {
    await showBlocks();
    expect(notesWrite).not.toHaveBeenCalled();
    expect(useEditorStore.getState().open?.content).toBe(HEADER);
    expect(useEditorStore.getState().view?.state.readOnly).toBe(true);
    act(() => { expect(insertAtCursor("A **new** thought")).toBe(true); });
    expect(readCurrentDoc()).toBe(HEADER + "A **new** thought");
    await act(async () => { await flushPendingSave(); });
    expect(notesWrite).toHaveBeenCalledWith("notes/draft.md", HEADER + "A **new** thought", "v1", null);
  });

  it("keeps the rich editor and undo history across layouts and preserves metadata changed outside it", async () => {
    const textbox = await showBlocks();
    act(() => { insertAtCursor("Keep this thought"); });
    await userEvent.click(screen.getByRole("button", { name: "Pin note" }));
    expect(useEditorStore.getState().open?.content).toContain("pinned: true");
    await userEvent.click(screen.getByRole("button", { name: "View only" }));
    await userEvent.click(screen.getByRole("button", { name: "Blocks" }));
    expect(screen.getByRole("textbox", { name: "Block editor" })).toBe(textbox);
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(splitFrontMatterBody(readCurrentDoc()!).body).toBe("");
    expect(readCurrentDoc()).toContain("pinned: true");
  });

  it("inserts editable equation and diagram blocks through the block menu", async () => {
    await showBlocks();
    const editor = screen.getByTestId("block-editor");
    await userEvent.click(within(editor).getByRole("button", { name: "Insert block" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Equation" }));
    expect(readCurrentDoc()).toContain("$$\nE = mc^2\n$$");
    expect(within(editor).getByText("Equation")).toBeInTheDocument();
    await userEvent.click(within(editor).getByRole("button", { name: "Edit source" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Equation source" }), { target: { value: "$$\nx^2 + y^2\n$$" } });
    expect(readCurrentDoc()).toContain("x^2 + y^2");
    await userEvent.click(within(editor).getByRole("button", { name: "Insert block" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Diagram" }));
    expect(readCurrentDoc()).toContain("```mermaid");
    expect((await within(editor).findByRole("img", { name: "Rendered Mermaid diagram" }))).toHaveTextContent("A to B");
  });

  it("moves complete blocks and undoes the move without duplicating their Markdown", async () => {
    const textbox = await showBlocks("First\n\nSecond");
    await waitFor(() => expect(textbox).toHaveTextContent("Second"));
    act(() => { useEditorStore.getState().blockEditor!.focusEnd(); });
    await userEvent.click(screen.getByRole("button", { name: "Move block up" }));
    expect(splitFrontMatterBody(readCurrentDoc()!).body).toMatch(/^Second\s+First/);
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(readCurrentDoc()).toBe(HEADER + "First\n\nSecond");
  });

  it("reflects AI appends and source edits without dropping chat separators or stealing focus into the hidden source", async () => {
    const textbox = await showBlocks("Question\n");
    const source = screen.getByTestId("editor-source");
    const reply = '\n<hr class="__chatgpt_plugin">\n\n### role::assistant\nAnswer';
    act(() => { appendToDocument("note:notes/draft.md", reply); });
    await waitFor(() => expect(textbox).toHaveTextContent("Answer"));
    expect(readCurrentDoc()).toBe(HEADER + "Question\n" + reply);
    expect(source).not.toContainElement(document.activeElement as HTMLElement);

    await userEvent.click(screen.getByRole("button", { name: "Edit + preview" }));
    act(() => {
      const view = useEditorStore.getState().view!;
      view.dispatch({ changes: { from: view.state.doc.length, insert: " from Markdown" } });
    });
    await userEvent.click(screen.getByRole("button", { name: "Blocks" }));
    expect(textbox).toHaveTextContent("from Markdown");
    expect(readCurrentDoc()).toContain('<hr class="__chatgpt_plugin">');
  });

  it("disables block edits during locking and keeps a failed save as a draft", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(notesWrite).mockRejectedValue(new Error("Disk full"));
    const textbox = await showBlocks();
    act(() => { insertAtCursor("Retain me"); });
    await act(async () => { await flushPendingSave(); });
    expect(screen.getByTestId("editor-save-error")).toHaveTextContent("Disk full");
    expect(readCurrentDoc()).toContain("Retain me");
    act(() => { useAuthStore.setState({ busy: "lock" }); });
    expect(textbox).toHaveAttribute("contenteditable", "false");
    act(() => { expect(insertAtCursor("Blocked")).toBe(false); });
    expect(readCurrentDoc()).not.toContain("Blocked");
    vi.restoreAllMocks();
  });
});
