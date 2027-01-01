// What can be done with ink chosen by the lasso: a small strip beside it, with the colours one press away, and the keyboard.
import { lens } from './lens.js';
import { el, $ } from '../lib/dom.js';
import { icon } from './icons.js';
import { run } from '../shortcuts.js';
import { layerOf } from '../ink/shape.js';
import { palette, renew } from './colors.js';

const KINDS = [['pen', 'Pen colour'], ['highlighter', 'Highlighter colour']];
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

// `also` says what else can be done with these strokes: a list of [words, icon, what it does].
export function chosenStrip({ lasso, desk, also = () => [] }) {
  const dab = el('button.dab', { type: 'button', 'data-tip': 'Colour', 'aria-label': 'Colour', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', onclick: () => pick() }, el('i'));
  const act = (name, sign, text) => el('button.btn', { type: 'button', 'data-tip': text, 'data-command': name, 'aria-label': text, onclick: () => run(name) }, icon(sign));
  const others = el('span.others'), strip = el('div.float.chosen', { hidden: true, role: 'toolbar', 'aria-label': 'Chosen ink' }, others, dab, act('copy-chosen', 'copy', 'Copy'), act('duplicate', 'twin', 'Duplicate'), act('delete', 'trash', 'Delete'));
  const said = el('div.unseen', { role: 'status' }); // tells a screen reader what was chosen
  document.body.append(strip, said); lens(strip);
  let bar = () => null, opener = dab, hues = null, asked = 0, telling = 0, size = null, offered = ''; // the strip hardly ever changes its size, so it is measured once; asking again would hold up the frame in which ink is let go

  const offers = strokes => [...also(strokes), ...(strokes.length < 2 ? [] : [lasso.tied ? ['Ungroup (Ctrl+Shift+G)', 'loose', () => run('ungroup')] : ['Group (Ctrl+G)', 'tie', () => run('group')]])];
  const colorsOf = kind => [...new Set(lasso.strokes.filter(s => layerOf(s.tool) === layerOf(kind) && s.tool !== 'picture').map(s => s.color))];
  function looks() { // one colour, or a slice of each
    const all = [...new Set(lasso.strokes.filter(s => s.tool !== 'picture').map(s => s.color))].slice(0, 6), part = 100 / all.length;
    return all.length > 1 ? `conic-gradient(${all.map((c, i) => `${c} ${i * part}% ${(i + 1) * part}%`).join()})` : all[0] ?? 'transparent';
  }
  function place() {
    const [l, t, r, b] = lasso.rect, [w, h] = size ??= [strip.offsetWidth, strip.offsetHeight], top = 56, x = Math.max(8, Math.min(innerWidth - w - 8, (l + r) / 2 - w / 2));
    const q = bar(), under = (from, to) => q && q.top > innerHeight / 2 && from < q.right && to > q.left ? q.top - 8 : innerHeight - 8, floor = under(x, x + w); // not over the writing bar
    const y = t - h - 12 >= top ? Math.min(t - h - 12, floor - h) : b + 12 + h <= floor ? b + 12 : Math.max(top, Math.min(floor - h, t + 12));
    strip.style.translate = `${Math.round(x)}px ${Math.round(y)}px`; if (!hues) return; // moved as it is, without being painted anew
    const W = hues.offsetWidth, H = hues.offsetHeight, X = Math.max(8, Math.min(innerWidth - W - 8, x + w / 2 - W / 2)), low = under(X, X + W) - H;
    const up = y - H - 8, down = y + h + 8, best = (y >= b ? [down, up] : [up, b + 8, down]).find(v => v >= top && v <= low) ?? Math.max(8, Math.min(innerHeight - H - 8, down)); hues.style.translate = `${Math.round(X)}px ${Math.round(best)}px`; // where the ink stays in view, if there is room
  }
  function refresh() {
    clearTimeout(telling); telling = setTimeout(tell, 300);
    if (!lasso.any) { close(); if (strip.contains(document.activeElement)) desk.focus({ preventScroll: true }); strip.hidden = true; return; }
    const away = lasso.busy || !lasso.seen; strip.hidden = false; hide(away); if (away) return;
    const more = offers(lasso.strokes), said = more.map(m => m[0]).join(); if (said !== offered) { offered = said; size = null; others.replaceChildren(...more.map(([text, sign], i) => el('button.btn', { type: 'button', 'data-tip': text, 'aria-label': text, onclick: () => offers(lasso.strokes)[i]?.[2]() }, icon(sign)))); }
    const plain = lasso.strokes.every(s => s.tool === 'picture'); if (dab.hidden !== plain) { dab.hidden = plain; size = null; } // a picture has no colour to choose
    dab.firstChild.style.setProperty('--c', looks()); paint(); place();
  }
  function tell() { const n = lasso.strokes.length, text = n ? `${n} ${n === 1 ? 'stroke' : 'strokes'} chosen` : ''; if (said.textContent !== text) said.textContent = text; }
  const hide = away => { for (const e of [strip, hues]) if (e) { e.classList.toggle('away', away); e.inert = away && !e.contains(document.activeElement); } }; // out of sight, out of reach of the Tab key
  // Going away happens at once. Coming back waits two frames, so the ink itself is on the screen first.
  function follow() { if (!lasso.any || lasso.busy) return refresh(); asked ||= requestAnimationFrame(() => requestAnimationFrame(() => { asked = 0; refresh(); })); }

  // A click leaves the keyboard on the page, so the arrow keys go on moving the ink.
  const quiet = box => { box.addEventListener('mousedown', e => { if (!e.target.closest('.own')) e.preventDefault(); }); return box; };
  quiet(strip);

  /* Colours */
  function pick(from = dab) {
    if (hues) return close(); if (!lasso.strokes.some(s => s.tool !== 'picture')) return; opener = from;
    hues = el('div.float.hues', { role: 'dialog', 'aria-label': 'Colour of the chosen ink' }, ...KINDS.map(([kind, name]) => {
      const input = el('input', { type: 'color', 'aria-label': `Another ${name.toLowerCase()}` }); input.addEventListener('change', () => lasso.recolor(kind, input.value));
      return Object.assign(el('div.colors', { role: 'group', 'aria-label': name }), { kind, input });
    }));
    document.body.append(quiet(hues)); opener.setAttribute('aria-expanded', 'true'); dab.classList.add('is-open'); refresh(); if (document.activeElement?.matches(':focus-visible')) ($('.dab.is-on:not(.own)', hues) ?? $('.colors:not([hidden]) .dab', hues))?.focus();
  }
  function paint() {
    for (const box of hues?.children ?? []) { const now = colorsOf(box.kind), one = now.length === 1 ? now[0] : null; box.hidden = !now.length; if (one) box.input.value = one; renew(box, ...palette(box.kind, one, c => lasso.recolor(box.kind, c), box.input)); }
  }
  function close(refocus) { if (!hues) return; if (refocus || hues.contains(document.activeElement)) opener.focus({ preventScroll: true }); hues.remove(); hues = null; opener.setAttribute('aria-expanded', 'false'); dab.classList.remove('is-open'); }
  addEventListener('pointerdown', e => { if (hues && !hues.contains(e.target) && !e.target.closest('.dab')) close(); }, true);

  lasso.addEventListener('changed', follow); addEventListener('resize', () => { size = null; refresh(); });
  desk.addEventListener('scroll', () => { if (lasso.any) hide(true); }, { passive: true }); // back when the page comes to rest

  addEventListener('keydown', e => {
    if (e.defaultPrevented || e.isComposing || !lasso.any || e.key !== 'Escape' && !lasso.seen || $('dialog[open]')) return;
    if (e.key === 'Escape') { e.preventDefault(); if (hues) close(true); else lasso.clear(); return; }
    const by = ARROWS[e.key]; if (!by || e.ctrlKey || e.metaKey || e.altKey || e.target !== desk && e.target !== document.body) return;
    e.preventDefault(); const far = e.shiftKey ? 10 : 1; lasso.nudge(by[0] * far, by[1] * far);
  });
  return { pick, looks, away: () => hide(true), avoid(where) { bar = where; } };
}
