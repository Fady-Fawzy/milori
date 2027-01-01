// src/files/metafile.js

const MAX_ITEMS = 60000;
const MAX_POINTS = 1000000;
const MAX_PIXELS = 16777216;
const MAX_TEXT = 1048576;
const MAX_PATH = 16000000;
const PI = Math.PI;
const TAU = PI * 2;
const IDENTITY = [1, 0, 0, 1, 0, 0];

const charsets = {
  0: 'windows-1252',
  1: 'windows-1252',
  161: 'windows-1253',
  162: 'windows-1254',
  177: 'windows-1255',
  178: 'windows-1256',
  204: 'windows-1251',
  238: 'windows-1250',
  186: 'windows-1257',
  222: 'windows-874',
  128: 'shift_jis',
  129: 'euc-kr',
  134: 'gbk',
  136: 'big5'
};

const decoders = new Map();
const symbol = Array.from({ length: 256 }, (_, i) => String.fromCharCode(i));

function symbolRange(start, chars) {
  for (const ch of chars) symbol[start++] = ch;
}

symbolRange(0x20, ' !∀#∃%&∋()∗+,−./');
symbolRange(0x30, '0123456789:;<=>?');
symbolRange(0x40, '≅ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟ');
symbolRange(0x50, 'ΠΘΡΣΤΥςΩΞΨΖ[∴]⊥_');
symbolRange(0x60, '⎯αβχδεφγηιϕκλμνο');
symbolRange(0x70, 'πθρστυϖωξψζ{|}∼');
symbolRange(0xa0, '€ϒ′≤⁄∞ƒ♣♦♥♠↔←↑→↓');
symbolRange(0xb0, '°±″≥×∝∂•÷≠≡≈…⏐⎯↵');
symbolRange(0xc0, 'ℵℑℜ℘⊗⊕∅∩∪⊃⊇⊄⊂⊆∈∉');
symbolRange(0xd0, '∠∇®©™∏√⋅¬∧∨⇔⇐⇑⇒⇓');
symbolRange(0xe0, '◊⟨®©™∑⎛⎜⎝⎡⎢⎣⎧⎨⎩⎪');
symbolRange(0xf0, '\uf8ff⟩∫⌠⎮⌡⎞⎟⎠⎤⎥⎦⎫⎬⎭');

function decode(bytes, encoding) {
  let decoder = decoders.get(encoding);
  if (!decoder) {
    decoder = new TextDecoder(encoding);
    decoders.set(encoding, decoder);
  }
  return decoder.decode(bytes);
}

function fontName(bytes, wide) {
  const name = decode(bytes, wide ? 'utf-16le' : 'windows-1252');
  return name.split('\0', 1)[0].trim().replace(/^@/, '') || 'Arial';
}

function decodeText(bytes, font, wide) {
  const family = font.family.toLowerCase();
  const isSymbol = family === 'symbol' || family === 'mt symbol';
  const isExtra = family === 'mt extra';

  if (!isSymbol && !isExtra) {
    return decode(bytes, wide ? 'utf-16le' : charsets[font.charset] || 'windows-1252');
  }

  // Windows sometimes stores symbol bytes in the private-use block.
  let text = '';
  for (let i = 0; i < bytes.length; i += wide ? 2 : 1) {
    let c = bytes[i];
    if (wide) c |= bytes[i + 1] << 8;
    if (c >= 0xf000 && c <= 0xf0ff) c -= 0xf000;
    if (c > 255) text += String.fromCharCode(c);
    else if (isSymbol) text += symbol[c];
    else text += String.fromCharCode(c);
  }
  return text;
}

function rgb(r, g, b) {
  return '#' + ((r << 16) | (g << 8) | b).toString(16).padStart(6, '0');
}

function color(value) {
  return rgb(value & 255, (value >>> 8) & 255, (value >>> 16) & 255);
}

function argb(value) {
  return rgb((value >>> 16) & 255, (value >>> 8) & 255, value & 255);
}

function num(value) {
  if (!Number.isFinite(value) || Math.abs(value) > 1e12) throw new RangeError();
  return String(Math.round(value * 1000) / 1000);
}

function pointOp(p, op) {
  return num(p[0]) + ' ' + num(p[1]) + ' ' + op;
}

function curveOp(a, b, c) {
  return num(a[0]) + ' ' + num(a[1]) + ' ' +
    num(b[0]) + ' ' + num(b[1]) + ' ' + pointOp(c, 'c');
}

function multiply(a, b) {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5]
  ];
}

function transform(m, x, y) {
  const a = m[0] * x + m[2] * y + m[4];
  const b = m[1] * x + m[3] * y + m[5];
  if (!Number.isFinite(a) || !Number.isFinite(b)) throw new RangeError();
  return [a, b];
}

function matrix(r, offset) {
  const m = [];
  for (let i = 0; i < 6; i++) {
    const value = r.f32(offset + i * 4);
    if (!Number.isFinite(value)) throw new RangeError();
    m.push(value);
  }
  return m;
}

// Each record has its own bounds, even when the file continues.
class Reader {
  constructor(buffer, offset = 0, length = buffer.byteLength - offset) {
    this.view = new DataView(buffer, offset, length);
    this.length = length;
  }

  u8(p) {
    return this.view.getUint8(p);
  }

  u16(p) {
    return this.view.getUint16(p, true);
  }

  i16(p) {
    return this.view.getInt16(p, true);
  }

  u32(p) {
    return this.view.getUint32(p, true);
  }

  i32(p) {
    return this.view.getInt32(p, true);
  }

  f32(p) {
    return this.view.getFloat32(p, true);
  }

  check(p, n) {
    if (p < 0 || n < 0 || p > this.length - n) throw new RangeError();
  }

  bytes(p, n) {
    this.check(p, n);
    return new Uint8Array(this.view.buffer, this.view.byteOffset + p, n);
  }

  part(p, n = this.length - p) {
    this.check(p, n);
    return new Reader(this.view.buffer, this.view.byteOffset + p, n);
  }
}

function maskReader(mask) {
  mask >>>= 0;
  if (!mask) return () => 0;
  let shift = 0;
  while (!(mask & 1)) {
    mask >>>= 1;
    shift++;
  }
  const max = mask;
  return value => Math.round(((value >>> shift) & max) * 255 / max);
}

