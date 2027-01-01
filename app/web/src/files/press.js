// The printing press: turns pages of words, shapes and pictures into a PDF, away from the page. The same pages always make the same
// file, byte for byte, because notes are kept under the sum of its bytes. All numbers are points, from the top left corner.
// A page: { w, h, items, links }. Items: words { t, x, y, look, m }, shapes { d, fill, line, wide, dash, m }, pictures { pic, x, y, w, h, crop, m }.
import { connect } from '../lib/rpc.js';
import { Face, isRtl } from './face.js';

const n3 = v => { if (!Number.isFinite(v)) return '0'; const s = (Math.round(v * 1000) / 1000).toString(); return s === '-0' ? '0' : s.includes('e') ? '0' : s; }, bytes = new TextEncoder();
const flat = async data => new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
const rgb = c => { const v = parseInt(c.slice(1, 7), 16); return [v >> 16 & 255, v >> 8 & 255, v & 255].map(x => n3(x / 255)).join(' '); }, clear = c => c.length > 7 ? parseInt(c.slice(7, 9), 16) / 255 : 1;
const utf16 = s => '<FEFF' + [...Array(s.length).keys()].map(i => s.charCodeAt(i).toString(16).padStart(4, '0')).join('') + '>', hex4 = v => v.toString(16).padStart(4, '0');

class Paper { // the file as it grows
  parts = []; at = 0; where = [null];
  add(x) { const b = typeof x === 'string' ? bytes.encode(x) : x; this.parts.push(b); this.at += b.length; }
  id() { this.where.push(0); return this.where.length - 1; }
  put(id, body) { this.where[id] = this.at; this.add(`${id} 0 obj\n${body}\nendobj\n`); return id; }
  async stream(id, dict, data, packed = false) { const d = packed ? data : await flat(data); this.where[id] = this.at; this.add(`${id} 0 obj\n<<${dict}${packed ? '' : '/Filter/FlateDecode'}/Length ${d.length}>>\nstream\n`); this.add(d); this.add('\nendstream\nendobj\n'); return id; }
  end(root, info) { const x = this.at; this.add(`xref\n0 ${this.where.length}\n0000000000 65535 f \n${this.where.slice(1).map(v => String(v).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<</Size ${this.where.length}/Root ${root} 0 R/Info ${info} 0 R>>\nstartxref\n${x}\n%%EOF\n`); return new Blob(this.parts, { type: 'application/pdf' }); }
}

