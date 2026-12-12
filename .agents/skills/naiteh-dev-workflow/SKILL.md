---
name: naiteh-dev-workflow
description: The mandatory 12-step workflow for any feature change or defect fix in naiteh (analyse → requirements → OpenSpec change → design → tasks → failing tests → implement → test → cross-model review → fix → verify → docs). Use whenever the user asks to build, change or fix app behaviour, or asks "what's next" on an in-flight change.
license: MIT
metadata:
  author: naiteh
  version: "1.0"
---

# naiteh development workflow

Applies to every change to app behaviour (`apps/desktop/**`). Documentation-only
or CI-only edits may skip steps 3–9 but still end with step 11–12.

Read first: `CLAUDE.md`, `openspec/config.yaml` (artifact rules),
`docs/testing/README.md`. Facts about how naiteh works are in `vault/wiki/`.

## Roles

Assign per task, not per model (`docs/adr/0003-cross-model-review.md`). Record
the assignment at the top of the change's `tasks.md`:

```
Roles: Lead Architect=<agent/session> · Developer=<agent> · Test Engineer=<agent>
       Code Reviewer=<agent, different model family> · Security=<agent|n/a> · Performance=<agent|n/a>
```

Role prompts for Claude Code live in `.claude/agents/*.md`; other agents read
the same files as role descriptions.

## Steps

| # | Step | Role | Output | Exit criterion |
|---|---|---|---|---|
| 1 | Analyse current implementation | Requirements Analyst | "Current behaviour" section of `proposal.md` | Facts cite `path:line` or a wiki page; assumptions labelled |
| 2 | Define change requirements | Requirements Analyst + Lead | rest of `proposal.md` (why, scope, out of scope, IDs) | User agrees with scope when it changes observable behaviour |
| 3 | OpenSpec change spec | Lead Architect | `openspec/changes/<name>/specs/<capability>/spec.md` | Every requirement has a Given/When/Then scenario |
| 4 | Architecture & interface design | Lead Architect | `design.md` (+ `docs/adr/NNNN-*.md` if needed) | Every IPC/DTO/config/on-disk change named with its wiki page |
| 5 | Task breakdown | Lead Architect | `tasks.md` with roles | Test tasks first; review/doc tasks last |
| 6 | Write failing tests | Test Engineer | new/changed tests | Each fails for the expected reason (`naiteh-tdd`) |
| 7 | Implement | Developer | code | Minimal code to pass; no unrelated edits |
| 8 | Run tests | Test Engineer | narrow test, then `pnpm check` | All green; no test removed/skipped |
| 9 | Cross-model review | Code / Security / Performance Reviewer | `openspec/changes/<name>/reviews/<role>-<agent>.md` | Findings recorded (`naiteh-cross-review`) |
| 10 | Fix findings | Developer | code + regression tests | Every blocking finding fixed or explicitly waived by the user |
| 11 | Final verification | Lead Architect | `pnpm check`, re-review of fixes, manual check if UI | Green; no open blocking finding |
| 12 | Update docs | Lead Architect | `vault/wiki/*`, `architecture.md`, ADR status, archive | Wiki matches code; change archived |

## How steps map to tools

- Steps 1–5: `openspec-propose` (or `openspec-explore` first when the idea is
  still fuzzy). Requires the `openspec` CLI (`npm i -g @fission-ai/openspec`).
  Without the CLI, create the same files by hand under
  `openspec/changes/<name>/` using the layout in `openspec-propose`.
- Steps 6–8, 10: `openspec-apply-change` + `naiteh-tdd`.
- Step 9: `naiteh-cross-review`.
- Step 12: `openspec-archive-change` after the wiki is updated.

## Gates the Lead Architect must not skip

- Stop after step 5 and get the user's go-ahead before writing code, unless the
  user already approved implementation for this change.
- Never start step 7 before step 6 has a red test.
- Never archive (step 12) with an open blocking finding.
- `architecture.md` edits go in their own commit with `[architecture]` in the
  subject (CI guard). Do not merge or push unless the user asks.
- Preserve unrelated uncommitted work: stage files by explicit path.
