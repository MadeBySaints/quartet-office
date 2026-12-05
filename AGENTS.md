# Quartet Office — agent guide

Read this first in a new session. `index.md` maps every file and every place data
lives; `wiki.md` explains how the pieces fit together and how to verify a change.

Last verified: 2026-12-05 · app version 2.4.1 · theme switching, ribbon tabs, command
palette and global file search, Docs find & replace plus images/tables/page setup,
Sheets fills/borders/merges/named ranges/number formats/cross-sheet formulas and
XLSX/PDF (styled XLSX import **and** styled export), slide rich text, free-placed
images, a deck master, slide and element builds, transitions, numbers,
PPTX/PDF/HTML export and `.pptx` import, the File backstage, undo/redo, per-file
version history, automatic rotating backups, Photos (a Fabric.js photo editor with
tabs, saved projects, annotation/redaction and Docs/Slides hand-off) and BYOC
Discord, Slack, Teams and Email (SMTP) connectors in place.

## What this is

A local-first desktop suite (Docs, Sheets, Slides, Photos) built as plain
HTML/CSS/JS inside an Electron shell. No server, no accounts, and no network
calls except the connector the user configures with their own credential.
Documents live in the Electron profile's `localStorage`. Photos keeps its pixels
out of that store: every photo is a tab, serialised to `photos\*.json` in the
profile after each edit, and still exported to disk on demand. Five portable Windows builds share one profile so every app sees the same documents.

The chrome borrows Office's shape (ribbon with Home/Insert/View tabs, a “Tell me”
command search) on a Crownforge-style palette: near-black violet surfaces, gold
accents and a serif display face in dark mode, warm parchment in light. Both
themes are one token set — see `styles.css` and `wiki.md` §7.

## Hard rules

1. **No fake activity, no bundled credentials.** Nothing appears or is sent by
   itself, and Quartet ships no API keys. The Discord and Slack/webhook
   connectors use credentials the user pastes into their own profile —
   `%APPDATA%\Quartet Office\connectors.json`, written only by `desktop/main.js`.
   Never put a token or webhook URL in the renderer, a document, a backup, a
   build or this repository.
2. **Do not move the profile.** `desktop/main.js` sets
   `userData = %APPDATA%\Quartet Office`. Users' documents live there. Changing
   it orphans their data.
3. **One process owns the profile.** All builds share it, so the single-instance
   lock plus `second-instance` forwarding in `desktop/main.js` must stay. Two
   Chromium instances on one profile corrupts storage.
4. **The renderer gets no Node.** Only `window.desktop` from
   `desktop/preload.js` crosses the bridge (`contextIsolation: true`,
   `nodeIntegration: false`). Keep it that way.
5. **Existing files must keep opening.** Storage keys are a contract — see
   `wiki.md` → Data model. Widen shapes additively (`normalize()` in
   `js/slides.js` is the pattern); never rename or drop a key without a migration
   in `js/shared.js` (`migrate()`).
6. **No frameworks, no bundler, no npm runtime dependencies.** Vanilla JS IIFEs
   on `window.App`, one stylesheet, one HTML file. The single exception is
   Fabric.js 7.4.0 (MIT), vendored unmodified as `vendor/fabric.min.js` with its
   licence in `vendor/fabric.LICENSE`; it powers Photos only. Keep third-party
   code to that one UMD file — no bundler, no `require` in the renderer. Dev deps
   are Electron and electron-builder only.
7. **Colours come from tokens, never literals.** Every surface, border and text
   colour in `styles.css` is a `var(--…)`; the two themes are just two blocks of
   values. A hard-coded `#fff` is a dark-mode bug waiting to happen.
8. **The theme key is read twice.** `index.html` has a tiny inline script that
   reads `quartet.theme` before first paint to avoid a flash; `js/shared.js`
   owns the real logic. Rename the key in one place and update the other.

## Where to look

