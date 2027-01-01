// Puts the writing into the file, away from the page.
import { connect } from '../../lib/rpc.js';
import { unpack } from '../../ink/pack.js';
import { turned, isThing } from '../../ink/shape.js';
import { onOne } from '../../ink/paper.js';
import { addToPdf, readPdf } from './pdf.js';
import { drawing, boardPage, lying } from './ink.js';

// Ink lies on the page as it is shown, with the page's own turn. The file wants it on the page before that turn.
// A page with larger units is shown larger by that much.
function onUnturned(box, rotate, unit) {
  const w = (box[2] - box[0]) * unit, h = (box[3] - box[1]) * unit, r = ((rotate % 360) + 360) % 360;
  const scale = unit === 1 ? '' : `${1 / unit} 0 0 ${1 / unit} 0 0 cm\n`;
  return !r ? scale : scale + `${turned((360 - r) % 360, r % 180 ? h : w, r % 180 ? w : h).join(' ')} cm\n`;
}

// A PDF with one empty page of this size
function empty(w, h) {
  const parts = ['%PDF-1.7\n', '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n', '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n', `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w.toFixed(2)} ${h.toFixed(2)}] /Resources << >> >>\nendobj\n`]; let n = 0; const at = parts.map(p => { const was = n; n += p.length; return was; }).slice(1);
  return new TextEncoder().encode(`${parts.join('')}xref\n0 4\n0000000000 65535 f \n${at.map(v => `${String(v).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${n}\n%%EOF\n`);
}

const app = connect(self, {
  // A whiteboard that belongs to no PDF: the file has one page, and that is the board
  async alone({ board, paper, pics = [] }) {
    const { w, h, ...page } = await boardPage(unpack(board).puts.filter(s => s.tool !== 'cover').map(onOne), paper, new Map(pics)); return { blob: new Blob([await addToPdf(empty(w, h), { pages: [{ index: 0, ...page }], count: 1 })], { type: 'application/pdf' }) };
  },
  // `flat`: the pages of `blob` are pictures of the pages as shown, so nothing is turned any more.
  async build({ blob, ink, count, frames = [], covers, board, paper, pics = [], flat }) {
    const bytes = new Uint8Array(await blob.arrayBuffer()), byPage = Map.groupBy(unpack(ink).puts, s => s.page), written = new Map((board ? unpack(board).puts : []).filter(s => s.tool !== 'cover').sort((a, b) => b.page - a.page).map(s => [s.id, onOne(s)])); // a board that was not opened since it had pages has them still
    const file = byPage.size ? await readPdf(bytes) : null, pages = [];
    if (file && file.pages.length !== count) throw new Error('The pages of this file cannot be told apart');
    if (!flat) for (const [i, f] of frames) { if (!f) throw new Error(`Page ${i + 1} cannot be read`); const p = file?.pages[i]; if (p && [...p.box, p.rotate, Number(p.dict.UserUnit) || 1].some((v, k) => Math.abs(v - f[k]) > .01)) throw new Error(`Page ${i + 1} is not seen here as it is in the file`); if (p?.ref && f[6] != null && p.ref.n !== f[6]) throw new Error(`Page ${i + 1} is another one in the file`); }
    let done = 0;
    for (const [index, strokes] of [...byPage].sort((a, b) => a[0] - b[0])) {
      const page = file.pages[index]; app.send('progress', done++ / byPage.size);
      if (!page) continue;
      const d = drawing(strokes.filter(s => !isThing(s)), { covers }), { images, under } = lying(strokes.filter(isThing), new Map(pics)); d.images = images; d.ops = under + d.ops; if (!d.ops) continue;
      pages.push({ index, ...d, ops: flat ? d.ops : onUnturned(page.box, page.rotate, Number(page.dict.UserUnit) || 1) + d.ops });
    }
    const extra = written.size ? [await boardPage([...written.values()], paper, new Map(pics))] : [];
    app.send('progress', 1);
    if (!pages.length && !extra.length) return { blob: new Blob([bytes], { type: 'application/pdf' }), changed: [], added: 0 };
    const out = await addToPdf(bytes, { pages, extra, count });
    return { blob: new Blob([out], { type: 'application/pdf' }), changed: pages.map(p => p.index), added: extra.length };
  },
});
