# Quartet Office — wiki

How the suite works and why. Paths are in `index.md`; rules and commands in
`AGENTS.md`.

Last verified: 2026-12-12 · scrolling regressions checked · v3.1.0 · one window with Docs/Sheets/Slides/Photos
tabs, a navigation-guarded, sandboxed shell with
a CSP and sender-checked IPC, undo/redo, a 10,000 × 256 sheet grid with 90-row
windowing, merges, number formats, named ranges, live XLSX charts and styled
XLSX/ODS/XLS import/export, DOCX/ODT/DOC/FODT/RTF/EPUB import and export,
Docs safe links/image budget/table tools/find options,
PPTX import with themes/layouts/group transforms, a per-layout deck master,
editable slide tables and positioned text boxes, a presenter window,
PPTX/ODP/FODP export, PDF import with exact text geometry, forms/notes and
Standard-handler decryption, per-element builds and PPTX timing, VBA projects
copied but never run, per-file version history, search across every file, the
Fabric.js Photos editor with tabs, saved projects and annotation, and BYOC
connectors (Discord, Slack/Teams/generic webhooks and SMTP email) in place.
The NSIS installer is verified end to end on a clean Windows runner.

## 1. Runtime architecture

```
Electron main process (desktop/main.js)  ── owns the profile and the one window
   │  quartet:// protocol  → serves index.html, styles.css, js/* from the app root
   │  IPC: quartet:open-app  (renderer → main)   switch to a program tab
   │  IPC: quartet:go-app    (main → renderer)   "show this tab (and file id)"
   │  IPC: quartet:open-file (main → renderer)   "open this file id"
   │  IPC: quartet:connector-*  credential; quartet:discord-*  outbound request
   │       quartet:webhook-*    Slack/generic endpoint; quartet:pdf-save
   │       quartet:xlsx-pick    expand a chosen workbook; quartet:version-*
   ▼
BrowserWindow (one app window: Docs, Sheets, Slides, Photos, Connectors tabs)
   │  preload.js → window.desktop = { isDesktop, platform, openApp, onOpenApp,
   │                                 onOpenFile, backups, photos, connectors,
   │                                 hooks, pdf, xlsx, versions }   (no Node)
   ▼
Renderer: index.html + styles.css + js/*.js  (window.App namespace)
   └─ localStorage under %APPDATA%\Quartet Office
```

- **One process, one app window.** `windows` still holds the app window and the
  presenter window. `createWindow()` returns the existing app window, and
  `showApp()` sends `quartet:go-app` to it instead of creating a second one.
- **Why a custom protocol:** `file://` gets no `localStorage`, and the suite is
  entirely localStorage-backed. `quartet://app/index.html` is registered as
  standard/secure, so storage, fetch and relative URLs behave like a real origin.
  `desktop/asset-path.js` (`serveAsset`) answers every request: it refuses a
  raw or decoded `..` segment and anything that resolves outside the root with
  403, then reads the file with its MIME type. It is the same function `npm
  test` and `--smoke` exercise, so the guard cannot drift from the handler.
- **Renderer isolation.** `contextIsolation: true`, `nodeIntegration: false`,
  `sandbox: true`; the page can only call the preload members. External links
  open in the system browser, never inside the app: `will-navigate` and
  `will-redirect` cancel every main-frame target that is not `quartet://app/`,
  and permission requests are denied except the clipboard write Photos uses.
  Handlers that touch files or credentials go through `onCall`, which refuses a
  sender frame that is not the app's own top frame.
- **CSP.** `index.html` carries `default-src 'none'; script-src 'self'
  'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:;
  font-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none';
  form-action 'none'`. There is no inline script and no `fetch()` in the
  renderer: the theme bootstrap lives in `js/theme-boot.js`, and Photos converts
  its export data URL to a Blob with `atob`. `'unsafe-eval'` is there for the
  Sheets formula engine, which compiles a character-validated expression with
  `Function` — the CSP alternative is a full formula parser. The PDF print
  window is a separate local file, so the app CSP does not constrain it.
  `js/theme-boot.js` installs a `securitypolicyviolation` collector into
  `window.__cspViolations`; `--smoke` asserts it is empty before injecting one
  deliberate inline script to prove the policy is actually enforced.
- **Keyboard baseline.** Glyph-only buttons get an `aria-label` copied from
  their `title` by `labelIconButtons()`; theme buttons carry `aria-pressed`.
  `modal()` keeps Tab inside the dialog, closes on Escape and returns focus to
  the element that opened it. File cards are `role="button"` with `tabindex="0"`
  and open on Enter or Space. `--smoke` checks all of those, including a modal's
  focus trap in both directions.
- **Title.** The page's `<title>` wins over `BrowserWindow`'s `title`, so
  `js/shared.js` names the one window "Quartet Office" and opening a file does
  not rename it.

## 2. One window, five tabs

The rail is a tab strip, not an app launcher: Docs, Sheets, Slides, Photos and
Connectors are views in the same window. `goTo()` swaps the active view and
persists `quartet.lastApp`; it never opens a window. Startup reopens that tab
unless `quartet.startApp` is `"docs"`, which pins the landing to Docs; the
palette's Startup commands set the choice. Tabs carry `role="tab"` and
`aria-selected` with a roving tabindex, so Arrow keys move between them and
Ctrl+Tab cycles; Ctrl+1..5 jump straight to one. The rail itself scrolls when
the window is short, so *Tell me*, *All files*, *Back up*, *Restore*,
*Report an issue* and the theme switch stay reachable; labels wrap inside the
rail instead of spilling past its edge.

The shell keeps exactly one app window. Menu commands, a second launch and
`window.desktop.openApp()` from the bridge all call `showApp()`, which sends
`quartet:go-app` to that window; the renderer switches tab and, when a file id is
attached, opens it. An associated `.docx`/`.xlsx`/`.pptx` from Explorer arrives
the same way: the shell picks the tab from the extension, then imports the file.

**Hand-off is in place.** `js/bridge.js` `detached()` is always false, so a sheet
range or chart is inserted into the current document/slide, or a new file is
made in the current tab instead of a second window.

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
header/footer. It affects the on-screen padding, the PDF/print header and footer,
and the `.docx` page size, margins, header and footer, never the stored HTML.

**Workbook** (`kind: "sheet"`)
```js
{
  name: "Budget",
  active: 0,                       // active tab index
  rows: 40, cols: 12,              // grid size (8–10,000 rows, 4–256 columns)
  freeze: false,                   // keep the first row visible while scrolling
  freezeCol: false,                // keep the first column visible too
  names: { Q4_Revenue: "Sheet1!A1:B4" },   // named ranges, expanded in formulas
  tabs: [{
    name: "Sheet1",
    cells: { A1: "Revenue", B1: "=SUM(B2:B9)", C1: "=Sheet2!A1*2" },
    style: { A1: { b: 1 }, B2: { f: "money" }, C3: { bg: "#fff2a8", bd: "out" } },
    charts: [{ id: "c…", type: "stacked", range: "A1:B9", title: "Sheet1 · A1:B9" }],
    rules: [{ type: "gt", a: 100, color: "#ffd166", r1: 1, c1: 2, r2: 20, c2: 2 }],
    validations: [{ type: "list", list: ["Draft", "Final"], r1: 0, c1: 3, r2: 20, c2: 3, message: "" }],
    // validations: list {list}, number/date {min,max}, text {max}; first match wins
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
    texts: [{ id: "x…", x: 8, y: 12, w: 40, h: 4, html: "Page line",
      text: "Page line", size: 2.1, color: "#112233", align: "left",
      bold: false, italic: false, font: "Arial", kind: "text" }],
    layout: "content"               // content | title | section | blank
  }]
}
```
`img` holds a chart as a data URL so a deck stays self-contained; `images` holds
free-placed pictures in percentages of the slide; `texts` holds positioned text
boxes for a PDF page (`kind` is `text`, `form`, `note` or `link`, and `size` is
percent of slide height). `normalize()` in `js/slides.js` fills missing fields —
extend it when adding slide data so old decks keep opening. A document, sheet or
deck may also carry `vba: { name, data, size }` (base64 `vbaProject.bin`); it is
opaque, capped at 2 MB, saved with the file and copied to OOXML export, never run.