function readDib(info, bits, usage, palette, budget) {
  const header = info.u32(0);
  const core = header === 12;
  if (!core && header < 40) return null;
  info.check(0, header);

  const width = core ? info.u16(4) : info.i32(4);
  const signedHeight = core ? info.u16(6) : info.i32(8);
  const height = Math.abs(signedHeight);
  const topDown = signedHeight < 0;
  const planes = info.u16(core ? 8 : 12);
  const depth = info.u16(core ? 10 : 14);
  const compression = core ? 0 : info.u32(16);

  if (width <= 0 || !height || planes !== 1) return null;
  if (width * height > budget.pixels) return null;
  if (![1, 4, 8, 16, 24, 32].includes(depth)) return null;
  if (compression !== 0 && compression !== 1 &&
      compression !== 3 && compression !== 6) return null;
  if (compression === 1 && depth !== 8) return null;
  if ((compression === 3 || compression === 6) &&
      depth !== 16 && depth !== 32) return null;

  let offset = header;
  let red;
  let green;
  let blue;
  let alpha;

  if (depth === 16 || depth === 32) {
    let masks = depth === 16
      ? [0x7c00, 0x03e0, 0x001f, 0]
      : [0xff0000, 0x00ff00, 0x0000ff, 0];

    if (compression === 3 || compression === 6) {
      const count = compression === 6 || header >= 56 ? 4 : 3;
      const start = header >= 52 ? 40 : header;
      masks = [info.u32(start), info.u32(start + 4), info.u32(start + 8), 0];
      if (count === 4) masks[3] = info.u32(start + 12);
      if (header === 40) offset += count * 4;
    }

    red = maskReader(masks[0]);
    green = maskReader(masks[1]);
    blue = maskReader(masks[2]);
    if (masks[3]) alpha = maskReader(masks[3]);
  }

  const used = core ? 0 : info.u32(32);
  const count = used || (depth <= 8 ? 1 << depth : 0);
  if (count > 65536) return null;

  const colors = [];
  const entrySize = usage === 1 ? 2 : core ? 3 : 4;
  info.check(offset, count * entrySize);

  for (let i = 0; i < count; i++, offset += entrySize) {
    if (usage === 1) {
      const index = info.u16(offset);
      colors.push(palette?.[index] || [0, 0, 0]);
    } else {
      colors.push([info.u8(offset + 2), info.u8(offset + 1), info.u8(offset)]);
    }
  }

  if (!bits) bits = info.part(offset);
  const stride = Math.floor((width * depth + 31) / 32) * 4;
  if (compression !== 1 && stride * height > bits.length) return null;
  if (compression === 1 && bits.length < 2) return null;

  budget.pixels -= width * height;
  const data = new Uint8ClampedArray(width * height * 4);

  function putIndex(x, row, index) {
    if (x < 0 || x >= width || row < 0 || row >= height) return;
    const y = topDown ? row : height - 1 - row;
    const p = (y * width + x) * 4;
    const c = colors[index] || colors[0];
    if (c) {
      data[p] = c[0];
      data[p + 1] = c[1];
      data[p + 2] = c[2];
    }
    data[p + 3] = 255;
  }

  if (compression === 1) {
    // A delta leaves the skipped pixels at palette index zero.
    const base = colors[0] || [0, 0, 0];
    for (let p = 0; p < data.length; p += 4) {
      data[p] = base[0];
      data[p + 1] = base[1];
      data[p + 2] = base[2];
      data[p + 3] = 255;
    }

    let p = 0;
    let x = 0;
    let y = 0;
    let remaining = width * height + bits.length;

    while (p + 2 <= bits.length && y < height && remaining > 0) {
      const n = bits.u8(p++);
      const value = bits.u8(p++);
      if (n) {
        remaining -= n;
        for (let i = 0; i < n; i++) putIndex(x++, y, value);
      } else if (value === 0) {
        x = 0;
        y++;
      } else if (value === 1) {
        break;
      } else if (value === 2) {
        if (p + 2 > bits.length) break;
        x += bits.u8(p++);
        y += bits.u8(p++);
      } else {
        if (p + value > bits.length) break;
        remaining -= value;
        for (let i = 0; i < value; i++) putIndex(x++, y, bits.u8(p++));
        if (value & 1) p++;
      }
    }
  } else {
    for (let row = 0; row < height; row++) {
      const start = row * stride;
      const y = topDown ? row : height - 1 - row;
      let p = y * width * 4;

      for (let x = 0; x < width; x++, p += 4) {
        if (depth <= 8) {
          let index;
          if (depth === 1) {
            index = (bits.u8(start + (x >> 3)) >> (7 - (x & 7))) & 1;
          } else if (depth === 4) {
            index = (bits.u8(start + (x >> 1)) >> (x & 1 ? 0 : 4)) & 15;
          } else {
            index = bits.u8(start + x);
          }
          putIndex(x, row, index);
        } else if (depth === 24) {
          const q = start + x * 3;
          data[p] = bits.u8(q + 2);
          data[p + 1] = bits.u8(q + 1);
          data[p + 2] = bits.u8(q);
          data[p + 3] = 255;
        } else {
          const value = depth === 16
            ? bits.u16(start + x * 2)
            : bits.u32(start + x * 4);
          data[p] = red(value);
          data[p + 1] = green(value);
          data[p + 2] = blue(value);
          // BI_RGB uses the fourth byte as padding.
          data[p + 3] = alpha ? alpha(value) : 255;
        }
      }
    }
  }

  return { width, height, data };
}

function cropDib(bitmap, sx, sy, sw, sh, flipX, flipY) {
  const { width, height, data } = bitmap;
  if (!sw) sw = width;
  if (!sh) sh = height;
  if (sw < 0) {
    sx += sw;
    sw = -sw;
    flipX = !flipX;
  }
  if (sh < 0) {
    sy += sh;
    sh = -sh;
    flipY = !flipY;
  }

  const left = Math.max(0, sx);
  const top = Math.max(0, sy);
  const right = Math.min(width, sx + sw);
  const bottom = Math.min(height, sy + sh);
  const w = right - left;
  const h = bottom - top;
  if (w <= 0 || h <= 0) return null;
  if (!flipX && !flipY && w === width && h === height) return bitmap;

  const result = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const row = flipY ? bottom - 1 - y : top + y;
    const start = (row * width + left) * 4;
    if (!flipX) {
      result.set(data.subarray(start, start + w * 4), y * w * 4);
    } else {
      for (let x = 0; x < w; x++) {
        const src = start + (w - 1 - x) * 4;
        const dst = (y * w + x) * 4;
        result[dst] = data[src];
        result[dst + 1] = data[src + 1];
        result[dst + 2] = data[src + 2];
        result[dst + 3] = data[src + 3];
      }
    }
  }
  return { width: w, height: h, data: result };
}

function pen(style, width, value, custom) {
  const kind = style & 15;
  const patterns = [null, [4, 2], [1, 2], [4, 2, 1, 2], [4, 2, 1, 2, 1, 2]];
  return {
    type: 'pen',
    color: kind === 5 ? null : color(value),
    width: Math.abs(width),
    dash: kind === 7 ? custom : patterns[kind],
    geometric: !!(style & 0x10000)
  };
}

function brush(style, value) {
  return { type: 'brush', color: style === 1 ? null : color(value) };
}

function defaultFont(family = 'Arial') {
  return {
    type: 'font',
    family,
    height: -12,
    width: 0,
    angle: 0,
    bold: false,
    italic: false,
    charset: 0
  };
}

function readFont(r, emf) {
  const face = emf ? 28 : 18;
  const n = Math.min(r.length - face, emf ? 64 : 32);
  if (n < 0) throw new RangeError();
  return {
    type: 'font',
    height: emf ? r.i32(0) : r.i16(0),
    width: emf ? r.i32(4) : r.i16(2),
    angle: (emf ? r.i32(8) : r.i16(4)) * PI / 1800,
    bold: (emf ? r.i32(16) : r.i16(8)) >= 600,
    italic: !!r.u8(emf ? 20 : 10),
    charset: r.u8(emf ? 23 : 13),
    family: fontName(r.bytes(face, emf ? n & ~1 : n), emf)
  };
}

function readPalette(r) {
  const n = r.u16(2);
  r.check(4, n * 4);
  const colors = [];
  for (let i = 0; i < n; i++) {
    const p = 4 + i * 4;
    colors.push([r.u8(p), r.u8(p + 1), r.u8(p + 2)]);
  }
  return { type: 'palette', colors };
}

function stock(index, state) {
  switch (index) {
    case 0: return brush(0, 0xffffff);
    case 1: return brush(0, 0xc0c0c0);
    case 2: return brush(0, 0x808080);
    case 3: return brush(0, 0x404040);
    case 4: return brush(0, 0);
    case 5: return brush(1, 0);
    case 6: return pen(0, 0, 0xffffff);
    case 7: return pen(0, 0, 0);
    case 8: return pen(5, 0, 0);
    case 10:
    case 11:
    case 16: return defaultFont('Courier New');
    case 12:
    case 13:
    case 14:
    case 17: return defaultFont();
    case 15: return { type: 'palette', colors: [] };
    case 18: return { type: 'brush', color: state.dcBrush, dc: true };
    case 19: return { type: 'pen', color: state.dcPen, width: 0, dc: true };
    default: return null;
  }
}

