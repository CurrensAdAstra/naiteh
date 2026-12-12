# Proposal: d1-slug-byte-limit

## Why

The 2026-11-26 assessment (item 3, "new D1") found that slugs are capped at
80 *characters*. Korean is 3 bytes per character in UTF-8, so a long Korean
title gives a 240-byte slug, a 243-byte file name with `.md`. Every save goes
through `fsx::atomic_write`, which first writes `.<name>.tmp.<pid>-<nanos>-<n>`
(about 30–55 bytes more). That exceeds the 255-byte name limit of ext4 and
APFS, so creating or saving such a note fails with "File name too long". The
code comment claims 80 characters "stays well under" the limit; that is wrong.

## Current behaviour (confirmed)

- `services/notes.rs` `MAX_SLUG_CHARS = 80`, `slugify` truncates by `chars()`.
- `services/fs.rs` `atomic_write`: temp name `.{file_name}.tmp.{suffix}`;
  `rename_entry` (case-only rename): `.{name}.rename.{suffix}`.
- Conflict sidecars add `.conflict-YYYY-MM-DDTHH-MM-SS` before `.md`.
- Callers of `slugify`: note create, calendar meeting notes, Evernote import,
  backup folder names.

## What changes

- `slugify` also caps the slug at `MAX_SLUG_BYTES = 150` UTF-8 bytes (on a
  char boundary). 150 + a `-NNNN` disambiguator + a conflict suffix (29) +
  `.md` + the temp-name overhead (≤ 56) stays ≤ 255.
- `atomic_write` and the case-only rename shorten the original-name part of
  their temporary name (on a char boundary) when the whole name would exceed
  255 bytes, so an existing file with a long name (made outside naiteh) can
  still be saved and renamed.
- The wrong comment is corrected.

## Out of scope

- Renaming existing files whose names are already long.
- Path-length (not name-length) limits such as Windows `MAX_PATH`.
- Names built from an existing file's stem (`backup_restore_file` copy
  `<stem>.from-…`, conflict sidecars of a user-named file) can still exceed
  255 bytes when that stem is already long.

## Impact

Rust `services/notes.rs`, `services/fs.rs`. Wiki `vault-and-data.md`
(file naming).
