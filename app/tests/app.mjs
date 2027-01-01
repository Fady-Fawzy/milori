// Starts the application for tests: with a place of its own on the disk, folders of its own, and a window far outside the screen
// that never takes the keyboard. It only ever ends the program that it started. Then it is driven as tests/browser.mjs drives Brave.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), wait = ms => new Promise(ok => setTimeout(ok, ms));
const exe = process.env.MILORI_EXE ?? path.join(root, 'dist/Milori.exe'), free = () => new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
// The person has written on the screen lately, so the page for that waits, and keeps the engine there when the window is closed
export const screened = data => fs.writeFileSync(path.join(data, 'window.json'), JSON.stringify({ Screen: new Date().toISOString() }));
export const place = () => fs.mkdtempSync(path.join(os.tmpdir(), 'readpdf-app-'));

export async function start({ data = place(), folders = [], files = [], env = {}, args = '', blind = false } = {}) { // blind: it shows nothing, so there is nothing yet to look into (see look)
  const port = await free(), began = performance.now(), child = spawn(exe, args ? [args, ...files] : files, { env: { ...process.env, MILORI_TEST: data, MILORI_FOLDERS: folders.join('|'), MILORI_PORT: String(port), ...env }, stdio: 'ignore' }), gone = new Promise(ok => child.on('exit', ok));
  const inside = blind ? { async close() { if (child.exitCode === null) { child.kill(); await gone; } } } : await look({ port, child, data });
  return { data, exe, port, env: { ...process.env, MILORI_TEST: data, MILORI_FOLDERS: folders.join('|'), ...env }, pid: child.pid, began, gone, child, ...inside };
}

