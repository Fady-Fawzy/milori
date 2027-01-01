// The tools panel (Ctrl+K): everything Milori can do, in one place. It opens on a few signs with one or two words each, and says in one
// sentence what the marked one does. Typing narrows it down to a plain list, in English or Arabic; a number goes to that page, and
// anything else can be looked for in the PDF. So nobody has to know what to type, and nobody has to read ten explanations.
import { el } from '../lib/dom.js';
import { icon } from './icons.js';
import { keyOf, run } from '../shortcuts.js';
import { closesBeside } from './floating.js';

const ACROSS = 5; // signs in a row
// The signs, in their places, so that the hand finds them again. Above what is done with a page, below what is for learning and showing.
const WITH = ['snip', 'save-pdf', 'everywhere', 'plot', 'photos', 'cards', 'test', 'replay', 'present', 'scan-words'], WITHOUT = ['snip', 'plot', 'replay', 'own-board', 'open-file', 'open-address', 'photos', 'everywhere', 'settings'];
const SHORT = { snip: 'Snip', 'save-pdf': 'Save PDF', everywhere: 'Search all', plot: 'Graph', photos: 'Photos', cards: 'Learn', test: 'Test', replay: 'Replay', present: 'Present', 'own-board': 'Whiteboard', 'open-file': 'Open file', 'open-address': 'Web address', settings: 'Settings' };
const WHY = { 'own-board': 'A board without edges that needs no file, as it was left', 'open-file': 'A PDF, Word, PowerPoint, Excel or a picture', 'open-address': 'A PDF from a link', settings: 'Glass, and writing with a finger' };

const plain = s => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f\u064b-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
const say = v => typeof v === 'function' ? v() : v;

