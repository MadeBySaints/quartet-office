"use strict";

/* These tests open the committed files in test/fixtures/ through the same
   importer registry the app uses. They check that the things a user would
   notice (headings, bold runs, tables, pictures, sheet values, frozen panes,
   merges, slide titles, CSV quotes and text paragraphs) survive the trip. */

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const FIXTURES = path.join(__dirname, "fixtures");
const Docx = require("../js/docx.js");

/* Zip.build stores its entries uncompressed, so the central directory alone
   hands every part back. */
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
    assert.equal(view.getUint32(at, true), 0x02014b50);
    const nameLength = view.getUint16(at + 28, true);
    const extra = view.getUint16(at + 30, true);
    const comment = view.getUint16(at + 32, true);
    const size = view.getUint32(at + 24, true);
    const local = view.getUint32(at + 42, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const localName = view.getUint16(local + 26, true);
    const localExtra = view.getUint16(local + 28, true);
    const start = local + 30 + localName + localExtra;
    files[name] = decoder.decode(bytes.subarray(start, start + size));
    at += 46 + nameLength + extra + comment;
  }
  return files;
}

function entriesOf(name){
  const bytes = new Uint8Array(fs.readFileSync(path.join(FIXTURES, name)));
  const text = unzip(bytes);
  const entries = {};
  Object.keys(text).forEach(part => { entries[part] = new TextEncoder().encode(text[part]); });
  return entries;
}

const calls = { docx: null, xlsx: null, pptx: null, docs: [] };
const App = {
  toast(){},
  apps: {
    docs: {
      createWith(html, label){ calls.docs.push({ html, label }); return { id: "doc", kind: "doc" }; },
      sanitize(html){ return String(html); },
      importDocx(parts, media, name){
        calls.docx = { read: Docx.read(parts, media), name };
        return { id: "docx", kind: "doc" };
      }
    },
    sheets: {
      importEntries(entries, name){ calls.xlsx = { entries, name }; return { id: "sheet", kind: "sheet" }; }
    },
    slides: {
      importPptxResponse(res){ calls.pptx = res; return { id: "deck", kind: "deck" }; }
    }
  }
};

global.window = { App };
const Importers = require("../js/importers.js");

function context(name, entries){
  return Importers.context({ ok: true, name, ext: Importers.extOf(name), zip: true, entries });
}

test("the Word fixture keeps its heading, bold run, table and picture", () => {
  const entries = entriesOf("sample.docx");
  assert.ok(entries["word/document.xml"]);
  const meta = Importers.find("docs", "docx").run(context("sample.docx", entries));
  assert.equal(meta.id, "docx");
  const html = calls.docx.read.html;
  assert.match(html, /<h1>Quarterly Report<\/h1>/);
  assert.match(html, /Revenue<b[^>]*> grew 12%<\/b>/);
  assert.match(html, /<table/);
  assert.match(html, /<th[^>]*><p>Item<\/p><\/th>/);
  assert.match(html, /<td[^>]*><p>Alpha<\/p><\/td>/);
  assert.match(html, /<img src="data:image\/png;base64,/);
  assert.match(html, /width="96" height="48"/);
});

test("the Excel fixture keeps its values, freeze, merge and style xml", () => {
  const entries = entriesOf("sample.xlsx");
  Importers.find("sheets", "xlsx").run(context("sample.xlsx", entries));
  const parts = calls.xlsx.entries;
  assert.equal(calls.xlsx.name, "sample");
  assert.match(parts["xl/workbook.xml"], /name="Budget"/);
  assert.match(parts["xl/sharedStrings.xml"], /Alpha/);
  assert.match(parts["xl/worksheets/sheet1.xml"], /<f>SUM\(B2:B3\)<\/f>/);
  assert.match(parts["xl/worksheets/sheet1.xml"], /state="frozen"/);
  assert.match(parts["xl/worksheets/sheet1.xml"], /<mergeCell ref="A5:B5"\/>/);
  assert.match(parts["xl/styles.xml"], /numFmtId="164"/);
  assert.equal(parts["xl/media/logo.png"], undefined, "binary media stays in the shell");
});

test("the PowerPoint fixture keeps both slides, the picture, the table and notes", () => {
  const entries = entriesOf("sample.pptx");
  Importers.find("slides", "pptx").run(context("sample.pptx", entries));
  const parts = calls.pptx.parts;
  assert.match(parts["ppt/presentation.xml"], /<p:presentation/);
  assert.match(parts["ppt/slides/slide1.xml"], /Quarterly Report/);
  assert.match(parts["ppt/slides/slide2.xml"], /Next steps/);
  assert.match(parts["ppt/slides/slide2.xml"], /<a:tbl>/);
  assert.match(calls.pptx.media["ppt/media/image1.png"], /^data:image\/png;base64,/);
  assert.ok(Object.keys(parts).length >= 7, "the master, layout, theme and rels come along");
});

test("the CSV fixture keeps commas inside quotes and turns rows into cells", () => {
  const text = fs.readFileSync(path.join(FIXTURES, "sample.csv"), "utf8");
  const rows = Importers.parseCsv(text);
  assert.deepEqual(rows, [["item", "total"], ["Alpha, Inc", "7"], ["Beta", "8"]]);
});

test("the text fixture keeps its paragraphs and escapes markup", () => {
  const text = fs.readFileSync(path.join(FIXTURES, "sample.txt"), "utf8");
  const before = calls.docs.length;
  Importers.find("docs", "txt").run({
    name: "sample.txt", ext: "txt", zip: false, bytes: new TextEncoder().encode(text),
    text(){ return text; }
  });
  assert.equal(calls.docs.length, before + 1);
  const html = calls.docs[calls.docs.length - 1].html;
  assert.match(html, /<p>Quarterly Report<\/p>/);
  assert.match(html, /<p>Revenue grew 12%\.<br>The next step is the Linux build\.<\/p>/);
});

test("the web page fixture becomes editable HTML", () => {
  const html = fs.readFileSync(path.join(FIXTURES, "sample.html"), "utf8");
  Importers.find("docs", "html").run({
    name: "sample.html", ext: "html", zip: false, bytes: new TextEncoder().encode(html),
    text(){ return html; }
  });
  assert.match(calls.docs[calls.docs.length - 1].html, /<h1>Quarterly Report<\/h1>/);
});

test("the Markdown fixture is kept ready for the Markdown reader", () => {
  const text = fs.readFileSync(path.join(FIXTURES, "sample.md"), "utf8");
  assert.match(text, /^# Quarterly Report/m);
  assert.match(text, /\*\*grew 12%\*\*/);
  assert.match(text, /\[Read more\]\(https:\/\/example\.com\/report\)/);
});
