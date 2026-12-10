/**
 * Frontend twin of `services/tasks.rs` `parse_tasks`: the same marker set,
 * fence rules, 300-char text cap and due-date syntax. Home uses it to tell
 * whether a save changed any task line (so prose typing never re-lists the
 * vault) and to re-check a line before toggling it.
 */

export interface ParsedTask {
  line: number;
  text: string;
  done: boolean;
  due: string | null;
}

export const TEXT_MAX_CHARS = 300;

// `[^\n]` rather than `.` so U+2028/U+2029 and a stray `\r` count as text,
// as they do for Rust's `str::lines`.
const TASK_LINE = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[([ xX])\][ \t]+([^\n]*)$/;
const isBlank = (c: string) => c === " " || c === "\t";

/**
 * Only spaces and tabs are trimmed, on both sides of the IPC. A loop, not
 * a `[ \t]+$` regex, which backtracks quadratically on long inner runs.
 */
function trimBlank(s: string): string {
  let start = 0;
  let end = s.length;
  while (start < end && isBlank(s.charAt(start))) start += 1;
  while (end > start && isBlank(s.charAt(end - 1))) end -= 1;
  return s.slice(start, end);
}

/**
 * Deepest indent a closer may have. An opener indented 0–3 is top-level,
 * so its closer is too (an indented "```" inside the block is content); a
 * deeper opener sits in a list item: allow 3 columns past it. Same rule as
 * `closer_limit` in services/tasks.rs.
 */
function closerLimit(openIndent: number): number {
  return openIndent <= 3 ? 3 : openIndent + 3;
}

/** Leading indent in columns (a tab counts as 4), like the Rust side. */
function indentOf(line: string): number {
  let cols = 0;
  for (const c of line) {
    if (c === " ") cols += 1;
    else if (c === "\t") cols += 4;
    else break;
  }
  return cols;
}
// Any indent, so a fence nested in a list item is seen (same as Rust).
const FENCE = /^[ \t]*(`{3,}|~{3,})([^\n]*)$/;
const DUE = /(?:@|📅[ \t]*)(\d{4}-\d{2}-\d{2})(?![\p{L}\p{N}])/gu;

function validDate(s: string): boolean {
  const [y, m, d] = s.split("-").map(Number) as [number, number, number];
  // setUTCFullYear, not Date.UTC: the latter maps years 0-99 to 1900-1999.
  const date = new Date(0);
  date.setUTCFullYear(y, m - 1, d);
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

export function dueOf(text: string): string | null {
  for (const m of text.matchAll(DUE)) {
    const date = m[1];
    if (date !== undefined && validDate(date)) return date;
  }
  return null;
}

/** One line (without its line break) as a task, or null. */
export function parseTaskLine(line: string): Omit<ParsedTask, "line"> | null {
  const m = TASK_LINE.exec(line.endsWith("\r") ? line.slice(0, -1) : line);
  if (m === null) return null;
  const body = trimBlank(m[2] ?? "");
  if (body === "") return null;
  return {
    text: Array.from(body).slice(0, TEXT_MAX_CHARS).join(""),
    done: m[1] !== " ",
    due: dueOf(body),
  };
}

export function parseTasks(source: string): ParsedTask[] {
  const out: ParsedTask[] = [];
  let fence: { ch: string; len: number; indent: number } | null = null;
  const lines = source.split("\n");
  // A trailing newline does not start another line.
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  lines.forEach((raw, idx) => {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    const f = FENCE.exec(line);
    if (fence !== null) {
      const run = f?.[1];
      if (run !== undefined && run[0] === fence.ch && run.length >= fence.len && indentOf(line) <= closerLimit(fence.indent) && trimBlank(f?.[2] ?? "") === "") fence = null;
      return;
    }
    // A backtick fence's info string cannot contain a backtick, so
    // "```npm i```" is inline code, not a fence (CommonMark).
    if (f !== null && f[1] !== undefined && !(f[1][0] === "`" && (f[2] ?? "").includes("`"))) {
      fence = { ch: f[1][0] ?? "`", len: f[1].length, indent: indentOf(line) };
      return;
    }
    const task = parseTaskLine(line);
    if (task !== null) out.push({ line: idx + 1, ...task });
  });
  return out;
}
