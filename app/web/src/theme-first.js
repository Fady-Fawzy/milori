// Loaded before the page draws, so a dark window never flashes white and the glass is there from the first moment.
{
  let s = {};
  try { s = JSON.parse(localStorage.getItem('settings')) ?? {}; } catch {}
  const is = q => matchMedia(q).matches, t = s.theme ?? 'auto', d = document.documentElement.dataset;
  d.theme = t === 'auto' ? (is('(prefers-color-scheme: dark)') ? 'dark' : 'light') : t;
  d.look = s.look ?? (is('(prefers-reduced-transparency: reduce)') ? 'solid' : 'glass');
}
if (/^\?board\b/.test(location.search)) document.documentElement.classList.add('alone'); // the whiteboard by itself: the start screen is never seen first
