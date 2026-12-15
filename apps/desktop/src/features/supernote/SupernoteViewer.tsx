import { ChevronLeft, ChevronRight, X, ZoomIn, ZoomOut } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  listenSupernoteImportProgress,
  supernoteClose,
  supernoteImport,
  supernoteOpen,
  supernotePage,
  type SupernoteImportProgress,
} from "../../lib/api/supernote";
import { openDocument, targetForRelPath } from "../../lib/openDocument";
import {
  formatAppError,
  isAppError,
  type SupernoteDoc,
  type SupernoteImportedNote,
} from "../../lib/types";
import { useAuthStore } from "../../state/authStore";
import { useUIStore } from "../../state/uiStore";
import { notifyVaultContentChanged } from "../../state/vaultContentStore";
import { useDialogFocus } from "../settings/useDialogFocus";
import settings from "../settings/SettingsModal.module.css";
import styles from "./SupernoteViewer.module.css";

export const ZOOM_MIN = 50;
export const ZOOM_MAX = 300;
export const ZOOM_STEP = 25;

const clampZoom = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));

/**
 * Read-only viewer for a Ratta Supernote `.note` file (FR-SN-1).
 *
 * Mounting it opens the native file picker (`supernote_open`); nothing
 * is drawn until a file is loaded, and a dismissed picker closes it
 * silently. Pages arrive one at a time as PNG `data:` URLs. 100 % zoom
 * fits the page to the viewer's width. "Import into vault" imports the
 * open file without a second picker (FR-SN-2).
 *
 * The open document lives in the backend; it is released on Close and
 * whenever this component unmounts (app lock, vault switch).
 */
export function SupernoteViewer() {
  const closeViewer = useUIStore((s) => s.closeSupernoteViewer);
  const [doc, setDoc] = useState<SupernoteDoc | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);

  // `started` survives StrictMode's mount → unmount → mount, so the
  // picker opens once; `mounted` tells a late result it has no viewer.
  const started = useRef(false);
  const mounted = useRef(false);
  const docRef = useRef<SupernoteDoc | null>(null);

  const close = useCallback(() => {
    const open = docRef.current;
    docRef.current = null;
    if (open !== null) void supernoteClose(open.docId).catch(() => {});
    closeViewer();
  }, [closeViewer]);

  useEffect(() => {
    mounted.current = true;
    if (!started.current) {
      started.current = true;
      supernoteOpen()
        .then((next) => {
          if (!mounted.current) {
            void supernoteClose(next.docId).catch(() => {});
            closeViewer();
            return;
          }
          docRef.current = next;
          setDoc(next);
        })
        .catch((e: unknown) => {
          if (!mounted.current) return;
          if (isAppError(e) && e.kind === "Cancelled") closeViewer();
          else setOpenError(formatAppError(e));
        });
    }
    return () => {
      mounted.current = false;
      // Unmounted with a document still open (not through Close):
      // release it and forget the request, so nothing reopens later.
      const open = docRef.current;
      if (open !== null) {
        docRef.current = null;
        void supernoteClose(open.docId).catch(() => {});
        closeViewer();
      }
    };
  }, [closeViewer]);

  if (doc === null && openError === null) return null;
  return <ViewerDialog doc={doc} openError={openError} onClose={close} />;
}

/**
 * The dialog itself. Mounted only once there is something to show, so
 * `useDialogFocus` finds its element (focus in, Tab trap, Escape).
 */
