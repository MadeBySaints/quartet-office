(function(root){
  "use strict";

  /* One registry and one picker for every format Quartet can open. The shell
     returns a chosen file as bytes, or as the named entries of a ZIP container;
     a reader registered here turns that into a document, workbook or deck.
     Format modules live in js/formats/ and register themselves on load. */

  const registry = [];

  const APP_LABEL = { docs: "Docs", sheets: "Sheets", slides: "Slides" };
  const MIME = {
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif",
    bmp: "image/bmp", svg: "image/svg+xml", webp: "image/webp"
  };

  function app(){
    return root && root.App ? root.App : null;
  }

  /* The VBA project is opaque bytes; the helper decides whether it fits the
     document store and whether it is a real compound file. A reader never sees
     or runs a macro. */
  function vbaExtract(entries){
    const A = app();
    const tool = A && A.formats && A.formats.vba;
    return tool && typeof tool.extract === "function" ? tool.extract(entries) : { project: null };
  }

  function cleanExts(list){
    return (Array.isArray(list) ? list : []).map(ext =>
      String(ext || "").toLowerCase().replace(/^\./, "").trim())
      .filter(ext => /^[a-z0-9]{1,10}$/.test(ext))
      .filter((ext, at, all) => all.indexOf(ext) === at);
  }

  function toBytes(value){
    if(!value) return new Uint8Array(0);
    if(value instanceof Uint8Array) return value;
    if(typeof ArrayBuffer !== "undefined" && value instanceof ArrayBuffer) return new Uint8Array(value);
    if(ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    if(Array.isArray(value)) return new Uint8Array(value);
    if(typeof value === "string") return new TextEncoder().encode(value);
    if(value.type === "Buffer" && Array.isArray(value.data)) return new Uint8Array(value.data);
    return new Uint8Array(0);
  }

  function base64(bytes){
    let out = "";
    const chunk = 0x8000;
    for(let at = 0; at < bytes.length; at += chunk){
      out += String.fromCharCode.apply(null, bytes.subarray(at, at + chunk));
    }
    return btoa(out);
  }

  function textOf(value){
    return new TextDecoder("utf-8").decode(toBytes(value));
  }

  function extOf(name){
    const match = /\.([a-z0-9]{1,10})$/i.exec(String(name || ""));
    return match ? match[1].toLowerCase() : "";
  }

  function labelOf(name){
    const label = String(name || "Imported file").replace(/\.[a-z0-9]{1,10}$/i, "").trim();
    return (label || "Imported file").slice(0, 80);
  }

  function register(def){
    const item = {
      id: String((def && def.id) || ""),
      app: String((def && def.app) || "*"),
      label: String((def && def.label) || (def && def.id) || "File"),
      exts: cleanExts(def && def.exts),
      run: def && def.run
    };
    if(!item.id || !item.exts.length || typeof item.run !== "function"){
      throw new Error("An importer needs an id, at least one extension and a run function.");
    }
    const at = registry.findIndex(other => other.id === item.id);
    if(at === -1) registry.push(item);
    else registry[at] = item;
    return item;
  }

  function forApp(appName){
    return registry.filter(item => item.app === appName || item.app === "*");
  }

  function extsOf(appName){
    const out = [];
    forApp(appName).forEach(item => item.exts.forEach(ext => {
      if(out.indexOf(ext) === -1) out.push(ext);
    }));
    return out;
  }

  function find(appName, ext){
    return forApp(appName).filter(item => item.exts.indexOf(String(ext || "").toLowerCase()) !== -1)[0] || null;
  }

  function context(res){
    const entries = {};
    const source = (res && res.entries) || {};
    Object.keys(source).forEach(name => { entries[name] = toBytes(source[name]); });
    const bytes = toBytes(res && res.bytes);
    return {
      name: String((res && res.name) || "Imported file"),
      ext: String((res && res.ext) || extOf(res && res.name)).toLowerCase(),
      zip: !!(res && res.zip),
      bytes,
      entries,
      text(){ return textOf(bytes); },
      entryText(name){ return entries[name] ? textOf(entries[name]) : ""; },
      names(){ return Object.keys(entries); },
      dataUrl(name){
        const data = entries[name];
        if(!data) return "";
        const ext = extOf(name);
        return "data:" + (MIME[ext] || "application/octet-stream") + ";base64," + base64(data);
      }
    };
  }

  function open(appName){
    const A = app();
    const list = forApp(appName);
    if(!A){
      return Promise.resolve(null);
    }
    if(!list.length){
      A.toast("Quartet cannot open files in " + (APP_LABEL[appName] || appName) + " yet.");
      return Promise.resolve(null);
    }
    const api = root && root.desktop && root.desktop.formats;
    if(!api || typeof api.pick !== "function"){
      A.toast("Opening these files needs the Quartet desktop app.");
      return Promise.resolve(null);
    }
    return api.pick({
      title: "Open a " + (appName === "sheets" ? "workbook" : appName === "slides" ? "deck" : "document"),
      extensions: extsOf(appName)
    }).then(res => {
      if(!res || res.canceled) return null;
      if(!res.ok){
        A.toast(res.error || "That file could not be read.");
        return null;
      }
      const ctx = context(res);
      const importer = find(appName, ctx.ext);
      if(!importer){
        A.toast("Quartet cannot open ." + (ctx.ext || "that file") + " in " +
          (APP_LABEL[appName] || appName) + " yet.");
        return null;
      }
      return Promise.resolve().then(() => importer.run(ctx)).catch(err => {
        A.toast(err && err.message ? err.message : "That file could not be imported.");
        return null;
      });
    }).catch(() => {
      A.toast("That file could not be read.");
      return null;
    });
  }

  /* ------------------------------------------------------ shared readers */

  /* Only the XML parts a reader asks for cross into the renderer, and each one
     is kept under the same size ceiling the older pickers used. */
  function xmlParts(entries, test, ceiling){
    const parts = {};
    const limit = ceiling || 12 * 1024 * 1024;
    Object.keys(entries || {}).forEach(name => {
      if(!test(name) || !entries[name] || entries[name].length >= limit) return;
      parts[name] = textOf(entries[name]);
    });
    return parts;
  }

  function mediaParts(entries, prefix, allowed, ceiling){
    const media = {};
    let left = ceiling || 40 * 1024 * 1024;
    Object.keys(entries || {}).forEach(name => {
      if(name.indexOf(prefix) !== 0) return;
      const ext = extOf(name);
      if(allowed.indexOf(ext) === -1) return;
      const data = entries[name];
      if(!data || data.length > 8 * 1024 * 1024 || data.length > left) return;
      left -= data.length;
      media[name] = "data:image/" + (ext === "jpg" ? "jpeg" : ext) + ";base64," + base64(data);
    });
    return media;
  }

  function parseCsv(text, delimiter){
    const rows = [];
    let row = [];
    let field = "";
    let quoted = false;
    const source = String(text || "").replace(/^\uFEFF/, "");
    const delim = delimiter || ",";
    for(let at = 0; at < source.length; at++){
      const ch = source[at];
      if(quoted){
        if(ch === '"' && source[at + 1] === '"'){ field += '"'; at++; }
        else if(ch === '"') quoted = false;
        else field += ch;
      } else if(ch === '"' && field === ""){
        quoted = true;
      } else if(ch === delim){
        row.push(field); field = "";
      } else if(ch === "\n"){
        row.push(field); rows.push(row); row = []; field = "";
      } else if(ch !== "\r"){
        field += ch;
      }
    }
    if(field !== "" || row.length){ row.push(field); rows.push(row); }
    return rows;
  }

  function textToHtml(text){
    return String(text || "").replace(/\r\n/g, "\n").replace(/\n+$/, "").split(/\n{2,}/).map(block => {
      const lines = block.split("\n").map(line => escapeOf(line)).join("<br>");
      return "<p>" + (lines || "<br>") + "</p>";
    }).join("");
  }

  function escapeOf(value){
    return String(value || "").replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  /* -------------------------------------------------- built-in adapters */

  register({
    id: "ooxml-word",
    app: "docs",
    label: "Word document",
    exts: ["docx", "docm", "dotx", "dotm"],
    run(ctx){
      if(!ctx.zip || !ctx.entries["word/document.xml"]){
        throw new Error("That file is not a Word document.");
      }
      const parts = xmlParts(ctx.entries, name =>
        /^word\/(document\.xml|styles\.xml|numbering\.xml|header\d*\.xml|footer\d*\.xml|_rels\/document\.xml\.rels)$/i.test(name));
      const media = mediaParts(ctx.entries, "word/media/", ["png", "jpg", "jpeg", "gif", "bmp", "svg"]);
      let skipped = 0;
      Object.keys(ctx.entries).forEach(name => {
        if(/^word\/media\//i.test(name) && !media[name]) skipped++;
      });
      const vba = vbaExtract(ctx.entries);
      const meta = app().apps.docs.importDocx(parts, media, labelOf(ctx.name), skipped, vba.project);
      if(vba.warning){
        /* importDocx is asynchronous in the app but synchronous in tests. */
        if(meta && typeof meta.then === "function") meta.then(() => app().toast(vba.warning));
        else app().toast(vba.warning);
      }
      return meta;
    }
  });

  register({
    id: "ooxml-sheet",
    app: "sheets",
    label: "Excel workbook",
    exts: ["xlsx", "xlsm", "xltx", "xltm"],
    run(ctx){
      if(!ctx.zip || !ctx.entries["xl/workbook.xml"]){
        throw new Error("That file is not an Excel workbook.");
      }
      const entries = xmlParts(ctx.entries, name => /\.(xml|rels)$/i.test(name));
      const vba = vbaExtract(ctx.entries);
      const meta = app().apps.sheets.importEntries(entries, labelOf(ctx.name), vba.project);
      if(vba.warning) app().toast(vba.warning);
      return meta;
    }
  });

  register({
    id: "ooxml-slides",
    app: "slides",
    label: "PowerPoint deck",
    exts: ["pptx", "pptm", "potx", "potm", "ppsx", "ppsm"],
    run(ctx){
      if(!ctx.zip || !ctx.entries["ppt/presentation.xml"]){
        throw new Error("That file is not a PowerPoint deck.");
      }
      const parts = xmlParts(ctx.entries, name =>
        /^ppt\/(presentation\.xml|slides\/slide\d+\.xml|slides\/_rels\/slide\d+\.xml\.rels|slideMasters\/slideMaster\d+\.xml|slideMasters\/_rels\/slideMaster\d+\.xml\.rels|slideLayouts\/slideLayout\d+\.xml|theme\/[^/]+\.xml|_rels\/presentation\.xml\.rels)$/i.test(name));
      const media = mediaParts(ctx.entries, "ppt/media/", ["png", "jpg", "jpeg", "gif", "bmp"]);
      const slides = app().apps.slides;
      if(typeof slides.importPptxResponse !== "function"){
        throw new Error("PowerPoint import is not ready in this build.");
      }
      const vba = vbaExtract(ctx.entries);
      const meta = slides.importPptxResponse({ ok: true, name: labelOf(ctx.name), parts, media, vba: vba.project });
      if(vba.warning) app().toast(vba.warning);
      return meta;
    }
  });

  register({
    id: "plain-text",
    app: "docs",
    label: "Plain text",
    exts: ["txt", "text", "log"],
    run(ctx){
      const meta = app().apps.docs.createWith(textToHtml(ctx.text()), labelOf(ctx.name));
      app().toast("Imported " + ctx.name);
      return meta;
    }
  });

  register({
    id: "html-document",
    app: "docs",
    label: "Web page",
    exts: ["html", "htm"],
    run(ctx){
      const docs = app().apps.docs;
      const meta = docs.createWith(docs.sanitize(ctx.text()), labelOf(ctx.name));
      app().toast("Imported " + ctx.name);
      return meta;
    }
  });

  register({
    id: "delimited-text",
    app: "sheets",
    label: "CSV or TSV",
    exts: ["csv", "tsv"],
    run(ctx){
      const A = app();
      const rows = parseCsv(ctx.text(), ctx.ext === "tsv" ? "\t" : ",");
      const fitRows = Math.max(40, Math.min(10000, Math.max(1, rows.length)));
      const widest = rows.reduce((max, row) => Math.max(max, row.length), 0);
      const fitCols = Math.max(12, Math.min(256, Math.max(1, widest)));
      const cells = {};
      rows.slice(0, 10000).forEach((row, r) => {
        row.slice(0, 256).forEach((value, c) => {
          const text = String(value || "").trim();
          if(text) cells[String.fromCharCode(65 + c) + (r + 1)] = text;
        });
      });
      const meta = A.files.create("sheet", labelOf(ctx.name), {
        active: 0, rows: fitRows, cols: fitCols,
        tabs: [{ name: "Sheet1", cells, style: {}, charts: [], rules: [],
          validations: [], merges: [], widths: {}, heights: {} }]
      });
      A.apps.sheets.open(meta.id);
      A.toast("Imported " + rows.length + " rows from " + ctx.name);
      return meta;
    }
  });

  /* The three home buttons and the Slides ribbon button share this picker. */
  function wire(){
    if(typeof document === "undefined") return;
    [["docs-open-file", "docs"], ["sheets-open-file", "sheets"],
      ["slides-open-file", "slides"], ["slides-home-open-file", "slides"]]
      .forEach(pair => {
        const button = document.getElementById(pair[0]);
        if(button) button.addEventListener("click", () => open(pair[1]));
      });
  }

  const api = {
    register,
    open,
    find,
    forApp,
    extsOf,
    extOf,
    parseCsv,
    context,
    registry
  };

  if(root && root.App) root.App.importers = api;
  if(typeof module === "object" && module.exports) module.exports = api;
  wire();
})(typeof window !== "undefined" ? window : null);
