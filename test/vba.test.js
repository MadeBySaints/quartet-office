"use strict";

/* Macros are preserved as opaque bytes and never run. These tests cover the
   four places that could silently drop them: the reader, the stored payload,
   the three OOXML writers and the format picker. The converter check runs only
   when LibreOffice is installed (as it is on a developer machine), so CI still
   passes without it. */

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const { execFileSync } = require("node:child_process");
const { pathToFileURL } = require("node:url");

const FIXTURES = path.join(__dirname, "fixtures");

const calls = { toasts: [] };
const App = {
  toast(message){ calls.toasts.push(String(message)); },
  formats: {},
  apps: {
    docs: {
      importDocx(parts, media, name, skipped, vba){
        calls.word = { parts, media, name, skipped, vba };
        return { id: "doc", kind: "doc" };
      }
    },
    sheets: {
      importEntries(entries, name, vba){
        calls.sheet = { entries, name, vba };
        return { id: "sheet", kind: "sheet" };
      }
    },
    slides: {
      importPptxResponse(res){
        calls.deck = res;
        return { id: "deck", kind: "deck" };
      }
    }
  }
};

global.window = { App };
const Vba = require("../js/formats/vba.js");
const Zip = require("../js/zip.js");
const Importers = require("../js/importers.js");

const SIGNATURE = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];

function projectBytes(size){
  const bytes = new Uint8Array(size || 1536);
  for(let i = 0; i < SIGNATURE.length; i++) bytes[i] = SIGNATURE[i];
  for(let i = 8; i < bytes.length; i += 97) bytes[i] = i & 0xFF;
  return bytes;
}

/* ZIP.build stores its entries uncompressed, so the stored fixture files can
   be read from the central directory alone. Deflated entries are accepted too
   in case a future fixture comes from another producer. */
function unzip(input){
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for(let at = bytes.length - 22; at >= 0; at--){
    if(view.getUint32(at, true) === 0x06054b50){ eocd = at; break; }
  }
  assert.notEqual(eocd, -1, "a readable ZIP end record");
  const count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  const out = {};
  for(let index = 0; index < count; index++){
    assert.equal(view.getUint32(at, true), 0x02014b50);
    const method = view.getUint16(at + 10, true);
    const nameLength = view.getUint16(at + 28, true);
    const extra = view.getUint16(at + 30, true);
    const comment = view.getUint16(at + 32, true);
    const size = view.getUint32(at + 24, true);
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const localName = view.getUint16(local + 26, true);
    const localExtra = view.getUint16(local + 28, true);
    const start = local + 30 + localName + localExtra;
    const data = bytes.subarray(start, start + size);
    out[name] = method === 0 ? data : new Uint8Array(zlib.inflateRawSync(data));
    at += 46 + nameLength + extra + comment;
  }
  return out;
}

function fixtureFiles(name){
  const entries = unzip(fs.readFileSync(path.join(FIXTURES, name)));
  return Object.keys(entries).map(part => ({ name: part, data: entries[part] }));
}

function textPart(files, name){
  const part = files.filter(item => item.name === name)[0];
  if(!part) return "";
  return typeof part.data === "string" ? part.data : new TextDecoder().decode(part.data);
}

function hasPart(files, name){
  return files.some(item => item.name === name);
}

test("base64 keeps every byte", () => {
  const bytes = projectBytes(31);
  assert.deepEqual(Array.from(Vba.decode(Vba.encode(bytes))), Array.from(bytes));
  assert.equal(Vba.encode(new Uint8Array(0)), "");
});

test("a VBA part is found, measured and stored as base64", () => {
  const bytes = projectBytes(2048);
  const found = Vba.find({
    "word/document.xml": new Uint8Array([60]),
    "word/vbaProject.bin": bytes
  });
  assert.equal(found.size, 2048);
  assert.equal(found.name, "vbaProject.bin");
  assert.deepEqual(Array.from(Vba.decode(found.data)), Array.from(bytes));
  assert.equal(Vba.find({ "word/document.xml": new Uint8Array([60]) }), null);
});

