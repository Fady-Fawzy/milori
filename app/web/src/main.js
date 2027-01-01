import { $, el } from './lib/dom.js';
import { connect } from './lib/rpc.js';
import { icon } from './ui/icons.js';
import { ask, say, toggleMenu } from './ui/floating.js';
import { settings, applyTheme, lookNow } from './settings.js';
import { command, run, keyOf } from './shortcuts.js';
import { download, parseAddress, watchDrops, OpenError } from './open.js';
import { Viewport, CSS_PER_PT } from './reader/viewport.js';
import { watchSelection } from './reader/selection.js';
import { printPage } from './reader/print.js';
import { Notes, newId } from './ink/notes.js';
import { History } from './ink/history.js';
import { linesOf } from './reader/marked-text.js';
import { join } from './ink/shape.js';
import { Saver } from './ink/saver.js';
import { Writer, Hand } from './ink/writer.js';
import { Leveller } from './ink/level.js';
import { rehearse } from './ink/neat.js';
import { writingBar, styleOf } from './ui/pens.js';
import { chosenStrip } from './ui/chosen.js';
import { finder } from './ui/find.js';
import { home } from './ui/home.js';
import { kindOf, toPdf } from './files/index.js';
import { coverer } from './ui/covers.js';
import { quiz } from './ui/quiz.js';
import { carrier, isNotes } from './ui/carry.js';
import { copies } from './ui/copies.js';
import { rescue } from './ink/rescue.js';
import { source, likeness } from './ink/pieces.js';
import { onPages } from './ui/onpage.js';
import { withInk as printed } from './reader/print.js';
import { kit } from './ui/kit.js';
import { app as shell, PAGE, here, left, begin, treasure, options, pick, dropped, ashore, landed, openPath, going, searchAll, calls, SCREEN } from './platform.js';
import { overScreen } from './ui/screen.js';
import { replayer } from './ui/replay.js';
import { lens, mistWhile } from './ui/lens.js';

if (top !== self) throw new Error('Milori does not run inside other pages');

/* Workers start at once, so they are warm by the time a file is chosen */
const tab = crypto.randomUUID();
const store = connect(new Worker('src/store/store-worker.js', { type: 'module', name: tab }));
const host = connect(new Worker('src/reader/pdf-host.js', { type: 'module' }), {
  async password({ wrong }) {
    return ask({
      title: 'This PDF needs a password', text: 'The password is used on this device and is not saved.',
      field: { type: 'password', label: 'Password' }, error: wrong ? 'That password does not open this file. Check capital letters and try again.' : null,
      actions: [{ label: 'Cancel', value: null }, { label: 'Open', main: true }],
    }).then(p => p ?? null);
  },
});

const body = document.body, desk = $('#desk');
for (const b of document.querySelectorAll('[data-icon]')) b.prepend(icon(b.dataset.icon));
applyTheme(); lens(...document.querySelectorAll('.top > div:not(.progress)'));
const root = document.documentElement;
const barHeight = () => root.classList.contains('shared') ? 0 : Math.round(48 * devicePixelRatio) / devicePixelRatio, snapBar = () => root.style.setProperty('--bar', barHeight() + 'px');
snapBar(); addEventListener('resize', snapBar);

const viewport = new Viewport(desk, $('#stage'), { fits: SCREEN });
let doc = null, turn = 0, stopDownload = null;

/* Ink */
const newPainter = () => connect(new Worker('src/ink/painter.js', { type: 'module' }));
const saver = new Saver(store), notes = new Notes(store, saver, newPainter()), hand = new Hand();
const writer = new Writer({ desk, stage: $('#stage'), viewport, notes, style: styleOf, hand }), { lasso } = writer;
source.load = id => store.call('getPicture', { id }); lasso.likeness = (...a) => likeness(viewport, ...a); let onpage = null;
let board = null, making = null; // made when it is first asked for, and its parts are loaded no sooner than that
const theBoard = () => making ??= import('./ui/board.js').then(m => board = m.whiteboard({ store, saver, painter: newPainter(), hand, bar, past, desk, button: $('#board'), toPage: n => jump(n), closed: ownGone })).catch(e => { making = null; console.error(e); say('The whiteboard could not be loaded. Load this page again.', { bad: true }); return null; });
const boardNow = async () => { const b = await theBoard(); if (b && doc) b.use(boardOf(doc), doc.name); return doc && b; };
const past = new History(n => n === notes ? !board?.covers : !!board?.seen), bar = writingBar({ past, back: () => back() });
past.addEventListener('changed', () => { if (board?.covers && lasso.any) lasso.clear(); }); // a board that covers the PDF: nothing is chosen where it is not seen
past.join(notes); bar.join({ writer, viewport, desk, style: styleOf, chosen: chosenStrip({ lasso, desk, also: strokes => onpage?.offers(strokes) ?? [] }) }); new Leveller({ writer, notes, viewport, past });
const finish = () => { onpage?.finish(); board?.finish(); for (const w of hand.writers) w.finish(); };
writer.addEventListener('start', () => board?.stay()); // writing on the PDF too, so closing the board does not end it
const covers = coverer({ desk, viewport, notes, saver, bar, hand });
// Highlighting selected words lays one line of ink on each line of text, in the highlighter's own colour.
const selection = watchSelection(desk, range => {
  const { color, opacity } = styleOf('highlighter');
  notes.change([], linesOf(range, viewport).map(l => ({ id: newId(), page: l.page, tool: 'highlighter', color, width: l.width, opacity, z: notes.page(l.page).newZ(), pts: new Float32Array(l.pts) })));
}, covers.words, async (words, page) => (await boardNow())?.quote(words, page), () => !viewport.fetching);
const find = finder({ viewport, desk, button: $('#find'), pdf: () => doc.pdf });
hand.seen = !!settings.get('penSeen'); hand.draws = settings.get('fingerDraws') ?? !hand.seen;
// The first time a pen writes here, fingers stop drawing and move the page instead.
hand.addEventListener('pen', () => { settings.set('penSeen', true); if (settings.get('fingerDraws') === undefined) hand.draws = false; });
viewport.notes = notes;

