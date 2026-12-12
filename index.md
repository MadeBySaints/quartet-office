# Quartet Office — index of files and data

Where everything lives. Architecture and reasoning are in `wiki.md`; rules and
commands in `AGENTS.md`.

Last verified: 2026-12-12 · scrolling regressions checked · v3.1.0 · one app with Docs/Sheets/Slides/Photos tabs
(Windows supported; Linux x64 is a source-built AppImage), shell navigation
guard, contained asset
protocol, CSP and honest save-failure state, storage meter, keyboard baseline,
CI checks (including a clean-runner installer acceptance), undo/redo, growable
sheets, merges/formats, NSIS installer target,
named ranges, Excel-style formula errors with a 60-case suite, per-range data
validation, a 10,000 × 256 sheet grid with 90-row windowing, XLSX/ODS/XLS
import/export with freeze panes, conditional rules, merges, validation and live
charts, DOCX and genuine DOC/ODT FODT RTF EPUB import and export, Docs safe
links/image budget/table tools/find options, per-layout deck master, slide
tables, presenter view, PPTX/ODP/FODP export, PPTX timing/theme import,
PDF import with exact positioned text, forms/notes and Standard-handler
decryption, VBA preservation without execution, per-file version history, global
file search, Photos with
tabs/saved projects/annotation, and BYOC connectors (Discord, Slack, Teams,
Email over SMTP).

## Project root

```
Quartet Office/
├─ index.html                 Single page: CSP meta, rail + theme switch, four app views
│                             and the Connectors pane, docs find bar, present overlay,
│                             sorter, File backstage, command palette, toast
├─ presenter.html             Standalone presenter window (current/next/notes/timer)
├─ styles.css                 All styles
├─ package.json               Scripts, Electron/electron-builder dev deps, v3.1.0
├─ package-lock.json
├─ AGENTS.md · index.md · wiki.md
├─ README.md · BUILDING.md · build.cmd · build.ps1 · build.sh · LICENSE · THIRD_PARTY_NOTICES.md · SECURITY.md · CONTRIBUTING.md · CHANGELOG.md
├─ docs/screenshots/          Seeded live screenshots used by README.md
├─ docs/SIGNING.md            Windows signing options, current prices and the unsigned-release runbook
├─ js/                        Renderer (no build step, loaded in order by index.html)
├─ test/*.test.js             node:test suites: 298 tests — ZIP, DOCX, PPTX, PDF (encryption), ODF, flat ODF, RTF, EPUB, legacy formats, 60 formulas, chart XML, format writers, VBA, migration, paths, single-app packaging, source build, format picker, layout fixtures, release docs, installer and Linux CI
├─ test/fixtures/             Real sample DOCX, XLSX, PPTX, PDF, CSV, text, HTML, Markdown, ODF, RTF, EPUB and legacy Office files plus their generators
├─ .github/workflows/checks.yml  CI: syntax, tests, portable artifact
├─ .github/workflows/installers.yml  CI: the installer on a clean runner; marks the installer card
├─ .github/workflows/linux.yml  CI: the Linux AppImage on a clean Ubuntu runner
├─ vendor/fabric.min.js       Fabric.js 7.4.0 UMD (MIT) — Photos canvas engine
├─ vendor/fabric.LICENSE      Fabric.js MIT licence (must ship with the bundle)
├─ desktop/                   Electron main process + preload + build tooling
├─ build/                     electron-builder build resources and app identities
├─ assets/icons/              Generated app icons (.ico + .png)
├─ dist/                      Build output, one folder per app
├─ node_modules/              Electron + electron-builder + their deps only
├─ .cloud-attachments/        Files attached to chat sessions (not app data)
└─ .freebuff/                 Freebuff project markers (not app data)
```

## js/ — renderer modules

`js/theme-boot.js` is the exception: it loads in `<head>` before `styles.css` so
the first paint already has the right theme, and it is a file (not an inline
script) because `index.html` carries a `script-src 'self'` CSP.

Load order matters (`index.html` bottom): migrate → shared → formula → zip →
vba → docx → pptx → home → charts → bridge → docs → sheets → slides →
importers → format readers → writers → connectors → fabric → photos.
`migrate.js` must come before `shared.js` because `migrate()` runs during
startup; `formula.js` is used by `sheets.js`; `zip.js` comes after `shared.js`
(shared replaces `window.App`); `vba.js` must load before the editors that keep
a macro project; `writers.js` loads after the shape modules it consumes.

