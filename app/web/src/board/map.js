// A small map of the whiteboard: all that is on it, and where the window is. Pressing it goes there. It shows only while something lies outside the window.
import { el } from '../lib/dom.js';
import { join } from '../ink/shape.js';

const W = 148, H = 104, PAD = 8, PAUSE = 450; // CSS pixels, and ms after a change until it is drawn anew
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function mapOf({ plane, notes, painter, bounds }) {
  const pic = el('canvas'), frame = el('i'), box = el('div.map', { hidden: true, 'aria-hidden': 'true' }, pic, frame); let all = null, k = 1, x0 = 0, y0 = 0, timer = 0, on = true, turn = 0, lies = false;
  async function draw() {
    clearTimeout(timer); timer = 0; if (!plane.count || !on) return; const mine = ++turn; all = bounds(); if (!all) return see(); const d = plane.dpr, [l, t, r, b] = all, w = Math.max(r - l, 1), h = Math.max(b - t, 1); k = Math.min((W - 2 * PAD) / w, (H - 2 * PAD) / h, .25); x0 = (W - w * k) / 2 - l * k; y0 = (H - h * k) / 2 - t * k; see(); if (!lies) return;
    const page = notes.page(0); page.hand(); const out = await painter.call('map', { page: 0, width: Math.round(W * d), height: Math.round(H * d), matrix: [k * d, 0, 0, k * d, x0 * d, y0 * d], least: 1.1 * d }).catch(() => null); if (!out || mine !== turn) return out?.close();
    if (pic.width !== out.width || pic.height !== out.height) { pic.width = out.width; pic.height = out.height; } const g = pic.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, pic.width, pic.height); g.setTransform(k * d, 0, 0, k * d, x0 * d, y0 * d);
    for (const s of page.things.values()) { const [l, t, r, b] = s.box; g.fillStyle = s.tool === 'note' ? s.color : '#c9d1ce'; g.fillRect(l, t, Math.max(r - l, 2 / k), Math.max(b - t, 2 / k)); } g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(out, 0, 0); out.close();
  }
  const soon = () => { timer ||= setTimeout(draw, PAUSE); }; pic.addEventListener('contextrestored', soon);
  function see() { // where the window is
    const [l, t, r, b] = plane.window, out = !!all && on && (all[0] < l || all[1] < t || all[2] > r || all[3] > b) && plane.size[0] > 380 && plane.size[1] > 240; if (out !== lies) { lies = out; box.hidden = !out; if (out) soon(); } if (!out) return;
    const L = clamp(l * k + x0, 1, W - 7), T = clamp(t * k + y0, 1, H - 7), R = clamp(r * k + x0, L + 6, W - 1), B = clamp(b * k + y0, T + 6, H - 1); frame.style.transform = `translate(${L}px,${T}px)`; frame.style.width = R - L + 'px'; frame.style.height = B - T + 'px';
  }
  let id = null; const go = e => { const q = box.getBoundingClientRect(); return { x: (e.clientX - q.left - x0) / k, y: (e.clientY - q.top - y0) / k }; };
  box.addEventListener('pointerdown', e => { if (e.button) return; e.preventDefault(); id = e.pointerId; box.setPointerCapture(id); plane.flyTo(go(e)); });
  box.addEventListener('pointermove', e => { if (e.pointerId !== id || plane.zooming) return; const { x, y } = go(e), [a, b] = plane.middle, s = plane.scale; plane.pan((x - a) * s, (y - b) * s); });
  for (const t of ['pointerup', 'pointercancel']) box.addEventListener(t, () => { id = null; });
  plane.layers.add({ lay() {}, see }); notes.addEventListener('changed', soon);
  return { box, draw, soon, away() { clearTimeout(timer); timer = 0; turn++; box.hidden = true; lies = false; all = null; }, show(yes) { on = yes; if (yes) draw(); else this.away(); } };
}