**Connectors — Discord, BYOC** (`<userData>\connectors.json`, not a file entry)

On disk the file is an OS-encrypted envelope; the decrypted payload has this shape:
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
message cannot ping a server. The file is written with mode 0600, is absent from backups, and is encrypted with
Electron `safeStorage` (DPAPI on Windows) as
`{app:"quartet-connectors",version:2,payload:<base64>}`. A plaintext file from an
older build is migrated on first read through a temp file and atomic rename; a
decrypt or write failure leaves it untouched and the connector reads as
unconfigured. A smoke run writes `connectors-smoke.json` and deletes it.
**Forget** removes the matching entry (`discord`, `webhook` or `mail`); the chat keys
`quartet.zapchat`/`quartet.teams` from older builds are left untouched and
unread.

## 4. Save, undo and backups

- Each editor keeps an in-memory copy and calls `files.save(id, payload, name)`
  through a ~500 ms debounce; saving rewrites only that file's entry plus the
  index, never the other documents.
- **A save can fail, and says so.** `store.set()` returns `false` when
  localStorage refuses the write (quota), and `Files.save()` only counts a save
  when both the payload and the index write landed. The editors pass that
  boolean to `flash(savedEl, ok)`; on failure the indicator stays on "Not saved
  — storage full" (no "Saved" flash), its tooltip names Export and Back up, and
  clicking it retries. The warning toast is once-only until a later write
  succeeds, which is what re-arms it.
- `quartet.open.doc/.sheet/.deck` remembers the last opened file per app so a
  fresh window reopens it.
- `quartet.lastApp` is the program tab to resume; `quartet.startApp` is `"last"`
  (the default) or `"docs"`. The palette's Startup commands set it, and a fresh
  profile still lands on Docs because `lastApp` is empty.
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

**The quota is visible.** File → Storage in the backstage reads the same
`storageBytes()` total the save-failure path uses (every `quartet.*` key), lists
the five largest files, and shows a red meter with a warning at 80%. It polls
while the pane is open, so deleting a file in another window updates the number
without a reload. Its Export and Back up buttons sit in the same pane.

**Automatic backups.** Once a day (checked 2.5 s after launch) the renderer
serialises the whole profile with `collectBackup()` and sends it through
`window.desktop.backups.save`; `desktop/main.js` writes
`<userData>/backups/quartet-<ISO stamp>.json` and deletes all but the newest
seven. They live on disk because localStorage is roughly 5 MB and already holds
the documents. File → Back up lists them with their size and restores through
the same confirmation path as a downloaded backup; the pane also shows how much
of the quota is in use.

## 5. Packaging pipeline

Two targets share one app bundle and one manifest
(`desktop/package-config.js`). `npm run package` → `desktop/package-apps.js`
builds the portable; `npm run installer` → `desktop/package-installers.js`
builds the per-user NSIS setup into `dist/installers/office/`. The installer is
assisted (`oneClick: false`, `perMachine: false`), so it needs no elevation and
lets the user pick a folder. It creates a "Quartet Office" Start Menu entry and
an uninstaller, deliberately keeps `%APPDATA%\Quartet Office` on uninstall, and
registers all three native formats (`.docx`, `.xlsx`, `.pptx`) as Open With
choices on the one exe. It never writes a file type's default handler, so the
user's current app stays the default until they choose Quartet;
`build/assoc-office.nsh` removes the Open With entries on uninstall and clears a
legacy default or `UserChoice` entry only when it points at Quartet's own
ProgID. Windows can protect `UserChoice`, so that part is best-effort. A
document opened this way arrives on the command line, `showApp()` switches to
the matching tab, and the app imports it (`quartet:open-associated`). Release
3.1.0 is source-only: `build.cmd` runs `build.ps1`, which bootstraps a private
Node 22 runtime only when Node 20+ is absent, installs from the lockfile, tests,
and builds both targets. The outputs are unsigned but, because they are compiled
on the user's machine, normally have no Mark-of-the-Web and avoid SmartScreen's
downloaded-file warning. Antivirus and Smart App Control can still warn; never
promise a warning-free run. The published v3.0.0 source ZIP was built this way
on a clean profile with no `node` or `npm` on `PATH`: the private Node 22.23.5
runtime matched its pinned SHA-256, all 101 tests passed and the packaged
`--smoke` run exited 0.

**Linux** is a source build of the same bundle: `npm run package:linux`
(`desktop/package-linux.js`) writes one x64 AppImage to `dist/linux/` with the
512 px PNG icon and no installer, Start Menu entry or file associations.
`build.sh` runs `npm ci`, `npm test` and that target with the system Node 20+.
`.github/workflows/linux.yml` builds it on `ubuntu-latest` and uploads the
AppImage; the Windows `checks` job still owns the end-to-end `--smoke` run, so
the Linux job is a packaging check. `safeStorage` needs a system keyring on
Linux; when none is present a credential save fails cleanly instead of writing
plain text.

**Upgrading from 2.4.1:** the setup replaces the old Office shortcut and deletes
the four retired program shortcuts, so one visible entry remains. When it finds
any of the five 2.4.1 apps, it offers (checked by default) to run their
uninstallers in place before installing; a silent `/S` upgrade does that without
the page. Each old uninstaller runs with `/KEEP_APP_DATA`, and the old **Quartet
Office** launcher is matched only when its `DisplayVersion` starts with `2.`, so
v3 never uninstalls itself. If the cleanup box is cleared, uninstall the old apps
**before** v3: each old uninstaller still owns the shared ProgIDs and would
remove v3's Open With entries.

A clean Windows runner verifies the target end to end.
`.github/workflows/installers.yml` builds the setup, then runs
`desktop/verify-upgrade.ps1`, which creates five 2.4.1 uninstall keys behind stub
uninstallers plus a 3.0 decoy, then runs the real setup through the interactive
cleanup page and again with `/S`. The stubs record their arguments, remove their
keys, and delete a fixture profile unless `/KEEP_APP_DATA` arrives; the decoy
must never run. Each installed path must leave exactly one Start Menu shortcut
and one desktop shortcut, both pointing at the installed exe, before uninstall
removes them. Then `desktop/verify-installers.ps1`: it is installed silently,
launched from its real Start Menu shortcut, uninstalled silently, and a sentinel in
`%APPDATA%\Quartet Office` must survive. The same pass checks the three Open With
entries and that every association command points at the installed exe. On a
green `main` run the workflow marks the BoardHydra installer card complete. The
verifier refuses to run without `CI=true`, so it cannot rewrite a developer's
real shortcuts or profile, and it refuses to start unless the profile, Start
Menu group, desktop shortcut and the three ProgIDs/Open With values are absent.
It also proves the launched window belongs to the installed exe the shortcut
targets, and that uninstall removes both shortcuts and leaves the Start Menu
group empty. The app is a set of same-named Electron processes, so the verifier
waits for **any** of them to own a titled window, then closes that window and
waits for all of them to exit; watching only the first made Office fail in one
run while its titled window was already open under another pid. The final mark
step needs the `BOARDHYDRA_API_KEY` repository secret; without it a green run
fails at that step.

