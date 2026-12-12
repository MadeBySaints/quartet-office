(function(){
  "use strict";
  const { $, $$, store, files, toast, flash, download, escapeHtml, ui, relTime } = App;
  const Vba = App.formats && App.formats.vba;

  const ACCENTS = ["#c43e1c", "#2b579a", "#217346", "#5b5fc7", "#7b2d8e", "#1f2937"];

  const LAYOUTS = ["content", "title", "section", "blank"];
  const THEMES = {
    crown:    { label: "Crown",    bg: "#fffdf8", ink: "#241f35", muted: "#6d657c" },
    midnight: { label: "Midnight", bg: "#15121f", ink: "#ece6f7", muted: "#a79cc0" },
    fjord:    { label: "Fjord",    bg: "#eef3f8", ink: "#16283a", muted: "#5b7189" },
    ember:    { label: "Ember",    bg: "#fdf3ea", ink: "#3a1e12", muted: "#8a5a44" }
  };

  const homeEl = $("#slides-home");
  const editorEl = $("#slides-editor");
  const listEl = $("#slides-files");
  const deckName = $("#deck-name");
  const thumbs = $("#thumbs");
  const sTitle = $("#slide-title");
  const sBody = $("#slide-body");
  const sImg = $("#slide-img");
  const delImg = $("#slide-img-del");
  const notesEl = $("#slide-notes");
  const countEl = $("#slide-count");
  const savedEl = $("#slide-saved");
  const present = $("#present");
  const sorter = $("#sorter");

  let fileId = null;
  let vba = null;
  let deck = null;
  let index = 0;
  let selectedImage = null;
  let selectedTable = null;
  let lastHost = null;
  let lastRange = null;

  /* Undo keeps deck snapshots. The save debounce groups a burst of typing into
     one entry, so Ctrl+Z steps back a change rather than a keystroke. */
  let baseSnap = null;
  let pendingLabel = "";
  let presenterOpen = false;
  let presentationStarted = 0;
  const presentChannel = typeof BroadcastChannel === "function" ? new BroadcastChannel("quartet-present") : null;

  const home = App.Home.mount("deck", listEl, { onNew: newDeck, onOpen: open });

  const readText = el => (el.innerText || "").replace(/\u00a0/g, " ").replace(/\n+$/, "");

  /* ------------------------------------------------------------- state */

  function setMode(editing){
    homeEl.classList.toggle("on", !editing);
    editorEl.classList.toggle("on", editing);
    if(!editing) home.render();
  }

  function normalize(data){
    const textBoxOf = raw => {
      raw = raw && typeof raw === "object" ? raw : {};
      const clamp = (value, low, high) => Math.max(low, Math.min(high, Number(value) || low));
      const kind = ["text", "form", "note", "link"].indexOf(raw.kind) === -1 ? "text" : raw.kind;
      return {
        id: String(raw.id || ("x" + Math.random().toString(36).slice(2, 8))),
        x: clamp(raw.x, 0, 99), y: clamp(raw.y, 0, 99),
        w: clamp(raw.w, 1, 100), h: clamp(raw.h, 1, 100),
        html: typeof raw.html === "string" ? raw.html : String(raw.text || ""),
        text: String(raw.text || ""),
        size: clamp(raw.size, 0.3, 20),
        color: /^#[0-9a-f]{6}$/i.test(raw.color || "") ? raw.color : "#1a1a1a",
        align: ["left", "center", "right", "justify"].indexOf(raw.align) === -1 ? "left" : raw.align,
        bold: !!raw.bold,
        italic: !!raw.italic,
        font: String(raw.font || "").replace(/[^\w +.,-]/g, "").slice(0, 40),
        kind: kind
      };
    };
    const tableOf = raw => {
      raw = raw && typeof raw === "object" ? raw : {};
      const rows = Math.max(1, Math.min(10, Math.round(Number(raw.rows)) || 3));
      const cols = Math.max(1, Math.min(8, Math.round(Number(raw.cols)) || 3));
      const source = Array.isArray(raw.cells) ? raw.cells : [];
      const cells = [];
      for(let r = 0; r < rows; r++){
        cells[r] = [];
        for(let c = 0; c < cols; c++){
          cells[r][c] = String((source[r] && source[r][c]) != null ? source[r][c] : "");
        }
      }
      return {
        id: String(raw.id || ("t" + Math.random().toString(36).slice(2, 8))),
        x: Math.max(0, Math.min(100, Number(raw.x) || 6)),
        y: Math.max(0, Math.min(100, Number(raw.y) || 44)),
        w: Math.max(8, Math.min(100, Number(raw.w) || 88)),
        h: Math.max(8, Math.min(100, Number(raw.h) || 36)),
        rows: rows,
        cols: cols,
        header: raw.header !== false,
        cells: cells
      };
    };
    const slides = Array.isArray(data.slides) && data.slides.length
      ? data.slides.map(s => ({
          title: s.title || "",
          body: s.body || "",
          titleHtml: typeof s.titleHtml === "string" ? s.titleHtml : "",
          bodyHtml: typeof s.bodyHtml === "string" ? s.bodyHtml : "",
          notes: s.notes || "",
          img: s.img || "",
          anim: ["fade", "rise", "zoom"].indexOf(s.anim) === -1 ? "none" : s.anim,
          images: Array.isArray(s.images) ? s.images.filter(im => im && im.src).map(im => ({
            id: String(im.id || ("i" + Math.random().toString(36).slice(2, 7))),
            src: String(im.src),
            x: Number(im.x) || 0,
            y: Number(im.y) || 0,
            w: Number(im.w) || 32,
            h: Number(im.h) || 32
          })) : [],
          layout: LAYOUTS.indexOf(s.layout) === -1 ? "content" : s.layout,
          texts: Array.isArray(s.texts) ? s.texts.slice(0, 400).map(textBoxOf) : [],
          tables: Array.isArray(s.tables) ? s.tables.map(tableOf) : [],
          builds: (function(map){
            const clean = {};
            if(map && typeof map === "object"){
              Object.keys(map).forEach(key => {
                if(["fade", "rise", "zoom"].indexOf(map[key]) !== -1) clean[key] = map[key];
              });
            }
            return clean;
          })(s.builds)
        }))
      : [{ title: "Untitled slide", body: "", titleHtml: "", bodyHtml: "", notes: "", img: "", images: [], layout: "content", builds: {} }];

    const rawMaster = data.master && typeof data.master === "object" ? data.master : {};
    const scale = value => {
      const n = Number(value);
      return isFinite(n) && n >= 70 && n <= 140 ? Math.round(n) : 100;
    };
    /* A layout override stores only the fields it overrides. Empty strings and
       null sizes inherit from the deck master, which inherits from the theme. */
    const layoutOverride = raw => {
      raw = raw && typeof raw === "object" ? raw : {};
      const size = value => {
        const n = Number(value);
        return isFinite(n) && n >= 70 && n <= 140 ? Math.round(n) : null;
      };
      return {
        bg: /^#[0-9a-f]{6}$/i.test(raw.bg || "") ? raw.bg : "",
        ink: /^#[0-9a-f]{6}$/i.test(raw.ink || "") ? raw.ink : "",
        font: ["serif", "sans", "mono"].indexOf(raw.font) === -1 ? "" : raw.font,
        title: size(raw.title),
        body: size(raw.body)
      };
    };
    const rawLayouts = data.layouts && typeof data.layouts === "object" ? data.layouts : {};
    const layouts = {};
    LAYOUTS.forEach(key => { layouts[key] = layoutOverride(rawLayouts[key]); });
    const out = {
      accent: data.accent || ACCENTS[0],
      theme: THEMES[data.theme] ? data.theme : "crown",
      index: typeof data.index === "number" ? data.index : 0,
      transition: data.transition === "fade" || data.transition === "slide" ? data.transition : "none",
      numbers: !!data.numbers,
      master: {
        bg: /^#[0-9a-f]{6}$/i.test(rawMaster.bg || "") ? rawMaster.bg : "",
        ink: /^#[0-9a-f]{6}$/i.test(rawMaster.ink || "") ? rawMaster.ink : "",
        font: ["serif", "sans", "mono"].indexOf(rawMaster.font) === -1 ? "" : rawMaster.font,
        title: scale(rawMaster.title),
        body: scale(rawMaster.body)
      },
      layouts,
      slides
    };
    out.index = Math.max(0, Math.min(out.index, slides.length - 1));
    return out;
  }

  function stateSnap(){
    return JSON.stringify({
      accent: deck.accent, theme: deck.theme, master: deck.master, layouts: deck.layouts,
      transition: deck.transition, numbers: deck.numbers, slides: deck.slides
    });
  }

  function restoreSnap(json){
    if(!deck) return;
    const st = JSON.parse(json);
    deck.accent = st.accent;
    deck.theme = st.theme;
    deck.master = st.master || { bg: "", ink: "", font: "", title: 100, body: 100 };
    deck.layouts = st.layouts || normalize({ slides: st.slides }).layouts;
    deck.transition = st.transition || "none";
    deck.numbers = !!st.numbers;
    deck.slides = st.slides;
    index = Math.max(0, Math.min(index, deck.slides.length - 1));
    applyCanvas();
    renderThumbs();
    renderSwatches();
    applyAccent();
    baseSnap = json;
    save();
  }

  function save(){
    if(!fileId || !deck) return;
    const slide = deck.slides[index];
    if(!slide) return;
    if(!(slide.texts && slide.texts.length)){
      slide.title = readText(sTitle);
      slide.body = readText(sBody);
      slide.titleHtml = sTitle.innerHTML;
      slide.bodyHtml = sBody.innerHTML;
    }
    slide.notes = notesEl.value;
    deck.index = index;
    const ok = files.save(fileId, {
      accent: deck.accent, theme: deck.theme, master: deck.master, layouts: deck.layouts, index,
      transition: deck.transition, numbers: deck.numbers,
      vba: vba || null,
      slides: deck.slides
    }, deckName.value.trim() || "Untitled deck");

    if(baseSnap != null){
      const now = stateSnap();
      if(now !== baseSnap){
        const before = baseSnap;
        App.history.push("slides", {
          label: pendingLabel || "Edit",
          undo(){ restoreSnap(before); },
          redo(){ restoreSnap(now); }
        });
        baseSnap = now;
      }
    }
    pendingLabel = "";
    flash(savedEl, ok);
  }
  const saveSoon = App.debounce(save, 400);
  savedEl._retry = save;

  function applyCanvas(){
    const s = deck.slides[index];
    if(s.titleHtml) sTitle.innerHTML = s.titleHtml; else sTitle.textContent = s.title || "";
    if(s.bodyHtml) sBody.innerHTML = s.bodyHtml; else sBody.textContent = s.body || "";
    notesEl.value = s.notes || "";
    selectedImage = null;
    renderTexts(s, $("#slide-texts"), true);
    const stageSlide = $(".stage .slide");
    if(stageSlide) stageSlide.classList.toggle("has-texts", !!(s.texts && s.texts.length));
    renderImages(s, $("#slide-images"), true);
    renderTables(s, $("#slide-tables"), true);
    applyMaster();
    renderBuilds(s);
    updateNumbers();
    if(s.img){
      sImg.src = s.img;
      sImg.hidden = false;
      delImg.hidden = false;
    } else {
      sImg.removeAttribute("src");
      sImg.hidden = true;
      delImg.hidden = true;
    }
    applyLook();
  }

  function updateNumbers(){
    const on = !!(deck && deck.numbers);
    const stage = $("#slide-number");
    const presentNo = $("#present-number");
    if(stage){ stage.hidden = !on; stage.textContent = (index + 1) + " / " + (deck ? deck.slides.length : 0); }
    if(presentNo){ presentNo.hidden = !on; presentNo.textContent = (index + 1) + " / " + (deck ? deck.slides.length : 0); }
    const btn = $("#slide-numbers");
    if(btn) btn.classList.toggle("on", on);
    const sel = $("#slide-transition");
    if(sel) sel.value = deck ? deck.transition : "none";
    const anim = $("#slide-anim");
    if(anim) anim.value = deck && deck.slides[index] ? (deck.slides[index].anim || "none") : "none";
  }

  /* --------------------------------------------------- master and builds */

  /* A deck master is a small set of deck-wide overrides: background, text
     colour, title face and type scale. Empty values mean "use the theme", so
     switching themes still works until you override a part. */

  const FONTS = {
    serif: "Georgia, 'Times New Roman', serif",
    sans: "system-ui, -apple-system, 'Segoe UI', Arial, sans-serif",
    mono: "Consolas, 'Courier New', monospace"
  };

  function rgbOf(value){
    const m = /^#([0-9a-f]{6})$/i.exec(String(value || ""));
    return m ? [0, 2, 4].map(at => parseInt(m[1].slice(at, at + 2), 16)) : null;
  }

  function contrast(a, b){
    const channel = v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); };
    const lum = rgb => .2126 * channel(rgb[0]) + .7152 * channel(rgb[1]) + .0722 * channel(rgb[2]);
    const x = lum(a), y = lum(b);
    return (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
  }

  /* A background override with no text override still needs readable text:
     keep the theme ink when it already contrasts, otherwise pick black or white. */
  function readableInk(bg, preferred){
    const back = rgbOf(bg);
    if(!back) return preferred;
    const ink = rgbOf(preferred);
    if(ink && contrast(back, ink) >= 4.5) return preferred;
    return contrast(back, [247, 244, 255]) >= contrast(back, [26, 21, 38]) ? "#f7f4ff" : "#1a1526";
  }

  /* Muted text is the ink blended 72% over the slide colour. */
  function mutedInk(ink, bg){
    const a = rgbOf(ink), b = rgbOf(bg);
    if(!a || !b) return ink;
    return "#" + a.map((value, at) => Math.round(b[at] + (value - b[at]) * .72)
      .toString(16).padStart(2, "0")).join("");
  }

  /* Resolve the style stack for one layout: the slide's layout override first,
     then the deck master, then the theme. A layout override is sparse, so an
     override of just the background still keeps the master ink and type scale. */
  function masterValues(layout){
    const fallback = THEMES[deck && deck.theme] || THEMES.crown;
    const m = (deck && deck.master) || {};
    const o = (layout && deck && deck.layouts && deck.layouts[layout]) || {};
    const bg = o.bg || m.bg || fallback.bg;
    const baseInk = m.ink || fallback.ink;
    const ink = o.ink || m.ink || (o.bg || m.bg ? readableInk(bg, fallback.ink) : fallback.ink);
    const changed = !!(o.bg || o.ink || m.bg || m.ink);
    return {
      bg: bg,
      ink: ink,
      muted: changed ? mutedInk(ink, bg) : fallback.muted,
      font: o.font || m.font || "",
      family: FONTS[o.font || m.font] || "",
      title: o.title || m.title || 100,
      body: o.body || m.body || 100,
      baseInk: baseInk
    };
  }

  function masterValuesFor(slide){
    return masterValues(slide && slide.layout);
  }

  let masterScope = "";

  function masterTarget(){
    if(!deck) return {};
    return masterScope ? (deck.layouts[masterScope] || {}) : (deck.master || {});
  }

  function paintMaster(){
    if(!deck) return;
    const m = masterTarget();
    const values = masterScope ? masterValues(masterScope) : masterValues();
    const scope = $("#master-scope");
    if(scope) scope.value = masterScope;
    const bgOn = $("#master-bg-on"), bg = $("#master-bg");
    const inkOn = $("#master-ink-on"), ink = $("#master-ink");
    if(bgOn) bgOn.checked = !!m.bg;
    if(bg){ bg.disabled = !m.bg; bg.value = values.bg; }
    if(inkOn) inkOn.checked = !!m.ink;
    if(ink){ ink.disabled = !m.ink; ink.value = values.ink; }
    const font = $("#master-font");
    if(font) font.value = m.font || "";
    const title = $("#master-title"), body = $("#master-body");
    if(title) title.value = m.title || 100;
    if(body) body.value = m.body || 100;
    const titleOut = $("#master-title-out"), bodyOut = $("#master-body-out");
    if(titleOut) titleOut.textContent = (m.title || 100) + "%";
    if(bodyOut) bodyOut.textContent = (m.body || 100) + "%";
  }

  function applyMaster(){
    if(!deck) return;
    const slide = deck.slides[index] || {};
    const values = masterValuesFor(slide);
    $$(".stage .slide, #present .slide").forEach(el => {
      el.style.setProperty("--slide-bg", values.bg);
      el.style.setProperty("--slide-ink", values.ink);
      el.style.setProperty("--slide-muted", values.muted);
      el.dataset.masterFont = values.font || "";
      el.style.setProperty("--master-title", (values.title || 100) / 100);
      el.style.setProperty("--master-body", (values.body || 100) / 100);
    });
    paintMaster();
  }

  function masterEdit(patch, label){
    if(!fileId || !deck) return;
    if(masterScope){
      deck.layouts = deck.layouts || {};
      deck.layouts[masterScope] = Object.assign(
        { bg: "", ink: "", font: "", title: null, body: null },
        deck.layouts[masterScope] || {}, patch);
    } else {
      deck.master = Object.assign({ bg: "", ink: "", font: "", title: 100, body: 100 }, deck.master, patch);
    }
    pendingLabel = label || "Edit master";
    applyMaster();
    save();
  }

  function buildTargets(s){
    const out = [];
    if(!s) return out;
    if(String(s.title || "").trim()) out.push({ key: "title", label: "Title" });
    if(String(s.body || "").trim()) out.push({ key: "body", label: "Body" });
    if(s.img) out.push({ key: "img", label: "Chart" });
    (s.images || []).forEach((im, at) => out.push({ key: im.id, label: "Image " + (at + 1) }));
    return out;
  }

  function renderBuilds(s){
    const list = $("#build-list");
    if(!list) return;
    list.innerHTML = "";
    const targets = buildTargets(s);
    if(!targets.length){
      const empty = document.createElement("p");
      empty.className = "build-empty";
      empty.textContent = "Nothing on this slide to animate yet.";
      list.appendChild(empty);
      return;
    }
    targets.forEach(target => {
      const row = document.createElement("label");
      row.className = "build-row";
      const name = document.createElement("span");
      name.textContent = target.label;
      const select = document.createElement("select");
      select.className = "tb-sel";
      ["none", "fade", "rise", "zoom"].forEach(effect => {
        const option = document.createElement("option");
        option.value = effect;
        option.textContent = effect === "none" ? "No build" : effect.charAt(0).toUpperCase() + effect.slice(1);
        select.appendChild(option);
      });
      select.value = (s.builds && s.builds[target.key]) || "none";
      select.addEventListener("change", () => {
        if(!deck || !deck.slides[index]) return;
        const slide = deck.slides[index];
        slide.builds = slide.builds && typeof slide.builds === "object" ? slide.builds : {};
        if(select.value === "none") delete slide.builds[target.key];
        else slide.builds[target.key] = select.value;
        pendingLabel = "Change build";
        save();
      });
      row.append(name, select);
      list.appendChild(row);
    });
  }

  /* ------------------------------------------------------- slide images */

  function renderImages(slide, host, editable){
    if(!host) return;
    host.innerHTML = "";
    (slide.images || []).forEach(im => {
      const box = document.createElement("div");
      box.className = "si" + (im.id === selectedImage ? " on" : "");
      box.dataset.id = im.id;
      box.style.left = im.x + "%";
      box.style.top = im.y + "%";
      box.style.width = im.w + "%";
      box.style.height = im.h + "%";
      const image = document.createElement("img");
      image.src = im.src;
      image.alt = "";
      image.draggable = false;
      box.appendChild(image);

      if(editable){
        const handle = document.createElement("span");
        handle.className = "si-h";
        handle.title = "Resize";
        box.appendChild(handle);
        box.addEventListener("pointerdown", e => startImageDrag(e, im, host, box));
        handle.addEventListener("pointerdown", e => startImageDrag(e, im, host, box, true));
      }
      host.appendChild(box);
    });
  }

  /* --------------------------------------------------------- free text */
  /* A PDF page keeps one editable box per text line. The geometry is a
     percentage of the page, so the deck can resize without moving the text.
     These boxes sit above the normal title and body, which stay as a fallback. */

  function cleanTextHtml(html){
    if(typeof DOMParser !== "function") return String(html || "");
    const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
    doc.querySelectorAll("script,style,iframe,object,embed,img,link,meta,form,input,button,textarea,select").forEach(el => el.remove());
    doc.querySelectorAll("*").forEach(el => {
      Array.from(el.attributes).forEach(attribute => {
        const name = attribute.name.toLowerCase();
        if(name.indexOf("on") === 0 || name === "style" || name === "contenteditable") el.removeAttribute(attribute.name);
        if(name === "href"){
          const href = String(attribute.value || "");
          if(!/^(https?:\/\/|mailto:|#)/i.test(href)) el.removeAttribute("href");
        }
      });
    });
    return doc.body.innerHTML;
  }

  function renderTexts(slide, host, editable){
    if(!host || !slide) return;
    host.innerHTML = "";
    (slide.texts || []).forEach(box => {
      const el = document.createElement("div");
      el.className = "slide-text kind-" + (box.kind || "text");
      el.dataset.id = box.id;
      el.style.left = box.x + "%";
      el.style.top = box.y + "%";
      el.style.width = box.w + "%";
      el.style.height = box.h + "%";
      el.style.fontSize = box.size + "cqh";
      el.style.color = box.color;
      el.style.textAlign = box.align;
      el.style.fontWeight = box.bold ? "700" : "";
      el.style.fontStyle = box.italic ? "italic" : "";
      if(box.font) el.style.fontFamily = '"' + box.font.replace(/["<>]/g, "") + '", system-ui, sans-serif';
      el.innerHTML = box.html || "";
      if(editable){
        el.contentEditable = "true";
        el.spellcheck = true;
        el.addEventListener("input", () => {
          box.html = cleanTextHtml(el.innerHTML);
          box.text = (el.innerText || "").replace(/\u00a0/g, " ").replace(/\n+$/, "");
          /* Keep the outline/thumbnail fallback in step with the visible text. */
          const first = slide.texts[0];
          slide.title = first ? (first.text || "").slice(0, 500) : slide.title;
          slide.body = slide.texts.slice(1).map(item => item.text).filter(Boolean).join("\n").slice(0, 40000);
          saveSoon();
        });
        el.addEventListener("paste", event => {
          event.preventDefault();
          const text = (event.clipboardData && event.clipboardData.getData("text/plain")) || "";
          document.execCommand("insertText", false, text);
        });
      }
      el.addEventListener("click", event => {
        const link = event.target.closest ? event.target.closest("a[href]") : null;
        if(!link) return;
        event.preventDefault();
        event.stopPropagation();
        const href = link.getAttribute("href") || "";
        if(!/^(https?:|mailto:)/i.test(href)) return;
        if(window.desktop && window.desktop.openExternal){
          window.desktop.openExternal(href).catch(() => toast("That link could not be opened."));
        }
      });
      host.appendChild(el);
    });
  }

  /* -------------------------------------------------------- slide tables */

  function selectedTableData(){
    if(!deck || !selectedTable) return null;
    const slide = deck.slides[index];
    return slide ? (slide.tables || []).filter(t => t.id === selectedTable)[0] || null : null;
  }

  function paintTablePanel(){
    const panel = $("#table-panel");
    const table = selectedTableData();
    if(!panel) return;
    panel.hidden = !table;
    if(!table) return;
    const rows = $("#table-rows"), cols = $("#table-cols"), header = $("#table-header");
    if(rows) rows.value = table.rows;
    if(cols) cols.value = table.cols;
    if(header) header.checked = !!table.header;
  }

  function selectTable(id){
    selectedTable = id;
    $$("#slide-tables .slide-table").forEach(el => el.classList.toggle("on", el.dataset.id === id));
    paintTablePanel();
  }

  function renderTables(slide, host, editable){
    if(!host || !slide) return;
    host.innerHTML = "";
    (slide.tables || []).forEach(table => {
      const box = document.createElement("div");
      box.className = "slide-table" + (editable && table.id === selectedTable ? " on" : "");
      box.dataset.id = table.id;
      box.style.left = table.x + "%";
      box.style.top = table.y + "%";
      box.style.width = table.w + "%";
      box.style.height = table.h + "%";
      box.style.setProperty("--slide-accent", deck.accent);
      box.style.setProperty("--slide-accent-ink", readableInk(deck.accent, "#f7f4ff"));

      const el = document.createElement("table");
      const body = document.createElement("tbody");
      for(let r = 0; r < table.rows; r++){
        const tr = document.createElement("tr");
        for(let c = 0; c < table.cols; c++){
          const cell = document.createElement(table.header && r === 0 ? "th" : "td");
          cell.textContent = table.cells[r][c] || "";
          cell.dataset.r = r;
          cell.dataset.c = c;
          if(editable){
            cell.contentEditable = "true";
            cell.spellcheck = true;
            cell.addEventListener("focus", () => selectTable(table.id));
            cell.addEventListener("input", () => {
              table.cells[r][c] = (cell.innerText || "").replace(/\u00a0/g, " ").replace(/\n+$/, "");
              saveSoon();
            });
          }
          tr.appendChild(cell);
        }
        body.appendChild(tr);
      }
      el.appendChild(body);
      box.appendChild(el);
      if(editable) box.addEventListener("pointerdown", () => selectTable(table.id));
      host.appendChild(box);
    });
    paintTablePanel();
  }

  function tableResize(table, rows, cols){
    rows = Math.max(1, Math.min(10, Math.round(rows) || table.rows));
    cols = Math.max(1, Math.min(8, Math.round(cols) || table.cols));
    const cells = [];
    for(let r = 0; r < rows; r++){
      cells[r] = [];
      for(let c = 0; c < cols; c++){
        cells[r][c] = (table.cells[r] && table.cells[r][c]) || "";
      }
    }
    table.rows = rows;
    table.cols = cols;
    table.cells = cells;
  }

  $("#slide-table").addEventListener("click", () => {
    if(!fileId || !deck) return;
    const table = {
      id: "t" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      x: 6, y: 44, w: 88, h: 36, rows: 3, cols: 3, header: true,
      cells: [
        ["Header 1", "Header 2", "Header 3"],
        ["", "", ""],
        ["", "", ""]
      ]
    };
    deck.slides[index].tables = deck.slides[index].tables || [];
    deck.slides[index].tables.push(table);
    selectedTable = table.id;
    pendingLabel = "Insert table";
    renderTables(deck.slides[index], $("#slide-tables"), true);
    save();
    toast("Table added — click a cell to type; header row is styled");
  });

  $("#table-rows").addEventListener("change", e => {
    const table = selectedTableData();
    if(!table) return;
    tableResize(table, Number(e.target.value), table.cols);
    pendingLabel = "Resize table";
    renderTables(deck.slides[index], $("#slide-tables"), true);
    save();
  });

  $("#table-cols").addEventListener("change", e => {
    const table = selectedTableData();
    if(!table) return;
    tableResize(table, table.rows, Number(e.target.value));
    pendingLabel = "Resize table";
    renderTables(deck.slides[index], $("#slide-tables"), true);
    save();
  });

  $("#table-header").addEventListener("change", e => {
    const table = selectedTableData();
    if(!table) return;
    table.header = e.target.checked;
    pendingLabel = "Table header";
    renderTables(deck.slides[index], $("#slide-tables"), true);
    save();
  });

  $("#table-delete").addEventListener("click", () => {
    if(!deck || !selectedTable) return;
    const slide = deck.slides[index];
    slide.tables = (slide.tables || []).filter(t => t.id !== selectedTable);
    selectedTable = null;
    pendingLabel = "Delete table";
    renderTables(slide, $("#slide-tables"), true);
    save();
  });

  $("#table-close").addEventListener("click", () => {
    selectedTable = null;
    $$("#slide-tables .slide-table").forEach(el => el.classList.remove("on"));
    paintTablePanel();
  });

  function startImageDrag(event, im, host, box, resizing){
    if(!fileId || !deck) return;
    if(event.button != null && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    selectedImage = im.id;
    Array.from(host.children).forEach(child => child.classList.toggle("on", child.dataset.id === im.id));

    const slideEl = event.target.closest(".slide");
    if(!slideEl) return;
    const rect = slideEl.getBoundingClientRect();
    const start = { x: event.clientX, y: event.clientY, ox: im.x, oy: im.y, ow: im.w, oh: im.h };

    function move(e){
      if(resizing){
        im.w = Math.max(6, Math.min(100 - im.x, start.ow + ((e.clientX - start.x) / rect.width) * 100));
        im.h = Math.max(6, Math.min(100 - im.y, start.oh + ((e.clientY - start.y) / rect.height) * 100));
      } else {
        im.x = Math.max(0, Math.min(100 - im.w, start.ox + ((e.clientX - start.x) / rect.width) * 100));
        im.y = Math.max(0, Math.min(100 - im.h, start.oy + ((e.clientY - start.y) / rect.height) * 100));
      }
      box.style.left = im.x + "%";
      box.style.top = im.y + "%";
      box.style.width = im.w + "%";
      box.style.height = im.h + "%";
    }

    function up(){
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      save();
    }

    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
  }

  $("#slide-image").addEventListener("click", () => {
    if(!fileId) return;
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/gif,image/webp";
    input.addEventListener("change", () => {
      const file = input.files[0];
      if(!file) return;
      if(file.size > 3 * 1024 * 1024){
        toast("That image is over 3 MB — resize it first so the deck still fits the store.");
        return;
      }
      App.readFile(file, "dataurl").then(src => {
        const slide = deck.slides[index];
        slide.images = Array.isArray(slide.images) ? slide.images : [];
        slide.images.push({
          id: "i" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
          src: src, x: 58, y: 22, w: 34, h: 48
        });
        pendingLabel = "Insert image";
        applyCanvas();
        save();
        toast("Image added — drag it, or its corner, to place it");
      });
    });
    input.click();
  });

  document.addEventListener("keydown", e => {
    if(!selectedImage || !fileId || !deck) return;
    if(e.key !== "Delete" && e.key !== "Backspace") return;
    const tag = (document.activeElement.tagName || "").toLowerCase();
    if(tag === "input" || tag === "textarea" || document.activeElement.isContentEditable) return;
    e.preventDefault();
    const slide = deck.slides[index];
    slide.images = (slide.images || []).filter(im => im.id !== selectedImage);
    selectedImage = null;
    pendingLabel = "Remove image";
    applyCanvas();
    save();
  });

  function nearestTheme(background){
    const found = /^#([0-9a-f]{6})$/i.exec(String(background || ""));
    if(!found) return "crown";
    const rgb = value => [parseInt(value.slice(1, 3), 16), parseInt(value.slice(3, 5), 16), parseInt(value.slice(5, 7), 16)];
    const want = rgb("#" + found[1]);
    let best = "crown", distance = Infinity;
    Object.keys(THEMES).forEach(key => {
      const have = rgb(THEMES[key].bg);
      const d = Math.pow(want[0] - have[0], 2) + Math.pow(want[1] - have[1], 2) + Math.pow(want[2] - have[2], 2);
      if(d < distance){ distance = d; best = key; }
    });
    return best;
  }

  function applyLook(){
    if(!deck) return;
    const s = deck.slides[index] || {};
    const layout = LAYOUTS.indexOf(s.layout) === -1 ? "content" : s.layout;
    $$(".stage .slide, #present .slide").forEach(el => {
      el.dataset.theme = deck.theme;
      el.dataset.layout = layout;
    });
    applyMaster();
    const layoutSel = $("#slide-layout");
    if(layoutSel) layoutSel.value = layout;
    const themeSel = $("#deck-theme");
    if(themeSel) themeSel.value = deck.theme;
  }

  function applyAccent(){
    if(!deck) return;
    $$(".slide").forEach(el => { el.style.borderTopColor = deck.accent; });
    $$(".sorter-card").forEach(el => { el.style.borderTopColor = deck.accent; });
  }

  function renderThumbs(){
    if(!deck) return;
    thumbs.innerHTML = "";
    deck.slides.forEach((s, i) => {
      const b = document.createElement("button");
      b.className = "thumb" + (i === index ? " active" : "");

      const n = document.createElement("div");
      n.className = "n";
      n.textContent = i + 1;

      const t = document.createElement("div");
      t.className = "t";
      t.textContent = s.title || "Untitled slide";

      const body = document.createElement("div");
      body.className = "b";
      body.textContent = s.texts && s.texts.length
        ? (s.texts[0].text || "PDF page")
        : s.img ? "Chart · " + ((s.body || "").split("\n")[0] || "") : ((s.body || "").split("\n")[0] || "—");

      b.append(n, t, body);
      b.addEventListener("click", () => loadSlide(i));
      thumbs.appendChild(b);
    });
    countEl.textContent = deck.slides.length + (deck.slides.length === 1 ? " slide" : " slides");
  }

  function renderSwatches(){
    const wrap = $("#swatches");
    wrap.innerHTML = "";
    ACCENTS.forEach(color => {
      const b = document.createElement("button");
      b.className = "swatch" + (color === deck.accent ? " on" : "");
      b.style.background = color;
      b.title = "Slide accent colour";
      b.addEventListener("click", () => {
        pendingLabel = "Change accent";
        deck.accent = color;
        applyAccent();
        renderSwatches();
        save();
      });
      wrap.appendChild(b);
    });
  }

  /* ---------------------------------------------------------- file open */

  function open(id){
    if(fileId && fileId !== id) save();
    const data = files.get(id);
    const meta = files.meta(id);
    if(!data || !meta){ toast("That deck is gone."); setMode(false); return; }

    fileId = id;
    deck = normalize(data);
    vba = Vba && Vba.clean ? Vba.clean(data.vba) : null;
    selectedTable = null;
    index = deck.index;
    deckName.value = data.name || "Untitled deck";
    store.set("open.deck", id);

    setMode(true);
    applyCanvas();
    renderThumbs();
    renderSwatches();
    applyAccent();
    syncMacroButton();
    App.history.clear("slides");
    baseSnap = stateSnap();
  }

  function syncMacroButton(){
    const button = $("#slide-export-pptx");
    if(!button) return;
    const on = !!(vba && vba.data);
    button.textContent = on ? "PPTM" : "PPTX";
    button.title = on
      ? "Download a macro-enabled PowerPoint deck. The VBA project is copied, never run."
      : "Download a PowerPoint deck";
  }

  function newDeck(){
    const meta = files.create("deck", "Untitled deck", {
      accent: ACCENTS[0],
      theme: "crown",
      index: 0,
      transition: "none", numbers: false,
      slides: [{ title: "Untitled slide", body: "• First point", titleHtml: "", bodyHtml: "", notes: "", img: "", images: [], layout: "content" }]
    });
    open(meta.id);
  }

  function createWith(slide){
    const meta = files.create("deck", (slide.title || "Untitled") + " deck", {
      accent: ACCENTS[0],
      theme: "crown",
      index: 0,
      transition: "none", numbers: false,
      slides: [{
        title: slide.title || "Untitled slide",
        body: slide.body || "",
        titleHtml: "", bodyHtml: "", notes: "",
        img: slide.img || "",
        images: slide.images || [],
        layout: "content"
      }]
    });
    open(meta.id);
    return meta;
  }

  /* -------------------------------------------------------- slide edits */

  function loadSlide(i){
    if(!deck || i < 0 || i >= deck.slides.length || i === index) return;
    save();
    selectedTable = null;
    index = i;
    deck.index = i;
    applyCanvas();
    renderThumbs();
    /* Moving between slides is not an edit: don't let it land in the undo stack. */
    if(baseSnap != null) baseSnap = stateSnap();
  }

  function addSlide(slide){
    if(!fileId || !deck) return;
    save();
    pendingLabel = pendingLabel || "Insert slide";
    deck.slides.splice(index + 1, 0, {
      title: slide.title || "New slide",
      body: slide.body || "",
      titleHtml: slide.titleHtml || "",
      bodyHtml: slide.bodyHtml || "",
      notes: slide.notes || "",
      img: slide.img || "",
      images: slide.images || [],
      texts: (slide.texts || []).map(box => Object.assign({}, box)),
      layout: slide.layout || "content",
      tables: slide.tables || [],
      anim: slide.anim || "none"
    });
    index++;
    deck.index = index;
    save();
    applyCanvas();
    renderThumbs();
  }

  $("#slide-add").addEventListener("click", () => {
    addSlide({ title: "New slide", body: "• Add your point here" });
    sTitle.focus();
    const sel = document.getSelection();
    if(sel) sel.selectAllChildren(sTitle);
  });

  $("#slide-dup").addEventListener("click", () => {
    if(!fileId) return;
    save();
    pendingLabel = "Duplicate slide";
    const src = deck.slides[index];
    deck.slides.splice(index + 1, 0, {
      title: (src.title || "Slide") + " (copy)",
      body: src.body,
      titleHtml: src.titleHtml || "",
      bodyHtml: src.bodyHtml || "",
      notes: src.notes || "",
      img: src.img || "",
      images: (src.images || []).map(im => Object.assign({}, im, { id: "i" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) })),
      texts: JSON.parse(JSON.stringify(src.texts || [])),
      layout: src.layout || "content",
      tables: (src.tables || []).map(t => JSON.parse(JSON.stringify(t))),
      anim: src.anim || "none"
    });
    index++;
    deck.index = index;
    save();
    applyCanvas();
    renderThumbs();
  });

  $("#slide-up").addEventListener("click", () => {
    if(!fileId || index === 0) return;
    save();
    pendingLabel = "Move slide";
    const s = deck.slides.splice(index, 1)[0];
    deck.slides.splice(index - 1, 0, s);
    index--;
    deck.index = index;
    save();
    renderThumbs();
  });

  $("#slide-down").addEventListener("click", () => {
    if(!fileId || index >= deck.slides.length - 1) return;
    save();
    pendingLabel = "Move slide";
    const s = deck.slides.splice(index, 1)[0];
    deck.slides.splice(index + 1, 0, s);
    index++;
    deck.index = index;
    save();
    renderThumbs();
  });

  $("#slide-del").addEventListener("click", () => {
    if(!fileId || deck.slides.length === 1) return;
    pendingLabel = "Delete slide";
    deck.slides.splice(index, 1);
    index = Math.max(0, index - 1);
    deck.index = index;
    applyCanvas();
    renderThumbs();
    save();
  });

  $("#slide-img-del").addEventListener("click", () => {
    if(!fileId) return;
    pendingLabel = "Remove chart";
    deck.slides[index].img = "";
    applyCanvas();
    renderThumbs();
    save();
    toast("Chart removed from this slide");
  });

  /* One import path for the picker and a .pptx handed over by the shell. */
  function importPptxResponse(res){
    if(!res || !res.ok){
      if(res && !res.canceled) toast(res.error || "Could not read that deck.");
      return null;
    }
    let data = null;
    try { data = App.pptx.read(res.parts, res.media); }
    catch(e){ data = null; }
    if(!data || !data.slides.length){
      toast("That PowerPoint file had no slides this editor can read.");
      return null;
    }
    const macros = Vba && Vba.clean ? Vba.clean(res.vba) : null;
    const meta = files.create("deck", String(res.name || "Imported deck").replace(/\.[a-z]+$/i, ""), {
      accent: data.accent || ACCENTS[0],
      theme: nearestTheme(data.background),
      index: 0, transition: "none", numbers: !!data.numbers,
      master: data.master || { bg: "", ink: "", font: "", title: 100, body: 100 },
      layouts: data.layouts || {},
      vba: macros || null,
      slides: data.slides
    });
    open(meta.id);
    const why = !macros && Vba && Vba.problem ? Vba.problem(res.vba) : "";
    toast("Imported " + data.slides.length + (data.slides.length === 1 ? " slide" : " slides") +
      (macros ? " · VBA project preserved (never run)" : (why ? " · " + why : "")));
    return meta;
  }

  /* The home header and the editor Insert tab offer the same actions. */
  function bindImportActions(ids, action){
    ids.forEach(id => {
      const button = document.getElementById(id);
      if(button) button.addEventListener("click", action);
    });
  }

  function pickPptx(){
    const api = window.desktop && window.desktop.pptx ? window.desktop.pptx : null;
    if(!api){ toast("PowerPoint import needs the Quartet desktop app."); return; }
    api.pick().then(importPptxResponse).catch(() => toast("Could not read that deck."));
  }
  bindImportActions(["slides-import-pptx", "slides-home-import-pptx"], pickPptx);

  function imageDeck(name, sources){
    const slides = sources.map(src => ({
      title: "", body: "", titleHtml: "", bodyHtml: "", notes: "", img: "",
      layout: "blank", tables: [], builds: {},
      images: [{
        id: "i" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        src: src, x: 0, y: 0, w: 100, h: 100
      }]
    }));
    const meta = files.create("deck", name, {
      accent: ACCENTS[0], theme: "crown", index: 0, transition: "none", numbers: false,
      master: { bg: "#ffffff", ink: "#241f35", font: "", title: 100, body: 100 },
      layouts: {}, slides: slides
    });
    open(meta.id);
    return meta;
  }

  /* PDF import tries the editable reader first. A scanned or unreadable page
     still goes through Chromium's renderer and becomes a full-page picture. */
  function pdfImageFallback(){
    const api = window.desktop && window.desktop.pdf && window.desktop.pdf.importPages;
    if(!api){ toast("PDF import needs the Quartet desktop app."); return; }
    toast("Rendering PDF pages…");
    window.desktop.pdf.importPages().then(res => {
      if(!res || !res.ok){
        if(res && !res.canceled) toast(res.error || "Could not render that PDF.");
        return;
      }
      if(!res.pages || !res.pages.length){ toast("That PDF had no pages to import."); return; }
      imageDeck(String(res.name || "Imported PDF").replace(/\.[a-z]+$/i, ""), res.pages);
      toast("Imported " + res.pages.length + (res.pages.length === 1 ? " PDF page" : " PDF pages") +
        (res.pageCount > res.pages.length ? " (first " + res.pages.length + " of " + res.pageCount + ")" : ""));
    }).catch(() => toast("Could not render that PDF."));
  }

  function pickPdf(){
    if(App.pdfEdit && typeof App.pdfEdit.pickAndImport === "function"){
      App.pdfEdit.pickAndImport().then(res => {
        if(res && res.fallback) pdfImageFallback();
      }).catch(() => pdfImageFallback());
      return;
    }
    pdfImageFallback();
  }
  bindImportActions(["slide-import-pdf", "slides-home-import-pdf"], pickPdf);

  function pickImages(){
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/gif,image/webp";
    input.multiple = true;
    input.addEventListener("change", () => {
      const picked = Array.prototype.slice.call(input.files || [], 0, 20);
      if(!picked.length) return;
      Promise.all(picked.map(file => App.readFile(file, "dataurl"))).then(sources => {
        imageDeck("Imported images", sources);
        toast("Imported " + sources.length + (sources.length === 1 ? " image slide" : " image slides"));
      }).catch(() => toast("Could not read those images."));
    });
    input.click();
  }
  bindImportActions(["slide-import-images", "slides-home-import-images"], pickImages);

  $("#slide-from-chart").addEventListener("click", () => {
    if(!fileId) return;
    App.Bridge.pickChart().then(chart => {
      if(!chart) return;
      addSlide({ title: chart.title, body: "", img: chart.dataUrl });
      toast("Chart added as a new slide");
    });
  });

  [sTitle, sBody].forEach(el => el.addEventListener("input", saveSoon));
  notesEl.addEventListener("input", saveSoon);
  deckName.addEventListener("input", saveSoon);

  /* ------------------------------------------------ rich text toolbar */

  document.addEventListener("selectionchange", () => {
    const sel = document.getSelection();
    if(!sel || !sel.rangeCount) return;
    const node = sel.anchorNode;
    if(!node) return;
    const host = sTitle.contains(node) ? sTitle : sBody.contains(node) ? sBody : null;
    if(!host) return;
    lastHost = host;
    lastRange = sel.getRangeAt(0).cloneRange();
  });

  function restoreSelection(){
    const host = lastHost === sTitle || lastHost === sBody ? lastHost : sBody;
    host.focus();
    if(lastRange && host.contains(lastRange.startContainer)){
      const sel = document.getSelection();
      sel.removeAllRanges();
      sel.addRange(lastRange);
    }
  }

  function rich(command, value){
    if(!fileId) return;
    restoreSelection();
    document.execCommand("styleWithCSS", false, false);
    document.execCommand(command, false, value === undefined ? null : value);
    saveSoon();
  }

  function richButton(id, command){
    const btn = $(id);
    if(!btn) return;
    btn.addEventListener("mousedown", e => { e.preventDefault(); rich(command); });
  }
  richButton("#slide-bold", "bold");
  richButton("#slide-italic", "italic");
  richButton("#slide-underline", "underline");
  richButton("#slide-bullet", "insertUnorderedList");

  $("#slide-colour").addEventListener("input", e => rich("foreColor", e.target.value));

  $("#slide-size").addEventListener("change", e => {
    const px = e.target.value;
    e.target.value = "";
    if(!px) return;
    restoreSelection();
    document.execCommand("styleWithCSS", false, true);
    document.execCommand("fontSize", false, "7");
    $$('font[size="7"]', sTitle).concat($$('font[size="7"]', sBody)).forEach(el => {
      el.removeAttribute("size");
      el.style.fontSize = px + "px";
    });
    saveSoon();
  });

  $("#slide-numbers").addEventListener("click", () => {
    if(!fileId || !deck) return;
    pendingLabel = "Slide numbers";
    deck.numbers = !deck.numbers;
    updateNumbers();
    save();
    toast(deck.numbers ? "Slide numbers on" : "Slide numbers off");
  });

  $("#slide-transition").addEventListener("change", e => {
    if(!fileId || !deck) return;
    pendingLabel = "Change transition";
    deck.transition = e.target.value === "fade" || e.target.value === "slide" ? e.target.value : "none";
    save();
  });

  $("#slide-layout").addEventListener("change", e => {
    if(!fileId || !deck) return;
    save();
    pendingLabel = "Change layout";
    deck.slides[index].layout = LAYOUTS.indexOf(e.target.value) === -1 ? "content" : e.target.value;
    applyLook();
    save();
  });

  $("#deck-theme").addEventListener("change", e => {
    if(!fileId || !deck) return;
    pendingLabel = "Change theme";
    deck.theme = THEMES[e.target.value] ? e.target.value : "crown";
    applyLook();
    applyMaster();
    save();
  });

  $("#slide-layout-all").addEventListener("click", () => {
    if(!fileId || !deck) return;
    const layout = deck.slides[index] ? deck.slides[index].layout : "content";
    pendingLabel = "Apply layout to all slides";
    deck.slides.forEach(s => { s.layout = layout; });
    applyLook();
    save();
    toast("Layout applied to all " + deck.slides.length + " slides");
  });

  $("#slide-master").addEventListener("click", () => {
    const panel = $("#master-panel");
    if(!panel) return;
    panel.hidden = !panel.hidden;
    if(!panel.hidden) paintMaster();
  });
  $("#master-close").addEventListener("click", () => {
    const panel = $("#master-panel");
    if(panel) panel.hidden = true;
  });
  $("#master-reset").addEventListener("click", () =>
    masterEdit(masterScope
      ? { bg: "", ink: "", font: "", title: null, body: null }
      : { bg: "", ink: "", font: "", title: 100, body: 100 }, "Reset master"));
  $("#master-scope").addEventListener("change", e => {
    masterScope = LAYOUTS.indexOf(e.target.value) === -1 ? "" : e.target.value;
    paintMaster();
  });
  $("#master-bg-on").addEventListener("change", e =>
    masterEdit({ bg: e.target.checked ? masterValues(masterScope || undefined).bg : "" }, "Master background"));
  $("#master-bg").addEventListener("input", e => masterEdit({ bg: e.target.value }, "Master background"));
  $("#master-ink-on").addEventListener("change", e =>
    masterEdit({ ink: e.target.checked ? masterValues(masterScope || undefined).ink : "" }, "Master text colour"));
  $("#master-ink").addEventListener("input", e => masterEdit({ ink: e.target.value }, "Master text colour"));
  $("#master-font").addEventListener("change", e => masterEdit({ font: e.target.value }, "Master font"));
  $("#master-title").addEventListener("input", e => masterEdit({ title: Number(e.target.value) }, "Master title size"));
  $("#master-body").addEventListener("input", e => masterEdit({ body: Number(e.target.value) }, "Master body size"));

  $("#slide-anim").addEventListener("change", e => {
    if(!fileId || !deck) return;
    pendingLabel = "Change slide animation";
    deck.slides[index].anim = ["fade", "rise", "zoom"].indexOf(e.target.value) === -1 ? "none" : e.target.value;
    save();
  });

  sBody.addEventListener("keydown", e => {
    if(e.key !== "Enter" || e.shiftKey) return;
    const sel = document.getSelection();
    if(!sel || !sel.rangeCount) return;
    e.preventDefault();
    const range = sel.getRangeAt(0);
    range.deleteContents();
    let line = "";
    if(range.startContainer.nodeType === 3){
      line = range.startContainer.textContent.slice(0, range.startOffset).split("\n").pop();
    }
    const insert = line.trim() === "" ? "\n" : "\n• ";
    const node = document.createTextNode(insert);
    range.insertNode(node);
    range.setStartAfter(node);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
    saveSoon();
  });

  /* --------------------------------------------------------- presenting */

  let buildSteps = [];

  function clearBuildMarks(){
    $$("#present-title, #present-body, #present-img, #present-images .si").forEach(el => {
      el.classList.remove("build-pending", "build-show");
      el.removeAttribute("data-buildfx");
    });
  }

  function presentTarget(key){
    if(key === "title") return $("#present-title");
    if(key === "body") return $("#present-body");
    if(key === "img") return $("#present-img");
    return $('#present-images .si[data-id="' + String(key).replace(/["']/g, "") + '"]');
  }

  function showPresent(){
    save();
    const s = deck.slides[index];
    if(!presentationStarted) presentationStarted = Date.now();
    if(!presenterOpen && window.desktop && window.desktop.presenter){
      presenterOpen = true;
      const request = window.desktop.presenter.open();
      if(request && request.catch) request.catch(() => { presenterOpen = false; });
    }
    const pTitle = $("#present-title");
    const pBody = $("#present-body");
    if(s.titleHtml) pTitle.innerHTML = s.titleHtml; else pTitle.textContent = s.title;
    if(s.bodyHtml) pBody.innerHTML = s.bodyHtml; else pBody.textContent = s.body;
    renderTexts(s, $("#present-texts"), false);
    const presentSlide = $("#present .slide");
    if(presentSlide) presentSlide.classList.toggle("has-texts", !!(s.texts && s.texts.length));
    renderImages(s, $("#present-images"), false);
    renderTables(s, $("#present-tables"), false);
    updateNumbers();

    const pImg = $("#present-img");
    if(s.img){
      pImg.src = s.img;
      pImg.hidden = false;
    } else {
      pImg.removeAttribute("src");
      pImg.hidden = true;
    }
    $("#present-count").textContent = (index + 1) + " / " + deck.slides.length;

    const card = $("#present .slide");
    card.style.borderTopColor = deck.accent;
    card.classList.remove("tr-fade", "tr-slide");
    applyLook();
    /* Remove and re-set the animation attribute so the same effect replays
       when moving between two slides that share it. */
    card.removeAttribute("data-anim");
    card.style.animation = "none";
    void card.offsetWidth;
    card.style.animation = "";
    if(s.anim && s.anim !== "none") card.dataset.anim = s.anim;
    if(deck.transition === "fade") card.classList.add("tr-fade");
    if(deck.transition === "slide") card.classList.add("tr-slide");
    present.classList.add("on");

    /* Element builds are revealed one click at a time, in the order the panel
       lists them (title, body, chart, images). Clear first so a previous
       slide's hidden elements do not stay hidden. */
    clearBuildMarks();
    buildSteps = buildTargets(s).filter(target => s.builds && s.builds[target.key]).map(target => ({
      key: target.key, el: presentTarget(target.key), fx: s.builds[target.key], shown: false
    })).filter(step => step.el);
    buildSteps.forEach(step => {
      step.el.classList.remove("build-show");
      step.el.removeAttribute("data-buildfx");
      step.el.classList.add("build-pending");
    });
    postPresentState();
  }

  function slidePayload(s){
    if(!s) return null;
    return {
      title: s.title || "", body: s.body || "",
      titleHtml: s.titleHtml || "", bodyHtml: s.bodyHtml || "",
      notes: s.notes || "", img: s.img || "",
      images: s.images || [], tables: s.tables || [], texts: s.texts || [],
      layout: s.layout || "content", builds: s.builds || {}
    };
  }

  function postPresentState(){
    if(!presentChannel || !deck || !present.classList.contains("on")) return;
    const s = deck.slides[index];
    presentChannel.postMessage({
      type: "state",
      deckName: deckName.value.trim() || "Slides",
      index: index,
      total: deck.slides.length,
      startedAt: presentationStarted,
      accent: deck.accent,
      numbers: !!deck.numbers,
      theme: masterValuesFor(s),
      slide: slidePayload(s),
      next: slidePayload(deck.slides[index + 1] || null),
      shownBuilds: buildSteps.filter(step => step.shown).map(step => step.key)
    });
  }

  function closePresent(){
    present.classList.remove("on");
    if(presentChannel) presentChannel.postMessage({ type: "closed" });
    if(window.desktop && window.desktop.presenter) window.desktop.presenter.close();
    presenterOpen = false;
    presentationStarted = 0;
  }

  function revealNextBuild(){
    const step = buildSteps.filter(entry => !entry.shown)[0];
    if(!step) return false;
    step.shown = true;
    step.el.classList.remove("build-pending");
    step.el.classList.add("build-show");
    step.el.dataset.buildfx = step.fx;
    postPresentState();
    return true;
  }

  function advancePresent(){
    if(revealNextBuild()) return;
    if(deck && index < deck.slides.length - 1){
      loadSlide(index + 1);
      showPresent();
    }
  }

  $("#slide-present").addEventListener("click", () => {
    if(!fileId) return;
    showPresent();
  });

  present.addEventListener("click", advancePresent);
  present.addEventListener("contextmenu", e => {
    e.preventDefault();
    closePresent();
  });

  document.addEventListener("keydown", e => {
    if(!present.classList.contains("on")) return;
    if(e.key === "Escape") closePresent();
    if(e.key === "ArrowRight" || e.key === " " || e.key === "PageDown"){
      e.preventDefault();
      advancePresent();
    }
    if(e.key === "ArrowLeft" || e.key === "PageUp"){
      e.preventDefault();
      if(index > 0){ loadSlide(index - 1); showPresent(); }
    }
  });

  if(presentChannel){
    presentChannel.onmessage = event => {
      const message = event.data || {};
      if(!present.classList.contains("on")) return;
      if(message.type === "ready" || message.type === "ask") postPresentState();
      else if(message.type === "next") advancePresent();
      else if(message.type === "prev"){
        if(index > 0){ loadSlide(index - 1); showPresent(); }
      } else if(message.type === "end" || message.type === "presenter-closed"){
        closePresent();
      }
    };
  }

  /* ------------------------------------------------------------ sorter */

  function renderSorter(){
    const grid = $("#sorter-grid");
    grid.innerHTML = "";
    deck.slides.forEach((s, i) => {
      const card = document.createElement("div");
      card.className = "sorter-card";
      card.style.borderTopColor = deck.accent;

      const n = document.createElement("div");
      n.className = "sn";
      n.textContent = "Slide " + (i + 1);

      const t = document.createElement("div");
      t.className = "st";
      t.textContent = s.title || "Untitled slide";

      const b = document.createElement("div");
      b.className = "sb";
      b.textContent = s.texts && s.texts.length
        ? s.texts.map(box => box.text).filter(Boolean).slice(0, 3).join("\n")
        : s.img ? "Chart slide" : (s.body || "").split("\n").slice(0, 3).join("\n");

      card.append(n, t, b);
      card.addEventListener("click", () => {
        loadSlide(i);
        sorter.classList.remove("on");
      });
      grid.appendChild(card);
    });
  }

  $("#slide-sorter").addEventListener("click", () => {
    if(!fileId) return;
    save();
    renderSorter();
    sorter.classList.add("on");
  });
  $("#sorter-close").addEventListener("click", () => sorter.classList.remove("on"));
  sorter.addEventListener("click", e => { if(e.target === sorter) sorter.classList.remove("on"); });

  /* ------------------------------------------------------------ export */

  $("#slide-export").addEventListener("click", () => {
    if(!fileId) return;
    save();
    const slides = deck.slides.map(s => ({
      title: s.title, body: s.body,
      titleHtml: s.titleHtml || "", bodyHtml: s.bodyHtml || "",
      img: s.img || "", images: s.images || [], texts: s.texts || []
    }));
    const theme = masterValues();
    const html = "<!doctype html><html><head><meta charset='utf-8'><title>" + escapeHtml(deckName.value.trim() || "Slides") + "</title>" +
      "<style>body{margin:0;background:#0b0e16;font-family:system-ui,-apple-system,'Segoe UI',Arial,sans-serif;color:#1d2330}" +
      ".slide{position:absolute;inset:0;display:none;align-items:center;justify-content:center;padding:4vmin}" +
      ".slide.on{display:flex}" +
      ".card{background:" + theme.bg + ";color:" + theme.ink + ";font-family:" + (theme.family || "system-ui,-apple-system,'Segoe UI',Arial,sans-serif") + ";width:min(1200px,100%);aspect-ratio:16/9;border-radius:6px;border-top:8px solid " + deck.accent + ";padding:6% 7%;display:flex;flex-direction:column;gap:2vmin;box-sizing:border-box;container-type:size}" +
      "h1{font-size:calc(clamp(24px,4.4vw,54px)*" + (theme.title / 100) + ");margin:0;line-height:1.15;white-space:pre-wrap;color:" + theme.ink + "}" +
      ".b{font-size:calc(clamp(15px,2.1vw,25px)*" + (theme.body / 100) + ");line-height:1.6;white-space:pre-wrap;color:" + theme.muted + ";flex:1;margin-top:2vmin}" +
      ".im{max-height:42%;max-width:100%;align-self:center;object-fit:contain}" +
      ".n{position:fixed;left:0;right:0;bottom:12px;text-align:center;color:#7d8698;font-size:12px}" +
      "</style></head><body><div id='root'></div><div class='n'></div>" +
      "<script>var slides=" + JSON.stringify(slides) + ",i=0,root=document.getElementById('root'),note=document.querySelector('.n');\n" +
      "function draw(){root.innerHTML='';slides.forEach(function(s,k){var d=document.createElement('div');d.className='slide'+(k===i?' on':'');" +
      "var c=document.createElement('div');c.className='card';c.style.position='relative';if(s.texts&&s.texts.length){c.style.padding='0';c.style.borderTop='0';c.style.display='block';}" +
      "(s.images||[]).forEach(function(p){var im=document.createElement('img');im.src=p.src;im.style.cssText='position:absolute;object-fit:contain;left:'+p.x+'%;top:'+p.y+'%;width:'+p.w+'%;height:'+p.h+'%';c.appendChild(im);});" +
      "(s.texts||[]).forEach(function(t){var d=document.createElement('div');d.style.cssText='position:absolute;left:'+t.x+'%;top:'+t.y+'%;width:'+t.w+'%;height:'+t.h+'%;font-size:'+t.size+'cqh;line-height:1.15;white-space:pre-wrap;color:'+t.color+';text-align:'+t.align+';font-weight:'+(t.bold?'700':'400')+';font-style:'+(t.italic?'italic':'normal');d.innerHTML=t.html||'';c.appendChild(d);});" +
      "if(!(s.texts&&s.texts.length)){" +
      "var h=document.createElement('h1');h.style.position='relative';h.innerHTML=s.titleHtml||s.title.replace(/[&<>]/g,function(x){return{'&':'&amp;','<':'&lt;','>':'&gt;'}[x];});c.appendChild(h);" +
      "if(s.img){var im=document.createElement('img');im.className='im';im.src=s.img;c.appendChild(im);}" +
      "var b=document.createElement('div');b.className='b';b.style.position='relative';b.innerHTML=s.bodyHtml||s.body.replace(/[&<>]/g,function(x){return{'&':'&amp;','<':'&lt;','>':'&gt;'}[x];});c.appendChild(b);}" +
      "d.appendChild(c);root.appendChild(d);});note.textContent=(i+1)+' / '+slides.length+'  ·  arrow keys';}\n" +
      "document.addEventListener('keydown',function(e){if(e.key==='ArrowRight'||e.key===' ')i=Math.min(slides.length-1,i+1);" +
      "if(e.key==='ArrowLeft')i=Math.max(0,i-1);draw();});\n" +
      "document.addEventListener('click',function(e){if(e.clientX>innerWidth/2)i=Math.min(slides.length-1,i+1);else i=Math.max(0,i-1);draw();});draw();\n" +
      "</scr" + "ipt></body></html>";
    download((deckName.value.trim() || "slides") + ".html", html, "text/html;charset=utf-8");
  });

  /* ------------------------------------------------------------ PDF */

  function tablePrint(t, theme){
    const head = readableInk(deck.accent, "#f7f4ff");
    const headCell = "background:" + deck.accent + ";color:" + head + ";font-weight:700;";
    const rows = [];
    for(let r = 0; r < t.rows; r++){
      const cells = [];
      for(let c = 0; c < t.cols; c++){
        const style = "border:1px solid " + theme.muted + ";padding:3pt 4pt;vertical-align:top;" +
          (t.header && r === 0 ? headCell : "color:" + theme.ink + ";");
        cells.push('<td style="' + style + '">' + escapeHtml(t.cells[r][c] || "") + "</td>");
      }
      rows.push("<tr>" + cells.join("") + "</tr>");
    }
    return '<div style="position:absolute;left:' + t.x + '%;top:' + t.y + '%;width:' + t.w +
      '%;height:' + t.h + '%;z-index:2"><table style="width:100%;height:100%;border-collapse:collapse;' +
      'table-layout:fixed;font-size:10pt">' + rows.join("") + "</table></div>";
  }

  function slidePrint(s, i){
    const theme = masterValuesFor(s);
    const family = theme.family || "Georgia, serif";
    const hasTexts = !!(s.texts && s.texts.length);
    const images = (s.images || []).map(im =>
      '<div style="position:absolute;left:' + im.x + '%;top:' + im.y + '%;width:' + im.w + '%;height:' + im.h +
      '%"><img src="' + im.src + '" style="width:100%;height:100%;object-fit:contain"></div>').join("");
    const freeText = hasTexts ? s.texts.map(box => {
      const size = (box.size || 1.5) / 100 * 540;
      return '<div style="position:absolute;left:' + box.x + '%;top:' + box.y + '%;width:' + box.w +
        '%;height:' + box.h + '%;font:' + (box.bold ? "700 " : "") + (box.italic ? "italic " : "") +
        size.toFixed(2) + 'pt/1.15 ' + (box.font ? '"' + String(box.font).replace(/["<>]/g, "") + '", ' : "") +
        family + ';color:' + box.color + ';text-align:' + box.align +
        ';white-space:pre-wrap;overflow:visible;z-index:2">' + (box.html || escapeHtml(box.text)) + "</div>";
    }).join("") : "";
    const chart = s.img
      ? '<img src="' + s.img + '" style="max-height:38%;max-width:100%;align-self:center;object-fit:contain">'
      : "";
    const tables = (s.tables || []).map(t => tablePrint(t, theme)).join("");
    const furniture = hasTexts ? "" :
      '<div style="position:relative;z-index:1;font:700 ' + (26 * theme.title / 100) + 'pt ' + family + ';line-height:1.2">' +
      (s.titleHtml || escapeHtml(s.title)) + "</div>" + chart +
      '<div style="position:relative;z-index:1;font:' + (14 * theme.body / 100) + 'pt/1.55 ' +
      (theme.family || "system-ui,-apple-system,Segoe UI,Arial,sans-serif") + ';' +
      'white-space:pre-wrap;color:' + theme.muted + ';flex:1">' + (s.bodyHtml || escapeHtml(s.body)) + "</div>";
    return '<section style="position:relative;width:13.333in;height:7.5in;box-sizing:border-box;overflow:hidden;' +
      'background:' + theme.bg + ';color:' + theme.ink + ';' +
      (hasTexts ? "padding:0;" : "padding:0.45in 0.65in;display:flex;flex-direction:column;gap:0.14in;border-top:0.07in solid " + deck.accent + ";") +
      '">' + images + tables + freeText + furniture +
      (deck.numbers ? '<div style="position:absolute;right:0.4in;bottom:0.25in;font:9pt Arial;color:' +
        theme.muted + '">' + (i + 1) + " / " + deck.slides.length + "</div>" : "") +
      "</section>";
  }

  $("#slide-export-pptx").addEventListener("click", () => {
    if(!fileId || !deck) return;
    save();
    const name = deckName.value.trim() || "Slides";
    const macros = !!(vba && vba.data);
    toast("Building the PowerPoint deck…");
    App.pptx.build(deck, { name: name, theme: THEMES[deck.theme] || THEMES.crown,
      accent: deck.accent, numbers: !!deck.numbers, master: masterValues(),
      transition: deck.transition, vba: vba,
      masters: deck.slides.map(s => masterValuesFor(s)) }).then(bytes => {
      download(name + (macros ? ".pptm" : ".pptx"), bytes,
        macros ? "application/vnd.ms-powerpoint.presentation.macroEnabled.12" :
          "application/vnd.openxmlformats-officedocument.presentationml.presentation");
      toast(macros
        ? "PowerPoint deck exported — VBA project attached, never run"
        : "PowerPoint deck exported");
    }).catch(() => toast("That deck could not be written as PowerPoint."));
  });

  /* OpenDocument decks keep the slide text, notes, pictures and tables. The
     flat form is one XML file for tools that prefer it. */
  function exportDeck(ext, type, label){
    if(!fileId || !deck) return;
    save();
    const writers = App.formats && App.formats.writers;
    if(!writers) return toast("The deck writer is not ready in this build.");
    const look = masterValues();
    try {
      const output = writers[ext](deck, {
        theme: { bg: look.bg, ink: look.ink, muted: look.muted || look.ink },
        accent: deck.accent
      });
      download((deckName.value.trim() || "slides") + "." + ext, output, type);
      toast(label + " exported");
    } catch(error){
      toast("That deck could not be written as " + label + ".");
    }
  }

  $("#slide-export-odp").addEventListener("click", () =>
    exportDeck("odp", "application/vnd.oasis.opendocument.presentation", "OpenDocument presentation"));
  $("#slide-export-fodp").addEventListener("click", () =>
    exportDeck("fodp", "application/vnd.oasis.opendocument.presentation-flat-xml", "Flat OpenDocument presentation"));

  $("#slide-export-pdf").addEventListener("click", () => {
    if(!fileId) return;
    save();
    const html = "<!doctype html><html><head><meta charset='utf-8'><title>" +
      escapeHtml(deckName.value.trim() || "Slides") + "</title><style>" +
      "@page{size:13.333in 7.5in;margin:0}body{margin:0}section+section{page-break-before:always}" +
      "img{max-width:100%}ul{margin:0;padding-left:1.2em}</style></head><body>" +
      deck.slides.map(slidePrint).join("") + "</body></html>";
    App.pdf.export({ html: html, name: deckName.value.trim() || "Slides", landscape: true,
      margins: { top: 0, bottom: 0, left: 0, right: 0 } });
  });

  /* ------------------------------------------------------------ wiring */

  $("#slides-new").addEventListener("click", newDeck);

  $("#slides-back").addEventListener("click", () => {
    save();
    fileId = null;
    deck = null;
    vba = null;
    store.del("open.deck");
    setMode(false);
  });

  window.addEventListener("beforeunload", save);

  App.apps.slides = {
    open,
    addSlide,
    createWith,
    active(){ return fileId; },
    show(){ if(!fileId) setMode(false); },
    commit(){ save(); },
    images(){ return deck && deck.slides[index] ? (deck.slides[index].images || []).length : 0; },
    hasMacros(){ return !!(vba && vba.data); },
    tables(){ return deck && deck.slides[index] ? (deck.slides[index].tables || []).length : 0; },
    importPptxResponse,
    present(){ if(fileId) showPresent(); },
    stopPresent(){ closePresent(); },
    buildPptx(){
      if(!deck) return null;
      save();
      return App.pptx.build(deck, {
        name: deckName.value.trim() || "Slides", theme: THEMES[deck.theme] || THEMES.crown,
        accent: deck.accent, numbers: !!deck.numbers, master: masterValues(),
        transition: deck.transition, vba: vba,
        masters: deck.slides.map(s => masterValuesFor(s))
      });
    },
    refresh(){ if(!fileId) setMode(false); },
    setLayout(name){
      if(!fileId || !deck) return null;
      deck.slides[index].layout = LAYOUTS.indexOf(name) === -1 ? "content" : name;
      applyLook();
      save();
      return deck.slides[index].layout;
    },
    setTheme(name){
      if(!fileId || !deck) return null;
      deck.theme = THEMES[name] ? name : "crown";
      applyLook();
      applyMaster();
      save();
      return deck.theme;
    }
  };

  /* A .pptx handed to the app by the shell opens as a new deck. */
  if(window.desktop && window.desktop.onOpenAssociated){
    window.desktop.onOpenAssociated(payload => {
      if(!payload || !/\.(pptx|pptm|potx|potm|ppsx|ppsm)$/i.test(payload.ext || "")) return;
      if(!payload.ok){ if(payload.error) toast(payload.error); return; }
      importPptxResponse(payload);
    });
  }

  const last = store.get("open.deck", null);
  if(last && files.get(last)) open(last);
  else setMode(false);
})();
