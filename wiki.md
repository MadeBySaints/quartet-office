# Quartet Office — wiki

How the suite works and why. Paths are in `index.md`; rules and commands in
`AGENTS.md`.

Last verified: 2026-12-05 · v2.4.1 · undo/redo, growable sheets with merges,
number formats, named ranges and styled XLSX import/export, DOCX/PPTX/PDF export,
PPTX import, a deck master and per-element builds, per-file version history,
search across every file, the Fabric.js Photos editor with tabs, saved projects
and annotation, and BYOC connectors (Discord, Slack/Teams/generic webhooks and
SMTP email) in place.

## 1. Runtime architecture

```
Electron main process (desktop/main.js)  ── owns the profile, one or more windows
   │  quartet:// protocol  → serves index.html, styles.css, js/* from the app root
   │  IPC: quartet:open-app  (renderer → main)   open/raise another app's window
   │  IPC: quartet:open-file (main → renderer)   "open this file id"
   │  IPC: quartet:connector-*  credential; quartet:discord-*  outbound request
   │       quartet:webhook-*    Slack/generic endpoint; quartet:pdf-save
   │       quartet:xlsx-pick    expand a chosen workbook; quartet:version-*
   ▼
BrowserWindow (one per app: office hub, docs, sheets, slides, photos)
   │  preload.js → window.desktop = { isDesktop, platform, openApp, onOpenFile,
   │                                 backups, photos, connectors, hooks, pdf,
   │                                 xlsx, versions }   (no Node)
   ▼
Renderer: index.html + styles.css + js/*.js  (window.App namespace)
   └─ localStorage under %APPDATA%\Quartet Office
```

- **One process, many windows.** `windows` is a `Map` keyed by app name; asking
  for an app that is already open shows/focuses that window instead of making a
  second one (`createWindow`).
- **Why a custom protocol:** `file://` gets no `localStorage`, and the suite is
  entirely localStorage-backed. `quartet://app/index.html` is registered as
  standard/secure, so storage, fetch and relative URLs behave like a real origin.
  The handler refuses any path that resolves outside the app root (403).
- **Renderer isolation.** `contextIsolation: true`, `nodeIntegration: false`; the
  page can only call the three preload members. External links open in the system
  browser, never inside the app.
- **Titles.** The page's `<title>` wins over `BrowserWindow`'s `title`, so the
  shell sets a sensible initial title and `js/shared.js`/each app sets
  `document.title` when a file opens (`"<file> · Quartet Docs"`).

## 2. Modes: hub vs single app

| | Hub (`npm start`, or the Office shortcut) | Single app (`--app=docs`, Docs shortcut) |
| --- | --- | --- |
| Views | All five apps + rail | Only that app; rail hidden |
| Navigation | `goTo()` swaps views in place | Opening another app opens that app's window |
| Bridge inserts | Inserted into the current document/slide | New file created, then opened in its window |
| Accent | Neutral | 3 px accent stripe, accent home heading (`--app-accent`) |

`App.singleApp` comes from `?app=<key>`. `js/bridge.js` decides with
`detached() = singleApp && window.desktop.openApp`:

- **Hub:** range/chart is inserted into the open document, or a new one is created
  in place.
- **Detached:** `files.create(...)` writes the payload, then
  `window.desktop.openApp(target, id)` → main sends `quartet:open-file` to that
  window (or creates it and sends after `did-finish-load`) → the target window's
  `onOpenFile` opens the file.

## 3. Data model

Everything lives in `localStorage` through `App.store` (prefix `quartet.`) and
`App.files` (one entry per file, plus one index).

```
quartet.files        → [ { id, kind, name, createdAt, updatedAt }, … ]
quartet.file.<id>    → { name, …payload }          (one entry per document)
```

`kind` is `doc | sheet | deck`; `KINDS` in `js/shared.js` maps each to its app,
label and colour. Payloads:

**Document** (`kind: "doc"`)
```js
{
  name: "Q4 plan",
  html: "<h2>…</h2><p>…</p>",        // body HTML only
  page: { margins: "normal", header: "", footer: "", numbers: true }
}
```
`page` is optional: documents saved before 2.2 open with normal margins and no
header/footer. It affects the on-screen padding and the PDF/print header and
footer, never the stored HTML.

**Workbook** (`kind: "sheet"`)
```js
{
  name: "Budget",
  active: 0,                       // active tab index
  rows: 40, cols: 12,              // grid size (8–400 rows, 4–60 columns)
  freeze: false,                   // keep the first row visible while scrolling
  freezeCol: false,                // keep the first column visible too
  names: { Q4_Revenue: "Sheet1!A1:B4" },   // named ranges, expanded in formulas
  tabs: [{
    name: "Sheet1",
    cells: { A1: "Revenue", B1: "=SUM(B2:B9)", C1: "=Sheet2!A1*2" },
    style: { A1: { b: 1 }, B2: { f: "money" }, C3: { bg: "#fff2a8", bd: "out" } },
    charts: [{ id: "c…", type: "stacked", range: "A1:B9", title: "Sheet1 · A1:B9" }],
    rules: [{ type: "gt", a: 100, color: "#ffd166", r1: 1, c1: 2, r2: 20, c2: 2 }],
    merges: [{ r1: 0, c1: 0, r2: 1, c2: 2 }],   // anchor is r1/c1
    widths: { 0: 160 },                          // column index → px
    heights: { 0: 44 }                           // row index → px (min 30)
  }]
}
```