Both builders pass `publish: "never"`. CI has no `GH_TOKEN`, and electron-builder
otherwise treats the CI environment as an implicit publish request and fails
after creating the artifacts.

`npm run package` → `desktop/package-apps.js` → one build:

1. electron-builder packs `index.html`, `styles.css`, `js/**`, `vendor/**`, the
   desktop shell files and `package.json` into `app.asar`, with:
   - `extraResources`: `assets/icons/*.ico` → `resources/icons/`.
   - `win.icon`: `assets/icons/office.ico`, `signExecutable: false` (resources
     are edited, signing is skipped).
   - `targets: portable` x64, output `dist/office/`.
2. Result: `dist/office/Quartet Office.exe` (~106 MB) + `win-unpacked/`.

At launch the app forces `userData = %APPDATA%\Quartet Office` and takes the
single-instance lock. A second launch exits and hands its arguments to the
running process, which switches to the requested tab or opens the file.

**One profile is the point:** every tab sees the same `quartet.files` index, so a
document made in Docs is listed in Sheets and Slides too.

**Install:** `npm run shortcuts` copies the exe and `office.ico` into
`%LOCALAPPDATA%\Programs\Quartet Office` and rewrites the `Quartet Office`
Desktop shortcut with `TargetPath` = installed exe and `IconLocation` = installed
`.ico`. It removes the retired per-app shortcuts and copies. The project folder
can then move or disappear without breaking the shortcut.

## 6. Icons and accents

- `build/make-icons.py` draws each icon from shapes: Office = four coloured
  quadrants; Docs = blue tile with text lines; Sheets = green tile with a grid;
  Slides = red tile with a screen and play mark; Photos = teal tile with a white
  photo frame, sun and hills. Shapes are normalised 0–1, rendered at 768 px,
  box-filtered to
  16/24/32/48/64/128/256, PNG-compressed inside the `.ico`.
- **The PNG is 512 px.** `<key>.png` is a separate 512 px render, because an
  `.ico` entry cannot hold more than 256 px reliably and the Linux AppImage tools
  want at least 512. `linux.icon` points at `assets/icons/office.png`.
- **In the exe:** `win.icon` + resource editing, so Explorer and the taskbar see
  the right mark even without the shortcut's `IconLocation`.
- **In the window:** `iconFor()` prefers the packaged icon under
  `resources/icons/` and falls back to `assets/icons/` in dev. The file name
  follows `process.platform`: `office.ico` on Windows, `office.png` elsewhere.
- **In the shortcut:** `IconLocation` = `<install>\office.ico`.
- **Accent:** each rail tab's dot uses its own fill token
  (`--docs-fill`/`--sheets-fill`/…). Deck accent (`deck.accent`) is separate and
  per-deck.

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
canvas, preCrop, preResize, savedAt}` through `window.desktop.photos.save`; the
shell writes `<userData>\photos\<id>.json` plus a `.meta` (name, pixels, date,
pinned) and validates the id. Blob image sources are written as the `@source`
sentinel and restored from `source`, so the bitmap is stored once. Ten unpinned
projects are kept automatically; an eleventh save returns `needsPrune` instead of
deleting anything and the renderer asks before calling `photo-prune`. A pinned
project is never in that candidate list. Recent can pin, open, delete or export
a project as JSON; Import restores a project JSON with its layers.
“Recent” reads the metas; the empty stage offers the last project from
`quartet.photo.last`. Nothing enters `App.files` or localStorage.

**Tone.** Each image carries `photoTone = { look, manual, curves, levels }` and `filtersFor()`
builds one ordered stack from the preset plus the sliders, so a preset never
wipes manual tuning and repeated edits cannot compound. Manual filters:
brightness, contrast, saturation, hue, temperature/tint (BlendColor), vibrance,
sharpen (Convolute) and blur. Curves and levels use `QuartetCurves`, a custom
Fabric filter with a 256-entry LUT per channel; an S-curve can target RGB, red,
green or blue, and levels set black point, white point and gamma before the LUT.
The photo editor uses Fabric's 2D filter backend because the WebGL path cannot
compile an unknown filter. “Auto” measures a 48 px sample and sets brightness
and contrast from mean and deviation; Vignette is a gradient Rect layer. Fabric
only serialises known properties, so `PHOTO_PROPS` is patched into each class's
`toObject` — that is what lets tone, names, locks and original size survive
undo, tab switches and reopening. Compare (hold the button or `\`) empties each
image's filters and rebuilds on release; preset buttons show live thumbnails
built in a throwaway `StaticCanvas`.

**Crop and transforms.** The crop overlay has corner handles, rule-of-thirds
guides, a pixel readout and an aspect selector (Free, Original, 1:1, 4:5, 3:2,
16:9, 9:16); the ratio is enforced while dragging. `applyCrop()` shifts every
object and resizes the artboard; the tab keeps `preCrop` (and `preResize` for a
canvas resize), so **Re-adjust crop** / **Re-adjust size** can restore the
earlier state even after saving and reopening. Rotate ⟲/⟳ turns the whole canvas (each object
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
rename. Group/Ungroup use a real `fabric.Group`; Blend writes
`globalCompositeOperation` (multiply, screen, overlay, darken, lighten); Mask
sets a circular `clipPath` on the selected layer without flattening. Group and
Blend survive save/reopen as ordinary Fabric properties; Mask is stored as
plain `photoMask` data (radius/left/top) and its `clipPath` is rebuilt after
load, because Fabric's group reviver cannot reconstruct a clipPath. Legacy
snapshots that still carry `clipPath` are normalised the same way. Duplicate clones
the layer; Flatten asks before baking the visible canvas into one image and
discarding the layer stack.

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

**Batch export.** Batch opens one modal with every open tab and saved project;
choose any number, one format and one size. `runBatch()` opens a saved project,
exports it, closes that temporary tab, and repeats, showing progress and a final
per-file success/failure summary. A file is downloaded only after its data URL
was produced, so a failure cannot leave a partial image behind.

**Destructive operations (the audit).** Crop (`applyCrop`), canvas resize
(`resizeCanvas`), rotate canvas (`rotateDoc`) and straighten (`straighten`)
change geometry and are undoable from the per-tab history; crop and resize also
keep a pre-edit snapshot in the project. Flatten (`flatten`) and Redact
(`redactRegion`) bake pixels and discard layer/editability information: Flatten
warns with the layer count first, Redact adds a pixelated patch layer (the
original pixels remain underneath until you flatten). Revert to original
(`revertPhoto`) replaces the whole edit stack. Export and To Docs/Slides always
flatten a copy and never change the open project. Undo is in memory, not in the
project file, so a reopened project starts a fresh history.

**24 MP performance.** A 24 MP source is capped to a 4096 px proxy
(`MAX_DIM`), so the editing canvas stays near 11 MP; `native` export renders at
the original dimensions (a 6000 × 4000 source exports as 6000 × 4000). Measured
on this machine with `QUARTET_PHOTO_PERF=1` + `--smoke`: open 10.1 ms, programmatic
brush stroke 49.1 ms, native JPEG export 281.2 ms (219,831 bytes), proxy
4096 × 2731, exported image 6000 × 4000. These are smoke measurements, not a
guarantee for every GPU.

## 7. Chrome: theme, ribbon tabs, commands

**Theme.** Two token blocks in `styles.css` — `:root[data-theme="light"]` and
`:root[data-theme="dark"]` — define every surface, line, text and accent colour.
The resolved theme lives on `<html data-theme>`, the stored choice on
`data-theme-pref` (`light | dark | system`, key `quartet.theme`). `applyTheme()`
resolves `system` through `prefers-color-scheme`, re-resolves when the system
colour scheme changes, and syncs every theme-switch control. Both the sync and the delegated
click handler query `button[data-theme-pref]` rather than the bare attribute,
because `<html>` carries `data-theme-pref` too — a bare selector would make
every click in the window count as a theme change. `js/theme-boot.js`, loaded
before the stylesheet, sets the attribute *before* first paint, so no window
ever flashes the wrong theme; it is a file rather than an inline script so the
CSP can forbid inline code. Charts keep a white plot area in both themes (the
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
`App.Bridge.openFile`, which switches to the right tab and opens the file there.

**File backstage.** The File tab of Docs, Sheets and Slides is not a panel tab:
`.file-rtab` opens `#backstage`, a full-surface view with Recent (the last eight
files of that kind, click to open), New, Import, Export, Print (Docs) and Back
up. Each entry clicks the real toolbar button by id, so nothing is implemented
twice. Esc or Close returns to the document.

