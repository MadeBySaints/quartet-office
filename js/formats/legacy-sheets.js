(function(root){
  "use strict";

  /* Shared plumbing for the legacy spreadsheet readers. Each format module
     parses its own bytes into { name, cells, style, merges } sheets and calls
     openWorkbook(), which applies the grid ceiling and creates the file. */

  const MAX_ROWS = 10000;
  const MAX_COLS = 256;
  const MIN_ROWS = 40;
  const MIN_COLS = 12;

  function colName(i){
    let s = "", n = i + 1;
    while(n > 0){
      const r = (n - 1) % 26;
      s = String.fromCharCode(65 + r) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }

  function refOf(r, c){
    return colName(c) + (r + 1);
  }

  function labelOf(name){
    const label = String(name || "Imported workbook").replace(/\.[a-z0-9]{1,10}$/i, "").trim();
    return (label || "Imported workbook").slice(0, 80);
  }

  function numberText(value){
    if(typeof value !== "number" || !isFinite(value)) return "";
    if(Number.isInteger(value)) return String(value);
    return String(parseFloat(value.toFixed(12)));
  }

  /* Excel's 1900 date system, including its fictitious 29 February 1900. */
  function excelDate(serial){
    if(typeof serial !== "number" || !isFinite(serial) || serial < 1) return "";
    const days = serial > 59 ? serial - 1 : serial;
    const date = new Date(Date.UTC(1899, 11, 31) + Math.round(days) * 86400000);
    return date.toISOString().slice(0, 10);
  }

  function decodeText(bytes, encoding){
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    try { return new TextDecoder(encoding || "windows-1252").decode(data); }
    catch(e){ return new TextDecoder("utf-8").decode(data); }
  }

  function buildSheet(name, cells, style, merges){
    return {
      name: String(name || "Sheet").slice(0, 31),
      cells: cells || {},
      style: style || {},
      merges: Array.isArray(merges) ? merges : []
    };
  }

  function dimensions(tabs){
    let maxRow = 0, maxCol = 0;
    tabs.forEach(tab => {
      Object.keys(tab.cells || {}).forEach(ref => {
        const match = /^([A-Z]+)(\d+)$/.exec(ref);
        if(!match) return;
        let col = 0;
        for(let i = 0; i < match[1].length; i++) col = col * 26 + (match[1].charCodeAt(i) - 64);
        maxRow = Math.max(maxRow, parseInt(match[2], 10));
        maxCol = Math.max(maxCol, col);
      });
    });
    return {
      rows: Math.max(MIN_ROWS, Math.min(MAX_ROWS, maxRow || MIN_ROWS)),
      cols: Math.max(MIN_COLS, Math.min(MAX_COLS, maxCol || MIN_COLS))
    };
  }

  function openWorkbook(sheets, fileName, note){
    const A = root && root.App ? root.App : null;
    if(!A || !A.files || !A.apps || !A.apps.sheets){
      throw new Error("Sheets is not ready in this build.");
    }
    const tabs = (sheets || []).filter(tab => tab && tab.cells).map((tab, index) => {
      const cells = {};
      const style = {};
      Object.keys(tab.cells).forEach(ref => {
        const match = /^([A-Z]+)(\d+)$/.exec(ref);
        if(!match) return;
        const row = parseInt(match[2], 10);
        let col = 0;
        for(let i = 0; i < match[1].length; i++) col = col * 26 + (match[1].charCodeAt(i) - 64);
        if(row < 1 || row > MAX_ROWS || col < 1 || col > MAX_COLS) return;
        cells[ref] = String(tab.cells[ref]);
        if(tab.style && tab.style[ref]) style[ref] = tab.style[ref];
      });
      return buildSheet(tab.name || "Sheet" + (index + 1), cells, style,
        (tab.merges || []).filter(range => /^[A-Z]+\d+(?::[A-Z]+\d+)?$/.test(range)));
    });
    if(!tabs.length){
      throw new Error("That workbook has no sheets this build can read.");
    }
    const size = dimensions(tabs);
    const meta = A.files.create("sheet", labelOf(fileName), {
      active: 0,
      rows: size.rows,
      cols: size.cols,
      freeze: false,
      freezeCol: false,
      tabs: tabs.map(tab => ({
        name: tab.name,
        cells: tab.cells,
        style: tab.style,
        charts: [],
        rules: [],
        validations: [],
        merges: tab.merges,
        widths: {},
        heights: {}
      }))
    });
    A.apps.sheets.open(meta.id);
    if(A.toast){
      A.toast("Imported " + String(fileName || "workbook") + (note ? " — " + note : ""));
    }
    return meta;
  }

  const api = {
    MAX_ROWS: MAX_ROWS,
    MAX_COLS: MAX_COLS,
    colName: colName,
    refOf: refOf,
    labelOf: labelOf,
    numberText: numberText,
    excelDate: excelDate,
    decodeText: decodeText,
    buildSheet: buildSheet,
    openWorkbook: openWorkbook
  };

  if(root && root.App){
    root.App.formats = root.App.formats || {};
    root.App.formats.legacySheets = api;
  }
  if(typeof module === "object" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : null);
