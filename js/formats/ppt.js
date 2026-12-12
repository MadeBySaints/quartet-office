(function(root){
  "use strict";

  /* PowerPoint 97-2003 (.ppt/.pps) stores a record tree in the
     "PowerPoint Document" stream. Slide containers carry the text and an
     OfficeArt drawing; the "Pictures" stream carries the raster images. This
     reader keeps title/body text, picture shapes with their slide geometry,
     the slide layout and the simple animation build order. Master shapes,
     themes, charts and metafiles are counted, never guessed. */

  const Cfb = (root && root.App && root.App.formats && root.App.formats.cfb) ||
    (typeof require === "function" ? require("./cfb.js") : null);
  const CP1252 = new TextDecoder("windows-1252");

  const MAX_IMAGES = 12;
  const IMAGE_BYTES = 2.5 * 1024 * 1024;
  const MAX_IMAGE_BYTES = 900 * 1024;

  function u16(bytes, at){ return bytes[at] | (bytes[at + 1] << 8); }
  function i16(bytes, at){ const v = u16(bytes, at); return v & 0x8000 ? v - 0x10000 : v; }
  function u32(bytes, at){
    return (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
  }
  function utf16(bytes, at, bytesLeft){
    const chars = Math.floor(bytesLeft / 2);
    let out = "";
    for(let i = 0; i < chars; i++){
      const code = u16(bytes, at + i * 2);
      if(!code) continue;
      out += String.fromCharCode(code);
    }
    return out;
  }
  function esc(value){
    return String(value || "").replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function labelOf(name){
    const label = String(name || "Imported deck").replace(/\.[a-z0-9]{1,10}$/i, "").trim();
    return (label || "Imported deck").slice(0, 80);
  }
  function clamp(value, low, high){ return Math.max(low, Math.min(high, value)); }

  const TEXT_CHARS = 4000;
  const TEXT_BYTES = 4008;
  const TEXT_HEADER = 3999;
  const SLIDE_LIST = 4080;
  const SLIDE_PERSIST = 1011;
  const SLIDE = 1006;
  const SLIDE_ATOM = 1007;
  const DOCUMENT_ATOM = 1001;
  const SHAPE = 0xF004;
  const SHAPE_FSP = 0xF00A;
  const SHAPE_FOPT = 0xF00B;
  const CHILD_ANCHOR = 0xF00F;
  const CLIENT_ANCHOR = 0xF010;
  const ANIMATION = 0x0FF1;
  const COLOR_SCHEME = 0x07F0;
  const PICTURE_FRAME = 75;

  function eachRecord(bytes, start, end, visit){
    let at = start;
    let guard = 0;
    while(at + 8 <= end && guard++ < 200000){
      const verInst = u16(bytes, at);
      const type = u16(bytes, at + 2);
      const length = u32(bytes, at + 4);
      const body = at + 8;
      if(body + length > end) break;
      const ver = verInst & 0xF;
      const instance = verInst >>> 4;
      if(visit(type, instance, ver, body, length) === false) return;
      if(ver === 0xF) eachRecord(bytes, body, body + length, visit);
      at = body + length;
    }
  }

  function directChildren(bytes, start, end, visit){
    let at = start;
    let guard = 0;
    while(at + 8 <= end && guard++ < 200000){
      const verInst = u16(bytes, at);
      const type = u16(bytes, at + 2);
      const length = u32(bytes, at + 4);
      const body = at + 8;
      if(body + length > end) break;
      visit(type, verInst >>> 4, verInst & 0xF, body, length);
      at = body + length;
    }
  }

  function textOfAtom(type, bytes, at, length){
    if(type === TEXT_CHARS) return utf16(bytes, at, length);
    if(type === TEXT_BYTES) return CP1252.decode(bytes.subarray(at, at + length));
    return "";
  }

  function cleanLines(text){
    return String(text || "").split(/[\r\u000b]/).map(line => line.replace(/[\u0000-\u0008\u000e-\u001f]/g, " ").trim())
      .filter(Boolean);
  }

  function pushSlide(out, current){
    if(!current) return;
    const title = cleanLines(current.title.join(" "));
    const body = cleanLines(current.body.join(" "));
    if(!title.length && !body.length) return;
    out.push({
      title: title.join(" "),
      titleHtml: title.map(esc).join("<br>"),
      body: body.join("\n"),
      bodyHtml: body.map(esc).join("<br>")
    });
  }

  function readSlideList(bytes, start, end){
    const out = [];
    let current = null;
    let role = 1;
    directChildren(bytes, start, end, (type, instance, ver, at, length) => {
      if(type === SLIDE_PERSIST){
        pushSlide(out, current);
        current = { title: [], body: [] };
        return;
      }
      if(type === TEXT_HEADER){
        role = instance;
        if(!current) current = { title: [], body: [] };
        else if(role === 0 && (current.title.length || current.body.length)){
          pushSlide(out, current);
          current = { title: [], body: [] };
        }
        return;
      }
      if(type === TEXT_CHARS || type === TEXT_BYTES){
        const text = textOfAtom(type, bytes, at, length);
        if(!current) current = { title: [], body: [] };
        if(role === 0) current.title.push(text);
        else if(role !== 2) current.body.push(text);
      }
    });
    pushSlide(out, current);
    return out;
  }

  /* Current producers (LibreOffice, PowerPoint 2003+) put the text in the
     Slide container's own shape tree, not only in a SlideListWithText index.
     Each TextHeaderAtom names the role of the atom after it, so title and body
     stay apart. */
  function slideTexts(bytes, start, end){
    const title = [];
    const body = [];
    let role = 1;
    eachRecord(bytes, start, end, (type, instance, ver, at, length) => {
      if(type === TEXT_HEADER){ role = instance; return; }
      if(type !== TEXT_CHARS && type !== TEXT_BYTES) return;
      const lines = cleanLines(textOfAtom(type, bytes, at, length));
      /* A producer may put the whole outline in one text atom whose header
         says "title". The first line is the title; the rest is body text. */
      if(role === 0){
        if(!title.length && lines.length){
          title.push(lines[0]);
          if(lines.length > 1) body.push.apply(body, lines.slice(1));
        } else {
          body.push.apply(body, lines);
        }
      } else if(role === 1){
        body.push.apply(body, lines);
      }
    });
    if(!title.length && body.length) title.push(body.shift());
    return { title, body };
  }

  /* ------------------------------------------------------------ images */

  function imageEnd(bytes, at, kind){
    if(kind === "png"){
      for(let i = at + 8; i + 8 <= bytes.length; i++){
        if(bytes[i] === 0x49 && bytes[i + 1] === 0x45 && bytes[i + 2] === 0x4E && bytes[i + 3] === 0x44){
          return Math.min(bytes.length, i + 8);
        }
      }
      return bytes.length;
    }
    if(kind === "jpg"){
      for(let i = at + 2; i + 1 < bytes.length; i++){
        if(bytes[i] === 0xFF && bytes[i + 1] === 0xD9) return i + 2;
      }
      return bytes.length;
    }
    if(kind === "bmp" && at + 6 <= bytes.length) return Math.min(bytes.length, at + u32(bytes, at + 2));
    return bytes.length;
  }

  /* The Pictures stream wraps each image in a BLIP/FBSE record. The exact
     record layout varies, but the image signature does not, so find each
     signature and keep the bytes up to its own terminator. */
  function scanImages(bytes){
    const out = [];
    if(!bytes) return out;
    for(let at = 0; at + 8 <= bytes.length && out.length < MAX_IMAGES; at++){
      let kind = "";
      if(bytes[at] === 0x89 && bytes[at + 1] === 0x50 && bytes[at + 2] === 0x4E && bytes[at + 3] === 0x47) kind = "png";
      else if(bytes[at] === 0xFF && bytes[at + 1] === 0xD8 && bytes[at + 2] === 0xFF) kind = "jpg";
      else if(bytes[at] === 0x47 && bytes[at + 1] === 0x49 && bytes[at + 2] === 0x46 && bytes[at + 3] === 0x38) kind = "gif";
      else if(bytes[at] === 0x42 && bytes[at + 1] === 0x4D) kind = "bmp";
      if(!kind) continue;
      const end = imageEnd(bytes, at, kind);
      const data = bytes.subarray(at, end);
      if(data.length > MAX_IMAGE_BYTES){ at = end - 1; continue; }
      out.push({ mime: kind === "jpg" ? "image/jpeg" : "image/" + kind, bytes: data });
      at = end - 1;
    }
    return out;
  }

  function base64(bytes){
    let out = "";
    const chunk = 0x8000;
    for(let at = 0; at < bytes.length; at += chunk){
      out += String.fromCharCode.apply(null, bytes.subarray(at, at + chunk));
    }
    return btoa(out);
  }

  function dataUrlOf(image){
    return "data:" + image.mime + ";base64," + base64(image.bytes);
  }

  /* ------------------------------------------------------------ layout */

  function slideSize(bytes){
    let size = { width: 5760, height: 4320 };
    eachRecord(bytes, 0, bytes.length, (type, instance, ver, body, length) => {
      if(type !== DOCUMENT_ATOM || length < 8) return;
      const width = u32(bytes, body);
      const height = u32(bytes, body + 4);
      if(width >= 0x240 && width <= 0x7E00 && height >= 0x240 && height <= 0x7E00){
        size = { width: width, height: height };
      }
      return false;
    });
    return size;
  }

  function hex(r, g, b){
    return "#" + [r, g, b].map(value => clamp(value, 0, 255).toString(16).padStart(2, "0")).join("");
  }

  /* The first ColorSchemeAtom belongs to the main master. Its first two
     entries are the background and the text colour. */
  function schemeOf(bytes){
    let out = null;
    eachRecord(bytes, 0, bytes.length, (type, instance, ver, body, length) => {
      if(type !== COLOR_SCHEME || length < 32 || out) return;
      out = { bg: hex(bytes[body], bytes[body + 1], bytes[body + 2]),
        ink: hex(bytes[body + 4], bytes[body + 5], bytes[body + 6]) };
      return false;
    });
    return out || { bg: "", ink: "" };
  }

  function slideGeom(bytes, start, end){
    let geom = -1;
    eachRecord(bytes, start, end, (type, instance, ver, body, length) => {
      if(type !== SLIDE_ATOM || length < 24) return;
      geom = u32(bytes, body);
      return false;
    });
    return { geom: geom };
  }

  function layoutOf(geom, title, body, images){
    if(!title && !body && images.length) return "blank";
    if(geom === 0 || geom === 2) return "title";
    if(geom === 3) return "blank";
    if(geom === 1) return "content";
    if(title && body) return "title";
    if(images.length && !title) return "blank";
    return "content";
  }

  /* ----------------------------------------------------------- pictures */

  function foptProperties(bytes, start, end){
    const props = {};
    for(let at = start; at + 6 <= end; at += 6){
      props[u16(bytes, at)] = u32(bytes, at + 4);
    }
    return props;
  }

  function boxFromAnchor(bytes, body, length, size, wide){
    let top, left, right, bottom;
    if(!wide && length >= 8){
      /* OfficeArtClientAnchor: four signed 16-bit master units. */
      top = i16(bytes, body);
      left = i16(bytes, body + 2);
      right = i16(bytes, body + 4);
      bottom = i16(bytes, body + 6);
    } else if(wide && length >= 16){
      /* OfficeArtChildAnchor: four signed 32-bit master units. */
      top = u32(bytes, body);
      left = u32(bytes, body + 4);
      right = u32(bytes, body + 8);
      bottom = u32(bytes, body + 12);
    } else {
      return null;
    }
    if(!isFinite(left) || !isFinite(top) || right <= left || bottom <= top) return null;
    if(size.width <= 0 || size.height <= 0) return null;
    return {
      x: clamp(left / size.width * 100, 0, 100),
      y: clamp(top / size.height * 100, 0, 100),
      w: clamp((right - left) / size.width * 100, 0.5, 100),
      h: clamp((bottom - top) / size.height * 100, 0.5, 100)
    };
  }

  function slidePictures(bytes, start, end, pictures, size, used){
    const out = [];
    let shapeCount = 0;
    eachRecord(bytes, start, end, (type, instance, ver, body, length) => {
      if(type !== SHAPE || ver !== 0xF) return;
      shapeCount++;
      let shapeType = 0, pib = 0;
      let anchor = null;
      directChildren(bytes, body, body + length, (child, childInstance, childVer, at, childLength) => {
        if(child === SHAPE_FSP){
          shapeType = childInstance;
        } else if(child === SHAPE_FOPT){
          const props = foptProperties(bytes, at, at + childLength);
          if(props[0x0104]) pib = props[0x0104];
        } else if(child === CLIENT_ANCHOR && childLength >= 8){
          anchor = boxFromAnchor(bytes, at, childLength, size, false);
        } else if(child === CHILD_ANCHOR && childLength >= 16 && !anchor){
          anchor = boxFromAnchor(bytes, at, childLength, size, true);
        }
      });
      if(shapeType !== PICTURE_FRAME && !pib) return;
      if(pib < 1 || pib > pictures.length){
        pib = 0;
        for(let i = 0; i < pictures.length; i++){
          if(!used[i]){ pib = i + 1; break; }
        }
      }
      if(!pib || used[pib - 1] || !pictures[pib - 1]) return;
      if(!anchor) return;
      used[pib - 1] = true;
      out.push(Object.assign({ id: "i" + shapeCount, src: dataUrlOf(pictures[pib - 1]) }, anchor));
    });
    return out;
  }

  /* ------------------------------------------------------------ builds */

  const EFFECTS = { 6: "fade", 11: "zoom", 7: "rise", 12: "rise", 10: "rise", 2: "fade", 0: "" };

  function animationAtoms(bytes, start, end){
    const out = [];
    eachRecord(bytes, start, end, (type, instance, ver, body, length) => {
      if(type !== ANIMATION || length < 28) return;
      const effect = EFFECTS[bytes[body + 21]] || "";
      if(!effect) return;
      out.push({ order: u16(bytes, body + 16), effect: effect });
    });
    return out.sort((a, b) => a.order - b.order);
  }

  function buildsFor(bytes, start, end, targets){
    const atoms = animationAtoms(bytes, start, end);
    const builds = {};
    atoms.forEach((atom, index) => {
      if(targets[index]) builds[targets[index]] = atom.effect;
    });
    return builds;
  }

  function targetsOf(title, body, images){
    const targets = [];
    if(title.length) targets.push("title");
    if(body.length) targets.push("body");
    images.forEach(image => targets.push(image.id));
    return targets;
  }

  /* ------------------------------------------------------------ reader */

  function readPpt(entries){
    const stream = entries && entries["PowerPoint Document"];
    if(!stream) throw new Error("That file has no PowerPoint document stream.");

    const pictures = scanImages(entries.Pictures);
    const used = {};
    const size = slideSize(stream);
    const scheme = schemeOf(stream);
    const counts = { shapes: 0, pictures: 0, layout: 0 };
    const slideRecords = [];

    eachRecord(stream, 0, stream.length, (type, instance, ver, at, length) => {
      if(type >= 0xF000 && type <= 0xF5FF) counts.shapes++;
      if(type >= 0xF018 && type <= 0xF117) counts.pictures++;
      if(type === SLIDE && ver === 0xF){
        const parts = slideTexts(stream, at, at + length);
        const geom = slideGeom(stream, at, at + length);
        const images = slidePictures(stream, at, at + length, pictures, size, used);
        if(!parts.title.length && !parts.body.length && !images.length) return;
        const builds = buildsFor(stream, at, at + length, targetsOf(parts.title, parts.body, images));
        slideRecords.push({ parts, geom: geom.geom, images, builds });
      }
    });

    const slides = [];
    if(slideRecords.length){
      slideRecords.forEach(record => {
        const parts = record.parts;
        slides.push({
          title: parts.title.join(" "),
          titleHtml: parts.title.map(esc).join("<br>"),
          body: parts.body.join("\n"),
          bodyHtml: parts.body.map(esc).join("<br>"),
          images: record.images,
          layout: layoutOf(record.geom, parts.title, parts.body, record.images),
          builds: record.builds
        });
      });
    } else {
      eachRecord(stream, 0, stream.length, (type, instance, ver, at, length) => {
        if(type === SLIDE_LIST && instance === 0 && ver === 0xF){
          readSlideList(stream, at, at + length).forEach(slide => slides.push(slide));
        }
      });
    }

    if(!slides.length) throw new Error("That PowerPoint file has no readable text slides.");

    if(entries.Pictures){
      pictures.forEach((image, index) => {
        if(!used[index]) counts.pictures++;
      });
      if(!pictures.length && entries.Pictures.length) counts.pictures = Math.max(1, counts.pictures);
    }

    return { slides, skipped: counts, pictures: pictures.length, background: scheme.bg };
  }

  function readContainer(bytes){
    const file = Cfb.parse(bytes);
    const entries = {};
    file.names().forEach(name => {
      const stream = file.stream(name);
      if(stream) entries[name] = stream;
    });
    return entries;
  }

  function importPpt(ctx){
    const A = root && root.App;
    /* A .ppt is not a ZIP, so the picker hands over raw bytes. Tests and a
       container-aware caller may pass the streams directly. */
    const entries = ctx.entries && ctx.entries["PowerPoint Document"] ? ctx.entries : readContainer(ctx.bytes);
    const parsed = readPpt(entries);
    const master = { bg: parsed.background || "", ink: "", font: "", title: 100, body: 100 };
    const meta = A.files.create("deck", labelOf(ctx.name), {
      accent: "#f2c35b",
      theme: "crown",
      index: 0,
      transition: "none",
      numbers: false,
      master: master,
      layouts: {},
      slides: parsed.slides.map(slide => ({
        title: slide.title || "",
        body: slide.body || "",
        titleHtml: slide.titleHtml || "",
        bodyHtml: slide.bodyHtml || "",
        notes: "",
        img: "",
        images: slide.images || [],
        layout: slide.layout || (slide.title && slide.body ? "title" : "content"),
        tables: [],
        builds: slide.builds || {}
      }))
    });
    A.apps.slides.open(meta.id);
    const dropped = [];
    if(parsed.skipped.pictures) dropped.push(parsed.skipped.pictures + (parsed.skipped.pictures === 1 ? " picture" : " pictures"));
    if(parsed.skipped.shapes) dropped.push("layout");
    const kept = [];
    const pictureCount = parsed.slides.reduce((n, slide) => n + (slide.images || []).length, 0);
    if(pictureCount) kept.push(pictureCount + (pictureCount === 1 ? " picture kept" : " pictures kept"));
    const buildCount = parsed.slides.reduce((n, slide) => n + Object.keys(slide.builds || {}).length, 0);
    if(buildCount) kept.push(buildCount + (buildCount === 1 ? " build kept" : " builds kept"));
    A.toast("Imported " + parsed.slides.length + (parsed.slides.length === 1 ? " slide" : " slides") +
      (kept.length ? " · " + kept.join(", ") : "") +
      (dropped.length ? " · " + dropped.join(", ") + " not kept" : ""));
    return meta;
  }

  const api = { read: readPpt, readContainer, readSlideList, scanImages, buildsFor };

  if(root && root.App && root.App.importers){
    root.App.importers.register({
      id: "legacy-powerpoint",
      app: "slides",
      label: "PowerPoint 97-2003 deck",
      exts: ["ppt", "pps"],
      run: importPpt
    });
  }
  if(root && root.App){
    root.App.formats = root.App.formats || {};
    root.App.formats.ppt = api;
  }
  if(typeof module === "object" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : null);
