(function(root){
  "use strict";

  /* Word 97-2003 (.doc/.dot) is a compound file. The "WordDocument" stream
     holds the FIB and the text pieces; the table stream ("0Table"/"1Table")
     holds the piece table. Only the text and its paragraph marks are kept:
     tables, pictures, fields, styles and section layout are counted, not
     guessed. */

  const Cfb = (root && root.App && root.App.formats && root.App.formats.cfb) ||
    (typeof require === "function" ? require("./cfb.js") : null);
  const CP1252 = new TextDecoder("windows-1252");

  function u16(bytes, at){ return bytes[at] | (bytes[at + 1] << 8); }
  function u32(bytes, at){
    return (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
  }
  function utf16(bytes, at, chars){
    let out = "";
    for(let i = 0; i < chars; i++){
      const code = u16(bytes, at + i * 2);
      if(!code) break;
      out += String.fromCharCode(code);
    }
    return out;
  }
  function esc(value){
    return String(value || "").replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function labelOf(name){
    const label = String(name || "Imported document").replace(/\.[a-z0-9]{1,10}$/i, "").trim();
    return (label || "Imported document").slice(0, 80);
  }

  /* The FIB names the table stream in FibBase.flags (bit 9). Older files can
     still carry the other one, so fall back to whichever exists. */
  function tableStream(entries, word){
    const flags = u16(word, 0x0A);
    const first = (flags & 0x0200) ? "1Table" : "0Table";
    const second = first === "1Table" ? "0Table" : "1Table";
    return entries[first] || entries[second] || null;
  }

  function clxOf(table, fcClx, lcbClx){
    if(!lcbClx || fcClx + lcbClx > table.length) return null;
    const clx = table.subarray(fcClx, fcClx + lcbClx);
    let at = 0;
    while(at < clx.length){
      const kind = clx[at];
      if(kind === 0x01){
        if(at + 3 > clx.length) break;
        at += 3 + u16(clx, at + 1);          // a property run: skip it
      } else if(kind === 0x02){
        if(at + 5 > clx.length) break;
        const size = u32(clx, at + 1);
        const start = at + 5;
        return clx.subarray(start, Math.min(clx.length, start + size));
      } else {
        break;
      }
    }
    return null;
  }

  /* A PCD stores the file offset times two with bit 30 set for one-byte
     (cp1252) pieces. UTF-16 pieces store the byte offset directly. */
  function pieces(word, table, fcClx, lcbClx){
    const plc = clxOf(table, fcClx, lcbClx);
    if(!plc || plc.length < 16) throw new Error("That Word file has no readable text table.");
    const count = Math.floor((plc.length - 4) / 12);
    if(count < 1) throw new Error("That Word file has no readable text table.");
    let text = "";
    for(let i = 0; i < count; i++){
      const cpStart = u32(plc, i * 4);
      const cpEnd = u32(plc, (i + 1) * 4);
      const chars = cpEnd - cpStart;
      if(chars <= 0) continue;
      const pcd = 4 * (count + 1) + i * 8;
      const fc = u32(plc, pcd + 2);
      const compressed = (fc & 0x40000000) !== 0;
      const offset = (fc & 0x3FFFFFFF) >>> (compressed ? 1 : 0);
      const bytes = compressed ? chars : chars * 2;
      if(offset + bytes > word.length) continue;
      text += compressed
        ? CP1252.decode(word.subarray(offset, offset + chars))
        : utf16(word, offset, chars);
    }
    return text;
  }

  function toHtml(text){
    const skipped = { tables: 0, pictures: 0, fields: 0 };
    let html = "";
    let paragraph = "";
    let paragraphs = 0;
    const instruction = [];

    function flush(){
      const clean = paragraph.replace(/[ \t]+$/, "");
      html += "<p>" + (clean || "<br>") + "</p>";
      if(clean) paragraphs++;
      paragraph = "";
    }

    for(let at = 0; at < text.length; at++){
      const code = text.charCodeAt(at);
      if(code === 0x13){ skipped.fields++; instruction.push(true); continue; }
      if(code === 0x14){
        if(instruction.length) instruction[instruction.length - 1] = false;
        continue;
      }
      if(code === 0x15){
        if(instruction.length) instruction.pop();
        continue;
      }
      if(instruction.indexOf(true) !== -1) continue;

      if(code === 0x0D){ flush(); continue; }
      if(code === 0x0C){ flush(); html += "<p><br></p>"; continue; }
      if(code === 0x0B){ paragraph += "<br>"; continue; }
      if(code === 0x07){ skipped.tables++; paragraph += " "; continue; }
      if(code === 0x01 || code === 0x08){ skipped.pictures++; continue; }
      if(code === 0x1E){ paragraph += "-"; continue; }
      if(code === 0x1F) continue;
      if(code === 0x09){ paragraph += " "; continue; }
      if(code < 0x20) continue;
      paragraph += esc(text[at]);
    }
    if(paragraph) flush();
    if(!html) html = "<p><br></p>";
    return { html, paragraphs, skipped };
  }

  function readDoc(entries){
    const word = entries && entries.WordDocument;
    if(!word) throw new Error("That file has no Word document stream.");
    const table = tableStream(entries, word);
    if(!table) throw new Error("That Word file has no table stream.");
    const fcClx = u32(word, 0x01A2);
    const lcbClx = u32(word, 0x01A6);
    if(!lcbClx) throw new Error("That Word file has no readable text table.");
    const text = pieces(word, table, fcClx, lcbClx);
    const parsed = toHtml(text);
    return {
      html: parsed.html,
      paragraphs: parsed.paragraphs,
      characters: text.length,
      skipped: parsed.skipped
    };
  }

  function readContainer(bytes){
    const file = Cfb.parse(bytes);
    const names = file.names();
    const entries = {};
    names.forEach(name => {
      const stream = file.stream(name);
      if(stream) entries[name] = stream;
    });
    return entries;
  }

  function droppedText(skipped){
    const parts = [];
    if(skipped.pictures) parts.push(skipped.pictures + (skipped.pictures === 1 ? " picture" : " pictures"));
    if(skipped.tables) parts.push("table layout");
    if(skipped.fields) parts.push(skipped.fields + (skipped.fields === 1 ? " field" : " fields"));
    return parts.join(", ");
  }

  function importDoc(ctx){
    const A = root && root.App;
    /* A .doc is not a ZIP, so the picker hands over raw bytes. Tests and a
       container-aware caller may pass the streams directly. */
    const entries = ctx.entries && ctx.entries.WordDocument ? ctx.entries : readContainer(ctx.bytes);
    const parsed = readDoc(entries);
    const meta = A.apps.docs.createWith(parsed.html, labelOf(ctx.name));
    const dropped = droppedText(parsed.skipped);
    A.toast("Imported " + parsed.paragraphs + (parsed.paragraphs === 1 ? " paragraph" : " paragraphs") +
      (dropped ? " · " + dropped + " not kept" : ""));
    return meta;
  }

  const api = { read: readDoc, readContainer, toHtml };

  if(root && root.App && root.App.importers){
    root.App.importers.register({
      id: "legacy-word",
      app: "docs",
      label: "Word 97-2003 document",
      exts: ["doc", "dot"],
      run: importDoc
    });
  }
  if(root && root.App){
    root.App.formats = root.App.formats || {};
    root.App.formats.doc = api;
  }
  if(typeof module === "object" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : null);
