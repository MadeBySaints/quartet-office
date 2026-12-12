"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");

function makeApp(){
  const calls = { docs: [], docx: null, xlsx: null, pptx: null, toasts: [], created: null };
  const App = {
    calls,
    toast(message){ calls.toasts.push(String(message)); },
    files: {
      create(kind, name, data){
        calls.created = { kind, name, data };
        return { id: "fixture-file", kind, name };
      }
    },
    apps: {
      docs: {
        createWith(html, label){
          calls.docs.push({ html, label });
          return { id: "fixture-doc", kind: "doc", name: label };
        },
        sanitize(html){ return String(html).replace(/<script[\s\S]*?<\/script>/gi, ""); },
        importDocx(parts, media, name, skipped){
          calls.docx = { parts, media, name, skipped };
          return { id: "fixture-docx", kind: "doc", name };
        }
      },
      sheets: {
        open(){},
        importEntries(entries, name){
          calls.xlsx = { entries, name };
          return { id: "fixture-sheet", kind: "sheet", name };
        }
      },
      slides: {
        importPptxResponse(res){
          calls.pptx = res;
          return { id: "fixture-deck", kind: "deck", name: res.name };
        }
      }
    }
  };
  return App;
}

const App = makeApp();
global.window = {
  App,
  desktop: {
    formats: {
      pick(){ return Promise.resolve(null); }
    }
  }
};

const Importers = require("../js/importers.js");

function pickWith(payload){
  global.window.desktop.formats.pick = () => Promise.resolve(payload);
}

const encode = text => new TextEncoder().encode(text);

test("the registry normalises extensions and replaces an importer by id", () => {
  const before = Importers.registry.length;
  Importers.register({ id: "scratch", app: "docs", exts: [".XYZ", "xyz"], run(){} });
  assert.deepEqual(Importers.find("docs", "xyz").exts, ["xyz"]);
  Importers.register({ id: "scratch", app: "docs", exts: ["abc"], run(){} });
  assert.equal(Importers.registry.length, before + 1, "one importer per id");
  assert.equal(Importers.find("docs", "xyz"), null, "the replacement dropped the old extensions");
  assert.equal(Importers.find("docs", "abc").id, "scratch");
});

test("a bad importer definition is refused", () => {
  assert.throws(() => Importers.register({ id: "empty", exts: [], run(){} }), /id, at least one extension/);
  assert.throws(() => Importers.register({ id: "norun", exts: ["zzz"] }), /id, at least one extension/);
});

test("each app advertises the formats it can open", () => {
  ["docx", "docm", "dotx", "dotm", "txt", "html", "htm"].forEach(ext => {
    assert.ok(Importers.extsOf("docs").indexOf(ext) !== -1, ext + " must be offered to Docs");
  });
  ["xlsx", "xlsm", "xltx", "csv", "tsv"].forEach(ext => {
    assert.ok(Importers.extsOf("sheets").indexOf(ext) !== -1, ext + " must be offered to Sheets");
  });
  ["pptx", "pptm", "potx", "ppsx"].forEach(ext => {
    assert.ok(Importers.extsOf("slides").indexOf(ext) !== -1, ext + " must be offered to Slides");
  });
  assert.deepEqual(Importers.extOf("A.B.DOCM"), "docm");
  assert.deepEqual(Importers.extOf("no-extension"), "");
});

test("plain text becomes paragraphs and keeps escaped markup", async () => {
  const start = App.calls.docs.length;
  pickWith({ ok: true, name: "notes.txt", ext: "txt", zip: false, bytes: encode("One <tag>\n\nTwo & three") });
  const meta = await Importers.open("docs");
  assert.equal(meta.id, "fixture-doc");
  assert.equal(App.calls.docs.length, start + 1);
  const last = App.calls.docs[App.calls.docs.length - 1];
  assert.equal(last.label, "notes");
  assert.match(last.html, /<p>One &lt;tag&gt;<\/p>/);
  assert.match(last.html, /<p>Two &amp; three<\/p>/);
});

test("a cancelled picker changes nothing", async () => {
  const start = App.calls.docs.length;
  pickWith({ ok: false, canceled: true });
  assert.equal(await Importers.open("docs"), null);
  assert.equal(App.calls.docs.length, start);
});

test("a format the app does not handle is refused with a clear message", async () => {
  App.calls.toasts.length = 0;
  pickWith({ ok: true, name: "notes.txt", ext: "txt", zip: false, bytes: encode("hello") });
  assert.equal(await Importers.open("slides"), null);
  assert.match(App.calls.toasts.join(" "), /cannot open \.txt in Slides/);
});

test("a .docx container reaches the Word reader with its XML and picture", async () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47]);
  pickWith({
    ok: true, name: "Report.docx", ext: "docx", zip: true,
    entries: {
      "word/document.xml": encode("<w:document><w:body/></w:document>"),
      "word/media/image1.png": png,
      "word/media/image2.emf": Uint8Array.from([1, 2, 3]),
      "docProps/core.xml": encode("<core/>")
    }
  });
  const meta = await Importers.open("docs");
  assert.equal(meta.id, "fixture-docx");
  assert.equal(App.calls.docx.name, "Report");
  assert.match(App.calls.docx.parts["word/document.xml"], /<w:document>/);
  assert.equal(App.calls.docx.parts["docProps/core.xml"], undefined, "only Word parts cross over");
  assert.match(App.calls.docx.media["word/media/image1.png"], /^data:image\/png;base64,/);
  assert.equal(App.calls.docx.skipped, 1, "an unsupported picture is counted");
});

