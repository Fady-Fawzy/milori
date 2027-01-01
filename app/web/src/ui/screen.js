// The page that lies over the whole screen: the screen as it was when the shortcut was pressed, to be written on with every pen.
import { $, el } from '../lib/dom.js';
import { icon } from './icons.js';
import { ask, say } from './floating.js';
import { command, run } from '../shortcuts.js';
import { withInk } from '../reader/print.js';
import { piecesOf } from '../ink/cover.js';
import { app, calls } from '../platform.js';

export function overScreen({ viewport, notes, bar, lasso, store, finish, settle, open, doc, busy }) {
  const body = document.body; body.classList.add('screen'); viewport.pad = 0; viewport.setOrigin(0, 0); let size = [0, 0], jobs = 2e9, ending = false;
  const button = (name, sign, text) => el('button.btn', { type: 'button', 'data-tip': text, 'data-command': name, 'aria-label': text, onclick: () => run(name) }, icon(sign));
  $('.pens').append(el('span.sep'), button('copy-picture', 'copy', 'Copy as a picture'), button('save-picture', 'save', 'Save as a picture'), button('away', 'trash', 'Throw this away'), el('button.btn.primary.done', { type: 'button', 'data-tip': 'Close. What you wrote stays in the library.', onclick: () => end() }, 'Done'));

  calls.screen = async ({ url, width, height }) => {
    size = [width, height]; performance.mark('asked'); const drawn = new Promise(ok => viewport.addEventListener('drawn', ok, { once: true })); bar.use(bar.tool === 'hand' ? 'pen' : null, true);
    const opened = open(url); await Promise.race([drawn, new Promise(ok => setTimeout(ok, 2500))]); requestAnimationFrame(() => requestAnimationFrame(() => { performance.mark('shown'); app.send('screen-drawn'); $('#desk').focus({ preventScroll: true }); }));
    await opened; if (!doc()) app.send('screen-done', { kept: false, away: false }); // it said why on the way
  };
  calls.finish = () => end();
  async function end(away = false) {
    if (ending) return; ending = true; finish();
    if (!await settle() && !await ask({ title: 'Some ink is not saved yet', text: 'Closing now loses it. Milori keeps trying for as long as this stays open.', actions: [{ label: 'Close anyway', value: true }, { label: 'Keep it open', main: true, value: false }] })) { ending = false; return; }
    const { id, name, url } = doc(), kept = await store.call('inked', { id }).catch(() => true) !== false; /* in doubt it is kept */ if (kept && !away) await store.call('putDoc', { id, name, url, pages: 1, place: null, opened: Date.now() }).catch(e => console.warn('Not among what was read last:', e.message));
    app.send('screen-done', { kept, away });
  }

  // The screen with what was written on it, dot for dot
  async function picture() {
    finish(); const { pdf, size: [w, h] } = doc(), [width, height] = size, { strips } = await pdf.call('render', { id: ++jobs, page: 0, width, height, scale: width / w, rotation: 0, x: 0, y: 0 }), c = new OffscreenCanvas(width, height), g = c.getContext('2d');
    for (const { y, bitmap } of strips) { g.drawImage(bitmap, 0, y); bitmap.close(); } let out = await withInk(c, notes.page(0), [w, h], 0); const covers = [...notes.page(0).covers.values()].filter(s => !document.querySelector(`.cover.up[data-id="${s.id}"]`));
    // What is covered on the screen is covered in the picture too: it may be going to someone who is not to see it.
    if (covers.length) { const m = await createImageBitmap(out), over = new OffscreenCanvas(width, height), o = over.getContext('2d'), k = width / w; o.drawImage(m, 0, 0); m.close(); for (const s of covers) for (const [l, t, r, b] of piecesOf(s)) { const x = Math.floor(l * k), y = Math.floor(t * k); o.fillStyle = s.color; o.fillRect(x, y, Math.ceil(r * k) - x, Math.ceil(b * k) - y); } out = over; }
    const blob = out instanceof Blob ? out : await out.convertToBlob({ type: 'image/png' }), r = new FileReader(); await new Promise((ok, no) => { r.onload = ok; r.onerror = () => no(r.error); r.readAsDataURL(blob); }); return r.result.slice(r.result.indexOf(',') + 1);
  }
  const hand = (call, said) => async () => { try { if (await app.call(call, { png: await picture() }) !== false) say(said); } catch (e) { console.warn(e); say(`That did not work: ${e.message}`, { bad: true }); } };
  command('copy-picture', hand('copy', 'Copied. Paste it anywhere.'), 'Ctrl+C'); command('save-picture', hand('save-picture', 'Saved'), 'Ctrl+S'); command('away', () => end(true));
  command('write', () => bar.use(null, true), 'D'); for (const name of ['focus', 'full-screen', 'board', 'find', 'open-file', 'open-address', 'notes-in', 'notes-out', 'print', 'settings', 'search-all', 'test', 'everywhere', 'save-pdf', 'present', 'snip', 'photos', 'tools', 'scan', 'plot']) command(name, () => {}); // these belong to the window with the PDFs

  // Esc closes what is open on the page first, and the whole of it only when nothing is.
  let first = false; addEventListener('keydown', e => { if (e.key === 'Escape') first = !!$('dialog[open], .pen-set, .menu') || lasso.any || busy(); }, true);
  addEventListener('keydown', e => { if (e.key === 'Escape' && !e.repeat && !first && !e.defaultPrevented) { e.preventDefault(); end(); } });
  app.send('screen-ready');
}
