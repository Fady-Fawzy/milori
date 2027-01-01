// What an eraser touches, and what is left of a line after it. A rub is a list of short paths [ax, ay, bx, by] of a round
// eraser, all in points on the page. A line is cut exactly where the eraser's edge meets its ink, at any thickness.
// This runs in every frame of a rub over every line nearby, so it makes no lists it can do without.
import { lawOf } from './kinds.js';

const FINE = .12;   // points; how far a line's positions may lie from its drawn curve before a cut. On a small sheet a little more cannot be seen.
const CRUMB = .3;   // points; a shorter leftover is swept away

// From a spot to a straight path, and between two straight paths
function toPath(x, y, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy; let t = l ? ((x - ax) * dx + (y - ay) * dy) / l : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
  x -= ax + t * dx; y -= ay + t * dy; return Math.sqrt(x * x + y * y);
}
const side = (ax, ay, bx, by, x, y) => (bx - ax) * (y - ay) - (by - ay) * (x - ax);
function between(ax, ay, bx, by, cx, cy, dx, dy) {
  if (side(ax, ay, bx, by, cx, cy) * side(ax, ay, bx, by, dx, dy) < 0 && side(cx, cy, dx, dy, ax, ay) * side(cx, cy, dx, dy, bx, by) < 0) return 0;
  return Math.min(toPath(ax, ay, cx, cy, dx, dy), toPath(bx, by, cx, cy, dx, dy), toPath(cx, cy, ax, ay, bx, by), toPath(dx, dy, ax, ay, bx, by));
}
const dot = pts => { for (let i = 3; i < pts.length; i += 3) if (Math.abs(pts[i] - pts[0]) + Math.abs(pts[i + 1] - pts[1]) > 1e-3) return false; return true; };

/* One straight piece of a line and one straight move of the eraser, side by side in a fixed place: loose numbers would each
   take a bit of memory, millions of them in one rub, and the browser would stop in the middle of it to tidy up. */
const P = new Float64Array(16), [X, Y, DX, DY, NX, NY, DNX, DNY, H, DH, AX, AY, BX, BY, R, OFF] = P.keys(); let edged = false; // a broad edge reaches from -N to +N, with H around it; a round nib is only H
// How far a spot of the piece is from the eraser's edge; below 0 it is under it. Along a straight piece this falls and then
// rises, so what is under the eraser is one stretch, and all of the piece when both its ends are.
function off(u) {
  const x = P[X] + u * P[DX], y = P[Y] + u * P[DY], ax = P[AX], ay = P[AY];
  if (edged) { const nx = P[NX] + u * P[DNX], ny = P[NY] + u * P[DNY]; P[OFF] = between(x - nx, y - ny, x + nx, y + ny, ax, ay, P[BX], P[BY]) - P[H] - u * P[DH] - P[R]; return; }
  const dx = P[BX] - ax, dy = P[BY] - ay, l = dx * dx + dy * dy; let t = l ? ((x - ax) * dx + (y - ay) * dy) / l : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
  const ex = x - ax - t * dx, ey = y - ay - t * dy; P[OFF] = Math.sqrt(ex * ex + ey * ey) - P[H] - u * P[DH] - P[R];
}
function edge(i, o) { for (let n = 0; n < 16; n++) { const m = (i + o) / 2; off(m); if (P[OFF] < 0) i = m; else o = m; } return o; }
function inside() { let a = 0, b = 1; for (let n = 0; n < 20; n++) { const u = a + (b - a) / 3, v = b - (b - a) / 3; off(u); const f = P[OFF]; if (f < 0) return u; off(v); const g = P[OFF]; if (g < 0) return v; if (f <= g) b = v; else a = u; } return -1; }

// The parts of a line under the eraser, as [from, to] counted in positions: 2.5 is halfway from the third to the fourth.
function holesOf({ tool, width, nib = 0 }, pts, rubs, r) {
  const holes = [], half = width / 2, last = pts.length / 3 - 1, law = lawOf(tool), { flat, thin = 0 } = law, base = half * law.base, more = half * law.more; // half as thick as the line, at no pressure, and what pressure adds
  const ex = Math.cos(nib * Math.PI / 180) * (1 - thin), ey = Math.sin(nib * Math.PI / 180) * (1 - thin); edged = !!flat || thin > 0;
  if (dot(pts)) { const h = base + more * pts[2], x = pts[0], y = pts[1], nx = ex * h, ny = ey * h; for (const q of rubs) if ((thin ? between(x - nx, y - ny, x + nx, y + ny, q[0], q[1], q[2], q[3]) + h - thin * h : toPath(x, y, q[0], q[1], q[2], q[3])) < r + h) { holes.push([0, 0]); break; } return holes; }
  const far = r + base + more; let L = Infinity, T = Infinity, W = -Infinity, B = -Infinity;
  for (let j = 0; j < rubs.length; j++) { const q = rubs[j]; L = Math.min(L, q[0] - far, q[2] - far); W = Math.max(W, q[0] + far, q[2] + far); T = Math.min(T, q[1] - far, q[3] - far); B = Math.max(B, q[1] + far, q[3] + far); }
  P[R] = r;
  for (let i = 0; i < last; i++) {
    const k = 3 * i, x = pts[k], y = pts[k + 1], x2 = pts[k + 3], y2 = pts[k + 4];
    if (x < L && x2 < L || x > W && x2 > W || y < T && y2 < T || y > B && y2 > B) continue;
    const dx = x2 - x, dy = y2 - y, l = Math.sqrt(dx * dx + dy * dy); if (l < 1e-6) continue;
    const h = base + more * pts[k + 2], h2 = base + more * pts[k + 5], reach = r + Math.max(h, h2);
    P[X] = x; P[Y] = y; P[DX] = dx; P[DY] = dy; P[H] = h; P[DH] = h2 - h;
    if (flat) { P[NX] = -dy / l * half; P[NY] = dx / l * half; P[DNX] = P[DNY] = P[H] = P[DH] = 0; } else if (thin) { P[NX] = ex * h; P[NY] = ey * h; P[DNX] = ex * (h2 - h); P[DNY] = ey * (h2 - h); P[H] = thin * h; P[DH] = thin * (h2 - h); }
    for (let j = 0; j < rubs.length; j++) {
      const q = rubs[j]; if (between(x, y, x2, y2, q[0], q[1], q[2], q[3]) >= reach) continue;
      P[AX] = q[0]; P[AY] = q[1]; P[BX] = q[2]; P[BY] = q[3]; off(0); const a = P[OFF] < 0; off(1); const b = P[OFF] < 0; if (a && b) { holes.push([i, i + 1]); break; }
      const mid = a ? 0 : b ? 1 : inside(); if (mid >= 0) holes.push([a ? i : i + edge(mid, 0), b ? i + 1 : i + edge(mid, 1)]);
    }
  }
  return holes;
}

