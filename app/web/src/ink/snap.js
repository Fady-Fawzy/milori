// Turns a rough drawing into the shape it was meant to be: a line, an arrow, a circle or ellipse, a box, or a triangle.
// Takes and returns [[x, y], ...]. A corner is given twice, which keeps it sharp. Returns null when it is none of these.
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const offLine = (p, a, b) => { const l = dist(a, b); return l < 1e-6 ? dist(p, a) : Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / l; };

function corners(pts, tolerance) { // Ramer-Douglas-Peucker
  let far = 0, at = -1;
  for (let i = 1; i < pts.length - 1; i++) { const d = offLine(pts[i], pts[0], pts.at(-1)); if (d > far) { far = d; at = i; } }
  return far > tolerance ? [...corners(pts.slice(0, at + 1), tolerance).slice(0, -1), ...corners(pts.slice(at), tolerance)] : [pts[0], pts.at(-1)];
}
export function evenly(pts, n) {
  const at = [0]; for (let i = 1; i < pts.length; i++) at.push(at[i - 1] + dist(pts[i - 1], pts[i]));
  const total = at.at(-1), out = [];
  for (let i = 0, k = 0; i < n; i++) { const s = total * i / (n - 1); while (k < pts.length - 2 && at[k + 1] < s) k++; const f = (s - at[k]) / (at[k + 1] - at[k] || 1); out.push([pts[k][0] + (pts[k + 1][0] - pts[k][0]) * f, pts[k][1] + (pts[k + 1][1] - pts[k][1]) * f]); }
  return { out, total };
}
const DEG = Math.PI / 180;

// A line that is nearly level, upright or at 45 degrees becomes exactly that.
export function straight(a, b) {
  const l = dist(a, b), t = Math.atan2(b[1] - a[1], b[0] - a[0]), near = Math.round(t / (45 * DEG)) * 45 * DEG;
  return Math.abs(t - near) < 3 * DEG ? [a, [a[0] + l * Math.cos(near), a[1] + l * Math.sin(near)]] : [a, b];
}

// A shaft, and at its end one or two short strokes that go back beside it. `from` and `to` are the ends of the shaft.
function pointed(pts, total) {
  const c = corners(pts, total * .035); if (c.length < 3 || c.length > 6) return null; const [a, tip] = c, long = dist(a, tip); if (long < total * .42) return null;
  const back = Math.atan2(a[1] - tip[1], a[0] - tip[0]), sides = c.slice(2).filter(p => dist(p, tip) > long * .1), turn = p => { const d = Math.atan2(p[1] - tip[1], p[0] - tip[0]) - back; return Math.atan2(Math.sin(d), Math.cos(d)) / DEG; };
  if (!sides.length || sides.some(p => dist(p, tip) > long * .5 || Math.abs(turn(p)) < 10 || Math.abs(turn(p)) > 78) || sides.length > 1 && !(sides.some(p => turn(p) > 0) && sides.some(p => turn(p) < 0))) return null;
  if (sides.length === 1 && dist(sides[0], tip) > long * .38) return null; // a tick, and not an arrow
  return { kind: 'arrow', from: a, to: straight(a, tip)[1], pts: [a, tip] };
}

