// Panes side by side, out of sight like the other tests of the application. A tab cannot be pulled by a mouse on a window that is
// not seen, so the window has a call for tests only that does what the button, a pulled tab and a pulled line do.
// Usage: node app/tests/split.mjs [part of a test name]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { start, place, clean, wait, root, look, screened } from './app.mjs';

const C = path.join(root, '../tests/files'), tests = [], test = (name, run) => tests.push([name, run]);
const shelf = () => { const dir = place(), put = (from, to) => { const f = path.join(dir, to); fs.writeFileSync(f, Buffer.concat([fs.readFileSync(path.join(C, from)), Buffer.from(`\n%${to}\n`)])); return f; }; return { dir, book: put('big-300.pdf', 'Kinetics.pdf'), work: put('small.pdf', 'Homework.pdf'), notes: put('small.pdf', 'Notes.pdf'), lab: put('small.pdf', 'Lab.pdf') }; };
const ready = p => p.until(() => performance.getEntriesByName('library').length, 'the library'), drawn = p => p.until(() => performance.getEntriesByName('first-page').length, 'the first page');
const write = async (p, y = 300) => { await p.key('p'); await p.until(() => document.body.classList.contains('inking'), 'writing'); await p.mouse('mousePressed', 120, y); for (let i = 1; i < 40; i++) await p.mouse('mouseMoved', 120 + 4 * i, y + 20 * Math.sin(i / 5)); await p.mouse('mouseReleased', 280, y); };
const inks = async (p, n) => { const count = () => p.eval(async () => { const db = await new Promise(ok => { const r = indexedDB.open('readpdf'); r.onsuccess = () => ok(r.result); }), all = await new Promise(ok => { const r = db.transaction('strokes').objectStore('strokes').getAll(); r.onsuccess = () => ok(r.result); }); db.close(); return [all.length, new Set(all.map(s => s.doc)).size]; }); let c; for (let i = 0; i < 80; i++) { c = await count(); if (c[0] === n) return c[1]; await wait(25); } assert.equal(c[0], n, 'lines on the disk'); };
const panes = (p, args = {}) => p.eval(async args => { const { app } = await import('./src/platform.js'); return app.call('panes', args); }, args);
const names = s => s.panes.map(q => q.path === null ? 'library' : path.basename(q.path, '.pdf')), inUse = s => names(s)[s.panes.findIndex(q => q.on)];
const until = async (p, check, what) => { let s; for (let i = 0; i < 200; i++) { s = await panes(p); if (check(s)) return s; await wait(25); } assert.fail(`${what}: ${JSON.stringify(s)}`); };
// The page is as large as its pane, less the edge around it, counted in dots of the screen; to two of its own pixels, since the engine rounds when Windows shows text larger
const fits = async (page, s, name) => { const q = s.panes[names(s).indexOf(name)], edge = s.panes.length > 1 ? 4 : 0; await page.until((w, h) => Math.abs(innerWidth * devicePixelRatio - w) <= 2 * devicePixelRatio && Math.abs(innerHeight * devicePixelRatio - h) <= 2 * devicePixelRatio, `${name} to be ${q.w - edge} by ${q.h - edge}`, 8000, (q.w - edge) * s.scale, (q.h - edge) * s.scale); };
const seen = (p, yes = true) => p.until(yes => document.visibilityState === (yes ? 'visible' : 'hidden'), yes ? 'to be seen' : 'to be out of sight', 8000, yes);
const arrow = async (p, key) => { for (const type of ['rawKeyDown', 'keyUp']) await p.send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: key === 'ArrowLeft' ? 37 : 39, modifiers: 3 }); };
const backslash = p => p.key('\\', { ctrl: true, code: 'Backslash' });