| Task | File |
| --- | --- |
| Anything in the UI layout / ribbon buttons | `index.html`, `styles.css` |
| Theme tokens, light/dark values, new surfaces | `styles.css` (`:root[data-theme=…]`) |
| Theme switching, ribbon tabs, command palette | `js/shared.js` |
| Undo/redo stacks, file-action history | `js/shared.js` (`history`, `Files` pushes) |
| Automatic rotating backups (disk, via IPC) | `js/shared.js` (`autoBackup`), `desktop/main.js` (`quartet:backup-*`) |
| File backstage (recent / new / import / export / print) | `js/shared.js` (`BACKSTAGE`), markup in `index.html` |
| Docs find & replace | `js/docs.js` |
| Sheets sort, freeze row, conditional formatting | `js/sheets.js` |
| Sheets grid size, insert/delete row or column | `js/sheets.js` (`grow`, `restructure`, `remapRefs`) |
| Slide layouts and deck themes | `js/slides.js` (`LAYOUTS`, `THEMES`) |
| Storage, file index, modals, backup/restore, startup | `js/shared.js` |
| File browser cards used by Docs/Sheets/Slides | `js/home.js` |
| Document editor, import/export | `js/docs.js` |
| Workbook, formulas, tabs, charts | `js/sheets.js`, `js/charts.js` |
| Deck editor, present mode, export | `js/slides.js` |
| Cross-app insert / hand-off | `js/bridge.js` |
| Connectors view, BYOC credential forms, Discord/Slack/webhook send | `js/connectors.js` |
| ZIP container behind `.docx` and `.xlsx` | `js/zip.js` (tested by `test/zip.test.js`) |
| Docs images, tables, page setup, `.docx` | `js/docs.js` (`docxBlob`, `wordBlocks`) |
| PDF export (print in a hidden window) | `js/shared.js` (`App.pdf`), `desktop/main.js` (`quartet:pdf-save`) |
| Excel import (unzip + XML) | `desktop/main.js` (`quartet:xlsx-pick`), `js/sheets.js` (`importWorkbook`) |
| Version history (per-file snapshots) | `js/shared.js` (`App.versions`), `desktop/main.js` (`quartet:version-*`) |
| Search every file | `js/shared.js` (`searchAll`, `#gsearch`) |
| Slack / Teams / generic webhook | `js/connectors.js`, `desktop/main.js` (`quartet:webhook-*`) |
| PowerPoint export | `js/pptx.js` (`App.pptx.build`), button in `js/slides.js` |
| PowerPoint import | `js/pptx.js` (`App.pptx.read`), `quartet:pptx-pick` in `desktop/main.js` |
| Deck master, element builds | `js/slides.js` (`masterValues`, `applyMaster`, `buildTargets`), `styles.css` |
| Named ranges | `js/sheets.js` (`book.names`, `openNames`) |
| Slide animations and Apply to all | `js/slides.js`, rules in `styles.css` |
| Email (SMTP) connector | `js/connectors.js` (`mail*`), `desktop/main.js` (`quartet:mail-*`, `smtpSession`) |
| Photo editor: tabs, saved projects, canvas, layers, crop ratios, tone stack, presets, text, shapes, annotation/redaction, brush, export, Docs/Slides hand-off | `js/photos.js` (Fabric.js is `vendor/fabric.min.js`) |
| Window, menu, protocol, packaging identity, smoke test | `desktop/main.js` |
| Discord requests, connector credential file | `desktop/main.js` (connectors section) |
| Page ↔ shell API | `desktop/preload.js` |
| Build script (five apps) | `desktop/package-apps.js` |
| Install + desktop shortcuts | `desktop/make-shortcuts.ps1` |
| Icons (generated from code) | `build/make-icons.py` → `assets/icons/` |

## Commands

```bash
npm test                  # node:test — the ZIP container used by .docx/.xlsx
npm start                 # hub window (dev, all apps in one window)
npm run docs              # docs-only window, same for sheets/slides/photos
npm run package           # build all five portable exes (~8 min total)
npm run package -- docs   # rebuild just one
npm run shortcuts         # copy builds to %LOCALAPPDATA%\Programs + rewrite Desktop shortcuts
python build/make-icons.py   # redraw the five icons (run before packaging if changed)
```

