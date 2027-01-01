// One table of commands. Letters are read from the physical key when the layout types something else,
// so every shortcut also works with an Arabic keyboard.
const table = new Map();
// With `when`, the keys are left to the browser unless that is true.
export function command(name, run, key, when = () => true) { table.set(name, { run, key, when }); }
export const run = (name, ...a) => table.get(name)?.run(...a);
export const keyOf = name => table.get(name)?.key?.replace('Delete', 'Del') ?? '';

function chord(e) {
  let k = e.key;
  if (!e.code) k = e.keyCode >= 65 && e.keyCode <= 90 ? String.fromCharCode(e.keyCode) : k === '=' ? '+' : k;
  if (/^[a-z]$/i.test(k)) k = k.toUpperCase();
  else if (/^Key[A-Z]$/.test(e.code)) k = e.code.slice(3);
  else if (e.code === 'Equal' || e.code === 'NumpadAdd') k = '+'; else if (e.code === 'Minus' || e.code === 'NumpadSubtract') k = '-';
  else if (/^(Digit|Numpad)0$/.test(e.code)) k = '0';
  const shift = e.shiftKey && k !== '+';
  return (e.ctrlKey || e.metaKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (shift ? 'Shift+' : '') + k;
}
const typing = t => t instanceof HTMLElement && (t.isContentEditable || t.matches('textarea, select, input:not([type=range], [type=checkbox], [type=color])'));

addEventListener('keydown', e => {
  if (e.isComposing || e.defaultPrevented) return;
  const c = chord(e);
  if (typing(e.target) && c !== 'F11' && (!c.startsWith('Ctrl+') || /^Ctrl\+(Shift\+Z|[ZYA])$/.test(c))) return; // a text field undoes its own typing and selects its own text
  if (document.querySelector('dialog[open]')) return;
  for (const { key, run, when } of table.values()) if (key === c && when()) { e.preventDefault(); if (!e.repeat || /^(Ctrl\+)?[+-]$|^Ctrl\+((Shift\+)?Z|Y)$/.test(c)) run(); return; }
});
