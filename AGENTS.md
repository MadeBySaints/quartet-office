# Quartet Office — agent guide

Read this first in a new session. `index.md` maps every file and every place data
lives; `wiki.md` explains how the pieces fit together and how to verify a change.

Last verified: 2026-12-12 · scrolling regressions checked · app version 3.1.0 · one window with Docs, Sheets,
Slides and Photos tabs · a hardened shell (CSP, navigation
guard, IPC sender check), theme switching, ribbon tabs, a startup that resumes
the last program tab (or pins Docs), command palette and global file search, Docs find & replace (options and all-document
results), safe links, image budgeting, table tools, `.docx`/`.doc`/`.odt`/`.rtf`/`.epub`
import and real `.docx`/`.doc`/`.odt`/`.fodt`/`.rtf`/`.epub`/Markdown/PDF/HTML/TXT
export, Sheets fills/borders/merges/named ranges/number formats/cross-sheet formulas,
Excel-style formula errors, a 60-case formula regression suite, a 10,000 × 256 grid
with 90-row windowing, per-range data validation, snapshot undo for every write, and
XLSX/ODS/XLS/PDF (styled import **and** export, including freeze panes, conditional
rules, merges, validation and live charts), slide rich text, free-placed
images, a per-layout deck master, editable slide tables, a presenter window,
slide and element builds, transitions, numbers, PPTX/ODP/FODP/PDF/HTML export, `.pptx`
import with themes and group transforms, legacy `.ppt`/`.pps` formatting and pictures,
PDF import with exact positioned text, forms/notes and picture layers (with a page-image
fallback and Standard-handler decryption), the File backstage,
undo/redo, per-file version history, automatic rotating backups, Photos (a Fabric.js photo editor with
tabs, saved and pinned projects, non-destructive crop/resize, batch export,
groups/masks/blends, curves/levels, annotation/redaction and Docs/Slides hand-off) and BYOC
Discord, Slack, Teams and Email (SMTP) connectors in place. VBA projects are copied
through macro-enabled files and never executed. The source-only
distribution is verified: the published v3.0.0 ZIP builds with `build.cmd` on a
clean profile with no Node installed. Windows is the supported platform; Linux
x64 builds from source to an AppImage with `build.sh`.

## What this is

A local-first desktop suite (Docs, Sheets, Slides, Photos) built as plain
HTML/CSS/JS inside an Electron shell. No server, no accounts, and no network
calls except the connector the user configures with their own credential.
Documents live in the Electron profile's `localStorage`. Photos keeps its pixels
out of that store: every photo is a tab, serialised to `photos\*.json` in the
profile after each edit, and still exported to disk on demand. One portable build holds every program in a single window, so each tab sees the same documents.

The chrome borrows Office's shape (ribbon with Home/Insert/View tabs, a “Tell me”
command search) on a Crownforge-style palette: near-black violet surfaces, gold
accents and a serif display face in dark mode, warm parchment in light. Both
themes are one token set — see `styles.css` and `wiki.md` §7.

## Hard rules

1. **No fake activity, no bundled credentials.** Nothing appears or is sent by
   itself, and Quartet ships no API keys. The Discord and Slack/webhook
   connectors use credentials the user pastes into their own profile —
   `%APPDATA%\Quartet Office\connectors.json`, written only by `desktop/main.js`.
   The file is an OS-encrypted envelope (`safeStorage`/DPAPI); a legacy plaintext
   file is migrated on first read and never copied back. Never put a token or
   webhook URL in the renderer, a document, a backup, a build or this repository.
2. **Do not move the profile.** `desktop/main.js` sets
   `userData = %APPDATA%\Quartet Office`. Users' documents live there. Changing
   it orphans their data.
3. **One process owns the profile.** The one app owns it, so the single-instance
   lock plus `second-instance` forwarding in `desktop/main.js` must stay. Two
   Chromium instances on one profile corrupts storage.
4. **The renderer gets no Node.** Only `window.desktop` from
   `desktop/preload.js` crosses the bridge (`contextIsolation: true`,
   `nodeIntegration: false`, `sandbox: true`). A window only navigates inside
   `quartet://app/`; any other main-frame target is cancelled and, outside a
   smoke run, handed to the system browser. Handlers that touch files or
   credentials go through `onCall`, which checks the sender frame — keep new
   ones on that path.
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
8. **The theme key is read twice.** `js/theme-boot.js` — loaded in `<head>`
   before the stylesheet — reads `quartet.theme` before first paint to avoid a
   flash; `js/shared.js` owns the real logic. Rename the key in one place and
   update the other. It stays a file, not an inline script: `index.html` ships
   a CSP with `script-src 'self'`.

## Where to look

