(function(root){
  "use strict";

  /* Lotus 1-2-3 (.wk1): short records with 1-based row and column numbers.
     Values and cached formula results are kept; formats, ranges and charts
     are not. */

  const Legacy = (typeof module === "object" && module.exports)
    ? require("./legacy-sheets.js")
    : (root.App.formats && root.App.formats.legacySheets);

  const MAX_ROWS = 10000;
  const MAX_COLS = 256;

  function u16(bytes, at){ return bytes[at] | (bytes[at + 1] << 8); }
  function f64(bytes, at){
    return new DataView(bytes.buffer, bytes.byteOffset + at, 8).getFloat64(0, true);
  }

  function read(bytes){
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    const cells = {};
    let at = 0;
    while(at + 4 <= data.length){
      const id = u16(data, at);
      const length = u16(data, at + 2);
      const from = at + 4;
      const to = Math.min(from + length, data.length);
      if(id === 0x0001) break;
      const row = u16(data, from) - 1;
      const col = u16(data, from + 2) - 1;
      if(row >= 0 && col >= 0 && row < MAX_ROWS && col < MAX_COLS){
        const ref = Legacy.refOf(row, col);
        if(id === 0x000D && from + 6 <= to){
          const raw = u16(data, from + 4);
          cells[ref] = Legacy.numberText(raw & 0x8000 ? raw - 0x10000 : raw);
        } else if(id === 0x000E && from + 12 <= to){
          cells[ref] = Legacy.numberText(f64(data, from + 4));
        } else if(id === 0x000F && from + 5 <= to){
          const start = from + 5;
          let end = start;
          while(end < to && data[end] !== 0) end++;
          const value = Legacy.decodeText(data.subarray(start, end)).replace(/\0+$/, "");
          if(value !== "") cells[ref] = value;
        } else if(id === 0x0010 && from + 12 <= to){
          cells[ref] = Legacy.numberText(f64(data, from + 4));
        }
      }
      at = to;
    }
    return [Legacy.buildSheet("Sheet1", cells, {}, [])];
  }

  if(root && root.App && root.App.importers){
    root.App.importers.register({
      id: "wk1",
      app: "sheets",
      label: "Lotus 1-2-3 worksheet",
      exts: ["wk1"],
      run(ctx){
        const sheets = read(ctx.bytes);
        return Legacy.openWorkbook(sheets, ctx.name,
          "values and cached formula results; formats, ranges and charts were not kept");
      }
    });
  }

  const api = { read: read };
  if(typeof module === "object" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : null);
