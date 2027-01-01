// Covers: they hide something on a page, so that it is remembered before it is looked at. A cover is kept, undone and taken to
// another device as a stroke is, but it is not ink. Its `pts` are the opposite corners of its pieces, two for each piece.
import { turned, boxThrough } from './shape.js';
import { newId, nextZ } from './notes.js';

export const isCover = s => s.tool === 'cover';
export const cover = (page, pieces) => ({ id: newId(), page, tool: 'cover', color: '#0b6b57', width: 0, opacity: 1, z: nextZ(), pts: new Float32Array(pieces.flatMap(([l, t, r, b]) => [l, t, .5, r, b, .5])) });
export const piecesOf = ({ pts }) => { const out = []; for (let i = 0; i + 5 < pts.length; i += 6) out.push([Math.min(pts[i], pts[i + 3]), Math.min(pts[i + 1], pts[i + 4]), Math.max(pts[i], pts[i + 3]), Math.max(pts[i + 1], pts[i + 4])]); return out; };
export const around = pieces => pieces.reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
// Does an eraser as wide as this, moved along these lines, meet the cover?
export const struck = (s, rubs, r) => piecesOf(s).some(([l, t, R, b]) => rubs.some(([x, y, X, Y]) => { const n = Math.max(1, Math.ceil(Math.hypot(X - x, Y - y) / (r + 2))); for (let i = 0; i <= n; i++) { const p = x + (X - x) * i / n, q = y + (Y - y) * i / n; if (p > l - r && p < R + r && q > t - r && q < b + r) return true; } return false; }));

const up = new Set(); // the ones that are lifted, in this tab
export function lift(id, on = !up.has(id)) { if (on) up.add(id); else up.delete(id); const e = document.querySelector(`.cover[data-id="${id}"]`); if (e) { e.wake(); look(e, on); } }
function look(e, on) { e.classList.toggle('up', on); e.setAttribute('aria-expanded', String(on)); e.setAttribute('aria-label', on ? 'Shown. Press to cover it again.' : 'Covered. Press to look.'); }

// Pages come on screen several at a time when they get smaller. Their covers are made one page in each frame.
const due = new Set(); let frame = 0;
const soon = f => { due.add(f); frame ||= requestAnimationFrame(next); }, next = () => { const [f] = due; due.delete(f); frame = due.size ? requestAnimationFrame(next) : 0; f.draw(); };

/* The covers of one page on screen. They lie on one canvas, which a zoom only stretches: painted by the browser itself they would
   have the whole page painted again at every new size. Only a cover that is touched is an element that can be seen, for as long as it moves. */
