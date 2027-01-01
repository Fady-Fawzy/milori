// The film with which the window opens: that it is there, that it is gone, and that it is in nobody's way.
// Usage: node app/tests/film.mjs [part of a test name]
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { start, look, place, clean, wait, root } from './app.mjs';

const C = path.join(root, '../tests/files'), tests = [], test = (name, run) => tests.push([name, run]), WITH = { MILORI_FILM: '1' };
const until = async (what, check, ms = 8000) => { for (const end = Date.now() + ms; ;) { const v = await check(); if (v) return v; if (Date.now() > end) throw new Error(`Timed out: ${what}`); await wait(25); } };
const call = (p, name, x = {}) => p.eval(async (n, x) => (await import('./src/platform.js')).app.call(n, x), name, x), film = (p, x) => call(p, 'film', x), ready = p => p.until(() => performance.getEntriesByName('library').length, 'the library');
const over = p => until('the film is over', async () => { const f = await film(p); return f && !f.on && f; }), shelf = t => { const d = t.dir(); fs.copyFileSync(path.join(C, 'small.pdf'), path.join(d, 'Study.pdf')); return d; };

test('it plays when the window opens, runs evenly, and is gone by itself; the library behind it was loaded meanwhile', async t => {
  const a = await t.start({ folders: [shelf(t)], env: WITH }), l = await a.page(null); await ready(l); const f = await over(l); assert.equal(f.trouble, null); assert.equal(f.ready, true, 'the library said that it is there'); assert.equal(f.skipped, false);
  assert.ok(f.opened > 2.6 && f.opened < 4.5, `it opened after ${f.opened} s`); assert.ok(f.last < f.opened + 1.1, `and was gone at ${f.last} s`); assert.ok(f.frames > 50, `${f.frames} frames`); await l.click('.book'); const p = await a.page('Study'); await p.until(() => performance.getEntriesByName('first-page').length, 'a PDF opens as always'); return [l, p];
});
test('a key ends it, and what was asked for with a file never has one', async t => {
  const dir = shelf(t), a = await t.start({ folders: [dir], env: WITH }), l = await a.page(null); await until('it is there', async () => (await film(l))?.on); const f = await film(l, { skip: true }); assert.equal(f.trouble, null); const g = await over(l); if (g.opened < 1.3) assert.ok(g.last - g.opened < .5, 'quickly'); assert.equal(g.skipped, true);
  const b = await t.start({ folders: [dir], files: [path.join(dir, 'Study.pdf')], env: WITH }), p = await b.page('Study'); await p.until(() => performance.getEntriesByName('first-page').length, 'the PDF'); assert.equal(await film(p), null, 'none with a file'); return [l, p];
});
test('it plays again when the window comes back from beside the clock, and not once it is switched off', async t => {
  const data = t.dir(), dir = shelf(t); let a = await t.start({ data, folders: [dir], env: WITH }), l = await a.page(null); await ready(l); await over(l); await call(l, 'presence', { keys: '', stay: true });
  const again = async () => { l.eval(() => { chrome.webview.postMessage({ call: 'shut' }); }).catch(() => {}); await until('its pages are gone', async () => !(await a.tabs()).length); assert.equal(a.child.exitCode, null); const two = spawn(a.exe, [], { env: a.env, stdio: 'ignore' }); await new Promise(ok => two.on('exit', ok)); const c = await look({ port: a.port, child: a.child, data }); Object.assign(a, { tabs: c.tabs, close: c.close }); l = await c.page(null); await ready(l); };
  await again(); const f = await over(l); assert.equal(f.trouble, null, 'a second time, on another thread'); assert.ok(f.frames > 50); assert.equal((await call(l, 'presence', { film: false })).film, false); await again(); await wait(300); const g = await film(l); assert.equal(g.last, f.last, 'no new one'); assert.equal(JSON.parse(fs.readFileSync(path.join(data, 'window.json'), 'utf8')).Film, false, 'and it is remembered'); return [l];
});
test('the window is closed in the middle of it, and a PDF is opened in the middle of it', async t => {
  const data = t.dir(), dir = shelf(t); let a = await t.start({ data, folders: [dir], env: WITH }), l = await a.page(null); await until('it is there', async () => (await film(l))?.on); l.eval(() => { chrome.webview.postMessage({ call: 'shut' }); }).catch(() => {}); await a.gone; assert.equal(a.child.exitCode, 0, 'it ended as it should');
  a = await t.start({ data, folders: [dir], env: WITH }); l = await a.page(null); await until('it is there', async () => (await film(l))?.on); await l.eval(async f => { (await import('./src/platform.js')).app.send('open', { paths: [f] }); }, path.join(dir, 'Study.pdf')); const p = await a.page('Study'); await p.until(() => performance.getEntriesByName('first-page').length, 'the PDF'); const f = await film(p); assert.ok(!f.on, 'the film is gone for it'); assert.ok(f.last < 1.4, `at once, not after ${f.last} s`); return [p];
});

const only = process.argv[2]; let failed = 0, ran = 0;
for (const [name, run] of tests) {
  if (only && !name.includes(only)) continue; ran++; const open = [], dirs = [], began = Date.now(), t = { dir() { const d = place(); dirs.push(d); return d; }, start: async o => { const a = await start(o); open.push(a); dirs.push(a.data); return a; } };
  try { const pages = await run(t); assert.deepEqual(pages.flatMap(p => p.errors), [], 'errors in the pages'); for (const a of open.reverse()) await a.close(); console.log(`pass  ${name} (${((Date.now() - began) / 1000).toFixed(1)} s)`); } catch (e) { failed++; console.log(`FAIL  ${name}\n${e.stack}`); }
  for (const a of open) await a.close().catch(() => {}); await clean(...new Set(dirs));
}
console.log(`\n${ran - failed} of ${ran} passed`); process.exit(failed ? 1 : 0);
