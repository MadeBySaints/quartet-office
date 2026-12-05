"use strict";

/* The only automated test in the project: the ZIP container that .docx and
   .xlsx exports are built on. Run with `node --test`. */

const test = require("node:test");
const assert = require("node:assert");
const Zip = require("../js/zip.js");

function view(bytes){
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

test("writes a readable local header and end-of-central-directory", () => {
  const bytes = Zip.build([
    { name: "[Content_Types].xml", data: "<Types/>" },
    { name: "word/document.xml", data: "<w:document/>" }
  ]);
  const dv = view(bytes);
  assert.equal(dv.getUint32(0, true), 0x04034b50);
  const end = bytes.length - 22;
  assert.equal(dv.getUint32(end, true), 0x06054b50);
  assert.equal(dv.getUint16(end + 10, true), 2);
});

test("records the CRC and size of each entry", () => {
  const text = "hello";
  const bytes = Zip.build([{ name: "a.txt", data: text }]);
  const dv = view(bytes);
  const expected = Zip.crc32(new TextEncoder().encode(text));
  assert.equal(dv.getUint32(14, true), expected);
  assert.equal(dv.getUint32(18, true), 5);
});

test("central directory points back at the first local header", () => {
  const bytes = Zip.build([{ name: "a.txt", data: "x" }, { name: "b.txt", data: "y" }]);
  const dv = view(bytes);
  const end = bytes.length - 22;
  const centralOffset = dv.getUint32(end + 16, true);
  assert.equal(dv.getUint32(centralOffset, true), 0x02014b50);
  assert.equal(dv.getUint32(centralOffset + 42, true), 0);
});

test("empty archives are still valid", () => {
  const bytes = Zip.build([]);
  assert.equal(view(bytes).getUint32(bytes.length - 22, true), 0x06054b50);
});
