"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const Odf = require("../js/formats/odf.js");

const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" ' +
  'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" ' +
  'xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" ' +
  'xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" ' +
  'xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" ' +
  'xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" ' +
  'xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" ' +
  'xmlns:xlink="http://www.w3.org/1999/xlink" ' +
  'xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0"';

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const ODT = '<?xml version="1.0" encoding="UTF-8"?><office:document-content ' + NS + ">" +
  '<office:automatic-styles>' +
  '<style:style style:name="P1" style:family="paragraph"><style:paragraph-properties fo:text-align="center"/></style:style>' +
  '<style:style style:name="T1" style:family="text"><style:text-properties fo:font-weight="bold"/></style:style>' +
  '<style:style style:name="T2" style:family="text"><style:text-properties fo:font-style="italic" style:text-underline-style="solid"/></style:style>' +
  '<text:list-style style:name="L1"><text:list-level-style-number text:level="1"/></text:list-style>' +
  "</office:automatic-styles><office:body><office:text>" +
  '<text:h text:outline-level="1">Report</text:h>' +
  '<text:p text:style-name="P1">Plain <text:span text:style-name="T1">bold</text:span> and ' +
  '<text:span text:style-name="T2">italics</text:span> <text:a xlink:href="https://example.com">link</text:a></text:p>' +
  '<text:list text:style-name="L1"><text:list-item><text:p>One</text:p></text:list-item>' +
  '<text:list-item><text:p>Two</text:p></text:list-item></text:list>' +
  "<table:table><table:table-header-rows><table:table-row>" +
  "<table:table-cell><text:p>Item</text:p></table:table-cell>" +
  "<table:table-cell><text:p>Total</text:p></table:table-cell></table:table-row></table:table-header-rows>" +
  "<table:table-row><table:table-cell><text:p>Alpha</text:p></table:table-cell>" +
  "<table:table-cell><text:p>7</text:p></table:table-cell></table:table-row></table:table>" +
  '<text:p><draw:frame svg:width="2cm" svg:height="1cm"><draw:image xlink:href="Pictures/p.png"/></draw:frame></text:p>' +
  "</office:text></office:body></office:document-content>";

const ODS = '<?xml version="1.0" encoding="UTF-8"?><office:document-content ' + NS + ">" +
  '<office:automatic-styles>' +
  '<style:style style:name="co1" style:family="table-column"><style:table-column-properties style:column-width="3cm"/></style:style>' +
  '<style:style style:name="ce1" style:family="table-cell"><style:table-cell-properties fo:background-color="#fff2cc"/>' +
  '<style:text-properties fo:font-weight="bold"/></style:style>' +
  "</office:automatic-styles><office:body><office:spreadsheet>" +
  '<table:table table:name="Budget">' +
  '<table:table-column table:style-name="co1" table:number-columns-repeated="2"/>' +
  "<table:table-row>" +
  '<table:table-cell office:value-type="string"><text:p>Item</text:p></table:table-cell>' +
  '<table:table-cell office:value-type="string"><text:p>Total</text:p></table:table-cell>' +
  "</table:table-row><table:table-row>" +
  '<table:table-cell office:value-type="string"><text:p>Alpha</text:p></table:table-cell>' +
  '<table:table-cell table:style-name="ce1" office:value-type="float" office:value="7"><text:p>7</text:p></table:table-cell>' +
  '<table:table-cell office:value-type="percentage" office:percentage="0.25"><text:p>25%</text:p></table:table-cell>' +
  '<table:table-cell office:value-type="date" office:date-value="2026-12-11"><text:p>12/11/26</text:p></table:table-cell>' +
  '<table:table-cell table:number-columns-repeated="2" office:value-type="string"><text:p>Same</text:p></table:table-cell>' +
  "</table:table-row><table:table-row>" +
  '<table:table-cell office:value-type="string"><text:p>Beta</text:p></table:table-cell>' +
  '<table:table-cell office:value-type="float" office:value="8"/>' +
  "</table:table-row><table:table-row>" +
  '<table:table-cell table:formula="of:=SUM([.B2:.B3])" office:value-type="float" office:value="15"/>' +
  "</table:table-row><table:table-row>" +
  '<table:table-cell table:number-columns-spanned="2" office:value-type="string"><text:p>First half</text:p></table:table-cell>' +
  "<table:covered-table-cell/>" +
  "</table:table-row>" +
  '<table:table-row table:number-rows-repeated="1048570"/>' +
  "</table:table>" +
  '<table:table table:name="Notes"><table:table-row>' +
  '<table:table-cell office:value-type="string"><text:p>Hello</text:p></table:table-cell>' +
  "</table:table-row></table:table>" +
  "</office:spreadsheet></office:body></office:document-content>";

