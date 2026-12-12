# 0004. AI note `url:` must match the configured base URL

- Status: Accepted (retroactive)
- Date: 2026-10-14 (decided) · recorded 2026-11-26
- Deciders: project owner; review agents
- Related: review item F4 (`docs/code-review-2026-10-13.md`), `docs/fix-plan-F1-F5.md` §1 and step 2, commit `cc9f257`, [domain model → AI chat](../../vault/wiki/domain-model.md)

## Context

Chat notes and agents may set `url:` in front matter to pick a provider
endpoint. Without a check, a note could send the user's API key — or, for
keyless providers such as Ollama, the note content — to an arbitrary host. The
original fix prompt proposed allowing `url:` only for providers that need no
key; verification showed that still leaks note content.

## Decision

A front-matter `url:` is accepted only when, after normalisation, it equals
the base URL configured for that provider; otherwise the request fails with
`Validation`. Configured base URLs must be `https`, or `http` on loopback.
`ai_chat_send` and `ai_infer_title` share this path.

## Alternatives considered

- **Allow `url:` only for keyless providers** — blocks key leaks but not
  content leaks.
- **Drop `url:` support** — breaks the chatgpt-md compatible format.

## Consequences

Enforced in `services/chat_doc.rs` (test at `chat_doc.rs:804`) and
`services/config.rs`; documented in the wiki. Changing a provider endpoint is a
settings action, not a note edit.
