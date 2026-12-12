window.App = (function(){
  "use strict";

  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const KEY = k => "quartet." + k;

  /* One window holds every program behind the rail's tab strip, so switching
     tabs never opens another window. */
  const DESKTOP = !!(window.desktop && window.desktop.isDesktop);
  const APP_LABELS = { docs: "Docs", sheets: "Sheets", slides: "Slides", photos: "Photos", connect: "Connectors" };

  /* ------------------------------------------------------------ storage */

  let warnedFull = false;

  function toast(message){
    const el = $("#toast");
    if(!el) return;
    el.textContent = message;
    el.classList.add("on");
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove("on"), 2400);
  }

  function storageFull(){
    if(warnedFull) return;
    warnedFull = true;
    toast("This browser's storage is full — export what you need before going further.");
  }

  const store = {
    get(k, fallback){
      try {
        const v = localStorage.getItem(KEY(k));
        return v == null ? fallback : JSON.parse(v);
      } catch(e){ return fallback; }
    },
    set(k, v){
      try {
        localStorage.setItem(KEY(k), JSON.stringify(v));
        warnedFull = false;   /* a later fill deserves its own warning */
        return true;
      }
      catch(e){ storageFull(); return false; }
    },
    del(k){
      try { localStorage.removeItem(KEY(k)); } catch(e){}
    }
  };

  /* ------------------------------------------------------------ helpers */

  function escapeHtml(s){
    return String(s).replace(/[&<>"]/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;" }[c]));
  }

  /* A glyph button needs a name of its own: title is only a tooltip. */
  function labelIconButtons(){
    $$("button[title]").forEach(b => {
      if(b.getAttribute("aria-label")) return;
      const text = (b.textContent || "").trim();
      if(!/[A-Za-z0-9]/.test(text)) b.setAttribute("aria-label", b.title);
    });
  }

  function relTime(ts){
    const d = Date.now() - (ts || 0);
    if(!ts) return "never";
    if(d < 60000) return "just now";
    const m = Math.round(d / 60000);
    if(m < 60) return m + (m === 1 ? " minute ago" : " minutes ago");
    const h = Math.round(m / 60);
    if(h < 24) return h + (h === 1 ? " hour ago" : " hours ago");
    const days = Math.round(h / 24);
    if(days < 7) return days + (days === 1 ? " day ago" : " days ago");
    return new Date(ts).toLocaleDateString(undefined, { month:"short", day:"numeric",
      year: (Date.now() - ts) > 3.15e10 ? "numeric" : undefined });
  }

  function debounce(fn, ms){
    let t = null;
    return function(){
      const args = arguments, self = this;
      clearTimeout(t);
      t = setTimeout(() => fn.apply(self, args), ms);
    };
  }

  /* The saved indicator tells the truth. `store.set` returns false when the
     write was refused (usually a full store), and then the indicator stays on
     "Not saved" instead of flashing "Saved" over a change that is only in
     memory. Clicking it retries once space has been freed. */
  function flash(el, ok){
    if(!el) return;
    clearTimeout(el._t);
    if(ok === false){
      el.textContent = "Not saved — storage full";
      el.classList.add("save-failed");
      el.title = "This change is only in memory. Export the file or back up now, then click here to try again.";
      if(el._retry && !el.onclick) el.onclick = () => el._retry();
      return;
    }
    el.classList.remove("save-failed");
    el.removeAttribute("title");
    el.onclick = null;
    el.textContent = "Saving…";
    el._t = setTimeout(() => { el.textContent = "Saved"; }, 420);
  }

  function download(name, text, type){
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: type || "text/plain;charset=utf-8" }));
    a.download = String(name).replace(/[\\/:*?"<>|]+/g, "-");
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  function downloadDataUrl(name, url){
    const a = document.createElement("a");
    a.href = url;
    a.download = String(name).replace(/[\\/:*?"<>|]+/g, "-");
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function readFile(file, as){
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      if(as === "dataurl") r.readAsDataURL(file);
      else r.readAsText(file);
    });
  }

  /* ------------------------------------------------------------- files */
  /* Every document/workbook/deck is its own localStorage entry, listed in
     one index. Saving a file never rewrites the others.                  */

  const KINDS = {
    doc:   { label:"Document", plural:"Documents", app:"docs",   icon:"W", color:"#2b579a" },
    sheet: { label:"Workbook", plural:"Workbooks", app:"sheets", icon:"X", color:"#217346" },
    deck:  { label:"Deck",     plural:"Decks",     app:"slides", icon:"P", color:"#c43e1c" }
  };

  const fileKey = id => "file." + id;
  const uid = () => "f" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  function readIndex(){
    const v = store.get("files", null);
    return Array.isArray(v) ? v : [];
  }
  function writeIndex(list){ return store.set("files", list); }

  /* ------------------------------------------------------------ history */
  /* One undo stack per scope. "sheets" and "slides" hold snapshot closures;
     "files" holds index-level actions (new, delete, rename). A scope is only
     touched when the action belongs to it, so undoing a cell edit never
     rewinds a file you deleted an hour ago. */

  const history = (function(){
    const LIMIT = { sheets: 80, slides: 80, photos: 40, files: 40 };
    const stacks = {};
    let suspended = false;

    function stack(scope){
      if(!stacks[scope]) stacks[scope] = { undo: [], redo: [] };
      return stacks[scope];
    }
    function push(scope, entry){
      if(suspended) return;
      const s = stack(scope);
      s.undo.push(entry);
      /* Photos keeps one scope per open document ("photos" then "photos-<id>"),
         so the limit is looked up by prefix. */
      const max = LIMIT[scope] || LIMIT[String(scope).split("-")[0]] || 50;
      if(s.undo.length > max) s.undo.shift();
      s.redo.length = 0;
    }
    function undo(scope){
      const s = stack(scope);
      const entry = s.undo.pop();
      if(!entry) return null;
      try { entry.undo(); } catch(e){ s.undo.push(entry); return null; }
      s.redo.push(entry);
      return entry.label;
    }
    function redo(scope){
      const s = stack(scope);
      const entry = s.redo.pop();
      if(!entry) return null;
      try { entry.redo(); } catch(e){ s.redo.push(entry); return null; }
      s.undo.push(entry);
      return entry.label;
    }
    function canUndo(scope){ return stack(scope).undo.length > 0; }
    function canRedo(scope){ return stack(scope).redo.length > 0; }
    function clear(scope){
      if(scope){ stacks[scope] = { undo: [], redo: [] }; return; }
      Object.keys(stacks).forEach(k => { stacks[k] = { undo: [], redo: [] }; });
    }
    function suspend(){ suspended = true; }
    function resume(){ suspended = false; }
    return { push, undo, redo, canUndo, canRedo, clear, suspend, resume };
  })();

  function rawPut(meta, data){
    writeIndex(readIndex().filter(f => f.id !== meta.id).concat([meta]));
    store.set(fileKey(meta.id), data);
  }

  function rawDrop(id){
    writeIndex(readIndex().filter(f => f.id !== id));
    store.del(fileKey(id));
  }

  function rawRename(id, name){
    const idx = readIndex();
    const m = idx.filter(f => f.id === id)[0];
    if(!m) return;
    m.name = name;
    m.updatedAt = Date.now();
    const data = store.get(fileKey(id), null);
    if(data){ data.name = name; store.set(fileKey(id), data); }
    writeIndex(idx);
  }

  const Files = {
    KINDS,

    all(){ return readIndex(); },

    list(kind, query){
      let out = readIndex().filter(f => !kind || f.kind === kind);
      if(query){
        const q = String(query).toLowerCase();
        out = out.filter(f => f.name.toLowerCase().indexOf(q) !== -1);
      }
      return out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    },

    meta(id){ return readIndex().filter(f => f.id === id)[0] || null; },

    get(id){
      const m = this.meta(id);
      if(!m) return null;
      const data = store.get(fileKey(id), null);
      if(!data) return null;
      return Object.assign({}, data, { id: m.id, kind: m.kind, name: m.name });
    },

    create(kind, name, data){
      const now = Date.now();
      const meta = {
        id: uid(),
        kind,
        name: name || "Untitled " + KINDS[kind].label.toLowerCase(),
        createdAt: now,
        updatedAt: now
      };
      const payload = Object.assign({}, data || {}, { name: meta.name });
      writeIndex(readIndex().concat([meta]));
      store.set(fileKey(meta.id), payload);
      history.push("files", {
        label: "New " + KINDS[kind].label.toLowerCase(),
        undo(){ rawDrop(meta.id); },
        redo(){ rawPut(meta, payload); }
      });
      return meta;
    },

    save(id, data, name){
      const idx = readIndex();
      const m = idx.filter(f => f.id === id)[0];
      if(!m) return false;
      if(name != null) m.name = name;
      m.updatedAt = Date.now();
      const payload = name != null ? Object.assign({}, data, { name }) : data;
      /* Both writes must land before the save counts: an index that says
         "updated now" over stale content is the same lie as a "Saved" flash. */
      const ok = store.set(fileKey(id), payload) && writeIndex(idx);
      if(ok) Versions.maybe(id, payload);
      return ok;
    },

    rename(id, name){
      const m = this.meta(id);
      if(!m || !name || name === m.name) return;
      const before = m.name;
      rawRename(id, name);
      history.push("files", {
        label: "Rename “" + name + "”",
        undo(){ rawRename(id, before); },
        redo(){ rawRename(id, name); }
      });
    },

    duplicate(id){
      const m = this.meta(id);
      if(!m) return null;
      const data = this.get(id);
      if(!data) return null;
      const copy = JSON.parse(JSON.stringify(data));
      delete copy.id;
      delete copy.kind;
      return this.create(m.kind, m.name.replace(/\s+copy( \d+)?$/i, "") + " copy", copy);
    },

    remove(id){
      const meta = this.meta(id);
      const data = store.get(fileKey(id), null);
      rawDrop(id);
      if(!meta) return;
      history.push("files", {
        label: "Delete “" + meta.name + "”",
        undo(){ rawPut(meta, data); },
        redo(){ rawDrop(id); }
      });
    }
  };

  /* ------------------------------------------------- version snapshots */
  /* localStorage holds the live document; the shell keeps up to ten dated
     copies in <profile>\versions\<id>\, at most one every five minutes, so a
     bad edit or a corrupted save has something to go back to. */

  const versionClock = {};
  const VERSION_EVERY = 5 * 60 * 1000;

  const Versions = {
    api(){ return window.desktop && window.desktop.versions ? window.desktop.versions : null; },

    maybe(id, data){
      const api = this.api();
      if(!api || !id) return;
      const now = Date.now();
      if(versionClock[id] && now - versionClock[id] < VERSION_EVERY) return;
      versionClock[id] = now;
      try {
        api.save(id, JSON.parse(JSON.stringify(data))).catch(() => {});
      } catch(e){ /* a snapshot is a bonus, never a failure path */ }
    },

    list(id){
      const api = this.api();
      return api ? api.list(id).catch(() => []) : Promise.resolve([]);
    },

    read(id, name){
      const api = this.api();
      return api ? api.read(id, name) : Promise.reject(new Error("no versions"));
    },

    restore(id, name){
      return this.read(id, name).then(text => {
        const data = JSON.parse(text);
        const meta = Files.meta(id);
        if(!meta) throw new Error("missing");
        store.set(fileKey(id), Object.assign({}, data, { name: meta.name }));
        history.clear();
        toast("Restored the version from " + new Date(Number(name.replace(".json", ""))).toLocaleString());
        setTimeout(() => location.reload(), 500);
      });
    }
  };

  /* ------------------------------------------------ single-file bundles */
  /* A .quartet.json is one document, workbook or deck with its metadata. It
     is how a file leaves this machine without taking the whole backup. */

  function bundleExport(id){
    const meta = Files.meta(id);
    const data = Files.get(id);
    if(!meta || !data) return toast("Open a file first.");
    const payload = Object.assign({}, data);
    delete payload.id;
    delete payload.kind;
    download(meta.name.replace(/[\\/:*?"<>|]+/g, "-") + ".quartet.json",
      JSON.stringify({ app: "quartet-file", version: 1, meta: { kind: meta.kind, name: meta.name }, data: payload }, null, 2),
      "application/json");
    toast("Exported " + meta.name);
  }

  function bundleImport(file){
    if(!file) return;
    readFile(file).then(text => {
      let payload = null;
      try { payload = JSON.parse(text); } catch(e){}
      if(!payload || payload.app !== "quartet-file" || !payload.meta || !KINDS[payload.meta.kind]){
        toast("That isn't a Quartet file.");
        return;
      }
      const name = String(payload.meta.name || "Imported file").slice(0, 80);
      const meta = Files.create(payload.meta.kind, name, payload.data || {});
      const app = KINDS[payload.meta.kind].app;
      toast("Opened " + name);
      setTimeout(() => BridgeOpen(meta.id), 40);
      return app;
    }).catch(() => toast("That file could not be read."));
  }

  function BridgeOpen(id){
    if(window.App && window.App.Bridge) window.App.Bridge.openFile(id);
  }

  /* ------------------------------------------------------- PDF printing */

  const pdf = {
    export(opts){
      const o = opts || {};
      const api = window.desktop && window.desktop.pdf ? window.desktop.pdf : null;
      if(!api || !o.html){
        toast("PDF export needs the desktop app.");
        return Promise.resolve(false);
      }
      return api.save({
        html: o.html,
        name: o.name || "Quartet document",
        landscape: !!o.landscape,
        pageSize: o.pageSize || "A4",
        margins: o.margins,
        header: o.header || "",
        footer: o.footer || "",
        numbers: !!o.numbers
      }).then(res => {
        if(res && res.ok){
          toast("PDF saved");
          return true;
        }
        if(!res || !res.canceled) toast((res && res.error) || "The PDF could not be written.");
        return false;
      }).catch(() => { toast("The PDF could not be written."); return false; });
    }
  };

  /* --------------------------------------------------- search all files */
  /* One index over every stored payload. Documents match on their text,
     workbooks on every cell, decks on titles, bullets and notes. */

  function plainText(html){
    const box = document.createElement("div");
    box.innerHTML = html || "";
    return box.textContent || "";
  }

  function payloadText(meta, data){
    if(!data) return "";
    if(meta.kind === "doc") return plainText(data.html);
    if(meta.kind === "sheet"){
      return (data.tabs || []).map(t => Object.keys(t.cells || {}).map(k => t.cells[k]).join(" ")).join(" ");
    }
    if(meta.kind === "deck"){
      return (data.slides || []).map(s => [s.title, s.body, s.notes].join(" ")).join(" ");
    }
    return "";
  }

  function searchAll(query){
    const q = String(query || "").trim().toLowerCase();
    if(!q) return [];
    const out = [];
    readIndex().forEach(meta => {
      if(out.length >= 60) return;
      const text = payloadText(meta, store.get(fileKey(meta.id), null));
      if(!text) return;
      const at = text.toLowerCase().indexOf(q);
      if(at === -1) return;
      const from = Math.max(0, at - 46);
      const snippet = (from ? "…" : "") + text.slice(from, at + q.length + 80).replace(/\s+/g, " ").trim() + "…";
      out.push({ meta, snippet });
    });
    return out;
  }

  const gsearchEl = $("#gsearch");
  const gsearchInput = $("#gsearch-input");
  const gsearchList = $("#gsearch-list");

  function closeGlobalSearch(){
    if(!gsearchEl || gsearchEl.hidden) return;
    gsearchEl.hidden = true;
    if(gsearchInput) gsearchInput.value = "";
  }

  function paintGlobalSearch(){
    if(!gsearchList || !gsearchInput) return;
    const query = gsearchInput.value;
    const hits = searchAll(query);
    gsearchList.innerHTML = "";
    if(!query.trim()){
      const p = document.createElement("p");
      p.className = "palette-empty";
      p.textContent = "Type to search every file in this profile.";
      gsearchList.appendChild(p);
      return;
    }
    if(!hits.length){
      const p = document.createElement("p");
      p.className = "palette-empty";
      p.textContent = "No file contains “" + query + "”.";
      gsearchList.appendChild(p);
      return;
    }
    hits.forEach(hit => {
      const b = document.createElement("button");
      b.className = "palette-item gs-hit";
      const label = document.createElement("span");
      label.textContent = hit.meta.name;
      const kind = document.createElement("span");
      kind.className = "pi-hint";
      kind.textContent = KINDS[hit.meta.kind].label;
      const snippet = document.createElement("small");
      snippet.textContent = hit.snippet;
      b.append(label, kind, snippet);
      b.addEventListener("click", () => {
        closeGlobalSearch();
        /* openFile switches to the right tab and opens the file; calling goTo
           first would open it twice. */
        BridgeOpen(hit.meta.id);
      });
      gsearchList.appendChild(b);
    });
  }

  function openGlobalSearch(){
    if(!gsearchEl) return;
    gsearchEl.hidden = false;
    paintGlobalSearch();
    if(gsearchInput){ gsearchInput.value = ""; gsearchInput.focus(); }
  }

  const gsearchBtn = $("#global-search");
  if(gsearchBtn) gsearchBtn.addEventListener("click", openGlobalSearch);

  if(gsearchInput){
    gsearchInput.addEventListener("input", paintGlobalSearch);
    gsearchInput.addEventListener("keydown", e => {
      if(e.key === "Escape"){ e.preventDefault(); closeGlobalSearch(); }
      if(e.key === "Enter"){
        e.preventDefault();
        const first = gsearchList ? gsearchList.querySelector("button") : null;
        if(first) first.click();
      }
    });
  }
  if(gsearchEl) gsearchEl.addEventListener("mousedown", e => { if(e.target === gsearchEl) closeGlobalSearch(); });

  document.addEventListener("keydown", e => {
    if(!(e.ctrlKey || e.metaKey) || e.altKey || !e.shiftKey) return;
    if(String(e.key).toLowerCase() !== "f") return;
    e.preventDefault();
    openGlobalSearch();
  });

  function openVersionsForActive(){
    const view = $(".view.active");
    const name = view ? view.id.replace("view-", "") : "";
    const api = apps[name];
    const id = api && api.active ? api.active() : null;
    if(!id) return toast("Open a file first.");
    const list = Versions.list(id).then(items => {
      if(!items.length){
        toast("No saved versions yet — one is written five minutes after the first edit.");
        return;
      }
      const body = document.createElement("div");
      body.className = "bs-auto";
      items.forEach(item => {
        const row = document.createElement("button");
        row.className = "bs-item";
        const label = document.createElement("strong");
        label.textContent = new Date(Number(item.name.replace(".json", ""))).toLocaleString();
        const size = document.createElement("span");
        size.textContent = Math.max(1, Math.round(item.size / 1024)) + " KB · restore";
        row.append(label, size);
        row.addEventListener("click", () => {
          confirm({ title: "Restore this version?",
            body: "The open file will be replaced by the version saved at " +
              new Date(Number(item.name.replace(".json", ""))).toLocaleString() + ".",
            ok: "Restore" }).then(yes => {
            if(!yes) return;
            document.querySelectorAll(".modal-wrap").forEach(el => el.remove());
            Versions.restore(id, item.name).catch(() => toast("That version could not be read."));
          });
        });
        body.appendChild(row);
      });
      modal({ title: "Version history", body, actions: [{ label: "Close" }] });
    });
    return list;
  }

  /* ---------------------------------------------------------- migration */

  function legacy(key){
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch(e){ return null; }
  }

  function migrate(){
    if(store.get("migrated", 0) === 2) return;
    App.Migration.migrateLegacy(legacy, (kind, name, data) => Files.create(kind, name, data));
    store.set("migrated", 2);
  }

  /* -------------------------------------------------------------- modals */

  function modal(opts){
    return new Promise(resolve => {
      const opener = document.activeElement;
      const wrap = document.createElement("div");
      wrap.className = "modal-wrap";
      wrap.innerHTML =
        '<div class="modal" role="dialog" aria-modal="true">' +
          '<div class="modal-head"><strong></strong><button class="modal-x" aria-label="Close">✕</button></div>' +
          '<div class="modal-body"></div>' +
          '<div class="modal-foot"></div>' +
        '</div>';
      const dialog = wrap.querySelector(".modal");
      dialog.setAttribute("aria-label", opts.title || "Dialog");
      wrap.querySelector("strong").textContent = opts.title || "";
      const body = wrap.querySelector(".modal-body");
      if(typeof opts.body === "string") body.innerHTML = opts.body;
      else if(opts.body) body.appendChild(opts.body);

      const foot = wrap.querySelector(".modal-foot");
      let closed = false;
      function close(value){
        if(closed) return;
        closed = true;
        document.removeEventListener("keydown", onKey, true);
        wrap.remove();
        if(opener && opener.focus && document.contains(opener)) opener.focus();
        resolve(value);
      }
      function tabbables(){
        return $$("button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])", wrap)
          .filter(el => !el.disabled && el.offsetParent !== null);
      }
      function onKey(e){
        if(e.key === "Escape"){ e.stopPropagation(); close(null); return; }
        if(e.key !== "Tab") return;
        const list = tabbables();
        if(!list.length){ e.preventDefault(); return; }
        const first = list[0], last = list[list.length - 1];
        const active = document.activeElement;
        if(e.shiftKey){
          if(active === first || !wrap.contains(active)){ e.preventDefault(); last.focus(); }
        } else if(active === last || !wrap.contains(active)){
          e.preventDefault(); first.focus();
        }
      }
      (opts.actions || [{ label:"Close" }]).forEach(a => {
        const b = document.createElement("button");
        b.className = "tb" + (a.primary ? " primary" : "");
        b.textContent = a.label;
        b.addEventListener("click", () => {
          close(a.getValue ? a.getValue() : (a.value === undefined ? null : a.value));
        });
        foot.appendChild(b);
      });
      wrap.querySelector(".modal-x").addEventListener("click", () => close(null));
      wrap.addEventListener("mousedown", e => { if(e.target === wrap) close(null); });
      document.addEventListener("keydown", onKey, true);
      document.body.appendChild(wrap);
      const first = wrap.querySelector(".modal-body input, .modal-body select, .modal-foot .tb.primary");
      if(first) setTimeout(() => first.focus(), 30);
      if(first && first.tagName === "INPUT" && first.type !== "color") first.select();
    });
  }

  function ask(opts){
    const field = document.createElement("div");
    field.className = "field";
    const label = document.createElement("label");
    label.textContent = opts.label || "Name";
    const input = document.createElement("input");
    input.value = opts.value || "";
    input.placeholder = opts.placeholder || "";
    field.append(label, input);
    input.addEventListener("keydown", e => {
      if(e.key === "Enter"){
        e.preventDefault();
        const okBtn = document.querySelector(".modal-foot .tb.primary");
        if(okBtn) okBtn.click();
      }
    });
    return modal({
      title: opts.title,
      body: field,
      actions: [
        { label: "Cancel" },
        { label: opts.ok || "Save", primary: true, getValue: () => input.value.trim() || null }
      ]
    });
  }

  function confirm(opts){
    return modal({
      title: opts.title,
      body: "<p>" + (opts.body || "") + "</p>",
      actions: [
        { label: "Cancel", value: false },
        { label: opts.ok || "Delete", primary: true, value: true }
      ]
    }).then(v => v === true);
  }

  function pick(opts){
    const field = document.createElement("div");
    field.className = "field";
    const label = document.createElement("label");
    label.textContent = opts.label || "Choose";
    const select = document.createElement("select");
    (opts.options || []).forEach(o => {
      const opt = document.createElement("option");
      opt.value = o.value;
      opt.textContent = o.label;
      select.appendChild(opt);
    });
    field.append(label, select);
    return modal({
      title: opts.title,
      body: field,
      actions: [
        { label: "Cancel" },
        { label: opts.ok || "Open", primary: true, getValue: () => select.value }
      ]
    });
  }

  const ui = { modal, ask, confirm, pick };

  /* --------------------------------------------------------------- theme */

  const THEMES = ["light", "dark", "system"];

  function storedTheme(){
    const p = store.get("theme", "system");
    return THEMES.indexOf(p) === -1 ? "system" : p;
  }

  function prefersDark(){
    try { return !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches); }
    catch(e){ return false; }
  }

  function applyTheme(pref){
    const p = THEMES.indexOf(pref) === -1 ? "system" : pref;
    const resolved = p === "system" ? (prefersDark() ? "dark" : "light") : p;
    const root = document.documentElement;
    root.dataset.theme = resolved;
    root.dataset.themePref = p;
    root.style.colorScheme = resolved;
    $$("button[data-theme-pref]").forEach(b => {
      const on = b.dataset.themePref === p;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    return resolved;
  }

  function setTheme(pref){
    const p = THEMES.indexOf(pref) === -1 ? "system" : pref;
    store.set("theme", p);
    applyTheme(p);
    toast(p === "system" ? "Following the system theme" : (p === "dark" ? "Dark theme" : "Light theme"));
    return p;
  }

  try {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const follow = () => { if(storedTheme() === "system") applyTheme("system"); };
    if(mq.addEventListener) mq.addEventListener("change", follow);
    else if(mq.addListener) mq.addListener(follow);
  } catch(e){}

  document.addEventListener("click", e => {
    const btn = e.target.closest && e.target.closest("button[data-theme-pref]");
    if(btn) setTheme(btn.dataset.themePref);
  });

  /* ---------------------------------------------------------- ribbon tabs */

  function ribbonTab(ribbon, name){
    ribbon.dataset.active = name;
    $$(".rtab", ribbon).forEach(b => {
      const on = b.dataset.rtab === name;
      b.classList.toggle("on", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
    });
    $$("[data-tab]", ribbon).forEach(el => {
      if(el.classList.contains("rtab")) return;
      el.hidden = el.dataset.tab !== name;
    });
  }

  document.addEventListener("click", e => {
    const tab = e.target.closest && e.target.closest(".rtab");
    if(!tab || tab.classList.contains("file-rtab")) return;
    const ribbon = tab.closest(".ribbon");
    if(ribbon) ribbonTab(ribbon, tab.dataset.rtab);
  });

  /* ------------------------------------------------------------ backstage */

  const BACKSTAGE = {
    docs: {
      label: "Docs", kind: "doc", nameId: "doc-name", newId: "docs-new", importId: "docs-import",
      exports: [["doc-export-docx", "Word document (.docx / .docm)"], ["doc-export-doc", "Word 97-2003 (.doc)"],
                ["doc-export-odt", "OpenDocument text (.odt)"], ["doc-export-fodt", "Flat ODF text (.fodt)"],
                ["doc-export-rtf", "Rich Text (.rtf)"], ["doc-export-epub", "EPUB book (.epub)"],
                ["doc-export-md", "Markdown (.md)"],
                ["doc-export-pdf", "PDF (.pdf)"], ["doc-export-html", "Web page (.html)"],
                ["doc-export-txt", "Plain text (.txt)"]],
      print: "doc-print"
    },
    sheets: {
      label: "Sheets", kind: "sheet", nameId: "sheet-name", newId: "sheets-new", importId: "sheets-import",
      exports: [["sheet-export-xlsx", "Excel workbook (.xlsx / .xlsm)"], ["sheet-export-xls", "Excel 97-2003 (.xls)"],
                ["sheet-export-ods", "OpenDocument workbook (.ods)"], ["sheet-export-fods", "Flat ODF workbook (.fods)"],
                ["sheet-export", "This sheet as CSV"],
                ["sheet-export-pdf", "PDF (.pdf)"]], print: null
    },
    slides: {
      label: "Slides", kind: "deck", nameId: "deck-name", newId: "slides-new", importId: null,
      exports: [["slide-export-pptx", "PowerPoint (.pptx / .pptm)"], ["slide-export-odp", "OpenDocument presentation (.odp)"],
                ["slide-export-fodp", "Flat ODF presentation (.fodp)"],
                ["slide-export-pdf", "PDF (.pdf)"], ["slide-export", "Deck as HTML"]], print: null
    }
  };

  const backstageEl = $("#backstage");
  const bsNav = $("#bs-nav");
  const bsList = $("#bs-list");
  const bsTitle = $("#bs-title");
  let bsApp = "docs";
  let bsSection = "recent";

  function backstageApp(){
    const view = $(".view.active");
    const name = view ? view.id.replace("view-", "") : "docs";
    return BACKSTAGE[name] ? name : "docs";
  }

  function closeBackstage(){
    stopStorageWatch();
    if(backstageEl) backstageEl.hidden = true;
  }

  function backstageAction(id){
    closeBackstage();
    const el = $("#" + id);
    if(el) el.click();
  }

  function bsButton(label, primary, run){
    const b = document.createElement("button");
    b.className = "tb" + (primary ? " primary" : "");
    b.textContent = label;
    b.addEventListener("click", run);
    return b;
  }

  /* The storage meter reads the same keys as storageBytes() (the keys the
     store owns), so its total is the real sum, not an estimate from the file
     index. It refreshes while the pane is open, so freeing space elsewhere is
     reflected without a reload. */
  const STORAGE_BUDGET = 5 * 1024 * 1024;
  let storageWatch = null;

  function stopStorageWatch(){
    if(storageWatch){ clearInterval(storageWatch); storageWatch = null; }
  }

  function fileBytes(id){
    try { return (localStorage.getItem("quartet.file." + id) || "").length * 2; }
    catch(e){ return 0; }
  }

  function fmtBytes(bytes){
    if(bytes >= 1048576) return (bytes / 1048576).toFixed(1) + " MB";
    if(bytes >= 1024) return Math.round(bytes / 1024) + " KB";
    return bytes + " bytes";
  }

  function storageData(){
    const used = storageBytes();
    return {
      used: used,
      pct: Math.min(100, Math.round(used / STORAGE_BUDGET * 100)),
      warn: used / STORAGE_BUDGET >= 0.8,
      files: Files.all().map(meta => ({ meta: meta, bytes: fileBytes(meta.id) }))
        .sort((a, b) => b.bytes - a.bytes).slice(0, 5)
    };
  }

  function updateStorageMeter(){
    const text = $("#bs-storage-text");
    if(!text) return;
    const data = storageData();
    text.textContent = fmtBytes(data.used) + " of 5 MB used (" + data.pct + "%)";
    const fill = $("#bs-storage-fill");
    if(fill) fill.style.width = data.pct + "%";
    const track = $("#bs-storage-track");
    if(track) track.setAttribute("aria-valuenow", String(data.pct));
    const pane = $(".bs-storage");
    if(pane) pane.classList.toggle("nearly-full", data.warn);
    const warn = $("#bs-storage-warn");
    if(warn){
      warn.hidden = !data.warn;
      warn.textContent = data.warn
        ? "Storage is nearly full (" + data.pct + "%). Export what you need or free space before saving more."
        : "";
    }
    const docImages = $("#bs-doc-images");
    if(docImages){
      const api = apps.docs;
      const bytes = api && api.active && api.active() && api.imageBytes ? api.imageBytes() : 0;
      docImages.hidden = !bytes;
      docImages.textContent = bytes ? "Pictures in the open document: " + fmtBytes(bytes) : "";
    }
    const host = $("#bs-largest");
    if(!host) return;
    host.innerHTML = "";
    const title = document.createElement("h4");
    title.textContent = "Largest files";
    host.appendChild(title);
    if(!data.files.length){
      const empty = document.createElement("p");
      empty.className = "bs-empty";
      empty.textContent = "No files stored yet.";
      host.appendChild(empty);
      return;
    }
    data.files.forEach(item => {
      const row = document.createElement("div");
      row.className = "bs-largest-row";
      const name = document.createElement("strong");
      name.textContent = item.meta.name;
      const size = document.createElement("span");
      size.textContent = fmtBytes(item.bytes);
      row.append(name, size);
      host.appendChild(row);
    });
  }

  function renderStoragePane(){
    bsTitle.textContent = "Storage";
    const wrap = document.createElement("div");
    wrap.className = "bs-storage";
    wrap.innerHTML =
      '<div class="bs-storage-head"><strong>Local storage</strong><span id="bs-storage-text"></span></div>' +
      '<div class="bs-meter" id="bs-storage-track" role="progressbar" aria-label="Local storage used" ' +
        'aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span class="bs-meter-fill" id="bs-storage-fill"></span></div>' +
      '<p class="bs-warn" id="bs-storage-warn" hidden></p>' +
      '<p class="bs-doc-images" id="bs-doc-images" hidden></p>' +
      '<div class="bs-largest" id="bs-largest"></div>';
    const actions = document.createElement("div");
    actions.className = "bs-actions";
    actions.appendChild(bsButton("Export everything as JSON", true, () => backstageAction("backup-btn")));
    actions.appendChild(bsButton("Back up now", false, () => {
      backupNow().then(result => {
        toast(result && result.ok ? "Backup written to this machine." : "The backup could not be written.");
        updateStorageMeter();
      });
    }));
    wrap.appendChild(actions);
    bsList.appendChild(wrap);
    updateStorageMeter();
    stopStorageWatch();
    storageWatch = setInterval(updateStorageMeter, 1200);
  }

  function renderBackstage(){
    stopStorageWatch();
    const cfg = BACKSTAGE[bsApp];
    if(!cfg || !backstageEl) return;
    const nameEl = $("#" + cfg.nameId);
    $("#bs-app").textContent = "Quartet " + cfg.label;
    $("#bs-file").textContent = nameEl && nameEl.value ? nameEl.value : "Nothing open";

    const sections = [["recent", "Recent"], ["new", "New"], ["import", "Import"], ["export", "Export"], ["storage", "Storage"]];
    const activeApi = apps[bsApp];
    const activeId = activeApi && activeApi.active ? activeApi.active() : null;
    if(activeId && Versions.api()) sections.push(["versions", "Version history"]);
    if(cfg.print) sections.push(["print", "Print"]);
    sections.push(["backup", "Back up"]);
    if(bsSection === "versions" && !activeId) bsSection = "recent";

    bsNav.innerHTML = "";
    sections.forEach(pair => {
      const b = document.createElement("button");
      b.textContent = pair[1];
      b.className = bsSection === pair[0] ? "on" : "";
      b.addEventListener("click", () => { bsSection = pair[0]; renderBackstage(); });
      bsNav.appendChild(b);
    });

    bsList.innerHTML = "";

    if(bsSection === "recent"){
      bsTitle.textContent = "Recent " + cfg.label.toLowerCase();
      const items = Files.list(cfg.kind).slice(0, 8);
      if(!items.length){
        const p = document.createElement("p");
        p.className = "bs-empty";
        p.textContent = "Nothing here yet — start one from New.";
        bsList.appendChild(p);
      }
      items.forEach(meta => {
        const b = document.createElement("button");
        b.className = "bs-item";
        const name = document.createElement("strong");
        name.textContent = meta.name;
        const when = document.createElement("span");
        when.textContent = relTime(meta.updatedAt);
        b.append(name, when);
        b.addEventListener("click", () => {
          closeBackstage();
          if(window.App && window.App.Bridge) window.App.Bridge.openFile(meta.id);
        });
        bsList.appendChild(b);
      });
      bsList.appendChild(bsButton("All files", false, closeBackstage));
      return;
    }

    if(bsSection === "new"){
      bsTitle.textContent = "New";
      bsList.appendChild(bsButton("New " + Files.KINDS[cfg.kind].label.toLowerCase(), true,
        () => backstageAction(cfg.newId)));
      return;
    }

    if(bsSection === "import"){
      bsTitle.textContent = "Import";
      if(cfg.importId){
        bsList.appendChild(bsButton("Choose a file…", true, () => backstageAction(cfg.importId)));
      }
      bsList.appendChild(bsButton("Open a Quartet file (.quartet.json)", !cfg.importId, () => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = ".json,application/json";
        input.addEventListener("change", () => {
          if(input.files[0]){ closeBackstage(); bundleImport(input.files[0]); }
        });
        input.click();
      }));
      return;
    }

    if(bsSection === "export"){
      bsTitle.textContent = "Export";
      cfg.exports.forEach(pair => {
        bsList.appendChild(bsButton(pair[1], false, () => backstageAction(pair[0])));
      });
      if(activeId){
        bsList.appendChild(bsButton("This file as a Quartet file (.quartet.json)", false, () => {
          closeBackstage();
          bundleExport(activeId);
        }));
      }
      return;
    }

    if(bsSection === "versions"){
      bsTitle.textContent = "Version history";
      const host = document.createElement("div");
      host.className = "bs-auto";
      const loading = document.createElement("p");
      loading.className = "bs-empty";
      loading.textContent = "Reading saved versions…";
      host.appendChild(loading);
      bsList.appendChild(host);
      Versions.list(activeId).then(items => {
        host.innerHTML = "";
        if(!items.length){
          const p = document.createElement("p");
          p.className = "bs-empty";
          p.textContent = "No versions yet. The desktop app writes one five minutes after the first edit and keeps the newest ten.";
          host.appendChild(p);
          return;
        }
        items.forEach(item => {
          const row = document.createElement("button");
          row.className = "bs-item";
          const label = document.createElement("strong");
          label.textContent = new Date(Number(item.name.replace(".json", ""))).toLocaleString();
          const size = document.createElement("span");
          size.textContent = Math.max(1, Math.round(item.size / 1024)) + " KB · restore";
          row.append(label, size);
          row.addEventListener("click", () => {
            confirm({
              title: "Restore this version?",
              body: "“" + escapeHtml($("#" + cfg.nameId).value || "This file") + "” will be replaced by the version from " +
                new Date(Number(item.name.replace(".json", ""))).toLocaleString() + ".",
              ok: "Restore"
            }).then(yes => {
              if(!yes) return;
              closeBackstage();
              Versions.restore(activeId, item.name).catch(() => toast("That version could not be read."));
            });
          });
          host.appendChild(row);
        });
      });
      return;
    }

    if(bsSection === "print"){
      bsTitle.textContent = "Print";
      bsList.appendChild(bsButton("Print this document", true, () => backstageAction(cfg.print)));
      return;
    }

    if(bsSection === "storage"){
      renderStoragePane();
      return;
    }

    bsTitle.textContent = "Back up";
    const info = document.createElement("p");
    info.className = "bs-empty";
    info.textContent = Files.all().length + " file(s) in this profile, about " +
      (storageBytes() / 1048576).toFixed(1) + " MB of the roughly 5 MB it holds.";
    bsList.appendChild(info);
    bsList.appendChild(bsButton("Download every file as one JSON", true, () => backstageAction("backup-btn")));
    const auto = document.createElement("div");
    bsList.appendChild(auto);
    renderAutoBackups(auto);
  }

  function openBackstage(){
    if(!backstageEl) return;
    bsApp = backstageApp();
    bsSection = "recent";
    renderBackstage();
    backstageEl.hidden = false;
  }

  document.addEventListener("click", e => {
    const fileTab = e.target.closest && e.target.closest(".file-rtab");
    if(fileTab){ e.preventDefault(); openBackstage(); }
  });
  if(backstageEl){
    $("#bs-close").addEventListener("click", closeBackstage);
    backstageEl.addEventListener("mousedown", e => { if(e.target === backstageEl) closeBackstage(); });
  }
  document.addEventListener("keydown", e => {
    if(e.key === "Escape" && backstageEl && !backstageEl.hidden) closeBackstage();
  });

  $$(".ribbon").forEach(r => ribbonTab(r, "home"));

  /* --------------------------------------------------- command palette */

  const paletteEl = $("#palette");
  const paletteInput = $("#palette-input");
  const paletteList = $("#palette-list");
  let paletteRows = [];
  let paletteCursor = 0;

  const extraCommands = [];
  function addCommand(item){
    if(item && item.label && typeof item.run === "function") extraCommands.push(item);
  }

  function commandList(){
    const go = app => () => goTo(app);
    const press = id => () => {
      const el = $("#" + id);
      if(el) el.click();
    };
    const items = [
      { label: "New document", hint: "Docs", run: press("docs-new") },
      { label: "New workbook", hint: "Sheets", run: press("sheets-new") },
      { label: "New deck", hint: "Slides", run: press("slides-new") },
      { label: "Find and replace in this document", hint: "Docs", run: press("doc-find-btn") },
      { label: "Sort the selected rows A → Z", hint: "Sheets", run: press("sheet-sort-asc") },
      { label: "Sort the selected rows Z → A", hint: "Sheets", run: press("sheet-sort-desc") },
      { label: "Freeze the top row", hint: "Sheets", run: press("sheet-freeze") },
      { label: "Undo the last change", hint: "Edit", run: () => runHistory("undo") },
      { label: "Redo the last undone change", hint: "Edit", run: () => runHistory("redo") },
      { label: "Search every file", hint: "Find", run: openGlobalSearch },
      { label: "Version history for this file", hint: "Data", run: openVersionsForActive },
      { label: "Back up every file", hint: "Data", run: press("backup-btn") },
      { label: "Start on the last program tab", hint: "Startup", run: () => setStartPreference("last") },
      { label: "Always start on Docs", hint: "Startup", run: () => setStartPreference("docs") },
      { label: "Use the light theme", hint: "Theme", run: () => setTheme("light") },
      { label: "Use the dark theme", hint: "Theme", run: () => setTheme("dark") },
      { label: "Follow the system theme", hint: "Theme", run: () => setTheme("system") }
    ];
    APPS.forEach(app => items.unshift({ label: "Open " + APP_LABELS[app], hint: "App", run: go(app) }));
    items.unshift({ label: "Open Connectors", hint: "App", run: () => goTo("connect") });
    return items.concat(extraCommands);
  }

  function closePalette(){
    if(!paletteEl || paletteEl.hidden) return;
    paletteEl.hidden = true;
    if(paletteInput) paletteInput.value = "";
  }

  function runPalette(index){
    const row = paletteRows[index];
    if(!row) return;
    closePalette();
    try { row.run(); } catch(e){ toast("That command didn't run."); }
  }

  function paintPalette(query){
    const q = String(query || "").trim().toLowerCase();
    paletteRows = commandList().filter(it => !q ||
      (it.label + " " + it.hint).toLowerCase().indexOf(q) !== -1);
    paletteCursor = 0;
    paletteList.innerHTML = "";
    if(!paletteRows.length){
      const empty = document.createElement("p");
      empty.className = "palette-empty";
      empty.textContent = "Nothing matches \u201c" + query + "\u201d.";
      paletteList.appendChild(empty);
      return;
    }
    paletteRows.forEach((item, i) => {
      const b = document.createElement("button");
      b.className = "palette-item" + (i === 0 ? " on" : "");
      const label = document.createElement("span");
      label.textContent = item.label;
      const hint = document.createElement("span");
      hint.className = "pi-hint";
      hint.textContent = item.hint;
      b.append(label, hint);
      b.addEventListener("mousedown", e => { e.preventDefault(); runPalette(i); });
      paletteList.appendChild(b);
    });
  }

  function movePalette(step){
    if(!paletteRows.length) return;
    paletteCursor = (paletteCursor + step + paletteRows.length) % paletteRows.length;
    $$(".palette-item", paletteList).forEach((b, i) => b.classList.toggle("on", i === paletteCursor));
    const active = $$(".palette-item", paletteList)[paletteCursor];
    if(active && active.scrollIntoView) active.scrollIntoView({ block: "nearest" });
  }

  function openPalette(){
    if(!paletteEl) return;
    paletteEl.hidden = false;
    paintPalette("");
    if(paletteInput){ paletteInput.value = ""; paletteInput.focus(); }
  }

  if(paletteInput){
    paletteInput.addEventListener("input", () => paintPalette(paletteInput.value));
    paletteInput.addEventListener("keydown", e => {
      if(e.key === "ArrowDown"){ e.preventDefault(); movePalette(1); }
      else if(e.key === "ArrowUp"){ e.preventDefault(); movePalette(-1); }
      else if(e.key === "Enter"){ e.preventDefault(); runPalette(paletteCursor); }
      else if(e.key === "Escape"){ e.preventDefault(); closePalette(); }
    });
  }
  if(paletteEl) paletteEl.addEventListener("mousedown", e => { if(e.target === paletteEl) closePalette(); });

  const tellMe = $("#tell-me");
  if(tellMe) tellMe.addEventListener("click", openPalette);

  document.addEventListener("keydown", e => {
    const mod = (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey;
    if(mod && (e.key === "k" || e.key === "K")){
      e.preventDefault();
      if(paletteEl && !paletteEl.hidden) closePalette(); else openPalette();
      return;
    }
    if(mod && (e.key === "f" || e.key === "F")){
      const view = $(".view.active");
      const app = view ? view.id.replace("view-", "") : "";
      if(app === "docs"){
        e.preventDefault();
        const btn = $("#doc-find-btn");
        if(btn) btn.click();
      }
    }
  });

  /* ------------------------------------------------------------- routing */

  /* The rail's program tabs, plus Connectors, which is a view rather than a
     program of its own. */
  const APPS = ["docs", "sheets", "slides", "photos"];
  const SURFACES = APPS.concat(["connect"]);
  const apps = {};

  /* The rail is a real tab strip: one tab is selected at a time and only it is
     in the Tab order, so arrow keys and Ctrl+Tab can move between programs. */
  function paintTabs(app){
    $$(".rail-btn").forEach(b => {
      const on = b.dataset.app === app;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
      b.tabIndex = on ? 0 : -1;
    });
  }

  function goTo(app){
    if(SURFACES.indexOf(app) === -1) return;
    paintTabs(app);
    $$(".view").forEach(v => v.classList.toggle("active", v.id === "view-" + app));
    if(app !== "connect") store.set("lastApp", app);
    if(app === "connect"){
      const api = window.App && window.App.Connectors;
      if(api && api.show) api.show();
      return;
    }
    const api = apps[app];
    if(api && api.show) api.show();
  }

  /* Startup lands on the last program unless the user asks for Docs every time. */
  function setStartPreference(pref){
    if(pref !== "docs" && pref !== "last") return;
    store.set("startApp", pref);
    toast(pref === "docs" ? "Quartet will start on Docs" : "Quartet will reopen the last program");
  }

  /* -------------------------------------------------------- undo / redo */

  function viewScope(){
    const view = $(".view.active");
    const name = view ? view.id.replace("view-", "") : "";
    /* Photos has one undo stack per open document, so it names its own scope. */
    if(name === "photos" && apps.photos && apps.photos.scope){
      const scope = apps.photos.scope();
      if(scope) return scope;
    }
    return name === "sheets" || name === "slides" || name === "photos" ? name : null;
  }

  function refreshHomes(){
    Object.keys(apps).forEach(k => {
      const api = apps[k];
      const open = api && api.active && api.active();
      if(api && api.refresh && !open) api.refresh();
    });
  }

  function runHistory(kind){
    const el = document.activeElement;
    const tag = el && el.tagName ? el.tagName.toLowerCase() : "";
    if(el && (el.isContentEditable || tag === "input" || tag === "textarea" || tag === "select")) return false;

    const scope = viewScope();
    const order = scope ? [scope, "files"] : ["files"];
    let label = null;
    for(let i = 0; i < order.length && !label; i++){
      const s = order[i];
      if(kind === "undo" ? !history.canUndo(s) : !history.canRedo(s)) continue;
      const api = apps[s];
      if(api && api.commit) api.commit();
      label = kind === "undo" ? history.undo(s) : history.redo(s);
    }
    if(!label){
      toast(kind === "undo" ? "Nothing to undo" : "Nothing to redo");
      return false;
    }
    refreshHomes();
    toast((kind === "undo" ? "Undid " : "Redid ") + label);
    return true;
  }

  document.addEventListener("keydown", e => {
    if(!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const key = String(e.key || "").toLowerCase();
    if(key === "z"){ e.preventDefault(); runHistory(e.shiftKey ? "redo" : "undo"); }
    else if(key === "y"){ e.preventDefault(); runHistory("redo"); }
  });

  /* -------------------------------------------------------------- backup */

  function collectBackup(){
    return {
      app: "quartet-office",
      version: 2,
      exportedAt: new Date().toISOString(),
      files: readIndex().map(m => ({ meta: m, data: store.get(fileKey(m.id), null) }))
    };
  }

  function backup(){
    download("quartet-office-" + new Date().toISOString().slice(0, 10) + ".json",
      JSON.stringify(collectBackup(), null, 2), "application/json");
    toast("Backup downloaded");
  }

  function backupApi(){
    return window.desktop && window.desktop.backups ? window.desktop.backups : null;
  }

  /* Write one automatic snapshot now (used by the Back up pane and the smoke test). */
  function backupNow(){
    const api = backupApi();
    if(!api) return Promise.resolve(null);
    return api.save(collectBackup()).catch(() => null);
  }

  /* About once a day, and only when there is something to save. The shell keeps
     the last seven and prunes the rest. */
  const BACKUP_EVERY = 20 * 60 * 60 * 1000;
  function autoBackup(){
    const api = backupApi();
    if(!api || !readIndex().length) return Promise.resolve(null);
    return api.list().then(list => {
      const newest = (list || []).reduce((t, b) => Math.max(t, b.mtime || 0), 0);
      if(Date.now() - newest < BACKUP_EVERY) return null;
      return api.save(collectBackup());
    }).catch(() => null);
  }

  /* Rough localStorage usage — enough to warn before the ~5 MB quota bites. */
  function storageBytes(){
    let bytes = 0;
    try {
      for(let i = 0; i < localStorage.length; i++){
        const k = localStorage.key(i);
        if(k && k.indexOf("quartet.") === 0) bytes += (k.length + (localStorage.getItem(k) || "").length) * 2;
      }
    } catch(e){}
    return bytes;
  }

  function restoreText(text){
    let payload = null;
    try { payload = JSON.parse(text); } catch(e){}
    if(!payload || !Array.isArray(payload.files)){
      toast("That file isn't a Quartet Office backup.");
      return Promise.resolve(false);
    }
    return confirm({
      title: "Restore this backup?",
      body: "Everything currently in this browser will be replaced by the " +
            payload.files.length + " file(s) in the backup.",
      ok: "Restore"
    }).then(yes => {
      if(!yes) return false;
      const idx = [];
      payload.files.forEach(entry => {
        if(!entry || !entry.meta || !entry.meta.id) return;
        idx.push(entry.meta);
        store.set(fileKey(entry.meta.id), entry.data || null);
      });
      store.set("files", idx);
      store.set("migrated", 2);
      history.clear();
      toast("Backup restored");
      setTimeout(() => location.reload(), 500);
      return true;
    });
  }

  function restore(file){
    readFile(file).then(restoreText);
  }

  function renderAutoBackups(host){
    const title = document.createElement("h3");
    title.textContent = "Automatic backups";
    host.appendChild(title);

    const api = backupApi();
    if(!api){
      const p = document.createElement("p");
      p.className = "bs-empty";
      p.textContent = "The desktop app writes one a day and keeps the last seven.";
      host.appendChild(p);
      return;
    }

    api.list().then(list => {
      if(!host.isConnected) return;
      if(!list.length){
        const p = document.createElement("p");
        p.className = "bs-empty";
        p.textContent = "None yet — one is written shortly after launch.";
        host.appendChild(p);
        return;
      }
      list.forEach(b => {
        const row = document.createElement("button");
        row.className = "bs-item";
        const name = document.createElement("strong");
        name.textContent = new Date(b.mtime).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
        const meta = document.createElement("span");
        meta.textContent = Math.max(1, Math.round(b.size / 1024)) + " KB · restore";
        row.append(name, meta);
        row.addEventListener("click", () => {
          api.read(b.name).then(text => restoreText(text)).catch(() => toast("That backup could not be read."));
        });
        host.appendChild(row);
      });
    }).catch(() => {});
  }

  /* ------------------------------------------------------------- startup */

  applyTheme(storedTheme());
  labelIconButtons();
  history.suspend();
  migrate();
  history.resume();
  history.clear();

  $$(".rail-btn").forEach(btn => btn.addEventListener("click", () => goTo(btn.dataset.app)));

  /* A vertical tablist: arrows move between programs, Home/End jump to the
     ends, and the selected tab receives focus. */
  const railEl = $(".rail");
  if(railEl){
    railEl.addEventListener("keydown", e => {
      if(["ArrowDown", "ArrowUp", "Home", "End"].indexOf(e.key) === -1) return;
      const tabs = $$(".rail-btn");
      const current = tabs.indexOf(document.activeElement);
      if(current === -1) return;
      e.preventDefault();
      const next = e.key === "Home" ? 0
        : e.key === "End" ? tabs.length - 1
        : (current + (e.key === "ArrowDown" ? 1 : -1) + tabs.length) % tabs.length;
      tabs[next].focus();
      goTo(tabs[next].dataset.app);
    });
  }

  document.addEventListener("keydown", e => {
    if(!(e.metaKey || e.ctrlKey) || e.key !== "Tab") return;
    const p = $("#present"), s = $("#sorter");
    if((p && p.classList.contains("on")) || (s && s.classList.contains("on"))) return;
    e.preventDefault();
    const tabs = $$(".rail-btn").map(b => b.dataset.app);
    const active = $(".rail-btn.active");
    const current = active ? tabs.indexOf(active.dataset.app) : 0;
    const step = e.shiftKey ? -1 : 1;
    goTo(tabs[(current + step + tabs.length) % tabs.length]);
  });

  document.addEventListener("keydown", e => {
    if(!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
    const i = parseInt(e.key, 10) - 1;
    if(isNaN(i) || i < 0 || i >= SURFACES.length) return;
    const p = $("#present"), s = $("#sorter");
    if((p && p.classList.contains("on")) || (s && s.classList.contains("on"))) return;
    const tag = (e.target.tagName || "").toLowerCase();
    if(tag === "input" || tag === "textarea" || tag === "select") return;
    e.preventDefault();
    goTo(SURFACES[i]);
  });

  const backupBtn = $("#backup-btn");
  if(backupBtn) backupBtn.addEventListener("click", backup);

  const restoreBtn = $("#restore-btn");
  if(restoreBtn) restoreBtn.addEventListener("click", () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.addEventListener("change", () => { if(input.files[0]) restore(input.files[0]); });
    input.click();
  });

  /* The public issue tracker is the only support path; never navigate the app
     window to it, and keep the URL in one place for the release docs. */
  const ISSUE_URL = "https://github.com/MadeBySaints/quartet-office/issues/new";
  const reportIssue = $("#report-issue");
  if(reportIssue) reportIssue.addEventListener("click", () => {
    if(window.desktop && window.desktop.openExternal){
      window.desktop.openExternal(ISSUE_URL).then(result => {
        if(!result || result.ok !== true) toast("The issue page could not be opened.");
      }).catch(() => toast("The issue page could not be opened."));
    } else {
      window.open(ISSUE_URL, "_blank", "noopener");
    }
  });

  /* Automatic snapshot, a moment after launch so the window paints first. */
  setTimeout(() => { autoBackup(); }, 2500);

  if(DESKTOP){
    /* The page title wins over the window title, so name the one window here. */
    document.title = "Quartet Office";
  }

  const landing = store.get("startApp", "last") === "docs" ? "docs" : store.get("lastApp", null);
  goTo(landing && SURFACES.indexOf(landing) !== -1 ? landing : "docs");

  /* The shell asks the one window to switch tabs (menu, shortcut, hand-off). */
  if(DESKTOP && window.desktop.onOpenApp){
    window.desktop.onOpenApp(payload => {
      const data = payload || {};
      if(SURFACES.indexOf(data.app) === -1) return;
      goTo(data.app);
      if(!data.fileId) return;
      const meta = Files.meta(data.fileId);
      if(!meta) return;
      const api = apps[KINDS[meta.kind].app];
      if(api && api.open) api.open(data.fileId);
    });
  }

  /* Another window can ask this one to open a particular file. */
  if(DESKTOP && window.desktop.onOpenFile){
    window.desktop.onOpenFile(id => {
      const meta = Files.meta(id);
      if(!meta) return;
      const target = KINDS[meta.kind].app;
      goTo(target);
      const api = apps[target];
      if(api && api.open) api.open(id);
    });
  }

  return {
    $, $$, store, files: Files, Files,
    toast, flash, escapeHtml, relTime, debounce,
    download, downloadDataUrl, readFile,
    ui, apps, goTo, KINDS,
    theme: { get: storedTheme, set: setTheme, apply: applyTheme },
    history,
    backup: { now: backupNow, list: () => (backupApi() ? backupApi().list() : Promise.resolve([])) },
    palette: { open: openPalette, close: closePalette, add: addCommand },
    search: { open: openGlobalSearch, close: closeGlobalSearch, all: searchAll },
    versions: Versions,
    bundles: { export: bundleExport, import: bundleImport },
    pdf,
    version: "3.1.0",
    backstage: { open: openBackstage, close: closeBackstage },
    ribbonTab,
    desktop: DESKTOP
  };
})();