**Feature notes.** Docs find & replace walks the text nodes under `#doc-body`
(so markup survives), selects matches with the Selection API, and rewrites
`nodeValue` on replace — then saves. Match case and whole word change the scan;
scope **All documents** reads each `kind:"doc"` payload, lists file + snippet in
`#find-results`, and clicking a result opens that file and selects the first hit.
Sheets sort reorders the selected rows by the first column (numbers before text,
blanks last) and carries each row's formatting with its values. Freeze stores
`book.freeze` in the workbook and `table.sheet.frozen` pins row 1 under the sticky
header.

**Docs links, pictures and tables.** A click inside `#doc-body` is intercepted:
`#anchor` scrolls, `quartet://app/` stays in the app, and http(s)/mailto go
through `quartet:open-external` (sender checked; the renderer never gets a path).
Pasted/imported HTML is sanitised, so a `javascript:` href is removed. Pictures
are fitted on insert: long edge ≤ 1600 px, stored JPEG ≤ 650 KB at falling
quality, document budget 3 MB; transparent sources stay PNG. Pictures from Word
import go through the same fit. The table toolbar appears when the selection is
inside a table and offers row/column add/delete, merge/split, header toggle and
width; it keeps its own 20-step HTML snapshot undo so a table edit does not rely
on the browser's contenteditable undo.

**One picker opens the other formats.** The *Open file* buttons on the Docs,
Sheets and Slides home screens call `App.importers.open(app)`; the Slides home
also shows *Import PPTX*, *PDF pages* and *Images*, and those three actions are
bound to both the home and Insert-tab buttons. The chosen file comes through
`quartet:format-pick`, which reads it in the main process and returns bytes, or
a ZIP's named entries; the registry in
`js/importers.js` finds a reader by extension (a module in `js/formats/` adds
its own). The shell caps a pick at 120 MB, an expanded archive at 256 MB and
5000 parts. Only the XML parts and supported pictures a reader asks for cross
the bridge. The Word, Excel and PowerPoint adapters use the existing DOCX,
XLSX and PPTX readers, so macro and template containers open the same way.
`test/fixtures/` holds real samples and `test/layout.test.js` checks the parts
a user would notice. Docs also reads RTF, Markdown and EPUB through the same
picker. RTF keeps paragraphs, emphasis, lists and simple tables; a font table,
picture or field is dropped. EPUB follows the spine and turns manifest pictures
into data URLs under the Docs image budget; DRM is refused. Markdown is read and
written both ways. The old "Word-compatible page (.doc)" export was HTML with a
wrong extension and is gone: Word export is `.docx`, and Markdown is the plain
text interchange.

**OpenDocument is read, not converted.** `js/formats/odf.js` parses
`content.xml` and `styles.xml` into the same shapes the DOCX, XLSX and PPTX
readers use. Docs keeps headings, runs, lists, tables, links and pictures;
Sheets keeps values, repeated rows and columns, merges, widths, cell styles
and formulas (`of:=SUM([.B2:.B3])` becomes `=SUM(B2:B3)`); Slides keeps page
order, title and body text, notes, picture geometry and simple tables. The
shell already expanded the package, so a reader never touches a path.
Unsupported objects are counted and named in the toast, never guessed.

**Legacy spreadsheets are read, not converted.** `.xls` is a BIFF8 stream in a
Compound File (`js/formats/cfb.js`); `js/formats/xls.js` keeps sheet names,
values, cached formula results, merges, basic fonts and date formats. `.xlsb`
is a ZIP of binary parts and `js/formats/xlsb.js` keeps sheet names, shared
strings and the common cell records. `.dbf`, `.wk1` and `.slk` have their own
small readers. All five share `js/formats/legacy-sheets.js`, which cuts a
workbook to the 10,000 × 256 grid and creates it through `App.files.create`. The
import summary always names what was left behind (charts, pictures, colours,
.xlsb styles and dates); nothing is invented to look complete.

**The 97-2003 formats keep formatting and pictures, with named limits.**
`.doc`/`.dot` is a compound file: `js/formats/doc.js` reads the FIB, the piece
table (CLX), its CHPX/PAPX runs, tables and inline OfficeArt pictures. Bold,
italic, underline, strike, size, colour, highlight, alignment and indents become
real HTML; field results stay and field instructions are dropped. Headers,
footnotes, WMF/EMF and text boxes are counted, not guessed. `.ppt`/`.pps` reads
the `PowerPoint Document` record tree, slide order, title/body atoms, picture
shapes with geometry, the slide colour scheme and simple `AnimationInfoAtom`
values as builds. Masters, themes, SmartArt, complex shapes and effects are
counted as dropped. `test/fixtures/fidelity.doc` and `fidelity.ppt` are real
compound files built by `test/fixtures/build-legacy-fidelity.js`.

**DOCX is written and read locally.** `docxParts()` assembles the OOXML parts and
`docxBlob()` returns the bytes; the writer emits A4 page setup and margins, a
header/footer part, real numbering for lists, table borders/fills/header row/
`gridSpan`, and image extents. `quartet:docx-pick` expands a chosen `.docx` in the
main process and sends only XML parts plus supported media; `js/docx.js` maps the
body to editable HTML (headings, runs, lists, tables, pictures, safe links) and
counts unsupported objects. It is structural, not a Word clone — masters, themes,
floating shapes and fields are dropped, and the UI says so.

**Every offered export is a real file.** `js/formats/writers.js` builds ODT,
FODT, ODS, FODS, ODP, FODP, RTF, EPUB, Word 97 `.doc` and BIFF8 `.xls` from the
same shapes the editors use. ODF needs its `mimetype` entry first and stored,
plus `xmlns:of` for formulas; the DOC/XLS writers build a small compound file.
Tests read every output back with the existing reader, and the writers were also
checked with LibreOffice headless. The `.doc` writer carries paragraphs, list
markers and table cells only: Word 97 run/table/picture structures are not
written, and the export toast says so. Use `.docx` or `.odt` for rich content.
`.ppt` is deliberately absent: there is no
reliable PowerPoint 97 binary writer, and a renamed `.pptx` would be the "HTML
with a .doc extension" mistake again. Use `.pptx` or `.odp`. ODF, RTF and EPUB
cannot carry VBA.

