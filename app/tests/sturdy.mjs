// What must hold when something breaks: a page or the whole engine ends, a website closes itself, a disk is pulled out, a file is
// opened while the window is closing. Build first, as for all.mjs. Usage: node app/tests/sturdy.mjs [part of a test name]
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { start, look, place, clean, wait, root } from './app.mjs';

const C = path.join(root, '../tests/files'), tests = [], test = (name, run) => tests.push([name, run]);
const pdf = (dir, name, from = 'small.pdf') => { const f = path.join(dir, name + '.pdf'); fs.writeFileSync(f, Buffer.concat([fs.readFileSync(path.join(C, from)), Buffer.from(`\n%${name}\n`)])); return f; };
const until = async (what, check, ms = 12000) => { for (const end = Date.now() + ms; ;) { const v = await check(); if (v) return v; if (Date.now() > end) throw new Error(`Timed out: ${what}`); await wait(60); } };
const drawn = p => p.until(() => performance.getEntriesByName('first-page').length, 'the first page', 15000), call = (p, name, args = {}) => p.eval(async (name, args) => (await import('./src/platform.js')).app.call(name, args), name, args);
const strokes = p => p.eval(async () => { const db = await new Promise(ok => { const r = indexedDB.open('readpdf'); r.onsuccess = () => ok(r.result); }), n = await new Promise(ok => { const r = db.transaction('strokes').objectStore('strokes').count(); r.onsuccess = () => ok(r.result); }); db.close(); return n; });
const write = async (p, y = 300) => { await p.key('p'); await p.until(() => document.body.classList.contains('inking'), 'writing'); await p.mouse('mousePressed', 400, y); for (let i = 1; i < 30; i++) await p.mouse('mouseMoved', 400 + 6 * i, y + 20 * Math.sin(i / 5)); await p.mouse('mouseReleased', 574, y); };
const crash = p => p.send('Page.crash').catch(() => {});

