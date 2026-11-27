import { CalendarDays, Circle } from "lucide-react";
import { useId, useMemo } from "react";

import type { CalendarEvent, TaskItem } from "../../lib/types";
import { useCalendarStore } from "../../state/calendarStore";
import { useUIStore } from "../../state/uiStore";
import { formatLocalDate, parseLocalDate } from "../calendar/dateUtils";
import { formatClock, formatTimeRange } from "../calendar/eventUtils";
import { AGENDA_DAYS } from "./useHomeDashboard";
import { buildAgenda, dueLabel } from "./taskGroups";
import styles from "./HomeDashboard.module.css";

interface Props {
  events: CalendarEvent[];
  eventsError: string | null;
  tasks: readonly TaskItem[];
  today: string;
}

function eventTime(ev: CalendarEvent, date: string): string {
  if (ev.allDay) return "All day";
  return localDateOf(ev.start) === date ? formatClock(ev.start) : formatTimeRange(ev, date);
}

function localDateOf(ts: string): string {
  return formatLocalDate(new Date(ts));
}

/** Today and the next six days: calendar events, then tasks due that day. */
export function AgendaCard({ events, eventsError, tasks, today }: Props) {
  const headingId = useId();
  const days = useMemo(() => buildAgenda(events, tasks, today, AGENDA_DAYS), [events, tasks, today]);

  function openDay(date: string) {
    useCalendarStore.getState().setSelectedDate(date);
    useUIStore.getState().setViewMode("calendar");
  }

  return (
    <section className={styles.card} aria-labelledby={headingId} data-testid="home-agenda">
      <header className={styles.cardHeader}>
        <h2 id={headingId}><CalendarDays size={16} aria-hidden="true" /> Agenda</h2>
        <span className={styles.headerHint}>Next 7 days</span>
      </header>
      {eventsError !== null && (
        <p className={styles.errorText} role="status">Calendar unavailable: {eventsError}</p>
      )}
      <div className={styles.cardBody}>
        <ol className={styles.days}>
          {days.map((day) => (
            <li key={day.date} className={styles.day}>
              <div className={`${styles.dayLabel} ${day.date === today ? styles.dayLabelToday : ""}`}>
                <span className={styles.dayNumber}>{parseLocalDate(day.date)?.getDate()}</span>
                <span>{dueLabel(day.date, today)}</span>
              </div>
              <ul className={styles.dayItems}>
                {day.events.length === 0 && day.tasks.length === 0 && (
                  <li className={styles.nothing}>Nothing scheduled</li>
                )}
                {day.events.map((ev) => (
                  <li key={ev.id}>
                    <button
                      type="button"
                      className={styles.event}
                      onClick={() => openDay(day.date)}
                      title={ev.location ?? undefined}
                    >
                      <span className={styles.eventTime}>{eventTime(ev, day.date)}</span>{" "}
                      <span className={styles.eventTitle}>{ev.title}</span>
                    </button>
                  </li>
                ))}
                {day.tasks.map((t) => (
                  <li key={`${t.relPath}:${t.line}`} className={styles.agendaTask}>
                    <Circle size={10} aria-hidden="true" />
                    <span>{t.text}</span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
