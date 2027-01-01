// The saved ink of one page on screen, on square tiles. A tile exists only where there is ink, so an empty page costs
// nothing, and a change touches only the tiles under it. Whole tiles are drawn by a worker; small changes are drawn here.
import { outlineOf, fillInk, turned, boxThrough } from './shape.js';
import { Flaps } from './cover.js';

export const TILE = 640;     // device pixels
export const leastOf = scale => .9 / scale; // on a sheet without edges no line is thinner than this many of its units, and so never quite invisible
export const HEAVY = 700, FRESH = 500;   // positions; an area with more ink than this is redrawn aside and then swapped in
const LAYERS = ['mark', 'pen']; // highlighter below, pen above

// Canvases that have come off the page, for the next tiles. Making new ones all the time has the browser tidy its memory in the middle of a gesture.
const spare = [], SPARE = 12;
const aside = tile => { if (tile.aside) retire(tile.aside); tile.aside = null; };
function retire(canvas) { canvas.remove(); canvas.owner = null; spare.push(canvas); if (spare.length > SPARE) spare.shift().width = 0; }
function reuse(w, h) { const i = spare.findLastIndex(c => c.width === w && c.height === h); return i < 0 ? null : spare.splice(i, 1)[0]; } // of any size: a whiteboard and the edges of a page have smaller tiles

/* One queue for all pages, nearest to the middle of the screen first */
const work = new Set(); let running = false, lastId = 0;
let turn = 0, spent = 0; // positions drawn on this side for the change under way, over all layers and pages
function pump() {
  if (running) return;
  let first = null; for (const t of work) if (!t.waiting) work.delete(t); else if (!first || t.sheet.distance < first.sheet.distance) first = t;
  if (first) { running = true; first.drawNext().finally(() => { running = false; pump(); }); }
}

// Under an eraser on a crowded page, finding what is left and drawing it are too much for one frame. Then the drawing waits here for the next.
export const later = {
  on: false, due: new Map(),
  add(tiles, tile, px) { const d = this.due.get(tile); if (!d) this.due.set(tile, { tiles, px }); else { const q = d.px; d.px = [Math.min(q[0], px[0]), Math.min(q[1], px[1]), Math.max(q[2], px[2]), Math.max(q[3], px[3])]; } },
  draw() { const { due } = this; if (!due.size) return false; this.due = new Map(); spent = 0; const here = []; for (const [tile, { tiles, px }] of due) tiles.look(tile, px, here); paint(here, HEAVY); return true; },
  soon() { if (this.due.size) requestAnimationFrame(() => this.draw()); },
};
function paint(here, limit) { for (const [tiles, ...a] of here) if (spent > limit) tiles.again(a[0]); else tiles.redraw(...a); }

