"use strict";

/* Builds the small but real legacy workbooks under test/fixtures/.
   Run: node test/fixtures/build-legacy-sheets.js */

const fs = require("node:fs");
const path = require("node:path");
const Zip = require("../../js/zip.js");

const OUT = __dirname;
const END = 0xFFFFFFFE;

function write(name, bytes){
  fs.writeFileSync(path.join(OUT, name), bytes);
}

/* ------------------------------------------------------------ CFB (.xls) */

const SECTOR = 512;

function put16(bytes, at, value){ bytes[at] = value & 0xFF; bytes[at + 1] = (value >>> 8) & 0xFF; }
function put32(bytes, at, value){
  bytes[at] = value & 0xFF; bytes[at + 1] = (value >>> 8) & 0xFF;
  bytes[at + 2] = (value >>> 16) & 0xFF; bytes[at + 3] = (value >>> 24) & 0xFF;
}

function dirEntry(bytes, at, name, type, start, size){
  for(let i = 0; i < name.length; i++) put16(bytes, at + i * 2, name.charCodeAt(i));
  put16(bytes, at + 64, (name.length + 1) * 2);
  bytes[at + 66] = type;
  put32(bytes, at + 68, 0xFFFFFFFF);
  put32(bytes, at + 72, 0xFFFFFFFF);
  put32(bytes, at + 76, 0xFFFFFFFF);
  put32(bytes, at + 116, start);
  put32(bytes, at + 120, size);
  put32(bytes, at + 124, 0);
}

function compound(streamName, data){
  const dataSectors = Math.max(1, Math.ceil(data.length / SECTOR));
  const bytes = new Uint8Array(SECTOR * (1 + 2 + dataSectors));
  [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1].forEach((value, i) => { bytes[i] = value; });
  put16(bytes, 24, 0x003E);          // minor version
  put16(bytes, 26, 3);               // major version
  put16(bytes, 28, 0xFFFE);          // little endian
  put16(bytes, 30, 9);               // 512-byte sectors
  put16(bytes, 32, 6);               // 64-byte mini sectors
  put32(bytes, 44, 1);               // one FAT sector
  put32(bytes, 48, 1);               // directory starts in sector 1
  put32(bytes, 56, 0);               // every stream uses the FAT in this fixture
  put32(bytes, 60, END);
  put32(bytes, 64, 0);
  put32(bytes, 68, END);
  put32(bytes, 72, 0);
  put32(bytes, 76, 0);               // FAT is sector 0

  put32(bytes, SECTOR, 0xFFFFFFFD);  // sector 0: FAT
  put32(bytes, SECTOR + 4, END);     // sector 1: directory
  for(let i = 0; i < dataSectors; i++){
    put32(bytes, SECTOR + 8 + i * 4, i === dataSectors - 1 ? END : 2 + i + 1);
  }
  for(let i = 2 + dataSectors; i < SECTOR / 4; i++){
    put32(bytes, SECTOR + i * 4, 0xFFFFFFFF);
  }

  dirEntry(bytes, SECTOR * 2, "Root Entry", 5, END, 0);
  dirEntry(bytes, SECTOR * 2 + 128, streamName, 2, 2, data.length);

  bytes.set(data.subarray(0, data.length), SECTOR * 3);
  return bytes;
}

/* --------------------------------------------------------------- BIFF8 */