| Task | File |
| --- | --- |
| Anything in the UI layout / ribbon buttons | `index.html`, `styles.css` |
| Theme tokens, light/dark values, new surfaces | `styles.css` (`:root[data-theme=…]`) |
| Pre-paint theme bootstrap (before the stylesheet) | `js/theme-boot.js` |
| Theme switching, ribbon tabs, command palette | `js/shared.js` |
| Undo/redo stacks, file-action history | `js/shared.js` (`history`, `Files` pushes) |
| Automatic rotating backups (disk, via IPC) | `js/shared.js` (`autoBackup`), `desktop/main.js` (`quartet:backup-*`) |
| File backstage (recent / new / import / export / print) | `js/shared.js` (`BACKSTAGE`), markup in `index.html` |
| Docs find & replace (options, all documents) | `js/docs.js` |
| Sheets sort, freeze row, conditional formatting, data validation | `js/sheets.js` (`sortSelection`, `applyFreeze`, `ruleAt`, `validationProblem`) |
| Sheets grid size, insert/delete row or column | `js/sheets.js` (`grow`, `restructure`, `remapRefs`) |
| Sheets XLSX import/export | `js/sheets.js` (`importWorkbook`, `parseRules`, `parseFreeze`, `xlsxBlob`, `sheetXml`), `desktop/main.js` (`quartet:xlsx-pick`) |
| Sheets card smoke probe | `desktop/smoke-sheets.js`, run by `desktop/main.js` `--smoke` |
| Slide layouts and deck themes | `js/slides.js` (`LAYOUTS`, `THEMES`) |
| Slides home open and import actions | `index.html` (`#slides-home`), `js/slides.js` (`bindImportActions`), `js/importers.js` (`wire`) |
| Storage, file index, modals, backup/restore, startup | `js/shared.js` |
| File browser cards used by Docs/Sheets/Slides | `js/home.js` |
| Document editor, import/export | `js/docs.js` |
| Workbook, formulas, tabs, charts | `js/sheets.js`, `js/charts.js` |
| Deck editor, present mode, export | `js/slides.js` |
| Cross-app insert / hand-off | `js/bridge.js` |
| Connectors view, BYOC credential forms, Discord/Slack/webhook send | `js/connectors.js` |
| ZIP container behind `.docx` and `.xlsx` | `js/zip.js` (tested by `test/zip.test.js`) |
| DOCX reader (headings, runs, lists, tables, pictures, safe links) | `js/docx.js` (tested by `test/docx.test.js`) |
| Format picker and importer registry (new file types) | `js/importers.js`; format readers in `js/formats/` (tested by `test/importers.test.js`, `test/layout.test.js`) |
| RTF, Markdown and EPUB text documents | `js/formats/rtf.js`, `js/formats/markdown.js`, `js/formats/epub.js` (tested by `test/rtf.test.js`, `test/markdown.test.js`, `test/epub.test.js`) |
| Legacy compound files (`.doc`, `.xls`, `.ppt`, `.pps`) | `js/formats/cfb.js` (tested by `test/cfb.test.js`) |
| OpenDocument import (`.odt`/`.ott`, `.ods`/`.ots`, `.odp`/`.otp`) | `js/formats/odf.js` (tested by `test/odf.test.js`) |
| Legacy spreadsheets (`.xls`, `.xlsb`, `.dbf`, `.wk1`, `.slk`) | `js/formats/xls.js`, `xlsb.js`, `dbf.js`, `wk1.js`, `slk.js`; shared creation in `legacy-sheets.js` |
| Word 97-2003 import (`.doc`, `.dot`): runs, tables, pictures | `js/formats/doc.js` (tested by `test/doc.test.js`) |
| PowerPoint 97-2003 import (`.ppt`, `.pps`): text, pictures, layouts, builds | `js/formats/ppt.js` (tested by `test/ppt.test.js`) |
| Genuine format writers (ODT/FODT, ODS/FODS, ODP/FODP, RTF, EPUB, DOC, XLS) | `js/formats/writers.js` (tested by `test/writers.test.js`) |
| VBA extraction and OOXML attachment | `js/formats/vba.js` (tested by `test/vba.test.js`) |
| PDF text geometry, forms, annotations, clipping | `js/formats/pdf.js` (tested by `test/pdf.test.js`) |
| PDF Standard security handler | `js/formats/pdfcrypt.js` (tested by `test/pdfcrypt.test.js`) |
| Formula engine (ranges, names, criteria, Excel error codes) | `js/formula.js` (60 cases in `test/formula.test.js`); grid in `js/sheets.js` |
| Legacy storage migration | `js/migrate.js` (tested by `test/migrate.test.js`) |
| Asset protocol containment | `desktop/asset-path.js` (tested by `test/path.test.js`) |
| Docs images, table tools, page setup, `.docx` writer | `js/docs.js` (`docxParts`, `docxBlob`, `wordBlocks`, `tableCommand`) |
| PDF export (print in a hidden window) | `js/shared.js` (`App.pdf`), `desktop/main.js` (`quartet:pdf-save`) |
| Excel import (unzip + XML) | `desktop/main.js` (`quartet:xlsx-pick`), `js/sheets.js` (`importWorkbook`) |
| Version history (per-file snapshots) | `js/shared.js` (`App.versions`), `desktop/main.js` (`quartet:version-*`) |
| Search every file | `js/shared.js` (`searchAll`, `#gsearch`) |
| Slack / Teams / generic webhook | `js/connectors.js`, `desktop/main.js` (`quartet:webhook-*`) |
| PowerPoint export | `js/pptx.js` (`App.pptx.build`), button in `js/slides.js` |
| PowerPoint import | `js/pptx.js` (`App.pptx.read`), `quartet:pptx-pick` in `desktop/main.js` |
| Deck master, per-layout overrides, element builds | `js/slides.js` (`masterValues`, `masterValuesFor`, `applyMaster`, `buildTargets`), `styles.css` |
| Slide tables | `js/slides.js` (`renderTables`, `tablePrint`), `js/pptx.js` (`tableFrame`) |
| Presenter view | `presenter.html`, `js/presenter.js`, `desktop/main.js` (`openPresenter`) |
| Format writers (ODT/FODT/ODS/FODS/ODP/FODP, RTF, EPUB, DOC, XLS) | `js/formats/writers.js` (`App.formats.writers`, tested by `test/writers.test.js`) |
| VBA project preservation (never execution) | `js/formats/vba.js` (`App.formats.vba`), `test/vba.test.js` |
| Flat ODF, ODG drawing, iWork and WordPerfect readers | `js/formats/flat-odf.js`, `odg.js`, `iwork.js`, `wpd.js` |
| Excel chart read/write | `js/charts.js` (`fromChartXml`, `chartXml`, `drawingXml`), `js/sheets.js` (`importWorkbook`, `xlsxBlob`) |
| Sheet grid window | `js/sheets.js` (`buildGrid`, `windowScroll`, `WINDOW_ROWS`) |
| PDF text and picture import | `js/formats/pdf.js` (`App.pdfEdit`), `js/formats/pdfcrypt.js` (Standard handler), tested by `test/pdf.test.js` and `test/pdfcrypt.test.js`; button `#slide-import-pdf` in `js/slides.js` |
| PDF page-image fallback | `js/slides.js` (`imageDeck`), `desktop/main.js` (`quartet:pdf-import`) |
| Named ranges | `js/sheets.js` (`book.names`, `openNames`) |
| Slide animations and Apply to all | `js/slides.js`, rules in `styles.css` |
| Email (SMTP) connector | `js/connectors.js` (`mail*`), `desktop/main.js` (`quartet:mail-*`, `smtpSession`) |
| Photo editor: tabs, saved projects, canvas, layers, crop ratios, tone stack, presets, text, shapes, annotation/redaction, brush, export, Docs/Slides hand-off | `js/photos.js` (Fabric.js is `vendor/fabric.min.js`) |
| Window, menu, protocol, packaging identity, smoke test | `desktop/main.js` |
| Discord requests, connector credential file | `desktop/main.js` (connectors section) |
| Page ↔ shell API | `desktop/preload.js` |
| Build script (portable) | `desktop/package-apps.js` |
| Build script (NSIS installer) | `desktop/package-installers.js` |
| Build script (Linux AppImage) | `desktop/package-linux.js`, `build.sh` |
| Install + desktop shortcuts | `desktop/make-shortcuts.ps1` |
| Icons (generated from code) | `build/make-icons.py` → `assets/icons/` |

