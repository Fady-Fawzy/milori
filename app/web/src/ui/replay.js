// Watch a page being written again. Its ink goes away, and a pen writes it anew, stroke by stroke, in the order in which it
// was written. The ink itself is not touched: the replay is drawn on canvases of its own, laid over the page, and what was
// saved is only out of sight until it ends. Everything is a matter of one clock, so it can be stopped, sped up or pulled.
// The same writing can be saved as a video.
import { lens } from './lens.js';
import { el, gliding } from '../lib/dom.js';
import { icon } from './icons.js';
import { say } from './floating.js';
import { turned, lookOf, join, meets } from '../ink/shape.js';
import { pack } from '../ink/pack.js';
import { connect } from '../lib/rpc.js';
import { Scene, PEN } from '../ink/scene.js';

const SHARE = 6;       // ms of a frame for drawing; a crowded page makes the clock wait instead of the screen
const ROOM = 5e6;      // pixels in a canvas; a page zoomed in far is drawn a little softer
const SPEEDS = [1, 2, 4, .5];
const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
const clock = ms => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

/* The pen that is seen writing. Its point is where the element stands. */
const NS = 'http://www.w3.org/2000/svg';
function penOf() {
  const make = (tag, props, ...kids) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(props)) e.setAttribute(k, v); e.append(...kids); return e; };
  const nib = make('path', { class: 'nib' }), [x, y, width, height] = PEN.ring, ring = make('rect', { x, y, width, height, class: 'ring' }), part = name => make('path', { d: PEN[name], class: name });
  const body = make('g', { transform: `rotate(${PEN.turn})` }, nib, part('grasp'), ring, part('barrel'), part('shine'));
  const svg = make('svg', { 'aria-hidden': 'true', width: 1, height: 1 }, body), box = el('div.quill', {}, svg);
  return { box, hold(s) { box.style.setProperty('--c', s.color); nib.setAttribute('d', PEN.nib(s.tool)); } };
}

/* A video of the writing, made in a worker of its own while reading and writing go on. One at a time. */
let filming = null;
function cancel() { const f = filming; if (!f) return; filming = null; clearInterval(f.timer); f.worker?.terminate(); f.box.remove(); }
async function film({ strokes, size, rotation, page, area, name, backdrop }) {
  if (filming) return say('A video is already being made', { action: 'Cancel', run: cancel });
  const ink = pack(strokes.map(s => ({ page, id: s.id, ...lookOf(s), z: s.z, pts: area ? s.pts.map((v, i) => i % 3 === 2 ? v : v - area[i % 3]) : s.pts }))); // as it is now, whatever is written next
  // The number is kept from screen readers, which would read the message out each time it changes.
  const count = el('span.num', { 'aria-hidden': 'true' }), message = () => { const box = say('Making the video', { action: 'Cancel', run: cancel, stay: 0 }); box.querySelector('.grow').append(count); return box; };
  const job = filming = { worker: null, box: message(), done: null };
  // Another message takes its place for a while, and then it comes back.
  job.timer = setInterval(() => { if (!job.box.isConnected && !document.querySelector('.toast')) job.box = message(); if (job.done !== null) count.textContent = ` ${Math.floor(job.done * 100)}%`; }, 250);
  const end = () => { if (filming !== job) return false; filming = null; clearInterval(job.timer); job.worker?.terminate(); job.box.remove(); return true; };
  try {
    const { transfer = [], ...behind } = await backdrop(page, rotation, area); if (filming !== job) return;
    job.worker = new Worker('src/ink/film.js', { type: 'module' });
    const blob = await new Promise((ok, no) => {
      job.worker.onerror = e => no(new Error(e.message || 'its worker could not be started'));
      connect(job.worker, { progress: done => { job.done = done; } }).call('film', { ink, size, rotation, corner: area?.slice(0, 2), ...behind }, [ink.pts.buffer, ...transfer]).then(ok, no);
    });
    if (!end()) return; const url = URL.createObjectURL(blob);
    el('a', { href: url, download: name }).click(); setTimeout(() => URL.revokeObjectURL(url), 60000); say('Video saved');
  } catch (e) { if (end()) say(e.name === 'NoEncoder' ? e.message : `The video could not be made: ${e.message}`, { bad: true, stay: 8000 }); }
}

// Of a whiteboard without edges: all of its ink if that is not much more than what is seen, or else what lies around the window. In whole
// steps of its paper, and neither a strip nor a speck, which would make a poor picture.
function piece(viewport, strokes) {
  const [l, t, r, b] = viewport.window, w = r - l, h = b - t, all = strokes.reduce((a, s) => join(a, s.box), null), near = [l - w, t - h, r + w, b + h]; let out = all[2] - all[0] <= 3 * w && all[3] - all[1] <= 3 * h ? all : [Math.max(all[0], near[0]), Math.max(all[1], near[1]), Math.min(all[2], near[2]), Math.min(all[3], near[3])];
  if (out[2] <= out[0] || out[3] <= out[1]) return null; const least = Math.max(480, .45 * Math.max(out[2] - out[0], out[3] - out[1])), grow = (a, b, by) => b - a < by ? [(a + b - by) / 2, (a + b + by) / 2] : [a, b], [x, X] = grow(out[0], out[2], least), [y, Y] = grow(out[1], out[3], least), on = (v, way) => Math[way](v / 40) * 40; return [on(x - 30, 'floor'), on(y - 30, 'floor'), on(X + 30, 'ceil'), on(Y + 30, 'ceil')];
}