**Extra importers say exactly what they do.** Flat ODF reuses the ODF reader on
one XML document. `.odg` maps drawing pages to slides and skips vectors. A
legacy iWork package is read from its `index.xml`; a modern IWA package has no
public schema here, so Quartet uses its embedded `preview.pdf` through the PDF
reader — real pages and editable text, not a native parse. `.wpd` extracts
paragraphs and skips formatting. None of them claims to be lossless.

**PDF pages stay where they were.** Each decoded text line becomes a
`slide.texts` box at its page percentage, with size (percent of page height),
colour, alignment and font. Title/body remain as a fallback for older decks but
are hidden when boxes exist. Annotations (text, free text, note, link, widget)
become boxes or notes; `/Contents` and field values import. Clipping paths apply
to painted vectors. The Standard security handler in `js/formats/pdfcrypt.js`
opens RC4/AES files with an empty or entered password; non-Standard handlers are
refused. Rotated glyphs, live form behaviour and some annotation appearance are
approximate, and the 20-page/320-box caps remain. This is not a PDF editor: the
source file is never modified.

**VBA is copied, never run.** `js/formats/vba.js` reads
`word|xl|ppt/vbaProject.bin` as opaque bytes, stores base64 in the file payload
(2 MB ceiling), and adds the part, `application/vnd.ms-office.vbaProject`
content type and relationship on OOXML export so the file becomes
`.docm`/`.xlsm`/`.pptm`. The renderer never parses, `eval`s or executes it, and
no code path calls a macro. Digital signatures are not copied; a password-locked
project stays locked.

**Conditional formatting.** Rules live on `tab.rules` with a rectangle, a type
(`gt`, `lt`, `between`, `contains`) and a fill colour. `paintCell` evaluates them
against the cell's number (formula results included) or text and writes inline
background/text colours, choosing readable text from the fill's luminance. The
Conditional dialog applies a rule to the current selection and can clear all
rules on the sheet. XLSX import maps a frozen pane, `cellIs` greater/less/between
rules and `containsText` rules (with the dxf fill) onto the same shapes. A
worksheet drawing leads to its chart parts; bar, column, line, area and pie
charts become editable chart objects, with `c:f` refs resolved against the sheet
when the part carries no cache. Export writes merges, the rules (as
`conditionalFormatting` plus a `dxfs` registry), data validations and real chart
parts (`xl/charts/chartN.xml` plus a drawing anchor).

**Data validation.** `tab.validations` holds rectangles with a type: `list`
(comma-separated values, shown as a dropdown when one cell is selected),
`number` and `date` (min/max) or `text` (maximum length). A rule is checked when
the cell editor finishes, when the formula bar commits and before a move with
Enter; a rejected value keeps the editor open and shows the rule's message or a
default one. The first overlapping rule wins and a new rule replaces the overlap.
Rules survive save/reopen and are written as XLSX `dataValidations` (`list`,
`decimal`, `date`, `textLength`).

**Formula errors are Excel codes.** `valueIn()` returns `#DIV/0!`, `#REF!`,
`#NAME?`, `#VALUE!` or `#NUM!` instead of one generic error; an error in a cell
referenced by another formula propagates through ranges and arithmetic. A
missing sheet or a reference outside the 10,000 × 256 grid is `#REF!`, an unknown
function or undefined name is `#NAME?`, and `IFERROR` catches a non-finite result.
`js/formula.js` is DOM-free and `test/formula.test.js` has 60 table-driven cases
covering precedence, ranges, aggregates, criteria, cross-sheet refs, named ranges
and errors; mutating the named-range expansion makes four of them fail.

**Slide looks.** `deck.theme` (Crown, Midnight, Fjord, Ember) sets the slide
surface, ink and muted colours through `data-theme`; each slide's `layout`
(content, title, section, blank) changes alignment and type scale through
`data-layout`. `deck.master` holds deck-wide background/ink/font/type-scale and
`deck.layouts.<layout>` holds sparse overrides. Resolution is layout override,
then deck master, then theme; a layout override of only the background keeps
the master ink and type scale. Both are stored in the deck, applied by
`applyLook()`/`applyMaster()` to the stage, presenter and sorter, and honoured
by the PDF/PPTX writers per slide.

**Slide tables.** A slide can hold `tables`, each `{x,y,w,h,rows,cols,header,
cells}` in percentages. The stage renders an HTML table with a styled `th` row
and `contenteditable` cells; PDF renders the same grid inline, and PPTX emits a
`p:graphicFrame` with `a:tbl` so PowerPoint can still edit rows, columns and
cells.

**Presenter view.** Present opens `presenter.html` in a second window. The two
windows share `BroadcastChannel("quartet-present")`: the audience posts
`{type:"state",…}` (current/next slide, notes, shown builds, elapsed start) and
the presenter posts `next`, `prev`, `end` or `presenter-closed`. Closing either
window ends the show; the presenter never writes the deck.

**PDF text, pictures and page images.** `PDF pages` first opens a PDF through
`App.importers` and `js/formats/pdf.js`. The reader expands an xref table or
stream, the page tree, Flate content streams, fonts (ToUnicode CMap, otherwise
WinAnsi) and image XObjects. Text runs become the slide title and body, which
stay editable; pictures keep their page geometry; painted paths become one SVG
layer behind the text. An encrypted PDF is refused. A scanned page has no text,
so its picture is the slide; if the file cannot be read at all, the button falls
back to `quartet:pdf-import`, which captures each page from a hidden
`BrowserWindow` with Chromium's PDF viewer into a full-bleed PNG. `Images`
imports image files the same way. The source PDF is only read. Limits: complex
fonts fall back to WinAnsi, forms and annotations are not separate objects,
inline images are skipped, and a two-column page reads in line order rather
than column order.

**Public issue reporting.** The rail's `Report an issue` link calls the existing
sender-checked `quartet:open-external` IPC with the GitHub `issues/new` URL. It
does not navigate the app window, and the URL is kept in one constant in
`js/shared.js` so the README and release notes can point at the same tracker.

## 8. Verification recipes

**Syntax and the ZIP container**
```bash
node --check js/shared.js   # …and every other touched file
npm test                    # node:test → ZIP, DOCX, PPTX, formulas, migration, path containment
```

