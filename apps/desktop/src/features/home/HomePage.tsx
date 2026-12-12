import {
  ArrowRight,
  FileText,
  HardDrive,
  Inbox,
  NotebookPen,
  Plus,
  RefreshCw,
  Search,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { quickCreate } from "../../lib/api/journal";
import { notesList } from "../../lib/api/notes";
import { openDocument } from "../../lib/openDocument";
import { formatAppError, type NoteMeta } from "../../lib/types";
import { useAuthStore } from "../../state/authStore";
import { onSaved } from "../../state/autosave";
import { useSyncStore } from "../../state/syncStore";
import { useUIStore } from "../../state/uiStore";
import { notifyVaultContentChanged, useVaultContentStore } from "../../state/vaultContentStore";
import { useVaultStore } from "../../state/vaultStore";
import { todayLocal } from "../calendar/dateUtils";
import { formatLongDate } from "../calendar/eventUtils";
import { formatRelative } from "../journal/formatRelative";
import { AgendaCard } from "./AgendaCard";
import { TasksCard } from "./TasksCard";
import { useHomeDashboard } from "./useHomeDashboard";
import styles from "./HomePage.module.css";

interface Inventory {
  notes: NoteMeta[];
  journals: NoteMeta[];
}

const PAGE_SIZE = 50;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes.toLocaleString()} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toLocaleString(undefined, { maximumFractionDigits: 1 })} ${units[unit]}`;
}

function greeting(hour: number): string {
  if (hour < 5) return "Working late";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

/**
 * Local date that follows midnight and wake-from-sleep (window focus),
 * on the same schedule as the scratchpad (`useHomeScratchpad`), so the
 * task groups and quick add switch days together with the editor.
 */
function useToday(): string {
  const [today, setToday] = useState(todayLocal);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function check() {
      setToday(todayLocal());
      clearTimeout(timer);
      const midnight = new Date();
      midnight.setHours(24, 0, 0, 0);
      timer = setTimeout(check, midnight.getTime() - Date.now() + 100);
    }
    check();
    window.addEventListener("focus", check);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", check);
    };
  }, []);
  return today;
}

/** Home occupies the overview and list grid areas; the editor stays mounted. */
export function HomePage() {
  const today = useToday();
  const dashboard = useHomeDashboard(today);
  const vault = useVaultStore((s) => s.active);
  const contentVersion = useVaultContentStore((s) => s.version);
  const [inventory, setInventory] = useState<Inventory | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const request = useRef(0);
  const creatingRef = useRef(false);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const refresh = useCallback(async () => {
    const ticket = ++request.current;
    setLoading(true);
    try {
      // Both are index-backed reads. Sizes describe Markdown documents,
      // not attachments, sync history, or the disk's remaining capacity.
      const [notes, journals] = await Promise.all([notesList(), notesList("journal")]);
      if (ticket !== request.current) return;
      setInventory({ notes, journals });
      setError(null);
    } catch (e) {
      if (ticket === request.current) setError(formatAppError(e));
    } finally {
      if (ticket === request.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    // Own writes are intentionally filtered out by the vault watcher.
    // Successful autosaves still need to update the home-page totals.
    const unsubscribe = onSaved(() => void refresh());
    return () => {
      request.current += 1;
      unsubscribe();
    };
  }, [refresh, contentVersion]);

  const captures = useMemo(() => (inventory?.notes ?? [])
    .filter((note) => note.relPath.startsWith("notes/_inbox/"))
    .sort((a, b) => b.mtime - a.mtime || a.relPath.localeCompare(b.relPath)), [inventory]);
  const filtered = useMemo(() => {
    const term = query.trim().toLocaleLowerCase();
    return captures.filter((note) => `${note.title} ${note.tags.join(" ")} ${note.relPath}`.toLocaleLowerCase().includes(term));
  }, [captures, query]);
  const bytes = inventory === null ? null : [...inventory.notes, ...inventory.journals]
    .reduce((total, note) => total + note.size, 0);

  async function openCapture(note: NoteMeta, edit = false) {
    setActionError(null);
    try {
      await openDocument(
        { kind: "note", relPath: note.relPath },
        {
          edit,
          isRelevant: () => mounted.current && useUIStore.getState().viewMode === "home" && useVaultStore.getState().active?.root === vault?.root,
        },
      );
    } catch (e) {
      setActionError(formatAppError(e));
    }
  }

  async function createCapture() {
    if (creatingRef.current) return;
    creatingRef.current = true;
    setCreating(true);
    setActionError(null);
    const root = vault?.root;
    try {
      const note = await quickCreate();
      if (useVaultStore.getState().active?.root !== root) return;
      void useAuthStore.getState().logAction("quick_note_create", note.relPath).catch(() => {});
      notifyVaultContentChanged();
      await openCapture(note, true);
    } catch (e) {
      setActionError(formatAppError(e));
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  }

  return (
    <>
      <header className={styles.overview} data-testid="home-page">
        <div className={styles.heading}>
          <div>
            <p className={styles.eyebrow}>{formatLongDate(today)}</p>
            <h1>Home</h1>
            <p className={styles.intro}>{greeting(new Date().getHours())} — here’s your day.</p>
          </div>
          <button type="button" className={styles.secondaryButton} onClick={() => useUIStore.getState().setViewMode("notes")}>
            Browse notes <ArrowRight size={15} aria-hidden="true" />
          </button>
        </div>
        <div className={styles.storageHeading}>
          <div className={styles.vault}>
            <HardDrive size={16} aria-hidden="true" />
            <strong>{vault?.name ?? "Note storage"}</strong>
            <span className={styles.vaultPath} title={vault?.root}>{vault?.root}</span>
          </div>
          <button
            type="button"
            className={styles.refreshButton}
            aria-label="Refresh storage status"
            title="Refresh storage status"
            disabled={loading}
            onClick={() => { void refresh(); void useSyncStore.getState().refresh(); }}
          >
            <RefreshCw size={14} className={loading ? styles.spinning : undefined} aria-hidden="true" />
          </button>
        </div>
        <dl className={styles.stats} aria-label="Note storage status" aria-busy={loading}>
          <div className={styles.stat}>
            <dt><FileText size={16} aria-hidden="true" /> Notes</dt>
            <dd>{inventory?.notes.length.toLocaleString() ?? "—"}</dd>
            <dd className={styles.statDetail}>{inventory === null ? "In your notes folder" : `Including ${captures.length.toLocaleString()} captures`}</dd>
          </div>
          <div className={styles.stat}>
            <dt><NotebookPen size={16} aria-hidden="true" /> Journal entries</dt>
            <dd>{inventory?.journals.length.toLocaleString() ?? "—"}</dd>
            <dd className={styles.statDetail}>Your daily writing</dd>
          </div>
          <div className={styles.stat}>
            <dt><HardDrive size={16} aria-hidden="true" /> Markdown storage</dt>
            <dd>{bytes === null ? "—" : formatBytes(bytes)}</dd>
            <dd className={styles.statDetail}>Notes + journals; excludes attachments</dd>
          </div>
          <SyncCard />
        </dl>
        {error !== null && (
          <div className={styles.error} role="alert">
            {inventory === null ? "Couldn’t load storage" : "Couldn’t refresh storage"}: {error}
            <button type="button" onClick={() => void refresh()} disabled={loading}>Retry</button>
          </div>
        )}
      </header>

      <div className={styles.column}>
        <div className={styles.planner}>
          <AgendaCard
            events={dashboard.events}
            eventsError={dashboard.eventsError}
            tasks={dashboard.items}
            today={today}
          />
          <TasksCard tasks={dashboard.tasks} items={dashboard.items} error={dashboard.tasksError} today={today} onRefresh={dashboard.refreshTasks} />
        </div>
        <section className={styles.captures} aria-labelledby="home-captures-title" data-testid="home-captures">
          <header className={styles.captureHeader}>
            <div>
              <h2 id="home-captures-title">Capture list <span className={styles.count}>{inventory === null ? "—" : captures.length.toLocaleString()}</span></h2>
              <p>Quick thoughts, ready when you are.</p>
            </div>
            <button type="button" className={styles.primaryButton} disabled={creating} onClick={() => void createCapture()}>
              <Plus size={15} aria-hidden="true" /> {creating ? "Creating…" : "New capture"}
            </button>
          </header>
          {actionError !== null && <p className={styles.error} role="alert">{actionError}</p>}
          {captures.length > 0 && (
            <label className={styles.filter}>
              <Search size={15} aria-hidden="true" />
              <input
                type="search"
                aria-label="Filter captures"
                placeholder="Find a capture…"
                value={query}
                onChange={(e) => { setQuery(e.currentTarget.value); setLimit(PAGE_SIZE); }}
              />
            </label>
          )}
          <div className={styles.captureBody}>
            {inventory === null ? (
              <p className={styles.emptyText} role="status">{loading ? "Loading captures…" : "Capture list is unavailable. Retry loading storage above."}</p>
            ) : captures.length === 0 ? (
              <div className={styles.empty}>
                <Inbox size={28} strokeWidth={1.4} aria-hidden="true" />
                <h3>A place for your next idea</h3>
                <p>Create a capture for a quick thought, a link, or something to come back to.</p>
              </div>
            ) : filtered.length === 0 ? (
              <p className={styles.emptyText} role="status">No captures match “{query}”.</p>
            ) : (
              <>
                <ul className={styles.captureList}>
                  {filtered.slice(0, limit).map((note) => (
                    <li key={note.relPath}>
                      <button type="button" className={styles.capture} onClick={() => void openCapture(note)} title={note.relPath}>
                        <FileText size={17} className={styles.captureIcon} aria-hidden="true" />
                        <span className={styles.captureText}>
                          <strong>{note.title}</strong>
                          <span>{formatRelative(note.mtime)}{note.tags.length > 0 && ` · ${note.tags.slice(0, 2).map((tag) => `#${tag}`).join(" ")}`}</span>
                        </span>
                        <ArrowRight size={14} className={styles.captureArrow} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
                {filtered.length > limit && (
                  <button type="button" className={styles.showMore} onClick={() => setLimit((n) => n + PAGE_SIZE)}>
                    Show more captures ({(filtered.length - limit).toLocaleString()} remaining)
                  </button>
                )}
              </>
            )}
          </div>
          <footer className={styles.captureFooter}><Inbox size={13} aria-hidden="true" /> Stored in notes/_inbox/</footer>
        </section>
      </div>
    </>
  );
}

function SyncCard() {
  const status = useSyncStore((s) => s.status);
  const notInitialized = useSyncStore((s) => s.notInitialized);
  const loaded = useSyncStore((s) => s.loaded);
  const label = notInitialized ? "Not configured"
    : status === null ? (loaded ? "Unavailable" : "Checking…")
    : status.mergePending ? "Resolve conflicts"
    : status.remoteUrl === null ? "Local only"
    : status.dirty || status.ahead > 0 || status.behind > 0 ? "Changes pending"
    : status.lastSync === null ? "Not synced yet" : "Up to date";
  const detail = status?.lastSync != null ? `Last synced ${formatRelative(status.lastSync)}` : "Manage sync and backup";

  return (
    <div className={styles.stat}>
      <dt><RefreshCw size={16} aria-hidden="true" /> Sync</dt>
      <dd className={styles.syncValue}>
        <button type="button" onClick={() => useUIStore.getState().setViewMode("sync")} aria-label={`Sync: ${label} — open Sync panel`}>
          {label} <ArrowRight size={14} aria-hidden="true" />
        </button>
      </dd>
      <dd className={styles.statDetail}>{detail}</dd>
    </div>
  );
}