function headerOf(file) {
  if (file.length < 18) return null;

  if (file.length >= 88 && file.u32(0) === 1 && file.u32(40) === 0x464d4520) {
    const size = file.u32(4);
    if (size < 88 || size > file.length) return null;

    const left = file.i32(8);
    const top = file.i32(12);
    const bw = file.i32(16) - left;
    const bh = file.i32(20) - top;
    const fw = file.i32(32) - file.i32(24);
    const fh = file.i32(36) - file.i32(28);
    const dx = file.i32(72);
    const dy = file.i32(76);
    const mmx = file.i32(80);
    const mmy = file.i32(84);
    const px = dx > 0 && mmx > 0 ? mmx * 72 / (25.4 * dx) : 0.75;
    const py = dy > 0 && mmy > 0 ? mmy * 72 / (25.4 * dy) : 0.75;
    const w = fw > 0 ? fw * 72 / 2540 : Math.max(1, bw) * px;
    const h = fh > 0 ? fh * 72 / 2540 : Math.max(1, bh) * py;
    const declared = file.u32(48);

    return {
      emf: true,
      start: size,
      end: declared >= size ? Math.min(declared, file.length) : file.length,
      w,
      h,
      left,
      top,
      bw: bw > 0 ? bw : w / px,
      bh: bh > 0 ? bh : h / py,
      px,
      py
    };
  }

  const placeable = file.u32(0) === 0x9ac6cdd7;
  const start = placeable ? 22 : 0;
  if (file.length < start + 18) return null;
  const type = file.u16(start);
  const version = file.u16(start + 4);
  if ((type !== 1 && type !== 2) || file.u16(start + 2) !== 9) return null;
  if (version !== 0x100 && version !== 0x300) return null;

  const words = file.u32(start + 6);
  const end = words >= 9 ? Math.min(file.length, start + words * 2) : file.length;
  let left = 0;
  let top = 0;
  let bw = 0;
  let bh = 0;
  let scale = 0.75;

  if (placeable) {
    left = file.i16(6);
    top = file.i16(8);
    bw = file.i16(10) - left;
    bh = file.i16(12) - top;
    const inch = file.u16(14);
    if (inch) scale = 72 / inch;
  }

  // Ordinary WMFs have no physical frame. Use their initial logical window.
  if (!bw || !bh) {
    let mode = 1;
    let p = start + 18;
    while (p + 6 <= end) {
      const size = file.u32(p) * 2;
      const fn = file.u16(p + 4);
      if (size < 6 || p + size > end || !fn) break;
      if (fn === 0x0103 && size >= 8) mode = file.i16(p + 6);
      if (fn === 0x020b && size >= 10) {
        top = file.i16(p + 6);
        left = file.i16(p + 8);
      }
      if (fn === 0x020c && size >= 10) {
        bh = file.i16(p + 6);
        bw = file.i16(p + 8);
        if (bw && bh) break;
      }
      p += size;
    }
    if (!placeable) scale = mapUnit(mode) || 0.75;
  }

  if (!bw) bw = 640;
  if (!bh) bh = 480;
  return {
    emf: false,
    start: start + 18,
    end,
    left,
    top,
    bw,
    bh,
    w: Math.abs(bw) * scale,
    h: Math.abs(bh) * scale,
    px: scale,
    py: scale
  };
}

function mapUnit(mode) {
  switch (mode) {
    case 2: return 72 / 254;
    case 3: return 72 / 2540;
    case 4: return 72 / 100;
    case 5: return 72 / 1000;
    case 6: return 72 / 1440;
    default: return 0;
  }
}

function makeState(header) {
  return {
    mode: header.emf ? 1 : 8,
    wx: header.emf ? 0 : header.left,
    wy: header.emf ? 0 : header.top,
    ww: header.bw,
    wh: header.bh,
    vx: header.emf ? 0 : header.left,
    vy: header.emf ? 0 : header.top,
    vw: header.bw,
    vh: header.bh,
    world: IDENTITY,
    pen: pen(0, 0, 0),
    brush: brush(0, 0xffffff),
    font: defaultFont(),
    palette: [],
    textColor: '#000000',
    bkColor: '#ffffff',
    bkMode: 2,
    align: 0,
    odd: true,
    clockwise: false,
    cx: 0,
    cy: 0,
    dcPen: '#000000',
    dcBrush: '#ffffff'
  };
}

function pageMatrix(header, s) {
  const unit = mapUnit(s.mode);
  const px = header.w / Math.abs(header.bw);
  const py = header.h / Math.abs(header.bh);
  let ax = 1;
  let ay = 1;

  if (unit) {
    ax = unit / header.px;
    ay = -unit / header.py;
  } else if (s.mode === 7 || s.mode === 8) {
    ax = s.vw / s.ww;
    ay = s.vh / s.wh;
    if (s.mode === 7) {
      const scale = Math.min(Math.abs(ax * px), Math.abs(ay * py));
      ax = Math.sign(ax) * scale / px;
      ay = Math.sign(ay) * scale / py;
    }
  }

  const page = [
    ax * px, 0, 0, ay * py,
    (s.vx - header.left - s.wx * ax) * px,
    (s.vy - header.top - s.wy * ay) * py
  ];
  return multiply(page, s.world);
}