// `lists()` gives { tools, orders, recent }: tools with a sentence on what they do, plain orders, and the PDFs read last. `page` and `find` take what was typed.
export function toolsPanel({ lists, count, page, find, open }) {
  let box = null;
  async function show() {
    if (box) return close(); if (document.querySelector('dialog[open]')) return;
    const { tools, orders, recent } = lists(), hint = count() ? 'Find a tool, a page or a word' : 'Find a tool or a PDF', field = el('input.field', { type: 'text', placeholder: hint, autocomplete: 'off', spellcheck: false, role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'tools-list', 'aria-label': hint }), list = el('div.tools-list', { id: 'tools-list', role: 'listbox', 'aria-label': 'Tools' }), about = el('p.tools-about', { 'aria-hidden': 'true' });
    const full = t => ({ ...t, label: say(t.label), why: say(t.why) ?? WHY[t.name], short: say(t.short) ?? SHORT[t.name], key: keyOf(t.name), run: () => run(t.name) }), it = { tools: tools.map(full), orders: orders.map(full), files: [] };
    const signs = () => { const all = [...it.tools, ...it.orders], places = count() ? WITH : WITHOUT; return [...places.map(n => all.find(t => t.name === n)).filter(Boolean), ...(count() ? it.tools.filter(t => !places.includes(t.name)) : [])].map(t => ({ ...t, sign: true })); };
    let shown = [], at = 0;
    const row = (t, i) => el(t.sign ? 'button.tool.sign' : 'button.tool', { type: 'button', role: 'option', id: `tool-${i}`, tabIndex: -1, 'aria-selected': String(i === at), 'aria-label': t.sign ? `${t.label}. ${t.why ?? ''}` : null, onclick: () => pick(i), onpointermove: e => { if (i !== at && e.pointerType !== 'touch') mark(i); } }, el('span.tool-icon', {}, icon(t.icon ?? 'right')), el('strong', { dir: 'auto' }, t.sign ? t.short ?? t.label : t.label), t.note && el('span.quiet', {}, t.note), !t.sign && t.key && el('kbd', {}, t.key));
    const mark = (i, seen) => {
      at = Math.max(0, Math.min(shown.length - 1, i)); for (const e of list.querySelectorAll('[aria-selected="true"]')) e.setAttribute('aria-selected', 'false'); const e = list.querySelector(`#tool-${at}`), t = shown[at]; e?.setAttribute('aria-selected', 'true'); if (e) field.setAttribute('aria-activedescendant', e.id); if (seen) e?.scrollIntoView({ block: 'nearest' });
      about.hidden = !shown[0]?.sign; about.replaceChildren(t?.why ?? (t?.sign ? t.label : 'Read last'), ...(t?.sign && t.key ? [el('kbd', {}, t.key)] : []));
    };
    const fits = (t, words) => { const all = plain(`${t.label} ${t.short ?? ''} ${t.why ?? ''} ${t.words ?? ''}`); return words.every(w => all.includes(w)); }, first = (t, words) => plain(`${t.label} ${t.short ?? ''}`).split(' ').some(w => w.startsWith(words[0])) ? 0 : plain(t.words ?? '').split(' ').includes(words[0]) ? 1 : 2; // a name first, then the very word, then part of one
    function look() {
      const typed = field.value.trim(), words = plain(typed).split(/\s+/).filter(Boolean), n = /^\d+$/.test(plain(typed)) ? +plain(typed) : 0; at = 0;
      if (!words.length) shown = [...signs(), ...(count() ? [] : it.files.slice(0, 3))];
      else shown = [...(n && count() && n <= count() ? [{ label: `Go to page ${n}`, icon: 'down', run: () => page(n - 1) }] : []), ...[...it.tools, ...it.orders].filter(t => fits(t, words)).sort((a, b) => first(a, words) - first(b, words)), ...it.files.filter(t => fits(t, words)), ...(count() ? [{ label: `Find “${typed}” in this PDF`, icon: 'search', run: () => find(typed) }] : []), ...it.tools.filter(t => t.typed).map(t => t.typed(typed))];
      list.replaceChildren(...(shown.length ? shown.map(row) : [el('p.quiet', {}, 'Nothing is called that.')])); list.scrollTop = 0; mark(0);
    }
    function pick(i) { const t = shown[i]; if (!t) return; close(); t.run(); }
    // Among the signs the arrows go in all four directions, and from the last row on into the list below them.
    function step(key) {
      const n = shown.length, many = shown.filter(t => t.sign).length, side = !field.value; if (key === 'PageDown') return at + 6; if (key === 'PageUp') return at - 6;
      if (side && key === 'ArrowRight') return (at + 1) % n; if (side && key === 'ArrowLeft') return (at + n - 1) % n;
      if (key === 'ArrowDown') return at >= many ? (at + 1) % n : at + ACROSS < many ? at + ACROSS : Math.floor(at / ACROSS) < Math.floor((many - 1) / ACROSS) ? many - 1 : many < n ? many : at % ACROSS;
      if (key === 'ArrowUp') return at > many || at === many && !many ? (at + n - 1) % n : at === many ? many - 1 : at >= ACROSS ? at - ACROSS : many < n ? n - 1 : Math.min(many - 1, Math.floor((many - 1) / ACROSS) * ACROSS + at);
    }
    field.addEventListener('input', look);
    field.addEventListener('keydown', e => { const to = shown.length && !e.ctrlKey && !e.shiftKey && !e.altKey ? step(e.key) : undefined; if (to !== undefined) { e.preventDefault(); mark(to, true); } else if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); pick(at); } });
    const d = box = el('dialog.float.panel.tools', { 'aria-label': 'Tools' }, el('div.tools-field', {}, icon('search'), field), list, about), before = document.activeElement;
    d.addEventListener('close', () => { d.remove(); if (box === d) box = null; if (before?.isConnected && document.activeElement === document.body) before.focus({ preventScroll: true }); });
    d.addEventListener('keydown', e => { if (e.ctrlKey && e.code === 'KeyK') { e.preventDefault(); close(); } });
    const appear = closesBeside(d); look(); document.body.append(d); appear(); field.focus();
    it.files = (await recent().catch(() => [])).map(f => ({ label: f.name, note: `Page ${f.page + 1} of ${f.pages}`, icon: 'file', run: () => open(f.id) })); if (box === d && it.files.length && (field.value.trim() || !count())) { const was = shown[at], top = list.scrollTop; look(); const i = shown.findIndex(t => t.label === was?.label && t.note === was?.note); if (i > 0) { list.scrollTop = top; mark(i, true); } }
  }
  function close() { box?.close(); }
  return { show, close, get on() { return !!box; } };
}