test('the button splits and joins: two PDFs at once, each written on; the pane in use; the title bar', async t => {
  const s = shelf(), a = await t.start({ folders: [s.dir], files: [s.book, s.work] }), h = await a.page('Homework'); await drawn(h);
  let now = await panes(h); assert.deepEqual(names(now), ['Homework']); assert.equal(now.bars, 0); await fits(h, now, 'Homework'); assert.ok(now.panes[0].w === now.wide && now.panes[0].h === now.high, 'one pane has all the room, with no edge');
  await panes(h, { press: true }); const k = await a.page('Kinetics'); await drawn(k); now = await panes(h); assert.deepEqual(names(now), ['Homework', 'Kinetics']); assert.equal(inUse(now), 'Kinetics'); assert.equal(now.bars, 1); assert.ok(Math.abs(now.panes[0].w - now.panes[1].w) <= 1); await fits(h, now, 'Homework'); await fits(k, now, 'Kinetics'); await seen(h); await seen(k);
  await write(h); await inks(h, 1); await until(h, n => inUse(n) === 'Homework', 'the pane written in to be in use'); await write(k); assert.equal(await inks(k, 2), 2, 'a line in each PDF'); await until(h, n => inUse(n) === 'Kinetics', 'then the other');
  await arrow(k, 'ArrowLeft'); await until(h, n => inUse(n) === 'Homework', 'Ctrl+Alt+Left'); await arrow(h, 'ArrowRight'); await until(h, n => inUse(n) === 'Kinetics', 'Ctrl+Alt+Right'); await arrow(k, 'ArrowRight'); await until(h, n => inUse(n) === 'Homework', 'round to the first');
  await h.eval(async () => { const { app } = await import('./src/platform.js'); app.send('key', { key: 'D1', ctrl: true, shift: false }); }); now = await until(h, n => inUse(n) === 'Kinetics', 'the key of a tab goes to the pane that has it'); assert.deepEqual(names(now), ['Homework', 'Kinetics'], 'nothing moved');
  if (process.env.MILORI_PICTURES) { await h.eval(async f => { const { app } = await import('./src/platform.js'); app.send('shot', { file: f }); }, path.join(process.env.MILORI_PICTURES, 'bar.png')); await wait(500); }
  // A page that asks for the whole screen gets the whole window, alone; then the panes are there again
  if (process.env.MILORI_KEYBOARD) { // it is only given to a window that has the keyboard, so this part runs only when nobody works beside it
  await k.eval(() => document.documentElement.requestFullscreen()); now = await until(h, n => n.full && n.bars === 1, 'full screen from a pane'); await k.until(w => Math.abs(innerWidth * devicePixelRatio - w) <= 2, 'all the width', 8000, now.wide * now.scale); await seen(h, false); await seen(k);
  await k.eval(() => document.exitFullscreen()); now = await until(h, n => !n.full, 'back'); await seen(h); await fits(k, now, 'Kinetics'); await fits(h, now, 'Homework'); }
  await backslash(k); now = await until(h, n => n.panes.length === 1, 'Ctrl+\\ to join them'); assert.deepEqual(names(now), ['Kinetics']); await seen(h, false); await seen(k); await fits(k, now, 'Kinetics'); assert.equal((await a.tabs()).length, 2, 'the tabs stay'); t.keep = [s.dir]; return [h, k];
});

test('one tab: the library beside it, and what is picked there opens there; Ctrl+W takes the pane with the tab', async t => {
  const s = shelf(), a = await t.start({ folders: [s.dir], files: [s.work] }), h = await a.page('Homework'); await drawn(h);
  await backslash(h); const l = await a.page(null); await ready(l); let now = await panes(h); assert.deepEqual(names(now), ['Homework', 'library']); assert.equal(inUse(now), 'library'); await seen(l); await seen(h); await fits(l, now, 'library');
  await write(h); await until(l, n => inUse(n) === 'Homework', 'writing makes it the one in use');
  await l.eval(() => [...document.querySelectorAll('.book')].find(b => b.textContent.includes('Notes')).click()); const n = await a.page('Notes'); await drawn(n); now = await until(h, q => names(q).join() === 'Homework,Notes', 'it opens where the library was'); assert.equal(inUse(now), 'Notes'); await seen(l, false);
  await write(n); assert.equal(await inks(n, 2), 2); await n.key('w', { ctrl: true }); now = await until(h, q => q.panes.length === 1, 'the pane to go'); assert.deepEqual(names(now), ['Homework']); await seen(h); await fits(h, now, 'Homework'); assert.equal((await a.tabs()).filter(x => x.url.includes('Notes')).length, 0); await inks(h, 2); t.keep = [s.dir]; return [h];
});

