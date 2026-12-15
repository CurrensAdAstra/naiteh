# Proposal: add-supernote-notes

## Why

Handwritten notebooks from a Ratta Supernote e-ink tablet are `.note` files
that naiteh can neither show nor keep. The reference desktop app
(`~/workspace/Supernote`, github.com/qiaodenghui/Supernote, Qt/QML) opens a
`.note` file, pages through it with zoom, and exports recognised text. The
user asked for that function in naiteh: **a read-only viewer and an import
into the vault** (confirmed 2026-12-16), read by **a pure Rust parser**.

## Current behaviour

Observed in naiteh:

- No code, spec or wiki page mentions Supernote. No `FR-xx` in
  `docs/requirements/` covers it or any non-Markdown viewer; the adjacent ones
  are FR-14 (attachments), FR-15 (Evernote import) and BR-12.
- The main pane is always `EditorPanel` (`src/shell/AppShell.tsx`);
  `OpenSource` is `note | journal` (`src/state/editorStore.ts`). There is no
  image/PDF/attachment viewer.
- Only `*.md` under `notes/` and `journal/` is listed, indexed and searched
  (`services/notes.rs` `collect_md_files`, `services/index.rs`). A `.note`
  file dropped in the vault is invisible; `notes_read` requires UTF-8.
- Evernote import is the precedent for a foreign-format import
  (`commands/evernote.rs`, `services/evernote/`, wiki `ipc-api.md` "Evernote
  import"): the **backend** opens the file picker, so no path crosses IPC; it
  runs in `fsx::run_blocking`, takes the vault lock per note, writes a bundle
  `notes/<notebook>/<slug>/index.md` with resources beside it through
  `resolve_in_vault` + `fsx::atomic_write`, rolls a failed note back, emits a
  throttled progress event and returns a report DTO. The renderer logs an
  allow-listed audit action (`services/auth.rs` action list).
- Images reach the webview only as `data:` URLs from `attachments_read_image`
  (20 MiB cap); the asset protocol is not enabled (wiki `ipc-api.md`
  "Attachments"). An image link in a bundle note resolves note-relative first
  (`src/lib/markdownLinks.ts`).
- Every command must start with `require_session(&active)?;`
  (`lib.rs` test `every_registered_command_is_gated`) and be listed in
  `vault/wiki/ipc-api.md` (`scripts/check-ipc-wiki.mjs`).
- `Cargo.toml` has `base64` and `tauri-plugin-dialog`; `png 0.17.16` is
  already in `Cargo.lock` transitively but is not a direct dependency.

Observed in the reference app:

- It reads the file through a closed binary (`library/Note/lib/libNote.so`,
  `Note.dll`; x86-64 Linux/Windows only). `NoteView.cpp` draws five layers
  per page in the order BGLAYER, MAINLAYER, LAYER1, LAYER2, LAYER3 as
  1404x1872 bitmaps; `NoteInfo.cpp` reads the page count.
- `libNote.so` `uncompresseDataByRLE` (disassembled): the layer bitmap is
  (colour code, length) byte pairs; length `n < 0x80` means `n + 1` pixels,
  otherwise `((n & 0x7f) + 1) << 7`; codes `0x61/0x63/0x64/0x65/0x66/0x67/0x68`
  map to black, dark grey, grey, white and the three marker tones, every
  other code is transparent; a full layer is 1404 x 1872 pixels.
- Text export needs the proprietary MyScript engine, is compiled for Windows
  only, and the certificate header it needs is not in the repository.

- Container layout (`note` + `SN_FILE_VER_…` header, `tail` + footer
  address, length-prefixed `<KEY:VALUE>` metadata blocks, `FILE_FEATURE`,
  `PAGEn`, layer blocks with `LAYERBITMAP`): confirmed during implementation
  by building a synthetic file to this layout and reading it with the vendor
  library (`fetchTotalPageNumOfNote` → 1 page; `loadImageData` → the same
  opaque pixels and grey value as the new renderer; pages are 1-based there).

Assumptions (there is no real `.note` file from a device on this machine):

- `LAYERSEQ` ordering, `LAYERINFO` visibility, `ORIENTATION`, and the `PNG`
  background protocol follow the publicly documented format as implemented by
  the open-source `supernote-tool`; the vendor viewer ignores them.
- Newer devices (A5 X2 "Manta", `APPLY_EQUIPMENT:N5`, 1920x2560) and their
  extra grey codes are handled on the same assumption.

## What changes

1. **Viewer.** File ▸ "Open Supernote File…" (also Settings ▸ Import) opens a
   native picker for one `.note` file and shows it in a read-only modal:
   page image, previous/next, page number, zoom in/out/reset, and an "Import
   into vault" button.
2. **Import.** File ▸ "Import from Supernote…" / Settings ▸ Import picks one
   or more `.note` files (or imports the file open in the viewer). Each
   becomes `notes/supernote/<slug>/index.md` with one PNG per page beside it
   (`page-001.png`, …) and front matter `imported_from: supernote`.
3. A Rust `.note` parser and page renderer under `services/supernote/`.

Requirement IDs introduced: **FR-SN-1** (view), **FR-SN-2** (import),
**NFR-SN-1** (a malformed or hostile file cannot crash the app, exhaust
memory or make it read or write outside the picked file and the vault).

## Out of scope

- Handwriting recognition / text export (MyScript), and the recognised text
  some notebooks embed (`RECOGNTEXT`).
- Listing or opening `.note` files that sit inside the vault; the notes tree
  and index stay `.md` only.
- `.mark` (PDF annotation) files, vector strokes, titles/links/keywords,
  editing, PDF export, drag-and-drop or OS file association.
- Copying the original `.note` into the vault.

## Unchanged behaviour

Evernote import, attachments, the notes tree and index, the editor and all
existing commands. No config key and no existing on-disk format changes.

## Impact

Rust: new `services/supernote/`, `commands/supernote.rs`,
`domain/supernote.rs`; `lib.rs` (menu, state, handlers); `services/auth.rs`
(audit action); `Cargo.toml` (`png`). Frontend: new `features/supernote/`,
`lib/api/supernote.ts`; `lib/types.ts`, `state/uiStore.ts`,
`shell/useMenuEvents.ts`, `shell/AppShell.tsx`, Settings Import section.
Wiki: `ipc-api.md`, `domain-model.md`, `vault-and-data.md`,
`product-overview.md`, `glossary.md`.
