// Testing yourself: from one cover to the next. Remember, look, and say whether you knew it. What was known comes back after longer
// and longer times, what was not known comes again in the same round and again tomorrow. All of it is reckoned here, on the device.
import { el } from '../lib/dom.js';
import { icon } from './icons.js';
import { ask, say } from './floating.js';
import { lens } from './lens.js';
import { lift, piecesOf, around } from '../ink/cover.js';
import { turned, boxThrough } from '../ink/shape.js';

const DAYS = [1, 1, 3, 7, 16, 35, 90]; // until it is asked again, by how many times in a row it was known
const inDays = n => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + n); return d.getTime(); };
const some = (n, one, more = one + 's') => `${n} ${n === 1 ? one : more}`;
const when = t => { const n = Math.round((t - inDays(0)) / 864e5); return n <= 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`; };

export function quiz({ store, desk, viewport, notes, saver, settle }) {
  let now = null, bar = null, told, sure, look, yes, no, line;
  function build() {
    const act = (name, text, key, cls, onclick) => el(`button.btn${cls}`, { type: 'button', 'data-quiz': name, 'aria-keyshortcuts': key, onclick }, text, el('kbd', {}, key));
    told = el('output.num', { 'aria-live': 'polite' }); line = el('div.line', {}, el('i')); look = act('look', 'Show it', 'Space', '.primary', show); no = act('no', 'Not yet', '1', '.plain', () => answer(false)); yes = act('yes', 'I knew it', '2', '.primary', () => answer(true));
    sure = el('span.sure', {}, no, yes); bar = el('div.float.player.quiz', { role: 'group', 'aria-label': 'Test yourself', hidden: true }, told, look, sure, el('button.btn', { type: 'button', 'data-quiz': 'end', 'data-tip': 'End the test', 'aria-label': 'End the test', onclick: () => stop() }, icon('close')), line);
    document.body.append(bar); lens(bar);
  }
  const place = c => { const [w, h] = viewport.points(c.page), box = boxThrough(turned(viewport.rotation, w, h), c.box); return box; };

  async function start() {
    if (now) return stop(); if (!bar) build(); const { doc } = notes; await settle(); // what was covered a moment ago is asked too
    const [list, about] = await Promise.all([store.call('covers', { doc }), store.call('getDoc', { id: doc })]); if (doc !== notes.doc || now) return;
    if (!list.length) return say('Nothing is covered yet. Take Cover in the writing bar, and draw over what you want to learn.', { stay: 7000 });
    const all = list.map(c => ({ ...c, box: around(piecesOf(c)), card: about?.[`card:${c.id}`] ?? [0, 0, 0, c.page] })).sort((a, b) => a.page - b.page || a.box[1] - b.box[1] || a.box[0] - b.box[0]);
    let due = all.filter(c => c.card[1] <= Date.now()), early = false;
    if (!due.length) {
      const next = Math.min(...all.map(c => c.card[1])), n = all.filter(c => c.card[1] === next).length;
      if (!await ask({ title: 'You are done for today', text: `${some(n, 'cover')} will be asked again ${when(next)}. You can go through all of them now; what you know keeps its day.`, actions: [{ label: 'Practise now', value: true }, { label: 'Done', main: true, value: false }] })) return;
      due = all; early = true;
    }
    if (doc !== notes.doc || now) return; now = { doc, queue: [...due], total: due.length, over: 0, knew: 0, missed: new Set(), early, shown: false }; document.body.classList.add('testing'); bar.hidden = false; next();
  }
  function next() {
    const gone = c => { const p = notes.page(c.page); return p.loaded && !p.covers.has(c.id); }; while (now.queue.length && gone(now.queue[0])) { now.queue.shift(); now.total--; }
    const c = now.at = now.queue.shift(); if (!c) return now.total > 0 ? end() : stop(); now.shown = false; lift(c.id, false); viewport.show(c.page, place(c), 0);
    mark(); told.textContent = `${now.over + 1} of ${now.total}`; line.firstChild.style.transform = `scaleX(${now.over / now.total})`; look.hidden = false; sure.hidden = true; if (bar.contains(document.activeElement) || document.activeElement === document.body) look.focus({ preventScroll: true });
  }
  // The page may only just have come on screen.
  function mark() { document.querySelector('.cover.asked')?.classList.remove('asked'); if (!now?.at) return; const e = document.querySelector(`.cover[data-id="${now.at.id}"]`); if (e) e.classList.add('asked'); else { const it = now.at; requestAnimationFrame(() => { if (now?.at === it) mark(); }); } }
  function show() { if (!now || now.shown) return; now.shown = true; lift(now.at.id, true); look.hidden = true; sure.hidden = false; yes.focus({ preventScroll: true }); }
  function answer(knew) {
    if (!now?.shown) return; const { at: c, missed, early } = now, first = !missed.has(c.id); let [level] = c.card, due;
    if (!knew) { missed.add(c.id); level = 0; due = Date.now(); now.queue.push(c); } // asked again before the round is over; left before that, it is still due
    else { now.over++; if (first) now.knew++; if (early && first) { lift(c.id, false); return next(); } level = Math.min(DAYS.length - 1, level + 1); due = inDays(DAYS[level]); }
    c.card = [level, due, Date.now(), c.page]; saver.set(now.doc, { [`card:${c.id}`]: c.card }); lift(c.id, false); next();
  }
  function stop() { if (!now) return; if (now.at) lift(now.at.id, false); now = null; mark(); document.body.classList.remove('testing'); const had = bar.contains(document.activeElement); bar.hidden = true; if (had) desk.focus({ preventScroll: true }); }
  async function end() {
    const { total, knew, missed, early } = now; now.at = null; stop();
    await ask({ title: total === 1 && knew ? 'You knew it' : knew === total ? `You knew all ${total}` : `You knew ${knew} of ${total}`, text: early ? 'What you missed comes back tomorrow. The rest keeps its day.' : missed.size ? `${missed.size === 1 ? 'The one' : `The ${missed.size}`} you missed ${missed.size === 1 ? 'comes' : 'come'} back tomorrow, the rest later.` : 'They come back later, a little further apart each time.', actions: [{ label: 'Done', main: true }] }); desk.focus({ preventScroll: true });
  }

  desk.addEventListener('lifted', ({ detail }) => { if (now?.at?.id === detail.id && !now.shown) { lift(detail.id, false); show(); } }); // pressed on the page itself
  notes.addEventListener('opened', stop); notes.addEventListener('changed', () => { if (now?.at && notes.page(now.at.page).loaded && !notes.page(now.at.page).covers.has(now.at.id)) { now.total--; next(); } });
  addEventListener('keydown', e => {
    if (!now || e.defaultPrevented || e.isComposing || e.ctrlKey || e.altKey || e.metaKey || document.querySelector('dialog[open]') || e.target.matches?.('input, textarea')) return;
    const done = { Space: () => now.shown ? null : show(), Digit1: () => answer(false), Numpad1: () => answer(false), Digit2: () => answer(true), Numpad2: () => answer(true), Escape: stop }[e.code]; if (!done || e.code === 'Space' && e.target.closest?.('.quiz button')) return; // Space presses the button it stands on
    e.preventDefault(); e.stopPropagation(); if (!e.repeat) done();
  }, true);
  return { start, stop, get on() { return !!now; } };
}
