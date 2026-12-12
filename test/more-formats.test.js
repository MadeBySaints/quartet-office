"use strict";

/* Extra import formats: flat OpenDocument, OpenDocument drawings, iWork and
   WordPerfect. The flat and ODG fixtures were written by LibreOffice:

     soffice --headless --convert-to fodt --outdir test/fixtures test/fixtures/sample.odt
     soffice --headless --convert-to fods --outdir test/fixtures test/fixtures/real.ods
     soffice --headless --convert-to fodp --outdir test/fixtures test/fixtures/real.odp
     soffice --headless --convert-to odg  --outdir test/fixtures <a flat drawing>.fodg

   The iWork and WordPerfect fixtures are built in this file so no binary sample
   is needed for the newer IWA package. */

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const FIXTURES = path.join(__dirname, "fixtures");
const Pdf = require("../js/formats/pdf.js");

const pdfOptions = {
  inflate: bytes => zlib.inflateSync(Buffer.from(bytes)),
  deflate: bytes => zlib.deflateSync(Buffer.from(bytes))
};

const calls = { docs: [], created: [], toasts: [] };
const App = {
  toast(message){ calls.toasts.push(String(message)); },
  files: {
    create(kind, name, data){
      calls.created.push({ kind, name, data });
      return { id: "fixture-file", kind, name };
    }
  },
  apps: {
    docs: {
      createWith(html, label){
        calls.docs.push({ html, label });
        return { id: "fixture-doc", kind: "doc", name: label };
      }
    },
    sheets: { open(){} },
    slides: { open(){} }
  },
  pdfEdit: {
    read(bytes){ return Pdf.read(bytes, pdfOptions); },
    deckFrom: Pdf.deckFrom
  }
};

global.window = {
  App,
  desktop: { formats: { pick(){ return Promise.resolve(null); } } }
};

const Importers = require("../js/importers.js");
const FlatOdf = require("../js/formats/flat-odf.js");
const Odg = require("../js/formats/odg.js");
const Iwork = require("../js/formats/iwork.js");
const Wpd = require("../js/formats/wpd.js");

const encode = text => new TextEncoder().encode(text);

function unzip(bytes){
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for(let at = bytes.length - 22; at >= 0; at--){
    if(view.getUint32(at, true) === 0x06054b50){ eocd = at; break; }
  }
  assert.notEqual(eocd, -1, "a readable ZIP end record");
  const count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  const files = {};
  for(let index = 0; index < count; index++){
    const method = view.getUint16(at + 10, true);
    const compressed = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const extra = view.getUint16(at + 30, true);
    const comment = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const localName = view.getUint16(local + 26, true);
    const localExtra = view.getUint16(local + 28, true);
    const start = local + 30 + localName + localExtra;
    const raw = bytes.subarray(start, start + compressed);
    files[name] = method === 8 ? new Uint8Array(zlib.inflateRawSync(raw)) : raw;
    at += 46 + nameLength + extra + comment;
  }
  return files;
}

function zipFixture(name){
  return unzip(new Uint8Array(fs.readFileSync(path.join(FIXTURES, name))));
}

function contextOf(name, ext, entries, zip){
  return Importers.context({ ok: true, name: name, ext: ext, zip: zip !== false, entries: entries });
}

function pickWith(payload){
  global.window.desktop.formats.pick = () => Promise.resolve(payload);
}

