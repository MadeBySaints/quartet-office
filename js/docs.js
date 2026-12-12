(function(){
  "use strict";
  const { $, $$, store, files, toast, flash, escapeHtml, download, ui, relTime } = App;
  const Vba = App.formats && App.formats.vba;

  const homeEl = $("#docs-home");
  const editorEl = $("#docs-editor");
  const listEl = $("#docs-files");
  const nameEl = $("#doc-name");
  const titleEl = $("#doc-title");
  const bodyEl = $("#doc-body");
  const savedEl = $("#doc-saved");
  const wordsEl = $("#doc-words");
  const imagesEl = $("#doc-images");
  const metaEl = $("#doc-meta");

  let fileId = null;
  let vba = null;
  let lastRange = null;
  let lastHost = null;
  let pageCfg = { margins: "normal", header: "", footer: "", numbers: true };
  const pageEl = $(".page");

  /* Images are data URLs in the document payload, so the store, not the disk,
     is the limit. One long edge is capped, a photo is re-encoded as JPEG, and
     a document may hold a few megabytes of pictures — never the whole store. */
  const IMAGE_EDGE = 1600;
  const IMAGE_BYTES = 650 * 1024;
  const DOC_IMAGE_BUDGET = 3 * 1024 * 1024;

  const tableUndo = [];
  const tableRedo = [];
  let typedSinceTable = false;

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
    const ok = files.save(fileId, { html: bodyEl.innerHTML, page: pageCfg, vba: vba || null }, nameEl.value.trim() || "Untitled document");
    flash(savedEl, ok);
    updateImageMeter();
  }
  const saveSoon = App.debounce(saveNow, 500);
  savedEl._retry = saveNow;

  function open(id){
    if(fileId && fileId !== id) saveNow();
    const data = files.get(id);
    const meta = files.meta(id);
    if(!data || !meta){ toast("That document is gone."); setMode(false); return; }
    fileId = id;
    nameEl.value = data.name || "Untitled document";
    titleEl.textContent = data.name || "Untitled document";
    bodyEl.innerHTML = data.html || "";
    cleanLinks(bodyEl);
    vba = Vba && Vba.clean ? Vba.clean(data.vba) : null;
    syncMacroButton();
    metaEl.textContent = "Edited " + relTime(meta.updatedAt) + " · saved in this browser" +
      (vba ? " · VBA project preserved, never run" : "");
    pageCfg = Object.assign({ margins: "normal", header: "", footer: "", numbers: true }, data.page || {});
    applyPage();
    store.set("open.doc", id);
    lastRange = null;
    lastHost = bodyEl;
    tableUndo.length = 0;
    tableRedo.length = 0;
    tableCell = null;
    if(tableTools) tableTools.hidden = true;
    setMode(true);
    updateWords();
    updateImageMeter();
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

  function createWith(html, label, extra){
    const payload = Object.assign({ html: html || "" }, extra || {});
    const meta = files.create("doc", label || "Untitled document", payload);
    open(meta.id);
    return meta;
  }

  /* The export button names the container the bytes will really have. */
  function syncMacroButton(){
    const button = $("#doc-export-docx");
    if(!button) return;
    const on = !!(vba && vba.data);
    button.textContent = on ? "Download .docm" : "Download .docx";
    button.title = on
      ? "Download a macro-enabled Word document. The VBA project is copied, never run."
      : "Download a Word document (.docx)";
  }

  /* --------------------------------------------------- links and HTML */

  function safeHref(value){
    const href = String(value || "").trim();
    if(/^#[\w:.-]+$/.test(href)) return href;
    if(/^https?:\/\//i.test(href)) return href;
    if(/^mailto:[^\s<>]+$/i.test(href)) return href;
    if(/^quartet:\/\/app\//i.test(href)) return href;
    return "";
  }

  function cleanLinks(root){
    if(!root) return;
    $$("a[href]", root).forEach(link => {
      if(!safeHref(link.getAttribute("href"))) link.removeAttribute("href");
    });
  }

  function sanitizeFragment(html){
    const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
    doc.querySelectorAll("script,style,iframe,object,embed,link,meta,form,input,button,textarea,select").forEach(el => el.remove());
    doc.querySelectorAll("*").forEach(el => {
      Array.from(el.attributes).forEach(a => {
        const n = a.name.toLowerCase();
        if(n.indexOf("on") === 0){ el.removeAttribute(a.name); return; }
        if(n === "href" || n === "xlink:href"){
          if(!safeHref(a.value)) el.removeAttribute(a.name);
          return;
        }
        if(n === "src" && /^\s*(javascript|vbscript|data:text\/html)/i.test(a.value)) el.removeAttribute(a.name);
      });
    });
    return doc.body.innerHTML;
  }

  /* ----------------------------------------------------------- images */

  function fmtBytes(bytes){
    if(bytes >= 1048576) return (bytes / 1048576).toFixed(1) + " MB";
    if(bytes >= 1024) return Math.round(bytes / 1024) + " KB";
    return bytes + " bytes";
  }

  function imageBytesIn(html){
    let total = 0;
    const re = /<img\b[^>]*\bsrc\s*=\s*(["'])(data:image\/[^"']+)\1/gi;
    let m;
    while((m = re.exec(String(html || ""))) !== null) total += m[2].length * 2;
    return total;
  }

  function imageBytes(){
    let total = 0;
    $$("img[src]", bodyEl).forEach(img => {
      const src = img.getAttribute("src") || "";
      if(/^data:image\//i.test(src)) total += src.length * 2;
    });
    return total;
  }

  function updateImageMeter(){
    if(!imagesEl) return;
    const bytes = imageBytes();
    imagesEl.hidden = !bytes;
    imagesEl.textContent = "Images " + fmtBytes(bytes);
    imagesEl.title = "Pictures embedded in this document. The File → Storage meter counts them with the document.";
  }

  function loadImage(url){
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("unreadable image"));
      img.src = url;
    });
  }

  /* Re-encode once at a sensible print size. A 12 MP phone photo becomes a
     1600 px JPEG, typically a few hundred KB, and transparency keeps PNG. */
  function fitImage(url){
    return loadImage(url).then(img => {
      const naturalW = img.naturalWidth || img.width || 1;
      const naturalH = img.naturalHeight || img.height || 1;
      let scale = Math.min(1, IMAGE_EDGE / Math.max(naturalW, naturalH));
      let quality = 0.82;
      let out = "";
      let width = naturalW, height = naturalH;
      for(let attempt = 0; attempt < 8; attempt++){
        width = Math.max(1, Math.round(naturalW * scale));
        height = Math.max(1, Math.round(naturalH * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        let alpha = false;
        try {
          const pixels = ctx.getImageData(0, 0, width, height).data;
          for(let i = 3; i < pixels.length; i += 4 * 37){
            if(pixels[i] < 248){ alpha = true; break; }
          }
        } catch(e){}
        if(!alpha){
          ctx.globalCompositeOperation = "destination-over";
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, width, height);
          ctx.globalCompositeOperation = "source-over";
        }
        out = alpha ? canvas.toDataURL("image/png") : canvas.toDataURL("image/jpeg", quality);
        if(out.length * 2 <= IMAGE_BYTES || width <= 480) break;
        if(!alpha && quality > 0.52) quality -= 0.12;
        else scale *= 0.82;
      }
      return { url: out, width: width, height: height, stored: out.length * 2 };
    });
  }

  function insertImageDataUrl(url, name){
    return fitImage(url).then(fitted => {
      if(imageBytes() + fitted.stored > DOC_IMAGE_BUDGET){
        toast("Image budget reached — this document already holds " + fmtBytes(imageBytes()) + " of pictures. Export it or remove one first.");
        return null;
      }
      const alt = escapeHtml(name || "Picture");
      insert('<figure><img src="' + fitted.url + '" alt="' + alt + '" width="' + fitted.width +
        '" height="' + fitted.height + '" style="max-width:100%;height:auto"><figcaption>' +
        alt + " · " + fmtBytes(fitted.stored) + '</figcaption></figure><p><br></p>');
      updateImageMeter();
      toast("Image inserted · " + fmtBytes(fitted.stored));
      return fitted;
    });
  }

  function htmlWithFittedImages(html){
    const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
    const imgs = $$("img[src]", doc.body).filter(img => /^data:image\//i.test(img.getAttribute("src") || ""));
    return imgs.reduce((chain, img) => chain.then(() => {
      const src = img.getAttribute("src");
      return fitImage(src).then(fitted => {
        img.setAttribute("src", fitted.url);
        img.setAttribute("width", String(fitted.width));
        img.setAttribute("height", String(fitted.height));
        img.setAttribute("style", "max-width:100%;height:auto");
      }).catch(() => {});
    }), Promise.resolve()).then(() => doc.body.innerHTML);
  }

  function insertHtmlAt(html, range){
    if(!html) return;
    bodyEl.focus();
    const sel = window.getSelection();
    if(range && sel){
      sel.removeAllRanges();
      sel.addRange(range);
    } else if(lastRange && bodyEl.contains(lastRange.startContainer)){
      sel.removeAllRanges();
      sel.addRange(lastRange);
    }
    document.execCommand("insertHTML", false, html);
    saveNow();
    updateWords();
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
    updateTableTools();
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
    typedSinceTable = true;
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
    ui.ask({ title: "Insert a link", label: "Web address or #anchor", value: "https://", ok: "Insert" }).then(value => {
      if(!value || value === "https://") return;
      const url = safeHref(value);
      if(!url){ toast("Use a web address, mailto: link or #anchor."); return; }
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
      if(file.size > 40 * 1024 * 1024){
        toast("That image is over 40 MB — export a smaller copy first.");
        return;
      }
      App.readFile(file, "dataurl").then(url => insertImageDataUrl(url, file.name))
        .catch(() => toast("That image could not be read."));
    });
    input.click();
  });

  /* A link is an instruction to leave, never a way to navigate the app window.
     Anchors scroll in the document; web addresses go to the system browser. */
  bodyEl.addEventListener("click", e => {
    const link = e.target.closest ? e.target.closest("a") : null;
    if(!link || !bodyEl.contains(link)) return;
    e.preventDefault();
    e.stopPropagation();
    const raw = link.getAttribute("href") || "";
    const href = safeHref(raw);
    if(!href) { toast("That link is not safe to open."); return; }
    if(href.charAt(0) === "#"){
      const id = decodeURIComponent(href.slice(1));
      const target = bodyEl.querySelector("#" + (window.CSS && CSS.escape ? CSS.escape(id) : id)) ||
        Array.from(bodyEl.querySelectorAll("[name]")).filter(el => el.getAttribute("name") === id)[0];
      if(target && target.scrollIntoView) target.scrollIntoView({ block: "center", behavior: "smooth" });
      return;
    }
    if(/^quartet:\/\/app\//i.test(href)){ toast("That link stays inside Quartet."); return; }
    if(/^(https?|mailto):/i.test(href) && window.desktop && window.desktop.openExternal){
      window.desktop.openExternal(href).catch(() => toast("The link could not be opened."));
      return;
    }
    toast("That link cannot be opened from here.");
  });

  /* Pasted HTML is sanitised before it reaches the document, and a pasted image
     takes the same resize path as one inserted from disk. */
  bodyEl.addEventListener("paste", e => {
    const data = e.clipboardData;
    if(!data) return;
    const files = Array.from(data.items || [])
      .filter(item => item.kind === "file" && /^image\//i.test(item.type))
      .map(item => item.getAsFile()).filter(Boolean);
    const html = data.getData("text/html") || "";
    if(files.length){
      e.preventDefault();
      const range = window.getSelection() && window.getSelection().rangeCount
        ? window.getSelection().getRangeAt(0).cloneRange() : null;
      Promise.all(files.map(file => App.readFile(file, "dataurl"))).then(urls => {
        const fits = [];
        return urls.reduce((chain, url, i) => chain.then(() =>
          fitImage(url).then(fit => { fits.push({ fit, name: files[i].name || "pasted image" }); })
        ), Promise.resolve()).then(() => {
          const extra = fits.reduce((n, item) => n + item.fit.stored, 0);
          if(imageBytes() + extra > DOC_IMAGE_BUDGET){
            toast("Those images would exceed this document's picture budget.");
            return;
          }
          const markup = fits.map(item => '<figure><img src="' + item.fit.url + '" alt="' +
            escapeHtml(item.name) + '" width="' + item.fit.width + '" height="' + item.fit.height +
            '" style="max-width:100%;height:auto"><figcaption>' + escapeHtml(item.name) + " · " +
            fmtBytes(item.fit.stored) + "</figcaption></figure><p><br></p>").join("");
          insertHtmlAt(markup, range);
          updateImageMeter();
        });
      }).catch(() => toast("That image could not be read."));
      return;
    }
    if(html && /<img\b[^>]*\bsrc\s*=\s*["']data:image\//i.test(html)){
      e.preventDefault();
      const range = window.getSelection() && window.getSelection().rangeCount
        ? window.getSelection().getRangeAt(0).cloneRange() : null;
      htmlWithFittedImages(sanitizeFragment(html)).then(next => {
        if(imageBytes() + imageBytesIn(next) > DOC_IMAGE_BUDGET){
          toast("Those images would exceed this document's picture budget.");
          return;
        }
        insertHtmlAt(next, range);
        updateImageMeter();
      });
      return;
    }
    if(html){
      e.preventDefault();
      insertHtmlAt(sanitizeFragment(html), null);
    }
  });

  bodyEl.addEventListener("dragover", e => {
    if(e.dataTransfer && Array.from(e.dataTransfer.types || []).indexOf("Files") !== -1) e.preventDefault();
  });

  bodyEl.addEventListener("drop", e => {
    const files = Array.from((e.dataTransfer && e.dataTransfer.files) || [])
      .filter(file => /^image\//i.test(file.type));
    if(!files.length) return;
    e.preventDefault();
    let range = null;
    try {
      if(document.caretRangeFromPoint) range = document.caretRangeFromPoint(e.clientX, e.clientY);
    } catch(err){}
    if(!range && lastRange) range = lastRange.cloneRange();
    Promise.all(files.map(file => App.readFile(file, "dataurl"))).then(urls => {
      const fits = [];
      return urls.reduce((chain, url, i) => chain.then(() =>
        fitImage(url).then(fit => { fits.push({ fit, name: files[i].name || "dropped image" }); })
      ), Promise.resolve()).then(() => {
        const extra = fits.reduce((n, item) => n + item.fit.stored, 0);
        if(imageBytes() + extra > DOC_IMAGE_BUDGET){
          toast("Those images would exceed this document's picture budget.");
          return;
        }
        const markup = fits.map(item => '<figure><img src="' + item.fit.url + '" alt="' +
          escapeHtml(item.name) + '" width="' + item.fit.width + '" height="' + item.fit.height +
          '" style="max-width:100%;height:auto"><figcaption>' + escapeHtml(item.name) + " · " +
          fmtBytes(item.fit.stored) + "</figcaption></figure><p><br></p>").join("");
        insertHtmlAt(markup, range);
        updateImageMeter();
      });
    }).catch(() => toast("That image could not be read."));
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
  const PAGE_W = 11906;
  const PAGE_H = 16838;
  const PAGE_MARGIN = { normal: 1296, narrow: 720, wide: 1728 };

  function xmlEsc(value){
    return String(value == null ? "" : value).replace(/[&<>"]/g,
      c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;" }[c]));
  }

  function pageMargin(){ return PAGE_MARGIN[pageCfg.margins] || PAGE_MARGIN.normal; }
  function contentWidth(){ return PAGE_W - pageMargin() * 2; }

  function cssHex(value, fallback){
    const text = String(value || "").trim();
    let m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text);
    if(m){
      const hex = m[1].length === 3 ? m[1].split("").map(c => c + c).join("") : m[1];
      return hex.toUpperCase();
    }
    m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(text);
    if(m) return [m[1], m[2], m[3]].map(n => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, "0")).join("").toUpperCase();
    return fallback || "BFC5CE";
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
  function wordParagraph(runs, style, extra){
    const bits = [];
    if(style && style !== "Normal") bits.push('<w:pStyle w:val="' + style + '"/>');
    if(extra) bits.push(extra);
    const pPr = bits.length ? "<w:pPr>" + bits.join("") + "</w:pPr>" : "";
    return "<w:p>" + pPr + (runs || runText("")) + "</w:p>";
  }

  function dataUrlBytes(src){
    const match = /^data:image\/([a-z0-9+.-]+);base64,(.+)$/i.exec(String(src || ""));
    if(!match) return null;
    try {
      const bin = atob(match[2].replace(/\s/g, ""));
      const bytes = new Uint8Array(bin.length);
      for(let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return { type: match[1].toLowerCase(), bytes: bytes };
    } catch(e){ return null; }
  }

  function imageToPng(img){
    return new Promise(resolve => {
      if(!img || !img.naturalWidth){ resolve(null); return; }
      try {
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        canvas.getContext("2d").drawImage(img, 0, 0);
        resolve(dataUrlBytes(canvas.toDataURL("image/png")));
      } catch(e){ resolve(null); }
    });
  }

  function wordImage(img, media){
    const src = img.getAttribute("src") || "";
    const direct = dataUrlBytes(src);
    const supported = direct && ["png", "jpeg", "jpg", "gif"].indexOf(direct.type) !== -1;
    const ready = supported ? Promise.resolve(direct) : imageToPng(img);
    return ready.then(part => {
      if(!part) return "";
      const kind = part.type === "jpeg" || part.type === "jpg" ? "jpeg" : part.type === "gif" ? "gif" : "png";
      const ext = kind === "jpeg" ? "jpg" : kind;
      const index = media.length + 1;
      const name = "image" + index + "." + ext;
      media.push({ name: name, bytes: part.bytes, kind: kind });

      const pxW = img.naturalWidth || img.width || 600;
      const pxH = img.naturalHeight || img.height || 400;
      const maxEmu = contentWidth() * 635;
      const scale = Math.min(1, maxEmu / (pxW * 9525));
      const cx = Math.max(1, Math.round(pxW * 9525 * scale));
      const cy = Math.max(1, Math.round(pxH * 9525 * scale));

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
    }).catch(() => "");
  }

  function wordTable(table, media, state){
    const rows = Array.from(table.rows || table.querySelectorAll("tr"));
    if(!rows.length) return Promise.resolve("");
    let cols = 1;
    rows.forEach(row => {
      let n = 0;
      Array.from(row.cells).forEach(cell => { n += Math.max(1, cell.colSpan || 1); });
      if(n > cols) cols = n;
    });
    const total = contentWidth();
    const width = Math.floor(total / cols);
    const border = cssHex((table.getAttribute("data-border") || "#bfc5ce"), "BFC5CE");
    const borders = "<w:tblBorders>" +
      ["top", "left", "bottom", "right", "insideH", "insideV"].map(side =>
        "<w:" + side + ' w:val="single" w:sz="6" w:space="0" w:color="' + border + '"/>').join("") +
      "</w:tblBorders>";
    const grid = "<w:tblGrid>" + Array.from({ length: cols }).map(() =>
      '<w:gridCol w:w="' + width + '"/>').join("") + "</w:tblGrid>";

    return rows.reduce((chain, row, rowIndex) => chain.then(async body => {
      const head = rowIndex === 0 && !!row.querySelector("th");
      const cells = Array.from(row.cells);
      let cellXml = "";
      for(const cell of cells){
        const span = Math.max(1, cell.colSpan || 1);
        const cellWidth = width * span;
        const fill = cssHex(cell.style && cell.style.backgroundColor, head ? "F3F6FA" : "");
        const props = '<w:tcW w:w="' + cellWidth + '" w:type="dxa"/>' +
          (span > 1 ? '<w:gridSpan w:val="' + span + '"/>' : "") +
          (fill ? '<w:shd w:val="clear" w:color="auto" w:fill="' + fill + '"/>' : "");
        const content = await wordBlocks(cell, media, state);
        cellXml += "<w:tc><w:tcPr>" + props + "</w:tcPr>" + (content || wordParagraph("")) + "</w:tc>";
      }
      const trPr = head ? "<w:trPr><w:tblHeader/></w:trPr>" : "";
      return body + "<w:tr>" + trPr + cellXml + "</w:tr>";
    }), Promise.resolve("")).then(body =>
      '<w:tbl><w:tblPr><w:tblW w:w="' + total + '" w:type="dxa"/><w:tblLayout w:type="fixed"/>' +
      borders + "</w:tblPr>" + grid + body + "</w:tbl>");
  }

  function numberingXml(){
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      '<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0">' +
      '<w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/>' +
      '<w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/></w:rPr>' +
      '</w:lvl></w:abstractNum>' +
      '<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0">' +
      '<w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/>' +
      '<w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>' +
      '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>' +
      '<w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>' +
      "</w:numbering>";
  }

  function wordBlocks(node, media, state){
    return Array.from(node.childNodes).reduce((chain, child) => chain.then(async out => {
      if(child.nodeType === 3){
        return out + (child.nodeValue.trim() ? wordParagraph(inlineRuns(child, {})) : "");
      }
      if(child.nodeType !== 1) return out;
      const tag = child.tagName.toLowerCase();
      if(tag === "figure"){
        const img = child.querySelector("img");
        const cap = child.querySelector("figcaption");
        if(img) out += await wordImage(img, media);
        if(cap) out += wordParagraph(inlineRuns(cap, {}), "Caption");
        return out;
      }
      if(tag === "img"){ out += await wordImage(child, media); return out; }
      if(tag === "table"){ out += await wordTable(child, media, state); out += wordParagraph(""); return out; }
      if(tag === "ul" || tag === "ol"){
        const numId = tag === "ol" ? 2 : 1;
        const items = Array.from(child.children).filter(li => li.tagName.toLowerCase() === "li");
        for(const li of items){
          const runs = Array.from(li.childNodes).map(c => inlineRuns(c, {})).join("") || runText(li.textContent);
          out += wordParagraph(runs, "ListParagraph",
            '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="' + numId + '"/></w:numPr>');
        }
        state.numbering = true;
        return out;
      }
      if(tag === "hr"){ out += wordParagraph(runText("—————")); return out; }
      if(tag === "br") return out;
      const style = tag === "h1" ? "Heading1" : tag === "h2" ? "Heading2" :
        tag === "h3" ? "Heading3" : tag === "blockquote" ? "Quote" : "Normal";
      let runs = "";
      let images = "";
      for(const grand of Array.from(child.childNodes)){
        if(grand.nodeType === 1 && grand.tagName.toLowerCase() === "img") images += await wordImage(grand, media);
        else runs += inlineRuns(grand, {});
      }
      out += wordParagraph(runs || (images ? "" : runText(child.textContent)), style) + images;
      return out;
    }), Promise.resolve(""));
  }

  function headerFooterXml(text, withNumbers, footer){
    const runs = text ? '<w:r><w:t xml:space="preserve">' + xmlEsc(text) + "</w:t></w:r>" : "";
    const page = withNumbers
      ? '<w:fldSimple w:instr=" PAGE "><w:r><w:t>1</w:t></w:r></w:fldSimple>' : "";
    const pPr = footer ? '<w:pPr><w:jc w:val="center"/></w:pPr>' : "";
    const body = runs + page;
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      "<w:" + (footer ? "ftr" : "hdr") + " " + WORD_NS + "><w:p>" + pPr +
      (body || runText("")) + "</w:p></w:" + (footer ? "ftr" : "hdr") + ">";
  }

  function docxParts(){
    const media = [];
    const state = { numbering: false };
    return wordBlocks(bodyEl, media, state).then(body => {
      const title = wordParagraph(
        '<w:r><w:rPr><w:sz w:val="40"/></w:rPr><w:t xml:space="preserve">' + xmlEsc(docTitle()) + "</w:t></w:r>",
        "Title");
      const margin = pageMargin();
      const rels = [
        '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
      ];
      let headerRef = "";
      let footerRef = "";
      const extra = [];
      if(pageCfg.header){
        headerRef = '<w:headerReference w:type="default" r:id="rIdHeader"/>';
        rels.push('<Relationship Id="rIdHeader" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>');
        extra.push({ name: "word/header1.xml", data: headerFooterXml(pageCfg.header, false, false) });
      }
      if(pageCfg.footer || pageCfg.numbers !== false){
        footerRef = '<w:footerReference w:type="default" r:id="rIdFooter"/>';
        rels.push('<Relationship Id="rIdFooter" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>');
        extra.push({ name: "word/footer1.xml", data: headerFooterXml(pageCfg.footer, pageCfg.numbers !== false, true) });
      }
      if(state.numbering){
        rels.push('<Relationship Id="rIdNumbering" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>');
        extra.push({ name: "word/numbering.xml", data: numberingXml() });
      }
      media.forEach((m, i) => rels.push('<Relationship Id="rIdImg' + (i + 1) +
        '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/' + m.name + '"/>'));

      const sect = "<w:sectPr>" + headerRef + footerRef +
        '<w:pgSz w:w="' + PAGE_W + '" w:h="' + PAGE_H + '"/>' +
        '<w:pgMar w:top="' + margin + '" w:right="' + margin + '" w:bottom="' + margin +
        '" w:left="' + margin + '" w:header="709" w:footer="709" w:gutter="0"/>' +
        '<w:cols w:space="708"/></w:sectPr>';
      const documentXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        "<w:document " + WORD_NS + "><w:body>" + title + body + sect + "</w:body></w:document>";

      const stylesXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
        '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault>' +
        '<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="300" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
        '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>' +
        '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:b/><w:sz w:val="40"/></w:rPr></w:style>' +
        '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style>' +
        '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="28"/></w:rPr></w:style>' +
        '<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="24"/></w:rPr></w:style>' +
        '<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="720"/></w:pPr></w:style>' +
        '<w:style w:type="paragraph" w:styleId="Caption"><w:name w:val="Caption"/><w:basedOn w:val="Normal"/><w:rPr><w:i/><w:sz w:val="18"/></w:rPr></w:style>' +
        '<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="720"/></w:pPr><w:rPr><w:i/></w:rPr></w:style>' +
        "</w:styles>";

      const contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Default Extension="png" ContentType="image/png"/>' +
        '<Default Extension="jpg" ContentType="image/jpeg"/>' +
        '<Default Extension="gif" ContentType="image/gif"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
        (state.numbering ? '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>' : "") +
        (pageCfg.header ? '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>' : "") +
        (pageCfg.footer || pageCfg.numbers !== false ? '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>' : "") +
        "</Types>";

      const files = [
        { name: "[Content_Types].xml", data: contentTypes },
        { name: "_rels/.rels", data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' },
        { name: "word/document.xml", data: documentXml },
        { name: "word/styles.xml", data: stylesXml },
        { name: "word/_rels/document.xml.rels", data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + rels.join("") + "</Relationships>" }
      ].concat(extra);
      media.forEach(m => files.push({ name: "word/media/" + m.name, data: m.bytes }));
      return Vba && Vba.attach ? Vba.attach(files, "word", vba).files : files;
    });
  }

  function docxBlob(){ return docxParts().then(files => App.Zip.build(files)); }

  $("#doc-export-docx").addEventListener("click", () => {
    if(!fileId) return;
    saveNow();
    const macros = !!(vba && vba.data);
    docxBlob().then(bytes => {
      download(docTitle() + (macros ? ".docm" : ".docx"), bytes,
        macros ? "application/vnd.ms-word.document.macroEnabled.12" :
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
      toast(macros
        ? "Word document exported — VBA project attached, never run"
        : "Word document exported");
    }).catch(() => toast("The Word document could not be built."));
  });

  /* The other real document formats. An imported file is a normal document by
     now, so every one of these works after any import. */
  function writerModel(){
    return { title: docTitle(), html: bodyEl.innerHTML, page: pageCfg };
  }

  function exportDocFormat(ext, type, label){
    if(!fileId) return;
    saveNow();
    const writers = App.formats && App.formats.writers;
    if(!writers) return toast("The document writer is not ready in this build.");
    try {
      const output = writers[ext](writerModel());
      download(docTitle() + "." + ext, output, type);
      toast(label + " exported" + (ext === "doc" ? " — text only; runs, tables and pictures stay in .docx/.odt" : ""));
    } catch(error){
      toast("That document could not be written as " + label + ".");
    }
  }

  $("#doc-export-odt").addEventListener("click", () =>
    exportDocFormat("odt", "application/vnd.oasis.opendocument.text", "OpenDocument text"));
  $("#doc-export-fodt").addEventListener("click", () =>
    exportDocFormat("fodt", "application/vnd.oasis.opendocument.text-flat-xml", "Flat OpenDocument text"));
  $("#doc-export-rtf").addEventListener("click", () =>
    exportDocFormat("rtf", "application/rtf", "Rich Text"));
  $("#doc-export-epub").addEventListener("click", () =>
    exportDocFormat("epub", "application/epub+zip", "EPUB book"));
  $("#doc-export-doc").addEventListener("click", () =>
    exportDocFormat("doc", "application/msword", "Word 97 document"));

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
        const isMarkdown = /\.(md|markdown)$/i.test(file.name);
        const html = isHtml ? sanitize(text)
          : isMarkdown ? App.formats.markdown.toHtml(text)
          : textToHtml(text);
        const meta = files.create("doc", name, { html });
        open(meta.id);
        toast("Imported " + file.name);
      });
    });
    input.click();
  });

  function importDocx(parts, media, name, skipped, project){
    const parsed = App.docx.read(parts || {}, media || {});
    const label = String(name || "Imported document").replace(/\.[a-z0-9]{1,10}$/i, "") || "Imported document";
    const macros = Vba && Vba.clean ? Vba.clean(project) : null;
    return htmlWithFittedImages(parsed.html).then(html => {
      if(imageBytesIn(html) > DOC_IMAGE_BUDGET){
        toast("The imported document has more pictures than the store should hold. Remove one before saving more.");
      }
      const meta = files.create("doc", label, { html: html, vba: macros || null });
      open(meta.id);
      const dropped = parsed.skipped + (Number(skipped) || 0);
      const why = !macros && Vba && Vba.problem ? Vba.problem(project) : "";
      const macroNote = macros ? " · VBA project preserved (never run)" : (why ? " · " + why : "");
      toast("Imported " + label + (dropped ? " · " + dropped + " unsupported item" + (dropped === 1 ? "" : "s") + " skipped" : "") + macroNote);
      return meta;
    });
  }

  $("#docs-import-docx").addEventListener("click", () => {
    if(!window.desktop || !window.desktop.docx){
      toast("Word import needs the desktop app.");
      return;
    }
    window.desktop.docx.pick().then(res => {
      if(!res || res.canceled) return;
      if(!res.ok){ toast(res.error || "That Word document could not be read."); return; }
      importDocx(res.parts, res.media, res.name, res.skipped, res.vba)
        .catch(() => toast("That Word document could not be imported."));
    }).catch(() => toast("That Word document could not be read."));
  });

  function textToHtml(text){
    return text.replace(/\r\n/g, "\n").split(/\n{2,}/).map(block => {
      const lines = block.split("\n").map(l => escapeHtml(l)).join("<br>");
      return "<p>" + (lines || "<br>") + "</p>";
    }).join("");
  }

  function sanitize(html){
    const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
    const source = doc.querySelector("#doc-body") || doc.body;
    const title = doc.querySelector("h1");
    return (title && title.textContent.trim() ? "<h2>" + escapeHtml(title.textContent.trim()) + "</h2>" : "") +
      (source ? sanitizeFragment(source.innerHTML) : "");
  }

  /* ------------------------------------------------------------ exports */

  const standaloneCss =
    "body{margin:0;background:#f3f4f7;font:16px/1.7 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#1d2330}" +
    ".page{max-width:780px;margin:32px auto;background:#fff;padding:56px 64px;border-radius:10px;box-shadow:0 8px 24px rgba(16,24,40,.08)}" +
    "h1{font-size:30px;line-height:1.2;margin:0 0 10px}h2{font-size:22px}img{max-width:100%}" +
    "table{border-collapse:collapse}figure{text-align:center;margin:16px 0}figcaption{font-size:12px;color:#8b93a3}" +
    "a{color:#2b579a}@media print{body{background:#fff}.page{margin:0;box-shadow:none;padding:0}}";

  function docTitle(){ return nameEl.value.trim() || titleEl.textContent.trim() || "Document"; }

  $("#doc-export-md").addEventListener("click", () => {
    saveNow();
    const body = App.formats.markdown.fromHtml(bodyEl.innerHTML).trim();
    const text = "# " + docTitle() + (body ? "\n\n" + body : "") + "\n";
    download(docTitle() + ".md", text, "text/markdown;charset=utf-8");
    toast("Markdown exported");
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
  const findCase = $("#find-case");
  const findWord = $("#find-word");
  const findScope = $("#find-scope");
  const findResults = $("#find-results");
  let findHits = [];
  let findAllHits = [];
  let findAt = -1;

  function findOptions(){
    return { matchCase: !!(findCase && findCase.checked), wholeWord: !!(findWord && findWord.checked) };
  }

  function isWordChar(ch){ return !!ch && /[A-Za-z0-9_]/.test(ch); }

  function bodyTextNodes(root){
    const out = [];
    const walker = document.createTreeWalker(root || bodyEl, NodeFilter.SHOW_TEXT, null);
    let node;
    while((node = walker.nextNode())){
      if(node.nodeValue && node.nodeValue.trim()) out.push(node);
    }
    return out;
  }

  function scanRoot(root, query, opts){
    const q = String(query || "");
    const hits = [];
    if(!q) return hits;
    bodyTextNodes(root).forEach(node => {
      const value = node.nodeValue || "";
      const hay = opts.matchCase ? value : value.toLowerCase();
      const needle = opts.matchCase ? q : q.toLowerCase();
      let at = hay.indexOf(needle);
      while(at !== -1){
        const before = value.charAt(at - 1);
        const after = value.charAt(at + q.length);
        if(!opts.wholeWord || (!isWordChar(before) && !isWordChar(after))){
          hits.push({ node: node, index: at, length: q.length });
        }
        at = hay.indexOf(needle, at + Math.max(1, needle.length));
      }
    });
    return hits;
  }

  function findAtInText(text, query, opts, from){
    const q = String(query || "");
    if(!q) return -1;
    const hay = opts.matchCase ? text : text.toLowerCase();
    const needle = opts.matchCase ? q : q.toLowerCase();
    let at = hay.indexOf(needle, from || 0);
    while(at !== -1){
      const before = text.charAt(at - 1);
      const after = text.charAt(at + q.length);
      if(!opts.wholeWord || (!isWordChar(before) && !isWordChar(after))) return at;
      at = hay.indexOf(needle, at + Math.max(1, needle.length));
    }
    return -1;
  }

  function snippetFor(text, query, opts, occurrence){
    let at = -1;
    let from = 0;
    for(let i = 0; i <= occurrence; i++){
      at = findAtInText(text, query, opts, from);
      if(at === -1) break;
      from = at + String(query).length;
    }
    if(at === -1) return "";
    const start = Math.max(0, at - 42);
    return (start ? "…" : "") + text.slice(start, at + String(query).length + 76).replace(/\s+/g, " ").trim() + "…";
  }

  function allDocumentHits(query, opts){
    const out = [];
    files.all().filter(meta => meta.kind === "doc").forEach(meta => {
      if(out.length >= 60) return;
      const data = files.get(meta.id);
      if(!data) return;
      const box = document.createElement("div");
      box.innerHTML = data.html || "";
      const hits = scanRoot(box, query, opts);
      if(!hits.length) return;
      const text = box.textContent || "";
      hits.forEach((hit, occurrence) => {
        if(out.length >= 60) return;
        out.push({ meta: meta, occurrence: occurrence, snippet: snippetFor(text, query, opts, occurrence) });
      });
    });
    return out;
  }

  function renderFindResults(query){
    if(!findResults) return;
    findResults.innerHTML = "";
    if(!findAllHits.length){
      const p = document.createElement("p");
      p.className = "bs-empty";
      p.textContent = "No document contains “" + query + "”.";
      findResults.appendChild(p);
      return;
    }
    findAllHits.forEach(hit => {
      const button = document.createElement("button");
      button.className = "find-result";
      button.type = "button";
      const name = document.createElement("strong");
      name.textContent = hit.meta.name;
      const kind = document.createElement("span");
      kind.className = "find-kind";
      kind.textContent = "Document";
      const snippet = document.createElement("small");
      snippet.textContent = hit.snippet;
      button.append(name, kind, snippet);
      button.addEventListener("click", () => {
        open(hit.meta.id);
        if(findScope) findScope.value = "doc";
        findScan();
        findFocus(hit.occurrence);
      });
      findResults.appendChild(button);
    });
  }

  function findScan(){
    const query = findInput.value;
    findHits = [];
    findAllHits = [];
    findAt = -1;
    const opts = findOptions();
    if(!query){
      findCount.textContent = "0";
      if(findResults){ findResults.hidden = true; findResults.innerHTML = ""; }
      return;
    }
    if(findScope && findScope.value === "all"){
      findAllHits = allDocumentHits(query, opts);
      if(findResults) findResults.hidden = false;
      renderFindResults(query);
      findCount.textContent = findAllHits.length ? findAllHits.length + " matches" : "No matches";
      $("#find-one").disabled = true;
      $("#find-all").disabled = true;
      return;
    }
    if(findResults){ findResults.hidden = true; findResults.innerHTML = ""; }
    $("#find-one").disabled = false;
    $("#find-all").disabled = false;
    findHits = scanRoot(bodyEl, query, opts);
    findCount.textContent = findHits.length ? "1 of " + findHits.length : "No matches";
  }

  function findFocus(index){
    if(!findHits.length) return;
    findAt = Math.max(0, Math.min(index, findHits.length - 1));
    const hit = findHits[findAt];
    const range = document.createRange();
    range.setStart(hit.node, hit.index);
    range.setEnd(hit.node, hit.index + hit.length);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    const host = hit.node.parentElement;
    if(host && host.scrollIntoView) host.scrollIntoView({ block: "center", behavior: "smooth" });
    findCount.textContent = (findAt + 1) + " of " + findHits.length;
  }

  function findShow(step){
    if(!findHits.length){
      if(findAllHits.length){
        const first = findResults && findResults.querySelector("button");
        if(first) first.click();
      }
      return;
    }
    const next = findAt < 0 ? 0 : (findAt + step + findHits.length) % findHits.length;
    findFocus(next);
  }

  function findReplaceOne(){
    const q = findInput.value;
    if(!q || !findHits.length) return;
    const hit = findHits[findAt < 0 ? 0 : findAt];
    const value = hit.node.nodeValue;
    hit.node.nodeValue = value.slice(0, hit.index) + replaceInput.value + value.slice(hit.index + hit.length);
    saveNow();
    findScan();
    if(findHits.length) findFocus(findAt < 0 ? 0 : findAt);
  }

  function findReplaceAll(){
    const q = findInput.value;
    if(!q) return;
    if(findScope && findScope.value === "all"){
      toast("Choose “This document” before replacing.");
      return;
    }
    const opts = findOptions();
    const pattern = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") +
      (opts.wholeWord ? "\\b" : ""), opts.matchCase ? "g" : "gi");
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
    else if(findResults){ findResults.hidden = true; }
  }

  $("#doc-find-btn").addEventListener("click", () => toggleFind());
  $("#find-close").addEventListener("click", () => toggleFind(false));
  findInput.addEventListener("input", findScan);
  findInput.addEventListener("keydown", e => {
    if(e.key === "Enter"){ e.preventDefault(); if(findHits.length || findAllHits.length) findShow(e.shiftKey ? -1 : 1); }
    else if(e.key === "Escape"){ e.preventDefault(); toggleFind(false); }
  });
  if(findCase) findCase.addEventListener("change", findScan);
  if(findWord) findWord.addEventListener("change", findScan);
  if(findScope) findScope.addEventListener("change", findScan);
  $("#find-next").addEventListener("click", () => findShow(1));
  $("#find-prev").addEventListener("click", () => findShow(-1));
  $("#find-one").addEventListener("click", findReplaceOne);
  $("#find-all").addEventListener("click", findReplaceAll);

  /* --------------------------------------------------------- table tools */

  const tableTools = $("#doc-table-tools");
  let tableCell = null;

  function selectionElement(){
    const sel = window.getSelection();
    let node = sel && sel.anchorNode;
    if(!node) return null;
    let el = node.nodeType === 1 ? node : node.parentElement;
    if(!el || !bodyEl.contains(el)) return null;
    return el;
  }

  function tableAtSelection(){
    const el = selectionElement();
    const cell = el && el.closest ? el.closest("td,th") : null;
    if(!cell || !bodyEl.contains(cell)) return null;
    const table = cell.closest("table");
    return table ? { cell: cell, table: table } : null;
  }

  function updateTableTools(){
    if(!tableTools) return;
    const found = tableAtSelection();
    if(found){ tableCell = found.cell; tableTools.hidden = false; }
    else if(!tableCell || !bodyEl.contains(tableCell)){ tableTools.hidden = true; tableCell = null; }
  }

  function selectedCells(table, fallback){
    const sel = window.getSelection();
    if(!sel || !sel.rangeCount || sel.isCollapsed) return [fallback];
    const range = sel.getRangeAt(0);
    const cells = $$("td,th", table).filter(cell => range.intersectsNode(cell));
    return cells.length ? cells : [fallback];
  }

  function swapCellTag(cell, tag){
    const next = document.createElement(tag);
    Array.from(cell.attributes).forEach(a => next.setAttribute(a.name, a.value));
    while(cell.firstChild) next.appendChild(cell.firstChild);
    cell.replaceWith(next);
    return next;
  }

  function tableUndoStep(redo){
    const from = redo ? tableRedo : tableUndo;
    const to = redo ? tableUndo : tableRedo;
    const snapshot = from.pop();
    if(snapshot == null){ toast(redo ? "Nothing to redo." : "Nothing to undo."); return false; }
    to.push(bodyEl.innerHTML);
    bodyEl.innerHTML = snapshot;
    cleanLinks(bodyEl);
    tableCell = null;
    typedSinceTable = false;
    saveNow();
    updateWords();
    return true;
  }

  async function tableCommand(cmd, value){
    const found = tableAtSelection();
    const cell = found ? found.cell : (tableCell && bodyEl.contains(tableCell) ? tableCell : null);
    const table = cell ? cell.closest("table") : null;
    if(!cell || !table){ toast("Put the cursor in a table first."); return false; }
    const row = cell.parentElement;
    const index = cell.cellIndex;
    const before = bodyEl.innerHTML;
    let changed = true;

    if(cmd === "row-add"){
      const copy = row.cloneNode(true);
      Array.from(copy.cells).forEach(c => {
        if(c.tagName.toLowerCase() === "th") swapCellTag(c, "td");
        c.innerHTML = "<br>";
      });
      row.after(copy);
    } else if(cmd === "row-del"){
      if(table.rows.length <= 1) changed = false;
      else row.remove();
    } else if(cmd === "col-add"){
      Array.from(table.rows).forEach(r => {
        const ref = r.cells[Math.min(index, r.cells.length - 1)];
        if(!ref) return;
        const copy = ref.cloneNode(true);
        copy.innerHTML = "<br>";
        ref.after(copy);
      });
    } else if(cmd === "col-del"){
      const counts = Array.from(table.rows).map(r => r.cells.length);
      if(Math.max.apply(null, counts.concat([0])) <= 1) changed = false;
      else Array.from(table.rows).forEach(r => {
        const target = r.cells[index];
        if(target && r.cells.length > 1) target.remove();
      });
    } else if(cmd === "merge"){
      const cells = selectedCells(table, cell).slice().sort((a, b) => a.cellIndex - b.cellIndex);
      if(cells.length < 2 && cell.nextElementSibling && /^(TD|TH)$/.test(cell.nextElementSibling.tagName)){
        cells.push(cell.nextElementSibling);
      }
      if(cells.length < 2 || cells.some(c => c.parentElement !== cells[0].parentElement)){
        changed = false;
        toast("Select two cells in one row to merge.");
      } else {
        const span = cells.reduce((n, c) => n + Math.max(1, c.colSpan || 1), 0);
        const content = cells.map(c => c.innerHTML).join("<br>");
        cells.slice(1).forEach(c => c.remove());
        cells[0].colSpan = span;
        cells[0].innerHTML = content;
      }
    } else if(cmd === "split"){
      const span = Math.max(1, cell.colSpan || 1);
      if(span === 1 && (cell.rowSpan || 1) === 1) changed = false;
      else {
        cell.colSpan = 1;
        cell.rowSpan = 1;
        for(let i = 1; i < span; i++){
          const blank = document.createElement(cell.tagName.toLowerCase());
          blank.innerHTML = "<br>";
          cell.after(blank);
        }
      }
    } else if(cmd === "header"){
      const first = table.rows[0];
      if(!first) changed = false;
      else {
        const makeHead = !Array.from(first.cells).some(c => c.tagName.toLowerCase() === "th");
        Array.from(first.cells).forEach(c => swapCellTag(c, makeHead ? "th" : "td"));
      }
    } else if(cmd === "width"){
      const raw = value != null ? String(value) : await ui.ask({
        title: "Column width", label: "Width in pixels (40–800)", value: "120", ok: "Apply"
      });
      const px = parseInt(raw, 10);
      if(!px || px < 40 || px > 800) changed = false;
      else {
        table.style.tableLayout = "fixed";
        Array.from(table.rows).forEach(r => {
          const target = r.cells[index];
          if(target) target.style.width = px + "px";
        });
      }
    } else changed = false;

    if(!changed) return false;
    tableUndo.push(before);
    if(tableUndo.length > 20) tableUndo.shift();
    tableRedo.length = 0;
    typedSinceTable = false;
    tableCell = null;
    saveNow();
    updateWords();
    updateTableTools();
    return true;
  }

  if(tableTools){
    tableTools.addEventListener("mousedown", e => e.preventDefault());
    $("#table-row-add").addEventListener("click", () => tableCommand("row-add"));
    $("#table-row-del").addEventListener("click", () => tableCommand("row-del"));
    $("#table-col-add").addEventListener("click", () => tableCommand("col-add"));
    $("#table-col-del").addEventListener("click", () => tableCommand("col-del"));
    $("#table-merge").addEventListener("click", () => tableCommand("merge"));
    $("#table-split").addEventListener("click", () => tableCommand("split"));
    $("#table-header").addEventListener("click", () => tableCommand("header"));
    $("#table-width").addEventListener("click", () => tableCommand("width"));
    $("#table-undo").addEventListener("click", () => tableUndoStep(false));
    $("#table-redo").addEventListener("click", () => tableUndoStep(true));
    $("#table-close").addEventListener("click", () => { tableTools.hidden = true; tableCell = null; });
  }

  document.addEventListener("keydown", e => {
    if(!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
    if(String(e.key).toLowerCase() !== "z") return;
    if(!tableTools || tableTools.hidden || typedSinceTable || !tableUndo.length) return;
    if(!bodyEl.contains(document.activeElement)) return;
    e.preventDefault();
    tableUndoStep(false);
  }, true);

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
    sanitize,
    imageBytes,
    insertImageDataUrl,
    importDocx,
    docxParts,
    docxBlob,
    tableCommand,
    tableUndo(){ return tableUndoStep(false); },
    tableRedo(){ return tableUndoStep(true); },
    page(next){
      if(!next) return Object.assign({}, pageCfg);
      pageCfg = Object.assign({}, pageCfg, next);
      applyPage();
      saveNow();
      return Object.assign({}, pageCfg);
    },
    find: {
      scan: findScan,
      show: findShow,
      focus: findFocus,
      count(){ return findHits.length; },
      all(){ return findAllHits.length; }
    },
    active(){ return fileId; },
    refresh(){ if(!fileId) setMode(false); },
    hasMacros(){ return !!(vba && vba.data); },
    macroSummary(){ return Vba && Vba.summary ? Vba.summary(vba) : null; },
    show(){
      if(!fileId) setMode(false);
      else metaEl.textContent = "Edited " + relTime(files.meta(fileId) ? files.meta(fileId).updatedAt : Date.now()) +
        " · saved in this browser" + (vba ? " · VBA project preserved, never run" : "");
    }
  };

  /* A .docx handed to the app by the shell opens as a new document. */
  if(window.desktop && window.desktop.onOpenAssociated){
    window.desktop.onOpenAssociated(payload => {
      if(!payload || !/\.(docx|docm|dotx|dotm)$/i.test(payload.ext || "")) return;
      if(!payload.ok){ if(payload.error) toast(payload.error); return; }
      importDocx(payload.parts, payload.media, payload.name, payload.skipped, payload.vba)
        .catch(() => toast("That Word document could not be imported."));
    });
  }

  const last = store.get("open.doc", null);
  if(last && files.get(last)) open(last);
  else setMode(false);
})();
