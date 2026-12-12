window.App.Charts = (function(){
  "use strict";

  /* Dependency-free SVG charts. A chart is a pure function of {type,
     categories, series}, so it can be drawn live in Sheets and also
     flattened into an image for Docs and Slides.                        */

  const PALETTE = ["#2b579a", "#c43e1c", "#217346", "#5b5fc7", "#b8860b", "#0f7b8a"];
  const W = 640, H = 360;
  const PAD = { l: 56, r: 20, t: 40, b: 62 };

  function esc(s){
    return String(s).replace(/[&<>"]/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;" }[c]));
  }

  function num(v){
    const n = Number(v);
    return isFinite(n) ? n : 0;
  }

  function fmt(n){
    const abs = Math.abs(n);
    if(abs >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, "") + "m";
    if(abs >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "k";
    return String(Math.round(n * 100) / 100);
  }

  function niceMax(v){
    if(!(v > 0)) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    const n = v / p;
    const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
    return step * p;
  }

  function truncate(s, n){
    s = String(s);
    return s.length > n ? s.slice(0, n - 1) + "…" : s;
  }

  function header(spec){
    return '<rect width="' + W + '" height="' + H + '" fill="#ffffff"/>' +
      '<text x="' + PAD.l + '" y="24" font-size="15" font-weight="700" fill="#1d2330">' +
      esc(truncate(spec.title || "Chart", 58)) + '</text>';
  }

  function legend(entries, y){
    let x = PAD.l;
    let out = "";
    entries.forEach((e, i) => {
      const color = e.color || PALETTE[i % PALETTE.length];
      out += '<rect x="' + x + '" y="' + (y - 8) + '" width="10" height="10" rx="2" fill="' + color + '"/>';
      out += '<text x="' + (x + 15) + '" y="' + y + '" font-size="11" fill="#4a5162">' +
        esc(truncate(e.label, 18)) + '</text>';
      x += 24 + truncate(e.label, 18).length * 6.4;
    });
    return out;
  }

  function drawPie(spec){
    const series = (spec.series || [])[0] || { values: [] };
    const values = (series.values || []).map(v => Math.max(0, num(v)));
    const total = values.reduce((s, v) => s + v, 0);
    const cx = 210, cy = 196, r = 118;
    let out = header(spec);
    if(!total){
      return out + '<text x="' + (W / 2) + '" y="' + (H / 2) + '" font-size="13" fill="#98a1b2" text-anchor="middle">No numbers in that range</text></svg>';
    }
    let angle = -Math.PI / 2;
    values.forEach((v, i) => {
      const slice = (v / total) * Math.PI * 2;
      const x1 = cx + r * Math.cos(angle), y1 = cy + r * Math.sin(angle);
      const x2 = cx + r * Math.cos(angle + slice), y2 = cy + r * Math.sin(angle + slice);
      const large = slice > Math.PI ? 1 : 0;
      const color = PALETTE[i % PALETTE.length];
      if(slice > 0.0001){
        out += '<path d="M' + cx + ' ' + cy + ' L' + x1.toFixed(1) + ' ' + y1.toFixed(1) +
          ' A' + r + ' ' + r + ' 0 ' + large + ' 1 ' + x2.toFixed(1) + ' ' + y2.toFixed(1) +
          ' Z" fill="' + color + '" stroke="#fff" stroke-width="1.5"/>';
      }
      angle += slice;
    });

    let ly = 90;
    (spec.categories || []).forEach((cat, i) => {
      if(i > 7) return;
      const v = values[i] || 0;
      out += '<rect x="378" y="' + (ly - 9) + '" width="10" height="10" rx="2" fill="' + PALETTE[i % PALETTE.length] + '"/>';
      out += '<text x="394" y="' + ly + '" font-size="12" fill="#333a48">' + esc(truncate(cat, 16)) + '</text>';
      out += '<text x="' + (W - 24) + '" y="' + ly + '" font-size="12" fill="#6b7280" text-anchor="end">' +
        esc(fmt(v)) + ' · ' + Math.round((v / total) * 100) + '%</text>';
      ly += 24;
    });

    return out + '</svg>';
  }

  function drawXY(spec){
    const type = spec.type || "column";
    const stacked = type === "stacked";
    const cats = spec.categories || [];
    const series = spec.series || [];
    let flat = [];
    if(stacked){
      cats.forEach((cat, i) => {
        let pos = 0, neg = 0;
        series.forEach(s => {
          const v = num((s.values || [])[i]);
          if(v >= 0) pos += v; else neg += v;
        });
        flat.push(pos, neg);
      });
    } else {
      flat = [].concat.apply([], series.map(s => (s.values || []).map(num)));
    }
    let max = 0, min = 0;
    flat.forEach(v => { if(v > max) max = v; if(v < min) min = v; });
    max = niceMax(max || 1);
    if(min < 0) min = -niceMax(-min);

    const plotW = W - PAD.l - PAD.r;
    const plotH = H - PAD.t - PAD.b;
    const yOf = v => PAD.t + plotH - ((v - min) / (max - min || 1)) * plotH;

    let out = header(spec);

    const n = Math.max(1, cats.length);
    const band = plotW / n;
    const bandH = plotH / n;
    const labelEvery = Math.ceil(n / 10);

    if(type === "bar"){
      // Horizontal bars: the value axis runs along the bottom.
      for(let i = 0; i <= 4; i++){
        const v = (max / 4) * i;
        const x = PAD.l + (v / (max || 1)) * (plotW - 30);
        out += '<line x1="' + x.toFixed(1) + '" y1="' + PAD.t + '" x2="' + x.toFixed(1) + '" y2="' +
          (H - PAD.b) + '" stroke="' + (i === 0 ? "#c9ced8" : "#eef1f6") + '" stroke-width="1"/>';
        out += '<text x="' + x.toFixed(1) + '" y="' + (H - PAD.b + 14) + '" font-size="10" fill="#98a1b2" text-anchor="middle">' +
          esc(fmt(v)) + '</text>';
      }
      cats.forEach((cat, i) => {
        if(i % labelEvery !== 0) return;
        out += '<text x="' + PAD.l + '" y="' + (PAD.t + bandH * i + 11).toFixed(1) +
          '" font-size="10" fill="#6b7280">' + esc(truncate(cat, 16)) + '</text>';
      });
    } else {
      for(let i = 0; i <= 4; i++){
        const v = min + ((max - min) / 4) * i;
        const y = yOf(v);
        out += '<line x1="' + PAD.l + '" y1="' + y.toFixed(1) + '" x2="' + (W - PAD.r) + '" y2="' + y.toFixed(1) +
          '" stroke="' + (i === 0 ? "#c9ced8" : "#eef1f6") + '" stroke-width="1"/>';
        out += '<text x="' + (PAD.l - 8) + '" y="' + (y + 4).toFixed(1) + '" font-size="10" fill="#98a1b2" text-anchor="end">' +
          esc(fmt(v)) + '</text>';
      }
      cats.forEach((cat, i) => {
        if(i % labelEvery !== 0) return;
        const x = PAD.l + band * i + band / 2;
        out += '<text x="' + x.toFixed(1) + '" y="' + (H - PAD.b + 18) +
          '" font-size="10" fill="#98a1b2" text-anchor="middle">' + esc(truncate(cat, 12)) + '</text>';
      });
    }

    if(type === "bar"){
      // Horizontal bars, one row band per category, label above each band.
      const space = Math.max(3, bandH - 20);
      const barH = Math.max(2, space / Math.max(1, series.length));
      series.forEach((s, si) => {
        (s.values || []).forEach((raw, i) => {
          const v = num(raw);
          const width = (Math.abs(v) / (max || 1)) * (plotW - 30);
          const x = v >= 0 ? PAD.l : PAD.l - width;
          const y = PAD.t + bandH * i + 16 + si * barH;
          out += '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' +
            Math.max(1, width).toFixed(1) + '" height="' + Math.max(1, barH - 2).toFixed(1) +
            '" rx="2" fill="' + PALETTE[si % PALETTE.length] + '"/>';
        });
      });
    } else if(type === "line"){
      series.forEach((s, si) => {
        const pts = (s.values || []).map((raw, i) => {
          const x = PAD.l + band * i + band / 2;
          return x.toFixed(1) + "," + yOf(num(raw)).toFixed(1);
        });
        out += '<polyline points="' + pts.join(" ") + '" fill="none" stroke="' +
          PALETTE[si % PALETTE.length] + '" stroke-width="2.2" stroke-linejoin="round"/>';
        pts.forEach(p => {
          const xy = p.split(",");
          out += '<circle cx="' + xy[0] + '" cy="' + xy[1] + '" r="2.6" fill="' + PALETTE[si % PALETTE.length] + '"/>';
        });
      });
    } else if(type === "area"){
      series.forEach((s, si) => {
        const pts = (s.values || []).map((raw, i) =>
          (PAD.l + band * i + band / 2).toFixed(1) + "," + yOf(num(raw)).toFixed(1));
        if(!pts.length) return;
        const first = (PAD.l + band / 2).toFixed(1);
        const last = (PAD.l + band * (pts.length - 1) + band / 2).toFixed(1);
        const color = PALETTE[si % PALETTE.length];
        out += '<path d="M' + first + ' ' + yOf(0).toFixed(1) + ' L' + pts.join(" L") +
          ' L' + last + ' ' + yOf(0).toFixed(1) + ' Z" fill="' + color +
          '" fill-opacity="0.26" stroke="' + color + '" stroke-width="2" stroke-linejoin="round"/>';
      });
    } else {
      // Vertical columns, optionally stacked.
      const groupW = band * 0.72;
      const barW = stacked ? groupW : Math.max(3, groupW / Math.max(1, series.length));
      const running = cats.map(() => 0);
      series.forEach((s, si) => {
        (s.values || []).forEach((raw, i) => {
          const v = num(raw);
          const x = PAD.l + band * i + band * 0.14 + (stacked ? 0 : si * barW);
          const baseValue = stacked ? running[i] : 0;
          const topValue = stacked ? running[i] + v : v;
          if(stacked) running[i] = topValue;
          const y = yOf(Math.max(0, stacked ? topValue : v));
          const base = yOf(Math.max(0, baseValue));
          out += '<rect x="' + x.toFixed(1) + '" y="' + Math.min(y, base).toFixed(1) + '" width="' +
            (barW - (stacked ? 2 : 2)).toFixed(1) + '" height="' + Math.max(1, Math.abs(base - y)).toFixed(1) +
            '" rx="2" fill="' + PALETTE[si % PALETTE.length] + '"/>';
        });
      });
    }

    if(series.length > 1 || type === "bar" || type === "area" || stacked){
      out += legend(series.map((s, i) => ({ label: s.label || "Series " + (i + 1), color: PALETTE[i % PALETTE.length] })), H - 12);
    }

    return out + '</svg>';
  }

  function render(spec){
    spec = spec || {};
    const open = '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H +
      '" viewBox="0 0 ' + W + ' ' + H + '" font-family="system-ui,-apple-system,Segoe UI,Arial,sans-serif">';
    if(spec.type === "pie") return open + drawPie(spec);
    return open + drawXY(spec);
  }

  function dataUrl(svg){
    const bytes = new TextEncoder().encode(svg);
    let bin = "";
    for(let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return "data:image/svg+xml;base64," + btoa(bin);
  }

  /* ------------------------------------------------------------- XLSX */
  /* These helpers are DOM-free, so node:test can read and write the chart
     parts that Excel keeps beside a sheet. Import turns a chart part into the
     same {type, categories, series} a live chart uses; export writes literal
     caches, so the chart opens with its data even before Excel recalculates. */

  function decodeXml(value){
    return String(value == null ? "" : value).replace(/&lt;/g, "<").replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
  }

  function xmlEsc(value){
    return String(value == null ? "" : value).replace(/[&<>"']/g,
      c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&apos;" }[c]));
  }

  function block(xml, name){
    return new RegExp("<c:" + name + "\\b[^>]*>([\\s\\S]*?)<\\/c:" + name + ">").exec(String(xml || ""));
  }

  function blocks(xml, name){
    const out = [];
    const re = new RegExp("<c:" + name + "\\b[^>]*>([\\s\\S]*?)<\\/c:" + name + ">", "g");
    let m;
    const text = String(xml || "");
    while((m = re.exec(text))) out.push(m[1]);
    return out;
  }

  function points(xml){
    const out = [];
    const text = String(xml || "");
    const re = /<c:pt\b[^>]*\bidx="(\d+)"[^>]*>([\s\S]*?)<\/c:pt>/g;
    let m;
    while((m = re.exec(text))){
      const value = /<c:v\b[^>]*>([\s\S]*?)<\/c:v>/.exec(m[2]);
      out[parseInt(m[1], 10)] = decodeXml(value ? value[1] : "");
    }
    for(let i = 0; i < out.length; i++) if(out[i] == null) out[i] = "";
    return out;
  }

  function titleOf(xml){
    const t = block(xml, "title");
    if(!t) return "";
    const runs = [];
    const re = /<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g;
    let m;
    while((m = re.exec(t[1]))) runs.push(decodeXml(m[1]));
    if(runs.length) return runs.join("").trim();
    const v = /<c:tx\b[^>]*>[\s\S]*?<c:v\b[^>]*>([\s\S]*?)<\/c:v>/.exec(t[1]);
    return v ? decodeXml(v[1]).trim() : "";
  }

  function seriesName(serXml){
    const tx = block(serXml, "tx");
    if(!tx) return "";
    const direct = /<c:v\b[^>]*>([\s\S]*?)<\/c:v>/.exec(tx[1]);
    if(direct) return decodeXml(direct[1]).trim();
    const pts = points(tx[1]);
    if(pts.length) return String(pts[0] || "").trim();
    const f = /<c:f\b[^>]*>([\s\S]*?)<\/c:f>/.exec(tx[1]);
    return f ? String(decodeXml(f[1])).split("!").pop().replace(/\$/g, "") : "";
  }

  function refOf(xml, name){
    const b = block(xml, name);
    if(!b) return "";
    const f = /<c:f\b[^>]*>([\s\S]*?)<\/c:f>/.exec(b[1]);
    return f ? decodeXml(f[1]).trim() : "";
  }

  /* A chart part becomes the editor's spec shape. Numbers keep their type, so
     a pie slice stays numeric; categories become strings. Unknown chart kinds
     return null and the caller counts them as skipped. */
  function fromChartXml(xml){
    /* Some producers write the chart namespace as the default namespace, so
       "<barChart>" and "<c:barChart>" must mean the same thing here. Only an
       unprefixed element name is rewritten; a:bodyPr and friends are left. */
    const text = String(xml || "").replace(/<(\/?)([A-Za-z_][\w.-]*)(?=[\s/>])/g,
      (all, close, name) => "<" + close + "c:" + name);
    let type = "";
    const bar = block(text, "barChart");
    if(bar){
      const dir = /<c:barDir\b[^>]*val="([^"]+)"/.exec(bar[1]);
      const grouping = /<c:grouping\b[^>]*val="([^"]+)"/.exec(bar[1]);
      type = dir && dir[1] === "bar" ? "bar" :
        (grouping && /stacked/i.test(grouping[1]) ? "stacked" : "column");
    } else if(block(text, "lineChart")) type = "line";
    else if(block(text, "pieChart") || block(text, "doughnutChart")) type = "pie";
    else if(block(text, "areaChart")) type = "area";
    if(!type) return null;

    let series = blocks(text, "ser").map(ser => {
      const cat = block(ser, "cat");
      const val = block(ser, "val");
      return {
        label: seriesName(ser) || "Series",
        values: val ? points(val[1]).map(v => {
          const n = parseFloat(String(v).replace(/,/g, ""));
          return isFinite(n) ? n : 0;
        }) : [],
        categories: cat ? points(cat[1]).map(String) : [],
        /* A producer may omit the caches; the sheet refs still name the data. */
        refs: { name: refOf(ser, "tx"), cat: refOf(ser, "cat"), val: refOf(ser, "val") }
      };
    }).filter(s => s.values.length || s.categories.length || (s.refs && (s.refs.cat || s.refs.val)));

    if(!series.length) return null;
    const categories = series.reduce((longest, s) =>
      s.categories.length > longest.length ? s.categories : longest, []);
    series = series.slice(0, 12).map((s, i) => ({
      label: s.label || "Series " + (i + 1),
      values: s.values.slice(0, 500),
      categories: s.categories.slice(0, 500),
      refs: s.refs
    }));
    /* Quartet's own export writes the source range in an extension, so a
       round trip keeps a live chart instead of copying literal numbers. */
    const own = /<q:range\b[^>]*>([\s\S]*?)<\/q:range>/.exec(text);
    const range = own ? decodeXml(own[1]).trim() : "";
    return { type: type, title: titleOf(text) || "Imported chart", categories: categories.slice(0, 500), series: series, range: range };
  }

  function chartTypeTag(type){
    if(type === "pie") return "pieChart";
    if(type === "line") return "lineChart";
    if(type === "area") return "areaChart";
    return "barChart";
  }

  function seriesXml(s, index, categories, stacked){
    const values = (s.values || []).slice(0, 500).map(v => {
      const n = Number(v);
      return isFinite(n) ? n : 0;
    });
    const n = values.length;
    const cat = categories.slice(0, n);
    const catPts = cat.map((v, i) => '<c:pt idx="' + i + '"><c:v>' + xmlEsc(v) + "</c:v></c:pt>").join("");
    const valPts = values.map((v, i) => '<c:pt idx="' + i + '"><c:v>' + v + "</c:v></c:pt>").join("");
    return "<c:ser><c:idx val=\"" + index + "\"/><c:order val=\"" + index + "\"/>" +
      "<c:tx><c:v>" + xmlEsc(s.label || "Series " + (index + 1)) + "</c:v></c:tx>" +
      (stacked ? "<c:invertIfNegative val=\"0\"/>" : "") +
      "<c:cat><c:strLit><c:ptCount val=\"" + n + "\"/>" + catPts + "</c:strLit></c:cat>" +
      "<c:val><c:numLit><c:formatCode>General</c:formatCode><c:ptCount val=\"" + n + "\"/>" +
      valPts + "</c:numLit></c:val></c:ser>";
  }

  /* A full chart part. Bar/column/line/area also get a category and a value
     axis with fixed ids, which Excel requires; a pie chart must not have any. */
  function chartXml(spec, chartIndex, range){
    spec = spec || {};
    const type = ["bar", "line", "pie", "area", "stacked"].indexOf(spec.type) !== -1 ? spec.type : "column";
    const categories = (spec.categories || []).slice(0, 500).map(String);
    let series = Array.isArray(spec.series) && spec.series.length ? spec.series : [{ label: "Series 1", values: [] }];
    if(type === "pie") series = series.slice(0, 1);
    series = series.slice(0, 12);
    const stacked = type === "stacked";
    const axis = 50000000 + (Math.abs(Number(chartIndex) || 0) % 1000) * 10;
    const catAxis = axis + 1, valAxis = axis + 2;
    const tag = chartTypeTag(type);
    const body = series.map((s, i) => seriesXml(s, i, categories, stacked)).join("");

    let chartBody = "<c:" + tag + ">";
    if(type === "bar" || type === "column" || type === "stacked"){
      chartBody += "<c:barDir val=\"" + (type === "bar" ? "bar" : "col") + "\"/><c:grouping val=\"" +
        (stacked ? "stacked" : "clustered") + "\"/>";
    } else if(type === "line"){
      chartBody += '<c:grouping val="standard"/>';
    } else if(type === "area"){
      chartBody += '<c:grouping val="standard"/>';
    } else {
      chartBody += '<c:varyColors val="1"/>';
    }
    if(type !== "pie") chartBody += '<c:varyColors val="0"/>';
    chartBody += body;
    /* gapWidth/overlap come after the series in the schema. */
    if(type === "bar" || type === "column" || type === "stacked"){
      chartBody += '<c:gapWidth val="150"/>' + (stacked ? '<c:overlap val="100"/>' : "");
    }
    if(type !== "pie") chartBody += '<c:axId val="' + catAxis + '"/><c:axId val="' + valAxis + '"/>';
    chartBody += "</c:" + tag + ">";

    let axes = "";
    if(type !== "pie"){
      axes = '<c:catAx><c:axId val="' + catAxis + '"/><c:scaling><c:orientation val="minMax"/></c:scaling>' +
        '<c:delete val="0"/><c:axPos val="b"/><c:majorTickMark val="out"/><c:minorTickMark val="none"/>' +
        '<c:tickLblPos val="nextTo"/><c:crossAx val="' + valAxis + '"/><c:crosses val="autoZero"/></c:catAx>' +
        '<c:valAx><c:axId val="' + valAxis + '"/><c:scaling><c:orientation val="minMax"/></c:scaling>' +
        '<c:delete val="0"/><c:axPos val="l"/><c:majorGridlines/><c:majorTickMark val="out"/>' +
        '<c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="' + catAxis + '"/>' +
        '<c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>';
    }

    const title = String(spec.title || "").trim();
    const titleXml = title
      ? '<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>' + xmlEsc(title.slice(0, 100)) +
        "</a:t></a:r></a:p></c:rich></c:tx><c:overlay val=\"0\"/></c:title>"
      : "<c:autoTitleDeleted val=\"1\"/>";

    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" ' +
      'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      "<c:chart>" + titleXml + '<c:plotArea><c:layout/>' + chartBody + axes + "</c:plotArea>" +
      (type === "pie" ? '<c:legend><c:legendPos val="r"/></c:legend>' :
        (series.length > 1 ? '<c:legend><c:legendPos val="b"/></c:legend>' : "")) +
      '<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>' +
      (String(range || "").trim()
        ? '<c:extLst><c:ext uri="https://quartet.office/xlsx/chart">' +
          '<q:range xmlns:q="https://quartet.office/xlsx/chart">' + xmlEsc(range) + "</q:range></c:ext></c:extLst>"
        : "") +
      "</c:chartSpace>";
  }

  /* One anchor per chart, placed below the used data. Each anchor is 10 columns
     by 15 rows, close to the chart card's shape on screen. */
  function drawingXml(charts, startRow){
    const items = Array.isArray(charts) ? charts : [];
    const top = Math.max(1, Math.round(Number(startRow) || 40));
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" ' +
      'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' +
      items.map((ch, i) => {
        const from = top + i * 16;
        return '<xdr:twoCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>' +
          from + "</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>9</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>" +
          (from + 14) + "</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>" +
          '<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="' + (i + 2) +
          '" name="Chart ' + (i + 1) + '"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>' +
          '<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>' +
          '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">' +
          '<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" ' +
          'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId' +
          (i + 1) + '"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>';
      }).join("") + "</xdr:wsDr>";
  }

  return { render, dataUrl, PALETTE, fromChartXml, chartXml, drawingXml };
})();
