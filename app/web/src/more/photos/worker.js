// Runs page detection, perspective straightening, whitening, and image packing off the page thread.
import { connect } from '../../lib/rpc.js';
import { findSheet, sizeFor, straighten, skewOf, whiten, judge } from './clean.js';

const MAX_PIXELS = 12_000_000;
const SURE_CROP = 0.60;

async function unpack(blob) {
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  try {
    let w = bmp.width, h = bmp.height;
    if (w * h > MAX_PIXELS) {
      const k = Math.sqrt(MAX_PIXELS / (w * h));
      w = Math.max(1, Math.round(w * k));
      h = Math.max(1, Math.round(h * k));
    }
    const c = new OffscreenCanvas(w, h), g = c.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, w, h);
    g.drawImage(bmp, 0, 0, w, h);
    return { data: g.getImageData(0, 0, w, h).data, w, h };
  } finally {
    bmp.close();
  }
}

const wholeCorners = (w, h) => [[0, 0], [w, 0], [w, h], [0, h]];
const isWhole = (c, w, h) => !c || Math.hypot(c[0][0], c[0][1]) < 0.5 && Math.hypot(c[1][0] - w, c[1][1]) < 0.5 && Math.hypot(c[2][0] - w, c[2][1] - h) < 0.5 && Math.hypot(c[3][0], c[3][1] - h) < 0.5;

function deskewCorners(w, h, skew) {
  const cx = w * 0.5, cy = h * 0.5, cs = Math.cos(skew), sn = Math.sin(skew);
  const rot = (x, y) => [cx + x * cs - y * sn, cy + x * sn + y * cs];
  return [rot(-cx, -cy), rot(cx, -cy), rot(cx, cy), rot(-cx, cy)];
}

function rotateRgba(src, w, h, deg) {
  const d = ((deg % 360) + 360) % 360;
  if (!d) return { data: src, w, h };
  if (d === 180) {
    const out = new Uint8ClampedArray(src.length), n = w * h;
    for (let i = 0; i < n; i++) {
      const a = i * 4, b = (n - 1 - i) * 4;
      out[b] = src[a]; out[b + 1] = src[a + 1]; out[b + 2] = src[a + 2]; out[b + 3] = src[a + 3];
    }
    return { data: out, w, h };
  }
  const nw = h, nh = w, out = new Uint8ClampedArray(src.length);
  if (d === 90) {
    for (let y = 0; y < h; y++) {
      const dx = h - 1 - y;
      for (let x = 0; x < w; x++) {
        const s = (y * w + x) * 4, t = (x * nw + dx) * 4;
        out[t] = src[s]; out[t + 1] = src[s + 1]; out[t + 2] = src[s + 2]; out[t + 3] = src[s + 3];
      }
    }
  } else {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const s = (y * w + x) * 4, t = ((w - 1 - x) * nw + y) * 4;
        out[t] = src[s]; out[t + 1] = src[s + 1]; out[t + 2] = src[s + 2]; out[t + 3] = src[s + 3];
      }
    }
  }
  return { data: out, w: nw, h: nh };
}

async function pack(data, w, h) {
  const c = new OffscreenCanvas(w, h), g = c.getContext('2d');
  g.putImageData(new ImageData(data, w, h), 0, 0);
  const jpg = await c.convertToBlob({ type: 'image/jpeg', quality: 0.88 });
  const png = await c.convertToBlob({ type: 'image/png' });
  return png.size < jpg.size ? png : jpg;
}

async function prepare({ blob }) {
  const { data, w, h } = await unpack(blob);
  const found = findSheet(data, w, h);
  const autoCropped = !!(found && found.sure >= SURE_CROP);
  const corners = autoCropped ? found.corners : wholeCorners(w, h);

  let out = data, ow = w, oh = h;
  if (autoCropped) {
    const sz = sizeFor(corners);
    ow = sz.w; oh = sz.h;
    if (ow * oh > MAX_PIXELS) {
      const k = Math.sqrt(MAX_PIXELS / (ow * oh));
      ow = Math.max(1, Math.round(ow * k)); oh = Math.max(1, Math.round(oh * k));
    }
    out = straighten(data, w, h, corners, ow, oh);
  }

  const judged = judge(out, ow, oh);
  const white = judged.uneven >= 0.1 && (judged.paper >= 0.4 || autoCropped && found.sure >= 0.68 && judged.paper >= 0.22);

  let skew = 0;
  if (!autoCropped && white) {
    const a = skewOf(out, ow, oh);
    if (Math.abs(a) >= 0.008) {
      skew = a;
      out = straighten(data, w, h, deskewCorners(w, h, skew), ow, oh);
    }
  }

  if (white) whiten(out, ow, oh, { amount: 1, colour: true });
  const packed = await pack(out, ow, oh);
  return {
    blob: packed, width: ow, height: oh, srcWidth: w, srcHeight: h,
    corners, autoCorners: autoCropped ? found.corners : null, sure: found?.sure ?? 0,
    white, autoWhite: white, skew,
  };
}

async function render({ blob, corners, rotation = 0, white = true, skew = 0 }) {
  const { data, w, h } = await unpack(blob);
  const whole = isWhole(corners, w, h);
  let out = data, ow = w, oh = h;
  if (!whole) {
    const sz = sizeFor(corners);
    ow = sz.w; oh = sz.h;
    if (ow * oh > MAX_PIXELS) {
      const k = Math.sqrt(MAX_PIXELS / (ow * oh));
      ow = Math.max(1, Math.round(ow * k)); oh = Math.max(1, Math.round(oh * k));
    }
    out = straighten(data, w, h, corners, ow, oh);
  } else if (Math.abs(skew) >= 0.008) {
    out = straighten(data, w, h, deskewCorners(w, h, skew), w, h);
  }
  const turned = rotateRgba(out, ow, oh, rotation);
  out = turned.data; ow = turned.w; oh = turned.h;
  if (white) whiten(out, ow, oh, { amount: 1, colour: true });
  const packed = await pack(out, ow, oh);
  return { blob: packed, width: ow, height: oh };
}

connect(self, { prepare, render });