## Verifying a change

Minimum: `node --check` on every touched JS file and `npm test`, then start
`npm start` and look at the app. That is enough for ordinary UI work.

Export containers are the one place a silent break is invisible: `.docx` and
`.xlsx` are OOXML inside a stored ZIP, so if an export will not open, check the
ZIP entries first (`js/zip.js` is dependency-free and tested).

For anything touching the shell, packaging or data, use the **headless smoke test**
— it opens hidden windows, prints results, and exits with a status:

```bash
QUARTET_USER_DATA="$TEMP/qo-smoke" \
  "dist/docs/win-unpacked/Quartet Docs.exe" --smoke
```

`QUARTET_USER_DATA` is the supported way to point a run at a scratch profile
(`desktop/main.js`). **`APPDATA` does not work on Windows** — Electron resolves
appData through the shell, not the environment variable, so every run would grab
the real profile and fight the running app for the single-instance lock.

Expect `SMOKE {...}` with `desktop:true`, `store:true`, `apps:"docs,photos,sheets,slides"`,
`SMOKE_BUILD docs profile=…\Quartet Office icon=docs.ico`,
`SMOKE_FEATURES {"ruleFill":"rgb(255, 0, 0)","slideTheme":"midnight","slideLayout":"title","backstage":true,…}`,
`SMOKE_GROWTH {"before":480,"after":900,"undone":"1","redone":"42","structRows":11,…,"backupOk":true,…}`
(growth, undo/redo, file-restore undo, row insertion and an automatic backup),
`SMOKE_V23 {"pptxBytes":14089,"pptxParts":true,"pptxSlides":1,"pptxXmlErrors":0,"pptxImported":1,"pptxImportedTitle":"Smoke deck","pptxImportedBody":"…","pptxImportedImages":1,"namedRange":"7","xlsxBytes":4656,"xlsxStyles":true,"xlsxStyledCell":true,"xlsxDateCell":true}`
(a real `.pptx` ZIP is built, every required part is present, every XML part
parses, the deck reads back through `App.pptx.read()` with its title, body and
image, `=SUM(TOTAL)` resolves through a named range to 7, and a styled `.xlsx`
carries its xf, solid fill, custom money format and date serial. Both files are
left as `__smoke.pptx` / `__smoke.xlsx` in the scratch profile for a converter to
open),
`SMOKE_CONNECTORS {"desktopApi":true,"noCred":true,"view":true,"tokenField":true,"saved":true,"redacted":true,"hasSecret":true,"cleared":true}`
(the connector view mounts, a credential is written and read back without the
secret, and a send with no credential fails instead of pretending to work),
`SMOKE_MAIL {"desktopApi":true,"noCred":true,"rejected":true,"saved":true,"redacted":true,"host":"127.0.0.1","readBack":true,"sent":true,"cleared":true,"gone":true,"delivered":true,"deliveredMessage":true}`
(an invalid account is refused, a saved one reads back without its password, a
message is actually sent through a loopback SMTP server that records it —
EHLO/AUTH/MAIL/RCPT/DATA — then Forget removes the account; nothing leaves the
machine),
`SMOKE_PHOTOS {"fabric":true,"opened":true,"objects":2,"adjusted":true,"png":true,"twoX":true,"preset":true,"arrow":true,"badge":true,"redacted":true,"saved":true,"reopened":true,…}`
(an opened image, text, adjustment, 1× and 2× PNGs, a preset, arrow, step badge,
redaction, then a project save and reopen that restores 5 layers at 64 × 48) and a
`SMOKE_HANDOFF` line with `name:"__smoke sheet"`, `cell:"7"`. Exit code 0
means every one of those passed. Delete the scratch profile afterwards.

Two things silence the smoke run (it prints `SMOKE_LOCKED` only when the lock is
the cause):

