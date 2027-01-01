// What is shown and not kept: a laser pointer with a short trail, and a pen whose lines fade away. One canvas over the page;
// only what was painted is wiped, and no frame is asked for while nothing changes. None of it ever reaches the notes.
import { el } from '../../lib/dom.js';

const TRAIL = 700, REST = 1600, DIM = 250; // ms: how long the trail lasts, how long a pointer lies still before it goes out, and how fast it does
const STAY = 2600, FADE = 600;              // ms a line stays after it was drawn, and how long it takes to vanish
const RED = '#ff2d2d', INK = '#ff6a2b';

export function lights(changed) {
  const canvas = el('canvas.present-light', { hidden: true, 'aria-hidden': 'true' });
  let g = null, mode = null, frame = 0, timer = 0, dpr = 1, painted = null, dot = null, glow = null, drawing = null;
  const trail = [], lines = [];
  document.body.append(canvas); canvas.addEventListener('contextrestored', () => { if (!g) return; glow = sprite(); painted = null; soon(); });

  function size() { dpr = devicePixelRatio; canvas.width = Math.round(innerWidth * dpr); canvas.height = Math.round(innerHeight * dpr); g = canvas.getContext('2d'); painted = null; soon(); }
  function sprite() {
    const r = 14 * dpr, c = new OffscreenCanvas(Math.ceil(2 * r), Math.ceil(2 * r)), x = c.getContext('2d'), fill = x.createRadialGradient(r, r, 0, r, r, r);
    for (const [at, colour] of [[0, '#fff'], [.18, '#ff8a8a'], [.34, RED], [.5, '#ff2d2d80'], [1, '#ff2d2d00']]) fill.addColorStop(at, colour);
    x.fillStyle = fill; x.fillRect(0, 0, 2 * r, 2 * r); return c;
  }
  const soon = () => { clearTimeout(timer); frame ||= requestAnimationFrame(draw); };
  function draw() {
    frame = 0; if (!g) return; const now = performance.now(); let box = null, moving = false, later = Infinity;
    const grow = (x, y, m) => { box = box ? [Math.min(box[0], x - m), Math.min(box[1], y - m), Math.max(box[2], x + m), Math.max(box[3], y + m)] : [x - m, y - m, x + m, y + m]; };
    if (painted) g.clearRect(painted[0], painted[1], painted[2] - painted[0], painted[3] - painted[1]);
    g.lineCap = g.lineJoin = 'round';
    for (let i = lines.length; i--;) { const l = lines[i], age = l.done === null ? 0 : now - l.done; if (age >= STAY + FADE) lines.splice(i, 1); else if (l.done !== null) { if (age < STAY) later = Math.min(later, STAY - age); else moving = true; } }
    for (const l of lines) {
      g.globalAlpha = l.done === null ? 1 : Math.min(1, 1 - (now - l.done - STAY) / FADE); g.strokeStyle = INK; g.lineWidth = 4 * dpr; g.beginPath(); g.moveTo(l.pts[0], l.pts[1]);
      for (let i = 0; i < l.pts.length; i += 2) { g.lineTo(l.pts[i], l.pts[i + 1]); grow(l.pts[i], l.pts[i + 1], 4 * dpr); }
      g.stroke();
    }
    while (trail.length && now - trail[0].t >= TRAIL) trail.shift();
    g.strokeStyle = RED;
    for (let i = 1; i < trail.length; i++) { const a = trail[i - 1], b = trail[i], k = 1 - (now - b.t) / TRAIL; g.globalAlpha = .7 * k; g.lineWidth = (1 + 5 * k) * dpr; g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke(); grow(a.x, a.y, 6 * dpr); grow(b.x, b.y, 6 * dpr); }
    moving ||= trail.length > 1;
    if (dot) {
      const still = dot.held ? 0 : now - dot.t;
      if (still >= REST + DIM) dot = null;
      else { g.globalAlpha = Math.min(1, 1 - (still - REST) / DIM); g.drawImage(glow, dot.x - glow.width / 2, dot.y - glow.height / 2); grow(dot.x, dot.y, glow.width / 2 + 1); if (still > REST) moving = true; else if (!dot.held) later = Math.min(later, REST - still); }
    }
    g.globalAlpha = 1;
    painted = box && [Math.floor(box[0]) - 2, Math.floor(box[1]) - 2, Math.ceil(box[2]) + 2, Math.ceil(box[3]) + 2];
    if (moving) frame = requestAnimationFrame(draw); else if (later < Infinity) timer = setTimeout(soon, later);
  }

  function point(e, held) {
    const x = e.clientX * dpr, y = e.clientY * dpr, t = performance.now();
    dot = { x, y, t, held }; trail.push({ x, y, t }); soon();
  }
  const move = e => {
    if (mode === 'laser') point(e, !!e.buttons);
    else if (drawing?.id === e.pointerId) { const all = e.getCoalescedEvents?.() ?? []; for (const c of all.length ? all : [e]) drawing.line.pts.push(c.clientX * dpr, c.clientY * dpr); soon(); }
  };
  canvas.addEventListener('pointerdown', e => {
    if (e.button) return; e.preventDefault(); canvas.setPointerCapture(e.pointerId);
    if (mode === 'laser') return point(e, true);
    if (drawing) return; drawing = { id: e.pointerId, line: { pts: [e.clientX * dpr, e.clientY * dpr], done: null } }; lines.push(drawing.line); soon();
  });
  const up = e => { if (mode === 'laser' && dot) { dot.held = false; dot.t = performance.now(); soon(); } if (drawing?.id === e.pointerId) { drawing.line.done = performance.now(); drawing = null; soon(); } };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerleave', () => { if (mode === 'laser' && dot && !dot.held) { dot = null; soon(); } });

  function wipe() { lines.length = trail.length = 0; drawing = null; soon(); } // another page: what was drawn belonged to the last one
  function use(next) {
    if (drawing) { drawing.line.done = performance.now(); drawing = null; }
    mode = next; dot = null; canvas.dataset.mode = mode ?? ''; soon(); changed(mode);
  }
  return {
    use, wipe, get mode() { return mode; },
    open() { canvas.hidden = false; size(); glow = sprite(); addEventListener('resize', size); },
    close() { use(null); wipe(); cancelAnimationFrame(frame); frame = 0; clearTimeout(timer); removeEventListener('resize', size); canvas.width = canvas.height = 0; g = null; canvas.hidden = true; },
  };
}
