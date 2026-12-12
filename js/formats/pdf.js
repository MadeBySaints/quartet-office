(function(root){
  "use strict";

  /* A small PDF reader. It reads the cross-reference table (or stream), walks
     the page tree, expands content streams, and turns text runs, pictures and
     painted paths into an editable slide deck. No library, no eval, no network.
     Every text line keeps its page position as an editable box; pictures and
     vector art become free-placed image layers. The Standard security handler
     (RC4/AES, empty or supplied password) decrypts in memory only. */

  const Crypt = (root && root.App && root.App.pdfCrypt) ||
    (typeof require === "function" ? require("./pdfcrypt.js") : null);

  const MAX_PAGES = 20;
  const MAX_RUNS = 6000;
  const MAX_PATHS = 1200;
  const MAX_TEXT = 40000;
  /* Slides live in the same ~5 MB localStorage file store as Docs, so a
     picture-heavy PDF must not import more than it can save. */
  const MAX_MEDIA = 3 * 1024 * 1024;

  /* ------------------------------------------------------------ bytes */

  function bytesOf(value){
    if(!value) return new Uint8Array(0);
    if(value instanceof Uint8Array) return value;
    if(typeof ArrayBuffer !== "undefined" && value instanceof ArrayBuffer) return new Uint8Array(value);
    if(ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    if(Array.isArray(value)) return new Uint8Array(value);
    if(typeof value === "string") return new TextEncoder().encode(value);
    return new Uint8Array(0);
  }

  function latin1(bytes){
    const data = bytesOf(bytes);
    let out = "";
    const chunk = 0x8000;
    for(let at = 0; at < data.length; at += chunk){
      out += String.fromCharCode.apply(null, data.subarray(at, at + chunk));
    }
    return out;
  }

  function utf8Bytes(text){
    return new TextEncoder().encode(String(text || ""));
  }

  function base64(bytes){
    let out = "";
    const data = bytesOf(bytes);
    const chunk = 0x8000;
    for(let at = 0; at < data.length; at += chunk){
      out += String.fromCharCode.apply(null, data.subarray(at, at + chunk));
    }
    return btoa(out);
  }

  function concat(list){
    let size = 0;
    list.forEach(part => { size += part.length; });
    const out = new Uint8Array(size);
    let at = 0;
    list.forEach(part => { out.set(part, at); at += part.length; });
    return out;
  }

  function ascii(text){
    return utf8Bytes(text);
  }

  /* ------------------------------------------------------- tokenising */

  function isWhite(code){
    return code === 0 || code === 9 || code === 10 || code === 12 || code === 13 || code === 32;
  }

  function isDelimiter(code){
    return code === 40 || code === 41 || code === 60 || code === 62 || code === 91 ||
      code === 93 || code === 123 || code === 125 || code === 47 || code === 37;
  }

  function skipSpace(text, at){
    while(at < text.length){
      const code = text.charCodeAt(at);
      if(code === 37){
        while(at < text.length && text.charCodeAt(at) !== 10 && text.charCodeAt(at) !== 13) at++;
      } else if(isWhite(code)){
        at++;
      } else break;
    }
    return at;
  }

  function readWord(text, at){
    const start = at;
    while(at < text.length){
      const code = text.charCodeAt(at);
      if(isWhite(code) || isDelimiter(code)) break;
      at++;
    }
    return { word: text.slice(start, at), i: at };
  }

  function readNumber(text, at){
    let i = at;
    if(text[i] === "+" || text[i] === "-") i++;
    while(i < text.length && text.charCodeAt(i) >= 48 && text.charCodeAt(i) <= 57) i++;
    if(text[i] === "."){
      i++;
      while(i < text.length && text.charCodeAt(i) >= 48 && text.charCodeAt(i) <= 57) i++;
    }
    if(text[i] === "e" || text[i] === "E"){
      let j = i + 1;
      if(text[j] === "+" || text[j] === "-") j++;
      if(text.charCodeAt(j) >= 48 && text.charCodeAt(j) <= 57){
        i = j;
        while(i < text.length && text.charCodeAt(i) >= 48 && text.charCodeAt(i) <= 57) i++;
      }
    }
    return { value: Number(text.slice(at, i)), i: i };
  }

  function readName(text, at){
    let i = at + 1;
    let out = "";
    while(i < text.length){
      const code = text.charCodeAt(i);
      if(isWhite(code) || isDelimiter(code)) break;
      if(code === 35 && i + 2 < text.length){
        const hex = text.slice(i + 1, i + 3);
        out += String.fromCharCode(parseInt(hex, 16) || 0);
        i += 3;
      } else {
        out += text[i];
        i++;
      }
    }
    return { name: out, i };
  }

  function readLiteral(text, at){
    const out = [];
    let i = at + 1;
    let depth = 1;
    while(i < text.length && depth > 0){
      let ch = text[i++];
      if(ch === "\\"){
        const next = text[i++];
        if(next === "n") out.push(10);
        else if(next === "r") out.push(13);
        else if(next === "t") out.push(9);
        else if(next === "b") out.push(8);
        else if(next === "f") out.push(12);
        else if(next === "(") out.push(40);
        else if(next === ")") out.push(41);
        else if(next === "\\") out.push(92);
        else if(next === "\r"){ if(text[i] === "\n") i++; }
        else if(next === "\n"){ /* line continuation */ }
        else if(next >= "0" && next <= "7"){
          let oct = next;
          for(let n = 0; n < 2 && text[i] >= "0" && text[i] <= "7"; n++) oct += text[i++];
          out.push(parseInt(oct, 8) & 0xFF);
        } else if(next != null) out.push(next.charCodeAt(0) & 0xFF);
      } else if(ch === "("){
        depth++;
        out.push(40);
      } else if(ch === ")"){
        depth--;
        if(depth > 0) out.push(41);
      } else {
        out.push(ch.charCodeAt(0) & 0xFF);
      }
    }
    return { bytes: Uint8Array.from(out), i };
  }

  function readHex(text, at){
    let i = at + 1;
    let hex = "";
    while(i < text.length && text[i] !== ">"){
      if(/[0-9a-fA-F]/.test(text[i])) hex += text[i];
      i++;
    }
    if(hex.length % 2) hex += "0";
    const out = new Uint8Array(hex.length / 2);
    for(let n = 0; n < out.length; n++) out[n] = parseInt(hex.slice(n * 2, n * 2 + 2), 16);
    return { bytes: out, i: i + 1 };
  }

  function dict(){ return Object.create(null); }

  function parseValue(text, at){
    let i = skipSpace(text, at);
    if(i >= text.length) return { value: null, i };
    const ch = text[i];
    if(ch === "<" && text[i + 1] === "<"){
      const out = dict();
      i += 2;
      while(i < text.length){
        i = skipSpace(text, i);
        if(text[i] === ">" && text[i + 1] === ">"){ i += 2; break; }
        if(text[i] !== "/"){ i++; continue; }
        const name = readName(text, i);
        i = skipSpace(text, name.i);
        if(text[i] === ">" && text[i + 1] === ">"){ out[name.name] = null; break; }
        const value = parseValue(text, i);
        out[name.name] = value.value;
        i = value.i;
      }
      return { value: out, i };
    }
    if(ch === "["){
      const out = [];
      i++;
      while(i < text.length){
        i = skipSpace(text, i);
        if(text[i] === "]"){ i++; break; }
        const value = parseValue(text, i);
        if(value.i <= i) break;
        out.push(value.value);
        i = value.i;
      }
      return { value: out, i };
    }
    if(ch === "("){
      const literal = readLiteral(text, i);
      return { value: { bytes: literal.bytes }, i: literal.i };
    }
    if(ch === "<"){
      const hex = readHex(text, i);
      return { value: { bytes: hex.bytes }, i: hex.i };
    }
    if(ch === "/"){
      const name = readName(text, i);
      return { value: { name: name.name }, i: name.i };
    }
    const code = text.charCodeAt(i);
    if((code >= 48 && code <= 57) || ch === "+" || ch === "-" || ch === "."){
      const first = readNumber(text, i);
      const after = skipSpace(text, first.i);
      if(/^[0-9]/.test(text[after])){
        const second = readNumber(text, after);
        const end = skipSpace(text, second.i);
        if(text[end] === "R" && (end + 1 >= text.length || isWhite(text.charCodeAt(end + 1)) || isDelimiter(text.charCodeAt(end + 1)))){
          return { value: { ref: { num: first.value | 0, gen: second.value | 0 } }, i: end + 1 };
        }
      }
      return { value: first.value, i: first.i };
    }
    const word = readWord(text, i);
    if(word.word === "true") return { value: true, i: word.i };
    if(word.word === "false") return { value: false, i: word.i };
    if(word.word === "null") return { value: null, i: word.i };
    return { value: { keyword: word.word }, i: word.i };
  }

  /* ---------------------------------------------------------- document */

  function Doc(bytes, options){
    this.bytes = bytesOf(bytes);
    this.text = latin1(this.bytes);
    this.options = options || {};
    this.xref = Object.create(null);
    this.cache = Object.create(null);
    this.loading = Object.create(null);
    this.trailer = dict();
    this.scan = null;
    this.objStreams = Object.create(null);
    this.fontCache = new Map();
    this.streamCache = new Map();
    this.decoded = new Map();
    this.security = null;
    this.encryptNum = -1;
  }

  Doc.prototype.get = function(num){
    if(this.cache[num]) return Promise.resolve(this.cache[num]);
    if(this.loading[num]) return this.loading[num];
    const self = this;
    const task = (async function(){
      const entry = self.xref[num];
      if(entry && entry.type === 2){
        const value = await self.fromObjectStream(entry.stream, entry.index, num);
        self.cache[num] = value;
        return value;
      }
      let offset = entry && entry.type === 1 ? entry.offset : -1;
      if(offset < 0){
        self.scanObjects();
        const found = self.scan[num];
        if(found) offset = found;
      }
      if(offset < 0) throw new Error("missing PDF object " + num);
      let value = self.parseObject(offset);
      if(value && typeof value === "object" && value.stream){
        value.num = num;
        value.gen = (entry && entry.gen) || 0;
        value.dict = self.decryptValue(value.dict, num, value.gen);
      } else if(self.security && num !== self.encryptNum){
        value = self.decryptValue(value, num, (entry && entry.gen) || 0);
      }
      self.cache[num] = value;
      return value;
    })();
    this.loading[num] = task;
    task.then(() => { delete self.loading[num]; }, () => { delete self.loading[num]; });
    return task;
  };

  Doc.prototype.scanObjects = function(){
    if(this.scan) return;
    this.scan = Object.create(null);
    const re = /(?:^|[\r\n\s])(\d+)\s+(\d+)\s+obj\b/g;
    let match;
    while((match = re.exec(this.text))){
      this.scan[Number(match[1])] = match.index + (match[0].length - match[0].trimStart().length);
    }
  };

  Doc.prototype.parseObject = function(offset){
    const text = this.text;
    let i = skipSpace(text, offset);
    const head = /^(\d+)\s+(\d+)\s+obj\b/.exec(text.slice(i, i + 80));
    if(head) i += head[0].length;
    const parsed = parseValue(text, i);
    let value = parsed.value;
    i = skipSpace(text, parsed.i);
    if(text.startsWith("stream", i)){
      i += 6;
      if(text[i] === "\r") i++;
      if(text[i] === "\n") i++;
      const start = i;
      let end = -1;
      const length = value && typeof value === "object" ? value.Length : null;
      if(typeof length === "number" && start + length <= text.length){
        const probe = skipSpace(text, start + length);
        if(text.startsWith("endstream", probe)) end = start + length;
      }
      if(end < 0){
        const found = text.indexOf("endstream", start);
        if(found === -1) throw new Error("unterminated PDF stream");
        end = found;
        if(text[end - 1] === "\n") end--;
        if(text[end - 1] === "\r") end--;
      }
      return { dict: value && value.ref ? null : value, stream: this.bytes.subarray(start, end) };
    }
    return value;
  };

  Doc.prototype.fromObjectStream = function(streamNum, index, num){
    return (async () => {
      const map = await this.objectStream(streamNum);
      if(map[num] !== undefined) return map[num];
      const keys = Object.keys(map);
      if(keys[index] !== undefined) return map[keys[index]];
      throw new Error("missing object in object stream");
    })();
  };

  Doc.prototype.objectStream = function(num){
    if(this.objStreams[num]) return this.objStreams[num];
    const self = this;
    const task = (async function(){
      const obj = await self.get(num);
      const d = obj && obj.dict ? obj.dict : obj;
      if(!obj || !obj.stream) throw new Error("not an object stream");
      const data = await self.decodeStream(obj);
      const text = latin1(data);
      const first = Number(await self.resolve(d.First)) || 0;
      const count = Number(await self.resolve(d.N)) || 0;
      const header = text.slice(0, first).trim().split(/\s+/);
      const map = Object.create(null);
      for(let at = 0; at < count; at++){
        const objNum = Number(header[at * 2]);
        const offset = Number(header[at * 2 + 1]);
        if(!isFinite(objNum) || !isFinite(offset)) continue;
        const parsed = parseValue(text, first + offset);
        map[objNum] = parsed.value;
      }
      return map;
    })();
    this.objStreams[num] = task;
    return task;
  };

  /* Strings inside an indirect object are encrypted with that object's key.
     Object-stream members are already plain because the stream itself was
     decrypted first, so get() never sends those through here. */
  Doc.prototype.decryptValue = function(value, num, gen){
    if(!this.security || !value || typeof value !== "object") return value;
    if(value.bytes) return { bytes: this.security.decryptString(value.bytes, num, gen) };
    if(Array.isArray(value)) return value.map(item => this.decryptValue(item, num, gen));
    if(value.ref || value.name) return value;
    const out = value;
    Object.keys(out).forEach(key => {
      const item = out[key];
      if(item && typeof item === "object" && !item.ref && !item.name){
        out[key] = this.decryptValue(item, num, gen);
      }
    });
    return out;
  };

  Doc.prototype.resolve = async function(value){
    let guard = 0;
    while(value && value.ref && guard++ < 24){
      value = await this.get(value.ref.num);
    }
    return value;
  };

  Doc.prototype.dictOf = async function(value){
    const resolved = await this.resolve(value);
    if(!resolved) return dict();
    if(resolved.dict) return resolved.dict;
    return resolved;
  };

  Doc.prototype.load = async function(){
    const tail = this.text.slice(Math.max(0, this.text.length - 4096));
    const match = /startxref\s+(\d+)/g;
    let last = null, hit;
    while((hit = match.exec(tail))) last = Number(hit[1]);
    let loaded = false;
    if(last != null){
      try {
        await this.readXref(last, 0);
        loaded = true;
      } catch(e){ loaded = false; }
    }
    if(!loaded){
      this.scanObjects();
      const catalog = await this.findCatalog();
      if(catalog) this.trailer.Root = catalog;
    }
    if(!this.trailer.Root){
      const catalog = await this.findCatalog();
      if(catalog) this.trailer.Root = catalog;
    }
    if(!this.trailer.Root) throw new Error("That file is not a readable PDF.");
    if(this.trailer.Encrypt){
      await this.setupEncryption();
    }
    return this;
  };

  Doc.prototype.setupEncryption = async function(){
    if(!Crypt) throw new Error("That PDF needs its security module, which is missing from this build.");
    const ref = this.trailer.Encrypt;
    const encrypt = await this.resolve(ref);
    const dict = encrypt && encrypt.dict ? encrypt.dict : encrypt;
    if(!dict) throw new Error("That PDF has an unreadable security dictionary.");
    this.encryptNum = ref && ref.ref ? ref.ref.num : -1;
    const ids = await this.resolve(this.trailer.ID);
    const first = Array.isArray(ids) ? ids[0] : ids;
    const idBytes = first && first.bytes ? first.bytes : new Uint8Array(0);
    this.security = Crypt.handler(dict, idBytes, this.options.password);
    this.encryption = dict;
    return this.security;
  };

  Doc.prototype.findCatalog = async function(){
    const nums = Object.keys(this.scan || {});
    for(const num of nums){
      try {
        const value = await this.get(Number(num));
        const d = value && value.dict ? value.dict : value;
        if(d && d.Type && d.Type.name === "Catalog") return { ref: { num: Number(num), gen: 0 } };
      } catch(e){}
    }
    return null;
  };

  Doc.prototype.readXref = async function(offset, depth){
    if(depth > 40) return;
    const text = this.text;
    let i = skipSpace(text, offset);
    let trailer = null;
    if(text.startsWith("xref", i)){
      i += 4;
      while(i < text.length){
        i = skipSpace(text, i);
        if(text.startsWith("trailer", i)){
          const parsed = parseValue(text, i + 7);
          trailer = parsed.value || dict();
          break;
        }
        const head = /^(\d+)\s+(\d+)\s*[\r\n]+/.exec(text.slice(i, i + 60));
        if(!head) break;
        let start = Number(head[1]);
        let count = Number(head[2]);
        i += head[0].length;
        for(let n = 0; n < count; n++){
          i = skipSpace(text, i);
          const row = /^(\d{1,10})\s+(\d{1,5})\s+([nf])/.exec(text.slice(i, i + 30));
          if(!row) break;
          i += row[0].length;
          if(!this.xref[start + n]){
            this.xref[start + n] = row[3] === "n"
              ? { type: 1, offset: Number(row[1]), gen: Number(row[2]) }
              : { type: 0 };
          }
        }
      }
    } else {
      const parsed = this.parseObject(i);
      const d = parsed.dict || {};
      trailer = d;
      if((d.Type && d.Type.name) !== "XRef"){
        throw new Error("not an xref");
      }
      const data = await this.decodeStream(parsed);
      const widths = await this.resolve(d.W);
      const index = await this.resolve(d.Index);
      const size = Number(await this.resolve(d.Size)) || 0;
      const subs = Array.isArray(index) && index.length ? index : [0, size];
      const rowSize = widths.reduce((sum, value) => sum + Number(value), 0);
      let at = 0;
      for(let s = 0; s < subs.length; s += 2){
        const first = Number(subs[s]);
        const count = Number(subs[s + 1]);
        for(let n = 0; n < count; n++){
          if(at + rowSize > data.length) break;
          let field = 0;
          const fields = [];
          for(let w = 0; w < widths.length; w++){
            const width = Number(widths[w]);
            let value = 0;
            for(let b = 0; b < width; b++) value = value * 256 + data[at++];
            fields.push(value);
            field++;
          }
          const type = widths[0] === 0 ? 1 : fields[0];
          const num = first + n;
          if(!this.xref[num]){
            if(type === 1) this.xref[num] = { type: 1, offset: fields[1] || 0, gen: fields[2] || 0 };
            else if(type === 2) this.xref[num] = { type: 2, stream: fields[1] || 0, index: fields[2] || 0 };
            else this.xref[num] = { type: 0 };
          }
          if(field === 0) break;
        }
      }
    }
    if(trailer){
      if(trailer.Encrypt){
        this.encrypted = true;
        if(!this.trailer.Encrypt) this.trailer.Encrypt = trailer.Encrypt;
      }
      if(trailer.ID && !this.trailer.ID) this.trailer.ID = trailer.ID;
      if(trailer.Root && !this.trailer.Root) this.trailer.Root = trailer.Root;
      if(trailer.Info && !this.trailer.Info) this.trailer.Info = trailer.Info;
      if(trailer.XRefStm) await this.readXref(Number(trailer.XRefStm), depth + 1);
      if(trailer.Prev) await this.readXref(Number(trailer.Prev), depth + 1);
    }
  };

  /* ----------------------------------------------------------- filters */

  async function inflateBytes(bytes, options, raw){
    if(options && typeof options.inflate === "function"){
      return bytesOf(await options.inflate(bytes, raw === true));
    }
    const format = raw ? "deflate-raw" : "deflate";
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function deflateBytes(bytes, options){
    if(options && typeof options.deflate === "function") return bytesOf(await options.deflate(bytes));
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  function asciiHex(data){
    const text = latin1(data);
    let hex = "";
    for(const ch of text){
      if(ch === ">") break;
      if(/[0-9a-fA-F]/.test(ch)) hex += ch;
    }
    if(hex.length % 2) hex += "0";
    const out = new Uint8Array(hex.length / 2);
    for(let at = 0; at < out.length; at++) out[at] = parseInt(hex.slice(at * 2, at * 2 + 2), 16);
    return out;
  }

  function ascii85(data){
    const text = latin1(data).replace(/\s+/g, "").replace(/^<~|~>$/g, "");
    const out = [];
    let group = [];
    for(const ch of text){
      if(ch === "z" && group.length === 0){ out.push(0, 0, 0, 0); continue; }
      const code = ch.charCodeAt(0) - 33;
      if(code < 0 || code > 84) continue;
      group.push(code);
      if(group.length === 5){
        let value = 0;
        group.forEach(n => { value = value * 85 + n; });
        out.push((value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255);
        group = [];
      }
    }
    if(group.length){
      const fill = 5 - group.length;
      while(group.length < 5) group.push(84);
      let value = 0;
      group.forEach(n => { value = value * 85 + n; });
      const bytes = [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
      out.push.apply(out, bytes.slice(0, 4 - fill));
    }
    return Uint8Array.from(out);
  }

  function unpredict(data, parms){
    const predictor = Number(parms.Predictor) || 1;
    if(predictor < 10) {
      if(predictor === 2){
        const colors = Number(parms.Colors) || 1;
        const bpc = Number(parms.BitsPerComponent) || 8;
        const columns = Number(parms.Columns) || 1;
        const bpp = Math.max(1, Math.ceil(colors * bpc / 8));
        const row = Math.ceil(columns * colors * bpc / 8);
        for(let at = 0; at + row <= data.length; at += row){
          for(let x = bpp; x < row; x++) data[at + x] = (data[at + x] + data[at + x - bpp]) & 255;
        }
      }
      return data;
    }
    const colors = Number(parms.Colors) || 1;
    const bpc = Number(parms.BitsPerComponent) || 8;
    const columns = Number(parms.Columns) || 1;
    const bpp = Math.max(1, Math.ceil(colors * bpc / 8));
    const row = Math.ceil(columns * colors * bpc / 8);
    const rows = Math.floor(data.length / (row + 1));
    const out = new Uint8Array(rows * row);
    let prev = new Uint8Array(row);
    let at = 0;
    for(let y = 0; y < rows; y++){
      const filter = data[at++];
      const line = data.subarray(at, at + row);
      at += row;
      const current = new Uint8Array(row);
      for(let x = 0; x < row; x++){
        const left = x >= bpp ? current[x - bpp] : 0;
        const up = prev[x] || 0;
        const upLeft = x >= bpp ? prev[x - bpp] || 0 : 0;
        let value = line[x];
        if(filter === 1) value = (value + left) & 255;
        else if(filter === 2) value = (value + up) & 255;
        else if(filter === 3) value = (value + Math.floor((left + up) / 2)) & 255;
        else if(filter === 4){
          const p = left + up - upLeft;
          const pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - upLeft);
          value = (value + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft)) & 255;
        }
        current[x] = value;
      }
      out.set(current, y * row);
      prev = current;
    }
    return out;
  }

  Doc.prototype.filterNames = async function(dictValue){
    const filter = await this.resolve(dictValue.Filter);
    if(!filter) return [];
    const list = Array.isArray(filter) ? filter : [filter];
    return list.map(value => value && value.name ? value.name : String(value || ""));
  };

  Doc.prototype.decodeStream = async function(obj){
    if(!obj || !obj.stream) return new Uint8Array(0);
    if(this.decoded.has(obj)) return this.decoded.get(obj);
    const key = obj;
    const self = this;
    const task = (async function(){
      const d = obj.dict || {};
      const filters = await self.filterNames(d);
      let parms = await self.resolve(d.DecodeParms);
      if(parms && !Array.isArray(parms)) parms = [parms];
      let data = obj.stream;
      const isXref = d.Type && d.Type.name === "XRef";
      const isMetadata = d.Type && d.Type.name === "Metadata";
      const skipMetadata = isMetadata && self.security && self.encryption &&
        self.encryption.EncryptMetadata === false;
      if(self.security && obj.num != null && obj.num !== self.encryptNum && !isXref && !skipMetadata){
        data = self.security.decryptStream(data, obj.num, obj.gen || 0);
      }
      for(let at = 0; at < filters.length; at++){
        const name = filters[at];
        const settings = (parms && parms[at]) ? await self.resolve(parms[at]) : {};
        if(name === "FlateDecode" || name === "Fl"){
          try { data = await inflateBytes(data, self.options, false); }
          catch(e){ data = await inflateBytes(data, self.options, true); }
          if(settings && settings.Predictor) data = unpredict(data, settings);
        } else if(name === "ASCIIHexDecode" || name === "AHx"){
          data = asciiHex(data);
        } else if(name === "ASCII85Decode" || name === "A85"){
          data = ascii85(data);
        } else if(name === "DCTDecode" || name === "JPXDecode" || name === "CCITTFaxDecode" || name === "JBIG2Decode"){
          return data;
        } else if(name === "Crypt"){
          /* The Standard handler already replaced the bytes. A named Crypt
             filter is left to the identity path rather than refusing the page. */
        }
      }
      return data;
    })();
    this.decoded.set(key, task);
    return task;
  };

  /* ------------------------------------------------------------- fonts */

  function textFromHex(hex){
    let out = "";
    for(let at = 0; at + 1 < hex.length; at += 4){
      const code = parseInt(hex.slice(at, at + 4), 16);
      if(isFinite(code)) out += String.fromCharCode(code);
    }
    if(hex.length % 4 === 2){
      const code = parseInt(hex.slice(-2), 16);
      if(isFinite(code)) out += String.fromCharCode(code);
    }
    return out;
  }

  function parseCMap(text){
    const map = new Map();
    const ranges = [];
    let match;
    const bfchar = /beginbfchar([\s\S]*?)endbfchar/g;
    while((match = bfchar.exec(text))){
      const pair = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g;
      let item;
      while((item = pair.exec(match[1]))) map.set(parseInt(item[1], 16), textFromHex(item[2]));
    }
    const bfrange = /beginbfrange([\s\S]*?)endbfrange/g;
    while((match = bfrange.exec(text))){
      const item = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([^\]]*)\])/g;
      let hit;
      while((hit = item.exec(match[1]))){
        const first = parseInt(hit[1], 16);
        const last = parseInt(hit[2], 16);
        if(hit[3] != null){
          const base = hit[3];
          const head = base.slice(0, -4);
          const tail = parseInt(base.slice(-4), 16);
          for(let code = first; code <= last && code - first < 512; code++){
            map.set(code, textFromHex(head + (tail + code - first).toString(16).padStart(4, "0")));
          }
        } else if(hit[4] != null){
          const parts = hit[4].match(/<([0-9a-fA-F]+)>/g) || [];
          parts.forEach((part, index) => {
            map.set(first + index, textFromHex(part.slice(1, -1)));
          });
        }
      }
    }
    return map;
  }

  function widthMap(dictValue){
    const map = new Map();
    const w = dictValue && dictValue.W;
    if(Array.isArray(w)){
      for(let at = 0; at < w.length;){
        const first = Number(w[at++]);
        const next = w[at];
        if(Array.isArray(next)){
          at++;
          next.forEach((value, index) => map.set(first + index, Number(value)));
        } else {
          const last = Number(next);
          const width = Number(w[at + 1]);
          at += 2;
          for(let code = first; code <= last && code - first < 65536; code++) map.set(code, width);
        }
      }
    }
    return map;
  }

  Doc.prototype.font = async function(ref){
    if(!ref) return null;
    const key = ref && ref.ref ? "r" + ref.ref.num : ref;
    if(this.fontCache.has(key)) return this.fontCache.get(key);
    const self = this;
    const task = (async function(){
      const obj = await self.resolve(ref);
      const d = obj && obj.dict ? obj.dict : (obj || {});
      const subtype = d.Subtype && d.Subtype.name;
      const twoByte = subtype === "Type0";
      let cmap = null;
      if(d.ToUnicode){
        try {
          const stream = await self.resolve(d.ToUnicode);
          const text = latin1(await self.decodeStream(stream));
          cmap = parseCMap(text);
        } catch(e){ cmap = null; }
      }
      let widths = null;
      let first = 0;
      let missing = 500;
      let bold = false, italic = false;
      const baseName = d.BaseFont && d.BaseFont.name ? String(d.BaseFont.name) : "";
      const wmap = widthMap(d);
      if(d.Widths){
        widths = await self.resolve(d.Widths);
        first = Number(await self.resolve(d.FirstChar)) || 0;
        const descriptor = await self.resolve(d.FontDescriptor);
        if(descriptor && descriptor.dict){
          missing = Number(descriptor.dict.MissingWidth) || missing;
          const flags = Number(descriptor.dict.Flags) || 0;
          bold = !!(flags & 0x40000);
          italic = !!(flags & 0x40);
        }
      }
      bold = bold || /bold|black|heavy|semibold|demi/i.test(baseName);
      italic = italic || /italic|oblique/i.test(baseName);
      const fallback = twoByte ? 1000 : 500;
      function widthOf(code){
        if(wmap.size) return wmap.has(code) ? wmap.get(code) : (Number(d.DW) || 1000);
        if(Array.isArray(widths)){
          const value = widths[code - first];
          if(Number.isFinite(Number(value))) return Number(value);
        }
        return missing || fallback;
      }
      function decode(data){
        const out = [];
        const bytes = bytesOf(data);
        if(twoByte){
          for(let at = 0; at + 1 < bytes.length; at += 2){
            const code = (bytes[at] << 8) | bytes[at + 1];
            let text = cmap && cmap.has(code) ? cmap.get(code) : null;
            if(text == null) text = String.fromCharCode(code);
            out.push({ code, text });
          }
        } else {
          for(let at = 0; at < bytes.length; at++){
            const code = bytes[at];
            let text = cmap && cmap.has(code) ? cmap.get(code) : null;
            if(text == null){
              try { text = new TextDecoder("windows-1252").decode(Uint8Array.of(code)); }
              catch(e){ text = String.fromCharCode(code); }
            }
            out.push({ code, text });
          }
        }
        return out;
      }
      return { twoByte, cmap, decode, widthOf, bold, italic, name: baseName.replace(/^\/+/, "") };
    })();
    this.fontCache.set(key, task);
    return task;
  };

  /* ------------------------------------------------------------ images */

  const CRC_TABLE = (function(){
    const table = new Uint32Array(256);
    for(let n = 0; n < 256; n++){
      let c = n;
      for(let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes){
    let c = 0xFFFFFFFF;
    for(let at = 0; at < bytes.length; at++) c = CRC_TABLE[(c ^ bytes[at]) & 255] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function chunk(type, data){
    const name = ascii(type);
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(name, 4);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(concat([name, data])));
    return out;
  }

  async function pngFromSamples(width, height, channels, samples, options){
    const stride = width * channels;
    const raw = new Uint8Array((stride + 1) * height);
    for(let y = 0; y < height; y++){
      raw[y * (stride + 1)] = 0;
      raw.set(samples.subarray(y * stride, y * stride + stride), y * (stride + 1) + 1);
    }
    const compressed = await deflateBytes(raw, options);
    const ihdr = new Uint8Array(13);
    const view = new DataView(ihdr.buffer);
    view.setUint32(0, width);
    view.setUint32(4, height);
    ihdr[8] = 8;
    ihdr[9] = channels === 1 ? 0 : channels === 3 ? 2 : 6;
    const signature = Uint8Array.of(0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A);
    const out = [signature, chunk("IHDR", ihdr), chunk("IDAT", compressed), chunk("IEND", new Uint8Array(0))];
    return concat(out);
  }

  function colorInfo(space){
    if(!space) return { channels: 3, kind: "rgb" };
    if(space.name === "DeviceRGB" || space.name === "RGB") return { channels: 3, kind: "rgb" };
    if(space.name === "DeviceGray" || space.name === "G") return { channels: 1, kind: "gray" };
    if(space.name === "DeviceCMYK" || space.name === "CMYK") return { channels: 4, kind: "cmyk" };
    return null;
  }

  function toRgb(samples, channels){
    if(channels === 3) return samples;
    if(channels === 1){
      const out = new Uint8Array(samples.length * 3);
      for(let at = 0; at < samples.length; at++) out[at * 3] = out[at * 3 + 1] = out[at * 3 + 2] = samples[at];
      return out;
    }
    const out = new Uint8Array((samples.length / 4) * 3);
    for(let at = 0, to = 0; at + 3 < samples.length; at += 4, to += 3){
      const c = samples[at] / 255, m = samples[at + 1] / 255, y = samples[at + 2] / 255, k = samples[at + 3] / 255;
      out[to] = Math.round(255 * (1 - c) * (1 - k));
      out[to + 1] = Math.round(255 * (1 - m) * (1 - k));
      out[to + 2] = Math.round(255 * (1 - y) * (1 - k));
    }
    return out;
  }

  function bitsToBytes(data, width, height, channels, bits){
    if(bits === 8) return data;
    const perRow = Math.ceil(width * channels * bits / 8);
    const out = new Uint8Array(width * height * channels);
    let to = 0;
    for(let y = 0; y < height; y++){
      for(let x = 0; x < width * channels; x++){
        const bit = x * bits;
        const byte = data[y * perRow + (bit >> 3)];
        const shift = 8 - bits - (bit & 7);
        let value = (byte >> shift) & ((1 << bits) - 1);
        if(bits === 1) value *= 255;
        else if(bits === 2) value *= 85;
        else if(bits === 4) value *= 17;
        out[to++] = value;
      }
    }
    return out;
  }

  async function imageInfo(doc, obj){
    const d = obj.dict || {};
    const width = Number(await doc.resolve(d.Width)) || 0;
    const height = Number(await doc.resolve(d.Height)) || 0;
    if(width < 2 || height < 2) return null;
    const filters = await doc.filterNames(d);
    let data = obj.stream || new Uint8Array(0);
    const jpegAt = filters.findIndex(name => name === "DCTDecode");
    if(jpegAt !== -1){
      for(let at = 0; at < jpegAt; at++){
        if(filters[at] === "FlateDecode"){
          try { data = await inflateBytes(data, doc.options, false); }
          catch(e){ data = await inflateBytes(data, doc.options, true); }
        }
      }
      return { kind: "jpeg", width, height, src: "data:image/jpeg;base64," + base64(data) };
    }
    if(filters.some(name => name === "JPXDecode" || name === "CCITTFaxDecode" || name === "JBIG2Decode")) return null;
    const spaceValue = await doc.resolve(d.ColorSpace);
    let space = colorInfo(spaceValue && spaceValue.name ? spaceValue : null);
    let palette = null;
    if(Array.isArray(spaceValue) && spaceValue[0] && spaceValue[0].name){
      if(spaceValue[0].name === "Indexed"){
        const base = colorInfo(spaceValue[1] && spaceValue[1].name ? spaceValue[1] : { name: "DeviceRGB" });
        let lookup = spaceValue[3];
        if(lookup && lookup.ref) lookup = await doc.resolve(lookup);
        if(lookup && lookup.stream) lookup = await doc.decodeStream(lookup);
        palette = { base: base || { channels: 3 }, bytes: bytesOf(lookup) };
        space = { channels: 1, kind: "indexed" };
      } else if(spaceValue[0].name === "ICCBased"){
        const profile = await doc.resolve(spaceValue[1]);
        const n = profile && profile.dict ? Number(await doc.resolve(profile.dict.N)) : 3;
        space = n === 1 ? { channels: 1, kind: "gray" } : n === 4 ? { channels: 4, kind: "cmyk" } : { channels: 3, kind: "rgb" };
      } else {
        space = colorInfo({ name: spaceValue[0].name });
      }
    }
    if(!space) return null;
    const bits = Number(await doc.resolve(d.BitsPerComponent)) || 8;
    try { data = await doc.decodeStream(obj); } catch(e){ return null; }
    let samples = bitsToBytes(data, width, height, space.channels, bits);
    if(space.kind === "indexed" && palette){
      const per = palette.base.channels || 3;
      const out = new Uint8Array(width * height * 3);
      for(let at = 0; at < samples.length; at++){
        const index = samples[at] * per;
        out[at * 3] = palette.bytes[index] || 0;
        out[at * 3 + 1] = palette.bytes[index + 1] || 0;
        out[at * 3 + 2] = palette.bytes[index + 2] || 0;
      }
      samples = out;
      space = { channels: 3, kind: "rgb" };
    }
    const rgb = toRgb(samples, space.channels);
    const png = await pngFromSamples(width, height, 3, rgb, doc.options);
    return { kind: "png", width, height, src: "data:image/png;base64," + base64(png) };
  }

  /* -------------------------------------------------------- page geometry */

  function multiply(m, n){
    return [
      m[0] * n[0] + m[1] * n[2],
      m[0] * n[1] + m[1] * n[3],
      m[2] * n[0] + m[3] * n[2],
      m[2] * n[1] + m[3] * n[3],
      m[4] * n[0] + m[5] * n[2] + n[4],
      m[4] * n[1] + m[5] * n[3] + n[5]
    ];
  }

  function apply(m, x, y){
    return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  }

  function spaceOf(box, rotate){
    const x0 = Number(box[0]) || 0, y0 = Number(box[1]) || 0;
    const x1 = Number(box[2]) || 612, y1 = Number(box[3]) || 792;
    const width = Math.abs(x1 - x0) || 612;
    const height = Math.abs(y1 - y0) || 792;
    const turn = ((Number(rotate) || 0) % 360 + 360) % 360;
    const outWidth = turn === 90 || turn === 270 ? height : width;
    const outHeight = turn === 90 || turn === 270 ? width : height;
    const left = Math.min(x0, x1), bottom = Math.min(y0, y1);
    const map = (x, y) => {
      const px = x - left, py = y - bottom;
      if(turn === 90) return [py, outHeight - px];
      if(turn === 180) return [outWidth - px, outHeight - py];
      if(turn === 270) return [outWidth - py, px];
      return [px, py];
    };
    return { width: outWidth, height: outHeight, rotate: turn, map };
  }

  function clamp(value, low, high){ return Math.max(low, Math.min(high, value)); }

  function esc(value){
    return String(value == null ? "" : value).replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function percentOf(space, point){
    return {
      x: Math.max(0, Math.min(100, point[0] / space.width * 100)),
      y: Math.max(0, Math.min(100, (space.height - point[1]) / space.height * 100))
    };
  }

  function fitPage(width, height){
    const ratio = width / height;
    const stage = 16 / 9;
    if(ratio > stage){
      const h = stage / ratio * 100;
      return { x: 0, y: (100 - h) / 2, w: 100, h };
    }
    const w = ratio / stage * 100;
    return { x: (100 - w) / 2, y: 0, w, h: 100 };
  }

  function hexColour(values){
    if(!values || !values.length) return "#000000";
    let rgb;
    if(values.length === 1) rgb = [values[0], values[0], values[0]];
    else if(values.length === 3) rgb = values;
    else if(values.length === 4){
      const c = values[0], m = values[1], y = values[2], k = values[3];
      rgb = [(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)];
    } else return "#000000";
    return "#" + rgb.map(value => Math.round(Math.max(0, Math.min(1, Number(value) || 0)) * 255)
      .toString(16).padStart(2, "0")).join("");
  }

  /* --------------------------------------------------------- content */

  function initialState(){
    return {
      ctm: [1, 0, 0, 1, 0, 0],
      fill: "#000000", stroke: "#000000", lineWidth: 1,
      fontName: null, fontSize: 12, font: null,
      charSpace: 0, wordSpace: 0, leading: 0, hscale: 1, rise: 0,
      tm: [1, 0, 0, 1, 0, 0], tlm: [1, 0, 0, 1, 0, 0],
      path: [], current: null, start: null,
      clips: [], pendingClip: false
    };
  }

  function cloneState(state){
    return Object.assign({}, state, {
      ctm: state.ctm.slice(), tm: state.tm.slice(), tlm: state.tlm.slice(),
      path: [], current: null, start: null,
      clips: (state.clips || []).slice(), pendingClip: false
    });
  }

  function pushState(stack, state){
    stack.push({
      ctm: state.ctm.slice(), fill: state.fill, stroke: state.stroke,
      lineWidth: state.lineWidth, fontName: state.fontName, fontSize: state.fontSize,
      font: state.font, charSpace: state.charSpace, wordSpace: state.wordSpace,
      leading: state.leading, hscale: state.hscale, rise: state.rise,
      tm: state.tm.slice(), tlm: state.tlm.slice(),
      clips: (state.clips || []).slice(), pendingClip: state.pendingClip
    });
  }

  function popState(stack, state){
    const saved = stack.pop() || initialState();
    Object.keys(saved).forEach(key => { state[key] = saved[key]; });
    state.path = [];
    state.current = state.start = null;
  }

  async function resourcesOf(doc, value, key){
    const dictValue = await doc.dictOf(value);
    return doc.dictOf(dictValue[key]);
  }

  async function contentBytes(doc, page){
    const contents = await doc.resolve(page.dict.Contents);
    if(!contents) return new Uint8Array(0);
    const list = Array.isArray(contents) ? contents : [contents];
    const parts = [];
    for(const item of list){
      const stream = await doc.resolve(item);
      if(stream && stream.stream){
        try { parts.push(await doc.decodeStream(stream)); } catch(e){}
        parts.push(Uint8Array.of(10));
      }
    }
    return concat(parts);
  }

  async function parseContent(doc, resources, data, space, out, incoming, depth){
    const state = cloneState(incoming || initialState());
    const stack = [];
    const text = latin1(data);
    const fonts = await resourcesOf(doc, resources, "Font");
    const xobjects = await resourcesOf(doc, resources, "XObject");
    let at = 0;
    let ops = [];

    async function show(bytes){
      if(!state.font){
        const ref = state.fontName ? fonts[state.fontName] : null;
        state.font = await doc.font(ref);
      }
      const font = state.font;
      if(!font) return;
      const glyphs = font.decode(bytes);
      let width = 0;
      let content = "";
      for(const glyph of glyphs){
        content += glyph.text;
        width += font.widthOf(glyph.code) / 1000 * state.fontSize + state.charSpace;
        if(glyph.code === 32) width += state.wordSpace;
      }
      const matrix = multiply(multiply([1, 0, 0, 1, 0, state.rise], state.tm), state.ctm);
      const point = apply(matrix, 0, 0);
      const scale = Math.hypot(matrix[2], matrix[3]) || 1;
      if(content.trim()){
        out.runs.push({
          text: content, x: point[0], y: point[1],
          size: Math.abs(state.fontSize * scale), width: Math.abs(width * scale),
          color: state.fill, bold: !!font.bold, italic: !!font.italic, font: font.name || "",
          clips: (state.clips || []).slice()
        });
      }
      state.tm = multiply([1, 0, 0, 1, width, 0], state.tm);
    }

    async function applyOperator(op){
      if(op === "q"){ pushState(stack, state); return; }
      if(op === "Q"){ popState(stack, state); return; }
      if(op === "cm" && ops.length >= 6){
        state.ctm = multiply(ops.slice(-6).map(Number), state.ctm);
        return;
      }
      if(op === "w" && ops.length){ state.lineWidth = Number(ops[ops.length - 1]) || 1; return; }
      if(op === "rg" || op === "RG"){
        if(ops.length >= 3) state[op === "rg" ? "fill" : "stroke"] = hexColour(ops.slice(-3).map(Number));
        return;
      }
      if(op === "g" || op === "G"){
        if(ops.length) state[op === "g" ? "fill" : "stroke"] = hexColour([Number(ops[ops.length - 1])]);
        return;
      }
      if(op === "k" || op === "K"){
        if(ops.length >= 4) state[op === "k" ? "fill" : "stroke"] = hexColour(ops.slice(-4).map(Number));
        return;
      }
      if(op === "sc" || op === "scn" || op === "SC" || op === "SCN"){
        const values = ops.filter(value => typeof value === "number");
        if(values.length) state[op === "sc" || op === "scn" ? "fill" : "stroke"] = hexColour(values);
        return;
      }
      if(op === "BT"){
        state.tm = [1, 0, 0, 1, 0, 0];
        state.tlm = [1, 0, 0, 1, 0, 0];
        return;
      }
      if(op === "ET") return;
      if(op === "Tf" && ops.length >= 2){
        state.fontName = ops[ops.length - 2] && ops[ops.length - 2].name;
        state.fontSize = Number(ops[ops.length - 1]) || 12;
        state.font = null;
        return;
      }
      if(op === "Td" && ops.length >= 2){
        state.tlm = multiply([1, 0, 0, 1, Number(ops[ops.length - 2]) || 0, Number(ops[ops.length - 1]) || 0], state.tlm);
        state.tm = state.tlm.slice();
        return;
      }
      if(op === "TD" && ops.length >= 2){
        state.leading = -Number(ops[ops.length - 1]) || 0;
        state.tlm = multiply([1, 0, 0, 1, Number(ops[ops.length - 2]) || 0, Number(ops[ops.length - 1]) || 0], state.tlm);
        state.tm = state.tlm.slice();
        return;
      }
      if(op === "Tm" && ops.length >= 6){
        state.tm = ops.slice(-6).map(Number);
        state.tlm = state.tm.slice();
        return;
      }
      if(op === "T*"){
        state.tlm = multiply([1, 0, 0, 1, 0, -state.leading], state.tlm);
        state.tm = state.tlm.slice();
        return;
      }
      if(op === "TL" && ops.length){
        state.leading = Number(ops[ops.length - 1]) || 0;
        return;
      }
      if(op === "Tc" && ops.length){ state.charSpace = Number(ops[ops.length - 1]) || 0; return; }
      if(op === "Tw" && ops.length){ state.wordSpace = Number(ops[ops.length - 1]) || 0; return; }
      if(op === "Tz" && ops.length){ state.hscale = (Number(ops[ops.length - 1]) || 100) / 100; return; }
      if(op === "Ts" && ops.length){ state.rise = Number(ops[ops.length - 1]) || 0; return; }
      if(op === "Tj" && ops.length){
        const value = ops[ops.length - 1];
        await show(value && value.bytes ? value.bytes : new Uint8Array(0));
        return;
      }
      if(op === "TJ" && ops.length){
        const list = ops[ops.length - 1];
        if(Array.isArray(list)){
          for(const item of list){
            if(item && item.bytes) await show(item.bytes);
            else if(typeof item === "number"){
              state.tm = multiply([1, 0, 0, 1, -item / 1000 * state.fontSize, 0], state.tm);
            }
          }
        }
        return;
      }
      if(op === "'" && ops.length){
        state.tlm = multiply([1, 0, 0, 1, 0, -state.leading], state.tlm);
        state.tm = state.tlm.slice();
        const value = ops[ops.length - 1];
        await show(value && value.bytes ? value.bytes : new Uint8Array(0));
        return;
      }
      if(op === '"' && ops.length >= 3){
        state.wordSpace = Number(ops[ops.length - 3]) || 0;
        state.charSpace = Number(ops[ops.length - 2]) || 0;
        state.tlm = multiply([1, 0, 0, 1, 0, -state.leading], state.tlm);
        state.tm = state.tlm.slice();
        const value = ops[ops.length - 1];
        await show(value && value.bytes ? value.bytes : new Uint8Array(0));
        return;
      }
      if(op === "m" && ops.length >= 2){
        const point = apply(state.ctm, Number(ops[ops.length - 2]) || 0, Number(ops[ops.length - 1]) || 0);
        state.path.push(["M", point[0], point[1]]);
        state.current = point;
        state.start = point;
        return;
      }
      if(op === "l" && ops.length >= 2 && state.current){
        const point = apply(state.ctm, Number(ops[ops.length - 2]) || 0, Number(ops[ops.length - 1]) || 0);
        state.path.push(["L", point[0], point[1]]);
        state.current = point;
        return;
      }
      if(op === "c" && ops.length >= 6 && state.current){
        const points = [];
        for(let n = 0; n < 6; n += 2){
          const point = apply(state.ctm, Number(ops[ops.length - 6 + n]) || 0, Number(ops[ops.length - 5 + n]) || 0);
          points.push(point[0], point[1]);
        }
        state.path.push(["C"].concat(points));
        state.current = [points[4], points[5]];
        return;
      }
      if((op === "v" || op === "y") && ops.length >= 4 && state.current){
        const a = state.current;
        const b = apply(state.ctm, Number(ops[ops.length - 4]) || 0, Number(ops[ops.length - 3]) || 0);
        const e = apply(state.ctm, Number(ops[ops.length - 2]) || 0, Number(ops[ops.length - 1]) || 0);
        state.path.push(["C", op === "v" ? a[0] : b[0], op === "v" ? a[1] : b[1], b[0], b[1], e[0], e[1]]);
        state.current = e;
        return;
      }
      if(op === "re" && ops.length >= 4){
        const x = Number(ops[ops.length - 4]) || 0, y = Number(ops[ops.length - 3]) || 0;
        const w = Number(ops[ops.length - 2]) || 0, h = Number(ops[ops.length - 1]) || 0;
        const corners = [apply(state.ctm, x, y), apply(state.ctm, x + w, y), apply(state.ctm, x + w, y + h), apply(state.ctm, x, y + h)];
        state.path.push(["M", corners[0][0], corners[0][1]]);
        for(let n = 1; n < 4; n++) state.path.push(["L", corners[n][0], corners[n][1]]);
        state.path.push(["Z"]);
        state.current = corners[0];
        state.start = corners[0];
        return;
      }
      if(op === "h" && state.start){
        state.path.push(["Z"]);
        state.current = state.start;
        return;
      }
      if(op === "W" || op === "W*"){
        state.pendingClip = true;
        state.pendingEvenOdd = op === "W*";
        return;
      }
      if(op === "S" || op === "s" || op === "f" || op === "F" || op === "f*" ||
         op === "B" || op === "B*" || op === "b" || op === "b*"){
        if(op === "s" || op === "b" || op === "b*") state.path.push(["Z"]);
        if(state.pendingClip && state.path.length){
          state.clips = (state.clips || []).concat([{ path: state.path.slice(), evenodd: !!state.pendingEvenOdd }]);
        }
        state.pendingClip = false;
        paintPath(out, state, op);
        state.path = [];
        state.current = state.start = null;
        return;
      }
      if(op === "n"){
        if(state.pendingClip && state.path.length){
          state.clips = (state.clips || []).concat([{ path: state.path.slice(), evenodd: !!state.pendingEvenOdd }]);
        }
        state.pendingClip = false;
        state.path = [];
        state.current = state.start = null;
        return;
      }
      if(op === "Do" && ops.length){
        const name = ops[ops.length - 1] && ops[ops.length - 1].name;
        const ref = xobjects[name];
        if(!ref) return;
        const obj = await doc.resolve(ref);
        const d = obj && obj.dict ? obj.dict : {};
        const subtype = d.Subtype && d.Subtype.name;
        if(subtype === "Image"){
          try {
            const info = await imageInfo(doc, obj);
            if(info) out.images.push({ info, ctm: state.ctm.slice(), rotate: space.rotate,
              clips: (state.clips || []).slice() });
          } catch(e){ /* skip a picture we cannot decode */ }
          return;
        }
        if(subtype === "Form" && depth < 4){
          try {
            const matrix = await doc.resolve(d.Matrix);
            const formState = cloneState(state);
            formState.path = [];
            if(Array.isArray(matrix) && matrix.length >= 6){
              formState.ctm = multiply(matrix.map(Number), formState.ctm);
            }
            const formResources = d.Resources ? await doc.resolve(d.Resources) : resources;
            const data = await doc.decodeStream(obj);
            await parseContent(doc, formResources, data, space, out, formState, depth + 1);
          } catch(e){}
        }
        return;
      }
    }

    while(at < text.length){
      const code = text.charCodeAt(at);
      if(isWhite(code)){ at++; continue; }
      if(code === 37){
        while(at < text.length && text.charCodeAt(at) !== 10 && text.charCodeAt(at) !== 13) at++;
        continue;
      }
      if(code === 40){
        const value = readLiteral(text, at);
        ops.push({ bytes: value.bytes });
        at = value.i;
        continue;
      }
      if(code === 60 && text[at + 1] === "<"){
        const value = parseValue(text, at);
        ops.push(value.value);
        at = value.i;
        continue;
      }
      if(code === 60){
        const value = readHex(text, at);
        ops.push({ bytes: value.bytes });
        at = value.i;
        continue;
      }
      if(code === 91){
        const value = parseValue(text, at);
        ops.push(value.value);
        at = value.i;
        continue;
      }
      if(code === 47){
        const value = readName(text, at);
        ops.push({ name: value.name });
        at = value.i;
        continue;
      }
      if(code === 93 || code === 62 || code === 41){ at++; continue; }
      if(code === 39 || code === 34){
        await applyOperator(text[at]);
        at++;
        ops = [];
        continue;
      }
      if((code >= 48 && code <= 57) || code === 43 || code === 45 || code === 46){
        const value = readNumber(text, at);
        ops.push(value.value);
        at = value.i;
        continue;
      }
      if(text.startsWith("BI", at) && (at + 2 >= text.length || isWhite(text.charCodeAt(at + 2)) || isDelimiter(text.charCodeAt(at + 2)))){
        const end = text.indexOf("EI", at + 2);
        at = end === -1 ? text.length : end + 2;
        ops = [];
        continue;
      }
      const word = readWord(text, at);
      at = word.i;
      if(!word.word){ at++; continue; }
      await applyOperator(word.word);
      ops = [];
    }

    return state;
  }

  function paintPath(out, state, op){
    if(!state.path.length) return;
    const fill = op !== "S" && op !== "s";
    const stroke = op === "S" || op === "s" || op === "B" || op === "B*" || op === "b" || op === "b*";
    const d = state.path.map(part => {
      if(part[0] === "Z") return "Z";
      if(part[0] === "M") return "M" + part[1].toFixed(2) + " " + part[2].toFixed(2);
      if(part[0] === "L") return "L" + part[1].toFixed(2) + " " + part[2].toFixed(2);
      return "C" + part.slice(1).map(value => Number(value).toFixed(2)).join(" ");
    }).join(" ");
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    state.path.forEach(part => {
      for(let at = 1; at + 1 < part.length; at += 2){
        minX = Math.min(minX, part[at]); maxX = Math.max(maxX, part[at]);
        minY = Math.min(minY, part[at + 1]); maxY = Math.max(maxY, part[at + 1]);
      }
    });
    if(!isFinite(minX)) return;
    const zoom = Math.hypot(state.ctm[0], state.ctm[1]) || 1;
    out.paths.push({
      d, fill: fill ? state.fill : null, stroke: stroke ? state.stroke : null,
      width: Math.max(0.2, state.lineWidth * zoom),
      box: [minX, minY, maxX, maxY],
      clips: (state.clips || []).slice()
    });
  }

  /* A text run outside its clipping path is not painted in the PDF either.
     Keep the test in page space: clip paths and run points are both stored
     after the CTM is applied. Curves are approximated by their end points; a
     rectangle or polygon clip, which is what a page almost always uses, is
     exact. */
  function insideClip(clip, x, y){
    const points = [];
    let start = null;
    for(const part of (clip && clip.path) || []){
      const command = part[0];
      if(command === "M" || command === "L"){
        points.push([part[1], part[2]]);
        if(command === "M") start = [part[1], part[2]];
      } else if(command === "C"){
        points.push([part[part.length - 2], part[part.length - 1]]);
      } else if(command === "Z" && start){
        points.push(start);
      }
    }
    if(points.length < 3) return true;
    let inside = false;
    for(let i = 0, j = points.length - 1; i < points.length; j = i++){
      const xi = points[i][0], yi = points[i][1];
      const xj = points[j][0], yj = points[j][1];
      if(((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / ((yj - yi) || 1e-9) + xi)) inside = !inside;
    }
    return inside;
  }

  function insideClips(clips, x, y){
    return (clips || []).every(clip => insideClip(clip, x, y));
  }

  function lineOf(runs, space){
    runs = (runs || []).filter(run => insideClips(run.clips, run.x, run.y + run.size * 0.35));
    if(!runs.length) return null;
    const sorted = runs.slice().sort((a, b) => a.x - b.x);
    let text = "";
    let end = null;
    let size = 0;
    let left = Infinity, right = -Infinity;
    let colour = "#000000";
    let bold = false, italic = false, font = "";
    for(const run of sorted){
      if(end != null && run.x - end > Math.max(2, run.size * 0.22)) text += " ";
      text += run.text;
      end = run.x + Math.max(0, run.width);
      size = Math.max(size, run.size);
      left = Math.min(left, run.x);
      right = Math.max(right, run.x + Math.max(0, run.width));
      if(run.color) colour = run.color;
      bold = bold || !!run.bold;
      italic = italic || !!run.italic;
      if(!font && run.font) font = run.font;
    }
    const point = percentOf(space, space.map(left, sorted[0].y));
    const endPoint = percentOf(space, space.map(right, sorted[0].y));
    return {
      text: text.replace(/\s+/g, " ").trim(), x: point.x, y: point.y,
      x2: Math.max(point.x + 0.5, endPoint.x), size: Math.round(size * 10) / 10,
      color: colour, bold, italic, font,
      runs: sorted.map(run => ({
        text: run.text, x: run.x, y: run.y, width: run.width, size: run.size,
        color: run.color, bold: !!run.bold, italic: !!run.italic, font: run.font || ""
      }))
    };
  }

  function buildLines(runs, space){
    const lines = [];
    runs.sort((a, b) => b.y - a.y || a.x - b.x);
    for(const run of runs){
      let line = null;
      for(const candidate of lines){
        if(Math.abs(candidate.base - run.y) <= Math.max(2, Math.min(candidate.size, run.size) * 0.35)){
          line = candidate;
          break;
        }
      }
      if(line){
        line.runs.push(run);
        line.base = (line.base * (line.runs.length - 1) + run.y) / line.runs.length;
        line.size = Math.max(line.size, run.size);
      } else {
        lines.push({ base: run.y, size: run.size, runs: [run] });
      }
    }
    return lines.map(line => lineOf(line.runs, space)).filter(line => line && line.text)
      .sort((a, b) => a.y - b.y || a.x - b.x);
  }

  /* ------------------------------------------------- annotations */

  function pdfString(value){
    if(value == null) return "";
    if(value.name) return String(value.name);
    if(typeof value === "number" || typeof value === "boolean") return String(value);
    if(typeof value === "string") return value;
    if(!value.bytes) return "";
    const bytes = bytesOf(value.bytes);
    if(bytes.length >= 2 && bytes[0] === 0xFE && bytes[1] === 0xFF){
      let out = "";
      for(let at = 2; at + 1 < bytes.length; at += 2) out += String.fromCharCode((bytes[at] << 8) | bytes[at + 1]);
      return out;
    }
    try { return new TextDecoder("windows-1252").decode(bytes); }
    catch(e){ return latin1(bytes); }
  }

  function rectBox(rect, space){
    if(!Array.isArray(rect) || rect.length < 4) return null;
    const values = rect.slice(0, 4).map(Number);
    if(values.some(value => !isFinite(value))) return null;
    const corners = [
      space.map(values[0], values[1]), space.map(values[2], values[1]),
      space.map(values[2], values[3]), space.map(values[0], values[3])
    ];
    const xs = corners.map(point => point[0]);
    const ys = corners.map(point => point[1]);
    const left = Math.max(0, Math.min.apply(null, xs));
    const right = Math.min(space.width, Math.max.apply(null, xs));
    const top = Math.max(0, Math.min.apply(null, ys));
    const bottom = Math.min(space.height, Math.max.apply(null, ys));
    if(right - left < 1 || bottom - top < 1) return null;
    return {
      x: left / space.width * 100,
      y: (space.height - bottom) / space.height * 100,
      w: (right - left) / space.width * 100,
      h: (bottom - top) / space.height * 100
    };
  }

  async function fieldOf(doc, annot){
    let node = annot;
    let name = "", value = "", type = "";
    for(let depth = 0; node && depth < 8; depth++){
      if(!name && node.T != null) name = pdfString(await doc.resolve(node.T));
      if(!type && node.FT && node.FT.name) type = node.FT.name;
      if(value === "" && node.V != null) value = pdfString(await doc.resolve(node.V));
      node = node.Parent ? await doc.resolve(node.Parent) : null;
    }
    if(type === "Btn"){
      if(value === "Off") value = "";
      else if(value) value = "\u2612";
    }
    return { name: name.slice(0, 120), value: value.slice(0, 500), type };
  }

  async function readAnnotations(doc, page, space){
    const out = [];
    let dropped = 0, forms = 0, links = 0;
    let list = [];
    try { list = await doc.resolve(page.dict.Annots) || []; } catch(e){ list = []; }
    if(!Array.isArray(list)) list = [list];
    for(const ref of list){
      let annot = null;
      try { annot = await doc.resolve(ref); } catch(e){ dropped++; continue; }
      const d = annot && annot.dict ? annot.dict : annot;
      if(!d || !d.Subtype) { dropped++; continue; }
      const subtype = d.Subtype.name || "";
      let box = null;
      try { box = rectBox(await doc.resolve(d.Rect), space); } catch(e){ box = null; }
      if(subtype === "Widget"){
        forms++;
        let field = { name: "", value: "", type: "" };
        try { field = await fieldOf(doc, d); } catch(e){}
        const text = field.value || field.name;
        if(text && box){
          out.push({ kind: "form", text: text, name: field.name, box });
        } else dropped++;
        continue;
      }
      if(subtype === "Link"){
        links++;
        let uri = "";
        try {
          const action = await doc.resolve(d.A);
          if(action && action.URI){ uri = pdfString(await doc.resolve(action.URI)); }
        } catch(e){}
        if(uri && !/^(https?:|mailto:)/i.test(uri)) uri = "";
        if(box && uri){
          out.push({ kind: "link", text: uri, href: uri, box });
        } else if(box){
          out.push({ kind: "link", text: "Link", href: "", box });
        } else dropped++;
        continue;
      }
      if(subtype === "Text" || subtype === "FreeText" || subtype === "Note" || subtype === "Stamp"){
        let text = "";
        try { text = pdfString(await doc.resolve(d.Contents)); } catch(e){}
        if(!text) try { text = pdfString(await doc.resolve(d.T)); } catch(e){}
        if(text && box) out.push({ kind: "note", text: text.slice(0, 2000), box });
        else dropped++;
        continue;
      }
      dropped++;
    }
    return { annotations: out, dropped, forms, links };
  }

  /* Every text line becomes one box at its page position. The title and body
     stay on the slide as a readable fallback, but the boxes are what the
     editor paints, so the page is not poured into one text frame. */
  /* A table row is often one baseline with wide gaps between columns. Split
     those runs into separate boxes so each column keeps its own x position;
     the title/body fallback still gets the joined line from lines[]. */
  function lineSegments(line){
    const runs = Array.isArray(line.runs) && line.runs.length ? line.runs : [];
    const out = [];
    let current = null;
    runs.forEach(run => {
      if(current && run.x - current.end > Math.max(2, Math.max(current.size, run.size) * 0.8)){
        out.push(current);
        current = null;
      }
      if(!current) current = { runs: [], text: "", x1: Infinity, x2: -Infinity, end: -Infinity, size: 0 };
      if(current.text && run.x - current.end > Math.max(1, run.size * 0.22)) current.text += " ";
      current.text += run.text;
      current.x1 = Math.min(current.x1, run.x);
      current.x2 = Math.max(current.x2, run.x + Math.max(0, run.width));
      current.end = current.x2;
      current.size = Math.max(current.size, run.size);
      current.runs.push(run);
    });
    if(current) out.push(current);
    return out;
  }

  function pageBoxes(lines, space, map, annotations){
    const out = [];
    lines.forEach((line, index) => {
      if(!line.text || out.length >= 320) return;
      const segments = lineSegments(line);
      segments.forEach((segment, part) => {
        if(out.length >= 320) return;
        const first = segment.runs[0] || {};
        const start = percentOf(space, space.map(segment.x1, first.y || 0));
        const end = percentOf(space, space.map(segment.x2, first.y || 0));
        const pageSize = segment.size / space.height * 100;
        const size = pageSize * map.h / 100;
        const x = map.x + start.x * map.w / 100;
        const span = Math.max(1, (end.x - start.x) * map.w / 100 + 0.5);
        const y = map.y + (start.y - pageSize * 0.82) * map.h / 100;
        const h = Math.max(1.4, size * 1.3);
        const text = segment.text.replace(/\s+/g, " ").trim();
        if(!text) return;
        out.push({
          id: "t" + (index + 1) + (segments.length > 1 ? "-" + (part + 1) : ""),
          x: clamp(x, 0, 99), y: clamp(y, 0, 99),
          w: clamp(span, 1, 100 - clamp(x, 0, 99)), h: clamp(h, 1, 100 - clamp(y, 0, 99)),
          html: esc(text), text: text, size: Math.round(size * 100) / 100,
          color: first.color || line.color || "#000000", align: "left",
          bold: segment.runs.some(run => run.bold), italic: segment.runs.some(run => run.italic),
          font: String(first.font || line.font || "").slice(0, 40), kind: "text"
        });
      });
    });
    (annotations || []).forEach((item, index) => {
      if(out.length >= 380) return;
      const box = item.box;
      if(!box) return;
      const x = map.x + box.x * map.w / 100;
      const y = map.y + box.y * map.h / 100;
      const minW = item.kind === "note" ? 24 : 6;
      const minH = item.kind === "note" ? 6 : 1.8;
      const w = Math.max(minW, box.w * map.w / 100);
      const h = Math.max(minH, box.h * map.h / 100);
      out.push({
        id: "a" + (index + 1), x: clamp(x, 0, 99), y: clamp(y, 0, 99),
        w: clamp(w, minW, 100 - clamp(x, 0, 99)), h: clamp(h, minH, 100 - clamp(y, 0, 99)),
        html: item.href
          ? '<a href="' + esc(item.href) + '">' + esc(item.text) + "</a>"
          : esc(item.text),
        text: item.text, size: 1.5, color: item.kind === "note" ? "#6b4f00" : "#1a1a1a",
        align: "left", bold: false, italic: item.kind === "note", font: "",
        kind: item.kind, href: item.href || ""
      });
    });
    return out;
  }

  function vectorSvg(doc, paths, space, options){
    if(!paths.length) return null;
    const kept = [];
    const pageArea = space.width * space.height;
    for(const path of paths){
      if(kept.length >= MAX_PATHS) break;
      const area = Math.max(0, path.box[2] - path.box[0]) * Math.max(0, path.box[3] - path.box[1]);
      if(path.fill && area >= pageArea * 0.96) continue;
      const points = [];
      const nums = path.d.match(/-?\d+(\.\d+)?/g) || [];
      nums.forEach(value => points.push(Number(value)));
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for(let at = 0; at + 1 < points.length; at += 2){
        const point = space.map(points[at], points[at + 1]);
        minX = Math.min(minX, point[0]); maxX = Math.max(maxX, point[0]);
        minY = Math.min(minY, point[1]); maxY = Math.max(maxY, point[1]);
      }
      if(!isFinite(minX) || maxX < 0 || minY < 0 || minX > space.width || minY > space.height) continue;
      kept.push(path);
    }
    if(!kept.length) return null;
    const clipIds = new Map();
    const clipDefs = [];
    function segmentsOf(d){
      const tokens = String(d || "").match(/[MLCZ]|-?\d+(?:\.\d+)?/g) || [];
      const out = [];
      let at = 0;
      while(at < tokens.length){
        const command = tokens[at++];
        if(command === "Z"){ out.push(["Z"]); continue; }
        const count = command === "C" ? 6 : 2;
        const part = [command];
        for(let n = 0; n < count && at < tokens.length; n++) part.push(Number(tokens[at++]));
        out.push(part);
      }
      return out;
    }
    function pathOf(segments){
      return segments.map(part => {
        if(part[0] === "Z") return "Z";
        const values = [];
        for(let at = 1; at + 1 < part.length; at += 2){
          const point = space.map(Number(part[at]), Number(part[at + 1]));
          values.push(point[0].toFixed(2), point[1].toFixed(2));
        }
        return part[0] + values.join(" ");
      }).join(" ");
    }
    function clipId(clip){
      const key = clip.path.map(part => part.join(",")).join(";") + (clip.evenodd ? "e" : "");
      if(clipIds.has(key)) return clipIds.get(key);
      const id = "clip" + (clipIds.size + 1);
      clipIds.set(key, id);
      clipDefs.push('<clipPath id="' + id + '" clipPathUnits="userSpaceOnUse">' +
        '<path d="' + pathOf(clip.path) + '" clip-rule="' + (clip.evenodd ? "evenodd" : "nonzero") + '"/></clipPath>');
      return id;
    }
    let body = "";
    kept.forEach(path => {
      const command = pathOf(segmentsOf(path.d));
      let open = "";
      let close = "";
      (path.clips || []).forEach(clip => {
        open += '<g clip-path="url(#' + clipId(clip) + ')">';
        close = "</g>" + close;
      });
      body += open + '<path d="' + command + '"' +
        (path.fill ? ' fill="' + path.fill + '"' : ' fill="none"') +
        (path.stroke ? ' stroke="' + path.stroke + '" stroke-width="' + path.width.toFixed(2) + '"' : "") +
        '/>' + close;
    });
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + space.width + " " + space.height +
      '" width="' + space.width + '" height="' + space.height + '">' +
      (clipDefs.length ? "<defs>" + clipDefs.join("") + "</defs>" : "") + body + "</svg>";
    return "data:image/svg+xml;base64," + base64(utf8Bytes(svg));
  }

  /* ------------------------------------------------------------- pages */

  async function pageList(doc){
    const root = await doc.resolve(doc.trailer.Root);
    const rootDict = root && root.dict ? root.dict : root;
    if(!rootDict) throw new Error("That file is not a readable PDF.");
    const pagesRef = rootDict.Pages;
    const out = [];
    async function walk(ref, inherited, depth){
      if(depth > 40 || out.length >= MAX_PAGES + 40) return;
      const obj = await doc.resolve(ref);
      const d = obj && obj.dict ? obj.dict : obj;
      if(!d) return;
      const resources = d.Resources ? await doc.resolve(d.Resources) : inherited.resources;
      const box = d.MediaBox ? await doc.resolve(d.MediaBox) : inherited.box;
      const rotate = d.Rotate != null ? Number(await doc.resolve(d.Rotate)) : inherited.rotate;
      if(d.Kids){
        const kids = await doc.resolve(d.Kids);
        for(const kid of (Array.isArray(kids) ? kids : [])) await walk(kid, { resources, box, rotate }, depth + 1);
      } else if(d.Type && d.Type.name === "Page" || d.Contents || box){
        out.push({ dict: d, resources, box: box || [0, 0, 612, 792], rotate: rotate || 0 });
      }
    }
    await walk(pagesRef, { resources: null, box: [0, 0, 612, 792], rotate: 0 }, 0);
    return out;
  }

  async function readPage(doc, page){
    const space = spaceOf(page.box || [0, 0, 612, 792], page.rotate || 0);
    const out = { runs: [], images: [], paths: [] };
    try {
      const data = await contentBytes(doc, page);
      await parseContent(doc, page.resources, data, space, out, initialState(), 0);
    } catch(e){
      /* One broken page must not lose the rest of the document. */
    }
    const lines = buildLines(out.runs.slice(0, MAX_RUNS), space);
    const images = [];
    let bytes = 0;
    for(const item of out.images){
      if(!item.info || !item.info.src) continue;
      const size = item.info.src.length * 0.75;
      if(size > 8 * 1024 * 1024 || bytes + size > MAX_MEDIA) continue;
      bytes += size;
      const corners = [
        apply(item.ctm, 0, 0), apply(item.ctm, 1, 0), apply(item.ctm, 1, 1), apply(item.ctm, 0, 1)
      ].map(point => space.map(point[0], point[1]));
      const xs = corners.map(point => point[0]);
      const ys = corners.map(point => point[1]);
      const left = Math.max(0, Math.min.apply(null, xs));
      const right = Math.min(space.width, Math.max.apply(null, xs));
      const top = Math.max(0, Math.min.apply(null, ys));
      const bottom = Math.min(space.height, Math.max.apply(null, ys));
      if(right - left < 2 || bottom - top < 2) continue;
      images.push({
        src: item.info.src,
        x: left / space.width * 100,
        y: (space.height - bottom) / space.height * 100,
        w: (right - left) / space.width * 100,
        h: (bottom - top) / space.height * 100
      });
    }
    const svg = vectorSvg(doc, out.paths, space, doc.options);
    const annotationInfo = await readAnnotations(doc, page, space);
    const map = fitPage(space.width, space.height);
    const texts = pageBoxes(lines, space, map, annotationInfo.annotations);
    /* A full-page fill is skipped from the vector layer so it does not cover
       the editable text. Keep its colour as the page background instead. */
    let background = "";
    const pageArea = space.width * space.height;
    for(const path of out.paths){
      if(!path.fill || !path.box) continue;
      const area = Math.max(0, path.box[2] - path.box[0]) * Math.max(0, path.box[3] - path.box[1]);
      if(area >= pageArea * 0.96){ background = path.fill; break; }
    }
    return {
      space, lines, images, svg, paths: out.paths.length, texts, background,
      annotations: annotationInfo.annotations, annotationDropped: annotationInfo.dropped,
      forms: annotationInfo.forms, links: annotationInfo.links
    };
  }

  function deckFrom(result, name){
    const slides = result.pages.map((page, index) => {
      const lines = page.lines;
      let title = "";
      let body = "";
      if(lines.length){
        const sizes = lines.map(line => line.size).sort((a, b) => a - b);
        const median = sizes[Math.floor(sizes.length / 2)] || 12;
        const first = lines[0];
        const useTitle = lines.length === 1 || first.size >= median * 1.15 || first.y < 22;
        const titleLine = useTitle ? first : null;
        title = titleLine ? titleLine.text : "";
        body = lines.filter(line => line !== titleLine).map(line => line.text).join("\n");
      }
      if(!title && body){
        const parts = body.split("\n");
        title = parts.shift() || "";
        body = parts.join("\n");
      }
      const images = [];
      if(page.svg) images.push({ id: "v" + index, src: page.svg, x: 0, y: 0, w: 100, h: 100 });
      page.images.forEach((image, at) => {
        images.push({ id: "p" + index + "-" + at, src: image.src, x: image.x, y: image.y, w: image.w, h: image.h });
      });
      const map = fitPage(page.space.width, page.space.height);
      images.forEach(image => {
        image.x = map.x + image.x * map.w / 100;
        image.y = map.y + image.y * map.h / 100;
        image.w = image.w * map.w / 100;
        image.h = image.h * map.h / 100;
      });
      return {
        title: title.slice(0, 500),
        body: body.slice(0, MAX_TEXT),
        titleHtml: "", bodyHtml: "", notes: "",
        img: "", images: images.slice(0, 40), texts: page.texts || [],
        layout: body ? "content" : title ? "title" : "blank",
        tables: [], builds: {}
      };
    });
    const pageBg = result.pages.map(page => page.background).filter(Boolean)[0] || "#ffffff";
    const rgb = /^#([0-9a-f]{6})$/i.exec(pageBg);
    const dark = rgb ? (parseInt(rgb[1].slice(0, 2), 16) * 0.299 +
      parseInt(rgb[1].slice(2, 4), 16) * 0.587 +
      parseInt(rgb[1].slice(4, 6), 16) * 0.114) < 140 : false;
    return {
      accent: "#f2c35b", theme: "crown", index: 0, transition: "none", numbers: false,
      master: { bg: pageBg, ink: dark ? "#f7f4ff" : "#1a1526", font: "", title: 100, body: 100 },
      layouts: {}, slides
    };
  }

  async function read(bytes, options){
    if(bytesOf(bytes).length > 80 * 1024 * 1024) throw new Error("That PDF is larger than 80 MB.");
    const doc = new Doc(bytes, options || {});
    await doc.load();
    const pages = await pageList(doc);
    if(!pages.length) throw new Error("That PDF has no pages Quartet can read.");
    const kept = [];
    for(const page of pages.slice(0, MAX_PAGES)){
      kept.push(await readPage(doc, page));
    }
    return {
      pages: kept,
      pageCount: pages.length,
      textBlocks: kept.reduce((sum, page) => sum + page.lines.length, 0),
      pictures: kept.reduce((sum, page) => sum + page.images.length, 0),
      shapes: kept.reduce((sum, page) => sum + page.paths, 0),
      annotations: kept.reduce((sum, page) => sum + (page.annotations ? page.annotations.length : 0), 0),
      forms: kept.reduce((sum, page) => sum + (page.forms || 0), 0),
      links: kept.reduce((sum, page) => sum + (page.links || 0), 0),
      annotationDropped: kept.reduce((sum, page) => sum + (page.annotationDropped || 0), 0)
    };
  }

  /* --------------------------------------------------------- app bridge */

  function app(){
    return root && root.App ? root.App : null;
  }

  function openDeck(result, name){
    const A = app();
    const label = String(name || "Imported PDF").replace(/\.[a-z0-9]+$/i, "") || "Imported PDF";
    const meta = A.files.create("deck", label, deckFrom(result, label));
    A.apps.slides.open(meta.id);
    const bits = [];
    if(result.textBlocks) bits.push(result.textBlocks + (result.textBlocks === 1 ? " text block" : " text blocks"));
    if(result.pictures) bits.push(result.pictures + (result.pictures === 1 ? " picture" : " pictures"));
    if(result.shapes) bits.push(result.shapes + (result.shapes === 1 ? " shape layer" : " shapes"));
    if(result.forms) bits.push(result.forms + (result.forms === 1 ? " form field" : " form fields"));
    if(result.annotations) bits.push(result.annotations + (result.annotations === 1 ? " annotation" : " annotations"));
    A.toast("Imported " + result.pages.length + (result.pages.length === 1 ? " PDF page" : " PDF pages") +
      (bits.length ? " — " + bits.join(", ") : "") +
      (result.annotationDropped ? " · " + result.annotationDropped + " other annotation" +
        (result.annotationDropped === 1 ? "" : "s") + " skipped" : "") +
      (result.pageCount > result.pages.length ? " (first " + result.pages.length + " of " + result.pageCount + ")" : ""));
    return meta;
  }

  function askPassword(name){
    const A = app();
    return new Promise(resolve => {
      const field = document.createElement("div");
      field.className = "field";
      const label = document.createElement("label");
      label.textContent = "Password for " + String(name || "this PDF");
      const input = document.createElement("input");
      input.type = "password";
      input.autocomplete = "off";
      field.append(label, input);
      input.addEventListener("keydown", e => {
        if(e.key === "Enter"){
          e.preventDefault();
          const ok = document.querySelector(".modal-foot .tb.primary");
          if(ok) ok.click();
        }
      });
      A.ui.modal({
        title: "This PDF is protected",
        body: field,
        actions: [
          { label: "Cancel" },
          { label: "Open", primary: true, getValue: () => input.value || null }
        ]
      }).then(value => resolve(value == null ? null : String(value)));
      setTimeout(() => input.focus(), 60);
    });
  }

  async function readWithPassword(bytes, name, first){
    let password = first == null ? null : String(first);
    for(let attempt = 0; attempt < 3; attempt++){
      try {
        const result = await read(bytes, password == null ? undefined : { password });
        return { result };
      } catch(error){
        if(!error || error.code !== "PDF_PASSWORD") throw error;
        const next = await askPassword(name);
        if(next == null) return { canceled: true };
        password = next;
      }
    }
    const error = new Error("That password did not open the PDF.");
    error.code = "PDF_PASSWORD";
    throw error;
  }

  async function importBytes(bytes, name, password){
    const opened = await readWithPassword(bytes, name, password);
    if(opened.canceled) return null;
    return openDeck(opened.result, name);
  }

  async function pickAndImport(){
    const A = app();
    const desktop = root && root.desktop;
    if(!desktop || !desktop.formats || !desktop.formats.pick){
      A.toast("PDF import needs the Quartet desktop app.");
      return { ok: true };
    }
    const picked = await desktop.formats.pick({ title: "Import a PDF", extensions: ["pdf"] });
    if(!picked || picked.canceled) return { ok: true, canceled: true };
    if(!picked.ok){
      A.toast(picked.error || "That PDF could not be read.");
      return { ok: true };
    }
    try {
      const opened = await readWithPassword(picked.bytes, picked.name);
      if(opened.canceled) return { ok: true, canceled: true };
      const result = opened.result;
      const hasContent = result.pages.some(page =>
        (page.texts && page.texts.length) || page.lines.length || page.images.length || page.svg);
      if(!hasContent) return { ok: false, fallback: true, error: "That PDF has no editable page content." };
      const meta = openDeck(result, picked.name);
      return { ok: true, meta };
    } catch(error){
      const message = error && error.message ? error.message : "That PDF could not be read.";
      if(error && error.code === "PDF_PASSWORD"){
        A.toast(message);
        return { ok: true, canceled: true };
      }
      A.toast("The PDF text could not be read. Falling back to page images.");
      return { ok: false, fallback: true, error: message };
    }
  }

  const api = { read, deckFrom, importBytes, pickAndImport, spaceOf, parseCMap, parseContent, Doc };

  if(root && root.App){
    root.App.pdfEdit = api;
    if(root.App.importers){
      root.App.importers.register({
        id: "pdf-slides", app: "slides", label: "PDF", exts: ["pdf"],
        run(ctx){
          return api.importBytes(ctx.bytes, ctx.name);
        }
      });
    }
  }
  if(typeof module === "object" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : null);