export function recognize(raw) {
  if (raw.length < 3) return null;
  const { out: pts, total } = evenly(raw, 72), a = pts[0], z = pts.at(-1), chord = dist(a, z);
  if (total < 12) return null;
  if (total < chord * 1.12 && Math.max(...pts.map(p => offLine(p, a, z))) < chord * .07) return { kind: 'line', pts: straight(raw[0], raw.at(-1)) };
  const arrow = pointed(pts, total); if (arrow) return arrow;
  if (chord > total * .2) return null; // an open curve is left as it was drawn

  const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length, cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  let xx = 0, yy = 0, xy = 0; for (const [x, y] of pts) { xx += (x - cx) ** 2; yy += (y - cy) ** 2; xy += (x - cx) * (y - cy); }
  const tilt = .5 * Math.atan2(2 * xy, xx - yy);
  const along = (t, p) => [(p[0] - cx) * Math.cos(t) + (p[1] - cy) * Math.sin(t), (p[1] - cy) * Math.cos(t) - (p[0] - cx) * Math.sin(t)];
  const back = (t, x, y) => [cx + x * Math.cos(t) - y * Math.sin(t), cy + x * Math.sin(t) + y * Math.cos(t)];
  const frame = t => { const q = pts.map(p => along(t, p)), xs = q.map(p => p[0]), ys = q.map(p => p[1]); return { l: Math.min(...xs), r: Math.max(...xs), t: Math.min(...ys), b: Math.max(...ys), q }; };

  /* Ellipse: how evenly far the points are from the middle, once the box around them is made square */
  const level = Math.abs(((tilt / DEG + 45 + 360) % 90) - 45) < 12 ? 0 : tilt, f = frame(level), w = (f.r - f.l) / 2, h = (f.b - f.t) / 2, mx = (f.l + f.r) / 2, my = (f.t + f.b) / 2;
  const radii = f.q.map(([x, y]) => Math.hypot((x - mx) / w, (y - my) / h)), mean = radii.reduce((s, r) => s + r, 0) / radii.length, uneven = Math.sqrt(radii.reduce((s, r) => s + (r - mean) ** 2, 0) / radii.length);
  /* Corners of the closed drawing. The end is brought back to the start, and a start in the middle of a side is not a corner. */
  const start = pts.reduce((m, p, i) => dist(p, [cx, cy]) > dist(pts[m], [cx, cy]) ? i : m, 0), ring = [...pts.slice(start), ...pts.slice(1, start + 1)];
  const c = corners(ring, Math.hypot(w, h) * .2).slice(0, -1);
  // Where the drawing began and ended there can be two corners side by side. They are one.
  for (let i = c.length - 1; i >= 0 && c.length > 3; i--) { const j = (i + 1) % c.length; if (dist(c[i], c[j]) < Math.hypot(w, h) * .36) { c[i] = dist(c[i], [cx, cy]) > dist(c[j], [cx, cy]) ? c[i] : c[j]; c.splice(j, 1); } }
  const angle = i => { const p = c[(i + c.length - 1) % c.length], q = c[i], r = c[(i + 1) % c.length], d = Math.abs(Math.atan2(p[1] - q[1], p[0] - q[0]) - Math.atan2(r[1] - q[1], r[0] - q[0])) / DEG; return d > 180 ? 360 - d : d; };
  for (let i = c.length - 1; i >= 0 && c.length > 3; i--) if (angle(i) > 152) c.splice(i, 1); // a point on a side is not a corner
  const closed = list => [...list, list[0]].flatMap(p => [p, p]);

  if (uneven < .085 && !(c.length === 4 && uneven > .065)) {
    const round = Math.min(w, h) / Math.max(w, h) > .86, rx = round ? (w + h) / 2 : w, ry = round ? (w + h) / 2 : h, [ox, oy] = back(level, mx, my), n = 64;
    return { kind: round ? 'circle' : 'ellipse', pts: Array.from({ length: n + 1 }, (_, i) => { const t = i / n * 2 * Math.PI, x = rx * Math.cos(t), y = ry * Math.sin(t); return [ox + x * Math.cos(level) - y * Math.sin(level), oy + x * Math.sin(level) + y * Math.cos(level)]; }) };
  }
  if (c.length === 4 && [0, 1, 2, 3].every(i => Math.abs(angle(i) - 90) < 24)) {
    const side = Math.atan2(c[1][1] - c[0][1], c[1][0] - c[0][0]), lean = ((side / DEG + 45 + 720) % 90 - 45) * DEG, t = Math.abs(lean) < 9 * DEG ? 0 : lean, g = frame(t);
    // The middle of each side, not the furthest point, so a small overshoot does not make the box bigger.
    const m = (k, low) => { const v = g.q.map(p => p[k]).sort((p, q) => p - q), n = Math.round(v.length * .1); return low ? v[n] : v.at(-1 - n); };
    const l = m(0, true), r = m(0, false), u = m(1, true), d = m(1, false);
    return { kind: 'box', pts: closed([back(t, l, u), back(t, r, u), back(t, r, d), back(t, l, d)]) };
  }
  if (c.length === 3) return { kind: 'triangle', pts: closed(c) };
  return null;
}
