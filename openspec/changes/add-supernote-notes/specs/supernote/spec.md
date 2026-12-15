## ADDED Requirements

### Requirement: Open a Supernote file in a read-only viewer (FR-SN-1)

The app SHALL let the user pick one `.note` file with a native file dialog
and show its pages read-only, one page at a time, with previous/next
navigation and zoom. The source file MUST NOT be modified.

IPC and DTO facts: [IPC API](../../../../../vault/wiki/ipc-api.md) "Supernote",
[Domain Model](../../../../../vault/wiki/domain-model.md). On-disk result:
[Vault & Data](../../../../../vault/wiki/vault-and-data.md).

#### Scenario: open and page through
- **GIVEN** a valid three-page `.note` file
- **WHEN** the user opens it and presses "Next" twice
- **THEN** the viewer shows "Page 3 of 3", "Next" is disabled, and the image shown is page 3

#### Scenario: picker dismissed
- **GIVEN** the viewer was requested
- **WHEN** the user dismisses the file dialog
- **THEN** no viewer is shown and no error is reported

#### Scenario: zoom
- **GIVEN** a page is shown at 100 %
- **WHEN** the user presses "Zoom in"
- **THEN** the page is drawn larger and the zoom label shows the new percentage; "Reset" returns to 100 %

### Requirement: Pages are rendered from all visible layers

A rendered page SHALL be the page's visible layers composited bottom to top
on a white background, at the device resolution.

#### Scenario: strokes on two layers
- **GIVEN** a page whose main layer has a black stroke and whose layer 1 has a grey stroke at another position
- **WHEN** the page is rendered
- **THEN** the image has the page's device size, both strokes are present in their tones and every other pixel is white

#### Scenario: hidden layer
- **GIVEN** a page whose layer 1 is marked not visible
- **WHEN** the page is rendered
- **THEN** layer 1's strokes are absent

### Requirement: Import a Supernote file as a note (FR-SN-2)

The app SHALL import each chosen `.note` file as one Markdown note in the
vault whose body embeds one PNG image per page in page order, stored beside
the note. The original file MUST stay untouched and existing notes MUST NOT
be overwritten.

#### Scenario: import a two-page file
- **GIVEN** a valid two-page file `Meeting 12.note` and a vault
- **WHEN** it is imported
- **THEN** `notes/supernote/meeting-12/index.md` exists with title "Meeting 12", `imported_from: supernote`, and two image links in order to `page-001.png` and `page-002.png`, both of which exist as PNG files in the same folder

#### Scenario: same name imported twice
- **GIVEN** `notes/supernote/meeting-12/` already exists
- **WHEN** `Meeting 12.note` is imported again
- **THEN** the new note is written to `notes/supernote/meeting-12-2/` and the first one is unchanged

#### Scenario: one bad file among several
- **GIVEN** two chosen files, the first not a Supernote file
- **WHEN** they are imported
- **THEN** the report counts one imported and one failed, names the failed file in its errors, and nothing was written for the failed file

#### Scenario: import from the viewer
- **GIVEN** a file is open in the viewer
- **WHEN** the user presses "Import into vault"
- **THEN** that file is imported without another file dialog and the viewer shows where the note was written

### Requirement: Malformed files are refused safely (NFR-SN-1)

A file that is not a well-formed `.note` file SHALL be refused with an error
message; it MUST NOT crash the app, allocate memory proportional to values
read from the file, or leave partial output in the vault.

#### Scenario: not a Supernote file
- **GIVEN** a file that does not start with the Supernote signature
- **WHEN** it is opened or imported
- **THEN** the operation fails with a validation error saying it is not a Supernote note file

#### Scenario: address outside the file
- **GIVEN** a file whose footer or a page address points beyond the end of the file
- **WHEN** it is opened
- **THEN** the operation fails with a validation error and does not panic

#### Scenario: corrupt layer bitmap
- **GIVEN** a page whose layer bitmap decodes to more or fewer pixels than the page has
- **WHEN** the page is rendered
- **THEN** rendering succeeds, extra pixels are discarded, missing pixels stay background, and the import records a warning for that page

### Requirement: Supernote commands are session-gated and take no path

Every Supernote command SHALL require an unlocked session, and the webview
MUST NOT be able to name a file path: files are chosen only through the
native dialog, and pages are requested by a handle to a file opened that way.

#### Scenario: stale handle
- **GIVEN** no file is open, or another file has since been opened
- **WHEN** a page is requested with an old handle
- **THEN** the request fails with a not-found error
