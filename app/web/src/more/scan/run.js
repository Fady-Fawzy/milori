// The reading itself, in the application: Windows reads the words (desktop/Reader.cs), several pages at a time. The page on screen
// first, then those nearest to it, and no page is begun while the hand is at work. When Windows cannot read pictures here, or its
// reader fails, the pages are read as the extension reads them (scan/reader.js). This takes the place of more/scan/run.js.
import { el } from '../../lib/dom.js';
import { connect } from '../../lib/rpc.js';
import { say } from '../../ui/floating.js';
import { lens } from '../../ui/lens.js';
import { app as shell } from '../../platform.js';

const QUIET = 1200; // ms after the last touch before the next step
const DPI = 200; // Windows reads Arabic best at this: at 150 and at 300 dots to the inch it mistook more letters
const LONG = 2339; // dots along the longer side for the reader of the extension
const BREATH = 700; // ms of rest after each page of that reader, so that the laptop stays quick

export function reading(app, give) {
  let job = null, touched = 0, down = 0;
  const now = () => { touched = performance.now(); };
  const watch = { pointerdown: () => { down++; now(); }, pointerup: () => { down = 0; now(); }, pointercancel: () => { down = 0; now(); }, pointermove: e => { if (e.buttons) now(); }, wheel: now, keydown: now };
  const rest = async j => { while (!j.stopped && (down || performance.now() - touched < QUIET)) await new Promise(r => setTimeout(r, 200)); };
  const nearest = (from, done, count) => { for (let d = 0; d < count; d++) for (const i of [from + d, from - d]) if (i >= 0 && i < count && !done.has(i)) return i; return -1; };
  const base64 = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = () => no(r.error); r.readAsDataURL(blob); });

  async function start() {
    const doc = app.doc, told = el('span', { role: 'status' }, 'Getting ready to read');
    let end; const j = job = { doc, stopped: false, worker: null, gone: new Promise(r => end = r) };
    j.stop = () => { if (j.stopped) return; j.stopped = true; j.worker?.terminate(); shell.send('ocr-stop'); end(null); j.bar?.remove(); for (const [t, f] of Object.entries(watch)) removeEventListener(t, f, true); if (job === j) job = null; };
    for (const [t, f] of Object.entries(watch)) addEventListener(t, f, { capture: true, passive: true });
    try {
      await app.style('scan'); if (j.stopped) return;
      j.bar = el('div.float.reading', {}, told, el('button.btn', { type: 'button', 'data-tip': 'It goes on from here when asked again', onclick: () => j.stop() }, 'Stop'));
      document.body.append(j.bar); lens(j.bar);
      const done = new Set((await app.store.call('words', { doc: doc.id })).map(w => w.page)), begun = new Set(done), under = new Set(); let pages = 0, words = 0, broke = null;
      const windows = await shell.call('ocr-able', {}).catch(e => { console.warn(`Windows was not asked: ${e.message}`); return {}; }); let native = !!windows.able;
      const own = async page => {
        const picture = await doc.pdf.call('grey', { page, long: LONG });
        await rest(j); if (j.stopped) return null;
        j.worker ??= new Worker('src/more/scan/reader.js', { type: 'module' });
        j.port ??= connect(j.worker);
        const died = new Promise((_, no) => { j.worker.onerror = () => no(new Error('The reader stopped by itself')); });
        const lines = await Promise.race([j.port.call('read', picture, [picture.data.buffer]), died, j.gone]);
        await new Promise(r => setTimeout(r, BREATH)); return lines;
      };
      const one = async page => {
        let lines = null;
        if (native) {
          const { blob, width } = await doc.pdf.call('print', { page, rotation: 0, dpi: DPI, type: 'image/jpeg' }); if (j.stopped) return;
          try { lines = await shell.call('ocr-read', { picture: await base64(blob), width }); }
          catch (e) { if (j.stopped) return; console.warn(`Windows could not read page ${page + 1}: ${e.message}`); native = false; begun.delete(page); return; } // it is taken up again, by the other reader
        } else lines = await own(page);
        if (!lines || j.stopped) return;
        await app.store.call('putWords', { doc: doc.id, page, lines });
        await give(doc, [{ page, lines }]);
        done.add(page); pages++; for (const l of lines) words += l.words.length;
      };
      while (!j.stopped && app.doc === doc && !broke && done.size < doc.count) {
        const page = under.size < (native ? windows.together : 1) ? nearest(app.viewport.page, begun, doc.count) : -1;
        if (page < 0) { if (!under.size) break; await Promise.race([...under, j.gone]); continue; }
        begun.add(page);
        if (!(await doc.pdf.call('look', { page }).catch(e => { console.warn(`Page ${page + 1} could not be looked at: ${e.message}`); return {}; })).read) { done.add(page); continue; }
        await rest(j); if (j.stopped) break;
        told.textContent = `Reading page ${done.size + 1} of ${doc.count}`;
        const task = one(page).catch(e => { broke = e; }).finally(() => under.delete(task)); under.add(task);
      }
      if (broke) throw broke;
      if (!j.stopped && app.doc === doc) say(!pages ? 'Every page here already has its words' : words ? 'The words are read. They can be searched and picked now.' : 'No words were found in these pictures');
    } catch (e) {
      if (!j.stopped && app.doc === doc) { console.error(e); say('The words of this page could not be read', { action: 'Try again', run: () => { if (app.doc === doc && !job) start(); }, stay: 8000, bad: true }); }
    } finally { j.stop(); }
  }
  return {
    get on() { return !!job; },
    stop: () => job?.stop(),
    toggle: () => job ? job.stop() : start(),
  };
}
