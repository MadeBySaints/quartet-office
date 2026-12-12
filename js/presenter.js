(function(){
  "use strict";

  const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("quartet-present") : null;
  const $ = id => document.getElementById(id);
  const current = $("pv-current");
  const next = $("pv-next");
  const notes = $("pv-notes");
  const counter = $("pv-counter");
  const timer = $("pv-timer");
  let state = null;
  let tick = null;

  function safe(value){
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function tableNode(table, theme, accent, headInk){
    const el = document.createElement("table");
    el.style.cssText = "width:100%;height:100%;border-collapse:collapse;table-layout:fixed";
    const body = document.createElement("tbody");
    for(let r = 0; r < table.rows; r++){
      const tr = document.createElement("tr");
      for(let c = 0; c < table.cols; c++){
        const cell = document.createElement(table.header && r === 0 ? "th" : "td");
        cell.textContent = (table.cells[r] && table.cells[r][c]) || "";
        const border = "1px solid " + (theme.muted || theme.ink || "#888");
        const pad = "0.35em 0.45em";
        if(table.header && r === 0){
          cell.style.cssText = "background:" + accent + ";color:" + headInk + ";font-weight:700;border:" + border + ";padding:" + pad + ";text-align:left;vertical-align:top";
        } else {
          cell.style.cssText = "color:" + (theme.ink || "#222") + ";border:" + border + ";padding:" + pad + ";text-align:left;vertical-align:top";
        }
        tr.appendChild(cell);
      }
      body.appendChild(tr);
    }
    el.appendChild(body);
    return el;
  }

  function drawSlide(host, slide, theme, accent, shown, isNext){
    if(!host) return;
    host.innerHTML = "";
    host.dataset.layout = slide.layout || "content";
    host.style.setProperty("--slide-bg", theme.bg || "#fffdf8");
    host.style.setProperty("--slide-ink", theme.ink || "#241f35");
    host.style.setProperty("--slide-muted", theme.muted || theme.ink || "#6d657c");
    host.style.setProperty("--master-title", (theme.title || 100) / 100);
    host.style.setProperty("--master-body", (theme.body || 100) / 100);
    host.style.background = theme.bg || "#fffdf8";
    host.style.color = theme.ink || "#241f35";
    if(theme.family) host.style.fontFamily = theme.family;

    const images = document.createElement("div");
    images.className = "pv-images";
    (slide.images || []).forEach(im => {
      const box = document.createElement("div");
      box.className = "pv-image";
      box.dataset.buildKey = im.id;
      box.style.left = im.x + "%";
      box.style.top = im.y + "%";
      box.style.width = im.w + "%";
      box.style.height = im.h + "%";
      const image = document.createElement("img");
      image.src = im.src;
      image.alt = "";
      box.appendChild(image);
      images.appendChild(box);
    });

    const tables = document.createElement("div");
    tables.className = "pv-tables";
    const headInk = readable(accent);
    (slide.tables || []).forEach(t => {
      const box = document.createElement("div");
      box.className = "pv-table";
      box.style.left = t.x + "%";
      box.style.top = t.y + "%";
      box.style.width = t.w + "%";
      box.style.height = t.h + "%";
      box.appendChild(tableNode(t, theme, accent, headInk));
      tables.appendChild(box);
    });

    const texts = document.createElement("div");
    texts.className = "pv-texts";
    (slide.texts || []).forEach(box => {
      const el = document.createElement("div");
      el.className = "pv-text kind-" + (box.kind || "text");
      el.style.left = box.x + "%";
      el.style.top = box.y + "%";
      el.style.width = box.w + "%";
      el.style.height = box.h + "%";
      el.style.fontSize = box.size + "cqh";
      el.style.lineHeight = "1.15";
      el.style.color = box.color || "#1a1a1a";
      el.style.textAlign = box.align || "left";
      el.style.fontWeight = box.bold ? "700" : "";
      el.style.fontStyle = box.italic ? "italic" : "";
      if(box.font) el.style.fontFamily = '"' + String(box.font).replace(/["<>]/g, "") + '", system-ui, sans-serif';
      el.innerHTML = box.html || "";
      texts.appendChild(el);
    });

    const title = document.createElement("div");
    title.className = "pv-title";
    title.dataset.buildKey = "title";
    if(slide.titleHtml) title.innerHTML = slide.titleHtml;
    else title.textContent = slide.title || "";
    if(!String(slide.title || "").trim() && !slide.titleHtml) title.hidden = true;

    const chart = document.createElement("img");
    chart.className = "pv-chart";
    chart.dataset.buildKey = "img";
    if(slide.img){ chart.src = slide.img; chart.hidden = false; }
    else chart.hidden = true;

    const body = document.createElement("div");
    body.className = "pv-body";
    body.dataset.buildKey = "body";
    if(slide.bodyHtml) body.innerHTML = slide.bodyHtml;
    else body.textContent = slide.body || "";
    if(!String(slide.body || "").trim() && !slide.bodyHtml) body.hidden = true;

    const hasTexts = !!(slide.texts && slide.texts.length);
    host.classList.toggle("has-texts", hasTexts);
    if(hasTexts){ title.hidden = true; body.hidden = true; }
    host.append(images, tables, texts, title, chart, body);

    if(isNext){
      host.classList.add("pv-preview");
      return;
    }
    const builds = slide.builds || {};
    Object.keys(builds).forEach(key => {
      const el = host.querySelector('[data-build-key="' + String(key).replace(/["\\]/g, "") + '"]');
      if(!el) return;
      if(shown && shown.indexOf(key) !== -1){
        el.classList.add("build-show");
        el.dataset.buildfx = builds[key];
      } else {
        el.classList.add("build-pending");
      }
    });
  }

  function readable(fill){
    const m = /^#([0-9a-f]{6})$/i.exec(String(fill || ""));
    if(!m) return "#ffffff";
    const rgb = [0, 2, 4].map(at => parseInt(m[1].slice(at, at + 2), 16));
    const lum = (rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722) / 255;
    return lum > .58 ? "#241f35" : "#ffffff";
  }

  function draw(){
    if(!state){
      counter.textContent = "Waiting for the presentation…";
      return;
    }
    drawSlide(current, state.slide || {}, state.theme || {}, state.accent || "#c43e1c", state.shownBuilds || [], false);
    if(state.next){
      drawSlide(next, state.next, state.theme || {}, state.accent || "#c43e1c", [], true);
      next.hidden = false;
    } else {
      next.innerHTML = '<div class="pv-empty">End of deck</div>';
      next.hidden = false;
    }
    notes.textContent = (state.slide && state.slide.notes) || "No notes for this slide.";
    counter.textContent = "Slide " + ((state.index || 0) + 1) + " / " + (state.total || 1) +
      (state.next ? " · next: " + (state.next.title || "Untitled") : " · last slide");
    document.title = "Presenter · " + (state.deckName || "Quartet Slides");
    if(tick) clearInterval(tick);
    tick = setInterval(clock, 500);
    clock();
  }

  function clock(){
    if(!state || !state.startedAt){
      timer.textContent = "00:00";
      return;
    }
    const elapsed = Math.max(0, Math.round((Date.now() - state.startedAt) / 1000));
    const mm = String(Math.floor(elapsed / 60)).padStart(2, "0");
    const ss = String(elapsed % 60).padStart(2, "0");
    timer.textContent = mm + ":" + ss;
  }

  function send(message){
    if(channel) channel.postMessage(message);
  }

  function end(){
    send({ type: "end" });
    window.close();
  }

  $("pv-next-btn").addEventListener("click", () => send({ type: "next" }));
  $("pv-prev").addEventListener("click", () => send({ type: "prev" }));
  $("pv-end").addEventListener("click", end);

  document.addEventListener("keydown", e => {
    if(e.key === "ArrowRight" || e.key === " " || e.key === "PageDown"){
      e.preventDefault();
      send({ type: "next" });
    } else if(e.key === "ArrowLeft" || e.key === "PageUp"){
      e.preventDefault();
      send({ type: "prev" });
    } else if(e.key === "Escape"){
      e.preventDefault();
      end();
    }
  });

  if(channel){
    channel.onmessage = event => {
      const message = event.data || {};
      if(message.type === "state"){
        state = message;
        draw();
      } else if(message.type === "closed"){
        window.close();
      }
    };
    send({ type: "ready" });
  }

  window.addEventListener("beforeunload", () => send({ type: "presenter-closed" }));
})();
