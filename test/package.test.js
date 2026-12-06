"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const { APPS, FILES, ASSOCIATIONS } = require("../desktop/package-config.js");

test("both Windows targets ship the same five apps", () => {
  assert.deepEqual(Object.keys(APPS), ["office", "docs", "sheets", "slides", "photos"]);
  assert.equal(APPS.slides, "Slides");
});

test("the shared manifest keeps the presenter and both smoke probes", () => {
  ["index.html", "presenter.html", "desktop/main.js", "desktop/preload.js",
    "desktop/asset-path.js", "desktop/smoke-sheets.js", "desktop/smoke-slides.js",
    "package.json"].forEach(file => {
    assert.ok(FILES.indexOf(file) !== -1, file + " must be packaged");
  });
});

test("associations cover the three native formats only", () => {
  assert.deepEqual(Object.keys(ASSOCIATIONS).sort(), ["docs", "sheets", "slides"]);
  assert.equal(ASSOCIATIONS.docs[0].ext, "docx");
  assert.equal(ASSOCIATIONS.sheets[0].ext, "xlsx");
  assert.equal(ASSOCIATIONS.slides[0].ext, "pptx");
  const ids = [].concat(...Object.values(ASSOCIATIONS)).map(a => a.progId);
  assert.equal(new Set(ids).size, ids.length, "each format needs its own ProgID");
});

test("the installer registers Open With entries and removes them, never the default", () => {
  Object.keys(ASSOCIATIONS).forEach(key => {
    const include = fs.readFileSync(path.join(ROOT, "build", "assoc-" + key + ".nsh"), "utf8");
    assert.match(include, /OpenWithProgids/);
    assert.match(include, /customUnInstall/);
    assert.match(include, /DeleteRegValue/);
    assert.doesNotMatch(include, new RegExp('Software\\\\\\\\Classes\\\\\\\\.' + ASSOCIATIONS[key][0].ext + '" ""'));
  });
  const builder = fs.readFileSync(path.join(ROOT, "desktop", "package-installers.js"), "utf8");
  assert.doesNotMatch(builder, /fileAssociations\s*:/);
  assert.match(builder, /assoc-" \+ key \+ "\.nsh/);
});