| File | Exposes | Responsibility |
| --- | --- | --- |
| `js/theme-boot.js` | — | Pre-paint theme bootstrap: reads `quartet.theme` and sets `data-theme`/`data-theme-pref` before the stylesheet paints |
| `js/formats/odf.js` | `App.odf` | Dependency-free OpenDocument reader: `readText` (ODT/OTT → editable HTML), `readSheet` (ODS/OTS → workbook tabs, including formula translation, repeats and merges), `readDeck` (ODP/OTP → slides with notes, pictures and tables); DOM-free and tested by `test/odf.test.js` |
| `js/formats/doc.js` | `App.formats.doc` | Word 97-2003 (`.doc`, `.dot`) reader: FIB, table stream, CLX piece table, CHPX/PAPX runs (bold/italic/underline/size/colour/alignment), tables and inline OfficeArt pictures; counts what is still dropped |
| `js/formats/ppt.js` | `App.formats.ppt` | PowerPoint 97-2003 (`.ppt`, `.pps`) reader: record tree, Slide records/SlideListWithText, title/body atoms, picture shapes with geometry, layout colour and simple animation atoms as builds; counts dropped shapes |
| `js/formats/cfb.js` | `App.formats.cfb` | Compound File Binary reader for legacy `.doc`, `.xls`, `.ppt` and `.pps`: FAT, mini stream and directory; `parse(bytes).stream(name)`; DOM-free and tested by `test/cfb.test.js` |
| `js/formats/xls.js` | `App.formats` | BIFF8 `.xls` reader: sheet names, values, cached formula results, merges, bold/italic/underline and date formats; charts, colours and pictures are counted as left behind |
| `js/formats/xlsb.js` | `App.formats` | Excel binary `.xlsb` reader: sheet names, shared strings and the common cell records; styles, dates, charts and pictures are left behind |
| `js/formats/dbf.js` | `App.formats` | dBase III/IV `.dbf` reader: field names become the first row; memos, indexes and formatting are skipped |
| `js/formats/wk1.js` | `App.formats` | Lotus 1-2-3 `.wk1` reader: numbers, labels and cached formula results |
| `js/formats/slk.js` | `App.formats` | SYLK `.slk` reader: quoted strings and cell values |
| `js/formats/legacy-sheets.js` | `App.formats.legacySheets` | Shared 10,000 × 256 workbook creation for the legacy spreadsheet readers |
| `js/formats/pdf.js` | `App.pdfEdit` | Dependency-free PDF reader: xref tables/streams, page tree, Flate content, ToUnicode/WinAnsi fonts, image XObjects, clipping paths and annotations; turns each text line into a positioned `slide.texts` box with size/colour/alignment, pictures into placed layers and painted paths into SVG; tested by `test/pdf.test.js` |
| `js/formats/pdfcrypt.js` | `App.pdfCrypt` | Standard security handler: MD5/RC4, SHA-2 and AES-CBC for R2–R6, empty or entered user/owner password; tested by `test/pdfcrypt.test.js` |
| `js/formats/writers.js` | `App.formats.writers` | Genuine writers for ODT/FODT, ODS/FODS, ODP/FODP, RTF, EPUB, Word 97 `.doc` and BIFF8 `.xls`; DOM-free, reads HTML/deck/workbook shapes and is read back by the existing readers in `test/writers.test.js` |
| `js/formats/vba.js` | `App.formats.vba` | Finds, validates and base64-stores `vbaProject.bin`; attaches the bytes, content type and relationship to OOXML output. Never parses or runs VBA |
| `js/formats/flat-odf.js` | `App.formats.flatOdf` | Flat ODF (`.fodt/.fods/.fodp`) reader that reuses the ODF reader on the single XML document |
| `js/formats/odg.js` | `App.formats.odg` | ODF drawing (`.odg`) reader: drawing pages to slides, text boxes and picture geometry; vectors are counted and skipped |
| `js/formats/iwork.js` | `App.formats.iwork` | Pages/Numbers/Keynote reader: legacy `index.xml` text and modern IWA packages through their embedded `preview.pdf` |
| `js/formats/wpd.js` | `App.formats.wpd` | WordPerfect 5.x/6+ paragraph extractor; formatting is skipped |
| `js/importers.js` | `App.importers` | One picker and registry for non-native formats: extension → reader, bytes or ZIP entries from `quartet:format-pick`, shared XML/media/CSV helpers. Built-in readers: Word, Excel and PowerPoint containers (including macro-enabled and template extensions), plain text, HTML and CSV/TSV. New readers register themselves from `js/formats/` |
| `js/formats/markdown.js` | `App.formats.markdown` | Markdown → Docs HTML and Docs HTML → Markdown: headings, emphasis, code, lists, quotes, tables, safe links and data images; DOM-free and tested by `test/markdown.test.js` |
| `js/formats/rtf.js` | `App.formats.rtf` | RTF → Docs HTML: paragraphs, bold/italic/underline, Windows-1252, bullets, numbered items and simple tables; skips fonts, colours, pictures and fields; tested by `test/rtf.test.js` |
| `js/formats/epub.js` | `App.formats.epub` | EPUB → Docs: container → OPF, spine order, chapter titles, XHTML bodies and manifest pictures as data URLs under the Docs image budget; refuses DRM; tested by `test/epub.test.js` |
| `js/shared.js` | `window.App` | `$`/`$$`, toast/flash/debounce/escapeHtml/relTime, `store` (`quartet.` prefix), `Files` (index + CRUD + `.quartet.json` bundles), legacy migration, modals (`ui.modal/ask/confirm/pick`), backup & restore, `goTo` and the rail tab strip (`paintTabs`, roving tabindex, Ctrl+Tab), startup landing (`lastApp`/`startApp`), `onOpenApp`, `onOpenFile`, theme engine (`App.theme`), ribbon tabs (`App.ribbonTab`), command palette (`App.palette`), File backstage (`App.backstage`), search across every file (`App.search`), per-file version history (`App.versions`), PDF export (`App.pdf`), undo/redo stacks (`App.history`), automatic backups (`App.backup`) |
| `js/migrate.js` | `App.Migration` | Pure legacy migration (`lite.doc/sheet/deck` → file index); loaded before `shared.js` and tested by `node --test` |
| `js/formula.js` | `App.Formula` | Sheets formula engine: cell/sheet references, named ranges, criteria functions, range aggregates; DOM-free and tested by `node --test` |
| `js/zip.js` | `App.Zip` | Dependency-free stored-ZIP writer (`crc32`, `build`, `blob`) used to make `.docx`, `.xlsx` and `.pptx`; also loadable by `node --test` |
| `js/docx.js` | `App.docx` | Dependency-free WordprocessingML reader (`read`): body HTML with headings, runs, lists (direct numbering or a paragraph style), tables, pictures and safe links; counts skipped objects. Uses its own XML parser so `node:test` can load it |
| `js/pptx.js` | `App.pptx` | PowerPoint writer (`build`): presentation, master, layout, theme, slides, text boxes, images, real `a:tbl` tables, deck transitions and `p:timing` element builds; converts SVG/WebP to PNG and returns the ZIP bytes. Reader (`read`): theme colours/fonts, master/layout backgrounds, text runs, pictures and grouped geometry from an existing `.pptx` |
| `js/home.js` | `App.Home` | Shared file-browser grid (cards, rename, duplicate, delete, empty state) used by Docs/Sheets/Slides |
| `js/charts.js` | `App.Charts` | SVG chart rendering (column/bar/line/area/pie) from a spec, `dataUrl()` for embedding, plus dependency-free `fromChartXml` / `chartXml` / `drawingXml` for XLSX round trips |
| `js/bridge.js` | `App.Bridge` | Sheet range → Doc/Slides, chart → Doc/Slides, share/open a file; always inserts in place in the current tab |
| `js/docs.js` | `App.apps.docs` | Document editor: contenteditable title/body, ribbon commands, H1–H3, safe links, image insert with a 1600 px/650 KB fit and 3 MB document budget, table insert plus a row/column/merge/split/header/width toolbar with snapshot undo, page setup (margins, header/footer, page numbers), find & replace (match case, whole word, this/all documents, jump to hit), import (.txt/.md/.html, `.docx`, `.doc`, `.odt`, `.rtf`, `.epub` and flat ODF), export (`.docx`, `.doc`, `.odt`, `.fodt`, `.rtf`, `.epub`, `.md`, PDF, `.html`, `.txt`), VBA preservation through `.docm`, print, word count, autosave |
| `js/sheets.js` | `App.apps.sheets` | Growable 10,000 × 256 grid with a 90-row window, insert/delete row or column with reference shifting, merges, fills, borders, number/date formats, named ranges, widths/heights, range selection, formula engine, cross-sheet refs, sort, freeze, conditional formatting, data validation, tabs, live charts (column/stacked/bar/line/area/pie), CSV/XLSX/ODS/XLS import and export (formulas and chart parts round-trip), PDF, snapshot undo, and `rangeTable()` / `listCharts()` / `chartSvg()` / `importEntries()` for the bridge and smoke |
| `js/slides.js` | `App.apps.slides` | Deck editor: home open/import actions (Open file, Import PPTX, PDF pages, Images) shared with the Insert tab, slides, thumbnails, notes, accents, per-slide layouts, deck themes, deck master plus per-layout overrides, rich text, free-placed images, editable positioned `slide.texts` boxes, tables, slide numbers, builds, transitions, presenter window, sorter, chart slides, PDF import with exact text geometry/forms/notes, `.pptx`/`.ppt`/`.odp` import, snapshot undo, PPTX/ODP/FODP/PDF/HTML export, VBA preservation through `.pptm` |
| `js/connectors.js` | `App.Connectors` | Connectors view: BYOC Discord (bot token or channel webhook), a Slack/Microsoft Teams/generic HTTPS webhook (Adaptive Card for Teams) and an SMTP mail account with a send form; save/test/forget, server and channel pickers, message send; talks only to `window.desktop.connectors` / `.hooks` / `.mail` |
| `js/presenter.js` | — | Presenter-window renderer: mirrors slide state, builds, notes and timer over `BroadcastChannel`, sends next/prev/end to the audience |
| `js/photos.js` | `App.apps.photos` | Photo editor on Fabric.js: one tab per photo with its own undo scope, project autosave through the shell, crop with aspect ratios/guides, tone stack (brightness/contrast/saturation/hue/temperature/vibrance/sharpen/blur) plus auto-enhance, preset thumbnails, before/after compare, text, shapes, arrows/step badges/redaction, brush, eyedropper, layers (visibility/lock/rename/duplicate/flatten), rotate/flip/straighten, pan and zoom-to-cursor, PNG/JPEG export at 1×/2×/original, clipboard and Docs/Slides hand-off |

