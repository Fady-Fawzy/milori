// Things that lie on the whiteboard below the ink: pictures, typed words, and notes. Words are broken into lines here and not by the
// browser, so that they break at the same places on the screen, in a picture and in a PDF. Nothing here needs a page until it is shown.
import { onDark } from '../ink/shape.js';

export const FONT = '"Segoe UI", system-ui, sans-serif', TALL = 1.4;     // the height of a line, in sizes of its letters
export const padOf = s => s.tool === 'note' ? .9 * s.size : 0, ROUND = .5; // around the words of a note, and its corners, in sizes of its letters
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/, rtl = s => RTL.test(/\p{L}/u.exec(s)?.[0] ?? '');
let ruler = null; const wideOf = (s, size) => { if (!ruler) { ruler = new OffscreenCanvas(1, 1).getContext('2d'); ruler.font = `100px ${FONT}`; } return ruler.measureText(s).width * size / 100; };

// The lines of a text in this width: { s, rtl }. A word that is wider than a line is cut.
export function breakWords(text, size, wide) {
  const out = [], fits = s => wideOf(s, size) <= wide + .01;
  // How many signs of it fit. Tried with twice as many each time, so that a long text in a narrow box is not measured whole for every line.
  const cut = line => { let b = 2; while (b < line.length && fits(line.slice(0, b))) b *= 2; if (b >= line.length) { if (fits(line)) return line.length; b = line.length; } let a = 1; while (b - a > 1) { const m = (a + b) >> 1; if (fits(line.slice(0, m))) a = m; else b = m; } return /[\udc00-\udfff]/.test(line[a]) ? a > 1 ? a - 1 : a + 1 : a; }; // never through the middle of a sign
  for (const part of text.replace(/\t/g, '    ').split('\n')) { // a tab is something else on the screen than in a picture
    const way = rtl(part); let line = '';
    for (const word of part.match(/\s*\S+|\s+$/g) ?? []) {
      if (fits(line + word)) { line += word; continue; } if (line) { out.push({ s: line, rtl: way }); line = word.trimStart(); } else line = word;
      while (line.length > 1) { const a = cut(line); if (a >= line.length) break; out.push({ s: line.slice(0, a), rtl: way }); line = line.slice(a); }
    }
    out.push({ s: line, rtl: way });
  }
  return out;
}
export const widest = (lines, size) => lines.reduce((w, l) => Math.max(w, wideOf(l.s, size)), 0);
export const boxOfThing = ({ pts }) => [pts[0], pts[1], pts[3], pts[4]];
const linesOf = s => { const [l, , r] = boxOfThing(s); return breakWords(s.text, s.size, r - l - 2 * padOf(s) + .02 * s.size); };

// Into a picture. `g` is set to units; `picture` is the bitmap of a picture.
export function drawThing(g, s, picture) {
  const [l, t, r, b] = boxOfThing(s); g.globalAlpha = 1;
  if (s.tool === 'picture') { if (picture) g.drawImage(picture, l, t, r - l, b - t); return; }
  if (s.tool === 'note') { g.fillStyle = s.color; g.beginPath(); g.roundRect(l, t, r - l, b - t, ROUND * s.size); g.fill(); }
  const pad = padOf(s), high = TALL * s.size; g.fillStyle = s.tool === 'note' ? '#1c1f1e' : g.dark ? onDark(s.color) : s.color; g.font = `${s.size}px ${FONT}`; g.textBaseline = 'alphabetic';
  linesOf(s).forEach(({ s: line, rtl }, i) => { g.direction = rtl ? 'rtl' : 'ltr'; g.textAlign = rtl ? 'right' : 'left'; const m = g.measureText('x'), up = m.fontBoundingBoxAscent, down = m.fontBoundingBoxDescent; g.fillText(line, rtl ? r - pad : l + pad, t + pad + i * high + (high - up - down) / 2 + up); });
}

