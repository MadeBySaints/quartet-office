(function(root){
  "use strict";

  /* Markdown in and out for Docs. The reader is a small CommonMark subset:
     headings, paragraphs, emphasis, code, lists, tables, quotes, links and
     images. The writer handles the HTML the editor produces, so a saved file
     keeps its outline, emphasis, links, lists and tables. No dependency and no
     DOM, so node:test can load both directions. */

  function escapeHtml(value){
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function safeHref(value){
    const href = String(value || "").trim();
    if(/^https?:\/\/[^\s<>"]+$/i.test(href)) return href;
    if(/^mailto:[^\s<>"]+$/i.test(href)) return href;
    if(/^#[A-Za-z0-9_.:-]+$/.test(href)) return href;
    return "";
  }

  function safeImage(value){
    const src = String(value || "").trim();
    if(/^data:image\/(png|jpe?g|gif|bmp|webp);base64,[a-z0-9+/=\s]+$/i.test(src)){
      return src.replace(/\s+/g, "");
    }
    if(/^https?:\/\/[^\s<>"()]+$/i.test(src)) return src;
    return "";
  }

  /* ------------------------------------------------------------- reader */

  const INLINE_CODE = /\u0000(\d+)\u0000/g;

  function inline(source){
    const codes = [];
    let text = String(source == null ? "" : source);
    text = text.replace(/(`+)([\s\S]*?)\1/g, (match, ticks, code) => {
      codes.push("<code>" + escapeHtml(code.trim()) + "</code>");
      return "\u0000" + (codes.length - 1) + "\u0000";
    });

    let out = escapeHtml(text);

    out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (match, alt, src) => {
      const raw = src.replace(/&amp;/g, "&");
      const url = /^data:image\//i.test(raw) ? safeImage(raw) : "";
      return url ? '<img src="' + escapeHtml(url) + '" alt="' + alt + '">' : alt;
    });

    out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (match, label, href) => {
      const url = safeHref(href.replace(/&amp;/g, "&"));
      return url ? '<a href="' + escapeHtml(url) + '">' + label + "</a>" : label;
    });

    out = out.replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
      .replace(/__([^_]+)__/g, "<b>$1</b>")
      .replace(/~~([^~]+)~~/g, "<s>$1</s>")
      .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<i>$2</i>")
      .replace(/(^|[^_])_([^_\n]+)_/g, "$1<i>$2</i>");

    return out.replace(INLINE_CODE, (match, index) => codes[Number(index)] || "");
  }

  function indentOf(line){
    return String(line).replace(/\t/g, "  ").match(/^ */)[0].length;
  }

  function itemOf(line){
    const match = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(String(line));
    if(!match) return null;
    return {
      indent: match[1].replace(/\t/g, "  ").length,
      type: /\d/.test(match[2]) ? "ol" : "ul",
      marker: match[2],
      text: match[3]
    };
  }

  function renderList(lines, start){
    const base = itemOf(lines[start]).indent;
    const type = itemOf(lines[start]).type;
    let html = "<" + type + ">";
    let at = start;

    while(at < lines.length){
      const item = itemOf(lines[at]);
      if(!item || item.indent !== base || item.type !== type) break;
      html += "<li>" + inline(item.text);
      at++;

      let next = at;
      while(next < lines.length && !lines[next].trim()) next++;
      const child = next < lines.length ? itemOf(lines[next]) : null;
      if(child && child.indent > base){
        const nested = renderList(lines, next);
        html += nested.html;
        at = nested.next;
      } else {
        while(at < lines.length && lines[at].trim() && !itemOf(lines[at])){
          html += " " + inline(lines[at].trim());
          at++;
        }
      }
      html += "</li>";
    }

    return { html: html + "</" + type + ">", next: at };
  }

  function cellsOf(line){
    let text = String(line).trim();
    if(text.charAt(0) === "|") text = text.slice(1);
    if(text.charAt(text.length - 1) === "|") text = text.slice(0, -1);
    return text.split("|").map(cell => cell.trim());
  }

  function tableAt(lines, index){
    if(index + 1 >= lines.length || lines[index].indexOf("|") === -1) return null;
    const head = cellsOf(lines[index]);
    const rule = cellsOf(lines[index + 1]);
    if(!head.length || rule.length !== head.length) return null;
    if(!rule.every(cell => /^:?-{3,}:?$/.test(cell))) return null;

    const rows = [];
    let at = index + 2;
    while(at < lines.length && lines[at].indexOf("|") !== -1 && lines[at].trim()){
      const cells = cellsOf(lines[at]);
      while(cells.length < head.length) cells.push("");
      rows.push(cells.slice(0, head.length));
      at++;
    }

    let html = "<table><thead><tr>" + head.map(cell => "<th>" + inline(cell) + "</th>").join("") +
      "</tr></thead><tbody>" +
      rows.map(row => "<tr>" + row.map(cell => "<td>" + inline(cell) + "</td>").join("") + "</tr>").join("") +
      "</tbody></table>";
    return { html, next: at };
  }

  function isRule(line){
    return /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(String(line));
  }

  function startsBlock(line){
    return /^\s*(#{1,6}\s|```|~~~|>|\||[-*+]\s|\d+[.)]\s)/.test(String(line)) || isRule(line);
  }

  function toHtml(source){
    const lines = String(source == null ? "" : source).replace(/\r\n?/g, "\n").split("\n");
    const out = [];
    let at = 0;

    while(at < lines.length){
      const line = lines[at];
      if(!line.trim()){ at++; continue; }

      const fence = /^\s*(```|~~~)/.exec(line);
      if(fence){
        const mark = fence[1];
        const body = [];
        at++;
        while(at < lines.length && lines[at].trim().indexOf(mark) !== 0){
          body.push(lines[at]);
          at++;
        }
        if(at < lines.length) at++;
        out.push("<pre><code>" + escapeHtml(body.join("\n")) + "</code></pre>");
        continue;
      }

      const heading = /^\s*(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
      if(heading){
        out.push("<h" + heading[1].length + ">" + inline(heading[2]) + "</h" + heading[1].length + ">");
        at++;
        continue;
      }

      if(isRule(line)){
        out.push("<hr>");
        at++;
        continue;
      }

      const table = tableAt(lines, at);
      if(table){
        out.push(table.html);
        at = table.next;
        continue;
      }

      if(/^\s*>/.test(line)){
        const quote = [];
        while(at < lines.length && /^\s*>/.test(lines[at])){
          quote.push(lines[at].replace(/^\s*>\s?/, ""));
          at++;
        }
        out.push("<blockquote>" + toHtml(quote.join("\n")) + "</blockquote>");
        continue;
      }

      if(itemOf(line)){
        const nested = renderList(lines, at);
        out.push(nested.html);
        at = nested.next;
        continue;
      }

      const paragraph = [line.trim()];
      at++;
      while(at < lines.length && lines[at].trim() && !startsBlock(lines[at])) {
        paragraph.push(lines[at].trim());
        at++;
      }
      const joined = paragraph.map((text, index) =>
        inline(text) + (index < paragraph.length - 1 ? (/\s{2}$/.test(paragraph[index]) ? "<br>" : " ") : "")
      ).join("");
      out.push("<p>" + joined + "</p>");
    }

    return out.join("");
  }

  /* ------------------------------------------------------------- writer */

  function decodeEntities(text){
    return String(text == null ? "" : text)
      .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&#39;/gi, "'")
      .replace(/&#(\d+);/g, (match, code) => String.fromCharCode(Number(code)));
  }

  function escapeMd(text){
    return String(text == null ? "" : text).replace(/([\\`*_[\]])/g, "\\$1");
  }

  function attr(tag, name){
    const match = new RegExp("\\b" + name + "\\s*=\\s*(\"([^\"]*)\"|'([^']*)')", "i").exec(tag);
    return match ? decodeEntities(match[2] != null ? match[2] : match[3]) : "";
  }

  function fromHtml(html){
    const tokens = String(html == null ? "" : html).match(/<[^>]*>|[^<]+/g) || [];
    let out = "";
    let pre = false;
    let preText = "";
    let listStack = [];
    let table = null;
    let link = null;
    let quoteStart = -1;
    let quoteDepth = 0;

    const blank = () => {
      if(!out) return;
      out = out.replace(/[ \t]+$/, "").replace(/\n+$/, "");
      if(out) out += "\n\n";
    };
    const line = () => {
      if(out && out.charAt(out.length - 1) !== "\n") out += "\n";
    };
    const put = text => {
      if(table && table.cell !== null) table.cell += text;
      else out += text;
    };

    for(const token of tokens){
      if(pre){
        if(/^<\/pre/i.test(token)){
          out += preText.replace(/\n+$/, "") + "\n```\n\n";
          pre = false;
          preText = "";
        } else {
          preText += decodeEntities(token);
        }
        continue;
      }

      if(token.charAt(0) !== "<"){
        const text = decodeEntities(token).replace(/\s+/g, " ");
        if(text) put(escapeMd(text));
        continue;
      }

      const parsed = /^<\s*(\/?)\s*([a-z0-9]+)/i.exec(token);
      if(!parsed) continue;
      const closing = parsed[1] === "/";
      const tag = parsed[2].toLowerCase();

      if(tag === "pre" && !closing){
        blank();
        out += "```\n";
        pre = true;
        preText = "";
        continue;
      }

      if(tag === "br"){ put("  \n"); continue; }

      if(tag === "h" || /^h[1-6]$/.test(tag)){
        if(!closing){
          blank();
          out += "#".repeat(Number(tag.replace("h", ""))) + " ";
        } else {
          blank();
        }
        continue;
      }

      if(tag === "p" || tag === "div" || tag === "figure" || tag === "figcaption"){
        if(!closing) blank();
        else blank();
        continue;
      }

      if(tag === "blockquote"){
        if(!closing){
          blank();
          quoteDepth++;
          quoteStart = out.length;
        } else if(quoteStart >= 0){
          const inner = out.slice(quoteStart).replace(/^\n+|\n+$/g, "");
          out = out.slice(0, quoteStart) +
            inner.split("\n").map(text => "> " + text).join("\n") + "\n\n";
          quoteStart = -1;
          quoteDepth = Math.max(0, quoteDepth - 1);
        }
        continue;
      }

      if(tag === "b" || tag === "strong"){ put("**"); continue; }
      if(tag === "i" || tag === "em"){ put("*"); continue; }
      if(tag === "s" || tag === "strike" || tag === "del"){ put("~~"); continue; }
      if(tag === "u"){ put(closing ? "</u>" : "<u>"); continue; }

      if(tag === "code"){
        if(!pre) put("`");
        continue;
      }

      if(tag === "a"){
        if(!closing){
          link = safeHref(attr(token, "href"));
          put("[");
        } else {
          put(link ? "](" + link + ")" : "]");
          link = null;
        }
        continue;
      }

      if(tag === "img" && !closing){
        const src = safeImage(attr(token, "src"));
        if(src) put("![" + attr(token, "alt").replace(/[\[\]]/g, "") + "](" + src + ")");
        continue;
      }

      if(tag === "hr"){
        blank();
        out += "---\n\n";
        continue;
      }

      if(tag === "ul" || tag === "ol"){
        if(!closing){
          blank();
          listStack.push(tag);
        } else {
          listStack.pop();
          if(!listStack.length) blank();
        }
        continue;
      }

      if(tag === "li"){
        if(!closing){
          line();
          const marker = listStack.length && listStack[listStack.length - 1] === "ol" ? "1. " : "- ";
          put("  ".repeat(Math.max(0, listStack.length - 1)) + marker);
        }
        continue;
      }

      if(tag === "table"){
        if(!closing){
          blank();
          table = { rows: [] };
        } else if(table){
          const rows = table.rows.filter(row => row && row.length);
          if(rows.length){
            out += "| " + rows[0].join(" | ") + " |\n";
            out += "|" + rows[0].map(() => " --- |").join("") + "\n";
            rows.slice(1).forEach(row => { out += "| " + row.join(" | ") + " |\n"; });
            out += "\n";
          }
          table = null;
        }
        continue;
      }

      if(tag === "tr"){
        if(table){
          if(closing){
            if(table.row && table.row.length) table.rows.push(table.row);
            table.row = [];
          } else {
            table.row = [];
          }
        }
        continue;
      }
      if(tag === "td" || tag === "th"){
        if(table){
          if(!closing) table.cell = "";
          else {
            (table.row = table.row || []).push((table.cell || "").replace(/\s+/g, " ").trim());
            table.cell = null;
          }
        }
        continue;
      }
    }

    return out.replace(/\n{3,}/g, "\n\n").replace(/[ \t]+\n/g, "\n").trim();
  }

  const api = { toHtml, fromHtml, inline, safeHref, safeImage, escapeHtml };

  if(root && root.App){
    root.App.formats = root.App.formats || {};
    root.App.formats.markdown = api;
    if(root.App.importers){
      root.App.importers.register({
        id: "markdown",
        app: "docs",
        label: "Markdown",
        exts: ["md", "markdown"],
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