test("an oversized or non-compound project is refused with a reason", () => {
  const tooBig = new Uint8Array(Vba.MAX_BYTES + 1);
  tooBig.set(SIGNATURE);
  const big = Vba.find({ "xl/vbaProject.bin": tooBig });
  assert.equal(big.tooLarge, true);
  assert.equal(Vba.extract({ "xl/vbaProject.bin": tooBig }).project, null);
  assert.match(Vba.extract({ "xl/vbaProject.bin": tooBig }).warning, /too large/i);

  const fake = new Uint8Array([1, 2, 3, 4]);
  assert.equal(Vba.find({ "ppt/vbaProject.bin": fake }).invalid, true);
  assert.match(Vba.extract({ "ppt/vbaProject.bin": fake }).warning, /not preserved/i);
  assert.match(Vba.problem({ data: Vba.encode(fake), size: 4 }), /not preserved/i);
  assert.match(Vba.problem({ size: Vba.MAX_BYTES + 1 }), /too large/i);
  assert.equal(Vba.problem({ data: Vba.encode(projectBytes(64)), size: 64 }), "");
  assert.equal(Vba.clean({ data: Vba.encode(fake) }), null);
});

test("a stored project round-trips through the renderer shape", () => {
  const bytes = projectBytes(777);
  const stored = Vba.clean({ data: Vba.encode(bytes), name: "C:\\temp\\vbaProject.bin" });
  assert.equal(stored.name, "vbaProject.bin");
  assert.equal(stored.size, 777);
  assert.deepEqual(JSON.parse(JSON.stringify(stored)), stored);
  assert.deepEqual(Array.from(Vba.decode(Vba.clean(JSON.parse(JSON.stringify(stored))).data)), Array.from(bytes));
  assert.equal(Vba.clean({ data: "not base64 at all" }), null);
  assert.equal(Vba.clean(null), null);
});

test("attach writes the macro type, the relationship and the exact bytes", () => {
  const bytes = projectBytes(1234);
  const project = { name: "vbaProject.bin", data: Vba.encode(bytes) };
  for(const [kind, spec] of Object.entries(Vba.KINDS)){
    const files = [
      { name: "[Content_Types].xml", data: '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Override PartName="/' + spec.mainPart + '" ContentType="' + spec.main + '"/></Types>' },
      { name: spec.mainPart, data: "<root/>" },
      { name: spec.rels, data: '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>' }
    ];
    const result = Vba.attach(files, kind, project);
    assert.equal(result.attached, true, kind);
    const types = textPart(result.files, "[Content_Types].xml");
    assert.match(types, new RegExp(spec.macro.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), kind + " main type");
    assert.match(types, /application\/vnd\.ms-office\.vbaProject/, kind + " vba type");
    const rels = textPart(result.files, spec.rels);
    assert.match(rels, /relationships\/vbaProject/, kind + " relationship");
    assert.equal(hasPart(result.files, spec.part), true, kind + " part");
    const stored = unzip(Zip.build(result.files));
    assert.deepEqual(Array.from(stored[spec.part]), Array.from(bytes), kind + " bytes");
    assert.equal(files.length, 3, "the input list is not mutated");
  }
});

test("attach is idempotent and leaves a macro-free package alone", () => {
  const bytes = projectBytes(256);
  const files = fixtureFiles("sample.docx");
  const once = Vba.attach(files, "word", { data: Vba.encode(bytes) });
  const twice = Vba.attach(once.files, "word", { data: Vba.encode(bytes) });
  const types = textPart(twice.files, "[Content_Types].xml");
  assert.equal((types.match(/vbaProject\.bin/g) || []).length, 1);
  assert.equal((textPart(twice.files, "word/_rels/document.xml.rels").match(/Target="vbaProject\.bin"/g) || []).length, 1);
  assert.equal(twice.files.filter(item => /vbaProject\.bin$/i.test(item.name)).length, 1);

  const plain = Vba.attach(files, "word", null);
  assert.equal(plain.attached, false);
  assert.equal(plain.files, files);
});

