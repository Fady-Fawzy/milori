// Reads the words out of PDFs for the search through all of them. A page of its own does this, so that it can be slowed down, and
// so that a PDF which breaks it breaks nothing else.
import { connect } from './lib/rpc.js';

const app = connect(chrome.webview), host = connect(new Worker('src/reader/pdf-host.js', { type: 'module' }), { password: () => null }), PART = 12;
// The words a PDF has of its own. Says whether it has next to none and no pictures either, so that there is nothing to read for Windows.
async function text({ doc, count }) {
  let thin = true;
  for (let i = 0; i < count; i += PART) { const part = await host.call('allWords', { doc, from: i, to: Math.min(count, i + PART) }); thin &&= part.plain.every(p => p.replace(/\s/g, '').length < 30); await app.call('part', part); }
  if (!thin) return false;
  for (let page = 0; page < count; page++) if ((await host.call('look', { doc, page })).picture) return false;
  return true;
}
// A PDF that is made of pictures: each page without words of its own is read by Windows, one at a time, and handed over at once, so
// that it can stop after any page and go on from there another time.
async function pictures(f, { doc, count }) {
  for (let page = f.from; page < count; page++) {
    if ((await host.call('look', { doc, page })).read) {
      const { blob, width } = await host.call('print', { doc, page, rotation: 0, dpi: 200, type: 'image/jpeg' }), picture = await new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1)); r.readAsDataURL(blob); });
      await host.call('words', { doc, pages: [{ page, lines: await app.call('ocr-read', { picture, width }) }] });
    }
    const { raw, plain } = await host.call('allWords', { doc, from: page, to: page + 1 }); host.send('release', { doc, page });
    if (!await app.call('scanned', { raw: raw[0], plain: plain[0], count })) return;
  }
}
for (let f; (f = await app.call('next', {}));) {
  let why = '', doc = null, still = false; try {
    const r = await fetch(f.url); if (!r.ok) throw Object.assign(new Error('Not to be read now'), { name: 'Away' }); const pdf = await host.call('open', { blob: await r.blob() }); doc = pdf.doc;
    if (f.scan) await pictures(f, pdf); else still = await text(pdf);
  } catch (e) { why = { Cancelled: 'locked', Away: 'away' }[e.name] ?? 'bad'; }
  if (doc !== null) host.send('close', { doc }); await app.call('end', { why, still });
}
