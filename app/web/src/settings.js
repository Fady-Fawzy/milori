// Small choices that must be ready before the first paint. Notes and reading positions live in IndexedDB.
const KEY = 'settings';
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { return {}; } };
let values = { theme: 'auto', ...read() };

export const settings = {
  get: k => values[k],
  set(k, v) { values = { ...read(), [k]: v }; localStorage.setItem(KEY, JSON.stringify(values)); if (k === 'theme' || k === 'look') applyTheme(); },
};
const dark = matchMedia('(prefers-color-scheme: dark)'), plain = matchMedia('(prefers-reduced-transparency: reduce)');
export const lookNow = () => values.look ?? (plain.matches ? 'solid' : 'glass'); // glass, unless this computer asks for less of what can be seen through
export function applyTheme() {
  const t = values.theme ?? 'auto';
  document.documentElement.dataset.theme = t === 'auto' ? (dark.matches ? 'dark' : 'light') : t;
  document.documentElement.dataset.look = lookNow();
}
for (const q of [dark, plain]) q.addEventListener('change', applyTheme);
addEventListener('storage', e => { if (e.key === KEY) { values = { theme: 'auto', ...read() }; applyTheme(); } });
