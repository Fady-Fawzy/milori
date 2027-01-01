// The window onto the whiteboard, which has no edges. A box that scrolls has a beginning and an end, so this one does not scroll: the
// column inside it is moved and stretched from here, in every direction and without end. To the pens and the lasso it looks like the
// reader's column of pages with a single page in it, number 0. Places on the board are in units, counted from its middle.
import { gliding } from '../lib/dom.js';
import { OpenSheet, TILE, leastOf } from '../ink/sheet.js';
import { Ground, ONE } from '../ink/paper.js';
import { zoomOf, eased } from '../lib/wheel.js';

export { ONE };
export const LEAST = .05, MOST = 8;  // the zoom
const FAR = 5e5;                     // units from the middle to where nobody comes; further out places could no longer be kept finely enough
const LONG = 3e4;                    // CSS pixels; the column is laid out anew when the window has come this far from its corner
const RHO = Math.SQRT2;              // how much a flight prefers to rise over going far
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v)), calm = matchMedia('(prefers-reduced-motion: reduce)');

// From one window to another, each as [middle x, middle y, width]: up, across and down in one curve (van Wijk and Nuij). Answers with the way and its length.
function flight([x0, y0, w0], [x1, y1, w1]) {
  const dx = x1 - x0, dy = y1 - y0, d2 = dx * dx + dy * dy, r2 = RHO * RHO;
  if (d2 < 1e-6 * w0 * w0) { const S = Math.log(w1 / w0) / RHO; return [t => [x0 + t * dx, y0 + t * dy, w0 * Math.exp(RHO * t * S)], Math.abs(S)]; }
  const d = Math.sqrt(d2), b0 = (w1 * w1 - w0 * w0 + r2 * r2 * d2) / (2 * w0 * r2 * d), b1 = (w1 * w1 - w0 * w0 - r2 * r2 * d2) / (2 * w1 * r2 * d), a = Math.log(Math.sqrt(b0 * b0 + 1) - b0), S = (Math.log(Math.sqrt(b1 * b1 + 1) - b1) - a) / RHO;
  return [t => { const s = t * S, c = Math.cosh(a), u = w0 / (r2 * d) * (c * Math.tanh(RHO * s + a) - Math.sinh(a)); return [x0 + u * dx, y0 + u * dy, w0 * c / Math.cosh(RHO * s + a)]; }, S];
}

export class Plane extends EventTarget {
  #box; #stage; #view = null; #ground = new Ground();
  #w = 0; #h = 0; #ox = 0; #oy = 0; #dpr = devicePixelRatio;
  #scale = ONE; #anchor = [0, 0]; #x = 0; #y = 0; // CSS pixels for each unit, the tile at the column's corner, and the window's place on the column
  #part = [0, 0];                                  // what is less than a pixel of the way it was moved
  #free = null;                                    // while it changes its size: the unit at the window's corner, the size, and what moves it
  #run = null; #rest = 0;
  count = 0; page = 0; first = 0; last = 0; rotation = 0; notes = null; solo = null; over = 0;
  busy = () => false;                              // whether something is being written or carried just now: then the column stays laid out as it is
  layers = new Set();                              // what else lies on the board and has to be placed: { lay(plane), see(plane) }

