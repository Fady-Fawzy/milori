// Putting pictures and words on the pages of a PDF: from a file, the clipboard or a drop, and typed. The whiteboard does the same with
// the same code (board/insert.js), which is loaded when it is first needed; here a page takes the place of the board.
import { say } from './floating.js';
import { pieceAt, typed } from '../ink/pieces.js';

export const INK = 'application/x-readpdf-ink';
const isPicture = f => f.type.startsWith('image/'), clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function onPages({ store, viewport, notes, lasso, bar, desk, stage, hand, doc, board, open }) {
  let insert = null, loading = null, aim = null, target = 0, mouse = null, tapped = null;
  const ready = () => loading ??= import('../board/insert.js').then(m => insert = m.inserter({ store, plane, notes, lasso, bar, sheet: desk, stage, things: typed, seen: () => !!doc(), busy: () => lasso.busy || [...hand.writers].some(w => w.writing) })).catch(e => { loading = null; say('That could not be done. Load this page again.', { bad: true }); throw e; });
  // The page under a place on the screen, or else the one that is read
  const point = (x, y) => { const i = viewport.pageAt(x, y); target = i < 0 ? viewport.page : i; const [, , w, h] = viewport.edges(target), [X, Y] = viewport.pointOn(target, x, y); return [clamp(X, 0, w), clamp(Y, 0, h)]; };
  const centre = () => [viewport.originX + viewport.size[0] / 2, viewport.originY + viewport.size[1] / 2];
  const plane = {
    paged: true, on: () => target, pointOn: (_, x, y) => point(x, y), matrixOf: i => viewport.matrixOf(i), hold: () => viewport.hold(),
    get scale() { return viewport.scale; }, get middle() { const at = aim ?? centre(); aim = null; return point(...at); },
    get size() { const f = viewport.frameOf(target), [w, h] = viewport.size; return [Math.min(w, f.width), Math.min(h, f.height)]; },
    // Never beside the page
    inside([l, t, r, b], i) { const [, , w, h] = viewport.edges(i), x = r - l > w ? -l : Math.max(0, -l) || Math.min(0, w - r), y = b - t > h ? -t : Math.max(0, -t) || Math.min(0, h - b); return [l + x, t + y, r + x, b + y]; },
    layers: { add: l => { for (const t of ['zoomed', 'rest']) viewport.addEventListener(t, () => l.lay()); } },
  };
  // On a page that is seen turned, a picture still comes as it is meant to be seen.
  async function upright(blob) {
    const { rotation } = viewport; if (!rotation) return blob; const b = await createImageBitmap(blob).catch(() => null); if (!b) return blob;
    const [w, h] = rotation % 180 ? [b.height, b.width] : [b.width, b.height], c = new OffscreenCanvas(w, h), g = c.getContext('2d'); g.translate(w / 2, h / 2); g.rotate(-rotation * Math.PI / 180); g.drawImage(b, -b.width / 2, -b.height / 2); b.close(); return c.convertToBlob({ type: 'image/png' });
  }
  // `at`: a place on the screen; without one, the middle of what is seen
  async function put({ files = [], text = '' }, at = null) {
    const its = doc(), i = await ready(), pics = await Promise.all(files.map(upright)); if (!its || doc() !== its) return []; aim = at;
    if (pics.length) { const spot = plane.middle; return i.pictures(pics, spot, target); } i.paste({ files: [], getData: () => text }); return [];
  }

  /* From outside. Over the whiteboard they are for the whiteboard. */
  const free = e => !e.defaultPrevented && !!doc() && !document.querySelector('dialog[open]') && !document.body.classList.contains('presenting');
  addEventListener('pointermove', e => { mouse = desk.contains(e.target) ? [e.clientX, e.clientY] : null; }, { capture: true, passive: true }); document.documentElement.addEventListener('mouseleave', () => { mouse = null; });
  document.addEventListener('paste', e => {
    if (!free(e) || board() || e.target.closest?.('input, textarea')) return; const d = e.clipboardData; if (!d || d.types.includes(INK)) return;
    const files = [...d.files].filter(isPicture), text = files.length ? '' : d.getData('text/plain'); if (!files.length && !text.trim()) return; e.preventDefault(); put({ files, text }, mouse).catch(e => console.warn(e.message));
  });
  const carried = e => { const all = [...e.dataTransfer?.items ?? []].filter(i => i.kind === 'file'); return all.length > 0 && all.every(isPicture); }, mark = on => document.body.classList.toggle('dropping-page', on);
  desk.addEventListener('dragover', e => { if (!free(e) || !carried(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; mark(true); }); for (const t of ['dragleave', 'drop']) desk.addEventListener(t, () => mark(false));
  desk.addEventListener('drop', async e => {
    const files = [...e.dataTransfer?.files ?? []]; if (!free(e) || !files.length || !files.every(isPicture)) return; e.preventDefault();
    const its = doc(), made = await put({ files }, [e.clientX, e.clientY]).catch(e => { console.warn(e.message); return []; }); if (!made.length || doc() !== its) return;
    say(`Put on page ${made[0].page + 1}`, { action: 'Open instead', stay: 6000, run: () => { if (doc() === its) notes.change(made.filter(s => notes.there(s)).map(s => notes.page(s.page).find(s.id)), []); open(files); } });
  });

  /* On the page */
  const under = e => { const i = viewport.pageAt(e.clientX, e.clientY); return i < 0 ? null : pieceAt(notes.page(i), ...viewport.pointOn(i, e.clientX, e.clientY)) ?? null; };
  // Heard before the pens hear it: a press that says where words go, or ends the typing, and the second of two quick ones on words, which changes them
  addEventListener('pointerdown', e => {
    if (!doc() || !desk.contains(e.target)) return;
    if (insert?.press(e)) { if (!e.target.closest('.typing')) e.preventDefault(); return e.stopImmediatePropagation(); }
    const was = tapped; tapped = { t: e.timeStamp, x: e.clientX, y: e.clientY }; if (e.button || bar.on && !['lasso', 'hand'].includes(bar.tool) || !was || e.timeStamp - was.t > 400 || Math.hypot(e.clientX - was.x, e.clientY - was.y) > 8) return;
    const s = under(e); if (s?.text === undefined) return; tapped = null; e.preventDefault(); e.stopImmediatePropagation(); edit(s);
  }, true);
  // While nothing is written, a press on a picture is meant for the picture.
  desk.addEventListener('click', e => { if (bar.on || !doc() || e.detail !== 1 || !getSelection().isCollapsed || e.target.closest('a, button')) return; const s = under(e); if (s) ready().then(i => i.pick(s)); });
  desk.addEventListener('keydown', e => { if (e.key === 'Escape' && insert?.cancel()) { e.preventDefault(); e.stopPropagation(); } });
  const edit = s => { lasso.finish(); ready().then(i => requestAnimationFrame(() => { const now = notes.page(s.page).find(s.id); if (now) i.edit(now); })); };

  return {
    put, words: async () => { if (doc()) (await ready()).place('text'); }, finish: () => insert?.finish(),
    offers: strokes => strokes.length === 1 && strokes[0].text !== undefined ? [['Change the words', 'pen', () => edit(strokes[0])]] : [],
  };
}
