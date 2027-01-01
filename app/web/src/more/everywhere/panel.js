// The search through every PDF, as a large pane of glass: a field, and below it the PDFs with the lines in which the words were found.
import { el } from '../../lib/dom.js';
import { connect } from '../../lib/rpc.js';
import { icon } from '../../ui/icons.js';
import { closesBeside } from '../../ui/floating.js';
import { learn, hurry, CHANNEL } from './learn.js';

let box = null, last = '';

export async function show(app, words) {
  if (box) return void (box.open && box.close()); if (document.querySelector('dialog[open]')) return;
  app.settings.set('everywhere', true);
  const styled = app.style('everywhere'), before = document.activeElement;
  const field = el('input.field', { type: 'text', value: words ?? last, placeholder: 'Words or a sentence', dir: 'auto', autocomplete: 'off', spellcheck: false, maxLength: 200, role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'every-list', 'aria-label': 'Search in every PDF' });
  const reading = el('p.quiet.every-reading', { role: 'status' }), said = el('p.quiet.every-said', { role: 'status' }), list = el('div.every-list', { id: 'every-list', role: 'listbox', 'aria-label': 'Results' });
  const d = box = el('dialog.float.panel.every', { 'aria-label': 'Search in every PDF' }, el('div.every-field', {}, icon('search'), field, el('button.btn', { type: 'button', 'aria-label': 'Close the search', 'data-tip': 'Close', onclick: () => d.close() }, icon('close'))), reading, said, list);
  const worker = new Worker('src/more/everywhere/seek.js', { type: 'module' });
  let asked = 0, found = [], shown = [], chosen = null, timer = 0, drawing = 0, replaced = true;

  /* What is picked, by arrows and Enter or by a click. Each has a key, so that it stays picked when results arrive above it. */
  const mark = (key, seen) => {
    chosen = key; let on = null;
    for (const o of shown) { const is = o.key === key; o.el.setAttribute('aria-selected', String(is)); if (is) on = o.el; }
    if (on) { field.setAttribute('aria-activedescendant', on.id); if (seen) on.scrollIntoView({ block: 'nearest' }); } else field.removeAttribute('aria-activedescendant');
  };
  const option = (key, run, ...inside) => {
    const e = el('button.every-hit', { type: 'button', role: 'option', id: `every-${shown.length}`, tabIndex: -1, onclick: run, onpointermove: () => { if (chosen !== key) mark(key); } }, ...inside);
    shown.push({ key, el: e, run }); return e;
  };
  async function openAt(doc, hit) {
    d.close();
    if (app.doc?.id !== doc.id) await app.openKept(doc.id);
    if (app.doc?.id !== doc.id || !hit) return;
    if (app.board?.seen) app.run('board');
    app.jump(hit.page); app.find.seek(hit.seek);
  }
  async function more(doc) {
    const n = asked, hits = await seek.call('more', { id: doc.id, from: doc.hits.length, n }); if (n !== asked || !hits.length) return;
    chosen = `${doc.id}/${hits[0].page}`; doc.hits.push(...hits); draw();
  }
  function draw() {
    clearTimeout(drawing); drawing = 0; shown = [];
    const groups = found.map(doc => {
      const name = el('h3', { dir: 'auto', id: `every-doc-${doc.id}` }, doc.name), count = el('span.quiet.num', {}, doc.count ? `${doc.count} ${doc.count === 1 ? 'page' : 'pages'}` : 'Found by its name');
      const head = el('div.every-doc', { onclick: () => openAt(doc, doc.hits[0]) }, icon('file'), name, count);
      const rows = doc.hits.map(h => option(`${doc.id}/${h.page}`, () => openAt(doc, h),
        el('span.every-line', { dir: h.rtl ? 'rtl' : 'ltr' }, ...h.parts.map((s, i) => i % 2 ? el('strong', {}, s) : s)), el('span.every-page.quiet.num', {}, `Page ${h.page + 1}`)));
      if (!doc.count) rows.push(option(doc.id, () => openAt(doc), el('span.every-line.quiet', {}, 'Open this file')));
      const rest = doc.count - doc.hits.length;
      if (rest > 0) rows.push(option(`${doc.id}/more`, () => more(doc), el('span.every-line.every-more', {}, `Show ${Math.min(10, rest)} more ${Math.min(10, rest) === 1 ? 'page' : 'pages'}`)));
      return el('div.every-group', { role: 'group', 'aria-labelledby': name.id }, head, ...rows);
    });
    const top = list.scrollTop; list.replaceChildren(...groups); list.scrollTop = top;
    mark(shown.some(o => o.key === chosen) ? chosen : shown[0]?.key ?? null);
  }
  const soon = () => { drawing ||= setTimeout(draw, 30); };

  let fresh = [], still = false; // `still`: more is being read, so nothing found may not be the last word
  const tell = (text = '') => { if (said.textContent !== text) said.textContent = text; said.hidden = !text; };
  const seek = connect(worker, {
    found({ n, doc }) {
      if (n !== asked) return;
      // What was on screen for the words before stays until there is something to put in its place.
      if (replaced) { replaced = false; found = fresh; chosen = null; list.scrollTop = 0; }
      const at = found.findIndex(o => doc.rank > o.rank || doc.rank === o.rank && doc.opened > o.opened); found.splice(at < 0 ? found.length : at, 0, doc); tell(); soon();
    },
    finished({ n, docs, short }) {
      if (n !== asked) return;
      if (replaced) { found = fresh; chosen = null; }
      draw(); // all of it, before it is said to be done
      d.dataset.done = `=${last}`; // which words are answered
      tell(!docs ? 'There are no PDFs here yet. Open one, and it can be searched.' : !field.value.trim() ? 'Search the words and the names of the PDFs kept here.' : short ? 'Type at least two letters.' : found.length ? '' : still ? 'Nothing found yet.' : 'Nothing found.');
    },
  });
  // `keep` is for the same words over again, after another PDF was read: what was picked stays picked.
  function look(keep = false) {
    clearTimeout(timer); timer = 0; last = field.value; const n = ++asked; fresh = []; replaced = true;
    const was = chosen, open = keep ? new Map(found.map(o => [o.id, o.hits.length])) : null;
    seek.call('search', { q: field.value, n }).then(async () => {
      if (!open || n !== asked) return;
      for (const doc of found) if (open.get(doc.id) > doc.hits.length) doc.hits.push(...await seek.call('more', { id: doc.id, from: doc.hits.length, n }));
      if (n === asked) { chosen = was; draw(); }
    }, e => { console.warn('Search stopped:', e.message); tell('The search did not work. Close it and try again.'); });
  }

  let again = 0;
  const news = new BroadcastChannel(CHANNEL);
  news.onmessage = ({ data }) => {
    if (data.learned) { clearTimeout(again); again = setTimeout(() => look(true), 150); return; }
    still = data.reading > 0; reading.textContent = still ? data.of === 1 ? 'Reading 1 PDF' : `Reading ${data.reading} of ${data.of} PDFs` : ''; reading.hidden = !still;
    if (!still && said.textContent === 'Nothing found yet.') tell('Nothing found.');
  };
  reading.hidden = said.hidden = true;

  field.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(look, 80); });
  field.addEventListener('keydown', e => {
    const i = shown.findIndex(o => o.key === chosen), to = { ArrowDown: i + 1, ArrowUp: i - 1, PageDown: Math.min(shown.length - 1, i + 6), PageUp: Math.max(0, i - 6) }[e.key];
    if (to !== undefined) { e.preventDefault(); if (shown.length) mark(shown[(to + shown.length) % shown.length].key, true); }
    else if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); if (timer) look(); else shown[i]?.run(); }
  });
  d.addEventListener('keydown', e => { if (e.ctrlKey && e.shiftKey && e.code === 'KeyF') { e.preventDefault(); d.close(); } });
  const appear = closesBeside(d);
  d.addEventListener('close', () => {
    d.remove(); box = null; asked++; hurry(false); clearTimeout(timer); clearTimeout(drawing); clearTimeout(again); news.close(); worker.terminate();
    if (before?.isConnected && document.activeElement === document.body) before.focus({ preventScroll: true });
  });
  await styled;
  if (box !== d) return;
  document.body.append(d); appear(); field.focus(); field.select();
  look(); hurry(true); learn(app);
}
