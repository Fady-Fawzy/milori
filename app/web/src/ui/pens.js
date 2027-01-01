// The writing bar: tools, recent colours, and the settings of the tool in use. It can be dragged, and it fades while writing.
import { el, $, gliding } from '../lib/dom.js';
import { icon } from './icons.js';
import { settings } from '../settings.js';
import { keyOf, run } from '../shortcuts.js';
import { closeMenu, toggleMenu } from './floating.js';
import { fill, outlineOf } from '../ink/shape.js';
import { written, presses, lawOf } from '../ink/kinds.js';
import { cut } from '../ink/erase.js';
import { FORMS } from '../ink/forms.js';
import { dot, nameOf, palette, renew } from './colors.js';
import { lens } from './lens.js';

// Every kind of pen keeps its own colour, thickness and opacity. The recent colours are the same for all of them.
const FIRST = { pen: { color: '#1f3fa8', width: 1.6, opacity: 1, press: true, recent: ['#1f3fa8', '#c62828', '#1c1f1e', '#2f8a3c'] },
  fountain: { color: '#1f3fa8', width: 2, opacity: 1, press: true }, calligraphy: { color: '#1c1f1e', width: 5, opacity: 1, press: true, nib: 40 }, brush: { color: '#1c1f1e', width: 6, opacity: 1, press: true },
  pencil: { color: '#1c1f1e', width: 1.8, opacity: 1, press: true }, marker: { color: '#c62828', width: 4, opacity: .85 },
  highlighter: { color: '#ffe14d', width: 14, opacity: .75, press: false, straight: false, recent: ['#ffe14d', '#b4ec6b', '#ffa8c9', '#8fd8ff'] }, eraser: { size: 24, mode: 'part' } };
const KINDS = { pen: ['Ballpoint', 'Ballpoint pen', 1.8], fountain: ['Fountain', 'Fountain pen', 2.4], calligraphy: ['Calligraphy', 'Calligraphy pen', 5.5], brush: ['Brush', 'Brush pen', 5.5], pencil: ['Pencil', 'Pencil', 2.6], marker: ['Felt tip', 'Felt tip pen', 4.5] }; // name, whole name, and a thickness that shows what it does
const FAVOURITES = 11;
const RANGE = { pen: [.4, 12], fountain: [.6, 16], calligraphy: [1.5, 24], brush: [1.5, 40], pencil: [.6, 12], marker: [1, 24], highlighter: [4, 30], eraser: [8, 80] }; // points of ink; the eraser is as large on screen at any zoom
const TITLE = { pen: 'Pen', highlighter: 'Highlighter', eraser: 'Eraser', shape: 'Shapes' };
// The shapes as they look, to choose from: in the menu of the bar, and in that of the whiteboard
export const formRow = (run, now = null) => el('div.forms', { role: 'group', 'aria-label': 'Shapes' }, ...FORMS.map(([k, name]) => el('button.form', { type: 'button', role: 'menuitemradio', 'aria-checked': String(k === now), tabIndex: -1, 'data-form': k, 'aria-label': name, 'data-tip': name, onclick: () => { closeMenu(true); run('shape', k); } }, icon(`form-${k}`))));
const phone = matchMedia('(max-width: 640px)');

const own = kind => ({ ...FIRST[kind], ...settings.get(kind) }), kept = settings.get('kind'); let inHand = kept in KINDS ? kept : 'pen'; const kindNow = () => inHand; // the pen of this tab; another tab can hold another one
const better = () => ({ on: true, amount: .6, ...settings.get('better') }); // whether writing with a mouse or a finger is made neater once it is finished, and how much; the same for every pen
const formNow = () => { const f = settings.get('form'); return FORMS.some(([k]) => k === f) ? f : 'arrow'; }; // the shape that was drawn last
// A shape is drawn with the pen that is in the hand, so it has that pen's colour, thickness and all.
export const styleOf = tool => tool === 'shape' ? { ...styleOf('pen'), neat: 0, form: formNow() } : tool === 'pen' ? { ...own(kindNow()), recent: own('pen').recent, kind: kindNow(), neat: better().on ? better().amount : 0 } : own(tool);
const favourites = () => (settings.get('favourites') ?? []).filter(f => f.kind in KINDS), traits = ({ kind, color, width, opacity, press, nib }) => ({ kind, color, width, opacity, press, nib }), alike = (a, b) => ['kind', 'color', 'width', 'opacity', 'nib'].every(k => a[k] === b[k]) && !!a.press === !!b.press;
const nameFor = f => [KINDS[f.kind][1], nameOf(f.color), `${f.width.toFixed(1)} pt`, f.opacity < 1 && `${Math.round(f.opacity * 100)}% opacity`, f.nib !== undefined && `nib at ${f.nib}°`, presses(f.kind) && !f.press && 'no pressure'].filter(Boolean).join(', ');

