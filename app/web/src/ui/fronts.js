// The first page of each PDF as a small picture. Each is drawn once, in a worker of its own, when its place comes into view, and kept.
import { connect } from '../lib/rpc.js';
import { reach, urlOf } from '../platform.js';

const WIDE = 176, LARGEST = 120e6; // CSS pixels; bytes, above which a file is not read only for its cover
let db = null; const store = () => db ??= new Promise((ok, no) => { const r = indexedDB.open('readpdf-covers', 1); r.onupgradeneeded = () => r.result.createObjectStore('covers', { keyPath: 'key' }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const got = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
let worker = null, port = null; const host = () => port ??= connect(worker = new Worker('src/reader/pdf-host.js', { type: 'module' }), { password: () => null });
const LONG = 20000; // ms: a PDF that keeps the reader busy for longer has no cover, and the reader is started anew for the next one
const soon = p => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => { worker?.terminate(); worker = port = null; no(Object.assign(new Error('It took too long'), { name: 'Slow' })); }, LONG); })]).finally(() => clearTimeout(t)); };
const keyOf = f => `${f.path}|${f.changed}|${f.size}`;

async function draw(f) {
  const r = await fetch(await reach(urlOf(f.path))); if (!r.ok) throw Object.assign(new Error('Not to be read now'), { name: 'Away' }); const blob = await r.blob(), pdf = await host().call('open', { blob }); try {
    const [w, h] = pdf.size, scale = WIDE * Math.min(2, devicePixelRatio) / w, width = Math.round(w * scale), height = Math.min(Math.round(h * scale), 3 * width), p = await host().call('render', { doc: pdf.doc, id: 1, page: 0, width, height, scale, rotation: 0, x: 0, y: 0 });
    const c = new OffscreenCanvas(width, height), g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, width, height); for (const { y, bitmap } of p.strips) { g.drawImage(bitmap, 0, y); bitmap.close(); } return { picture: await c.convertToBlob({ type: 'image/webp', quality: .84 }), pages: pdf.count };
  } finally { host().send('close', { doc: pdf.doc }); }
}
export async function cover(f) {
  const key = keyOf(f), d = await store(), had = await got(d.transaction('covers').objectStore('covers').get(key)); if (had) return had;
  if (f.cloud || f.size > LARGEST) return { why: f.cloud ? 'In OneDrive' : 'Large file' };
  let made; try { made = { key, ...await soon(draw(f)) }; } catch (e) { made = { key, why: e.name === 'Cancelled' ? 'Needs a password' : 'Cannot be read' }; if (e.name === 'Away') return made; } // another program may only have it open: asked again the next time
  d.transaction('covers', 'readwrite').objectStore('covers').put(made); return made;
}
// Covers of PDFs that were changed or are gone are of no use any more. Looked at once, when there is nothing else to do.
let swept = false;
export function sweep(files) {
  if (swept || !files.length) return; swept = true;
  requestIdleCallback(async () => { try { const here = new Set(files.map(keyOf)), all = (await store()).transaction('covers', 'readwrite').objectStore('covers'); for (const key of await got(all.getAllKeys())) if (!here.has(key)) all.delete(key); } catch (e) { console.warn('Old covers stay:', e.message); } }, { timeout: 30000 });
}
// One after another, the one that was asked for last first: that is where someone is looking now.
const waiting = []; let busy = false;
export function ask(f, show, still) { waiting.push({ f, show, still }); if (!busy) next(); }
async function next() { busy = true; for (let w; (w = waiting.pop());) if (w.still()) w.show(await cover(w.f).catch(() => ({ why: 'Cannot be read' }))); busy = false; }
