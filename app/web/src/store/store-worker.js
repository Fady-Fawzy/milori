// All saving happens here, away from the page. Each stroke is a record of its own, so nothing is ever rewritten as a whole
// and two tabs with the same PDF add to each other's notes instead of replacing them.
import { connect, withTransfer } from '../lib/rpc.js';
import { pack, unpack } from '../ink/pack.js';
import { open, done, got, tidy, inkOn, LARGEST } from './db.js';
import { about, takeOut, bringIn } from './carry.js';
import { joinPages } from './pages.js';

const news = new BroadcastChannel('readpdf-ink');
const WORDS = 1; // goes up when words are read in a new way, and then pages are read again
// How many covers of this PDF are to be asked again by now. What is known of a cover is kept with the PDF, as `card:` and its id: how often it
// was known in a row, when it is asked again, when that was said, and its page. The cover itself may be gone meanwhile.
async function dueOf(d, strokes) { const now = Date.now(), all = Object.entries(d ?? {}).filter(([k, v]) => k.startsWith('card:') && v?.[1] <= now && Number.isInteger(v[3])); return (await Promise.all(all.map(([k, v]) => got(strokes.getKey([d.id, v[3], k.slice(5)]))))).filter(Boolean).length; }
const tab = self.name; // the tab it works for. Not in the address: a website kept on the device answers without what follows a question mark
const own = id => id.startsWith('whiteboard:own'), shelf = () => IDBKeyRange.bound('whiteboard:own', 'whiteboard:own\uffff');

