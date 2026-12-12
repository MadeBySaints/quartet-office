/* The Sheets formula engine: named ranges, cross-sheet references, criteria
   functions and range aggregates, compiled after a character whitelist. It is
   kept free of the DOM and the store so node:test can exercise it directly. */
(function(root){
  "use strict";

  /* The grid cap. XLSX import, the grid and formula references all share it,
     so a reference just outside the grid is #REF! rather than silently read. */
  const MAX_ROWS = 10000, MAX_COLS = 256;
  let workbook = null;

  /* Excel's error values are strings, so they survive arithmetic substitution
     and can be tested exactly. A formula that meets one propagates it. */
  const ERR = { DIV0: "#DIV/0!", REF: "#REF!", NAME: "#NAME?", VALUE: "#VALUE!", NUM: "#NUM!" };
  const isError = value => typeof value === "string" && value.charAt(0) === "#";

  function setWorkbook(value){ workbook = value || null; }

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

  function rawIn(t, ref){ return ((t && t.cells && t.cells[ref] || "") + "").trim(); }

  const FUNCS = {
    SUM: function(){ return Array.prototype.reduce.call(arguments, (s, v) => s + (Number(v) || 0), 0); },
    AVERAGE: function(){
      const n = Array.prototype.map.call(arguments, Number).filter(v => !isNaN(v));
      return n.length ? n.reduce((s, v) => s + v, 0) / n.length : 0;
    },
    MIN: function(){
      const n = Array.prototype.map.call(arguments, Number).filter(v => !isNaN(v));
      return n.length ? Math.min.apply(null, n) : 0;
    },
    MAX: function(){
      const n = Array.prototype.map.call(arguments, Number).filter(v => !isNaN(v));
      return n.length ? Math.max.apply(null, n) : 0;
    },
    MEDIAN: function(){
      const n = Array.prototype.map.call(arguments, Number).filter(v => !isNaN(v)).sort((a, b) => a - b);
      if(!n.length) return 0;
      const m = Math.floor(n.length / 2);
      return n.length % 2 ? n[m] : (n[m - 1] + n[m]) / 2;
    },
    PRODUCT: function(){
      return Array.prototype.reduce.call(arguments, (p, v) => p * (Number(v) || 0), 1);
    },
    COUNT: function(){ return Array.prototype.filter.call(arguments, v => v !== "" && !isNaN(parseFloat(v))).length; },
    COUNTA: function(){ return Array.prototype.filter.call(arguments, v => v !== "").length; },
    ROUND: function(x, n){
      const p = Math.pow(10, Number(n) || 0);
      return Math.round(Number(x) * p) / p;
    },
    TRUNC: function(x){ return Math.trunc(Number(x)); },
    ABS: function(x){ return Math.abs(Number(x)); },
    SQRT: function(x){ return Math.sqrt(Number(x)); },
    POWER: function(x, y){ return Math.pow(Number(x), Number(y)); },
    IF: function(c, a, b){ return c ? a : b; },
    IFERROR: function(a, b){ return (isError(a) || a == null || (typeof a === "number" && !isFinite(a))) ? b : a; },
    MOD: function(a, b){ return Number(b) ? Number(a) % Number(b) : 0; },
    INT: function(x){ return Math.floor(Number(x)); },
    SIGN: function(x){ return Math.sign(Number(x)); },
    ROUNDUP: function(x, n){ const p = Math.pow(10, Number(n) || 0); return Math.ceil(Number(x) * p) / p; },
    ROUNDDOWN: function(x, n){ const p = Math.pow(10, Number(n) || 0); return Math.floor(Number(x) * p) / p; },
    LEN: function(s){ return String(s == null ? "" : s).length; },
    LEFT: function(s, n){ return String(s == null ? "" : s).slice(0, Number(n) || 1); },
    RIGHT: function(s, n){ return String(s == null ? "" : s).slice(-(Number(n) || 1)); },
    MID: function(s, at, n){ return String(s == null ? "" : s).substr((Number(at) || 1) - 1, Number(n) || 0); },
    UPPER: function(s){ return String(s == null ? "" : s).toUpperCase(); },
    LOWER: function(s){ return String(s == null ? "" : s).toLowerCase(); },
    TRIM: function(s){ return String(s == null ? "" : s).trim(); },
    CONCAT: function(){ return Array.prototype.join.call(arguments, ""); },
    CONCATENATE: function(){ return Array.prototype.join.call(arguments, ""); },
    VALUE: function(s){ const n = parseFloat(String(s == null ? "" : s).replace(/[$,%\s]/g, "")); return isNaN(n) ? 0 : n; }
  };

  const FN_NAMES = Object.keys(FUNCS).sort((a, b) => b.length - a.length);
  const RANGE_FNS = ["SUM", "AVERAGE", "MIN", "MAX", "MEDIAN", "COUNT", "COUNTA", "PRODUCT"]
    .sort((a, b) => b.length - a.length);
  const RANGE_RE = new RegExp("\\b(" + RANGE_FNS.join("|") + ")\\(\\s*([A-Z]+\\d+)\\s*:\\s*([A-Z]+\\d+)\\s*\\)", "g");
  const FN_RE = new RegExp("\\b(" + FN_NAMES.join("|") + ")\\b", "g");

  /* ---------------------------------------------- references and values */

  /* A reference may name another sheet ($ is ignored): A1, $A$1, Sheet2!B4,
     'Q4 plan'!C2. Sheet names with spaces need quotes in the cell text. */
  function refParts(text){
    const m = /^(?:(?:'([^']+)'|([A-Z0-9_ .-]+))!)?\$?([A-Z]{1,3})\$?(\d{1,5})$/
      .exec(String(text == null ? "" : text).trim().toUpperCase());
    if(!m) return null;
    const c = colIndex(m[3]);
    const r = parseInt(m[4], 10) - 1;
    if(c < 0 || r < 0 || r >= MAX_ROWS || c >= MAX_COLS) return null;
    return { sheet: (m[1] || m[2] || "").trim(), r: r, c: c };
  }

  function tabFor(name, fallback){
    if(!name) return fallback;
    const want = String(name).replace(/^'+|'+$/g, "").trim().toLowerCase();
    return (workbook ? workbook.tabs : []).filter(t => String(t.name || "").trim().toLowerCase() === want)[0] || fallback;
  }

  /* An explicitly named sheet that does not exist is a broken reference, not an
     invitation to read the current sheet. */
  function resolveTab(name, fallback){
    if(!name) return fallback;
    const want = String(name).replace(/^'+|'+$/g, "").trim().toLowerCase();
    return (workbook ? workbook.tabs : []).filter(t => String(t.name || "").trim().toLowerCase() === want)[0] || null;
  }

  function cellRefIn(text, fallback){
    const p = refParts(text);
    if(!p) return null;
    return { tab: resolveTab(p.sheet, fallback), ref: refOf(p.r, p.c), r: p.r, c: p.c };
  }

  function rangeCells(text, fallback){
    const halves = String(text || "").split(":");
    const a = cellRefIn(halves[0], fallback);
    const b = cellRefIn(halves[1] || halves[0], a ? a.tab : fallback);
    if(!a || !b || !a.tab || !b.tab || a.tab !== b.tab) return null;
    const out = [];
    for(let r = Math.min(a.r, b.r); r <= Math.max(a.r, b.r); r++){
      for(let c = Math.min(a.c, b.c); c <= Math.max(a.c, b.c); c++) out.push({ tab: a.tab, ref: refOf(r, c) });
    }
    return out;
  }

  function aggregate(fn, items, seen){
    const numbers = [];
    let error = null;
    let filled = 0;
    items.forEach(item => {
      const text = rawIn(item.tab, item.ref);
      if(text !== "") filled++;
      if(text === "") return;
      if(text.charAt(0) !== "=" && isNaN(parseFloat(text.replace(/,/g, "")))) return;
      const raw = valueIn(item.tab, item.ref, new Set(seen));
      if(isError(raw)){ error = error || raw; return; }
      if(typeof raw === "number" && isFinite(raw)) numbers.push(raw);
    });
    if(error) return error;
    if(fn === "COUNT") return numbers.length;
    if(fn === "COUNTA") return filled;
    if(!numbers.length) return 0;
    if(fn === "SUM") return numbers.reduce((s, v) => s + v, 0);
    if(fn === "PRODUCT") return numbers.reduce((p, v) => p * v, 1);
    if(fn === "AVERAGE") return numbers.reduce((s, v) => s + v, 0) / numbers.length;
    if(fn === "MIN") return Math.min.apply(null, numbers);
    if(fn === "MAX") return Math.max.apply(null, numbers);
    if(fn === "MEDIAN"){
      const s = numbers.slice().sort((a, b) => a - b);
      const mid = Math.floor(s.length / 2);
      return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
    }
    return 0;
  }

  function criterion(text){
    /* The whole criterion may be quoted (SUMIF(A1:A3,">4")), so unwrap it
       before looking for the operator; otherwise ">4" reads as equality. */
    let raw = String(text == null ? "" : text).trim();
    if(raw.length > 1 && ((raw.charAt(0) === '"' && raw.charAt(raw.length - 1) === '"') ||
        (raw.charAt(0) === "'" && raw.charAt(raw.length - 1) === "'"))){
      raw = raw.slice(1, -1).trim();
    }
    const m = /^(>=|<=|<>|>|<|=)?\s*(.*)$/.exec(raw);
    const op = m[1] || "=";
    const target = m[2].trim();
    const num = parseFloat(target);
    return { op: op, target: target, num: isNaN(num) ? null : num };
  }

  function matchesCriterion(value, crit){
    const empty = value === "" || value == null;
    if(crit.op === "=") return empty ? crit.target === "" : String(value).toLowerCase() === String(crit.target).toLowerCase();
    if(crit.op === "<>") return empty ? crit.target !== "" : String(value).toLowerCase() !== String(crit.target).toLowerCase();
    const numeric = crit.num != null && typeof value === "number";
    const a = numeric ? value : (empty ? "" : String(value).toLowerCase());
    const b = numeric ? crit.num : crit.target.toLowerCase();
    if(crit.op === ">") return a > b;
    if(crit.op === "<") return a < b;
    if(crit.op === ">=") return a >= b;
    if(crit.op === "<=") return a <= b;
    return false;
  }

  function valueIn(t, ref, seen){
    seen = seen || new Set();
    const p = refParts(ref);
    if(!p) return ERR.REF;
    const target = resolveTab(p.sheet, t);
    if(!target) return ERR.REF;
    const self = refOf(p.r, p.c);
    const key = (target.name || "") + "!" + self;
    const text = rawIn(target, self);
    if(text === "") return 0;
    if(text.charAt(0) !== "="){
      if(text.toUpperCase() === "TRUE") return 1;
      if(text.toUpperCase() === "FALSE") return 0;
      const n = parseFloat(String(text).replace(/,/g, ""));
      return isNaN(n) ? 0 : n;
    }
    if(seen.has(key)) return ERR.REF;
    seen.add(key);

    let expr = text.slice(1).toUpperCase();

    /* Named ranges expand to their stored reference before anything else, so a
       name works anywhere a range or cell does (aggregates, criteria, plain
       arithmetic). Names never contain operators, so no parentheses are added. */
    const names = (workbook && workbook.names) || {};
    Object.keys(names).sort((a, b) => b.length - a.length).forEach(name => {
      const ref = String(names[name] || "").trim();
      if(!ref || !name) return;
      let re;
      try { re = new RegExp("\\b" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b", "g"); }
      catch(e){ return; }
      expr = expr.replace(re, ref);
    });

    let bad = null;

    /* Criteria functions need cell context, so they run before substitution. */
    expr = expr.replace(/\b(SUMIF|AVERAGEIF|COUNTIF)\(\s*([^,()]+?)\s*,\s*([^,()]+?)\s*(?:,\s*([^,()]+?)\s*)?\)/g,
      (m, fn, rangeText, critText, sumText) => {
        const range = rangeCells(rangeText, target);
        if(!range){ bad = bad || ERR.REF; return "(0)"; }
        const test = criterion(critText);
        const sums = sumText ? rangeCells(sumText, target) : null;
        if(sumText && !sums){ bad = bad || ERR.REF; return "(0)"; }
        let total = 0, count = 0, error = null;
        range.forEach((item, i) => {
          const text = rawIn(item.tab, item.ref);
          let value = "";
          if(text !== ""){
            if(text.charAt(0) === "=") value = valueIn(item.tab, item.ref, new Set(seen));
            else {
              /* Criteria compare the cell's text as typed; a number stays a
                 number so ">4" is numeric, not a string sort. */
              const n = parseFloat(text.replace(/,/g, ""));
              value = isNaN(n) ? text : n;
            }
          }
          if(isError(value)){ error = error || value; return; }
          if(!matchesCriterion(value, test)) return;
          count++;
          if(fn === "COUNTIF") return;
          const src = sums && sums[i] ? sums[i] : item;
          const n = valueIn(src.tab, src.ref, new Set(seen));
          if(isError(n)){ error = error || n; return; }
          total += Number(n) || 0;
        });
        if(error){ bad = bad || error; return "(0)"; }
        if(fn === "COUNTIF") return "(" + count + ")";
        if(fn === "AVERAGEIF") return "(" + (count ? total / count : 0) + ")";
        return "(" + total + ")";
      });

    /* Range aggregates collapse to a number before the expression runs. */
    expr = expr.replace(/\b(SUM|AVERAGE|MIN|MAX|MEDIAN|COUNT|COUNTA|PRODUCT)\(\s*([^()]+?)\s*\)/g,
      (m, fn, args) => {
        const parts = args.split(",").map(s => s.trim()).filter(Boolean);
        const items = [];
        parts.forEach(part => {
          const range = part.indexOf(":") !== -1 ? rangeCells(part, target) : null;
          if(range) items.push.apply(items, range);
          else {
            const one = cellRefIn(part, target);
            if(one) items.push(one);
          }
        });
        if(!items.length){
          /* SUM(1,2) is arithmetic; SUM(TOTAL) with no such name is #NAME?. */
          const nums = parts.map(part => Number(part));
          if(!parts.length || nums.some(n => !isFinite(n))){
            const looksLikeRef = parts.some(part => part.indexOf(":") !== -1 || part.indexOf("!") !== -1);
            bad = bad || (looksLikeRef ? ERR.REF : ERR.NAME);
            return "(0)";
          }
          if(fn === "SUM") return "(" + nums.reduce((s, n) => s + n, 0) + ")";
          if(fn === "PRODUCT") return "(" + nums.reduce((p, n) => p * n, 1) + ")";
          if(fn === "AVERAGE") return "(" + nums.reduce((s, n) => s + n, 0) / nums.length + ")";
          if(fn === "MIN") return "(" + Math.min.apply(null, nums) + ")";
          if(fn === "MAX") return "(" + Math.max.apply(null, nums) + ")";
          if(fn === "COUNT" || fn === "COUNTA") return "(" + nums.length + ")";
          return "(0)";
        }
        const result = aggregate(fn, items, seen);
        if(isError(result)){ bad = bad || result; return "(0)"; }
        return "(" + result + ")";
      });

    expr = expr.replace(/((?:'[^']+'|[A-Z0-9_ .-]+)?!)?\$?([A-Z]{1,3})\$?(\d{1,5})/g,
      (m, sheet, col, row) => {
        const rp = refParts((sheet || "") + col + row);
        if(!rp){ bad = bad || ERR.REF; return "0"; }
        const refTab = resolveTab(rp.sheet, target);
        if(!refTab){ bad = bad || ERR.REF; return "0"; }
        const v = valueIn(refTab, refOf(rp.r, rp.c), new Set(seen));
        if(isError(v)){ bad = bad || v; return "0"; }
        return String(v);
      });
    if(bad) return bad;

    /* Anything that still looks like a name is an unknown function or a name
       that was never defined; both are #NAME? in Excel. */
    expr = expr.replace(/\bTRUE\b/g, "1").replace(/\bFALSE\b/g, "0");
    const bare = expr.replace(FN_RE, "").replace(/"[^"]*"/g, "");
    if(/[A-Z]/.test(bare)) return ERR.NAME;
    if(!/^[-+*/().,\s0-9!<>=&|%]*$/.test(bare)) return ERR.VALUE;

    try {
      const body = '"use strict";return (' + expr.replace(/,(\\s*[,)])/g, ",0$1") + ");";
      const fn = Function.apply(null, FN_NAMES.concat([body]));
      const v = fn.apply(null, FN_NAMES.map(n => FUNCS[n]));
      if(typeof v === "number"){
        if(isFinite(v)) return Math.round(v * 1e6) / 1e6;
        return expr.indexOf("/") !== -1 ? ERR.DIV0 : ERR.NUM;
      }
      if(typeof v === "boolean") return v ? 1 : 0;
      return ERR.VALUE;
    } catch(e){
      return ERR.VALUE;
    }
  }


  /* ------------------------------------------------------- OOXML formulas */
  /* Excel stores a formula in <f> and its last result in <v>. Import keeps the
     formula text (a shared formula is copied and shifted into each cell), so
     the engine recalculates instead of showing a stale cached number. Export
     writes both, so every other suite recalculates too. */

  function xmlEsc(value){
    return String(value == null ? "" : value).replace(/[&<>"']/g,
      c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&apos;" }[c]));
  }

  function decodeXml(value){
    return String(value == null ? "" : value).replace(/&lt;/g, "<").replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
  }

  /* Shift the relative A1 references in a shared formula by a row/column
     delta. Quoted strings are left alone, $ pins an axis, and a name followed
     by "(" is a function (LOG10 is not cell LOG10). */
  function shiftFormula(text, dRow, dCol){
    if(!dRow && !dCol) return String(text || "");
    /* Text in double quotes is a string; text in single quotes is a sheet
       name. Neither may have its A1-looking words shifted. */
    const parts = String(text || "").split(/('[^']*'|"(?:[^"]|"")*")/);
    for(let i = 0; i < parts.length; i += 2){
      parts[i] = parts[i].replace(/(^|[^A-Za-z0-9_.])(\$?)([A-Za-z]{1,3})(\$?)(\d{1,5})(?![\w(])/g,
        (all, lead, colPin, letters, rowPin, digits) => {
          let c = colIndex(letters.toUpperCase());
          let r = parseInt(digits, 10) - 1;
          if(!colPin) c += dCol;
          if(!rowPin) r += dRow;
          if(c < 0 || r < 0 || c >= MAX_COLS || r >= MAX_ROWS) return lead + "#REF!";
          return lead + (colPin || "") + colName(c) + (rowPin || "") + (r + 1);
        });
    }
    return parts.join("");
  }

  /* Every <c> that carries <f> becomes ref -> formula text. Shared formulas
     carry the text once and a si index; the followers inherit a shifted copy. */
  function readFormulas(xml){
    const out = {};
    const shared = {};
    const re = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let m;
    while((m = re.exec(String(xml || "")))){
      const attrs = m[1] || "";
      const body = m[2] || "";
      const refMatch = /\br="([A-Z]+[0-9]+)"/i.exec(attrs);
      if(!refMatch) continue;
      const ref = refMatch[1].toUpperCase();
      const f = /<f\b([^>]*?)(?:\/>|>([\s\S]*?)<\/f>)/.exec(body);
      if(!f) continue;
      const fAttrs = f[1] || "";
      const text = decodeXml(f[2] || "").replace(/_xlfn\./gi, "").replace(/_xlws\./gi, "").trim();
      const si = /\bsi="(\d+)"/.exec(fAttrs);
      if(text && si){
        shared[si[1]] = { text: text, ref: ref };
        out[ref] = text;
      } else if(!text && si && shared[si[1]]){
        const base = shared[si[1]];
        const from = refParts(base.ref) || refParts(ref);
        const to = refParts(ref);
        out[ref] = from && to ? shiftFormula(base.text, to.r - from.r, to.c - from.c) : base.text;
      } else if(text){
        out[ref] = text;
      }
    }
    return out;
  }

  /* One <c> for a formula cell with its cached result. Excel needs the cached
     value in the right type: number, string (t="str"), boolean (t="b") or
     error (t="e"). An empty result is a zero-length string, not a number. */
  function cellXml(ref, formula, value, styleAttr){
    const text = String(formula || "").replace(/^=/, "");
    const base = '<c r="' + xmlEsc(ref) + '"' + (styleAttr || "");
    if(isError(value)){
      return base + ' t="e"><f>' + xmlEsc(text) + "</f><v>" + xmlEsc(value) + "</v></c>";
    }
    if(typeof value === "boolean"){
      return base + ' t="b"><f>' + xmlEsc(text) + "</f><v>" + (value ? 1 : 0) + "</v></c>";
    }
    if(typeof value === "number" && isFinite(value)){
      return base + "><f>" + xmlEsc(text) + "</f><v>" + value + "</v></c>";
    }
    const raw = value == null ? "" : String(value);
    if(raw === "") return base + ' t="str"><f>' + xmlEsc(text) + "</f><v></v></c>";
    return base + ' t="str"><f>' + xmlEsc(text) + "</f><v>" + xmlEsc(raw) + "</v></c>";
  }

  const api = { setWorkbook, valueIn, rawIn, colName, colIndex, refOf,
    refParts, aggregate, criterion, matchesCriterion, FUNCS, FN_NAMES, ERR, isError,
    readFormulas, shiftFormula, cellXml, MAX_ROWS, MAX_COLS };
  root.App = root.App || {};
  root.App.Formula = api;
  if(typeof module === "object" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