/* Pictures. A JPEG goes in as it is; anything else is unpacked and packed again without loss. */
function jpegOf(b) { // its size and number of colours, if it is one
  if (b[0] !== 0xff || b[1] !== 0xd8) return null; let turn = 1, i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue; } const m = b[i + 1]; if (m === 0xff) { i++; continue; } if (m === 0xd8 || m === 1 || m >= 0xd0 && m <= 0xd7) { i += 2; continue; } const size = b[i + 2] << 8 | b[i + 3];
    if (m === 0xe1 && String.fromCharCode(...b.subarray(i + 4, i + 8)) === 'Exif') { const d = new DataView(b.buffer, b.byteOffset + i + 10, size - 8), le = d.getUint16(0) === 0x4949; try { const o = d.getUint32(4, le); for (let k = 0; k < d.getUint16(o, le); k++) if (d.getUint16(o + 2 + 12 * k, le) === 0x112) turn = d.getUint16(o + 10 + 12 * k, le); } catch {} }
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { h: b[i + 5] << 8 | b[i + 6], w: b[i + 7] << 8 | b[i + 8], colours: b[i + 9], turn: turn >= 1 && turn <= 8 ? turn : 1, adobe: false }; i += 2 + size;
  } return null;
}
const SIDE = 4200; // pixels; larger ones are made smaller, or one picture could take all the memory
const MOST = 2.6e8; // dots; unpacked they take four bytes each
const sizeOf = (b, j = jpegOf(b)) => j ? j.turn > 4 ? [j.h, j.w] : [j.w, j.h] : b[0] === 0x89 && b[1] === 0x50 && b.length > 24 && String.fromCharCode(...b.subarray(12, 16)) === 'IHDR' ? [16, 20].map(i => new DataView(b.buffer, b.byteOffset).getUint32(i)) : null; // read from its head, without unpacking it
export async function pictureIn(paper, blob) {
  const raw = new Uint8Array(await blob.arrayBuffer()), j = jpegOf(raw);
  if (j && j.colours !== 4 && Math.max(j.w, j.h) <= 9000) { const id = paper.id(); await paper.stream(id, `/Type/XObject/Subtype/Image/Width ${j.w}/Height ${j.h}/ColorSpace/${j.colours === 1 ? 'DeviceGray' : 'DeviceRGB'}/BitsPerComponent 8/Filter/DCTDecode`, raw, true); return { id, w: j.w, h: j.h, turn: j.turn }; }
  const big = sizeOf(raw, j); if (big && big[0] * big[1] > MOST) throw new Error('It has too many dots'); const all = await createImageBitmap(blob), k = Math.min(1, SIDE / Math.max(all.width, all.height)), w = Math.max(1, Math.round(all.width * k)), h = Math.max(1, Math.round(all.height * k)), c = new OffscreenCanvas(w, h), g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(all, 0, 0, w, h); all.close();
  const px = g.getImageData(0, 0, w, h).data, n = w * h, col = new Uint8Array(n * 3), see = new Uint8Array(n); let through = false; for (let i = 0; i < n; i++) { col[3 * i] = px[4 * i]; col[3 * i + 1] = px[4 * i + 1]; col[3 * i + 2] = px[4 * i + 2]; if ((see[i] = px[4 * i + 3]) < 255) through = true; }
  const mask = through ? await paper.stream(paper.id(), `/Type/XObject/Subtype/Image/Width ${w}/Height ${h}/ColorSpace/DeviceGray/BitsPerComponent 8`, see) : 0, id = await paper.stream(paper.id(), `/Type/XObject/Subtype/Image/Width ${w}/Height ${h}/ColorSpace/DeviceRGB/BitsPerComponent 8${mask ? `/SMask ${mask} 0 R` : ''}`, col); return { id, w, h, turn: 1 };
}
// How a picture that was taken with the camera on its side is put upright, on a square of one by one
const UPRIGHT = { 1: [1, 0, 0, 1, 0, 0], 2: [-1, 0, 0, 1, 1, 0], 3: [-1, 0, 0, -1, 1, 1], 4: [1, 0, 0, -1, 0, 1], 5: [0, -1, -1, 0, 1, 1], 6: [0, -1, 1, 0, 0, 1], 7: [0, 1, 1, 0, 0, 0], 8: [0, 1, -1, 0, 1, 0] };

