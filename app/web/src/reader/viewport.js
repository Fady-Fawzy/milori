// Lays pages out in one long column, mounts only what is near the screen, and zooms.
// Everything is arithmetic on numbers we already hold: nothing here measures the page while it moves.
import { gliding } from '../lib/dom.js';
import { whenReset } from '../lib/chip.js';
import { zoomOf, eased } from '../lib/wheel.js';
import { PageView } from './page-view.js';
import { InkSheet } from '../ink/sheet.js';
import { Pieces } from '../ink/pieces.js';
import { unturn, turned, boxThrough } from '../ink/shape.js';

export const CSS_PER_PT = 96 / 72;
export const MIN_ZOOM = .1, MAX_ZOOM = 8;
const BASE_PIXELS = 4e6;       // a whole page is never drawn larger than this; the visible part is sharpened on top
const PIN_LIMIT = 40;          // pages kept in place while a text selection runs across them
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const calm = matchMedia('(prefers-reduced-motion: reduce)');

export class Viewport extends EventTarget {
  #box; #stage; #host;
  #views = new Map();
  #w = new Float64Array(0); #h = new Float64Array(0); #top = new Float64Array(0);
  #maxW = 0; #total = 0;
  #viewW = 0; #viewH = 0; #x = 0; #y = 0;
  #dpr = devicePixelRatio;
  #scale = 1;                  // CSS pixels per point, as laid out
  #gesture = null; #frame = 0; #settle = 0; #job = null; #jobs = 0; #settled = true; #asked = -1; // where the page was put by `goTo`; until it is moved from there, that page is the current one
  #pins = null;
  solo = null;                 // while one page stands alone, for presenting: where the reader was before
  count = 0; rotation = 0; mode = 'auto'; page = 0;
  notes = null;                // the ink of the open PDF
  pad = null;                  // CSS pixels around the pages; null picks them by the width of the window
  #Page; #gap; #fits;

