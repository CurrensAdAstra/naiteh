# Tasks: d1-slug-byte-limit

```
Roles: Lead Architect=Claude Code (main session) · Developer=Claude Code (main session)
       Test Engineer=Claude Code (main session; tests written and seen failing first)
       Code Reviewer=Codex CLI (cross-model)
       Security=n/a (no new path input; names stay inside the same folder)
       Performance=n/a (constant-time name building)
```

## 1. Failing tests (red)

- [x] 1.1 `slugify_caps_bytes_so_every_derived_name_fits_255` (Korean, emoji, ASCII)
- [x] 1.2 `long_korean_title_note_can_be_created_and_saved` (reproduced "File name too long" before the fix)
- [x] 1.3 `atomic_write_saves_a_file_whose_name_is_near_255_bytes`
- [x] 1.4 `temp_names_stay_within_255_bytes_and_keep_their_marker`
- [x] 1.5 Existing `slugify_caps_length_on_a_char_boundary`: its Korean case asserted the old 80-character result (240 bytes, the defect). Expectation changed to the byte cap (50 syllables, still checked on a char boundary) and an ASCII case added for the 80-character cap — no assertion removed

## 2. Implementation

- [x] 2.1 `MAX_SLUG_BYTES` and byte trimming in `slugify` (design §1)
- [x] 2.2 `temp_name` used by `atomic_write` and `rename_entry` (design §2)

## 3. Verify and docs

- [x] 3.1 `pnpm check`
- [x] 3.2 Wiki: vault-and-data.md (file names and slugs, temporary names)
- [x] 3.3 Codex review (reviews/code-codex.md): R1 unused constant under clippy, R2 test skipped on any fixture error — both fixed