let unsaved = null; // the message that some ink has not reached the disk
saver.addEventListener('failed', () => {
  const n = saver.waiting, text = `${saver.error?.name === 'QuotaExceededError' ? 'The disk is full. ' : ''}${n === 1 ? '1 change is' : `${n} changes are`} not saved yet. ${saver.error?.name === 'Stalled' ? 'Keep this tab open.' : 'Trying again.'}`;
  if (unsaved?.isConnected) $('.grow', unsaved).textContent = text; else unsaved = say(text, { action: 'Save now', run: () => saver.now(), stay: 0, bad: true });
});
saver.addEventListener('recovered', () => { unsaved?.remove(); say('Everything is saved'); });
notes.addEventListener('unread', () => say('The notes of this page could not be read yet. Trying again.', { bad: true }));
addEventListener('beforeunload', e => { finish(); if (saver.waiting) { saver.now(); e.preventDefault(); } });
new BroadcastChannel('readpdf-ink').onmessage = async ({ data }) => {
  if (data.tab === tab) { if (data.thrown === 0 && data.puts) start.show(); return; }
  if (data.again) return renew(data.again);
  if (data.puts || data.dels) { if (data.doc === notes.doc) notes.absorb(data); else board?.absorb(data); }
  if (data.thrown && alone === data.doc) {
    const own = await shelfNow(), d = await store.call('getDoc', { id: data.doc });
    if (alone === data.doc && d?.thrown === data.thrown) own.deleted(d, data.thrown);
  } else if (data.thrown !== undefined) start.show();
};

/* Opening */
function progress(v) { const p = $('#progress'); p.hidden = v === false; if (v === false) return; p.classList.toggle('unknown', v === null); p.style.setProperty('--done', v ?? 1); if (v === null) p.removeAttribute('aria-valuenow'); else p.setAttribute('aria-valuenow', Math.round(v * 100)); }

// Anything but a PDF is made into one first. The PDF is what is kept, under the sum of its own bytes, and what it was made from is
// remembered, so that the same file opens the same PDF again, with all that was written on it.
async function asPdf(file, mine) {
  const kind = await kindOf(file.blob, file.name).catch(e => { throw new OpenError(e.title ?? 'This file cannot be read', e.message, true); }); if (kind === 'pdf') return file.blob;
  const from = await sumOf(file.blob), had = await store.call('madeFrom', { from }).catch(() => null); if (had) { file.id = had.id; if (had.other) file.tell = ['There are other notes on this file, from another device.', { action: 'Open them', run: () => openKept(had.other), stay: 12000 }]; } if (had?.blob) return had.blob; if (mine !== turn) return null;
  try { const pdf = await toPdf(kind, file.blob, file.name, v => { if (mine !== turn) throw new Error('Something else is being opened'); if (body.classList.contains('busy')) progress(v); }); file.from = from; return pdf; }
  catch (e) { if (mine !== turn) return null; console.warn(e); if (/too many dots/.test(e.message)) throw new OpenError('This picture is too large', `${file.name} has more dots than Milori can hold at once. Save a smaller copy of it and open that.`, true); throw new OpenError('This file could not be opened', `${file.name} may be damaged, or it has something in it that Milori does not know. Saving it as a PDF and opening that works in any case.`, true); }
}
const sumOf = async blob => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].map(v => v.toString(16).padStart(2, '0')).join('');

// "#page=5" or "#zoom=150" at the end of an address says where to begin. Once: a tab that is loaded again comes back to where the reading stopped.
function aimed(saved, { aim, url }) {
  if (!aim || history.state?.seen === url) return saved; const said = new URLSearchParams(url.split('#')[1]), page = Math.floor(+said.get('page')), zoom = parseFloat(said.get('zoom'));
  return page > 0 || zoom > 0 ? { ...saved, place: { ...saved?.place, ...(page > 0 && { page: page - 1, y: 0, x: 0 }), ...(zoom > 0 && { mode: zoom / 100 }) } } : saved;
}
const boardOf = ({ id }) => `whiteboard:${id}`; // its ink is kept beside that of the PDF, under this name

/* Whiteboards by themselves, without a file. They are boards like all others, kept under names of their own (board/shelf.js), and each has
   an address of its own, so that loading the tab again brings it back. With a PDF open they come in another tab. `alone` is the one that is shown. */
