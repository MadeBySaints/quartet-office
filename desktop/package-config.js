"use strict";

/* One source of truth for the files both Windows targets ship.

   The portable and NSIS builds used to keep separate copies of this list, and
   the installer's copy drifted: it missed presenter.html and the two smoke
   probes. Keeping the list here means a file added for one target is present
   in the other. */

const APPS = { office: "Office", docs: "Docs", sheets: "Sheets", slides: "Slides", photos: "Photos" };

const FILES = [
  "index.html",
  "presenter.html",
  "styles.css",
  "js/**/*",
  "vendor/**/*",
  "desktop/main.js",
  "desktop/preload.js",
  "desktop/asset-path.js",
  "desktop/smoke-sheets.js",
  "desktop/smoke-slides.js",
  "package.json"
];

/* Only the formats an app actually writes. Office and Photos open no single
   document type, so their installers register no association. The installer
   registers these as Open With entries: it never takes over the user's
   default handler. */
const ASSOCIATIONS = {
  docs: [{ ext: "docx", progId: "Quartet.Docs.Document" }],
  sheets: [{ ext: "xlsx", progId: "Quartet.Sheets.Workbook" }],
  slides: [{ ext: "pptx", progId: "Quartet.Slides.Presentation" }]
};

module.exports = { APPS, FILES, ASSOCIATIONS };
