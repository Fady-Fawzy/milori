// Reading the words of a scan: pages that are only a picture get words that can be searched, selected, highlighted and covered.
// The words that were read before are given to the PDF again when it opens. The reader itself is loaded only when asked for.
import { say } from '../ui/floating.js';

export function scan(app) {
  let reader = null, offered = null, looked = null, seen = new Set(), timer = 0;
  const give = async (doc, pages) => { if (!pages.length) return; await doc.pdf.call('words', { pages }); if (app.doc !== doc) return; for (const { page } of pages) { app.viewport.retext(page); app.find.learned(page); } };
  const load = () => reader ??= import('./scan/run.js').then(m => m.reading(app, give));
  let running = () => false;
  const toggle = () => load().then(r => { running = () => r.on; return r.toggle(); }).catch(e => { console.error(e); say('The words could not be read', { bad: true }); });
  const offer = (doc, text) => { offered = doc.id; app.store.call('putDoc', { id: doc.id, offered: true }).catch(e => console.warn(e.message)); say(text, { action: 'Read words', run: () => { if (app.doc === doc && !running()) toggle(); }, stay: 12000 }); };
  // Offered once for a PDF, when a page that is only a picture is on screen.
  // Asked once for each page, and only when the reader has come to rest: the same worker draws the pages.
  async function look() {
    const doc = app.doc; if (!doc || looked !== doc || offered === doc.id || running()) return;
    const page = app.viewport.page; if (seen.has(page)) return; seen.add(page); const it = await doc.pdf.call('look', { page }).catch(() => null);
    if (it?.picture && app.doc === doc && app.viewport.page === page && offered !== doc.id && !running()) offer(doc, 'This page is a picture. Read its words?');
  }
  app.events.addEventListener('opened', async ({ detail: doc }) => {
    reader?.then(r => r.stop());
    try {
      const [pages, kept] = await Promise.all([doc.pdf.read, app.store.call('getDoc', { id: doc.id })]); if (app.doc !== doc) return;
      if (pages.length || kept?.offered) offered = doc.id; for (const { page } of pages) { app.viewport.retext(page); app.find.learned(page); } looked = doc; seen = new Set(); look();
    } catch (e) { if (app.doc === doc) console.warn('The words that were read could not be brought back:', e.message); }
  });
  app.viewport.addEventListener('rest', () => { clearTimeout(timer); if (offered !== app.doc?.id) timer = setTimeout(look, 700); });
  app.find.blank = () => { if (app.doc && !running()) offer(app.doc, 'This PDF is made of pictures. Read its words?'); };
  app.command('scan-words', app.withDoc(toggle));
  return { tools: [{ name: 'scan-words', label: () => running() ? 'Stop reading the scan' : 'Read the words of this scan', short: () => running() ? 'Stop reading' : 'Read scan', why: 'Makes the words of a scan searchable', icon: 'scan', words: 'ocr text recognize photo picture مسح سكان صورة نص استخراج قراءة' }] };
}