function u16bytes(value){ return [value & 0xFF, (value >>> 8) & 0xFF]; }
function u32bytes(value){ return [value & 0xFF, (value >>> 8) & 0xFF, (value >>> 16) & 0xFF, (value >>> 24) & 0xFF]; }
function doubleBytes(value){
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setFloat64(0, value, true);
  return Array.from(bytes);
}
function record(id, payload){
  const body = payload || [];
  return u16bytes(id).concat(u16bytes(body.length), body);
}
function bytes8(text){
  return [text.length].concat(Array.from(text, ch => ch.charCodeAt(0) & 0xFF));
}
function unicode16(text){
  /* XLUnicodeString with fHighByte = 0: one byte per character. */
  const out = u16bytes(text.length);
  out.push(0);
  Array.from(text).forEach(ch => { out.push(ch.charCodeAt(0) & 0xFF); });
  return out;
}
function bof(kind){ return record(0x0809, u16bytes(0x0600).concat(u16bytes(kind), u16bytes(0x0DBB), u16bytes(0x07CC), u32bytes(0), u32bytes(0))); }
function eof(){ return record(0x000A, []); }
function font(bold){
  return record(0x0031, u16bytes(200).concat(u16bytes(0), u16bytes(0x7FFF),
    u16bytes(bold ? 700 : 400), u16bytes(0), [0, 0, 0, 0], bytes8("Arial")));
}
function xf(fontIndex, formatIndex){
  return record(0x00E0, u16bytes(fontIndex).concat(u16bytes(formatIndex), new Array(16).fill(0)));
}
function formatRecord(id, code){ return record(0x041E, u16bytes(id).concat(unicode16(code))); }
function boundSheet(name){
  return record(0x0085, u32bytes(0).concat(u16bytes(0), [name.length, 0],
    Array.from(name, ch => ch.charCodeAt(0) & 0xFF)));
}
function sst(strings){
  const payload = u32bytes(strings.length).concat(u32bytes(strings.length));
  strings.forEach(text => { payload.push.apply(payload, unicode16(text)); });
  return record(0x00FC, payload);
}
function labelSst(row, col, xfIndex, index){
  return record(0x00FD, u16bytes(row).concat(u16bytes(col), u16bytes(xfIndex), u32bytes(index)));
}
function label(row, col, xfIndex, text){
  return record(0x0204, u16bytes(row).concat(u16bytes(col), u16bytes(xfIndex), unicode16(text)));
}
function number(row, col, xfIndex, value){
  return record(0x0203, u16bytes(row).concat(u16bytes(col), u16bytes(xfIndex), doubleBytes(value)));
}
function rk(row, col, xfIndex, value){
  return record(0x027E, u16bytes(row).concat(u16bytes(col), u16bytes(xfIndex), u32bytes(((value << 2) | 2) >>> 0)));
}
function mulrk(row, firstCol, values){
  const payload = u16bytes(row).concat(u16bytes(firstCol));
  values.forEach(value => { payload.push.apply(payload, u16bytes(0)); payload.push.apply(payload, u32bytes(((value << 2) | 2) >>> 0)); });
  payload.push.apply(payload, u16bytes(firstCol + values.length - 1));
  return record(0x00BD, payload);
}
function formula(row, col, xfIndex, value, rpn){
  const tokens = rpn || [];
  return record(0x0006, u16bytes(row).concat(u16bytes(col), u16bytes(xfIndex),
    doubleBytes(value), u16bytes(0), u32bytes(0), u16bytes(tokens.length), tokens));
}
function merge(r1, r2, c1, c2){
  return record(0x00E5, u16bytes(1).concat(u16bytes(r1), u16bytes(r2), u16bytes(c1), u16bytes(c2)));
}

function biffWorkbook(){
  const strings = ["Item", "Total", "Alpha", "Beta", "First half", "Hello"];
  const globals = [].concat(
    bof(0x0005),
    font(false),
    font(true),
    formatRecord(165, "yyyy-mm-dd"),
    xf(0, 0),
    xf(1, 0),
    xf(0, 165),
    boundSheet("Budget"),
    boundSheet("Notes"),
    sst(strings),
    eof(),
    bof(0x0010),
    labelSst(0, 0, 0, 0),
    labelSst(0, 1, 0, 1),
    labelSst(1, 0, 0, 2),
    number(1, 1, 1, 7),
    labelSst(2, 0, 0, 3),
    number(2, 1, 1, 8),
    number(1, 3, 2, 45292),
    /* =SUM(B2:B3): ptgArea (0x45) then ptgFuncVar (0x42, 1 arg, SUM=4). */
    formula(3, 2, 0, 15, [0x45, 1, 0, 2, 0, 1, 0, 1, 0, 0x42, 1, 4, 0]),
    labelSst(4, 0, 0, 4),
    merge(4, 4, 0, 1),
    eof(),
    bof(0x0010),
    label(0, 0, 0, "Hello"),
    eof()
  );
  const stream = Uint8Array.from(globals);
  /* Backfill each BOUNDSHEET with the real stream offset of its worksheet,
     as Excel does, so the reader's offset path is exercised too. */
  let at = 0, bounds = [], sheets = 0;
  while(at + 4 <= stream.length){
    const id = stream[at] | (stream[at + 1] << 8);
    const length = stream[at + 2] | (stream[at + 3] << 8);
    if(id === 0x0085) bounds.push(at + 4);
    if(id === 0x0809 && (stream[at + 6] | (stream[at + 7] << 8)) === 0x0010){
      if(bounds[sheets] != null) put32(stream, bounds[sheets], at);
      sheets++;
    }
    at += 4 + length;
  }
  return stream;
}

