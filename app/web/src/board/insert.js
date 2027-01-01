// Putting things on the whiteboard: a picture from a file, the clipboard, a drop or the PDF itself; and words, typed straight onto the paper.
import { el } from '../lib/dom.js';
import { newId } from '../ink/notes.js';
import { styleOf } from '../ui/pens.js';
import { onDark } from '../ink/shape.js';
import { say } from '../ui/floating.js';
import { breakWords, widest, padOf, boxOfThing, TALL } from './things.js';

const LARGEST = 2400, HEAVY = 2e6; // pixels along a side, and bytes, up to which a picture is kept as it came
const PAUSE = 700;                 // ms without a key after which typed words go to the disk, though they are not finished
const LETTERS = 18, NOTE = 220, WIDE = 420; // CSS pixels as they are put down: the size of letters, the width of a note, and of typed words at most
const NOTES = '#ffe14d', MOST = 20000; // letters pasted at once

// A drawing in lines (SVG) has no pixels of its own, and only a picture on a page can make them. Nothing in it can run there or load anything.
async function drawn(blob) {
  const url = URL.createObjectURL(blob), img = new Image(); try { img.src = url; await img.decode(); const w = img.naturalWidth || 600, h = img.naturalHeight || 600, k = Math.min(4, 1600 / Math.max(w, h)); const c = new OffscreenCanvas(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); return Object.assign(c.transferToImageBitmap(), { shown: w }); } finally { URL.revokeObjectURL(url); }
}

