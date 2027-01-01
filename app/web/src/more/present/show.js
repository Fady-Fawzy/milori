// The presentation itself. It is the reader's own column of pages with one page standing alone on black (see `stand` in viewport.js),
// so the next page is drawn before it is asked for, and the pens write on it as they always do.
import { el } from '../../lib/dom.js';
import { icon } from '../../ui/icons.js';
import { say, closeMenu } from '../../ui/floating.js';
import { lens } from '../../ui/lens.js';
import { lights } from './light.js';

const IDLE = 2000, SWIPE = 50; // ms until the bar goes away, and CSS pixels a finger travels to turn the page
const calm = matchMedia('(prefers-reduced-motion: reduce)');

export function presenter(app) {
  const { viewport, desk, bar: pens, hand } = app, body = document.body;
  let on = false, was = null, began = 0, typed = '', forget = 0, sleep = 0, tick = 0, blank = null, full = false, leaving = false, press = null, swiped = false;
  const light = lights(mode => { laser.setAttribute('aria-pressed', String(mode === 'laser')); laser.classList.toggle('is-on', mode === 'laser'); vanish.setAttribute('aria-pressed', String(mode === 'vanish')); vanish.classList.toggle('is-on', mode === 'vanish'); });

  const act = (name, sign, text, run) => el('button.btn', { type: 'button', 'data-present': name, 'data-tip': text, 'aria-label': text, onclick: () => { run(); desk.focus({ preventScroll: true }); wake(); } }, icon(sign));
  const where = el('span.num.where', { 'aria-live': 'polite' }), time = el('span.num.quiet.time', { 'aria-label': 'Time since the start' });
  const laser = act('laser', 'laser', 'Laser pointer (L)', () => turn('laser')), vanish = act('vanish', 'vanish', 'Vanishing pen (V)', () => turn('vanish'));
  const bar = el('div.float.present-bar', { role: 'toolbar', 'aria-label': 'Presentation', hidden: true }, act('prev', 'left', 'Previous page', () => go(viewport.page - 1)), where, act('next', 'right', 'Next page', () => go(viewport.page + 1)),
    laser, vanish, act('pen', 'pen', 'Write with the pen (P)', () => { light.use(null); if (pens.on) pens.use(null, false); else pens.use('pen'); }), time, act('end', 'close', 'End the presentation (Esc)', () => stop()));
  const cover = el('div.present-blank', { hidden: true, onclick: () => dark(null) });
  document.body.append(bar, cover); lens(bar);

  function turn(mode) { const next = light.mode === mode ? null : mode; if (next && pens.on) pens.use(null, false); light.use(next); }
  function dark(colour) { blank = blank === colour ? null : colour; cover.hidden = !blank; cover.style.background = blank ?? ''; }
  function tell() { where.textContent = typed ? `Go to ${typed}` : `${viewport.page + 1} / ${viewport.count}`; }
  function clock() { const s = Math.floor((Date.now() - began) / 1000), two = n => String(n).padStart(2, '0'); time.textContent = s < 3600 ? `${Math.floor(s / 60)}:${two(s % 60)}` : `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`; }
  function wake() {
    if (!on) return; if (body.classList.contains('asleep') || !tick) { body.classList.remove('asleep'); clock(); tick ||= setInterval(clock, 1000); }
    clearTimeout(sleep); sleep = setTimeout(doze, IDLE);
  }
  function doze() { if (bar.matches(':hover') || bar.querySelector(':focus-visible') || typed) return void (sleep = setTimeout(doze, IDLE)); body.classList.add('asleep'); clearInterval(tick); tick = 0; }

  function go(page) {
    if (blank) return dark(blank);
    const i = Math.max(0, Math.min(viewport.count - 1, page)); if (i === viewport.page) return tell();
    light.wipe(); viewport.stand(i);
    if (!calm.matches) viewport.view(i)?.el.animate({ opacity: [.25, 1] }, { duration: 160, easing: 'ease-out' });
  }
  function number(d) { typed = (typed + d).slice(-5); clearTimeout(forget); forget = setTimeout(() => { typed = ''; tell(); }, 3000); tell(); wake(); }
  function jump() { const n = +typed; typed = ''; clearTimeout(forget); if (n) go(n - 1); tell(); }

  // Ahead of the reader's own keys. What has no place in a presentation is kept from them; the browser's own keys are left alone.
  function key(e) {
    if (e.defaultPrevented || e.isComposing || document.querySelector('dialog[open], .snip') || e.target.closest?.('.pen-set, .menu, input')) return;
    const c = e.code.startsWith('Numpad') && /^(Arrow|Page|Home|End)/.test(e.key) ? e.key : e.code, used = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (e.ctrlKey || e.metaKey || e.altKey) { if (/^(Key[FOPKGAD]|Digit0|Numpad0|Equal|Minus|NumpadAdd|NumpadSubtract)$/.test(c) && !e.altKey) used(); return; }
    if (c === 'Tab' || /^(Enter|NumpadEnter|Space)$/.test(c) && bar.contains(e.target) && e.target.matches(':focus-visible')) return e.stopImmediatePropagation();
    if (/^Key[DPHET]$/.test(c)) return light.use(null);
    if (c === 'KeyS' || c === 'Delete' || /^F\d+$/.test(c) && c !== 'F3') return;
    used();
    const digit = /^(Digit|Numpad)([0-9])$/.exec(c)?.[2]; if (digit && !e.shiftKey) return number(digit);
    if (typed && c === 'Backspace') { typed = typed.slice(0, -1); return tell(); }
    if (typed && /Enter$/.test(c)) return jump();
    if (/^(ArrowRight|ArrowDown|PageDown|Enter|NumpadEnter)$/.test(c) || c === 'Space' && !e.shiftKey) go(viewport.page + 1);
    else if (/^(ArrowLeft|ArrowUp|PageUp|Backspace|Space)$/.test(c)) go(viewport.page - 1);
    else if (c === 'Home') go(0); else if (c === 'End') go(viewport.count - 1);
    else if (c === 'KeyB' || c === 'Period' || c === 'NumpadDecimal') dark('#000');
    else if (c === 'KeyW') dark('#fff');
    else if (c === 'KeyL') turn('laser'); else if (c === 'KeyV') turn('vanish');
    else if (c === 'Escape' && !e.repeat) stop();
  }

  // A click or a swipe turns the page while no tool is in the hand. A finger that may not write still swipes with a pen out.
  const down = e => { swiped = false; press = e.pointerType !== 'mouse' && e.isPrimary && (!pens.on || e.pointerType === 'touch' && !hand.draws) ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null; };
  const up = e => { const p = press; press = null; if (!p || p.id !== e.pointerId) return; const x = e.clientX - p.x, y = e.clientY - p.y; if (Math.hypot(x, y) > 10) swiped = true; if (Math.abs(x) > SWIPE && Math.abs(x) > Math.abs(y)) go(viewport.page + (x < 0 ? 1 : -1)); };
  const click = e => { if (!pens.on && !swiped && !e.button && !e.target.closest('a, button, .cover')) go(viewport.page + 1); };
  const wheel = e => { if (e.ctrlKey) e.preventDefault(); };
  const moved = () => { if (on) tell(); };
  const left = () => { if (document.fullscreenElement) full = true; else if (full) { full = false; stop(); } }; // the browser took the screen back, which is also what its own Escape does
  const listen = way => {
    for (const [target, type, f, o] of [[window, 'keydown', key, true], [window, 'pointermove', wake, { passive: true }], [window, 'pointerdown', wake, { passive: true }], [window, 'wheel', wheel, { passive: false }], [desk, 'pointerdown', down, true], [desk, 'pointerup', up], [desk, 'click', click], [viewport, 'moved', moved], [document, 'fullscreenchange', left]]) target[way](type, f, o);
  };

  function start(asked) {
    const page = viewport.page;
    app.finish(); app.lasso.clear(); app.board?.lasso.clear(); app.selection.hide(); getSelection().removeAllRanges(); if (app.find.on) app.find.close(); closeMenu();
    was = { write: pens.on, tool: pens.tool, focus: body.classList.contains('focus'), kept: viewport.kept };
    if (pens.on) pens.use(null, false);
    on = true; full = false; began = Date.now(); typed = ''; viewport.solo = was.kept;
    body.classList.add('focus', 'presenting'); bar.hidden = false; dispatchEvent(new Event('resize')); app.past.tell();
    viewport.stand(page, desk.clientWidth, desk.clientHeight);
    listen('addEventListener'); light.open(); tell(); wake(); desk.focus({ preventScroll: true });
    // The whole screen was taken for this, so it is given back at the end, also when that was quicker than the browser.
    Promise.resolve(asked).then(ok => { if (!ok) return; if (on) full = true; else document.exitFullscreen().catch(() => {}); });
  }
  async function stop() {
    if (!on) return; on = false; leaving = true; app.finish(); listen('removeEventListener'); light.close(); dark(blank); clearTimeout(sleep); clearTimeout(forget); clearInterval(tick); tick = 0;
    // The window gets its own size back first, so that the page is put back once and in the right place.
    const give = full; full = false;
    if (give && document.fullscreenElement) { const sized = new Promise(r => { addEventListener('resize', r, { once: true }); setTimeout(r, 600); }); await document.exitFullscreen().catch(() => {}); await sized; }
    leaving = false;
    bar.hidden = true; body.classList.remove('presenting', 'asleep'); if (!was.focus) body.classList.remove('focus', 'awake');
    dispatchEvent(new Event('resize')); viewport.back(); app.past.tell();
    if (was.write || pens.on) pens.use(was.tool, was.write); else if (was.tool && pens.tool !== was.tool) pens.use(was.tool, false);
    desk.focus({ preventScroll: true });
  }
  app.notes.addEventListener('opened', () => { if (on) { viewport.solo = null; stop(); } }); // another file: its own place counts

  return { toggle(asked) { if (on) return stop(); if (leaving) return; if (!app.doc) return say('Open a file first'); start(asked); } };
}
