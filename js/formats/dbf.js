(function(root){
  "use strict";

  /* dBase III/IV (.dbf): a fixed header, fixed field descriptors and fixed
     records. Field names become the first row; memos, indexes and formatting
     are not kept. */

  const Legacy = (typeof module === "object" && module.exports)
    ? require("./legacy-sheets.js")
    : (root.App.formats && root.App.formats.legacySheets);

  const MAX_ROWS = 10000;

  function u16(bytes, at){ return bytes[at] | (bytes[at + 1] << 8); }
  function u32(bytes, at){
    return (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
  }
  function i32(bytes, at){
    return (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24));
  }

  function text(bytes, at, length, encoding){
    return Legacy.decodeText(bytes.subarray(at, at + length), encoding || "windows-1252");
  }

  function fieldValue(field, raw){
    const trimmed = text(raw, 0, raw.length);
    if(field.type === "N" || field.type === "F"){
      const clean = trimmed.trim();
      if(!clean) return "";
      const number = Number(clean);
      return isFinite(number) ? Legacy.numberText(number) : clean;
    }
    if(field.type === "L"){
      const flag = trimmed.trim().toUpperCase();
      if(flag === "T" || flag === "Y") return "TRUE";
      if(flag === "F" || flag === "N") return "FALSE";
      return "";
    }
    if(field.type === "D"){
      const date = trimmed.trim();
      return /^\d{8}$/.test(date) ? date.slice(0, 4) + "-" + date.slice(4, 6) + "-" + date.slice(6, 8) : date;
    }
    if(field.type === "I" && raw.length >= 2){
      const value = raw[0] | (raw[1] << 8);
      return Legacy.numberText(value & 0x8000 ? value - 0x10000 : value);
    }
    if(field.type === "Y" && raw.length >= 8){
      const low = u32(raw, 0), high = i32(raw, 4);
      return Legacy.numberText((low + high * 0x100000000) / 10000);
    }
    if(field.type === "B" && raw.length >= 8){
      const value = new DataView(raw.buffer, raw.byteOffset, 8).getFloat64(0, true);
      return Legacy.numberText(value);
    }
    if(field.type === "M" || field.type === "G" || field.type === "P") return "";
    return trimmed.replace(/\0+$/, "").trim();
  }

  function read(bytes){
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    if(data.length < 32) throw new Error("That file is not a readable .dbf table.");
    const count = u32(data, 4);
    const headerLength = u16(data, 8);
    const recordLength = u16(data, 10);
    if(headerLength < 33 || recordLength < 2 || headerLength > data.length){
      throw new Error("That .dbf table has no readable header.");
    }
    const fields = [];
    let at = 32;
    while(at + 32 <= headerLength && data[at] !== 0x0D){
      let name = text(data, at, 11, "utf-8").replace(/\0.*$/, "").trim();
      if(!name) name = "Field" + (fields.length + 1);
      fields.push({
        name: name,
        type: String.fromCharCode(data[at + 11]).toUpperCase(),
        length: data[at + 16],
        decimals: data[at + 17]
      });
      at += 32;
    }
    if(!fields.length) throw new Error("That .dbf table has no fields.");

    const cells = {};
    fields.forEach((field, col) => { cells[Legacy.refOf(0, col)] = field.name; });

    let row = 1;
    for(let index = 0; index < count && row < MAX_ROWS; index++){
      const start = headerLength + index * recordLength;
      if(start + recordLength > data.length) break;
      if(data[start] === 0x2A) continue;
      let cursor = start + 1;
      fields.forEach((field, col) => {
        const raw = data.subarray(cursor, cursor + field.length);
        cursor += field.length;
        const value = fieldValue(field, raw);
        if(value !== "") cells[Legacy.refOf(row, col)] = value;
      });
      row++;
    }

    return [Legacy.buildSheet("Sheet1", cells, {}, [])];
  }

  if(root && root.App && root.App.importers){
    root.App.importers.register({
      id: "dbf",
      app: "sheets",
      label: "dBase table",
      exts: ["dbf"],
      run(ctx){
        const sheets = read(ctx.bytes);
        return Legacy.openWorkbook(sheets, ctx.name,
          "field names became the first row; memos, indexes and formatting were not kept");
      }
    });
  }

  const api = { read: read };
  if(typeof module === "object" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : null);
