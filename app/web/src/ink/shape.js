// The form of a stroke: from pen positions to one outline that is filled in a single go, so see-through ink never
// darkens where it crosses itself. The live stroke and the saved one use this same code, so nothing jumps on pen lift.
// All numbers are PDF points on the unrotated page, from its top left corner.
import { lawOf } from './kinds.js';
import { grain, levelOf } from './grain.js';
const FINE = .05;    // how far the drawn curve may stray from the true one
const CHUNK = 32;    // corners per bounding box, to find the part of a long stroke that touches a small area

export const layerOf = tool => tool === 'highlighter' || tool === 'note' ? 'mark' : 'pen'; // a note has the colours of highlighters
// What is kept of a stroke besides its place: `nib` is the angle of a broad edge on the page, in degrees, and only the pen that has one keeps it.
// A thing on the whiteboard (a picture, typed words, a note) has a few more: the size of its letters, its words, which picture it is, and the page of the PDF it came from.
const MORE = ['nib', 'size', 'text', 'pic', 'from', 'tie'];
export const lookOf = s => { const { tool, color, width, opacity } = s, out = { tool, color, width, opacity }; for (const k of MORE) if (s[k] !== undefined) out[k] = s[k]; return out; };
// Things are kept, undone and taken along as strokes are, but they are no ink. Their `pts` are two opposite corners.
export const isThing = ({ tool }) => tool === 'picture' || tool === 'text' || tool === 'note';

// Brave draws small shapes by way of one shared picture on the graphics chip, and on some chips it mixes them up: a word shows a
// piece of another one, or a hole. A speck far away from the line makes a shape large, and large ones are drawn on their own.
const AWAY = -16000, begun = (x, y) => { const p = new Path2D(); p.rect(x + AWAY, y + AWAY, 1, 1); return p; };
export const bare = () => new Path2D(); // for a picture that is not drawn by the graphics chip, and can be so large that the speck would be in it

export class Outline {
  #v = new Float32Array(192); #boxes = [];
  n = 0; #solid = 0;                       // corners, and how many of them no longer change
  #count = 0; #px = 0; #py = 0; #ph = 0; #mx = 0; #my = 0; #mh = 0;
  constructor(tool, width, nib = 0) {
    const law = lawOf(tool), a = nib * Math.PI / 180; this.flat = !!law.flat; this.grain = !!law.grain; this.half = width / 2; this.base = law.base; this.more = law.more;
    this.thin = law.thin ?? 0; this.turn = a; this.ex = Math.cos(a) * (1 - this.thin); this.ey = Math.sin(a) * (1 - this.thin);
  }

