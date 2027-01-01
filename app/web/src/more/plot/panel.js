// Glass dialog for drawing mathematical graphs as pen strokes on the PDF page or whiteboard.
import { el, $ } from '../../lib/dom.js';
import { icon } from '../../ui/icons.js';
import { closesBeside } from '../../ui/floating.js';
import { COLORS, dot, nameOf } from '../../ui/colors.js';
import { newId } from '../../ink/notes.js';
import { unturn } from '../../ink/shape.js';
import { CSS_PER_PT } from '../../reader/viewport.js';
import { parse, value, plot, plotSteps, FormulaError } from './math.js';

const MAX_ROWS = 4;
const DEFAULT_COLORS = ['#1f3fa8', '#c62828', '#2f8a3c', '#6a3fb5'];
const PEN_COLORS = COLORS.pen.map(([c]) => c);
const EXAMPLES = [
  ['sin x', 'y = sin(x)'],
  ['x² − 2', 'y = x² − 2'],
  ['1/x', 'y = 1/x'],
  ['circle', 'x² + y² = 9'],
];
const AXIS_COLOR = '#3b4240', GRID_COLOR = '#7c8783';
const PREVIEW_W = 360, PREVIEW_H = 260, BUDGET_MS = 6;
const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;

function parseBound(raw) {
  const s = raw.trim();
  if (!s) return null;
  let p;
  try { p = parse(s); } catch { throw new Error('Enter a number for the range, such as -5 or 2π.'); }
  if (p.kind !== 'y') throw new Error('Enter a number for the range, such as -5 or 2π.');
  const a = value(p, 0), b = value(p, 1.37);
  if (!Number.isFinite(a) || Math.abs(a - b) > 1e-9) throw new Error('Enter a number for the range, such as -5 or 2π.');
  return a;
}

function parseRange(fromEl, toEl, label) {
  const a = parseBound(fromEl.value), b = parseBound(toEl.value);
  if (a === null && b === null) return null;
  if (a === null || b === null) throw { input: a === null ? fromEl : toEl, message: `Enter both “from” and “to” for ${label}, or leave both empty.` };
  if (a >= b) throw { input: toEl, message: `The ${label} range must go from a smaller number to a larger one.` };
  return [a, b];
}

// Highlight the spot in the formula where the error happened.
function errorSpot(text, at) {
  const pos = clamp(at ?? 0, 0, text.length);
  const start = Math.max(0, pos - 14), end = Math.min(text.length, pos + 16);
  const before = (start > 0 ? '…' : '') + text.slice(start, pos);
  const hit = pos < text.length ? text.slice(pos, Math.min(text.length, pos + 1)) : ' ';
  const after = text.slice(Math.min(text.length, pos + 1), end) + (end < text.length ? '…' : '');
  return el('code.plot-spot', { 'aria-hidden': 'true' }, before, el('mark', {}, hit), after);
}

