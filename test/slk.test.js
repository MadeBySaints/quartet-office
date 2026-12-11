"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const Slk = require("../js/formats/slk.js");

const text = fs.readFileSync(path.join(__dirname, "fixtures", "sample.slk"), "utf8");

test("keeps coordinates, strings and numbers", () => {
  const sheet = Slk.read(text)[0];
  assert.equal(sheet.cells.A1, "Item");
  assert.equal(sheet.cells.B1, "Total");
  assert.equal(sheet.cells.A2, "Alpha");
  assert.equal(sheet.cells.B2, "7");
  assert.equal(sheet.cells.A3, "Beta");
  assert.equal(sheet.cells.B3, "8");
});

test("a quoted string may contain a semicolon", () => {
  assert.equal(Slk.read(text)[0].cells.A4, "Semi; colon");
});

test("rows beyond the 400-row ceiling are dropped", () => {
  const lines = [];
  for(let row = 1; row <= 450; row++) lines.push('C;X1;Y' + row + ';K"' + row + '"');
  lines.push("E");
  const sheet = Slk.read(lines.join("\n"))[0];
  assert.equal(sheet.cells.A400, "400");
  assert.equal(sheet.cells.A401, undefined);
});
