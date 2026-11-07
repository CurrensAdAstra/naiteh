import { journalOpen } from "./api/journal";
import { notesRead } from "./api/notes";
import { todayLocal } from "../features/calendar/dateUtils";
import { journalDateFromRelPath, journalRelPathFor } from "./journalPath";
import { isAppError, type NoteDocument } from "./types";
import { useAuthStore } from "../state/authStore";
import { useUIStore } from "../state/uiStore";
import { discardPendingSave, flushPendingSave } from "../state/autosave";
import {
  beginOpen,
  isDirty,
  isLatestOpen,
  useEditorStore,
  type OpenSource,
} from "../state/editorStore";

/** What to open: a free-form note by path, or a journal entry by date. */
export type OpenTarget =
  | { kind: "note"; relPath: string }
  | { kind: "journal"; date: string };

/** Classify a vault-relative path (canonical journal path → journal). */
export function targetForRelPath(relPath: string): OpenTarget {
  const date = journalDateFromRelPath(relPath);
  return date !== null
    ? { kind: "journal", date }
    : { kind: "note", relPath };
}

/**
 * Read a document plus its on-disk version token. A journal entry that
 * doesn't exist yet reads as empty with version `""`.
 */
export async function readTarget(target: OpenTarget): Promise<NoteDocument> {
  if (target.kind === "journal") {
    const result = await journalOpen(target.date);
    return { content: result.content, version: result.version };
  }
  return notesRead(target.relPath);
}

/**
 * The one way to open a document in the editor.
 *
 * 1. Flushes any pending autosave so the document being left is written
 *    to *its own* path (and a re-open of the same path reads fresh text);
 *    edits held by a changed-on-disk conflict are kept as a local copy.
 * 2. Reads the target from disk.
 * 3. Applies the result only if no newer open request started meanwhile,
 *    so out-of-order IPC replies can't open a stale selection.
 *
 * Resolves `true` when the document was opened, `false` when a newer
 * request superseded it or its relevance guard no longer holds. Read
 * failures reject.
 *
 * The editor mode resets to `view` when a different document opens
 * (pass `{ edit: true }` for a just-created document).
 *
 * Audit detail is uniform: `note_open` → relPath, `journal_open` → date
 * (matching `note_save` / `journal_save`).
 */
export interface OpenOptions {
  /**
   * Open straight into the selected Markdown or block editor. Used for
   * documents the user just created; other documents open rendered.
   */
  edit?: boolean;
  /** Ignore an obsolete background open without disturbing other requests. */
  isRelevant?: () => boolean;
}

/**
 * Leaving the open document: flush (held edits go to a `.local-` copy).
 * Switching documents proceeds even if that failed — the text stays
 * queued in autosave with a backoff retry, so nothing is lost by moving
 * on — but the user is told, since the copy isn't on disk yet.
 */
async function flushLeaving(): Promise<void> {
  const { preserved } = await flushPendingSave({ leaving: true });
  if (!preserved) {
    useUIStore
      .getState()
      .setNotice(
        "Unsaved edits couldn't be kept as a copy yet — still retrying.",
      );
  }
}

export async function openDocument(
  target: OpenTarget,
  opts: OpenOptions = {},
): Promise<boolean> {
  // A delayed capture can finish after the user has moved on. Check before
  // taking a ticket or flushing so it cannot cancel their newer selection.
  if (opts.isRelevant?.() === false) return false;
  const ticket = beginOpen();
  await flushLeaving();
  if (!isLatestOpen(ticket) || opts.isRelevant?.() === false) return false;
  const { content, version } = await readTarget(target);
  if (!isLatestOpen(ticket) || opts.isRelevant?.() === false) return false;
  const editor = useEditorStore.getState();
  const previousKey = editor.open?.key ?? null;
  const logAction = useAuthStore.getState().logAction;
  if (target.kind === "journal") {
    editor.openJournal(
      target.date,
      journalRelPathFor(target.date),
      content,
      version,
    );
    void logAction("journal_open", target.date).catch(() => {});
  } else {
    editor.openNote(target.relPath, content, version);
    void logAction("note_open", target.relPath).catch(() => {});
  }
  // A different document starts in the rendered view; re-opening the
  // same one keeps whatever mode the user was in.
  const ui = useUIStore.getState();
  // Opening a capture, chat, or linked document leaves the dashboard;
  // Home's editor is reserved for today's journal scratchpad.
  if (ui.viewMode === "home" && (target.kind === "note" || target.date !== todayLocal())) {
    ui.setViewMode(target.kind === "note" ? "notes" : "calendar");
  }
  if (opts.edit === true) ui.setEditorMode("edit");
  else if (useEditorStore.getState().open?.key !== previousKey) {
    ui.setEditorMode("view");
  }
  return true;
}

/**
 * Close the open document. By default pending edits are flushed first;
 * pass `{ discard: true }` when the file itself is gone (deleted) so a
 * late autosave can't resurrect it.
 */
export async function closeDocument(
  opts: { discard?: boolean } = {},
): Promise<void> {
  const open = useEditorStore.getState().open;
  if (opts.discard === true) {
    if (open !== null) discardPendingSave(open.key);
  } else {
    await flushLeaving();
  }
  useEditorStore.getState().closeNote();
}

/** The open document's source as an {@link OpenTarget} (for re-reads). */
export function sourceAsTarget(source: OpenSource): OpenTarget {
  return source.kind === "journal"
    ? { kind: "journal", date: source.date }
    : { kind: "note", relPath: source.relPath };
}

/**
 * Re-read the open document from disk after something outside the editor
 * changed files (sync pull, conflict resolution) and push the new text
 * into the editor without marking it dirty.
 *
 * Callers should `flushPendingSave()` *before* the external operation so
 * local edits reach disk first. If the user typed again while the
 * operation ran, the document is dirty and left alone — those newer
 * local edits win and autosave writes them.
 *
 * A note that no longer exists on disk is closed.
 */
export async function reloadOpenDocument(): Promise<void> {
  const open = useEditorStore.getState().open;
  if (open === null || isDirty(open)) return;
  // No open ticket here: a reload must never cancel a user-initiated open.
  // The key check below discards the result if the user moved on.
  let doc: NoteDocument;
  try {
    doc = await readTarget(sourceAsTarget(open.source));
  } catch (e) {
    const current = useEditorStore.getState().open;
    if (
      isAppError(e) &&
      e.kind === "NotFound" &&
      current !== null &&
      current.key === open.key &&
      !isDirty(current)
    ) {
      discardPendingSave(open.key);
      useEditorStore.getState().closeNote();
      return;
    }
    throw e;
  }
  const current = useEditorStore.getState().open;
  if (current === null || current.key !== open.key || isDirty(current)) return;
  if (
    current.content === doc.content &&
    current.savedVersion === doc.version
  ) {
    return;
  }
  useEditorStore.getState().reloadOpen(open.key, doc.content, doc.version);
}
