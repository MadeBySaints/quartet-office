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
    const assoc = ASSOCIATIONS[key][0];
    const include = fs.readFileSync(path.join(ROOT, "build", "assoc-" + key + ".nsh"), "utf8");
    assert.ok(include.includes('WriteRegNone HKCU "Software\\Classes\\.' + assoc.ext + '\\OpenWithProgids" "' + assoc.progId + '"'),
      key + " must add an Open With entry for " + assoc.ext);
    assert.ok(include.includes('DeleteRegValue HKCU "Software\\Classes\\.' + assoc.ext + '\\OpenWithProgids" "' + assoc.progId + '"'),
      key + " must remove its Open With entry");
    assert.ok(include.includes('DeleteRegKey HKCU "Software\\Classes\\' + assoc.progId + '"'),
      key + " must remove its ProgID");
    assert.doesNotMatch(include, new RegExp('WriteReg\\w* HKCU "Software\\\\Classes\\\\.' + assoc.ext + '" ""'),
      key + " must not write the default handler");

    /* Both default locations are read and compared before anything is removed,
       so an unrelated handler is never deleted. */
    [{
      read: 'ReadRegStr $R9 HKCU "Software\\Classes\\.' + assoc.ext + '" ""',
      del: 'DeleteRegValue HKCU "Software\\Classes\\.' + assoc.ext + '" ""'
    }, {
      read: 'ReadRegStr $R9 HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\.' + assoc.ext + '\\UserChoice" "ProgId"',
      del: 'DeleteRegKey HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\.' + assoc.ext + '\\UserChoice"'
    }].forEach(guard => {
      const readAt = include.indexOf(guard.read);
      const cmpAt = include.indexOf('StrCmp $R9 "' + assoc.progId + '" 0 +2', readAt);
      const delAt = include.indexOf(guard.del, cmpAt);
      assert.ok(readAt !== -1, key + " must read " + guard.read);
      assert.ok(cmpAt > readAt, key + " must compare the value it read");
      assert.ok(delAt > cmpAt, key + " must clear only its own default after the comparison");
    });
  });
  const apps = fs.readFileSync(path.join(ROOT, "desktop", "package-apps.js"), "utf8");
  const installers = fs.readFileSync(path.join(ROOT, "desktop", "package-installers.js"), "utf8");
  [apps, installers].forEach(source => {
    assert.match(source, /require\("\.\/package-config\.js"\)/);
    assert.match(source, /files: FILES/);
  });
  assert.doesNotMatch(installers, /fileAssociations\s*:/);
  assert.match(installers, /assoc-" \+ key \+ "\.nsh/);
});