const FINE = 2, REST = 320; // pixels of the canvas for each point of the page, and ms until a cover that was let go of lies on it again
export class Flaps {
  #page; #notes; #matrix; #size; #box = null; #all = new Map(); #off = null; #at = null; #canvas = null; #resting = 0;
  constructor(page, notes, [w, h], rotation) {
    this.#page = page; this.#notes = notes; this.#matrix = turned(rotation, w, h); this.#size = rotation % 180 ? [h, w] : [w, h];
    notes.flaps.add(this); if (notes.loaded) { if (notes.covers.size) soon(this); } else notes.ready.then(() => { if (this.#notes?.covers.size) soon(this); });
  }
  draw() {
    if (!this.#notes) return; const { covers, page } = this.#notes; if (!covers.size && !this.#box) return; const first = !this.#box;
    if (first) {
      const box = this.#box = document.createElement('div'); box.className = 'flaps'; box.addEventListener('click', e => this.#press(e, page));
      // One cross for all of them: it stands at the cover under the pointer, while covers are being laid.
      box.addEventListener('pointerover', e => { const it = e.target.closest('.cover'); it?.wake(); if (it && it !== this.#at && document.body.classList.contains('covering')) this.#cross(it); });
      box.addEventListener('pointerout', () => this.#rest());
      box.addEventListener('keydown', e => { const it = e.target.closest('.cover'); if (it && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); this.#away(it.dataset.id, page); } });
    }
    for (const [id, e] of this.#all) if (!covers.has(id)) { if (e === this.#at) { this.#off.remove(); this.#at = null; } e.remove(); this.#all.delete(id); up.delete(id); }
    const order = [...covers.values()].map(s => { const all = piecesOf(s).map(b => boxThrough(this.#matrix, b)); return [s, all, around(all)]; }).sort(([, , a], [, , b]) => a[1] - b[1] || a[0] - b[0]);
    order.forEach(([s, all, box], i) => { let e = this.#all.get(s.id); if (!e) this.#all.set(s.id, e = this.#make(s, all, box)); const at = this.#box.querySelectorAll('.cover')[i]; if (at !== e) this.#box.insertBefore(e, at ?? null); }); // the Tab key goes through them as they stand on the page
    this.#paint(); if (first) this.#page.append(this.#box);
  }
  #make(s, all, [l, t, r, b]) {
    const e = document.createElement('button'), [W, H] = this.#size, w = r - l, h = b - t, share = v => `${(v * 100).toFixed(3)}%`; e.type = 'button'; e.className = 'cover'; e.dataset.id = s.id;
    e.style.cssText = `left:${share(l / W)};top:${share(t / H)};width:${share(w / W)};height:${share(h / H)}`;
    for (const [x, y, X, Y] of all) { const i = document.createElement('i'); i.style.cssText = `left:${share((x - l) / w)};top:${share((y - t) / h)};width:${share((X - x) / w)};height:${share((Y - y) / h)}`; e.append(i); }
    e.pieces = all; e.wake = () => { if (e.classList.contains('live')) return; e.classList.add('live'); this.#paint(); void e.offsetWidth; /* it lies there before it moves */ this.#rest(); };
    if (up.has(s.id)) e.classList.add('live'); look(e, up.has(s.id)); return e;
  }
  #rest() { clearTimeout(this.#resting); this.#resting = setTimeout(() => { if (!this.#box) return; let some = false, wait = false; for (const e of this.#box.querySelectorAll('.cover.live:not(.up)')) if (e.matches(':hover')) wait = true; else { e.classList.remove('live'); some = true; } if (some) this.#paint(); if (wait) this.#rest(); }, REST); }
  #paint() {
    const list = [...this.#all.values()].filter(e => !e.classList.contains('live')).flatMap(e => e.pieces); if (!list.length) { this.#canvas?.remove(); this.#canvas = null; return; }
    const [l, t, r, b] = around(list), [W, H] = this.#size, w = Math.ceil((r - l) * FINE) + 2, h = Math.ceil((b - t) * FINE) + 2, share = v => `${v * 100}%`;
    if (!this.#canvas) { this.#canvas = document.createElement('canvas'); this.#canvas.addEventListener('contextrestored', () => this.#paint()); this.#box.prepend(this.#canvas); } const c = this.#canvas, g = c.getContext('2d'); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } else g.clearRect(0, 0, w, h);
    c.style.cssText = `left:${share((l - .5) / W)};top:${share((t - .5) / H)};width:${share(w / FINE / W)};height:${share(h / FINE / H)}`;
    g.fillStyle = '#cfe5dd'; g.beginPath(); for (const [x, y, X, Y] of list) g.roundRect((x - l + .5) * FINE, (y - t + .5) * FINE, (X - x) * FINE, (Y - y) * FINE, 2.4 * FINE); g.fill();
  }
  #cross(it) {
    if (!this.#off) { const x = this.#off = document.createElement('button'); x.type = 'button'; x.className = 'off'; x.textContent = '×'; x.setAttribute('aria-label', 'Take this cover away'); x.tabIndex = -1; }
    this.#at = it; const { left, top, width } = it.style; this.#off.style.left = `calc(${left} + ${width})`; this.#off.style.top = top; this.#box.append(this.#off);
  }
  #away(id, page) { this.#box.dispatchEvent(new CustomEvent('uncover', { bubbles: true, detail: { page, id } })); }
  #press(e, page) {
    if (e.target.closest('.off')) return this.#at && this.#away(this.#at.dataset.id, page); const it = e.target.closest('.cover'); if (!it) return;
    lift(it.dataset.id); this.#box.dispatchEvent(new CustomEvent('lifted', { bubbles: true, detail: { page, id: it.dataset.id } }));
  }
  remove() { clearTimeout(this.#resting); due.delete(this); if (this.#canvas) this.#canvas.width = 0; this.#canvas = null; this.#notes?.flaps.delete(this); this.#box?.remove(); this.#box = this.#notes = null; }
}
