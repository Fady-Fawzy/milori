// Only the reader is under remote control. The other page tells us what it saw in its title.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { start, place, clean, wait, root } from './app.mjs';

const data = place(), dir = place(), file = path.join(dir, 'Study.pdf'), copy = path.join(data, 'selection.txt');
fs.copyFileSync(path.join(root, '../tests/files/small.pdf'), file);
const loads = [], server = http.createServer((req, res) => {
  if (req.url !== '/chat') { res.writeHead(404).end(); return; }
  loads.push(req.headers.cookie ?? '');
  res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
  res.end('<link rel="icon" href="data:,"><textarea></textarea><script>' +
    'document.cookie = "visitor=assistant; Max-Age=3600; Path=/"; let reply = false, host = false;' +
    'try { chrome.webview.addEventListener("message", () => reply = true); chrome.webview.postMessage({call:"panes",args:{},id:1}); } catch {}' +
    'try { host = !!chrome.webview.hostObjects.sync.bridge; } catch {}' +
    'setTimeout(() => document.title = JSON.stringify({load:' + loads.length + ', reply, host, cookie: document.cookie, input: document.querySelector("textarea").value}), 200);</script>');
});
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const url = 'http://127.0.0.1:' + server.address().port + '/chat', env = { MILORI_ASSISTANT: url, MILORI_ASSISTANT_CLIPBOARD: copy };
let a, p;
const open = async (files = []) => { a = await start({ data, files, env }); p = await a.page('Study'); await p.until(() => performance.getEntriesByName('first-page').length, 'the PDF'); };
const call = (name, args = {}, page = p) => page.eval(async (name, args) => (await import('./src/platform.js')).app.call(name, args), name, args);
const ask = (args, page) => call('assistant-test', args, page), panes = async args => (await call('panes', args)).panes, paths = async () => (await panes()).map(q => q.path);
async function until(check, what) { for (let i = 0; i < 200; i++) { const v = await check(); if (v) return v; await wait(50); } assert.fail(what); }
const loaded = async name => {
  const state = await until(async () => { const s = await ask(); return s.marked === name && s.title?.startsWith('{') && s; }, name + ' in use');
  assert.equal(state.muted, true); assert.equal(state.messages, false); assert.equal(state.hosts, false);
  const { load, ...page } = JSON.parse(state.title); assert.deepEqual(page, { reply: false, host: false, cookie: 'visitor=assistant', input: '' }); return load;
};
// The PDF is on one side and the assistant on the other, and neither covers the other
const beside = s => { assert.ok(s.seen && s.stage.w > 300 && s.pane.w >= 360 && s.pane.x >= s.stage.x + s.stage.w && s.pane.y <= s.stage.y && Math.abs(s.pane.y + s.pane.h - s.stage.y - s.stage.h) < .1, /* above the panes there can be their bar */ JSON.stringify([s.stage, s.pane])); return s; };

