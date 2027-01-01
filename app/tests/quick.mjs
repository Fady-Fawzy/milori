// Getting to ReadPDF from anywhere in Windows, out of sight like all.mjs: the words it is started with, the keys, the menu and
// the taskbar list, a piece of a made-up screen, and coming to the front. Usage: node app/tests/quick.mjs [part of a test name]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { start, place, clean, wait, root, look } from './app.mjs';

const C = path.join(root, '../tests/files'), tests = [], test = (name, run) => tests.push([name, run]);
const shelf = names => { const dir = place(); return { dir, files: names.map((n, i) => { const f = path.join(dir, n); fs.writeFileSync(f, Buffer.concat([fs.readFileSync(path.join(C, 'small.pdf')), Buffer.from(`\n%${i}\n`)])); return f; }) }; };
const ready = p => p.until(() => performance.getEntriesByName('library').length, 'the library'), drawn = p => p.until(() => performance.getEntriesByName('first-page').length, 'the first page');
const there = p => p.until(() => { const b = document.querySelector('.board:not(.away)'); return b && !b.hidden && b.querySelector('.page') && document.body.classList.contains('inking'); }, 'the whiteboard, ready to write');
const ask = (p, args = {}) => p.eval(async args => { const { app } = await import('./src/platform.js'); return app.call('quick-test', args); }, args);
const keys = (p, args = {}) => p.eval(async args => { const { app } = await import('./src/platform.js'); return app.call('quick-keys', args); }, args);
const again = async (a, ...args) => { const two = spawn(a.exe, args, { env: a.env, stdio: 'ignore' }); assert.equal(await Promise.race([new Promise(ok => two.on('exit', ok)), wait(9000).then(() => 'late')]), 0, 'the second start hands over and ends'); };
const until = async (get, what, ms = 9000) => { for (const end = Date.now() + ms; ;) { const v = await get(); if (v) return v; if (Date.now() > end) throw new Error(`Timed out: ${what}`); await wait(40); } };
// The pages of the whiteboards, by the address each has
const boards = async a => (await a.tabs()).filter(t => t.url.includes('?board')).map(t => decodeURIComponent(t.url.split('?')[1]));
const board = async (a, address) => a.attach((await until(async () => (await a.tabs()).find(t => t.url.endsWith('?' + address)), `the page ?${address}`)).targetId);
const line = async (p, y) => { const [l, t] = await p.eval(() => { const r = document.querySelector('.board .sheet').getBoundingClientRect(); return [r.left, r.top]; }); await p.mouse('mousePressed', l + 200, t + y); for (let i = 1; i < 20; i++) await p.mouse('mouseMoved', l + 200 + 8 * i, t + y + 10 * Math.sin(i / 3)); await p.mouse('mouseReleased', l + 360, t + y); };
const all = (p, name) => p.eval(async name => { const db = await new Promise(ok => { const r = indexedDB.open('readpdf'); r.onsuccess = () => ok(r.result); }), got = await new Promise(ok => { const r = db.transaction(name).objectStore(name).getAll(); r.onsuccess = () => ok(r.result); }); db.close(); return name === 'pictures' ? got.map(g => ({ id: g.id })) : got.map(g => JSON.parse(JSON.stringify(g, (k, v) => ArrayBuffer.isView(v) ? [...v] : v))); }, name);

test('the words it is started with: the whiteboard, a new one, writing on the screen, also when it is running', async t => {
  const data = place(), file = path.join(data, 'desk.png'), a = await t.start({ data, args: '--board', env: { MILORI_SCREEN: file } });
  let p = await a.page('?board', 'the whiteboard'); await there(p); await line(p, 120); const [one] = await boards(a);
  await again(a, '--new-board'); const q = await board(a, await until(async () => (await boards(a)).find(b => b !== one), 'a second whiteboard')); await there(q); assert.equal(await q.eval(() => document.title), 'Whiteboard 2'); await line(q, 160);
  assert.match((await ask(q)).shown, /^board:./, 'the new one is in front'); await q.key('t', { ctrl: true }); const l = await a.page(null); await ready(l); assert.equal((await ask(l)).shown, null);
  await again(a, '--board'); await until(async () => /^board:./.test((await ask(l)).shown ?? ''), 'the whiteboard used last, not the first'); assert.equal((await boards(a)).length, 2, 'no third tab');
  fs.writeFileSync(file, await q.picture()); await again(a, '--write'); const s = await a.page('Screen 20', 'the page over the screen', 15000); await s.until(() => performance.getEntriesByName('shown').length, 'the screen on it'); await s.key('Escape'); await s.until(() => document.body.classList.contains('empty'), 'the end');
  await again(a, '--piece'); await until(async () => (await ask(l)).picking, 'the screen to draw on'); await ask(l, { answer: 'cancel' }); assert.equal((await ask(l)).picking, false); assert.equal((await boards(a)).length, 2); return [p, q, l];
});

