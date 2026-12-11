"use strict";

/* Builds the small real files under test/fixtures/. Run it again after a
   format change to refresh they layout they carry:

     node test/fixtures/build-fixtures.js
*/

const fs = require("node:fs");
const path = require("node:path");
const Zip = require("../../js/zip.js");

global.App = { Zip: Zip };
const Pptx = require("../../js/pptx.js");

const OUT = __dirname;
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const bytes = text => new TextEncoder().encode(text);
const write = (name, data) => fs.writeFileSync(path.join(OUT, name), data);

function docx(){
  const documentXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
    'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ' +
    'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><w:body>' +
    '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Quarterly Report</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>Revenue</w:t></w:r><w:r><w:rPr><w:b/></w:rPr>' +
    '<w:t xml:space="preserve"> grew 12%</w:t></w:r></w:p>' +
    '<w:tbl><w:tr><w:trPr><w:tblHeader/></w:trPr><w:tc><w:p><w:r><w:t>Item</w:t></w:r></w:p></w:tc>' +
    '<w:tc><w:p><w:r><w:t>Total</w:t></w:r></w:p></w:tc></w:tr>' +
    '<w:tr><w:tc><w:p><w:r><w:t>Alpha</w:t></w:r></w:p></w:tc>' +
    '<w:tc><w:p><w:r><w:t>7</w:t></w:r></w:p></w:tc></w:tr></w:tbl>' +
    '<w:p><w:r><w:drawing><wp:inline><wp:extent cx="914400" cy="457200"/>' +
    '<wp:docPr id="1" name="Picture" descr="Quarter chart"/><a:graphic><a:graphicData>' +
    '<a:blip r:embed="rIdImg1"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>' +
    '</w:body></w:document>';

  const styles = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>' +
    '</w:styles>';

  const rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rIdImg1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>' +
    '</Relationships>';

  const contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Default Extension="png" ContentType="image/png"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
    '</Types>';

  const files = [
    { name: "[Content_Types].xml", data: contentTypes },
    { name: "_rels/.rels", data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' },
    { name: "word/document.xml", data: documentXml },
    { name: "word/styles.xml", data: styles },
    { name: "word/_rels/document.xml.rels", data: rels },
    { name: "word/media/image1.png", data: Uint8Array.from(atob(PNG.split(",")[1]), ch => ch.charCodeAt(0)) }
  ];
  write("sample.docx", Zip.build(files));
}

function xlsx(){
  const contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '</Types>';

  const workbook = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets><sheet name="Budget" sheetId="1" r:id="rId1"/></sheets></workbook>';

  const rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>' +
    '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '</Relationships>';

  const strings = ["Item", "Total", "Alpha", "Beta", "First half"];
  const sharedStrings = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="' + strings.length + '" uniqueCount="' + strings.length + '">' +
    strings.map(text => "<si><t>" + text + "</t></si>").join("") + "</sst>";

  const styles = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00"/></numFmts>' +
    '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
    '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFFFF2CC"/></patternFill></fill></fills>' +
    '<borders count="1"><border/></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    '<xf numFmtId="164" fontId="1" fillId="2" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1"/></cellXfs>' +
    '</styleSheet>';

  const sheet = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<dimension ref="A1:C5"/>' +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    '<sheetData>' +
    '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>' +
    '<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2" s="1"><v>7</v></c></row>' +
    '<row r="3"><c r="A3" t="s"><v>3</v></c><c r="B3" s="1"><v>8</v></c></row>' +
    '<row r="4"><c r="C4"><f>SUM(B2:B3)</f><v>15</v></c></row>' +
    '<row r="5"><c r="A5" t="s"><v>4</v></c></row>' +
    '</sheetData>' +
    '<mergeCells count="1"><mergeCell ref="A5:B5"/></mergeCells>' +
    '</worksheet>';

  const files = [
    { name: "[Content_Types].xml", data: contentTypes },
    { name: "_rels/.rels", data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: "xl/workbook.xml", data: workbook },
    { name: "xl/_rels/workbook.xml.rels", data: rels },
    { name: "xl/sharedStrings.xml", data: sharedStrings },
    { name: "xl/styles.xml", data: styles },
    { name: "xl/worksheets/sheet1.xml", data: sheet }
  ];
  write("sample.xlsx", Zip.build(files));
}

async function pptx(){
  const deck = {
    accent: "#f2c35b",
    theme: "crown",
    numbers: true,
    slides: [
      { title: "Quarterly Report", body: "Revenue grew 12%", notes: "Say thank you",
        layout: "title", images: [], tables: [], builds: {} },
      { title: "Next steps", body: "Ship the Linux build", notes: "",
        layout: "content", images: [{ id: "i1", src: PNG, x: 62, y: 52, w: 26, h: 26 }],
        tables: [{ x: 8, y: 60, w: 44, h: 26, rows: 2, cols: 2, header: true,
          cells: [["Item", "Total"], ["Alpha", "7"]] }], builds: {} }
    ]
  };
  write("sample.pptx", await Pptx.build(deck, { name: "Sample deck" }));
}

function textFiles(){
  write("sample.txt", "Quarterly Report\n\nRevenue grew 12%.\nThe next step is the Linux build.\n");
  write("sample.csv", 'item,total\n"Alpha, Inc",7\nBeta,8\n');
  write("sample.md", "# Quarterly Report\n\nRevenue **grew 12%** this quarter.\n\n- Alpha\n- Beta\n\n[Read more](https://example.com/report)\n");
  write("sample.html", "<!doctype html><html><head><title>Quarterly Report</title></head><body>" +
    "<h1>Quarterly Report</h1><p>Revenue <b>grew 12%</b>.</p>" +
    "<table><tr><th>Item</th><th>Total</th></tr><tr><td>Alpha</td><td>7</td></tr></table>" +
    "</body></html>");
}

docx();
xlsx();
pptx().then(textFiles).then(() => {
  ["sample.docx", "sample.xlsx", "sample.pptx", "sample.txt", "sample.csv", "sample.md", "sample.html"]
    .forEach(name => {
      const stat = fs.statSync(path.join(OUT, name));
      console.log(name, stat.size + " bytes");
    });
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
