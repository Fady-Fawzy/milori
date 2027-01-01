// Selecting text on a page: keeps the selection steady over empty space, and offers what can be done with it.
import { app, SCREEN } from '../platform.js';
import { el } from '../lib/dom.js';
import { icon } from '../ui/icons.js';
import { say } from '../ui/floating.js';
import { lens } from '../ui/lens.js';

const clean = s => s.replace(/[\ufb00-\ufb06\ufb50-\ufdff\ufe70-\ufeff]+/g, m => m.normalize('NFKC')).replace(/\0/g, ''); // turns Arabic display shapes back into ordinary letters, and leaves ½ and m² as they are
const inPage = n => (n?.nodeType === 1 ? n : n?.parentElement)?.closest?.('.text');

export function watchSelection(box, highlight, cover, board, whole = () => true) { // whole() says whether all pages in between have their words
  const strip = el('div.float.strip', { hidden: true, role: 'toolbar', 'aria-label': 'Selected text' },
    el('button.btn', { type: 'button', 'data-tip': 'Highlight', 'data-command': 'highlighter', onclick: mark }, icon('highlighter'), 'Highlight'),
    el('button.btn', { type: 'button', 'data-tip': 'Cover', 'data-command': 'cover', onclick: () => mark(cover) }, icon('cover'), 'Cover'),
    el('button.btn', { type: 'button', 'data-tip': 'Put these words on the whiteboard', onclick: quote }, icon('board'), 'Board'),
    el('button.btn', { type: 'button', onclick: copy }, icon('copy'), 'Copy'),
    !SCREEN && el('button.btn', { type: 'button', 'data-command': 'ask', 'data-tip': 'Ask about this', onclick: ask }, icon('ask'), 'Ask'));
  document.body.append(strip); lens(strip);
  let down = false;
  const text = () => { const s = getSelection(); return s && !s.isCollapsed && inPage(s.anchorNode) ? clean(s.toString()) : ''; };
  const all = () => { if (whole()) return true; say('The words in between are still being read. Try again in a moment.', { stay: 3000 }); return false; };
  function mark(how) { if (!text().trim()) return false; if (!all()) return true; const r = getSelection().getRangeAt(0); (typeof how === 'function' ? how : highlight)(r); getSelection().removeAllRanges(); box.focus({ preventScroll: true }); return true; }
  function quote() { const words = text().replace(/\s*\n\s*/g, ' ').trim(), page = inPage(getSelection().anchorNode)?.closest('.page').dataset.page; if (!words || !all()) return; getSelection().removeAllRanges(); board(words, +page); }
  async function ask() {
    const words = text(); if (!words.trim() || !all()) return;
    try { await app.call('ask-about', { words }); getSelection().removeAllRanges(); say('Copied. Press Ctrl+V to ask.'); }
    catch { say('Could not copy. Try again.', { bad: true }); }
  }
  async function copy() {
    if (!all()) return;
    try { await navigator.clipboard.writeText(text()); getSelection().removeAllRanges(); box.focus({ preventScroll: true }); say('Copied'); }
    catch { say('The browser did not allow copying. Press Ctrl+C instead.', { bad: true }); }
  }
  const hide = () => { if (!strip.hidden) strip.hidden = true; };
  function show() {
    if (down || !text().trim()) return hide();
    const rects = [...getSelection().getRangeAt(0).getClientRects()].filter(r => r.width > 1 && r.bottom > 56 && r.top < innerHeight);
    if (!rects.length) return hide();
    const top = Math.min(...rects.map(r => r.top)), line = rects.filter(r => r.top < top + r.height / 2), bottom = Math.max(...rects.map(r => r.bottom));
    strip.hidden = false;
    const w = strip.offsetWidth, h = strip.offsetHeight, x = (Math.min(...line.map(r => r.left)) + Math.max(...line.map(r => r.right))) / 2;
    strip.style.left = Math.max(8, Math.min(innerWidth - w - 8, x - w / 2)) + 'px';
    strip.style.top = (top - h - 8 > 56 ? top - h - 8 : Math.min(innerHeight - h - 8, bottom + 8)) + 'px';
  }
  // While dragging, a filler covers the empty part of the page, so passing over a gap does not select everything.
  box.addEventListener('pointerdown', e => { const t = inPage(e.target); if (e.button === 0 && t) { down = true; t.classList.add('dragging'); } if (!strip.contains(e.target)) hide(); });
  const up = () => { if (!down) return; down = false; for (const t of box.querySelectorAll('.dragging')) t.classList.remove('dragging'); setTimeout(show); };
  addEventListener('pointerup', up); addEventListener('pointercancel', up);
  document.addEventListener('selectionchange', () => {
    const s = getSelection();
    if (!s || s.isCollapsed) return hide();
    if (down) { const t = inPage(s.focusNode); if (t) { t.classList.add('dragging'); const at = s.focusNode.nodeType === 3 ? s.focusNode.parentElement : s.focusNode; if (at !== t && at.parentElement === t) at.after(t.querySelector('.end')); } } else show();
  });
  document.addEventListener('copy', e => { const t = text(); if (t) { e.preventDefault(); if (all()) e.clipboardData.setData('text/plain', t); } });
  box.addEventListener('scroll', hide, { passive: true });
  // All words of one page. The browser's own way would take those of the pages that happen to be in sight, and say nothing of the rest.
  function pick(page) { const t = page?.querySelector('.text'); if (!t?.textContent.trim()) return false; getSelection().selectAllChildren(t); return true; }
  return { hide, mark, whole: pick };
}
