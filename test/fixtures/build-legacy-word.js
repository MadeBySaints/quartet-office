"use strict";

/* Builds the small real compound files used by test/doc.test.js and
   test/ppt.test.js:

     node test/fixtures/build-legacy-word.js

   Each file is a valid Compound File Binary container with the streams the
   reader expects. The text is deliberately short: these fixtures prove the
   parser, not a word processor. */

const fs = require("node:fs");
const path = require("node:path");

const OUT = __dirname;
const SECTOR = 512;
const END = 0xFFFFFFFE;
const FREE = 0xFFFFFFFF;
const FATSECT = 0xFFFFFFFD;

function put16(bytes, at, value){ bytes[at] = value & 0xFF; bytes[at + 1] = (value >>> 8) & 0xFF; }
function put32(bytes, at, value){
  bytes[at] = value & 0xFF; bytes[at + 1] = (value >>> 8) & 0xFF;
  bytes[at + 2] = (value >>> 16) & 0xFF; bytes[at + 3] = (value >>> 24) & 0xFF;
}
function u32(value){
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(value >>> 0, 0);
  return bytes;
}
function dirEntry(bytes, at, name, type, start, size){
  for(let i = 0; i < name.length; i++) put16(bytes, at + i * 2, name.charCodeAt(i));
  put16(bytes, at + 64, (name.length + 1) * 2);
  bytes[at + 66] = type;
  put32(bytes, at + 68, FREE);
  put32(bytes, at + 72, FREE);
  put32(bytes, at + 76, FREE);
  put32(bytes, at + 116, start);
  put32(bytes, at + 120, size);
  put32(bytes, at + 124, 0);
}

/* One FAT sector, one directory region and one chain per stream. The mini
   stream is deliberately disabled (cutoff 0), so every stream uses the FAT. */
function compound(streams){
  const entries = [{ name: "Root Entry", type: 5, start: END, size: 0 }].concat(
    streams.map(stream => ({ name: stream.name, type: 2, size: stream.data.length })));
  const dirSectors = Math.ceil(entries.length / 4);
  let next = 1 + dirSectors;
  entries.forEach(entry => {
    if(entry.type !== 2) return;
    entry.data = streams.filter(stream => stream.name === entry.name)[0].data;
    entry.sectors = Math.max(1, Math.ceil(entry.data.length / SECTOR));
    entry.start = next;
    next += entry.sectors;
  });

  const bytes = new Uint8Array((next + 1) * SECTOR);
  [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1].forEach((value, i) => { bytes[i] = value; });
  put16(bytes, 30, 9);
  put16(bytes, 32, 6);
  put32(bytes, 44, 1);
  put32(bytes, 48, 1);
  put32(bytes, 56, 0);
  put32(bytes, 60, END);
  put32(bytes, 64, 0);
  put32(bytes, 68, END);
  put32(bytes, 72, 0);
  put32(bytes, 76, 0);

  put32(bytes, SECTOR, FATSECT);
  for(let i = 1; i <= dirSectors; i++){
    put32(bytes, SECTOR + i * 4, i === dirSectors ? END : i + 1);
  }

  entries.forEach(entry => {
    if(entry.type !== 2) return;
    for(let i = 0; i < entry.sectors; i++){
      const id = entry.start + i;
      put32(bytes, SECTOR + id * 4, i === entry.sectors - 1 ? END : id + 1);
    }
    bytes.set(entry.data, (entry.start + 1) * SECTOR);
  });

  entries.forEach((entry, index) => {
    dirEntry(bytes, SECTOR * 2 + index * 128, entry.name, entry.type,
      entry.type === 2 ? entry.start : entry.start, entry.size);
  });
  return bytes;
}

function wordFixture(){
  const textOffset = 0x800;
  const text = "Quarterly Report\rRevenue grew 12%.\r" +
    "See \x13 HYPERLINK \"https://example.com\" \x14the site\x15.\r" +
    "Item\x07Total\x07\r";
  const word = new Uint8Array(textOffset + text.length);
  put16(word, 0, 0xA5EC);
  put16(word, 2, 0x00C1);
  put16(word, 0x0A, 0);
  put32(word, 0x01A2, 0);
  put32(word, 0x01A6, 21);
  for(let i = 0; i < text.length; i++) word[textOffset + i] = text.charCodeAt(i) & 0xFF;

  const plc = Buffer.alloc(16);
  plc.writeUInt32LE(0, 0);
  plc.writeUInt32LE(text.length, 4);
  plc.writeUInt32LE((textOffset * 2 | 0x40000000) >>> 0, 10);
  const clx = Buffer.concat([Buffer.from([0x02]), u32(plc.length), plc]);
  return compound([
    { name: "WordDocument", data: Buffer.from(word) },
    { name: "0Table", data: clx }
  ]);
}

function record(type, instance, body, ver){
  const payload = Buffer.isBuffer(body) ? body : Buffer.concat(body || []);
  const head = Buffer.alloc(8);
  head.writeUInt16LE(((instance & 0x0FFF) << 4) | ((ver == null ? 0 : ver) & 0xF), 0);
  head.writeUInt16LE(type, 2);
  head.writeUInt32LE(payload.length, 4);
  return Buffer.concat([head, payload]);
}

function textSlide(title, body){
  return [
    record(1011, 0, Buffer.alloc(20), 0),
    record(3999, 0, u32(0), 0),
    record(4000, 0, Buffer.from(title + "\r", "utf16le"), 0),
    record(3999, 1, u32(1), 0),
    record(4008, 0, Buffer.from(body + "\r", "latin1"), 0)
  ];
}

function powerpointFixture(){
  const slideList = record(4080, 0, [].concat(
    textSlide("Quarterly Report", "Revenue grew 12%\r"),
    textSlide("Next steps", "Ship the Linux build\r")
  ), 0xF);
  const document = record(1000, 0, [slideList], 0xF);
  const drawing = record(0xF000, 0, Buffer.alloc(8), 0);
  return compound([
    { name: "PowerPoint Document", data: Buffer.concat([document, drawing]) }
  ]);
}

const word = wordFixture();
const powerpoint = powerpointFixture();
fs.writeFileSync(path.join(OUT, "sample.doc"), word);
fs.writeFileSync(path.join(OUT, "sample.ppt"), powerpoint);
console.log("sample.doc", word.length + " bytes");
console.log("sample.ppt", powerpoint.length + " bytes");