## desktop/ — shell and build tooling

| File | Responsibility |
| --- | --- |
| `desktop/asset-path.js` | `serveAsset(root, url)` / `resolveAsset(root, pathname)`: the one containment check and file responder behind `quartet://`, shared with `npm test` and `--smoke` |
| `desktop/smoke-sheets.js` | Self-contained renderer probe for the Sheets cards (frozen/rule/chart import, undo/redo for widths/heights/sort/freeze/rules/names, validation and export XML); stringified and run by `desktop/main.js --smoke` |
| `desktop/smoke-slides.js` | Self-contained renderer probe for the Slides cards (layout overrides, tables, PPTX timing/table XML, themed grouped import); the presenter and PDF probes live in `desktop/main.js` |
| `desktop/main.js` | Window host. `quartet://` privileged protocol serving the project root, MIME table, per-app `BrowserWindow`s with icon and title, menu (Ctrl+0..4), `quartet:open-app` / `quartet:open-file` IPC, command-line document opening (`quartet:open-associated` for `.docx`/`.xlsx`/`.pptx`), packaged identity from `resources/quartet-app.json`, shared `userData`, single-instance lock + `second-instance` forwarding, automatic-backup IPC (`quartet:backup-save/list/read`), photo-project IPC (`quartet:photo-save/list/read/remove/prune/pin`, ten unpinned plus pinned in `<userData>\photos`), connector IPC (`quartet:connector-*`, `quartet:discord-*`; secret in the OS-encrypted `<userData>\connectors.json` envelope), document import IPC (`quartet:xlsx-pick`, `quartet:pptx-pick`, `quartet:pdf-import`, `quartet:format-pick`), presenter IPC (`quartet:presenter-open/close`), mail IPC (`quartet:mail-*`, a `net`/`tls` SMTP client), `--smoke` harness and the `--smoke-connectors-restart` two-launch check |
| `desktop/preload.js` | `contextBridge` → `window.desktop = { isDesktop, platform, openApp(app, fileId), onOpenFile(cb), onOpenAssociated(cb), backups, photos, connectors, hooks, mail, presenter, pdf, xlsx, pptx, versions }` — no Node beyond these |
| `desktop/package-config.js` | One `APP` / `FILES` / `ASSOCIATIONS` manifest shared by every target, so the portable, installer and Linux builds cannot drift |
| `desktop/capture-readme.js` | Development-only screenshot run: seeds a scratch profile with a document, workbook, deck and photo, then captures `docs/screenshots/*.png` through the real renderer |
| `desktop/package-apps.js` | Builds the one portable exe into `dist/office/`; `win.icon`; `extraResources` (icons); the shared `files` list for the asar |
| `desktop/package-installers.js` | Builds the per-user NSIS setup into `dist/installers/office/`: assisted install, "Quartet Office" Start Menu entry, uninstaller, Open With-only entries for `.docx`/`.xlsx`/`.pptx` on the one exe (`build/assoc-office.nsh`) |
| `desktop/package-linux.js` | Builds the Linux x64 AppImage into `dist/linux/` with `linux.icon` = the 512 px PNG, `executableName: quartet-office` and PNG-only extra resources; no associations or shortcuts |
| `desktop/make-shortcuts.ps1` | Copies the exe and `office.ico` to `%LOCALAPPDATA%\Programs\Quartet Office`, writes the `Quartet Office` Desktop shortcut, removes retired per-app and ZapChat/Teams entries |
| `desktop/verify-installers.ps1` | CI-only clean-runner acceptance: refuses a dirty profile (process, profile, Start Menu group, desktop shortcut, ProgIDs), silently installs the setup, launches its real Start Menu shortcut (scanning every same-named Electron process for the window owner and checking its exe), verifies the three association commands, uninstalls (both shortcuts, Open With entries, empty Start Menu group), and checks a `%APPDATA%\Quartet Office` sentinel |
| `desktop/verify-upgrade.ps1` | CI-only 2.4.1 upgrade fixture: creates five stub uninstall keys plus a 3.0 decoy, runs the real setup through the interactive cleanup page (UI Automation asserts the checked box) and `/S`, and checks the stubs received `/KEEP_APP_DATA`, the decoy never ran, the Open With entries survive, and the fixture profile sentinel remains |