- **No scratch profile was given.** Without `QUARTET_USER_DATA`, the run shares
  the real profile and the app-wide single-instance lock, so it quits while any
  Quartet window is open.
- **`NODE_OPTIONS` is set in the shell.** Packaged Electron refuses most of them
  and can die before `whenReady`. Prefix with `env -u NODE_OPTIONS` (Git Bash).

```bash
env -u NODE_OPTIONS QUARTET_USER_DATA="$TEMP/qo-smoke" \
  "dist/docs/win-unpacked/Quartet Docs.exe" --smoke
```

**Do not launch visible windows as a test unless the user asked for it** — extra
windows and error dialogs on their desktop are disruptive. Use `--smoke`.

## Packaging gotchas (learned the hard way)

- **electron-builder cannot be invoked twice in one process** — the second call
  fails with `Cannot read properties of null (reading 'from')`.
  `desktop/package-apps.js` therefore spawns one child process per app.
- **The portable `.exe` does not forward stdout.** Smoke output only appears from
  `dist/<app>/win-unpacked/Quartet <App>.exe`.
- **A portable run has two processes**: the NSIS stub and the extracted app. The
  stub has no window. Count *window owners*, not processes, when checking the
  single-instance lock.
- **`build/` is excluded from the app bundle** (it is electron-builder's build
  resources dir). Runtime assets must live outside it — icons are in `assets/`.
- **`nativeImage` cannot read from inside an asar.** The window icons ship
  unpacked through `extraResources` (`resources/icons/`).
- **`signExecutable: false`** keeps icon/version editing while skipping signing.
  Do not go back to `signAndEditExecutable: false` or the exe loses its icon.
- **Page `<title>` overrides the window title**, so `js/shared.js` and each app
  set `document.title` explicitly in single-app mode.
- Each exe is ~106 MB (a full Electron runtime). The installed set is ~528 MB.
- **Ribbon visibility is driven by `data-tab`.** `ribbonTab()` hides every
  `[data-tab]` element whose value isn't the active tab. Controls that must stay
  (back button, file name, saved indicator) simply carry no `data-tab` — adding
  one by accident makes the control vanish on other tabs.
- **The command palette clicks real buttons.** Its actions call
  `$("#docs-new").click()` etc., so keep those ids stable and the buttons in the
  document even when their tab is hidden.
- **Theme changes must repaint, not reload.** Everything reads CSS variables; if
  a component looks wrong in one theme, fix the token, not the component.
- **Theme buttons are queried as `button[data-theme-pref]`.** `<html>` also carries
  `data-theme-pref` (the pre-paint script), so a bare attribute selector is
  matched by `closest()` on every click and re-applies the theme with a toast.
  Keep `applyTheme()` and the document click handler scoped to buttons.
- **The File tab is not a ribbon tab.** It carries `.file-rtab` (no `data-rtab`)
  and opens the backstage overlay instead of switching panels; `ribbonTab()`
  skips it deliberately.
- **Conditional rules and slide looks are data, not CSS classes.** Rules live on
  `tab.rules` and are evaluated in `paintCell`; a slide's `layout` and the deck's
  `theme` are stored in the file payload, so old files open with defaults.
- **Undo is snapshot-based and per file.** `js/sheets.js` and `js/slides.js`
  compare a snapshot on every save and push one entry per save burst, so *every*
  mutation must end in `saveNow()`/`save()` or it cannot be undone. `open()`
  clears that app's stack — never let entries survive a file switch.
- **The grid size is data.** `book.rows`/`book.cols` are stored, capped at
  400 × 60 (`MAX_ROWS`/`MAX_COLS`); `restructure()` remaps cell keys, styles,
  formulas, charts and conditional rules when a row or column is inserted.
