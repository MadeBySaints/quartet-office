"use strict";

/* One app, one build. Quartet Office holds Docs, Sheets, Slides, Photos and the
   Connectors view behind one tab strip, so the portable and installer targets
   have nothing left to keep in step per program. */

const APP = { key: "office", name: "Quartet Office" };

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
  "package.json",
  "README.md",
  "BUILDING.md",
  "LICENSE",
  "THIRD_PARTY_NOTICES.md"
];

/* The one app registers the three native formats as Open With entries; it never
   takes over the user's default handler. Each format keeps its own ProgID so
   Windows can name it separately, and every command points at the same exe,
   which opens the matching tab. */
const ASSOCIATIONS = [
  { ext: "docx", progId: "Quartet.Docs.Document" },
  { ext: "xlsx", progId: "Quartet.Sheets.Workbook" },
  { ext: "pptx", progId: "Quartet.Slides.Presentation" }
];

module.exports = { APP, FILES, ASSOCIATIONS };
