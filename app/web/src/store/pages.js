import { open, done, got } from './db.js';
import { onOne, PITCH, SHEET } from '../ink/paper.js';

// Whiteboards had pages once. Now their ink lies on one board, each page below the one before. It is moved in one go, or not at all, and
// each line keeps its name and its time, so that notes from a device that still has pages find their lines again: the newer one counts,
// and what was erased since stays erased. The old pages become places to go to. Answers with what other tabs have to hear, or null.
export async function joinPages(id) {
  const db = await open(), all = IDBKeyRange.bound([id], [id, []]), first = IDBKeyRange.bound([id, 0], [id, 0, []]), rest = IDBKeyRange.bound([id, 1], [id, []]), when = s => s.at ?? s.z ?? 0;
  const look = db.transaction(['strokes', 'gone']), last = await Promise.all(['strokes', 'gone'].map(n => got(look.objectStore(n).openKeyCursor(all, 'prev')))); if (!last.some(c => c?.key[1] > 0)) return null;
  const t = db.transaction(['docs', 'strokes', 'gone'], 'readwrite', { durability: 'strict' }), end = done(t), [docs, strokes, gone] = ['docs', 'strokes', 'gone'].map(n => t.objectStore(n)), puts = [], dels = [];
  const old = await got(strokes.getAll(rest)), here = new Map((await got(strokes.getAll(first))).map(s => [s.id, when(s)])), lost = new Map((await got(gone.getAll(first))).map(g => [g.id, g.at])), was = await got(docs.get(id)) ?? { id };
  for (const g of await got(gone.getAll(rest))) { gone.delete([id, g.page, g.id]); if (here.has(g.id) || old.some(s => s.id === g.id) || lost.get(g.id) >= g.at) continue; lost.set(g.id, g.at); gone.put({ ...g, page: 0 }); }
  for (const s of old) { strokes.delete([id, s.page, s.id]); dels.push([s.page, s.id]); if (here.get(s.id) >= when(s) || lost.get(s.id) >= when(s)) continue; const now = onOne(s); strokes.put(now); puts.push(now); }
  let { places } = was; if (!places && old.length) { const pages = [...new Set([...(here.size ? [0] : []), ...old.map(s => s.page)])].sort((a, b) => a - b); places = pages.map(i => ({ id: `page${i}`, name: `Page ${i + 1}`, x: SHEET[0] / 2, y: i * PITCH + SHEET[1] / 2, zoom: 1 })); docs.put({ ...was, places }); }
  await end; return dels.length ? { puts, dels, set: places ? { places } : null } : null;
}
