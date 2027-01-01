// Better handwriting. A mouse shakes, cuts curves into straight bits and gives every line the same dead thickness. Once a
// stroke is finished, this draws it again the way a calm hand would have: the smoothest line that stays within a hair of
// what was written. Corners stay sharp, small loops stay open, and nothing moves further than that hair, so it is still
// the writer's own hand, in any script. It costs one pass over one stroke, after the pen is up.
// Lengths in here are CSS pixels on the screen, because that is where a hand shakes.
import { lawOf, handOf } from './kinds.js';

const GAP = 2;          // between the points of the new line
const MANY = 1100;      // points; a longer line gets them further apart,
const FAR = 4.8;        // up to here. What is longer still is no writing, and is left as it is
const ROUNDS = 9;       // tries to bring the line back to where it strayed too far
const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
// The first lines are slow, until the browser has made quick code of all this. So it is run a few times on nothing, a little in each
// frame, while the reader is only looking at the page.
export function* rehearse() { for (let k = 0; k < 26; k++) { const pts = [], n = k < 14 ? 60 : 60 + 25 * (k - 13); for (let i = 0; i < n; i++) pts.push(2.4 * i + 13 * Math.cos(i / 5), (12 + k) * Math.sin(i / 5) + (i % 3) / 2, .5); neat(pts, { scale: 1, amount: k % 2 ? .6 : 1, kind: k % 3 ? 'pen' : 'fountain', width: 2, arabic: k % 4 === 0, lean: k % 3 ? .1 : null }); yield; } }

const turnOf = (ax, ay, bx, by) => Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by));

// A dot is larger than the line is thick, for in Arabic it is the dots that make the letter.
export const dotOf = kind => { const { base, more } = lawOf(kind); return more ? clamp((1.42 - base) / more, .5, 1) : .5; };

// Points at even distances along a line, with what else is known of each
function evenly(x, y, p, n, all, gap) {
  const m = Math.max(4, Math.round(all / gap) + 1), X = new Float64Array(m), Y = new Float64Array(m), P = new Float64Array(m), step = all / (m - 1);
  for (let i = 0, k = 0, at = 0, len = Math.hypot(x[1] - x[0], y[1] - y[0]); i < m; i++) {
    const want = Math.min(all, i * step); while (k < n - 2 && at + len < want) { at += len; k++; len = Math.hypot(x[k + 1] - x[k], y[k + 1] - y[k]); }
    const f = len ? clamp((want - at) / len, 0, 1) : 0; X[i] = x[k] + (x[k + 1] - x[k]) * f; Y[i] = y[k] + (y[k + 1] - y[k]) * f; P[i] = p[k] + (p[k + 1] - p[k]) * f;
  }
  return { X, Y, P, m, step };
}
// A light blur, which takes out the steps between whole pixels. The ends and the corners in `keep` stay where they are.
function blur(v, m, times, keep) {
  let a = Float64Array.from(v), b = new Float64Array(m);
  for (let t = 0; t < times; t++) { b[0] = a[0]; b[m - 1] = a[m - 1]; for (let i = 1; i < m - 1; i++) b[i] = a[i] / 2 + (a[i - 1] + a[i + 1]) / 4; if (keep) for (const c of keep) b[c] = a[c]; [a, b] = [b, a]; }
  return a;
}

// The corners a writer meant. A corner turns just as much when seen from close by; a small loop does not. The corner of a box or
// a 5 may be drawn a little round: it is one all the same when both its sides run straight.
function cornersOf(X, Y, m, w) {
  const near = Math.max(2, Math.round(w / 2)), turn = (i, w) => { const a = Math.max(0, i - w), b = Math.min(m - 1, i + w); return turnOf(X[i] - X[a], Y[i] - Y[a], X[b] - X[i], Y[b] - Y[i]); }, out = [], bow = (a, b) => { const dx = X[b] - X[a], dy = Y[b] - Y[a], long = Math.hypot(dx, dy) || 1e-9; let most = 0; for (let i = Math.min(a, b) + 1; i < Math.max(a, b); i++) most = Math.max(most, Math.abs((X[i] - X[a]) * dy - (Y[i] - Y[a]) * dx) / long); return most / long; }, sides = i => { const from = Math.round(.6 * w), to = Math.round(2.4 * w); return i - to >= 0 && i + to < m && bow(i - from, i - to) < .06 && bow(i + from, i + to) < .06; }, sharp = new Float64Array(m);
  for (let i = 2; i < m - 2; i++) { const far = turn(i, Math.min(w, i, m - 1 - i)); if (far > .95 && turn(i, near) > .81 * far || far > 1.1 && far < 2.1 && turn(i, near) > .72 * far && sides(i)) sharp[i] = far; }
  for (let i = 2; i < m - 2; i++) { if (!sharp[i]) continue; let best = true; for (let j = Math.max(0, i - w); j <= Math.min(m - 1, i + w); j++) if (sharp[j] > sharp[i] || sharp[j] === sharp[i] && j < i) { best = false; break; } if (best) out.push(i); }
  return out;
}

