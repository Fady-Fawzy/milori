// All notes in one file, to take them to another device or from the extension to the website, and the way back in. Coming in, they
// are added to what is here: the newer version of a line counts, and no ink disappears unless the person says so.
// The file: "ReadPDF1", the lengths of the two parts that follow, what is known of everything (JSON, zipped), all positions
// (zipped), and then the PDFs as they are, if they come along, and the pictures on whiteboards, which always do.
import { open, done, got, tidy, LARGEST } from './db.js';
import { KINDS } from '../ink/paper.js';
import { pack, unpack } from '../ink/pack.js';
import { onOne } from '../ink/paper.js';
import { joinPages } from './pages.js';

export const MAGIC = 'ReadPDF1';
const HEAD = 16, VERSION = 1, BOARD = 'whiteboard:', OWN = BOARD + 'own', /* boards that belong to no PDF begin with this */ when = s => s.at ?? s.z ?? 0, ofPdf = id => id.startsWith(BOARD) ? id.slice(BOARD.length) : id, keyOf = s => `${s.page}/${s.id}`;
const zip = part => new Response(new Blob([part]).stream().pipeThrough(new CompressionStream('gzip'))).blob(), unzip = part => new Response(part.stream().pipeThrough(new DecompressionStream('gzip')));
const no = (name, message) => Object.assign(new Error(message), { name });

const discarded = docs => new Set(docs.filter(d => d.id.startsWith(OWN) && d.thrown).map(d => d.id));
// How many PDFs have notes, and how much room the copies of the PDFs take
export async function about() {
  const t = (await open()).transaction(['docs', 'strokes']), docs = await got(t.objectStore('docs').getAll()), keys = await got(t.objectStore('strokes').getAllKeys());
  const out = discarded(docs), kept = keys.filter(([doc]) => !out.has(doc)), on = new Set(kept.map(([doc]) => doc)); for (const d of docs) if (d.id.startsWith(OWN) && !d.thrown) on.add(d.id);
  const mine = [...on].filter(id => id.startsWith(OWN)); return { pdfs: new Set([...on].filter(id => !id.startsWith(OWN)).map(ofPdf)).size, own: mine.length, lines: kept.length, files: docs.filter(d => d.kept).length, size: docs.reduce((n, d) => n + (d.kept ?? 0), 0) };
}

export async function takeOut({ pdfs }) {
  const t = (await open()).transaction(['docs', 'strokes', 'gone', 'files', 'pictures']), [saved, lines, erased] = await Promise.all(['docs', 'strokes', 'gone'].map(n => got(t.objectStore(n).getAll())));
  // Leave out deleted boards before looking for pictures. A picture on two boards may still be needed.
  const out = discarded(saved), docs = saved.filter(d => !out.has(d.id)), strokes = lines.filter(s => !out.has(s.doc)), gone = erased.filter(g => !out.has(g.doc));
  const pics = (await Promise.all([...new Set(strokes.map(s => s.pic).filter(Boolean))].map(id => got(t.objectStore('pictures').get(id))))).filter(Boolean);
  // A PDF that was made from another file and written on always comes along: no other device could make the same one again.
  const inked = new Set(strokes.map(s => s.doc)), touched = new Set([...strokes, ...gone].map(s => ofPdf(s.doc))), files = (await Promise.all(docs.filter(d => d.kept && (pdfs || d.from && inked.has(d.id))).map(d => got(t.objectStore('files').get(d.id))))).filter(Boolean), along = new Set(files.map(f => f.id));
  // One that was made again since has other bytes than its name says, so their own sum is told as well. A PDF without a copy and without notes is nobody's business.
  const sums = new Map(); for (const d of docs) if (d.from && along.has(d.id)) sums.set(d.id, hex(await crypto.subtle.digest('SHA-256', await files.find(f => f.id === d.id).blob.arrayBuffer()))); const told = docs.filter(d => d.id.startsWith(OWN) || d.kept || touched.has(ofPdf(d.id)));
  const ids = [...new Set([...told, ...files].map(d => d.id).concat([...strokes, ...gone].map(s => s.doc)))], at = new Map(ids.map((id, i) => [id, i]));
  const ink = pack(strokes.map(({ doc, ...s }) => ({ ...s, doc: at.get(doc) }))), text = JSON.stringify({ version: VERSION, made: Date.now(), ids, docs: told.map(({ kept, url, thrown, ...d }) => along.has(d.id) && url ? { ...d, url } : d), gone: gone.map(g => [at.get(g.doc), g.page, g.id, g.at]), files: [...files, ...pics].map(f => [f.id, f.blob.size, ...(sums.has(f.id) ? [sums.get(f.id)] : [])]), pics: pics.map(p => [p.id, p.blob.type]), ink: ink.text }); // an older Milori takes the pictures for PDFs it knows nothing of, and leaves them
  const [a, b] = await Promise.all([zip(text), zip(ink.pts)]), sizes = new DataView(new ArrayBuffer(8)); sizes.setUint32(0, a.size, true); sizes.setUint32(4, b.size, true);
  return new Blob([MAGIC, sizes, a, b, ...[...files, ...pics].map(f => f.blob)], { type: 'application/x-readpdf' });
}

