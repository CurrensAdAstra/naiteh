# Proposal: m1-m2-sync-checkout-safety

## Why

The 2026-11-26 assessment (finding #4, M1/M2) found two ways a sync can
lose or strand data:

- **M1.** Every working-tree update in `git::integrate` (adopt remote,
  fast-forward, clean merge, conflicted merge) uses
  `CheckoutBuilder::force()`. Local edits are committed first
  (`handle_local_changes`), but a file written by another program after
  that commit and before the checkout is silently overwritten or deleted.
  Edits made in naiteh are safe because naiteh writes take the same vault
  lock; editors outside naiteh (Obsidian, VS Code, a sync client) are not.
- **M2.** On a conflicted merge the remote versions are written as
  `*.conflict-<ts>.md` sidecars *before* the checkout and before the
  pending merge is saved. If either later step fails, the sidecars stay on
  disk with no pending merge that refers to them: the Conflicts view lists
  them, but resolving them never finishes a merge.

## Current behaviour

- `integrate` moves the branch ref (`set_target` / `reference`) and then
  calls `checkout_head(force)`; a merge with conflicts calls
  `checkout_tree(force)` without moving HEAD (join moves it to the remote).
- Order on conflict: `write_sidecars` → `checkout_tree(force)` → (join)
  move ref → `ensure_gitignore` → `set_pending_merge`.

## What changes

- Every checkout in `integrate` is a **safe** checkout of the target tree,
  done **before** any ref moves. libgit2 checks every path first and
  refuses (nothing written) when a file it must change or remove differs
  from the last commit, or when an untracked file is where the remote
  adds one. `integrate` then returns `AppError::Conflict` ("a file changed
  on disk during sync; nothing was overwritten — sync again") and the
  branch, index and working tree are as they were. The next sync commits
  the outside edit and merges normally.
- Conflicted merge order becomes: plan sidecars (all paths validated,
  nothing written) → safe checkout → write sidecars → `ensure_gitignore`
  → `set_pending_merge` → (join) move ref. If writing sidecars or saving
  the pending merge fails, the sidecars written by this attempt are
  removed before the error is returned.

## Out of scope

- The window inside libgit2 between its per-path check and its write
  (microseconds; not closable without a filesystem lock).
- Sidecars already orphaned by earlier versions.
- A same-size rewrite with the mtime restored (Git's stat cache), case
  variants of machine-local paths, and a crash between sidecar write and
  pending save (reviews R2, N2, R6).
- Rolling back the working tree after a failed sidecar write: the merged
  result stays uncommitted; the next sync commits it and merges again,
  which re-creates the sidecars (see design §3).

## Impact

- Rust: `services/git.rs` only.
- Wiki: `vault-and-data.md` (sync), `concurrency-safety.md`.
- Specs: new capability `sync`.
