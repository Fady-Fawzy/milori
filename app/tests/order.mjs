// Putting things in order on the whiteboard: edges that catch on one another, things that are tied together. And the way back after a
// jump in a PDF. Usage: node app/tests/order.mjs [part of a test name]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { start, place, clean, wait, root } from './app.mjs';

const C = path.join(root, '../tests/files'), tests = [], test = (name, run) => tests.push([name, run]);
const until = async (what, check, ms = 8000) => { for (const end = Date.now() + ms; ;) { const v = await check(); if (v) return v; if (Date.now() > end) throw new Error(`Timed out: ${what}`); await wait(50); } };
const ink = p => p.eval(async () => { const db = await new Promise(ok => { const r = indexedDB.open('readpdf'); r.onsuccess = () => ok(r.result); }), all = await new Promise(ok => { const r = db.transaction('strokes').objectStore('strokes').getAll(); r.onsuccess = () => ok(r.result); }); db.close(); return all.sort((a, b) => a.z - b.z).map(({ id, tie, pts }) => { const x = [...pts].filter((v, i) => i % 3 === 0), y = [...pts].filter((v, i) => i % 3 === 1); return { id, tie, l: Math.min(...x), r: Math.max(...x), t: Math.min(...y), b: Math.max(...y) }; }); });
const board = async a => { const l = await a.page(null); await l.until(() => performance.getEntriesByName('library').length, 'library'); await l.click('#own'); const p = await a.page('?board'); await p.until(() => { const b = document.querySelector('.board:not(.away)'); return b && !b.hidden && b.querySelector('.page'); }, 'the whiteboard'); await wait(400); return p; };
const drag = async (p, [x0, y0], [x1, y1], o = {}, hold) => { await p.mouse('mouseMoved', x0, y0, { buttons: 0, button: 'none', ...o }); await p.mouse('mousePressed', x0, y0, o); for (let i = 1; i <= 12; i++) { await p.mouse('mouseMoved', x0 + (x1 - x0) * i / 12, y0 + (y1 - y0) * i / 12, o); await wait(12); } await wait(120); const seen = hold ? await hold() : null; await p.mouse('mouseReleased', x1, y1, o); await wait(350); return seen; };
const box = async (p, from, to) => { await p.eval(async () => { const { run } = await import('./src/shortcuts.js'); run('shape', 'box'); }); await wait(120); const n = (await ink(p)).length; await drag(p, from, to); await until('the box is on the disk', async () => (await ink(p)).length === n + 1); };
const lasso = async p => { await p.key('l'); await wait(150); }, tap = async (p, x, y) => { await p.mouse('mousePressed', x, y); await p.mouse('mouseReleased', x, y); await wait(250); };
const lines = p => p.eval(() => [...document.querySelectorAll('.guide:not([hidden])')].map(e => e.className.split(' ')[1]).sort()), picked = p => p.eval(() => { const f = document.querySelector('.picked'); if (!f) return null; const r = f.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map(Math.round); });
const about = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a}, not ${b}`), ctrl = { modifiers: 2 }, shift = { modifiers: 8 };

test('a moved shape catches on the edges of another, Shift keeps it straight, Ctrl lets it go, and words have no part in it', async t => {
  const p = await board(await t.start({ folders: [t.dir()] })); await box(p, [300, 200], [480, 300]); await box(p, [640, 420], [760, 500]); const [a] = await ink(p), one = (a.r - a.l) / 180, moved = was => until('it is moved and saved', async () => { const x = await ink(p); return x[1].l !== was && x; }); // units in a CSS pixel
  await lasso(p); await tap(p, 640, 460); assert.ok(await picked(p), 'the second is chosen');
  const seen = await drag(p, [700, 460], [700 - 337, 460], {}, async () => { let l = []; for (let i = 0; i < 40 && !l.length; i++) { l = await lines(p); await wait(40); } return l; }); assert.deepEqual(seen, ['plumb'], 'a line shows it'); assert.deepEqual(await lines(p), [], 'and is gone afterwards'); let s = await until('it is saved', async () => { const x = await ink(p); return x[1].l < 700 && x; }); about(s[1].l, a.l, .6, 'its left edge stands under the other');
  const before = s[1].l; await drag(p, [363, 460], [363 + 5, 463], ctrl); s = await moved(before); about(s[1].l, a.l + 5 * one, 4, 'free with Ctrl');
  const was = s[1]; await drag(p, [368, 463], [368 + 210, 463 + 40], shift); s = (await moved(was.l))[1]; about(s.t, was.t, .6, 'level with Shift'); assert.ok(s.l > was.l + 180 * one);
  await p.key('p'); await wait(150); const n = (await ink(p)).length; await p.mouse('mousePressed', 300, 560); for (let i = 1; i < 30; i++) { await p.mouse('mouseMoved', 300 + 4 * i, 560 + 14 * Math.sin(i / 2)); await wait(5 + i % 7); } await p.mouse('mouseReleased', 416, 560); await until('a word', async () => (await ink(p)).length === n + 1);
  await lasso(p); await tap(p, 304, 563); const free = await drag(p, [360, 556], [357, 556], {}, () => lines(p)); assert.deepEqual(free, [], 'nothing pulls at handwriting'); return [p];
});
test('what is tied together is chosen, moved, copied and kept together, until it is untied', async t => {
  const data = t.dir(), dir = t.dir(); let a = await t.start({ data, folders: [dir] }), p = await board(a); await box(p, [300, 200], [400, 260]); await box(p, [440, 200], [540, 260]); await box(p, [800, 480], [900, 540]);
  await lasso(p); await drag(p, [270, 180], [270, 181]); await p.mouse('mousePressed', 280, 180); for (const [x, y] of [[560, 180], [560, 280], [280, 280], [280, 182]]) { for (let i = 0; i < 4; i++) await p.mouse('mouseMoved', x, y); await wait(20); } await p.mouse('mouseReleased', 280, 182); await wait(300);
  await p.key('g', { ctrl: true }); await until('two are tied', async () => { const s = await ink(p); return s[0].tie && s[0].tie === s[1].tie && !s[2].tie; }); await p.key('Escape'); await wait(200); assert.equal(await picked(p), null);
  await tap(p, 300, 230); let f = await until('it is chosen', () => picked(p)); assert.ok(f && f[2] - f[0] > 230, `one press chooses both: ${f}`); await p.key('d', { ctrl: true }); const s = await until('a copy', async () => { const x = await ink(p); return x.length === 5 && x; }), names = new Set(s.map(x => x.tie).filter(Boolean)); assert.equal(names.size, 2, 'the copy is tied by itself');
  await p.key('z', { ctrl: true }); await until('taken back', async () => (await ink(p)).length === 3); await a.close(); a = await t.start({ data, folders: [dir] }); p = await a.page('?board'); await p.until(() => document.querySelector('.board .page'), 'the whiteboard again'); await wait(700); await lasso(p); await tap(p, 300, 230); f = await picked(p); assert.ok(f && f[2] - f[0] > 230, 'still tied after a restart');
  await p.key('g', { ctrl: true, shift: true }); await until('untied', async () => (await ink(p)).every(x => !x.tie)); await p.key('Escape'); await wait(200); await tap(p, 300, 230); f = await picked(p); assert.ok(f && f[2] - f[0] < 130, 'one by one again'); return [p];
});
test('after a jump there is a way back: the keys, the side buttons of a mouse, and a press', async t => {
  const dir = t.dir(), f = path.join(dir, 'Study.pdf'); fs.copyFileSync(path.join(C, 'big-300.pdf'), f); const p = await (await t.start({ files: [f] })).page('Study'); await p.until(() => performance.getEntriesByName('first-page').length, 'the first page', 15000);
  const at = n => p.until(n => document.querySelector('#page').value === String(n), `page ${n}`, 6000, n), go = async n => { await p.eval(n => { const e = document.querySelector('#page'); e.focus(); e.value = n; e.dispatchEvent(new Event('change', { bubbles: true })); e.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true })); }, String(n)); await at(n); };
  await go(40); await p.until(() => /Back to page 1/.test(document.querySelector('.toast')?.textContent), 'it is offered'); const alt = async code => { for (const type of ['rawKeyDown', 'keyUp']) await p.send('Input.dispatchKeyEvent', { type, key: code, code, windowsVirtualKeyCode: code === 'ArrowLeft' ? 37 : 39, modifiers: 1 }); };
  await alt('ArrowLeft'); await at(1); await alt('ArrowRight'); await at(40); const side = async button => { for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: 500, y: 400, button, clickCount: 1 }); }; await side('back'); await at(1); await wait(300); await at(1); await side('forward'); await at(40);
  await go(90); await p.until(() => /Back to page 40/.test(document.querySelector('.toast')?.textContent), 'and again'); await p.eval(() => [...document.querySelectorAll('.toast button')].find(b => /Back to page/.test(b.textContent)).click()); await at(40); return [p];
});

const only = process.argv[2]; let failed = 0, ran = 0;
for (const [name, run] of tests) {
  if (only && !name.includes(only)) continue; ran++; const open = [], dirs = [], began = Date.now(), t = { dir() { const d = place(); dirs.push(d); return d; }, start: async o => { const a = await start(o); open.push(a); dirs.push(a.data); return a; } };
  try { const pages = await run(t); assert.deepEqual(pages.flatMap(p => p.errors), [], 'errors in the pages'); for (const a of open.reverse()) await a.close(); console.log(`pass  ${name} (${((Date.now() - began) / 1000).toFixed(1)} s)`); } catch (e) { failed++; console.log(`FAIL  ${name}\n${e.stack}`); }
  for (const a of open) await a.close().catch(() => {}); await clean(...new Set(dirs));
}
console.log(`\n${ran - failed} of ${ran} passed`); process.exit(failed ? 1 : 0);
