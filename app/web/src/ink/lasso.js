// Choosing ink and changing it. Ink is chosen by drawing around it or tapping it. While it is moved or resized the page
// shows a picture of it, made beforehand; the ink itself is worked out once, on release. That is one change, so one step to undo.
import { gliding } from '../lib/dom.js';
import { Glass } from './glass.js';
import { fillInk, layerOf, lookOf, join, boxThrough, isThing } from './shape.js';
import { touches } from './erase.js';
import { newId } from './notes.js';
import { Guides } from './guides.js';

const TAP = 5;          // CSS pixels; a shorter line than this is a tap
const REACH = { mouse: 6, pen: 8, touch: 14 };   // how near a tap must be to a line
const CORNER = { mouse: 12, pen: 16, touch: 24 }; // and to a corner of the frame
const PAD = 6, LEAST = 36; // CSS pixels between the ink and its frame, and the smallest frame there is
const SLACK = { mouse: 0, pen: 4, touch: 10 };   // outside the frame, but near enough to move it
const HALF = .5;        // a line is chosen when at least this much of it is inside
const PIXELS = 4e6;     // the picture is never larger; stretched a little it is good enough while it moves
const EDGE = 36;        // CSS pixels from the edge of the window where the page starts to move along
const KEEP = 12;        // points of the ink that always stay on the page
const LINE = '#0b6b57';
const NS = 'http://www.w3.org/2000/svg';

const inverse = ([a, b, c, d, e, f], x, y) => { const k = a * d - b * c; x -= e; y -= f; return [(d * x - c * y) / k, (a * y - b * x) / k]; };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// How much of a line lies inside, looked up in a small filled picture of the loop. Of a thing: how much of its area
function share({ tool, pts }, inside) {
  if (isThing({ tool })) { let hit = 0; for (let i = 0; i < 36; i++) if (inside(pts[0] + (pts[3] - pts[0]) * (i % 6 + .5) / 6, pts[1] + (pts[4] - pts[1]) * (Math.floor(i / 6) + .5) / 6)) hit++; return hit / 36; }
  if (pts.length === 3) return inside(pts[0], pts[1]) ? 1 : 0;
  let all = 0, hit = 0;
  for (let i = 3; i < pts.length; i += 3) {
    const x = pts[i - 3], y = pts[i - 2], dx = pts[i] - x, dy = pts[i + 1] - y, l = Math.hypot(dx, dy), n = Math.max(1, Math.ceil(l / 4));
    for (let j = 0; j < n; j++) { const t = (j + .5) / n; if (inside(x + t * dx, y + t * dy)) hit += l / n; } all += l;
  }
  return all ? hit / all : inside(pts[0], pts[1]) ? 1 : 0;
}

// The frame can lie on the page while all of its ink is beside it, like two dots in opposite corners. Answers what brings the nearest bit back.
function astray(strokes, k, [x, y], w, h) {
  let least = Infinity, by = [0, 0];
  for (const { pts } of strokes) for (let i = 0; i < pts.length; i += 3) {
    const j = i ? i - 3 : 0, ax = pts[j] * k + x, ay = pts[j + 1] * k + y, dx = pts[i] * k + x - ax, dy = pts[i + 1] * k + y - ay, n = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 4));
    for (let m = 1; m <= n; m++) {
      const X = ax + dx * m / n, Y = ay + dy * m / n; if (X >= 0 && X <= w && Y >= 0 && Y <= h) return [0, 0];
      const u = clamp(X, KEEP, w - KEEP) - X, v = clamp(Y, KEEP, h - KEEP) - Y; if (u * u + v * v < least) { least = u * u + v * v; by = [u, v]; }
    }
  }
  return by;
}

export class Lasso extends EventTarget {
  #desk; #stage; #view; #notes; #glass = null; #still = null;
  #g = null;                       // the gesture under way: loop, move, size, or keys
  #frame; #corners; #sized = [0, 0]; // the dashed frame on the page, and its size: written only when it changes, or it is painted anew in every frame of a move
  #pic = null; #landing = null;    // the picture of the ink, and the wait until the page itself shows released ink
  #guides; #mine = false; #on = false; #warmed = false; #later = 0;
  page = -1; strokes = []; #box = null;

