// The desktop application's part of what differs from the extension and the website. The window around this page is a Windows
// program (MainWindow.xaml.cs); it finds files, holds the tabs, and is spoken to like a worker.
import { connect } from './lib/rpc.js';
import { el } from './lib/dom.js';
import { listen, quickRows } from './more/quick.js';

export const PAGE = 'index.html', CREDENTIALS = 'omit', SCREEN = location.search === '?screen'; // the page that lies over the whole screen
let leave = async () => {}; const shown = new EventTarget(); export const calls = { screen() {}, finish() {}, go() {}, words() {}, take() {}, copy() {}, pictures() {}, share() {}, hold() {}, tool() {}, away() {}, paste() {}, rows: () => [], quick() {}, set: null };
export const app = connect(chrome.webview, { leave: () => leave(), shown: () => { shown.dispatchEvent(new Event('shown')); }, screen: a => calls.screen(a), finish: () => calls.finish(), go: () => calls.go(), words: a => calls.words(a), 'keep-copy': () => calls.copy(), pressed, saved, strange, quick: a => calls.quick(a), take: a => calls.take(a.url), pictures: a => calls.pictures(a), share: a => calls.share(a), hold: a => calls.hold(a), tool: a => calls.tool(a), away: () => calls.away() });
// A file that was saved is on the disk now. What the page has said about it stays, and leads there.
async function saved({ ok, name, folder, path }) {
  const { say, said } = await import('./ui/floating.js'); if (!ok) return say(`${name} could not be saved. The disk may be full.`, { bad: true });
  const was = said(); say(/^Saved\. | damaged and /.test(was) ? was : `Saved in ${folder}: ${name}`, { stay: 9000, action: 'Show', run: () => app.send('reveal', { path }) });
}
async function strange({ name }) {
  const now = { doc: 'Word', dot: 'Word', rtf: 'Word', odt: 'Word', ppt: 'PowerPoint', pps: 'PowerPoint', odp: 'PowerPoint', xls: 'Excel', ods: 'Excel' }[name.split('.').pop().toLowerCase()];
  (await import('./ui/floating.js')).say(now ? `${name} is not read here. Open it in ${now}, save it as a PDF, and open that here.` : `${name} cannot be opened here. PDFs, pictures, and files of Word, PowerPoint and Excel can.`, { stay: 9000 });
}
// A key that the window heard in place of this page
function pressed({ code, ctrl, shift }) {
  const key = /^Key/.test(code) ? code[3].toLowerCase() : /^(Digit|Numpad)[0-9]$/.test(code) ? code.at(-1) : { Space: ' ', Equal: '=', Minus: '-', NumpadAdd: '+', NumpadSubtract: '-' }[code] ?? code;
  (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key, code, ctrlKey: ctrl, shiftKey: shift, bubbles: true, cancelable: true }));
}
export const onShown = f => shown.addEventListener('shown', f);
export const here = () => {}, left = () => {}, treasure = () => {}, onOffer = () => {}, offer = async () => null;

// The page to show first and the words that are looked for on it, when this PDF was opened from the search through all of them
// Without this the engine may throw all notes away when the disk is nearly full
export const lasting = (async () => await navigator.storage.persisted() || await navigator.storage.persist())().then(ok => { if (!ok) app.send('not-lasting'); return ok; }, () => false);

export const going = () => SCREEN ? null : app.call('going', {}).catch(() => null);
export const searchAll = words => app.send('search-all', { words });

