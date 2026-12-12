"use strict";

/* Quartet Office desktop shell.

   One process owns one window, and that window holds every program behind a
   tab strip. Launching the shortcut while Quartet is already running forwards
   the request to the running process instead of starting a second copy. */

const { app, BrowserWindow, Menu, ipcMain, protocol, shell, dialog, session, safeStorage } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const zlib = require("node:zlib");
const net = require("node:net");
const tls = require("node:tls");
const { spawn } = require("node:child_process");
const { serveAsset } = require("./asset-path");

const ROOT = path.join(__dirname, "..");
/* The rail's tabs, in order. They are also the menu's Ctrl+1..5 targets. */
const TABS = { docs: "Docs", sheets: "Sheets", slides: "Slides", photos: "Photos", connect: "Connectors" };
const SURFACES = Object.keys(TABS);

/* ---------------------------------------------------- packaged identity */

const BUILD_NAME = app.isPackaged ? "Quartet Office" : "(dev)";

/* The installed app keeps one profile on purpose. QUARTET_USER_DATA exists so a
   test or a portable copy can run beside it without fighting the
   single-instance lock. */
const PROFILE = process.env.QUARTET_USER_DATA
  ? path.resolve(process.env.QUARTET_USER_DATA)
  : path.join(app.getPath("appData"), "Quartet Office");
app.setPath("userData", PROFILE);

const smoke = process.argv.indexOf("--smoke") !== -1;
const restartSmoke = process.argv.indexOf("--smoke-connectors-restart") !== -1;
const windows = new Map();

/* ------------------------------------------------------------------ trust */
/* The UI is served from quartet://app. A page anywhere else is not Quartet, so
   it must never keep the preload bridge, ask for a permission or reach a
   handler that touches the profile, a document or a credential. */
const APP_ORIGIN = "quartet://app/";
const isAppUrl = url => String(url || "").indexOf(APP_ORIGIN) === 0;

function openExternally(url){
  if(smoke) return;   /* a smoke run must never open a real browser window */
  if(/^https?:/i.test(String(url || ""))) shell.openExternal(url);
}

function fromApp(event){
  try {
    const frame = event.senderFrame;
    return !!(frame && !frame.parent && isAppUrl(frame.url));
  } catch(e){ return false; }
}

/* Every document/credential/profile handler goes through this wrapper: a frame
   that is not the app's own top frame is refused before the handler runs. */
function onCall(channel, fn){
  ipcMain.handle(channel, (event, ...args) => {
    if(!fromApp(event)) return { ok: false, error: "Not available to this page." };
    return fn(event, ...args);
  });
}

/* Connector credentials are secrets, so they get their own file in the profile.
   A smoke run uses a separate file and deletes it, so a test can never touch a
   real credential. */
const CONNECTOR_FILE = path.join(PROFILE, smoke ? "connectors-smoke.json" : "connectors.json");
const CONNECTOR_STORE = "quartet-connectors";
const CONNECTOR_STORE_VERSION = 2;

/* The credential file is an envelope around an OS-encrypted payload. The OS
   keystore (DPAPI on Windows) owns the key, so copying the file to another
   machine or account does not reveal a token. Legacy plaintext JSON is migrated
   on first read; no plaintext copy is left behind. */
function encryptConnectorStore(data){
  if(!safeStorage.isEncryptionAvailable()) throw new Error("OS credential encryption is unavailable.");
  return JSON.stringify({
    app: CONNECTOR_STORE,
    version: CONNECTOR_STORE_VERSION,
    payload: safeStorage.encryptString(JSON.stringify(data)).toString("base64")
  }, null, 2);
}

function decryptConnectorStore(text){
  const envelope = JSON.parse(text);
  if(!envelope || envelope.app !== CONNECTOR_STORE || envelope.version !== CONNECTOR_STORE_VERSION ||
     typeof envelope.payload !== "string") return null;
  if(!safeStorage.isEncryptionAvailable()) throw new Error("OS credential encryption is unavailable.");
  return JSON.parse(safeStorage.decryptString(Buffer.from(envelope.payload, "base64")));
}

function readConnectors(){
  let text;
  try { text = fs.readFileSync(CONNECTOR_FILE, "utf8"); }
  catch(e){ return {}; }
  let parsed;
  try { parsed = JSON.parse(text); }
  catch(e){
    console.error("Connector credential file is unreadable; leaving it untouched.");
    return {};
  }
  if(parsed && parsed.app === CONNECTOR_STORE){
    try {
      const data = decryptConnectorStore(text);
      return data && typeof data === "object" ? data : {};
    } catch(e){
      console.error("Connector credentials could not be decrypted; leaving them untouched.");
      return {};
    }
  }
  if(!parsed || typeof parsed !== "object") return {};

  /* Legacy plaintext JSON. Write the encrypted replacement first; rename is
     atomic, so a crash leaves either the old file or the new one. */
  try { writeConnectors(parsed); }
  catch(e){
    console.error("Connector credentials could not be migrated to OS encryption.");
    return {};
  }
  return parsed;
}

function writeConnectors(data){
  const text = encryptConnectorStore(data);
  fs.mkdirSync(path.dirname(CONNECTOR_FILE), { recursive: true });
  const temp = CONNECTOR_FILE + ".tmp-" + process.pid;
  try {
    fs.writeFileSync(temp, text, { encoding: "utf8", mode: 0o600 });
    fs.renameSync(temp, CONNECTOR_FILE);
  } finally {
    try { fs.unlinkSync(temp); } catch(e){}
  }
}

/* A packaged restart check: QUARTET_USER_DATA points at a scratch profile whose
   connectors.json was seeded with plaintext before this process started. The
   first run must migrate it; the second must decrypt the file the first run
   left. Only the fake test token is asserted, and it is never printed. */
function runConnectorRestartSmoke(){
  const out = { phase: "unknown", decrypted: false, encrypted: false, noToken: false };
  if(!process.env.QUARTET_USER_DATA){
    out.error = "QUARTET_USER_DATA is required for the connector restart check.";
    console.log("SMOKE_CONNECTORS_RESTART " + JSON.stringify(out));
    app.exit(1);
    return;
  }
  try {
    let before = "";
    try { before = fs.readFileSync(CONNECTOR_FILE, "utf8"); } catch(e){}
    let wasEncrypted = false;
    try { wasEncrypted = JSON.parse(before).app === CONNECTOR_STORE; } catch(e){}
    const data = readConnectors();
    const raw = fs.readFileSync(CONNECTOR_FILE, "utf8");
    const expected = String(process.env.QUARTET_SMOKE_CONNECTOR_TOKEN || "");
    out.phase = wasEncrypted ? "relaunch" : "migrate";
    out.decrypted = !!(data.discord && data.discord.token === expected);
    out.encrypted = raw.indexOf(CONNECTOR_STORE) !== -1;
    out.noToken = !!expected && raw.indexOf(expected) === -1;
  } catch(e){
    out.error = String((e && e.message) || e).slice(0, 160);
  }
  console.log("SMOKE_CONNECTORS_RESTART " + JSON.stringify(out));
  const ok = (out.phase === "migrate" || out.phase === "relaunch") &&
    out.decrypted && out.encrypted && out.noToken;
  /* A graceful quit lets Chromium persist the safeStorage key in Local State;
     app.exit() skips that write and would make the next launch unable to
     decrypt the file it just wrote. */
  if(ok) app.quit();
  else app.exit(1);
}

function runConnectorChild(profile, token){
  return new Promise(resolve => {
    const args = app.isPackaged ? ["--smoke-connectors-restart"] : [ROOT, "--smoke-connectors-restart"];
    const env = Object.assign({}, process.env, {
      QUARTET_USER_DATA: profile,
      QUARTET_SMOKE_CONNECTOR_TOKEN: token
    });
    delete env.NODE_OPTIONS;
    const child = spawn(process.execPath, args, { env, windowsHide: true });
    let out = "", err = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", chunk => { out += chunk; });
    child.stderr.on("data", chunk => { err += chunk; });
    child.on("error", error => resolve({ error: String((error && error.message) || error), out, err }));
    child.on("close", code => resolve({ code, out, err }));
  });
}

function connectorRestartResult(output){
  const marker = String(output || "").split(/\r?\n/)
    .filter(line => line.indexOf("SMOKE_CONNECTORS_RESTART ") === 0).pop();
  if(!marker) throw new Error("the restart child printed no result");
  return JSON.parse(marker.slice("SMOKE_CONNECTORS_RESTART ".length));
}

/* Seed a plaintext file before launch, then run the packaged exe twice against
   that same nested profile. The first child must migrate; the second must
   decrypt. Both raw-file checks stay in this parent process. */
async function runConnectorRestartCheck(){
  const dir = path.join(PROFILE, "restart-smoke");
  const file = path.join(dir, "connectors.json");
  const token = "restart-smoke-token-7f4c1a9b2e";
  const result = { migrated: false, relaunched: false, encrypted: false, noToken: false };
  try {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ discord: { mode: "bot", token, label: "restart smoke" } }),
      { encoding: "utf8", mode: 0o600 });

    const first = await runConnectorChild(dir, token);
    if(first.code !== 0) throw new Error("first launch failed: " + String(first.err || first.error || "").slice(0, 160));
    const migrated = connectorRestartResult(first.out);
    console.log("SMOKE_CONNECTORS_RESTART " + JSON.stringify(migrated));
    if(migrated.phase !== "migrate" || !migrated.decrypted || !migrated.encrypted || !migrated.noToken){
      throw new Error("the first launch did not migrate cleanly");
    }
    const afterFirst = fs.readFileSync(file, "utf8");
    if(afterFirst.indexOf(CONNECTOR_STORE) === -1 || afterFirst.indexOf(token) !== -1){
      throw new Error("the migrated raw file still exposes the token");
    }
    result.migrated = true;
    result.encrypted = true;
    result.noToken = true;

    const second = await runConnectorChild(dir, token);
    if(second.code !== 0) throw new Error("relaunch failed: " + String(second.err || second.error || "").slice(0, 160));
    const relaunched = connectorRestartResult(second.out);
    console.log("SMOKE_CONNECTORS_RESTART " + JSON.stringify(relaunched));
    if(relaunched.phase !== "relaunch" || !relaunched.decrypted || !relaunched.encrypted || !relaunched.noToken){
      throw new Error("the relaunch did not decrypt cleanly");
    }
    const afterSecond = fs.readFileSync(file, "utf8");
    if(afterSecond.indexOf(CONNECTOR_STORE) === -1 || afterSecond.indexOf(token) !== -1){
      throw new Error("the relaunched raw file still exposes the token");
    }
    result.relaunched = true;
  } catch(e){
    result.error = String((e && e.message) || e).slice(0, 200);
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch(e){}
  }
  return result;
}

/* Per-file version history: a small JSON snapshot beside the profile, capped so
   it can never grow without bound. Documents themselves stay in localStorage. */
const VERSION_DIR = path.join(PROFILE, smoke ? "versions-smoke" : "versions");
const VERSION_KEEP = 10;
const validFileId = id => /^[a-z0-9]{4,40}$/i.test(String(id || ""));

/* A file passed by the shell (a double-click on an associated document) opens
   in the matching app. Paths are only accepted when they name a real file with
   one of the three formats Quartet reads. */
const ASSOCIATED_APPS = { ".docx": "docs", ".xlsx": "sheets", ".pptx": "slides" };
let readAssociatedFile = null;

function associatedFile(argv){
  for(const arg of argv || []){
    if(!arg || arg.charAt(0) === "-") continue;
    const ext = path.extname(arg).toLowerCase();
    if(!ASSOCIATED_APPS[ext]) continue;
    try {
      if(fs.statSync(arg).isFile()) return { path: path.resolve(arg), ext, app: ASSOCIATED_APPS[ext] };
    } catch(e){ /* not a path we can open */ }
  }
  return null;
}

function deliverAssociatedFile(win, file){
  const send = () => {
    if(!readAssociatedFile || !win || win.isDestroyed()) return;
    readAssociatedFile(file).then(payload => {
      if(!payload || win.isDestroyed()) return;
      win.webContents.send("quartet:open-associated", Object.assign({ ext: file.ext }, payload));
    }).catch(() => {
      if(!win.isDestroyed()){
        win.webContents.send("quartet:open-associated", { ext: file.ext, ok: false, error: "That file could not be opened." });
      }
    });
  };
  if(win.webContents.isLoading()) win.webContents.once("did-finish-load", send);
  else send();
}

/* ------------------------------------------------------------- protocol */

protocol.registerSchemesAsPrivileged([{
  scheme: "quartet",
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true }
}]);

function serve(){
  protocol.handle("quartet", async request => {
    const result = await serveAsset(ROOT, request.url);
    const headers = result.type ? { "content-type": result.type } : {};
    return new Response(result.body, { status: result.status, headers: headers });
  });
}

/* --------------------------------------------------------------- windows */

function iconFor(){
  /* Windows embeds an .ico; Linux taskbars and AppImages read the PNG. */
  const name = process.platform === "win32" ? "office.ico" : "office.png";
  if(app.isPackaged){
    const packed = path.join(process.resourcesPath, "icons", name);
    if(fs.existsSync(packed)) return packed;
  }
  const file = path.join(ROOT, "assets", "icons", name);
  return fs.existsSync(file) ? file : undefined;
}

function createWindow(){
  const key = "office";
  const existing = windows.get(key);
  if(existing && !existing.isDestroyed()){
    if(!smoke){ existing.show(); existing.focus(); }
    return existing;
  }

  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 900,
    minHeight: 560,
    show: false,
    title: "Quartet Office",
    icon: iconFor(),
    backgroundColor: "#f3f4f7",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      // Hidden smoke windows still need rendering and native scroll events.
      backgroundThrottling: !smoke,
      sandbox: true,
      spellcheck: true
    }
  });

  windows.set(key, win);
  win.on("closed", () => windows.delete(key));
  win.once("ready-to-show", () => { if(!smoke) win.show(); });
  /* Belt and braces: if the platform never fires ready-to-show, still show. */
  win.webContents.once("did-finish-load", () => { if(!smoke) win.show(); });
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternally(url);
    return { action: "deny" };
  });
  /* A link in a document must not navigate the app window: the window keeps its
     preload (and with it backups, photos, versions and connectors) only while it
     is Quartet. Same-origin navigations still work. */
  const stayInApp = (event, url) => {
    if(isAppUrl(url)) return;
    event.preventDefault();
    openExternally(url);
  };
  win.webContents.on("will-navigate", stayInApp);
  win.webContents.on("will-redirect", stayInApp);

  win.loadURL("quartet://app/index.html");
  return win;
}

function openPresenter(){
  const existing = windows.get("presenter");
  if(existing && !existing.isDestroyed()){
    if(!smoke){ existing.show(); existing.focus(); }
    return existing;
  }
  const win = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 720,
    minHeight: 520,
    show: false,
    title: "Quartet Presenter",
    backgroundColor: "#0b0e16",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  windows.set("presenter", win);
  win.on("closed", () => windows.delete("presenter"));
  win.once("ready-to-show", () => { if(!smoke) win.show(); });
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternally(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if(isAppUrl(url)) return;
    event.preventDefault();
    openExternally(url);
  });
  win.loadURL("quartet://app/presenter.html");
  if(!smoke) win.show();
  return win;
}

/* Switching programs is a tab change in the one window, never a new window. */
function showApp(appName, fileId){
  if(!TABS[appName]) return null;
  const win = createWindow();
  const send = () => {
    if(win.isDestroyed()) return;
    win.webContents.send("quartet:go-app", { app: appName, fileId: fileId || null });
  };
  if(win.webContents.isLoading()) win.webContents.once("did-finish-load", send);
  else send();
  if(!smoke){ win.show(); win.focus(); }
  return win;
}

/* ------------------------------------------------------------------ menu */

function buildMenu(){
  const appMenu = {
    label: "Quartet",
    submenu: SURFACES.map((name, i) => ({
      label: TABS[name],
      accelerator: "CmdOrCtrl+" + (i + 1),
      click(){ showApp(name); }
    })).concat([
      { type: "separator" },
      { role: "quit" }
    ])
  };

  const template = [
    appMenu,
    {
      label: "Window",
      submenu: [
        { role: "minimize" },
        { role: "zoom" },
        { type: "separator" },
        { role: "close" }
      ]
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" }
      ]
    },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" }
      ]
    }
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/* ----------------------------------------------------------------- smoke */

function waitForWindow(key, ms){
  return new Promise(resolve => {
    const started = Date.now();
    (function poll(){
      const w = windows.get(key);
      if(w && !w.isDestroyed()) return resolve(w);
      if(Date.now() - started > ms) return resolve(null);
      setTimeout(poll, 100);
    })();
  });
}

