"use strict";

/* Quartet Office desktop shell.

   One process owns every window so that all apps share a single local
   store. Each window is one app: `--app=docs`, `--app=sheets`, and so on.
   Launching a shortcut while Quartet is already running forwards the request
   to the running process instead of starting a second copy. */

const { app, BrowserWindow, Menu, ipcMain, protocol, shell, dialog } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const zlib = require("node:zlib");
const net = require("node:net");
const tls = require("node:tls");

const ROOT = path.join(__dirname, "..");
const APPS = { docs: "Docs", sheets: "Sheets", slides: "Slides", photos: "Photos" };
const APP_NAMES = Object.keys(APPS);

/* ---------------------------------------------------- packaged identity */

/* Every packaged build ships resources/quartet-app.json naming the app it
   opens (the Office build names none). All five builds deliberately share a
   single profile, so the files you already have open in all of them. */
function packagedAppName(){
  try {
    const file = path.join(process.resourcesPath || "", "quartet-app.json");
    const config = JSON.parse(fs.readFileSync(file, "utf8"));
    return APPS[config.app] ? config.app : null;
  } catch(e){
    return null;
  }
}

const packagedApp = packagedAppName();

/* All builds share one profile on purpose. QUARTET_USER_DATA exists so a test
   or a portable copy can run beside the installed app without fighting it for
   the single-instance lock. */
const PROFILE = process.env.QUARTET_USER_DATA
  ? path.resolve(process.env.QUARTET_USER_DATA)
  : path.join(app.getPath("appData"), "Quartet Office");
app.setPath("userData", PROFILE);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2"
};

const smoke = process.argv.indexOf("--smoke") !== -1;
const windows = new Map();

/* Connector credentials are secrets, so they get their own file in the profile.
   A smoke run uses a separate file and deletes it, so a test can never touch a
   real credential. */
const CONNECTOR_FILE = path.join(PROFILE, smoke ? "connectors-smoke.json" : "connectors.json");

/* Per-file version history: a small JSON snapshot beside the profile, capped so
   it can never grow without bound. Documents themselves stay in localStorage. */
const VERSION_DIR = path.join(PROFILE, smoke ? "versions-smoke" : "versions");
const VERSION_KEEP = 10;
const validFileId = id => /^[a-z0-9]{4,40}$/i.test(String(id || ""));

function requestedApp(argv){
  const flag = argv.filter(a => a.indexOf("--app=") === 0)[0];
  if(!flag) return null;
  const name = flag.slice("--app=".length);
  return APPS[name] ? name : null;
}

/* ------------------------------------------------------------- protocol */

protocol.registerSchemesAsPrivileged([{
  scheme: "quartet",
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true }
}]);

function serve(){
  protocol.handle("quartet", async request => {
    const url = new URL(request.url);
    let rel = decodeURIComponent(url.pathname || "/");
    if(rel === "/" || rel === "") rel = "/index.html";

    const full = path.join(ROOT, path.normalize(rel));
    if(full.indexOf(ROOT) !== 0){
      return new Response("Forbidden", { status: 403 });
    }
    try {
      const data = await fs.promises.readFile(full);
      return new Response(data, {
        headers: { "content-type": MIME[path.extname(full).toLowerCase()] || "application/octet-stream" }
      });
    } catch(e){
      return new Response("Not found: " + rel, { status: 404 });
    }
  });
}

/* --------------------------------------------------------------- windows */

function iconFor(appName){
  const name = (appName || "office") + ".ico";
  if(app.isPackaged){
    const packed = path.join(process.resourcesPath, "icons", name);
    if(fs.existsSync(packed)) return packed;
  }
  const file = path.join(ROOT, "assets", "icons", name);
  return fs.existsSync(file) ? file : undefined;
}

function createWindow(appName){
  const key = appName || "office";
  const existing = windows.get(key);
  if(existing && !existing.isDestroyed()){
    if(!smoke){ existing.show(); existing.focus(); }
    return existing;
  }

  const isOffice = !appName;
  const win = new BrowserWindow({
    width: isOffice ? 1280 : 1180,
    height: isOffice ? 840 : 800,
    minWidth: isOffice ? 900 : 720,
    minHeight: 560,
    show: false,
    title: isOffice ? "Quartet Office" : "Quartet " + APPS[appName],
    icon: iconFor(appName),
    backgroundColor: "#f3f4f7",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: true
    }
  });

  windows.set(key, win);
  win.on("closed", () => windows.delete(key));
  win.once("ready-to-show", () => { if(!smoke) win.show(); });
  /* Belt and braces: if the platform never fires ready-to-show, still show. */
  win.webContents.once("did-finish-load", () => { if(!smoke) win.show(); });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if(/^https?:/i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });

  win.loadURL("quartet://app/index.html" + (appName ? "?app=" + appName : ""));
  return win;
}

