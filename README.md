# Quartet Office

**Docs, Sheets, Slides and Photos in one local-first Windows desktop app.**

Quartet Office is a small office suite built around a single window and a single
local profile. There is no account, no cloud sync and no telemetry. Documents,
workbooks, decks and photo projects stay on the machine unless you explicitly
export or share them.

[Download the latest release](https://github.com/MadeBySaints/quartet-office/releases/latest) ·
[Report a bug](https://github.com/MadeBySaints/quartet-office/issues/new/choose) ·
[MIT licensed](LICENSE)

> [!NOTE]
> The Windows builds are currently unsigned. Windows SmartScreen may show
> **“Windows protected your PC”** the first time you run the installer or the
> portable executable. Choose **More info → Run anyway** only if you downloaded
> it from this repository's Releases page.

## Screenshots

The screenshots below come from a live run with a seeded scratch profile. The
content is sample data created for the README, not a mockup.

| Docs | Sheets |
| --- | --- |
| ![Docs editing a launch brief](docs/screenshots/docs.png) | ![Sheets showing a quarterly budget](docs/screenshots/sheets.png) |

| Slides | Photos |
| --- | --- |
| ![Slides editing an all-hands deck](docs/screenshots/slides.png) | ![Photos editing a poster](docs/screenshots/photos.png) |

## What is inside

### Docs

Write long-form documents with headings, lists, tables, images and links. Find
and replace across the open document or every document; insert images with an
automatic size budget; export to Word (`.docx`), HTML, plain text or PDF; import
Word documents with headings, runs, lists, tables and pictures.

### Sheets

Build workbooks with formulas, named ranges, cross-sheet references, formats,
borders, merged cells, frozen rows, conditional formatting and list/number
validation. Import styled `.xlsx` files and export workbooks with styles,
merges, rules and validation. PDF and CSV export are included; charts that a
spreadsheet format cannot carry are reported instead of silently dropped.

### Slides

Create decks with a deck master, per-layout overrides, rich text, images, tables,
element builds and transitions. Present in a separate presenter window with
speaker notes, next-slide preview and a timer. Export to PowerPoint (`.pptx`),
PDF or HTML; import PowerPoint decks with themes, layouts and grouped pictures.

### Photos

Edit photos on a Fabric.js canvas with tabs, saved and pinned projects,
non-destructive crop and resize, tone controls, curves and levels, layers,
groups, masks, blends, text, shapes, annotation and redaction. Export PNG/JPEG
or hand an image to Docs or Slides.

### One window, real hand-offs

The rail switches between programs without opening another window. A table or
chart can move from Sheets into Docs; an image can move from Photos into Docs or
Slides. The file browser, command palette, global search, version history,
backups and theme settings are shared by the suite.

### Connectors are bring-your-own

Discord, Slack-compatible webhooks, generic webhooks and SMTP email use
credentials you provide. The renderer never receives a token or SMTP password;
the main process holds it and performs the request. Requests go only to the
endpoint you configure. There is no bundled key, relay or analytics service.

## Install

### Requirements

- Windows 10 or Windows 11, 64-bit
- About 250 MB free disk space for an installed copy
- No account and no network connection for the core apps

### Installer

1. Open the [latest release](https://github.com/MadeBySaints/quartet-office/releases/latest).
2. Download `Quartet-Office-Setup-3.0.0.exe`.
3. Run it and follow the per-user installer. It does not require administrator
   rights.
4. If SmartScreen appears, choose **More info → Run anyway** after checking that
   the file came from this repository.

Each release also includes `SHA256SUMS.txt`. On Windows you can verify a
download with `certutil -hashfile "Quartet-Office-Setup-3.0.0.exe" SHA256` and
compare the result before running it.

The installer creates a **Quartet Office** Start Menu entry and registers
`.docx`, `.xlsx` and `.pptx` as optional **Open with** choices. It does not take
over your default handler. Uninstalling keeps `%APPDATA%\Quartet Office` so your
documents are not deleted.

### Portable

Download `Quartet-Office-3.0.0-Portable.exe` from the same release if you prefer
no installer.
The portable build and the installed build share the same profile location.

### Upgrading

Install a newer setup over the old one. The installer preserves the profile and
removes retired Start Menu/desktop shortcuts from the five-app 2.4.1 layout.
Back up from the rail before a major upgrade if the files matter.

## Where your data lives

| Data | Location |
| --- | --- |
| Documents, workbooks and decks | `%APPDATA%\Quartet Office\Local Storage\leveldb\` (managed by the app) |
| Photo projects | `%APPDATA%\Quartet Office\photos\` |
| Automatic backups (last 7) | `%APPDATA%\Quartet Office\backups\` |
| Per-file version snapshots (last 10) | `%APPDATA%\Quartet Office\versions\` |
| Connector credentials | `%APPDATA%\Quartet Office\connectors.json` — an OS-encrypted `safeStorage`/DPAPI envelope |
| Full JSON backup | Rail → **Back up** (downloads one file) |

Connector credentials are encrypted at rest with the Windows user account. They
are not included in automatic backups or the JSON backup. A copied profile or a
different Windows account cannot decrypt them; re-enter the credential there.

## Privacy and security

- **No telemetry, accounts, ads or cloud sync.** The app makes no network request
  unless you use a connector or open a link.
- **The renderer has no Node access.** The shell uses context isolation, a
  sandboxed preload bridge, a navigation guard and a Content Security Policy.
- **Connector credentials stay in the main process.** The UI receives only a
  redacted summary and cannot read the token back.
- **Links open in your browser.** The app window cannot navigate away from its
  own origin.
- **Imports are treated as data.** Word, Excel, PowerPoint and PDF imports are
  parsed structurally; unsupported objects are reported and skipped rather than
  executed.

Found a vulnerability? Please follow [SECURITY.md](SECURITY.md) instead of
opening a public issue with details or credentials.

## Known limitations

Quartet is deliberately a focused local desktop suite, not a replacement for
every Microsoft Office feature:

- Windows 10/11 x64 only.
- The installers and portable executables are **unsigned**, so SmartScreen and
  some antivirus products may warn. See [docs/SIGNING.md](docs/SIGNING.md) for
  the free and paid signing paths and their trade-offs.
- DOCX/PPTX/XLSX import is structural, not lossless. Themes, masters, effects,
  charts, SmartArt and unsupported media may be dropped or reported.
- XLSX export carries values, styles, merges, conditional rules and validation;
  charts are reported as not exported.
- There is no real-time collaboration, cloud storage or automatic updater yet.
  Check the Releases page for new versions.
- “Office” in the product name is descriptive; Quartet Office is not affiliated
  with or endorsed by Microsoft.

## Development

Quartet is plain HTML/CSS/JS in an Electron shell. There is no build step for the
renderer and no framework.

```bash
npm install
npm start              # run the app with one window
npm test               # node:test: ZIP/DOCX/PPTX/formula/migration/path/package tests
npm run package        # build the portable executable in dist/office/
npm run installer      # build the per-user NSIS setup in dist/installers/office/
```

See [AGENTS.md](AGENTS.md) for the architecture and conventions,
[index.md](index.md) for the file map and [wiki.md](wiki.md) for the data model,
packaging notes and troubleshooting.

The README screenshots can be regenerated from a seeded scratch profile with:

```bash
QUARTET_USER_DATA="$TEMP/qo-readme-shots" \
  npx electron desktop/capture-readme.js
```

This writes `docs/screenshots/{docs,sheets,slides,photos}.png`.

## Reporting bugs and contributing

Use the **Report an issue** link in the app's rail, or open the
[issue chooser](https://github.com/MadeBySaints/quartet-office/issues/new/choose).
Please include:

- the Quartet Office version (currently **3.0.0**),
- Windows version and whether you used the installer or portable build,
- clear steps to reproduce, expected and actual behavior,
- a screenshot or a minimal sample file when it is safe to share.

**Never paste Discord tokens, webhook URLs, SMTP passwords or private document
contents into an issue.**

Pull requests are welcome. Keep changes small and focused, preserve existing
storage keys and file formats, run `npm test`, and include a regression test for
a bug fix. Read [CONTRIBUTING.md](CONTRIBUTING.md) first.

## License

Quartet Office is released under the [MIT License](LICENSE).

Third-party notices are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
The packaged Windows app also includes Electron's `LICENSE.electron.txt` and
Chromium's `LICENSES.chromium.html`.

## Credits

Built with [Electron](https://www.electronjs.org/) and
[Fabric.js](https://fabricjs.com/). Fabric.js is vendored unmodified under its
MIT license; its notice is in [vendor/fabric.LICENSE](vendor/fabric.LICENSE).
The Quartet Office name and icon are part of this project.