## Commands

```bash
npm test                  # node:test — 298 tests: ZIP, DOCX, PPTX, PDF (including encryption), ODF, flat ODF, RTF, EPUB, legacy formats, 60 formula cases, chart XML, format writers, VBA, migration, path containment, packaging, format picker, layout fixtures, release docs and installer/Linux CI
npm start                 # the app: one window with program tabs
build.cmd                 # double-click source build: Node bootstrap, npm ci, tests, portable + installer
build.sh                  # Linux source build: system Node 20+, npm ci, tests, AppImage
npm run package           # build the portable exe (~2 min)
npm run package:linux     # build the Linux x64 AppImage (~2 min)
npm run installer         # build the per-user NSIS installer (~3 min)
npm run shortcuts         # copy the build to %LOCALAPPDATA%\Programs + rewrite the Desktop shortcut
python build/make-icons.py   # redraw the icons (run before packaging if changed)
npx electron desktop/capture-readme.js   # seed a scratch profile and capture docs/screenshots/*.png
```

`.github/workflows/installers.yml` is the clean-runner acceptance for the
installer target: it builds the setup on `windows-latest`, runs
`desktop/verify-upgrade.ps1` (five stub 2.4.1 uninstall keys plus a 3.0 decoy,
through both the interactive cleanup page and `/S`; each path must leave one
Start Menu shortcut and one desktop shortcut pointing at the installed exe), then
`desktop/verify-installers.ps1`, and marks the BoardHydra installer card
complete on a green `main` run.

`.github/workflows/linux.yml` builds the AppImage on `ubuntu-latest` and uploads
it; the Windows `checks` job still owns the end-to-end `--smoke` run, so the
Linux job is a packaging check.

`.github/workflows/checks.yml` builds the portable and runs `--smoke`; the smoke
also seeds a nested scratch `connectors.json` with plaintext, launches the
packaged exe to migrate it, checks the raw file, and relaunches the same exe to
decrypt that file. The verifier installs it silently, launches the
real Start Menu shortcut, checks the three Open With entries, uninstalls, and
checks a sentinel in `%APPDATA%\Quartet Office`; it refuses to run without
`CI=true`. The last job
PATCHes the Platform card and reads `dueComplete` back, so the repository needs
the `BOARDHYDRA_API_KEY` secret (a BoardHydra Bearer key); without it a green
acceptance turns red at the last step.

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
  "dist/office/win-unpacked/Quartet Office.exe" --smoke
