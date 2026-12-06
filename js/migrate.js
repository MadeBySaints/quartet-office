/* Migration from the pre-2.0 single-document keys (`lite.doc`, `lite.sheet`,
   `lite.deck`) into the file index. It takes the reader and the create
   callback, so node:test can exercise every shape without a browser. */
(function(root){
  "use strict";

  function migrateLegacy(legacy, create){
    let created = 0;
    const make = (kind, name, data) => {
      create(kind, name, data);
      created++;
    };

    const doc = legacy("lite.doc");
    if(doc && (doc.body || doc.title)){
      make("doc", doc.name || doc.title || "Untitled document", { html: doc.body || "" });
    }

    const sheet = legacy("lite.sheet");
    if(sheet){
      if(Array.isArray(sheet.tabs) && sheet.tabs.length){
        make("sheet", sheet.name || "Untitled workbook", {
          active: sheet.active || 0,
          tabs: sheet.tabs.map(t => ({
            name: t.name || "Sheet",
            cells: t.cells || {},
            style: t.style || {},
            charts: t.charts || []
          }))
        });
      } else if(sheet.cells){
        const style = {};
        Object.keys(sheet.bold || {}).forEach(ref => { style[ref] = { b: 1 }; });
        make("sheet", sheet.name || "Untitled workbook", {
          active: 0,
          tabs: [{ name: "Sheet1", cells: sheet.cells, style, charts: [] }]
        });
      }
    }

    const deck = legacy("lite.deck");
    if(deck && Array.isArray(deck.slides) && deck.slides.length){
      make("deck", deck.name || "Untitled deck", {
        accent: deck.accent || "#c43e1c",
        index: 0,
        slides: deck.slides.map(s => ({
          title: s.title || "", body: s.body || "", notes: s.notes || "", img: s.img || ""
        }))
      });
    }

    return created;
  }

  const api = { migrateLegacy };
  root.App = root.App || {};
  root.App.Migration = api;
  if(typeof module === "object" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
