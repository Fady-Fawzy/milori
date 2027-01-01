import { deflateRawSync } from 'node:zlib';

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) {
    n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0);
  }
  return n >>> 0;
});

function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function zip(parts) {
  const files = [];
  const directory = [];
  let offset = 0;
  let size = 0;
  let count = 0;

  for (const [name, value] of Object.entries(parts)) {
    const filename = Buffer.from(name, 'utf8');
    const data = Buffer.from(value);
    const compressed = deflateRawSync(data);
    const crc = crc32(data);

    if (filename.length > 0xffff || data.length > 0xffffffff ||
        compressed.length > 0xffffffff || offset > 0xffffffff) {
      throw new RangeError('ZIP64 is not supported');
    }

    // A fixed DOS date keeps identical fixtures reproducible.
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0x0021, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(filename.length, 26);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    local.copy(central, 6, 4, 30);
    central.writeUInt32LE(offset, 42);

    files.push(local, filename, compressed);
    directory.push(central, filename);
    offset += local.length + filename.length + compressed.length;
    size += central.length + filename.length;
    count++;
  }

  if (count > 0xffff || offset > 0xffffffff || size > 0xffffffff) {
    throw new RangeError('ZIP64 is not supported');
  }

  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(offset, 16);

  return Buffer.concat([...files, ...directory, end]);
}

const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const office = 'http://schemas.openxmlformats.org/officeDocument/2006';
const packageNs = 'http://schemas.openxmlformats.org/package/2006';
const drawing = 'http://schemas.openxmlformats.org/drawingml/2006';
const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const presentation = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const compatibility = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
const relNs = `${office}/relationships`;
const aNs = `${drawing}/main`;
const chartNs = `${drawing}/chart`;
const mime = 'application/vnd.openxmlformats-officedocument';
const wordMime = `${mime}.wordprocessingml`;
const pptMime = `${mime}.presentationml`;

const esc = value => String(value)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&apos;');

const times = (count, fn) => Array.from({ length: count }, (_, i) => fn(i)).join('');
const marker = (prefix, n, width = 2) => prefix + String(n).padStart(width, '0');

function relationships(entries) {
  return xml + `<Relationships xmlns="${packageNs}/relationships">` +
    entries.map(([id, type, target, external]) =>
      `<Relationship Id="rId${id}" Type="${relNs}/${esc(type)}"` +
      ` Target="${esc(target)}"${external ? ' TargetMode="External"' : ''}/>`
    ).join('') + '</Relationships>';
}