function ViewerDialog({
  doc,
  openError,
  onClose: close,
}: {
  doc: SupernoteDoc | null;
  openError: string | null;
  onClose: () => void;
}) {
  const logAction = useAuthStore((s) => s.logAction);
  const [page, setPage] = useState(0);
  const [zoom, setZoom] = useState(100);
  const [image, setImage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(openError);
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<SupernoteImportProgress | null>(null);
  const [imported, setImported] = useState<SupernoteImportedNote | null>(null);

  // Load the current page; a reply for a page the user has left is dropped.
  const ticket = useRef(0);
  useEffect(() => {
    if (doc === null) return;
    const mine = ++ticket.current;
    supernotePage(doc.docId, page)
      .then((url) => {
        if (mine === ticket.current) {
          setImage(url);
          setError(null);
        }
      })
      .catch((e: unknown) => {
        if (mine === ticket.current) setError(formatAppError(e));
      });
  }, [doc, page]);

  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocus(dialogRef, close);

  const pageCount = doc?.pageCount ?? 0;
  const goTo = useCallback(
    (next: number) => setPage(Math.min(Math.max(0, next), Math.max(0, pageCount - 1))),
    [pageCount],
  );

  const runImport = useCallback(async () => {
    if (doc === null) return;
    setImporting(true);
    setError(null);
    setImported(null);
    let unlisten: (() => void) | null = null;
    try {
      unlisten = await listenSupernoteImportProgress(setProgress);
      const report = await supernoteImport(doc.docId);
      const note = report.notes[0];
      if (note !== undefined) {
        setImported(note);
        // The app's own writes are not reported by the vault watcher.
        notifyVaultContentChanged();
      } else setError(report.errors[0] ?? "The file could not be imported.");
      void logAction(
        "supernote_import",
        `imported=${report.importedCount} failed=${report.failedCount}`,
      ).catch(() => {});
    } catch (e) {
      setError(formatAppError(e));
    } finally {
      if (unlisten !== null) unlisten();
      setProgress(null);
      setImporting(false);
    }
  }, [doc, logAction]);

  const openImported = useCallback(async () => {
    if (imported === null) return;
    try {
      const ok = await openDocument(targetForRelPath(imported.relPath));
      if (ok) close();
    } catch (e) {
      setError(formatAppError(e));
    }
  }, [imported, close]);

  return (
    <div
      className={styles.overlay}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div
        ref={dialogRef}
        className={styles.viewer}
        role="dialog"
        aria-modal="true"
        aria-label="Supernote viewer"
        data-testid="supernote-viewer"
        onKeyDown={(e) => {
          if (e.key === "ArrowRight" || e.key === "PageDown") goTo(page + 1);
          else if (e.key === "ArrowLeft" || e.key === "PageUp") goTo(page - 1);
        }}
      >
        <div className={styles.header}>
          <h2 className={styles.title}>{doc?.fileName ?? "Supernote"}</h2>
          {doc !== null && (
            <button
              type="button"
              className={`${settings.button} ${settings.buttonPrimary}`}
              onClick={() => void runImport()}
              disabled={importing}
            >
              {importing ? "Importing…" : "Import into vault"}
            </button>
          )}
          <button
            type="button"
            className={`${settings.button} ${styles.iconButton}`}
            onClick={close}
            aria-label="Close"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        {doc !== null && (
          <div className={styles.toolbar}>
            <button
              type="button"
              className={`${settings.button} ${styles.iconButton}`}
              onClick={() => goTo(page - 1)}
              disabled={page <= 0}
              aria-label="Previous page"
            >
              <ChevronLeft size={16} aria-hidden="true" />
            </button>
            <span className={styles.label} data-testid="supernote-page-label">
              Page {page + 1} of {pageCount}
            </span>
            <button
              type="button"
              className={`${settings.button} ${styles.iconButton}`}
              onClick={() => goTo(page + 1)}
              disabled={page >= pageCount - 1}
              aria-label="Next page"
            >
              <ChevronRight size={16} aria-hidden="true" />
            </button>
            <span className={styles.spacer} />
            <button
              type="button"
              className={`${settings.button} ${styles.iconButton}`}
              onClick={() => setZoom((z) => clampZoom(z - ZOOM_STEP))}
              disabled={zoom <= ZOOM_MIN}
              aria-label="Zoom out"
            >
              <ZoomOut size={16} aria-hidden="true" />
            </button>
            <span
              className={`${styles.label} ${styles.zoomLabel}`}
              data-testid="supernote-zoom-label"
            >
              {zoom}%
            </span>
            <button
              type="button"
              className={`${settings.button} ${styles.iconButton}`}
              onClick={() => setZoom((z) => clampZoom(z + ZOOM_STEP))}
              disabled={zoom >= ZOOM_MAX}
              aria-label="Zoom in"
            >
              <ZoomIn size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={settings.button}
              onClick={() => setZoom(100)}
              disabled={zoom === 100}
              aria-label="Reset zoom"
            >
              Reset
            </button>
          </div>
        )}

        <div className={styles.messages}>
          {error !== null && (
            <p className={settings.error} role="alert">
              {error}
            </p>
          )}
        </div>

        <div
          className={styles.stage}
          onWheel={(e) => {
            // Ctrl+wheel zooms, like the Supernote desktop app.
            if (e.ctrlKey) setZoom((z) => clampZoom(z + (e.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP)));
          }}
        >
          {image !== null && (
            <img
              className={styles.page}
              src={image}
              alt={`Page ${page + 1}`}
              style={{ width: `${zoom}%` }}
              draggable={false}
              data-testid="supernote-page"
            />
          )}
        </div>

        {importing && progress !== null && (
          <p className={styles.status} role="status">
            Importing page {progress.pageDone} of {progress.pageTotal}…
          </p>
        )}
        {imported !== null && (
          <p className={styles.status} role="status" data-testid="supernote-imported">
            Imported to <code>{imported.relPath}</code>
            {imported.warnings.length > 0 &&
              ` (${imported.warnings.length} warning${imported.warnings.length === 1 ? "" : "s"} — see import_warnings in the note)`}{" "}
            <button type="button" className={settings.button} onClick={() => void openImported()}>
              Open note
            </button>
          </p>
        )}
      </div>
    </div>
  );
}
