// Level lines and even letters. When the writer pauses, the words just written are set on one straight, level line, and
// letters that were meant to be equally tall become so. It works on the places where a line turns: the low ones stand on
// the line of writing, the high ones reach the height of the small letters or of the tall ones. Those places move up or
// down a little and what lies between follows smoothly, so a joined word, single letters and Arabic are all the same to it.
// It touches only what looks like writing: a drawing has no line to stand on, and stays as it was drawn.
import { lookOf, turned, unturn } from './shape.js';
import { settings } from '../settings.js';
import { Way, shapeOf, usual } from './script.js';

const PAUSE = 900;     // ms without the pen before the words are set right
const LEAN = .16;      // the steepest line that is still meant to be level: 9 degrees
const LARGE = 90;      // CSS pixels; letters taller than this are a drawing
const FIRM = .86;      // how much of the way each place goes: all of it would look like print
const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;

// Where a line turns from down to up and back, as [index, 1 for a low place or -1 for a high one]. Smaller turns than `least` do not count.
function turnsOf(y, n, least) {
  const out = []; let lo = 0, hi = 0, way = 0;
  for (let i = 1; i < n; i++) {
    if (way >= 0 && y[i] > y[lo]) lo = i; if (way <= 0 && y[i] < y[hi]) hi = i;
    if (!way && y[lo] - y[hi] > least) { way = lo > hi ? 1 : -1; out.push(lo > hi ? [hi, -1] : [lo, 1]); }
    else if (way > 0 && y[lo] - y[i] > least) { out.push([lo, 1]); way = -1; hi = i; }
    else if (way < 0 && y[i] - y[hi] > least) { out.push([hi, -1]); way = 1; lo = i; }
  }
  if (way) out.push(way > 0 ? [lo, 1] : [hi, -1]); return out;
}
// The height that most of these agree on: { at, votes }
function common(list, width) {
  let best = 0, at = 0; for (const { v: c } of list) { let sum = 0; for (const { v, w } of list) { const d = (v - c) / width; if (d > -1 && d < 1) sum += w * (1 - d * d); } if (sum > best) { best = sum; at = c; } }
  let sum = 0, all = 0, votes = 0; for (const { v, w } of list) if (Math.abs(v - at) < width) { sum += v * w; all += w; votes++; } return all ? { at: sum / all, votes } : null;
}
const middle = (list, share = .5) => { const s = [...list].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * share))]; };

