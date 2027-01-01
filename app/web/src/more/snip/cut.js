// The rectangle and the picture of it. The PDF's worker draws just that piece as large as is wanted, and the ink and the covers are
// laid over it here. A lifted cover is closed in the picture: what was covered to be learnt is not given away by copying it.
import { el } from '../../lib/dom.js';
import { say } from '../../ui/floating.js';
import { layInk } from '../../reader/print.js';
import { layPieces } from '../../ink/pieces.js';
import { turned } from '../../ink/shape.js';
import { piecesOf } from '../../ink/cover.js';

const LEAST = 8;          // CSS pixels; a smaller drag was not meant
const MOST = 16e6;        // pixels in the picture
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function snipper(app) {
  let box = null;
  const within = (r, x, y) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  // Which surface and page lie at a place. The whiteboard is above the page.
  function under(x, y) {
    const board = app.board, panel = board?.seen && board.sheet.closest('.board');
    const view = panel && within(panel.getBoundingClientRect(), x, y) ? within(board.sheet.getBoundingClientRect(), x, y) ? board.view : null : app.viewport;
    const i = view ? view.pageAt(x, y) : -1;
    if (i < 0 || !view.view(i)) return null;
    // The whiteboard shows only what lies inside its panel.
    const page = (view === app.viewport ? view.view(i).el : board.sheet).getBoundingClientRect(); return { view, i, page, clip: page };
  }

  function start() {
    app.finish(); app.lasso.clear(); app.board?.lasso.clear(); app.selection.hide(); getSelection().removeAllRanges(); app.viewport.hold(); app.board?.view.hold();
    let drag = null;
    const dim = el('div.snip-page', { hidden: true }, el('div.snip-cut')), cut = dim.firstChild, layer = el('div.snip', { tabIndex: -1, role: 'application', 'aria-label': 'Draw a rectangle around what to copy. Enter takes the whole page, Escape cancels.' }, dim);
    const area = e => { const c = drag.clip, x = clamp(e.clientX, c.left, c.right), y = clamp(e.clientY, c.top, c.bottom); return new DOMRect(Math.min(x, drag.x), Math.min(y, drag.y), Math.abs(x - drag.x), Math.abs(y - drag.y)); };
    const place = (e, r) => Object.assign(e.style, { left: r.x + 'px', top: r.y + 'px', width: r.width + 'px', height: r.height + 'px' });
    layer.addEventListener('pointerdown', e => {
      e.preventDefault(); e.stopPropagation(); if (drag) return; if (e.button) return end();
      const at = under(e.clientX, e.clientY); if (!at) return;
      drag = { ...at, id: e.pointerId, x: e.clientX, y: e.clientY }; layer.setPointerCapture(e.pointerId);
      place(dim, at.clip); place(cut, new DOMRect(e.clientX - at.clip.left, e.clientY - at.clip.top, 0, 0)); dim.hidden = false;
    });
    layer.addEventListener('pointermove', e => { if (drag?.id !== e.pointerId) return; const r = area(e); place(cut, new DOMRect(r.x - drag.clip.left, r.y - drag.clip.top, r.width, r.height)); });
    layer.addEventListener('pointerup', e => { if (drag?.id !== e.pointerId) return; const r = area(e), at = drag; end(); if (r.width >= LEAST && r.height >= LEAST) take(at, r); });
    layer.addEventListener('pointercancel', () => end());
    layer.addEventListener('wheel', e => e.preventDefault(), { passive: false });
    layer.addEventListener('contextmenu', e => e.preventDefault());
    const key = e => {
      if (e.ctrlKey || e.metaKey || e.altKey || /^F\d+$/.test(e.code)) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (e.code === 'Escape' || e.code === 'KeyS' && !e.repeat) end();
      else if (/Enter$/.test(e.code)) { const view = app.board?.covers || app.board?.active ? app.board.view : app.viewport, i = view.page, page = (view === app.viewport ? view.view(i)?.el : app.board.sheet)?.getBoundingClientRect(); end(); if (page) take({ view, i, page }, page); }
    };
    const lost = () => end();
    addEventListener('keydown', key, true); addEventListener('resize', lost);
    const before = document.activeElement;
    box = { remove() { removeEventListener('keydown', key, true); removeEventListener('resize', lost); layer.remove(); if (before?.isConnected) before.focus({ preventScroll: true }); } };
    document.body.append(layer); layer.focus({ preventScroll: true });
  }
  function end() { const b = box; box = null; b?.remove(); }

  async function picture({ view, i, page }, r) {
    if (view !== app.viewport) { const [l, t] = view.pointOn(0, r.left, r.top), [R, b] = view.pointOn(0, r.right, r.bottom); return app.board.shoot([l, t, R, b], Math.min(Math.max(3 * view.scale, 1), Math.sqrt(MOST / ((R - l) * (b - t))), 16000 / Math.max(R - l, b - t))); }
    const doc = app.doc, rotation = view.rotation, [wide] = view.sizeOf(i), [w, h] = view.points(i), notes = view.notes.page(i);
    const shown = page.width / wide; // CSS pixels for each point
    const l = (r.x - page.left) / shown, t = (r.y - page.top) / shown, across = r.width / shown, down = r.height / shown;
    // Three times what is seen, or 300 dots to the inch, whichever is more
    const k = Math.min(Math.max(3 * shown, 300 / 72), Math.sqrt(MOST / (across * down)), 16000 / Math.max(across, down));
    const x = Math.round(l * k), y = Math.round(t * k), canvas = new OffscreenCanvas(Math.max(1, Math.round(across * k)), Math.max(1, Math.round(down * k))), g = canvas.getContext('2d');
    const { strips } = await doc.pdf.call('render', { page: i, rotation, width: canvas.width, height: canvas.height, scale: k, x, y });
    for (const s of strips) { g.drawImage(s.bitmap, 0, s.y); s.bitmap.close(); }
    await notes.ready;
    const matrix = turned(rotation, w, h).map(v => v * k); matrix[4] -= x; matrix[5] -= y;
    await layPieces(g, notes, matrix); layInk(g, ['mark', 'pen'].map(layer => notes.near(layer, [0, 0, w, h])), matrix);
    g.setTransform(...matrix); g.fillStyle = '#cfe5dd'; g.beginPath(); for (const s of notes.covers.values()) for (const [a, b, c, d] of piecesOf(s)) g.roundRect(a, b, c - a, d - b, 2.4); g.fill();
    return canvas.convertToBlob({ type: 'image/png' });
  }
  async function take(at, r) {
    const onPdf = at.view === app.viewport, doc = app.doc, name = onPdf ? `${doc.name.replace(/\.[^.]+$/, '')} page ${at.i + 1}.png` : `${app.board.name}.png`, made = picture(at, r);
    // Asked for at once, while the press that ended the drag still counts; the picture follows.
    let copied = false; try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': made })]); copied = true; } catch (e) { console.warn('Not copied:', e.message); }
    let blob; try { blob = await made; } catch (e) { console.error(e); return say(`The picture could not be made: ${e.message}`, { bad: true }); }
    const save = () => { const url = URL.createObjectURL(blob); el('a', { href: url, download: name }).click(); setTimeout(() => URL.revokeObjectURL(url), 60000); };
    say(copied ? 'Copied' : 'The browser did not allow copying', { action: 'Save as a picture', run: save, also: onPdf && app.doc === doc ? ['Put on the whiteboard', async () => (await app.boardNow())?.take(blob, { from: at.i, wide: r.width })] : null, stay: 9000, bad: !copied });
  }

  return { toggle: () => box ? end() : start() };
}
