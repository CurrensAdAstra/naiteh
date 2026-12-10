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
| R1 | blocking | `apps/desktop/src-tauri/src/services/tasks.rs:35`, `apps/desktop/src/features/home/taskParse.ts:90` | The closer’s indentation limit is relative to the opener. A top-level opener indented by one space therefore accepts a four-space marker as a closer, even though the Markdown viewer keeps it inside the code block. | Open a fence with one leading space, then put a four-space backtick marker and `- [ ] sample` before the actual closing fence. Home lists `sample`, and its toggle guard allows changing the checkbox inside the code block. A real task immediately after the closing fence is hidden. | fixed (closer_limit: 3 for an opener indented 0–3, else opener + 3; Rust + TS tests) |
| R6 | major | `apps/desktop/src/features/home/useHomeDashboard.ts:89`, `apps/desktop/src/features/home/useHomeDashboard.ts:135` | A successful refresh updates the listing but leaves cached save signatures in place. The next save can match an older signature and suppress a refresh even though the current listing differs. | Save an unchecked task so its signature is cached. Check it externally and let the watcher refresh Home. Reopen the note and uncheck the task in the editor. The save matches the cached unchecked signature and skips the refresh. After switching documents, Home shows the stale checked state. | fixed (a successful listing drops saved signatures for every file it covers; test "Codex re-review R6") |

## Not checked

I did not rerun `pnpm check`. The supplied result was 915 frontend and 576 Rust tests passed. I did not exercise the native UI or watcher end to end.