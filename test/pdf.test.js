"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const { textPage, imagePage, xrefStreamPage, objectStreamPage, encryptedPage } = require("./fixtures/pdf-builder.js");
const Pdf = require("../js/formats/pdf.js");

const options = {
  inflate: bytes => zlib.inflateSync(Buffer.from(bytes)),
  deflate: bytes => zlib.deflateSync(Buffer.from(bytes))
};

const CONTENT = [
  "BT /F1 24 Tf 72 720 Td (Quarterly Report) Tj ET",
  "BT /F1 12 Tf 72 670 Td (Revenue 7) Tj 0 -18 Td (Alpha 3) Tj ET",
  "0.8 0.8 0.8 RG 2 w 72 600 200 40 re S"
].join("\n");

test("reads a page, its text lines, font sizes and painted paths", async () => {
  const result = await Pdf.read(textPage(CONTENT), options);
  assert.equal(result.pageCount, 1);
  assert.equal(result.pages.length, 1);
  const page = result.pages[0];
  assert.equal(Math.round(page.space.width), 612);
  assert.equal(Math.round(page.space.height), 792);
  assert.deepEqual(page.lines.map(line => line.text), ["Quarterly Report", "Revenue 7", "Alpha 3"]);
  assert.equal(Math.round(page.lines[0].size), 24);
  assert.equal(Math.round(page.lines[1].size), 12);
  assert.ok(page.lines[0].y < page.lines[1].y, "the title is above the body");
  assert.ok(page.lines[0].y > 8 && page.lines[0].y < 11, "the title is near the top");
  assert.ok(page.paths >= 1, "the rectangle is a painted path");
  assert.match(page.svg, /^data:image\/svg\+xml;base64,/);
});

test("turns the page into a deck with an editable title and body", async () => {
  const result = await Pdf.read(textPage(CONTENT), options);
  const deck = Pdf.deckFrom(result, "Sample");
  assert.equal(deck.slides.length, 1);
  assert.equal(deck.slides[0].title, "Quarterly Report");
  assert.match(deck.slides[0].body, /Revenue 7/);
  assert.match(deck.slides[0].body, /Alpha 3/);
  assert.equal(deck.slides[0].texts.length, 3, "the page also carries positioned boxes");
  assert.equal(deck.slides[0].layout, "content");
  assert.equal(deck.slides[0].images.length, 1, "the painted path becomes one image layer");
  assert.match(deck.slides[0].images[0].src, /^data:image\/svg\+xml;base64,/);
  assert.ok(deck.slides[0].images[0].w <= 100 && deck.slides[0].images[0].h <= 100);
});

test("reads an xref stream and its Flate content", async () => {
  const result = await Pdf.read(xrefStreamPage(), options);
  assert.equal(result.pageCount, 1);
  assert.deepEqual(result.pages[0].lines.map(line => line.text), ["Xref stream"]);
});

test("reads objects stored inside an object stream", async () => {
  const result = await Pdf.read(objectStreamPage(), options);
  assert.equal(result.pageCount, 1);
  assert.deepEqual(result.pages[0].lines.map(line => line.text), ["Object stream"]);
});

test("keeps one positioned editable box per PDF text line", async () => {
  const result = await Pdf.read(textPage(CONTENT), options);
  const page = result.pages[0];
  assert.equal(page.texts.length, 3, "each line keeps its own box");
  assert.equal(page.texts[0].text, "Quarterly Report");
  assert.ok(page.texts[0].x > 30 && page.texts[0].x < 36, "the title starts where the PDF puts it");
  assert.ok(page.texts[0].y < 8, "the title sits near the top of the page");
  assert.ok(page.texts[0].size > 2.8 && page.texts[0].size < 3.3,
    "24 pt on a 792 pt page becomes 3.03% of the slide height");
  assert.ok(page.texts[0].w > 10, "the box is wide enough for the line");
  assert.equal(page.texts[0].color, "#000000");
  const deck = Pdf.deckFrom(result, "Positioned");
  assert.equal(deck.slides[0].texts.length, 3);
  assert.equal(deck.slides[0].texts[2].text, "Alpha 3");
  assert.ok(deck.slides[0].texts[2].y > deck.slides[0].texts[1].y, "lines keep their order");
  assert.equal(deck.slides[0].layout, "content");
});

test("imports form fields, notes and links as positioned boxes", async () => {
  const annots = [
    "<< /Type /Annot /Subtype /Text /Rect [72 400 96 424] /Contents (Remember this) >>",
    "<< /Type /Annot /Subtype /Link /Rect [72 360 200 380] /A << /S /URI /URI (https://example.com) >> >>",
    "<< /Type /Annot /Subtype /Widget /FT /Tx /T (Name) /V (Ada) /Rect [72 320 250 340] >>",
    "<< /Type /Annot /Subtype /Square /Rect [72 280 100 300] >>"
  ];
  const result = await Pdf.read(textPage(CONTENT, { annots }), options);
  const page = result.pages[0];
  assert.equal(page.annotations.length, 3);
  assert.equal(page.forms, 1);
  assert.equal(page.links, 1);
  assert.equal(page.annotationDropped, 1, "an unsupported annotation is counted, not invented");
  assert.deepEqual(page.annotations.map(item => item.kind), ["note", "link", "form"]);
  assert.equal(page.annotations[1].href, "https://example.com");
  assert.equal(page.annotations[2].text, "Ada");
  const deck = Pdf.deckFrom(result, "Annotated");
  assert.equal(deck.slides[0].texts.filter(box => box.kind === "note").length, 1);
  assert.equal(deck.slides[0].texts.filter(box => box.kind === "form").length, 1);
  assert.match(deck.slides[0].texts.filter(box => box.kind === "link")[0].html, /https:\/\/example\.com/);
});

