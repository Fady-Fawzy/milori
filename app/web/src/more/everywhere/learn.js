// Reads the words of the kept PDFs once, with a PDF reader of its own, one page after the other. It waits while somebody writes or
// scrolls, unless the person is looking at the search and waiting for it. Every Milori tab hears how far it is.
import { connect } from '../../lib/rpc.js';

export const VERSION = 1, CHANNEL = 'readpdf-texts';
const REST = 1500; // this long after the last movement of a hand
const news = new BroadcastChannel(CHANNEL), sleep = ms => new Promise(r => setTimeout(r, ms));

let moved = -Infinity, down = false, urgent = false, running = false, again = false, worker = null, host = null;
const stir = () => { moved = performance.now(); };
for (const [type, on] of [['pointerdown', () => { down = true; stir(); }], ['pointerup', () => { down = false; stir(); }], ['pointercancel', () => { down = false; stir(); }], ['pointermove', e => { if (e.buttons) stir(); }], ['wheel', stir], ['keydown', stir], ['scroll', stir]]) addEventListener(type, on, { capture: true, passive: true });
addEventListener('blur', () => { down = false; }); // a button let go outside the window is never heard of
export const hurry = on => { urgent = on; };
const calm = async app => { while (!urgent && (down || performance.now() - moved < REST) || app.busy) await sleep(300); };

const start = () => { worker = new Worker('src/reader/pdf-host.js', { type: 'module' }); host = connect(worker, { password: () => null }); };
const stop = () => { worker?.terminate(); worker = host = null; };

async function read(app, id) {
  const file = await app.store.call('getFile', { id }); if (!file) return;
  if (!host) start();
  await calm(app);
  let info = null, words = { folded: new Blob(), cuts: [], raw: new Blob(), at: new Uint32Array(1) }; // what a locked or damaged PDF gets, so that it is not tried again each time
  try {
    info = await host.call('open', { blob: file.blob });
    for (let page = 0; page < info.count; page++) {
      await calm(app);
      await host.call('learn', { doc: info.doc, page }).catch(e => console.warn(`Page ${page + 1} of ${file.name} could not be read: ${e.message}`));
      if (!urgent) await sleep(12);
    }
    words = await host.call('learned', { doc: info.doc });
  } catch (e) { console.warn(`${file.name} could not be searched: ${e.message}`); }
  if (info) await host.call('close', { doc: info.doc }).catch(() => {});
  await app.store.call('putTexts', { doc: id, version: VERSION, ...words });
}

// One tab reads a PDF at a time. What another tab has taken is left to it at first, and waited for at the end, in case that tab is closed.
async function pass(app) {
  const todo = await app.store.call('unread', { version: VERSION }), taken = [];
  let n = 0;
  const one = (id, wait) => navigator.locks.request(`readpdf-text-${id}`, { ifAvailable: !wait }, async lock => {
    if (!lock) return void taken.push(id);
    if (!(await app.store.call('unread', { version: VERSION })).includes(id)) return;
    news.postMessage({ reading: Math.min(++n, todo.length), of: todo.length });
    await read(app, id); news.postMessage({ learned: id });
  });
  for (const id of todo) await one(id, false);
  for (const id of taken.splice(0)) { news.postMessage({ reading: Math.min(n + 1, todo.length), of: todo.length }); await one(id, true); } // another tab is at it
}

export async function learn(app) {
  if (running) return void (again = true);
  running = true;
  try { do { again = false; await pass(app); } while (again); }
  catch (e) { console.warn('The words could not be read:', e.message); }
  finally { running = false; stop(); news.postMessage({ reading: 0 }); }
}
