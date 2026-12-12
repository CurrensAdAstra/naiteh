import { describe, expect, it } from "vitest";

import type { CalendarEvent, TaskItem } from "../../../lib/types";
import { buildAgenda, groupTasks, journalDateFor } from "../taskGroups";

const TODAY = "2026-11-27";

function task(partial: Partial<TaskItem> & Pick<TaskItem, "text">): TaskItem {
  return { relPath: "notes/a.md", title: "A", line: 1, done: false, due: null, ...partial };
}

function event(partial: Partial<CalendarEvent> & Pick<CalendarEvent, "id" | "title" | "start" | "end">): CalendarEvent {
  return {
    calendarId: "cal",
    allDay: false,
    cancelled: false,
    location: null,
    description: null,
    noteRelPath: null,
    ...partial,
  };
}

/** RFC3339 instant for a local wall-clock time (tests run in any zone). */
function localTs(date: string, hh: number, mm: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d, hh, mm).toISOString();
}

const texts = (items: readonly TaskItem[]) => items.map((t) => t.text);

describe("groupTasks", () => {
  it("puts open tasks under Overdue, Today, Upcoming and No date by local date", () => {
    const groups = groupTasks(
      [
        task({ text: "late", due: "2026-11-26", line: 1 }),
        task({ text: "now", due: "2026-11-27", line: 2 }),
        task({ text: "soon", due: "2026-12-01", line: 3 }),
        task({ text: "whenever", due: null, line: 4 }),
      ],
      TODAY,
    );
    expect(texts(groups.overdue)).toEqual(["late"]);
    expect(texts(groups.today)).toEqual(["now"]);
    expect(texts(groups.upcoming)).toEqual(["soon"]);
    expect(texts(groups.noDate)).toEqual(["whenever"]);
    expect(groups.done).toEqual([]);
  });

  it("keeps done tasks out of the open groups, whatever their due date", () => {
    const groups = groupTasks(
      [
        task({ text: "done late", due: "2026-11-01", done: true }),
        task({ text: "done today", due: TODAY, done: true, line: 2 }),
        task({ text: "done undated", done: true, line: 3 }),
      ],
      TODAY,
    );
    expect(groups.overdue).toEqual([]);
    expect(groups.today).toEqual([]);
    expect(groups.upcoming).toEqual([]);
    expect(groups.noDate).toEqual([]);
    expect(texts(groups.done)).toEqual(["done late", "done today", "done undated"]);
  });

  it("sorts each group by due date, then document path, then line", () => {
    const groups = groupTasks(
      [
        task({ text: "b1 12-02", relPath: "notes/b.md", line: 1, due: "2026-12-02" }),
        task({ text: "a5 12-01", relPath: "notes/a.md", line: 5, due: "2026-12-01" }),
        task({ text: "a9 12-02", relPath: "notes/a.md", line: 9, due: "2026-12-02" }),
        task({ text: "a2 12-01", relPath: "notes/a.md", line: 2, due: "2026-12-01" }),
        task({ text: "nd b3", relPath: "notes/b.md", line: 3 }),
        task({ text: "nd a10", relPath: "notes/a.md", line: 10 }),
        task({ text: "nd a2", relPath: "notes/a.md", line: 2 }),
        task({ text: "od 11-20", relPath: "notes/z.md", line: 1, due: "2026-11-20" }),
        task({ text: "od 11-25", relPath: "journal/2026/11/2026-11-25.md", line: 4, due: "2026-11-25" }),
      ],
      TODAY,
    );
    expect(texts(groups.upcoming)).toEqual(["a2 12-01", "a5 12-01", "a9 12-02", "b1 12-02"]);
    expect(texts(groups.noDate)).toEqual(["nd a2", "nd a10", "nd b3"]);
    expect(texts(groups.overdue)).toEqual(["od 11-20", "od 11-25"]);
  });

  it("compares dates across month and year boundaries", () => {
    const groups = groupTasks(
      [
        task({ text: "last year", due: "2025-12-31" }),
        task({ text: "next year", due: "2027-01-01", line: 2 }),
      ],
      "2026-01-01",
    );
    expect(texts(groups.overdue)).toEqual(["last year"]);
    expect(texts(groups.upcoming)).toEqual(["next year"]);
  });
});

describe("buildAgenda", () => {
  it("lists today's all-day events, then timed events by start, then open tasks due today", () => {
    const events = [
      event({ id: "lunch", title: "Lunch", start: localTs(TODAY, 12, 0), end: localTs(TODAY, 13, 0) }),
      event({ id: "standup", title: "Standup", start: localTs(TODAY, 9, 30), end: localTs(TODAY, 9, 45) }),
      event({ id: "holiday", title: "Holiday", start: TODAY, end: "2026-11-28", allDay: true }),
      event({ id: "gone", title: "Cancelled sync", start: localTs(TODAY, 10, 0), end: localTs(TODAY, 11, 0), cancelled: true }),
    ];
    const tasks = [
      task({ text: "ship release", due: TODAY }),
      task({ text: "already shipped", due: TODAY, done: true, line: 2 }),
      task({ text: "undated", line: 3 }),
    ];
    const days = buildAgenda(events, tasks, TODAY);
    expect(days[0]?.date).toBe(TODAY);
    expect(days[0]?.events.map((e) => e.id)).toEqual(["holiday", "standup", "lunch"]);
    expect(texts(days[0]?.tasks ?? [])).toEqual(["ship release"]);
  });

  it("always includes today, omits empty later days, and stops after seven days", () => {
    const tasks = [
      task({ text: "in three days", due: "2026-11-30" }),
      task({ text: "last agenda day", due: "2026-12-03", line: 2 }),
      task({ text: "too far", due: "2026-12-04", line: 3 }),
      task({ text: "overdue", due: "2026-11-26", line: 4 }),
    ];
    const days = buildAgenda([], tasks, TODAY);
    expect(days.map((d) => d.date)).toEqual([TODAY, "2026-11-30", "2026-12-03"]);
    expect(days[0]).toEqual({ date: TODAY, events: [], tasks: [] });
    expect(texts(days[1]?.tasks ?? [])).toEqual(["in three days"]);
  });

  it("shows a multi-day all-day event on each day it covers inside the window", () => {
    const events = [event({ id: "trip", title: "Trip", start: "2026-11-28", end: "2026-11-30", allDay: true })];
    const days = buildAgenda(events, [], TODAY);
    expect(days.map((d) => d.date)).toEqual([TODAY, "2026-11-28", "2026-11-29"]);
    expect(days[1]?.events.map((e) => e.id)).toEqual(["trip"]);
  });

  it("honours a custom day count", () => {
    const tasks = [task({ text: "tomorrow", due: "2026-11-28" }), task({ text: "day after", due: "2026-11-29", line: 2 })];
    expect(buildAgenda([], tasks, TODAY, 2).map((d) => d.date)).toEqual([TODAY, "2026-11-28"]);
  });
});

describe("journalDateFor", () => {
  it("maps a canonical journal path to its date", () => {
    expect(journalDateFor("journal/2026/11/2026-11-27.md")).toBe("2026-11-27");
  });

  it("returns null for notes and non-canonical journal paths", () => {
    expect(journalDateFor("notes/a.md")).toBeNull();
    expect(journalDateFor("journal/2026/10/2026-11-27.md")).toBeNull();
    expect(journalDateFor("journal/misc.md")).toBeNull();
  });
});
