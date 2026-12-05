# Quartet Office — index of files and data

Where everything lives. Architecture and reasoning are in `wiki.md`; rules and
commands in `AGENTS.md`.

Last verified: 2026-12-05 · v2.4.1 · undo/redo, growable sheets, merges/formats,
named ranges, styled XLSX import/export, DOCX/PPTX/PDF export plus PPTX import,
deck master and element builds, per-file version history, global file search,
Photos with tabs/saved projects/annotation, and BYOC connectors (Discord, Slack,
Teams, Email over SMTP).

## Project root

```
Quartet Office/
├─ index.html                 Single page: rail + theme switch, four app views and the
│                             Connectors pane, docs find bar, present overlay, sorter,
│                             File backstage, command palette, toast
├─ styles.css                 All styles (including .single-app accent rules)
├─ package.json               Scripts, Electron/electron-builder dev deps, v2.4.1
├─ package-lock.json
├─ AGENTS.md · index.md · wiki.md
├─ js/                        Renderer (no build step, loaded in order by index.html)
├─ test/zip.test.js           node:test suite for the ZIP writer (npm test)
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

Load order matters (`index.html` bottom): shared → zip → pptx → home → charts →
bridge → docs → sheets → slides → connectors → fabric → photos. `zip.js` must
come after `shared.js` (shared replaces `window.App`), and `pptx.js` after zip,
before any export runs.

| File | Exposes | Responsibility |
| --- | --- | --- |
| `js/shared.js` | `window.App` | `$`/`$$`, toast/flash/debounce/escapeHtml/relTime, `store` (`quartet.` prefix), `Files` (index + CRUD + `.quartet.json` bundles), legacy migration, modals (`ui.modal/ask/confirm/pick`), backup & restore, `goTo`, single-app detection, `--app-accent`, `onOpenFile`, theme engine (`App.theme`), ribbon tabs (`App.ribbonTab`), command palette (`App.palette`), File backstage (`App.backstage`), search across every file (`App.search`), per-file version history (`App.versions`), PDF export (`App.pdf`), undo/redo stacks (`App.history`), automatic backups (`App.backup`) |
| `js/zip.js` | `App.Zip` | Dependency-free stored-ZIP writer (`crc32`, `build`, `blob`) used to make `.docx`, `.xlsx` and `.pptx`; also loadable by `node --test` |
| `js/pptx.js` | `App.pptx` | PowerPoint writer (`build`): presentation, master, layout, theme, slides, text boxes, images; converts SVG/WebP to PNG and returns the ZIP bytes. Reader (`read`): text runs, pictures, geometry and background from an existing `.pptx` |
| `js/home.js` | `App.Home` | Shared file-browser grid (cards, rename, duplicate, delete, empty state) used by Docs/Sheets/Slides |
| `js/charts.js` | `App.Charts` | SVG chart rendering (column/bar/line/pie) from a spec, `dataUrl()` for embedding |
| `js/bridge.js` | `App.Bridge` | Sheet range → Doc/Slides, chart → Doc/Slides, share/open a file; in-place insert in the hub, detached hand-off in single-app windows |
| `js/docs.js` | `App.apps.docs` | Document editor: contenteditable title/body, ribbon commands, H1–H3, links, image/table insert, page setup (margins, header/footer, page numbers), find & replace, import (.txt/.md/.html), export (`.docx`, `.doc`, PDF, `.html`, `.txt`), print, word count, autosave |
| `js/sheets.js` | `App.apps.sheets` | Growable grid (`rows`/`cols`, insert/delete row or column with reference shifting), merges (row/col span), fills, borders, number/date formats, named ranges, column widths and row heights, range selection, formula engine (SUM/MEDIAN/PRODUCT/POWER/… plus COUNTIF/SUMIF/AVERAGEIF and text helpers), cross-sheet refs and `$` absolutes, sort selection, freeze top row/first column, conditional formatting, tabs, charts per tab (column/stacked/bar/line/area/pie), CSV and XLSX import/export (import keeps bold/italic/alignment/fill/number formats, merges and widths), PDF, snapshot undo, `rangeTable()` / `listCharts()` / `chartSvg()` for the bridge |
| `js/slides.js` | `App.apps.slides` | Deck editor: slides, thumbnails, notes, accents, per-slide layouts, deck themes, deck master (background/ink/title face/type scale, readable auto-ink), rich text (bold/italic/underline/size/colour/bullets), free-placed images with drag/resize, slide numbers, slide and per-element builds, fade/slide transitions, apply-layout-to-all, sorter, chart slides, `.pptx` import, snapshot undo, PPTX/PDF/self-contained HTML export |
| `js/connectors.js` | `App.Connectors` | Connectors view: BYOC Discord (bot token or channel webhook), a Slack/Microsoft Teams/generic HTTPS webhook (Adaptive Card for Teams) and an SMTP mail account with a send form; save/test/forget, server and channel pickers, message send; talks only to `window.desktop.connectors` / `.hooks` / `.mail` |
| `js/photos.js` | `App.apps.photos` | Photo editor on Fabric.js: one tab per photo with its own undo scope, project autosave through the shell, crop with aspect ratios/guides, tone stack (brightness/contrast/saturation/hue/temperature/vibrance/sharpen/blur) plus auto-enhance, preset thumbnails, before/after compare, text, shapes, arrows/step badges/redaction, brush, eyedropper, layers (visibility/lock/rename/duplicate/flatten), rotate/flip/straighten, pan and zoom-to-cursor, PNG/JPEG export at 1×/2×/original, clipboard and Docs/Slides hand-off |

## desktop/ — shell and build tooling

| File | Responsibility |
| --- | --- |
| `desktop/main.js` | Window host. `quartet://` privileged protocol serving the project root, MIME table, per-app `BrowserWindow`s with icon and title, menu (Ctrl+0..4), `quartet:open-app` / `quartet:open-file` IPC, packaged identity from `resources/quartet-app.json`, shared `userData`, single-instance lock + `second-instance` forwarding, automatic-backup IPC (`quartet:backup-save/list/read`), photo-project IPC (`quartet:photo-save/list/read/remove`, newest ten in `<userData>\photos`), connector IPC (`quartet:connector-*`, `quartet:discord-*`; secret in `<userData>\connectors.json`), document import IPC (`quartet:xlsx-pick`, `quartet:pptx-pick`), mail IPC (`quartet:mail-*`, a `net`/`tls` SMTP client), `--smoke` harness |
| `desktop/preload.js` | `contextBridge` → `window.desktop = { isDesktop, platform, openApp(app, fileId), onOpenFile(cb), backups, photos, connectors, hooks, mail, pdf, xlsx, pptx, versions }` — no Node beyond these |
| `desktop/package-apps.js` | Builds five portable exes into `dist/<key>/`. Per-app child process; `win.icon`; `extraResources` (identity JSON + icons); `files` list for the asar |
| `desktop/make-shortcuts.ps1` | Copies exes + `.ico` files to `%LOCALAPPDATA%\Programs\Quartet Office`, writes five Desktop shortcuts pointing at the installed copies, removes retired ZapChat/Teams entries |

