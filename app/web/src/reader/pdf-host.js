// Runs all of PDF.js away from the page. The page thread only ever receives finished images,
// ready-measured text positions and plain numbers.
import * as pdfjs from '../../vendor/pdfjs/pdf.min.mjs';
import { connect, withTransfer } from '../lib/rpc.js';
import { readingOrder } from './bidi.js';
import { toStrips } from './strips.js';
import { fold, count, matches } from './fold.js';

const base = new URL('../../vendor/pdfjs/', import.meta.url).href;
// One worker for every document, and ours: PDF.js would take it down with a closing document, and refuse the next one meanwhile.
const worker = new pdfjs.PDFWorker({ port: new Worker(base + 'pdf.worker.min.mjs', { type: 'module' }) });

class WorkerCanvasFactory {
  create(width, height) {
    const canvas = new OffscreenCanvas(Math.max(1, width), Math.max(1, height));
    return { canvas, context: canvas.getContext('2d', { willReadFrequently: true }) };
  }
  reset(c, width, height) { c.canvas.width = width; c.canvas.height = height; }
  destroy(c) { c.canvas.width = c.canvas.height = 0; c.canvas = c.context = null; }
  // Drawn on the CPU: this thread is ours alone, and it leaves the graphics chip free for scrolling.
  getNoAlphaContext(canvas) { return canvas.getContext('2d', { alpha: false, willReadFrequently: true }); }
}
const factory = new WorkerCanvasFactory();
// A worker has no SVG filters. PDF.js uses this same stand-in in its own renderer worker.
class NoFilterFactory {
  addFilter() { return 'none'; }
  addHCMFilter() { return 'none'; }
  addAlphaFilter() { return 'none'; }
  addLuminosityFilter() { return 'none'; }
  addKnockoutFilter() { return 'none'; }
  addHighlightHCMFilter() { return 'none'; }
  addSelectionHCMFilter() { return 'none'; }
  addSelectionFilter() { return 'none'; }
  createSelectionStyle() { return null; }
  destroy() {}
}

// Several documents can be open for a moment: the old one stays usable until the new one has opened.
const docs = new Map();
let lastDoc = 0;
const pageOf = (doc, i) => { const d = docs.get(doc); if (!d) throw Object.assign(new Error('That PDF is closed'), { name: 'RenderingCancelledException' }); return d.pdf.getPage(i + 1); };
const running = new Map(), dropped = new Set(); // draws under way, and those cancelled before they began

// PDF.js draws in 15 ms slices. Yielding through a real message lets a cancel get in between them.
const { port1, port2 } = new MessageChannel();
const slices = [];
port1.onmessage = () => slices.shift()?.();
const nextSlice = go => { slices.push(go); port2.postMessage(0); };

const hex = b => [...new Uint8Array(b)].map(v => v.toString(16).padStart(2, '0')).join('');
const turned = (page, rotation) => (page.rotate + rotation) % 360;
const sizeOf = page => { const v = page.getViewport({ scale: 1 }); return [v.width, v.height]; };

const unwanted = () => Object.assign(new Error('No longer needed'), { name: 'RenderingCancelledException' });
async function draw(page, canvas, { scale, rotation, x = 0, y = 0, intent = 'display' }, id) {
  if (dropped.delete(id)) throw unwanted();
  const viewport = page.getViewport({ scale, rotation: turned(page, rotation), offsetX: -x, offsetY: -y });
  const t = page.render({ canvas, viewport, intent, background: '#ffffff' });
  t.onContinue = nextSlice;
  if (id) running.set(id, t);
  try { await t.promise; } finally { if (id) running.delete(id); }
}

/* Text positions, measured here so the page only has to place them */
const ruler = new OffscreenCanvas(1, 1).getContext('2d');
const ascents = new Map(), widths = new Map();
function ascentOf(family) {
  if (!ascents.has(family)) {
    ruler.font = `100px ${family}`;
    const m = ruler.measureText('');
    ascents.set(family, m.fontBoundingBoxAscent / (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent) || .8);
  }
  return ascents.get(family);
}
function widthOf(text, family) { // at 100 px
  const key = family + '\n' + text;
  if (!widths.has(key)) { if (widths.size > 20000) widths.clear(); ruler.font = `100px ${family}`; widths.set(key, ruler.measureText(text).width); }
  return widths.get(key);
}

