---
reviewer: Claude code-reviewer (Anthropic, same family as the Developer)
role: code
homogeneous: true
base: 3c5f51c
date: 2026-12-16
---

Reviewed the uncommitted working tree on top of `3c5f51c` (Supernote files
only). Findings come from reading the code; nothing was executed by the
reviewer. No blocking finding.

## Findings

| ID | Severity | File:line | Finding | Failure scenario | Status |
|---|---|---|---|---|---|
| R1 | major | apps/desktop/src/features/supernote/SupernoteViewer.tsx:107-108, :147; apps/desktop/src/features/settings/useDialogFocus.ts:51-53, :97 | The dialog keyboard contract never attaches. `useDialogFocus` runs its effect once (deps `[dialogRef]`) and returns early when `dialogRef.current === null`. The viewer's first commit always renders `null` (`doc === null && error === null`, line 147) while the picker is open, so the ref is null on that only run and the effect never runs again when the dialog appears. | Open any `.note` file: Escape does not close the viewer, focus is not moved into it (so the ArrowLeft/Right, PageUp/PageDown handler on the dialog at :163-166 does nothing until the user clicks inside), Tab leaves the `aria-modal` dialog for the shell behind it, and focus is not restored on close. No test presses Escape or an arrow key. | fixed ("Escape closes it and the arrow keys turn pages") |
| R2 | major | apps/desktop/src/features/supernote/SupernoteViewer.tsx:116-139; apps/desktop/src/features/settings/sections/SupernoteImportSection.tsx:31-52; apps/desktop/src/lib/vaultWatch.ts:66-67; apps/desktop/src-tauri/src/services/fs.rs:109 | Neither import path tells the frontend the vault changed. Every file is written through `fsx::atomic_write` / `ensure_dir`, which record own changes, and `vaultWatch` drops batches that hold only `own` changes; `NotesListPanel` refetches only on mount or when `vaultContentStore.version` is bumped (NotesListPanel.tsx:116-122). No `notifyVaultContentChanged()` call exists in the Supernote UI. (The Evernote section has the same gap; it is not introduced here but the new feature inherits it.) Static reasoning, not run. | Notes view is showing; File > Import from Supernote (or the viewer's "Import into vault"); close the modal: `notes/supernote/<slug>` is not in the tree until the panel is remounted or an external change arrives. The viewer's "Open note" button still works. | fixed ("an import refreshes the vault lists"; Settings import too) |
| R3 | minor | apps/desktop/src/state/uiStore.ts:172-174; apps/desktop/src/state/authStore.ts:211, :236; apps/desktop/src/App.tsx:99; apps/desktop/src/features/supernote/SupernoteViewer.tsx:85-87 | `supernoteViewerOpen` is never reset when the shell unmounts (lock, `handleUnauthorized`, vault switch via `key={active.root}`), and the viewer's unmount cleanup only clears `mounted`; it does not call `supernote_close`. | Session ends or the app is locked while the viewer is open: the backend keeps the whole file (up to 512 MiB) in `SupernoteSession` across the lock, and after unlock `AppShell` remounts a fresh `SupernoteViewer`, which opens a native file picker the user did not ask for. | fixed ("releases the document when it is unmounted", "a file picked after the viewer is gone is released") |
| R4 | minor | apps/desktop/src-tauri/src/services/supernote/tests.rs (whole file); apps/desktop/src-tauri/src/commands/supernote.rs:168-221 | Spec scenarios / tasks without a test: (a) "one bad file among several" - `import_sources` (counts, `<name>: ...` error entry, next file still imported, index invalidation) has no test, the frontend test only feeds a mocked report; (b) rollback - no test makes a write fail after `reserve_folder` and asserts the folder is gone (import.rs:92-98); `an_invalid_file_writes_nothing` only covers a parse failure before anything is created; (c) task 1.1 "oversized metadata block" and the `MAX_PAGES` limit (parser.rs:171-175, :246-248); (d) the "this is not a Supernote note file" / `.mark` message texts; (e) command-level `NotFound` for a stale `docId` on `supernote_page` / `supernote_import` (only `SupernoteSession::get` is tested); (f) Escape / keyboard paging, closing while `supernote_open` is pending (the `!mounted.current` branch, SupernoteViewer.tsx:72-75), a failed `supernote_page`, and progress text in the viewer; (g) `File` names such as `CON.note` or a Korean name through the import (covered only by `slugify`'s own tests). | A regression in any of these paths passes `pnpm check`. | partly fixed (added: metadata budget, refusal messages, rollback after reserve via the budget test, Escape/keys, late picker result, failed page). Still untested: `import_sources` merge, `MAX_PAGES`, command-level stale `docId`, reserved/non-ASCII file names through the import |
| R5 | minor | apps/desktop/src/features/settings/sections/SupernoteImportSection.tsx:57-62, :31; apps/desktop/src/main.tsx:11 | The pending-action effect clears the store and calls `runImport()`, but the closure's `pendingAction` is still `"supernoteImport"` when StrictMode re-runs mount effects, and `runImport` has no re-entry guard on `busy`. Same pattern as the Evernote section. | Dev build, Settings closed, File > Import from Supernote: `supernote_import(null)` is invoked twice, two native pickers. Production: choose the menu item again while an import is running (Settings stays mounted): a second picker and a second concurrent import start, and the first `finally` clears `busy`/progress while the second is still running. | fixed ("ignores a second request while an import is running") |
| R6 | minor | apps/desktop/src/features/supernote/SupernoteViewer.tsx:141-145, :287 | `openImported` awaits `openDocument` without a catch and is called as `void openImported()`. | The imported note cannot be read (deleted or vault switched meanwhile): unhandled promise rejection, nothing shown, viewer stays open. | fixed ("reports a page that cannot be rendered and a note that cannot be opened") |
| R7 | minor | apps/desktop/src-tauri/src/services/supernote/render.rs:122-130 | A non-exact `BGLAYER` RLE stream is never warned about, whatever the reason. The design (section 2) accepts this for the blank-template encoding, but the code does not distinguish that case from a truncated ruled/grid template. | A notebook whose RLE background template is cut short imports with part of the template missing and no `import_warnings` entry, contrary to the "corrupt layer bitmap ... records a warning for that page" scenario. | fixed (`short_blank_background_is_not_a_warning`, second half) |
| R8 | nit | apps/desktop/src-tauri/src/services/supernote/import.rs:96 | The rollback result is discarded (`let _ = fsx::remove_dir_all`). | If removal fails, a folder of PNGs without `index.md` stays in the vault and the reported error does not say so. | fixed (the error names the folder that could not be removed) |
| R9 | nit | apps/desktop/src-tauri/src/commands/supernote.rs:178-181; vault/wiki/ipc-api.md "Supernote" (Import bullet) | For a viewer import the progress `fileName` and the `errors` prefix are the title without extension (`doc.title`), while the wiki says `<file name>: ...` and the picker path uses the name with `.note`. | Viewer import fails: error reads `Meeting 12: ...` instead of `Meeting 12.note: ...`. | fixed (wiki wording) |
| R10 | nit | apps/desktop/src/state/uiStore.ts:172-173 | "Open Supernote File..." while the viewer already shows a document only sets `supernoteViewerOpen: true` again. | The menu item does nothing until the viewer is closed. | open (nit) |
| R11 | nit | openspec/changes/add-supernote-notes/tasks.md:3-8, :12-33; architecture.md (modified in the working tree) | `tasks.md` still has every box unchecked and names Codex CLI as Code Reviewer; this review is the homogeneous fallback. `architecture.md` is edited in the same working tree as the code. | If everything is committed together the CI "Guards" job fails unless the `architecture.md` hunk goes into its own `[architecture]` commit (task 3.4). | fixed (tasks.md updated; `architecture.md` must go in its own `[architecture]` commit) |

## Checked and found consistent

- DTO and wire names: `SupernoteDoc`, `SupernoteImportReport`,
  `SupernoteImportedNote`, `ImportProgress` (camelCase) against
  `lib/types.ts` and `lib/api/supernote.ts`; command args `docId` / `page`;
  `docId: null` to `Option<u64>`.
- All four commands start with `require_session(&active)?;`, are registered
  in `lib.rs` and listed in `vault/wiki/ipc-api.md`; menu ids route to the two
  events and `useMenuEvents` gates them with `whenAccessible`.
- Parser bounds: `block_range` uses `checked_add` and `get`, metadata blocks
  are capped, page size never comes from the file; `paint_rle` clips and
  `slice::as_chunks` is available on the pinned toolchain (1.90).
- Layer order (`LAYERSEQ` reversed, unlisted names underneath), hidden layers,
  tone table and the two run-length encodings match design section 2.
- Import: folder reserved under the lock, rendering unlocked, lock per write,
  `index.md` last, rollback under the lock; `slugify` already handles empty
  titles (`untitled`) and Windows reserved names.
- StrictMode double mount of the viewer opens one picker (`started` ref);
  stale page replies are dropped by the ticket; closing during an import keeps
  the import running on its own `Arc<Notebook>`.
- Wiki pages (ipc-api, domain-model, vault-and-data, concurrency-safety,
  product-overview, glossary) match the code except R9.
- CI guards: no hex colour, `font-family` uses `var(--font-ui)`, the only
  `fs::write` is in `services/supernote/tests.rs` (inside the excluded
  `services/` directory); no existing test was removed or weakened in the
  Supernote hunks; no secrets.

## Not checked

- Nothing was run: `pnpm check`, the CI guard greps and
  `scripts/check-ipc-wiki.mjs` results are taken from the packet. R1, R2, R3
  and R5 are from reading the code, not from reproducing them in the app.
- Fidelity to real device files. There is no `.note` file from a device; the
  test encoder (`testkit.rs`) was written with the decoder, so the RLE tests
  are self-consistent only. Not verifiable here: the run-length rule against
  `libNote.so` (in particular two consecutive high-bit lengths of the same
  colour, and `0xFF` after a high-bit length), `APPLY_EQUIPMENT:N5` meaning
  the 1920x2560 device, `ORIENTATION:1090`, the `LAYERINFO` `layerId` of the
  background layer being `-1` (parser.rs:392), the `PAGE<n>` footer key shape,
  and the high-resolution colour codes.
- Hostile-file and IPC abuse (left to the Security Reviewer), memory use of
  large files, and behaviour of the native dialogs on Windows and macOS.
- Out-of-scope uncommitted work in the same tree (`commands/sync.rs`,
  `services/git.rs`, `features/notes/*`, `features/sync/*`, `lib/api/sync.ts`,
  sync hunks of `ipc-api.md`).
- The `[architecture]` commit split, since nothing is committed yet.
