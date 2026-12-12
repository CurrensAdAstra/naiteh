# Design: d1-slug-byte-limit

## 1. Slug cap

```rust
pub const MAX_SLUG_CHARS: usize = 80;
pub const MAX_SLUG_BYTES: usize = 150;
```

After collecting up to `MAX_SLUG_CHARS` chars, pop chars while
`slug.len() > MAX_SLUG_BYTES`, then trim trailing `-`, `.`, space as before.
`avoid_windows_reserved` only ever applies to short ASCII stems.

Budget (bytes): slug 150 + `-9999` 5 + `.conflict-2026-05-09T10-00-00` 29 +
`.md` 3 = 187 for the longest real name; the temp name adds `.` + `.tmp.` +
`<pid ≤ 10>-<nanos ≤ 19>-<counter ≤ 20>` ≤ 57 → 244 ≤ 255.

## 2. Temporary names

`fn temp_name(file_name: &str, marker: &str) -> String` builds
`.{prefix}{marker}{suffix}` where `prefix` is `file_name` cut on a char
boundary so the total is ≤ `MAX_NAME_BYTES = 255`. Used by `atomic_write`
and `rename_entry`. The watcher and backup recognise temp names by marker
only, so a shortened prefix changes nothing else.

## 3. Interfaces

No IPC change.
