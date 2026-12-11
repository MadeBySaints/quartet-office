"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const Xlsb = require("../js/formats/xlsb.js");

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
    files[name] = new Uint8Array(bytes.subarray(start, start + size));
    at += 46 + nameLength + extra + comment;
  }
  return files;
}

const entries = unzip(new Uint8Array(fs.readFileSync(path.join(__dirname, "fixtures", "sample.xlsb"))));

test("reads sheet names from the binary workbook part", () => {
  const result = Xlsb.read(entries);
  assert.deepEqual(result.sheets.map(sheet => sheet.name), ["Budget", "Notes"]);
});

test("keeps shared strings, numbers, booleans and inline strings", () => {
  const sheet = Xlsb.read(entries).sheets[0];
  assert.equal(sheet.cells.A1, "Item");
  assert.equal(sheet.cells.B1, "Alpha");
  assert.equal(sheet.cells.B2, "7");
  assert.equal(sheet.cells.B3, "8");
  assert.equal(sheet.cells.A4, "TRUE");
  assert.equal(sheet.cells.B4, "Text");
  assert.equal(sheet.cells.C5, "15");
});

test("reads the second sheet", () => {
  assert.equal(Xlsb.read(entries).sheets[1].cells.A1, "Hello");
});

test("a record header uses the two-byte id and a varint length", () => {
  assert.ok(entries["xl/workbook.bin"].length > 0);
  const seen = [];
  Xlsb.records(entries["xl/workbook.bin"], id => { seen.push(id); });
  assert.ok(seen.indexOf(0x009C) !== -1, "BrtBundleSh is found");
  assert.ok(seen.indexOf(0x0083) !== -1, "BrtBeginBook is found");
});
