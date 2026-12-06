"use strict";

/* Development-only screenshot run for the README. It starts the real renderer
   with the real preload, seeds a scratch profile, opens one file in each app and
   captures the page. It is not part of the packaged app. */

const { app, BrowserWindow, protocol, ipcMain } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const { serveAsset } = require("./asset-path");

const ROOT = path.join(__dirname, "..");
const OUT = path.join(ROOT, "docs", "screenshots");
const PROFILE = process.env.QUARTET_USER_DATA
  ? path.resolve(process.env.QUARTET_USER_DATA)
  : path.join(app.getPath("temp"), "quartet-readme-shots");

app.setPath("userData", PROFILE);

protocol.registerSchemesAsPrivileged([{
  scheme: "quartet",
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true }
}]);

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

app.whenReady().then(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  fs.mkdirSync(PROFILE, { recursive: true });

  protocol.handle("quartet", async request => {
    const result = await serveAsset(ROOT, request.url);
    return new Response(result.body, {
      status: result.status,
      headers: result.type ? { "content-type": result.type } : {}
    });
  });

  /* The renderer owns no Node, but its normal desktop bridge still expects
     these harmless answers during startup and photo autosave. */
  ipcMain.handle("quartet:backup-save", () => ({ ok: true, name: "readme.json" }));
  ipcMain.handle("quartet:backup-list", () => []);
  ipcMain.handle("quartet:backup-read", () => "");
  ipcMain.handle("quartet:photo-save", () => ({ ok: true }));
  ipcMain.handle("quartet:photo-list", () => []);
  ipcMain.handle("quartet:photo-read", () => null);
  ipcMain.handle("quartet:photo-remove", () => ({ ok: true }));
  ipcMain.handle("quartet:photo-prune", () => ({ ok: true }));
  ipcMain.handle("quartet:photo-pin", () => ({ ok: true }));
  ipcMain.handle("quartet:version-save", () => ({ ok: true }));
  ipcMain.handle("quartet:version-list", () => []);
  ipcMain.handle("quartet:version-read", () => "");
  ipcMain.handle("quartet:open-external", () => ({ ok: true, opened: false }));

  const win = new BrowserWindow({
    width: 1440,
    height: 1000,
    show: true,
    backgroundColor: "#fffdf8",
    title: "Quartet Office — README",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  await win.loadURL("quartet://app/index.html");
  await wait(900);

  const seeded = await win.webContents.executeJavaScript(`(async function(){
    App.theme.set("light");
    App.store.set("startApp", "docs");

    var doc = App.Files.create("doc", "Q4 launch notes", { html:
      "<h2>One window. Four programs. Nothing leaves this machine.</h2>" +
      "<p>Quartet Office keeps documents, workbooks, decks and photo projects in a single local profile. " +
      "There is no account, no cloud and no telemetry.</p>" +
      "<p><b>This quarter we focused on the parts that usually send you to three different apps:</b></p>" +
      "<ul><li>Write a brief in Docs and hand its table to Sheets.</li>" +
      "<li>Pull a chart from Sheets into a deck.</li>" +
      "<li>Polish a photo and drop it into either one.</li></ul>" +
      "<table><thead><tr><th>Workstream</th><th>Owner</th><th>Status</th></tr></thead>" +
      "<tbody><tr><td>Launch brief</td><td>Maya</td><td>Ready for review</td></tr>" +
      "<tr><td>Budget model</td><td>Jon</td><td>On track</td></tr>" +
      "<tr><td>All-hands deck</td><td>Rae</td><td>Drafting</td></tr></tbody></table>" +
      "<p><i>Everything in this screenshot was seeded into a scratch profile for the README.</i></p>"
    });
    App.apps.docs.open(doc.id);

    var book = App.Files.create("sheet", "Q4 launch budget", { active: 0,
      names: { TOTAL: "Budget!C10:C10" },
      tabs: [{
        name: "Budget",
        cells: {
          A1: "Q4 LAUNCH BUDGET", A2: "Updated 6 Dec 2026",
          A4: "Workstream", B4: "Owner", C4: "Planned", D4: "Spent", E4: "Remaining", F4: "Status",
          A5: "Brand campaign", B5: "Maya", C5: "12000", D5: "8400", E5: "=C5-D5", F5: "On track",
          A6: "Product film", B6: "Rae", C6: "9000", D6: "6100", E6: "=C6-D6", F6: "On track",
          A7: "Launch event", B7: "Jon", C7: "6500", D7: "7200", E7: "=C7-D7", F7: "At risk",
          A8: "Partner kit", B8: "Maya", C8: "3200", D8: "1800", E8: "=C8-D8", F8: "On track",
          A9: "Contingency", B9: "Jon", C9: "2500", D9: "650", E9: "=C9-D9", F9: "Open",
          A10: "Total", B10: "", C10: "=SUM(C5:C9)", D10: "=SUM(D5:D9)", E10: "=SUM(E5:E9)", F10: ""
        },
        style: {
          A1: { b: 1, bg: "#f0e6d2" }, A2: { italics: 1 },
          A4: { b: 1, bg: "#e8e1d0", bd: "all" }, B4: { b: 1, bg: "#e8e1d0", bd: "all" },
          C4: { b: 1, bg: "#e8e1d0", bd: "all", a: "right" }, D4: { b: 1, bg: "#e8e1d0", bd: "all", a: "right" },
          E4: { b: 1, bg: "#e8e1d0", bd: "all", a: "right" }, F4: { b: 1, bg: "#e8e1d0", bd: "all" },
          C5: { f: "money" }, D5: { f: "money" }, E5: { f: "money" },
          C6: { f: "money" }, D6: { f: "money" }, E6: { f: "money" },
          C7: { f: "money" }, D7: { f: "money" }, E7: { f: "money", b: 1 },
          C8: { f: "money" }, D8: { f: "money" }, E8: { f: "money" },
          C9: { f: "money" }, D9: { f: "money" }, E9: { f: "money" },
          C10: { f: "money", b: 1, bg: "#f7f1e5" }, D10: { f: "money", b: 1, bg: "#f7f1e5" },
          E10: { f: "money", b: 1, bg: "#f7f1e5" }
        },
        charts: [],
        rules: [{ type: "contains", a: "At risk", color: "#f6d6d2", r1: 4, c1: 5, r2: 9, c2: 5 }],
        merges: [{ r1: 0, c1: 0, r2: 0, c2: 5 }],
        widths: { 0: 170, 1: 90, 2: 100, 3: 100, 4: 110, 5: 120 },
        heights: {}
      }]
    });
    App.apps.sheets.open(book.id);

    var deck = App.Files.create("deck", "Autumn all-hands", {
      accent: "#c43e1c", theme: "crown", index: 1, transition: "fade", numbers: true,
      master: { bg: "", ink: "", font: "serif", title: 100, body: 100 },
      slides: [
        { title: "QUARTET OFFICE", body: "One window. Four programs. Yours.", notes: "Welcome.", img: "", images: [], layout: "title", builds: {} },
        { title: "What ships in 3.0", body: "Docs that can hand a table to Sheets.\\nSheets that can hand a chart to Slides.\\nSlides that can hand an image to Docs.\\nPhotos that can do all of the above.", notes: "Keep it local.", img: "", images: [], layout: "content", builds: { body: "fade" } },
        { title: "Built for the desktop", body: "Offline by default.\\nBackups you can hold.\\nCredentials you own.", notes: "Close on the privacy story.", img: "", images: [], layout: "section", builds: {} }
      ]
    });
    App.apps.slides.open(deck.id);

    App.goTo("photos");
    var canvas = document.createElement("canvas");
    canvas.width = 1200;
    canvas.height = 800;
    var ctx = canvas.getContext("2d");
    var grad = ctx.createLinearGradient(0, 0, 1200, 800);
    grad.addColorStop(0, "#0b0e16");
    grad.addColorStop(0.55, "#243054");
    grad.addColorStop(1, "#b46a3c");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1200, 800);
    ctx.globalAlpha = 0.22;
    ctx.fillStyle = "#f6c96b";
    ctx.beginPath();
    ctx.arc(930, 180, 260, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = "rgba(255,255,255,.35)";
    ctx.lineWidth = 2;
    ctx.strokeRect(70, 70, 1060, 660);
    ctx.fillStyle = "#fff7e8";
    ctx.font = "700 76px Georgia, serif";
    ctx.fillText("FIELD NOTES", 110, 340);
    ctx.font = "34px Georgia, serif";
    ctx.fillStyle = "rgba(255,247,232,.82)";
    ctx.fillText("AUTUMN 2026  ·  QUARTET OFFICE", 116, 400);
    ctx.font = "22px Georgia, serif";
    ctx.fillStyle = "rgba(255,247,232,.6)";
    ctx.fillText("Make something worth keeping.", 116, 650);
    await App.apps.photos.openDataURL(canvas.toDataURL("image/jpeg", 0.92), "Field notes poster");

    App.goTo("docs");
    return { ok: true };
  })()`);
  if(!seeded || !seeded.ok) throw new Error("seeding failed");

  const tabs = ["docs", "sheets", "slides", "photos"];
  for(const tab of tabs){
    await win.webContents.executeJavaScript(`App.goTo(${JSON.stringify(tab)}); true`);
    await wait(250);
    await win.webContents.executeJavaScript(
      `var toast = document.getElementById("toast"); if(toast) toast.classList.remove("on"); true`);
    await wait(250);
    const image = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, tab + ".png"), image.toPNG());
    console.log("README_SHOT " + tab + ".png " + image.getSize().width + "x" + image.getSize().height);
  }

  console.log("README_SHOTS_OK " + OUT);
  app.quit();
}).catch(error => {
  console.error("README_SHOTS_FAIL " + (error && error.stack ? error.stack : error));
  app.exit(1);
});
