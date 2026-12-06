/* A dependency-free WordprocessingML reader.
   A .docx is a stored ZIP of XML parts; the shell expands the container and
   hands over the document/relationship XML plus media as data URLs. This
   module maps the body to the editor's HTML: headings, run formatting, lists,
   tables and pictures. It is structural, not a Word clone: masters, themes,
   fields and unsupported objects are skipped and counted. */
(function(root){
  "use strict";

  const App = root.App || (root.App = {});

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

  /* A small XML parser rather than DOMParser: the same code then runs in the
     renderer and under node:test, and OOXML only needs elements, attributes
     and text. Namespace prefixes are kept as part of the element name. */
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

  function resolvePath(base, target){
    if(/^\//.test(target)) return target.replace(/^\/+/, "");
    const segs = String(base || "").split("/");
    segs.pop();
    String(target || "").split("/").forEach(seg => {
      if(seg === "..") segs.pop();
      else if(seg && seg !== ".") segs.push(seg);
    });
    return segs.join("/");
  }

  function relMap(xml){
    const out = {};
    all(parseXml(xml), "Relationship").forEach(rel => {
      const id = attr(rel, "Id"), target = attr(rel, "Target");
      if(id && target) out[id] = target;
    });
    return out;
  }

  function safeHref(value){
    const href = String(value || "").trim();
    if(/^#[\w:.-]+$/.test(href)) return href;
    if(/^https?:\/\//i.test(href)) return href;
    if(/^mailto:[^\s<>]+$/i.test(href)) return href;
    if(/^quartet:\/\/app\//i.test(href)) return href;
    return "";
  }

  function numberingKinds(xml){
    const out = {};
    const doc = parseXml(xml);
    const abstract = {};
    all(doc, "w:abstractNum").forEach(node => {
      const id = attr(node, "w:abstractNumId");
      const lvl = all(node, "w:lvl").filter(n => attr(n, "w:ilvl") === "0")[0] || all(node, "w:lvl")[0];
      const fmt = lvl ? attr(kid(lvl, "w:numFmt"), "w:val") : "";
      if(id) abstract[id] = fmt === "decimal" || fmt === "decimalZero" || fmt === "lowerLetter" ||
        fmt === "upperLetter" || fmt === "lowerRoman" || fmt === "upperRoman" ? "ol" : "ul";
    });
    all(doc, "w:num").forEach(node => {
      const id = attr(node, "w:numId");
      const abs = attr(kid(node, "w:abstractNumId"), "w:val");
      if(id) out[id] = abstract[abs] || "ul";
    });
    return out;
  }

  /* Word can put the list reference on the paragraph style instead of the
     paragraph (python-docx does this for List Bullet), so read both places. */
  function styleNumbers(xml){
    const out = {};
    all(parseXml(xml), "w:style").forEach(style => {
      if(attr(style, "w:type") !== "paragraph") return;
      const id = attr(style, "w:styleId");
      const numPr = kid(kid(style, "w:pPr"), "w:numPr");
      if(!id || !numPr) return;
      const numId = attr(kid(numPr, "w:numId"), "w:val");
      if(!numId || numId === "0") return;
      out[id] = { numId: numId, ilvl: Number(attr(kid(numPr, "w:ilvl"), "w:val")) || 0 };
    });
    return out;
  }

  function runFormat(run){
    const rPr = kid(run, "w:rPr");
    if(!rPr) return {};
    const on = name => {
      const node = kid(rPr, name);
      if(!node) return false;
      const value = attr(node, "w:val");
      return value !== "0" && value !== "false" && value !== "none";
    };
    return {
      bold: on("w:b"), italic: on("w:i"), underline: on("w:u"), strike: on("w:strike")
    };
  }

  function wrapRuns(html, fmt){
    let out = html;
    if(!out) return "";
    if(fmt.bold) out = "<b>" + out + "</b>";
    if(fmt.italic) out = "<i>" + out + "</i>";
    if(fmt.underline) out = "<u>" + out + "</u>";
    if(fmt.strike) out = "<s>" + out + "</s>";
    return out;
  }

  function nodeText(node){
    return (node && node.children ? node.children : [])
      .filter(child => child.name === "#text").map(child => child.text).join("");
  }

  function runHtml(run, ctx, images){
    let html = "";
    run.children.forEach(child => {
      if(child.name === "w:t") html += esc(nodeText(child));
      else if(child.name === "w:tab") html += "&nbsp;&nbsp;&nbsp;&nbsp;";
      else if(child.name === "w:br" || child.name === "w:cr") html += "<br>";
      else if(child.name === "w:drawing") images.push(imageHtml(child, ctx));
      else if(child.name === "w:object" || child.name === "w:pict") ctx.skip("embedded object");
      else if(child.name === "w:footnoteReference" || child.name === "w:endnoteReference") ctx.skip("footnote");
      else if(child.name === "w:fldChar" || child.name === "w:instrText"){ /* field plumbing */ }
      else if(child.name === "w:delText"){ /* deleted text stays out */ }
      else if(child.children && child.children.length) html += runHtml(child, ctx, images);
    });
    return wrapRuns(html, runFormat(run));
  }

  function imageHtml(drawing, ctx){
    const blip = all(drawing, "a:blip")[0];
    if(!blip) return "";
    const rid = attr(blip, "r:embed");
    const target = rid ? ctx.rels[rid] : "";
    if(!target){
      ctx.skip("linked picture");
      return "";
    }
    const part = resolvePath("word/document.xml", target);
    const src = ctx.media[part] || ctx.media[target] || "";
    if(!src){
      ctx.skip("picture");
      return "";
    }
    const extent = all(drawing, "wp:extent")[0] || all(drawing, "a:ext")[0];
    const cx = Number(attr(extent, "cx")) || 0;
    const cy = Number(attr(extent, "cy")) || 0;
    const w = cx ? Math.max(24, Math.round(cx / 9525)) : 0;
    const h = cy ? Math.max(24, Math.round(cy / 9525)) : 0;
    const docPr = all(drawing, "wp:docPr")[0];
    const alt = attr(docPr, "descr") || attr(docPr, "name") || "Imported picture";
    const size = (w && h ? ' width="' + w + '" height="' + h + '"' : "") +
      ' style="max-width:100%;height:auto"';
    return '<figure><img src="' + esc(src) + '" alt="' + esc(alt) + '"' + size + "></figure>";
  }

  function paragraphInfo(node, ctx){
    const pPr = kid(node, "w:pPr");
    const style = attr(kid(pPr, "w:pStyle"), "w:val");
    const numPr = kid(pPr, "w:numPr");
    let numId = numPr ? attr(kid(numPr, "w:numId"), "w:val") : "";
    let ilvl = numPr ? Number(attr(kid(numPr, "w:ilvl"), "w:val")) || 0 : 0;
    if(!numId && style && ctx.styleNumbers && ctx.styleNumbers[style]){
      numId = ctx.styleNumbers[style].numId;
      ilvl = ctx.styleNumbers[style].ilvl;
    }
    const runs = [];
    const images = [];
    node.children.forEach(child => {
      if(child.name === "w:r") { const html = runHtml(child, ctx, images); if(html) runs.push(html); }
      else if(child.name === "w:hyperlink") runs.push(linkHtml(child, ctx, images));
      else if(child.name === "w:fldSimple"){
        const text = all(child, "w:t").map(nodeText).join("");
        if(text) runs.push(esc(text));
      } else if(child.name === "w:drawing") images.push(imageHtml(child, ctx));
      else if(child.name === "w:ins" || child.name === "w:smartTag"){
        child.children.forEach(inner => {
          if(inner.name === "w:r") { const html = runHtml(inner, ctx, images); if(html) runs.push(html); }
          else if(inner.name === "w:hyperlink") runs.push(linkHtml(inner, ctx, images));
        });
      } else if(child.name === "w:object" || child.name === "w:pict") ctx.skip("embedded object");
    });
    return { style: style, numId: numId, ilvl: ilvl, html: runs.join(""), images: images };
  }

  function linkHtml(node, ctx, images){
    const rid = attr(node, "r:id");
    const anchor = attr(node, "w:anchor");
    const target = rid ? ctx.rels[rid] : "";
    const href = safeHref(anchor ? "#" + anchor : target);
    let html = "";
    node.children.forEach(child => {
      if(child.name === "w:r") html += runHtml(child, ctx, images);
      else if(child.name === "w:ins") child.children.forEach(inner => { if(inner.name === "w:r") html += runHtml(inner, ctx, images); });
    });
    if(!html) return "";
    return href ? '<a href="' + esc(href) + '">' + html + "</a>" : html;
  }

  function headingTag(style){
    const m = /^heading\s*([1-6])$/i.exec(style || "");
    if(m) return "h" + m[1];
    if(/^title$/i.test(style || "")) return "h1";
    if(/^subtitle$/i.test(style || "")) return "h2";
    return "";
  }

  function paragraphHtml(node, ctx){
    const info = paragraphInfo(node, ctx);
    const tag = headingTag(info.style);
    let out = "";
    if(info.html || !info.images.length){
      if(tag) out += "<" + tag + ">" + (info.html || "<br>") + "</" + tag + ">";
      else if(/^quote$/i.test(info.style)) out += "<blockquote>" + (info.html || "<br>") + "</blockquote>";
      else out += "<p>" + (info.html || "<br>") + "</p>";
    }
    out += info.images.join("");
    return out;
  }

  function listHtml(items, kind, ctx){
    return "<" + kind + ">" + items.map(item => "<li>" + (item.html || "<br>") + item.images.join("") + "</li>").join("") + "</" + kind + ">";
  }

  function tableHtml(table, ctx){
    const rows = kids(table, "w:tr");
    if(!rows.length) return "";
    let out = '<table style="border-collapse:collapse;width:100%"><tbody>';
    rows.forEach(row => {
      const props = kid(row, "w:trPr");
      const isHeader = !!kid(props, "w:tblHeader");
      const cells = kids(row, "w:tc");
      out += "<tr>";
      cells.forEach(cell => {
        const cellProps = kid(cell, "w:tcPr");
        const span = Number(attr(kid(cellProps, "w:gridSpan"), "w:val")) || 1;
        const vMerge = kid(cellProps, "w:vMerge");
        if(vMerge && (attr(vMerge, "w:val") === "continue" || !attr(vMerge, "w:val"))) return;
        const tag = isHeader ? "th" : "td";
        const style = "border:1px solid #c9ced8;padding:6px 9px;vertical-align:top" +
          (isHeader ? ";background:#f3f6fa;text-align:left" : "");
        const content = renderBlocks(cell, ctx) || "<p><br></p>";
        out += "<" + tag + (span > 1 ? ' colspan="' + span + '"' : "") +
          ' style="' + style + '">' + content + "</" + tag + ">";
      });
      out += "</tr>";
    });
    return out + "</tbody></table><p><br></p>";
  }

  function renderBlocks(parent, ctx){
    const children = parent && parent.children ? parent.children : [];
    let out = "";
    let i = 0;
    while(i < children.length){
      const node = children[i];
      if(node.name === "w:p"){
        const info = paragraphInfo(node, ctx);
        if(info.numId && info.numId !== "0"){
          const kind = ctx.numbering[info.numId] || "ul";
          const items = [];
          while(i < children.length && children[i].name === "w:p"){
            const next = paragraphInfo(children[i], ctx);
            if(next.numId !== info.numId || next.ilvl !== info.ilvl) break;
            items.push(next);
            i++;
          }
          out += listHtml(items, kind, ctx);
          continue;
        }
        out += paragraphHtml(node, ctx);
      } else if(node.name === "w:tbl"){
        out += tableHtml(node, ctx);
      } else if(node.name === "w:sdt"){
        out += renderBlocks(kid(node, "w:sdtContent") || node, ctx);
      } else if(node.name === "w:sectPr"){
        /* Page setup is a document setting; the editor keeps its own. */
      } else if(node.name === "w:bookmarkStart" || node.name === "w:bookmarkEnd" ||
        node.name === "w:proofErr" || node.name === "w:commentRangeStart" ||
        node.name === "w:commentRangeEnd"){
        /* anchors and proofing marks carry no visible body */
      } else if(node.name === "w:object" || node.name === "w:pict"){
        ctx.skip("embedded object");
      } else if(node.name === "w:altChunk"){
        ctx.skip("embedded document");
      }
      i++;
    }
    return out;
  }

  function read(parts, media){
    parts = parts || {};
    media = media || {};
    const doc = parseXml(parts["word/document.xml"]);
    const body = all(doc, "w:body")[0] || all(doc, "w:document")[0] || doc;
    const notes = [];
    const ctx = {
      rels: relMap(parts["word/_rels/document.xml.rels"]),
      numbering: numberingKinds(parts["word/numbering.xml"]),
      styleNumbers: styleNumbers(parts["word/styles.xml"]),
      media: media,
      skip(label){
        if(notes.indexOf(label) === -1) notes.push(label);
      }
    };
    const html = renderBlocks(body || doc, ctx);
    return { html: html, skipped: notes.length, notes: notes };
  }

  App.docx = { read: read, parseXml: parseXml };
  if(typeof module === "object" && module.exports) module.exports = App.docx;
})(typeof window !== "undefined" ? window : globalThis);