// The very tip of each corner, which the blur had worn off
const tips = (X, Y, m, w, cuts) => cuts.map((c, k) => { const a = Math.max(0, c - w), b = Math.min(m - 1, c + w), x = (X[a] + X[b]) / 2, y = (Y[a] + Y[b]) / 2; let best = c, most = -1; for (let i = Math.max(1, (cuts[k - 1] ?? 0) + 1, c - 2); i <= Math.min(m - 2, (cuts[k + 1] ?? m) - 1, c + 2); i++) { const d = Math.hypot(X[i] - x, Y[i] - y); if (d > most) { most = d; best = i; } } return best; });

// How large the parts are of which a line is made, at each of its points: the height of a tooth, the width of a loop, the length
// of an alef. In one Arabic word they lie far apart, and what is nothing for the alef would wipe out the tooth. A part reaches
// from one turning back to the next, looked at from four sides. What turns back by less than `least` is only the hand shaking.
const SIDES = [[0, 1], [1, 0], [Math.SQRT1_2, Math.SQRT1_2], [Math.SQRT1_2, -Math.SQRT1_2]];
function partsOf(X, Y, m, least) {
  const part = new Float64Array(m).fill(Infinity), u = new Float64Array(m);
  for (const [a, b] of SIDES) {
    for (let i = 0; i < m; i++) u[i] = a * X[i] + b * Y[i]; const turns = [0]; let lo = 0, hi = 0, way = 0;
    for (let i = 1; i < m; i++) {
      if (way >= 0 && u[i] > u[hi]) hi = i; if (way <= 0 && u[i] < u[lo]) lo = i;
      if (!way && u[hi] - u[lo] > least) { way = hi > lo ? 1 : -1; const first = Math.min(hi, lo); if (first) turns.push(first); } else if (way > 0 && u[hi] - u[i] > least) { turns.push(hi); way = -1; lo = i; } else if (way < 0 && u[i] - u[lo] > least) { turns.push(lo); way = 1; hi = i; }
    }
    if (!way) continue; turns.push(way > 0 ? hi : lo); if (turns.at(-1) !== m - 1) turns.push(m - 1);
    for (let k = 1; k < turns.length; k++) { const from = turns[k - 1], to = turns[k], high = Math.abs(u[to] - u[from]); if (high > .8 * least) for (let i = from; i <= to; i++) if (high < part[i]) part[i] = high; }
  }
  return part;
}

// How far one simple bend explains the line around each point, within a hair. A stem is one bend from end to end and may be
// drawn stiffly; the tooth of an س or the corner of a 5 is only a short one, and stays what it is.
const SPOTS = 13, T = Array.from({ length: SPOTS }, (_, i) => i / (SPOTS - 1) * 2 - 1), T2 = T.reduce((s, t) => s + t * t, 0), MID = T2 / SPOTS, T4 = T.reduce((s, t) => s + (t * t - MID) ** 2, 0);
function reaches(X, Y, m, size, step, hair, part) {
  const far = new Float64Array(m).map((_, i) => Math.min(.22 * size, .5 * part[i])), miss = V => { let a = 0, b = 0, c = 0; for (let k = 0; k < SPOTS; k++) { a += V[k]; b += V[k] * T[k]; c += V[k] * (T[k] * T[k] - MID); } a /= SPOTS; b /= T2; c /= T4; let sum = 0; for (let k = 0; k < SPOTS; k++) sum += (V[k] - a - b * T[k] - c * (T[k] * T[k] - MID)) ** 2; return sum; }, vx = new Float64Array(SPOTS), vy = new Float64Array(SPOTS);
  for (const share of [.3, .42, .6, .85, 1.2, 1.7, 2.4, 3.4]) {
    const long = Math.min(m - 1, Math.round(share * size / step)); if (long < 4) continue; const hop = Math.max(1, Math.round(long / 6));
    for (let from = 0; ; from += hop) {
      from = Math.min(from, m - 1 - long); let least = Infinity; for (let k = 0; k < SPOTS; k++) { const at = from + (T[k] + 1) / 2 * long, i = Math.min(m - 2, Math.floor(at)), f = at - i; if (hair[i] < least) least = hair[i]; vx[k] = X[i] + (X[i + 1] - X[i]) * f; vy[k] = Y[i] + (Y[i + 1] - Y[i]) * f; }
      if ((miss(vx) + miss(vy)) / SPOTS < (.62 * least) ** 2) { const a = from ? from + Math.round(long * .14) : 0, b = from + long < m - 1 ? from + Math.round(long * .86) : m - 1; for (let i = a; i <= b; i++) if (far[i] < share * size) far[i] = share * size; }
      if (from >= m - 1 - long) break;
    }
    if (long === m - 1) break;
  }
  return far;
}