## build/ and assets/

| Path | Purpose |
| --- | --- |
| `build/apps/office.json` | `{"app": null}` — office/hub identity |
| `build/apps/docs.json` … `photos.json` | `{"app": "<key>"}` — packaged identity, copied to `resources/quartet-app.json` |
| `build/assoc-office.nsh` | Installer macros that add all three native formats to the Open With list pointing at the one exe, and remove them on uninstall; the user's default handler is never changed |
| `build/make-icons.py` | Draws the five icons from shapes; writes to `assets/icons/` |
| `assets/icons/<key>.ico` | 16/24/32/48/64/128/256 px icon — embedded in the exe, shipped to the window and used by the shortcuts |
| `assets/icons/<key>.png` | 512 px PNG render — the Linux package icon and the off-Windows window icon |

Keys: `office`, `docs`, `sheets`, `slides`, `photos` (labels: Office, Docs, Sheets, Slides, Photos).

## dist/ — build output

```
dist/office/Quartet Office.exe      portable single-file app (~106 MB)
dist/office/win-unpacked/           unpacked build (stdout works here; used by --smoke)
  Quartet Office.exe
  resources/app.asar                the whole renderer + main process
  resources/icons/*.ico             unpacked icons (nativeImage can't read asar)
dist/office/builder-*.yml           electron-builder metadata
dist/installers/office/
  Quartet Office Setup 3.1.0.exe    per-user NSIS installer
  builder-debug.yml                 generated script (associations + shortcuts)
dist/linux/quartet-office-3.1.0-x86_64.AppImage   Linux source build
dist/linux/linux-unpacked/quartet-office       unpacked Linux app (stdout works here)
  resources/app.asar                the same renderer + main process
  resources/icons/*.png             the 512 px icon
```