// Words that were read from the picture of a page, as pieces like those of the PDF. `lines` are as more/scan/reader.js gives them:
// boxes in points on the page as it is when not turned. Words that would lie on text of the PDF itself are left out.
function scanned(p, rotation, lines, own) {
  const flat = p.getViewport({ scale: 1 }), shown = p.getViewport({ scale: 1, rotation: turned(p, rotation) }), place = (x, y) => shown.convertToViewportPoint(...flat.convertToPdfPoint(x, y)), a = (rotation % 360 + 360) % 360, out = [];
  const taken = own.map(t => [t.x, t.y, t.x + t.w, t.y + t.h]), covered = ([x0, y0, x1, y1]) => { const [x, y] = place((x0 + x1) / 2, (y0 + y1) / 2); return taken.some(b => x > b[0] && x < b[2] && y > b[1] && y < b[3]); };
  for (const { box, rtl, words } of lines) {
    // All words of a line get one height and lie along it, or a highlight would jump with every tail and dot. A scan may be a little askew.
    const xs = words.map(w => (w[0] + w[2]) / 2), ys = words.map(w => (w[1] + w[3]) / 2), mx = xs.reduce((s, v) => s + v, 0) / xs.length, my = ys.reduce((s, v) => s + v, 0) / ys.length;
    const spread = xs.reduce((s, x) => s + (x - mx) ** 2, 0), fit = words.length > 3 && spread ? xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / spread : 0, slope = Math.abs(fit) < .06 ? fit : 0;
    const usual = words.map(w => w[3] - w[1]).sort((p, q) => p - q)[words.length >> 1], high = Math.min(box[3] - box[1], Math.max(usual, box[3] - box[1] - Math.abs(slope) * (box[2] - box[0]))), middle = slope ? my + slope * ((box[0] + box[2]) / 2 - mx) : (box[1] + box[3]) / 2, h = high * .9;
    const kept = words.filter(w => !covered(w)), piece = (s, x0, x1, rtl, end) => { const [x, y] = place(x0, middle + slope * ((x0 + x1) / 2 - (box[0] + box[2]) / 2) - h * .55); out.push({ s, x, y, h, w: x1 - x0, a, f: 'sans-serif', rtl, end }); };
    for (let i = 0; i < kept.length; i++) {
      const [x0, , x1, , , s] = kept[i], next = kept[i + 1]; piece(s, x0, x1, /[\u0590-\u08ff\ufb1d-\ufefc]/.test(s), !next);
      if (next) { const from = rtl ? next[2] : x1, to = rtl ? x0 : next[0]; piece(' ', from, Math.max(from, to), rtl, false); }
    }
  }
  return out;
}
const SPARSE = 30; // a page with fewer letters than this, beside a picture, is a scan with a stamp or a page number on it