export function openPlot(app, { useBoard = false } = {}) {
  if ($('dialog.plot[open]')) return;
  const saved = app.settings.get('plot') ?? null;
  const savedItems = Array.isArray(saved?.items) ? saved.items.filter(it => it && typeof it.text === 'string' && it.text.trim()).slice(0, MAX_ROWS) : [];
  const before = document.activeElement;

  const rows = [];
  let activeRow = null, openSwatch = null;
  let gridOn = saved?.grid ?? true, numbersOn = saved?.numbers ?? true;
  let jobId = 0, rafId = 0, activeGen = null, lastResult = null;

  const nextColor = () => {
    const used = new Set(rows.map(r => r.color));
    return DEFAULT_COLORS.find(c => !used.has(c)) ?? PEN_COLORS.find(c => !used.has(c)) ?? DEFAULT_COLORS[rows.length % DEFAULT_COLORS.length];
  };

  /* Preview canvas */
  const canvas = el('canvas.plot-canvas', { role: 'img', 'aria-label': 'Graph preview' });
  const hint = el('p.plot-hint.quiet', {}, 'Type a formula to preview');
  const stage = el('div.plot-preview', {}, canvas, hint);

  /* Formula list */
  const rowsBox = el('div.plot-rows', { role: 'group', 'aria-label': 'Formulas' });

  function closeSwatches(refocus = false) {
    if (!openSwatch) return;
    const { box, btn } = openSwatch;
    openSwatch = null;
    box.remove();
    btn.setAttribute('aria-expanded', 'false');
    if (refocus) btn.focus();
  }

  function openSwatches(row) {
    if (openSwatch?.row === row) return closeSwatches(true);
    closeSwatches();
    const btns = COLORS.pen.map(([c]) => {
      const b = dot(c, c === row.color, () => {
        row.color = c;
        updateRowColor(row);
        closeSwatches(true);
        schedulePreview();
      });
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(c === row.color));
      b.removeAttribute('aria-pressed');
      b.tabIndex = c === row.color ? 0 : -1;
      return b;
    });
    const box = el('div.plot-swatches', { role: 'radiogroup', 'aria-label': `Colour for formula ${rows.indexOf(row) + 1}` }, ...btns);
    box.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSwatches(true); return; }
      const d = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
      if (!d) return;
      e.preventDefault();
      const i = (btns.indexOf(document.activeElement) + d + btns.length) % btns.length;
      btns[i].focus();
    });
    row.wrap.append(box);
    row.dotBtn.setAttribute('aria-expanded', 'true');
    openSwatch = { row, box, btn: row.dotBtn };
    (btns.find(b => b.getAttribute('aria-checked') === 'true') ?? btns[0]).focus();
  }

  function updateRowColor(row) {
    const idx = rows.indexOf(row) + 1;
    row.dotBtn.firstChild.style.setProperty('--c', row.color);
    row.dotBtn.dataset.tip = `Formula ${idx} colour: ${nameOf(row.color)}`;
    row.dotBtn.setAttribute('aria-label', `Formula ${idx} colour: ${nameOf(row.color)}`);
  }

  function showRowError(row, text, err) {
    if (!err) {
      row.err.hidden = true;
      row.err.replaceChildren();
      row.input.removeAttribute('aria-invalid');
      row.input.removeAttribute('aria-describedby');
      return;
    }
    row.err.hidden = false;
    const msg = el('span.plot-msg', {}, err.message);
    row.err.replaceChildren(...(text.trim() ? [errorSpot(text, err.at)] : []), msg);
    row.err.onclick = () => { row.input.focus(); const p = clamp(err.at ?? 0, 0, row.input.value.length); row.input.setSelectionRange(p, Math.min(row.input.value.length, p + 1)); };
    row.input.setAttribute('aria-invalid', 'true');
    row.input.setAttribute('aria-describedby', row.err.id);
  }

  function refreshRowLabels() {
    rows.forEach((r, i) => {
      r.input.setAttribute('aria-label', `Formula ${i + 1}`);
      r.input.placeholder = i === 0 ? 'y = sin(x)' : 'Another formula';
      r.clearBtn.setAttribute('aria-label', `Clear formula ${i + 1}`);
      const hasText = r.input.value.length > 0;
      r.clearBtn.style.visibility = hasText ? '' : 'hidden';
      r.clearBtn.tabIndex = hasText ? 0 : -1;
      r.clearBtn.setAttribute('aria-hidden', String(!hasText));
      r.err.id = `plot-err-${i}`;
      updateRowColor(r);
    });
  }

  function syncRows() {
    // Always offer a new empty row when the last one is filled, up to 4.
    while (rows.length < MAX_ROWS && rows.length > 0 && rows[rows.length - 1].input.value.trim()) {
      addRow('', nextColor());
    }
    // Collapse extra trailing empty rows without disturbing focus.
    while (rows.length > 1 && !rows[rows.length - 1].input.value.trim() && !rows[rows.length - 2].input.value.trim()) {
      const drop = rows[rows.length - 1];
      if (drop.wrap.contains(document.activeElement)) break;
      if (openSwatch?.row === drop) closeSwatches();
      drop.wrap.remove();
      rows.pop();
    }
    refreshRowLabels();
  }

  function addRow(text = '', color = nextColor()) {
    const row = { color, wrap: null, dotBtn: null, input: null, clearBtn: null, err: null };
    const dotBtn = el('button.dab.plot-dot', { type: 'button', 'aria-haspopup': 'true', 'aria-expanded': 'false', onclick: () => openSwatches(row) }, el('i'));
    const input = el('input.field.plot-expr', {
      type: 'text', value: text, maxLength: 200, dir: 'auto', autocomplete: 'off', spellcheck: false,
      onfocus: () => { activeRow = row; },
      oninput: () => { syncRows(); schedulePreview(); },
      onkeydown: e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submit(); } },
    });
    const clearBtn = el('button.btn.small.plot-clear', {
      type: 'button', 'data-tip': 'Clear', onclick: () => {
        if (rows.length > 1 && row !== rows[rows.length - 1] && !row.input.value) {
          if (openSwatch?.row === row) closeSwatches();
          const idx = rows.indexOf(row);
          row.wrap.remove();
          rows.splice(idx, 1);
          syncRows();
          (rows[Math.min(idx, rows.length - 1)]?.input)?.focus();
        } else {
          row.input.value = '';
          showRowError(row, '', null);
          syncRows();
          row.input.focus();
        }
        schedulePreview();
      },
    }, icon('close'));
    const err = el('div.plot-err.bad', { role: 'alert', hidden: true });
    const wrap = el('div.plot-row', {}, el('div.plot-line', {}, dotBtn, input, clearBtn), err);
    Object.assign(row, { wrap, dotBtn, input, clearBtn, err });
    rows.push(row);
    rowsBox.append(wrap);
    refreshRowLabels();
    return row;
  }

  /* Examples row */
  const examples = el('div.plot-examples', { role: 'group', 'aria-label': 'Examples' },
    ...EXAMPLES.map(([label, expr]) => el('button.plot-chip', {
      type: 'button', onclick: () => {
        const existing = rows.find(r => r.input.value.trim() === expr);
        const target = existing ?? rows.find(r => !r.input.value.trim()) ?? activeRow ?? rows[0];
        target.input.value = expr;
        syncRows();
        schedulePreview();
        target.input.focus();
      },
    }, label))
  );

  /* Optional x / y bounds */
  const boundInput = (label) => el('input.field.plot-bound.num', {
    type: 'text', inputMode: 'text', placeholder: 'Auto', autocomplete: 'off', spellcheck: false, 'aria-label': label,
    oninput: () => schedulePreview(),
    onkeydown: e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submit(); } },
  });
  const xFrom = boundInput('x from'), xTo = boundInput('x to'), yFrom = boundInput('y from'), yTo = boundInput('y to');
  xFrom.value = saved?.x?.[0] ?? ''; xTo.value = saved?.x?.[1] ?? '';
  yFrom.value = saved?.y?.[0] ?? ''; yTo.value = saved?.y?.[1] ?? '';
  const rangeErr = el('div.plot-err.bad', { role: 'alert', hidden: true });
  const ranges = el('div.plot-ranges', { role: 'group', 'aria-label': 'Axis range' },
    el('div.plot-range', {}, el('span.plot-axis-lbl', {}, 'x'), xFrom, el('span.quiet', {}, 'to'), xTo),
    el('div.plot-range', {}, el('span.plot-axis-lbl', {}, 'y'), yFrom, el('span.quiet', {}, 'to'), yTo),
    rangeErr,
  );

  /* Grid and Numbers switches */
  const gridSwitch = el('input.switch', { type: 'checkbox', role: 'switch', id: 'plot-grid', checked: gridOn, onchange: () => { gridOn = gridSwitch.checked; paintPreview(lastResult); } });
  const numSwitch = el('input.switch', { type: 'checkbox', role: 'switch', id: 'plot-numbers', checked: numbersOn, onchange: () => { numbersOn = numSwitch.checked; paintPreview(lastResult); } });
  const switches = el('div.plot-switches', {},
    el('label.plot-toggle', { htmlFor: 'plot-grid' }, el('span', {}, 'Grid'), gridSwitch),
    el('label.plot-toggle', { htmlFor: 'plot-numbers' }, el('span', {}, 'Numbers'), numSwitch),
  );

  /* Actions */
  const closeBtn = el('button.btn.small', { type: 'button', 'aria-label': 'Close', onclick: () => dialog.close() }, icon('close'));
  const cancelBtn = el('button.btn.plain', { type: 'button', onclick: () => dialog.close() }, 'Cancel');
  const drawBtn = el('button.btn.primary', { type: 'button', onclick: () => submit() }, 'Draw');

  const controls = el('div.plot-controls', {}, rowsBox, examples, ranges, switches);
  const dialog = el('dialog.float.panel.plot', { 'aria-labelledby': 'plot-title' },
    el('div.plot-head', {}, el('h2', { id: 'plot-title' }, 'Draw a graph'), closeBtn),
    el('div.plot-body', {}, controls, stage),
    el('div.acts', {}, cancelBtn, drawBtn),
  );

  /* Validation & live preview */
  function validateRanges() {
    rangeErr.hidden = true; rangeErr.textContent = '';
    for (const f of [xFrom, xTo, yFrom, yTo]) f.removeAttribute('aria-invalid');
    let xr = null, yr = null, bad = null;
    try { xr = parseRange(xFrom, xTo, 'x'); } catch (e) { bad = e; }
    if (!bad) { try { yr = parseRange(yFrom, yTo, 'y'); } catch (e) { bad = e; } }
    if (bad) {
      rangeErr.hidden = false;
      rangeErr.textContent = bad.message ?? String(bad);
      bad.input?.setAttribute('aria-invalid', 'true');
      return { ok: false, bad };
    }
    return { ok: true, x: xr, y: yr };
  }

  function validateFormulas() {
    const valid = [], colors = [], errors = [];
    for (const row of rows) {
      const text = row.input.value;
      if (!text.trim()) { showRowError(row, '', null); continue; }
      try {
        const parsed = parse(text);
        showRowError(row, text, null);
        valid.push(parsed);
        colors.push(row.color);
      } catch (e) {
        const err = e instanceof FormulaError ? e : new FormulaError(e.message, 0);
        showRowError(row, text, err);
        errors.push({ row, err });
      }
    }
    return { valid, colors, errors };
  }

  canvas.addEventListener('contextrestored', () => paintPreview(lastResult));
  function paintPreview(data) {
    const dpr = devicePixelRatio || 1;
    const cw = Math.round(PREVIEW_W * dpr), ch = Math.round(PREVIEW_H * dpr);
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, PREVIEW_W, PREVIEW_H);
    g.lineCap = 'round';
    g.lineJoin = 'round';

    if (!data) {
      // Calm empty coordinate grid while waiting for a formula
      hint.hidden = false;
      g.strokeStyle = GRID_COLOR; g.globalAlpha = 0.22; g.lineWidth = 0.7;
      for (let x = 36; x < PREVIEW_W; x += 36) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, PREVIEW_H); g.stroke(); }
      for (let y = 26; y < PREVIEW_H; y += 26) { g.beginPath(); g.moveTo(0, y); g.lineTo(PREVIEW_W, y); g.stroke(); }
      g.strokeStyle = AXIS_COLOR; g.globalAlpha = 0.45; g.lineWidth = 1;
      g.beginPath(); g.moveTo(0, PREVIEW_H / 2); g.lineTo(PREVIEW_W, PREVIEW_H / 2); g.moveTo(PREVIEW_W / 2, 0); g.lineTo(PREVIEW_W / 2, PREVIEW_H); g.stroke();
      g.globalAlpha = 1;
      return;
    }
    hint.hidden = true;
    const { res, colors } = data;
    for (const line of res.lines) {
      if (line.kind === 'grid' && !gridOn) continue;
      if (line.kind === 'label' && !numbersOn) continue;
      if (line.kind === 'dot') {
        const [px, py] = line.pts[0];
        g.globalAlpha = 1; g.fillStyle = colors[line.of] ?? DEFAULT_COLORS[0];
        g.beginPath(); g.arc(px, py, 2.8, 0, Math.PI * 2); g.fill();
        continue;
      }
      if (line.pts.length < 2) continue;
      if (line.kind === 'grid') { g.strokeStyle = GRID_COLOR; g.globalAlpha = 0.32; g.lineWidth = 0.65; }
      else if (line.kind === 'label') { g.strokeStyle = AXIS_COLOR; g.globalAlpha = 0.92; g.lineWidth = 0.85; }
      else if (line.kind === 'curve') { g.strokeStyle = colors[line.of] ?? DEFAULT_COLORS[0]; g.globalAlpha = 1; g.lineWidth = 1.65; }
      else { g.strokeStyle = AXIS_COLOR; g.globalAlpha = 0.95; g.lineWidth = 1.1; }
      g.beginPath();
      g.moveTo(line.pts[0][0], line.pts[0][1]);
      for (let i = 1; i < line.pts.length; i++) g.lineTo(line.pts[i][0], line.pts[i][1]);
      g.stroke();
    }
    g.globalAlpha = 1;
  }

  function stepPreview(id, colors) {
    if (id !== jobId || !activeGen) return;
    const until = performance.now() + BUDGET_MS;
    for (;;) {
      const next = activeGen.next();
      if (next.done) {
        activeGen = null;
        lastResult = { res: next.value, colors };
        paintPreview(lastResult);
        return;
      }
      if (performance.now() >= until) {
        rafId = requestAnimationFrame(() => { rafId = 0; stepPreview(id, colors); });
        return;
      }
    }
  }

  function schedulePreview() {
    const id = ++jobId;
    activeGen = null;
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      if (id !== jobId) return;
      const f = validateFormulas(), r = validateRanges();
      if (!f.valid.length || !r.ok) {
        lastResult = null;
        paintPreview(null);
        return;
      }
      activeGen = plotSteps(f.valid, { x: r.x, y: r.y, width: PREVIEW_W, height: PREVIEW_H });
      stepPreview(id, f.colors);
    });
  }

  /* Draw onto the active page or whiteboard */
  function submit() {
    closeSwatches();
    const f = validateFormulas(), r = validateRanges();
    if (f.errors.length) {
      const { row, err } = f.errors[0];
      row.input.focus();
      const pos = clamp(err.at ?? 0, 0, row.input.value.length);
      row.input.setSelectionRange(pos, Math.min(row.input.value.length, pos + 1));
      return;
    }
    if (!r.ok) {
      r.bad.input?.focus();
      return;
    }
    if (!f.valid.length) {
      showRowError(rows[0], '', new FormulaError('Type a formula to draw.', 0));
      rows[0].input.focus();
      return;
    }

    // Remember the formulas and switches for next time
    app.settings.set('plot', {
      items: rows.filter(row => row.input.value.trim()).map(row => ({ text: row.input.value.trim(), color: row.color })),
      x: [xFrom.value.trim(), xTo.value.trim()],
      y: [yFrom.value.trim(), yTo.value.trim()],
      grid: gridOn,
      numbers: numbersOn,
    });

    const board = app.board;
    const onBoard = !!(useBoard && board?.seen);
    const target = onBoard
      ? { view: board.view, notes: board.notes, lasso: board.lasso, sheet: board.sheet, board: true }
      : { view: app.viewport, notes: app.notes, lasso: app.lasso, sheet: app.desk, board: false };

    dialog.close();
    if (!target.view.count) return;
    app.finish();
    target.view.hold();
    const [sx, sy] = target.view.look();
    const page = target.view.page;
    // A whiteboard has no edges: what is seen of it is the page to draw on, and `zx`, `zy` is where that begins.
    const [zx, zy, right, bottom] = target.board ? target.view.window : [0, 0, ...target.view.points(page)], [pw, ph] = [right - zx, bottom - zy], [dw, dh] = target.board ? [pw, ph] : target.view.sizeOf(page);
    const frame = target.board ? { left: sx, top: sy, width: target.view.size[0], height: target.view.size[1] } : target.view.frameOf(page), [vw, vh] = target.view.size;

    // Middle of what is seen of this page, in displayed-page points
    const vl = Math.max(frame.left, sx), vr = Math.min(frame.left + frame.width, sx + vw);
    const vt = Math.max(frame.top, sy), vb = Math.min(frame.top + frame.height, sy + vh);
    const seen = vr > vl + 8 && vb > vt + 8;
    const cx = seen ? ((vl + vr) / 2 - frame.left) / frame.width * dw : dw / 2;
    const cy = seen ? ((vt + vb) / 2 - frame.top) / frame.height * dh : dh / 2;
    const visW = seen ? (vr - vl) / frame.width * dw : dw;
    const visH = seen ? (vb - vt) / frame.height * dh : dh;

    // Sensible size: about half the page width, fitting cleanly inside the visible area and page edges
    const margin = Math.min(16, dw * 0.04, dh * 0.04);
    let gw = Math.min(dw * 0.52, dh * 0.65, visW * 0.82, dw - 2 * margin);
    let gh = gw * 0.72;
    if (gh > visH * 0.82) { gh = Math.max(96, visH * 0.82); gw = gh / 0.72; }
    if (gh > dh - 2 * margin) { gh = dh - 2 * margin; gw = Math.min(gw, gh / 0.72); }
    gw = Math.max(Math.min(120, dw - 2 * margin), Math.min(gw, dw - 2 * margin));
    gh = Math.max(Math.min(86, dh - 2 * margin), Math.min(gw * 0.72, dh - 2 * margin));
    const ox = clamp(cx - gw / 2, margin, Math.max(margin, dw - gw - margin));
    const oy = clamp(cy - gh / 2, margin, Math.max(margin, dh - gh - margin));

    const result = plot(f.valid, { x: r.x, y: r.y, width: gw, height: gh });

    // Thin dark grey axes, curves 1.4 times as thick; scaled cleanly for both PDF points and whiteboard sheet units
    const axisW = target.board
      ? 1.1 * CSS_PER_PT / target.view.scale
      : clamp(1.1 * (gw / 320), 0.9, 1.8);
    const curveW = axisW * 1.4;
    const rot = target.view.rotation;

    const toPts = list => {
      const out = new Float32Array(list.length * 3);
      for (let i = 0; i < list.length; i++) {
        const [ux, uy] = unturn(rot, pw, ph, ox + list[i][0], oy + list[i][1]);
        out[3 * i] = zx + clamp(ux, 0.5, pw - 0.5);
        out[3 * i + 1] = zy + clamp(uy, 0.5, ph - 0.5);
        out[3 * i + 2] = 0.5;
      }
      return out;
    };

    const strokes = [], ink = target.notes.page(page);
    for (const line of result.lines) {
      if (line.kind === 'grid' && !gridOn) continue;
      if (line.kind === 'label' && !numbersOn) continue;
      if (line.kind !== 'dot' && line.pts.length < 2) continue;
      let color = AXIS_COLOR, width = axisW, opacity = 1;
      if (line.kind === 'grid') { color = GRID_COLOR; width = axisW * 0.6; opacity = 0.35; }
      else if (line.kind === 'label') { width = axisW * 0.82; }
      else if (line.kind === 'curve') { color = f.colors[line.of] ?? DEFAULT_COLORS[0]; width = curveW; }
      else if (line.kind === 'dot') { color = f.colors[line.of] ?? DEFAULT_COLORS[0]; width = curveW * 2.5; }
      strokes.push({ id: newId(), page, tool: 'pen', color, width, opacity, z: ink.newZ(), pts: toPts(line.pts) });
    }
    if (!strokes.length) return;

    // One change (one undo step), bypassing neat.js and level.js, then picked by the lasso at once
    target.notes.change([], strokes);
    app.bar.use('lasso');
    target.lasso.pick(page, strokes);
    target.sheet.focus({ preventScroll: true });
  }

  /* Populate initial rows */
  if (savedItems.length) {
    for (const it of savedItems) addRow(it.text, PEN_COLORS.includes(it.color) ? it.color : nextColor());
    syncRows();
  } else {
    addRow('', DEFAULT_COLORS[0]);
  }

  /* Dialog lifecycle & interactions */
  dialog.addEventListener('pointerdown', e => {
    if (openSwatch && !openSwatch.box.contains(e.target) && !openSwatch.btn.contains(e.target)) closeSwatches();
  });
  const appear = closesBeside(dialog);
  dialog.addEventListener('cancel', e => {
    if (openSwatch) { e.preventDefault(); closeSwatches(true); }
  });
  dialog.addEventListener('close', () => {
    jobId++;
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    activeGen = null;
    closeSwatches();
    dialog.remove();
    if (before?.isConnected && document.activeElement === document.body) before.focus({ preventScroll: true });
  });

  document.body.append(dialog);
  appear();
  rows[0].input.focus();
  if (savedItems.length) rows[0].input.select();
  schedulePreview();
}