  get solid() { return this.#solid; }
  // Half pressure gives the chosen thickness, so a mouse draws exactly that.
  #h(p) { return this.half * (this.base + this.more * p); }
  #push(x, y, h) {
    if (3 * this.n + 3 > this.#v.length) { const v = new Float32Array(this.#v.length * 2); v.set(this.#v); this.#v = v; }
    this.#v[3 * this.n] = x; this.#v[3 * this.n + 1] = y; this.#v[3 * this.n + 2] = h;
    const c = this.n++ / CHUNK | 0, r = h * 1.15, b = this.#boxes[c];
    if (!b) this.#boxes[c] = this.box(this.n - 2, this.n); // with the corner before, or the piece between two boxes would be in neither
    else { if (x - r < b[0]) b[0] = x - r; if (y - r < b[1]) b[1] = y - r; if (x + r > b[2]) b[2] = x + r; if (y + r > b[3]) b[3] = y + r; }
  }
  #far(x, y) { const i = 3 * (this.n - 1), v = this.#v; return !this.n || Math.abs(v[i] - x) + Math.abs(v[i + 1] - y) > 1e-3; }
  // Each pen position bends the line between the middles of its neighbours. Two equal positions make a sharp corner.
  add(x, y, p) { this.#cut(); this.#bend(x, y, this.#h(p)); this.#solid = this.n; }
  // The same for positions that will change yet: they are drawn as they would be, and forgotten before the next one is added.
  draft(list) {
    this.#cut(); const was = [this.#count, this.#px, this.#py, this.#ph, this.#mx, this.#my, this.#mh];
    for (let i = 0; i < list.length; i += 3) this.#bend(list[i], list[i + 1], this.#h(list[i + 2]));
    if (this.#count > 1 && this.#far(this.#px, this.#py)) this.#push(this.#px, this.#py, this.#ph);
    [this.#count, this.#px, this.#py, this.#ph, this.#mx, this.#my, this.#mh] = was;
  }
  #bend(x, y, h) {
    if (!this.#count++) { this.#push(x, y, h); this.#mx = x; this.#my = y; this.#mh = h; }
    else {
      const ax = this.#mx, ay = this.#my, ah = this.#mh, bx = this.#px, by = this.#py, bh = this.#ph, cx = (bx + x) / 2, cy = (by + y) / 2, ch = (bh + h) / 2;
      const k = Math.min(16, Math.max(1, Math.ceil(Math.sqrt(Math.hypot(ax - 2 * bx + cx, ay - 2 * by + cy) / 4 / FINE))));
      for (let j = 1; j <= k; j++) { const t = j / k, u = 1 - t, X = u * u * ax + 2 * u * t * bx + t * t * cx, Y = u * u * ay + 2 * u * t * by + t * t * cy; if (this.#far(X, Y)) this.#push(X, Y, u * u * ah + 2 * u * t * bh + t * t * ch); }
      this.#mx = cx; this.#my = cy; this.#mh = ch;
    }
    this.#px = x; this.#py = y; this.#ph = h;
  }
  // The end of the line, up to the nib. It is replaced when the next position arrives.
  tail(...points) {
    this.#cut();
    if (this.#count > 1 && this.#far(this.#px, this.#py)) this.#push(this.#px, this.#py, this.#ph);
    for (const [x, y, p] of points) if (this.#far(x, y)) this.#push(x, y, this.#h(p));
  }
  #cut() { // forget the tail
    if (this.n === this.#solid) return;
    this.n = this.#solid;
    const c = Math.floor(Math.max(0, this.n - 1) / CHUNK); this.#boxes.length = c + 1; this.#boxes[c] = this.box(c * CHUNK - 1, this.n);
  }
  box(from = 0, to = this.n) {
    const v = this.#v; let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    for (let i = Math.max(0, from); i < to; i++) { const x = v[3 * i], y = v[3 * i + 1], h = v[3 * i + 2] * 1.15; if (x - h < l) l = x - h; if (y - h < t) t = y - h; if (x + h > r) r = x + h; if (y + h > b) b = y + h; }
    return [l, t, r, b];
  }
  // One path to fill, or for a pencil a list of them, one for each darkness.
  // `make` gives something else to draw on, for a file that wants the lines and not the pixels.
  path(make = begun) { const p = this.grain ? [] : make(this.#v[0], this.#v[1]); if (this.n) this.#lay(p, 0, this.n - 1, make); return p; }
  // Only the parts near an area. Two corners more on each side keep the joins the same as in the whole outline.
  pathNear([l, t, r, b]) {
    const p = this.grain ? [] : begun(this.#v[0], this.#v[1]); let from = -1, to = -1;
    for (let c = 0; c < this.#boxes.length; c++) {
      const q = this.#boxes[c]; if (q[0] > r || q[2] < l || q[1] > b || q[3] < t) continue;
      const s = Math.max(0, c * CHUNK - 2), e = Math.min(this.n - 1, c * CHUNK + CHUNK + 1);
      if (from >= 0 && s <= to) to = e; else { if (from >= 0) this.#lay(p, from, to); from = s; to = e; }
    }
    if (from >= 0) this.#lay(p, from, to);
    return p;
  }
  #lay(p, a, b, make = begun) {
    if (!this.grain) return this.#trace(p, a, b);
    const v = this.#v, dark = i => levelOf((v[3 * i + 2] / this.half - this.base) / this.more), put = (l, i, j) => this.#trace(p[l] ??= make(v[0], v[1]), i, j);
    if (a === b) return put(dark(a), a, a);
    for (let i = a; i < b;) { const l = dark(i); let j = i + 1; while (j < b && dark(j) === l) j++; put(l, i, j); i = j; }
  }

  /* The outline is made of ribbons that all turn the same way round, so their overlaps can never leave holes.
     A ribbon ends where its inner edge would fold back on itself, and a disc closes the join. With a broad edge held at one
     angle, the ribbon lies between the two ends of that edge, and also ends where the line passes along it. */
  #trace(path, a, b) {
    const v = this.#v, L = [], R = [], { thin, ex, ey, turn } = this, Q = Math.PI / 2, side = (nx, ny) => nx * ex + ny * ey < 0;
    const disc = i => { const x = v[3 * i], y = v[3 * i + 1], h = v[3 * i + 2]; if (thin) { const dx = ex * h, dy = ey * h, r = thin * h; path.moveTo(x + dx - Math.sin(turn) * r, y + dy + Math.cos(turn) * r); path.arc(x + dx, y + dy, r, turn + Q, turn - Q, true); path.arc(x - dx, y - dy, r, turn - Q, turn + Q, true); path.closePath(); return; } path.moveTo(x + h, y); path.arc(x, y, h, 0, 2 * Math.PI, true); path.closePath(); };
    const close = () => { if (L.length < 4) return; path.moveTo(L[0], L[1]); for (let i = 2; i < L.length; i += 2) path.lineTo(L[i], L[i + 1]); for (let i = R.length - 2; i >= 0; i -= 2) path.lineTo(R[i], R[i + 1]); path.closePath(); L.length = R.length = 0; };
    const put = (i, nx, ny) => { const x = v[3 * i], y = v[3 * i + 1], h = v[3 * i + 2]; if (thin) { const s = side(nx, ny) ? -h : h, dx = ex * s + nx * thin * h, dy = ey * s + ny * thin * h; L.push(x + dx, y + dy); R.push(x - dx, y - dy); return; } L.push(x + nx * h, y + ny * h); R.push(x - nx * h, y - ny * h); };
    if (a === b) { if (this.flat) { const x = v[3 * a], y = v[3 * a + 1], h = v[3 * a + 2]; path.rect(x - h, y - h, 2 * h, 2 * h); } else disc(a); return; }
    if (!this.flat && a === 0) disc(a);
    // Where a pencil changes its darkness, both sides end on the same edge. Null: the line turns too sharply there for one.
    const seam = i => { let x = v[3 * i] - v[3 * i - 3], y = v[3 * i + 1] - v[3 * i - 2], X = v[3 * i + 3] - v[3 * i], Y = v[3 * i + 4] - v[3 * i + 1]; const l = Math.hypot(x, y) || 1e-6, L = Math.hypot(X, Y) || 1e-6; x /= l; y /= l; X /= L; Y /= L; const cos = x * X + y * Y; return cos > .8 ? [-(y + Y) / (1 + cos), (x + X) / (1 + cos)] : null; };
    let ux = v[3 * a + 3] - v[3 * a], uy = v[3 * a + 4] - v[3 * a + 1], len = Math.hypot(ux, uy) || 1e-6; ux /= len; uy /= len;
    const start = this.grain && a > 0 ? seam(a) : [-uy, ux], end = this.grain && b < this.n - 1 && seam(b); if (!start) disc(a); put(a, ...start ?? [-uy, ux]);
    for (let i = a + 1; i < b; i++) {
      let wx = v[3 * i + 3] - v[3 * i], wy = v[3 * i + 4] - v[3 * i + 1]; const next = Math.hypot(wx, wy) || 1e-6; wx /= next; wy /= next;
      const cos = ux * wx + uy * wy; let joined = false;
      if (cos > .8 && !(thin && side(-uy, ux) !== side(-wy, wx))) {
        const nx = -(uy + wy) / (1 + cos), ny = (ux + wx) / (1 + cos), h = v[3 * i + 2], x = v[3 * i], y = v[3 * i + 1], k = L.length;
        const left = (x + nx * h - L[k - 2]) * ux + (y + ny * h - L[k - 1]) * uy, right = (x - nx * h - R[k - 2]) * ux + (y - ny * h - R[k - 1]) * uy;
        if (left > 0 && right > 0 && next > h * Math.abs(nx * wx + ny * wy) * 1.01) { put(i, nx, ny); joined = true; }
      }
      if (!joined) { put(i, -uy, ux); close(); disc(i); put(i, -wy, wx); }
      ux = wx; uy = wy;
    }
    put(b, ...end || [-uy, ux]); close();
    if (!this.flat && b === this.n - 1) disc(b);
  }
}

export function outlineOf({ tool, width, nib, pts }) {
  const o = new Outline(tool, width, nib);
  for (let i = 0; i < pts.length; i += 3) o.add(pts[i], pts[i + 1], pts[i + 2]);
  o.tail();
  return o;
}

// Fills strokes in drawing order. What an eraser leaves of one see-through line keeps that line's place in the order (z)
// and is filled as one shape, so it does not darken where it crosses itself.
export const oneShape = (s, n) => !!n && s.opacity < 1 && n.z === s.z && n.color === s.color && n.opacity === s.opacity;
// With `least` no line is thinner than that: a whiteboard seen from far away would otherwise fade into its paper.
export function fillInk(g, strokes, pathOf = s => s.path ??= outlineOf(s).path(), least = 0) {
  for (let i = 0; i < strokes.length; i++) {
    const s = strokes[i]; let path = pathOf(s);
    if (oneShape(s, strokes[i + 1])) { path = both(null, path); while (oneShape(s, strokes[i + 1])) path = both(path, pathOf(strokes[++i])); }
    fill(g, s, path, least);
  }
}
const both = (a, b) => { if (Array.isArray(b)) { const out = a ?? []; b.forEach((p, l) => out[l] = both(out[l], p)); return out; } if (!a) return new Path2D(b); a.addPath(b); return a; };
// A colour as it is seen on black paper: its own hue, as light as it has to be to stand out there. Black ink is white on it.
const seen = new Map();
export function onDark(color) {
  if (seen.has(color)) return seen.get(color); const n = parseInt(color.slice(1), 16), [r, g, b] = [n >> 16 & 255, n >> 8 & 255, n & 255].map(v => v / 255), hi = Math.max(r, g, b), lo = Math.min(r, g, b), d = hi - lo; let l = (hi + lo) / 2;
  const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0, h = !d ? 0 : hi === r ? ((g - b) / d + 6) % 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4, line = v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4, least = d < .12 ? .8 : .3; let out;
  for (; ; l += .02) { const c = (1 - Math.abs(2 * l - 1)) * s, m = l - c / 2, x = c * (1 - Math.abs(h % 2 - 1)); out = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][Math.floor(h) % 6].map(v => Math.min(1, v + m)); if (l >= .96 || .2126 * line(out[0]) + .7152 * line(out[1]) + .0722 * line(out[2]) >= least) break; }
  const as = `#${out.map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`; seen.set(color, as); return as;
}
// Puts down the ink of one path. Every picture of ink, on screen or not, is made with this.
// `g.dark`: it lies on black paper.
export function fill(g, { color, opacity, width }, path, least = 0) {
  if (g.dark) color = onDark(color);
  if (least > width) { g.globalAlpha = opacity; g.strokeStyle = color; g.lineWidth = least - width; g.lineJoin = 'round'; for (const p of [path].flat()) if (p) g.stroke(p); }
  g.globalAlpha = opacity; if (!Array.isArray(path)) { g.fillStyle = color; g.fill(path); return; }
  path.forEach((p, level) => { g.fillStyle = grain(g, color, level); g.fill(p); });
}

// The area a stroke can touch. A little generous, and quick: no outline is needed for it.
export function boxOf({ tool, width, pts }) {
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity, p = 0;
  for (let i = 0; i < pts.length; i += 3) { const x = pts[i], y = pts[i + 1]; if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; if (y > b) b = y; if (pts[i + 2] > p) p = pts[i + 2]; }
  const { flat, base, more } = lawOf(tool), h = width / 2 * (flat ? 1.5 : 1.15 * (base + more * p)) + .1; return [l - h, t - h, r + h, b + h];
}

/* Turning the page: from points on the unrotated page (w by h) to points on the page as shown, and back */
export const turned = (rotation, w, h) => ({ 0: [1, 0, 0, 1, 0, 0], 90: [0, 1, -1, 0, h, 0], 180: [-1, 0, 0, -1, w, h], 270: [0, -1, 1, 0, 0, w] })[rotation];
export const unturn = (rotation, w, h, x, y) => rotation === 90 ? [y, h - x] : rotation === 180 ? [w - x, h - y] : rotation === 270 ? [w - y, x] : [x, y];
export function boxThrough([a, b, c, d, e, f], [l, t, r, B]) {
  const x1 = a * l + c * t + e, x2 = a * r + c * B + e, y1 = b * l + d * t + f, y2 = b * r + d * B + f;
  return [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];
}
export const join = (a, b) => !a ? b : !b ? a : [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
export const meets = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