test("applies a clipping path to painted vectors", async () => {
  const content = [
    "0.2 0.4 0.8 rg",
    "q 72 500 100 40 re W n 72 480 120 100 re f Q",
    "0.9 0.1 0.1 rg 300 500 80 60 re f"
  ].join("\n");
  const result = await Pdf.read(textPage(content), options);
  const svg = Buffer.from(result.pages[0].svg.split(",")[1], "base64").toString("utf8");
  assert.match(svg, /<clipPath id="clip\d+"[^>]*>/);
  assert.match(svg, /clip-path="url\(#clip\d+\)"/);
  const paths = (svg.match(/<path /g) || []).length;
  assert.ok(paths >= 3, "the clip path and both painted rectangles are present");
});

test("drops text that sits outside its clipping path", async () => {
  const content = [
    "q 72 700 150 40 re W n",
    "BT /F1 12 Tf 80 715 Td (Inside clip) Tj ET",
    "BT /F1 12 Tf 80 650 Td (Outside clip) Tj ET",
    "Q"
  ].join("\n");
  const result = await Pdf.read(textPage(content), options);
  assert.deepEqual(result.pages[0].lines.map(line => line.text), ["Inside clip"]);
  assert.deepEqual(result.pages[0].texts.map(box => box.text), ["Inside clip"]);
});

test("opens an encrypted PDF with an empty user password", async () => {
  for(const aes of [false, true]){
    const result = await Pdf.read(encryptedPage({ aes }), options);
    assert.deepEqual(result.pages[0].lines.map(line => line.text), ["Secret"],
      aes ? "AES-128 decrypts" : "RC4-40 decrypts");
  }
});

test("asks for a user password and decrypts with it", async () => {
  const bytes = encryptedPage({ password: "open sesame" });
  await assert.rejects(() => Pdf.read(bytes, options),
    error => error.code === "PDF_PASSWORD");
  const result = await Pdf.read(bytes, Object.assign({}, options, { password: "open sesame" }));
  assert.deepEqual(result.pages[0].lines.map(line => line.text), ["Secret"]);

  const aes = encryptedPage({ password: "open sesame", aes: true });
  await assert.rejects(() => Pdf.read(aes, options),
    error => error.code === "PDF_PASSWORD");
  const opened = await Pdf.read(aes, Object.assign({}, options, { password: "open sesame" }));
  assert.deepEqual(opened.pages[0].lines.map(line => line.text), ["Secret"]);
});

test("opens an encrypted PDF with its owner password", async () => {
  for(const aes of [false, true]){
    const bytes = encryptedPage({ password: "open sesame", owner: "owner", aes });
    const opened = await Pdf.read(bytes, Object.assign({}, options, { password: "owner" }));
    assert.deepEqual(opened.pages[0].lines.map(line => line.text), ["Secret"],
      aes ? "owner path with AES-128" : "owner path with RC4-40");
  }
});

/* encrypted-aes256.pdf and encrypted-aes256-empty.pdf were written once by
   pypdf's AES-256 writer from real.pdf. pypdf is not a project dependency; the
   bytes are committed so the R6 path stays covered offline. */
test("opens the committed AES-256 fixtures", async () => {
  const protectedBytes = new Uint8Array(fs.readFileSync(path.join(__dirname, "fixtures", "encrypted-aes256.pdf")));
  await assert.rejects(() => Pdf.read(protectedBytes, options),
    error => error.code === "PDF_PASSWORD");
  const opened = await Pdf.read(protectedBytes, Object.assign({}, options, { password: "open sesame" }));
  assert.equal(opened.pageCount, 1);
  assert.ok(opened.pages[0].texts.length >= 5, "positioned text survives R6 decryption");

  const emptyBytes = new Uint8Array(fs.readFileSync(path.join(__dirname, "fixtures", "encrypted-aes256-empty.pdf")));
  const empty = await Pdf.read(emptyBytes, options);
  assert.equal(empty.pages[0].texts[0].text, "Quarterly Report");
});

test("keeps a full-page fill as the page background", async () => {
  const content = [
    "0.1 0.1 0.1 rg 0 0 612 792 re f",
    "BT /F1 24 Tf 1 1 1 rg 72 720 Td (Dark page) Tj ET"
  ].join("\n");
  const result = await Pdf.read(textPage(content), options);
  assert.equal(result.pages[0].background, "#1a1a1a");
  assert.equal(result.pages[0].texts[0].color, "#ffffff");
  const deck = Pdf.deckFrom(result, "Dark");
  assert.equal(deck.master.bg, "#1a1a1a");
  assert.equal(deck.master.ink, "#f7f4ff");
});

