// Ctrl+C, Ctrl+X and Ctrl+V for what the lasso has chosen: to another page, between the PDF and its whiteboard, and to another tab. It
// travels in the clipboard as something only Milori can read, and typed words among it go along as plain words for everything else.
import { join, lookOf, isThing, boxOf } from '../ink/shape.js';
import { newId } from '../ink/notes.js';
import { LAWS } from '../ink/kinds.js';

export const KIND = 'application/x-readpdf-ink';
const inverse = ([a, b, c, d], x, y) => { const k = a * d - b * c; return [(d * x - c * y) / k, (a * y - b * x) / k]; };

// Any web page can put something of this name into the clipboard. What no pen of ours leaves behind is not put down, or it would be there for good.
const FAR = 1e7, num = (v, lo, hi) => Number.isFinite(v) && v >= lo && v <= hi, TOOLS = new Set([...Object.keys(LAWS), 'picture', 'text', 'note']);
const sound = q => TOOLS.has(q?.tool) && /^#[0-9a-f]{3,8}$/i.test(q.color) && num(q.width, 0, FAR) && num(q.opacity ?? 1, 0, 1) && (q.nib === undefined || num(q.nib, -360, 360)) && num(q.group, 0, 1e15) && (q.tie === undefined || typeof q.tie === 'string' && q.tie.length < 80) && Array.isArray(q.pts) && q.pts.length > 0 && q.pts.length % 3 === 0 && q.pts.every(v => num(v, -FAR, FAR))
  && (!isThing(q) || q.pts.length === 6 && (q.tool === 'picture' ? /^[0-9a-f]{64}$/.test(q.pic) : typeof q.text === 'string' && q.text.length <= 1e5 && num(q.size, .01, FAR)));

