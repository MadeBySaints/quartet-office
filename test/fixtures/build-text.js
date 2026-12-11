"use strict";

/* Real RTF and EPUB samples for the text-document tests. Run again after a
   reader change:

     node test/fixtures/build-text.js
*/

const fs = require("node:fs");
const path = require("node:path");
const Zip = require("../../js/zip.js");

const OUT = __dirname;
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const bytes = text => new TextEncoder().encode(text);

function rtf(){
  const text = "{\\rtf1\\ansi\\ansicpg1252\\deff0{\\fonttbl{\\f0 Calibri;}}" +
    "{\\colortbl;\\red0\\green0\\blue0;}" +
    "\\pard\\b Quarterly Report\\b0\\par" +
    "\\pard Revenue \\'93grew\\'94 12% and \\i more\\i0.\\par" +
    "\\pard{\\listtext\\'b7\\tab}Alpha\\par" +
    "{\\listtext\\'b7\\tab}Beta\\par" +
    "\\trowd\\trhdr\\cellx2000\\cellx4000\\pard Item\\cell Total\\cell\\row" +
    "\\trowd\\cellx2000\\cellx4000\\pard Alpha\\cell 7\\cell\\row\\pard";
  fs.writeFileSync(path.join(OUT, "sample.rtf"), text);
}

function epub(){
  const container = '<?xml version="1.0" encoding="UTF-8"?>' +
    '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">' +
    '<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>';
  const opf = '<?xml version="1.0" encoding="UTF-8"?>' +
    '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">' +
    '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">' +
    '<dc:title>Sample Book</dc:title><dc:identifier id="bookid">urn:uuid:sample</dc:identifier>' +
    '<dc:language>en</dc:language></metadata>' +
    '<manifest>' +
    '<item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>' +
    '<item id="ch2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>' +
    '<item id="cover" href="images/cover.png" media-type="image/png"/>' +
    '</manifest><spine><itemref idref="ch1"/><itemref idref="ch2"/></spine></package>';
  const chapter1 = '<!doctype html><html xmlns="http://www.w3.org/1999/xhtml"><head>' +
    '<title>Opening</title><style>p{color:red}</style></head><body>' +
    '<h1>Opening</h1><p>The <b>first</b> chapter.</p></body></html>';
  const chapter2 = '<!doctype html><html xmlns="http://www.w3.org/1999/xhtml"><head>' +
    '<title>Closing</title></head><body><h1>Closing</h1>' +
    '<p><img src="../images/cover.png" alt="Cover"/> The end.</p></body></html>';
  const files = [
    { name: "mimetype", data: "application/epub+zip" },
    { name: "META-INF/container.xml", data: container },
    { name: "OEBPS/content.opf", data: opf },
    { name: "OEBPS/text/ch1.xhtml", data: chapter1 },
    { name: "OEBPS/text/ch2.xhtml", data: chapter2 },
    { name: "OEBPS/images/cover.png", data: Uint8Array.from(atob(PNG), ch => ch.charCodeAt(0)) }
  ];
  fs.writeFileSync(path.join(OUT, "sample.epub"), Zip.build(files));
}

rtf();
epub();
["sample.rtf", "sample.epub"].forEach(name => {
  console.log(name, fs.statSync(path.join(OUT, name)).size + " bytes");
});