test("the format picker passes the project to all three importers", async () => {
  const wordEntries = {
    "word/document.xml": new TextEncoder().encode("<w:document/>"),
    "word/vbaProject.bin": projectBytes(512)
  };
  const sheetEntries = {
    "xl/workbook.xml": new TextEncoder().encode("<workbook/>"),
    "xl/vbaProject.bin": projectBytes(513)
  };
  const deckEntries = {
    "ppt/presentation.xml": new TextEncoder().encode("<presentation/>"),
    "ppt/vbaProject.bin": projectBytes(514)
  };

  await Importers.find("docs", "docm").run(Importers.context({
    ok: true, name: "macro.docm", ext: "docm", zip: true, entries: wordEntries
  }));
  assert.equal(calls.word.vba.size, 512);
  assert.deepEqual(Array.from(Vba.decode(calls.word.vba.data)),
    Array.from(wordEntries["word/vbaProject.bin"]));

  Importers.find("sheets", "xlsm").run(Importers.context({
    ok: true, name: "macro.xlsm", ext: "xlsm", zip: true, entries: sheetEntries
  }));
  assert.equal(calls.sheet.vba.size, 513);

  Importers.find("slides", "pptm").run(Importers.context({
    ok: true, name: "macro.pptm", ext: "pptm", zip: true, entries: deckEntries
  }));
  assert.equal(calls.deck.vba.size, 514);
});

test("the page loads the helper before the writers and every writer calls it", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const helper = html.indexOf("js/formats/vba.js");
  assert.ok(helper !== -1, "vba.js is loaded");
  ["js/docs.js", "js/sheets.js", "js/slides.js", "js/pptx.js"].forEach(name => {
    assert.ok(helper < html.indexOf(name), name + " loads after the helper");
  });
  const sources = {
    "js/docs.js": ["Vba.attach", ".docm"],
    "js/sheets.js": ["Vba.attach", ".xlsm"],
    "js/slides.js": [".pptm", "vba: vba"],
    "js/pptx.js": ["Vba.attach"]
  };
  Object.keys(sources).forEach(name => {
    const text = fs.readFileSync(path.join(__dirname, "..", name), "utf8");
    sources[name].forEach(needle => assert.ok(text.indexOf(needle) !== -1, name + " mentions " + needle));
  });
});

/* The converter is a real acceptance check: if the macro-enabled content type,
   relationship or part is wrong, LibreOffice refuses or reports an error. */
function soffice(){
  const candidates = [
    process.env.SOFFICE,
    "C:\\Program Files\\LibreOffice\\program\\soffice.exe",
    "/usr/bin/soffice",
    "/usr/local/bin/soffice",
    "/Applications/LibreOffice.app/Contents/MacOS/soffice"
  ].filter(Boolean);
  return candidates.filter(candidate => {
    try { return fs.statSync(candidate).isFile(); } catch(e){ return false; }
  })[0] || "";
}

test("LibreOffice opens the macro-enabled containers", {
  skip: !soffice() || process.env.QUARTET_SKIP_LO === "1"
}, () => {
  const bin = soffice();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "quartet-vba-"));
  const profile = pathToFileURL(path.join(dir, "lo-profile")).href;
  const bytes = projectBytes(4096);
  const files = { docm: fixtureFiles("sample.docx"), xlsm: fixtureFiles("sample.xlsx"), pptm: fixtureFiles("sample.pptx") };
  const made = [];
  try {
    [["docm", "word"], ["xlsm", "sheet"], ["pptm", "deck"]].forEach(([ext, kind]) => {
      const result = Vba.attach(files[ext], kind, { data: Vba.encode(bytes), name: "vbaProject.bin" });
      assert.equal(result.attached, true);
      const file = path.join(dir, "macro-" + ext + "." + ext);
      fs.writeFileSync(file, Buffer.from(Zip.build(result.files)));
      made.push(file);
    });
    execFileSync(bin, [
      "--headless", "--norestore", "--convert-to", "pdf", "--outdir", dir,
      "-env:UserInstallation=" + profile
    ].concat(made), { stdio: "pipe", timeout: 180000 });
    made.forEach(file => {
      const pdf = path.join(dir, "macro-" + extOf(file) + ".pdf");
      assert.equal(fs.existsSync(pdf), true, "LibreOffice wrote " + extOf(file));
      assert.ok(fs.statSync(pdf).size > 400, "the PDF has content for " + extOf(file));
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function extOf(file){ return String(file).split(".").pop(); }
