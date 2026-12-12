(function(root){
  "use strict";

  /* SYLK (.slk) is a text stream of semicolon-separated records. X and Y are
     1-based coordinates; K carries the value. Formats and names are skipped. */

  const Legacy = (typeof module === "object" && module.exports)
    ? require("./legacy-sheets.js")
    : (root.App.formats && root.App.formats.legacySheets);

  const MAX_ROWS = 10000;
  const MAX_COLS = 256;

  function fields(line){
    const out = [];
    let current = "";
    let quoted = false;
    for(let at = 0; at < line.length; at++){
      const ch = line[at];
      if(ch === '"'){
        quoted = !quoted;
        current += ch;
      } else if(ch === ";" && !quoted){
        out.push(current);
        current = "";
      } else {
        current += ch;
      }
    }
    out.push(current);
    return out;
  }

  function valueOf(raw){
    const text = String(raw || "");
    if(text.charAt(0) === '"') return text.slice(1, -1).replace(/""/g, '"');
    return text;
  }

  function read(text){
    const lines = String(text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
    const cells = {};
    let col = -1, row = -1;
    lines.forEach(line => {
      if(!line || /^;E/i.test(line)) return;
      fields(line).forEach(part => {
        if(!part) return;
        const code = part.charAt(0).toUpperCase();
        const body = part.slice(1);
        if(code === "C"){
          col = -1; row = -1;
        } else if(code === "X"){
          col = parseInt(body, 10) - 1;
        } else if(code === "Y"){
          row = parseInt(body, 10) - 1;
        } else if(code === "K"){
          if(row < 0 || col < 0 || row >= MAX_ROWS || col >= MAX_COLS) return;
          const value = valueOf(body);
          if(value !== "") cells[Legacy.refOf(row, col)] = value;
        }
      });
    });
    return [Legacy.buildSheet("Sheet1", cells, {}, [])];
  }

  if(root && root.App && root.App.importers){
    root.App.importers.register({
      id: "slk",
      app: "sheets",
      label: "SYLK worksheet",
      exts: ["slk"],
      run(ctx){
        const sheets = read(ctx.text());
        return Legacy.openWorkbook(sheets, ctx.name,
          "cell values; formatting, names and extra sheets were not kept");
      }
    });
  }

  const api = { read: read };
  if(typeof module === "object" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : null);