```

`QUARTET_USER_DATA` is the supported way to point a run at a scratch profile
(`desktop/main.js`). **`APPDATA` does not work on Windows** — Electron resolves
appData through the shell, not the environment variable, so every run would grab
the real profile and fight the running app for the single-instance lock.

Expect `SMOKE {...}` with `desktop:true`, `store:true`, `apps:"docs,photos,sheets,slides"`,
`tabs:5`, `selected:"docs"`,
`SMOKE_BUILD Quartet Office profile=…\Quartet Office icon=office.ico`,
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
`SMOKE_SHEETS {"importReport":{"freeze":true,"freezeCol":false,"rules":1,"charts":1,"chartsSkipped":0,"vba":0},"importToast":"Imported fixture.xlsx — frozen header, 1 rule, 1 chart",…,"exportToast":"Excel workbook exported with 1 chart","chartPart":true,"chartRel":true,…}`
(a workbook with a frozen pane, one conditional rule and a real chart imports with
the freeze and rule live and a chart object; freeze, rule, column width, row
height, sort and a named range each undo and redo; opening another workbook
clears the stack; a list rule shows a dropdown and rejects an unlisted value, a
number rule rejects text, the rules survive reopen, and the export has the
merge, `dxfs`/conditional rule, `dataValidations`, `xl/charts/chart1.xml` and
`xl/drawings/drawing1.xml`. The result is left as `__smoke-sheets.xlsx`), and
`SMOKE_SLIDES {"titleBg":"#123456","titleScale":"1.2","contentBg":"#ffffff","savedLayout":"#123456","savedTable":"Q1","timing":true,"transition":true,"tableXml":true,"titleBgXml":true,"xmlErrors":0,"importImages":3,"importPos":{"x":12,"y":24.9},…}`
(a title-layout background override changes only the title slide while the
content slide keeps the deck master; the layout and a typed table cell survive
reopen; the PPTX has the per-slide background, a real `a:tbl`, a transition and
`p:timing`; a themed grouped-shape fixture imports three pictures with theme
colours and group-transformed positions; all XML parts parse), and
`SMOKE_PRESENTER {"before":{"title":"Opening","next":"Closing","notes":"Speaker note one","timer":"00:01"},"after":{"title":"Closing"},"audience":{"title":"Closing","slides":1,"on":true}}`
(the presenter window shows the current slide, next title, speaker notes and a
timer; Next advances the audience too, with one slide card on screen), and
`SMOKE_PDF {"pages":5,"text":5,"fullBleed":false,"blank":false,"pngs":false,"editable":true,"fallbackPages":5,"fallbackPngs":true}`
(a generated five-page PDF opens as five editable slides with text, or as five
blank-layout image slides when the reader cannot take the text; the probe then
calls the page-image renderer directly and checks five full-page PNGs), and
`SMOKE_PERF {"openMs":33.2,"cells":5401,"typeMs":2.6,"scrollEvents":1,"lastRow":"Row 400","scrollTop":11481}`
(a 400 × 60 grid opens with a 90-row window and commits an edit under the
card's 300 ms / 50 ms budgets; row 400 reads back after a native scroll event,
with up to one second for rendering instead of a fixed 120 ms sleep),
`SMOKE_DOCS {"linkSanitized":true,"linkStayed":true,"anchorStayed":true,"fileMessage":true,"openExternal":true,"imageStoredKb":43,"imageEdge":1600,"docUnder":true,"merged":true,"headerOff":true,"headerOn":true,"undoSteps":5,"docxSect":true,"docxHeader":true,"docxFooter":true,"docxLists":true,"docxImages":true,"imported":true,"importImage":true,"wholeWord":true,"matchCase":true,"allResults":5,"jumpFile":true,"jumpSelected":true}`
(a `javascript:` link is stripped and an https link goes through the checked
`quartet:open-external` IPC without navigating the window; a 386 KB source image
is fitted to a 1600 px edge and stored at 43 KB, the table tools merge, split and
toggle a header with their own undo, the DOCX writer emits page setup, header,
footer, numbered lists, a merged/styled table and an image, and a sample DOCX
imports with heading, bold run, list, table and picture. The result is written
as `__smoke.docx` in the scratch profile for LibreOffice/python-docx),
`SMOKE_CONNECTORS_MIGRATION {"read":true,"encrypted":true}` and
`SMOKE_CONNECTORS {"desktopApi":true,"noCred":true,"view":true,"tokenField":true,"saved":true,"redacted":true,"hasSecret":true,"encrypted":true,"cleared":true}`
(a legacy plaintext credential migrates to the encrypted envelope, the raw file
contains neither the token nor a plaintext object, the connector view mounts, a
credential is written and read back without the secret, clear works, and a send
with no credential fails instead of pretending to work),
`SMOKE_CONNECTORS_RESTART` from the packaged two-launch check, with `phase`
`migrate` then `relaunch`, `decrypted`, `encrypted` and `noToken` all true,
`SMOKE_MAIL {"desktopApi":true,"noCred":true,"rejected":true,"saved":true,"redacted":true,"host":"127.0.0.1","readBack":true,"sent":true,"cleared":true,"gone":true,"delivered":true,"deliveredMessage":true}`
(an invalid account is refused, a saved one reads back without its password, a
message is actually sent through a loopback SMTP server that records it —
EHLO/AUTH/MAIL/RCPT/DATA — then Forget removes the account; nothing leaves the
machine),
`SMOKE_PHOTOS {"fabric":true,"opened":true,"objects":2,"adjusted":true,"png":true,"twoX":true,"preset":true,"arrow":true,"badge":true,"redacted":true,"saved":true,"reopened":true,…}`
(an opened image, text, adjustment, 1× and 2× PNGs, a preset, arrow, step badge,
redaction, then a project save and reopen that restores 5 layers at 64 × 48) and a
`SMOKE_SAVE {"indicator":"Not saved — storage full","failed":true,"toastsFirst":1,"toastsSecond":1,"exportBytes":4656,"retried":"Saved","retrySaved":"three"}`
(the store is made to refuse only `quartet.file.*` writes: the indicator stays
on "Not saved", the toast fires once, the open workbook still builds its XLSX,
then the click-to-retry saves it and the payload reads back),
`SMOKE_A11Y {"buttons":256,"unnamed":[],"themePressed":true,"opener":true,"opened":true,"labelled":true,"trappedForward":true,"trappedBack":true,"closed":true,"restored":true,"card":true,"cardOpened":true}`
(every button has an accessible name, the theme group reports `aria-pressed`,
a modal traps Tab in both directions, closes with Escape and returns focus to
its opener, and a file card opens from Enter),
`SMOKE_QUOTA {"nav":true,"text":"2 KB of 5 MB used (0%)","width":0,"largest":true,"wrote":true,"warn":true,"pct":82,"sumMatch":true,"warnCleared":true,"widthAfter":0}`
(the File → Storage meter matches the sum of `quartet.*` keys and the largest
file, a temporary key pushes it past 80% and shows the warning, then removing
that key clears the warning while the pane stays open),
`SMOKE_CONTAIN {"asset":200,"encoded":403,"encodedBackslash":403,"plain":403,"missing":404}`
(the shared asset responder serves a real file, refuses plain and
percent-encoded `..` traversal with 403, and 404s a missing file),
`SMOKE_GUARD {"stayed":true,"scheme":"quartet:","ui":true,"bridge":true,"require":"undefined","ipc":true}`
(a forced `location.href` to https is cancelled, the window stays on the app and
its bridge still answers; a smoke run never opens a real browser),
`SMOKE_CSP {"meta":true,"before":[],"inlineBlocked":true,"after":["script-src-elem inline"],"evalWorks":true}`
(the policy is present, nothing the app itself did was refused, injecting an
inline script is blocked and records exactly that one violation — proving the
collector in `js/theme-boot.js` works — and `Function` still runs for the Sheets
formula engine), and a
`SMOKE_HANDOFF` line with `active:"view-sheets"`, `name:"__smoke sheet"`,
`cell:"7"` (a hand-off must switch tabs in the same window). Exit code 0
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
  "dist/office/win-unpacked/Quartet Office.exe" --smoke
```

**Do not launch visible windows as a test unless the user asked for it** — extra
windows and error dialogs on their desktop are disruptive. Use `--smoke`.

## Packaging gotchas (learned the hard way)

- **Hidden smoke windows must keep rendering.** The app window disables
  background throttling only for `--smoke`, so Chromium delivers native scroll
  events while the window stays hidden. The scrolling probe waits for row 400
  to render and verifies that a native scroll event arrived.