/* Tiles that have to change on screen in the same moment. They are drawn aside, and shown when the last one is ready. */
export class Swap {
  #left = new Set(); #ready = new Map(); #known = false; #then;
  constructor(then) { this.#then = then; }
  take(tile) { if (tile.swap !== this) tile.swap?.drop(tile); aside(tile); tile.swap = this; this.#ready.delete(tile); this.#left.add(tile); }
  give(tile, show) { this.#left.delete(tile); this.#ready.set(tile, show); this.#check(); }
  drop(tile) { aside(tile); this.#left.delete(tile); this.#ready.delete(tile); if (tile.swap === this) tile.swap = null; this.#check(); }
  close() { this.#known = true; this.#check(); } // that was all of them
  #check() { if (!this.#known || this.#left.size) return; this.#known = false; for (const [tile, show] of this.#ready) { tile.swap = null; show(); } this.#ready.clear(); this.#then(); }
}

/* The tiles of one page at one size */
class Tiles {
  #todo = []; #under = new Set(); #range = ''; #done = null; tiles = new Map(); boxes;
  // With an `anchor`, a tile's number across and down, there is no edge: tiles are counted from the middle to all sides and placed from the anchor.
  constructor(sheet, scale, width, height, anchor = null) {
    Object.assign(this, { sheet, scale, width, height, anchor, dpr: sheet.dpr, least: anchor ? leastOf(scale) : 0 });
    const [w, h] = sheet.size, m = turned(sheet.rotation, w, h);
    this.matrix = m.map(v => v * scale);
    this.boxes = LAYERS.map(l => { const e = document.createElement('div'); e.className = `ink ${l}`; return e; });
  }
  // Asks for everything between these edges, in device pixels, and lets go of what is far away.
  request(l, t, r, b) {
    const least = this.anchor ? -Infinity : 0, c0 = Math.max(least, Math.floor(l / TILE)), c1 = Math.min(Math.ceil(this.width / TILE) - 1, Math.floor(r / TILE)), r0 = Math.max(least, Math.floor(t / TILE)), r1 = Math.min(Math.ceil(this.height / TILE) - 1, Math.floor(b / TILE));
    const range = `${c0},${c1},${r0},${r1}`; if (range === this.#range) return; this.#range = range;
    for (const x of this.tiles.values()) if (x.c < c0 - 1 || x.c > c1 + 1 || x.r < r0 - 1 || x.r > r1 + 1) { this.#free(x); this.tiles.delete(x.key); }
    for (let y = r0; y <= r1; y++) for (let x = c0; x <= c1; x++) for (const layer of LAYERS) {
      const key = `${layer}/${x}/${y}`; if (this.tiles.has(key)) continue;
      this.#want({ key, layer, c: x, r: y, state: 'new', canvas: null });
    }
    this.#start();
  }
  #want(tile) { this.tiles.set(tile.key, tile); if (this.#inkOf(tile, this.#pointsOf(tile)).length) { tile.state = 'todo'; this.#todo.push(tile); } else tile.state = 'empty'; }
  get waiting() { return this.#todo.length; }
  #start() { if (this.#todo.length) { work.add(this); pump(); } else this.#finish(); }
  #finish() { if (this.#todo.length || this.#under.size) return; const f = this.#done; this.#done = null; f?.(); }
  whenDone(f) { this.#done = f; this.#finish(); }
  holds(l, t, r, b) { // edges from 0 to 1
    for (let y = Math.max(0, Math.floor(t * this.height / TILE)); y * TILE < Math.min(1, b) * this.height; y++) for (let x = Math.max(0, Math.floor(l * this.width / TILE)); x * TILE < Math.min(1, r) * this.width; x++) if (!this.tiles.has(`pen/${x}/${y}`)) return false;
    return true;
  }
  covers(l, t, r, b) { for (let y = Math.floor(t / TILE); y * TILE < b; y++) for (let x = Math.floor(l / TILE); x * TILE < r; x++) if (!this.tiles.has(`pen/${x}/${y}`)) return false; return true; } // the same in pixels
  /* Areas: pixels on the page as shown, and points on the unrotated page */
  #pointsOf(tile, [l, t, r, b] = [0, 0, TILE, TILE]) { const s = this.scale, [w, h] = this.sheet.size, back = turned((360 - this.sheet.rotation) % 360, this.sheet.rotation % 180 ? h : w, this.sheet.rotation % 180 ? w : h); return boxThrough(back, [(tile.c * TILE + l) / s, (tile.r * TILE + t) / s, (tile.c * TILE + r) / s, (tile.r * TILE + b) / s]); }
  #inkOf(tile, box) { return this.sheet.notes.near(tile.layer, box); }
  #canvas(tile) {
    const w = Math.min(TILE, this.width - tile.c * TILE), h = Math.min(TILE, this.height - tile.r * TILE); let c = reuse(w, h);
    if (c) c.getContext('2d').reset(); else { c = document.createElement('canvas'); c.width = w; c.height = h; c.addEventListener('contextrestored', e => e.target.owner?.()); } // the graphics chip was reset and lost the picture
    c.owner = () => this.#again(tile);
    if (this.anchor) { const d = this.dpr; Object.assign(c.style, { left: (tile.c - this.anchor[0]) * TILE / d + 'px', top: (tile.r - this.anchor[1]) * TILE / d + 'px', width: TILE / d + 'px', height: TILE / d + 'px', opacity: '' }); }
    else Object.assign(c.style, { left: tile.c * TILE / this.width * 100 + '%', top: tile.r * TILE / this.height * 100 + '%', width: w / this.width * 100 + '%', height: h / this.height * 100 + '%', opacity: '' });
    return c;
  }
  #ready(tile, g) { g.dark = !!this.sheet.notes.dark; const [a, b, c, d, e, f] = this.matrix; g.setTransform(a, b, c, d, e - tile.c * TILE, f - tile.r * TILE); }
  #ink(g, strokes, near) { fillInk(g, strokes, s => near && !s.path && s.pts.length > 900 ? outlineOf(s).pathNear(near) : s.path ??= outlineOf(s).path(), this.least); }
  #show(tile, canvas) { const box = this.boxes[LAYERS.indexOf(tile.layer)]; if (tile.aside === canvas) { tile.aside = null; canvas.style.opacity = ''; } else box.append(canvas); if (tile.canvas) retire(tile.canvas); tile.canvas = canvas; tile.state = 'done'; }
  #free(tile) { tile.swap?.drop(tile); if (tile.canvas) { retire(tile.canvas); tile.canvas = null; } const i = this.#todo.indexOf(tile); if (i >= 0) this.#todo.splice(i, 1); if (this.#under.delete(tile)) this.sheet.notes.painter.send('cancel', { id: tile.id }); tile.state = 'gone'; }
  #again(tile) { if (this.tiles.get(tile.key) !== tile || tile.state === 'todo') return; if (this.#under.has(tile)) { tile.stale = Infinity; return; } tile.state = 'todo'; this.#todo.push(tile); this.#start(); }

  // Has the worker draw the next tile. What changes meanwhile is added on top, or the tile is drawn once more.
  async drawNext() {
    const tile = this.#todo.shift(), { notes } = this.sheet, [a, b, c, d, e, f] = this.matrix; if (!tile) return;
    const x = tile.c * TILE, y = tile.r * TILE, width = Math.min(TILE, this.width - x), height = Math.min(TILE, this.height - y);
    tile.state = 'drawing'; tile.id = ++lastId; tile.stale = 0; tile.late = []; this.#under.add(tile);
    let out = null; try { notes.hand(); out = await notes.painter.call('tile', { id: tile.id, page: notes.page, layer: tile.layer, matrix: [a, b, c, d, e - x, f - y], box: this.#pointsOf(tile), width, height, least: this.least }); } catch (e) { console.error(`Ink of page ${notes.page + 1}: ${e.message}`); }
    if (!this.#under.delete(tile)) { out?.bitmap.close(); return; } // no longer wanted
    const canvas = this.#canvas(tile), g = canvas.getContext('2d');
    if (out) { g.drawImage(out.bitmap, 0, 0); out.bitmap.close(); this.#ready(tile, g); for (const { seq, stroke } of tile.late) if (seq > out.seen && notes.strokes.has(stroke.id)) this.#ink(g, [stroke]); }
    else { this.#ready(tile, g); this.#ink(g, this.#inkOf(tile, this.#pointsOf(tile))); } // the worker failed: slower here, but ink is never missing
    const stale = out && tile.stale > out.seen, { swap } = tile; if (swap) { tile.state = 'done'; if (!stale) { // already on the page, unseen: the graphics chip gets one tile at a time, not all of them in the frame that shows them
      aside(tile); tile.aside = canvas; canvas.style.opacity = 0; this.boxes[LAYERS.indexOf(tile.layer)].append(canvas); swap.give(tile, () => this.#show(tile, canvas)); } } else this.#show(tile, canvas);
    if (stale) this.#again(tile); else this.#finish(); // shown all the same: under a busy eraser it would otherwise never catch up
  }

  #shows(layer, box) { // the tiles that show some of this box, and which part of each
    const [l, t, r, b] = boxThrough(this.matrix, box), out = [];
    for (const tile of this.tiles.values()) {
      const x = tile.c * TILE, y = tile.r * TILE; if (tile.layer !== layer || l >= x + TILE || r <= x || t >= y + TILE || b <= y) continue;
      out.push([tile, [Math.max(0, Math.floor(l - x) - 1), Math.max(0, Math.floor(t - y) - 1), Math.min(TILE, Math.ceil(r - x) + 1), Math.min(TILE, Math.ceil(b - y) + 1)]]);
    }
    return out;
  }
  #cost(ink) { let n = 0; for (const s of ink) n += s.path ? 20 : s.pts.length / 3; return n; }
  work(layer, box) { return this.#shows(layer, box).reduce((n, [tile, px]) => n + this.#cost(this.#inkOf(tile, this.#pointsOf(tile, px))), 0); }
  // Something inside this box changed. A new stroke that lies on top is simply added.
  changed(layer, box, added, seq, swap, limit = HEAVY) {
    const here = []; if (seq !== turn) { turn = seq; spent = 0; }
    for (const [tile, px] of this.#shows(layer, box)) {
      if (swap || tile.swap) {
        if (tile.state === 'drawing') tile.stale = seq; else if (tile.state !== 'todo' && !tile.canvas && !this.#inkOf(tile, this.#pointsOf(tile)).length) continue;
        (swap ?? tile.swap).take(tile); if (tile.state !== 'drawing') this.#again(tile); continue;
      }
      if (tile.state === 'drawing') { if (added) tile.late.push({ seq, stroke: added }); else tile.stale = seq; }
      const waits = tile.state === 'drawing' || tile.state === 'todo'; if (waits && !tile.canvas) continue; // else the old picture is still on show
      if (added) {
        const fresh = !tile.canvas, canvas = tile.canvas ?? this.#canvas(tile), g = canvas.getContext('2d');
        this.#ready(tile, g); this.#ink(g, [added]); if (fresh) this.#show(tile, canvas); continue;
      }
      if (waits) continue;
      if (!tile.canvas) { if (this.#inkOf(tile, this.#pointsOf(tile)).length) this.#again(tile); continue; }
      if (later.on) later.add(this, tile, px); else this.look(tile, px, here);
    }
    paint(here, limit);
  }
  look(tile, px, here) { if (tile.state !== 'done' || !tile.canvas || tile.swap) return; const spot = this.#pointsOf(tile, px), ink = this.#inkOf(tile, spot); spent += this.#cost(ink); here.push([this, tile, px, spot, ink]); } // else the worker is drawing it, and knows
  again(tile) { this.#again(tile); }
  redraw(tile, px, spot, ink) {
    const g = tile.canvas.getContext('2d');
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.beginPath(); g.rect(px[0], px[1], px[2] - px[0], px[3] - px[1]); g.clip(); g.clearRect(px[0], px[1], px[2] - px[0], px[3] - px[1]);
    this.#ready(tile, g); this.#ink(g, ink, spot); g.restore();
  }
  remove() { work.delete(this); this.#done = null; for (const t of this.tiles.values()) this.#free(t); this.tiles.clear(); for (const b of this.boxes) b.remove(); }
}

/* What a page view holds: the tiles on show, and the next size while it is being drawn */
export class InkSheet {
  #now = null; #next = null; #last = null; #el; distance = 0;
  marks = Object.assign(document.createElement('div'), { className: 'marks' }); // all highlighter ink, saved and live, meets the print as one sheet
  constructor(el, notes, size, rotation) {
    this.#el = el; this.notes = notes; this.size = size; this.rotation = rotation;
    notes.sheets.add(this); this.#put(this.marks); this.flaps = new Flaps(el, notes, size, rotation);
    if (!notes.loaded) notes.ready.then(() => { if (this.#last) this.want(...this.#last); });
  }
  // `area` is the part of the page worth having ready, in device pixels at this size.
  want(scale, width, height, area, distance, zooming) {
    this.distance = distance; this.#last = [scale, width, height, area, distance, zooming];
    if (!this.notes.loaded) return;
    const newest = this.#next ?? this.#now;
    if (newest?.scale === scale && newest.width === width) return newest.request(...area);
    // While zooming the old picture is stretched. When it does not reach far enough, the whole page is drawn once, small
    // enough to be quick, and lasts for the rest of the zoom. Drawing it sharp at every step kept the graphics chip busy.
    if (zooming && (this.#next || this.#now?.holds(area[0] / width, area[1] / height, area[2] / width, area[3] / height))) return;
    this.#next?.remove();
    const k = zooming ? Math.min(1, 2 * TILE / width, 2 * TILE / height) : 1, W = Math.round(width * k), H = Math.round(height * k), next = this.#next = new Tiles(this, scale * k, W, H);
    if (zooming) next.request(0, 0, W - 1, H - 1); else next.request(...area);
    next.whenDone(() => { this.#next = null; const old = this.#now; this.#now = next; this.#place(next); old?.remove(); });
  }
  #put(e) { const over = this.#el.querySelector(':scope > .over'); if (over) over.before(e); else this.#el.append(e); }
  #place(set) { const [mark, pen] = set.boxes; this.marks.prepend(mark); this.#put(pen); }
  changed(layer, box, added, seq, swap, limit) { this.#now?.changed(layer, box, added, seq, swap, limit); this.#next?.changed(layer, box, added, seq, null, limit); } // the next set is not on show yet, so it has nothing to swap
  work(...a) { return this.#now?.work(...a) ?? 0; }
  get drawn() { return !!this.#now && !this.#next; }
  remove() { this.flaps.remove(); this.notes.sheets.delete(this); if (!this.notes.sheets.size) this.notes.rest(); this.#now?.remove(); this.#next?.remove(); this.marks.remove(); this.#now = this.#next = this.#last = null; }
}

/* The same for a sheet without edges. Its tiles do not depend on the size of anything, so moving about only asks for more of them. */
const WIDER = 2.5; // while zooming out, what comes into view is drawn once, this much smaller than it is seen then, and lasts until it is seen that small
export class OpenSheet {
  #now = null; #next = null; #last = null; #at = [0, 0, 1]; distance = 0; size = [0, 0]; rotation = 0; dpr = 1;
  marks = Object.assign(document.createElement('div'), { className: 'marks' }); #el;
  constructor(el, notes) { this.#el = el; this.notes = notes; notes.sheets.add(this); el.append(this.marks); if (!notes.loaded) notes.ready.then(() => { if (this.#last) this.want(...this.#last); }); }
  // `scale`: device pixels for each unit. `area` is worth having ready and `seen` is the window, both in device pixels at that size, from the middle of the sheet.
  want(scale, area, seen, zooming) {
    this.#last = [scale, area, seen, zooming]; if (!this.notes.loaded) return;
    const newest = this.#next ?? this.#now; if (newest?.scale === scale) return newest.request(...area);
    if (zooming && (this.#next || this.#now?.covers(...seen.map(v => v * this.#now.scale / scale)))) return;
    let to = scale, all = area; if (zooming) { const [l, t, r, b] = seen, k = to = scale / WIDER, x = (l + r) / 2, y = (t + b) / 2; all = [x * k / scale - (r - l) / 2, y * k / scale - (b - t) / 2, x * k / scale + (r - l) / 2, y * k / scale + (b - t) / 2]; }
    this.#next?.remove(); const next = this.#next = new Tiles(this, to, Infinity, Infinity, [Math.floor((all[0] + all[2]) / 2 / TILE), Math.floor((all[1] + all[3]) / 2 / TILE)]);
    next.request(...all); next.whenDone(() => { this.#next = null; const old = this.#now; this.#now = next; this.#fit(next); this.marks.prepend(next.boxes[0]); this.#el.append(next.boxes[1]); old?.remove(); });
  }
  // The column was laid out anew: `x` and `y` are the unit at its corner, `s` how many CSS pixels a unit has.
  lay(x, y, s, d) { this.dpr = d; this.#at = [x, y, s]; for (const t of [this.#now, this.#next]) if (t) this.#fit(t); }
  #fit({ anchor, scale, boxes, dpr }) { const [x, y, s] = this.#at, k = s * dpr / scale /* tiles from before the screen had another scale still have the size of then */, px = (a, from) => Math.abs(k - 1) < 1e-9 ? Math.round((a * TILE / scale - from) * scale) / dpr : (a * TILE / scale - from) * s; for (const b of boxes) b.style.transform = `translate(${px(anchor[0], x)}px,${px(anchor[1], y)}px)${Math.abs(k - 1) < 1e-9 ? '' : ` scale(${k})`}`; }
  changed(layer, box, added, seq, swap, limit) { this.#now?.changed(layer, box, added, seq, swap, limit); this.#next?.changed(layer, box, added, seq, null, limit); }
  work(...a) { return this.#now?.work(...a) ?? 0; }
  get drawn() { return !!this.#now && !this.#next; }
  remove() { this.notes.sheets.delete(this); if (!this.notes.sheets.size) this.notes.rest(); this.#now?.remove(); this.#next?.remove(); this.marks.remove(); this.#now = this.#next = this.#last = null; }
}