**Deck** (`kind: "deck"`)
```js
{
  name: "Q4 deck",
  accent: "#c43e1c",
  theme: "crown",                  // crown | midnight | fjord | ember
  index: 0,
  transition: "none",              // none | fade | slide (present mode)
  numbers: false,                  // slide number badge on stage, present and PDF
  master: {                        // deck-wide overrides; "" means "use the theme"
    bg: "", ink: "", font: "",    // font: serif | sans | mono
    title: 100, body: 100          // type scale, 70–140 (%)
  },
  slides: [{
    title: "…", body: "• point",   // plain text for thumbnails/HTML fallback
    titleHtml: "…", bodyHtml: "…", // rich text the editor renders
    anim: "none",                   // none | fade | rise | zoom, plays in present mode
    builds: { title: "fade", body: "rise", "i…": "zoom" },  // element entrance, presenter-only
    notes: "…", img: "data:image/svg+xml;…",
    images: [{ id: "i…", src: "data:image/png;…", x: 58, y: 22, w: 34, h: 48 }],
    layout: "content"               // content | title | section | blank
  }]
}
```
`img` holds a chart as a data URL so a deck stays self-contained; `images` holds
free-placed pictures in percentages of the slide. `normalize()` in
`js/slides.js` fills missing fields — extend it when adding slide data so old
decks keep opening.

**Connectors — Discord, BYOC** (`<userData>\connectors.json`, not a file entry)
```js
{
  discord: {
    mode: "bot" | "webhook",
    token: "…",                       // bot mode only
    webhook: "https://discord.com/…", // webhook mode only
    label: "Design team",
    guildId: "…", channelId: "…", channelName: "general",
    savedAt: 1764920000000
  }
}
```
The same file has `webhook` and `mail` entries for the other two connectors:
```js
{
  webhook: { url: "https://hooks.slack.com/services/…", kind: "slack", label: "#design", savedAt: 1764920000000 },
  mail: { host: "smtp.example.com", port: 587, security: "starttls",
          user: "me@example.com", pass: "…", from: "me@example.com", savedAt: 1764920000000 }
}
```
`kind` is `slack` (JSON `{ text, source }`), `teams` (an Adaptive Card wrapped in
a `message` attachment) or `generic` (the Slack shape). Only HTTPS endpoints are
accepted and loopback addresses are refused. Mail is different: `security` is
`starttls` (587), `tls` (465) or `none` (25), and the shell opens an SMTP session
with `net`/`tls` itself — EHLO, optional STARTTLS upgrade, AUTH PLAIN (AUTH
LOGIN only when the server does not know PLAIN), MAIL/RCPT/DATA. The body is UTF-8 base64 with a UTF-8
subject encoded-word; certificates are validated. Nothing in the suite talked to
a network before 2.1, and these credentials are the only path now. The Connectors view (`js/connectors.js`) saves it through
`window.desktop.connectors`; `desktop/main.js` keeps the secret, makes the
request and returns only `{ configured, mode, label, guildId, channelId,
channelName, hasSecret, savedAt }`. It fetches `https://discord.com/api/v10` in
bot mode (verify, list servers, list text channels, post) or the saved webhook
URL, never a URL supplied by the renderer. BYOC is the whole model: the user
brings their own Discord application or webhook, no key ships with Quartet, and
nothing is proxied through anyone else. Posts strip `allowed_mentions` so a
message cannot ping a server. The file is mode 0600, is absent from backups, and
a smoke run writes `connectors-smoke.json` and deletes it. **Forget** removes the
matching entry (`discord`, `webhook` or `mail`); the chat keys
`quartet.zapchat`/`quartet.teams` from older builds are left untouched and
unread.

## 4. Save, undo and backups

- Each editor keeps an in-memory copy and calls `files.save(id, payload, name)`
  through a ~500 ms debounce; saving rewrites only that file's entry plus the
  index, never the other documents.
- `quartet.open.doc/.sheet/.deck` remembers the last opened file per app so a
  fresh window reopens it.
- `files.create` generates the id (`f` + time + random), writes the index entry
  and the payload. `files.duplicate` deep-copies. `files.remove` deletes both.
- Legacy import runs once (`migrate()`), converting `lite.doc/sheet/deck` into
  the current shapes and setting `quartet.migrated = 2`. `lite.teams` is left
  untouched: the chat app is gone and nothing reads it. Backups restore through
  the same path (`quartet.files`, each `quartet.file.*`) and never carry a
  connector credential.

**Undo.** `App.history` (`js/shared.js`) keeps four stacks: `sheets`, `slides`,
`photos` and `files`. The editors snapshot their payload on every save and push one entry
per save burst, so a debounced run of typing is a single step; `files` entries
are closures that put a created/deleted/renamed file back. Ctrl+Z / Ctrl+Y /
Ctrl+Shift+Z route by the active view and fall back to the `files` stack, and
do nothing when focus is in a text field (the browser's own undo is better
there). `open()` clears that app's stack so history never spans two files.
Limit: inserting or deleting a row rewrites single cell references in formulas;
a range like `A1:A5` keeps its endpoints shifted, which is right for inserts and
approximate for deletes.

