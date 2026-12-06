"use strict";

/* One app, one build. Quartet Office holds Docs, Sheets, Slides, Photos and the
   Connectors view behind one tab strip, so the portable and installer targets
   have nothing left to keep in step per program. */

const APP = { key: "office", label: "Office", name: "Quartet Office" };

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

/* The one app registers the three native formats as Open With entries; it never
   takes over the user's default handler. Each format keeps its own ProgID so
   Windows can name it separately, and every command points at the same exe,
   which opens the matching tab. */
const ASSOCIATIONS = [
  { ext: "docx", progId: "Quartet.Docs.Document", label: "Quartet document" },
  { ext: "xlsx", progId: "Quartet.Sheets.Workbook", label: "Quartet workbook" },
  { ext: "pptx", progId: "Quartet.Slides.Presentation", label: "Quartet presentation" }
];

module.exports = { APP, FILES, ASSOCIATIONS };
