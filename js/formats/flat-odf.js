(function(root){
  "use strict";

  /* Flat OpenDocument files (.fodt/.fods/.fodp) put the styles, the automatic
     styles and the body in one XML document instead of a ZIP. The body is the
     same vocabulary the packaged readers already understand, so this module
     hands the one document to js/formats/odf.js twice (content and styles) and
     maps the result to the editor's shapes. No DOM, so node:test can load it. */

  const App = (root && root.App) || {};
  const Odf = App.odf || (typeof require === "function" ? require("./odf.js") : null);

  function attr(node, name){
    return node && node.attrs ? String(node.attrs[name] || "") : "";
  }

  function rootOf(document){
    const children = (document && document.children) || [];
    for(let i = 0; i < children.length; i++){
      if(children[i].name === "office:document") return children[i];
    }
    return document;
  }

  function labelOf(name){
    const label = String(name || "Imported file").replace(/\.[a-z0-9]{1,10}$/i, "").trim();
    return (label || "Imported file").slice(0, 80);
  }

  function kindOf(document){
    const mimetype = attr(rootOf(document), "office:mimetype").toLowerCase();
    if(mimetype.indexOf("spreadsheet") !== -1) return "sheet";
    if(mimetype.indexOf("presentation") !== -1 || mimetype.indexOf("graphics") !== -1) return "deck";
    if(mimetype.indexOf("text") !== -1) return "text";
    return "";
  }

  function findBody(document){
    const stack = [rootOf(document)];
    let guard = 0;
    while(stack.length && guard++ < 50000){
      const node = stack.shift();
      if(node.name === "office:text") return "text";
      if(node.name === "office:spreadsheet") return "sheet";
      if(node.name === "office:presentation" || node.name === "office:drawing") return "deck";
      (node.children || []).forEach(child => stack.push(child));
    }
    return "";
  }

  /* The returned object names the kind so a .fods opened from the wrong app can
     be refused with a useful message instead of a parse error. */
  function read(xml){
    const text = String(xml == null ? "" : xml);
    if(!/<office:document[\s>]/i.test(text)){
      throw new Error("That file is not a flat OpenDocument file.");
    }
    const document = Odf.parseXml(text);
    const kind = kindOf(document) || findBody(document);
    if(!kind) throw new Error("That flat OpenDocument file has no readable body.");
    if(kind === "text"){
      return { kind: kind, result: Odf.readText({ content: text, styles: text, media: {} }) };
    }
    if(kind === "sheet"){
      return { kind: kind, result: Odf.readSheet({ content: text, styles: text }) };
    }
    return { kind: kind, result: Odf.readDeck({ content: text, styles: text, media: {} }) };
  }

  function readText(xml){
    const parsed = read(xml);
    if(parsed.kind !== "text") throw new Error("That flat file is not an OpenDocument text document.");
    return parsed.result;
  }

  function readSheet(xml){
    const parsed = read(xml);
    if(parsed.kind !== "sheet") throw new Error("That flat file is not an OpenDocument spreadsheet.");
    return parsed.result;
  }

  function readDeck(xml){
    const parsed = read(xml);
    if(parsed.kind !== "deck") throw new Error("That flat file is not an OpenDocument presentation.");
    return parsed.result;
  }

  function register(registry){
    if(!registry || typeof registry.register !== "function") return;

    registry.register({
      id: "flat-odf-text",
      app: "docs",
      label: "Flat OpenDocument text",
      exts: ["fodt"],
      run(ctx){
        const A = root.App;
        const parsed = readText(ctx.text());
        const meta = A.apps.docs.createWith(parsed.html, labelOf(ctx.name));
        A.toast("Imported " + parsed.blocks + (parsed.blocks === 1 ? " block" : " blocks") +
          " from " + ctx.name + " (flat ODF)" + (parsed.dropped ? " \u00b7 " + parsed.dropped +
          " unsupported item" + (parsed.dropped === 1 ? "" : "s") + " skipped" : ""));
        return meta;
      }
    });

    registry.register({
      id: "flat-odf-sheet",
      app: "sheets",
      label: "Flat OpenDocument workbook",
      exts: ["fods"],
      run(ctx){
        const A = root.App;
        const parsed = readSheet(ctx.text());
        const meta = A.files.create("sheet", labelOf(ctx.name), {
          active: 0, rows: parsed.rows, cols: parsed.cols,
          freeze: false, freezeCol: false, tabs: parsed.tabs
        });
        A.apps.sheets.open(meta.id);
        A.toast("Imported " + parsed.tabs.length + (parsed.tabs.length === 1 ? " sheet" : " sheets") +
          " from " + ctx.name + " (flat ODF)" + (parsed.dropped ? " \u00b7 " + parsed.dropped +
          " repeated row" + (parsed.dropped === 1 ? "" : "s") + " beyond the grid were skipped" : ""));
        return meta;
      }
    });

    registry.register({
      id: "flat-odf-deck",
      app: "slides",
      label: "Flat OpenDocument presentation",
      exts: ["fodp"],
      run(ctx){
        const A = root.App;
        const parsed = readDeck(ctx.text());
        const meta = A.files.create("deck", labelOf(ctx.name), {
          accent: "#f2c35b", theme: "crown", index: 0, transition: "none", numbers: false,
          master: { bg: "", ink: "", font: "", title: 100, body: 100 },
          layouts: {}, slides: parsed.slides
        });
        A.apps.slides.open(meta.id);
        A.toast("Imported " + parsed.slides.length + (parsed.slides.length === 1 ? " slide" : " slides") +
          " from " + ctx.name + " (flat ODF)" + (parsed.dropped ? " \u00b7 " + parsed.dropped +
          " unsupported item" + (parsed.dropped === 1 ? "" : "s") + " skipped" : ""));
        return meta;
      }
    });
  }

  const API = { read, readText, readSheet, readDeck, register };

  if(root){
    App.formats = App.formats || {};
    App.formats.flatOdf = API;
    if(App.importers) register(App.importers);
  }
  if(typeof module === "object" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : null);