// Positions are in PDF points on the page as shown, so zooming never needs a new measurement.
async function piecesOf(p, rotation, lines) {
  const viewport = p.getViewport({ scale: 1, rotation: turned(p, rotation) });
  const { items, styles } = await p.getTextContent();
  const out = [];
  for (const it of items) {
    if (it.str === undefined) continue;
    if (!it.str) { if (it.hasEOL && out.length) out.at(-1).end = true; continue; }
    const style = styles[it.fontName] ?? { fontFamily: 'sans-serif' };
    const m = pdfjs.Util.transform(viewport.transform, it.transform);
    const angle = Math.atan2(m[1], m[0]) + (style.vertical ? Math.PI / 2 : 0);
    const size = Math.hypot(m[2], m[3]);
    if (!size) continue;
    const cos = Math.cos(angle), sin = Math.sin(angle), rise = size * ascentOf(style.fontFamily);
    out.push({
      s: it.str, x: m[4] + rise * sin, y: m[5] - rise * cos, h: size, w: style.vertical ? it.height : it.width, a: angle * 180 / Math.PI,
      u: m[4] * cos + m[5] * sin, v: m[5] * cos - m[4] * sin, f: style.fontFamily, rtl: it.dir === 'rtl', end: it.hasEOL,
    });
  }
  return lines?.length ? [...readingOrder(out), ...scanned(p, rotation, lines, out)] : readingOrder(out);
}
const joins = c => c >= '\u0620' && c <= '\u06ff'; // an Arabic letter cut from its neighbour keeps its joined shape, and so its width
const partOf = (s, k) => s.slice(0, k) + (k > 0 && k < s.length && joins(s[k - 1]) && joins(s[k]) ? '\u200d' : '');
// The shapes that cover match number `n`, one for each piece of text it lies in, as four corners each.
function shapesOf(pieces, [i, a, j, b]) {
  const out = [];
  for (let n = i; n <= j; n++) {
    const p = pieces[n], long = widthOf(p.s, p.f) || 1, part = k => p.w * widthOf(partOf(p.s, k), p.f) / long, turn = p.a * Math.PI / 180, cos = Math.cos(turn), sin = Math.sin(turn);
    let u = n === i ? part(a) : 0, v = n === j ? part(b) : p.w; if (p.rtl) [u, v] = [p.w - v, p.w - u]; if (!(v > u)) continue;
    const low = p.h * 1.1; // for the tails of g and y
    out.push([[u, 0], [v, 0], [v, low], [u, low]].flatMap(([x, y]) => [p.x + x * cos - y * sin, p.y + x * sin + y * cos]));
  }
  return out;
}
const boxOf = shapes => { const box = [Infinity, Infinity, -Infinity, -Infinity]; for (const s of shapes) for (let k = 0; k < 8; k += 2) { box[0] = Math.min(box[0], s[k]); box[1] = Math.min(box[1], s[k + 1]); box[2] = Math.max(box[2], s[k]); box[3] = Math.max(box[3], s[k + 1]); } return box; };