/* A short written line in the real ink */
const WAVE = [[10, .6, .2], [20, .3, .5], [28, .66, .6], [38, .32, .75], [47, .68, .7], [57, .36, .55], [66, .52, .15]];
const LINE = Array.from({ length: 60 }, (_, i) => { const t = i / 59; return [.09 + .82 * t, -Math.sin(t * 12.2), .24 + .56 * Math.sin(t * 4.4 + .5) ** 2, .35 + 1.1 * Math.abs(Math.cos(t * 12.2))]; }); // across, down, pressure, speed
// Not drawn by the graphics chip: with several small pictures in one moment, it put parts of one into another.
function sample(canvas, w, h, tool, s = styleOf(tool), width = s.width) {
  const d = devicePixelRatio, g = canvas.getContext('2d', { willReadFrequently: true }), k = 96 / 72 * 1.25, kind = s.kind ?? tool;
  canvas.width = Math.round(w * d); canvas.height = Math.round(h * d); if (tool === 'eraser') return rubbed(g, w, h, d, s);
  width = Math.min(width, h / k / (h > 40 ? 1.3 : 2.2)); const high = Math.max(3, Math.min(.2 * h, (h - width * k * 1.35) / 2 - 1)), line = written(kind, width, LINE.map(([x, y, p, v]) => [x * w / k, (h / 2 + y * high) / k, s.press ? p : .5, v]), s.press);
  g.setTransform(d * k, 0, 0, d * k, 0, 0); fill(g, s, outlineOf({ tool: kind, width, nib: s.nib === undefined ? undefined : -s.nib, pts: line.flat() }).path());
}

// The same line with the eraser on it, doing what it would do
function rubbed(g, w, h, d, { size, mode }) {
  const r = Math.min(size, h - 6) / 2, line = { tool: 'pen', width: h > 40 ? 4 : 2.5, pts: new Float32Array(WAVE.flatMap(([x, y, p]) => [x * w / 76, (y - .5) * h * .8 + h / 2, p])) };
  const at = [w * .53, h / 2], left = mode === 'whole' ? [line.pts] : cut(line, [[...at, ...at]], r) ?? [line.pts];
  g.setTransform(d, 0, 0, d, 0, 0); g.globalAlpha = mode === 'whole' ? .22 : 1; g.fillStyle = '#1c1f1e'; for (const pts of left) g.fill(outlineOf({ ...line, pts }).path());
  g.globalAlpha = 1; g.strokeStyle = '#56605c'; g.lineWidth = 1.5; g.beginPath(); g.arc(...at, r, 0, 2 * Math.PI); g.stroke();
}

