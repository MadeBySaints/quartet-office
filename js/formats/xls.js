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

    function put(sheet, row, col, value, xf, numeric, formula){
      if(row < 0 || col < 0 || row >= MAX_ROWS || col >= MAX_COLS) return;
      if(value === "" && !formula) return;
      if(value == null && !formula) return;
      const ref = Legacy.refOf(row, col);
      const style = styleFor(xf);
      let text = numeric && style && style.f === "date" ? excelDate(value)
        : numeric ? numberText(value) : String(value);
      if(text === "" && numeric) text = numberText(value);
      if(text === "" && !formula) return;
      sheet.cells[ref] = formula || text;
      if(style) sheet.style[ref] = style;
    }

    /* BIFF8 stores a formula as RPN tokens (rgce), not as source text. Decode
       the tokens Quartet's formula engine can represent; an unknown token or
       function returns null, and the caller keeps the cached value instead of
       inventing a formula. */
    function formulaTextAt(at, length){
      let p = at;
      const end = Math.min(at + length, stream.length);
      const stack = [];
      const refText = (row, col) => {
        const colAbs = (col & 0x4000) === 0, rowAbs = (col & 0x8000) === 0;
        return (colAbs ? "$" : "") + Legacy.colName(col & 0x3FFF) + (rowAbs ? "$" : "") + (row + 1);
      };
      const pop = count => {
        if(stack.length < count) return null;
        return stack.splice(stack.length - count, count);
      };
      while(p < end){
        const token = stream[p++];
        /* Value/array/reference classes set bits 5-6 on the same base token
           (ptgRef is 0x24, 0x44 or 0x64). Fold those variants back. */
        const kind = token >= 0x20 ? ((token & 0x1F) | 0x20) : token;
        if(kind >= 0x08 && kind <= 0x0E){
          const pair = pop(2); if(!pair) return null;
          stack.push("(" + pair[0] + BIFF_OPS_TEXT[kind] + pair[1] + ")");
        } else if(kind === 0x03 || kind === 0x04 || kind === 0x05 || kind === 0x06 || kind === 0x07){
          const pair = pop(2); if(!pair) return null;
          stack.push("(" + pair[0] + BIFF_OPS_TEXT[kind] + pair[1] + ")");
        } else if(kind === 0x12){
          const one = pop(1); if(!one) return null; stack.push("+" + one[0]);
        } else if(kind === 0x13){
          const one = pop(1); if(!one) return null; stack.push("-" + one[0]);
        } else if(kind === 0x14){
          const one = pop(1); if(!one) return null; stack.push(one[0] + "%");
        } else if(kind === 0x15){
          const one = pop(1); if(!one) return null; stack.push("(" + one[0] + ")");
        } else if(kind === 0x16){
          stack.push("");
        } else if(kind === 0x17){
          if(p + 1 >= end) return null;
          const count = stream[p++], flags = stream[p++];
          const wide = (flags & 1) === 1;
          const charBytes = count * (wide ? 2 : 1);
          if(p + charBytes > end) return null;
          let text = "";
          for(let i = 0; i < count; i++) text += String.fromCharCode(wide ? u16(stream, p + i * 2) : stream[p + i]);
          p += charBytes;
          stack.push('"' + text.replace(/"/g, '""') + '"');
        } else if(kind === 0x19){
          p += 4;
        } else if(kind === 0x1C){
          if(p >= end) return null;
          stack.push(EOF_ERRORS[stream[p++]] || "#ERROR");
        } else if(kind === 0x1D){
          if(p >= end) return null;
          stack.push(stream[p++] ? "TRUE" : "FALSE");
        } else if(kind === 0x1E){
          if(p + 2 > end) return null;
          stack.push(String(u16(stream, p))); p += 2;
        } else if(kind === 0x1F){
          if(p + 8 > end) return null;
          stack.push(numberText(f64(stream, p))); p += 8;
        } else if(kind === 0x20){
          p += 7;
        } else if(kind === 0x21){
          if(p + 2 > end) return null;
          const name = BIFF_FUNCTION_NAMES[u16(stream, p) & 0x7FFF]; p += 2;
          const arity = name && BIFF_ARITY[name];
          if(arity == null) return null;
          const args = pop(arity); if(!args) return null;
          stack.push(name + "(" + args.join(",") + ")");
        } else if(kind === 0x22){
          if(p + 3 > end) return null;
          const argc = stream[p++];
          const name = BIFF_FUNCTION_NAMES[u16(stream, p) & 0x7FFF]; p += 2;
          if(!name) return null;
          const args = pop(argc); if(!args) return null;
          stack.push(name + "(" + args.join(",") + ")");
        } else if(kind === 0x24){
          if(p + 4 > end) return null;
          const row = u16(stream, p), col = u16(stream, p + 2); p += 4;
          stack.push(refText(row, col));
        } else if(kind === 0x25){
          if(p + 8 > end) return null;
          const r1 = u16(stream, p), r2 = u16(stream, p + 2);
          const c1 = u16(stream, p + 4), c2 = u16(stream, p + 6); p += 8;
          stack.push(refText(r1, c1) + ":" + refText(r2, c2));
        } else {
          return null;
        }
      }
      if(stack.length !== 1 || !stack[0]) return null;
      let text = stack[0];
      if(text.charAt(0) === "(" && text.charAt(text.length - 1) === ")"){
        let depth = 0, wraps = true;
        for(let i = 0; i < text.length; i++){
          if(text[i] === "(") depth++;
          else if(text[i] === ")" && --depth === 0 && i < text.length - 1){ wraps = false; break; }
        }
        if(wraps) text = text.slice(1, -1);
      }
      return "=" + text;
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
            const cce = u16(stream, rfrom + 20);
            const formula = cce ? formulaTextAt(rfrom + 22, cce) : null;
            if(u16(stream, result + 6) === 0xFFFF){
              const kind = stream[result];
              if(kind === 0){
                pending = { row: row, col: col, xf: xf, formula: formula };
              } else if(kind === 1){
                put(sheet, row, col, stream[result + 2] ? "TRUE" : "FALSE", xf, false, formula);
              } else if(kind === 2){
                put(sheet, row, col, EOF_ERRORS[stream[result + 2]] || "#ERROR", xf, false, formula);
              }
            } else {
              put(sheet, row, col, f64(stream, result), xf, true, formula);
            }
          } else if(rid === 0x0207 && pending){
            const count = u16(stream, rfrom);
            const wide = (stream[rfrom + 2] & 0x01) === 1;
            put(sheet, pending.row, pending.col, chars(stream, rfrom + 3, count, wide), pending.xf, false, pending.formula);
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

  const BIFF_OPS_TEXT = { 0x03: "+", 0x04: "-", 0x05: "*", 0x06: "/", 0x07: "^", 0x08: "&",
    0x09: "<", 0x0A: "<=", 0x0B: "=", 0x0C: ">=", 0x0D: ">", 0x0E: "<>" };
  const BIFF_FUNCTION_NAMES = { 0: "COUNT", 1: "IF", 4: "SUM", 5: "AVERAGE", 6: "MIN", 7: "MAX",
    20: "SQRT", 21: "EXP", 22: "LN", 23: "LOG10", 24: "ABS", 25: "INT", 26: "SIGN", 27: "ROUND",
    31: "MID", 32: "LEN", 33: "VALUE", 34: "TRUE", 35: "FALSE", 36: "AND", 37: "OR", 38: "NOT",
    39: "MOD", 65: "DATE", 67: "DAY", 68: "MONTH", 69: "YEAR", 109: "LOG", 112: "LOWER",
    113: "UPPER", 115: "LEFT", 116: "RIGHT", 118: "TRIM", 169: "COUNTA", 183: "PRODUCT",
    212: "ROUNDUP", 213: "ROUNDDOWN", 227: "MEDIAN", 228: "SUMPRODUCT", 336: "CONCATENATE",
    337: "POWER", 345: "SUMIF", 346: "COUNTIF", 347: "COUNTBLANK", 410: "AVERAGEIF" };
  const BIFF_ARITY = { COUNT: 0, IF: 3, SUM: 0, AVERAGE: 0, MIN: 0, MAX: 0, SQRT: 1, EXP: 1,
    LN: 1, LOG10: 1, ABS: 1, INT: 1, SIGN: 1, ROUND: 2, MID: 3, LEN: 1, VALUE: 1, TRUE: 0,
    FALSE: 0, AND: 0, OR: 0, NOT: 1, MOD: 2, DATE: 3, DAY: 1, MONTH: 1, YEAR: 1, LOG: 2,
    LOWER: 1, UPPER: 1, LEFT: 2, RIGHT: 2, TRIM: 1, COUNTA: 0, PRODUCT: 0, ROUNDUP: 2,
    ROUNDDOWN: 2, MEDIAN: 0, SUMPRODUCT: 0, CONCATENATE: 0, POWER: 2, SUMIF: 3, COUNTIF: 2,
    COUNTBLANK: 1, AVERAGEIF: 3 };

  const api = { read: read, parseSst: parseSst, rkValue: rkValue };
  if(typeof module === "object" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : null);
