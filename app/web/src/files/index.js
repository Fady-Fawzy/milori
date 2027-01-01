// Whatever is opened becomes a PDF here, on this device, and from then on it is one: written on, searched, covered and kept like any other.
import { connect } from '../lib/rpc.js';
export { kindOf } from './kind.js';

let press = null, turn = 0, tell = () => {};
const machine = () => press ??= connect(new Worker('src/files/press.js', { type: 'module' }), { progress: ({ v, turn: of }) => { if (of === turn) tell(v); } });
// A drawing made of lines is drawn large; the press only takes pictures made of dots.
async function dots(blob) {
  const head = await blob.slice(0, 1024).text(); if (!/<svg[\s>]/i.test(head)) return blob; const url = URL.createObjectURL(new Blob([blob], { type: 'image/svg+xml' })), im = new Image(); try { im.src = url; await im.decode(); const w = im.naturalWidth || 800, h = im.naturalHeight || 600, k = Math.min(4, 3000 / Math.max(w, h)), c = document.createElement('canvas'); c.width = w * k; c.height = h * k; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height); return await new Promise(r => c.toBlob(r)); } finally { URL.revokeObjectURL(url); }
}
export async function sheetsToPdf(blobs, title, progress = () => {}) {
  const mine = ++turn; tell = v => { try { progress(v); } catch {} };
  return machine().call('sheets', { blobs, title, turn: mine });
}
export async function toPdf(kind, blob, name, progress = () => {}) {
  const mine = ++turn; tell = v => { try { progress(.5 + v / 2); } catch {} }; const title = name.replace(/\.[^.]+$/, '');
  if (kind === 'picture') return machine().call('sheet', { blob: await dots(blob), title });
  const made = kind === 'word' ? await (await import('./word.js')).wordPages(blob, v => progress(v / 2)) : kind === 'slides' ? await (await import('./slides.js')).slidePages(blob, v => progress(v / 2)) : kind === 'sheets' ? await (await import('./sheets.js')).sheetPages(blob, v => progress(v / 2)) : /\.(csv|tsv)$/i.test(name) ? await (await import('./sheets.js')).csvPages(blob, name, v => progress(v / 2)) : await (await import('./lab.js')).plainPages(blob, name);
  made.pics = await Promise.all(made.pics.map(p => dots(p).catch(() => p))); // the press only takes pictures made of dots
  (await import('./lab.js')).ordered(made.pages); return machine().call('make', { ...made, title, turn: mine });
}
