// Handwriting as the drawing orders of a PDF: the same outlines the screen fills, so the lines look the same in the file.
import { outlineOf, oneShape, boxOf, layerOf, join, isThing, onDark } from '../../ink/shape.js';
import { meanOf, LEVELS } from '../../ink/grain.js';
import { piecesOf } from '../../ink/cover.js';
import { KINDS, STEP, isDark } from '../../ink/paper.js';
import { drawThing } from '../../board/things.js';

const n = v => { const s = String(Math.round(v * 100) / 100); return s === '-0' || s.includes('e') || !Number.isFinite(v) ? '0' : s; };
const rgb = c => { const v = parseInt(c.slice(1, 7), 16); return [v >> 16 & 255, v >> 8 & 255, v & 255].map(x => String(Math.round(x / 255 * 10000) / 10000)).join(' '); };
const COVER = '#cfe5dd', ROUND = 2.4; // as on the screen

/* Takes down what a canvas path is told, in the words of a PDF */
export class Trace {
  d = []; #at = false;
  moveTo(x, y) { this.d.push(`${n(x)} ${n(y)} m`); this.#at = true; }
  lineTo(x, y) { if (!this.#at) return this.moveTo(x, y); this.d.push(`${n(x)} ${n(y)} l`); }
  closePath() { this.d.push('h'); }
  rect(x, y, w, h) { this.d.push(`${n(x)} ${n(y)} ${n(w)} ${n(h)} re`); this.#at = true; }
  // As the canvas turns: from one angle to the other, the way that was asked for, in quarters that a curve can follow
  arc(x, y, r, from, to, back = false) {
    const all = 2 * Math.PI; let turn = to - from;
    if (back) turn = -turn >= all ? -all : turn > 0 ? turn % all - all : turn; else turn = turn >= all ? all : turn < 0 ? turn % all + all : turn;
    const parts = Math.max(1, Math.ceil(Math.abs(turn) / (Math.PI / 2) - 1e-9)), step = turn / parts, k = 4 / 3 * Math.tan(step / 4) * r;
    this.lineTo(x + r * Math.cos(from), y + r * Math.sin(from));
    for (let i = 0; i < parts; i++) {
      const a = from + i * step, b = a + step, ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
      this.d.push(`${n(x + r * ca - k * sa)} ${n(y + r * sa + k * ca)} ${n(x + r * cb + k * sb)} ${n(y + r * sb - k * cb)} ${n(x + r * cb)} ${n(y + r * sb)} c`);
    }
  }
}

// What is filled, in drawing order. A pencil is darker or lighter from place to place; its grain becomes an even shade of the same weight.
function shapesOf(strokes) {
  const out = [], path = s => outlineOf(s).path(() => new Trace());
  for (let i = 0; i < strokes.length; i++) {
    const s = strokes[i], all = [path(s)]; while (oneShape(s, strokes[i + 1])) all.push(path(strokes[++i]));
    if (!Array.isArray(all[0])) out.push({ color: s.color, alpha: s.opacity, d: all.flatMap(t => t.d) });
    else for (let l = 0; l < LEVELS; l++) { const d = all.flatMap(levels => levels[l]?.d ?? []); if (d.length) out.push({ color: s.color, alpha: s.opacity * meanOf(l), d }); }
  }
  return out;
}

// A collection of see-through settings, each named once
function states() {
  const all = {}, names = new Map();
  return { all, use(alpha, blend = 'Normal') { const a = Math.round(alpha * 1000) / 1000, key = `${a} ${blend}`; if (!names.has(key)) { const name = `G${names.size}`; names.set(key, name); all[name] = { ca: a, CA: a, BM: blend }; } return `/${names.get(key)} gs`; } };
}
const paint = (set, s, blend) => `${set.use(s.alpha, blend)} ${rgb(s.color)} rg\n${s.d.join('\n')}\nf\n`;
const inOrder = (a, b) => a.z - b.z || (a.id < b.id ? -1 : 1);

function rounded(t, l, top, r, b) {
  const k = Math.min(ROUND, (r - l) / 2, (b - top) / 2), Q = Math.PI / 2;
  t.moveTo(l + k, top); t.arc(r - k, top + k, k, -Q, 0); t.arc(r - k, b - k, k, 0, Q); t.arc(l + k, b - k, k, Q, 2 * Q); t.arc(l + k, top + k, k, 2 * Q, 3 * Q); t.closePath();
}

/* The strokes of one page: the highlighter as one see-through sheet multiplied onto the print, the pen on it, and then the covers, if wanted. */
// `night`: it lies on black paper, where all ink is lighter and a highlighter does not multiply.
export function drawing(strokes, { covers = false, night = false } = {}) {
  const set = states(), forms = {}; let ops = '';
  const lit = s => !night ? s : { ...s, color: onDark(s.color), path: undefined }, blend = night ? undefined : 'Multiply', ink = strokes.filter(s => s.tool !== 'cover').sort(inOrder).map(lit), marks = ink.filter(s => layerOf(s.tool) === 'mark'), shapes = shapesOf(marks);
  if (!night && shapes.length === 1) ops += paint(set, shapes[0], blend);
  else if (shapes.length) {
    const inner = states(), inside = shapes.map(s => paint(inner, s)).join(''), box = marks.reduce((b, s) => join(b, boxOf(s)), null);
    forms.F0 = { ops: inside, states: inner.all, box }; ops += `${set.use(night ? GLOW : 1, blend)} /F0 Do\n`;
  }
  for (const s of shapesOf(ink.filter(s => layerOf(s.tool) === 'pen'))) ops += paint(set, s);
  if (covers) {
    const t = new Trace(); for (const c of strokes) if (c.tool === 'cover') for (const piece of piecesOf(c)) rounded(t, ...piece);
    if (t.d.length) ops += paint(set, { color: COVER, alpha: 1, d: t.d });
  }
  return { ops, states: set.all, forms };
}

/* The whiteboard as one page: its paper, the things that lie on it as pictures, and the ink. A sheet of the size that a whiteboard's page
   once had comes out as wide as a sheet of A4 on its side; a larger board makes a larger page, up to the largest a PDF can have. */
const GLOW = .42, LARGEST = 14000, DOTS = 30000, SHARP = 30e6; // points along a side, dots of the paper, and pixels in the pictures of all things together
export async function boardPage(strokes, kind = 'dots', pics = new Map()) {
  const things = strokes.filter(isThing).sort(inOrder), ink = strokes.filter(s => !isThing(s)), box = strokes.reduce((b, s) => join(b, boxOf(s)), null), [l, t] = [box[0], box[1]].map(v => Math.floor((v - 30) / STEP) * STEP), [r, b] = [box[2], box[3]].map(v => Math.ceil((v + 30) / STEP) * STEP), w = r - l, h = b - t, k = Math.min(.842, LARGEST / Math.max(w, h));
  const night = isDark(kind), d = drawing(ink, { night }), look = KINDS[kind]; let paper = '';
  const field = look?.field ? `q ${rgb(look.field)} rg ${n(l)} ${n(t)} ${n(w)} ${n(h)} re f Q\n` : '';
  if (look && !look.bare) {
    let step = STEP; while (w / step * (look.dot ? h / step : 1) > DOTS) step *= 2; const at = (from, to) => { const out = []; for (let v = Math.ceil((from - look.phase) / step) * step + look.phase; v < to; v += step) out.push(v); return out; }, path = [];
    if (look.dot) for (const y of at(t, b)) for (const x of at(l, r)) path.push(`${n(x)} ${n(y)} m ${n(x + .01)} ${n(y)} l`); else { for (const y of at(t, b)) path.push(`${n(l)} ${n(y)} m ${n(r)} ${n(y)} l`); if (look.both) for (const x of at(l, r)) path.push(`${n(x)} ${n(t)} m ${n(x)} ${n(b)} l`); }
    paper = `q ${rgb(look.color)} RG ${look.dot ? 3.4 : 1.4} w 1 J\n${path.join('\n')}\nS Q\n`;
  }
  const { images, under } = lying(things, pics, night);
  return { w: w * k, h: h * k, ...d, images, ops: `${k} 0 0 ${k} ${n(-l * k)} ${n(-t * k)} cm\n${field}${paper}${under}${d.ops}` };
}

export function lying(list, pics, night = false) {
  const things = [...list].sort(inOrder);
  const images = {}; let under = '';
  // Each thing is a picture of its own, so that how sharp one is does not depend on how far away the next one lies.
  const sizes = things.map(s => { const [L, T, R, B] = boxOf(s), w = Math.max(.01, R - L), h = Math.max(.01, B - T), q = Math.min(3, 8000 / Math.max(w, h)); return { s, L, T, R, B, w, h, q }; }), fit = Math.min(1, Math.sqrt(SHARP / sizes.reduce((n, { w, h, q }) => n + w * h * q * q, 1)));
  sizes.forEach(({ s, L, T, R, B, w, h, q }, i) => {
    const width = Math.max(1, Math.round(w * q * fit)), height = Math.max(1, Math.round(h * q * fit)), g = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true }); g.dark = night; g.imageSmoothingQuality = 'high'; g.setTransform(width / w, 0, 0, height / h, -L * width / w, -T * height / h); drawThing(g, s, pics.get(s.pic));
    const px = g.getImageData(0, 0, width, height).data, data = new Uint8Array(width * height * 3), alpha = new Uint8Array(width * height); for (let i = 0; i < alpha.length; i++) { data[3 * i] = px[4 * i]; data[3 * i + 1] = px[4 * i + 1]; data[3 * i + 2] = px[4 * i + 2]; alpha[i] = px[4 * i + 3]; }
    images[`I${i}`] = { width, height, data, alpha }; under += `q ${n(w)} 0 0 ${n(-h)} ${n(L)} ${n(B)} cm /I${i} Do Q\n`;
  });
  return { images, under };
}
