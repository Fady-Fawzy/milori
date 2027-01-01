// The library: what was being read, and every PDF in the chosen folders of this computer.
import { el, $ } from '../lib/dom.js';
import { icon } from './icons.js';
import { lens } from './lens.js';
import { fold, query, matches } from '../reader/fold.js';
import { app, calls, going as sent, onShown, pathOf } from '../platform.js';
import { say, toggleMenu, ask as question } from './floating.js';
import { run, keyOf } from '../shortcuts.js';
import { ask, sweep } from './fronts.js';

const plain = s => fold([{ s, end: true }]).text.trim(), title = name => name.replace(/\.pdf$/i, ''), STEP = 60;
const ago = t => { const m = (Date.now() - t) / 60000, f = new Intl.RelativeTimeFormat('en', { numeric: 'auto' }); return m < 1 ? 'just now' : m < 60 ? f.format(-Math.round(m), 'minute') : m < 1440 ? f.format(-Math.round(m / 60), 'hour') : m < 43200 ? f.format(-Math.round(m / 1440), 'day') : f.format(-Math.round(m / 43200), 'month'); };
const size = n => n > 1e6 ? `${(n / 1e6).toFixed(n > 1e7 ? 0 : 1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`;

// The part of a page around the first place where the words stand, with every one of them marked
function extract(text, wanted) {
  const lines = text.split('\n'), pieces = lines.map(s => ({ s, end: true })), at = []; let n = 0; for (const l of lines) { at.push(n); n += l.length + 1; } const all = lines.join(' ');
  const hits = wanted.flatMap((w, which) => { const m = matches(pieces, w), out = []; for (let i = 0; i < m.length; i += 4) out.push([at[m[i]] + m[i + 1], at[m[i + 2]] + m[i + 3], which]); return out; }).sort((a, b) => a[0] - b[0]); if (!hits.length) return [all.slice(0, 160)];
  let first = hits[0], most = 0; if (wanted.length > 1) for (const h of hits) { const n = new Set(hits.filter(o => o[0] >= h[0] && o[1] <= h[1] + 130).map(o => o[2])).size; if (n > most) { most = n; first = h; } } // where most of the words are together
  let from = Math.max(0, first[0] - 60), to = Math.min(all.length, first[1] + 130); while (from > 0 && all[from - 1] !== ' ') from--; while (to < all.length && all[to] !== ' ') to++;
  const out = [from > 0 ? '… ' : '']; let i = from; for (const [a, b] of hits) if (a >= i && b <= to) { out.push(all.slice(i, a), el('mark', {}, all.slice(a, b))); i = b; } out.push(all.slice(i, to), to < all.length ? ' …' : ''); return out;
}
const many = (n, what) => `${n.toLocaleString('en')} ${what}${n === 1 ? '' : 's'}`;