  constructor({ desk, stage, viewport, notes }) {
    super(); this.#guides = new Guides(this, stage, viewport, notes); this.#desk = desk; this.#stage = stage; this.#view = viewport; this.#notes = notes;
    const f = this.#frame = document.createElement('div'), svg = document.createElementNS(NS, 'svg'); f.className = 'picked'; gliding(f); svg.append(document.createElementNS(NS, 'rect')); f.append(svg);
    this.#corners = ['nw', 'ne', 'sw', 'se'].map(c => { const i = document.createElement('i'); i.className = c; f.append(i); return i; });
    viewport.addEventListener('zoomed', () => { if (!viewport.zooming) { this.#place(); this.#soon(); } this.#tell(); });
    notes.addEventListener('changed', () => this.#follow());
    notes.addEventListener('absorbed', e => this.#yield(e.detail));
    notes.addEventListener('opened', () => { this.#g = null; this.#choose(-1, []); });
  }
  get any() { return this.strokes.length > 0; }
  get busy() { return !!this.#g || !!this.#landing || this.#view.zooming; }
  get seen() { const [l, t, r, b] = this.rect; const { originX: x, originY: y, size: [w, h] } = this.#view; return this.any && b > y && t < y + h && r > x && l < x + w; } // keys must not change ink that is out of sight
  // The frame on the screen, for what is shown beside it
  get rect() { const [l, t, r, b] = this.#shown(), [x, y] = this.#view.toStage(0, 0); return [l - x, t - y, r - x, b - y]; }
  get plain() { return this.#plain(); }
  get tied() { const [first, ...rest] = this.strokes; return !!first?.tie && rest.every(s => s.tie === first.tie); }
  tie(on) {
    this.finish(); if (!this.any) return; const { page } = this, name = on ? newId() : undefined, now = this.strokes.map(({ of, path, tie, ...s }) => on ? { ...s, tie: name } : s);
    this.#mine = true; this.#notes.change(this.strokes, now); this.#mine = false; this.#choose(page, now);
  }
  // With everything that is tied to it
  #whole(page, picked) {
    const names = new Set(picked.map(s => s.tie).filter(Boolean)); if (!names.size) return picked; const p = this.#notes.page(page), has = new Set(picked);
    return [...picked, ...[...p.things.values(), ...p.strokes.values()].filter(s => names.has(s.tie) && !has.has(s))];
  }
  open() { this.#on = true; this.rest(); }
  close() { this.finish(); this.#on = false; this.clear(); this.#glass?.remove(); }
  rest() { if (!this.#on || !this.#view.count || this.#view.zooming) return; this.#warm(); if (!this.#g) (this.#glass ??= new Glass(this.#stage, false)).lay(this.#view); this.#soon(); this.#tell(); }
  clear() { this.finish(); if (this.any) this.#choose(-1, []); }
  all(page = this.#view.page) { this.finish(); const { strokes, things } = this.#notes.page(page); this.#choose(page, [...things.values(), ...strokes.values()]); }
  pick(page, strokes) { this.finish(); this.#choose(page, strokes); }
  // The first dashed frame on a new computer makes the graphics chip prepare for a fifth of a second. Better when the tool is taken than when ink is let go.
  #warm() {
    if (this.#warmed || this.any) return; this.#warmed = true; this.#sized = [0, 0]; const f = this.#frame, [x, y] = this.#view.look(); f.style.cssText = `opacity:.01;width:90px;height:60px;transform:translate(${x + 40}px,${y + 40}px)`; this.#stage.append(f);
    requestAnimationFrame(() => requestAnimationFrame(() => { f.style.opacity = ''; if (!this.any) f.remove(); }));
  }
  #tell() { this.dispatchEvent(new Event('changed')); }

  /* What is chosen */
  #choose(page, strokes) {
    this.page = strokes.length ? page : -1; this.strokes = strokes; this.#box = strokes.reduce((b, s) => join(b, s.box), null);
    if (!this.any) { this.#drop(this.#pic); this.#pic = null; } this.#place(); this.#soon(); this.#tell();
  }
  // Undo, the eraser end of the pen, or another tab changed the page. What is still there stays chosen.
  #follow() {
    if (this.#mine || this.#g?.lifted || !this.any) return;
    const page = this.#notes.page(this.page), now = this.strokes.map(s => page.find(s.id)).filter(Boolean);
    if (now.length === this.strokes.length && now.every((s, i) => s === this.strokes[i])) return;
    const g = this.#g?.kind === 'loop' ? null : this.#g; if (g && !now.length) { clearTimeout(g.timer); this.#g = null; } this.#choose(this.page, now); if (g && now.length) this.#lift(g);
  }
  // Another tab changed some of the ink that is off the page in this moment. Its version counts, so that ink is let go, and the rest is taken up again.
  #yield({ gone, come }) {
    if (!this.#g?.lifted) return;
    const ids = new Set([...gone, ...come].map(s => s.id)), left = this.strokes.filter(s => !ids.has(s.id)); if (left.length === this.strokes.length) return;
    const g = this.#g; g.lifted = false; this.#land([], left, g.pic); if (!left.length) { clearTimeout(g.timer); this.#g = null; } this.#choose(this.page, left); if (left.length) this.#lift(g);
  }

  /* The frame, in CSS pixels on the column of pages */
  #plain() { return boxThrough(this.#view.matrixOf(this.page), this.#box); }
  #shown() {
    if (!this.any) return [0, 0, 0, 0];
    const { k = 1, x = 0, y = 0 } = this.#g ?? {}, [l, t, r, b] = this.#plain().map((v, i) => v * k + (i % 2 ? y : x)), w = Math.max(PAD, (LEAST - r + l) / 2), h = Math.max(PAD, (LEAST - b + t) / 2); return [l - w, t - h, r + w, b + h];
  }
  #place() {
    const f = this.#frame; if (!this.any) { f.remove(); return; }
    const [l, t, r, b] = this.#shown(), w = r - l, h = b - t; let sx = w / this.#sized[0], sy = h / this.#sized[1];
    // Painting the dashes anew in every frame of a resize is slow, so the frame is stretched, and painted again only when that would show.
    if (this.#g?.kind === 'size' && !f.classList.contains('stretch')) { f.classList.add('stretch'); this.#still = gliding(...this.#corners); } const loose = f.classList.contains('stretch') && (this.#g?.kind === 'size' || this.#landing);
    if (!loose) { f.classList.remove('stretch'); this.#still?.(); } if (!(loose ? sx > .8 && sx < 1.25 && sy > .8 && sy < 1.25 : Math.abs(w - this.#sized[0]) <= .02 && Math.abs(h - this.#sized[1]) <= .02)) { this.#sized = [w, h]; sx = sy = 1; f.style.width = w + 'px'; f.style.height = h + 'px'; } else if (!loose) sx = sy = 1;
    f.style.transform = `translate(${l}px,${t}px) scale(${sx},${sy})`; for (const c of this.#corners) c.style.transform = sx === 1 && sy === 1 ? '' : `scale(${1 / sx},${1 / sy})`; if (!f.isConnected) this.#stage.append(f);
  }

  /* The picture. Made a moment after ink is chosen, so it is there when the hand comes back to move it. */
  #soon() { clearTimeout(this.#later); this.#later = setTimeout(() => this.#prepare(), 120); }
  #prepare() {
    clearTimeout(this.#later);
    if (!this.any || !this.#on || this.#view.zooming || this.#g?.lifted) return;
    const m = this.#view.matrixOf(this.page), d = this.#view.dpr, key = m.join(), was = this.#pic; if (was?.strokes === this.strokes && was.key === key) return;
    this.#drop(was); const [l, t, r, b] = this.#plain().map((v, i) => i < 2 ? Math.floor(v * d) - 1 : Math.ceil(v * d) + 1), k = Math.min(1, Math.sqrt(PIXELS / ((r - l) * (b - t)))), width = Math.max(1, Math.round((r - l) * k)), height = Math.max(1, Math.round((b - t) * k));
    const pic = this.#pic = { strokes: this.strokes, key, left: l / d, top: t / d, layers: [], ready: null }, matrix = m.map((v, i) => (v * d - (i === 4 ? l : i === 5 ? t : 0)) * k), notes = this.#notes.page(this.page);
    pic.ready = (async () => {
      const layers = ['mark', 'pen'].map(layer => [layer, pic.strokes.filter(s => !isThing(s) && layerOf(s.tool) === layer)]).filter(([, list]) => list.length); let out = null;
      try { notes.hand(); out = await notes.painter.call('picture', { page: notes.page, matrix, width, height, lists: layers.map(([, list]) => list.map(s => s.id)), least: this.#view.least }); } catch (e) { console.error(`Picture of the chosen ink: ${e.message}`); }
      if (pic.gone) { for (const o of out ?? []) o.close(); return; }
      const things = pic.strokes.filter(isThing); if (things.length) { const c = this.likeness?.(things, pic.left, pic.top); if (c) { c.className = 'lifted things'; gliding(c); pic.layers.push(c); } } // below the ink, as on the board
      for (const [i, [layer, list]] of layers.entries()) {
        const c = document.createElement('canvas'), g = (c.width = width, c.height = height, c.getContext('2d')); c.className = `lifted ${layer}`; gliding(c); c.addEventListener('contextrestored', () => { if (pic !== this.#pic || this.#g?.lifted) return; this.#pic = null; this.#drop(pic); this.#soon(); }); c.style.width = (r - l) / d + 'px'; c.style.height = (b - t) / d + 'px';
        if (out?.[i]) { g.drawImage(out[i], 0, 0); out[i].close(); } else { g.dark = !!notes.dark; g.setTransform(...matrix); fillInk(g, [...list].sort((a, b) => a.z - b.z), undefined, this.#view.least); }
        pic.layers.push(c);
      }
    })();
  }
  #carry(pic, { k = 1, x = 0, y = 0 }) { for (const c of pic.layers) c.style.transform = `translate(${pic.left * k + x}px,${pic.top * k + y}px) scale(${k})`; }
  #hide(pic) { for (const c of pic?.layers ?? []) c.remove(); if (pic && pic !== this.#pic) this.#drop(pic); }
  #drop(pic) { if (!pic || pic.layers.some(c => c.isConnected)) return; pic.gone = true; for (const c of pic.layers) c.width = 0; } // one still on show is dropped when it is hidden
  #show(before, after, then) { this.#mine = true; this.#notes.show(before, after, undefined, then); this.#mine = false; }
  // Takes the ink off the page and shows the picture in its place, both in the same moment.
  async #lift(g) {
    this.#prepare(); const pic = this.#pic; if (pic?.strokes !== this.strokes) return; await Promise.all([pic.ready, this.#landing]); if (this.#g !== g || this.#pic !== pic || g.lifted) return;
    g.lifted = true; g.pic = pic; this.#show(this.strokes, [], () => { if (this.#g !== g) return; this.#carry(pic, g); this.#frame.before(...pic.layers); });
  }

  // What of the frame lies here: a corner (0 to 3), the ink (-1), or nothing (null)
  #under([x, y], kind) {
    if (!this.any) return null; const [l, t, r, b] = this.#shown(), inside = x >= l && x <= r && y >= t && y <= b, reach = inside ? Math.min(CORNER[kind] ?? 12, (r - l) / 4, (b - t) / 4) : CORNER[kind] ?? 12, near = SLACK[kind] ?? 0;
    const corner = [[l, t], [r, t], [l, b], [r, b]].findIndex(q => Math.hypot(x - q[0], y - q[1]) <= reach); return corner >= 0 ? corner : x >= l - near && x <= r + near && y >= t - near && y <= b + near ? -1 : null;
  }
  holds(clientX, clientY, kind) { return this.#under(this.#view.toStage(clientX, clientY), kind) !== null; }

  /* One gesture. The writer decides who may draw and calls these. */
  down(clientX, clientY, kind) {
    this.finish(); const at = this.#view.toStage(clientX, clientY), g = this.#g = { kind: 'loop', from: at, to: at, client: [clientX, clientY], start: [clientX, clientY], pointer: kind, far: 0 };
    const corner = this.#under(at, kind); if (corner !== null) {
      if (corner >= 0) { const [L, T, R, B] = this.#plain(), k = Math.max(1, (LEAST - 2 * PAD) / Math.max(R - L, B - T)); Object.assign(g, { kind: 'size', still: [corner % 2 ? L : R, corner > 1 ? T : B], side: [corner % 2 ? R - L : L - R, corner > 1 ? B - T : T - B].map(v => v * k) }); } // a dot grows with its frame, not ten times faster
      else g.kind = 'move'; this.#lift(g); this.#tell(); return;
    }
    g.path = [at]; g.drawn = 1; g.dash = 0; (this.#glass ??= new Glass(this.#stage, false)).lay(this.#view); this.#tell();
  }
  to(clientX, clientY) {
    const g = this.#g; if (!g) return; const at = this.#view.toStage(clientX, clientY), last = g.path?.at(-1);
    g.client = [clientX, clientY]; g.to = at; g.far = Math.max(g.far, Math.hypot(at[0] - g.from[0], at[1] - g.from[1])); if (last && Math.hypot(at[0] - last[0], at[1] - last[1]) >= 1.5) g.path.push(at);
  }
  // Once a frame. Answers true when it wants another one, because the page is moving along.
  draw() {
    const g = this.#g; if (!g) return false; if (g.kind === 'loop') { this.#trace(g); return false; }
    g.to = this.#view.toStage(...g.client); if (g.far < 3) return false; this.#reckon(g); if (g.lifted) this.#carry(g.pic, g); this.#place();
    if (g.kind !== 'move') return false;
    const [w, h] = this.#view.size, near = (at, from, all) => { const by = at < EDGE ? at - EDGE : at > all - EDGE ? at - all + EDGE : 0; return by * from > 0 ? clamp(by / 2, -18, 18) : 0; }; // only when the hand goes that way
    const by = near(g.client[1] - this.#view.originY, g.client[1] - g.start[1], h), aside = this.#view.edges(this.page) ? 0 : near(g.client[0] - this.#view.originX, g.client[0] - g.start[0], w); if (!by && !aside) return false;
    this.#view.pan(aside, by); return true;
  }
  // Where the ink is now, as p * k + [x, y] on the column of pages. Whole device pixels, so the picture stays sharp and nothing moves on release.
  #reckon(g) {
    const d = this.#view.dpr; let dx = g.to[0] - g.from[0], dy = g.to[1] - g.from[1];
    if (g.kind === 'move') { g.k = 1; [dx, dy] = this.#guides.move(g, dx, dy); g.x = Math.round(dx * d) / d; g.y = Math.round(dy * d) / d; return; }
    const [w, h] = g.side, long = w * w + h * h, least = Math.min(1, 10 / Math.max(Math.abs(w), Math.abs(h), 1)); g.k = clamp(1 + (dx * w + dy * h) / (long || 1), least, 20); g.x = g.still[0] * (1 - g.k); g.y = g.still[1] * (1 - g.k);
  }
  #trace(g) {
    if (g.path.length <= g.drawn) return; const { g: c, X, Y } = this.#glass, d = this.#view.dpr, px = ([x, y]) => [x * d - X, y * d - Y];
    c.setTransform(1, 0, 0, 1, 0, 0); c.strokeStyle = LINE; c.lineWidth = 1.5 * d; c.lineCap = 'butt'; c.lineJoin = 'round'; c.setLineDash([6 * d, 4 * d]); c.lineDashOffset = g.dash;
    c.beginPath(); let at = px(g.path[g.drawn - 1]); c.moveTo(...at); for (; g.drawn < g.path.length; g.drawn++) { const to = px(g.path[g.drawn]); c.lineTo(...to); g.dash += Math.hypot(to[0] - at[0], to[1] - at[1]); at = to; } c.stroke();
  }
  finish() {
    const g = this.#g; if (!g) return; clearTimeout(g.timer);
    if (g.kind === 'loop') { this.#g = null; this.#glass.wipe(); if (g.far < TAP) this.#tap(g); else this.#around(g.path); return; }
    if (g.kind !== 'keys') { if (g.far < 3) return this.cancel(); g.to = this.#view.toStage(...g.client); this.#reckon(g); }
    this.#release(g);
  }
  cancel() {
    const g = this.#g; if (!g) return; clearTimeout(g.timer); this.#g = null; this.#guides.done();
    if (g.kind === 'loop') this.#glass.wipe(); else if (g.lifted) this.#land([], this.strokes, g.pic); this.#place(); this.#tell();
  }
  // Puts ink on the page, and takes the picture away when the page shows it.
  #land(before, after, pic) { let there; const landing = this.#landing = new Promise(r => { there = r; }); this.#show(before, after, () => { this.#hide(pic); if (this.#landing === landing) { this.#landing = null; this.#tell(); setTimeout(() => this.#place(), 60); } there(); }); } // what is shown beside the ink comes a moment later, not in the same frame

  /* Choosing */
  #tap(g) {
    const page = this.#view.pageAt(...g.client); if (page < 0) return this.clear();
    const [x, y] = this.#view.pointOn(page, ...g.client), r = (REACH[g.pointer] ?? 6) / this.#view.scale, notes = this.#notes.page(page);
    for (const layer of ['pen', 'mark']) for (const near of [r / 4, r]) { const hit = notes.near(layer, [x - r, y - r, x + r, y + r]).findLast(s => touches(s, [[x, y, x, y]], near)); if (hit) return this.#choose(page, this.#whole(page, [hit])); }
    const thing = [...notes.things.values()].filter(({ box: [l, t, R, b] }) => x > l && x < R && y > t && y < b).sort((a, b) => a.z - b.z).at(-1); if (thing) return this.#choose(page, this.#whole(page, [thing]));
    this.clear();
  }
  // The page with the most ink inside the loop counts, so it may start or end beside the page.
  #around(path) {
    const v = this.#view, box = path.reduce((b, [x, y]) => join(b, [x, y, x, y]), null); let best = [], on = -1;
    for (let page = Math.max(0, v.first - 1); page <= Math.min(v.count - 1, v.last + 1); page++) {
      const f = v.frameOf(page); if (v.edges(page) && (f.top > box[3] || f.top + f.height < box[1])) continue;
      const m = v.matrixOf(page), loop = path.map(p => inverse(m, ...p)), [l, t, r, b] = loop.reduce((b, [x, y]) => join(b, [x, y, x, y]), null), k = Math.min(2, 600 / Math.max(r - l, b - t, 1)), w = Math.ceil((r - l) * k) + 2, h = Math.ceil((b - t) * k) + 2;
      const g = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true }); g.beginPath(); for (const [x, y] of loop) g.lineTo((x - l) * k + 1, (y - t) * k + 1); g.fill();
      const mask = g.getImageData(0, 0, w, h).data, inside = (x, y) => { const X = Math.floor((x - l) * k + 1), Y = Math.floor((y - t) * k + 1); return X >= 0 && Y >= 0 && X < w && Y < h && mask[4 * (Y * w + X) + 3] > 127; };
      const notes = this.#notes.page(page), hits = [...notes.things.values(), ...['mark', 'pen'].flatMap(layer => notes.near(layer, [l, t, r, b]))].filter(s => share(s, inside) >= HALF); if (hits.length > best.length) { best = hits; on = page; }
    }
    if (best.length || this.any) this.#choose(on, this.#whole(on, best)); else this.#tell();
  }

  /* Changing. Each is one step to undo. */
  #change(before, after, page = this.page) { this.#mine = true; this.#notes.change(before, after); this.#mine = false; this.#choose(page, after); }
  #release(g) {
    this.#guides.done();
    const v = this.#view, { k = 1, x = 0, y = 0 } = g, before = this.strokes, over = g.kind === 'move' ? v.pageAt(...g.client) : -1, page = over < 0 ? this.page : over;
    const zero = v.matrixOf(this.page), off = inverse(v.matrixOf(page), zero[4] * k + x, zero[5] * k + y), [l, t, r, b] = this.#box.map((n, i) => n * k + off[i % 2]), edges = v.edges(page);
    const [ox, oy] = off; if (edges) { const [, , w, h] = edges; off[0] += clamp(0, Math.min(KEEP, r - l) - r, w - Math.min(KEEP, r - l) - l); off[1] += clamp(0, Math.min(KEEP, b - t) - b, h - Math.min(KEEP, b - t) - t); // never lost beside the page
      astray(before, k, off, w, h).forEach((n, i) => off[i] += n); }
    const after = before.map(s => { const { id, width, z, pts } = s, p = new Float32Array(pts.length); for (let i = 0; i < p.length; i += 3) { p[i] = pts[i] * k + off[0]; p[i + 1] = pts[i + 1] * k + off[1]; p[i + 2] = pts[i + 2]; } return { id, page, ...lookOf(s), width: width * k, ...(s.size && { size: s.size * k }), z, pts: p }; });
    const pic = this.#pic; if (k === 1 && pic?.strokes === before && ox === off[0] && oy === off[1]) { pic.strokes = after; pic.left += x; pic.top += y; pic.key = v.matrixOf(page).join(); } // moved ink still looks the same
    this.#g = null; this.#land(before, after, g.lifted ? g.pic : null); this.#notes.keep(before, after); this.#choose(page, after);
  }
  recolor(kind, color) { // pen and highlighter ink have colours of their own
    this.finish(); const is = s => layerOf(s.tool) === layerOf(kind) && s.tool !== 'picture' && s.color !== color, before = this.strokes.filter(is); if (!before.length) return;
    const now = new Map(before.map(({ of, path, ...s }) => [s.id, { ...s, color }])), all = this.strokes.map(s => now.get(s.id) ?? s); this.#mine = true; this.#notes.change(before, [...now.values()]); this.#mine = false; this.#choose(this.page, all);
  }
  duplicate() {
    this.finish(); if (!this.any) return; const m = this.#view.matrixOf(this.page), zero = inverse(m, 0, 0), step = inverse(m, 16, 16).map((v, i) => v - zero[i]), edges = this.#view.edges(this.page), [l, t, r, b] = this.#box, order = new Map(), names = new Map(), page = this.#notes.page(this.page);
    if (edges) { const [, , w, h] = edges; if (r + step[0] > w || l + step[0] < 0) step[0] *= -1; if (b + step[1] > h || t + step[1] < 0) step[1] *= -1; }
    for (const z of [...new Set(this.strokes.map(s => s.z))].sort((a, b) => a - b)) order.set(z, page.newZ()); // on top, and among themselves as before
    this.#change([], this.strokes.map(s => ({ id: newId(), page: s.page, ...lookOf(s), ...(s.tie && { tie: names.get(s.tie) ?? names.set(s.tie, newId()).get(s.tie) }), z: order.get(s.z), pts: s.pts.map((v, i) => i % 3 === 2 ? v : v + step[i % 3]) })));
  }
  remove() { this.finish(); if (this.any) this.#change(this.strokes, []); }
  // From the keyboard. A run of key presses is one change, made when the keys have been still for a moment.
  nudge(dx, dy, by = 1) {
    if (this.#g && this.#g.kind !== 'keys') return; /* it is in the hand */
    if (!this.any) return; if (this.#g && this.#g.kind !== 'keys') this.finish(); this.#view.hold();
    const g = this.#g ??= { kind: 'keys', k: 1, x: 0, y: 0 }; if (!g.timer) { this.#lift(g); this.#tell(); }
    const d = this.#view.dpr; [dx, dy] = [dx, dy].map(v => Math.sign(v) * Math.max(v ? 1 : 0, Math.round(Math.abs(v) * d)) / d); // whole device pixels
    if (by !== 1) { const [l, t, r, b] = this.#plain(), k = clamp(g.k * by, .05, 20), cx = (l + r) / 2, cy = (t + b) / 2; g.x += cx * (g.k - k); g.y += cy * (g.k - k); g.k = k; } g.x += dx; g.y += dy;
    if (g.lifted) this.#carry(g.pic, g); this.#place(); clearTimeout(g.timer); g.timer = setTimeout(() => { if (this.#g === g) this.finish(); }, 500);
  }
}
