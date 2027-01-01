// Nothing that was written is lost: when the engine would like its room back, when the disk is full, when the program is ended by force
// meanwhile, and when it is closed in the middle of a save. Usage: node app/tests/keep.mjs [part of a test name]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { start, place, clean, wait, root } from './app.mjs';

const C = path.join(root, '../tests/files'), tests = [], test = (name, run) => tests.push([name, run]);
const pdf = (dir, name) => { const f = path.join(dir, name + '.pdf'); fs.writeFileSync(f, Buffer.concat([fs.readFileSync(path.join(C, 'small.pdf')), Buffer.from(`\n%${name}\n`)])); return f; };
const until = async (what, check, ms = 10000) => { for (const end = Date.now() + ms; ;) { const v = await check(); if (v) return v; if (Date.now() > end) throw new Error(`Timed out: ${what}`); await wait(50); } };
const drawn = p => p.until(() => performance.getEntriesByName('first-page').length, 'the first page', 15000);
const strokes = p => p.eval(async () => { const db = await new Promise(ok => { const r = indexedDB.open('readpdf'); r.onsuccess = () => ok(r.result); }), n = await new Promise(ok => { const r = db.transaction('strokes').objectStore('strokes').count(); r.onsuccess = () => ok(r.result); }); db.close(); return n; });
const write = async (p, y = 300) => { if (!await p.eval(() => document.body.classList.contains('inking'))) { await p.key('p'); await p.until(() => document.body.classList.contains('inking'), 'writing'); } await p.mouse('mousePressed', 400, y); for (let i = 1; i < 25; i++) await p.mouse('mouseMoved', 400 + 6 * i, y + 20 * Math.sin(i / 5)); await p.mouse('mouseReleased', 550, y); };
const full = (p, on) => p.inWorker('store-worker', on ? `for (const n of ['put', 'delete']) { const real = IDBObjectStore.prototype[n]; IDBObjectStore.prototype['real_' + n] ??= real; IDBObjectStore.prototype[n] = function () { throw new DOMException('no room', 'QuotaExceededError'); }; }` : `for (const n of ['put', 'delete']) IDBObjectStore.prototype[n] = IDBObjectStore.prototype['real_' + n];`); // as when the disk has no room
const files = data => { try { return fs.readdirSync(path.join(data, 'Unsaved')).filter(f => f.endsWith('.json')).map(f => path.join(data, 'Unsaved', f)); } catch { return []; } };
const held = f => JSON.parse(fs.readFileSync(f, 'utf8')).changes.length;

