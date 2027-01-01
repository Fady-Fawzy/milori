// The tooth of the paper under a pencil. A light hand marks only the highest spots, a heavy one fills nearly all of them.
// The grain belongs to the page, not to the line, and has about one grain for each pixel at any zoom, so it stays sharp.
const SIZE = 192, SOFT = .5;
export const LEVELS = 5;
const COVER = [.46, .56, .67, .78, .9], DARK = [.62, .72, .82, .9, .96], DUST = [.24, .33, .44, .56, .7]; // how much is marked, how dark that is, and how dark the hollows in between are
export const levelOf = p => p < 0 ? 0 : p >= 1 ? LEVELS - 1 : p * LEVELS | 0;

// How dark a level is on the whole, for a file that cannot carry the tooth of the paper
export const meanOf = level => { let sum = 0; for (let i = 0; i < 100; i++) sum += Math.max(0, Math.min(1, ((i + .5) / 100 - 1 + COVER[level]) / SOFT + .5)); return DUST[level] + (DARK[level] - DUST[level]) * sum / 100; };

let tooth = null; // the height of every spot, as its rank from 0 to 1; the same everywhere, so ink looks the same in every tab
function paper() {
  let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647, n = SIZE * SIZE, raw = Float32Array.from({ length: n }, rnd), high = new Float32Array(n), at = (x, y) => raw[(y + SIZE) % SIZE * SIZE + (x + SIZE) % SIZE];
  const wide = (x, y) => { const k = 6, i = x / k | 0, j = y / k | 0, u = x / k - i, v = y / k - j, q = (a, b) => at(a % (SIZE / k) * k + 3, b % (SIZE / k) * k + 3); return (q(i, j) * (1 - u) + q(i + 1, j) * u) * (1 - v) + (q(i, j + 1) * (1 - u) + q(i + 1, j + 1) * u) * v; }; // the paper is not equally rough everywhere
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) high[y * SIZE + x] = at(x, y) + .22 * (at(x + 1, y) + at(x, y + 1) + at(x - 1, y) + at(x, y - 1)) + .3 * wide(x, y);
  const order = Uint32Array.from({ length: n }, (_, i) => i).sort((a, b) => high[a] - high[b]); order.forEach((i, rank) => high[i] = rank / n); return high;
}
const made = new Map();
export function grain(g, color, level) {
  const key = color + level; let p = made.get(key);
  if (!p) {
    tooth ??= paper(); if (made.size > 40) made.clear();
    const c = new OffscreenCanvas(SIZE, SIZE), q = c.getContext('2d', { willReadFrequently: true }), pic = q.createImageData(SIZE, SIZE), d = pic.data, v = parseInt(color.slice(1), 16), low = 1 - COVER[level];
    for (let i = 0; i < tooth.length; i++) { const a = (tooth[i] - low) / SOFT + .5; d[4 * i] = v >> 16; d[4 * i + 1] = v >> 8 & 255; d[4 * i + 2] = v & 255; d[4 * i + 3] = 255 * (DUST[level] + (DARK[level] - DUST[level]) * (a < 0 ? 0 : a > 1 ? 1 : a)); }
    q.putImageData(pic, 0, 0); p = g.createPattern(c, 'repeat'); p.k = 0; made.set(key, p);
  }
  const m = g.getTransform(), k = 2 ** -Math.round(Math.log2(Math.hypot(m.a, m.b))); if (p.k !== k) { p.k = k; p.setTransform(new DOMMatrix([k, 0, 0, k, 0, 0])); }
  return p;
}
