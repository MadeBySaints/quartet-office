# Quartet Office

**Docs, Sheets, Slides and Photos in one local-first desktop app.**

Quartet Office is a small office suite built around a single window and a single
local profile. There is no account, no cloud sync and no telemetry. Documents,
workbooks, decks and photo projects stay on the machine unless you explicitly
export or share them.

[Build from source](BUILDING.md) ·
[Report a bug](https://github.com/MadeBySaints/quartet-office/issues/new/choose) ·
[MIT licensed](LICENSE)

> [!IMPORTANT]
> Quartet Office is distributed as **source code**, not as a prebuilt download.
> On Windows, double-click **`build.cmd`**. On Linux, run **`./build.sh`**. The
> script installs the build dependencies, tests the app and builds the local
> outputs. Nothing is code-signed, and no prebuilt binary is published.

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
automatic size budget; export to Word (`.docx`), Markdown, HTML, plain text or
PDF; import Word documents with headings, runs, lists, tables and pictures,
plus RTF, Markdown, EPUB and OpenDocument, and export to genuine `.doc`,
`.odt`/`.fodt`, `.rtf` or `.epub` instead of only the native `.docx`.

### Sheets

Build workbooks with formulas, named ranges, cross-sheet references, formats,
borders, merged cells, frozen rows, conditional formatting and list/number
validation. Import styled `.xlsx`, `.xls`, `.ods` or `.csv` files and export
workbooks with styles, merges, rules, validation, formulas and real charts to
`.xlsx`, `.xls`, `.ods` or `.fods`. The grid holds 10,000 × 256 cells and paints
a 90-row window. PDF and CSV export are included.

### Slides

Create decks with a deck master, per-layout overrides, rich text, images, tables,
element builds and transitions. Present in a separate presenter window with
speaker notes, next-slide preview and a timer. Export to PowerPoint (`.pptx`),
OpenDocument (`.odp`/`.fodp`), PDF or HTML; import PowerPoint and ODP decks
with themes, layouts and grouped pictures from the home screen, or open a PDF
or image set there.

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

## Build it yourself

There are **no prebuilt downloads**. The source is the distribution. Windows is
the supported platform; Linux x64 is a source build. The detailed guide is
[BUILDING.md](BUILDING.md).

### What you need

- Windows 10 or Windows 11, 64-bit, **or** Linux x64.
- Internet access for the first build (npm packages, Electron and NSIS on
  Windows).
- About 1 GB free for dependencies and output.
- On Windows, no Node.js install is required: `build.cmd` uses Node 20+ if
  present, otherwise downloads a private Node 22 runtime into `.build/` and
  verifies its SHA-256.
- On Linux, install Node.js 20+ and npm first.
- No Git required; no administrator rights.

### Double-click build

1. **Clone** the repository:
   ```bash
   git clone https://github.com/MadeBySaints/quartet-office.git
   ```
   Or use **Code → Download ZIP**, then **Extract All**. If you downloaded a ZIP
   that Windows marks as blocked, right-click it → **Properties** → **Unblock**
   before extracting; the build script is otherwise still a downloaded file.
2. Open the source folder and double-click **`build.cmd`**.
3. Wait while it installs the lockfile dependencies, runs the 103-test suite and
   builds both outputs. The first build usually takes 5–10 minutes.
4. The console prints the paths and offers to open the build folder.

### Build on Linux

Linux has a script instead of a double-click file:

```bash
git clone https://github.com/MadeBySaints/quartet-office.git
cd quartet-office
chmod +x build.sh
./build.sh
```

It runs the same steps as the Windows builder and writes one AppImage. Linux
needs FUSE to run an AppImage; if FUSE is missing, start it with
`--appimage-extract-and-run`. There is no installer, Start Menu entry or file
association on Linux: run the AppImage from where you keep it, and open files
from inside the app. Connector credentials need a system keyring (`libsecret` or
`gnome-keyring`); without one, Quartet reports that saving failed instead of
writing the credential in plain text.

### Build outputs

| Output | Use |
| --- | --- |
| `dist\office\Quartet Office.exe` | Portable app; no installer |
| `dist\office\win-unpacked\Quartet Office.exe` | Unpacked app |
| `dist\installers\office\Quartet Office Setup 3.1.0.exe` | Per-user installer with Start Menu and optional Open With entries |

| `dist/linux/quartet-office-3.1.0-x86_64.AppImage` | Linux source build; no installer |
| `dist/linux/linux-unpacked/quartet-office` | Unpacked Linux app (console output works here) |

The installer never takes over your default document handler and keeps
`%APPDATA%\Quartet Office` on uninstall. The portable and installed builds share
the same profile. The Linux AppImage is a source build: no installer, no Start
Menu entry and no Open With entries.

### Why build from source?

A locally built executable has no Mark-of-the-Web, so it normally avoids
SmartScreen’s downloaded-file warning. The build is still **unsigned**: Windows
cannot verify a publisher, and antivirus or Smart App Control may still warn.
There is no certificate to buy and no signing step.

### Updating

From a clone, run `git pull` and double-click `build.cmd` again. If you used a
ZIP, extract the newer version to a new folder and build there. Your profile in
`%APPDATA%\Quartet Office` is not touched by either the build or the source
folder. Back it up from the rail before a major change if the files matter.

## Where your data lives

| Data | Location |
| --- | --- |
| Documents, workbooks and decks | `%APPDATA%\Quartet Office\Local Storage\leveldb\` (managed by the app) |
| Photo projects | `%APPDATA%\Quartet Office\photos\` |
| Automatic backups (last 7) | `%APPDATA%\Quartet Office\backups\` |
| Per-file version snapshots (last 10) | `%APPDATA%\Quartet Office\versions\` |
| Connector credentials | `%APPDATA%\Quartet Office\connectors.json` — an OS-encrypted `safeStorage`/DPAPI envelope |
| Full JSON backup | Rail → **Back up** (downloads one file) |

On Linux the profile is `~/.config/Quartet Office`; `photos/`, `backups/`,
`versions/` and `connectors.json` sit under it in the same way.

Connector credentials are encrypted at rest with your OS user account (DPAPI on
Windows, the system keyring on Linux). They are not included in automatic
backups or the JSON backup. A copied profile or a different OS account cannot
decrypt them; re-enter the credential there.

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

- Windows 10/11 x64 is the supported platform. Linux x64 builds from source as
  an AppImage, without an installer, Start Menu entry or file associations.
- Builds are **unsigned**. Building locally normally avoids the downloaded-file
  SmartScreen warning, but Windows Smart App Control and antivirus products can
  still warn. See [docs/SIGNING.md](docs/SIGNING.md) if you ever want a
  maintainer-signed binary instead.
- DOCX/PPTX/XLSX/ODF import is structural, not lossless. Themes, masters,
  effects, SmartArt and unsupported media may be dropped or reported. Legacy
  `.doc`/`.ppt` keep more formatting and pictures but still not every effect.
- A genuine PowerPoint 97 `.ppt` writer is not offered; Slides exports `.pptx`
  or `.odp`. The `.doc` writer is text only; use `.docx` or `.odt` for
  formatting, tables and pictures. ODF, RTF and EPUB cannot carry VBA.
- PDF import keeps positioned text, forms and notes, but rotated glyphs, live
  form behaviour and some annotation appearance are approximate. Only the
  Standard PDF security handler is supported.
- There is no real-time collaboration, cloud storage or automatic updater yet.
  Pull the latest source and rebuild to update.
- “Office” in the product name is descriptive; Quartet Office is not affiliated
  with or endorsed by Microsoft.

## Development

Quartet is plain HTML/CSS/JS in an Electron shell. There is no build step for the
renderer and no framework.

```bash
npm ci                  # install the lockfile exactly (or double-click build.cmd)
npm start              # run the app with one window
npm test               # node:test: ZIP/OOXML/PDF/ODF/formula/writer/migration/path/package tests
npm run package        # build the portable executable in dist/office/
npm run package:linux  # build the Linux x64 AppImage in dist/linux/
npm run installer      # build the per-user NSIS setup in dist/installers/office/
```

For a non-developer build, use [BUILDING.md](BUILDING.md) and the double-click
`build.cmd`; it handles Node, dependencies, tests and both outputs.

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

- the Quartet Office version (currently **3.1.0**),
- your OS and version, and whether you used `build.cmd`, `build.sh` or a manual
  build,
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