test('the keys: the whiteboard used last comes up ready, the same keys put it away, after a restart too', async t => {
  const s = shelf(['One.pdf']), data = place(); let a = await t.start({ data, folders: [s.dir] }), p = await a.page(null); await ready(p);
  await ask(p, { press: 'board' }); let w = await a.page('?board', 'the whiteboard when none was used yet'); await there(w); await line(w, 120); assert.equal(await w.eval(() => document.title), 'My whiteboard');
  assert.equal((await ask(w)).front, true); assert.equal((await ask(w, { press: 'board' })).front, false, 'in front with it: the keys put it away'); assert.equal((await ask(w, { press: 'board' })).front, true, 'and bring it back');
  const [one] = await boards(a); await again(a, '--new-board'); const two = await board(a, await until(async () => (await boards(a)).find(b => b !== one), 'a second one')); await there(two); const second = (await ask(two)).board; assert.match(second, /^board:./);
  await two.eval(() => document.querySelector('.pens') && import('./src/shortcuts.js').then(m => m.run('write'))); await two.until(() => !document.body.classList.contains('inking'), 'writing put away');
  await two.key('t', { ctrl: true }); await p.until(() => document.visibilityState === 'visible', 'the library'); await ask(p, { press: 'board' }); await there(two); await two.until(() => document.visibilityState === 'visible', 'the one used last');
  await a.close(); a = await t.start({ data, folders: [s.dir], files: s.files }); p = await a.page('One'); await drawn(p); assert.equal((await ask(p)).board, second, 'remembered');
  await ask(p, { press: 'board' }); w = await board(a, 'board=' + second.slice(6)); await there(w); assert.equal(await w.eval(() => document.title), 'Whiteboard 2');
  // Thrown away, it must not come back by the keys
  await wait(300); await w.until(() => { const b = [...document.querySelectorAll('.menu button')].find(e => /^Delete/.test(e.textContent)); if (b) b.click(); else if (!document.querySelector('.menu')) document.querySelector('.board .said').click(); return !!b; }, 'the menu of its name'); await w.until(() => document.querySelector('dialog[open]'), 'the question'); await w.eval(() => { const b = [...document.querySelectorAll('dialog[open] button')].find(e => e.textContent.trim() === 'Delete'); setTimeout(() => b.click(), 60); }); /* its own tab goes with it */ await until(async () => (await ask(p)).board !== second, 'forgotten');
  await ask(p, { press: 'board' }); const first = await a.page('?board', 'the other whiteboard', 9000); await there(first); assert.equal(await first.eval(() => document.title), 'My whiteboard'); t.keep = [s.dir, data]; return [p, first];
});

