"use strict";

/* Builds the OpenDocument samples under test/fixtures/. Run it again after a
   format change:

     node test/fixtures/build-odf.js
*/

const fs = require("node:fs");
const path = require("node:path");
const Zip = require("../../js/zip.js");

const OUT = __dirname;
const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="), ch => ch.charCodeAt(0));

const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" ' +
  'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" ' +
  'xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" ' +
  'xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" ' +
  'xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" ' +
  'xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" ' +
  'xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" ' +
  'xmlns:xlink="http://www.w3.org/1999/xlink" ' +
  'xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0"';

const MANIFEST = '<?xml version="1.0" encoding="UTF-8"?>' +
  '<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0">' +
  '<manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/>' +
  '<manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>' +
  '<manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/>' +
  '<manifest:file-entry manifest:full-path="Pictures/p.png" manifest:media-type="image/png"/>' +
  "</manifest:manifest>";

function packageOf(mime, content, styles, extra){
  return Zip.build([
    { name: "mimetype", data: mime },
    { name: "META-INF/manifest.xml", data: MANIFEST },
    { name: "content.xml", data: content },
    { name: "styles.xml", data: styles || '<?xml version="1.0" encoding="UTF-8"?><office:document-styles ' + NS + "><office:body/></office:document-styles>" },
    { name: "Pictures/p.png", data: PNG }
  ].concat(extra || []));
}

const ODT = '<?xml version="1.0" encoding="UTF-8"?><office:document-content ' + NS + ">" +
  '<office:automatic-styles><style:style style:name="T1" style:family="text">' +
  '<style:text-properties fo:font-weight="bold"/></style:style></office:automatic-styles>' +
  "<office:body><office:text><text:h text:outline-level=\"1\">Quarterly Report</text:h>" +
  '<text:p>Revenue <text:span text:style-name="T1">grew 12%</text:span>.</text:p>' +
  "<table:table><table:table-header-rows><table:table-row>" +
  "<table:table-cell><text:p>Item</text:p></table:table-cell>" +
  "<table:table-cell><text:p>Total</text:p></table:table-cell></table:table-row></table:table-header-rows>" +
  "<table:table-row><table:table-cell><text:p>Alpha</text:p></table:table-cell>" +
  "<table:table-cell><text:p>7</text:p></table:table-cell></table:table-row></table:table>" +
  '<text:p><draw:frame svg:width="2cm" svg:height="1cm"><draw:image xlink:href="Pictures/p.png"/></draw:frame></text:p>' +
  "</office:text></office:body></office:document-content>";

const ODS = '<?xml version="1.0" encoding="UTF-8"?><office:document-content ' + NS + ">" +
  "<office:body><office:spreadsheet><table:table table:name=\"Budget\">" +
  '<table:table-column table:number-columns-repeated="3"/>' +
  '<table:table-row><table:table-cell office:value-type="string"><text:p>Item</text:p></table:table-cell>' +
  '<table:table-cell office:value-type="string"><text:p>Total</text:p></table:table-cell></table:table-row>' +
  '<table:table-row><table:table-cell office:value-type="string"><text:p>Alpha</text:p></table:table-cell>' +
  '<table:table-cell office:value-type="float" office:value="7"/></table:table-row>' +
  '<table:table-row><table:table-cell office:value-type="string"><text:p>Beta</text:p></table:table-cell>' +
  '<table:table-cell office:value-type="float" office:value="8"/></table:table-row>' +
  '<table:table-row><table:table-cell table:formula="of:=SUM([.B2:.B3])"/></table:table-row>' +
  "</table:table></office:spreadsheet></office:body></office:document-content>";

const ODP_STYLES = '<?xml version="1.0" encoding="UTF-8"?><office:document-styles ' + NS + ">" +
  '<office:automatic-styles><style:page-layout style:name="pm1"><style:page-layout-properties ' +
  'fo:page-width="25.4cm" fo:page-height="14.2875cm"/></style:page-layout></office:automatic-styles>' +
  "</office:document-styles>";

const ODP = '<?xml version="1.0" encoding="UTF-8"?><office:document-content ' + NS + ">" +
  "<office:body><office:presentation>" +
  '<draw:page draw:name="One"><draw:frame presentation:class="title" svg:x="2cm" svg:y="1cm" svg:width="20cm" svg:height="3cm">' +
  "<draw:text-box><text:p>Quarterly Report</text:p></draw:text-box></draw:frame>" +
  '<draw:frame presentation:class="outline" svg:x="2cm" svg:y="5cm" svg:width="20cm" svg:height="6cm">' +
  "<draw:text-box><text:p>Revenue grew 12%</text:p></draw:text-box></draw:frame></draw:page>" +
  '<draw:page draw:name="Two"><draw:frame presentation:class="title" svg:x="2cm" svg:y="1cm" svg:width="20cm" svg:height="3cm">' +
  "<draw:text-box><text:p>Next steps</text:p></draw:text-box></draw:frame>" +
  '<draw:frame svg:x="12cm" svg:y="8cm" svg:width="6cm" svg:height="6cm">' +
  '<draw:image xlink:href="Pictures/p.png"/></draw:frame></draw:page>' +
  "</office:presentation></office:body></office:document-content>";

fs.writeFileSync(path.join(OUT, "sample.odt"),
  packageOf("application/vnd.oasis.opendocument.text", ODT));
fs.writeFileSync(path.join(OUT, "sample.ods"),
  packageOf("application/vnd.oasis.opendocument.spreadsheet", ODS));
fs.writeFileSync(path.join(OUT, "sample.odp"),
  packageOf("application/vnd.oasis.opendocument.presentation", ODP, ODP_STYLES));

["sample.odt", "sample.ods", "sample.odp"].forEach(name => {
  console.log(name, fs.statSync(path.join(OUT, name)).size + " bytes");
});
