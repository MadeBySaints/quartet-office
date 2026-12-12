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

/* fidelity.ppt is built from fidelity.odp by LibreOffice. Its second slide
   holds a picture frame anchored in master units. */
test("keeps a picture shape with its slide geometry", () => {
  const parsed = Ppt.read(streamsOf("fidelity.ppt"));
  assert.equal(parsed.slides.length, 2);
  const image = parsed.slides[1].images[0];
  assert.ok(image, "a picture on the second slide");
  assert.match(image.src, /^data:image\/png;base64,/);
  assert.ok(image.x >= 0 && image.x <= 100);
  assert.ok(image.y >= 0 && image.y <= 100);
  assert.ok(image.w > 5 && image.w <= 100);
  assert.ok(image.h > 5 && image.h <= 100);
  assert.equal(parsed.skipped.pictures, 0);
  assert.equal(parsed.background, "#ffffff");
});

test("reads the slide layout from SlideAtom", () => {
  const parsed = Ppt.read(streamsOf("fidelity.ppt"));
  assert.equal(parsed.slides[0].layout, "title");
  assert.equal(parsed.slides[1].layout, "title");
});

/* A synthetic Slide container proves the AnimationInfoAtom mapping without
   depending on whether LibreOffice writes an animation to the PPT. */
function record(type, instance, ver, payload){
  const body = Buffer.isBuffer(payload) ? payload :
    Array.isArray(payload) ? Buffer.concat(payload) : Buffer.from(payload);
  const head = Buffer.alloc(8);
  head.writeUInt16LE(((instance & 0x0FFF) << 4) | (ver & 0xF), 0);
  head.writeUInt16LE(type, 2);
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}
function animation(order, fly){
  const body = Buffer.alloc(28);
  body.writeUInt16LE(order, 16);
  body[20] = 1;
  body[21] = fly;
  return record(0x0FF1, 0, 0, body);
}
test("maps simple animation atoms to slide builds", () => {
  const title = record(4000, 0, 0, Buffer.from("Title\r", "utf16le"));
  const body = record(4008, 0, 0, Buffer.from("Body\r", "latin1"));
  const slide = record(1006, 0, 0xF, [
    record(1007, 0, 2, Buffer.alloc(24)),
    record(3999, 0, 0, Buffer.alloc(4)), title,
    record(3999, 1, 0, Buffer.alloc(4)), body,
    animation(1, 6), animation(2, 11)
  ]);
  const stream = record(1000, 0, 0xF, [slide]);
  const parsed = Ppt.read({ "PowerPoint Document": new Uint8Array(stream) });
  assert.equal(parsed.slides.length, 1);
  assert.deepEqual(parsed.slides[0].builds, { title: "fade", body: "zoom" });
});

test("scanImages finds an embedded PNG in the Pictures stream", () => {
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  const images = Ppt.scanImages(new Uint8Array(png));
  assert.equal(images.length, 1);
  assert.equal(images[0].mime, "image/png");
});
