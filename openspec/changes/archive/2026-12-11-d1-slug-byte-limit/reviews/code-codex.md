---
reviewer: codex (OpenAI GPT family)
role: code
homogeneous: false
base: 2523dcc
date: 2026-12-11
---

## Findings

| ID | Severity | File:line | Finding | Failure scenario | Status |
|---|---|---|---|---|---|
| R1 | blocking | `apps/desktop/src-tauri/src/services/fs.rs:40` | `TEMP_NAME_OVERHEAD` is inside the private `services` module. Its only code reference is in a test at `apps/desktop/src-tauri/src/services/notes.rs:990`. The rustdoc link at `notes.rs:621` does not count as a use. | Clippy checks the non-test library target, where the constant triggers `dead_code`. `Makefile:96` promotes that warning to an error with `-D warnings`, so the targeted tests can pass while `pnpm check` fails. | fixed (used in a debug_assert in temp_name, which also guards the slug budget; clippy --lib -D warnings clean) |
| R2 | minor | `apps/desktop/src-tauri/src/services/fs.rs:282` | The long-filename save test returns successfully on any fixture write error, including errors unrelated to filename length. | If fixture creation fails because the filesystem is full or denies the write, the test reports a pass without exercising `atomic_write` or checking for leftover temporary files. | fixed (fixture write now unwraps) |

Task 1.5 preserves the existing test’s coverage. The ASCII assertion checks the exact 80-character cap, the Korean assertions check the exact byte-limited count and retained syllables, and the trailing-dash check remains in place (`apps/desktop/src-tauri/src/services/notes.rs:966`–`979`).

## Not checked

The review used the supplied result of 14 passing targeted tests. Cargo tests, full `pnpm check`, and filesystem behavior on macOS and Windows were not independently verified. R1 was confirmed with a minimal Rust compiler reproduction of the module visibility and test-only use. Other working-tree changes were outside the review scope.