- **Automatic backups never touch localStorage.** They are JSON files in
  `%APPDATA%\Quartet Office\backups\`, written through IPC and rotated to seven.
  The renderer's store is too small to hold a second copy of itself.
- **PDF, DOCX and XLSX are real files, not downloads.** PDF is printed by a
  hidden `BrowserWindow` in `desktop/main.js`, so the page you print must be a
  complete standalone HTML string (inline images, no app CSS). DOCX/XLSX are
  built in the renderer with `App.Zip` (stored entries, no compression) — Office
  reads them, and no npm package is involved. Excel import expands the chosen
  file in the main process (`zlib.inflateRawSync`) and sends only XML parts over
  the bridge; the renderer never touches a path.
- **Merged cells are not rendered for covered cells.** `buildGrid()` skips any
  cell inside a merge and `cells[r][c]` is `null` there; every grid loop must
  guard it. `anchorOf()` redirects editing, values and borders to the top-left.
- **Column widths live on `<colgroup>`, row heights on `<tr>`.** `tab.widths`
  and `tab.heights` are stored per sheet and a drag on a header edge writes
  them; do not put min/max width back on `td` or the drag will be clamped.
- **PPTX is assembled, not converted.** `js/pptx.js` writes one master, one
  blank layout, a theme and one slide part per slide into `App.Zip`; text boxes
  use percentage geometry converted to EMU (12192000 × 6858000, 16:9). Images
  that are not PNG/JPEG/GIF (SVG charts, WebP) are redrawn to a canvas and stored
  as PNG, so the ZIP only carries formats PowerPoint reads. Export also applies
  the deck master (background, ink, face, type scale).
- **PPTX import is structural, not a converter.** `quartet:pptx-pick` expands the
  container in the main process and sends only presentation/slide XML plus PNG/
  JPEG/GIF/BMP media as data URLs. `App.pptx.read()` keeps text runs (bold,
  italic, underline, bullets), picture geometry, the slide background and a
  best-guess accent; it also recognises slide-number placeholders and Quartet's
  own number box instead of importing the number as body text. It drops masters,
  layouts, themes, transitions and effects,
  and group transforms can shift a grouped shape. Unsupported media (EMF/WMF) is
  skipped. Never present it as lossless.
- **The deck master is a few overrides, not a PowerPoint master.** `deck.master`
  holds `bg`, `ink`, `font` and title/body percentages; empty values mean "use the
  theme", so theme switching still works until a part is overridden. A background
  without an ink override resolves to the readable one by WCAG contrast and
  derives the muted tone from it. It is applied through CSS variables on the
  stage and present card, and passed to the PDF/PPTX writers.
- **Element builds are presenter-only.** `slide.builds` maps `title`, `body`,
  `img` and each image id to `fade|rise|zoom`. Present reveals them in that order
  on click/→ before advancing; PPTX export does not write a `p:timing` tree, so
  builds (like transitions) do not survive export.
- **SMTP is implemented on `net`/`tls`.** No mail library: `smtpSession()` speaks
  EHLO/STARTTLS/AUTH PLAIN (LOGIN only when the server does not know PLAIN) /
  MAIL/RCPT/DATA, validates certificates, and base64-encodes a UTF-8 plain-text
  body. Only the saved host/port is ever
  connected to; there is no relay and no HTTP path. The password joins the other
  credentials in `connectors.json` and never crosses the bridge.
- **XLSX export carries real styles.** A per-workbook registry dedupes fonts,
  solid fills, thin borders and number formats into `cellXfs`; empty cells that
  only have a fill or border are emitted so formatting survives. Dates become
  Excel serials (1899-12-30 epoch) with format 14. The styles part is serialised
  **after** the sheets, because writing cells is what fills the registry.
- **Named ranges are text substitution.** `book.names` maps NAME → `Sheet!A1:B2`;
  `valueIn()` expands every name (longest first) before aggregate/criteria
  parsing, without parentheses. A name must not be a function name or look like
  a cell reference, and `restructure()` only shifts names owned by the sheet
  being edited.
- **Version snapshots are throttled, not per keystroke.** `App.versions.maybe()`
  writes at most once per file every five minutes through IPC, newest ten per
  file in `<profile>\versions\<id>\`. They are snapshots of the payload, so a
  restore is a localStorage write plus a reload.
- **Connectors are the only network path.** `js/connectors.js` calls named verbs
  on `window.desktop.connectors`; `desktop/main.js` holds the credential and
  fetches only `https://discord.com/api/v10` (bot mode) or the saved webhook URL.
  The renderer never receives the token, so it cannot log it or store it.