Photos is the one app whose undo scopes are not fixed: each open tab owns
`photos` or `photos-<tab>`, and `App.apps.photos.scope()` names the active one so
`runHistory` cannot rewind a photo you are not looking at. The limit table is
looked up by the prefix before the dash.

**Photos has no file model, but it does have projects.** Fabric holds the live
canvas; images come from object URLs so undo snapshots stay small. After each
edit burst the renderer sends the tab's serialised canvas (plus its original
data URL, name and size) through `window.desktop.photos.save`, and the shell
writes `<userData>\photos\<id>.json` with a small `.meta` beside it, pruning to
ten. localStorage and `App.files` never see a pixel, so a 12 MP photo cannot
exhaust the ~5 MB quota, and the lifecycle is still "open → edit → export" with
a reopenable stop in between. See §6a.

**Version history.** `Files.save()` also calls `App.versions.maybe(id, payload)`,
which writes a snapshot through `quartet:version-save` at most once per file
every five minutes. `desktop/main.js` stores them in
`<userData>\versions\<id>\<timestamp>.json`, newest ten, and the File backstage
lists them for the open file. Restoring writes the payload back to localStorage
and reloads, so every window reopens the last file with the old content. These
are per-file snapshots, not a second full backup: the credential is never in
them, and the throttle is what keeps a typing burst from filling the folder.

**Automatic backups.** Once a day (checked 2.5 s after launch) the renderer
serialises the whole profile with `collectBackup()` and sends it through
`window.desktop.backups.save`; `desktop/main.js` writes
`<userData>/backups/quartet-<ISO stamp>.json` and deletes all but the newest
seven. They live on disk because localStorage is roughly 5 MB and already holds
the documents. File → Back up lists them with their size and restores through
the same confirmation path as a downloaded backup; the pane also shows how much
of the quota is in use.

## 5. Packaging pipeline

`npm run package` → `desktop/package-apps.js` → for each key `office|docs|sheets|slides|photos`:

1. Spawn `node desktop/package-apps.js --single <key>` (electron-builder cannot
   run twice in one process — the second call fails on internal state).
2. electron-builder packs `index.html`, `styles.css`, `js/**`, `vendor/**`,
   `desktop/main.js`, `desktop/preload.js`, `package.json` into `app.asar`, with:
   - `extraResources`: `build/apps/<key>.json` → `resources/quartet-app.json`,
     and `assets/icons/*.ico` → `resources/icons/`.
   - `win.icon`: `assets/icons/<key>.ico`, `signExecutable: false` (resources are
     edited, signing is skipped).
   - `targets: portable` x64, output `dist/<key>/`.
3. Result: `dist/<key>/Quartet <Label>.exe` (~106 MB) + `win-unpacked/`.

At launch the packaged app reads `resources/quartet-app.json` to learn its
identity, forces `userData = %APPDATA%\Quartet Office`, and takes the
single-instance lock with `{ app: <key> }`. A second launch of any build exits,
handing its identity to the running process through `additionalData`, and the
running process opens that app's window.

**Shared profile is the point:** all five builds see the same `quartet.files`
index, so a document made in Docs is listed in every app's home screen.

**Install:** `npm run shortcuts` copies each exe and its `.ico` into
`%LOCALAPPDATA%\Programs\Quartet Office` and rewrites the five Desktop shortcuts
with `TargetPath` = installed exe and `IconLocation` = installed `.ico`. The
project folder can then move or disappear without breaking the shortcuts.

## 6. Icons and accents

- `build/make-icons.py` draws each icon from shapes: Office = four coloured
  quadrants; Docs = blue tile with text lines; Sheets = green tile with a grid;
  Slides = red tile with a screen and play mark; Photos = teal tile with a white
  photo frame, sun and hills. Shapes are normalised 0–1, rendered at 768 px,
  box-filtered to
  16/24/32/48/64/128/256, PNG-compressed inside the `.ico`.
- **In the exe:** `win.icon` + resource editing, so Explorer and the taskbar see
  the right mark even without the shortcut's `IconLocation`.
- **In the window:** `iconFor()` prefers `resources/icons/<key>.ico` when packaged
  and falls back to `assets/icons/<key>.ico` in dev.
- **In the shortcut:** `IconLocation` = `<install>\<key>.ico`.
- **Accent:** `APP_ACCENTS` in `js/shared.js` sets `--app-accent`; `styles.css`
  uses it for the top stripe, home heading, card hover and meta links in
  single-app windows. Deck accent (`deck.accent`) is separate and per-deck.

## 6a. Photos editor

`js/photos.js` is a full-height editor on **Fabric.js 7.4.0**, vendored as the
unmodified UMD bundle `vendor/fabric.min.js` (MIT; `vendor/fabric.LICENSE` ships
with it). Fabric provides the object model, transforms, text editing, brushes and
image filters, so the module can stay plain JS with no bundler and no npm runtime
dependency. The UMD build exposes `window.fabric`; filters live at
`fabric.filters.*` in v7, not `fabric.Image.filters`.

