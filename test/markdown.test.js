"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const Markdown = require("../js/formats/markdown.js");

test("reads headings, emphasis, links and paragraphs", () => {
  const html = Markdown.toHtml("# Report\n\nRevenue **grew 12%** and *more*.\n\n[Read more](https://example.com).");
  assert.match(html, /<h1>Report<\/h1>/);
  assert.match(html, /<p>Revenue <b>grew 12%<\/b> and <i>more<\/i>\.<\/p>/);
  assert.match(html, /<a href="https:\/\/example\.com">Read more<\/a>/);
});

test("keeps a dangerous link as plain text", () => {
  const html = Markdown.toHtml("[click](javascript:alert(1))");
  assert.doesNotMatch(html, /href="javascript:/i);
  assert.match(html, /click/);
});

test("reads unordered, ordered and nested lists", () => {
  const html = Markdown.toHtml("- One\n- Two\n  - Nested\n\n1. First\n2. Second");
  assert.match(html, /<ul><li>One<\/li><li>Two<ul><li>Nested<\/li><\/ul><\/li><\/ul>/);
  assert.match(html, /<ol><li>First<\/li><li>Second<\/li><\/ol>/);
});

test("reads a GFM table", () => {
  const html = Markdown.toHtml("| Item | Total |\n| --- | ---: |\n| Alpha | 7 |\n| Beta | 8 |");
  assert.match(html, /<table><thead><tr><th>Item<\/th><th>Total<\/th><\/tr><\/thead>/);
  assert.match(html, /<tbody><tr><td>Alpha<\/td><td>7<\/td><\/tr>/);
  assert.match(html, /<td>Beta<\/td><td>8<\/td>/);
});

test("keeps code blocks escaped and inline code literal", () => {
  const html = Markdown.toHtml("```\n<b>not markup</b>\n```\n\nUse `x < y`.");
  assert.match(html, /<pre><code>&lt;b&gt;not markup&lt;\/b&gt;<\/code><\/pre>/);
  assert.match(html, /<code>x &lt; y<\/code>/);
});

test("reads a quote and a horizontal rule", () => {
  const html = Markdown.toHtml("> One\n> Two\n\n---\n");
  assert.match(html, /<blockquote><p>One Two<\/p><\/blockquote>/);
  assert.match(html, /<hr>/);
});

test("exports headings, emphasis, links and lists", () => {
  const md = Markdown.fromHtml("<h1>Report</h1><p>Revenue <b>grew 12%</b> and <i>more</i>. " +
    '<a href="https://example.com">Read</a>.</p><ul><li>One</li><li>Two</li></ul>');
  assert.match(md, /^# Report/);
  assert.match(md, /\*\*grew 12%\*\*/);
  assert.match(md, /\*more\*/);
  assert.match(md, /\[Read\]\(https:\/\/example\.com\)/);
  assert.match(md, /- One/);
  assert.match(md, /- Two/);
});

test("exports a table as GFM", () => {
  const md = Markdown.fromHtml("<table><thead><tr><th>Item</th><th>Total</th></tr></thead>" +
    "<tbody><tr><td>Alpha</td><td>7</td></tr></tbody></table>");
  assert.match(md, /\| Item \| Total \|/);
  assert.match(md, /\| --- \| --- \|/);
  assert.match(md, /\| Alpha \| 7 \|/);
});

test("a data image survives both directions", () => {
  const png = "data:image/png;base64,iVBORw0KGgo=";
  const md = Markdown.fromHtml('<p><img src="' + png + '" alt="Chart"></p>');
  assert.match(md, /!\[Chart\]\(data:image\/png;base64,/);
  const html = Markdown.toHtml(md);
  assert.match(html, /<img src="data:image\/png;base64,/);
});

test("the committed Markdown fixture keeps its outline", () => {
  const text = fs.readFileSync(path.join(__dirname, "fixtures", "sample.md"), "utf8");
  const html = Markdown.toHtml(text);
  assert.match(html, /<h1>Quarterly Report<\/h1>/);
  assert.match(html, /<b>grew 12%<\/b>/);
  assert.match(html, /<a href="https:\/\/example\.com\/report">Read more<\/a>/);
  assert.match(html, /<ul><li>Alpha<\/li><li>Beta<\/li><\/ul>/);
});