// The smoothest line near these points: it changes its bend as little and as evenly as it can (the third difference), and
// `weight` says how strongly each point holds it. Lines on both sides of a corner know nothing of each other's bend.
const D = [-1, 3, -3, 1];
function smoothest(X, Y, m, weight, stiff, cuts, room) {
  const { a0, a1, a2, a3, x, y } = room; for (let i = 0; i < m; i++) { a0[i] = weight[i]; a1[i] = a2[i] = a3[i] = 0; x[i] = weight[i] * X[i]; y[i] = weight[i] * Y[i]; }
  for (let i = 0, c = 0; i < m - 3; i++) {
    while (c < cuts.length && cuts[c] <= i) c++; if (c < cuts.length && cuts[c] < i + 3) continue; const k = (stiff[i + 1] + stiff[i + 2]) / 2;
    for (let j = 0; j < 4; j++) { a0[i + j] += k * D[j] * D[j]; if (j < 3) a1[i + j] += k * D[j] * D[j + 1]; if (j < 2) a2[i + j] += k * D[j] * D[j + 2]; if (!j) a3[i] += k * D[0] * D[3]; }
  }
  // Solved from one end to the other and back (LDL'), with three neighbours on each side
  for (let i = 0; i < m; i++) {
    const d = a0[i], l1 = a1[i] / d, l2 = a2[i] / d, l3 = a3[i] / d;
    if (i + 1 < m) { a0[i + 1] -= l1 * a1[i]; a1[i + 1] -= l1 * a2[i]; a2[i + 1] -= l1 * a3[i]; x[i + 1] -= l1 * x[i]; y[i + 1] -= l1 * y[i]; }
    if (i + 2 < m) { a0[i + 2] -= l2 * a2[i]; a1[i + 2] -= l2 * a3[i]; x[i + 2] -= l2 * x[i]; y[i + 2] -= l2 * y[i]; }
    if (i + 3 < m) { a0[i + 3] -= l3 * a3[i]; x[i + 3] -= l3 * x[i]; y[i + 3] -= l3 * y[i]; }
    a1[i] = l1; a2[i] = l2; a3[i] = l3; x[i] /= d; y[i] /= d;
  }
  for (let i = m - 2; i >= 0; i--) {
    x[i] -= a1[i] * x[i + 1] + (i + 2 < m ? a2[i] * x[i + 2] : 0) + (i + 3 < m ? a3[i] * x[i + 3] : 0);
    y[i] -= a1[i] * y[i + 1] + (i + 2 < m ? a2[i] * y[i + 2] : 0) + (i + 3 < m ? a3[i] * y[i + 3] : 0);
  }
}

// Pressing and letting go of the button jerks the mouse. Such a tiny hook at an end is not part of the letter.
function hook(X, Y, from, by, reach) {
  const at = k => from + by * k, dx = X[at(3 * reach)] - X[at(reach)], dy = Y[at(3 * reach)] - Y[at(reach)];
  for (let k = reach; k > 0; k--) if (turnOf(X[at(k)] - X[from], Y[at(k)] - Y[from], dx, dy) > 1.9) return k;
  return 0;
}

