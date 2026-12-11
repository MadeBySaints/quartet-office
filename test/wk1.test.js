"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const Wk1 = require("../js/formats/wk1.js");

const bytes = new Uint8Array(fs.readFileSync(path.join(__dirname, "fixtures", "sample.wk1")));

test("keeps a number, a label and a cached formula result", () => {
  const sheet = Wk1.read(bytes)[0];
  assert.equal(sheet.name, "Sheet1");
  assert.equal(sheet.cells.A1, "42");
  assert.equal(sheet.cells.A2, "Hello");
  assert.equal(sheet.cells.A3, "99");
});

test("an empty worksheet still returns one sheet", () => {
  const empty = Wk1.read(Uint8Array.from([0, 0, 0, 0, 1, 0, 0, 0]));
  assert.equal(empty.length, 1);
  assert.deepEqual(empty[0].cells, {});
});
