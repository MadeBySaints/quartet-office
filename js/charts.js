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

  return { render, dataUrl, PALETTE };
})();