let alone = null, stand = null; const called = name => { shell.send('title', { name }); document.title = name; $('#name').textContent = name; };
const shelfNow = () => stand ??= import('./board/shelf.js').then(m => Object.assign(m.shelf({ store, painter: newPainter, open: ownBoard, changed: () => start.show(), gone: b => { shell.send('board-gone', { id: b.id }); if (alone === b.id) board.close(); } }), m)).catch(e => { stand = null; throw e; });
const elsewhere = part => { if (!alone && !doc && mine && (mine[1] ?? '') === part) return false; shell.send('own-board', { part }); return true; };
async function ownBoard(part) {
  // With a PDF this goes to another tab. Here only the last request may take the window.
  const mine = doc ? turn : ++turn;
  if (!doc) { ++asked; stopDownload?.abort(); body.classList.remove('busy'); progress(false); }
  try {
    const own = await shelfNow(); if (mine !== turn) return;
    if (part === undefined) part = (await own.list())[0]?.part;
    if (mine !== turn) return; if (part == null) part = await own.create();
    if (mine !== turn || elsewhere(part)) return;
    const id = own.idOf(part); if (alone === id) return;
    const [b, kept] = await Promise.all([theBoard(), store.call('getDoc', { id })]); if (mine !== turn || !b) return;
    if (kept?.thrown) {
      const yes = await ask({ title: 'This whiteboard was deleted. Bring it back?', actions: [{ label: 'Cancel' }, { label: 'Bring back', value: 'yes', main: true }] });
      if (mine !== turn || yes !== 'yes' || !await own.restore(id, kept.thrown) || mine !== turn) return;
    }
    const name = kept?.name || own.FIRST;
    const live = await store.call('putDoc', { id, opened: Date.now(), ...(!kept?.name && { name }) }); if (mine !== turn) return;
    // A bare address belongs to the original board if it exists, even if it had only ink.
    if (!live) { if (!part && !kept) return ownBoard(); return void say('This whiteboard is gone'); }
    b.use(id, name, own); alone = id; root.classList.add('alone'); called(name); history.replaceState({}, '', `${PAGE}?board${part ? `=${part}` : ''}`); here(); b.show();
  } catch (e) { if (mine === turn) { console.warn(e.message); say('The whiteboard could not be opened. Try again.', { bad: true }); } }
  finally { if (mine === turn && !alone && !doc && location.search.startsWith('?board')) shell.send('key', { key: 'W', ctrl: true, shift: false }); else if (mine === turn && !alone && !doc) { root.classList.remove('alone'); history.replaceState({}, '', PAGE); here(); start.show(); } }
}
// It was closed, or a PDF is about to take its place.
function ownGone(left = true) {
  if (!alone) return; if (left) return void shell.send('key', { key: 'W', ctrl: true, shift: false }); alone = null; root.classList.remove('alone'); if (!left) return; if (bar.on) bar.use(null, false);
  called('Milori'); history.replaceState({}, '', PAGE); here(); start.show(); $('#own')?.focus({ preventScroll: true });
}
async function open(getFile) {
  const mine = ++turn;
  stopDownload?.abort(); savePlace.now();
  const slow = setTimeout(() => { if (mine !== turn) return; body.classList.add('busy'); progress(null); }, 120);
  try {
    const file = await getFile();
    if (!file || mine !== turn) return;
    if (!file.blob.size) throw new OpenError('This file is empty', `${file.name} has nothing in it. Download it again, or choose another file.`, true);
    performance.mark('open');
    const made = await asPdf(file, mine); if (!made || mine !== turn) return; file.blob = made; if (!file.url && !SCREEN) { await landed(made, file.name); return; }
    const info = await host.call('open', { blob: file.blob }).catch(e => {
      if (e.name === 'NoPages') throw new OpenError('This PDF has no pages', `There is nothing in ${file.name} to show. Choose another file.`, true);
      if (!/InvalidPDF|MissingPDF|FormatError|UnknownError/.test(e.name)) throw e;
      throw new OpenError('This file is not a readable PDF', file.url && file.blob.type === 'text/html' ? 'The website sent a web page instead of the file. It may want you to sign in first: sign in there, then open the link again.' : `${file.name} may be damaged or only partly downloaded. Download it again, or choose another file.`, true);
    });
    if (file.id && file.id !== info.id && file.from && await store.call('inked', { id: file.id, board: false }).catch(() => false)) file.tell = ['This file was laid out anew, because its copy was gone. What you wrote on it may stand in other places.', { stay: 12000 }];
    if (file.id) info.id = file.id; // a PDF that was made anew by a later version can have other bytes; what was written on it is found all the same
    const pdf = { call: (name, args) => host.call(name, { ...args, doc: info.doc }), send: (name, args) => host.send(name, { ...args, doc: info.doc }) };
    if (mine !== turn) return pdf.send('close');
    const saved = aimed(await store.call('getDoc', { id: info.id }).catch(() => null), file);
    if (mine !== turn) return pdf.send('close');
    const at = Math.min(info.count - 1, Math.max(0, Math.floor(saved?.place?.page) || 0)), own = at ? await pdf.call('sizes', { from: at, to: at + 1 }).catch(() => null) : null; // the place is a share of that page
    if (mine !== turn) return pdf.send('close');
    pdf.read = store.call('words', { doc: info.id }).then(async pages => { if (pages.length) await pdf.call('words', { pages }); return pages; }).catch(e => { console.warn('The words that were read could not be brought back:', e.message); return []; }); // whoever looks for words waits for these
    if (file.from) store.call('putDoc', { id: info.id, from: file.from }).catch(e => console.warn(e.message)); finish(); notes.open(info.id); board?.use(boardOf(info), file.name); alone = null; root.classList.remove('alone');
    const old = doc;
    doc = { ...info, pdf, name: file.name, blob: file.blob, url: file.url };
    body.classList.remove('empty'); document.title = file.name; $('#name').textContent = file.name;
    $('#count').textContent = `/ ${info.count}`; $('#page').style.width = `${Math.max(2, String(info.count).length) + 3}ch`;
    history.replaceState({ seen: file.url, id: info.id }, '', `${PAGE}?${file.url ? `src=${file.url}` : `doc=${info.id}`}`); here(); // loading this tab again brings the same PDF back
    viewport.addEventListener('drawn', () => requestAnimationFrame(() => requestAnimationFrame(() => { performance.mark('first-page'); { const its = doc; extra().then(() => { if (its === doc) app.events.dispatchEvent(new CustomEvent('opened', { detail: its })); }); } const back = before; resume(); if (file.tell) say(...file.tell); else if (!back) remind(mine); if (file.link) older(mine); keep(); readSizes(mine); setTimeout(warmUp, 1000); })), { once: true });
    viewport.own = own; const goal = await going(); viewport.open({ file: pdf, count: info.count, size: info.size, place: goal ? { ...saved?.place, page: goal.page, y: 0 } : saved?.place }); if (goal) viewport.addEventListener('drawn', () => setTimeout(() => { find.open(goal.words); readHit(goal); }), { once: true });
    old?.pdf.send('close'); find.renew();
    showPage(); showZoom(); if (!find.on) desk.focus({ preventScroll: true });
  } catch (e) {
    if (mine !== turn || e.name === 'Cancelled' || e.name === 'AbortError') return;
    progress(false);
    if (!(e instanceof OpenError)) console.error(e);
    const again = await ask({ title: e.title ?? 'The file could not be opened', text: e.title ? e.message : `The browser reported: ${e.message}`, actions: [{ label: 'Close' }, ...(e.local ? [{ label: 'Choose a file', main: true, value: 'file' }] : [])] });
    if (again) pick();
  } finally {
    clearTimeout(slow);
    if (mine === turn) { body.classList.remove('busy'); progress(false); if (!doc && location.search.startsWith('?src')) shell.send('key', { key: 'W', ctrl: true, shift: false }); else if (!doc) { body.classList.add('empty'); start.show(); } }
  }
}
// What is to be asked again today is offered when the PDF is opened, not when its tab is only loaded again.
async function remind(mine) { const n = await store.call('due', { id: doc.id }).catch(() => 0); if (n && mine === turn && !test.on) say(`${n} ${n === 1 ? 'cover is' : 'covers are'} to be reviewed`, { action: 'Test yourself', run: () => run('test'), stay: 9000 }); }
// Writing and the whiteboard are as they were, too.
let before = null; try { before = JSON.parse(sessionStorage.getItem('was')); sessionStorage.removeItem('was'); } catch {}
addEventListener('pagehide', () => { if (doc) sessionStorage.setItem('was', JSON.stringify({ id: doc.id, write: bar.on, board: !!board?.seen })); });
function resume() { const was = before; before = null; if (was?.id !== doc.id) return; if (was.board) run('board'); else if (was.write) bar.use(null, true); }
addEventListener('pagehide', left); addEventListener('pageshow', here); document.addEventListener('visibilitychange', () => { if (!document.hidden) here(); });
function keep() { if (SCREEN) return; treasure(); const { id, blob, name, url, count: pages } = doc; store.call('putDoc', { id, name, url, pages, opened: Date.now() }).catch(e => console.warn('No copy kept of this PDF:', e.message)); }
// Each time sizes come in, the column is laid out anew, and that ends a stroke and a zoom. So those around the page in sight come first, and all others together, and only while the hand is still.
async function readSizes(mine) {
  const size = 50, near = Math.floor(viewport.page / size) * size, have = [], calm = async () => { while (mine === turn && (writer.writing || lasso.any && lasso.busy || viewport.zooming)) await new Promise(r => setTimeout(r, 60)); return mine === turn; };
  const show = async () => { if (have.length && await calm()) viewport.setSizes(have.splice(0)); };
  for (const i of [near, ...Array.from({ length: Math.ceil(doc.count / size) }, (_, k) => k * size).filter(i => i !== near)]) {
    const sizes = await doc.pdf.call('sizes', { from: i, to: Math.min(doc.count, i + size) }).catch(() => null); if (mine !== turn) return; if (!sizes) continue;
    have.push([i, sizes]); if (have.some(([i]) => viewport.last >= i - 1 && viewport.first <= i + size)) await show();
  }
  await show();
}
// The same address can give another file today. The one that was written on is then a press away.
async function older(mine) { const { id, url } = doc, was = await store.call('earlier', { url, not: id }).catch(() => null); if (was && mine === turn) say('You wrote on an earlier version of this file.', { action: 'Open that one', run: () => openKept(was), stay: 12000 }); }
let asked = 0; const openFile = async f => { const mine = ++asked; if (await isNotes(f).catch(() => false)) carry.bring(f); else if (mine === asked) open(() => ({ blob: f, name: f.name })); };
// `again`: the tab is only loaded once more. Then it is the PDF that was there that counts, if something is written on it, and not what the address gives by now.
const openAddress = (url, again = false) => open(async () => {
  stopDownload = new AbortController();
  const { signal } = stopDownload, was = again && history.state?.id, here = was && await store.call('getFile', { id: was }).catch(() => null), copy = here || await store.call('getFile', { url }).catch(() => null), kept = (...tell) => ({ ...copy, url, aim: true, tell }); let f;
  try { f = await download(url, progress, signal, !!copy); } catch (e) { if (!copy || signal.aborted) throw e; return kept('This is the copy kept on this device. The address could not be reached.'); }
  if (!f) return null; const now = { ...f, url, aim: true };
  if (copy && f.blob.type === 'text/html') return kept('This is the copy kept on this device. The website sent a page instead of the file, and may want you to sign in.', { stay: 9000 });
  if (here) { const sum = await sumOf(f.blob); if (sum !== here.id && (await store.call('madeFrom', { from: sum }).catch(() => null))?.id !== here.id && await store.call('inked', { id: here.id }).catch(() => true)) return kept('The file at this address has changed. This is the one you wrote on.', { action: 'Open the new one', run: () => open(() => now), stay: 12000 }); }
  return { ...now, link: true };
});
const openKept = id => open(async () => { const f = await store.call('getFile', { id }); if (!f) throw new OpenError('This file is no longer kept here', 'Choose the file again. Your notes are still here, and will be on it.', true); return f; });
const start = home({ store, open: openKept, shelf: shelfNow });
// Notes that came from somewhere else. A PDF they belong to is loaded again, which brings it back just as it was.
const settle = async () => { finish(); for (let i = 0; i < 40 && saver.waiting; i++) { saver.now(); await new Promise(r => setTimeout(r, 50)); } return !saver.waiting; };
async function renew(docs, text) { board?.forget(docs); if ((doc ? docs.some(d => d === doc.id || d === boardOf(doc)) : alone && docs.includes(alone)) && await settle()) { if (text) sessionStorage.setItem('said', text); return location.reload(); } if (!doc) start.show(); if (text) say(text, { stay: 7000 }); }
const carry = carrier({ store, settle, renew: async (...a) => { await ashore(store).catch(e => console.warn(`Kept in here for now: ${e.message}`)); return renew(...a); } }); { const text = sessionStorage.getItem('said'); if (text) { sessionStorage.removeItem('said'); say(text, { stay: 7000 }); } }
$('#file').addEventListener('change', e => { const all = [...e.target.files]; e.target.value = ''; if (all.length > 1 && all.every(f => /^image\//i.test(f.type) || /\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(f.name))) return run('photos', all); if (all[0]) openFile(all[0]); });
$('#choose').addEventListener('click', () => run('open-file')); $('#own')?.addEventListener('click', () => run('own-board'));
$('#address').addEventListener('submit', e => {
  e.preventDefault();
  const url = parseAddress($('#url').value);
  $('#url-error').textContent = url ? '' : 'Enter the full address of a file, such as https://example.com/notes.pdf';
  $('#url').setAttribute('aria-invalid', String(!url));
  if (url) openAddress(url); else $('#url').focus();
});
watchDrops(async (f, all) => await isNotes(f).catch(() => false) ? carry.bring(f) : dropped(all) || (/\.pdf$/i.test(f.name) || f.type === 'application/pdf' ? landed(f, f.name || 'PDF') : openFile(f)), openAddress); begin({ async end() { finish(); savePlace.now(); return unwritten.left(); } });

// On a new computer the graphics chip needs a fifth of a second to prepare for the writing bar and the whiteboard. That is
// better spent while the first page is being read than when they are asked for, so both are painted once, unseen.
const ready = (steps, wait = 60) => setTimeout(() => { if (performance.now() - touched < 400) ready(steps, 500); else if (!steps.next().done) ready(steps); }, wait); // one step at a time, and none while something is being done
let warm = false, touched = 0; for (const t of ['pointerdown', 'wheel', 'keydown', 'touchstart']) addEventListener(t, () => { touched = performance.now(); }, { capture: true, passive: true });
async function warmUp() {
  if (warm || board) return; if (performance.now() - touched < 800 || document.hidden) return void setTimeout(warmUp, 1000);
  warm = true; const { likeness } = await import('./ui/board.js').catch(() => ({})); if (!likeness || board) return; const panel = likeness(), rest = bar.rehearse(); document.body.append(panel); let left = 4; const next = () => { if (--left) return requestAnimationFrame(next); panel.remove(); rest(); ready(rehearse()); }; requestAnimationFrame(next);
}

/* Reading position: saved shortly after it stops changing, and at once when leaving */
const savePlace = (() => {
  let t = 0;
  const now = () => { if (!t) return; clearTimeout(t); t = 0; if (doc && !SCREEN) store.call('putDoc', { id: doc.id, name: doc.name, pages: doc.count, place: viewport.place, opened: Date.now() }).catch(e => console.warn('Reading position not saved:', e.message)); };
  return Object.assign(() => { clearTimeout(t); t = setTimeout(now, 300); }, { now });
})();
document.addEventListener('visibilitychange', () => { if (document.hidden) savePlace.now(); else viewport.fill(); }); window.slim = () => { if (document.hidden) viewport.slim(); };
addEventListener('pagehide', () => savePlace.now());

/* Page number and zoom */
const pageBox = $('#page'), zoomBox = $('#zoom');
function showPage() {
  if (document.activeElement !== pageBox) pageBox.value = viewport.page + 1;
  $('#prev').disabled = viewport.page <= 0; $('#next').disabled = viewport.page >= viewport.count - 1;
}
function showZoom() { if (document.activeElement !== zoomBox) zoomBox.value = Math.round(viewport.zoom * 100) + '%'; }
viewport.addEventListener('moved', () => { showPage(); savePlace(); });
let zoomTick = 0; // ten times a second is plenty to read, and leaves the bar alone in between
mistWhile(viewport);
viewport.addEventListener('zoomed', () => { zoomTick ||= setTimeout(() => { zoomTick = 0; showZoom(); }, 100); selection.hide(); });
viewport.addEventListener('rest', () => { showZoom(); savePlace(); });
function numberBox(box, restore, use) {
  box.addEventListener('focus', () => box.select());
  box.addEventListener('blur', restore);
  box.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); restore(true); desk.focus(); } // only the box is left, not the search or focus mode behind it
    if (e.key !== 'Enter') return;
    const n = parseFloat(box.value.replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[^\d.]/g, ''));
    desk.focus(); if (n > 0) use(n); restore();
  });
}
const jump = (page, y) => { const note = how => history[how]({ ...history.state, place: viewport.place }, ''); note('replaceState'); const from = viewport.page; viewport.goTo(page, y); note('pushState'); if (Math.abs(viewport.page - from) > 1 && !SCREEN) say(`Page ${viewport.page + 1}`, { action: `Back to page ${from + 1}`, run: () => history.back(), stay: 6000 }); };
numberBox(pageBox, showPage, n => jump(Math.round(n) - 1));
numberBox(zoomBox, showZoom, n => viewport.setZoom(n / 100));
$('#prev').addEventListener('click', () => viewport.goTo(viewport.page - 1));
$('#next').addEventListener('click', () => viewport.goTo(viewport.page + 1));
$('#out').addEventListener('click', () => viewport.step(-1));
$('#in').addEventListener('click', () => viewport.step(1));
// After following a link inside the PDF, Back returns to where it was clicked.
addEventListener('popstate', e => { if (doc && e.state?.place) viewport.goTo(e.state.place.page, e.state.place.y); });
desk.addEventListener('click', async e => {
  const a = e.target.closest('a.link'); if (!a || a.dest === undefined) return;
  e.preventDefault();
  const to = await doc.pdf.call('target', { dest: a.dest, rotation: viewport.rotation }).catch(() => null);
  if (to) jump(to.page, to.y); else say('This link does not lead anywhere in the PDF');
});

