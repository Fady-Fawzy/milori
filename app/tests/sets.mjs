// Files that are studied together, and what can be done with a tab. Usage: node app/tests/sets.mjs [part of a test name]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { start, place, clean, wait, root } from './app.mjs';

const C = path.join(root, '../tests/files'), tests = [], test = (name, run) => tests.push([name, run]);
const pdf = (dir, name) => { const f = path.join(dir, name + '.pdf'); fs.writeFileSync(f, Buffer.concat([fs.readFileSync(path.join(C, 'small.pdf')), Buffer.from(`\n%${name}\n`)])); return f; };
const until = async (what, check, ms = 8000) => { for (const end = Date.now() + ms; ;) { const v = await check(); if (v) return v; if (Date.now() > end) throw new Error(`Timed out: ${what}`); await wait(50); } };
const call = (p, name, args = {}) => p.eval(async (name, args) => (await import('./src/platform.js')).app.call(name, args), name, args), menu = (p, tab, more = {}) => call(p, 'tab-menu', { tab, ...more });
const library = async a => { const p = await a.page(null); await p.until(() => performance.getEntriesByName('library').length, 'the library'); return p; }, sets = p => p.eval(() => document.querySelector('#sets').hidden ? [] : [...document.querySelectorAll('.set')].map(e => e.querySelector('.open').innerText.replace(/\s*\n\s*/g, ', ')));
const press = (p, words) => p.until(w => { const b = [...document.querySelectorAll('dialog[open] button, .menu button')].find(e => e.textContent.trim().startsWith(w)); b?.click(); return !!b; }, words, 5000, words);
const fill = (p, words) => p.until(w => { const i = document.querySelector('dialog[open] input'); if (!i) return false; i.value = w; i.dispatchEvent(new Event('input', { bubbles: true })); return true; }, 'the name', 5000, words);

test('the open tabs are kept as a set, opened with one press, renamed, and there after a restart', async t => {
  const data = t.dir(), dir = t.dir(), files = ['Lecture 1', 'Sheet', 'محاضرة ٢'].map(n => pdf(dir, n)); let a = await t.start({ data, folders: [dir], files }), p = await a.page('محاضرة'); await p.until(() => performance.getEntriesByName('first-page').length, 'the first page', 15000);
  await menu(p, 'Sheet', { choose: 'Keep the open tabs as a study set' }); let l = await library(a); await fill(l, 'Signals'); if (process.env.MILORI_PICTURES) fs.writeFileSync(path.join(process.env.MILORI_PICTURES, 'set-name.png'), await l.picture()); await press(l, 'Save'); await until('it is in the library', async () => (await sets(l))[0] === 'Signals, 3 files');
  if (process.env.MILORI_PICTURES) { await wait(4500); fs.writeFileSync(path.join(process.env.MILORI_PICTURES, 'sets.png'), await l.picture()); await menu(l, 'Sheet', { shot: path.join(process.env.MILORI_PICTURES, 'menu.png') }); }
  await menu(l, 'Sheet', { choose: 'Close the others' }); await until('one tab', async () => (await menu(l, 'Sheet')).tabs.length === 1); await l.click('.set .open'); await until('all three again', async () => (await menu(l, 'Sheet')).tabs.length === 3); assert.deepEqual((await menu(l, 'Sheet')).tabs.sort(), ['Lecture 1', 'Sheet', 'محاضرة ٢'].sort());
  const q = await a.page('Lecture 1'); await q.until(() => performance.getEntriesByName('first-page').length, 'the first of them is shown', 15000); await q.key('t', { ctrl: true }); await l.until(() => document.visibilityState === 'visible', 'the library'); await l.click('.set .btn'); await press(l, 'Rename'); await fill(l, 'إشارات'); await press(l, 'Save'); await until('renamed', async () => (await sets(l))[0] === 'إشارات, 3 files');
  await a.close(); a = await t.start({ data, folders: [dir] }); l = await library(a); await until('there again', async () => (await sets(l))[0] === 'إشارات, 3 files'); await l.click('.set .btn'); await press(l, 'Delete'); await until('gone', async () => (await sets(l)).length === 0); assert.ok(files.every(f => fs.existsSync(f)), 'the files are untouched'); return [l];
});
test('the menu of a tab: close the others, the last closed one again, side by side', async t => {
  const dir = t.dir(), a = await t.start({ files: ['One', 'Two', 'Three'].map(n => pdf(dir, n)) }), p = await a.page('Three'); await p.until(() => performance.getEntriesByName('first-page').length, 'the first page', 15000);
  assert.deepEqual((await menu(p, 'Three')).choices.filter(Boolean), ['Close', 'Close the others', 'Show in its folder', 'Keep the open tabs as a study set']); await menu(p, 'One', { choose: 'Open beside this one' }); const panes = async () => (await call(p, 'panes')).panes.map(x => path.basename(x.path, '.pdf')); await until('both are shown', async () => (await panes()).join() === 'Three,One');
  await menu(p, 'Two', { choose: 'Close' }); await until('closed', async () => (await menu(p, 'Three')).tabs.length === 2); assert.ok((await menu(p, 'Three')).choices.includes('Open the last closed tab')); await menu(p, 'Three', { choose: 'Open the last closed tab' }); await until('there again', async () => (await menu(p, 'Three')).tabs.join() === 'One,Three,Two');
  const gone = await menu(p, 'Three', { choose: 'Close the others' }); assert.ok(gone); await until('alone', async () => (await menu(p, 'Three')).tabs.join() === 'Three'); return [p];
});

const only = process.argv[2]; let failed = 0, ran = 0;
for (const [name, run] of tests) {
  if (only && !name.includes(only)) continue; ran++; const open = [], dirs = [], began = Date.now(), t = { dir() { const d = place(); dirs.push(d); return d; }, start: async o => { const a = await start(o); open.push(a); dirs.push(a.data); return a; } };
  try { const pages = await run(t); assert.deepEqual(pages.flatMap(p => p.errors), [], 'errors in the pages'); for (const a of open.reverse()) await a.close(); console.log(`pass  ${name} (${((Date.now() - began) / 1000).toFixed(1)} s)`); } catch (e) { failed++; console.log(`FAIL  ${name}\n${e.stack}`); }
  for (const a of open) await a.close().catch(() => {}); await clean(...new Set(dirs));
}
console.log(`\n${ran - failed} of ${ran} passed`); process.exit(failed ? 1 : 0);