  constructor(box, stage) {
    super(); this.#box = box; this.#stage = stage;
    box.addEventListener('wheel', e => { e.preventDefault(); if (this.count) this.#wheel(e); }, { passive: false });
    this.#touch(); this.#watchDpr();
  }

  /* What the pens, the lasso and the rest read, as from the reader's own column */
  get zoom() { return (this.#free?.s ?? this.#scale) / ONE; }
  get scale() { return this.#scale; }
  get dpr() { return this.#dpr; }
  get least() { return leastOf(this.#scale * this.#dpr); }
  get size() { return [this.#w, this.#h]; }
  get originX() { return this.#ox; } get originY() { return this.#oy; }
  get zooming() { return !!this.#free; }
  get views() { return (this.#view ? [this.#view] : []).values(); }
  view(i) { return i === 0 ? this.#view ?? undefined : undefined; }
  look() { return [this.#x, this.#y]; }
  frameOf() { return { left: 0, top: 0, width: 0, height: 0 }; } // of the page's element: the corner of the column, whatever unit lies there
  points() { return [0, 0]; } sizeOf() { return [0, 0]; } edges() { return null; }
  pageAt() { return this.count ? 0 : -1; }
  toStage(clientX, clientY) { return [clientX - this.#ox + this.#x, clientY - this.#oy + this.#y]; }
  pointOn(i, clientX, clientY) { const [bx, by] = this.#base(); return [(clientX - this.#ox + this.#x) / this.#scale + bx, (clientY - this.#oy + this.#y) / this.#scale + by]; }
  matrixOf() { const s = this.#scale, [bx, by] = this.#base(); return [s, 0, 0, s, -bx * s, -by * s]; }
  grid() { const S = this.#scale * this.#dpr; return [S, 0, 0, S, -this.#anchor[0] * TILE, -this.#anchor[1] * TILE]; }
  #base() { const S = this.#scale * this.#dpr; return [this.#anchor[0] * TILE / S, this.#anchor[1] * TILE / S]; }
  #corner() { if (this.#free) return [this.#free.l, this.#free.t]; const [bx, by] = this.#base(); return [bx + this.#x / this.#scale, by + this.#y / this.#scale]; }
  // What is seen, in units: left, top, right, bottom
  get window() { const [l, t] = this.#corner(), s = this.#free?.s ?? this.#scale; return [l, t, l + this.#w / s, t + this.#h / s]; }
  get middle() { const [l, t, r, b] = this.window; return [(l + r) / 2, (t + b) / 2]; }
  get place() { const [x, y] = this.middle; return { x, y, zoom: this.zoom }; }

  open({ place, paper }) {
    this.clear(); const el = document.createElement('div'); el.className = 'page ready endless'; el.dataset.page = 0; el.setAttribute('role', 'region'); el.setAttribute('aria-label', 'Whiteboard');
    this.#ground.kind = paper; el.append(this.#ground.el); this.#stage.append(el); this.count = 1; this.#view = { i: 0, el, ink: new OpenSheet(el, this.notes.page(0)) };
    const { x = 0, y = 0, zoom = 1 } = place ?? {}, s = clamp(zoom, LEAST, MOST) * ONE; this.#settle(x - this.#w / 2 / s, y - this.#h / 2 / s, s);
  }
  clear() {
    this.#halt(); clearTimeout(this.#rest); const f = this.#free; if (f) { this.#free = null; cancelAnimationFrame(f.frame); clearTimeout(f.timer); f.still(); }
    this.#view?.ink.remove(); this.#view?.el.remove(); this.#view = null; this.count = 0;
  }
  paper(kind) { this.#ground.kind = kind; if (this.count) this.#update(); }

  /* The window. `ax` and `ay` say which part of what is seen stays where it is: 0 its left or upper edge, .5 the middle, 1 the other edge. */
  setOrigin(x, y) { this.#ox = x; this.#oy = y; }
  resize(w, h, ax = .5, ay = .5) {
    if (w === this.#w && h === this.#h) return; const dx = ax * (this.#w - w), dy = ay * (this.#h - h); this.#w = w; this.#h = h; if (!this.count) return;
    this.#end(); this.#shift(dx, dy); this.#tell('moved');
  }
  #watchDpr() { matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener('change', () => { this.#end(); const [l, t] = this.#corner(); this.#dpr = devicePixelRatio; if (this.count) { this.#settle(l, t, this.#scale); this.#tell('zoomed', 'rest'); } this.#watchDpr(); }, { once: true }); }

  /* Laid out so that this unit is at the window's corner. Tiles and window stand on whole pixels, and near the corner of the column. */
  #settle(l, t, s) {
    const S = s * this.#dpr, X = Math.round(clamp(l, -FAR, FAR) * S), Y = Math.round(clamp(t, -FAR, FAR) * S); this.#scale = s; this.#anchor = [Math.floor(X / TILE), Math.floor(Y / TILE)]; this.#part = [0, 0];
    this.#x = (X - this.#anchor[0] * TILE) / this.#dpr; this.#y = (Y - this.#anchor[1] * TILE) / this.#dpr;
    this.#view.el.dataset.at = [...this.#base(), s].join(); /* what unit lies at the column's corner, and its size: for the tests */ this.#view.ink.lay(...this.#base(), s, this.#dpr); for (const k of this.layers) k.lay(this); this.#put(); this.#update();
  }
  #put() { this.#stage.style.transform = `translate(${-this.#x}px,${-this.#y}px)`; }
  #shift(dx, dy) {
    const d = this.#dpr, X = this.#x + this.#part[0] + dx, Y = this.#y + this.#part[1] + dy, x = Math.round(X * d) / d, y = Math.round(Y * d) / d, [bx, by] = this.#base(), s = this.#scale;
    if (Math.abs(bx + x / s) > FAR || Math.abs(by + y / s) > FAR) return false; this.#part = [X - x, Y - y]; this.#x = x; this.#y = y; this.#put(); this.#update(); return true;
  }
  #update() {
    const [l, t] = this.#corner(), s = this.#free?.s ?? this.#scale, d = this.#dpr, S = s * d, W = this.#w * d, H = this.#h * d, L = l * S, T = t * S, mx = Math.max(320 * d, W / 2), my = Math.max(320 * d, H / 2), moving = !!this.#free;
    const [bx, by] = this.#base(), k = s / this.#scale; if (!W || !H) return;
    this.#ground.lay(moving ? L : Math.round(L), moving ? T : Math.round(T), this.#w, this.#h, S, d, moving, moving ? (X, Y) => `translate(${(X / S - bx) * this.#scale}px,${(Y / S - by) * this.#scale}px) scale(${1 / k})` : (X, Y) => `translate(${(X - this.#anchor[0] * TILE) / d}px,${(Y - this.#anchor[1] * TILE) / d}px)`);
    this.#view.ink.want(S, [L - mx, T - my, L + W + mx, T + H + my], [L, T, L + W, T + H], moving); for (const k of this.layers) k.see(this);
  }
  #tell(...names) { for (const n of names) this.dispatchEvent(new Event(n)); }

  /* Moving about */
  pan(dx, dy) { // CSS pixels
    if (!this.count || !dx && !dy) return false; this.#end(); if (!this.#shift(dx, dy)) return false;
    this.#box.dispatchEvent(new Event('scroll')); this.#tell('moved'); this.#soon(); return true;
  }
  #soon() { clearTimeout(this.#rest); this.#rest = setTimeout(() => { if (!this.count || this.#free || this.#run) return; if (this.busy()) return this.#soon(); this.#near(); this.#tell('rest'); }, 140); }
  #near() { if (Math.abs(this.#x) > LONG || Math.abs(this.#y) > LONG) { this.#settle(...this.#corner(), this.#scale); this.#tell('zoomed'); } } // far from its corner, the column is laid out anew
  // Goes on moving by itself: `left` is a way still to go, `v` a speed in pixels a millisecond that dies away.
  #roll(run) {
    if (this.#run) { Object.assign(this.#run, run); return; } const r = this.#run = { last: 0, still: gliding(this.#stage), ...run };
    const step = now => {
      if (this.#run !== r) return; const ms = Math.min(50, r.last ? now - r.last : 16); r.last = now; let dx, dy, over;
      if (r.left) { const k = 1 - Math.exp(-ms / 42); dx = r.left[0] * k; dy = r.left[1] * k; over = Math.hypot(r.left[0] - dx, r.left[1] - dy) < .5; if (over) [dx, dy] = r.left; r.left = [r.left[0] - dx, r.left[1] - dy]; }
      else { dx = r.v[0] * ms; dy = r.v[1] * ms; const k = Math.exp(-ms / 340); r.v = [r.v[0] * k, r.v[1] * k]; over = Math.hypot(...r.v) < .02; }
      const went = this.pan(dx, dy); if (over || !went && (dx || dy)) return this.#halt(); r.frame = requestAnimationFrame(step);
    }; r.frame = requestAnimationFrame(step);
  }
  #halt() { const r = this.#run; if (!r) return; this.#run = null; cancelAnimationFrame(r.frame); r.still(); if (this.count) this.#soon(); }
  glide(dx, dy) { if (!this.count) return; if (calm.matches) return void this.pan(dx, dy); const [a, b] = this.#run?.left ?? [0, 0]; if (this.#run && !this.#run.left) this.#halt(); this.#roll({ left: [a + dx, b + dy] }); }
  // Taken by the hand: the middle button, or any while the space bar is down
  grab(e) {
    this.hold(); const box = this.#box, id = e.pointerId; let x = e.clientX, y = e.clientY, nx = x, ny = y, frame = 0; const still = gliding(this.#stage); box.setPointerCapture(id); box.classList.add('grabbing');
    const move = e => { if (e.pointerId !== id) return; nx = e.clientX; ny = e.clientY; frame ||= requestAnimationFrame(() => { frame = 0; this.pan(x - nx, y - ny); x = nx; y = ny; }); };
    const end = e => { if (e.pointerId !== id) return; cancelAnimationFrame(frame); this.pan(x - nx, y - ny); still(); box.classList.remove('grabbing'); box.removeEventListener('pointermove', move); for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) box.removeEventListener(t, end); };
    box.addEventListener('pointermove', move); for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) box.addEventListener(t, end);
  }

  /* Changing its size. The column is only stretched while that lasts, and laid out once when it is over; the paper is drawn at every step. */
  hold() { this.#halt(); this.#end(); if (this.count && !this.busy()) this.#near(); }
  #begin() { if (this.#free) return this.#free; this.#halt(); this.#tell('zoom'); const [l, t] = this.#corner(); return this.#free = { l, t, s: this.#scale, target: this.#scale, frame: 0, timer: 0, still: gliding(this.#stage, this.#ground.el) }; }
  #show(l, t, s) {
    const f = this.#free, [bx, by] = this.#base(); f.l = clamp(l, -FAR, FAR); f.t = clamp(t, -FAR, FAR); f.s = s; this.#stage.style.transform = `translate(${(bx - f.l) * s}px,${(by - f.t) * s}px) scale(${s / this.#scale})`;
    this.#update(); this.#tell('zoomed', 'moved');
  }
  #end() { const f = this.#free; if (!f) return; this.#free = null; cancelAnimationFrame(f.frame); clearTimeout(f.timer); f.still(); this.#settle(f.l, f.t, f.s); this.#tell('zoomed', 'moved', 'rest'); }
  // The unit under this place of the window stays there.
  #under(f, ax, ay) { if (f.ax !== ax || f.ay !== ay) Object.assign(f, { ax, ay, ux: f.l + ax / f.s, uy: f.t + ay / f.s }); return f; }
  #zoomTo(s, ax, ay, finish, fingers = false) { const f = this.#under(this.#begin(), ax, ay); f.target = clamp(s, LEAST * ONE, MOST * ONE); f.finish = finish; f.fingers = fingers; if (f.way) { f.way = null; cancelAnimationFrame(f.frame); f.frame = 0; } this.#follow(f); }
  #follow(f) {
    f.frame ||= requestAnimationFrame(now => {
      f.frame = 0; if (f !== this.#free) return; const left = Math.log(f.target / f.s), done = f.fingers || Math.abs(left) < .002 || calm.matches, s = done ? f.target : f.s * Math.exp(left * eased(f.last ? now - f.last : 16)); f.last = done ? 0 : now;
      this.#show(f.ux - f.ax / s, f.uy - f.ay / s, s); if (!done) this.#follow(f); else if (f.finish) this.#end();
    });
  }
  setZoom(zoom) { if (this.count) this.#zoomTo(zoom * ONE, this.#w / 2, this.#h / 2, true); }
  step(way) { const stops = [.05, .1, .15, .25, .35, .5, .75, 1, 1.25, 1.5, 2, 3, 4, 6, 8], now = (this.#free?.target ?? this.#scale) / ONE; this.setZoom(way > 0 ? stops.find(s => s > now * 1.01) ?? MOST : stops.findLast(s => s < now * .99) ?? LEAST); }
  #wheel(e) {
    const unit = e.deltaMode === 1 ? 20 : e.deltaMode === 2 ? this.#h : 1; let dx = e.deltaX * unit, dy = e.deltaY * unit;
    if (e.ctrlKey || e.metaKey) { const now = this.#free?.target ?? this.#scale, { times, fingers } = zoomOf(e); this.#zoomTo(now * times, e.clientX - this.#ox, e.clientY - this.#oy, false, fingers); const f = this.#free; clearTimeout(f.timer); f.timer = setTimeout(() => { if (f === this.#free) { f.finish = true; this.#follow(f); } }, 160); return; }
    if (e.shiftKey && !dx) { dx = dy; dy = 0; } if (Math.abs(dx) + Math.abs(dy) < 50) { this.#halt(); this.pan(dx, dy); } else this.glide(dx, dy); // a touchpad already moves as smoothly as the hand, a wheel in jumps
  }
  // Flies there: `x` and `y` come to the middle of the window.
  flyTo({ x, y, zoom = this.zoom }) {
    if (!this.count || !this.#w) return; const s = clamp(zoom, LEAST, MOST) * ONE, from = [...this.middle, this.#w / (this.#free?.s ?? this.#scale)], to = [x, y, this.#w / s], [way, long] = flight(from, to), f = this.#begin(), ms = clamp(long * 420, 220, 900), began = performance.now(); clearTimeout(f.timer); cancelAnimationFrame(f.frame); f.frame = 0; f.ax = null;
    const at = ([x, y, w], s = this.#w / w) => this.#show(x - this.#w / 2 / s, y - this.#h / 2 / s, s); if (calm.matches || long < .01) { at(to, s); return this.#end(); }
    const run = f.way = () => { f.frame = requestAnimationFrame(now => { f.frame = 0; if (f !== this.#free || f.way !== run) return; const u = clamp((now - began) / ms, 0, 1), e = u * u * (3 - 2 * u); if (u < 1) { at(way(e)); run(); } else { at(to, s); this.#end(); } }); }; run();
  }
  // As large as it can be with all of this box in view, but not larger than `most`
  fit([l, t, r, b], most = 1, pad = 40) { const w = Math.max(80, this.#w - 2 * pad), h = Math.max(80, this.#h - 2 * pad); this.flyTo({ x: (l + r) / 2, y: (t + b) / 2, zoom: clamp(Math.min(w / (r - l || 1), h / (b - t || 1)) / ONE, LEAST, most) }); }
  sees([l, t, r, b]) { const [L, T, R, B] = this.window; return r > L && l < R && b > T && t < B; }
  reveal(i, box) { if (!this.sees(box)) this.flyTo({ x: (box[0] + box[2]) / 2, y: (box[1] + box[3]) / 2 }); }
  goTo() {}
  setMode(mode) { if (mode === 'page') this.all?.(); else this.setZoom(1); }

  /* Fingers. One moves the board, unless it writes, and lets it glide on; two also change its size. */
  #touch() {
    const box = this.#box, mid = t => [(t[0].clientX + t[1].clientX) / 2 - this.#ox, (t[0].clientY + t[1].clientY) / 2 - this.#oy], gap = t => Math.max(20, Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY)); let g = null;
    const drop = () => { if (!g) return; cancelAnimationFrame(g.frame); g.still?.(); g = null; };
    const pair = t => { this.#end(); const [ax, ay] = mid(t), f = this.#under(this.#begin(), ax, ay); g = { two: true, gap: gap(t), from: f.s, ux: f.ux, uy: f.uy, frame: 0 }; };
    box.addEventListener('touchstart', e => {
      if (!this.count || e.defaultPrevented && e.touches.length < 2 || e.target.closest?.('textarea')) return drop(); drop(); this.#halt(); const t = [...e.touches]; if (e.cancelable) e.preventDefault();
      if (t.length === 1) g = { one: true, x: t[0].clientX, y: t[0].clientY, seen: [], still: gliding(this.#stage), frame: 0 };
      else if (t.length === 2) pair(t); else this.#end(); // a palm among the fingers: the board stays as it is now, and is drawn sharp
    }, { passive: false });
    box.addEventListener('touchmove', e => {
      if (!g) return; if (e.cancelable) e.preventDefault(); const t = [...e.touches];
      if (g.one && t.length === 1) { const { clientX: x, clientY: y } = t[0]; g.seen.push([e.timeStamp, x, y]); g.frame ||= requestAnimationFrame(() => { g.frame = 0; const [, x, y] = g.seen.at(-1); this.pan(g.x - x, g.y - y); g.x = x; g.y = y; }); }
      else if (g.two && t.length === 2) { g.now = [...mid(t), gap(t)]; g.frame ||= requestAnimationFrame(() => { g.frame = 0; if (!this.#free) return; const [x, y, wide] = g.now, s = clamp(g.from * wide / g.gap, LEAST * ONE, MOST * ONE); this.#show(g.ux - x / s, g.uy - y / s, s); }); } // the place between the fingers stays under them
    }, { passive: false });
    const end = e => {
      if (!g && e.touches.length === 2 && this.count) return pair([...e.touches]); if (!g || g.two && e.touches.length >= 2) return; const { one, seen } = g; drop(); if (!one) return this.#end();
      const b = seen.at(-1), a = seen.find(([t]) => b[0] - t <= 90 && b[0] - t >= 8) ?? seen.findLast(([t]) => b[0] - t >= 8); if (!a || e.timeStamp - b[0] > 90 || b[0] - a[0] > 250 || calm.matches) return; /* it stood still before it was lifted */ const v = [(a[1] - b[1]) / (b[0] - a[0]), (a[2] - b[2]) / (b[0] - a[0])]; if (Math.hypot(...v) > .12) this.#roll({ v, left: null });
    };
    box.addEventListener('touchend', end); box.addEventListener('touchcancel', () => { const two = g?.two; drop(); if (two) this.#end(); });
  }
}
