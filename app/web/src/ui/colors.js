// The colours of ink, and the round buttons that offer them.
import { el } from '../lib/dom.js';
import { icon } from './icons.js';

export const COLORS = { pen: [['#1f3fa8', 'Blue'], ['#c62828', 'Red'], ['#1c1f1e', 'Black'], ['#2f8a3c', 'Green'], ['#e0700f', 'Orange'], ['#6a3fb5', 'Violet'], ['#8a5a2b', 'Brown']],
  highlighter: [['#ffe14d', 'Yellow'], ['#b4ec6b', 'Lime'], ['#ffa8c9', 'Pink'], ['#8fd8ff', 'Sky'], ['#ffc066', 'Apricot'], ['#d0b3ff', 'Lilac'], ['#86e8d0', 'Mint']] };
export const nameOf = c => Object.values(COLORS).flat().find(([v]) => v === c)?.[1] ?? `Colour ${c}`;

export const dot = (color, now, onclick) => el(`button.dab${now ? '.is-on' : ''}`, { type: 'button', 'data-tip': nameOf(color), 'aria-label': nameOf(color), 'aria-pressed': String(now), onclick }, Object.assign(el('i'), { style: `--c:${color}` }));
// All colours of one kind of ink, and a way to any other. `input` is the browser's own colour field; it stays the same one, so its window stays open.
export function palette(kind, color, pick, input) {
  const all = COLORS[kind], other = color && !all.some(([c]) => c === color);
  return [...all.map(([c]) => dot(c, c === color, () => pick(c))), el(`label.dab.own${other ? '.is-on' : ''}`, { 'data-tip': 'Another colour' }, Object.assign(el('i', {}, icon('plus')), { style: other ? `--c:${color}` : '' }), input)];
}
// Puts new buttons in the place of old ones, and the keyboard back on the one it was on.
export function renew(box, ...items) { const was = box.contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') : null; box.replaceChildren(...items); if (was) box.querySelector(`[aria-label="${was}"]`)?.focus(); }