/* --------------------------------------------------------------- XLSB */

function recordB(id, payload){
  const head = [];
  if(id < 0x80){
    head.push(id);
  } else {
    head.push((id & 0x7F) | 0x80, (id >>> 7) & 0x7F);
  }
  let length = (payload || []).length;
  do {
    let byte = length & 0x7F;
    length >>>= 7;
    if(length) byte |= 0x80;
    head.push(byte);
  } while(length);
  return Uint8Array.from(head.concat(Array.from(payload || [])));
}
function wide(text){
  const out = u32bytes(text.length);
  Array.from(text).forEach(ch => out.push(ch.charCodeAt(0) & 0xFF, (ch.charCodeAt(0) >>> 8) & 0xFF));
  return out;
}
function bundle(name, tabId){
  return recordB(0x009C, u32bytes(0).concat(u32bytes(tabId), u32bytes(0xFFFFFFFF), wide(name)));
}
function cell(id, row, col, value){
  const payload = u32bytes(row).concat(u32bytes(col), u32bytes(0));
  if(id === 0x0005 || id === 0x0009){
    payload.push.apply(payload, doubleBytes(typeof value === "number" ? value : 0));
  } else if(id === 0x0002){
    payload.push.apply(payload, u32bytes(((value << 2) | 2) >>> 0));
  } else if(id === 0x0004 || id === 0x000B){
    payload.push(value ? 1 : 0);
  } else if(id === 0x0007){
    payload.push.apply(payload, u32bytes(value));
  } else if(id === 0x0006){
    payload.push.apply(payload, wide(String(value)));
  }
  return recordB(id, payload);
}

function xlsbWorkbook(){
  const workbook = [].concat(
    Array.from(recordB(0x0083, [])),
    Array.from(recordB(0x008F, [])),
    Array.from(bundle("Budget", 1)),
    Array.from(bundle("Notes", 2)),
    Array.from(recordB(0x0090, [])),
    Array.from(recordB(0x0084, []))
  );
  const shared = [].concat(
    Array.from(recordB(0x009F, u32bytes(3).concat(u32bytes(3)))),
    /* BrtSSTItem is a RichStr: the fRichStr flag byte comes first. */
    Array.from(recordB(0x0013, [0].concat(wide("Item")))),
    Array.from(recordB(0x0013, [0].concat(wide("Alpha")))),
    Array.from(recordB(0x0013, [0].concat(wide("Hello")))),
    Array.from(recordB(0x00A0, []))
  );
  const sheet1 = [].concat(
    Array.from(recordB(0x0000, u32bytes(0))),
    Array.from(cell(0x0007, 0, 0, 0)),
    Array.from(cell(0x0007, 0, 1, 1)),
    Array.from(cell(0x0005, 1, 1, 7)),
    Array.from(cell(0x0002, 2, 1, 8)),
    Array.from(cell(0x0004, 3, 0, 1)),
    Array.from(cell(0x0006, 3, 1, "Text")),
    Array.from(cell(0x0009, 4, 2, 15))
  );
  const sheet2 = [].concat(Array.from(cell(0x0007, 0, 0, 2)));
  return Zip.build([
    { name: "xl/workbook.bin", data: Uint8Array.from(workbook) },
    { name: "xl/sharedStrings.bin", data: Uint8Array.from(shared) },
    { name: "xl/worksheets/sheet1.bin", data: Uint8Array.from(sheet1) },
    { name: "xl/worksheets/sheet2.bin", data: Uint8Array.from(sheet2) }
  ]);
}