// `pts` are [x, y, pressure, ...] in page points and `scale` says how many pixels a point is. `amount` goes from 0 to 1.
// `plain`: the writer wants one thickness. `arabic`: written from right to left. `lean`: how the stems of this hand lean, if that is known. `latin`: the page stands upright, so that up and down are what they are for the letters. Answers with the better line, or with the same one when there is nothing to do.
export function neat(pts, { scale, amount = .6, kind = 'pen', width = 1.6, plain = false, arabic = false, lean = null, latin = !arabic }) {
  const n = pts.length / 3; if (n < 4 || !(amount > 0)) return pts;
  let x = new Float64Array(n), y = new Float64Array(n), p = new Float64Array(n); for (let i = 0; i < n; i++) { x[i] = pts[3 * i] * scale; y[i] = pts[3 * i + 1] * scale; p[i] = pts[3 * i + 2]; }
  let all = 0; for (let i = 1; i < n; i++) all += Math.hypot(x[i] - x[i - 1], y[i] - y[i - 1]); const gap = Math.max(GAP, all / MANY); if (gap > FAR) return pts;
  if (all < 14 && Math.max(...x) - Math.min(...x) < 4.5 && Math.max(...y) - Math.min(...y) < 4.5) return [pts.reduce((s, v, i) => i % 3 ? s : s + v, 0) / n, pts.reduce((s, v, i) => i % 3 === 1 ? s + v : s, 0) / n, plain ? p[0] : dotOf(kind)]; // a dot that the mouse smeared
  if (all < 9) return pts; let even = evenly(x, y, p, n, all, gap);

  const reach = Math.min(2, Math.floor(even.m / 14)); if (reach > 0) { const a = hook(even.X, even.Y, 0, 1, reach), b = hook(even.X, even.Y, even.m - 1, -1, reach); if (a || b) even = evenly(even.X.subarray(a, even.m - b), even.Y.subarray(a, even.m - b), even.P.subarray(a, even.m - b), even.m - a - b, (even.m - 1 - a - b) * even.step, gap); }
  const { X, Y, P, m, step } = even; let sx = blur(X, m, 2), sy = blur(Y, m, 2);

  // How large the letters are: from how much the line turns on its way, so a long joined word counts by its letters
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity, turns = 0; const bx = blur(X, m, 12), by = blur(Y, m, 12);
  for (let i = 0; i < m; i++) { if (sx[i] < l) l = sx[i]; if (sx[i] > r) r = sx[i]; if (sy[i] < t) t = sy[i]; if (sy[i] > b) b = sy[i]; if (i > 1) turns += turnOf(bx[i - 1] - bx[i - 2], by[i - 1] - by[i - 2], bx[i] - bx[i - 1], by[i] - by[i - 1]); }
  const size = clamp(Math.min(Math.hypot(r - l, b - t), 2.6 * (m - 1) * step / Math.max(turns, .1)), 8, 240), long = (m - 1) * step, straight = long < 1.2 * Math.hypot(X[m - 1] - X[0], Y[m - 1] - Y[0]);
  const more = latin ? 1.3 : 1; let hair = clamp((.025 + .1 * amount) * more * size, .6 + amount, 9); if (!straight) hair = Math.min(hair, Math.max(1.2, .13 * Math.min(r - l, b - t))); // a long flat word has teeth no higher than this could swallow

  const w = Math.max(2, Math.round(clamp(.2 * size, 5, 16) / step)), part = partsOf(sx, sy, m, Math.max(2.8, .075 * size)), tiny = Math.hypot(r - l, b - t) < 20; let cuts = tips(X, Y, m, w, cornersOf(sx, sy, m, w)); if (tiny) cuts = []; // a hamza has no corners
  // The steps between whole pixels are taken out, and no more than that where the letter is small.
  const x1 = blur(X, m, 1, cuts), y1 = blur(Y, m, 1, cuts); sx = blur(X, m, 2, cuts); sy = blur(Y, m, 2, cuts); for (let i = 0; i < m; i++) { const f = clamp((part[i] - 9) / 14, 0, 1); sx[i] = x1[i] + (sx[i] - x1[i]) * f; sy[i] = y1[i] + (sy[i] - y1[i]) * f; }
  // Every part of the line may stray by as much as its own size bears.
  const hairs = blur(part.map(v => Math.log(clamp((.045 + .1 * amount) * more * v, .45, hair))), m, 2).map(Math.exp);
  // First as smooth as the letters allow, then held more and more where that strays too far
  const room = { a0: new Float64Array(m), a1: new Float64Array(m), a2: new Float64Array(m), a3: new Float64Array(m), x: new Float64Array(m), y: new Float64Array(m) }, weight = new Float64Array(m).fill(1), off = new Float64Array(m), far = blur(reaches(sx, sy, m, size, step, hairs, part).map(Math.log), m, Math.max(2, Math.round((.06 * size / step) ** 2))), stiff = far.map(v => ((.46 + .4 * amount) * Math.exp(v) / (2 * Math.PI * step)) ** 6);
  const pull = new Float64Array(m), hold = (i, o) => { if (o > pull[i]) pull[i] = o; };
  for (const c of cuts) weight[c] = 40; weight[0] = weight[m - 1] = 4;
  for (let k = 0; ; k++) {
    smoothest(sx, sy, m, weight, stiff, cuts, room); let worst = 0; const { x, y } = room;
    for (let i = 0; i < m; i++) { const a = i ? i - 1 : 0, b = i < m - 1 ? i + 1 : i, dx = x[b] - x[a], dy = y[b] - y[a], o = Math.abs((sx[i] - x[i]) * dy - (sy[i] - y[i]) * dx) / (Math.sqrt(dx * dx + dy * dy) || 1e-9) / hairs[i]; off[i] = o; if (o > worst) worst = o; }
    if (worst < 1.08 || k === ROUNDS) break;
    for (let i = 0; i < m; i++) if (off[i] > 1) { hold(i, off[i]); if (i > 0) hold(i - 1, .8 * off[i]); if (i < m - 1) hold(i + 1, .8 * off[i]); if (i > 1) hold(i - 2, .5 * off[i]); if (i < m - 2) hold(i + 2, .5 * off[i]); }
    for (let i = 0; i < m; i++) if (pull[i] > 1) { weight[i] = Math.min(1e9, weight[i] * Math.min(30, pull[i] ** 4)); pull[i] = 0; }
  }
  x = room.x; y = room.y; seal(x, y, m, step, size, 1); seal(x, y, m, step, size, -1); const bare = !cuts.length && straighten(x, y, m, hair / more, latin && all < 90 ? lean : null /* a longer line is no letter, but an axis or a frame */); let full = null; if (latin) if (bare) full = new Uint8Array(m).fill(1); else { bowls(x, y, m, step, size, amount, hair); full = stand(x, y, m, step, size, amount, lean); } p = pressures(x, y, P, m, step, size, cuts, amount, kind, plain, width * scale, arabic, latin, full);

  // Only as many positions as the line needs: a straight bit can do with a third of them. A corner is given twice, which keeps it sharp.
  const out = [], put = i => out.push(x[i] / scale, y[i] / scale, p[i]); let last = 0, bent = 0, next = 0; put(0);
  for (let i = 1; i < m - 1; i++) {
    if (i === cuts[next]) { put(i); put(i); next++; last = i; bent = 0; continue; } bent += turnOf(x[i] - x[i - 1], y[i] - y[i - 1], x[i + 1] - x[i], y[i + 1] - y[i]);
    if (i - last >= 4 || bent > .22 || Math.abs(p[i] - p[last]) > .06 || i < 3 || i > m - 4 || cuts[next] - i < 3 || next && i - cuts[next - 1] < 3) { put(i); last = i; bent = 0; }
  }
  put(m - 1); return out;
}