async function read(blob) {
  const head = await blob.slice(0, HEAD).arrayBuffer(); if (new TextDecoder().decode(head.slice(0, 8)) !== MAGIC) throw no('Foreign', 'This is not a file with Milori notes');
  const cut = () => no('Cut', 'This file is not complete. Copy it once more, and try again.'); if (head.byteLength < HEAD) throw cut(); const v = new DataView(head), a = v.getUint32(8, true), b = v.getUint32(12, true), from = HEAD + a + b; if (blob.size < from) throw cut();
  let all, pts; try { all = await unzip(blob.slice(HEAD, HEAD + a)).json(); pts = new Float32Array(await unzip(blob.slice(HEAD + a, from)).arrayBuffer()); } catch { throw cut(); }
  if (all.version > VERSION) throw no('Newer', 'This file was made by a newer Milori. Update Milori here first.');
  if (blob.size !== all.files.reduce((n, [, size]) => n + size, from)) throw cut();
  let to = from; const kinds = new Map(all.pics ?? []), files = all.files.map(([id, size, sum]) => ({ id, sum, picture: kinds.has(id), blob: blob.slice(to, to += size, kinds.get(id) ?? 'application/pdf') })), board = doc => all.ids[doc]?.startsWith(BOARD), lines = unpack({ text: all.ink, pts }, true).puts.map(s => board(s.doc) ? onOne(s) : s), strokes = lines.filter(sound);
  return { ...all, docs: all.docs.map(whole), files, strokes, gone: all.gone.map(g => board(g[0]) ? [g[0], 0, g[2], g[3]] : g), broken: lines.length - strokes.length }; // a whiteboard that still had pages comes in as one board
}
// No pen leaves numbers like these behind, and a line that reaches to the end of the world would stop the page that shows it.
const FAR = 1e6, sound = s => Number.isInteger(s.page) && s.page >= 0 && s.page < 1e5 && Number.isFinite(s.z) && s.width >= 0 && s.width < FAR && s.pts.length > 0 && s.pts.length % 3 === 0 && s.pts.every(v => Math.abs(v) < FAR)
  && (s.tool !== 'text' && s.tool !== 'note' || typeof s.text === 'string' && s.size > 0 && s.pts[3] - s.pts[0] >= .1 * s.size);
// What is known of a PDF, without what cannot be true
const number = Number.isFinite, words = v => typeof v === 'string', spot = v => !!v && typeof v === 'object' && ['x', 'y', 'zoom', 'page', 'rotation'].every(k => v[k] === undefined || number(v[k])) && !((v.rotation ?? 0) % 90) && (v.size === undefined || Array.isArray(v.size) && v.size.length === 2 && v.size.every(n => n > 0 && number(n)));
const TRUE = { thrown: () => false, name: words, url: v => v === null || words(v) && /^https?:/i.test(v), /* the path of a file on another computer leads nowhere here, or somewhere else */ from: words, opened: number, pages: number, count: number, place: spot, places: v => Array.isArray(v) && v.every(p => spot(p) && words(p.name)) };
const whole = d => Object.fromEntries(Object.entries(d).filter(([k, v]) => /^paper\d+$/.test(k) ? Object.hasOwn(KINDS, v) : k.startsWith('card:') ? Array.isArray(v) && v.length >= 4 && v.every(number) : TRUE[k]?.(v) ?? true));
const hex = buffer => Array.from(new Uint8Array(buffer), v => v.toString(16).padStart(2, '0')).join('');