test("flat OpenDocument text, sheet and deck read their bodies", () => {
  const text = fs.readFileSync(path.join(FIXTURES, "sample.fodt"), "utf8");
  const doc = FlatOdf.readText(text);
  assert.match(doc.html, /<h1>Quarterly Report<\/h1>/);
  assert.match(doc.html, /<b>grew 12%<\/b>/);
  assert.match(doc.html, /<table>/);
  assert.match(doc.html, /<img src="data:image\/png;base64,/, "flat pictures are base64");

  const sheet = FlatOdf.readSheet(fs.readFileSync(path.join(FIXTURES, "real.fods"), "utf8"));
  assert.equal(sheet.tabs[0].name, "sheet");
  assert.equal(sheet.tabs[0].cells.A1, "item");
  assert.equal(sheet.tabs[0].cells.B2, "7");

  const deck = FlatOdf.readDeck(fs.readFileSync(path.join(FIXTURES, "real.fodp"), "utf8"));
  assert.equal(deck.slides.length, 2);
  assert.equal(deck.slides[0].title, "Quarterly Report");
  assert.equal(deck.slides[0].body, "Revenue grew 12%");
  assert.equal(deck.slides[1].title, "Next steps");
});

test("a flat document is refused by the wrong app reader", () => {
  const text = fs.readFileSync(path.join(FIXTURES, "sample.fodt"), "utf8");
  assert.throws(() => FlatOdf.readSheet(text), /not an OpenDocument spreadsheet/);
  assert.throws(() => FlatOdf.readDeck(text), /not an OpenDocument presentation/);
  assert.throws(() => FlatOdf.read("<p>not ODF</p>"), /not a flat OpenDocument file/);
});

test("an OpenDocument drawing opens as a deck and keeps its text", () => {
  const entries = zipFixture("sample.odg");
  const ctx = contextOf("poster.odg", "odg", entries);
  const out = Odg.read(ctx);
  assert.equal(out.slides.length, 1);
  assert.equal(out.slides[0].title, "Quarterly Poster");
  assert.equal(out.slides[0].body, "Revenue grew 12%");
  assert.equal(out.shapes, 0);
});

test("an OpenDocument drawing keeps a picture and its page geometry", () => {
  const png = Uint8Array.from(Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64"));
  const content = '<?xml version="1.0" encoding="UTF-8"?>' +
    '<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" ' +
    'xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" ' +
    'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" ' +
    'xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" ' +
    'xmlns:xlink="http://www.w3.org/1999/xlink"><office:body><office:drawing>' +
    '<draw:page draw:name="Poster">' +
    '<draw:frame svg:x="2cm" svg:y="1cm" svg:width="8cm" svg:height="6cm">' +
    '<draw:image xlink:href="Pictures/p.png"/></draw:frame>' +
    '<draw:frame svg:x="2cm" svg:y="9cm" svg:width="12cm" svg:height="2cm">' +
    '<draw:text-box><text:p>Poster title</text:p></draw:text-box></draw:frame>' +
    '</draw:page></office:drawing></office:body></office:document-content>';
  const out = Odg.read(contextOf("poster.odg", "odg", {
    "content.xml": encode(content), "Pictures/p.png": png
  }));
  assert.equal(out.slides[0].title, "Poster title");
  assert.equal(out.slides[0].images.length, 1);
  assert.match(out.slides[0].images[0].src, /^data:image\/png;base64,/);
  assert.ok(out.slides[0].images[0].w > 0 && out.slides[0].images[0].h > 0);
});

test("the registry opens a .odg as a deck", async () => {
  pickWith({ ok: true, name: "poster.odg", ext: "odg", zip: true, entries: zipFixture("sample.odg") });
  const before = calls.created.length;
  const meta = await Importers.open("slides");
  assert.equal(meta.kind, "deck");
  assert.equal(calls.created.length, before + 1);
  const created = calls.created[calls.created.length - 1];
  assert.equal(created.name, "poster");
  assert.equal(created.data.slides[0].title, "Quarterly Poster");
});

test("iWork Pages/Keynote/Numbers read the embedded preview PDF", async () => {
  const preview = new Uint8Array(fs.readFileSync(path.join(FIXTURES, "sample.pdf")));
  const entries = {
    "Index/Document.iwa": new Uint8Array([1, 2, 3, 4]),
    "preview.pdf": preview
  };

  const pages = await Iwork.read(contextOf("Report.pages", "pages", entries));
  assert.equal(pages.kind, "text");
  assert.equal(pages.preview, true);
  assert.match(pages.html, /Quarterly Report/);
  assert.match(pages.html, /Revenue grew 12%/);

  const numbers = await Iwork.read(contextOf("Budget.numbers", "numbers", entries));
  assert.equal(numbers.kind, "sheet");
  assert.equal(numbers.preview, true);
  assert.match(numbers.tabs[0].cells.A1, /Quarterly Report/);
  assert.match(numbers.tabs[0].cells.A2, /Revenue grew 12%/);

  const key = await Iwork.read(contextOf("Deck.key", "key", entries));
  assert.equal(key.kind, "deck");
  assert.equal(key.preview, true);
  assert.equal(key.deck.slides.length, 1);
  assert.equal(key.deck.slides[0].title, "Quarterly Report");
});

test("legacy iWork XML keeps Pages paragraphs and Keynote slides", async () => {
  const pagesXml = '<sf:section><sf:p>Hello <sf:span>world</sf:span>.</sf:p>' +
    '<sf:p>Second paragraph.</sf:p><sf:p></sf:p></sf:section>';
  const pages = await Iwork.read(contextOf("Old.pages", "pages", { "index.xml": encode(pagesXml) }));
  assert.equal(pages.preview, false);
  assert.match(pages.html, /<p>Hello world\.<\/p>/);
  assert.match(pages.html, /<p>Second paragraph\.<\/p>/);
  assert.equal(pages.lines, 2);

  const keyXml = '<key:presentation><key:slide><sf:p>Opening</sf:p><sf:p>Body one</sf:p>' +
    '<sf:p>Body two</sf:p></key:slide><key:slide><sf:p>Closing</sf:p></key:slide></key:presentation>';
  const key = await Iwork.read(contextOf("Old.key", "key", { "index.apxl": encode(keyXml) }));
  assert.equal(key.deck.slides.length, 2);
  assert.equal(key.deck.slides[0].title, "Opening");
  assert.equal(key.deck.slides[0].body, "Body one\nBody two");
  assert.equal(key.deck.slides[1].title, "Closing");

  const numbers = await Iwork.read(contextOf("Old.numbers", "numbers", {
    "index.xml": encode('<sf:p>One</sf:p><sf:p>Two</sf:p>')
  }));
  assert.equal(numbers.kind, "sheet");
  assert.equal(numbers.tabs[0].cells.A1, "One");
  assert.equal(numbers.tabs[0].cells.A2, "Two");

  const gz = await Iwork.read(contextOf("Packed.pages", "pages", {
    "index.xml.gz": new Uint8Array(zlib.gzipSync(Buffer.from("<sf:p>Compressed text.</sf:p>")))
  }));
  assert.match(gz.html, /<p>Compressed text\.<\/p>/);
});

test("a newer iWork package without a preview is refused with instructions", async () => {
  await assert.rejects(
    Iwork.read(contextOf("New.pages", "pages", { "Index/Document.iwa": new Uint8Array([1]) })),
    /newer iWork package without a preview PDF.*export to PDF, DOCX, XLSX or PPTX/
  );
});

function wpc(version, body){
  const bytes = new Uint8Array(16 + body.length);
  bytes[0] = 0xFF; bytes[1] = 0x57; bytes[2] = 0x50; bytes[3] = 0x43;
  bytes[8] = 1; bytes[9] = 0x0A; bytes[10] = version;
  const view = new DataView(bytes.buffer);
  view.setUint32(4, 16, true);
  bytes.set(body, 16);
  return bytes;
}

test("WordPerfect 5 text keeps paragraphs and extended characters", () => {
  const bytes = wpc(0, Uint8Array.from([
    0x48, 0x65, 0x6C, 0x6C, 0x6F, 0x0A, 0x43, 0x61, 0x66, 0xC0, 0xE9, 0x00, 0xC0,
    0x0D, 0x73, 0x0A, 0x8C, 0x54, 0x77, 0x6F
  ]));
  const out = Wpd.read(bytes);
  assert.equal(out.version, "5");
  assert.match(out.html, /<p>Hello<\/p>/);
  assert.match(out.html, /<p>Caf\u00e9 s<\/p>/);
  assert.match(out.html, /<p>Two<\/p>/);
});

test("WordPerfect 6 skips function groups without eating the text", () => {
  const body = Uint8Array.from([
    0x48, 0x65, 0x6C, 0x6C, 0x6F, 0xCC,
    0x41, 0xD3, 0x05, 0x0C, 0x00, 0x01, 0x02, 0x03, 0x04, 0x0C, 0x00, 0x05, 0xD3,
    0x42, 0xF2, 0x0C, 0xF2, 0xCC, 0x57, 0x6F, 0x72, 0x6C, 0x64
  ]);
  const out = Wpd.read(wpc(2, body));
  assert.equal(out.version, "6");
  assert.match(out.html, /<p>Hello<\/p>/);
  assert.match(out.html, /<p>AB<\/p>/);
  assert.match(out.html, /<p>World<\/p>/);
  assert.doesNotMatch(out.html, /[\u0000-\u0008]/);
});

test("an encrypted or non-WordPerfect file is refused", () => {
  const encrypted = wpc(0, Uint8Array.from([0x41]));
  encrypted[12] = 1;
  assert.throws(() => Wpd.read(encrypted), /encrypted/);
  assert.throws(() => Wpd.read(encode("not a WordPerfect file")), /not a WordPerfect document/);
});

test("the registry offers the new extensions and opens a flat document", async () => {
  ["fodt", "pages", "wpd"].forEach(ext =>
    assert.ok(Importers.extsOf("docs").indexOf(ext) !== -1, ext + " in Docs"));
  ["fods", "numbers", "xltm"].forEach(ext =>
    assert.ok(Importers.extsOf("sheets").indexOf(ext) !== -1, ext + " in Sheets"));
  ["fodp", "odg", "key", "potm", "ppsm"].forEach(ext =>
    assert.ok(Importers.extsOf("slides").indexOf(ext) !== -1, ext + " in Slides"));

  const flat = fs.readFileSync(path.join(FIXTURES, "sample.fodt"));
  pickWith({ ok: true, name: "Report.fodt", ext: "fodt", zip: false, bytes: new Uint8Array(flat) });
  const meta = await Importers.open("docs");
  assert.equal(meta.id, "fixture-doc");
  assert.match(calls.docs[calls.docs.length - 1].html, /Quarterly Report/);
});

test("the registry opens a .wpd as a Docs file", async () => {
  const bytes = wpc(0, Uint8Array.from([0x50, 0x6C, 0x61, 0x69, 0x6E, 0x0A, 0x74, 0x65, 0x78, 0x74]));
  pickWith({ ok: true, name: "Old.wpd", ext: "wpd", zip: false, bytes: bytes });
  const meta = await Importers.open("docs");
  assert.equal(meta.id, "fixture-doc");
  assert.match(calls.docs[calls.docs.length - 1].html, /<p>Plain<\/p><p>text<\/p>/);
});
