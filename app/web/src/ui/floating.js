// Menus, dialogs, tooltips and short messages.
import { el, $ } from '../lib/dom.js';
import { icon } from './icons.js';
import { keyOf } from '../shortcuts.js';

/* Menu. Items: { label, key, run, on, off } or 'line' or an element of its own. With `beside` it opens at its button. */
let menu = null;
export function closeMenu(refocus) { if (!menu) return; const m = menu; menu = null; m.box.remove(); m.button.setAttribute('aria-expanded', 'false'); m.button.classList.remove('is-on'); if (refocus) m.button.focus(); }
export function toggleMenu(button, items, title, beside = false) {
  if (menu) return closeMenu(true);
  const box = el('div.float.menu', { role: 'menu', 'aria-label': 'Menu' });
  if (title) box.append(el('div.file', { dir: 'auto' }, title));
  for (const it of items) {
    if (it === 'line') box.append(el('hr'));
    else if (it instanceof Node) box.append(it);
    else if (it) box.append(el('button.it', { type: 'button', role: it.on === undefined ? 'menuitem' : 'menuitemradio', 'aria-checked': it.on === undefined ? null : String(it.on), tabIndex: -1, disabled: it.off, onclick: () => { closeMenu(true); it.run(); } },
      el('span', {}, it.label), it.on ? icon('check') : el('kbd', {}, it.key ?? '')));
  }
  document.body.append(box);
  if (beside && !matchMedia('(max-width: 640px)').matches) {
    const b = button.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight, below = b.bottom + 4 + h <= innerHeight - 8;
    Object.assign(box.style, { right: 'auto', left: Math.max(8, Math.min(innerWidth - w - 8, beside === 'start' ? b.left : b.right - w)) + 'px', transformOrigin: beside === 'start' ? '0 0' : '', top: Math.max(8, below ? b.bottom + 4 : b.top - h - 4) + 'px' });
  }
  menu = { box, button };
  button.setAttribute('aria-expanded', 'true'); button.classList.add('is-on');
  const stops = () => [...box.querySelectorAll('button:enabled,input')];
  stops()[0]?.focus();
  box.addEventListener('keydown', e => {
    const all = stops(), i = all.indexOf(document.activeElement), go = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: all.length - 1 }[e.key];
    if (go !== undefined && !(e.target.tagName === 'INPUT' && /Home|End/.test(e.key))) { e.preventDefault(); all[(go + all.length) % all.length].focus(); }
    if (e.key === 'Escape') { e.preventDefault(); closeMenu(true); }
    if (e.key === 'Tab') closeMenu();
  });
}
addEventListener('pointerdown', e => { if (menu && !menu.box.contains(e.target) && !menu.button.contains(e.target)) closeMenu(); }, true);
addEventListener('blur', () => closeMenu());

// A press beside a dialog closes it, but not the second press of a double click on what opened it: that one would take it away as it came.
export function closesBeside(box) {
  let shown = Infinity; box.addEventListener('pointerdown', e => { if (e.target !== box || e.timeStamp - shown < 500) return; const r = box.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) box.close(); });
  return () => { box.showModal(); shown = performance.now(); };
}

/* Dialog. Resolves with the chosen action's value, the typed text, or null when dismissed. */
export function ask({ title, text, body, field, error, actions }) {
  return new Promise(resolve => {
    const input = field && el('input.field', { type: field.type ?? 'text', placeholder: field.placeholder ?? '', value: field.value ?? '', autocomplete: 'off', spellcheck: false, 'aria-label': field.label, 'aria-invalid': error ? 'true' : null, 'aria-describedby': error ? 'ask-error' : null });
    let result = null;
    const box = el('dialog.float.panel', { 'aria-labelledby': 'ask-title' }, el('form', { method: 'dialog', onsubmit: e => { const a = actions[+e.submitter?.value] ?? actions.at(-1); result = input && a.value === undefined ? input.value : a.value ?? null; } },
      el('h2', { id: 'ask-title' }, title), text && el('p.quiet', {}, text), body, input, error && el('p.bad', { id: 'ask-error', role: 'alert' }, error),
      actions && el('div.acts', {}, ...actions.map((a, i) => el(`button.btn.${a.main ? 'primary' : 'plain'}`, { type: 'submit', value: String(i), autofocus: a.main && !input }, a.label)))));
    // Enter in the field must press the main button, not the first one.
    input?.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('.primary', box).click(); } });
    box.addEventListener('close', () => { box.remove(); resolve(result); });
    const show = closesBeside(box); document.body.append(box); show(); input?.focus(); if (!input) box.scrollTop = 0; // in a low window it begins with its title, not with its last button
  });
}

/* Tooltip: one element, shared. Buttons carry data-tip and, for a shortcut, data-command. */
const tip = el('div.tip', { role: 'tooltip', id: 'tip', hidden: true });
let timer = 0;
const hide = () => { clearTimeout(timer); tip.hidden = true; };
function show(b) {
  if (!b.checkVisibility()) return; // gone while it was waited for
  const key = keyOf(b.dataset.command);
  tip.replaceChildren(b.dataset.tip, ...(key ? [el('kbd', {}, key)] : []));
  if (!tip.isConnected) document.body.append(tip);
  tip.hidden = false;
  const r = b.getBoundingClientRect(), t = tip.getBoundingClientRect();
  tip.style.left = Math.min(innerWidth - t.width - 8, Math.max(8, r.left + r.width / 2 - t.width / 2)) + 'px';
  tip.style.top = (r.bottom + 8 + t.height > innerHeight ? r.top - t.height - 8 : r.bottom + 8) + 'px';
}
const over = (e, delay) => { const b = e.target.closest?.('[data-tip]'); hide(); if (b && !menu) timer = setTimeout(show, delay, b); };
document.addEventListener('pointerover', e => { if (e.pointerType === 'mouse' && !e.buttons) over(e, 450); });
document.addEventListener('focusin', e => { if (e.target.matches(':focus-visible')) over(e, 0); });
for (const t of ['pointerdown', 'focusout', 'keydown']) document.addEventListener(t, hide, true);

/* A short message at the bottom. It says what happened and can offer one action. */
let toast = null;
export const said = () => toast?.isConnected ? toast.querySelector('.grow').textContent : '';
export function say(text, { action, run, also, stay = 4000, bad = false } = {}) { // `also`: one more, as [words, what it does]
  toast?.remove();
  const box = toast = el(`div.float.toast`, { role: bad ? 'alert' : 'status' }, el('span.grow', {}, text), ...[also, action && [action, run]].filter(Boolean).map(([words, run]) => el('button.btn', { type: 'button', onclick: () => { box.remove(); run(); } }, words)));
  document.body.append(box);
  if (stay) setTimeout(() => box.remove(), stay);
  return box;
}