// A loop that begins or ends a letter, as in م, ه, و, o or e, and nearly met the line is closed: its loose end bends over until
// it touches. Nothing happens to a letter that is open, like a ح, a د or a c.
function seal(x, y, m, step, size, way) {
  const at = k => way > 0 ? k : m - 1 - k, X = x[at(0)], Y = y[at(0)]; let l = X, r = X, t = Y, b = Y, turn = 0, best = 0, near = Infinity, wide = 0;
  for (let k = 1; k < m; k++) {
    const i = at(k), j = at(k - 1); l = Math.min(l, x[i]); r = Math.max(r, x[i]); t = Math.min(t, y[i]); b = Math.max(b, y[i]); if (k > 1) { const h = at(k - 2), ax = x[j] - x[h], ay = y[j] - y[h], bx = x[i] - x[j], by = y[i] - y[j]; turn += Math.atan2(ax * by - ay * bx, ax * bx + ay * by); }
    if (k * step > Math.max(200, 5 * size) || Math.abs(turn) > 8) break; if (Math.abs(turn) < 3.6) continue; const d = Math.hypot(x[i] - X, y[i] - Y); if (d < near || k === m - 1 && d < .24 * Math.min(r - l, b - t)) { near = d; /* and where the end is close enough, it is the end that is met */ best = k; wide = Math.min(r - l, b - t); }
  }
  if (!best || near < .3 || near > .24 * wide) return;
  // A line that goes on round the same middle once more is a spiral, and nothing in it is to be closed. A letter leaves its loop.
  { let cx = 0, cy = 0, on = 0; for (let k = 0; k <= best; k++) { cx += x[at(k)] / (best + 1); cy += y[at(k)] / (best + 1); } for (let k = best + 1; k < m; k++) { const i = at(k), j = at(k - 1), ax = x[j] - cx, ay = y[j] - cy, bx = x[i] - cx, by = y[i] - cy; on += Math.atan2(ax * by - ay * bx, ax * bx + ay * by); if (Math.abs(on) > 5.5) return; } }
  const dx = x[at(best)] - X, dy = y[at(best)] - Y, to = Math.max(2, Math.floor(best * .45));
  for (let k = 0; k < to; k++) { const f = 1 - k / to, s = f * f * (3 - 2 * f); x[at(k)] += dx * s; y[at(k)] += dy * s; }
}

