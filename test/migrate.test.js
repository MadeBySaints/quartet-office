"use strict";

const test = require("node:test");
const assert = require("node:assert");
const { migrateLegacy } = require("../js/migrate.js");

function run(store){
  const made = [];
  const created = migrateLegacy(key => store[key] || null, (kind, name, data) => {
    made.push({ kind, name, data });
  });
  return { created, made };
}

test("migrates a legacy document", () => {
  const { created, made } = run({ "lite.doc": { title: "Notes", body: "<p>hi</p>" } });
  assert.equal(created, 1);
  assert.deepEqual(made[0], { kind: "doc", name: "Notes", data: { html: "<p>hi</p>" } });
});

test("migrates legacy sheet tabs and keeps charts", () => {
  const tabs = [{ name: "Q4", cells: { A1: "1" }, charts: [{ id: "c1" }] }];
  const { made } = run({ "lite.sheet": { name: "Budget", active: 0, tabs } });
  assert.equal(made.length, 1);
  assert.equal(made[0].kind, "sheet");
  assert.deepEqual(made[0].data.tabs[0].charts, [{ id: "c1" }]);
});

test("migrates a legacy cell map and its bold map", () => {
  const { made } = run({ "lite.sheet": { cells: { A1: "x" }, bold: { A1: true } } });
  assert.deepEqual(made[0].data.tabs[0], {
    name: "Sheet1",
    cells: { A1: "x" },
    style: { A1: { b: 1 } },
    charts: []
  });
});

test("migrates a legacy deck", () => {
  const { made } = run({ "lite.deck": { name: "Pitch", slides: [{ title: "One", body: "Two" }] } });
  assert.equal(made[0].kind, "deck");
  assert.equal(made[0].data.slides[0].title, "One");
  assert.equal(made[0].data.accent, "#c43e1c");
});

test("does nothing when there is no legacy data", () => {
  const { created, made } = run({});
  assert.equal(created, 0);
  assert.equal(made.length, 0);
});