test('a piece of the screen lands on the whiteboard with every dot of it, and is there after a restart', async t => {
  const data = place(), file = path.join(data, 'desk.png'), env = { MILORI_SCREEN: file, MILORI_SCALE: '1.5' }; let a = await t.start({ data, env }), p = await a.page(null); await ready(p);
  fs.writeFileSync(file, Buffer.from(await p.eval(async () => { const c = new OffscreenCanvas(2560, 1600), g = c.getContext('2d', { willReadFrequently: true }), d = g.createImageData(2560, 1600); for (let y = 0, i = 0; y < 1600; y++) for (let x = 0; x < 2560; x++, i += 4) { d.data[i] = x / 10; d.data[i + 1] = (x * 7 ^ y * 13) & 255; d.data[i + 2] = y / 6.3; d.data[i + 3] = 255; } g.putImageData(d, 0, 0); g.fillStyle = '#fff'; g.font = '19px Segoe UI'; for (let y = 240; y < 1180; y += 26) g.fillText('Small letters, and العربي too', 300, y); const r = new FileReader(); r.readAsDataURL(await c.convertToBlob()); await new Promise(ok => r.onload = ok); return r.result.split(',')[1]; }), 'base64'));
  // Is the picture that is kept the same as this part of the screen, dot for dot?
  const differs = (p, [x, y, w, h]) => p.eval(async (desk, x, y, w, h) => { const db = await new Promise(ok => { const r = indexedDB.open('readpdf'); r.onsuccess = () => ok(r.result); }), kept = await new Promise(ok => { const r = db.transaction('pictures').objectStore('pictures').getAll(); r.onsuccess = () => ok(r.result); }); db.close(); const dots = async (blob, sx, sy) => { const m = await createImageBitmap(blob, { colorSpaceConversion: 'none' }), c = new OffscreenCanvas(w, h), g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(m, -sx, -sy); return [m.width, m.height, g.getImageData(0, 0, w, h).data]; }, want = (await dots(await (await fetch('data:image/png;base64,' + desk)).blob(), x, y))[2], sizes = []; for (const k of kept) { const [W, H, got] = await dots(k.blob, 0, 0); sizes.push(`${W} by ${H}`); if (W !== w || H !== h) continue; let n = 0; for (let i = 0; i < got.length; i++) if (got[i] !== want[i]) n++; return n; } return 'no picture of that size: ' + sizes.join(', '); }, fs.readFileSync(file).toString('base64'), x, y, w, h);
  await ask(p, { press: 'piece' }); assert.equal((await ask(p)).picking, true);
  assert.deepEqual((await ask(p, { drag: [841, 603, 201, 203] })).area, [201, 203, 640, 400], 'drawn from the other corner, in dots of the screen');
  const seen = path.join(process.env.MILORI_PICTURES ?? data, 'picker.png'); await ask(p, { shot: seen });
  assert.deepEqual(await p.eval(async (a, b) => { const read = async s => { const m = await createImageBitmap(await (await fetch('data:image/png;base64,' + s)).blob()), c = new OffscreenCanvas(m.width, m.height), g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(m, 0, 0); return [m.width, m.height, g]; }, [w, h, x] = await read(a), [, , y] = await read(b), at = (g, px, py) => [...g.getImageData(px, py, 1, 1).data].slice(0, 3); const off = []; for (const [px, py] of [[201, 203], [520, 400], [840, 602], [500, 250]]) if (at(x, px, py).join() !== at(y, px, py).join()) off.push([px, py]); const dim = at(x, 100, 100), full = at(y, 2000, 1400), dark = at(x, 2000, 1400); return { w, h, off, dimmed: dark[1] < full[1] * .7 || full[1] < 20 }; }, fs.readFileSync(seen).toString('base64'), fs.readFileSync(file).toString('base64')), { w: 2560, h: 1600, off: [], dimmed: true }, 'the screen stands still: clear inside, darker outside');
  await ask(p, { answer: 'board' }); let w = await a.page('?board', 'the whiteboard with the piece'); await there(w); await until(async () => (await all(w, 'strokes')).some(s => s.tool === 'picture'), 'the piece on the disk');
  assert.equal(await differs(w, [201, 203, 640, 400]), 0, 'every dot as it was'); const [thing] = (await all(w, 'strokes')).filter(s => s.tool === 'picture'), pts = Object.values(thing.pts); assert.ok(Math.abs((pts[3] - pts[0]) / (pts[4] - pts[1]) - 1.6) < .01, 'its shape'); assert.match(JSON.stringify(thing), /whiteboard:own/, 'on the whiteboard');
  await w.until(() => document.querySelector('.pens [data-command="lasso"]')?.classList.contains('is-on') && document.querySelector('.chosen:not([hidden]):not(.away)'), 'it chosen, to be moved');
  await a.close(); a = await t.start({ data, env }); w = await a.page('?board', 'the whiteboard again'); await w.until(() => document.querySelector('.board:not(.away) .page'), 'the board'); assert.equal((await all(w, 'strokes')).filter(s => s.tool === 'picture').length, 1); assert.equal(await differs(w, [201, 203, 640, 400]), 0, 'and after a restart');
  // The whole screen is not made smaller, and lies on the same board
  await ask(w, { press: 'piece' }); await ask(w, { drag: [-50, -50, 9000, 9000] }); assert.deepEqual((await ask(w)).area, [0, 0, 2560, 1600]); await ask(w, { answer: 'board' }); await until(async () => (await all(w, 'strokes')).filter(s => s.tool === 'picture').length === 2, 'the second piece'); assert.equal(await differs(w, [0, 0, 2560, 1600]), 0, 'all of it'); assert.equal((await boards(a)).length, 1);
  // Copied instead, and given up
  await ask(w, { press: 'piece' }); await ask(w, { drag: [10, 20, 13, 22] }); assert.deepEqual((await ask(w)).area, [0, 0, 0, 0], 'a slip is no piece'); await ask(w, { drag: [300, 300, 400, 350] }); await ask(w, { answer: 'copy' }); assert.equal((await ask(w)).picking, false);
  assert.deepEqual(await w.eval(async png => { const m = await createImageBitmap(await (await fetch('data:image/png;base64,' + png)).blob()); return [m.width, m.height]; }, fs.readFileSync(path.join(data, 'copied.png')).toString('base64')), [100, 50]);
  await ask(w, { press: 'piece' }); await ask(w, { drag: [300, 300, 400, 350] }); await ask(w, { press: 'piece' }); assert.equal((await ask(w)).picking, false, 'the same keys give it up'); await wait(300); assert.equal((await all(w, 'strokes')).filter(s => s.tool === 'picture').length, 2); return [w];
});

