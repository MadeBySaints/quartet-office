"use strict";

/* Writes the committed PDF fixtures:

     node test/fixtures/build-pdf.js
*/

const fs = require("node:fs");
const path = require("node:path");
const { textPage, imagePage } = require("./pdf-builder.js");

const OUT = __dirname;

const CONTENT = [
  "BT /F1 30 Tf 72 720 Td (Quarterly Report) Tj ET",
  "BT /F1 11 Tf 72 682 Td (Revenue grew 12% this quarter.) Tj ET",
  "BT /F1 10 Tf 72 650 Td (Item) Tj 220 0 Td (Total) Tj ET",
  "BT /F1 10 Tf 72 632 Td (Alpha) Tj 220 0 Td (7) Tj ET",
  "BT /F1 10 Tf 72 614 Td (Beta) Tj 220 0 Td (8) Tj ET",
  "0.72 0.72 0.72 RG 0.7 w 72 604 m 372 604 l S",
  "0.85 0.88 0.95 rg 72 520 240 54 re f"
].join("\n");

fs.writeFileSync(path.join(OUT, "sample.pdf"), textPage(CONTENT));
fs.writeFileSync(path.join(OUT, "sample-figure.pdf"), imagePage());

["sample.pdf", "sample-figure.pdf"].forEach(name => {
  console.log(name, fs.statSync(path.join(OUT, name)).size + " bytes");
});
