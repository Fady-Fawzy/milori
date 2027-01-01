// The "Pages from photos" dialog: choose or drop photos, clean each page sequentially in a worker, reorder, rotate, adjust corners with a loupe, and make one deterministic PDF.
import { el } from '../../lib/dom.js';
import { connect } from '../../lib/rpc.js';
import { icon } from '../../ui/icons.js';
import { sheetsToPdf } from '../../files/index.js';

const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, props = {}) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(props)) e.setAttribute(k, v);
  return e;
};
const isPicture = f => /^image\//i.test(f.type) || /\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(f.name);
const cloneCorners = c => c.map(p => [p[0], p[1]]);
const wholeCorners = (w, h) => [[0, 0], [w, 0], [w, h], [0, h]];
const sameCorners = (a, b) => a && b && a.every((p, i) => Math.abs(p[0] - b[i][0]) < 0.25 && Math.abs(p[1] - b[i][1]) < 0.25);

function isConvexQuad(c) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = c[i], b = c[(i + 1) & 3], d = c[(i + 2) & 3];
    const cr = (b[0] - a[0]) * (d[1] - b[1]) - (b[1] - a[1]) * (d[0] - b[0]);
    if (Math.abs(cr) < 10) return false;
    if (!sign) sign = cr > 0 ? 1 : -1;
    else if ((cr > 0 ? 1 : -1) !== sign) return false;
  }
  return true;
}

function pdfTitle() {
  const date = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());
  return `Photos ${date}`;
}

let active = null;