test('the menu beside the clock and the taskbar list: the last three PDFs, and what they start', async t => {
  const s = shelf(['Alpha.pdf', 'محاضرة ٣.pdf', 'under_score.pdf', 'Delta.pdf']), data = place(); let a = await t.start({ data, folders: [s.dir] }), p = await a.page(null); await ready(p);
  assert.deepEqual((await ask(p)).menu, ['Open Milori', 'Write on the screen', 'New whiteboard', 'Piece of the screen', '', 'Quit']);
  for (const f of s.files) { await again(a, f); const q = await a.page(path.basename(f)); await drawn(q); await until(async () => (await ask(q)).menu.includes(path.basename(f)), 'it among the last'); }
  let q = await a.page('Delta'); const now = await ask(q), last = ['Delta.pdf', 'under_score.pdf', 'محاضرة ٣.pdf']; assert.deepEqual(now.menu.slice(5, 8), last, 'the last three, the newest first');
  assert.deepEqual(now.jumps.map(j => [j.group, j.title, j.arguments]), [...[...last].map(n => ['Recent', n.slice(0, -4), `"${path.join(s.dir, n)}"`]), [null, 'Whiteboard', '--board'], [null, 'New whiteboard', '--new-board'], [null, 'Piece of the screen', '--piece'], [null, 'Write on the screen', '--write']]);
  await ask(q, { choose: 'محاضرة ٣.pdf' }); const m = await a.page('محاضرة'); await m.until(() => document.visibilityState === 'visible', 'the one from the menu'); await ask(m, { choose: 'New whiteboard' }); const w = await a.page('?board', 'a new whiteboard from the menu'); await there(w);
  await ask(w, { choose: 'Piece of the screen' }).catch(() => {}); assert.equal((await ask(w)).picking, false, 'no screen was brought for this test, so none is taken'); w.errors.length = 0;
  await a.close(); a = await t.start({ data, folders: [s.dir] }); const z = await a.page('?board', 'as it was'); await there(z); assert.deepEqual((await ask(z)).menu.slice(5, 8), ['محاضرة ٣.pdf', 'Delta.pdf', 'under_score.pdf'], 'remembered'); t.keep = [s.dir, data]; return [z];
});

