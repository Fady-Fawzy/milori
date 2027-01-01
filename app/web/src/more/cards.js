// Everything that was highlighted becomes something to be asked: each line of highlighter gets a cover, on all pages at once.
import { cover, piecesOf } from '../ink/cover.js';

// One highlighter line as the boxes it lies in. A line drawn by hand over several rows of words comes in one box for each row.
export function boxesOf({ pts, width }) {
  const out = [], half = width / 2; let now = null, from = 0;
  for (let i = 0; i < pts.length; i += 3) { const x = pts[i], y = pts[i + 1]; if (now && Math.abs(y - from) > .9 * width) { out.push(now); now = null; } if (!now) { now = [x, y - half, x, y + half]; from = y; } else now = [Math.min(now[0], x), Math.min(now[1], y - half), Math.max(now[2], x), Math.max(now[3], y + half)]; }
  if (now) out.push(now); return out.map(([l, t, r, b]) => [l - 1, t - 1, r + 1, b + 1]).filter(([l, , r]) => r - l > 4);
}
const shared = ([l, t, r, b], [L, T, R, B]) => Math.max(0, Math.min(r, R) - Math.max(l, L)) * Math.max(0, Math.min(b, B) - Math.max(t, T)), size = ([l, t, r, b]) => (r - l) * (b - t);

export default app => {
  app.command('cards', app.withDoc(async () => {
    await app.settle(); const { doc } = app.notes, [marks, covers] = await Promise.all([app.store.call('marks', { doc }), app.store.call('covers', { doc })]); if (doc !== app.notes.doc) return;
    if (!marks.length) return app.say('Nothing is highlighted in this PDF yet. Highlight what you want to learn, then come back here.', { stay: 7000 });
    const there = new Map(); for (const c of covers) there.set(c.page, [...there.get(c.page) ?? [], ...piecesOf(c)]);
    const made = []; for (const m of marks.sort((a, b) => a.page - b.page || a.lines[0][1] - b.lines[0][1])) { const all = there.get(m.page) ?? [], boxes = m.lines.flatMap(pts => boxesOf({ pts, width: m.width })).filter(b => all.reduce((n, a) => n + shared(a, b), 0) < .5 * size(b)); if (!boxes.length) continue; there.set(m.page, [...all, ...boxes]); made.push(cover(m.page, boxes)); }
    if (!made.length) return app.say('All that is highlighted is covered already.', { action: 'Test yourself', run: () => app.run('test'), stay: 7000 });
    app.finish(); app.notes.change([], made); app.say(`${made.length} ${made.length === 1 ? 'cover' : 'covers'} laid over your highlighting`, { action: 'Test yourself', run: () => app.run('test'), stay: 9000 });
  }));
  return { tools: [{ name: 'cards', label: 'Learn what I highlighted', why: 'Covers what you highlighted, and then asks you', icon: 'cover', words: 'flash cards memorize study تظليل هايلايت حفظ مذاكرة كروت بطاقات مراجعة' }] };
};
