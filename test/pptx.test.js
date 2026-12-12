"use strict";

const test = require("node:test");
const assert = require("node:assert");
const Zip = require("../js/zip.js");

global.App = { Zip: Zip };
const Pptx = require("../js/pptx.js");

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

/* The writer stores entries uncompressed, so the central directory is enough
   to read every part back without a ZIP library. */
function unzip(bytes){
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for(let i = bytes.length - 22; i >= 0; i--){
    if(dv.getUint32(i, true) === 0x06054b50){ eocd = i; break; }
  }
  assert.notEqual(eocd, -1, "end of central directory");
  const count = dv.getUint16(eocd + 10, true);
  let at = dv.getUint32(eocd + 16, true);
  const files = {};
  const dec = new TextDecoder();
  for(let k = 0; k < count; k++){
    assert.equal(dv.getUint32(at, true), 0x02014b50);
    const nameLen = dv.getUint16(at + 28, true);
    const extra = dv.getUint16(at + 30, true);
    const comment = dv.getUint16(at + 32, true);
    const size = dv.getUint32(at + 24, true);
    const local = dv.getUint32(at + 42, true);
    const name = dec.decode(bytes.subarray(at + 46, at + 46 + nameLen));
    const localName = dv.getUint16(local + 26, true);
    const localExtra = dv.getUint16(local + 28, true);
    const start = local + 30 + localName + localExtra;
    files[name] = dec.decode(bytes.subarray(start, start + size));
    at += 46 + nameLen + extra + comment;
  }
  return files;
}

async function deck(title){
  return unzip(await Pptx.build({
    slides: [{
      title: title,
      body: "First point\nSecond point",
      layout: "content",
      images: [{ src: PNG, x: 55, y: 30, w: 20, h: 20 }]
    }]
  }, { name: "Test deck", accent: "#c43e1c", numbers: true }));
}

test("writes the required OOXML parts and one slide", async () => {
  const parts = await deck("Smoke deck");
  [
    "[Content_Types].xml",
    "_rels/.rels",
    "ppt/presentation.xml",
    "ppt/slides/slide1.xml",
    "ppt/slideMasters/slideMaster1.xml",
    "ppt/slideLayouts/slideLayout1.xml",
    "ppt/theme/theme1.xml",
    "ppt/media/image1.png"
  ].forEach(name => assert.ok(parts[name], name));
  assert.equal(Object.keys(parts).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name)).length, 1);
});

test("writes the slide text and image run", async () => {
  const parts = await deck("Smoke deck");
  assert.match(parts["ppt/slides/slide1.xml"], /<a:t>Smoke deck<\/a:t>/);
  assert.match(parts["ppt/slides/slide1.xml"], /First point/);
  assert.match(parts["ppt/slides/_rels/slide1.xml.rels"], /image1\.png/);
});

test("escapes markup in slide text", async () => {
  const parts = await deck("<One> & Two");
  assert.match(parts["ppt/slides/slide1.xml"], /&lt;One&gt; &amp; Two/);
  assert.doesNotMatch(parts["ppt/slides/slide1.xml"], /<One>/);
});

test("writes positioned PDF text boxes, not a title and body", async () => {
  const bytes = await Pptx.build({
    slides: [{
      title: "Fallback title", body: "Fallback body", layout: "blank", images: [],
      texts: [{
        id: "t1", x: 10, y: 20, w: 60, h: 5,
        html: "Quarterly Report", text: "Quarterly Report",
        size: 3, color: "#123456", align: "left", bold: true, italic: true, font: "Helvetica"
      }]
    }]
  }, { name: "PDF", accent: "#c43e1c" });
  const xml = unzip(bytes)["ppt/slides/slide1.xml"];
  assert.match(xml, /<a:off x="1219200" y="1371600"\/>/, "10% and 20% of the slide size");
  assert.match(xml, /sz="1620"/, "3% of 540 pt = 16.2 pt");
  assert.match(xml, /<a:t>Quarterly Report<\/a:t>/);
  assert.match(xml, /<a:srgbClr val="123456"\/>/);
  assert.match(xml, /b="1"/);
  assert.match(xml, /i="1"/);
  assert.doesNotMatch(xml, /Fallback title/);
  assert.doesNotMatch(xml, /Fallback body/);
});
