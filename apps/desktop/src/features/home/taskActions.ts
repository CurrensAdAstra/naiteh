import { journalSave } from "../../lib/api/journal";
import { notesRead, notesWrite } from "../../lib/api/notes";
import { journalRelPathFor } from "../../lib/journalPath";
import { toggleTaskAt } from "../../lib/markdownTasks";
import { isStaleWrite, type TaskItem } from "../../lib/types";
import { useEditorStore } from "../../state/editorStore";
import { useVaultStore } from "../../state/vaultStore";
import { todayLocal } from "../calendar/dateUtils";
import { journalDateFor } from "./taskGroups";
import { parseTasks } from "./taskParse";

/**
 * Home's task edits. The open document is changed through the live
 * editor (its autosave writes it); any other file is read, checked and
 * written back with the version just read, so a concurrent edit is
 * reported instead of overwritten.
 */

export type ToggleResult = "toggled" | "moved" | "stale";


/** Offset of `line` (1-based) in `source`, or null past the end. */
function lineStart(source: string, line: number): number | null {
  let at = 0;
  for (let n = 1; n < line; n += 1) {
    const next = source.indexOf("\n", at);
    if (next === -1) return null;
    at = next + 1;
  }
  return at <= source.length ? at : null;
}

/**
 * Offset of the item's list marker when line `item.line` still holds it.
 * The whole document is parsed, so a line that is now inside a code fence
 * no longer counts as the task.
 */
function taskOffset(source: string, item: TaskItem): number | null {
  const task = parseTasks(source).find((t) => t.line === item.line);
  // A changed text or an already-flipped box means someone else edited
  // the item; toggling again would undo their change.
  if (task === undefined || task.done !== item.done || task.text !== item.text) return null;
  const start = lineStart(source, item.line);
  if (start === null) return null;
  const end = source.indexOf("\n", start);
  const line = source.slice(start, end === -1 ? source.length : end);
  return start + (line.length - line.replace(/^[ \t]+/, "").length);
}

export async function toggleTask(item: TaskItem): Promise<ToggleResult> {
  const editor = useEditorStore.getState();
  const view = editor.view;
  if (view !== null && editor.open?.source.relPath === item.relPath) {
    const doc = view.state.doc.toString();
    const offset = taskOffset(doc, item);
    const next = offset === null ? null : toggleTaskAt(doc, offset);
    if (offset === null || next === null) return "moved";
    const box = doc.indexOf("[", offset) + 1;
    view.dispatch({ changes: { from: box, to: box + 1, insert: next.charAt(box) } });
    return "toggled";
  }

  const root = useVaultStore.getState().active?.root ?? null;
  const { content, version } = await notesRead(item.relPath);
  if (root === null || useVaultStore.getState().active?.root !== root) return "stale";
  const offset = taskOffset(content, item);
  const next = offset === null ? null : toggleTaskAt(content, offset);
  if (next === null) return "moved";
  try {
    const date = journalDateFor(item.relPath);
    if (date !== null) await journalSave(date, next, version, root);
    else await notesWrite(item.relPath, next, version, root);
  } catch (e) {
    if (isStaleWrite(e)) return "stale";
    throw e;
  }
  return "toggled";
}

export type QuickAddBlocker = "unavailable" | "in-code";

function scratchpadView(today: string) {
  const { open, view } = useEditorStore.getState();
  if (view === null || open === null || open.source.relPath !== journalRelPathFor(today) || open.source.kind !== "journal") return null;
  return view;
}

/** Text that ends the scratchpad before a new task line is appended. */
function separator(doc: { length: number; sliceString(from: number, to?: number): string }): string {
  return doc.length === 0 || doc.sliceString(doc.length - 1) === "\n" ? "" : "\n";
}

/**
 * Why quick add can't append now, or null when it can: the scratchpad is
 * not open yet, or its last line is inside an open code fence (the task
 * would become code and never be listed).
 */
export function quickAddBlocker(today: string = todayLocal()): QuickAddBlocker | null {
  const view = scratchpadView(today);
  if (view === null) return "unavailable";
  const doc = view.state.doc;
  const text = doc.toString();
  const probe = `${text}${separator(doc)}- [ ] x`;
  const lastLine = probe.split("\n").length;
  return parseTasks(probe).some((t) => t.line === lastLine) ? null : "in-code";
}

export type QuickAddResult = "added" | "empty" | QuickAddBlocker;

/** Append `- [ ] <text>` to today's scratchpad, or say why not. */
export function tryAddTask(text: string, today: string = todayLocal()): QuickAddResult {
  const trimmed = text.trim();
  if (trimmed === "") return "empty";
  const blocker = quickAddBlocker(today);
  if (blocker !== null) return blocker;
  const view = scratchpadView(today);
  if (view === null) return "unavailable";
  const doc = view.state.doc;
  view.dispatch({ changes: { from: doc.length, insert: `${separator(doc)}- [ ] ${trimmed}` } });
  return "added";
}

/** Append `- [ ] <text>` to today's scratchpad; false when nothing was added. */
export function addTaskToScratchpad(text: string, today: string = todayLocal()): boolean {
  return tryAddTask(text, today) === "added";
}