async function runSmoke(win){
  let result = null;
  try {
    if(win.webContents.isLoading()){
      await new Promise(resolve => win.webContents.once("did-finish-load", resolve));
    }
    result = await win.webContents.executeJavaScript(`(function(){
      var probe = { app: window.App ? "loaded" : "missing", desktop: false, store: false, apps: "", active: "", tabs: 0, selected: "" };
      try { probe.desktop = !!(window.desktop && window.desktop.isDesktop); } catch(e){ probe.desktop = String(e); }
      try {
        localStorage.setItem("quartet.__smoke", "1");
        probe.store = localStorage.getItem("quartet.__smoke") === "1";
        localStorage.removeItem("quartet.__smoke");
      } catch(e){ probe.store = String(e); }
      if(window.App){
        probe.apps = Object.keys(App.apps).sort().join(",");
        var selected = document.querySelector('.rail-btn[aria-selected="true"]');
        probe.selected = selected ? selected.dataset.app : "";
      }
      probe.tabs = document.querySelectorAll('.rail-btn[role="tab"]').length;
      probe.active = (document.querySelector(".view.active") || {}).id || "";
      probe.cells = document.querySelectorAll("#sheet td").length;
      probe.rail = getComputedStyle(document.querySelector(".rail")).display;
      return probe;
    })()`);
  } catch(e){
    console.log("SMOKE_FAIL " + (e && e.stack ? e.stack : e));
    app.exit(1);
    return;
  }

  console.log("SMOKE " + JSON.stringify(result));
  console.log("SMOKE_BUILD " + BUILD_NAME + " profile=" + app.getPath("userData") +
    " icon=" + (iconFor() ? path.basename(iconFor()) : "(none)"));

  /* Conditional formatting, slide themes/layouts and the File backstage. */
  let features = null;
  try {
    features = await win.webContents.executeJavaScript(`(function(){
      var out = {};
      var book = App.Files.create("sheet", "__smoke rules", { active: 0, tabs: [{
        name: "S1", cells: { A1: "ok", A2: "9" }, style: {}, charts: [], rules: [] }] });
      App.apps.sheets.open(book.id);
      App.apps.sheets.addRule({ type: "gt", a: 5, color: "#ff0000", r1: 0, c1: 0, r2: 1, c2: 0 });
      var cell = document.querySelector('#sheet td[data-r="1"][data-c="0"]');
      out.ruleFill = cell ? getComputedStyle(cell).backgroundColor : "";
      App.apps.sheets.addRule({ type: "contains", a: "ok", color: "#00ff00", r1: 0, c1: 0, r2: 1, c2: 0 });
      var textCell = document.querySelector('#sheet td[data-r="0"][data-c="0"]');
      out.containsFill = textCell ? getComputedStyle(textCell).backgroundColor : "";
      App.Files.remove(book.id);

      var deck = App.Files.create("deck", "__smoke deck", { accent: "#c43e1c", theme: "midnight", index: 0,
        master: { bg: "#112233", ink: "#ffeecc", font: "serif", title: 120, body: 110 },
        slides: [{ title: "T", body: "B", notes: "", img: "", layout: "title", builds: { body: "fade" } }] });
      App.apps.slides.open(deck.id);
      var stage = document.querySelector(".stage .slide");
      out.slideTheme = stage ? stage.dataset.theme : "";
      out.slideLayout = stage ? stage.dataset.layout : "";
      out.masterBg = stage ? stage.style.getPropertyValue("--slide-bg") : "";
      out.masterInk = stage ? stage.style.getPropertyValue("--slide-ink") : "";
      App.apps.slides.setTheme("crown");
      var inkToggle = document.getElementById("master-ink-on");
      if(inkToggle){ inkToggle.checked = false; inkToggle.dispatchEvent(new Event("change")); }
      out.masterAutoInk = stage ? stage.style.getPropertyValue("--slide-ink") : "";
      out.masterAutoMuted = stage ? stage.style.getPropertyValue("--slide-muted") : "";
      out.masterFont = stage ? stage.dataset.masterFont : "";
      out.masterTitle = stage ? stage.style.getPropertyValue("--master-title") : "";
      out.buildRows = document.querySelectorAll("#build-list .build-row").length;
      App.Files.remove(deck.id);

      App.backstage.open();
      out.backstage = !document.getElementById("backstage").hidden;
      App.backstage.close();
      out.backstageClosed = document.getElementById("backstage").hidden;
      return out;
    })()`);
  } catch(e){
    console.log("SMOKE_FEATURES_FAIL " + (e && e.stack ? e.stack : e));
  }
  console.log("SMOKE_FEATURES " + JSON.stringify(features));

  /* 2.3: a real PPTX container, its XML parts, and a named range in a formula. */
  let v23 = null;
  try {
    v23 = await win.webContents.executeJavaScript(`(async function(){
      var out = {};
      var png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
      var bytes = await App.pptx.build({ slides: [{
        title: "Smoke deck", body: "First point\\nSecond point", layout: "content", anim: "fade",
        images: [{ src: png, x: 55, y: 30, w: 20, h: 20 }]
      }] }, { name: "__smoke", theme: { bg: "#fffdf8", ink: "#241f35" }, accent: "#c43e1c", numbers: true });
      out.pptxBytes = bytes.length;
      var bin = "";
      for(var bi = 0; bi < bytes.length; bi += 0x8000){
        bin += String.fromCharCode.apply(null, bytes.subarray(bi, bi + 0x8000));
      }
      out.pptxData = btoa(bin);

      function unzip(data){
        var dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
        var eocd = -1;
        for(var i = data.length - 22; i >= Math.max(0, data.length - 66000); i--){
          if(dv.getUint32(i, true) === 0x06054b50){ eocd = i; break; }
        }
        var files = {};
        if(eocd < 0) return files;
        var count = dv.getUint16(eocd + 10, true), at = dv.getUint32(eocd + 16, true);
        var dec = new TextDecoder();
        for(var k = 0; k < count; k++){
          var nameLen = dv.getUint16(at + 28, true), extra = dv.getUint16(at + 30, true);
          var comment = dv.getUint16(at + 32, true), size = dv.getUint32(at + 24, true);
          var local = dv.getUint32(at + 42, true);
          var name = dec.decode(data.subarray(at + 46, at + 46 + nameLen));
          var ln = dv.getUint16(local + 26, true), le = dv.getUint16(local + 28, true);
          var start = local + 30 + ln + le;
          files[name] = dec.decode(data.subarray(start, start + size));
          at += 46 + nameLen + extra + comment;
        }
        return files;
      }

      var zip = unzip(bytes);
      var required = ["[Content_Types].xml", "ppt/presentation.xml", "ppt/slides/slide1.xml",
        "ppt/slideMasters/slideMaster1.xml", "ppt/slideLayouts/slideLayout1.xml",
        "ppt/theme/theme1.xml", "ppt/media/image1.png"];
      out.pptxParts = required.every(function(n){ return !!zip[n]; });
      out.pptxSlides = Object.keys(zip).filter(function(n){ return /^ppt\\/slides\\/slide\\d+\\.xml$/.test(n); }).length;
      var parser = new DOMParser(), bad = 0;
      Object.keys(zip).filter(function(n){ return /\\.xml$/.test(n); }).forEach(function(n){
        var doc = parser.parseFromString(zip[n], "application/xml");
        if(doc.getElementsByTagName("parsererror").length) bad++;
      });
      out.pptxXmlErrors = bad;

      var round = App.pptx.read(zip, { "ppt/media/image1.png": png });
      out.pptxImported = round.slides.length;
      out.pptxImportedTitle = round.slides.length ? round.slides[0].title : "";
      out.pptxImportedBody = round.slides.length ? round.slides[0].body : "";
      out.pptxImportedNumbers = round.numbers === true && out.pptxImportedBody.indexOf(" / ") === -1;
      out.pptxImportedImages = round.slides.length ? round.slides[0].images.length : 0;

      var nb = App.Files.create("sheet", "__smoke names", { active: 0,
        names: { TOTAL: "S1!A1:A2" },
        tabs: [{ name: "S1", cells: { A1: "3", A2: "4", B1: "=SUM(TOTAL)" }, style: {}, charts: [], rules: [] }] });
      App.apps.sheets.open(nb.id);
      out.namedRange = (document.querySelector('#sheet td[data-r="0"][data-c="1"]') || {}).textContent || "";
      App.Files.remove(nb.id);

      /* A styled workbook: bold + fill + border, a money format, a centre-
         aligned date and an empty bordered cell. The styles part has to carry
         them, not just the values. */
      var wb = App.Files.create("sheet", "__smoke styles", { active: 0, names: {},
        tabs: [{ name: "S1",
          cells: { A1: "Item", B1: "12.5", A2: "When", B2: "2026-12-05" },
          style: { A1: { b: 1, bg: "#ffeecc", bd: "all" }, B1: { f: "money" },
            B2: { f: "date", a: "center" }, C3: { bg: "#ccddee", bd: "out" } },
          charts: [], rules: [] }] });
      App.apps.sheets.open(wb.id);
      var xbytes = App.apps.sheets.xlsxBuild();
      out.xlsxBytes = xbytes.length;
      var xbin = "";
      for(var xi = 0; xi < xbytes.length; xi += 0x8000){
        xbin += String.fromCharCode.apply(null, xbytes.subarray(xi, xi + 0x8000));
      }
      out.xlsxData = btoa(xbin);
      var xz = unzip(xbytes);
      var sx = xz["xl/styles.xml"] || "";
      out.xlsxStyles = /<cellXfs count="(?:[2-9]|[1-9]\\d)"/.test(sx) &&
        /patternFill patternType="solid"/.test(sx) && /numFmtId="164"/.test(sx) &&
        /horizontal="center"/.test(sx);
      var sheetXmlText = xz["xl/worksheets/sheet1.xml"] || "";
      out.xlsxStyledCell = /<c r="A1" s="[1-9]\\d*"/.test(sheetXmlText);
      out.xlsxDateCell = /<c r="B2" s="[1-9]\\d*"><v>\\d+<\\/v><\\/c>/.test(sheetXmlText);
      App.Files.remove(wb.id);
      return out;
    })()`);
  } catch(e){
    console.log("SMOKE_V23_FAIL " + (e && e.stack ? e.stack : e));
  }
  if(v23 && v23.pptxData){
    /* Leave a real deck in the scratch profile so a converter (LibreOffice) can
       prove the package opens, not just that its XML parses. */
    try {
      fs.writeFileSync(path.join(app.getPath("userData"), "__smoke.pptx"),
        Buffer.from(v23.pptxData, "base64"));
    } catch(e){}
    delete v23.pptxData;
  }
  if(v23 && v23.xlsxData){
    try {
      fs.writeFileSync(path.join(app.getPath("userData"), "__smoke.xlsx"),
        Buffer.from(v23.xlsxData, "base64"));
    } catch(e){}
    delete v23.xlsxData;
  }
  console.log("SMOKE_V23 " + JSON.stringify(v23));

  /* Docs: safe links, an image budget, table editing, find options, DOCX
     export parts and a structural DOCX import. The exported package is left in
     the scratch profile as __smoke.docx for a converter to open. */
  let docs = null;
  try {
    docs = await win.webContents.executeJavaScript(`(async function(){
      var out = {};
      var view = document.getElementById("view-docs");
      document.querySelectorAll(".view").forEach(function(v){ v.classList.toggle("active", v === view); });
      var wait = function(ms){ return new Promise(function(done){ setTimeout(done, ms); }); };
      var png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

      var dirty = App.apps.docs.sanitize('<p><a id="bad" href="javascript:alert(1)">bad</a> ' +
        '<a id="data" href="data:text/html,x">data</a> <a id="ok" href="https://example.com">ok</a> ' +
        '<a id="anchor" href="#target">anchor</a></p><p id="target">target</p>');
      out.linkSanitized = dirty.indexOf("javascript:") === -1 && dirty.indexOf("data:text/html") === -1 &&
        dirty.indexOf('href="https://example.com"') !== -1 && dirty.indexOf('href="#target"') !== -1;

      var doc = App.Files.create("doc", "__smoke docs", { html:
        '<p>cat category API api</p><p><a id="web" href="https://example.com/quartet">web</a> ' +
        '<a id="anchor2" href="#target">anchor</a> <a id="file" href="file:///C:/secret.txt">file</a></p>' +
        '<p id="target">target</p>' +
        '<table><tbody><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></tbody></table>' +
        '<ul><li>One</li><li>Two</li></ul>' });
      App.apps.docs.open(doc.id);
      var beforeHref = location.href;
      var web = document.getElementById("web");
      if(web) web.click();
      await wait(120);
      out.linkStayed = location.href === beforeHref;
      var anchor = document.getElementById("anchor2");
      if(anchor) anchor.click();
      out.anchorStayed = location.href === beforeHref;
      var fileLink = document.getElementById("file");
      if(fileLink) fileLink.click();
      out.fileMessage = (document.getElementById("toast").textContent || "").indexOf("not safe") !== -1;
      var ext = await window.desktop.openExternal("https://example.com/quartet");
      out.openExternal = !!(ext && ext.ok === true && ext.opened === false);

      var canvas = document.createElement("canvas");
      canvas.width = 4000;
      canvas.height = 3000;
      var ctx = canvas.getContext("2d");
      var grad = ctx.createLinearGradient(0, 0, 4000, 3000);
      grad.addColorStop(0, "#c43e1c");
      grad.addColorStop(1, "#2b579a");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 4000, 3000);
      var big = canvas.toDataURL("image/jpeg", 0.92);
      out.bigSourceKb = Math.round(big.length * 2 / 1024);
      var fitted = await App.apps.docs.insertImageDataUrl(big, "12mp.jpg");
      out.imageInserted = !!fitted;
      out.imageStoredKb = fitted ? Math.round(fitted.stored / 1024) : 0;
      out.imageEdge = fitted ? Math.max(fitted.width, fitted.height) : 99999;
      out.meter = App.apps.docs.imageBytes() > 0;
      var savedDoc = App.Files.get(doc.id) || {};
      out.docBytes = savedDoc.html ? savedDoc.html.length : 0;
      out.docUnder = out.docBytes < 1.5 * 1024 * 1024;

      function focusCell(rowIndex, cellIndex){
        var table = document.querySelector("#doc-body table");
        if(!table || !table.rows[rowIndex] || !table.rows[rowIndex].cells[cellIndex]) return false;
        var cell = table.rows[rowIndex].cells[cellIndex];
        var range = document.createRange();
        range.selectNodeContents(cell);
        var sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        return true;
      }
      var table = document.querySelector("#doc-body table");
      var beforeRows = table.rows.length;
      focusCell(1, 0);
      await App.apps.docs.tableCommand("row-add");
      focusCell(2, 0);
      await App.apps.docs.tableCommand("row-add");
      table = document.querySelector("#doc-body table");
      out.rowsAdded = table.rows.length - beforeRows === 2;
      focusCell(0, 0);
      await App.apps.docs.tableCommand("col-del");
      out.colsAfter = table.rows[0].cells.length;
      App.apps.docs.tableUndo();
      focusCell(1, 0);
      table = document.querySelector("#doc-body table");
      var row = table.rows[1];
      var range2 = document.createRange();
      range2.setStart(row.cells[0], 0);
      range2.setEnd(row.cells[1], row.cells[1].childNodes.length);
      var sel2 = window.getSelection();
      sel2.removeAllRanges();
      sel2.addRange(range2);
      await App.apps.docs.tableCommand("merge");
      table = document.querySelector("#doc-body table");
      out.merged = table.rows[1].cells.length === 1 && table.rows[1].cells[0].colSpan === 2;
      focusCell(0, 0);
      await App.apps.docs.tableCommand("header");
      out.headerOff = !document.querySelector("#doc-body table th");
      focusCell(0, 0);
      await App.apps.docs.tableCommand("header");
      out.headerOn = !!document.querySelector("#doc-body table th");
      var undos = 0;
      while(undos < 20 && App.apps.docs.tableUndo()) undos++;
      out.undoSteps = undos;
      out.backToStart = document.querySelector("#doc-body table").rows.length === beforeRows;

      var exportTable = document.createElement("table");
      exportTable.innerHTML = '<tbody><tr><th style="background:#ffeecc">Head</th><th>Two</th></tr>' +
        '<tr><td colspan="2">Wide</td></tr></tbody>';
      document.getElementById("doc-body").appendChild(exportTable);
      App.apps.docs.page({ header: "Smoke header", footer: "Smoke footer", numbers: true, margins: "normal" });
      var parts = await App.apps.docs.docxParts();
      var map = {};
      parts.forEach(function(p){ map[p.name] = p.data; });
      var xml = map["word/document.xml"] || "";
      out.docxParts = !!map["word/styles.xml"] && !!map["word/_rels/document.xml.rels"];
      out.docxSect = xml.indexOf('w:pgSz w:w="11906"') !== -1 && xml.indexOf('w:pgMar w:top="1296"') !== -1;
      out.docxHeader = !!map["word/header1.xml"] && xml.indexOf("w:headerReference") !== -1;
      out.docxFooter = !!map["word/footer1.xml"] && xml.indexOf("w:footerReference") !== -1;
      out.docxTable = xml.indexOf("<w:tblBorders>") !== -1 && xml.indexOf("<w:tblHeader/>") !== -1 &&
        xml.indexOf('<w:gridSpan w:val="2"/>') !== -1 && xml.indexOf('w:fill="FFEECC"') !== -1;
      out.docxLists = xml.indexOf("<w:numPr>") !== -1 && !!map["word/numbering.xml"];
      out.docxImages = xml.indexOf("<wp:extent") !== -1 && Object.keys(map).some(function(n){ return n.indexOf("word/media/") === 0; });
      var bytes = await App.apps.docs.docxBlob();
      out.docxBytes = bytes.length;
      var bin = "";
      for(var bi = 0; bi < bytes.length; bi += 0x8000){
        bin += String.fromCharCode.apply(null, bytes.subarray(bi, bi + 0x8000));
      }
      out.docxData = btoa(bin);

      var importedParts = {
        "word/document.xml": '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
          'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
          'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ' +
          'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><w:body>' +
          '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Imported</w:t></w:r></w:p>' +
          '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Bold</w:t></w:r></w:p>' +
          '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Item</w:t></w:r></w:p>' +
          '<w:tbl><w:tr><w:trPr><w:tblHeader/></w:trPr><w:tc><w:p><w:r><w:t>H</w:t></w:r></w:p></w:tc></w:tr>' +
          '<w:tr><w:tc><w:p><w:r><w:t>V</w:t></w:r></w:p></w:tc></w:tr></w:tbl>' +
          '<w:p><w:r><w:drawing><wp:inline><wp:extent cx="914400" cy="914400"/>' +
          '<wp:docPr id="1" name="Pic" descr="Pic"/><a:graphic><a:graphicData><a:blip r:embed="rIdImg1"/>' +
          '</a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p></w:body></w:document>',
        "word/_rels/document.xml.rels": '<Relationships><Relationship Id="rIdImg1" Target="media/image1.png"/></Relationships>',
        "word/numbering.xml": '<w:numbering><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0">' +
          '<w:numFmt w:val="decimal"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>'
      };
      var imported = await App.apps.docs.importDocx(importedParts, { "word/media/image1.png": png }, "smoke.docx", 0);
      await wait(120);
      var importedHtml = document.getElementById("doc-body").innerHTML;
      out.imported = App.apps.docs.active() === imported.id;
      out.importHeading = importedHtml.indexOf("<h1>Imported</h1>") !== -1;
      out.importBold = importedHtml.indexOf("<b>Bold</b>") !== -1;
      out.importList = importedHtml.indexOf("<ol><li>Item</li></ol>") !== -1;
      out.importTable = importedHtml.indexOf("<th") !== -1 && importedHtml.indexOf("<td") !== -1;
      out.importImage = importedHtml.indexOf("<img") !== -1 && importedHtml.indexOf("data:image/") !== -1;

      var findOne = App.Files.create("doc", "__smoke find one", { html: "<p>cat category API api</p>" });
      var findTwo = App.Files.create("doc", "__smoke find two", { html: "<p>cat</p>" });
      App.apps.docs.open(findOne.id);
      var findInput = document.getElementById("find-input");
      var findCase = document.getElementById("find-case");
      var findWord = document.getElementById("find-word");
      var findScope = document.getElementById("find-scope");
      findInput.value = "cat";
      findWord.checked = true;
      findInput.dispatchEvent(new Event("input", { bubbles: true }));
      out.wholeWord = document.getElementById("find-count").textContent === "1 of 1";
      findWord.checked = false;
      findCase.checked = true;
      findInput.value = "API";
      findInput.dispatchEvent(new Event("input", { bubbles: true }));
      out.matchCase = document.getElementById("find-count").textContent === "1 of 1";
      findCase.checked = false;
      findInput.value = "cat";
      findScope.value = "all";
      findScope.dispatchEvent(new Event("change", { bubbles: true }));
      out.allResults = document.querySelectorAll("#find-results .find-result").length;
      var result = document.querySelector("#find-results .find-result");
      var resultName = result && result.querySelector("strong") ? result.querySelector("strong").textContent : "";
      if(result) result.click();
      await wait(120);
      out.jumpFile = !!resultName && document.getElementById("doc-name").value === resultName;
      out.jumpSelected = window.getSelection().toString() === "cat";

      App.Files.remove(doc.id);
      App.Files.remove(imported.id);
      App.Files.remove(findOne.id);
      App.Files.remove(findTwo.id);
      document.getElementById("docs-back").click();
      return out;
    })()`);
  } catch(e){
    console.log("SMOKE_DOCS_FAIL " + (e && e.stack ? e.stack : e));
  }
  if(docs && docs.docxData){
    try {
      fs.writeFileSync(path.join(app.getPath("userData"), "__smoke.docx"),
        Buffer.from(docs.docxData, "base64"));
    } catch(e){}
    delete docs.docxData;
  }
  console.log("SMOKE_DOCS " + JSON.stringify(docs));

  /* Undo/redo, a grid that grows, and an automatic backup written to disk. */
  let growth = null;
  try {
    growth = await win.webContents.executeJavaScript(`(async function(){
      var out = {};
      var book = App.Files.create("sheet", "__smoke grow", { active: 0, tabs: [{ name: "S1", cells: { A1: "1" }, style: {}, charts: [], rules: [] }] });
      App.apps.sheets.open(book.id);
      out.before = document.querySelectorAll("#sheet tbody td").length;
      App.apps.sheets.grow(20, 3);
      out.after = document.querySelectorAll("#sheet tbody td").length;
      out.dims = App.apps.sheets.dims().rows + "x" + App.apps.sheets.dims().cols;

      var fx = document.getElementById("fx-input");
      fx.value = "42";
      fx.dispatchEvent(new Event("input", { bubbles: true }));
      App.apps.sheets.commit();
      var cell = function(){ return document.querySelector('#sheet td[data-r="0"][data-c="0"]').textContent; };
      out.edited = cell();
      App.history.undo("sheets");
      out.undone = cell();
      App.history.redo("sheets");
      out.redone = cell();

      var tmp = App.Files.create("doc", "__smoke undo file", { html: "<p>x</p>" });
      App.Files.remove(tmp.id);
      out.goneAfterRemove = App.Files.all().filter(function(f){ return f.id === tmp.id; }).length;
      App.history.undo("files");
      out.backAfterUndo = App.Files.all().filter(function(f){ return f.id === tmp.id; }).length;
      App.Files.remove(tmp.id);
      App.Files.remove(book.id);

      /* Inserting a row must move cells, rewrite formulas and shift rules. */
      var sheet2 = App.Files.create("sheet", "__smoke struct", { active: 0, rows: 10, cols: 5, tabs: [{ name: "S1",
        cells: { A1: "5", A2: "6", B3: "=A2*2" }, style: {}, charts: [],
        rules: [{ type: "gt", a: 1, color: "#ff0000", r1: 1, c1: 0, r2: 2, c2: 0 }] }] });
      App.apps.sheets.open(sheet2.id);
      document.querySelector('#sheet th.rowhead[data-row="1"]').dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      var struct = document.getElementById("sheet-struct");
      struct.value = "insert-row";
      struct.dispatchEvent(new Event("change", { bubbles: true }));
      out.structRows = App.apps.sheets.dims().rows;
      out.structCell = (document.querySelector('#sheet td[data-r="3"][data-c="1"]') || {}).textContent;
      var ruleCell = document.querySelector('#sheet td[data-r="2"][data-c="0"]');
      out.structRule = ruleCell ? getComputedStyle(ruleCell).backgroundColor : "";
      App.history.undo("sheets");
      out.structUndoRows = App.apps.sheets.dims().rows;
      out.structUndoCell = (document.querySelector('#sheet td[data-r="2"][data-c="1"]') || {}).textContent;
      App.Files.remove(sheet2.id);

      var saved = await App.backup.now();
      var list = await App.backup.list();
      out.backupOk = !!(saved && saved.ok);
      out.backupCount = list.length;
      out.backupName = list.length ? /^quartet-.*\.json$/.test(list[0].name) : false;
      for(var i = 0; i < 8; i++) await App.backup.now();
      out.backupKept = (await App.backup.list()).length;
      return out;
    })()`);
  } catch(e){
    console.log("SMOKE_GROWTH_FAIL " + (e && e.stack ? e.stack : e));
  }
  console.log("SMOKE_GROWTH " + JSON.stringify(growth));

  /* Connectors: a credential is written, read back redacted and cleared. The
     smoke run uses its own connector file, so no real credential is touched. */
  /* Prove a legacy plaintext file is migrated before the connector UI runs. */
  let migration = null;
  try {
    fs.mkdirSync(path.dirname(CONNECTOR_FILE), { recursive: true });
    const legacy = { discord: { mode: "bot", token: "legacy-smoke-token-1234567890", label: "legacy" } };
    fs.writeFileSync(CONNECTOR_FILE, JSON.stringify(legacy), { encoding: "utf8", mode: 0o600 });
    const read = readConnectors();
    const raw = fs.readFileSync(CONNECTOR_FILE, "utf8");
    migration = {
      read: !!(read.discord && read.discord.token === legacy.discord.token),
      encrypted: raw.indexOf(CONNECTOR_STORE) !== -1 && raw.indexOf(legacy.discord.token) === -1
    };
    fs.unlinkSync(CONNECTOR_FILE);
  } catch(e){
    migration = { read: false, encrypted: false, error: String((e && e.message) || e).slice(0, 120) };
  }
  console.log("SMOKE_CONNECTORS_MIGRATION " + JSON.stringify(migration));

  let connectors = null;
  try {
    connectors = await win.webContents.executeJavaScript(`(async function(){
      var out = {};
      var c = window.desktop && window.desktop.connectors;
      out.desktopApi = !!c;
      if(!c) return out;
      await c.clear();
      out.noCred = (await c.send({ content: "smoke" })).ok === false;
      var view = document.getElementById("view-connect");
      document.querySelectorAll(".view").forEach(function(v){ v.classList.toggle("active", v === view); });
      App.Connectors.show();
      await new Promise(function(done){ setTimeout(done, 120); });
      out.view = !!(view && view.classList.contains("active"));
      out.tokenField = !!document.getElementById("connect-token");
      out.emptyState = document.getElementById("connect-state").textContent;
      var saved = await c.save({ mode: "bot", token: "smoke-token-1234567890abcdef", label: "__smoke" });
      out.saved = !!(saved && saved.configured === true);
      var read = await c.read();
      out.redacted = JSON.stringify(read).indexOf("smoke-token-1234567890abcdef") === -1;
      out.hasSecret = read.hasSecret === true && read.mode === "bot";
      return out;
    })()`);
  } catch(e){
    console.log("SMOKE_CONNECTORS_FAIL " + (e && e.stack ? e.stack : e));
  }
  if(connectors && connectors.saved){
    try {
      const raw = fs.readFileSync(CONNECTOR_FILE, "utf8");
      connectors.encrypted = raw.indexOf(CONNECTOR_STORE) !== -1 &&
        raw.indexOf("smoke-token-1234567890abcdef") === -1;
    } catch(e){ connectors.encrypted = false; }
    try {
      connectors.cleared = (await win.webContents.executeJavaScript(
        "(async function(){ await window.desktop.connectors.clear(); return (await window.desktop.connectors.read()).configured === false; })()"
      )) === true;
    } catch(e){ connectors.cleared = false; }
  }
  console.log("SMOKE_CONNECTORS " + JSON.stringify(connectors));

  /* A packaged two-launch check: the child uses its own scratch profile, so
     the plaintext seed and both encrypted reads happen outside this process. */
  const connectorRestart = await runConnectorRestartCheck();

  /* The SMTP connector: validation, a redacted read-back, a clean forget and a
     real send against a loopback SMTP server that speaks just enough protocol to
     prove the client's EHLO/AUTH/MAIL/RCPT/DATA sequence. Nothing leaves this
     machine and no real account is touched. */
  let mail = null;
  const smtpInbox = [];
  const smtpServer = net.createServer(socket => {
    let buffer = "", collecting = false, message = "";
    socket.setEncoding("utf8");
    socket.write("220 smoke.local ESMTP\r\n");
    socket.on("data", chunk => {
      buffer += chunk;
      let at;
      while((at = buffer.indexOf("\r\n")) >= 0){
        const line = buffer.slice(0, at);
        buffer = buffer.slice(at + 2);
        if(collecting){
          if(line === "."){
            collecting = false;
            smtpInbox.push(message);
            message = "";
            socket.write("250 queued\r\n");
          } else message += line + "\n";
          continue;
        }
        const verb = line.split(" ")[0].toUpperCase();
        if(verb === "EHLO") socket.write("250-smoke.local\r\n250 AUTH PLAIN LOGIN\r\n");
        else if(verb === "AUTH") socket.write("235 ok\r\n");
        else if(verb === "DATA"){ collecting = true; socket.write("354 go\r\n"); }
        else if(verb === "QUIT"){ socket.write("221 bye\r\n"); socket.end(); }
        else socket.write("250 ok\r\n");
      }
    });
    socket.on("error", () => {});
  });
  try {
    await new Promise(resolve => smtpServer.listen(0, "127.0.0.1", resolve));
    const smtpPort = smtpServer.address().port;
    mail = await win.webContents.executeJavaScript(`(async function(){
      var out = {};
      var c = window.desktop && window.desktop.mail;
      out.desktopApi = !!c;
      if(!c) return out;
      out.noCred = (await c.read()).configured === false;
      var bad = await c.save({ host: "", port: 0, from: "nope" });
      out.rejected = !!bad && bad.ok === false;
      var saved = await c.save({ host: "127.0.0.1", port: ${smtpPort}, security: "none",
        user: "smoke@example.com", pass: "secret", from: "smoke@example.com" });
      out.saved = !!saved && saved.configured === true;
      out.redacted = !!saved && saved.pass === undefined && saved.hasSecret === true;
      out.host = saved ? saved.host : "";
      out.readBack = (await c.read()).configured === true;
      var sent = await c.send({ to: "inbox@example.com", subject: "Smoke test", body: "Hello from the smoke run" });
      out.sent = !!sent && sent.ok === true && sent.accepted === 1;
      var cleared = await c.clear();
      out.cleared = !!cleared && cleared.ok === true;
      out.gone = (await c.read()).configured === false;
      return out;
    })()`);
  } catch(e){
    console.log("SMOKE_MAIL_FAIL " + (e && e.stack ? e.stack : e));
  }
  try { smtpServer.close(); } catch(e){}
  if(mail){
    mail.delivered = smtpInbox.length === 1;
    mail.deliveredMessage = smtpInbox.length === 1 &&
      /Subject: Smoke test/.test(smtpInbox[0]) &&
      /Content-Transfer-Encoding: base64/.test(smtpInbox[0]);
  }
  console.log("SMOKE_MAIL " + JSON.stringify(mail));

  /* Photos: Fabric loaded, an image opened, text added, an adjustment applied
     and a real PNG produced. */
  let photos = null;
  try {
    photos = await win.webContents.executeJavaScript(`(async function(){
      var out = {};
      window.__photoErrors = [];
      window.addEventListener("error", function(e){ window.__photoErrors.push(String(e.error && e.error.stack || e.message)); });
      out.fabric = !!(window.fabric && window.fabric.Canvas);
      var view = document.getElementById("view-photos");
      document.querySelectorAll(".view").forEach(function(v){ v.classList.toggle("active", v === view); });
      App.apps.photos.show();
      var c = document.createElement("canvas");
      c.width = 64; c.height = 48;
      var ctx = c.getContext("2d");
      ctx.fillStyle = "#3366cc";
      ctx.fillRect(0, 0, 64, 48);
      await App.apps.photos.openDataURL(c.toDataURL("image/png"), "smoke.png");
      var size = App.apps.photos.size();
      out.size = size.width + "x" + size.height;
      out.opened = size.width === 64 && size.height === 48;
      App.apps.photos.addText("Smoke");
      out.objects = App.apps.photos.objects();
      out.adjusted = App.apps.photos.adjust("brightness", 0.25);
      var png = App.apps.photos.exportDataURL("png");
      out.bytes = png ? png.length : 0;
      out.png = !!png && png.indexOf("data:image/png") === 0;
      out.twoX = (App.apps.photos.exportDataURL("png", 1, 2) || "").length > out.bytes;
      out.undo = App.history.canUndo(App.apps.photos.scope());
      App.apps.photos.setCropRatio("1:1");
      out.cropRatio = App.apps.photos.cropRatio() === 1;
      App.apps.photos.setCropRatio("free");
      out.ratioCleared = App.apps.photos.cropRatio() === 0;
      out.preset = App.apps.photos.applyPreset("warm");
      out.curves = App.apps.photos.applySCurve();
      out.levels = App.apps.photos.setLevel("black", 8);
      var curvePng = App.apps.photos.exportDataURL("png");
      out.curveBytes = curvePng ? curvePng.length : 0;
      out.arrow = !!App.apps.photos.addArrow();
      out.badge = !!App.apps.photos.addBadge();
      out.redacted = await App.apps.photos.redactRegion(4, 4, 24, 18);
      out.objects2 = App.apps.photos.objects();
      out.tabs = App.apps.photos.tabCount();
      await App.apps.photos.openDataURL(c.toDataURL("image/png"), "second.png");
      out.tabs2 = App.apps.photos.tabCount();
      var tabButtons = document.querySelectorAll(".photo-tab");
      out.tabButtons = tabButtons.length;
      if(tabButtons.length > 1) tabButtons[0].click();
      await new Promise(function(done){ setTimeout(done, 600); });
      out.backToFirst = App.apps.photos.size().width === 64 && App.apps.photos.objects() >= 5;
      out.saved = await App.apps.photos.saveProject();
      var projects = await App.apps.photos.projects();
      out.projects = projects.length;
      out.reopened = !!(projects.length && await App.apps.photos.openProject(projects[0].id));
      var after = App.apps.photos.size();
      out.reopenedSize = after.width + "x" + after.height;
      out.reopenedObjects = App.apps.photos.objects();
      out.curvesRestored = !!(App.apps.photos.curves() && App.apps.photos.curves().rgb);
      out.resized = App.apps.photos.resizeCanvas(80, 60) && App.apps.photos.size().width === 80;
      out.resizeBack = App.apps.photos.reResize() && App.apps.photos.size().width === 64;
      document.querySelector('.photo-tool[data-tool="crop"]').click();
      App.apps.photos.crop();
      out.cropChanged = App.apps.photos.size().width < 64;
      out.cropBack = App.apps.photos.reCrop() && App.apps.photos.size().width === 64;
      App.apps.photos.selectAll();
      out.grouped = !!App.apps.photos.groupSelection();
      out.groupedObjects = App.apps.photos.objects();
      out.blend = App.apps.photos.setBlend("multiply") && App.apps.photos.blend();
      out.mask = App.apps.photos.toggleMask() && App.apps.photos.masked();
      out.savedGroup = await App.apps.photos.saveProject();
      var groupedProjects = await App.apps.photos.projects();
      out.reopenedGroup = !!(groupedProjects.length && await App.apps.photos.openProject(groupedProjects[0].id));
      out.reopenedMask = App.apps.photos.objects() === 1;
      out.stage = Math.round(document.querySelector(".photo-stage").getBoundingClientRect().height);
      out.inspector = Math.round(document.querySelector(".photo-inspector").getBoundingClientRect().width);
      out.errors = window.__photoErrors;
      return out;
    })()`);
  } catch(e){
    console.log("SMOKE_PHOTOS_FAIL " + (e && e.stack ? e.stack : e));
  }
  console.log("SMOKE_PHOTOS " + JSON.stringify(photos));

  /* Photo retention: an eleventh save reports the candidates instead of
     deleting them, and a pinned project is never offered for pruning. */
  let retention = null;
  try {
    retention = await win.webContents.executeJavaScript(`(async function(){
      var out = {};
      var api = window.desktop.photos;
      var ids = [];
      var last = null;
      for(var i = 0; i < 11; i++){
        var id = "pretain" + i;
        ids.push(id);
        last = await api.save(id, { app:"quartet-photo", name:"Retention " + i,
          w:8, h:8, canvas:{ objects:[] }, savedAt: Date.now() + i });
      }
      var afterEleven = await api.list();
      out.needsPrune = !!last && last.needsPrune === true;
      out.countAfterEleven = afterEleven.filter(function(p){ return ids.indexOf(p.id) >= 0; }).length;
      var pinned = await api.pin(ids[0], true);
      out.pinned = !!(pinned && pinned.ok && pinned.pinned);
      var pinnedLast = await api.save(ids[1], { app:"quartet-photo", name:"Retention 1",
        w:8, h:8, canvas:{ objects:[] }, savedAt: Date.now() + 20 });
      out.pinnedSafe = !!pinnedLast && !pinnedLast.prune.some(function(p){ return p.id === ids[0]; });
      var pruned = await api.prune((pinnedLast && pinnedLast.prune || []).map(function(p){ return p.id; }));
      var afterPrune = await api.list();
      out.pruneRemoved = pruned.removed;
      out.pinnedStillThere = afterPrune.some(function(p){ return p.id === ids[0] && p.pinned; });
      for(var j = 0; j < ids.length; j++) await api.remove(ids[j]);
      return out;
    })()`);
  } catch(e){
    console.log("SMOKE_PHOTO_RETENTION_FAIL " + (e && e.stack ? e.stack : e));
  }
  console.log("SMOKE_PHOTO_RETENTION " + JSON.stringify(retention));

  if(process.env.QUARTET_PHOTO_PERF){
    let perf = null;
    try {
      perf = await win.webContents.executeJavaScript(`(async function(){
        var out = {};
        var source = document.createElement("canvas");
        source.width = 6000;
        source.height = 4000;
        var ctx = source.getContext("2d");
        var grad = ctx.createLinearGradient(0, 0, 6000, 4000);
        grad.addColorStop(0, "#1b2b4b");
        grad.addColorStop(1, "#c43e1c");
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, 6000, 4000);
        var url = source.toDataURL("image/jpeg", 0.82);
        var started = performance.now();
        await App.apps.photos.openDataURL(url, "24mp.jpg");
        out.openMs = Math.round((performance.now() - started) * 10) / 10;
        out.proxy = App.apps.photos.size().width + "x" + App.apps.photos.size().height;
        out.brushMs = App.apps.photos.brushStrokeProbe();
        started = performance.now();
        var exported = App.apps.photos.exportDataURL("jpeg", 0.9, "native");
        out.exportMs = Math.round((performance.now() - started) * 10) / 10;
        out.exportBytes = exported ? exported.length : 0;
        out.full = await new Promise(function(resolve){
          var img = new Image();
          img.onload = function(){ resolve(img.naturalWidth + "x" + img.naturalHeight); };
          img.onerror = function(){ resolve("unreadable"); };
          img.src = exported;
        });
        return out;
      })()`);
    } catch(e){ console.log("SMOKE_PHOTOS_PERF_FAIL " + (e && e.stack ? e.stack : e)); }
    console.log("SMOKE_PHOTOS_PERF " + JSON.stringify(perf));
  }

  /* Exercise the cross-app hand-off: make a workbook here, ask the shell to
     open it in a Sheets window, then read that window back. */
  let handoff = null;
  try {
    const id = await win.webContents.executeJavaScript(
      'App.Files.create("sheet", "__smoke sheet", { active:0, tabs:[{ name:"Sheet1", cells:{ A1:"7" }, style:{}, charts:[] }] }).id');
    await win.webContents.executeJavaScript("window.desktop.openApp('sheets', " + JSON.stringify(id) + ")");
    /* One window: the hand-off must switch to the Sheets tab in this window. */
    for(let i = 0; i < 50 && !handoff; i++){
      await new Promise(resolve => setTimeout(resolve, 100));
      const state = await win.webContents.executeJavaScript(
        '({ active: (document.querySelector(".view.active") || {}).id, ' +
        'name: document.querySelector("#sheet-name").value, ' +
        'cell: (document.querySelector(\'#sheet td[data-r="0"][data-c="0"]\') || {}).textContent, ' +
        'title: document.title })');
      if(state.active === "view-sheets" && state.name === "__smoke sheet" && state.cell === "7"){
        handoff = state;
      }
    }
    await win.webContents.executeJavaScript(
      'App.Files.all().filter(f => f.name === "__smoke sheet").forEach(f => App.Files.remove(f.id))');
  } catch(e){
    console.log("SMOKE_HANDOFF_FAIL " + (e && e.stack ? e.stack : e));
  }
  console.log("SMOKE_HANDOFF " + JSON.stringify(handoff));

  /* A refused write must leave the indicator on "Not saved", warn once, and
     still let the open file be exported. The store is made to refuse ONLY the
     file payload, then allowed again so the click-to-retry path can be proven. */
  let save = null;
  try {
    save = await win.webContents.executeJavaScript(`(async function(){
      var out = {};
      var native = Storage.prototype.setItem;
      var toastEl = document.getElementById("toast");
      var toasts = 0;
      var lastToast = "";
      var observer = new MutationObserver(function(){
        var text = String(toastEl.textContent);
        if(text.indexOf("storage is full") !== -1 && text !== lastToast){
          toasts++;
          lastToast = text;
        }
      });
      observer.observe(toastEl, { childList: true, characterData: true, subtree: true });

      var book = App.Files.create("sheet", "__smoke full", { active: 0,
        tabs: [{ name: "S1", cells: { A1: "one" }, style: {}, charts: [], rules: [] }] });
      App.apps.sheets.open(book.id);

      var fx = document.getElementById("fx-input");
      var type = function(value){
        fx.value = value;
        fx.dispatchEvent(new Event("input", { bubbles: true }));
        App.apps.sheets.commit();
      };
      var wait = function(ms){ return new Promise(function(done){ setTimeout(done, ms); }); };

      Storage.prototype.setItem = function(key, value){
        if(String(key).indexOf("quartet.file.") === 0){
          throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
        }
        return native.apply(this, arguments);
      };

      type("two");
      await wait(900);
      var indicator = document.getElementById("sheet-saved");
      out.indicator = indicator.textContent;
      out.failed = indicator.classList.contains("save-failed");
      out.toastsFirst = toasts;

      type("three");
      await wait(900);
      out.toastsSecond = toasts;

      var bytes = App.apps.sheets.xlsxBuild();
      out.exportBytes = bytes ? bytes.length : 0;

      Storage.prototype.setItem = native;
      indicator.click();
      await wait(900);
      out.retried = indicator.textContent;
      var back = App.Files.get(book.id) || {};
      out.retrySaved = back.tabs ? back.tabs[0].cells.A1 : "";
      observer.disconnect();
      App.Files.remove(book.id);
      return out;
    })()`);
  } catch(e){
    console.log("SMOKE_SAVE_FAIL " + (e && e.stack ? e.stack : e));
  }
  console.log("SMOKE_SAVE " + JSON.stringify(save));

  /* Keyboard baseline: every button has a name, the theme group reports its
     pressed state, and a modal traps Tab and returns focus to its opener. */
  let a11y = null;
  try {
    a11y = await win.webContents.executeJavaScript(`(async function(){
      var out = {};
      var unnamed = [];
      Array.prototype.forEach.call(document.querySelectorAll("button"), function(b){
        var name = b.getAttribute("aria-label") || b.getAttribute("aria-labelledby") ||
          b.getAttribute("title") || (b.textContent || "").trim();
        if(!name) unnamed.push(b.id || b.className || b.tagName);
      });
      out.buttons = document.querySelectorAll("button").length;
      out.unnamed = unnamed.slice(0, 5);
      out.themePressed = Array.prototype.every.call(document.querySelectorAll("button[data-theme-pref]"), function(b){
        return b.getAttribute("aria-pressed") === "true" || b.getAttribute("aria-pressed") === "false";
      });

      /* Single-app windows hide the rail and the smoke run has switched views,
         so use the first control that is actually visible right now. */
      var opener = Array.prototype.filter.call(
        document.querySelectorAll("button, input, select, textarea, [tabindex='0']"),
        function(el){ return el.offsetParent !== null && !el.disabled && el.tabIndex >= 0; }
      )[0];
      out.opener = !!opener;
      if(opener) opener.focus();
      var pending = App.ui.ask({ title: "Smoke a11y", label: "Name", value: "x" });
      await new Promise(function(done){ setTimeout(done, 80); });
      var wrap = document.querySelector(".modal-wrap");
      out.opened = !!wrap && wrap.contains(document.activeElement);
      out.labelled = !!(wrap && wrap.querySelector(".modal").getAttribute("aria-label") === "Smoke a11y");
      var list = wrap ? Array.prototype.filter.call(wrap.querySelectorAll("button, input"), function(el){
        return !el.disabled && el.offsetParent !== null;
      }) : [];
      var first = list[0], last = list[list.length - 1];
      last.focus();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
      out.trappedForward = document.activeElement === first;
      first.focus();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true }));
      out.trappedBack = document.activeElement === last;
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await pending;
      out.closed = !document.querySelector(".modal-wrap");
      out.restored = !!opener && document.activeElement === opener;

      /* A file card opens from the keyboard, not just the mouse. */
      var doc = App.Files.create("doc", "__smoke a11y card", { html: "<p>card</p>" });
      App.apps.docs.show();
      var card = Array.prototype.filter.call(document.querySelectorAll("#docs-files .file-card"), function(el){
        return (el.getAttribute("aria-label") || "").indexOf("__smoke a11y card") !== -1;
      })[0];
      out.card = !!card;
      if(card){
        card.focus();
        card.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        out.cardOpened = App.apps.docs.active() === doc.id;
        if(out.cardOpened) document.getElementById("docs-back").click();
      }
      App.Files.remove(doc.id);
      App.apps.docs.show();
      return out;
    })()`);
  } catch(e){
    console.log("SMOKE_A11Y_FAIL " + (e && e.stack ? e.stack : e));
  }
  console.log("SMOKE_A11Y " + JSON.stringify(a11y));

  /* The File backstage storage meter: it matches the stored keys, warns at 80%,
     and recovers when space is freed while the pane is open. */
  let quota = null;
  try {
    quota = await win.webContents.executeJavaScript(`(async function(){
      var out = {};
      var doc = App.Files.create("doc", "__smoke quota", { html: "<p>" + new Array(800).join("x") + "</p>" });
      App.backstage.open();
      var nav = Array.prototype.filter.call(document.querySelectorAll("#bs-nav button"), function(b){
        return b.textContent === "Storage";
      })[0];
      out.nav = !!nav;
      if(nav) nav.click();
      await new Promise(function(done){ setTimeout(done, 100); });
      var text = document.getElementById("bs-storage-text");
      var fill = document.getElementById("bs-storage-fill");
      out.text = text ? text.textContent : "";
      out.width = fill ? parseInt(fill.style.width, 10) || 0 : 0;
      out.largest = document.querySelectorAll("#bs-largest .bs-largest-row").length >= 1;

      var key = "quartet.__smoke.fill";
      var big = new Array(2150001).join("x");
      var wrote = true;
      try { localStorage.setItem(key, big); } catch(e){ wrote = false; }
      out.wrote = wrote;
      await new Promise(function(done){ setTimeout(done, 1500); });
      var warn = document.getElementById("bs-storage-warn");
      out.warn = !!warn && !warn.hidden;
      out.pct = fill ? parseInt(fill.style.width, 10) || 0 : 0;
      var bytes = 0;
      for(var i = 0; i < localStorage.length; i++){
        var k = localStorage.key(i);
        if(k && k.indexOf("quartet.") === 0) bytes += (k.length + (localStorage.getItem(k) || "").length) * 2;
      }
      out.sumMatch = !!text && text.textContent.indexOf((bytes / 1048576).toFixed(1) + " MB") === 0;

      localStorage.removeItem(key);
      await new Promise(function(done){ setTimeout(done, 1500); });
      out.warnCleared = !!warn && warn.hidden;
      out.widthAfter = fill ? parseInt(fill.style.width, 10) || 0 : 0;
      App.backstage.close();
      App.Files.remove(doc.id);
      return out;
    })()`);
  } catch(e){
    console.log("SMOKE_QUOTA_FAIL " + (e && e.stack ? e.stack : e));
  }
  console.log("SMOKE_QUOTA " + JSON.stringify(quota));

  /* The asset protocol must serve the app and refuse every escape attempt. */
  let containment = null;
  try {
    const status = async pathname => (await serveAsset(ROOT, "quartet://app" + pathname)).status;
    containment = {
      asset: await status("/js/theme-boot.js"),
      encoded: await status("/%2e%2e/Quartet%20Office-evil/x"),
      encodedBackslash: await status("/%2e%2e%5cQuartet%20Office-evil%5cx"),
      plain: await status("/../Quartet%20Office-evil/x"),
      missing: await status("/not-here.txt")
    };
  } catch(e){
    console.log("SMOKE_CONTAIN_FAIL " + (e && e.stack ? e.stack : e));
  }
  console.log("SMOKE_CONTAIN " + JSON.stringify(containment));

  /* The app window must not be navigable away from quartet://app. */
  let guard = null;
  try {
    guard = await win.webContents.executeJavaScript(`(async function(){
      var out = {};
      var before = location.href;
      try { location.href = "https://example.com/quartet-smoke"; } catch(e){}
      await new Promise(function(done){ setTimeout(done, 800); });
      out.stayed = location.href === before;
      out.scheme = location.protocol;
      out.ui = !!(document.querySelector(".app") && document.getElementById("view-docs"));
      out.bridge = !!(window.desktop && window.desktop.isDesktop);
      out.require = typeof require;
      var list = await window.desktop.backups.list();
      out.ipc = Array.isArray(list);
      return out;
    })()`);
  } catch(e){
    console.log("SMOKE_GUARD_FAIL " + (e && e.stack ? e.stack : e));
  }
  console.log("SMOKE_GUARD " + JSON.stringify(guard));

  /* The policy must be live and clean: nothing the app does may be refused, an
     inline script must be blocked, and `Function` must stay available for the
     Sheets formula engine. */
  let csp = null;
  try {
    csp = await win.webContents.executeJavaScript(`(async function(){
      var out = {};
      out.meta = !!document.querySelector('meta[http-equiv="Content-Security-Policy"]');
      out.before = (window.__cspViolations || []).slice();
      var s = document.createElement("script");
      s.textContent = "window.__inlineRan = true";
      document.head.appendChild(s);
      await new Promise(function(done){ setTimeout(done, 150); });
      out.inlineBlocked = window.__inlineRan !== true;
      out.after = (window.__cspViolations || []).slice();
      out.evalWorks = (function(){ try { return Function("return 1")() === 1; } catch(e){ return false; } })();
      return out;
    })()`);
  } catch(e){
    console.log("SMOKE_CSP_FAIL " + (e && e.stack ? e.stack : e));
  }
  console.log("SMOKE_CSP " + JSON.stringify(csp));

  /* The Sheets cards: import fidelity, undo for every write, validation and
     the export XML. The probe lives in desktop/smoke-sheets.js. */
  let sheetCards = null;
  try {
    const sheetProbe = require("./smoke-sheets");
    sheetCards = await win.webContents.executeJavaScript(sheetProbe);
  } catch(e){
    console.log("SMOKE_SHEETS_FAIL " + (e && e.stack ? e.stack : e));
  }
  if(sheetCards && sheetCards.xlsxData){
    try {
      fs.writeFileSync(path.join(app.getPath("userData"), "__smoke-sheets.xlsx"),
        Buffer.from(sheetCards.xlsxData, "base64"));
    } catch(e){}
    delete sheetCards.xlsxData;
  }
  console.log("SMOKE_SHEETS " + JSON.stringify(sheetCards));

  /* Sheets at its maximum size: time a full 400 x 60 open (grid build plus
     first paint) and one committed edit, and read a far row back. */
  let sheetPerf = null;
  try {
    sheetPerf = await win.webContents.executeJavaScript(`(async function(){
      var out = {};
      var cells = {};
      for(var r = 0; r < 400; r += 10){
        cells["A" + (r + 1)] = "Row " + (r + 1);
        cells["B" + (r + 1)] = String(r * 2);
      }
      cells.A400 = "Row 400";
      var book = App.Files.create("sheet", "__smoke perf", { active: 0, rows: 400, cols: 60,
        tabs: [{ name: "Perf", cells: cells, style: {}, charts: [], rules: [], merges: [], widths: {}, heights: {} }] });
      var t0 = performance.now();
      App.apps.sheets.open(book.id);
      var t1 = performance.now();
      out.openMs = Math.round((t1 - t0) * 10) / 10;
      out.cells = document.querySelectorAll("#sheet tbody td").length;
      var fx = document.getElementById("fx-input");
      fx.value = "12345";
      var t2 = performance.now();
      fx.dispatchEvent(new Event("input", { bubbles: true }));
      App.apps.sheets.commit();
      var t3 = performance.now();
      out.typeMs = Math.round((t3 - t2) * 10) / 10;
      var wrap = document.querySelector(".sheet-wrap");
      out.scrollEvents = 0;
      var countScroll = function(){ out.scrollEvents++; };
      wrap.addEventListener("scroll", countScroll);
      wrap.scrollTop = wrap.scrollHeight;
      var last = null;
      for(var attempt = 0; attempt < 40; attempt++){
        await new Promise(function(done){ setTimeout(done, 25); });
        last = document.querySelector('#sheet td[data-r="399"][data-c="0"]');
        if(last && last.textContent === "Row 400") break;
      }
      wrap.removeEventListener("scroll", countScroll);
      out.lastRow = last ? last.textContent : "";
      out.scrollTop = wrap.scrollTop;
      App.Files.remove(book.id);
      return out;
    })()`);
  } catch(e){
    console.log("SMOKE_PERF_FAIL " + (e && e.stack ? e.stack : e));
  }
  console.log("SMOKE_PERF " + JSON.stringify(sheetPerf));

  /* Slides: layout overrides, tables, PPTX timing and grouped import. */
  let slideCards = null;
  try {
    slideCards = await win.webContents.executeJavaScript(require("./smoke-slides"));
  } catch(e){
    console.log("SMOKE_SLIDES_FAIL " + (e && e.stack ? e.stack : e));
  }
  if(slideCards && slideCards.pptxData){
    try {
      fs.writeFileSync(path.join(app.getPath("userData"), "__smoke-slides.pptx"),
        Buffer.from(slideCards.pptxData, "base64"));
    } catch(e){}
    delete slideCards.pptxData;
  }
  console.log("SMOKE_SLIDES " + JSON.stringify(slideCards));

  /* Presenter view: the audience opens a second window and both follow the
     same build state. The probe leaves the smoke deck on slide one. */
  let presenter = null;
  if(slideCards && slideCards.deckId){
    try {
      await win.webContents.executeJavaScript(`(function(){
        var thumbs = document.querySelectorAll("#thumbs .thumb");
        if(thumbs[0]) thumbs[0].click();
        App.apps.slides.present();
      })()`);
      const pv = await waitForWindow("presenter", 5000);
      if(pv){
        if(pv.webContents.isLoading()) await new Promise(resolve => pv.webContents.once("did-finish-load", resolve));
        await new Promise(resolve => setTimeout(resolve, 700));
        const before = await pv.webContents.executeJavaScript(`(function(){
          return {
            title: (document.querySelector("#pv-current .pv-title") || {}).textContent || "",
            next: (document.querySelector("#pv-next .pv-title") || {}).textContent || "",
            notes: (document.getElementById("pv-notes") || {}).textContent || "",
            timer: (document.getElementById("pv-timer") || {}).textContent || "",
            counter: (document.getElementById("pv-counter") || {}).textContent || ""
          };
        })()`);
        await pv.webContents.executeJavaScript(`document.getElementById("pv-next-btn").click()`);
        await new Promise(resolve => setTimeout(resolve, 700));
        const after = await pv.webContents.executeJavaScript(`(function(){
          return {
            title: (document.querySelector("#pv-current .pv-title") || {}).textContent || "",
            notes: (document.getElementById("pv-notes") || {}).textContent || ""
          };
        })()`);
        const audience = await win.webContents.executeJavaScript(`(function(){
          return {
            title: (document.getElementById("present-title") || {}).textContent || "",
            slides: document.querySelectorAll("#present .slide").length,
            on: document.getElementById("present").classList.contains("on")
          };
        })()`);
        presenter = { before: before, after: after, audience: audience };
        await win.webContents.executeJavaScript(`App.apps.slides.stopPresent()`);
      }
    } catch(e){
      console.log("SMOKE_PRESENTER_FAIL " + (e && e.stack ? e.stack : e));
    }
  }
  console.log("SMOKE_PRESENTER " + JSON.stringify(presenter));

  /* PDF import: print a five-page fixture, point the picker at it, then let
     the renderer's PDF-pages button try the editable reader. A scan or an
     unreadable file must still fall back to Chromium's page images, so the
     probe accepts either result and checks the image path separately. */
  let pdfImport = null;
  if(slideCards && slideCards.deckId){
    let printWin = null;
    const fixture = path.join(app.getPath("userData"), "__smoke-pages.pdf");
    const fixtureHtml = path.join(app.getPath("userData"), "__smoke-pages.html");
    const realDialog = dialog.showOpenDialog;
    try {
      const sections = [1, 2, 3, 4, 5].map(n =>
        '<section><h1>Page ' + n + '</h1><p>Fixture page ' + n + '</p></section>').join("");
      fs.writeFileSync(fixtureHtml,
        '<!doctype html><meta charset="utf-8"><style>@page{size:A4;margin:0}' +
        'body{margin:0}section{height:297mm;box-sizing:border-box;padding:24mm;' +
        'page-break-after:always;font:16pt Arial}section:last-child{page-break-after:auto}' +
        'h1{font-size:36pt;margin:0 0 8mm}</style>' + sections, "utf8");
      printWin = new BrowserWindow({
        show: false,
        webPreferences: { offscreen: true, javascript: false, contextIsolation: true, nodeIntegration: false }
      });
      await printWin.loadFile(fixtureHtml);
      const pdf = await printWin.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true });
      fs.writeFileSync(fixture, pdf);
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [fixture] });
      await win.webContents.executeJavaScript(`document.getElementById("slide-import-pdf").click()`);
      let pages = 0;
      for(let attempt = 0; attempt < 100 && pages !== 5; attempt++){
        await new Promise(resolve => setTimeout(resolve, 200));
        pages = await win.webContents.executeJavaScript(`(function(){
          var id = App.apps.slides.active();
          var data = id ? App.Files.get(id) : null;
          return data && data.slides ? data.slides.length : 0;
        })()`);
      }
      const info = await win.webContents.executeJavaScript(`(function(){
        var id = App.apps.slides.active();
        var data = id ? App.Files.get(id) : null;
        var slides = data && data.slides ? data.slides : [];
        return {
          pages: slides.length,
          name: (App.Files.meta(id) || {}).name || "",
          text: slides.filter(function(s){ return String(s.title || "").trim() || String(s.body || "").trim(); }).length,
          fullBleed: slides.length > 0 && slides.every(function(s){ return s.images && s.images.length === 1 &&
            s.images[0].x === 0 && s.images[0].y === 0 && s.images[0].w === 100 && s.images[0].h === 100; }),
          blank: slides.length > 0 && slides.every(function(s){ return s.layout === "blank"; }),
          pngs: slides.length > 0 && slides.every(function(s){ return s.images && s.images[0] &&
            String(s.images[0].src).indexOf("data:image/png;base64,") === 0; })
        };
      })()`);
      const fallback = await win.webContents.executeJavaScript(`(function(){
        return window.desktop.pdf.importPages().then(function(res){
          var pages = res && res.pages ? res.pages : [];
          return {
            pages: pages.length,
            pngs: pages.length > 0 && pages.every(function(src){
              return String(src).indexOf("data:image/png;base64,") === 0;
            })
          };
        });
      })()`);
      pdfImport = Object.assign(info, {
        editable: info.text > 0,
        fallbackPages: fallback.pages,
        fallbackPngs: fallback.pngs
      });
    } catch(e){
      console.log("SMOKE_PDF_FAIL " + (e && e.stack ? e.stack : e));
    } finally {
      dialog.showOpenDialog = realDialog;
      try { if(printWin && !printWin.isDestroyed()) printWin.destroy(); } catch(e){}
      try { fs.unlinkSync(fixture); } catch(e){}
      try { fs.unlinkSync(fixtureHtml); } catch(e){}
    }
  }
  console.log("SMOKE_PDF " + JSON.stringify(pdfImport));

  const ok = result.app === "loaded" && result.desktop === true && result.store === true &&
    result.apps === "docs,photos,sheets,slides" &&
    !!save && save.indicator.indexOf("Not saved") === 0 && save.failed === true &&
    save.toastsFirst === 1 && save.toastsSecond === 1 && save.exportBytes > 1000 &&
    save.retried === "Saved" && save.retrySaved === "three" &&
    !!a11y && a11y.buttons > 0 && a11y.unnamed.length === 0 && a11y.themePressed === true &&
    a11y.opened === true && a11y.labelled === true &&
    a11y.trappedForward === true && a11y.trappedBack === true &&
    a11y.closed === true && a11y.opener === true && a11y.restored === true &&
    a11y.card === true && a11y.cardOpened === true &&
    !!quota && quota.nav === true && /of 5 MB used/.test(quota.text) &&
    quota.largest === true && quota.wrote === true && quota.sumMatch === true &&
    quota.warn === true && quota.pct >= 80 && quota.warnCleared === true && quota.widthAfter < 80 &&
    !!containment && containment.asset === 200 && containment.missing === 404 &&
    containment.encoded === 403 && containment.encodedBackslash === 403 && containment.plain === 403 &&
    !!guard && guard.stayed === true && guard.scheme === "quartet:" && guard.ui === true &&
    guard.bridge === true && guard.require === "undefined" && guard.ipc === true &&
    !!csp && csp.meta === true && Array.isArray(csp.before) && csp.before.length === 0 &&
    csp.inlineBlocked === true && csp.after.length === csp.before.length + 1 &&
    csp.evalWorks === true &&
    !!handoff && handoff.name === "__smoke sheet" && handoff.cell === "7" &&
    !!features && features.ruleFill === "rgb(255, 0, 0)" &&
    features.containsFill === "rgb(0, 255, 0)" &&
    features.slideTheme === "midnight" && features.slideLayout === "title" &&
    features.backstage === true && features.backstageClosed === true &&
    features.masterBg === "#112233" && features.masterInk === "#ffeecc" &&
    features.masterAutoInk === "#f7f4ff" && features.masterAutoMuted !== "" &&
    features.masterFont === "serif" && features.masterTitle === "1.2" &&
    features.buildRows === 2 &&
    !!slideCards && slideCards.titleBg === "#123456" && slideCards.titleScale === "1.2" &&
    slideCards.contentBg === "#ffffff" && slideCards.contentScale === "1" &&
    slideCards.savedLayout === "#123456" && slideCards.reopenedLayout === "#123456" &&
    slideCards.savedTable === "Q1" && slideCards.tables === 1 &&
    slideCards.headerFill === "rgb(196, 62, 28)" &&
    slideCards.timing === true && slideCards.transition === true &&
    slideCards.tableXml === true && slideCards.tableText === true &&
    slideCards.titleBgXml === true && slideCards.xmlErrors === 0 &&
    slideCards.importCount === 1 && slideCards.importImages === 3 &&
    slideCards.importAccent === "#c43e1c" &&
    slideCards.importBg === "#FFFDF8" && slideCards.importInk === "#241F35" &&
    slideCards.importFont === "sans" && slideCards.importShapes === 2 &&
    slideCards.importPos && Math.abs(slideCards.importPos.x - 12) < 2 &&
    Math.abs(slideCards.importPos.y - 24.9) < 2 &&
    !!presenter && presenter.before.title === "Opening" && presenter.before.next === "Closing" &&
    presenter.before.notes === "Speaker note one" && /^\d\d:\d\d$/.test(presenter.before.timer) &&
    presenter.after.title === "Closing" && presenter.after.notes === "Speaker note two" &&
    presenter.audience.title === "Closing" && presenter.audience.slides === 1 &&
    presenter.audience.on === true &&
    !!pdfImport && pdfImport.pages === 5 &&
    ((pdfImport.fullBleed === true && pdfImport.blank === true && pdfImport.pngs === true) ||
      pdfImport.editable === true) &&
    pdfImport.fallbackPages === 5 && pdfImport.fallbackPngs === true &&
    !!growth && growth.before === 480 && growth.after === 900 &&
    growth.undone === "1" && growth.redone === "42" &&
    growth.goneAfterRemove === 0 && growth.backAfterUndo === 1 &&
    growth.structRows === 11 && growth.structCell === "12" && growth.structRule === "rgb(255, 0, 0)" &&
    growth.structUndoRows === 10 && growth.structUndoCell === "12" &&
    growth.backupOk === true && growth.backupCount >= 1 && growth.backupName === true &&
    growth.backupKept === 7 &&
    !!migration && migration.read === true && migration.encrypted === true &&
    !!connectors && connectors.desktopApi === true && connectors.noCred === true &&
    connectors.saved === true && connectors.redacted === true && connectors.hasSecret === true &&
    connectors.view === true && connectors.tokenField === true && connectors.encrypted === true &&
    connectors.cleared === true &&
    !!mail && mail.desktopApi === true && mail.noCred === true && mail.rejected === true &&
    mail.saved === true && mail.redacted === true && mail.host === "127.0.0.1" &&
    mail.readBack === true && mail.sent === true && mail.delivered === true &&
    mail.deliveredMessage === true && mail.cleared === true && mail.gone === true &&
    !!v23 && v23.pptxImported === 1 && v23.pptxImportedTitle === "Smoke deck" &&
    v23.pptxImportedNumbers === true && v23.pptxImportedImages === 1 &&
    v23.xlsxStyles === true &&
    v23.xlsxStyledCell === true && v23.xlsxDateCell === true &&
    !!docs && docs.linkSanitized === true && docs.linkStayed === true &&
    docs.anchorStayed === true && docs.fileMessage === true && docs.openExternal === true &&
    docs.imageInserted === true && docs.imageEdge <= 1600 &&
    docs.imageStoredKb > 0 && docs.imageStoredKb < 650 &&
    docs.meter === true && docs.docUnder === true &&
    docs.rowsAdded === true && docs.colsAfter === 1 && docs.merged === true &&
    docs.headerOff === true && docs.headerOn === true &&
    docs.undoSteps >= 5 && docs.backToStart === true &&
    docs.docxParts === true && docs.docxSect === true &&
    docs.docxHeader === true && docs.docxFooter === true &&
    docs.docxTable === true && docs.docxLists === true && docs.docxImages === true &&
    docs.docxBytes > 1000 && docs.imported === true && docs.importHeading === true &&
    docs.importBold === true && docs.importList === true && docs.importTable === true &&
    docs.importImage === true && docs.wholeWord === true && docs.matchCase === true &&
    docs.allResults >= 2 &&     docs.jumpFile === true && docs.jumpSelected === true &&
    !!sheetCards && sheetCards.importReport && sheetCards.importReport.freeze === true &&
    sheetCards.importReport.rules === 1 && sheetCards.importReport.charts === 1 &&
    sheetCards.importReport.chartsSkipped === 0 &&
    sheetCards.importRule === "rgb(255, 0, 0)" && sheetCards.importFrozen === true &&
    String(sheetCards.importToast).indexOf("1 chart") !== -1 &&
    sheetCards.freezeOn === true && sheetCards.freezeUndo === false && sheetCards.freezeRedo === true &&
    sheetCards.ruleOn === 1 && sheetCards.ruleUndo === 0 && sheetCards.ruleRedo === 1 &&
    sheetCards.widthOn > 104 && sheetCards.widthUndo === 0 && sheetCards.widthRedo > 104 &&
    sheetCards.heightOn > 0 && sheetCards.heightUndo === 0 && sheetCards.heightRedo > 0 &&
    sheetCards.sortOn === "1" && sheetCards.sortUndo === "3" && sheetCards.sortRedo === "1" &&
    sheetCards.nameOn === true && sheetCards.nameUndo === true && sheetCards.nameRedo === true &&
    sheetCards.undoCleared === true &&
    sheetCards.dropdown === true && sheetCards.listSet === true &&
    sheetCards.listRejected === true && sheetCards.numberRejected === true &&
    sheetCards.savedValidations === 2 && sheetCards.validationPersisted === true &&
    sheetCards.listXml === true && sheetCards.numberXml === true &&
    String(sheetCards.exportToast).indexOf("with 1 chart") !== -1 &&
    sheetCards.exportIntercepted === true && sheetCards.mergeXml === true &&
    sheetCards.ruleXml === true && sheetCards.validationXml === true &&
    sheetCards.chartPart === true && sheetCards.chartRel === true &&
    !!sheetPerf && sheetPerf.cells > 0 && sheetPerf.cells <= 6000 && sheetPerf.openMs < 300 &&
    sheetPerf.typeMs < 50 && sheetPerf.scrollEvents > 0 && sheetPerf.lastRow === "Row 400" &&
    !!photos && photos.fabric === true && photos.opened === true &&
    photos.objects >= 2 && photos.adjusted === true && photos.png === true &&
    photos.bytes > 200 && photos.undo === true &&
    photos.twoX === true && photos.cropRatio === true && photos.ratioCleared === true &&
    photos.preset === true && photos.arrow === true && photos.badge === true &&
    photos.curves === true && photos.levels === true && photos.curveBytes > 0 &&
    photos.redacted === true && photos.objects2 >= 5 &&
    photos.tabs2 === 2 && photos.tabButtons === 2 && photos.backToFirst === true &&
    photos.saved === true && photos.projects >= 1 && photos.reopened === true &&
    photos.reopenedSize === "64x48" && photos.reopenedObjects >= 5 &&
    photos.curvesRestored === true && photos.grouped === true &&
    photos.resized === true && photos.resizeBack === true &&
    photos.cropChanged === true && photos.cropBack === true &&
    photos.groupedObjects === 1 && photos.blend === "multiply" &&
    photos.mask === true && photos.savedGroup === true &&
    photos.reopenedGroup === true && photos.reopenedMask === true &&
    photos.stage > 200 && photos.inspector > 200 &&
    !!retention && retention.needsPrune === true &&
    retention.countAfterEleven === 11 && retention.pinned === true &&
    retention.pinnedSafe === true && retention.pinnedStillThere === true &&
    !!connectorRestart && connectorRestart.migrated === true &&
    connectorRestart.relaunched === true && connectorRestart.encrypted === true &&
    connectorRestart.noToken === true;
  try { fs.unlinkSync(CONNECTOR_FILE); } catch(e){}
  app.exit(ok ? 0 : 1);
}