test('the settings: rows for both keys, changed, switched off, and said when taken', async t => {
  const a = await t.start({}), p = await a.page(null); await ready(p); assert.deepEqual(await keys(p), { board: { keys: 'Ctrl+Alt+B', taken: false }, piece: { keys: 'Ctrl+Alt+S', taken: false } });
  await p.eval(async () => { const { run } = await import('./src/shortcuts.js'); run('settings'); }); await p.until(() => document.querySelector('#piece-keys'), 'the rows');
  const about = await p.until(() => document.querySelector('#maker')?.textContent, 'who made it'); assert.match(about, /^Milori \d+\.\d+\.\d+Made by Fady Fawzyfady\.fawzy2006@gmail\.comWrite an e-mail$/);
  assert.deepEqual(await p.eval(() => ['keys', 'board-keys', 'piece-keys'].map(id => [document.querySelector(`label[for="${id}"]`).textContent, document.querySelector('#' + id).textContent])), [['Write on the screen', 'Ctrl + Alt + D'], ['Whiteboard from any program', 'Ctrl + Alt + B'], ['Piece of the screen', 'Ctrl + Alt + S']]);
  const type = (id, code, o = { ctrlKey: true, altKey: true, shiftKey: true }) => p.eval((id, code, o) => { const b = document.querySelector('#' + id); b.click(); b.dispatchEvent(new KeyboardEvent('keydown', { code, key: code, bubbles: true, cancelable: true, ...o })); }, id, code, o), says = (id, text) => p.until((id, text) => document.querySelector('#' + id).textContent === text, `${id} to say ${text}`, 8000, id, text);
  await type('board-keys', 'F23'); await says('board-keys', 'Ctrl + Alt + Shift + F23'); await type('piece-keys', 'F22'); await says('piece-keys', 'Ctrl + Alt + Shift + F22');
  const b = await t.start({}), o = await b.page(null); await ready(o); assert.deepEqual((await keys(o, { board: 'Ctrl+Alt+Shift+F23', piece: 'Ctrl+Alt+Shift+F22' })), { board: { keys: 'Ctrl+Alt+Shift+F23', taken: true }, piece: { keys: 'Ctrl+Alt+Shift+F22', taken: true } }, 'the other one has them');
  await o.eval(async () => { const { run } = await import('./src/shortcuts.js'); run('settings'); }); await o.until(() => /Another program or shortcut has these keys/.test(document.querySelector('#board-keys-why')?.textContent), 'said in the settings');
  await type('board-keys', 'Delete', {}); await says('board-keys', 'None'); assert.equal((await keys(o, { board: 'Ctrl+Alt+Shift+F23' })).board.taken, false, 'free again');
  assert.equal((await keys(p, { board: 'Ctrl+Alt+Shift+F22' })).board.taken && (await keys(p)).piece.taken || (await keys(p)).piece.taken, true, 'the same keys twice are taken once');
  await type('keys', 'Delete', {}); await says('keys', 'None'); await a.close(); const c = await t.start({ data: a.data }), r = await c.page(null); await ready(r); assert.equal((await keys(r)).piece.keys, 'Ctrl+Alt+Shift+F22', 'remembered'); return [p, o, r];
});

test('a file from Explorer comes to the front: when put away, and when the window was never shown', async t => {
  const s = shelf(['One.pdf', 'Two.pdf']), data = place(); let a = await t.start({ data, folders: [s.dir], files: [s.files[0]] }), p = await a.page('One'); await drawn(p);
  await ask(p, { press: 'board' }); const w = await a.page('?board'); await there(w); assert.equal((await ask(w, { press: 'board' })).front, false);
  await again(a, s.files[1]); const q = await a.page('Two'); await drawn(q); await q.until(() => document.visibilityState === 'visible', 'the file in front'); const now = await ask(q); assert.equal(now.front, true); assert.equal(now.shown, s.files[1]); await a.close();
  a = await t.start({ data, folders: [s.dir], args: '--quiet', blind: true }); await wait(1500); await again(a, s.files[0]); Object.assign(a, await look({ port: a.port, child: a.child, data })); p = await a.page('One'); await drawn(p); await wait(700); assert.equal((await ask(p)).shown, s.files[0], 'not the tab that was in front before'); t.keep = [s.dir, data]; return [p];
});

test('a key that the window itself hears goes to the page in use, and the page has the keyboard from then on; F11 fills the screen', async t => {
  const s = shelf(['One.pdf']), a = await t.start({ folders: [s.dir], files: s.files }), p = await a.page('One'); await drawn(p);
  const inking = () => p.eval(() => document.body.classList.contains('inking'));
  assert.equal(await inking(), false); await ask(p, { heard: 'P' }); await p.until(() => document.body.classList.contains('inking'), 'the pen');
  await p.eval(() => { window.codes = []; addEventListener('keydown', e => codes.push([e.key, e.code]), true); }); for (const k of ['F3', 'Next', 'D1', 'OemPlus', 'LeftCtrl', 'Tab']) await ask(p, { heard: k });
  await p.until(() => codes.length >= 4, 'the keys'); assert.deepEqual(await p.eval(() => codes), [['F3', 'F3'], ['PageDown', 'PageDown'], ['1', 'Digit1'], ['=', 'Equal']], 'and none for keys that say nothing alone');
  await p.eval(() => { window.wants = 0; document.documentElement.requestFullscreen = async () => { wants++; }; }); await p.key('F11'); await p.until(() => wants === 1, 'the whole screen is asked for'); return [p];
});