/* Modes */
function focusMode(on = !body.classList.contains('focus')) {
  if (!doc || on === body.classList.contains('focus') || on && root.classList.contains('shared')) return;
  const bar = barHeight();
  body.classList.toggle('focus', on);
  seat();
  desk.scrollBy({ top: on ? -bar : bar, behavior: 'instant' }); // the page itself does not move on screen
  if (on) wake();
}
let sleep = 0;
function wake() { body.classList.add('awake'); clearTimeout(sleep); sleep = setTimeout(() => body.classList.remove('awake'), 1800); }
addEventListener('pointermove', () => { if (body.classList.contains('focus') && !body.classList.contains('awake')) wake(); }, { passive: true });
addEventListener('pointerdown', () => { if (body.classList.contains('focus')) wake(); }, { passive: true });
$('#leave').addEventListener('click', () => focusMode(false));
// Under glass the pages are seen up to the edge of the window; what counts as the window still begins below the bar.
function seat() { if (body.classList.contains('screen')) return; const h = body.classList.contains('focus') ? 0 : barHeight(); viewport.setOrigin(0, h, root.dataset.look === 'glass' ? h : 0); }
seat(); addEventListener('resize', seat); new MutationObserver(seat).observe(root, { attributeFilter: ['data-look'] });
addEventListener('keydown', e => { if (e.key === 'Escape' && [...hand.writers].some(w => w.cancel())) { e.preventDefault(); e.stopPropagation(); } }, true); // the ink goes back to where it was
addEventListener('keydown', e => { if (e.key === 'Escape' && !e.defaultPrevented && !lasso.any && !board?.lasso.any && !$('dialog[open]')) { if (find.on) find.close(); else focusMode(false); } });

