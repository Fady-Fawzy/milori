// The picture of a page being written again, with no page around it: when each stroke begins and ends, how much is down at
// a given time, and the pen. The replay shows it on screen and a film is made of it in a worker, so nothing here needs a DOM.
import { Outline, outlineOf, fill, boxThrough, join, layerOf } from './shape.js';
import { lawOf } from './kinds.js';

const ACROSS = 1600;   // ms for a line as long as the page is wide
const LONGEST = 45000; // ms; a full page is written faster, so that it takes no longer
const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
const hand = u => .4 * u + .6 * u * u * (3 - 2 * u); // slow at both ends of a stroke, as a hand is
const end = ({ s: { pts } }) => [pts.at(-3), pts.at(-2)];

/* When each stroke begins and ends, in ms, and how far along each of its positions is */
function plan(strokes, wide) {
  const pace = wide / ACROSS, items = []; let t = 250, last = null;
  for (const s of strokes) {
    const { pts } = s, n = pts.length / 3, far = new Float32Array(n); for (let i = 1; i < n; i++) far[i] = far[i - 1] + Math.hypot(pts[3 * i] - pts[3 * i - 3], pts[3 * i + 1] - pts[3 * i - 2]);
    if (last) t += clamp(Math.hypot(pts[0] - last[0], pts[1] - last[1]) / pace / 2.2, 40, 320); const start = t; t += 60 + far[n - 1] / pace; items.push({ s, far, start, end: t }); last = [pts[3 * n - 3], pts[3 * n - 2]];
  }
  const k = Math.min(1, LONGEST / t); if (k < 1) for (const i of items) { i.start *= k; i.end *= k; } return { items, long: t * k };
}

