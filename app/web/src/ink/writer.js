// Pen, highlighter, eraser and hand on the page. While writing, only the newest bit of the stroke is drawn, once per frame, on a
// canvas of its own above the pages. On lift the finished stroke joins the page's saved ink and that canvas is wiped.
import { Outline, fill, lookOf, boxThrough, join, turned, unturn } from './shape.js';
import { lawOf, answer, pace, Ends } from './kinds.js';
import { Glass } from './glass.js';
import { Lasso } from './lasso.js';
import { cut, touches } from './erase.js';
import { later } from './sheet.js';
import { recognize, straight } from './snap.js';
import { form, SIZE } from './forms.js';
import { neat, dotOf, leanOf } from './neat.js';
import { Way, usual, Lean } from './script.js';
import { newId } from './notes.js';
import { struck } from './cover.js';
import { gliding } from '../lib/dom.js';

const NEAR = 700;      // ms after the pen was last seen in which every touch is taken for the hand
const PALM = 48;       // CSS pixels; a wider touch is a hand once a pen has been used
const HOLD = 450;      // ms of keeping still before a drawing becomes a clean shape
const STILL = 4;       // CSS pixels a held pen may tremble
const GROW = 7;        // CSS pixels it has to go on from there before a clean shape follows it
const SHARE = 3;     // milliseconds of a frame for finding what the eraser touches; drawing it comes on top
const STEP = 1.1;      // CSS pixels between positions worth keeping
const TILT = 40;       // degrees from the paper; a pencil held lower than this draws with its side
const soft = (was, now) => was + (now - was) * .62; // takes the tremble out of a hand and lags less than a frame

// A tap puts the shape on the page as seen, even when the page is turned.
function tapped(s, rotation) {
  const [u, v] = s.pts, unit = 1 / s.scale, width = s.width, w = SIZE[0] * unit, h = /^(line|arrow|twoway)$/.test(s.form) ? 0 : SIZE[1] * unit;
  if (!s.edges) return form(s.form, [u, v], [u + w, v + h], s.shift, { unit, width });
  const [, , W, H] = s.edges, [a, b, c, d, e, f] = turned(rotation, W, H), x = a * u + c * v + e, y = b * u + d * v + f, [wide, high] = rotation % 180 ? [H, W] : [W, H];
  const side = (at, end, size) => end - at < size && at > end - at ? -1 : 1;
  const dx = side(x, wide, w), dy = side(y, high, s.shift && h && s.form !== 'axes' ? w : h);
  const points = form(s.form, [0, 0], [dx * w, dy * h], s.shift, { unit, width });
  // Leave room for both sides of an arrowhead too.
  const xs = points.map(p => p[0]), ys = points.map(p => p[1]), l = Math.min(...xs), r = Math.max(...xs), t = Math.min(...ys), bottom = Math.max(...ys);
  const k = Math.min(1, (dx > 0 ? wide - x : x) / w, h ? (dy > 0 ? high - y : y) / (bottom - t) : Infinity, high / (bottom - t || 1));
  const left = Math.max(-l * k, Math.min(x, wide - r * k)), top = Math.max(-t * k, Math.min(y, high - bottom * k));
  return points.map(([i, j]) => unturn(rotation, W, H, left + i * k, top + j * k));
}

// The person writing. The PDF and the whiteboard share it: a pen on one of them makes every touch on the other a palm as well.
export class Hand extends EventTarget {
  at = -Infinity; seen = false; now = false; draws = true; writers = new Set(); // when the pen was last here, whether there is one at all, whether it was used in this tab, and whether fingers may draw
  get penDown() { for (const w of this.writers) if (w.by === 'pen') return true; return false; }
  near(t) { return t - this.at < NEAR; }
  saw(e) { this.at = e.timeStamp; if (!this.now) { this.now = true; for (const w of this.writers) w.restyle(); } if (!this.seen) { this.seen = true; this.dispatchEvent(new Event('pen')); } }
}

