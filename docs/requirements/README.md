# Requirements

| File | What it is |
|---|---|
| [baseline-2026-11-26.md](baseline-2026-11-26.md) | Requirements recovered from code, tests and docs at `629f599` (FR / NFR / BR / AC, existing and incomplete features). Korean. |

## Status of this folder

- The baseline is **reference, not normative**. Facts it cites (IPC shapes,
  file layout, config keys) are owned by [vault/wiki/](../../vault/wiki/index.md);
  if the two disagree, the wiki wins and the baseline gets corrected.
- Each item is tagged **[확인됨]** (stated in docs or enforced by code/tests,
  with `path:line`) or **[추론]** (inferred; the reasoning is given).
- New or changed requirements are written per change in
  `openspec/changes/<name>/specs/` (SHALL + Given/When/Then). When a change is
  archived its requirements merge into `openspec/specs/`, which becomes the
  normative requirement set over time
  ([ADR 0002](../adr/0002-wiki-facts-openspec-changes.md)).
- Reuse the IDs (FR-xx, NFR-xx, BR-xx) in proposals so changes trace back to
  the baseline. Do not renumber; mark superseded items instead.
