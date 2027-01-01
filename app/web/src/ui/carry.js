// Notes from one place to another: all of them in one file, and the way back in. It works between the extension, the website and
// any other device, because the file is the same everywhere.
import { el, $ } from '../lib/dom.js';
import { ask, say } from './floating.js';

const MAGIC = 'ReadPDF1', ALWAYS = 300e6; // bytes; up to here the PDFs come along unless the person says no
const count = (n, one, many = one + 's') => `${n.toLocaleString('en')} ${n === 1 ? one : many}`, large = n => n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : n < 1e9 ? `${Math.round(n / 1e6)} MB` : `${(n / 1e9).toFixed(1)} GB`;
export const isNotes = async f => !/\.pdf$/i.test(f.name) && await f.slice(0, 8).text() === MAGIC;

// `settle` gets what is still unsaved onto the disk and says whether that worked; `renew` shows what came in.
export function carrier({ store, settle, renew }) {
  let busy = false; const once = f => async () => { if (busy) return; busy = true; try { await f(); } finally { busy = false; if (waiting.length) take(); } };
  const input = el('input', { type: 'file', id: 'notes-file', hidden: true, onchange: () => { const [f] = input.files; input.value = ''; if (f) bring(f); } }); document.body.append(input);
  const unsaved = () => say('Some ink is not saved yet. Try again in a moment.', { bad: true });

  const save = once(async () => {
    if (!await settle()) return unsaved(); const { pdfs, own, lines, files, size } = await store.call('about'); if (!lines && !files && !own) return say('There is nothing to save yet');
    const along = el('input.switch', { type: 'checkbox', role: 'switch', id: 'along', 'aria-describedby': 'along-why', checked: size <= ALWAYS });
    const yes = await ask({ title: 'Take your notes with you', text: `One file with ${pdfs || !own ? `your notes on ${count(pdfs, 'PDF')}, whiteboards too` : own === 1 ? 'your whiteboard' : `your ${own} whiteboards`}. Bring it in on another device, or in Milori’s website or extension.`,
      body: files > 0 && el('div.option', {}, el('div', {}, el('label', { htmlFor: 'along' }, el('strong', {}, 'With the PDFs themselves')), el('p.quiet', { id: 'along-why' }, `${count(files, 'PDF')}, ${large(size)}. Then ${files === 1 ? 'it is' : 'they are'} there to open at once. PDFs made from Word, PowerPoint, Excel or pictures always come along when you wrote on them.`)), along), actions: [{ label: 'Cancel' }, { label: 'Save the file', main: true, value: 'yes' }] });
    if (yes !== 'yes') return; const wait = say('Preparing the file', { stay: 0 });
    try {
      const blob = await store.call('takeOut', { pdfs: files > 0 && along.checked }), url = URL.createObjectURL(blob), d = new Date(), day = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(v => String(v).padStart(2, '0')).join('-');
      el('a', { href: url, download: `Milori notes ${day}.readpdf` }).click(); setTimeout(() => URL.revokeObjectURL(url), 600000); wait.remove(); say(`Saved, ${large(blob.size)}. Look in your downloads.`);
    } catch (e) { wait.remove(); say(`The file could not be made: ${e.message}`, { bad: true, stay: 8000 }); }
  });

  // Files chosen while one is coming in wait their turn. What came in is shown anew once, after the last of them.
  const waiting = [], bring = file => { waiting.push(file); take(); };
  const take = once(async () => {
    if (!await settle()) { waiting.length = 0; return unsaved(); } const touched = new Set(), told = []; let came = false;
    while (waiting.length) { const file = waiting.shift(), wait = say('Bringing in your notes', { stay: 0 }), read = more => store.call('bringIn', { blob: file, ...more }); try {
      const said = await read({}); for (const d of said.docs) touched.add(d); wait.remove();
      if (said.revivable && await ask({ title: `Bring back ${count(said.revivable, 'line')}?`, text: `${said.revivable === 1 ? 'It is' : 'They are'} in this file, but ${said.revivable === 1 ? 'was' : 'were'} erased here later.`, actions: [{ label: 'Leave out' }, { label: 'Bring back', main: true, value: 'yes' }] }) === 'yes') { const more = await read({ revive: true, inkOnly: true }); said.added += more.added; for (const d of more.docs) touched.add(d); }
      if (said.erasable && await ask({ title: `Erase ${count(said.erasable, 'line')} here too?`, text: `${said.erasable === 1 ? 'It was' : 'They were'} erased on the other device. Keeping ${said.erasable === 1 ? 'it' : 'them'} changes nothing here.`, actions: [{ label: 'Erase here too', value: 'yes' }, { label: 'Keep', main: true }] }) === 'yes') { const more = await read({ erase: true, inkOnly: true }); said.erased = more.erased; for (const d of more.docs) touched.add(d); }
      const parts = [said.boards && `${count(said.boards, 'whiteboard')} added`, said.added && `${count(said.added, 'line')} added`, said.changed && `${count(said.changed, 'line')} brought up to date`, said.erased && `${count(said.erased, 'line')} erased`, said.files && `${count(said.files, 'PDF')} ready to open`].filter(Boolean);
      came = true; told.push((parts.length ? parts.join(', ') + '.' : 'Everything in this file was here already.') + (said.bad ? ` ${count(said.bad, 'PDF')} came damaged and ${said.bad === 1 ? 'was' : 'were'} left out.` : '') + (said.full ? ` For ${count(said.full, 'PDF')} there is no room here. The notes on ${said.full === 1 ? 'it' : 'them'} are kept, and show when the file is opened.` : '') + (said.broken ? ` ${count(said.broken, 'line')} could not be read and ${said.broken === 1 ? 'was' : 'were'} left out.` : ''));
    } catch (e) { wait.remove(); told.push(/^(Foreign|Cut|Newer)$/.test(e.name) ? e.message : `The notes could not be brought in: ${e.message}`); } }
    if (came) renew([...touched], told.join(' ')); else say(told.join(' '), { bad: true, stay: 8000 });
  });
  return { save, bring, choose: () => input.click() };
}