**Packaged app, headless** (hidden windows, no dialogs):
```bash
QUARTET_USER_DATA="<temp>/qo-smoke" \
  "dist/office/win-unpacked/Quartet Office.exe" --smoke
```
`QUARTET_USER_DATA` gives the run its own profile, so it can start beside an
open Quartet window. (`APPDATA` does not work: Electron resolves appData through
the shell.) Pass = exit 0 with `SMOKE` (`app:"loaded"`, `desktop:true`,
`store:true`, `apps:"docs,photos,sheets,slides"`, `tabs:5`, `selected:"docs"`),
`SMOKE_BUILD Quartet Office … icon=office.ico`,
`SMOKE_FEATURES` with `ruleFill:"rgb(255, 0, 0)"`, `slideTheme:"midnight"`,
`slideLayout:"title"`, `masterBg:"#112233"`, `masterInk:"#ffeecc"`,
`masterAutoInk:"#f7f4ff"`, `masterFont:"serif"`, `masterTitle:"1.2"`, `buildRows:2`, `backstage:true`,
`SMOKE_GROWTH` with `before:480`,
`after:900`, `undone:"1"`, `redone:"42"`, `backAfterUndo:1`, `structRows:11`,
`structRule:"rgb(255, 0, 0)"`, `backupOk:true`, `backupKept:7` (nine writes leave
seven files), `SMOKE_CONNECTORS` with `desktopApi:true`, `noCred:true`,
`view:true`, `saved:true`, `redacted:true`, `hasSecret:true`, `encrypted:true`,
`cleared:true` (and a `SMOKE_CONNECTORS_MIGRATION` legacy-migration check),
plus `SMOKE_CONNECTORS_RESTART` from the packaged two-launch check with
`phase:"migrate"` then `phase:"relaunch"`, `decrypted:true`, `encrypted:true`
and `noToken:true`,
`SMOKE_V23` with `pptxImported:1`, `pptxImportedTitle:"Smoke deck"`,
`pptxImportedImages:1`, `xlsxStyles:true`, `xlsxStyledCell:true`,
`xlsxDateCell:true`, `SMOKE_SHEETS` with `importReport.freeze:true`,
`importReport.rules:1`, `importReport.charts:1`, `importRule:"rgb(255, 0, 0)"`,
`importToast` naming the chart, `freezeOn/Undo/Redo:true/false/true`,
`ruleOn/Undo/Redo:1/0/1`, `widthOn>104`, `heightOn>0`, `sortOn:"1"`,
`nameOn/Undo/Redo:true`, `undoCleared:true`, `dropdown:true`, `listRejected:true`,
`numberRejected:true`, `validationPersisted:true`, `listXml:true`, `numberXml:true`,
`mergeXml:true`, `ruleXml:true`, `validationXml:true`, `exportToast` naming the
skipped chart; `SMOKE_SLIDES` with `titleBg:"#123456"`, `contentBg:"#ffffff"`,
`savedLayout:"#123456"`, `savedTable:"Q1"`, `timing:true`, `transition:true`,
`tableXml:true`, `titleBgXml:true`, `xmlErrors:0`, `importImages:3`,
`importPos.x≈12`; `SMOKE_PRESENTER` with `before.title:"Opening"`,
`before.next:"Closing"`, `before.notes:"Speaker note one"`,
`after.title:"Closing"`, `audience.slides:1`; `SMOKE_PDF` with `pages:5`, `editable:true`
(or `fullBleed:true` when the fallback ran), `fallbackPages:5` and `fallbackPngs:true`,
`fullBleed:true`, `blank:true`, `pngs:true`; `SMOKE_PERF` with `cells:24000`,
`openMs<300`, `typeMs<50` and `lastRow:"Row 400"`; `SMOKE_DOCS` with
`linkSanitized:true`,
`linkStayed:true`, `anchorStayed:true`, `fileMessage:true`, `openExternal:true`, `imageEdge:1600`, `docUnder:true`, `merged:true`,
`undoSteps≥5`, `docxSect:true`, `docxHeader:true`, `docxFooter:true`,
`docxLists:true`, `docxImages:true`, `imported:true`, `allResults≥2`,
`jumpFile:true`, `jumpSelected:true`, `SMOKE_MAIL` with `rejected:true`, `saved:true`,
`redacted:true`, `readBack:true`, `sent:true`, `delivered:true` (a loopback SMTP
server records the message), `cleared:true`, `SMOKE_PHOTOS` with
`fabric:true`, `opened:true`,
`objects:2`, `adjusted:true`, `png:true`, `bytes>200`, `twoX:true`,
`cropRatio:true`, `preset:true`, `arrow:true`, `badge:true`, `redacted:true`,
`objects2≥5`, `saved:true`, `projects≥1`, `reopened:true`, `reopenedSize:"64x48"`,
`reopenedObjects≥5`, and `SMOKE_HANDOFF {"name":"__smoke sheet","cell":"7",…}`, `SMOKE_A11Y` with `buttons:256` and `opener:true`,
`unnamed:[]`, `themePressed:true`, `trappedForward:true`, `trappedBack:true`,
`restored:true`, `cardOpened:true`, `SMOKE_QUOTA` with `warn:true`, `pct≥80`,
`sumMatch:true`, `warnCleared:true`, and `SMOKE_CONTAIN` with `asset:200`,
`encoded:403`, `encodedBackslash:403`, `plain:403`, `missing:404`.
If it prints `SMOKE_LOCKED`, another instance holds the profile and no run
started. The harness removes its own temporary files; the export samples
(`__smoke.docx`, `__smoke.pptx`, `__smoke.xlsx`) are left for a converter.

`SMOKE_DOCS` leaves `__smoke.docx` in the scratch profile. Open it with a real
converter — `soffice --headless --convert-to pdf` — then check page count, A4
size, 0.9 in margins, header/footer text, table merge and picture size with
`pdfinfo`/PyMuPDF or `python-docx`. That is how the DOCX fidelity card is
verified; the smoke test alone only checks the XML parts.

`SMOKE_SHEETS` leaves `__smoke-sheets.xlsx` beside it. Read it with a real
workbook library (`openpyxl`) to see the merge range, the conditional rule and
its dxf, and the list validation — the smoke probe only checks the XML text.
For an independent open test, run `soffice --headless --convert-to pdf` on the
same file. The 400 × 60 measurement is the probe's own `performance.now()`
around `App.apps.sheets.open()` and one formula-bar commit on a 90-row window;
it is a before/after number for this machine, not a benchmark suite.

**Single owner of the profile** — count windows and their owning processes, not
raw processes (a portable run has the stub + the app):
```powershell
Get-Process -Name 'Quartet*'                      # several = normal
# enumerate visible windows, group by GetWindowThreadProcessId → expect one owner
```

**Connector restart check** — the packaged `--smoke` run seeds a nested scratch
`connectors.json` with plaintext and launches the real exe twice against that
profile. The first launch must migrate to the encrypted envelope, the second
must decrypt it, and the raw file must never contain the fake token. The child
quits gracefully so Chromium persists its `safeStorage` key.

**Installer build** — the setup exists and the generated script has the
association; CI also performs the clean-VM install, Start Menu launch and
uninstall with `desktop/verify-installers.ps1` (`.github/workflows/installers.yml`):
```bash
npm run installer
ls "dist/installers/office/Quartet Office Setup 3.1.0.exe"
grep -E "assoc-office|OpenWith|oneClick|perMachine" dist/installers/office/builder-debug.yml
```

**Icon** — the one exe should carry the Office mark:
```powershell
Add-Type -AssemblyName System.Drawing
[System.Drawing.Icon]::ExtractAssociatedIcon("…\Quartet Office.exe").ToBitmap().GetPixel(2,16)
# office 15,23,42
```

**Bundle contents**
```bash
node -e "console.log(require('@electron/asar').listPackage('dist/office/win-unpacked/resources/app.asar'))"
```

