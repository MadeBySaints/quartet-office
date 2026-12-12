(function(root){
  "use strict";

  /* WordPerfect (.wpd) is a stream of text bytes and function codes. Version 5
     and version 6 use different code ranges, but both start with the WPC
     header, whose offset 4 points at the document area. This reader keeps the
     paragraphs and skips the formatting codes; tables, styles, pictures and
     headers are not rebuilt. Newer .wpd files are OLE compound files with a
     "PerfectOffice_MAIN" stream, so the CFB reader is used when needed. */

  const App = (root && root.App) || {};
  const Cfb = (root && root.App && root.App.formats && root.App.formats.cfb) ||
    (typeof require === "function" ? require("./cfb.js") : null);
  const FIXED5 = {
    0xC0: 4, 0xC1: 9, 0xC2: 11, 0xC3: 3, 0xC4: 3, 0xC5: 5, 0xC6: 6,
    0xC7: 7, 0xC8: 4, 0xC9: 5, 0xCA: 6, 0xCB: 6, 0xCC: 8, 0xCD: 10,
    0xCE: 10, 0xCF: 12
  };
  const FIXED6 = {
    0xF0: 4, 0xF1: 5, 0xF2: 3, 0xF3: 3, 0xF4: 3, 0xF5: 3, 0xF6: 4,
    0xF7: 4, 0xF8: 4, 0xF9: 5, 0xFA: 5, 0xFB: 6, 0xFC: 6, 0xFD: 8, 0xFE: 8
  };
  const EXTENDED6 = {
    0x01: "\u00e5", 0x02: "\u00c5", 0x03: "\u00e6", 0x04: "\u00c6", 0x05: "\u00e4",
    0x06: "\u00c4", 0x07: "\u00e1", 0x08: "\u00e0", 0x09: "\u00e2", 0x0A: "\u00e3",
    0x0B: "\u00c3", 0x0C: "\u00e7", 0x0D: "\u00c7", 0x0E: "\u00eb", 0x0F: "\u00e9",
    0x10: "\u00c9", 0x11: "\u00e8", 0x12: "\u00ea", 0x13: "\u00ed", 0x14: "\u00f1",
    0x15: "\u00d1", 0x16: "\u00f8", 0x17: "\u00d8", 0x18: "\u00f5", 0x19: "\u00d5",
    0x1A: "\u00f6", 0x1B: "\u00d6", 0x1C: "\u00fc", 0x1D: "\u00dc", 0x1E: "\u00fa",
    0x1F: "\u00f9", 0x20: "\u00df"
  };

  function u16(bytes, at){ return bytes[at] | (bytes[at + 1] << 8); }
  function u32(bytes, at){
    return (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
  }
  function isWpc(bytes){
    return bytes.length >= 16 && bytes[0] === 0xFF && bytes[1] === 0x57 &&
      bytes[2] === 0x50 && bytes[3] === 0x43;
  }
  function isCfb(bytes){
    return bytes.length >= 8 && bytes[0] === 0xD0 && bytes[1] === 0xCF &&
      bytes[2] === 0x11 && bytes[3] === 0xE0;
  }
  function esc(value){
    return String(value == null ? "" : value).replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function labelOf(name){
    const label = String(name || "Imported document").replace(/\.[a-z0-9]{1,10}$/i, "").trim();
    return (label || "Imported document").slice(0, 80);
  }

  function pushParagraph(out, text){
    const clean = text.replace(/[ \t]+/g, " ").replace(/^\s+|\s+$/g, "");
    if(clean) out.push(clean);
  }

  function read5(bytes, start){
    const out = [];
    let paragraph = "";
    let at = start;
    let guard = 0;
    while(at < bytes.length && guard++ < 2000000){
      const code = bytes[at];
      if(code === 0x0A || code === 0x0C || code === 0x8C || code === 0x99){
        pushParagraph(out, paragraph); paragraph = ""; at++; continue;
      }
      if(code === 0x0D || code === 0x0B || (code >= 0x90 && code <= 0x95)){
        paragraph += " "; at++; continue;
      }
      if(code >= 0x20 && code <= 0x7E){ paragraph += String.fromCharCode(code); at++; continue; }
      if(code === 0xA0){ paragraph += "\u00A0"; at++; continue; }
      if(code >= 0xA9 && code <= 0xAB){ paragraph += "-"; at++; continue; }
      if(code === 0xC0){
        const charValue = bytes[at + 1];
        const charset = bytes[at + 2];
        if(charset === 0 && charValue >= 0x20) paragraph += String.fromCharCode(charValue);
        at += 4; continue;
      }
      if(code >= 0xC1 && code <= 0xCF){ at += FIXED5[code] || 3; continue; }
      if(code >= 0xD0 && code <= 0xFE){
        const length = u16(bytes, at + 2);
        if(length < 0 || at + length + 8 > bytes.length) break;
        at += length + 8; continue;
      }
      at++;
    }
    pushParagraph(out, paragraph);
    return out;
  }

  function read6(bytes, start){
    const out = [];
    let paragraph = "";
    let at = start;
    let guard = 0;
    while(at < bytes.length && guard++ < 2000000){
      const code = bytes[at];
      if(code === 0x00){ at++; continue; }
      if(code >= 0x01 && code <= 0x20){
        if(EXTENDED6[code]) paragraph += EXTENDED6[code];
        at++; continue;
      }
      if(code >= 0x21 && code <= 0x7F){ paragraph += String.fromCharCode(code); at++; continue; }
      if(code === 0x80){ paragraph += " "; at++; continue; }
      if(code === 0x81){ paragraph += "\u00A0"; at++; continue; }
      if(code === 0x84){ paragraph += "-"; at++; continue; }
      if(code === 0x87 || code === 0xC7 || code === 0xC9 || code === 0xCA ||
         code === 0xCB || code === 0xCC){
        pushParagraph(out, paragraph); paragraph = ""; at++; continue;
      }
      if((code >= 0xBD && code <= 0xC6) || (code >= 0xCD && code <= 0xCF)){
        paragraph += " "; at++; continue;
      }
      if(code >= 0x82 && code <= 0xBF){ at++; continue; }
      if(code >= 0xD0 && code <= 0xEF){
        const size = u16(bytes, at + 2);
        if(size < 3 || at + size > bytes.length){ at++; continue; }
        at += size; continue;
      }
      if(code >= 0xF0 && code <= 0xFE){ at += FIXED6[code] || 3; continue; }
      at++;
    }
    pushParagraph(out, paragraph);
    return out;
  }

  function streamOf(bytes){
    if(!Cfb) throw new Error("The WordPerfect compound-file reader is not ready.");
    const file = Cfb.parse(bytes);
    const names = ["PerfectOffice_MAIN", "WordPerfect", "PerfectOffice_MAIN6"];
    for(let i = 0; i < names.length; i++){
      const stream = file.stream(names[i]);
      if(stream && stream.length) return stream;
    }
    return null;
  }

  function read(bytes){
    let data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    if(isCfb(data)){
      const stream = streamOf(data);
      if(!stream) throw new Error("That compound file has no WordPerfect document stream.");
      data = stream;
    }
    if(!isWpc(data)) throw new Error("That file is not a WordPerfect document.");
    const major = data[10];
    const encrypted = u16(data, 12) !== 0;
    if(encrypted) throw new Error("That WordPerfect document is encrypted. Remove the password in WordPerfect first.");
    const pointer = u32(data, 4);
    if(!pointer || pointer >= data.length){
      throw new Error("That WordPerfect document has no readable text area.");
    }
    const paragraphs = major >= 2 ? read6(data, pointer) : read5(data, pointer);
    const limited = paragraphs.slice(0, 6000);
    const html = limited.map(text => "<p>" + esc(text) + "</p>").join("");
    return {
      html: html,
      paragraphs: limited.length,
      skipped: paragraphs.length - limited.length,
      version: major >= 2 ? "6" : "5"
    };
  }

  function register(registry){
    if(!registry || typeof registry.register !== "function") return;
    registry.register({
      id: "wordperfect",
      app: "docs",
      label: "WordPerfect document",
      exts: ["wpd"],
      run(ctx){
        const A = root.App;
        const parsed = read(ctx.bytes);
        const meta = A.apps.docs.createWith(parsed.html, labelOf(ctx.name));
        A.toast("Imported " + parsed.paragraphs + (parsed.paragraphs === 1 ? " paragraph" : " paragraphs") +
          " from " + ctx.name + " (WordPerfect " + parsed.version + ")" +
          (parsed.skipped ? " \u00b7 " + parsed.skipped + " beyond the limit skipped" : "") +
          " \u2014 formatting and pictures are not carried");
        return meta;
      }
    });
  }

  const API = { read, read5, read6, register };

  if(root){
    App.formats = App.formats || {};
    App.formats.wpd = API;
    if(App.importers) register(App.importers);
  }
  if(typeof module === "object" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : null);
