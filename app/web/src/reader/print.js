// Prints the page being read, with its notes, at its real size, through Brave's own print window.
import { turned, outlineOf, fillInk } from '../ink/shape.js';
import { layPieces } from '../ink/pieces.js';

// The ink is laid over the drawn page as on screen: all highlighter ink as one see-through sheet, then the pen.
export async function withInk(blob, notes, [w, h], rotation) {
  await notes.ready;
  const layers = ['mark', 'pen'].map(l => notes.near(l, [0, 0, w, h])); if (!layers.flat().length && !notes.things.size) return blob;
  const page = await createImageBitmap(blob), canvas = new OffscreenCanvas(page.width, page.height), g = canvas.getContext('2d'), k = page.width / (rotation % 180 ? h : w);
  g.drawImage(page, 0, 0); page.close();
  const matrix = turned(rotation, w, h).map(v => v * k); await layPieces(g, notes, matrix); layInk(g, layers, matrix);
  return canvas.convertToBlob({ type: 'image/png' });
}
export function layInk(g, [marks, pen], matrix) {
  const { width, height } = g.canvas, ink = (g, list) => { g.setTransform(...matrix); fillInk(g, list, s => s.path ?? outlineOf(s).path()); };
  if (marks.length) { const sheet = new OffscreenCanvas(width, height); ink(sheet.getContext('2d'), marks); g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'multiply'; g.drawImage(sheet, 0, 0); g.globalCompositeOperation = 'source-over'; sheet.width = 0; }
  ink(g, pen);
}

export async function printPage(file, page, rotation, notes, size) {
  const { blob, width, height } = await file.call('print', { page, rotation });
  const url = URL.createObjectURL(await withInk(blob, notes, size, rotation)), img = new Image(), sheet = new CSSStyleSheet();
  img.src = url; img.alt = `Page ${page + 1}`; img.id = 'print';
  await img.decode();
  sheet.replaceSync(`@page{size:${width}pt ${height}pt;margin:0}@media print{#print{width:${width}pt;height:${height - .5}pt}}`);
  document.adoptedStyleSheets.push(sheet);
  document.body.append(img);
  const done = () => { img.remove(); URL.revokeObjectURL(url); document.adoptedStyleSheets = document.adoptedStyleSheets.filter(s => s !== sheet); };
  addEventListener('afterprint', done, { once: true });
  window.print();
}
