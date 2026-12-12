(function(){
  "use strict";
  const { $, $$, store, files, toast, flash, ui, download } = App;
  const Vba = App.formats && App.formats.vba;

  /* The grid holds up to 10,000 x 256. Only a window of rows is in the DOM, so
     the cap no longer decides how much work a scroll costs. */
  const MIN_ROWS = 8, MAX_ROWS = 10000, MIN_COLS = 4, MAX_COLS = 256;
  const WINDOW_ROWS = 90, DEFAULT_ROW_H = 30;
  let COLS = 12, ROWS = 40;

  const homeEl = $("#sheets-home");
  const editorEl = $("#sheets-editor");
  const listEl = $("#sheets-files");
  const nameEl = $("#sheet-name");
  const savedEl = $("#sheet-saved");
  const fxRef = $("#fx-ref");
  const fxInput = $("#fx-input");
  const table = $("#sheet");
  const tabsEl = $("#sheet-tabs");
  const chartStrip = $("#chart-strip");

  let fileId = null;
  let book = null;
  let sel = { ar: 0, ac: 0, fr: 0, fc: 0 };
  let editing = false;
  let editingRef = null;
  let dragging = false;

  const home = App.Home.mount("sheet", listEl, { onNew: newBook, onOpen: open });

  /* ------------------------------------------------------- grid helpers */

  function colName(i){
    let s = "", n = i + 1;
    while(n > 0){
      const r = (n - 1) % 26;
      s = String.fromCharCode(65 + r) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }
  function colIndex(letters){
    let n = 0;
    for(let i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64);
    return n - 1;
  }
  const refOf = (r, c) => colName(c) + (r + 1);

  function parseRef(ref){
    const m = /^([A-Z]+)(\d+)$/.exec(ref || "");
    return m ? { c: colIndex(m[1]), r: parseInt(m[2], 10) - 1 } : null;
  }

  function boxOf(range){
    const m = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(String(range || "").replace(/\s+/g, "").toUpperCase());
    if(!m) return null;
    const r1 = parseInt(m[2], 10) - 1, c1 = colIndex(m[1]);
    const r2 = m[4] ? parseInt(m[4], 10) - 1 : r1;
    const c2 = m[3] ? colIndex(m[3]) : c1;
    return { r1: Math.min(r1, r2), c1: Math.min(c1, c2), r2: Math.max(r1, r2), c2: Math.max(c1, c2) };
  }

  function blankTab(name){ return { name, cells: {}, style: {}, charts: [], rules: [], validations: [], merges: [], widths: {}, heights: {} }; }
  const tab = () => (book ? book.tabs[book.active] : null);
  const rawIn = (t, ref) => ((t.cells[ref] || "") + "").trim();
  const raw = ref => { const t = tab(); return t ? rawIn(t, ref) : ""; };

  /* ------------------------------------------------------------ formulas */

  const Formula = App.Formula;
  const { refParts, tabFor, cellRefIn, rangeCells, aggregate, criterion, matchesCriterion } = Formula;
  const valueIn = Formula.valueIn;

  function fmtValue(v, f){
    if(typeof v !== "number") return String(v);
    if(f === "money") return "$" + v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if(f === "pct") return (v * 100).toLocaleString(undefined, { maximumFractionDigits: 2 }) + "%";
    if(f === "num") return v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if(f === "int") return v.toLocaleString(undefined, { maximumFractionDigits: 0 });
    return String(v);
  }

  function fmtDate(text){
    if(!text) return "";
    const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(String(text));
    if(iso) return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])).toLocaleDateString();
    const n = parseFloat(String(text).replace(/,/g, ""));
    if(!isNaN(n)) return new Date(Date.UTC(1899, 11, 30) + n * 86400000).toLocaleDateString();
    return String(text);
  }

  /* -------------------------------------------------------------- grid */

  const cells = [];

  /* ------------------------------------------------------------- merges */
  /* Merged cells keep their anchor's value and style; covered cells are not
     rendered at all and their references redirect to the anchor. */

  function mergesOf(t){
    if(t && !Array.isArray(t.merges)) t.merges = [];
    return (t && t.merges) || [];
  }

  function mergeAt(t, r, c){
    const list = mergesOf(t);
    for(let i = 0; i < list.length; i++){
      const m = list[i];
      if(r >= m.r1 && r <= m.r2 && c >= m.c1 && c <= m.c2) return m;
    }
    return null;
  }

  const isMergeAnchor = (m, r, c) => !!m && m.r1 === r && m.c1 === c;

  function anchorOf(r, c){
    const m = mergeAt(tab(), r, c);
    return m ? { r: m.r1, c: m.c1 } : { r: r, c: c };
  }

  function borderOf(t, r, c, st){
    const line = "var(--line-strong)";
    if(st.bd === "all") return "inset 0 0 0 1px " + line;
    if(st.bd !== "out") return "";
    const drawn = (rr, cc) => rr >= 0 && rr < ROWS && cc >= 0 && cc < COLS &&
      ((t.style[refOf(rr, cc)] || {}).bd === "out");
    const sides = [];
    if(!drawn(r - 1, c)) sides.push("inset 0 1px 0 " + line);
    if(!drawn(r + 1, c)) sides.push("inset 0 -1px 0 " + line);
    if(!drawn(r, c - 1)) sides.push("inset 1px 0 0 " + line);
    if(!drawn(r, c + 1)) sides.push("inset -1px 0 0 " + line);
    return sides.join(",");
  }

  let rowWindow = { start: 0, end: 0 };
  let renderedRows = [];
  const rowElements = [];
  let rendering = false;

  function rowHeight(r){
    const t = tab();
    const h = t && t.heights ? Number(t.heights[r]) : 0;
    return isFinite(h) && h > 0 ? h : DEFAULT_ROW_H;
  }

  function heightBetween(from, to){
    let total = 0;
    for(let r = from; r <= to; r++) total += rowHeight(r);
    return total;
  }

  function addSpacer(tbody, height, kind){
    if(height <= 0) return;
    const tr = document.createElement("tr");
    tr.className = "grid-gap grid-gap-" + kind;
    const td = document.createElement("td");
    td.colSpan = COLS + 1;
    td.style.cssText = "height:" + height + "px;padding:0;border:0;background:transparent";
    tr.appendChild(td);
    tbody.appendChild(tr);
  }

  function addRow(tbody, r, sheet, heights){
    const tr = document.createElement("tr");
    if(heights[r]) tr.style.height = heights[r] + "px";
    const rh = document.createElement("th");
    rh.className = "rowhead";
    rh.textContent = r + 1;
    rh.dataset.row = r;
    tr.appendChild(rh);
    const row = [];
    for(let c = 0; c < COLS; c++){
      const merge = mergeAt(sheet, r, c);
      if(merge && !isMergeAnchor(merge, r, c)){ row.push(null); continue; }
      const td = document.createElement("td");
      td.dataset.r = r;
      td.dataset.c = c;
      if(merge){
        td.rowSpan = merge.r2 - merge.r1 + 1;
        td.colSpan = merge.c2 - merge.c1 + 1;
      }
      tr.appendChild(td);
      row.push(td);
    }
    cells[r] = row;
    rowElements[r] = tr;
    renderedRows.push(r);
    tbody.appendChild(tr);
  }

  /* Build the header and a window of rows. Row 0 is always first in tbody so
     the frozen-row CSS still pins it; a spacer row keeps the scroll height of
     every row that is not in the DOM. */
  function buildGrid(start){
    rendering = true;
    table.innerHTML = "";
    const sheet = tab();
    const widths = (sheet && sheet.widths) || {};

    const group = document.createElement("colgroup");
    const cornerCol = document.createElement("col");
    cornerCol.style.width = "44px";
    group.appendChild(cornerCol);
    for(let c = 0; c < COLS; c++){
      const col = document.createElement("col");
      col.style.width = (widths[c] || 104) + "px";
      group.appendChild(col);
    }
    table.appendChild(group);

    const thead = document.createElement("thead");
    const htr = document.createElement("tr");
    const corner = document.createElement("th");
    corner.className = "rowhead";
    htr.appendChild(corner);
    for(let c = 0; c < COLS; c++){
      const th = document.createElement("th");
      th.textContent = colName(c);
      th.dataset.col = c;
      htr.appendChild(th);
    }
    thead.appendChild(htr);
    table.appendChild(thead);

    let first = Math.max(0, Math.min(ROWS - 1, Math.round(Number(start) || 0)));
    let end = Math.min(ROWS - 1, first + WINDOW_ROWS - 1);
    /* A merge that starts above the window keeps its anchor row; without it
       the covered cells would be missing and every later column would move. */
    if(sheet){
      mergesOf(sheet).forEach(m => {
        if(m.r2 >= first && m.r1 <= end && m.r1 < first) first = m.r1;
      });
    }

    cells.length = 0;
    rowElements.length = 0;
    renderedRows = [];
    const tbody = document.createElement("tbody");
    const heights = (sheet && sheet.heights) || {};
    if(first > 0){
      addRow(tbody, 0, sheet, heights);
      addSpacer(tbody, heightBetween(1, first - 1), "top");
    }
    for(let r = first; r <= end; r++) addRow(tbody, r, sheet, heights);
    if(end < ROWS - 1) addSpacer(tbody, heightBetween(end + 1, ROWS - 1), "bottom");
    table.appendChild(tbody);
    rowWindow = { start: first, end: end };
    rendering = false;
  }

  function ensureRow(r){
    if(cells[r]) return true;
    if(!fileId) return false;
    const start = Math.max(0, Math.min(r - 10, ROWS - WINDOW_ROWS));
    buildGrid(start);
    recomputeAll();
    return !!cells[r];
  }

  function windowScroll(){
    if(rendering || editing || !fileId || !renderedRows.length) return;
    const box = wrapEl.getBoundingClientRect();
    const top = box.top + 26;
    let seen = null;
    for(const r of renderedRows){
      if(r < rowWindow.start) continue;
      const tr = rowElements[r];
      const rect = tr.getBoundingClientRect();
      if(rect.bottom > top + 2 && rect.top < box.bottom){ seen = { r: r, tr: tr }; break; }
    }
    if(!seen){
      /* A scrollbar drag can jump above or below every rendered row. Row 0
         stays in the DOM, so its position and the saved row heights locate
         the target even when rows have been resized. */
      let offset = Math.max(0, top - rowElements[0].getBoundingClientRect().top);
      let target = 0;
      while(target < ROWS - 1 && offset >= rowHeight(target)){
        offset -= rowHeight(target);
        target++;
      }
      if(target < rowWindow.start || target > rowWindow.end){
        buildGrid(Math.max(0, Math.min(target - 10, ROWS - WINDOW_ROWS)));
        recomputeAll();
        paintSelection();
      }
      return;
    }
    if(seen.r === 0) return;
    if(seen.r > rowWindow.start + 2 && seen.r < rowWindow.end - 8) return;
    const before = seen.tr.getBoundingClientRect().top;
    const start = Math.max(0, Math.min(seen.r - 10, ROWS - WINDOW_ROWS));
    buildGrid(start);
    recomputeAll();
    paintSelection();
    wrapEl.scrollTop += rowElements[seen.r].getBoundingClientRect().top - before;
  }

  const wrapEl = document.querySelector(".sheet-wrap");
  if(wrapEl){
    /* Scroll events are already delivered with the browser's rendering cycle.
       Paint here instead of relying on a later (possibly suspended) frame. */
    wrapEl.addEventListener("scroll", windowScroll, { passive: true });
  }

  buildGrid();

  function rect(){
    return {
      r1: Math.min(sel.ar, sel.fr), c1: Math.min(sel.ac, sel.fc),
      r2: Math.max(sel.ar, sel.fr), c2: Math.max(sel.ac, sel.fc)
    };
  }
  const single = () => sel.ar === sel.fr && sel.ac === sel.fc;
  function selLabel(){
    if(single()) return refOf(sel.fr, sel.fc);
    const R = rect();
    return refOf(R.r1, R.c1) + ":" + refOf(R.r2, R.c2);
  }

  function paintCell(r, c){
    const t = tab();
    if(!t || !cells[r] || !cells[r][c]) return;
    const ref = refOf(r, c);
    if(editingRef === ref) return;
    const td = cells[r][c];
    const text = rawIn(t, ref);
    const st = t.style[ref] || {};
    /* Most cells in a large grid are empty and unstyled. Skip the DOM writes
       for them unless the cell is still showing something from before. */
    if(!text && !st.b && !st.i && !st.u && !st.f && !st.a && !st.bg && !st.bd &&
        !td.textContent && !td.style.background && !td.style.boxShadow &&
        !td.style.textDecoration && !td.classList.contains("bold") &&
        !td.classList.contains("italic") && !td.classList.contains("err")) return;
    td.classList.toggle("bold", !!st.b);
    td.classList.toggle("italic", !!st.i);
    td.style.textDecoration = st.u ? "underline" : "";

    let out, err = false;
    let num = NaN;
    const numeric = text !== "" && !isNaN(parseFloat(text.replace(/,/g, "")));
    if(numeric) num = parseFloat(text.replace(/,/g, ""));
    if(text.charAt(0) === "="){
      const v = valueIn(t, ref);
      err = Formula.isError(v);
      if(typeof v === "number" && isFinite(v)) num = v;
      out = fmtValue(v, st.f);
    } else if(numeric && st.f){
      out = fmtValue(num, st.f);
    } else {
      out = text;
    }
    if(st.f === "date" && (text.charAt(0) !== "=" || isFinite(num))){
      out = fmtDate(text.charAt(0) === "=" ? String(num) : text);
    }

    const rule = ruleAt(t, r, c, num, text);
    td.textContent = out;
    td.classList.toggle("err", err);
    td.style.textAlign = err ? "center" : (st.a || (numeric || text.charAt(0) === "=" ? "right" : "left"));
    td.style.background = rule ? rule.color : (st.bg || "");
    td.style.color = rule ? rule.text : "";
    td.style.boxShadow = borderOf(t, r, c, st);
  }

  function recomputeAll(){
    if(!fileId) return;
    renderedRows.forEach(r => {
      for(let c = 0; c < COLS; c++) paintCell(r, c);
    });
  }

  function paintSelection(){
    const R = rect();
    renderedRows.forEach(r => {
      const row = cells[r];
      if(!row) return;
      for(let c = 0; c < COLS; c++){
        const td = row[c];
        if(!td) continue;
        const inside = r >= R.r1 && r <= R.r2 && c >= R.c1 && c <= R.c2;
        td.classList.toggle("sel", inside);
        td.classList.toggle("focus", inside && r === sel.fr && c === sel.fc);
      }
    });
    $$("#sheet thead th[data-col]").forEach(th => {
      const c = +th.dataset.col;
      th.classList.toggle("sel", c >= R.c1 && c <= R.c2);
    });
    $$("#sheet th.rowhead[data-row]").forEach(th => {
      const r = +th.dataset.row;
      th.classList.toggle("sel", r >= R.r1 && r <= R.r2);
    });
    validationSelect();
  }

  function syncBar(){
    if(!fileId || !book){
      fxRef.textContent = "A1";
      fxInput.value = "";
      fxInput.disabled = true;
      return;
    }
    fxRef.textContent = selLabel();
    fxInput.disabled = !single();
    fxInput.value = single() ? raw(refOf(sel.fr, sel.fc)) : "";
    fxInput.placeholder = single()
      ? "A value, or =SUM(A1:A5), =ROUND(A1*1.2,2), =IF(A1>10,1,0)"
      : "Select one cell to edit it here";
  }

  function setCell(ref, value){
    const t = tab();
    if(!t) return;
    const p = parseRef(ref);
    const target = p ? refOf(anchorOf(p.r, p.c).r, anchorOf(p.r, p.c).c) : ref;
    if(value === "") delete t.cells[target];
    else t.cells[target] = value;
  }

  /* ---------------------------------------------------------- history */
  /* A workbook snapshot on every save. The debounce already groups a burst of
     typing into one entry, so undo steps back a change, not a keystroke. */

  let baseSnap = null;
  let pendingLabel = "";

  function clampDim(v, lo, hi){
    const n = Math.round(Number(v));
    if(!isFinite(n)) return lo;
    return Math.max(lo, Math.min(hi, n));
  }

  function stateSnap(){
    return JSON.stringify({
      active: book.active, rows: ROWS, cols: COLS,
      freeze: !!book.freeze, freezeCol: !!book.freezeCol,
      names: book.names || {}, tabs: book.tabs
    });
  }

  function setDims(rows, cols){
    const r = clampDim(rows, MIN_ROWS, MAX_ROWS);
    const c = clampDim(cols, MIN_COLS, MAX_COLS);
    if(r === ROWS && c === COLS) return false;
    ROWS = r;
    COLS = c;
    sel.fr = Math.min(sel.fr, ROWS - 1); sel.ar = Math.min(sel.ar, ROWS - 1);
    sel.fc = Math.min(sel.fc, COLS - 1); sel.ac = Math.min(sel.ac, COLS - 1);
    editing = false;
    editingRef = null;
    buildGrid(rowWindow.start);
    return true;
  }

  function restoreSnap(json){
    if(!book) return;
    const st = JSON.parse(json);
    book.active = typeof st.active === "number" ? st.active : 0;
    book.freeze = !!st.freeze;
    book.freezeCol = !!st.freezeCol;
    book.names = st.names && typeof st.names === "object" ? st.names : {};
    if(Array.isArray(st.tabs) && st.tabs.length) book.tabs = st.tabs;
    if(!book.tabs[book.active]) book.active = 0;
    sel = { ar: 0, ac: 0, fr: 0, fc: 0 };
    setDims(st.rows || ROWS, st.cols || COLS);
    baseSnap = json;
    recomputeAll();
    paintSelection();
    syncBar();
    renderTabs();
    renderCharts();
    applyFreeze();
    saveNow();
  }

  function grow(rows, cols){
    if(!fileId || !book) return { rows: ROWS, cols: COLS };
    if(!setDims(ROWS + (rows || 0), COLS + (cols || 0))) return { rows: ROWS, cols: COLS };
    pendingLabel = "Resize the sheet";
    recomputeAll();
    paintSelection();
    syncBar();
    saveNow();
    return { rows: ROWS, cols: COLS };
  }

  function saveNow(){
    if(!fileId || !book) return;
    const payload = {
      active: book.active,
      rows: ROWS,
      cols: COLS,
      freeze: !!book.freeze,
      freezeCol: !!book.freezeCol,
      names: book.names || {},
      vba: book.vba || null,
      tabs: book.tabs
    };
    const ok = files.save(fileId, payload, nameEl.value.trim() || "Untitled workbook");
    const now = JSON.stringify(payload);
    if(baseSnap != null && now !== baseSnap){
      const before = baseSnap;
      App.history.push("sheets", {
        label: pendingLabel || "Edit",
        undo(){ restoreSnap(before); },
        redo(){ restoreSnap(now); }
      });
      baseSnap = now;
    }
    pendingLabel = "";
    flash(savedEl, ok);
  }
  const saveSoon = App.debounce(saveNow, 500);
  savedEl._retry = saveNow;

  /* ------------------------------------------------------------ editing */

  function startEdit(r, c, initial){
    if(editing || !fileId) return;
    if(!ensureRow(r)) return;
    const anchor = anchorOf(r, c);
    r = anchor.r;
    c = anchor.c;
    const ref = refOf(r, c);
    if(!cells[r] || !cells[r][c]) return;
    const td = cells[r][c];

    editing = true;
    editingRef = ref;
    sel = { ar: r, ac: c, fr: r, fc: c };
    paintSelection();
    syncBar();

    const input = document.createElement("input");
    input.className = "cell-input";
    input.spellcheck = false;
    input.value = initial != null ? initial : raw(ref);
    td.textContent = "";
    td.appendChild(input);
    input.focus();
    if(initial == null) input.select();
    else input.setSelectionRange(input.value.length, input.value.length);

    let finished = false;

    function finish(move, cancel){
      if(finished) return;
      const value = input.value.trim();
      if(!cancel){
        const problem = validationProblem(tab(), r, c, value);
        if(problem){
          toast(problem);
          input.focus();
          input.select();
          return;
        }
      }
      finished = true;
      editing = false;
      editingRef = null;
      input.remove();
      if(!cancel) setCell(ref, value);
      recomputeAll();
      saveSoon();
      if(move){
        sel.fr = Math.min(ROWS - 1, Math.max(0, r + move[0]));
        sel.fc = Math.min(COLS - 1, Math.max(0, c + move[1]));
        sel.ar = sel.fr;
        sel.ac = sel.fc;
      }
      paintSelection();
      syncBar();
      if(table.focus) table.focus({ preventScroll: true });
    }

    input.addEventListener("keydown", e => {
      e.stopPropagation();
      if(e.key === "Enter"){ e.preventDefault(); finish([1, 0], false); }
      else if(e.key === "Tab"){ e.preventDefault(); finish([0, e.shiftKey ? -1 : 1], false); }
      else if(e.key === "Escape"){ e.preventDefault(); finish(null, true); }
    });
    input.addEventListener("blur", () => finish(null, false));
  }

  function moveFocus(dr, dc, extend){
    if(!fileId) return;
    const next = anchorOf(
      Math.min(ROWS - 1, Math.max(0, sel.fr + dr)),
      Math.min(COLS - 1, Math.max(0, sel.fc + dc)));
    sel.fr = next.r;
    sel.fc = next.c;
    if(!extend){ sel.ar = sel.fr; sel.ac = sel.fc; }
    ensureRow(sel.fr);
    paintSelection();
    syncBar();
    const row = cells[sel.fr];
    const td = row ? row[sel.fc] : null;
    if(td && td.scrollIntoView) td.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  function clearSelection(){
    const R = rect();
    for(let r = R.r1; r <= R.r2; r++){
      for(let c = R.c1; c <= R.c2; c++){
        setCell(refOf(r, c), "");
        const t = tab();
        if(t.style[refOf(r, c)]) delete t.style[refOf(r, c)];
      }
    }
    recomputeAll();
    paintSelection();
    saveSoon();
    syncBar();
  }

  table.addEventListener("mousedown", e => {
    if(e.target.closest(".cell-input")) return;
    if(!fileId) return;

    const th = e.target.closest("th");
    if(th){
      if(th.dataset.col != null){
        sel = { ar: 0, ac: +th.dataset.col, fr: ROWS - 1, fc: +th.dataset.col };
      } else if(th.dataset.row != null){
        sel = { ar: +th.dataset.row, ac: 0, fr: +th.dataset.row, fc: COLS - 1 };
      } else {
        sel = { ar: 0, ac: 0, fr: ROWS - 1, fc: COLS - 1 };
      }
      dragging = false;
      paintSelection();
      syncBar();
      table.focus({ preventScroll: true });
      e.preventDefault();
      return;
    }

    const td = e.target.closest("td");
    if(!td || td.dataset.r == null || td.dataset.c == null) return;
    const r = +td.dataset.r, c = +td.dataset.c;
    if(e.shiftKey){
      sel.fr = r;
      sel.fc = c;
    } else {
      sel = { ar: r, ac: c, fr: r, fc: c };
      dragging = true;
    }
    paintSelection();
    syncBar();
    table.focus({ preventScroll: true });
    e.preventDefault();
  });

  table.addEventListener("dblclick", e => {
    const td = e.target.closest("td");
    if(!td || td.dataset.r == null || td.dataset.c == null || editing) return;
    startEdit(+td.dataset.r, +td.dataset.c, null);
  });

  document.addEventListener("mousemove", e => {
    if(!dragging || editing || !fileId) return;
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const td = el && el.closest ? el.closest("#sheet td") : null;
    if(!td || td.dataset.r == null || td.dataset.c == null) return;
    const r = +td.dataset.r, c = +td.dataset.c;
    if(r === sel.fr && c === sel.fc) return;
    sel.fr = r;
    sel.fc = c;
    paintSelection();
    syncBar();
  });

  document.addEventListener("mouseup", () => { dragging = false; });

  table.addEventListener("keydown", e => {
    if(!fileId || editing) return;
    const extend = e.shiftKey;

    if(e.key === "ArrowUp"){ e.preventDefault(); return moveFocus(-1, 0, extend); }
    if(e.key === "ArrowDown"){ e.preventDefault(); return moveFocus(1, 0, extend); }
    if(e.key === "ArrowLeft"){ e.preventDefault(); return moveFocus(0, -1, extend); }
    if(e.key === "ArrowRight"){ e.preventDefault(); return moveFocus(0, 1, extend); }
    if(e.key === "Tab"){ e.preventDefault(); return moveFocus(0, extend ? -1 : 1, false); }
    if(e.key === "Enter" || e.key === "F2"){ e.preventDefault(); return startEdit(sel.fr, sel.fc, null); }
    if(e.key === "Delete" || e.key === "Backspace"){ e.preventDefault(); return clearSelection(); }
    if(e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey){
      e.preventDefault();
      return startEdit(sel.fr, sel.fc, e.key);
    }
  });

  /* ------------------------------------------------------- copy & paste */

  table.addEventListener("copy", e => {
    if(editing || !fileId) return;
    const R = rect();
    const t = tab();
    const lines = [];
    for(let r = R.r1; r <= R.r2; r++){
      const row = [];
      for(let c = R.c1; c <= R.c2; c++){
        const merge = t ? mergeAt(t, r, c) : null;
        row.push(merge && !isMergeAnchor(merge, r, c) ? "" : raw(refOf(r, c)));
      }
      lines.push(row.join("\t"));
    }
    if(e.clipboardData){
      e.clipboardData.setData("text/plain", lines.join("\n"));
      e.preventDefault();
    }
  });

  table.addEventListener("paste", e => {
    if(editing || !fileId) return;
    const data = e.clipboardData ? e.clipboardData.getData("text/plain") : "";
    if(!data) return;
    e.preventDefault();
    const rows = data.replace(/\r/g, "").split("\n");
    const widest = rows.reduce((m, line) => Math.max(m, line.split("\t").length), 0);
    if(sel.fr + rows.length > ROWS || sel.fc + widest > COLS){
      setDims(Math.max(ROWS, sel.fr + rows.length), Math.max(COLS, sel.fc + widest));
      recomputeAll();
    }
    const pasteTab = tab();
    if(pasteTab && mergesOf(pasteTab).length){
      const pr1 = sel.fr, pc1 = sel.fc, pr2 = sel.fr + rows.length - 1, pc2 = sel.fc + widest - 1;
      pasteTab.merges = mergesOf(pasteTab).filter(m =>
        m.r2 < pr1 || m.r1 > pr2 || m.c2 < pc1 || m.c1 > pc2);
      buildGrid();
    }
    rows.forEach((line, ri) => {
      const cols = line.split("\t");
      cols.forEach((value, ci) => {
        const r = sel.fr + ri, c = sel.fc + ci;
        if(r >= ROWS || c >= COLS) return;
        setCell(refOf(r, c), value.trim());
      });
    });
    pendingLabel = "Paste";
    recomputeAll();
    saveNow();
    syncBar();
  });

  /* -------------------------------------------------------- formula bar */

  fxInput.addEventListener("input", () => {
    if(!fileId || !single()) return;
    const value = fxInput.value.trim();
    const problem = validationProblem(tab(), sel.fr, sel.fc, value);
    fxInput.classList.toggle("invalid", !!problem);
    fxInput.title = problem || "";
    if(problem) return;
    setCell(refOf(sel.fr, sel.fc), value);
    recomputeAll();
    saveSoon();
  });

  fxInput.addEventListener("keydown", e => {
    if(e.key === "Enter"){
      e.preventDefault();
      if(fileId){
        const problem = validationProblem(tab(), sel.fr, sel.fc, fxInput.value.trim());
        if(problem){ toast(problem); return; }
        moveFocus(1, 0, false);
        table.focus();
      }
    }
    if(e.key === "Escape"){ syncBar(); if(fileId) table.focus(); }
  });

  /* --------------------------------------------------------- formatting */

  function eachSelected(fn){
    const t = tab();
    if(!t) return;
    const R = rect();
    for(let r = R.r1; r <= R.r2; r++){
      for(let c = R.c1; c <= R.c2; c++){
        const ref = refOf(r, c);
        t.style[ref] = t.style[ref] || {};
        fn(t.style[ref]);
        if(!Object.keys(t.style[ref]).length) delete t.style[ref];
        paintCell(r, c);
      }
    }
    saveSoon();
  }

  function toggleStyle(key){
    eachSelected(st => { if(st[key]) delete st[key]; else st[key] = 1; });
  }

  $("#sheet-bold").addEventListener("click", () => toggleStyle("b"));
  $("#sheet-italic").addEventListener("click", () => toggleStyle("i"));
  $("#sheet-left").addEventListener("click", () => eachSelected(st => { st.a = "left"; }));
  $("#sheet-center").addEventListener("click", () => eachSelected(st => { st.a = "center"; }));
  $("#sheet-right").addEventListener("click", () => eachSelected(st => { st.a = "right"; }));
  $("#sheet-money").addEventListener("click", () => eachSelected(st => {
    if(st.f === "money") delete st.f; else st.f = "money";
  }));
  $("#sheet-pct").addEventListener("click", () => eachSelected(st => {
    if(st.f === "pct") delete st.f; else st.f = "pct";
  }));

  $("#sheet-format").addEventListener("change", e => {
    const format = e.target.value;
    e.target.value = "";
    eachSelected(st => { if(format) st.f = format; else delete st.f; });
  });

  $("#sheet-fill").addEventListener("input", e => {
    const colour = e.target.value;
    eachSelected(st => { st.bg = colour; });
  });

  $("#sheet-border").addEventListener("change", e => {
    const kind = e.target.value;
    e.target.value = "";
    if(!kind) return;
    eachSelected(st => {
      if(kind === "none") delete st.bd; else st.bd = kind;
    });
    toast(kind === "none" ? "Borders cleared" : "Borders applied to " + selLabel());
  });

  $("#sheet-merge").addEventListener("click", () => {
    if(!fileId) return;
    const t = tab();
    if(!t) return;
    const R = rect();
    const existing = mergeAt(t, R.r1, R.c1);

    if(single() && existing){
      t.merges = mergesOf(t).filter(m => m !== existing);
      buildGrid();
      recomputeAll();
      paintSelection();
      syncBar();
      saveNow();
      toast("Cells unmerged");
      return;
    }
    if(single()) return toast("Select two or more cells to merge.");

    const label = refOf(R.r1, R.c1) + ":" + refOf(R.r2, R.c2);
    t.merges = mergesOf(t).filter(m => m.r2 < R.r1 || m.r1 > R.r2 || m.c2 < R.c1 || m.c1 > R.c2);
    for(let r = R.r1; r <= R.r2; r++){
      for(let c = R.c1; c <= R.c2; c++){
        if(r === R.r1 && c === R.c1) continue;
        delete t.cells[refOf(r, c)];
        delete t.style[refOf(r, c)];
      }
    }
    t.merges.push({ r1: R.r1, c1: R.c1, r2: R.r2, c2: R.c2 });
    sel = { ar: R.r1, ac: R.c1, fr: R.r1, fc: R.c1 };
    buildGrid();
    recomputeAll();
    paintSelection();
    syncBar();
    saveNow();
    toast("Merged " + label);
  });
  $("#sheet-plain").addEventListener("click", () => {
    const t = tab();
    if(!t) return;
    const R = rect();
    for(let r = R.r1; r <= R.r2; r++){
      for(let c = R.c1; c <= R.c2; c++){
        delete t.style[refOf(r, c)];
        paintCell(r, c);
      }
    }
    saveSoon();
  });

  $("#sheet-sum").addEventListener("click", () => {
    if(!fileId) return;
    const R = rect();
    let target, formula;
    if(single()){
      if(R.r2 === 0) return toast("Put the total below the numbers you want to add.");
      target = refOf(R.r2, R.c1);
      formula = "=SUM(" + colName(R.c1) + "1:" + colName(R.c1) + R.r2 + ")";
    } else {
      if(R.r2 + 1 >= ROWS) return toast("No free row below the selection.");
      target = refOf(R.r2 + 1, R.c1);
      formula = "=SUM(" + refOf(R.r1, R.c1) + ":" + refOf(R.r2, R.c2) + ")";
    }
    setCell(target, formula);
    recomputeAll();
    saveSoon();
    syncBar();
  });

  nameEl.addEventListener("input", () => { saveSoon(); });

  /* -------------------------------------------------------------- tabs */

  function renderTabs(){
    tabsEl.innerHTML = "";
    if(!book) return;
    book.tabs.forEach((t, i) => {
      const b = document.createElement("button");
      b.className = "tab" + (i === book.active ? " active" : "");
      b.title = "Double-click to rename";
      const label = document.createElement("span");
      label.textContent = t.name;
      b.appendChild(label);
      b.addEventListener("click", () => switchTab(i));
      b.addEventListener("dblclick", () => {
        ui.ask({ title: "Rename sheet", label: "Name", value: t.name, ok: "Rename" }).then(name => {
          if(!name) return;
          t.name = name;
          renderTabs();
          renderCharts();
          saveSoon();
        });
      });
      if(i === book.active && book.tabs.length > 1){
        const x = document.createElement("span");
        x.className = "x";
        x.textContent = "✕";
        x.title = "Delete sheet";
        x.addEventListener("click", ev => { ev.stopPropagation(); removeTab(i); });
        b.appendChild(x);
      }
      tabsEl.appendChild(b);
    });
    const add = document.createElement("button");
    add.className = "tab-add";
    add.textContent = "+";
    add.title = "Add sheet";
    add.addEventListener("click", addTab);
    tabsEl.appendChild(add);
  }

  function switchTab(i){
    if(!book || i === book.active) return;
    book.active = i;
    sel = { ar: 0, ac: 0, fr: 0, fc: 0 };
    buildGrid(0);
    if(wrapEl) wrapEl.scrollTop = 0;
    recomputeAll();
    paintSelection();
    syncBar();
    renderTabs();
    renderCharts();
    saveSoon();
  }

  function addTab(){
    if(!book) return;
    book.tabs.push(blankTab("Sheet" + (book.tabs.length + 1)));
    book.active = book.tabs.length - 1;
    sel = { ar: 0, ac: 0, fr: 0, fc: 0 };
    buildGrid(0);
    if(wrapEl) wrapEl.scrollTop = 0;
    recomputeAll();
    paintSelection();
    syncBar();
    renderTabs();
    renderCharts();
    saveSoon();
  }

  function removeTab(i){
    if(!book || book.tabs.length === 1) return;
    ui.confirm({
      title: "Delete sheet?",
      body: "“" + App.escapeHtml(book.tabs[i].name) + "” and its charts will be removed.",
      ok: "Delete"
    }).then(yes => {
      if(!yes) return;
      book.tabs.splice(i, 1);
      book.active = Math.max(0, Math.min(book.active, book.tabs.length - 1));
      buildGrid(0);
      if(wrapEl) wrapEl.scrollTop = 0;
      recomputeAll();
      paintSelection();
      syncBar();
      renderTabs();
      renderCharts();
      saveNow();
    });
  }

  /* ------------------------------------------------------------ charts */

  function cellValueAt(t, r, c){
    const ref = refOf(r, c);
    const text = rawIn(t, ref);
    if(!text) return "";
    if(text.charAt(0) === "="){
      const v = valueIn(t, ref);
      return Formula.isError(v) ? "" : v;
    }
    const n = parseFloat(text.replace(/,/g, ""));
    return isNaN(n) ? text : n;
  }

  function specFor(t, chart){
    /* An imported chart may carry literal data or several source ranges that
       no single rectangle describes. Its own spec then wins over the range. */
    if(chart.spec && Array.isArray(chart.spec.series)){
      return Object.assign({}, chart.spec, {
        type: chart.type || chart.spec.type,
        title: chart.title || chart.spec.title || "Chart"
      });
    }
    const box = boxOf(chart.range);
    const fallback = { type: chart.type, categories: [], series: [], title: chart.title || "Chart" };
    if(!box) return fallback;

    let header = 0;
    if(box.r2 > box.r1){
      let allText = true, any = false;
      for(let c = box.c1; c <= box.c2; c++){
        const v = cellValueAt(t, box.r1, c);
        if(v === "") continue;
        any = true;
        if(typeof v === "number") allText = false;
      }
      if(any && allText) header = 1;
    }

    let firstIsCat = false;
    if(box.c2 > box.c1){
      let text = 0, nums = 0;
      for(let r = box.r1 + header; r <= box.r2; r++){
        const v = cellValueAt(t, r, box.c1);
        if(v === "") continue;
        if(typeof v === "number") nums++; else text++;
      }
      firstIsCat = text > 0 && text >= nums;
    }

    const categories = [];
    for(let r = box.r1 + header; r <= box.r2; r++){
      categories.push(firstIsCat ? String(cellValueAt(t, r, box.c1) || refOf(r, box.c1)) : "Row " + (r + 1));
    }

    const series = [];
    for(let c = firstIsCat ? box.c1 + 1 : box.c1; c <= box.c2; c++){
      const head = header ? cellValueAt(t, box.r1, c) : "";
      const label = head !== "" && typeof head !== "number" ? String(head) : colName(c);
      const values = [];
      for(let r = box.r1 + header; r <= box.r2; r++){
        const v = cellValueAt(t, r, c);
        values.push(typeof v === "number" ? v : 0);
      }
      series.push({ label, values });
    }

    if(!series.length) series.push({ label: "Series", values: categories.map(() => 0) });

    const spec = { type: chart.type, categories, series, title: chart.title || "Chart" };
    if(chart.type === "pie") spec.series = spec.series.slice(0, 1);
    return spec;
  }

  function chartsOf(t){ return t && Array.isArray(t.charts) ? t.charts : []; }

  function renderCharts(){
    chartStrip.innerHTML = "";
    const t = tab();
    const charts = chartsOf(t);
    chartStrip.hidden = !charts.length;
    if(!charts.length) return;

    charts.forEach(ch => {
      const spec = specFor(t, ch);
      const svg = App.Charts.render(spec);

      const card = document.createElement("div");
      card.className = "chart-card";
      card.innerHTML =
        '<div class="cc-head"><strong></strong><span class="cc-range"></span></div>' +
        '<div class="cc-body"></div><div class="cc-actions"></div>';
      card.querySelector("strong").textContent = ch.title || "Chart";
      card.querySelector(".cc-range").textContent = ch.range;
      card.querySelector(".cc-body").innerHTML = svg;

      const actions = card.querySelector(".cc-actions");
      function btn(label, title, fn){
        const b = document.createElement("button");
        b.textContent = label;
        b.title = title;
        b.addEventListener("click", fn);
        actions.appendChild(b);
      }
      btn("To Slides", "Add this chart to the open deck", () => {
        App.Bridge.chartToSlide({ svg, title: ch.title || "Chart", label: ch.range });
      });
      btn("To Docs", "Insert this chart into the open document", () => {
        App.Bridge.chartToDoc({ svg, title: ch.title || "Chart" });
      });
      btn("Download", "Save the chart as an SVG file", () => {
        App.download((ch.title || "chart") + ".svg", svg, "image/svg+xml");
      });
      btn("Remove", "Remove this chart", () => {
        t.charts = chartsOf(t).filter(c => c.id !== ch.id);
        renderCharts();
        saveSoon();
      });

      chartStrip.appendChild(card);
    });
  }

  $("#sheet-chart").addEventListener("click", () => {
    if(!fileId) return;
    if(single()) return toast("Select a range first — drag across the cells to chart.");
    const t = tab();
    const range = selLabel();
    t.charts = chartsOf(t);
    t.charts.push({
      id: "c" + Date.now().toString(36),
      type: $("#chart-type").value,
      range,
      title: (t.name || "Sheet") + " · " + range
    });
    renderCharts();
    saveSoon();
    toast("Chart added under the grid");
  });

  /* --------------------------------------------------- range → document */

  function rangeTable(b, tabIndex, range){
    const t = b.tabs[tabIndex];
    const box = boxOf(range);
    if(!t || !box) return null;

    const cell = "border:1px solid #d0d5dd;padding:6px 10px;font-size:13px;text-align:left";
    const head = "border:1px solid #d0d5dd;padding:6px 10px;font-size:12px;font-weight:700;background:#f3f6fa;text-align:left";
    let html = '<table style="border-collapse:collapse;margin:12px 0">';
    html += '<thead><tr><th style="' + head + '"></th>';
    for(let c = box.c1; c <= box.c2; c++) html += '<th style="' + head + '">' + colName(c) + '</th>';
    html += '</tr></thead><tbody>';

    for(let r = box.r1; r <= box.r2; r++){
      html += '<tr><th style="' + head + '">' + (r + 1) + '</th>';
      for(let c = box.c1; c <= box.c2; c++){
        const ref = refOf(r, c);
        const text = rawIn(t, ref);
        let out = text;
        if(text.charAt(0) === "="){
          const v = valueIn(t, ref);
          out = String(v);
        }
        html += '<td style="' + cell + '">' + App.escapeHtml(out) + '</td>';
      }
      html += "</tr>";
    }
    html += "</tbody></table>";
    return { html, label: (t.name || "Sheet") + " · " + range.toUpperCase() };
  }

  $("#sheet-to-docs").addEventListener("click", () => {
    if(!fileId) return;
    const res = rangeTable(book, book.active, selLabel());
    if(!res) return;
    App.Bridge.tableToDoc(res.html, res.label);
  });

  /* -------------------------------------------------------- import/export */

  function parseCsv(text){
    const delim = text.indexOf("\t") !== -1 && text.indexOf(",") === -1 ? "\t" : ",";
    const rows = [];
    let row = [], field = "", quoted = false;

    for(let i = 0; i < text.length; i++){
      const ch = text[i];
      if(quoted){
        if(ch === '"'){
          if(text[i + 1] === '"'){ field += '"'; i++; }
          else quoted = false;
        } else field += ch;
      } else if(ch === '"'){
        quoted = true;
      } else if(ch === delim){
        row.push(field); field = "";
      } else if(ch === "\n"){
        row.push(field); rows.push(row); row = []; field = "";
      } else if(ch !== "\r"){
        field += ch;
      }
    }
    if(field !== "" || row.length){ row.push(field); rows.push(row); }
    return rows;
  }

  $("#sheets-import").addEventListener("click", () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".csv,.tsv,.txt,text/csv";
    input.addEventListener("change", () => {
      const file = input.files[0];
      if(!file) return;
      App.readFile(file).then(text => {
        const rows = parseCsv(text);
        const widest = rows.reduce((m, row) => Math.max(m, row.length), 0);
        const fitRows = clampDim(Math.max(40, rows.length), MIN_ROWS, MAX_ROWS);
        const fitCols = clampDim(Math.max(12, widest), MIN_COLS, MAX_COLS);
        const cellsMap = {};
        rows.forEach((row, r) => {
          if(r >= fitRows) return;
          row.forEach((value, c) => {
            if(c >= fitCols) return;
            const v = (value || "").trim();
            if(v !== "") cellsMap[refOf(r, c)] = v;
          });
        });
        const name = file.name.replace(/\.[a-z]+$/i, "") || "Imported sheet";
        const meta = files.create("sheet", name, {
          active: 0,
          rows: fitRows,
          cols: fitCols,
          tabs: [{ name: "Sheet1", cells: cellsMap, style: {}, charts: [], rules: [] }]
        });
        open(meta.id);
        toast("Imported " + rows.length + " rows from " + file.name);
      });
    });
    input.click();
  });

  $("#sheet-export").addEventListener("click", () => {
    if(!fileId) return;
    const t = tab();
    let maxR = 0, maxC = 0;
    Object.keys(t.cells).forEach(ref => {
      const p = parseRef(ref);
      if(!p) return;
      if(p.r > maxR) maxR = p.r;
      if(p.c > maxC) maxC = p.c;
    });
    const lines = [];
    for(let r = 0; r <= maxR; r++){
      const row = [];
      for(let c = 0; c <= maxC; c++){
        const ref = refOf(r, c);
        const raw = rawIn(t, ref);
        let v = raw;
        if(raw.charAt(0) === "="){
          const n = valueIn(t, ref);
          v = String(n);
        }
        row.push(/[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v);
      }
      lines.push(row.join(","));
    }
    download((nameEl.value.trim() || "sheet") + ".csv", lines.join("\n"), "text/csv;charset=utf-8");
  });

  /* ------------------------------------------------------------ XLSX */

  function xmlEsc(value){
    return String(value == null ? "" : value).replace(/[&<>"']/g,
      c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&apos;" }[c]));
  }

  function decodeXml(text){
    return String(text || "").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
  }

  function usedBox(t){
    let maxR = 0, maxC = 0;
    Object.keys(t.cells || {}).concat(Object.keys(t.style || {})).forEach(ref => {
      const p = parseRef(ref);
      if(!p) return;
      if(p.r > maxR) maxR = p.r;
      if(p.c > maxC) maxC = p.c;
    });
    mergesOf(t).forEach(m => {
      if(m.r2 > maxR) maxR = m.r2;
      if(m.c2 > maxC) maxC = m.c2;
    });
    return { maxR: maxR, maxC: maxC };
  }

  /* Excel serial numbers count days from 1899-12-30 (the 1900 leap bug is
     baked into that epoch), which is what a date cell has to contain. */
  const NUM_FORMATS = { money: 164, pct: 10, num: 4, int: 3, date: 14 };

  function dateNumber(value){
    const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(value || "").trim());
    if(iso){
      const days = (Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])) -
        Date.UTC(1899, 11, 30)) / 86400000;
      return isFinite(days) ? Math.round(days) : null;
    }
    const n = Number(value);
    return value !== "" && isFinite(n) ? n : null;
  }

  function borderSides(t, r, c, st){
    if(st.bd === "all") return { l: true, r: true, t: true, b: true };
    if(st.bd !== "out") return null;
    const drawn = (rr, cc) => rr >= 0 && rr < book.rows && cc >= 0 && cc < book.cols &&
      (((t.style && t.style[refOf(rr, cc)]) || {}).bd === "out");
    return { t: !drawn(r - 1, c), b: !drawn(r + 1, c), l: !drawn(r, c - 1), r: !drawn(r, c + 1) };
  }

  /* One registry per workbook: fonts, fills and borders are shared across
     sheets, and each distinct combination becomes one cellXf. */
  function styleRegistry(){
    const fonts = ['<font><sz val="11"/><color rgb="FF000000"/><name val="Calibri"/><family val="2"/></font>'];
    const fontIds = { "000": 0 };
    const fills = ['<fill><patternFill patternType="none"/></fill>',
      '<fill><patternFill patternType="gray125"/></fill>'];
    const fillIds = {};
    const borders = ["<border><left/><right/><top/><bottom/><diagonal/></border>"];
    const borderIds = {};
    const xfs = [{ attrs: ' numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"', align: "" }];
    const xfIds = {};
    const numFmts = {};
    const dxfs = [];
    const dxfIds = {};

    function fontId(st){
      const key = (st.b ? 1 : 0) + "" + (st.i ? 1 : 0) + (st.u ? 1 : 0);
      if(fontIds[key] != null) return fontIds[key];
      const id = fonts.length;
      fonts.push("<font>" + (st.b ? "<b/>" : "") + (st.i ? "<i/>" : "") + (st.u ? "<u/>" : "") +
        '<sz val="11"/><color rgb="FF000000"/><name val="Calibri"/><family val="2"/></font>');
      fontIds[key] = id;
      return id;
    }

    function fillId(st){
      if(!st.bg) return 0;
      const colour = String(st.bg).replace(/^#/, "").slice(-6).toUpperCase();
      if(!/^[0-9A-F]{6}$/.test(colour)) return 0;
      if(fillIds[colour] != null) return fillIds[colour];
      const id = fills.length;
      fills.push('<fill><patternFill patternType="solid"><fgColor rgb="FF' + colour +
        '"/><bgColor indexed="64"/></patternFill></fill>');
      fillIds[colour] = id;
      return id;
    }

    /* A conditional rule's colour goes into a differential format, which is
       what Excel reads for a fill without changing the cell's own style. */
    function dxf(rule){
      const fill = String(rule.color || "#ffe08a").replace(/^#/, "").slice(-6).toUpperCase();
      if(!/^[0-9A-F]{6}$/.test(fill)) return 0;
      if(dxfIds[fill] != null) return dxfIds[fill];
      const ink = String(textOn(rule.color || "#ffe08a")).replace(/^#/, "").toUpperCase();
      const id = dxfs.length;
      dxfs.push('<dxf><font><color rgb="FF' + ink + '"/></font>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FF' + fill +
        '"/><bgColor indexed="64"/></patternFill></fill></dxf>');
      dxfIds[fill] = id;
      return id;
    }

    function borderId(sides){
      if(!sides) return 0;
      const key = ["l", "r", "t", "b"].map(side => sides[side] ? 1 : 0).join("");
      if(key === "0000") return 0;
      if(borderIds[key] != null) return borderIds[key];
      const edge = side => {
        const tag = { l: "left", r: "right", t: "top", b: "bottom" }[side];
        return sides[side]
          ? "<" + tag + ' style="thin"><color rgb="FF9CA3AF"/></' + tag + ">"
          : "<" + tag + "/>";
      };
      const id = borders.length;
      borders.push("<border>" + edge("l") + edge("r") + edge("t") + edge("b") + "<diagonal/></border>");
      borderIds[key] = id;
      return id;
    }

    function xf(st, sides){
      const numId = NUM_FORMATS[st.f] || 0;
      if(numId === 164) numFmts.money = true;
      const fid = fontId(st), flid = fillId(st), bid = borderId(sides);
      const key = [fid, flid, bid, numId, st.a || ""].join("|");
      if(xfIds[key] != null) return xfIds[key];
      const id = xfs.length;
      const attrs = ' numFmtId="' + numId + '" fontId="' + fid + '" fillId="' + flid +
        '" borderId="' + bid + '" xfId="0"' +
        (numId ? ' applyNumberFormat="1"' : "") +
        (fid ? ' applyFont="1"' : "") + (flid ? ' applyFill="1"' : "") +
        (bid ? ' applyBorder="1"' : "") + (st.a ? ' applyAlignment="1"' : "");
      xfs.push({ attrs: attrs, align: st.a || "" });
      xfIds[key] = id;
      return id;
    }

    function xml(){
      return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        (numFmts.money
          ? '<numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00"/></numFmts>'
          : "") +
        '<fonts count="' + fonts.length + '">' + fonts.join("") + "</fonts>" +
        '<fills count="' + fills.length + '">' + fills.join("") + "</fills>" +
        '<borders count="' + borders.length + '">' + borders.join("") + "</borders>" +
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
        '<cellXfs count="' + xfs.length + '">' + xfs.map(entry =>
          "<xf" + entry.attrs + (entry.align
            ? "><alignment horizontal=\"" + entry.align + "\"/></xf>"
            : "/>")).join("") + "</cellXfs>" +
        '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
        (dxfs.length ? '<dxfs count="' + dxfs.length + '">' + dxfs.join("") + "</dxfs>" : "") +
        "</styleSheet>";
    }

    return { xf: xf, dxf: dxf, xml: xml };
  }

  function sheetXml(t, reg){
    const box = usedBox(t);
    let rows = "";
    for(let r = 0; r <= box.maxR; r++){
      let line = "";
      for(let c = 0; c <= box.maxC; c++){
        const ref = refOf(r, c);
        const text = rawIn(t, ref);
        const st = (t.style && t.style[ref]) || {};
        const id = reg.xf(st, borderSides(t, r, c, st));
        const attr = id ? ' s="' + id + '"' : "";
        if(!text){
          if(st.bg || st.bd) line += '<c r="' + ref + '"' + attr + "/>";
          continue;
        }
        if(text.charAt(0) === "="){
          line += Formula.cellXml(ref, text.slice(1), valueIn(t, ref), attr);
          continue;
        }
        const value = text;
        if(value === ""){
          if(st.bg || st.bd) line += '<c r="' + ref + '"' + attr + "/>";
          continue;
        }
        if(st.f === "date"){
          const serial = dateNumber(value);
          if(serial != null){
            line += '<c r="' + ref + '"' + attr + "><v>" + serial + "</v></c>";
            continue;
          }
        }
        const numeric = /^-?\d+(\.\d+)?$/.test(String(value).trim());
        line += '<c r="' + ref + '"' + attr + (numeric ? "" : ' t="inlineStr"') + ">" +
          (numeric ? "<v>" + Number(value) + "</v>"
            : '<is><t xml:space="preserve">' + xmlEsc(value) + "</t></is>") + "</c>";
      }
      if(line) rows += '<row r="' + (r + 1) + '">' + line + "</row>";
    }

    const widths = Object.keys(t.widths || {}).filter(key => t.widths[key]).map(key => {
      const c = parseInt(key, 10) + 1;
      return '<col min="' + c + '" max="' + c + '" width="' + (t.widths[key] / 7).toFixed(1) + '" customWidth="1"/>';
    }).join("");

    const merges = mergesOf(t).map(m =>
      '<mergeCell ref="' + refOf(m.r1, m.c1) + ":" + refOf(m.r2, m.c2) + '"/>').join("");

    const cf = rulesOf(t).map((rule, index) => {
      const span = refOf(rule.r1, rule.c1) + ":" + refOf(rule.r2, rule.c2);
      const id = reg.dxf(rule);
      const priority = index + 1;
      let body = "";
      if(rule.type === "gt" && isFinite(rule.a)){
        body = '<cfRule type="cellIs" dxfId="' + id + '" priority="' + priority +
          '" operator="greaterThan"><formula>' + Number(rule.a) + "</formula></cfRule>";
      } else if(rule.type === "lt" && isFinite(rule.a)){
        body = '<cfRule type="cellIs" dxfId="' + id + '" priority="' + priority +
          '" operator="lessThan"><formula>' + Number(rule.a) + "</formula></cfRule>";
      } else if(rule.type === "between" && isFinite(rule.a) && isFinite(rule.b)){
        body = '<cfRule type="cellIs" dxfId="' + id + '" priority="' + priority +
          '" operator="between"><formula>' + Number(rule.a) + "</formula><formula>" +
          Number(rule.b) + "</formula></cfRule>";
      } else if(rule.type === "contains" && String(rule.a || "").trim()){
        const needle = String(rule.a);
        body = '<cfRule type="containsText" dxfId="' + id + '" priority="' + priority +
          '" operator="containsText" text="' + xmlEsc(needle) + '"><formula>NOT(ISERROR(SEARCH("' +
          xmlEsc(needle) + '",' + refOf(rule.r1, rule.c1) + ")))</formula></cfRule>";
      }
      return body ? '<conditionalFormatting sqref="' + span + '">' + body + "</conditionalFormatting>" : "";
    }).join("");

    const validations = validationsOf(t).map(v => {
      const span = refOf(v.r1, v.c1) + ":" + refOf(v.r2, v.c2);
      if(v.type === "list" && Array.isArray(v.list) && v.list.length){
        return '<dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="' + span +
          '"><formula1>"' + xmlEsc(v.list.join(",")) + '"</formula1></dataValidation>';
      }
      if(v.type === "number"){
        const lo = v.min != null && isFinite(v.min) ? Number(v.min) : null;
        const hi = v.max != null && isFinite(v.max) ? Number(v.max) : null;
        if(lo == null && hi == null) return "";
        const operator = lo != null && hi != null ? "between" : (lo != null ? "greaterThanOrEqual" : "lessThanOrEqual");
        const formulas = lo != null && hi != null
          ? "<formula1>" + lo + "</formula1><formula2>" + hi + "</formula2>"
          : "<formula1>" + (lo != null ? lo : hi) + "</formula1>";
        return '<dataValidation type="decimal" operator="' + operator +
          '" allowBlank="1" showErrorMessage="1" sqref="' + span + '">' + formulas + "</dataValidation>";
      }
      if(v.type === "date"){
        const serial = text => {
          if(text){
            const n = dateNumber(text);
            if(n != null) return n;
          }
          return null;
        };
        const lo = serial(v.minText);
        const hi = serial(v.maxText);
        if(lo == null && hi == null) return "";
        const operator = lo != null && hi != null ? "between" : (lo != null ? "greaterThanOrEqual" : "lessThanOrEqual");
        const formulas = lo != null && hi != null
          ? "<formula1>" + lo + "</formula1><formula2>" + hi + "</formula2>"
          : "<formula1>" + (lo != null ? lo : hi) + "</formula1>";
        return '<dataValidation type="date" operator="' + operator +
          '" allowBlank="1" showErrorMessage="1" sqref="' + span + '">' + formulas + "</dataValidation>";
      }
      if(v.type === "text" && v.max != null && isFinite(v.max)){
        return '<dataValidation type="textLength" operator="lessThanOrEqual" allowBlank="1"' +
          ' showErrorMessage="1" sqref="' + span + '"><formula1>' + Number(v.max) + "</formula1></dataValidation>";
      }
      return "";
    }).filter(Boolean);

    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      (widths ? "<cols>" + widths + "</cols>" : "") +
      "<sheetData>" + rows + "</sheetData>" +
      (merges ? '<mergeCells count="' + mergesOf(t).length + '">' + merges + "</mergeCells>" : "") +
      cf +
      (validations.length ? '<dataValidations count="' + validations.length + '">' +
        validations.join("") + "</dataValidations>" : "") +
      "</worksheet>";
  }

  function xlsxBlob(){
    const tabs = book.tabs;
    const files = [];
    const registry = styleRegistry();
    const chartParts = [];
    const drawingParts = [];
    const sheetRels = [];
    let chartNo = 0;
    let drawingNo = 0;

    const sheetBodies = tabs.map((t, i) => {
      let xml = sheetXml(t, registry);
      const charts = chartsOf(t);
      if(!charts.length) return xml;

      drawingNo++;
      const base = chartNo;
      const local = charts.map((ch, k) => {
        chartNo++;
        const spec = specFor(t, ch);
        chartParts.push({ index: chartNo, xml: App.Charts.chartXml(spec, chartNo, ch.range) });
        return { spec: spec, title: ch.title || spec.title };
      });
      drawingParts.push({
        index: drawingNo,
        xml: App.Charts.drawingXml(local, Math.max(40, usedBox(t).maxR + 2)),
        rels: local.map((ch, k) => '<Relationship Id="rId' + (k + 1) +
          '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart' +
          (base + k + 1) + '.xml"/>').join("")
      });
      sheetRels.push({ sheet: i + 1, drawing: drawingNo });
      return xml.replace("</worksheet>", '<drawing r:id="rIdDr1"/></worksheet>');
    });

    const contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      chartParts.map(part => '<Override PartName="/xl/charts/chart' + part.index +
        '.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>').join("") +
      drawingParts.map(part => '<Override PartName="/xl/drawings/drawing' + part.index +
        '.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>').join("") +
      tabs.map((t, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) +
        '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join("") +
      "</Types>";

    const relationships = tabs.map((t, i) => '<Relationship Id="rId' + (i + 1) +
      '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' +
      (i + 1) + '.xml"/>').join("") +
      '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>';

    const workbook = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
      tabs.map((t, i) => '<sheet name="' + xmlEsc(String(t.name || "Sheet" + (i + 1)).replace(/[\\/?*\[\]:]/g, " ").slice(0, 31)) +
        '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join("") +
      '</sheets><calcPr calcId="124519" fullCalcOnLoad="1"/></workbook>';

    files.push({ name: "[Content_Types].xml", data: contentTypes });
    files.push({ name: "_rels/.rels", data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' });
    files.push({ name: "xl/workbook.xml", data: workbook });
    files.push({ name: "xl/_rels/workbook.xml.rels", data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + relationships + "</Relationships>" });
    tabs.forEach((t, i) => files.push({ name: "xl/worksheets/sheet" + (i + 1) + ".xml", data: sheetBodies[i] }));
    sheetRels.forEach(entry => files.push({
      name: "xl/worksheets/_rels/sheet" + entry.sheet + ".xml.rels",
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rIdDr1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing' +
        entry.drawing + '.xml"/></Relationships>'
    }));
    drawingParts.forEach(part => {
      files.push({ name: "xl/drawings/drawing" + part.index + ".xml", data: part.xml });
      files.push({ name: "xl/drawings/_rels/drawing" + part.index + ".xml.rels",
        data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          part.rels + "</Relationships>" });
    });
    chartParts.forEach(part => files.push({ name: "xl/charts/chart" + part.index + ".xml", data: part.xml }));
    /* The registry grows as each sheet's cells are written, so the styles part
       is serialised last — otherwise its xf list is missing everything the
       sheet XML references. */
    files.push({ name: "xl/styles.xml", data: registry.xml() });
    const out = Vba && Vba.attach ? Vba.attach(files, "sheet", book.vba).files : files;
    return App.Zip.build(out);
  }

  $("#sheet-export-xlsx").addEventListener("click", () => {
    if(!fileId) return;
    const macros = !!(book && book.vba && book.vba.data);
    download((nameEl.value.trim() || "workbook") + (macros ? ".xlsm" : ".xlsx"), xlsxBlob(),
      macros ? "application/vnd.ms-excel.sheet.macroEnabled.12" :
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    const charts = book.tabs.reduce((n, t) => n + chartsOf(t).length, 0);
    toast((macros ? "Macro-enabled workbook" : "Excel workbook") + " exported" +
      (charts ? " with " + charts + (charts === 1 ? " chart" : " charts") : "") +
      (macros ? " — VBA project attached, never run" : ""));
  });

  /* OpenDocument and Excel 97 writers get the live value of every formula, so
     the saved file opens with the numbers the grid shows. */
  function exportBook(ext, type, label){
    if(!fileId || !book) return;
    saveNow();
    const writers = App.formats && App.formats.writers;
    if(!writers) return toast("The workbook writer is not ready in this build.");
    try {
      const live = Object.assign({}, book, {
        valueOf(t, ref){
          if(!t) return "";
          const raw = String((t.cells && t.cells[ref]) || "");
          if(raw.charAt(0) !== "=") return raw;
          const value = valueIn(t, ref);
          return Formula.isError(value) ? { error: true, value: value } : value;
        }
      });
      const output = writers[ext](live);
      download((nameEl.value.trim() || "workbook") + "." + ext, output, type);
      toast(label + " exported");
    } catch(error){
      toast("That workbook could not be written as " + label + ".");
    }
  }

  $("#sheet-export-ods").addEventListener("click", () =>
    exportBook("ods", "application/vnd.oasis.opendocument.spreadsheet", "OpenDocument workbook"));
  $("#sheet-export-fods").addEventListener("click", () =>
    exportBook("fods", "application/vnd.oasis.opendocument.spreadsheet-flat-xml", "Flat OpenDocument workbook"));
  $("#sheet-export-xls").addEventListener("click", () =>
    exportBook("xls", "application/vnd.ms-excel", "Excel 97 workbook"));

  function parseSharedStrings(xml){
    const out = [];
    const re = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
    let m;
    while((m = re.exec(xml))){
      const runs = m[1].match(/<t\b[^>]*>[\s\S]*?<\/t>/g) || [];
      out.push(runs.map(run => decodeXml(run.replace(/<[^>]+>/g, ""))).join(""));
    }
    return out;
  }

  function parseMerges(xml){
    const out = [];
    const re = /<mergeCell\b[^>]*ref="([^"]+)"/g;
    let m;
    while((m = re.exec(xml))){
      const box = boxOf(m[1]);
      if(box) out.push(box);
    }
    return out;
  }

  function parseSqref(text){
    return String(text || "").split(/\s+/).map(boxOf).filter(Boolean);
  }

  /* A frozen pane is the sheetView's pane element. Quartet freezes the top row
     and the first column, so any split on each axis maps to that flag. */
  function parseFreeze(xml){
    const m = /<pane\b([^>]*?)\/?>/.exec(xml);
    if(!m || !/state="frozen(?:Split)?"/i.test(m[1])) return { freeze: false, freezeCol: false };
    const axis = name => parseFloat((new RegExp(name + "=\"([\\d.]+)\"").exec(m[1]) || [])[1] || "0");
    return { freeze: axis("ySplit") > 0, freezeCol: axis("xSplit") > 0 };
  }

  /* Differential formats (dxfs) carry the fill a conditional rule applies. */
  function parseDxfs(xml){
    const out = [];
    const block = /<dxfs\b[^>]*>([\s\S]*?)<\/dxfs>/.exec(xml);
    if(!block) return out;
    const re = /<dxf\b[^>]*>([\s\S]*?)<\/dxf>/g;
    let m;
    while((m = re.exec(block[1]))){
      const fill = /<fill\b[^>]*>([\s\S]*?)<\/fill>/.exec(m[1]);
      const rgb = fill ? /<fgColor\b[^>]*rgb="([0-9A-Fa-f]{6,8})"/.exec(fill[1]) : null;
      out.push({ fill: rgb ? "#" + rgb[1].slice(-6).toLowerCase() : "" });
    }
    return out;
  }

  /* cellIs greater/less/between and containsText map to the rules Quartet can
     edit. Anything else (data bars, icons, colour scales, formulas) is left
     out rather than guessed. */
  function parseRules(xml, dxfs){
    const out = [];
    const blocks = /<conditionalFormatting\b[^>]*sqref="([^"]+)"[^>]*>([\s\S]*?)<\/conditionalFormatting>/g;
    let block;
    while((block = blocks.exec(xml))){
      const boxes = parseSqref(block[1]);
      const rules = /<cfRule\b([^>]*?)(?:\/>|>([\s\S]*?)<\/cfRule>)/g;
      let rule;
      while((rule = rules.exec(block[2]))){
        const attrs = rule[1] || "";
        const body = rule[2] || "";
        const type = (/(?:^|\s)type="([^"]+)"/.exec(attrs) || [])[1] || "";
        const operator = (/(?:^|\s)operator="([^"]+)"/.exec(attrs) || [])[1] || "";
        const dxfId = parseInt((/(?:^|\s)dxfId="(\d+)"/.exec(attrs) || [])[1] || "-1", 10);
        const textAttr = (/(?:^|\s)text="([^"]*)"/.exec(attrs) || [])[1] || "";
        const formulas = [];
        const formula = /<formula\b[^>]*>([\s\S]*?)<\/formula>/g;
        let fm;
        while((fm = formula.exec(body))) formulas.push(decodeXml(fm[1]));
        const color = (dxfs[dxfId] && dxfs[dxfId].fill) || "#ffe08a";
        let spec = null;
        if(type === "cellIs"){
          const kind = { greaterThan: "gt", greaterThanOrEqual: "gt", lessThan: "lt",
            lessThanOrEqual: "lt", between: "between" }[operator];
          const a = parseFloat(formulas[0]);
          const b = formulas[1] != null ? parseFloat(formulas[1]) : null;
          if(kind && isFinite(a)) spec = { type: kind, a: a, b: isFinite(b) ? b : null };
        } else if(type === "containsText"){
          const needle = textAttr || (/(?:SEARCH|FIND)\("([^"]*)"/.exec(body) || [])[1] || "";
          if(needle) spec = { type: "contains", a: needle, b: null };
        }
        if(!spec) continue;
        boxes.forEach(box => out.push({
          id: "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
          type: spec.type, a: spec.a, b: spec.b, color: color, text: textOn(color),
          r1: box.r1, c1: box.c1, r2: box.r2, c2: box.c2
        }));
      }
    }
    return out;
  }

  /* Excel styles: fonts (bold/italic/underline), pattern fills, alignment and
     number formats. Import is best-effort — a theme/indexed colour is skipped
     rather than guessed. */
  function parseStyles(xml){
    const fonts = [];
    const fontRe = /<font\b[^>]*>([\s\S]*?)<\/font>/g;
    let m;
    while((m = fontRe.exec(xml))){
      const off = value => new RegExp("<" + value + "\\b[^>]*val=\"(0|false)\"").test(m[1]);
      fonts.push({
        b: /<b\b/.test(m[1]) && !off("b"),
        i: /<i\b/.test(m[1]) && !off("i"),
        u: /<u\b/.test(m[1]) && !off("u")
      });
    }

    const fills = [];
    const fillRe = /<fill\b[^>]*>([\s\S]*?)<\/fill>/g;
    while((m = fillRe.exec(xml))){
      const rgb = /<fgColor\b[^>]*rgb=\"([0-9A-Fa-f]{6,8})\"/.exec(m[1]);
      fills.push(rgb ? "#" + rgb[1].slice(-6).toLowerCase() : "");
    }

    const custom = {};
    const numRe = /<numFmt\b[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/g;
    while((m = numRe.exec(xml))) custom[m[1]] = decodeXml(m[2]);

    const xfs = [];
    const block = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml);
    const xfRe = /<xf\b([^>]*?)(?:\/>|>([\s\S]*?)<\/xf>)/g;
    const body = block ? block[1] : "";
    while((m = xfRe.exec(body))){
      const attrs = m[1] || "";
      const numId = parseInt((/numFmtId="(\d+)"/.exec(attrs) || [])[1] || "0", 10);
      const fontId = parseInt((/fontId="(\d+)"/.exec(attrs) || [])[1] || "0", 10);
      const fillId = parseInt((/fillId="(\d+)"/.exec(attrs) || [])[1] || "0", 10);
      const align = /<alignment\b[^>]*horizontal="([^"]+)"/.exec(m[2] || "");
      const code = custom[numId] || "";
      let f = "";
      if(numId === 9 || numId === 10 || /%/.test(code)) f = "pct";
      else if(numId === 14 || numId === 22 || (/[ymd]/i.test(code) && !/[#0]/.test(code))) f = "date";
      else if(/0\.00/.test(code)) f = "num";
      else if(numId === 3 || numId === 4 || /#,##0/.test(code)) f = "money";
      xfs.push({
        font: fonts[fontId] || null,
        fill: fills[fillId] || "",
        align: align ? align[1] : "",
        f: f
      });
    }
    return { xfs: xfs, dxfs: parseDxfs(xml) };
  }

  function styleFor(styles, index){
    const xf = styles && styles.xfs ? styles.xfs[index] : null;
    if(!xf) return null;
    const st = {};
    if(xf.font){
      if(xf.font.b) st.b = 1;
      if(xf.font.i) st.i = 1;
      if(xf.font.u) st.u = 1;
    }
    if(xf.align === "center" || xf.align === "right" || xf.align === "left") st.a = xf.align;
    if(xf.fill) st.bg = xf.fill;
    if(xf.f) st.f = xf.f;
    return Object.keys(st).length ? st : null;
  }

  function parseCols(xml){
    const widths = {};
    const re = /<col\b([^>]*?)\/?>/g;
    let m;
    while((m = re.exec(xml))){
      const min = parseInt((/\bmin="(\d+)"/.exec(m[1]) || [])[1] || "0", 10);
      const max = parseInt((/\bmax="(\d+)"/.exec(m[1]) || [])[1] || "0", 10);
      const width = parseFloat((/\bwidth="([\d.]+)"/.exec(m[1]) || [])[1] || "0");
      if(!min || !max || !width) continue;
      for(let c = min; c <= max && c <= MAX_COLS; c++) widths[c - 1] = Math.round(width * 7);
    }
    return widths;
  }

  function parseSheetXml(xml, shared, styles){
    const cells = {};
    const style = {};
    const formulas = Formula.readFormulas(xml);
    const re = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let m;
    while((m = re.exec(xml))){
      const attrs = m[1] || "";
      const body = m[2] || "";
      const refMatch = /r="([A-Z]+[0-9]+)"/i.exec(attrs);
      if(!refMatch) continue;
      const ref = refMatch[1].toUpperCase();
      const place = parseRef(ref);
      if(!place || place.r >= MAX_ROWS || place.c >= MAX_COLS) continue;
      const typeMatch = /t="([^"]+)"/.exec(attrs);
      const type = typeMatch ? typeMatch[1] : "";
      /* The formula is the value: the cached <v> is only Excel's last result
         and would freeze the cell if the source data changed. */
      if(formulas[ref]){
        cells[ref] = "=" + formulas[ref];
      } else {
        let value = "";
        if(type === "inlineStr"){
          const text = /<t\b[^>]*>([\s\S]*?)<\/t>/.exec(body);
          value = text ? decodeXml(text[1]) : "";
        } else {
          const raw = /<v>([\s\S]*?)<\/v>/.exec(body);
          if(!raw) continue;
          value = decodeXml(raw[1]);
          if(type === "s") value = shared[parseInt(value, 10)] || "";
          else if(type === "b") value = value === "1" ? "TRUE" : "FALSE";
        }
        if(value !== "") cells[ref] = value;
      }
      const styleMatch = /\bs="(\d+)"/.exec(attrs);
      if(styleMatch){
        const st = styleFor(styles, parseInt(styleMatch[1], 10));
        if(st) style[ref] = st;
      }
    }
    return { cells: cells, style: style };
  }

  /* ------------------------------------------------------- chart parts */
  /* A drawing hangs off a worksheet through a relationship; the drawing's own
     relationships point at the chart parts. These helpers resolve that chain
     without assuming a fixed number for any part. */
  function resolvePart(baseDir, target){
    if(!target) return "";
    if(target.charAt(0) === "/") return target.slice(1);
    const out = [];
    (baseDir + target).split("/").forEach(part => {
      if(part === "..") out.pop();
      else if(part && part !== ".") out.push(part);
    });
    return out.join("/");
  }

  function relsOf(xml, baseDir){
    const out = {};
    const re = /<Relationship\b([^>]*?)\/?>/g;
    let m;
    while((m = re.exec(String(xml || "")))){
      const id = /\bId="([^"]+)"/.exec(m[1]);
      const target = /\bTarget="([^"]+)"/.exec(m[1]);
      if(!id || !target) continue;
      out[id[1]] = {
        target: resolvePart(baseDir, target[1]),
        type: (/(?:^|\s)Type="([^"]+)"/.exec(m[1]) || [])[1] || ""
      };
    }
    return out;
  }

  function refBox(text){
    const clean = String(text || "").replace(/\$/g, "").trim();
    const m = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/i.exec(clean);
    if(!m) return null;
    const c1 = colIndex(m[1].toUpperCase()), r1 = parseInt(m[2], 10) - 1;
    const c2 = m[3] ? colIndex(m[3].toUpperCase()) : c1;
    const r2 = m[4] ? parseInt(m[4], 10) - 1 : r1;
    return { r1: Math.min(r1, r2), c1: Math.min(c1, c2), r2: Math.max(r1, r2), c2: Math.max(c1, c2) };
  }

  function boxRange(box){
    return refOf(box.r1, box.c1) + (box.r1 === box.r2 && box.c1 === box.c2 ? "" : ":" + refOf(box.r2, box.c2));
  }

  /* Every <c:f> in the chart part is a source reference. When they agree on
     one sheet and box, the chart can stay live: editing those cells redraws
     it. Otherwise the parsed literal spec is used and the range is a label. */
  function chartRangeFor(xml, tabName){
    const text = String(xml || "");
    const re = /<(?:c:)?f\b[^>]*>([\s\S]*?)<\/(?:c:)?f>/g;
    let m, box = null, found = false;
    while((m = re.exec(text))){
      const ref = decodeXml(m[1]).trim();
      const bang = ref.lastIndexOf("!");
      const sheet = bang === -1 ? "" : ref.slice(0, bang).replace(/^'|'$/g, "").replace(/''/g, "'");
      if(sheet && sheet.toLowerCase() !== String(tabName || "").toLowerCase()) return "";
      const part = refBox(bang === -1 ? ref : ref.slice(bang + 1));
      if(!part) continue;
      found = true;
      box = box ? { r1: Math.min(box.r1, part.r1), c1: Math.min(box.c1, part.c1),
        r2: Math.max(box.r2, part.r2), c2: Math.max(box.c2, part.c2) } : part;
    }
    if(!found) return "";
    if(box.c2 >= MAX_COLS || box.r2 >= MAX_ROWS) return "";
    return boxRange(box);
  }

  function anchorBox(xml){
    const from = /<xdr:from\b[^>]*>([\s\S]*?)<\/xdr:from>/.exec(xml);
    const to = /<xdr:to\b[^>]*>([\s\S]*?)<\/xdr:to>/.exec(xml);
    if(!from || !to) return null;
    const col = part => {
      const m = /<xdr:col>(\d+)<\/xdr:col>/.exec(part);
      return m ? parseInt(m[1], 10) : 0;
    };
    const row = part => {
      const m = /<xdr:row>(\d+)<\/xdr:row>/.exec(part);
      return m ? parseInt(m[1], 10) : 0;
    };
    return { c1: col(from[1]), r1: row(from[1]), c2: col(to[1]), r2: row(to[1]) };
  }

  /* A chart part may name its data without carrying the caches (openpyxl and
     some exporters do). Resolve those refs against the imported tabs so the
     chart still shows values instead of a row of zeroes. */
  function valuesFromRef(refText, tabs, fallbackTab, numeric){
    const ref = String(refText || "").trim();
    if(!ref) return [];
    const bang = ref.lastIndexOf("!");
    const sheetName = bang === -1 ? "" : ref.slice(0, bang).replace(/^'|'$/g, "").replace(/''/g, "'");
    const body = bang === -1 ? ref : ref.slice(bang + 1);
    const target = sheetName
      ? tabs.filter(t => String(t.name || "").toLowerCase() === sheetName.toLowerCase())[0] || null
      : fallbackTab;
    const box = target ? refBox(body) : null;
    if(!box) return [];
    if((box.r2 - box.r1 + 1) * (box.c2 - box.c1 + 1) > 5000) return [];
    const out = [];
    for(let r = box.r1; r <= box.r2; r++){
      for(let c = box.c1; c <= box.c2; c++){
        const v = cellValueAt(target, r, c);
        out.push(numeric ? (typeof v === "number" && isFinite(v) ? v : 0) : String(v == null ? "" : v));
      }
    }
    return out;
  }

  function resolveImportedSpec(spec, tabs, fallbackTab){
    if(!spec || !Array.isArray(spec.series)) return spec;
    spec.series.forEach(series => {
      const refs = series.refs || {};
      if(!series.values.length && refs.val) series.values = valuesFromRef(refs.val, tabs, fallbackTab, true);
      if(!series.categories.length && refs.cat) series.categories = valuesFromRef(refs.cat, tabs, fallbackTab, false);
      if(refs.name){
        const name = valuesFromRef(refs.name, tabs, fallbackTab, false)[0];
        if(name) series.label = String(name);
      }
      delete series.refs;
    });
    if(!spec.categories.length){
      const first = spec.series.filter(s => s.categories.length)[0];
      if(first) spec.categories = first.categories.slice();
    }
    return spec;
  }

  function importWorkbook(entries, fileName, project){
    const macros = Vba && Vba.clean ? Vba.clean(project) : null;
    const workbook = entries["xl/workbook.xml"] || "";
    const relXml = entries["xl/_rels/workbook.xml.rels"] || "";
    const relMap = {};
    const relRe = /<Relationship\b([^>]*?)\/?>/g;
    let rm;
    while((rm = relRe.exec(relXml))){
      const id = /Id="([^"]+)"/.exec(rm[1]);
      const target = /Target="([^"]+)"/.exec(rm[1]);
      if(id && target) relMap[id[1]] = target[1];
    }

    const shared = parseSharedStrings(entries["xl/sharedStrings.xml"] || "");
    const styles = parseStyles(entries["xl/styles.xml"] || "");
    const tabs = [];
    const freezes = [];
    const sheetPaths = [];
    const sheetRe = /<sheet\b([^>]*?)\/?>/g;
    let sm;
    while((sm = sheetRe.exec(workbook))){
      const nameMatch = /name="([^"]*)"/.exec(sm[1]);
      const idMatch = /r:id="([^"]+)"/.exec(sm[1]) || /relationshipId="([^"]+)"/.exec(sm[1]);
      if(!nameMatch) continue;
      const target = idMatch ? relMap[idMatch[1]] : "";
      /* openpyxl uses an absolute part name (/xl/worksheets/sheet1.xml);
         other producers use a path relative to xl/workbook.xml. Both must
         resolve to the same package part. */
      const raw = String(target || "").replace(/^\/+/, "");
      const path = !target ? "" : (/^xl\//i.test(raw) ? raw : "xl/" + raw.replace(/^\.\//, ""));
      const xml = entries[path] || "";
      const parsed = parseSheetXml(xml, shared, styles);
      freezes.push(parseFreeze(xml));
      sheetPaths.push(path);
      tabs.push({
        name: decodeXml(nameMatch[1]) || "Sheet" + (tabs.length + 1),
        cells: parsed.cells,
        style: parsed.style, charts: [], rules: parseRules(xml, styles.dxfs || []),
        validations: [],
        merges: parseMerges(xml),
        widths: parseCols(xml),
        heights: {}
      });
    }

    if(!tabs.length) throw new Error("no sheets");

    let importedCharts = 0, skippedCharts = 0;
    tabs.forEach((t, index) => {
      const path = sheetPaths[index];
      if(!path) return;
      const dir = path.replace(/[^/]*$/, "");
      const base = path.replace(/^.*\//, "");
      const sheetRels = relsOf(entries[dir + "_rels/" + base + ".rels"] || "", dir);
      Object.keys(sheetRels).forEach(id => {
        const rel = sheetRels[id];
        if(rel.type.indexOf("/drawing") === -1) return;
        /* openpyxl writes the drawing namespace as the default namespace; the
           anchor matcher below expects the xdr: prefix. Normalise only bare
           element names, leaving a:graphic and c:chart alone. */
        const drawing = String(entries[rel.target] || "").replace(/<(\/?)([A-Za-z_][\w.-]*)(?=[\s/>])/g,
          (all, close, name) => "<" + close + "xdr:" + name);
        const dDir = rel.target.replace(/[^/]*$/, "");
        const dBase = rel.target.replace(/^.*\//, "");
        const drawingRels = relsOf(entries[dDir + "_rels/" + dBase + ".rels"] || "", dDir);
        const anchorRe = /<xdr:(twoCellAnchor|oneCellAnchor)\b[^>]*>([\s\S]*?)<\/xdr:\1>/g;
        let am;
        while((am = anchorRe.exec(drawing))){
          const link = /<c:chart\b[^>]*\br:id="([^"]+)"/.exec(am[2]);
          if(!link) continue;
          const chartRel = drawingRels[link[1]];
          const xml = chartRel ? entries[chartRel.target] || "" : "";
          let spec = xml ? App.Charts.fromChartXml(xml) : null;
          if(!spec){ skippedCharts++; continue; }
          resolveImportedSpec(spec, tabs, t);
          if(!spec.series.some(series => series.values.length)){ skippedCharts++; continue; }
          const range = spec.range || chartRangeFor(xml, t.name);
          const anchor = range ? null : anchorBox(am[2]);
          const box = anchor ? (() => {
            const b = { r1: Math.min(anchor.r1, anchor.r2), c1: Math.min(anchor.c1, anchor.c2),
              r2: Math.max(anchor.r1, anchor.r2), c2: Math.max(anchor.c1, anchor.c2) };
            if(b.r2 >= MAX_ROWS || b.c2 >= MAX_COLS) return null;
            return boxRange(b);
          })() : null;
          const chart = {
            id: "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
            type: spec.type,
            range: range || box || "A1",
            title: spec.title || "Imported chart"
          };
          if(!range) chart.spec = spec;
          t.charts.push(chart);
          importedCharts++;
        }
      });
    });

    let maxR = 0, maxC = 0;
    tabs.forEach(t => {
      Object.keys(t.cells).forEach(ref => {
        const p = parseRef(ref);
        if(!p) return;
        if(p.r > maxR) maxR = p.r;
        if(p.c > maxC) maxC = p.c;
      });
    });

    const rows = clampDim(Math.max(40, maxR + 1), MIN_ROWS, MAX_ROWS);
    const cols = clampDim(Math.max(12, maxC + 1), MIN_COLS, MAX_COLS);
    const meta = files.create("sheet", String(fileName || "Imported workbook").replace(/\.[a-z]+$/i, ""), {
      active: 0, rows: rows, cols: cols,
      freeze: !!(freezes[0] && freezes[0].freeze),
      freezeCol: !!(freezes[0] && freezes[0].freezeCol),
      vba: macros || null,
      tabs: tabs
    });
    meta.importReport = {
      freeze: !!(freezes[0] && freezes[0].freeze),
      freezeCol: !!(freezes[0] && freezes[0].freezeCol),
      rules: tabs.reduce((n, t) => n + t.rules.length, 0),
      charts: importedCharts,
      chartsSkipped: skippedCharts,
      vba: macros ? macros.size : 0
    };
    return meta;
  }

  /* The import summary names what was carried and what was left behind; both
     the picker and the smoke probe go through it. */
  function importAndOpen(entries, name, project){
    const meta = importWorkbook(entries, name, project);
    open(meta.id);
    const report = meta.importReport || {};
    const parts = [];
    if(report.freeze) parts.push("frozen header");
    if(report.freezeCol) parts.push("frozen first column");
    if(report.rules) parts.push(report.rules + (report.rules === 1 ? " rule" : " rules"));
    if(report.charts) parts.push(report.charts + (report.charts === 1 ? " chart" : " charts"));
    if(report.chartsSkipped) parts.push(report.chartsSkipped +
      (report.chartsSkipped === 1 ? " chart not imported" : " charts not imported"));
    if(report.vba) parts.push("VBA project preserved, never run");
    else {
      const why = Vba && Vba.problem ? Vba.problem(project) : "";
      if(why) parts.push(why);
    }
    toast("Imported " + name + (parts.length ? " — " + parts.join(", ") : ""));
    return meta;
  }

  $("#sheets-import-xlsx").addEventListener("click", () => {
    const api = window.desktop && window.desktop.xlsx ? window.desktop.xlsx : null;
    if(!api){ toast("Excel import needs the Quartet desktop app."); return; }
    api.pick().then(res => {
      if(!res || !res.ok){
        if(res && !res.canceled) toast(res.error || "Could not read that workbook.");
        return;
      }
      try {
        importAndOpen(res.entries, res.name, res.vba);
      } catch(e){
        toast("That workbook could not be read.");
      }
    }).catch(() => toast("That workbook could not be read."));
  });

  /* ------------------------------------------------------------ PDF */

  function pdfSheet(t){
    const box = usedBox(t);
    const cellStyle = "border:1px solid #cfd5df;padding:3px 6px;font-size:9pt;vertical-align:top";
    let html = '<h2 style="font:600 14pt Calibri,Arial,sans-serif;margin:0 0 6pt">' + App.escapeHtml(t.name || "Sheet") + "</h2>";
    html += '<table style="border-collapse:collapse;width:100%"><thead><tr><th style="' + cellStyle +
      ';background:#f1f4f8"></th>';
    for(let c = 0; c <= box.maxC; c++){
      html += '<th style="' + cellStyle + ';background:#f1f4f8">' + colName(c) + "</th>";
    }
    html += "</tr></thead><tbody>";
    for(let r = 0; r <= box.maxR; r++){
      html += '<tr><th style="' + cellStyle + ';background:#f1f4f8;color:#6b7280">' + (r + 1) + "</th>";
      for(let c = 0; c <= box.maxC; c++){
        const ref = refOf(r, c);
        const text = rawIn(t, ref);
        let out = text;
        if(text.charAt(0) === "="){
          const v = valueIn(t, ref);
          out = String(v);
        }
        html += '<td style="' + cellStyle + '">' + App.escapeHtml(out) + "</td>";
      }
      html += "</tr>";
    }
    return html + "</tbody></table>";
  }

  $("#sheet-export-pdf").addEventListener("click", () => {
    if(!fileId) return;
    saveNow();
    const body = book.tabs.map((t, i) =>
      (i ? '<div style="page-break-before:always"></div>' : "") + pdfSheet(t)).join("");
    const html = "<!doctype html><html><head><meta charset='utf-8'><title>" +
      App.escapeHtml(nameEl.value.trim() || "Workbook") + "</title><style>" +
      "@page{size:A4 landscape;margin:10mm}body{font:9pt Calibri,Arial,sans-serif;color:#111;margin:0}" +
      "table{table-layout:fixed}td,th{overflow:hidden;white-space:nowrap}" +
      "</style></head><body>" + body + "</body></html>";
    App.pdf.export({ html: html, name: nameEl.value.trim() || "Workbook", landscape: true,
      margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 } });
  });

  /* -------------------------------------------------------- sort & freeze */

  function sortSelection(direction){
    if(!fileId) return;
    const t = tab();
    if(!t) return;
    const R = rect();
    if(R.r1 >= R.r2) return toast("Select the rows you want to sort first.");
    if(mergesOf(t).some(m => !(m.r2 < R.r1 || m.r1 > R.r2 || m.c2 < R.c1 || m.c1 > R.c2))){
      return toast("Sorting merged cells would break them — unmerge this range first.");
    }

    const rows = [];
    for(let r = R.r1; r <= R.r2; r++){
      const values = [];
      const formats = [];
      for(let c = R.c1; c <= R.c2; c++){
        values.push(rawIn(t, refOf(r, c)));
        formats.push(Object.assign({}, t.style[refOf(r, c)] || {}));
      }
      rows.push({ values, formats });
    }

    const keyOf = row => {
      const text = String(row.values[0] || "");
      const n = parseFloat(text.replace(/[$,%\s]/g, ""));
      return { n: text.trim() === "" || isNaN(n) ? null : n, s: text.toLowerCase() };
    };

    rows.sort((a, b) => {
      const A = keyOf(a);
      const B = keyOf(b);
      if(A.s === "") return 1;
      if(B.s === "") return -1;
      if(A.n !== null && B.n !== null) return direction * (A.n - B.n);
      if(A.n !== null) return -1 * direction;
      if(B.n !== null) return 1 * direction;
      return direction * A.s.localeCompare(B.s);
    });

    rows.forEach((row, i) => {
      const r = R.r1 + i;
      for(let c = R.c1; c <= R.c2; c++){
        const ref = refOf(r, c);
        const value = row.values[c - R.c1];
        if(value === "") delete t.cells[ref]; else t.cells[ref] = value;
        const st = row.formats[c - R.c1];
        if(st && Object.keys(st).length) t.style[ref] = st; else delete t.style[ref];
      }
    });

    recomputeAll();
    paintSelection();
    pendingLabel = "Sort";
    saveNow();
    toast(direction > 0 ? "Sorted A → Z" : "Sorted Z → A");
  }

  function applyFreeze(){
    const frozen = !!(book && book.freeze);
    table.classList.toggle("frozen", frozen);
    const btn = $("#sheet-freeze");
    if(btn) btn.classList.toggle("on", frozen);
    const frozenCol = !!(book && book.freezeCol);
    table.classList.toggle("frozen-col", frozenCol);
    const colBtn = $("#sheet-freeze-col");
    if(colBtn) colBtn.classList.toggle("on", frozenCol);
  }

  function toggleFreeze(){
    if(!book) return;
    book.freeze = !book.freeze;
    applyFreeze();
    pendingLabel = book.freeze ? "Freeze top row" : "Unfreeze top row";
    saveNow();
    toast(book.freeze ? "Top row frozen" : "Top row unfrozen");
  }

  function toggleFreezeCol(){
    if(!book) return;
    book.freezeCol = !book.freezeCol;
    applyFreeze();
    pendingLabel = book.freezeCol ? "Freeze first column" : "Unfreeze first column";
    saveNow();
    toast(book.freezeCol ? "First column frozen" : "First column unfrozen");
  }

  $("#sheet-sort-asc").addEventListener("click", () => sortSelection(1));
  $("#sheet-sort-desc").addEventListener("click", () => sortSelection(-1));
  $("#sheet-freeze").addEventListener("click", toggleFreeze);
  $("#sheet-freeze-col").addEventListener("click", toggleFreezeCol);

  /* Drag a column header's right edge to set its width; the value is stored
     with the sheet. Capture phase so the cell selection below never starts. */
  let colResize = null;
  table.addEventListener("mousedown", e => {
    const th = e.target.closest && e.target.closest("thead th[data-col]");
    if(!th) return;
    const box = th.getBoundingClientRect();
    if(e.clientX < box.right - 6) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    colResize = { c: +th.dataset.col, x: e.clientX, w: box.width };
    document.body.style.cursor = "col-resize";
  }, true);

  document.addEventListener("mousemove", e => {
    if(!colResize) return;
    const width = Math.max(46, Math.min(420, Math.round(colResize.w + e.clientX - colResize.x)));
    const col = table.querySelectorAll("colgroup col")[colResize.c + 1];
    if(col) col.style.width = width + "px";
    const t = tab();
    if(t){ t.widths = t.widths || {}; t.widths[colResize.c] = width; }
  });

  document.addEventListener("mouseup", () => {
    if(colResize){
      colResize = null;
      document.body.style.cursor = "";
      pendingLabel = "Resize column";
      saveNow();
    }
    if(rowResize){
      rowResize = null;
      document.body.style.cursor = "";
      pendingLabel = "Resize row";
      saveNow();
    }
  });

  /* Row heights use the same idea on the row headers. */
  let rowResize = null;
  table.addEventListener("mousedown", e => {
    const th = e.target.closest && e.target.closest("tbody th.rowhead[data-row]");
    if(!th) return;
    const box = th.getBoundingClientRect();
    if(e.clientY < box.bottom - 6) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    rowResize = { r: +th.dataset.row, y: e.clientY, h: box.height };
    document.body.style.cursor = "row-resize";
  }, true);

  document.addEventListener("mousemove", e => {
    if(!rowResize) return;
    const height = Math.max(30, Math.min(240, Math.round(rowResize.h + e.clientY - rowResize.y)));
    const cell = cells[rowResize.r] && cells[rowResize.r][0];
    const tr = cell ? cell.parentElement : null;
    if(tr) tr.style.height = height + "px";
    const t = tab();
    if(t){ t.heights = t.heights || {}; t.heights[rowResize.r] = height; }
  });

  /* ------------------------------------------------ conditional formatting */

  function rulesOf(t){ return t && Array.isArray(t.rules) ? t.rules : []; }

  function textOn(hex){
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
    if(!m) return "#ffffff";
    const n = parseInt(m[1], 16);
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    return lum > 0.62 ? "#241f35" : "#ffffff";
  }

  function ruleAt(t, r, c, num, text){
    const list = rulesOf(t);
    for(let i = 0; i < list.length; i++){
      const rule = list[i];
      if(r < rule.r1 || r > rule.r2 || c < rule.c1 || c > rule.c2) continue;
      if(rule.type === "contains"){
        if(String(text).toLowerCase().indexOf(String(rule.a).toLowerCase()) !== -1) return rule;
        continue;
      }
      if(!isFinite(num)) continue;
      if(rule.type === "gt" && num > rule.a) return rule;
      if(rule.type === "lt" && num < rule.a) return rule;
      if(rule.type === "between" && num >= rule.a && num <= rule.b) return rule;
    }
    return null;
  }

  function addRule(spec){
    const t = tab();
    if(!t) return null;
    const color = spec.color || "#ffe08a";
    const rule = {
      id: "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      type: spec.type,
      a: spec.type === "contains" ? String(spec.a == null ? "" : spec.a) : Number(spec.a),
      b: spec.b == null ? null : Number(spec.b),
      color,
      text: textOn(color),
      r1: spec.r1, c1: spec.c1, r2: spec.r2, c2: spec.c2
    };
    t.rules = rulesOf(t).concat([rule]);
    recomputeAll();
    pendingLabel = "Add conditional rule";
    saveNow();
    return rule;
  }

  function clearRules(){
    const t = tab();
    if(!t) return;
    t.rules = [];
    recomputeAll();
    pendingLabel = "Clear conditional rules";
    saveNow();
  }

  $("#sheet-cond").addEventListener("click", () => {
    if(!fileId) return;
    const R = rect();
    const label = selLabel();

    const wrap = document.createElement("div");
    wrap.className = "modal-fields";

    const typeField = document.createElement("div");
    typeField.className = "field";
    const typeLabel = document.createElement("label");
    typeLabel.textContent = "Rule";
    const typeSel = document.createElement("select");
    [["gt", "Greater than"], ["lt", "Less than"], ["between", "Between"], ["contains", "Text contains"]].forEach(pair => {
      const o = document.createElement("option");
      o.value = pair[0];
      o.textContent = pair[1];
      typeSel.appendChild(o);
    });
    typeField.append(typeLabel, typeSel);

    const valueField = document.createElement("div");
    valueField.className = "field";
    const valueLabel = document.createElement("label");
    valueLabel.textContent = "Value";
    const valueInput = document.createElement("input");
    valueInput.placeholder = "10";
    valueField.append(valueLabel, valueInput);

    const secondField = document.createElement("div");
    secondField.className = "field";
    secondField.hidden = true;
    const secondLabel = document.createElement("label");
    secondLabel.textContent = "And";
    const secondInput = document.createElement("input");
    secondInput.placeholder = "20";
    secondField.append(secondLabel, secondInput);

    const colorField = document.createElement("div");
    colorField.className = "field";
    const colorLabel = document.createElement("label");
    colorLabel.textContent = "Highlight";
    const colorInput = document.createElement("input");
    colorInput.type = "color";
    colorInput.value = "#ffe08a";
    colorField.append(colorLabel, colorInput);

    const hint = document.createElement("p");
    hint.className = "bs-empty";
    hint.textContent = "Applies to " + label + ". Rules stay with this sheet.";

    wrap.append(typeField, valueField, secondField, colorField, hint);

    typeSel.addEventListener("change", () => {
      secondField.hidden = typeSel.value !== "between";
      valueLabel.textContent = typeSel.value === "contains" ? "Text" : "Value";
    });

    ui.modal({
      title: "Conditional formatting",
      body: wrap,
      actions: [
        { label: "Cancel" },
        { label: "Clear rules", value: "clear" },
        { label: "Apply", primary: true, getValue: () => ({
            type: typeSel.value,
            a: typeSel.value === "contains" ? valueInput.value : parseFloat(valueInput.value),
            b: parseFloat(secondInput.value),
            color: colorInput.value,
            r1: R.r1, c1: R.c1, r2: R.r2, c2: R.c2
          }) }
      ]
    }).then(result => {
      if(result === "clear"){
        clearRules();
        toast("Conditional rules cleared");
        return;
      }
      if(!result) return;
      if(result.type !== "contains" && !isFinite(result.a)) return toast("Type a number for the rule.");
      if(result.type === "between" && !isFinite(result.b)) return toast("Type the second number.");
      if(result.type === "contains" && !String(result.a).trim()) return toast("Type the text to look for.");
      addRule(result);
      toast("Rule applied to " + label);
    });
  });

  /* -------------------------------------------------------- validation */

  function validationsOf(t){ return t && Array.isArray(t.validations) ? t.validations : []; }

  function validationAt(t, r, c){
    const list = validationsOf(t);
    for(let i = 0; i < list.length; i++){
      const v = list[i];
      if(r >= v.r1 && r <= v.r2 && c >= v.c1 && c <= v.c2) return v;
    }
    return null;
  }

  function numberText(value){
    const n = parseFloat(String(value == null ? "" : value).replace(/,/g, ""));
    return isNaN(n) ? null : n;
  }

  /* Validation compares dates as time, while the XLSX writer needs serial
     days; the rule keeps both the typed text and the number it means. */
  function dateValue(value){
    if(value == null || String(value).trim() === "") return null;
    const at = Date.parse(String(value).trim());
    return isNaN(at) ? null : at;
  }

  function withinRange(n, v){
    if(v.min != null && isFinite(v.min) && n < v.min) return false;
    if(v.max != null && isFinite(v.max) && n > v.max) return false;
    return true;
  }

  function validationProblem(t, r, c, value){
    const v = validationAt(t, r, c);
    if(!v) return "";
    const text = String(value == null ? "" : value);
    if(text.trim() === "") return "";
    if(v.type === "list"){
      const allowed = Array.isArray(v.list) ? v.list : [];
      return allowed.some(item => String(item).toLowerCase() === text.trim().toLowerCase())
        ? "" : (v.message || "Choose a value from the dropdown list.");
    }
    if(v.type === "number"){
      const n = numberText(text);
      if(n == null) return v.message || "Enter a number.";
      return withinRange(n, v) ? "" : (v.message || "That number is outside the allowed range.");
    }
    if(v.type === "date"){
      const at = dateValue(text);
      if(at == null) return v.message || "Enter a date such as 2026-12-31.";
      return withinRange(at, v) ? "" : (v.message || "That date is outside the allowed range.");
    }
    if(v.type === "text"){
      return isFinite(v.max) && text.length > v.max
        ? (v.message || "Use " + v.max + " characters or fewer.") : "";
    }
    return "";
  }

  function validationSelect(){
    const old = document.querySelector("#sheet .validation-select");
    if(old) old.remove();
    if(!fileId || editing || !single()) return;
    const rule = validationAt(tab(), sel.fr, sel.fc);
    if(!rule || rule.type !== "list") return;
    const td = cells[sel.fr] && cells[sel.fr][sel.fc];
    if(!td) return;
    const select = document.createElement("select");
    select.className = "validation-select";
    select.setAttribute("aria-label", "Allowed values");
    const blank = document.createElement("option");
    blank.value = "";
    blank.textContent = "";
    select.appendChild(blank);
    (rule.list || []).forEach(item => {
      const option = document.createElement("option");
      option.value = String(item);
      option.textContent = String(item);
      select.appendChild(option);
    });
    select.value = raw(refOf(sel.fr, sel.fc));
    select.addEventListener("mousedown", e => e.stopPropagation());
    select.addEventListener("change", () => {
      setCell(refOf(sel.fr, sel.fc), select.value);
      pendingLabel = "Choose from list";
      recomputeAll();
      paintSelection();
      syncBar();
      saveNow();
    });
    td.appendChild(select);
  }

  function openValidation(){
    if(!fileId) return;
    const t = tab();
    if(!t) return;
    const R = rect();
    const label = selLabel();

    const wrap = document.createElement("div");
    wrap.className = "modal-fields";

    const typeField = document.createElement("div");
    typeField.className = "field";
    const typeLabel = document.createElement("label");
    typeLabel.textContent = "Allow";
    const typeSel = document.createElement("select");
    [["list", "A value from a list"], ["number", "A number in a range"],
      ["date", "A date in a range"], ["text", "Text up to a length"]].forEach(pair => {
      const o = document.createElement("option");
      o.value = pair[0];
      o.textContent = pair[1];
      typeSel.appendChild(o);
    });
    typeField.append(typeLabel, typeSel);

    const listField = document.createElement("div");
    listField.className = "field";
    const listLabel = document.createElement("label");
    listLabel.textContent = "Values, separated by commas";
    const listInput = document.createElement("input");
    listInput.placeholder = "Draft, Review, Final";
    listField.append(listLabel, listInput);

    const minField = document.createElement("div");
    minField.className = "field";
    minField.hidden = true;
    const minLabel = document.createElement("label");
    minLabel.textContent = "Minimum";
    const minInput = document.createElement("input");
    minInput.placeholder = "0";
    minField.append(minLabel, minInput);

    const maxField = document.createElement("div");
    maxField.className = "field";
    maxField.hidden = true;
    const maxLabel = document.createElement("label");
    maxLabel.textContent = "Maximum";
    const maxInput = document.createElement("input");
    maxInput.placeholder = "100";
    maxField.append(maxLabel, maxInput);

    const messageField = document.createElement("div");
    messageField.className = "field";
    const messageLabel = document.createElement("label");
    messageLabel.textContent = "Message when the value is rejected";
    const messageInput = document.createElement("input");
    messageInput.placeholder = "Use one of the listed values.";
    messageField.append(messageLabel, messageInput);

    const hint = document.createElement("p");
    hint.className = "bs-empty";
    hint.textContent = "Applies to " + label + ". A list shows a dropdown when one cell is selected.";

    wrap.append(typeField, listField, minField, maxField, messageField, hint);

    function syncFields(){
      const kind = typeSel.value;
      listField.hidden = kind !== "list";
      minField.hidden = kind === "list" || kind === "text";
      maxField.hidden = kind === "list";
      minLabel.textContent = kind === "date" ? "Earliest date" : "Minimum";
      maxLabel.textContent = kind === "date" ? "Latest date" : (kind === "text" ? "Maximum length" : "Maximum");
      minInput.placeholder = kind === "date" ? "2026-01-01" : "0";
      maxInput.placeholder = kind === "date" ? "2026-12-31" : (kind === "text" ? "40" : "100");
    }
    typeSel.addEventListener("change", syncFields);
    syncFields();

    ui.modal({
      title: "Data validation",
      body: wrap,
      actions: [
        { label: "Cancel" },
        { label: "Clear rules", value: "clear" },
        { label: "Apply", primary: true, getValue: () => ({
            type: typeSel.value,
            list: listInput.value,
            min: minInput.value,
            max: maxInput.value,
            message: messageInput.value.trim()
          }) }
      ]
    }).then(result => {
      if(result === "clear"){
        t.validations = validationsOf(t).filter(v =>
          v.r2 < R.r1 || v.r1 > R.r2 || v.c2 < R.c1 || v.c1 > R.c2);
        pendingLabel = "Clear validation";
        recomputeAll();
        paintSelection();
        saveNow();
        toast("Validation cleared for " + label);
        return;
      }
      if(!result) return;

      const rule = { r1: R.r1, c1: R.c1, r2: R.r2, c2: R.c2, message: result.message || "" };
      if(result.type === "list"){
        const list = String(result.list || "").split(",").map(s => s.trim()).filter(Boolean);
        if(!list.length) return toast("Type at least one allowed value.");
        rule.type = "list";
        rule.list = list;
      } else if(result.type === "number"){
        const lo = result.min === "" ? null : numberText(result.min);
        const hi = result.max === "" ? null : numberText(result.max);
        if((result.min !== "" && lo == null) || (result.max !== "" && hi == null)){
          return toast("The limits must be numbers.");
        }
        if(lo != null && hi != null && lo > hi) return toast("The minimum is above the maximum.");
        rule.type = "number";
        rule.min = lo;
        rule.max = hi;
      } else if(result.type === "date"){
        const lo = result.min === "" ? null : dateValue(result.min);
        const hi = result.max === "" ? null : dateValue(result.max);
        if((result.min !== "" && lo == null) || (result.max !== "" && hi == null)){
          return toast("Use dates such as 2026-12-31.");
        }
        if(lo != null && hi != null && lo > hi) return toast("The earliest date is after the latest.");
        rule.type = "date";
        rule.min = lo;
        rule.max = hi;
        rule.minText = result.min;
        rule.maxText = result.max;
      } else {
        const limit = result.max === "" ? null : numberText(result.max);
        if(limit == null || limit < 0) return toast("Type the maximum length.");
        rule.type = "text";
        rule.max = limit;
      }

      t.validations = validationsOf(t).filter(v =>
        v.r2 < R.r1 || v.r1 > R.r2 || v.c2 < R.c1 || v.c1 > R.c2).concat([rule]);
      pendingLabel = "Add validation";
      recomputeAll();
      paintSelection();
      syncBar();
      saveNow();
      toast("Validation applied to " + label);
    });
  }

  $("#sheet-validation").addEventListener("click", openValidation);

  /* --------------------------------------------------- rows and columns */

  function shiftText(text, axis, at, delta){
    if(typeof text !== "string" || text.charAt(0) !== "=") return text;
    /* Mask sheet qualifiers first: "Sheet1!" contains "T1", which the cell
       pattern below would otherwise shift as if it were a reference. */
    const quals = [];
    const masked = text.replace(/(?:'[^']+'|[A-Za-z0-9_]+)!/g, m => {
      quals.push(m);
      return "\u0001" + (quals.length - 1) + "\u0001";
    });
    const shifted = masked.replace(/([A-Za-z]{1,3})(\d{1,4})/g, (m, cs, rs) => {
      const c = colIndex(cs.toUpperCase());
      const r = parseInt(rs, 10) - 1;
      if(c < 0 || r < 0) return m;
      let v = axis === "r" ? r : c;
      if(v >= at) v += delta;
      if(v < 0) return m;
      return axis === "r" ? cs + (v + 1) : colName(v) + (r + 1);
    });
    return shifted.replace(/\u0001(\d+)\u0001/g, (m, i) => quals[+i] || "");
  }

  function shiftBox(box, axis, at, delta){
    const out = Object.assign({}, box);
    const lo = axis === "r" ? box.r1 : box.c1;
    const hi = axis === "r" ? box.r2 : box.c2;
    let a = lo, b = hi;
    if(delta > 0){
      if(a >= at) a += 1;
      if(b >= at) b += 1;
    } else {
      if(a > at) a -= 1;
      if(b >= at) b -= 1;
    }
    if(b < a) return null;
    if(axis === "r"){ out.r1 = a; out.r2 = b; } else { out.c1 = a; out.c2 = b; }
    return out;
  }

  function remapRefs(obj, axis, at, delta, limitR, limitC){
    const out = {};
    Object.keys(obj || {}).forEach(ref => {
      const p = parseRef(ref);
      if(!p){ out[ref] = obj[ref]; return; }
      let v = axis === "r" ? p.r : p.c;
      if(delta < 0 && v === at) return;
      if(v >= at) v += delta;
      if(v < 0) return;
      const r = axis === "r" ? v : p.r;
      const c = axis === "r" ? p.c : v;
      if(r >= limitR || c >= limitC) return;
      out[refOf(r, c)] = obj[ref];
    });
    return out;
  }

  function shiftChart(ch, axis, at, delta){
    const box = boxOf(ch.range);
    if(!box) return ch;
    const nb = shiftBox(box, axis, at, delta);
    if(!nb) return ch;
    const range = nb.r1 === nb.r2 && nb.c1 === nb.c2
      ? refOf(nb.r1, nb.c1)
      : refOf(nb.r1, nb.c1) + ":" + refOf(nb.r2, nb.c2);
    return Object.assign({}, ch, { range });
  }

  function restructure(axis, delta){
    if(!fileId || !book) return;
    const t = tab();
    if(!t) return;
    const at = axis === "r" ? sel.fr : sel.fc;
    const rows = ROWS + (axis === "r" ? delta : 0);
    const cols = COLS + (axis === "c" ? delta : 0);
    if(rows < MIN_ROWS || cols < MIN_COLS) return toast("Keep at least " + MIN_ROWS + " rows and " + MIN_COLS + " columns.");
    if(rows > MAX_ROWS || cols > MAX_COLS) return toast("That's the largest grid Quartet keeps.");

    t.cells = remapRefs(t.cells, axis, at, delta, rows, cols);
    t.style = remapRefs(t.style, axis, at, delta, rows, cols);
    if(delta !== 0){
      Object.keys(t.cells).forEach(ref => { t.cells[ref] = shiftText(t.cells[ref], axis, at, delta); });
      /* A name points at one sheet; only shift it when this is that sheet. */
      Object.keys(book.names || {}).forEach(name => {
        const value = String(book.names[name] || "");
        const m = /^(?:'([^']+)'|([A-Za-z0-9_]+))!/.exec(value);
        const owner = (m && (m[1] || m[2])) || "";
        if(owner && owner.toLowerCase() !== String(t.name || "").toLowerCase()) return;
        const shifted = shiftText("=" + value, axis, at, delta);
        if(shifted.charAt(0) === "=") book.names[name] = shifted.slice(1);
      });
    }
    t.rules = rulesOf(t).map(r => shiftBox(r, axis, at, delta)).filter(Boolean);
    t.charts = chartsOf(t).map(ch => shiftChart(ch, axis, at, delta));
    t.merges = mergesOf(t).map(m => shiftBox(m, axis, at, delta)).filter(Boolean);
    if(axis === "c" && t.widths){
      const widths = {};
      Object.keys(t.widths).forEach(key => {
        const from = parseInt(key, 10);
        if(isNaN(from)) return;
        let next = from;
        if(delta < 0 && from === at) return;
        if(from >= at) next += delta;
        if(next >= 0 && next < cols) widths[next] = t.widths[key];
      });
      t.widths = widths;
    }
    if(axis === "r" && t.heights){
      const heights = {};
      Object.keys(t.heights).forEach(key => {
        const from = parseInt(key, 10);
        if(isNaN(from)) return;
        let next = from;
        if(delta < 0 && from === at) return;
        if(from >= at) next += delta;
        if(next >= 0 && next < rows) heights[next] = t.heights[key];
      });
      t.heights = heights;
    }

    const label = (delta > 0 ? "Insert " : "Delete ") + (axis === "r" ? "row" : "column");
    setDims(rows, cols);
    pendingLabel = label;
    recomputeAll();
    paintSelection();
    syncBar();
    renderTabs();
    renderCharts();
    saveNow();
    toast(label + " at " + (axis === "r" ? "row " + (at + 1) : "column " + colName(at)));
  }

  $("#sheet-grow-rows").addEventListener("click", () => {
    const d = grow(10, 0);
    toast("Grid is now " + d.rows + " × " + d.cols);
  });
  $("#sheet-grow-cols").addEventListener("click", () => {
    const d = grow(0, 1);
    toast("Grid is now " + d.rows + " × " + d.cols);
  });
  /* ------------------------------------------------------- named ranges */

  function quoteSheet(name){
    return /^[A-Za-z0-9_]+$/.test(name) ? name : "'" + String(name).replace(/'/g, "''") + "'";
  }

  function openNames(){
    const t = tab();
    if(!fileId || !t) return;
    const wrap = document.createElement("div");
    wrap.className = "modal-fields";

    const field = document.createElement("div");
    field.className = "field";
    const label = document.createElement("label");
    label.textContent = "Name for " + selLabel();
    const input = document.createElement("input");
    input.placeholder = "Q4_Revenue";
    input.spellcheck = false;
    field.append(label, input);

    const add = document.createElement("button");
    add.className = "tb primary";
    add.type = "button";
    add.textContent = "Add the selected range";
    add.style.marginTop = "8px";

    const hint = document.createElement("p");
    hint.style.fontSize = "12px";
    hint.style.margin = "8px 0 0";
    hint.style.color = "#8b93a3";
    hint.textContent = "Letters, numbers and underscores. Use the name in a formula: =SUM(Q4_Revenue).";

    const list = document.createElement("div");
    list.style.marginTop = "14px";
    list.style.display = "grid";
    list.style.gap = "6px";

    function renderList(){
      list.innerHTML = "";
      const keys = Object.keys(book.names || {}).sort();
      if(!keys.length){
        const empty = document.createElement("p");
        empty.style.margin = "0";
        empty.style.color = "#8b93a3";
        empty.textContent = "No names yet.";
        list.appendChild(empty);
        return;
      }
      keys.forEach(name => {
        const row = document.createElement("div");
        row.style.display = "flex";
        row.style.alignItems = "center";
        row.style.gap = "8px";
        const text = document.createElement("span");
        text.style.flex = "1";
        text.style.fontFamily = "Consolas,monospace";
        text.style.fontSize = "12px";
        text.textContent = name + "  =  " + book.names[name];
        const del = document.createElement("button");
        del.className = "tb";
        del.type = "button";
        del.textContent = "Remove";
        del.addEventListener("click", () => {
          delete book.names[name];
          pendingLabel = "Remove named range";
          recomputeAll();
          saveNow();
          renderList();
        });
        row.append(text, del);
        list.appendChild(row);
      });
    }

    add.addEventListener("click", () => {
      const name = input.value.trim().toUpperCase().replace(/\s+/g, "_");
      if(!/^[A-Z_][A-Z0-9_]{0,14}$/.test(name)) return toast("Use letters, numbers and underscores, starting with a letter.");
      if(Formula.FN_NAMES.indexOf(name) !== -1) return toast("That is a function name — pick another.");
      if(/^[A-Z]{1,3}\d+$/.test(name)) return toast("That looks like a cell reference — pick another.");
      book.names[name] = quoteSheet(t.name) + "!" + selLabel();
      input.value = "";
      pendingLabel = "Add named range";
      recomputeAll();
      saveNow();
      renderList();
      toast("Named " + name);
    });

    input.addEventListener("keydown", e => { if(e.key === "Enter"){ e.preventDefault(); add.click(); } });

    const range = document.createElement("p");
    range.style.fontSize = "12px";
    range.style.margin = "6px 0 0";
    range.style.color = "#8b93a3";
    range.textContent = "Current selection: " + quoteSheet(t.name) + "!" + selLabel();

    wrap.append(field, add, hint, range, list);
    renderList();
    ui.modal({ title: "Named ranges", body: wrap, actions: [{ label: "Close" }] });
  }

  $("#sheet-names").addEventListener("click", openNames);

  $("#sheet-struct").addEventListener("change", e => {
    const kind = e.target.value;
    e.target.value = "";
    if(kind === "insert-row") restructure("r", 1);
    else if(kind === "delete-row") restructure("r", -1);
    else if(kind === "insert-col") restructure("c", 1);
    else if(kind === "delete-col") restructure("c", -1);
  });

  /* ------------------------------------------------------------- wiring */

  function setMode(editingMode){
    homeEl.classList.toggle("on", !editingMode);
    editorEl.classList.toggle("on", editingMode);
    if(!editingMode) home.render();
  }

  function open(id){
    if(fileId && fileId !== id) saveNow();
    const data = files.get(id);
    if(!data || !Array.isArray(data.tabs)){ toast("That workbook is gone."); setMode(false); return; }

    fileId = id;
    book = data;
    book.tabs = book.tabs.map(t => ({
      name: t.name || "Sheet",
      cells: t.cells || {},
      style: t.style || {},
      charts: Array.isArray(t.charts) ? t.charts : [],
      rules: Array.isArray(t.rules) ? t.rules : [],
      validations: Array.isArray(t.validations) ? t.validations : [],
      merges: Array.isArray(t.merges) ? t.merges : [],
      widths: t.widths && typeof t.widths === "object" ? t.widths : {},
      heights: t.heights && typeof t.heights === "object" ? t.heights : {}
    }));
    if(!book.tabs.length) book.tabs = [blankTab("Sheet1")];
    if(typeof book.active !== "number" || !book.tabs[book.active]) book.active = 0;
    ROWS = clampDim(data.rows || 40, MIN_ROWS, MAX_ROWS);
    COLS = clampDim(data.cols || 12, MIN_COLS, MAX_COLS);
    book.freezeCol = !!data.freezeCol;
    book.vba = Vba && Vba.clean ? Vba.clean(data.vba) : null;
    book.names = data.names && typeof data.names === "object" ? data.names : {};
    Formula.setWorkbook(book);

    nameEl.value = data.name || "Untitled workbook";
    sel = { ar: 0, ac: 0, fr: 0, fc: 0 };
    editing = false;
    editingRef = null;
    store.set("open.sheet", id);

    setMode(true);
    buildGrid();
    if(wrapEl) wrapEl.scrollTop = 0;
    recomputeAll();
    paintSelection();
    syncBar();
    renderTabs();
    renderCharts();
    applyFreeze();
    syncMacroButton();
    App.history.clear("sheets");
    baseSnap = stateSnap();
  }

  function syncMacroButton(){
    const button = $("#sheet-export-xlsx");
    if(!button) return;
    const on = !!(book && book.vba && book.vba.data);
    button.textContent = on ? "XLSM" : "XLSX";
    button.title = on
      ? "Download a macro-enabled Excel workbook. The VBA project is copied, never run."
      : "Download the workbook as an Excel file";
  }

  function newBook(){
    const meta = files.create("sheet", "Untitled workbook", {
      active: 0,
      tabs: [blankTab("Sheet1")]
    });
    open(meta.id);
  }

  $("#sheets-new").addEventListener("click", newBook);

  $("#sheets-back").addEventListener("click", () => {
    saveNow();
    fileId = null;
    book = null;
    Formula.setWorkbook(null);
    store.del("open.sheet");
    setMode(false);
  });

  window.addEventListener("beforeunload", saveNow);

  App.apps.sheets = {
    open,
    active(){ return fileId; },
    show(){ if(!fileId) setMode(false); },
    rangeTable,
    addRule,
    clearRules,
    grow,
    dims(){ return { rows: ROWS, cols: COLS }; },
    hasMacros(){ return !!(book && book.vba && book.vba.data); },
    xlsxBuild(){ return xlsxBlob(); },
    importEntries(entries, name, project){ return importAndOpen(entries, name, project); },
    commit(){ saveNow(); },
    refresh(){ if(!fileId) setMode(false); },
    listCharts(b){
      const out = [];
      (b.tabs || []).forEach((t, ti) => {
        chartsOf(t).forEach(ch => out.push({
          value: ti + "::" + ch.id,
          label: (t.name || "Sheet") + " · " + ch.range + " · " + ch.type,
          tabIndex: ti,
          id: ch.id
        }));
      });
      return out;
    },
    chartSvg(b, tabIndex, chartId){
      const t = b.tabs[tabIndex];
      if(!t) return null;
      const ch = chartsOf(t).filter(c => c.id === chartId)[0];
      if(!ch) return null;
      return { svg: App.Charts.render(specFor(t, ch)), title: ch.title || "Chart", label: ch.range };
    }
  };

  /* A .xlsx handed to the app by the shell opens as a new workbook. */
  if(window.desktop && window.desktop.onOpenAssociated){
    window.desktop.onOpenAssociated(payload => {
      if(!payload || !/\.(xlsx|xlsm|xltx|xltm)$/i.test(payload.ext || "")) return;
      if(!payload.ok){ if(payload.error) toast(payload.error); return; }
      try { importAndOpen(payload.entries, payload.name, payload.vba); }
      catch(e){ toast("That workbook could not be read."); }
    });
  }

  const last = store.get("open.sheet", null);
  if(last && files.get(last)) open(last);
  else setMode(false);

  syncBar();
})();
