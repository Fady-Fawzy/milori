// Reads the words from the picture of a page with Tesseract, on this device. One page at a time, and this worker is ended when the
// reading is done or stopped, which gives all its memory back.
import { connect } from '../../lib/rpc.js';
import { flip } from '../../reader/bidi.js';

const base = new URL('../../../vendor/tesseract/', import.meta.url).href;

async function load(name) {
  const r = await fetch(base + name); if (!r.ok) throw new Error(`${name} is missing`); let b = new Uint8Array(await r.arrayBuffer());
  if (b[0] === 0x1f && b[1] === 0x8b) b = new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()); // a server may have unpacked it already
  return b;
}
async function start() {
  const name = 'tesseract-core-simd-lstm'; // every browser this runs in has the wide arithmetic it wants
  const [{ default: core }, wasmBinary, ara, eng] = await Promise.all([import(base + name + '.js'), load(name + '.wasm'), load('ara.traineddata.gz'), load('eng.traineddata.gz')]);
  const tess = await core({ wasmBinary, print() {}, printErr() {} });
  tess.FS.writeFile('ara.traineddata', ara); tess.FS.writeFile('eng.traineddata', eng);
  const api = new tess.TessBaseAPI();
  if (api.Init('.', 'ara+eng', 1)) throw new Error('The reader could not start');
  api.SetVariable('tessedit_pageseg_mode', '3'); // finds columns and blocks by itself
  return { tess, api };
}

// Photos are darker in one corner than in another. Each place is measured against the paper around it, which makes the paper white everywhere.
function even(px, w, h) {
  const T = 48, across = Math.ceil(w / T), down = Math.ceil(h / T), paper = new Float32Array(across * down), tally = new Uint32Array(256);
  for (let j = 0; j < down; j++) for (let i = 0; i < across; i++) {
    tally.fill(0); let n = 0; for (let y = j * T; y < Math.min(h, (j + 1) * T); y += 3) for (let x = i * T; x < Math.min(w, (i + 1) * T); x += 3) { tally[px[y * w + x]]++; n++; }
    let v = 255; for (let left = n * .15; v > 0 && (left -= tally[v]) > 0; v--); paper[j * across + i] = v;
  }
  // The middle of each square and its neighbours, so that a square full of ink or a picture does not count as paper.
  const calm = paper.map((_, k) => { const i = k % across, j = (k - i) / across, near = []; for (let y = Math.max(0, j - 2); y <= Math.min(down - 1, j + 2); y++) for (let x = Math.max(0, i - 2); x <= Math.min(across - 1, i + 2); x++) near.push(paper[y * across + x]); return near.sort((a, b) => a - b)[near.length * 3 >> 2]; });
  for (let y = 0; y < h; y++) {
    const fy = Math.min(down - 1, Math.max(0, y / T - .5)), j = Math.min(down - 2, fy | 0), v = down > 1 ? fy - j : 0, top = Math.max(0, j) * across, low = Math.min(down - 1, Math.max(0, j) + 1) * across;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(across - 1, Math.max(0, x / T - .5)), i = Math.max(0, Math.min(across - 2, fx | 0)), u = across > 1 ? fx - i : 0, r = Math.min(across - 1, i + 1);
      const bg = (calm[top + i] * (1 - u) + calm[top + r] * u) * (1 - v) + (calm[low + i] * (1 - u) + calm[low + r] * u) * v;
      if (bg > 90) { const k = y * w + x, lit = px[k] * 245 / bg; px[k] = lit > 255 ? 255 : lit; } // a dark ground is meant to be dark
    }
  }
}

const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/, ARABIC = /[\u0620-\u064a\u066e-\u06d3]/g, LATIN = /[A-Za-z\u00c0-\u024f]/g;
// The words of a line as they stand on the paper, put into the order they are read in.
function ordered(words) {
  const count = re => words.reduce((n, w) => n + (w.text.match(re)?.length ?? 0), 0), rtl = count(ARABIC) > count(LATIN);
  words.sort((a, b) => rtl ? b.box[2] - a.box[2] : a.box[0] - b.box[0]);
  for (const w of words) { ARABIC.lastIndex = LATIN.lastIndex = 0; w.k = LATIN.test(w.text) ? 'L' : RTL.test(w.text) && !/^[\p{N}\p{P}]+$/u.test(w.text) ? 'R' : /\p{N}/u.test(w.text) ? 'D' : 'N'; }
  // A number beside Latin words belongs to them, as in "20 mg".
  for (let i = 0; i < words.length; i++) if (words[i].k === 'D') words[i].k = words[i - 1]?.k === 'L' || words[i + 1]?.k === 'L' ? 'L' : 'N';
  return { rtl, words: flip(words, rtl ? 'L' : 'R') };
}

// What Tesseract says as a table: one row for each line, and one for each word in it. Rubbish (specks, edges, drawings taken for letters) goes.
function linesOf(table) {
  const lines = []; let line = null;
  for (const row of table.split('\n')) {
    const [level, , , , , , left, top, width, height, conf, ...rest] = row.split('\t'), box = [+left, +top, +left + +width, +top + +height];
    if (level === '4') lines.push(line = { box, words: [] });
    else if (level === '5') {
      const text = rest.join('\t').replace(/\p{Cf}/gu, '').trim(), sure = Math.round(+conf), real = /[\p{L}\p{N}]/u.test(text);
      if (text && +height > 6 && sure >= (real ? 30 : 70)) line.words.push({ box, sure, text });
    }
  }
  return lines.filter(({ words }) => {
    let letters = 0, sure = 0; for (const w of words) { const n = w.text.match(/[\p{L}\p{N}]/gu)?.length ?? 0; letters += n; sure += n * w.sure; }
    return letters && sure / letters >= (letters < 3 ? 65 : 45);
  });
}

let engine = null;
connect(self, {
  // A grey picture of a page, `scale` pixels to the point. Answers with its lines in points.
  async read({ data, width, height, scale }) {
    const { tess, api } = await (engine ??= start());
    even(data, width, height);
    const at = tess._malloc(data.length); if (!at) throw new Error('There is not enough memory');
    try {
      tess.HEAPU8.set(data, at); api.SetImage(at, width, height, 1, width); api.SetSourceResolution(Math.round(scale * 72)); api.Recognize(null);
      const points = v => Math.round(v / scale * 10) / 10;
      return linesOf(api.GetTSVText(0)).map(l => { const { rtl, words } = ordered(l.words); return { box: l.box.map(points), rtl, words: words.map(w => [...w.box.map(points), w.sure, w.text]) }; });
    } finally { api.Clear(); tess._free(at); }
  },
});