// A stroke that is straight, such as a stem or the bars of =, loses most of its bow, and is brought closer to level or upright
// when it nearly is.
const RIGHT = Math.PI / 2, NEARLY = .15;
function straighten(x, y, m, hair, slant) {
  const dx = x[m - 1] - x[0], dy = y[m - 1] - y[0], long = Math.hypot(dx, dy) || 1e-9; for (let i = 1; i < m - 1; i++) if (Math.abs((x[i] - x[0]) * dy - (y[i] - y[0]) * dx) / long > Math.max(hair, .06 * long)) return false;
  const lean = Math.atan2(dy, dx), side = Math.round(lean / RIGHT), by = side * RIGHT - lean + (side % 2 && slant ? Math.atan(slant) : 0); // an l stands as the other stems do
  const turn = Math.abs(by) > NEARLY ? 0 : Math.sign(by) * Math.min(.8 * Math.abs(by), 3 * hair / long), c = Math.cos(turn), s = Math.sin(turn), mx = (x[0] + x[m - 1]) / 2, my = (y[0] + y[m - 1]) / 2;
  const bow = x.map((v, i) => (v - x[0]) * dy - (y[i] - y[0]) * dx); for (let i = 0; i < m; i++) { const a = x[i] - mx, b = y[i] - my, off = .6 * bow[i] / long / long; const u = a - off * dy, v = b + off * dx; x[i] = mx + u * c - v * s; y[i] = my + u * s + v * c; } // and most of its bow goes
  return true;
}

/* The stems of Latin letters: the back of a d, the legs of an n, the way down in an l. They carry the look of a word. In a calm hand
   they are straight and lean all alike, and a mouse does neither. */
const STEEP = 1.15;
// Where a line runs up or down without bending much, as [from, to, how it leans]
function stemsOf(x, y, m, least) {
  const out = [], way = i => { const a = Math.max(0, i - 2), b = Math.min(m - 1, i + 2), dx = x[b] - x[a], dy = y[b] - y[a]; return Math.abs(dy) > STEEP * Math.abs(dx) ? Math.sign(dy) : 0; };
  for (let i = 0; i < m; i++) {
    const w = way(i); if (!w) continue; let j = i; while (j + 1 < m && way(j + 1) === w) j++; let a = i, b = j; i = j;
    for (let k = 0; k < 9 && Math.abs(y[b] - y[a]) >= least; k++) { // its ends bend away into the next part of the letter; they are left out
      const dx = x[b] - x[a], dy = y[b] - y[a], long = Math.hypot(dx, dy); let most = 0, at = a; for (let q = a + 1; q < b; q++) { const o = Math.abs((x[q] - x[a]) * dy - (y[q] - y[a]) * dx) / long; if (o > most) { most = o; at = q; } }
      if (most < .07 * long) { out.push([a, b, -dx / dy, w]); break; } if (at - a < b - at) a += Math.max(1, Math.round(.08 * (b - a))); else b -= Math.max(1, Math.round(.08 * (b - a)));
    }
  }
  return out;
}

/* The round of an o, and of the a, d, g, b, p and q made with one. The line goes once round, turning one way; what it goes round in is
   drawn towards an egg: the two slowest waves of its way, and little of the rest, which is where the dents are. */