export function open(app, initialFiles) {
  if (active) {
    if (initialFiles?.length) active.addFiles(initialFiles);
    return;
  }

  let rawWorker = null, rpc = null;
  const worker = () => {
    if (!rpc) {
      rawWorker = new Worker('src/more/photos/worker.js', { type: 'module' });
      rpc = connect(rawWorker);
    }
    return rpc;
  };

  let nextId = 0;
  const items = [];
  let closed = false, asking = false, building = false, running = false;
  let totalQueued = 0, doneInBatch = 0;
  let idleWaiters = [];

  // Adjust state: at most one unpacked ImageBitmap on the page thread at a time.
  let adjusting = null; // { item, bmp, corners, white, skew, rect, dragCorner }

  const before = document.activeElement;
  const fileInput = el('input', { type: 'file', multiple: true, accept: 'image/*', hidden: true, className: 'photos-input' });

  const titleEl = el('h2', { id: 'photos-title' }, 'Pages from photos');
  const countEl = el('span.photos-count.quiet');
  const backBtn = el('button.btn', { type: 'button', hidden: true, 'aria-label': 'Back to pages', 'data-tip': 'Back', onclick: () => exitAdjust(false) }, icon('left'));
  const addBtn = el('button.btn.plain', { type: 'button', hidden: true, 'aria-label': 'Add photos', 'data-tip': 'Add photos', onclick: () => fileInput.click() }, icon('plus'), el('span', {}, 'Add photos'));
  const closeBtn = el('button.btn', { type: 'button', 'aria-label': 'Close', 'data-tip': 'Close', onclick: () => requestClose() }, icon('close'));
  const progFill = el('i');
  const progBar = el('div.photos-progress', { role: 'progressbar', 'aria-label': 'Cleaning pages', hidden: true }, progFill);

  const head = el('header.photos-head', {},
    el('div.photos-head-left', {}, backBtn, titleEl, countEl),
    el('div.photos-head-right', {}, addBtn, closeBtn),
    progBar,
  );

  // Empty drop state
  const emptyView = el('div.photos-empty', {},
    el('div.photos-empty-card', {},
      el('div.photos-empty-icon', {}, icon('photos')),
      el('h3', {}, 'Scan pages from your photos'),
      el('p.quiet', {}, 'Choose photos of notebook or book pages, or drop them here. Everything stays on this device.'),
      el('button.btn.primary.photos-pick', { type: 'button', onclick: () => fileInput.click() }, 'Choose photos'),
    ),
  );

  // Cards grid
  const grid = el('div.photos-grid', { role: 'list', 'aria-label': 'Pages', hidden: true });

  // Adjust view elements
  const adjustCanvas = el('canvas.adjust-canvas');
  const maskPath = svgEl('path', { class: 'adjust-mask', 'fill-rule': 'evenodd' });
  const quadPoly = svgEl('polygon', { class: 'adjust-quad' });
  const adjustSvg = svgEl('svg', { class: 'adjust-svg', 'aria-hidden': 'true' });
  adjustSvg.append(maskPath, quadPoly);

  const cornerLabels = ['Top left corner', 'Top right corner', 'Bottom right corner', 'Bottom left corner'];
  const handles = cornerLabels.map((label, idx) =>
    el('button.adjust-handle', { type: 'button', 'data-corner': String(idx), 'aria-label': label }, el('i')),
  );
  const loupe = el('canvas.adjust-loupe', { width: 248, height: 248, hidden: true, 'aria-hidden': 'true' });
  const adjustStage = el('div.adjust-stage', {}, adjustCanvas, adjustSvg, ...handles, loupe);

  const wholeBtn = el('button.btn.plain', { type: 'button', onclick: resetWhole }, 'Whole photo');
  const whiteSwitch = el('input.switch', { type: 'checkbox', role: 'switch', id: 'photos-white' });
  whiteSwitch.addEventListener('change', () => { if (adjusting) adjusting.white = whiteSwitch.checked; });
  const adjustCancelBtn = el('button.btn.plain', { type: 'button', onclick: () => exitAdjust(false) }, 'Cancel');
  const adjustDoneBtn = el('button.btn.primary', { type: 'button', onclick: () => exitAdjust(true) }, 'Done');
  const adjustBar = el('div.adjust-bar', {},
    el('div.adjust-bar-left', {},
      wholeBtn,
      el('label.adjust-toggle', { htmlFor: 'photos-white' }, whiteSwitch, el('span', {}, 'White paper')),
    ),
    el('div.adjust-bar-right', {}, adjustCancelBtn, adjustDoneBtn),
  );
  const adjustView = el('div.photos-adjust', { hidden: true }, adjustStage, adjustBar);

  const body = el('div.photos-body', {}, emptyView, grid, adjustView);

  // Footer
  const statusEl = el('p.photos-status.quiet', { role: 'status', 'aria-live': 'polite' });
  const cancelBtn = el('button.btn.plain', { type: 'button', onclick: () => requestClose() }, 'Cancel');
  const makeBtn = el('button.btn.primary', { type: 'button', disabled: true, onclick: () => makePdf() }, 'Make PDF');
  const foot = el('footer.photos-foot', {}, statusEl, el('div.photos-foot-acts', {}, cancelBtn, makeBtn));

  const dlg = el('dialog.float.panel.photos-dlg', { 'aria-labelledby': 'photos-title', tabIndex: -1 }, head, body, foot, fileInput);

  function setProgress(v) {
    progBar.hidden = v === false;
    if (v === false) return;
    progBar.classList.toggle('unknown', v === null);
    progBar.style.setProperty('--done', v ?? 1);
    if (v === null) progBar.removeAttribute('aria-valuenow');
    else progBar.setAttribute('aria-valuenow', String(Math.round(v * 100)));
  }

  function revokeItem(it) {
    if (it.url) { URL.revokeObjectURL(it.url); it.url = null; }
  }

  function updateChrome() {
    const n = items.length;
    const inAdjust = !!adjusting;
    emptyView.hidden = inAdjust || n > 0;
    grid.hidden = inAdjust || n === 0;
    adjustView.hidden = !inAdjust;
    foot.hidden = inAdjust;
    backBtn.hidden = !inAdjust;
    addBtn.hidden = inAdjust || n === 0;
    titleEl.textContent = inAdjust ? `Adjust page ${items.indexOf(adjusting.item) + 1}` : 'Pages from photos';
    countEl.textContent = !inAdjust && n ? (n === 1 ? '1 page' : `${n} pages`) : '';

    const pending = items.filter(it => it.status === 'queued' || it.status === 'busy').length;
    const readyCount = items.filter(it => it.status === 'ready').length;
    if (building) {
      statusEl.textContent = 'Making PDF...';
    } else if (pending > 0) {
      const idx = Math.min(n, doneInBatch + 1);
      statusEl.textContent = `Cleaning ${idx} of ${Math.max(n, totalQueued)}...`;
    } else if (n > 0) {
      statusEl.textContent = readyCount === 1 ? '1 page ready' : `${readyCount} pages ready`;
    } else {
      statusEl.textContent = '';
    }
    makeBtn.disabled = building || n === 0 || readyCount === 0 && pending === 0;
  }

  function cardEl(it) {
    return grid.querySelector(`.photo-card[data-id="${it.id}"]`);
  }

  function syncCardOrder() {
    items.forEach((it, idx) => {
      const c = cardEl(it);
      if (!c) return;
      c.querySelector('.photo-num').textContent = String(idx + 1);
      const prev = c.querySelector('[data-act="earlier"]');
      const next = c.querySelector('[data-act="later"]');
      const rot = c.querySelector('[data-act="rotate"]');
      const adj = c.querySelector('[data-act="adjust"]');
      const rem = c.querySelector('[data-act="remove"]');
      prev.disabled = idx === 0;
      next.disabled = idx === items.length - 1;
      prev.setAttribute('aria-label', `Move page ${idx + 1} earlier`);
      next.setAttribute('aria-label', `Move page ${idx + 1} later`);
      rot.setAttribute('aria-label', `Turn page ${idx + 1} right`);
      adj.setAttribute('aria-label', `Adjust page ${idx + 1}`);
      rem.setAttribute('aria-label', `Remove page ${idx + 1}`);
      if (grid.children[idx] !== c) grid.insertBefore(c, grid.children[idx] ?? null);
    });
    updateChrome();
  }

  function renderCard(it) {
    const c = cardEl(it);
    if (!c) return;
    c.classList.toggle('is-busy', it.status === 'queued' || it.status === 'busy');
    c.classList.toggle('is-error', it.status === 'error');
    const img = c.querySelector('.photo-img');
    const note = c.querySelector('.photo-note');
    const adjBtn = c.querySelector('[data-act="adjust"]');
    const rotBtn = c.querySelector('[data-act="rotate"]');
    if (it.url) {
      if (img.src !== it.url) img.src = it.url;
      img.hidden = false;
    } else {
      img.hidden = true;
    }
    if (it.status === 'error') {
      note.textContent = 'Could not read photo';
      note.hidden = false;
    } else if (it.status === 'busy') {
      note.textContent = 'Cleaning...';
      note.hidden = false;
    } else if (it.status === 'queued') {
      note.textContent = 'Waiting...';
      note.hidden = false;
    } else {
      note.hidden = true;
    }
    adjBtn.disabled = !it.prepared || it.status === 'error';
    rotBtn.disabled = !it.prepared || it.status === 'error';
  }

  function makeCard(it) {
    const num = el('span.photo-num.num', {}, String(items.indexOf(it) + 1));
    const img = el('img.photo-img', { alt: it.file.name, draggable: false, hidden: true });
    const note = el('span.photo-note.quiet', {}, 'Waiting...');
    const shimmer = el('div.photo-wait', {}, el('i'));
    const stage = el('div.photo-stage', { tabIndex: 0, role: 'button', 'aria-label': `Adjust ${it.file.name}` }, img, num, note, shimmer);

    const rotBtn = el('button.btn', { type: 'button', 'data-act': 'rotate', 'data-tip': 'Turn right', disabled: true, onclick: () => rotateItem(it) }, icon('again'));
    const adjBtn = el('button.btn', { type: 'button', 'data-act': 'adjust', 'data-tip': 'Adjust', disabled: true, onclick: () => enterAdjust(it) }, icon('crop'));
    const earlierBtn = el('button.btn', { type: 'button', 'data-act': 'earlier', 'data-tip': 'Move earlier', onclick: () => moveItem(it, -1, 'earlier') }, icon('left'));
    const laterBtn = el('button.btn', { type: 'button', 'data-act': 'later', 'data-tip': 'Move later', onclick: () => moveItem(it, 1, 'later') }, icon('right'));
    const removeBtn = el('button.btn', { type: 'button', 'data-act': 'remove', 'data-tip': 'Remove', onclick: () => removeItem(it) }, icon('trash'));

    const card = el('article.photo-card', { role: 'listitem', 'data-id': String(it.id) },
      stage,
      el('div.photo-bar', {}, rotBtn, adjBtn, earlierBtn, laterBtn, removeBtn),
    );

    stage.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (it.prepared) enterAdjust(it); }
    });

    // Pointer-based drag to reorder (works with mouse, finger, and pen); short tap opens Adjust.
    stage.addEventListener('pointerdown', e => {
      if (e.button !== 0 || building) return;
      const startX = e.clientX, startY = e.clientY, pid = e.pointerId;
      let dragging = false, targetCard = null;
      stage.setPointerCapture(pid);

      const clearTarget = () => { if (targetCard) { targetCard.classList.remove('is-drop-target'); targetCard = null; } };
      const onMove = ev => {
        if (!dragging && Math.hypot(ev.clientX - startX, ev.clientY - startY) > 8) {
          dragging = true;
          card.classList.add('is-dragging');
        }
        if (!dragging) return;
        const under = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.photo-card');
        if (under && under !== card && grid.contains(under)) {
          if (targetCard !== under) { clearTarget(); targetCard = under; targetCard.classList.add('is-drop-target'); }
        } else {
          clearTarget();
        }
      };
      const onEnd = ev => {
        stage.removeEventListener('pointermove', onMove);
        stage.removeEventListener('pointerup', onEnd);
        stage.removeEventListener('pointercancel', onEnd);
        if (stage.hasPointerCapture(pid)) stage.releasePointerCapture(pid);
        card.classList.remove('is-dragging');
        const drop = targetCard;
        clearTarget();
        if (dragging) {
          if (drop && ev.type === 'pointerup') {
            const from = items.indexOf(it);
            const toId = +drop.dataset.id;
            const to = items.findIndex(x => x.id === toId);
            if (from >= 0 && to >= 0 && from !== to) {
              items.splice(from, 1);
              items.splice(to, 0, it);
              syncCardOrder();
            }
          }
        } else if (ev.type === 'pointerup' && it.prepared && it.status !== 'error') {
          enterAdjust(it);
        }
      };
      stage.addEventListener('pointermove', onMove);
      stage.addEventListener('pointerup', onEnd);
      stage.addEventListener('pointercancel', onEnd);
    });

    return card;
  }

  function moveItem(it, delta, keepAct) {
    const i = items.indexOf(it), to = i + delta;
    if (i < 0 || to < 0 || to >= items.length) return;
    items.splice(i, 1);
    items.splice(to, 0, it);
    syncCardOrder();
    // Keep keyboard focus on the moved button so repeated arrow/Enter presses keep moving the same page.
    const c = cardEl(it);
    const btn = c?.querySelector(`[data-act="${keepAct}"]`);
    if (btn && !btn.disabled) btn.focus();
    else c?.querySelector(`[data-act="${delta < 0 ? 'later' : 'earlier'}"]`)?.focus();
  }

  function rotateItem(it) {
    if (!it.prepared || it.status === 'error') return;
    it.rotation = (it.rotation + 90) % 360;
    it.job = 'render';
    it.status = 'queued';
    renderCard(it);
    totalQueued++;
    pump();
  }

  function removeItem(it) {
    const i = items.indexOf(it);
    if (i < 0) return;
    items.splice(i, 1);
    revokeItem(it);
    cardEl(it)?.remove();
    syncCardOrder();
  }

  function addFiles(fileList) {
    if (building) return; // what comes now would not be in the PDF that is being made
    const pics = [...fileList].filter(isPicture);
    if (!pics.length) {
      app.say('Choose picture files such as JPEG, PNG, or WebP');
      return;
    }
    if (!running) { totalQueued = 0; doneInBatch = 0; }
    for (const file of pics) {
      const it = {
        id: ++nextId, file, status: 'queued', prepared: false, job: 'prepare',
        srcWidth: 0, srcHeight: 0, width: 0, height: 0,
        corners: null, autoCorners: null, rotation: 0, white: true, skew: 0,
        blob: null, url: null,
      };
      items.push(it);
      totalQueued++;
      grid.append(makeCard(it));
      renderCard(it);
    }
    syncCardOrder();
    pump();
  }

  async function pump() {
    if (running || closed) return;
    running = true;
    try {
      while (!closed) {
        const it = items.find(x => x.status === 'queued');
        if (!it) break;
        const job = it.job;
        const snapshot = job === 'render' ? { corners: cloneCorners(it.corners), rotation: it.rotation, white: it.white, skew: it.skew } : null;
        it.status = 'busy';
        renderCard(it);
        setProgress(totalQueued > 0 ? Math.max(0.05, doneInBatch / totalQueued) : null);
        updateChrome();
        try {
          const w = worker();
          if (job === 'prepare') {
            const res = await w.call('prepare', { blob: it.file });
            if (closed || !items.includes(it)) { totalQueued--; continue; }
            it.srcWidth = res.srcWidth; it.srcHeight = res.srcHeight;
            it.width = res.width; it.height = res.height;
            it.corners = res.corners; it.autoCorners = res.autoCorners;
            it.white = res.white; it.skew = res.skew;
            it.prepared = true;
            it.blob = res.blob;
            revokeItem(it);
            it.url = URL.createObjectURL(res.blob);
            // If user changed settings while prepare ran, keep it queued for render.
            it.status = it.job === 'render' ? 'queued' : 'ready';
          } else {
            const res = await w.call('render', { blob: it.file, ...snapshot });
            if (closed || !items.includes(it)) { totalQueued--; continue; }
            // Only apply if no newer edits arrived while rendering.
            const changed = !sameCorners(it.corners, snapshot.corners) || it.rotation !== snapshot.rotation || it.white !== snapshot.white || it.skew !== snapshot.skew;
            it.width = res.width; it.height = res.height;
            it.blob = res.blob;
            revokeItem(it);
            it.url = URL.createObjectURL(res.blob);
            it.status = changed ? 'queued' : 'ready';
          }
        } catch (e) {
          console.warn('Photo processing failed:', e);
          if (items.includes(it)) { it.status = 'error'; it.error = e.message; }
        }
        doneInBatch++;
        if (items.includes(it)) renderCard(it);
        setProgress(totalQueued > 0 ? Math.min(1, doneInBatch / totalQueued) : 1);
        updateChrome();
      }
    } finally {
      running = false;
      if (!closed && !building) setProgress(false);
      updateChrome();
      const ws = idleWaiters.splice(0);
      for (const r of ws) r();
    }
  }

  const waitIdle = () => running || items.some(x => x.status === 'queued') ? new Promise(r => idleWaiters.push(r)) : Promise.resolve();

  /* Adjust view: large original photo, four corner handles, live loupe while dragging */
  const adjustResize = new ResizeObserver(() => { if (adjusting) layoutAdjust(); });
  adjustResize.observe(adjustStage);

  function closeAdjustBitmap() {
    if (adjusting?.bmp) { adjusting.bmp.close(); adjusting.bmp = null; }
  }

  async function enterAdjust(it) {
    if (adjusting || !it.prepared) return;
    let bmp;
    try {
      bmp = await createImageBitmap(it.file, { imageOrientation: 'from-image' });
    } catch {
      app.say('This photo could not be opened for adjustment', { bad: true });
      return;
    }
    if (closed || adjusting || building || !items.includes(it)) { bmp.close(); return; }
    adjusting = {
      item: it, bmp,
      corners: cloneCorners(it.corners),
      white: it.white,
      skew: it.skew,
      rect: { x: 0, y: 0, w: 1, h: 1 },
    };
    whiteSwitch.checked = it.white;
    updateChrome();
    layoutAdjust();
    handles[0].focus();
  }

  function exitAdjust(save) {
    if (!adjusting) return;
    const { item, corners, white, skew } = adjusting;
    closeAdjustBitmap();
    loupe.hidden = true;
    adjusting = null;
    if (save && items.includes(item)) {
      const changed = !sameCorners(item.corners, corners) || item.white !== white || item.skew !== skew;
      if (changed) {
        item.corners = cloneCorners(corners);
        item.white = white;
        item.skew = skew;
        item.job = 'render';
        item.status = 'queued';
        renderCard(item);
        totalQueued++;
        pump();
      }
    }
    updateChrome();
    cardEl(item)?.querySelector('[data-act="adjust"]')?.focus();
  }

  function resetWhole() {
    if (!adjusting) return;
    const { item } = adjusting;
    adjusting.corners = wholeCorners(item.srcWidth, item.srcHeight);
    adjusting.skew = 0;
    drawAdjustOverlay();
  }

  adjustCanvas.addEventListener('contextrestored', () => { if (adjusting?.bmp) layoutAdjust(); });
  function layoutAdjust() {
    if (!adjusting || !adjusting.bmp) return;
    const sw = adjustStage.clientWidth, sh = adjustStage.clientHeight;
    if (sw < 20 || sh < 20) return;
    const pad = matchMedia('(max-width: 640px)').matches ? 22 : 30;
    const availW = Math.max(40, sw - pad * 2), availH = Math.max(40, sh - pad * 2);
    const { bmp } = adjusting;
    const scale = Math.min(availW / bmp.width, availH / bmp.height);
    const dw = Math.round(bmp.width * scale), dh = Math.round(bmp.height * scale);
    const ox = Math.round((sw - dw) * 0.5), oy = Math.round((sh - dh) * 0.5);
    adjusting.rect = { x: ox, y: oy, w: dw, h: dh };

    const dpr = Math.min(2, devicePixelRatio || 1);
    adjustCanvas.width = Math.max(1, Math.round(dw * dpr));
    adjustCanvas.height = Math.max(1, Math.round(dh * dpr));
    Object.assign(adjustCanvas.style, { left: `${ox}px`, top: `${oy}px`, width: `${dw}px`, height: `${dh}px` });
    const g = adjustCanvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, dw, dh);
    g.drawImage(bmp, 0, 0, dw, dh);

    adjustSvg.setAttribute('viewBox', `0 0 ${sw} ${sh}`);
    drawAdjustOverlay();
  }

  function toStage(pt) {
    const { item, rect } = adjusting;
    return [rect.x + (pt[0] / item.srcWidth) * rect.w, rect.y + (pt[1] / item.srcHeight) * rect.h];
  }

  function fromStage(sx, sy) {
    const { item, rect } = adjusting;
    return [
      Math.max(0, Math.min(item.srcWidth, ((sx - rect.x) / rect.w) * item.srcWidth)),
      Math.max(0, Math.min(item.srcHeight, ((sy - rect.y) / rect.h) * item.srcHeight)),
    ];
  }

  function drawAdjustOverlay() {
    if (!adjusting) return;
    const { rect, corners } = adjusting;
    const pts = corners.map(toStage);
    const qStr = pts.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
    quadPoly.setAttribute('points', qStr);
    const outer = `M${rect.x} ${rect.y}H${rect.x + rect.w}V${rect.y + rect.h}H${rect.x}Z`;
    const inner = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}L${pts[1][0].toFixed(1)} ${pts[1][1].toFixed(1)}L${pts[2][0].toFixed(1)} ${pts[2][1].toFixed(1)}L${pts[3][0].toFixed(1)} ${pts[3][1].toFixed(1)}Z`;
    maskPath.setAttribute('d', `${outer} ${inner}`);
    for (let i = 0; i < 4; i++) {
      handles[i].style.transform = `translate(${pts[i][0].toFixed(1)}px, ${pts[i][1].toFixed(1)}px)`;
    }
  }

  function drawLoupe(srcPt, stagePt) {
    if (!adjusting?.bmp) return;
    const { bmp, item } = adjusting;
    const size = 124;
    const dpr = Math.min(2, devicePixelRatio || 1);
    const pxSize = Math.round(size * dpr);
    if (loupe.width !== pxSize) { loupe.width = pxSize; loupe.height = pxSize; }
    const g = loupe.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, size, size);

    // Map source coordinates (worker scale) to unpacked bitmap coordinates.
    const bx = (srcPt[0] / item.srcWidth) * bmp.width;
    const by = (srcPt[1] / item.srcHeight) * bmp.height;
    const viewSpan = Math.min(bmp.width, bmp.height) * 0.16;
    const half = viewSpan * 0.5;
    g.fillStyle = '#181c1b';
    g.fillRect(0, 0, size, size);
    g.drawImage(bmp, bx - half, by - half, viewSpan, viewSpan, 0, 0, size, size);

    // Crisp crosshair at the exact corner point.
    const mid = size * 0.5;
    g.strokeStyle = 'rgba(0,0,0,0.45)';
    g.lineWidth = 3;
    g.beginPath(); g.moveTo(mid - 14, mid); g.lineTo(mid + 14, mid); g.moveTo(mid, mid - 14); g.lineTo(mid, mid + 14); g.stroke();
    g.strokeStyle = getComputedStyle(dlg).getPropertyValue('--accent').trim() || '#3fd69b';
    g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(mid - 14, mid); g.lineTo(mid + 14, mid); g.moveTo(mid, mid - 14); g.lineTo(mid, mid + 14); g.stroke();

    // Keep loupe clear of the user's finger/cursor and inside the stage bounds.
    const sw = adjustStage.clientWidth, sh = adjustStage.clientHeight;
    let lx = stagePt[0] - size * 0.5;
    let ly = stagePt[1] - size - 36;
    if (ly < 10) ly = stagePt[1] + 36;
    lx = Math.max(10, Math.min(sw - size - 10, lx));
    ly = Math.max(10, Math.min(sh - size - 10, ly));
    loupe.style.transform = `translate(${lx.toFixed(0)}px, ${ly.toFixed(0)}px)`;
    loupe.hidden = false;
  }

  for (const h of handles) {
    const idx = +h.dataset.corner;
    h.addEventListener('pointerdown', e => {
      if (!adjusting || e.button !== 0) return;
      e.preventDefault();
      const pid = e.pointerId;
      h.setPointerCapture(pid);
      h.classList.add('is-active');
      let raf = 0, lastEv = e;

      const update = () => {
        raf = 0;
        if (!adjusting) return;
        const r = adjustStage.getBoundingClientRect();
        const cand = fromStage(lastEv.clientX - r.left, lastEv.clientY - r.top);
        const next = cloneCorners(adjusting.corners);
        next[idx] = cand;
        if (isConvexQuad(next)) {
          adjusting.corners = next;
          adjusting.skew = 0;
          drawAdjustOverlay();
        }
        drawLoupe(adjusting.corners[idx], toStage(adjusting.corners[idx]));
      };

      update();
      const onMove = ev => { lastEv = ev; if (!raf) raf = requestAnimationFrame(update); };
      const onEnd = () => {
        if (raf) cancelAnimationFrame(raf);
        h.removeEventListener('pointermove', onMove);
        h.removeEventListener('pointerup', onEnd);
        h.removeEventListener('pointercancel', onEnd);
        if (h.hasPointerCapture(pid)) h.releasePointerCapture(pid);
        h.classList.remove('is-active');
        loupe.hidden = true;
      };
      h.addEventListener('pointermove', onMove);
      h.addEventListener('pointerup', onEnd);
      h.addEventListener('pointercancel', onEnd);
    });

    h.addEventListener('keydown', e => {
      if (!adjusting) return;
      const step = (e.shiftKey ? 0.04 : e.altKey ? 0.0025 : 0.01) * Math.max(adjusting.item.srcWidth, adjusting.item.srcHeight);
      const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (!delta) return;
      e.preventDefault();
      const next = cloneCorners(adjusting.corners);
      next[idx] = [
        Math.max(0, Math.min(adjusting.item.srcWidth, next[idx][0] + delta[0])),
        Math.max(0, Math.min(adjusting.item.srcHeight, next[idx][1] + delta[1])),
      ];
      if (isConvexQuad(next)) {
        adjusting.corners = next;
        adjusting.skew = 0;
        drawAdjustOverlay();
      }
    });
  }

  /* Making the PDF */
  async function makePdf() {
    if (building || !items.length) return;
    building = true;
    makeBtn.disabled = true;
    setProgress(null);
    updateChrome();
    try {
      await waitIdle();
      if (closed) return;
      const ready = items.filter(it => it.status === 'ready' && it.blob);
      if (!ready.length) {
        app.say('No readable photos to make a PDF from', { bad: true });
        building = false;
        setProgress(false);
        updateChrome();
        return;
      }
      const title = pdfTitle(), left = items.length - ready.length;
      const pdfBlob = await sheetsToPdf(ready.map(it => it.blob), title, v => setProgress(v));
      if (closed) return;
      const file = new File([pdfBlob], `${title}.pdf`, { type: 'application/pdf' });
      forceClose();
      app.openFile(file);
      if (left) app.say(left === 1 ? '1 photo could not be read and is not in the PDF' : `${left} photos could not be read and are not in the PDF`, { bad: true, stay: 8000 });
    } catch (e) {
      console.error(e);
      building = false;
      setProgress(false);
      updateChrome();
      app.say('The PDF could not be made', { bad: true });
    }
  }

  /* File input and drag-and-drop onto the dialog */
  fileInput.addEventListener('change', () => {
    const files = [...fileInput.files];
    fileInput.value = '';
    if (files.length) addFiles(files);
  });

  let dropDepth = 0;
  const clearDrop = () => { dropDepth = 0; dlg.classList.remove('is-dropping'); };
  dlg.addEventListener('dragenter', e => {
    if (adjusting || !e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    dropDepth++;
    dlg.classList.add('is-dropping');
  });
  dlg.addEventListener('dragover', e => {
    if (adjusting || !e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  dlg.addEventListener('dragleave', () => { if (--dropDepth <= 0) clearDrop(); });
  dlg.addEventListener('drop', e => {
    clearDrop();
    if (adjusting) return;
    const files = [...e.dataTransfer?.files ?? []];
    if (files.length) { e.preventDefault(); e.stopPropagation(); addFiles(files); }
  });

  /* Closing and confirmation */
  function forceClose() {
    if (closed) return;
    closed = true;
    closeAdjustBitmap();
    adjustResize.disconnect();
    for (const it of items.splice(0)) revokeItem(it);
    rawWorker?.terminate();
    rawWorker = null; rpc = null;
    if (active?.dlg === dlg) active = null;
    dlg.close();
    dlg.remove();
    if (before?.isConnected && document.activeElement === document.body) before.focus({ preventScroll: true });
  }

  async function requestClose() {
    if (closed || asking || building) return;
    if (!items.length) return forceClose();
    asking = true;
    try {
      const discard = await app.ask({
        title: 'Discard these photos?',
        text: 'The pages you added have not been made into a PDF yet.',
        actions: [{ label: 'Keep working', value: false }, { label: 'Discard', main: true, value: true }],
      });
      if (discard) forceClose();
    } finally {
      asking = false;
    }
  }

  dlg.addEventListener('cancel', e => {
    e.preventDefault();
    if (adjusting) exitAdjust(false);
    else requestClose();
  });
  let shown = Infinity; // the second press of a double click on what opened it does not close it again
  dlg.addEventListener('pointerdown', e => {
    if (e.target !== dlg || e.timeStamp - shown < 500) return;
    const r = dlg.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) {
      if (adjusting) exitAdjust(false);
      else requestClose();
    }
  });

  active = { dlg, addFiles };
  document.body.append(dlg);
  dlg.showModal(); shown = performance.now();
  updateChrome();
  if (initialFiles?.length) { addFiles(initialFiles); dlg.focus({ preventScroll: true }); }
  else emptyView.querySelector('.photos-pick')?.focus();
}
