// Puts right-to-left text back into reading order.
// PDFs saved from a browser list Arabic from left to right as it looks on paper, in pieces of a letter or two.
// Copying or searching that gives scrambled words. Pieces are { s, u, v, w, h, end }: u runs along the line, v across it.
const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/, LTR = /[\p{L}\p{N}]/u;
const shapes = /[\uFB50-\uFDFF\uFE70-\uFEFF]+/g;
const DIGITS = /^[\u0660-\u0669\u06F0-\u06F9]+$/; // they run from left to right, also in Arabic
const kind = s => DIGITS.test(s) ? 'D' : RTL.test(s) ? 'R' : LTR.test(s) ? 'L' : 'N';

// Reverses each run made of these kinds, including the spaces and marks inside it but not around it.
export function flip(line, kinds, joins = t => t.k === 'N', turn = run => run.reverse()) {
  for (let i = 0; i < line.length; i++) {
    if (!kinds.includes(line[i].k)) continue;
    let last = i;
    for (let j = i + 1; j < line.length && (kinds.includes(line[j].k) || joins(line[j])); j++) if (kinds.includes(line[j].k)) last = j;
    line.splice(i, last - i + 1, ...turn(line.slice(i, last + 1)));
    i = last;
  }
  return line;
}
const digits = line => flip(line, 'D', t => /^[.,:\/\u066B\u066C]$/.test(t.s)); // a number that was turned around with its line is turned back

// A vowel mark may be drawn as a piece of its own, above or below its letter and a little off the line. It goes back to that
// letter, or the word would be cut in two there. With it goes a space that PDF.js saw only because of the jump to the mark.
const marksOf = s => { const m = s.normalize('NFKC').trim(); return m && /^\p{M}+$/u.test(m) ? m : null; };
const apart = (a, b) => Math.max(a.u - (b.u + b.w), b.u - (a.u + a.w)); // the gap between two pieces along the line; less than nothing when they overlap
function settleMarks(items) {
  const marks = items.map(t => marksOf(t.s)); if (!marks.some(Boolean)) return items;
  const gone = new Set(), letter = i => i >= 0 && i < items.length && !marks[i] && !!items[i].s.trim(), near = (a, b) => a.a === b.a && Math.abs(a.v - b.v) < .9 * Math.max(a.h, b.h);
  const drop = i => { gone.add(i); if (items[i].end) { let j = i - 1; while (j >= 0 && gone.has(j)) j--; if (j >= 0) items[j].end = true; } };
  for (let i = 0; i < items.length; i++) {
    if (!marks[i]) continue; let best = -1, least = .4 * items[i].h; const at = { u: items[i].u + items[i].w / 2 + .1 * items[i].h, w: 0 }; // it is drawn from the left edge of its letter, where the next letter ends
    for (let j = Math.max(0, i - 6); j <= Math.min(items.length - 1, i + 6); j++) if (letter(j) && near(items[i], items[j])) { const d = Math.max(0, apart(at, items[j])) + .02 * Math.abs(i - j); if (d < least) { least = d; best = j; } }
    if (best < 0) continue; const t = items[best], parts = t.s.match(/\P{M}\p{M}*/gu) ?? [t.s], along = Math.min(1, Math.max(0, (at.u - t.u) / (t.w || 1))), k = Math.min(parts.length - 1, Math.floor((RTL.test(t.s) ? 1 - along : along) * parts.length));
    parts[k] += marks[i]; t.s = parts.join(''); drop(i);
  }
  for (let i = 0; i < items.length; i++) {
    if (gone.has(i) || items[i].s.trim() || !(marks[i - 1] || marks[i + 1] || marks[i - 2] || marks[i + 2])) continue;
    let a = i - 1, b = i + 1; while (a >= 0 && !letter(a)) a--; while (b < items.length && !letter(b)) b++; if (a >= 0 && b < items.length && near(items[a], items[b]) && apart(items[a], items[b]) < .08 * items[a].h) drop(i);
  }
  return items.filter((_, i) => !gone.has(i));
}

export function readingOrder(items) {
  if (!items.some(t => RTL.test(t.s))) return items;
  items = settleMarks(items);
  const out = [];
  for (let i = 0; i < items.length;) {
    let j = i + 1;
    while (j < items.length && !items[j - 1].end && items[j].a === items[i].a && Math.abs(items[j].v - items[i].v) < items[i].h * .3) j++;
    let line = items.slice(i, j); i = j;
    for (const t of line) { t.k = kind(t.s); t.s = t.s.replace(shapes, m => m.normalize('NFKC')); }
    const right = line.filter(t => t.k === 'R');
    if (!right.length) { out.push(...line); continue; }
    const end = line.some(t => t.end);
    let rising = 0;
    for (let n = 1; n < right.length; n++) rising += Math.sign(right[n].u - right[n - 1].u);
    if (rising > 0) {
      const size = k => line.reduce((sum, t) => sum + (t.k === k ? t.s.length : 0), 0);
      line = size('R') >= size('L') ? digits(flip(line.reverse(), 'L')) : flip(line, 'RD', undefined, run => run.some(t => t.k === 'R') ? digits(run.reverse()) : run);
    }
    // Join the pieces of a word: the next piece starts where this one ends, to its left.
    const words = [];
    for (const t of line) {
      const p = words.at(-1);
      if (p && p.k === 'R' && t.k === 'R' && Math.abs(p.u - (t.u + t.w)) < t.h * .12) { p.s += t.s; p.w += p.u - t.u; p.u = t.u; p.x = t.x; p.y = t.y; } else words.push({ ...t, end: false });
    }
    words.at(-1).end = end;
    out.push(...words);
  }
  return out;
}
