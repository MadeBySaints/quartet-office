"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const Xls = require("../js/formats/xls.js");

const bytes = new Uint8Array(fs.readFileSync(path.join(__dirname, "fixtures", "sample.xls")));

test("reads both sheets and their names", () => {
  const sheets = Xls.read(bytes);
  assert.equal(sheets.length, 2);
  assert.equal(sheets[0].name, "Budget");
  assert.equal(sheets[1].name, "Notes");
});

test("keeps text, numbers and a decoded formula", () => {
  const sheet = Xls.read(bytes)[0];
  assert.equal(sheet.cells.A1, "Item");
  assert.equal(sheet.cells.B1, "Total");
  assert.equal(sheet.cells.A2, "Alpha");
  assert.equal(sheet.cells.B2, "7");
  assert.equal(sheet.cells.A3, "Beta");
  assert.equal(sheet.cells.B3, "8");
  assert.equal(sheet.cells.C4, "=SUM($B$2:$B$3)", "the formula survives, not only its cache");
  assert.equal(sheet.cells.A5, "First half");
});

test("keeps the bold style and a date format", () => {
  const sheet = Xls.read(bytes)[0];
  assert.deepEqual(sheet.style.B2, { b: 1 });
  assert.deepEqual(sheet.style.D2, { f: "date" });
  assert.equal(sheet.cells.D2, "2024-01-01", "the serial becomes an ISO date");
});

test("keeps a merged range", () => {
  assert.deepEqual(Xls.read(bytes)[0].merges, ["A5:B5"]);
});

test("reads a label from the second sheet", () => {
  assert.equal(Xls.read(bytes)[1].cells.A1, "Hello");
});

test("a shared string split across a CONTINUE keeps its text", () => {
  const first = Uint8Array.from([
    1, 0, 0, 0,             // total
    1, 0, 0, 0,             // unique
    8, 0,                   // 8 characters
    0,                      // compressed
    0x48, 0x69              // "Hi"
  ]);
  const second = Uint8Array.from([
    0,                      // new compression flag at the CONTINUE boundary
    0x20, 0x74, 0x68, 0x65, 0x72, 0x65 // " there"
  ]);
  assert.deepEqual(Xls.parseSst([first, second]), ["Hi there"]);
});

test("an RK integer and a scaled RK decode correctly", () => {
  assert.equal(Xls.rkValue(((8 << 2) | 2) >>> 0), 8);
  assert.equal(Xls.rkValue((((8 << 2) | 3) >>> 0)), 0.08);
});

/* LibreOffice wrote this file from a CSV; it is the producer-made counterpart
   to the hand-built sample.xls. */
test("a LibreOffice-written .xls opens with its values", () => {
  const sheets = Xls.read(new Uint8Array(fs.readFileSync(path.join(__dirname, "fixtures", "real.xls"))));
  assert.ok(Array.isArray(sheets));
  assert.equal(sheets.length, 1);
  assert.equal(sheets[0].name, "sheet");
  assert.equal(sheets[0].cells.A1, "item");
  assert.equal(sheets[0].cells.B1, "total");
  assert.equal(sheets[0].cells.A2, "Alpha");
  assert.equal(sheets[0].cells.B2, "7");
  assert.equal(sheets[0].cells.A3, "Beta");
  assert.equal(sheets[0].cells.B3, "8");
});
