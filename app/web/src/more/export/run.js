// Save as PDF with my writing: asks what goes in, has the file made, looks at it, and hands it over.
import { el, $ } from '../../lib/dom.js';
import { connect } from '../../lib/rpc.js';
import { unpack } from '../../ink/pack.js';

let busy = false;
const stopped = () => new DOMException('Cancelled', 'AbortError');

async function choose(app, name, hasBoard) {
  const field = el('input.field', { type: 'text', id: 'export-name', value: name, autocomplete: 'off', spellcheck: false, dir: 'auto' });
  const option = (id, label, why) => { const box = el('input.switch', { type: 'checkbox', role: 'switch', id, 'aria-describedby': `${id}-why` }); return [box, el('div.option', {}, el('div', {}, el('label', { htmlFor: id }, el('strong', {}, label)), el('p.quiet', { id: `${id}-why` }, why)), box)]; };
  const [board, boardRow] = option('export-board', 'The whiteboard too', 'It is added at the end as one large page, with its paper.'), [covers, coversRow] = option('export-covers', 'Leave covers on', 'When off, the words under your covers can be read.');
  const body = el('div.export', {}, el('label.quiet', { htmlFor: 'export-name' }, 'File name'), field, hasBoard ? boardRow : null, coversRow);
  field.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); $('.primary', field.closest('dialog')).click(); } });
  const answer = app.ask({ title: 'Save as PDF with my writing', body, actions: [{ label: 'Cancel', value: null }, { label: 'Save', main: true, value: 'save' }] });
  field.closest('dialog').addEventListener('keydown', e => { if (e.ctrlKey && e.code === 'KeyS') e.preventDefault(); }); // or the browser would offer to save this window
  field.focus(); field.setSelectionRange(0, name.length - 4);
  if (await answer !== 'save') return null;
  const clean = field.value.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/\.pdf$/i, '').replace(/^\.+/, '').trim();
  return { name: clean ? `${clean}.pdf` : name, board: board.checked, covers: covers.checked };
}

// A message at the bottom that follows the work and can stop it. Quick work is over before it shows.
function progressLine(app, stop) {
  let box = null, text = 'Saving your PDF';
  const show = () => { box = app.say(text, { action: 'Cancel', run: stop, stay: 0 }); };
  const timer = setTimeout(show, 250);
  return {
    say(t) { text = t; if (box?.isConnected) $('.grow', box).textContent = t; else if (box) show(); },
    end() { clearTimeout(timer); box?.remove(); },
  };
}

/* The other way, for a file that cannot be added to: every page as a picture, then the writing on those. */
async function pictures(app, doc, during, line, workers) {
  const pics = [], pages = [], empty = [];
  for (let i = 0; i < doc.count; i++) {
    line.say(`Picturing page ${i + 1} of ${doc.count}`);
    const got = await during(doc.pdf.call('print', { page: i, rotation: 0, dpi: 200, type: 'image/jpeg' }).catch(e => { if (app.doc !== doc || e.name === 'RenderingCancelledException') throw new Error('another PDF was opened meanwhile'); /* not a damaged page */ console.warn(`Page ${i + 1} cannot be drawn: ${e.message}`); return null; }));
    if (!got) { const [w, h] = app.viewport.points(i); empty.push(i + 1); pages.push({ w, h, items: [] }); continue; } // one damaged page does not keep the writing on all the others
    const { blob, width, height } = got; pics.push(blob); pages.push({ w: width, h: height, items: [{ pic: pics.length - 1, x: 0, y: 0, w: width, h: height }] });
  }
  if (!pics.length) throw new Error('No page of it can be drawn');
  line.say('Putting the pages together');
  const press = new Worker('src/files/press.js', { type: 'module' }); workers.push(press);
  return { empty, blob: await during(connect(press, { progress() {} }).call('make', { pages, pics, title: doc.name.replace(/\.[^.]+$/, '') })) };
}

// The file is opened again before it is given out: a file that cannot be read back is worse than none.
async function check(app, blob, count, changed) {
  const info = await app.host.call('open', { blob });
  try {
    if (info.count !== count) throw new Error(`It has ${info.count} pages, not ${count}`);
    for (const i of changed) await app.host.call('sizes', { doc: info.doc, from: i, to: i + 1 });
  } finally { app.host.send('close', { doc: info.doc }); }
}

// A whiteboard that belongs to no PDF, as a PDF of one large page
export async function saveBoard(app, { id, name }) {
  if (busy) return; busy = true; const pics = []; let w, wait = null;
  try {
    app.finish(); if (!await app.settle()) return void app.say('Your writing is not saved yet. Try again in a moment.', { bad: true }); wait = app.say('Making the PDF', { stay: 0 });
    // The screen may still be waiting for this board's paper, or already showing another one.
    const paper = (await app.store.call('getDoc', { id }))?.paper0 ?? 'dots', board = await app.store.call('allInk', { doc: id }), all = unpack(board).puts; if (!all.length) return void app.say('There is nothing on this whiteboard yet');
    for (const pic of new Set(all.map(s => s.pic).filter(Boolean))) { const blob = await app.store.call('getPicture', { id: pic }), b = blob && await createImageBitmap(blob).catch(() => null); if (b) pics.push([pic, b]); }
    w = new Worker('src/more/export/worker.js', { type: 'module' });
    const dead = new Promise((_, no) => { w.onerror = e => no(new Error(e.message || 'The part that writes the file did not start')); });
    const out = await Promise.race([connect(w, { progress() {} }).call('alone', { board, paper, pics }), dead]); await check(app, out.blob, 1, [0]);
    const url = URL.createObjectURL(out.blob), file = `${name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim() || 'Whiteboard'}.pdf`; el('a', { href: url, download: file }).click(); setTimeout(() => URL.revokeObjectURL(url), 60000); wait.remove(); wait = null; app.say(`Saved ${file}`);
  } finally { wait?.remove(); w?.terminate(); for (const [, b] of pics) try { b.close(); } catch {} busy = false; }
}

