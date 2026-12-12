import { describe, expect, it } from "vitest";

import { parseTasks, TEXT_MAX_CHARS } from "../taskParse";

// Same cases as services/tasks.rs `parse_tasks` tests: the two parsers must agree.
describe("parseTasks (frontend twin of services/tasks.rs)", () => {
  it("reads markers, lines and done state", () => {
    const src = "# A\n\n- [ ] dash\n* [x] star\n1. [X] dot\n  23) [ ] nested\n-\t[ ] tab gap\n";
    expect(parseTasks(src).map((t) => [t.line, t.text, t.done])).toEqual([
      [3, "dash", false], [4, "star", true], [5, "dot", true], [6, "nested", false], [7, "tab gap", false],
    ]);
  });

  it("ignores non-task lines", () => {
    const src = "-[ ] no gap\n- [y] bad\n- [] empty\n- [ ]no gap\n1234567890. [ ] long\n- [ ]   \n- [ ] real\n";
    expect(parseTasks(src).map((t) => t.line)).toEqual([7]);
  });

  it("skips fenced code with the same closing rules", () => {
    const src = "````\n```\n- [ ] code\n````\n~~~\n```\n- [ ] code\n~~~\n  ```\n- [ ] code\n  ```\n- [ ] out\n```\n- [ ] unclosed\n";
    expect(parseTasks(src).map((t) => [t.line, t.text])).toEqual([[12, "out"]]);
  });

  it("treats one-line inline code as text, not a fence", () => {
    expect(parseTasks("```npm i```\n- [ ] after\n").map((t) => t.line)).toEqual([2]);
  });

  it("trims only spaces and tabs, like the backend", () => {
    expect(parseTasks("- [ ] a\u00a0\n- [ ] \u2028\n").map((t) => t.text)).toEqual(["a\u00a0", "\u2028"]);
  });

  it("parses due dates like the backend", () => {
    const got = parseTasks("- [ ] a @2026-11-30\n- [ ] b 📅 2026-12-03\n- [ ] c @2026-02-30\n- [ ] d @2026-02-30 @2026-12-01 📅 2026-12-05\n- [ ] e @2026-11-30x\n");
    expect(got.map((t) => t.due)).toEqual(["2026-11-30", "2026-12-03", null, "2026-12-01", null]);
    expect(got[0]?.text).toBe("a @2026-11-30");
  });

  it("trims, tolerates CRLF, keeps non-ASCII and caps by characters", () => {
    expect(parseTasks("x\r\n- [ ]   spaced   \r\n").map((t) => [t.line, t.text])).toEqual([[2, "spaced"]]);
    const long = "가".repeat(TEXT_MAX_CHARS + 5);
    expect(parseTasks(`- [ ] ${long}\n`)[0]?.text).toBe("가".repeat(TEXT_MAX_CHARS));
  });

  it("sees a fence nested in a list item, whatever its indent (Codex R3)", () => {
    const src = "100. Example\n     ```\n     - [ ] sample\n     ```\n- [ ] real\n\t```\n- [ ] tab code\n\t```\n";
    expect(parseTasks(src).map((t) => [t.line, t.text])).toEqual([[5, "real"]]);
  });

  it("accepts due dates in years 0000-0099 like the backend (Codex R8)", () => {
    expect(parseTasks("- [ ] old @0099-01-01\n- [ ] zero @0000-02-29\n- [ ] bad @0099-02-29\n").map((t) => t.due))
      .toEqual(["0099-01-01", "0000-02-29", null]);
  });

  it("does not close a top-level fence with a deeper-indented marker (Codex fix-review R1)", () => {
    const src = "```\n    ```\n- [ ] sample\n```\n- [ ] real\n";
    expect(parseTasks(src).map((t) => [t.line, t.text])).toEqual([[5, "real"]]);
  });

  it("trims long inner whitespace runs in linear time (Codex fix-review R4)", () => {
    const body = `x${" ".repeat(30_000)}y`;
    const started = performance.now();
    const got = parseTasks(`- [ ] ${body}\n`);
    // Linear: a few ms. The old regex took ~1 s here.
    expect(performance.now() - started).toBeLessThan(500);
    expect(got[0]?.text).toBe(body.slice(0, TEXT_MAX_CHARS));
  });

  it("keeps a top-level closer within 3 columns, even when the opener is indented (Codex re-review R1)", () => {
    const src = " ```\n    ```\n- [ ] sample\n```\n- [ ] real\n";
    expect(parseTasks(src).map((t) => [t.line, t.text])).toEqual([[5, "real"]]);
  });
});
