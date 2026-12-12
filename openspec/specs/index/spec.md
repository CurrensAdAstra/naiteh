# index Specification

## Purpose

Required behaviour of the in-memory vault index (tags, search file list,
timeline, tasks). Facts: [vault/wiki/concurrency-safety.md → Tag index](../../../vault/wiki/concurrency-safety.md).

## Requirements

### Requirement: Incremental index rebuild

After an invalidation, rebuilding a vault's index SHALL read and parse only
the Markdown files that are new or whose modification time or size changed
since the previous build, and SHALL drop files that no longer exist. The
resulting snapshot SHALL equal a full rebuild.

#### Scenario: Nothing changed
- **GIVEN** an index built for a vault with 3 notes
- **WHEN** the index is invalidated and read again without any file change
- **THEN** no note file is read and the snapshot lists the same 3 notes

#### Scenario: One note edited, one deleted
- **GIVEN** an index built for a vault with notes `a`, `b`, `c`
- **WHEN** `a` is rewritten with new tags, `c` is deleted, and the index is invalidated and read
- **THEN** exactly one file is read, the snapshot shows `a`'s new tags, and `c` is gone

### Requirement: Single-flight rebuild

Concurrent reads of an invalidated index for the same vault SHALL share one
build while no write invalidates the index during that build.

#### Scenario: Four readers at once
- **GIVEN** an invalidated index
- **WHEN** four threads read it at the same time
- **THEN** the build runs once and all four get the same snapshot