function createPicture(header) {
  const result = { w: header.w, h: header.h, items: [] };
  const objects = new Map();
  const saved = [];
  const budget = { pixels: MAX_PIXELS, points: MAX_POINTS, text: MAX_TEXT };
  let s = makeState(header);
  let m = pageMatrix(header, s);
  let nextSlot = 0;
  let path = null;
  let recording = false;
  let pathSize = 0;
  let figure = null;
  let pathCurrent = null;

  function update() {
    m = pageMatrix(header, s);
  }

  function point(x, y) {
    return transform(m, x, y);
  }

  function add(item) {
    if (result.items.length >= MAX_ITEMS) throw new RangeError();
    result.items.push(item);
  }

  function claimPoints(n) {
    if (n < 0 || n > budget.points) throw new RangeError();
    budget.points -= n;
  }

  function save() {
    if (saved.length >= 4096) throw new RangeError();
    saved.push({ ...s });
  }

  function restore(level) {
    const index = level < 0 ? saved.length + level : level - 1;
    if (index < 0 || index >= saved.length) return;
    s = saved[index];
    saved.length = index;
    update();
  }

  function put(object, index) {
    if (index === undefined) {
      while (objects.has(nextSlot)) nextSlot++;
      if (nextSlot >= 65536) throw new RangeError();
      index = nextSlot++;
    }
    if (objects.size >= 65536 && !objects.has(index)) throw new RangeError();
    objects.set(index, object);
  }

  function remove(index) {
    objects.delete(index);
    if (!header.emf && index < nextSlot) nextSlot = index;
  }

  function select(index) {
    const flag = header.emf ? 0x80000000 : 0x8000;
    const object = index & flag
      ? stock(index & 0x7fff, s)
      : objects.get(index);
    if (!object) return;
    if (object.type === 'palette') s.palette = object.colors;
    else if (object.type === 'pen' || object.type === 'brush' ||
             object.type === 'font') s[object.type] = object;
  }

  function extent(viewport, x, y) {
    if (!x || !y) return;
    if (viewport) {
      s.vw = x;
      s.vh = y;
    } else {
      s.ww = x;
      s.wh = y;
    }
    update();
  }

  function scaleExtent(viewport, xn, xd, yn, yd) {
    if (!xd || !yd) return;
    const w = viewport ? s.vw : s.ww;
    const h = viewport ? s.vh : s.wh;
    extent(viewport, w * xn / xd, h * yn / yd);
  }

  function origin(viewport, x, y, relative = false) {
    if (viewport) {
      s.vx = x + (relative ? s.vx : 0);
      s.vy = y + (relative ? s.vy : 0);
    } else {
      s.wx = x + (relative ? s.wx : 0);
      s.wy = y + (relative ? s.wy : 0);
    }
    update();
  }

  function setMode(mode) {
    if (mode < 1 || mode > 8) return;
    s.mode = mode;
    update();
  }

  function paint(d, fill, stroke, override) {
    if (!d) return;
    const item = { d };
    const fillColor = override === undefined
      ? s.brush.dc ? s.dcBrush : s.brush.color
      : override;
    const lineColor = s.pen.dc ? s.dcPen : s.pen.color;

    if (fill && fillColor) {
      item.fill = fillColor;
      if (s.odd) item.odd = true;
    }
    if (stroke && lineColor) {
      const scale = Math.hypot(m[0], m[1]);
      const pixel = header.w / Math.abs(header.bw);
      const width = s.pen.width ? s.pen.width * scale : pixel;
      item.line = lineColor;
      item.wide = Math.max(0.001, width);
      if (s.pen.dash?.length) {
        const unit = s.pen.geometric ? scale : item.wide;
        item.dash = s.pen.dash.map(n => Math.max(0.001, n * unit));
      }
    }
    if (item.fill || item.line) add(item);
  }

  function append(d) {
    if (!d) return;
    pathSize += d.length + 1;
    if (pathSize > MAX_PATH) throw new RangeError();
    path.push(d);
  }

  function emit(d, fill = false, stroke = true, override) {
    if (recording) {
      append(d);
      pathCurrent = null;
      figure = null;
    } else {
      paint(d, fill, stroke, override);
    }
  }

  function beginPath() {
    path = [];
    recording = true;
    pathSize = 0;
    figure = null;
    pathCurrent = null;
  }

  function discardPath() {
    path = null;
    recording = false;
    pathSize = 0;
    figure = null;
    pathCurrent = null;
  }

  function finishPath(fill, stroke) {
    if (path) paint(path.join(' '), fill, stroke);
    discardPath();
  }

  function samePoint(a, b) {
    return a && b && a[0] === b[0] && a[1] === b[1];
  }

  function ensureCurrent() {
    const current = point(s.cx, s.cy);
    if (!samePoint(pathCurrent, current)) {
      append(pointOp(current, 'm'));
      figure = current;
      pathCurrent = current;
    }
  }

  function move(x, y) {
    s.cx = x;
    s.cy = y;
    if (recording) {
      const p = point(x, y);
      append(pointOp(p, 'm'));
      pathCurrent = p;
      figure = p;
    }
  }

  function line(x, y) {
    const end = point(x, y);
    if (recording) {
      ensureCurrent();
      append(pointOp(end, 'l'));
      pathCurrent = end;
    } else {
      paint(pointOp(point(s.cx, s.cy), 'm') + ' ' + pointOp(end, 'l'), false, true);
    }
    s.cx = x;
    s.cy = y;
  }

  function closeFigure() {
    if (!recording || !path?.length) return;
    append('h');
    pathCurrent = figure;
  }

  function rectPath(left, top, right, bottom) {
    const a = point(left, top);
    const b = point(right, bottom);
    if (!m[1] && !m[2]) {
      return num(a[0]) + ' ' + num(a[1]) + ' ' +
        num(b[0] - a[0]) + ' ' + num(b[1] - a[1]) + ' re';
    }
    return [
      pointOp(a, 'm'),
      pointOp(point(right, top), 'l'),
      pointOp(b, 'l'),
      pointOp(point(left, bottom), 'l'),
      'h'
    ].join(' ');
  }

  function rectangle(left, top, right, bottom, rx = 0, ry = 0) {
    const l = Math.min(left, right);
    const r = Math.max(left, right);
    const t = Math.min(top, bottom);
    const b = Math.max(top, bottom);
    rx = Math.min(Math.abs(rx), (r - l) / 2);
    ry = Math.min(Math.abs(ry), (b - t) / 2);
    if (!rx || !ry) {
      emit(rectPath(left, top, right, bottom), true);
      return;
    }

    const k = 0.5522847498307936;
    const x = rx * k;
    const y = ry * k;
    const d = [
      pointOp(point(l + rx, t), 'm'),
      pointOp(point(r - rx, t), 'l'),
      curveOp(point(r - rx + x, t), point(r, t + ry - y), point(r, t + ry)),
      pointOp(point(r, b - ry), 'l'),
      curveOp(point(r, b - ry + y), point(r - rx + x, b), point(r - rx, b)),
      pointOp(point(l + rx, b), 'l'),
      curveOp(point(l + rx - x, b), point(l, b - ry + y), point(l, b - ry)),
      pointOp(point(l, t + ry), 'l'),
      curveOp(point(l, t + ry - y), point(l + rx - x, t), point(l + rx, t)),
      'h'
    ];
    emit(d.join(' '), true);
  }

  // Cubic segments also work for ellipses under a world transform.
  function arcParts(cx, cy, rx, ry, start, sweep) {
    const count = Math.max(1, Math.ceil(Math.abs(sweep) / (PI / 2)));
    if (count > 4096) throw new RangeError();
    const step = sweep / count;
    const d = [];

    for (let i = 0; i < count; i++) {
      const a = start + step * i;
      const b = a + step;
      const k = 4 / 3 * Math.tan(step / 4);
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const cb = Math.cos(b);
      const sb = Math.sin(b);
      d.push(curveOp(
        point(cx + rx * (ca - k * sa), cy + ry * (sa + k * ca)),
        point(cx + rx * (cb + k * sb), cy + ry * (sb - k * cb)),
        point(cx + rx * cb, cy + ry * sb)
      ));
    }
    return d;
  }

  function arc(kind, l, t, r, b, x1, y1, x2, y2) {
    const cx = (l + r) / 2;
    const cy = (t + b) / 2;
    const rx = Math.abs(r - l) / 2;
    const ry = Math.abs(b - t) / 2;
    if (!rx || !ry) return;

    let start = 0;
    let sweep = TAU;
    if (kind !== 'ellipse') {
      start = Math.atan2((y1 - cy) / ry, (x1 - cx) / rx);
      const end = Math.atan2((y2 - cy) / ry, (x2 - cx) / rx);
      sweep = end - start;
      if (s.clockwise) {
        if (sweep <= 0) sweep += TAU;
      } else if (sweep >= 0) {
        sweep -= TAU;
      }
    }

    const first = point(cx + rx * Math.cos(start), cy + ry * Math.sin(start));
    const d = [];
    if (kind === 'arcto') {
      if (recording) ensureCurrent();
      else d.push(pointOp(point(s.cx, s.cy), 'm'));
      d.push(pointOp(first, 'l'));
    } else if (kind === 'pie') {
      d.push(pointOp(point(cx, cy), 'm'), pointOp(first, 'l'));
    } else {
      d.push(pointOp(first, 'm'));
    }

    d.push(...arcParts(cx, cy, rx, ry, start, sweep));
    const closed = kind === 'ellipse' || kind === 'pie' || kind === 'chord';
    if (closed) d.push('h');

    if (kind === 'arcto') {
      s.cx = cx + rx * Math.cos(start + sweep);
      s.cy = cy + ry * Math.sin(start + sweep);
      if (recording) {
        append(d.join(' '));
        pathCurrent = point(s.cx, s.cy);
        return;
      }
    }
    emit(d.join(' '), closed);
  }

  function poly(points, closed, bezier = false, to = false) {
    if (!points.length) return;
    const d = [];
    let i = 0;

    if (to) {
      if (recording) ensureCurrent();
      else d.push(pointOp(point(s.cx, s.cy), 'm'));
    } else {
      d.push(pointOp(point(...points[0]), 'm'));
      i++;
    }

    if (bezier) {
      for (; i + 2 < points.length; i += 3) {
        d.push(curveOp(point(...points[i]), point(...points[i + 1]), point(...points[i + 2])));
      }
    } else {
      for (; i < points.length; i++) d.push(pointOp(point(...points[i]), 'l'));
    }

    if (closed) d.push('h');
    if (to && i) {
      [s.cx, s.cy] = points[i - 1];
      if (recording) {
        append(d.join(' '));
        pathCurrent = point(s.cx, s.cy);
        return;
      }
    }
    emit(d.join(' '), closed);
  }

  function pointsAt(r, offset, count, small) {
    const stride = small ? 4 : 8;
    r.check(offset, count * stride);
    claimPoints(count);
    const points = [];
    for (let i = 0; i < count; i++, offset += stride) {
      points.push(small
        ? [r.i16(offset), r.i16(offset + 2)]
        : [r.i32(offset), r.i32(offset + 4)]);
    }
    return points;
  }

  function multiPoly(r, countsAt, count, pointsOffset, small, closed, wordCounts) {
    const step = wordCounts ? 2 : 4;
    r.check(countsAt, count * step);
    if (count > MAX_POINTS) throw new RangeError();
    const d = [];

    for (let i = 0; i < count; i++) {
      const p = countsAt + i * step;
      const n = wordCounts ? r.u16(p) : r.u32(p);
      const points = pointsAt(r, pointsOffset, n, small);
      pointsOffset += n * (small ? 4 : 8);
      if (!n) continue;
      d.push(pointOp(point(...points[0]), 'm'));
      for (let j = 1; j < n; j++) d.push(pointOp(point(...points[j]), 'l'));
      if (closed) d.push('h');
    }
    emit(d.join(' '), closed);
  }

  function polyDraw(r, small) {
    const count = r.u32(16);
    const points = pointsAt(r, 20, count, small);
    const types = r.bytes(20 + count * (small ? 4 : 8), count);
    const d = [];
    let start = null;
    let active = false;

    for (let i = 0; i < count; i++) {
      const type = types[i] & 6;
      let close = types[i] & 1;

      if (type === 6) {
        [s.cx, s.cy] = points[i];
        start = points[i];
        d.push(pointOp(point(s.cx, s.cy), 'm'));
        active = true;
      } else if (type === 2 || type === 4) {
        if (!active) {
          start = [s.cx, s.cy];
          if (recording && !d.length) ensureCurrent();
          else d.push(pointOp(point(s.cx, s.cy), 'm'));
          active = true;
        }
        if (type === 4) {
          if (i + 2 >= count || (types[i + 1] & 6) !== 4 ||
              (types[i + 2] & 6) !== 4) break;
          d.push(curveOp(point(...points[i]), point(...points[i + 1]), point(...points[i + 2])));
          i += 2;
          close = types[i] & 1;
        } else {
          d.push(pointOp(point(...points[i]), 'l'));
        }
        [s.cx, s.cy] = points[i];
      }

      if (close && start) {
        d.push('h');
        [s.cx, s.cy] = start;
        active = false;
      }
    }

    if (recording) {
      append(d.join(' '));
      pathCurrent = point(s.cx, s.cy);
      figure = start ? point(...start) : null;
    } else {
      paint(d.join(' '), false, true);
    }
  }

  function textOut(x, y, bytes, wide, options, rect, advances) {
    if (bytes.length > budget.text) throw new RangeError();
    budget.text -= bytes.length;
    const font = s.font;
    const text = decodeText(bytes, font, wide).replace(/\0+$/, '');
    const updateCP = !!(s.align & 1);
    if (updateCP) {
      x = s.cx;
      y = s.cy;
    }

    if ((options & 2) && rect) {
      paint(rectPath(...rect), true, false, s.bkColor);
    }
    if (!text) return;

    const a = font.angle;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    const ux = m[0] * cos - m[2] * sin;
    const uy = m[1] * cos - m[3] * sin;
    const vx = m[0] * sin + m[2] * cos;
    const vy = m[1] * sin + m[3] * cos;
    const scaleX = Math.hypot(ux, uy);
    const scaleY = Math.hypot(vx, vy);
    if (!scaleX || !scaleY) return;

    const em = font.height < 0 ? -font.height : (font.height || 12) * 0.82;
    const size = em * scaleY;
    const turn = Math.atan2(uy, ux);
    let dx = 0;
    let dy = 0;

    if (advances) {
      dx = advances[0];
      dy = advances[1];
    } else {
      // The file has no glyph metrics. Estimate only for positioning.
      const average = Math.abs(font.width) || em * 0.52;
      for (const ch of text) {
        if (ch === ' ') dx += average * 0.55;
        else if (/[ilI.,'!:;]/.test(ch)) dx += average * 0.55;
        else if (/[MW@]/.test(ch)) dx += average * 1.5;
        else dx += average;
      }
    }

    const horizontal = s.align & 6;
    const vertical = s.align & 24;
    const shift = horizontal === 6 ? 0.5 : horizontal === 2 ? 1 : 0;
    const baseline = vertical === 24 ? 0 : vertical === 8 ? -em * 0.2 : em * 0.8;
    const ref = point(x, y);
    const px = ref[0] - shift * (ux * dx + vx * dy) + vx * baseline;
    const py = ref[1] - shift * (uy * dx + vy * dy) + vy * baseline;
    const family = /^(?:mt )?symbol$/i.test(font.family) ? 'Cambria Math' : font.family;

    if (s.bkMode === 2 && !(options & 2) && dx) {
      const left = px - vx * em * 0.8;
      const top = py - vy * em * 0.8;
      const back = [
        pointOp([left, top], 'm'),
        pointOp([left + ux * dx, top + uy * dx], 'l'),
        pointOp([left + ux * dx + vx * em, top + uy * dx + vy * em], 'l'),
        pointOp([left + vx * em, top + vy * em], 'l'),
        'h'
      ];
      paint(back.join(' '), true, false, s.bkColor);
    }

    const item = {
      text,
      x: px,
      y: py,
      size,
      family,
      bold: font.bold,
      italic: font.italic,
      color: s.textColor
    };
    if (advances) item.wide = dx * scaleX;
    if (Math.abs(turn) > 1e-10) item.turn = turn;
    add(item);

    if (updateCP) {
      s.cx = x + cos * dx + sin * dy;
      s.cy = y - sin * dx + cos * dy;
    }
  }

  function readAdvances(r, offset, count, word, paired) {
    const step = word ? 2 : 4;
    const stride = paired ? step * 2 : step;
    if (offset < 0 || offset + count * stride > r.length) return null;
    let x = 0;
    let y = 0;
    for (let i = 0; i < count; i++, offset += stride) {
      x += word ? r.i16(offset) : r.i32(offset);
      if (paired) y += word ? r.i16(offset + step) : r.i32(offset + step);
    }
    return [x, y];
  }

  function wmfText(r, extended) {
    if (!extended) {
      const n = r.u16(0);
      const p = 2 + ((n + 1) & ~1);
      textOut(r.i16(p + 2), r.i16(p), r.bytes(2, n), false, 0, null, null);
      return;
    }

    const n = r.u16(4);
    const options = r.u16(6);
    const rect = options & 6
      ? [r.i16(8), r.i16(10), r.i16(12), r.i16(14)]
      : null;
    const start = rect ? 16 : 8;
    const dx = start + ((n + 1) & ~1);
    const advances = readAdvances(r, dx, n, true, !!(options & 0x2000));
    textOut(r.i16(2), r.i16(0), r.bytes(start, n), false, options, rect, advances);
  }

  function emfText(r, wide, offset = 28) {
    const n = r.u32(offset + 8);
    const start = r.u32(offset + 12) - 8;
    const options = r.u32(offset + 16);
    const rect = [
      r.i32(offset + 20), r.i32(offset + 24),
      r.i32(offset + 28), r.i32(offset + 32)
    ];
    const dx = r.u32(offset + 36);
    if (n > MAX_TEXT) throw new RangeError();
    const advances = dx ? readAdvances(r, dx - 8, n, false, !!(options & 0x2000)) : null;
    const bytes = n ? r.bytes(start, n * (wide ? 2 : 1)) : new Uint8Array(0);
    textOut(r.i32(offset), r.i32(offset + 4), bytes, wide, options, rect, advances);
  }

  function bitmap(info, bits, usage, x, y, w, h, sx, sy, sw, sh) {
    if (!w || !h) return;
    const image = readDib(info, bits, usage, s.palette, budget);
    if (!image) return;
    const a = point(x, y);
    const b = point(x + w, y + h);
    const topDown = info.u32(0) !== 12 && info.i32(8) < 0;

    // Bottom-up DIB source coordinates start at the lower edge.
    if (!topDown && sh > 0) sy = image.height - sy - sh;
    const cropped = cropDib(image, sx, sy, sw, sh, b[0] < a[0], b[1] < a[1]);
    if (!cropped) return;
    add({
      bitmap: cropped,
      x: Math.min(a[0], b[0]),
      y: Math.min(a[1], b[1]),
      w: Math.abs(b[0] - a[0]),
      h: Math.abs(b[1] - a[1])
    });
  }

  function wmfBitmap(r, fn) {
    if (fn === 0x0d33) {
      const scans = r.u16(2);
      const start = r.u16(4);
      const h = r.i16(10);
      const w = r.i16(12);
      bitmap(r.part(18), null, r.u16(0), r.i16(16), r.i16(14),
        w, scans || h, r.i16(8), r.i16(6) + start, w, scans || h);
      return;
    }
    const stretch = fn === 0x0f43;
    const p = stretch ? 6 : 4;
    if (r.length <= p + 16) return;
    bitmap(r.part(p + 16), null, stretch ? r.u16(4) : 0,
      r.i16(p + 14), r.i16(p + 12), r.i16(p + 10), r.i16(p + 8),
      r.i16(p + 6), r.i16(p + 4), r.i16(p + 2), r.i16(p));
  }

  function emfBitmap(r, type) {
    const blt = type === 76 || type === 77;
    const p = blt ? 76 : 40;
    const infoOffset = r.u32(p);
    const infoSize = r.u32(p + 4);
    const bitsOffset = r.u32(p + 8);
    const bitsSize = r.u32(p + 12);
    if (!infoOffset || !infoSize || !bitsOffset || !bitsSize) return;

    const info = r.part(infoOffset - 8, infoSize);
    const bits = r.part(bitsOffset - 8, bitsSize);
    const x = r.i32(16);
    const y = r.i32(20);
    let w;
    let h;
    let sx;
    let sy;
    let sw;
    let sh;
    let usage;

    if (blt) {
      w = r.i32(24);
      h = r.i32(28);
      sx = r.i32(36);
      sy = r.i32(40);
      usage = r.u32(72);
      sw = type === 77 ? r.i32(92) : w;
      sh = type === 77 ? r.i32(96) : h;
    } else {
      sx = r.i32(24);
      sy = r.i32(28);
      sw = r.i32(32);
      sh = r.i32(36);
      usage = r.u32(56);
      if (type === 81) {
        w = r.i32(64);
        h = r.i32(68);
      } else {
        sy += r.u32(60);
        const scans = r.u32(64);
        if (scans) sh = scans;
        w = sw;
        h = sh;
      }
    }
    bitmap(info, bits, usage, x, y, w, h, sx, sy, sw, sh);
  }

  function patBlt(rop, x, y, w, h) {
    let fill;
    if (rop === 0x00000042) fill = '#000000';
    else if (rop === 0x00ff0062) fill = '#ffffff';
    else if (rop !== 0x00f00021 && rop !== 0x005a0049) return;
    paint(rectPath(x, y, x + w, y + h), true, false, fill);
  }

  function wmf(fn, r) {
    switch (fn) {
      case 0x001e: save(); break;
      case 0x0127: restore(r.i16(0)); break;
      case 0x0102: s.bkMode = r.u16(0); break;
      case 0x0103: setMode(r.i16(0)); break;
      case 0x0104: break;
      case 0x0106: s.odd = r.u16(0) === 1; break;
      case 0x012e: s.align = r.u16(0); break;
      case 0x0201: s.bkColor = color(r.u32(0)); break;
      case 0x0209: s.textColor = color(r.u32(0)); break;
      case 0x020b: origin(false, r.i16(2), r.i16(0)); break;
      case 0x020c: extent(false, r.i16(2), r.i16(0)); break;
      case 0x020d: origin(true, r.i16(2), r.i16(0)); break;
      case 0x020e: extent(true, r.i16(2), r.i16(0)); break;
      case 0x020f: origin(false, r.i16(2), r.i16(0), true); break;
      case 0x0211: origin(true, r.i16(2), r.i16(0), true); break;
      case 0x0410:
      case 0x0412:
        scaleExtent(fn === 0x0412, r.i16(6), r.i16(4), r.i16(2), r.i16(0));
        break;
      case 0x02fa: put(pen(r.u16(0), r.i16(2), r.u32(6))); break;
      case 0x02fb: put(readFont(r, false)); break;
      case 0x02fc: put(brush(r.u16(0), r.u32(2))); break;
      case 0x00f7: put(readPalette(r)); break;
      case 0x06ff: put({ type: 'region' }); break;
      case 0x0142:
      case 0x01f9:
        // Unsupported patterns still occupy an object slot.
        put({ type: 'brush', color: null });
        break;
      case 0x012d: select(r.u16(0)); break;
      case 0x0234: select(r.u16(r.length >= 4 ? 2 : 0)); break;
      case 0x01f0: remove(r.u16(0)); break;
      case 0x0214: move(r.i16(2), r.i16(0)); break;
      case 0x0213: line(r.i16(2), r.i16(0)); break;
      case 0x0324:
      case 0x0325:
        poly(pointsAt(r, 2, r.u16(0), true), fn === 0x0324);
        break;
      case 0x0538: {
        const count = r.u16(0);
        multiPoly(r, 2, count, 2 + count * 2, true, true, true);
        break;
      }
      case 0x041b:
        rectangle(r.i16(6), r.i16(4), r.i16(2), r.i16(0));
        break;
      case 0x061c:
        rectangle(r.i16(10), r.i16(8), r.i16(6), r.i16(4),
          r.i16(2) / 2, r.i16(0) / 2);
        break;
      case 0x0418:
        arc('ellipse', r.i16(6), r.i16(4), r.i16(2), r.i16(0));
        break;
      case 0x0817:
      case 0x081a:
      case 0x0830:
        arc(fn === 0x0817 ? 'arc' : fn === 0x081a ? 'pie' : 'chord',
          r.i16(14), r.i16(12), r.i16(10), r.i16(8),
          r.i16(6), r.i16(4), r.i16(2), r.i16(0));
        break;
      case 0x061d:
        patBlt(r.u32(0), r.i16(10), r.i16(8), r.i16(6), r.i16(4));
        break;
      case 0x0521: wmfText(r, false); break;
      case 0x0a32: wmfText(r, true); break;
      case 0x0f43:
      case 0x0b41:
      case 0x0d33:
        wmfBitmap(r, fn);
        break;
      case 0x0626: break;
    }
  }

  function emf(type, r) {
    switch (type) {
      case 2:
      case 3:
      case 4:
      case 5:
      case 6:
      case 85:
      case 86:
      case 87:
      case 88:
      case 89: {
        const small = type >= 85;
        const kind = small ? type - 83 : type;
        poly(pointsAt(r, 20, r.u32(16), small),
          kind === 3, kind === 2 || kind === 5, kind === 5 || kind === 6);
        break;
      }
      case 7:
      case 8:
      case 90:
      case 91: {
        const count = r.u32(16);
        multiPoly(r, 24, count, 24 + count * 4, type >= 90,
          type === 8 || type === 91, false);
        break;
      }
      case 9: extent(false, r.i32(0), r.i32(4)); break;
      case 10: origin(false, r.i32(0), r.i32(4)); break;
      case 11: extent(true, r.i32(0), r.i32(4)); break;
      case 12: origin(true, r.i32(0), r.i32(4)); break;
      case 15: {
        const x = r.i32(0);
        const y = r.i32(4);
        paint(rectPath(x, y, x + 1, y + 1), true, false, color(r.u32(8)));
        break;
      }
      case 17: setMode(r.i32(0)); break;
      case 18: s.bkMode = r.u32(0); break;
      case 19: s.odd = r.u32(0) === 1; break;
      case 20: break;
      case 22: s.align = r.u32(0); break;
      case 24: s.textColor = color(r.u32(0)); break;
      case 25: s.bkColor = color(r.u32(0)); break;
      case 27: move(r.i32(0), r.i32(4)); break;
      case 30: break;
      case 31:
      case 32:
        scaleExtent(type === 31, r.i32(0), r.i32(4), r.i32(8), r.i32(12));
        break;
      case 33: save(); break;
      case 34: restore(r.i32(0)); break;
      case 35:
        s.world = matrix(r, 0);
        update();
        break;
      case 36: {
        const mode = r.u32(24);
        if (mode === 1) s.world = IDENTITY;
        else if (mode === 2) s.world = multiply(s.world, matrix(r, 0));
        else if (mode === 3) s.world = multiply(matrix(r, 0), s.world);
        else if (mode === 4) s.world = matrix(r, 0);
        update();
        break;
      }
      case 37: select(r.u32(0)); break;
      case 38: put(pen(r.u32(4), r.i32(8), r.u32(16)), r.u32(0)); break;
      case 39: put(brush(r.u32(4), r.u32(8)), r.u32(0)); break;
      case 40: remove(r.u32(0)); break;
      case 41: {
        const x = r.i32(0);
        const y = r.i32(4);
        const radius = r.u32(8);
        const start = -r.f32(12) * PI / 180;
        const sweep = -r.f32(16) * PI / 180;
        const first = point(x + radius * Math.cos(start), y + radius * Math.sin(start));
        const d = [];
        if (recording) ensureCurrent();
        else d.push(pointOp(point(s.cx, s.cy), 'm'));
        d.push(pointOp(first, 'l'), ...arcParts(x, y, radius, radius, start, sweep));
        s.cx = x + radius * Math.cos(start + sweep);
        s.cy = y + radius * Math.sin(start + sweep);
        if (recording) {
          append(d.join(' '));
          pathCurrent = point(s.cx, s.cy);
        } else {
          paint(d.join(' '), false, true);
        }
        break;
      }
      case 42:
        arc('ellipse', r.i32(0), r.i32(4), r.i32(8), r.i32(12));
        break;
      case 43:
        rectangle(r.i32(0), r.i32(4), r.i32(8), r.i32(12));
        break;
      case 44:
        rectangle(r.i32(0), r.i32(4), r.i32(8), r.i32(12),
          r.i32(16) / 2, r.i32(20) / 2);
        break;
      case 45:
      case 46:
      case 47:
      case 55:
        arc(type === 45 ? 'arc' : type === 46 ? 'chord' : type === 47 ? 'pie' : 'arcto',
          r.i32(0), r.i32(4), r.i32(8), r.i32(12),
          r.i32(16), r.i32(20), r.i32(24), r.i32(28));
        break;
      case 48: select(r.u32(0)); break;
      case 49: put(readPalette(r.part(4)), r.u32(0)); break;
      case 54: line(r.i32(0), r.i32(4)); break;
      case 56:
      case 92:
        polyDraw(r, type === 92);
        break;
      case 57: s.clockwise = r.u32(0) === 2; break;
      case 59: beginPath(); break;
      case 60: recording = false; break;
      case 61: closeFigure(); break;
      case 62: finishPath(true, false); break;
      case 63: finishPath(true, true); break;
      case 64: finishPath(false, true); break;
      case 67:
      case 68:
        discardPath();
        break;
      case 76:
      case 77:
        if (!r.u32(76)) {
          patBlt(r.u32(32), r.i32(16), r.i32(20), r.i32(24), r.i32(28));
        } else {
          emfBitmap(r, type);
        }
        break;
      case 80:
      case 81:
        emfBitmap(r, type);
        break;
      case 82: put(readFont(r.part(4), true), r.u32(0)); break;
      case 83:
      case 84:
        emfText(r, type === 84);
        break;
      case 93:
      case 94:
        put({ type: 'brush', color: null }, r.u32(0));
        break;
      case 95: {
        const count = r.u32(40);
        if (count > 65536) throw new RangeError();
        r.check(44, count * 4);
        const dash = [];
        for (let i = 0; i < count; i++) dash.push(r.u32(44 + i * 4));
        const object = pen(r.u32(20), r.u32(24), r.u32(32), dash);
        if (r.u32(28) === 1) object.color = null;
        put(object, r.u32(0));
        break;
      }
      case 96:
      case 97: {
        const count = r.u32(28);
        r.check(32, count * 40);
        for (let i = 0; i < count; i++) emfText(r, type === 97, 32 + i * 40);
        break;
      }
    }
  }

  // EMF+ is a fallback. Never mix its drawing with the plain EMF stream.
  function plus(comments) {
    const table = new Map();
    const states = new Map();
    let world = IDENTITY;
    let page = 1;
    const base = [
      header.w / header.bw, 0, 0, header.h / header.bh,
      -header.left * header.w / header.bw,
      -header.top * header.h / header.bh
    ];

    s = makeState(header);
    s.bkMode = 1;
    discardPath();

    function updatePlus() {
      m = multiply(base, multiply([page, 0, 0, page, 0, 0], world));
    }

    function plusColor(r, p, flags) {
      const value = r.u32(p);
      if (flags & 0x8000) return value >>> 24 ? argb(value) : null;
      return table.get(value)?.color || null;
    }

    function plusRect(r, p, small) {
      const step = small ? 2 : 4;
      const read = q => small ? r.i16(q) : r.f32(q);
      const x = read(p);
      const y = read(p + step);
      return [x, y, x + read(p + step * 2), y + read(p + step * 3)];
    }

    function plusPoints(r, p, count, flags) {
      if (flags & 0x0800) return null;
      const small = !!(flags & 0x4000);
      const stride = small ? 4 : 8;
      r.check(p, count * stride);
      claimPoints(count);
      const points = [];
      for (let i = 0; i < count; i++, p += stride) {
        points.push(small
          ? [r.i16(p), r.i16(p + 2)]
          : [r.f32(p), r.f32(p + 4)]);
      }
      return points;
    }

    function plusPath(r) {
      const count = r.u32(4);
      const flags = r.u16(8);
      if (flags & 0x1800) return null;
      const points = plusPoints(r, 12, count, flags);
      if (!points) return null;
      const types = r.bytes(12 + count * (flags & 0x4000 ? 4 : 8), count);
      return { type: 'path', points, types };
    }

    function drawPlusPath(object, fill) {
      if (object?.type !== 'path') return;
      const { points, types } = object;
      claimPoints(points.length);
      const d = [];
      for (let i = 0; i < points.length; i++) {
        const kind = types[i] & 7;
        if (kind === 0) d.push(pointOp(point(...points[i]), 'm'));
        else if (kind === 1) d.push(pointOp(point(...points[i]), 'l'));
        else if (kind === 3 && i + 2 < points.length) {
          d.push(curveOp(point(...points[i]), point(...points[i + 1]), point(...points[i + 2])));
          i += 2;
        }
        if (types[i] & 0x80) d.push('h');
      }
      paint(d.join(' '), fill, !fill);
    }

    function plusObject(r, flags) {
      if (flags & 0x8000) return;
      const id = flags & 255;
      const kind = (flags >>> 8) & 127;
      let object = null;

      if (kind === 1 && r.u32(4) === 0) {
        const value = r.u32(8);
        object = { type: 'brush', color: value >>> 24 ? argb(value) : null };
      } else if (kind === 2) {
        const dataFlags = r.u32(8);
        const width = Math.abs(r.f32(16));
        let p = 20;
        if (dataFlags & 1) p += 24;
        for (const bit of [2, 4, 8, 16, 32, 64, 128]) {
          if (dataFlags & bit) p += 4;
        }
        let dash;
        if (dataFlags & 0x100) {
          const count = r.u32(p);
          p += 4;
          if (count > 65536) throw new RangeError();
          r.check(p, count * 4);
          dash = [];
          for (let i = 0; i < count; i++, p += 4) dash.push(r.f32(p));
        }
        if (dataFlags & 0x200) p += 4;
        if (dataFlags & 0x400) p += 4 + r.u32(p) * 4;
        if (dataFlags & 0x800) p += 4 + r.u32(p);
        if (dataFlags & 0x1000) p += 4 + r.u32(p);
        if (p + 12 <= r.length && r.u32(p + 4) === 0) {
          const value = r.u32(p + 8);
          object = {
            type: 'pen',
            width,
            dash,
            color: value >>> 24 ? argb(value) : null
          };
        }
      } else if (kind === 3) {
        object = plusPath(r);
      } else if (kind === 6) {
        const n = r.u32(20);
        if (n > MAX_TEXT) throw new RangeError();
        const style = r.u32(12);
        object = {
          ...defaultFont(fontName(r.bytes(24, n * 2), true)),
          height: -Math.abs(r.f32(4)),
          bold: !!(style & 1),
          italic: !!(style & 2)
        };
      }
      if (object) table.set(id, object);
      else table.delete(id);
    }

    function plusRecord(type, flags, r) {
      const id = flags & 255;
      const small = !!(flags & 0x4000);
      const selected = table.get(id);
      s.pen = selected?.type === 'pen' ? selected : pen(5, 0, 0);
      s.brush = brush(1, 0);

      switch (type) {
        case 0x4008: plusObject(r, flags); break;
        case 0x4009: {
          const value = r.u32(0);
          if (value >>> 24) {
            add({ d: '0 0 ' + num(header.w) + ' ' + num(header.h) + ' re', fill: argb(value) });
          }
          break;
        }
        case 0x400a:
        case 0x400b: {
          const fill = type === 0x400a;
          const p = fill ? 4 : 0;
          const count = r.u32(p);
          const stride = small ? 8 : 16;
          r.check(p + 4, count * stride);
          if (count > MAX_ITEMS) throw new RangeError();
          const value = fill ? plusColor(r, 0, flags) : null;
          for (let i = 0; i < count; i++) {
            const rect = plusRect(r, p + 4 + i * stride, small);
            paint(rectPath(...rect), fill, !fill, value);
          }
          break;
        }
        case 0x400c:
        case 0x400d:
        case 0x4019: {
          const fill = type === 0x400c;
          const p = fill ? 4 : 0;
          const points = plusPoints(r, p + 4, r.u32(p), flags);
          if (!points) break;
          if (fill) {
            s.brush = { type: 'brush', color: plusColor(r, 0, flags) };
            s.pen = pen(5, 0, 0);
          }
          poly(points, fill || !!(flags & 0x2000), type === 0x4019);
          break;
        }
        case 0x400e:
        case 0x400f: {
          const fill = type === 0x400e;
          if (fill) {
            s.brush = { type: 'brush', color: plusColor(r, 0, flags) };
            s.pen = pen(5, 0, 0);
          }
          arc('ellipse', ...plusRect(r, fill ? 4 : 0, small));
          break;
        }
        case 0x4010:
        case 0x4011:
        case 0x4012: {
          const fill = type === 0x4010;
          const p = fill ? 4 : 0;
          const start = r.f32(p) * PI / 180;
          const sweep = r.f32(p + 4) * PI / 180;
          const [l, t, right, b] = plusRect(r, p + 8, small);
          const cx = (l + right) / 2;
          const cy = (t + b) / 2;
          const rx = (right - l) / 2;
          const ry = (b - t) / 2;
          const first = point(cx + rx * Math.cos(start), cy + ry * Math.sin(start));
          const pie = type !== 0x4012;
          const d = pie
            ? [pointOp(point(cx, cy), 'm'), pointOp(first, 'l')]
            : [pointOp(first, 'm')];
          d.push(...arcParts(cx, cy, rx, ry, start, sweep));
          if (pie) d.push('h');
          paint(d.join(' '), fill, !fill, fill ? plusColor(r, 0, flags) : null);
          break;
        }
        case 0x4014:
          s.brush = { type: 'brush', color: plusColor(r, 0, flags) };
          drawPlusPath(selected, true);
          break;
        case 0x4015:
          s.pen = table.get(r.u32(0)) || pen(5, 0, 0);
          drawPlusPath(selected, false);
          break;
        case 0x401c: {
          if (selected?.type !== 'font') break;
          const n = r.u32(8);
          if (n > MAX_TEXT) throw new RangeError();
          const value = plusColor(r, 0, flags);
          if (!value) break;
          s.font = selected;
          s.textColor = value;
          s.align = 0;
          textOut(r.f32(12), r.f32(16), r.bytes(28, n * 2), true, 0, null, null);
          break;
        }
        case 0x4025:
          if (states.size >= 4096) throw new RangeError();
          states.set(r.u32(0), { world, page });
          break;
        case 0x4026: {
          const state = states.get(r.u32(0));
          if (state) {
            world = state.world;
            page = state.page;
            updatePlus();
          }
          break;
        }
        case 0x402a:
          world = matrix(r, 0);
          updatePlus();
          break;
        case 0x402b:
          world = IDENTITY;
          updatePlus();
          break;
        case 0x402c:
        case 0x402d:
        case 0x402e:
        case 0x402f: {
          let next;
          if (type === 0x402c) next = matrix(r, 0);
          else if (type === 0x402d) next = [1, 0, 0, 1, r.f32(0), r.f32(4)];
          else if (type === 0x402e) next = [r.f32(0), 0, 0, r.f32(4), 0, 0];
          else {
            const angle = r.f32(0) * PI / 180;
            next = [Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), 0, 0];
          }
          world = flags & 0x2000 ? multiply(next, world) : multiply(world, next);
          updatePlus();
          break;
        }
        case 0x4030: {
          const unit = flags & 255;
          const units = [1, 1, 1, 1 / header.px, 72 / header.px,
            72 / (300 * header.px), 72 / (25.4 * header.px)];
          page = r.f32(0) * (units[unit] || 1);
          updatePlus();
          break;
        }
      }
    }

    updatePlus();
    for (const comment of comments) {
      let p = 0;
      while (p + 12 <= comment.length && result.items.length < MAX_ITEMS) {
        const type = comment.u16(p);
        const flags = comment.u16(p + 2);
        const length = comment.u32(p + 4);
        const dataSize = comment.u32(p + 8);
        if (length < 12 || length > comment.length - p || dataSize > length - 12) break;
        plusRecord(type, flags, comment.part(p + 12, dataSize));
        p += length;
      }
    }
  }

  return { result, wmf, emf, plus };
}

export function readMetafile(arrayBuffer) {
  let picture;
  try {
    const file = new Reader(arrayBuffer);
    const header = headerOf(file);
    if (!header) return null;
    picture = createPicture(header);
    const comments = [];
    let p = header.start;

    if (header.emf) {
      while (p + 8 <= header.end && picture.result.items.length < MAX_ITEMS) {
        const type = file.u32(p);
        const length = file.u32(p + 4);
        if (length < 8 || length > header.end - p || (length & 3)) break;
        if (type === 14) break;
        const record = file.part(p + 8, length - 8);

        if (type === 70) {
          if (record.length >= 8 && record.u32(4) === 0x2b464d45) {
            const size = record.u32(0);
            if (size >= 4 && size <= record.length - 4 && comments.length < MAX_ITEMS) {
              comments.push(record.part(8, size - 4));
            }
          }
        } else {
          picture.emf(type, record);
        }
        p += length;
      }

      if (!picture.result.items.length && comments.length) picture.plus(comments);
    } else {
      while (p + 6 <= header.end && picture.result.items.length < MAX_ITEMS) {
        const length = file.u32(p) * 2;
        const fn = file.u16(p + 4);
        if (length < 6 || length > header.end - p || !fn) break;
        picture.wmf(fn, file.part(p + 6, length - 6));
        p += length;
      }
    }
  } catch {
    // Keep complete drawing operations before a damaged record.
  }
  return picture?.result || null;
}
