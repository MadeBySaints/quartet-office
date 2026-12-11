(function(root){
  "use strict";

  /* EPUB is a ZIP with an XHTML book inside. The reader follows
     META-INF/container.xml to the OPF, reads the spine in order and hands back
     one editable chapter per document. Pictures become data URLs under the same
     budget the Docs editor uses, so an imported book can still be saved.
     Scripts, styles, fonts and DRM-protected books are refused or dropped. */

  const IMAGE_BYTES = 650 * 1024;
  const IMAGE_BUDGET = 3 * 1024 * 1024;
  const CHAPTER_BYTES = 4 * 1024 * 1024;
  const CHAPTERS = 200;
  const MIME = {
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif",
    bmp: "image/bmp", svg: "image/svg+xml", webp: "image/webp"
  };

  function toBytes(value){
    if(!value) return new Uint8Array(0);
    if(value instanceof Uint8Array) return value;
    if(typeof value === "string") return new TextEncoder().encode(value);
    if(typeof ArrayBuffer !== "undefined" && value instanceof ArrayBuffer) return new Uint8Array(value);
    if(ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    return new Uint8Array(0);
  }

  function textOf(value){
    const bytes = toBytes(value);
    if(bytes.length > 1 && bytes[0] === 0xFF && bytes[1] === 0xFE) return new TextDecoder("utf-16le").decode(bytes);
    if(bytes.length > 1 && bytes[0] === 0xFE && bytes[1] === 0xFF) return new TextDecoder("utf-16be").decode(bytes);
    return new TextDecoder("utf-8").decode(bytes);
  }

  function escapeHtml(value){
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function decodeEntities(value){
    return String(value == null ? "" : value)
      .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&#39;/gi, "'")
      .replace(/&#(\d+);/g, (match, code) => String.fromCharCode(Number(code)));
  }

  function attr(tag, name){
    const match = new RegExp("\\b" + name + "\\s*=\\s*(\"([^\"]*)\"|'([^']*)')", "i").exec(tag);
    return match ? decodeEntities(match[2] != null ? match[2] : match[3]) : "";
  }

  function clean(value){
    return decodeEntities(String(value || "").replace(/<[^>]*>/g, " "))
      .replace(/\s+/g, " ").trim().slice(0, 160);
  }

  function resolve(base, href){
    const value = decodeEntities(String(href || "")).replace(/#.*$/, "").trim();
    if(!value || /^[a-z][a-z0-9+.-]*:/i.test(value)) return "";
    const joined = value.charAt(0) === "/" ? value.slice(1) : base + value;
    const parts = [];
    joined.split("/").forEach(part => {
      if(!part || part === ".") return;
      if(part === ".."){ parts.pop(); return; }
      parts.push(part);
    });
    return parts.join("/");
  }

  function directoryOf(path){
    const at = String(path).lastIndexOf("/");
    return at === -1 ? "" : String(path).slice(0, at + 1);
  }

  function read(entries){
    if(!entries || typeof entries !== "object"){
      throw new Error("That file is not an EPUB book.");
    }
    const names = Object.keys(entries);
    const lookup = name => {
      if(Object.prototype.hasOwnProperty.call(entries, name)) return entries[name];
      const lower = name.toLowerCase();
      const match = names.filter(other => other.toLowerCase() === lower)[0];
      return match ? entries[match] : null;
    };

    const encryption = textOf(lookup("META-INF/encryption.xml") || "");
    if(/<EncryptedData\b/i.test(encryption)){
      const refs = [];
      const re = /<CipherReference\b[^>]*URI\s*=\s*["']([^"']+)["']/gi;
      let match;
      while((match = re.exec(encryption))) refs.push(match[1]);
      const contentLocked = refs.some(uri => !/\.(ttf|otf|woff2?)$/i.test(uri));
      if(contentLocked || !refs.length){
        throw new Error("That EPUB is locked with DRM, so Quartet cannot open it.");
      }
    }

    const container = textOf(lookup("META-INF/container.xml") || "");
    const rootfile = /<rootfile\b[^>]*full-path\s*=\s*["']([^"']+)["']/i.exec(container);
    if(!rootfile) throw new Error("That file is not an EPUB book.");
    const opfPath = decodeEntities(rootfile[1]);
    const opf = textOf(lookup(opfPath) || "");
    if(!opf) throw new Error("That EPUB is missing its package document.");
    const opfDir = directoryOf(opfPath);

    const manifest = {};
    const itemRe = /<item\b([^>]*?)\/?>/gi;
    let item;
    while((item = itemRe.exec(opf))){
      const tag = item[1];
      const id = attr(tag, "id");
      const href = attr(tag, "href");
      if(!id || !href) continue;
      manifest[id] = {
        href,
        type: attr(tag, "media-type").toLowerCase(),
        path: resolve(opfDir, href)
      };
    }

    const spine = [];
    const refRe = /<itemref\b([^>]*?)\/?>/gi;
    let ref;
    while((ref = refRe.exec(opf))){
      const idref = attr(ref[1], "idref");
      if(idref) spine.push(idref);
    }
    if(!spine.length) throw new Error("That EPUB has no reading order.");

    const images = {};
    let left = IMAGE_BUDGET;
    Object.keys(manifest).forEach(id => {
      const item = manifest[id];
      if(item.type.indexOf("image/") !== 0 || !item.path) return;
      const ext = (item.path.split(".").pop() || "").toLowerCase();
      if(MIME[ext] !== item.type && item.type !== "image/svg+xml") return;
      const data = lookup(item.path);
      if(!data || data.length > IMAGE_BYTES || data.length > left) return;
      left -= data.length;
      images[item.path] = "data:" + (MIME[ext] || item.type) + ";base64," +
        Bufferish(data);
    });

    function imageFor(chapterPath, src){
      const path = resolve(directoryOf(chapterPath), src);
      return path && images[path] ? images[path] : "";
    }

    const chapters = [];
    spine.slice(0, CHAPTERS).forEach(idref => {
      const item = manifest[idref];
      if(!item || (item.type && item.type.indexOf("html") === -1)) return;
      const data = lookup(item.path);
      if(!data || data.length > CHAPTER_BYTES) return;
      const page = textOf(data);
      const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(page);
      let body = bodyMatch ? bodyMatch[1] : page;
      body = body.replace(/<script\b[\s\S]*?<\/script>/gi, "")
        .replace(/<style\b[\s\S]*?<\/style>/gi, "")
        .replace(/<link\b[^>]*>/gi, "");

      const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(page);
      const h1Match = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(body);
      const title = clean(titleMatch ? titleMatch[1] : h1Match ? h1Match[1] : "");

      body = body.replace(/<img\b[^>]*>/gi, tag => {
        const src = attr(tag, "src");
        const url = src ? imageFor(item.path, src) : "";
        return url ? tag.replace(/(\bsrc\s*=\s*)(["'])[^"']*\2/i, "$1\"" + url + "\"") : "";
      });

      if(title){
        body = body.replace(/^\s*<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i,
          (match, inner) => clean(inner) === title ? "" : match);
      }
      body = body.trim();
      if(body || title) chapters.push({ title, html: body });
    });

    if(!chapters.length) throw new Error("That EPUB had no chapters Quartet can read.");
    const titleMatch = /<dc:title\b[^>]*>([\s\S]*?)<\/dc:title>/i.exec(opf);
    return {
      title: clean(titleMatch ? titleMatch[1] : ""),
      chapters,
      images: Object.keys(images).length
    };
  }

  /* btoa in the page, Buffer in node:test. */
  function Bufferish(bytes){
    const data = toBytes(bytes);
    if(typeof btoa === "function"){
      let out = "";
      for(let at = 0; at < data.length; at += 0x8000){
        out += String.fromCharCode.apply(null, data.subarray(at, at + 0x8000));
      }
      return btoa(out);
    }
    return Buffer.from(data).toString("base64");
  }

  const api = { read };

  if(root && root.App){
    root.App.formats = root.App.formats || {};
    root.App.formats.epub = api;
    if(root.App.importers){
      root.App.importers.register({
        id: "epub",
        app: "docs",
        label: "EPUB book",
        exts: ["epub"],
        run(ctx){
          const book = api.read(ctx.entries);
          const docs = root.App.apps.docs;
          const html = book.chapters.map(chapter =>
            (chapter.title ? "<h2>" + escapeHtml(chapter.title) + "</h2>" : "") +
            docs.sanitize(chapter.html)).join("");
          const meta = docs.createWith(html, ctx.name.replace(/\.[^.]+$/, ""));
          root.App.toast("Imported " + book.chapters.length +
            (book.chapters.length === 1 ? " chapter" : " chapters") + " from " + ctx.name);
          return meta;
        }
      });
    }
  }
  if(typeof module === "object" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : null);