function contentTypes(overrides) {
  return xml + `<Types xmlns="${packageNs}/content-types">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Default Extension="png" ContentType="image/png"/>' +
    Object.entries(overrides).map(([name, type]) =>
      `<Override PartName="/${esc(name)}" ContentType="${esc(type)}"/>`
    ).join('') + '</Types>';
}

function theme() {
  const colors = {
    dk2: '44546A', lt2: 'E7E6E6',
    accent1: '4472C4', accent2: 'ED7D31', accent3: 'A5A5A5',
    accent4: 'FFC000', accent5: '5B9BD5', accent6: '70AD47',
    hlink: '0563C1', folHlink: '954F72'
  };

  const font = (kind, latin, arabic) =>
    `<a:${kind}Font><a:latin typeface="${esc(latin)}"/>` +
    '<a:ea typeface=""/>' +
    `<a:cs typeface="${esc(arabic)}"/>` +
    `<a:font script="Arab" typeface="${esc(arabic)}"/>` +
    `<a:font script="Hebr" typeface="Arial"/></a:${kind}Font>`;

  const solid = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const gradient = (start, end) =>
    '<a:gradFill rotWithShape="1"><a:gsLst>' +
    `<a:gs pos="0"><a:schemeClr val="phClr"><a:tint val="${start}"/></a:schemeClr></a:gs>` +
    `<a:gs pos="100000"><a:schemeClr val="phClr"><a:shade val="${end}"/></a:schemeClr></a:gs>` +
    '</a:gsLst><a:lin ang="5400000" scaled="0"/></a:gradFill>';

  return xml + `<a:theme xmlns:a="${aNs}" name="Office">` +
    '<a:themeElements><a:clrScheme name="Office">' +
    '<a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1>' +
    '<a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>' +
    Object.entries(colors).map(([key, value]) =>
      `<a:${key}><a:srgbClr val="${value}"/></a:${key}>`
    ).join('') +
    '</a:clrScheme><a:fontScheme name="Office">' +
    font('major', 'Calibri Light', 'Times New Roman') +
    font('minor', 'Calibri', 'Arial') +
    '</a:fontScheme><a:fmtScheme name="Office">' +
    `<a:fillStyleLst>${solid}${gradient(50000, 80000)}${gradient(90000, 60000)}</a:fillStyleLst>` +
    '<a:lnStyleLst>' +
    [6350, 12700, 19050].map(width =>
      `<a:ln w="${width}" cap="flat" cmpd="sng" algn="ctr">${solid}` +
      '<a:prstDash val="solid"/><a:miter lim="800000"/></a:ln>'
    ).join('') +
    '</a:lnStyleLst><a:effectStyleLst>' +
    '<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3) +
    '</a:effectStyleLst>' +
    `<a:bgFillStyleLst>${solid}${solid}${gradient(95000, 90000)}</a:bgFillStyleLst>` +
    '</a:fmtScheme></a:themeElements><a:objectDefaults/>' +
    '<a:extraClrSchemeLst/></a:theme>';
}

const wordNamespaces =
  `xmlns:w="${word}" xmlns:r="${relNs}" xmlns:a="${aNs}"` +
  ` xmlns:wp="${drawing}/wordprocessingDrawing" xmlns:pic="${drawing}/picture"` +
  ` xmlns:m="${office}/math" xmlns:mc="${compatibility}"` +
  ' xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"' +
  ' xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"';

function wordPart(root, body) {
  return xml + `<w:${root} ${wordNamespaces}>${body}</w:${root}>`;
}

const run = (text, props = '') =>
  '<w:r>' + (props ? `<w:rPr>${props}</w:rPr>` : '') +
  `<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;

const para = (body, props = '') =>
  '<w:p>' + (props ? `<w:pPr>${props}</w:pPr>` : '') + body + '</w:p>';

const textPara = (text, props = '') => para(run(text), props);
const pStyle = name => `<w:pStyle w:val="${esc(name)}"/>`;
const rStyle = name => `<w:rStyle w:val="${esc(name)}"/>`;

const borders = (color, size = 4) =>
  '<w:tblBorders>' +
  ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(side =>
    `<w:${side} w:val="single" w:sz="${size}" w:space="0" w:color="${color}"/>`
  ).join('') + '</w:tblBorders>';

const shading = color => `<w:shd w:val="clear" w:color="auto" w:fill="${color}"/>`;

function wordStyles() {
  const style = (type, id, name, body, isDefault = false) =>
    `<w:style w:type="${type}"${isDefault ? ' w:default="1"' : ''} w:styleId="${id}">` +
    `<w:name w:val="${esc(name)}"/>${body}</w:style>`;

  const based = name => `<w:basedOn w:val="${name}"/>`;
  const normal = based('Normal');
  const next = '<w:next w:val="Normal"/>';
  const majorFonts =
    '<w:rFonts w:asciiTheme="majorHAnsi" w:hAnsiTheme="majorHAnsi"' +
    ' w:eastAsiaTheme="majorEastAsia" w:cstheme="majorBidi"/>';

  const heading = (level, size, color, before) =>
    style('paragraph', `Heading${level}`, `heading ${level}`,
      normal + next +
      `<w:link w:val="Heading${level}Char"/><w:uiPriority w:val="9"/><w:qFormat/>` +
      '<w:pPr><w:keepNext/><w:keepLines/>' +
      `<w:spacing w:before="${before}" w:after="0"/>` +
      `<w:outlineLvl w:val="${level - 1}"/></w:pPr>` +
      `<w:rPr>${majorFonts}<w:color w:val="${color}"/>` +
      `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr>`) +
    style('character', `Heading${level}Char`, `Heading ${level} Char`,
      based('DefaultParagraphFont') +
      `<w:link w:val="Heading${level}"/><w:uiPriority w:val="9"/>` +
      `<w:rPr>${majorFonts}<w:color w:val="${color}"/>` +
      `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr>`);

  return wordPart('styles',
    '<w:docDefaults><w:rPrDefault><w:rPr>' +
    '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Arial"' +
    ' w:asciiTheme="minorHAnsi" w:hAnsiTheme="minorHAnsi"' +
    ' w:eastAsiaTheme="minorEastAsia" w:cstheme="minorBidi"/>' +
    '<w:sz w:val="22"/><w:szCs w:val="22"/>' +
    '<w:lang w:val="en-US" w:eastAsia="en-US" w:bidi="ar-SA"/>' +
    '</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr>' +
    '<w:spacing w:after="160" w:line="259" w:lineRule="auto"/>' +
    '</w:pPr></w:pPrDefault></w:docDefaults>' +
    style('paragraph', 'Normal', 'Normal', '<w:qFormat/>', true) +
    style('character', 'DefaultParagraphFont', 'Default Paragraph Font',
      '<w:uiPriority w:val="1"/><w:semiHidden/><w:unhideWhenUsed/>', true) +
    heading(1, 32, '2F5496', 240) +
    heading(2, 26, '2F5496', 40) +
    heading(3, 24, '1F3763', 40) +
    style('paragraph', 'Title', 'Title',
      normal + next + '<w:uiPriority w:val="10"/><w:qFormat/>' +
      '<w:pPr><w:spacing w:after="80" w:line="240" w:lineRule="auto"/></w:pPr>' +
      `<w:rPr>${majorFonts}<w:spacing w:val="-10"/>` +
      '<w:sz w:val="56"/><w:szCs w:val="56"/></w:rPr>') +
    style('paragraph', 'ListParagraph', 'List Paragraph',
      normal + '<w:uiPriority w:val="34"/><w:qFormat/>' +
      '<w:pPr><w:ind w:left="720"/><w:contextualSpacing/></w:pPr>') +
    style('character', 'Hyperlink', 'Hyperlink',
      based('DefaultParagraphFont') +
      '<w:uiPriority w:val="99"/><w:unhideWhenUsed/>' +
      '<w:rPr><w:color w:val="0563C1" w:themeColor="hyperlink"/>' +
      '<w:u w:val="single"/></w:rPr>') +
    style('character', 'FootnoteReference', 'footnote reference',
      based('DefaultParagraphFont') +
      '<w:semiHidden/><w:unhideWhenUsed/>' +
      '<w:rPr><w:vertAlign w:val="superscript"/></w:rPr>') +
    style('paragraph', 'FootnoteText', 'footnote text',
      normal + '<w:semiHidden/><w:unhideWhenUsed/>' +
      '<w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>' +
      '<w:rPr><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr>') +
    style('paragraph', 'Header', 'header',
      normal + '<w:pPr><w:spacing w:after="0"/></w:pPr>') +
    style('paragraph', 'Footer', 'footer',
      normal + '<w:pPr><w:spacing w:after="0"/></w:pPr>') +
    style('table', 'TableNormal', 'Normal Table',
      '<w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/>' +
      '<w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar>' +
      '<w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/>' +
      '<w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/>' +
      '</w:tblCellMar></w:tblPr>', true) +
    style('table', 'TableGrid', 'Table Grid',
      based('TableNormal') + '<w:uiPriority w:val="39"/>' +
      '<w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>' +
      `<w:tblPr>${borders('auto')}</w:tblPr>`) +
    style('table', 'FixtureTable', 'Fixture Table',
      based('TableGrid') + '<w:uiPriority w:val="40"/><w:qFormat/>' +
      '<w:tblPr><w:tblStyleRowBandSize w:val="1"/>' +
      `<w:tblStyleColBandSize w:val="1"/>${borders('8EA9DB', 6)}</w:tblPr>` +
      '<w:tblStylePr w:type="firstRow">' +
      '<w:rPr><w:b/><w:color w:val="FFFFFF"/></w:rPr>' +
      `<w:tcPr>${shading('2F5496')}</w:tcPr></w:tblStylePr>` +
      '<w:tblStylePr w:type="band1Horz">' +
      `<w:tcPr>${shading('D9E5F7')}</w:tcPr></w:tblStylePr>`)
  );
}

function wordNumbering() {
  const abstract = (id, bullet, rtl = false) =>
    `<w:abstractNum w:abstractNumId="${id}">` +
    `<w:nsid w:val="${['3A4B5C61', '3A4B5C62', '3A4B5C63'][id]}"/>` +
    '<w:multiLevelType w:val="multilevel"/>' +
    times(3, level => {
      const indent = (level + 1) * 720;
      const label = bullet ? ['•', '○', '▪'][level] :
        ['%1.', '%1.%2', '%1.%2.%3'][level];
      return `<w:lvl w:ilvl="${level}"><w:start w:val="1"/>` +
        `<w:numFmt w:val="${bullet ? 'bullet' : 'decimal'}"/>` +
        `<w:suff w:val="tab"/><w:lvlText w:val="${esc(label)}"/>` +
        `<w:lvlJc w:val="${rtl ? 'right' : 'left'}"/>` +
        '<w:pPr><w:tabs>' +
        `<w:tab w:val="num" w:pos="${indent}"/></w:tabs>` +
        `<w:ind w:${rtl ? 'right' : 'left'}="${indent}" w:hanging="360"/></w:pPr>` +
        (bullet ? '<w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/></w:rPr>' :
          rtl ? '<w:rPr><w:rFonts w:cs="Arial"/><w:rtl/></w:rPr>' : '') +
        '</w:lvl>';
    }) + '</w:abstractNum>';

  return wordPart('numbering',
    abstract(0, true) + abstract(1, false) + abstract(2, false, true) +
    times(3, i =>
      `<w:num w:numId="${i + 1}"><w:abstractNumId w:val="${i}"/></w:num>`
    )
  );
}

function listProps(id, level, rtl = false) {
  return pStyle('ListParagraph') +
    `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${id}"/></w:numPr>` +
    (rtl ? '<w:bidi/><w:ind w:left="0"/><w:jc w:val="right"/>' : '');
}

function wordTable(widths, rows) {
  return '<w:tbl><w:tblPr><w:tblStyle w:val="FixtureTable"/>' +
    `<w:tblW w:w="${widths.reduce((a, b) => a + b, 0)}" w:type="dxa"/>` +
    '<w:tblLayout w:type="fixed"/>' +
    '<w:tblLook w:val="0420" w:firstRow="1" w:lastRow="0"' +
    ' w:firstColumn="0" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/>' +
    '</w:tblPr><w:tblGrid>' +
    widths.map(width => `<w:gridCol w:w="${width}"/>`).join('') +
    `</w:tblGrid>${rows}</w:tbl>`;
}

function wordCell(text, width, props = '') {
  return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${props}` +
    '<w:vAlign w:val="center"/></w:tcPr>' +
    textPara(text, '<w:spacing w:before="60" w:after="60"/>') + '</w:tc>';
}

function smallWordTable() {
  const widths = [2900, 3400, 2700];
  const row = cells => `<w:tr>${cells.join('')}</w:tr>`;

  return wordTable(widths,
    row([
      wordCell('W09 Region', 2900),
      wordCell('Measure', 3400),
      wordCell('Result', 2700)
    ]) +
    row([
      wordCell('Northern districts', 6300, '<w:gridSpan w:val="2"/>'),
      wordCell('42', 2700)
    ]) +
    row([
      wordCell('South', 2900, '<w:vMerge w:val="restart"/>'),
      wordCell('Spring survey', 3400),
      wordCell('68', 2700, shading('FFE699'))
    ]) +
    row([
      wordCell('', 2900, '<w:vMerge/>'),
      wordCell('Autumn survey', 3400),
      wordCell('75', 2700)
    ])
  );
}

function longWordTable() {
  const widths = [1800, 4700, 2500];

  return wordTable(widths, times(60, i => {
    const values = i === 0 ?
      ['W22 Record', 'Location and observation', 'Count'] :
      [marker('R', i, 3), `Survey station ${i} along the river`, String(i * 7 + 12)];

    return '<w:tr><w:trPr><w:cantSplit/>' +
      '<w:trHeight w:val="440" w:hRule="atLeast"/>' +
      (i === 0 ? '<w:tblHeader/>' : '') + '</w:trPr>' +
      values.map((value, j) => wordCell(value, widths[j])).join('') +
      '</w:tr>';
  }));
}

function wordPicture(id, floating) {
  const cx = floating ? 1828800 : 2286000;
  const cy = floating ? 1219200 : 1524000;
  const name = `Picture ${id}`;
  const extent = `<wp:extent cx="${cx}" cy="${cy}"/>` +
    '<wp:effectExtent l="0" t="0" r="0" b="0"/>';

  const start = floating ?
    '<wp:anchor distT="0" distB="0" distL="114300" distR="114300"' +
    ' simplePos="0" relativeHeight="251658240" behindDoc="0" locked="0"' +
    ' layoutInCell="1" allowOverlap="1">' +
    '<wp:simplePos x="0" y="0"/>' +
    '<wp:positionH relativeFrom="column"><wp:align>right</wp:align></wp:positionH>' +
    '<wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV>' +
    extent + '<wp:wrapSquare wrapText="bothSides"/>' :
    '<wp:inline distT="0" distB="0" distL="0" distR="0">' + extent;

  return '<w:r><w:drawing>' + start +
    `<wp:docPr id="${id}" name="${name}" descr="River survey photograph"/>` +
    '<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>' +
    `<a:graphic><a:graphicData uri="${drawing}/picture">` +
    '<pic:pic><pic:nvPicPr>' +
    `<pic:cNvPr id="${id}" name="image1.png"/><pic:cNvPicPr/>` +
    '</pic:nvPicPr><pic:blipFill><a:blip r:embed="rId8"/>' +
    '<a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
    '<pic:spPr><a:xfrm><a:off x="0" y="0"/>' +
    `<a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
    '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>' +
    '</pic:spPr></pic:pic></a:graphicData></a:graphic>' +
    (floating ? '</wp:anchor>' : '</wp:inline>') +
    '</w:drawing></w:r>';
}

function wordTextBox() {
  const content = '<w:txbxContent>' +
    textPara('W12 A note inside the bordered text box.',
      '<w:spacing w:after="0"/><w:jc w:val="center"/>') +
    '</w:txbxContent>';

  // Both branches carry the same text so readers can choose either dialect.
  return '<w:r><mc:AlternateContent><mc:Choice Requires="wps">' +
    '<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">' +
    '<wp:extent cx="3657600" cy="685800"/>' +
    '<wp:effectExtent l="0" t="0" r="0" b="0"/>' +
    '<wp:docPr id="3" name="Text Box 3"/><wp:cNvGraphicFramePr/>' +
    '<a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">' +
    '<wps:wsp><wps:cNvSpPr txBox="1"/><wps:spPr>' +
    '<a:xfrm><a:off x="0" y="0"/><a:ext cx="3657600" cy="685800"/></a:xfrm>' +
    '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>' +
    '<a:solidFill><a:srgbClr val="FFF2CC"/></a:solidFill>' +
    '<a:ln w="19050"><a:solidFill><a:srgbClr val="BF9000"/></a:solidFill></a:ln>' +
    `</wps:spPr><wps:txbx>${content}</wps:txbx>` +
    '<wps:bodyPr wrap="square" lIns="91440" tIns="45720" rIns="91440"' +
    ' bIns="45720" anchor="ctr"><a:noAutofit/></wps:bodyPr>' +
    '</wps:wsp></a:graphicData></a:graphic></wp:inline></w:drawing>' +
    '</mc:Choice><mc:Fallback><w:pict>' +
    '<v:rect id="TextBox3" o:spid="_x0000_s1027" fillcolor="#FFF2CC"' +
    ' strokecolor="#BF9000" strokeweight="1.5pt">' +
    `<v:textbox inset="6pt,3pt,6pt,3pt">${content}</v:textbox>` +
    '</v:rect></w:pict></mc:Fallback></mc:AlternateContent></w:r>';
}

function wordEquation() {
  const mathRun = text => `<m:r><m:t>${esc(text)}</m:t></m:r>`;

  return '<m:oMath>' + mathRun('y = ') +
    '<m:f><m:fPr><m:type m:val="bar"/></m:fPr>' +
    '<m:num><m:rad><m:radPr><m:degHide m:val="1"/></m:radPr>' +
    '<m:deg/><m:e>' +
    `<m:sSup><m:e>${mathRun('x')}</m:e><m:sup>${mathRun('2')}</m:sup></m:sSup>` +
    mathRun(' + 1') + '</m:e></m:rad></m:num>' +
    `<m:den>${mathRun('2')}</m:den></m:f></m:oMath>`;
}

function section(landscape = false, columns = 1) {
  return '<w:sectPr>' +
    '<w:headerReference w:type="default" r:id="rId6"/>' +
    '<w:footerReference w:type="default" r:id="rId7"/>' +
    '<w:type w:val="nextPage"/>' +
    (landscape ?
      '<w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/>' :
      '<w:pgSz w:w="11906" w:h="16838"/>') +
    '<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"' +
    ' w:header="720" w:footer="720" w:gutter="0"/>' +
    `<w:cols w:num="${columns}" w:space="720" w:equalWidth="1"/>` +
    '<w:docGrid w:linePitch="360"/></w:sectPr>';
}

const arabicProps =
  '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Arial"/>' +
  '<w:rtl/><w:cs/><w:lang w:val="en-US" w:bidi="ar-SA"/>';

const arabic = text => run(text, arabicProps);
const bidi = '<w:bidi/><w:jc w:val="right"/>';

const passage =
  'At sunrise the survey team followed the river through open fields and narrow valleys. ' +
  'Each station offered a different view of the water, the surrounding trees and the paths ' +
  'used by local residents. The observers recorded their findings before returning to the village.';

export const docxTexts = [
  ...Array.from({ length: 21 }, (_, i) => marker('W', i + 1)),
  ...Array.from({ length: 60 }, (_, i) => marker('P', i + 1, 3)),
  ...Array.from({ length: 12 }, (_, i) => marker('C', i + 1)),
  'W22',
  ...Array.from({ length: 59 }, (_, i) => marker('R', i + 1, 3))
];

function wordDocument() {
  const justified = [
    'W04 The river follows a winding course through the valley.',
    'Several small bridges connect the farms on either bank.',
    'Morning light reaches the eastern fields before the road.',
    'The survey team measures the depth at regular intervals.',
    'Every reading is checked against the previous observation.',
    'The final results are collected in the regional report.'
  ].map(line => run(line)).join('<w:r><w:br/></w:r>');

  const formatted = [
    ['bold', '<w:b/>'],
    ['italic', '<w:i/>'],
    ['underlined', '<w:u w:val="single"/>'],
    ['struck', '<w:strike/>'],
    ['red', '<w:color w:val="FF0000"/>'],
    ['highlighted', '<w:highlight w:val="yellow"/>'],
    ['subscript', '<w:vertAlign w:val="subscript"/>'],
    ['superscript', '<w:vertAlign w:val="superscript"/>'],
    ['larger', '<w:sz w:val="36"/>'],
    ['small caps', '<w:smallCaps/>'],
    ['double strikethrough', '<w:dstrike/>']
  ].map(([text, props]) => run(' ') + run(text, props)).join('');

  const tab = '<w:r><w:tab/></w:r>';
  const tabs = '<w:tabs><w:tab w:val="left" w:pos="1440"/>' +
    '<w:tab w:val="center" w:pos="4500"/>' +
    '<w:tab w:val="right" w:leader="dot" w:pos="9000"/></w:tabs>';

  const body = [
    textPara('W01 River Survey Report', pStyle('Title')),
    textPara('W02 The valley and its communities', pStyle('Heading1')),
    textPara(`W03 ${passage} ${passage} ${passage}`),
    para(justified, '<w:jc w:val="both"/>'),
    para(run('W05 Character formatting') + formatted),
    textPara('W06 Field equipment', listProps(1, 0)),
    textPara('Waterproof notebook and pencil', listProps(1, 1)),
    textPara('Measuring tape and compass', listProps(1, 0)),
    textPara('W07 Survey procedure', listProps(2, 0)),
    textPara('Select the observation point', listProps(2, 1)),
    textPara('Record the first measurement', listProps(2, 2)),
    para(run('W08') + tab + run('Left') + tab + run('Centre') + tab + run('Right'), tabs),
    smallWordTable(),
    para(run('W10 Inline image ') + wordPicture(1, false)),
    para(run('W11 ') + wordPicture(2, true) +
      run(`The photograph floats beside this description. ${passage} ${passage}`)),
    para(wordTextBox()),
    para(run('W13 ') +
      '<w:hyperlink r:id="rId9" w:history="1">' +
      run('Visit example.com', rStyle('Hyperlink')) + '</w:hyperlink>'),
    para(run('W14 The original measurements are archived') +
      `<w:r><w:rPr>${rStyle('FootnoteReference')}</w:rPr>` +
      '<w:footnoteReference w:id="1"/></w:r>' + run('.')),
    para(run('W15 A new page follows.') + '<w:r><w:br w:type="page"/></w:r>'),
    para(run('W16 ') + arabic('تقرير المسح الميداني'), pStyle('Heading1') + bidi),
    para(run('W17 ') + arabic('جمع الفريق البيانات من محطة ') +
      run('River Station 12') + arabic(' خلال عام ') + run('2025') +
      arabic(' وبلغ عدد القراءات ') + run('48') +
      arabic(' قراءة دقيقة في مختلف المواقع.'), bidi),
    para(run('W18 ') + arabic('تحديد موقع القياس'), listProps(3, 0, true)),
    para(arabic('تسجيل النتائج في دفتر الملاحظات'), listProps(3, 0, true)),
    para(arabic('مراجعة البيانات وإعداد التقرير'), listProps(3, 0, true)),
    para(run('W19 Equation ') + wordEquation()),
    textPara('W20 Detailed observations', pStyle('Heading2')),
    times(60, i => {
      const label = marker('P', i + 1, 3);
      if (i === 29) {
        return textPara(`${label} Observations from the lower valley`,
          pStyle('Heading3') + '<w:keepNext/><w:keepLines/>');
      }
      return textPara(`${label} ${passage}`);
    }),
    para(run('W21 Cross-valley observations'), section()),
    times(12, i => {
      const text = `${marker('C', i + 1)} Station ${i + 1} recorded a steady flow near the bank.`;
      // Force content into both columns even when the font metrics differ.
      return para((i === 6 ? '<w:r><w:br w:type="column"/></w:r>' : '') + run(text));
    }),
    para('', section(true, 2)),
    longWordTable(),
    '<w:p/>',
    section()
  ].join('');

  return wordPart('document', `<w:body>${body}</w:body>`);
}

function wordSettings() {
  return wordPart('settings',
    '<w:zoom w:percent="100"/><w:defaultTabStop w:val="720"/>' +
    '<w:characterSpacingControl w:val="doNotCompress"/>' +
    '<w:footnotePr><w:footnote w:id="-1"/><w:footnote w:id="0"/></w:footnotePr>' +
    '<w:compat><w:compatSetting w:name="compatibilityMode"' +
    ' w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat>' +
    '<w:themeFontLang w:val="en-US" w:eastAsia="en-US" w:bidi="ar-SA"/>' +
    '<w:decimalSymbol w:val="."/><w:listSeparator w:val=","/>'
  );
}

function wordFootnotes() {
  return wordPart('footnotes',
    '<w:footnote w:type="separator" w:id="-1">' +
    para('<w:r><w:separator/></w:r>') + '</w:footnote>' +
    '<w:footnote w:type="continuationSeparator" w:id="0">' +
    para('<w:r><w:continuationSeparator/></w:r>') + '</w:footnote>' +
    '<w:footnote w:id="1">' +
    para(`<w:r><w:rPr>${rStyle('FootnoteReference')}</w:rPr><w:footnoteRef/></w:r>` +
      run(' The archive contains the original field notes and calibration records.'),
    pStyle('FootnoteText')) +
    '</w:footnote>'
  );
}

function wordFooter() {
  const field = (name, value) =>
    '<w:r><w:fldChar w:fldCharType="begin" w:dirty="true"/></w:r>' +
    `<w:r><w:instrText xml:space="preserve"> ${esc(name)} </w:instrText></w:r>` +
    '<w:r><w:fldChar w:fldCharType="separate"/></w:r>' +
    run(value) + '<w:r><w:fldChar w:fldCharType="end"/></w:r>';

  return wordPart('ftr', para(
    run('Page ') + field('PAGE', '1') + run(' of ') + field('NUMPAGES', '10'),
    pStyle('Footer') + '<w:jc w:val="center"/>'
  ));
}

export const docx = ({ picture }) => zip({
  '[Content_Types].xml': contentTypes({
    'word/document.xml': `${wordMime}.document.main+xml`,
    'word/styles.xml': `${wordMime}.styles+xml`,
    'word/numbering.xml': `${wordMime}.numbering+xml`,
    'word/settings.xml': `${wordMime}.settings+xml`,
    'word/theme/theme1.xml': `${mime}.theme+xml`,
    'word/footnotes.xml': `${wordMime}.footnotes+xml`,
    'word/header1.xml': `${wordMime}.header+xml`,
    'word/footer1.xml': `${wordMime}.footer+xml`
  }),
  '_rels/.rels': relationships([[1, 'officeDocument', 'word/document.xml']]),
  'word/_rels/document.xml.rels': relationships([
    [1, 'styles', 'styles.xml'],
    [2, 'numbering', 'numbering.xml'],
    [3, 'settings', 'settings.xml'],
    [4, 'theme', 'theme/theme1.xml'],
    [5, 'footnotes', 'footnotes.xml'],
    [6, 'header', 'header1.xml'],
    [7, 'footer', 'footer1.xml'],
    [8, 'image', 'media/image1.png'],
    [9, 'hyperlink', 'https://example.com/', true]
  ]),
  'word/document.xml': wordDocument(),
  'word/styles.xml': wordStyles(),
  'word/numbering.xml': wordNumbering(),
  'word/settings.xml': wordSettings(),
  'word/theme/theme1.xml': theme(),
  'word/footnotes.xml': wordFootnotes(),
  'word/header1.xml': wordPart('hdr',
    textPara('River Survey Report', pStyle('Header') + '<w:jc w:val="right"/>')),
  'word/footer1.xml': wordFooter(),
  'word/media/image1.png': picture
});

const slideWidth = 12192000;
const slideHeight = 6858000;
const pptNamespaces =
  `xmlns:p="${presentation}" xmlns:a="${aNs}" xmlns:r="${relNs}" xmlns:c="${chartNs}"`;

const colorMap =
  'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1"' +
  ' accent2="accent2" accent3="accent3" accent4="accent4"' +
  ' accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"';

const masterColors = '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>';
const noLine = '<a:ln><a:noFill/></a:ln>';
const rect = '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>';
const schemeFill = color =>
  `<a:solidFill><a:schemeClr val="${esc(color)}"/></a:solidFill>`;
const rgbFill = color =>
  `<a:solidFill><a:srgbClr val="${esc(color)}"/></a:solidFill>`;

function pptPart(root, body, attrs = '') {
  return xml + `<p:${root} ${pptNamespaces}${attrs}>${body}</p:${root}>`;
}

function transform(x, y, cx, cy, rotation = 0) {
  return `<a:xfrm${rotation ? ` rot="${rotation}"` : ''}>` +
    `<a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>`;
}

function shapeTree(shapes) {
  return '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/>' +
    '<p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
    '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/>' +
    '<a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>' +
    shapes + '</p:spTree>';
}

function pptRun(text, size, color = 'tx1', bold = false) {
  return '<a:r>' +
    `<a:rPr lang="en-US"${size ? ` sz="${size}"` : ''}${bold ? ' b="1"' : ''}>` +
    schemeFill(color) + '</a:rPr>' +
    `<a:t>${esc(text)}</a:t></a:r>`;
}

function pptPara(text, size, options = {}) {
  const { level = 0, align = 'l', bullet = '', color = 'tx1', bold = false } = options;
  const indent = bullet ? ` marL="${342900 * (level + 1)}" indent="-285750"` : '';
  const bulletXml = bullet === 'number' ?
    '<a:buAutoNum type="arabicPeriod" startAt="1"/>' :
    bullet ? `<a:buFont typeface="Arial"/><a:buChar char="${esc(bullet)}"/>` :
      '<a:buNone/>';

  return `<a:p><a:pPr lvl="${level}" algn="${align}"${indent}>` +
    '<a:spcAft><a:spcPts val="1000"/></a:spcAft>' +
    bulletXml + '</a:pPr>' +
    pptRun(text, size, color, bold) +
    `<a:endParaRPr lang="en-US"${size ? ` sz="${size}"` : ''}/></a:p>`;
}

function pptShape(id, name, props, paragraphs = '', options = {}) {
  const { placeholder = '', anchor = 'ctr', textBox = false } = options;
  const body = paragraphs ?
    `<p:txBody><a:bodyPr wrap="square" anchor="${anchor}"/>` +
    `<a:lstStyle/>${paragraphs}</p:txBody>` : '';

  return '<p:sp><p:nvSpPr>' +
    `<p:cNvPr id="${id}" name="${esc(name)}"/>` +
    `<p:cNvSpPr${textBox ? ' txBox="1"' : ''}/>` +
    `<p:nvPr>${placeholder}</p:nvPr></p:nvSpPr>` +
    `<p:spPr>${props}</p:spPr>${body}</p:sp>`;
}

function placeholder(id, type, idx, text, box, size, align = 'l') {
  const ph = `<p:ph type="${type}"${idx ? ` idx="${idx}"` : ''}/>`;
  const props = box ? transform(...box) + rect + '<a:noFill/>' + noLine : '';
  const title = type === 'title' || type === 'ctrTitle';
  const paragraphs = text ?
    pptPara(text, size, { align, color: title ? 'accent1' : 'tx1', bold: title }) :
    '<a:p><a:endParaRPr lang="en-US"/></a:p>';

  return pptShape(id, title ? 'Title' : 'Content', props, paragraphs, {
    placeholder: ph,
    anchor: type === 'body' || type === 'obj' ? 't' : 'ctr'
  });
}

const titleBox = [609600, 228600, 10972800, 914400];
const contentBox = [762000, 1371600, 10668000, 4953000];
const centreTitleBox = [914400, 2057400, 10363200, 1371600];
const subtitleBox = [1219200, 3657600, 9753600, 914400];

function textStyles() {
  const levels = (size, bullets) => times(9, i => {
    const n = i + 1;
    const fontSize = Math.max(1400, size - i * 200);
    return `<a:lvl${n}pPr marL="${bullets ? n * 342900 : 0}"` +
      ` indent="${bullets ? -285750 : 0}" algn="l">` +
      (bullets ?
        `<a:buFont typeface="Arial"/><a:buChar char="${['•', '–', '▪'][i % 3]}"/>` :
        '<a:buNone/>') +
      `<a:defRPr sz="${fontSize}">${schemeFill('tx1')}` +
      '<a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/>' +
      `</a:defRPr></a:lvl${n}pPr>`;
  });

  return '<p:txStyles><p:titleStyle><a:lvl1pPr algn="l"><a:buNone/>' +
    `<a:defRPr sz="3600">${schemeFill('accent1')}` +
    '<a:latin typeface="+mj-lt"/><a:ea typeface="+mj-ea"/><a:cs typeface="+mj-cs"/>' +
    '</a:defRPr></a:lvl1pPr></p:titleStyle>' +
    `<p:bodyStyle>${levels(2800, true)}</p:bodyStyle>` +
    `<p:otherStyle>${levels(1800, false)}</p:otherStyle></p:txStyles>`;
}

function slideMaster() {
  const shapes =
    placeholder(2, 'title', 0, 'Master title', titleBox, 3600) +
    placeholder(3, 'body', 1, 'Master content', contentBox, 2800);

  return pptPart('sldMaster',
    '<p:cSld name="Office"><p:bg><p:bgPr>' +
    schemeFill('bg1') + '<a:effectLst/></p:bgPr></p:bg>' +
    shapeTree(shapes) + '</p:cSld>' +
    `<p:clrMap ${colorMap}/>` +
    '<p:sldLayoutIdLst>' +
    '<p:sldLayoutId id="2147483649" r:id="rId1"/>' +
    '<p:sldLayoutId id="2147483650" r:id="rId2"/>' +
    '</p:sldLayoutIdLst>' + textStyles()
  );
}

function slideLayout(titleOnly) {
  const name = titleOnly ? 'Title Slide' : 'Title and Content';
  const shapes = titleOnly ?
    placeholder(2, 'ctrTitle', 0, '', centreTitleBox, 4400, 'ctr') +
    placeholder(3, 'subTitle', 1, '', subtitleBox, 2400, 'ctr') :
    placeholder(2, 'title', 0, '', titleBox, 3600) +
    placeholder(3, 'obj', 1, '', contentBox, 2800);

  return pptPart('sldLayout',
    `<p:cSld name="${name}">${shapeTree(shapes)}</p:cSld>${masterColors}`,
    ` type="${titleOnly ? 'title' : 'obj'}" preserve="1"`
  );
}

function slide(shapes) {
  return pptPart('sld', `<p:cSld>${shapeTree(shapes)}</p:cSld>${masterColors}`);
}

function presentationPart() {
  return pptPart('presentation',
    '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>' +
    '<p:sldIdLst>' +
    times(5, i => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`) +
    '</p:sldIdLst>' +
    `<p:sldSz cx="${slideWidth}" cy="${slideHeight}" type="screen16x9"/>` +
    '<p:notesSz cx="6858000" cy="9144000"/>' +
    '<p:defaultTextStyle><a:defPPr><a:defRPr lang="en-US"/></a:defPPr>' +
    '</p:defaultTextStyle>'
  );
}

export const pptxTexts = ['S1', 'S2', 'S3', 'S4', 'S5'];

const slideTitle = text => placeholder(2, 'title', 0, text, null, 3400);

function titleSlide() {
  return slide(
    placeholder(2, 'ctrTitle', 0, 'S1 River Survey', null, 4600, 'ctr') +
    placeholder(3, 'subTitle', 1, 'Field observations and regional results', null, 2600, 'ctr')
  );
}

function bulletSlide() {
  const paragraphs = [
    pptPara('Survey equipment', 2800, { bullet: '•' }),
    pptPara('Measuring instruments', 2400, { level: 1, bullet: '–' }),
    pptPara('Depth gauge and compass', 2100, { level: 2, bullet: '▪' }),
    pptPara('Record the measurements', 2800, { bullet: 'number' }),
    pptPara('Review the station notes', 2400, { level: 1, bullet: '–' }),
    pptPara('Prepare the final report', 2800, { bullet: '•' })
  ].join('');

  return slide(slideTitle('S2 Survey procedure') +
    pptShape(3, 'Survey outline', '', paragraphs, {
      placeholder: '<p:ph type="obj" idx="1"/>',
      anchor: 't'
    })
  );
}

function shapeGroup() {
  const first = pptShape(4, 'Grouped rectangle',
    transform(0, 0, 3000000, 1800000) + rect + schemeFill('accent1') + noLine,
    pptPara('North', 2200, { align: 'ctr', color: 'lt1', bold: true }));

  const second = pptShape(5, 'Grouped ellipse',
    transform(3400000, 0, 3000000, 1800000) +
    '<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>' +
    schemeFill('accent2') + noLine,
    pptPara('South', 2200, { align: 'ctr', color: 'lt1', bold: true }));

  // The child coordinate space is twice the displayed group size.
  return '<p:grpSp><p:nvGrpSpPr><p:cNvPr id="3" name="Scaled stations"/>' +
    '<p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
    '<p:grpSpPr><a:xfrm><a:off x="762000" y="1676400"/>' +
    '<a:ext cx="3200000" cy="900000"/><a:chOff x="0" y="0"/>' +
    '<a:chExt cx="6400000" cy="1800000"/></a:xfrm></p:grpSpPr>' +
    first + second + '</p:grpSp>';
}

function customGeometry() {
  return '<a:custGeom><a:avLst><a:gd name="adj" fmla="val 25000"/></a:avLst>' +
    '<a:gdLst><a:gd name="radius" fmla="*/ h adj 100000"/>' +
    '<a:gd name="rightEdge" fmla="+- w 0 radius"/>' +
    '<a:gd name="bottomEdge" fmla="+- h 0 radius"/></a:gdLst>' +
    '<a:ahLst/><a:cxnLst/><a:rect l="l" t="t" r="r" b="b"/>' +
    '<a:pathLst><a:path>' +
    '<a:moveTo><a:pt x="radius" y="0"/></a:moveTo>' +
    '<a:lnTo><a:pt x="rightEdge" y="0"/></a:lnTo>' +
    '<a:arcTo wR="radius" hR="radius" stAng="16200000" swAng="5400000"/>' +
    '<a:lnTo><a:pt x="w" y="bottomEdge"/></a:lnTo>' +
    '<a:arcTo wR="radius" hR="radius" stAng="0" swAng="5400000"/>' +
    '<a:lnTo><a:pt x="radius" y="h"/></a:lnTo>' +
    '<a:arcTo wR="radius" hR="radius" stAng="5400000" swAng="5400000"/>' +
    '<a:lnTo><a:pt x="0" y="radius"/></a:lnTo>' +
    '<a:arcTo wR="radius" hR="radius" stAng="10800000" swAng="5400000"/>' +
    '<a:close/></a:path></a:pathLst></a:custGeom>';
}

function gradientFill() {
  return '<a:gradFill rotWithShape="1"><a:gsLst>' +
    '<a:gs pos="0"><a:schemeClr val="accent1"/></a:gs>' +
    '<a:gs pos="50000"><a:schemeClr val="accent5"/></a:gs>' +
    '<a:gs pos="100000"><a:schemeClr val="accent6"/></a:gs>' +
    '</a:gsLst><a:lin ang="2700000" scaled="1"/></a:gradFill>';
}

function shapesSlide() {
  const rotated = pptShape(6, 'Rotated rectangle',
    transform(4900000, 1750000, 3000000, 1150000, 1200000) +
    rect + schemeFill('accent6') + noLine,
    pptPara('Rotated 20°', 2300, { align: 'ctr', color: 'lt1', bold: true }));

  const custom = pptShape(7, 'Guided curved shape',
    transform(8500000, 1550000, 2850000, 1550000) +
    customGeometry() + schemeFill('accent4') +
    `<a:ln w="25400">${schemeFill('accent2')}</a:ln>`,
    pptPara('Curved corners', 1900, { align: 'ctr', color: 'dk1' }));

  const gradient = pptShape(8, 'Gradient rectangle',
    transform(900000, 3800000, 4200000, 1450000) +
    rect + gradientFill() + noLine,
    pptPara('Water flow', 2600, { align: 'ctr', color: 'lt1', bold: true }));

  const arrow = '<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="9" name="Dashed arrow"/>' +
    '<p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr>' +
    transform(5950000, 4500000, 5100000, 0) +
    '<a:prstGeom prst="line"><a:avLst/></a:prstGeom>' +
    `<a:ln w="50800">${schemeFill('accent1')}<a:prstDash val="dash"/>` +
    '<a:headEnd type="triangle" w="lg" len="lg"/><a:tailEnd type="none"/>' +
    '</a:ln></p:spPr></p:cxnSp>';

  return slide(slideTitle('S3 Shapes and transformations') +
    shapeGroup() + rotated + custom + gradient + arrow);
}

const categories = ['North', 'East', 'South', 'West'];

function chartCache(values, numeric = false) {
  const tag = numeric ? 'numCache' : 'strCache';
  return `<c:${tag}>` +
    (numeric ? '<c:formatCode>General</c:formatCode>' : '') +
    `<c:ptCount val="${values.length}"/>` +
    values.map((value, i) =>
      `<c:pt idx="${i}"><c:v>${esc(value)}</c:v></c:pt>`
    ).join('') + `</c:${tag}>`;
}

function chartSeries(index, name, values, pie) {
  const column = index === 0 ? 'B' : 'C';
  const points = pie ? times(values.length, i =>
    `<c:dPt><c:idx val="${i}"/><c:spPr>${schemeFill(`accent${i + 1}`)}</c:spPr></c:dPt>`
  ) : '';

  return `<c:ser><c:idx val="${index}"/><c:order val="${index}"/>` +
    '<c:tx><c:strRef>' +
    `<c:f>Sheet1!$${column}$1</c:f>${chartCache([name])}</c:strRef></c:tx>` +
    `<c:spPr>${schemeFill(`accent${index + 1}`)}${noLine}</c:spPr>` +
    points +
    '<c:cat><c:strRef><c:f>Sheet1!$A$2:$A$5</c:f>' +
    `${chartCache(categories)}</c:strRef></c:cat>` +
    '<c:val><c:numRef>' +
    `<c:f>Sheet1!$${column}$2:$${column}$5</c:f>` +
    `${chartCache(values, true)}</c:numRef></c:val></c:ser>`;
}

function chartAxes() {
  return '<c:catAx><c:axId val="100"/>' +
    '<c:scaling><c:orientation val="minMax"/></c:scaling>' +
    '<c:delete val="0"/><c:axPos val="b"/>' +
    '<c:majorTickMark val="none"/><c:minorTickMark val="none"/>' +
    '<c:tickLblPos val="nextTo"/><c:crossAx val="200"/>' +
    '<c:crosses val="autoZero"/><c:auto val="1"/>' +
    '<c:lblAlgn val="ctr"/><c:lblOffset val="100"/></c:catAx>' +
    '<c:valAx><c:axId val="200"/>' +
    '<c:scaling><c:orientation val="minMax"/><c:min val="0"/></c:scaling>' +
    '<c:delete val="0"/><c:axPos val="l"/><c:majorGridlines/>' +
    '<c:numFmt formatCode="0" sourceLinked="0"/>' +
    '<c:majorTickMark val="none"/><c:minorTickMark val="none"/>' +
    '<c:tickLblPos val="nextTo"/><c:crossAx val="100"/>' +
    '<c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>';
}

function chartPart(pie) {
  const title = pie ? 'Share by region' : 'Seasonal measurements';
  const plot = pie ?
    '<c:pieChart><c:varyColors val="1"/>' +
    chartSeries(0, 'Regional share', [30, 20, 35, 15], true) +
    '<c:firstSliceAng val="0"/></c:pieChart>' :
    '<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/>' +
    '<c:varyColors val="0"/>' +
    chartSeries(0, 'Spring', [18, 32, 24, 40], false) +
    chartSeries(1, 'Autumn', [26, 21, 38, 34], false) +
    '<c:gapWidth val="150"/><c:overlap val="0"/>' +
    '<c:axId val="100"/><c:axId val="200"/></c:barChart>' + chartAxes();

  return xml + `<c:chartSpace xmlns:c="${chartNs}" xmlns:a="${aNs}" xmlns:r="${relNs}">` +
    '<c:date1904 val="0"/><c:lang val="en-US"/><c:roundedCorners val="0"/>' +
    '<c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/>' +
    `<a:p>${pptRun(title, 1600, 'tx1', true)}<a:endParaRPr lang="en-US"/></a:p>` +
    '</c:rich></c:tx><c:layout/><c:overlay val="0"/></c:title>' +
    '<c:autoTitleDeleted val="0"/>' +
    `<c:plotArea><c:layout/>${plot}</c:plotArea>` +
    '<c:legend><c:legendPos val="b"/><c:layout/><c:overlay val="0"/></c:legend>' +
    '<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/>' +
    '<c:showDLblsOverMax val="0"/></c:chart>' +
    `<c:spPr>${rgbFill('FFFFFF')}${noLine}</c:spPr></c:chartSpace>`;
}

function graphicFrame(id, name, box, uri, content) {
  const [x, y, cx, cy] = box;
  return '<p:graphicFrame><p:nvGraphicFramePr>' +
    `<p:cNvPr id="${id}" name="${esc(name)}"/>` +
    '<p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr>' +
    '<p:nvPr/></p:nvGraphicFramePr>' +
    `<p:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></p:xfrm>` +
    `<a:graphic><a:graphicData uri="${esc(uri)}">${content}</a:graphicData></a:graphic>` +
    '</p:graphicFrame>';
}

function chartsSlide() {
  return slide(slideTitle('S4 Regional measurements') +
    graphicFrame(3, 'Clustered column chart', [457200, 1371600, 5943600, 4800600],
      chartNs, '<c:chart r:id="rId2"/>') +
    graphicFrame(4, 'Regional pie chart', [6553200, 1371600, 5181600, 4800600],
      chartNs, '<c:chart r:id="rId3"/>')
  );
}

function pptCell(text, attrs = '', header = false) {
  const fill = header ? schemeFill('accent1') : rgbFill('EAF0FA');
  const edges = ['L', 'R', 'T', 'B'].map(side =>
    `<a:ln${side} w="12700">${rgbFill('FFFFFF')}<a:prstDash val="solid"/></a:ln${side}>`
  ).join('');

  const paragraph = text ?
    pptPara(text, 1700, { align: 'ctr', color: header ? 'lt1' : 'dk1', bold: header }) :
    '<a:p><a:endParaRPr lang="en-US"/></a:p>';

  return `<a:tc${attrs}><a:txBody><a:bodyPr/><a:lstStyle/>${paragraph}</a:txBody>` +
    `<a:tcPr anchor="ctr">${edges}${fill}</a:tcPr></a:tc>`;
}

function pptTable() {
  const row = cells => `<a:tr h="800000">${cells.join('')}</a:tr>`;
  const rows = [
    row([
      pptCell('Station results', ' gridSpan="2"', true),
      pptCell('', ' hMerge="1"', true),
      pptCell('Total', '', true)
    ]),
    row([pptCell('North'), pptCell('Spring'), pptCell('18')]),
    row([pptCell('East'), pptCell('Autumn'), pptCell('21')]),
    row([pptCell('South'), pptCell('Spring'), pptCell('24')]),
    row([pptCell('West'), pptCell('Autumn'), pptCell('34')])
  ].join('');

  const table = '<a:tbl><a:tblPr firstRow="1" bandRow="1">' +
    '<a:tableStyleId>{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}</a:tableStyleId>' +
    '</a:tblPr><a:tblGrid><a:gridCol w="2100000"/>' +
    '<a:gridCol w="2100000"/><a:gridCol w="1500000"/></a:tblGrid>' +
    rows + '</a:tbl>';

  return graphicFrame(3, 'Survey results table', [609600, 1600000, 5700000, 4000000],
    `${drawing}/table`, table);
}

function croppedPicture() {
  return '<p:pic><p:nvPicPr><p:cNvPr id="4" name="Cropped photograph"' +
    ' descr="River survey photograph with the left quarter cropped"/>' +
    '<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/>' +
    '</p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/>' +
    '<a:srcRect l="25000" t="0" r="0" b="0"/>' +
    '<a:stretch><a:fillRect/></a:stretch></p:blipFill>' +
    '<p:spPr>' + transform(6800000, 1750000, 4700000, 3600000) +
    rect + noLine + '</p:spPr></p:pic>';
}

function tableSlide() {
  return slide(slideTitle('S5 Survey results and photograph') +
    pptTable() + croppedPicture());
}

export const pptx = ({ picture }) => {
  const overrides = {
    'ppt/presentation.xml': `${pptMime}.presentation.main+xml`,
    'ppt/slideMasters/slideMaster1.xml': `${pptMime}.slideMaster+xml`,
    'ppt/slideLayouts/slideLayout1.xml': `${pptMime}.slideLayout+xml`,
    'ppt/slideLayouts/slideLayout2.xml': `${pptMime}.slideLayout+xml`,
    'ppt/theme/theme1.xml': `${mime}.theme+xml`,
    'ppt/charts/chart1.xml': `${mime}.drawingml.chart+xml`,
    'ppt/charts/chart2.xml': `${mime}.drawingml.chart+xml`
  };

  const parts = {
    '_rels/.rels': relationships([[1, 'officeDocument', 'ppt/presentation.xml']]),
    'ppt/presentation.xml': presentationPart(),
    'ppt/_rels/presentation.xml.rels': relationships([
      [1, 'slideMaster', 'slideMasters/slideMaster1.xml'],
      ...Array.from({ length: 5 }, (_, i) => [i + 2, 'slide', `slides/slide${i + 1}.xml`])
    ]),
    'ppt/slideMasters/slideMaster1.xml': slideMaster(),
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': relationships([
      [1, 'slideLayout', '../slideLayouts/slideLayout1.xml'],
      [2, 'slideLayout', '../slideLayouts/slideLayout2.xml'],
      [3, 'theme', '../theme/theme1.xml']
    ]),
    'ppt/slideLayouts/slideLayout1.xml': slideLayout(true),
    'ppt/slideLayouts/slideLayout2.xml': slideLayout(false),
    'ppt/theme/theme1.xml': theme(),
    'ppt/charts/chart1.xml': chartPart(false),
    'ppt/charts/chart2.xml': chartPart(true),
    'ppt/media/image1.png': picture
  };

  for (let i = 1; i <= 2; i++) {
    parts[`ppt/slideLayouts/_rels/slideLayout${i}.xml.rels`] =
      relationships([[1, 'slideMaster', '../slideMasters/slideMaster1.xml']]);
  }

  const slides = [titleSlide, bulletSlide, shapesSlide, chartsSlide, tableSlide];

  slides.forEach((makeSlide, i) => {
    const n = i + 1;
    const name = `ppt/slides/slide${n}.xml`;
    const layout = n === 1 ? 1 : 2;
    const rels = [[1, 'slideLayout', `../slideLayouts/slideLayout${layout}.xml`]];

    if (n === 4) {
      rels.push([2, 'chart', '../charts/chart1.xml']);
      rels.push([3, 'chart', '../charts/chart2.xml']);
    }
    if (n === 5) {
      rels.push([2, 'image', '../media/image1.png']);
    }

    overrides[name] = `${pptMime}.slide+xml`;
    parts[name] = makeSlide();
    parts[`ppt/slides/_rels/slide${n}.xml.rels`] = relationships(rels);
  });

  return zip({ '[Content_Types].xml': contentTypes(overrides), ...parts });
};