**Tabs.** Every photo is a tab with its own snapshot and history scope
(`photos`, then `photos-<tab id>`). Only the active tab is live in the one
Fabric canvas: switching calls `syncActive()` (capture) and `applyTab()`
(`loadFromJSON`), so opening a second photo cannot discard the first. Closing a
tab flushes its project and clears its scope; the file stays in Recent photos.

**Document.** `resetDoc(w, h, bg)` sets `docW`/`docH` as the artboard and sizes
the Fabric canvas to `doc × zoom`. `fitZoom()` fits the stage with a 22 px
margin, capped at 200%; `setZoom(next, client)` keeps the point under the wheel
cursor, and Space-drag pans by scrolling the stage. A photo is capped at 4096 px
on its long edge when opened (`MAX_DIM`) to keep editing responsive. The canvas
uses an object URL so undo snapshots stay small; the original file's data URL is
kept separately for projects, preset thumbnails and native-resolution export.

**History.** `capture()` serialises `canvas.toJSON()` plus `docW`, `docH` and the
background; `commit(label)` compares it with `lastSnap` and pushes one
`App.history` entry (limit 40, matched by the `photos` prefix). Clearing a scope
on open/close is what keeps undo inside one photo; `App.apps.photos.scope()`
tells `runHistory` which stack to use. `canvas.loadFromJSON()` returns a Promise
in v7; `restore()` handles both shapes and re-fits the view. Crop is a DOM
overlay, not a Fabric object, so it can never leak into a snapshot or an export.

**Saved projects.** `saveProject()` sends `{version, name, w, h, bg, source,
canvas, savedAt}` through `window.desktop.photos.save`; the shell writes
`<userData>\photos\<id>.json` plus a `.meta` (name, pixels, date), prunes to the
newest ten and validates the id. Blob image sources are written as the
`@source` sentinel and restored from `source`, so the bitmap is stored once.
“Recent” reads the metas; the empty stage offers the last project from
`quartet.photo.last`. Nothing enters `App.files` or localStorage.

