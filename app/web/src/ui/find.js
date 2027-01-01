// Searching the PDF. The worker reads the pages, counts, and says where the matches lie. Here they are painted on one
// picture for each page in sight, so scrolling costs the same with one mark or a thousand.
import { lens } from './lens.js';
import { el } from '../lib/dom.js';
import { icon } from './icons.js';
import { run } from '../shortcuts.js';
import { query } from '../reader/fold.js';

const COVER = 60; // what the search bar hides at the top of the page
const AREA = 2e6; // pixels in the picture of one page's marks
const number = n => String(n).replace(/\B(?=(\d{3})+$)/g, ','); // the browser's own way takes 50 ms the first time

export function finder({ viewport, desk, button, pdf }) { // pdf() answers with the open document
  let bar = null, field, told, back, on, wanted = '', turn = 0, aim = 0, timer = 0, telling = 0;
  let counts = [], total = 0, letters = false, done = false, here = null, news = [];
  const drawn = new Map(); // page -> its view, its marks and the picture of them
  const ask = (name, args) => pdf().call(name, { wanted, rotation: viewport.rotation, ...args });

  /* Marks */
  function wash(i) { const d = drawn.get(i); if (!d) return; drawn.delete(i); d.canvas.remove(); d.canvas.width = 0; }
  function paint(i) {
    const d = drawn.get(i); if (!d) return; const [w, h] = viewport.sizeOf(i), k = Math.min(viewport.scale * viewport.dpr, Math.sqrt(AREA / (w * h))), n = here?.page === i ? here.n : -1, c = d.canvas, W = Math.round(w * k), H = Math.round(h * k);
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; } const g = c.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, W, H); g.setTransform(W / w, 0, 0, H / h, 0, 0); d.k = k; d.n = n;
    for (const one of [false, true]) { g.beginPath(); for (let j = 0; j < d.list.length; j += 9) if (d.list[j] === n === one) { g.moveTo(d.list[j + 1], d.list[j + 2]); for (let q = 3; q < 9; q += 2) g.lineTo(d.list[j + q], d.list[j + q + 1]); g.closePath(); } g.fillStyle = one ? '#ffab4a' : '#ffe970'; g.fill(); }
  }
  const light = () => { for (const [i, d] of drawn) if (d.n !== (here?.page === i ? here.n : -1)) paint(i); };
  // The places on a page are asked for once, whether they are wanted for the marks or to go there.
  const placed = new Map(), places = i => { const key = `${viewport.rotation}/${i}`; let p = placed.get(key); if (!p) { if (placed.size > 40) placed.clear(); placed.set(key, p = ask('places', { page: i })); p.catch(() => placed.delete(key)); } return p; };
  async function mark(i) {
    for (const [j, d] of drawn) if (viewport.view(j) !== d.view) wash(j);
    const view = viewport.view(i), mine = turn; if (!on || !wanted || !counts[i] || !view || drawn.has(i)) return;
    const found = await places(i).catch(() => null); if (!found || mine !== turn || viewport.view(i) !== view || drawn.has(i)) return;
    const canvas = document.createElement('canvas'); canvas.className = 'hits'; canvas.addEventListener('contextrestored', () => { if (drawn.get(i)?.canvas === canvas) paint(i); }); drawn.set(i, { view, canvas, list: found.list }); paint(i); const under = view.el.querySelector('.over'); if (under) under.before(canvas); else view.el.append(canvas);
  }
  viewport.addEventListener('drawn', e => mark(e.detail));
  viewport.addEventListener('rest', () => { for (const [i, d] of drawn) { const [w, h] = viewport.sizeOf(i), k = Math.min(viewport.scale * viewport.dpr, Math.sqrt(AREA / (w * h))); if (k / d.k > 1.2 || k / d.k < .6) paint(i); } });

  /* Looking */
  function stop() { turn++; clearTimeout(timer); timer = 0; for (const go of news.splice(0)) go(); for (const i of [...drawn.keys()]) wash(i); placed.clear(); counts = []; total = 0; letters = done = false; }
  async function look() {
    const next = query(field.value); if (next === wanted && counts.length) { clearTimeout(timer); timer = 0; return; }
    // Typing more letters goes on from the match in view, or else from what is on screen.
    const p = viewport.place, from = here?.box && viewport.sees(here.page, here.box, COVER) ? { page: here.page, y: here.box[1] } : { page: p.page, y: p.y * viewport.sizeOf(p.page)[1] };
    stop(); wanted = next; here = null; aim++; tell(true); if (!wanted || !viewport.count) return;
    const mine = turn; await Promise.race([pdf().read, new Promise(r => setTimeout(r, 2000))]); if (mine !== turn) return; // words that were read from pictures count from the first page on
    try {
      for (const [a, b] of [[from.page, viewport.count], [0, from.page]]) for (let i = a; i < b;) {
        const r = await ask('find', { from: i, to: b }); if (mine !== turn) return; letters ||= r.letters;
        const first = i; for (const c of r.counts) { counts[i++] = c; total += c; }
        for (let j = first; j < i && !here; j++) if (counts[j]) {
          if (j !== from.page) { go(j, 0); break; }
          const { box } = await places(j); if (mine !== turn) return; for (let n = 0; n < counts[j] && !here; n++) if (box[4 * n + 3] > from.y) go(j, n);
        }
        for (const v of viewport.views) mark(v.i);
        for (const go of news.splice(0)) go(); tell();
      }
      if (!here && counts[from.page]) go(from.page, 0);
    } catch (e) { if (mine !== turn) return; console.warn('Search stopped:', e.message); }
    done = true; for (const go of news.splice(0)) go(); tell(true); if (!total && !letters) api.blank?.();
  }
  // Words were read from the picture of a page: it is counted and marked again, and the rest of the search stays as it is.
  async function learned(page) {
    for (const key of placed.keys()) if (key.endsWith(`/${page}`)) placed.delete(key);
    if (!on || !wanted || counts[page] === undefined) return; const mine = turn, r = await ask('find', { from: page, to: page + 1 }).catch(() => null); if (!r || mine !== turn) return;
    total += r.counts[0] - counts[page]; counts[page] = r.counts[0]; letters ||= r.letters; if (here?.page === page && here.n >= counts[page]) here = null;
    wash(page); mark(page); if (!here && done && counts[page]) go(page, 0); else tell(true);
  }
  async function go(page, n) {
    const mine = ++aim, at = here = { page, n, box: null }; light(); tell(true);
    const found = await places(page).catch(() => null); if (mine !== aim || here !== at || !found) return; const box = [...found.box.subarray(4 * n, 4 * n + 4)]; if (box.length < 4 || !box.every(Number.isFinite)) return;
    at.box = box; viewport.show(page, box, COVER);
  }
  async function step(way) {
    if (!on) return open(); if (timer || query(field.value) !== wanted) return void look(); if (!here) return;
    const mine = turn, now = ++aim; let { page, n } = here; n += way;
    while (n < 0 || n >= counts[page]) {
      page = (page + way + viewport.count) % viewport.count;
      while (counts[page] === undefined) { if (done) return; await new Promise(r => news.push(r)); if (mine !== turn || now !== aim) return; } // not read yet
      n = way > 0 ? 0 : counts[page] - 1;
    }
    go(page, n);
  }

  /* The bar */
  function tell(now = false) {
    if (!now) { telling ||= setTimeout(() => tell(true), 100); return; } clearTimeout(telling); telling = 0;
    const none = !!wanted && done && !total; let text = '';
    if (none) text = letters ? 'No results' : 'No text in this PDF'; else if (wanted && !done) text = total ? `${number(total)} so far` : 'Searching';
    else if (here) { let k = here.n + 1; for (let i = 0; i < here.page; i++) k += counts[i]; text = `${number(k)} of ${number(total)}`; }
    if (told.textContent !== text) told.textContent = text; told.classList.toggle('bad', none); field.setAttribute('aria-invalid', String(none));
    for (const b of bar.querySelectorAll('.step')) b.disabled = !here;
  }
  function build() {
    const key = e => {
      if (e.isComposing) return;
      if (e.key === 'Enter' && e.target === field) { e.preventDefault(); step(e.shiftKey ? -1 : 1); } else if (e.key === 'F3') { e.preventDefault(); e.stopPropagation(); step(e.shiftKey ? -1 : 1); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    };
    const step_ = (name, tip, label) => el('button.btn.step', { type: 'button', 'data-tip': tip, 'data-command': `find-${name}`, 'aria-label': label, disabled: true, onclick: () => run(`find-${name}`) }, icon(name === 'next' ? 'down' : 'up'));
    field = el('input.field', { type: 'text', placeholder: 'Search', 'aria-label': 'Search in this PDF', dir: 'auto', autocomplete: 'off', spellcheck: false, enterKeyHint: 'search', maxLength: 200, oninput: () => { clearTimeout(timer); timer = setTimeout(look, 90); } });
    told = el('output.num', { role: 'status' });
    bar = el('div.float.find', { role: 'search', 'aria-label': 'Search', hidden: true, onkeydown: key }, field, told, step_('previous', 'Previous match', 'Previous match'), step_('next', 'Next match', 'Next match'), el('button.btn', { type: 'button', 'data-tip': 'Close', 'aria-label': 'Close the search', onclick: close }, icon('close')));
    desk.before(bar); lens(bar);
  }
  const chosen = () => { const s = getSelection(), n = s?.anchorNode; return s && !s.isCollapsed && (n.nodeType === 1 ? n : n.parentElement)?.closest('.text') ? s.toString().normalize('NFKC').replace(/\s+/g, ' ').trim().slice(0, 100) : ''; };
  function open(given) {
    if (!bar) build(); const words = given ?? chosen();
    if (!on) { on = true; bar.hidden = false; back = document.activeElement; button.classList.add('is-on'); button.setAttribute('aria-expanded', 'true'); }
    if (words) field.value = words; field.focus({ preventScroll: true }); field.select(); look();
  }
  function close() {
    if (!on) return; on = false; stop(); wanted = ''; here = null; aim++; bar.hidden = true; button.classList.remove('is-on'); button.setAttribute('aria-expanded', 'false');
    (back === button ? button : desk).focus({ preventScroll: true });
  }
  const api = { learned, seek(words) { open(); field.value = words; look(); }, open, close, step, toggle: () => on ? close() : open(), get on() { return !!on; }, get words() { return chosen() || (on ? field.value : ''); },
    renew() { if (!on) return; stop(); wanted = ''; here = null; aim++; look(); } }; // another PDF was opened
  return api;
}