/* --------------------------------------------------------------- DBF */

function dbf(){
  const fields = [
    { name: "ITEM", type: "C", length: 10 },
    { name: "TOTAL", type: "N", length: 8 },
    { name: "DATE", type: "D", length: 8 },
    { name: "ACTIVE", type: "L", length: 1 }
  ];
  const headerLength = 32 + fields.length * 32 + 1;
  const recordLength = 1 + fields.reduce((sum, field) => sum + field.length, 0);
  const rows = [
    ["Alpha", "7", "20240101", "T"],
    ["Beta", "8", "20240201", "F"],
    ["Alpha, Inc", "9", "", "?"]
  ];
  const bytes = new Uint8Array(headerLength + rows.length * recordLength + 1);
  bytes[0] = 0x03;
  bytes[1] = 124; bytes[2] = 1; bytes[3] = 2;
  put32(bytes, 4, rows.length);
  put16(bytes, 8, headerLength);
  put16(bytes, 10, recordLength);
  fields.forEach((field, index) => {
    const at = 32 + index * 32;
    for(let i = 0; i < field.name.length; i++) bytes[at + i] = field.name.charCodeAt(i);
    bytes[at + 11] = field.type.charCodeAt(0);
    bytes[at + 16] = field.length;
    bytes[at + 17] = 0;
  });
  bytes[headerLength - 1] = 0x0D;
  let at = headerLength;
  rows.forEach(row => {
    bytes[at++] = 0x20;
    fields.forEach((field, index) => {
      const value = String(row[index] || "");
      for(let i = 0; i < field.length; i++) bytes[at + i] = 0x20;
      for(let i = 0; i < value.length && i < field.length; i++) bytes[at + i] = value.charCodeAt(i);
      at += field.length;
    });
  });
  bytes[bytes.length - 1] = 0x1A;
  return bytes;
}

/* --------------------------------------------------------------- WK1 */

function wk1(){
  const out = [];
  out.push.apply(out, record(0x0000, u16bytes(0x0404)));
  const number = (row, col, value) => record(0x000E, u16bytes(row).concat(u16bytes(col), doubleBytes(value)));
  const label = (row, col, text) => record(0x000F, u16bytes(row).concat(u16bytes(col), [0x27], Array.from(text, ch => ch.charCodeAt(0)), [0]));
  out.push.apply(out, number(1, 1, 42));
  out.push.apply(out, label(2, 1, "Hello"));
  out.push.apply(out, record(0x0010, u16bytes(3).concat(u16bytes(1), doubleBytes(99))));
  out.push.apply(out, record(0x0001, []));
  return Uint8Array.from(out);
}

/* --------------------------------------------------------------- files */

function slk(){
  return [
    "ID;PWXL;N;E",
    "C;X1;Y1;K\"Item\"",
    "C;X2;Y1;K\"Total\"",
    "C;X1;Y2;K\"Alpha\"",
    "C;X2;Y2;K7",
    "C;X1;Y3;K\"Beta\"",
    "C;X2;Y3;K8",
    "C;X1;Y4;K\"Semi; colon\"",
    "E"
  ].join("\r\n") + "\r\n";
}

write("sample.xls", compound("Workbook", biffWorkbook()));
write("sample.xlsb", xlsbWorkbook());
write("sample.dbf", dbf());
write("sample.wk1", wk1());
write("sample.slk", slk());

["sample.xls", "sample.xlsb", "sample.dbf", "sample.wk1", "sample.slk"].forEach(name => {
  console.log(name, fs.statSync(path.join(OUT, name)).size + " bytes");
});