test('tabs let go at the sides: two, three, four as a grid; the lines between them; and it all comes back', async t => {
  const s = shelf(), data = place(); let a = await t.start({ data, folders: [s.dir], files: [s.book, s.notes, s.lab, s.work] }); let h = await a.page('Homework'); await drawn(h);
  const held = await panes(h, { drop: 'Notes', x: .95, y: .5, hold: true }); assert.deepEqual(names(held), ['Homework'], 'nothing changes until it is let go'); assert.ok(held.hint.x > held.wide * .45 && held.hint.w < held.wide * .55 && held.hint.h > held.high - 2, `the right half is shown: ${JSON.stringify(held.hint)}`);
  let now = await panes(h, { drop: 'Notes', x: .95, y: .5 }); assert.deepEqual(names(now), ['Homework', 'Notes']); assert.equal(inUse(now), 'Notes'); assert.equal(now.hint, null); assert.ok(Math.abs(now.panes[1].x - held.hint.x) < 1 && Math.abs(now.panes[1].w - held.hint.w) < 1, 'where it was shown'); const n = await a.page('Notes'); await drawn(n);
  now = await panes(h, { drop: 'Lab', x: .75, y: .95 }); assert.deepEqual(names(now), ['Homework', 'Notes', 'Lab']); assert.equal(now.bars, 2); assert.ok(now.panes[2].y > now.panes[1].y && now.panes[2].x === now.panes[1].x && now.panes[0].h > now.panes[1].h * 1.9, 'one large and two, one above the other'); const b = await a.page('Lab'); await drawn(b); await fits(b, now, 'Lab'); await fits(n, now, 'Notes');
  now = await panes(h, { drop: 'Kinetics', x: .1, y: .9 }); assert.equal(now.panes.length, 4); const at = Object.fromEntries(names(now).map((v, i) => [v, now.panes[i]])); assert.ok(at.Kinetics.x === at.Homework.x && at.Kinetics.y > at.Homework.y && at.Lab.y > at.Notes.y && at.Notes.x > at.Homework.x, 'two and two'); assert.ok(Math.max(...now.panes.map(q => q.w)) - Math.min(...now.panes.map(q => q.w)) <= 1 && Math.max(...now.panes.map(q => q.h)) - Math.min(...now.panes.map(q => q.h)) <= 1, 'all as large');
  const k = await a.page('Kinetics'); await drawn(k); for (const [p, name] of [[h, 'Homework'], [n, 'Notes'], [b, 'Lab'], [k, 'Kinetics']]) { await seen(p); await fits(p, now, name); }
  // The line between the two columns: pulled, stopped at the least width, and equal again
  now = await panes(h, { bar: 0, by: 120 }); const wide = Object.fromEntries(names(now).map((v, i) => [v, now.panes[i].w])); assert.ok(Math.abs(wide.Homework - wide.Notes - 240) <= 2 && wide.Homework === wide.Kinetics, JSON.stringify(wide)); await fits(h, now, 'Homework'); await fits(n, now, 'Notes');
  now = await panes(h, { bar: 0, by: 2000 }); assert.equal(Math.round(Math.min(...now.panes.map(q => q.w))), 320, 'no pane narrower than that'); await fits(n, now, 'Notes'); now = await panes(h, { bar: 0, by: -2000 }); assert.equal(Math.round(Math.min(...now.panes.map(q => q.w))), 320);
  now = await panes(h, { bar: 0, twice: true }); assert.ok(Math.max(...now.panes.map(q => q.w)) - Math.min(...now.panes.map(q => q.w)) <= 1, 'equal again'); now = await panes(h, { bar: 0, by: 100 }); const left = now.panes[0].w;
  // With four, another one takes the place of the pane it is let go on
  await write(h, 120); await write(n, 120); await write(b, 120); await write(k, 120); assert.equal(await inks(k, 4), 4, 'a line in each of the four'); await until(h, q => inUse(q) === 'Kinetics', 'the last one written in');
  now = await panes(h); const before = names(now); await a.close(); assert.equal(JSON.parse(fs.readFileSync(path.join(data, 'window.json'), 'utf8')).Split.Parts.length, 2);
  a = await t.start({ data, folders: [s.dir] }); h = await a.page('Homework'); await drawn(h); for (const name of ['Notes', 'Lab', 'Kinetics']) await drawn(await a.page(name));
  now = await panes(h); assert.deepEqual(names(now), before, 'the same places'); assert.equal(inUse(now), 'Kinetics'); assert.ok(Math.abs(now.panes[0].w - left) <= 1, 'and sizes'); await inks(h, 4); for (const name of before) { const p = await a.page(name); await seen(p); await fits(p, now, name); }
  await a.close(); fs.rmSync(s.lab); a = await t.start({ data, folders: [s.dir] }); h = await a.page('Homework'); await drawn(h); now = await panes(h); assert.deepEqual(names(now).sort(), ['Homework', 'Kinetics', 'Notes'], 'a file that is gone, and its pane with it'); assert.equal(inUse(now), 'Kinetics'); await inks(h, 4);
  // A tab let go in the middle of a pane takes its place; one that is shown already changes places with it
  const x = now.panes[names(now).indexOf('Notes')], there = names(now).indexOf('Notes'); now = await panes(h, { drop: 'Homework', x: (x.x + x.w / 2) / now.wide, y: (x.y + x.h / 2) / now.high }); assert.equal(names(now)[there], 'Homework'); assert.deepEqual(names(now).sort(), ['Homework', 'Kinetics', 'Notes']); t.keep = [s.dir, data]; return [h];
});

