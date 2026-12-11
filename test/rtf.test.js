"use strict";

const test = require("node:test");
const assert = require("node:assert");
const Rtf = require("../js/formats/rtf.js");

test("keeps bold, italic and paragraph breaks", () => {
  const html = Rtf.toHtml("{\\rtf1\\ansi{\\fonttbl{\\f0 Arial;}}\\b Bold\\b0  and \\i italic\\i0.\\par Next\\par}");
  assert.match(html, /<p><b>Bold<\/b> and <i>italic<\/i>\.<\/p>/);
  assert.match(html, /<p>Next<\/p>/);
});

test("decodes Windows-1252 quotes", () => {
  const html = Rtf.toHtml("{\\rtf1 \\'93quoted\\'94\\par}");
  assert.match(html, /\u201Cquoted\u201D/);
});

test("turns list text into bullets and numbered items", () => {
  const bullets = Rtf.toHtml("{\\rtf1{\\listtext\\'b7\\tab}One\\par{\\listtext\\'b7\\tab}Two\\par}");
  assert.match(bullets, /<ul><li>One<\/li><li>Two<\/li><\/ul>/);
  const ordered = Rtf.toHtml("{\\rtf1{\\listtext 1.\\tab}First\\par{\\listtext 2.\\tab}Second\\par}");
  assert.match(ordered, /<ol><li>First<\/li><li>Second<\/li><\/ol>/);
});

test("reads a simple table and the paragraph after it", () => {
  const html = Rtf.toHtml("{\\rtf1\\trowd\\cellx1000\\cellx2000 A\\cell B\\cell\\row\\pard After\\par}");
  assert.match(html, /<table><tr><td>A<\/td><td>B<\/td><\/tr><\/table>/);
  assert.match(html, /<p>After<\/p>/);
});

test("marks a header row when the document says so", () => {
  const html = Rtf.toHtml("{\\rtf1\\trowd\\trhdr\\cellx1000\\cellx2000 Item\\cell Total\\cell\\row" +
    "\\trowd\\cellx1000\\cellx2000 Alpha\\cell 7\\cell\\row\\par}");
  assert.match(html, /<table><tr><th>Item<\/th><th>Total<\/th><\/tr><tr><td>Alpha<\/td><td>7<\/td><\/tr><\/table>/);
});

test("skips font tables, styles and pictures", () => {
  const html = Rtf.toHtml("{\\rtf1{\\fonttbl{\\f0 Arial;}}{\\stylesheet{\\s0 Normal;}}" +
    "{\\pict\\pngblip 89504e47}Hello\\par}");
  assert.equal(html, "<p>Hello</p>");
});

test("keeps a unicode escape and drops its fallback character", () => {
  const html = Rtf.toHtml("{\\rtf1 \\u8364?100\\par}");
  assert.match(html, /\u20AC100/);
});

test("refuses a file without an RTF header", () => {
  assert.throws(() => Rtf.toHtml("<html>no</html>"), /not an RTF document/);
});

test("a skipped destination group does not unbalance the format state", () => {
  /* The font table is skipped, but the bold state around it must survive. */
  const html = Rtf.toHtml("{\\rtf1\\b Bold {\\fonttbl{\\f0 Arial;}} still bold\\b0  plain\\par}");
  assert.match(html, /<b>Bold <\/b>/);
  assert.match(html, /still bold/);
  assert.match(html, /plain/);
  assert.doesNotMatch(html, /fonttbl|Arial/);
});