test('a page that ends comes back with its ink, and one that ends again and again loses its tab only', async t => {
  const dir = t.dir(), a = await t.start({ files: [pdf(dir, 'Study'), pdf(dir, 'Bad')] }), q = await a.page('Bad'); await drawn(q); await write(q); await until('the line is on the disk', async () => await strokes(q) === 1);
  const mark = () => q.eval(() => { window.__old = true; }), anew = () => until('the page is there again', () => q.eval(() => !window.__old && performance.getEntriesByName('first-page').length > 0).catch(() => false), 15000);
  for (let i = 0; i < 3; i++) { await mark(); void crash(q); await anew(); } assert.equal(await strokes(q), 1, 'its ink is there');
  void crash(q); await until('its tab is closed', async () => !(await a.tabs()).some(x => x.url.includes('Bad.pdf'))); const p = await a.page('Study'); await drawn(p); assert.equal((await call(p, 'panes')).panes[0].path, path.join(dir, 'Study.pdf')); return [p];
});
test('when what shows the pages ends as a whole, all tabs come back as they were, and writing goes on', async t => {
  const dir = t.dir(), a = await t.start({ files: [pdf(dir, 'Study'), pdf(dir, 'Notes')] }), p = await a.page('Notes'); await drawn(p); await write(p); await until('the line is on the disk', async () => await strokes(p) === 1); await call(p, 'panes', { press: true }); assert.equal((await call(p, 'panes')).panes.length, 2);
  const { processInfo } = await a.send('SystemInfo.getProcessInfo'); process.kill(processInfo.find(x => x.type === 'browser').id); await wait(400);
  const b = await look({ port: a.port, child: a.child, data: a.data }); t.also(b); const q = await b.page('Notes'); await drawn(q); await drawn(await b.page('Study')); assert.equal((await call(q, 'panes')).panes.length, 2, 'side by side as before'); assert.equal(await strokes(q), 1); await write(q, 360); await until('the next line is on the disk too', async () => await strokes(q) === 2); return [q];
});
test('a website that closes itself does not close the window', async t => {
  let shut = true, loads = 0; const server = http.createServer((req, res) => { if (req.url !== '/chat') return void res.writeHead(404).end(); loads++; res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(`<title>${loads}</title><link rel="icon" href="data:,">${shut ? '<script>setTimeout(() => window.close(), 300)</script>' : ''}`); }); await new Promise(ok => server.listen(0, '127.0.0.1', ok)); t.ends(() => server.close());
  const dir = t.dir(), a = await t.start({ files: [pdf(dir, 'Study')], env: { MILORI_ASSISTANT: `http://127.0.0.1:${server.address().port}/chat` } }), p = await a.page('Study'); await drawn(p);
  await call(p, 'assistant-test', { press: true, choose: 'Claude' }); await until('it was opened', () => loads === 1); shut = false; await until('it was made anew', () => loads >= 2); await wait(500);
  const s = await call(p, 'assistant-test'); assert.equal(s.seen, true); assert.equal(s.visible, true, 'the window is still there'); assert.equal(await p.eval(() => document.visibilityState), 'visible');
  // Ctrl+W closes what has the keyboard: the assistant, and not the PDF beside it
  assert.equal((await call(p, 'assistant-test', { key: 'W' })).open, false); assert.equal((await a.tabs()).length, 1); return [p];
});
const WINDOWS = `Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class Wins { public delegate bool P(IntPtr h, IntPtr l); [DllImport("user32.dll")] static extern bool EnumWindows(P p, IntPtr l); [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
[DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n); [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr h, uint m, IntPtr a, IntPtr b);
public static int Close(uint id, string title) { int n = 0; EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p != id) return true; var s = new StringBuilder(200); GetWindowTextW(h, s, 200); if (s.ToString() == title) { n++; PostMessageW(h, 0x10, IntPtr.Zero, IntPtr.Zero); } return true; }, IntPtr.Zero); return n; } }
'@
`;
test('another program can ask the window to close, and it is closed as ever; taken away by force, the program ends too', async t => {
  const dir = t.dir(), data = t.dir(), f = pdf(dir, 'Study'); let a = await t.start({ data, files: [f] }), p = await a.page('Study'); await drawn(p); await write(p); await until('the line is on the disk', async () => await strokes(p) === 1);
  const file = path.join(dir, 'close.ps1'); fs.writeFileSync(file, WINDOWS + `[Wins]::Close(${a.pid}, 'Study - Milori')`); assert.equal(execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file], { encoding: 'utf8', windowsHide: true }).trim(), '1');
  assert.notEqual(await Promise.race([a.gone, wait(8000).then(() => 'late')]), 'late', 'asked'); assert.equal(a.child.exitCode, 0);
  a = await t.start({ data }); p = await a.page('Study'); await drawn(p); assert.equal(await strokes(p), 1); execFileSync('taskkill.exe', ['/PID', String(a.pid)], { windowsHide: true, stdio: 'ignore' }); // this takes the window's hidden owner away, and the window with it
  assert.notEqual(await Promise.race([a.gone, wait(8000).then(() => 'late')]), 'late', 'by force'); return [];
});
if (process.env.MILORI_KEYBOARD) test('a page that has the whole screen gives it back when another file is opened', async t => { // this one takes the keyboard for a moment, so it runs only when nobody works beside it
  const dir = t.dir(), a = await t.start({ files: [pdf(dir, 'Study')] }), p = await a.page('Study'); await drawn(p); await p.key('F11'); await until('full screen', async () => (await call(p, 'panes')).full);
  await call(p, 'open', { paths: [pdf(dir, 'Notes')] }); const q = await a.page('Notes'); await drawn(q); assert.equal((await call(q, 'panes')).full, false); await p.until(() => !document.fullscreenElement, 'the first has given it back'); return [p, q];
});
test('a PDF that is open here can be saved over by another program', async t => {
  const dir = t.dir(), f = pdf(dir, 'Report'), a = await t.start({ files: [f] }), p = await a.page('Report'); await drawn(p); await wait(300);
  assert.match(execFileSync('powershell.exe', ['-NoProfile', '-Command', `$f = [IO.File]::Open('${f}', 'Open', 'ReadWrite', 'None'); $f.Length; $f.Close()`], { encoding: 'utf8', windowsHide: true }), /^\d+/); return [p];
});
test('the words of a PDF stay while its disk is not there, and go when only the PDF is gone', async t => {
  const dir = t.dir(), data = t.dir(), words = path.join(data, 'words'); fs.mkdirSync(words); pdf(dir, 'Here');
  const free = [...'QWXYZVUTSR'].find(l => !fs.existsSync(l + ':\\')), keep = (file, of) => { const text = Buffer.from('some words of it'), head = Buffer.from(JSON.stringify({ path: of, changed: 1, size: 1, pages: 1, why: '', plain: text.length, packed: [], scanned: 0 })), n = Buffer.alloc(4); n.writeInt32LE(head.length); fs.writeFileSync(path.join(words, file), Buffer.concat([Buffer.from('RPWORDS1'), n, head, text])); };
  keep('away.words', free + ':\\Lectures\\One.pdf'); keep('gone.words', path.join(dir, 'Gone.pdf')); const a = await t.start({ data, folders: [dir] }), p = await a.page(null); await p.until(() => performance.getEntriesByName('library').length, 'the library');
  await until('the words of what is gone went', () => !fs.existsSync(path.join(words, 'gone.words'))); assert.ok(fs.existsSync(path.join(words, 'away.words'))); return [p];
});
test('a file opened while the window is closing is there a moment later', async t => {
  const dir = t.dir(), data = t.dir(), f = pdf(dir, 'Next'), a = await t.start({ data, files: [pdf(dir, 'Study')] }), p = await a.page('Study'); await drawn(p); void p.eval(() => { chrome.webview.postMessage({ call: 'quit' }); }).catch(() => {}); await wait(60);
  const second = spawn(a.exe, [f], { env: { ...a.env, MILORI_PORT: String(a.port) }, stdio: 'ignore' }), over = new Promise(ok => second.on('exit', ok)); await a.gone; await Promise.race([over, wait(3000)]);
  const b = await look({ port: a.port, child: second.exitCode === null ? second : undefined, data }); t.also(b); const q = await b.page('Next', 'the next file', 15000); await drawn(q); return [q];
});