// Whether this line is Arabic: what most of its joined strokes were, by their width. A number after the words, or two dots drawn as a dash, does not decide it.
const joined = ({ x, y, n }) => { const s = shapeOf(x, y, n); return !s.bare && s.r - s.l > 1.3 * (s.b - s.t); };
function isArabic(strokes) {
  const way = new Way(usual()); let yes = 0, no = 0, last = false; for (const q of strokes) { last = way.add(q.x, q.y, q.n); if (!joined(q)) continue; const { l, r } = shapeOf(q.x, q.y, q.n); if (last) yes += r - l; else no += r - l; }
  return yes || no ? yes > no : last;
}
// `strokes` are { x, y, n, fresh } in CSS pixels, as they stand on the screen. Those not fresh were set right before: they show
// where the line is, and do not move. Answers with [stroke, x, y] for each one that has a better place.
export function level(strokes) {
  const all = [], mine = strokes.filter(s => s.fresh), arabic = isArabic(mine.some(joined) ? mine : strokes) /* what was written just now decides, not the lines above it */; for (const s of strokes) { let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity, turn = 0, back = 0, far = 0, steep = 0, long = 1e-9; const { x, y, n } = s;
    for (let i = 0; i < n; i++) { l = Math.min(l, x[i]); r = Math.max(r, x[i]); t = Math.min(t, y[i]); b = Math.max(b, y[i]); if (i) { const e = Math.hypot(x[i] - x[i - 1], y[i] - y[i - 1]); long += e; if (Math.abs(y[i] - y[i - 1]) > 4 * Math.abs(x[i] - x[i - 1])) steep += e; } if (i > 1) { const ax = x[i - 1] - x[i - 2], ay = y[i - 1] - y[i - 2], bx = x[i] - x[i - 1], by = y[i] - y[i - 1]; if ((ax || ay) && (bx || by)) turn += Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by)); } }
    const way = Math.sign(x[n - 1] - x[0]) || 1; far = x[0]; for (let i = 1; i < n; i++) { far = way > 0 ? Math.max(far, x[i]) : Math.min(far, x[i]); back = Math.max(back, (far - x[i]) * way); } // how far it goes back on its way across
    all.push({ s, l, t, r, b, w: r - l, h: b - t, turn, back, steep: steep / long, fresh: s.fresh }); }
  const tall = all.filter(a => a.h > 6 && a.h > .3 * a.w || a.h > 14 && a.turn > 3); if (!tall.length) return [];
  const rough = middle(tall.map(a => a.h)), steps = []; for (const a of tall) { const q = turnsOf(a.s.y, a.s.n, .2 * Math.min(rough, a.h)); for (let i = 1; i < q.length; i++) steps.push(Math.abs(a.s.y[q[i][0]] - a.s.y[q[i - 1][0]])); }
  if (!steps.length) return []; const h = middle(steps, .35) * (arabic ? 1.9 : 1); if (h < 5 || h > LARGE) return []; // in Arabic most turns are teeth, half as high as a letter is // about the height of a small letter

  // No writing: the curve of a graph, a frame, a long rule. A graph never goes back on its way across, and seldom straight up or down.
  let left = all.filter(a => !(a.h > 5 * h || a.w > 6 * h && a.h < .5 * h || a.back < .14 * h && a.w > 2.4 * h && a.steep < .14 && turnsOf(a.s.y, a.s.n, .24 * h).length > 3)); const out = [], now = left.filter(a => a.fresh);
  left = left.filter(a => a.fresh || now.some(q => a.t < q.b + 1.5 * h && a.b > q.t - 1.5 * h)); // earlier lines above and below have no say in this one
  for (let k = 0; k < 8 && left.some(a => a.fresh); k++) { const line = lineIn(left, h); if (!line) break; if (line.some(a => a.fresh)) out.push(...set(line, left, h, arabic)); const used = new Set(line); left = left.filter(a => !used.has(a) && !a.moved); }
  return out;
}

// The strokes that stand on the best line through the low places
function lineIn(all, h) {
  const lows = []; for (const a of all) { a.turns = turnsOf(a.s.y, a.s.n, .24 * h); for (const [i, way] of a.turns) if (way > 0) lows.push({ a, x: a.s.x[i], y: a.s.y[i], w: (i && i < a.s.n - 1 || a.turns.length < 3 ? 1 : .6) * (a.fresh ? 1 : 1.6) }); }
  if (lows.length < 3) return null; const few = lows.length > 70 ? lows.slice(-70) : lows, near = .42 * h; let best = 0, at = 0, lean = 0;
  const vote = (x, y, s) => { let sum = 0; for (const q of few) { const d = (q.y - y - s * (q.x - x)) / near; if (d > -1 && d < 1 && Math.abs(q.x - x) < 40 * h) sum += q.w * (1 - d * d); } sum *= 1 - .3 * Math.abs(s) / LEAN; if (sum > best) { best = sum; at = y - s * x; lean = s; } };
  for (let i = 0; i < few.length; i++) { const p = few[i]; vote(p.x, p.y, 0); for (let j = 0; j < i; j++) { const q = few[j], s = (p.y - q.y) / (p.x - q.x); if (Math.abs(p.x - q.x) > .8 * h && Math.abs(s) <= LEAN) vote(p.x, p.y, s); } }
  // Words next to each other. What stands on the same line far away belongs to something else.
  const on = [...new Set(lows.filter(q => Math.abs(q.y - at - lean * q.x) < near).map(q => q.a))].sort((a, b) => a.l - b.l), runs = []; let edge = -Infinity;
  for (const a of on) { if (a.l > edge + 5 * h) runs.push([]); runs.at(-1).push(a); edge = Math.max(edge, a.r); }
  const score = run => run.reduce((n, a) => n + a.turns.length + (a.fresh ? .5 : 0), 0); let line = runs.sort((a, b) => score(b) - score(a)); line = line.find(r => r.some(a => a.fresh)) ?? line[0] ?? null;
  if (!line) return null; const base = x => at + lean * x, foot = q => q.y === Math.max(...q.a.turns.map(([i]) => q.a.s.y[i])); // a letter that slipped by half its height still stands on this line; a g or a ر hangs lower
  return Object.assign(line, { lows: lows.filter(q => line.includes(q.a) && !(small(q.a, h) && Math.abs(q.y - base(q.x)) > .28 * h) && (Math.abs(q.y - base(q.x)) < .3 * h || foot(q) && q.y - base(q.x) < .6 * h && q.y - base(q.x) > -.48 * h)) });
}

