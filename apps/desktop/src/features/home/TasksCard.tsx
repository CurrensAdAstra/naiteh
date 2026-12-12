import { CheckSquare, CornerDownLeft, Plus } from "lucide-react";
import { useId, useMemo, useState, type FormEvent } from "react";

import { openDocument } from "../../lib/openDocument";
import { formatAppError, type TaskItem, type TaskList } from "../../lib/types";
import { useEditorStore } from "../../state/editorStore";
import { toggleTask, tryAddTask } from "./taskActions";
import { dueLabel, groupTasks, journalDateFor } from "./taskGroups";
import styles from "./HomeDashboard.module.css";

interface Props {
  /** The listing (null until first loaded); `items` is what to show. */
  tasks: TaskList | null;
  items: readonly TaskItem[];
  error: string | null;
  today: string;
  onRefresh: () => Promise<void>;
}

const GROUP_LIMIT = 50;

function keyOf(item: TaskItem): string {
  return `${item.relPath}:${item.line}`;
}

const NOTICES = {
  moved: "That task moved or changed in its note — the list was refreshed.",
  stale: "That note changed on disk before the task was saved — the list was refreshed, try again.",
} as const;

/** Open vault tasks grouped by due date, with checkboxes and quick add. */
export function TasksCard({ tasks, items, error, today, onRefresh }: Props) {
  const [showCompleted, setShowCompleted] = useState(false);
  const [draft, setDraft] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  // Groups showing every item instead of the first GROUP_LIMIT.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());

  function toggleExpanded(title: string) {
    setExpanded((s) => {
      const next = new Set(s);
      if (!next.delete(title)) next.add(title);
      return next;
    });
  }
  const scratchpadReady = useEditorStore((s) => s.view !== null && s.open?.source.kind === "journal" && s.open.source.date === today);
  const headingId = useId();

  const groups = useMemo(() => groupTasks(items, today), [items, today]);

  async function toggle(item: TaskItem) {
    const key = keyOf(item);
    if (busy.has(key)) return;
    setNotice(null);
    setBusy((s) => new Set(s).add(key));
    // A task in the open document is changed in the editor and shown
    // from its live text at once; only disk writes need a re-list.
    const editor = useEditorStore.getState();
    const live = editor.view !== null && editor.open?.source.relPath === item.relPath;
    try {
      const result = await toggleTask(item);
      if (result === "toggled") {
        if (!live) await onRefresh();
      } else {
        setNotice(NOTICES[result]);
        await onRefresh();
      }
    } catch (e) {
      setNotice(`Couldn’t update the task: ${formatAppError(e)}`);
    } finally {
      setBusy((s) => {
        const next = new Set(s);
        next.delete(key);
        return next;
      });
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (draft.trim() === "") return;
    const result = tryAddTask(draft, today);
    if (result === "added") {
      setDraft("");
      setNotice(null);
    } else if (result === "in-code") {
      setNotice("Today’s scratchpad ends inside an open code block — close the code block first.");
    } else if (result === "unavailable") {
      setNotice("Today’s scratchpad isn’t open yet — try again in a moment.");
    }
  }

  async function open(item: TaskItem) {
    const date = journalDateFor(item.relPath);
    try {
      await openDocument(date !== null ? { kind: "journal", date } : { kind: "note", relPath: item.relPath });
    } catch (e) {
      setNotice(`Couldn’t open the note: ${formatAppError(e)}`);
    }
  }

  const sections: { title: string; items: TaskItem[]; tone?: "overdue" | "today" }[] = [
    { title: "Overdue", items: groups.overdue, tone: "overdue" },
    { title: "Today", items: groups.today, tone: "today" },
    { title: "Upcoming", items: groups.upcoming },
    { title: "No date", items: groups.noDate },
    ...(showCompleted ? [{ title: "Completed", items: groups.done }] : []),
  ];
  const openCount = groups.overdue.length + groups.today.length + groups.upcoming.length + groups.noDate.length;

  return (
    <section className={styles.card} aria-labelledby={headingId} data-testid="home-tasks">
      <header className={styles.cardHeader}>
        <h2 id={headingId}>
          <CheckSquare size={16} aria-hidden="true" /> Tasks
          <span className={styles.count}>{tasks === null ? "—" : openCount.toLocaleString()}</span>
        </h2>
        <label className={styles.toggle}>
          <input type="checkbox" checked={showCompleted} onChange={(e) => setShowCompleted(e.currentTarget.checked)} />
          Show completed
        </label>
      </header>

      <form className={styles.quickAdd} onSubmit={submit}>
        <Plus size={15} aria-hidden="true" />
        <input
          type="text"
          aria-label="Add a task"
          placeholder={scratchpadReady ? "Add a task to today… (@2026-12-01 for a due date)" : "Opening today’s scratchpad…"}
          value={draft}
          disabled={!scratchpadReady}
          onChange={(e) => setDraft(e.currentTarget.value)}
        />
        <CornerDownLeft size={13} className={styles.enterHint} aria-hidden="true" />
      </form>

      {notice !== null && <p className={styles.notice} role="status">{notice}</p>}
      {error !== null && <p className={styles.errorText} role="status">Couldn’t load tasks: {error}</p>}

      <div className={styles.cardBody}>
        {tasks === null ? (
          error === null && <p className={styles.muted}>Loading tasks…</p>
        ) : openCount === 0 && !(showCompleted && groups.done.length > 0) ? (
          <div className={styles.emptyState}>
            <CheckSquare size={24} strokeWidth={1.4} aria-hidden="true" />
            <p>All clear. Write <code>- [ ] something</code> in any note, or add one above.</p>
          </div>
        ) : (
          sections.filter((s) => s.items.length > 0).map((section) => (
            <div key={section.title} className={styles.group}>
              <h3 className={section.tone === "overdue" ? styles.groupOverdue : section.tone === "today" ? styles.groupToday : undefined}>
                {section.title} <span aria-hidden="true">{section.items.length.toLocaleString()}</span>
              </h3>
              <ul className={styles.taskList}>
                {(expanded.has(section.title) ? section.items : section.items.slice(0, GROUP_LIMIT)).map((item, index) => {
                  const key = keyOf(item);
                  // Ids must not contain spaces (aria-labelledby is a list).
                  const textId = `${headingId}-${section.title.replace(/\s+/g, "")}-${index}`;
                  return (
                    <li key={key} className={`${styles.task} ${item.done ? styles.taskDone : ""}`}>
                      <input
                        type="checkbox"
                        className={styles.checkbox}
                        checked={item.done}
                        disabled={busy.has(key)}
                        aria-labelledby={textId}
                        onChange={() => void toggle(item)}
                      />
                      <button type="button" className={styles.taskMain} onClick={() => void open(item)} title={`Open ${item.relPath}`}>
                        <span id={textId} className={styles.taskText}>{item.text}</span>
                        <span className={styles.taskMeta}>
                          {item.due !== null && (
                            <span className={`${styles.due} ${!item.done && item.due < today ? styles.dueLate : item.due === today ? styles.dueToday : ""}`}>
                              {dueLabel(item.due, today)}
                            </span>
                          )}
                          <span className={styles.source}>{item.title}</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              {section.items.length > GROUP_LIMIT && (
                <button type="button" className={styles.moreButton} onClick={() => toggleExpanded(section.title)}>
                  {expanded.has(section.title) ? "Show fewer" : `Show all ${section.items.length.toLocaleString()}`}
                </button>
              )}
            </div>
          ))
        )}
        {tasks?.truncated === true && <p className={styles.muted}>Showing the first {tasks.items.length.toLocaleString()} tasks.</p>}
      </div>
    </section>
  );
}
