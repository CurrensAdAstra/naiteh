# Design: b-h1-symlink-escape

## 1. Backup target containment

```rust
fn abs(&self, rel: &str) -> Result<PathBuf, AppError> {
    let rel = safe_rel(rel)?;
    let mut p = self.root.clone();
    for part in rel.split('/') { p.push(part); }
    let root = notes::canonicalize_lenient(&self.root)
        .ok_or_else(|| AppError::InvalidPath(..))?;
    match notes::canonicalize_lenient(&p) {
        Some(c) if c.starts_with(&root) && c != root => Ok(p),
        _ => Err(AppError::InvalidPath(format!("path escapes the backup folder: {rel}"))),
    }
}
```

The lexical path `p` is returned (not the canonical one), so a symlinked
root keeps working and error messages stay readable. A symlink *inside* the
target that resolves inside the target is still allowed.

## 2. Vault folder listing

```rust
pub fn collect_vault_md_files(vault_root: &Path, dir: &Path) -> Result<Vec<PathBuf>, AppError> {
    let (Some(root), Some(real)) = (canonicalize_lenient(vault_root), canonicalize_lenient(dir)) else { return Ok(vec![]) };
    if !real.starts_with(&root) { return Ok(Vec::new()); }
    collect_md_files(dir)
}
```

Returned paths keep the lexical `dir` prefix, so `rel_path` computation is
unchanged. `collect_md_files` itself is unchanged (its tests stay as they
are).

## 3. Interfaces

No IPC change. A backup run against a target containing an escaping symlink
fails that file's operation with `InvalidPath` (reported like any other run
error).
