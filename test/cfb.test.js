"use strict";

const test = require("node:test");
const assert = require("node:assert");
const Cfb = require("../js/formats/cfb.js");

const SECTOR = 512;
const END = 0xFFFFFFFE;

function put16(bytes, at, value){ bytes[at] = value & 0xFF; bytes[at + 1] = (value >>> 8) & 0xFF; }
function put32(bytes, at, value){
  bytes[at] = value & 0xFF; bytes[at + 1] = (value >>> 8) & 0xFF;
  bytes[at + 2] = (value >>> 16) & 0xFF; bytes[at + 3] = (value >>> 24) & 0xFF;
}
function nameEntry(bytes, at, name, type, start, size){
  for(let i = 0; i < name.length; i++) put16(bytes, at + i * 2, name.charCodeAt(i));
  put16(bytes, at + 64, (name.length + 1) * 2);
  bytes[at + 66] = type;
  put32(bytes, at + 68, 0xFFFFFFFF);
  put32(bytes, at + 72, 0xFFFFFFFF);
  put32(bytes, at + 76, 0xFFFFFFFF);
  put32(bytes, at + 116, start);
  put32(bytes, at + 120, size);
}

function container(){
  /* The 512-byte header is not a sector. Sector 0 starts at offset 512. */
  const bytes = new Uint8Array(SECTOR * 5);
  [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1].forEach((value, i) => { bytes[i] = value; });
  put16(bytes, 30, 9);              // 512-byte sectors
  put16(bytes, 32, 6);              // 64-byte mini sectors
  put32(bytes, 44, 1);              // one FAT sector
  put32(bytes, 48, 1);              // directory starts in sector 1
  put32(bytes, 56, 0);              // no mini stream: every stream uses the FAT
  put32(bytes, 60, END);
  put32(bytes, 64, 0);
  put32(bytes, 68, END);
  put32(bytes, 72, 0);
  put32(bytes, 76, 0);              // FAT is sector 0

  put32(bytes, SECTOR, 0xFFFFFFFD);       // sector 0 is the FAT
  put32(bytes, SECTOR + 4, END);          // directory chain ends at sector 1
  put32(bytes, SECTOR + 8, END);          // Test stream ends at sector 2
  put32(bytes, SECTOR + 12, END);         // Big stream ends at sector 3
  put32(bytes, SECTOR + 16, 0xFFFFFFFF);

  nameEntry(bytes, SECTOR * 2, "Root Entry", 5, END, 0);
  nameEntry(bytes, SECTOR * 2 + 128, "Test", 2, 2, 6);
  nameEntry(bytes, SECTOR * 2 + 256, "Big", 2, 3, 10);

  "Hello!".split("").forEach((ch, i) => { bytes[SECTOR * 3 + i] = ch.charCodeAt(0); });
  "Legacy xls".split("").forEach((ch, i) => { bytes[SECTOR * 4 + i] = ch.charCodeAt(0); });
  return bytes;
}

test("reads a stream from a compound file", () => {
  const file = Cfb.parse(container());
  assert.deepEqual(file.names().sort(), ["Big", "Test"]);
  assert.equal(new TextDecoder().decode(file.stream("Test")), "Hello!");
  assert.equal(new TextDecoder().decode(file.stream("big")), "Legacy xls", "names are case-insensitive");
});

test("a missing stream is null, not an empty file", () => {
  const file = Cfb.parse(container());
  assert.equal(file.stream("Nope"), null);
  assert.equal(file.has("Nope"), false);
});

test("a file without the signature is refused", () => {
  assert.throws(() => Cfb.parse(new Uint8Array(600)), /not a compound file/);
});

test("a truncated header does not throw a RangeError", () => {
  const bytes = new Uint8Array(40);
  [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1].forEach((value, i) => { bytes[i] = value; });
  assert.throws(() => Cfb.parse(bytes), /FAT|not a compound/);
});
