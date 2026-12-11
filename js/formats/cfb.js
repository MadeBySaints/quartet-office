(function(root){
  "use strict";

  /* Compound File Binary (the container behind .doc, .xls, .ppt and .pps).
     Sectors, the FAT, the mini stream and the directory are enough to hand a
     legacy reader the one stream it needs. Formatting lives in the stream, not
     here. No dependency, no DOM, so node:test can load it. */

  const SIGNATURE = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
  const END = 0xFFFFFFFE;
  const FREE = 0xFFFFFFFF;
  const FAT = 0xFFFFFFFD;
  const DIFAT = 0xFFFFFFFC;

  function u16(bytes, at){ return bytes[at] | (bytes[at + 1] << 8); }
  function u32(bytes, at){
    return (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
  }
  function u64(bytes, at){ return u32(bytes, at) + u32(bytes, at + 4) * 0x100000000; }

  function utf16(bytes, start, units){
    let out = "";
    for(let i = 0; i < units; i++){
      const code = u16(bytes, start + i * 2);
      if(!code || code === 0) break;
      out += String.fromCharCode(code);
    }
    return out;
  }

  function parse(bytes){
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    for(let i = 0; i < 8; i++){
      if(data[i] !== SIGNATURE[i]) throw new Error("not a compound file");
    }
    const sectorSize = 1 << u16(data, 30);
    const miniSize = 1 << u16(data, 32);
    const fatCount = u32(data, 44);
    const dirStart = u32(data, 48);
    const miniCutoff = u32(data, 56);
    const miniFatStart = u32(data, 60);
    const miniFatCount = u32(data, 64);
    const difatStart = u32(data, 68);
    const difatCount = u32(data, 72);

    const sector = id => {
      const at = (id + 1) * sectorSize;
      if(at < 0 || at + sectorSize > data.length) return new Uint8Array(0);
      return data.subarray(at, at + sectorSize);
    };

    /* The first 109 FAT sector ids sit in the header; any more are chained
       through DIFAT sectors. */
    const fatSectors = [];
    for(let i = 0; i < 109 && fatSectors.length < fatCount; i++){
      const id = u32(data, 76 + i * 4);
      if(id !== FREE && id !== END) fatSectors.push(id);
    }
    let difat = difatStart;
    let guard = 0;
    while(difat !== END && difat !== FREE && fatSectors.length < fatCount && guard++ < difatCount + 16){
      const block = sector(difat);
      const per = sectorSize / 4 - 1;
      for(let i = 0; i < per && fatSectors.length < fatCount; i++){
        const id = u32(block, i * 4);
        if(id !== FREE && id !== END) fatSectors.push(id);
      }
      difat = u32(block, sectorSize - 4);
    }

    const fat = [];
    fatSectors.forEach(id => {
      const block = sector(id);
      for(let i = 0; i + 4 <= block.length; i += 4) fat.push(u32(block, i));
    });
    if(!fat.length) throw new Error("compound file has no FAT");

    const chain = (start, table) => {
      const ids = [];
      let at = start;
      let steps = 0;
      while(at !== END && at !== FREE && at < table.length && steps++ < table.length + 8){
        ids.push(at);
        at = table[at];
      }
      return ids;
    };

    const readChain = (start, size) => {
      const ids = chain(start, fat);
      const out = new Uint8Array(ids.length * sectorSize);
      ids.forEach((id, index) => out.set(sector(id), index * sectorSize));
      return size == null ? out : out.subarray(0, Math.min(size, out.length));
    };

    const dirBytes = readChain(dirStart, null);
    const entries = [];
    for(let at = 0; at + 128 <= dirBytes.length; at += 128){
      const nameLength = u16(dirBytes, at + 64);
      const type = dirBytes[at + 66];
      if(!type) continue;
      entries.push({
        name: utf16(dirBytes, at, Math.max(0, Math.min(64, nameLength) / 2 - 1)),
        type,
        start: u32(dirBytes, at + 116),
        size: u64(dirBytes, at + 120)
      });
    }
    const root = entries.filter(entry => entry.type === 5)[0] || null;

    let miniStream = new Uint8Array(0);
    let miniFat = [];
    if(root && root.start !== END && root.size){
      miniStream = readChain(root.start, root.size);
      if(miniFatCount && miniFatStart !== END){
        const raw = readChain(miniFatStart, miniFatCount * sectorSize);
        for(let at = 0; at + 4 <= raw.length; at += 4) miniFat.push(u32(raw, at));
      }
    }

    function stream(name){
      const wanted = String(name || "").toLowerCase();
      const entry = entries.filter(item => item.type === 2 && item.name.toLowerCase() === wanted)[0];
      if(!entry) return null;
      if(entry.size === 0) return new Uint8Array(0);
      if(entry.size < miniCutoff && miniFat.length){
        const ids = chain(entry.start, miniFat);
        const out = new Uint8Array(ids.length * miniSize);
        ids.forEach((id, index) => {
          const at = id * miniSize;
          if(at + miniSize <= miniStream.length) out.set(miniStream.subarray(at, at + miniSize), index * miniSize);
        });
        return out.subarray(0, Math.min(entry.size, out.length));
      }
      return readChain(entry.start, entry.size);
    }

    return {
      sectorSize,
      miniSize,
      miniCutoff,
      entries: entries.map(entry => ({ name: entry.name, type: entry.type, size: entry.size })),
      names(){ return entries.filter(entry => entry.type === 2).map(entry => entry.name); },
      has(name){ return !!stream(name); },
      stream
    };
  }

  const api = { parse };
  if(root && root.App){
    root.App.formats = root.App.formats || {};
    root.App.formats.cfb = api;
  }
  if(typeof module === "object" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : null);
