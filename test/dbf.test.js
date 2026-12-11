"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const Dbf = require("../js/formats/dbf.js");

const bytes = new Uint8Array(fs.readFileSync(path.join(__dirname, "fixtures", "sample.dbf")));

test("field names become the first row", () => {
  const sheet = Dbf.read(bytes)[0];
  assert.equal(sheet.cells.A1, "ITEM");
  assert.equal(sheet.cells.B1, "TOTAL");
  assert.equal(sheet.cells.C1, "DATE");
  assert.equal(sheet.cells.D1, "ACTIVE");
});

test("keeps text, numbers, dates and logical values", () => {
  const sheet = Dbf.read(bytes)[0];
  assert.equal(sheet.cells.A2, "Alpha");
  assert.equal(sheet.cells.B2, "7");
  assert.equal(sheet.cells.C2, "2024-01-01");
  assert.equal(sheet.cells.D2, "TRUE");
  assert.equal(sheet.cells.A3, "Beta");
  assert.equal(sheet.cells.B3, "8");
  assert.equal(sheet.cells.D3, "FALSE");
});

test("keeps a comma in a character field", () => {
  assert.equal(Dbf.read(bytes)[0].cells.A4, "Alpha, Inc");
});

test("a file without a header is refused", () => {
  assert.throws(() => Dbf.read(new Uint8Array(8)), /readable \.dbf/);
});