## 9. Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| `Windows cannot find '…$f.exe'` dialog | Shell quoting in a test loop, not the app. Use explicit paths or PowerShell `Start-Process`; never `cmd /c start` with an unexpanded variable. |
| Two `Quartet Office.exe` processes, one window | The portable NSIS stub + the extracted app. Both have no `--type=` flag; only one owns a window. Not a second instance. |
| Old Electron icon on desktop/taskbar | Shortcut `IconLocation` must point at the `.ico` (rerun `npm run shortcuts`); Explorer may need a restart to drop its icon cache. Rebuild with `npm run package` so the exe carries its icon. |
| App opens with no files | Wrong profile. `SMOKE_BUILD` prints the profile path; it must be `…\Roaming\Quartet Office`. Confirm `userData` was not changed. |
| A second launch opens no new window | By design: there is one window. It switches to the requested tab, or opens the associated file, in the running instance. |
| `Cannot read properties of null (reading 'from')` while packing | electron-builder keeps configuration state in-process; each target script runs one build and exits, never two in one process. |
| `--smoke` prints nothing | Three causes: you ran the portable `.exe` (it swallows stdout — use `win-unpacked\Quartet Office.exe`); another Quartet build is already running (the single-instance lock is app-wide, so the new process exits silently even with a different `APPDATA`); or `NODE_OPTIONS` is set in the shell (packaged Electron rejects it — run with `env -u NODE_OPTIONS`). |
| Editor says "storage is full" | `localStorage` quota hit (~5–10 MB per origin). The saved indicator stays on "Not saved — storage full"; export or back up, delete a file, then click the indicator to retry. Large slide images (data URLs) are the usual culprit. |
| Discord says "401 Unauthorized" | The token was rotated or copied wrong. Discord tokens are shown once; paste a fresh one in Connectors and press Test connection. A webhook URL from another channel must be replaced, not edited. |
| Connectors lists no servers | The bot is not a member of any server. Invite your own Discord application with the `bot` scope, then Refresh. The bot needs View Channel and Send Messages in the target channel. |
| Send works but nothing appears | Bot mode needs a channel selected under the right server (webhooks are bound to their own channel). A webhook deleted in Discord returns 404 — make a new one and save it. |
| A saved credential vanished | `connectors.json` is in the profile and encrypted to the Windows account that saved it; a copied profile or a different Windows user cannot decrypt it. A `QUARTET_USER_DATA` scratch profile has its own. Smoke runs use `connectors-smoke.json` and delete it, so they never touch a real credential. |
| Connectors say "Not configured" after an update | The encrypted file could not be decrypted on this Windows account, or `safeStorage` is unavailable. Re-enter the credential; the old file is left untouched rather than replaced with plaintext. |
| Linux: a credential will not save | `safeStorage` needs a system keyring (`libsecret`/`gnome-keyring`); without one the save is refused and no plaintext file is written. |
| Linux: the AppImage will not start | The file needs FUSE. Run it with `--appimage-extract-and-run`, or use `dist/linux/linux-unpacked/quartet-office`. |
| A `.docx` or `.xlsx` will not open | The export is a stored ZIP of OOXML. Run `npm test`; if the container is fine, the XML part is malformed. Both are built in the renderer — check the browser console during export rather than the filesystem. For Docs, also check `SMOKE_DOCS`/LibreOffice; the writer is async (`docxBlob()`), so a caller that forgot to `await` gets a pending object, not bytes. |
| `Import Word` does nothing | It needs `window.desktop.docx`; a browser-only run has no picker. A file over 50 MB, a `.doc`, or a package without `word/document.xml` is refused. Import is structural: headings, runs, lists, tables and pictures survive; themes, masters, fields and floating shapes do not. |
| An imported Word list has no bullets | Word may put `w:numPr` on the paragraph style (`ListBullet`) instead of the paragraph. `js/docx.js` reads both; if a custom style is neither, the paragraph comes in as plain text by design. |
| A `javascript:` link survived a paste | It should not: the sanitizer strips its href and the click handler ignores it. Check that the HTML went through `sanitizeFragment()`/`App.docx.read()` rather than raw `innerHTML`; only http(s), mailto, `#anchor` and `quartet://app/` are kept. |
| A huge picture will not insert | `fitImage()` stops at a 1600 px long edge and 650 KB stored (JPEG quality drops), and the document budget is 3 MB. Export or remove pictures to free room; the Storage pane shows picture bytes. |
| Find misses a word that is visible | The scan reads text nodes, not attributes or image alt text. In **All documents**, it only reads `kind:"doc"` payloads; an unsaved whiteboard/photo is not a document. |
| Excel import says it is not readable | The picker expands the file in the main process and only understands `.xlsx` (not `.xls` or `.csv`); a workbook larger than 50 MB is refused on purpose. |
| PDF did not appear | The shell prints through a hidden window and then opens a Save dialog; a cancelled dialog is not an error and shows no toast. On a browser-only run PDF export is unavailable. |
| A merged cell will not accept typing | Covered cells are not rendered. Click the top-left cell of the merge; editing redirects there, and Merge on a single merged cell unmerges it. |
| Borders outline the wrong edge | `bd: "out"` draws a side only when the neighbouring cell is not also outlined, so a contiguous selection gets one frame. Use All borders for a full grid. |
| Version history is empty | Snapshots need the desktop bridge, start five minutes after the first save, and are capped at ten per file. There is no snapshot for a file that was only created and never edited. |
| A named range shows `#NAME?` or `#REF!` | Names expand to `Sheet!A1:B2` text before parsing. A name that was never defined (or is not a function) is `#NAME?`; a name pointing at a sheet that no longer exists is `#REF!`. Names cannot be a function name or a cell address. Open **Names** in the sheet ribbon to inspect or remove one. |
| A `.pptx` will not open | `js/pptx.js` writes a stored ZIP of presentation parts. Run `npm test` for the container, then check the browser console: an image that fails to decode is skipped, but a broken part is a code error. |
| An imported `.pptx` looks different | Import now reads theme colours/fonts, master and layout backgrounds and nested group transforms, but is still structural: transitions, effects, charts, SmartArt and arbitrary non-picture shapes are dropped, and only title/body text is editable. It is not a converter. |
| `Import PPTX` does nothing | It needs the desktop bridge (`window.desktop.pptx`); a browser-only run has no picker. A file over 80 MB, a `.ppt`, or a file with no `ppt/presentation.xml` is refused with a toast. |
| Slide animation does not replay | The effect is applied by removing and re-setting `data-anim` on the present card; if `prefers-reduced-motion` is on, animations are disabled on purpose. |
| Element builds all appear at once | Builds only play in Present, one click/→ at a time, in title → body → chart → images order. Export does not carry them. |
| The deck master overrides the theme | A master background/ink/face is a literal override; a background alone picks a readable text colour automatically. Untick its checkbox (or Reset) to follow the theme again. |
| XLSX opens with no colours or borders | The styles registry is serialised after the sheets; if a fill/border/format is missing, check `xl/styles.xml` first and confirm the cell carries `s="n"`. Font colour is not stored (only bold/italic/underline). |
| Email says sign-in failed | Use an app password where the provider requires one, choose STARTTLS on 587 or TLS on 465 (not `none`), and make sure the From address is one the server accepts. A server without STARTTLS on that port is refused rather than sending in clear text. |
| A cross-sheet formula shows `#REF!` | The sheet name must exist (quotes around names with spaces: `='Q4 plan'!A1`). A renamed sheet makes the old reference `#REF!`; the formula is not rewritten on rename. A row or column outside the 10,000 × 256 grid is also `#REF!`. |
| The sheet scrolls past the painted rows | The grid paints a 90-row window plus spacers. `windowScroll()` rebuilds during the scroll event, using row elements as anchors and saved heights for jumps beyond the rendered window. Check both top and bottom jumps, resized rows and first-column merges. Spacer cells must never enter the selection. |
| The scrolling smoke check misses row 400 | Hidden `--smoke` windows disable background throttling. The probe waits up to one second for a native scroll event and the last row instead of assuming a 120 ms sleep is sufficient. Inspect `scrollEvents` and `lastRow` in `SMOKE_PERF`. |
| A chart imported from XLSX has no values | The chart part had no numeric cache and its `c:f` reference is outside the sheet or names an unknown sheet. `resolveImportedSpec()` resolves readable refs; otherwise the import counts it in `chartsSkipped`. |
| An exported `.ppt` is missing | That format is not offered on purpose. Export `.pptx` or `.odp`; Quartet has no reliable PowerPoint 97 binary writer. |
| A macro-enabled file exports without its VBA | The project was over 2 MB, was not a compound file, or the target is ODF/RTF/EPUB, which cannot carry VBA. Use `.docm`/`.xlsm`/`.pptm`; macros are never run. |
| An encrypted PDF is refused | Only the Standard security handler is implemented. A certificate/public-key handler or `/Perms` check is outside it; a wrong password also refuses. |
| A formula shows `#DIV/0!` or `#VALUE!` | `#DIV/0!` means a division by zero or an empty denominator; `#VALUE!` means the expression is malformed or a function produced a non-number (for example `=1+`). `#NAME?` is an unknown function or undefined name; `#NUM!` is a non-finite result without a division. Fix the formula; the cell shows the code exactly as Excel would. |
| A validated cell accepted a pasted value | Validation runs when the cell editor or formula bar commits, not on paste. Paste first, then edit the cell to trigger the rule; the XLSX export still carries the rule. |
| The list dropdown is missing | Select a single cell inside the rule's rectangle. A range selection hides it; the dropdown is the small control at the cell's right edge. Rules are per sheet and survive reopen. |
| The theme control mentions Windows on Linux | The copy is "Match the system theme" and "Following the system theme"; the setting itself uses `prefers-color-scheme` on every platform. If a Linux desktop does not report a colour scheme, the app resolves to light. |
| Window flashes light then turns dark | `js/theme-boot.js` must load before the stylesheet and read `quartet.theme` (JSON, so the value is `"dark"`, quotes included). |
| A link replaces the app, or a blank window appears | The window must stay on `quartet://app/`. Check the `will-navigate`/`will-redirect` guard and `setWindowOpenHandler` in `desktop/main.js`; both hand http(s) to `shell.openExternal`. A packaged smoke run never opens a browser. |
| A new inline handler or script does nothing | The page CSP is `script-src 'self'`: no inline `<script>` and no `on*=` attribute runs. Put the code in a `js/` file and bind it with `addEventListener`. |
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
| Photos lost its edits after closing | Projects are saved only through the desktop bridge (`window.desktop.photos`). In a plain browser run there is no store, so export first. On the desktop, look in Photos → Recent — a tab is saved under its own id after each edit; ten unpinned projects are kept, and an eleventh save asks before pruning. Pin a project to keep it. |
| Photos Ctrl+Z rewinded a different photo | Each tab has its own history scope; if a scope is reused, undo can cross documents. Scopes come from `newTab()` and are cleared on open/close — check `App.apps.photos.scope()` matches the visible tab. |
| A saved photo reopened without its adjustments | Fabric ignores properties it does not know. New layer state must be added to `PHOTO_PROPS` so `toObject()` writes it; otherwise only the pixels survive. |
| The grid stops at 10,000 × 256 | That is `MAX_ROWS`/`MAX_COLS` in `js/sheets.js`. Only 90 rows are in the DOM; the spacers keep the real scroll height. A 400 × 60 open measured 33 ms and a committed edit 2.6 ms on the reference machine, with row 400 correct after scrolling. |
| No automatic backup appeared | They need the desktop bridge (`window.desktop.backups`), are written at most once per 20 h, and only when the profile has files. The Back up pane shows the existing ones and their size. |

