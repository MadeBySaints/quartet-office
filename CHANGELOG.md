# Changelog

## Unreleased

### Added

- The Slides home screen now has *Open file*, *Import PPTX*, *PDF pages* and
  *Images* next to *New deck*, matching Docs and Sheets. The same actions stay
  in the editor's Insert tab.
- Docs writes real `.doc` (Word 97), `.odt`/`.fodt`, `.rtf` and `.epub` files
  and reads all of them back, so an imported document can leave in another
  format. The `.doc` writer is text only (paragraphs, list markers and table
  cells); use `.docx` or `.odt` for runs, tables and pictures. `.docx` remains
  the native Word export; `.docm` carries a preserved VBA project.
- Sheets writes real `.xls` (BIFF8), `.ods`/`.fods` and `.xlsx`/`.xlsm` files.
  An imported `.xls`, `.xlsb`, `.ods`, `.csv` or `.xlsx` workbook can export to
  any of them. `.xls` formulas are decoded from BIFF tokens for common
  functions and references; an unknown token keeps its cached value instead of
  inventing a formula.
- Slides writes real `.odp`/`.fodp` and `.pptx`/`.pptm` files, including
  positioned PDF text. An imported `.ppt`, `.odp` or `.pptx` deck can export to
  either. A genuine `.ppt` writer is not offered; the UI does not rename a
  newer format to pretend otherwise.
- Word 97-2003 (`.doc`, `.dot`) import now keeps run formatting (bold, italic,
  underline, strike, size, colour, highlight, alignment, indents), tables and
  inline OfficeArt pictures as well as paragraphs and field results.
  Headers/footers, WMF/EMF and text boxes are still counted as dropped.
- PowerPoint 97-2003 (`.ppt`, `.pps`) import now keeps picture shapes and
  geometry, the slide colour scheme and simple animation atoms as builds, plus
  slide order and title/body text. Masters, themes, SmartArt and complex effects
  are still counted as dropped.
- More formats open: flat ODF (`.fodt`/`.fods`/`.fodp`), ODF Draw (`.odg`),
  Pages/Numbers/Keynote (`.pages`/`.numbers`/`.key`) and WordPerfect (`.wpd`).
  Legacy iWork `index.xml` keeps text; a modern IWA package uses its embedded
  preview PDF. Macro-enabled templates (`.xltm`, `.potm`) open through the same
  picker as their parents. `.odg` vectors and `.wpd` formatting are named as
  skipped instead of invented.
- The Sheets grid is 10,000 × 256 with a 90-row DOM window and spacers for the
  real scroll height. The old 400 × 60 ceiling is gone from every reader.
- Excel charts import as live chart objects (bar, column, line, area, pie) and
  export as real `xl/charts/chartN.xml` plus a drawing anchor. Chart XML reads
  the cache or resolves `c:f` refs against the sheet.
- VBA is preserved, never run. A macro-enabled container keeps its
  `vbaProject.bin` as opaque bytes in the file payload, and OOXML export writes
  it back with the macro content type and relationship (`.docm`/`.xlsm`/`.pptm`).
  A project over 2 MB is refused rather than truncated.
- PDF import keeps exact page geometry: each text line becomes an editable,
  positioned text box with its size, colour and alignment. Text, free-text,
  note, link and widget annotations, field values and clipping paths import too.
  Text outside its clipping path is dropped, as the PDF paints it. Encrypted
  PDFs with the Standard security handler (RC4/AES, empty or entered password)
  open; a non-Standard handler is refused with a clear message.
- ODP/FODP export writes those positioned text boxes, so a PDF-imported page
  keeps its layout in OpenDocument as well as PPTX.
- The Docs, Sheets and Slides screens have an *Open file* button. One picker
  and one registry (`js/importers.js`) choose the reader: Word, Excel and
  PowerPoint containers (including macro-enabled and template extensions),
  OpenDocument, RTF, EPUB, plain text, HTML, CSV/TSV and the formats above. A
  new format plugs into the same dialog.
- Docs exports Markdown (`.md`) and reads it back, so headings, emphasis, code,
  lists, quotes, tables and links survive the round trip.
- `test/fixtures/` holds a real DOCX, XLSX, PPTX, PDF, CSV, text, HTML,
  Markdown, ODF, RTF and EPUB sample, plus legacy Office samples.
  `test/layout.test.js` checks that headings, bold runs, tables, pictures,
  frozen panes, merges, slide titles and CSV quotes survive the trip.

