/* A dependency-free OpenDocument reader.
   A .odt/.ods/.odp is a ZIP of XML parts. The shell expands the container and
   hands over content.xml, styles.xml and the pictures; this module maps them
   to the editor's document, workbook and deck shapes. It is structural, not a
   LibreOffice clone: unsupported objects are counted and named, never guessed. */
(function(root){
  "use strict";

  const App = (root && root.App) || {};

  function esc(value){
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function decode(value){
    return String(value == null ? "" : value).replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (all, code) => {
      const low = code.toLowerCase();
      if(low === "amp") return "&";
      if(low === "lt") return "<";
      if(low === "gt") return ">";
      if(low === "quot") return '"';
      if(low === "apos") return "'";
      const n = low.charAt(1) === "x" ? parseInt(low.slice(2), 16) : parseInt(low.slice(1), 10);
      return isNaN(n) ? all : String.fromCharCode(n);
    });
  }

  /* A small XML parser, the same shape js/docx.js uses. ODF only needs
     elements, attributes and text, and this code must run under node:test
     without a DOM. Prefixes stay part of the element name. */
  function parseXml(text){
    const rootNode = { name: "#document", attrs: {}, children: [], text: "" };
    const stack = [rootNode];
    const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE[^>]*>|<\/\s*([\w:.-]+)\s*>|<\s*([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
    let m;
    while((m = re.exec(String(text || ""))) !== null){
      if(m[1] != null){
        stack[stack.length - 1].children.push({ name: "#text", attrs: {}, children: [], text: m[1] });
      } else if(m[2]){
        for(let i = stack.length - 1; i > 0; i--){
          if(stack[i].name === m[2]){ stack.length = i; break; }
        }
      } else if(m[3]){
        const node = { name: m[3], attrs: {}, children: [], text: "" };
        const attrs = m[4] || "";
        const ar = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
        let a;
        while((a = ar.exec(attrs)) !== null) node.attrs[a[1]] = decode(a[2] !== undefined ? a[2] : a[3]);
        stack[stack.length - 1].children.push(node);
        if(!m[5]) stack.push(node);
      } else if(m[6] != null){
        stack[stack.length - 1].children.push({ name: "#text", attrs: {}, children: [], text: decode(m[6]) });
      }
    }
    return rootNode;
  }

  function kids(node, name){
    return node && node.children ? node.children.filter(child => child.name === name) : [];
  }

  function kid(node, name){ return kids(node, name)[0] || null; }

  function all(node, name, out){
    out = out || [];
    if(!node || !node.children) return out;
    node.children.forEach(child => {
      if(child.name === name) out.push(child);
      all(child, name, out);
    });
    return out;
  }

  function attr(node, name){ return node && node.attrs ? String(node.attrs[name] || "") : ""; }

  function num(value){
    const n = parseFloat(String(value == null ? "" : value));
    return isFinite(n) ? n : 0;
  }

  function clamp(value, low, high){ return Math.max(low, Math.min(high, value)); }

  function labelOf(name){
    const label = String(name || "Imported file").replace(/\.[a-z0-9]{1,10}$/i, "").trim();
    return (label || "Imported file").slice(0, 80);
  }

  /* ------------------------------------------------------------- styles */
  /* A style name resolves through its parent. Automatic styles in content.xml
     override named styles from styles.xml. */
  function styleMap(stylesXml, contentXml){
    const map = {};
    [stylesXml, contentXml].forEach(text => {
      if(!text) return;
      all(parseXml(text), "style:style").forEach(style => {
        const name = attr(style, "style:name");
        if(!name) return;
        const props = styleProps(style);
        const parent = attr(style, "style:parent-style-name");
        const prior = map[name] || {};
        map[name] = Object.assign({}, prior, props);
        if(parent) map[name].parent = parent;
      });
    });
    return map;
  }

  function styleProps(style){
    const out = {};
    const text = kid(style, "style:text-properties");
    if(text){
      const weight = attr(text, "fo:font-weight");
      if(weight && (weight === "bold" || weight === "bolder" || Number(weight) >= 600)) out.b = 1;
      if(attr(text, "fo:font-style") === "italic" || attr(text, "fo:font-style") === "oblique") out.i = 1;
      const underline = attr(text, "style:text-underline-style") || attr(text, "text-underline-style");
      if(underline && underline !== "none") out.u = 1;
      const colour = safeColour(attr(text, "fo:color"));
      if(colour) out.c = colour;
    }
    const para = kid(style, "style:paragraph-properties");
    if(para){
      const align = attr(para, "fo:text-align");
      if(align === "center" || align === "right" || align === "left" || align === "justify") out.a = align;
    }
    const cell = kid(style, "style:table-cell-properties");
    if(cell){
      const bg = safeColour(attr(cell, "fo:background-color"));
      if(bg) out.bg = bg;
    }
    const col = kid(style, "style:table-column-properties");
    if(col){
      const width = attr(col, "style:column-width") || attr(col, "fo:column-width");
      if(width) out.width = lengthPx(width);
    }
    return out;
  }

  function resolvedStyle(styles, name){
    const seen = {};
    let out = {};
    let at = name;
    let depth = 0;
    while(at && styles[at] && !seen[at] && depth++ < 12){
      seen[at] = 1;
      const own = styles[at];
      Object.keys(own).forEach(key => { if(key !== "parent" && out[key] == null) out[key] = own[key]; });
      at = own.parent;
    }
    return out;
  }

  function safeColour(value){
    const text = String(value || "").trim();
    if(/^#[0-9a-f]{3}$/i.test(text)) return text;
    if(/^#[0-9a-f]{6}$/i.test(text)) return text;
    return "";
  }

  function lengthPx(value){
    const match = /^(-?[\d.]+)\s*(cm|mm|in|pt|pc|px)?$/i.exec(String(value || "").trim());
    if(!match) return 0;
    const n = parseFloat(match[1]);
    if(!isFinite(n) || n <= 0) return 0;
    const unit = (match[2] || "px").toLowerCase();
    const factor = { cm: 96 / 2.54, mm: 96 / 25.4, in: 96, pt: 96 / 72, pc: 16, px: 1 }[unit] || 1;
    return Math.round(n * factor * 10) / 10;
  }

  /* ------------------------------------------------------------ inline */

  function safeHref(value){
    const href = String(value || "").trim();
    if(/^#[\w:.-]+$/.test(href)) return href;
    if(/^https?:\/\//i.test(href)) return href;
    if(/^mailto:[^\s<>]+$/i.test(href)) return href;
    if(/^quartet:\/\/app\//i.test(href)) return href;
    return "";
  }

  function styleWrap(html, props){
    let out = html;
    if(props.c) out = '<span style="color:' + props.c + '">' + out + "</span>";
    if(props.u) out = "<u>" + out + "</u>";
    if(props.i) out = "<i>" + out + "</i>";
    if(props.b) out = "<b>" + out + "</b>";
    return out;
  }

  function inline(node, cx){
    let out = "";
    (node && node.children ? node.children : []).forEach(child => {
      if(child.name === "#text"){
        out += esc(child.text);
      } else if(child.name === "text:s"){
        out += new Array(clamp(parseInt(attr(child, "text:c") || "1", 10) || 1, 1, 200) + 1).join(" ");
      } else if(child.name === "text:tab"){
        out += " \u00a0 ";
      } else if(child.name === "text:line-break"){
        out += "<br>";
      } else if(child.name === "text:span"){
        const props = resolvedStyle(cx.styles, attr(child, "text:style-name"));
        out += styleWrap(inline(child, cx), props);
      } else if(child.name === "text:a"){
        const href = safeHref(attr(child, "xlink:href") || attr(child, "href"));
        const inner = inline(child, cx);
        out += href ? '<a href="' + esc(href) + '">' + inner + "</a>" : inner;
      } else if(child.name === "draw:frame"){
        out += frameHtml(child, cx);
      } else if(child.name === "text:note"){
        cx.dropped++;
      } else if(child.name === "text:bookmark" || child.name === "text:bookmark-start" ||
                child.name === "text:bookmark-end" || child.name === "text:soft-page-break"){
        /* no visible text */
      } else if(child.name === "text:p" || child.name === "text:h" || child.name === "text:list" ||
                child.name === "table:table"){
        /* block nodes reached through a malformed inline position */
        out += block(child, cx);
      } else {
        out += inline(child, cx);
      }
    });
    return out;
  }

  function paragraphHtml(p, cx, tag){
    const props = resolvedStyle(cx.styles, attr(p, "text:style-name"));
    const inner = inline(p, cx) || "<br>";
    const style = props.a ? ' style="text-align:' + props.a + '"' : "";
    const name = tag || "p";
    return "<" + name + style + ">" + inner + "</" + name + ">";
  }

  function headingTag(p){
    const level = clamp(parseInt(attr(p, "text:outline-level") || "1", 10) || 1, 1, 3);
    return "h" + level;
  }

  function listHtml(list, cx){
    const styleName = attr(list, "text:style-name");
    const ordered = !!(cx.numbered && cx.numbered[styleName]) || isOrderedList(cx.styles, styleName) || cx.ordered;
    const tag = ordered ? "ol" : "ul";
    const items = kids(list, "text:list-item").map(item => {
      let html = "";
      (item.children || []).forEach(child => {
        if(child.name === "text:p" || child.name === "text:h"){
          html += inline(child, cx);
        } else if(child.name === "text:list"){
          html += listHtml(child, cx);
        } else if(child.name === "table:table"){
          html += tableHtml(child, cx);
        } else {
          html += inline(child, cx);
        }
      });
      return "<li>" + (html || "<br>") + "</li>";
    }).join("");
    return "<" + tag + ">" + items + "</" + tag + ">";
  }

  function isOrderedList(styles, name){
    /* A numbered list style is declared once and referenced by name. The
       style map keeps only text properties, so keep a separate marker: the
       caller passes a name that starts with "Numbering" or "LN" when it saw
       text:list-level-style-number. LibreOffice names both kinds freely, so
       this is a hint, not a guarantee. */
    return /(^|[_.-])?(number|numbered|numbering|LN\d)/i.test(String(name || ""));
  }

  function tableHtml(table, cx){
    const rows = [];
    rowsOfTable(table, false).forEach(row => rows.push(row));
    let body = "";
    let header = "";
    let count = 0;
    rows.forEach((row, index) => {
      if(count++ > 200){ cx.dropped++; return; }
      let cells = "";
      let column = 0;
      (row.node.children || []).forEach(cell => {
        if(cell.name !== "table:table-cell" && cell.name !== "table:covered-table-cell") return;
        const repeat = clamp(parseInt(attr(cell, "table:number-columns-repeated") || "1", 10) || 1, 1, 60);
        for(let r = 0; r < repeat && column < 40; r++){
          if(cell.name === "table:covered-table-cell"){ column++; continue; }
          const colspan = clamp(parseInt(attr(cell, "table:number-columns-spanned") || "1", 10) || 1, 1, 40);
          const rowspan = clamp(parseInt(attr(cell, "table:number-rows-spanned") || "1", 10) || 1, 1, 200);
          const content = kid(cell, "text:p") || kid(cell, "text:h")
            ? blockChildren(cell, cx)
            : (inline(cell, cx) ? "<p>" + inline(cell, cx) + "</p>" : "<p><br></p>");
          const span = (colspan > 1 ? ' colspan="' + colspan + '"' : "") +
            (rowspan > 1 ? ' rowspan="' + rowspan + '"' : "");
          const tag = row.header ? "th" : "td";
          cells += "<" + tag + span + ">" + content + "</" + tag + ">";
          column += colspan;
        }
      });
      if(row.header) header += "<tr>" + cells + "</tr>";
      else body += "<tr>" + cells + "</tr>";
    });
    return "<table>" + (header ? "<thead>" + header + "</thead>" : "") +
      "<tbody>" + body + "</tbody></table>";
  }

  function rowsOfTable(table, header){
    const out = [];
    (table && table.children ? table.children : []).forEach(child => {
      if(child.name === "table:table-row") out.push({ node: child, header: !!header });
      else if(child.name === "table:table-header-rows") out.push.apply(out, rowsOfTable(child, true));
      else if(child.name === "table:table-rows" || child.name === "table:table-row-group" ||
              child.name === "table:table-header-columns") out.push.apply(out, rowsOfTable(child, header));
    });
    return out;
  }

  function blockChildren(container, cx){
    let out = "";
    (container && container.children ? container.children : []).forEach(child => {
      if(child.name === "text:p" || child.name === "text:h" || child.name === "text:list" ||
         child.name === "table:table" || child.name === "text:section"){
        out += block(child, cx);
      } else if(child.name === "draw:frame"){
        out += "<p>" + frameHtml(child, cx) + "</p>";
      }
    });
    return out || "<p><br></p>";
  }

  function block(node, cx){
    if(node.name === "text:p") return paragraphHtml(node, cx, "p");
    if(node.name === "text:h") return paragraphHtml(node, cx, headingTag(node));
    if(node.name === "text:list") return listHtml(node, cx);
    if(node.name === "table:table") return tableHtml(node, cx);
    if(node.name === "text:section"){
      let out = "";
      (node.children || []).forEach(child => { out += block(child, cx); });
      return out;
    }
    if(node.name === "draw:frame") return "<p>" + frameHtml(node, cx) + "</p>";
    return "";
  }

  /* ------------------------------------------------------------- media */

  function imageSrc(cx, href, node){
    const clean = String(href || "").trim();
    if(!clean){
      /* A flat OpenDocument file has no Pictures/ folder: the picture is a
         base64 office:binary-data child with its media type on draw:image. */
      const binary = node && kid(node, "office:binary-data");
      if(binary){
        const data = textOf(binary).replace(/\s+/g, "");
        if(data && /^[A-Za-z0-9+/]+=*$/.test(data)){
          return "data:" + (attr(node, "draw:mime-type") || "image/png") + ";base64," + data;
        }
      }
      return "";
    }
    if(/^data:image\//i.test(clean)) return clean;
    if(typeof cx.media === "function"){
      const found = cx.media(clean);
      if(found) return found;
    }
    const map = cx.media || {};
    const candidates = [clean, clean.replace(/^\.\//, "")];
    try { candidates.push(decodeURIComponent(clean)); } catch(e){}
    for(let i = 0; i < candidates.length; i++){
      if(map[candidates[i]]) return map[candidates[i]];
    }
    const lower = clean.toLowerCase();
    const key = Object.keys(map).filter(name => name.toLowerCase() === lower)[0];
    return key ? map[key] : "";
  }

  function frameHtml(frame, cx){
    const image = kid(frame, "draw:image");
    if(image){
      const src = imageSrc(cx, attr(image, "xlink:href"), image);
      if(!src){ cx.dropped++; return ""; }
      const width = lengthPx(attr(frame, "svg:width"));
      const height = lengthPx(attr(frame, "svg:height"));
      const size = (width ? ' width="' + Math.round(width) + '"' : "") +
        (height ? ' height="' + Math.round(height) + '"' : "");
      const desc = kid(frame, "svg:desc") || kid(frame, "svg:title");
      const alt = desc ? attr(desc, "svg:title") || textOf(desc) : "";
      return '<img src="' + esc(src) + '" alt="' + esc(alt || "Picture") + '"' + size +
        ' style="max-width:100%;height:auto">';
    }
    const box = kid(frame, "draw:text-box");
    if(box){
      let out = "";
      (box.children || []).forEach(child => {
        if(child.name === "text:p" || child.name === "text:h") out += "<p>" + inline(child, cx) + "</p>";
        else if(child.name === "text:list") out += listHtml(child, cx);
      });
      return out;
    }
    if(kid(frame, "draw:object") || kid(frame, "draw:object-ole") || kid(frame, "draw:custom-shape")){
      cx.dropped++;
    }
    return "";
  }

  function textOf(node){
    let out = "";
    (node && node.children ? node.children : []).forEach(child => {
      if(child.name === "#text") out += child.text;
      else if(child.name === "text:s"){
        out += new Array(clamp(parseInt(attr(child, "text:c") || "1", 10) || 1, 1, 200) + 1).join(" ");
      } else if(child.name === "text:tab") out += "\t";
      else if(child.name === "text:line-break") out += "\n";
      else out += textOf(child);
    });
    return out;
  }

  /* --------------------------------------------------------------- ODT */

  function listStyleNames(source){
    const out = {};
    [source.content, source.styles].forEach(text => {
      if(!text) return;
      all(parseXml(text), "text:list-style").forEach(style => {
        const name = attr(style, "style:name");
        if(name && all(style, "text:list-level-style-number").length) out[name] = 1;
      });
    });
    return out;
  }

  function readText(source){
    if(!source || !source.content) throw new Error("That file is not a readable OpenDocument text file.");
    const content = parseXml(source.content);
    const body = all(content, "office:text")[0] || all(content, "office:body")[0];
    if(!body) throw new Error("That file is not a readable OpenDocument text file.");
    const cx = { styles: styleMap(source.styles, source.content), media: source.media || {},
      numbered: listStyleNames(source), dropped: 0 };
    let html = "";
    let blocks = 0;
    (body.children || []).forEach(node => {
      if(node.name === "text:p" || node.name === "text:h" || node.name === "text:list" ||
         node.name === "table:table" || node.name === "text:section" || node.name === "draw:frame"){
        const rendered = block(node, cx);
        if(rendered){ html += rendered; blocks++; }
      }
    });
    return { html, blocks, dropped: cx.dropped };
  }

  /* --------------------------------------------------------------- ODS */

  function colName(index){
    let name = "";
    let n = index + 1;
    while(n > 0){
      const rem = (n - 1) % 26;
      name = String.fromCharCode(65 + rem) + name;
      n = Math.floor((n - 1) / 26);
    }
    return name;
  }

  function translateFormula(raw){
    let text = String(raw || "").trim();
    if(!text) return "";
    text = text.replace(/^(of|oooc|msoxl):=/i, "");
    text = text.replace(/\[([^\]]+)\]/g, (match, inside) => {
      if(/^\$[A-Za-z_][\w.]*$/.test(inside)) return inside.slice(1);
      const pieces = inside.split(":");
      return pieces.map(piece => {
        let part = piece.trim();
        let sheet = "";
        if(part.charAt(0) === "."){
          part = part.slice(1);
        } else {
          const dot = part.indexOf(".");
          if(dot > 0){
            sheet = part.slice(0, dot).replace(/^\$/, "").replace(/^'|'$/g, "");
            part = part.slice(dot + 1);
          }
        }
        if(/^\$[A-Za-z_][\w.]*$/.test(part)) part = part.slice(1);
        return sheet ? quoteSheet(sheet) + "!" + part : part;
      }).join(":");
    });
    text = text.replace(/TRUE\(\)/gi, "TRUE").replace(/FALSE\(\)/gi, "FALSE");
    let out = "";
    let quoted = false;
    for(let i = 0; i < text.length; i++){
      const ch = text[i];
      if(ch === '"') quoted = !quoted;
      out += !quoted && ch === ";" ? "," : ch;
    }
    return out;
  }

  function quoteSheet(name){
    return /^[A-Za-z_][\w]*$/.test(name) ? name : "'" + name.replace(/'/g, "''") + "'";
  }

  function cellValue(cell){
    const type = attr(cell, "office:value-type");
    const text = textOf(cell).trim();
    if(type === "float" || type === "currency"){
      return attr(cell, "office:value") || text;
    }
    if(type === "percentage"){
      return attr(cell, "office:percentage") || attr(cell, "office:value") || text;
    }
    if(type === "date") return attr(cell, "office:date-value") || text;
    if(type === "time") return attr(cell, "office:time-value") || text;
    if(type === "boolean"){
      return attr(cell, "office:boolean-value") === "true" ? "TRUE" : "FALSE";
    }
    if(type === "string") return attr(cell, "office:string-value") || text;
    return text;
  }

  function cellStyle(cell, styles){
    const props = resolvedStyle(styles, attr(cell, "table:style-name"));
    const out = {};
    if(props.b) out.b = 1;
    if(props.i) out.i = 1;
    if(props.u) out.u = 1;
    if(props.bg) out.bg = props.bg;
    if(props.a === "center" || props.a === "right" || props.a === "left") out.a = props.a;
    if(attr(cell, "office:value-type") === "date") out.f = "date";
    if(attr(cell, "office:value-type") === "percentage") out.f = "pct";
    return Object.keys(out).length ? out : null;
  }

  function readSheet(source){
    if(!source || !source.content) throw new Error("That file is not a readable OpenDocument workbook.");
    const content = parseXml(source.content);
    const styles = styleMap(source.styles, source.content);
    const tables = all(content, "table:table");
    if(!tables.length) throw new Error("That file is not a readable OpenDocument workbook.");
    const tabs = [];
    let dropped = 0;
    let maxRows = 40;
    let maxCols = 12;

    tables.forEach((table, tableIndex) => {
      const name = attr(table, "table:name") || "Sheet" + (tableIndex + 1);
      const cells = {};
      const style = {};
      const merges = [];
      const widths = {};
      let usedR = -1, usedC = -1;
      let column = 0;

      function columns(node){
        (node && node.children ? node.children : []).forEach(child => {
          if(child.name === "table:table-column"){
            const repeat = clamp(parseInt(attr(child, "table:number-columns-repeated") || "1", 10) || 1, 1, 256);
            const props = resolvedStyle(styles, attr(child, "table:style-name"));
            for(let r = 0; r < repeat && column < 256; r++){
              if(props.width) widths[column] = Math.round(props.width);
              column++;
            }
          } else if(child.name === "table:table-columns" || child.name === "table:table-header-columns" ||
                    child.name === "table:table-column-group"){
            columns(child);
          }
        });
      }
      columns(table);

      let row = 0;
      rowsOfTable(table, false).forEach(entry => {
        const rowNode = entry.node;
        const repeat = clamp(parseInt(attr(rowNode, "table:number-rows-repeated") || "1", 10) || 1, 1, 10000);
        const hasValue = (rowNode.children || []).some(child =>
          (child.name === "table:table-cell" || child.name === "table:covered-table-cell") &&
          (cellValue(child) !== "" || attr(child, "table:formula") !== "" ||
           attr(child, "table:number-columns-spanned") !== "" || attr(child, "table:number-rows-spanned") !== ""));
        const copies = hasValue ? repeat : 1;
        for(let copy = 0; copy < copies && row < 10000; copy++){
          let col = 0;
          (rowNode.children || []).forEach(cell => {
            if(cell.name !== "table:table-cell" && cell.name !== "table:covered-table-cell") return;
            const span = clamp(parseInt(attr(cell, "table:number-columns-repeated") || "1", 10) || 1, 1, 256);
            for(let r = 0; r < span && col < 256; r++){
              if(cell.name === "table:covered-table-cell"){ col++; continue; }
              const ref = colName(col) + (row + 1);
              let value = cellValue(cell);
              const formula = translateFormula(attr(cell, "table:formula"));
              if(formula) value = "=" + formula;
              const st = cellStyle(cell, styles);
              if(value !== "") cells[ref] = value;
              if(st) style[ref] = st;
              const colspan = clamp(parseInt(attr(cell, "table:number-columns-spanned") || "1", 10) || 1, 1, 256);
              const rowspan = clamp(parseInt(attr(cell, "table:number-rows-spanned") || "1", 10) || 1, 1, 10000);
              if((colspan > 1 || rowspan > 1) && copy === 0 && col + colspan <= 256 && row + rowspan <= 10000){
                merges.push({ r1: row, c1: col, r2: row + rowspan - 1, c2: col + colspan - 1 });
              }
              /* A run of empty repeated cells must not invent the full grid
                 width; only content, a style or a merge extends it. */
              if(value !== "" || st || colspan > 1 || rowspan > 1){
                if(col > usedC) usedC = col;
                if(row > usedR) usedR = row;
              }
              col++;
            }
          });
          row++;
        }
        if(repeat > copies && hasValue) dropped += Math.min(repeat - copies, 9999);
      });

      const rows = clamp(Math.max(40, usedR + 1), 40, 10000);
      const cols = clamp(Math.max(12, usedC + 1), 12, 256);
      maxRows = Math.max(maxRows, rows);
      maxCols = Math.max(maxCols, cols);
      tabs.push({
        name, cells, style, charts: [], rules: [], validations: [], merges, widths, heights: {}
      });
    });

    return { tabs, rows: maxRows, cols: maxCols, dropped };
  }

  /* --------------------------------------------------------------- ODP */

  function pageSize(content, styles){
    const props = all(content, "style:page-layout-properties")[0] ||
      all(styles, "style:page-layout-properties")[0] || null;
    const width = props ? lengthPx(attr(props, "fo:page-width")) : 0;
    const height = props ? lengthPx(attr(props, "fo:page-height")) : 0;
    return width > 0 && height > 0 ? { width, height, portrait: height > width } : { width: 960, height: 540, portrait: false };
  }

  function frameBox(frame, page){
    const x = lengthPx(attr(frame, "svg:x"));
    const y = lengthPx(attr(frame, "svg:y"));
    const w = lengthPx(attr(frame, "svg:width"));
    const h = lengthPx(attr(frame, "svg:height"));
    return {
      x: clamp(x / page.width * 100, 0, 100),
      y: clamp(y / page.height * 100, 0, 100),
      w: clamp(w ? w / page.width * 100 : 32, 1, 100),
      h: clamp(h ? h / page.height * 100 : 24, 1, 100)
    };
  }

  function textBoxHtml(frame, cx, blocky){
    /* LibreOffice writes title/body text directly inside draw:custom-shape;
       other producers wrap it in draw:text-box. Both carry text:p children. */
    const box = kid(frame, "draw:text-box") || frame;
    if(!box) return { html: "", text: "" };
    let html = "";
    const parts = [];
    (box.children || []).forEach(child => {
      if(child.name === "text:p" || child.name === "text:h"){
        const inner = inline(child, cx);
        html += blocky ? "<p>" + (inner || "<br>") + "</p>" : inner;
        parts.push(textOf(child));
      } else if(child.name === "text:list"){
        html += listHtml(child, cx);
        parts.push(textOf(child));
      }
    });
    return { html, text: parts.join("\n").trim() };
  }

  function slideTable(table, frame, page, cx){
    const rows = rowsOfTable(table, false);
    if(!rows.length) return null;
    const box = frame ? frameBox(frame, page) : { x: 6, y: 44, w: 88, h: 36 };
    const rCount = clamp(rows.length, 1, 10);
    const cCount = clamp(rows.reduce((max, entry) =>
      Math.max(max, (entry.node.children || []).filter(cell =>
        cell.name === "table:table-cell" || cell.name === "table:covered-table-cell").length), 0), 1, 8);
    const cells = [];
    for(let r = 0; r < rCount; r++){
      cells[r] = [];
      let c = 0;
      (rows[r].node.children || []).forEach(cell => {
        if(cell.name !== "table:table-cell" && cell.name !== "table:covered-table-cell") return;
        const repeat = clamp(parseInt(attr(cell, "table:number-columns-repeated") || "1", 10) || 1, 1, 8);
        for(let k = 0; k < repeat && c < cCount; k++){
          cells[r][c] = cell.name === "table:table-cell" ? textOf(cell).trim() : "";
          c++;
        }
      });
      while(cells[r].length < cCount) cells[r].push("");
    }
    return { x: box.x, y: box.y, w: box.w, h: box.h, rows: rCount, cols: cCount, header: true, cells };
  }

  function readDeck(source){
    if(!source || !source.content) throw new Error("That file is not a readable OpenDocument presentation.");
    const content = parseXml(source.content);
    const stylesDoc = parseXml(source.styles || "");
    const pages = all(content, "draw:page");
    if(!pages.length) throw new Error("That file is not a readable OpenDocument presentation.");
    const page = pageSize(content, stylesDoc);
    const styles = styleMap(source.styles, source.content);
    const cx = { styles, media: source.media || {}, numbered: listStyleNames(source), dropped: 0 };
    const slides = [];

    pages.forEach((drawPage, index) => {
      const frames = all(drawPage, "draw:frame");
      const shapes = all(drawPage, "draw:custom-shape");
      const textFrames = frames.concat(shapes).filter(frame =>
        kid(frame, "draw:text-box") || (frame.children || []).some(child =>
          child.name === "text:p" || child.name === "text:h" || child.name === "text:list"));
      /* LibreOffice often writes a decorated empty shape before the title and
         marks the title only with draw:name="Title". Choose the first frame
         that actually carries text. */
      const boxes = textFrames.map(frame => ({ frame, box: textBoxHtml(frame, cx, false) }));
      const titleBox = boxes.filter(entry => entry.box.text &&
          /(^|\s)title(\s|$)/i.test(attr(entry.frame, "presentation:class") + " " + attr(entry.frame, "draw:name")))[0] ||
        boxes.filter(entry => entry.box.text)[0] || null;
      const titleFrame = titleBox ? titleBox.frame : null;
      const title = titleBox ? titleBox.box : { html: "", text: "" };

      const bodyFrames = textFrames.filter(frame => frame !== titleFrame &&
        !/(^|\s)(header|footer|slide-number|date-time)(\s|$)/i.test(attr(frame, "presentation:class")));
      const bodyParts = bodyFrames.map(frame => textBoxHtml(frame, cx, true));
      const bodyHtml = bodyParts.map(part => part.html).join("");
      const bodyText = bodyParts.map(part => part.text).filter(Boolean).join("\n");

      const images = [];
      frames.forEach(frame => {
        const image = kid(frame, "draw:image");
        if(!image) return;
        const src = imageSrc(cx, attr(image, "xlink:href"), image);
        if(!src){ cx.dropped++; return; }
        images.push(Object.assign({ id: "i" + (index + 1) + "-" + (images.length + 1), src }, frameBox(frame, page)));
      });

      const tables = [];
      all(drawPage, "table:table").forEach(table => {
        const parent = frames.filter(frame => all(frame, "table:table").indexOf(table) !== -1)[0] || null;
        const built = slideTable(table, parent, page, cx);
        if(built && tables.length < 6) tables.push(built);
        else cx.dropped++;
      });

      let notes = "";
      const notesNode = kid(drawPage, "presentation:notes");
      if(notesNode){
        all(notesNode, "draw:frame").forEach(frame => {
          if(!kid(frame, "draw:text-box")) return;
          if(/(^|\s)(header|footer|slide-number|date-time)(\s|$)/i.test(attr(frame, "presentation:class"))) return;
          notes += textOf(frame);
        });
        notes = notes.trim();
      }

      const layout = title.text || title.html
        ? (bodyText || images.length || tables.length ? "content" : "title")
        : (images.length || tables.length ? "blank" : "content");

      slides.push({
        title: title.text,
        body: bodyText,
        titleHtml: title.html,
        bodyHtml,
        notes,
        img: "",
        images,
        layout,
        tables,
        builds: {}
      });
    });

    return { slides, dropped: cx.dropped, page };
  }

  /* ----------------------------------------------------------- adapters */

  function mediaFor(ctx){
    const media = {};
    (typeof ctx.names === "function" ? ctx.names() : Object.keys(ctx.entries || {})).forEach(name => {
      if(!/^(Pictures|Object)\//i.test(name)) return;
      if(!/\.(png|jpe?g|gif|bmp|svg|webp)$/i.test(name)) return;
      const url = ctx.dataUrl(name);
      if(!url) return;
      media[name] = url;
      try { media[decodeURIComponent(name)] = url; } catch(e){}
    });
    return media;
  }

  function packageOf(ctx){
    return {
      content: ctx.entryText("content.xml"),
      styles: ctx.entryText("styles.xml"),
      media: mediaFor(ctx)
    };
  }

  function register(registry){
    if(!registry || typeof registry.register !== "function") return;

    registry.register({
      id: "odf-text",
      app: "docs",
      label: "OpenDocument text",
      exts: ["odt", "ott"],
      run(ctx){
        const A = root.App;
        const parsed = readText(packageOf(ctx));
        const meta = A.apps.docs.createWith(parsed.html, labelOf(ctx.name));
        A.toast("Imported " + parsed.blocks + (parsed.blocks === 1 ? " block" : " blocks") +
          " from " + ctx.name + (parsed.dropped ? " \u00b7 " + parsed.dropped +
          " unsupported item" + (parsed.dropped === 1 ? "" : "s") + " skipped" : ""));
        return meta;
      }
    });

    registry.register({
      id: "odf-sheet",
      app: "sheets",
      label: "OpenDocument workbook",
      exts: ["ods", "ots"],
      run(ctx){
        const A = root.App;
        const parsed = readSheet(packageOf(ctx));
        const meta = A.files.create("sheet", labelOf(ctx.name), {
          active: 0, rows: parsed.rows, cols: parsed.cols,
          freeze: false, freezeCol: false, tabs: parsed.tabs
        });
        A.apps.sheets.open(meta.id);
        A.toast("Imported " + parsed.tabs.length + (parsed.tabs.length === 1 ? " sheet" : " sheets") +
          " from " + ctx.name + (parsed.dropped ? " \u00b7 " + parsed.dropped + " repeated row" +
          (parsed.dropped === 1 ? "" : "s") + " beyond the grid were skipped" : ""));
        return meta;
      }
    });

    registry.register({
      id: "odf-deck",
      app: "slides",
      label: "OpenDocument presentation",
      exts: ["odp", "otp"],
      run(ctx){
        const A = root.App;
        const parsed = readDeck(packageOf(ctx));
        const meta = A.files.create("deck", labelOf(ctx.name), {
          accent: "#f2c35b", theme: "crown", index: 0, transition: "none", numbers: false,
          master: { bg: "", ink: "", font: "", title: 100, body: 100 },
          layouts: {}, slides: parsed.slides
        });
        A.apps.slides.open(meta.id);
        A.toast("Imported " + parsed.slides.length + (parsed.slides.length === 1 ? " slide" : " slides") +
          " from " + ctx.name + (parsed.dropped ? " \u00b7 " + parsed.dropped +
          " unsupported item" + (parsed.dropped === 1 ? "" : "s") + " skipped" : ""));
        return meta;
      }
    });
  }

  const API = {
    parseXml,
    readText,
    readSheet,
    readDeck,
    translateFormula,
    lengthPx,
    register
  };

  if(root){
    App.odf = API;
    if(App.importers) register(App.importers);
  }
  if(typeof module === "object" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : null);
