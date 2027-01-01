import { lower, textOf } from './letters.js';

// The browser itself sets the type: words, tables and pictures are laid out in a corner that nobody sees, four times as large as on
// paper, and then every word is asked where it stands. That gives real line breaks, justified lines and Arabic, as anywhere in Brave.
export const K = 4; // CSS pixels for a point
const STYLE = `:host{all:initial}*{margin:0;padding:0;border:0;box-sizing:border-box;font-variant-ligatures:none;text-rendering:geometricPrecision;text-size-adjust:none;line-break:auto}
.page{position:absolute;left:0;top:0;font:${10 * K}px/1.2 "Times New Roman",serif}.run{white-space:pre-wrap;overflow-wrap:anywhere}table{border-collapse:separate;border-spacing:0;table-layout:fixed}td{vertical-align:top;overflow-wrap:anywhere}.whole{display:inline-block;position:relative;vertical-align:baseline}.tab{display:inline-block;height:1px;white-space:pre}`;
export const e = (tag, cls, css, ...inside) => { const x = document.createElement(tag); if (cls) x.className = cls; if (css) Object.assign(x.style, css); x.append(...inside); return x; };
export const px = v => `${v * K}px`;
// Pictures as Windows drew them long ago are drawings, not dots; they are read as such.
export async function oldPicture(name, blob) {
  if (!/\.(emf|wmf)$/i.test(name)) return null; const { readMetafile } = await import('./metafile.js'); let m = null; try { m = readMetafile(await blob.arrayBuffer()); } catch (e) { console.warn(`An old picture could not be read: ${e.message}`); } if (!m?.items.length || !(m.w > 0) || !(m.h > 0)) return null;
  for (const it of m.items) if (it.bitmap) { const { width, height, data } = it.bitmap, c = new OffscreenCanvas(width, height); c.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0); it.blob = await c.convertToBlob({ type: 'image/png' }); delete it.bitmap; } return m;
}
export const rtlIn = s => /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/.test(s);

// Arabic with numbers or other letters in it runs both ways at once. In which order it stands is read off the browser: the parts of a
// text from left to right, each with whether it runs from right to left itself.
const letters = new Intl.Segmenter('en', { granularity: 'grapheme' });
const mixed = (s, rtl, near = rtl) => { const own = rtlIn(s), digits = /\p{N}/u.test(s), signs = /[^\p{L}\p{M}\s]/u.test(s), other = [...s].some(c => /\p{L}/u.test(c) && !rtlIn(c)); return own ? other || digits || signs && !rtl : !!near && signs && (other || digits); };
function inOrder(range, node, a, z, rtl) {
  const all = []; for (const { segment: s, index } of letters.segment(node.data.slice(a, z))) { range.setStart(node, a + index); range.setEnd(node, a + index + s.length); const r = range.getBoundingClientRect(); if (r.width > 0) all.push({ s, x: r.left + r.width / 2, i: all.length }); }
  all.sort((p, q) => p.x - q.x || p.i - q.i); const out = [];
  all.forEach((c, k) => { const l = all[k - 1], r = all[k + 1], by = [r, l].find(q => q && Math.abs(q.i - c.i) === 1) ?? r ?? l, back = /\p{N}/u.test(c.s) ? false : /\p{L}/u.test(c.s) ? rtlIn(c.s) : !by ? !!rtl : by === r ? r.i < c.i : l.i > c.i, last = out.at(-1); if (last && last[1] === back && last[2] === c.i + (back ? 1 : -1)) { last[0] = back ? c.s + last[0] : last[0] + c.s; last[2] = c.i; } else out.push([c.s, back, c.i]); });
  return out.map(([s, back]) => [s, back]);
}
// The same for words that were never laid out: in charts, in cells of a workbook, in old pictures
export function ordered(pages) {
  let box = null; const range = document.createRange(), known = new Map(); for (const p of pages) for (const it of p.items) if (it.t !== undefined && !it.runs && mixed(it.t, it.rtl)) { if (!known.has(it.t)) { if (!box) { box = e('div', '', { position: 'fixed', left: '0', top: '0', visibility: 'hidden', font: '40px Arial,sans-serif', whiteSpace: 'pre', unicodeBidi: 'plaintext', contain: 'strict', width: '1px', height: '1px' }); document.body.append(box); } box.textContent = it.t; known.set(it.t, inOrder(range, box.firstChild, 0, it.t.length, it.rtl)); } it.runs = known.get(it.t); } box?.remove();
}