### Fixed

- Spreadsheet scrollbar jumps repaint the row window immediately, including
  jumps back to the top, resized rows and merged first-column cells. Spacer
  cells no longer corrupt the selection when clicked or dragged across.
- The hidden scrolling smoke check keeps rendering enabled and waits for a
  native scroll event and row 400 instead of using a fixed 120 ms delay.
- `.xls` import decodes BIFF formula tokens (references, ranges, operators and
  the common functions) instead of showing only the cached result. `.xls`
  export writes those formulas as real `FORMULA` records.
- PDF text outside a clip path is no longer imported as a visible box.
- ODS export now declares `xmlns:of`, so LibreOffice evaluates an exported
  `table:formula` such as `=SUM(B2:B2)*2` instead of showing an error.
- Legacy `.xls`, `.xlsb`, `.dbf`, `.wk1`, `.slk`, `.ods`, `.csv` and `.tsv`
  readers accept the new 10,000 × 256 ceiling instead of silently cutting data
  at row 400 or column 60.
- The theme control says "Match the system theme" and "Following the system
  theme". On Linux it no longer says it follows a Windows setting.

### Removed

- The "Word-compatible page (.doc)" export. It wrote HTML with a `.doc`
  extension, not a Word document. Word export is the genuine `.docx`; use
  Markdown for plain interchange.

## 3.1.0 — 2026-12-11

### Added

- Linux source build: `npm run package:linux` makes an x64 AppImage with the
  512 px PNG icon, `build.sh` runs the full source build on Linux, and the
  window icon falls back to PNG off Windows. Windows stays the supported
  platform; Linux has no installer, Start Menu entry or file associations.
- `.github/workflows/linux.yml` builds the AppImage on a clean Ubuntu runner and
  uploads it as an artifact.

### Fixed

- The left rail scrolls on a short window, so *All files*, the backup and
  restore links, *Report an issue* and the theme switch no longer sit past the
  bottom edge. Rail labels wrap inside the rail instead of being clipped.

### Notes

- Windows 10/11 x64 stays the supported platform. The Linux build is a source
  build: one AppImage, no installer, Start Menu entry or file associations.
- The Windows targets, the storage format and the app features are unchanged.

## 3.0.0 — 2026-12-06

The first public release of Quartet Office: one local-first Windows app for
Docs, Sheets, Slides and Photos.

### Highlights

- Docs with find and replace, tables, images, page setup, DOCX import/export,
  HTML/text/PDF export and safe links.
- Sheets with 60 tested formula cases, named ranges, styled XLSX import/export,
  freeze panes, conditional formatting, validation, merges and PDF/CSV export.
- Slides with a deck master, per-layout overrides, tables, image placement,
  builds, transitions, presenter view and PPTX/PDF/HTML export, plus PPTX and
  PDF/image import.
- Photos with tabs, saved and pinned projects, non-destructive crop/resize,
  layers, groups, masks, blends, curves/levels, annotation/redaction and
  Docs/Slides hand-off.
- One window, one profile, automatic rotating backups, version history, global
  file search, command palette and light/dark themes.
- BYOC Discord, Slack-compatible webhook and SMTP email connectors. Credentials
  are encrypted at rest with the OS keystore; legacy plaintext files are migrated
  atomically.
- In-app **Report an issue** link to the GitHub issue tracker.

### Distribution

3.0.0 is distributed as source code. There are no prebuilt executables in the
release. Clone or download the source, then double-click `build.cmd`; it installs
the locked dependencies, runs the tests and builds the portable app and installer
locally. This avoids distributing an unsigned downloaded executable.

### Verification

- 101 `node:test` tests covering ZIP/OOXML containers, DOCX/PPTX parsing, formulas,
  migration, path containment, packaging and installer workflows.
- Packaged headless smoke test covering the shell, every app, export containers,
  connector migration/restart, backups, accessibility, quota handling and
  security guards.
- Clean-runner installer and 2.4.1-to-3.0 upgrade checks in GitHub Actions.
- The published v3.0.0 source ZIP built from a clean profile with no `node` or
  `npm` on `PATH`: `build.cmd` downloaded the pinned private Node 22.23.5 runtime
  (SHA-256 verified), ran all 101 tests, and the packaged smoke test exited 0.

### Known limitations

Windows 10/11 x64 only. Builds are unsigned, so SmartScreen may warn. Office
import/export is structural and not lossless; see [README.md](README.md) for
details.
