# 0006. App lock is access control, not encryption

- Status: Accepted (retroactive)
- Date: 2026-10-17 (decided) · recorded 2026-11-26
- Deciders: project owner
- Related: `docs/fix-plan-F1-F5.md` §4, `architecture.md` "Single-user security requirements", [Concurrency & Safety](../../vault/wiki/concurrency-safety.md), [Domain model](../../vault/wiki/domain-model.md)

## Context

naiteh is a personal, single-user, local-first tool whose notes must stay
readable and editable by external editors as plain Markdown. Earlier builds had
multi-account login with admin paths and remembered sessions. The 2026-10-17
security pass narrowed the scope to what a single-user desktop tool needs.

## Decision

- Default is no login. An optional password app lock (Argon2id hash in
  app-config `app-lock.json`) gates access; every non-auth IPC checks the
  in-memory `ActiveSession` whether or not the lock is enabled.
- Sessions/tokens are memory-only, with no expiry timer and no persistence.
- Secrets (AI keys, SFTP credentials) live in the OS keychain (`keyring`
  3.6.3) with references in JSON; no plaintext fallback.
- Notes, attachments and backups stay **plaintext**. The app lock is not file
  encryption or per-account isolation. Vault/backup encryption (E2EE) is
  deferred until a concrete requirement appears, and must then cover key
  recovery, attachments and existing plaintext history.

## Alternatives considered

- **Encrypt the vault** — breaks external-editor and Git workflows and needs
  key recovery design; no confirmed requirement yet.
- **Keep multi-account auth** — complexity without a multi-user use case.

## Consequences

- Users are told to rely on OS account, screen lock and disk encryption
  (README "Security and App Lock").
- Native GUI and real keychain behaviour are still unverified on all OSes
  (`vault/wiki/concurrency-safety.md`); see the requirement baseline NFR-13.