## 10. Decisions on record

- **Electron over a browser tab** — needed real windows, per-app taskbar entries
  and a shared on-disk profile, while staying offline.
- **One app, one window** — Docs, Sheets, Slides, Photos and Connectors are tabs
  in one window, not five executables. One install, one shortcut and one document
  index; opening a file from Explorer switches to the matching tab.
- **Portable and installer, both per-user** — the portable needs no admin rights,
  no registry and no Add/Remove entry; the NSIS setup adds a Start Menu entry, an
  uninstaller and Open With entries without elevation. Both ship the same app.
- **Linux is a source build, not a second installer** — one x64 AppImage from the
  same bundle keeps the suite usable off Windows without claiming a Linux
  installer, Start Menu integration or file associations. PNG icons are 512 px
  because the AppImage tooling needs that size.
- **Fabric.js for Photos, vendored** — Fabric is MIT-licensed, ships a standalone
  UMD build, and supplies the canvas object model, filters, text and brushes that
  would otherwise be months of work. It is the one third-party runtime library in
  the project: copied unmodified into `vendor/`, licence included, loaded by a
  `<script>` tag, and used only by `js/photos.js`. No bundler or npm runtime dep.
- **Photos is not a file app, but it does reopen work** — a photo does not fit
  localStorage's ~5 MB quota, so pixels are saved as JSON files in the profile's
  `photos\` folder through IPC (ten unpinned, pinned exempt, 11th save asks),
  never in `quartet.files`. That gives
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
- **DOCX import is a reader, not a converter** — `js/docx.js` is a small,
  dependency-free WordprocessingML reader with its own XML parser so the same
  code runs under `node:test`. It supports the shapes the editor can actually
  represent and counts the rest; do not promise a pixel-perfect Word round trip.
  Numbering may live on the paragraph or its style, so both are read.
- **Docs pictures are re-encoded once, at insert** — the editor keeps a fitted
  JPEG/PNG data URL, not the original file. That is what keeps a 12 MP photo from
  exhausting the 5 MB localStorage quota; transparency is preserved by choosing
  PNG, and opaque images get a white matte behind JPEG.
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
- **The credential lives in the main process** — `connectors.json` is an
  OS-encrypted envelope read and written by `desktop/main.js`; the renderer gets
  named verbs and a redacted summary. A token therefore cannot leak into a
  document, backup, log or build.
- **Icons drawn in Python, not image files** — reproducible, diff-able, no binary
  assets to lose.
- **Snapshot undo over command objects** — the editors are small and their whole
  state is already JSON on every save, so a snapshot stack is fewer moving parts
  than per-operation inverse functions, and it cannot drift from what is stored.
- **Backups on disk, not in localStorage** — the store is the documents; a second
  copy would compete for the same ~5 MB quota and fail exactly when it matters.
- **A windowed grid instead of an infinite one** — 10,000 × 256 is the data
  limit; only 90 rows are real DOM nodes and spacers carry the scroll height, so
  repaint stays instant without pretending the sheet is infinite.
- **No `.ppt` writer** — a real PowerPoint 97 binary needs a master, persist
  directory and record tree that could not be validated reliably. Renaming a
  `.pptx` would repeat the fake `.doc` mistake, so Slides offers `.pptx` and
  `.odp` instead.
- **VBA copied, never run** — a macro is part of the user's file, but executing
  it would break the offline, sandboxed, no-ambient-authority model. The bytes
  travel and the UI says "never run".
- **PDF text as positioned boxes** — pouring a page into title/body destroyed
  the layout the user wanted to edit. Each line keeps its page geometry; the old
  fields remain as a fallback for simple files and older decks.

<!-- lore:start -->
<!-- lore:managed -->
_Lore maintains this section. Anything outside the lore markers is left alone._

## Decisions and notes

- Nothing recorded yet. Add one with `lore remember "<decision>"`, or let an agent call `lore_remember`.

## Recent sessions

- No captured sessions yet. Lore reads Claude Code, Codex, Freebuff CLI, Freebuff Desktop, Aider and Gemini CLI transcripts for this folder.

_1 chat(s) ran in Freebuff Cloud and have no local transcript, so they cannot be captured here. Use a local/BYOK model for chats Lore should keep._

_0 sessions · 0 notes · digests searchable; `.lore/journal.md` is a rendered view_
<!-- lore:end -->
