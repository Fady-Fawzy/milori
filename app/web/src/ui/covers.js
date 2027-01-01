// Laying covers: draw over something with the Cover tool, or pick words and press Cover. Over words a cover takes their exact form.
import { el } from '../lib/dom.js';
import { say } from './floating.js';
import { settings } from '../settings.js';
import { run } from '../shortcuts.js';
import { linesOf } from '../reader/marked-text.js';
import { cover, around } from '../ink/cover.js';

const SMALL = 8; // CSS pixels: less than this was a press, not a drawing
const boxOf = ({ pts: [x, y, , X, Y], width }) => { const d = width * .56; return [Math.min(x, X) - 1.5, Math.min(y, Y) - d, Math.max(x, X) + 1.5, Math.max(y, Y) + d]; };
// Pieces that stand side by side on one line become one.
function joined(boxes) {
  const out = []; for (const b of boxes.sort((p, q) => p[1] + p[3] - q[1] - q[3] || p[0] - q[0])) {
    const h = b[3] - b[1], a = out.find(a => Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > .5 * Math.min(a[3] - a[1], h) && b[0] - a[2] < 1.5 * h && a[0] - b[2] < 1.5 * h);
    if (a) Object.assign(a, around([a, b])); else out.push([...b]);
  }
  return out;
}

export function coverer({ desk, viewport, notes, saver, bar, hand }) {
  function lay(page, pieces) {
    const c = cover(page, pieces); notes.change([], [c]); saver.set(notes.doc, { [`card:${c.id}`]: [0, Date.now(), Date.now(), page] });
    if (!settings.get('covered')) { settings.set('covered', true); say('Covered. Press it to look, and “Test yourself” when you have a few.', { action: 'Test yourself', run: () => run('test'), stay: 8000 }); }
  }
  // Words picked with the text: one cover for all of them on a page
  function words(picked) {
    const range = picked.cloneRange(), { startContainer: a, endContainer: z } = range; let i = range.startOffset, k = range.endOffset; // whole words, also when only a part of one was picked
    if (a.nodeType === 3 && a.data.slice(i).trim()) { while (i > 0 && /\S/.test(a.data[i - 1])) i--; range.setStart(a, i); } if (z.nodeType === 3 && z.data.slice(0, k).trim()) { while (k < z.length && /\S/.test(z.data[k])) k++; range.setEnd(z, k); }
    const pages = Map.groupBy(linesOf(range, viewport), l => l.page); for (const [page, lines] of pages) lay(page, joined(lines.map(boxOf)));
  }

  // The words that lie under what was drawn, in CSS pixels on the screen
  function under(page, [l, t, r, b]) {
    const part = document.createRange(), out = []; let area = 0;
    for (const span of viewport.view(page)?.el.querySelectorAll('.text span') ?? []) {
      const s = span.getBoundingClientRect(), n = span.firstChild; if (!n || s.right < l || s.left > r || s.bottom < t || s.top > b) continue;
      for (const m of n.data.matchAll(/\S+/g)) {
        part.setStart(n, m.index); part.setEnd(n, m.index + m[0].length); const q = part.getBoundingClientRect(), mid = (q.top + q.bottom) / 2, more = .3 * q.height;
        if (Math.min(r, q.right) - Math.max(l, q.left) < .35 * q.width || mid < t - more || mid > b + more) continue;
        area += q.width * q.height; out.push(...linesOf(part, viewport).map(boxOf));
      }
    }
    return out.length && area > .25 * (r - l) * (b - t) ? joined(out) : null;
  }

  let d = null; // what is being drawn
  const drop = () => { if (!d) return; cancelAnimationFrame(d.frame); d.draft?.remove(); d = null; };
  function show() {
    const { page, x, y } = d, v = viewport.view(page); d.frame = 0; if (!v) return; const f = viewport.frameOf(page), at = ([X, Y]) => { const [a, b] = viewport.toStage(X, Y); return [Math.min(1, Math.max(0, (a - f.left) / f.width)), Math.min(1, Math.max(0, (b - f.top) / f.height))]; }, [a, b] = at([x, y]), [A, B] = at([d.X, d.Y]);
    if (!d.draft) v.el.append(d.draft = el('div.flaps.draft', {}, el('i'))); const s = d.draft.firstChild.style; s.left = Math.min(a, A) * 100 + '%'; s.top = Math.min(b, B) * 100 + '%'; s.width = Math.abs(A - a) * 100 + '%'; s.height = Math.abs(B - b) * 100 + '%';
  }
  desk.addEventListener('pointerdown', e => {
    if (!bar.on || bar.tool !== 'cover' || e.button || e.target.closest('.cover')) return; if (d) return drop(); // a second finger zooms
    if (e.pointerType === 'touch' && !hand.draws || e.pointerType === 'mouse' && e.clientX >= viewport.originX + viewport.size[0]) return; viewport.look(); const page = viewport.pageAt(e.clientX, e.clientY); if (page < 0) return;
    e.preventDefault(); desk.setPointerCapture(e.pointerId); d = { id: e.pointerId, page, x: e.clientX, y: e.clientY, X: e.clientX, Y: e.clientY, frame: 0 };
  });
  desk.addEventListener('pointermove', e => { if (d?.id !== e.pointerId) return; d.X = e.clientX; d.Y = e.clientY; d.frame ||= requestAnimationFrame(show); });
  desk.addEventListener('pointerup', e => {
    if (d?.id !== e.pointerId) return; const { page, x, y } = d, X = e.clientX, Y = e.clientY; drop(); if (Math.max(Math.abs(X - x), Math.abs(Y - y)) < SMALL) return; viewport.look();
    const box = [Math.min(x, X), Math.min(y, Y), Math.max(x, X), Math.max(y, Y)], found = under(page, box); if (found) return lay(page, found);
    if (Math.min(box[2] - box[0], box[3] - box[1]) < SMALL) return; const [w, h] = viewport.points(page), keep = (v, most) => Math.min(most, Math.max(0, v)), [a, b] = [viewport.pointOn(page, x, y), viewport.pointOn(page, X, Y)];
    lay(page, [[Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])].map((v, i) => keep(v, i % 2 ? h : w))]);
  });
  addEventListener('keydown', e => { if (d && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); drop(); } }, true);
  desk.addEventListener('pointercancel', e => { if (d?.id === e.pointerId) drop(); }); viewport.addEventListener('zoom', drop); desk.addEventListener('scroll', () => { if (d) d.frame ||= requestAnimationFrame(show); }, { passive: true });
  desk.addEventListener('uncover', ({ detail: { page, id } }) => { const c = notes.page(page).covers.get(id); if (c) notes.change([c], []); });
  // The whiteboard has the same bar, but no covers.
  addEventListener('pointerdown', e => { if (bar.on && bar.tool === 'cover' && e.target.closest?.('.board .sheet')) say('Covers go on the PDF, not on the whiteboard'); }, true);
  return { words };
}