export async function make({ pages, pics = [], looks = [], title = '' }, progress = () => {}) {
  const paper = new Paper(); paper.add('%PDF-1.7\n%\u00e2\u00e3\u00cf\u00d3\n'); const root = paper.id(), tree = paper.id(), info = paper.id(), leaves = pages.map(() => paper.id());
  const faces = new Map(), every = [], faceOf = look => { const k = `${look.style}|${look.family}`; let f = faces.get(k); if (!f || f.glyphs.length > 6000) { const n = every.length; f = new Face(`Read${String.fromCharCode(65 + n % 26)}${n}`, look.style, look.family); f.id = paper.id(); f.tag = `F${n}`; faces.set(k, f); every.push(f); } return f; }; // a font has room for some 6400 letters; Chinese can need a second one
  const kept = new Map(), pictureOf = async i => { if (!kept.has(i)) kept.set(i, pics[i] ? await pictureIn(paper, pics[i]).catch(e => { console.warn(`A picture could not be read: ${e.message}`); return null; }) : null); return kept.get(i); };
  let since = performance.now();
  for (const [p, page] of pages.entries()) {
    const out = [`1 0 0 -1 0 ${n3(page.h)} cm`], fonts = new Set(), xs = new Map(), states = new Map(), shades = []; let ink = null;
    const state = v => { v = Math.round(v * 100) / 100; if (v >= 1) return ''; if (!states.has(v)) states.set(v, `G${states.size}`); return `/${states.get(v)} gs `; }, on = m => m ? `${m.map(n3).join(' ')} cm ` : '';
    let framed = false; const close = () => { if (framed) { out.push('Q'); framed = false; ink = null; } };
    for (const it of page.items) {
      close(); if (it.within) { out.push(`q ${it.within.map(n3).join(' ')} re W n`); framed = true; ink = null; } // only this part of the page is drawn on
      if (it.t !== undefined) {
        const look = looks[it.look], face = faceOf(look), z = look.size; fonts.add(face); const a = clear(look.color), text = [], [A, B, C, D, E, F] = it.m ?? [1, 0, 0, 1, 0, 0]; let x = it.x;
        // Word by word, each a run of its own letters; the blanks between them are letters too, so that the words stay apart when they are read back.
        const bits = s => s.match(/\s+|\S+/g) ?? [], parts = it.runs ? it.runs.flatMap(([s, back]) => { const l = bits(s).map(q => [q, back]); return back ? l.reverse() : l; }) : bits(it.t).map(q => [q, isRtl(q) || !!it.rtl && !isRtl(it.t)]);
        for (const [part, back] of parts) {
          const at = face.spell(/^\s/.test(part) ? part.replace(/\s/g, ' ') : part, back), space = look.space ?? 0; let s = '', prev = 0, k = 0; for (const [g, from] of at) { const want = from * 1000, gap = want - prev; if (Math.abs(gap) > .5 || space && k) s += `>${n3(-(gap + (space && k ? space / z * 1000 : 0)))}<`; s += hex4(g); prev = want + face.glyphs[g].w * 1000 / 2048; k++; }
          const w = at.long * z + space * at.length; text.push([part, x, s, w]); x += w;
        }
        if (it.rtl && !it.runs) { let right = it.x + (it.wide ?? x - it.x); for (const q of text) { right -= q[3]; q[1] = right; } text.reverse(); }
        const paint = `${rgb(look.color)} rg`, move = ([, x, s]) => `${[A, B, -C, -D, A * x + C * it.y + E, B * x + D * it.y + F].map(n3).join(' ')} Tm[<${s}>]TJ`; const body = `BT/${face.tag} ${n3(z)} Tf ${text.map(move).join(' ')} ET`;
        if (a < 1) out.push(`q ${state(a)}${paint} ${body} Q`); else { if (ink !== paint) out.push(ink = paint); out.push(body); }
      } else if (it.d !== undefined) { if (/NaN|Infinity|undefined/.test(it.d)) continue;
        const f = it.fill, l = it.line, act = f && l ? (it.odd ? 'B*' : 'B') : f ? (it.odd ? 'f*' : 'f') : l ? 'S' : 'n'; if (act === 'n') continue; let s = 'q ' + on(it.m); if (typeof f === 'string') s += `${rgb(f)} rg ${clear(f) < 1 && !l ? state(clear(f)) : ''}`;
        if (l) s += `${rgb(l)} RG ${n3(it.wide ?? 1)} w ${it.round === false ? '' : '1 j '}${it.dash ? `[${it.dash.map(n3).join(' ')}] 0 d ` : ''}${clear(l) < 1 ? state(clear(l)) : ''}`;
        if (f && typeof f !== 'string') { const id = shades.push(f) - 1; s += `q ${it.d} ${it.odd ? 'W*' : 'W'} n ${state(f.clear ?? 1)}/S${id} sh Q ${l ? `${it.d} S ` : ''}`; } else s += `${it.d} ${act} `; out.push(s + 'Q');
      } else if (it.pic !== undefined) {
        const pic = await pictureOf(it.pic); if (!pic) continue; xs.set(it.pic, pic.id); const [l, t, r, b] = it.crop ?? [0, 0, 0, 0], W = it.w / Math.max(.001, 1 - l - r), H = it.h / Math.max(.001, 1 - t - b), u = UPRIGHT[pic.turn];
        out.push(`q ${on(it.m)}${it.clip ? `${it.clip} W n ` : l || t || r || b ? `${[it.x, it.y, it.w, it.h].map(n3).join(' ')} re W n ` : ''}${it.clear < 1 ? state(it.clear) : ''}${[W, 0, 0, -H, it.x - l * W, it.y - t * H + H].map(n3).join(' ')} cm ${pic.turn > 1 ? u.map(n3).join(' ') + ' cm ' : ''}/X${it.pic} Do Q`);
      }
    }
    close(); const box = ({ x, y, w, h }) => [x, page.h - y - h, x + w, page.h - y].map(n3).join(' '), marks = (page.links ?? []).map(l => `<</Type/Annot/Subtype/Link/Rect[${box(l)}]/Border[0 0 0]${l.url ? `/A<</S/URI/URI(${l.url.toWellFormed().replace(/[^\x21-\x7e]/gu, c => encodeURIComponent(c)).replace(/[()\\]/g, '\\$&')})>>` : `/Dest[${leaves[Math.min(leaves.length - 1, l.page)]} 0 R/XYZ null ${n3(pages[Math.min(pages.length - 1, l.page)].h - l.y0)} null]`}>>`);
    const shaded = await Promise.all(shades.map(async f => { const stops = f.stops.length > 1 ? f.stops : [f.stops[0], [1, f.stops[0]?.[1] ?? '#ffffff']], one = (a, b) => `<</FunctionType 2/Domain[0 1]/C0[${rgb(a[1])}]/C1[${rgb(b[1])}]/N 1>>`; const fn = `<</FunctionType 3/Domain[0 1]/Functions[${stops.slice(1).map((s, i) => one(stops[i], s)).join('')}]/Bounds[${stops.slice(1, -1).map(s => n3(s[0])).join(' ')}]/Encode[${stops.slice(1).map(() => '0 1').join(' ')}]>>`; return `<</ShadingType ${f.round ? 3 : 2}/ColorSpace/DeviceRGB/Coords[${f.line.map(n3).join(' ')}]/Extend[true true]/Function ${fn}>>`; }));
    const content = await paper.stream(paper.id(), '', bytes.encode(out.join('\n')));
    paper.put(leaves[p], `<</Type/Page/Parent ${tree} 0 R/MediaBox[0 0 ${n3(page.w)} ${n3(page.h)}]/Contents ${content} 0 R/Resources<</Font<<${[...fonts].map(f => `/${f.tag} ${f.id} 0 R`).join('')}>>/XObject<<${[...xs].map(([i, id]) => `/X${i} ${id} 0 R`).join('')}>>/ExtGState<<${[...states].map(([v, k]) => `/${k}<</ca ${v}/CA ${v}>>`).join('')}>>/Shading<<${shaded.map((s, i) => `/S${i} ${s}`).join('')}>>>>${marks.length ? `/Annots[${marks.join('')}]` : ''}>>`);
    if (performance.now() - since > 80) { since = performance.now(); progress((p + 1) / pages.length); }
  }
  for (const f of every) {
    const { data, box, up, down } = f.file(), file = await paper.stream(paper.id(), `/Length1 ${data.length}`, data), about = paper.put(paper.id(), `<</Type/FontDescriptor/FontName/${f.name}/Flags 4/FontBBox[${box.join(' ')}]/ItalicAngle 0/Ascent ${up}/Descent ${down}/CapHeight ${up}/StemV 80/FontFile2 ${file} 0 R>>`), under = paper.put(paper.id(), `<</Type/Font/Subtype/CIDFontType2/BaseFont/${f.name}/CIDSystemInfo<</Registry(Adobe)/Ordering(Identity)/Supplement 0>>/FontDescriptor ${about} 0 R/CIDToGIDMap/Identity/DW 500/W[0[${f.widths.join(' ')}]]>>`);
    const rows = f.glyphs.map((g, i) => [i, g.text]).filter(([, t]) => t).map(([i, t]) => `<${hex4(i)}><${[...Array(t.length).keys()].map(k => hex4(t.charCodeAt(k))).join('')}>`); let map = '/CIDInit/ProcSet findresource begin 12 dict begin begincmap/CIDSystemInfo<</Registry(Adobe)/Ordering(UCS)/Supplement 0>>def/CMapName/Adobe-Identity-UCS def/CMapType 2 def 1 begincodespacerange<0000><FFFF>endcodespacerange\n';
    for (let i = 0; i < rows.length; i += 100) map += `${Math.min(100, rows.length - i)} beginbfchar\n${rows.slice(i, i + 100).join('\n')}\nendbfchar\n`; const uni = await paper.stream(paper.id(), '', bytes.encode(map + 'endcmap CMapName currentdict/CMap defineresource pop end end'));
    paper.put(f.id, `<</Type/Font/Subtype/Type0/BaseFont/${f.name}/Encoding/Identity-H/DescendantFonts[${under} 0 R]/ToUnicode ${uni} 0 R>>`);
  }
  paper.put(tree, `<</Type/Pages/Kids[${leaves.map(i => `${i} 0 R`).join(' ')}]/Count ${leaves.length}>>`); paper.put(root, `<</Type/Catalog/Pages ${tree} 0 R>>`); paper.put(info, `<</Title${utf16(title)}/Producer(Milori)>>`); return paper.end(root, info);
}

