---
name: naiteh-tdd
description: Test-driven development for naiteh (Superpowers-style red → green → refactor adapted to Vitest and cargo test). Use when implementing any feature, bug fix or refactor in apps/desktop, before writing production code.
license: MIT
metadata:
  author: naiteh
  version: "1.0"
  inspired-by: obra/superpowers test-driven-development (rewritten for this repo)
---

# Test-driven development in naiteh

**Rule:** no production code without a failing test that requires it. If you
wrote code first, set it aside, write the test, watch it fail, then restore or
rewrite the code.

## Cycle

1. **Red.** Write one test for one behaviour from the spec scenario. Run only
   that test and confirm it fails *for the expected reason* (assertion, not a
   typo or import error). Paste the failing line into your notes.
2. **Green.** Write the smallest change that makes it pass. Run it again.
3. **Refactor.** Clean up with all tests green. Do not add behaviour here.
4. Repeat per scenario. Then run the full suite: `pnpm check`.

For a defect fix the first test reproduces the defect (it fails on the current
code). Name it after the behaviour, not the ticket.

## Where tests go and how to run one

| Layer | Location | Run one |
|---|---|---|
| Rust services/commands | inline `#[cfg(test)] mod tests` in the same file | `pnpm rust:prep && cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --all-features <test_name>` |
| Frontend lib/state/components | `apps/desktop/src/**/__tests__/*.test.ts(x)` | `pnpm -C apps/desktop exec vitest run <path-or-pattern>` |
| Security subset | listed in root `package.json` | `pnpm test:security` |
| Whole suite (= CI) | — | `pnpm check` |

Details, fixtures and known gaps: `docs/testing/README.md`.

## Hard rules

- Never delete, `#[ignore]`, `.skip`, `.only` or loosen an existing test to get
  green. If an existing test is wrong, stop and ask the user.
- New `#[ignore]` tests are allowed only for environment-bound E2E (network,
  real keychain, external server) and must say why in a comment.
- Tests touch only temp directories, never the real vault or app config.
- Mock the network (`httpmock` in Rust) and the OS keychain (in-memory store);
  never put real secrets in fixtures.
- Cross-platform: when a change touches paths, add cases for Windows rules
  (reserved names, 8.3, `:` streams) and non-ASCII (Korean) names.

## When stuck (systematic debugging)

Reproduce → read the actual error → form one hypothesis → test it with the
smallest experiment → only then change code. Do not stack speculative fixes.
After three failed hypotheses, stop and report what you learned.