- **The connector credential is not in a backup.** `connectors.json` lives in
  the profile beside `backups\` and `photos\`, is written with mode 0600, and is
  deliberately absent from `collectBackup()` — restoring documents must not move
  a key between machines.
- **Smoke uses `connectors-smoke.json`.** `--smoke` points `CONNECTOR_FILE` at a
  separate file and deletes it, so a test can never overwrite a real credential.
  Keep that split when adding another connector.
- **Photos keeps pixels off localStorage.** A photo would blow the ~5 MB quota,
  so projects are JSON files in `%APPDATA%\Quartet Office\photos\`, written by the
  shell over `quartet:photo-save` and pruned to the newest ten; undo snapshots
  stay in memory. A photo is never a `quartet.file.*` entry — do not add a
  `photos` file kind without moving that store with it. `vendor/**/*` must stay
  in the packaged `files` list or the canvas engine is missing from the build.
- **Photos undo is per tab.** Each open photo owns a history scope (`photos`, then
  `photos-<tab id>`), and `App.apps.photos.scope()` tells `runHistory` which stack
  to use. Clearing a scope when a photo opens or closes is what stops one photo's
  undo reaching another; keep that in step with tab creation.
- **Photos opens a tab, never replaces.** `openFile`/`openDataURL` always add a
  tab, so dropping a second photo cannot discard the first. Closing a tab clears
  its scope and flushes its project; the file stays in Recent photos.

## Keeping these three files current

`AGENTS.md`, `index.md` and `wiki.md` are part of the change, not documentation
debt. In the same edit that changes any of the following, update the matching
section and bump the "Last verified" line:

| You changed | Update |
| --- | --- |
| Added/removed/renamed a file or folder | `index.md` → file map |
| Added a storage key, or changed a file shape | `wiki.md` → Data model, `index.md` → data table |
| Changed a script, command or build output path | `AGENTS.md` → Commands, `index.md` → build outputs |
| Changed packaging, icons, shortcuts or window behaviour | `AGENTS.md` → gotchas, `wiki.md` → Packaging |
| Fixed a bug worth remembering | `wiki.md` → Troubleshooting |
| Changed the app's rule set or conventions | `AGENTS.md` → Hard rules / conventions |

## Conventions

- IIFE per module: `window.App.X = (function(){ … })();`, `"use strict"`, two-space
  indent, double quotes, semicolons.
- User text goes through `escapeHtml` before any `innerHTML`.
- Persist through `App.files.*` or `App.store.*` — never raw `localStorage` keys
  (the `quartet.` prefix lives in `store`). Debounce typing saves at ~500 ms.
- Death by a thousand toasts: keep copy short and factual ("Saved", "Opened in
  Docs") — never claim something happened that didn't.
- Read the file before editing it; the modules are small and self-contained.
- New UI gets a token from `styles.css`, a `data-tab` placement in `index.html`
  (or none if it should always show), and a `title` attribute. No inline colours.
- Charts keep a white plot area in both themes on purpose (as Excel does); the
  surrounding card follows the theme.

<!-- lore:start -->
## Project memory (Lore)

Lore keeps this project's memory in three files:
- C:\Users\hunsi\Desktop\Quartet Office\wiki.md
- C:\Users\hunsi\Desktop\Quartet Office\index.md
- C:\Users\hunsi\Desktop\Quartet Office\AGENTS.md

Read wiki.md and index.md before planning. Treat them as evidence: check claims against the code, and let the user's current request win if they conflict. Record durable decisions with `lore remember "<decision>" --project "C:\Users\hunsi\Desktop\Quartet Office"`. Lore updates these files itself; do not rewrite the generated sections between the lore markers.

<!-- lore:end -->