test("macro and template Word containers use the same reader", async () => {
  pickWith({
    ok: true, name: "Letter.dotx", ext: "dotx", zip: true,
    entries: { "word/document.xml": encode("<w:document/>") }
  });
  assert.ok(await Importers.open("docs"));
  assert.equal(App.calls.docx.name, "Letter");
});

test("a CSV file fills cells and respects quotes", async () => {
  pickWith({
    ok: true, name: "Q1.csv", ext: "csv", zip: false,
    bytes: encode('name,total\n"Alpha, Inc",7\nBeta,8')
  });
  const meta = await Importers.open("sheets");
  assert.equal(meta.kind, "sheet");
  const cells = App.calls.created.data.tabs[0].cells;
  assert.equal(cells.A1, "name");
  assert.equal(cells.B1, "total");
  assert.equal(cells.A2, "Alpha, Inc");
  assert.equal(cells.B2, "7");
  assert.equal(cells.A3, "Beta");
});

test("a CSV file larger than the grid is cut to the 400 × 60 ceiling", () => {
  const rows = Array.from({ length: 450 }, (_, r) =>
    Array.from({ length: 70 }, (_, c) => r + ":" + c).join(",")).join("\n");
  const parsed = Importers.parseCsv(rows, ",");
  assert.equal(parsed.length, 450);
  assert.equal(parsed[0].length, 70);
});

test("an .xlsx container reaches the workbook reader as text parts", async () => {
  pickWith({
    ok: true, name: "Budget.xlsx", ext: "xlsx", zip: true,
    entries: {
      "xl/workbook.xml": encode("<workbook/>"),
      "xl/worksheets/sheet1.xml": encode("<worksheet/>"),
      "xl/media/logo.png": Uint8Array.from([1, 2, 3])
    }
  });
  await Importers.open("sheets");
  assert.equal(App.calls.xlsx.name, "Budget");
  assert.match(App.calls.xlsx.entries["xl/workbook.xml"], /<workbook\/>/);
  assert.equal(App.calls.xlsx.entries["xl/media/logo.png"], undefined);
});

test("a .pptx container reaches the deck reader", async () => {
  pickWith({
    ok: true, name: "Deck.pptx", ext: "pptx", zip: true,
    entries: {
      "ppt/presentation.xml": encode("<p:presentation/>"),
      "ppt/media/photo.jpg": Uint8Array.from([0xff, 0xd8, 0xff])
    }
  });
  await Importers.open("slides");
  assert.equal(App.calls.pptx.name, "Deck");
  assert.match(App.calls.pptx.parts["ppt/presentation.xml"], /presentation/);
  assert.match(App.calls.pptx.media["ppt/media/photo.jpg"], /^data:image\/jpeg;base64,/);
});

test("the Slides home offers the same open and import actions as Docs and Sheets", () => {
  const page = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const slides = fs.readFileSync(path.join(ROOT, "js", "slides.js"), "utf8");
  const importers = fs.readFileSync(path.join(ROOT, "js", "importers.js"), "utf8");
  const start = page.indexOf('id="slides-home"');
  const end = page.indexOf('id="slides-files"');
  assert.ok(start !== -1 && end > start, "the Slides home screen is present");
  const home = page.slice(start, end);
  ["slides-home-open-file", "slides-home-import-pptx", "slides-home-import-pdf",
    "slides-home-import-images"].forEach(id => {
    assert.ok(home.indexOf('id="' + id + '"') !== -1, id + " must sit on the Slides home");
  });
  const bindings = {};
  for(const match of slides.matchAll(/bindImportActions\(\[([^\]]+)\],\s*(pick\w+)\)/g)){
    bindings[match[2]] = Array.from(match[1].matchAll(/"([^"]+)"/g), item => item[1]);
  }
  assert.deepEqual(bindings, {
    pickPptx: ["slides-import-pptx", "slides-home-import-pptx"],
    pickPdf: ["slide-import-pdf", "slides-home-import-pdf"],
    pickImages: ["slide-import-images", "slides-home-import-images"]
  }, "each action must bind the editor and home buttons");
  assert.match(importers, /slides-home-open-file/);
});

test("the desktop bridge and the shell expose the one picker", () => {
  const preload = fs.readFileSync(path.join(ROOT, "desktop", "preload.js"), "utf8");
  const main = fs.readFileSync(path.join(ROOT, "desktop", "main.js"), "utf8");
  const page = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.match(preload, /formats:\s*\{[\s\S]*?quartet:format-pick/);
  assert.match(main, /quartet:format-pick/);
  assert.match(main, /filters: extensions\.length/);
  assert.match(main, /total > 256 \* 1024 \* 1024/);
  ["docs-open-file", "sheets-open-file", "slides-open-file"].forEach(id => {
    assert.ok(page.indexOf('id="' + id + '"') !== -1, id + " must exist");
  });
  assert.ok(page.indexOf('src="js/importers.js"') !== -1, "the registry must load");
});