/* Files */
export const pathOf = url => { const u = new URL(url), p = decodeURIComponent(u.pathname).replaceAll('/', '\\'); return u.host ? `\\\\${u.host}${p}` : p.slice(1); };
export const reach = async url => url.startsWith('file:') ? app.call('reach', { path: pathOf(url) }) : url; // where the page can read it
// PDFs that came with notes from another device are given to the computer as files, so that the library has them like all others.
export async function ashore(store) {
  for (const { id, name } of await store.call('afloat')) {
    const { blob } = await store.call('getFile', { id }), path = await send(blob, name);
    await store.call('putDoc', { id, url: urlOf(path), name: path.split('\\').pop() }); await store.call('forget', { id }); // the copy in here goes only once the file is there
  }
}
const send = async (blob, name) => { const PART = 3 << 20; let path = null; for (let at = 0; at < blob.size; at += PART) { const r = new FileReader(); await new Promise((ok, no) => { r.onload = ok; r.onerror = () => no(r.error); r.readAsDataURL(blob.slice(at, at + PART)); }); path = await app.call('bring-file', { name, part: r.result.slice(r.result.indexOf(',') + 1), first: !at, last: at + PART >= blob.size }); } return path; };
// What was made in here, such as a PDF of photos, is a file on this computer from then on
export const landed = async (blob, name) => { const path = await send(blob, name.replace(/\.[^.]+$/, '') + '.pdf'); app.send('open', { paths: [path] }); };
export const openPath = url => app.send('open', { paths: [pathOf(url)] });
export const urlOf = path => 'file:///' + path.split('\\').map(encodeURIComponent).join('/').replace(/^([a-z])%3A/i, '$1:');
export const pick = () => app.send('pick');
// The window knows their places on the disk. A picture or a PDF that was dragged out of a website has none: then it says no.
export const dropped = files => { try { chrome.webview.postMessageWithAdditionalObjects({ call: 'dropped' }, files); return true; } catch { return false; } };
export async function refused(url) {
  if (url.startsWith('file:')) return { title: 'This file could not be opened', text: `It may have been moved, renamed or deleted: ${pathOf(url)}`, local: true };
  const { hostname } = new URL(url); return { title: 'The PDF could not be downloaded', text: `${hostname} could not be reached, or does not let others read its files. Download the PDF in your browser, then open it here.`, local: true };
}

export function begin({ end }) {
  // The film over the window waits until there is something to see behind it
  if (!SCREEN) new PerformanceObserver((list, o) => { const names = list.getEntriesByType('mark').map(e => e.name), there = names.some(n => n === 'library' || n === 'first-page'); if (!there && !names.includes('ready')) return; if (there) o.disconnect(); setTimeout(() => app.send('seen'), there ? 0 : 900); }).observe({ type: 'mark', buffered: true });
  if (!SCREEN) listen(app, calls); leave = end; const root = document.documentElement, look = () => app.send('look', { dark: root.dataset.theme === 'dark', glass: root.dataset.look === 'glass' }); look(); new MutationObserver(look).observe(root, { attributeFilter: ['data-theme', 'data-look'] });
  addEventListener('pointerdown', () => app.send('here'), true); // of panes side by side, this one is in use
  // The keys of the panes: Ctrl+\ splits the window, Ctrl+Alt and an arrow goes from one to the next
  addEventListener('keydown', e => { if (!e.ctrlKey || e.repeat) return; const key = e.altKey ? /^Arrow(Left|Right)$/.test(e.code) && e.code.slice(5) : /^(Intl)?Backslash$/.test(e.code) && 'Oem5'; if (!key) return; e.preventDefault(); e.stopPropagation(); app.send('key', { key, ctrl: true, alt: e.altKey, shift: e.shiftKey }); }, true);
  // Back and forward through the places that were jumped from: Alt and an arrow, or the side buttons of a mouse
  addEventListener('keydown', e => { if (!e.altKey || e.ctrlKey || e.shiftKey || e.metaKey || !/^Arrow(Left|Right)$/.test(e.code)) return; e.preventDefault(); e.stopPropagation(); if (!e.repeat) history[e.code === 'ArrowLeft' ? 'back' : 'forward'](); }, true);
  for (const type of ['mousedown', 'mouseup', 'auxclick']) addEventListener(type, e => { if (e.button !== 3 && e.button !== 4) return; e.preventDefault(); e.stopPropagation(); if (type === 'mouseup') history[e.button === 3 ? 'back' : 'forward'](); }, true);
  // The keys of the window itself, which it does not hear while this page has the keyboard
  addEventListener('keydown', e => { if (!(e.ctrlKey || e.metaKey) || e.altKey || e.repeat && e.code !== 'Tab') return; const key = /^Key[TW]$/.test(e.code) || e.code === 'KeyJ' && !e.shiftKey ? e.code[3] : e.code === 'Tab' ? 'Tab' : /^Digit[1-9]$/.test(e.code) ? 'D' + e.code[5] : null; if (!key) return; e.preventDefault(); e.stopPropagation(); app.send('key', { key, ctrl: true, shift: e.shiftKey }); }, true);
}