- **One build per process.** electron-builder keeps configuration state
  in-process, so `package-apps.js` and `package-installers.js` each run a single
  build and exit; do not loop several builds in one process.
- **The portable `.exe` does not forward stdout.** Smoke output only appears from
  `dist/office/win-unpacked/Quartet Office.exe`.
- **A portable run has two processes**: the NSIS stub and the extracted app. The
  stub has no window. Count *window owners*, not processes, when checking the
  single-instance lock.
- **`build/` is excluded from the app bundle** (it is electron-builder's build
  resources dir). Runtime assets must live outside it — icons are in `assets/`.
- **`nativeImage` cannot read from inside an asar.** The window icons ship
  unpacked through `extraResources` (`resources/icons/`).
- **`signExecutable: false`** keeps icon/version editing while skipping signing.
  Do not go back to `signAndEditExecutable: false` or the exe loses its icon.
- **CI must not publish.** Both builders pass `publish: "never"`; without it
  electron-builder treats CI as an implicit publish and fails for a missing
  `GH_TOKEN`, even though the job only wants local build output.
- **Installers are a separate target.** `npm run installer` builds the NSIS
  setup into `dist/installers/office/`; `npm run package` still makes the
  portable. The clean-runner check is `.github/workflows/installers.yml` +
  `desktop/verify-installers.ps1`: the setup is installed silently, launched
  from its real Start Menu shortcut, uninstalled, and the
  `%APPDATA%\Quartet Office` sentinel must survive. It is CI-only (needs
  `CI=true`) because it writes to the real Start Menu and profile. It refuses
  to run unless the profile, Start Menu group, desktop shortcut and the three
  ProgIDs/Open With values are all absent, and it checks that the window
  belongs to the exe the shortcut targets and that every association command
  points at that exe. An Electron app is several same-named processes and the
  window owner is not necessarily the first one, so it scans every
  `Get-Process` candidate for a non-zero `MainWindowHandle`; picking the first
  made Office look dead in one run while diagnostics showed its titled window
  open under another pid. Both builders read `desktop/package-config.js`, so a
  file cannot exist in one target and be missing from the other (the installer
  once omitted `presenter.html`). The setup is per-user (no elevation), creates
  a "Quartet Office" Start Menu entry and an uninstaller, keeps
  `%APPDATA%\Quartet Office` on uninstall, and registers all three native
  formats as Open With choices on the one exe (`build/assoc-office.nsh`)
  without taking over the user's default handler; on uninstall the include
  removes those entries and clears a matching legacy default or `UserChoice`
  entry. Windows can protect `UserChoice`, so that cleanup is best-effort. An
  upgrade from the five-app 2.4.1 install deletes the retired Start Menu and
  desktop shortcuts, so one entry remains. When it finds any of the five 2.4.1
  apps, the setup offers (checked by default) to run their uninstallers in place
  before copying v3, which frees the shared ProgIDs before v3 registers them; a
  silent `/S` upgrade does the same without the page. The old **Quartet Office**
  launcher shares v3's name, so it is matched only when `DisplayVersion` starts
  with `2.` — a v3 install is never handed to its own uninstaller. If the box is
  cleared, uninstall the old apps **before** v3: they still own the shared
  ProgIDs and would clear v3's Open With entries.
- **Distribution is source-only.** `build.cmd` + `build.ps1` build the portable
  and installer locally; `build.sh` + `package:linux` build the AppImage. The
  release assets are not published. The outputs are still unsigned, but they
  have no downloaded-file mark, so SmartScreen's usual download warning is
  normally avoided. Antivirus and Smart App Control can still warn; never claim
  every warning is gone.
- **Linux is a source build, not an installer target.** `desktop/package-linux.js`
  makes one x64 AppImage in `dist/linux/` with `linux.icon` = the 512 px
  `assets/icons/office.png`. It ships PNG icons only, registers no file
  associations and has no Start Menu entry or uninstaller. `iconFor()` follows
  `process.platform` (`office.ico` on Windows, `office.png` elsewhere), so both
  files must exist wherever it looks. `build.sh` needs the system Node 20+; it
  does not download a private runtime. `safeStorage` needs a keyring on Linux
  and saving a credential fails cleanly when it is missing.
- **Page `<title>` overrides the window title**, so `js/shared.js` names the
  one window "Quartet Office" explicitly; opening a file does not rename it.
- The exe is ~106 MB (a full Electron runtime). The installed app is ~106 MB.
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
  Keep `applyTheme()` and the document click handler scoped to buttons. Call the
  choice "system", never "Windows": the same page runs on Windows and Linux.
- **The File tab is not a ribbon tab.** It carries `.file-rtab` (no `data-rtab`)
  and opens the backstage overlay instead of switching panels; `ribbonTab()`
  skips it deliberately.
- **Conditional rules and slide looks are data, not CSS classes.** Rules live on
  `tab.rules` and are evaluated in `paintCell`; a slide's `layout` and the deck's
  `theme` are stored in the file payload, so old files open with defaults.
- **Undo is snapshot-based and per file.** `js/sheets.js` and `js/slides.js`
  compare a snapshot on every save and push one entry per save burst, so *every*
  mutation must end in `saveNow()`/`save()` or it cannot be undone. `open()`
  clears that app's stack — never let entries survive a file switch. Sheets
  width/height drags, sort, freeze, conditional rules, named ranges and
  validation all name their step and call `saveNow()`; if you add another
  mutation, do the same or the smoke undo check will miss it.
- **Formula errors are Excel codes, not one `#ERROR`.** `js/formula.js` returns
  `#DIV/0!`, `#REF!`, `#NAME?`, `#VALUE!` or `#NUM!`; `Formula.isError()` is the
  predicate the grid, CSV, PDF and XLSX writers use. A missing sheet or an
  out-of-grid reference is `#REF!`, an undefined name is `#NAME?`. Keep the
  predicate when adding a writer so an error is not formatted as text.