test('the window is closed but stays ready: each pane has its writing on the disk, and both are there again', async t => {
  const s = shelf(), data = place(); screened(data); const a = await t.start({ data, folders: [s.dir], files: [s.book, s.work] }), h = await a.page('Homework'); await drawn(h); await panes(h, { press: true }); let k = await a.page('Kinetics'); await drawn(k);
  await h.eval(async () => { const { app } = await import('./src/platform.js'); await app.call('presence', { keys: '', stay: true }); }); await write(h); await write(k); await a.page('?screen', 'the waiting page, which keeps the browser inside alive'); h.eval(() => { chrome.webview.postMessage({ call: 'shut' }); }).catch(() => {}); for (let i = 0; i < 200 && (await a.pages()).some(p => p.url.includes('src=')); i++) await wait(25); assert.ok(!(await a.pages()).some(p => p.url.includes('src=')), 'its pages are gone');
  const two = spawn(a.exe, [], { env: a.env, stdio: 'ignore' }); await new Promise(ok => two.on('exit', ok)); const c = await look({ port: a.port, child: a.child, data }), h2 = await c.page('Homework'); await drawn(h2); k = await c.page('Kinetics'); await drawn(k); const now = await panes(h2); assert.deepEqual(names(now), ['Homework', 'Kinetics']); await fits(h2, now, 'Homework'); await fits(k, now, 'Kinetics'); assert.equal(await inks(h2, 2), 2); t.keep = [s.dir, data]; return [h2, k];
});

const only = process.argv[2], run = tests.filter(([n]) => !only || n.includes(only)); let bad = 0;
for (const [name, body] of run) { const open = [], t = { keep: [], start: async o => { const a = await start(o); open.push(a); return a; } }, at = Date.now(); try { const pages = await body(t); for (const p of pages) assert.deepEqual(p.errors, [], 'errors in the console'); console.log(`pass  ${name} (${((Date.now() - at) / 1000).toFixed(1)} s)`); } catch (e) { bad++; console.log(`FAIL  ${name}\n      ${String(e.stack).split('\n').slice(0, 5).join('\n      ')}`); } for (const a of open) await a.close(); await clean(...open.map(a => a.data), ...t.keep); }
console.log(`\n${run.length - bad} of ${run.length} passed`); process.exit(bad ? 1 : 0);