// `erase`: also here what was erased on the other device. `revive`: bring back what was erased here later. Both are only done after the
// person was asked; until then they are counted. `inkOnly` is for that second time.
export async function bringIn({ blob, erase = false, revive = false, inkOnly = false }) {
  const all = await read(blob), said = { added: 0, changed: 0, erased: 0, erasable: 0, revivable: 0, boards: 0, files: 0, full: 0, bad: 0, broken: all.broken, docs: [] };
  // A PDF is known by the sum of its bytes. One that was damaged on the way would never be found again.
  for (const id of all.ids) if (id.startsWith(BOARD)) await joinPages(id); // also here, or its lines would not be known again
  const made = new Set(all.docs.filter(d => d.from).map(d => d.id)); const have = new Set((await got((await open()).transaction('docs').objectStore('docs').getAll())).filter(d => d.kept).map(d => d.id)), files = [], pictures = [];
  if (!inkOnly) for (const f of all.files) if (!have.has(f.id) && f.blob.size <= LARGEST) { if (hex(await crypto.subtle.digest('SHA-256', await f.blob.arrayBuffer())) === (made.has(f.id) && f.sum || f.id)) (f.picture ? pictures : files).push(f.picture ? { id: f.id, blob: new Blob([await f.blob.arrayBuffer()], { type: f.blob.type }), at: Date.now() } : f); else said.bad++; } // a picture of its own, not a piece of this file

  const of = all.ids.map(() => ({ strokes: [], gone: [] })); for (const { doc, ...s } of all.strokes) of[doc].strokes.push(s); for (const [doc, page, id, at] of all.gone) of[doc].gone.push({ page, id, at });
  const t = (await open()).transaction(['docs', 'strokes', 'gone', 'files', 'texts', 'pictures'], 'readwrite', { durability: 'strict' }), [docs, strokes, gone, kept] = ['docs', 'strokes', 'gone', 'files'].map(n => t.objectStore(n)), end = done(t), now = Date.now();
  try {
    for (const [i, doc] of all.ids.entries()) {
      const range = IDBKeyRange.bound([doc], [doc, []]), had = await got(strokes.getAll(range)), here = new Map(had.map(s => [keyOf(s), when(s)])), left = new Map((await got(gone.getAll(range))).map(g => [keyOf(g), g.at])), came = new Set(); let touched = false;
      const put = s => { strokes.put({ ...s, doc, at: when(s) }); gone.delete([doc, s.page, s.id]); came.add(keyOf(s)); touched = true; };
      for (const s of of[i].strokes) {
        const k = keyOf(s), mine = here.get(k), lost = left.get(k);
        if (mine !== undefined) { if (when(s) > mine) { put(s); said.changed++; } } else if (lost > when(s)) { said.revivable++; if (revive) { put({ ...s, at: now }); said.added++; } } else { put(s); said.added++; }
      }
      // A line that was moved to another page, or of which a part was rubbed out, is changed and not erased: what became of it is in the file, no older than that.
      const ids = Map.groupBy(of[i].strokes, s => s.id), pieces = Map.groupBy(of[i].strokes, s => `${s.page}/${s.z}`), was = new Map(had.map(s => [keyOf(s), s]));
      const became = g => ids.get(g.id)?.some(s => s.page !== g.page && when(s) >= g.at && (came.has(keyOf(s)) || here.has(keyOf(s)))) || pieces.get(`${g.page}/${was.get(keyOf(g)).z}`)?.some(s => s.id !== g.id && when(s) >= g.at && came.has(keyOf(s)) && !here.has(keyOf(s)));
      for (const g of of[i].gone) {
        const k = keyOf(g), mine = here.get(k), key = { doc, page: g.page, id: g.id, at: g.at };
        if (mine === undefined) { if (!(left.get(k) >= g.at)) gone.put(key); } else if (g.at > mine && became(g)) { strokes.delete([doc, g.page, g.id]); gone.put(key); said.changed++; touched = true; } else if (g.at > mine) { said.erasable++; if (erase) { strokes.delete([doc, g.page, g.id]); gone.put(key); said.erased++; touched = true; } }
      }
      if (came.size && doc.startsWith(OWN)) {
        const d = await got(docs.get(doc)); if (d?.thrown) { delete d.thrown; docs.put(d); }
        if (!d && !all.docs.some(d => d.id === doc)) docs.put({ id: doc, opened: now });
      }
      if (touched) said.docs.push(doc);
    }
    for (const p of pictures) t.objectStore('pictures').put(p);
    if (!inkOnly) for (const d of all.docs) {
      const mine = await got(docs.get(d.id)); if (!mine) { docs.put({ ...d, kept: 0 }); if (d.id.startsWith(OWN) && !said.docs.includes(d.id)) { said.docs.push(d.id); said.boards++; } continue; }
      const both = (d.opened ?? 0) > (mine.opened ?? 0) ? { ...mine, ...d } : { ...d, ...mine }; if (d.from && mine.from) both.from = [...new Set(`${mine.from} ${d.from}`.split(' '))].slice(-20).join(' '); // every file it was made from finds it
      for (const k of Object.keys(mine)) if (/^paper\d+$/.test(k)) both[k] = mine[k]; for (const k of Object.keys(both)) if (k.startsWith('card:') && d[k] && mine[k]) both[k] = d[k][2] > mine[k][2] ? d[k] : mine[k]; // the last answer counts
      if (d.places && mine.places) both.places = [...mine.places, ...d.places.filter(p => !mine.places.some(q => q.id === p.id))];
      if (d.count || mine.count) both.count = Math.max(d.count ?? 1, mine.count ?? 1); if (both.count !== mine.count && !said.docs.includes(d.id)) said.docs.push(d.id); docs.put({ ...both, kept: mine.kept ?? 0 });
    }
    for (const f of files) { const d = await got(docs.get(f.id)); if (!d) continue; kept.put({ id: f.id, blob: f.blob }); docs.put({ ...d, kept: f.blob.size }); }
    if (files.length) { await tidy(docs, kept, t.objectStore('texts'), strokes); for (const f of files) if ((await got(docs.get(f.id)))?.kept) said.files++; else said.full++; }
  } catch (e) { try { t.abort(); } catch {} end.catch(() => {}); throw e; }
  await end; return { ...said, pdfs: new Set(said.docs.map(ofPdf)).size };
}
