(function(){
  "use strict";
  const { $, $$, store, files, toast, flash, escapeHtml, download, ui, relTime } = App;

  const homeEl = $("#docs-home");
  const editorEl = $("#docs-editor");
  const listEl = $("#docs-files");
  const nameEl = $("#doc-name");
  const titleEl = $("#doc-title");
  const bodyEl = $("#doc-body");
  const savedEl = $("#doc-saved");
  const wordsEl = $("#doc-words");
  const metaEl = $("#doc-meta");

  let fileId = null;
  let lastRange = null;
  let lastHost = null;
  let pageCfg = { margins: "normal", header: "", footer: "", numbers: true };
  const pageEl = $(".page");

  const home = App.Home.mount("doc", listEl, { onNew: newDoc, onOpen: open });

  /* ------------------------------------------------------------- state */

  function setMode(editing){
    homeEl.classList.toggle("on", !editing);
    editorEl.classList.toggle("on", editing);
    if(!editing) home.render();
  }

  function updateWords(){
    const text = ((titleEl.textContent || "") + " " + (bodyEl.innerText || "")).trim();
    const n = text ? text.split(/\s+/).filter(Boolean).length : 0;
    wordsEl.textContent = n + (n === 1 ? " word" : " words");
  }

  function saveNow(){
    if(!fileId) return;
    files.save(fileId, { html: bodyEl.innerHTML, page: pageCfg }, nameEl.value.trim() || "Untitled document");
    if(App.singleApp) document.title = (nameEl.value.trim() || "Untitled document") + " · Quartet Docs";
    flash(savedEl);
  }
  const saveSoon = App.debounce(saveNow, 500);

  function open(id){
    if(fileId && fileId !== id) saveNow();
    const data = files.get(id);
    const meta = files.meta(id);
    if(!data || !meta){ toast("That document is gone."); setMode(false); return; }
    fileId = id;
    nameEl.value = data.name || "Untitled document";
    titleEl.textContent = data.name || "Untitled document";
    bodyEl.innerHTML = data.html || "";
    metaEl.textContent = "Edited " + relTime(meta.updatedAt) + " · saved in this browser";
    pageCfg = Object.assign({ margins: "normal", header: "", footer: "", numbers: true }, data.page || {});
    applyPage();
    store.set("open.doc", id);
    lastRange = null;
    lastHost = bodyEl;
    setMode(true);
    updateWords();
    if(App.singleApp) document.title = (data.name || "Untitled document") + " · Quartet Docs";
  }

  function newDoc(){
    const meta = files.create("doc", "Untitled document", { html: "" });
    open(meta.id);
    setTimeout(() => {
      titleEl.focus();
      const sel = document.getSelection();
      if(sel){ sel.selectAllChildren(titleEl); }
    }, 60);
  }

  function createWith(html, label){
    const meta = files.create("doc", label || "Untitled document", { html: html || "" });
    open(meta.id);
    return meta;
  }

  function insert(html){
    if(!fileId) return;
    restore();
    const sel = document.getSelection();
    if(!sel || !bodyEl.contains(sel.anchorNode)){
      bodyEl.focus();
      const range = document.createRange();
      range.selectNodeContents(bodyEl);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    }
    document.execCommand("insertHTML", false, html);
    saveNow();
    updateWords();
  }

  /* --------------------------------------------------------- selection */

  document.addEventListener("selectionchange", () => {
    const sel = document.getSelection();
    if(!sel || !sel.rangeCount) return;
    const node = sel.anchorNode;
    if(!node) return;
    const host = titleEl.contains(node) ? titleEl : bodyEl.contains(node) ? bodyEl : null;
    if(!host) return;
    lastHost = host;
    lastRange = sel.getRangeAt(0).cloneRange();
  });

  function restore(){
    const host = lastHost === titleEl || lastHost === bodyEl ? lastHost : bodyEl;
    host.focus();
    if(lastRange && host.contains(lastRange.startContainer)){
      const sel = document.getSelection();
      sel.removeAllRanges();
      sel.addRange(lastRange);
    }
  }

  /* ------------------------------------------------------------ events */

  nameEl.addEventListener("input", () => {
    titleEl.textContent = nameEl.value;
    updateWords();
    saveSoon();
  });

  titleEl.addEventListener("input", () => {
    nameEl.value = titleEl.textContent || "Untitled document";
    updateWords();
    saveSoon();
  });

  titleEl.addEventListener("keydown", e => {
    if(e.key === "Enter"){ e.preventDefault(); bodyEl.focus(); }
  });

  bodyEl.addEventListener("input", () => {
    updateWords();
    saveSoon();
  });

  function exec(cmd, value){
    restore();
    document.execCommand(cmd, false, value === undefined ? null : value);
    saveSoon();
  }

  $$("#docs-editor button.tb[data-cmd]").forEach(btn => {
    btn.addEventListener("mousedown", e => {
      e.preventDefault();
      restore();
      exec(btn.dataset.cmd, btn.dataset.val);
    });
  });

  $("#doc-font").addEventListener("change", e => {
    restore();
    document.execCommand("styleWithCSS", false, true);
    exec("fontName", e.target.value);
  });

  $("#doc-size").addEventListener("change", e => {
    const px = e.target.value;
    restore();
    document.execCommand("styleWithCSS", false, true);
    document.execCommand("fontSize", false, "7");
    $$('font[size="7"], span[style*="xxx-large"]', bodyEl).forEach(el => {
      if(el.tagName === "FONT") el.removeAttribute("size");
      el.style.fontSize = px + "px";
    });
    saveSoon();
  });

  function colorize(cmd, value){
    restore();
    document.execCommand("styleWithCSS", false, true);
    document.execCommand(cmd, false, value);
    saveSoon();
  }

  $("#doc-color").addEventListener("input", e => colorize("foreColor", e.target.value));
  $("#doc-highlight").addEventListener("input", e => colorize("hiliteColor", e.target.value));

  $("#doc-link").addEventListener("mousedown", e => {
    e.preventDefault();
    restore();
    ui.ask({ title: "Insert a link", label: "Web address", value: "https://", ok: "Insert" }).then(url => {
      if(!url || url === "https://") return;
      restore();
      document.execCommand("createLink", false, url);
      saveNow();
    });
  });

  $("#doc-print").addEventListener("click", () => window.print());

  /* --------------------------------------------------------- page setup */

  function applyPage(){
    if(pageEl) pageEl.dataset.margins = pageCfg.margins === "narrow" || pageCfg.margins === "wide"
      ? pageCfg.margins : "normal";
  }

  $("#doc-page").addEventListener("click", () => {
    if(!fileId) return;
    const wrap = document.createElement("div");
    wrap.className = "modal-fields";

    const marginField = document.createElement("div");
    marginField.className = "field";
    const marginLabel = document.createElement("label");
    marginLabel.textContent = "Margins";
    const marginSel = document.createElement("select");
    [["normal", "Normal (0.9 in)"], ["narrow", "Narrow (0.5 in)"], ["wide", "Wide (1.2 in)"]].forEach(pair => {
      const o = document.createElement("option");
      o.value = pair[0];
      o.textContent = pair[1];
      marginSel.appendChild(o);
    });
    marginSel.value = pageCfg.margins;
    marginField.append(marginLabel, marginSel);

    const headField = document.createElement("div");
    headField.className = "field";
    const headLabel = document.createElement("label");
    headLabel.textContent = "Header (prints at the top of every page)";
    const headInput = document.createElement("input");
    headInput.value = pageCfg.header || "";
    headInput.placeholder = "Leave empty for no header";
    headField.append(headLabel, headInput);

    const footField = document.createElement("div");
    footField.className = "field";
    const footLabel = document.createElement("label");
    footLabel.textContent = "Footer";
    const footInput = document.createElement("input");
    footInput.value = pageCfg.footer || "";
    footInput.placeholder = "e.g. Confidential";
    footField.append(footLabel, footInput);

    const numField = document.createElement("div");
    numField.className = "field";
    const numLabel = document.createElement("label");
    numLabel.textContent = "Page numbers";
    const numInput = document.createElement("input");
    numInput.type = "checkbox";
    numInput.checked = pageCfg.numbers !== false;
    numField.append(numLabel, numInput);

    wrap.append(marginField, headField, footField, numField);

    ui.modal({
      title: "Page setup",
      body: wrap,
      actions: [
        { label: "Cancel" },
        { label: "Apply", primary: true, getValue: () => ({
            margins: marginSel.value,
            header: headInput.value.trim().slice(0, 120),
            footer: footInput.value.trim().slice(0, 120),
            numbers: numInput.checked
          }) }
      ]
    }).then(next => {
      if(!next) return;
      pageCfg = next;
      applyPage();
      saveNow();
      toast("Page setup saved");
    });
  });

  /* ------------------------------------------------------ insert blocks */

  function insertTable(rows, cols, header){
    const cell = "border:1px solid #c9ced8;padding:6px 9px;min-width:56px";
    let html = '<table style="border-collapse:collapse;width:100%"><tbody>';
    for(let r = 0; r < rows; r++){
      html += "<tr>";
      for(let c = 0; c < cols; c++){
        const head = header && r === 0;
        html += "<" + (head ? "th" : "td") + ' style="' + cell + (head ? ";background:#f3f6fa;text-align:left" : "") + '">&nbsp;</' + (head ? "th" : "td") + ">";
      }
      html += "</tr>";
    }
    return html + "</tbody></table><p><br></p>";
  }

  $("#doc-table").addEventListener("click", () => {
    if(!fileId) return;
    const wrap = document.createElement("div");
    wrap.className = "modal-fields";

    function numberField(label, value, min, max){
      const field = document.createElement("div");
      field.className = "field";
      const lab = document.createElement("label");
      lab.textContent = label;
      const input = document.createElement("input");
      input.type = "number";
      input.min = min; input.max = max; input.value = value;
      field.append(lab, input);
      return { field, input };
    }

    const rowsField = numberField("Rows", 3, 1, 30);
    const colsField = numberField("Columns", 3, 1, 10);

    const headField = document.createElement("div");
    headField.className = "field";
    const headLabel = document.createElement("label");
    headLabel.textContent = "Header row";
    const headInput = document.createElement("input");
    headInput.type = "checkbox";
    headInput.checked = true;
    headField.append(headLabel, headInput);

    wrap.append(rowsField.field, colsField.field, headField);

    ui.modal({
      title: "Insert a table",
      body: wrap,
      actions: [
        { label: "Cancel" },
        { label: "Insert", primary: true, getValue: () => ({
            rows: Math.max(1, Math.min(30, parseInt(rowsField.input.value, 10) || 3)),
            cols: Math.max(1, Math.min(10, parseInt(colsField.input.value, 10) || 3)),
            header: headInput.checked
          }) }
      ]
    }).then(cfg => {
      if(!cfg) return;
      insert(insertTable(cfg.rows, cfg.cols, cfg.header));
      toast("Table inserted");
    });
  });

  $("#doc-image").addEventListener("click", () => {
    if(!fileId) return;
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/gif,image/webp,image/svg+xml";
    input.addEventListener("change", () => {
      const file = input.files[0];
      if(!file) return;
      if(file.size > 3 * 1024 * 1024){
        toast("That image is over 3 MB — resize it first so the document still fits the store.");
        return;
      }
      App.readFile(file, "dataurl").then(url => {
        insert('<figure><img src="' + url + '" alt="' + escapeHtml(file.name) +
          '"><figcaption>' + escapeHtml(file.name) + '</figcaption></figure><p><br></p>');
        toast("Image inserted");
      });
    });
    input.click();
  });

  /* ---------------------------------------------------------- .docx */
  /* A real Word file: OOXML in a ZIP container, built with App.Zip and no
     dependency. Paragraphs, headings, bold/italic/underline, lists, tables and
     images survive the round trip; page furniture is a Word setting, not part
     of body content. */

  const WORD_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"' +
    ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"' +
    ' xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"' +
    ' xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"' +
    ' xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';

  function xmlEsc(value){
    return String(value == null ? "" : value).replace(/[&<>"]/g,
      c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;" }[c]));
  }

  function runProps(fmt){
    /* OOXML requires this order: b, i, strike, u. */
    const bits = [];
    if(fmt.bold) bits.push("<w:b/>");
    if(fmt.italic) bits.push("<w:i/>");
    if(fmt.strike) bits.push("<w:strike/>");
    if(fmt.underline) bits.push('<w:u w:val="single"/>');
    return bits.length ? "<w:rPr>" + bits.join("") + "</w:rPr>" : "";
  }

  function inlineRuns(node, fmt){
    fmt = fmt || {};
    if(node.nodeType === 3){
      return String(node.nodeValue).split("\n").map((part, i) =>
        (i ? "<w:r><w:br/></w:r>" : "") +
        '<w:r>' + runProps(fmt) + '<w:t xml:space="preserve">' + xmlEsc(part) + "</w:t></w:r>"
      ).join("");
    }
    if(node.nodeType !== 1) return "";
    const tag = node.tagName.toLowerCase();
    if(tag === "br") return "<w:r><w:br/></w:r>";
    if(tag === "img") return "";
    const next = Object.assign({}, fmt);
    if(tag === "b" || tag === "strong") next.bold = true;
    if(tag === "i" || tag === "em") next.italic = true;
    if(tag === "u") next.underline = true;
    if(tag === "s" || tag === "strike") next.strike = true;
    return Array.from(node.childNodes).map(child => inlineRuns(child, next)).join("");
  }

  function runText(text){
    return '<w:r><w:t xml:space="preserve">' + xmlEsc(text) + "</w:t></w:r>";
  }

  /* `runs` is always run XML, never plain text — text is wrapped by runText(). */
  function wordParagraph(runs, style){
    const pPr = style && style !== "Normal" ? '<w:pPr><w:pStyle w:val="' + style + '"/></w:pPr>' : "";
    return "<w:p>" + pPr + (runs || runText("")) + "</w:p>";
  }

  function wordImage(img, media){
    const src = img.getAttribute("src") || "";
    const match = /^data:image\/([a-z0-9+.-]+);base64,(.+)$/i.exec(src);
    if(!match) return "";
    const kind = match[1].toLowerCase() === "jpeg" ? "jpeg" : "png";
    const index = media.length + 1;
    const name = "image" + index + "." + (kind === "jpeg" ? "jpg" : "png");
    let bytes;
    try {
      const bin = atob(match[2]);
      bytes = new Uint8Array(bin.length);
      for(let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    } catch(e){ return ""; }
    media.push({ name: name, bytes: bytes, kind: kind });

    const pxW = img.naturalWidth || img.width || 600;
    const pxH = img.naturalHeight || img.height || 400;
    const maxEmu = 5486400; /* 6 inches */
    const scale = Math.min(1, maxEmu / (pxW * 9525));
    const cx = Math.round(pxW * 9525 * scale);
    const cy = Math.round(pxH * 9525 * scale);

    return '<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:drawing>' +
      '<wp:inline distT="0" distB="0" distL="0" distR="0">' +
      '<wp:extent cx="' + cx + '" cy="' + cy + '"/>' +
      '<wp:docPr id="' + index + '" name="Picture ' + index + '"/>' +
      '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
      '<pic:pic><pic:nvPicPr><pic:cNvPr id="' + index + '" name="' + name + '"/><pic:cNvPicPr/></pic:nvPicPr>' +
      '<pic:blipFill><a:blip r:embed="rIdImg' + index + '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
      '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm>' +
      '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>' +
      "</a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>";
  }

  function wordTable(table){
    const rows = Array.from(table.querySelectorAll("tr"));
    const cols = Math.max.apply(null, rows.map(r => r.children.length).concat([1]));
    const width = Math.floor(9000 / cols);
    const borders = '<w:tblBorders>' +
      ["top", "left", "bottom", "right", "insideH", "insideV"].map(side =>
        '<w:' + side + ' w:val="single" w:sz="6" w:space="0" w:color="BFC5CE"/>').join("") +
      "</w:tblBorders>";
    const body = rows.map(row => {
      const cells = Array.from(row.children).map(cell => {
        const head = cell.tagName.toLowerCase() === "th";
        const runs = head
          ? '<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">' + xmlEsc(cell.textContent) + "</w:t></w:r>"
          : (Array.from(cell.childNodes).map(child => inlineRuns(child, {})).join("") ||
             '<w:r><w:t xml:space="preserve">' + xmlEsc(cell.textContent) + "</w:t></w:r>");
        return '<w:tc><w:tcPr><w:tcW w:w="' + width + '" w:type="dxa"/></w:tcPr><w:p>' + runs + "</w:p></w:tc>";
      }).join("");
      return "<w:tr>" + cells + "</w:tr>";
    }).join("");
    return '<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/>' + borders + "</w:tblPr>" + body + "</w:tbl>";
  }

  function wordBlocks(node, media){
    let out = "";
    Array.from(node.childNodes).forEach(child => {
      if(child.nodeType === 3){
        if(child.nodeValue.trim()) out += wordParagraph(inlineRuns(child, {}));
        return;
      }
      if(child.nodeType !== 1) return;
      const tag = child.tagName.toLowerCase();
      if(tag === "figure"){
        const img = child.querySelector("img");
        const cap = child.querySelector("figcaption");
        if(img) out += wordImage(img, media);
        if(cap) out += wordParagraph(inlineRuns(cap, {}), "Caption");
        return;
      }
      if(tag === "img"){ out += wordImage(child, media); return; }
      if(tag === "table"){ out += wordTable(child); out += wordParagraph(""); return; }
      if(tag === "ul" || tag === "ol"){
        out += Array.from(child.querySelectorAll("li")).map(li =>
          wordParagraph(runText("• " + li.textContent), "ListParagraph")).join("");
        return;
      }
      if(tag === "hr"){ out += wordParagraph(runText("—————")); return; }
      if(tag === "br") return;
      const style = tag === "h1" ? "Heading1" : tag === "h2" ? "Heading2" :
        tag === "h3" ? "Heading3" : tag === "blockquote" ? "Quote" : "Normal";
      const runs = Array.from(child.childNodes).map(c => inlineRuns(c, {})).join("");
      out += wordParagraph(runs || runText(child.textContent), style);
    });
    return out;
  }

  function docxBlob(){
    const media = [];
    const body = wordBlocks(bodyEl, media);
    const title = wordParagraph(
      '<w:r><w:rPr><w:sz w:val="40"/></w:rPr><w:t xml:space="preserve">' + xmlEsc(docTitle()) + "</w:t></w:r>",
      "Title");

    const documentXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      "<w:document " + WORD_NS + "><w:body>" + title + body +
      '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>' +
      '<w:pgMar w:top="1134" w:right="1418" w:bottom="1134" w:left="1418" w:header="709" w:footer="709"/>' +
      "</w:sectPr></w:body></w:document>";

    const stylesXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault>' +
      '<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="300" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
      '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>' +
      '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:b/><w:sz w:val="40"/></w:rPr></w:style>' +
      '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style>' +
      '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="28"/></w:rPr></w:style>' +
      '<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="24"/></w:rPr></w:style>' +
      '<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="360"/></w:pPr></w:style>' +
      '<w:style w:type="paragraph" w:styleId="Caption"><w:name w:val="Caption"/><w:basedOn w:val="Normal"/><w:rPr><w:i/><w:sz w:val="18"/></w:rPr></w:style>' +
      '<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="720"/></w:pPr><w:rPr><w:i/></w:rPr></w:style>' +
      "</w:styles>";

    const rels = ['<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>']
      .concat(media.map((m, i) => '<Relationship Id="rIdImg' + (i + 1) +
        '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/' + m.name + '"/>'))
      .join("");

    const contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Default Extension="png" ContentType="image/png"/>' +
      '<Default Extension="jpg" ContentType="image/jpeg"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
      "</Types>";

    const files = [
      { name: "[Content_Types].xml", data: contentTypes },
      { name: "_rels/.rels", data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' },
      { name: "word/document.xml", data: documentXml },
      { name: "word/styles.xml", data: stylesXml },
      { name: "word/_rels/document.xml.rels", data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + rels + "</Relationships>" }
    ];
    media.forEach(m => files.push({ name: "word/media/" + m.name, data: m.bytes }));
    return App.Zip.build(files);
  }

  $("#doc-export-docx").addEventListener("click", () => {
    if(!fileId) return;
    saveNow();
    download(docTitle() + ".docx", docxBlob(),
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    toast("Word document exported");
  });

  /* ----------------------------------------------------------- PDF */

  $("#doc-export-pdf").addEventListener("click", () => {
    if(!fileId) return;
    saveNow();
    const margin = pageCfg.margins === "narrow" ? "0.5in" : pageCfg.margins === "wide" ? "1.2in" : "0.9in";
    const html = "<!doctype html><html><head><meta charset='utf-8'><title>" + escapeHtml(docTitle()) + "</title>" +
      "<style>@page{size:A4;margin:" + margin + "}body{font:11pt/1.6 Calibri,Arial,sans-serif;color:#111}" +
      "h1{font-size:20pt;margin:0 0 12pt}h2{font-size:15pt}h3{font-size:13pt}u{text-decoration:underline}" +
      "table{border-collapse:collapse;margin:10pt 0}td,th{border:1px solid #bfc5ce;padding:5pt 8pt;text-align:left}" +
      "img{max-width:100%}figure{text-align:center;margin:12pt 0}figcaption{font-size:9pt;color:#666}" +
      "blockquote{margin:0 0 0 36pt;font-style:italic}</style></head><body><h1>" +
      escapeHtml(docTitle()) + "</h1>" + bodyEl.innerHTML + "</body></html>";
    App.pdf.export({
      html: html,
      name: docTitle(),
      header: pageCfg.header,
      footer: pageCfg.footer,
      numbers: pageCfg.numbers !== false,
      margins: { top: 0.6, bottom: 0.6, left: 0.6, right: 0.6 }
    });
  });

  /* ------------------------------------------------ content from Sheets */

  $("#doc-from-table").addEventListener("click", () => {
    if(!fileId) return;
    App.Bridge.pickTable().then(res => {
      if(!res) return;
      insert(res.html);
      toast("Inserted " + res.label);
    });
  });

  $("#doc-from-chart").addEventListener("click", () => {
    if(!fileId) return;
    App.Bridge.pickChart().then(chart => {
      if(!chart) return;
      insert('<figure><img src="' + chart.dataUrl + '" alt="' + escapeHtml(chart.title) +
        '" style="max-width:100%"><figcaption>' + escapeHtml(chart.title) + '</figcaption></figure><p><br></p>');
      toast("Chart inserted");
    });
  });

  /* ------------------------------------------------------------ import */

  $("#docs-import").addEventListener("click", () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".txt,.md,.markdown,.html,.htm,text/plain,text/html";
    input.addEventListener("change", () => {
      const file = input.files[0];
      if(!file) return;
      App.readFile(file).then(text => {
        const name = file.name.replace(/\.[a-z]+$/i, "") || "Imported document";
        const isHtml = /\.html?$/i.test(file.name);
        const html = isHtml ? sanitize(text) : textToHtml(text);
        const meta = files.create("doc", name, { html });
        open(meta.id);
        toast("Imported " + file.name);
      });
    });
    input.click();
  });

  function textToHtml(text){
    return text.replace(/\r\n/g, "\n").split(/\n{2,}/).map(block => {
      const lines = block.split("\n").map(l => escapeHtml(l)).join("<br>");
      return "<p>" + (lines || "<br>") + "</p>";
    }).join("");
  }

  function sanitize(html){
    const doc = new DOMParser().parseFromString(html, "text/html");
    doc.querySelectorAll("script,style,iframe,object,embed,link,meta,form,input,button").forEach(el => el.remove());
    doc.querySelectorAll("*").forEach(el => {
      Array.from(el.attributes).forEach(a => {
        const n = a.name.toLowerCase();
        if(n.indexOf("on") === 0 || (n === "href" && /^\s*javascript:/i.test(a.value))) el.removeAttribute(a.name);
      });
    });
    const source = doc.querySelector("#doc-body") || doc.body;
    const title = doc.querySelector("h1");
    return (title && title.textContent.trim() ? "<h2>" + escapeHtml(title.textContent.trim()) + "</h2>" : "") +
      (source ? source.innerHTML : "");
  }

  /* ------------------------------------------------------------ exports */

  const standaloneCss =
    "body{margin:0;background:#f3f4f7;font:16px/1.7 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#1d2330}" +
    ".page{max-width:780px;margin:32px auto;background:#fff;padding:56px 64px;border-radius:10px;box-shadow:0 8px 24px rgba(16,24,40,.08)}" +
    "h1{font-size:30px;line-height:1.2;margin:0 0 10px}h2{font-size:22px}img{max-width:100%}" +
    "table{border-collapse:collapse}figure{text-align:center;margin:16px 0}figcaption{font-size:12px;color:#8b93a3}" +
    "a{color:#2b579a}@media print{body{background:#fff}.page{margin:0;box-shadow:none;padding:0}}";

  function docTitle(){ return nameEl.value.trim() || titleEl.textContent.trim() || "Document"; }

  $("#doc-export-doc").addEventListener("click", () => {
    saveNow();
    const html = "<html xmlns:o='urn:schemas-microsoft-com:office:office'" +
      " xmlns:w='urn:schemas-microsoft-com:office:word'" +
      " xmlns='http://www.w3.org/TR/REC-html40'><head><meta charset='utf-8'>" +
      "<title>" + escapeHtml(docTitle()) + "</title>" +
      "<style>@page{size:A4;margin:2.5cm}body{font-family:Calibri,Arial,sans-serif;font-size:11pt;line-height:1.5}" +
      "h1{font-size:20pt}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:6px 9px}</style></head><body>" +
      "<h1>" + escapeHtml(docTitle()) + "</h1>" + bodyEl.innerHTML + "</body></html>";
    download(docTitle() + ".doc", html, "application/msword");
  });

  $("#doc-export-html").addEventListener("click", () => {
    saveNow();
    const html = "<!doctype html><html><head><meta charset='utf-8'><title>" + escapeHtml(docTitle()) +
      "</title><style>" + standaloneCss + "</style></head><body><article class='page'><h1>" +
      escapeHtml(docTitle()) + "</h1>" + bodyEl.innerHTML + "</article></body></html>";
    download(docTitle() + ".html", html, "text/html;charset=utf-8");
  });

  $("#doc-export-txt").addEventListener("click", () => {
    saveNow();
    download(docTitle() + ".txt", docTitle() + "\n\n" + bodyEl.innerText, "text/plain;charset=utf-8");
  });

  /* ---------------------------------------------------- find & replace */

  const findBar = $("#doc-find");
  const findInput = $("#find-input");
  const replaceInput = $("#find-replace");
  const findCount = $("#find-count");
  let findHits = [];
  let findAt = -1;

  function bodyTextNodes(){
    const out = [];
    const walker = document.createTreeWalker(bodyEl, NodeFilter.SHOW_TEXT, null);
    let node;
    while((node = walker.nextNode())){
      if(node.nodeValue && node.nodeValue.trim()) out.push(node);
    }
    return out;
  }

  function findScan(){
    const q = findInput.value;
    findHits = [];
    findAt = -1;
    if(!q){ findCount.textContent = "0"; return; }
    const needle = q.toLowerCase();
    bodyTextNodes().forEach(node => {
      const hay = node.nodeValue.toLowerCase();
      let i = hay.indexOf(needle);
      while(i !== -1){
        findHits.push({ node, index: i });
        i = hay.indexOf(needle, i + needle.length);
      }
    });
    findCount.textContent = findHits.length ? "1 of " + findHits.length : "No matches";
  }

  function findShow(step){
    if(!findHits.length) return;
    findAt = (findAt + step + findHits.length) % findHits.length;
    const hit = findHits[findAt];
    const range = document.createRange();
    range.setStart(hit.node, hit.index);
    range.setEnd(hit.node, hit.index + findInput.value.length);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    const host = hit.node.parentElement;
    if(host && host.scrollIntoView) host.scrollIntoView({ block: "center", behavior: "smooth" });
    findCount.textContent = (findAt + 1) + " of " + findHits.length;
  }

  function findReplaceOne(){
    const q = findInput.value;
    if(!q || !findHits.length) return;
    const hit = findHits[findAt < 0 ? 0 : findAt];
    const value = hit.node.nodeValue;
    hit.node.nodeValue = value.slice(0, hit.index) + replaceInput.value + value.slice(hit.index + q.length);
    saveNow();
    findScan();
    if(findHits.length) findShow(0);
  }

  function findReplaceAll(){
    const q = findInput.value;
    if(!q) return;
    const pattern = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
    let total = 0;
    bodyTextNodes().forEach(node => {
      const next = node.nodeValue.replace(pattern, () => { total++; return replaceInput.value; });
      if(next !== node.nodeValue) node.nodeValue = next;
    });
    if(total){ saveNow(); updateWords(); }
    findScan();
    toast(total ? total + " replaced" : "Nothing to replace");
  }

  function toggleFind(show){
    if(!findBar) return;
    const on = show === undefined ? findBar.hidden : show;
    findBar.hidden = !on;
    if(on){ findInput.focus(); findInput.select(); findScan(); }
  }

  $("#doc-find-btn").addEventListener("click", () => toggleFind());
  $("#find-close").addEventListener("click", () => toggleFind(false));
  findInput.addEventListener("input", findScan);
  findInput.addEventListener("keydown", e => {
    if(e.key === "Enter"){ e.preventDefault(); if(findHits.length) findShow(e.shiftKey ? -1 : 1); }
    else if(e.key === "Escape"){ e.preventDefault(); toggleFind(false); }
  });
  $("#find-next").addEventListener("click", () => findShow(1));
  $("#find-prev").addEventListener("click", () => findShow(-1));
  $("#find-one").addEventListener("click", findReplaceOne);
  $("#find-all").addEventListener("click", findReplaceAll);

  /* ------------------------------------------------------------- wiring */

  $("#docs-new").addEventListener("click", newDoc);

  $("#docs-back").addEventListener("click", () => {
    saveNow();
    fileId = null;
    store.del("open.doc");
    setMode(false);
  });

  window.addEventListener("beforeunload", saveNow);

  /* -------------------------------------------------------------- start */

  App.apps.docs = {
    open,
    insert,
    createWith,
    active(){ return fileId; },
    refresh(){ if(!fileId) setMode(false); },
    show(){
      if(!fileId) setMode(false);
      else metaEl.textContent = "Edited " + relTime(files.meta(fileId) ? files.meta(fileId).updatedAt : Date.now()) +
        " · saved in this browser";
    }
  };

  const last = store.get("open.doc", null);
  if(last && files.get(last)) open(last);
  else setMode(false);
})();
