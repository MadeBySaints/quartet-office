/* Genuine save-as writers for the formats Quartet can import.
   The module is deliberately DOM-free so node:test can exercise every writer:
   it reads the editor's HTML subset into a small block model, then serialises
   that model to OpenDocument, RTF, EPUB and the legacy binary formats. */
(function(root){
  "use strict";

  const Zip = (root && root.App && root.App.Zip) ||
    (typeof require === "function" ? require("../zip.js") : null);

  const encoder = new TextEncoder();
  const decoder = new TextDecoder("utf-8");

  function bytesOf(value){
    if(value instanceof Uint8Array) return value;
    if(typeof value === "string") return encoder.encode(value);
    if(value && value.buffer instanceof ArrayBuffer) return new Uint8Array(value.buffer, value.byteOffset || 0, value.byteLength);
    return new Uint8Array(0);
  }

  function xml(value){
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&apos;");
  }

  function base64(bytes){
    let out = "";
    const list = bytesOf(bytes);
    for(let at = 0; at < list.length; at += 0x8000){
      out += String.fromCharCode.apply(null, list.subarray(at, at + 0x8000));
    }
    return btoa(out);
  }

  function unbase64(text){
    const clean = String(text || "").replace(/\s+/g, "");
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for(let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function dataUrl(src){
    const match = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(String(src || "").trim());
    if(!match) return null;
    try {
      return { mime: match[1].toLowerCase(), bytes: unbase64(match[2]) };
    } catch(error){
      return null;
    }
  }

  function zipBuild(files){
    if(!Zip || typeof Zip.build !== "function") throw new Error("The ZIP writer is not available.");
    return Zip.build(files);
  }

  function pad(n, width){
    return String(n).padStart(width || 2, "0");
  }

  function nowIso(){
    const d = new Date();
    return d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate()) +
      "T" + pad(d.getUTCHours()) + ":" + pad(d.getUTCMinutes()) + ":" + pad(d.getUTCSeconds()) + "Z";
  }

  /* ------------------------------------------------------------ HTML model */

  const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0",
    ndash: "\u2013", mdash: "\u2014", hellip: "\u2026", rsquo: "\u2019", lsquo: "\u2018",
    rdquo: "\u201d", ldquo: "\u201c", copy: "\u00a9", reg: "\u00ae", trade: "\u2122" };

  function decodeText(value){
    return String(value == null ? "" : value).replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (all, code) => {
      const low = code.toLowerCase();
      if(ENTITIES[low] != null) return ENTITIES[low];
      const n = low.charAt(0) === "#"
        ? (low.charAt(1) === "x" ? parseInt(low.slice(2), 16) : parseInt(low.slice(1), 10))
        : NaN;
      return isNaN(n) ? all : String.fromCharCode(n);
    });
  }

  const VOID = { area: 1, base: 1, br: 1, col: 1, embed: 1, hr: 1, img: 1, input: 1,
    link: 1, meta: 1, param: 1, source: 1, track: 1, wbr: 1 };

  function parseAttributes(raw){
    const attrs = {};
    const re = /([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let m;
    while((m = re.exec(raw || "")) !== null){
      const name = m[1].toLowerCase();
      attrs[name] = decodeText(m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4] !== undefined ? m[4] : "");
    }
    return attrs;
  }

  function htmlTree(html){
    const top = { tag: "#root", attrs: {}, children: [] };
    const stack = [top];
    const source = String(html == null ? "" : html);
    const re = /<!--[\s\S]*?-->|<![^>]*>|<\?[^>]*\?>|<\/\s*([\w:-]+)\s*>|<\s*([\w:-]+)((?:[^>"']|"[^"]*"|'[^']*')*)\s*(\/?)>|([^<]+)/g;
    let m;
    while((m = re.exec(source)) !== null){
      if(m[5] != null){
        if(m[5]) stack[stack.length - 1].children.push({ tag: "#text", text: decodeText(m[5]) });
        continue;
      }
      if(m[1]){
        const close = m[1].toLowerCase();
        for(let i = stack.length - 1; i > 0; i--){
          if(stack[i].tag === close){ stack.length = i; break; }
        }
        continue;
      }
      if(!m[2]) continue;
      const tag = m[2].toLowerCase();
      const node = { tag: tag, attrs: parseAttributes(m[3]), children: [] };
      stack[stack.length - 1].children.push(node);
      if(!m[4] && !VOID[tag]) stack.push(node);
    }
    return top;
  }

  function styleMap(value){
    const out = {};
    String(value || "").split(";").forEach(part => {
      const at = part.indexOf(":");
      if(at < 1) return;
      out[part.slice(0, at).trim().toLowerCase()] = part.slice(at + 1).trim().toLowerCase();
    });
    return out;
  }

  function colourOf(value){
    const text = String(value || "").trim();
    let m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text);
    if(m){
      const hex = m[1].length === 3 ? m[1].split("").map(c => c + c).join("") : m[1];
      return "#" + hex.toLowerCase();
    }
    m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(text);
    if(m) return "#" + [m[1], m[2], m[3]].map(n =>
      Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, "0")).join("");
    const named = { black: "#000000", white: "#ffffff", red: "#ff0000", green: "#008000",
      blue: "#0000ff", gray: "#808080", grey: "#808080", yellow: "#ffff00" };
    return named[text] || "";
  }

  function sizePx(value){
    const m = /([\d.]+)\s*(px|pt)?/i.exec(String(value || ""));
    if(!m) return 0;
    const n = parseFloat(m[1]);
    if(!isFinite(n)) return 0;
    return Math.round(m[2] === "pt" ? n * 4 / 3 : n);
  }

  function alignOf(attrs){
    const style = styleMap(attrs && attrs.style);
    const raw = style["text-align"] || (attrs && attrs.align) || "";
    if(raw === "center" || raw === "right" || raw === "justify") return raw;
    return "";
  }

  function runOf(text, fmt){
    const run = { text: String(text == null ? "" : text) };
    if(fmt.b) run.b = 1;
    if(fmt.i) run.i = 1;
    if(fmt.u) run.u = 1;
    if(fmt.s) run.s = 1;
    if(fmt.color) run.color = fmt.color;
    if(fmt.bg) run.bg = fmt.bg;
    if(fmt.size) run.size = fmt.size;
    if(fmt.link) run.link = fmt.link;
    if(fmt.mono) run.mono = 1;
    return run;
  }

  function mergedFormat(fmt, node){
    const next = Object.assign({}, fmt);
    const tag = node.tag;
    if(tag === "b" || tag === "strong") next.b = 1;
    if(tag === "i" || tag === "em") next.i = 1;
    if(tag === "u" || tag === "ins") next.u = 1;
    if(tag === "s" || tag === "strike" || tag === "del") next.s = 1;
    if(tag === "code" || tag === "kbd" || tag === "pre") next.mono = 1;
    if(tag === "a" && node.attrs.href) next.link = node.attrs.href;
    if(tag === "font"){
      if(node.attrs.color) next.color = colourOf(node.attrs.color);
      if(node.attrs.size) next.size = Math.max(8, Math.min(72, Number(node.attrs.size) * 4));
    }
    const style = styleMap(node.attrs.style);
    if(style["font-weight"]){
      const weight = style["font-weight"];
      if(weight === "bold" || weight === "bolder" || Number(weight) >= 600) next.b = 1;
      else if(weight === "normal") next.b = 0;
    }
    if(style["font-style"]){
      if(style["font-style"] === "italic" || style["font-style"] === "oblique") next.i = 1;
      else if(style["font-style"] === "normal") next.i = 0;
    }
    if(style["text-decoration"]){
      if(style["text-decoration"].indexOf("underline") !== -1) next.u = 1;
      if(style["text-decoration"].indexOf("line-through") !== -1) next.s = 1;
    }
    if(style.color) next.color = colourOf(style.color) || next.color;
    if(style["background-color"]) next.bg = colourOf(style["background-color"]) || next.bg;
    if(style["font-size"]) next.size = sizePx(style["font-size"]) || next.size;
    return next;
  }

  function inlineOf(node, fmt, runs, images){
    runs = runs || [];
    images = images || [];
    fmt = fmt || {};
    (node.children || []).forEach(child => {
      if(child.tag === "#text"){
        const text = child.text.replace(/\u00a0/g, " ").replace(/\s+/g, " ");
        if(text) runs.push(runOf(text, fmt));
        return;
      }
      if(child.tag === "br"){ runs.push({ br: 1 }); return; }
      if(child.tag === "img"){
        const image = imageOf(child);
        if(image) images.push(image);
        return;
      }
      if(child.tag === "script" || child.tag === "style") return;
      inlineOf(child, mergedFormat(fmt, child), runs, images);
    });
    return { runs: runs, images: images };
  }

  function textOfRuns(runs){
    return (runs || []).map(run => run.br ? "\n" : run.text || "").join("");
  }

  function imageOf(node){
    const src = String(node.attrs.src || node.attrs["xlink:href"] || "");
    const data = dataUrl(src);
    if(!data) return null;
    const width = Math.max(16, Math.round(Number(node.attrs.width) || 480));
    const height = Math.max(16, Math.round(Number(node.attrs.height) || 320));
    return { src: src, data: data, width: width, height: height,
      alt: String(node.attrs.alt || node.attrs.title || "Picture") };
  }

  function tableOf(node){
    const rows = [];
    let headers = 0;
    (node.children || []).forEach(section => {
      if(section.tag === "thead" || section.tag === "tbody" || section.tag === "tfoot"){
        (section.children || []).forEach(tr => { if(tr.tag === "tr") rows.push(rowOf(tr, section.tag === "thead")); });
      } else if(section.tag === "tr"){
        rows.push(rowOf(section, false));
      }
    });
    rows.forEach(row => { if(row.header) headers = rows.indexOf(row) + 1; });
    return { type: "table", rows: rows, headerRows: headers };
  }

  function rowOf(node, inHead){
    const cells = [];
    (node.children || []).forEach(child => {
      if(child.tag !== "td" && child.tag !== "th") return;
      const inline = inlineOf(child, {});
      const blocks = [];
      (child.children || []).forEach(grand => {
        if(grand.tag === "p" || grand.tag === "div"){
          const inner = inlineOf(grand, {});
          if(textOfRuns(inner.runs).trim()) blocks.push(textOfRuns(inner.runs).trim());
        }
      });
      let text = blocks.length ? blocks.join("\n") : textOfRuns(inline.runs).replace(/\s+/g, " ").trim();
      const style = styleMap(child.attrs.style);
      cells.push({
        runs: inline.runs.length && textOfRuns(inline.runs).trim() ? inline.runs : (text ? [runOf(text, {})] : []),
        text: text,
        header: child.tag === "th" || inHead,
        colspan: Math.max(1, Math.min(60, Number(child.attrs.colspan) || 1)),
        rowspan: Math.max(1, Math.min(400, Number(child.attrs.rowspan) || 1)),
        align: alignOf(child.attrs),
        bg: colourOf(style["background-color"] || child.attrs.bgcolor)
      });
    });
    return { cells: cells, header: inHead || cells.some(cell => cell.header) };
  }

  function blocksOf(html){
    const dom = htmlTree(html);
    const body = (function find(node){
      if(node.tag === "body") return node;
      for(const child of node.children || []){
        const hit = find(child);
        if(hit) return hit;
      }
      return null;
    })(dom) || dom;
    const out = [];
    walkBlocks(body, out, 0);
    return out;
  }

  function walkBlocks(node, out, listLevel, listType){
    (node.children || []).forEach(child => {
      if(child.tag === "#text"){
        const text = child.text.replace(/\s+/g, " ").trim();
        if(text) out.push({ type: "p", runs: [runOf(text, {})], align: "" });
        return;
      }
      const tag = child.tag;
      if(tag === "script" || tag === "style" || tag === "head") return;
      if(tag === "ul" || tag === "ol"){
        (child.children || []).forEach(item => {
          if(item.tag !== "li") return;
          const inline = inlineOf(item, {});
          const runs = [];
          inline.runs.forEach(run => {
            if(run.text && run.text.trim()) runs.push(run);
            else if(run.br) runs.push(run);
          });
          const text = textOfRuns(runs).trim();
          if(text) out.push({ type: "li", listType: tag, level: listLevel,
            runs: runs, align: alignOf(item.attrs) });
          (item.children || []).forEach(grand => {
            if(grand.tag === "ul" || grand.tag === "ol") walkBlocks(item, out, listLevel + 1, grand.tag);
          });
        });
        return;
      }
      if(tag === "table"){ out.push(tableOf(child)); return; }
      if(tag === "figure" || tag === "img"){
        const img = tag === "img" ? child : (child.children || []).filter(c => c.tag === "img")[0];
        const image = img ? imageOf(img) : null;
        if(image){
          const caption = tag === "figure"
            ? textOfRuns(inlineOf((child.children || []).filter(c => c.tag === "figcaption")[0] || { children: [] }, {}).runs).trim()
            : "";
          out.push({ type: "img", image: image, caption: caption });
        }
        return;
      }
      if(tag === "hr"){ out.push({ type: "hr" }); return; }
      if(tag === "p" || tag === "h1" || tag === "h2" || tag === "h3" || tag === "h4" ||
         tag === "h5" || tag === "h6" || tag === "blockquote" || tag === "pre"){
        const inline = inlineOf(child, {});
        const type = tag.charAt(0) === "h" ? tag : tag === "blockquote" ? "quote" : "p";
        const runs = inline.runs;
        if(textOfRuns(runs).trim() || inline.images.length){
          out.push({ type: type, runs: runs, align: alignOf(child.attrs), mono: tag === "pre" });
        }
        inline.images.forEach(image => out.push({ type: "img", image: image, caption: "" }));
        return;
      }
      if(tag === "div" || tag === "section" || tag === "article" || tag === "main" ||
         tag === "header" || tag === "footer" || tag === "body"){
        walkBlocks(child, out, listLevel, listType);
        return;
      }
      const inline = inlineOf(child, {});
      if(textOfRuns(inline.runs).trim()){
        out.push({ type: "p", runs: inline.runs, align: alignOf(child.attrs) });
      }
      inline.images.forEach(image => out.push({ type: "img", image: image, caption: "" }));
    });
  }

  function documentModel(input){
    input = input || {};
    const blocks = blocksOf(input.html || "");
    const page = Object.assign({ margins: "normal", header: "", footer: "", numbers: true }, input.page || {});
    return {
      title: String(input.title || "Document").slice(0, 200),
      blocks: blocks,
      page: page
    };
  }

  function headingLevel(type){
    return type && type.length === 2 && type.charAt(0) === "h" ? Number(type.charAt(1)) : 0;
  }

  function marginCm(page){
    const key = page && page.margins;
    const inches = key === "narrow" ? 0.5 : key === "wide" ? 1.2 : 0.9;
    return inches * 2.54;
  }

  function pxToCm(px){ return Math.max(0.1, Number(px) / 96 * 2.54); }

  /* ------------------------------------------------------------- ODF text */

  const NS_OFFICE = "urn:oasis:names:tc:opendocument:xmlns:office:1.0";
  const NS_TEXT = "urn:oasis:names:tc:opendocument:xmlns:text:1.0";
  const NS_STYLE = "urn:oasis:names:tc:opendocument:xmlns:style:1.0";
  const NS_FO = "urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0";
  const NS_TABLE = "urn:oasis:names:tc:opendocument:xmlns:table:1.0";
  const NS_DRAW = "urn:oasis:names:tc:opendocument:xmlns:drawing:1.0";
  const NS_SVG = "urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0";
  const NS_XLINK = "http://www.w3.org/1999/xlink";
  const NS_META = "urn:oasis:names:tc:opendocument:xmlns:meta:1.0";
  const NS_DC = "http://purl.org/dc/elements/1.1/";
  const NS_NUMBER = "urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0";
  const NS_PRESENTATION = "urn:oasis:names:tc:opendocument:xmlns:presentation:1.0";

  const ODF_NS =
    'xmlns:office="' + NS_OFFICE + '" xmlns:text="' + NS_TEXT + '" xmlns:style="' + NS_STYLE +
    '" xmlns:fo="' + NS_FO + '" xmlns:table="' + NS_TABLE + '" xmlns:draw="' + NS_DRAW +
    '" xmlns:svg="' + NS_SVG + '" xmlns:xlink="' + NS_XLINK + '" xmlns:meta="' + NS_META +
    '" xmlns:dc="' + NS_DC + '" xmlns:number="' + NS_NUMBER +
    '" xmlns:presentation="' + NS_PRESENTATION +
    '" xmlns:of="urn:oasis:names:tc:opendocument:xmlns:of:1.2"';

  function runXml(run, pool){
    if(run.br) return "<text:line-break/>";
    let text = xml(run.text).replace(/\n/g, "<text:line-break/>");
    if(!text) return "";
    const props = {};
    if(run.b) props.bold = 1;
    if(run.i) props.italic = 1;
    if(run.u) props.underline = 1;
    if(run.s) props.strike = 1;
    if(run.color) props.color = run.color;
    if(run.bg) props.bg = run.bg;
    if(run.size) props.size = Math.max(6, Math.min(96, run.size));
    if(run.mono) props.mono = 1;
    if(Object.keys(props).length) text = '<text:span text:style-name="' + pool.text(props) + '">' + text + "</text:span>";
    if(run.link && /^(https?:|mailto:|#)/i.test(run.link)){
      text = '<text:a xlink:type="simple" xlink:href="' + xml(run.link) + '">' + text + "</text:a>";
    }
    return text;
  }

  function textPool(){
    const list = [], map = {};
    return {
      text(props){
        const key = JSON.stringify(props);
        if(map[key]) return map[key];
        const name = "T" + (list.length + 1);
        map[key] = name;
        const bits = [];
        if(props.bold) bits.push('fo:font-weight="bold"');
        if(props.italic) bits.push('fo:font-style="italic"');
        if(props.underline) bits.push('style:text-underline-style="solid" style:text-underline-width="auto" style:text-underline-color="font-color"');
        if(props.strike) bits.push('style:text-line-through-style="solid"');
        if(props.color) bits.push('fo:color="' + props.color + '"');
        if(props.bg) bits.push('fo:background-color="' + props.bg + '"');
        if(props.size) bits.push('fo:font-size="' + props.size + 'pt"');
        if(props.mono) bits.push('style:font-name="Courier New"');
        list.push('<style:style style:name="' + name + '" style:family="text"><style:text-properties ' +
          bits.join(" ") + "/></style:style>");
        return name;
      },
      xml(){ return list.join(""); }
    };
  }

  function paragraphPool(){
    const list = [], map = {};
    return {
      para(props){
        const key = JSON.stringify(props);
        if(map[key]) return map[key];
        const name = "P" + (list.length + 1);
        map[key] = name;
        const bits = [];
        if(props.align) bits.push('fo:text-align="' + props.align + '"');
        if(props.marginTop) bits.push('fo:margin-top="' + props.marginTop + 'cm"');
        if(props.marginBottom) bits.push('fo:margin-bottom="' + props.marginBottom + 'cm"');
        if(props.indent) bits.push('fo:margin-left="' + props.marginLeft + 'cm" fo:text-indent="-' + props.indent + 'cm"');
        if(props.size) bits.push('fo:font-size="' + props.size + 'pt"');
        if(props.bold) bits.push('fo:font-weight="bold"');
        list.push('<style:style style:name="' + name + '" style:family="paragraph">' +
          (bits.length ? "<style:paragraph-properties " + bits.filter(b => /^(fo:text-align|fo:margin|fo:text-indent)/.test(b)).join(" ") + "/>" : "") +
          '<style:text-properties ' + bits.filter(b => /^(fo:font-size|fo:font-weight)/.test(b)).join(" ") + "/></style:style>");
        return name;
      },
      xml(){ return list.join(""); }
    };
  }

  function paragraphXml(type, runs, align, pool){
    const level = headingLevel(type);
    const props = { align: align };
    if(level) props.size = level === 1 ? 20 : level === 2 ? 16 : 13;
    if(level) props.bold = 1;
    if(type === "quote") props.marginLeft = 1.2;
    if(type === "li"){ props.marginLeft = 0.8; props.indent = 0.5; }
    const style = pool.para(props);
    const inner = runs.map(run => runXml(run, pool)).join("") || "<text:s/>";
    if(level) return '<text:h text:style-name="' + style + '" text:outline-level="' + level + '">' + inner + "</text:h>";
    return '<text:p text:style-name="' + style + '">' + inner + "</text:p>";
  }

  function odfTextBody(model, options){
    const paraPool = paragraphPool();
    const runPool = textPool();
    const pool = { para: paraPool.para, text: runPool.text };
    const media = [];
    let tableNo = 0;
    let imgNo = 0;
    const contentWidth = (options.pageWidth || 21) - 2 * marginCm(model.page);

    function blocksToXml(blocks){
      let out = "";
      let listOpen = null;
      blocks.forEach(block => {
        if(block.type === "li"){
          const type = block.listType === "ol" ? "ol" : "ul";
          if(listOpen !== type){
            if(listOpen) out += "</text:list>";
            out += '<text:list text:style-name="' + (type === "ol" ? "L2" : "L1") + '">';
            listOpen = type;
          }
          out += "<text:list-item>" + paragraphXml("p", block.runs, block.align, pool) + "</text:list-item>";
          return;
        }
        if(listOpen){ out += "</text:list>"; listOpen = null; }
        if(block.type === "table"){
          out += tableXml(block, pool, options, media, ++tableNo, contentWidth);
          return;
        }
        if(block.type === "img"){
          out += imageParagraph(block, options, media, ++imgNo, contentWidth);
          return;
        }
        if(block.type === "hr"){ out += "<text:p>————————————————</text:p>"; return; }
        out += paragraphXml(block.type, block.runs, block.align, pool);
      });
      if(listOpen) out += "</text:list>";
      return out;
    }

    const body = blocksToXml(model.blocks);
    return {
      auto: '<office:automatic-styles>' + paraPool.xml() + runPool.xml() +
        media.map((item, i) => '<style:style style:name="fr' + (i + 1) +
          '" style:family="graphic"><style:graphic-properties style:run-through="foreground" ' +
          'style:wrap="none" style:vertical-pos="top" style:vertical-rel="paragraph" ' +
          'style:horizontal-pos="center" style:horizontal-rel="paragraph"/></style:style>').join("") +
        "</office:automatic-styles>",
      body: body,
      media: media
    };
  }

  function imageParagraph(block, options, media, index, contentWidth){
    const image = block.image;
    if(!image || !image.data) return "";
    const ext = image.data.mime === "image/jpeg" ? "jpg" : image.data.mime === "image/gif" ? "gif" :
      image.data.mime === "image/svg+xml" ? "svg" : "png";
    const name = "image" + index + "." + ext;
    media.push({ name: name, bytes: image.data.bytes, mime: image.data.mime });
    let width = Math.min(contentWidth, pxToCm(image.width));
    let height = width * image.height / Math.max(1, image.width);
    const maxHeight = 20;
    if(height > maxHeight){ width = width * maxHeight / height; height = maxHeight; }
    const caption = block.caption
      ? '<text:p text:style-name="Caption">' + xml(block.caption) + "</text:p>" : "";
    return '<text:p><draw:frame draw:style-name="fr' + index + '" draw:name="Image' + index +
      '" text:anchor-type="paragraph" svg:width="' + width.toFixed(2) + 'cm" svg:height="' +
      height.toFixed(2) + 'cm"><draw:image xlink:href="Pictures/' + name +
      '" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/></draw:frame></text:p>' + caption;
  }

  function tableXml(block, pool, options, media, number, contentWidth){
    const rows = block.rows || [];
    if(!rows.length) return "";
    let cols = 0;
    rows.forEach(row => {
      let n = 0;
      row.cells.forEach(cell => { n += cell.colspan || 1; });
      if(n > cols) cols = n;
    });
    if(!cols) return "";
    let out = '<table:table table:name="Table' + number + '">';
    for(let c = 0; c < cols; c++) out += '<table:table-column table:style-name="TableColumn"/>';
    rows.forEach(row => {
      out += "<table:table-row>";
      row.cells.forEach(cell => {
        const span = cell.colspan || 1;
        const rowspan = cell.rowspan || 1;
        out += "<table:table-cell" +
          (cell.header ? ' table:style-name="TableHeader"' : ' table:style-name="TableCell"') +
          (span > 1 ? ' table:number-columns-spanned="' + span + '"' : "") +
          (rowspan > 1 ? ' table:number-rows-spanned="' + rowspan + '"' : "") +
          ' office:value-type="string">';
        const runs = cell.runs && cell.runs.length ? cell.runs : [{ text: cell.text || "" }];
        out += paragraphXml("p", runs, cell.align, pool);
        out += "</table:table-cell>";
        for(let k = 1; k < span; k++) out += "<table:covered-table-cell/>";
      });
      out += "</table:table-row>";
    });
    return out + "</table:table>";
  }

  function odtStyles(model, options){
    const margin = marginCm(model.page);
    const width = options.pageWidth || 21;
    const height = options.pageHeight || 29.7;
    return '<?xml version="1.0" encoding="UTF-8"?>' +
      '<office:document-styles ' + ODF_NS + ' office:version="1.2">' +
      '<office:font-face-decls><style:font-face style:name="Calibri" svg:font-family="Calibri"/>' +
      '<style:font-face style:name="Courier New" svg:font-family="\'Courier New\'"/></office:font-face-decls>' +
      "<office:styles>" +
      '<style:default-style style:family="paragraph"><style:paragraph-properties fo:margin-top="0cm" fo:margin-bottom="0.2cm" fo:line-height="115%"/>' +
      '<style:text-properties fo:font-size="11pt" style:font-name="Calibri"/></style:default-style>' +
      '<style:style style:name="Standard" style:family="paragraph" style:class="text"/>' +
      '<style:style style:name="Title" style:family="paragraph" style:parent-style-name="Standard" style:class="chapter">' +
      '<style:paragraph-properties fo:margin-bottom="0.5cm"/><style:text-properties fo:font-size="28pt" fo:font-weight="bold"/>' +
      "</style:style>" +
      '<style:style style:name="Caption" style:family="paragraph" style:parent-style-name="Standard">' +
      '<style:text-properties fo:font-size="9pt" fo:font-style="italic" fo:color="#666666"/></style:style>' +
      '<style:style style:name="TableColumn" style:family="table-column"><style:table-column-properties style:column-width="' +
      ((width - 2 * margin) / 3).toFixed(2) + 'cm"/></style:style>' +
      '<style:style style:name="TableCell" style:family="table-cell"><style:table-cell-properties ' +
      'fo:padding="0.12cm" fo:border="0.5pt solid #b9bfc9"/></style:style>' +
      '<style:style style:name="TableHeader" style:family="table-cell"><style:table-cell-properties ' +
      'fo:padding="0.12cm" fo:border="0.5pt solid #b9bfc9" fo:background-color="#f1f4f8"/>' +
      '<style:text-properties fo:font-weight="bold"/></style:style>' +
      '<text:list-style style:name="L1"><text:list-level-style-bullet text:level="1" text:bullet-char="•">' +
      '<style:list-level-properties text:space-before="0.6cm" text:min-label-width="0.5cm"/></text:list-level-style-bullet></text:list-style>' +
      '<text:list-style style:name="L2"><text:list-level-style-number text:level="1" style:num-format="1" style:num-suffix=".">' +
      '<style:list-level-properties text:space-before="0.6cm" text:min-label-width="0.5cm"/></text:list-level-style-number></text:list-style>' +
      "</office:styles>" +
      '<office:automatic-styles><style:page-layout style:name="pm1"><style:page-layout-properties ' +
      'fo:page-width="' + width + 'cm" fo:page-height="' + height + 'cm" style:print-orientation="' +
      (height > width ? "portrait" : "landscape") + '" fo:margin-top="' + margin.toFixed(2) + 'cm" ' +
      'fo:margin-bottom="' + margin.toFixed(2) + 'cm" fo:margin-left="' + margin.toFixed(2) + 'cm" ' +
      'fo:margin-right="' + margin.toFixed(2) + 'cm"/></style:page-layout></office:automatic-styles>' +
      '<office:master-styles><style:master-page style:name="Standard" style:page-layout-name="pm1">' +
      (model.page.header ? "<style:header><text:p>" + xml(model.page.header) + "</text:p></style:header>" : "") +
      (model.page.footer || model.page.numbers !== false
        ? "<style:footer><text:p>" + xml(model.page.footer || "") +
          (model.page.numbers !== false ? '<text:page-number text:select-page="current">1</text:page-number>' : "") +
          "</text:p></style:footer>" : "") +
      "</style:master-page></office:master-styles></office:document-styles>";
  }

  function odtDocument(input){
    const model = documentModel(input);
    const built = odfTextBody(model, { pageWidth: 21, pageHeight: 29.7 });
    const content = '<?xml version="1.0" encoding="UTF-8"?>' +
      '<office:document-content ' + ODF_NS + ' office:version="1.2">' +
      '<office:scripts/><office:font-face-decls><style:font-face style:name="Calibri" svg:font-family="Calibri"/>' +
      '<style:font-face style:name="Courier New" svg:font-family="\'Courier New\'"/></office:font-face-decls>' +
      built.auto + '<office:body><office:text><text:h text:style-name="Title" text:outline-level="1">' +
      xml(model.title) + "</text:h>" + built.body + "</office:text></office:body>" +
      "</office:document-content>";
    const files = [
      { name: "mimetype", data: "application/vnd.oasis.opendocument.text" },
      { name: "content.xml", data: content },
      { name: "styles.xml", data: odtStyles(model, { pageWidth: 21, pageHeight: 29.7 }) },
      { name: "meta.xml", data: '<?xml version="1.0" encoding="UTF-8"?><office:document-meta ' + ODF_NS +
        ' office:version="1.2"><office:meta><meta:generator>Quartet Office</meta:generator><dc:title>' +
        xml(model.title) + "</dc:title><meta:creation-date>" + nowIso() + "</meta:creation-date></office:meta></office:document-meta>" },
      { name: "settings.xml", data: '<?xml version="1.0" encoding="UTF-8"?><office:document-settings ' + ODF_NS +
        ' office:version="1.2"><office:settings/></office:document-settings>' },
      { name: "META-INF/manifest.xml", data: manifestXml("application/vnd.oasis.opendocument.text",
        [{ name: "content.xml", type: "text/xml" }, { name: "styles.xml", type: "text/xml" },
         { name: "meta.xml", type: "text/xml" }, { name: "settings.xml", type: "text/xml" }]
          .concat(built.media.map(item => ({ name: "Pictures/" + item.name, type: item.mime })))) }
    ];
    built.media.forEach(item => files.push({ name: "Pictures/" + item.name, data: item.bytes }));
    return zipBuild(files);
  }

  function manifestXml(mime, entries){
    return '<?xml version="1.0" encoding="UTF-8"?><manifest:manifest ' +
      'xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2">' +
      '<manifest:file-entry manifest:full-path="/" manifest:version="1.2" manifest:media-type="' + mime + '"/>' +
      entries.map(item => '<manifest:file-entry manifest:full-path="' + xml(item.name) +
        '" manifest:media-type="' + xml(item.type) + '"/>').join("") +
      "</manifest:manifest>";
  }

  function odfPlainText(html){
    const blocks = blocksOf(html || "");
    return blocks.map(block => {
      if(block.type === "li") return (block.listType === "ol" ? "1. " : "\u2022 ") + textOfRuns(block.runs);
      if(block.type === "img") return block.caption || "";
      if(block.type === "table") return block.rows.map(row => row.cells.map(cell => cell.text).join("\t")).join("\n");
      if(block.type === "hr") return "---";
      return textOfRuns(block.runs);
    }).filter(Boolean).join("\n\n");
  }

  /* ------------------------------------------------------------ flat ODF */

  function flatImages(body, media){
    return String(body || "").replace(/<draw:image xlink:href="Pictures\/([^"]+)"[^>]*\/>/g, (match, name) => {
      const item = (media || []).filter(entry => entry.name === name)[0];
      if(!item) return "";
      return "<draw:image><office:binary-data>" + base64(item.bytes) + "</office:binary-data></draw:image>";
    });
  }

  function flatDocument(input){
    const model = documentModel(input);
    const built = odfTextBody(model, { pageWidth: 21, pageHeight: 29.7 });
    const styles = odtStyles(model, { pageWidth: 21, pageHeight: 29.7 });
    const styleBody = styles.replace(/^<\?xml[^>]*\?>/, "")
      .replace(/^<office:document-styles[^>]*>/, "").replace(/<\/office:document-styles>$/, "");
    const pageLayout = /<office:automatic-styles>[\s\S]*?<\/office:automatic-styles>/.exec(styleBody);
    const master = /<office:master-styles>[\s\S]*?<\/office:master-styles>/.exec(styleBody);
    const named = styleBody.replace(/<office:automatic-styles>[\s\S]*?<\/office:automatic-styles>/, "")
      .replace(/<office:master-styles>[\s\S]*?<\/office:master-styles>/, "");
    const autoBody = built.auto.replace(/^<office:automatic-styles>/, "").replace(/<\/office:automatic-styles>$/, "");
    const pageAuto = pageLayout ? pageLayout[0].replace(/^<office:automatic-styles>/, "").replace(/<\/office:automatic-styles>$/, "") : "";
    return '<?xml version="1.0" encoding="UTF-8"?>' +
      '<office:document ' + ODF_NS + ' office:version="1.2" office:mimetype="application/vnd.oasis.opendocument.text">' +
      named + '<office:automatic-styles>' + pageAuto + autoBody + '</office:automatic-styles>' +
      (master ? master[0] : "") +
      '<office:body><office:text><text:h text:style-name="Title" text:outline-level="1">' +
      xml(model.title) + "</text:h>" + flatImages(built.body, built.media) +
      "</office:text></office:body></office:document>";
  }

  /* ------------------------------------------------------------------ RTF */

  function rtfText(value, mono){
    return String(value == null ? "" : value).replace(/[\\{}]/g, c => "\\" + c).replace(/\n/g, "\\line ").replace(/[\u0080-\uffff]/g, ch => {
      const code = ch.charCodeAt(0);
      return "\\u" + (code > 32767 ? code - 65536 : code) + "?";
    });
  }

  function rtfColourTable(runs){
    const colours = [];
    runs.forEach(run => {
      [run.color, run.bg].forEach(colour => {
        if(colour && colours.indexOf(colour) === -1) colours.push(colour);
      });
    });
    if(!colours.length) return { table: "", index: function(){ return 0; } };
    const table = "{\\colortbl ;" + colours.map(colour => {
      const hex = colour.replace("#", "");
      return "\\red" + parseInt(hex.slice(0, 2), 16) + "\\green" + parseInt(hex.slice(2, 4), 16) +
        "\\blue" + parseInt(hex.slice(4, 6), 16) + ";";
    }).join("") + "}";
    return { table: table, index: function(colour){ return colour ? colours.indexOf(colour) + 1 : 0; } };
  }

  function rtfRuns(runs, colours){
    return (runs || []).map(run => {
      if(run.br) return "\\line ";
      let start = "", end = "";
      if(run.b){ start += "\\b "; end = "\\b0 " + end; }
      if(run.i){ start += "\\i "; end = "\\i0 " + end; }
      if(run.u){ start += "\\ul "; end = "\\ulnone " + end; }
      if(run.s){ start += "\\strike "; end = "\\strike0 " + end; }
      if(run.size){ start += "\\fs" + Math.round(run.size * 2) + " "; end = "\\fs22 " + end; }
      if(run.color){ start += "\\cf" + colours.index(run.color) + " "; end = "\\cf0 " + end; }
      if(run.bg){
        const hex = String(run.bg).replace("#", "");
        start += "\\highlight" + (colours.index(run.bg) || 1) + " ";
      }
      let text = rtfText(run.text);
      if(run.link && /^(https?:|mailto:)/i.test(run.link)){
        text = '{\\field{\\*\\fldinst{HYPERLINK "' + rtfText(run.link) + '"}}{\\fldrslt{' + start + text + end + "}}}";
        return text;
      }
      return "{" + start + text + end + "}";
    }).join("");
  }

  function rtfDocument(input){
    const model = documentModel(input);
    const allRuns = [];
    model.blocks.forEach(block => {
      if(block.runs) allRuns.push.apply(allRuns, block.runs);
      if(block.type === "table") block.rows.forEach(row => row.cells.forEach(cell => allRuns.push.apply(allRuns, cell.runs || [])));
    });
    const colours = rtfColourTable(allRuns);
    const margin = Math.round(marginCm(model.page) / 2.54 * 1440);
    let out = "{\\rtf1\\ansi\\ansicpg1252\\deff0\\deflang1033" +
      "{\\fonttbl{\\f0\\fswiss Calibri;}{\\f1\\fmodern Courier New;}}" + colours.table +
      "\\paperw11906\\paperh16838\\margl" + margin + "\\margr" + margin + "\\margt" + margin + "\\margb" + margin;
    if(model.page.header){
      out += "{\\header\\pard\\qr\\fs18 " + rtfText(model.page.header) + "\\par}";
    }
    if(model.page.footer || model.page.numbers !== false){
      out += "{\\footer\\pard\\qc\\fs18 " + rtfText(model.page.footer || "") +
        (model.page.numbers !== false ? "\\chpgn " : "") + "\\par}";
    }
    out += "\\pard\\fs22\\sl276\\slmult1\n";
    out += "\\pard\\qc\\b\\fs36 " + rtfText(model.title) + "\\b0\\fs22\\par\n";

    function paragraph(type, runs, align, indent){
      let head = "\\pard\\sa160\\sl276\\slmult1";
      if(align === "center") head += "\\qc";
      else if(align === "right") head += "\\qr";
      else if(align === "justify") head += "\\qj";
      else head += "\\ql";
      if(indent) head += "\\li720\\fi-360";
      if(type === "quote") head += "\\li720\\i";
      if(type && headingLevel(type)){
        head += "\\sb240\\sa120\\b\\fs" + (headingLevel(type) === 1 ? 32 : headingLevel(type) === 2 ? 28 : 24);
      }
      if(type === "li") head += "\\li720\\fi-360";
      return head + " " + rtfRuns(runs, colours) + (type && headingLevel(type) ? "\\b0\\fs22" : "") + "\\par\n";
    }

    let listCount = 0;
    model.blocks.forEach(block => {
      if(block.type === "li"){
        if(block.listType === "ol") listCount++;
        else listCount = 0;
        const prefix = block.listType === "ol" ? (listCount + ". ") : "\u2022 ";
        out += paragraph("li", [runOf(prefix, {})].concat(block.runs), block.align, true);
        return;
      }
      listCount = 0;
      if(block.type === "table"){
        const rows = block.rows || [];
        let cols = 0;
        rows.forEach(row => { cols = Math.max(cols, row.cells.reduce((n, c) => n + (c.colspan || 1), 0)); });
        const width = Math.floor(9360 / Math.max(1, cols));
        rows.forEach(row => {
          let cells = "\\trowd\\trgaph108\\trleft0";
          for(let c = 0; c < cols; c++) cells += "\\cellx" + (c + 1) * width;
          row.cells.forEach(cell => {
            const runs = (cell.runs || []).map(run => Object.assign({}, run));
            if(cell.header) runs.forEach(run => { run.b = 1; });
            cells += "\\intbl " + rtfRuns(runs, colours) + "\\cell";
          });
          out += cells + "\\row\n";
        });
        out += "\\pard\n";
        return;
      }
      if(block.type === "img"){
        const d = block.image && block.image.data;
        if(d){
          const hex = Array.from(d.bytes).map(b => b.toString(16).padStart(2, "0")).join("");
          const kind = d.mime === "image/png" ? "\\pngblip" : d.mime === "image/jpeg" ? "\\jpegblip" : "\\pngblip";
          const width = Math.round((block.image.width || 480) / 96 * 1440);
          const height = Math.round((block.image.height || 320) / 96 * 1440);
          out += "\\pard\\qc{\\pict" + kind + "\\picw" + (block.image.width || 480) + "\\pich" +
            (block.image.height || 320) + "\\picwgoal" + width + "\\pichgoal" + height + " " + hex + "}\\par\n";
          if(block.caption) out += "\\pard\\qc\\i\\fs18 " + rtfText(block.caption) + "\\par\n";
        }
        return;
      }
      if(block.type === "hr"){ out += paragraph("p", [runOf("\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014", {})], "center"); return; }
      out += paragraph(block.type, block.runs, block.align);
    });
    return out + "}";
  }

  /* ----------------------------------------------------------------- EPUB */

  function xhtmlRuns(runs){
    return (runs || []).map(run => {
      if(run.br) return "<br/>";
      let text = xml(run.text).replace(/\n/g, "<br/>");
      if(!text) return "";
      if(run.b) text = "<strong>" + text + "</strong>";
      if(run.i) text = "<em>" + text + "</em>";
      if(run.u) text = '<span style="text-decoration:underline">' + text + "</span>";
      if(run.s) text = "<s>" + text + "</s>";
      if(run.color) text = '<span style="color:' + xml(run.color) + '">' + text + "</span>";
      if(run.link && /^(https?:|mailto:|#)/i.test(run.link)){
        text = '<a href="' + xml(run.link) + '">' + text + "</a>";
      }
      return text;
    }).join("");
  }

  function xhtmlBlocks(blocks, images){
    let out = "", listOpen = null;
    blocks.forEach(block => {
      if(block.type === "li"){
        const type = block.listType === "ol" ? "ol" : "ul";
        if(listOpen !== type){
          if(listOpen) out += "</" + listOpen + ">\n";
          out += "<" + type + ">\n";
          listOpen = type;
        }
        out += "<li>" + xhtmlRuns(block.runs) + "</li>\n";
        return;
      }
      if(listOpen){ out += "</" + listOpen + ">\n"; listOpen = null; }
      if(block.type === "table"){
        out += "<table>\n";
        block.rows.forEach(row => {
          out += "<tr>";
          row.cells.forEach(cell => {
            const tag = cell.header ? "th" : "td";
            out += "<" + tag + (cell.colspan > 1 ? ' colspan="' + cell.colspan + '"' : "") +
              (cell.rowspan > 1 ? ' rowspan="' + cell.rowspan + '"' : "") +
              (cell.align ? ' style="text-align:' + cell.align + '"' : "") + ">" +
              (xhtmlRuns(cell.runs) || xml(cell.text || "")) + "</" + tag + ">";
          });
          out += "</tr>\n";
        });
        out += "</table>\n";
        return;
      }
      if(block.type === "img"){
        const image = block.image;
        if(!image || !image.data) return;
        const index = images.length;
        const ext = image.data.mime === "image/jpeg" ? "jpg" : image.data.mime === "image/gif" ? "gif" :
          image.data.mime === "image/svg+xml" ? "svg" : "png";
        images.push({ name: "image" + (index + 1) + "." + ext, bytes: image.data.bytes, mime: image.data.mime });
        out += '<figure><img src="images/' + images[images.length - 1].name + '" alt="' + xml(image.alt) +
          '" style="max-width:100%"/>' + (block.caption ? "<figcaption>" + xml(block.caption) + "</figcaption>" : "") + "</figure>\n";
        return;
      }
      if(block.type === "hr"){ out += "<hr/>\n"; return; }
      const tag = headingLevel(block.type) ? "h" + headingLevel(block.type) : block.type === "quote" ? "blockquote" : "p";
      out += "<" + tag + (block.align ? ' style="text-align:' + block.align + '"' : "") + ">" +
        (xhtmlRuns(block.runs) || "<br/>") + "</" + tag + ">\n";
    });
    if(listOpen) out += "</" + listOpen + ">\n";
    return out;
  }

  function epubDocument(input){
    const model = documentModel(input);
    const images = [];
    const body = xhtmlBlocks(model.blocks, images);
    const title = model.title;
    const uuid = "urn:uuid:quartet-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
    const chapter = '<?xml version="1.0" encoding="UTF-8"?>' +
      '<!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" lang="en"><head><meta charset="utf-8"/>' +
      "<title>" + xml(title) + '</title><link rel="stylesheet" type="text/css" href="../styles.css"/></head>' +
      "<body><h1>" + xml(title) + "</h1>" + body + "</body></html>";
    const nav = '<?xml version="1.0" encoding="UTF-8"?>' +
      '<!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">' +
      "<head><title>Contents</title></head><body><nav epub:type=\"toc\"><h1>Contents</h1><ol><li><a href=\"text/chapter1.xhtml\">" +
      xml(title) + "</a></li></ol></nav></body></html>";
    const manifest = images.map((image, i) => '<item id="img' + (i + 1) + '" href="images/' + image.name +
      '" media-type="' + image.mime + '"/>').join("");
    const opf = '<?xml version="1.0" encoding="UTF-8"?>' +
      '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id">' +
      '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="pub-id">' + uuid +
      "</dc:identifier><dc:title>" + xml(title) + "</dc:title><dc:language>en</dc:language>" +
      '<meta property="dcterms:modified">' + nowIso().replace(/Z$/, "Z") + "</meta></metadata>" +
      '<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>' +
      '<item id="chapter1" href="text/chapter1.xhtml" media-type="application/xhtml+xml"/>' +
      '<item id="css" href="styles.css" media-type="text/css"/>' + manifest + "</manifest>" +
      '<spine><itemref idref="chapter1"/></spine></package>';
    const files = [
      { name: "mimetype", data: "application/epub+zip" },
      { name: "META-INF/container.xml", data: '<?xml version="1.0" encoding="UTF-8"?>' +
        '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">' +
        '<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>' +
        "</rootfiles></container>" },
      { name: "OEBPS/content.opf", data: opf },
      { name: "OEBPS/nav.xhtml", data: nav },
      { name: "OEBPS/styles.css", data: "body{font-family:Georgia,serif;line-height:1.6;margin:5% 8%}h1,h2,h3{line-height:1.2}table{border-collapse:collapse}td,th{border:1px solid #999;padding:4px 8px}img{max-width:100%}figure{text-align:center}figcaption{font-size:90%;color:#666}" },
      { name: "OEBPS/text/chapter1.xhtml", data: chapter }
    ];
    images.forEach(image => files.push({ name: "OEBPS/images/" + image.name, data: image.bytes }));
    return zipBuild(files);
  }

  /* ------------------------------------------------------- spreadsheet ODF */

  function odfFormula(raw){
    if(!raw || raw.charAt(0) !== "=") return "";
    const text = raw.slice(1);
    return text.split(/('(?:[^']|'')*'|"(?:[^"]|"")*")/).map(part => {
      if(part.charAt(0) === '"' || part.charAt(0) === "'") return part;
      return part
        .replace(/(?:'([^']+)'|([A-Za-z_][\w.]*))!(\$?[A-Z]{1,3}\$?\d+)(?::(\$?[A-Z]{1,3}\$?\d+))?/g,
          (m, quoted, plain, first, last) => "[" + (quoted || plain) + "." + first.replace(/\$/g, "") +
            (last ? ":" + last.replace(/\$/g, "") : "") + "]")
        .replace(/(\$?[A-Z]{1,3}\$?\d+):(\$?[A-Z]{1,3}\$?\d+)/g, (m, a, b) => "[." + a.replace(/\$/g, "") + ":." + b.replace(/\$/g, "") + "]")
        .replace(/(^|[^\w.$\[])(\$?[A-Z]{1,3}\$?\d+)(?![\w.\]])/g, (m, before, ref) => before + "[." + ref.replace(/\$/g, "") + "]")
        .replace(/,/g, ";");
    }).join("");
  }

  function cellKind(text){
    const value = String(text == null ? "" : text).trim();
    if(!value) return { type: "empty" };
    if(value.charAt(0) === "=") return { type: "formula", formula: value };
    if(/^-?(?:\d+|\d*\.\d+)$/.test(value)) return { type: "float", value: Number(value), text: value };
    if(/^(TRUE|FALSE)$/i.test(value)) return { type: "boolean", value: value.toUpperCase() === "TRUE", text: value.toUpperCase() };
    if(/^\d{4}-\d{2}-\d{2}$/.test(value)) return { type: "date", value: value, text: value };
    return { type: "string", value: value, text: value };
  }

  function numberStyleXml(kind){
    if(kind === "pct") return '<number:percentage-style style:name="Npct"><number:number number:decimal-places="0"/><number:text>%</number:text></number:percentage-style>';
    if(kind === "money") return '<number:currency-style style:name="Nmoney"><number:currency-symbol>$</number:currency-symbol><number:number number:decimal-places="2" number:min-decimal-places="2"/></number:currency-style>';
    if(kind === "num") return '<number:number-style style:name="Nnum"><number:number number:decimal-places="2" number:min-decimal-places="2"/></number:number-style>';
    if(kind === "int") return '<number:number-style style:name="Nint"><number:number number:decimal-places="0"/></number:number-style>';
    if(kind === "date") return '<number:date-style style:name="Ndate"><number:year number:style="long"/><number:text>/</number:text><number:month number:style="long"/><number:text>/</number:text><number:day number:style="long"/></number:date-style>';
    return "";
  }

  function odsContent(input){
    const book = input || { tabs: [] };
    const tabs = Array.isArray(book.tabs) ? book.tabs : [];
    const cellStyles = [], cellMap = {};
    const numberStyles = [];
    const columnStyles = [], columnMap = {};
    const rowStyles = [], rowMap = {};
    const valueOf = Object.prototype.hasOwnProperty.call(input, "valueOf") &&
      typeof input.valueOf === "function" ? input.valueOf : null;
    let maxRow = 0, maxCol = 0;

    function cellStyle(st){
      const key = JSON.stringify(st || {});
      if(cellMap[key]) return cellMap[key];
      const name = "ce" + (cellStyles.length + 1);
      cellMap[key] = name;
      const props = [];
      if(st && st.bg) props.push('fo:background-color="' + st.bg + '"');
      if(st && st.bd) props.push('fo:border="0.5pt solid #666666"');
      const para = [];
      if(st && st.a) para.push('fo:text-align="' + st.a + '"');
      const textProps = [];
      if(st && st.b) textProps.push('fo:font-weight="bold"');
      if(st && st.i) textProps.push('fo:font-style="italic"');
      if(st && st.u) textProps.push('style:text-underline-style="solid"');
      let data = "";
      if(st && st.f){
        const xmlStyle = numberStyleXml(st.f);
        if(xmlStyle && numberStyles.indexOf(xmlStyle) === -1) numberStyles.push(xmlStyle);
        if(xmlStyle) data = ' style:data-style-name="N' + st.f + '"';
      }
      cellStyles.push('<style:style style:name="' + name + '" style:family="table-cell"' + data + ">" +
        (props.length ? "<style:table-cell-properties " + props.join(" ") + "/>" : "") +
        (para.length ? "<style:paragraph-properties " + para.join(" ") + "/>" : "") +
        (textProps.length ? "<style:text-properties " + textProps.join(" ") + "/>" : "") + "</style:style>");
      return name;
    }

    function colStyle(width){
      const key = String(width || 104);
      if(columnMap[key]) return columnMap[key];
      const name = "co" + (columnStyles.length + 1);
      columnMap[key] = name;
      columnStyles.push('<style:style style:name="' + name + '" style:family="table-column">' +
        '<style:table-column-properties style:column-width="' + (Number(key) / 96 * 2.54).toFixed(2) + 'cm"/></style:style>');
      return name;
    }

    function rowStyle(height){
      const key = String(height || 0);
      if(rowMap[key]) return rowMap[key];
      const name = "ro" + (rowStyles.length + 1);
      rowMap[key] = name;
      rowStyles.push('<style:style style:name="' + name + '" style:family="table-row">' +
        '<style:table-row-properties style:row-height="' + (Number(key) / 96 * 2.54).toFixed(2) + 'cm"/></style:style>');
      return name;
    }

    function used(tab){
      let lastRow = 0, lastCol = 0;
      Object.keys(tab.cells || {}).forEach(ref => {
        const m = /^([A-Z]+)(\d+)$/.exec(ref);
        if(!m) return;
        let col = 0;
        for(let i = 0; i < m[1].length; i++) col = col * 26 + (m[1].charCodeAt(i) - 64);
        col -= 1;
        const row = parseInt(m[2], 10) - 1;
        if(row > lastRow) lastRow = row;
        if(col > lastCol) lastCol = col;
      });
      (tab.merges || []).forEach(m => { lastRow = Math.max(lastRow, m.r2); lastCol = Math.max(lastCol, m.c2); });
      Object.keys(tab.style || {}).forEach(ref => {
        const m = /^([A-Z]+)(\d+)$/.exec(ref);
        if(!m) return;
        let col = 0;
        for(let i = 0; i < m[1].length; i++) col = col * 26 + (m[1].charCodeAt(i) - 64);
        lastRow = Math.max(lastRow, parseInt(m[2], 10) - 1);
        lastCol = Math.max(lastCol, col - 1);
      });
      return { rows: Math.max(1, lastRow + 1), cols: Math.max(1, lastCol + 1) };
    }

    function cellXml(tab, ref, row, col){
      const raw = (tab.cells && tab.cells[ref]) || "";
      const st = (tab.style && tab.style[ref]) || null;
      const styleName = st ? cellStyle(st) : "";
      const kind = cellKind(raw);
      const formula = odfFormula(kind.type === "formula" ? kind.formula : "");
      let valueType = kind.type === "formula" ? "" : kind.type;
      let valueAttr = "";
      let display = kind.text || "";
      if(st && st.f === "pct") valueType = "percentage";
      if(kind.type === "formula"){
        let resolved = null;
        if(valueOf) resolved = valueOf(tab, ref);
        if(resolved && typeof resolved === "object" && resolved.error) display = String(resolved.value || "#VALUE!");
        else if(typeof resolved === "number" && isFinite(resolved)){ valueType = "float"; valueAttr = String(resolved); display = String(resolved); }
        else if(typeof resolved === "boolean"){ valueType = "boolean"; valueAttr = String(resolved); display = resolved ? "TRUE" : "FALSE"; }
        else { valueType = "string"; display = resolved == null ? "" : String(resolved); }
      }
      let attrs = ' table:style-name="' + styleName + '"' + (formula ? ' table:formula="of:=' + xml(formula) + '"' : "");
      if(valueType === "percentage"){
        let percent = valueAttr || kind.value;
        if(percent == null && /%$/.test(raw)) percent = parseFloat(raw) / 100;
        if(percent == null) percent = 0;
        attrs += ' office:value-type="percentage" office:value="' + percent + '"';
      }
      else if(valueType === "float" || kind.type === "float"){ attrs += ' office:value-type="float" office:value="' + (valueAttr || kind.value) + '"'; }
      else if(valueType === "date"){ attrs += ' office:value-type="date" office:date-value="' + (valueAttr || kind.value || "") + '"'; }
      else if(valueType === "boolean"){ attrs += ' office:value-type="boolean" office:boolean-value="' + (valueAttr === "true" || valueAttr === true ? "true" : "false") + '"'; }
      else if(valueType !== "empty"){ attrs += ' office:value-type="string"'; }
      return "<table:table-cell" + attrs + "><text:p>" + (display ? xml(display) : "") + "</text:p></table:table-cell>";
    }

    function letters(index){
      let name = "", n = index + 1;
      while(n > 0){ const rem = (n - 1) % 26; name = String.fromCharCode(65 + rem) + name; n = Math.floor((n - 1) / 26); }
      return name;
    }

    let body = "";
    tabs.forEach((tab, tabIndex) => {
      const box = used(tab);
      maxRow = Math.max(maxRow, box.rows);
      maxCol = Math.max(maxCol, box.cols);
      const merges = tab.merges || [];
      const covered = (r, c) => merges.some(m => r >= m.r1 && r <= m.r2 && c >= m.c1 && c <= m.c2 && !(r === m.r1 && c === m.c1));
      const anchor = (r, c) => merges.filter(m => m.r1 === r && m.c1 === c)[0] || null;
      body += '<table:table table:name="' + xml(String(tab.name || "Sheet" + (tabIndex + 1)).slice(0, 31)) + '">';
      const firstCol = book.freezeCol ? 1 : 0;
      if(firstCol){
        body += '<table:table-header-columns>';
        body += '<table:table-column table:style-name="' + colStyle((tab.widths && tab.widths[0]) || 104) + '"/>';
        body += "</table:table-header-columns>";
      }
      for(let c = firstCol; c < box.cols; c++){
        body += '<table:table-column table:style-name="' + colStyle((tab.widths && tab.widths[c]) || 104) + '"/>';
      }
      const firstRow = book.freeze ? 1 : 0;
      const rowsXml = [];
      for(let r = 0; r < box.rows; r++){
        let row = '<table:table-row' + ((tab.heights && tab.heights[r]) ? ' table:style-name="' + rowStyle(tab.heights[r]) + '"' : "") + ">";
        for(let c = 0; c < box.cols; c++){
          if(covered(r, c)){ row += "<table:covered-table-cell/>"; continue; }
          const span = anchor(r, c);
          const ref = letters(c) + (r + 1);
          let cell = cellXml(tab, ref, r, c);
          if(span){
            cell = cell.replace("<table:table-cell", '<table:table-cell table:number-columns-spanned="' +
              (span.c2 - span.c1 + 1) + '" table:number-rows-spanned="' + (span.r2 - span.r1 + 1) + '"');
          }
          row += cell;
        }
        rowsXml.push(row + "</table:table-row>");
      }
      if(firstRow && rowsXml.length){
        body += '<table:table-header-rows>' + rowsXml.shift() + "</table:table-header-rows>" + rowsXml.join("");
      } else body += rowsXml.join("");
      body += "</table:table>";
    });
    const auto = '<office:automatic-styles>' + numberStyles.join("") + cellStyles.join("") + columnStyles.join("") + rowStyles.join("") +
      '<style:style style:name="ta1" style:family="table"><style:table-properties table:display="true"/></style:style></office:automatic-styles>';
    return {
      styles: '<office:styles><style:default-style style:family="table-cell"><style:text-properties fo:font-size="10pt"/></style:default-style></office:styles>',
      auto: auto,
      body: body,
      rows: Math.max(40, maxRow),
      cols: Math.max(12, maxCol)
    };
  }

  function odsDocument(input){
    const built = odsContent(input);
    const content = '<?xml version="1.0" encoding="UTF-8"?>' +
      '<office:document-content ' + ODF_NS + ' office:version="1.2">' + built.styles + built.auto +
      '<office:body><office:spreadsheet>' + built.body + '</office:spreadsheet></office:body></office:document-content>';
    return zipBuild([
      { name: "mimetype", data: "application/vnd.oasis.opendocument.spreadsheet" },
      { name: "content.xml", data: content },
      { name: "styles.xml", data: '<?xml version="1.0" encoding="UTF-8"?><office:document-styles ' + ODF_NS +
        ' office:version="1.2"><office:styles/><office:automatic-styles/><office:master-styles>' +
        '<style:master-page style:name="Default"/></office:master-styles></office:document-styles>' },
      { name: "meta.xml", data: '<?xml version="1.0" encoding="UTF-8"?><office:document-meta ' + ODF_NS +
        ' office:version="1.2"><office:meta><meta:generator>Quartet Office</meta:generator></office:meta></office:document-meta>' },
      { name: "META-INF/manifest.xml", data: manifestXml("application/vnd.oasis.opendocument.spreadsheet",
        [{ name: "content.xml", type: "text/xml" }, { name: "styles.xml", type: "text/xml" }, { name: "meta.xml", type: "text/xml" }]) }
    ]);
  }

  function flatWorkbook(input){
    const built = odsContent(input);
    return '<?xml version="1.0" encoding="UTF-8"?><office:document ' + ODF_NS +
      ' office:version="1.2" office:mimetype="application/vnd.oasis.opendocument.spreadsheet">' +
      built.styles + built.auto + '<office:body><office:spreadsheet>' + built.body +
      '</office:spreadsheet></office:body></office:document>';
  }

  /* --------------------------------------------------------- presentation */

  function runsFromHtml(html){
    const tree = htmlTree(String(html || ""));
    return inlineOf({ children: tree.children }, {}).runs;
  }

  function splitRuns(runs){
    const lines = [[]];
    (runs || []).forEach(run => {
      if(run.br){ lines.push([]); return; }
      lines[lines.length - 1].push(run);
    });
    return lines.filter(line => line.length);
  }

  function bodyParagraphs(slide){
    const html = slide.bodyHtml || String(slide.body || "").split("\n").map(line => xml(line)).join("<br>");
    if(/<(p|div|ul|ol|li|h[1-6])\b/i.test(html)){
      const blocks = blocksOf(html);
      const out = [];
      blocks.forEach(block => {
        if(block.runs) splitRuns(block.runs).forEach(line => out.push(line));
      });
      return out.length ? out : [runsFromHtml(html)];
    }
    return splitRuns(runsFromHtml(html)).map(line => line);
  }

  function odpContent(deck, options){
    options = options || {};
    deck = deck || { slides: [] };
    const theme = options.theme || { bg: "#fffdf8", ink: "#241f35", muted: "#6d657c" };
    const accent = options.accent || "#f2c35b";
    const pageW = 25.4, pageH = 14.2875;
    const paraPool = paragraphPool();
    const runPool = textPool();
    const pool = { para: paraPool.para, text: runPool.text };
    const media = [];
    const pageStyles = [];
    const graphicStyles = [];
    const textStyles = [];
    const slides = Array.isArray(deck.slides) ? deck.slides : [];
    let imageNo = 0;
    let tableNo = 0;
    let pageNo = 0;

    function cmX(percent){ return (Number(percent) / 100 * pageW).toFixed(2); }
    function cmY(percent){ return (Number(percent) / 100 * pageH).toFixed(2); }

    function addFrameStyle(name, extra){
      graphicStyles.push('<style:style style:name="' + name + '" style:family="graphic"><style:graphic-properties ' +
        (extra || 'style:run-through="foreground" style:wrap="none"') + "/></style:style>");
    }

    addFrameStyle("grText", 'style:run-through="foreground" style:wrap="none" style:vertical-pos="top" style:vertical-rel="page" style:horizontal-pos="left" style:horizontal-rel="page"');
    addFrameStyle("grImg", 'style:run-through="foreground" style:wrap="none" style:vertical-pos="top" style:vertical-rel="page" style:horizontal-pos="left" style:horizontal-rel="page"');
    addFrameStyle("grTable", 'style:run-through="foreground" style:wrap="none" style:vertical-pos="top" style:vertical-rel="page" style:horizontal-pos="left" style:horizontal-rel="page"');
    addFrameStyle("grBar", 'draw:fill="solid" draw:fill-color="' + accent + '" draw:stroke="none"');

    /* A PDF import gives each line its own box and a size in percent of the
       page height. Convert that back to points so the page keeps its layout. */
    function freeTextStyle(box){
      const name = "TextBox" + (textStyles.length + 1);
      const size = Math.max(1, ((Number(box.size) || 2) / 100) * pageH * 28.3465);
      const align = ["left", "center", "right", "justify"].indexOf(box.align) === -1 ? "left" : box.align;
      const colour = /^#[0-9a-f]{6}$/i.test(box.color || "") ? box.color : "#1a1a1a";
      textStyles.push('<style:style style:name="' + name + '" style:family="paragraph">' +
        '<style:paragraph-properties fo:text-align="' + align + '"/>' +
        '<style:text-properties fo:font-size="' + size.toFixed(2) + 'pt" fo:color="' + colour + '"' +
        (box.bold ? ' fo:font-weight="bold"' : "") +
        (box.italic ? ' fo:font-style="italic"' : "") + "/></style:style>");
      return name;
    }

    function textFrame(cls, x, y, w, h, paragraphs, styleName){
      let out = '<draw:frame presentation:class="' + cls + '" draw:style-name="grText" draw:name="' +
        (cls === "title" ? "Title" : cls === "notes" ? "Notes" : "Body") + '" text:anchor-type="page" ' +
        'svg:x="' + cmX(x) + 'cm" svg:y="' + cmY(y) + 'cm" svg:width="' + cmX(w) + 'cm" svg:height="' +
        cmY(h) + 'cm"><draw:text-box>';
      paragraphs.forEach(runs => {
        out += '<text:p text:style-name="' + styleName + '">' +
          (runs.map(run => runXml(run, pool)).join("") || "<text:s/>") + "</text:p>";
      });
      return out + "</draw:text-box></draw:frame>";
    }

    function imageFrame(image, x, y, w, h){
      if(!image || !image.src) return "";
      const data = dataUrl(image.src);
      if(!data) return "";
      imageNo++;
      const ext = data.mime === "image/jpeg" ? "jpg" : data.mime === "image/gif" ? "gif" : "png";
      const name = "image" + imageNo + "." + ext;
      media.push({ name: name, bytes: data.bytes, mime: data.mime });
      return '<draw:frame draw:style-name="grImg" draw:name="Picture' + imageNo + '" text:anchor-type="page" ' +
        'svg:x="' + cmX(x) + 'cm" svg:y="' + cmY(y) + 'cm" svg:width="' + cmX(w) + 'cm" svg:height="' +
        cmY(h) + 'cm"><draw:image xlink:href="Pictures/' + name +
        '" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/></draw:frame>';
    }

    function tableFrame(table, x, y, w, h){
      tableNo++;
      const rows = Math.max(1, Math.min(10, Number(table.rows) || 3));
      const cols = Math.max(1, Math.min(8, Number(table.cols) || 3));
      let out = '<draw:frame draw:style-name="grTable" draw:name="Table' + tableNo + '" text:anchor-type="page" ' +
        'svg:x="' + cmX(x) + 'cm" svg:y="' + cmY(y) + 'cm" svg:width="' + cmX(w) + 'cm" svg:height="' +
        cmY(h) + 'cm"><table:table table:name="Table' + tableNo + '">';
      for(let c = 0; c < cols; c++) out += '<table:table-column table:style-name="TableColumn"/>';
      for(let r = 0; r < rows; r++){
        out += "<table:table-row>";
        for(let c = 0; c < cols; c++){
          const value = (table.cells && table.cells[r] && table.cells[r][c]) || "";
          out += '<table:table-cell office:value-type="string" table:style-name="' +
            (table.header && r === 0 ? "TableHeader" : "TableCell") + '"><text:p>' + xml(value) + "</text:p></table:table-cell>";
        }
        out += "</table:table-row>";
      }
      return out + "</table:table></draw:frame>";
    }

    let body = "";
    slides.forEach(slide => {
      pageNo++;
      const bg = theme.bg || "#fffdf8";
      pageStyles.push('<style:style style:name="dp' + pageNo + '" style:family="drawing-page">' +
        '<style:drawing-page-properties draw:fill="solid" draw:fill-color="' + bg + '"/></style:style>');
      body += '<draw:page draw:name="Slide' + pageNo + '" draw:style-name="dp' + pageNo +
        '" draw:master-page-name="Default">';
      body += '<draw:rect draw:style-name="grBar" svg:x="0cm" svg:y="0cm" svg:width="' + pageW +
        'cm" svg:height="0.35cm"/>';

      const freeText = Array.isArray(slide.texts) ? slide.texts : [];
      if(freeText.length){
        /* A page imported from PDF already has its own geometry. Do not add a
           second title or body frame on top of it. */
        freeText.forEach(box => {
          const styleName = freeTextStyle(box);
          const lines = splitRuns(runsFromHtml(box.html || xml(box.text || "")));
          body += textFrame("outline", box.x, box.y, box.w, box.h, lines.length ? lines : [[]], styleName);
        });
      } else {
        const titleRuns = slide.titleHtml ? runsFromHtml(slide.titleHtml) : [runOf(slide.title || "", {})];
        const titleY = slide.layout === "title" ? 34 : 7;
        const titleH = slide.layout === "title" ? 20 : 20;
        body += textFrame("title", 6, titleY, 88, titleH, [titleRuns], "Title");

        const paragraphs = bodyParagraphs(slide);
        if(paragraphs.length){
          body += textFrame(slide.layout === "title" ? "subtitle" : "outline", 8, slide.layout === "title" ? 58 : 32, 84,
            slide.layout === "title" ? 24 : 46, paragraphs, "Body");
        }
      }

      (slide.images || []).forEach(image => {
        body += imageFrame(image, image.x, image.y, image.w, image.h);
      });
      (slide.tables || []).forEach(table => {
        body += tableFrame(table, table.x, table.y, table.w, table.h);
      });
      if(slide.notes){
        body += '<presentation:notes><draw:frame presentation:class="notes" draw:style-name="grText" ' +
          'draw:name="Notes" text:anchor-type="page" svg:x="1cm" svg:y="11.5cm" svg:width="23cm" ' +
          'svg:height="2.2cm"><draw:text-box>' + String(slide.notes).split("\n").map(line =>
            '<text:p text:style-name="Notes">' + xml(line) + "</text:p>").join("") +
          "</draw:text-box></draw:frame></presentation:notes>";
      }
      body += "</draw:page>";
    });

    const auto = '<office:automatic-styles>' + paraPool.xml() + runPool.xml() +
      '<style:style style:name="Title" style:family="paragraph"><style:paragraph-properties fo:text-align="left"/>' +
      '<style:text-properties fo:font-size="28pt" fo:font-weight="bold" fo:color="' + (theme.ink || "#241f35") + '"/></style:style>' +
      '<style:style style:name="Body" style:family="paragraph"><style:paragraph-properties fo:margin-bottom="0.15cm"/>' +
      '<style:text-properties fo:font-size="16pt" fo:color="' + (theme.muted || "#6d657c") + '"/></style:style>' +
      '<style:style style:name="Notes" style:family="paragraph"><style:text-properties fo:font-size="9pt"/></style:style>' +
      '<style:style style:name="TableColumn" style:family="table-column"><style:table-column-properties style:column-width="4cm"/></style:style>' +
      '<style:style style:name="TableCell" style:family="table-cell"><style:table-cell-properties fo:border="0.5pt solid #999999" fo:padding="0.1cm"/></style:style>' +
      '<style:style style:name="TableHeader" style:family="table-cell"><style:table-cell-properties fo:border="0.5pt solid #999999" fo:padding="0.1cm" fo:background-color="#eeeeee"/>' +
      '<style:text-properties fo:font-weight="bold"/></style:style>' +
      pageStyles.join("") + graphicStyles.join("") + textStyles.join("") + "</office:automatic-styles>";

    const styles = '<office:styles><style:default-style style:family="paragraph"><style:text-properties fo:font-size="16pt"/></style:default-style></office:styles>' +
      '<office:automatic-styles><style:page-layout style:name="PM1"><style:page-layout-properties ' +
      'fo:page-width="' + pageW + 'cm" fo:page-height="' + pageH + 'cm" style:print-orientation="landscape"/></style:page-layout></office:automatic-styles>' +
      '<office:master-styles><style:master-page style:name="Default" style:page-layout-name="PM1"/></office:master-styles>';
    return { auto: auto, styles: styles, body: body, media: media };
  }

  function odpDocument(deck, options){
    const built = odpContent(deck, options);
    const content = '<?xml version="1.0" encoding="UTF-8"?>' +
      '<office:document-content ' + ODF_NS + ' office:version="1.2">' +
      '<office:scripts/><office:font-face-decls><style:font-face style:name="Calibri" svg:font-family="Calibri"/></office:font-face-decls>' +
      built.auto + '<office:body><office:presentation>' + built.body +
      '</office:presentation></office:body></office:document-content>';
    const files = [
      { name: "mimetype", data: "application/vnd.oasis.opendocument.presentation" },
      { name: "content.xml", data: content },
      { name: "styles.xml", data: '<?xml version="1.0" encoding="UTF-8"?><office:document-styles ' + ODF_NS +
        ' office:version="1.2">' + built.styles + "</office:document-styles>" },
      { name: "meta.xml", data: '<?xml version="1.0" encoding="UTF-8"?><office:document-meta ' + ODF_NS +
        ' office:version="1.2"><office:meta><meta:generator>Quartet Office</meta:generator></office:meta></office:document-meta>' },
      { name: "META-INF/manifest.xml", data: manifestXml("application/vnd.oasis.opendocument.presentation",
        [{ name: "content.xml", type: "text/xml" }, { name: "styles.xml", type: "text/xml" }, { name: "meta.xml", type: "text/xml" }]
          .concat(built.media.map(item => ({ name: "Pictures/" + item.name, type: item.mime })))) }
    ];
    built.media.forEach(item => files.push({ name: "Pictures/" + item.name, data: item.bytes }));
    return zipBuild(files);
  }

  function flatDeck(deck, options){
    const built = odpContent(deck, options);
    const styleBody = built.styles.replace(/<office:automatic-styles>([\s\S]*?)<\/office:automatic-styles>/, "");
    const pageLayout = /<office:automatic-styles>[\s\S]*?<\/office:automatic-styles>/.exec(built.styles);
    const pageAuto = pageLayout ? pageLayout[0].replace(/^<office:automatic-styles>/, "").replace(/<\/office:automatic-styles>$/, "") : "";
    const autoBody = built.auto.replace(/^<office:automatic-styles>/, "").replace(/<\/office:automatic-styles>$/, "");
    const master = /<office:master-styles>[\s\S]*?<\/office:master-styles>/.exec(built.styles);
    return '<?xml version="1.0" encoding="UTF-8"?><office:document ' + ODF_NS +
      ' office:version="1.2" office:mimetype="application/vnd.oasis.opendocument.presentation">' +
      styleBody.replace(/<office:master-styles>[\s\S]*?<\/office:master-styles>/, "") +
      '<office:automatic-styles>' + pageAuto + autoBody + '</office:automatic-styles>' +
      (master ? master[0] : "") +
      '<office:body><office:presentation>' + flatImages(built.body, built.media) +
      '</office:presentation></office:body></office:document>';
  }

  /* --------------------------------------------------- compound file (CFB) */

  function u16(bytes, at, value){ bytes[at] = value & 0xFF; bytes[at + 1] = (value >>> 8) & 0xFF; }
  function u32(bytes, at, value){
    bytes[at] = value & 0xFF; bytes[at + 1] = (value >>> 8) & 0xFF;
    bytes[at + 2] = (value >>> 16) & 0xFF; bytes[at + 3] = (value >>> 24) & 0xFF;
  }
  function u64(bytes, at, value){
    u32(bytes, at, value >>> 0);
    u32(bytes, at + 4, Math.floor(value / 4294967296));
  }

  function concatBytes(list){
    const total = list.reduce((n, item) => n + item.length, 0);
    const out = new Uint8Array(total);
    let at = 0;
    list.forEach(item => { out.set(item, at); at += item.length; });
    return out;
  }

  /* One stream per named part, all regular sectors. Every stream is padded to
     the 4 KB mini-stream cutoff so the container never needs a mini FAT. */
  function compound(parts){
    const SECTOR = 512, CUTOFF = 4096;
    const list = parts.map(part => {
      const raw = bytesOf(part.data);
      const padded = new Uint8Array(Math.max(CUTOFF, raw.length));
      padded.set(raw);
      return { name: String(part.name).slice(0, 31), data: padded };
    });
    const dirSectors = Math.ceil((list.length + 1) * 128 / SECTOR);
    const streamSectors = list.reduce((n, part) => n + Math.ceil(part.data.length / SECTOR), 0);
    let fatSectors = 1;
    while(fatSectors * 128 < fatSectors + dirSectors + streamSectors) fatSectors++;
    const dataStart = fatSectors + dirSectors;
    const totalSectors = dataStart + streamSectors;
    const out = new Uint8Array(SECTOR + totalSectors * SECTOR);

    /* Header */
    out.set([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1], 0);
    u16(out, 24, 0x003E);
    u16(out, 26, 3);
    u16(out, 28, 0xFFFE);
    u16(out, 30, 9);
    u16(out, 32, 6);
    u32(out, 40, 0);
    u32(out, 44, fatSectors);
    u32(out, 48, fatSectors);
    u32(out, 52, 0);
    u32(out, 56, CUTOFF);
    u32(out, 60, 0xFFFFFFFE);
    u32(out, 64, 0);
    u32(out, 68, 0xFFFFFFFE);
    u32(out, 72, 0);
    for(let i = 0; i < 109; i++) u32(out, 76 + i * 4, i < fatSectors ? i : 0xFFFFFFFF);

    /* FAT */
    const fat = new Uint32Array(fatSectors * 128);
    fat.fill(0xFFFFFFFF);
    for(let i = 0; i < fatSectors; i++) fat[i] = 0xFFFFFFFD;
    let next = fatSectors;
    for(let i = 0; i < dirSectors; i++){ fat[next] = i === dirSectors - 1 ? 0xFFFFFFFE : next + 1; next++; }
    let sectorNo = dataStart;
    list.forEach(part => {
      part.start = sectorNo;
      const count = Math.ceil(part.data.length / SECTOR);
      for(let i = 0; i < count; i++){
        fat[sectorNo] = i === count - 1 ? 0xFFFFFFFE : sectorNo + 1;
        sectorNo++;
      }
    });
    for(let i = 0; i < fat.length; i++) u32(out, SECTOR * (1 + Math.floor(i / 128)) + (i % 128) * 4, fat[i]);

    /* Directory */
    const dir = new Uint8Array(dirSectors * SECTOR);
    function entry(index, name, type, child, right, start, size){
      const at = index * 128;
      for(let i = 0; i < name.length && i < 31; i++) u16(dir, at + i * 2, name.charCodeAt(i));
      u16(dir, at + 64, (name.length + 1) * 2);
      dir[at + 66] = type;
      dir[at + 67] = 1;
      u32(dir, at + 68, 0xFFFFFFFF);
      u32(dir, at + 72, right);
      u32(dir, at + 76, child);
      u32(dir, at + 96, 0);
      u64(dir, at + 100, 0);
      u64(dir, at + 108, 0);
      u32(dir, at + 116, start == null ? 0xFFFFFFFE : start);
      u64(dir, at + 120, size || 0);
    }
    entry(0, "Root Entry", 5, list.length ? 1 : 0xFFFFFFFF, 0xFFFFFFFF, 0xFFFFFFFE, 0);
    list.forEach((part, i) => entry(i + 1, part.name, 2, 0xFFFFFFFF,
      i === list.length - 1 ? 0xFFFFFFFF : i + 2, part.start, part.data.length));
    out.set(dir, SECTOR * (1 + fatSectors));

    /* Streams are laid out in the same order the FAT chains use. */
    let offset = SECTOR * (1 + fatSectors + dirSectors);
    list.forEach(part => { out.set(part.data, offset); offset += part.data.length; });
    return out;
  }

  function wordTextFrom(model){
    const lines = [model.title];
    model.blocks.forEach(block => {
      if(block.type === "li") lines.push((block.listType === "ol" ? "- " : "\u2022 ") + textOfRuns(block.runs));
      else if(block.type === "table"){
        block.rows.forEach(row => lines.push(row.cells.map(cell => cell.text).join("\t")));
      } else if(block.type === "img"){ if(block.caption) lines.push(block.caption); }
      else if(block.type === "hr") lines.push("----------");
      else lines.push(textOfRuns(block.runs));
    });
    return lines.join("\r") + "\r";
  }

  function wordDocument(input){
    const model = documentModel(input);
    const text = wordTextFrom(model);
    const encoded = new Uint8Array(text.length * 2);
    for(let i = 0; i < text.length; i++) u16(encoded, i * 2, text.charCodeAt(i));
    const textOffset = 0x800;
    const word = new Uint8Array(textOffset + encoded.length);
    u16(word, 0x00, 0xA5EC);
    u16(word, 0x02, 0x00C1);
    u16(word, 0x06, 0x0409);
    u16(word, 0x0A, 0x1204);
    u16(word, 0x0C, 0x00C1);
    u32(word, 0x18, textOffset);
    u32(word, 0x1C, word.length);
    u16(word, 0x20, 0x000E);
    u16(word, 0x3E, 0x0016);
    u32(word, 0x40, word.length);
    u32(word, 0x4C, text.length);
    u16(word, 0x98, 0x005D);
    word.set(encoded, textOffset);

    const plc = new Uint8Array(16);
    u32(plc, 0, 0);
    u32(plc, 4, text.length);
    u16(plc, 8, 0);
    u32(plc, 10, textOffset);
    u16(plc, 14, 0);
    const clx = new Uint8Array(5 + plc.length);
    clx[0] = 0x02;
    u32(clx, 1, plc.length);
    clx.set(plc, 5);
    u32(word, 0x1A2, 0);
    u32(word, 0x1A6, clx.length);
    return compound([
      { name: "WordDocument", data: word },
      { name: "1Table", data: clx }
    ]);
  }

  /* ------------------------------------------------------------ BIFF8 XLS */

  function biff(type, payload){
    const body = payload ? bytesOf(payload) : new Uint8Array(0);
    const out = new Uint8Array(4 + body.length);
    u16(out, 0, type);
    u16(out, 2, body.length);
    out.set(body, 4);
    return out;
  }

  function biffU16(value){ const out = new Uint8Array(2); u16(out, 0, value); return out; }
  function biffU32(value){ const out = new Uint8Array(4); u32(out, 0, value); return out; }
  function biffDouble(value){ const out = new Uint8Array(8); new DataView(out.buffer).setFloat64(0, Number(value) || 0, true); return out; }
  function biffText(value, wide){
    const text = String(value == null ? "" : value);
    const out = new Uint8Array(2 + 1 + (wide ? text.length * 2 : text.length));
    u16(out, 0, text.length);
    out[2] = wide ? 1 : 0;
    for(let i = 0; i < text.length; i++){
      if(wide) u16(out, 3 + i * 2, text.charCodeAt(i));
      else out[3 + i] = text.charCodeAt(i) & 0xFF;
    }
    return out;
  }
  function isAscii(value){ return /^[\x00-\xff]*$/.test(String(value || "")); }
  function labelRecord(row, col, xf, value){
    const text = String(value == null ? "" : value);
    const wide = !isAscii(text);
    const out = new Uint8Array(6 + 2 + 1 + (wide ? text.length * 2 : text.length));
    u16(out, 0, row); u16(out, 2, col); u16(out, 4, xf);
    u16(out, 6, text.length); out[8] = wide ? 1 : 0;
    for(let i = 0; i < text.length; i++){
      if(wide) u16(out, 9 + i * 2, text.charCodeAt(i));
      else out[9 + i] = text.charCodeAt(i) & 0xFF;
    }
    return out;
  }

  const BIFF_FUNCTIONS = { COUNT: 0, IF: 1, SUM: 4, AVERAGE: 5, MIN: 6, MAX: 7, ABS: 24,
    INT: 25, SIGN: 26, ROUND: 27, SQRT: 20, EXP: 21, LN: 22, LOG10: 23, MOD: 39,
    AND: 36, OR: 37, NOT: 38, LEN: 32, TRUE: 34, FALSE: 35, MID: 31, VALUE: 33,
    DATE: 65, DAY: 67, MONTH: 68, YEAR: 69, LOG: 109, LOWER: 112, UPPER: 113,
    LEFT: 115, RIGHT: 116, TRIM: 118, COUNTA: 169, PRODUCT: 183, ROUNDUP: 212,
    ROUNDDOWN: 213, MEDIAN: 227, SUMPRODUCT: 228, CONCATENATE: 336, POWER: 337,
    SUMIF: 345, COUNTIF: 346, COUNTBLANK: 347, AVERAGEIF: 410 };
  const BIFF_OPS = { "+": 0x03, "-": 0x04, "*": 0x05, "/": 0x06, "^": 0x07, "&": 0x08,
    "<": 0x09, "<=": 0x0A, "=": 0x0B, ">=": 0x0C, ">": 0x0D, "<>": 0x0E };

  function biffRef(text){
    const m = /^(\$?)([A-Z]{1,3})(\$?)(\d+)$/.exec(String(text || "").toUpperCase());
    if(!m) return null;
    let col = 0;
    for(let i = 0; i < m[2].length; i++) col = col * 26 + (m[2].charCodeAt(i) - 64);
    return { row: parseInt(m[4], 10) - 1, col: col - 1,
      colAbs: m[1] === "$", rowAbs: m[3] === "$" };
  }
  function biffRefCol(ref){
    return (ref.col & 0x3FFF) | (ref.colAbs ? 0 : 0x4000) | (ref.rowAbs ? 0 : 0x8000);
  }

  function biffRpn(text){
    const source = String(text || "").replace(/^=/, "").trim();
    if(!source) return null;
    const tokens = [];
    const re = /\s*(?:(\d+(?:\.\d+)?)|("(?:[^"]|"")*")|(TRUE|FALSE)(?![A-Z0-9])|([A-Za-z_][A-Za-z0-9_.]*)\s*\(|([A-Z]{1,3}\d+)(?![A-Z0-9(])(?::([A-Z]{1,3}\d+))?|([()+\-*\/^&<>=%,])|\s*$)/gy;
    let at = 0, m;
    while(at < source.length){
      re.lastIndex = at;
      m = re.exec(source);
      if(!m){ return null; }
      at = re.lastIndex;
      if(m[1] != null) tokens.push({ kind: "num", value: Number(m[1]) });
      else if(m[2] != null) tokens.push({ kind: "str", value: m[2].slice(1, -1).replace(/""/g, '"') });
      else if(m[3] != null) tokens.push({ kind: "bool", value: m[3] === "TRUE" });
      else if(m[4] != null) tokens.push({ kind: "func", name: m[4].toUpperCase() });
      else if(m[5] != null){
        const first = biffRef(m[5]);
        if(m[6]){
          const last = biffRef(m[6]);
          if(!first || !last) return null;
          tokens.push({ kind: "range", first: first, last: last });
        } else {
          if(!first) return null;
          tokens.push({ kind: "ref", ref: first });
        }
      }
      else if(m[7] != null) tokens.push({ kind: "op", op: m[7] });
    }

    const out = [];
    const ops = [];
    const args = [];
    function prec(op){ return op === "^" ? 4 : op === "*" || op === "/" ? 3 : op === "+" || op === "-" ? 2 : 1; }
    function emitOp(op){
      if(op === "u-"){ out.push({ kind: "neg" }); return; }
      if(op === "%"){ out.push({ kind: "pct" }); return; }
      out.push({ kind: "op", op: op });
    }
    let expectValue = true;
    for(let i = 0; i < tokens.length; i++){
      const token = tokens[i];
      if(token.kind === "num" || token.kind === "str" || token.kind === "bool" || token.kind === "ref" || token.kind === "range"){
        out.push(token); expectValue = false; continue;
      }
      if(token.kind === "func"){
        ops.push({ kind: "func", name: token.name });
        args.push(0);
        expectValue = true;
        continue;
      }
      if(token.kind === "op"){
        const op = token.op;
        if(op === "("){ ops.push({ kind: "paren" }); expectValue = true; continue; }
        if(op === ")"){
          while(ops.length && ops[ops.length - 1].kind !== "paren" && ops[ops.length - 1].kind !== "func") emitOp(ops.pop().op);
          if(!ops.length) return null;
          const top = ops.pop();
          if(top.kind === "func"){
            const count = args.pop();
            out.push({ kind: "func", name: top.name, argc: count + (expectValue ? 0 : 1) });
            expectValue = false;
          } else expectValue = false;
          continue;
        }
        if(op === ","){
          while(ops.length && ops[ops.length - 1].kind !== "paren" && ops[ops.length - 1].kind !== "func") emitOp(ops.pop().op);
          if(args.length) args[args.length - 1]++;
          expectValue = true;
          continue;
        }
        if(op === "%" ){ emitOp("%"); expectValue = false; continue; }
        if(op === "+" || op === "-"){
          if(expectValue && op === "-"){ ops.push({ kind: "op", op: "u-" }); continue; }
          if(expectValue) return null;
        }
        while(ops.length){
          const top = ops[ops.length - 1];
          if(top.kind !== "op" || top.op === "u-") break;
          if(prec(top.op) < prec(op) || (prec(top.op) === prec(op) && op === "^")) break;
          emitOp(ops.pop().op);
        }
        ops.push({ kind: "op", op: op });
        expectValue = true;
        continue;
      }
    }
    while(ops.length){
      const top = ops.pop();
      if(top.kind !== "op") return null;
      emitOp(top.op);
    }
    if(expectValue) return null;

    const bytes = [];
    function push8(v){ bytes.push(v & 0xFF); }
    function push16(v){ bytes.push(v & 0xFF, (v >>> 8) & 0xFF); }
    for(const item of out){
      if(item.kind === "num"){
        if(Number.isInteger(item.value) && item.value >= -32768 && item.value <= 32767){ push8(0x1E); push16(item.value); }
        else { push8(0x1F); const d = new Uint8Array(8); new DataView(d.buffer).setFloat64(0, item.value, true); bytes.push.apply(bytes, d); }
      } else if(item.kind === "str"){
        const text = item.value;
        push8(0x17); push8(text.length); push8(0);
        for(let i = 0; i < text.length; i++) push8(text.charCodeAt(i));
      } else if(item.kind === "bool"){ push8(0x1D); push8(item.value ? 1 : 0); push8(0); }
      else if(item.kind === "ref"){ push8(0x44); push16(item.ref.row); push16(biffRefCol(item.ref)); }
      else if(item.kind === "range"){
        /* ptgArea (value class) carries four coordinates; ptgRef carries one. */
        push8(0x45); push16(item.first.row); push16(item.last.row);
        push16(biffRefCol(item.first)); push16(biffRefCol(item.last));
      }
      else if(item.kind === "func"){
        if(BIFF_FUNCTIONS[item.name] == null) return null;
        /* ptgFuncVar is argc first, then the function index. ptgFunc has no
           argument count and is only valid for a fixed-arity function. */
        push8(0x42); push8(item.argc); push16(BIFF_FUNCTIONS[item.name]);
      }
      else if(item.kind === "op"){ push8(BIFF_OPS[item.op]); }
      else if(item.kind === "neg") push8(0x13);
      else if(item.kind === "pct") push8(0x14);
    }
    return new Uint8Array(bytes);
  }

  function excelSerial(iso){
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
    if(!m) return 0;
    return Math.round((Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - Date.UTC(1899, 11, 30)) / 86400000);
  }

  function xlsDocument(input){
    const book = input || { tabs: [] };
    const tabs = Array.isArray(book.tabs) ? book.tabs : [];
    const valueOf = Object.prototype.hasOwnProperty.call(input, "valueOf") &&
      typeof input.valueOf === "function" ? input.valueOf : null;
    const fonts = [{ b: 0, i: 0, u: 0 }];
    const fontIndex = {};
    const xfs = [{ font: 0, fmt: 0, style: true, align: 0 }];
    const xfIndex = {};
    const formats = [];
    const formatIndex = {};

    function fontFor(st){
      const key = [st && st.b ? 1 : 0, st && st.i ? 1 : 0, st && st.u ? 1 : 0].join("");
      if(fontIndex[key] != null) return fontIndex[key];
      fonts.push({ b: st && st.b ? 1 : 0, i: st && st.i ? 1 : 0, u: st && st.u ? 1 : 0 });
      fontIndex[key] = fonts.length - 1;
      return fonts.length - 1;
    }

    function formatFor(st){
      if(!st || !st.f) return 0;
      if(st.f === "int") return 1;
      if(st.f === "num") return 2;
      if(st.f === "pct") return 9;
      if(st.f === "date") return 14;
      if(st.f === "money"){
        if(formatIndex.money == null){
          formats.push({ id: 164, code: '"$"#,##0.00' });
          formatIndex.money = 164;
        }
        return 164;
      }
      return 0;
    }

    function xfFor(st){
      const font = fontFor(st);
      const fmt = formatFor(st);
      const align = st && (st.a === "center" ? 2 : st.a === "right" ? 3 : st.a === "left" ? 1 : 0) || 0;
      const key = font + ":" + fmt + ":" + align;
      if(xfIndex[key] != null) return xfIndex[key];
      xfs.push({ font: font, fmt: fmt, style: false, align: align });
      xfIndex[key] = xfs.length - 1;
      return xfs.length - 1;
    }

    const used = { rows: 1, cols: 1 };
    tabs.forEach(tab => {
      Object.keys(tab.cells || {}).forEach(ref => {
        const m = /^([A-Z]+)(\d+)$/.exec(ref);
        if(!m) return;
        let col = 0;
        for(let i = 0; i < m[1].length; i++) col = col * 26 + (m[1].charCodeAt(i) - 64);
        used.rows = Math.max(used.rows, parseInt(m[2], 10));
        used.cols = Math.max(used.cols, col);
        xfFor((tab.style && tab.style[ref]) || null);
      });
    });
    if(!tabs.length) tabs.push({ name: "Sheet1", cells: {}, style: {}, merges: [], widths: {}, heights: {} });

    function bof(kind){
      const out = new Uint8Array(16);
      u16(out, 0, 0x0600); u16(out, 2, kind); u16(out, 4, 0x0DBB); u16(out, 6, 0x07CC);
      u32(out, 8, 0); u32(out, 12, 0x0600);
      return biff(0x0809, out);
    }
    function fontRecord(font){
      const name = "Arial";
      const out = new Uint8Array(16 + name.length);
      u16(out, 0, 200); u16(out, 2, (font.i ? 2 : 0) | (font.u ? 0 : 0));
      u16(out, 4, 0x7FFF); u16(out, 6, font.b ? 700 : 400); u16(out, 8, 0);
      out[10] = font.u ? 1 : 0; out[11] = 0; out[12] = 0; out[13] = 0;
      out[14] = name.length; out[15] = 0;
      for(let i = 0; i < name.length; i++) out[16 + i] = name.charCodeAt(i);
      return biff(0x0031, out);
    }
    function xfRecord(xf){
      const out = new Uint8Array(20);
      u16(out, 0, xf.font); u16(out, 2, xf.fmt);
      u16(out, 4, 0xFFF1 | (xf.style ? 4 : 0));
      out[6] = (xf.align || 0) | (2 << 4);
      u16(out, 18, 0x0021);
      return biff(0x00E0, out);
    }

    const globals = [bof(0x0005), biff(0x0042, biffU16(1200)), biff(0x0161, biffU16(0)),
      biff(0x013D, biffU16(Math.max(1, tabs.length)))];
    const window1 = new Uint8Array(18);
    u16(window1, 0, 0); u16(window1, 2, 0); u16(window1, 4, 0x3FCF); u16(window1, 6, 0x2A4E);
    u16(window1, 8, 0x0038); u16(window1, 10, 0); u16(window1, 12, 0); u16(window1, 14, 1); u16(window1, 16, 600);
    globals.push(biff(0x003D, window1));
    fonts.forEach(font => globals.push(fontRecord(font)));
    formats.forEach(item => globals.push(biff(0x041E, concatBytes([biffU16(item.id), biffText(item.code, false)]))));
    xfs.forEach(xf => globals.push(xfRecord(xf)));

    const sheetParts = [];
    tabs.forEach(tab => {
      const rows = Math.max(1, used.rows);
      const cols = Math.max(1, used.cols);
      const parts = [bof(0x0010)];
      const dim = new Uint8Array(14);
      u32(dim, 0, 0); u32(dim, 4, rows); u16(dim, 8, 0); u16(dim, 10, cols); u16(dim, 12, 0);
      parts.push(biff(0x0200, dim));
      Object.keys(tab.widths || {}).forEach(col => {
        const info = new Uint8Array(12);
        u16(info, 0, Number(col)); u16(info, 2, Number(col));
        u16(info, 4, Math.round((Number(tab.widths[col]) || 104) / 7 * 256));
        u16(info, 6, 0); u16(info, 8, 1); u16(info, 10, 0);
        parts.push(biff(0x007D, info));
      });
      Object.keys(tab.heights || {}).forEach(row => {
        const rec = new Uint8Array(16);
        u16(rec, 0, Number(row)); u16(rec, 2, 0); u16(rec, 4, cols);
        u16(rec, 6, Math.round((Number(tab.heights[row]) || 20) * 15)); u16(rec, 8, 0);
        u16(rec, 10, 0); u16(rec, 12, 0x0100); u16(rec, 14, 0);
        parts.push(biff(0x0208, rec));
      });
      Object.keys(tab.cells || {}).forEach(ref => {
        const m = /^([A-Z]+)(\d+)$/.exec(ref);
        if(!m) return;
        let col = 0;
        for(let i = 0; i < m[1].length; i++) col = col * 26 + (m[1].charCodeAt(i) - 64);
        col -= 1;
        const row = parseInt(m[2], 10) - 1;
        const raw = String(tab.cells[ref] || "");
        const st = (tab.style && tab.style[ref]) || null;
        const xf = xfFor(st);
        if(raw.charAt(0) === "="){
          const rpn = biffRpn(raw);
          let cached = valueOf ? valueOf(tab, ref) : 0;
          if(cached && typeof cached === "object") cached = cached.value;
          const value = typeof cached === "number" && isFinite(cached) ? cached : 0;
          if(rpn){
            const out = new Uint8Array(22 + rpn.length);
            u16(out, 0, row); u16(out, 2, col); u16(out, 4, xf);
            new DataView(out.buffer).setFloat64(6, value, true);
            u16(out, 14, 0); u32(out, 16, 0); u16(out, 20, rpn.length);
            out.set(rpn, 22);
            parts.push(biff(0x0006, out));
          } else {
            const out = new Uint8Array(14);
            u16(out, 0, row); u16(out, 2, col); u16(out, 4, xf);
            new DataView(out.buffer).setFloat64(6, value, true);
            parts.push(biff(0x0203, out));
          }
        } else if(raw.trim() !== ""){
          const kind = cellKind(raw);
          if(kind.type === "float"){
            const out = new Uint8Array(14);
            u16(out, 0, row); u16(out, 2, col); u16(out, 4, xf);
            new DataView(out.buffer).setFloat64(6, kind.value, true);
            parts.push(biff(0x0203, out));
          } else if(kind.type === "boolean"){
            const out = new Uint8Array(8);
            u16(out, 0, row); u16(out, 2, col); u16(out, 4, xf);
            out[6] = kind.value ? 1 : 0; out[7] = 0;
            parts.push(biff(0x0205, out));
          } else if(kind.type === "date"){
            const out = new Uint8Array(14);
            u16(out, 0, row); u16(out, 2, col); u16(out, 4, xf);
            new DataView(out.buffer).setFloat64(6, excelSerial(kind.value), true);
            parts.push(biff(0x0203, out));
          } else {
            parts.push(biff(0x0204, labelRecord(row, col, xf, raw)));
          }
        }
      });
      const merges = tab.merges || [];
      if(merges.length){
        const out = new Uint8Array(2 + merges.length * 8);
        u16(out, 0, merges.length);
        merges.forEach((m, i) => {
          const at = 2 + i * 8;
          u16(out, at, m.r1); u16(out, at + 2, m.r2); u16(out, at + 4, m.c1); u16(out, at + 6, m.c2);
        });
        parts.push(biff(0x00E5, out));
      }
      const window2 = new Uint8Array(18);
      u16(window2, 0, 0x06B6);
      parts.push(biff(0x023E, window2));
      parts.push(biff(0x000A));
      sheetParts.push(concatBytes(parts));
    });

    const sheetsPosition = globals.length;
    tabs.forEach(tab => {
      const name = String(tab.name || "Sheet").slice(0, 31);
      const wide = !isAscii(name);
      const payload = new Uint8Array(8 + (wide ? name.length * 2 : name.length));
      u32(payload, 0, 0);
      u16(payload, 4, 0);
      payload[6] = Math.min(255, name.length);
      payload[7] = wide ? 1 : 0;
      if(wide){ for(let i = 0; i < name.length; i++) u16(payload, 8 + i * 2, name.charCodeAt(i)); }
      else { for(let i = 0; i < name.length; i++) payload[8 + i] = name.charCodeAt(i) & 0xFF; }
      globals.push(biff(0x0085, payload));
    });
    globals.push(biff(0x000A));
    let offset = globals.reduce((n, item) => n + item.length, 0);
    tabs.forEach((tab, i) => {
      const nameAt = globals.length - tabs.length - 1 + i;
      const rec = globals[nameAt];
      if(rec) u32(rec, 4, offset);
      offset += sheetParts[i].length;
    });
    return compound([{ name: "Workbook", data: concatBytes(globals.concat(sheetParts)) }]);
  }

  const API = {};

  root.App = root.App || {};
  root.App.formats = root.App.formats || {};
  API.documentModel = documentModel;
  API.blocksOf = blocksOf;
  API.odt = odtDocument;
  API.fodt = flatDocument;
  API.rtf = rtfDocument;
  API.epub = epubDocument;
  API.ods = odsDocument;
  API.fods = flatWorkbook;
  API.odp = odpDocument;
  API.fodp = flatDeck;
  API.odfFormula = odfFormula;
  API.doc = wordDocument;
  API.xls = xlsDocument;
  API.biffFormula = biffRpn;
  API.cfb = compound;
  API.xml = xml;
  root.App.formats.writers = API;
  if(typeof module === "object" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : this));
