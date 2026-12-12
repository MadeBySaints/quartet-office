"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const Cfb = require("../js/formats/cfb.js");

const calls = { docs: [], toasts: [] };
global.window = {
  App: {
    toast(message){ calls.toasts.push(String(message)); },
    apps: {
      docs: {
        createWith(html, label){
          calls.docs.push({ html, label });
          return { id: "fixture-doc", kind: "doc", name: label };
        }
      }
    },
    files: {}
  }
};

const Importers = require("../js/importers.js");
const Doc = require("../js/formats/doc.js");

function streamsOf(name){
  const file = Cfb.parse(new Uint8Array(fs.readFileSync(path.join(__dirname, "fixtures", name))));
  const entries = {};
  file.names().forEach(stream => { entries[stream] = file.stream(stream); });
  return entries;
}

test("reads paragraphs, the field result and counts what it drops", () => {
  const parsed = Doc.read(streamsOf("sample.doc"));
  assert.equal(parsed.paragraphs, 4);
  assert.match(parsed.html, /<p>Quarterly Report<\/p>/);
  assert.match(parsed.html, /<p>Revenue grew 12%\.<\/p>/);
  assert.match(parsed.html, /<p>See the site\.<\/p>/);
  assert.doesNotMatch(parsed.html, /HYPERLINK/);
  assert.match(parsed.html, /<p>Item Total<\/p>/);
  assert.equal(parsed.skipped.fields, 1);
  assert.equal(parsed.skipped.tables, 2);
  assert.equal(parsed.skipped.pictures, 0);
  assert.ok(parsed.characters > 40);
});

test("escapes markup carried in the text", () => {
  const entries = streamsOf("sample.doc");
  const text = "One <tag> & two\r";
  entries.WordDocument = new Uint8Array(entries.WordDocument);
  entries.WordDocument.set(new TextEncoder().encode(text), 0x800);
  /* CLX: 0x02, lcb, CP0, CP1, PCD (flags, fc, prm). */
  entries["0Table"].set(new Uint8Array([text.length, 0, 0, 0]), 9);
  const fc = (0x800 * 2 | 0x40000000) >>> 0;
  entries["0Table"].set(new Uint8Array([
    fc & 0xFF, (fc >>> 8) & 0xFF, (fc >>> 16) & 0xFF, (fc >>> 24) & 0xFF
  ]), 15);
  const parsed = Doc.read(entries);
  assert.match(parsed.html, /<p>One &lt;tag&gt; &amp; two<\/p>/);
});

test("the importers entry opens a .doc and a .dot through Docs", async () => {
  const importer = Importers.find("docs", "doc");
  assert.ok(importer);
  assert.deepEqual(importer.exts, ["doc", "dot"]);
  const before = calls.docs.length;
  const meta = await importer.run(Importers.context({
    ok: true, name: "sample.doc", ext: "doc", zip: false, entries: streamsOf("sample.doc")
  }));
  assert.equal(meta.id, "fixture-doc");
  assert.equal(calls.docs.length, before + 1);
  assert.equal(calls.docs[calls.docs.length - 1].label, "sample");
  assert.match(calls.docs[calls.docs.length - 1].html, /Quarterly Report/);
  assert.match(calls.toasts[calls.toasts.length - 1], /4 paragraphs/);
});

test("the raw bytes from the picker are split into streams", async () => {
  const bytes = new Uint8Array(fs.readFileSync(path.join(__dirname, "fixtures", "sample.doc")));
  const before = calls.docs.length;
  const meta = await Importers.find("docs", "doc").run(Importers.context({
    ok: true, name: "bytes.doc", ext: "doc", zip: false, bytes
  }));
  assert.equal(meta.id, "fixture-doc");
  assert.equal(calls.docs.length, before + 1);
  assert.match(calls.docs[calls.docs.length - 1].html, /Quarterly Report/);
});

test("a file without a WordDocument stream fails clearly", () => {
  assert.throws(() => Doc.read({ "0Table": new Uint8Array(32) }), /no Word document stream/);
});

test("a file without a table stream fails clearly", () => {
  const stream = new Uint8Array(0x800);
  stream[0] = 0xEC; stream[1] = 0xA5;
  assert.throws(() => Doc.read({ WordDocument: stream }), /no table stream/);
});

test("readContainer splits a compound file into named streams", () => {
  const entries = Doc.readContainer(new Uint8Array(fs.readFileSync(path.join(__dirname, "fixtures", "sample.doc"))));
  assert.ok(entries.WordDocument);
  assert.ok(entries["0Table"]);
});

/* LibreOffice wrote real.doc from the same HTML page. */
test("a LibreOffice-written .doc keeps its paragraphs and text", () => {
  const parsed = Doc.read(streamsOf("real.doc"));
  assert.match(parsed.html, /Quarterly Report/);
  assert.match(parsed.html, /Revenue .*grew 12%/);
  assert.match(parsed.html, /Alpha/);
  assert.ok(parsed.characters > 30);
});

/* fidelity.doc is built from fidelity.odt by LibreOffice. It carries a
   heading, bold/italic/colour/size runs, a centred paragraph, a real table
   and an embedded PNG. */
test("keeps character formatting and paragraph alignment", () => {
  const parsed = Doc.read(streamsOf("fidelity.doc"));
  assert.match(parsed.html, /<h1[^>]*>Quarterly Report<\/h1>/);
  assert.match(parsed.html, /<b>grew 12%<\/b>/);
  assert.match(parsed.html, /<i>costs<\/i>/);
  assert.match(parsed.html, /<u>underlined<\/u>/);
  assert.match(parsed.html, /font-size:14pt/);
  assert.match(parsed.html, /text-align:center/);
  assert.ok(parsed.characters > 80);
});

test("keeps a real table with its header row", () => {
  const parsed = Doc.read(streamsOf("fidelity.doc"));
  assert.match(parsed.html, /<table class="imported"/);
  assert.match(parsed.html, /<th[^>]*><p>Item<\/p><\/th>/);
  assert.match(parsed.html, /<th[^>]*><p>Total<\/p><\/th>/);
  assert.match(parsed.html, /<td[^>]*><p>Alpha<\/p><\/td>/);
  assert.equal((parsed.html.match(/<tr>/g) || []).length, 3);
  assert.equal(parsed.skipped.tables, 0);
});

test("keeps an inline picture as a data URL", () => {
  const parsed = Doc.read(streamsOf("fidelity.doc"));
  assert.equal(parsed.pictures, 1);
  assert.equal(parsed.skipped.pictures, 0);
  assert.match(parsed.html, /<img src="data:image\/png;base64,/);
  assert.match(parsed.html, /alt="Imported picture"/);
});
