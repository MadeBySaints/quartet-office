"use strict";

/* Formulas and charts cross the XLSX boundary as XML. These tests exercise
   the two dependency-free halves directly, without a DOM or Electron. */

const test = require("node:test");
const assert = require("node:assert");

global.window = { App: {} };
const Formula = require("../js/formula.js");
require("../js/charts.js");
const Charts = global.window.App.Charts;

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';

test("a shared formula is shifted into each follower cell", () => {
  const xml = "<worksheet " + NS + "><sheetData><row r=\"2\">" +
    "<c r=\"B2\"><f t=\"shared\" si=\"0\" ref=\"B2:B4\">SUM(A2:A4)</f><v>15</v></c>" +
    "<c r=\"B3\"><f t=\"shared\" si=\"0\"/><v>15</v></c>" +
    "<c r=\"B4\"><f t=\"shared\" si=\"0\"/><v>15</v></c>" +
    "</row></sheetData></worksheet>";
  const formulas = Formula.readFormulas(xml);
  assert.equal(formulas.B2, "SUM(A2:A4)");
  assert.equal(formulas.B3, "SUM(A3:A5)");
  assert.equal(formulas.B4, "SUM(A4:A6)");
});

test("a plain formula keeps its text and drops the _xlfn prefix", () => {
  const xml = "<worksheet " + NS + "><sheetData><row r=\"1\">" +
    "<c r=\"A1\"><f>_xlfn.CONCAT(\"Q\",B1)</f><v>Q4</v></c>" +
    "</row></sheetData></worksheet>";
  assert.equal(Formula.readFormulas(xml).A1, 'CONCAT("Q",B1)');
});

test("a $ pin is not shifted and a function name is not a cell", () => {
  assert.equal(Formula.shiftFormula("$A$1+A1+LOG10(B2)", 2, 1),
    "$A$1+B3+LOG10(C4)");
  assert.equal(Formula.shiftFormula('"A1"&A1', 1, 0), '"A1"&A2');
  assert.equal(Formula.shiftFormula("'Q1'!A1+'Q1'!$B$2", 1, 0), "'Q1'!A2+'Q1'!$B$2");
});

test("a formula cell writes <f> and a typed cached value", () => {
  assert.match(Formula.cellXml("B2", "SUM(A1:A2)", 3, ' s="1"'),
    /<c r="B2" s="1"><f>SUM\(A1:A2\)<\/f><v>3<\/v><\/c>/);
  assert.match(Formula.cellXml("C2", 'CONCAT("a","b")', "ab", ""),
    /t="str"><f>CONCAT\(&quot;a&quot;,&quot;b&quot;\)<\/f><v>ab<\/v>/);
  assert.match(Formula.cellXml("D2", "1/0", "#DIV/0!", ""),
    /t="e"><f>1\/0<\/f><v>#DIV\/0!<\/v>/);
});

test("the grid cap matches the new sheet size", () => {
  assert.equal(Formula.MAX_ROWS, 10000);
  assert.equal(Formula.MAX_COLS, 256);
  assert.ok(Formula.refParts("A10000"));
  assert.ok(Formula.refParts("IV1"));
  assert.equal(Formula.refParts("A10001"), null);
  assert.equal(Formula.refParts("IW1"), null);
});

test("a column chart part round-trips through the parser", () => {
  const spec = {
    type: "column",
    title: "Quarterly revenue",
    categories: ["Q1", "Q2", "Q3"],
    series: [
      { label: "North", values: [10, 20, 30] },
      { label: "South", values: [5, 15, 25] }
    ]
  };
  const xml = Charts.chartXml(spec, 1);
  assert.match(xml, /<c:barChart>/);
  assert.match(xml, /<c:barDir val="col"\/>/);
  assert.match(xml, /<c:catAx>/);
  assert.match(xml, /<c:valAx>/);

  const parsed = Charts.fromChartXml(xml);
  assert.equal(parsed.type, "column");
  assert.equal(parsed.title, "Quarterly revenue");
  assert.deepEqual(parsed.categories, ["Q1", "Q2", "Q3"]);
  assert.equal(parsed.series.length, 2);
  assert.equal(parsed.series[0].label, "North");
  assert.deepEqual(parsed.series[1].values, [5, 15, 25]);
});

test("a pie chart part has no axes", () => {
  const xml = Charts.chartXml({
    type: "pie", title: "Share",
    categories: ["A", "B"],
    series: [{ label: "Share", values: [3, 1] }]
  }, 2);
  assert.match(xml, /<c:pieChart>/);
  assert.doesNotMatch(xml, /<c:catAx>/);
  const parsed = Charts.fromChartXml(xml);
  assert.equal(parsed.type, "pie");
  assert.deepEqual(parsed.series[0].values, [3, 1]);
});

test("stacked and bar charts keep their direction", () => {
  const stacked = Charts.fromChartXml(Charts.chartXml({
    type: "stacked", categories: ["A"], series: [{ label: "S", values: [1] }]
  }, 3));
  assert.equal(stacked.type, "stacked");
  const bar = Charts.fromChartXml(Charts.chartXml({
    type: "bar", categories: ["A"], series: [{ label: "S", values: [1] }]
  }, 4));
  assert.equal(bar.type, "bar");
});

test("an unsupported chart kind is refused, not guessed", () => {
  assert.equal(Charts.fromChartXml(
    '<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart">' +
    "<c:chart><c:plotArea><c:scatterChart/></c:plotArea></c:chart></c:chartSpace>"), null);
});

test("a drawing anchors one chart frame per chart", () => {
  const xml = Charts.drawingXml([{}, {}], 42);
  assert.equal((xml.match(/<xdr:twoCellAnchor>/g) || []).length, 2);
  assert.match(xml, /<xdr:row>42<\/xdr:row>/);
  assert.match(xml, /<xdr:row>58<\/xdr:row>/);
  assert.match(xml, /r:id="rId1"/);
  assert.match(xml, /r:id="rId2"/);
});
