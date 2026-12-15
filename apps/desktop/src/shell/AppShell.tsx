import { lazy, Suspense, useRef, type CSSProperties } from "react";

import { DayTimelinePane } from "../features/calendar/DayTimelinePane";
import { ChatModelPickerHost } from "../features/chat/ChatModelPickerHost";
import { CompareModal } from "../features/backup/CompareModal";
import { HomePage } from "../features/home/HomePage";
import { useHomeScratchpad } from "../features/home/useHomeScratchpad";
import { SettingsModal } from "../features/settings/SettingsModal";
import { SupernoteViewer } from "../features/supernote/SupernoteViewer";
import { useBackupStore } from "../state/backupStore";
import { useAuthStore } from "../state/authStore";
import { useUIStore } from "../state/uiStore";
import { ActivityBar } from "./ActivityBar";
import { CommandPalette } from "./CommandPalette";
import { ListPanelResizer } from "./ListPanelResizer";
import { PanelRouter } from "./PanelRouter";
import { StatusBar } from "./StatusBar";
import { useWorkspaceLifecycle } from "./useWorkspaceLifecycle";
import styles from "./AppShell.module.css";

// CodeMirror (and its language registry) is by far the heaviest dependency.
// Loading the editor lazily keeps it out of the startup bundle, so the
// login / first-run screens never download or preload it.
const EditorPanel = lazy(() =>
  import("./EditorPanel").then((m) => ({ default: m.EditorPanel })),
);

function EditorPanelFallback() {
  return (
    <div
      className={styles.editorFallback}
      role="status"
      aria-label="Loading editor"
      data-testid="editor-panel-loading"
    />
  );
}

export function AppShell() {
  const viewMode = useUIStore((s) => s.viewMode);
  const listPanelWidth = useUIStore((s) => s.listPanelWidth);
  const settingsOpen = useUIStore((s) => s.settingsOpen);
  const supernoteViewerOpen = useUIStore((s) => s.supernoteViewerOpen);
  const compareOpen = useBackupStore((s) => s.compareOpen);
  const locking = useAuthStore((s) => s.busy === "lock");
  const accessError = useAuthStore((s) => s.error);
  // Per-vault sync refresh + last-opened restore/persist coordination.
  useWorkspaceLifecycle();

  // Calendar mode reads "month | day timeline | note": the editor cell
  // becomes a row holding the day timeline pane, then the editor. The
  // editor host stays the same element in every mode, so switching
  // modes never remounts the editor.
  const isCalendar = viewMode === "calendar";
  const isHome = viewMode === "home";
  const scratchpad = useHomeScratchpad(isHome);
  const editorCellRef = useRef<HTMLDivElement>(null);

  const shellStyle: CSSProperties = {
    ["--list-panel-width" as string]: `${listPanelWidth}px`,
  };

  return (
    <div className={`${styles.shell} ${isHome ? styles.homeShell : ""}`} style={shellStyle} data-testid="app-shell" aria-busy={locking} {...(locking ? { inert: "" } : {})}>
      {accessError !== null && !settingsOpen && <div className={styles.accessError} role="alert">{accessError}</div>}
      <div className={styles.activity}>
        <ActivityBar />
      </div>
      <div className={styles.workspace}>
        {isHome && <HomePage />}
        <div className={styles.list} data-testid="list-panel" hidden={isHome}>
          {viewMode !== "home" && <PanelRouter mode={viewMode} />}
        </div>
        <div className={styles.resizer} hidden={isHome}>
          <ListPanelResizer />
        </div>
        <div
          ref={editorCellRef}
          className={`${styles.editor} ${isCalendar ? styles.editorSplit : ""} ${isHome ? styles.homeEditor : ""}`}
        >
          {isCalendar && <DayTimelinePane containerRef={editorCellRef} />}
          {isHome && !scratchpad.ready && (
            <section className={styles.scratchpadLoading} aria-label="Scratchpad">
              <h2>Scratchpad</h2>
              {scratchpad.error !== null ? (
                <div role="alert">
                  Couldn’t open today’s scratchpad: {scratchpad.error}
                  <button type="button" onClick={scratchpad.retry}>Retry scratchpad</button>
                </div>
              ) : <p role="status">Opening today’s scratchpad…</p>}
            </section>
          )}
          <div key="editor-host" className={styles.editorHost} hidden={isHome && !scratchpad.ready}>
            <Suspense fallback={<EditorPanelFallback />}>
              <EditorPanel scratchpad={isHome} />
            </Suspense>
          </div>
        </div>
      </div>
      <CommandPalette />
      <ChatModelPickerHost />
      {settingsOpen && <SettingsModal />}
      {compareOpen && <CompareModal />}
      {supernoteViewerOpen && <SupernoteViewer />}
      <div className={styles.status}>
        <StatusBar />
      </div>
    </div>
  );
}
