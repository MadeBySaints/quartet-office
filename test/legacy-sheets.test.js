"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const calls = { created: null, opened: [], toasts: [] };
const App = {
  toast(message){ calls.toasts.push(String(message)); },
  files: {
    create(kind, name, data){
      calls.created = { kind, name, data };
      return { id: "legacy-file", kind, name };
    }
  },
  apps: {
    sheets: { open(id){ calls.opened.push(id); } }
  }
};

global.window = { App, desktop: { formats: { pick(){ return Promise.resolve(null); } } } };
const Importers = require("../js/importers.js");
require("../js/formats/xls.js");
require("../js/formats/xlsb.js");
require("../js/formats/dbf.js");
require("../js/formats/wk1.js");
require("../js/formats/slk.js");

const FIXTURES = path.join(__dirname, "fixtures");
const read = name => new Uint8Array(fs.readFileSync(path.join(FIXTURES, name)));

function unzip(bytes){
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for(let at = bytes.length - 22; at >= 0; at--){
    if(view.getUint32(at, true) === 0x06054b50){ eocd = at; break; }
  }
  assert.notEqual(eocd, -1);
  const count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  const files = {};
  for(let index = 0; index < count; index++){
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

function reset(){
  calls.created = null;
  calls.opened.length = 0;
  calls.toasts.length = 0;
}

function context(name, source){
  const ext = name.split(".").pop();
  const ctx = Importers.context(Object.assign({ name, ext }, source));
  return ctx;
}

test("all five extensions are offered to Sheets", () => {
  const exts = Importers.extsOf("sheets");
  ["xls", "xlsb", "dbf", "wk1", "slk"].forEach(ext => {
    assert.ok(exts.indexOf(ext) !== -1, ext + " must be offered");
    assert.ok(Importers.find("sheets", ext), ext + " must have a reader");
  });
});

test("each reader creates and opens one workbook through the registry", () => {
  const cases = [
    { file: "sample.xls", source: () => ({ bytes: read("sample.xls") }), tabs: 2, cell: "B2", value: "7" },
    { file: "sample.xlsb", source: () => ({ entries: unzip(read("sample.xlsb")), zip: true }), tabs: 2, cell: "B2", value: "7" },
    { file: "sample.dbf", source: () => ({ bytes: read("sample.dbf") }), tabs: 1, cell: "A2", value: "Alpha" },
    { file: "sample.wk1", source: () => ({ bytes: read("sample.wk1") }), tabs: 1, cell: "A1", value: "42" },
    { file: "sample.slk", source: () => ({ bytes: read("sample.slk") }), tabs: 1, cell: "A2", value: "Alpha" }
  ];
  cases.forEach(item => {
    reset();
    const meta = Importers.find("sheets", item.file.split(".").pop())
      .run(context(item.file, item.source()));
    assert.equal(meta.kind, "sheet", item.file);
    assert.equal(calls.created.kind, "sheet", item.file);
    assert.equal(calls.created.data.tabs.length, item.tabs, item.file);
    assert.equal(calls.created.data.tabs[0].cells[item.cell], item.value, item.file);
    assert.deepEqual(calls.opened, ["legacy-file"], item.file);
    assert.match(calls.toasts.join(" "), new RegExp("Imported " + item.file));
  });
});

test("the .xls toast names what was left behind", () => {
  reset();
  Importers.find("sheets", "xls").run(context("sample.xls", { bytes: read("sample.xls") }));
  assert.match(calls.toasts[0], /colours, borders, charts and pictures were not kept/);
});

test("a legacy sheet keeps rows and columns past the old 400 x 60 ceiling", () => {
  reset();
  const lines = [];
  for(let col = 1; col <= 70; col++) lines.push("C;X" + col + ";Y1;K" + col);
  for(let row = 2; row <= 450; row++) lines.push('C;X1;Y' + row + ';K"' + row + '"');
  Importers.find("sheets", "slk").run(Importers.context({
    name: "large.slk", ext: "slk", bytes: new TextEncoder().encode(lines.join("\n"))
  }));
  assert.equal(calls.created.data.rows, 450);
  assert.equal(calls.created.data.cols, 70);
  assert.equal(calls.created.data.tabs[0].cells.A400, "400");
  assert.equal(calls.created.data.tabs[0].cells.A450, "450");
  assert.equal(calls.created.data.tabs[0].cells.A1, "1");
});

test("index.html loads the compound reader before the legacy readers", () => {
  const page = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const cfb = page.indexOf('src="js/formats/cfb.js"');
  assert.ok(cfb !== -1, "the compound file reader must load");
  ["legacy-sheets", "xls", "xlsb", "dbf", "wk1", "slk"].forEach(name => {
    const at = page.indexOf('src="js/formats/' + name + '.js"');
    assert.ok(at !== -1, name + " must load");
    assert.ok(at > cfb, name + " must load after the compound reader");
  });
});

test("a broken .xls is refused instead of creating an empty workbook", () => {
  reset();
  assert.throws(() => Importers.find("sheets", "xls").run(
    Importers.context({ name: "bad.xls", ext: "xls", bytes: new Uint8Array(16) })), /compound|readable/);
  assert.equal(calls.created, null);
});
