// The page's side of the one bar of tools that the window has for all panes (Kit.cs). It says what the bar should show, does what is
// pressed there, holds the same pen as the other pages, and hands on what is pasted while the mouse is over another pane.
import { closeMenu } from './floating.js';
import { settings } from '../settings.js';

const INK = 'application/x-readpdf-ink';

export function kit({ shell, calls, bar, past, viewport, styleOf, run, jump, say, doc, alone, board, view, away, menu, fit, opened, ready }) {
  const root = document.documentElement, can = () => !!doc() || alone(); let shared = false, hand = null, last = '', asked = 0, quiet = false;

  /* What the bar shows. Told once a frame at most, and only when something is different. */
  const state = () => ({ can: can(), on: bar.on, tool: bar.tool, kind: bar.kind, form: settings.get('form') ?? 'arrow', colors: bar.colors, color: bar.colors.length ? styleOf(bar.tool).color : null, undo: past.canUndo, redo: past.canRedo, page: viewport.page + 1, count: doc()?.count ?? 0, zoom: Math.round((view()?.zoom ?? 1) * 100), board: !!board()?.seen });
  const tell = () => { if (!shared) return; asked ||= requestAnimationFrame(() => { asked = 0; if (!shared) return; const now = state(), text = JSON.stringify(now); if (text === last) return; last = text; shell.send('kit', now); }); };
  const held = () => ({ on: bar.on, tool: bar.tool, kind: bar.kind }), sign = h => [h.on, h.tool, h.kind].join(); let was = '';
  const told = bar.told = () => { tell(); if (quiet || !shared || !can()) return; const now = held(); if (sign(now) === was) return; was = sign(now); shell.send('held', now); };
  past.addEventListener('changed', tell); for (const t of ['moved', 'zoomed', 'rest']) viewport.addEventListener(t, tell); for (const t of ['pointerup', 'wheel', 'keyup']) addEventListener(t, () => { if (shared) setTimeout(tell, 180); }, { capture: true, passive: true }); // also the zoom of a whiteboard

  /* The same in every hand */
  const hold = () => { if (!hand || !shared) return; was = sign(hand); quiet = true; try { bar.take(hand, can()); } finally { quiet = false; } tell(); };
  calls.hold = now => { hand = now; hold(); };
  // `lead`: what this page has in the hand is what all of them will have.
  calls.share = ({ on, lead, hand: now }) => {
    if (on !== shared) { bar.close(); closeMenu(); shared = on; root.classList.toggle('shared', on); fit(); last = was = ''; }
    if (!on) return; if (now) hand = now; if (lead && can()) { hand = null; told(); } else hold(); tell();
  };
  calls.away = () => { bar.close(); closeMenu(); away(); };
  opened(() => { hold(); tell(); });

  /* What is pressed on it */
  const tools = ['pen', 'highlighter', 'eraser', 'lasso', 'hand', 'cover'];
  calls.tool = ({ name, value }) => {
    if (name !== 'settings') bar.close(); if (name !== 'menu') closeMenu();
    if (name === 'read') { board()?.stay(); bar.use(null, false); } else if (tools.includes(name) || ['undo', 'redo', 'find', 'board', 'zoom-in', 'zoom-out'].includes(name)) run(name);
    else if (name === 'shape') run('shape', value); else if (name === 'color') bar.color(value); else if (name === 'settings') bar.settings(value); else if (name === 'menu') menu();
    else if (name === 'page') { if (doc()) jump(Math.max(0, value - 1)); } else if (name === 'previous' || name === 'next') viewport.goTo(viewport.page + (name === 'next' ? 1 : -1));
    else if (name === 'middle') document.documentElement.dispatchEvent(new MouseEvent('mouseleave')); else if (name === 'nothing') say('Nothing was copied yet. Copy words, a picture or your writing first.');
    tell();
  };

  /* Pasting goes to the pane the mouse is over, also when another one has the keyboard. */
  const panes = new BroadcastChannel('readpdf-panes'); let inside = true, relayed = false, name = null;
  root.addEventListener('mouseleave', () => { inside = false; }); addEventListener('pointermove', () => { inside = true; }, { capture: true, passive: true });
  const lay = async ({ ink, text, files }) => {
    await ready(); // what takes in copied ink may not be loaded yet
    const d = new DataTransfer(); if (ink) d.setData(INK, ink); if (text) d.setData('text/plain', text); for (const f of files) d.items.add(f);
    relayed = true; try { const at = document.activeElement; (at && !at.matches('input, textarea') ? at : document.body).dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); } finally { relayed = false; }
  };
  addEventListener('paste', async e => {
    if (!shared || inside || relayed || !e.clipboardData || e.target.closest?.('input, textarea') || document.querySelector('dialog[open]')) return; e.preventDefault(); e.stopImmediatePropagation();
    const d = e.clipboardData, data = { ink: d.getData(INK), text: d.getData('text/plain'), files: [...d.files] }, to = await shell.call('under', {}).catch(() => null); if (to && to !== name) panes.postMessage({ to, data }); else lay(data);
  }, true);
  panes.onmessage = ({ data: { to, data } }) => { if (to === name && can()) lay(data); };

  shell.call('sharing', {}).then(s => { name = s.name; if (s.on) calls.share(s); }, () => {});
}
