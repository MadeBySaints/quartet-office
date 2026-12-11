(function(root){
  "use strict";

  /* PowerPoint 97-2003 (.ppt/.pps) stores a record tree in the
     "PowerPoint Document" stream. SlideListWithText containers hold each
     slide's title and body text in slide order, which is what this reader
     keeps. Layout, themes, pictures, tables and animation are counted, not
     guessed. */

  const Cfb = (root && root.App && root.App.formats && root.App.formats.cfb) ||
    (typeof require === "function" ? require("./cfb.js") : null);
  const CP1252 = new TextDecoder("windows-1252");

  function u16(bytes, at){ return bytes[at] | (bytes[at + 1] << 8); }
  function u32(bytes, at){
    return (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
  }
  function utf16(bytes, at, bytesLeft){
    const chars = Math.floor(bytesLeft / 2);
    let out = "";
    for(let i = 0; i < chars; i++){
      const code = u16(bytes, at + i * 2);
      if(!code) continue;
      out += String.fromCharCode(code);
    }
    return out;
  }
  function esc(value){
    return String(value || "").replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function labelOf(name){
    const label = String(name || "Imported deck").replace(/\.[a-z0-9]{1,10}$/i, "").trim();
    return (label || "Imported deck").slice(0, 80);
  }

  const TEXT_CHARS = 4000;
  const TEXT_BYTES = 4008;
  const TEXT_HEADER = 3999;
  const SLIDE_LIST = 4080;
  const SLIDE_PERSIST = 1011;
  const SLIDE = 1006;

  function eachRecord(bytes, start, end, visit){
    let at = start;
    let guard = 0;
    while(at + 8 <= end && guard++ < 200000){
      const verInst = u16(bytes, at);
      const type = u16(bytes, at + 2);
      const length = u32(bytes, at + 4);
      const body = at + 8;
      if(body + length > end) break;
      const ver = verInst & 0xF;
      const instance = verInst >>> 4;
      if(visit(type, instance, ver, body, length) === false) return;
      if(ver === 0xF) eachRecord(bytes, body, body + length, visit);
      at = body + length;
    }
  }

  function directChildren(bytes, start, end, visit){
    let at = start;
    let guard = 0;
    while(at + 8 <= end && guard++ < 200000){
      const verInst = u16(bytes, at);
      const type = u16(bytes, at + 2);
      const length = u32(bytes, at + 4);
      const body = at + 8;
      if(body + length > end) break;
      visit(type, verInst >>> 4, verInst & 0xF, body, length);
      at = body + length;
    }
  }

  function textOfAtom(type, bytes, at, length){
    if(type === TEXT_CHARS) return utf16(bytes, at, length);
    if(type === TEXT_BYTES) return CP1252.decode(bytes.subarray(at, at + length));
    return "";
  }

  function cleanLines(text){
    return String(text || "").split(/[\r\u000b]/).map(line => line.replace(/[\u0000-\u0008\u000e-\u001f]/g, " ").trim())
      .filter(Boolean);
  }

  function pushSlide(out, current){
    if(!current) return;
    const title = cleanLines(current.title.join(" "));
    const body = cleanLines(current.body.join(" "));
    if(!title.length && !body.length) return;
    out.push({
      title: title.join(" "),
      titleHtml: title.map(esc).join("<br>"),
      body: body.join("\n"),
      bodyHtml: body.map(esc).join("<br>")
    });
  }

  function readSlideList(bytes, start, end){
    const out = [];
    let current = null;
    let role = 1;
    directChildren(bytes, start, end, (type, instance, ver, at, length) => {
      if(type === SLIDE_PERSIST){
        pushSlide(out, current);
        current = { title: [], body: [] };
        return;
      }
      if(type === TEXT_HEADER){
        role = instance;
        if(!current) current = { title: [], body: [] };
        else if(role === 0 && (current.title.length || current.body.length)){
          pushSlide(out, current);
          current = { title: [], body: [] };
        }
        return;
      }
      if(type === TEXT_CHARS || type === TEXT_BYTES){
        const text = textOfAtom(type, bytes, at, length);
        if(!current) current = { title: [], body: [] };
        if(role === 0) current.title.push(text);
        else if(role !== 2) current.body.push(text);
      }
    });
    pushSlide(out, current);
    return out;
  }

  /* Current producers (LibreOffice, PowerPoint 2003+) put the text in the
     Slide container's own shape tree, not only in a SlideListWithText index.
     Each TextHeaderAtom names the role of the atom after it, so title and body
     stay apart. */
  function slideTexts(bytes, start, end){
    const title = [];
    const body = [];
    let role = 1;
    eachRecord(bytes, start, end, (type, instance, ver, at, length) => {
      if(type === TEXT_HEADER){ role = instance; return; }
      if(type !== TEXT_CHARS && type !== TEXT_BYTES) return;
      const lines = cleanLines(textOfAtom(type, bytes, at, length));
      /* A producer may put the whole outline in one text atom whose header
         says "title". The first line is the title; the rest is body text. */
      if(role === 0){
        if(!title.length && lines.length){
          title.push(lines[0]);
          if(lines.length > 1) body.push.apply(body, lines.slice(1));
        } else {
          body.push.apply(body, lines);
        }
      } else if(role === 1){
        body.push.apply(body, lines);
      }
    });
    if(!title.length && body.length) title.push(body.shift());
    return { title, body };
  }

  function textInSlide(bytes, start, end){
    const parts = slideTexts(bytes, start, end);
    return parts.title.concat(parts.body);
  }

  function readPpt(entries){
    const stream = entries && entries["PowerPoint Document"];
    if(!stream) throw new Error("That file has no PowerPoint document stream.");

    const slides = [];
    const counts = { shapes: 0, pictures: 0 };
    const slideRecords = [];
    eachRecord(stream, 0, stream.length, (type, instance, ver, at, length) => {
      if(type >= 0xF000 && type <= 0xF5FF) counts.shapes++;
      if(type >= 0xF018 && type <= 0xF117) counts.pictures++;
      if(type === SLIDE && ver === 0xF){
        const parts = slideTexts(stream, at, at + length);
        if(parts.title.length || parts.body.length) slideRecords.push(parts);
      }
    });

    /* Prefer the Slide records: that is where LibreOffice and PowerPoint 2003
       write the text. Older files use the SlideListWithText index. */
    if(slideRecords.length){
      slideRecords.forEach(parts => {
        slides.push({
          title: parts.title.join(" "),
          titleHtml: parts.title.map(esc).join("<br>"),
          body: parts.body.join("\n"),
          bodyHtml: parts.body.map(esc).join("<br>")
        });
      });
    } else {
      eachRecord(stream, 0, stream.length, (type, instance, ver, at, length) => {
        if(type === SLIDE_LIST && instance === 0 && ver === 0xF){
          readSlideList(stream, at, at + length).forEach(slide => slides.push(slide));
        }
      });
    }

    if(!slides.length) throw new Error("That PowerPoint file has no readable text slides.");
    if(entries.Pictures){
      eachRecord(entries.Pictures, 0, entries.Pictures.length, type => {
        if(type >= 0xF018 && type <= 0xF117) counts.pictures++;
      });
      if(!counts.pictures) counts.pictures = 1;
    }

    return { slides, skipped: counts };
  }

  function readContainer(bytes){
    const file = Cfb.parse(bytes);
    const entries = {};
    file.names().forEach(name => {
      const stream = file.stream(name);
      if(stream) entries[name] = stream;
    });
    return entries;
  }

  function importPpt(ctx){
    const A = root && root.App;
    /* A .ppt is not a ZIP, so the picker hands over raw bytes. Tests and a
       container-aware caller may pass the streams directly. */
    const entries = ctx.entries && ctx.entries["PowerPoint Document"] ? ctx.entries : readContainer(ctx.bytes);
    const parsed = readPpt(entries);
    const meta = A.files.create("deck", labelOf(ctx.name), {
      accent: "#f2c35b",
      theme: "crown",
      index: 0,
      transition: "none",
      numbers: false,
      master: { bg: "", ink: "", font: "", title: 100, body: 100 },
      layouts: {},
      slides: parsed.slides.map(slide => ({
        title: slide.title,
        body: slide.body,
        titleHtml: slide.titleHtml,
        bodyHtml: slide.bodyHtml,
        notes: "",
        img: "",
        images: [],
        layout: slide.title && slide.body ? "title" : "content",
        tables: [],
        builds: {}
      }))
    });
    A.apps.slides.open(meta.id);
    const dropped = [];
    if(parsed.skipped.pictures) dropped.push(parsed.skipped.pictures + (parsed.skipped.pictures === 1 ? " picture" : " pictures"));
    if(parsed.skipped.shapes) dropped.push("layout");
    A.toast("Imported " + parsed.slides.length + (parsed.slides.length === 1 ? " slide" : " slides") +
      (dropped.length ? " · " + dropped.join(", ") + " not kept" : ""));
    return meta;
  }

  const api = { read: readPpt, readContainer, readSlideList };

  if(root && root.App && root.App.importers){
    root.App.importers.register({
      id: "legacy-powerpoint",
      app: "slides",
      label: "PowerPoint 97-2003 deck",
      exts: ["ppt", "pps"],
      run: importPpt
    });
  }
  if(root && root.App){
    root.App.formats = root.App.formats || {};
    root.App.formats.ppt = api;
  }
  if(typeof module === "object" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : null);
