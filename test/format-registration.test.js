"use strict";

/* The Node readers are exported through module.exports, so a plain require
   does not run the browser wiring. These tests load each file in a sandbox with
   a fake window and prove it registers the extensions the picker offers. */

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function load(file){
  const registered = [];
  const formats = {};
  const App = {
    importers: { register(def){ registered.push(def); } },
    formats,
    toast(){},
    apps: { docs: { createWith(){ return { id: "doc" }; }, sanitize(html){ return html; } } }
  };
  const sandbox = {
    window: { App },
    module: { exports: {} },
    TextEncoder, TextDecoder, btoa, atob, Buffer, console
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", "formats", file), "utf8"),
    sandbox, { filename: file });
  return { registered, formats };
}

test("the RTF module registers the rtf extension", () => {
  const { registered, formats } = load("rtf.js");
  assert.equal(registered.length, 1);
  assert.equal(registered[0].id, "rtf");
  assert.deepEqual(registered[0].exts, ["rtf"]);
  assert.equal(typeof formats.rtf.toHtml, "function");
});

test("the Markdown module registers md and markdown", () => {
  const { registered, formats } = load("markdown.js");
  assert.equal(registered.length, 1);
  assert.deepEqual(registered[0].exts, ["md", "markdown"]);
  assert.equal(typeof formats.markdown.toHtml, "function");
  assert.equal(typeof formats.markdown.fromHtml, "function");
});

test("the EPUB module registers epub", () => {
  const { registered, formats } = load("epub.js");
  assert.equal(registered.length, 1);
  assert.deepEqual(registered[0].exts, ["epub"]);
  assert.equal(typeof formats.epub.read, "function");
});
