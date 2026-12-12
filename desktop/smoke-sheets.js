"use strict";

/* A renderer-side probe for the Sheets board cards. It is stringified and run
   inside the app window by desktop/main.js, so it must be self-contained: no
   closures, no Node APIs, only App/document/window. */
async function probe(){
  var out = {};
  var view = document.getElementById("view-sheets");
  document.querySelectorAll(".view").forEach(function(v){ v.classList.toggle("active", v === view); });
  App.apps.sheets.show();
  var wait = function(ms){ return new Promise(function(done){ setTimeout(done, ms); }); };
  var byId = function(id){ return document.getElementById(id); };
  var cellAt = function(r, c){ return document.querySelector('#sheet td[data-r="' + r + '"][data-c="' + c + '"]'); };
  var textAt = function(r, c){ var el = cellAt(r, c); return el ? el.textContent : ""; };
  var click = function(el){ if(el) el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 })); };
  var files = App.Files;

  /* ------------------------------------------------ XLSX import fidelity */
  var entries = {
    "xl/workbook.xml": '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
      '<sheet name="Frozen" sheetId="1" r:id="rId1"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels": '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    "xl/styles.xml": '<?xml version="1.0"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>' +
      '<dxfs count="1"><dxf><fill><patternFill patternType="solid"><fgColor rgb="FFFF0000"/>' +
      '<bgColor indexed="64"/></patternFill></fill></dxf></dxfs></styleSheet>',
    "xl/worksheets/sheet1.xml": '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' +
      '</sheetView></sheetViews><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Head</t></is></c></row>' +
      '<row r="2"><c r="A2"><v>1</v></c><c r="B2"><v>9</v></c></row></sheetData>' +
      '<conditionalFormatting sqref="B2"><cfRule type="cellIs" dxfId="0" priority="1" operator="greaterThan">' +
      '<formula>5</formula></cfRule></conditionalFormatting><drawing r:id="rIdDr"/></worksheet>',
    "xl/worksheets/_rels/sheet1.xml.rels": '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rIdDr" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/></Relationships>',
    "xl/drawings/drawing1.xml": '<?xml version="1.0"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" ' +
      'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" ' +
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><xdr:twoCellAnchor>' +
      '<xdr:from><xdr:col>1</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>3</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>' +
      '<xdr:to><xdr:col>5</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>12</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>' +
      '<xdr:graphicFrame><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">' +
      '<c:chart r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame></xdr:twoCellAnchor></xdr:wsDr>',
    "xl/drawings/_rels/drawing1.xml.rels": '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart1.xml"/></Relationships>',
    "xl/charts/chart1.xml": App.Charts.chartXml({ type: "column", categories: ["A", "B"],
      series: [{ label: "Total", values: [1, 9] }], title: "Chart" }, 1, "B2")
  };
  var imported = App.apps.sheets.importEntries(entries, "fixture.xlsx");
  await wait(80);
  out.importReport = imported.importReport;
  var ruleCell = cellAt(1, 1);
  out.importRule = ruleCell ? getComputedStyle(ruleCell).backgroundColor : "";
  out.importFrozen = byId("sheet").classList.contains("frozen");
  out.importToast = byId("toast").textContent;

  /* -------------------------------------------------- undo for each write */
  byId("sheets-back").click();
  files.remove(imported.id);

  var undoBook = files.create("sheet", "__smoke undo", { active: 0, rows: 20, cols: 6,
    tabs: [{ name: "S1", cells: { A1: "3", A2: "1", A3: "2" }, style: {}, charts: [], rules: [],
      validations: [], merges: [], widths: {}, heights: {} }] });
  App.apps.sheets.open(undoBook.id);
  await wait(30);

  byId("sheet-freeze").click();
  out.freezeOn = !!files.get(undoBook.id).freeze;
  App.history.undo("sheets");
  out.freezeUndo = !!files.get(undoBook.id).freeze;
  App.history.redo("sheets");
  out.freezeRedo = !!files.get(undoBook.id).freeze;
  App.history.undo("sheets");

  App.apps.sheets.addRule({ type: "gt", a: 1, color: "#ff0000", r1: 0, c1: 0, r2: 2, c2: 0 });
  out.ruleOn = files.get(undoBook.id).tabs[0].rules.length;
  App.history.undo("sheets");
  out.ruleUndo = files.get(undoBook.id).tabs[0].rules.length;
  App.history.redo("sheets");
  out.ruleRedo = files.get(undoBook.id).tabs[0].rules.length;
  App.history.undo("sheets");

  var th = document.querySelector('#sheet thead th[data-col="0"]');
  var thBox = th.getBoundingClientRect();
  th.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, clientX: thBox.right - 1, clientY: thBox.top + 5 }));
  document.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: thBox.right + 39, clientY: thBox.top + 5 }));
  document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  await wait(30);
  out.widthOn = files.get(undoBook.id).tabs[0].widths[0] || 0;
  App.history.undo("sheets");
  out.widthUndo = files.get(undoBook.id).tabs[0].widths[0] || 0;
  App.history.redo("sheets");
  out.widthRedo = files.get(undoBook.id).tabs[0].widths[0] || 0;
  App.history.undo("sheets");

  var rh = document.querySelector('#sheet tbody th.rowhead[data-row="0"]');
  var rhBox = rh.getBoundingClientRect();
  rh.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, clientX: rhBox.left + 5, clientY: rhBox.bottom - 1 }));
  document.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientY: rhBox.bottom + 29 }));
  document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  await wait(30);
  out.heightOn = files.get(undoBook.id).tabs[0].heights[0] || 0;
  App.history.undo("sheets");
  out.heightUndo = files.get(undoBook.id).tabs[0].heights[0] || 0;
  App.history.redo("sheets");
  out.heightRedo = files.get(undoBook.id).tabs[0].heights[0] || 0;
  App.history.undo("sheets");

  click(cellAt(0, 0));
  cellAt(2, 0).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, shiftKey: true }));
  byId("sheet-sort-asc").click();
  await wait(30);
  out.sortOn = textAt(0, 0);
  App.history.undo("sheets");
  out.sortUndo = textAt(0, 0);
  App.history.redo("sheets");
  out.sortRedo = textAt(0, 0);
  App.history.undo("sheets");

  byId("sheet-names").click();
  await wait(60);
  var nameInput = document.querySelector(".modal input");
  var addName = Array.prototype.filter.call(document.querySelectorAll(".modal button"), function(b){
    return (b.textContent || "").indexOf("Add the selected range") === 0;
  })[0];
  if(nameInput) nameInput.value = "TOTALX";
  if(addName) addName.click();
  await wait(50);
  out.nameOn = !!(files.get(undoBook.id).names || {}).TOTALX;
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  await wait(40);
  App.history.undo("sheets");
  out.nameUndo = !(files.get(undoBook.id).names || {}).TOTALX;
  App.history.redo("sheets");
  out.nameRedo = !!(files.get(undoBook.id).names || {}).TOTALX;
  App.history.undo("sheets");

  var other = files.create("sheet", "__smoke other", { active: 0,
    tabs: [{ name: "S1", cells: { A1: "x" }, style: {}, charts: [], rules: [], validations: [], merges: [], widths: {}, heights: {} }] });
  App.apps.sheets.open(other.id);
  out.undoCleared = !App.history.canUndo("sheets");
  byId("sheets-back").click();
  files.remove(other.id);
  byId("sheets-back").click();
  files.remove(undoBook.id);

  /* ----------------------------------------------------- data validation */
  var vbook = files.create("sheet", "__smoke validation", { active: 0, rows: 20, cols: 6,
    tabs: [{ name: "S1", cells: {}, style: {}, charts: [], rules: [], validations: [],
      merges: [], widths: {}, heights: {} }] });
  App.apps.sheets.open(vbook.id);
  await wait(30);

  click(cellAt(0, 0));
  byId("sheet-validation").click();
  await wait(60);
  var modal = document.querySelector(".modal");
  var typeSel = modal ? modal.querySelector("select") : null;
  if(typeSel){
    typeSel.value = "list";
    typeSel.dispatchEvent(new Event("change", { bubbles: true }));
  }
  var inputs = modal ? modal.querySelectorAll("input") : [];
  if(inputs[0]) inputs[0].value = "Yes,No";
  var apply = modal ? Array.prototype.filter.call(modal.querySelectorAll("button"), function(b){ return b.textContent === "Apply"; })[0] : null;
  if(apply) apply.click();
  await wait(70);

  var dropdown = cellAt(0, 0) ? cellAt(0, 0).querySelector("select.validation-select") : null;
  out.dropdown = !!dropdown;
  if(dropdown){
    dropdown.value = "No";
    dropdown.dispatchEvent(new Event("change", { bubbles: true }));
    await wait(40);
  }
  out.listSet = textAt(0, 0).indexOf("No") === 0;

  var tdA1 = cellAt(0, 0);
  if(tdA1) tdA1.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
  await wait(30);
  var cellInput = document.querySelector("#sheet .cell-input");
  if(cellInput){
    cellInput.value = "Maybe";
    cellInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await wait(40);
    out.listCell = files.get(vbook.id).tabs[0].cells.A1 || "";
    out.listText = textAt(0, 0);
    out.listToast = byId("toast").textContent;
    out.listStillEditing = !!document.querySelector("#sheet .cell-input");
    out.listRejected = out.listCell === "No" && out.listToast.indexOf("dropdown") !== -1;
    cellInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await wait(30);
  }

  click(cellAt(0, 1));
  byId("sheet-validation").click();
  await wait(60);
  modal = document.querySelector(".modal");
  typeSel = modal ? modal.querySelector("select") : null;
  if(typeSel){
    typeSel.value = "number";
    typeSel.dispatchEvent(new Event("change", { bubbles: true }));
  }
  inputs = modal ? modal.querySelectorAll("input") : [];
  if(inputs[1]) inputs[1].value = "1";
  if(inputs[2]) inputs[2].value = "10";
  apply = modal ? Array.prototype.filter.call(modal.querySelectorAll("button"), function(b){ return b.textContent === "Apply"; })[0] : null;
  if(apply) apply.click();
  await wait(70);

  var tdB1 = cellAt(0, 1);
  if(tdB1) tdB1.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
  await wait(30);
  cellInput = document.querySelector("#sheet .cell-input");
  if(cellInput){
    cellInput.value = "abc";
    cellInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await wait(40);
    out.numberRejected = !files.get(vbook.id).tabs[0].cells.B1 &&
      byId("toast").textContent.indexOf("number") !== -1;
    cellInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await wait(30);
  }
  out.savedValidations = files.get(vbook.id).tabs[0].validations.length;

  App.apps.sheets.open(other.id);
  App.apps.sheets.open(vbook.id);
  await wait(80);
  click(cellAt(0, 0));
  out.validationPersisted = !!cellAt(0, 0).querySelector("select.validation-select");

  var listExport = App.apps.sheets.xlsxBuild();
  function unzip(bytes){
    var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    var eocd = -1;
    for(var i = bytes.length - 22; i >= Math.max(0, bytes.length - 66000); i--){
      if(dv.getUint32(i, true) === 0x06054b50){ eocd = i; break; }
    }
    var parts = {};
    if(eocd < 0) return parts;
    var count = dv.getUint16(eocd + 10, true), at = dv.getUint32(eocd + 16, true);
    var dec = new TextDecoder();
    for(var k = 0; k < count; k++){
      var nameLen = dv.getUint16(at + 28, true), extra = dv.getUint16(at + 30, true);
      var comment = dv.getUint16(at + 32, true), size = dv.getUint32(at + 24, true);
      var local = dv.getUint32(at + 42, true);
      var name = dec.decode(bytes.subarray(at + 46, at + 46 + nameLen));
      var ln = dv.getUint16(local + 26, true), le = dv.getUint16(local + 28, true);
      parts[name] = dec.decode(bytes.subarray(local + 30 + ln + le, local + 30 + ln + le + size));
      at += 46 + nameLen + extra + comment;
    }
    return parts;
  }
  var listParts = unzip(listExport);
  out.listXml = (listParts["xl/worksheets/sheet1.xml"] || "").indexOf('type="list"') !== -1;
  out.numberXml = (listParts["xl/worksheets/sheet1.xml"] || "").indexOf('type="decimal"') !== -1;

  /* --------------------------------------- conditional/merge/validation */
  var xbook = files.create("sheet", "__smoke export", { active: 0, rows: 12, cols: 5,
    tabs: [{ name: "S1", cells: { A1: "Head", A2: "1", B2: "2" }, style: {},
      charts: [{ id: "c1", type: "column", range: "A1:B2", title: "Chart" }],
      rules: [{ type: "gt", a: 1, color: "#ffeecc", r1: 1, c1: 0, r2: 1, c2: 1 }],
      validations: [{ type: "list", list: ["Yes", "No"], r1: 0, c1: 2, r2: 0, c2: 2, message: "" }],
      merges: [{ r1: 0, c1: 0, r2: 0, c2: 1 }], widths: {}, heights: {} }] });
  App.apps.sheets.open(xbook.id);
  await wait(40);

  var nativeClick = HTMLAnchorElement.prototype.click;
  var downloads = 0;
  HTMLAnchorElement.prototype.click = function(){ downloads++; };
  byId("sheet-export-xlsx").click();
  HTMLAnchorElement.prototype.click = nativeClick;
  out.exportToast = byId("toast").textContent;
  out.exportIntercepted = downloads === 1;

  var bytes = App.apps.sheets.xlsxBuild();
  var parts = unzip(bytes);
  var sheetXmlText = parts["xl/worksheets/sheet1.xml"] || "";
  out.mergeXml = sheetXmlText.indexOf("<mergeCell") !== -1;
  out.ruleXml = sheetXmlText.indexOf("<conditionalFormatting") !== -1 &&
    (parts["xl/styles.xml"] || "").indexOf("<dxfs") !== -1;
  out.validationXml = sheetXmlText.indexOf("<dataValidations") !== -1;
  out.chartPart = Object.keys(parts).some(function(name){ return /^xl\/charts\/chart\d+\.xml$/.test(name); });
  out.chartRel = Object.keys(parts).some(function(name){ return /^xl\/drawings\/drawing\d+\.xml$/.test(name); });
  var bin = "";
  for(var bi = 0; bi < bytes.length; bi += 0x8000){
    bin += String.fromCharCode.apply(null, bytes.subarray(bi, bi + 0x8000));
  }
  out.xlsxData = btoa(bin);

  byId("sheets-back").click();
  files.remove(vbook.id);
  files.remove(xbook.id);
  return out;
}

module.exports = "(" + probe.toString() + ")()";
