"use strict";

const test = require("node:test");
const assert = require("node:assert");
const Formula = require("../js/formula.js");

/* A fixed workbook: S1 is the sheet under test, "Data" is an unquoted
   cross-sheet target and "Q4 plan" exercises a quoted sheet name. */
function workbook(cells, names){
  const book = {
    active: 0,
    names: names || {},
    tabs: [
      { name: "S1", cells: cells, style: {}, charts: [] },
      { name: "Data", cells: { A1: "7", A2: "8" }, style: {}, charts: [] },
      { name: "Q4 plan", cells: { A1: "10" }, style: {}, charts: [] }
    ]
  };
  Formula.setWorkbook(book);
  return book;
}

function value(cells, ref, names){
  const book = workbook(cells, names);
  return Formula.valueIn(book.tabs[0], ref);
}

const CASES = [
  /* -------------------------------------------------------- precedence */
  ["multiplication before addition", {}, "A1", "=1+2*3", 7],
  ["parentheses win", {}, "A1", "=(1+2)*3", 9],
  ["unary minus binds to the number", {}, "A1", "=-2*3", -6],
  ["power", {}, "A1", "=POWER(2,3)", 8],
  ["division is not truncated", {}, "A1", "=10/4", 2.5],
  ["nested function arguments", { A1: "1", A2: "2", A3: "4" }, "B1", "=ROUND(SUM(A1:A3)/3,1)", 2.3],
  ["round with a negative digit", {}, "A1", "=ROUND(1234,-2)", 1200],
  ["integer floor", {}, "A1", "=INT(-2.5)", -3],
  ["modulo", {}, "A1", "=MOD(10,3)", 1],
  ["absolute value", {}, "A1", "=ABS(-12)", 12],
  ["square root of a sum of powers", {}, "A1", "=SQRT(POWER(3,2)+16)", 5],
  ["comparison returns one", { A1: "10" }, "B1", "=A1>5", 1],
  ["comparison returns zero", { A1: "2" }, "B1", "=A1>5", 0],
  ["IF takes the true branch", { A1: "10" }, "B1", "=IF(A1>5,1,0)", 1],
  ["IF takes the false branch", { A1: "2" }, "B1", "=IF(A1>5,1,0)", 0],
  ["TRUE is one", {}, "A1", "=TRUE+1", 2],

  /* ----------------------------------------------------------- ranges */
  ["sum a range", { A1: "1", A2: "2", A3: "3" }, "B1", "=SUM(A1:A3)", 6],
  ["average a range", { A1: "1", A2: "2", A3: "4" }, "B1", "=AVERAGE(A1:A3)", 7 / 3],
  ["minimum", { A1: "4", A2: "2", A3: "9" }, "B1", "=MIN(A1:A3)", 2],
  ["maximum", { A1: "4", A2: "2", A3: "9" }, "B1", "=MAX(A1:A3)", 9],
  ["median with an odd count", { A1: "1", A2: "9", A3: "5" }, "B1", "=MEDIAN(A1:A3)", 5],
  ["median with an even count", { A1: "1", A2: "9", A3: "5", A4: "3" }, "B1", "=MEDIAN(A1:A4)", 4],
  ["product", { A1: "2", A2: "3", A3: "4" }, "B1", "=PRODUCT(A1:A3)", 24],
  ["count ignores text and blanks", { A1: "1", A2: "x", A3: "", A4: "4" }, "B1", "=COUNT(A1:A4)", 2],
  ["counta counts filled cells", { A1: "1", A2: "x", A3: "", A4: "4" }, "B1", "=COUNTA(A1:A4)", 3],
  ["sum of two ranges", { A1: "1", A2: "2", B1: "3", B2: "4" }, "C1", "=SUM(A1:A2,B1:B2)", 10],
  ["sum of literal numbers", {}, "A1", "=SUM(1,2)", 3],
  ["sum ignores a text cell in the range", { A1: "2", A2: "note", A3: "3" }, "B1", "=SUM(A1:A3)", 5],
  ["text arithmetic uses zero", { A1: "hello" }, "B1", "=A1+2", 2],
  ["a numeric string is a number", { A1: "1,250" }, "B1", "=A1+1", 1251],

  /* --------------------------------------------------------- criteria */
  ["countif greater than", { A1: "1", A2: "5", A3: "9" }, "B1", "=COUNTIF(A1:A3,\">4\")", 2],
  ["sumif greater than", { A1: "1", A2: "5", A3: "9" }, "B1", "=SUMIF(A1:A3,\">4\")", 14],
  ["averageif greater than", { A1: "1", A2: "5", A3: "9" }, "B1", "=AVERAGEIF(A1:A3,\">4\")", 7],
  ["countif not equal", { A1: "1", A2: "5", A3: "9" }, "B1", "=COUNTIF(A1:A3,\"<>5\")", 2],
  ["countif matches text", { A1: "cat", A2: "dog", A3: "cat" }, "B1", "=COUNTIF(A1:A3,\"cat\")", 2],
  ["countif is case-insensitive", { A1: "Cat", A2: "dog" }, "B1", "=COUNTIF(A1:A2,\"cat\")", 1],
  ["sumif with a sum range", { A1: "yes", A2: "no", A3: "yes", B1: "2", B2: "9", B3: "3" }, "C1",
    "=SUMIF(A1:A3,\"yes\",B1:B3)", 5],

  /* ------------------------------------------------- cross-sheet refs */
  ["quoted sheet name", { A1: "1" }, "B1", "='Q4 plan'!A1+1", 11],
  ["unquoted sheet name", { A1: "1" }, "B1", "=Data!A1+1", 8],
  ["cross-sheet range", { A1: "1" }, "B1", "=SUM(Data!A1:A2)", 15],
  ["a missing sheet is a broken reference", {}, "A1", "=Nope!A1", "#REF!"],

  /* ------------------------------------------------------ named ranges */
  ["named range", { A1: "3", A2: "4" }, "B1", "=SUM(TOTAL)", 7, { TOTAL: "S1!A1:A2" }],
  ["named range in arithmetic", { A1: "3", A2: "4" }, "B1", "=SUM(TOTAL)*2", 14, { TOTAL: "S1!A1:A2" }],
  ["named range on another sheet", { A1: "1" }, "B1", "=SUM(OTHER)", 10, { OTHER: "'Q4 plan'!A1" }],
  ["an undefined name is unknown", {}, "A1", "=SUM(NOT_DEFINED)", "#NAME?"],
  ["an undefined bare name is unknown", {}, "A1", "=TOTAL", "#NAME?"],

  /* ---------------------------------------------------- error handling */
  ["division by zero", {}, "A1", "=1/0", "#DIV/0!"],
  ["zero over zero", {}, "A1", "=0/0", "#DIV/0!"],
  ["a row beyond the grid is a broken reference", {}, "A1", "=A10001", "#REF!"],
  ["a column beyond the grid is a broken reference", {}, "A1", "=IW1", "#REF!"],
  ["the last grid cell is still a valid reference", {}, "A1", "=IV10000", 0],
  ["a circular reference", { A1: "=A1" }, "A1", "=A1", "#REF!"],
  ["a two-cell circular reference", { A1: "=B1", B1: "=A1" }, "A1", "=A1", "#REF!"],
  ["unknown function", {}, "A1", "=FOO(1)", "#NAME?"],
  ["malformed expression", {}, "A1", "=1+", "#VALUE!"],
  ["unclosed function", { A1: "1", A2: "2" }, "B1", "=SUM(A1:A2", "#VALUE!"],
  ["an error propagates through a range", { A1: "=1/0", A2: "2" }, "B1", "=SUM(A1:A2)", "#DIV/0!"],
  ["a broken reference propagates", { A1: "=Nope!A1" }, "B1", "=A1+1", "#REF!"],
  ["iferror catches a division", {}, "A1", "=IFERROR(1/0,99)", 99],
  ["len returns a number", {}, "A1", "=LEN(\"hello\")", 5],
  ["value parses a formatted number", {}, "A1", "=VALUE(\"$1,250.50\")", 1250.5]
];

