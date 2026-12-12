"use strict";

/* A small DOM stub lets the real Sheets module build a workbook without
   Electron. The test then writes a real .xlsx and reads it back through the
   same importer the app uses: formulas, chart parts and drawing anchors must
   survive the round trip. */

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

/* Read a deflated XLSX the way the shell's picker does: only XML text parts
   cross into the renderer. */
function unzipParts(bytes){
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for(let at = bytes.length - 22; at >= 0; at--){
    if(view.getUint32(at, true) === 0x06054b50){ eocd = at; break; }
  }
  assert.notEqual(eocd, -1);
  const count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  const out = {};
  for(let index = 0; index < count; index++){
    const method = view.getUint16(at + 10, true);
    const packed = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const extra = view.getUint16(at + 30, true);
    const comment = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const localName = view.getUint16(local + 26, true);
    const localExtra = view.getUint16(local + 28, true);
    const start = local + 30 + localName + localExtra;
    const raw = bytes.subarray(start, start + packed);
    const data = method === 8 ? zlib.inflateRawSync(raw) : raw;
    out[name] = decoder.decode(data);
    at += 46 + nameLength + extra + comment;
  }
  return out;
}

const layout = { wrap: null, heights: {} };

function node(tag){
  const el = {
    tagName: String(tag || "div").toUpperCase(),
    style: {}, dataset: {}, children: [], className: "", id: "", hidden: false,
    disabled: false, value: "", textContent: "", title: "",
    placeholder: "", colSpan: 1, rowSpan: 1, parentElement: null,
    classList: { add(){}, remove(){}, toggle(){}, contains(){ return false; } },
    appendChild(child){ el.children.push(child); child.parentElement = el; return child; },
    append(){ Array.from(arguments).forEach(child => el.appendChild(child)); },
    listeners: {},
    remove(){},
    addEventListener(type, listener){ (el.listeners[type] || (el.listeners[type] = [])).push(listener); },
    removeEventListener(){}, setAttribute(){},
    removeAttribute(){}, focus(){}, scrollIntoView(){}, click(){}, reset(){},
    querySelector(){ return node("span"); },
    querySelectorAll(){ return []; },
    closest(){ return null; },
    getBoundingClientRect(){
      const row = el.children[0] && el.children[0].dataset.row;
      if(el.tagName === "TR" && row != null && layout.wrap){
        let top = 40 - layout.wrap.scrollTop;
        for(let r = 0; r < Number(row); r++) top += layout.heights[r] || 30;
        const height = layout.heights[row] || 30;
        return { top, bottom: top + height, left: 0, right: 100, width: 100, height };
      }
      return { top: 0, left: 0, right: 100, bottom: 30, width: 100, height: 30 };
    }
  };
  let html = "";
  Object.defineProperty(el, "innerHTML", {
    get(){ return html; },
    set(value){ html = String(value); if(html === "") el.children.length = 0; }
  });
  return el;
}