// Drawn on three canvases of one size: finished highlighter, finished pen, and the stroke under the pen. `m` leads from the
// page's points to their pixels. `pen.hold(s)` is told which stroke the pen is for, `pen.under(on)` whether the live one is highlighter.
export class Scene {
  t = 0; next = 0; line = null; tip = null; up = 0; lean = 0; #px; #pen;
  constructor(strokes, wide, m, [marks, done, live], pen) { Object.assign(this, plan(strokes, wide), { m, marks, done, live }); this.#pen = pen; }

  // To another time. What is drawn stays, unless that time is earlier.
  seek(t) { if (t < this.t) { for (const g of [this.marks, this.done]) { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, g.canvas.width, g.canvas.height); } this.next = 0; } this.#wipe(); this.t = t; }

  // Brings the canvases up to `t`. Whole strokes first. When they take more than `budget` ms it answers true, and goes on the next time.
  draw(budget) {
    const until = performance.now() + budget, { items } = this; let behind = false;
    while (this.next < items.length && items[this.next].end <= this.t) { const i = items[this.next++], { s } = i, g = layerOf(s.tool) === 'mark' ? this.marks : this.done; if (this.line?.i === i) this.#wipe(); g.setTransform(...this.m); fill(g, s, outlineOf(s).path()); g.globalAlpha = 1; this.tip = end(i); if (performance.now() > until) { behind = this.next < items.length && items[this.next].end <= this.t; break; } }
    const i = items[this.next]; if (!behind && i) { if (this.t >= i.start) this.#write(i); else if (this.next || this.t > 0) this.#between(i); }
    return behind;
  }
  // Where the point of the pen is, in canvas pixels times `k`, and how high it is held, from 0 to 1
  place(k = 1) { const { m, tip } = this; return [(m[0] * tip[0] + m[2] * tip[1] + m[4]) * k, (m[1] * tip[0] + m[3] * tip[1] + m[5]) * k, this.up]; }
  // The pen leans into the way it goes. `x` is in screen pixels, `frames` how many sixtieths of a second have passed.
  sway(x, frames = 1) { this.lean += (clamp((x - (this.#px ?? x)) * .8 / frames, -7, 7) - this.lean) * (1 - .88 ** frames); this.#px = x; return this.lean; }

  #wipe() { const l = this.line; if (!l) return; this.line = null; if (l.used) { this.live.setTransform(1, 0, 0, 1, 0, 0); this.live.clearRect(l.used[0], l.used[1], l.used[2] - l.used[0], l.used[3] - l.used[1]); } this.#pen.under(false); }

  // The stroke under the pen, as far as it has come. Only its newest bit is drawn, as when it was written.
  #write(i) {
    const { s, far } = i, { pts } = s, last = far.length - 1, all = far[last], to = all * hand(clamp((this.t - i.start) / (i.end - i.start), 0, 1)); let l = this.line;
    if (l?.i !== i || to < l.to) { this.#wipe(); l = this.line = { i, o: new Outline(s.tool, s.width, s.nib), at: 0, to: 0, used: null, shown: null }; this.#pen.hold(s); this.#pen.under(layerOf(s.tool) === 'mark'); }
    const from = l.o.solid - 2; while (l.at <= last && far[l.at] <= to) { const k = 3 * l.at++; l.o.add(pts[k], pts[k + 1], pts[k + 2]); } l.to = to;
    let tip = [pts[3 * l.at - 3], pts[3 * l.at - 2]]; if (l.at <= last) { const k = 3 * l.at, f = (to - far[l.at - 1]) / (far[l.at] - far[l.at - 1] || 1); tip = [0, 1].map(j => pts[k - 3 + j] + (pts[k + j] - pts[k - 3 + j]) * f); l.o.tail([...tip, pts[k - 1] + (pts[k + 2] - pts[k - 1]) * f]); } else l.o.tail();
    const box = join(l.o.box(from), l.shown), g = this.live, [L, T, R, B] = boxThrough(this.m, box).map((v, i) => i < 2 ? Math.floor(v) - 1 : Math.ceil(v) + 1); l.shown = l.o.box(l.o.solid - 2);
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.beginPath(); g.rect(L, T, R - L, B - T); g.clip(); g.clearRect(L, T, R - L, B - T); g.setTransform(...this.m); fill(g, s, l.o.pathNear(box)); g.restore(); l.used = join(l.used, [L, T, R, B]); this.tip = tip; this.up = 0;
  }
  // The pen is lifted and carried over to where the next stroke begins.
  #between(i) { const was = this.items[this.next - 1], a = was ? end(was) : [i.s.pts[0], i.s.pts[1]], from = was?.end ?? 0, u = clamp((this.t - from) / (i.start - from || 1), 0, 1), v = u * u * (3 - 2 * u); this.tip = [0, 1].map(j => a[j] + (i.s.pts[j] - a[j]) * v); this.up = Math.sin(Math.PI * u); if (u > .5) this.#pen.hold(i.s); }
}

/* The pen that is seen writing, with its point at 0 0 and turned by 38 degrees. The colours of its other parts are here and in app.css. */
export const PEN = {
  turn: 38,
  nib: tool => { const { flat, thin } = lawOf(tool); return flat ? 'M-4 -1L4 2 4.600 -17-4.600 -17z' : thin ? 'M-3 0L3 1 4.600 -17-4.600 -17z' : 'M0 0L4.600 -17-4.600 -17z'; },
  grasp: 'M-4.6 -17L4.600 -17 6.600 -48-6.600 -48z', ring: [-6.6, -52, 13.2, 4], barrel: 'M-6.600 -52V-150a6.600 6.600 0 0113.200 0V-52z', shine: 'M-3.400 -56V-148a2 2 0 012-2V-56z',
};
// A picture of that pen with its shadow, `u` times its size on the screen. It is made once and then only placed.
const AROUND = [-30, -150, 125, 35]; // what it can cover, seen from its point
export function penSprite(color, tool, u) {
  const [L, T, R, B] = AROUND, sheet = () => new OffscreenCanvas(Math.ceil((R - L) * u), Math.ceil((B - T) * u)), bare = sheet(), g = bare.getContext('2d', { willReadFrequently: true });
  g.setTransform(u, 0, 0, u, -L * u, -T * u); g.rotate(PEN.turn * Math.PI / 180);
  const put = (d, paint) => { g.fillStyle = paint; g.fill(new Path2D(d)); };
  put(PEN.nib(tool), color); put(PEN.grasp, '#3a403e'); g.fillStyle = color; g.fillRect(...PEN.ring); put(PEN.barrel, '#232827'); put(PEN.shine, '#ffffff2e');
  const out = sheet(), q = out.getContext('2d', { willReadFrequently: true }); Object.assign(q, { shadowColor: '#0000003d', shadowOffsetX: -5 * u, shadowOffsetY: 9 * u, shadowBlur: 10 * u }); q.drawImage(bare, 0, 0);
  return { canvas: out, x: L * u, y: T * u };
}
export function drawPen(g, sprite, x, y, lean) { g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.translate(x, y); g.rotate(lean * Math.PI / 180); g.drawImage(sprite.canvas, sprite.x, sprite.y); g.restore(); }
