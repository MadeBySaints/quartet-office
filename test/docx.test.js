"use strict";

const test = require("node:test");
const assert = require("node:assert");
const Docx = require("../js/docx.js");

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const DOCUMENT = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ' +
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><w:body>' +
  '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Report</w:t></w:r></w:p>' +
  '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Bold</w:t></w:r><w:r><w:t xml:space="preserve"> plain</w:t></w:r></w:p>' +
  '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>One</w:t></w:r></w:p>' +
  '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Two</w:t></w:r></w:p>' +
  '<w:tbl><w:tr><w:trPr><w:tblHeader/></w:trPr><w:tc><w:p><w:r><w:t>Name</w:t></w:r></w:p></w:tc>' +
  '<w:tc><w:p><w:r><w:t>Value</w:t></w:r></w:p></w:tc></w:tr>' +
  '<w:tr><w:tc><w:p><w:r><w:t>Alpha</w:t></w:r></w:p></w:tc>' +
  '<w:tc><w:p><w:r><w:t>7</w:t></w:r></w:p></w:tc></w:tr></w:tbl>' +
  '<w:p><w:hyperlink r:id="rIdLink"><w:r><w:t>Website</w:t></w:r></w:hyperlink></w:p>' +
  '<w:p><w:r><w:drawing><wp:inline><wp:extent cx="914400" cy="457200"/>' +
  '<wp:docPr id="1" name="Picture" descr="A photo"/><a:graphic><a:graphicData>' +
  '<a:blip r:embed="rIdImg1"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>' +
  '<w:p><w:r><w:object/></w:r></w:p>' +
  '</w:body></w:document>';

const RELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  '<Relationship Id="rIdImg1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>' +
  '<Relationship Id="rIdLink" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com/report" TargetMode="External"/>' +
  '</Relationships>';

const NUMBERING = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
  '<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum>' +
  '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>';

const STYLES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
  '<w:style w:type="paragraph" w:styleId="ListBullet"><w:pPr><w:numPr>' +
  '<w:numId w:val="1"/></w:numPr></w:pPr></w:style></w:styles>';

function parts(overrides){
  return Object.assign({
    "word/document.xml": DOCUMENT,
    "word/_rels/document.xml.rels": RELS,
    "word/numbering.xml": NUMBERING
  }, overrides || {});
}

test("maps headings, runs and lists into editor HTML", () => {
  const out = Docx.read(parts(), {});
  assert.match(out.html, /<h1>Report<\/h1>/);
  assert.match(out.html, /<b>Bold<\/b> plain/);
  assert.match(out.html, /<ol><li>One<\/li><li>Two<\/li><\/ol>/);
});

test("reads a list whose numbering comes from a paragraph style", () => {
  const doc = '<w:document><w:body><w:p><w:pPr><w:pStyle w:val="ListBullet"/></w:pPr>' +
    '<w:r><w:t>Styled item</w:t></w:r></w:p><w:p><w:pPr><w:pStyle w:val="ListBullet"/></w:pPr>' +
    '<w:r><w:t>Second item</w:t></w:r></w:p></w:body></w:document>';
  const out = Docx.read(parts({ "word/document.xml": doc, "word/styles.xml": STYLES }), {});
  assert.match(out.html, /<ol><li>Styled item<\/li><li>Second item<\/li><\/ol>/);
});

test("keeps a header row and cell text in a table", () => {
  const out = Docx.read(parts(), {});
  assert.match(out.html, /<table/);
  assert.match(out.html, /<th[^>]*>.*Name/);
  assert.match(out.html, /<td[^>]*>.*Alpha/);
  assert.match(out.html, /<td[^>]*>.*>7</);
});

test("resolves a picture through its relationship and keeps its size", () => {
  const out = Docx.read(parts(), { "word/media/image1.png": PNG });
  assert.match(out.html, /<img src="data:image\/png;base64,/);
  assert.match(out.html, /width="96" height="48"/);
  assert.match(out.html, /alt="A photo"/);
});

test("keeps safe links and drops a javascript target", () => {
  const safe = Docx.read(parts(), {});
  assert.match(safe.html, /<a href="https:\/\/example.com\/report">Website<\/a>/);

  const bad = Docx.read(parts({
    "word/_rels/document.xml.rels": RELS.replace("https://example.com/report", "javascript:alert(1)")
  }), {});
  assert.doesNotMatch(bad.html, /javascript:/);
  assert.match(bad.html, /Website/);
});

test("counts unsupported objects instead of corrupting the body", () => {
  const out = Docx.read(parts(), { "word/media/image1.png": PNG });
  assert.equal(out.skipped, 1);
  assert.deepEqual(out.notes, ["embedded object"]);
});

test("falls back to a paragraph when the document has no body wrapper", () => {
  const out = Docx.read({ "word/document.xml": "<w:document><w:p><w:r><w:t>Hi</w:t></w:r></w:p></w:document>" }, {});
  assert.equal(out.html, "<p>Hi</p>");
});