export function inserter({ store, plane, notes, lasso, bar, sheet, stage, things, seen, busy }) {
  const on = plane.on ?? (() => 0), page = () => notes.page(on()), within = plane.inside ?? (box => box), thing = (tool, box, more, i = on()) => ({ id: newId(), page: i, tool, width: 0, opacity: 1, z: notes.page(i).newZ(), pts: (([l, t, r, b]) => new Float32Array([l, t, .5, r, b, .5]))(within(box, i)), ...more });
  // What was put down is chosen, to be moved to its place. When it is let go of, the pen that was in the hand before is there again.
  let before = null; const chosen = s => { const was = plane.paged && !bar.on ? 'none' : bar.on && bar.tool !== 'lasso' ? bar.tool : before; bar.use('lasso'); lasso.pick(s.page, [s]); before = was; sheet.focus({ preventScroll: true }); };
  lasso.addEventListener('changed', () => { if (!before || lasso.any || lasso.busy) return; const tool = before; before = null; if (bar.tool !== 'lasso') return; /* somebody has taken another tool meanwhile, and it stays */ setTimeout(() => { if (!now && !lasso.any && bar.on && bar.tool === 'lasso') tool === 'none' ? bar.use(null, false) : bar.use(tool); }); });

  /* Pictures. A very large one is made smaller, and what can move is made to stand still. */
  async function picture(blob, { at = plane.middle, wide = null, from, whole, page: i = on() } = {}) {
    const { doc } = notes, [W, H] = plane.size, s = plane.scale, keys = document.activeElement; let bitmap; try { bitmap = await (blob.type === 'image/svg+xml' ? drawn(blob) : createImageBitmap(blob)); } catch { return say('This picture cannot be read', { bad: true }); }
    const { width: w, height: h } = bitmap, k = whole ? 1 : Math.min(1, LARGEST / Math.max(w, h)), same = k === 1 && (whole || blob.size <= HEAVY) && /^image\/(png|jpeg)$/.test(blob.type);
    if (!same) { const c = new OffscreenCanvas(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))), g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(bitmap, 0, 0, c.width, c.height); try { blob = await c.convertToBlob({ type: 'image/webp', quality: .92 }); } catch { return say('This picture cannot be read', { bad: true }); } } bitmap.close();
    let pic; try { pic = await store.call('putPicture', { blob }); } catch (e) { return say(`The picture could not be saved: ${e.message}`, { bad: true }); } if (notes.doc !== doc) return say('The picture was left out: another PDF was opened meanwhile', { bad: true });
    const want = wide ?? bitmap.shown ?? w / devicePixelRatio, fit = Math.min(1, .8 * W / want, .8 * H / (want * h / w)), x = want * fit / s / 2, y = x * h / w, made = thing('picture', [at[0] - x, at[1] - y, at[0] + x, at[1] + y], { color: '#ffffff', pic, ...(from !== undefined && { from }) }, i);
    notes.change([], [made]); if (seen() && !now && !busy() && document.activeElement === keys) chosen(made); /* it can take a second to be ready, and nobody is interrupted for it */ return made;
  }
  async function pictures(files, at, page) { const { doc } = notes, all = []; let n = 0; for (const f of files) { if (notes.doc !== doc) return all; const step = 24 * n++ / plane.scale, [x, y] = at ?? plane.middle, made = await picture(f, { at: [x + step, y + step], ...(page !== undefined && { page }) }); if (made) all.push(made); } return all; }
  const field = el('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: () => { const all = [...field.files]; field.value = ''; pictures(all); } }); sheet.after(field);

  /* Words */
  let placing = null, now = null; // the kind that the next press puts down, and what is being typed: { s, was, box, saved, timer }
  function place(kind) { finish(); placing = placing === kind ? null : kind; sheet.classList.toggle('placing', !!placing); if (placing) sheet.focus({ preventScroll: true }); return placing; }
  function words(kind, [x, y]) {
    placing = null; sheet.classList.remove('placing'); const px = 1 / plane.scale, note = kind === 'note', size = LETTERS * px * (note ? .9 : 1), [r, b] = note ? [x + NOTE * px, y + .7 * NOTE * px] : [x + 40 * px, y + TALL * size];
    const s = thing(kind, [x, y, r, b], { color: note ? NOTES : styleOf('pen').color, size, text: '' }); type(s, null);
  }
  // Typing happens in a field that lies exactly where the words will be.
  function type(s, was) {
    finish(); lasso.clear(); things.hidden = s.id; things.draw(); const area = el('textarea.typing', { value: s.text, spellcheck: false, dir: 'auto', rows: 1, 'aria-label': s.tool === 'note' ? 'Note' : 'Text' }); area.classList.add(s.tool === 'text' ? 'words' : s.tool);
    now = { s, was, field: area, saved: was, timer: 0, least: s.tool === 'note' ? was ? .5 * (boxOfThing(s)[2] - boxOfThing(s)[0]) : s.pts[4] - s.pts[1] : 0 }; if (s.tool === 'note') area.style.backgroundColor = s.color; else area.style.color = page().dark ? onDark(s.color) : s.color; stage.append(area); grow(); area.focus({ preventScroll: true }); area.setSelectionRange(s.text.length, s.text.length);
    area.addEventListener('input', () => { grow(); clearTimeout(now.timer); now.timer = setTimeout(keep, PAUSE); });
    area.addEventListener('keydown', e => { if (e.isComposing) return; if (e.key === 'Escape' || e.key === 'Enter' && e.ctrlKey) { e.preventDefault(); const { s } = now; finish(); const made = notes.page(s.page).find(s.id); if (made) chosen(made); else sheet.focus({ preventScroll: true }); } });
    area.addEventListener('blur', () => finish());
  }
  function grow() {
    const { s, field } = now, text = field.value, pad = padOf(s), [l, t, r] = boxOfThing(s), most = Math.max(WIDE / plane.scale, now.was ? r - l : 0), note = s.tool === 'note', lines = breakWords(text, s.size, note ? r - l - 2 * pad : most), wide = note ? r - l : Math.max(s.size, widest(lines, s.size)), high = Math.max(note ? now.least : 0, lines.length * TALL * s.size + 2 * pad);
    now.s = { ...s, text, pts: new Float32Array([l, t, .5, l + wide, t + high, .5]), box: undefined }; set();
  }
  function set() { const { s, field } = now, [a, b_, c, d, x, y] = plane.matrixOf(s.page), k = Math.hypot(a, b_), [l, t, r, b] = boxOfThing(s); Object.assign(field.style, { transform: b_ || a < 0 ? `matrix(${a / k},${b_ / k},${c / k},${d / k},0,0)` : '', left: a * l + c * t + x + 'px', top: b_ * l + d * t + y + 'px', width: (r - l) * k + (s.tool === 'note' ? 0 : s.size * k) + 'px', height: (b - t) * k + 1 + 'px', fontSize: s.size * k + 'px', padding: padOf(s) * k + 'px' }); } // a little wider than the words, for the next letter
  const fresh = s => ({ ...s, box: undefined, path: undefined });
  // What was typed so far goes to the disk without becoming a step to undo.
  function keep() { clearTimeout(now.timer); if (!now.s.text.trim() || now.saved?.text === now.s.text) return; const next = fresh(now.s); notes.apply(now.saved ? [now.saved] : [], [next]); now.saved = next; }
  function finish() {
    if (!now) return; const n = now; now = null; clearTimeout(n.timer); n.field.remove(); things.hidden = null; const { s, was, saved } = n, some = !!s.text.trim();
    if (some && was && was.text === s.text) { if (saved !== was) notes.apply([saved], [was]); else things.draw(); return; } const next = some ? fresh({ ...s, text: s.text.replace(/\s+$/, '') }) : null;
    if (!next && !was) { if (saved) notes.apply([saved], []); else things.draw(); return; } notes.show(saved ? [saved] : [], next ? [next] : []); notes.keep(was ? [was] : [], next ? [next] : []); things.draw();
  }
  plane.layers.add({ lay: () => { if (now) set(); }, see() {} });

  // Heard before the pens hear it. Answers whether the press was for this.
  function press(e) {
    if (e.target.closest?.('.typing')) return true; if (e.button) return false; if (now) { finish(); if (!placing) { sheet.focus({ preventScroll: true }); return true; } } if (!placing) return false;
    e.preventDefault(); plane.hold(); const at = plane.pointOn(0, e.clientX, e.clientY), kind = placing; requestAnimationFrame(() => { if (seen()) words(kind, at); }); return true;
  }
  const edit = s => { if (s.text !== undefined) type({ ...s }, s); };
  // Pictures and words from the clipboard
  function paste(data) {
    const files = [...data.files].filter(f => f.type.startsWith('image/')); if (files.length) { pictures(files); return true; }
    const text = data.getData('text/plain').replace(/\r\n?/g, '\n').trim(); if (!text) return false; if (text.length > MOST) say(`This text is too long. Paste up to 20,000 letters at once.`, { bad: true }); else quote(text); return true;
  }
  function quote(text, from) { const [x, y] = plane.middle, half = WIDE / 2 / plane.scale, size = LETTERS / plane.scale, lines = breakWords(text, size, 2 * half), high = lines.length * TALL * size, wide = Math.max(size, widest(lines, size)), s = thing('text', [x - wide / 2, y - high / 2, x + wide / 2, y + high / 2], { color: styleOf('pen').color, size, text, ...(from !== undefined && { from }) }); notes.change([], [s]); chosen(s); }
  return { pick: chosen, picture, pictures, choose: () => field.click(), place, press, edit, finish, paste, quote, get placing() { return placing; }, get typing() { return !!now; }, get before() { return before; }, cancel() { if (!placing) return false; place(placing); return true; } };
}
