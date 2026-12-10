# notes Specification

## Purpose

Required behaviour of note files: naming and writing. Naming facts live in
[vault/wiki/vault-and-data.md → File names and slugs](../../../vault/wiki/vault-and-data.md).

## Requirements

### Requirement: File names fit the filesystem limit

A slug generated from a title SHALL be at most 80 characters and at most 150
UTF-8 bytes, so that the note file, its `-N` disambiguated and conflict
variants, and the temporary file used to write it all have names of at most
255 bytes.

#### Scenario: Long Korean title
- **GIVEN** a title of 200 Korean syllables
- **WHEN** a note is created from it
- **THEN** its slug is at most 150 bytes and the note is created and saved without a "name too long" error

### Requirement: Saving a long-named file

Writing or case-renaming a file whose own name is close to 255 bytes SHALL
NOT fail because of the temporary name used during the operation.

#### Scenario: Existing 250-byte name
- **GIVEN** a note whose file name is 250 bytes
- **WHEN** it is saved
- **THEN** the save succeeds and no temporary file is left behind
