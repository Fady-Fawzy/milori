// Making a PDF and a whiteboard larger and smaller: with two fingers on the touchpad and on the screen, with the wheel, with the keys.
// The fingers are made by the engine itself, so what the window lets through is tested too. Usage: node app/tests/zoom.mjs [part of a test name]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { start, place, clean, wait, root } from './app.mjs';

const C = path.join(root, '../tests/files'), tests = [], test = (name, run) => tests.push([name, run]);
const drawn = p => p.until(() => performance.getEntriesByName('first-page').length, 'the first page', 15000), near = (a, b, by, what) => assert.ok(Math.abs(a / b - 1) < by, `${what}: ${a}, not about ${b}`);
const pinch = async (p, times, source, x = 500, y = 420) => { await p.send('Input.synthesizePinchGesture', { x, y, scaleFactor: times, relativeSpeed: 700, gestureSourceType: source }); await wait(420); };
const wheel = async (p, notches, x = 500, y = 420) => { for (let i = 0; i < Math.abs(notches); i++) { await p.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: notches > 0 ? -120 : 120, modifiers: 2 }); await wait(30); } await wait(650); };
const key = async (p, code, key) => { for (const type of ['rawKeyDown', 'keyUp']) await p.send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: { Equal: 187, Minus: 189, NumpadAdd: 107, NumpadSubtract: 109, Digit0: 48 }[code], modifiers: 2 }); await wait(450); };
const whole = p => p.eval(() => [visualViewport.scale, devicePixelRatio]), page = p => p.eval(() => document.querySelector('.page').getBoundingClientRect().width), board = p => p.eval(() => parseInt(document.querySelector('.board:not(.away) [data-board="zoom"]').textContent));
async function all(p, size, what) {
  const same = await whole(p); let w = await size(p);
  for (const source of ['mouse', 'touch']) { await pinch(p, 1.5, source); const big = await size(p); source === 'mouse' ? near(big / w, 1.5, .06, `${what}, two fingers apart`) : assert.ok(big > w * 1.3, `${what}, apart on the screen: ${w} to ${big}`); await pinch(p, .6, source); const small = await size(p); source === 'mouse' ? near(small / big, .6, .06, `${what}, together`) : assert.ok(small < big * .75, `${what}, together on the screen: ${big} to ${small}`); w = small; }
  await wheel(p, 3); near(await size(p) / w, 1.15 ** 3, .05, `${what}, three notches`); await wheel(p, -3); near(await size(p), w, .03, `${what}, and back`);
  for (const [more, less] of [['Equal', 'Minus'], ['NumpadAdd', 'NumpadSubtract']]) { await key(p, more, '+'); const big = await size(p); assert.ok(big > w * 1.02, `${what}, Ctrl and + (${more}): ${w} to ${big}`); await key(p, less, '-'); assert.ok(await size(p) < big * .99, `${what}, Ctrl and - (${less})`); w = await size(p); }
  assert.deepEqual(await whole(p), same, `${what}: the program itself is as large as before`);
}

test('a PDF: fingers, wheel and keys, and what is under the mouse stays there', async t => {
  const dir = t.dir(), f = path.join(dir, 'Study.pdf'); fs.copyFileSync(path.join(C, 'big-300.pdf'), f); const p = await (await t.start({ files: [f] })).page('Study'); await drawn(p); await wait(500); await all(p, page, 'PDF');
  await wheel(p, 6); const spot = () => p.eval(() => { const r = document.querySelector('.page').getBoundingClientRect(); return [(500 - r.left) / r.width, (420 - r.top) / r.height, r.width, r.height]; }), a = await spot(); await wheel(p, 2); const b = await spot(); assert.ok(Math.abs(a[0] - b[0]) * b[2] < 3 && Math.abs(a[1] - b[1]) * b[3] < 3, `moved ${(a[0] - b[0]) * b[2]}, ${(a[1] - b[1]) * b[3]} px`);
  await pinch(p, 1.4, 'mouse'); const c = await spot(); assert.ok(Math.abs(c[0] - b[0]) * c[2] < 4 && Math.abs(c[1] - b[1]) * c[3] < 4, 'under the fingers too'); return [p];
});
test('the whiteboard: fingers, wheel and keys', async t => {
  const a = await t.start({ folders: [t.dir()] }), l = await a.page(null); await l.until(() => performance.getEntriesByName('library').length, 'library'); await l.click('#own'); const p = await a.page('?board'); await p.until(() => { const b = document.querySelector('.board:not(.away)'); return b && !b.hidden && b.querySelector('.page'); }, 'the whiteboard'); await wait(500);
  await all(p, board, 'whiteboard'); return [l, p];
});
test('the library and the settings are not made larger by fingers', async t => {
  const p = await (await t.start({ folders: [t.dir()] })).page(null); await p.until(() => performance.getEntriesByName('library').length, 'library'); const same = await whole(p);
  for (const s of ['mouse', 'touch']) await pinch(p, 1.6, s); assert.deepEqual(await whole(p), same, 'the library'); await p.eval(async () => { (await import('./src/shortcuts.js')).run('settings'); }); await p.until(() => document.querySelector('dialog[open]'), 'settings'); for (const s of ['mouse', 'touch']) await pinch(p, 1.6, s); assert.deepEqual(await whole(p), same, 'the settings'); return [p];
});

const only = process.argv[2]; let failed = 0, ran = 0;
for (const [name, run] of tests) {
  if (only && !name.includes(only)) continue; ran++; const open = [], dirs = [], began = Date.now(), t = { dir() { const d = place(); dirs.push(d); return d; }, start: async o => { const a = await start(o); open.push(a); dirs.push(a.data); return a; } };
  try { const pages = await run(t); assert.deepEqual(pages.flatMap(p => p.errors), [], 'errors in the pages'); console.log(`pass  ${name} (${((Date.now() - began) / 1000).toFixed(1)} s)`); } catch (e) { failed++; console.log(`FAIL  ${name}\n${e.stack}`); }
  for (const a of open) await a.close(); await clean(...new Set(dirs));
}
console.log(`\n${ran - failed} of ${ran} passed`); process.exit(failed ? 1 : 0);
