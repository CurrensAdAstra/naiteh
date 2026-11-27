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
/** Only spaces and tabs are trimmed, on both sides of the IPC. */
const trimBlank = (s: string) => s.replace(/^[ \t]+|[ \t]+$/g, "");
const FENCE = /^ {0,3}(`{3,}|~{3,})([^\n]*)$/;
const DUE = /(?:@|📅[ \t]*)(\d{4}-\d{2}-\d{2})(?![\p{L}\p{N}])/gu;

function validDate(s: string): boolean {
  const [y, m, d] = s.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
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
  let fence: { ch: string; len: number } | null = null;
  const lines = source.split("\n");
  // A trailing newline does not start another line.
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  lines.forEach((raw, idx) => {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    const f = FENCE.exec(line);
    if (fence !== null) {
      const run = f?.[1];
      if (run !== undefined && run[0] === fence.ch && run.length >= fence.len && trimBlank(f?.[2] ?? "") === "") fence = null;
      return;
    }
    // A backtick fence's info string cannot contain a backtick, so
    // "```npm i```" is inline code, not a fence (CommonMark).
    if (f !== null && f[1] !== undefined && !(f[1][0] === "`" && (f[2] ?? "").includes("`"))) {
      fence = { ch: f[1][0] ?? "`", len: f[1].length };
      return;
    }
    const task = parseTaskLine(line);
    if (task !== null) out.push({ line: idx + 1, ...task });
  });
  return out;
}
