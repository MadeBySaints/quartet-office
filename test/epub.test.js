"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const Zip = require("../js/zip.js");
const Epub = require("../js/formats/epub.js");

const CONTAINER = '<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container">' +
  '<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>';
const OPF = '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf">' +
  '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Test Book</dc:title></metadata>' +
  '<manifest><item id="a" href="text/a.xhtml" media-type="application/xhtml+xml"/>' +
  '<item id="b" href="text/b.xhtml" media-type="application/xhtml+xml"/>' +
  '<item id="i" href="images/p.png" media-type="image/png"/></manifest>' +
  '<spine><itemref idref="a"/><itemref idref="b"/></spine></package>';
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

/* Zip.build stores entries uncompressed. */
function unzip(bytes){
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for(let at = bytes.length - 22; at >= 0; at--){
    if(view.getUint32(at, true) === 0x06054b50){ eocd = at; break; }
  }
  assert.notEqual(eocd, -1, "a readable ZIP");
  const count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  const out = {};
  for(let index = 0; index < count; index++){
    assert.equal(view.getUint32(at, true), 0x02014b50);
    const nameLength = view.getUint16(at + 28, true);
    const extra = view.getUint16(at + 30, true);
    const comment = view.getUint16(at + 32, true);
    const size = view.getUint32(at + 24, true);
    const local = view.getUint32(at + 42, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const localName = view.getUint16(local + 26, true);
    const localExtra = view.getUint16(local + 28, true);
    const start = local + 30 + localName + localExtra;
    out[name] = bytes.subarray(start, start + size);
    at += 46 + nameLength + extra + comment;
  }
  return out;
}

function book(extra){
  const files = [
    { name: "mimetype", data: "application/epub+zip" },
    { name: "META-INF/container.xml", data: CONTAINER },
    { name: "OEBPS/content.opf", data: OPF },
    { name: "OEBPS/text/a.xhtml", data: '<html><head><title>First</title></head><body><h1>First</h1><p>Alpha <b>bold</b>.</p><script>bad()</script></body></html>' },
    { name: "OEBPS/text/b.xhtml", data: '<html><head><title>Second</title></head><body><h1>Second</h1><p><img src="../images/p.png" alt="P"/> Omega.</p></body></html>' },
    { name: "OEBPS/images/p.png", data: Uint8Array.from(atob(PNG), ch => ch.charCodeAt(0)) }
  ].concat(extra || []);
  return unzip(Zip.build(files));
}

test("reads the spine in order with titles and text", () => {
  const parsed = Epub.read(book());
  assert.equal(parsed.title, "Test Book");
  assert.equal(parsed.chapters.length, 2);
  assert.equal(parsed.chapters[0].title, "First");
  assert.match(parsed.chapters[0].html, /Alpha <b>bold<\/b>/);
  assert.doesNotMatch(parsed.chapters[0].html, /<script/i);
  assert.doesNotMatch(parsed.chapters[0].html, /<h1>/, "a repeated title heading is dropped");
  assert.equal(parsed.chapters[1].title, "Second");
  assert.match(parsed.chapters[1].html, /data:image\/png;base64,/);
  assert.equal(parsed.images, 1);
});

test("refuses a book with DRM on its text", () => {
  const drm = [{ name: "META-INF/encryption.xml", data:
    '<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container">' +
    '<EncryptedData><CipherData><CipherReference URI="OEBPS/text/a.xhtml"/></CipherData></EncryptedData></encryption>' }];
  assert.throws(() => Epub.read(book(drm)), /DRM/);
});

test("allows a book whose only encryption is a font", () => {
  const fonts = [{ name: "META-INF/encryption.xml", data:
    '<encryption><EncryptedData><CipherData><CipherReference URI="OEBPS/fonts/book.otf"/></CipherData></EncryptedData></encryption>' }];
  assert.equal(Epub.read(book(fonts)).chapters.length, 2);
});

test("refuses a ZIP that is not an EPUB", () => {
  assert.throws(() => Epub.read({ "readme.txt": new TextEncoder().encode("no") }), /not an EPUB/);
});

test("the committed EPUB fixture keeps two chapters and its picture", () => {
  const bytes = new Uint8Array(fs.readFileSync(path.join(__dirname, "fixtures", "sample.epub")));
  const parsed = Epub.read(unzip(bytes));
  assert.equal(parsed.title, "Sample Book");
  assert.equal(parsed.chapters.length, 2);
  assert.equal(parsed.chapters[0].title, "Opening");
  assert.match(parsed.chapters[0].html, /The <b>first<\/b> chapter/);
  assert.equal(parsed.chapters[1].title, "Closing");
  assert.match(parsed.chapters[1].html, /data:image\/png;base64,/);
});
