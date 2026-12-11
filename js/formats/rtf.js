(function(root){
  "use strict";

  /* RTF is a tree of groups and control words. This reader keeps the things a
     writer cares about: paragraphs, bold/italic/underline, bullets and numbered
     items, simple tables and Windows-1252 text. Fonts, colours, images, fields
     and headers are skipped rather than guessed at. No DOM, so node:test can
     load it. */

  const CP1252 = {
    0x80: "\u20AC", 0x82: "\u201A", 0x83: "\u0192", 0x84: "\u201E", 0x85: "\u2026",
    0x86: "\u2020", 0x87: "\u2021", 0x88: "\u02C6", 0x89: "\u2030", 0x8A: "\u0160",
    0x8B: "\u2039", 0x8C: "\u0152", 0x8E: "\u017D", 0x91: "\u2018", 0x92: "\u2019",
    0x93: "\u201C", 0x94: "\u201D", 0x95: "\u2022", 0x96: "\u2013", 0x97: "\u2014",
    0x98: "\u02DC", 0x99: "\u2122", 0x9A: "\u0161", 0x9B: "\u203A", 0x9C: "\u0153",
    0x9E: "\u017E", 0x9F: "\u0178"
  };

  const SKIP = {
    fonttbl: 1, colortbl: 1, stylesheet: 1, info: 1, pict: 1, object: 1,
    header: 1, headerl: 1, headerr: 1, headerf: 1, footer: 1, footerl: 1,
    footerr: 1, footerf: 1, footnote: 1, fldinst: 1, datastore: 1,
    listtable: 1, listoverridetable: 1, revtbl: 1, rsidtbl: 1,
    generator: 1, themedata: 1, colorschememapping: 1, latentstyles: 1,
    xmlnstbl: 1, bkmkstart: 1, bkmkend: 1
  };

  function escapeHtml(value){
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function decodeHex(hex){
    const code = parseInt(hex, 16);
    if(isNaN(code)) return "";
    return CP1252[code] || String.fromCharCode(code);
  }

  function toHtml(source){
    const text = String(source == null ? "" : source);
    if(!/^\s*\{\\rtf/i.test(text)) throw new Error("That file is not an RTF document.");

    let state = { bold: false, italic: false, underline: false, size: 0, indent: 0, fallbacks: 1 };
    const stack = [];
    let depth = 0;
    let skipTo = -1;
    let out = [];
    let para = "";
    let openList = null;
    let pendingList = null;
    let pendingOrdered = false;
    let capture = null;
    let table = null;
    let cell = "";
    let cellOpen = false;
    let skipFallback = 0;
    let textRun = "";

    function wrapped(value){
      if(!value) return "";
      let html = value;
      if(state.underline) html = "<u>" + html + "</u>";
      if(state.italic) html = "<i>" + html + "</i>";
      if(state.bold) html = "<b>" + html + "</b>";
      return html;
    }

    function addBlock(html, listType){
      if(listType){
        if(openList !== listType){
          if(openList) out.push("</" + openList + ">");
          out.push("<" + listType + ">");
          openList = listType;
        }
        out.push("<li>" + (html || "") + "</li>");
        return;
      }
      if(openList){
        out.push("</" + openList + ">");
        openList = null;
      }
      if(html && html.trim()) out.push("<p>" + html + "</p>");
    }

    function flushText(){
      if(!textRun) return;
      const value = wrapped(escapeHtml(textRun));
      textRun = "";
      if(table && !cellOpen && !table.row.length) flushTable();
      if(table) cell += value;
      else para += value;
    }

    function flushParagraph(){
      flushText();
      if(table && !cellOpen) flushTable();
      const html = para.trim();
      para = "";
      let listType = null;
      if(pendingList !== null){
        listType = (pendingOrdered || /^[\dIVX]+[.)]/.test(pendingList)) ? "ol" : "ul";
      } else if(state.indent > 0){
        listType = pendingOrdered ? "ol" : "ul";
      }
      pendingList = null;
      pendingOrdered = false;
      addBlock(html, listType);
    }

    function startTable(){
      if(!table) table = { rows: [], row: [], header: false };
      cell = "";
      cellOpen = true;
    }

    function pushCell(){
      if(!table) return;
      flushText();
      table.row.push(cell.trim());
      cell = "";
      cellOpen = true;
    }

    function finishRow(){
      if(!table) return;
      flushText();
      if(cell.trim()) table.row.push(cell.trim());
      if(table.row.length) table.rows.push({ cells: table.row, header: table.header });
      table.row = [];
      table.header = false;
      cell = "";
      cellOpen = false;
    }

    function flushTable(){
      if(!table) return;
      finishRow();
      const rows = table.rows;
      table = null;
      cellOpen = false;
      if(!rows.length) return;
      out.push("<table>" + rows.map((row, index) => {
        const tag = index === 0 && row.header ? "th" : "td";
        return "<tr>" + row.cells.map(value => "<" + tag + ">" + value + "</" + tag + ">").join("") + "</tr>";
      }).join("") + "</table>");
    }

    function put(value){
      if(!value) return;
      if(capture){
        capture.text += value.replace(/<[^>]*>/g, "");
        return;
      }
      textRun += value;
    }

    function putMarkup(value){
      if(!value) return;
      if(capture) return;
      flushText();
      if(table) cell += value;
      else para += value;
    }

    function handle(word, param){
      if(skipTo >= 0) return;
      flushText();
      if(SKIP[word]){
        if(depth > 0) skipTo = depth;
        return;
      }

      switch(word){
        case "pard":
          state.indent = 0;
          break;
        case "plain":
          state.bold = state.italic = state.underline = false;
          break;
        case "b": state.bold = param !== "0"; break;
        case "i": state.italic = param !== "0"; break;
        case "ul": state.underline = param !== "0"; break;
        case "ulnone": state.underline = false; break;
        case "fs": state.size = Number(param) || 0; break;
        case "li": state.indent = Number(param) || 0; break;
        case "fi": break;
        case "listtext":
        case "pntext":
          capture = { text: "", depth: depth };
          break;
        case "bullet":
          pendingList = "\u2022";
          break;
        case "pndec":
        case "pnucrm":
        case "pnlcltr":
        case "pnucletter":
          pendingOrdered = true;
          break;
        case "par":
        case "sect":
        case "page":
          if(table && cellOpen){ cell += "<br>"; break; }
          if(table) flushTable();
          flushParagraph();
          break;
        case "line":
          if(capture) capture.text += " ";
          else putMarkup("<br>");
          break;
        case "tab":
          if(capture) capture.text += " ";
          else putMarkup("&nbsp;&nbsp;&nbsp;&nbsp;");
          break;
        case "trowd":
          startTable();
          break;
        case "trhdr":
          if(table) table.header = true;
          break;
        case "cell":
          pushCell();
          break;
        case "row":
          finishRow();
          break;
        case "u": {
          let code = Number(param);
          if(!isFinite(code)) break;
          if(code < 0) code += 65536;
          put(String.fromCharCode(code));
          skipFallback = Math.max(0, state.fallbacks);
          break;
        }
        case "uc":
          state.fallbacks = Number(param) || 1;
          break;
        default:
          break;
      }
    }

    let at = 0;
    while(at < text.length){
      const ch = text[at];

      if(ch === "{"){
        flushText();
        depth++;
        /* Push for every group, including a skipped destination group. The
           matching } always pops; a conditional push lost the outer state. */
        stack.push(Object.assign({}, state));
        at++;
        continue;
      }

      if(ch === "}"){
        flushText();
        if(capture && capture.depth === depth){
          pendingList = capture.text.trim();
          capture = null;
        }
        if(skipTo >= 0 && depth <= skipTo) skipTo = -1;
        if(stack.length) state = stack.pop();
        depth = Math.max(0, depth - 1);
        at++;
        continue;
      }

      if(skipTo >= 0){ at++; continue; }

      if(ch === "\\"){
        const next = text[at + 1] || "";
        if(next === "\\" || next === "{" || next === "}"){
          if(skipFallback > 0){ skipFallback--; }
          else put(next);
          at += 2;
          continue;
        }
        if(next === "'"){
          if(skipFallback > 0){ skipFallback--; }
          else put(decodeHex(text.substr(at + 2, 2)));
          at += 4;
          continue;
        }
        if(next === "*"){
          skipTo = depth;
          at += 2;
          continue;
        }
        if(next === "~"){ put(" "); at += 2; continue; }
        if(next === "-" || next === "_"){ at += 2; continue; }
        if(next === "\n" || next === "\r"){ at += 2; continue; }

        let cursor = at + 1;
        while(cursor < text.length && /[a-zA-Z]/.test(text[cursor])) cursor++;
        const word = text.slice(at + 1, cursor);
        let param = "";
        if(text[cursor] === "-"){ param = "-"; cursor++; }
        while(cursor < text.length && /\d/.test(text[cursor])){
          param += text[cursor];
          cursor++;
        }
        if(text[cursor] === " ") cursor++;
        at = cursor;
        handle(word, param);
        continue;
      }

      if(ch === "\r" || ch === "\n"){ at++; continue; }
      if(skipFallback > 0){ skipFallback--; at++; continue; }
      put(ch);
      at++;
    }

    flushText();
    if(table) flushTable();
    flushParagraph();
    if(openList) out.push("</" + openList + ">");
    return out.join("");
  }

  const api = { toHtml };

  if(root && root.App){
    root.App.formats = root.App.formats || {};
    root.App.formats.rtf = api;
    if(root.App.importers){
      root.App.importers.register({
        id: "rtf",
        app: "docs",
        label: "Rich Text",
        exts: ["rtf"],
        run(ctx){
          const meta = root.App.apps.docs.createWith(api.toHtml(ctx.text()), ctx.name.replace(/\.[^.]+$/, ""));
          root.App.toast("Imported " + ctx.name);
          return meta;
        }
      });
    }
  }
  if(typeof module === "object" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : null);
