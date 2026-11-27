# Tasks: home-dashboard

```
Roles: Lead Architect=Claude Code (main session) · Developer=Claude Code (main session)
       Test Engineer=test-engineer subagent (separate context)
       Code Reviewer=Codex CLI if installed, else code-reviewer subagent (homogeneous: true)
       Security=security-reviewer subagent (new IPC command)
       Performance=performance-engineer subagent (vault-wide text scan on Home refresh)
```

## 1. Failing tests (red)

- [x] 1.1 Rust `services/tasks.rs` parser: open/done items with lines, all marker kinds, fenced code ignored, `@`/`📅` due parsing, invalid date ignored, text cap
- [x] 1.2 Rust `tasks_list` over a temp vault: notes + journal listed in path/line order, cap 5000 → truncated
- [x] 1.3 Vitest `taskGroups`: Overdue/Today/Upcoming/No date grouping and sort; agenda merge order (all-day, timed, tasks)
- [x] 1.4 Vitest `taskActions`: open doc → view dispatch only; other note → read-verify-write with version; journal file → `journal_save`; line mismatch → no write; StaleWrite → notice, no retry overwrite; quick add appends one line
- [x] 1.5 Vitest Home: task groups render, "Show completed", checking calls the action, quick add, agenda with event + task, calendar error keeps tasks
- [x] 1.6 Existing `HomePage.test.tsx`: add mocks for the two new reads only; confirm it still passes before UI changes
- [x] 1.7 Confirm each new test fails for the expected reason

## 2. Implementation

- [x] 2.1 `services/tasks.rs` parser + `commands/tasks.rs` + registration (design §1)
- [x] 2.2 `lib/api/tasks.ts`, types, `taskGroups.ts`, `useHomeDashboard.ts` (design §2)
- [x] 2.3 `taskActions.ts` (design §3)
- [x] 2.4 Home layout + `TasksCard`, `AgendaCard`, compact status row, styles with tokens (design §4)

## 3. Verify and review

- [x] 3.1 Narrow tests, then `pnpm check`
- [ ] 3.2 Manual check in `pnpm tauri:dev` (light/dark palette, narrow window) — NOT DONE: no display in the agent environment; left to the user
- [x] 3.3 Code review → `reviews/code-<agent>.md`
- [x] 3.4 Security review → `reviews/security-<agent>.md`
- [x] 3.5 Performance review → `reviews/performance-<agent>.md`
- [x] 3.6 Fix findings with regression tests; re-run `pnpm check`

## 4. Docs

- [x] 4.1 `vault/wiki/ipc-api.md` "Tasks", `domain-model.md` "Tasks", `product-overview.md` Home section, `glossary.md` "Task"
- [x] 4.2 `docs/requirements/baseline-2026-11-26.md`: FR-01 updated, FR-19/FR-20 added
- [x] 4.3 Archive the change; sync `openspec/specs/home/` and `openspec/specs/tasks/`

## Notes

- Review fixes (step 10) are listed in design.md §7 with their review IDs;
  regression tests: `taskParse.test.ts`, "Home dashboard review fixes" in
  `HomeDashboard.test.tsx`, Rust `task_cache_rereads_only_changed_files`,
  `one_line_inline_code_is_not_a_fence`, `only_spaces_and_tabs_are_trimmed`.
- Deferred: P2 (concurrent index rebuilds) → `p1-incremental-tag-index`;
  S1 → symlink hardening with B-H1; R7 (coarse mtime) shared with search.
- All reviews homogeneous (Claude reviewing Claude); no Codex/Gemini CLI.
- Final `pnpm check`: frontend 80 files / 902 tests, Rust 568 passed + 1 ignored
  (run with the user's unrelated WIP present in the tree).