/* In the settings: the keys that work in every program, and being there when the window is not */
export async function options() {
  let now = await app.call('presence', {}); const why = el('p.quiet', { id: 'keys-why' }), keys = el('button.btn.plain.keys', { type: 'button', id: 'keys', 'aria-describedby': 'keys-why' }), toggle = (id, change) => { const e = el('input.switch', { type: 'checkbox', role: 'switch', id, 'aria-describedby': id + '-why' }); e.addEventListener('change', async () => { now = await app.call('presence', { [id]: e.checked }); show(); }); return e; }, stay = toggle('stay'), starts = toggle('starts'), film = toggle('film');
  let hearing = false; const show = () => { keys.textContent = hearing ? 'Press the keys' : now.keys.replaceAll('+', ' + ') || 'None'; keys.classList.toggle('is-on', hearing); why.textContent = now.taken ? 'Another program has these keys already. Choose others.' : 'These keys work in every program. The screen stands still, and you write on it.'; why.classList.toggle('error', now.taken); stay.checked = now.stay; starts.checked = now.starts; film.checked = now.film; };
  keys.addEventListener('click', () => { hearing = !hearing; show(); }); keys.addEventListener('blur', () => { hearing = false; show(); });
  keys.addEventListener('keydown', async e => {
    if (!hearing) return; e.preventDefault(); e.stopPropagation(); if (e.key === 'Escape') { hearing = false; return show(); } if (e.key === 'Delete' || e.key === 'Backspace') { hearing = false; now = await app.call('presence', { keys: '' }); return show(); }
    const key = /^Key[A-Z]$/.test(e.code) ? e.code[3] : /^Digit\d$/.test(e.code) ? e.code[5] : /^F\d+$/.test(e.code) ? e.code : null; if (!key || !(e.ctrlKey || e.altKey || key.length > 1)) return; // it needs Ctrl or Alt, or it would be taken from every program
    hearing = false; now = await app.call('presence', { keys: [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', key].filter(Boolean).join('+') }); show();
  });
  show(); const row = (id, name, text, control) => el('div.option', {}, el('div', {}, el('label', { htmlFor: id }, el('strong', {}, name)), typeof text === 'string' ? el('p.quiet', { id: id + '-why' }, text) : text), control);
  return [row('keys', 'Write on the screen', why, keys), ...await quickRows(app), row('stay', 'Stay ready when the window is closed', 'The keys go on working. Milori waits beside the clock, where you can also quit it.', stay), row('starts', 'Start with Windows', 'Without a window, only so that the keys work.', starts), row('film', 'Opening film', 'The short film when the window opens. A click or any key ends it.', film), ...await calls.rows(), await maker()];
}
// Who made it, at the end of the settings
async function maker() {
  const m = await app.call('maker', {}), write = el('button.btn.plain', { type: 'button', id: 'write-maker' }, 'Write an e-mail');
  write.addEventListener('click', () => app.call('maker', { write: true }).catch(async () => { (await import('./ui/floating.js')).say(`No e-mail program is set up. The address is ${m.mail}`, { stay: 9000 }); }));
  return el('div.option.maker', { id: 'maker' }, el('div', {}, el('strong', {}, `Milori ${m.version}`), el('p.quiet', {}, `Made by ${m.name}`), el('p.quiet', {}, m.mail)), write);
}
