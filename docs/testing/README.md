# Testing

How naiteh is tested, how to run tests, and where coverage is thin. The TDD
procedure itself is in [.agents/skills/naiteh-tdd/SKILL.md](../../.agents/skills/naiteh-tdd/SKILL.md).

## Layers and tools

| Layer | Tool | Location | Notes |
|---|---|---|---|
| Rust domain/services/commands | `cargo test` | inline `#[cfg(test)] mod tests` in each file (no `src-tauri/tests/` dir) | `tempfile` for temp vaults, `httpmock` for HTTP (`Cargo.toml` dev-dependencies) |
| IPC contract | `cargo test` | `lib.rs` `every_registered_command_is_gated` | every registered command must start with the session gate |
| Frontend lib/state/components | Vitest 2 + jsdom + Testing Library | `apps/desktop/src/**/__tests__/` | config `apps/desktop/vitest.config.ts`, setup `src/test-setup.ts` |
| Security regression subset | Vitest + cargo | listed in root `package.json` `test:security:*` | see README "Checks" |
| Docs ↔ IPC drift | Node script | `scripts/check-ipc-wiki.mjs` | CI "Guards" job |
| Packaging smoke | `tauri build --debug` | CI "Build" job | deb / app / nsis |

Approximate size at 2026-11-26: 76 frontend test files (~787 cases), ~544
Rust tests (static count, not a run result).

## Commands

| Purpose | Command |
|---|---|
| Everything CI runs | `pnpm check` (or `make check`) |
| Frontend all / one file | `pnpm test` · `pnpm -C apps/desktop exec vitest run src/state/__tests__/autosave.test.ts` |
| Frontend watch | `pnpm -C apps/desktop test:watch` |
| Rust all / one test | `pnpm test:rust` · `pnpm rust:prep && cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --all-features <name>` |
| Security subset | `pnpm test:security` |
| Frontend coverage (local, report only) | `pnpm -C apps/desktop exec vitest run --coverage` (`@vitest/coverage-v8` is already a dev dependency) |
| IPC docs guard | `node scripts/check-ipc-wiki.mjs` |

`pnpm rust:prep` creates the placeholder `apps/desktop/dist/` that
`tauri::generate_context!` needs at compile time.

## Rules

- Write the failing test first; see the TDD skill.
- Never delete, skip, `.only`, `#[ignore]` or weaken an existing test. A test
  that looks wrong is raised with the user.
- `#[ignore]` is reserved for environment-bound E2E and must give a reason,
  e.g. `services/git.rs` `#[ignore = "needs the naiteh-server SSH fixture"]`
  (in-progress work, 2026-11-26).
- Tests use temp directories only; never the real vault, app config, network
  or OS keychain. No secrets in fixtures.
- Path-handling changes include Windows rules (reserved names, 8.3, `:`
  streams) and non-ASCII (Korean) names; CI runs Rust tests on all three OSes,
  frontend tests on Linux only.

## Known coverage gaps (2026-11-26, static analysis)

Priorities for new tests when these areas change. Source:
[assessment-2026-11-26](../architecture/assessment-2026-11-26.md).

| Area | Gap |
|---|---|
| Rust commands | no tests in `commands/{attachments,auth,backup,evernote,supernote,workspace}.rs`; `commands/sync.rs` has 2 |
| Rust services | `backup_sftp.rs` 1 test; `credentials.rs` covers the in-memory store only (real keychain unverified) |
| Frontend state | no tests for `syncStore`, `vaultStore`, `vaultContentStore`, `backupStore`, `calendarStore` |
| Frontend UI | `features/chat/*`, `backup/TargetDialogs.tsx`, `calendar/{CalendarSources,AgendaView}.tsx`, most `settings/sections/*`, `notes/CreateItemDialog.tsx` |
| Frontend lib | `shell/useWorkspaceLifecycle.ts`, `lib/externalChange.ts`, `lib/viewerImages.ts`, most `lib/api/*` wrappers |
| Cross-language | Rust and TS front-matter parsers have no shared equivalence fixtures |
| Native | no GUI / real-keychain runs on any OS (`vault/wiki/concurrency-safety.md`) |

## Not yet in CI (proposals)

- Coverage report (non-blocking first) using the existing `@vitest/coverage-v8`;
  Rust coverage would need `cargo-llvm-cov` (new tool).
- `pnpm audit` and `cargo audit` / `cargo deny` (the latter are new tools).
- Frontend tests on Windows.
