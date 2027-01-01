// The whiteboard: one sheet without edges for every PDF, in a panel that floats, stands beside the PDF, or fills the window. It is written
// on with the same pens, colours and settings as the PDF, and shares its undo. All of this is loaded only when it is first asked for.
import { app as shell } from '../platform.js';
import { el, gliding } from '../lib/dom.js';
import { icon } from './icons.js';
import { lens, mistWhile } from './lens.js';
import { ask, say, toggleMenu, closeMenu } from './floating.js';
import { settings } from '../settings.js';
import { run, command, keyOf } from '../shortcuts.js';
import { styleOf, formRow } from './pens.js';
import { chosenStrip } from './chosen.js';
import { CSS_PER_PT } from '../reader/viewport.js';
import { Notes, newId } from '../ink/notes.js';
import { Writer } from '../ink/writer.js';
import { Leveller } from '../ink/level.js';
import { join, isThing } from '../ink/shape.js';
import { PAPERS, isDark, formOf } from '../ink/paper.js';
import { Plane, ONE } from '../board/plane.js';
import { Things } from '../board/things.js';
import { inserter } from '../board/insert.js';
import { mapOf } from '../board/map.js';

const TOP = 56, SIDE = 8, STEP = 16;          // CSS pixels: below the top bar, beside the window's edge, and one press of an arrow key
const WIDE = 640, HIGH = 460, LEAST = [300, 220], SMALL = 240, PUT = 'Put on the board'; // the panel as it first comes, its smallest size, and its width when only the head is left
const ROOMY = 900;                            // a window narrower than this has no room for two things beside each other
const PICTURE = 24e6, SIDES = 14000;          // pixels in a picture of the board, and along its longer side
const phone = matchMedia('(max-width: 640px)'), coarse = matchMedia('(max-width: 640px), (pointer: coarse)');
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const snap = v => Math.round(v * devicePixelRatio) / devicePixelRatio; // whole device pixels, or paper and ink would blur

// A panel that looks like the real one and does nothing, for the graphics chip to get to know (see `warmUp` in main.js)
export function likeness() {
  const paper = el('canvas.paper', { width: WIDE, height: HIGH }), page = el('div.page.ready.endless', {}, paper, el('div.marks', {}, el('canvas', { width: 8, height: 8 }))), g = paper.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, WIDE, HIGH);
  const box = el('div.float.board.away', { inert: true, 'aria-hidden': 'true' }, el('div.head', {}, ...['plus', 'more', 'expand', 'close'].map(n => el('span.btn.small', {}, icon(n)))), el('div.sheet', {}, el('div.stage', {}, page)));
  Object.assign(box.style, { width: WIDE + 'px', height: 36 + HIGH + 'px', transform: 'translate(20px,80px)' }); box.style.setProperty('--head', '36px'); Object.assign(box.querySelector('.sheet').style, { width: '100%', height: HIGH + 'px' }); return box;
}

