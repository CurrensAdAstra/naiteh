---
reviewer: codex (OpenAI GPT family)
role: code
homogeneous: false
base: e6453e9
date: 2026-12-11
---

## Findings

| ID | Severity | File:line | Finding | Failure scenario | Status |
|---|---|---|---|---|---|
| R1 | blocking | `apps/desktop/src-tauri/src/services/tasks.rs:31`, `apps/desktop/src-tauri/src/services/tasks.rs:70`, `apps/desktop/src/features/home/taskParse.ts:63`, `apps/desktop/src/features/home/taskActions.ts:39` | Both parsers let an arbitrarily indented delimiter close a top-level fence. The toggle guard then accepts task-like code as a real task. | Start a top-level triple-backtick fence, put a line with four spaces followed by three backticks inside it, then add `- [ ] sample` before the actual closing fence. Both parsers list `sample`, and Home can flip its checkbox inside the rendered code block. | fixed (closer indent ≤ opener + 3; deeper_indented_marker_does_not_close_a_top_level_fence + TS twin) |
| R2 | blocking | `apps/desktop/src/features/home/useHomeDashboard.ts:18`, `apps/desktop/src/features/home/useHomeDashboard.ts:119` | The save check can still re-list the vault on every prose-only save for a document omitted from a truncated listing. The signature includes absolute line numbers. | With today's scratchpad omitted from the truncated list, insert a prose line above an existing task and save. Repeat after the refresh. Each insertion moves the unchanged task to a new line number, so each save requests another listing. | fixed (line-free signature for files a truncated listing omits; test "fix-review R2") |
| R3 | major | `apps/desktop/src/features/home/useHomeDashboard.ts:82`, `apps/desktop/src/features/home/useHomeDashboard.ts:119` | The save check records a signature before a refresh succeeds and uses it in preference to the last successful listing. A transient listing failure can suppress retries on subsequent saves. | Toggle a scratchpad task and save, then let the scheduled `tasksList()` fail once. Save a prose edit after the task. The new signature matches the cached save, so the dashboard keeps the listing error and skips a retry. | fixed (failed listing clears saved signatures; test "fix-review R3") |
| R4 | major | `apps/desktop/src/features/home/taskParse.ts:21`, `apps/desktop/src/features/home/taskParse.ts:46`, `apps/desktop/src/features/home/taskActions.ts:39`, `apps/desktop/src/features/home/taskActions.ts:104`, `apps/desktop/src/features/home/TasksCard.tsx:86` | The new full-document checks bring the parser's quadratic whitespace trim into toggle and quick add. A rejected submission also splits and parses the scratchpad again to get the refusal reason. | Put a task whose body is `x`, 30,000 spaces, then `y` in the scratchpad. An isolated Node run of the exact trim expression took about two seconds on that input. Toggling a different task or submitting quick add now encounters that line synchronously. If an open fence follows it, quick add runs the check twice. | fixed (loop trim; one parse per submit via tryAddTask; test "trims long inner whitespace runs in linear time") |
| R5 | minor | `apps/desktop/src/features/home/TasksCard.tsx:86`, `apps/desktop/src/features/home/taskParse.ts:65` | The quick-add notice tells users to close every fence with three backticks, even when the opener requires a different marker or a longer run. | End the scratchpad inside a `~~~~` fence and submit a task. Following the notice and adding three backticks leaves the fence open, so quick add still refuses. | fixed (notice no longer names a marker; R5 test asserts no ``` in it) |

## Not checked

The supplied Vitest result of 82 passes and Cargo result of 32 passes were not rerun. Full `pnpm check`, native UI behavior, end-to-end performance, and changes outside the specified diff were not checked.