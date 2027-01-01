// Pictures and typed words on the pages of a PDF. They lie on the print and below the ink, as they do on a whiteboard, and are notes
// like all others: chosen with the lasso, moved, made larger, copied, undone and saved as ink is.
import { breakWords, boxOfThing, padOf, drawThing } from '../board/things.js';

export const source = { load: async () => null }; // where the bytes of a picture come from
const inOrder = (a, b) => a.z - b.z || (a.id < b.id ? -1 : 1);

/* The pictures that are on the screen. One that lies on several pages is read once, and let go of when it is on none. */
const known = new Map();
function take(pic) {
  let k = known.get(pic); if (!k) known.set(pic, k = { n: 0, url: source.load(pic).then(b => b && URL.createObjectURL(b), e => { console.warn(`A picture could not be read: ${e.message}`); return null; }) });
  k.n++; return k.url;
}
function leave(pic) { const k = known.get(pic); if (!k || --k.n) return; setTimeout(() => { if (k.n || known.get(pic) !== k) return; known.delete(pic); k.url.then(u => u && URL.revokeObjectURL(u)); }, 4000); }

// All in shares of the page, so that nothing has to be placed anew when it is seen larger
function make(s, [W, H]) {
  const e = document.createElement('div'), [l, t, r, b] = boxOfThing(s), share = (v, all) => `${(v / all * 100).toFixed(4)}%`;
  e.className = `thing ${s.tool === 'text' ? 'words' : s.tool}`; e.dataset.id = s.id; e.style.cssText = `left:${share(l, W)};top:${share(t, H)};width:${share(r - l, W)};height:${share(b - t, H)}`;
  if (s.tool === 'picture') {
    const img = document.createElement('img'); img.alt = 'Picture'; img.decoding = 'sync'; img.draggable = false; e.append(img); e.classList.add('waiting');
    take(s.pic).then(u => { if (u) { img.src = u; e.classList.remove('waiting'); } else e.classList.add('lost'); }); return e;
  }
  e.style.fontSize = `${(s.size / W * 100).toFixed(4)}cqw`; if (s.tool === 'note') e.style.backgroundColor = s.color; else e.style.color = s.color;
  for (const { s: line, rtl } of breakWords(s.text, s.size, r - l - 2 * padOf(s) + .02 * s.size)) { const p = document.createElement('p'); p.dir = rtl ? 'rtl' : 'ltr'; p.textContent = line || '\u200b'; e.append(p); }
  return e;
}

// Those of one page. Nothing is there while the page has none.
const shown = new Set(); let hidden = null;
export class Pieces {
  #page; #notes; #size; #all = new Map(); #box = Object.assign(document.createElement('div'), { className: 'things' });
  constructor(page, notes, size, rotation) {
    this.#page = page; this.#notes = notes; this.#size = size; const [w, h] = size;
    // A page that is turned has its things turned with it
    if (rotation) { const [W, H] = rotation % 180 ? [h, w] : [w, h]; this.#box.style.cssText = `inset:auto;left:50%;top:50%;width:${w / W * 100}%;height:${h / H * 100}%;transform:translate(-50%,-50%) rotate(${rotation}deg)`; }
    notes.flaps.add(this); shown.add(this); if (notes.loaded) this.draw(); else notes.ready.then(() => this.draw());
  }
  draw() {
    if (!this.#notes) return; const { things } = this.#notes; if (!things.size && !this.#all.size) return;
    for (const [id, k] of this.#all) if (things.get(id) !== k.s || id === hidden) { k.e.remove(); if (k.s.pic) leave(k.s.pic); this.#all.delete(id); }
    [...things.values()].sort(inOrder).forEach((s, i) => { if (s.id === hidden) return; let k = this.#all.get(s.id); if (!k) { this.#all.set(s.id, k = { s, e: make(s, this.#size) }); this.#box.append(k.e); } k.e.style.zIndex = i; });
    if (!this.#all.size) this.#box.remove(); else if (!this.#box.isConnected) { const above = this.#page.querySelector(':scope > :is(.marks, .ink, .over)'); if (above) above.before(this.#box); else this.#page.append(this.#box); }
  }
  remove() { this.#notes?.flaps.delete(this); shown.delete(this); this.#notes = null; for (const { s } of this.#all.values()) if (s.pic) leave(s.pic); this.#all.clear(); this.#box.remove(); }
}
// The one whose words are being typed is not shown twice
export const typed = { set hidden(id) { hidden = id; }, draw() { for (const p of shown) p.draw(); } };
export const pieceAt = (notes, x, y) => [...notes.things.values()].sort(inOrder).findLast(({ box: [l, t, r, b] }) => x > l && x < r && y > t && y < b);

// Some of them again, to be carried about by the lasso, from this place on the column of pages
export function likeness(view, list, left, top) {
  const { page } = list[0], size = view.points(page), [a, b, c, d, e, f] = view.matrixOf(page), k = Math.hypot(a, b), box = document.createElement('div'), sheet = document.createElement('div'); sheet.className = 'things';
  sheet.style.cssText = `inset:auto;left:0;top:0;width:${size[0] * k}px;height:${size[1] * k}px;transform-origin:0 0;transform:matrix(${a / k},${b / k},${c / k},${d / k},${e - left},${f - top})`;
  for (const s of [...list].sort(inOrder)) { sheet.append(make(s, size)); if (s.pic) leave(s.pic); } box.append(sheet); return box; // its address stays good for some seconds, and by then it is read
}
// Onto a canvas, under the ink that is laid on it next
export async function layPieces(g, notes, matrix) {
  for (const s of [...notes.things.values()].sort(inOrder)) {
    const b = s.pic ? await source.load(s.pic).then(b => b && createImageBitmap(b)).catch(() => null) : null;
    g.setTransform(...matrix); g.imageSmoothingQuality = 'high'; drawThing(g, s, b); b?.close();
  }
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1;
}