Installed copy (what the shortcut runs):
`%LOCALAPPDATA%\Programs\Quartet Office\{Quartet Office.exe, office.ico}`

Desktop shortcut: `%USERPROFILE%\Desktop\Quartet Office.lnk`.
`npm run shortcuts` also removes retired per-app shortcuts and the `Quartet
Docs/Sheets/Slides/Photos.exe` copies, plus `Quartet ZapChat.exe`,
`Quartet Teams.exe` and their icons, if a previous install left them behind.

## Photos and the storage quota

Photos is deliberately not a file app. The live canvas uses an object URL so
undo snapshots (which reference it) stay small, and the original file's data URL
is kept in memory for the project file and full-resolution export. After each
burst of edits the renderer sends `{ name, w, h, bg, source, canvas, preCrop,
preResize }` through `window.desktop.photos.save`; the shell writes
`<userData>\photos\<id>.json` and keeps ten unpinned projects, reporting an
eleventh instead of deleting it. Pinned projects are never pruned. Nothing photo-shaped is written to `localStorage` or
`App.files`, so a 12 MP photo cannot exhaust the ~5 MB quota. The trade-off is
that a browser-only run (no preload bridge) has no project store — the editor
still works, it just cannot reopen yesterday's photo.

## Where the data lives

### User data (the important part)

