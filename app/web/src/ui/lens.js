// The rim of the glass bends what is behind it, as the round edge of a thick pane does. For each size of pane there is one small
// picture that says how far the light is bent at every place, and the graphics chip does the rest. Only Chromium can bend what is
// behind an element; elsewhere the glass is plain, which looks right too.
import { el } from '../lib/dom.js';

const RIM = 15, BEND = 30, FRINGE = 7; // CSS pixels: how wide the round edge is, how far it moves the light at most, and how much further it moves the red
const NS = 'http://www.w3.org/2000/svg', svg = (tag, props, ...inside) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(props)) e.setAttribute(k, v); e.append(...inside); return e; };
export const bends = /Chrome\//.test(navigator.userAgent) && CSS.supports('backdrop-filter', 'url(#a)');

// How far light coming straight from the front is moved by a round edge, from its outer line to where the pane is flat (Snell's law)
const LAW = (() => {
  const high = x => (1 - (1 - x) ** 4) ** .25, out = [];
  for (let i = 0; i <= 64; i++) { const x = Math.max(.012, i / 64), slope = (high(Math.min(1, x + .001)) - high(x - .001)) / .002, a = Math.atan(slope), b = Math.asin(Math.sin(a) / 1.5); out.push(Math.tan(a - b) * (high(x) + .35)); }
  const most = out[0]; return out.map(v => v / most);
})();
const law = x => { const i = Math.min(63, Math.floor(x * 64)), f = x * 64 - i; return x >= 1 ? 0 : LAW[i] + (LAW[i + 1] - LAW[i]) * f; };

// Red says how far to the side, green how far up or down, and grey is no change.
function chart(w, h, r) {
  const c = el('canvas', { width: w, height: h }), g = c.getContext('2d'), pic = g.createImageData(w, h), px = pic.data, X = w / 2 - r, Y = h / 2 - r;
  for (let y = 0, k = 0; y < h; y++) for (let x = 0; x < w; x++, k += 4) {
    const dx = x + .5 - w / 2, dy = y + .5 - h / 2, qx = Math.max(0, Math.abs(dx) - X), qy = Math.max(0, Math.abs(dy) - Y), far = Math.hypot(qx, qy), deep = r - far;
    let sx = 0, sy = 0; if (deep < RIM && far > 0) { const m = law(Math.max(0, deep) / RIM); sx = -Math.sign(dx) * qx / far * m; sy = -Math.sign(dy) * qy / far * m; }
    px[k] = 128 + 127 * sx; px[k + 1] = 128 + 127 * sy; px[k + 2] = 128; px[k + 3] = 255;
  }
  g.putImageData(pic, 0, 0); return c.toDataURL();
}

// One filter for each size, made once its picture can be drawn: used too early, it would make the pane jump. Old ones go, since
// a window that is pulled to another size asks for many.
const known = new Map(), KEEP = 16, frames = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); let shelf = null;
async function make(id, w, h, r) {
  const href = chart(w, h, r), all = { x: 0, y: 0, width: w, height: h }; await Object.assign(new Image(), { src: href }).decode();
  if (!shelf) document.body.append(shelf = svg('svg', { width: 0, height: 0, 'aria-hidden': 'true', class: 'lenses' }));
  shelf.append(svg('filter', { id, ...all, filterUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' }, svg('feImage', { ...all, href, preserveAspectRatio: 'none', result: 'bend' }), 
    ...[['red', BEND + FRINGE, '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0'], ['rest', BEND, '0 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 1 0']].flatMap(([name, far, values]) => [svg('feDisplacementMap', { in: 'SourceGraphic', in2: 'bend', scale: 2 * far, xChannelSelector: 'R', yChannelSelector: 'G' }), svg('feColorMatrix', { values, result: name })]), svg('feBlend', { in: 'red', in2: 'rest', mode: 'screen' }))); // glass bends red and blue apart, which gives the rim its colours
  await frames();
}
function lensFor(id, ...size) {
  const lens = known.get(id) ?? make(id, ...size); known.delete(id); known.set(id, lens); // the last one used is the last one to go
  for (const old of known.keys()) { if (known.size <= KEEP) break; if ([...panes].some(e => e.lens === old)) continue; known.delete(old); document.getElementById(old)?.remove(); }
  return lens;
}

// Gives a pane its rim, and a new one whenever its size changes.
const panes = new Set(), seen = bends && new ResizeObserver(list => { for (const { target } of list) fit(target); });
async function fit(e) {
  if (document.documentElement.dataset.look !== 'glass') return;
  const w = Math.round(e.offsetWidth), h = Math.round(e.offsetHeight); if (!w || !h) return;
  const id = `lens-${w}-${h}-${Math.round(Math.min(h / 2, parseFloat(getComputedStyle(e).borderTopLeftRadius) || 0))}`; if (e.lens === id) return; // shown again, as it was
  e.lens = id; e.style.removeProperty('--lens');
  try { await lensFor(id, ...id.split('-').slice(1).map(Number)); if (e.lens === id) e.style.setProperty('--lens', `url(#${id})`); } catch { known.delete(id); if (e.lens === id) e.lens = null; } // plain glass, then
}
if (bends) new MutationObserver(() => panes.forEach(fit)).observe(document.documentElement, { attributeFilter: ['data-look'] });
export function lens(...more) { for (const e of more) { e.addEventListener('pointermove', shine, { passive: true }); if (bends) { panes.add(e); seen.observe(e); } } }

// The light on a pane goes with the mouse, once a frame, and only on the pane the mouse is on.
let lit = null;
function shine(e) {
  if (e.pointerType !== 'mouse' || document.documentElement.dataset.look !== 'glass') return; const pane = e.currentTarget; if (!lit) requestAnimationFrame(() => { const { pane, x, y } = lit, r = pane.getBoundingClientRect(); lit = null; pane.style.setProperty('--gx', `${Math.round(x - r.left)}px`); pane.style.setProperty('--gy', `${Math.round(y - r.top)}px`); }); lit = { pane, x: e.clientX, y: e.clientY };
}

// Panes mist over while pages change their size: seeing through them is the dearest thing drawn, and nobody looks through them then.
// They clear when all has been still for a while, or the graphics chip would have to do that and draw the page anew at once.
let clearing = 0;
export const mistWhile = viewport => viewport.addEventListener('zoomed', () => { if (!viewport.zooming) return; if (!clearing) document.body.classList.add('zooming'); clearTimeout(clearing); clearing = setTimeout(() => { clearing = 0; document.body.classList.remove('zooming'); }, 900); });
