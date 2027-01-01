// The letters of a font of this computer, as outlines. A page may not read font files, but it may draw with them: each letter is
// drawn large once, and the line around it is followed. From these outlines a small font is made that goes into the PDF, so the
// words in it are real words, and stay sharp at any size.
const EM = 256, UNITS = 2048, STRAY = .11; // pixels a letter is drawn at, units of the font made from it, and how far a line may stray, in pixels
const canvas = new OffscreenCanvas(8, 8), pen = canvas.getContext('2d', { willReadFrequently: true });
const ARABIC = /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufeff]/, APART = /[\u0900-\u109f\u1780-\u17ff\u0f00-\u0fff]/; // scripts whose letters change with their neighbours in more ways than two
const ENDS = /^[\u0622-\u0625\u0627\u0629\u062f-\u0632\u0648\u0671-\u0673\u0675-\u0677\u0688-\u0699\u06c0\u06c3-\u06cb\u06cd\u06cf\u06d2\u06d3\u06d5]/, ALONE = /^[^\p{L}\u0640\u200d]|^[\u0621\u0674]/u, LAMALEF = /^\u0644\p{M}*[\u0622\u0623\u0625\u0627\u0671]/u;
const MIRROR = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '<': '>', '>': '<', '«': '»', '»': '«', '‹': '›', '›': '‹', '≤': '≥', '≥': '≤' }; // from right to left a bracket opens the other way
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });
export const isRtl = s => /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/.test(s);

// The line around what was drawn: closed loops, the filled side always on the same hand, so that holes run the other way round.
function loops(a, w, h) {
  const at = (x, y) => x < 0 || y < 0 || x >= w || y >= h ? 0 : a[4 * (y * w + x) + 3], next = new Map(), key = (x, y, s) => ((y + 1) * (w + 2) + x + 1) * 2 + s, spot = new Map();
  // The crossing on the side from (x,y) to the right (0) or down (1)
  const cross = (x, y, s) => { const k = key(x, y, s); if (!spot.has(k)) { const p = at(x, y), q = s ? at(x, y + 1) : at(x + 1, y), f = (127.5 - p) / (q - p); spot.set(k, s ? [x, y + f] : [x + f, y]); } return k; };
  const go = (from, to) => { const had = next.get(from); if (had === undefined) next.set(from, to); else if (Array.isArray(had)) had.push(to); else next.set(from, [had, to]); };
  for (let y = -1; y < h; y++) for (let x = -1; x < w; x++) {
    const m = (at(x, y) > 127 ? 1 : 0) | (at(x + 1, y) > 127 ? 2 : 0) | (at(x + 1, y + 1) > 127 ? 4 : 0) | (at(x, y + 1) > 127 ? 8 : 0); if (m === 0 || m === 15) continue;
    const T = () => cross(x, y, 0), L = () => cross(x, y, 1), B = () => cross(x, y + 1, 0), R = () => cross(x + 1, y, 1);
    switch (m) { case 1: go(T(), L()); break; case 2: go(R(), T()); break; case 3: go(R(), L()); break; case 4: go(B(), R()); break; case 5: go(T(), L()); go(B(), R()); break; case 6: go(B(), T()); break; case 7: go(B(), L()); break; case 8: go(L(), B()); break; case 9: go(T(), B()); break; case 10: go(R(), T()); go(L(), B()); break; case 11: go(R(), B()); break; case 12: go(L(), R()); break; case 13: go(T(), R()); break; case 14: go(L(), T()); break; }
  }
  const out = [], take = k => { const n = next.get(k); if (Array.isArray(n)) { const v = n.pop(); if (n.length === 1) next.set(k, n[0]); return v; } next.delete(k); return n; };
  for (const [first] of next) { if (!next.has(first)) continue; const loop = []; for (let k = first, n; ; k = n) { loop.push(spot.get(k)); n = take(k); if (n === undefined || n === first) break; } if (loop.length > 2) out.push(loop); }
  return out;
}
function fewer(loop) { // as few corners as will do
  const n = loop.length, keep = new Uint8Array(n), far = (i, j) => { const [x, y] = loop[i], [X, Y] = loop[j % n], dx = X - x, dy = Y - y, l = Math.hypot(dx, dy); let most = 0, at = -1; for (let k = i + 1; k < j; k++) { const [p, q] = loop[k % n], d = l ? Math.abs((p - x) * dy - (q - y) * dx) / l : Math.hypot(p - x, q - y); if (d > most) { most = d; at = k; } } return [most, at]; };
  let a = 0, b = 0, best = -1; for (let i = 0; i < n; i++) { const d = Math.hypot(loop[i][0] - loop[0][0], loop[i][1] - loop[0][1]); if (d > best) { best = d; b = i; } } keep[a] = keep[b] = 1;
  const todo = [[a, b], [b, n]]; while (todo.length) { const [i, j] = todo.pop(); if (j - i < 2) continue; const [d, k] = far(i, j); if (d > STRAY) { keep[k % n] = 1; todo.push([i, k], [k, j]); } } return loop.filter((_, i) => keep[i]);
}