// The 2 of x² or of H₂O is meant to stand higher or lower.
const small = (a, h) => a.h < .8 * h;

function set(line, all, h, arabic) {
  const { lows } = line, bent = line.filter(a => a.turn > 1.6 || a.turns.length > 2).length; if (lows.length < 3 || bent < .4 * line.length || line.reduce((n, a) => n + a.turn, 0) < 4) return []; // strokes that only stand side by side, like a tally or a chart
  // The line itself. A short word says little about its slope, so it is taken for level.
  let W = 0, mx = 0, my = 0, xx = 0, xy = 0; for (const q of lows) { W += q.w; mx += q.w * q.x; my += q.w * q.y; } mx /= W; my /= W; for (const q of lows) { xx += q.w * (q.x - mx) ** 2; xy += q.w * (q.x - mx) * (q.y - my); }
  const lean = clamp(xy / (xx + 6 * h * h), -LEAN, LEAN), base = x => my + lean * (x - mx), old = lows.filter(q => !q.a.fresh), new_ = line.filter(a => a.fresh), l = Math.min(...new_.map(a => a.l)), r = Math.max(...new_.map(a => a.r));
  const to = old.length > 1 ? middle(old.map(q => q.y)) : base((l + r) / 2), most = Math.max(Math.abs(to - base(l)), Math.abs(to - base(r)), 1e-9), part = Math.min(1, h / most), shift = x => (to - base(x)) * part; // never further than one small letter
  // The heights that letters reach, and how deep they hang
  const highs = []; for (const a of line) for (const [i, way] of a.turns) if (way < 0) highs.push({ v: base(a.s.x[i]) - a.s.y[i], w: (i && i < a.s.n - 1 || a.turns.length < 3 ? 1 : .6) * (a.fresh ? 1 : 1.6) });
  const deep = []; for (const a of line) for (const [i, way] of a.turns) if (way > 0) { const v = base(a.s.x[i]) - a.s.y[i]; if (v < -.62 * h && v > -2 * h) deep.push({ v, w: 1 }); }
  const little = common(highs.filter(q => q.v > .45 * h && q.v < 1.7 * h), .3 * h), one = little && little.votes > 1 ? little.at : h, great = common(highs.filter(q => q.v > 1.4 * one && q.v < 3.6 * one), .4 * one), low = common(deep, .4 * h), levels = [little, great, low].filter(q => q?.votes > 1).map(q => q.at);
  const out = [];
  // Arabic letters are not equally tall, and pulling at a tooth or a loop makes another letter of it. A piece of a word goes to the line as it is.
  if (arabic) for (const a of new_) { let sum = 0, w = 0; for (const q of lows) if (q.a === a && Math.abs(q.y - base(q.x)) < .5 * h) { sum += q.w * (base(q.x) - q.y); w += q.w; } const { x, y, n } = a.s, d = w ? .75 * sum / w : 0, D = x.map(v => shift(v) + d); a.moved = { D }; out.push([a.s, x, y.map((v, i) => v + D[i])]); }
  else for (const a of new_) {
    const { x, y, n } = a.s, far = new Float64Array(n), pins = []; for (let i = 1; i < n; i++) far[i] = far[i - 1] + Math.hypot(x[i] - x[i - 1], y[i] - y[i - 1]);
    const lowest = Math.max(...a.turns.map(([i]) => y[i])), highest = Math.min(...a.turns.map(([i]) => y[i]));
    const own = base(x[y.indexOf(lowest)]) - lowest, odd = small(a, h) && Math.abs(own) > .28 * h;
    if (!odd) for (const [i, way] of a.turns) {
      const v = base(x[i]) - y[i], loose = (!i || i === n - 1) && (way > 0 ? lowest - y[i] : y[i] - highest) > .25 * h, firm = FIRM * (loose ? .6 : 1); /* a tail that ends on its way, not a foot */ let goal = null, reach = 1e9;
      if (way > 0 && (Math.abs(v) < .38 * h || y[i] === lowest && v > -.62 * h && v < .5 * h)) goal = 0; else for (const q of levels) if (way > 0 === q < 0 && Math.abs(v - q) < Math.min(reach, .34 * one)) { goal = q; reach = Math.abs(v - q); }
      if (goal !== null) pins.push({ at: far[i], d: (v - goal) * firm });
    }
    for (let k = 1; k < pins.length; k++) { const p = pins[k - 1], q = pins[k], over = Math.abs(q.d - p.d) - .4 * (q.at - p.at); if (over > 0) { const s = Math.sign(q.d - p.d) * over / 2; p.d += s; q.d -= s; } } // two places close together go together
    const Y = new Float64Array(n), D = new Float64Array(n); for (let i = 0, k = 0; i < n; i++) { while (k < pins.length && pins[k].at < far[i]) k++; const p = pins[k - 1], q = pins[k]; let d = 0; if (p && q) { const f = (far[i] - p.at) / (q.at - p.at || 1); d = p.d + (q.d - p.d) * f * f * (3 - 2 * f); } else d = (p ?? q)?.d ?? 0; D[i] = shift(x[i]) + d; Y[i] = y[i] + D[i]; }
    // A letter that grows or shrinks does so to the sides as well, unless another stroke belongs to it
    let X = x; const alone = a.w < 1.8 * one && !all.some(q => q !== a && Math.min(q.r, a.r) - Math.max(q.l, a.l) > .2 * a.w && q.b > a.t - one && q.t < a.b + one); if (alone && a.turns.length > 1) { let t = Infinity, b = -Infinity; for (let i = 0; i < n; i++) { t = Math.min(t, Y[i]); b = Math.max(b, Y[i]); } const f = clamp(1 + .6 * ((b - t) / a.h - 1), .84, 1.18), c = (a.l + a.r) / 2; X = x.map(v => c + (v - c) * f); }
    a.moved = { D }; out.push([a.s, X, Y]);
  }
  // Dots, bars across a letter, a hamza: they go where the letter beside them went. What else stands in the line only becomes level.
  for (const a of all) {
    if (!a.fresh || a.moved || a.b < base(a.l) - 4 * h || a.t > base(a.l) + 2.2 * h || a.r < l - 2 * h || a.l > r + 2 * h) continue; const cx = (a.l + a.r) / 2, cy = (a.t + a.b) / 2; let d = shift(cx);
    if (a.w < 1.9 * h && a.h < h) { let host = null, gap = .8 * h; for (const q of new_) { const g = Math.max(0, q.l - cx, cx - q.r) + .3 * Math.max(0, q.t - cy, cy - q.b); if (g < gap) { gap = g; host = q; } } if (!host) { if (line.some(q => !q.fresh && cx > q.l - .5 * h && cx < q.r + .5 * h)) continue; } else { let sum = 0, w = 0; const { x, y, n } = host.s, near = Math.max(.5 * h, gap + .3 * h); for (let i = 0; i < n; i++) { const e = Math.abs(x[i] - cx); if (e > near) continue; const k = 1 / (.2 * h + Math.abs(y[i] - cy)); sum += k * host.moved.D[i]; w += k; } if (w) d = sum / w; } }
    else if (a.h > 2.6 * h || a.w > 8 * h) continue;
    a.moved = {}; out.push([a.s, a.s.x, a.s.y.map(v => v + d)]);
  }
  return out;
}

