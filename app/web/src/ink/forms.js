// Shapes that are drawn from one corner to the other. Each is one line of ink, [[x, y], ...], with a corner given twice, which keeps it
// sharp. So they are erased, moved, coloured, undone and saved like anything that was written.
import { straight } from './snap.js';

export const FORMS = [['line', 'Line'], ['arrow', 'Arrow'], ['twoway', 'Two-way arrow'], ['axes', 'Axes'], ['box', 'Rectangle'], ['ellipse', 'Ellipse'], ['triangle', 'Triangle'], ['diamond', 'Diamond']];
const HEAD = 15, SPREAD = 27 * Math.PI / 180, ROUND = 64; // CSS pixels an arrowhead is long at least, how far it opens to each side, and the corners of an ellipse
export const SIZE = [170, 110];                            // CSS pixels of a shape that was only tapped down

const twice = list => list.flatMap(p => [p, p]), closed = list => twice([...list, list[0]]);
// The two sides of an arrowhead at `z`, for a line that comes from `a`. The pen goes back over the point, so all of it is one line.
function head([ax, ay], [x, y], long) {
  const t = Math.atan2(y - ay, x - ax), side = s => [x - long * Math.cos(t + s * SPREAD), y - long * Math.sin(t + s * SPREAD)]; return [[x, y], side(1), [x, y], side(-1)];
}
const longOf = (l, { unit, width }) => Math.min(.4 * l, Math.max(HEAD * unit, 4.2 * width));

// From `a` to `z`. With `even` (Shift) as wide as high, or a line in one of eight directions. `unit` is one CSS pixel, and `width` how thick the ink is.
export function form(kind, a, z, even, look) {
  let [x0, y0] = a, [x1, y1] = z, w = x1 - x0, h = y1 - y0; const l = Math.hypot(w, h);
  if (kind === 'line' || kind === 'arrow' || kind === 'twoway') {
    if (even) { const t = Math.round(Math.atan2(h, w) / (Math.PI / 4)) * Math.PI / 4; z = [x0 + l * Math.cos(t), y0 + l * Math.sin(t)]; } else z = straight(a, z)[1];
    if (kind === 'line') return [a, z]; const long = longOf(l, look); return kind === 'arrow' ? twice([a, ...head(a, z, long)]) : twice([head(z, a, long)[1], a, head(z, a, long)[3], a, ...head(a, z, long)]);
  }
  if (kind === 'axes') { // the corner where both begin, or with Shift crossing in the middle
    const [L, R] = [Math.min(x0, x1), Math.max(x0, x1)], [T, B] = [Math.min(y0, y1), Math.max(y0, y1)], long = longOf(Math.min(R - L, B - T), look), o = [even ? (L + R) / 2 : L, even ? (T + B) / 2 : B];
    return twice([[L, o[1]], ...head([L, o[1]], [R, o[1]], long), [R, o[1]], o, ...(even ? [[o[0], B]] : []), ...head([o[0], B], [o[0], T], long)]);
  }
  if (even) { const side = Math.max(Math.abs(w), Math.abs(h)); w = side * (Math.sign(w) || 1); h = side * (Math.sign(h) || 1); x1 = x0 + w; y1 = y0 + h; }
  const mx = x0 + w / 2, my = y0 + h / 2;
  if (kind === 'ellipse') return Array.from({ length: ROUND + 1 }, (_, i) => { const t = i / ROUND * 2 * Math.PI; return [mx + w / 2 * Math.cos(t), my + h / 2 * Math.sin(t)]; });
  if (kind === 'triangle') return closed([[mx, y0], [x1, y1], [x0, y1]]);
  if (kind === 'diamond') return closed([[mx, y0], [x1, my], [mx, y1], [x0, my]]);
  return closed([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
}