// Looks inside an application that is running, also one that this test did not start itself, and again when what shows the pages was ended
export async function look({ port, child = { exitCode: null, kill() {} }, data, gone = new Promise(() => {}) }) {
  if (child.on) gone = new Promise(ok => child.exitCode !== null ? ok() : child.on('exit', ok)); let info, ws; for (let i = 0; i < 400 && !ws; i++)
  {
    info = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1500) }).then(r => r.json(), () => null); if (child.exitCode !== null) throw new Error(`The application ended with ${child.exitCode}`); if (!info) { await wait(20); continue; }
    const s = new WebSocket(info.webSocketDebuggerUrl); if (await new Promise(ok => { s.onopen = () => ok(true); s.onerror = () => ok(false); setTimeout(() => ok(false), 10000); })) ws = s; else await wait(200); // the one before it was still ending
  }
  if (!ws) { child.kill(); throw new Error(`The application did not start: ${fs.existsSync(path.join(data, 'steps.txt')) ? fs.readFileSync(path.join(data, 'steps.txt'), 'utf8').replaceAll('\r\n', ', ') : 'no step was reached'}`); }
  let id = 0; const calls = new Map(), hear = new Set();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id) { const c = calls.get(m.id); calls.delete(m.id); m.error ? c.no(new Error(`${c.method}: ${m.error.message}`)) : c.ok(m.result); } else for (const f of hear) f(m); };
  const send = (method, params = {}, sessionId) => new Promise((ok, no) => { const n = ++id, late = setTimeout(() => { if (calls.delete(n)) no(new Error(`${method}: no answer in 15 s. ${String(params.expression ?? "").slice(0, 160)}`)); }, 15000); calls.set(n, { ok: v => { clearTimeout(late); ok(v); }, no: e => { clearTimeout(late); no(e); }, method }); ws.send(JSON.stringify({ id, method, params, sessionId })); }), known = new Map();
  async function attach(targetId) {
    if (known.has(targetId)) return known.get(targetId); const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }), errors = [], s = (m, p) => send(m, p, sessionId);
    hear.add(m => { if (m.sessionId !== sessionId) return; if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text); if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map(a => a.value ?? a.description).join(' ')); if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push(`${m.params.entry.text} ${m.params.entry.url ?? ''}`); });
    const p = { targetId, errors, send: s,
      async eval(fn, ...a) { const r = await s('Runtime.evaluate', { expression: typeof fn === 'function' ? `(${fn})(${a.map(x => JSON.stringify(x)).join(',')})` : fn, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; },
      async until(fn, what, ms = 8000, ...a) { for (const end = Date.now() + ms; ;) { const v = await p.eval(fn, ...a).catch(() => null); if (v) return v; if (Date.now() > end) throw new Error(`Timed out: ${what}. ${JSON.stringify(await p.eval(() => ({ url: location.href, body: document.body.className, seen: document.visibilityState, marks: performance.getEntriesByType('mark').map(m => m.name), dialog: document.querySelector('dialog')?.textContent })).catch(e => e.message))} ${errors.join(' | ')}`); await wait(25); } },
      mouse: (type, x, y, o = {}) => s('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...o }),
      async click(q) { const at = await p.eval(q => { const e = document.querySelector(q); e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, q); await p.mouse('mouseMoved', ...at, { buttons: 0, button: 'none' }); await p.mouse('mousePressed', ...at); await p.mouse('mouseReleased', ...at); },
      async key(key, { ctrl = false, shift = false, code = /^[a-z]$/i.test(key) ? 'Key' + key.toUpperCase() : /^\d$/.test(key) ? 'Digit' + key : key } = {}) { const vk = /^Key/.test(code) ? code.charCodeAt(3) : /^Digit/.test(code) ? code.charCodeAt(5) : { Enter: 13, Escape: 27, Tab: 9, Space: 32 }[code] ?? 0, o = { key, code, windowsVirtualKeyCode: vk, modifiers: (ctrl ? 2 : 0) | (shift ? 8 : 0) }, text = key.length === 1 && !ctrl ? key : undefined; await s('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...o, text }); await s('Input.dispatchKeyEvent', { type: 'keyUp', ...o }); },
      // Runs something in one of the page's workers, the one whose address has this in it
      async inWorker(part, expression) {
        p.workers ??= new Map(); const found = () => [...p.workers].find(([url]) => url.includes(part))?.[1];
        if (!found()) { hear.add(m => { if (m.method === 'Target.attachedToTarget' && m.sessionId === sessionId && m.params.targetInfo.type === 'worker') p.workers.set(m.params.targetInfo.url, m.params.sessionId); }); await s('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }); for (let i = 0; i < 100 && !found(); i++) await wait(20); }
        const out = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, found()); if (out.exceptionDetails) throw new Error(out.exceptionDetails.text); return out.result.value;
      },
      picture: async () => Buffer.from((await s('Page.captureScreenshot', { format: 'png' })).data, 'base64') };
    await Promise.all([s('Runtime.enable'), s('Page.enable'), s('Log.enable')]); known.set(targetId, p); return p;
  }
  const pages = async () => (await send('Target.getTargets')).targetInfos.filter(t => t.type === 'page' && t.url.startsWith('https://readpdf.example/'));
  return { send, pages, tabs: async () => (await pages()).filter(t => !/\?screen|\?warm|words\.html/.test(t.url)), attach, // not the pages that work unseen
    async page(part, what = part, ms = 9000) { for (const end = Date.now() + ms; ; await wait(25)) { const t = (await pages()).find(t => part === null ? t.url.endsWith('index.html') : decodeURIComponent(t.url).includes(part)); if (t) return attach(t.targetId); if (Date.now() > end) throw new Error(`No page for ${what}: ${(await pages()).map(t => t.url)}`); } },
    // Closed as a person closes it; ended by force only when that does not work
    async close() { if (child.exitCode !== null) return void ws.close(); for (const t of (await pages().catch(() => [])).filter(t => !/\?screen|\?warm|words\.html/.test(t.url))) attach(t.targetId).then(p => p.eval(() => { setTimeout(() => chrome.webview.postMessage({ call: 'quit' }), 60); })).catch(() => {}); /* a page that sleeps does not answer, so all are asked */ await wait(150); try { ws.close(); } catch {} /* looking inside would keep it open */ const end = child.on ? gone : (async () => { while (await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(500) }).then(() => true, () => false)) await wait(100); })(); /* one that this test did not start */ if (await Promise.race([end, wait(8000).then(() => 'late')]) === 'late') { if (!child.on) throw new Error('It does not end'); child.kill(); await gone; } const faults = path.join(data, 'faults.txt'); if (fs.existsSync(faults)) throw new Error(`The application wrote down a fault:\n${fs.readFileSync(faults, 'utf8').slice(0, 1500)}`); } };
}

// The parts of the browser that show the pages end a little after the program itself.
export async function clean(...folders) { for (const d of folders) for (let i = 0; ; i++) { try { await fs.promises.rm(d, { recursive: true, force: true }); break; } /* rmSync brings Node down when it fails on a folder with Arabic names */ catch (e) { if (i > 60) { console.warn(`Left behind, still in use: ${d}`); break; } await wait(200); } } }