// Listens to one writer and sets right what it wrote, once it pauses. That is a step of its own to undo, and is not done twice.
export class Leveller {
  #fresh = new Map(); #done = new Map(); #timer = 0;
  get on() { return !!settings.get('level'); }
  constructor({ writer, notes, viewport, past }) {
    Object.assign(this, { writer, notes, viewport, past });
    writer.addEventListener('wrote', ({ detail: s }) => { if (this.on) this.#fresh.set(s.id, s); }); writer.addEventListener('start', () => clearTimeout(this.#timer)); writer.addEventListener('end', () => this.#wait());
    notes.addEventListener('opened', () => { clearTimeout(this.#timer); this.#fresh.clear(); this.#done.clear(); });
  }
  #wait() { clearTimeout(this.#timer); if (this.#fresh.size) this.#timer = setTimeout(() => this.#now(), PAUSE); }
  #now() {
    const { writer, notes, viewport: view, past } = this; if (writer.writing || view.zooming || document.body.classList.contains('replaying')) return this.#wait();
    if (writer.tool !== 'pen' || !this.on || !view.count) return this.#fresh.clear(); // the hand has moved on to something else
    if (past.canRedo) return; // something was just undone and may be wanted back; the next stroke settles that
    const fresh = [...this.#fresh.values()].filter(s => notes.page(s.page).strokes.get(s.id) === s); this.#fresh.clear(); const before = [], after = [];
    for (const [page, list] of Map.groupBy(fresh, s => s.page)) {
      const held = notes.page(page).strokes, old = [...this.#done].filter(([, p]) => p === page).map(([id]) => held.get(id)).filter(Boolean).slice(-160), size = view.points(page), r = view.rotation, k = view.scale, [a, b, c, d, e, f] = turned(r, ...size);
      const read = (s, fresh) => { const n = s.pts.length / 3, x = new Float64Array(n), y = new Float64Array(n); for (let i = 0; i < n; i++) { const X = s.pts[3 * i], Y = s.pts[3 * i + 1]; x[i] = (a * X + c * Y + e) * k; y[i] = (b * X + d * Y + f) * k; } return { x, y, n, fresh, s }; };
      for (const [{ s, n }, X, Y] of level([...old.map(s => read(s, false)), ...list.map(s => read(s, true))])) { const pts = new Float32Array(s.pts); let most = 0; for (let i = 0; i < n; i++) { [pts[3 * i], pts[3 * i + 1]] = unturn(r, ...size, X[i] / k, Y[i] / k); most = Math.max(most, Math.abs(pts[3 * i] - s.pts[3 * i]), Math.abs(pts[3 * i + 1] - s.pts[3 * i + 1])); } if (most * k < .3) continue; before.push(s); after.push({ id: s.id, page, ...lookOf(s), z: s.z, pts }); }
      for (const s of list) { this.#done.delete(s.id); this.#done.set(s.id, page); }
    }
    if (this.#done.size > 400) for (const id of [...this.#done.keys()].slice(0, 200)) this.#done.delete(id);
    if (before.length) notes.change(before, after);
  }
}
