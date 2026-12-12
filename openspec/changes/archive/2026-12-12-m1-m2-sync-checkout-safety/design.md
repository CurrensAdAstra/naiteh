# Design: m1-m2-sync-checkout-safety

## 1. Safe checkout before ref moves (M1)

git2 0.19 has no `baseline` option, so libgit2 uses HEAD's tree (and the
index) as the expected working-tree content. That is right only while HEAD
still points at the commit `handle_local_changes` just made, so each path
in `integrate` becomes:

```
checkout_tree(target_tree, safe)   // fails before writing if any path is dirty
move branch ref / set_head         // only after the working tree matches
```

- adopt remote (no HEAD): baseline is the empty tree; any file at a path
  the remote adds is untracked → refused.
- fast-forward: target = remote tree.
- clean merge / join: target = resolved tree; the commit is created first
  (objects only) and the ref moved after the checkout.
- conflicts: target = resolved tree (ours for collided files).

`safe_checkout(repo, tree)` wraps `checkout_tree` with `safe()` and maps
`ErrorCode::Conflict` to `AppError::Conflict(CHECKOUT_REFUSED)`; other
errors keep `map_git_err`. If the ref move after a successful checkout
fails, the working tree and index already hold the target; HEAD is old,
so the next sync commits that as a local change and merges cleanly.

## 2. Sidecar order (M2)

`write_sidecars` splits into `plan_sidecars` (containment checks and unused
names, nothing written) and `write_planned_sidecars` (writes in order; on
an error removes those it wrote). `merge_into_branch` on conflict:

1. `plan_sidecars` — an unsafe path aborts with nothing changed.
2. `safe_checkout(resolved_tree)` — a refusal aborts with nothing written.
3. `write_planned_sidecars`.
4. `ensure_gitignore`, `set_pending_merge`; on error remove the sidecars.
5. join: move the ref to the remote.

`write_sidecars` stays as a thin wrapper for its existing tests.

## 3. After a partial failure

If step 3 or 4 fails, the merged result is left uncommitted with HEAD
unchanged and no sidecars. The next sync commits it ("naiteh: sync") and
merges with the same remote again; collided files still differ, so the
sidecars and pending merge are produced again. Nothing is lost: local
versions are in the working tree and remote versions in the remote commit.

Codex review (reviews/code-security-codex.md) accepted limits: libgit2's
checkout is all-or-nothing only up to its pre-write check, so an I/O error
mid-write can leave it half applied (R3, as with the old force checkout);
a ref move that fails after the checkout leaves HEAD behind the working
tree (R4); a crash between sidecar write and pending save leaves the
sidecars (R6). In all three the local edits are already committed, and
Sync now commits what is on disk and merges it again. For a conflicted
join the pending merge is saved before the ref moves, so a failed move
still records a two-parent merge after the user resolves, never drops the
conflict.

## 4. Ignored and machine-local files (review R1, R7)

`safe_checkout` sets `overwrite_ignored(false)` and checks out a copy of
the target tree without `MACHINE_LOCAL_FILES` (TreeUpdateBuilder). An older
client may have committed them; overwriting would hand this machine
another machine's pending merge, and refusing every time would wedge sync.
The index then lacks them while HEAD has them, which the next commit turns
into the untracking `stage_all` already does. `finalize_pending_in` counts
a sidecar as resolved only on `NotFound`.

## 5. Test hook

`#[cfg(test)]` thread-local `AFTER_LOCAL_CHANGES: Option<Box<dyn FnOnce(&Path)>>`
runs in `integrate` right after `handle_local_changes`, to write as
"another program" inside the window. It does not exist in release builds.
