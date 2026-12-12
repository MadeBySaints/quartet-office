(function(root){
  "use strict";

  /* OpenDocument drawings (.odg) use the same draw:page / draw:frame vocabulary
     as .odp. The packaged ODF reader already turns that into slide text,
     pictures and tables, so a drawing opens as a deck of its pages. Vector
     shapes (lines, paths, circles) are not part of the slide model; they are
     counted and named as skipped instead of being drawn as fake text. */

  const App = (root && root.App) || {};
  const Odf = App.odf || (typeof require === "function" ? require("./odf.js") : null);

  const PICTURE = /^(Pictures|Object)\//i;
  const IMAGE = /\.(png|jpe?g|gif|bmp|svg|webp)$/i;
  const SHAPES = {
    "draw:path": 1, "draw:circle": 1, "draw:ellipse": 1, "draw:rect": 1,
    "draw:line": 1, "draw:polygon": 1, "draw:polyline": 1, "draw:connector": 1
  };

  function labelOf(name){
    const label = String(name || "Imported drawing").replace(/\.[a-z0-9]{1,10}$/i, "").trim();
    return (label || "Imported drawing").slice(0, 80);
  }

  function namesOf(ctx){
    if(ctx && typeof ctx.names === "function") return ctx.names();
    return Object.keys((ctx && ctx.entries) || {});
  }

  function mediaOf(ctx){
    const media = {};
    namesOf(ctx).forEach(name => {
      if(!PICTURE.test(name) || !IMAGE.test(name)) return;
      const url = typeof ctx.dataUrl === "function" ? ctx.dataUrl(name) : "";
      if(!url) return;
      media[name] = url;
      try { media[decodeURIComponent(name)] = url; } catch(e){}
    });
    return media;
  }

  function countShapes(xml){
    if(!xml || !Odf || typeof Odf.parseXml !== "function") return 0;
    const stack = [Odf.parseXml(xml)];
    let count = 0;
    let guard = 0;
    while(stack.length && guard++ < 200000){
      const node = stack.pop();
      if(SHAPES[node.name]) count++;
      (node.children || []).forEach(child => stack.push(child));
    }
    return count;
  }

  function read(ctx){
    if(!ctx || !ctx.entries) throw new Error("That drawing is not a readable .odg package.");
    const content = typeof ctx.entryText === "function" ? ctx.entryText("content.xml") : "";
    if(!content || !/<office:drawing[\s>]/i.test(content)){
      throw new Error("That file is not an OpenDocument drawing.");
    }
    const styles = typeof ctx.entryText === "function" ? ctx.entryText("styles.xml") : "";
    const parsed = Odf.readDeck({ content: content, styles: styles, media: mediaOf(ctx) });
    parsed.shapes = countShapes(content);
    if(!parsed.slides.length) throw new Error("That drawing has no pages Quartet can read.");
    return parsed;
  }

  function register(registry){
    if(!registry || typeof registry.register !== "function") return;
    registry.register({
      id: "odf-drawing",
      app: "slides",
      label: "OpenDocument drawing",
      exts: ["odg"],
      run(ctx){
        const A = root.App;
        const parsed = read(ctx);
        const meta = A.files.create("deck", labelOf(ctx.name), {
          accent: "#f2c35b", theme: "crown", index: 0, transition: "none", numbers: false,
          master: { bg: "", ink: "", font: "", title: 100, body: 100 },
          layouts: {}, slides: parsed.slides
        });
        A.apps.slides.open(meta.id);
        const skipped = (parsed.dropped || 0) + (parsed.shapes || 0);
        A.toast("Imported " + parsed.slides.length +
          (parsed.slides.length === 1 ? " drawing page" : " drawing pages") + " from " + ctx.name +
          (skipped ? " \u00b7 " + skipped + " vector shape" + (skipped === 1 ? "" : "s") +
            " not imported" : ""));
        return meta;
      }
    });
  }

  const API = { read, mediaOf, countShapes, register };

  if(root){
    App.formats = App.formats || {};
    App.formats.odg = API;
    if(App.importers) register(App.importers);
  }
  if(typeof module === "object" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : null);