const ODP_STYLES = '<?xml version="1.0" encoding="UTF-8"?><office:document-styles ' + NS + ">" +
  '<office:automatic-styles><style:page-layout style:name="pm1"><style:page-layout-properties ' +
  'fo:page-width="25.4cm" fo:page-height="14.2875cm"/></style:page-layout></office:automatic-styles>' +
  "</office:document-styles>";

const ODP = '<?xml version="1.0" encoding="UTF-8"?><office:document-content ' + NS + ">" +
  '<office:body><office:presentation>' +
  '<draw:page draw:name="Title page">' +
  '<draw:frame presentation:class="title" svg:x="2cm" svg:y="1cm" svg:width="20cm" svg:height="4cm">' +
  '<draw:text-box><text:p><text:span text:style-name="T1">Quarterly Report</text:span></text:p></draw:text-box>' +
  "</draw:frame></draw:page>" +
  '<draw:page draw:name="Content page">' +
  '<draw:frame presentation:class="title" svg:x="2cm" svg:y="1cm" svg:width="20cm" svg:height="3cm">' +
  '<draw:text-box><text:p>Revenue</text:p></draw:text-box></draw:frame>' +
  '<draw:frame presentation:class="outline" svg:x="2cm" svg:y="5cm" svg:width="20cm" svg:height="8cm">' +
  '<draw:text-box><text:p>Revenue grew 12%</text:p><text:p>Costs held flat</text:p></draw:text-box></draw:frame>' +
  '<presentation:notes><draw:frame svg:x="2cm" svg:y="2cm" svg:width="18cm" svg:height="4cm">' +
  '<draw:text-box><text:p>Thank the team</text:p></draw:text-box></draw:frame></presentation:notes>' +
  "</draw:page>" +
  '<draw:page draw:name="Figures">' +
  '<draw:frame presentation:class="title" svg:x="2cm" svg:y="1cm" svg:width="20cm" svg:height="3cm">' +
  '<draw:text-box><text:p>Next steps</text:p></draw:text-box></draw:frame>' +
  '<draw:frame svg:x="12cm" svg:y="8cm" svg:width="6cm" svg:height="6cm">' +
  '<draw:image xlink:href="Pictures/p.png"/></draw:frame>' +
  '<draw:frame svg:x="2cm" svg:y="10cm" svg:width="8cm" svg:height="4cm">' +
  '<draw:object><table:table><table:table-row>' +
  '<table:table-cell><text:p>Item</text:p></table:table-cell>' +
  '<table:table-cell><text:p>Total</text:p></table:table-cell></table:table-row>' +
  "<table:table-row><table:table-cell><text:p>Alpha</text:p></table:table-cell>" +
  "<table:table-cell><text:p>7</text:p></table:table-cell></table:table-row>" +
  "</table:table></draw:object></draw:frame></draw:page>" +
  "</office:presentation></office:body></office:document-content>";

test("an ODT keeps a heading, runs, a numbered list, a table and a picture", () => {
  const out = Odf.readText({ content: ODT, styles: "", media: { "Pictures/p.png": PNG } });
  assert.match(out.html, /<h1>Report<\/h1>/);
  assert.match(out.html, /<p style="text-align:center">Plain <b>bold<\/b> and <i><u>italics<\/u><\/i>/);
  assert.match(out.html, /<a href="https:\/\/example.com">link<\/a>/);
  assert.match(out.html, /<ol><li>One<\/li><li>Two<\/li><\/ol>/);
  assert.match(out.html, /<th><p>Item<\/p><\/th>/);
  assert.match(out.html, /<td><p>Alpha<\/p><\/td>/);
  assert.match(out.html, /<img src="data:image\/png;base64,[^"]+" alt="Picture" width="76" height="38"/);
  assert.equal(out.dropped, 0);
});