## build/ and assets/

| Path | Purpose |
| --- | --- |
| `build/apps/office.json` | `{"app": null}` — office/hub identity |
| `build/apps/docs.json` … `photos.json` | `{"app": "<key>"}` — packaged identity, copied to `resources/quartet-app.json` |
| `build/make-icons.py` | Draws the five icons from shapes; writes to `assets/icons/` |
| `assets/icons/<key>.ico` | 16/24/32/48/64/128/256 px icon — embedded in the exe, shipped to the window and used by the shortcuts |
| `assets/icons/<key>.png` | 256 px preview copy |

Keys: `office`, `docs`, `sheets`, `slides`, `photos` (labels: Office, Docs, Sheets, Slides, Photos).

## dist/ — build output

```
dist/<key>/Quartet <Label>.exe      portable single-file app (~106 MB)
dist/<key>/win-unpacked/            unpacked build (stdout works here; used by --smoke)
  Quartet <Label>.exe
  resources/app.asar                the whole renderer + main process
  resources/quartet-app.json        this build's identity
  resources/icons/*.ico             unpacked icons (nativeImage can't read asar)
dist/<key>/builder-*.yml            electron-builder metadata
```

Installed copies (what the shortcuts run):
`%LOCALAPPDATA%\Programs\Quartet Office\{Quartet Office.exe, Quartet Docs.exe, …, office.ico, …}`

Desktop shortcuts: `%USERPROFILE%\Desktop\Quartet {Office,Docs,Sheets,Slides,Photos}.lnk`.
`npm run shortcuts` also removes retired `Quartet ZapChat.exe`, `zapchat.ico`,
`Quartet Teams.exe`, `teams.ico` and their shortcuts if a previous install left
them behind.

## Photos and the storage quota

