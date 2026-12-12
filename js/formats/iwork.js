(function(root){
  "use strict";

  /* Apple iWork packages hold two very different things under one extension.
     iWork '09 and earlier stored the document as XML (index.xml for Pages and
     Numbers, index.apxl for Keynote). Pages 5 / Numbers 3 / Keynote 6 (2013
     onwards) store Snappy-framed protobuf in Index/*.iwa and usually keep a
     rendered preview PDF next to it. Quartet reads the XML text and, for the
     newer format, the preview PDF. It never guesses at the unpublished IWA
     schema. */

  const App = (root && root.App) || {};
  const Odf = App.odf || (typeof require === "function" ? require("./odf.js") : null);

  const KINDS = {
    pages: { app: "docs", label: "Pages document", kind: "text" },
    numbers: { app: "sheets", label: "Numbers spreadsheet", kind: "sheet" },
    key: { app: "slides", label: "Keynote presentation", kind: "deck" }
  };

  function esc(value){
    return String(value == null ? "" : value).replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function labelOf(name){
    const label = String(name || "Imported file").replace(/\.[a-z0-9]{1,10}$/i, "").trim();
    return (label || "Imported file").slice(0, 80);
  }

  function localName(name){
    const text = String(name || "");
    const at = text.indexOf(":");
    return at === -1 ? text : text.slice(at + 1);
  }

  function nodeText(node, out){
    out = out || [];
    (node && node.children ? node.children : []).forEach(child => {
      if(child.name === "#text") out.push(child.text);
      else if(localName(child.name) === "br") out.push("\n");
      else if(localName(child.name) === "tab") out.push("\t");
      else nodeText(child, out);
    });
    return out.join("");
  }

  function paragraphsOf(node){
    const out = [];
    (function walk(current, inParagraph){
      (current && current.children ? current.children : []).forEach(child => {
        const isParagraph = localName(child.name) === "p";
        if(isParagraph && !inParagraph){
          const text = nodeText(child, []).replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, " ").trim();
          if(text) out.push(text);
        }
        walk(child, inParagraph || isParagraph);
      });
    })(node, false);
    return out;
  }

  function collect(node, name, out){
    out = out || [];
    if(localName(node.name) === name) out.push(node);
    (node.children || []).forEach(child => collect(child, name, out));
    return out;
  }

  function entryName(ctx, pattern){
    const names = Object.keys((ctx && ctx.entries) || {});
    const found = names.filter(name => pattern.test(name))
      .sort((a, b) => a.length - b.length || a.localeCompare(b));
    return found[0] || "";
  }

  async function gunzip(bytes){
    if(typeof DecompressionStream === "function" && typeof Response === "function"){
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
      return new Response(stream).text();
    }
    if(typeof require === "function") return require("zlib").gunzipSync(bytes).toString("utf8");
    throw new Error("That compressed iWork XML cannot be unpacked here.");
  }

  async function indexXml(ctx){
    const plain = entryName(ctx, /(^|\/)(index\.xml|index\.apxl)$/i);
    if(plain) return { name: plain, text: new TextDecoder("utf-8").decode(ctx.entries[plain]) };
    const zipped = entryName(ctx, /(^|\/)(index\.xml\.gz|index\.apxl\.gz)$/i);
    if(zipped) return { name: zipped, text: await gunzip(ctx.entries[zipped]) };
    return null;
  }

  function previewEntry(ctx){
    return entryName(ctx, /(^|\/)preview\.pdf$/i);
  }

  function pdfApi(){
    return root && root.App && root.App.pdfEdit ? root.App.pdfEdit : null;
  }

  function pageHtml(result){
    const all = result.pages.map(page => page.lines || []);
    const flat = all.reduce((list, lines) => list.concat(lines), []);
    if(!flat.length) throw new Error("The embedded preview PDF has no text Quartet can read.");
    const sizes = flat.map(line => line.size).sort((a, b) => a - b);
    const median = sizes[Math.floor(sizes.length / 2)] || 11;
    let html = "";
    all.forEach((lines, pageIndex) => {
      if(pageIndex) html += "<p><br></p>";
      let paragraph = "";
      let previous = null;
      lines.forEach(line => {
        const gap = previous ? Math.abs(line.y - previous.y) : 0;
        const brk = previous && gap > Math.max(previous.size, line.size) * 1.55;
        if(brk && paragraph){
          html += "<p>" + esc(paragraph) + "</p>";
          paragraph = "";
        }
        paragraph += (paragraph ? " " : "") + line.text;
        previous = line;
      });
      if(paragraph){
        const biggest = lines.reduce((max, line) => Math.max(max, line.size || 0), 0);
        html += biggest >= median * 1.3 && pageIndex === 0
          ? "<h1>" + esc(paragraph) + "</h1>"
          : "<p>" + esc(paragraph) + "</p>";
      }
    });
    return { html, lines: flat.length };
  }

  function sheetFromPreview(result){
    const tabs = [];
    let dropped = 0;
    result.pages.forEach((page, pageIndex) => {
      const cells = {};
      const lines = page.lines || [];
      lines.forEach((line, row) => {
        if(row >= 10000){ dropped++; return; }
        if(!line.text) return;
        cells["A" + (row + 1)] = line.text;
      });
      const used = Math.min(10000, lines.length);
      tabs.push({
        name: "Page " + (pageIndex + 1), cells: cells, style: {}, charts: [], rules: [],
        validations: [], merges: [], widths: {}, heights: {},
        rows: Math.max(40, used)
      });
    });
    const rows = Math.max(40, tabs.reduce((max, tab) => Math.max(max, tab.rows || 40), 40));
    const cols = 12;
    tabs.forEach(tab => { delete tab.rows; });
    return { tabs, rows, cols, dropped };
  }

  function legacyDeck(xml){
    if(!Odf || typeof Odf.parseXml !== "function") throw new Error("The iWork XML reader is not ready.");
    const document = Odf.parseXml(xml);
    const nodes = collect(document, "slide", []);
    const slides = [];
    nodes.slice(0, 300).forEach(node => {
      const parts = paragraphsOf(node);
      if(!parts.length) return;
      const title = parts.shift();
      slides.push({
        title: title.slice(0, 500),
        body: parts.join("\n").slice(0, 20000),
        titleHtml: esc(title), bodyHtml: parts.map(esc).join("<br>"),
        notes: "", img: "", images: [], layout: parts.length ? "content" : "title",
        tables: [], builds: {}
      });
    });
    if(!slides.length) throw new Error("That Keynote file has no slide text Quartet can read.");
    return {
      accent: "#f2c35b", theme: "crown", index: 0, transition: "none", numbers: false,
      master: { bg: "", ink: "", font: "", title: 100, body: 100 },
      layouts: {}, slides
    };
  }

  async function read(ctx){
    const ext = String((ctx && ctx.ext) || "").toLowerCase();
    const kind = KINDS[ext];
    if(!kind) throw new Error("Quartet cannot open that iWork file.");

    /* iWork '09 XML is the document itself, so it wins when both it and a
       QuickLook preview are present. The preview is the fallback for the
       newer IWA packages, whose schema Quartet does not parse. */
    const xml = await indexXml(ctx);
    if(xml){
      if(!Odf || typeof Odf.parseXml !== "function") throw new Error("The iWork XML reader is not ready.");
      if(kind.kind === "deck"){
        return { kind: "deck", preview: false, deck: legacyDeck(xml.text), label: labelOf(ctx.name) };
      }
      const parts = paragraphsOf(Odf.parseXml(xml.text));
      if(!parts.length) throw new Error("That iWork file has no text Quartet can read.");
      if(kind.kind === "text"){
        return { kind: "text", preview: false, lines: parts.length,
          html: parts.map(text => "<p>" + esc(text) + "</p>").join(""), label: labelOf(ctx.name) };
      }
      const cells = {};
      const kept = parts.slice(0, 10000);
      kept.forEach((text, row) => { cells["A" + (row + 1)] = text; });
      return {
        kind: "sheet", preview: false, label: labelOf(ctx.name), dropped: parts.length - kept.length,
        tabs: [{ name: "Sheet1", cells: cells, style: {}, charts: [], rules: [],
          validations: [], merges: [], widths: {}, heights: {} }],
        rows: Math.max(40, kept.length), cols: 12
      };
    }

    const pdf = previewEntry(ctx);
    if(pdf){
      const api = pdfApi();
      if(!api || typeof api.read !== "function"){
        throw new Error("Reading the iWork preview needs the PDF reader in this build.");
      }
      const result = await api.read(ctx.entries[pdf], { name: ctx.name });
      if(kind.kind === "text"){
        const built = pageHtml(result);
        return { kind: "text", preview: true, html: built.html, lines: built.lines,
          pages: result.pages.length, label: labelOf(ctx.name) };
      }
      if(kind.kind === "sheet"){
        const built = sheetFromPreview(result);
        if(!built.tabs.some(tab => Object.keys(tab.cells).length)){
          throw new Error("The preview PDF of that Numbers file has no text Quartet can read.");
        }
        return Object.assign({ kind: "sheet", preview: true, pages: result.pages.length,
          label: labelOf(ctx.name) }, built);
      }
      if(!result.pages.length || (!result.textBlocks && !result.pictures && !result.shapes)){
        throw new Error("The preview PDF of that Keynote file has no readable page.");
      }
      return { kind: "deck", preview: true, pages: result.pages.length,
        deck: api.deckFrom(result, ctx.name), label: labelOf(ctx.name) };
    }

    throw new Error("This is a newer iWork package without a preview PDF. " +
      "Open it in Apple Pages, Numbers or Keynote and export to PDF, DOCX, XLSX or PPTX first.");
  }

  async function open(ctx){
    const A = root.App;
    const parsed = await read(ctx);
    if(parsed.kind === "text"){
      const meta = A.apps.docs.createWith(parsed.html, parsed.label);
      A.toast(parsed.preview
        ? "Imported " + parsed.lines + " preview text lines from " + ctx.name +
          " — the package uses Apple's newer IWA format, so the preview PDF supplied the text."
        : "Imported " + parsed.lines + " paragraphs from a legacy iWork Pages file.");
      return meta;
    }
    if(parsed.kind === "sheet"){
      const meta = A.files.create("sheet", parsed.label, {
        active: 0, rows: parsed.rows, cols: parsed.cols,
        freeze: false, freezeCol: false, tabs: parsed.tabs
      });
      A.apps.sheets.open(meta.id);
      A.toast(parsed.preview
        ? "Imported " + parsed.pages + " preview page" + (parsed.pages === 1 ? "" : "s") +
          " from " + ctx.name + " into one column per page — the IWA package itself is not parsed."
        : "Imported " + Object.keys(parsed.tabs[0].cells).length + " text lines from a legacy Numbers file" +
          (parsed.dropped ? " \u00b7 " + parsed.dropped + " beyond the grid skipped" : "") +
          " — rows and columns are not rebuilt.");
      return meta;
    }
    const meta = A.files.create("deck", parsed.label, parsed.deck);
    A.apps.slides.open(meta.id);
    A.toast(parsed.preview
      ? "Imported " + parsed.deck.slides.length + " preview page" +
        (parsed.deck.slides.length === 1 ? "" : "s") + " from " + ctx.name +
        " as slides — the IWA package itself is not parsed."
      : "Imported " + parsed.deck.slides.length + " slide" +
        (parsed.deck.slides.length === 1 ? "" : "s") + " from a legacy iWork Keynote file.");
    return meta;
  }

  function register(registry){
    if(!registry || typeof registry.register !== "function") return;
    [["pages", "docs"], ["numbers", "sheets"], ["key", "slides"]].forEach(pair => {
      registry.register({
        id: "iwork-" + pair[0],
        app: pair[1],
        label: KINDS[pair[0]].label,
        exts: [pair[0]],
        run(ctx){ return open(ctx); }
      });
    });
  }

  const API = { read, open, pageHtml, sheetFromPreview, legacyDeck, paragraphsOf, register };

  if(root){
    App.formats = App.formats || {};
    App.formats.iwork = API;
    if(App.importers) register(App.importers);
  }
  if(typeof module === "object" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : null);