test("a workbook keeps formulas and charts through an XLSX round trip", async t => {
  const ids = {};
  const table = node("table");
  const wrap = node("div");
  const calls = { created: [], toasts: [] };

  const $ = selector => {
    if(selector === "#sheet") return table;
    if(selector === ".sheet-wrap") return wrap;
    if(selector.charAt(0) === "#") return ids[selector] || (ids[selector] = node());
    return node();
  };

  global.document = {
    getElementById: id => ids["#" + id] || (ids["#" + id] = node()),
    querySelector: selector => selector === ".sheet-wrap" ? wrap : null,
    querySelectorAll: () => [],
    createElement: tag => node(tag),
    addEventListener(){},
    body: node("body")
  };
  const frames = [];
  global.requestAnimationFrame = fn => { frames.push(fn); return frames.length; };
  global.window = { addEventListener(){}, document: global.document };
  const App = {
    $, $$: () => [], store: { get(k, d){ return d; }, set(){}, del(){} },
    toast(message){ calls.toasts.push(String(message)); },
    flash(){}, debounce: fn => fn, escapeHtml: value => String(value),
    download(){}, ui: {}, history: { push(){}, clear(){} },
    files: {
      create(kind, name, data){
        const id = "wb" + (calls.created.length + 1);
        data = data || {};
        data.name = name;
        calls.created.push({ id, kind, name, data });
        ids[id] = data;
        return { id, kind, name };
      },
      get(id){ return ids[id]; },
      save(){ return true; }
    },
    Home: { mount(){ return { render(){} }; } },
    apps: {}
  };
  global.App = App;
  global.window.App = App;

  require("../js/zip.js");
  require("../js/formula.js");
  require("../js/charts.js");
  require("../js/sheets.js");

  const meta = App.files.create("sheet", "Round trip", {
    active: 0, rows: 60, cols: 8,
    tabs: [{
      name: "Budget",
      cells: { A1: "Item", B1: "Total", A2: "Alpha", B2: "7", A3: "Beta", B3: "8", C4: "=SUM(B2:B3)" },
      style: { C4: { b: 1 } },
      charts: [
        { id: "c1", type: "column", range: "A1:B3", title: "Totals" },
        { id: "c2", type: "bar", range: "A1:B3", title: "Bars" },
        { id: "c3", type: "line", range: "A1:B3", title: "Trend" },
        { id: "c4", type: "pie", range: "A1:B3", title: "Share" },
        { id: "c5", type: "stacked", range: "A1:B3", title: "Stack" }
      ],
      rules: [], validations: [], merges: [], widths: {}, heights: {}
    }]
  });
  App.apps.sheets.open(meta.id);

  const bytes = App.apps.sheets.xlsxBuild();
  assert.ok(bytes.length > 1000, "a real workbook was written");
  if(process.env.QUARTET_XLSX_OUT){
    fs.writeFileSync(path.resolve(process.env.QUARTET_XLSX_OUT), bytes);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for(let at = bytes.length - 22; at >= 0; at--){
    if(view.getUint32(at, true) === 0x06054b50){ eocd = at; break; }
  }
  assert.notEqual(eocd, -1);
  const count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  const entries = {};
  for(let i = 0; i < count; i++){
    const nameLength = view.getUint16(at + 28, true);
    const extra = view.getUint16(at + 30, true);
    const comment = view.getUint16(at + 32, true);
    const size = view.getUint32(at + 24, true);
    const local = view.getUint32(at + 42, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const localName = view.getUint16(local + 26, true);
    const localExtra = view.getUint16(local + 28, true);
    const start = local + 30 + localName + localExtra;
    entries[name] = decoder.decode(bytes.subarray(start, start + size));
    at += 46 + nameLength + extra + comment;
  }

  const sheet = entries["xl/worksheets/sheet1.xml"];
  assert.match(sheet, /<f>SUM\(B2:B3\)<\/f><v>15<\/v>/);
  assert.match(sheet, /<drawing r:id="rIdDr1"\/>/);
  assert.ok(entries["xl/charts/chart1.xml"], "a chart part exists");
  assert.match(entries["xl/charts/chart1.xml"], /<c:barChart>/);
  assert.ok(entries["xl/charts/chart5.xml"], "every chart gets a part");
  assert.ok(entries["xl/drawings/drawing1.xml"], "a drawing part exists");
  assert.match(entries["xl/drawings/drawing1.xml"], /<xdr:twoCellAnchor>/);
  assert.ok(entries["xl/worksheets/_rels/sheet1.xml.rels"]);
  assert.ok(entries["xl/drawings/_rels/drawing1.xml.rels"]);
  assert.match(entries["[Content_Types].xml"], /drawingml\.chart\+xml/);

  App.apps.sheets.importEntries(entries, "Round trip.xlsx");

  const imported = calls.created[calls.created.length - 1].data;
  assert.equal(imported.tabs[0].cells.C4, "=SUM(B2:B3)");
  assert.equal(imported.tabs[0].charts.length, 5, "every chart came back");
  assert.equal(imported.tabs[0].charts[0].type, "column");
  assert.equal(imported.tabs[0].charts[0].range, "A1:B3");
  assert.equal(imported.tabs[0].charts[0].title, "Totals");
  assert.deepEqual(imported.tabs[0].charts.map(c => c.type),
    ["column", "bar", "line", "pie", "stacked"]);

  /* openpyxl writes refs but no caches. This is a real third-party chart part;
     the importer must resolve 'Sales'!$A$2:$A$3 and $B$2:$B$3 itself. */
  const fixture = new Uint8Array(fs.readFileSync(path.join(__dirname, "fixtures", "chart.xlsx")));
  App.apps.sheets.importEntries(unzipParts(fixture), "chart.xlsx");
  const external = calls.created[calls.created.length - 1].data;
  assert.equal(external.tabs.length, 1);
  assert.equal(external.tabs[0].cells.A2, "Alpha");
  assert.equal(external.tabs[0].cells.B2, "7");
  assert.equal(external.tabs[0].cells.C2, "=SUM(B2:B3)", "a third-party <f> is kept");
  assert.equal(external.tabs[0].charts.length, 1, "the third-party chart was imported");
  const chart = external.tabs[0].charts[0];
  assert.equal(chart.type, "column");
  assert.equal(chart.range, "A1:B3");
  assert.equal(chart.title, "Sales by item");
  assert.equal(chart.spec, undefined, "a mappable chart stays live");
  const parsed = App.Charts.fromChartXml(unzipParts(fixture)["xl/charts/chart1.xml"]);
  assert.equal(parsed.series[0].refs.val, "'Sales'!$B$2:$B$3");
  assert.equal(parsed.series[0].refs.name, "'Sales'!B1");

  /* The 10,000-row grid must still put only a window in the DOM. */
  const big = App.files.create("sheet", "Big", {
    active: 0, rows: 10000, cols: 256,
    tabs: [{ name: "Big", cells: { A10000: "end" }, style: {}, charts: [],
      rules: [], validations: [], merges: [], widths: {}, heights: {} }]
  });
  App.apps.sheets.open(big.id);
  assert.deepEqual(App.apps.sheets.dims(), { rows: 10000, cols: 256 });
  const tbody = table.children.filter(child => child.tagName === "TBODY")[0];
  assert.ok(tbody, "the grid body exists");
  assert.ok(tbody.children.length <= 92, "only the row window is in the DOM, got " +
    tbody.children.length + " rows");

  layout.wrap = wrap;
  wrap.getBoundingClientRect = () => ({ top: 0, bottom: 320, height: 320 });
  const rowAt = r => {
    const body = table.children.find(child => child.tagName === "TBODY");
    return body.children.find(tr => tr.children[0].dataset.row === r);
  };
  function scrollTo(top){
    wrap.scrollTop = top;
    (wrap.listeners.scroll || []).forEach(listener => listener());
  }
  function openScrollBook(heights, merges){
    layout.heights = heights || {};
    const meta = App.files.create("sheet", "Scrolling", {
      active: 0, rows: 400, cols: 8,
      tabs: [{ name: "Scroll", cells: { A400: "Row 400" }, style: {}, charts: [],
        rules: [], validations: [], merges: merges || [], widths: {}, heights: layout.heights }]
    });
    App.apps.sheets.open(meta.id);
  }

  await t.test("a scrollbar jump paints the last row without waiting for an animation frame", () => {
    openScrollBook();
    scrollTo(11759);
    const last = rowAt(399);
    assert.ok(last, "row 400 is rendered during the scroll event");
    assert.equal(last.children[1].textContent, "Row 400");
  });

  await t.test("jumping back to the top replaces the bottom row window", () => {
    openScrollBook();
    scrollTo(11759);
    frames.splice(0).forEach(frame => frame());
    assert.ok(rowAt(399), "the bottom row window is active before jumping back");
    scrollTo(0);
    assert.ok(rowAt(1), "the first screen of rows is painted again");
    assert.equal(rowAt(399), undefined, "the distant bottom row is no longer painted");
  });

  await t.test("scrollbar jumps account for resized rows", () => {
    const heights = {};
    for(let r = 0; r < 300; r++) heights[r] = 60;
    openScrollBook(heights);
    scrollTo(10000);
    frames.splice(0).forEach(frame => frame());
    assert.ok(rowAt(166), "the visible row is based on its actual height");
  });

  await t.test("rows covered by a first-column merge still anchor the window", () => {
    openScrollBook({}, [{ r1: 0, c1: 0, r2: 119, c2: 0 }]);
    scrollTo(3300);
    assert.ok(rowAt(110), "a covered first column does not hide the visible row");
  });

  await t.test("spacer cells cannot become the selected spreadsheet cell", () => {
    openScrollBook();
    const body = table.children.find(child => child.tagName === "TBODY");
    const spacer = body.children.find(tr => tr.className === "grid-gap grid-gap-bottom").children[0];
    const event = {
      target: { closest(selector){ return selector === "td" ? spacer : null; } },
      preventDefault(){}
    };
    table.listeners.mousedown.forEach(listener => listener(event));
    assert.equal(ids["#fx-ref"].textContent, "A1", "clicking a gap leaves the valid selection intact");
  });
});