Photos is deliberately not a file app. The live canvas uses an object URL so
undo snapshots (which reference it) stay small, and the original file's data URL
is kept in memory for the project file and full-resolution export. After each
burst of edits the renderer sends `{ name, w, h, bg, source, canvas }` through
`window.desktop.photos.save`; the shell writes `<userData>\photos\<id>.json` and
keeps the newest ten. Nothing photo-shaped is written to `localStorage` or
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
| Photo projects (last 10) | `%APPDATA%\Quartet Office\photos\<id>.json` + `<id>.meta` — written by the shell from `js/photos.js`; reopen from Photos → Recent |
| Connector credentials (BYOC) | `%APPDATA%\Quartet Office\connectors.json` (mode 0600) — written only by `desktop/main.js`; never included in a backup |
| Version snapshots (last 10 per file) | `%APPDATA%\Quartet Office\versions\<file id>\<timestamp>.json` — written through IPC at most every 5 minutes; restore from File → Version history |
| Restore | Rail → **Restore** → pick that JSON (replaces everything) |

All five builds deliberately resolve to this one profile, so a file made in Docs
is listed in Sheets/Slides windows too. Photos is the exception: its
projects live in `photos\` as files, not in localStorage or the file index (see
below).

### localStorage keys (prefix `quartet.`)

| Key | Written by | Contents |
| --- | --- | --- |
| `quartet.files` | `js/shared.js` | Array of metadata: `{ id, kind, name, createdAt, updatedAt }` |
| `quartet.file.<id>` | `js/shared.js` | One file's payload, see shapes below |
| `quartet.open.doc` / `.sheet` / `.deck` | `js/docs.js`, `js/sheets.js`, `js/slides.js` | Last open file id per app (reopen on launch) |
| `quartet.zapchat`, `quartet.teams`, `lite.teams` | retired chat builds | Left on disk untouched: no current code reads or writes them, so an old chat export can still be recovered by hand |
| `quartet.lastApp` | `js/shared.js` | Last app in the hub window |
| `quartet.photo.last` | `js/photos.js` | Id of the most recent photo project, so the empty stage can offer “Reopen the last photo” |
| `quartet.theme` | `js/shared.js`, `index.html` bootstrap | `"light"`, `"dark"` or `"system"` (default) |
| `quartet.migrated` | `js/shared.js` | `2` once the legacy import has run |
| `lite.doc`, `lite.sheet`, `lite.deck` | legacy builds | Read once by `migrate()`, then left alone |

Backups contain `{ app: "quartet-office", version: 2, files: [{ meta, data }] }`; restore only requires `files`. They never contain a connector credential, and older backups that carry `zapchat`/`teams` are accepted with those keys ignored.

### Exports (what leaves the app)

| App | Format | Button |
| --- | --- | --- |
| Docs | `.docx` (OOXML), `.doc` (Word-compatible HTML), PDF, `.html`, `.txt`, print | ribbon right side |
| Sheets | `.xlsx` (all tabs, with fonts/fills/borders/alignment/number formats/date serials), CSV of the active tab, PDF; chart `.svg` | `XLSX`, `CSV`, `PDF`, chart strip |
| Slides | `.pptx` (OOXML, with the deck master), PDF, self-contained `.html` deck (keyboard-navigable); `.pptx` import | `PPTX`, `PDF`, `Download`, `Import PPTX` |
| Photos | `.png` (transparency) or `.jpg` (quality slider) at 1×, 2× or the original photo's resolution; canvas is flattened; metadata stripped; also clipboard and Docs/Slides | `Export`, `Copy image`, `To Docs`, `To Slides` |

## Find it fast

| Looking for | Go to |
| --- | --- |
| The `quartet.` key prefix / storage wrapper | `js/shared.js` ≈ line 6, `store` ≈ line 40 |
| `Files.create/save/remove` | `js/shared.js` ≈ line 150 |
| Backup / restore | `js/shared.js` ≈ line 400 |
| Single-app detection and accent | `js/shared.js` ≈ line 8 and `startup` block |
| Window icon resolution | `desktop/main.js` `iconFor()` |
| Shared profile + single-instance lock | `desktop/main.js` top and `startup` block |
| Per-app identity JSON | `build/apps/*.json` → `resources/quartet-app.json` |
| Icon drawing | `build/make-icons.py` |
| Shortcut creation | `desktop/make-shortcuts.ps1` |
| Formula engine | `js/sheets.js` (`evaluate`, `rangeTable`) |
| Chart shapes | `js/charts.js` (`render`, `dataUrl`) |
| Theme tokens (light vs dark) | `styles.css` top: `:root[data-theme="light"\|dark"]` |
| Theme switching | `js/shared.js` `applyTheme` / `setTheme`; bootstrap in `index.html` `<head>` |
| Ribbon tabs | `js/shared.js` `ribbonTab`; `data-tab` attributes in `index.html` |
| Command palette | `js/shared.js` `commandList` / `openPalette` |
| Docs find bar | `js/docs.js` find & replace block |
| Sheets sort / freeze | `js/sheets.js` `sortSelection`, `toggleFreeze` |
| Undo / redo | `js/shared.js` `history`; snapshots in `js/sheets.js` (`restoreSnap`) and `js/slides.js` (`restoreSnap`) |
| Grid size / insert or delete row | `js/sheets.js` `grow`, `restructure`, `remapRefs` |
| Automatic backups | `js/shared.js` `autoBackup` / `renderAutoBackups`; disk writes in `desktop/main.js` |
| Conditional formatting | `js/sheets.js` `ruleAt` / `addRule` / `clearRules`; data in `tab.rules` |
| Connectors, Discord credential, send | `js/connectors.js`; main-process verbs in `desktop/main.js` (connectors section) |
| Slack / generic webhook, save and send | `js/connectors.js` (`hook*`); `desktop/main.js` (`quartet:webhook-*`) |
| DOCX export, images/tables, page setup | `js/docs.js` (`docxBlob`, `wordBlocks`, `insertTable`) |
| XLSX export/import | `js/sheets.js` (`xlsxBlob`, `importWorkbook`, `parseStyles`); unzip in `desktop/main.js` |
| PPTX export | `js/pptx.js` (`App.pptx.build`); button in `js/slides.js` |
| PPTX import | `App.pptx.read` in `js/pptx.js`; `quartet:pptx-pick` in `desktop/main.js` |
| Deck master, element builds | `js/slides.js` (`masterValues`, `applyMaster`, `buildTargets`, `renderBuilds`); markup `#master-panel`, `#build-list` |
| Named ranges | `js/sheets.js` (`book.names`, `openNames`) |
| Styled XLSX export | `js/sheets.js` (`styleRegistry`, `sheetXml`, `xlsxBlob`) |
| Email connector, SMTP client | `js/connectors.js` (`mail*`); `desktop/main.js` (`quartet:mail-*`, `smtpSession`) |
| Slide animation / apply to all | `js/slides.js`; `styles.css` (`animFade`/`animRise`/`animZoom`) |
| PDF for any app | `App.pdf` in `js/shared.js`; `quartet:pdf-save` in `desktop/main.js` |
| Version history | `App.versions` in `js/shared.js`; `quartet:version-*` in `desktop/main.js` |
| Search every file | `searchAll` / `#gsearch` in `js/shared.js` |
| ZIP writer and its test | `js/zip.js`, `test/zip.test.js` (`npm test`) |
| Photo canvas, tabs, projects, crop, tone, layers | `js/photos.js` (`placeImage`, `applyTab`, `saveProject`, `buildCrop`, `filtersFor`, `renderLayers`); engine `vendor/fabric.min.js` |
| Slide layouts and themes | `js/slides.js` `LAYOUTS`, `THEMES`, `applyLook` |
| File backstage | `js/shared.js` `BACKSTAGE`, `openBackstage`; markup `#backstage` |

<!-- lore:start -->
_Generated by Lore on 29 Nov 2026 · 22 files · 15207 lines_

## Start here

- Node package `quartet-office`
- `AGENTS.md`
- `package.json`
- `index.html`

## Languages

- JavaScript — 12 files
- JSON — 3 files
- Markdown — 3 files
- CSS — 1 files
- HTML — 1 files
- PowerShell — 1 files

## Layout

- `js/` — 9 files, 8298 lines
- `root files` — 8 files, 6013 lines
- `desktop/` — 4 files, 884 lines
- `.agents/` — 1 files, 12 lines

## Recently changed

- `js/shared.js` — today
- `desktop/main.js` — today
- `js/photos.js` — today
- `styles.css` — today
- `index.html` — today
- `js/bridge.js` — today
- `desktop/preload.js` — today
- `desktop/package-apps.js` — today
- `package.json` — today
- `desktop/make-shortcuts.ps1` — today

## Sessions

- No captured sessions yet.
- 1 chat(s) ran in Freebuff Cloud and have no local transcript.

<!-- lore:end -->