test('keys without a physical key, as from the keyboard on the screen, work while Arabic is typed; a new name of a whiteboard is on its tab', async t => {
  const s = shelf(['One.pdf']), a = await t.start({ folders: [s.dir], files: s.files }), p = await a.page('One'); await drawn(p);
  const press = async (key, vk) => { for (const type of ['rawKeyDown', 'keyUp']) await p.send('Input.dispatchKeyEvent', { type, key, code: '', windowsVirtualKeyCode: vk, modifiers: 2 }); }, wide = () => p.eval(() => document.querySelector('.page').getBoundingClientRect().width);
  const can = name => p.until(name => { const b = document.querySelector(`[data-command="${name}"]`); return b && !b.disabled; }, name, 9000, name);
  await press('ب', 70); await p.until(() => document.querySelector('.find:not([hidden])'), 'the search'); await p.key('Escape');
  const w = await wide(); await press('=', 187); await wait(400); assert.ok(await wide() > w * 1.05, 'larger');
  await p.key('p'); await p.until(() => document.body.classList.contains('inking'), 'writing'); await p.mouse('mousePressed', 400, 300); for (let i = 1; i < 20; i++) await p.mouse('mouseMoved', 400 + 6 * i, 300 + i); await p.mouse('mouseReleased', 520, 320);
  await can('undo'); await press('ئ', 90); await can('redo');
  await ask(p, { press: 'board' }); const b = await a.page('?board', 'the whiteboard'); await there(b); await b.eval(() => document.querySelector('[data-board=name]').click());
  await b.until(() => { const e = [...document.querySelectorAll('.menu button')].find(e => e.textContent.includes('Rename')); e?.click(); return !!e; }, 'the menu of the name'); await b.until(() => document.querySelector('dialog[open] input'), 'the question for a name');
  await b.eval(() => { document.querySelector('dialog[open] input').value = 'قوى Forces'; document.querySelector('dialog[open] .primary').click(); });
  await until(async () => (await ask(b)).title === 'قوى Forces - Milori', 'the window has the new name'); return [p, b];
});

test('the menu marks the theme in use, also after another setting was changed', async t => {
  const s = shelf(['One.pdf']), a = await t.start({ folders: [s.dir], files: s.files }), p = await a.page('One'); await drawn(p); await p.eval(async () => (await import('./src/settings.js')).settings.set('fingerDraws', true));
  await p.eval(() => document.querySelector('#more').click()); await p.until(() => document.querySelector('.menu [role=menuitemradio]'), 'the menu'); assert.deepEqual(await p.eval(() => [...document.querySelectorAll('.menu [role=menuitemradio][aria-checked=true]')].map(b => b.textContent)), ['Auto']); return [p];
});

const only = process.argv[2]; let bad = 0; const said = setInterval(() => console.log(`      still at it after ${Math.round((Date.now() - began) / 1000)} s`), 20000); said.unref(); const run = tests.filter(([n]) => !only || n.includes(only)), began = Date.now();
for (const [name, body] of run) { const open = [], t = { keep: [], start: async o => { const a = await start(o); open.push(a); return a; } }, at = Date.now(); try { const pages = await body(t); for (const p of pages) assert.deepEqual(p.errors, [], 'errors in the console'); console.log(`pass  ${name} (${((Date.now() - at) / 1000).toFixed(1)} s)`); } catch (e) { bad++; console.log(`FAIL  ${name}\n      ${String(e.stack).split('\n').slice(0, 5).join('\n      ')}`); } for (const a of open) await a.close(); await clean(...open.map(a => a.data), ...t.keep); }
console.log(`\n${run.length - bad} of ${run.length} passed in ${((Date.now() - began) / 1000).toFixed(0)} s`); process.exit(bad ? 1 : 0);
