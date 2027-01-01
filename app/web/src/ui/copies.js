// Copies of the notes as files, made without being asked (see Backup.cs). Here: telling the window that something was written,
// making a copy when it asks, the row in the settings, and the offer to bring the notes back when they are gone.
import { el } from '../lib/dom.js';
import { ask, say } from './floating.js';
import { app, calls, onShown, SCREEN } from '../platform.js';

const MANY = 20; // lines; a copy with fewer is not worth a question
const when = at => { const d = new Date(at), days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 864e5), day = days === 0 ? 'today' : days === 1 ? 'yesterday' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' }); return `${day} at ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`; };
const lines = n => `${n.toLocaleString('en')} ${n === 1 ? 'line' : 'lines'}`;

export function copies({ store, bring }) {
  new BroadcastChannel('readpdf-ink').addEventListener('message', () => app.send('written'));
  calls.copy = () => new Promise(done => { const w = new Worker('src/store/copy-worker.js', { type: 'module' }); w.onmessage = w.onerror = () => { w.terminate(); done(); }; w.postMessage(0); });
  // Coming in only adds, and asks before anything else (ui/carry.js)
  const back = async name => { for (const d of document.querySelectorAll('dialog[open]')) d.close(); try { const r = await fetch('https://copies.readpdf.example/' + encodeURIComponent(name)); if (!r.ok) throw new Error('the copy is not there any more'); await bring(await r.blob()); } catch (e) { console.warn(e); say(`The notes were not brought back: ${e.message}`, { bad: true }); } };

  async function show() {
    const { list, other } = await app.call('copies', {}), body = el('div', {}), press = (label, run) => el('button.btn.plain', { type: 'button', onclick: run }, label);
    const second = place => el('div.option', { id: 'copy-other' }, el('div', {}, el('strong', {}, 'Another folder too'), el('p.quiet', { dir: 'auto' }, place || 'Such as a USB stick. The newest copy is put there as well.')), press(place ? 'Stop' : 'Choose', async () => body.querySelector('#copy-other').replaceWith(second(await app.call('copy-other', place ? { off: true } : {})))));
    body.append(...list.map(c => el('div.option.copy', {}, el('div', {}, el('strong', {}, when(c.at).replace(/^./, l => l.toUpperCase())), el('p.quiet', {}, lines(c.lines))), press('Bring back', () => back(c.name)))), second(other), el('div.option', {}, el('div', {}, el('strong', {}, 'Where they are')), press('Open the folder', () => app.send('copy-folder'))));
    await ask({ title: 'Copies of your notes', text: list.length ? 'Bringing one back only adds: nothing here is erased.' : 'No copy yet. The first is made a few minutes after you write.', body, actions: [{ label: 'Done', main: true }] });
  }
  calls.rows = async () => { const { list } = await app.call('copies', {}); return [el('div.option', { id: 'copies' }, el('div', {}, el('strong', {}, 'Copies of your notes'), el('p.quiet', {}, list.length ? `Last copy ${when(list[0].at)}` : 'No copy yet')), el('button.btn.plain', { type: 'button', onclick: show }, 'Show'))]; };

  // Said once: the notes cannot be read, or there are none, although a copy has many
  let looked = SCREEN || !!location.search;
  async function look() {
    if (looked || !document.body.classList.contains('empty')) return; looked = true;
    const { list, asked } = await app.call('copies', {}), copy = list.find(c => c.lines >= MANY); if (!copy || copy.name === asked) return;
    const here = await store.call('about').catch(() => null); if (here?.lines) return;
    app.send('copy-asked', { name: copy.name });
    if (await ask({ title: here ? 'Your notes are not here' : 'Your notes could not be opened', text: `There is a copy from ${when(copy.at)} with ${lines(copy.lines)}.`, actions: [{ label: 'Not now' }, { label: 'Bring them back', main: true, value: 'yes' }] }) === 'yes') back(copy.name);
  }
  onShown(look); look();
}