test('many tabs keep names that can be read: the wheel moves them, the one in use is in sight, and a narrow window has room for it', async t => {
  const dir = t.dir(), names = Array.from({ length: 9 }, (_, i) => `Lecture ${i + 1} on forces and motion`), f = names.map(n => pdf(dir, n)), a = await t.start({ files: f }), p = await a.page(names[8]); await drawn(p);
  const see = async args => { await call(p, 'panes', args ?? {}); await wait(350); const s = await call(p, 'panes'); return { ...s, now: s.tabs.find(q => q.on) }; }, inside = s => s.now.x >= -1 && s.now.x + s.now.w <= s.room + 1;
  let s = await see({ size: 1320 }); assert.equal(s.tabs.length, 9); assert.ok(s.tabs.every(q => q.w >= 110), `wide enough: ${s.tabs.map(q => Math.round(q.w))}`); assert.ok(inside(s), 'the one in use is in sight'); assert.ok(s.tabs[0].x < -50, 'the first are further left');
  s = await see({ wheel: 5000 }); assert.ok(Math.abs(s.tabs[0].x) < 1, 'the wheel brings the first back'); assert.ok(!inside(s)); s = await see({ wheel: -9000 }); assert.ok(inside(s), 'and the last'); assert.ok(s.now.x + s.now.w > s.room - 8, 'and no further');
  s = await see({ size: 620 }); assert.equal(s.buttons, 5); assert.ok(inside(s)); s = await see({ size: 440 }); assert.ok(s.now.w >= 100, `in the narrowest window: ${s.now.w}`); assert.ok(inside(s)); assert.equal(s.buttons, 3, 'Open and Whiteboard give their room');
  s = await see({ size: 1320 }); await p.key('w', { ctrl: true }); return [];
});

test('what is saved says where it went, stands beside a file of the same name, and nothing of the browser is seen', async t => {
  const dir = t.dir(), a = await t.start({ files: [pdf(dir, 'Study')] }), p = await a.page('Study'); await drawn(p);
  const save = () => p.eval(() => { const l = document.createElement('a'); l.href = URL.createObjectURL(new Blob(['words'])); l.download = 'قوى Forces.txt'; l.click(); }), toast = words => p.until(words => [...document.querySelectorAll('.toast')].some(e => e.textContent.includes(words) && [...e.querySelectorAll('button')].some(b => b.textContent === 'Show')), words, 8000, words);
  await save(); await toast(': قوى Forces.txt'); await save(); await toast('قوى Forces (2).txt'); assert.deepEqual(fs.readdirSync(a.data).filter(n => n.startsWith('قوى')).sort(), ['قوى Forces (2).txt', 'قوى Forces.txt']); assert.equal(fs.readFileSync(path.join(a.data, 'قوى Forces (2).txt'), 'utf8'), 'words'); return [p];
});

test('a file that cannot be read leaves no empty tab behind, and one of a strange kind is spoken of', async t => {
  const dir = t.dir(), good = pdf(dir, 'Study'), bad = path.join(dir, 'Broken.pdf'), locked = path.join(dir, 'Locked.pdf'), old = path.join(dir, 'Essay.doc'), odd = path.join(dir, 'song.xyz'); fs.copyFileSync(path.join(C, 'broken.pdf'), bad); fs.copyFileSync(path.join(C, 'locked.pdf'), locked); for (const f of [old, odd]) fs.writeFileSync(f, 'x');
  const a = await t.start({ files: [good] }), p = await a.page('Study'); await drawn(p); const names = async () => (await call(p, 'panes')).tabs.map(q => q.title ?? q.Title);
  for (const f of [bad, locked]) {
    await call(p, 'open', { paths: [f] }); const q = await a.page(path.basename(f, '.pdf')); await q.until(() => document.querySelector('dialog[open]'), 'the message'); assert.equal((await names()).length, 2);
    await q.eval(() => [...document.querySelectorAll('dialog[open] button')].find(b => /Close|Cancel/.test(b.textContent)).click()); await until('its tab goes', async () => (await names()).length === 1);
  }
  const says = words => p.until(words => [...document.querySelectorAll('.toast')].some(e => e.textContent.includes(words)), words, 8000, words);
  await call(p, 'open', { paths: [old] }); await says('Essay.doc is not read here. Open it in Word'); await call(p, 'open', { paths: [odd] }); await says('song.xyz cannot be opened here'); assert.equal((await names()).length, 1); return [p];
});

