// Draws saved ink away from the page and away from the graphics chip, which would hold up scrolling and zooming on a
// crowded page. It keeps a copy of the ink of the pages in view and hands back finished tiles.
import { connect, withTransfer } from '../lib/rpc.js';
import { fillInk, layerOf, boxOf, meets, outlineOf, bare, onDark } from './shape.js';
import { unpack } from './pack.js';

let dark = false; // the paper is black
const pages = new Map(); let seen = 0; // `seen` counts the changes drawn into a tile, so none is missed or added twice
const GLOW = .42; // how much of a highlighter is seen on black paper, as in app.css
const inOrder = (a, b) => a.z - b.z || (a.id < b.id ? -1 : 1);
const wanted = new Set(), breath = () => new Promise(r => setTimeout(r));
const keep = s => { s.box = boxOf(s); pages.get(s.page)?.set(s.id, s); }; // a page not here yet arrives whole

connect(self, {
  page({ page, ink }) { pages.set(page, new Map()); for (const s of unpack(ink).puts) keep(s); },
  change({ seq, ink }) { const { puts, dels } = unpack(ink); seen = seq; for (const [page, id] of dels) pages.get(page)?.delete(id); for (const s of puts) keep(s); },
  forget({ page }) { pages.delete(page); },
  reset() { pages.clear(); },
  dark({ on }) { dark = on; },
  cancel({ id }) { wanted.delete(id); },
  // Chosen strokes on their own, one picture for each list
  picture({ page, matrix, width, height, lists, least = 0 }) {
    const all = pages.get(page), out = lists.map(ids => { const c = new OffscreenCanvas(width, height), g = c.getContext('2d', { willReadFrequently: true }); g.dark = dark; g.setTransform(...matrix); const ink = ids.map(id => all.get(id)); if (ink.includes(undefined)) throw new Error('some of it is not known here'); fillInk(g, ink.sort(inOrder), undefined, least); return c.transferToImageBitmap(); });
    return withTransfer(out, out);
  },
  // A piece of the whiteboard as a PNG file: paper, then the things on it, the highlighter, and the pen. `box` says which piece, in units, and `scale` how many pixels one has.
  async png({ page, kind, box: [l, t, r, b], scale, one, things = [], pics = [] }) {
    const here = [...pages.get(page)?.values() ?? []]; /* taken at once: the board may be closed in the next moment */ const [{ drawField, isDark }, { drawThing }] = await Promise.all([import('./paper.js'), import('../board/things.js')]);
    const box = [l, t, r, b], all = here.filter(s => meets(s.box, box)).sort(inOrder), L = Math.round(l * scale), T = Math.round(t * scale), w = Math.max(1, Math.round((r - l) * scale)), h = Math.max(1, Math.round((b - t) * scale)), way = s => outlineOf(s).path(bare);
    const night = isDark(kind), sheet = () => Object.assign(new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true }), { dark: night }), units = g => { g.setTransform(scale, 0, 0, scale, -L, -T); return g; }, g = sheet(), marks = all.filter(s => layerOf(s.tool) === 'mark'), bitmaps = new Map(pics); drawField(g, kind, L, T, w, h, scale, scale / one); units(g); for (const s of things) drawThing(g, s, bitmaps.get(s.pic)); for (const p of bitmaps.values()) p.close();
    if (marks.length) { const m = units(sheet()); fillInk(m, marks, way, .9 / scale); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = night ? GLOW : 1; g.globalCompositeOperation = night ? 'source-over' : 'multiply'; g.drawImage(m.canvas, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; units(g); }
    fillInk(g, all.filter(s => layerOf(s.tool) === 'pen'), way, .9 / scale); return g.canvas.convertToBlob({ type: 'image/png' });
  },
  // All ink of a page very small: plain lines, none thinner than `least` pixels, and only as many positions as can be told apart
  map({ page, width, height, matrix, least }) {
    const g = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true }), [k, , , , x, y] = matrix; g.lineCap = g.lineJoin = 'round';
    for (const { color, width: thick, tool, pts } of [...pages.get(page)?.values() ?? []].sort((a, b) => (layerOf(b.tool) === 'mark') - (layerOf(a.tool) === 'mark') || inOrder(a, b))) { g.globalAlpha = layerOf(tool) === 'mark' ? .6 : 1; g.strokeStyle = dark ? onDark(color) : color; g.lineWidth = Math.max(least, thick * k); g.beginPath(); let X = Infinity, Y = 0; for (let i = 0; i < pts.length; i += 3) { const u = pts[i] * k + x, v = pts[i + 1] * k + y; if (i && i < pts.length - 3 && Math.abs(u - X) + Math.abs(v - Y) < 1.2) continue; g.lineTo(u, v); X = u; Y = v; } if (pts.length === 3) g.lineTo(X + .01, Y); g.stroke(); }
    const out = g.canvas.transferToImageBitmap(); return withTransfer(out, [out]);
  },
  async tile({ id, page, layer, matrix, box, width, height, least = 0 }) {
    wanted.add(id); await breath(); // a cancel sent meanwhile is read first
    if (!wanted.delete(id)) return null;
    const ink = [...pages.get(page)?.values() ?? []].filter(s => layerOf(s.tool) === layer && meets(s.box, box)).sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : 1));
    const c = new OffscreenCanvas(width, height), g = c.getContext('2d', { willReadFrequently: true }); g.dark = dark; g.setTransform(...matrix);
    fillInk(g, ink, undefined, least);
    const bitmap = c.transferToImageBitmap(); // still not on the graphics chip: the page puts it there once, when it shows it
    return withTransfer({ bitmap, seen }, [bitmap]);
  },
});
