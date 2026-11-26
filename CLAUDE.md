# naiteh — agent context

naiteh is a local-first Markdown note-taking desktop app (Tauri v2 + Rust +
React 18/TS). See `architecture.md` for the full implementation reference.

## Two documentation surfaces

Documentation is split by audience, deliberately:

- **LLM wiki (data / ground truth)** — `vault/wiki/`
  The canonical *facts*: domain model, entity schemas, IPC command spec, vault
  layout, config keys, glossary. A top-level storage location inside the
  self-contained documentation vault at `vault/`. Start at
  [vault/wiki/index.md](vault/wiki/index.md).
  **When you need a fact about how naiteh works, read this first.**

- **Implementation docs (how it's built/run)** — `architecture.md` and `docs/`
  Narrative, design rationale, repo layout, roadmap, design proposals,
  work-session logs. Lives with the code.

When the two ever disagree on a *fact*, the LLM wiki is the source of truth.
Code comments point to wiki pages (or `architecture.md` headings by name), not
section numbers.

## Layout

```
apps/desktop/src/          React + TypeScript frontend
apps/desktop/src-tauri/    Rust backend (domain/, services/, commands/)
vault/                     self-contained documentation vault
  journal/                 (dated entries)
  note/                    (free-form notes)
  wiki/                    the LLM wiki — 8 pages, start at index.md
architecture.md            full implementation reference
docs/architecture/         index of architecture docs + dated assessments
docs/requirements/         recovered requirement baseline (FR/NFR/BR/AC)
docs/adr/                  Architecture Decision Records
docs/testing/              test strategy, commands, known coverage gaps
docs/design/               design proposals (not implemented)
docs/sessions/             dated work-session summaries
openspec/                  OpenSpec changes (changes/) and requirement specs (specs/)
.agents/skills/            shared agent skills (Claude Code, Codex, Gemini)
.claude/                   Claude Code: skills (links to .agents/skills), agents/ (roles)
scripts/                   dev.ps1, ensure-dist.mjs, check-ipc-wiki.mjs (CI guard)
.github/workflows/ci.yml   CI: guards, frontend, Rust on Linux/macOS/Windows
Makefile, package.json     build targets (make) and their root pnpm twins
```

## Build / run

The desktop app is a pnpm + Tauri workspace under `apps/desktop/`. Every
`Makefile` target (`make help`) has a root `pnpm` script equivalent, so on
Windows (no `make`) use pnpm: `pnpm install`, `pnpm tauri:dev`, `pnpm check`
(everything CI runs), `pnpm test:rust`. Windows prerequisites (rustup MSVC,
VS 2022 Build Tools C++ workload, WebView2, Corepack) are in
[README.md](README.md#windows); `scripts/dev.ps1` refreshes `PATH` and starts
the app.

## Commit rule

CI (`.github/workflows/ci.yml`, "Guards") fails a pull request if any commit
touching `architecture.md` lacks `[architecture]` in its subject line, e.g.
`[architecture] Docs: reconcile layout`. Keep `architecture.md` edits in such
commits.

The same CI job also rejects: hex color literals outside `tokens.css`,
`font-family` that doesn't use a `var(--font-*)` token, any `fs::write` outside
`src-tauri/src/services/` (writes go through `services/fs.rs`), npm/yarn
lockfiles, and a Tauri command registered in `lib.rs` but missing from
`vault/wiki/ipc-api.md` (`scripts/check-ipc-wiki.mjs`).

## Development workflow

Every feature change or defect fix follows the 12-step workflow in
[.agents/skills/naiteh-dev-workflow/SKILL.md](.agents/skills/naiteh-dev-workflow/SKILL.md):
analyse current implementation → define requirements → OpenSpec change →
architecture/interface design → task breakdown → failing tests → implement →
run tests → cross-model code review → fix findings → final verification →
update docs. Short version:

- Plan in `openspec/changes/<name>/` (proposal, specs, design, tasks). Project
  rules for those artifacts are in `openspec/config.yaml`.
- Facts still go to `vault/wiki/`; `openspec/specs/` holds requirements and
  scenarios only ([ADR 0002](docs/adr/0002-wiki-facts-openspec-changes.md)).
- Tests first ([.agents/skills/naiteh-tdd/SKILL.md](.agents/skills/naiteh-tdd/SKILL.md),
  [docs/testing/README.md](docs/testing/README.md)). Never delete, skip or
  weaken an existing test.
- Review by a different model family than the implementer
  ([.agents/skills/naiteh-cross-review/SKILL.md](.agents/skills/naiteh-cross-review/SKILL.md)).
- Done = `pnpm check` green + docs updated. Decisions that outlive one change
  get an ADR in `docs/adr/`.
- Secrets (API keys, tokens, passwords) never go into any file; the app keeps
  them in the OS keychain.

## Agent roles

Roles are assigned per task, not per model
([ADR 0003](docs/adr/0003-cross-model-review.md)). Claude Code role definitions
are in `.claude/agents/`; other agents read the role descriptions there too.

| Role | Steps | Assignment rule |
|---|---|---|
| Lead Architect | 1, 3–5, ADRs, final sign-off | the session the user drives |
| Requirements Analyst | 1–2 | read-only explorer (`.claude/agents/requirements-analyst.md`) |
| Test Engineer | 6, 8 | separate context from the Developer when possible |
| Software Developer | 7, 10 | one per change |
| Code Reviewer | 9 | different model family than that change's Developer |
| Security Reviewer | 9 | required when IPC, paths, credentials, network, hooks or rendering change |
| Performance Engineer | 9 | required when index, search, autosave, watcher, sync or large-vault paths change |