- **Validation is enforced on commit.** `validationProblem()` runs when the cell
  editor finishes or the formula bar commits, not on paste. A list rule appends a
  small `select.validation-select` to the focused cell; `paintCell` may clear it,
  and `paintSelection()` puts it back. The rule's message is used when present,
  otherwise a default naming the type.
- **XLSX import maps only what it understands.** The reader applies a frozen
  pane (top row/first column), `cellIs` greater/less/between and `containsText`
  rules with their dxf fill. Drawing relationships lead to chart parts; bar,
  column, line, area and pie charts become editable chart objects when their
  series can be read. Data bars, icon sets, colour scales and unknown rule or
  chart types are skipped rather than guessed; `meta.importReport` carries
  `charts` and `chartsSkipped` for the toast and the smoke probe.
- **XLSX export writes real charts.** `xlsxBlob()` emits `xl/charts/chartN.xml`,
  `xl/drawings/drawingN.xml`, their rels and content types, using the live range
  spec. Formulas are written as `<f>` with a typed cached `<v>`, so Excel and
  LibreOffice recalculate instead of freezing the displayed number. Styles are
  serialised after the sheets because writing cells fills the registry.
- **The grid is windowed, not fully painted.** `MAX_ROWS`/`MAX_COLS` are
  10,000 × 256. `buildGrid()` puts row 0 first (for the frozen CSS), one top and
  one bottom spacer, and only `WINDOW_ROWS` (90) rows in the DOM. `windowScroll()`
  rebuilds that window; `SMOKE_PERF` now sees 5,401 cells, 33 ms open and 2.6 ms
  edit for the 400 × 60 case (5,401 DOM cells). Keep the empty-cell shortcut in
  `paintCell`; it is what keeps typing under the 50 ms budget.
- **Scrolling replaces the row window during the scroll event.** The window
  anchors to row elements, including rows covered by first-column merges, and
  accounts for saved row heights when the scrollbar jumps past the DOM window.
  Spacer cells are layout only and must not become the selected cell.
- **The grid size is data.** `book.rows`/`book.cols` are stored, capped at
  10,000 × 256 (`MAX_ROWS`/`MAX_COLS`), and every sheet reader uses the same
  ceiling; `restructure()` remaps cell keys, styles, formulas, charts and
  conditional rules when a row or column is inserted.
- **Automatic backups never touch localStorage.** They are JSON files in
  `%APPDATA%\Quartet Office\backups\`, written through IPC and rotated to seven.
  The renderer's store is too small to hold a second copy of itself.
- **PDF, DOCX, XLSX, ODF and legacy files are real files, not downloads.** PDF
  is printed by a hidden `BrowserWindow` in `desktop/main.js`, so the page you
  print must be a complete standalone HTML string (inline images, no app CSS).
  DOCX/XLSX/ODF/EPUB are built in the renderer with `App.Zip` (stored entries, no
  compression); `.doc`/`.xls` are built as compound files by
  `js/formats/writers.js`. Office and LibreOffice read them, and no npm package
  is involved. Excel import expands the chosen file in the main process
  (`zlib.inflateRawSync`) and sends only XML parts over the bridge; the renderer
  never touches a path.
- **DOCX export is asynchronous and carries page setup.** `docxParts()` returns
  the part list, `docxBlob()` wraps it for download; both are promises because
  inline images are measured and redrawn first. The writer emits `w:sectPr`
  (A4 + margins), header/footer parts, real `w:numbering`, table borders, header
  rows, fills and `gridSpan`, and explicit image extents. Word and LibreOffice
  both open it; a one-page A4 smoke document round-trips through LibreOffice at
  the same page count and 0.9 in margins.
- **Every export is a genuine file.** Docs used to offer a
  "Word-compatible page (.doc)" that wrote HTML with a `.doc` extension; that is
  gone. `.docx` is OOXML, `.doc` is a real Word 97 compound file that carries
  text only, `.odt`/`.fodt` are OpenDocument, `.rtf` is RTF, `.epub` is an EPUB
  container, and `.xls` is BIFF8. `.ppt` writing is deliberately not offered:
  there is no reliable PowerPoint 97 binary writer in the tree, and a renamed
  `.pptx` or ODP would be the same lie. Use `.pptx` or `.odp` for decks.
- **Legacy import keeps more than text, but not everything.** `.doc` reads the
  FIB, table stream, piece table, CHPX/PAPX runs, tables and inline OfficeArt
  pictures. `.ppt` reads Slide records, shape pictures, layout colour and simple
  animation atoms as builds. Headers/footers, WMF/EMF, text boxes, SmartArt and
  complex effects are still counted and named as dropped — never invented.
- **The new writers live in one place.** `js/formats/writers.js` exposes
  `odt/fodt/rtf/epub/ods/fods/xls/odp/fodp/doc`; each takes the app's own shape and
  is DOM-free so `node:test` can read its output back with the existing readers.
  ODF needs `xmlns:of` for `table:formula`, and the `mimetype` entry must stay
  first and stored. Keep the table/XLS/Word record sizing rules when adding a
  field; validate a changed binary writer with LibreOffice headless, not only
  with our own reader.
- **New formats use one picker.** `#docs-open-file`, `#sheets-open-file`,
  `#slides-open-file` and `#slides-home-open-file` call
  `App.importers.open(app)`. Slides shows the same four actions on its home
  header as the editor Insert tab (`bindImportActions` binds both) so a user
  does not have to open a deck to import one. `quartet:format-pick` in
  `desktop/main.js` returns the chosen file's bytes, or the named entries of a
  ZIP container; a reader registered in `js/importers.js` (or a module in
  `js/formats/` loaded after it) turns those into a document, workbook or deck.
  Register the extensions instead of adding another picker. The shell caps a
  pick at 120 MB, an expanded archive at 256 MB and 5000 parts.
- **Extra readers are honest about their limits.** `.fodt/.fods/.fodp` reuse the
  ODF reader on one flat XML document; `.odg` turns drawing pages into slides and
  skips vectors. Legacy iWork `index.xml` keeps text; a modern IWA package is
  opened through its embedded `preview.pdf`, so it is a page image plus editable
  text, not a native iWork parse. `.wpd` extracts paragraphs from WordPerfect
  5.x/6+ and skips formatting. Say so in the toast.