// A surface is a place to write: { writer, viewport, desk, style, chosen }. The PDF is one, the whiteboard another.
export function writingBar({ past, back }) {
  const surfaces = [], holding = () => surfaces.find(s => s.writer.lasso.any);
  // Four tools are at hand. The two that are needed seldom share one place, which shows the one of them that is in use.
  const often = ['pen', 'highlighter', 'eraser', 'lasso'], seldom = ['shape', 'cover', 'hand'], tools = [...often, ...seldom], label = { ...TITLE, lasso: 'Lasso: draw around ink, or tap it', cover: 'Cover: draw over what you want to learn', hand: 'Hand: drag to move the page' };
  let on = false, tool = settings.get('tool') ?? 'pen', panel = null, fade = 0;
  if (!tools.includes(tool)) tool = 'pen';

  const grip = el('button.grip.wide', { type: 'button', 'data-tip': 'Move this bar. Right-click makes it small.', 'aria-label': 'Move the writing bar. Use the arrow keys.' }, icon('grip'));
  const buttons = Object.fromEntries(often.map(t => [t, el('button.btn', { type: 'button', 'data-tip': label[t], 'data-command': t, 'aria-label': label[t], onclick: () => t === tool && t in TITLE ? settingsOf() : run(t) }, icon(t))]));
  const others = el('button.btn.wide', { type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: () => { closePanel(); toggleMenu(others, [formRow(run, on && tool === 'shape' ? formNow() : null), 'line', ...seldom.filter(t => t !== 'shape' && (t !== 'cover' || !document.documentElement.classList.contains('alone'))).map(t => ({ label: t === 'cover' ? 'Cover words' : 'Hand', key: keyOf(t), on: on && t === tool ? true : undefined, run: () => run(t) })), ...(over || document.documentElement.classList.contains('alone') ? [] : ['line', { label: 'Picture on the page', run: () => run('picture') }, { label: 'Text on the page', run: () => run('words') }]), 'line', { label: 'Make this bar small', run: () => fold(true) }], null, true); } });
  const dabs = el('span.dabs.wide', { role: 'group', 'aria-label': 'Recent colours' });
  const dab = el('button.dab.phone', { type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', onclick: () => tool === 'lasso' ? holding()?.chosen.pick(dab) : settingsOf() }, el('i'));
  const show = el('button.btn.sample.wide', { type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', onclick: () => settingsOf() }, icon('tune'));
  const inkOnly = [el('span.sep.wide'), dabs, dab, show];
  const steps = [['undo', 'Undo'], ['redo', 'Redo']].map(([name, text]) => el('button.btn', { type: 'button', 'data-tip': text, 'data-command': name, 'aria-label': text, disabled: true, onclick: () => run(name) }, icon(name)));
  const step = () => { steps[0].disabled = !past.canUndo; steps[1].disabled = !past.canRedo; };
  let owing = false; past.addEventListener('changed', () => { if (surfaces.some(s => s.writer.lasso.busy)) owing = true; else step(); }); // while chosen ink is on its way down it goes first, and the buttons are painted after it
  const core = el('button.core', { type: 'button', 'data-tip': 'Open the writing bar', 'aria-label': 'Open the writing bar' }); // all that is left of the bar while it is small: the tool in hand, in its colour
  const bar = el('div.float.pens', { role: 'toolbar', 'aria-label': 'Writing tools', hidden: true }, core, el('i.drop'), grip, ...Object.values(buttons), others, ...inkOnly, el('span.sep.wide'), ...steps);
  document.body.append(bar); lens(bar);

  /* Tools */
  function refresh() {
    buttons.pen.dataset.tip = KINDS[kindNow()][1]; buttons.pen.setAttribute('aria-label', KINDS[kindNow()][1]);
    for (const t of often) { const now = on && t === tool; buttons[t].classList.toggle('is-on', now); buttons[t].setAttribute('aria-pressed', String(now)); }
    { const now = on && seldom.includes(tool); others.classList.toggle('is-on', now); others.replaceChildren(icon(!now ? 'more' : tool === 'shape' ? `form-${formNow()}` : tool)); others.dataset.tip = !now ? 'Shapes and more tools' : tool === 'shape' ? `${FORMS.find(([k]) => k === formNow())[1]}: draw from corner to corner. Shift keeps it even.` : label[tool]; others.setAttribute('aria-label', others.dataset.tip); if (now) others.dataset.command = tool; else delete others.dataset.command; }
    const inks = tool in TITLE; for (const e of inkOnly) e.classList.toggle('off', !inks); dab.disabled = false;
    if (tool === 'lasso') { dab.classList.remove('off'); hue(); } // it stays, so nothing moves under the thumb, and colours the chosen ink
    if (inks) {
      const s = styleOf(tool), rubs = tool === 'eraser'; dabs.classList.toggle('off', rubs); if (!rubs) renew(dabs, ...(s.recent.includes(s.color) ? s.recent : [s.color, ...s.recent].slice(0, 4)).map(c => dot(c, c === s.color, () => change({ color: c }))));
      dab.firstChild.style.setProperty('--c', rubs ? 'transparent' : s.color); dab.classList.toggle('rubs', rubs);
      show.dataset.tip = rubs ? 'Size, and how much to rub out' : 'Thickness, colour and opacity'; for (const b of [show, dab]) b.setAttribute('aria-label', `${titleOf()} settings`);
    }
    core.replaceChildren(icon(tool === 'shape' ? `form-${formNow()}` : tool)); core.style.setProperty('--c', tool === 'pen' || tool === 'highlighter' || tool === 'shape' ? styleOf(tool).color : 'transparent'); pointer();
  }
  const inked = () => tool === 'shape' ? 'pen' : tool; // whose settings these are
  const titleOf = () => inked() === 'pen' ? KINDS[kindNow()][1] : TITLE[tool];
  function hue() { const s = holding(); dab.disabled = !s; dab.classList.remove('rubs'); dab.firstChild.style.setProperty('--c', s ? s.chosen.looks() : 'transparent'); dab.setAttribute('aria-label', 'Colour of the chosen ink'); }
  function change(values) {
    const tool = inked(), { recent, kind = tool, neat, ...s } = { ...styleOf(tool), ...values }, colors = values.color && !recent.includes(values.color) ? [values.color, ...recent].slice(0, 4) : recent;
    settings.set(kind, kind === tool && recent ? { ...s, recent: colors } : s); if (kind !== tool && colors !== recent) settings.set(tool, { ...own(tool), recent: colors }); renewed();
  }
  function renewed() { refresh(); for (const { writer } of surfaces) writer.restyle(); panel?.refresh(); told(); }
  let told = () => {}, hung = null; // who hears of every change, and where the settings hang while the bar is the window's
  // Another kind of pen, as it was last used, or a favourite with all that belongs to it
  function hold({ kind, ...values }) { if (Object.keys(values).length) { const { recent } = own(kind); settings.set(kind, { ...values, ...(recent && { recent }) }); } settings.set('kind', inHand = kind); renewed(); panel?.build(); }
  // The pointer shows the colour and the true size of the ink.
  const pointer = () => surfaces.forEach(point);
  function point({ desk, viewport, style }) {
    desk.classList.toggle('hand', on && tool === 'hand');
    if (!on || !viewport.count || !(tool in TITLE) || tool === 'shape') { desk.style.cursor = on && (tool === 'lasso' || tool === 'cover' || tool === 'shape') ? 'crosshair' : ''; return; }
    const s = style(tool), wide = tool === 'pen' ? 24 : 40, r = tool === 'eraser' ? s.size / 2 : Math.min(wide, Math.max(1.75, s.width * viewport.scale / 2)), n = Math.ceil(r) * 2 + 6, c = n / 2;
    const edge = r => lawOf(s.kind).thin ? `<line x1="${c - r * Math.cos(s.nib * Math.PI / 180)}" x2="${c + r * Math.cos(s.nib * Math.PI / 180)}" y1="${c + r * Math.sin(s.nib * Math.PI / 180)}" y2="${c - r * Math.sin(s.nib * Math.PI / 180)}" stroke-linecap="round" ` : '';
    const form = { pen: edge(r) ? `${edge(r)}stroke="#fff" stroke-opacity=".9" stroke-width="5"/>${edge(r)}stroke="${s.color}" stroke-width="3"/>` : `<circle cx="${c}" cy="${c}" r="${r + 1}" fill="#fff" fill-opacity=".9"/><circle cx="${c}" cy="${c}" r="${r}" fill="${s.color}"/>`,
      highlighter: `<rect x="${c - 2.5}" y="${c - r}" width="5" height="${2 * r}" rx="1.5" fill="${s.color}" stroke="#1c1f1e" stroke-opacity=".55"/>`,
      eraser: `<circle cx="${c}" cy="${c}" r="${r}" fill="#fff" fill-opacity=".45" stroke="#fff" stroke-width="3.5"/><circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="#56605c" stroke-width="1.5"/>` }[tool];
    desk.style.cursor = `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${n}" height="${n}">${form}</svg>`)}") ${c} ${c}, crosshair`;
  }

  function use(t, open = true) {
    if (t) { tool = t; settings.set('tool', t); }
    if (on && !open) home(); on = open; closePanel(); bar.hidden = !on; document.body.classList.toggle('inking', on); document.body.classList.toggle('covering', on && tool === 'cover'); for (const { writer } of surfaces) writer.use(on ? tool : null);
    const b = $('#pen'); b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on));
    refresh(); if (on) place(); told();
  }

  /* Settings of the tool */
  function settingsOf() {
    if (panel) return closePanel(); const tool = inked();
    const box = el('div.float.pen-set', { role: 'dialog' }); let paint = () => {};
    const row = (name, name2, control) => el('label.row', { htmlFor: control.id }, el('span', { id: name2 }, name), control), toggle = (id, on) => { const e = el('input.switch', { type: 'checkbox', role: 'switch', id, checked: !!on, onchange: () => change({ [id]: e.checked }) }); return e; };
    const range = (name, key, value, read, say, min = 0, max = 100, keep = change) => { const out = el('span.quiet.num'), i = el('input.slider', { type: 'range', min, max, 'aria-label': name }); i.value = value; const show = () => { out.textContent = say(read(+i.value)); i.setAttribute('aria-valuetext', out.textContent); i.style.setProperty('--v', (i.value - min) / (max - min)); }; i.addEventListener('input', () => { keep({ [key]: read(+i.value) }); show(); }); show(); return [el('div.row.range', {}, el('span', {}, name), i, out)]; }; // all of it in one line
    // One choice out of a few: the arrow keys go through them
    const choice = (e, now, pick) => { const all = [...e.children], mark = () => { for (const b of all) { const is = b.value === now(); b.setAttribute('aria-checked', String(is)); b.tabIndex = is ? 0 : -1; } }; for (const b of all) b.onclick = () => pick(b.value);
      e.addEventListener('keydown', k => { const by = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[k.key]; if (!by) return; k.preventDefault(); all[(all.indexOf(document.activeElement) + by + all.length) % all.length].click(); (e.isConnected ? e : $('.kinds', box))?.querySelector('[aria-checked="true"]').focus(); }); return mark; };
    // What is needed seldom is folded away. It stays open while the settings are, also for another kind of pen.
    let all = false; const rest = (...rows) => { const part = el('div.further', { id: 'further', hidden: !all }, ...rows), b = el('button.unfold', { type: 'button', 'aria-expanded': String(all), 'aria-controls': 'further', onclick: () => { all = part.hidden; part.hidden = !all; b.setAttribute('aria-expanded', String(all)); if (panel) beside(); if (all) part.scrollIntoView({ block: 'nearest' }); } }, 'More', icon('down')); return [b, part]; };
    // Made anew for another kind of pen, which can have other settings
    function build() {
      const s = styleOf(tool), kind = s.kind ?? tool, [least, most] = RANGE[kind], toV = w => Math.round(Math.log(w / least) / Math.log(most / least) * 100), toW = v => Math.round(least * (most / least) ** (v / 100) * 10) / 10, big = el('canvas.try'), hadKind = document.activeElement?.closest?.('.kinds'), hadFav = [...box.querySelectorAll('.fav')].indexOf(document.activeElement);
      box.setAttribute('aria-label', `${titleOf()} settings`);
      if (tool === 'eraser') {
        const modes = el('span.seg.modes', { role: 'radiogroup', 'aria-label': 'What to rub out' }, ...[['part', 'Where I rub'], ['whole', 'Whole stroke']].map(([value, text]) => el('button', { type: 'button', role: 'radio', value }, text))), mark = choice(modes, () => styleOf(tool).mode, mode => change({ mode }));
        box.replaceChildren(big, modes, ...range('Size', 'size', toV(s.size), w => Math.round(toW(w)), w => `${w} px`)); paint = () => { mark(); sample(big, big.clientWidth || 272, 56, tool); }; return paint();
      }
      const colors = el('div.colors', { role: 'group', 'aria-label': 'Colour' }), field = el('input', { type: 'color', value: s.color, 'aria-label': 'Choose another colour' }); field.addEventListener('change', () => change({ color: field.value }));
      const thick = range('Thickness', 'width', toV(s.width), toW, w => `${w.toFixed(1)} pt`), clear = range('Opacity', 'opacity', Math.round(s.opacity * 100), v => v / 100, v => `${Math.round(v * 100)}%`, 10);
      if (tool !== 'pen') { box.replaceChildren(big, colors, ...thick, ...rest(...clear, row('Always draw straight lines', 'straight-name', toggle('straight', s.straight)))); }
      const kinds = el('div.kinds', { role: 'radiogroup', 'aria-label': 'Kind of pen' }, ...Object.entries(KINDS).map(([k, [name]]) => el('button.kind', { type: 'button', role: 'radio', value: k, 'aria-label': name }, el('canvas')))), called = el('p.called', { 'aria-hidden': 'true' }), nameIt = k => { called.textContent = KINDS[k][0]; }, mark = choice(kinds, kindNow, k => hold({ kind: k })), kept = el('div.favs', { role: 'group', 'aria-label': 'Favourite pens' });
      for (const [t, at] of [['pointerover', e => e.target.closest('.kind')?.value], ['pointerleave', () => null]]) kinds.addEventListener(t, e => nameIt(at(e) ?? kindNow())); // the name of the pen under the pointer, or else of the one in the hand
      const star = el('button.btn.star', { type: 'button', onclick: () => { const all = favourites(), me = traits(styleOf('pen')), is = all.some(f => alike(f, me)); if (is || all.length < FAVOURITES) settings.set('favourites', is ? all.filter(f => !alike(f, me)) : [...all, me]); paint(); } }, icon('star')); star.setAttribute('aria-label', 'Favourite pen'); let shown = '';
      // This belongs to the hand, not to one pen
      const improve = values => { settings.set('better', { ...better(), ...values }); renewed(); }, much = range('How much', 'amount', Math.round(better().amount * 100), v => v / 100, v => `${Math.round(v * 100)}%`, 10, 100, improve), auto = el('input.switch', { type: 'checkbox', role: 'switch', id: 'better', checked: better().on, onchange: () => { improve({ on: auto.checked }); tell(); if (panel) beside(); } }), tell = () => { for (const e of much) e.hidden = !auto.checked; }; tell();
      if (tool === 'pen') box.replaceChildren(el('div.trial', {}, big, star), kinds, called, kept, colors, ...thick, ...rest(...clear, ...(s.nib === undefined ? [] : range('Nib angle', 'nib', s.nib, v => v, v => `${v}°`, 0, 175)), ...(presses(kind) ? [row(kind === 'pencil' ? 'Darker when I press harder' : 'Thicker when I press harder', 'press-name', toggle('press', s.press))] : []), row('Improve my handwriting', 'better-name', auto), ...much, row('Level lines, even letters', 'level-name', el('input.switch', { type: 'checkbox', role: 'switch', id: 'level', checked: !!settings.get('level'), onchange: e => settings.set('level', e.target.checked) }))));
      paint = () => {
        const s = styleOf(tool); renew(colors, ...palette(tool, s.color, color => change({ color }), field)); sample(big, big.clientWidth || (tool === 'pen' ? 232 : 272), 56, tool); if (tool !== 'pen') return;
        mark(); nameIt(kindNow()); for (const b of kinds.children) { const s = { ...own(b.value), kind: b.value }, looks = [s.color, s.opacity, s.press, s.nib, devicePixelRatio].join(); if (b.looks !== looks) { b.looks = looks; sample(b.firstChild, 76, 44, 'pen', s, KINDS[b.value][2]); /* wider than the round window it is seen through */ } } // not at every step of a slider
        const all = favourites(), is = all.some(f => alike(f, traits(s))), text = is ? 'Take this pen out of the favourites' : all.length < FAVOURITES ? 'Keep this pen as a favourite' : 'Take one out to keep another'; star.classList.toggle('is-on', is); star.setAttribute('aria-pressed', String(is)); star.dataset.tip = text;
        const list = JSON.stringify([all, devicePixelRatio]); if (list === shown) { [...kept.querySelectorAll('.fav')].forEach((b, i) => b.setAttribute('aria-pressed', String(alike(all[i], traits(s))))); return; } shown = list;
        const chips = all.map(f => { const c = el('canvas'), text = nameFor(f), b = el('button.fav', { type: 'button', 'data-tip': text, 'aria-label': text, 'aria-pressed': String(alike(f, traits(s))), onclick: () => hold(f) }, c); sample(c, 60, 32, 'pen', f, Math.max(1.2, Math.min(f.width, 5))); return b; });
        renew(kept, ...chips); kept.hidden = !chips.length;
      };
      paint(); if (hadKind) $('.kinds [aria-checked="true"]', box)?.focus(); else if (hadFav >= 0) box.querySelectorAll('.fav')[hadFav]?.focus(); if (panel) beside();
    }
    document.body.append(box); panel = { box, build, refresh: () => paint() }; build(); for (const b of [show, dab]) b.setAttribute('aria-expanded', 'true'); show.classList.add('is-on');
    beside(); if (hung === null && document.activeElement?.matches(':focus-visible')) ($('.kinds [aria-checked="true"]', box) ?? $('.dab.is-on:not(.own), [aria-checked="true"]', box) ?? $('.dab', box)).focus();
  }
  function closePanel() { if (!panel) return; panel.box.remove(); panel = null; hung = null; for (const b of [show, dab]) b.setAttribute('aria-expanded', 'false'); show.classList.remove('is-on'); }
  // Heard before anything else, wherever the keyboard is: after a click it is still on the page or on the bar.
  addEventListener('keydown', e => { if (panel && e.key === 'Escape' && !e.isComposing) { e.preventDefault(); e.stopPropagation(); closePanel(); (phone.matches ? dab : show).focus(); } }, true);
  addEventListener('pointerdown', e => { if (panel && !panel.box.contains(e.target) && !bar.contains(e.target)) closePanel(); }, true);

  /* Place: kept as a share of the free room, so it stays on screen in any window */
  // Always reckoned with the widest set of tools, so changing the tool never moves the buttons from under the hand.
  let widest = 0; const measure = () => { bar.classList.remove('bubble'); const off = inkOnly.filter(e => e.classList.contains('off')), was = [...dabs.children]; for (const e of off) e.classList.remove('off'); dabs.replaceChildren(...FIRST.pen.recent.map(c => dot(c, false))); widest = bar.offsetWidth; dabs.replaceChildren(...was); for (const e of off) e.classList.add('off'); bar.classList.toggle('bubble', at.small); };
  const room = () => { if (!widest) measure(); const top = 56, w = widest, h = bar.offsetHeight; return { l: 8, t: top, w: Math.max(0, innerWidth - w - 24), h: Math.max(0, innerHeight - h - top - 20) }; };
  // `small`: only a bubble is shown, with its middle at `sx`, `sy`, as shares of the window. It stands where the bar was pressed, `gx` and `gy`
  // from the bar's corner, so one press after the other opens and closes it in the same place.
  const at = { x: .5, y: 1, small: false, sx: .5, sy: .9, gx: 0, gy: 0, ...settings.get('bar') }; const over = location.search === '?screen'; if (over) at.small = false; const keepBar = () => settings.set('bar', over ? { ...at, small: !!settings.get('bar')?.small } : { ...at });
  const middle = () => { const r = (bar.offsetHeight || 44) / 2; return [Math.min(innerWidth - r - 8, Math.max(r + 8, at.sx * innerWidth)), Math.min(innerHeight - r - 8, Math.max(56 + r, at.sy * innerHeight)), r]; };
  let spot = null; const where = () => on ? spot ??= bar.getBoundingClientRect() : null; // where the bar is, asked only once for each place
  let kept = null; const home = () => { const r = at.small ? null : where(); if (r) kept = { up: innerHeight - r.top, right: r.right }; return kept; }; // its height above the lower edge, also while it is away: it will be there again
  function place() {
    spot = null; if (!on) return; bar.classList.toggle('bubble', at.small);
    if (at.small && !phone.matches) { const [x, y, r] = middle(); bar.style.transform = `translate(${Math.round(x - r)}px,${Math.round(y - r)}px)`; return; }
    if (phone.matches) bar.style.transform = ''; else { const r = room(); bar.style.transform = `translate(${Math.round(r.l + at.x * r.w)}px,${Math.round(r.t + at.y * r.h)}px)`; }
    if (panel) beside();
  }
  function beside() {
    if (hung !== null) { const p = panel.box, w = p.offsetWidth; p.style.maxHeight = innerHeight - 16 + 'px'; p.style.top = '8px'; p.style.left = Math.max(8, Math.min(innerWidth - w - 8, hung - w / 2)) + 'px'; return; }
    const b = bar.getBoundingClientRect(), p = panel.box, at = p.scrollTop; p.style.maxHeight = ''; if (phone.matches) { p.style.left = p.style.top = ''; return; }
    // Above the bar if it fits there, or else where there is more room; in a low window it is shortened and scrolls, so that it does not lie on the bar.
    const above = b.top - 64, below = innerHeight - b.bottom - 16, up = p.offsetHeight <= above || above >= below, room = up ? above : below; if (p.offsetHeight > room && room >= 160) p.style.maxHeight = room + 'px';
    p.scrollTop = at; const w = p.offsetWidth, h = p.offsetHeight;
    p.style.left = Math.max(8, Math.min(innerWidth - w - 8, show.getBoundingClientRect().right - w)) + 'px'; p.style.top = Math.max(56, Math.min(innerHeight - h - 8, up ? b.top - h - 8 : b.bottom + 8)) + 'px';
  }
  function fold(small, x, y) {
    if (small === at.small) return; const within = bar.contains(document.activeElement), keys = within && document.activeElement.matches(':focus-visible'); closePanel(); const b = bar.getBoundingClientRect();
    if (small) { x ??= b.left + b.width / 2; y ??= b.top + b.height / 2; Object.assign(at, { small, sx: x / innerWidth, sy: y / innerHeight, gx: x - b.left, gy: y - b.top }); place(); }
    else { const [mx, my] = middle(); at.small = false; place(); if (!phone.matches) move(mx - at.gx, my - at.gy); }
    keepBar(); if (keys) (small ? core : grip).focus({ preventScroll: true }); else if (within) back(); // the keyboard goes back to the page, unless it is what did this
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const now = bar.style.transform, from = small ? '50% 50%' : `${at.gx}px ${at.gy}px`; bar.animate([{ transform: `${now} scale(${small ? 1.7 : .3})`, transformOrigin: from, opacity: 0 }, { transform: `${now} scale(1)`, transformOrigin: from, opacity: 1 }], { duration: 200, easing: 'cubic-bezier(.2, 1.2, .4, 1)' }); // out of the bubble, and back into it
  }
  bar.addEventListener('contextmenu', e => { e.preventDefault(); if (drag) return; fold(!at.small, e.clientX, e.clientY); });
  core.addEventListener('click', () => { if (!moved) fold(false); });
  const move = (x, y) => { if (at.small && !phone.matches) { const d = bar.offsetHeight / 2; at.sx = (x + d) / innerWidth; at.sy = (y + d) / innerHeight; const [mx, my] = middle(); at.sx = mx / innerWidth; at.sy = my / innerHeight; return place(); } const r = room(); at.x = r.w ? Math.min(1, Math.max(0, (x - r.l) / r.w)) : .5; at.y = r.h ? Math.min(1, Math.max(0, (y - r.t) / r.h)) : 1; place(); };
  let drag = null, moved = false; // a bubble that was moved is not opened by letting it go
  bar.addEventListener('pointerdown', e => { moved = false; if (phone.matches || e.button || e.target.closest('button:not(.grip, .core)')) return; const b = bar.getBoundingClientRect(); drag = { dx: e.clientX - b.left, dy: e.clientY - b.top }; bar.setPointerCapture(e.pointerId); bar.classList.add('dragged'); drag.still = gliding(bar); });
  bar.addEventListener('pointermove', e => { if (!drag) return; if (at.small && !moved) { const b = bar.getBoundingClientRect(); if (Math.hypot(e.clientX - b.left - drag.dx, e.clientY - b.top - drag.dy) < 4) return; } moved = true; drag.x = e.clientX; drag.y = e.clientY; drag.frame ||= requestAnimationFrame(() => { if (!drag) return; drag.frame = 0; move(drag.x - drag.dx, drag.y - drag.dy); }); });
  const drop = () => { if (!drag) return; if (drag.x !== undefined) move(drag.x - drag.dx, drag.y - drag.dy); drag.still(); drag = null; bar.classList.remove('dragged'); keepBar(); if (at.small && !moved) fold(false); };
  bar.addEventListener('pointerup', drop); bar.addEventListener('pointercancel', drop);
  grip.addEventListener('keydown', e => { const d = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] }[e.key]; if (!d) return; e.preventDefault(); const b = bar.getBoundingClientRect(); move(b.left + d[0], b.top + d[1]); keepBar(); });
  addEventListener('storage', e => { if (e.key !== 'settings') return; renewed(); panel?.build(); }); // the tabs share their pens: what is shown here is what will write
  addEventListener('resize', () => { widest = 0; if (on) refresh(); place(); });

  function join(surface) {
    const { writer, viewport, chosen } = surface, { lasso } = writer; surfaces.push(surface);
    // Out of the way while writing
    writer.addEventListener('start', () => { clearTimeout(fade); bar.classList.add('faded', 'untouchable'); });
    writer.addEventListener('end', () => { clearTimeout(fade); bar.classList.remove('untouchable'); // can be used at once, though it brightens a little later
      fade = setTimeout(() => bar.classList.remove('faded'), 600); });
    lasso.addEventListener('changed', () => { if (owing && !lasso.busy) { owing = false; setTimeout(step, 60); } if (on && tool === 'lasso') hue(); });
    // Ink is chosen in one place at a time, so it is always clear what the keys and the bar will change.
    lasso.addEventListener('changed', () => { if (lasso.any) for (const s of surfaces) if (s !== surface && s.writer.lasso.any) s.writer.lasso.clear(); });
    viewport.addEventListener('rest', () => point(surface)); chosen.avoid(where); writer.use(on ? tool : null); point(surface);
  }

  // Painted once, out of sight, before it is needed. Answers with what takes it away again.
  function rehearse() { if (on) return () => {}; refresh(); bar.classList.add('away'); bar.hidden = false; bar.inert = true; return () => { bar.classList.remove('away'); bar.inert = false; bar.hidden = !on; }; }

  return {
    set told(f) { told = f; }, get kind() { return kindNow(); }, color: color => change({ color }), close: closePanel, get open() { return !!panel; },
    // The settings, under a button of the window that is this far from the left
    settings(x) { const was = !!panel; closePanel(); if (was || !(tool in TITLE)) return; hung = x; settingsOf(); },
    // What another page has in the hand is in the hand here as well
    take({ on: now, tool: t, kind }, can) { if (kind in KINDS) inHand = kind; if (tools.includes(t)) tool = t; use(null, now && can); },
    get colors() { if (!['pen', 'highlighter', 'shape'].includes(tool)) return []; const s = styleOf(tool); return s.recent.includes(s.color) ? s.recent : [s.color, ...s.recent].slice(0, 4); },
    use, join, where, home, rehearse, toggle: () => use(null, !on), get on() { return on; }, get tool() { return tool; } };
}
