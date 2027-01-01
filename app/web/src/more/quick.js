// The application's ways in from anywhere in Windows, on the side of the page: what the window asks of this page, and the rows of
// the settings for the keys of the whiteboard and of a piece of the screen.
import { el, $ } from '../lib/dom.js';
import { run } from '../shortcuts.js';
import { say } from '../ui/floating.js';

const standing = () => { const b = $('.board:not(.away)'); return location.search.startsWith('?board') && b && !b.hidden && b.querySelector('.page'); };
const until = async (f, what = 'The whiteboard') => { for (const end = Date.now() + 20000; !f();) { if (Date.now() > end) throw new Error(`${what} did not open`); await new Promise(r => setTimeout(r, 30)); } };
let all = null; // what the page has said it can do
const work = {
  async 'new-set'() { await until(() => all.set, 'The library'); await all.set(); },
  'last-board': () => run('own-board'),
  'new-board': () => run('new-board'),
  async write() { await until(standing); if (!document.body.classList.contains('inking')) run('pen'); },
  async piece({ png }) { await until(standing); await run('take-piece', await (await fetch('data:image/png;base64,' + png)).blob()); },
};
export function listen(app, calls) {
  all = calls; let line = Promise.resolve(); calls.quick = job => { line = line.then(() => work[job.do](job)).catch(e => { console.warn(e); say(`That did not work: ${e.message}`, { bad: true }); }); };
  app.call('quick-jobs', {}).then(all => all.forEach(calls.quick));
}

export async function quickRows(app) {
  let now = await app.call('quick-keys', {});
  const row = (which, name, text) => {
    const id = which + '-keys', why = el('p.quiet', { id: id + '-why' }), button = el('button.btn.plain.keys', { type: 'button', id, 'aria-describedby': why.id }); let hearing = false;
    const show = () => { const { keys, taken } = now[which]; button.textContent = hearing ? 'Press the keys, or Delete for none' : keys.replaceAll('+', ' + ') || 'None'; button.classList.toggle('is-on', hearing); why.textContent = taken ? 'Another program or shortcut has these keys already. Choose others.' : text; why.classList.toggle('error', taken); };
    const set = async keys => { hearing = false; now = await app.call('quick-keys', { [which]: keys }); show(); };
    button.addEventListener('click', () => { hearing = !hearing; show(); }); button.addEventListener('blur', () => { hearing = false; show(); });
    button.addEventListener('keydown', e => {
      if (!hearing) return; e.preventDefault(); e.stopPropagation(); if (e.key === 'Escape') { hearing = false; return show(); } if (e.key === 'Delete' || e.key === 'Backspace') return void set('');
      const key = /^Key[A-Z]$/.test(e.code) ? e.code[3] : /^Digit\d$/.test(e.code) ? e.code[5] : /^F\d+$/.test(e.code) ? e.code : null; if (!key || !(e.ctrlKey || e.altKey || key.length > 1)) return; // a letter alone would be taken from every program
      set([e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', key].filter(Boolean).join('+'));
    });
    show(); return el('div.option', {}, el('div', {}, el('label', { htmlFor: id }, el('strong', {}, name)), why), button);
  };
  return [row('board', 'Whiteboard from any program', 'The whiteboard you used last comes up, ready to write. Press again to put it away.'), row('piece', 'Piece of the screen', 'Draw around something on the screen. It goes on your whiteboard, or is copied.')];
}
