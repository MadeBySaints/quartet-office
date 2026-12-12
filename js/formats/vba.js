/* VBA projects are copied, never run.
   A .docm/.xlsm/.pptm is an OOXML ZIP whose word/, xl/ or ppt/ folder carries
   vbaProject.bin — a compound file of compiled and source streams. Quartet
   reads it as opaque bytes, keeps it with the document, and writes the same
   bytes back into a macro-enabled export with the correct content type and
   relationship. Nothing here parses, compiles or executes a macro. The project
   signature part is not copied, so a re-exported project is unsigned; the
   source streams themselves are byte-for-byte. The 2 MB ceiling is the
   document store's quota, not a format limit: an oversized project is named in
   a toast and left out rather than silently truncated. */

(function(root){
  "use strict";

  const App = root.App || (root.App = {});
  const MAX_BYTES = 2 * 1024 * 1024;
  const VBA_TYPE = "application/vnd.ms-office.vbaProject";
  const VBA_REL = "http://schemas.microsoft.com/office/2006/relationships/vbaProject";
  const SIGNATURE = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];

  /* Only the three OOXML packages that can carry a VBA project. A macro-enabled
     main part has its own content type; Word, Excel and PowerPoint all refuse
     to open a .docm/.xlsm/.pptm whose main part still says "macro-free". */
  const KINDS = {
    word: {
      part: "word/vbaProject.bin",
      mainPart: "word/document.xml",
      rels: "word/_rels/document.xml.rels",
      main: "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml",
      macro: "application/vnd.ms-word.document.macroEnabled.main+xml",
      extension: "docm"
    },
    sheet: {
      part: "xl/vbaProject.bin",
      mainPart: "xl/workbook.xml",
      rels: "xl/_rels/workbook.xml.rels",
      main: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
      macro: "application/vnd.ms-excel.sheet.macroEnabled.main+xml",
      extension: "xlsm"
    },
    deck: {
      part: "ppt/vbaProject.bin",
      mainPart: "ppt/presentation.xml",
      rels: "ppt/_rels/presentation.xml.rels",
      main: "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml",
      macro: "application/vnd.ms-powerpoint.presentation.macroEnabled.main+xml",
      extension: "pptm"
    }
  };

  const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  function toBytes(value){
    if(!value) return new Uint8Array(0);
    if(value instanceof Uint8Array) return value;
    if(typeof ArrayBuffer !== "undefined" && value instanceof ArrayBuffer) return new Uint8Array(value);
    if(ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    if(Array.isArray(value)) return new Uint8Array(value);
    if(typeof value === "string") return encoder.encode(value);
    if(value.type === "Buffer" && Array.isArray(value.data)) return new Uint8Array(value.data);
    return new Uint8Array(0);
  }

  /* A tiny base64 codec: btoa/atob are not guaranteed in node:test, and a
     Buffer would tie this module to Electron's main process. */
  function encode(bytes){
    let out = "";
    for(let i = 0; i < bytes.length; i += 3){
      const a = bytes[i];
      const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
      const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
      out += ALPHABET.charAt(a >> 2);
      out += ALPHABET.charAt(((a & 3) << 4) | (b >> 4));
      out += i + 1 < bytes.length ? ALPHABET.charAt(((b & 15) << 2) | (c >> 6)) : "=";
      out += i + 2 < bytes.length ? ALPHABET.charAt(c & 63) : "=";
    }
    return out;
  }

  function decode(text){
    const source = String(text || "").replace(/[^A-Za-z0-9+/=]/g, "");
    const out = [];
    for(let i = 0; i < source.length; i += 4){
      const a = ALPHABET.indexOf(source.charAt(i));
      const b = ALPHABET.indexOf(source.charAt(i + 1));
      const c = ALPHABET.indexOf(source.charAt(i + 2));
      const d = ALPHABET.indexOf(source.charAt(i + 3));
      if(a < 0 || b < 0) break;
      out.push((a << 2) | (b >> 4));
      if(c >= 0 && source.charAt(i + 2) !== "=") out.push(((b & 15) << 4) | (c >> 2));
      if(d >= 0 && source.charAt(i + 3) !== "=") out.push(((c & 3) << 6) | d);
    }
    return new Uint8Array(out);
  }

  function isCompound(bytes){
    for(let i = 0; i < SIGNATURE.length; i++){
      if(bytes[i] !== SIGNATURE[i]) return false;
    }
    return true;
  }

  function bytesOf(value){
    if(!value) return new Uint8Array(0);
    const data = value.data != null ? value.data : value;
    if(typeof data === "string") return decode(data);
    return toBytes(data);
  }

  /* A stored marker is accepted only when it is a real compound file and fits
     the document store. The ceiling keeps the base64 copy from filling the
     whole localStorage quota; an oversized project is reported, not truncated. */
  function clean(project){
    if(!project || typeof project !== "object") return null;
    const bytes = bytesOf(project);
    if(!bytes.length || bytes.length > MAX_BYTES || !isCompound(bytes)) return null;
    return {
      name: String(project.name || "vbaProject.bin").replace(/^.*[\\/]/, "") || "vbaProject.bin",
      data: encode(bytes),
      size: bytes.length
    };
  }

  /* The picker hands over ZIP entries; the dedicated Word/Excel/PowerPoint
     pickers hand over the same part separately. Both shapes end here. */
  function find(entries){
    const names = Object.keys(entries || {});
    const name = names.filter(item => /^(word|xl|ppt)\/vbaProject\.bin$/i.test(item))[0];
    if(!name) return null;
    const bytes = toBytes(entries[name]);
    if(bytes.length > MAX_BYTES) return { tooLarge: true, size: bytes.length, name: "vbaProject.bin" };
    if(!isCompound(bytes)) return { invalid: true, size: bytes.length, name: "vbaProject.bin" };
    return { name: "vbaProject.bin", data: encode(bytes), size: bytes.length };
  }

  /* Importers want one call that says both "here is the project" and "why it
     was left behind", so the toast can be honest either way. */
  function extract(entries){
    const found = find(entries);
    if(!found) return { project: null };
    if(found.tooLarge) return {
      project: null,
      warning: "VBA project is too large to keep (" + Math.round(found.size / 1024) + " KB)."
    };
    if(found.invalid) return { project: null, warning: "VBA project was not preserved — it is not a compound file." };
    return { project: found };
  }

  /* A dedicated picker hands over the raw project, so the note must explain a
     refusal even when no toast was raised by the format registry. */
  function problem(project){
    if(!project) return "";
    if(project.tooLarge || Number(project.size) > MAX_BYTES) return "VBA project too large to keep";
    if(!isCompound(bytesOf(project))) return "VBA project not preserved — not a compound file";
    return "";
  }

  function summary(project){
    const value = clean(project);
    if(!value) return null;
    const bytes = decode(value.data);
    const out = { name: value.name, size: bytes.length, streams: [] };
    try {
      const Cfb = (App.formats && App.formats.cfb) ||
        (typeof require === "function" ? require("./cfb.js") : null);
      if(Cfb && typeof Cfb.parse === "function"){
        const parsed = Cfb.parse(bytes);
        out.streams = parsed.names().filter(name => /vba|project|dir/i.test(name)).slice(0, 20);
      }
    } catch(e){ /* a summary is informational; the bytes are still preserved */ }
    return out;
  }

  function visibleText(files, name){
    const part = (files || []).filter(item => String(item.name).toLowerCase() === name.toLowerCase())[0];
    if(!part) return "";
    return typeof part.data === "string" ? part.data : decoder.decode(toBytes(part.data));
  }

  function writeText(files, name, text){
    const out = (files || []).slice();
    const at = out.findIndex(item => String(item.name).toLowerCase() === name.toLowerCase());
    if(at === -1) out.push({ name: name, data: text });
    else out[at] = Object.assign({}, out[at], { data: text });
    return out;
  }

  /* Add the project part, its content type and its relationship. The main part
     changes to the macro-enabled content type in the same step. Returns a new
     array so a failed call cannot half-modify the writer's part list. */
  function attach(files, kind, project){
    const spec = KINDS[String(kind || "").toLowerCase()];
    const value = clean(project);
    if(!spec || !value) return { files: files, attached: false };
    const bytes = decode(value.data);

    let contentTypes = visibleText(files, "[Content_Types].xml");
    if(!contentTypes) return { files: files, attached: false };
    if(contentTypes.indexOf('ContentType="' + VBA_TYPE + '"') === -1){
      contentTypes = contentTypes.replace("</Types>",
        '<Override PartName="/' + spec.part + '" ContentType="' + VBA_TYPE + '"/></Types>');
    }
    if(contentTypes.indexOf('ContentType="' + spec.macro + '"') === -1){
      if(contentTypes.indexOf(spec.main) !== -1){
        contentTypes = contentTypes.split(spec.main).join(spec.macro);
      } else {
        contentTypes = contentTypes.replace("</Types>",
          '<Override PartName="/' + spec.mainPart + '" ContentType="' + spec.macro + '"/></Types>');
      }
    }

    let rels = visibleText(files, spec.rels);
    if(!rels){
      rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        "</Relationships>";
    }
    if(rels.indexOf(VBA_REL) === -1){
      rels = rels.replace("</Relationships>",
        '<Relationship Id="rIdVbaProject" Type="' + VBA_REL +
        '" Target="vbaProject.bin"/></Relationships>');
    }

    let out = writeText(files, "[Content_Types].xml", contentTypes);
    out = writeText(out, spec.rels, rels);
    out = out.filter(item => String(item.name).toLowerCase() !== spec.part.toLowerCase());
    out.push({ name: spec.part, data: bytes });
    return { files: out, attached: true, size: bytes.length, part: spec.part };
  }

  function isMacroEnabledName(name){
    return /\.(docm|dotm|xlsm|xltm|pptm|potm|ppsm)$/i.test(String(name || ""));
  }

  const api = {
    MAX_BYTES,
    KINDS,
    VBA_TYPE,
    VBA_REL,
    encode,
    decode,
    toBytes,
    isCompound,
    clean,
    find,
    extract,
    problem,
    summary,
    attach,
    isMacroEnabledName,
    extensionFor(kind){ return KINDS[String(kind || "").toLowerCase()] ? KINDS[String(kind || "").toLowerCase()].extension : ""; }
  };

  App.formats = App.formats || {};
  App.formats.vba = api;
  if(typeof module === "object" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