test('all files that are dropped together are opened, and so is a picture or a PDF that was dragged out of a website', async t => {
  const dir = t.dir(), two = [pdf(dir, 'First'), pdf(dir, 'Second')], a = await t.start({ files: [pdf(dir, 'Study')] }), p = await a.page('Study'); await drawn(p); const names = async () => (await call(p, 'panes')).tabs.map(q => q.title);
  const data = { items: [], files: two, dragOperationsMask: 1 }; for (const type of ['dragEnter', 'dragOver', 'drop']) await p.send('Input.dispatchDragEvent', { type, x: 500, y: 400, data }); await until('both are there', async () => (await names()).length === 3); assert.deepEqual((await names()).slice(1).sort(), ['First', 'Second']);
  const q = await a.page('Second', 'the last of them'); await drawn(q); const drop = (name, type, b64) => q.eval((name, type, b64) => { const d = new DataTransfer(); d.items.add(new File([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], name, { type })); for (const k of ['dragenter', 'dragover', 'drop']) document.querySelector('#desk, .desk').dispatchEvent(new DragEvent(k, { dataTransfer: d, bubbles: true, cancelable: true })); }, name, type, b64);
  await drop('From a site.pdf', 'application/pdf', fs.readFileSync(path.join(C, 'small.pdf')).toString('base64')); await until('the PDF of the website', async () => (await names()).includes('From a site')); // A picture is put on the page it was let go on, and one press opens it instead
  await drop('Diagram.png', 'image/png', fs.readFileSync(path.join(C, 'office/photo.png')).toString('base64')); await q.until(() => document.querySelector('.page .things .picture img')?.naturalWidth && /Put on page 1/.test(document.querySelector('.toast')?.textContent), 'the picture on the page'); assert.ok(!(await names()).includes('Diagram')); await q.eval(() => [...document.querySelectorAll('.toast button')].find(b => /Open instead/.test(b.textContent)).click()); await until('the picture', async () => (await names()).includes('Diagram')); await q.until(() => !document.querySelector('.page .things .picture'), 'and it is on the page no more');
  assert.equal(await q.eval(() => { const i = document.createElement('img'); document.body.append(i); const e = new DragEvent('dragstart', { bubbles: true, cancelable: true }); i.dispatchEvent(e); i.remove(); return e.defaultPrevented; }), true, 'pictures of the page itself stay'); return [p, q];
});

test('asked to close again while it is saving, as when Alt+F4 is held down, it still waits for its pages', async t => {
  const dir = t.dir(), data = t.dir(), f = [pdf(dir, 'Study'), pdf(dir, 'Notes')]; let a = await t.start({ data, files: f }), p = await a.page('Notes'); await drawn(p); await write(p); const at = Date.now();
  await p.eval(async () => { const { app } = await import('./src/platform.js'); setTimeout(() => { for (let i = 0; i < 4; i++) app.send('quit'); }, 30); }).catch(() => {}); a.look?.close?.(); await a.gone; const took = Date.now() - at; assert.equal(a.child.exitCode, 0); assert.ok(took < 2600, `the pages answered: ${took} ms`);
  a = await t.start({ data }); p = await a.page('Notes'); await drawn(p); assert.equal(await strokes(p), 1); return [p];
});

const only = process.argv[2]; let failed = 0, ran = 0;
for (const [name, run] of tests) {
  if (only && !name.includes(only)) continue; ran++; const open = [], dirs = [], ends = [], began = Date.now(), t = { dir() { const d = place(); dirs.push(d); return d; }, start: async o => { const a = await start(o); open.push(a); dirs.push(a.data); return a; }, also: b => open.push(b), ends: f => ends.push(f) };
  try { const pages = await run(t); assert.deepEqual(pages.flatMap(p => p.errors), [], 'errors in the pages'); for (const a of open.reverse()) await a.close(); console.log(`pass  ${name} (${((Date.now() - began) / 1000).toFixed(1)} s)`); } catch (e) { failed++; console.log(`FAIL  ${name}\n${e.stack}`); }
  for (const a of open) await a.close().catch(() => {}); for (const f of ends) f(); await clean(...new Set(dirs));
}
console.log(`\n${ran - failed} of ${ran} passed`); process.exit(failed ? 1 : 0);