| What | Location |
| --- | --- |
| Electron profile (all user files) | `%APPDATA%\Quartet Office` |
| The actual documents | `%APPDATA%\Quartet Office\Local Storage\leveldb\` (Chromium localStorage) |
| Read/write it via | the app only — `App.files` / `App.store` in `js/shared.js` |
| Backup file | Rail → **Back up** → `quartet-office-YYYY-MM-DD.json` (downloaded) |
| Automatic backups (last 7) | `%APPDATA%\Quartet Office\backups\quartet-<timestamp>.json` — written by the shell once a day; restore from File → Back up |
| Photo projects (10 unpinned + pinned) | `%APPDATA%\Quartet Office\photos\<id>.json` + `<id>.meta` — written by the shell from `js/photos.js`; an 11th save asks before pruning, pinned projects are never pruned, and Recent can export/import project JSON |
| Connector credentials (BYOC) | `%APPDATA%\Quartet Office\connectors.json` — OS-encrypted `safeStorage` envelope (DPAPI on Windows), mode 0600; legacy plaintext migrates on first read; written only by `desktop/main.js`; never included in a backup |
| Version snapshots (last 10 per file) | `%APPDATA%\Quartet Office\versions\<file id>\<timestamp>.json` — written through IPC at most every 5 minutes; restore from File → Version history |
| Restore | Rail → **Restore** → pick that JSON (replaces everything) |

On Linux the same profile is `~/.config/Quartet Office`, with `photos/`,
`backups/`, `versions/` and `connectors.json` under it.

The one app deliberately resolves to this one profile, so a file made in Docs
is listed in the Sheets and Slides tabs too. Photos is the exception: its
projects live in `photos\` as files, not in localStorage or the file index (see
below).

### localStorage keys (prefix `quartet.`)

| Key | Written by | Contents |
| --- | --- | --- |
| `quartet.files` | `js/shared.js` | Array of metadata: `{ id, kind, name, createdAt, updatedAt }` |
| `quartet.file.<id>` | `js/shared.js` | One file's payload, see shapes below |
| `quartet.open.doc` / `.sheet` / `.deck` | `js/docs.js`, `js/sheets.js`, `js/slides.js` | Last open file id per app (reopen on launch) |
| `quartet.zapchat`, `quartet.teams`, `lite.teams` | retired chat builds | Left on disk untouched: no current code reads or writes them, so an old chat export can still be recovered by hand |
| `quartet.lastApp` | `js/shared.js` | Last program tab shown; the startup landing unless `startApp` is `docs` |
| `quartet.startApp` | `js/shared.js` | `last` (default) resumes `lastApp`; `docs` always starts on Docs |
| `quartet.photo.last` | `js/photos.js` | Id of the most recent photo project, so the empty stage can offer “Reopen the last photo” |
| `quartet.theme` | `js/shared.js`, `index.html` bootstrap | `"light"`, `"dark"` or `"system"` (default) |
| `quartet.migrated` | `js/shared.js` | `2` once the legacy import has run |
| `lite.doc`, `lite.sheet`, `lite.deck` | legacy builds | Read once by `migrate()`, then left alone |

Backups contain `{ app: "quartet-office", version: 2, files: [{ meta, data }] }`; restore only requires `files`. They never contain a connector credential, and older backups that carry `zapchat`/`teams` are accepted with those keys ignored.

### Exports (what leaves the app)

| App | Format | Button |
| --- | --- | --- |
| Docs | `.docx`/`.docm` (OOXML with page setup, header/footer, numbering, table styles and images), `.doc` (Word 97, text only), `.odt`/`.fodt`, `.rtf`, `.epub`, `.md`, PDF, `.html`, `.txt`, print; `.docx`, `.doc`, `.odt`, `.fodt`, `.rtf`, `.md` and `.epub` import | ribbon right side / Import Word, Open file |
| Sheets | `.xlsx`/`.xlsm` (all tabs, styles, formulas, merges, rules, validation and native charts), `.xls` (BIFF8), `.ods`/`.fods`, CSV of the active tab, PDF; chart `.svg` | `XLSX`, `XLS`, `ODS`, `FODS`, `CSV`, `PDF`, chart strip |
| Slides | `.pptx`/`.pptm` (OOXML, with the deck master, tables, transitions, builds and positioned text), `.odp`/`.fodp`, PDF, self-contained `.html` deck; `.pptx`/`.ppt`/`.pps`/`.odp` import; editable PDF text/pictures/forms (page-image fallback); images as slides | `Open file`, `Import PPTX`, `PDF pages`, `Images` on the home screen; `PPTX`, `ODP`, `PDF`, `Download` in the editor |
| Photos | `.png` (transparency) or `.jpg` (quality slider) at 1×, 2× or the original photo's resolution; canvas is flattened; metadata stripped; also clipboard and Docs/Slides | `Export`, `Copy image`, `To Docs`, `To Slides` |

## Find it fast

| Looking for | Go to |
| --- | --- |
| The `quartet.` key prefix / storage wrapper | `js/shared.js` ≈ line 6, `store` ≈ line 40 |
| `Files.create/save/remove` | `js/shared.js` ≈ line 150 |
| Backup / restore | `js/shared.js` ≈ line 400 |
| Rail tab strip and landing tab | `js/shared.js` (`paintTabs`, `goTo`, `startup`), `index.html` rail |
| Window icon resolution | `desktop/main.js` `iconFor()` |
| Shared profile + single-instance lock | `desktop/main.js` top and `startup` block |
| Tab hand-off from the shell | `desktop/main.js` (`showApp`, `quartet:go-app`), `js/shared.js` (`onOpenApp`) |
| Icon drawing | `build/make-icons.py` |
| Shortcut creation | `desktop/make-shortcuts.ps1` |
| Formula engine | `js/sheets.js` (`evaluate`, `rangeTable`) |
| Chart shapes | `js/charts.js` (`render`, `dataUrl`) |
| Theme tokens (light vs dark) | `styles.css` top: `:root[data-theme="light"\|dark"]` |
| Theme switching | `js/shared.js` `applyTheme` / `setTheme`; bootstrap in `index.html` `<head>` |
| Ribbon tabs | `js/shared.js` `ribbonTab`; `data-tab` attributes in `index.html` |
| Command palette | `js/shared.js` `commandList` / `openPalette` |
| Docs find bar / all-document results | `js/docs.js` find & replace block |
| Docs table tools | `js/docs.js` `tableCommand`, `tableUndo`/`tableRedo`; `#doc-table-tools` in `index.html` |
| DOCX reader | `js/docx.js` (`App.docx.read`); import via `quartet:docx-pick` in `desktop/main.js` |
| Sheets sort / freeze | `js/sheets.js` `sortSelection`, `toggleFreeze` |
| Undo / redo | `js/shared.js` `history`; snapshots in `js/sheets.js` (`restoreSnap`) and `js/slides.js` (`restoreSnap`) |
| Grid size / insert or delete row | `js/sheets.js` `grow`, `restructure`, `remapRefs` |
| Automatic backups | `js/shared.js` `autoBackup` / `renderAutoBackups`; disk writes in `desktop/main.js` |
| Conditional formatting | `js/sheets.js` `ruleAt` / `addRule` / `clearRules`; data in `tab.rules` |
| Connectors, Discord credential, send | `js/connectors.js`; main-process verbs in `desktop/main.js` (connectors section) |
| Slack / generic webhook, save and send | `js/connectors.js` (`hook*`); `desktop/main.js` (`quartet:webhook-*`) |
| DOCX export, images/tables, page setup | `js/docs.js` (`docxParts`, `docxBlob`, `wordBlocks`, `insertTable`) |
| DOCX import | `js/docx.js` (`App.docx.read`), `quartet:docx-pick` in `desktop/main.js`; button `#docs-import-docx` |
| Docs links, image budget | `js/docs.js` (`sanitize`, `fitImage`, `insertImageDataUrl`); `quartet:open-external` in `desktop/main.js` |
| XLSX export/import | `js/sheets.js` (`xlsxBlob`, `importWorkbook`, `parseStyles`, `parseRules`, `parseFreeze`, `parseDxfs`); unzip in `desktop/main.js`; frozen/rules/chart summary in `importReport` |
| Sheets formula errors + tests | `js/formula.js` (`ERR`, `isError`), `test/formula.test.js`; renderers use `Formula.isError` |
| Sheets data validation | `js/sheets.js` (`validationProblem`, `validationAt`, `openValidation`); `tab.validations`; exported by `sheetXml` |
| PPTX export | `js/pptx.js` (`App.pptx.build`); button in `js/slides.js` |
| PPTX import | `App.pptx.read` in `js/pptx.js`; `quartet:pptx-pick` in `desktop/main.js` |
| Deck master, per-layout overrides, element builds | `js/slides.js` (`masterValues`, `masterValuesFor`, `applyMaster`, `buildTargets`, `renderBuilds`); markup `#master-panel`, `#build-list` |
| Slide tables | `js/slides.js` (`renderTables`, `tablePrint`); `js/pptx.js` (`tableFrame`) |
| Presenter view | `presenter.html`, `js/presenter.js`, `desktop/main.js` (`openPresenter`) |
| PDF text/pictures | `js/formats/pdf.js` (`App.pdfEdit`, `read`, `deckFrom`); button `#slide-import-pdf` in `js/slides.js` |
| PDF page-image fallback | `js/slides.js` (`imageDeck`), `desktop/main.js` (`quartet:pdf-import`) |
| Named ranges | `js/sheets.js` (`book.names`, `openNames`) |
| Styled XLSX export | `js/sheets.js` (`styleRegistry`, `sheetXml`, `xlsxBlob`) |
| Email connector, SMTP client | `js/connectors.js` (`mail*`); `desktop/main.js` (`quartet:mail-*`, `smtpSession`) |
| Slide animation / apply to all | `js/slides.js`; `styles.css` (`animFade`/`animRise`/`animZoom`) |
| PDF for any app | `App.pdf` in `js/shared.js`; `quartet:pdf-save` in `desktop/main.js` |
| Version history | `App.versions` in `js/shared.js`; `quartet:version-*` in `desktop/main.js` |
| Search every file | `searchAll` / `#gsearch` in `js/shared.js` |
| ZIP writer and its test | `js/zip.js`, `test/zip.test.js` (`npm test`) |
| DOCX reader and its test | `js/docx.js`, `test/docx.test.js` (`npm test`) |
| Photo canvas, tabs, projects, crop, tone, layers | `js/photos.js` (`placeImage`, `applyTab`, `saveProject`, `buildCrop`, `filtersFor`, `renderLayers`); engine `vendor/fabric.min.js` |
| Slide layouts and themes | `js/slides.js` `LAYOUTS`, `THEMES`, `applyLook` |
| File backstage | `js/shared.js` `BACKSTAGE`, `openBackstage`; markup `#backstage` |

<!-- lore:start -->
<!-- lore:managed -->
_Generated by Lore on 9 Dec 2026 · 60 files · 27827 lines_

## Start here

- Node package `quartet-office`
- `README.md`
- `AGENTS.md`
- `package.json`
- `index.html`

## Packages

- `root` — Docs, Sheets, Slides and Photos in one offline desktop app, with a tab for each and BYOC Discord, Slack and Teams connectors.

## Commands

- `npm run test`
- `npm run start`

## Tests

- 7 test file(s) in `test` (7)

## Git

- Branch `main`
- `c438e71` Document the verified source distribution and refresh the index · 7 Dec 2026
- `c7d9fb5` Record the clean source-ZIP build verification · 6 Dec 2026
- `c062256` Record source-only signing status and refresh the index · 6 Dec 2026
- `76597f5` Ship source-only builds with a double-click builder · 6 Dec 2026
- `4163945` Refresh the generated project index · 6 Dec 2026

## Languages

- JavaScript — 32 files
- Markdown — 12 files
- PowerShell — 4 files
- YAML — 4 files
- HTML — 2 files
- JSON — 2 files

## Layout

- `root files` — 20 files, 8120 lines
- `js/` — 16 files, 13883 lines
- `desktop/` — 12 files, 4745 lines
- `test/` — 7 files, 710 lines
- `.github/` — 4 files, 243 lines
- `docs/` — 1 files, 126 lines

## Recently changed

- `CHANGELOG.md` — 7 Dec 2026
- `CLAUDE.md` — 5 Dec 2026
- `GEMINI.md` — 5 Dec 2026
- `BUILDING.md` — 6 Dec 2026
- `docs/SIGNING.md` — 6 Dec 2026
- `.gitignore` — 6 Dec 2026
- `CONTRIBUTING.md` — 6 Dec 2026
- `README.md` — 6 Dec 2026
- `build.cmd` — 6 Dec 2026

## Sessions

- No captured sessions yet.
- 1 chat(s) ran in Freebuff Cloud and have no local transcript.

<!-- lore:end -->
