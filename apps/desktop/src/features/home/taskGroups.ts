import { journalDateFromRelPath } from "../../lib/journalPath";
import { parseLocalDate } from "../calendar/dateUtils";
import type { CalendarEvent, TaskItem } from "../../lib/types";
import { addDays, eventsForDay } from "../calendar/eventUtils";

/**
 * Pure helpers for Home's task panel and agenda. Dates are local
 * `YYYY-MM-DD` strings, so plain string comparison orders them.
 */

export interface TaskGroups {
  overdue: TaskItem[];
  today: TaskItem[];
  upcoming: TaskItem[];
  noDate: TaskItem[];
  done: TaskItem[];
}

export interface AgendaDay {
  date: string;
  events: CalendarEvent[];
  tasks: TaskItem[];
}

function byDueThenPlace(a: TaskItem, b: TaskItem): number {
  // Undated items sort after dated ones.
  if (a.due !== b.due) {
    if (a.due === null) return 1;
    if (b.due === null) return -1;
    return a.due < b.due ? -1 : 1;
  }
  if (a.relPath !== b.relPath) return a.relPath < b.relPath ? -1 : 1;
  return a.line - b.line;
}

export function groupTasks(items: readonly TaskItem[], today: string): TaskGroups {
  const groups: TaskGroups = { overdue: [], today: [], upcoming: [], noDate: [], done: [] };
  for (const item of items) {
    if (item.done) groups.done.push(item);
    else if (item.due === null) groups.noDate.push(item);
    else if (item.due < today) groups.overdue.push(item);
    else if (item.due === today) groups.today.push(item);
    else groups.upcoming.push(item);
  }
  for (const list of Object.values(groups)) list.sort(byDueThenPlace);
  return groups;
}

/** Today plus the next `days - 1` days; later days only when non-empty. */
export function buildAgenda(
  events: readonly CalendarEvent[],
  tasks: readonly TaskItem[],
  today: string,
  days = 7,
): AgendaDay[] {
  const live = events.filter((ev) => !ev.cancelled);
  const out: AgendaDay[] = [];
  for (let i = 0; i < days; i += 1) {
    const date = addDays(today, i);
    const { allDay, timed } = eventsForDay(live, date);
    const due = tasks.filter((t) => !t.done && t.due === date).sort(byDueThenPlace);
    const dayEvents = [...allDay, ...timed];
    if (i === 0 || dayEvents.length > 0 || due.length > 0) {
      out.push({ date, events: dayEvents, tasks: due });
    }
  }
  return out;
}

export function journalDateFor(relPath: string): string | null {
  return journalDateFromRelPath(relPath);
}

/** "Today", "Tomorrow", else "Mon, Nov 30" — short local labels. */
export function dueLabel(date: string, today: string): string {
  if (date === today) return "Today";
  if (date === addDays(today, 1)) return "Tomorrow";
  if (date === addDays(today, -1)) return "Yesterday";
  const d = parseLocalDate(date);
  if (d === null) return date;
  return d.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(d.getFullYear() !== parseLocalDate(today)?.getFullYear() ? { year: "numeric" } : {}),
  });
}
