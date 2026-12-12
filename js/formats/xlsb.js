(function(root){
  "use strict";

  /* Excel binary workbooks (.xlsb) are a ZIP of binary parts. This reader
     walks the record stream for sheet names, shared strings and the common
     cell records. Styles, dates and charts are left behind; unknown records
     are skipped and counted rather than guessed. */

  const Legacy = (typeof module === "object" && module.exports)
    ? require("./legacy-sheets.js")
    : (root.App.formats && root.App.formats.legacySheets);

  const MAX_ROWS = 10000;
  const MAX_COLS = 256;

  function u16(bytes, at){ return bytes[at] | (bytes[at + 1] << 8); }
  function u32(bytes, at){
    return (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
  }
  function double(bytes, at){
    return new DataView(bytes.buffer, bytes.byteOffset + at, 8).getFloat64(0, true);
  }
  function wide(bytes, at){
    if(at + 4 > bytes.length) return { text: "", next: bytes.length };
    const count = u32(bytes, at);
    if(count === 0xFFFFFFFF) return { text: "", next: at + 4 };
    const take = Math.min(count, Math.max(0, (bytes.length - at - 4) / 2));
    let text = "";
    for(let i = 0; i < take; i++) text += String.fromCharCode(u16(bytes, at + 4 + i * 2));
    return { text: text, next: at + 4 + take * 2 };
  }

  function records(bytes, visit){
    let at = 0, unknown = 0;
    while(at + 1 < bytes.length){
      let id = bytes[at++];
      if(id & 0x80){
        if(at >= bytes.length) break;
        id = (id & 0x7F) | (bytes[at++] << 7);
      }
      let length = 0, shift = 0, byte = 0, guard = 0;
      do {
        if(at >= bytes.length) return unknown;
        byte = bytes[at++];
        length |= (byte & 0x7F) << shift;
        shift += 7;
      } while((byte & 0x80) && guard++ < 4);
      if(at + length > bytes.length) break;
      if(visit(id, at, at + length) === false) break;
      at += length;
    }
    return unknown;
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
      value = double(buffer, 0);
    }
    if(raw & 0x01) value /= 100;
    return value;
  }

  function entriesFrom(source){
    const entries = {};
    Object.keys(source || {}).forEach(name => {
      const value = source[name];
      entries[name] = value instanceof Uint8Array ? value : new Uint8Array(value || []);
    });
    return entries;
  }

  function sheetFiles(entries){
    return Object.keys(entries)
      .filter(name => /^xl\/worksheets\/sheet\d+\.bin$/i.test(name))
      .sort((a, b) => {
        const na = parseInt((/sheet(\d+)/i.exec(a) || [])[1] || "0", 10);
        const nb = parseInt((/sheet(\d+)/i.exec(b) || [])[1] || "0", 10);
        return na - nb;
      });
  }

  function read(source){
    const entries = entriesFrom(source);
    const workbook = entries["xl/workbook.bin"];
    if(!workbook) throw new Error("That file is not a readable .xlsb workbook.");

    const names = [];
    const shared = [];
    let unknown = 0;

    records(workbook, (id, from, to) => {
      if(id === 0x009C){
        const rel = wide(workbook, from + 8);
        const name = wide(workbook, rel.next);
        names.push(name.text);
      }
    });

    if(entries["xl/sharedStrings.bin"]){
      records(entries["xl/sharedStrings.bin"], (id, from, to) => {
        /* BrtSSTItem is a RichStr: one fRichStr byte before the wide string.
           Reading from `from` turned that flag into the character count. */
        if(id === 0x0013 && from < to) shared.push(wide(entries["xl/sharedStrings.bin"], from + 1).text);
      });
    }

    const files = sheetFiles(entries);
    if(!files.length) throw new Error("That .xlsb workbook has no worksheets this build can read.");

    const sheets = files.map((file, index) => {
      const sheet = Legacy.buildSheet(names[index] || "Sheet" + (index + 1));
      records(entries[file], (id, from, to) => {
        if(id < 0x0001 || id > 0x000B){
          if(id > 0x0090 && id < 0x00C0) return;
          unknown++;
          return;
        }
        if(from + 12 > to) return;
        const row = u32(entries[file], from);
        const col = u32(entries[file], from + 4);
        if(row >= MAX_ROWS || col >= MAX_COLS) return;
        const ref = Legacy.refOf(row, col);
        const valueAt = from + 12;
        if(id === 0x0002 && valueAt + 4 <= to){
          sheet.cells[ref] = Legacy.numberText(rkValue(u32(entries[file], valueAt)));
        } else if(id === 0x0003){
          sheet.cells[ref] = "#ERROR";
        } else if(id === 0x0004){
          sheet.cells[ref] = entries[file][valueAt] ? "TRUE" : "FALSE";
        } else if(id === 0x0005 && valueAt + 8 <= to){
          sheet.cells[ref] = Legacy.numberText(double(entries[file], valueAt));
        } else if(id === 0x0006){
          sheet.cells[ref] = wide(entries[file], valueAt).text;
        } else if(id === 0x0007 && valueAt + 4 <= to){
          sheet.cells[ref] = shared[u32(entries[file], valueAt)] || "";
        } else if(id === 0x0008){
          sheet.cells[ref] = wide(entries[file], valueAt).text;
        } else if(id === 0x0009 && valueAt + 8 <= to){
          sheet.cells[ref] = Legacy.numberText(double(entries[file], valueAt));
        } else if(id === 0x000A){
          sheet.cells[ref] = entries[file][valueAt] ? "TRUE" : "FALSE";
        } else if(id === 0x000B){
          sheet.cells[ref] = "#ERROR";
        }
      });
      return sheet;
    });

    return { sheets: sheets, unknown: unknown };
  }

  if(root && root.App && root.App.importers){
    root.App.importers.register({
      id: "xlsb",
      app: "sheets",
      label: "Excel binary workbook",
      exts: ["xlsb"],
      run(ctx){
        const result = read(ctx.entries);
        return Legacy.openWorkbook(result.sheets, ctx.name,
          result.sheets.length + (result.sheets.length === 1 ? " sheet" : " sheets") +
          "; styles, dates, charts and pictures were not kept");
      }
    });
  }

  const api = { read: read, rkValue: rkValue, records: records };
  if(typeof module === "object" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : null);