// A picture becomes one page of its own shape. Its longer side is about as long as a sheet of paper, so that a pen writes as thick on it as on one.
const LONG = 842, A4W = 595.28, A4H = 841.89;
async function sizeOfBlob(blob) {
  const known = sizeOf(new Uint8Array(await blob.arrayBuffer())); let [width, height] = known ?? [0, 0];
  if (width * height > MOST) throw new Error('This picture has too many dots');
  if (!(width * height)) { const probe = await createImageBitmap(blob); ({ width, height } = probe); probe.close(); }
  return [width, height];
}
async function sheet({ blob, title }) {
  const [width, height] = await sizeOfBlob(blob), long = Math.max(width, height) * .75, k = long > LONG ? LONG / long : long < 200 ? 200 / long : 1, w = width * .75 * k, h = height * .75 * k;
  return make({ pages: [{ w, h, items: [{ pic: 0, x: 0, y: 0, w, h }] }], pics: [blob], title });
}
// Several photos become one PDF: A4 when a page's shape is close to A4, else its own shape.
async function sheets({ blobs, title, turn }) {
  const pages = [];
  for (let i = 0; i < blobs.length; i++) {
    const [width, height] = await sizeOfBlob(blobs[i]), ratio = Math.max(width, height) / Math.max(1, Math.min(width, height));
    let w, h;
    if (Math.abs(ratio - A4H / A4W) / (A4H / A4W) <= .05) { w = width > height ? A4H : A4W; h = width > height ? A4W : A4H; }
    else { const long = Math.max(width, height) * .75, k = long > LONG ? LONG / long : long < 200 ? 200 / long : 1; w = width * .75 * k; h = height * .75 * k; }
    pages.push({ w, h, items: [{ pic: i, x: 0, y: 0, w, h }] });
  }
  return make({ pages, pics: blobs, title }, v => app.send('progress', { v, turn }));
}

const app = connect(self, { make: ({ turn, ...a }) => make(a, v => app.send('progress', { v, turn })), sheet, sheets });
