"use strict";

/* A renderer-side probe for the Slides board cards. Stringified and run inside
   the app window by desktop/main.js, so it only uses App/document/window. */
async function probe(){
  var out = {};
  var view = document.getElementById("view-slides");
  document.querySelectorAll(".view").forEach(function(v){ v.classList.toggle("active", v === view); });
  var png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

  var deck = App.Files.create("deck", "__smoke slides", {
    accent: "#c43e1c", theme: "crown", index: 0, transition: "fade", numbers: true,
    master: { bg: "#ffffff", ink: "#241f35", font: "", title: 100, body: 100 },
    layouts: { title: { bg: "#123456", ink: "#ffffff", font: "", title: 120, body: null } },
    slides: [
      { title: "Opening", body: "", titleHtml: "", bodyHtml: "", notes: "Speaker note one",
        img: "", layout: "title", builds: {}, tables: [], images: [] },
      { title: "Closing", body: "A point", titleHtml: "", bodyHtml: "", notes: "Speaker note two",
        img: "", layout: "content", builds: { body: "fade" }, tables: [], images: [] }
    ]
  });
  App.apps.slides.open(deck.id);
  var stage = document.querySelector(".stage .slide");
  out.titleBg = stage ? stage.style.getPropertyValue("--slide-bg") : "";
  out.titleScale = stage ? stage.style.getPropertyValue("--master-title") : "";
  var thumbs = document.querySelectorAll("#thumbs .thumb");
  if(thumbs[1]) thumbs[1].click();
  var stage2 = document.querySelector(".stage .slide");
  out.contentBg = stage2 ? stage2.style.getPropertyValue("--slide-bg") : "";
  out.contentScale = stage2 ? stage2.style.getPropertyValue("--master-title") : "";

  document.getElementById("slide-table").click();
  var cell = document.querySelector('#slide-tables td[data-r="1"][data-c="0"]');
  if(cell){
    cell.textContent = "Q1";
    cell.dispatchEvent(new Event("input", { bubbles: true }));
  }
  var head = document.querySelector("#slide-tables th");
  out.headerFill = head ? getComputedStyle(head).backgroundColor : "";
  App.apps.slides.commit();
  var saved = App.Files.get(deck.id);
  out.savedLayout = saved && saved.layouts && saved.layouts.title ? saved.layouts.title.bg : "";
  out.savedTable = saved && saved.slides[1].tables[0] ? saved.slides[1].tables[0].cells[1][0] : "";
  out.tables = App.apps.slides.tables();

  function unzip(data){
    var dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    var eocd = -1;
    for(var i = data.length - 22; i >= Math.max(0, data.length - 66000); i--){
      if(dv.getUint32(i, true) === 0x06054b50){ eocd = i; break; }
    }
    var files = {};
    if(eocd < 0) return files;
    var count = dv.getUint16(eocd + 10, true), at = dv.getUint32(eocd + 16, true);
    var dec = new TextDecoder();
    for(var k = 0; k < count; k++){
      var nameLen = dv.getUint16(at + 28, true), extra = dv.getUint16(at + 30, true);
      var comment = dv.getUint16(at + 32, true), size = dv.getUint32(at + 24, true);
      var local = dv.getUint32(at + 42, true);
      var name = dec.decode(data.subarray(at + 46, at + 46 + nameLen));
      var ln = dv.getUint16(local + 26, true), le = dv.getUint16(local + 28, true);
      files[name] = dec.decode(data.subarray(local + 30 + ln + le, local + 30 + ln + le + size));
      at += 46 + nameLen + extra + comment;
    }
    return files;
  }

  var bytes = await App.apps.slides.buildPptx();
  var zip = unzip(bytes);
  var s1 = zip["ppt/slides/slide1.xml"] || "";
  var s2 = zip["ppt/slides/slide2.xml"] || "";
  out.pptxBytes = bytes.length;
  var bin = "";
  for(var bi = 0; bi < bytes.length; bi += 0x8000){
    bin += String.fromCharCode.apply(null, bytes.subarray(bi, bi + 0x8000));
  }
  out.pptxData = btoa(bin);
  out.pptxParts = !!s1 && !!s2;
  out.timing = /<p:timing>/.test(s2) && /nodeType="clickEffect"/.test(s2);
  out.transition = /<p:transition/.test(s2) && /<p:fade\/>/.test(s2);
  out.tableXml = /<a:tbl>/.test(s2) && /<a:tcPr/.test(s2);
  out.tableText = /Q1/.test(s2);
  out.titleBgXml = /123456/i.test(s1);
  var parser = new DOMParser(), bad = 0;
  Object.keys(zip).filter(function(n){ return /\.xml$/.test(n); }).forEach(function(n){
    var doc = parser.parseFromString(zip[n], "application/xml");
    if(doc.getElementsByTagName("parsererror").length) bad++;
  });
  out.xmlErrors = bad;

  App.apps.slides.open(deck.id);
  var reopened = App.Files.get(deck.id);
  out.reopenedLayout = reopened && reopened.layouts && reopened.layouts.title ? reopened.layouts.title.bg : "";

  /* A themed deck with a group of three pictures. The group's child offset and
     extent must be applied: x = 1000 + 100 * (2000 / 1000), and likewise y. */
  var NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
    'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
  var slideXml = '<?xml version="1.0"?><p:sld ' + NS + '><p:cSld><p:spTree>' +
    '<p:grpSp><p:nvGrpSpPr><p:cNvPr id="2" name="Group"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
    '<p:grpSpPr><a:xfrm><a:off x="1000" y="1000"/><a:ext cx="2000" cy="2000"/>' +
    '<a:chOff x="0" y="0"/><a:chExt cx="1000" cy="1000"/></a:xfrm></p:grpSpPr>' +
    '<p:sp><p:nvSpPr><p:cNvPr id="3" name="Title 1"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>' +
    '<p:spPr><a:xfrm><a:off x="50" y="50"/><a:ext cx="500" cy="120"/></a:xfrm></p:spPr>' +
    '<p:txBody><a:bodyPr/><a:p><a:r><a:rPr lang="en-US" sz="3200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill></a:rPr><a:t>Themed</a:t></a:r></a:p></p:txBody></p:sp>' +
    '<p:sp><p:nvSpPr><p:cNvPr id="4" name="Body 1"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>' +
    '<p:spPr><a:xfrm><a:off x="50" y="300"/><a:ext cx="500" cy="120"/></a:xfrm></p:spPr>' +
    '<p:txBody><a:bodyPr/><a:p><a:r><a:rPr lang="en-US" sz="1800"/><a:t>Point</a:t></a:r></a:p></p:txBody></p:sp>' +
    '<p:pic><p:nvPicPr><p:cNvPr id="5" name="Picture 1"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>' +
    '<p:blipFill><a:blip r:embed="rId2"/></p:blipFill><p:spPr><a:xfrm><a:off x="100" y="200"/>' +
    '<a:ext cx="300" cy="300"/></a:xfrm></p:spPr></p:pic>' +
    '<p:pic><p:nvPicPr><p:cNvPr id="6" name="Picture 2"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>' +
    '<p:blipFill><a:blip r:embed="rId3"/></p:blipFill><p:spPr><a:xfrm><a:off x="450" y="200"/>' +
    '<a:ext cx="300" cy="300"/></a:xfrm></p:spPr></p:pic>' +
    '<p:pic><p:nvPicPr><p:cNvPr id="7" name="Picture 3"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>' +
    '<p:blipFill><a:blip r:embed="rId4"/></p:blipFill><p:spPr><a:xfrm><a:off x="300" y="500"/>' +
    '<a:ext cx="300" cy="300"/></a:xfrm></p:spPr></p:pic>' +
    '</p:grpSp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>';
  var theme = '<?xml version="1.0"?><a:theme ' + NS + ' name="T"><a:themeElements>' +
    '<a:clrScheme name="T"><a:dk1><a:srgbClr val="241F35"/></a:dk1><a:lt1><a:srgbClr val="FFFDF8"/></a:lt1>' +
    '<a:dk2><a:srgbClr val="40354F"/></a:dk2><a:lt2><a:srgbClr val="FFFFFF"/></a:lt2>' +
    '<a:accent1><a:srgbClr val="C43E1C"/></a:accent1><a:accent2><a:srgbClr val="2B579A"/></a:accent2>' +
    '<a:accent3><a:srgbClr val="217346"/></a:accent3><a:accent4><a:srgbClr val="5B5FC7"/></a:accent4>' +
    '<a:accent5><a:srgbClr val="7B2D8E"/></a:accent5><a:accent6><a:srgbClr val="1F2937"/></a:accent6>' +
    '<a:hlink><a:srgbClr val="C43E1C"/></a:hlink><a:folHlink><a:srgbClr val="7A5CBF"/></a:folHlink></a:clrScheme>' +
    '<a:fontScheme name="T"><a:majorFont><a:latin typeface="Georgia"/></a:majorFont>' +
    '<a:minorFont><a:latin typeface="Segoe UI"/></a:minorFont></a:fontScheme>' +
    '<a:fmtScheme name="T"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>' +
    '<a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>' +
    '<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>' +
    '<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst>' +
    '</a:fmtScheme></a:themeElements></a:theme>';
  var master = '<?xml version="1.0"?><p:sldMaster ' + NS + '><p:cSld><p:bg><p:bgPr>' +
    '<a:solidFill><a:schemeClr val="lt1"/></a:solidFill></p:bgPr></p:bg><p:spTree/></p:cSld>' +
    '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" ' +
    'accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>' +
    '<p:sldLayoutIdLst><p:sldLayoutId id="1" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>';
  var layout = '<?xml version="1.0"?><p:sldLayout ' + NS + ' type="blank"><p:cSld name="Blank"><p:spTree/></p:cSld></p:sldLayout>';
  var parts = {
    "ppt/presentation.xml": '<?xml version="1.0"?><p:presentation ' + NS + '><p:sldIdLst>' +
      '<p:sldId id="256" r:id="rId1"/></p:sldIdLst><p:sldSz cx="10000" cy="5625"/></p:presentation>',
    "ppt/_rels/presentation.xml.rels": '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="slide" Target="slides/slide1.xml"/>' +
      '<Relationship Id="rId2" Type="slideMaster" Target="slideMasters/slideMaster1.xml"/></Relationships>',
    "ppt/slides/slide1.xml": slideXml,
    "ppt/slides/_rels/slide1.xml.rels": '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="slideLayout" Target="../slideLayouts/slideLayout1.xml"/>' +
      '<Relationship Id="rId2" Type="image" Target="../media/image1.png"/>' +
      '<Relationship Id="rId3" Type="image" Target="../media/image2.png"/>' +
      '<Relationship Id="rId4" Type="image" Target="../media/image3.png"/></Relationships>',
    "ppt/slideMasters/slideMaster1.xml": master,
    "ppt/slideMasters/_rels/slideMaster1.xml.rels": '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="slideLayout" Target="../slideLayouts/slideLayout1.xml"/>' +
      '<Relationship Id="rId2" Type="theme" Target="../theme/theme1.xml"/></Relationships>',
    "ppt/slideLayouts/slideLayout1.xml": layout,
    "ppt/theme/theme1.xml": theme
  };
  var imported = App.pptx.read(parts, {
    "ppt/media/image1.png": png,
    "ppt/media/image2.png": png,
    "ppt/media/image3.png": png
  });
  out.importCount = imported.slides.length;
  out.importImages = imported.slides[0] ? imported.slides[0].images.length : 0;
  out.importAccent = imported.accent;
  out.importBg = imported.master ? imported.master.bg : "";
  out.importInk = imported.master ? imported.master.ink : "";
  out.importFont = imported.master ? imported.master.font : "";
  out.importPos = imported.slides[0] && imported.slides[0].images[0] ? {
    x: Math.round(imported.slides[0].images[0].x * 10) / 10,
    y: Math.round(imported.slides[0].images[0].y * 10) / 10,
    w: Math.round(imported.slides[0].images[0].w * 10) / 10,
    h: Math.round(imported.slides[0].images[0].h * 10) / 10
  } : null;
  out.importShapes = imported.slides[0] && imported.slides[0].shapes ? imported.slides[0].shapes.length : 0;

  /* Leave the deck on slide one for the main-process presenter probe. */
  var deckData = App.Files.get(deck.id);
  deckData.index = 0;
  App.apps.slides.open(deck.id);
  out.deckId = deck.id;
  return out;
}

module.exports = "(" + probe.toString() + ")()";