try {
  await open([file]); let s = await ask({ press: true });
  beside(s); assert.deepEqual(s.names, ['ChatGPT', 'Claude', 'Gemini']); assert.equal(s.marked, null); assert.match(s.says, /^Choose ChatGPT, Claude or Gemini/); await wait(1200); assert.equal(loads.length, 0, 'nothing is asked for before one is chosen');
  await ask({ choose: 'ChatGPT' }); assert.equal(await loaded('ChatGPT'), 1); s = beside(await ask()); assert.equal(s.says, null); assert.deepEqual(s.tabs, [file], 'it is no tab'); assert.deepEqual(await paths(), [file], 'the PDF is where it was');
  assert.ok(fs.existsSync(path.join(data, 'Assistant'))); assert.deepEqual((await p.send('Network.getCookies', { urls: [url] })).cookies, [], 'same URL in the reader profile');
  console.log('pass  beside the PDF, nothing loaded before a choice, separate cookie, muted, no bridge or host objects');

  await p.key('j', { ctrl: true }); await until(async () => !(await ask()).seen, 'Ctrl+J puts it away'); s = await ask(); assert.ok(s.stage.w > 1200, 'the PDF has the whole window again');
  await ask({ press: true }); assert.equal(await loaded('ChatGPT'), 1, 'the same page'); await ask({ close: true }); assert.equal((await ask()).open, false); await ask({ press: true });
  await ask({ choose: 'Claude' }); const claude = await loaded('Claude'); await ask({ choose: 'ChatGPT' }); assert.equal(await loaded('ChatGPT'), 1, 'going back loads nothing anew'); await ask({ choose: 'Claude' }); assert.equal(await loaded('Claude'), claude);
  await ask({ pull: .7 }); s = beside(await ask()); assert.ok(Math.abs(s.pane.w / (s.stage.w + s.pane.w) - .3) < .02, 'pulled narrower'); await ask({ pull: .999 }); assert.ok(beside(await ask()).pane.w >= 360, 'never too narrow to read');
  console.log('pass  the button, Ctrl+J, the cross, the three names and the line between');

  // Splitting is about files only, whether the assistant is there or not
  let two = await panes({ press: true }); assert.deepEqual(two.map(q => q.path), [file, null], 'the library, to choose another file'); beside(await ask()); assert.deepEqual((await panes({ press: true })).map(q => q.path), [file], 'back to the PDF'); beside(await ask());
  const other = path.join(dir, 'Notes.pdf'); fs.writeFileSync(other, Buffer.concat([fs.readFileSync(file), Buffer.from('\n%Notes')])); await panes({ press: true }); const l = await a.page(null); await l.until(() => performance.getEntriesByName('library').length, 'the library');
  await call('open', { paths: [other] }, l); assert.deepEqual(await paths(), [file, other], 'chosen in the library, it stands beside'); assert.deepEqual((await panes({ press: true })).map(q => q.path), [other], 'the one in use stays');
  await call('key', { key: 'D1', ctrl: true, shift: false }); assert.deepEqual(await paths(), [file]); two = await panes({ press: true }); assert.deepEqual(two.map(q => q.path), [file, other], 'the other open file comes at once'); assert.deepEqual((await panes({ press: true })).map(q => q.path), [file], 'and the first is back');
  console.log('pass  Split: one press brings another file or the library, the next brings the file back, beside the assistant too');

  await call('open', { paths: [other] }); beside(await ask()); await ask({ wide: 640 }); s = await ask(); assert.ok(s.seen && s.stage.h > 200 && s.pane.y >= s.stage.y + s.stage.h && s.pane.h > 200, 'no room beside: below, and the PDF still in sight'); await ask({ wide: 1320 }); beside(await ask()); await call('key', { key: 'D1', ctrl: true, shift: false });
  await a.close(); await open(); beside(await ask()); assert.equal((await ask()).marked, 'Claude'); await loaded('Claude'); assert.match(loads.at(-1), /visitor=assistant/, 'signed in still'); await ask({ press: true }); const before = loads.length; await a.close(); await open(); await wait(1500); assert.equal((await ask()).seen, false); assert.equal(loads.length, before, 'put away, it loads nothing');
  console.log('pass  narrow windows, and there again after a restart only when it was open');

  await p.until(() => !document.hidden && [...document.querySelectorAll('.text span')].some(e => e.textContent.startsWith('Exact')), 'selectable words');
  const words = await p.eval(() => {
    const spans = [...document.querySelectorAll('.text span')], first = spans.find(e => e.textContent.startsWith('Exact')), last = spans.find(e => e.textContent.includes('line.'));
    const r = document.createRange(); r.setStart(first.firstChild, 5); r.setEnd(last.firstChild, last.textContent.indexOf('line.') + 5); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return s.toString();
  });
  assert.equal(words, ' words to select and copy from this line.'); await p.until(() => document.querySelector('.strip:not([hidden]) [data-command="ask"]'), 'Ask on the selection'); await p.click('.strip [data-command="ask"]');
  await p.until(() => document.querySelector('.toast')?.textContent === 'Copied. Press Ctrl+V to ask.', 'paste hint'); assert.equal(fs.readFileSync(copy, 'utf8'), words); beside(await ask()); await loaded('Claude');
  console.log('pass  Ask copies exactly the selection and opens the assistant beside it');
  assert.deepEqual(p.errors, []); await a.close();

  // As 0.10.0 left it, when it was a tab
  const kept = JSON.parse(fs.readFileSync(path.join(data, 'window.json'), 'utf8')); Object.assign(kept, { Assistant: 'ask:gemini', Asking: false, Tabs: [file, 'ask:gemini'], Shown: 'ask:gemini', Split: { Parts: [{ Path: file, Size: 1 }, { Path: 'ask:gemini', Active: true, Size: 1 }], Size: 1 } }); fs.writeFileSync(path.join(data, 'window.json'), JSON.stringify(kept));
  a = await start({ data, env }); p = await a.page(null); await p.until(() => performance.getEntriesByName('library').length, 'the library').catch(() => {}); s = await ask(); assert.deepEqual(s.tabs, [file]); assert.equal(s.marked, 'Gemini'); assert.equal(s.seen, false); assert.equal((await panes()).length, 1);
  console.log('pass  what was a tab in 0.10.0 is one no more');
} finally { await a?.close(); server.close(); await clean(data, dir); }