export class Writer extends EventTarget {
  #desk; #stage; #view; #notes; #style; #hand;
  #fast = null; #calm = null;                      // see-through and highlighter ink needs a canvas that blends with the page
  #s = null; #frame = 0; #pan = null;              // the stroke under way; a drag of the hand tool
  #button = 1;                                     // the one that draws the stroke under way, as in PointerEvent.buttons
  #ring = null;                                    // a canvas that shows a finger or pen how far the eraser reaches
  #ignored = new Set(); #finger = null;
  #lean = new Lean();                              // how the stems of this hand lean
  #way = new Way(usual());                         // whether this is someone writing Arabic
  tool = null;

  constructor({ desk, stage, viewport, notes, style, hand }) {
    super(); this.#hand = hand; hand.writers.add(this); this.#desk = desk; this.#stage = stage; this.#view = viewport; this.#notes = notes; this.#style = style; this.lasso = new Lasso({ desk, stage, viewport, notes });
    const on = (t, f, o) => desk.addEventListener(t, f, o);
    on('pointerdown', e => this.#down(e), { capture: true }); on('scroll', () => { if (this.#s?.lasso) this.#soon(); }, { passive: true });
    on('pointermove', e => this.#move(e), { passive: true }); on('pointerup', e => this.#up(e)); on('pointercancel', e => this.#up(e)); on('lostpointercapture', e => this.#up(e));
    // The pen is told apart from the hand here: a touch that writes, or that is a palm, must not move the page.
    on('touchstart', e => this.#touch(e), { capture: true, passive: false });
    viewport.addEventListener('rest', () => this.#settle()); viewport.addEventListener('zoom', () => this.finish()); // nothing is written on a page that is changing its size
    notes.addEventListener('absorbed', e => { if (this.#s?.rub) this.#meet(this.#s, e.detail); });
    addEventListener('keydown', e => { if (e.key === 'Shift') this.#shift(true); }); addEventListener('keyup', e => { if (e.key === 'Shift') this.#shift(false); });
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.finish(); }); addEventListener('blur', () => this.finish());
  }
  get writing() { return !!this.#s; }
  get by() { return this.#s?.kind ?? null; }
  get draws() { return this.tool === 'pen' || this.tool === 'highlighter' || this.tool === 'shape'; }

  use(tool) {
    this.finish(); this.#pan?.still(); this.#pan = null; this.#desk.classList.remove('grabbing'); this.tool = tool;
    if (!this.draws) { this.#fast?.remove(); this.#calm?.remove(); } else this.#settle(); if (tool === 'eraser') this.#settle(); else this.#ring?.remove(); if (tool === 'lasso') this.lasso.open(); else this.lasso.close();
  }
  restyle() { this.#settle(); }
  // The canvas follows the window when it comes to rest, not while it moves.
  #settle() { if (this.tool === 'lasso') return this.lasso.rest(); if (this.#s || !this.#view.count || this.#view.zooming) return; if (this.draws) this.#glass(this.#view.page); else if (this.tool === 'eraser') (this.#ring ??= new Glass(this.#stage, false)).lay(this.#view); }
  #glass(page) {
    const { kind = this.tool, opacity, color } = this.#style(this.tool), fast = this.#hand.now && this.tool === 'pen' && kind !== 'pencil' && opacity === 1 /* Such a canvas can be shown by the screen itself and not as a part of the page, and is black when that goes wrong. A mouse, whose pointer is not where the ink is, does without it. */, mark = this.tool === 'highlighter', other = fast ? this.#calm : this.#fast, glass = fast ? this.#fast ??= new Glass(this.#stage, true) : this.#calm ??= new Glass(this.#stage, false);
    other?.remove(); glass.lay(this.#view, mark ? page : -1, kind, color); return glass;
  }

  /* Who may write */
  #palm(e) { return this.#hand.penDown || this.#hand.near(e.timeStamp) || this.#hand.seen && Math.max(e.width, e.height) > PALM; }
  yield() { if (this.#s?.kind === 'touch') this.#drop(); } // the pen is here, so that touch was the hand

  #down(e) {
    if (!this.tool || !this.#view.count) return;
    const kind = e.pointerType;
    if (kind === 'pen') { this.#hand.saw(e); for (const w of this.#hand.writers) w.yield(); }
    if (kind === 'touch') {
      this.#finger = null;
      if (this.#palm(e)) { this.#ignored.add(e.pointerId); return; }
      if (this.#s?.kind === 'touch') { if (e.timeStamp - this.#s.began < 300) this.#drop(); else this.finish(); return; } // the second finger zooms
      if (this.tool !== 'eraser' && e.target.closest?.('.cover')) return; // it is pressed, to look under it
      if (this.tool === 'hand' || !this.#hand.draws && !(this.tool === 'lasso' && this.lasso.holds(e.clientX, e.clientY, kind))) return; // the browser moves the page
      this.#finger = e.pointerId;
    }
    const tail = kind === 'pen' && e.button === 5; // the pen is upside down: its other end rubs out, whatever the tool
    if (!tail && this.tool !== 'eraser' && e.target.closest?.('.cover')) return;
    if (this.#s || e.button !== 0 && !tail || kind === 'mouse' && !(e.clientX < this.#view.originX + this.#view.size[0])) return; // not on the scroll bar
    this.#button = tail ? 32 : 1;
    if (document.activeElement !== this.#desk) this.#desk.focus({ preventScroll: true });
    this.#view.hold();
    if (tail || this.tool === 'eraser') { this.#view.look(); e.preventDefault(); this.#desk.setPointerCapture(e.pointerId); this.#rub(e, kind); return; }
    if (this.tool === 'lasso') { this.#view.look(); e.preventDefault(); (e.target.closest?.('.picked i, .picked') ?? this.#desk).setPointerCapture(e.pointerId); /* so the pointer keeps its shape */ this.#s = { lasso: true, id: e.pointerId, kind, began: e.timeStamp }; this.lasso.down(e.clientX, e.clientY, kind); this.dispatchEvent(new Event('start')); return; }
    if (this.tool === 'hand') { this.#pan = { id: e.pointerId, x: e.clientX, y: e.clientY, still: gliding(this.#stage) }; this.#desk.setPointerCapture(e.pointerId); this.#desk.classList.add('grabbing'); e.preventDefault(); return; }
    if (!this.draws) return;
    this.#view.look();
    const page = this.#view.pageAt(e.clientX, e.clientY); if (page < 0) return;
    e.preventDefault(); // no text selection, no focus change
    this.#desk.setPointerCapture(e.pointerId);
    this.#begin(e, page, kind);
  }
  #touch(e) {
    if (!this.tool) return;
    const t = e.changedTouches[0], ours = this.#hand.penDown || this.#hand.near(e.timeStamp) || this.#ignored.has(t.identifier) || this.#ignored.size > 0;
    if (ours) { if (e.cancelable) e.preventDefault(); e.stopImmediatePropagation(); this.#ignored.clear(); return; }
    if (this.#finger !== null && e.touches.length === 1 && e.cancelable) e.preventDefault(); // this finger writes
  }

  /* One stroke */
  #begin(e, page, kind) {
    const look = this.#style(this.tool), { color, press } = look, tool = look.kind ?? this.tool, glass = this.#glass(page); let { width, opacity } = look;
    if (tool === 'pencil' && kind === 'pen') { const up = 90 - Math.min(90, Math.hypot(e.tiltX, e.tiltY)); if (up < TILT) { width *= 1 + 4 * (TILT - up) / TILT; opacity *= .75; } }
    // From page points to this canvas's pixels
    const d = this.#view.dpr, r = this.#view.rotation, m = this.#view.grid(page), s = Math.hypot(m[0], m[1]); m[4] -= glass.X; m[5] -= glass.Y;
    this.#s = {
      id: e.pointerId, kind, page, edges: this.#view.edges(page), glass, m, scale: s / d, color, width, opacity, tool, press: press && kind === 'pen' && !look.form, began: e.timeStamp, nib: lawOf(tool).thin ? (((-look.nib - r) % 180) + 180) % 180 : undefined, straight: !!look.straight, form: look.form ?? null, neat: kind === 'pen' ? 0 : look.neat ?? 0, plain: !press, // a pen is held like a pen; a mouse and a finger need help
      pts: [], own: [], next: [], dirty: null, shift: e.shiftKey || !!look.straight, shape: null, ends: new Ends(tool, width), far: [], laid: 0, v: 0, run: 0, t: e.timeStamp, x: 0, y: 0, p: .5, raw: null, guess: null, still: null, timer: 0, moved: 0,
    };
    this.#s.outline = this.#line(this.#s); this.#take(e); this.#hold(e.clientX, e.clientY); this.#soon();
    this.dispatchEvent(new Event('start'));
  }
  #line(s) { return new Outline(s.tool, s.width, s.nib); }
  #take(e) { const s = this.#s; if (s.rub) { s.tip = [e.clientX, e.clientY]; s.next.push(this.#view.toStage(...s.tip)); return; } if (s.lasso) return this.lasso.to(e.clientX, e.clientY); const [x, y] = this.#view.pointOn(s.page, e.clientX, e.clientY); s.next.push(x, y, s.press ? Math.max(.02, e.pressure) : .5, e.timeStamp); }
  #move(e) {
    if (e.pointerType === 'pen') this.#hand.saw(e);
    const p = this.#pan; if (p && p.id === e.pointerId) { if (!(e.buttons & 1)) return this.#up(e); p.nx = e.clientX; p.ny = e.clientY; p.frame ||= requestAnimationFrame(() => { p.frame = 0; this.#view.pan(p.x - p.nx, p.y - p.ny); p.x = p.nx; p.y = p.ny; }); return; }
    const s = this.#s; if (!s || s.id !== e.pointerId) return;
    if (!(e.buttons & this.#button)) return this.finish(); // let go while another button is still held, or the lifting was never told
    const all = e.getCoalescedEvents?.() ?? []; for (const c of all.length ? all : [e]) this.#take(c);
    if (s.rub || s.lasso) return this.#soon();
    s.shift = e.shiftKey || s.straight;
    const g = s.kind === 'mouse' ? null : e.getPredictedEvents?.()[0]; s.guess = g ? this.#view.pointOn(s.page, g.clientX, g.clientY) : null;
    if (Math.hypot(e.clientX - s.still[0], e.clientY - s.still[1]) > STILL) this.#hold(e.clientX, e.clientY);
    this.#soon();
  }
  #hold(x, y) { const s = this.#s; clearTimeout(s.timer); const still = s.still = [x, y]; if (s.shape || s.form) return; s.timer = setTimeout(() => requestAnimationFrame(() => { /* after a stall, what the pen did meanwhile is heard first */ if (this.#s !== s || s.shift || s.still !== still) return; this.#digest(s); const shape = recognize(pairs(s.pts)); if (shape) { s.shape = shape; shape.held = s.raw.slice(0, 2); this.#soon(); this.dispatchEvent(new CustomEvent('snap', { detail: shape.kind })); } }), HOLD); }
  #shift(on) { on ||= !!this.#s?.straight; if (this.#s?.outline && this.#s.shift !== on) { this.#s.shift = on; this.#soon(); } }
  #soon() { this.#frame ||= requestAnimationFrame(() => { this.#frame = 0; if (this.#s?.rub) { if (later.draw()) { if (this.#s.next.length || this.#s.due.length) this.#soon(); } else this.#rubOut(this.#s); } else if (this.#s?.lasso) { if (this.lasso.draw()) this.#soon(); } else if (this.#s) this.#draw(this.#s); }); }

  // New positions are softened, thinned out, and added to the line.
  #digest(s) {
    const near = STEP / s.scale;
    for (let i = 0; i < s.next.length; i += 4) {
      const x = s.next[i], y = s.next[i + 1], p = s.next[i + 2], t = s.next[i + 3]; let q;
      if (!s.pts.length) { s.x = x; s.y = y; s.p = p; q = answer(s.tool, p, 0, s.press); s.pts.push(x, y, q); s.far.push(0); if (!s.ends.long) s.outline.add(x, y, q); }
      else {
        s.p = soft(s.p, p); s.run += Math.hypot(x - s.raw[0], y - s.raw[1]) * s.scale; const ms = t - s.t; if (ms >= 4) { s.v = pace(s.v, s.run / ms, ms); s.run = 0; s.t = t; } q = answer(s.tool, s.p, s.v, s.press);
        const nx = soft(s.x, x), ny = soft(s.y, y), step = Math.hypot(nx - s.x, ny - s.y);
        if (step >= near) { s.x = nx; s.y = ny; s.pts.push(nx, ny, q); s.far.push(s.far.at(-1) + step); if (!s.ends.long) s.outline.add(nx, ny, q); s.moved += step; }
      }
      s.raw = [x, y, q]; if (s.neat) s.own.push(x, y, q); // as it came: what is softened here for the eye has lost its small corners
    }
    s.next.length = 0;
  }
  #ends(s) { // a clean line or shape, if that is what this stroke is now
    const a = s.pts.slice(0, 2), z = s.raw;
    if (s.form) return form(s.form, a, [z[0], z[1]], s.shift, { unit: 1 / s.scale, width: s.width });
    if (s.shift) return straight(a, [z[0], z[1]]);
    if (!s.shape) return null; const { kind, held: [hx, hy], pts, from, to } = s.shape;
    if (kind === 'line') return straight(a, [z[0], z[1]]); // its end still follows the pen
    // An arrow's point goes on with the pen, and any other shape becomes larger or smaller around its middle.
    const gone = Math.hypot(z[0] - hx, z[1] - hy), least = GROW / s.scale; if (kind === 'arrow') { const k = Math.max(0, gone - least) / (gone || 1); return form('arrow', from, [to[0] + (z[0] - hx) * k, to[1] + (z[1] - hy) * k], false, { unit: 1 / s.scale, width: s.width }); }
    const [l, t, r, b] = s.shape.box ??= pts.reduce(([l, t, r, b], [x, y]) => [Math.min(l, x), Math.min(t, y), Math.max(r, x), Math.max(b, y)], [Infinity, Infinity, -Infinity, -Infinity]), mx = (l + r) / 2, my = (t + b) / 2, was = Math.hypot(hx - mx, hy - my), by = Math.hypot(z[0] - mx, z[1] - my) - was;
    if (Math.abs(by) <= least || was < least) return pts; const k = Math.min(20, Math.max(.08, (was + by - Math.sign(by) * least) / was)); return pts.map(([x, y]) => [mx + (x - mx) * k, my + (y - my) * k]);
  }
  // For a line that ends in a point: what no longer changes joins the outline, the rest is drawn anew each time.
  #taper(s, guess) {
    const { pts, far, ends, outline: o } = s, last = far.length - 1, all = far[last] + Math.hypot(s.raw[0] - s.x, s.raw[1] - s.y); rough.length = 0;
    while (s.laid <= last && all - far[s.laid] >= ends.long) { const i = 3 * s.laid; o.add(pts[i], pts[i + 1], ends.at(pts[i + 2], far[s.laid], all)); s.laid++; }
    for (let n = s.laid; n <= last; n++) rough.push(pts[3 * n], pts[3 * n + 1], ends.at(pts[3 * n + 2], far[n], all));
    if (all > far[last]) rough.push(s.raw[0], s.raw[1], ends.at(s.raw[2], all, all)); if (guess) rough.push(guess[0], guess[1], ends.at(s.raw[2], all, all));
    o.draft(rough);
  }
  #clean(s, points) { let p = 0; for (let i = 2; i < s.pts.length; i += 3) p += s.pts[i]; p = s.press ? p / (s.pts.length / 3) : .5; if (lawOf(s.tool).grain || s.press) p = Math.max(.25, p); return points.flatMap(([x, y]) => [x, y, p]); }

  #draw(s) {
    const from = s.outline.solid - 2, was = s.shown; this.#digest(s);
    const ends = this.#ends(s); let o = s.outline, box;
    if (ends) { // drawn whole: it is only a few corners
      o = this.#line(s); const c = this.#clean(s, ends); for (let i = 0; i < c.length; i += 3) o.add(c[i], c[i + 1], c[i + 2]); o.tail();
      s.shown = { whole: o.box() }; box = join(o.box(), was?.whole ?? s.area);
    } else {
      const guess = s.guess && [...s.guess, s.raw[2]]; s.guess = null;
      if (s.ends.long) this.#taper(s, guess && guess.slice(0, 2));
      else if (s.pts.length > 3 || Math.hypot(s.raw[0] - s.pts[0], s.raw[1] - s.pts[1]) * s.scale > .5) o.tail(s.raw, ...(guess ? [guess] : [])); else o.tail();
      box = was?.whole ? join(o.box(), was.whole) : join(o.box(from), was?.end); s.shown = { end: o.box(o.solid - 2) };
      if (guess) requestAnimationFrame(() => { if (this.#s === s && !s.guess) this.#soon(); }); // take the guess back if the pen has stopped
    }
    box = join(box, s.dirty); s.dirty = null; s.area = join(s.area, box); this.#paint(s, o, box);
  }
  // Clears one small area and fills what belongs there, in one go. The result is exactly what the finished stroke will be.
  #paint(s, o, box) {
    const { g, w, h } = s.glass, [l, t, r, b] = boxThrough(s.m, box), L = Math.max(0, Math.floor(l) - 1), T = Math.max(0, Math.floor(t) - 1), R = Math.min(w, Math.ceil(r) + 1), B = Math.min(h, Math.ceil(b) + 1);
    if (R <= L || B <= T) return;
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.beginPath(); g.rect(L, T, R - L, B - T); g.clip(); g.clearRect(L, T, R - L, B - T);
    g.setTransform(...s.m); if (s.edges) { const [l, t, r, b] = s.edges; g.beginPath(); g.rect(l, t, r - l, b - t); g.clip(); } // ink ends where the page ends
    g.dark = !!this.#notes.page(s.page).dark; fill(g, s, o.pathNear(box), this.#view.least); g.restore();
    s.used = join(s.used, [L, T, R, B]);
  }

  #up(e) {
    this.#ignored.delete(e.pointerId);
    if (e.pointerType === 'pen') this.#hand.at = e.timeStamp;
    if (this.#pan?.id === e.pointerId) { this.#pan.still(); this.#pan = null; this.#desk.classList.remove('grabbing'); return; }
    if (this.#s?.id !== e.pointerId) return;
    if (e.type === 'pointerup') { this.#take(e); if (!this.#s.rub && this.#s.press && !e.pressure) this.#s.next[this.#s.next.length - 2] = this.#s.p; }
    this.finish();
  }
  cancel() { if (!this.#s?.lasso) return false; this.#drop(); return true; }
  // Ends the stroke and keeps it. Also called when anything interrupts, so ink is never lost to a lost window.
  finish() {
    const s = this.#s; if (!s) return this.lasso.finish(); if (s.rub) return this.#rubbed(s);
    if (s.lasso) { this.#s = null; this.lasso.finish(); this.dispatchEvent(new Event('end')); return; }
    clearTimeout(s.timer); this.#digest(s);
    const tap = s.form && Math.hypot(s.raw[0] - s.pts[0], s.raw[1] - s.pts[1]) * s.scale < 6, ends = tap ? tapped(s, this.#view.rotation) : this.#ends(s); this.#s = null;
    if (!ends) { const [x, y] = s.raw; if (s.pts.length === 3 && Math.hypot(x - s.pts[0], y - s.pts[1]) * s.scale < 2) s.pts[2] = Math.max(s.neat && !s.plain ? dotOf(s.tool) : .5, s.pts[2]); else {
      const over = Math.hypot(x - s.x, y - s.y); if (over * s.scale > .3) { s.pts.push(x, y, s.raw[2]); s.far.push(s.far.at(-1) + over); }
      let better = s.pts; try { better = this.#better(s); } catch (e) { console.error('This line is kept as it was drawn:', e); } // whatever goes wrong here, the ink is saved
      if (better !== s.pts && better !== s.own) { s.pts = better; s.far = [0]; for (let i = 3; i < better.length; i += 3) s.far.push(s.far.at(-1) + Math.hypot(better[i] - better[i - 3], better[i + 1] - better[i - 2])); }
      if (s.ends.long) { const all = s.far.at(-1); for (let n = 0; n < s.far.length; n++) s.pts[3 * n + 2] = s.ends.at(s.pts[3 * n + 2], s.far[n], all); }
    } }
    const pts = new Float32Array(ends ? this.#clean(s, ends) : s.pts);
    const made = { id: newId(), page: s.page, ...lookOf(s), z: this.#notes.page(s.page).newZ(), pts }; this.#notes.change([], [made]);
    this.#wipe(s); if (!ends && this.tool === 'pen') this.dispatchEvent(new CustomEvent('wrote', { detail: made })); /* not a ruled line or a shape */ this.dispatchEvent(new Event('end'));
  }
  #better(s) {
    if (!s.neat) return s.pts; const { own, m, scale } = s, arabic = this.#leftward(s), latin = !arabic && m[0] > 0 && m[3] > 0 && Math.abs(m[1]) < .01 * m[0], lean = this.#lean.now;
    if (latin) this.#lean.add(leanOf(own, scale)); const out = neat(own, { scale, amount: s.neat, kind: s.tool, width: s.width, plain: s.plain, arabic, latin, lean }); return out.every(Number.isFinite) ? out : s.pts;
  }
  #leftward({ own, m, scale }) { const n = own.length / 3, k = scale / Math.hypot(m[0], m[1]), x = new Float64Array(n), y = new Float64Array(n); for (let i = 0; i < n; i++) { x[i] = (m[0] * own[3 * i] + m[2] * own[3 * i + 1]) * k; y[i] = (m[1] * own[3 * i] + m[3] * own[3 * i + 1]) * k; } return this.#way.add(x, y, n); }
  #drop() { const s = this.#s; this.#s = null; if (s.rub) { later.soon(); this.#notes.show([...s.made.values()], [...s.gone.values()]); this.#unring(s); } else if (s.lasso) this.lasso.cancel(); else { clearTimeout(s.timer); this.#wipe(s, true); } this.dispatchEvent(new Event('end')); }

  /* Rubbing out. The page changes at once, frame by frame; it is saved, and becomes one step to undo, when the eraser is lifted. */
  #rub(e, kind) {
    const { size, mode } = this.#style('eraser');
    this.#s = { rub: true, id: e.pointerId, kind, began: e.timeStamp, r: size / 2, whole: mode === 'whole', next: [], last: null, gone: new Map(), made: new Map(), trail: new Map(), due: [] };
    if (kind !== 'mouse') { this.#s.glass = this.#ring ??= new Glass(this.#stage, false); this.#ring.lay(this.#view); }
    this.#take(e); this.#soon(); this.dispatchEvent(new Event('start'));
  }
  // Drawn, not an element that is moved: moving one has the browser put all its layers in order again, in every frame.
  #encircle(s) {
    const v = this.#view, d = v.dpr, { glass } = s, [l, t] = v.toStage(v.originX, v.originY); if (Math.round(l * d) !== glass.X || Math.round(t * d) - Math.round(v.over * d) !== glass.Y) { glass.lay(v); s.used = null; } // the page was scrolled
    const { g } = glass, [a, b] = v.toStage(...s.tip), x = a * d - glass.X, y = b * d - glass.Y, r = s.r * d, arc = (r, width, color) => { g.beginPath(); g.arc(x, y, Math.max(.1, r), 0, 7); g.lineWidth = width; g.strokeStyle = color; g.stroke(); };
    glass.wipe(s.used ?? undefined); g.globalAlpha = 1; g.fillStyle = '#ffffff59'; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); arc(r + d / 2, d, '#ffffffb3'); arc(r - .75 * d, 1.5 * d, '#56605c');
    s.used = [x - r, y - r, x + r, y + r].map((n, i) => i < 2 ? Math.floor(n - d) - 1 : Math.ceil(n + d) + 1);
  }
  #unring(s) { if (!s.glass) return; s.glass.wipe(s.used ?? undefined); if (this.tool !== 'eraser') s.glass.remove(); }
  // A crowded spot takes longer than a frame has. What is left waits for the next one, so the page never stops.
  #rubOut(s, until = performance.now() + SHARE) {
    s.half = until - SHARE / 2;
    const v = this.#view, r = s.r / v.scale, pages = new Map(), [x, y] = v.toStage(0, 0), seen = ([X, Y]) => [X - x, Y - y]; // kept as places among the pages, which stay right when they are scrolled
    for (const next of s.next) {
      const from = seen(s.last ?? next), at = seen(next); s.last = next;
      for (const page of new Set([v.pageAt(...from), v.pageAt(...at)])) if (page >= 0) { const q = [...v.pointOn(page, ...from), ...v.pointOn(page, ...at)]; if (pages.has(page)) pages.get(page).push(q); else pages.set(page, [q]); }
    }
    s.next.length = 0; if (s.glass && s.last) this.#encircle(s);
    for (const [page, rubs] of pages) { const all = s.trail.get(page); if (all) all.push(...rubs); else s.trail.set(page, [...rubs]);
      const last = s.due.findLast(d => d.page === page && !d.done); if (last) last.rubs.push(...rubs); else s.due.push({ page, rubs, done: null }); }
    while (s.due.length) { if (!this.#wear(s, s.due[0], r, null, until)) return this.#soon(); s.due.shift(); if (s.due.length && performance.now() > until) return this.#soon(); }
  }
  #wear(s, due, r, only = null, until = Infinity) { // false when there was no time for all of it
    const { page, rubs } = due; let all = true;
    const notes = this.#notes.page(page), out = [], left = []; let area = null, thick = 0; for (const [a, b, c, d] of rubs) area = join(area, [Math.min(a, c) - r, Math.min(b, d) - r, Math.max(a, c) + r, Math.max(b, d) + r]);
    for (const layer of ['mark', 'pen']) for (const k of notes.near(layer, area)) {
      if (only && !only.has(k.id) || due.done?.has(k.id)) continue;
      if (performance.now() > until) { all = false; break; } (due.done ??= new Set()).add(k.id);
      const rest = s.whole ? touches(k, rubs, r) ? [] : null : cut(k, rubs, r, this.#view.scale); if (!rest) continue;
      out.push(k); thick = Math.max(thick, k.width * (lawOf(k.tool).base + lawOf(k.tool).more)); const of = s.made.has(k.id) ? k.of : k.id;
      for (const pts of rest) left.push({ id: newId(), of, page, ...lookOf(k), z: k.z, pts });
    }
    for (const c of notes.covers.values()) if (!only && !due.done?.has(c.id) && struck(c, rubs, r)) { (due.done ??= new Set()).add(c.id); out.push(c); }
    if (!out.length) return all;
    const m = thick + 2; later.on = !only && performance.now() > s.half || until === Infinity && !!later.due.size; this.#notes.show(out, left, s.whole ? undefined : [area[0] - m, area[1] - m, area[2] + m, area[3] + m]); if (later.on) { later.on = false; this.#soon(); }
    for (const k of out) if (!s.made.delete(k.id)) s.gone.set(k.id, k); for (const k of left) { s.made.set(k.id, k); due.done?.add(k.id); } return all;
  }
  // Another tab changed a line that is being rubbed here. Its version counts, and this rub so far is done again on that.
  #meet(s, { gone, come }) {
    const changed = new Set([...gone, ...come].map(k => k.id)), lost = [...s.gone.values()].filter(k => changed.has(k.id)); if (!lost.length) return; // a new version of a line arrives under its old name only
    const ids = new Set(lost.map(k => k.id)), order = new Set(lost.map(k => k.z)), mine = [...s.made.values()].filter(k => ids.has(k.of));
    if (mine.length) this.#notes.show(mine, []); for (const k of mine) s.made.delete(k.id); for (const id of ids) s.gone.delete(id);
    for (const [page, rubs] of s.trail) this.#wear(s, { page, rubs, done: null }, s.r / this.#view.scale, new Set(come.filter(k => k.page === page && order.has(k.z)).map(k => k.id)));
  }
  #rubbed(s) { this.#rubOut(s, Infinity); later.soon(); this.#s = null; this.#unring(s); if (s.gone.size) this.#notes.keep([...s.gone.values()], [...s.made.values()]); this.dispatchEvent(new Event('end')); }

  // The quick canvas can reach the screen a frame before the page does, so its ink stays until the page has surely shown it.
  #wipe(s, now = !s.glass.fast) {
    if (!s.used) return;
    if (now) { s.glass.wipe(s.used); return; }
    const { X, Y } = s.glass;
    requestAnimationFrame(() => requestAnimationFrame(() => { if (s.glass.X !== X || s.glass.Y !== Y) return; s.glass.wipe(s.used); const n = this.#s; if (n?.glass === s.glass && n.outline.n) { n.dirty = n.outline.box(); this.#draw(n); } }));
  }
}
const rough = []; // the part of a line that is drawn anew each frame; one list for all, so no memory is left behind
const pairs = pts => { const out = []; for (let i = 0; i < pts.length; i += 3) out.push([pts[i], pts[i + 1]]); return out; };
