(function(root){
  "use strict";

  /* Word 97-2003 (.doc/.dot) is a compound file. The "WordDocument" stream
     holds the FIB, the text pieces and the formatting FKPs; the table stream
     ("0Table"/"1Table") holds the piece table and the property PLCFs; pictures
     live in the "Data" stream. This reader keeps paragraph and character
     formatting (bold, italic, underline, strike, size, colour, alignment,
     indents), simple tables, inline pictures and field results. Shapes,
     metafiles, headers and numbering definitions are counted, never guessed. */

  const Cfb = (root && root.App && root.App.formats && root.App.formats.cfb) ||
    (typeof require === "function" ? require("./cfb.js") : null);
  const CP1252 = new TextDecoder("windows-1252");

  const MAX_PICTURES = 12;
  const PICTURE_BYTES = 2.5 * 1024 * 1024;
  const MAX_PICTURE_BYTES = 900 * 1024;

  function u16(bytes, at){ return bytes[at] | (bytes[at + 1] << 8); }
  function i16(bytes, at){ const v = u16(bytes, at); return v & 0x8000 ? v - 0x10000 : v; }
  function u32(bytes, at){
    return (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
  }
  function utf16(bytes, at, chars){
    let out = "";
    for(let i = 0; i < chars; i++){
      const code = u16(bytes, at + i * 2);
      if(!code) break;
      out += String.fromCharCode(code);
    }
    return out;
  }
  function esc(value){
    return String(value || "").replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function labelOf(name){
    const label = String(name || "Imported document").replace(/\.[a-z0-9]{1,10}$/i, "").trim();
    return (label || "Imported document").slice(0, 80);
  }
  function clamp(value, low, high){ return Math.max(low, Math.min(high, value)); }

  /* --------------------------------------------------------- container */

  function tableStream(entries, word){
    const flags = u16(word, 0x0A);
    const first = (flags & 0x0200) ? "1Table" : "0Table";
    const second = first === "1Table" ? "0Table" : "1Table";
    return entries[first] || entries[second] || null;
  }

  /* ------------------------------------------------------------- CLX */

  function clxOf(table, fcClx, lcbClx){
    if(!lcbClx || fcClx + lcbClx > table.length) return null;
    const clx = table.subarray(fcClx, fcClx + lcbClx);
    let at = 0;
    while(at < clx.length){
      const kind = clx[at];
      if(kind === 0x01){
        if(at + 3 > clx.length) break;
        at += 3 + u16(clx, at + 1);
      } else if(kind === 0x02){
        if(at + 5 > clx.length) break;
        const size = u32(clx, at + 1);
        const start = at + 5;
        return clx.subarray(start, Math.min(clx.length, start + size));
      } else {
        break;
      }
    }
    return null;
  }

  /* A PCD stores the file offset times two with bit 30 set for one-byte
     (cp1252) pieces. UTF-16 pieces store the byte offset directly. */
  function pieces(word, table, fcClx, lcbClx){
    const plc = clxOf(table, fcClx, lcbClx);
    if(!plc || plc.length < 16) throw new Error("That Word file has no readable text table.");
    const count = Math.floor((plc.length - 4) / 12);
    if(count < 1) throw new Error("That Word file has no readable text table.");
    const out = [];
    for(let i = 0; i < count; i++){
      const cpStart = u32(plc, i * 4);
      const cpEnd = u32(plc, (i + 1) * 4);
      const chars = cpEnd - cpStart;
      if(chars <= 0) continue;
      const pcd = 4 * (count + 1) + i * 8;
      const fc = u32(plc, pcd + 2);
      const compressed = (fc & 0x40000000) !== 0;
      const offset = (fc & 0x3FFFFFFF) >>> (compressed ? 1 : 0);
      const bytes = compressed ? chars : chars * 2;
      if(offset + bytes > word.length) continue;
      out.push({
        cpStart: cpStart,
        cpEnd: cpEnd,
        fcStart: offset,
        compressed: compressed,
        text: compressed
          ? CP1252.decode(word.subarray(offset, offset + chars))
          : utf16(word, offset, chars)
      });
    }
    return out;
  }

  /* ------------------------------------------------------------ sprms */
  /* A sprm is a 2-byte opcode plus an operand whose size depends on the
     top three bits. Variable-length operands carry one length byte. */
  function eachSprm(grpprl, visit){
    let at = 0;
    while(at + 2 <= grpprl.length){
      const sprm = grpprl[at] | (grpprl[at + 1] << 8);
      const spra = sprm >>> 13;
      let size = 0;
      at += 2;
      if(spra === 6){
        if(at >= grpprl.length) break;
        size = grpprl[at];
        at++;
      } else {
        size = spra === 0 || spra === 1 ? 1 : spra === 3 ? 4 : spra === 7 ? 3 : 2;
      }
      if(at + size > grpprl.length) break;
      visit(sprm, grpprl, at, size);
      at += size;
    }
  }

  /* Word's indexed colours, as used by sprmCIco. 0 is automatic. */
  const ICO = {
    1: "#000000", 2: "#0000ff", 3: "#00ffff", 4: "#00ff00", 5: "#ff00ff",
    6: "#ff0000", 7: "#ffff00", 8: "#ffffff", 9: "#00008b", 10: "#008b8b",
    11: "#008000", 12: "#8b008b", 13: "#8b0000", 14: "#808000", 15: "#808080",
    16: "#c0c0c0"
  };
  const HIGHLIGHT = {
    1: "#000000", 2: "#0000ff", 3: "#00ffff", 4: "#00ff00", 5: "#ff00ff",
    6: "#ff0000", 7: "#ffff00", 8: "#ffffff", 9: "#00008b", 10: "#008b8b",
    11: "#008000", 12: "#8b008b", 13: "#8b0000", 14: "#808000", 15: "#808080",
    16: "#c0c0c0"
  };

  function chpxProps(grpprl){
    const props = {};
    eachSprm(grpprl, (sprm, data, at) => {
      switch(sprm){
        case 0x0835: props.bold = data[at] === 1 || data[at] === 0x81; break;
        case 0x0836: props.italic = data[at] === 1 || data[at] === 0x81; break;
        case 0x0837: props.strike = data[at] === 1 || data[at] === 0x81; break;
        case 0x2A3E: props.underline = data[at] !== 0; break;
        case 0x4A43: props.size = u16(data, at); break;
        case 0x2A42: if(ICO[data[at]]) props.color = ICO[data[at]]; break;
        case 0x2A0C: if(HIGHLIGHT[data[at]]) props.highlight = HIGHLIGHT[data[at]]; break;
        case 0x2A48: if(data[at] === 1) props.vert = "super"; else if(data[at] === 2) props.vert = "sub"; break;
        case 0x6A03: props.picture = u32(data, at); break;
        case 0x0855: props.special = data[at] === 1 || data[at] === 0x81; break;
        default: break;
      }
    });
    return props;
  }

  function papxProps(grpprl){
    const props = {};
    if(grpprl.length >= 2) props.istd = u16(grpprl, 0);
    eachSprm(grpprl.subarray(2), (sprm, data, at) => {
      switch(sprm){
        case 0x2403: props.align = ["left", "center", "right", "justify"][data[at]] || ""; break;
        case 0x840F: props.indentLeft = i16(data, at); break;
        case 0x8411: props.indentFirst = i16(data, at); break;
        case 0x840E: props.indentRight = i16(data, at); break;
        case 0xA413: props.spaceBefore = u16(data, at); break;
        case 0xA414: props.spaceAfter = u16(data, at); break;
        case 0x2416: props.inTable = data[at] === 1 || data[at] === 0x81; break;
        case 0x2417: props.ttp = data[at] === 1 || data[at] === 0x81; break;
        case 0x2640: props.outline = data[at]; break;
        case 0x260A: props.ilvl = data[at]; break;
        case 0x460B: props.ilfo = u16(data, at); break;
        case 0x2405: props.keepNext = data[at] === 1 || data[at] === 0x81; break;
        default: break;
      }
    });
    return props;
  }

  /* -------------------------------------------------------- property FKPs */

  function plcRuns(word, table, fcOffset, lcbOffset, kind){
    const fc = u32(word, fcOffset);
    const lcb = u32(word, lcbOffset);
    if(!lcb || fc + lcb > table.length) return [];
    const count = Math.floor((lcb - 4) / 8);
    if(count < 1) return [];
    const pns = [];
    for(let i = 0; i < count; i++) pns.push(u32(table, fc + (count + 1) * 4 + i * 4));
    const runs = [];
    pns.forEach(pn => {
      const base = pn * 512;
      if(base + 512 > word.length) return;
      const crun = word[base + 511];
      if(!crun || crun > 100) return;
      for(let i = 0; i < crun; i++){
        const fcStart = u32(word, base + i * 4);
        const fcEnd = u32(word, base + (i + 1) * 4);
        let props = {};
        if(kind === "chpx"){
          const at = base + word[base + (crun + 1) * 4 + i] * 2;
          const cb = word[at];
          if(cb > 0 && at + 1 + cb <= base + 512) props = chpxProps(word.subarray(at + 1, at + 1 + cb));
        } else {
          const bx = base + (crun + 1) * 4 + i * 13;
          const offset = word[bx];
          if(offset){
            const at = base + offset * 2;
            let cb = word[at];
            let body;
            if(cb === 0){
              cb = word[at + 1] * 2;
              body = word.subarray(at + 2, Math.min(base + 512, at + 2 + cb));
            } else {
              cb = cb * 2 - 1;
              body = word.subarray(at + 1, Math.min(base + 512, at + 1 + cb));
            }
            props = papxProps(body);
          }
        }
        if(fcEnd > fcStart) runs.push({ start: fcStart, end: fcEnd, props: props });
      }
    });
    runs.sort((a, b) => a.start - b.start);
    return runs;
  }

  function runAt(runs, fc){
    let low = 0, high = runs.length - 1, found = null;
    while(low <= high){
      const mid = (low + high) >> 1;
      const run = runs[mid];
      if(fc < run.start) high = mid - 1;
      else if(fc >= run.end) low = mid + 1;
      else { found = run; break; }
    }
    return found ? found.props : null;
  }

  /* ----------------------------------------------------------- pictures */

  function base64(bytes){
    let out = "";
    const chunk = 0x8000;
    for(let at = 0; at < bytes.length; at += chunk){
      out += String.fromCharCode.apply(null, bytes.subarray(at, at + chunk));
    }
    return btoa(out);
  }

  function dibToBmp(dib){
    if(dib.length < 40) return null;
    const header = u32(dib, 0);
    if(header < 40 || header + 14 > dib.length) return null;
    const bits = u16(dib, 14);
    if(bits !== 1 && bits !== 4 && bits !== 8 && bits !== 16 && bits !== 24 && bits !== 32) return null;
    let palette = bits <= 8 ? (1 << bits) * 4 : 0;
    if(bits === 16 || bits === 32){
      if(u32(dib, 16) === 3) palette = 12;
    }
    const offset = 14 + header + palette;
    if(offset > 14 + dib.length) return null;
    const out = new Uint8Array(14 + dib.length);
    out[0] = 0x42; out[1] = 0x4D;
    out[2] = out.length & 0xFF; out[3] = (out.length >>> 8) & 0xFF;
    out[4] = (out.length >>> 16) & 0xFF; out[5] = (out.length >>> 24) & 0xFF;
    out[10] = offset & 0xFF; out[11] = (offset >>> 8) & 0xFF;
    out[12] = (offset >>> 16) & 0xFF; out[13] = (offset >>> 24) & 0xFF;
    out.set(dib, 14);
    return out;
  }

  const BLIP = {
    0xF01D: { mime: "image/jpeg", ext: "jpg" },
    0xF02A: { mime: "image/jpeg", ext: "jpg" },
    0xF01E: { mime: "image/png", ext: "png" },
    0xF01F: { mime: "image/bmp", ext: "bmp" }
  };

  function eachRecord(bytes, start, end, visit){
    let at = start;
    let guard = 0;
    while(at + 8 <= end && guard++ < 20000){
      const verInst = u16(bytes, at);
      const type = u16(bytes, at + 2);
      const length = u32(bytes, at + 4);
      const body = at + 8;
      if(body + length > end) break;
      if(visit(type, verInst >>> 4, verInst & 0xF, body, length) === false) return;
      if((verInst & 0xF) === 0xF) eachRecord(bytes, body, body + length, visit);
      at = body + length;
    }
  }

  function blipOf(bytes, start, end){
    let found = null;
    eachRecord(bytes, start, end, (type, instance, ver, body, length) => {
      const kind = BLIP[type];
      if(!kind || found) return;
      const twoUid = (type === 0xF01D || type === 0xF02A) &&
        (instance === 0x46B || instance === 0x6E3) ||
        type === 0xF01E && instance === 0x6E1;
      const skip = (twoUid ? 32 : 16) + 1;
      if(length <= skip) return;
      let data = bytes.subarray(body + skip, body + length);
      if(type === 0xF01F){
        const bmp = dibToBmp(data);
        if(!bmp) return;
        data = bmp;
      }
      found = { mime: kind.mime, ext: kind.ext, bytes: data };
      return false;
    });
    return found;
  }

  function pictureAt(data, offset){
    if(!data || offset < 0 || offset + 8 > data.length) return null;
    const lcb = u32(data, offset);
    if(!lcb || offset + lcb > data.length + 4) return null;
    const end = Math.min(data.length, offset + lcb);
    const mm = u16(data, offset + 6);
    let start = offset + 68;
    if(mm === 0x0066 && start < end){
      const nameLength = data[start];
      start += 1 + nameLength;
    }
    if(start >= end) return null;
    const blip = blipOf(data, start, end);
    if(blip) return blip;

    /* Word 97 wraps the picture in an OfficeArt shape and an FBSE. The BLIP
       can sit inside that block without its own record header, so scan for a
       browser-readable image signature and keep the rest of the PICF range. */
    const found = imageBetween(data, start, end);
    if(found) return found;
    if(u32(data, start) >= 40){
      const bmp = dibToBmp(data.subarray(start, end));
      if(bmp) return { mime: "image/bmp", ext: "bmp", bytes: bmp };
    }
    return null;
  }

  function endOfImage(bytes, at, kind){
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
    if(kind === "bmp") return Math.min(bytes.length, at + u32(bytes, at + 2));
    return bytes.length;
  }

  function imageBetween(bytes, start, end){
    for(let at = start; at + 8 <= end; at++){
      let kind = "";
      if(bytes[at] === 0x89 && bytes[at + 1] === 0x50 && bytes[at + 2] === 0x4E && bytes[at + 3] === 0x47) kind = "png";
      else if(bytes[at] === 0xFF && bytes[at + 1] === 0xD8 && bytes[at + 2] === 0xFF) kind = "jpg";
      else if(bytes[at] === 0x47 && bytes[at + 1] === 0x49 && bytes[at + 2] === 0x46 && bytes[at + 3] === 0x38) kind = "gif";
      else if(bytes[at] === 0x42 && bytes[at + 1] === 0x4D) kind = "bmp";
      if(!kind) continue;
      const finish = endOfImage(bytes, at, kind);
      if(finish <= at + 8) continue;
      return {
        mime: kind === "jpg" ? "image/jpeg" : "image/" + kind,
        ext: kind,
        bytes: bytes.subarray(at, Math.min(end, finish))
      };
    }
    return null;
  }

  /* ---------------------------------------------------------- HTML bits */

  function styleKey(props){
    return [props.bold ? "b" : "", props.italic ? "i" : "", props.underline ? "u" : "",
      props.strike ? "s" : "", props.size || "", props.color || "", props.highlight || "",
      props.vert || ""].join("|");
  }

  function runHtml(text, props){
    if(!text) return "";
    const style = [];
    if(props.size) style.push("font-size:" + (props.size / 2) + "pt");
    if(props.color) style.push("color:" + props.color);
    if(props.highlight) style.push("background-color:" + props.highlight);
    if(props.vert === "super") style.push("vertical-align:super;font-size:smaller");
    if(props.vert === "sub") style.push("vertical-align:sub;font-size:smaller");
    let html = esc(text);
    if(props.strike) html = "<s>" + html + "</s>";
    if(props.underline) html = "<u>" + html + "</u>";
    if(props.italic) html = "<i>" + html + "</i>";
    if(props.bold) html = "<b>" + html + "</b>";
    if(style.length) html = '<span style="' + style.join(";") + '">' + html + "</span>";
    return html;
  }

  function paragraphHtml(inner, pap){
    const style = [];
    if(pap.align) style.push("text-align:" + pap.align);
    if(pap.indentLeft) style.push("margin-left:" + (pap.indentLeft / 20) + "pt");
    if(pap.indentRight) style.push("margin-right:" + (pap.indentRight / 20) + "pt");
    if(pap.indentFirst) style.push("text-indent:" + (pap.indentFirst / 20) + "pt");
    if(pap.spaceBefore) style.push("margin-top:" + (pap.spaceBefore / 20) + "pt");
    if(pap.spaceAfter) style.push("margin-bottom:" + (pap.spaceAfter / 20) + "pt");
    const heading = pap.istd >= 1 && pap.istd <= 9 ? Math.min(6, pap.istd) :
      (pap.outline != null && pap.outline > 0 && pap.outline <= 9 ? Math.min(6, pap.outline) : 0);
    const tag = heading ? "h" + heading : "p";
    const attr = style.length ? ' style="' + style.join(";") + '"' : "";
    return "<" + tag + attr + ">" + (inner || "<br>") + "</" + tag + ">";
  }

  function tableHtml(rows){
    const cell = "border:1px solid #bfc5ce;padding:5pt 8pt;vertical-align:top";
    const out = rows.map((cells, row) => "<tr>" + cells.map(html =>
      (row === 0
        ? "<th style=\"" + cell + ";background:#f3f6fa;font-weight:700\">"
        : "<td style=\"" + cell + "\">") +
      (html || "<br>") + (row === 0 ? "</th>" : "</td>")).join("") + "</tr>");
    return '<table class="imported" style="border-collapse:collapse;margin:10pt 0">' + out.join("") + "</table>";
  }

  /* A plain-text fallback for callers that already have the character stream
     but no property tables. It keeps the old paragraph/field handling. */
  function toHtml(text){
    const skipped = { tables: 0, pictures: 0, fields: 0, shapes: 0 };
    let html = "";
    let paragraph = "";
    let paragraphs = 0;
    const instruction = [];

    function flush(){
      const clean = paragraph.replace(/[ \t]+$/, "");
      html += "<p>" + (clean || "<br>") + "</p>";
      if(clean) paragraphs++;
      paragraph = "";
    }

    for(let at = 0; at < text.length; at++){
      const code = text.charCodeAt(at);
      if(code === 0x13){ skipped.fields++; instruction.push(true); continue; }
      if(code === 0x14){
        if(instruction.length) instruction[instruction.length - 1] = false;
        continue;
      }
      if(code === 0x15){
        if(instruction.length) instruction.pop();
        continue;
      }
      if(instruction.indexOf(true) !== -1) continue;

      if(code === 0x0D){ flush(); continue; }
      if(code === 0x0C){ flush(); html += "<p><br></p>"; continue; }
      if(code === 0x0B){ paragraph += "<br>"; continue; }
      if(code === 0x07){ skipped.tables++; paragraph += " "; continue; }
      if(code === 0x01 || code === 0x08){ skipped.pictures++; continue; }
      if(code === 0x1E){ paragraph += "-"; continue; }
      if(code === 0x1F) continue;
      if(code === 0x09){ paragraph += " "; continue; }
      if(code < 0x20) continue;
      paragraph += esc(text[at]);
    }
    if(paragraph) flush();
    if(!html) html = "<p><br></p>";
    return { html, paragraphs, skipped };
  }

  /* ------------------------------------------------------------- reader */

  function readDoc(entries){
    const word = entries && entries.WordDocument;
    if(!word) throw new Error("That file has no Word document stream.");
    const table = tableStream(entries, word);
    if(!table) throw new Error("That Word file has no table stream.");
    const fcClx = u32(word, 0x01A2);
    const lcbClx = u32(word, 0x01A6);
    if(!lcbClx) throw new Error("That Word file has no readable text table.");
    const chunks = pieces(word, table, fcClx, lcbClx);
    if(!chunks.length) throw new Error("That Word file has no readable text table.");

    const chpx = plcRuns(word, table, 0x9A + 12 * 8, 0x9A + 12 * 8 + 4, "chpx");
    const papx = plcRuns(word, table, 0x9A + 13 * 8, 0x9A + 13 * 8 + 4, "papx");
    const data = entries.Data || new Uint8Array(0);

    const skipped = { tables: 0, pictures: 0, fields: 0, shapes: 0 };
    const budget = { count: 0, bytes: 0 };
    let html = "";
    let paragraphs = 0;
    let characters = 0;
    let inner = "";
    let segmentText = "";
    let segmentProps = null;
    let lastPap = {};
    let tableOpen = false;
    let tableRows = [];
    let tableCells = [];
    let tableCellHtml = "";
    const instruction = [];

    function pictureHtml(offset){
      if(budget.count >= MAX_PICTURES){ skipped.pictures++; return ""; }
      const picture = pictureAt(data, offset);
      if(!picture){ skipped.pictures++; return ""; }
      if(picture.bytes.length > MAX_PICTURE_BYTES || budget.bytes + picture.bytes.length > PICTURE_BYTES){
        skipped.pictures++;
        return "";
      }
      budget.count++;
      budget.bytes += picture.bytes.length;
      return '<img src="data:' + picture.mime + ";base64," + base64(picture.bytes) +
        '" alt="Imported picture" style="max-width:100%;height:auto">';
    }

    function pushText(text, props){
      if(segmentProps && styleKey(segmentProps) === styleKey(props)){
        segmentText += text;
        return;
      }
      flushRun();
      segmentProps = props;
      segmentText = text;
    }

    function flushRun(){
      if(!segmentText) return;
      inner += runHtml(segmentText, segmentProps || {});
      segmentText = "";
      segmentProps = null;
    }

    function resetParagraph(){
      inner = "";
      segmentText = "";
      segmentProps = null;
    }

    function flushParagraph(pap, cellMark){
      flushRun();
      const content = inner.replace(/^[ \t]+|[ \t]+$/g, "");
      const text = content.replace(/^\s+|\s+$/g, "");
      const empty = !text || text === "<br>";
      if(tableOpen && !pap.inTable){
        html += tableHtml(tableRows);
        tableOpen = false;
        tableRows = [];
        tableCells = [];
        tableCellHtml = "";
      }
      if(tableOpen || pap.inTable){
        if(!tableOpen){
          tableOpen = true;
          tableRows = [];
          tableCells = [];
          tableCellHtml = "";
        }
        if(cellMark){
          if(!pap.ttp){
            if(!empty) tableCellHtml += paragraphHtml(content, pap);
            tableCells.push(tableCellHtml);
            tableCellHtml = "";
          } else if(tableCells.length){
            tableRows.push(tableCells);
            tableCells = [];
          }
        } else {
          tableCellHtml += paragraphHtml(content, pap) || "";
        }
        resetParagraph();
        return;
      }
      html += paragraphHtml(content, pap);
      if(!empty) paragraphs++;
      resetParagraph();
    }

    chunks.forEach(chunk => {
      for(let i = 0; i < chunk.text.length; i++){
        const ch = chunk.text[i];
        const code = ch.charCodeAt(0);
        const fc = chunk.compressed ? chunk.fcStart + i : chunk.fcStart + i * 2;
        const chp = runAt(chpx, fc) || {};
        const pap = runAt(papx, fc) || {};
        lastPap = pap;
        characters++;
        if(code === 0x13){ skipped.fields++; instruction.push(true); continue; }
        if(code === 0x14){
          if(instruction.length) instruction[instruction.length - 1] = false;
          continue;
        }
        if(code === 0x15){
          if(instruction.length) instruction.pop();
          continue;
        }
        if(instruction.indexOf(true) !== -1) continue;

        if(code === 0x0D){ flushParagraph(pap, false); continue; }
        if(code === 0x07){
          if(pap.inTable){ flushParagraph(pap, true); }
          else { skipped.tables++; pushText(" ", {}); }
          continue;
        }
        if(code === 0x0C){
          flushParagraph(pap, false);
          html += "<p><br></p>";
          continue;
        }
        if(code === 0x0B){ pushText("\n", {}); continue; }
        if(code === 0x01){
          if(chp.picture != null){
            flushRun();
            inner += pictureHtml(chp.picture);
          } else {
            skipped.pictures++;
          }
          continue;
        }
        if(code === 0x08){ skipped.shapes++; continue; }
        if(code === 0x1E){ pushText("-", {}); continue; }
        if(code === 0x1F) continue;
        if(code === 0x09){ pushText(" ", chp); continue; }
        if(code < 0x20) continue;
        pushText(ch, chp);
      }
    });
    if(segmentText || inner) flushParagraph(lastPap, false);
    if(tableOpen){
      html += tableHtml(tableRows);
      tableOpen = false;
    }
    if(!html) html = "<p><br></p>";

    return {
      html: html,
      paragraphs: paragraphs,
      characters: characters,
      pictures: budget.count,
      skipped: skipped
    };
  }

  function readContainer(bytes){
    const file = Cfb.parse(bytes);
    const names = file.names();
    const entries = {};
    names.forEach(name => {
      const stream = file.stream(name);
      if(stream) entries[name] = stream;
    });
    return entries;
  }

  function droppedText(skipped){
    const parts = [];
    if(skipped.pictures) parts.push(skipped.pictures + (skipped.pictures === 1 ? " picture" : " pictures"));
    if(skipped.tables) parts.push("table layout");
    if(skipped.fields) parts.push(skipped.fields + (skipped.fields === 1 ? " field" : " fields"));
    if(skipped.shapes) parts.push(skipped.shapes + (skipped.shapes === 1 ? " drawn shape" : " drawn shapes"));
    return parts.join(", ");
  }

  function importDoc(ctx){
    const A = root && root.App;
    /* A .doc is not a ZIP, so the picker hands over raw bytes. Tests and a
       container-aware caller may pass the streams directly. */
    const entries = ctx.entries && ctx.entries.WordDocument ? ctx.entries : readContainer(ctx.bytes);
    const parsed = readDoc(entries);
    const meta = A.apps.docs.createWith(parsed.html, labelOf(ctx.name));
    const dropped = droppedText(parsed.skipped);
    const kept = parsed.pictures ? " · " + parsed.pictures + (parsed.pictures === 1 ? " picture kept" : " pictures kept") : "";
    A.toast("Imported " + parsed.paragraphs + (parsed.paragraphs === 1 ? " paragraph" : " paragraphs") +
      kept + (dropped ? " · " + dropped + " not kept" : ""));
    return meta;
  }

  const api = { read: readDoc, readContainer, toHtml };

  if(root && root.App && root.App.importers){
    root.App.importers.register({
      id: "legacy-word",
      app: "docs",
      label: "Word 97-2003 document",
      exts: ["doc", "dot"],
      run: importDoc
    });
  }
  if(root && root.App){
    root.App.formats = root.App.formats || {};
    root.App.formats.doc = api;
  }
  if(typeof module === "object" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : null);
