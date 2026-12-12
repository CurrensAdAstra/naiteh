# 0005. Search content cache is memory-only

- Status: Accepted (retroactive)
- Date: 2026-10-14 (decided) · recorded 2026-11-26
- Deciders: project owner; review agents
- Related: review item F5b, `docs/fix-plan-F1-F5.md` §1 and step 5, commit `aa57e1e`, [Concurrency & Safety](../../vault/wiki/concurrency-safety.md)

## Context

Full-text search re-read every file per query. The fix prompt proposed a
lower-cased content cache on disk under `.naiteh/`. That would put a second
copy of the whole vault inside the vault, where Drive folder sync, Git Sync and
the backup targets (SFTP, Drive) would spread it; backup excludes only
`workspace.json` and `sync-state.json`.

## Decision

Cache content in memory only, keyed by `(path, mtime, size)`, re-reading only
changed files. Results must equal the uncached implementation (equivalence
test). Queries need at least 2 characters. If a disk cache is ever needed, it
goes in the app-config directory, never inside the vault.

## Alternatives considered

- **Disk cache in `.naiteh/`** — leaks a vault copy to every sync/backup
  destination.
- **A search engine (e.g. tantivy)** — new dependency and index format; not
  justified at current vault sizes.

## Consequences

- Memory use is about twice the Markdown size (original + lower-cased copy,
  `services/index.rs`); a rewrite with the same size and mtime is missed
  (documented limitation in the wiki).
- Index-backed search remains on the v1.5 roadmap (`architecture.md`).
