// The paper of the whiteboard. It has no end: wherever the window stands, the lines that belong there are drawn, each on whole
// pixels, so that all of them look equally sharp at any size. The same is drawn on the screen, in pictures and in films.
export const SHEET = [1000, 700];  // a page of the whiteboards that still had pages. The unit has stayed the same
export const PITCH = 760;          // from one of those pages to the next, now that they lie on one board. Their lines go on without a break, for it is a multiple of 40
export const PAPERS = [['blank', 'Blank'], ['ruled', 'Ruled'], ['grid', 'Grid'], ['dots', 'Dotted']];
export const FIELD = '#ffffff', STEP = 40, ONE = .5; // the colour of the paper, the units from line to line, and the CSS pixels a unit has at 100 %
export const KINDS = { blank: null, ruled: { color: '#c4d0d8', phase: 20 }, grid: { color: '#d5dcdf', phase: 0, both: true }, dots: { color: '#a3adaa', phase: 20, both: true, dot: true } };
// The same four in black. On these all ink is seen as light as it has to be (`onDark` in shape.js); what is kept stays as it was written.
export const NIGHT = '#0f1211', LINES = { blank: null, ruled: '#2b3532', grid: '#222b28', dots: '#4b5753' }; for (const [k, color] of Object.entries(LINES)) KINDS[`${k}-dark`] = { ...KINDS[k], color, field: NIGHT, bare: !color };
export const isDark = kind => /-dark$/.test(kind ?? ''), formOf = kind => (kind ?? 'dots').replace(/-dark$/, '');
// A stroke of a page from then, in its place on the one board
export const onOne = s => s.page ? { ...s, page: 0, pts: s.pts.map((v, i) => i % 3 === 1 ? v + s.page * PITCH : v) } : s;

const CLOSE = 11, EASE = 7; // CSS pixels: lines nearer to each other than this are not drawn, and those in between come in slowly
const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
let strip = null; // one row of dots, laid down again and again

// The distance between lines at this size, and how much of every second one is seen
export function meshOf(scale) { let step = STEP; while (step * scale < CLOSE) step *= 2; return [step, clamp((step * scale - CLOSE) / EASE, 0, 1)]; }

// Paints w by h pixels of the board. `l` and `t` say which: whole pixels from the middle of the board. A unit is S pixels, and a CSS pixel d of them.
export function drawField(g, kind, l, t, w, h, S, d) {
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; const k = Object.hasOwn(KINDS, kind) && KINDS[kind]; g.fillStyle = k?.field ?? FIELD; g.fillRect(0, 0, w, h); if (!k || k.bare) return;
  const [step, some] = meshOf(S / d), each = (from, size, f) => { for (let j = Math.floor((from / S - k.phase) / step); ; j++) { const at = Math.round((k.phase + j * step) * S) - from; if (at > size + 8) return; if (at > -8 && (some || !(j & 1))) f(at, j & 1); } };
  if (!k.dot) {
    const thick = Math.max(1, Math.round(.8 * d)), half = thick >> 1; g.fillStyle = k.color;
    each(t, h, (y, odd) => { g.globalAlpha = odd ? some : 1; g.fillRect(0, y - half, w, thick); }); if (k.both) each(l, w, (x, odd) => { g.globalAlpha = odd ? some : 1; g.fillRect(x - half, 0, thick, h); }); g.globalAlpha = 1; return;
  }
  const r = clamp(1.7 * S / d, .75, 1.7) * d, high = 2 * Math.ceil(r) + 2, mid = high / 2;
  if (!strip || strip.getContext('2d').isContextLost?.() || strip.width < w || strip.height < 2 * high) strip = new OffscreenCanvas(Math.max(w, strip?.width ?? 0), Math.max(2 * high, strip?.height ?? 0)); const q = strip.getContext('2d'); q.setTransform(1, 0, 0, 1, 0, 0); q.clearRect(0, 0, strip.width, strip.height); q.fillStyle = k.color;
  for (const row of some ? [0, 1] : [0]) for (const pale of some ? [0, 1] : [0]) { q.globalAlpha = row || pale ? some : 1; q.beginPath(); each(l, w, (x, odd) => { if (odd === pale) { q.moveTo(x + r, mid + row * high); q.arc(x, mid + row * high, r, 0, 7); } }); q.fill(); }
  each(t, h, (y, odd) => g.drawImage(strip, 0, odd * high, w, high, 0, y - mid, w, high));
}

/* The paper on the screen: one canvas, a little larger than the window, so that it is drawn anew only now and then while the board is moved */
const MARGIN = 160, GRAIN = 128; // CSS pixels around the window, and pixels by which its size grows
export class Ground {
  el = Object.assign(document.createElement('canvas'), { className: 'paper' }); #g = this.el.getContext('2d'); /* not one without see-through pixels: whenever the graphics chip loses its picture, such a canvas is black, and this one shows the white below it */ #last = null; #key = ''; #X = 0; #Y = 0; #kind = 'dots'; #at = '';
  constructor() { this.el.addEventListener('contextrestored', () => { this.#key = ''; if (this.#last && this.el.isConnected) this.lay(...this.#last); }); }
  get kind() { return this.#kind; } set kind(k) { this.#kind = k; this.#key = ''; }
  // `l` and `t`: the pixels at the window's corner, counted from the middle of the board at the size of now. `place` turns such pixels into a transform on the column.
  lay(...a) {
    const [l, t, w, h, S, d, moving, place] = this.#last = a;
    const m = Math.round(MARGIN * d), W = Math.ceil((w * d + 2 * m) / GRAIN) * GRAIN, H = Math.ceil((h * d + 2 * m) / GRAIN) * GRAIN, key = `${S} ${W} ${H} ${d}`, L = Math.floor(l), T = Math.floor(t);
    if (key !== this.#key || L < this.#X || T < this.#Y || L + w * d + 1 > this.#X + W || T + h * d + 1 > this.#Y + H) {
      if (this.el.width !== W || this.el.height !== H) { this.el.width = W; this.el.height = H; } if (this.el.style.width !== W / d + 'px') this.el.style.width = W / d + 'px'; if (this.el.style.height !== H / d + 'px') this.el.style.height = H / d + 'px';
      this.#key = key; const by = moving ? 0 : m; this.#X = L - by; this.#Y = T - by; drawField(this.#g, this.#kind, this.#X, this.#Y, W, H, S, d);
    }
    const at = place(this.#X, this.#Y); if (at !== this.#at) this.el.style.transform = this.#at = at;
  }
}
