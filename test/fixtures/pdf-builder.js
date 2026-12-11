"use strict";

/* Builds small but real PDFs for the tests and the committed fixtures. */

const zlib = require("node:zlib");

class Builder {
  constructor(){
    this.parts = [];
    this.size = 0;
    this.offsets = {};
    this.max = 0;
  }

  raw(buffer){
    const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    this.parts.push(bytes);
    this.size += bytes.length;
  }

  text(value){ this.raw(Buffer.from(value, "latin1")); }

  object(num, body, stream){
    this.max = Math.max(this.max, num);
    this.offsets[num] = this.size;
    const payload = stream == null ? null : Buffer.isBuffer(stream) ? stream : Buffer.from(stream);
    this.text(num + " 0 obj\n");
    this.text(payload ? body.replace("{{LEN}}", payload.length) : body);
    if(payload){
      this.text("\nstream\n");
      this.raw(payload);
      this.text("\nendstream");
    }
    this.text("\nendobj\n");
  }

  finish(root, extra){
    const start = this.size;
    this.text("xref\n0 " + (this.max + 1) + "\n");
    this.text("0000000000 65535 f \n");
    for(let num = 1; num <= this.max; num++){
      const offset = this.offsets[num] || 0;
      this.text(String(offset).padStart(10, "0") + " 00000 n \n");
    }
    this.text("trailer\n<< /Size " + (this.max + 1) + " /Root " + root + " 0 R " + (extra || "") + ">>\n");
    this.text("startxref\n" + start + "\n%%EOF\n");
    return Buffer.concat(this.parts);
  }
}

function streamObject(builder, num, dict, data, compress){
  const body = compress ? zlib.deflateSync(Buffer.from(data)) : Buffer.from(data);
  builder.object(num, dict + " /Filter /FlateDecode /Length {{LEN}} >>", body);
}

function textPage(content, options){
  options = options || {};
  const builder = new Builder();
  builder.text("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  builder.object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  builder.object(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  builder.object(3, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] " +
    "/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>");
  builder.object(4, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  streamObject(builder, 5, "<<", content, true);
  return builder.finish(1, options.trailer || "");
}

function imagePage(options){
  options = options || {};
  const builder = new Builder();
  const jpeg = options.jpeg || false;
  builder.text("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  builder.object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  builder.object(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  builder.object(3, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] " +
    "/Resources << /XObject << /Im1 4 0 R >> >> /Contents 5 0 R >>");
  if(jpeg){
    builder.object(4, "<< /Type /XObject /Subtype /Image /Width 16 /Height 16 " +
      "/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length {{LEN}} >>",
    Buffer.from(options.jpegBytes || tinyJpeg(), "base64"));
  } else {
    const rgb = Buffer.from([255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255]);
    streamObject(builder, 4, "<< /Type /XObject /Subtype /Image /Width 2 /Height 2 " +
      "/ColorSpace /DeviceRGB /BitsPerComponent 8", rgb, true);
  }
  streamObject(builder, 5, "<<",
    "q 120 0 0 120 180 500 cm /Im1 Do Q\n", true);
  return builder.finish(1);
}

function xrefStreamPage(){
  const builder = new Builder();
  builder.text("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  builder.object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  builder.object(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  builder.object(3, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] " +
    "/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>");
  builder.object(4, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  streamObject(builder, 5, "<<", "BT /F1 20 Tf 50 780 Td (Xref stream) Tj ET\n", true);

  const xrefNum = 6;
  const xrefOffset = builder.size;
  const entries = Buffer.alloc((xrefNum + 1) * 7);
  const write = (num, type, offset, gen) => {
    const at = num * 7;
    entries[at] = type;
    entries.writeUInt32BE(offset >>> 0, at + 1);
    entries.writeUInt16BE(gen, at + 5);
  };
  write(0, 0, 0, 65535);
  for(let num = 1; num <= 5; num++) write(num, 1, builder.offsets[num], 0);
  write(xrefNum, 1, xrefOffset, 0);
  const compressed = zlib.deflateSync(entries);
  builder.object(xrefNum, "<< /Type /XRef /Size " + (xrefNum + 1) + " /Root 1 0 R " +
    "/W [1 4 2] /Index [0 " + (xrefNum + 1) + "] /Filter /FlateDecode /Length {{LEN}} >>", compressed);
  builder.text("startxref\n" + xrefOffset + "\n%%EOF\n");
  return Buffer.concat(builder.parts);
}

function objectStreamPage(){
  const builder = new Builder();
  builder.text("%PDF-1.5\n%\xE2\xE3\xCF\xD3\n");
  const content = Buffer.from("BT /F1 18 Tf 72 720 Td (Object stream) Tj ET\n", "latin1");
  builder.object(5, "<< /Filter /FlateDecode /Length {{LEN}} >>", zlib.deflateSync(content));
  const contentOffset = builder.offsets[5];

  const objects = [
    [1, "<< /Type /Catalog /Pages 2 0 R >>"],
    [2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>"],
    [3, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] " +
      "/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>"],
    [4, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
  ];
  let bodies = "";
  const pairs = [];
  objects.forEach(item => {
    pairs.push(item[0] + " " + bodies.length);
    bodies += item[1] + "\n";
  });
  const headerText = pairs.join(" ") + " ";
  const objStmOffset = builder.size;
  builder.object(6, "<< /Type /ObjStm /N " + objects.length + " /First " + headerText.length +
    " /Filter /FlateDecode /Length {{LEN}} >>", zlib.deflateSync(Buffer.from(headerText + bodies, "latin1")));

  const xrefOffset = builder.size;
  const entries = Buffer.alloc(8 * 7);
  const write = (num, type, offset, gen) => {
    const at = num * 7;
    entries[at] = type;
    entries.writeUInt32BE(offset >>> 0, at + 1);
    entries.writeUInt16BE(gen, at + 5);
  };
  write(0, 0, 0, 65535);
  objects.forEach(item => write(item[0], 2, 6, item[0] - 1));
  write(5, 1, contentOffset, 0);
  write(6, 1, objStmOffset, 0);
  write(7, 1, xrefOffset, 0);
  builder.object(7, "<< /Type /XRef /Size 8 /Root 1 0 R /W [1 4 2] /Index [0 8] " +
    "/Filter /FlateDecode /Length {{LEN}} >>", zlib.deflateSync(entries));
  builder.text("startxref\n" + xrefOffset + "\n%%EOF\n");
  return Buffer.concat(builder.parts);
}

function encryptedPage(){
  const builder = new Builder();
  builder.text("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  builder.object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  builder.object(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  builder.object(3, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 5 0 R >>");
  builder.object(4, "<< /Filter /Standard /V 1 /R 2 >>");
  streamObject(builder, 5, "<<", "BT /F1 12 Tf 72 720 Td (Secret) Tj ET\n", true);
  return builder.finish(1, "/Encrypt 4 0 R ");
}

function tinyJpeg(){
  /* A real 1 × 1 white JPEG; the dictionary says 16 × 16, which is enough to
     prove the DCT pass-through and its placement. */
  return "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABBQJ//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAwEBPwF//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAgEBPwF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAGPwJ//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPyF//9oADAMBAAIAAwAAABD/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAEDAQE/EB//xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAECAQE/EB//xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAE/EB//2Q==";
}

module.exports = { Builder, textPage, imagePage, xrefStreamPage, objectStreamPage, encryptedPage };