function openApp(appName, fileId){
  if(!APPS[appName]) return null;
  const already = windows.get(appName);
  const win = createWindow(appName);

  if(fileId){
    if(already && !already.webContents.isLoading()){
      already.webContents.send("quartet:open-file", fileId);
    } else {
      win.webContents.once("did-finish-load", () => win.webContents.send("quartet:open-file", fileId));
    }
  }
  if(!smoke){ win.show(); win.focus(); }
  return win;
}

/* ------------------------------------------------------------------ menu */

function buildMenu(){
  const appMenu = {
    label: "Quartet",
    submenu: [
      {
        label: "Office home",
        accelerator: "CmdOrCtrl+0",
        click(){ createWindow(null); }
      },
      { type: "separator" }
    ].concat(APP_NAMES.map((name, i) => ({
      label: APPS[name],
      accelerator: "CmdOrCtrl+" + (i + 1),
      click(){ openApp(name); }
    }))).concat([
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
      var probe = { app: window.App ? "loaded" : "missing", desktop: false, store: false, apps: "", active: "", single: "" };
      try { probe.desktop = !!(window.desktop && window.desktop.isDesktop); } catch(e){ probe.desktop = String(e); }
      try {
        localStorage.setItem("quartet.__smoke", "1");
        probe.store = localStorage.getItem("quartet.__smoke") === "1";
        localStorage.removeItem("quartet.__smoke");
      } catch(e){ probe.store = String(e); }
      if(window.App){
        probe.apps = Object.keys(App.apps).sort().join(",");
        probe.single = App.singleApp || "";
      }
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
  console.log("SMOKE_BUILD " + (packagedApp || "(dev)") + " profile=" + app.getPath("userData") +
    " icon=" + (iconFor(packagedApp) ? path.basename(iconFor(packagedApp)) : "(none)"));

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
      await c.clear();
      out.cleared = (await c.read()).configured === false;
      return out;
    })()`);
  } catch(e){
    console.log("SMOKE_CONNECTORS_FAIL " + (e && e.stack ? e.stack : e));
  }
  console.log("SMOKE_CONNECTORS " + JSON.stringify(connectors));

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
      out.stage = Math.round(document.querySelector(".photo-stage").getBoundingClientRect().height);
      out.inspector = Math.round(document.querySelector(".photo-inspector").getBoundingClientRect().width);
      return out;
    })()`);
  } catch(e){
    console.log("SMOKE_PHOTOS_FAIL " + (e && e.stack ? e.stack : e));
  }
  console.log("SMOKE_PHOTOS " + JSON.stringify(photos));

  /* Exercise the cross-app hand-off: make a workbook here, ask the shell to
     open it in a Sheets window, then read that window back. */
  let handoff = null;
  try {
    const id = await win.webContents.executeJavaScript(
      'App.Files.create("sheet", "__smoke sheet", { active:0, tabs:[{ name:"Sheet1", cells:{ A1:"7" }, style:{}, charts:[] }] }).id');
    await win.webContents.executeJavaScript("window.desktop.openApp('sheets', " + JSON.stringify(id) + ")");
    const sheetsWin = await waitForWindow("sheets", 5000);
    if(sheetsWin){
      if(sheetsWin.webContents.isLoading()){
        await new Promise(resolve => sheetsWin.webContents.once("did-finish-load", resolve));
      }
      await new Promise(resolve => setTimeout(resolve, 300));
      handoff = await sheetsWin.webContents.executeJavaScript(
        '({ name: document.querySelector("#sheet-name").value, ' +
        'cell: (document.querySelector(\'#sheet td[data-r="0"][data-c="0"]\') || {}).textContent, ' +
        'title: document.title })');
    }
    await win.webContents.executeJavaScript(
      'App.Files.all().filter(f => f.name === "__smoke sheet").forEach(f => App.Files.remove(f.id))');
  } catch(e){
    console.log("SMOKE_HANDOFF_FAIL " + (e && e.stack ? e.stack : e));
  }
  console.log("SMOKE_HANDOFF " + JSON.stringify(handoff));

  const ok = result.app === "loaded" && result.desktop === true && result.store === true &&
    result.apps === "docs,photos,sheets,slides" &&
    !!handoff && handoff.name === "__smoke sheet" && handoff.cell === "7" &&
    !!features && features.ruleFill === "rgb(255, 0, 0)" &&
    features.containsFill === "rgb(0, 255, 0)" &&
    features.slideTheme === "midnight" && features.slideLayout === "title" &&
    features.backstage === true && features.backstageClosed === true &&
    features.masterBg === "#112233" && features.masterInk === "#ffeecc" &&
    features.masterAutoInk === "#f7f4ff" && features.masterAutoMuted !== "" &&
    features.masterFont === "serif" && features.masterTitle === "1.2" &&
    features.buildRows === 2 &&
    !!growth && growth.before === 480 && growth.after === 900 &&
    growth.undone === "1" && growth.redone === "42" &&
    growth.goneAfterRemove === 0 && growth.backAfterUndo === 1 &&
    growth.structRows === 11 && growth.structCell === "12" && growth.structRule === "rgb(255, 0, 0)" &&
    growth.structUndoRows === 10 && growth.structUndoCell === "12" &&
    growth.backupOk === true && growth.backupCount >= 1 && growth.backupName === true &&
    growth.backupKept === 7 &&
    !!connectors && connectors.desktopApi === true && connectors.noCred === true &&
    connectors.saved === true && connectors.redacted === true && connectors.hasSecret === true &&
    connectors.view === true && connectors.tokenField === true && connectors.cleared === true &&
    !!mail && mail.desktopApi === true && mail.noCred === true && mail.rejected === true &&
    mail.saved === true && mail.redacted === true && mail.host === "127.0.0.1" &&
    mail.readBack === true && mail.sent === true && mail.delivered === true &&
    mail.deliveredMessage === true && mail.cleared === true && mail.gone === true &&
    !!v23 && v23.pptxImported === 1 && v23.pptxImportedTitle === "Smoke deck" &&
    v23.pptxImportedNumbers === true && v23.pptxImportedImages === 1 &&
    v23.xlsxStyles === true &&
    v23.xlsxStyledCell === true && v23.xlsxDateCell === true &&
    !!photos && photos.fabric === true && photos.opened === true &&
    photos.objects >= 2 && photos.adjusted === true && photos.png === true &&
    photos.bytes > 200 && photos.undo === true &&
    photos.twoX === true && photos.cropRatio === true && photos.ratioCleared === true &&
    photos.preset === true && photos.arrow === true && photos.badge === true &&
    photos.redacted === true && photos.objects2 >= 5 &&
    photos.tabs2 === 2 && photos.tabButtons === 2 && photos.backToFirst === true &&
    photos.saved === true && photos.projects >= 1 && photos.reopened === true &&
    photos.reopenedSize === "64x48" && photos.reopenedObjects >= 5 &&
    photos.stage > 200 && photos.inspector > 200;
  try { fs.unlinkSync(CONNECTOR_FILE); } catch(e){}
  app.exit(ok ? 0 : 1);
}

