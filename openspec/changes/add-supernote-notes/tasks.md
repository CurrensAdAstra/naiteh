# Tasks: add-supernote-notes

```
Roles: Lead Architect=Claude Code (main session) · Developer=Claude Code (main session)
       Test Engineer=Claude Code (main session; tests written and seen failing first)
       Code Reviewer=Claude code-reviewer (homogeneous fallback; Codex CLI was out of quota on 2026-12-16 — cross-model review still owed)
       Security=Claude security-reviewer (homogeneous; new IPC, untrusted file parsing, vault writes)
       Performance=n/a (no index/search/autosave/watcher/sync path; import takes the vault lock per write only)
```

## 1. Failing tests (red)

- [x] 1.1 Rust parser: valid file → page count/size; bad signature, `mark` file, truncated file, footer/page/bitmap address out of range, oversized metadata block → `Validation` (no panic)
- [x] 1.2 Rust render: RLE run lengths (short, long, `0xFF`), colour codes, two layers composited on white, hidden layer skipped, overlong and short streams clipped with `truncated`, output is a PNG of the device size
- [x] 1.3 Rust import: two-page file → bundle with `index.md` + PNGs and front matter; name collision → `-2`; invalid file writes nothing; warnings reach front matter
- [x] 1.4 Rust session/menu: stale `docId` and out-of-range page → `NotFound`; new menu ids route to `menu:open-supernote` / `menu:import-supernote`; audit action allowed
- [x] 1.5 Frontend: viewer opens, pages, disables Next on the last page, zooms, closes on `Cancelled`, imports from the viewer; `useMenuEvents` routes the two menu events; `uiStore` actions; Settings Import shows the Supernote block and its summary

## 2. Implementation

- [x] 2.1 `services/supernote/parser.rs` (design §1)
- [x] 2.2 `services/supernote/render.rs` + `png` dependency (design §2)
- [x] 2.3 `services/supernote/import.rs`, `domain/supernote.rs` (design §4–5)
- [x] 2.4 `commands/supernote.rs`, `SupernoteSession`, `lib.rs` handlers + menu, audit allow-list (design §3)
- [x] 2.5 Frontend API, store, viewer, menu events, Settings block (design §6)

## 3. Verify, review, docs

- [x] 3.1 `pnpm check` and the CI guards (`scripts/check-ipc-wiki.mjs`, colour/font/`fs::write` greps)
- [x] 3.2 Wiki: ipc-api.md, domain-model.md, vault-and-data.md, product-overview.md, glossary.md
- [x] 3.3a Claude code review (`reviews/code-claude.md`) and security review (`reviews/security-claude.md`): S1 (blocking), S2, S3, R1, R2 and the minor findings fixed with regression tests; S5 and R10 left open (minor / nit)
- [ ] 3.3b Codex cross-model review (`reviews/code-security-codex.md`) — not run: usage limit until 04:46 on 2026-12-16
- [x] 3.4 `architecture.md` edited (commit it separately with `[architecture]` in the subject), `docs/testing/README.md` coverage note
- [ ] 3.5 Manual check with a real `.note` file from a device (none available on the dev machine — user)