test("an ODS keeps values, repeats, merges, widths, styles and formulas", () => {
  const out = Odf.readSheet({ content: ODS, styles: "" });
  assert.equal(out.tabs.length, 2);
  const tab = out.tabs[0];
  assert.equal(tab.name, "Budget");
  assert.equal(tab.cells.A1, "Item");
  assert.equal(tab.cells.B2, "7");
  assert.equal(tab.cells.C2, "0.25");
  assert.equal(tab.cells.D2, "2026-12-11");
  assert.equal(tab.cells.E2, "Same");
  assert.equal(tab.cells.F2, "Same");
  assert.equal(tab.cells.A4, "=SUM(B2:B3)");
  assert.deepEqual(tab.style.B2, { b: 1, bg: "#fff2cc" });
  assert.deepEqual(tab.style.C2, { f: "pct" });
  assert.deepEqual(tab.style.D2, { f: "date" });
  assert.deepEqual(tab.merges, [{ r1: 4, c1: 0, r2: 4, c2: 1 }]);
  assert.equal(tab.widths[0], 113);
  assert.equal(out.rows >= 40, true);
  assert.equal(out.cols >= 12, true);
  assert.equal(out.dropped, 0, "a million empty trailing rows are not counted");
  assert.equal(out.tabs[1].cells.A1, "Hello");
});

test("an ODP keeps page order, title, body, notes, images and tables", () => {
  const out = Odf.readDeck({ content: ODP, styles: ODP_STYLES, media: { "Pictures/p.png": PNG } });
  assert.equal(out.slides.length, 3);
  assert.equal(out.slides[0].title, "Quarterly Report");
  assert.match(out.slides[0].titleHtml, /Quarterly Report/);
  assert.equal(out.slides[0].layout, "title");
  assert.equal(out.slides[1].title, "Revenue");
  assert.match(out.slides[1].bodyHtml, /<p>Revenue grew 12%<\/p>/);
  assert.match(out.slides[1].bodyHtml, /<p>Costs held flat<\/p>/);
  assert.equal(out.slides[1].notes, "Thank the team");
  assert.equal(out.slides[2].title, "Next steps");
  assert.equal(out.slides[2].images.length, 1);
  assert.match(out.slides[2].images[0].src, /^data:image\/png;base64,/);
  assert.ok(Math.abs(out.slides[2].images[0].x - 47.2) < 0.3);
  assert.ok(Math.abs(out.slides[2].images[0].w - 23.6) < 0.3);
  assert.equal(out.slides[2].tables.length, 1);
  assert.deepEqual(out.slides[2].tables[0].cells[0], ["Item", "Total"]);
});

test("ODF formulas become Quartet formulas", () => {
  assert.equal(Odf.translateFormula("of:=SUM([.B2:.B3])"), "SUM(B2:B3)");
  assert.equal(Odf.translateFormula("of:=[Sheet 1.A1]+[.$Total]"), "'Sheet 1'!A1+Total");
  assert.equal(Odf.translateFormula('of:=IF([.A1]>0;"yes";"no")'), 'IF(A1>0,"yes","no")');
  assert.equal(Odf.translateFormula("oooc:=AVERAGE([.A1:.A9])"), "AVERAGE(A1:A9)");
  assert.equal(Odf.translateFormula("of:=[$Sheet1.$A$1]*2"), "Sheet1!$A$1*2");
  assert.equal(Odf.translateFormula(""), "");
});

test("a package without content is refused", () => {
  assert.throws(() => Odf.readText({}), /not a readable OpenDocument text/);
  assert.throws(() => Odf.readSheet({}, {}), /not a readable OpenDocument workbook/);
  assert.throws(() => Odf.readDeck({ content: "" }), /not a readable OpenDocument presentation/);
});

test("registration covers the six OpenDocument extensions", () => {
  const defs = [];
  Odf.register({ register(def){ defs.push(def); } });
  assert.deepEqual(defs.map(def => def.app), ["docs", "sheets", "slides"]);
  assert.deepEqual(defs[0].exts, ["odt", "ott"]);
  assert.deepEqual(defs[1].exts, ["ods", "ots"]);
  assert.deepEqual(defs[2].exts, ["odp", "otp"]);
});

