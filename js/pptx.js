/* A dependency-free PowerPoint writer.
   A .pptx is a stored ZIP of OOXML parts; this module assembles the smallest
   presentation PowerPoint opens: one master, one blank layout, a theme, the
   slides, their text boxes and any images. Slide geometry is stored in
   percentages by the editor and converted to EMU here (16:9, 13.333 x 7.5 in). */
(function(root){
  "use strict";

  const App = root.App || (root.App = {});
  const Vba = App.formats && App.formats.vba;

  const EMU_W = 12192000;
  const EMU_H = 6858000;
  const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
    'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';

  function esc(value){
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&apos;");
  }

  const hex = value => String(value || "000000").replace(/^#/, "").toUpperCase();
  const emu = (pct, total) => Math.round((Number(pct) || 0) / 100 * total);

  function groupProps(){
    return '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
      '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/>' +
      '<a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
  }

  function paragraph(text, opts){
    opts = opts || {};
    const size = opts.size || 1800;
    const color = hex(opts.color || "241F35");
    if(text === ""){
      return '<a:p><a:endParaRPr lang="en-US" sz="' + size + '"/></a:p>';
    }
    const pPr = '<a:pPr' + (opts.align ? ' algn="' + opts.align + '"' : '') +
      (opts.bullet ? ' marL="285750" indent="-285750"' : '') + '>' +
      (opts.bullet ? '<a:buFont typeface="Arial"/><a:buChar char="&#8226;"/>' : '<a:buNone/>') +
      '</a:pPr>';
    return '<a:p>' + pPr + '<a:r><a:rPr lang="en-US" sz="' + size + '"' +
      (opts.bold ? ' b="1"' : '') + (opts.italic ? ' i="1"' : '') + ' dirty="0"><a:solidFill><a:srgbClr val="' + color +
      '"/></a:solidFill>' + (opts.face ? '<a:latin typeface="' + esc(opts.face) + '"/>' : '') +
      '</a:rPr><a:t>' + esc(text) + '</a:t></a:r></a:p>';
  }

  function textBox(id, name, x, y, w, h, paras, anchor){
    return '<p:sp><p:nvSpPr><p:cNvPr id="' + id + '" name="' + esc(name) + '"/>' +
      '<p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>' +
      '<p:spPr><a:xfrm><a:off x="' + emu(x, EMU_W) + '" y="' + emu(y, EMU_H) + '"/>' +
      '<a:ext cx="' + emu(w, EMU_W) + '" cy="' + emu(h, EMU_H) + '"/></a:xfrm>' +
      '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></p:spPr>' +
      '<p:txBody><a:bodyPr wrap="square" anchor="' + (anchor || "t") + '"><a:normAutofit/></a:bodyPr>' +
      '<a:lstStyle/>' + paras + '</p:txBody></p:sp>';
  }

  function accentBar(accent){
    return '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Accent bar"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>' +
      '<p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + EMU_W + '" cy="' + emu(1.1, EMU_H) + '"/></a:xfrm>' +
      '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>' +
      '<a:solidFill><a:srgbClr val="' + hex(accent) + '"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr></p:sp>';
  }

  function picture(id, pic){
    return '<p:pic><p:nvPicPr><p:cNvPr id="' + id + '" name="' + esc(pic.name || "Picture") + '"/>' +
      '<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>' +
      '<p:blipFill><a:blip r:embed="' + pic.rid + '"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>' +
      '<p:spPr><a:xfrm><a:off x="' + emu(pic.x, EMU_W) + '" y="' + emu(pic.y, EMU_H) + '"/>' +
      '<a:ext cx="' + emu(pic.w, EMU_W) + '" cy="' + emu(pic.h, EMU_H) + '"/></a:xfrm>' +
      '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>';
  }

  function background(fill){
    return '<p:bg><p:bgPr><a:solidFill><a:srgbClr val="' + hex(fill) + '"/></a:solidFill>' +
      '<a:effectLst/></p:bgPr></p:bg>';
  }

  function readableOn(fill){
    const value = hex(fill);
    const rgb = [0, 2, 4].map(at => parseInt(value.slice(at, at + 2), 16) || 0);
    const lum = (rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722) / 255;
    return lum > .58 ? "241F35" : "FFFFFF";
  }

  /* A real DrawingML table, not a grid of text boxes, so PowerPoint can edit
     rows, columns and cells after the deck is exported. */
  function tableFrame(id, table, accent, ink){
    const rows = Math.max(1, table.rows || 1);
    const cols = Math.max(1, table.cols || 1);
    const cx = emu(table.w, EMU_W), cy = emu(table.h, EMU_H);
    const colW = Math.max(1, Math.round(cx / cols));
    const rowH = Math.max(1, Math.round(cy / rows));
    const headFill = hex(accent);
    const headInk = readableOn(accent);
    const bodyInk = hex(ink);
    const cells = [];
    for(let r = 0; r < rows; r++){
      const row = [];
      for(let c = 0; c < cols; c++){
        const header = !!table.header && r === 0;
        const text = String((table.cells[r] && table.cells[r][c]) || "");
        const runs = text.split(/\r?\n/).map((line, at) =>
          '<a:p><a:pPr' + (at ? ' indent="0"' : '') + '/><a:r><a:rPr lang="en-US" sz="1200"' +
          (header ? ' b="1"' : '') + ' dirty="0"><a:solidFill><a:srgbClr val="' +
          (header ? headInk : bodyInk) + '"/></a:solidFill></a:rPr><a:t>' + esc(line) +
          '</a:t></a:r></a:p>').join("");
        row.push('<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>' + (runs || '<a:p><a:endParaRPr lang="en-US"/></a:p>') +
          '</a:txBody><a:tcPr marL="45720" marR="45720" marT="22860" marB="22860" anchor="ctr">' +
          '<a:lnL w="6350"><a:solidFill><a:srgbClr val="' + bodyInk + '"/></a:solidFill></a:lnL>' +
          '<a:lnR w="6350"><a:solidFill><a:srgbClr val="' + bodyInk + '"/></a:solidFill></a:lnR>' +
          '<a:lnT w="6350"><a:solidFill><a:srgbClr val="' + bodyInk + '"/></a:solidFill></a:lnT>' +
          '<a:lnB w="6350"><a:solidFill><a:srgbClr val="' + bodyInk + '"/></a:solidFill></a:lnB>' +
          '<a:solidFill><a:srgbClr val="' + (header ? headFill : "FFFFFF") + '"/></a:solidFill>' +
          '</a:tcPr></a:tc>');
      }
      cells.push('<a:tr h="' + rowH + '">' + row.join("") + '</a:tr>');
    }
    return '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="' + id + '" name="Table"/>' +
      '<p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/>' +
      '</p:nvGraphicFramePr><p:xfrm><a:off x="' + emu(table.x, EMU_W) + '" y="' + emu(table.y, EMU_H) +
      '"/><a:ext cx="' + cx + '" cy="' + cy + '"/></p:xfrm><a:graphic>' +
      '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">' +
      '<a:tbl><a:tblPr firstRow="1" bandRow="1"/><a:tblGrid>' +
      Array(cols).fill('<a:gridCol w="' + colW + '"/>').join("") + '</a:tblGrid>' +
      cells.join("") + '</a:tbl></a:graphicData></a:graphic></p:graphicFrame>';
  }

  /* Transition and element-build timing. The editor supports a deck-wide fade
     or push and four entrance effects; anything else is simply left out. */
  function transitionXml(kind){
    if(kind === "fade") return '<p:transition spd="med"><p:fade/></p:transition>';
    if(kind === "slide") return '<p:transition spd="med"><p:push dir="l"/></p:transition>';
    return "";
  }

  const BUILD_FX = {
    fade: { preset: 10, filter: "fade" },
    rise: { preset: 22, filter: "wipe(up)" },
    zoom: { preset: 53, filter: "zoom(in)" }
  };

  function timingXml(builds){
    if(!builds.length) return "";
    let id = 2;
    const clickGroups = builds.map(step => {
      const effect = BUILD_FX[step.fx] || BUILD_FX.fade;
      const outer = ++id, inner = ++id, effectId = ++id, set = ++id, anim = ++id;
      return '<p:par><p:cTn id="' + outer + '" fill="hold"><p:stCondLst><p:cond delay="indefinite"/>' +
        '</p:stCondLst><p:childTnLst><p:par><p:cTn id="' + inner + '" fill="hold">' +
        '<p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>' +
        '<p:par><p:cTn id="' + effectId + '" presetID="' + effect.preset + '" presetClass="entr" ' +
        'presetSubtype="0" fill="hold" grpId="0" nodeType="clickEffect">' +
        '<p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>' +
        '<p:set><p:cBhvr><p:cTn id="' + set + '" dur="1" fill="hold">' +
        '<p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn>' +
        '<p:tgtEl><p:spTgt spid="' + step.shape + '"/></p:tgtEl>' +
        '<p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr>' +
        '<p:to><p:strVal val="visible"/></p:to></p:set>' +
        '<p:animEffect transition="in" filter="' + effect.filter + '">' +
        '<p:cBhvr><p:cTn id="' + anim + '" dur="500"/>' +
        '<p:tgtEl><p:spTgt spid="' + step.shape + '"/></p:tgtEl></p:cBhvr></p:animEffect>' +
        '</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>' +
        '</p:childTnLst></p:cTn></p:par>';
    }).join("");
    return '<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot">' +
      '<p:childTnLst><p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq">' +
      '<p:childTnLst>' + clickGroups + '</p:childTnLst></p:cTn>' +
      '<p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst>' +
      '<p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst>' +
      '</p:seq></p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>';
  }

  function bodyLines(text){
    return String(text || "").split(/\r?\n/).map(line =>
      line.replace(/\u00a0/g, " ").replace(/^\s*[\u2022\u00b7\-]\s+/, "").trim());
  }

  function paragraphRuns(lines, opts){
    if(!lines.length) return paragraph("", opts);
    return lines.map((line, i) => paragraph(line, Object.assign({}, opts, {
      bullet: !!opts.bullet && i > 0 && line !== ""
    }))).join("");
  }

  /* ------------------------------------------------------------ images */

  function directImage(src){
    const m = /^data:image\/([a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(String(src || ""));
    if(!m) return null;
    const type = m[1].toLowerCase().replace("svg+xml", "svg");
    if(!/^(png|jpeg|jpg|gif)$/.test(type)) return { convert: true, src: src };
    try {
      const binary = atob(m[2].replace(/\s/g, ""));
      const bytes = new Uint8Array(binary.length);
      for(let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return { type: type === "jpg" ? "jpeg" : type, bytes: bytes };
    } catch(e){ return null; }
  }

  /* PowerPoint understands PNG/JPEG/GIF. Anything else (SVG charts, WebP
     photos) is drawn to a canvas once and stored as PNG. */
  function toPng(src){
    return new Promise(resolve => {
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement("canvas");
          canvas.width = img.naturalWidth || img.width || 1;
          canvas.height = img.naturalHeight || img.height || 1;
          canvas.getContext("2d").drawImage(img, 0, 0);
          canvas.toBlob(blob => {
            if(!blob){ resolve(null); return; }
            blob.arrayBuffer().then(buf => resolve({ type: "png", bytes: new Uint8Array(buf) }))
              .catch(() => resolve(null));
          }, "image/png");
        } catch(e){ resolve(null); }
      };
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  function imagePart(src){
    const direct = directImage(src);
    if(!direct) return Promise.resolve(null);
    if(direct.convert) return toPng(direct.src);
    return Promise.resolve(direct);
  }

  /* ------------------------------------------------------------ parts */

  function themeXml(colours){
    const clr = colours.map((value, i) =>
      '<a:' + ["dk1", "lt1", "dk2", "lt2", "accent1", "accent2", "accent3", "accent4",
        "accent5", "accent6", "hlink", "folHlink"][i] + '><a:srgbClr val="' + hex(value) +
      '"/></a:' + ["dk1", "lt1", "dk2", "lt2", "accent1", "accent2", "accent3", "accent4",
        "accent5", "accent6", "hlink", "folHlink"][i] + '>').join("");
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Quartet">' +
      '<a:themeElements><a:clrScheme name="Quartet">' + clr + '</a:clrScheme>' +
      '<a:fontScheme name="Quartet"><a:majorFont><a:latin typeface="Georgia"/><a:ea typeface=""/>' +
      '<a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Segoe UI"/>' +
      '<a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>' +
      '<a:fmtScheme name="Quartet">' +
      '<a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill>' +
      '<a:solidFill><a:schemeClr val="phClr"><a:tint val="50000"/></a:schemeClr></a:solidFill>' +
      '<a:solidFill><a:schemeClr val="phClr"><a:shade val="80000"/></a:schemeClr></a:solidFill></a:fillStyleLst>' +
      '<a:lnStyleLst>' +
      '<a:ln w="6350" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill>' +
      '<a:prstDash val="solid"/><a:miter lim="800000"/></a:ln>' +
      '<a:ln w="12700" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill>' +
      '<a:prstDash val="solid"/><a:miter lim="800000"/></a:ln>' +
      '<a:ln w="19050" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill>' +
      '<a:prstDash val="solid"/><a:miter lim="800000"/></a:ln></a:lnStyleLst>' +
      '<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle>' +
      '<a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>' +
      '<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill>' +
      '<a:solidFill><a:schemeClr val="phClr"><a:tint val="95000"/></a:schemeClr></a:solidFill>' +
      '<a:solidFill><a:schemeClr val="phClr"><a:shade val="90000"/></a:schemeClr></a:solidFill></a:bgFillStyleLst>' +
      '</a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>';
  }

  function masterXml(){
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<p:sldMaster ' + NS + '><p:cSld><p:spTree>' + groupProps() + '</p:spTree></p:cSld>' +
      '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" ' +
      'accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" ' +
      'hlink="hlink" folHlink="folHlink"/>' +
      '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>';
  }

  function layoutXml(){
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<p:sldLayout ' + NS + ' type="blank" preserve="1">' +
      '<p:cSld name="Blank"><p:spTree>' + groupProps() + '</p:spTree></p:cSld>' +
      '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>';
  }

  function rels(list){
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      list.map(r => '<Relationship Id="' + r.id + '" Type="' + r.type + '" Target="' + r.target + '"/>').join("") +
      '</Relationships>';
  }

  const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";

  function slideXml(s, n, total, opts, pics){
    const theme = opts.theme || {};
    const master = (opts.masters && opts.masters[n - 1]) || opts.master || {};
    const ink = hex(master.ink || theme.ink || "#241F35");
    const accent = hex(opts.accent || "#C43E1C");
    const face = master.font === "serif" ? "Georgia" : master.font === "mono" ? "Consolas" : "";
    const titleFactor = (Number(master.title) || 100) / 100;
    const bodyFactor = (Number(master.body) || 100) / 100;
    const layout = s.layout || "content";
    const freeText = Array.isArray(s.texts) && s.texts.length > 0;
    const titleSize = Math.round((layout === "section" ? 4000 : layout === "title" ? 3600 : 3000) * titleFactor);
    const bodySize = Math.round(1800 * bodyFactor);
    const shapes = freeText ? [] : [accentBar(accent)];
    const buildShapes = {};
    let id = 3;

    if(freeText){
      s.texts.forEach(box => {
        const text = plain(box.html || box.text || "").replace(/\u00a0/g, " ");
        if(!text.trim()) return;
        const size = Math.max(100, Math.round((Number(box.size) || 1.5) / 100 * 540 * 100));
        const color = hex(box.color || "1A1A1A");
        const align = box.align === "center" ? "ctr" : box.align === "right" ? "r" : undefined;
        const paras = text.split(/\r?\n/).map(line => paragraph(line, {
          size: size, color: color, bold: !!box.bold, italic: !!box.italic,
          align: align, face: box.font || ""
        })).join("");
        shapes.push(textBox(id++, "Text " + id, box.x, box.y, box.w, box.h, paras));
      });
    }

    if(layout !== "blank" && !freeText){
      const titleY = layout === "title" ? 30 : layout === "section" ? 34 : 7;
      const titleH = layout === "title" ? 20 : layout === "section" ? 18 : 17;
      const bodyY = layout === "title" ? 54 : layout === "section" ? 56 : 27;
      const bodyH = layout === "title" ? 30 : layout === "section" ? 22 : 62;
      const hasChart = !!pics.chart;
      const bodyW = hasChart ? 50 : 90;

      buildShapes.title = id;
      shapes.push(textBox(id++, "Title", 5, titleY, 90, titleH,
        paragraph(String(s.title || "").replace(/\u00a0/g, " "), {
          size: titleSize, bold: true, color: ink, face: face,
          align: layout === "title" || layout === "section" ? "ctr" : undefined
        }), layout === "title" ? "ctr" : "t"));

      const lines = bodyLines(s.body);
      if(lines.length && (lines[0] !== "" || lines.length > 1)){
        buildShapes.body = id;
        shapes.push(textBox(id++, "Body", 5, bodyY, bodyW, bodyH,
          paragraphRuns(lines, { size: bodySize, color: ink, face: face, bullet: true })));
      }
    }

    (s.tables || []).forEach(table => {
      shapes.push(tableFrame(id++, table, accent, ink));
    });

    pics.free.concat(pics.chart ? [pics.chart] : []).forEach(pic => {
      if(pic.buildKey) buildShapes[pic.buildKey] = id;
      shapes.push(picture(id++, pic));
    });

    if(opts.numbers){
      shapes.push(textBox(id++, "Slide number", 86, 93, 10, 5,
        paragraph(n + " / " + total, { size: 1000, color: ink, align: "r" })));
    }

    const order = ["title", "body", "img"].concat((s.images || []).map(im => im.id));
    const builds = order.filter(key => s.builds && s.builds[key] && buildShapes[key])
      .map(key => ({ shape: buildShapes[key], fx: s.builds[key] }));

    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<p:sld ' + NS + '><p:cSld>' + background(master.bg || theme.bg || "#FFFFFF") +
      '<p:spTree>' + groupProps() + shapes.join("") + '</p:spTree></p:cSld>' +
      '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>' +
      transitionXml(opts.transition) + timingXml(builds) + '</p:sld>';
  }

  async function build(deck, options){
    options = options || {};
    const slides = (deck && deck.slides) || [];
    const media = [];
    const prepared = [];

    for(let i = 0; i < slides.length; i++){
      const s = slides[i];
      const free = [];
      const sources = (s.images || []).map(im => ({ src: im.src, x: im.x, y: im.y, w: im.w, h: im.h, buildKey: im.id }));
      const chart = s.img ? { src: s.img, x: 54, y: 28, w: 42, h: 46, chart: true, buildKey: "img" } : null;
      if(chart) sources.push(chart);

      for(const source of sources){
        const part = await imagePart(source.src);
        if(!part) continue;
        const ext = part.type === "jpeg" ? "jpg" : part.type;
        media.push({ name: "ppt/media/image" + (media.length + 1) + "." + ext, data: part.bytes });
        const pic = {
          rid: "rId" + (media.length + 1),
          x: source.x, y: source.y, w: source.w, h: source.h,
          name: source.chart ? "Chart" : "Picture",
          buildKey: source.buildKey
        };
        if(source.chart) chart.resolved = pic;
        else free.push(pic);
      }
      prepared.push({ slide: s, free, chart: chart && chart.resolved });
    }

    const files = [];
    const slideOverrides = slides.map((s, i) =>
      '<Override PartName="/ppt/slides/slide' + (i + 1) +
      '.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>').join("");

    files.push({
      name: "[Content_Types].xml",
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Default Extension="png" ContentType="image/png"/>' +
        '<Default Extension="jpg" ContentType="image/jpeg"/>' +
        '<Default Extension="jpeg" ContentType="image/jpeg"/>' +
        '<Default Extension="gif" ContentType="image/gif"/>' +
        '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>' +
        '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>' +
        '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>' +
        '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>' +
        '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
        '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
        slideOverrides + '</Types>'
    });

    files.push({
      name: "_rels/.rels",
      data: rels([
        { id: "rId1", type: REL + "officeDocument", target: "ppt/presentation.xml" },
        { id: "rId2", type: "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", target: "docProps/core.xml" },
        { id: "rId3", type: REL + "extended-properties", target: "docProps/app.xml" }
      ])
    });

    const now = new Date().toISOString();
    files.push({
      name: "docProps/core.xml",
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
        'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ' +
        'xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
        '<dc:title>' + esc(options.name || "Quartet deck") + '</dc:title>' +
        '<dc:creator>Quartet Office</dc:creator><cp:lastModifiedBy>Quartet Office</cp:lastModifiedBy>' +
        '<dcterms:created xsi:type="dcterms:W3CDTF">' + now + '</dcterms:created>' +
        '<dcterms:modified xsi:type="dcterms:W3CDTF">' + now + '</dcterms:modified>' +
        '</cp:coreProperties>'
    });

    files.push({
      name: "docProps/app.xml",
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" ' +
        'xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">' +
        '<Application>Quartet Office</Application><PresentationFormat>Widescreen</PresentationFormat>' +
        '<Slides>' + slides.length + '</Slides><Notes>0</Notes><HiddenSlides>0</HiddenSlides>' +
        '<Company></Company><AppVersion>2.3</AppVersion></Properties>'
    });

    const presentationRels = [{ id: "rId1", type: REL + "slideMaster", target: "slideMasters/slideMaster1.xml" }]
      .concat(slides.map((s, i) => ({
        id: "rId" + (i + 2), type: REL + "slide", target: "slides/slide" + (i + 1) + ".xml"
      })));

    files.push({
      name: "ppt/presentation.xml",
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<p:presentation ' + NS + ' saveSubsetFonts="1">' +
        '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>' +
        '<p:sldIdLst>' + slides.map((s, i) =>
          '<p:sldId id="' + (256 + i) + '" r:id="rId' + (i + 2) + '"/>').join("") + '</p:sldIdLst>' +
        '<p:sldSz cx="' + EMU_W + '" cy="' + EMU_H + '"/><p:notesSz cx="6858000" cy="9144000"/>' +
        '</p:presentation>'
    });

    files.push({ name: "ppt/_rels/presentation.xml.rels", data: rels(presentationRels) });
    files.push({ name: "ppt/theme/theme1.xml", data: themeXml([
      "#1A1526", "#FFFFFF", "#40354F", options.theme && options.theme.bg || "#FFFDF8",
      options.accent || "#C43E1C", "#2B579A", "#217346", "#5B5FC7", "#7B2D8E", "#1F2937",
      options.accent || "#C43E1C", "#7A5CBF"
    ]) });
    files.push({ name: "ppt/slideMasters/slideMaster1.xml", data: masterXml() });
    files.push({
      name: "ppt/slideMasters/_rels/slideMaster1.xml.rels",
      data: rels([
        { id: "rId1", type: REL + "slideLayout", target: "../slideLayouts/slideLayout1.xml" },
        { id: "rId2", type: REL + "theme", target: "../theme/theme1.xml" }
      ])
    });
    files.push({ name: "ppt/slideLayouts/slideLayout1.xml", data: layoutXml() });
    files.push({
      name: "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
      data: rels([{ id: "rId1", type: REL + "slideMaster", target: "../slideMasters/slideMaster1.xml" }])
    });

    prepared.forEach((entry, i) => {
      files.push({
        name: "ppt/slides/slide" + (i + 1) + ".xml",
        data: slideXml(entry.slide, i + 1, slides.length, options, entry)
      });
      const pics = entry.free.concat(entry.chart ? [entry.chart] : []);
      if(pics.length){
        files.push({
          name: "ppt/slides/_rels/slide" + (i + 1) + ".xml.rels",
          data: rels([{ id: "rId1", type: REL + "slideLayout", target: "../slideLayouts/slideLayout1.xml" }]
            .concat(pics.map(pic => ({
              id: pic.rid, type: REL + "image", target: "../media/" + media[+pic.rid.slice(3) - 2].name.split("/").pop()
            }))))
        });
      }
    });

    files.push.apply(files, media);
    /* A deck that came in with a VBA project goes back out as a .pptm with the
       same opaque bytes. Macro-free decks keep the plain .pptx package. */
    const out = Vba && Vba.attach ? Vba.attach(files, "deck", options.vba || (deck && deck.vba)) : { files: files };
    return App.Zip.build(out.files);
  }

  /* ------------------------------------------------------------ reading */

  /* Read the parts of an existing .pptx into this editor's deck shape. This is
     structural, not a converter: text runs, pictures and their geometry, the
     slide background and a best guess at the accent colour. Masters, layouts,
     themes and effects are not imported. */

  function parseXml(text){
    if(!text) return null;
    try {
      const doc = new DOMParser().parseFromString(String(text), "application/xml");
      return doc && !doc.getElementsByTagName("parsererror").length ? doc : null;
    } catch(e){ return null; }
  }

  function tags(root, name){
    return root ? Array.prototype.slice.call(root.getElementsByTagName(name)) : [];
  }

  function attr(node, name){
    return node && node.getAttribute ? String(node.getAttribute(name) || "") : "";
  }

  function relMap(xml){
    const doc = parseXml(xml);
    const out = {};
    tags(doc, "Relationship").forEach(r => {
      const id = attr(r, "Id"), target = attr(r, "Target");
      if(id && target) out[id] = target;
    });
    return out;
  }

  function resolvePath(base, target){
    if(/^\//.test(target)) return target.replace(/^\/+/, "");
    const segs = base.split("/");
    segs.pop();
    String(target).split("/").forEach(seg => {
      if(seg === "..") segs.pop();
      else if(seg && seg !== ".") segs.push(seg);
    });
    return segs.join("/");
  }

  function relsPath(part){
    const at = part.lastIndexOf("/");
    return part.slice(0, at) + "/_rels/" + part.slice(at + 1) + ".rels";
  }

  function plain(html){
    return String(html || "").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "")
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'").replace(/&amp;/g, "&");
  }

  function childElements(node){
    return node ? Array.prototype.slice.call(node.childNodes).filter(child => child.nodeType === 1) : [];
  }

  function colourOf(node, theme){
    if(!node) return "";
    const srgb = tags(node, "a:srgbClr")[0];
    if(srgb && attr(srgb, "val")) return "#" + attr(srgb, "val");
    const scheme = tags(node, "a:schemeClr")[0];
    if(scheme){
      const value = attr(scheme, "val");
      const mapped = (theme.clrMap && theme.clrMap[value]) || value;
      if(theme.colors[mapped]) return "#" + theme.colors[mapped];
      if(theme.colors[value]) return "#" + theme.colors[value];
    }
    const sys = tags(node, "a:sysClr")[0];
    if(sys && attr(sys, "lastClr")) return "#" + attr(sys, "lastClr");
    return "";
  }

  function fontKind(face){
    const value = String(face || "");
    if(/georgia|times|cambria|garamond|book antiqua|serif/i.test(value)) return "serif";
    if(/consolas|courier|mono/i.test(value)) return "mono";
    return value ? "sans" : "";
  }

  /* Colours and fonts live in the theme, and the master maps bg1/tx1 onto
     lt1/dk1. Both are needed before a slide fill or a run colour means much. */
  function readTheme(parts){
    const out = { colors: {}, clrMap: {}, major: "", minor: "", masterBg: "", masterInk: "", font: "" };
    const masterPath = Object.keys(parts).filter(name => /^ppt\/slideMasters\/slideMaster\d+\.xml$/i.test(name))[0];
    const masterDoc = parseXml(masterPath ? parts[masterPath] : "");
    const masterRels = masterPath ? relMap(parts[relsPath(masterPath)]) : {};
    let themePath = Object.keys(masterRels).map(id => masterRels[id])
      .filter(target => /theme\//i.test(target)).map(target => resolvePath(masterPath, target))[0];
    if(!themePath) themePath = Object.keys(parts).filter(name => /^ppt\/theme\/.*\.xml$/i.test(name))[0];
    const themeDoc = parseXml(themePath ? parts[themePath] : "");

    const scheme = tags(themeDoc, "a:clrScheme")[0];
    childElements(scheme).forEach(slot => {
      const srgb = tags(slot, "a:srgbClr")[0];
      const sys = tags(slot, "a:sysClr")[0];
      const value = srgb ? attr(srgb, "val") : sys ? attr(sys, "lastClr") : "";
      if(/^[0-9a-f]{6}$/i.test(value)) out.colors[slot.localName] = value.toUpperCase();
    });

    const mapNode = tags(masterDoc, "p:clrMap")[0];
    ["bg1", "tx1", "bg2", "tx2", "accent1", "accent2", "accent3", "accent4",
      "accent5", "accent6", "hlink", "folHlink"].forEach(key => {
      const value = attr(mapNode, key);
      if(value) out.clrMap[key] = value;
    });

    const fonts = tags(themeDoc, "a:fontScheme")[0];
    const major = tags(fonts, "a:majorFont")[0], minor = tags(fonts, "a:minorFont")[0];
    out.major = attr(tags(major, "a:latin")[0], "typeface");
    out.minor = attr(tags(minor, "a:latin")[0], "typeface");
    out.font = fontKind(out.minor || out.major);

    const masterBg = tags(masterDoc, "p:bg")[0];
    out.masterBg = colourOf(masterBg, out) || (out.colors.lt1 ? "#" + out.colors.lt1 : "");
    const masterTx = tags(masterDoc, "p:txStyles")[0];
    out.masterInk = colourOf(masterTx, out) ||
      (out.colors[out.clrMap.tx1] ? "#" + out.colors[out.clrMap.tx1] : "") ||
      (out.colors.dk1 ? "#" + out.colors.dk1 : "");
    return out;
  }

  function shapeText(sp, theme){
    const lines = [];
    let maxSize = 0;
    let centered = false;
    tags(sp, "a:p").forEach(p => {
      const pPr = tags(p, "a:pPr")[0];
      const bullet = !!tags(pPr, "a:buChar").length || !!tags(pPr, "a:buAutoNum").length;
      if(attr(pPr, "algn") === "ctr") centered = true;
      let html = "";
      let empty = true;
      tags(p, "a:r").forEach(r => {
        const t = tags(r, "a:t")[0];
        if(!t) return;
        const text = t.textContent || "";
        if(!text) return;
        empty = false;
        const rPr = tags(r, "a:rPr")[0];
        const size = Number(attr(rPr, "sz")) || 0;
        if(size > maxSize) maxSize = size;
        let piece = esc(text);
        if(attr(rPr, "b") === "1") piece = "<b>" + piece + "</b>";
        if(attr(rPr, "i") === "1") piece = "<i>" + piece + "</i>";
        const u = attr(rPr, "u");
        if(u && u !== "none") piece = "<u>" + piece + "</u>";
        const runColour = colourOf(tags(rPr, "a:solidFill")[0], theme);
        if(runColour) piece = '<span style="color:' + runColour + '">' + piece + "</span>";
        html += piece;
      });
      if(!empty) lines.push((bullet ? "\u2022 " : "") + html);
    });
    return { html: lines.join("<br>"), text: lines.map(plain).join("\n"), maxSize, centered };
  }

  function rawXfrm(node){
    /* A group contains child shapes with their own p:spPr; search only direct
       children so the group's own xfrm is the one that is read. */
    const spPr = (childElements(node).filter(child => child.localName === "spPr")[0]) ||
      (childElements(node).filter(child => child.localName === "grpSpPr")[0]);
    const xfrm = spPr ? (childElements(spPr).filter(child => child.localName === "xfrm")[0]) : null;
    if(!xfrm) return null;
    const off = tags(xfrm, "a:off")[0], ext = tags(xfrm, "a:ext")[0];
    const chOff = tags(xfrm, "a:chOff")[0], chExt = tags(xfrm, "a:chExt")[0];
    return {
      x: Number(attr(off, "x")) || 0,
      y: Number(attr(off, "y")) || 0,
      w: Number(attr(ext, "cx")) || 0,
      h: Number(attr(ext, "cy")) || 0,
      cx: Number(attr(chOff, "x")) || 0,
      cy: Number(attr(chOff, "y")) || 0,
      cw: Number(attr(chExt, "cx")) || 0,
      ch: Number(attr(chExt, "cy")) || 0
    };
  }

  function mapXfrm(xf, group){
    if(!xf || !group) return xf;
    const sx = group.cw ? group.w / group.cw : 1;
    const sy = group.ch ? group.h / group.ch : 1;
    return {
      x: group.x + (xf.x - group.cx) * sx,
      y: group.y + (xf.y - group.cy) * sy,
      w: xf.w * sx,
      h: xf.h * sy
    };
  }

  /* Walk the shape tree so a child of a group is placed in its group's
     coordinate space, then transformed into slide coordinates. */
  function leaves(doc){
    const out = [];
    const tree = tags(doc, "p:spTree")[0];
    function walk(container, group){
      childElements(container).forEach(node => {
        if(node.localName === "sp" || node.localName === "pic"){
          out.push({ node: node, xf: mapXfrm(rawXfrm(node), group) });
        } else if(node.localName === "grpSp"){
          const raw = rawXfrm(node);
          if(!raw) return;
          const outer = mapXfrm(raw, group);
          walk(node, { x: outer.x, y: outer.y, w: outer.w, h: outer.h,
            cx: raw.cx, cy: raw.cy, cw: raw.cw, ch: raw.ch });
        }
      });
    }
    walk(tree, null);
    return out;
  }

  function read(parts, media){
    parts = parts || {};
    media = media || {};
    const pres = parseXml(parts["ppt/presentation.xml"]);
    if(!pres) return { slides: [] };

    const sizeNode = tags(pres, "p:sldSz")[0];
    const cx = Number(attr(sizeNode, "cx")) || EMU_W;
    const cy = Number(attr(sizeNode, "cy")) || EMU_H;
    const presRels = relMap(parts["ppt/_rels/presentation.xml.rels"]);
    let paths = tags(pres, "p:sldId")
      .map(node => presRels[attr(node, "r:id")])
      .filter(Boolean)
      .map(target => resolvePath("ppt/presentation.xml", target));
    if(!paths.length){
      paths = Object.keys(parts).filter(name => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
        .sort((a, b) => (parseInt(a.replace(/\D+/g, ""), 10) || 0) - (parseInt(b.replace(/\D+/g, ""), 10) || 0));
    }

    const theme = readTheme(parts);
    const slides = [];
    const colourCounts = {};
    const layouts = {};
    let numbers = false;
    let background = "";

    function layoutName(doc){
      const layout = tags(doc, "p:sldLayout")[0];
      const name = attr(tags(doc, "p:cSld")[0], "name");
      const type = attr(layout, "type");
      if(type === "blank" || /blank/i.test(name)) return "blank";
      if(type === "title" || /title slide|title layout/i.test(name)) return "title";
      if(type === "secHead" || /section/i.test(name)) return "section";
      return "content";
    }

    paths.forEach((path, index) => {
      const doc = parseXml(parts[path]);
      if(!doc) return;
      const rels = relMap(parts[relsPath(path)]);
      const layoutTarget = Object.keys(rels).map(id => rels[id]).filter(target => /slideLayouts\//i.test(target))[0];
      const layoutPath = layoutTarget ? resolvePath(path, layoutTarget) : "";
      const layoutDoc = parseXml(layoutPath ? parts[layoutPath] : "");
      const name = layoutName(layoutDoc) || "content";
      const slideBg = colourOf(tags(doc, "p:bg")[0], theme) ||
        colourOf(tags(layoutDoc, "p:bg")[0], theme) || theme.masterBg;
      if(!background && slideBg) background = slideBg;
      if(tags(doc, "p:ph").some(ph => attr(ph, "type") === "sldNum")) numbers = true;

      const leavesHere = leaves(doc);
      const shapes = leavesHere.filter(leaf => leaf.node.localName === "sp").map(leaf => {
        const sp = leaf.node;
        const body = tags(sp, "p:txBody")[0];
        if(!body) return null;
        const info = shapeText(sp, theme);
        if(!info.text.trim()) return null;
        const shapeName = attr(tags(sp, "p:cNvPr")[0], "name");
        /* Quartet writes its slide number as a plain text box, so recognise it
           and keep it out of the body on a round trip. */
        if(/slide number/i.test(shapeName) && /^\d+\s*\/\s*\d+$/.test(info.text.trim())){
          numbers = true;
          return null;
        }
        const fill = colourOf(tags(sp, "a:solidFill")[0], theme);
        if(fill && /^#[0-9a-f]{6}$/i.test(fill)){
          const val = fill.slice(1).toUpperCase();
          const r = parseInt(val.slice(0, 2), 16), g = parseInt(val.slice(2, 4), 16), b = parseInt(val.slice(4, 6), 16);
          const loud = Math.max(r, g, b) - Math.min(r, g, b);
          if(loud >= 28 && Math.max(r, g, b) >= 40 && Math.min(r, g, b) <= 225){
            colourCounts[val] = (colourCounts[val] || 0) + 1;
          }
        }
        return {
          name: shapeName,
          html: info.html, text: info.text, maxSize: info.maxSize, centered: info.centered,
          x: leaf.xf ? leaf.xf.x : 0, y: leaf.xf ? leaf.xf.y : 0,
          w: leaf.xf ? leaf.xf.w : 0, h: leaf.xf ? leaf.xf.h : 0
        };
      }).filter(Boolean);

      let titleIndex = -1;
      const named = shapes.findIndex(shape => /title|heading/i.test(shape.name || ""));
      if(named >= 0) titleIndex = named;
      else if(shapes.length) {
        titleIndex = shapes.reduce((best, shape, at) =>
          shape.maxSize > shapes[best].maxSize ? at : best, 0);
      }

      const title = titleIndex >= 0 ? shapes[titleIndex] : null;
      const bodyShapes = shapes.filter((shape, at) => at !== titleIndex);
      const bodyHtml = bodyShapes.map(shape => shape.html).join("<br>");
      const bodyText = bodyShapes.map(shape => shape.text).join("\n");

      const images = leavesHere.filter(leaf => leaf.node.localName === "pic").map((leaf, at) => {
        const pic = leaf.node;
        const rid = attr(tags(pic, "a:blip")[0], "r:embed");
        const target = rid ? rels[rid] : "";
        const src = target ? media[resolvePath(path, target)] : "";
        if(!src || !leaf.xf) return null;
        const x = leaf.xf.x, y = leaf.xf.y, w = leaf.xf.w, h = leaf.xf.h;
        if(!w || !h) return null;
        return {
          id: "i" + index + "_" + at,
          src: src,
          x: Math.max(0, Math.min(100, x / cx * 100)),
          y: Math.max(0, Math.min(100, y / cy * 100)),
          w: Math.max(2, Math.min(100, w / cx * 100)),
          h: Math.max(2, Math.min(100, h / cy * 100))
        };
      }).filter(Boolean);

      let editorLayout = !shapes.length && !images.length ? "blank" : name;
      if(editorLayout === "blank" && (shapes.length || images.length)) editorLayout = "content";
      if(editorLayout === "content" && title && title.centered && !bodyShapes.length) editorLayout = "title";

      const layoutBg = slideBg || theme.masterBg;
      if(layoutBg && theme.masterBg && layoutBg.toLowerCase() !== theme.masterBg.toLowerCase()){
        layouts[editorLayout] = Object.assign({}, layouts[editorLayout] || {}, { bg: layoutBg });
      }

      slides.push({
        title: title ? title.text : "",
        titleHtml: title ? title.html : "",
        body: bodyText,
        bodyHtml: bodyHtml,
        images: images,
        layout: editorLayout,
        shapes: shapes.map(shape => ({ name: shape.name, x: shape.x, y: shape.y, w: shape.w, h: shape.h }))
      });
    });

    let accent = theme.colors.accent1 ? "#" + theme.colors.accent1.toLowerCase() : "";
    if(!accent){
      Object.keys(colourCounts).sort((a, b) => colourCounts[b] - colourCounts[a])
        .slice(0, 1).forEach(value => { accent = "#" + value.toLowerCase(); });
    }

    return {
      slides: slides,
      background: background || theme.masterBg,
      accent: accent,
      numbers: numbers,
      master: {
        bg: theme.masterBg || "",
        ink: theme.masterInk || "",
        font: theme.font || "",
        title: 100,
        body: 100
      },
      layouts: layouts
    };
  }

  App.pptx = { build: build, read: read };
  if(typeof module === "object" && module.exports) module.exports = App.pptx;
})(typeof window !== "undefined" ? window : globalThis);