  // `gap` is in points, so it scales with the page and a zoom ends exactly where it looked. With `fits`, pages are never smaller than the box.
  constructor(box, stage, { Page = PageView, gap = 9, fits = false } = {}) {
    super();
    whenReset(() => { if (!this.count) return; this.#stopJob(); for (const v of this.#views.values()) v.lost?.(); this.#pump(); });
    this.#box = box; this.#stage = stage; this.#Page = Page; this.#gap = gap; this.#fits = fits;
    new ResizeObserver(([e]) => this.resize(e.contentRect.width, e.contentRect.height)).observe(box);
    box.addEventListener('scroll', () => this.#moved(), { passive: true });
    box.addEventListener('wheel', e => { if (e.ctrlKey) { e.preventDefault(); if (!this.solo) this.#wheel(e); } }, { passive: false });
    this.#touch();
    this.#watchDpr();
    document.addEventListener('selectionchange', () => this.#pin());
  }

  /* What the rest of the app reads */
  get zoom() { return (this.#gesture?.scale ?? this.#scale) / CSS_PER_PT; }
  get dpr() { return this.#dpr; }
  get scale() { return this.#scale; }
  get fit() { return this.#wanted('page'); } // the scale at which a whole page is seen
  view(i) { return this.#views.get(i); }
  get views() { return this.#views.values(); }
  get fetching() { return !!this.#pins && [...this.#views].some(([i, v]) => i >= this.#pins[0] && i <= this.#pins[1] && !v.hasText); } // words are picked over pages whose words are not all here yet
  sizeOf(i) { return this.rotation % 180 ? [this.#h[i], this.#w[i]] : [this.#w[i], this.#h[i]]; }
  get size() { return [this.#viewW, this.#viewH]; }
  get originX() { return this.#originX; }
  get originY() { return this.#originY; }
  get over() { return this.#over; } // CSS pixels above the window in which the pages are seen as well, under the glass of the bar
  get zooming() { return !!this.#gesture; }
  get kept() { return { mode: this.mode, scale: this.#scale, x: this.#box.scrollLeft, y: this.#box.scrollTop, page: this.page, asked: this.#asked >= 0, w: this.#viewW, h: this.#viewH }; }
  hold() { this.#endGesture(true); } // stops a zoom where it is now, so that what is seen is where it seems
  // Where the window is on the column, in CSS pixels. Asking Brave is only needed when a stroke begins.
  look() { if (!this.#gesture) { this.#x = this.#box.scrollLeft; this.#y = this.#box.scrollTop; } return [this.#x, this.#y]; }
  frameOf(i) { return this.#frameOf(i); }
  points(i) { return [this.#w[i], this.#h[i]]; } // the page's size before any turning
  edges(i) { return [0, 0, this.#w[i], this.#h[i]]; } // where ink on it ends; a whiteboard has no edges
  // The way from points on page i to device pixels on the column
  grid(i) { const f = this.#frameOf(i), d = this.#dpr, m = turned(this.rotation, this.#w[i], this.#h[i]).map(v => v * Math.round(f.width * d) / this.sizeOf(i)[0]); m[4] += Math.round(f.left * d); m[5] += Math.round(f.top * d); return m; }
  pan(dx, dy) { this.#box.scrollBy({ left: dx, top: dy, behavior: 'instant' }); }
  pageAt(clientX, clientY) {
    if (!this.count) return -1;
    const x = clientX - this.#originX + this.#x, y = clientY - this.#originY + this.#y, i = this.#at((y - this.#padY) / this.#scale), f = this.#frameOf(i);
    return x >= f.left && x <= f.left + f.width && y >= f.top && y <= f.top + f.height ? i : -1;
  }
  // The same place on the column of pages, in CSS pixels, and the way from points on page i to there
  toStage(clientX, clientY) { return [clientX - this.#originX + this.#x, clientY - this.#originY + this.#y]; }
  matrixOf(i) { const f = this.#frameOf(i), s = f.width / this.sizeOf(i)[0], m = turned(this.rotation, this.#w[i], this.#h[i]).map(v => v * s); m[4] += f.left; m[5] += f.top; return m; }
  // A place on the screen as a place on page i, in points before any turning. Arithmetic only.
  pointOn(i, clientX, clientY) {
    const f = this.#frameOf(i), [w, h] = this.sizeOf(i);
    return unturn(this.rotation, this.#w[i], this.#h[i], (clientX - this.#originX + this.#x - f.left) / f.width * w, (clientY - this.#originY + this.#y - f.top) / f.height * h);
  }
  get place() {
    const i = this.page, [w, h] = this.sizeOf(i);
    return { page: i, y: (this.#y - this.#padY) / this.#scale - this.#top[i] < 0 ? 0 : ((this.#y - this.#padY) / this.#scale - this.#top[i]) / h, x: (this.#x + this.#viewW / 2 - this.#contentW(this.#scale) / 2) / this.#scale / w, mode: this.solo ? this.solo.mode : this.mode, rotation: this.rotation };
  }

  /* Document */
  own = null; // the size of the page the next PDF opens at, of which the place is a share, when it is not the first one
  open({ file, count, size, place }) {
    const { own } = this; this.own = null;
    this.clear(); this.#host = file;
    this.count = count;
    this.#w = new Float64Array(count).fill(size[0]); this.#h = new Float64Array(count).fill(size[1]);
    this.rotation = place?.rotation % 90 ? 0 : place?.rotation ?? 0; this.mode = place?.mode ?? 'auto';
    this.page = clamp(place?.page ?? 0, 0, count - 1); if (own) { this.#w.fill(own[0], 1); this.#h.fill(own[1], 1); } // most often a cover, and then pages all of one size
    this.#measure();
    this.#scale = this.#wanted();
    this.#place();
    this.#scrollTo((place?.x ?? 0) * this.sizeOf(this.page)[0], this.#top[this.page] + (place?.y ?? 0) * this.sizeOf(this.page)[1], !place?.y); this.#asked = this.#y;
    this.#update();
  }
  clear() {
    this.#endGesture(false); clearTimeout(this.#settle); cancelAnimationFrame(this.#frame); this.#frame = 0;
    this.#stopJob();
    for (const v of this.#views.values()) v.remove();
    this.#views.clear(); this.count = 0; this.#pins = null; this.#settled = true; this.#asked = -1;
    this.#stage.style.width = this.#stage.style.height = '0';
  }
  // Real page sizes arrive after the first page is on screen. The page being read stays where it is.
  setSizes(blocks) { // each one is [the first page of it, their sizes]
    let changed = false;
    for (const [from, sizes] of blocks) for (let i = 0; i < sizes.length / 2; i++) {
      if (Math.abs(this.#w[from + i] - sizes[2 * i]) > .01 || Math.abs(this.#h[from + i] - sizes[2 * i + 1]) > .01) { this.#w[from + i] = sizes[2 * i]; this.#h[from + i] = sizes[2 * i + 1]; changed = true; const v = this.#views.get(from + i); if (v?.ink) { v.ink.remove(); v.ink = this.#sheet(v); } } // ink and covers were laid for another size
    }
    if (changed) this.#relayout();
  }
  #sheet(v) { const all = [v.el, this.notes.page(v.i), [this.#w[v.i], this.#h[v.i]], this.rotation], things = new Pieces(...all), ink = new InkSheet(...all), gone = ink.remove; ink.remove = () => { things.remove(); gone.call(ink); }; return ink; }
  // Pages added or taken away at the end. Those before them stay where they are, also while something is being written.
  setCount(count, size) {
    const grow = old => { const a = new Float64Array(count); a.set(old.subarray(0, count)); return a; }, had = this.count;
    this.#w = grow(this.#w); this.#h = grow(this.#h); for (let i = had; i < count; i++) { this.#w[i] = size[0]; this.#h[i] = size[1]; }
    for (const [i, v] of this.#views) if (i >= count) { v.remove(); this.#views.delete(i); }
    this.count = count; this.#measure(); this.#place(); if (this.page >= count) this.goTo(count - 1); else this.#update();
  }

  // The text of a page has changed (words were read from its picture): it is laid again.
  retext(i) { const v = this.#views.get(i); if (v) { v.hasText = false; this.#pump(); } }

  #slim = false;
  slim() { if (!this.count || this.#gesture || this.solo || this.#slim) return; this.#stopJob(); this.#slim = true; for (const v of this.#views.values()) { v.drop(); v.ink?.remove(); v.ink = null; this.#host?.send('release', { page: v.i }); } }
  fill() { if (!this.#slim) return; this.#slim = false; for (const v of this.#views.values()) if (this.notes) v.ink ??= this.#sheet(v); this.#update(); }

  /* Moving around */
  goTo(page, y = 0) {
    if (!this.count) return;
    if (this.solo) return this.stand(page);
    this.#endGesture(true);
    const i = clamp(page, 0, this.count - 1);
    this.#scrollTo(null, this.#top[i] + y * this.sizeOf(i)[1], y === 0);
    this.page = i; this.#asked = this.#y;
    this.#update();
    this.dispatchEvent(new Event('moved'));
  }
  // Brings a place on a page into view, unless some of it can be seen already.
  reveal(i, box) {
    if (this.solo) { if (i !== this.page) this.stand(i); return; }
    const f = this.#frameOf(i), s = this.#scale, [l, t, r, b] = boxThrough(turned(this.rotation, this.#w[i], this.#h[i]), box); this.look();
    if (f.left + r * s > this.#x && f.left + l * s < this.#x + this.#viewW && f.top + b * s > this.#y && f.top + t * s < this.#y + this.#viewH) return;
    this.#center(i, [l, t, r, b]);
  }
  // The same for a box on the page as it is shown, all of which must be seen, clear of the edges and of what covers the top.
  sees(i, [l, t, r, b], top = 0) {
    const f = this.#frameOf(i), s = this.#scale, wide = Math.min(16, (this.#viewW - (r - l) * s) / 2); this.look();
    return f.left + l * s >= this.#x + wide && f.left + r * s <= this.#x + this.#viewW - wide && f.top + t * s >= this.#y + top + 16 && f.top + b * s <= this.#y + this.#viewH - 88;
  }
  show(i, box, top) { if (!this.sees(i, box, top)) this.#center(i, box); }
  #center(i, [l, t, r, b]) { const [w] = this.sizeOf(i); this.#endGesture(true); this.#scrollTo((l + r) / 2 - w / 2, this.#top[i] + (t + b) / 2 - this.#viewH / 2 / this.#scale); this.#update(); this.dispatchEvent(new Event('moved')); }
  // One page alone, as large as the box, in the middle of it, its neighbours a whole box away. Nothing glides: it is there with the next frame.
  stand(page, w = this.#viewW, h = this.#viewH) {
    this.dispatchEvent(new Event('zoom')); this.#endGesture(true);
    this.solo ??= this.kept; this.mode = 'page'; this.#viewW = w; this.#viewH = h; this.page = clamp(page, 0, this.count - 1);
    this.#scale = this.#wanted(); this.#measure(); this.#place(); this.#scrollTo(0, this.#top[this.page], true); this.#asked = this.#y;
    this.#update();
    this.dispatchEvent(new Event('zoomed')); this.dispatchEvent(new Event('moved'));
  }
  // The column again, exactly as it was left. A window that has another size by now is laid out anew when that is noticed.
  back() {
    const k = this.solo; if (!k) return;
    this.dispatchEvent(new Event('zoom')); this.solo = null;
    this.mode = k.mode; this.page = k.page; this.#viewW = k.w; this.#viewH = k.h; this.#scale = k.scale; this.#measure(); this.#place();
    this.#box.scrollTo({ left: k.x, top: k.y, behavior: 'instant' }); this.#x = this.#box.scrollLeft; this.#y = this.#box.scrollTop; this.#asked = k.asked ? this.#y : -1;
    this.#update();
    for (const t of ['zoomed', 'moved', 'rest']) this.dispatchEvent(new Event(t));
  }
  setMode(mode) { this.mode = mode; this.#zoomTo(this.#wanted(), this.#viewW / 2, this.#viewH / 2, true); }
  setZoom(zoom) { const s = clamp(zoom * CSS_PER_PT, this.#least, this.#most); this.mode = this.#modeAt(s); this.#zoomTo(s, this.#viewW / 2, this.#viewH / 2, true); }
  step(direction) {
    const stops = [.1, .25, .33, .5, .67, .75, .9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 6, 8], now = this.zoom;
    this.setZoom(direction > 0 ? stops.find(s => s > now * 1.01) ?? MAX_ZOOM : stops.findLast(s => s < now * .99) ?? MIN_ZOOM);
  }
  rotate(by = 90) {
    if (!this.count) return;
    this.dispatchEvent(new Event('zoom')); this.#endGesture(true); // what the hand is doing ends on the page as it was
    this.rotation = (this.rotation + by + 360) % 360;
    for (const v of this.#views.values()) v.remove();
    this.#views.clear(); this.#stopJob();
    this.#relayout();
  }

  /* Layout. Edges land on whole device pixels so text stays crisp. */
  #px = v => Math.round(v * this.#dpr) / this.#dpr;
  get #padX() { return this.solo ? 0 : this.pad ?? (this.#viewW < 641 ? 0 : 24); }
  get #padY() { return this.solo ? Math.max(0, (this.#viewH - this.sizeOf(this.page)[1] * this.#scale) / 2) : this.pad ?? (this.#viewW < 641 ? 0 : 24); }
  get #least() { return this.#fits ? this.fit : MIN_ZOOM * CSS_PER_PT; }
  // The browser cannot make a column higher than some 33 million of the screen's own pixels: in a book of thousands of pages the zoom ends before that.
  get #most() { return Math.min(MAX_ZOOM * CSS_PER_PT, this.#total ? 3.3e7 / this.#dpr / this.#total : Infinity); }
  #modeAt(scale) { return this.#fits && scale <= this.#least * 1.001 ? 'page' : scale / CSS_PER_PT; }
  #contentW(s) { return Math.max(this.#viewW, this.#maxW * s + 2 * this.#padX); }
  // With `fits` even the last page can be moved to the top, however tall the panel is.
  #contentH(s) { const all = this.#total * s + 2 * this.#padY; return this.#fits && this.count > 1 ? Math.max(all, this.#top[this.count - 1] * s + this.#viewH) : all; }
  #measure() {
    this.#top = new Float64Array(this.count + 1); this.#maxW = 0; const gap = this.solo ? this.#viewH / this.#scale : this.#gap;
    for (let i = 0, y = 0; i <= this.count; i++) { this.#top[i] = y; if (i < this.count) { const [w, h] = this.sizeOf(i); this.#maxW = Math.max(this.#maxW, w); y += h + gap; } }
    this.#total = this.count ? this.#top[this.count] - gap : 0;
  }
  #wanted(mode = this.mode) {
    if (typeof mode === 'number') return clamp(mode * CSS_PER_PT, this.#least, this.#most);
    const [w, h] = this.sizeOf(this.page), width = (this.#viewW - 2 * this.#padX) / w;
    const s = mode === 'page' ? Math.min(width, (this.#viewH - (this.solo ? 0 : 2 * this.#padY)) / h) : mode === 'width' ? width : Math.min(width, 1.25 * CSS_PER_PT);
    return clamp(s, MIN_ZOOM * CSS_PER_PT, MAX_ZOOM * CSS_PER_PT);
  }
  #frameOf(i) {
    const [w, h] = this.sizeOf(i), s = this.#scale, width = this.#px(w * s), height = this.#px(h * s);
    return { left: this.#px((this.#contentW(s) - width) / 2), top: this.#px(this.#padY + this.#top[i] * s), width, height };
  }
  #place() {
    this.#stage.style.width = this.#contentW(this.#scale) + 'px';
    this.#stage.style.height = this.#contentH(this.#scale) + 'px';
    for (const [i, v] of this.#views) v.place(this.#frameOf(i), this.#scale);
  }
  #scrollTo(x, y, flush = false) { // in points; x from the middle of the column, null leaves it alone
    const s = this.#scale;
    this.#y = clamp(y * s + (flush ? 0 : this.#padY), 0, Math.max(0, this.#contentH(s) - this.#viewH));
    if (x !== null) this.#x = clamp(this.#contentW(s) / 2 + x * s - this.#viewW / 2, 0, this.#contentW(s) - this.#viewW);
    this.#box.scrollTo({ left: this.#x, top: this.#y, behavior: 'instant' });
  }
  #relayout() {
    if (!this.count || !this.#viewW) return;
    this.dispatchEvent(new Event('zoom')); this.#endGesture(true);
    const p = this.place, [w] = this.sizeOf(p.page), below = this.#y - this.#padY - this.#top[p.page] * this.#scale, low = below < -this.#padY - 1 && this.mode !== 'page'; // the page read may begin in the middle of the window, and stays there
    this.#scale = this.#wanted(); this.#measure(); this.#place();
    this.#scrollTo(p.x * w, this.#top[p.page] + (low ? below / this.#scale : p.y * this.sizeOf(p.page)[1]), p.y === 0 && !low); if (this.#asked >= 0) this.#asked = this.#y;
    this.#update(); this.dispatchEvent(new Event('zoomed'));
  }
  resize(w, h) {
    if (Math.abs(w - this.#viewW) < .05 && Math.abs(h - this.#viewH) < .05) return; // the browser rounds a size a little
    const onlyHeight = w === this.#viewW && this.mode !== 'page';
    this.#viewW = w; this.#viewH = h;
    if (onlyHeight) this.#update(); else this.#relayout();
  }
  #watchDpr() {
    matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener('change', () => { this.#dpr = devicePixelRatio; this.#relayout(); this.#watchDpr(); }, { once: true });
  }

  /* Scrolling */
  #moved() {
    if (this.#gesture) { // a scroll that was still gliding: keep the picture where the zoom put it
      this.#x = this.#box.scrollLeft; this.#y = this.#box.scrollTop; this.#show(this.#gesture, this.#gesture.scale);
      return;
    }
    this.#settled = false;
    clearTimeout(this.#settle);
    this.#settle = setTimeout(() => { this.#settled = true; this.#pump(); this.dispatchEvent(new Event('rest')); }, 140);
    this.#frame ||= requestAnimationFrame(() => { this.#frame = 0; this.#x = this.#box.scrollLeft; this.#y = this.#box.scrollTop; this.#update(); });
  }
  #at(y) { // the page at a height given in points
    let lo = 0, hi = this.count - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (this.#top[mid] <= y) lo = mid; else hi = mid - 1; }
    return lo;
  }
  #update(s = this.#scale, y = this.#y, x = this.#x) {
    if (!this.count) return;
    const a = this.#at((y - this.#padY - this.#over) / s), b = this.#at((y - this.#padY + this.#viewH) / s);
    const from = Math.max(0, a - 1), to = Math.min(this.count - 1, b + 1), pins = this.#pins && !this.#gesture ? this.#pins : null;
    this.first = a; this.last = b;
    const kept = i => i >= from && i <= to, pinned = i => this.#pins && i >= this.#pins[0] && i <= this.#pins[1];
    for (const [i, v] of this.#views) if (!kept(i)) { if (pinned(i)) v.drop(); else { v.remove(); this.#views.delete(i); this.#host?.send('release', { page: i }); } }
    for (let i = pins ? Math.min(from, pins[0]) : from, end = pins ? Math.max(to, pins[1]) : to; i <= end; i++) if (!this.#views.has(i) && (kept(i) || pinned(i))) { // also those between two that words are picked on, or their words would be missing
      const v = new this.#Page(i, this.rotation, this.#host);
      if (this.notes) v.ink = this.#sheet(v);
      v.place(this.#frameOf(i), this.#scale); let after = null; for (const [j, w] of this.#views) if (j > i && !(after?.i < j)) after = w; this.#views.set(i, v); this.#stage.insertBefore(v.el, after?.el ?? null); // in the order of the pages, or words picked across two of them would come out of order
    }
    if (Math.abs(y - this.#asked) > 1 || this.#gesture) this.#asked = -1; // several short pages can be in view, and at the end the last one cannot reach the top
    const now = this.#asked >= 0 ? this.page : this.#at((y - this.#padY + (this.#fits ? Math.min(this.#viewH * .4, this.sizeOf(a)[1] * s / 2) : this.#viewH * .4)) / s);
    if (now !== this.page) { this.page = now; this.dispatchEvent(new Event('moved')); }
    this.#inkUp(s, x, y);
    this.#pump();
  }
  // Ink is kept ready one screen above and below what is seen.
  #inkUp(s, x, y) {
    const d = this.#dpr, side = 320 * d, zooming = !!this.#gesture;
    for (const [i, v] of this.#views) {
      if (!v.ink) continue;
      const [w, h] = this.sizeOf(i), f = zooming ? { left: (this.#contentW(s) - w * s) / 2, top: this.#padY + this.#top[i] * s, width: w * s, height: h * s } : this.#frameOf(i);
      const width = Math.round(f.width * d), height = Math.round(f.height * d), l = (x - f.left) * d, t = (y - f.top) * d, vw = this.#viewW * d, vh = this.#viewH * d;
      const area = [Math.max(0, l - side), Math.max(0, t - vh), Math.min(width, l + vw + side), Math.min(height, t + 2 * vh)];
      if (area[2] > area[0] && area[3] > area[1]) v.ink.want(width / w, width, height, area, Math.abs(t + vh / 2 - height / 2) / height, zooming);
    }
  }
  // Pages under a text selection stay mounted, or the selection would break when they left the screen.
  #pin() {
    const sel = getSelection(), some = !!sel && !sel.isCollapsed;
    this.#stage.classList.toggle('selecting', some);
    if (!some) { this.#pins = null; return; }
    const page = n => { const e = (n?.nodeType === 1 ? n : n?.parentElement)?.closest('.page'); return e?.parentNode === this.#stage ? +e.dataset.page : null; };
    const a = page(sel.anchorNode), b = page(sel.focusNode);
    const was = this.#pins?.join(); this.#pins = a === null || b === null || Math.abs(a - b) > PIN_LIMIT ? null : [Math.min(a, b), Math.max(a, b)];
    if (this.#pins && this.#pins.join() !== was && !this.#gesture) this.#update();
  }

  /* Drawing: one job at a time, what is on screen first, and nothing that has gone stale */
  #next() {
    if (this.#slim) return null;
    const mid = (this.first + this.last) / 2;
    const order = [...this.#views.values()].filter(v => v.i >= this.first - 1 && v.i <= this.last + 1).sort((p, q) => Math.abs(p.i - mid) - Math.abs(q.i - mid));
    const seen = v => v.i >= this.first && v.i <= this.last;
    order.sort((p, q) => seen(q) - seen(p));
    for (const v of order) {
      const [w, h] = this.sizeOf(v.i), full = w * h * (this.#scale * this.#dpr) ** 2, shrink = Math.min(1, Math.sqrt(BASE_PIXELS / full));
      const width = Math.round(w * this.#scale * this.#dpr * shrink), height = Math.round(h * this.#scale * this.#dpr * shrink);
      if (v.width !== width || v.height !== height) return { key: `${v.i}/${width}`, view: v, width, height, scale: width / w };
    }
    if (!this.#settled || this.#gesture) return null;
    for (const v of order.filter(seen)) { const d = this.#sharp(v); if (d) return d; }
    for (const v of order.filter(seen)) if (!v.hasText) return { key: `${v.i}/text`, view: v, text: true };
    if (this.#pins) for (const [i, v] of this.#views) if (i >= this.#pins[0] && i <= this.#pins[1] && !v.hasText) return { key: `${i}/text`, view: v, text: true }; // last of all
    return null;
  }
  // Past the page limit, redraw just the visible part at full sharpness.
  #sharp(v) {
    const [w, h] = this.sizeOf(v.i), s = this.#scale, d = this.#dpr;
    if (w * h * (s * d) ** 2 <= BASE_PIXELS) return null;
    const f = this.#frameOf(v.i), m = 120;
    const l = clamp(this.#x - f.left - m, 0, f.width), r = clamp(this.#x + this.#viewW - f.left + m, 0, f.width), t = clamp(this.#y - this.#over - f.top - m, 0, f.height), b = clamp(this.#y + this.#viewH - f.top + m, 0, f.height);
    const sl = clamp(this.#x - f.left, 0, f.width), sr = clamp(this.#x + this.#viewW - f.left, 0, f.width), st = clamp(this.#y - this.#over - f.top, 0, f.height), sb = clamp(this.#y + this.#viewH - f.top, 0, f.height);
    if (sr - sl < 1 || sb - st < 1 || v.covers(sl, st, sr, sb)) return null;
    const area = { left: this.#px(l), top: this.#px(t), width: this.#px(r - l), height: this.#px(b - t) };
    return { key: `${v.i}/part/${area.left}/${area.top}/${s}`, view: v, area, width: Math.round(area.width * d), height: Math.round(area.height * d), scale: s * d, x: area.left * d, y: area.top * d };
  }
  #stopJob() { if (this.#job) { if (!this.#job.text) this.#host.send('cancel', { id: this.#job.id }); this.#job.stale = true; this.#job = null; } }
  #pump() {
    if (!this.count || !this.#host) return;
    const next = this.#next();
    if (this.#job) {
      // Let a job finish while its page is still wanted at that size.
      if (this.#job.key === next?.key || (this.#views.get(this.#job.view.i) === this.#job.view && this.#job.at === this.#scale && !(next && next.view.i >= this.first && next.view.i <= this.last && (this.#job.view.i < this.first || this.#job.view.i > this.last)))) return;
      this.#stopJob();
    }
    if (next) this.#run(next);
  }
  async #run(job) {
    this.#job = job; job.at = this.#scale; job.id = ++this.#jobs;
    const v = job.view, live = () => !job.stale && this.#views.get(v.i) === v;
    try {
      if (job.text) await v.loadText(live);
      else {
        const picture = await this.#host.call('render', { id: job.id, page: v.i, rotation: this.rotation, width: job.width, height: job.height, scale: job.scale, x: job.x, y: job.y });
        if (live()) { if (job.area) v.showPart(picture, job.area); else v.show(picture); this.dispatchEvent(new CustomEvent('drawn', { detail: v.i })); } else for (const s of picture.strips) s.bitmap.close();
      }
    } catch (e) {
      if (live() && e.name !== 'RenderingCancelledException') { v.fail(job); console.error(`Page ${v.i + 1}: ${e.message}`); }
    }
    if (this.#job === job) { this.#job = null; this.#pump(); }
  }

  /* Zooming: a transform while it lasts, one sharp redraw when it ends */
  #begin(ax, ay) {
    if (!this.#gesture) {
      this.#x = this.#box.scrollLeft; this.#y = this.#box.scrollTop;
      this.#box.scrollTo({ left: this.#x, top: this.#y, behavior: 'instant' }); // stops a scroll that is still gliding
      this.dispatchEvent(new Event('zoom')); this.#gesture = { scale: this.#scale, target: this.#scale, still: gliding(this.#stage) };
    }
    const g = this.#gesture, s = g.scale, x = g.x ?? this.#x, y = g.y ?? this.#y;
    if (g.ax !== ax || g.ay !== ay) Object.assign(g, { ax, ay, cx: (x + ax - this.#contentW(s) / 2) / s, cy: (y + ay - this.#padY) / s });
    return g;
  }
  #show(g, s) {
    g.scale = s;
    const W = this.#contentW(s), k = s / this.#scale;
    g.x = clamp(W / 2 + g.cx * s - g.ax, 0, W - this.#viewW);
    g.y = clamp(this.#padY + g.cy * s - g.ay, 0, Math.max(0, this.#contentH(s) - this.#viewH));
    const tx = W / 2 - g.x + this.#x - k * this.#contentW(this.#scale) / 2, ty = this.#padY - g.y + this.#y - k * this.#padY;
    this.#stage.style.transform = `translate(${tx}px,${ty}px) scale(${k})`;
    this.#update(s, g.y, g.x);
    this.dispatchEvent(new Event('zoomed'));
  }
  #endGesture(commit) {
    const g = this.#gesture; if (!g) return;
    this.#gesture = null; cancelAnimationFrame(g.frame); clearTimeout(g.timer);
    g.still(); this.#stage.style.transform = '';
    if (!commit || g.scale === this.#scale) return;
    this.#scale = g.scale; this.#x = g.x; this.#y = g.y;
    this.#place();
    this.#box.scrollTo({ left: g.x, top: g.y, behavior: 'instant' });
    this.#update();
    this.dispatchEvent(new Event('zoomed')); this.dispatchEvent(new Event('rest'));
  }
  #glide() {
    const g = this.#gesture;
    g.frame ||= requestAnimationFrame(now => {
      g.frame = 0; if (g !== this.#gesture) return;
      const left = Math.log(g.target / g.scale), done = g.fingers || Math.abs(left) < .002 || calm.matches, ms = g.last ? now - g.last : 16;
      g.last = done ? 0 : now; this.#show(g, done ? g.target : g.scale * Math.exp(left * eased(ms)));
      if (!done) this.#glide(); else if (g.finish) this.#endGesture(true);
    });
  }
  #zoomTo(s, ax, ay, finish) {
    if (!this.count) return;
    const g = this.#begin(ax, ay); g.target = clamp(s, this.#least, this.#most); g.finish = finish; g.fingers = false;
    this.#glide();
  }
  #wheel(e) {
    if (!this.count) return;
    const { times, fingers } = zoomOf(e), g = this.#begin(e.clientX - this.#originX, e.clientY - this.#originY);
    g.target = clamp(g.target * times, this.#least, this.#most); g.fingers = fingers;
    g.finish = false; this.mode = this.#modeAt(g.target);
    this.#glide();
    clearTimeout(g.timer);
    g.timer = setTimeout(() => { if (g !== this.#gesture) return; g.finish = true; this.#glide(); }, 160);
  }
  // Where the scroller starts on screen. The app sets this whenever the bars change, so no gesture has to ask.
  #originX = 0; #originY = 48; #over = 0;
  setOrigin(x, y, over = 0) { this.#originX = x; this.#originY = y; if (over === this.#over) return; this.#over = over; this.#update(); } // more or less of the pages is seen

  /* Two fingers. One finger is left to the browser, which scrolls without us. */
  #touch() {
    let start = null;
    const mid = t => [(t[0].clientX + t[1].clientX) / 2 - this.#originX, (t[0].clientY + t[1].clientY) / 2 - this.#originY], gap = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const move = e => {
      if (e.touches.length !== 2) return;
      if (e.cancelable) e.preventDefault();
      start.now = [...mid(e.touches), gap(e.touches)];
      start.frame ||= requestAnimationFrame(() => {
        if (!start) return; start.frame = 0;
        const g = this.#gesture; if (!g) return;
        [g.ax, g.ay] = start.now; // the point between the fingers stays under them, so two fingers also pan
        this.#show(g, clamp(start.scale * start.now[2] / start.gap, this.#least, this.#most));
      });
    };
    const end = e => {
      if (e.touches.length >= 2 || !start) return;
      cancelAnimationFrame(start.frame); start = null;
      this.#box.removeEventListener('touchmove', move);
      if (this.#gesture) { this.mode = this.#modeAt(this.#gesture.scale); this.#endGesture(true); }
    };
    this.#box.addEventListener('touchstart', e => {
      if (e.touches.length !== 2 || !this.count || this.solo) return;
      if (e.cancelable) e.preventDefault();
      this.#endGesture(true);
      const [ax, ay] = mid(e.touches);
      start = { gap: Math.max(20, gap(e.touches)), scale: this.#begin(ax, ay).scale, frame: 0 };
      this.#box.addEventListener('touchmove', move, { passive: false });
    }, { passive: false });
    this.#box.addEventListener('touchend', end); this.#box.addEventListener('touchcancel', end);
  }
}