/* One node:test case per formula, so `npm test` reports the count directly. */
CASES.forEach((entry, index) => {
  const [name, cells, ref, formula, expected, names] = entry;
  test(`formula ${String(index + 1).padStart(2, "0")} — ${name}`, () => {
    const input = Object.assign({}, cells);
    input[ref] = formula;
    const actual = value(input, ref, names);
    if(typeof expected === "number" && !Number.isInteger(expected)){
      assert.ok(Math.abs(actual - expected) < 1e-5, `${formula} → ${actual}, expected ${expected}`);
    } else {
      assert.equal(actual, expected, `${formula} → ${actual}, expected ${expected}`);
    }
  });
});

test("the suite has at least forty formula cases", () => {
  assert.ok(CASES.length >= 40, `only ${CASES.length} cases`);
});

test("a deliberately broken operator is rejected, not silently zeroed", () => {
  /* This is the guard the card asks for: a mutation that turns "+" into a
     no-op would make this return a number instead of #VALUE!. */
  assert.equal(value({ A1: "=1+" }, "A1"), "#VALUE!");
  assert.equal(value({ A1: "=1++2" }, "A1"), "#VALUE!");
});

test("a deliberately broken named-range expansion is an error", () => {
  assert.equal(value({ A1: "1", B1: "=SUM(TOTAL)" }, "B1", { TOTAL: "Missing!A1:A2" }), "#REF!");
});
