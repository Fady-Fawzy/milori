// Changes that the database would not take (see Unsaved.cs). The saver goes on trying; meanwhile they are handed to the window, which
// writes them into a file beside the database. When a page begins, what an earlier one had to leave in such a file is brought in.
import { app } from '../platform.js';
import { pack } from './pack.js';
import { say } from '../ui/floating.js';

const AGAIN = 20000; // ms
const plain = c => ({ ...c, stroke: c.stroke && { ...c.stroke, pts: [...c.stroke.pts] } });

export function rescue({ saver, store }) {
  const name = crypto.randomUUID(); let there = false, soon = 0, line = Promise.resolve(true);
  // True when nothing would be lost if this page ended now
  const keep = () => line = line.then(async () => {
    clearTimeout(soon); soon = 0; if (!saver.waiting) return true;
    there = true; return await app.call('unsaved', { name, changes: JSON.stringify({ at: Date.now(), changes: saver.all.map(plain) }) });
  }).catch(e => { console.warn('The changes could not be kept beside the database:', e.message); return false; });
  const clear = () => { clearTimeout(soon); soon = 0; line = line.then(() => { if (there && !saver.waiting) { there = false; app.send('saved', { name }); } return true; }); };
  saver.addEventListener('failed', () => { soon ||= setTimeout(keep, 250); });
  for (const e of ['recovered', 'saved']) saver.addEventListener(e, clear);

  async function bring(left) {
    const { at, changes } = JSON.parse(left.changes);
    for (const [doc, list] of Map.groupBy(changes, c => c.doc)) {
      const facts = list.filter(c => c.fact).map(c => [c.id, c.value]), rest = list.filter(c => !c.fact);
      await store.call('rescue', { doc, at, set: facts.length ? Object.fromEntries(facts) : null, ink: pack(rest.filter(c => c.stroke).map(c => ({ ...c.stroke, pts: new Float32Array(c.stroke.pts) })), rest.filter(c => !c.stroke).map(c => [c.page, c.id])) });
    }
    app.send('unsaved-done', { name: left.name }); return changes.length;
  }
  async function begin() {
    let n = 0, again = false;
    for (const left of await app.call('unsaved-left', {})) try { n += await bring(left); } catch (e) { again = true; console.warn('Changes from before could not be brought in yet:', e.message); }
    if (n) say(n === 1 ? '1 change from before is saved now' : `${n} changes from before are saved now`);
    if (again) setTimeout(() => begin().catch(() => {}), AGAIN);
  }
  begin().catch(e => console.warn('Changes from before were not looked for:', e.message));
  // What would be lost if this page ended now, after one more try
  return { async left() {
    for (const end = performance.now() + 1800; saver.waiting && performance.now() < end;) { await saver.now(); if (saver.error) break; if (saver.waiting) await new Promise(r => setTimeout(r, 20)); } // a save that is on its way is waited for
    return !saver.waiting || await keep() ? 0 : saver.waiting;
  } };
}