/* A line is drawn as a smooth curve near its positions, inside its corners. So before anything is touched or cut, the
   positions are brought onto the curve, without changing it: each step doubles them and brings them four times closer (Chaikin). */
function bend(pts) {
  let most = 0;
  for (let i = 3; i < pts.length - 3; i += 3) {
    const x = pts[i], y = pts[i + 1], ax = (pts[i - 3] - x) / 2, ay = (pts[i - 2] - y) / 2, dx = (pts[i + 3] - x) / 2 - ax, dy = (pts[i + 4] - y) / 2 - ay, l = dx * dx + dy * dy; let t = l ? -(ax * dx + ay * dy) / l : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = ax + t * dx, ey = ay + t * dy, d = ex * ex + ey * ey; if (d > most) most = d;
  }
  return Math.sqrt(most) / 2;
}
function finer(pts) {
  const n = pts.length / 3, out = new Float32Array(6 * n); out[0] = pts[0]; out[1] = pts[1]; out[2] = pts[2]; let at = 3;
  for (let k = 0; k < 3 * n - 3; k += 3) { for (let c = k; c < k + 3; c++) out[at++] = pts[c] * .75 + pts[c + 3] * .25; for (let c = k; c < k + 3; c++) out[at++] = pts[c] * .25 + pts[c + 3] * .75; }
  for (let c = 3 * n - 3; c < 3 * n; c++) out[at++] = pts[c]; return out;
}
// Quick look: could the eraser reach any of this line?
function close(pts, rubs, reach) {
  if (pts.length === 3) return true; let L = Infinity, T = Infinity, R = -Infinity, B = -Infinity;
  for (const q of rubs) { L = Math.min(L, q[0] - reach, q[2] - reach); R = Math.max(R, q[0] + reach, q[2] + reach); T = Math.min(T, q[1] - reach, q[3] - reach); B = Math.max(B, q[1] + reach, q[3] + reach); }
  for (let i = 0; i < pts.length - 3; i += 3) if (!(pts[i] < L && pts[i + 3] < L || pts[i] > R && pts[i + 3] > R || pts[i + 1] < T && pts[i + 4] < T || pts[i + 1] > B && pts[i + 4] > B)) for (const q of rubs) if (between(pts[i], pts[i + 1], pts[i + 3], pts[i + 4], q[0], q[1], q[2], q[3]) < reach) return true;
  return false;
}
// The parts that are touched, and the positions they are counted in; null when there are none
function reached(stroke, rubs, r, fine = FINE) {
  let { pts, off } = stroke.near ??= { pts: stroke.pts, off: bend(stroke.pts) };
  if (off > fine) { if (!close(pts, rubs, r + off + stroke.width)) return null; for (let i = 0; i < 5 && off > fine; i++) { pts = finer(pts); off = bend(pts); stroke.near = { pts, off }; } }
  const holes = holesOf(stroke, pts, rubs, r); return holes.length ? { pts, holes } : null;
}
export const touches = (stroke, rubs, r) => !!reached(stroke, rubs, r);

// What is left of a stroke's positions: null when it was not touched, else a list of lines, which is empty when all is gone.
export function cut(stroke, rubs, r, scale = 1) {
  const found = reached(stroke, rubs, r, Math.min(.25, FINE / Math.min(1, scale))); if (!found) return null;
  const { pts, holes } = found, last = pts.length / 3 - 1, left = []; let from = 0; if (dot(pts)) return left;
  const spot = (out, at, u) => { const i = Math.min(last - 1, Math.floor(u)), t = u - i, k = 3 * i; for (let c = 0; c < 3; c++) out[at + c] = pts[k + c] * (1 - t) + pts[k + 3 + c] * t; };
  const keep = (a, b) => {
    if (b - a < 1e-6) return;
    const i = Math.floor(a + 1e-4) + 1, j = Math.max(i, Math.ceil(b - 1e-4)), out = new Float32Array(3 * (j - i) + 6); spot(out, 0, a); out.set(pts.subarray(3 * i, 3 * j), 3); spot(out, out.length - 3, b);
    let long = 0; for (let n = 3; n < out.length && long < CRUMB; n += 3) long += Math.hypot(out[n] - out[n - 3], out[n + 1] - out[n - 2]);
    if (long >= CRUMB) left.push(out);
  };
  holes.sort((a, b) => a[0] - b[0]); for (const [a, b] of holes) { if (a > from) keep(from, a); if (b > from) from = b; }
  keep(from, last); return left;
}
