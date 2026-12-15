import { create } from "zustand";

// architecture.md "ViewMode" (UI Architecture)
export type ViewMode =
  | "home"
  | "journal"
  | "notes"
  | "calendar"
  | "search"
  | "tags"
  | "sync";

// architecture.md "Layout (desktop, v1)" (UI Architecture)
export const LIST_PANEL_MIN = 200;
export const LIST_PANEL_MAX = 480;
export const LIST_PANEL_DEFAULT = 280;

// architecture.md "Calendar panel": the day timeline pane between the
// list panel and the editor (Calendar mode only).
export const DAY_TIMELINE_MIN = 280;
export const DAY_TIMELINE_MAX = 560;
export const DAY_TIMELINE_DEFAULT = 380;

// architecture.md "Journal mode (quick capture + activity summary)"
export const JOURNAL_SPLIT_MIN = 0.1;
export const JOURNAL_SPLIT_MAX = 0.9;
export const JOURNAL_SPLIT_DEFAULT = 0.5;

const clamp = (n: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, n));

/**
 * A one-shot action requested from outside the React tree (e.g. a
 * native menu click) that a panel performs once it's mounted. The
 * requester also switches `viewMode` so the relevant panel is on screen.
 */
export type PendingAction =
  | "evernoteImport"
  | "supernoteImport"
  | "newNote"
  | "newFolder"
  | "showBackup";

/** The chat request in flight (lib/chatMd/chatFlow). One at a time. */
export interface ChatRequest {
  requestId: string;
  /** Editor key of the note being answered; never written elsewhere. */
  docKey: string;
  /** `provider@model` shown in the status bar. */
  model: string;
}

/**
 * How the open document is shown. `view` (the default) renders the
 * Markdown alone; `edit` uses `editorKind`: source + preview side by side,
 * or a full-width block editor. Opening a different document
 * returns to `view` unless the opener asks for `edit` (new notes).
 */
export type EditorMode = "view" | "edit";
export type EditorKind = "markdown" | "blocks";

interface UIState {
  viewMode: ViewMode;
  listPanelWidth: number;
  /** Calendar mode day timeline pane width (px, preferred). */
  dayTimelineWidth: number;
  /** The user hid the day timeline (Calendar mode shows a toggle). */
  dayTimelineHidden: boolean;
  /**
   * Draw the day's notes / web clippings / journal entry as markers on
   * the day timeline (in memory; on by default).
   */
  dayTimelineShowNotes: boolean;
  journalSplitRatio: number;
  commandPaletteOpen: boolean;
  /** The Obsidian-style settings modal overlays the whole shell. */
  settingsOpen: boolean;
  editorMode: EditorMode;
  editorKind: EditorKind;
  pendingAction: PendingAction | null;
  /** The read-only Supernote `.note` viewer overlays the whole shell. */
  supernoteViewerOpen: boolean;
  /**
   * The vault file watcher reported an error (`vault:watch-error`): list
   * panels and the open note no longer follow changes made outside naiteh
   * until the vault is reopened. Holds the backend's message.
   */
  liveUpdatesUnavailable: string | null;
  /**
   * A short, transient status-bar message ("Unsaved edits kept as …"),
   * cleared by the status bar after a few seconds.
   */
  notice: string | null;
  setViewMode: (mode: ViewMode) => void;
  setListPanelWidth: (px: number) => void;
  setDayTimelineWidth: (px: number) => void;
  setDayTimelineHidden: (hidden: boolean) => void;
  setDayTimelineShowNotes: (show: boolean) => void;
  setJournalSplitRatio: (ratio: number) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  toggleCommandPalette: () => void;
  setSettingsOpen: (open: boolean) => void;
  setEditorMode: (mode: EditorMode) => void;
  setEditorKind: (kind: EditorKind) => void;
  toggleEditorMode: () => void;
  /** Open the settings modal and queue the Evernote import flow there. */
  requestEvernoteImport: () => void;
  /** Open the settings modal and queue the Supernote import flow there. */
  requestSupernoteImport: () => void;
  /** Show the Supernote viewer (it opens the file picker); closes Settings. */
  requestSupernoteOpen: () => void;
  closeSupernoteViewer: () => void;
  /** Open the settings modal on its Backup section. */
  requestBackupSettings: () => void;
  /** Navigate to Notes and queue a new-note / new-folder dialog there. */
  requestNewNote: () => void;
  requestNewFolder: () => void;
  clearPendingAction: () => void;
  setLiveUpdatesUnavailable: (message: string | null) => void;
  setNotice: (message: string | null) => void;
  /** Current chat request (status bar "Chat: streaming…" + Stop). */
  chatRequest: ChatRequest | null;
  setChatRequest: (request: ChatRequest | null) => void;
  /** Last chat failure, shown inline above the note it happened on. */
  chatError: { docKey: string; message: string } | null;
  setChatError: (error: { docKey: string; message: string } | null) => void;
  /** The "Chat: Select model" picker overlay. */
  modelPickerOpen: boolean;
  setModelPickerOpen: (open: boolean) => void;
}

