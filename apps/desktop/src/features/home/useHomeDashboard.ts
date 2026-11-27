import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { calendarEvents } from "../../lib/api/calendar";
import { tasksList } from "../../lib/api/tasks";
import { formatAppError, type CalendarEvent, type TaskItem, type TaskList } from "../../lib/types";
import { onSaved } from "../../state/autosave";
import { useEditorStore } from "../../state/editorStore";
import { useVaultContentStore } from "../../state/vaultContentStore";
import { addDays } from "../calendar/eventUtils";
import { parseTasks, type ParsedTask } from "./taskParse";

export const AGENDA_DAYS = 7;
/** Quiet period before re-listing after a save or vault change. */
export const TASK_REFRESH_DELAY_MS = 300;

const NO_TASKS: readonly TaskItem[] = [];

function signature(tasks: readonly Pick<ParsedTask, "line" | "text" | "done" | "due">[]): string {
  return JSON.stringify(tasks.map((t) => [t.line, t.text, t.done, t.due]));
}

/** Task signature of the open document's live text ("" when none). */
function liveSignature(content: string): string {
  return content.includes("[") ? signature(parseTasks(content)) : "[]";
}

/**
 * Home's tasks and agenda events. Each loads independently, so a failing
 * calendar never hides tasks.
 *
 * - Tasks of the open document come from the live editor text, so a
 *   toggle or quick add shows at once and never flips back while its
 *   autosave is pending; every other file comes from `tasks_list`.
 * - A save re-lists only when it changed that file's task lines (prose
 *   typing costs no backend call); saves and vault changes are coalesced
 *   (short trailing delay, one request in flight).
 * - Events reload only when the local date changes (feeds are cached by
 *   the backend).
 */
export function useHomeDashboard(today: string) {
  const contentVersion = useVaultContentStore((s) => s.version);
  const [tasks, setTasks] = useState<TaskList | null>(null);
  const [tasksError, setTasksError] = useState<string | null>(null);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [eventsError, setEventsError] = useState<string | null>(null);
  const tasksRef = useRef<TaskList | null>(null);
  const alive = useRef(true);
  const inFlight = useRef(false);
  const again = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Only files tasks_list covers (notes/ and journal/).
  const liveRelPath = useEditorStore((s) => {
    const rel = s.view !== null ? s.open?.source.relPath ?? null : null;
    return rel !== null && (rel.startsWith("notes/") || rel.startsWith("journal/")) ? rel : null;
  });
  const liveSig = useEditorStore((s) => (s.view !== null && s.open !== null ? liveSignature(s.open.content) : ""));

  const refreshTasks = useCallback(async (): Promise<void> => {
    if (inFlight.current) {
      again.current = true;
      return;
    }
    inFlight.current = true;
    try {
      do {
        again.current = false;
        try {
          const list = await tasksList();
          if (!alive.current) return;
          tasksRef.current = list;
          setTasks(list);
          setTasksError(null);
        } catch (e) {
          if (alive.current) setTasksError(formatAppError(e));
        }
      } while (again.current && alive.current);
    } finally {
      inFlight.current = false;
    }
  }, []);

  const scheduleRefresh = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      void refreshTasks();
    }, TASK_REFRESH_DELAY_MS);
  }, [refreshTasks]);

  useEffect(() => {
    alive.current = true;
    void refreshTasks();
    return () => {
      alive.current = false;
      if (timer.current !== null) clearTimeout(timer.current);
    };
  }, [refreshTasks]);

  // Later vault changes (watcher, sync, captures) re-list after a pause.
  const firstVersion = useRef(contentVersion);
  useEffect(() => {
    if (contentVersion !== firstVersion.current) scheduleRefresh();
  }, [contentVersion, scheduleRefresh]);

  useEffect(() => onSaved((source, content) => {
    const listed = (tasksRef.current?.items ?? NO_TASKS).filter((t) => t.relPath === source.relPath);
    if (liveSignature(content) !== signature(listed)) scheduleRefresh();
  }), [scheduleRefresh]);

  useEffect(() => {
    let cancelled = false;
    calendarEvents(today, addDays(today, AGENDA_DAYS)).then(
      (list) => {
        if (cancelled) return;
        setEvents(list);
        setEventsError(null);
      },
      (e: unknown) => {
        if (cancelled) return;
        setEvents([]);
        setEventsError(formatAppError(e));
      },
    );
    return () => { cancelled = true; };
  }, [today]);

  const items = useMemo((): readonly TaskItem[] => {
    const listed = tasks?.items ?? NO_TASKS;
    if (liveRelPath === null || liveSig === "") return listed;
    const live = JSON.parse(liveSig) as [number, string, boolean, string | null][];
    const fromDisk = listed.filter((t) => t.relPath === liveRelPath);
    if (live.length === 0 && fromDisk.length === 0) return listed;
    const title = fromDisk[0]?.title ?? useEditorStore.getState().open?.source.relPath.split("/").pop()?.replace(/\.md$/, "") ?? liveRelPath;
    return [
      ...listed.filter((t) => t.relPath !== liveRelPath),
      ...live.map(([line, text, done, due]) => ({ relPath: liveRelPath, title, line, text, done, due })),
    ];
  }, [tasks, liveRelPath, liveSig]);

  return { tasks, items, tasksError, events, eventsError, refreshTasks };
}