export default app => {
  const surfaces = () => [...(app.board?.seen && app.board.view.count ? [{ name: 'board', view: app.board.view, notes: app.board.notes, lasso: app.board.lasso, sheet: app.board.sheet }] : []), ...(app.doc && app.viewport.count ? [{ name: 'pdf', view: app.viewport, notes: app.notes, lasso: app.lasso, sheet: app.desk }] : [])];
  let at = null, onBoard = false; // where the pointer was last, and whether that was on the board
  const seen = e => { at = [e.clientX, e.clientY]; if (app.board?.seen && app.board.sheet.contains(e.target)) onBoard = true; else if (app.desk.contains(e.target)) onBoard = false; };
  for (const t of ['pointerdown', 'pointermove']) addEventListener(t, seen, { capture: true, passive: true });
  document.documentElement.addEventListener('mouseleave', () => { at = null; }); // then it goes to the middle
  const elsewhere = e => e.defaultPrevented || !(app.doc || app.alone) || document.querySelector('dialog[open]') || document.body.classList.contains('presenting') || !!e.target.closest?.('input, textarea');

  // Positions are taken along in pixels of the screen, so that a page that is turned, or has other units, makes no difference.
  function take(e, cut) {
    const s = surfaces().find(s => s.lasso.any); if (!s || elsewhere(e) || !getSelection().isCollapsed) return; app.finish(); const { strokes, page } = s.lasso, m = s.view.matrixOf(page), { scale, rotation } = s.view;
    const all = [...strokes].sort((a, b) => a.z - b.z).map(k => ({ ...lookOf(k), width: k.width * scale, ...(k.size && { size: k.size * scale }), group: k.z, pts: Array.from(k.pts, (v, i) => i % 3 === 0 ? +(m[0] * v + m[2] * k.pts[i + 1]).toFixed(3) : i % 3 === 1 ? +(m[1] * k.pts[i - 1] + m[3] * v).toFixed(3) : +v.toFixed(4)) }));
    e.clipboardData.setData(KIND, JSON.stringify({ from: s.name, scale, rotation, all })); const words = strokes.filter(k => k.text).map(k => k.text).join('\n'); if (words) e.clipboardData.setData('text/plain', words);
    e.preventDefault(); if (cut) s.lasso.remove(); else app.say('Copied. Ctrl+V puts it on any page.', { stay: 2500 });
  }
  document.addEventListener('copy', e => take(e, false)); document.addEventListener('cut', e => take(e, true));

  document.addEventListener('paste', e => {
    const text = e.clipboardData?.getData(KIND); if (!text || elsewhere(e)) return; let got; try { got = JSON.parse(text); } catch { return; } if (!Array.isArray(got?.all) || !num(got.scale, 1e-6, 1e6) || !num(got.rotation, 0, 270)) return; got.all = got.all.filter(sound); if (!got.all.length) return; e.preventDefault(); app.finish();
    const list = surfaces(), s = list.find(s => s.name === 'board' && (onBoard || app.board.active)) ?? list.at(-1); if (!s) return; const { view } = s, inks = got.all;
    view.hold(); const box = s.sheet.getBoundingClientRect(), inside = at && at[0] > box.left && at[0] < box.right && at[1] > Math.max(box.top, 56) && at[1] < box.bottom && !document.elementFromPoint(...at)?.closest('.float:not(.board)'), spot = inside && view.pageAt(...at) >= 0 ? at : [(box.left + box.right) / 2, (Math.max(box.top, 56) + box.bottom) / 2], found = view.pageAt(...spot), page = found < 0 ? view.page : found;
    // As large as it was on the paper it came from, or as it was seen there when it comes from the other surface
    const k = got.from === s.name ? view.scale / got.scale : 1, m = view.matrixOf(page), all = inks.reduce((b, q) => join(b, boxOf(q)), null), [cx, cy] = [(all[0] + all[2]) / 2, (all[1] + all[3]) / 2], [X, Y] = found < 0 ? view.points(page).map(v => v / 2) : view.pointOn(page, ...spot), turn = got.rotation - view.rotation, edges = view.edges(page), ink = s.notes.page(page);
    let made = inks.map(({ group, pts, ...q }) => { const out = new Float32Array(pts.length); for (let i = 0; i < pts.length; i += 3) { const [x, y] = inverse(m, (pts[i] - cx) * k, (pts[i + 1] - cy) * k); out[i] = X + x; out[i + 1] = Y + y; out[i + 2] = pts[i + 2]; } return { ...q, group, width: q.width * k / view.scale, ...(q.size && { size: q.size * k / view.scale }), ...(q.nib !== undefined && { nib: ((q.nib + turn) % 180 + 180) % 180 }), pts: isThing(q) && turn ? square(out, turn % 180) : out }; });
    if (edges) { const b = made.reduce((b, q) => join(b, boxOf(q)), null), by = [0, 1].map(i => { const low = b[i], high = b[i + 2], end = edges[i + 2]; return high - low > end ? (end - low - high) / 2 : Math.max(0, -low) || Math.min(0, end - high); }); if (by[0] || by[1]) made = made.map(q => ({ ...q, pts: q.pts.map((v, i) => i % 3 === 2 ? v : v + by[i % 3]) })); } // not beside the page
    if (!made.every(q => q.pts.every(v => Math.abs(v) < 1e6))) return; const order = new Map(), names = new Map(); made = made.map(({ group, ...q }) => { if (q.tie) q.tie = names.get(q.tie) ?? names.set(q.tie, newId()).get(q.tie); if (!order.has(group)) order.set(group, ink.newZ()); return { id: newId(), page, ...q, z: order.get(group) }; }); // what an eraser left of one line stays one line
    s.notes.change([], made); app.bar.use('lasso'); s.lasso.pick(page, made); s.sheet.focus({ preventScroll: true });
  });
  return {};
};
const square = (p, side) => { let w = Math.abs(p[3] - p[0]) / 2, h = Math.abs(p[4] - p[1]) / 2; if (side) [w, h] = [h, w]; const x = (p[0] + p[3]) / 2, y = (p[1] + p[4]) / 2; return new Float32Array([x - w, y - h, .5, x + w, y + h, .5]); };