function bowls(x, y, m, step, size, amount, hair) {
  const w = Math.max(1, Math.round(3 / step)), turn = new Float64Array(m); for (let i = w; i < m - w; i++) { const ax = x[i] - x[i - w], ay = y[i] - y[i - w], bx = x[i + w] - x[i], by = y[i + w] - y[i]; turn[i] = Math.atan2(ax * by - ay * bx, ax * bx + ay * by) / w; }
  for (let from = 0; from < m - 8;) {
    const sign = Math.sign(turn[from + w]) || 1; let sum = 0, back = 0, best = 0, near = Infinity, to = from, l = x[from], r = l, t = y[from], b = t;
    for (let i = from; i < m; i++) { const v = turn[i] * sign; if (v < 0) { back -= v; if (back > .5) break; } else back = Math.max(0, back - v / 2); if (v > 1.2) break; sum += v; l = Math.min(l, x[i]); r = Math.max(r, x[i]); t = Math.min(t, y[i]); b = Math.max(b, y[i]); to = i; if (sum > 4.9 && sum < 7.4) { const d = Math.hypot(x[i] - x[from], y[i] - y[from]); if (d < near) { near = d; best = i; } } if (sum > 7.4) break; }
    const n = best - from, wide = Math.min(r - l, b - t); if (!best || near > .3 * wide || wide < 7 || wide > 1.6 * size || n < 10) { from += Math.max(2, Math.round(4 / step)); continue; }
    const wave = (v, h) => { let c = 0, s = 0; for (let k = 0; k < n; k++) { const q = 2 * Math.PI * h * k / n, f = v[from + k] - (v[from + n] - v[from]) * k / n; c += f * Math.cos(q); s += f * Math.sin(q); } return [2 * c / n, 2 * s / n]; }, mean = v => { let s = 0; for (let k = 0; k < n; k++) s += v[from + k] - (v[from + n] - v[from]) * k / n; return s / n; };
    const list = [x, y].map(v => ({ v, m: mean(v), a: wave(v, 1), b: wave(v, 2), gap: v[from + n] - v[from] })), D = [new Float64Array(n + 1), new Float64Array(n + 1)]; let most = 0;
    for (let k = 0; k <= n; k++) { list.forEach(({ v, m, a, b, gap }, i) => { const q = 2 * Math.PI * k / n; D[i][k] = m + a[0] * Math.cos(q) + a[1] * Math.sin(q) + .55 * (b[0] * Math.cos(2 * q) + b[1] * Math.sin(2 * q)) + gap * k / n - v[from + k]; }); most = Math.max(most, Math.hypot(D[0][k], D[1][k])); }
    const strong = (.45 + .5 * amount) * Math.min(1, 1.5 * hair / Math.max(most, 1e-6)), open = from < 3, shut = best > m - 4; for (let k = 0; k <= n; k++) { const e = Math.min(open ? 1 : k / (.16 * n), shut ? 1 : (n - k) / (.16 * n), 1), f = strong * e * e * (3 - 2 * e); x[from + k] += f * D[0][k]; y[from + k] += f * D[1][k]; }
    from = best;
  }
}
const middleOf = list => { list.sort((a, b) => a[0] - b[0]); let all = 0, sum = 0; for (const q of list) all += q[1]; for (const q of list) if ((sum += q[1]) >= all / 2) return q[0]; return null; };
function stand(x, y, m, step, size, amount, lean) {
  const stems = stemsOf(x, y, m, Math.max(8, .42 * size)); if (!stems.length) return null; const down = stems.filter(s => s[3] > 0 && Math.abs(s[2]) < .6).map(s => [s[2], Math.abs(y[s[1]] - y[s[0]])]);
  // They come to lean as the others do: those of this word, and those written before it. What leans far more was meant to, as in a w.
  const own = down.length ? middleOf(down) : null, like = own === null ? lean : lean === null ? down.length > 1 ? own : null : Math.abs(own - lean) < .2 ? (own * Math.min(3, down.length) + lean * 4) / (Math.min(3, down.length) + 4) : own;
  // The stem of an i or an n may be written upwards; it is one of the stems all the same, and as full as they are.
  const full = new Uint8Array(m), hand = like ?? lean ?? 0; for (const [a, b, one, w] of stems) if (w < 0 && Math.abs(one - hand) < .15) full.fill(1, a, b + 1);
  const at = [], by = []; for (const [a, b, own, w] of stems) {
    const dx = x[b] - x[a], dy = y[b] - y[a], long = Math.hypot(dx, dy), n = b - a, flat = .45 + .5 * amount; const off = new Float64Array(n + 1); for (let i = 0; i <= n; i++) off[i] = ((x[a + i] - x[a]) * dy - (y[a + i] - y[a]) * dx) / long;
    for (let i = 1; i < n; i++) { const e = Math.min(1, Math.min(i, n - i) / Math.max(1, .28 * n)), f = flat * e * e * (3 - 2 * e) * off[i] / long; x[a + i] -= f * dy; y[a + i] += f * dx; }
    const miss = like === null || w < 0 ? 0 : like - own, turn = Math.abs(miss) < .22 ? miss * (.35 + .55 * amount) * (down.length > 2 ? .6 : 1) * Math.min(1, (.22 - Math.abs(miss)) / .07) : 0, half = -turn * dy / 2; at.push(a, b); by.push(-half, half);
  }
  // What lies between two stems goes along with both
  for (let i = 0, k = 0; i < m; i++) { while (k < at.length && at[k] < i) k++; const l = Math.max(0, k - 1), r = Math.min(at.length - 1, k), f = at[r] === at[l] ? 0 : clamp((i - at[l]) / (at[r] - at[l]), 0, 1), inside = l % 2 === 0 && r === l + 1; x[i] += by[l] + (by[r] - by[l]) * (inside ? f : f * f * (3 - 2 * f)); }
  return full;
}
// How the stems of a finished line lean, for the next one: [lean, how much that says], or null
export function leanOf(pts, scale) {
  const n = pts.length / 3; if (n < 4) return null; const X = new Float64Array(n), Y = new Float64Array(n), P = new Float64Array(n); let all = 0; for (let i = 0; i < n; i++) { X[i] = pts[3 * i] * scale; Y[i] = pts[3 * i + 1] * scale; if (i) all += Math.hypot(X[i] - X[i - 1], Y[i] - Y[i - 1]); }
  if (all < 14 || all > 4000) return null; const { X: x, Y: y, m } = evenly(X, Y, P, n, all, GAP), down = stemsOf(x, y, m, 10).filter(s => s[3] > 0 && Math.abs(s[2]) < .45).map(s => [s[2], Math.abs(y[s[1]] - y[s[0]])]); return down.length ? [middleOf(down), down.length] : null;
}