export class Lab {
  looks = []; pics = []; #known = new Map(); #metrics = new Map(); #pics = new Map();
  constructor() { this.host = e('div', 'lab'); this.host.setAttribute('aria-hidden', 'true'); const s = new CSSStyleSheet(); s.replaceSync(STYLE); this.root = this.host.attachShadow({ mode: 'open' }); this.root.adoptedStyleSheets = [s]; document.body.append(this.host); }
  done() { this.host.remove(); }
  page(width) { const p = e('div', 'page', { width: width === undefined ? 'max-content' : px(width) }); this.root.append(p); return p; }
  picture(key, blob) { if (!this.#pics.has(key)) { this.#pics.set(key, this.pics.length); this.pics.push(blob); } return this.#pics.get(key); }

  // A picture of any kind: its number, or for an old one the items it is made of at this size; null when it cannot be shown
  any(key, blob, old) {
    if (!old) return /\.(emf|wmf|wdp|tiff?|pict?)$/i.test(key) ? null : { id: this.picture(key, blob) };
    return { items: (w, h) => { const s = [w / old.w, 0, 0, h / old.h, 0, 0]; return old.items.map((i, n) => { if (i.text !== undefined) { const t = i.turn ?? 0, c = Math.cos(t), k = Math.sin(t), look = this.look({ style: `${i.italic ? 'italic' : 'normal'} ${i.bold ? 700 : 400}`, family: `"${(i.family || 'Arial').replace(/["\\]/g, '')}","Times New Roman",serif`, size: Math.max(.5, i.size), color: i.color ?? '#000000' }); return { t: i.text, x: t ? 0 : i.x, y: t ? 0 : i.y, wide: i.wide, rtl: rtlIn(i.text), look, m: t ? [s[0] * c, s[3] * k, -s[0] * k, s[3] * c, s[0] * i.x, s[3] * i.y] : s }; } if (i.blob) return { pic: this.picture(`${key}#${n}`, i.blob), x: i.x, y: i.y, w: i.w, h: i.h, m: s }; return { ...i, m: s }; }); } };
  }

  // How high a font stands, as shares of its size: above the line, its whole box, and a line of text set solid
  metric(style, family) {
    const key = `${style}|${family}`; let m = this.#metrics.get(key); if (m) return m;
    const foot = e('span', '', { display: 'inline-block', width: '1px', height: '0' }), s = e('span', '', {}, 'xÅg'), box = e('div', '', { position: 'absolute', font: `${style} 400px ${family}`, lineHeight: 'normal', whiteSpace: 'nowrap' }, s, foot); this.root.append(box);
    const b = box.getBoundingClientRect(), r = s.getBoundingClientRect(), f = foot.getBoundingClientRect(); m = { up: (f.bottom - r.top) / 400, box: r.height / 400, line: b.height / 400 * lower(family) }; box.remove(); this.#metrics.set(key, m); return m;
  }
  // A look: { style: 'italic 700', family, size, color, space, under, strike, mark, rise, caps }. The same ones are kept once.
  look(l) { const k = JSON.stringify(l); let i = this.#known.get(k); if (i === undefined) { this.#known.set(k, i = this.looks.length); this.looks.push(l); } return i; }
  // A bit of text in that look. `line` is how far apart its lines stand, in points; without it, as the font wants it.
  run(text, look, line) {
    const m = this.metric(look.style, look.family), size = look.size * (look.rise ? .65 : 1), s = e('span', 'run', { font: `${look.style} ${size * K}px ${look.family}`, lineHeight: px(line ?? m.line * look.size), letterSpacing: look.space ? px(look.space) : '' }, look.caps ? text.toUpperCase() : text);
    if (look.rise) { s.style.position = 'relative'; s.style.top = px(-look.rise * look.size); s.style.lineHeight = '0'; } s.look = { ...look, size }; s.line = line ?? m.line * look.size; return s;
  }

  /* Everything in a corner of the lab, as items for the press, in points from its top left corner. `blocks` are the paragraphs with the
     lines they have, `atoms` what no page may cut in two. */
  gather(root, pause = null) { // with `pause` it stops for a moment now and then, and answers later
    const o = root.getBoundingClientRect(), X = o.left, Y = o.top, items = [], atoms = [], blocks = [], links = [], hung = [], range = document.createRange(), rect = r => ({ x: (r.left - X) / K, y: (r.top - Y) / K, w: r.width / K, h: r.height / K });
    const text = (n, s, ctx) => {
      const { look, line } = s, t = n.data; if (!t) return; const near = rtlIn(t); range.selectNodeContents(n); const boxes = [...range.getClientRects()].filter(r => r.width > 0 || !t.trim()); if (!boxes.length) return; const m = this.metric(look.style, look.family), id = this.look({ style: look.style, family: look.family, size: look.size, color: look.color, ...(look.space && { space: look.space }) }), base = r => r.y + m.up * look.size;
      const spread = Math.max(0, line - m.box * look.size) / 2; for (const b of boxes.map(rect)) { ctx.line?.(b.y - (look.rise ? 0 : spread), b.y + b.h + (look.rise ? 0 : spread)); if (look.mark) items.push({ d: `${b.x} ${b.y} ${b.w} ${b.h} re`, fill: look.mark, y0: b.y, y1: b.y + b.h, back: 1 }); }
      const strokes = b => { const wide = Math.max(.4, look.size * .05), at = y => items.push({ d: `${b.x} ${y} ${b.w} ${wide} re`, fill: look.color, y0: b.y, y1: b.y + b.h }); if (look.under) { at(base(b) + look.size * .1); if (look.under === 'double') at(base(b) + look.size * .1 + 2 * wide); } if (look.strike) at(base(b) - look.size * .27); if (look.url || look.page !== undefined) links.push({ ...b, ...(look.url ? { url: look.url } : { to: look.page }) }); };
      const put = (a, z, b) => { const w = t.slice(a, z); if (w.trim()) items.push({ t: w, x: b.x, y: base(b), wide: b.w, rtl: rtlIn(w) || !!ctx.rtl && !/[\p{L}\p{N}]/u.test(w), ...(mixed(w, ctx.rtl, ctx.rtl || near) && { runs: inOrder(document.createRange(), n, a, z, ctx.rtl) }), look: id, y0: b.y, y1: b.y + b.h }); };
      if (look.under || look.strike || look.url || look.page !== undefined) for (const b of boxes) strokes(rect(b));
      if (boxes.length === 1 && !ctx.justified) return put(0, t.length, rect(boxes[0]));
      // Word by word, and words that stand together on one line go together, unless the line is stretched
      let held = null; const flush = () => { if (held) put(held.a, held.z, held.b); held = null; };
      for (const w of t.matchAll(/\S+/g)) {
        const a = w.index, z = a + w[0].length; range.setStart(n, a); range.setEnd(n, z); const rs = [...range.getClientRects()].filter(r => r.width > 0); if (!rs.length) continue;
        if (rs.length > 1 && rs.some(r => Math.abs(r.top - rs[0].top) > 2)) { flush(); let from = a, last = null; for (let i = a; i <= z; i++) { let r = null; if (i < z) { range.setStart(n, i); range.setEnd(n, i + 1); r = range.getBoundingClientRect(); } if (last && (!r || Math.abs(r.top - last.top) > 2)) { range.setStart(n, from); range.setEnd(n, i); put(from, i, rect(range.getBoundingClientRect())); from = i; } last = r; } continue; } // one word on several lines
        const b = rect({ left: Math.min(...rs.map(r => r.left)), top: rs[0].top, width: Math.max(...rs.map(r => r.right)) - Math.min(...rs.map(r => r.left)), height: rs[0].height }), rtl = rtlIn(w[0]);
        if (held && !ctx.justified && Math.abs(held.b.y - b.y) < .5 && held.rtl === rtl && !/[\t\n]/.test(t.slice(held.z, a)) && (rtl ? b.x <= held.b.x : b.x >= held.b.x + held.b.w - .5)) { const l = Math.min(held.b.x, b.x), r = Math.max(held.b.x + held.b.w, b.x + b.w); held.b = { ...held.b, x: l, w: r - l }; held.z = z; }
        else { flush(); held = { a, z, b, rtl }; }
      } flush();
    };
    const walk = (x, ctx) => {
      if (x.nodeType === 3) { if (x.parentNode.look) text(x, x.parentNode, ctx); return; } if (x.nodeType !== 1) return;
      let c = ctx, b = null, solid = null;
      if (x.para) { const r = rect(x.getBoundingClientRect()), lines = []; b = { ...x.para, y0: r.y, y1: r.y + r.h, lines, solid: ctx.solid }; if (!ctx.solid) blocks.push(b); c = { ...ctx, justified: x.para.justified, rtl: x.style.direction === 'rtl', line: ctx.solid ? null : (y0, y1) => { const l = lines.at(-1); if (l && y0 < l[1] - (l[1] - l[0]) * .4) { l[0] = Math.min(l[0], y0); l[1] = Math.max(l[1], y1); } else lines.push([y0, y1]); } }; }
      if (x.whole) { const r = rect(x.getBoundingClientRect()); if (x.whole !== true && !ctx.solid) hung.push(r.y); if (!ctx.solid && x.whole === true) { if (c.line && !x.style.float && x.style.display !== 'block') c.line(r.y, r.y + r.h); else atoms.push([r.y, r.y + r.h]); } c = { ...c, solid: true, line: null }; solid = items.length; }
      if (x.paint) { const r = rect(x.getBoundingClientRect()); for (const it of x.paint(r) ?? []) items.push({ y0: r.y, y1: r.y + r.h, ...it }); }
      if (x.row && !ctx.solid) { const r = rect(x.getBoundingClientRect()); blocks.push({ row: x.row, y0: r.y, y1: r.y + r.h, lines: [] }); if (x.row.whole) atoms.push([r.y, r.y + r.h]); }
      for (const k of x.childNodes) walk(k, c); if (x.overlay) { const r = rect(x.getBoundingClientRect()); for (const it of x.overlay(r) ?? []) items.push({ y0: r.y, y1: r.y + r.h, ...it }); }
      if (b) { b.lines.sort((p, q) => p[0] - q[0]); if (!b.solid) atoms.push(...b.lines); } if (solid !== null) { const r = rect(x.getBoundingClientRect()), for_ = solid; for (let i = for_; i < items.length; i++) { items[i].y0 = r.y; items[i].y1 = r.y + r.h; items[i].x0 = r.x; items[i].group = x.whole === true ? undefined : x.whole; } }
    };
    const all = () => { atoms.sort((p, q) => p[0] - q[0]); return { items, atoms, blocks, links, hung, height: o.height / K }; }; if (!pause) { walk(root, {}); return all(); }
    return (async () => { let since = performance.now(); for (const k of root.childNodes) { walk(k, {}); if (performance.now() - since > 12) { await pause(); since = performance.now(); } } return all(); })();
  }
}

// A line with no end would be laid out all at once and hold up the page, so it is taken in pieces, parted at a blank where there is one.
function pieces(t) {
  const out = []; let a = 0; while (t.length - a > 2000) { let z = t.lastIndexOf(' ', a + 2000) + 1; if (z <= a + 1000) { z = a + 2000; if (/[\udc00-\udfff]/.test(t[z])) z--; } out.push(t.slice(a, z)); a = z; } out.push(a ? t.slice(a) : t); return out;
}

// Plain text on pages of A4
export async function plainPages(blob, name) {
  const lab = new Lab(); try {
    const text = (await textOf(blob)).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/\t/g, '    '), code = !/\.(txt|md|markdown|srt)$/i.test(name), W = 595.28, H = 841.89, M = code ? 42 : 64, look = { style: 'normal 400', family: code ? 'Consolas,"Courier New",monospace' : 'Calibri,"Segoe UI",Arial,sans-serif', size: code ? 9.5 : 11.5, color: '#1d2120' }, line = look.size * 1.38, pages = [], per = Math.floor((H - 2 * M) / line);
    const box = lab.page(W - 2 * M), all = text.split('\n').flatMap(pieces); let spill = [];
    // A stretch at a time, so that a long file does not hold up the page
    for (let i = 0, end = 0; i < all.length; i = end) {
      for (let said = 0; end < all.length && end - i < 400 && said < 24000; end++) said += all[end].length;
      box.replaceChildren(...all.slice(i, end).map(t => { const p = e('div', '', { direction: rtlIn(/\p{L}/u.exec(t)?.[0] ?? '') ? 'rtl' : 'ltr', minHeight: px(line) }, lab.run(t || ' ', look, line)); p.para = {}; return p; })); const { items } = lab.gather(box), rows = new Map(); for (const it of items) { const r = Math.round((it.y0 - (line - (it.y1 - it.y0)) / 2) / line); if (!rows.has(r)) rows.set(r, []); rows.get(r).push(it); }
      const high = Math.round(box.getBoundingClientRect().height / K / line); for (let r = 0; r < high; r++) spill.push((rows.get(r) ?? []).map(it => ({ ...it, y: it.y - r * line })));
      while (spill.length >= per || end >= all.length && spill.length) pages.push({ w: W, h: H, items: spill.splice(0, per).flatMap((r, k) => r.map(it => ({ ...it, x: it.x + M, y: it.y + k * line + M }))) }); await new Promise(r => setTimeout(r));
      if (pages.length >= 3000 && end < all.length) { const box = lab.page(W - 2 * M); box.append(lab.run(`This is not all of it: ${(all.length - end).toLocaleString('en')} more lines are only in the file itself.`, { ...look, color: '#8a3a1a' }, line)); pages.push({ w: W, h: H, items: lab.gather(box).items.map(it => ({ ...it, x: it.x + M, y: it.y + M })) }); break; }
    }
    return { pages: pages.length ? pages : [{ w: W, h: H, items: [] }], looks: lab.looks, pics: [] };
  } finally { lab.done(); }
}
