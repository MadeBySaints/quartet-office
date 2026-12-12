(function(root){
  "use strict";

  /* Excel 97-2003 (.xls) is a BIFF8 workbook stream inside a Compound File.
     This reader keeps sheet names, cell values, cached formula results,
     merges, bold/italic/underline and date formats. Charts, pictures,
     colours and borders are counted as left behind, never invented. */

  const Cfb = (typeof module === "object" && module.exports)
    ? require("./cfb.js")
    : (root.App.formats && root.App.formats.cfb);
  const Legacy = (typeof module === "object" && module.exports)
    ? require("./legacy-sheets.js")
    : (root.App.formats && root.App.formats.legacySheets);

  const MAX_ROWS = 10000;
  const MAX_COLS = 256;
  const EOF_ERRORS = {
    0x00: "#NULL!", 0x07: "#DIV/0!", 0x0F: "#VALUE!", 0x17: "#REF!",
    0x1D: "#NAME?", 0x24: "#NUM!", 0x2A: "#N/A", 0x2B: "#GETTING_DATA"
  };
  const DATE_FORMATS = {};
  for(let id = 14; id <= 22; id++) DATE_FORMATS[id] = true;
  for(let id = 27; id <= 36; id++) DATE_FORMATS[id] = true;
  for(let id = 45; id <= 47; id++) DATE_FORMATS[id] = true;
  for(let id = 50; id <= 58; id++) DATE_FORMATS[id] = true;

  function u16(bytes, at){ return bytes[at] | (bytes[at + 1] << 8); }
  function u32(bytes, at){
    return (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
  }
  function f64(bytes, at){
    const view = new DataView(bytes.buffer, bytes.byteOffset + at, 8);
    return view.getFloat64(0, true);
  }

  function chars(bytes, at, count, wide){
    let out = "";
    for(let i = 0; i < count; i++){
      if(wide){
        out += String.fromCharCode(u16(bytes, at + i * 2));
      } else {
        out += String.fromCharCode(bytes[at + i]);
      }
    }
    return out;
  }

  function shortString(bytes, at, wide, lengthBytes){
    const count = lengthBytes === 2 ? u16(bytes, at) : bytes[at];
    const start = at + (lengthBytes === 2 ? 2 : 1) + 1;
    return { text: chars(bytes, start, count, wide), length: start - at + count * (wide ? 2 : 1) };
  }

  function parseSst(chunks){
    let ci = 0, at = 0;
    function advance(){
      while(ci < chunks.length && at >= chunks[ci].length){ ci++; at = 0; }
    }
    function byte(){
      advance();
      if(ci >= chunks.length) return 0;
      return chunks[ci][at++];
    }
    function u16r(){ const lo = byte(); return lo | (byte() << 8); }
    function u32r(){ const lo = u16r(); return (lo | (u16r() << 16)) >>> 0; }
    function skip(count){
      let left = count;
      while(left > 0){
        advance();
        if(ci >= chunks.length) return;
        const take = Math.min(left, chunks[ci].length - at);
        at += take;
        left -= take;
      }
    }
    function text(count, wide){
      let out = "";
      for(let i = 0; i < count; i++){
        if(ci < chunks.length && at >= chunks[ci].length){
          ci++;
          at = 0;
          if(ci < chunks.length){
            wide = (chunks[ci][at] & 0x01) === 1;
            at++;
          }
        }
        if(ci >= chunks.length) break;
        if(wide){
          const lo = byte(), hi = byte();
          out += String.fromCharCode(lo | (hi << 8));
        } else {
          out += String.fromCharCode(byte());
        }
      }
      return out;
    }

    const total = u32r();
    const unique = Math.min(u32r() || 0, 100000);
    const out = [];
    for(let i = 0; i < unique; i++){
      const count = u16r();
      const flags = byte();
      let runs = 0, extended = 0;
      if(flags & 0x08) runs = u16r();
      if(flags & 0x04) extended = u32r();
      out.push(text(count, (flags & 0x01) === 1));
      skip(runs * 4 + extended);
    }
    return out;
  }

  function rkValue(raw){
    let value;
    if(raw & 0x02){
      value = raw >> 2;
    } else {
      const buffer = new Uint8Array(8);
      buffer[4] = raw & 0xFC;
      buffer[5] = (raw >>> 8) & 0xFF;
      buffer[6] = (raw >>> 16) & 0xFF;
      buffer[7] = (raw >>> 24) & 0xFF;
      value = f64(buffer, 0);
    }
    if(raw & 0x01) value /= 100;
    return value;
  }

  function excelDate(serial){ return Legacy.excelDate(serial); }

  function numberText(value){ return Legacy.numberText(value); }

  function isDate(formatId, formats){
    if(DATE_FORMATS[formatId]) return true;
    const code = formats[formatId] || "";
    if(!code) return false;
    const plain = code.replace(/"[^"]*"/g, "").replace(/\[[^\]]*\]/g, "");
    return /[ymdhs]/i.test(plain) && !/[#0]/.test(plain);
  }

  function read(bytes){
    const file = Cfb.parse(bytes);
    const stream = file.stream("Workbook") || file.stream("Book");
    if(!stream || stream.length < 8) throw new Error("That file is not a readable .xls workbook.");
    if(u16(stream, 0) === 0x0809 && u16(stream, 4) < 0x0600){
      throw new Error("That is an Excel 95 workbook; save it as Excel 97-2003 first.");
    }

    const names = [];
    const sheetDefs = [];
    const sst = [];
    const formats = {};
    const fonts = [];
    const xfs = [];

    function fontAt(at){
      const flags = u16(stream, at + 2);
      const weight = u16(stream, at + 6);
      const underline = stream[at + 10];
      const name = shortString(stream, at + 14, false, 1);
      return {
        b: weight >= 700,
        i: (flags & 0x02) !== 0,
        u: underline !== 0,
        name: name.text
      };
    }

    let at = 0;
    let firstSheet = -1;
    while(at + 4 <= stream.length){
      const id = u16(stream, at);
      const length = u16(stream, at + 2);
      const from = at + 4;
      const to = Math.min(from + length, stream.length);
      if(id === 0x0809 && u16(stream, from + 2) === 0x0010){
        firstSheet = at;
        break;
      }
      if(id === 0x0085){
        const count = stream[from + 6];
        const flags = stream[from + 7];
        const name = chars(stream, from + 8, count, (flags & 0x01) === 1);
        /* Only worksheets (type 0) become grid tabs; a chart sheet is skipped. */
        if(stream[from + 5] === 0){
          names.push(name);
          sheetDefs.push({ name: name, offset: u32(stream, from) });
        }
      } else if(id === 0x002F){
        throw new Error("That .xls workbook is password protected; remove the password first.");
      } else if(id === 0x00FC){
        const chunks = [stream.subarray(from, to)];
        let cursor = to;
        while(cursor + 4 <= stream.length && u16(stream, cursor) === 0x003C){
          const nextLength = u16(stream, cursor + 2);
          chunks.push(stream.subarray(cursor + 4, Math.min(cursor + 4 + nextLength, stream.length)));
          cursor += 4 + nextLength;
        }
        Array.prototype.push.apply(sst, parseSst(chunks));
        at = cursor;
        continue;
      } else if(id === 0x041E){
        const formatId = u16(stream, from);
        const text = shortString(stream, from + 2, (stream[from + 4] & 0x01) === 1, 2);
        formats[formatId] = text.text;
      } else if(id === 0x00E0){
        xfs.push({ font: u16(stream, from), format: u16(stream, from + 2) });
      } else if(id === 0x0031){
        fonts.push(fontAt(from));
      }
      at = to;
    }
    if(firstSheet < 0) throw new Error("That .xls workbook has no worksheet.");

    function styleFor(index){
      const xf = xfs[index];
      if(!xf) return null;
      const style = {};
      const font = fonts[xf.font];
      if(font){
        if(font.b) style.b = 1;
        if(font.i) style.i = 1;
        if(font.u) style.u = 1;
      }
      if(isDate(xf.format, formats)) style.f = "date";
      return Object.keys(style).length ? style : null;
    }

    function put(sheet, row, col, value, xf, numeric){
      if(row < 0 || col < 0 || row >= MAX_ROWS || col >= MAX_COLS) return;
      if(value === "" || value == null) return;
      const ref = Legacy.refOf(row, col);
      const style = styleFor(xf);
      let text = numeric && style && style.f === "date" ? excelDate(value)
        : numeric ? numberText(value) : String(value);
      if(text === "" && numeric) text = numberText(value);
      if(text === "") return;
      sheet.cells[ref] = text;
      if(style) sheet.style[ref] = style;
    }

    function parseSheet(start, sheetName){
      const sheet = { name: sheetName, cells: {}, style: {}, merges: [] };
      const length = u16(stream, start + 2);
      let cursor = Math.min(start + 4 + length, stream.length);
      let pending = null;
      let depth = 0;
      while(cursor + 4 <= stream.length){
        const rid = u16(stream, cursor);
        const rlen = u16(stream, cursor + 2);
        const rfrom = cursor + 4;
        const rto = Math.min(rfrom + rlen, stream.length);
        if(rid === 0x0809){
          depth++;
          cursor = rto;
          continue;
        }
        if(rid === 0x000A){
          if(depth > 0){ depth--; cursor = rto; continue; }
          cursor = rto;
          break;
        }
        if(depth === 0){
          if(rid === 0x00FD){
            const row = u16(stream, rfrom), col = u16(stream, rfrom + 2), xf = u16(stream, rfrom + 4);
            const index = u32(stream, rfrom + 6);
            put(sheet, row, col, sst[index] || "", xf, false);
          } else if(rid === 0x0204){
            const row = u16(stream, rfrom), col = u16(stream, rfrom + 2), xf = u16(stream, rfrom + 4);
            const count = u16(stream, rfrom + 6);
            const wide = (stream[rfrom + 8] & 0x01) === 1;
            put(sheet, row, col, chars(stream, rfrom + 9, count, wide), xf, false);
          } else if(rid === 0x0203){
            put(sheet, u16(stream, rfrom), u16(stream, rfrom + 2), f64(stream, rfrom + 6), u16(stream, rfrom + 4), true);
          } else if(rid === 0x027E){
            put(sheet, u16(stream, rfrom), u16(stream, rfrom + 2), rkValue(u32(stream, rfrom + 6)), u16(stream, rfrom + 4), true);
          } else if(rid === 0x00BD){
            const row = u16(stream, rfrom);
            let col = u16(stream, rfrom + 2);
            const last = u16(stream, rto - 2);
            let cellAt = rfrom + 4;
            while(col <= last && cellAt + 6 <= rto - 2){
              put(sheet, row, col, rkValue(u32(stream, cellAt + 2)), u16(stream, cellAt), true);
              cellAt += 6;
              col++;
            }
          } else if(rid === 0x0006){
            const row = u16(stream, rfrom), col = u16(stream, rfrom + 2), xf = u16(stream, rfrom + 4);
            const result = rfrom + 6;
            if(u16(stream, result + 6) === 0xFFFF){
              const kind = stream[result];
              if(kind === 0){
                pending = { row: row, col: col, xf: xf };
              } else if(kind === 1){
                put(sheet, row, col, stream[result + 2] ? "TRUE" : "FALSE", xf, false);
              } else if(kind === 2){
                put(sheet, row, col, EOF_ERRORS[stream[result + 2]] || "#ERROR", xf, false);
              }
            } else {
              put(sheet, row, col, f64(stream, result), xf, true);
            }
          } else if(rid === 0x0207 && pending){
            const count = u16(stream, rfrom);
            const wide = (stream[rfrom + 2] & 0x01) === 1;
            put(sheet, pending.row, pending.col, chars(stream, rfrom + 3, count, wide), pending.xf, false);
            pending = null;
          } else if(rid === 0x0205){
            const row = u16(stream, rfrom), col = u16(stream, rfrom + 2), xf = u16(stream, rfrom + 4);
            const value = stream[rfrom + 6], isError = stream[rfrom + 7];
            put(sheet, row, col, isError ? (EOF_ERRORS[value] || "#ERROR") : (value ? "TRUE" : "FALSE"), xf, false);
          } else if(rid === 0x00E5){
            const count = u16(stream, rfrom);
            for(let i = 0; i < count && rfrom + 2 + i * 8 + 8 <= rto; i++){
              const base = rfrom + 2 + i * 8;
              const r1 = u16(stream, base), r2 = u16(stream, base + 2);
              const c1 = u16(stream, base + 4), c2 = u16(stream, base + 6);
              if(r1 >= MAX_ROWS || r2 >= MAX_ROWS || c1 >= MAX_COLS || c2 >= MAX_COLS) continue;
              sheet.merges.push(Legacy.refOf(r1, c1) + ":" + Legacy.refOf(r2, c2));
            }
          }
        }
        cursor = rto;
      }
      return { sheet: sheet, next: cursor };
    }

    const sheets = [];
    const useOffsets = sheetDefs.length && sheetDefs.every(def =>
      def.offset > 0 && def.offset + 4 <= stream.length && u16(stream, def.offset) === 0x0809);
    if(useOffsets){
      sheetDefs.forEach(def => {
        sheets.push(parseSheet(def.offset, def.name || "Sheet" + (sheets.length + 1)).sheet);
      });
    } else {
      at = firstSheet;
      let sheetIndex = 0;
      while(at + 4 <= stream.length){
        const id = u16(stream, at);
        const length = u16(stream, at + 2);
        const from = at + 4;
        const to = Math.min(from + length, stream.length);
        if(id === 0x0809 && u16(stream, from + 2) === 0x0010){
          const parsed = parseSheet(at, names[sheetIndex] || "Sheet" + (sheetIndex + 1));
          sheets.push(parsed.sheet);
          sheetIndex++;
          at = parsed.next;
          continue;
        }
        at = to;
      }
    }

    if(!sheets.length) throw new Error("That .xls workbook has no sheets this build can read.");
    return sheets;
  }

  if(root && root.App && root.App.importers){
    root.App.importers.register({
      id: "xls",
      app: "sheets",
      label: "Excel 97-2003 workbook",
      exts: ["xls"],
      run(ctx){
        const sheets = read(ctx.bytes);
        const merges = sheets.reduce((n, sheet) => n + sheet.merges.length, 0);
        return Legacy.openWorkbook(sheets, ctx.name,
          sheets.length + (sheets.length === 1 ? " sheet" : " sheets") +
          (merges ? ", " + merges + (merges === 1 ? " merge" : " merges") : "") +
          "; colours, borders, charts and pictures were not kept");
      }
    });
  }

  const api = { read: read, parseSst: parseSst, rkValue: rkValue };
  if(typeof module === "object" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : null);
