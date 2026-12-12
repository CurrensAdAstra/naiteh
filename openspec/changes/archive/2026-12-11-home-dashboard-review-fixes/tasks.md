# Tasks: home-dashboard-review-fixes

```
Roles: Lead Architect=Claude Code (main session) · Developer=Claude Code (main session)
       Test Engineer=Claude Code (main session; tests written and seen failing first)
       Code Reviewer=Codex CLI (cross-model)
       Security=n/a here (R1 symlink containment moves to b-h1-symlink-escape)
       Performance=covered by the Code Reviewer brief (save-check and parser cost)
```

## 1. Failing tests (red)

- [x] 1.1 Rust `fence_nested_in_a_list_item_is_seen_whatever_its_indent` (R3)
- [x] 1.2 Rust `due_dates_in_early_years_match_the_frontend` (R8; passes already, pins the backend side)
- [x] 1.3 Vitest taskParse: nested fence (R3), years 0000–0099 (R8)
- [x] 1.4 Vitest taskActions: toggle of a now-fenced line returns moved (R2); quick add refuses inside an open fence, `quickAddBlocker` (R5)
- [x] 1.5 Vitest HomeDashboard: "Show all 51" / "Show fewer" (R4); quick-add notice keeps the draft (R5); truncated listing re-lists at most once (R6)

## 2. Implementation

- [x] 2.1 Fence indent in both parsers (design §1)
- [x] 2.2 `taskOffset` parses the whole document (design §2)
- [x] 2.3 Group expand control (design §3)
- [x] 2.4 `quickAddBlocker`, refusal in `addTaskToScratchpad`, notice in TasksCard (design §4; the boolean return is kept so existing tests stay as they are)
- [x] 2.5 Per-file saved signature and memoised live signature (design §5)
- [x] 2.6 `validDate` with `setUTCFullYear` (design §6)
- [x] 2.7 Codex review of this change (reviews/code-codex.md): R1 closer indent ≤ opener + 3 (Rust + TS tests), R2 line-free signature for omitted files, R3 clear on failed listing, R4 linear trim + single parse in `tryAddTask`, R5 notice wording — each with a test seen failing first
- [x] 2.8 Codex re-review (reviews/code-codex-rereview.md): R1 closer limit for indented top-level openers, R6 listing supersedes saved signatures — tests seen failing first

## 3. Verify and docs

- [x] 3.1 `pnpm check`
- [x] 3.2 Wiki: ipc-api.md (fence rule), product-overview.md (Home)
- [x] 3.3 Codex review; record statuses in archive/2026-11-27-home-dashboard/reviews/code-codex.md
