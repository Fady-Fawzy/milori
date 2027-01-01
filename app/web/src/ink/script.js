// Which way someone writes: from left to right, or from right to left as in Arabic. Nothing is read; it shows in how a joined
// word runs, and on which side the next letter is put. Lengths are as they stand on the screen, whatever their unit.
export function shapeOf(x, y, n) {
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity, long = 0; for (let i = 0; i < n; i++) { if (x[i] < l) l = x[i]; if (x[i] > r) r = x[i]; if (y[i] < t) t = y[i]; if (y[i] > b) b = y[i]; if (i) long += Math.hypot(x[i] - x[i - 1], y[i] - y[i - 1]); }
  const over = x[n - 1] - x[0]; return { l, t, r, b, over, bare: long < 1.12 * Math.hypot(over, y[n - 1] - y[0]) };
}
// How much one more stroke says, more than 0 for left to right and less for right to left. A ruled line says nothing, nor does a dot.
export function votes(was, now) {
  const w = now.r - now.l, h = Math.max(now.b - now.t, 1e-6); let sum = 0; if (w < 5 && h < 5) return 0;
  if (!now.bare && w > 1.3 * h && Math.abs(now.over) > .55 * w) sum += Math.sign(now.over) * Math.min(2, .8 * w / h);
  if (was) { const step = (now.l + now.r - was.l - was.r) / 2, high = Math.max(h, was.b - was.t); if (Math.abs(step) > .25 * high && Math.abs(step) < 5 * high && now.t < was.b + .6 * high && now.b > was.t - .6 * high) sum += Math.sign(step); }
  return sum;
}
// Remembers the last few strokes, for older ones count less and less.
export class Way {
  #sum = 0; #was = null;
  constructor(first = 0) { this.#sum = first; }
  get arabic() { return this.#sum < -.9; }
  add(x, y, n) { const now = shapeOf(x, y, n), v = votes(this.#was, now); if (now.r - now.l > 5 || now.b - now.t > 5) this.#was = now; if (v) this.#sum = .75 * this.#sum + v; return this.arabic; }
}
// How the stems of this hand lean: the mean of the last dozen, or null before there are enough of them. A new way of writing takes over soon.
export class Lean {
  #sum = 0; #n = 0;
  get now() { if (this.#n < 1.5) return null; const v = this.#sum / this.#n; return Math.abs(v) < .09 ? 0 : v; } // nearly upright is meant to be upright
  add(one) { if (!one) return; const [lean, many] = one, w = Math.min(3, many); if (this.#n && Math.abs(lean - this.#sum / this.#n) > .3) { this.#sum *= .5; this.#n *= .5; } this.#sum = .92 ** w * this.#sum + lean * w; this.#n = .92 ** w * this.#n + w; }
}
// Someone whose browser speaks a language written from the right most likely writes one too.
export const usual = () => /^(ar|fa|ur|ps|ckb|ug|sd)\b/i.test(globalThis.navigator?.language ?? '') ? -1.2 : 0;
