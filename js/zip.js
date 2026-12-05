/* A tiny dependency-free ZIP writer.
   Office formats (.docx, .xlsx) are ZIP containers, and the renderer has no
   npm packages, so this module builds a stored (uncompressed) archive itself.
   Stored entries are legal ZIP and every Office reader accepts them; the files
   are a little larger than a deflated archive, which is the right trade for a
   local document that never leaves the machine unless the user exports it. */
(function(root){
  "use strict";

  const CRC_TABLE = (function(){
    const table = new Uint32Array(256);
    for(let n = 0; n < 256; n++){
      let c = n;
      for(let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes){
    let c = 0xFFFFFFFF;
    for(let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  const encoder = new TextEncoder();

  function toBytes(value){
    if(value instanceof Uint8Array) return value;
    if(value instanceof ArrayBuffer) return new Uint8Array(value);
    if(value && value.buffer instanceof ArrayBuffer && typeof value.byteLength === "number"){
      return new Uint8Array(value.buffer, value.byteOffset || 0, value.byteLength);
    }
    return encoder.encode(String(value == null ? "" : value));
  }

  function dosStamp(date){
    const d = date instanceof Date ? date : new Date();
    const year = Math.max(1980, d.getFullYear());
    return {
      time: ((d.getHours() & 31) << 11) | ((d.getMinutes() & 63) << 5) | ((Math.floor(d.getSeconds() / 2)) & 31),
      date: (((year - 1980) & 127) << 9) | (((d.getMonth() + 1) & 15) << 5) | (d.getDate() & 31)
    };
  }

  function build(files, options){
    const list = (files || []).map(f => ({
      name: String(f.name || "file").replace(/^\/+/, ""),
      bytes: toBytes(f.data)
    })).filter(f => f.name);

    const stamp = dosStamp(options && options.date);
    const chunks = [];
    const central = [];
    let offset = 0;

    function u16(n){ return [n & 0xFF, (n >>> 8) & 0xFF]; }
    function u32(n){ return [n & 0xFF, (n >>> 8) & 0xFF, (n >>> 16) & 0xFF, (n >>> 24) & 0xFF]; }

    list.forEach(entry => {
      const name = encoder.encode(entry.name);
      const crc = crc32(entry.bytes);
      const size = entry.bytes.length;

      const local = [].concat(
        u32(0x04034b50), u16(20), u16(0x0800), u16(0),
        u16(stamp.time), u16(stamp.date), u32(crc), u32(size), u32(size),
        u16(name.length), u16(0)
      );
      chunks.push(Uint8Array.from(local), name, entry.bytes);

      central.push({ name: name, crc: crc, size: size, offset: offset });
      offset += local.length + name.length + size;
    });

    const centralStart = offset;
    let centralSize = 0;
    central.forEach(entry => {
      const head = [].concat(
        u32(0x02014b50), u16(20), u16(20), u16(0x0800), u16(0),
        u16(stamp.time), u16(stamp.date), u32(entry.crc), u32(entry.size), u32(entry.size),
        u16(entry.name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(entry.offset)
      );
      chunks.push(Uint8Array.from(head), entry.name);
      centralSize += head.length + entry.name.length;
    });

    const end = [].concat(
      u32(0x06054b50), u16(0), u16(0), u16(list.length), u16(list.length),
      u32(centralSize), u32(centralStart), u16(0)
    );
    chunks.push(Uint8Array.from(end));

    const total = chunks.reduce((n, c) => n + c.length, 0);
    const out = new Uint8Array(total);
    let at = 0;
    chunks.forEach(c => { out.set(c, at); at += c.length; });
    return out;
  }

  function blob(files, type){
    return new Blob([build(files)], { type: type || "application/zip" });
  }

  const Zip = { build: build, crc32: crc32, blob: blob, toBytes: toBytes };

  root.App = root.App || {};
  root.App.Zip = Zip;
  if(typeof module !== "undefined" && module.exports) module.exports = Zip;
})(typeof window !== "undefined" ? window : globalThis);
