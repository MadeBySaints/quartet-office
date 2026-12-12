# Changelog

## Unreleased

### Added

- More formats open through the same *Open file* picker: flat OpenDocument
  (`.fodt`/`.fods`/`.fodp`) through the existing ODF reader; ODF Draw (`.odg`)
  as a deck of pages (vector shapes are counted and skipped); Pages, Numbers and
  Keynote (`.pages`/`.numbers`/`.key`) from legacy `index.xml` text or, for a
  modern IWA package, its embedded preview PDF; and WordPerfect (`.wpd`)
  paragraphs (formatting is skipped). Macro-enabled Excel and PowerPoint
  templates (`.xltm`/`.potm`) open through the existing readers.
- Word 97-2003 (`.doc`, `.dot`) opens through *Open file* as editable text.
  Paragraphs and field results are kept; table layout, pictures and fields are
  counted and named as dropped.
- PowerPoint 97-2003 (`.ppt`, `.pps`) opens as an editable deck. Slide order,
  titles and body text are kept; layout and pictures are counted and named as
  dropped.
- The Docs, Sheets and Slides screens have an *Open file* button. One picker
  and one registry (`js/importers.js`) choose the reader: Word macro and
  template containers (`.docx`, `.docm`, `.dotx`, `.dotm`), Excel (`.xlsx`,
  `.xlsm`, `.xltx`), PowerPoint (`.pptx`, `.pptm`, `.potx`, `.ppsx`), plain
  text, HTML and CSV/TSV. A new format plugs into the same dialog.
- OpenDocument files open as editable content: `.odt`/`.ott` in Docs,
  `.ods`/`.ots` in Sheets and `.odp`/`.otp` in Slides. Text runs, lists,
  tables, pictures, formulas, merges, notes and slide order are kept;
  unsupported objects are counted and named in the toast.
- Docs opens RTF, Markdown and EPUB through the same *Open file* picker. RTF
  keeps paragraphs, bold/italic/underline, bullets, numbered items and simple
  tables; EPUB follows the reading order and brings chapter pictures in under
  the Docs image budget; a DRM-locked book is refused.
- Docs exports Markdown (`.md`) and reads it back, so headings, emphasis, code,
  lists, quotes, tables and links survive the round trip.
- Sheets opens Excel 97-2003 (`.xls`), Excel binary (`.xlsb`), dBase
  (`.dbf`), Lotus 1-2-3 (`.wk1`) and SYLK (`.slk`) workbooks. Values, sheet
  names, merges, simple styles and dates are kept where the format carries
  them; the import summary names what was not kept.
- Slides can import a PDF as editable text. A dependency-free reader expands
  the cross-reference table or stream, the page tree, Flate content streams and
  fonts (ToUnicode or WinAnsi), then puts the text in the slide title and body,
  pictures in free-placed layers and painted paths in one vector layer. Text
  flows into the slide body, so the original line positions are not rebuilt as
  free text boxes; forms, annotations and clipping are not imported. Encrypted
  PDFs are refused; scanned or unreadable pages still fall back to page images.
- `test/fixtures/` holds a real DOCX, XLSX, PPTX, PDF, CSV, text, HTML,
  Markdown, ODF, RTF and EPUB sample, plus legacy Office samples.
  `test/layout.test.js` checks that headings, bold runs, tables, pictures,
  frozen panes, merges, slide titles and CSV quotes survive the trip.

### Fixed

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