/* ---------------------------------------------------------------- startup */

/* One process owns the shared profile. A second launch hands its arguments to
   the running process, which switches to the requested tab. */
if(!app.requestSingleInstanceLock()){
  if(smoke) console.log("SMOKE_LOCKED another Quartet window owns the app");
  app.quit();
} else {
  if(smoke) console.log("SMOKE_START profile=" + app.getPath("userData"));
  app.on("second-instance", (event, argv) => {
    const file = associatedFile(argv);
    if(file){ deliverAssociatedFile(showApp(file.app), file); return; }
    const win = createWindow();
    if(!smoke){ win.show(); win.focus(); }
  });

  app.whenReady().then(() => {
    if(restartSmoke){ runConnectorRestartSmoke(); return; }
    serve();
    buildMenu();

    /* Encrypt any legacy plaintext credential file at launch, even if the user
       never opens the Connectors tab. */
    readConnectors();

    /* Quartet needs no camera, microphone, location, notifications or USB. A
       pasted document therefore cannot ask for them either. The one exception
       is writing an image to the clipboard from the Photos editor. */
    const allowedPermissions = ["clipboard-sanitized-write"];
    session.defaultSession.setPermissionRequestHandler((contents, permission, callback) => {
      callback(allowedPermissions.indexOf(permission) !== -1);
    });
    session.defaultSession.setPermissionCheckHandler((contents, permission) => {
      return allowedPermissions.indexOf(permission) !== -1;
    });

    ipcMain.on("quartet:open-app", (event, payload) => {
      if(!fromApp(event)) return;
      const data = payload || {};
      if(!TABS[data.app]) return;
      showApp(data.app, data.fileId || null);
    });

    /* Automatic backups live on disk, not in localStorage: the renderer's store
       is only a few megabytes and already holds the documents themselves. */
    const backupDir = path.join(app.getPath("userData"), "backups");
    const validBackup = name => /^quartet-[0-9TZ:.\-]+\.json$/.test(String(name || "")) && String(name).indexOf("..") === -1;

    onCall("quartet:backup-save", (event, payload) => {
      try {
        fs.mkdirSync(backupDir, { recursive: true });
        const stamp = new Date().toISOString().replace(/[:.]/g, "-");
        let name = "quartet-" + stamp + ".json";
        for(let n = 1; fs.existsSync(path.join(backupDir, name)); n++){
          name = "quartet-" + stamp + "-" + n + ".json";
        }
        fs.writeFileSync(path.join(backupDir, name), JSON.stringify(payload || {}, null, 2), "utf8");
        const kept = fs.readdirSync(backupDir).filter(validBackup).sort();
        kept.slice(0, Math.max(0, kept.length - 7)).forEach(old => {
          try { fs.unlinkSync(path.join(backupDir, old)); } catch(e){}
        });
        return { ok: true, name };
      } catch(e){
        return { ok: false, error: String((e && e.message) || e) };
      }
    });

    onCall("quartet:backup-list", () => {
      try {
        return fs.readdirSync(backupDir).filter(validBackup).map(name => {
          const st = fs.statSync(path.join(backupDir, name));
          return { name, size: st.size, mtime: st.mtimeMs };
        }).sort((a, b) => b.mtime - a.mtime);
      } catch(e){ return []; }
    });

    onCall("quartet:backup-read", (event, name) => {
      if(!validBackup(name)) throw new Error("Not a Quartet backup name.");
      return fs.readFileSync(path.join(backupDir, String(name)), "utf8");
    });

    /* Photo projects hold image data, so like the backups they live on disk.
       The renderer edits in memory and writes a project here after each burst.
       Ten unpinned projects are kept automatically; an eleventh is reported to
       the renderer, which asks before anything is deleted. Pinned projects are
       never pruned. */
    const photoDir = path.join(app.getPath("userData"), "photos");
    const validPhotoId = id => /^p[0-9a-z]{4,40}$/i.test(String(id || ""));
    const photoMetaFile = id => path.join(photoDir, id + ".meta");

    function photoList(){
      try {
        return fs.readdirSync(photoDir)
          .filter(name => /\.meta$/.test(name))
          .map(name => {
            try { return JSON.parse(fs.readFileSync(path.join(photoDir, name), "utf8")); }
            catch(e){ return null; }
          })
          .filter(Boolean)
          .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) ||
            (b.updatedAt || 0) - (a.updatedAt || 0));
      } catch(e){ return []; }
    }

    onCall("quartet:photo-save", (event, payload) => {
      const data = payload || {};
      const id = String(data.id || "");
      if(!validPhotoId(id)) return { ok: false, error: "bad photo id" };
      try {
        fs.mkdirSync(photoDir, { recursive: true });
        const project = data.project || {};
        const text = JSON.stringify(project);
        fs.writeFileSync(path.join(photoDir, id + ".json"), text, "utf8");
        const previous = photoList().filter(item => item.id === id)[0] || {};
        fs.writeFileSync(photoMetaFile(id), JSON.stringify({
          id,
          name: String(project.name || "Photo"),
          w: project.w || 0,
          h: project.h || 0,
          bytes: text.length,
          pinned: project.pinned === true || previous.pinned === true,
          updatedAt: project.savedAt || Date.now()
        }), "utf8");
        const prune = photoList().filter(item => !item.pinned).slice(10)
          .map(item => ({ id: item.id, name: item.name || "Photo" }));
        return { ok: true, id, needsPrune: prune.length > 0, prune };
      } catch(e){
        return { ok: false, error: String((e && e.message) || e) };
      }
    });

    onCall("quartet:photo-list", () => photoList());

    onCall("quartet:photo-prune", (event, ids) => {
      const wanted = Array.isArray(ids) ? ids.map(String) : [];
      const pinned = new Set(photoList().filter(item => item.pinned).map(item => item.id));
      let removed = 0;
      wanted.forEach(id => {
        if(!validPhotoId(id) || pinned.has(id)) return;
        try { fs.unlinkSync(path.join(photoDir, id + ".json")); removed++; } catch(e){}
        try { fs.unlinkSync(photoMetaFile(id)); } catch(e){}
      });
      return { ok: true, removed };
    });

    onCall("quartet:photo-pin", (event, id, pinned) => {
      if(!validPhotoId(id)) return { ok: false };
      try {
        const meta = JSON.parse(fs.readFileSync(photoMetaFile(id), "utf8"));
        meta.pinned = pinned === true;
        fs.writeFileSync(photoMetaFile(id), JSON.stringify(meta), "utf8");
        return { ok: true, pinned: meta.pinned };
      } catch(e){ return { ok: false }; }
    });

    onCall("quartet:photo-read", (event, id) => {
      if(!validPhotoId(id)) throw new Error("Not a photo project id.");
      return fs.readFileSync(path.join(photoDir, String(id) + ".json"), "utf8");
    });

    onCall("quartet:photo-remove", (event, id) => {
      if(!validPhotoId(id)) return { ok: false };
      try { fs.unlinkSync(path.join(photoDir, String(id) + ".json")); } catch(e){}
      try { fs.unlinkSync(photoMetaFile(id)); } catch(e){}
      return { ok: true };
    });

    /* ------------------------------------------------------- PDF export */
    /* The renderer builds a self-contained print page and hands it over; the
       shell prints it in a hidden window and writes the PDF wherever the user
       chooses. Nothing is downloaded through the browser's blob URLs, so the
       file lands in a real folder with a real name. */
    function printTemplate(text, align){
      const safe = String(text || "").replace(/[&<>\"]/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;" }[c]));
      return '<div style="font:8px -apple-system,Segoe UI,Arial,sans-serif;color:#8b93a3;width:100%;' +
        'padding:0 0.5in;text-align:' + (align || "left") + ';">' + safe + '</div>';
    }

    onCall("quartet:pdf-save", async (event, payload) => {
      const data = payload && typeof payload === "object" ? payload : {};
      const html = String(data.html || "");
      if(!html) return { ok: false, error: "Nothing to print." };

      const owner = BrowserWindow.fromWebContents(event.sender);
      const name = String(data.name || "Quartet document").replace(/[\\/:*?"<>|]+/g, "-").slice(0, 80);
      const saveOptions = {
        title: "Save as PDF",
        defaultPath: path.join(app.getPath("documents"), name + ".pdf"),
        filters: [{ name: "PDF", extensions: ["pdf"] }]
      };
      const save = owner
        ? await dialog.showSaveDialog(owner, saveOptions)
        : await dialog.showSaveDialog(saveOptions);
      if(save.canceled || !save.filePath) return { ok: false, canceled: true };

      const temp = path.join(app.getPath("temp"), "quartet-print-" + process.pid + "-" + Date.now() + ".html");
      let printWin = null;
      try {
        await fs.promises.writeFile(temp, html, "utf8");
        printWin = new BrowserWindow({
          show: false,
          webPreferences: { offscreen: true, javascript: false, contextIsolation: true, nodeIntegration: false }
        });
        await printWin.loadFile(temp);

        const footerBits = [];
        if(data.footer) footerBits.push(String(data.footer));
        if(data.numbers) footerBits.push('<span class="pageNumber"></span> / <span class="totalPages"></span>');
        const footer = footerBits.length ? printTemplate(footerBits.join("  ·  "), "center") : "<span></span>";
        const header = data.header ? printTemplate(data.header, "left") : "<span></span>";

        const pdf = await printWin.webContents.printToPDF({
          printBackground: true,
          preferCSSPageSize: true,
          landscape: !!data.landscape,
          pageSize: data.pageSize || "A4",
          displayHeaderFooter: !!(data.header || footerBits.length),
          headerTemplate: header,
          footerTemplate: footer,
          margins: data.margins || { top: 0.6, bottom: 0.6, left: 0.6, right: 0.6 }
        });
        await fs.promises.writeFile(save.filePath, pdf);
        return { ok: true, path: save.filePath };
      } catch(e){
        return { ok: false, error: String((e && e.message) || e) };
      } finally {
        try { if(printWin && !printWin.isDestroyed()) printWin.destroy(); } catch(e){}
        try { fs.unlinkSync(temp); } catch(e){}
      }
    });

    /* ------------------------------------------------------ XLSX reading */
    /* .xlsx is a ZIP of XML. The renderer has no inflate, so the shell opens the
       file the user picked, expands it in memory and returns only the XML parts.
       No path or buffer crosses the bridge. */
    function zipEntries(buf, maxTotal){
      const limit = maxTotal || 256 * 1024 * 1024;
      let total = 0;
      let eocd = -1;
      const floor = Math.max(0, buf.length - 66000);
      for(let i = buf.length - 22; i >= floor; i--){
        if(buf.readUInt32LE(i) === 0x06054b50){ eocd = i; break; }
      }
      if(eocd < 0) throw new Error("not a zip container");
      const count = buf.readUInt16LE(eocd + 10);
      let at = buf.readUInt32LE(eocd + 16);
      const out = {};
      for(let i = 0; i < count; i++){
        if(at + 46 > buf.length || buf.readUInt32LE(at) !== 0x02014b50) break;
        const method = buf.readUInt16LE(at + 10);
        const compressed = buf.readUInt32LE(at + 20);
        const nameLen = buf.readUInt16LE(at + 28);
        const extraLen = buf.readUInt16LE(at + 30);
        const commentLen = buf.readUInt16LE(at + 32);
        const local = buf.readUInt32LE(at + 42);
        const name = buf.toString("utf8", at + 46, at + 46 + nameLen);
        const localNameLen = buf.readUInt16LE(local + 26);
        const localExtra = buf.readUInt16LE(local + 28);
        const start = local + 30 + localNameLen + localExtra;
        if(compressed <= 64 * 1024 * 1024 && start + compressed <= buf.length){
          const raw = buf.subarray(start, start + compressed);
          try {
            const room = limit - total;
            if(room <= 0) throw new Error("archive expands past the limit");
            /* Bound each inflate, so a small archive cannot allocate gigabytes
               before the total is checked. */
            const data = method === 8
              ? zlib.inflateRawSync(raw, { maxOutputLength: room })
              : Buffer.from(raw);
            if(data.length > room) throw new Error("archive expands past the limit");
            total += data.length;
            out[name] = data;
          } catch(e){
            if(/past the limit/i.test(String(e && e.message))) throw e;
            /* skip an entry we cannot expand */
          }
        }
        at += 46 + nameLen + extraLen + commentLen;
      }
      return out;
    }

    /* A macro-enabled package keeps its VBA project as one opaque part. The
       renderer stores it and writes it back only on export; the shell never
       reads, parses or runs a macro. */
    function vbaEntry(entries){
      const name = Object.keys(entries || {}).filter(item => /^(word|xl|ppt)\/vbaProject\.bin$/i.test(item))[0];
      if(!name) return null;
      const data = entries[name];
      if(!data || !data.length) return null;
      if(data.length > 8 * 1024 * 1024) return { tooLarge: true, size: data.length };
      return { name: "vbaProject.bin", data: data.toString("base64"), size: data.length };
    }

    async function readXlsxFile(file){
      try {
        const stat = await fs.promises.stat(file);
        if(stat.size > 50 * 1024 * 1024) return { ok: false, error: "That workbook is larger than 50 MB." };
        const entries = zipEntries(await fs.promises.readFile(file));
        const vba = vbaEntry(entries);
        const xml = {};
        Object.keys(entries).forEach(name => {
          if(/\.(xml|rels)$/i.test(name) && entries[name].length < 12 * 1024 * 1024){
            xml[name] = entries[name].toString("utf8");
          }
        });
        return { ok: true, name: path.basename(file), entries: xml, vba: vba };
      } catch(e){
        return { ok: false, error: "That file is not a readable .xlsx workbook." };
      }
    }

    async function readPptxFile(file){
      try {
        const stat = await fs.promises.stat(file);
        if(stat.size > 80 * 1024 * 1024) return { ok: false, error: "That deck is larger than 80 MB." };
        const entries = zipEntries(await fs.promises.readFile(file));
        const vba = vbaEntry(entries);
        const parts = {};
        Object.keys(entries).forEach(name => {
          if(!/^ppt\/(presentation\.xml|slides\/slide\d+\.xml|slides\/_rels\/slide\d+\.xml\.rels|slideMasters\/slideMaster\d+\.xml|slideMasters\/_rels\/slideMaster\d+\.xml\.rels|slideLayouts\/slideLayout\d+\.xml|theme\/[^/]+\.xml|_rels\/presentation\.xml\.rels)$/i.test(name)) return;
          if(entries[name].length < 12 * 1024 * 1024) parts[name] = entries[name].toString("utf8");
        });
        if(!parts["ppt/presentation.xml"]) return { ok: false, error: "That file is not a readable .pptx deck." };
        const media = {};
        let budget = 40 * 1024 * 1024;
        Object.keys(entries).forEach(name => {
          if(!/^ppt\/media\/[^/]+$/i.test(name)) return;
          const ext = (name.split(".").pop() || "").toLowerCase();
          if(["png", "jpg", "jpeg", "gif", "bmp"].indexOf(ext) === -1) return;
          const data = entries[name];
          if(data.length > 8 * 1024 * 1024 || data.length > budget) return;
          budget -= data.length;
          const mime = ext === "jpg" || ext === "jpeg" ? "jpeg" : ext;
          media[name] = "data:image/" + mime + ";base64," + data.toString("base64");
        });
        return { ok: true, name: path.basename(file), parts, media, vba: vba };
      } catch(e){
        return { ok: false, error: "That file is not a readable .pptx deck." };
      }
    }

    async function readDocxFile(file){
      try {
        const stat = await fs.promises.stat(file);
        if(stat.size > 50 * 1024 * 1024) return { ok: false, error: "That document is larger than 50 MB." };
        const entries = zipEntries(await fs.promises.readFile(file));
        const vba = vbaEntry(entries);
        const parts = {};
        Object.keys(entries).forEach(name => {
          if(!/^word\/(document\.xml|styles\.xml|numbering\.xml|header\d*\.xml|footer\d*\.xml)$/i.test(name) &&
             !/^word\/_rels\/document\.xml\.rels$/i.test(name)) return;
          if(entries[name].length < 12 * 1024 * 1024) parts[name] = entries[name].toString("utf8");
        });
        if(!parts["word/document.xml"]) return { ok: false, error: "That file is not a readable .docx document." };
        const media = {};
        let budget = 40 * 1024 * 1024;
        let skipped = 0;
        Object.keys(entries).forEach(name => {
          if(!/^word\/media\/[^/]+$/i.test(name)) return;
          const ext = (name.split(".").pop() || "").toLowerCase();
          if(["png", "jpg", "jpeg", "gif", "bmp", "svg"].indexOf(ext) === -1){ skipped++; return; }
          const data = entries[name];
          if(data.length > 8 * 1024 * 1024 || data.length > budget){ skipped++; return; }
          budget -= data.length;
          const mime = ext === "jpg" || ext === "jpeg" ? "jpeg" : ext;
          media[name] = "data:image/" + mime + ";base64," + data.toString("base64");
        });
        return { ok: true, name: path.basename(file), parts, media, skipped, vba: vba };
      } catch(e){
        return { ok: false, error: "That file is not a readable .docx document." };
      }
    }

    /* The startup path and the Open dialog share one reader for each format. */
    readAssociatedFile = file => file.ext === ".xlsx" ? readXlsxFile(file.path)
      : file.ext === ".pptx" ? readPptxFile(file.path)
      : readDocxFile(file.path);

    /* A link in a document asks for a browser, never a navigation of this
       window. The renderer cannot name a file or a local path here. */
    onCall("quartet:open-external", (event, url) => {
      const target = String(url || "").trim();
      if(!/^(https?:\/\/[^\s]+|mailto:[^\s]+)$/i.test(target)) return { ok: false, error: "Only web and email links can be opened." };
      if(!smoke){
        try { shell.openExternal(target); } catch(e){ return { ok: false, error: "The browser could not be opened." }; }
      }
      return { ok: true, opened: !smoke };
    });

    onCall("quartet:presenter-open", () => {
      try { openPresenter(); return { ok: true }; }
      catch(e){ return { ok: false, error: "The presenter window could not be opened." }; }
    });

    onCall("quartet:presenter-close", () => {
      const win = windows.get("presenter");
      if(win && !win.isDestroyed()) win.close();
      return { ok: true };
    });

    onCall("quartet:xlsx-pick", async event => {
      const owner = BrowserWindow.fromWebContents(event.sender);
      const openOptions = {
        title: "Open a workbook",
        properties: ["openFile"],
        filters: [{ name: "Excel workbook", extensions: ["xlsx", "xlsm", "xltx", "xltm"] }]
      };
      const picked = owner
        ? await dialog.showOpenDialog(owner, openOptions)
        : await dialog.showOpenDialog(openOptions);
      if(picked.canceled || !picked.filePaths.length) return { ok: false, canceled: true };
      return readXlsxFile(picked.filePaths[0]);
    });

    /* ------------------------------------------------------ PPTX reading */
    /* Same container helper as XLSX: expand the ZIP and hand the renderer the
       presentation and slide XML it parses, plus supported media as data URLs.
       Nothing outside the deck's own parts is read. */
    onCall("quartet:pptx-pick", async event => {
      const owner = BrowserWindow.fromWebContents(event.sender);
      const openOptions = {
        title: "Open a PowerPoint deck",
        properties: ["openFile"],
        filters: [{ name: "PowerPoint presentation", extensions: ["pptx", "pptm", "potx", "potm", "ppsx", "ppsm"] }]
      };
      const picked = owner
        ? await dialog.showOpenDialog(owner, openOptions)
        : await dialog.showOpenDialog(openOptions);
      if(picked.canceled || !picked.filePaths.length) return { ok: false, canceled: true };
      return readPptxFile(picked.filePaths[0]);
    });

    /* ------------------------------------------------------ PDF reading */
    /* Chromium already ships a PDF renderer, so a hidden BrowserWindow can
       print each page into an image without a runtime dependency. The file is
       only read; the original is never modified. */
    function pdfPageInfo(buffer){
      const text = buffer.toString("latin1");
      let count = (text.match(/\/Type\s*\/Page[^s]/g) || []).length;
      if(!count){
        const counts = [];
        const re = /\/Count\s+(\d+)/g;
        let match;
        while((match = re.exec(text))) counts.push(parseInt(match[1], 10));
        count = counts.length ? Math.max.apply(null, counts) : 1;
      }
      const box = /\/MediaBox\s*\[\s*([\d.+-]+)\s+([\d.+-]+)\s+([\d.+-]+)\s+([\d.+-]+)\s*\]/.exec(text);
      let width = box ? Math.abs(Number(box[3]) - Number(box[1])) : 960;
      let height = box ? Math.abs(Number(box[4]) - Number(box[2])) : 540;
      if(!isFinite(width) || width < 20) width = 960;
      if(!isFinite(height) || height < 20) height = 540;
      return { count: Math.max(1, Math.min(40, count)), width: width, height: height };
    }

    onCall("quartet:pdf-import", async event => {
      const owner = BrowserWindow.fromWebContents(event.sender);
      const openOptions = {
        title: "Import PDF pages as slides",
        properties: ["openFile"],
        filters: [{ name: "PDF", extensions: ["pdf"] }]
      };
      const picked = owner
        ? await dialog.showOpenDialog(owner, openOptions)
        : await dialog.showOpenDialog(openOptions);
      if(picked.canceled || !picked.filePaths.length) return { ok: false, canceled: true };
      const file = picked.filePaths[0];
      let viewer = null;
      try {
        const stat = await fs.promises.stat(file);
        if(stat.size > 60 * 1024 * 1024) return { ok: false, error: "That PDF is larger than 60 MB." };
        const info = pdfPageInfo(await fs.promises.readFile(file));
        const pages = Math.min(info.count, 20);
        const fit = Math.min(1280 / info.width, 1500 / info.height, 2.5);
        const width = Math.max(480, Math.round(info.width * fit));
        const height = Math.max(270, Math.round(info.height * fit));
        viewer = new BrowserWindow({
          show: false,
          width: width,
          height: height,
          backgroundColor: "#ffffff",
          webPreferences: {
            plugins: true,
            backgroundThrottling: false,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true
          }
        });
        viewer.setContentSize(width, height);
        const out = [];
        for(let page = 1; page <= pages; page++){
          await viewer.loadFile(file, { hash: "toolbar=0&navpanes=0&view=fit&page=" + page });
          await new Promise(resolve => setTimeout(resolve, page === 1 ? 900 : 450));
          const shot = await viewer.webContents.capturePage({ x: 2, y: 2, width: width - 4, height: height - 4 });
          const resized = shot.resize({ width: Math.min(1100, shot.getSize().width), quality: "good" });
          out.push(resized.toDataURL());
        }
        return { ok: true, name: path.basename(file), pageCount: info.count, pages: out,
          width: info.width, height: info.height };
      } catch(e){
        return { ok: false, error: "That PDF could not be rendered." };
      } finally {
        try { if(viewer && !viewer.isDestroyed()) viewer.destroy(); } catch(e){}
      }
    });

    /* ------------------------------------------------------ DOCX reading */
    /* The renderer cannot inflate a ZIP, so the shell expands the chosen Word
       document and sends only its XML parts plus supported pictures. */
    onCall("quartet:docx-pick", async event => {
      const owner = BrowserWindow.fromWebContents(event.sender);
      const openOptions = {
        title: "Open a Word document",
        properties: ["openFile"],
        filters: [{ name: "Word document", extensions: ["docx", "docm", "dotx", "dotm"] }]
      };
      const picked = owner
        ? await dialog.showOpenDialog(owner, openOptions)
        : await dialog.showOpenDialog(openOptions);
      if(picked.canceled || !picked.filePaths.length) return { ok: false, canceled: true };
      return readDocxFile(picked.filePaths[0]);
    });

    /* --------------------------------------------------- any format */
    /* New document formats share one picker. The shell only reads and expands
       the chosen file: a ZIP comes back as named entries, anything else as
       bytes. The parser lives in the renderer (js/importers.js and its format
       modules), so the main process never grows a format or a converter. */
    onCall("quartet:format-pick", async (event, payload) => {
      const owner = BrowserWindow.fromWebContents(event.sender);
      const asked = payload && typeof payload === "object" ? payload : {};
      const extensions = (Array.isArray(asked.extensions) ? asked.extensions : [])
        .map(ext => String(ext || "").toLowerCase().replace(/^\./, ""))
        .filter(ext => /^[a-z0-9]{1,10}$/.test(ext))
        .slice(0, 80);
      const openOptions = {
        title: String(asked.title || "Open a file").slice(0, 80),
        properties: ["openFile"],
        filters: extensions.length
          ? [{ name: "Supported files", extensions }, { name: "All files", extensions: ["*"] }]
          : [{ name: "All files", extensions: ["*"] }]
      };
      const picked = owner
        ? await dialog.showOpenDialog(owner, openOptions)
        : await dialog.showOpenDialog(openOptions);
      if(picked.canceled || !picked.filePaths.length) return { ok: false, canceled: true };
      const file = picked.filePaths[0];
      try {
        const stat = await fs.promises.stat(file);
        if(stat.size > 120 * 1024 * 1024) return { ok: false, error: "That file is larger than 120 MB." };
        const buf = await fs.promises.readFile(file);
        const ext = path.extname(file).replace(/^\./, "").toLowerCase();
        const zip = buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 3 && buf[3] === 4;
        if(!zip) return { ok: true, name: path.basename(file), ext, zip: false, bytes: buf };
        const entries = zipEntries(buf, 256 * 1024 * 1024);
        const names = Object.keys(entries);
        if(names.length > 5000) return { ok: false, error: "That archive has too many parts." };
        let total = 0;
        names.forEach(name => { total += entries[name].length; });
        if(total > 256 * 1024 * 1024) return { ok: false, error: "That archive is too large to open." };
        return { ok: true, name: path.basename(file), ext, zip: true, entries };
      } catch(e){
        return { ok: false, error: /past the limit/i.test(String(e && e.message))
          ? "That archive is too large to open."
          : "That file could not be read." };
      }
    });

    /* --------------------------------------------------- version history */
    function versionDir(id){
      return path.join(VERSION_DIR, String(id).replace(/[^a-z0-9]/gi, ""));
    }

    function versionFiles(id){
      if(!validFileId(id)) return [];
      try {
        return fs.readdirSync(versionDir(id))
          .filter(name => /^\d{10,16}\.json$/.test(name))
          .map(name => {
            const full = path.join(versionDir(id), name);
            const stat = fs.statSync(full);
            return { name, mtime: stat.mtimeMs, size: stat.size };
          })
          .sort((a, b) => b.mtime - a.mtime);
      } catch(e){ return []; }
    }

    onCall("quartet:version-save", (event, payload) => {
      const data = payload && typeof payload === "object" ? payload : {};
      const id = String(data.id || "");
      if(!validFileId(id)) return { ok: false, error: "bad file id" };
      try {
        fs.mkdirSync(versionDir(id), { recursive: true });
        const text = JSON.stringify(data.data || {});
        if(text.length > 4 * 1024 * 1024) return { ok: false, error: "too large" };
        const name = Date.now() + ".json";
        fs.writeFileSync(path.join(versionDir(id), name), text, "utf8");
        versionFiles(id).slice(VERSION_KEEP).forEach(old => {
          try { fs.unlinkSync(path.join(versionDir(id), old.name)); } catch(e){}
        });
        return { ok: true, name };
      } catch(e){
        return { ok: false, error: String((e && e.message) || e) };
      }
    });

    onCall("quartet:version-list", (event, id) => versionFiles(id));

    onCall("quartet:version-read", (event, payload) => {
      const data = payload && typeof payload === "object" ? payload : {};
      const id = String(data.id || "");
      const name = String(data.name || "");
      if(!validFileId(id) || !/^\d{10,16}\.json$/.test(name)) throw new Error("bad version");
      return fs.readFileSync(path.join(versionDir(id), name), "utf8");
    });

    /* ------------------------------------------------ connectors (BYOC) */
    /* The only outbound network path in Quartet. The renderer asks for named
       verbs; the secret stays here and is never sent back over the bridge.
       Only Discord's API and a saved webhook URL are ever fetched. */
    const DISCORD = "https://discord.com/api/v10";

    function cleanToken(value){
      const text = String(value || "").trim();
      return /^[\w.-]{20,200}$/.test(text) ? text : "";
    }

    function cleanWebhook(value){
      const text = String(value || "").trim();
      return /^https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/\d{5,}\/[\w-]{10,}\/?$/.test(text) ? text : "";
    }

    function discordSaved(){
      const d = readConnectors().discord;
      return d && typeof d === "object" ? d : null;
    }

    /* What the renderer is allowed to know: never the token or webhook. */
    function discordPublic(){
      const d = discordSaved();
      if(!d || (d.mode === "webhook" ? !d.webhook : !d.token)) return { configured: false };
      return {
        configured: true,
        mode: d.mode === "webhook" ? "webhook" : "bot",
        label: String(d.label || ""),
        guildId: String(d.guildId || ""),
        channelId: String(d.channelId || ""),
        channelName: String(d.channelName || ""),
        hasSecret: true,
        savedAt: Number(d.savedAt || 0)
      };
    }

    async function discordFetch(url, options, token){
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      try {
        const headers = Object.assign({}, (options && options.headers) || {});
        if(token) headers.authorization = "Bot " + token;
        const res = await fetch(url, Object.assign({}, options, { headers, signal: controller.signal }));
        const text = await res.text();
        let body = null;
        if(text){ try { body = JSON.parse(text); } catch(e){ body = null; } }
        if(!res.ok){
          return { ok: false, status: res.status,
            error: (body && (body.message || body.error)) || ("Discord answered " + res.status + ".") };
        }
        return { ok: true, status: res.status, body };
      } catch(e){
        return { ok: false, status: 0,
          error: e && e.name === "AbortError" ? "Discord did not answer in time." : "Could not reach Discord." };
      } finally {
        clearTimeout(timer);
      }
    }

    onCall("quartet:connector-read", () => discordPublic());

    onCall("quartet:connector-save", (event, payload) => {
      const data = payload && typeof payload === "object" ? payload : {};
      const mode = data.mode === "webhook" ? "webhook" : "bot";
      const all = readConnectors();
      const current = all.discord && typeof all.discord === "object" ? all.discord : {};
      const next = { mode, label: String(data.label || "").slice(0, 60), savedAt: Date.now() };

      if(mode === "bot"){
        const token = cleanToken(data.token);
        const oldToken = current.mode === "bot" ? cleanToken(current.token) : "";
        if(!token && !oldToken) return { ok: false, error: "A Discord bot token is required." };
        next.token = token || oldToken;
        const guildId = String(data.guildId || current.guildId || "");
        next.guildId = /^\d{5,25}$/.test(guildId) ? guildId : "";
        const channelId = String(data.channelId || "");
        next.channelId = /^\d{5,25}$/.test(channelId) ? channelId : "";
        next.channelName = String(data.channelName || "").slice(0, 100);
      } else {
        const webhook = cleanWebhook(data.webhook);
        const oldWebhook = current.mode === "webhook" ? cleanWebhook(current.webhook) : "";
        if(!webhook && !oldWebhook) return { ok: false, error: "Paste a Discord webhook URL." };
        next.webhook = webhook || oldWebhook;
        next.channelId = "";
        next.channelName = "";
      }

      all.discord = next;
      try { writeConnectors(all); }
      catch(e){ return { ok: false, error: "Could not write the connector settings." }; }
      return discordPublic();
    });

    onCall("quartet:connector-clear", () => {
      const all = readConnectors();
      delete all.discord;
      try { writeConnectors(all); }
      catch(e){ return { ok: false, error: "Could not clear the connector settings." }; }
      return { ok: true };
    });

    onCall("quartet:discord-verify", async () => {
      const d = discordSaved();
      if(!d) return { ok: false, error: "No Discord credential saved." };

      if(d.mode === "webhook"){
        const res = await discordFetch(d.webhook, { method: "GET" });
        if(!res.ok) return res;
        return { ok: true, name: (res.body && res.body.name) || "webhook",
          channelId: String((res.body && res.body.channel_id) || "") };
      }

      const token = cleanToken(d.token);
      if(!token) return { ok: false, error: "No Discord bot token saved." };
      const res = await discordFetch(DISCORD + "/users/@me", { method: "GET" }, token);
      if(!res.ok) return res;
      return { ok: true, name: (res.body && res.body.username) || "bot", id: (res.body && res.body.id) || "" };
    });

    onCall("quartet:discord-guilds", async () => {
      const d = discordSaved();
      const token = d && d.mode === "bot" ? cleanToken(d.token) : "";
      if(!token) return { ok: false, error: "Save a bot token first." };
      const res = await discordFetch(DISCORD + "/users/@me/guilds", { method: "GET" }, token);
      if(!res.ok) return res;
      return { ok: true, guilds: (res.body || []).map(g => ({ id: String(g.id), name: String(g.name) })) };
    });

    onCall("quartet:discord-channels", async (event, guildId) => {
      const id = String(guildId || "");
      if(!/^\d{5,25}$/.test(id)) return { ok: false, error: "Pick a server first." };
      const d = discordSaved();
      const token = d && d.mode === "bot" ? cleanToken(d.token) : "";
      if(!token) return { ok: false, error: "Save a bot token first." };
      const res = await discordFetch(DISCORD + "/guilds/" + id + "/channels", { method: "GET" }, token);
      if(!res.ok) return res;
      const channels = (res.body || [])
        .filter(c => c && (c.type === 0 || c.type === 5))
        .sort((a, b) => (a.position || 0) - (b.position || 0))
        .map(c => ({ id: String(c.id), name: String(c.name) }));
      return { ok: true, channels };
    });

    onCall("quartet:discord-send", async (event, payload) => {
      const data = payload && typeof payload === "object" ? payload : {};
      const content = String(data.content || "").trim().slice(0, 1900);
      if(!content) return { ok: false, error: "Type a message first." };

      const d = discordSaved();
      if(!d) return { ok: false, error: "No Discord credential saved." };

      /* Webhooks may not ping anyone from a Quartet message. */
      const body = JSON.stringify({ content, allowed_mentions: { parse: [] } });

      if(d.mode === "webhook"){
        const res = await discordFetch(d.webhook, {
          method: "POST", headers: { "content-type": "application/json" }, body
        });
        return res.ok ? { ok: true } : res;
      }

      const token = cleanToken(d.token);
      if(!token) return { ok: false, error: "No Discord bot token saved." };
      const channelId = String(data.channelId || d.channelId || "");
      if(!/^\d{5,25}$/.test(channelId)) return { ok: false, error: "Pick a channel first." };

      const res = await discordFetch(DISCORD + "/channels/" + channelId + "/messages", {
        method: "POST", headers: { "content-type": "application/json" }, body
      }, token);
      if(res.ok){
        /* Remember the channel so the next message is one click. */
        const all = readConnectors();
        if(all.discord && all.discord.mode === "bot"){
          all.discord.channelId = channelId;
          all.discord.channelName = String(data.channelName || "").slice(0, 100);
          try { writeConnectors(all); } catch(e){}
        }
        return { ok: true };
      }
      return res;
    });

    /* ------------------------------------- Slack / generic webhooks (BYOC) */
    /* Any HTTPS endpoint that accepts `{ text }` works: a Slack incoming
       webhook, a Zapier catch hook, a small office service. The URL is the
       credential, so it is held here with the same rules as the bot token. */
    function cleanHookUrl(value){
      const text = String(value || "").trim();
      if(!/^https:\/\/[^\s"'<>]{8,2000}$/i.test(text)) return "";
      try {
        const url = new URL(text);
        if(url.protocol !== "https:") return "";
        if(/^(localhost|127\.|0\.0\.0\.0|\[::1\])$/i.test(url.hostname)) return "";
        return url.toString();
      } catch(e){ return ""; }
    }

    function hookSaved(){
      const h = readConnectors().webhook;
      return h && cleanHookUrl(h.url) ? h : null;
    }

    function hookPublic(){
      const h = hookSaved();
      if(!h) return { configured: false };
      let host = "";
      try { host = new URL(h.url).host; } catch(e){}
      return {
        configured: true,
        label: String(h.label || ""),
        host,
        kind: ["slack", "teams", "generic"].indexOf(h.kind) === -1 ? "slack" : h.kind,
        hasSecret: true,
        savedAt: Number(h.savedAt || 0)
      };
    }

    function hookBody(kind, text){
      const message = String(text || "").slice(0, 1900);
      if(kind === "teams"){
        return {
          type: "message",
          attachments: [{
            contentType: "application/vnd.microsoft.card.adaptive",
            content: {
              $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
              type: "AdaptiveCard", version: "1.4",
              body: [{ type: "TextBlock", text: message, wrap: true }]
            }
          }]
        };
      }
      return { text: message, source: "Quartet Office" };
    }

    async function hookPost(text){
      const h = hookSaved();
      if(!h) return { ok: false, error: "No webhook saved." };
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      try {
        const res = await fetch(h.url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(hookBody(["slack", "teams", "generic"].indexOf(h.kind) === -1 ? "slack" : h.kind, text)),
          signal: controller.signal
        });
        if(!res.ok){
          return { ok: false, status: res.status, error: "The webhook answered " + res.status + "." };
        }
        return { ok: true, status: res.status };
      } catch(e){
        return { ok: false, status: 0,
          error: e && e.name === "AbortError" ? "The webhook did not answer in time." : "Could not reach that webhook." };
      } finally {
        clearTimeout(timer);
      }
    }

    onCall("quartet:webhook-read", () => hookPublic());

    onCall("quartet:webhook-save", (event, payload) => {
      const data = payload && typeof payload === "object" ? payload : {};
      const all = readConnectors();
      const current = all.webhook && typeof all.webhook === "object" ? all.webhook : {};
      const url = cleanHookUrl(data.url) || cleanHookUrl(current.url);
      if(!url) return { ok: false, error: "Paste an https:// webhook URL." };
      const kind = ["slack", "teams", "generic"].indexOf(data.kind) === -1
        ? (["slack", "teams", "generic"].indexOf(current.kind) === -1 ? "slack" : current.kind)
        : data.kind;
      all.webhook = { url, kind, label: String(data.label || "").slice(0, 60), savedAt: Date.now() };
      try { writeConnectors(all); }
      catch(e){ return { ok: false, error: "Could not write the connector settings." }; }
      return hookPublic();
    });

    onCall("quartet:webhook-clear", () => {
      const all = readConnectors();
      delete all.webhook;
      try { writeConnectors(all); }
      catch(e){ return { ok: false, error: "Could not clear the connector settings." }; }
      return { ok: true };
    });

    onCall("quartet:webhook-verify", () => hookPost("Quartet Office is connected."));

    onCall("quartet:webhook-send", (event, payload) => {
      const data = payload && typeof payload === "object" ? payload : {};
      const content = String(data.content || "").trim();
      if(!content) return { ok: false, error: "Type a message first." };
      return hookPost(content);
    });

    /* -------------------------------------------------------- email (BYOC) */
    /* SMTP with node's own net/tls, no dependency and no relay: Quartet opens
       the connection itself with credentials the user saved in this profile.
       The password never crosses the bridge. */
    function mailSaved(){
      const m = readConnectors().mail;
      return m && m.host && m.from ? m : null;
    }

    function mailPublic(){
      const m = mailSaved();
      if(!m) return { configured: false };
      return {
        configured: true,
        host: m.host,
        port: Number(m.port) || 587,
        security: ["tls", "starttls", "none"].indexOf(m.security) === -1 ? "starttls" : m.security,
        user: m.user || "",
        from: m.from,
        hasSecret: !!m.pass,
        savedAt: Number(m.savedAt || 0)
      };
    }

    const cleanAddress = value =>
      /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]{2,}$/.test(String(value || "").trim())
        ? String(value).trim() : "";
    const cleanMailHost = value =>
      /^[a-z0-9](?:[a-z0-9.-]{1,251})[a-z0-9]$/i.test(String(value || "").trim())
        ? String(value).trim() : "";

    function smtpReason(err){
      const text = String((err && err.message) || err || "unknown");
      if(/ENOTFOUND|EAI_AGAIN/i.test(text)) return "That mail server name could not be found.";
      if(/ECONNREFUSED/i.test(text)) return "The mail server refused the connection.";
      if(/ETIMEDOUT|timeout|ECONNRESET/i.test(text)) return "The mail server did not answer in time.";
      if(/certificate|CERT_|self.signed/i.test(text)) return "The mail server's certificate could not be verified.";
      return text.replace(/\s+/g, " ").slice(0, 160);
    }

    function smtpSession(cfg, message){
      return new Promise(resolve => {
        let socket = null;
        let buffer = "";
        let current = [];
        const responses = [];
        const waiters = [];
        let settled = false;
        let dataHandler = null, errorHandler = null, timeoutHandler = null;

        function finish(result){
          if(settled) return;
          settled = true;
          while(waiters.length) waiters.shift().reject(new Error("closed"));
          try { if(socket) socket.destroy(); } catch(e){}
          resolve(result);
        }
        const fail = text => finish({ ok: false, error: text });

        function onData(chunk){
          buffer += chunk;
          let at;
          while((at = buffer.indexOf("\n")) >= 0){
            let line = buffer.slice(0, at);
            buffer = buffer.slice(at + 1);
            if(line.charAt(line.length - 1) === "\r") line = line.slice(0, -1);
            current.push(line);
            if(line.length >= 4 && line.charAt(3) === "-") continue;
            const response = { code: parseInt(line.slice(0, 3), 10) || 0, text: current.join("\n").slice(0, 1200) };
            current = [];
            if(waiters.length) waiters.shift().resolve(response);
            else responses.push(response);
          }
        }

        function bind(sock){
          socket = sock;
          dataHandler = onData;
          errorHandler = err => fail(smtpReason(err));
          timeoutHandler = () => fail("The mail server did not answer in time.");
          sock.setEncoding("utf8");
          sock.setTimeout(20000);
          sock.on("data", dataHandler);
          sock.on("error", errorHandler);
          sock.on("timeout", timeoutHandler);
        }

        function unbind(){
          if(!socket) return;
          socket.removeListener("data", dataHandler);
          socket.removeListener("error", errorHandler);
          socket.removeListener("timeout", timeoutHandler);
        }

        function next(){
          return new Promise((resolveNext, rejectNext) => {
            if(responses.length){ resolveNext(responses.shift()); return; }
            waiters.push({ resolve: resolveNext, reject: rejectNext });
          });
        }

        async function cmd(line){
          if(settled) throw new Error("The connection closed.");
          socket.write(line + "\r\n");
          return next();
        }

        function expect(response, codes, what){
          if(codes.indexOf(response.code) === -1){
            const last = String(response.text || "").split("\n").pop() || "no reason";
            throw new Error(what + " (" + last.slice(0, 120) + ")");
          }
          return response;
        }

        async function run(){
          bind(cfg.security === "tls"
            ? tls.connect({ host: cfg.host, port: cfg.port, servername: cfg.host })
            : net.connect({ host: cfg.host, port: cfg.port }));

          expect(await next(), [220], "The mail server did not greet us");
          let ehlo = await cmd("EHLO quartet.local");
          if(ehlo.code !== 250) ehlo = await cmd("HELO quartet.local");
          expect(ehlo, [250], "The mail server refused the connection");

          if(cfg.security === "starttls"){
            if(String(ehlo.text || "").toUpperCase().indexOf("STARTTLS") === -1){
              throw new Error("That server does not offer STARTTLS on this port.");
            }
            expect(await cmd("STARTTLS"), [220], "STARTTLS was refused");
            unbind();
            bind(tls.connect({ socket, servername: cfg.host }));
            expect(await cmd("EHLO quartet.local"), [250], "The encrypted session was refused");
          }

          if(cfg.user){
            let auth = await cmd("AUTH PLAIN " + Buffer.from("\u0000" + cfg.user + "\u0000" + cfg.pass, "utf8").toString("base64"));
            /* A 535 is a rejected password, not an invitation to try again;
               only an unknown mechanism earns the LOGIN fallback. */
            if(auth.code !== 235 && [500, 501, 504].indexOf(auth.code) !== -1){
              const login = await cmd("AUTH LOGIN");
              if(login.code === 334){
                expect(await cmd(Buffer.from(cfg.user, "utf8").toString("base64")), [334], "The username was refused");
                auth = await cmd(Buffer.from(cfg.pass, "utf8").toString("base64"));
              }
            }
            if(auth.code !== 235) throw new Error("Sign-in failed: " + String(auth.text || "").split("\n").pop());
          }

          if(message){
            expect(await cmd("MAIL FROM:<" + cfg.from + ">"), [250], "The sender was refused");
            for(const to of message.to){
              expect(await cmd("RCPT TO:<" + to + ">"), [250, 251], "The recipient " + to + " was refused");
            }
            expect(await cmd("DATA"), [354], "The server would not take a message");
            socket.write(message.data.replace(/^\./gm, "..") + "\r\n.\r\n");
            expect(await next(), [250], "The message was refused");
          }

          try { await cmd("QUIT"); } catch(e){}
          finish({ ok: true, accepted: message ? message.to.length : 0 });
        }

        run().catch(err => fail(smtpReason(err)));
      });
    }

    function mailMessage(cfg, payload){
      const subject = String(payload.subject || "").replace(/[\r\n]+/g, " ").slice(0, 200);
      const body = String(payload.body || "").slice(0, 100000);
      const encoded = /[^\x20-\x7e]/.test(subject)
        ? "=?UTF-8?B?" + Buffer.from(subject, "utf8").toString("base64") + "?="
        : subject;
      const wrapped = text => (String(text).match(/.{1,76}/g) || [""]).join("\r\n");
      const headers = [
        "From: " + cfg.from,
        "To: " + payload.to.join(", "),
        "Subject: " + (encoded || "(no subject)"),
        "Date: " + new Date().toUTCString(),
        "MIME-Version: 1.0",
        "Content-Type: text/plain; charset=UTF-8",
        "Content-Transfer-Encoding: base64",
        "X-Mailer: Quartet Office"
      ];
      return headers.join("\r\n") + "\r\n\r\n" + wrapped(Buffer.from(body, "utf8").toString("base64"));
    }

    onCall("quartet:mail-read", () => mailPublic());

    onCall("quartet:mail-save", (event, payload) => {
      const data = payload && typeof payload === "object" ? payload : {};
      const all = readConnectors();
      const current = all.mail && typeof all.mail === "object" ? all.mail : {};
      const host = cleanMailHost(data.host) || cleanMailHost(current.host);
      if(!host) return { ok: false, error: "Enter the mail server name, e.g. smtp.example.com." };
      const port = Math.round(Number(data.port || current.port || 587));
      if(!(port >= 1 && port <= 65535)) return { ok: false, error: "The port must be between 1 and 65535." };
      const security = ["tls", "starttls", "none"].indexOf(data.security) === -1
        ? (["tls", "starttls", "none"].indexOf(current.security) === -1 ? "starttls" : current.security)
        : data.security;
      const from = cleanAddress(data.from) || cleanAddress(current.from);
      if(!from) return { ok: false, error: "Enter the address messages are sent from." };
      const user = String(data.user != null ? data.user : current.user || "").trim().slice(0, 200);
      const pass = typeof data.pass === "string" && data.pass ? data.pass : String(current.pass || "");
      if(user && !pass) return { ok: false, error: "Enter the password for that username." };
      const next = { host, port, security, user, pass, from };
      next.savedAt = Date.now();
      all.mail = next;
      try { writeConnectors(all); }
      catch(e){ return { ok: false, error: "Could not write the connector settings." }; }
      return mailPublic();
    });

    onCall("quartet:mail-clear", () => {
      const all = readConnectors();
      delete all.mail;
      try { writeConnectors(all); }
      catch(e){ return { ok: false, error: "Could not clear the connector settings." }; }
      return { ok: true };
    });

    onCall("quartet:mail-verify", () => {
      const cfg = mailSaved();
      if(!cfg) return { ok: false, error: "No mail account saved." };
      return smtpSession(cfg, null);
    });

    onCall("quartet:mail-send", (event, payload) => {
      const data = payload && typeof payload === "object" ? payload : {};
      const cfg = mailSaved();
      if(!cfg) return { ok: false, error: "No mail account saved." };
      const to = String(data.to || "").split(/[,;]/).map(cleanAddress).filter(Boolean).slice(0, 10);
      if(!to.length) return { ok: false, error: "Enter a recipient email address." };
      const body = String(data.body || "").trim();
      if(!body) return { ok: false, error: "Type a message first." };
      return smtpSession(cfg, {
        to: to,
        data: mailMessage(cfg, { to: to, subject: data.subject, body: body })
      });
    });

    const launch = associatedFile(process.argv);
    const win = launch ? showApp(launch.app) : createWindow();
    if(launch) deliverAssociatedFile(win, launch);
    if(smoke) runSmoke(win);
  });

  app.on("window-all-closed", () => {
    if(process.platform !== "darwin") app.quit();
  });

  app.on("activate", () => {
    if(BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}