/* ---------------------------------------------------------------- startup */

/* One process owns the shared profile. Launching a different build hands its
   identity over in additionalData and the running process opens that window. */
if(!app.requestSingleInstanceLock({ app: packagedApp })){
  if(smoke) console.log("SMOKE_LOCKED another Quartet window owns the app");
  app.quit();
} else {
  if(smoke) console.log("SMOKE_START profile=" + app.getPath("userData"));
  app.on("second-instance", (event, argv, workingDir, additionalData) => {
    const wanted = additionalData && APPS[additionalData.app]
      ? additionalData.app
      : requestedApp(argv);
    if(wanted){ openApp(wanted); return; }
    const win = createWindow(null);
    if(!smoke){ win.show(); win.focus(); }
  });

  app.whenReady().then(() => {
    serve();
    buildMenu();

    ipcMain.on("quartet:open-app", (event, payload) => {
      const data = payload || {};
      if(!APPS[data.app]) return;
      openApp(data.app, data.fileId || null);
    });

    /* Automatic backups live on disk, not in localStorage: the renderer's store
       is only a few megabytes and already holds the documents themselves. */
    const backupDir = path.join(app.getPath("userData"), "backups");
    const validBackup = name => /^quartet-[0-9TZ:.\-]+\.json$/.test(String(name || "")) && String(name).indexOf("..") === -1;

    ipcMain.handle("quartet:backup-save", (event, payload) => {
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

    ipcMain.handle("quartet:backup-list", () => {
      try {
        return fs.readdirSync(backupDir).filter(validBackup).map(name => {
          const st = fs.statSync(path.join(backupDir, name));
          return { name, size: st.size, mtime: st.mtimeMs };
        }).sort((a, b) => b.mtime - a.mtime);
      } catch(e){ return []; }
    });

    ipcMain.handle("quartet:backup-read", (event, name) => {
      if(!validBackup(name)) throw new Error("Not a Quartet backup name.");
      return fs.readFileSync(path.join(backupDir, String(name)), "utf8");
    });

    /* Photo projects hold image data, so like the backups they live on disk.
       The renderer edits in memory and writes a project here after each burst;
       the newest ten are kept so the folder cannot grow without limit. */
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
          .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      } catch(e){ return []; }
    }

    ipcMain.handle("quartet:photo-save", (event, payload) => {
      const data = payload || {};
      const id = String(data.id || "");
      if(!validPhotoId(id)) return { ok: false, error: "bad photo id" };
      try {
        fs.mkdirSync(photoDir, { recursive: true });
        const project = data.project || {};
        const text = JSON.stringify(project);
        fs.writeFileSync(path.join(photoDir, id + ".json"), text, "utf8");
        fs.writeFileSync(photoMetaFile(id), JSON.stringify({
          id,
          name: String(project.name || "Photo"),
          w: project.w || 0,
          h: project.h || 0,
          bytes: text.length,
          updatedAt: project.savedAt || Date.now()
        }), "utf8");
        photoList().slice(10).forEach(old => {
          try { fs.unlinkSync(path.join(photoDir, old.id + ".json")); } catch(e){}
          try { fs.unlinkSync(photoMetaFile(old.id)); } catch(e){}
        });
        return { ok: true, id };
      } catch(e){
        return { ok: false, error: String((e && e.message) || e) };
      }
    });

    ipcMain.handle("quartet:photo-list", () => photoList());

    ipcMain.handle("quartet:photo-read", (event, id) => {
      if(!validPhotoId(id)) throw new Error("Not a photo project id.");
      return fs.readFileSync(path.join(photoDir, String(id) + ".json"), "utf8");
    });

    ipcMain.handle("quartet:photo-remove", (event, id) => {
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

    ipcMain.handle("quartet:pdf-save", async (event, payload) => {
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
    function zipEntries(buf){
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
            out[name] = method === 8 ? zlib.inflateRawSync(raw) : Buffer.from(raw);
          } catch(e){ /* skip an entry we cannot expand */ }
        }
        at += 46 + nameLen + extraLen + commentLen;
      }
      return out;
    }

    ipcMain.handle("quartet:xlsx-pick", async event => {
      const owner = BrowserWindow.fromWebContents(event.sender);
      const openOptions = {
        title: "Open a workbook",
        properties: ["openFile"],
        filters: [{ name: "Excel workbook", extensions: ["xlsx"] }]
      };
      const picked = owner
        ? await dialog.showOpenDialog(owner, openOptions)
        : await dialog.showOpenDialog(openOptions);
      if(picked.canceled || !picked.filePaths.length) return { ok: false, canceled: true };
      const file = picked.filePaths[0];
      try {
        const stat = await fs.promises.stat(file);
        if(stat.size > 50 * 1024 * 1024) return { ok: false, error: "That workbook is larger than 50 MB." };
        const entries = zipEntries(await fs.promises.readFile(file));
        const xml = {};
        Object.keys(entries).forEach(name => {
          if(/\.(xml|rels)$/i.test(name) && entries[name].length < 12 * 1024 * 1024){
            xml[name] = entries[name].toString("utf8");
          }
        });
        return { ok: true, name: path.basename(file), entries: xml };
      } catch(e){
        return { ok: false, error: "That file is not a readable .xlsx workbook." };
      }
    });

    /* ------------------------------------------------------ PPTX reading */
    /* Same container helper as XLSX: expand the ZIP and hand the renderer the
       presentation and slide XML it parses, plus supported media as data URLs.
       Nothing outside the deck's own parts is read. */
    ipcMain.handle("quartet:pptx-pick", async event => {
      const owner = BrowserWindow.fromWebContents(event.sender);
      const openOptions = {
        title: "Open a PowerPoint deck",
        properties: ["openFile"],
        filters: [{ name: "PowerPoint presentation", extensions: ["pptx"] }]
      };
      const picked = owner
        ? await dialog.showOpenDialog(owner, openOptions)
        : await dialog.showOpenDialog(openOptions);
      if(picked.canceled || !picked.filePaths.length) return { ok: false, canceled: true };
      const file = picked.filePaths[0];
      try {
        const stat = await fs.promises.stat(file);
        if(stat.size > 80 * 1024 * 1024) return { ok: false, error: "That deck is larger than 80 MB." };
        const entries = zipEntries(await fs.promises.readFile(file));
        const parts = {};
        Object.keys(entries).forEach(name => {
          if(!/^ppt\/(presentation\.xml|slides\/slide\d+\.xml|slides\/_rels\/slide\d+\.xml\.rels|_rels\/presentation\.xml\.rels)$/i.test(name)) return;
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
        return { ok: true, name: path.basename(file), parts, media };
      } catch(e){
        return { ok: false, error: "That file is not a readable .pptx deck." };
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

    ipcMain.handle("quartet:version-save", (event, payload) => {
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

    ipcMain.handle("quartet:version-list", (event, id) => versionFiles(id));

    ipcMain.handle("quartet:version-read", (event, payload) => {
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

    function readConnectors(){
      try {
        const data = JSON.parse(fs.readFileSync(CONNECTOR_FILE, "utf8"));
        return data && typeof data === "object" ? data : {};
      } catch(e){ return {}; }
    }

    function writeConnectors(data){
      fs.mkdirSync(path.dirname(CONNECTOR_FILE), { recursive: true });
      fs.writeFileSync(CONNECTOR_FILE, JSON.stringify(data, null, 2), { encoding: "utf8", mode: 0o600 });
    }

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

    ipcMain.handle("quartet:connector-read", () => discordPublic());

    ipcMain.handle("quartet:connector-save", (event, payload) => {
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

    ipcMain.handle("quartet:connector-clear", () => {
      const all = readConnectors();
      delete all.discord;
      try { writeConnectors(all); }
      catch(e){ return { ok: false, error: "Could not clear the connector settings." }; }
      return { ok: true };
    });

    ipcMain.handle("quartet:discord-verify", async () => {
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

    ipcMain.handle("quartet:discord-guilds", async () => {
      const d = discordSaved();
      const token = d && d.mode === "bot" ? cleanToken(d.token) : "";
      if(!token) return { ok: false, error: "Save a bot token first." };
      const res = await discordFetch(DISCORD + "/users/@me/guilds", { method: "GET" }, token);
      if(!res.ok) return res;
      return { ok: true, guilds: (res.body || []).map(g => ({ id: String(g.id), name: String(g.name) })) };
    });

    ipcMain.handle("quartet:discord-channels", async (event, guildId) => {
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

    ipcMain.handle("quartet:discord-send", async (event, payload) => {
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

    ipcMain.handle("quartet:webhook-read", () => hookPublic());

    ipcMain.handle("quartet:webhook-save", (event, payload) => {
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

    ipcMain.handle("quartet:webhook-clear", () => {
      const all = readConnectors();
      delete all.webhook;
      try { writeConnectors(all); }
      catch(e){ return { ok: false, error: "Could not clear the connector settings." }; }
      return { ok: true };
    });

    ipcMain.handle("quartet:webhook-verify", () => hookPost("Quartet Office is connected."));

    ipcMain.handle("quartet:webhook-send", (event, payload) => {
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

    ipcMain.handle("quartet:mail-read", () => mailPublic());

    ipcMain.handle("quartet:mail-save", (event, payload) => {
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

    ipcMain.handle("quartet:mail-clear", () => {
      const all = readConnectors();
      delete all.mail;
      try { writeConnectors(all); }
      catch(e){ return { ok: false, error: "Could not clear the connector settings." }; }
      return { ok: true };
    });

    ipcMain.handle("quartet:mail-verify", () => {
      const cfg = mailSaved();
      if(!cfg) return { ok: false, error: "No mail account saved." };
      return smtpSession(cfg, null);
    });

    ipcMain.handle("quartet:mail-send", (event, payload) => {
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

    const win = createWindow(packagedApp || requestedApp(process.argv));
    if(smoke) runSmoke(win);
  });

  app.on("window-all-closed", () => {
    if(process.platform !== "darwin") app.quit();
  });

  app.on("activate", () => {
    if(BrowserWindow.getAllWindows().length === 0) createWindow(null);
  });
}