export function home({ store, shelf }) {
  const box = $('#library'), search = $('#seek'), grid = $('#all'), going = $('#going'), count = $('#many'), nothing = $('#nothing'), more = $('#further'); let files = [], known = new Map(), shown = [], drawn = 0, folders = [], screens = '', order = 'changed'; const own = f => f.path.toLowerCase().startsWith(screens);
  lens($('header', box)); const open = f => app.send('open', { paths: [f.path] });
  const seen = new IntersectionObserver(list => { for (const { target: t, isIntersecting } of list) if (isIntersecting) { seen.unobserve(t); ask(t.file, c => show(t, c), () => t.isConnected); } }, { rootMargin: '300px' });
  function show(t, c) { if (c.picture) { const img = el('img', { alt: '', decoding: 'async' }); img.src = URL.createObjectURL(c.picture); img.onload = () => { URL.revokeObjectURL(img.src); t.classList.add('is-ready'); }; t.replaceChildren(img); } else t.replaceChildren(el('span', {}, c.why)); }
  const paper = f => { const t = el('span.front', { 'aria-hidden': 'true' }); t.file = f; seen.observe(t); return t; };
  const far = d => d.pages > 1 ? Math.min(1, (d.page + 1) / d.pages) : 1;
  const track = d => { const b = el('span.track', {}, el('i')); b.firstChild.style.setProperty('--done', far(d)); return b; };

  const card = f => { const d = known.get(f.path.toLowerCase()); return el('li', {}, el('button.book', { type: 'button', title: f.path, onclick: () => open(f) }, paper(f), el('span.what', { dir: 'auto' }, title(f.name)), el('span.quiet', {}, ...(d?.due > 0 ? [el('span.due', {}, `${d.due} to review`)] : own(f) ? [`Your screen, ${ago(f.changed)}`] : d ? [`Page ${d.page + 1} of ${d.pages}`] : [el('bdi', {}, f.folder), `, ${size(f.size)}`])), d && !own(f) && track(d)), el('button.btn.where', { type: 'button', 'data-tip': 'Show in its folder', 'aria-label': `Show ${f.name} in its folder`, onclick: () => app.send('reveal', { path: f.path }) }, icon('expand')), own(f) && el('button.btn.where.gone', { type: 'button', 'data-tip': 'Move to the Recycle Bin', 'aria-label': `Move ${f.name} to the Recycle Bin`, onclick: async () => { try { await app.call('remove', { path: f.path }); say('Moved to the Recycle Bin'); } catch (e) { say(`It could not be moved: ${e.message}`, { bad: true }); } load(); } }, icon('trash'))); };
  const large = (f, d) => el('li', {}, el('button.now', { type: 'button', title: f.path, onclick: () => open(f) }, paper(f), el('span.about', {}, el('strong', { dir: 'auto' }, title(f.name)), ...(own(f) ? [el('span.quiet', {}, 'Your screen'), el('span.quiet', {}, `Written ${ago(f.changed)}`)] : [el('span.quiet', {}, `Page ${d.page + 1} of ${d.pages}`), track(d), d.due > 0 ? el('span.due', {}, `${d.due} to review`) : el('span.quiet', {}, `Read ${ago(d.opened)}`)]))));

  /* Inside the PDFs */
  const inside = $('#inside'), found = $('#found'), reading = $('#reading'), every = $('#every'); let turn = 0, soon = 0, whole = false, now = { read: 0, of: 0 }, none = false;
  const at = (r, page, words) => app.send('open', { paths: [r.path], go: { page, words } });
  function result(r, typed, wanted) {
    const f = files.find(f => f.path.toLowerCase() === r.path.toLowerCase()); if (!f) return null; const parts = r.loose ? wanted.split(' ') : [wanted], words = r.loose ? parts.reduce((a, b) => b.length > a.length ? b : a) : typed;
    return el('li.hit', {}, el('button.small', { type: 'button', tabIndex: -1, 'aria-hidden': 'true', onclick: () => at(r, r.best[0].page, words) }, paper(f)), el('div', {}, el('p.name', {}, el('strong', { dir: 'auto' }, title(f.name)), el('span.quiet', {}, `${many(r.pages, 'page')}${r.loose ? ', not next to each other' : ''}`)),
      ...r.best.map(h => el('button.line', { type: 'button', onclick: () => at(r, h.page, words) }, el('span.num', {}, `Page ${h.page + 1}`), el('span.words', { dir: 'auto' }, ...extract(h.text, parts)))),
      r.others.length > 0 && el('p.more', {}, el('span.quiet', {}, 'Also on'), ...r.others.slice(0, 18).map(p => el('button.chip.num', { type: 'button', 'aria-label': `Page ${p + 1}`, onclick: () => at(r, p, words) }, `${p + 1}`)), r.others.length > 18 && el('span.quiet', {}, `and ${r.pages - 18 - r.best.length} more`))));
  }
  function progress() { const left = now.of - now.read, notes = [now.broken && `What was read could not be kept on the disk: ${now.broken}`, left > 0 && (now.waits ? `Read so far: ${now.read} of ${many(now.of, 'PDF')}. The rest waits until Windows stops saving the battery.` : `Still reading: ${now.read} of ${many(now.of, 'PDF')}. More may turn up.`), !left && now.scanning > 0 && `Reading the pictures of ${many(now.scanning, 'scan')}. Their words are found as they are read.`, !left && !now.scanning && now.blank > 0 && `${many(now.blank, 'PDF')} ${now.blank === 1 ? 'is a scan' : 'are scans'}: pictures of pages, without words to search.`, !left && now.shut > 0 && `${many(now.shut, 'PDF')} could not be read: locked, damaged or very large.`, !left && now.cloud > 0 && `${many(now.cloud, 'PDF')} ${now.cloud === 1 ? 'is' : 'are'} only in OneDrive, not on this computer.`].filter(Boolean); reading.textContent = notes.join(' '); reading.hidden = !notes.length; }
  async function within() {
    clearTimeout(soon); const mine = ++turn, typed = search.value.trim(), wanted = query(typed); if (wanted.length < 2) { inside.hidden = true; found.replaceChildren(); none = false; return; }
    const r = await app.call('words-find', { wanted }).catch(e => { console.warn('The search inside stopped:', e.message); return null; }); if (mine !== turn || !r) return; now = r.state;
    inside.hidden = false; none = !r.books.length; $('#times').textContent = none ? '' : `${many(r.pages, 'page')}`; progress(); const list = r.books.map(b => () => result(b, typed, wanted)), first = list.splice(0, 5).map(f => f()).filter(Boolean); found.replaceChildren(...(none ? [el('li.quiet', {}, 'These words are not in any of them.')] : first)); performance.mark('inside');
    const rest = () => { if (mine !== turn || !list.length) return; found.append(...list.splice(0, 4).map(f => f()).filter(Boolean)); requestAnimationFrame(rest); }; requestAnimationFrame(rest);
  }
  let later = 0; calls.words = s => { const more = s.read !== now.read; now = s; if (inside.hidden) return; progress(); if (more && !later) later = setTimeout(() => { later = 0; if (!inside.hidden && $('#start').scrollTop < 40 && !found.contains(document.activeElement)) within(); }, 900); }; // what was found meanwhile, but never under someone's eyes
  every.addEventListener('click', () => { whole = true; fill(); });
  const wide = () => Math.max(3, Math.floor((grid.clientWidth + 20) / 172));

  function further() { const next = shown.slice(drawn, drawn + STEP); drawn += next.length; grid.append(...next.map(card)); more.hidden = drawn >= shown.length || !every.hidden; }
  new IntersectionObserver(l => { if (l[0].isIntersecting && !more.hidden) further(); }, { rootMargin: '600px' }).observe(more);
  function fill() {
    const words = plain(search.value).split(' ').filter(Boolean); shown = files.filter(f => words.every(w => f.plain.includes(w))); if (order === 'name') shown = [...shown].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })); drawn = 0; grid.replaceChildren(); const few = wide(), cut = words.length > 0 && !whole && shown.length > few; every.hidden = !cut; every.textContent = `Show all ${shown.length} names`; if (cut) { grid.append(...shown.slice(0, few).map(card)); more.hidden = true; } else further(); $('#which').textContent = words.length ? 'Names' : 'On this computer'; box.classList.toggle('searching', words.length > 0);
    count.textContent = words.length ? `${shown.length} of ${files.length}` : `${files.length}`; const last = words.length ? [] : files.filter(f => known.has(f.path.toLowerCase())).map(f => [f, known.get(f.path.toLowerCase())]).sort((a, b) => b[1].opened - a[1].opened).slice(0, 4);
    $('#still').hidden = !last.length; going.replaceChildren(...last.map(([f, d]) => large(f, d))); nothing.hidden = shown.length > 0 || words.length > 0 && query(search.value).length > 1; $('.head', box).hidden = words.length > 0 && !shown.length; nothing.firstElementChild.textContent = files.length ? 'No PDF has that name' : 'No PDFs in these folders yet'; nothing.lastElementChild.textContent = files.length ? 'Try fewer letters. Arabic is found without its marks and hamzas.' : folders.join(', ');
  }
  async function load() {
    const [shelf, docs] = await Promise.all([app.call('shelf', {}), store.call('known').catch(() => [])]); folders = shelf.folders; screens = shelf.screens.toLowerCase() + '\\'; known = new Map(docs.filter(d => d.url.startsWith('file:')).map(d => [pathOf(d.url).toLowerCase(), d]));
    const old = files.map(f => f.path + f.changed).join() + going.children.length; files = shelf.files.map(f => ({ ...f, plain: plain(title(f.name) + ' ' + f.folder) })); box.classList.add('is-ready'); if (old !== files.map(f => f.path + f.changed).join() + going.children.length || !grid.children.length || docs.length) { const top = $('#start').scrollTop; fill(); $('#start').scrollTop = top; } performance.mark('library'); if (shelf.whole) sweep(files);
  }
  const rest = $('#rest'), item = (label, name) => ({ label, key: keyOf(name), run: () => run(name) }); rest.append(icon('more')); rest.addEventListener('click', () => toggleMenu(rest, [item('Open web address', 'open-address'), 'line', item('Save my notes to a file', 'notes-out'), item('Bring in notes from a file', 'notes-in'), 'line', { label: 'Keep the open tabs as a study set', run: () => calls.set() }, 'line', item('Settings', 'settings')], null, true));
  $('#on-screen').addEventListener('click', () => app.send('write-screen')); const hint = async () => { const { keys, taken } = await app.call('presence', {}); $('#on-screen').dataset.tip = `Write on the screen${keys && !taken ? `, from any program with ${keys.replaceAll('+', ' + ')}` : ''}`; };
  search.addEventListener('focus', () => app.send('words-warm'));
  search.addEventListener('input', () => { whole = false; turn++; fill(); clearTimeout(soon); soon = setTimeout(within, 70); }); search.addEventListener('keydown', e => { if (e.key === 'Escape' && search.value) { e.preventDefault(); search.value = ''; fill(); within(); } });
  const seek = async () => { const goal = await sent(); if (!goal) return; if (goal.words) search.value = goal.words; fill(); within(); search.focus(); search.select(); $('#start').scrollTop = 0; }; for (const b of box.querySelectorAll('[data-order]')) b.addEventListener('click', () => { order = b.dataset.order; for (const o of box.querySelectorAll('[data-order]')) o.setAttribute('aria-pressed', String(o === b)); fill(); });
  $('#add-folder').addEventListener('click', async () => { const f = await app.call('folder', {}); if (f && !folders.includes(f)) { app.send('folders', { folders: [...folders, f] }); load(); } });
  addEventListener('keydown', e => { if (document.body.classList.contains('empty') && ((e.ctrlKey || e.metaKey) && e.code === 'KeyF' || e.key === '/' && document.activeElement !== search)) { e.preventDefault(); search.focus(); search.select(); } });
  async function usual() { const { mine } = await app.call('usual', {}), o = $('#everywhere'); o.hidden = mine || !!localStorage.getItem('later'); if (o.hidden) return; o.replaceChildren(el('div', {}, el('strong', {}, 'Open PDFs with Milori'), el('p.quiet', {}, 'A double click on any PDF brings it here. Windows opens its settings, and you choose Milori for .pdf there.')), el('div.acts', {}, el('button.btn.plain', { type: 'button', onclick: () => { localStorage.setItem('later', '1'); o.hidden = true; } }, 'Not now'), el('button.btn.primary', { type: 'button', id: 'become', onclick: () => app.send('become') }, 'Open the settings'))); }
  // The whiteboards that belong to no file, once there are any
  let standing = 0; const stand = async () => { const mine = ++standing, at = $('#boards'), rows = await store.call('boards'), was = at.querySelector('ul'); if (mine !== standing || !rows.length && !was) return; const own = await shelf(); if (mine !== standing) return; const ul = was ?? el('ul'); own.show(ul, rows); if (!was) at.replaceChildren(el('h3', {}, 'Whiteboards'), ul); at.hidden = !rows.length; };
  // Files that are studied together
  const sets = $('#sets'); async function group() {
    const { sets: list } = await app.call('sets', {}); sets.hidden = !list.length; if (!list.length) return;
    sets.replaceChildren(el('h3', {}, 'Study sets'), el('ul', {}, ...list.map(({ name, files }) => {
      const more = el('button.btn', { type: 'button', 'data-tip': 'More', 'aria-label': `More for ${name}`, 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: () => toggleMenu(more, [{ label: 'Rename', run: () => rename(name) }, { label: 'Put the open tabs in it', run: async () => { await app.call('set-keep', { name }); say(`${name} has the open tabs now`); group(); } }, 'line', { label: 'Delete', run: async () => { await app.call('set-drop', { name }); say(`${name} is deleted. Its files stay where they are.`); group(); } }], null, true) }, icon('more'));
      return el('li.set', {}, el('button.open', { type: 'button', title: files.join('\n'), onclick: () => app.send('set-open', { name }) }, el('strong', { dir: 'auto' }, name), el('span.quiet', {}, many(files.length, 'file'))), more);
    })));
  }
  const nameOf = (title, text, value) => question({ title, text, field: { label: 'Name', value }, actions: [{ label: 'Cancel', value: null }, { label: 'Save', main: true }] }).then(n => typeof n === 'string' ? n.trim().slice(0, 60) : '');
  async function rename(name) { const to = await nameOf('Rename this study set', '', name); if (to && to !== name) { await app.call('set-name', { name, to }); group(); } }
  async function keepSet() { const { open } = await app.call('sets', {}); if (!open) return say('Open the files first. Then they can be kept together.'); const name = await nameOf('Keep the open tabs as a study set', 'One press here opens them all again. Good for the files of one course.', ''); if (!name) return; await app.call('set-keep', { name }); await group(); say(`${name} is in your library`); }
  calls.set = () => keepSet().catch(e => console.warn(e));
  const start = () => { if (document.body.classList.contains('empty') && !location.search) { calls.go = seek; load().then(seek); usual(); hint(); group().catch(e => console.warn('The study sets could not be listed:', e.message)); stand().catch(e => console.warn('The whiteboards could not be listed:', e.message)); } }; onShown(start); return { show: start };
}
