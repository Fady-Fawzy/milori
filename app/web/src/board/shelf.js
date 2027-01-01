// The whiteboards that belong to no file: how they are listed, named, thrown away, and how each of them looks from afar.
// They are kept like the board of a PDF, under names that all begin the same (store/carry.js knows them, too).
import { el } from '../lib/dom.js';
import { icon } from '../ui/icons.js';
import { ask, say, toggleMenu } from '../ui/floating.js';
import { pack, unpack } from '../ink/pack.js';
import { boxOf, isThing, join } from '../ink/shape.js';
import { ONE } from '../ink/paper.js';
import { settings } from '../settings.js';

export const OWN = 'whiteboard:own', FIRST = 'My whiteboard';
export const partOf = id => id === OWN ? '' : id.slice(OWN.length + 1), idOf = part => part ? `${OWN}-${part}` : OWN;
const ago = t => { const m = (Date.now() - t) / 60000, f = new Intl.RelativeTimeFormat('en', { numeric: 'auto' }); return m < 1 ? 'just now' : m < 60 ? f.format(-Math.round(m), 'minute') : m < 1440 ? f.format(-Math.round(m / 60), 'hour') : f.format(-Math.round(m / 1440), 'day'); };

// `painter` makes the painter that draws them, once one is asked for. `open` shows a board, and `gone` hears of one that was thrown away.
export function shelf({ store, painter, open, gone = () => {}, changed = () => {} }) {
  let hand = null, pages = 0; const looks = new Map(); // how each looked, and when that was
  const named = b => ({ ...b, name: b.name || FIRST, part: partOf(b.id) });
  const list = async () => (await store.call('boards')).map(named);
  async function create() {
    const all = await list(), taken = new Set(all.map(b => b.name)); let n = all.length + 1, name = all.length ? `Whiteboard ${n}` : FIRST; while (taken.has(name)) name = `Whiteboard ${++n}`;
    return partOf(await store.call('createBoard', { name, paper0: settings.get('paper') }));
  }
  async function rename(b) {
    const name = (await ask({ title: 'Name this whiteboard', field: { label: 'Name', value: b.name }, actions: [{ label: 'Cancel', value: null }, { label: 'Save', main: true }] }))?.trim().slice(0, 80); if (!name || name === b.name) return null;
    if (!await store.call('putDoc', { id: b.id, name })) return null; changed(); return name;
  }
  // It leaves the list at once, and stays on the disk for a day, so that it can come back.
  async function drop(b) {
    const n = (await list()).find(q => q.id === b.id)?.lines;
    if (await ask({ title: `Delete “${b.name}”?`, text: n ? `${n === 1 ? 'One line or thing goes' : `${n.toLocaleString('en')} lines and things go`} with it.` : 'All writing on it goes with it.', actions: [{ label: 'Cancel', value: null }, { label: 'Delete', main: true, value: 'yes' }] }) !== 'yes') return false;
    const thrown = Date.now(); if (!await store.call('putDoc', { id: b.id, thrown })) return false; deleted(b, thrown); return true;
  }
  async function restore(id, thrown) {
    const back = await store.call('putDoc', { id, restore: thrown }); changed(); return back;
  }
  function deleted(b, thrown) {
    gone(b); changed(); say(`“${b.name || FIRST}” was deleted`, { action: 'Undo', stay: 12000, run: async () => { if (await restore(b.id, thrown)) say('It is back'); } });
  }

  // All that is on a board, small: the ink as it is, with the paper and the things below it
  function forget(id) { const was = looks.get(id); if (was?.url) URL.revokeObjectURL(was.url); looks.delete(id); }
  function look(b, w, h) {
    const key = `${b.lines}/${b.last}/${b.paper0}`, was = looks.get(b.id); if (was?.key === key) return was.ready;
    forget(b.id); const entry = { key }; looks.set(b.id, entry);
    return entry.ready = picture(b, w, h).then(blob => { if (looks.get(b.id) === entry) return entry.url = URL.createObjectURL(blob); }, e => { if (looks.get(b.id) === entry) forget(b.id); throw e; });
  }
  async function picture(b, w, h) {
    hand ??= painter(); const page = --pages, all = unpack(await store.call('allInk', { doc: b.id })).puts, things = all.filter(isThing), ink = all.filter(s => !isThing(s) && s.tool !== 'cover');
    let box = all.reduce((q, s) => join(q, boxOf(s)), null) ?? [-w, -h, w, h]; { const [l, t, r, B] = box, pad = .06 * Math.max(r - l, B - t) + 30, W = Math.max(r - l + 2 * pad, (B - t + 2 * pad) * w / h, w * 1.6 / ONE), H = W * h / w, x = (l + r) / 2, y = (t + B) / 2; box = [x - W / 2, y - H / 2, x + W / 2, y + H / 2]; }
    const pics = (await Promise.all([...new Set(things.map(s => s.pic).filter(Boolean))].slice(0, 24).map(async id => { const blob = await store.call('getPicture', { id }).catch(() => null), pic = blob && await createImageBitmap(blob, { resizeWidth: 320, resizeQuality: 'medium' }).catch(() => null); return pic && [id, pic]; }))).filter(Boolean);
    const packed = pack(ink.map(s => ({ ...s, page }))), scale = w * 2 / (box[2] - box[0]); hand.send('page', { page, ink: packed }, [packed.pts.buffer]);
    try { return await hand.call('png', { page, kind: b.paper0 ?? 'dots', box, scale, one: ONE, things: things.map(({ path, box, ...s }) => s), pics }, pics.map(p => p[1])); } finally { hand.send('forget', { page }); }
  }
  // One of them as a card. Its picture comes when the card is first seen.
  const seen = new IntersectionObserver(all => { for (const { target: t, isIntersecting } of all) if (isIntersecting && t.isConnected) { seen.unobserve(t); look(t.of, 200, 150).then(url => { if (!url || !t.isConnected) return; const img = el('img', { alt: '', decoding: 'async', src: url }); img.onload = () => t.classList.add('is-ready'); t.replaceChildren(img); }, e => console.warn('No picture of this whiteboard:', e.message)); } }, { rootMargin: '200px' });
  function card(b) {
    const front = el('span.front', { 'aria-hidden': 'true' }); front.of = b; seen.observe(front);
    const more = el('button.btn.small.tools-of', { type: 'button', 'data-tip': 'Name, delete', 'aria-label': `More for ${b.name}`, 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: () => toggleMenu(more, [{ label: 'Rename', run: () => rename(b) }, { label: 'Delete', run: () => drop(b) }], null, true) }, icon('more'));
    return el('li', {}, el('button.sheet-of', { type: 'button', onclick: () => open(b.part) }, front, el('strong', { dir: 'auto' }, b.name), el('span.quiet', {}, b.opened ? ago(b.opened) : '')), more);
  }
  const fresh = () => el('li', {}, el('button.sheet-of.fresh', { type: 'button', onclick: () => open(null) }, el('span.front', { 'aria-hidden': 'true' }, icon('plus')), el('strong', {}, 'New whiteboard'), el('span.quiet', {}, '')));
  // Keep the keyboard on the same card, or its neighbour if it went away.
  function show(ul, rows) {
    const all = rows.map(named), ids = new Set(all.map(b => b.id)), focus = document.activeElement, item = focus?.closest('li'), at = [...ul.children].indexOf(item), id = item?.querySelector('.front')?.of?.id;
    seen.disconnect(); for (const id of looks.keys()) if (!ids.has(id)) forget(id);
    ul.replaceChildren(...(all.length ? [fresh(), ...all.map(card)] : []));
    if (at < 0) return; const next = ids.has(id) ? all.findIndex(b => b.id === id) + 1 : Math.min(at, all.length);
    (ul.children[next]?.querySelector(focus.matches('.tools-of') && next ? '.tools-of' : '.sheet-of') ?? document.querySelector('#own'))?.focus({ preventScroll: true });
  }
  return { list, create, rename, drop, deleted, restore, show };
}