/* The fixture files are built by test/fixtures/build-odf.js and committed. */
function unzip(bytes){
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for(let at = bytes.length - 22; at >= 0; at--){
    if(view.getUint32(at, true) === 0x06054b50){ eocd = at; break; }
  }
  assert.notEqual(eocd, -1, "a readable ZIP end record");
  const count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  const files = {};
  for(let index = 0; index < count; index++){
    const method = view.getUint16(at + 10, true);
    const compressed = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const extra = view.getUint16(at + 30, true);
    const comment = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const localName = view.getUint16(local + 26, true);
    const localExtra = view.getUint16(local + 28, true);
    const start = local + 30 + localName + localExtra;
    const raw = bytes.subarray(start, start + compressed);
    files[name] = decoder.decode(method === 8 ? zlib.inflateRawSync(raw) : raw);
    at += 46 + nameLength + extra + comment;
  }
  return files;
}

function fixture(name){
  return unzip(new Uint8Array(fs.readFileSync(path.join(__dirname, "fixtures", name))));
}

test("the committed ODT fixture opens with its layout", () => {
  const files = fixture("sample.odt");
  const out = Odf.readText({ content: files["content.xml"], styles: files["styles.xml"] || "", media: { "Pictures/p.png": PNG } });
  assert.match(out.html, /<h1>Quarterly Report<\/h1>/);
  assert.match(out.html, /<b>grew 12%<\/b>/);
  assert.match(out.html, /<table>/);
});

test("the committed ODS fixture opens with its values", () => {
  const files = fixture("sample.ods");
  const out = Odf.readSheet({ content: files["content.xml"], styles: files["styles.xml"] || "" });
  assert.equal(out.tabs[0].name, "Budget");
  assert.equal(out.tabs[0].cells.A2, "Alpha");
  assert.equal(out.tabs[0].cells.A4, "=SUM(B2:B3)");
});

test("the committed ODP fixture opens with its slide order", () => {
  const files = fixture("sample.odp");
  const out = Odf.readDeck({ content: files["content.xml"], styles: files["styles.xml"] || "",
    media: { "Pictures/p.png": PNG } });
  assert.equal(out.slides[0].title, "Quarterly Report");
  assert.equal(out.slides[1].title, "Next steps");
  assert.equal(out.slides.length, 2);
});

/* LibreOffice wrote real.odt/.ods/.odp from a small HTML page, a CSV and the
   PPTX fixture. They catch the shape differences hand-built XML misses. */
test("a LibreOffice-written .odt keeps its paragraphs, bold run, list and table", () => {
  const files = fixture("real.odt");
  const out = Odf.readText({ content: files["content.xml"], styles: files["styles.xml"] || "", media: {} });
  assert.match(out.html, /Quarterly Report/);
  assert.match(out.html, /<b>grew 12%<\/b>/);
  assert.match(out.html, /<ul><li>Alpha<\/li><li>Beta<\/li><\/ul>/);
  assert.match(out.html, /<table>/);
  assert.match(out.html, /Item/);
});

test("a LibreOffice-written .ods does not invent 60 columns", () => {
  const files = fixture("real.ods");
  const out = Odf.readSheet({ content: files["content.xml"], styles: files["styles.xml"] || "" });
  assert.equal(out.tabs[0].name, "sheet");
  assert.equal(out.tabs[0].cells.A1, "item");
  assert.equal(out.tabs[0].cells.B2, "7");
  assert.equal(out.tabs[0].cells.A3, "Beta");
  assert.ok(out.cols <= 12, "a two-column sheet stays narrow");
});

test("a LibreOffice-written .odp keeps title, body, picture and table", () => {
  const files = fixture("real.odp");
  const out = Odf.readDeck({ content: files["content.xml"], styles: files["styles.xml"] || "", media: {} });
  assert.equal(out.slides.length, 2);
  assert.equal(out.slides[0].title, "Quarterly Report");
  assert.equal(out.slides[0].body, "Revenue grew 12%");
  assert.equal(out.slides[1].title, "Next steps");
  assert.equal(out.slides[1].body, "Ship the Linux build");
  assert.equal(out.slides[1].tables.length, 1);
  assert.deepEqual(out.slides[1].tables[0].cells[0], ["Item", "Total"]);
});