connect(self, {
  getDoc: async ({ id }) => await got((await open()).transaction('docs').objectStore('docs').get(id)) ?? null,
  async putDoc({ id, restore, ...changes }) {
    const t = (await open()).transaction(own(id) ? ['docs', 'strokes'] : 'docs', 'readwrite', { durability: restore ? 'strict' : 'relaxed' }), s = t.objectStore('docs');
    const was = await got(s.get(id)); if (changes.from && was?.from) changes.from = [...new Set([...was.from.split(' '), changes.from])].slice(-20).join(' '); // two files can come to the same PDF; both find it again
    // A late position or rename must neither bring a board back nor replace a more recent deletion.
    if (restore ? was?.thrown !== restore : own(id) && was?.thrown) return false;
    if (!was && own(id) && !await inkOn(t.objectStore('strokes'), id)) return false;
    const next = { ...was, id, ...changes }; if (restore) delete next.thrown; s.put(next);
    await done(t);
    if (restore || changes.thrown) news.postMessage({ tab, doc: id, thrown: next.thrown ?? 0 }); return true;
  },
  // Reserve the id before another tab can choose it. Even an old board with only erased lines still owns its id.
  async createBoard({ name, paper0 }) {
    const t = (await open()).transaction(['docs', 'strokes', 'gone'], 'readwrite'), docs = t.objectStore('docs'); let id;
    do { id = 'whiteboard:own-' + crypto.randomUUID().slice(0, 8); } while (await got(docs.getKey(id)) || await inkOn(t.objectStore('strokes'), id) || await inkOn(t.objectStore('gone'), id));
    docs.add({ id, name, opened: Date.now(), ...(paper0 && { paper0 }) }); await done(t); return id;
  },

  async keepFile({ id, blob, name, url = null, pages }) {
    const db = await open(), t = db.transaction(['docs', 'files'], 'readwrite', { durability: 'relaxed' }), docs = t.objectStore('docs'), files = t.objectStore('files'), end = done(t), fits = blob.size <= LARGEST, was = await got(docs.get(id));
    if (fits && !was?.kept) files.put({ id, blob: new Blob([blob], { type: 'application/pdf' }) }); docs.put({ ...was, id, name, url, pages, opened: Date.now(), kept: fits ? blob.size : 0 });
    await end; // on its own: while a large file is written, nobody has to wait for ink
    const u = db.transaction(['docs', 'files', 'texts', 'strokes'], 'readwrite', { durability: 'relaxed' }), over = done(u); await tidy(...['docs', 'files', 'texts', 'strokes'].map(n => u.objectStore(n)), id); await over;
  },
  // The PDF that was made from this file before, or only its name when the copy of it is gone
  // `other`: one more of them with notes on it, which came from another device
  async madeFrom({ from }) {
    const t = (await open()).transaction(['docs', 'files', 'strokes']), strokes = t.objectStore('strokes'), [d, ...more] = (await got(t.objectStore('docs').getAll())).filter(d => typeof d.from === 'string' && d.from.includes(from)).sort((a, b) => !!b.kept - !!a.kept || b.opened - a.opened); if (!d) return null;
    let other; for (const m of more) if (!other && m.kept && (await inkOn(strokes, m.id) || await inkOn(strokes, `whiteboard:${m.id}`))) other = m.id; return { id: d.id, other, blob: d.kept ? (await got(t.objectStore('files').get(d.id)))?.blob : undefined };
  },
  // Whether something is written on this PDF, or with `board` on its whiteboard
  async inked({ id, board = true }) { const s = (await open()).transaction('strokes').objectStore('strokes'); return !!(await inkOn(s, id) || board && await inkOn(s, `whiteboard:${id}`)); },
  // An earlier file from this address that was written on, the newest of them
  async earlier({ url, not }) { const t = (await open()).transaction(['docs', 'strokes']), s = t.objectStore('strokes'); for (const d of (await got(t.objectStore('docs').getAll())).filter(d => d.kept && d.url === url && d.id !== not).sort((a, b) => b.opened - a.opened)) if (await inkOn(s, d.id) || await inkOn(s, `whiteboard:${d.id}`)) return d.id; return null; },
  // By its id, or by the address it came from
  async getFile({ id, url }) {
    const t = (await open()).transaction(['docs', 'files']), docs = t.objectStore('docs'), d = id ? await got(docs.get(id)) : (await got(docs.getAll())).filter(d => d.kept && d.url === url).sort((a, b) => b.opened - a.opened)[0]; if (!d) return null;
    const f = await got(t.objectStore('files').get(d.id)); return f ? { id: d.id, blob: f.blob, name: d.name, url: d.url ?? undefined } : null;
  },
  // Is there anything on it: ink or covers. The page over the whole screen is thrown away only when this says no.
  inked: async ({ id }) => await got((await open()).transaction('strokes').objectStore('strokes').getKey(IDBKeyRange.bound([id], [id, []]))) !== undefined,
  afloat: async () => (await got((await open()).transaction('docs').objectStore('docs').getAll())).filter(d => d.kept).map(({ id, name }) => ({ id, name })),
  async known() { const t = (await open()).transaction(['docs', 'strokes']), all = (await got(t.objectStore('docs').getAll())).filter(d => d.url && d.pages), due = await Promise.all(all.map(d => dueOf(d, t.objectStore('strokes')))); return all.map(({ id, name, url, pages, place, opened }, i) => ({ id, name, url, pages, page: place?.page ?? 0, opened, due: due[i] })); },
  recent: async () => {
    const t = (await open()).transaction(['docs', 'strokes']), last = (await got(t.objectStore('docs').getAll())).filter(d => d.kept).sort((a, b) => b.opened - a.opened).slice(0, 6), due = await Promise.all(last.map(d => dueOf(d, t.objectStore('strokes'))));
    return last.map(({ id, name, pages, place }, i) => ({ id, name, pages, page: place?.page ?? 0, due: due[i] }));
  },
  async due({ id }) { const t = (await open()).transaction(['docs', 'strokes']); return dueOf(await got(t.objectStore('docs').get(id)), t.objectStore('strokes')); },
  covers: async ({ doc }) => (await got((await open()).transaction('strokes').objectStore('strokes').getAll(IDBKeyRange.bound([doc], [doc, []])))).filter(s => s.tool === 'cover').map(({ page, id, pts }) => ({ page, id, pts: [...pts] })),
  // All that is highlighted in this PDF. What an eraser left of one line is one entry still.
  async marks({ doc }) { const all = new Map(); for (const { tool, page, z, pts, width } of await got((await open()).transaction('strokes').objectStore('strokes').getAll(IDBKeyRange.bound([doc], [doc, []])))) if (tool === 'highlighter') { const k = `${page}/${z}`; if (!all.has(k)) all.set(k, { page, width, lines: [] }); all.get(k).lines.push([...pts]); } return [...all.values()]; },
  async forget({ id }) { const t = (await open()).transaction(['docs', 'files', 'texts'], 'readwrite'), docs = t.objectStore('docs'), end = done(t), d = await got(docs.get(id)); t.objectStore('files').delete(id); t.objectStore('texts').delete(id); if (d) docs.put({ ...d, kept: 0 }); await end; },

  // For the search through every PDF: those whose words are still to be read, newest first. The mark on the PDF says which way of reading
  // made them, and the record itself must be there too, since notes brought from elsewhere carry the mark without it.
  async unread({ version }) {
    const t = (await open()).transaction(['docs', 'texts']), [docs, read] = await Promise.all([got(t.objectStore('docs').getAll()), got(t.objectStore('texts').getAllKeys())]), has = new Set(read);
    return docs.filter(d => d.kept && !(d.read === version && has.has(d.id))).sort((a, b) => b.opened - a.opened).map(d => d.id);
  },
  // The words arrive as two files in memory, which cost the page nothing to hand on. `cuts` says how long each page is in the folded one.
  async putTexts({ doc, version, folded, cuts, raw, at }) {
    const all = await folded.text(); let from = 0; const pages = cuts.map(n => all.slice(from, from += n));
    const t = (await open()).transaction(['docs', 'texts'], 'readwrite', { durability: 'relaxed' }), docs = t.objectStore('docs'), end = done(t), d = await got(docs.get(doc));
    if (d?.kept) { t.objectStore('texts').put({ doc, version, pages, raw, at }); docs.put({ ...d, read: version }); } // not if it was taken off the list meanwhile
    await end;
  },

  // All strokes of one page. Their points travel as one block of memory, which costs the page nothing to receive.
  async ink({ doc, page }) {
    const all = await got((await open()).transaction('strokes').objectStore('strokes').getAll(IDBKeyRange.bound([doc, page], [doc, page, []])));
    const ink = pack(all.map(({ doc, at, ...s }) => s)); return withTransfer(ink, [ink.pts.buffer]);
  },
  // Every stroke of a document, also of pages that were never opened
  async allInk({ doc }) {
    const all = await got((await open()).transaction('strokes').objectStore('strokes').getAll(IDBKeyRange.bound([doc], [doc, []])));
    const ink = pack(all.map(({ doc, at, ...s }) => s)); return withTransfer(ink, [ink.pts.buffer]);
  },
  // What is known of a whiteboard. One that still has pages becomes a single board first.
  async board({ id }) {
    const said = await joinPages(id); if (said) news.postMessage({ tab, doc: id, ...said });
    return { about: await got((await open()).transaction('docs').objectStore('docs').get(id)) ?? {} };
  },
  // The whiteboards that belong to no PDF, the last one used first: how much is on each, and when something was last written there
  async boards() {
    const t = (await open()).transaction(['docs', 'strokes']), strokes = t.objectStore('strokes'), docs = new Map((await got(t.objectStore('docs').getAll(shelf()))).map(d => [d.id, d])); if (!docs.has('whiteboard:own') && await inkOn(strokes, 'whiteboard:own')) docs.set('whiteboard:own', { id: 'whiteboard:own' });
    const all = await Promise.all([...docs.values()].filter(d => !d.thrown).map(async ({ id, name, opened = 0, paper0 }) => { const range = IDBKeyRange.bound([id], [id, []]), lines = await got(strokes.count(range)); return { id, name, opened, paper0, lines, last: opened }; })); return all.sort((a, b) => b.opened - a.opened);
  },
  // Those that were thrown away more than a day ago
  async sweepBoards() {
    const t = (await open()).transaction(['docs', 'strokes', 'gone'], 'readwrite'), docs = t.objectStore('docs'), old = (await got(docs.getAll(shelf()))).filter(d => d.thrown && Date.now() - d.thrown > 864e5);
    for (const { id } of old) { const range = IDBKeyRange.bound([id], [id, []]); t.objectStore('strokes').delete(range); t.objectStore('gone').delete(range); docs.delete(id); } await done(t);
  },
  /* Pictures on whiteboards. One picture can lie on several of them, and is kept once. */
  async putPicture({ blob }) {
    const id = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].map(v => v.toString(16).padStart(2, '0')).join(''), t = (await open()).transaction('pictures', 'readwrite', { durability: 'strict' }), end = done(t); t.objectStore('pictures').put({ id, blob, at: Date.now() }); await end; return id;
  },
  getPicture: async ({ id }) => (await got((await open()).transaction('pictures').objectStore('pictures').get(id)))?.blob ?? null,
  // Lets go of pictures that have lain on no board for a week. Until then an undo in some tab may still want them.
  async sweepPictures() {
    const db = await open(); if (!await got(db.transaction('pictures').objectStore('pictures').count())) return; const used = new Set(); // read first and by itself, so that no line has to wait for this
    await new Promise((ok, no) => { const r = db.transaction('strokes').objectStore('strokes').openCursor(); r.onsuccess = () => { const c = r.result; if (!c) return ok(); if (c.value.pic) used.add(c.value.pic); c.continue(); }; r.onerror = () => no(r.error); });
    const t = db.transaction('pictures', 'readwrite', { durability: 'relaxed' }), end = done(t), pictures = t.objectStore('pictures'); for (const id of await got(pictures.getAllKeys())) { const p = await got(pictures.get(id)); if (used.has(id)) { if (p.idle) { delete p.idle; pictures.put(p); } } else if (!p.idle) pictures.put({ ...p, idle: Date.now() }); else if (Date.now() - p.idle > 7 * 864e5) pictures.delete(id); } await end;
  },
  // Answers only when the disk itself has the ink, not just the system's memory. `set` holds facts about the document, saved together with it.
  // When a line was changed or erased is kept too, for the day when notes from another device are brought in.
  async saveInk({ doc, ink, set = null }) {
    const { puts, dels } = unpack(ink, true), writing = own(doc); let back = false;
    const t = (await open()).transaction(['strokes', 'gone', ...(set || writing ? ['docs'] : [])], 'readwrite', { durability: 'strict' }), s = t.objectStore('strokes'), gone = t.objectStore('gone'), end = done(t), at = Date.now();
    try {
      for (const [page, id] of dels) { s.delete([doc, page, id]); gone.put({ doc, page, id, at }); } for (const p of puts) { s.put({ doc, ...p, at }); gone.delete([doc, p.page, p.id]); }
      // A line still on its way when another tab deleted this board keeps the whole board.
      if (set || writing) {
        const docs = t.objectStore('docs'), was = await got(docs.get(doc)), next = { ...was, id: doc, ...set };
        if (writing && (was?.thrown || !was)) { back = true; delete next.thrown; next.opened = at; }
        if (back || set) docs.put(next);
      }
    } catch (e) { try { t.abort(); } catch {} end.catch(() => {}); throw e; }
    await end;
    news.postMessage({ tab, doc, puts, dels, set, ...(back && { thrown: 0 }) });
  },

  // Words read from the pictures of pages, so that no page is read twice.
  words: async ({ doc }) => (await got((await open()).transaction('words').objectStore('words').getAll(IDBKeyRange.bound([doc], [doc, []])))).filter(w => w.version === WORDS).map(({ page, lines }) => ({ page, lines })),
  async rescue({ doc, ink, set = null, at }) {
    const { puts, dels } = unpack(ink, true), t = (await open()).transaction(['strokes', 'gone', 'docs'], 'readwrite', { durability: 'strict' }), [s, gone, docs] = ['strokes', 'gone', 'docs'].map(n => t.objectStore(n)), end = done(t), back = [], away = [];
    const newer = async (...key) => Math.max(...(await Promise.all([s, gone].map(o => got(o.get([doc, ...key]))))).map(v => v?.at ?? 0)) > at;
    try {
      for (const p of puts) if (!await newer(p.page, p.id)) { s.put({ doc, ...p, at }); gone.delete([doc, p.page, p.id]); back.push(p); } for (const [page, id] of dels) if (!await newer(page, id)) { s.delete([doc, page, id]); gone.put({ doc, page, id, at }); away.push([page, id]); }
      const was = await got(docs.get(doc)); if (set || own(doc) && (!was || was.thrown)) { const next = { opened: at, ...was, id: doc, ...set }; delete next.thrown; docs.put(next); }
    } catch (e) { try { t.abort(); } catch {} end.catch(() => {}); throw e; }
    await end; news.postMessage({ tab: 'rescue', doc, puts: back, dels: away, set });
  },
  async putWords({ doc, page, lines }) { const t = (await open()).transaction('words', 'readwrite', { durability: 'relaxed' }); t.objectStore('words').put({ doc, page, version: WORDS, lines }); await done(t); },

  about, takeOut,
  async bringIn(args) { const said = await bringIn(args); if (said.docs.length || said.files) news.postMessage({ tab, again: said.docs }); return said; }, // other tabs that show one of them load it again
});