- **VBA is data, never code.** `js/formats/vba.js` copies
  `word|xl|ppt/vbaProject.bin` as base64 into `{ vba: { name, data, size } }` and
  attaches the same bytes plus the macro-enabled content type and relationship
  on OOXML export. The renderer never parses or runs it. A project over 2 MB is
  refused, not truncated. ODF/RTF/EPUB cannot carry VBA and must not claim to.
- **DOCX import is structural, not a converter.** `quartet:docx-pick` expands
  the container in the main process and sends only document/styles/numbering/
  header/footer XML plus PNG/JPEG/GIF/BMP/SVG media as data URLs. `js/docx.js`
  keeps headings, bold/italic/underline/strike, ordered/unordered lists
  (including numbering inherited from a paragraph style), tables and pictures;
  fields, embedded objects and unsupported media are counted and skipped. It is
  not lossless: masters, themes, shapes and floating layout are dropped. Import
  then normalises pictures through the same 1600 px/650 KB budget and sanitises
  hrefs, so a `javascript:` link cannot reach the editor.
- **Links never navigate the window.** A click in `#doc-body` is intercepted:
  `#anchor` scrolls, `quartet://app/` stays in-app, and http(s)/mailto go through
  the sender-checked `quartet:open-external` IPC. Everything else (including
  `javascript:`, `file:` and data URLs) is ignored; the sanitizer also removes the
  href from pasted and imported HTML.
- **Docs images are budgeted, not stored raw.** `fitImage()` caps the long edge
  at 1600 px, JPEG quality falls until the result is under 650 KB, and a document
  stops accepting pictures at 3 MB; the Storage pane shows the picture bytes in
  the open document. Transparent sources stay PNG; opaque ones become JPEG with
  a white matte. Do not bypass `insertImageDataUrl()` for editor pictures.
- **Table tools use a selection anchor and their own undo.** The bar binds to
  the `<td>/<th>` under the selection, not to a stored range; buttons call
  `tableCommand()` and each successful command pushes the table's HTML onto a
  20-step stack. Ctrl+Z uses that stack while the selection is in a table and no
  typing has happened since the command, so table edits do not fight the
  browser's contenteditable undo. Clear the stack when a file opens.
- **Merged cells are not rendered for covered cells.** `buildGrid()` skips any
  cell inside a merge and `cells[r][c]` is `null` there; every grid loop must
  guard it. `anchorOf()` redirects editing, values and borders to the top-left.
- **Column widths live on `<colgroup>`, row heights on `<tr>`.** `tab.widths`
  and `tab.heights` are stored per sheet and a drag on a header edge writes
  them; do not put min/max width back on `td` or the drag will be clamped.
- **PPTX is assembled, not converted.** `js/pptx.js` writes one master, one
  blank layout, a theme and one slide part per slide into `App.Zip`; text boxes
  use percentage geometry converted to EMU (12192000 × 6858000, 16:9), and
  `slide.texts` becomes real positioned text boxes. Images
  that are not PNG/JPEG/GIF (SVG charts, WebP) are redrawn to a canvas and stored
  as PNG, so the ZIP only carries formats PowerPoint reads. Export also applies
  the deck master (background, ink, face, type scale).
- **PPTX import is structural, not a converter.** `quartet:pptx-pick` expands the
  container in the main process and sends presentation/slide XML, the master,
  layouts and theme plus PNG/JPEG/GIF/BMP media as data URLs. `App.pptx.read()`
  keeps text runs (bold, italic, underline, bullets, theme run colours), picture
  geometry through nested group transforms, the slide/layout/master backgrounds,
  theme fonts and the accent; it also recognises slide-number placeholders and
  Quartet's own number box instead of importing the number as body text. It still
  drops transitions, effects, charts, SmartArt and arbitrary non-picture shapes;
  `slide.shapes` is metadata for the transform check, not an editable object.
  Unsupported media (EMF/WMF) is skipped. Never present it as lossless.
- **The deck master is a few overrides, not a PowerPoint master.** `deck.master`
  holds `bg`, `ink`, `font` and title/body percentages; `deck.layouts.<layout>`
  holds sparse overrides that fall back to the master and then the theme. Empty
  values mean "inherit", so theme switching still works until a part is
  overridden. A background without an ink override resolves to the readable one
  by WCAG contrast and derives the muted tone from it. It is applied per slide
  through CSS variables and passed to the PDF/PPTX writers, so a title-layout
  override changes title slides only.
- **Element builds and transitions survive PPTX export.** `slide.builds` maps
  `title`, `body`, `img` and each image id to `fade|rise|zoom`. Present reveals
  them in that order on click/→ before advancing. `js/pptx.js` writes the deck
  transition and a `p:timing` tree with one `clickEffect` per build (only the
  supported effects; the rest are omitted, not guessed). PowerPoint and
  LibreOffice open the result; `SMOKE_SLIDES` checks the timing XML.
- **Slide tables are real tables.** `slide.tables` stores `{x,y,w,h,rows,cols,
  header,cells}` in percentages. The stage renders an HTML table with
  `contenteditable` cells, the first row as a `th`; PDF renders the same grid
  inline, and PPTX writes a `p:graphicFrame` containing `a:tbl`, so PowerPoint
  keeps rows, columns and cells editable. Do not turn the export back into text
  boxes.
- **Presenter view is a second window, not a second copy of the app.** Present
  opens `presenter.html`, and the two windows exchange slide state and
  next/prev/end commands over `BroadcastChannel("quartet-present")`. The audience
  still owns the deck; the presenter never writes a file. Notes, next slide and
  the elapsed timer stay on the presenter screen. Close either window and both
  end the show.