export function replayer() {
  let now = null;
  const act = (name, sign, text, run) => el('button.btn', { type: 'button', 'data-play': name, 'data-tip': text, 'aria-label': text, onclick: run }, icon(sign));
  const mark = (sign, text) => { play.replaceChildren(icon(sign)); play.dataset.tip = text; play.setAttribute('aria-label', text); };
  const play = act('play', 'pause', 'Pause', () => toggle()), slider = el('input.slider', { type: 'range', min: 0, max: 1000, value: 0, 'aria-label': 'Place in the replay' }), time = el('output.num.quiet'), speed = el('button.btn.num', { type: 'button', 'data-play': 'speed', 'data-tip': 'Speed', onclick: () => faster() });
  const bar = el('div.float.player', { role: 'group', 'aria-label': 'Replay of the writing', hidden: true }, play, slider, time, speed, act('video', 'save', 'Save as video', () => save()), act('close', 'close', 'Close the replay', () => stop()));
  document.body.append(bar); lens(bar); slider.addEventListener('input', () => { if (now) seek(slider.value / 1000 * now.scene.long); });
  let rate = 1; const said = () => { speed.textContent = `${rate === .5 ? '½' : rate}×`; speed.setAttribute('aria-label', `Speed: ${rate === .5 ? 'half' : rate + ' times'}`); }; said();
  function faster() { rate = SPEEDS[(SPEEDS.indexOf(rate) + 1) % SPEEDS.length]; said(); }

  // The ink of the page may still be on its way from the disk.
  async function start({ viewport, notes, desk, name, backdrop, dark = false }) {
    stop(); const page = viewport.page, ink = notes.page(page); await ink.ready; const view = viewport.view(page); if (now || !view || viewport.page !== page) return;
    const free = !viewport.edges(page), all = [...ink.strokes.values()].sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : 1)); if (!all.length) return say(`Nothing is written on ${free ? 'the whiteboard' : 'this page'} yet`);
    const area = free ? piece(viewport, all) : null, strokes = area ? all.filter(s => meets(s.box, area)) : all; if (free && !area || !strokes.length) return say('Nothing is written near this place of the whiteboard'); if (free) viewport.hold();
    const frame = () => { if (!area) return viewport.frameOf(page); const [s, , , , x, y] = viewport.matrixOf(page); return { left: area[0] * s + x, top: area[1] * s + y, width: (area[2] - area[0]) * s, height: (area[3] - area[1]) * s }; };
    const size = area ? [area[2] - area[0], area[3] - area[1]] : viewport.points(page), r = viewport.rotation, f = frame(), wide = r % 180 ? size[1] : size[0], k = Math.min(viewport.dpr, Math.sqrt(ROOM / (f.width * f.height))), w = Math.round(f.width * k), h = Math.round(f.height * k);
    const sheet = cls => el(`canvas.${cls}`, { width: w, height: h }), marks = sheet('marked'), done = sheet('done'), live = sheet('live'), pen = penOf(), box = el(`div.replay${dark ? '.dark' : ''}`, { 'aria-hidden': 'true' }, marks, done, live, pen.box);
    marks.addEventListener('contextrestored', () => { if (now?.box !== box) return; const { t } = now.scene; now.scene.seek(0); seek(t); }); const layers = [marks, done, live].map(c => Object.assign(c.getContext('2d'), { dark })), scene = new Scene(strokes, wide, area ? [w / wide, 0, 0, w / wide, -area[0] * w / wide, -area[1] * w / wide] : turned(r, ...size).map(v => v * w / wide), layers, { hold: pen.hold, under: on => live.classList.toggle('under', on) });
    const n = now = { viewport, notes, desk, page, view, area, frameNow: frame, box, pen, w, scene, layers, playing: true, last: 0, frame: 0, led: true, ends: [], video: () => film({ strokes, size, rotation: r, page, area, name: area ? `${name}.mp4` : `${name} ${page + 1}.mp4`, backdrop }) };
    if (area) lie(n); view.el.append(box); view.el.classList.add('replayed'); document.body.classList.add('replaying'); bar.hidden = false; n.still = gliding(pen.box); pen.hold(strokes[0]); mark('pause', 'Pause');
    const gone = () => stop(), let_go = () => { n.led = false; }; const moved = () => { if (now === n && !n.frame) show(n, performance.now()); }; viewport.addEventListener('zoomed', moved); /* also while it stands still, it stays where the page is */ notes.addEventListener('changed', gone); desk.addEventListener('wheel', let_go, { passive: true }); desk.addEventListener('touchmove', let_go, { passive: true });
    n.ends.push(() => { viewport.removeEventListener('zoomed', moved); notes.removeEventListener('changed', gone); desk.removeEventListener('wheel', let_go); desk.removeEventListener('touchmove', let_go); }); n.frame = requestAnimationFrame(tick);
  }
  // On a board without edges its canvases lie where this piece of it is. That changes with its size, and now and then when it is moved far.
  function lie(n) { const { left, top, width, height } = n.frameNow(), key = [left, top, width].join(); if (n.lies === key) return; n.lies = key; Object.assign(n.box.style, { inset: 'auto', left: left + 'px', top: top + 'px', width: width + 'px', height: height + 'px' }); }
  function stop() {
    if (!now) return; const n = now; now = null; cancelAnimationFrame(n.frame); for (const f of n.ends) f(); n.still(); n.view.el.classList.remove('replayed'); document.body.classList.remove('replaying'); bar.hidden = true; const had = bar.contains(document.activeElement);
    n.box.remove(); for (const g of n.layers) g.canvas.width = 0; if (had) n.desk.focus({ preventScroll: true });
  }
  function save() { const n = now; if (!n) return; stop(); n.video(); }
  function toggle() { const n = now; if (!n) return; if (n.scene.t >= n.scene.long) { seek(0); n.playing = true; } else n.playing = !n.playing; n.last = 0; mark(n.playing ? 'pause' : 'play', n.playing ? 'Pause' : 'Play'); n.frame ||= requestAnimationFrame(tick); }
  function seek(t) { const n = now; t = clamp(t, 0, n.scene.long); n.scene.seek(t); n.led = true; if (t < n.scene.long && !n.playing) mark('play', 'Play'); n.frame ||= requestAnimationFrame(tick); }

  function tick(at) {
    const n = now; if (!n) return; n.frame = 0; if (n.viewport.view(n.page) !== n.view) return stop(); // the page was scrolled away, or another PDF was opened
    const c = n.scene; if (n.playing) c.t = Math.min(c.long, c.t + (n.last ? Math.min(50, at - n.last) : 0) * rate); n.last = at;
    const behind = c.draw(SHARE); // when there is too much for one frame, the clock is held until it is down
    show(n, at); if (c.t >= c.long && !behind) { if (n.playing || !n.over) { n.playing = false; n.over = true; mark('again', 'Play again'); } } else n.over = false;
    n.box.classList.toggle('over', n.over); if (n.playing || behind) n.frame = requestAnimationFrame(tick); else n.last = 0;
  }

  function show(n, at) {
    const c = n.scene;
    if (at - (n.told ?? 0) > 90 || !n.playing || c.t >= c.long) { n.told = at; if (document.activeElement !== slider || n.playing) slider.value = c.t / c.long * 1000; slider.style.setProperty('--v', c.t / c.long); const text = `${clock(c.t)} / ${clock(c.long)}`; if (time.textContent !== text) { time.textContent = text; slider.setAttribute('aria-valuetext', text); } }
    if (n.area) lie(n); if (!c.tip) return; const { viewport: v } = n, f = n.frameNow(), [x, y, up] = c.place(f.width / n.w);
    n.pen.box.style.transform = `translate(${x.toFixed(2)}px,${(y - 9 * up).toFixed(2)}px) rotate(${c.sway(x).toFixed(2)}deg)`;
    // The page follows the pen when it leaves the window, unless the reader has taken the page in hand.
    if (!n.led || !n.playing) return; const [sx, sy] = v.look(), [W, H] = v.size, dx = f.left + x - sx, dy = f.top + y - sy, go = (d, all, page) => page <= all ? 0 : d < .14 * all ? d - .3 * all : d > .8 * all ? d - .6 * all : 0, gx = go(dx, W, f.width), gy = go(dy, H, f.height); if (gx || gy) v.pan(gx * .12, gy * .12);
  }

  /* Keys and presses. Whatever belongs to the page itself ends the replay first, and then does what it always does. */
  addEventListener('keydown', e => {
    if (!now || e.isComposing) return; const k = e.key, mine = () => { e.preventDefault(); e.stopPropagation(); };
    if (k === 'Escape') { mine(); stop(); } else if (k === ' ' && !e.target.closest?.('.player .btn')) { mine(); toggle(); }
    else if ((k === 'ArrowLeft' || k === 'ArrowRight') && !e.ctrlKey && !e.altKey) { mine(); seek(now.scene.t + (k === 'ArrowRight' ? 1 : -1) * Math.max(1000, now.scene.long / 20)); }
    else if (!/^(Tab|Enter|Shift|Control|Alt|Meta| |Page.*|Arrow.*|Home|End)$/.test(k) && e.code !== 'KeyR') stop();
  }, true);
  addEventListener('pointerdown', e => { if (now && e.button === 0 && e.pointerType !== 'touch' && !bar.contains(e.target)) stop(); }, true);
  return { start, stop, toggle, seek, get on() { return !!now; } };
}
