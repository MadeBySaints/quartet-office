"use strict";

/* Builds the rich legacy fixtures used by test/doc.test.js and
   test/ppt.test.js. LibreOffice does the real .doc/.ppt encoding:

     node test/fixtures/build-legacy-fidelity.js

   The output is committed, so the test suite never needs LibreOffice. */

const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const { spawnSync } = require("node:child_process");
const Zip = require("../../js/zip.js");

const OUT = __dirname;
const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" ' +
  'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" ' +
  'xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" ' +
  'xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" ' +
  'xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" ' +
  'xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" ' +
  'xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" ' +
  'xmlns:xlink="http://www.w3.org/1999/xlink" ' +
  'xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0"';

function crc32(bytes){
  let table = crc32.table;
  if(!table){
    table = crc32.table = new Uint32Array(256);
    for(let n = 0; n < 256; n++){
      let c = n;
      for(let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
  }
  let crc = 0xFFFFFFFF;
  for(let i = 0; i < bytes.length; i++) crc = table[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function png(width, height){
  function chunk(type, data){
    const name = Buffer.from(type, "ascii");
    const size = Buffer.alloc(4);
    size.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([name, data])), 0);
    return Buffer.concat([size, name, data, crc]);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; header[9] = 2;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for(let y = 0; y < height; y++){
    raw[y * (width * 3 + 1)] = 0;
    for(let x = 0; x < width; x++){
      const at = y * (width * 3 + 1) + 1 + x * 3;
      raw[at] = 240 - Math.round(y * 120 / height);
      raw[at + 1] = 90 + Math.round(x * 120 / width);
      raw[at + 2] = 60 + Math.round((x + y) * 80 / (width + height));
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0))
  ]);
}

const IMAGE = png(64, 40);

const ODT_STYLES = '<?xml version="1.0" encoding="UTF-8"?><office:document-styles ' + NS + ">" +
  '<office:styles><style:style style:name="Standard" style:family="paragraph"/></office:styles>' +
  '<office:automatic-styles><style:page-layout style:name="pm1"><style:page-layout-properties ' +
  'fo:page-width="21cm" fo:page-height="29.7cm"/></style:page-layout></office:automatic-styles>' +
  "</office:document-styles>";

const ODT = '<?xml version="1.0" encoding="UTF-8"?><office:document-content ' + NS + ">" +
  "<office:automatic-styles>" +
  '<style:style style:name="TBold" style:family="text"><style:text-properties fo:font-weight="bold"/></style:style>' +
  '<style:style style:name="TItalic" style:family="text"><style:text-properties fo:font-style="italic"/></style:style>' +
  '<style:style style:name="TRed" style:family="text"><style:text-properties fo:color="#c00000" fo:font-weight="bold"/></style:style>' +
  '<style:style style:name="TBig" style:family="text"><style:text-properties fo:font-size="14pt"/></style:style>' +
  '<style:style style:name="TUnder" style:family="text"><style:text-properties style:text-underline-style="solid"/></style:style>' +
  '<style:style style:name="PCenter" style:family="paragraph"><style:paragraph-properties fo:text-align="center"/></style:style>' +
  '<style:style style:name="T1" style:family="table"><style:table-properties table:align="margins"/></style:style>' +
  "</office:automatic-styles><office:body><office:text>" +
  '<text:h text:outline-level="1">Quarterly Report</text:h>' +
  '<text:p>Revenue <text:span text:style-name="TBold">grew 12%</text:span> and ' +
  '<text:span text:style-name="TItalic">costs</text:span> ' +
  '<text:span text:style-name="TRed">fell</text:span>.</text:p>' +
  '<text:p text:style-name="PCenter">A centered line.</text:p>' +
  '<text:p><text:span text:style-name="TBig">Large text</text:span> and ' +
  '<text:span text:style-name="TUnder">underlined</text:span>.</text:p>' +
  '<table:table table:name="Table1" table:style-name="T1">' +
  '<table:table-column table:number-columns-repeated="2"/>' +
  "<table:table-header-rows><table:table-row>" +
  "<table:table-cell><text:p>Item</text:p></table:table-cell>" +
  "<table:table-cell><text:p>Total</text:p></table:table-cell>" +
  "</table:table-row></table:table-header-rows>" +
  "<table:table-row><table:table-cell><text:p>Alpha</text:p></table:table-cell>" +
  '<table:table-cell office:value-type="float" office:value="7"><text:p>7</text:p></table:table-cell></table:table-row>' +
  "<table:table-row><table:table-cell><text:p>Beta</text:p></table:table-cell>" +
  '<table:table-cell office:value-type="float" office:value="8"><text:p>8</text:p></table:table-cell></table:table-row>' +
  "</table:table>" +
  '<text:p><draw:frame draw:name="Picture 1" svg:width="4cm" svg:height="2.5cm">' +
  '<draw:image xlink:href="Pictures/photo.png" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/>' +
  "</draw:frame></text:p>" +
  "</office:text></office:body></office:document-content>";

const ODP_STYLES = '<?xml version="1.0" encoding="UTF-8"?><office:document-styles ' + NS + ">" +
  '<office:automatic-styles><style:page-layout style:name="pm1"><style:page-layout-properties ' +
  'fo:page-width="25.4cm" fo:page-height="14.2875cm"/></style:page-layout></office:automatic-styles>' +
  "</office:document-styles>";

const ODP = '<?xml version="1.0" encoding="UTF-8"?><office:document-content ' + NS + ">" +
  '<office:automatic-styles>' +
  '<style:style style:name="dp1" style:family="drawing-page"><style:drawing-page-properties presentation:background-visible="true" presentation:background-objects-visible="true"/></style:style>' +
  "</office:automatic-styles><office:body><office:presentation>" +
  '<draw:page draw:name="One" draw:style-name="dp1">' +
  '<draw:frame presentation:class="title" svg:x="2cm" svg:y="1cm" svg:width="21cm" svg:height="3cm">' +
  "<draw:text-box><text:p>Quarterly Report</text:p></draw:text-box></draw:frame>" +
  '<draw:frame presentation:class="outline" svg:x="2cm" svg:y="5cm" svg:width="21cm" svg:height="6cm">' +
  "<draw:text-box><text:p>Revenue grew 12%</text:p><text:p>Costs fell</text:p></draw:text-box></draw:frame>" +
  "</draw:page>" +
  '<draw:page draw:name="Two" draw:style-name="dp1">' +
  '<draw:frame presentation:class="title" svg:x="2cm" svg:y="1cm" svg:width="21cm" svg:height="3cm">' +
  "<draw:text-box><text:p>Next steps</text:p></draw:text-box></draw:frame>" +
  '<draw:frame draw:name="Picture 2" svg:x="12cm" svg:y="6cm" svg:width="8cm" svg:height="5cm">' +
  '<draw:image xlink:href="Pictures/photo.png" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/>' +
  "</draw:frame></draw:page>" +
  "</office:presentation></office:body></office:document-content>";

function manifest(mime){
  return '<?xml version="1.0" encoding="UTF-8"?>' +
    '<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0">' +
    '<manifest:file-entry manifest:full-path="/" manifest:media-type="' + mime + '"/>' +
    '<manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>' +
    '<manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/>' +
    '<manifest:file-entry manifest:full-path="Pictures/photo.png" manifest:media-type="image/png"/>' +
    "</manifest:manifest>";
}

function packageOf(mime, content, styles){
  return Zip.build([
    { name: "mimetype", data: mime },
    { name: "META-INF/manifest.xml", data: manifest(mime) },
    { name: "content.xml", data: content },
    { name: "styles.xml", data: styles },
    { name: "Pictures/photo.png", data: IMAGE }
  ]);
}

function convert(input, filter, output){
  const profile = path.join(process.env.TEMP || "/tmp", "lo-legacy-fidelity");
  const candidates = [
    process.env.SOFFICE,
    "C:/Program Files/LibreOffice/program/soffice.exe",
    "/usr/bin/soffice",
    "soffice"
  ].filter(Boolean);
  for(const office of candidates){
    const result = spawnSync(office, [
      "-env:UserInstallation=file:///" + profile.replace(/\\/g, "/"),
      "--headless", "--norestore", "--convert-to", filter, "--outdir", OUT, input
    ], { encoding: "utf8" });
    if(result.status === 0 && fs.existsSync(output)) return true;
  }
  return false;
}

const odt = path.join(OUT, "fidelity.odt");
const odp = path.join(OUT, "fidelity.odp");
fs.writeFileSync(odt, packageOf("application/vnd.oasis.opendocument.text", ODT, ODT_STYLES));
fs.writeFileSync(odp, packageOf("application/vnd.oasis.opendocument.presentation", ODP, ODP_STYLES));

const doc = path.join(OUT, "fidelity.doc");
const ppt = path.join(OUT, "fidelity.ppt");
const okDoc = convert(odt, "doc:MS Word 97", doc);
const okPpt = convert(odp, "ppt:MS PowerPoint 97", ppt);
console.log("fidelity.odt", fs.statSync(odt).size + " bytes");
console.log("fidelity.odp", fs.statSync(odp).size + " bytes");
console.log("fidelity.doc", okDoc ? fs.statSync(doc).size + " bytes" : "LibreOffice not found");
console.log("fidelity.ppt", okPpt ? fs.statSync(ppt).size + " bytes" : "LibreOffice not found");
if(!okDoc || !okPpt) process.exitCode = 1;
