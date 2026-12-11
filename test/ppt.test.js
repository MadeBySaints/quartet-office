"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const Cfb = require("../js/formats/cfb.js");

const calls = { created: null, opened: null, toasts: [] };
global.window = {
  App: {
    toast(message){ calls.toasts.push(String(message)); },
    files: {
      create(kind, name, data){
        calls.created = { kind, name, data };
        return { id: "fixture-deck", kind, name };
      }
    },
    apps: {
      slides: {
        open(id){ calls.opened = id; }
      }
    }
  }
};

const Importers = require("../js/importers.js");
const Ppt = require("../js/formats/ppt.js");

function streamsOf(name){
  const file = Cfb.parse(new Uint8Array(fs.readFileSync(path.join(__dirname, "fixtures", name))));
  const entries = {};
  file.names().forEach(stream => { entries[stream] = file.stream(stream); });
  return entries;
}

test("reads two slides in order with their title and body", () => {
  const parsed = Ppt.read(streamsOf("sample.ppt"));
  assert.equal(parsed.slides.length, 2);
  assert.equal(parsed.slides[0].title, "Quarterly Report");
  assert.equal(parsed.slides[0].body, "Revenue grew 12%");
  assert.equal(parsed.slides[1].title, "Next steps");
  assert.equal(parsed.slides[1].body, "Ship the Linux build");
  assert.match(parsed.slides[0].titleHtml, /Quarterly Report/);
  assert.equal(parsed.skipped.shapes, 1);
  assert.equal(parsed.skipped.pictures, 0);
});

test("the importers entry opens a .ppt and a .pps as a deck", async () => {
  const importer = Importers.find("slides", "ppt");
  assert.ok(importer);
  assert.deepEqual(importer.exts, ["ppt", "pps"]);
  const meta = await importer.run(Importers.context({
    ok: true, name: "sample.ppt", ext: "ppt", zip: false, entries: streamsOf("sample.ppt")
  }));
  assert.equal(meta.id, "fixture-deck");
  assert.equal(calls.opened, "fixture-deck");
  assert.equal(calls.created.kind, "deck");
  assert.equal(calls.created.name, "sample");
  const slides = calls.created.data.slides;
  assert.equal(slides.length, 2);
  assert.equal(slides[0].title, "Quarterly Report");
  assert.equal(slides[0].body, "Revenue grew 12%");
  assert.equal(slides[0].layout, "title");
  assert.match(calls.toasts[calls.toasts.length - 1], /2 slides/);
});

test("the raw bytes from the picker are split into streams", async () => {
  const bytes = new Uint8Array(fs.readFileSync(path.join(__dirname, "fixtures", "sample.ppt")));
  const meta = await Importers.find("slides", "ppt").run(Importers.context({
    ok: true, name: "bytes.ppt", ext: "ppt", zip: false, bytes
  }));
  assert.equal(meta.id, "fixture-deck");
  assert.equal(calls.created.data.slides.length, 2);
});

test("a deck with no text is refused instead of saved empty", () => {
  assert.throws(() => Ppt.read({ "PowerPoint Document": new Uint8Array(16) }), /no readable text slides/);
});

test("a file without a PowerPoint stream fails clearly", () => {
  assert.throws(() => Ppt.read({ "WordDocument": new Uint8Array(64) }), /no PowerPoint document stream/);
});

test("readContainer splits a compound file into named streams", () => {
  const entries = Ppt.readContainer(new Uint8Array(fs.readFileSync(path.join(__dirname, "fixtures", "sample.ppt"))));
  assert.ok(entries["PowerPoint Document"]);
});

/* LibreOffice wrote real.ppt from the PPTX fixture. It stores the text in
   Slide records, not only in SlideListWithText, which the first reader missed. */
test("a LibreOffice-written .ppt keeps its slide order and title/body split", () => {
  const parsed = Ppt.read(streamsOf("real.ppt"));
  assert.equal(parsed.slides.length, 2);
  assert.equal(parsed.slides[0].title, "Quarterly Report");
  assert.equal(parsed.slides[0].body, "Revenue grew 12%");
  assert.equal(parsed.slides[1].title, "Next steps");
  assert.match(parsed.slides[1].body, /^Ship the Linux build/);
});