**Tone.** Each image carries `photoTone = { look, manual }` and `filtersFor()`
builds one ordered stack from the preset plus the sliders, so a preset never
wipes manual tuning and repeated edits cannot compound. Manual filters:
brightness, contrast, saturation, hue, temperature/tint (BlendColor), vibrance,
sharpen (Convolute) and blur. “Auto” measures a 48 px sample and sets brightness
and contrast from mean and deviation; Vignette is a gradient Rect layer. Fabric
only serialises known properties, so `PHOTO_PROPS` is patched into each class's
`toObject` — that is what lets tone, names, locks and original size survive
undo, tab switches and reopening. Compare (hold the button or `\`) empties each
image's filters and rebuilds on release; preset buttons show live thumbnails
built in a throwaway `StaticCanvas`.

**Crop and transforms.** The crop overlay has corner handles, rule-of-thirds
guides, a pixel readout and an aspect selector (Free, Original, 1:1, 4:5, 3:2,
16:9, 9:16); the ratio is enforced while dragging. `applyCrop()` shifts every
object and resizes the artboard. Rotate ⟲/⟳ turns the whole canvas (each object
rotates about the artboard centre and `docW`/`docH` swap), Flip mirrors the
selected layer, and Straighten rotates the base photo and cover-scales it so no
corner shows.

**Annotation.** Arrows are `fabric.Path` arrowheads, step badges are a
Circle+IText `Group` that counts up, and Redact drags a marquee, re-renders the
artboard at 1:1, pixelates that region with `fabric.filters.Pixelate` and adds it
as a layer — so it exports with the image. The eyedropper samples the flattened
canvas and feeds text, brush, shape or annotation colour.

**Layers.** The panel reverses `canvas.getObjects()` (top row = top layer) and
exposes visibility, selection, lock, forward/backward, delete and double-click
rename. Duplicate clones the layer; Flatten bakes the visible canvas into one
image. Fabric has no per-layer blend mode, so the panel does not pretend to
offer one.

**Navigation and keys.** V/C/A/P/T/R/E/N/B/I pick tools, `[`/`]` size the brush,
arrows nudge (Shift ×10), Ctrl+D duplicates, Ctrl+0 fits, Delete removes, `\`
compares, Space pans, Ctrl+wheel zooms under the pointer. Photos registers its
own `App.palette` commands.

**Export and hand-off.** `exportDataURL(format, quality, scale)` sets zoom 1 and
the artboard dimensions, paints white behind JPEG when the canvas is transparent,
calls `canvas.toDataURL`, then restores the view. `scale` is `1`, `2` or
`"native"` (1 ÷ the base image's `scaleX`, i.e. the file's own pixels), capped by
`MAX_EXPORT`. PNG keeps transparency. The dialog offers name, format, quality and
size and states that exported files carry no metadata. Copy puts a PNG on the
clipboard; To Docs/To Slides send the native-size PNG through
`App.Bridge.photoToDoc`/`photoToSlide` — a `<figure>` in Docs, a slide `img` in
Slides, the same shapes charts use.

## 7. Chrome: theme, ribbon tabs, commands

**Theme.** Two token blocks in `styles.css` — `:root[data-theme="light"]` and
`:root[data-theme="dark"]` — define every surface, line, text and accent colour.
The resolved theme lives on `<html data-theme>`, the stored choice on
`data-theme-pref` (`light | dark | system`, key `quartet.theme`). `applyTheme()`
resolves `system` through `prefers-color-scheme`, re-resolves when Windows
changes, and syncs every theme-switch control. Both the sync and the delegated
click handler query `button[data-theme-pref]` rather than the bare attribute,
because `<html>` carries `data-theme-pref` too — a bare selector would make
every click in the window count as a theme change. A tiny inline script in
`index.html` sets the attribute *before* the stylesheet paints, so no window
ever flashes the wrong theme. Charts keep a white plot area in both themes (the
Excel convention); their card follows the theme.

**Ribbon tabs.** Every `.ribbon` has a `.ribbon-tabs` strip (`data-rtab`) and a
`.ribbon-row` whose controls carry `data-tab="home|insert|view"`.
`ribbonTab()` hides the controls that don't belong to the active tab; controls
with no `data-tab` (back button, file name, saved state) always show. Adding a
control means choosing a tab or deliberately leaving it untagged.

**Command palette (“Tell me”).** Ctrl+K anywhere, or the rail's *Tell me*
button. `commandList()` assembles app switches, new-file actions, theme changes
and feature commands; most entries simply click an existing toolbar button, so
there is exactly one implementation of each action. Arrow keys move, Enter runs,
Esc closes.

**Search every file.** Ctrl+Shift+F (or *All files* in the rail, or the palette)
opens `#gsearch`. `searchAll()` walks `quartet.files`, pulls the text out of each
payload — document HTML, every cell in a workbook, slide titles/bullets/notes —
and returns the file plus a snippet. Choosing a hit calls
`App.Bridge.openFile`, which switches the hub view or opens the right single-app
window.

**File backstage.** The File tab of Docs, Sheets and Slides is not a panel tab:
`.file-rtab` opens `#backstage`, a full-surface view with Recent (the last eight
files of that kind, click to open), New, Import, Export, Print (Docs) and Back
up. Each entry clicks the real toolbar button by id, so nothing is implemented
twice. Esc or Close returns to the document.

**Feature notes.** Docs find & replace walks the text nodes under `#doc-body`
(so markup survives), selects matches with the Selection API, and rewrites
`nodeValue` on replace — then saves. Sheets sort reorders the selected rows by
the first column (numbers before text, blanks last) and carries each row's
formatting with its values. Freeze stores `book.freeze` in the workbook and
`table.sheet.frozen` pins row 1 under the sticky header.

**Conditional formatting.** Rules live on `tab.rules` with a rectangle, a type
(`gt`, `lt`, `between`, `contains`) and a fill colour. `paintCell` evaluates them
against the cell's number (formula results included) or text and writes inline
background/text colours, choosing readable text from the fill's luminance. The
Conditional dialog applies a rule to the current selection and can clear all
rules on the sheet.

**Slide looks.** `deck.theme` (Crown, Midnight, Fjord, Ember) sets the slide
surface, ink and muted colours through `data-theme`; each slide's `layout`
(content, title, section, blank) changes alignment and type scale through
`data-layout`. Both are stored in the deck, applied by `applyLook()` to the
stage, presenter and sorter, and honoured by the HTML export's card colours.

## 8. Verification recipes

**Syntax and the ZIP container**
```bash
node --check js/shared.js   # …and every other touched file
npm test                    # node:test → test/zip.test.js (CRC, headers, EOCD)
```

**Packaged app, headless** (hidden windows, no dialogs):
```bash
QUARTET_USER_DATA="<temp>/qo-smoke" \
  "dist/docs/win-unpacked/Quartet Docs.exe" --smoke
```
`QUARTET_USER_DATA` gives the run its own profile, so it can start beside an
open Quartet window. (`APPDATA` does not work: Electron resolves appData through
the shell.) Pass = exit 0 with `SMOKE` (`app:"loaded"`, `desktop:true`,
`store:true`, `apps:"docs,photos,sheets,slides"`), `SMOKE_BUILD … icon=docs.ico`,
`SMOKE_FEATURES` with `ruleFill:"rgb(255, 0, 0)"`, `slideTheme:"midnight"`,
`slideLayout:"title"`, `masterBg:"#112233"`, `masterInk:"#ffeecc"`,
`masterAutoInk:"#f7f4ff"`, `masterFont:"serif"`, `masterTitle:"1.2"`, `buildRows:2`, `backstage:true`,
`SMOKE_GROWTH` with `before:480`,
`after:900`, `undone:"1"`, `redone:"42"`, `backAfterUndo:1`, `structRows:11`,
`structRule:"rgb(255, 0, 0)"`, `backupOk:true`, `backupKept:7` (nine writes leave
seven files), `SMOKE_CONNECTORS` with `desktopApi:true`, `noCred:true`,
`view:true`, `saved:true`, `redacted:true`, `hasSecret:true`, `cleared:true`,
`SMOKE_V23` with `pptxImported:1`, `pptxImportedTitle:"Smoke deck"`,
`pptxImportedImages:1`, `xlsxStyles:true`, `xlsxStyledCell:true`,
`xlsxDateCell:true`, `SMOKE_MAIL` with `rejected:true`, `saved:true`,
`redacted:true`, `readBack:true`, `sent:true`, `delivered:true` (a loopback SMTP
server records the message), `cleared:true`, `SMOKE_PHOTOS` with
`fabric:true`, `opened:true`,
`objects:2`, `adjusted:true`, `png:true`, `bytes>200`, `twoX:true`,
`cropRatio:true`, `preset:true`, `arrow:true`, `badge:true`, `redacted:true`,
`objects2≥5`, `saved:true`, `projects≥1`, `reopened:true`, `reopenedSize:"64x48"`,
`reopenedObjects≥5`, and `SMOKE_HANDOFF {"name":"__smoke sheet","cell":"7",…}`.
If it prints `SMOKE_LOCKED`, another instance holds the profile and no run
started. The harness cleans up its own files.

**Single owner of the profile** — count windows and their owning processes, not
raw processes (a portable run has the stub + the app):
```powershell
Get-Process -Name 'Quartet*'                      # several = normal
# enumerate visible windows, group by GetWindowThreadProcessId → expect one owner
```

**Icons actually differ** — extract each exe's icon and compare:
```powershell
Add-Type -AssemblyName System.Drawing
[System.Drawing.Icon]::ExtractAssociatedIcon("…\Quartet Docs.exe").ToBitmap().GetPixel(2,16)
# docs 43,87,154 · sheets 33,115,70 · slides 196,62,28
# photos 15,123,138 · office 15,23,42
```

**Bundle contents**
```bash
node -e "console.log(require('@electron/asar').listPackage('dist/docs/win-unpacked/resources/app.asar'))"
```

## 9. Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| `Windows cannot find '…$f.exe'` dialog | Shell quoting in a test loop, not the app. Use explicit paths or PowerShell `Start-Process`; never `cmd /c start` with an unexpanded variable. |
| Two `Quartet X.exe` processes, one window | The portable NSIS stub + the extracted app. Both have no `--type=` flag; only one owns a window. Not a second instance. |
| Old Electron icon on desktop/taskbar | Shortcut `IconLocation` must point at the `.ico` (rerun `npm run shortcuts`); Explorer may need a restart to drop its icon cache. Rebuild with `npm run package` so the exe carries its icon. |
| App opens with no files | Wrong profile. `SMOKE_BUILD` prints the profile path; it must be `…\Roaming\Quartet Office`. Confirm `userData` was not changed. |
| Taskbar shows one app's icon for all windows | Runtime icons missing (they were inside the asar). They must stay in `extraResources`. |
| `Cannot read properties of null (reading 'from')` while packing | Two electron-builder runs in one process; use the per-app child process in `package-apps.js`. |
| `--smoke` prints nothing | Three causes: you ran the portable `.exe` (it swallows stdout — use `win-unpacked\Quartet <App>.exe`); another Quartet build is already running (the single-instance lock is app-wide, so the new process exits silently even with a different `APPDATA`); or `NODE_OPTIONS` is set in the shell (packaged Electron rejects it — run with `env -u NODE_OPTIONS`). |
| Editor says "storage is full" | `localStorage` quota hit (~5–10 MB per origin). Export/back-up and delete files; large slide images (data URLs) are the usual culprit. |
| Discord says "401 Unauthorized" | The token was rotated or copied wrong. Discord tokens are shown once; paste a fresh one in Connectors and press Test connection. A webhook URL from another channel must be replaced, not edited. |
| Connectors lists no servers | The bot is not a member of any server. Invite your own Discord application with the `bot` scope, then Refresh. The bot needs View Channel and Send Messages in the target channel. |
| Send works but nothing appears | Bot mode needs a channel selected under the right server (webhooks are bound to their own channel). A webhook deleted in Discord returns 404 — make a new one and save it. |
| A saved credential vanished | `connectors.json` is in the profile; a `QUARTET_USER_DATA` scratch profile has its own. Smoke runs use `connectors-smoke.json` and delete it, so they never touch a real credential. |
| A `.docx` or `.xlsx` will not open | The export is a stored ZIP of OOXML. Run `npm test`; if the container is fine, the XML part is malformed. Both are built in the renderer — check the browser console during export rather than the filesystem. |
| Excel import says it is not readable | The picker expands the file in the main process and only understands `.xlsx` (not `.xls` or `.csv`); a workbook larger than 50 MB is refused on purpose. |
| PDF did not appear | The shell prints through a hidden window and then opens a Save dialog; a cancelled dialog is not an error and shows no toast. On a browser-only run PDF export is unavailable. |
| A merged cell will not accept typing | Covered cells are not rendered. Click the top-left cell of the merge; editing redirects there, and Merge on a single merged cell unmerges it. |
| Borders outline the wrong edge | `bd: "out"` draws a side only when the neighbouring cell is not also outlined, so a contiguous selection gets one frame. Use All borders for a full grid. |
| Version history is empty | Snapshots need the desktop bridge, start five minutes after the first save, and are capped at ten per file. There is no snapshot for a file that was only created and never edited. |
| A named range shows `#ERROR` | Names expand to `Sheet!A1:B2` text before parsing. They cannot be a function name or a cell address, and after deleting the sheet a name pointed at, the formula falls back to the current sheet. Open **Names** in the sheet ribbon to inspect or remove one. |
| A `.pptx` will not open | `js/pptx.js` writes a stored ZIP of presentation parts. Run `npm test` for the container, then check the browser console: an image that fails to decode is skipped, but a broken part is a code error. |
| An imported `.pptx` looks different | Import is structural: text runs, pictures, background and accent only. Masters, layouts, themes, transitions, effects, charts and SmartArt are dropped, and a shape inside a group can land shifted. It is not a converter. |
| `Import PPTX` does nothing | It needs the desktop bridge (`window.desktop.pptx`); a browser-only run has no picker. A file over 80 MB, a `.ppt`, or a file with no `ppt/presentation.xml` is refused with a toast. |
| Slide animation does not replay | The effect is applied by removing and re-setting `data-anim` on the present card; if `prefers-reduced-motion` is on, animations are disabled on purpose. |
| Element builds all appear at once | Builds only play in Present, one click/→ at a time, in title → body → chart → images order. Export does not carry them. |
| The deck master overrides the theme | A master background/ink/face is a literal override; a background alone picks a readable text colour automatically. Untick its checkbox (or Reset) to follow the theme again. |
| XLSX opens with no colours or borders | The styles registry is serialised after the sheets; if a fill/border/format is missing, check `xl/styles.xml` first and confirm the cell carries `s="n"`. Font colour is not stored (only bold/italic/underline). |
| Email says sign-in failed | Use an app password where the provider requires one, choose STARTTLS on 587 or TLS on 465 (not `none`), and make sure the From address is one the server accepts. A server without STARTTLS on that port is refused rather than sending in clear text. |
| A cross-sheet formula shows `#ERROR` | The sheet name must exist (quotes around names with spaces: `='Q4 plan'!A1`). A reference to a sheet that was renamed falls back to the current sheet and reads the wrong cell — the formula is not rewritten on rename. |
| Window flashes light then turns dark | The inline bootstrap in `index.html` must run before the stylesheet and read `quartet.theme` (JSON, so the value is `"dark"`, quotes included). |
| `npm run shortcuts` keeps the old build of one app | That app is running and holds its exe open. Close it and rerun; the script updates the rest and reports which one it skipped. |
| `.ps1` throws “Missing closing '}'” with clean code | Non-ASCII punctuation (em dash, curly quotes) in a BOM-less script. Windows PowerShell 5.1 reads it as ANSI and can treat `0x94` as a quote — keep `.ps1` files ASCII. |
| A ribbon button disappears on another tab | It carries `data-tab`; remove the attribute for controls that should always be visible. |
| Dark mode leaves a white slab | Something is still using a literal colour instead of a token — check `styles.css`, and remember charts are white by design. |
| Find says "No matches" but the word is there | Matches are searched in text nodes only; text inside an image alt or an attribute isn't searchable. |
| A conditional rule colours the wrong cells | A rule only applies inside the rectangle captured when it was created; select the range first, then apply. `Clear rules` in the same dialog removes every rule on that sheet. |
| An old deck opens with the wrong look | `normalize()` in `js/slides.js` falls back to theme `crown` and layout `content` for decks saved before layouts existed. Extend it whenever a new slide field is added. |
| Ctrl+Z does nothing | Focus is in a text field (the browser handles that undo), or the stack for this app is empty because the file was just opened — history starts at the file, it does not span files. File deletions are undone from the `files` stack. |
| A change cannot be undone | It never reached `saveNow()`/`save()`; both editors only snapshot on save, so a mutation that skips the save path is invisible to undo. |
| Photos shows "could not start" | `vendor/fabric.min.js` is missing from the build or blocked. It must be in the packaged `files` list; rerun `python build/make-icons.py` only for icons. |
| Photos lost its edits after closing | Projects are saved only through the desktop bridge (`window.desktop.photos`). In a plain browser run there is no store, so export first. On the desktop, look in Photos → Recent — a tab is saved under its own id after each edit, and the newest ten are kept. |
| Photos Ctrl+Z rewinded a different photo | Each tab has its own history scope; if a scope is reused, undo can cross documents. Scopes come from `newTab()` and are cleared on open/close — check `App.apps.photos.scope()` matches the visible tab. |
| A saved photo reopened without its adjustments | Fabric ignores properties it does not know. New layer state must be added to `PHOTO_PROPS` so `toObject()` writes it; otherwise only the pixels survive. |
| The grid stops at 400 × 60 | That is `MAX_ROWS`/`MAX_COLS` in `js/sheets.js` — a guard against a spreadsheet that takes seconds to paint, not a storage limit. |
| No automatic backup appeared | They need the desktop bridge (`window.desktop.backups`), are written at most once per 20 h, and only when the profile has files. The Back up pane shows the existing ones and their size. |

## 10. Decisions on record

- **Electron over a browser tab** — needed real windows, per-app taskbar entries
  and a shared on-disk profile, while staying offline.
- **Portable builds over installers** — no admin rights, no registry, no
  Add/Remove entry; the exe is the app. Installing is copying five files.
- **Five builds, one profile** — users wanted separate apps (separate windows and
  icons) without separate document stores.
- **Fabric.js for Photos, vendored** — Fabric is MIT-licensed, ships a standalone
  UMD build, and supplies the canvas object model, filters, text and brushes that
  would otherwise be months of work. It is the one third-party runtime library in
  the project: copied unmodified into `vendor/`, licence included, loaded by a
  `<script>` tag, and used only by `js/photos.js`. No bundler or npm runtime dep.
- **Photos is not a file app, but it does reopen work** — a photo does not fit
  localStorage's ~5 MB quota, so pixels are saved as JSON files in the profile's
  `photos\` folder through IPC (newest ten), never in `quartet.files`. That gives
  tabs, crash recovery and “reopen yesterday's photo” without a second store or
  competing with the documents for quota.
- **Portable over per-user install dir as source of truth** — the exe is
  self-contained; `%LOCALAPPDATA%\Programs\Quartet Office` is only where the
  shortcuts point so the project folder isn't a dependency.
- **localStorage over files on disk** — simplest correct store for a renderer-only
  app; a future change to real files would go through `App.files` and a migration
  in `js/shared.js`.
- **Exports are built locally, with no library** — `.docx`/`.xlsx` are a stored
  ZIP of OOXML assembled in `js/zip.js`, and PDF comes from Chromium's own
  `printToPDF` in a hidden window. That keeps the no-runtime-dependency rule and
  means an export is a file the user opens in Word/Excel, not a screenshot.
- **Version history is on disk, per file, throttled** — a second document store
  would fight the localStorage quota; ten snapshots per file beside the backups
  give a recovery path for a bad edit without copying the whole profile.
- **Slides store both text and HTML** — thumbnails, HTML export and the bridge
  need plain text; the editor needs rich runs. `title`/`body` stay the plain
  fallback, `titleHtml`/`bodyHtml` are what the stage renders, and `normalize()`
  fills the missing pair.
- **PPTX is written locally, like DOCX/XLSX** — `js/pptx.js` builds the
  presentation, master, blank layout, theme and slide parts itself and stores
  them with `App.Zip`. The editor's percentage geometry becomes EMU. Import
  reads the same parts back structurally (text runs, pictures, geometry,
  background, accent) rather than modelling PowerPoint's full drawing tree; a
  slide-number placeholder or Quartet's own number box is detected and kept out
  of the body. That scope is deliberate and stated in the UI copy.
- **A deck master is overrides, not a template language** — four values cover
  what the editor actually renders, they fall back to the theme when empty, and
  the same values feed the stage, Present and both print writers. A background
  without an ink override resolves to a readable ink by WCAG contrast and blends
  the muted tone from it, so picking one colour cannot make the deck unreadable.
  A real master with placeholders would require a different slide model.
- **Element builds are not written to PPTX** — generating a valid `p:timing`
  tree for arbitrary build orders is a large amount of untested XML; presenter
  builds stay in the app, exactly like transitions.
- **Email uses SMTP directly** — a small `net`/`tls` client avoids a mail npm
  dependency and keeps the BYOC model (the user's own server, no relay). STARTTLS
  is required rather than silently falling back to plaintext.
- **XLSX styles are deduped in one registry** — fonts, fills, borders and number
  formats are shared across sheets and referenced by `cellXfs`, which is what
  Excel expects and keeps the file small. The styles part is written after the
  sheets because writing cells is what populates the registry.
- **Named ranges are plain text substitution** — `book.names` holds
  `Sheet!A1:B2` strings and `valueIn()` expands them before range/criteria
  parsing. That keeps the formula engine unchanged and makes names usable
  anywhere a range is, at the cost of not supporting names in text comparisons.
- **Connectors are BYOC, not a bundled key** — the user brings a Discord bot
  token or webhook. Quartet ships no credential and proxies nothing, so the
  suite stays redistributable and each user's identity and quota are their own.
- **The credential lives in the main process** — `connectors.json` is read and
  written by `desktop/main.js`; the renderer gets named verbs and a redacted
  summary. A token therefore cannot leak into a document, backup, log or build.
- **Icons drawn in Python, not image files** — reproducible, diff-able, no binary
  assets to lose.
- **Snapshot undo over command objects** — the editors are small and their whole
  state is already JSON on every save, so a snapshot stack is fewer moving parts
  than per-operation inverse functions, and it cannot drift from what is stored.
- **Backups on disk, not in localStorage** — the store is the documents; a second
  copy would compete for the same ~5 MB quota and fail exactly when it matters.
- **A capped grid instead of an infinite one** — 400 × 60 keeps repaint instant
  (every cell is a real DOM node) while covering real tables; raise the caps only
  with a virtualised grid.

<!-- lore:start -->
_Lore maintains this section. Anything outside the lore markers is left alone._

## Decisions and notes

- Nothing recorded yet. Add one with `lore remember "<decision>"`, or let an agent call `lore_remember`.

## Sessions

_1 chat(s) ran in Freebuff Cloud and have no local transcript, so they cannot be captured here. Use a local/BYOK model for chats Lore should keep._

- No captured sessions yet. Lore reads Claude Code, Codex, Freebuff CLI and local Freebuff Desktop transcripts for this folder.
_0 sessions · 0 notes_
<!-- lore:end -->