export async function save(app) {
  if (busy || !app.doc) return;
  busy = true;
  const workers = [], stop = new AbortController(); let line = null;
  // Waits for one step, or leaves at once when Cancel is pressed. What a left step still does is thrown away with its worker.
  const during = promise => new Promise((ok, no) => { if (stop.signal.aborted) return no(stopped()); const quit = () => no(stopped()); stop.signal.addEventListener('abort', quit, { once: true }); promise.then(ok, no).finally(() => stop.signal.removeEventListener('abort', quit)); });
  try {
    await app.style('export');
    app.finish(); const doc = app.doc;
    if (!await app.settle()) return void app.say('Your writing is not saved yet. Try again in a moment.', { bad: true });
    const boardId = app.boardOf(doc), board = await app.store.call('allInk', { doc: boardId }), onBoard = JSON.parse(board.text)[0], hasBoard = onBoard.some(s => s.tool !== 'cover');
    const picked = await choose(app, `${doc.name.replace(/\.[^.]+$/, '')} with notes.pdf`, hasBoard);
    if (!picked) return;
    line = progressLine(app, () => stop.abort());
    const ink = await during(app.store.call('allInk', { doc: doc.id }));
    const paper = picked.board ? (await during(app.store.call('getDoc', { id: boardId })))?.paper0 ?? 'dots' : null, pics = [];
    // No picture larger than the page can show it
    { const wide = new Map(); for (const s of [...(picked.board ? unpack(board).puts : []), ...unpack(ink).puts]) if (s.pic) wide.set(s.pic, Math.max(wide.get(s.pic) ?? 0, Math.ceil(3 * (s.pts[3] - s.pts[0]))));
      for (const [id, most] of wide) { const blob = await during(app.store.call('getPicture', { id })); let b = blob && await createImageBitmap(blob).catch(() => null); if (!b) continue; if (most > 0 && most < .7 * b.width) { const small = await createImageBitmap(b, { resizeWidth: most, resizeHeight: Math.max(1, Math.round(b.height * most / b.width)), resizeQuality: 'high' }).catch(() => null); if (small) { b.close(); b = small; } } pics.push([id, b]); } }
    const inked = [...new Set(JSON.parse(ink.text)[0].map(s => s.page))].filter(i => i < doc.count), frames = await during(doc.pdf.call('frames', { pages: inked })); // how those pages are seen here; the writer has to see them alike
    const job = { ink, count: doc.count, frames: inked.map((i, k) => [i, frames[k]]), covers: picked.covers, board: picked.board ? board : null, paper, pics };
    const worker = () => { const w = new Worker('src/more/export/worker.js', { type: 'module' }); workers.push(w); const dead = new Promise((_, no) => { w.onerror = e => no(new Error(e.message || 'The part that writes the file did not start')); }); const call = connect(w, { progress: v => line.say(`Saving your PDF, ${Math.round(v * 100)}%`) }).call; return (...a) => during(Promise.race([call(...a), dead])); };
    const make = async (blob, flat) => {
      const out = await worker()('build', { ...job, blob, flat });
      line.say('Checking the file'); await during(check(app, out.blob, doc.count + out.added, out.changed));
      return out.blob;
    };
    let result, asPictures = false, locked = false, empty = [];
    try { result = await make(doc.blob, false); }
    catch (e) {
      if (e.name === 'AbortError') throw e;
      console.warn(`Saved as pictures instead: ${e.message}`); asPictures = true; locked = e.name === 'Encrypted';
      const flat = await pictures(app, doc, during, line, workers); empty = flat.empty; result = await make(flat.blob, true);
    }
    const url = URL.createObjectURL(result); el('a', { href: url, download: picked.name }).click(); setTimeout(() => URL.revokeObjectURL(url), 60000);
    line.end(); line = null;
    const holes = !empty.length ? '' : empty.length === 1 ? ` Page ${empty[0]} is damaged and is empty in it.` : ` Pages ${empty.slice(0, 12).join(', ')}${empty.length > 12 ? ' and more' : ''} are damaged and are empty in it.`;
    app.say((locked ? 'Saved. This PDF has a password, so the copy is made of pictures of its pages. The copy opens without a password.' : asPictures ? 'Saved. This PDF could not be added to, so its pages are pictures and their words cannot be selected.' : `Saved ${picked.name}`) + holes, { stay: asPictures ? 10000 : 4000 });
  } catch (e) {
    if (e.name === 'AbortError') app.say('Nothing was saved'); else throw e;
  } finally { line?.end(); for (const w of workers) w.terminate(); busy = false; }
}
