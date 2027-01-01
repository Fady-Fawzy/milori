// Small Word documents to test one thing with
import { zip } from './office-kit.mjs';
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', P = 'http://schemas.openxmlformats.org/package/2006/relationships', head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', esc = s => s.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const T = 'application/vnd.openxmlformats-officedocument.wordprocessingml';
// `body` is the inside of w:body; `parts` are heads and feet { name: text, or its paragraphs as XML }, `links` { id: url }, `settings` the inside of w:settings
export const word = (body, { parts = {}, links = {}, settings = '', numbering = '', more = {}, rels = '' } = {}) => zip({
  '[Content_Types].xml': `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${T}.document.main+xml"/></Types>`,
  '_rels/.rels': `${head}<Relationships xmlns="${P}"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`,
  'word/document.xml': `${head}<w:document xmlns:w="${W}" xmlns:r="${R}"><w:body>${body}</w:body></w:document>`, 'word/settings.xml': `${head}<w:settings xmlns:w="${W}">${settings}</w:settings>`, ...(numbering && { 'word/numbering.xml': `${head}<w:numbering xmlns:w="${W}">${numbering}</w:numbering>` }),
  'word/_rels/document.xml.rels': `${head}<Relationships xmlns="${P}"><Relationship Id="set" Type="${R}/settings" Target="settings.xml"/>${numbering ? `<Relationship Id="num" Type="${R}/numbering" Target="numbering.xml"/>` : ''}${Object.keys(parts).map(n => `<Relationship Id="${n}" Type="${R}/header" Target="${n}.xml"/>`).join('')}${Object.entries(links).map(([n, u]) => `<Relationship Id="${n}" Type="${R}/hyperlink" Target="${esc(u)}" TargetMode="External"/>`).join('')}${rels}</Relationships>`, ...more,
  ...Object.fromEntries(Object.entries(parts).map(([n, t]) => [`word/${n}.xml`, `${head}<w:hdr xmlns:w="${W}">${t.startsWith('<') ? t : para(t)}</w:hdr>`])),
});
export const para = (text, { rtl = false, props = '', size = 24 } = {}) => `<w:p><w:pPr>${props}${rtl ? '<w:bidi/>' : ''}</w:pPr><w:r><w:rPr><w:sz w:val="${size}"/><w:szCs w:val="${size}"/>${rtl ? '<w:rtl/>' : ''}</w:rPr><w:t xml:space="preserve">${esc(text)}</w:t></w:r></w:p>`;
export const page = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main', S = 'http://schemas.openxmlformats.org/presentationml/2006/main';
// One slide with these shapes on it
export const slide = shapes => zip({
  '[Content_Types].xml': `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>`,
  '_rels/.rels': `${head}<Relationships xmlns="${P}"><Relationship Id="rId1" Type="${R}/officeDocument" Target="ppt/presentation.xml"/></Relationships>`,
  'ppt/presentation.xml': `${head}<p:presentation xmlns:p="${S}" xmlns:r="${R}"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst><p:sldSz cx="9144000" cy="5143500"/></p:presentation>`,
  'ppt/_rels/presentation.xml.rels': `${head}<Relationships xmlns="${P}"><Relationship Id="rId1" Type="${R}/slide" Target="slides/slide1.xml"/></Relationships>`,
  'ppt/slides/slide1.xml': `${head}<p:sld xmlns:p="${S}" xmlns:a="${A}" xmlns:r="${R}"><p:cSld><p:spTree>${shapes}</p:spTree></p:cSld></p:sld>`,
});
// One slide with a table that runs from right to left
export const table = (rows, rtl) => slide(`<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="2" name="T"/></p:nvGraphicFramePr><p:xfrm><a:off x="914400" y="914400"/><a:ext cx="${rows[0].length * 2e6}" cy="${rows.length * 4e5}"/></p:xfrm><a:graphic><a:graphicData><a:tbl><a:tblPr${rtl ? ' rtl="1"' : ''}/><a:tblGrid>${rows[0].map(() => '<a:gridCol w="2000000"/>').join('')}</a:tblGrid>${rows.map(r => `<a:tr h="400000">${r.map(t => `<a:tc><a:txBody><a:bodyPr/><a:p><a:r><a:rPr sz="1800"/><a:t>${esc(t)}</a:t></a:r></a:p></a:txBody></a:tc>`).join('')}</a:tr>`).join('')}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`);
// Arabic with numbers, other letters and signs in it
export const both = ['السعر ١٢٣٤ جنيه', 'في عام ٢٠٢٦م فقط', 'التاريخ ٢٧/١٢/٢٠٢٦ مساء', 'عام (2026) كان', 'نسبة 50% من الكل', 'ملف PDF. جديد', 'برنامج Microsoft Word (نسخة 16) هنا', 'من 10-20 ثم ٣٠-٤٠', '١٫٥ كجم و ٢٫٧٥ لتر', 'قال: «نعم»، ثم مشى!'];