/* On the screen. Only what is near the window is there. */
export class Things {
  #plane; #notes = null; #urls = new Map(); #load; #all = new Map(); #box = Object.assign(document.createElement('div'), { className: 'things' });
  #list = []; // all of them, the lowest first
  hidden = null; // the one whose words are being typed
  constructor({ plane, load }) { this.#plane = plane; this.#load = load; plane.layers.add(this); } // `load` brings the bytes of a picture
  // The board is on the screen, with these notes, and gone from it again
  attach(notes) { this.detach(); this.#notes = notes; notes.flaps.add(this); this.#plane.view(0).el.querySelector('.paper').after(this.#box); if (notes.loaded) this.draw(); else notes.ready.then(() => { if (this.#notes === notes) this.draw(); }); }
  detach() { if (!this.#notes) return; this.#notes.flaps.delete(this); this.#notes = null; this.#box.remove(); this.#box.replaceChildren(); this.#all.clear(); this.#list = []; for (const u of this.#urls.values()) u.then(u => u && setTimeout(() => URL.revokeObjectURL(u), 1000)); this.#urls.clear(); } // not at once: one of them may just be loading
  #order() { return [...this.#notes.things.values()].sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : 1)); }
  draw() { if (!this.#notes) return; this.#list = this.#order(); for (const [id, k] of this.#all) if (this.#notes.things.get(id) !== k.s) { k.el.remove(); this.#all.delete(id); } this.see(); }
  lay() { for (const { s, el } of this.#all.values()) this.#put(el, s, ...this.#zero()); }
  see() {
    if (!this.#notes || !this.#list.length && !this.#all.size) return; const [l, t, r, b] = this.#plane.window, w = r - l, h = b - t;
    this.#list.forEach((s, i) => {
      const [L, T, R, B] = s.box, near = s.id !== this.hidden && R > l - w && L < r + w && B > t - h && T < b + h; let k = this.#all.get(s.id); if (!near) { if (k) { k.el.remove(); this.#all.delete(s.id); } return; }
      if (!k) { this.#all.set(s.id, k = { s, el: this.#make(s) }); this.#put(k.el, s, ...this.#zero()); this.#box.append(k.el); } if (k.i !== i) k.el.style.zIndex = k.i = i;
    });
  }
  #zero() { const [s, , , , x, y] = this.#plane.matrixOf(0); return [s, x, y]; }
  #put(el, s, k, x, y) { const d = this.#plane.dpr, px = v => Math.round(v * d) / d, [l, t, r, b] = boxOfThing(s), L = px(l * k + x), T = px(t * k + y); Object.assign(el.style, { left: L + 'px', top: T + 'px', width: px(r * k + x) - L + 'px', height: px(b * k + y) - T + 'px' }); if (s.size) el.style.fontSize = s.size * k + 'px'; }
  #make(s) {
    const el = document.createElement('div'); el.className = `thing ${s.tool === 'text' ? 'words' : s.tool}`; // `text` is the class of the words of a PDF
    if (s.tool === 'picture') { const img = document.createElement('img'); img.alt = s.from === undefined ? 'Picture' : `From page ${s.from + 1}`; img.decoding = 'sync'; img.draggable = false; el.append(img); el.classList.add('waiting'); const load = this.url(s.pic); load.then(u => { if (u && this.#urls.get(s.pic) !== load) return; /* the board was closed meanwhile */ if (u) { img.src = u; el.classList.remove('waiting'); } else el.classList.add('lost'); }); return el; }
    if (s.tool === 'note') el.style.backgroundColor = s.color; else el.style.color = this.#notes?.dark ? onDark(s.color) : s.color;
    for (const { s: line, rtl } of linesOf(s)) { const p = document.createElement('p'); p.dir = rtl ? 'rtl' : 'ltr'; p.textContent = line || '\u200b'; el.append(p); } return el;
  }
  url(pic) { if (!this.#urls.has(pic)) this.#urls.set(pic, this.#load(pic).then(blob => blob && URL.createObjectURL(blob), e => { console.warn(`A picture could not be read: ${e.message}`); this.#urls.delete(pic); return null; })); return this.#urls.get(pic); }
  // These things again, to be carried about by the lasso, from this place on the column
  likeness(list, left, top) { const box = document.createElement('div'), [k, x, y] = this.#zero(); for (const s of [...list].sort((a, b) => a.z - b.z)) { const el = this.#make(s); this.#put(el, s, k, x - left, y - top); box.append(el); } return box; }
  at(x, y) { return this.#list.findLast(({ box: [l, t, r, b] }) => x > l && x < r && y > t && y < b); }
  // For a picture made in a worker: the things in this box, and the bitmaps they need, none with more pixels than `scale` of them for each unit can show
  async packed(box = null, scale = Infinity) {
    const list = !this.#notes ? [] : this.#order().filter(({ box: [l, t, r, b] }) => !box || r > box[0] && l < box[2] && b > box[1] && t < box[3]), pics = new Map();
    const wide = new Map(); for (const s of list) if (s.pic) wide.set(s.pic, Math.max(wide.get(s.pic) ?? 0, Math.ceil((s.pts[3] - s.pts[0]) * scale)));
    for (const [pic, most] of wide) { let b = await this.#load(pic).then(blob => blob && createImageBitmap(blob)).catch(() => null); if (!b) continue; if (most >= 1 && most < .7 * b.width) { const small = await createImageBitmap(b, { resizeWidth: most, resizeHeight: Math.max(1, Math.round(b.height * most / b.width)), resizeQuality: 'high' }).catch(() => null); if (small) { b.close(); b = small; } } pics.set(pic, b); } // one that cannot be read leaves its place empty, and does not stop the rest
    return { things: list.map(({ tool, color, size, text, pic, pts }) => ({ tool, color, size, text, pic, pts: [...pts] })), pics: [...pics], transfer: [...pics.values()] };
  }
}