export const useUIStore = create<UIState>((set) => ({
  viewMode: "home",
  listPanelWidth: LIST_PANEL_DEFAULT,
  dayTimelineWidth: DAY_TIMELINE_DEFAULT,
  dayTimelineHidden: false,
  dayTimelineShowNotes: true,
  journalSplitRatio: JOURNAL_SPLIT_DEFAULT,
  commandPaletteOpen: false,
  settingsOpen: false,
  editorMode: "view",
  editorKind: "markdown",
  pendingAction: null,
  supernoteViewerOpen: false,
  liveUpdatesUnavailable: null,
  notice: null,
  setViewMode: (mode) => set({ viewMode: mode }),
  setListPanelWidth: (px) =>
    set({ listPanelWidth: clamp(px, LIST_PANEL_MIN, LIST_PANEL_MAX) }),
  setDayTimelineWidth: (px) =>
    set({
      dayTimelineWidth: clamp(px, DAY_TIMELINE_MIN, DAY_TIMELINE_MAX),
    }),
  setDayTimelineHidden: (hidden) => set({ dayTimelineHidden: hidden }),
  setDayTimelineShowNotes: (show) => set({ dayTimelineShowNotes: show }),
  setJournalSplitRatio: (ratio) =>
    set({
      journalSplitRatio: clamp(ratio, JOURNAL_SPLIT_MIN, JOURNAL_SPLIT_MAX),
    }),
  setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),
  toggleCommandPalette: () =>
    set((s) => ({ commandPaletteOpen: !s.commandPaletteOpen })),
  setSettingsOpen: (open) => set({ settingsOpen: open }),
  setEditorMode: (mode) => set({ editorMode: mode }),
  setEditorKind: (kind) => set({ editorKind: kind }),
  toggleEditorMode: () =>
    set((s) => ({ editorMode: s.editorMode === "view" ? "edit" : "view" })),
  requestEvernoteImport: () =>
    set({ settingsOpen: true, pendingAction: "evernoteImport" }),
  requestSupernoteImport: () =>
    set({ settingsOpen: true, pendingAction: "supernoteImport" }),
  requestSupernoteOpen: () =>
    set({ supernoteViewerOpen: true, settingsOpen: false }),
  closeSupernoteViewer: () => set({ supernoteViewerOpen: false }),
  requestBackupSettings: () =>
    set({ settingsOpen: true, pendingAction: "showBackup" }),
  requestNewNote: () =>
    set({ viewMode: "notes", pendingAction: "newNote" }),
  requestNewFolder: () =>
    set({ viewMode: "notes", pendingAction: "newFolder" }),
  clearPendingAction: () => set({ pendingAction: null }),
  setLiveUpdatesUnavailable: (message) =>
    set({ liveUpdatesUnavailable: message }),
  setNotice: (message) => set({ notice: message }),
  chatRequest: null,
  setChatRequest: (request) => set({ chatRequest: request }),
  chatError: null,
  setChatError: (error) => set({ chatError: error }),
  modelPickerOpen: false,
  setModelPickerOpen: (open) => set({ modelPickerOpen: open }),
}));