test('the engine promises to keep the notes', async t => {
  const a = await t.start({ files: [pdf(t.dir(), 'Study')] }), p = await a.page('Study'); await drawn(p); await p.until(() => navigator.storage.persisted(), 'lasting storage'); return [p];
});
test('closed in the middle of a save, it waits for it', async t => {
  const data = t.dir(), f = pdf(t.dir(), 'Study'); let a = await t.start({ data, files: [f] }), p = await a.page('Study'); await drawn(p);
  // As long as this holds the strokes, a save is on its way and does not end
  await p.eval(() => new Promise(ok => { const r = indexedDB.open('readpdf'); r.onsuccess = () => { const s = r.result.transaction('strokes', 'readwrite').objectStore('strokes'), end = performance.now() + 1100; const on = () => { const c = s.count(); c.onsuccess = () => { ok(); if (performance.now() < end) on(); }; }; on(); }; }));
  await write(p); void p.eval(() => { chrome.webview.postMessage({ call: 'quit' }); }).catch(() => {}); await a.gone;
  a = await t.start({ data }); p = await a.page('Study'); await drawn(p); assert.equal(await strokes(p), 1); return [p];
});
test('a full disk: what was written is kept beside the notes, outlives an end by force, and comes in once there is room', async t => {
  const data = t.dir(), f = pdf(t.dir(), 'Study'); let a = await t.start({ data, files: [f] }), p = await a.page('Study'); await drawn(p); await write(p); await until('the first line', async () => await strokes(p) === 1);
  await full(p, true); await write(p, 360); await write(p, 420); await p.until(() => /not saved yet/.test(document.querySelector('.toast')?.textContent), 'it is said'); await until('two changes in a file', () => files(data).length === 1 && held(files(data)[0]) === 2);
  const copy = fs.readFileSync(files(data)[0]), name = path.basename(files(data)[0]); execFileSync('taskkill.exe', ['/F', '/T', '/PID', String(a.pid)], { windowsHide: true, stdio: 'ignore' }); await a.gone; await wait(500);
  a = await t.start({ data }); p = await a.page('Study'); await drawn(p); await until('all three lines', async () => await strokes(p) === 3); await p.until(() => document.querySelectorAll('.page').length && /2 changes from before/.test(document.querySelector('.toast')?.textContent), 'it is said'); await until('the file is gone', () => !files(data).length);
  // The same file once more: a line that was taken away since stays away
  await write(p, 480); await p.key('z', { ctrl: true }); await until('three', async () => await strokes(p) === 3); await p.eval(async () => { const db = await new Promise(ok => { const r = indexedDB.open('readpdf'); r.onsuccess = () => ok(r.result); }), tr = db.transaction(['strokes', 'gone'], 'readwrite'), s = tr.objectStore('strokes'), all = await new Promise(ok => { const r = s.getAll(); r.onsuccess = () => ok(r.result); }), last = all.sort((a, b) => a.at - b.at || a.pts[1] - b.pts[1]).at(-1); s.delete([last.doc, last.page, last.id]); tr.objectStore('gone').put({ doc: last.doc, page: last.page, id: last.id, at: Date.now() }); await new Promise(ok => { tr.oncomplete = ok; }); db.close(); });
  assert.equal(await strokes(p), 2); await a.close(); fs.writeFileSync(path.join(data, 'Unsaved', name), copy); a = await t.start({ data }); p = await a.page('Study'); await drawn(p); await until('the file was looked at', () => !files(data).length); assert.equal(await strokes(p), 2, 'what was erased since does not come back'); return [p];
});
test('there is room again: it saves by itself and the file goes', async t => {
  const data = t.dir(), a = await t.start({ data, files: [pdf(t.dir(), 'Study')] }), p = await a.page('Study'); await drawn(p); await full(p, true); await write(p); await until('a file', () => files(data).length === 1); await full(p, false); await until('saved', async () => await strokes(p) === 1, 20000); await until('no file', () => !files(data).length); return [p];
});
test('when nothing can be written at all, neither the tab nor the window goes without being asked', async t => {
  const data = t.dir(), dir = t.dir(), a = await t.start({ data, files: [pdf(dir, 'Other'), pdf(dir, 'Study')] }), p = await a.page('Study'); await drawn(p); fs.writeFileSync(path.join(data, 'Unsaved'), 'in the way'); await full(p, true); await write(p); await p.until(() => /not saved yet/.test(document.querySelector('.toast')?.textContent), 'it is said');
  const tabs = async () => (await a.tabs()).filter(x => x.url.includes('Study')).length; await p.key('w', { ctrl: true }); await wait(4000); assert.equal(await tabs(), 1, 'the tab stays'); void p.eval(() => { chrome.webview.postMessage({ call: 'quit' }); }); await wait(4500); assert.equal(a.child.exitCode, null, 'the window stays'); assert.equal(await p.eval(() => document.visibilityState), 'visible');
  fs.rmSync(path.join(data, 'Unsaved')); await full(p, false); await until('saved', async () => await strokes(p) === 1, 25000); t.faults(data); return [p];
});

const only = process.argv[2]; let failed = 0, ran = 0;
for (const [name, run] of tests) {
  if (only && !name.includes(only)) continue; ran++; const open = [], dirs = [], began = Date.now(), t = { dir() { const d = place(); dirs.push(d); return d; }, faults: d => fs.rmSync(path.join(d, 'faults.txt'), { force: true }), start: async o => { const a = await start(o); open.push(a); dirs.push(a.data); return a; } };
  try { const pages = await run(t); assert.deepEqual(pages.flatMap(p => p.errors), [], 'errors in the pages'); for (const a of open.reverse()) await a.close(); console.log(`pass  ${name} (${((Date.now() - began) / 1000).toFixed(1)} s)`); } catch (e) { failed++; console.log(`FAIL  ${name}\n${e.stack}`); }
  for (const a of open) await a.close().catch(() => {}); await clean(...new Set(dirs));
}
console.log(`\n${ran - failed} of ${ran} passed`); process.exit(failed ? 1 : 0);