const app = connect(self, {
  async open({ blob, password }) {
    const data = new Uint8Array(await blob.arrayBuffer());
    const id = crypto.subtle.digest('SHA-256', data).then(hex); // copies the bytes now, so handing them on below is safe
    const task = pdfjs.getDocument({
      data, password, worker, ownerDocument: self, CanvasFactory: WorkerCanvasFactory, FilterFactory: NoFilterFactory,
      useWorkerFetch: true, cMapUrl: base + 'cmaps/', cMapPacked: true, standardFontDataUrl: base + 'standard_fonts/', wasmUrl: base + 'wasm/', iccUrl: base + 'iccs/',
      isOffscreenCanvasSupported: false, // else images arrive on the graphics chip and have to be read back to be drawn here
      enableXfa: false, verbosity: 0,
    });
    let gaveUp = false;
    task.onPassword = (answer, reason) => app.call('password', { wrong: reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD })
      .then(p => { gaveUp = p === null; answer(gaveUp ? new Error('No password given') : p); });
    let pdf;
    try { pdf = await task.promise; } catch (e) { task.destroy(); throw gaveUp ? Object.assign(new Error('No password given'), { name: 'Cancelled' }) : e; }
    if (!pdf.numPages) { task.destroy(); throw Object.assign(new Error('No pages'), { name: 'NoPages' }); }
    const first = await pdf.getPage(1).catch(e => { task.destroy(); throw Object.assign(e, { name: 'InvalidPDFException' }); }), hash = await id;
    docs.set(++lastDoc, { pdf, task });
    return { doc: lastDoc, id: hash, count: pdf.numPages, size: sizeOf(first) };
  },
  close({ doc }) { const d = docs.get(doc); docs.delete(doc); return d?.task.destroy(); },

  // What of these pages is shown, how it is turned, and how large their units are: the edges of what is seen, in the file's own numbers
  frames: ({ doc, pages }) => Promise.all(pages.map(async i => { const p = await pageOf(doc, i).catch(() => null); return p && [...p.view, p.rotate, p.userUnit, p.ref?.num ?? null]; })), // and which object of the file it is
  async sizes({ doc, from, to }) {
    const out = new Float64Array((to - from) * 2);
    let last = null; for (let i = from; i < to; i++) { last = await pageOf(doc, i).then(sizeOf).catch(() => last); out.set(last ??= sizeOf(await pageOf(doc, 0)), (i - from) * 2); } // a damaged page is as large as the one before it, and those after it have their own
    return withTransfer(out, [out.buffer]);
  },

  async render({ doc, id, page, width, height, scale, rotation, x, y }) {
    const p = await pageOf(doc, page); if (dropped.delete(id)) throw unwanted();
    const { canvas, context } = factory.create(width, height); let picture;
    try { await draw(p, canvas, { scale, rotation, x, y }, id); picture = await toStrips(canvas, context, () => !dropped.delete(id)); } finally { canvas.width = canvas.height = 0; } // the page thread only has to show it; the memory is given back in any case
    if (!picture) throw unwanted();
    return withTransfer(picture, picture.strips.map(s => s.bitmap));
  },
  cancel({ id }) { const t = running.get(id); if (t) t.cancel(); else dropped.add(id); },
  async release({ doc, page }) { if (docs.has(doc)) (await pageOf(doc, page)).cleanup(); },

  async text({ doc, page, rotation }) {
    return (await piecesOf(await pageOf(doc, page), rotation, docs.get(doc)?.read?.get(page))).map(({ s, x, y, h, w, a, f, rtl, end }) => {
      const natural = widthOf(s, f) * h / 100;
      return { s, x, y, h, a, f, rtl, end, k: natural && s.trim() ? w / natural : 1 };
    });
  },

  // How often the words are found on each page, from one page on, for as many pages as fit in a moment. The next call goes on from there.
  async find({ doc, wanted, from, to }) {
    const until = performance.now() + 24, counts = []; let letters = false;
    for (let i = from; i < to && (i === from || performance.now() < until); i++) {
      const d = docs.get(doc); if (!d) throw unwanted(); // closed meanwhile
      const lines = d.read?.get(i); d.words ??= []; const text = d.words[i] ?? await pageOf(doc, i).then(p => piecesOf(p, 0, lines)).then(p => fold(p).text, e => { console.warn(`Page ${i + 1} could not be searched: ${e.message}`); return ''; });
      if (d.read?.get(i) === lines) d.words[i] = text; // unless words were read for it meanwhile
      counts.push(count(text, wanted)); letters ||= !!text;
    }
    return { counts, letters };
  },
  // Where the matches on one page are: a list of [number of the match, x, y, x, y, x, y, x, y] on the page as it is shown.
  async places({ doc, wanted, page, rotation }) {
    const pieces = await piecesOf(await pageOf(doc, page), rotation, docs.get(doc)?.read?.get(page)), at = matches(pieces, wanted), out = [], boxes = [];
    for (let n = 0; 4 * n < at.length; n++) { const shapes = shapesOf(pieces, at.subarray(4 * n, 4 * n + 4)); boxes.push(...boxOf(shapes)); for (const s of shapes) out.push(n, ...s); }
    const list = Float32Array.from(out), box = Float32Array.from(boxes); return withTransfer({ list, box }, [list.buffer, box.buffer]);
  },

  // For the search through every PDF. The pages are read one after the other and handed over at the end, as two files in memory: the words
  // as the search compares them, and as they are written, for a line around what was found.
  async learn({ doc, page }) {
    const d = docs.get(doc), p = await pageOf(doc, page); let raw = '';
    for (const { s, end } of await piecesOf(p, 0)) { raw += s; if (end && !/\p{L}\p{M}*\p{Pd}$/u.test(raw.slice(-8))) raw += '\n'; } // a word cut at the end of a line stays one
    raw = raw.normalize('NFKC').replace(/ (?=[\u064b-\u0652])/g, ''); (d.learned ??= [])[page] = raw; p.cleanup();
  },
  learned({ doc }) {
    const all = Array.from(docs.get(doc).learned ?? [], r => r ?? ''), folded = all.map(s => fold([{ s, end: false }]).text), bytes = all.map(s => new TextEncoder().encode(s)), at = new Uint32Array(all.length + 1);
    bytes.forEach((b, i) => at[i + 1] = at[i] + b.length);
    return { folded: new Blob(folded), cuts: folded.map(s => s.length), raw: new Blob(bytes), at };
  },
  // Words read from pictures of pages. From now on everything that asks this PDF for its text gets them.
  words({ doc, pages }) {
    const d = docs.get(doc); if (!d) return; d.read ??= new Map();
    for (const { page, lines } of pages) { d.read.set(page, lines); if (d.words) delete d.words[page]; }
  },
  // Whether a page is worth reading (it has no text of its own), and whether it is a picture without text.
  async look({ doc, page }) {
    const p = await pageOf(doc, page), { items } = await p.getTextContent(), letters = items.reduce((n, it) => n + (it.str?.trim().length ?? 0), 0);
    if (letters >= SPARSE) return { read: false, picture: false };
    const { fnArray } = await p.getOperatorList(), { OPS } = pdfjs, images = [OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageXObjectRepeat, OPS.paintImageMaskXObject, OPS.paintInlineImageXObjectGroup], picture = fnArray.some(f => images.includes(f));
    return { read: picture || !letters, picture };
  },
  // A page as grey dots, its longer side `long` of them, for reading its words.
  async grey({ doc, page, long }) {
    const p = await pageOf(doc, page), v = p.getViewport({ scale: 1 }), scale = long / Math.max(v.width, v.height), width = Math.round(v.width * scale), height = Math.round(v.height * scale);
    const { canvas, context } = factory.create(width, height);
    await draw(p, canvas, { scale, rotation: 0 });
    const px = context.getImageData(0, 0, width, height).data, data = new Uint8Array(width * height);
    for (let i = 0; i < data.length; i++) data[i] = (px[4 * i] * 77 + px[4 * i + 1] * 150 + px[4 * i + 2] * 29) >> 8;
    canvas.width = canvas.height = 0; p.cleanup(); // the decoded picture of a scan is large; it is decoded anew if the page is shown again
    return withTransfer({ data, width, height, scale }, [data.buffer]);
  },

  // All words of some pages, as they stand there and as they are compared, for the search through every PDF
  async allWords({ doc, from, to }) {
    const raw = [], plain = []; for (let i = from; i < to; i++) { const p = await pageOf(doc, i), pieces = await piecesOf(p, 0, docs.get(doc).read?.get(i)).catch(() => []); raw.push(pieces.map(({ s, end }) => s.replace(/\s/g, ' ') + (end ? '\n' : '')).join('').toWellFormed()); plain.push(fold(pieces).text.trim().toWellFormed()); p.cleanup(); }
    return { raw, plain };
  },

  async links({ doc, page, rotation }) {
    const p = await pageOf(doc, page);
    const viewport = p.getViewport({ scale: 1, rotation: turned(p, rotation) });
    return (await p.getAnnotations({ intent: 'display' })).filter(a => a.subtype === 'Link' && (a.url || a.dest)).map(a => {
      const [x1, y1] = viewport.convertToViewportPoint(a.rect[0], a.rect[1]), [x2, y2] = viewport.convertToViewportPoint(a.rect[2], a.rect[3]);
      return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1), url: a.url ?? null, dest: a.dest ?? null };
    });
  },
  // Where an inside link points: the page, and how far down it, from 0 to 1.
  async target({ doc, dest, rotation }) {
    const { pdf } = docs.get(doc), d = typeof dest === 'string' ? await pdf.getDestination(dest) : dest;
    if (!Array.isArray(d)) return null;
    const page = typeof d[0] === 'object' && d[0] ? await pdf.getPageIndex(d[0]) : d[0];
    if (!Number.isInteger(page) || page < 0 || page >= pdf.numPages) return null;
    const kind = d[1]?.name, [x, top] = kind === 'XYZ' ? [d[2], d[3]] : /^FitB?H$/.test(kind) ? [null, d[2]] : /^FitB?V$/.test(kind) ? [d[2], null] : kind === 'FitR' ? [d[2], d[5]] : [];
    if (typeof top !== 'number' && typeof x !== 'number') return { page, y: 0 };
    const p = await pageOf(doc, page), v = p.getViewport({ scale: 1, rotation: turned(p, rotation) });
    return { page, y: Math.min(1, Math.max(0, v.convertToViewportPoint(x ?? p.view[0], top ?? p.view[3])[1] / v.height)) }; // on a page that is turned, how far to the side it lies is how far down
  },

  async print({ doc, page, rotation, dpi = 300, type = 'image/png' }) {
    const p = await pageOf(doc, page), v = p.getViewport({ scale: 1, rotation: turned(p, rotation) });
    const scale = Math.min(dpi / 72, 5000 / Math.max(v.width, v.height));
    const canvas = new OffscreenCanvas(Math.round(v.width * scale), Math.round(v.height * scale));
    await draw(p, canvas, { scale, rotation, intent: 'print' });
    return { blob: await canvas.convertToBlob({ type, quality: .9 }), width: v.width, height: v.height };
  },
});