/* A hand slows down in a bend and flies along a straight, and ink follows. A mouse tells nothing of that, so the thickness
   comes from the bends of the new line, and it is as calm as the line itself. Arabic is written with a broad edge: what runs
   along the line of writing is full, and what stands upright is slender. Latin is the other way round: a pen is pressed on the way
   down, and goes up and across lightly; a stem is full whichever way it was written. */
const LIFE = { pen: .3, fountain: .34, calligraphy: .1, brush: .36, pencil: .3 };
function pressures(x, y, P, m, step, size, cuts, amount, kind, plain, thick, arabic, latin, full) {
  if (plain || !lawOf(kind).more) return blur(P, m, 4);
  let pace = 0; for (let i = 0; i < m; i++) pace += P[i] / m; // a quick word is finer than a slow one, but one word has one ink: a mouse runs and stops for reasons of its own
  const life = (LIFE[kind] ?? .3) * Math.min(1, amount * 1.4), v = new Float64Array(m), w = Math.max(1, Math.round(.1 * size / step));
  for (let i = 0; i < m; i++) { const a = Math.max(0, i - w), b = Math.min(m - 1, i + w), bend = a < i && i < b ? turnOf(x[i] - x[a], y[i] - y[a], x[b] - x[i], y[b] - y[i]) / ((b - a) / 2 * step) * size : 0; v[i] = clamp(Math.cbrt(bend) / 1.5 - .75, -.12, .5); const dx = x[b] - x[a], dy = y[b] - y[a], long = Math.hypot(dx, dy) || 1; if (arabic) v[i] = .45 * v[i] + (Math.abs(dx) / long - .52); else if (latin) v[i] = .35 * v[i] + (dy > 0 ? 1.15 * dy : full?.[i] ? -1.15 * dy : .75 * dy) / long - .1; }
  const calm = blur(v, m, Math.max(4, Math.round((.16 * size / step) ** 2))), end = Math.max(1, Math.min(m / 3, (1.6 * thick + .1 * size) / step));
  const ends = handOf(kind).to ? 0 : .8; for (let i = 0; i < m; i++) { const e = Math.min(1, Math.min(i, m - 1 - i) / end), lift = (1 - e * (2 - e)) * ends; v[i] = clamp(pace + life * (calm[i] - lift), .02, 1); }
  return v;
}