export function whiteboard({ store, saver, painter, hand, bar, past, button, desk, toPage, closed = () => {} }) {
  /* Parts */
  // Five signs, and the rest one press behind them: what can be put on it, where one is on it, and everything that is seldom asked for.
  const act = (name, sign, text, run) => el('button.btn.small', { type: 'button', 'data-board': name, 'data-tip': text, 'aria-label': text, onclick: run }, icon(sign));
  const menuOf = b => { b.setAttribute('aria-haspopup', 'menu'); b.setAttribute('aria-expanded', 'false'); return b; };
  const add = menuOf(act('add', 'plus', PUT, () => insert.placing ? put_(insert.placing) : toggleMenu(add, [formRow(run, bar.on && bar.tool === 'shape' ? settings.get('form') : null), 'line', { label: 'Text', key: keyOf('board-text'), run: () => put_('text') }, { label: 'Note', key: keyOf('board-note'), run: () => put_('note') }, { label: 'Picture', run: () => insert.choose() }], null, 'start')));
  const size = menuOf(el('button.btn.small.num.quiet.count', { type: 'button', 'data-board': 'zoom', 'data-tip': 'Zoom and places', onclick: () => toggleMenu(size, wayMenu(), null, true) }));
  const more = menuOf(act('more', 'more', 'More', () => toggleMenu(more, moreMenu(), null, true)));
  const less = act('small', 'back', 'Restore', minimize), full = act('large', 'expand', 'Expand', expand), shut = act('close', 'close', 'Close the whiteboard', () => close());
  const name = el('button.said', { type: 'button', dir: 'auto', 'data-board': 'name', onclick: () => own && naming() }, 'Whiteboard'), grab = el('button.move', { type: 'button', 'data-board': 'move', 'aria-label': 'Move the whiteboard. Use the arrow keys.' });
  // In a panel these are one strip. When the board has all of the window its paper reaches from edge to edge, and they are two panes that float on it.
  const front = el('div.lead', {}, name, add), tail = el('div.tail', {}, size, more, less, full, shut), head = el('div.head', {}, front, grab, tail);
  const stage = el('div.stage'), sheet = el('div.sheet', { tabIndex: 0, role: 'group', 'aria-label': 'Whiteboard. Arrow keys move it, Home shows all of it.' }, stage);
  const back = el('button.btn.float.found', { type: 'button', hidden: true, onclick: () => { const b = nearest(); if (b) view.fit(b, clamp(view.zoom, .35, 1.5), 90); } }, icon('left'), 'Back to my writing');
  const corner = el('button.corner.se', { type: 'button', 'data-board': 'size', 'aria-label': 'Resize the whiteboard. Use the arrow keys.' }); { const NS = 'http://www.w3.org/2000/svg', mark = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path'); mark.setAttribute('viewBox', '0 0 12 12'); mark.setAttribute('aria-hidden', 'true'); p.setAttribute('d', 'M10.500 3.500l-7 7M10.500 7.500l-3 3'); mark.append(p); corner.append(mark); }
  const box = el('section.float.board', { 'aria-label': 'Whiteboard', hidden: true }, head, sheet, back, ...['n', 'w', 'e', 's', 'nw', 'ne', 'sw'].map(c => el(`i.corner.${c}`)), corner);
  document.body.append(box);

  /* What it holds */
  let doc = null, title = '', kind = 'dots', marks = [], place = null, known = false, again = false;
  const histories = new Map(); let loading = null;
  let open = false, small = false, large = false, own = null, lent = false; // `own`: the shelf of the boards without a PDF, when this is one of them. Such a board has all of the window. `lent`: writing was turned on by opening the board, so closing it turns it off
  const named = () => own ? title : `${title.replace(/\.[^.]+$/, '')} whiteboard`;
  let clear = 0; // its head becomes glass once it stands: opening is work enough for the graphics chip
  const view = new Plane(sheet, stage), notes = new Notes(store, saver, painter); view.notes = notes;
  const things = new Things({ plane: view, load: id => store.call('getPicture', { id }) });
  // At 100 % a line is as thick on the board as it is on a PDF at its real size.
  const style = tool => { const s = styleOf(tool); return 'width' in s ? { ...s, width: s.width * CSS_PER_PT / ONE } : s; };
  /* What a press on the paper is for, heard before the pens hear it: moving the board, a thing that is put down, or writing, which is turned on by it */
  let space = false, tapped = null;
  sheet.addEventListener('pointerdown', e => {
    if (e.button === 1 || space && e.button === 0) { e.preventDefault(); e.stopImmediatePropagation(); insert.finish(); writer.finish(); return view.grab(e); }
    if (insert.press(e)) { if (!e.target.closest?.('.typing')) e.preventDefault(); return e.stopImmediatePropagation(); }
    if (e.button === 0 && twice(e)) { e.preventDefault(); return e.stopImmediatePropagation(); }
    if (!bar.on && e.button === 0 && (e.pointerType !== 'touch' || hand.draws)) write();
  }, true);
  sheet.addEventListener('mousedown', e => { if (e.button === 1) e.preventDefault(); }); // or the browser would begin to scroll by itself
  // Pressed twice, words can be changed, and a piece of the PDF leads to its page.
  function twice(e) {
    const was = tapped, at = tapped = { t: e.timeStamp, x: e.clientX, y: e.clientY }; if (bar.on && !['lasso', 'hand'].includes(bar.tool) || !was || at.t - was.t > 400 || Math.hypot(at.x - was.x, at.y - was.y) > 8) return false;
    view.hold(); const s = things.at(...view.pointOn(0, e.clientX, e.clientY)); if (!s) return false; tapped = null; if (s.text !== undefined) { requestAnimationFrame(() => insert.edit(s)); return true; } if (s.from !== undefined) { lead(s.from); return true; } return false;
  }
  // The wheel over the head never makes the whole app larger, and over what floats on the paper it is meant for the paper.
  box.addEventListener('wheel', e => { if (sheet.contains(e.target)) return; e.preventDefault(); if (!small && !head.contains(e.target)) sheet.dispatchEvent(new WheelEvent('wheel', e)); }, { passive: false });
  // The page is shown: a board that covers all of the PDF makes room for it.
  function lead(page) { if (filled()) { if (roomy()) { change(() => { large = false; at.side = true; settings.set('board', { ...at }); }); put(); past.tell(); } else if (!phone.matches || large) minimize(); } toPage(page); }
  const writer = new Writer({ desk: sheet, stage, viewport: view, notes, style, hand }), { lasso } = writer; lasso.likeness = (...a) => things.likeness(...a);
  const insert = inserter({ store, plane: view, notes, lasso, bar, sheet, stage, things, seen: () => open && !small && view.count, busy: () => lasso.busy || [...hand.writers].some(w => w.writing) });
  // Beside chosen things there is also what can be done only with them.
  const strip = chosenStrip({ lasso, desk: sheet, also: strokes => { const [s] = strokes; if (strokes.length !== 1 || !isThing(s)) return []; return [...(s.text !== undefined ? [['Change the words', 'pen', () => insert.edit(s)]] : []), ...(s.from !== undefined ? [[`Go to page ${s.from + 1}`, 'link', () => lead(s.from)]] : [])]; } });
  view.busy = () => writer.writing || lasso.any && lasso.busy; mistWhile(view); past.join(notes); bar.join({ writer, viewport: view, desk: sheet, style, chosen: strip }); new Leveller({ writer, notes, viewport: view, past });
  notes.addEventListener('unread', () => say('This whiteboard could not be read yet. Trying again.', { bad: true }));

  /* All that is on it. Reckoned anew only after something has changed. */
  let around; notes.addEventListener('changed', () => { around = undefined; seek(); }); notes.addEventListener('opened', () => { around = undefined; });
  const bounds = () => { if (around === undefined) { const p = notes.page(0); if (!p.loaded) return null; /* asked again when it is read */ around = [...p.strokes.values(), ...p.things.values()].reduce((b, s) => join(b, s.box), null); } return around; };
  view.all = () => { const b = bounds(); if (b) view.fit(b); else view.flyTo({ x: 0, y: 0, zoom: 1 }); };
  function nearest() { // what lies nearest to the window
    const [x, y] = view.middle, p = notes.page(0); let best = null, far = Infinity; for (const { box: [l, t, r, b] } of [...p.strokes.values(), ...p.things.values()]) { const d = Math.hypot(Math.max(l - x, 0, x - r), Math.max(t - y, 0, y - b)); if (d < far) { far = d; best = [l, t, r, b]; } } if (!best) return null;
    const [l, t, r, b] = best, wide = 500 / view.scale; for (const layer of ['mark', 'pen']) for (const s of p.near(layer, [l - wide / 2, t - wide / 3, r + wide / 2, b + wide / 3])) { const all = join(best, s.box); if (all[2] - all[0] < wide * 1.4 && all[3] - all[1] < wide) best = all; } return best;
  }
  // Somebody who has lost the way on an empty part of the board is brought back.
  let seeking = 0; function seek() { clearTimeout(seeking); seeking = setTimeout(() => { if (!view.count) return; const p = notes.page(0), b = p.loaded && bounds(), lost = !!b && !view.zooming && !(view.sees(b) && (['mark', 'pen'].some(l => p.near(l, view.window).length) || [...p.things.values()].some(s => view.sees(s.box)))); back.hidden = !lost; }, 200); }
  const map = mapOf({ plane: view, notes, painter, bounds }); box.append(map.box);
  view.addEventListener('moved', () => { tell(); savePlace(); if (!back.hidden) seek(); }); view.addEventListener('rest', () => { savePlace(); seek(); });
  const tell = () => { const now = `${Math.round(view.zoom * 100)}%`; if (size.textContent !== now) size.textContent = now; };

  async function load(id) {
    const request = loading = {}, current = () => doc === id && loading === request;
    for (let wait = 200; current(); wait = Math.min(5000, wait * 2)) {
      again = false;
      try {
        const unsaved = saver.facts(id), { about } = await store.call('board', { id }); if (!current()) return; if (again) continue; if (own && about.thrown) return own.deleted(about, about.thrown); Object.assign(about, unsaved); // such as a place marked while the disk refused
        kind = about.paper0 ?? 'dots'; marks = about.places ?? []; place = where(about.place); known = true; if (open) mount(); sweep(); return;
      } catch (e) {
        if (!current()) return; console.warn(`Whiteboard not read yet: ${e.message}`); say('The whiteboard could not be read yet. Trying again.', { bad: true }); await new Promise(r => setTimeout(r, wait));
      }
    }
  }
  // A place that was kept while the board had pages says which page it was.
  // On black paper all ink is seen lighter: here, and by the painter that draws the tiles.
  function tone() { const on = isDark(kind), p = notes.page(0); box.classList.toggle('dark', on); p.dark = on; if (toned === on) return; toned = on; painter.send('dark', { on }); } let toned = false;
  const where = p => !p ? null : p.zoom ? p : { x: 500, y: (p.page ?? 0) * 760 + 350, zoom: 1 };
  let swept = false; const sweep = () => { if (swept) return; swept = true; setTimeout(() => { if (Date.now() - (settings.get('swept') ?? 0) < 864e5) return; settings.set('swept', Date.now()); store.call('sweepBoards').then(() => store.call('sweepPictures')).catch(e => console.warn(e.message)); }, 20000); };
  function mount() {
    if (small || !known) return; tone(); view.open({ place, paper: kind }); things.attach(notes.page(0)); view.dispatchEvent(new Event('rest')); tell(); past.tell(); map.soon();
    const id = doc, p = notes.page(0);
    p.ready.then(() => {
      if (id !== doc || !view.count || p !== notes.page(0)) return;
      // While reading, another tab can still make the old steps unsafe to use.
      if (histories.has(id)) { past.restore(histories.get(id)); histories.delete(id); }
      seek(); map.soon();
      // A board that has no place yet shows what is on it.
      if (!place && !writer.writing) { const b = bounds(); if (b && !view.sees(b)) view.fit(b); }
    });
  }
  function unmount() { if (!view.count) return; insert.finish(); writer.finish(); lasso.clear(); place = view.place; savePlace.now(); things.detach(); view.clear(); back.hidden = true; map.away(); }
  const savePlace = (() => {
    let t = 0; const now = () => { clearTimeout(t); t = 0; if (!doc || !known) return; if (view.count) place = view.place; store.call('putDoc', { id: doc, place }).catch(e => console.warn('Whiteboard position not saved:', e.message)); };
    return Object.assign(() => { clearTimeout(t); t = setTimeout(now, 400); }, { now: () => { if (t) now(); } });
  })();

  // The name of a board without a file leads to the others: `own` is their shelf (board/shelf.js).
  async function naming() {
    if (name.getAttribute('aria-expanded') === 'true') return closeMenu(true); const shelf = own, me = { id: doc, name: title }, all = await shelf.list(); if (!open || own !== shelf || doc !== me.id) return;
    toggleMenu(name, [...all.slice(0, 12).map(b => ({ label: b.name, on: b.id === doc, run: () => { if (b.id !== doc) run('own-board', b.part); } })), 'line', { label: 'New whiteboard', run: () => run('new-board') }, { label: 'Rename', run: async () => { const id = doc, said = await shelf.rename(me); if (said && id === doc) called(said); } }, { label: 'Delete this whiteboard', run: () => shelf.drop(me) }], null, 'start');
  }
  const called = said => { title = said; document.title = said; shell.send('title', { name: said }); look(); };

  /* Paper, places, and the rest of the menus */
  const lay_ = k => { const other = isDark(k) !== isDark(kind); kind = k; settings.set('paper', k); saver.set(doc, { paper0: k }); if (!view.count) return; if (other) { change(() => {}); unmount(); mount(); } else view.paper(k); };
  const papers = () => { const night = isDark(kind), one = (dark, text) => el('button', { type: 'button', role: 'menuitemradio', tabIndex: -1, 'aria-checked': String(dark === night), onclick: () => { closeMenu(true); if (dark !== night) lay_(formOf(kind) + (dark ? '-dark' : '')); } }, text);
    return [el(`div.papers${night ? '.night' : ''}`, { role: 'group', 'aria-label': 'Paper' }, ...PAPERS.map(([k, label]) => el('button.leaf', { type: 'button', role: 'menuitemradio', 'aria-checked': String(k === formOf(kind)), tabIndex: -1, onclick: () => { closeMenu(true); lay_(k + (night ? '-dark' : '')); } }, el('i', { 'data-paper': k }), label))), el('div.it', { role: 'group', 'aria-label': 'Colour of the paper' }, el('span', {}, 'Paper'), el('span.seg', {}, one(false, 'White'), one(true, 'Black')))]; };
  // Finding one's way: nearer and further away without the menu closing, all of it, the places that were marked, and the map
  function wayMenu() {
    const step = (name, text, run, inside) => el('button.btn', { type: 'button', role: 'menuitem', tabIndex: -1, 'data-board': name, 'aria-label': text, onclick: run }, inside);
    return [el('div.steps', {}, step('out', 'Zoom out', () => view.step(-1), icon('minus')), step('real', 'Back to 100%', () => view.setZoom(1), '100%'), step('in', 'Zoom in', () => view.step(1), icon('plus'))), { label: 'Show everything', key: keyOf('board-all'), run: () => view.all() }, 'line', ...placeMenu(),
      !phone.matches && { label: at.map ? 'Hide the map' : 'Show the map', run: () => { at.map = !at.map; settings.set('board', { ...at }); map.show(at.map); } }];
  }
  function placeMenu() {
    const rows = marks.map(p => { const go = el('button.it', { type: 'button', role: 'menuitem', tabIndex: -1, onclick: () => { closeMenu(); sheet.focus({ preventScroll: true }); view.flyTo(p); } }, el('span', { dir: 'auto' }, p.name)), off = el('button.btn.small', { type: 'button', role: 'menuitem', tabIndex: -1, 'aria-label': `Take ${p.name} off the list`, onclick: () => { keepPlaces(marks.filter(q => q !== p)); row.remove(); } }, icon('close')), row = el('div.at', {}, go, off); return row; });
    return [...rows, { label: 'Mark this place', run: async () => { const id = doc, { x, y, zoom } = view.place, value = `Place ${marks.length + 1}`, name = await ask({ title: 'Mark this place', text: 'It is kept in the list of places, one press away.', field: { label: 'Name', value }, actions: [{ label: 'Cancel', value: null }, { label: 'Mark', main: true }] }); if (name?.trim() && id === doc) keepPlaces([...marks, { id: newId(), name: name.trim().slice(0, 80), x, y, zoom }]); } }];
  }
  const keepPlaces = list => { marks = list; saver.set(doc, { places: list }); };
  function moreMenu() {
    const some = !!bounds(), q = sided();
    return [...papers(), 'line', ...(phone.matches || own ? [] : [roomy() && { label: 'Beside the PDF', on: q || undefined, run: beside }, { label: 'Minimize', run: minimize }, 'line']), { label: 'Replay my writing', off: !notes.page(0).strokes.size, run: () => run('replay') }, ...(own ? [{ label: 'Save as PDF', key: 'Ctrl+S', off: !some, run: () => run('board-pdf') }] : []), { label: 'Save as a picture', off: !some, run: savePng }, 'line', { label: 'Clear the whiteboard', off: !some, run: clearAll }, ...(own ? ['line', { label: 'Open a file', key: keyOf('open-file'), run: () => run('open-file') }, { label: 'More tools', key: keyOf('tools'), run: () => run('tools') }, { label: 'Settings', run: () => run('settings') }] : [])];
  }
  // While something waits for its place, the button shows what it is, and pressing it takes that back.
  const put_ = what => { insert.place(what); held(); }; let shown = null;
  function held() { const k = insert.placing; if (k === shown) return; shown = k; add.classList.toggle('is-on', !!k); add.replaceChildren(icon(k ?? 'plus')); add.dataset.tip = k ? `Press where the ${k} should be` : PUT; add.setAttribute('aria-label', add.dataset.tip); }
  new MutationObserver(held).observe(sheet, { attributeFilter: ['class'] });
  async function clearAll() {
    insert.finish(); writer.finish(); lasso.clear(); const id = doc, p = notes.page(0); await p.ready; const n = p.strokes.size + p.things.size; if (n > 1 && await ask({ title: 'Clear the whole whiteboard?', text: `All that is on it goes, ${n} lines and things. Undo brings it back while this tab is open.`, actions: [{ label: 'Cancel', value: null }, { label: 'Clear', main: true, value: 'yes' }] }) !== 'yes' || id !== doc) return;
    const all = [...p.strokes.values(), ...p.things.values()]; if (all.length) notes.change(all, []);
  }

  /* Pictures of it. `shoot` makes one of any piece; saving takes all of it, as sharp as its size allows. */
  async function shoot(area, scale) {
    const p = notes.page(0), { doc } = notes, all = things.packed(area, scale); /* asked for at once: the board may be closed meanwhile */ await p.ready; const { transfer, ...more } = await all;
    if (notes.doc !== doc) { for (const b of transfer) b.close(); throw new Error('another PDF was opened meanwhile'); } p.hand(); // only now, for a board that is closed takes its ink back from the painter
    try { return await painter.call('png', { page: 0, kind, box: area, scale, one: ONE, ...more }, transfer); } finally { if (!p.sheets.size) p.rest(); }
  }
  async function savePng() {
    if (!view.count) return; insert.finish(); writer.finish(); const b = bounds(); if (!b) return; const wait = say('Preparing the picture', { stay: 0 }), [l, t, r, B] = b.map((v, i) => v + (i < 2 ? -40 : 40)), w = r - l, h = B - t, file = `${named()}.png`;
    try { const url = URL.createObjectURL(await shoot([l, t, r, B], Math.min(2, Math.sqrt(PICTURE / (w * h)), SIDES / Math.max(w, h)))); el('a', { href: url, download: file }).click(); setTimeout(() => URL.revokeObjectURL(url), 60000); }
    catch (e) { say(`The whiteboard could not be saved as a picture: ${e.message}`, { bad: true }); } finally { wait.remove(); }
  }

  /* Place and size. The place is kept as a share of the free room, so the panel stays on screen in any window. */
  const kept = settings.get('board') ?? {}, at = { x: 1, y: 1, moved: false, side: false, share: .5, map: true, ...kept, ...(kept.h ? {} : { w: WIDE, h: HIGH }) };
  let f = { x: 0, y: 0, w: 0, h: 0, head: 0 }; map.show(at.map); large = !!at.large; // as it was left
  function room() { // its lower edge is above the writing bar, until the panel is put somewhere by hand
    const r = innerWidth - (phone.matches ? SIDE : 16), q = bar.home(), over = q && q.up < innerHeight / 2 && (large || !at.moved && q.right > r - at.w);
    return { l: SIDE, t: TOP, r, b: innerHeight - (phone.matches ? 76 : over ? q.up + 8 : 20), head: snap(coarse.matches ? 44 : 36) };
  }
  // In a window too low for the smallest panel, such as a phone on its side, it takes all the room there is.
  const low = () => { const r = room(); return r.b - r.t - r.head < LEAST[1]; }, roomy = () => innerWidth >= ROOMY && !phone.matches, filled = () => !small && (large || own || low()), sided = () => !small && !filled() && at.side && roomy();
  function frame() {
    const r = room(), all = r.r - r.l, high = r.b - r.t, { head } = r; if (filled()) return { x: 0, y: 0, w: snap(innerWidth), h: snap(innerHeight), head: 0 };
    if (sided()) { const w = snap(innerWidth * clamp(at.share, .3, .7)); return { x: snap(innerWidth - w), y: r.t, w: snap(w - SIDE), h: snap(innerHeight - r.t - SIDE), head }; }
    const w = snap(phone.matches ? all : small ? SMALL : clamp(at.w, LEAST[0], Math.max(LEAST[0], all))), h = small ? head : snap(clamp(phone.matches ? innerHeight * .5 : at.h, LEAST[1] + head, high));
    return { x: snap(r.l + at.x * Math.max(0, all - w)), y: snap(r.t + at.y * Math.max(0, high - h)), w, h, head };
  }
  const shift = () => { box.style.transform = `translate(${f.x}px,${f.y}px)`; view.setOrigin(f.x, f.y + f.head); };
  // `ax` and `ay`: what of the board stays where it is, its left and upper edge (0), its middle, or the other edge (1)
  function lay(ax, ay) {
    shift(); box.style.width = f.w + 'px'; box.style.height = f.h + 'px'; if (small) return; const h = snap(f.h - f.head); sheet.style.width = f.w + 'px'; sheet.style.height = h + 'px'; view.resize(f.w, h, ax, ay);
  }
  function put(ax = .5, ay = .5) {
    if (!open) return; f = frame(); box.style.setProperty('--head', f.head + 'px'); look(); lay(ax, ay); full.disabled = filled() && !large && !own; aside(sided() ? innerWidth - f.x : 0); if (lasso.any) lasso.rest(); // what is shown beside chosen ink comes along
  }
  // The PDF gives way to a board that stands beside it.
  function aside(w) { if (w) document.body.style.setProperty('--beside', w + 'px'); document.body.classList.toggle('beside', !!w); }
  function remember() { const r = room(), x = r.r - r.l - f.w, y = r.b - r.t - f.h; if (x > 0) at.x = clamp((f.x - r.l) / x, 0, 1); if (y > 0) at.y = clamp((f.y - r.t) / y, 0, 1); settings.set('board', { ...at }); put(0, 0); }
  function moveTo(x, y) { at.moved = true; const r = room(); f.x = snap(clamp(x, r.l, Math.max(r.l, r.r - f.w))); f.y = snap(clamp(y, r.t, Math.max(r.t, r.b - f.h))); shift(); }
  // Pulled by an edge or a corner. The opposite one stays, and so does the board: more or less of it is seen.
  function sizeTo(from, [l, t, r, b]) {
    const q = room(); at.moved = true; if (l && f.w !== from.w - l) { const w = snap(clamp(from.w - l, LEAST[0], from.x + from.w - q.l)); f.x = from.x + from.w - w; f.w = w; } if (r) f.w = snap(clamp(from.w + r, LEAST[0], q.r - from.x));
    if (t) { const h = snap(clamp(from.h - t, LEAST[1] + f.head, from.y + from.h - q.t)); f.y = from.y + from.h - h; f.h = h; } if (b) f.h = snap(clamp(from.h + b, LEAST[1] + f.head, Math.max(q.b, from.y + from.h) - from.y)); lay(l ? 1 : 0, t ? 1 : 0);
  }
  const sized = () => { at.w = f.w; at.h = f.h; remember(); };

  let drag = null; // the panel under the hand: moved by its head, or pulled by an edge
  const follow = (e, what, run, end) => { if (e.button || drag) return; e.preventDefault(); insert.finish(); writer.finish(); strip.away(); const el = e.currentTarget; drag = { id: e.pointerId, el, run, end, x: e.clientX, y: e.clientY }; el.setPointerCapture(e.pointerId); box.classList.add(what); drag.still = gliding(box); };
  const pulled = e => { const d = drag; if (!d || d.id !== e.pointerId) return; d.nx = e.clientX; d.ny = e.clientY; d.frame ||= requestAnimationFrame(() => { d.frame = 0; if (drag === d) d.run(d.nx - d.x, d.ny - d.y); }); };
  const dropped = e => { const d = drag; if (!d || d.id !== e.pointerId) return; cancelAnimationFrame(d.frame); drag = null; d.still(); box.classList.remove('dragged', 'pulled'); if (d.nx !== undefined) { d.run(d.nx - d.x, d.ny - d.y); d.end(); } else if (lasso.any) lasso.rest(); };
  for (const e of [head, ...box.querySelectorAll('.corner')]) { e.addEventListener('pointermove', pulled); for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) e.addEventListener(t, dropped); }
  head.addEventListener('pointerdown', e => {
    if (filled() || e.target.closest('button:not(.move)')) return; const { x, y } = f; if (!sided()) return follow(e, 'dragged', (dx, dy) => moveTo(x + dx, y + dy), remember);
    let left = x; follow(e, 'dragged', (dx, dy) => { // pulled away from the PDF's side it floats again
      if (at.side) { if (Math.hypot(dx, dy) < 24) return; at.side = false; aside(0); f = { ...f, w: snap(clamp(at.w, LEAST[0], room().r - SIDE)), h: snap(clamp(at.h, LEAST[1] + f.head, room().b - TOP)) }; look(); lay(.5, 0); left = Math.max(x, e.clientX - f.w / 2); } moveTo(left + dx, y + dy);
    }, () => { if (!at.side) remember(); });
  });
  for (const c of box.querySelectorAll('.corner')) c.addEventListener('pointerdown', e => {
    const from = { ...f }, n = c.matches('.nw, .n, .ne'), s = c.matches('.sw, .s, .se'), w = c.matches('.nw, .w, .sw'), o = c.matches('.ne, .e, .se');
    if (sided()) { if (!w) return; return follow(e, 'pulled', dx => { const x = clamp(from.x + dx, innerWidth * .3, innerWidth * .7); f.x = snap(x); f.w = snap(innerWidth - x - SIDE); lay(1, 0); }, () => { at.share = 1 - f.x / innerWidth; settings.set('board', { ...at }); put(1, 0); }); }
    follow(e, 'pulled', (dx, dy) => sizeTo(from, [w ? dx : 0, n ? dy : 0, o ? dx : 0, s ? dy : 0]), sized);
  });
  const arrow = e => ({ ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] })[e.key];
  grab.addEventListener('keydown', e => { const d = arrow(e); if (!d || filled() || sided()) return; e.preventDefault(); moveTo(f.x + d[0], f.y + d[1]); remember(); });
  corner.addEventListener('keydown', e => { const d = arrow(e); if (!d || sided()) return; e.preventDefault(); sizeTo({ ...f }, [0, 0, ...d]); sized(); });
  addEventListener('resize', () => { put(); past.tell(); }); addEventListener('pagehide', () => { insert.finish(); savePlace.now(); }); document.addEventListener('visibilitychange', () => { if (document.hidden) { insert.finish(); savePlace.now(); } });

  /* Keys on the paper */
  sheet.addEventListener('keydown', e => {
    if (e.target !== sheet || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return; const [w, h] = view.size, by = { ArrowLeft: [-80, 0], ArrowRight: [80, 0], ArrowUp: [0, -80], ArrowDown: [0, 80], PageUp: [0, -.85 * h], PageDown: [0, .85 * h] }[e.key];
    if (e.key === ' ') { e.preventDefault(); if (!space) { space = true; sheet.classList.add('hold'); } return; } if (e.key === 'Escape' && insert.cancel()) return e.preventDefault();
    if (e.key === 'Home') { e.preventDefault(); return view.all(); } if (!by || lasso.any) return; e.preventDefault(); if (e.repeat && !by[1] === !by[0]) return; const far = e.shiftKey ? 3 : 1; view.glide(by[0] * far, by[1] * far);
  });
  const unhold = () => { space = false; sheet.classList.remove('hold'); }; addEventListener('keyup', e => { if (e.key === ' ') unhold(); }); addEventListener('blur', unhold);
  const seen = () => open && !small && !box.hidden && !document.body.classList.contains('presenting'); command('board-all', () => view.all(), 'A', seen); command('board-text', () => put_('text'), 'X', seen); command('board-note', () => put_('note'), 'N', seen); command('board-save', savePng);

  /* Pictures and words from outside */
  document.addEventListener('paste', e => { if (!seen() || !view.count || !box.getClientRects().length || e.defaultPrevented || document.querySelector('dialog[open]') || e.target.closest?.('input, textarea')) return; if (e.clipboardData.types.includes('application/x-readpdf-ink')) return; /* ink that was copied: more/clip.js puts it down */ if (insert.paste(e.clipboardData)) e.preventDefault(); });
  const carried = e => [...e.dataTransfer?.items ?? []].filter(i => i.kind === 'file' && i.type.startsWith('image/')).length;
  box.addEventListener('dragover', e => { if (!carried(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; document.body.classList.add('dropping-here'); }); for (const t of ['dragleave', 'drop']) box.addEventListener(t, () => document.body.classList.remove('dropping-here'));
  box.addEventListener('drop', e => { const all = [...e.dataTransfer?.files ?? []].filter(f => f.type.startsWith('image/')); if (!all.length || small) return; e.preventDefault(); insert.pictures(all, view.pointOn(0, e.clientX, e.clientY)); });

  /* Small, large, beside, open and closed */
  let panes = false; document.addEventListener('fullscreenchange', () => { if (open) look(); });
  function look() {
    box.classList.toggle('small', small); box.classList.toggle('large', filled()); box.classList.toggle('sided', sided());
    const mark = (b, sign, text) => { b.replaceChildren(icon(sign)); b.dataset.tip = text; b.setAttribute('aria-label', text); };
    { const whole = own ? !!document.fullscreenElement : large && !small; mark(full, whole ? 'shrink' : 'expand', own ? whole ? 'Leave full screen' : 'Full screen' : whole ? 'Back to a small panel' : 'Expand'); }
    name.textContent = own ? title : filled() ? title.replace(/\.[^.]+$/, '') : 'Whiteboard'; name.inert = !own; /* only a name, then, and the head can be taken by it */ if (own) { name.setAttribute('aria-haspopup', 'menu'); name.dataset.tip = 'All whiteboards'; } else { name.removeAttribute('aria-haspopup'); delete name.dataset.tip; } if (filled() && !panes) { panes = true; lens(front, tail); }
  }
  function change(how) { closeMenu(); if (view.count) { insert.finish(); writer.finish(); lasso.clear(); view.hold(); } how(); }
  function minimize() { change(() => { small = !small; if (small) unmount(); }); put(); if (!small) mount(); past.tell(); refocus(); }
  const refocus = () => { if (box.contains(document.activeElement) && document.activeElement.getClientRects().length) return; (small ? less : sheet).focus({ preventScroll: true }); }; // the button that was pressed may be gone
  function expand() { if (own) return run('full-screen'); const was = small; change(() => { if (small) { small = false; large = true; } else large = !large; at.large = large; settings.set('board', { ...at }); }); put(); if (was) mount(); past.tell(); }
  function beside() { const was = small; change(() => { const on = !sided(); small = large = at.large = false; at.side = on; settings.set('board', { ...at }); }); put(); if (was) mount(); past.tell(); refocus(); }
  function write() { lent = true; bar.use(bar.tool === 'hand' || bar.tool === 'cover' ? 'pen' : null, true); }
  function show() {
    open = true; button.classList.add('is-on'); button.setAttribute('aria-pressed', 'true');
    if (bar.on) return appear(); write(); requestAnimationFrame(() => setTimeout(appear)); // the writing bar first, the panel in the frame after it: together they would hold up the page
  }
  function appear() {
    if (!open || !box.hidden) return; box.hidden = false; clearTimeout(clear); clear = setTimeout(() => box.classList.add('clear'), 450); put(); if (known) mount(); else load(doc); sheet.focus({ preventScroll: true }); past.tell();
  }
  function close(focus = true) {
    if (!open) return; const pen = insert.before; /* what was in the hand before a thing was put down and chosen */ closeMenu(); unmount(); open = false; box.hidden = true; aside(0); clearTimeout(clear); box.classList.remove('clear'); button.classList.remove('is-on'); button.setAttribute('aria-pressed', 'false');
    if (lent && bar.on) bar.use(pen, false); lent = false; if (focus) desk.focus({ preventScroll: true }); past.tell();
    if (own) {
      loading = null; const steps = past.save(notes); if (steps) histories.set(doc, steps);
      if (histories.size > 8) histories.delete(histories.keys().next().value); closed(focus);
    }
  }
  // Open and ready, for what is put on it from the PDF
  async function ready() { const id = doc; if (!open) show(); if (small) minimize(); for (let i = 0; i < 200 && id === doc && !(view.count && notes.page(0).loaded); i++) await new Promise(r => setTimeout(r, 25)); return id === doc && !!view.count; } // not on the board of another PDF that was opened meanwhile

  return {
    writer, lasso, notes, view, things, put, close, show() { if (!open) show(); }, get name() { return named(); }, toggle: () => open ? close() : show(), stay() { lent = false; }, // from now on writing is not the board's to turn off
    sheet, get id() { return doc; }, get kind() { return kind; }, get dark() { return isDark(kind); }, get seen() { return seen(); }, /* nothing to speak of is seen of the PDF */ get covers() { return seen() && filled(); }, get active() { return seen() && box.contains(document.activeElement); }, finish: () => insert.finish(),
    // The whiteboard of another PDF. It stays closed until it is asked for.
    use(id, name, alone = null) { if (id === doc && !alone) { title = name; return; } close(false); savePlace.now(); title = name; own = alone; if (own) small = false; doc = id; known = false; kind = 'dots'; marks = []; place = null; notes.open(id); },
    forget(ids) { for (const id of ids) histories.delete(id); },
    reveal: (page, area) => view.reveal(page, area), shoot,
    // A piece of the PDF, or words from it, that remember their page
    async take(blob, more) { if (await ready()) return insert.picture(blob, more); }, async quote(text, from) { if (await ready()) insert.quote(text, from); },
    // Another tab changed this whiteboard.
    absorb({ doc: id, puts, dels, set }) {
      const changed = puts.length || dels.length; if (changed) histories.delete(id);
      if (id !== doc || own && !open) return;
      if (changed) notes.absorb({ puts, dels });
      if (!known) { if (set) again = true; return; }
      if (set?.paper0 && !saver.holds(doc, 'set', 'paper0')) { const other = isDark(kind) !== isDark(set.paper0); kind = set.paper0; if (!view.count) { /* it is shown when the board is opened */ } else if (other) { change(() => {}); unmount(); mount(); } else view.paper(kind); } if (set?.places && !saver.holds(doc, 'set', 'places')) marks = set.places;
    },
  };
}