/* Commands */
const withDoc = f => () => { if (doc) return f(); }, withInk = f => () => { if (doc || alone) return f(); }, some_ = () => !!doc || alone; // with a PDF, or with anything that can be written on
command('write', withInk(() => { board?.stay(); bar.toggle(); board?.put(); }), 'D');
command('board', async () => doc ? (await boardNow())?.toggle() : alone ? board?.close() : ownBoard(), 'B'); command('own-board', part => ownBoard(part)); command('new-board', () => ownBoard(null)); command('take-piece', async blob => (await theBoard())?.take(blob, { whole: true }));
command('pen', withInk(() => bar.use('pen')), 'P');
command('highlighter', withInk(() => { if (bar.on || !selection.mark()) bar.use('highlighter'); }), 'H');
command('eraser', withInk(() => bar.use('eraser')), 'E');
command('lasso', withInk(() => bar.use('lasso')), 'L');
command('shape', kind => { if (!some_()) return; if (kind) settings.set('form', kind); bar.use('shape'); }, 'G');
command('hand', withInk(() => bar.use('hand')), 'T');
command('cover', withDoc(() => { if (bar.on || !selection.mark(covers.words)) bar.use('cover'); }), 'C');
const unwritten = rescue({ saver, store }); copies({ store, bring: carry.bring }); const test = quiz({ store, desk, viewport, notes, saver, settle }); command('test', withDoc(() => { finish(); lasso.clear(); return test.start(); }), 'Q');
// Going back shows the place it happened, or it would look as if nothing did.
const step = way => withInk(() => { finish(); const done = past[way](); if (!done) return; const { page } = done.strokes[0]; (done.notes === notes ? viewport : board).reveal(page, done.strokes.filter(s => s.page === page).reduce((box, s) => join(box, s.box), null)); });
command('undo', step('undo'), 'Ctrl+Z'); command('redo', step('redo'), 'Ctrl+Shift+Z'); command('redo-too', step('redo'), 'Ctrl+Y');
// What the keys are meant for: the whiteboard while it covers the PDF, and otherwise what was touched last.
const meant = () => !!board?.seen && (board.covers || onBoard), chosen = () => board?.lasso.any || board?.covers ? board.lasso : lasso, some = () => chosen().seen, at = () => meant() ? board : { lasso, view: viewport, sheet: desk };
command('all', () => { const { lasso, sheet } = at(); lasso.all(); sheet.focus({ preventScroll: true }); }, 'Ctrl+A', () => bar.on && bar.tool === 'lasso');
command('page-words', () => { const { page } = viewport; say(selection.whole(viewport.view(page)?.el) ? `The words of page ${page + 1} are picked` : `Page ${page + 1} has no words to pick`, { stay: 2500 }); }, 'Ctrl+A', () => !!doc && !bar.on && !meant());
command('group', () => chosen().tie(true), 'Ctrl+G', () => some() && chosen().strokes.length > 1 && !chosen().tied); command('ungroup', () => chosen().tie(false), 'Ctrl+Shift+G', () => some() && chosen().strokes.some(s => s.tie));
command('duplicate', () => { if (some()) chosen().duplicate(); }, 'Ctrl+D', () => chosen().any);
command('delete', () => chosen().remove(), 'Delete', some); command('delete-too', () => chosen().remove(), 'Backspace', some);
command('larger', () => chosen().nudge(0, 0, 1.05), '+', some); command('smaller', () => chosen().nudge(0, 0, 1 / 1.05), '-', some);
// The keys of the browser's own search, which would find only the pages on screen
command('find', () => find.open(), 'Ctrl+F', () => !!doc); command('search-all', () => searchAll(find.words), 'Ctrl+Shift+F'); command('full-screen-too', () => run('full-screen'), 'Shift+F'); calls.go = async () => { const goal = doc && await going(); if (!goal) return; jump(goal.page, 0); find.close(); find.open(goal.words); readHit(goal); }; const readHit = async goal => { const at = doc; if ((await at.pdf.call('look', { page: goal.page }).catch(() => null))?.picture && !(await store.call('words', { doc: at.id })).some(w => w.page === goal.page) && doc === at && await extra() && doc === at) run('scan-words'); }; command('find-next', () => find.step(1), 'F3', () => !!doc); command('find-previous', () => find.step(-1), 'Shift+F3', () => !!doc);
command('find-next-too', () => find.step(1), 'Ctrl+G', () => !!doc); command('find-previous-too', () => find.step(-1), 'Ctrl+Shift+G', () => !!doc);
$('#find').addEventListener('click', () => find.toggle()); $('#pen').addEventListener('click', () => run('write')); $('#board').addEventListener('click', () => run('board'));
// It replays the surface that had the keyboard last: the page, or the whiteboard on it.
let onBoard = false; for (const t of ['focusin', 'pointerdown']) addEventListener(t, e => { if (e.target.closest?.('.board')) onBoard = true; else if (desk.contains(e.target) || e.target.closest?.('.find')) onBoard = false; }, true);
// A button that was pressed with the hand gives the keyboard back to the page or the whiteboard. One that was pressed with a key keeps it.
const back = () => (meant() ? board.sheet : desk).focus({ preventScroll: true });
addEventListener('click', e => { const f = document.activeElement; if (e.detail && some_() && f?.closest?.('.pens, .top, .board .head, .board .found') && !f.matches('input, .grip, .move')) back(); });
// Nowhere does the wheel with Ctrl, or two fingers on a touchpad, make the app itself larger: that would stay so in every tab.
addEventListener('wheel', e => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
const replay = replayer(); command('replay', withInk(() => { if (replay.on) return replay.stop(); finish(); lasso.clear(); board?.lasso.clear(); const of = doc, named = of?.name.replace(/\.pdf$/i, ''); // what a video of it is made from
  replay.start(meant() ? { viewport: board.view, notes: board.notes, desk: board.sheet, name: board.name, dark: board.dark, backdrop: async (page, rotation, area) => ({ paper: board.kind, ...await board.things.packed(area, 1600 / Math.max(area[2] - area[0], area[3] - area[1])) }) }
    : { viewport, notes, desk, name: `${named} page`, backdrop: async (page, rotation) => { const { blob } = await of.pdf.call('print', { page, rotation }), p = notes.page(page); await p.ready; return { picture: p.things.size ? await printed(blob, { ready: p.ready, things: p.things, near: () => [] }, viewport.points(page), rotation) : blob }; } }); }), 'R');
command('open-file', pick, 'Ctrl+O');
if (!SCREEN) onpage = onPages({ store, viewport, notes, lasso, bar, desk, stage: $('#stage'), hand, doc: () => doc, board: meant, open: files => files.length > 1 ? run('photos', files) : dropped(files) || openFile(files[0]) });
command('picture', () => { if (some_()) shell.send('pick-picture'); }); command('words', withDoc(() => onpage.words()));
command('copy-chosen', () => { back(); if (!document.execCommand('copy')) say('Press Ctrl+C to copy it', { bad: true }); });
calls.pictures = async ({ files }) => { const all = await Promise.all(files.map(async ({ url, name }) => { const b = await (await fetch(url)).blob(), kind = name.split('.').pop().toLowerCase(); return new Blob([b], { type: `image/${kind === 'jpg' ? 'jpeg' : kind}` }); })).catch(e => { console.warn(e.message); say('This picture cannot be read', { bad: true }); return []; }); if (meant() || alone) for (const b of all) await (await theBoard())?.take(b); else if (all.length) await onpage.put({ files: all }); };
command('open-address', async () => {
  let value = '', error = null;
  for (;;) {
    const typed = await ask({ title: 'Open a web address', field: { label: 'Web address', placeholder: 'https://', value }, error, actions: [{ label: 'Cancel', value: null }, { label: 'Open', main: true }] });
    if (typed === null) return;
    const url = parseAddress(typed); if (url) return openAddress(url);
    value = typed; error = 'Enter the full address of a file, such as https://example.com/notes.pdf';
  }
});
command('notes-out', () => carry.save()); command('notes-in', () => carry.choose());
command('print', withDoc(async () => { finish(); const wait = say('Preparing the page', { stay: 0 }); try { await printPage(doc.pdf, viewport.page, viewport.rotation, notes.page(viewport.page), viewport.points(viewport.page)); } catch (e) { say(`This page could not be printed: ${e.message}`, { bad: true }); } finally { wait.remove(); } }), 'Ctrl+P');
command('fit-width', withInk(() => at().view.setMode('width')), 'Ctrl+0', some_); // without a PDF these keys are the browser's own
command('fit-page', withDoc(() => at().view.setMode('page')));
command('zoom-in', withInk(() => at().view.step(1)), 'Ctrl++', some_);
command('zoom-out', withInk(() => at().view.step(-1)), 'Ctrl+-', some_);
command('rotate', withDoc(() => { viewport.rotate(90); savePlace(); }));
command('focus', () => focusMode(), 'F');
command('full-screen', () => (document.fullscreenElement ? document.exitFullscreen() : (async () => { for (let i = 0; ; i++) try { return await document.documentElement.requestFullscreen(); } catch (e) { if (i > 13) throw e; await new Promise(r => setTimeout(r, 300)); } })()).catch(() => say('Windows did not allow full screen', { bad: true })), 'F11');
command('settings', openSettings);

/* The tools, and what they get to work with. Events of `app.events`: 'opened' (a PDF was opened and its first page is there; detail: doc) */
const app = {
  store, saver, host, viewport, notes, writer, hand, bar, past, lasso, covers, find, selection, desk, settings, boardNow, style: async name => (await extra())?.style(name), say, ask, command, run, keyOf, withDoc, withInk, finish, settle, jump, boardOf, sumOf, openFile, openKept, openAddress, events: new EventTarget(),
  get doc() { return doc; }, get alone() { return !!alone; }, get board() { return board; }, get busy() { return body.classList.contains('busy'); }, // doc: { id, name, blob, count, pdf: { call } }
};
// They are loaded when the app stands, or when the first page is there, so that neither waits for them.
let added = { tools: () => [], settings: () => [] }, tools = null, coming = null; const here_ = t => t.when ? t.when() : !!doc || alone && t.board;
const extra = () => SCREEN ? Promise.resolve(null) : coming ??= Promise.all([import('./more/index.js'), import('./ui/tools.js')]).then(([m, t]) => { added = m.extras(app); tools = t.toolsPanel(forTools); return m; }).catch(e => { console.warn(e); coming = null; return null; });
// Until they are there their keys are known already: the key brings them and is then pressed again.
for (const [name, key, when] of [['everywhere', 'Ctrl+Shift+F'], ['save-pdf', 'Ctrl+S', () => !!doc], ['board-pdf', 'Ctrl+S', () => !!alone], ['present', 'Shift+P', () => !!doc], ['snip', 'S', () => !!doc || !!alone], ['photos']]) { let again = false; command(name, async (...a) => { if (again) return; again = true; const id = alone; await extra(); if (name !== 'board-pdf' || id === alone) run(name, ...a); again = false; }, key, when); }
const forTools = {
  count: () => doc?.count ?? 0, page: n => jump(n), find: words => find.seek(words), open: url => openPath(url),
  lists: () => ({
    tools: [...added.tools(), { name: 'replay', label: 'Replay my writing', why: 'Shows your writing again, also as a video', icon: 'play', board: true, words: 'video film تشغيل فيديو اعادة كتابة' }, { name: 'test', label: 'Test yourself', why: 'Asks what is under your covers', icon: 'test', words: 'quiz cards exam اختبار امتحان مراجعة' }].filter(here_),
    orders: [['open-file', 'Open file', 'file', 'فتح ملف', 1], ['open-address', 'Open web address', 'web', 'رابط موقع', 1], ['notes-out', 'Save my notes to a file', 'save', 'حفظ نسخة ملاحظات backup', 1], ['notes-in', 'Bring in notes from a file', 'down', 'استيراد ملاحظات restore', 1], ['pen', 'Write with the pen', 'pen', 'قلم كتابة', 2], ['highlighter', 'Highlighter', 'highlighter', 'تظليل هايلايت', 2], ['eraser', 'Eraser', 'eraser', 'ممحاة استيكة مسح', 2], ['lasso', 'Pick ink with the lasso', 'lasso', 'تحديد', 2], ['shape', 'Draw shapes', 'shape', 'اشكال شكل سهم دائرة مربع مثلث محاور خط arrow circle rectangle line axes', 2], ['cover', 'Cover words to learn', 'cover', 'تغطية اخفاء'], ['board', 'Whiteboard', 'board', 'سبورة'], ...(alone ? [] : [['own-board', 'Open a whiteboard', 'board', 'سبورة سبورتي مستقلة من غير ملف whiteboard without a file', 1]]), ['find', 'Find in this PDF', 'search', 'بحث'], ['print', 'Print this page', 'file', 'طباعة'], ['fit-width', 'Fit width', 'expand', 'عرض'], ['fit-page', 'Fit page', 'shrink', 'صفحة كاملة'], ['rotate', 'Rotate', 'again', 'تدوير لف'], ['focus', 'Focus mode', 'min', 'تركيز'], ['new-board', 'New whiteboard', 'plus', 'سبورة جديدة', 1], ['full-screen', 'Full screen', 'expand', 'ملء الشاشة', 1], ['settings', 'Settings', 'tune', 'اعدادات ضبط', 1]].filter(o => o[4] === 1 || doc || o[4] && alone).map(([name, label, icon, words]) => ({ name, label, icon, words })),
    recent: async () => (await store.call('known')).filter(f => f.url.startsWith('file:') && f.id !== doc?.id).sort((a, b) => b.opened - a.opened).slice(0, 6).map(f => ({ ...f, id: f.url })),
  }),
};
command('tools', async () => { await extra(); if (tools) return tools.show(); say('The tools could not be loaded. Load this page again.', { bad: true }); }, 'Ctrl+K');

const more = $('#more');
more.addEventListener('click', () => {
  const item = (label, name, on) => ({ label, key: keyOf(name), run: () => run(name), on });
  const zoom = el('input.box.zoom.num', { value: Math.round(viewport.zoom * 100) + '%', inputMode: 'numeric', 'aria-label': 'Zoom percentage' });
  zoom.addEventListener('focus', () => zoom.select());
  zoom.addEventListener('keydown', e => { if (e.key === 'Enter') { const n = parseFloat(zoom.value); more.click(); if (n > 0) viewport.setZoom(n / 100); } });
  toggleMenu(more, [
    item('Open file', 'open-file'), item('Open web address', 'open-address'), item('Search all PDFs', 'search-all'), !alone && item('Open a whiteboard', 'own-board'), 'line', item('Save my notes to a file', 'notes-out'), item('Bring in notes from a file', 'notes-in'),
    ...(doc ? ['line', item('Print this page', 'print'), item('Save as PDF with my writing', 'save-pdf'), item('Replay my writing', 'replay'), item('Test yourself', 'test'), item('More tools', 'tools'), 'line', el('label.it.phone', {}, 'Zoom', zoom),
      item('Fit width', 'fit-width', viewport.mode === 'width'), ...(matchMedia('(max-width: 640px)').matches ? [] : [item('Fit page', 'fit-page', viewport.mode === 'page')]), item('Rotate', 'rotate'), !root.classList.contains('shared') && item('Focus mode', 'focus')] : alone ? ['line', item('More tools', 'tools'), 'line'] : ['line']),
    item(document.fullscreenElement ? 'Leave full screen' : 'Full screen', 'full-screen'), 'line', themeRow(), item('Settings', 'settings'),
  ], doc && matchMedia('(max-width: 640px)').matches ? doc.name : null);
});
function themeRow() {
  const pick = ['light', 'dark', 'auto'].map(t => el('button', { type: 'button', role: 'menuitemradio', tabIndex: -1, 'aria-checked': String((settings.get('theme') ?? 'auto') === t), onclick: e => { settings.set('theme', t); for (const b of pick) b.setAttribute('aria-checked', String(b === e.target)); } }, t[0].toUpperCase() + t.slice(1)));
  return el('div.it', { role: 'group', 'aria-label': 'Theme' }, el('span', {}, 'Theme'), el('span.seg', {}, ...pick));
}
async function openSettings() {
  const finger = el('input.switch', { type: 'checkbox', role: 'switch', id: 'finger', 'aria-describedby': 'finger-why', checked: hand.draws, onchange: () => { hand.draws = finger.checked; settings.set('fingerDraws', finger.checked); } });
  const glass = el('input.switch', { type: 'checkbox', role: 'switch', id: 'glass', 'aria-describedby': 'glass-why', checked: lookNow() === 'glass', onchange: () => settings.set('look', glass.checked ? 'glass' : 'solid') });
  // The dialog comes at once. What only the browser can tell is put in when it is there.
  const more = options().catch(e => { console.warn(e); return []; }), body = el('div', {}, el('div.option', {}, el('div', {}, el('label', { htmlFor: 'glass' }, el('strong', {}, 'Glass')), el('p.quiet', { id: 'glass-why' }, 'Bars and menus are glass, and the page passes under them. When off, they are solid.')), glass), el('div.option', {}, el('div', {}, el('label', { htmlFor: 'finger' }, el('strong', {}, 'Write with a finger')), el('p.quiet', { id: 'finger-why' }, 'When off, one finger moves the page and only a pen or mouse writes. Two fingers always zoom.')), finger), ...added.settings()); more.then(l => body.append(...l)); await Promise.race([more, new Promise(r => setTimeout(r, 120))]);
  await ask({ title: 'Settings', body, actions: [{ label: 'Done', main: true }] });
}

if (!SCREEN) kit({ shell, calls, bar, past, viewport, desk, styleOf, run, jump, say, doc: () => doc, alone: () => !!alone, board: () => board, view: () => at().view, away() { onpage.finish(); board?.finish(); lasso.clear(); board?.lasso.clear(); }, menu: () => more.click(), fit() { focusMode(false); snapBar(); seat(); }, opened: f => app.events.addEventListener('opened', f), ready: extra });

/* An address given by the toolbar button or a PDF link. It is taken as is: everything after "?src=" belongs to it. */
const src = location.href.match(/\?src=(.*)$/)?.[1];
const kept = /[?&]doc=([\da-f]{64})$/.exec(location.search)?.[1];
const mine = /^\?board(?:=([\w-]+))?$/.exec(location.search);
if (!src && kept) openKept(kept); else if (mine) { before = null; ownBoard(mine[1] ?? ''); } else if (!src) { before = null; start.show(); } // a PDF chosen by hand starts plain
// A web page can lead here with the address of a file on another computer, where Windows would sign in with the person's name. That is asked first, once for each computer.
const computer = url => { const u = new URL(url); return u.protocol === 'file:' ? u.host || /^\/{2,}([^/]+)/.exec(u.pathname)?.[1] || null : null; };
async function lead(url) {
  const again = history.state?.seen === url, host = computer(url), known = settings.get('computers') ?? []; if (host && !again && !known.includes(host)) { if (await ask({ title: `Open a file from the computer “${host}”?`, text: 'This address leads to another computer in your network. Windows may sign in there with your name.', actions: [{ label: 'Cancel', value: null }, { label: 'Open', main: true, value: 'yes' }] }) !== 'yes') return start.show(); settings.set('computers', [...known, host].slice(-50)); }
  openAddress(url, again);
}
if (src) { const url = parseAddress(src); if (url) lead(url); else ask({ title: 'This address cannot be opened', text: 'Only addresses of files on the web or on this computer can be opened here.', actions: [{ label: 'Close', main: true }] }); }
window.rests = () => !saver.waiting && ![...hand.writers].some(w => w.writing) && !replay.on && !body.classList.contains('busy') && !$('dialog[open], .toast, .float.reading, textarea:focus, [contenteditable]:focus');
if (location.search === '?warm') { calls.take = url => { hand.seen = !!settings.get('penSeen'); hand.draws = settings.get('fingerDraws') ?? !hand.seen; body.classList.remove('empty'); history.replaceState({}, '', `${PAGE}?src=${url}`); lead(parseAddress(url)); }; shell.send('warm'); }
performance.mark('ready'); if (SCREEN) overScreen({ viewport, notes, bar, lasso, store, finish, settle, open: openAddress, doc: () => doc, busy: () => replay.on });
setTimeout(extra, src || kept || mine ? 2500 : 40); // with a PDF on its way, its first page brings them, or this if it never comes
