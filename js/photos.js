/* Photos — a focused photo editor: open, crop, adjust, annotate, add
   text/shapes/brush, arrange layers, then export or send to Docs/Slides.
   Built on Fabric.js (MIT, vendor/fabric.min.js), which provides the object
   model, transforms, text, brushes and filters.

   Each photo is a tab with its own undo stack. Projects are saved to disk by
   the shell (desktop/photos/*.json) after each burst of edits, because image
   data would blow the ~5 MB localStorage quota; the editor itself never writes
   a photo into App.files. Opening an image always adds a tab, so work is never
   silently replaced. */

(function(){
  "use strict";

  const { $, $$, toast, ui, downloadDataUrl } = App;

  if(!window.fabric || !fabric.Canvas){
    const empty = $("#photo-empty");
    if(empty){
      empty.querySelector("h2").textContent = "Photos could not start";
      empty.querySelector("p").textContent = "The canvas engine did not load. Reinstall Quartet Office.";
    }
    return;
  }

  const F = fabric.filters || {};
  const MAX_DIM = 4096;
  const MAX_EXPORT = 12000;
  /* A 24 MP source is edited on a 4096 px proxy. Export keeps the native
     dimensions and the project keeps the original file for re-editing. */
  const PROXY_EDGE = MAX_DIM;

  /* Fabric has no curves filter. This one walks the 2D pixel buffer with a
     pre-built 256-entry lookup per channel; it is applied first in the stack,
     then the ordinary brightness/contrast/colour filters run on the result. */
  let CurvesFilter = null;
  if(F.BaseFilter && fabric.util && fabric.util.createClass){
    CurvesFilter = fabric.util.createClass(F.BaseFilter, {
      type: "QuartetCurves",
      initialize(options){
        this.lutR = options && options.lutR || null;
        this.lutG = options && options.lutG || null;
        this.lutB = options && options.lutB || null;
      },
      applyTo2d(options){
        const data = options && options.imageData && options.imageData.data;
        if(!data || !this.lutR) return;
        for(let i = 0; i < data.length; i += 4){
          data[i] = this.lutR[data[i]];
          data[i + 1] = this.lutG[data[i + 1]];
          data[i + 2] = this.lutB[data[i + 2]];
        }
      }
    });
    /* The WebGL backend cannot compile a shader for an unknown filter, so the
       photo editor uses the 2D filter path for every adjustment. */
    if(fabric.Canvas2dFilterBackend) fabric.filterBackend = new fabric.Canvas2dFilterBackend();
  }
  const ZOOM_MIN = 0.05;
  const ZOOM_MAX = 4;
  const MIN_CROP = 24;

  /* Properties Fabric does not know about have to be named to survive a JSON
     round trip, otherwise undo, tab switches and saved projects would forget a
     layer's name, its tone stack, its lock and the photo's original size. */
  const PHOTO_PROPS = ["photoLabel", "photoTone", "photoStraighten", "photoFitScale",
    "photoNativeW", "photoNativeH", "photoBadge", "photoLocked", "photoMask"];
  [fabric.Image, fabric.Text, fabric.IText, fabric.Textbox, fabric.Rect, fabric.Ellipse,
   fabric.Path, fabric.Group, fabric.Triangle, fabric.Circle, fabric.Line].forEach(Ctor => {
    if(!Ctor || !Ctor.prototype || Ctor.prototype.__photoProps) return;
    const base = Ctor.prototype.toObject;
    Ctor.prototype.toObject = function(props){
      const out = base.call(this, PHOTO_PROPS.concat(props || []));
      /* Fabric's group reviver cannot rebuild a clipPath, so keep the mask as
         plain data and rebuild the circle after load. */
      if(this.clipPath && this.clipPath.type === "circle"){
        out.photoMask = {
          radius: this.clipPath.radius,
          left: this.clipPath.left,
          top: this.clipPath.top
        };
      }
      delete out.clipPath;
      return out;
    };
    Ctor.prototype.__photoProps = true;
  });

  const stage = $("#photo-stage");
  const canvasEl = $("#photo-canvas");
  const fileInput = $("#photo-file");
  const nameEl = $("#photo-name");
  const zoomLabel = $("#photo-zoom-label");
  const cropBar = $("#photo-cropbar");
  const tabsEl = $("#photo-tabs");
  const presetsHost = $("#pp-presets");

  let canvas = null;
  let docW = 0;
  let docH = 0;
  let zoom = 1;
  let autoFit = true;
  let tool = "move";
  let lastSnap = null;
  let suppress = false;
  let cropEl = null;
  let cropRatio = 0;
  let inspectorTimer = null;
  let badgeCount = 0;
  let redactMode = false;
  let comparing = false;
  let spaceHeld = false;
  let marquee = null;
  let marqueeStart = null;

  /* Tabs: the active one is live in the canvas, the rest keep a snapshot. */
  const tabs = [];
  let active = null;

  canvas = new fabric.Canvas("photo-canvas", {
    preserveObjectStacking: true,
    selection: true,
    backgroundColor: "#ffffff",
    fireMiddleClick: true
  });
  canvas.setDimensions({ width: 720, height: 480 });

  /* ------------------------------------------------------------------ zoom */

  function fitZoom(){
    if(!docW) return;
    const availW = Math.max(140, stage.clientWidth - 44);
    const availH = Math.max(140, stage.clientHeight - 44);
    zoom = Math.min(2, availW / docW, availH / docH);
    zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, zoom));
  }

  function applyZoom(){
    if(!docW) return;
    canvas.setZoom(zoom);
    canvas.setDimensions({
      width: Math.max(1, Math.round(docW * zoom)),
      height: Math.max(1, Math.round(docH * zoom))
    });
    canvas.requestRenderAll();
    if(zoomLabel) zoomLabel.textContent = Math.round(zoom * 100) + "%";
  }

  function setZoom(next, client){
    if(!docW) return;
    if(cropEl){ toast("Apply or cancel the crop first."); return; }
    const prev = zoom;
    zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, next));
    autoFit = false;
    applyZoom();
    if(client && prev !== zoom){
      const container = $(".canvas-container", stage);
      if(container){
        const before = container.getBoundingClientRect();
        const localX = client.x - before.left;
        const localY = client.y - before.top;
        const ratio = zoom / prev;
        const after = container.getBoundingClientRect();
        stage.scrollLeft += (after.left + localX * ratio) - client.x;
        stage.scrollTop += (after.top + localY * ratio) - client.y;
      }
    }
    updateCropReadout();
  }

  function fitNow(){
    if(!docW) return;
    autoFit = true;
    if(stage.clientWidth) fitZoom();
    applyZoom();
  }

  /* --------------------------------------------------------------- history */

  function capture(){
    return {
      json: JSON.stringify(canvas.toJSON()),
      w: docW,
      h: docH,
      bg: canvas.backgroundColor || null
    };
  }

  function normalizeMasks(json){
    (json.objects || []).forEach(o => {
      if(o && !o.photoMask && o.clipPath && o.clipPath.type === "circle"){
        o.photoMask = {
          radius: o.clipPath.radius,
          left: o.clipPath.left,
          top: o.clipPath.top
        };
      }
      if(o) delete o.clipPath;
      if(o && o.objects) normalizeMasks(o);
    });
    return json;
  }

  function restoreMasks(objects){
    (objects || []).forEach(o => {
      if(o && o.photoMask && !o.clipPath){
        o.clipPath = new fabric.Circle({
          radius: o.photoMask.radius,
          left: o.photoMask.left,
          top: o.photoMask.top,
          originX: "center",
          originY: "center"
        });
      }
      if(o && o._objects) restoreMasks(o._objects);
    });
  }

  function commit(label){
    if(!canvas || !docW || suppress) return;
    if(comparing) endCompare();
    const snap = capture();
    if(!lastSnap){ lastSnap = snap; return; }
    if(snap.json === lastSnap.json && snap.w === lastSnap.w && snap.h === lastSnap.h) return;
    const before = lastSnap;
    const scope = active ? active.scope : "photos";
    App.history.push(scope, {
      label: label || "Edit photo",
      undo(){ restore(before); },
      redo(){ restore(snap); }
    });
    lastSnap = snap;
    if(active) active.snap = snap;
    refreshInspector();
    scheduleAutosave();
  }

  function restore(snap, keepTool){
    if(!snap || !canvas) return;
    suppress = true;
    removeCrop();
    setRedact(false);
    docW = snap.w;
    docH = snap.h;
    const done = () => {
      suppress = false;
      lastSnap = snap;
      if(active) active.snap = snap;
      canvas.backgroundColor = snap.bg || null;
      stage.classList.toggle("has-doc", !!docW);
      autoFit = false;
      applyZoom();
      restoreMasks(canvas.getObjects());
      if(!keepTool) setTool("move");
      refreshInspector();
      canvas.requestRenderAll();
      paintSaved();
    };
    try {
      const result = canvas.loadFromJSON(normalizeMasks(JSON.parse(snap.json)));
      if(result && typeof result.then === "function") result.then(done).catch(done);
      else done();
    } catch(e){
      done();
    }
  }

  function scheduleCommit(delay){
    let t = null;
    return function(label){
      clearTimeout(t);
      t = setTimeout(() => commit(label), delay || 400);
    };
  }
  const commitNudge = scheduleCommit(420);

  /* ------------------------------------------------------------------ tabs */

  function newTab(name, source){
    const id = "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const tab = {
      id,
      name: name || "Untitled",
      scope: tabs.length ? "photos-" + id : "photos",
      docW: 0,
      docH: 0,
      bg: null,
      snap: null,
      source: source || null,
      nativeW: 0,
      nativeH: 0,
      projectId: null,
      savedAt: 0
    };
    tabs.push(tab);
    return tab;
  }

  function syncActive(){
    if(!active || !canvas) return;
    if(!docW) return;
    const label = nameEl && nameEl.textContent;
    if(label && label !== "No photo open") active.name = label;
    active.docW = docW;
    active.docH = docH;
    active.bg = canvas.backgroundColor || null;
    active.snap = capture();
  }

  function renderTabs(){
    if(!tabsEl) return;
    tabsEl.innerHTML = "";
    tabsEl.hidden = tabs.length === 0;
    tabs.forEach(tab => {
      const button = document.createElement("button");
      button.className = "photo-tab" + (tab === active ? " on" : "");
      button.title = (tab.name || "Photo") + (tab.savedAt ? " · saved " + App.relTime(tab.savedAt) : "");
      const nm = document.createElement("span");
      nm.className = "nm";
      nm.textContent = tab.name || "Photo";
      const x = document.createElement("span");
      x.className = "x";
      x.textContent = "✕";
      x.title = "Close this photo";
      button.append(nm, x);
      button.addEventListener("click", e => {
        if(e.target === x){ e.stopPropagation(); closeTab(tab); return; }
        activate(tab);
      });
      tabsEl.appendChild(button);
    });
  }

  function activate(tab){
    if(!tab || tab === active) return;
    syncActive();
    active = tab;
    applyTab();
    renderTabs();
    paintSaved();
    refreshResume();
  }

  function applyTab(){
    const tab = active;
    if(!tab) return Promise.resolve(false);
    suppress = true;
    removeCrop();
    setRedact(false);
    docW = tab.docW || 0;
    docH = tab.docH || 0;
    badgeCount = 0;
    return new Promise(resolve => {
      const done = () => {
        suppress = false;
        canvas.backgroundColor = tab.bg || null;
        stage.classList.toggle("has-doc", !!docW);
        autoFit = true;
        if(stage.clientWidth) fitZoom(); else zoom = 1;
        applyZoom();
        restoreMasks(canvas.getObjects());
        lastSnap = tab.snap || capture();
        if(nameEl) nameEl.textContent = tab.name || "Photo";
        setTool("move");
        canvas.requestRenderAll();
        refreshInspector();
        renderPresetThumbs();
        paintSaved();
        resolve(true);
      };
      if(!tab.snap){
        canvas.clear();
        done();
        return;
      }
      try {
        const result = canvas.loadFromJSON(normalizeMasks(JSON.parse(tab.snap.json)));
        if(result && typeof result.then === "function") result.then(done).catch(done);
        else done();
      } catch(e){
        done();
      }
    });
  }

  function closeTab(tab){
    const index = tabs.indexOf(tab);
    if(index === -1) return;
    const wasActive = tab === active;
    if(wasActive) syncActive();
    if(wasActive && tab.projectId && docW) saveProject();
    tabs.splice(index, 1);
    App.history.clear(tab.scope);
    if(!tabs.length){
      active = null;
      docW = 0;
      docH = 0;
      suppress = true;
      canvas.clear();
      canvas.backgroundColor = null;
      canvas.setZoom(1);
      canvas.setDimensions({ width: 720, height: 480 });
      suppress = false;
      stage.classList.remove("has-doc");
      if(nameEl) nameEl.textContent = "No photo open";
      zoom = 1;
      removeCrop();
      setTool("move");
      renderTabs();
      refreshInspector();
      paintSaved();
      return;
    }
    if(wasActive){
      active = tabs[Math.max(0, index - 1)];
      applyTab();
    }
    renderTabs();
    paintSaved();
  }

  /* ---------------------------------------------------------- persistence */

  function photoApi(){
    return (window.desktop && window.desktop.photos) ? window.desktop.photos : null;
  }

  function projectPayload(){
    syncActive();
    const tab = active;
    const json = tab && tab.snap ? JSON.parse(tab.snap.json) : { objects: [] };
    let sentinel = false;
    (json.objects || []).forEach(o => {
      if(o && o.type === "image" && typeof o.src === "string" && o.src.indexOf("blob:") === 0){
        o.src = "@source";
        sentinel = true;
      }
    });
    const stash = snap => {
      if(!snap || !snap.json) return null;
      try {
        const copy = JSON.parse(snap.json);
        (copy.objects || []).forEach(o => {
          if(o && o.type === "image" && typeof o.src === "string" && o.src.indexOf("blob:") === 0) o.src = "@source";
        });
        return { json: JSON.stringify(copy), w: snap.w, h: snap.h, bg: snap.bg };
      } catch(e){ return null; }
    };
    return {
      version: 1,
      app: "quartet-photo",
      name: (tab && tab.name) || "Photo",
      w: (tab && tab.docW) || 0,
      h: (tab && tab.docH) || 0,
      bg: (tab && tab.bg) || null,
      nativeW: (tab && tab.nativeW) || 0,
      nativeH: (tab && tab.nativeH) || 0,
      source: sentinel && tab ? tab.source : null,
      preCrop: stash(tab && tab.preCrop),
      preResize: stash(tab && tab.preResize),
      canvas: json,
      savedAt: Date.now()
    };
  }

  function saveProject(){
    const api = photoApi();
    if(!api || !active || !docW) return Promise.resolve(false);
    const tab = active;
    const id = tab.projectId || newTabId();
    let payload = null;
    try { payload = projectPayload(); } catch(e){ return Promise.resolve(false); }
    return api.save(id, payload).then(result => {
      if(!result || !result.ok) return false;
      tab.projectId = id;
      tab.savedAt = Date.now();
      App.store.set("photo.last", id);
      if(active === tab){ paintSaved(); renderTabs(); refreshResume(); }
      if(result.needsPrune && !prunePrompted){
        prunePrompted = true;
        const names = (result.prune || []).map(item => App.escapeHtml(item.name)).join(", ");
        ui.confirm({
          title: "Keep more than ten photos?",
          body: "Ten saved photos are kept automatically. Delete the oldest " +
            (result.prune || []).length + " now? " + names +
            "<br><br>Cancel keeps them all; pin a project so it is never offered.",
          ok: "Delete oldest"
        }).then(yes => {
          if(yes && api.prune) api.prune((result.prune || []).map(item => item.id));
        });
      }
      return true;
    }).catch(() => false);
  }

  function newTabId(){
    return "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  const autosave = App.debounce(function(){ saveProject(); }, 900);
  let prunePrompted = false;

  function scheduleAutosave(){
    if(photoApi()) autosave();
  }

  function paintSaved(){
    const el = $("#photo-saved");
    if(!el) return;
    if(!active || !docW){ el.textContent = "Nothing open"; return; }
    if(!photoApi()){ el.textContent = "Desktop app only"; return; }
    if(active.savedAt) el.textContent = "Saved " + App.relTime(active.savedAt);
    else el.textContent = "Saving…";
  }

  function refreshResume(){
    const button = $("#photo-resume");
    if(!button) return;
    button.hidden = !(photoApi() && App.store.get("photo.last", null));
  }

  function closeModal(){
    const wraps = $$(".modal-wrap");
    const last = wraps[wraps.length - 1];
    const x = last && last.querySelector(".modal-x");
    if(x) x.click();
  }

  function openRecent(){
    const api = photoApi();
    if(!api){ toast("Saved photos live in the desktop app."); return; }
    api.list().then(list => {
      const body = document.createElement("div");
      body.className = "pp-recent";
      if(!list.length){
        const p = document.createElement("p");
        p.className = "pp-hint";
        p.textContent = "Nothing saved yet — a photo is saved here as you edit it.";
        body.appendChild(p);
      }
      list.forEach(item => {
        const row = document.createElement("div");
        row.className = "pp-recent-row";
        const nm = document.createElement("span");
        nm.className = "nm";
        nm.textContent = item.name || "Photo";
        const when = document.createElement("span");
        when.className = "when";
        when.textContent = App.relTime(item.updatedAt);
        const open = document.createElement("button");
        open.className = "tb";
        open.textContent = "Open";
        open.addEventListener("click", () => { closeModal(); openProject(item.id); });
        const pin = document.createElement("button");
        pin.className = "tb";
        pin.textContent = item.pinned ? "Unpin" : "Pin";
        pin.title = item.pinned ? "Allow this project to be pruned" : "Never prune this project";
        pin.addEventListener("click", () => {
          api.pin(item.id, !item.pinned).then(result => {
            if(!result || !result.ok){ toast("That pin could not be changed."); return; }
            item.pinned = result.pinned;
            pin.textContent = item.pinned ? "Unpin" : "Pin";
            toast(item.pinned ? "Project pinned" : "Project unpinned");
          });
        });
        const save = document.createElement("button");
        save.className = "tb";
        save.textContent = "Export";
        save.title = "Write this project as a portable JSON file";
        save.addEventListener("click", () => exportProject(item.id));
        const del = document.createElement("button");
        del.className = "tb";
        del.textContent = "Delete";
        del.addEventListener("click", () => {
          api.remove(item.id).then(() => {
            row.remove();
            if(App.store.get("photo.last", null) === item.id) App.store.del("photo.last");
            refreshResume();
          }).catch(() => toast("That photo could not be deleted."));
        });
        row.append(nm, when, pin, open, save, del);
        body.appendChild(row);
      });
      ui.modal({ title: "Recent photos", body, actions: [{ label: "Close" }] });
    }).catch(() => toast("Saved photos could not be listed."));
  }

  function adoptProject(project, id, imported){
    if(!project || !project.canvas) return Promise.resolve(false);
    const json = project.canvas;
      (json.objects || []).forEach(o => {
        if(o && o.src === "@source" && project.source) o.src = project.source;
      });
    [project.preCrop, project.preResize].forEach(snap => {
      if(!snap || !snap.json || !project.source) return;
      try {
        const copy = JSON.parse(snap.json);
        (copy.objects || []).forEach(o => {
          if(o && o.src === "@source") o.src = project.source;
        });
        snap.json = JSON.stringify(copy);
      } catch(e){}
    });
      syncActive();
      const tab = newTab(project.name || "Photo", project.source || null);
      tab.projectId = imported ? null : id;
      tab.nativeW = project.nativeW || 0;
      tab.nativeH = project.nativeH || 0;
      tab.preCrop = project.preCrop || null;
      tab.preResize = project.preResize || null;
      tab.docW = Math.max(1, project.w || 1);
      tab.docH = Math.max(1, project.h || 1);
      tab.bg = project.bg || null;
      tab.savedAt = project.savedAt || 0;
      tab.snap = { json: JSON.stringify(json), w: tab.docW, h: tab.docH, bg: tab.bg };
      active = tab;
      renderTabs();
      return applyTab().then(() => {
        toast("Opened " + (project.name || "photo"));
        return true;
      });
  }

  function openProject(id){
    const api = photoApi();
    if(!api) return Promise.resolve(false);
    return api.read(id).then(text => adoptProject(JSON.parse(text), id, false))
      .catch(() => { toast("That photo could not be opened."); return false; });
  }

  function exportProject(id){
    const api = photoApi();
    if(!api) return Promise.resolve(false);
    return api.read(id).then(text => {
      const project = JSON.parse(text);
      const name = String(project.name || "photo").replace(/\.[a-z0-9]{1,5}$/i, "");
      const blob = new Blob([text], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      downloadDataUrl(name + ".quartet-photo.json", url);
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      toast("Project exported");
      return true;
    }).catch(() => { toast("That project could not be exported."); return false; });
  }

  function importProjectFile(file){
    if(!file) return;
    App.readFile(file, "text").then(text => {
      const project = JSON.parse(text);
      if(!project || project.app !== "quartet-photo" || !project.canvas){
        toast("That is not a Quartet photo project.");
        return false;
      }
      return adoptProject(project, null, true).then(ok => {
        if(ok) toast("Imported " + (project.name || "photo"));
      });
    }).catch(() => toast("That project could not be imported."));
  }

  function resumeLast(){
    const api = photoApi();
    if(!api) return Promise.resolve(false);
    const last = App.store.get("photo.last", null);
    if(!last) return Promise.resolve(false);
    return api.list().then(list => {
      const hit = (list || []).filter(item => item.id === last)[0];
      if(!hit){ refreshResume(); return false; }
      return openProject(hit.id);
    }).catch(() => false);
  }

  /* ------------------------------------------------------------- documents */

  function resetDoc(w, h, bg){
    docW = Math.max(1, Math.round(w));
    docH = Math.max(1, Math.round(h));
    suppress = true;
    removeCrop();
    setRedact(false);
    canvas.clear();
    canvas.backgroundColor = bg || "#ffffff";
    canvas.isDrawingMode = false;
    canvas.discardActiveObject();
    canvas.setZoom(1);
    autoFit = true;
    if(stage.clientWidth) fitZoom(); else zoom = 1;
    applyZoom();
    suppress = false;
    stage.classList.remove("has-doc");
    App.history.clear(active ? active.scope : "photos");
    badgeCount = 0;
    lastSnap = capture();
  }

  function placeImage(imgEl, name, source, nativeW, nativeH){
    const scale = Math.min(1, PROXY_EDGE / Math.max(nativeW, nativeH));
    const w = Math.max(1, Math.round(nativeW * scale));
    const h = Math.max(1, Math.round(nativeH * scale));
    resetDoc(w, h, "#ffffff");
    const img = new fabric.Image(imgEl, {
      left: 0,
      top: 0,
      originX: "left",
      originY: "top",
      scaleX: w / nativeW,
      scaleY: h / nativeH,
      selectable: true,
      evented: true
    });
    img.photoLabel = name || "Photo";
    img.photoTone = { look: "original", manual: {} };
    img.photoNativeW = nativeW;
    img.photoNativeH = nativeH;
    img.photoFitScale = w / nativeW;
    canvas.add(img);
    canvas.setActiveObject(img);
    canvas.requestRenderAll();
    stage.classList.add("has-doc");
    if(nameEl) nameEl.textContent = name || "Photo";
    if(active){
      active.name = name || "Photo";
      active.docW = w;
      active.docH = h;
      active.bg = canvas.backgroundColor || null;
      active.source = source || null;
      active.nativeW = nativeW;
      active.nativeH = nativeH;
      active.snap = capture();
    }
    lastSnap = active ? active.snap : capture();
    scheduleAutosave();
    refreshInspector();
    return img;
  }

  function openDataURL(url, name, source){
    return new Promise((resolve, reject) => {
      const imgEl = new Image();
      imgEl.onload = () => {
        try {
          const nativeW = imgEl.naturalWidth || imgEl.width;
          const nativeH = imgEl.naturalHeight || imgEl.height;
          if(!nativeW || !nativeH) throw new Error("empty image");
          syncActive();
          const tab = newTab(name, source || url);
          active = tab;
          const img = placeImage(imgEl, name, source || url, nativeW, nativeH);
          tab.snap = capture();
          lastSnap = tab.snap;
          renderTabs();
          renderPresetThumbs();
          paintSaved();
          if(Math.max(nativeW, nativeH) > MAX_DIM){
            toast("Scaled to " + docW + " × " + docH + " for editing.");
          }
          resolve(img);
        } catch(err){
          reject(err);
        }
      };
      imgEl.onerror = () => reject(new Error("image load failed"));
      imgEl.src = url;
    });
  }

  function openFile(file){
    if(!file) return;
    const name = file.name || "Photo";
    if(/\.(heic|heif)$/i.test(name) || /heic|heif/i.test(file.type || "")){
      toast("HEIC photos aren't supported — save it as JPEG on your phone first.");
      return;
    }
    const looksLikeImage = /^image\//.test(file.type || "") ||
      /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(name);
    if(!looksLikeImage){ toast("That is not an image file."); return; }
    App.readFile(file, "dataurl").then(dataUrl => {
      /* The live canvas uses an object URL so undo snapshots stay small; the
         data URL is what gets written to disk with the project. Neither is
         revoked while the window lives — tab snapshots reference them. */
      const url = URL.createObjectURL(file);
      return openDataURL(url, name, dataUrl);
    }).catch(() => toast("That image could not be opened."));
  }

  function pickFile(){
    fileInput.value = "";
    fileInput.click();
  }

  function newCanvas(){
    ui.pick({
      title: "New canvas",
      label: "Size",
      ok: "Create",
      options: [
        { value: "1080x1080", label: "Square · 1080 × 1080" },
        { value: "1080x1350", label: "Portrait · 1080 × 1350" },
        { value: "1920x1080", label: "Wide · 1920 × 1080" },
        { value: "2480x3508", label: "A4 print · 2480 × 3508" },
        { value: "800x600", label: "Small · 800 × 600" }
      ]
    }).then(value => {
      if(!value) return;
      const parts = value.split("x").map(Number);
      syncActive();
      const tab = newTab("Untitled canvas", null);
      active = tab;
      resetDoc(parts[0], parts[1], "#ffffff");
      stage.classList.add("has-doc");
      if(nameEl) nameEl.textContent = "Untitled canvas";
      tab.docW = docW;
      tab.docH = docH;
      tab.bg = "#ffffff";
      tab.snap = capture();
      lastSnap = tab.snap;
      renderTabs();
      renderPresetThumbs();
      refreshInspector();
      paintSaved();
      scheduleAutosave();
    });
  }

  /* --------------------------------------------------------------- objects */

  function isImage(o){ return o instanceof fabric.Image; }
  function isText(o){
    return o instanceof fabric.IText ||
      (fabric.Textbox && o instanceof fabric.Textbox) ||
      (fabric.Text && o instanceof fabric.Text);
  }
  function isShape(o){
    return (fabric.Rect && o instanceof fabric.Rect) ||
      (fabric.Ellipse && o instanceof fabric.Ellipse);
  }

  function objectLabel(o){
    if(o.photoLabel) return o.photoLabel;
    if(isText(o)) return (String(o.text || "Text").replace(/\s+/g, " ").slice(0, 22)) || "Text";
    if(fabric.Rect && o instanceof fabric.Rect) return "Rectangle";
    if(fabric.Ellipse && o instanceof fabric.Ellipse) return "Ellipse";
    if(fabric.Path && o instanceof fabric.Path) return "Brush stroke";
    return o.type || "Layer";
  }

  function objectIcon(o){
    if(isImage(o)) return o.photoLabel === "Redacted" ? "▦" : "▣";
    if(isText(o)) return "T";
    if(fabric.Group && o instanceof fabric.Group) return "①";
    if(fabric.Ellipse && o instanceof fabric.Ellipse) return "◯";
    if(fabric.Rect && o instanceof fabric.Rect) return "▭";
    if(fabric.Path && o instanceof fabric.Path) return "✎";
    return "•";
  }

  function baseImage(){
    const images = canvas.getObjects().filter(isImage);
    const picked = images.filter(o => o.photoNativeW || o.photoFitScale)[0];
    return picked || images[0] || null;
  }

  function mainImage(){
    const selected = canvas.getActiveObject();
    if(isImage(selected)) return selected;
    return baseImage();
  }

  function targetImages(){
    const selected = canvas.getActiveObject();
    if(isImage(selected)) return [selected];
    return canvas.getObjects().filter(o => isImage(o) && o.photoLabel !== "Redacted");
  }

  function selectObject(o){
    if(!o) return;
    if(tool === "brush" || tool === "crop" || redactMode) setTool("move");
    canvas.setActiveObject(o);
    o.selectable = !o.photoLocked;
    o.evented = !o.photoLocked;
    canvas.requestRenderAll();
    refreshInspector();
  }

  function deleteObject(o){
    if(!o) return;
    canvas.remove(o);
    if(canvas.getActiveObject() === o) canvas.discardActiveObject();
    canvas.requestRenderAll();
    commit("Delete layer");
    refreshInspector();
  }

  function nudgeLayer(o, direction){
    if(!o) return;
    if(direction > 0){
      if(canvas.bringObjectForward) canvas.bringObjectForward(o);
      else if(canvas.bringForward) canvas.bringForward(o);
    } else {
      if(canvas.sendObjectBackwards) canvas.sendObjectBackwards(o);
      else if(canvas.sendBackwards) canvas.sendBackwards(o);
    }
    canvas.requestRenderAll();
    commit("Reorder layers");
    refreshInspector();
  }

  function selectableForTool(o){
    const interactive = tool !== "brush" && tool !== "crop" && !redactMode;
    o.selectable = interactive && !o.photoLocked;
    o.evented = interactive && !o.photoLocked;
  }

  function toggleLock(o){
    o.photoLocked = !o.photoLocked;
    o.lockMovementX = !!o.photoLocked;
    o.lockMovementY = !!o.photoLocked;
    o.lockScalingX = !!o.photoLocked;
    o.lockScalingY = !!o.photoLocked;
    o.lockRotation = !!o.photoLocked;
    if(o.photoLocked && canvas.getActiveObject() === o) canvas.discardActiveObject();
    selectableForTool(o);
    canvas.requestRenderAll();
    commit(o.photoLocked ? "Lock layer" : "Unlock layer");
    refreshInspector();
  }

  function renameLayer(o){
    if(!o) return;
    ui.ask({ title: "Rename layer", label: "Name", value: objectLabel(o), ok: "Rename" }).then(name => {
      if(!name) return;
      o.photoLabel = name;
      canvas.requestRenderAll();
      commit("Rename layer");
      refreshInspector();
    });
  }

  function duplicateObject(){
    const o = canvas.getActiveObject();
    if(!o){ toast("Select a layer first."); return Promise.resolve(null); }
    const finish = copy => {
      if(!copy) return null;
      copy.set({
        left: (o.left || 0) + 16,
        top: (o.top || 0) + 16,
        photoLabel: objectLabel(o) + " copy",
        photoBadge: null,
        photoLocked: false
      });
      copy.lockMovementX = copy.lockMovementY = false;
      copy.lockScalingX = copy.lockScalingY = copy.lockRotation = false;
      canvas.add(copy);
      canvas.setActiveObject(copy);
      canvas.requestRenderAll();
      commit("Duplicate layer");
      refreshInspector();
      return copy;
    };
    try {
      const result = o.clone();
      if(result && typeof result.then === "function") return result.then(finish).catch(() => null);
      return Promise.resolve(finish(result));
    } catch(e){
      return Promise.resolve(null);
    }
  }

  function flattenNow(){
    if(!docW) return Promise.resolve(false);
    const url = exportDataURL("png", 1, 1);
    if(!url) return Promise.resolve(false);
    return new Promise(resolve => {
      const img = new Image();
      img.onload = () => {
        suppress = true;
        canvas.clear();
        canvas.backgroundColor = null;
        suppress = false;
        const flat = new fabric.Image(img, {
          left: 0, top: 0, originX: "left", originY: "top", photoLabel: "Flattened photo"
        });
        flat.photoNativeW = docW;
        flat.photoNativeH = docH;
        flat.photoFitScale = 1;
        canvas.add(flat);
        canvas.setActiveObject(flat);
        canvas.requestRenderAll();
        commit("Flatten photo");
        refreshInspector();
        resolve(true);
      };
      img.onerror = () => resolve(false);
      img.src = url;
    });
  }

  function flatten(){
    if(!docW) return Promise.resolve(false);
    const layers = canvas.getObjects().length;
    if(layers < 2) return flattenNow();
    return ui.confirm({
      title: "Flatten photo?",
      body: "This bakes all " + layers + " layers into one image and discards " +
        "their names, order and editability. Undo can bring the layers back " +
        "until you close the photo. Export or save first if you may need them.",
      ok: "Flatten"
    }).then(yes => yes ? flattenNow() : false);
  }

  /* ------------------------------------------------------------- transform */

  function rotateDoc(direction){
    if(!docW) return;
    const w = docW;
    const h = docH;
    canvas.getObjects().forEach(o => {
      const centre = o.getCenterPoint();
      const moved = direction > 0
        ? { x: h - centre.y, y: centre.x }
        : { x: centre.y, y: w - centre.x };
      o.rotate((o.angle || 0) + (direction > 0 ? 90 : -90));
      if(o.setPositionByOrigin) o.setPositionByOrigin(moved, "center", "center");
      else { o.left = moved.x; o.top = moved.y; }
      o.setCoords();
    });
    docW = h;
    docH = w;
    if(active){ active.docW = docW; active.docH = docH; }
    setTool("move");
    autoFit = true;
    if(stage.clientWidth) fitZoom();
    applyZoom();
    commit("Rotate canvas");
    refreshInspector();
  }

  function flipLayer(axis){
    const o = canvas.getActiveObject();
    if(!o){ toast("Select a layer first."); return; }
    if(axis === "x") o.set({ flipX: !o.flipX });
    else o.set({ flipY: !o.flipY });
    o.setCoords();
    canvas.requestRenderAll();
    commit(axis === "x" ? "Flip layer ↔" : "Flip layer ↕");
    refreshInspector();
  }

  function straighten(degrees){
    const img = baseImage();
    if(!img) return;
    const angle = Math.max(-15, Math.min(15, Number(degrees) || 0));
    img.photoStraighten = angle;
    const rad = Math.abs(angle) * Math.PI / 180;
    const fit = img.photoFitScale || Math.abs(img.scaleX) || 1;
    const cover = Math.max(
      (docW * Math.cos(rad) + docH * Math.sin(rad)) / Math.max(1, docW),
      (docW * Math.sin(rad) + docH * Math.cos(rad)) / Math.max(1, docH)
    );
    img.set({ angle: angle, scaleX: fit * cover, scaleY: fit * cover });
    img.setPositionByOrigin({ x: docW / 2, y: docH / 2 }, "center", "center");
    img.setCoords();
    canvas.requestRenderAll();
    updateStraightenLabel(angle);
  }

  function updateStraightenLabel(angle){
    const out = $("#photo-straighten-v");
    if(out) out.textContent = Math.round(angle) + "°";
  }

  /* ------------------------------------------------------------------ tone */

  const PRESETS = {
    original: { label: "Original", tone: {} },
    vivid: { label: "Vivid", tone: { saturation: 0.35, contrast: 0.12 } },
    warm: { label: "Warm", tone: { tint: "#ffb46b", tintAlpha: 0.18 } },
    cool: { label: "Cool", tone: { tint: "#5b8cff", tintAlpha: 0.18 } },
    mono: { label: "Mono", tone: { mono: true } },
    noir: { label: "Noir", tone: { mono: true, contrast: 0.25 } },
    sepia: { label: "Sepia", tone: { sepia: true } },
    fade: { label: "Fade", tone: { brightness: 0.08, contrast: -0.12, saturation: -0.25 } }
  };

  const ADJUST_NAMES = ["brightness", "contrast", "saturation", "hue", "temperature", "vibrance", "sharpen", "blur"];
  const ADJUSTABLE = {};
  ADJUST_NAMES.forEach(name => { ADJUSTABLE[name] = true; });
  const SCALED = { brightness: true, contrast: true, saturation: true };

  function clamp(value, low, high){
    return Math.max(low, Math.min(high, value));
  }

  function toneOf(img){
    if(!img) return { look: "original", manual: {} };
    if(!img.photoTone || typeof img.photoTone !== "object") img.photoTone = { look: "original", manual: {} };
    if(!img.photoTone.manual) img.photoTone.manual = {};
    if(!img.photoTone.look) img.photoTone.look = "original";
    if(!img.photoTone.curves) img.photoTone.curves = {};
    if(!img.photoTone.levels) img.photoTone.levels = { black: 0, white: 255, gamma: 1 };
    return img.photoTone;
  }

  const CURVE_CHANNELS = ["rgb", "r", "g", "b"];
  const CURVE_DEFAULT = [[0, 0], [255, 255]];
  const CURVE_S = [[0, 0], [56, 34], [128, 128], [200, 224], [255, 255]];

  function curvePoints(tone, channel){
    const curves = tone && tone.curves || {};
    const points = curves[channel];
    return Array.isArray(points) && points.length >= 2 ? points : CURVE_DEFAULT;
  }

  function curveValue(points, value){
    const x = clamp(Number(value) || 0, 0, 255);
    const sorted = points.slice().sort((a, b) => a[0] - b[0]);
    if(x <= sorted[0][0]) return clamp(sorted[0][1], 0, 255);
    for(let i = 1; i < sorted.length; i++){
      const a = sorted[i - 1];
      const b = sorted[i];
      if(x <= b[0]){
        const span = b[0] - a[0] || 1;
        return clamp(a[1] + (b[1] - a[1]) * (x - a[0]) / span, 0, 255);
      }
    }
    return clamp(sorted[sorted.length - 1][1], 0, 255);
  }

  function curvesActive(tone){
    if(!tone) return false;
    const levels = tone.levels || {};
    if(Number(levels.black) > 0 || Number(levels.white) < 255 ||
      Math.abs((Number(levels.gamma) || 1) - 1) > 0.001) return true;
    return CURVE_CHANNELS.some(channel => {
      const points = curvePoints(tone, channel);
      return points.length > 2 || points.some((p, i) =>
        Math.abs(p[0] - CURVE_DEFAULT[i]?.[0]) > 0.5 ||
        Math.abs(p[1] - CURVE_DEFAULT[i]?.[1]) > 0.5);
    });
  }

  function curveLut(tone){
    if(!CurvesFilter || !curvesActive(tone)) return null;
    const levels = tone.levels || {};
    const black = clamp(Number(levels.black) || 0, 0, 254);
    const white = clamp(Number(levels.white) || 255, black + 1, 255);
    const gamma = clamp(Number(levels.gamma) || 1, 0.1, 4);
    function build(channel){
      const rgb = curvePoints(tone, "rgb");
      const points = channel === "rgb" ? null : curvePoints(tone, channel);
      const out = new Array(256);
      for(let i = 0; i < 256; i++){
        let value = (i - black) / (white - black);
        value = Math.pow(clamp(value, 0, 1), 1 / gamma) * 255;
        value = curveValue(rgb, value);
        if(points) value = curveValue(points, value);
        out[i] = Math.round(value);
      }
      return out;
    }
    return { lutR: build("r"), lutG: build("g"), lutB: build("b") };
  }

  /* One filter stack built from the preset ("look") plus the manual sliders, so
     a preset never wipes your tuning and nothing compounds on repeated edits. */
  function filtersFor(tone, presetName){
    const lookName = presetName || (tone && tone.look) || "original";
    const look = (PRESETS[lookName] || PRESETS.original).tone;
    const manual = (tone && tone.manual) || {};
    const out = [];
    const add = filter => { if(filter) out.push(filter); };
    const number = value => (isFinite(value) ? Number(value) : 0);

    const lut = curveLut(tone);
    if(lut) add(new CurvesFilter(lut));

    const brightness = clamp(number(look.brightness) + number(manual.brightness) / 100, -1, 1);
    const contrast = clamp(number(look.contrast) + number(manual.contrast) / 100, -1, 1);
    const saturation = clamp(number(look.saturation) + number(manual.saturation) / 100, -1, 1);

    if(Math.abs(brightness) > 0.001 && F.Brightness) add(new F.Brightness({ brightness: brightness }));
    if(Math.abs(contrast) > 0.001 && F.Contrast) add(new F.Contrast({ contrast: contrast }));
    if(Math.abs(saturation) > 0.001 && F.Saturation) add(new F.Saturation({ saturation: saturation }));
    if(number(manual.hue) && F.HueRotation) add(new F.HueRotation({ rotation: number(manual.hue) * Math.PI / 180 }));
    if(look.mono && F.Grayscale) add(new F.Grayscale());
    if(look.sepia && F.Sepia) add(new F.Sepia());
    if(look.tint && F.BlendColor) add(new F.BlendColor({ color: look.tint, mode: "tint", alpha: look.tintAlpha || 0.18 }));

    const temperature = number(manual.temperature);
    if(Math.abs(temperature) > 1 && F.BlendColor){
      add(new F.BlendColor({
        color: temperature > 0 ? "#ffb46b" : "#5b8cff",
        mode: "tint",
        alpha: Math.min(0.35, Math.abs(temperature) / 100 * 0.35)
      }));
    }
    const vibrance = number(manual.vibrance);
    if(Math.abs(vibrance) > 1 && F.Vibrance) add(new F.Vibrance({ vibrance: vibrance / 100 }));

    const sharpen = number(manual.sharpen);
    if(sharpen > 1 && F.Convolute){
      const a = Math.min(1.5, sharpen / 100 * 1.5);
      add(new F.Convolute({ matrix: [0, -a, 0, -a, 1 + 4 * a, -a, 0, -a, 0] }));
    }
    if(number(manual.blur) > 1 && F.Blur) add(new F.Blur({ blur: Math.min(1, number(manual.blur) / 100) }));

    return out;
  }

  function applyFilters(img){
    try {
      const result = img.applyFilters();
      if(result && typeof result.then === "function") result.then(() => canvas.requestRenderAll());
    } catch(e){}
    canvas.requestRenderAll();
  }

  function rebuild(img){
    if(!img || !isImage(img)) return;
    img.filters = filtersFor(toneOf(img));
    applyFilters(img);
  }

  function applyAdjustment(img, name, value){
    if(!img || !ADJUSTABLE[name]) return false;
    const number = Number(value);
    if(!isFinite(number)) return false;
    toneOf(img).manual[name] = number;
    rebuild(img);
    return true;
  }

  function readAdjustment(img, name){
    return Number(toneOf(img).manual[name]) || 0;
  }

  function applyPreset(name){
    if(!PRESETS[name]) return false;
    const targets = targetImages();
    if(!targets.length){ toast("Open a photo first."); return false; }
    targets.forEach(img => {
      toneOf(img).look = name;
      rebuild(img);
    });
    commit("Preset · " + PRESETS[name].label);
    refreshInspector();
    return true;
  }

  function resetAdjust(){
    const img = mainImage();
    if(!img){ toast("Select a photo layer first."); return false; }
    img.photoTone = { look: "original", manual: {}, curves: {}, levels: { black: 0, white: 255, gamma: 1 } };
    rebuild(img);
    commit("Reset adjustments");
    refreshInspector();
    return true;
  }

  function curveChannel(){
    const el = $("#photo-curve-channel");
    return el && CURVE_CHANNELS.indexOf(el.value) >= 0 ? el.value : "rgb";
  }

  function applySCurve(){
    const img = mainImage();
    if(!img){ toast("Select a photo layer first."); return false; }
    const tone = toneOf(img);
    tone.curves[curveChannel()] = CURVE_S.map(point => point.slice());
    rebuild(img);
    commit("Curves · S-curve");
    refreshInspector();
    return true;
  }

  function resetCurves(){
    const img = mainImage();
    if(!img){ toast("Select a photo layer first."); return false; }
    const tone = toneOf(img);
    tone.curves = {};
    tone.levels = { black: 0, white: 255, gamma: 1 };
    rebuild(img);
    commit("Reset curves and levels");
    refreshInspector();
    return true;
  }

  function setLevel(name, value){
    const img = mainImage();
    if(!img || ["black", "white", "gamma"].indexOf(name) < 0) return false;
    const tone = toneOf(img);
    const number = Number(value);
    if(!isFinite(number)) return false;
    tone.levels[name] = name === "gamma" ? clamp(number, 0.1, 4) : clamp(Math.round(number), 0, 255);
    if(tone.levels.black >= tone.levels.white) tone.levels.white = Math.min(255, tone.levels.black + 1);
    rebuild(img);
    return true;
  }

  function autoEnhance(){
    const img = mainImage();
    if(!img){ toast("Select a photo layer first."); return false; }
    const element = img.getElement ? img.getElement() : null;
    if(!element) return false;
    try {
      const small = document.createElement("canvas");
      small.width = 48;
      small.height = 48;
      const ctx = small.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(element, 0, 0, 48, 48);
      const data = ctx.getImageData(0, 0, 48, 48).data;
      let sum = 0;
      let sumSq = 0;
      let count = 0;
      for(let i = 0; i < data.length; i += 4){
        const luma = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
        sum += luma;
        sumSq += luma * luma;
        count++;
      }
      const mean = sum / Math.max(1, count);
      const deviation = Math.sqrt(Math.max(0, sumSq / Math.max(1, count) - mean * mean));
      const manual = toneOf(img).manual;
      manual.brightness = clamp((0.5 - mean) * 0.7, -0.35, 0.35);
      manual.contrast = clamp((0.22 - deviation) * 1.6, -0.2, 0.5);
      rebuild(img);
      commit("Auto enhance");
      refreshInspector();
      return true;
    } catch(e){
      toast("This photo could not be measured.");
      return false;
    }
  }

  function addVignette(){
    if(!docW){ toast("Open a photo first."); return null; }
    if(!fabric.Gradient){ toast("The canvas engine has no gradients."); return null; }
    const span = Math.max(docW, docH) * 0.78;
    const gradient = new fabric.Gradient({
      type: "radial",
      coords: { x1: docW / 2, y1: docH / 2, r1: 0, x2: docW / 2, y2: docH / 2, r2: span },
      colorStops: [
        { offset: 0, color: "rgba(0,0,0,0)" },
        { offset: 0.62, color: "rgba(0,0,0,0.06)" },
        { offset: 1, color: "rgba(0,0,0,0.55)" }
      ]
    });
    const layer = new fabric.Rect({
      left: 0, top: 0, width: docW, height: docH,
      fill: gradient, strokeWidth: 0,
      selectable: true, evented: true,
      photoLabel: "Vignette"
    });
    canvas.add(layer);
    setTool("move");
    canvas.setActiveObject(layer);
    canvas.requestRenderAll();
    commit("Vignette");
    refreshInspector();
    return layer;
  }

  function beginCompare(){
    if(!docW || comparing) return;
    comparing = true;
    canvas.getObjects().forEach(o => {
      if(isImage(o) && o.filters && o.filters.length){
        o.photoToneSaved = o.filters;
        o.filters = [];
      }
    });
    canvas.requestRenderAll();
    const button = $("#photo-compare");
    if(button) button.classList.add("on");
  }

  function endCompare(){
    if(!comparing) return;
    comparing = false;
    canvas.getObjects().forEach(o => {
      if(isImage(o) && o.photoToneSaved){
        o.filters = o.photoToneSaved;
        delete o.photoToneSaved;
      }
    });
    canvas.requestRenderAll();
    const button = $("#photo-compare");
    if(button) button.classList.remove("on");
  }

  /* ------------------------------------------------------------------ crop */

  function removeCrop(){
    if(cropEl){ cropEl.remove(); cropEl = null; }
    if(cropBar) cropBar.hidden = true;
    updateCropReadout();
  }

  function buildCrop(){
    if(!docW){ toast("Open a photo first."); return; }
    removeCrop();
    const container = $(".canvas-container", stage);
    if(!container) return;
    const width = container.clientWidth;
    const height = container.clientHeight;
    if(!width || !height) return;

    cropEl = document.createElement("div");
    cropEl.className = "photo-crop";
    Object.assign(cropEl.style, {
      left: Math.round(width * 0.1) + "px",
      top: Math.round(height * 0.1) + "px",
      width: Math.round(width * 0.8) + "px",
      height: Math.round(height * 0.8) + "px"
    });
    ["v1", "v2", "h1", "h2"].forEach(cls => {
      const guide = document.createElement("span");
      guide.className = "pc-g " + cls;
      cropEl.appendChild(guide);
    });
    ["nw", "ne", "sw", "se"].forEach(position => {
      const handle = document.createElement("span");
      handle.className = "pc-h " + position;
      handle.dataset.h = position;
      cropEl.appendChild(handle);
    });
    cropEl.addEventListener("pointerdown", e => {
      if(e.target.dataset && e.target.dataset.h) startCropDrag(e, e.target.dataset.h);
      else startCropDrag(e, "move");
    });
    container.appendChild(cropEl);
    if(cropBar) cropBar.hidden = false;

    canvas.selection = false;
    canvas.discardActiveObject();
    canvas.forEachObject(o => { o.selectable = false; o.evented = false; });
    canvas.requestRenderAll();
    if(cropRatio) resizeCropToRatio();
    updateCropReadout();
  }

  function resizeCropToRatio(){
    if(!cropEl || !cropRatio) return;
    const wrap = cropEl.parentElement;
    if(!wrap) return;
    const maxW = wrap.clientWidth;
    const maxH = wrap.clientHeight;
    const centreX = (parseFloat(cropEl.style.left) || 0) + (parseFloat(cropEl.style.width) || 0) / 2;
    const centreY = (parseFloat(cropEl.style.top) || 0) + (parseFloat(cropEl.style.height) || 0) / 2;
    let width = parseFloat(cropEl.style.width) || maxW * 0.8;
    let height = width / cropRatio;
    if(height > maxH){ height = maxH; width = height * cropRatio; }
    if(width > maxW){ width = maxW; height = width / cropRatio; }
    const left = Math.max(0, Math.min(maxW - width, centreX - width / 2));
    const top = Math.max(0, Math.min(maxH - height, centreY - height / 2));
    Object.assign(cropEl.style, {
      left: left + "px", top: top + "px", width: width + "px", height: height + "px"
    });
    updateCropReadout();
  }

  function startCropDrag(e, mode){
    if(!cropEl) return;
    e.preventDefault();
    const wrap = cropEl.parentElement;
    const maxW = wrap.clientWidth;
    const maxH = wrap.clientHeight;
    const start = {
      x: e.clientX,
      y: e.clientY,
      left: parseFloat(cropEl.style.left) || 0,
      top: parseFloat(cropEl.style.top) || 0,
      width: parseFloat(cropEl.style.width) || MIN_CROP,
      height: parseFloat(cropEl.style.height) || MIN_CROP
    };

    function onMove(ev){
      const dx = ev.clientX - start.x;
      const dy = ev.clientY - start.y;
      let left = start.left;
      let top = start.top;
      let width = start.width;
      let height = start.height;

      if(mode === "move"){
        left += dx;
        top += dy;
      } else {
        if(mode.indexOf("w") !== -1){ left += dx; width -= dx; }
        if(mode.indexOf("n") !== -1){ top += dy; height -= dy; }
        if(mode.indexOf("e") !== -1) width += dx;
        if(mode.indexOf("s") !== -1) height += dy;
        if(width < MIN_CROP){ if(mode.indexOf("w") !== -1) left = start.left + start.width - MIN_CROP; width = MIN_CROP; }
        if(height < MIN_CROP){ if(mode.indexOf("n") !== -1) top = start.top + start.height - MIN_CROP; height = MIN_CROP; }
      }

      if(cropRatio){
        if(mode === "move"){
          width = start.width;
          height = start.height;
        } else if(mode.indexOf("e") !== -1 || mode.indexOf("w") !== -1){
          height = width / cropRatio;
        } else {
          width = height * cropRatio;
        }
        if(mode.indexOf("n") !== -1) top = start.top + start.height - height;
        if(mode.indexOf("w") !== -1) left = start.left + start.width - width;
        if(width > maxW){ width = maxW; height = width / cropRatio; }
        if(height > maxH){ height = maxH; width = height * cropRatio; }
        left = Math.max(0, Math.min(maxW - width, left));
        top = Math.max(0, Math.min(maxH - height, top));
      } else {
        left = Math.max(0, Math.min(maxW - width, left));
        top = Math.max(0, Math.min(maxH - height, top));
        width = Math.min(width, maxW - left);
        height = Math.min(height, maxH - top);
      }

      Object.assign(cropEl.style, {
        left: left + "px", top: top + "px", width: width + "px", height: height + "px"
      });
      updateCropReadout();
    }
    function onUp(){
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onUp);
    }
    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
  }

  function updateCropReadout(){
    const el = $("#photo-crop-size");
    if(!el) return;
    if(!cropEl || !docW){ el.textContent = "0 × 0 px"; return; }
    const z = canvas.getZoom() || 1;
    const width = Math.round((parseFloat(cropEl.style.width) || 0) / z);
    const height = Math.round((parseFloat(cropEl.style.height) || 0) / z);
    el.textContent = width + " × " + height + " px";
  }

  function ratioValue(value){
    if(value === "free") return 0;
    if(value === "original") return docW && docH ? docW / docH : 0;
    const parts = String(value).split(":");
    const a = Number(parts[0]);
    const b = Number(parts[1]);
    return a > 0 && b > 0 ? a / b : 0;
  }

  function setCropRatio(value){
    cropRatio = ratioValue(value);
    if(cropEl) resizeCropToRatio();
    updateCropReadout();
    return cropRatio;
  }

  function applyCrop(){
    if(!cropEl || !docW) return;
    const z = canvas.getZoom() || 1;
    let left = Math.round((parseFloat(cropEl.style.left) || 0) / z);
    let top = Math.round((parseFloat(cropEl.style.top) || 0) / z);
    let width = Math.round((parseFloat(cropEl.style.width) || 0) / z);
    let height = Math.round((parseFloat(cropEl.style.height) || 0) / z);

    left = Math.max(0, Math.min(docW - 1, left));
    top = Math.max(0, Math.min(docH - 1, top));
    width = Math.max(1, Math.min(docW - left, width));
    height = Math.max(1, Math.min(docH - top, height));

    if(active && !active.preCrop) active.preCrop = capture();
    removeCrop();
    canvas.getObjects().forEach(o => {
      o.left = (o.left || 0) - left;
      o.top = (o.top || 0) - top;
      o.setCoords();
    });
    docW = width;
    docH = height;
    if(active){ active.docW = docW; active.docH = docH; }
    setTool("move");
    autoFit = true;
    if(stage.clientWidth) fitZoom();
    applyZoom();
    commit("Crop");
    refreshInspector();
  }

  /* Crop and canvas resize keep the pre-edit snapshot on the tab and in the
     saved project. The button restores it, so neither operation is a dead end. */
  function reCrop(){
    const saved = active && active.preCrop;
    if(!saved){ toast("There is no earlier crop to restore."); return false; }
    if(cropEl) removeCrop();
    restore(saved, true);
    active.preCrop = null;
    setTool("crop");
    toast("Earlier crop restored — adjust it and apply again.");
    return true;
  }

  function resizeCanvas(width, height){
    if(!docW) return false;
    const w = Math.max(1, Math.round(Number(width) || docW));
    const h = Math.max(1, Math.round(Number(height) || docH));
    if(w === docW && h === docH) return false;
    if(active && !active.preResize) active.preResize = capture();
    docW = w;
    docH = h;
    if(active){ active.docW = docW; active.docH = docH; }
    autoFit = true;
    if(stage.clientWidth) fitZoom();
    applyZoom();
    commit("Resize canvas");
    refreshInspector();
    return true;
  }

  function reResize(){
    const saved = active && active.preResize;
    if(!saved){ toast("There is no earlier canvas size to restore."); return false; }
    restore(saved);
    active.preResize = null;
    toast("Earlier canvas size restored.");
    return true;
  }

  function cancelCrop(){
    removeCrop();
    setTool("move");
  }

  /* ------------------------------------------------------------- annotate */

  function annotColour(){
    const el = $("#photo-annot-color");
    return el && el.value ? el.value : "#e03131";
  }

  function addArrow(){
    if(!docW){ toast("Open a photo first."); return null; }
    const length = Math.max(56, Math.round(Math.min(docW, docH) * 0.42));
    const height = Math.max(20, Math.round(length * 0.34));
    const head = Math.max(12, Math.round(length * 0.32));
    const shaftTop = Math.round(height * 0.28);
    const shaftBottom = Math.round(height * 0.72);
    const d = "M 0 " + shaftTop + " L " + (length - head) + " " + shaftTop +
      " L " + (length - head) + " 0 L " + length + " " + (height / 2) +
      " L " + (length - head) + " " + height + " L " + (length - head) + " " + shaftBottom +
      " L 0 " + shaftBottom + " Z";
    const arrow = new fabric.Path(d, {
      left: docW * 0.16,
      top: docH * 0.28,
      fill: annotColour(),
      strokeWidth: 0,
      photoLabel: "Arrow"
    });
    canvas.add(arrow);
    setTool("move");
    canvas.setActiveObject(arrow);
    canvas.requestRenderAll();
    commit("Add arrow");
    refreshInspector();
    return arrow;
  }

  function addBadge(){
    if(!docW){ toast("Open a photo first."); return null; }
    badgeCount += 1;
    const radius = Math.max(14, Math.round(Math.min(docW, docH) * 0.055));
    const disc = new fabric.Circle({
      radius: radius, fill: annotColour(),
      left: 0, top: 0, originX: "center", originY: "center"
    });
    const label = new fabric.IText(String(badgeCount), {
      fontSize: Math.round(radius * 1.15),
      fill: "#ffffff",
      fontFamily: "Segoe UI",
      fontWeight: "bold",
      left: 0, top: 0, originX: "center", originY: "center"
    });
    const group = new fabric.Group([disc, label], {
      left: docW * 0.12 + (badgeCount - 1) * radius * 2.6,
      top: docH * 0.12,
      photoLabel: "Step " + badgeCount,
      photoBadge: badgeCount
    });
    canvas.add(group);
    setTool("move");
    canvas.setActiveObject(group);
    canvas.requestRenderAll();
    commit("Add step " + badgeCount);
    refreshInspector();
    return group;
  }

  function setRedact(on){
    redactMode = !!on;
    const button = $("#photo-redact");
    if(button) button.classList.toggle("on", redactMode);
    if(canvas){
      const interactive = tool !== "brush" && tool !== "crop" && !redactMode;
      canvas.selection = interactive;
      canvas.forEachObject(o => {
        o.selectable = interactive && !o.photoLocked;
        o.evented = interactive && !o.photoLocked;
      });
      canvas.defaultCursor = redactMode ? "crosshair" : "default";
      canvas.requestRenderAll();
    }
    if(redactMode) toast("Drag a box over the detail to redact.");
  }

  function redactRegion(left, top, width, height){
    if(!docW) return Promise.resolve(false);
    const x = Math.max(0, Math.round(left));
    const y = Math.max(0, Math.round(top));
    const w = Math.max(4, Math.min(docW - x, Math.round(width)));
    const h = Math.max(4, Math.min(docH - y, Math.round(height)));
    return flatSnapshot().then(image => {
      const patchCanvas = document.createElement("canvas");
      patchCanvas.width = w;
      patchCanvas.height = h;
      patchCanvas.getContext("2d").drawImage(image, x, y, w, h, 0, 0, w, h);
      const patch = new fabric.Image(patchCanvas, {
        left: x, top: y, originX: "left", originY: "top", photoLabel: "Redacted"
      });
      if(F.Pixelate) patch.filters = [new F.Pixelate({ blocks: Math.max(6, Math.round(Math.min(w, h) / 10)) })];
      const applied = patch.applyFilters ? patch.applyFilters() : null;
      const finish = () => {
        canvas.add(patch);
        patch.setCoords();
        canvas.requestRenderAll();
        commit("Redact region");
        refreshInspector();
      };
      if(applied && typeof applied.then === "function") return applied.then(finish).then(() => true);
      finish();
      return true;
    }).catch(() => false);
  }

  function flatSnapshot(){
    const url = exportDataURL("png", 1, 1);
    return new Promise((resolve, reject) => {
      if(!url){ reject(new Error("no canvas")); return; }
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("cannot read canvas"));
      image.src = url;
    });
  }

  /* ----------------------------------------------------------- eyedropper */

  function pickColourAt(x, y){
    if(!docW) return Promise.resolve(false);
    return flatSnapshot().then(image => {
      const sample = document.createElement("canvas");
      sample.width = docW;
      sample.height = docH;
      const ctx = sample.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(image, 0, 0);
      const px = Math.max(0, Math.min(docW - 1, Math.round(x)));
      const py = Math.max(0, Math.min(docH - 1, Math.round(y)));
      const data = ctx.getImageData(px, py, 1, 1).data;
      const hex = "#" + [data[0], data[1], data[2]]
        .map(value => value.toString(16).padStart(2, "0")).join("");
      applyPicked(hex);
      return hex;
    }).catch(() => false);
  }

  function applyPicked(hex){
    const targetEl = $("#photo-pick-target");
    const target = targetEl ? targetEl.value : "text";
    const selected = canvas.getActiveObject();
    if(target === "text"){
      const el = $("#photo-text-color");
      if(el) el.value = hex;
      if(isText(selected)){ selected.set({ fill: hex }); canvas.requestRenderAll(); }
    } else if(target === "brush"){
      const el = $("#photo-brush-color");
      if(el) el.value = hex;
      if(canvas.freeDrawingBrush) canvas.freeDrawingBrush.color = hex;
    } else if(target === "shape"){
      const el = $("#photo-shape-fill");
      if(el) el.value = hex;
      if(isShape(selected)){ selected.set({ fill: hex }); canvas.requestRenderAll(); }
    } else {
      const el = $("#photo-annot-color");
      if(el) el.value = hex;
    }
    const swatch = $("#photo-pick-swatch");
    if(swatch) swatch.style.background = hex;
    toast("Picked " + hex);
  }

  /* ----------------------------------------------------------------- tools */

  function stepBrush(delta){
    const el = $("#photo-brush-size");
    if(!el) return;
    const value = Math.max(1, Math.min(80, (Number(el.value) || 8) + delta));
    el.value = String(value);
    const out = $("#photo-brush-size-v");
    if(out) out.textContent = String(value);
    if(canvas.freeDrawingBrush) canvas.freeDrawingBrush.width = value;
  }

  function setTool(name){
    if(!canvas) return;
    if((name === "crop" || name === "annotate" || name === "pick" || name === "adjust") && !docW){
      toast("Open a photo first.");
      name = "move";
    }
    if(tool === "crop" && name !== "crop") removeCrop();
    if(name !== "annotate" && redactMode) setRedact(false);
    tool = name;

    $$(".photo-tool").forEach(b => b.classList.toggle("on", b.dataset.tool === name));
    canvas.isDrawingMode = name === "brush";
    canvas.selection = name !== "brush" && name !== "crop" && !redactMode;
    canvas.forEachObject(selectableForTool);

    if(name === "brush"){
      if(!canvas.freeDrawingBrush) canvas.freeDrawingBrush = new fabric.PencilBrush(canvas);
      const colour = $("#photo-brush-color");
      const size = $("#photo-brush-size");
      if(colour) canvas.freeDrawingBrush.color = colour.value;
      if(size) canvas.freeDrawingBrush.width = Number(size.value) || 8;
      canvas.discardActiveObject();
      canvas.requestRenderAll();
    }
    canvas.defaultCursor = (name === "crop" || name === "pick") ? "crosshair" : "default";
    if(name === "crop") buildCrop();

    ["move", "crop", "adjust", "filters", "text", "shapes", "annotate", "brush", "pick"].forEach(item => {
      const section = $("#pp-tool-" + item);
      if(section) section.hidden = item !== name;
    });
    refreshInspector();
  }

  /* ------------------------------------------------------------- inspector */

  function scheduleInspector(){
    clearTimeout(inspectorTimer);
    inspectorTimer = setTimeout(refreshInspector, 80);
  }

  function colorValue(value, fallback){
    return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
  }

  function syncAdjust(){
    const target = mainImage();
    const hint = $("#pp-adjust-target");
    if(hint) hint.textContent = target
      ? "Editing " + objectLabel(target) + ". Select another photo layer to change it instead."
      : "Open a photo and select its layer.";
    ADJUST_NAMES.forEach(name => {
      const input = $("#photo-adj-" + name);
      const out = $("#photo-adj-" + name + "-v");
      if(!input) return;
      input.disabled = !target;
      const raw = target ? readAdjustment(target, name) : 0;
      const shown = Math.round(SCALED[name] ? raw * 100 : raw);
      input.value = String(shown);
      if(out) out.textContent = String(shown);
    });
    if(presetsHost && target){
      const look = toneOf(target).look;
      $$(".pp-preset", presetsHost).forEach(b => b.classList.toggle("on", b.dataset.preset === look));
    }
    const levels = target ? toneOf(target).levels : { black: 0, white: 255, gamma: 1 };
    [["photo-level-black", "black"], ["photo-level-white", "white"]].forEach(pair => {
      const input = $("#" + pair[0]);
      if(input){
        input.disabled = !target;
        input.value = String(levels[pair[1]]);
      }
      const out = $("#" + pair[0] + "-v");
      if(out) out.textContent = String(levels[pair[1]]);
    });
    const gamma = $("#photo-level-gamma");
    if(gamma){
      gamma.disabled = !target;
      gamma.value = String(Math.round((levels.gamma || 1) * 100));
    }
    const gammaOut = $("#photo-level-gamma-v");
    if(gammaOut) gammaOut.textContent = Number(levels.gamma || 1).toFixed(2);
    const curveButton = $("#photo-curve-reset");
    if(curveButton) curveButton.disabled = !target;
  }

  function syncText(o){
    const font = $("#photo-font");
    const size = $("#photo-font-size");
    const colour = $("#photo-text-color");
    if(font){
      const family = o.fontFamily || "Georgia";
      if(!Array.from(font.options).some(option => option.value === family)){
        const option = document.createElement("option");
        option.value = family;
        option.textContent = family;
        font.appendChild(option);
      }
      font.value = family;
    }
    if(size) size.value = String(Math.round(o.fontSize || 40));
    if(colour) colour.value = colorValue(o.fill, "#ffffff");
    const bold = $("#photo-text-bold");
    const italic = $("#photo-text-italic");
    if(bold) bold.classList.toggle("on", o.fontWeight === "bold");
    if(italic) italic.classList.toggle("on", o.fontStyle === "italic");
  }

  function syncShape(o){
    const fill = $("#photo-shape-fill");
    const stroke = $("#photo-shape-stroke");
    const width = $("#photo-shape-width");
    const out = $("#photo-shape-width-v");
    if(fill) fill.value = colorValue(o.fill, "#f2c35b");
    if(stroke) stroke.value = colorValue(o.stroke, "#241f35");
    if(width) width.value = String(Math.round(o.strokeWidth || 0));
    if(out) out.textContent = String(Math.round(o.strokeWidth || 0));
  }

  function syncOpacity(){
    const input = $("#photo-opacity");
    const out = $("#photo-opacity-v");
    const selected = canvas.getActiveObject();
    if(!input) return;
    input.disabled = !selected;
    const value = selected ? Math.round((selected.opacity == null ? 1 : selected.opacity) * 100) : 100;
    input.value = String(value);
    if(out) out.textContent = String(value);
    const blend = $("#photo-blend");
    if(blend){
      blend.disabled = !selected;
      blend.value = selected && selected.globalCompositeOperation ? selected.globalCompositeOperation : "source-over";
    }
  }

  function syncCanvas(){
    const size = $("#photo-size");
    const bg = $("#photo-bg");
    const has = !!docW;
    if(size) size.textContent = has
      ? docW + " × " + docH + " px" + (canvas.backgroundColor ? "" : " · transparent")
      : "No canvas";
    const width = $("#photo-canvas-w");
    const height = $("#photo-canvas-h");
    if(width){ width.disabled = !has; if(has) width.value = String(docW); }
    if(height){ height.disabled = !has; if(has) height.value = String(docH); }
    const resize = $("#photo-canvas-apply");
    if(resize) resize.disabled = !has;
    const revert = $("#photo-canvas-revert");
    if(revert) revert.disabled = !(active && active.preResize);
    if(bg){
      bg.disabled = !has;
      if(typeof canvas.backgroundColor === "string") bg.value = colorValue(canvas.backgroundColor, "#ffffff");
    }
  }

  function syncImage(image){
    const label = $("#pp-image-name");
    if(label) label.textContent = objectLabel(image);
    const straightenInput = $("#photo-straighten");
    const angle = Number(image.photoStraighten) || 0;
    if(straightenInput) straightenInput.value = String(Math.round(angle));
    updateStraightenLabel(angle);
    const revert = $("#photo-revert");
    if(revert) revert.disabled = !(active && active.source);
  }

  function renderLayers(){
    const host = $("#pp-layers");
    if(!host) return;
    host.innerHTML = "";
    const objects = canvas.getObjects().slice().reverse();
    if(!objects.length){
      const empty = document.createElement("p");
      empty.className = "pp-empty";
      empty.textContent = "No layers yet — open a photo or start a new canvas.";
      host.appendChild(empty);
      return;
    }
    const selected = canvas.getActiveObject();
    objects.forEach(o => {
      const row = document.createElement("div");
      row.className = "pp-layer" + (o === selected ? " on" : "");

      const eye = document.createElement("button");
      eye.className = "pp-mini" + (o.visible === false ? " off" : "");
      eye.title = o.visible === false ? "Show layer" : "Hide layer";
      eye.textContent = o.visible === false ? "○" : "●";
      eye.addEventListener("click", e => {
        e.stopPropagation();
        o.visible = o.visible === false;
        canvas.requestRenderAll();
        commit("Layer visibility");
        refreshInspector();
      });

      const main = document.createElement("button");
      main.className = "pp-layer-main";
      main.title = "Select " + objectLabel(o) + " (double-click to rename)";
      const icon = document.createElement("span");
      icon.className = "ic";
      icon.textContent = objectIcon(o);
      const nm = document.createElement("span");
      nm.className = "nm";
      nm.textContent = objectLabel(o);
      main.append(icon, nm);
      main.addEventListener("click", () => selectObject(o));
      main.addEventListener("dblclick", () => renameLayer(o));

      const lock = document.createElement("button");
      lock.className = "pp-mini" + (o.photoLocked ? " off" : "");
      lock.title = o.photoLocked ? "Unlock layer" : "Lock layer";
      lock.textContent = o.photoLocked ? "🔒" : "🔓";
      lock.addEventListener("click", e => { e.stopPropagation(); toggleLock(o); });

      const up = document.createElement("button");
      up.className = "pp-mini";
      up.title = "Bring forward";
      up.textContent = "↑";
      up.addEventListener("click", e => { e.stopPropagation(); nudgeLayer(o, 1); });

      const down = document.createElement("button");
      down.className = "pp-mini";
      down.title = "Send backward";
      down.textContent = "↓";
      down.addEventListener("click", e => { e.stopPropagation(); nudgeLayer(o, -1); });

      const del = document.createElement("button");
      del.className = "pp-mini";
      del.title = "Delete layer";
      del.textContent = "✕";
      del.addEventListener("click", e => { e.stopPropagation(); deleteObject(o); });

      row.append(eye, main, lock, up, down, del);
      host.appendChild(row);
    });
  }

  function refreshInspector(){
    if(!canvas) return;
    const selected = canvas.getActiveObject();
    const text = selected && isText(selected) ? selected : null;
    const shape = selected && isShape(selected) ? selected : null;
    const image = selected && isImage(selected) ? selected : null;

    const textProps = $("#pp-text-props");
    const shapeProps = $("#pp-shape-props");
    const imageProps = $("#pp-image-props");
    if(textProps) textProps.hidden = !text;
    if(shapeProps) shapeProps.hidden = !shape;
    if(imageProps) imageProps.hidden = !image;
    if(text) syncText(text);
    if(shape) syncShape(shape);
    if(image) syncImage(image);
    syncAdjust();
    syncOpacity();
    syncCanvas();
    renderLayers();
    paintSaved();
  }

  /* --------------------------------------------------------------- actions */

  const FONTS = ["Georgia", "Arial", "Verdana", "Trebuchet MS", "Times New Roman", "Courier New", "Segoe UI", "Cinzel"];

  function addText(text){
    if(!docW){ toast("Open a photo or start a canvas first."); return null; }
    const layer = new fabric.IText(text || "Double-click to edit", {
      left: docW * 0.12,
      top: docH * 0.38,
      fontSize: Math.max(24, Math.round(docW / 18)),
      fill: "#ffffff",
      fontFamily: "Georgia",
      shadow: new fabric.Shadow({ color: "rgba(0,0,0,0.45)", blur: 8, offsetY: 2 }),
      name: "Text"
    });
    canvas.add(layer);
    setTool("move");
    canvas.setActiveObject(layer);
    canvas.requestRenderAll();
    commit("Add text");
    refreshInspector();
    return layer;
  }

  function addShape(kind){
    if(!docW){ toast("Open a photo or start a canvas first."); return null; }
    const size = Math.max(24, Math.round(Math.min(docW, docH) * 0.35));
    const fill = $("#photo-shape-fill");
    const stroke = $("#photo-shape-stroke");
    const strokeWidth = $("#photo-shape-width");
    const common = {
      left: (docW - size) / 2,
      top: (docH - size) / 2,
      fill: fill ? fill.value : "#f2c35b",
      stroke: stroke ? stroke.value : "#241f35",
      strokeWidth: strokeWidth ? Number(strokeWidth.value) || 0 : 0
    };
    const shape = kind === "ellipse"
      ? new fabric.Ellipse(Object.assign({ rx: size / 2, ry: size / 2 }, common))
      : new fabric.Rect(Object.assign({ width: size, height: size }, common));
    canvas.add(shape);
    setTool("move");
    canvas.setActiveObject(shape);
    canvas.requestRenderAll();
    commit("Add " + (kind === "ellipse" ? "ellipse" : "rectangle"));
    refreshInspector();
    return shape;
  }

  function nativeMultiplier(){
    const img = baseImage();
    const scaleX = img && img.scaleX ? Math.abs(img.scaleX) : 1;
    return scaleX > 0 ? 1 / scaleX : 1;
  }

  function exportDataURL(format, quality, scale){
    if(!docW) return null;
    const fmt = format === "jpeg" ? "jpeg" : "png";
    let multiplier = 1;
    if(scale === "native"){
      multiplier = nativeMultiplier();
    } else if(scale != null){
      multiplier = Math.max(0.1, Number(scale) || 1);
    }
    multiplier = Math.min(multiplier, MAX_EXPORT / Math.max(1, Math.max(docW, docH)));
    const oldBg = canvas.backgroundColor;
    const oldZoom = canvas.getZoom() || 1;
    canvas.setZoom(1);
    canvas.setDimensions({ width: docW, height: docH });
    if(fmt === "jpeg" && !oldBg) canvas.backgroundColor = "#ffffff";
    canvas.renderAll();
    let url = null;
    try {
      url = canvas.toDataURL({ format: fmt, quality: quality || 0.92, multiplier: multiplier });
    } finally {
      canvas.backgroundColor = oldBg;
      canvas.setZoom(oldZoom);
      applyZoom();
    }
    return url;
  }

  function scaleOptions(){
    const options = [["1", "Canvas size · " + docW + " × " + docH]];
    const native = nativeMultiplier();
    if(native > 1.05){
      options.push(["native", "Original photo · " +
        Math.round(docW * native) + " × " + Math.round(docH * native)]);
    }
    options.push(["2", "2× · " + (docW * 2) + " × " + (docH * 2)]);
    return options;
  }

  function batchExport(){
    const api = photoApi();
    if(!api){ toast("Saved photos live in the desktop app."); return; }
    api.list().then(projects => {
      const body = document.createElement("div");
      const hint = document.createElement("p");
      hint.className = "pp-hint";
      hint.textContent = "Choose the open photos and saved projects to export.";
      body.appendChild(hint);
      const rows = [];
      if(tabs.length){
        const title = document.createElement("h4");
        title.textContent = "Open photos";
        body.appendChild(title);
        tabs.forEach(tab => {
          const row = document.createElement("label");
          row.className = "pp-check";
          const box = document.createElement("input");
          box.type = "checkbox";
          box.value = "tab:" + tabs.indexOf(tab);
          const name = document.createElement("span");
          name.textContent = tab.name || "Photo";
          row.append(box, name);
          body.appendChild(row);
          rows.push({ box, kind: "tab", tab });
        });
      }
      if(projects.length){
        const title = document.createElement("h4");
        title.textContent = "Saved projects";
        body.appendChild(title);
        projects.forEach(item => {
          const row = document.createElement("label");
          row.className = "pp-check";
          const box = document.createElement("input");
          box.type = "checkbox";
          box.value = "project:" + item.id;
          const name = document.createElement("span");
          name.textContent = (item.name || "Photo") + (item.pinned ? " · pinned" : "");
          row.append(box, name);
          body.appendChild(row);
          rows.push({ box, kind: "project", id: item.id, name: item.name || "Photo" });
        });
      }
      if(!rows.length){
        toast("There are no photos to export.");
        return;
      }
      const fields = document.createElement("div");
      fields.className = "pp-row";
      const fmt = document.createElement("select");
      [["png", "PNG"], ["jpeg", "JPEG"]].forEach(pair => {
        const option = document.createElement("option");
        option.value = pair[0];
        option.textContent = pair[1];
        fmt.appendChild(option);
      });
      const scale = document.createElement("select");
      scale.innerHTML = "<option value=\"1\">1×</option><option value=\"2\">2×</option><option value=\"native\">Original size</option>";
      fields.append(fmt, scale);
      body.appendChild(fields);
      ui.modal({
        title: "Batch export",
        body,
        actions: [
          { label: "Cancel" },
          { label: "Export selected", primary: true, getValue: () => ({
              picks: rows.filter(row => row.box.checked),
              format: fmt.value,
              scale: scale.value
            }) }
        ]
      }).then(opts => {
        if(!opts || !opts.picks.length){ if(opts) toast("Select at least one photo."); return; }
        runBatch(opts.picks, opts.format, opts.scale).catch(() => toast("Batch export failed."));
      });
    }).catch(() => toast("Saved photos could not be listed."));
  }

  async function runBatch(picks, format, scale){
    const original = active;
    const results = [];
    for(let index = 0; index < picks.length; index++){
      const pick = picks[index];
      toast("Exporting " + (index + 1) + " of " + picks.length + "…");
      try {
        let tab = pick.tab;
        let opened = null;
        if(pick.kind === "project"){
          opened = tabs.length;
          const ok = await openProject(pick.id);
          if(!ok) throw new Error("project could not be opened");
          tab = tabs[tabs.length - 1];
        } else {
          activate(tab);
        }
        const value = scale === "native" ? "native" : Number(scale) || 1;
        const url = exportDataURL(format, 0.92, value);
        if(!url) throw new Error("empty image");
        const base = String(tab && tab.name || pick.name || "photo")
          .replace(/\.[a-z0-9]{1,5}$/i, "").replace(/[\\/:*?"<>|]+/g, "-");
        const suffix = format === "jpeg" ? ".jpg" : ".png";
        downloadDataUrl(base + "-batch-" + (index + 1) + suffix, url);
        results.push({ name: base, ok: true });
        if(opened != null && tabs.length > opened){
          closeTab(tabs[tabs.length - 1]);
        }
      } catch(e){
        results.push({ name: pick.name || (pick.tab && pick.tab.name) || "Photo", ok: false, error: String((e && e.message) || e) });
      }
    }
    if(original && tabs.indexOf(original) >= 0) activate(original);
    const failed = results.filter(result => !result.ok);
    const body = document.createElement("div");
    const summary = document.createElement("p");
    summary.textContent = results.length - failed.length + " exported · " + failed.length + " failed";
    body.appendChild(summary);
    failed.forEach(result => {
      const line = document.createElement("p");
      line.className = "pp-hint";
      line.textContent = result.name + " — " + (result.error || "could not be exported");
      body.appendChild(line);
    });
    ui.modal({ title: "Batch export finished", body, actions: [{ label: "Close" }] });
  }

  function exportPhoto(){
    if(!docW){ toast("Open a photo first."); return; }
    if(cropEl){ toast("Apply or cancel the crop first."); return; }

    const wrap = document.createElement("div");
    wrap.className = "field";
    const base = (nameEl.textContent || "photo")
      .replace(/\.(png|jpe?g|webp|gif|bmp)$/i, "")
      .replace(/\s+/g, "-");

    const nameLabel = document.createElement("label");
    nameLabel.textContent = "File name";
    const nameInput = document.createElement("input");
    nameInput.value = base + "-edited";
    nameInput.placeholder = "photo-edited";

    const formatLabel = document.createElement("label");
    formatLabel.textContent = "Format";
    const formatSelect = document.createElement("select");
    [["png", "PNG · lossless, keeps transparency"], ["jpeg", "JPEG · smaller file"]].forEach(pair => {
      const option = document.createElement("option");
      option.value = pair[0];
      option.textContent = pair[1];
      formatSelect.appendChild(option);
    });

    const scaleLabel = document.createElement("label");
    scaleLabel.textContent = "Size";
    const scaleSelect = document.createElement("select");
    scaleOptions().forEach(pair => {
      const option = document.createElement("option");
      option.value = pair[0];
      option.textContent = pair[1];
      scaleSelect.appendChild(option);
    });

    const qualityLabel = document.createElement("label");
    qualityLabel.textContent = "JPEG quality";
    const quality = document.createElement("input");
    quality.type = "range";
    quality.min = "40";
    quality.max = "100";
    quality.value = "92";
    qualityLabel.hidden = true;
    quality.hidden = true;
    const qualityOut = document.createElement("output");
    qualityOut.textContent = "92";
    qualityOut.hidden = true;
    quality.addEventListener("input", () => { qualityOut.textContent = quality.value; });
    formatSelect.addEventListener("change", () => {
      const jpeg = formatSelect.value === "jpeg";
      qualityLabel.hidden = !jpeg;
      quality.hidden = !jpeg;
      qualityOut.hidden = !jpeg;
    });

    const note = document.createElement("p");
    note.className = "pp-hint";
    note.style.marginTop = "10px";
    note.textContent = "Exported files carry no camera metadata, including GPS.";

    wrap.append(nameLabel, nameInput, formatLabel, formatSelect,
      scaleLabel, scaleSelect, qualityLabel, quality, qualityOut, note);

    ui.modal({
      title: "Export photo",
      body: wrap,
      actions: [
        { label: "Cancel" },
        { label: "Export", primary: true, getValue: () => ({
            name: (nameInput.value || base + "-edited").trim(),
            format: formatSelect.value,
            quality: Number(quality.value) / 100,
            scale: scaleSelect.value
          }) }
      ]
    }).then(opts => {
      if(!opts) return;
      const url = exportDataURL(opts.format, opts.quality, opts.scale === "native" ? "native" : Number(opts.scale) || 1);
      if(!url){ toast("Nothing to export."); return; }
      const clean = opts.name.replace(/\.(png|jpe?g)$/i, "") || "photo-edited";
      downloadDataUrl(clean + (opts.format === "jpeg" ? ".jpg" : ".png"), url);
      toast("Exported " + clean + (opts.format === "jpeg" ? ".jpg" : ".png"));
    });
  }

  /* A data URL becomes a Blob directly. `fetch()` would be simpler but it is a
     network API; the page's CSP allows none, so the canvas result is decoded
     here instead. */
  function dataUrlBlob(url){
    const text = String(url);
    const at = text.indexOf(",");
    if(at < 0) return null;
    const meta = text.slice(0, at);
    const mime = (meta.match(/^data:([^;,]+)/) || [])[1] || "image/png";
    if(/;base64/i.test(meta)){
      const bin = atob(text.slice(at + 1));
      const bytes = new Uint8Array(bin.length);
      for(let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new Blob([bytes], { type: mime });
    }
    return new Blob([decodeURIComponent(text.slice(at + 1))], { type: mime });
  }

  function copyImage(){
    if(!docW){ toast("Open a photo first."); return; }
    const url = exportDataURL("png", 1, 1);
    if(!url) return;
    if(!navigator.clipboard || !window.ClipboardItem){
      toast("This window cannot copy images.");
      return;
    }
    const blob = dataUrlBlob(url);
    if(!blob){ toast("The clipboard refused the image."); return; }
    navigator.clipboard.write([new ClipboardItem({ "image/png": blob })])
      .then(() => toast("Image copied to the clipboard"))
      .catch(() => toast("The clipboard refused the image."));
  }

  function sendTo(kind){
    if(!docW){ toast("Open a photo first."); return; }
    if(cropEl){ toast("Apply or cancel the crop first."); return; }
    const url = exportDataURL("png", 1, "native");
    if(!url) return;
    const title = ((nameEl.textContent || "Photo").replace(/\.[a-z0-9]{1,5}$/i, "") || "Photo").trim();
    if(!App.Bridge) return;
    if(kind === "docs") App.Bridge.photoToDoc({ dataUrl: url, title: title });
    else App.Bridge.photoToSlide({ dataUrl: url, title: title });
  }

  function revertPhoto(){
    if(!active || !active.source){ toast("This canvas has no original photo."); return; }
    const tab = active;
    const img = new Image();
    img.onload = () => {
      if(tab !== active) return;
      const nativeW = img.naturalWidth || img.width;
      const nativeH = img.naturalHeight || img.height;
      if(!nativeW || !nativeH) return;
      placeImage(img, tab.name, tab.source, nativeW, nativeH);
      renderPresetThumbs();
      toast("Reverted to the original photo");
    };
    img.onerror = () => toast("The original photo could not be read.");
    img.src = tab.source;
  }

  /* --------------------------------------------------------------- presets */

  function presetFilters(name){
    return filtersFor({ look: name, manual: {} });
  }

  function buildThumb(button, small){
    const name = button.dataset.preset;
    let holder = button.querySelector("img");
    if(!holder){
      holder = document.createElement("img");
      holder.alt = "";
      button.insertBefore(holder, button.firstChild);
    }
    try {
      const scratch = new fabric.StaticCanvas(null, { width: 120, height: 90 });
      const img = new fabric.Image(small, { left: 0, top: 0, originX: "left", originY: "top" });
      img.filters = presetFilters(name);
      const applied = img.applyFilters ? img.applyFilters() : null;
      const done = () => {
        scratch.add(img);
        scratch.renderAll();
        holder.src = scratch.toDataURL({ format: "jpeg", quality: 0.7 });
        if(scratch.dispose) scratch.dispose();
      };
      if(applied && typeof applied.then === "function") applied.then(done).catch(() => {});
      else done();
    } catch(e){}
  }

  function renderPresetThumbs(){
    if(!presetsHost || !active || !active.source) return;
    const tab = active;
    const image = new Image();
    image.onload = () => {
      if(tab !== active) return;
      const small = document.createElement("canvas");
      small.width = 120;
      small.height = 90;
      const ctx = small.getContext("2d");
      const scale = Math.max(120 / image.naturalWidth, 90 / image.naturalHeight);
      const width = image.naturalWidth * scale;
      const height = image.naturalHeight * scale;
      ctx.drawImage(image, (120 - width) / 2, (90 - height) / 2, width, height);
      $$(".pp-preset", presetsHost).forEach(button => buildThumb(button, small));
    };
    image.src = tab.source;
  }

  /* ------------------------------------------------------------------- ui */

  const fontSelect = $("#photo-font");
  if(fontSelect){
    FONTS.forEach(name => {
      const option = document.createElement("option");
      option.value = name;
      option.textContent = name;
      fontSelect.appendChild(option);
    });
  }

  const PRESET_BUTTONS = [
    ["original", "Original"], ["vivid", "Vivid"], ["warm", "Warm"], ["cool", "Cool"],
    ["mono", "Mono"], ["noir", "Noir"], ["sepia", "Sepia"], ["fade", "Fade"]
  ];
  PRESET_BUTTONS.forEach(pair => {
    const button = document.createElement("button");
    button.className = "pp-preset";
    button.dataset.preset = pair[0];
    button.title = pair[1] + " — stacks with the Adjust sliders";
    const label = document.createElement("span");
    label.textContent = pair[1];
    button.appendChild(label);
    button.addEventListener("click", () => {
      $$(".pp-preset", presetsHost).forEach(b => b.classList.toggle("on", b === button));
      applyPreset(pair[0]);
    });
    if(presetsHost) presetsHost.appendChild(button);
  });

  $$(".photo-tool").forEach(button => {
    button.addEventListener("click", () => setTool(button.dataset.tool));
  });

  const on = (id, event, handler) => {
    const el = $("#" + id);
    if(el) el.addEventListener(event, handler);
  };

  on("photo-open", "click", pickFile);
  on("photo-empty-open", "click", pickFile);
  on("photo-new", "click", newCanvas);
  on("photo-recent", "click", openRecent);
  on("photo-batch", "click", batchExport);
  on("photo-import-project", "click", () => {
    const input = $("#photo-project-file");
    if(input){ input.value = ""; input.click(); }
  });
  on("photo-project-file", "change", e => {
    const file = e.target.files && e.target.files[0];
    if(file) importProjectFile(file);
  });
  on("photo-resume", "click", resumeLast);
  on("photo-export", "click", exportPhoto);
  on("photo-copy", "click", copyImage);
  on("photo-to-docs", "click", () => sendTo("docs"));
  on("photo-to-slides", "click", () => sendTo("slides"));
  on("photo-file", "change", () => { if(fileInput.files[0]) openFile(fileInput.files[0]); });

  on("photo-zoom-in", "click", () => setZoom(zoom * 1.2));
  on("photo-zoom-out", "click", () => setZoom(zoom / 1.2));
  on("photo-fit", "click", fitNow);

  on("photo-undo", "click", () => App.history.undo(active ? active.scope : "photos"));
  on("photo-redo", "click", () => App.history.redo(active ? active.scope : "photos"));

  const compareButton = $("#photo-compare");
  if(compareButton){
    compareButton.addEventListener("pointerdown", e => { e.preventDefault(); beginCompare(); });
    ["pointerup", "pointerleave", "pointercancel"].forEach(event => {
      compareButton.addEventListener(event, endCompare);
    });
  }

  const dropTarget = stage;
  ["dragenter", "dragover"].forEach(event => dropTarget.addEventListener(event, e => {
    e.preventDefault();
    dropTarget.classList.add("dragging");
  }));
  ["dragleave", "drop"].forEach(event => dropTarget.addEventListener(event, e => {
    e.preventDefault();
    dropTarget.classList.remove("dragging");
  }));
  dropTarget.addEventListener("drop", e => {
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if(file) openFile(file);
  });

  dropTarget.addEventListener("wheel", e => {
    if(!e.ctrlKey || !docW) return;
    e.preventDefault();
    setZoom(zoom * (e.deltaY < 0 ? 1.08 : 0.92), { x: e.clientX, y: e.clientY });
  }, { passive: false });

  /* Space-drag pans; capture stops Fabric starting a selection instead. */
  stage.addEventListener("pointerdown", e => {
    if(!spaceHeld || !docW) return;
    e.preventDefault();
    e.stopPropagation();
    const start = { x: e.clientX, y: e.clientY, left: stage.scrollLeft, top: stage.scrollTop };
    stage.classList.add("grabbing");
    const move = ev => {
      stage.scrollLeft = start.left - (ev.clientX - start.x);
      stage.scrollTop = start.top - (ev.clientY - start.y);
    };
    const up = () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      stage.classList.remove("grabbing");
    };
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
  }, true);

  on("photo-add-text", "click", () => addText("Double-click to edit"));
  on("photo-add-rect", "click", () => addShape("rect"));
  on("photo-add-ellipse", "click", () => addShape("ellipse"));
  on("photo-arrow", "click", addArrow);
  on("photo-badge", "click", addBadge);
  on("photo-redact", "click", () => setRedact(!redactMode));

  on("photo-crop-apply", "click", applyCrop);
  on("photo-crop-cancel", "click", cancelCrop);
  on("photo-crop-readjust", "click", reCrop);
  on("photo-crop-ratio", "change", e => setCropRatio(e.target.value));

  on("photo-dup", "click", duplicateObject);
  on("photo-flip-x", "click", () => flipLayer("x"));
  on("photo-flip-y", "click", () => flipLayer("y"));
  on("photo-rotate-l", "click", () => rotateDoc(-1));
  on("photo-rotate-r", "click", () => rotateDoc(1));
  on("photo-flatten", "click", flatten);
  on("photo-group", "click", groupSelection);
  on("photo-ungroup", "click", ungroupSelection);
  on("photo-mask", "click", toggleMask);
  on("photo-revert", "click", revertPhoto);

  on("photo-auto", "click", autoEnhance);
  on("photo-vignette", "click", addVignette);
  on("photo-reset-adj", "click", resetAdjust);
  on("photo-curve-s", "click", applySCurve);
  on("photo-curve-reset", "click", resetCurves);
  ["black", "white"].forEach(name => {
    const input = $("#photo-level-" + name);
    const out = $("#photo-level-" + name + "-v");
    if(!input) return;
    input.addEventListener("input", () => {
      if(out) out.textContent = input.value;
      setLevel(name, input.value);
    });
    input.addEventListener("change", () => {
      if(mainImage()) commit("Levels " + name);
      refreshInspector();
    });
  });
  const gammaInput = $("#photo-level-gamma");
  const gammaOut = $("#photo-level-gamma-v");
  if(gammaInput){
    gammaInput.addEventListener("input", () => {
      const value = Number(gammaInput.value) / 100;
      if(gammaOut) gammaOut.textContent = value.toFixed(2);
      setLevel("gamma", value);
    });
    gammaInput.addEventListener("change", () => {
      if(mainImage()) commit("Levels gamma");
      refreshInspector();
    });
  }

  ADJUST_NAMES.forEach(name => {
    const input = $("#photo-adj-" + name);
    const out = $("#photo-adj-" + name + "-v");
    if(!input) return;
    input.addEventListener("input", () => {
      const img = mainImage();
      if(!img) return;
      const raw = Number(input.value);
      const value = SCALED[name] ? raw / 100 : raw;
      if(out) out.textContent = String(raw);
      applyAdjustment(img, name, value);
    });
    input.addEventListener("change", () => {
      if(mainImage()) commit("Adjust " + name);
      refreshInspector();
    });
  });

  on("photo-brush-color", "input", e => {
    if(canvas.freeDrawingBrush) canvas.freeDrawingBrush.color = e.target.value;
  });
  on("photo-brush-size", "input", e => {
    const value = Number(e.target.value) || 1;
    if(canvas.freeDrawingBrush) canvas.freeDrawingBrush.width = value;
    const out = $("#photo-brush-size-v");
    if(out) out.textContent = String(value);
  });

  on("photo-font", "change", e => {
    const o = canvas.getActiveObject();
    if(isText(o)){ o.set({ fontFamily: e.target.value }); canvas.requestRenderAll(); commit("Text font"); }
  });
  on("photo-font-size", "input", e => {
    const o = canvas.getActiveObject();
    if(!isText(o)) return;
    o.set({ fontSize: Math.max(6, Math.min(400, Number(e.target.value) || 40)) });
    canvas.requestRenderAll();
  });
  on("photo-font-size", "change", () => {
    if(isText(canvas.getActiveObject())) commit("Text size");
  });
  on("photo-text-color", "input", e => {
    const o = canvas.getActiveObject();
    if(isText(o)){ o.set({ fill: e.target.value }); canvas.requestRenderAll(); }
  });
  on("photo-text-color", "change", () => {
    if(isText(canvas.getActiveObject())) commit("Text colour");
  });
  on("photo-text-bold", "click", () => {
    const o = canvas.getActiveObject();
    if(!isText(o)) return;
    o.set({ fontWeight: o.fontWeight === "bold" ? "normal" : "bold" });
    canvas.requestRenderAll();
    commit("Text weight");
    refreshInspector();
  });
  on("photo-text-italic", "click", () => {
    const o = canvas.getActiveObject();
    if(!isText(o)) return;
    o.set({ fontStyle: o.fontStyle === "italic" ? "normal" : "italic" });
    canvas.requestRenderAll();
    commit("Text style");
    refreshInspector();
  });

  on("photo-shape-fill", "input", e => {
    const o = canvas.getActiveObject();
    if(isShape(o)){ o.set({ fill: e.target.value }); canvas.requestRenderAll(); }
  });
  on("photo-shape-fill", "change", () => {
    if(isShape(canvas.getActiveObject())) commit("Shape fill");
  });
  on("photo-shape-stroke", "input", e => {
    const o = canvas.getActiveObject();
    if(isShape(o)){ o.set({ stroke: e.target.value }); canvas.requestRenderAll(); }
  });
  on("photo-shape-stroke", "change", () => {
    if(isShape(canvas.getActiveObject())) commit("Shape stroke");
  });
  on("photo-shape-width", "input", e => {
    const o = canvas.getActiveObject();
    const value = Number(e.target.value) || 0;
    const out = $("#photo-shape-width-v");
    if(out) out.textContent = String(value);
    if(isShape(o)){ o.set({ strokeWidth: value }); canvas.requestRenderAll(); }
  });
  on("photo-shape-width", "change", () => {
    if(isShape(canvas.getActiveObject())) commit("Shape stroke width");
  });

  on("photo-opacity", "input", e => {
    const o = canvas.getActiveObject();
    const value = Number(e.target.value);
    if(o){ o.set({ opacity: Math.max(0, Math.min(1, value / 100)) }); canvas.requestRenderAll(); }
    const out = $("#photo-opacity-v");
    if(out) out.textContent = String(value);
  });
  on("photo-opacity", "change", () => {
    if(canvas.getActiveObject()) commit("Layer opacity");
  });
  on("photo-blend", "change", e => setBlend(e.target.value));

  on("photo-canvas-apply", "click", () => {
    const width = $("#photo-canvas-w");
    const height = $("#photo-canvas-h");
    if(!width || !height) return;
    resizeCanvas(width.value, height.value);
  });
  on("photo-canvas-revert", "click", reResize);

  on("photo-straighten", "input", e => straighten(e.target.value));
  on("photo-straighten", "change", () => {
    if(baseImage()) commit("Straighten");
    refreshInspector();
  });

  on("photo-bg", "input", e => {
    if(!docW) return;
    canvas.backgroundColor = e.target.value;
    canvas.requestRenderAll();
    syncCanvas();
  });
  on("photo-bg", "change", () => {
    if(docW) commit("Canvas background");
  });
  on("photo-transparent", "click", () => {
    if(!docW) return;
    canvas.backgroundColor = null;
    canvas.requestRenderAll();
    commit("Transparent background");
    refreshInspector();
  });

  canvas.on("selection:created", scheduleInspector);
  canvas.on("selection:updated", scheduleInspector);
  canvas.on("selection:cleared", scheduleInspector);
  canvas.on("object:modified", () => { commit("Move or resize"); scheduleInspector(); });
  canvas.on("text:editing:exited", () => { commit("Edit text"); scheduleInspector(); });
  canvas.on("path:created", e => {
    const path = e.path;
    if(!path) return;
    path.photoLabel = "Brush stroke";
    path.selectable = tool !== "brush";
    path.evented = tool !== "brush";
    canvas.requestRenderAll();
    commit("Brush stroke");
    scheduleInspector();
  });

  canvas.on("mouse:down", e => {
    if(!docW) return;
    if(tool === "pick"){
      const point = canvas.getPointer(e.e);
      pickColourAt(point.x, point.y);
      return;
    }
    if(!redactMode) return;
    const point = canvas.getPointer(e.e);
    marqueeStart = { x: point.x, y: point.y };
    marquee = new fabric.Rect({
      left: point.x, top: point.y, width: 1, height: 1,
      fill: "rgba(0,0,0,0.22)",
      stroke: "rgba(255,255,255,0.9)",
      strokeWidth: 1,
      strokeDashArray: [4, 3],
      selectable: false,
      evented: false,
      excludeFromExport: true
    });
    canvas.add(marquee);
  });

  canvas.on("mouse:move", e => {
    if(!redactMode || !marquee || !marqueeStart) return;
    const point = canvas.getPointer(e.e);
    marquee.set({
      left: Math.min(point.x, marqueeStart.x),
      top: Math.min(point.y, marqueeStart.y),
      width: Math.abs(point.x - marqueeStart.x),
      height: Math.abs(point.y - marqueeStart.y)
    });
    marquee.setCoords();
    canvas.requestRenderAll();
  });

  canvas.on("mouse:up", () => {
    if(!redactMode || !marquee) return;
    const box = { left: marquee.left, top: marquee.top, width: marquee.width, height: marquee.height };
    canvas.remove(marquee);
    marquee = null;
    marqueeStart = null;
    if(box.width < 6 || box.height < 6){
      canvas.requestRenderAll();
      toast("Drag a larger box.");
      return;
    }
    setRedact(false);
    redactRegion(box.left, box.top, box.width, box.height);
  });

  if(window.ResizeObserver){
    new ResizeObserver(() => {
      if(docW && autoFit && !cropEl && stage.clientWidth > 0){
        fitZoom();
        applyZoom();
      }
    }).observe(stage);
  }

  document.addEventListener("keydown", e => {
    const visible = $("#view-photos").classList.contains("active");
    if(!visible || !canvas) return;
    const focused = document.activeElement;
    const tag = focused && focused.tagName ? focused.tagName.toLowerCase() : "";
    const typing = !!(focused && (focused.isContentEditable || tag === "input" || tag === "textarea" || tag === "select"));

    if(e.code === "Space" && !typing && !e.repeat){
      spaceHeld = true;
      stage.classList.add("pan");
      return;
    }
    if(e.key === "Escape"){
      if(cropEl){ cancelCrop(); return; }
      if(redactMode){ setRedact(false); return; }
      if(canvas.getActiveObject()) canvas.discardActiveObject();
      canvas.requestRenderAll();
      refreshInspector();
      return;
    }
    if(typing) return;

    if(e.key === "\\"){ e.preventDefault(); beginCompare(); return; }

    if(e.key === "Delete" || e.key === "Backspace"){
      const o = canvas.getActiveObject();
      if(!o || o.isEditing) return;
      e.preventDefault();
      deleteObject(o);
      return;
    }
    if(e.key === "[" || e.key === "]"){
      e.preventDefault();
      stepBrush(e.key === "]" ? 2 : -2);
      return;
    }
    if(e.key.indexOf("Arrow") === 0){
      const o = canvas.getActiveObject();
      if(!o || o.photoLocked) return;
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      if(e.key === "ArrowLeft") o.left -= step;
      else if(e.key === "ArrowRight") o.left += step;
      else if(e.key === "ArrowUp") o.top -= step;
      else o.top += step;
      o.setCoords();
      canvas.requestRenderAll();
      commitNudge("Nudge layer");
      scheduleInspector();
      return;
    }
    if(e.ctrlKey || e.metaKey){
      const key = String(e.key || "").toLowerCase();
      if(key === "d"){ e.preventDefault(); duplicateObject(); }
      else if(key === "0"){ e.preventDefault(); fitNow(); }
      return;
    }
    if(e.altKey) return;

    const key = String(e.key || "").toLowerCase();
    if(key === "r"){ addShape("rect"); return; }
    if(key === "e"){ addShape("ellipse"); return; }
    const map = { v: "move", c: "crop", a: "adjust", p: "filters", t: "text", n: "annotate", b: "brush", i: "pick" };
    if(map[key]){ setTool(map[key]); return; }
  });

  document.addEventListener("keyup", e => {
    if(e.code === "Space"){
      spaceHeld = false;
      stage.classList.remove("pan", "grabbing");
    }
    if(e.key === "\\") endCompare();
  });

  /* ----------------------------------------------------------- palette */

  function paletteCommand(run){
    return function(){
      if(!App.apps.photos.active()) App.goTo("photos");
      run();
    };
  }

  function groupSelection(){
    const objects = canvas.getActiveObjects ? canvas.getActiveObjects() : [];
    const picked = objects.filter(o => o && !o.photoLocked);
    if(picked.length < 2){ toast("Select two or more unlocked layers to group."); return null; }
    if(!fabric.Group){ toast("The canvas engine cannot group layers."); return null; }
    canvas.discardActiveObject();
    picked.forEach(o => canvas.remove(o));
    const group = new fabric.Group(picked, { photoLabel: "Group of " + picked.length });
    group.set({ left: group.left, top: group.top });
    canvas.add(group);
    canvas.setActiveObject(group);
    canvas.requestRenderAll();
    commit("Group layers");
    refreshInspector();
    return group;
  }

  function ungroupSelection(){
    const group = canvas.getActiveObject();
    if(!(fabric.Group && group instanceof fabric.Group)){
      toast("Select a group first.");
      return false;
    }
    const children = group.getObjects ? group.getObjects().slice() : [];
    canvas.remove(group);
    children.forEach(child => {
      const point = fabric.util.transformPoint(
        new fabric.Point(child.left || 0, child.top || 0),
        group.calcTransformMatrix ? group.calcTransformMatrix() : [1, 0, 0, 1, 0, 0]
      );
      child.set({ left: point.x, top: point.y, angle: (child.angle || 0) + (group.angle || 0) });
      child.setCoords();
      canvas.add(child);
    });
    canvas.requestRenderAll();
    commit("Ungroup layers");
    refreshInspector();
    return true;
  }

  function setBlend(mode){
    const o = canvas.getActiveObject();
    if(!o) return false;
    const value = mode || "source-over";
    o.globalCompositeOperation = value;
    canvas.requestRenderAll();
    commit(value === "source-over" ? "Blend normal" : "Blend " + value);
    refreshInspector();
    return true;
  }

  function toggleMask(){
    const o = canvas.getActiveObject();
    if(!o){ toast("Select a layer to mask."); return false; }
    if(o.clipPath){
      o.clipPath = null;
      canvas.requestRenderAll();
      commit("Remove mask");
      refreshInspector();
      return true;
    }
    const w = (o.width || 1) * Math.abs(o.scaleX || 1);
    const h = (o.height || 1) * Math.abs(o.scaleY || 1);
    o.clipPath = new fabric.Circle({
      radius: Math.max(4, Math.min(w, h) * 0.32),
      left: 0, top: 0, originX: "center", originY: "center"
    });
    canvas.requestRenderAll();
    commit("Apply mask");
    refreshInspector();
    return true;
  }

  if(App.palette && App.palette.add){
    App.palette.add({ label: "Open a photo in Photos", hint: "Photos", run: paletteCommand(pickFile) });
    App.palette.add({ label: "New blank canvas in Photos", hint: "Photos", run: paletteCommand(newCanvas) });
    App.palette.add({ label: "Crop the photo", hint: "Photos", run: paletteCommand(() => setTool("crop")) });
    App.palette.add({ label: "Export the photo", hint: "Photos", run: paletteCommand(exportPhoto) });
    App.palette.add({ label: "Copy the photo to the clipboard", hint: "Photos", run: paletteCommand(copyImage) });
    App.palette.add({ label: "Auto-enhance the photo", hint: "Photos", run: paletteCommand(autoEnhance) });
    App.palette.add({ label: "Redact part of the photo", hint: "Photos", run: paletteCommand(() => setTool("annotate")) });
    App.palette.add({ label: "Reopen a saved photo", hint: "Photos", run: paletteCommand(openRecent) });
    App.palette.add({ label: "Insert the photo into a document", hint: "Photos", run: paletteCommand(() => sendTo("docs")) });
  }

  /* ---------------------------------------------------------------- public */

  function show(){
    if(!canvas) return;
    refreshResume();
    if(docW){
      if(autoFit && stage.clientWidth) fitZoom();
      applyZoom();
    }
    refreshInspector();
    paintSaved();
  }

  function selectAllObjects(){
    if(!canvas) return false;
    const objects = canvas.getObjects();
    if(!objects.length) return false;
    canvas.discardActiveObject();
    if(objects.length > 1){
      const selection = new fabric.ActiveSelection(objects, { canvas: canvas });
      canvas.setActiveObject(selection);
    } else canvas.setActiveObject(objects[0]);
    canvas.requestRenderAll();
    refreshInspector();
    return true;
  }

  function selectObjectAt(index){
    if(!canvas) return false;
    const objects = canvas.getObjects();
    const picked = objects[Math.max(0, Math.min(objects.length - 1, Number(index) || 0))];
    if(!picked) return false;
    selectObject(picked);
    return true;
  }

  function brushStrokeProbe(){
    if(!canvas) return 0;
    const started = performance.now();
    const path = new fabric.Path("M 40 40 Q 120 20 220 80 T 380 120", {
      fill: null, stroke: "#f2c35b", strokeWidth: 12, strokeLineCap: "round",
      photoLabel: "Brush stroke"
    });
    canvas.add(path);
    canvas.renderAll();
    return Math.round((performance.now() - started) * 10) / 10;
  }

  App.apps.photos = {
    show,
    refresh: show,
    active: () => $("#view-photos").classList.contains("active"),
    scope: () => (active ? active.scope : "photos"),
    commit: () => commit("Edit photo"),
    openDataURL,
    size: () => ({ width: docW, height: docH }),
    objects: () => (canvas ? canvas.getObjects().length : 0),
    tabCount: () => tabs.length,
    tabs: () => tabs.map(tab => ({ name: tab.name, saved: !!tab.savedAt, projectId: tab.projectId })),
    addText,
    addArrow,
    addBadge,
    addVignette,
    redactRegion,
    flatten,
    rotateDoc,
    flipLayer,
    straighten,
    applyPreset,
    autoEnhance,
    resetAdjust,
    applySCurve,
    resetCurves,
    setLevel,
    duplicateObject,
    groupSelection,
    ungroupSelection,
    setBlend,
    toggleMask,
    selectAll: selectAllObjects,
    selectObjectAt,
    brushStrokeProbe,
    blend: () => {
      const o = canvas && canvas.getActiveObject();
      return o ? (o.globalCompositeOperation || "source-over") : null;
    },
    masked: () => {
      const o = canvas && canvas.getActiveObject();
      return !!(o && o.clipPath);
    },
    curves: () => {
      const img = mainImage();
      return img ? toneOf(img).curves : null;
    },
    resizeCanvas,
    reCrop,
    reResize,
    crop: applyCrop,
    batchExport,
    exportProject,
    importProjectFile,
    setCropRatio,
    cropRatio: () => cropRatio,
    exportDataURL,
    saveProject,
    openProject,
    projects: () => (photoApi() ? photoApi().list() : Promise.resolve([])),
    adjust(name, value){
      const img = mainImage();
      if(!img) return false;
      const ok = applyAdjustment(img, name, value);
      if(ok){ commit("Adjust " + name); refreshInspector(); }
      return ok;
    }
  };

  setTool("move");
  renderTabs();
  refreshInspector();
  paintSaved();
  refreshResume();
})();