export class Face {
  #ids = new Map(); #words = new Map(); glyphs = [{ w: UNITS / 2, loops: [], text: '' }];
  // `css` is a font without its size: "italic 700" and the names of the families
  constructor(name, style, family) { this.name = name; this.font = `${style} ${EM}px ${family}`; }
  #ready(rtl = false) { pen.direction = rtl ? 'rtl' : 'ltr'; pen.textAlign = 'left'; pen.font = this.font; pen.letterSpacing = '0px'; pen.textRendering = 'geometricPrecision'; pen.fontKerning = 'normal'; }
  #wide(s) { return pen.measureText(s).width; }
  #glyph(drawn, text, w) {
    const key = `${drawn}\n${text}`; let id = this.#ids.get(key); if (id !== undefined) return id; const m = pen.measureText(drawn), l = Math.floor(-m.actualBoundingBoxLeft) - 2, t = Math.floor(-m.actualBoundingBoxAscent) - 2, W = Math.ceil(m.actualBoundingBoxRight) + 2 - l, H = Math.ceil(m.actualBoundingBoxDescent) + 2 - t; let made = [];
    if (drawn.trim() && W > 4 && H > 4 && W < 4000 && H < 3000) { canvas.width = W; canvas.height = H; this.#ready(isRtl(drawn)); pen.fillStyle = '#000'; pen.fillText(drawn, -l, -t); const k = UNITS / EM; made = loops(pen.getImageData(0, 0, W, H).data, W, H).map(fewer).filter(p => p.length > 2).map(p => p.map(([x, y]) => [Math.round((x + .5 + l) * k), Math.round(-(y + .5 + t) * k)])); }
    this.#ids.set(key, id = this.glyphs.length); this.glyphs.push({ w: Math.round(w * UNITS / EM), loops: made, text }); return id;
  }
  // The letters of a word as [glyph, where it begins in ems], from left to right, and how long the word is.
  // `rtl`: it runs from right to left; brackets and the like do so among such words, and numbers never do.
  spell(word, rtl = isRtl(word)) {
    const key = (rtl ? 'r' : 'l') + word, out = []; let known = this.#words.get(key); if (known) return known; this.#ready(rtl); const full = this.#wide(word);
    // As one piece, or, where that would be too long for a letter of a font, in a few
    const whole = () => { if (full < EM * 12) return [[this.#glyph(word, word, full), 0]]; const all = [...graphemes.segment(word)].map(g => g.segment), bits = []; let said = '', from = 0; for (let i = 0; i < all.length; i += 6) { const s = all.slice(i, i + 6).join(''); said += s; const to = this.#wide(said), join = ARABIC.test(s) ? '\u200d' : ''; bits.push([this.#glyph((i ? join : '') + s + (i + 6 < all.length ? join : ''), s, to - from), (rtl ? full - to : from) / EM]); from = to; } return rtl ? bits.reverse() : bits; };
    if (APART.test(word)) known = whole();
    else if (rtl) {
      const parts = []; for (const { segment: s } of graphemes.segment(word)) { const last = parts.at(-1); if (last && LAMALEF.test(last + s) && !LAMALEF.test(last)) parts[parts.length - 1] += s; else parts.push(s); }
      const on = s => ARABIC.test(s) && !ALONE.test(s), forward = s => on(s) && !ENDS.test(s) && !LAMALEF.test(s); let said = '', sum = 0;
      for (const [i, s] of parts.entries()) { const before = i > 0 && on(s) && forward(parts[i - 1]), after = i < parts.length - 1 && forward(s) && on(parts[i + 1]), drawn = (before ? '\u200d' : '') + (MIRROR[s] ?? s) + (after ? '\u200d' : ''), w = this.#wide(drawn); said += s; sum += w; out.push([drawn, s, w, full - this.#wide(said + (after ? '\u200d' : ''))]); }
      // A font that joins its letters in a way of its own is taken word by word.
      known = Math.abs(sum - full) > EM * .06 * parts.length ? whole() : out.map(([drawn, s, w, x]) => [this.#glyph(drawn, s, w), x / EM]).reverse();
    } else {
      pen.letterSpacing = '0.002px'; // no ligatures: each letter is one of its own
      let s = '', x = 0; for (const { segment } of graphemes.segment(word)) { s += segment; pen.letterSpacing = '0.002px'; const end = this.#wide(s), w = this.#wide(segment); out.push([segment, segment, w, Math.max(0, end - w)]); x = end; } known = out.map(([drawn, s, w, x]) => [this.#glyph(drawn, s, w), x / EM]);
    }
    known.long = full / EM; this.#words.set(key, known); return known;
  }

  // The font as a TrueType file
  file() {
    const { glyphs } = this, n = glyphs.length, u16 = [], tables = {}, words = (...v) => { const d = new DataView(new ArrayBuffer(v.length * 2)); v.forEach((x, i) => d.setInt16(i * 2, x << 16 >> 16)); return new Uint8Array(d.buffer); }, long = v => [v >>> 16, v & 0xffff];
    const glyf = [], loca = new DataView(new ArrayBuffer((n + 1) * 4)); let at = 0, box = [0, 0, 0, 0], points = 0, contours = 0;
    glyphs.forEach(({ loops }, i) => {
      loca.setUint32(i * 4, at); if (!loops.length) return; const all = loops.flat(), xs = all.map(p => p[0]), ys = all.map(p => p[1]), b = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], size = 10 + loops.length * 2 + 2 + all.length * 5, d = new DataView(new ArrayBuffer(size + 3 & ~3));
      d.setInt16(0, loops.length); b.forEach((v, k) => d.setInt16(2 + 2 * k, v)); let o = 10, e = -1; for (const l of loops) { e += l.length; d.setUint16(o, e); o += 2; } d.setUint16(o, 0); o += 2; for (let k = 0; k < all.length; k++) d.setUint8(o++, 1); for (const c of [0, 1]) { let p = 0; for (const q of all) { d.setInt16(o, q[c] - p); p = q[c]; o += 2; } }
      glyf.push(new Uint8Array(d.buffer)); at += d.byteLength; box = [Math.min(box[0], b[0]), Math.min(box[1], b[1]), Math.max(box[2], b[2]), Math.max(box[3], b[3])]; points = Math.max(points, all.length); contours = Math.max(contours, loops.length);
    }); loca.setUint32(n * 4, at);
    const hmtx = new DataView(new ArrayBuffer(n * 4)); glyphs.forEach((g, i) => { hmtx.setUint16(i * 4, Math.min(65535, g.w)); hmtx.setInt16(i * 4 + 2, g.loops.length ? Math.min(...g.loops.flat().map(p => p[0])) : 0); });
    const last = 0xe000 + n - 1, up = Math.max(box[3], 1), down = Math.min(box[1], -1), name = [...this.name];
    tables['OS/2'] = words(3, 1000, 400, 5, 0, 1300, 1300, 0, 150, 1300, 1300, 0, 900, 100, 1000, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x40, 0xe000, last, up, down, 0, up, -down, 0, 0, 0, 0, 1000, 1400, 0, 32, 1);
    tables.cmap = words(0, 1, 3, 1, 0, 12, 4, 32, 0, 4, 4, 1, 0, last, 0xffff, 0, 0xe000, 0xffff, -0xe000, 1, 0, 0);
    tables.glyf = new Uint8Array(Math.max(4, at)); let o = 0; for (const g of glyf) { tables.glyf.set(g, o); o += g.length; }
    tables.head = words(1, 0, 1, 0, 0, 0, 0x5f0f, 0x3cf5, 11, UNITS, 0, 0, 0, 0, 0, 0, 0, 0, ...box, 0, 8, 2, 1, 0); tables.hhea = words(1, 0, up, down, 0, Math.min(32767, Math.max(...glyphs.map(g => g.w))), box[0], 0, box[2], 1, 0, 0, 0, 0, 0, 0, 0, n); tables.hmtx = new Uint8Array(hmtx.buffer); tables.loca = new Uint8Array(loca.buffer);
    tables.maxp = words(1, 0, n, points, contours, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0); tables.name = (() => { const t = words(0, 1, 18, 3, 1, 0x409, 6, name.length * 2, 0), s = words(...name.map(c => c.charCodeAt(0))), a = new Uint8Array(t.length + s.length); a.set(t); a.set(s, t.length); return a; })(); tables.post = words(3, 0, 0, 0, -200, 100, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
    const names = Object.keys(tables).sort(), sum = b => { let v = 0; const d = new DataView(b.buffer, b.byteOffset, b.byteLength); for (let i = 0; i < b.length; i += 4) v = v + (i + 4 <= b.length ? d.getUint32(i) : [0, 1, 2, 3].reduce((s, k) => s * 256 + (b[i + k] ?? 0), 0)) >>> 0; return v; };
    let where = 12 + 16 * names.length; const size = where + names.reduce((s, k) => s + (tables[k].length + 3 & ~3), 0), out = new Uint8Array(size), d = new DataView(out.buffer), e = Math.floor(Math.log2(names.length)); d.setUint32(0, 0x10000); d.setUint16(4, names.length); d.setUint16(6, 16 << e); d.setUint16(8, e); d.setUint16(10, 16 * names.length - (16 << e));
    names.forEach((k, i) => { const p = 12 + 16 * i, t = tables[k]; for (let c = 0; c < 4; c++) out[p + c] = k.charCodeAt(c); d.setUint32(p + 4, sum(t)); d.setUint32(p + 8, where); d.setUint32(p + 12, t.length); out.set(t, where); where += t.length + 3 & ~3; });
    return { data: out, box: box.map(v => Math.round(v * 1000 / UNITS)), up: Math.round(up * 1000 / UNITS), down: Math.round(down * 1000 / UNITS) };
  }
  get widths() { return this.glyphs.map(g => Math.round(g.w * 1000 / UNITS * 10) / 10); }
}
