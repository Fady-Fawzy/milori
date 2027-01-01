// Makes a film of a page being written, away from the page and as fast as it can, not in the time it takes to watch.
// The page stops it by ending this worker.
import { connect } from '../lib/rpc.js';
import { mp4 } from '../lib/mp4.js';
import { unpack } from './pack.js';
import { turned } from './shape.js';
import { drawField, isDark, ONE } from './paper.js';
import { drawThing } from '../board/things.js';
import { Scene, penSprite, drawPen } from './scene.js';

const FPS = 30, LONG_SIDE = 1600, BEFORE = 12, AFTER = 45; // frames of the empty page, and of the finished one
const RATE = 6e6, KEY = 2 * FPS, WAITING = 6;
// Level, and how many blocks of 16 by 16 it takes in a frame and in a second
const LEVELS = [[31, 3600, 108000], [32, 5120, 216000], [40, 8192, 245760], [42, 8704, 522240], [50, 22080, 589824], [51, 36864, 983040]];
const fail = (name, message) => Object.assign(new Error(message), { name });

async function setting(width, height) {
  if (typeof VideoEncoder === 'function') {
    const blocks = Math.ceil(width / 16) * Math.ceil(height / 16), level = LEVELS.find(([, frame, second]) => blocks <= frame && blocks * FPS <= second)[0].toString(16).padStart(2, '0');
    for (const profile of ['6400', '4d00', '42e0']) { // High, Main, Baseline
      const config = { codec: `avc1.${profile}${level}`, width, height, framerate: FPS, bitrate: RATE, latencyMode: 'quality', avc: { format: 'avc' } };
      if ((await VideoEncoder.isConfigSupported(config).catch(() => null))?.supported) return config;
    }
  }
  throw fail('NoEncoder', 'This browser cannot make H.264 video');
}

const app = connect(self, {
  // `paper`: it is a piece of a whiteboard, with its corner at `corner`, and these things lie on it.
  async film({ ink, size: [w, h], rotation, picture, paper, corner: [l, t] = [0, 0], things = [], pics = [] }) {
    const [wide, tall] = rotation % 180 ? [h, w] : [w, h], fit = LONG_SIDE / Math.max(wide, tall), whole = v => 16 * Math.max(4, Math.round(v * fit / 16)), width = whole(wide), height = whole(tall); // in blocks of 16, or the edge of the picture comes out tinted
    const config = await setting(width, height);
    const night = isDark(paper), sheet = options => Object.assign(new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true, ...options }), { dark: night });
    const back = sheet({ alpha: false }), frame = sheet({ alpha: false }), layers = [sheet(), sheet(), sheet()]; // opaque, or the colours under see-through pixels would be lost
    back.fillStyle = '#fff'; back.fillRect(0, 0, width, height);
    if (picture) { const image = await createImageBitmap(picture, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' }); back.drawImage(image, 0, 0); image.close(); } else { const S = width / wide, bitmaps = new Map(pics); drawField(back, paper, Math.round(l * S), Math.round(t * S), width, height, S, S / ONE); back.setTransform(S, 0, 0, S, -l * S, -t * S); for (const s of things) drawThing(back, s, bitmaps.get(s.pic)); }

    const u = LONG_SIDE / 1100, sprites = new Map(); let sprite = null, under = false; // the pen is as large beside the page as on a screen
    const pen = { hold: s => { const key = s.tool + s.color; if (!sprites.has(key)) sprites.set(key, penSprite(s.color, s.tool, u)); sprite = sprites.get(key); }, under: on => under = on };
    const strokes = unpack(ink).puts, scene = new Scene(strokes, wide, turned(rotation, w, h).map(v => v * width / wide), layers, pen), [marks, done, live] = layers.map(g => g.canvas);
    pen.hold(strokes[0]);
    const writing = Math.ceil(scene.long * FPS / 1000), total = BEFORE + writing + AFTER, marked = strokes.some(s => s.tool === 'highlighter');
    const compose = withPen => {
      const over = (image, way) => { const glow = night && way === 'multiply'; frame.globalAlpha = glow ? .42 : 1; frame.globalCompositeOperation = glow ? 'source-over' : way; frame.drawImage(image, 0, 0); frame.globalAlpha = 1; };
      over(back.canvas, 'source-over'); if (marked) over(marks, 'multiply'); over(done, 'source-over'); if (scene.line) over(live, under ? 'multiply' : 'source-over'); frame.globalCompositeOperation = 'source-over';
      if (!withPen || !scene.tip) return; const [x, y, up] = scene.place(); drawPen(frame, sprite, x, y - 9 * u * up, scene.sway(x / u, 60 / FPS));
    };

    const samples = []; let description = null, colorSpace = null, broken = null, last = -1, wake = () => {};
    const encoder = new VideoEncoder({
      output(chunk, meta) {
        if (meta?.decoderConfig?.description) ({ description, colorSpace } = meta.decoderConfig);
        if (chunk.timestamp <= last) broken ??= new Error('the encoder changed the order of the frames'); last = chunk.timestamp;
        const data = new Uint8Array(chunk.byteLength); chunk.copyTo(data); samples.push({ data, key: chunk.type === 'key' }); wake();
      },
      error(e) { broken = e; wake(); },
    });
    encoder.addEventListener('dequeue', () => wake());
    encoder.configure(config);
    let told = 0;
    for (let i = 0; i < total && !broken; i++) {
      const k = i - BEFORE;
      if (k >= 0 && k <= writing) { scene.t = Math.min(scene.long, (k + 1) * 1000 / FPS); scene.draw(Infinity); }
      if (!i || (k >= 0 && k <= writing)) compose(k >= 0 && k < writing);
      while (encoder.encodeQueueSize >= WAITING && !broken) await new Promise(r => wake = r);
      if (broken) break;
      const picture = new VideoFrame(frame.canvas, { timestamp: Math.round(i * 1e6 / FPS), duration: Math.round(1e6 / FPS) });
      try { encoder.encode(picture, { keyFrame: i % KEY === 0 }); } finally { picture.close(); }
      if (performance.now() - told > 200) { told = performance.now(); app.send('progress', i / total); }
    }
    if (!broken) await encoder.flush();
    if (broken) throw broken;
    encoder.close();
    if (!description || samples.length !== total) throw new Error('the encoder left frames out');
    return mp4({ samples, description, width, height, fps: FPS, colorSpace });
  },
});