- **PDF import keeps the page geometry.** `js/formats/pdf.js` expands xref
  tables and streams, the page tree, Flate content streams, fonts (ToUnicode or
  WinAnsi), image XObjects and clipping paths. Each text line becomes a placed
  `slide.texts` box at its page position with its size, colour and alignment;
  the title/body fields stay as a fallback but are hidden when boxes exist.
  Pictures keep their page geometry and painted paths become one SVG layer.
  Text/free-text/note/link/widget annotations import as positioned boxes or
  notes. Encrypted files go through `js/formats/pdfcrypt.js` (Standard handler,
  RC4/AES, empty or entered password); a non-Standard handler is refused.
  `#slide-import-pdf` falls back to `quartet:pdf-import`, which captures each
  page from a hidden `BrowserWindow` with `plugins: true` into a full-bleed PNG.
  The original PDF is only read. No PDF library is bundled and no page is
  modified. Rotated glyphs, live AcroForm behaviour and some annotation looks
  are still approximate; the 20-page and 320-box caps remain.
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
- **Connector credentials are encrypted at rest.** `connectors.json` is an
  envelope `{app:"quartet-connectors",version:2,payload:<base64>}` whose payload
  is encrypted by Electron `safeStorage` (DPAPI on Windows). A plaintext file
  from an older build is migrated on first read with a temp-file write and atomic
  rename; if encryption or the write fails, leave the old file untouched and do
  not use it. The envelope is deliberately absent from `collectBackup()` —
  restoring documents must not move a key between machines.
- **Smoke uses `connectors-smoke.json`.** `--smoke` points `CONNECTOR_FILE` at a
  separate file and deletes it, so a test can never overwrite a real credential.
  Keep that split when adding another connector.
- **Photos keeps pixels off localStorage.** A photo would blow the ~5 MB quota,
  so projects are JSON files in `%APPDATA%\Quartet Office\photos\`, written by the
  shell over `quartet:photo-save`. Ten unpinned projects are kept; the eleventh
  returns `needsPrune` and the renderer asks before `quartet:photo-prune`.
  Pinned projects are never pruned, and Recent can export/import project JSON.
  Undo snapshots stay in memory. A photo is never a `quartet.file.*` entry — do not add a
  `photos` file kind without moving that store with it. `vendor/**/*` must stay
  in the packaged `files` list or the canvas engine is missing from the build.
- **Photos undo is per tab.** Each open photo owns a history scope (`photos`, then
  `photos-<tab id>`), and `App.apps.photos.scope()` tells `runHistory` which stack
  to use. Clearing a scope when a photo opens or closes is what stops one photo's
  undo reaching another; keep that in step with tab creation.
- **Photos opens a tab, never replaces.** `openFile`/`openDataURL` always add a
  tab, so dropping a second photo cannot discard the first. Closing a tab clears
  its scope and flushes its project; the file stays in Recent photos.
- **Asset paths are contained, not prefix-matched.** `desktop/asset-path.js`
  (`serveAsset`) resolves against the app root, refuses raw or decoded `..`
  segments with 403, and is shared by the protocol handler, `npm test` and
  `--smoke`. Do not put file reads back in `desktop/main.js`.
- **The window cannot leave `quartet://app/`.** `will-navigate`/`will-redirect`
  cancel every other main-frame navigation and send http(s) to the system
  browser; `setWindowOpenHandler` denies popups. The preload bridge belongs to
  the window, so a remote page must never inherit it. Guarded navigation never
  calls `shell.openExternal` during `--smoke`.
- **The page runs under a CSP.** `index.html` carries `default-src 'none';
  script-src 'self' 'unsafe-eval'; …; connect-src 'none'`. Inline scripts,
  `on*=` attributes and `fetch()` will not run — the Photos clipboard converts
  its export data URL to a Blob directly. `'unsafe-eval'` exists for one thing:
  the Sheets formula engine compiles a character-validated expression with
  `Function` (`js/sheets.js`). Removing it means writing a real parser. Widen
  the meta tag deliberately if a new resource type is ever needed (`img-src`
  already allows `data:` and `blob:`).
- **Saving can fail.** `store.set()` returns `false` when the quota is full and
  `flash(el, ok)` keeps the indicator on "Not saved — storage full" (click it to
  retry). Never call `flash(el)` without that boolean; `Files.save()` only
  returns true when both the payload and the index write landed.
- **The quota is visible before it bites.** File → Storage sums every `quartet.*`
  key with `storageBytes()`, lists the five largest files, turns red at 80% and
  polls while open. Keep its total and the save-failure path on the same helper.
- **Icon-only buttons need a name.** `labelIconButtons()` copies a `title` to
  `aria-label` for glyph buttons; `modal()` traps Tab and restores focus to its
  opener. Give new glyph buttons a `title`.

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
- **Pin commits to the BoardHydra card they serve.** The board is linked to
  this repository with auto-linking on, so end the commit message with the
  card's tag: `bh-` plus the last eight characters of its id (also shown in the
  card's GitHub section), for example `bh-a8009463`. Add one tag per card, and
  several when a commit serves more than one.
- Read the file before editing it; the modules are small and self-contained.
- New UI gets a token from `styles.css`, a `data-tab` placement in `index.html`
  (or none if it should always show), and a `title` attribute. No inline colours.
- Charts keep a white plot area in both themes on purpose (as Excel does); the
  surrounding card follows the theme.

<!-- lore:start -->
<!-- lore:managed -->
## Project memory (Lore)

Lore keeps this project's memory in these files:
- wiki.md — decisions, the latest handoff and the current state
- index.md — the code map
- AGENTS.md — your project instructions

Read the first two before planning; they are kept short. Stored session digests are searched by `lore search "<topic>"`; `.lore/journal.md` is a local rendered view that retention may cap. Use `lore context --recent` to resume work.

Treat the memory as evidence: check claims against the code, and let the user's current request win if they conflict. Lore updates these files itself; do not rewrite the generated sections between the lore markers.

Record durable decisions with the `lore_remember` tool, or run `lore remember "<decision>"` from the project root. If `lore` is not on PATH, use the project launcher at `.lore/bin/lore` (Windows: `.lore/bin/lore.cmd`). When you stop before the work is finished, call `lore_handoff` (or `lore handoff`) with what you did, what is next, and what to avoid.

<!-- lore:end -->
