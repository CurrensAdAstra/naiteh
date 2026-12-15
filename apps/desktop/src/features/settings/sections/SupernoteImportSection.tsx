import { useCallback, useEffect, useRef, useState } from "react";

import {
  listenSupernoteImportProgress,
  supernoteImport,
  type SupernoteImportProgress,
} from "../../../lib/api/supernote";
import {
  formatAppError,
  isAppError,
  type SupernoteImportReport,
} from "../../../lib/types";
import { useAuthStore } from "../../../state/authStore";
import { useUIStore } from "../../../state/uiStore";
import { notifyVaultContentChanged } from "../../../state/vaultContentStore";
import { useVaultStore } from "../../../state/vaultStore";
import { SettingItem } from "../SettingItem";
import styles from "../SettingsModal.module.css";

const plural = (n: number) => (n === 1 ? "" : "s");

/** Settings ▸ Import: Supernote `.note` files (viewer and import). */
export function SupernoteImportSection() {
  const activeVault = useVaultStore((s) => s.active);
  const logAction = useAuthStore((s) => s.logAction);
  const requestSupernoteOpen = useUIStore((s) => s.requestSupernoteOpen);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<SupernoteImportReport | null>(null);
  const [progress, setProgress] = useState<SupernoteImportProgress | null>(null);

  // One import at a time: a second menu click (or StrictMode's repeated
  // effect) while one runs is ignored.
  const running = useRef(false);
  const runImport = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    setProgress(null);
    let unlisten: (() => void) | null = null;
    try {
      unlisten = await listenSupernoteImportProgress(setProgress);
      const next = await supernoteImport(null);
      setReport(next);
      // The app's own writes are not reported by the vault watcher.
      if (next.importedCount > 0) notifyVaultContentChanged();
      void logAction(
        "supernote_import",
        `imported=${next.importedCount} failed=${next.failedCount}`,
      ).catch(() => {});
    } catch (e) {
      if (isAppError(e) && e.kind === "Cancelled") return;
      setError(formatAppError(e));
    } finally {
      if (unlisten !== null) unlisten();
      setProgress(null);
      setBusy(false);
      running.current = false;
    }
  }, [logAction]);

  // File ▸ Import from Supernote… routes here via uiStore.
  const pendingAction = useUIStore((s) => s.pendingAction);
  const clearPendingAction = useUIStore((s) => s.clearPendingAction);
  useEffect(() => {
    if (pendingAction === "supernoteImport") {
      clearPendingAction();
      void runImport();
    }
  }, [pendingAction, clearPendingAction, runImport]);

  const withWarnings =
    report?.notes.filter((n) => n.warnings.length > 0).length ?? 0;

  return (
    <div data-testid="settings-supernote-import">
      <h2 className={styles.sectionHeading}>Import from Supernote</h2>
      {error !== null && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <SettingItem
        name="Choose .note files"
        description={
          <>
            Each handwritten notebook becomes a note under{" "}
            <code>notes/supernote/&lt;name&gt;/</code> with one image per
            page. The original files stay untouched.
          </>
        }
      >
        <button
          type="button"
          className={`${styles.button} ${styles.buttonPrimary}`}
          onClick={() => void runImport()}
          disabled={busy || activeVault === null}
          data-testid="supernote-import-button"
        >
          {busy ? "Importing…" : "Choose .note files…"}
        </button>
      </SettingItem>
      <SettingItem
        name="Look at a .note file"
        description="Page through a notebook without importing it."
      >
        <button
          type="button"
          className={styles.button}
          onClick={requestSupernoteOpen}
          disabled={busy}
          data-testid="supernote-open-button"
        >
          Open viewer…
        </button>
      </SettingItem>
      {busy && progress !== null && (
        <p
          className={styles.progressReport}
          role="status"
          data-testid="supernote-import-progress"
        >
          Importing {progress.fileName} — page {progress.pageDone}/
          {progress.pageTotal}
          {progress.totalFiles > 1 &&
            ` · file ${progress.fileIndex + 1}/${progress.totalFiles}`}
        </p>
      )}
      {report !== null && (
        <div className={styles.progressReport} data-testid="supernote-import-summary">
          <div>
            Imported {report.importedCount} notebook{plural(report.importedCount)}
            {report.failedCount > 0 && `, ${report.failedCount} failed`}.
          </div>
          {report.errors.length > 0 && (
            <ul>
              {report.errors.map((err, i) => (
                <li key={i}>{err}</li>
              ))}
            </ul>
          )}
          {withWarnings > 0 && (
            <div>
              {withWarnings} notebook{withWarnings === 1 ? " has" : "s have"} import
              warnings — see <code>import_warnings:</code> in the note&rsquo;s
              YAML front matter.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