test("keeps a JPEG picture and its placement", async () => {
  const result = await Pdf.read(imagePage({ jpeg: true }), options);
  const page = result.pages[0];
  assert.equal(page.images.length, 1);
  assert.match(page.images[0].src, /^data:image\/jpeg;base64,/);
  assert.ok(page.images[0].w > 10 && page.images[0].h > 10);
  assert.ok(page.images[0].x > 15 && page.images[0].x < 40);
  const deck = Pdf.deckFrom(result, "Figure");
  const image = deck.slides[0].images[0];
  assert.ok(image.w < 30, "the page is fitted into the 16:9 stage, not stretched");
});

test("decodes a Flate RGB picture into a PNG", async () => {
  const result = await Pdf.read(imagePage(), options);
  const image = result.pages[0].images[0];
  assert.match(image.src, /^data:image\/png;base64,/);
  assert.ok(image.src.length > 80);
  const bytes = Buffer.from(image.src.split(",")[1], "base64");
  assert.deepEqual(Array.from(bytes.subarray(0, 8)), [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
  assert.equal(bytes.readUInt32BE(16), 2, "PNG width");
  assert.equal(bytes.readUInt32BE(20), 2, "PNG height");
});

test("reads a ToUnicode CMap with bfchar and bfrange", () => {
  const map = Pdf.parseCMap(
    "begincmap\n" +
    "1 beginbfchar\n<41> <0051>\nendbfchar\n" +
    "1 beginbfrange\n<42> <44> <0062>\nendbfrange\n" +
    "endcmap");
  assert.equal(map.get(0x41), "Q");
  assert.equal(map.get(0x42), "b");
  assert.equal(map.get(0x43), "c");
  assert.equal(map.get(0x44), "d");
});

test("a page with only a picture still imports", async () => {
  const result = await Pdf.read(imagePage(), options);
  const deck = Pdf.deckFrom(result, "Scan");
  assert.equal(deck.slides[0].title, "");
  assert.equal(deck.slides[0].layout, "blank");
  assert.equal(deck.slides[0].images.length, 1);
});

test("reads the committed sample with its two font sizes and table lines", async () => {
  const bytes = new Uint8Array(fs.readFileSync(path.join(__dirname, "fixtures", "sample.pdf")));
  const result = await Pdf.read(bytes, options);
  assert.equal(result.pageCount, 1);
  const lines = result.pages[0].lines.map(line => line.text);
  assert.equal(lines[0], "Quarterly Report");
  assert.ok(lines.indexOf("Item Total") !== -1, "table columns join on one line");
  assert.ok(lines.indexOf("Alpha 7") !== -1);
  assert.ok(lines.indexOf("Beta 8") !== -1);
  assert.ok(result.pages[0].paths >= 2, "the rule and the shaded block are painted");
  const deck = Pdf.deckFrom(result, "Sample");
  assert.equal(deck.slides[0].title, "Quarterly Report");
  assert.match(deck.slides[0].body, /Alpha 7/);
});

test("registers PDF with the one format picker", () => {
  const previous = global.window;
  let registered = null;
  global.window = { App: { importers: { register(def){ registered = def; } } } };
  delete require.cache[require.resolve("../js/formats/pdf.js")];
  const fresh = require("../js/formats/pdf.js");
  assert.ok(registered, "a reader must register itself");
  assert.equal(registered.app, "slides");
  assert.deepEqual(registered.exts, ["pdf"]);
  assert.equal(typeof fresh.read, "function");
  delete require.cache[require.resolve("../js/formats/pdf.js")];
  global.window = previous;
});

/* LibreOffice wrote real.pdf from a small HTML page. Its text uses TJ arrays,
   which the first parser revision dropped; this is the regression guard. */
test("a LibreOffice-written PDF keeps its text runs and positions", async () => {
  const bytes = new Uint8Array(fs.readFileSync(path.join(__dirname, "fixtures", "real.pdf")));
  const result = await Pdf.read(bytes, options);
  assert.equal(result.pageCount, 1);
  assert.ok(result.textBlocks >= 7, "every paragraph and table row is a text block");
  const lines = result.pages[0].lines;
  assert.equal(lines[0].text, "Quarterly Report");
  assert.equal(Math.round(lines[0].size), 24);
  assert.ok(lines.some(line => line.text === "Revenue grew 12% this quarter."));
  assert.ok(lines.some(line => line.text === "Item Total"));
  assert.ok(lines.some(line => line.text === "Alpha 7"));
  assert.ok(lines[0].y < 10 && lines[0].x > 5, "the title keeps its page position");
  const deck = Pdf.deckFrom(result, "Real");
  assert.equal(deck.slides[0].title, "Quarterly Report");
  assert.match(deck.slides[0].body, /Revenue grew 12%/);
  assert.match(deck.slides[0].body, /Alpha 7/);
});
