// Adds drawings to the pages of a PDF, and new pages at its end, by an incremental update: the old bytes stay as they are.
export class Unsupported extends Error {}

const MAX_DEPTH = 128;
const MAX_OBJECTS = 4000000;
const MAX_DECODED = 512 * 1024 * 1024;
const MAX_TOKENS = 16000000;
const MAX_STACK = 100000;
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const dict = (...sources) => Object.assign(Object.create(null), ...sources);
const integer = Number.isSafeInteger;

function fail(message) {
  throw new Unsupported(message);
}

class Encrypted extends Unsupported { name = 'Encrypted'; }

function checkEncryption(d) {
  if (d && d.Encrypt != null) {
    throw new Encrypted("Encrypted PDF");
  }
}

class Ref {
  constructor(n, g = 0) {
    this.n = n;
    this.g = g;
  }
  get num() { return this.n; }
  get gen() { return this.g; }
}

class PdfString {
  constructor(raw) {
    this.raw = raw;
  }
}

class PdfStream {
  constructor(dict, data) {
    this.dict = dict;
    this.data = data;
  }
}

const isDict = v =>
  v !== null && typeof v === "object" &&
  !Array.isArray(v) && !(v instanceof Ref) &&
  !(v instanceof PdfString) && !(v instanceof PdfStream) &&
  !(v instanceof Uint8Array);

const white = c =>
  c === 0 || c === 9 || c === 10 || c === 12 || c === 13 || c === 32;

const digit = c => c >= 48 && c <= 57;

const delimiter = c =>
  c === undefined || white(c) || c === 40 || c === 41 ||
  c === 60 || c === 62 || c === 91 || c === 93 ||
  c === 123 || c === 125 || c === 47 || c === 37;

function hexDigit(c) {
  if (c >= 48 && c <= 57) return c - 48;
  if (c >= 65 && c <= 70) return c - 55;
  if (c >= 97 && c <= 102) return c - 87;
  return -1;
}

function binary(s) {
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 255;
  return b;
}

function stringOf(b, start = 0, end = b.length) {
  let s = "";
  for (let i = start; i < end; i += 16384) {
    s += String.fromCharCode(...b.subarray(i, Math.min(i + 16384, end)));
  }
  return s;
}

function join(parts, size) {
  if (size === undefined) {
    size = 0;
    for (const p of parts) size += p.length;
  }
  if (!integer(size) || size < 0) fail("Invalid output size");
  const out = new Uint8Array(size);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function matches(b, p, s, end = b.length) {
  if (p < 0 || p + s.length > end) return false;
  for (let i = 0; i < s.length; i++) {
    if (b[p + i] !== s.charCodeAt(i)) return false;
  }
  return true;
}

function findBytes(b, s, start = 0, end = b.length) {
  const first = s.charCodeAt(0);
  const last = end - s.length;
  for (let p = start; p <= last;) {
    p = b.indexOf(first, p);
    if (p < 0 || p > last) return -1;
    if (matches(b, p, s, end)) return p;
    p++;
  }
  return -1;
}

function skipSpace(b, p, end = b.length) {
  while (p < end) {
    if (white(b[p])) {
      p++;
    } else if (b[p] === 37) {
      do { p++; } while (p < end && b[p] !== 10 && b[p] !== 13);
    } else {
      break;
    }
  }
  return p;
}

function decimalBytes(b, start, end) {
  let value = 0;
  if (start >= end || end - start > 18) fail("Invalid integer");
  for (let i = start; i < end; i++) {
    if (!digit(b[i])) fail("Invalid integer");
    value = value * 10 + b[i] - 48;
  }
  if (!integer(value)) fail("Integer out of range");
  return value;
}

// Preserve the original representation of unchanged composite values.
const originals = new WeakMap();

class Parser {
  constructor(b, p = 0, end = b.length) {
    this.b = b;
    this.p = p;
    this.end = end;
    this.tokens = 0;
  }

  skip() {
    this.p = skipSpace(this.b, this.p, this.end);
  }

  take(s, boundary = true) {
    if (!matches(this.b, this.p, s, this.end)) return false;
    const next = this.p + s.length;
    if (boundary && next < this.end && !delimiter(this.b[next])) return false;
    this.p = next;
    return true;
  }

  uint() {
    this.skip();
    const start = this.p;
    while (this.p < this.end && digit(this.b[this.p])) this.p++;
    return decimalBytes(this.b, start, this.p);
  }

  word() {
    this.skip();
    const start = this.p;
    while (this.p < this.end && !delimiter(this.b[this.p])) this.p++;
    if (this.p === start) fail("Expected PDF token");
    return stringOf(this.b, start, this.p);
  }

  name() {
    if (this.b[this.p++] !== 47) fail("Expected PDF name");
    let s = "/";
    while (this.p < this.end && !delimiter(this.b[this.p])) {
      let c = this.b[this.p++];
      if (c === 35 && this.p + 1 < this.end) {
        const a = hexDigit(this.b[this.p]);
        const b = hexDigit(this.b[this.p + 1]);
        if (a >= 0 && b >= 0) {
          c = a * 16 + b;
          this.p += 2;
        }
      }
      s += String.fromCharCode(c);
      if (s.length > 1048576) fail("Oversized PDF name");
    }
    return s;
  }

  literal() {
    const start = this.p++;
    let depth = 1;
    while (this.p < this.end) {
      const c = this.b[this.p++];
      if (c === 92) {
        if (this.p < this.end) {
          const escaped = this.b[this.p++];
          if (escaped === 13 && this.b[this.p] === 10) this.p++;
        }
      } else if (c === 40) {
        if (++depth > MAX_DEPTH * 8) fail("String nesting limit");
      } else if (c === 41 && --depth === 0) {
        return new PdfString(this.b.subarray(start, this.p));
      }
    }
    fail("Unterminated PDF string");
  }

  hexString() {
    const start = this.p++;
    while (this.p < this.end) {
      if (this.b[this.p++] === 62) {
        return new PdfString(this.b.subarray(start, this.p));
      }
    }
    fail("Unterminated hexadecimal string");
  }

  number() {
    const start = this.p;
    const b = this.b;
    if (b[this.p] === 43 || b[this.p] === 45) this.p++;
    let digits = 0;
    while (this.p < this.end && digit(b[this.p])) {
      this.p++;
      digits++;
    }
    let real = false;
    if (b[this.p] === 46 && this.p < this.end) {
      real = true;
      this.p++;
      while (this.p < this.end && digit(b[this.p])) {
        this.p++;
        digits++;
      }
    }
    if (!digits || this.p - start > 128) fail("Invalid PDF number");
    const n = Number(stringOf(b, start, this.p));
    if (!Number.isFinite(n)) fail("Non-finite PDF number");

    if (!real && n >= 0 && integer(n)) {
      const save = this.p;
      this.skip();
      const g0 = this.p;
      while (this.p < this.end && digit(b[this.p])) this.p++;
      const g1 = this.p;
      if (g1 > g0 && g1 - g0 <= 10) {
        this.skip();
        if (this.take("R")) {
          const g = decimalBytes(b, g0, g1);
          if (g <= 65535) return new Ref(n, g);
        }
      }
      this.p = save;
    }
    return n;
  }

  value(depth = 0) {
    if (depth > MAX_DEPTH || ++this.tokens > MAX_TOKENS) {
      fail("PDF nesting or token limit");
    }
    this.skip();
    if (this.p >= this.end) fail("Unexpected end of PDF value");
    const start = this.p;
    const c = this.b[this.p];

    if (c === 47) return this.name();
    if (c === 40) return this.literal();

    if (c === 60) {
      if (this.b[this.p + 1] !== 60) return this.hexString();
      this.p += 2;
      const d = dict();
      while (this.p < this.end) {
        this.skip();
        if (this.take(">>", false)) {
          originals.set(d, this.b.subarray(start, this.p));
          return d;
        }
        if (this.b[this.p] !== 47) fail("Invalid PDF dictionary");
        const key = this.name().slice(1);
        d[key] = this.value(depth + 1);
      }
      fail("Unterminated PDF dictionary");
    }

    if (c === 91) {
      this.p++;
      const a = [];
      while (this.p < this.end) {
        this.skip();
        if (this.b[this.p] === 93) {
          this.p++;
          originals.set(a, this.b.subarray(start, this.p));
          return a;
        }
        a.push(this.value(depth + 1));
        if (a.length > MAX_OBJECTS) fail("Oversized PDF array");
      }
      fail("Unterminated PDF array");
    }

    if (digit(c) || c === 43 || c === 45 || c === 46) return this.number();
    if (this.take("true")) return true;
    if (this.take("false")) return false;
    if (this.take("null")) return null;
    fail("Unknown PDF value");
  }
}

function objectHeader(b, offset) {
  if (!integer(offset) || offset < 0 || offset >= b.length) return null;
  let p = skipSpace(b, offset);
  const start = p;
  while (p < b.length && digit(b[p]) && p - start <= 16) p++;
  if (p === start || p - start > 16 || !white(b[p])) return null;
  const nEnd = p;
  p = skipSpace(b, p);
  const gStart = p;
  while (p < b.length && digit(b[p]) && p - gStart <= 10) p++;
  if (p === gStart || p - gStart > 10) return null;
  const gEnd = p;
  p = skipSpace(b, p);
  if (!matches(b, p, "obj") || !delimiter(b[p + 3])) return null;
  const n = Number(stringOf(b, start, nEnd));
  const g = Number(stringOf(b, gStart, gEnd));
  if (!integer(n) || n <= 0 || !integer(g) || g > 65535) return null;
  return { n, g, start, body: p + 3 };
}

function streamBounds(b, start, length) {
  if (integer(length) && length >= 0 && length <= b.length - start) {
    const end = start + length;
    let p = end;
    while (p < b.length && white(b[p]) && p - end < 64) p++;
    if (matches(b, p, "endstream") && delimiter(b[p + 9])) {
      return { end, after: p + 9 };
    }
  }

  let p = start;
  let first = -1;
  let attempts = 0;
  while (p < b.length && attempts++ < 100000) {
    p = findBytes(b, "endstream", p);
    if (p < 0) break;
    if (delimiter(b[p + 9])) {
      if (first < 0) first = p;
      const after = skipSpace(b, p + 9);
      if (matches(b, after, "endobj") || after >= b.length) {
        first = p;
        break;
      }
      if (objectHeader(b, after) || matches(b, after, "xref")) break;
    }
    p += 9;
  }

  if (first < 0) fail("Missing endstream");
  let end = first;
  if (end > start && b[end - 1] === 10) {
    end--;
    if (end > start && b[end - 1] === 13) end--;
  } else if (end > start && b[end - 1] === 13) {
    end--;
  }
  return { end, after: first + 9 };
}

function parseIndirect(b, offset, resolveLength) {
  const h = objectHeader(b, offset);
  if (!h) fail("Invalid indirect object header");
  const p = new Parser(b, h.body);
  let value = p.value();
  p.skip();

  if (isDict(value) && p.take("stream")) {
    while (p.p < b.length &&
           (b[p.p] === 32 || b[p.p] === 9 || b[p.p] === 12)) p.p++;
    if (b[p.p] === 13) {
      p.p++;
      if (b[p.p] === 10) p.p++;
    } else if (b[p.p] === 10) {
      p.p++;
    }

    let length = value.Length;
    if (length instanceof Ref && resolveLength) {
      try { length = resolveLength(length); } catch { length = null; }
    }
    const bounds = streamBounds(b, p.p, length);
    value = new PdfStream(value, b.subarray(p.p, bounds.end));
    p.p = bounds.after;
    p.skip();
  }

  p.take("endobj");
  return { ...h, value, after: p.p };
}

async function transformBytes(input, codec) {
  const writer = codec.writable.getWriter();
  const reader = codec.readable.getReader();
  const parts = [];
  let size = 0;
  let error = null;
  let writeFailed = false;
  let tooLarge = false;

  const drain = (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > MAX_DECODED) {
          tooLarge = true;
          await reader.cancel().catch(() => {});
          break;
        }
        if (value.length) parts.push(value);
      }
    } catch (e) {
      error = e;
    }
  })();

  try {
    for (let i = 0; i < input.length; i += 65536) {
      await writer.write(input.subarray(i, Math.min(i + 65536, input.length)));
    }
  } catch (e) {
    writeFailed = true;
    error = e;
  }

  try {
    if (!writeFailed) await writer.close();
    else await writer.abort().catch(() => {});
  } catch (e) {
    error = e;
  }
  await drain;
  if (tooLarge) fail("Decoded stream exceeds safety limit");
  return {
    data: parts.length === 1 ? parts[0] : join(parts, size),
    error,
    writeFailed
  };
}

async function deflate(data) {
  const r = await transformBytes(data, new CompressionStream("deflate"));
  if (r.error) fail("Cannot compress PDF stream");
  return r.data;
}

async function inflate(data) {
  if (!data.length) return data;
  const first = await transformBytes(data, new DecompressionStream("deflate"));
  if (!first.error) return first.data;
  let best = first.data;

  // A damaged zlib checksum need not invalidate the decoded PDF structure.
  if (data.length > 2) {
    let raw;
    try {
      raw = new DecompressionStream("deflate-raw");
    } catch {
      if (best.length) return best;
      fail("Cannot decode Flate stream");
    }

    const payload = data.subarray(2);
    const r = await transformBytes(payload, raw);
    if (!r.error) return r.data;
    if (r.data.length > best.length) best = r.data;

    if (payload.length >= 4) {
      const bare = await transformBytes(
        payload.subarray(0, payload.length - 4),
        new DecompressionStream("deflate-raw")
      );
      if (!bare.error) return bare.data;
      if (bare.data.length > best.length) best = bare.data;
    }

    // Some Chromium versions reject an entire chunk containing trailing data.
    // Find the longest prefix accepted before closing the decoder.
    if (r.writeFailed) {
      let low = 0;
      let high = payload.length;
      for (let i = 0; i < 32 && low + 1 < high; i++) {
        const mid = Math.floor((low + high) / 2);
        const trial = await transformBytes(
          payload.subarray(0, mid),
          new DecompressionStream("deflate-raw")
        );
        if (!trial.error) return trial.data;
        if (trial.data.length > best.length) best = trial.data;
        if (trial.writeFailed) high = mid;
        else low = mid;
      }
    }
  }

  if (best.length) return best;
  fail("Invalid Flate stream");
}

function asciiHex(data) {
  const out = new Uint8Array(Math.ceil(data.length / 2));
  let n = 0;
  let high = -1;
  for (let i = 0; i < data.length; i++) {
    const c = data[i];
    if (c === 62) break;
    if (white(c)) continue;
    const h = hexDigit(c);
    if (h < 0) fail("Invalid ASCIIHex stream");
    if (high < 0) high = h;
    else {
      out[n++] = high * 16 + h;
      high = -1;
    }
  }
  if (high >= 0) out[n++] = high * 16;
  return out.subarray(0, n);
}

function ascii85(data) {
  const parts = [];
  let out = new Uint8Array(65536);
  let used = 0;
  let total = 0;
  let count = 0;
  let value = 0;

  function emit(c) {
    if (++total > MAX_DECODED) fail("Oversized ASCII85 stream");
    if (used === out.length) {
      parts.push(out);
      out = new Uint8Array(65536);
      used = 0;
    }
    out[used++] = c;
  }

  function group(n) {
    if (value > 0xffffffff) fail("Invalid ASCII85 group");
    for (let k = 0; k < n; k++) {
      emit(Math.floor(value / 2 ** (24 - k * 8)) & 255);
    }
    value = 0;
    count = 0;
  }

  let i = 0;
  while (i < data.length && white(data[i])) i++;
  if (data[i] === 60 && data[i + 1] === 126) i += 2;

  for (; i < data.length; i++) {
    const c = data[i];
    if (white(c)) continue;
    if (c === 126) break;
    if (c === 122 && count === 0) {
      for (let j = 0; j < 4; j++) emit(0);
      continue;
    }
    if (c < 33 || c > 117) fail("Invalid ASCII85 stream");
    value = value * 85 + c - 33;
    if (++count === 5) group(4);
  }
  if (count === 1) fail("Incomplete ASCII85 group");
  if (count > 1) {
    const n = count - 1;
    while (count++ < 5) value = value * 85 + 84;
    group(n);
  }
  if (used) parts.push(out.subarray(0, used));
  return join(parts, total);
}

function lzw(data, earlyChange = 1) {
  const prefix = new Int16Array(4096);
  const suffix = new Uint8Array(4096);
  const stack = new Uint8Array(4097);
  const parts = [];
  let out = new Uint8Array(65536);
  let used = 0;
  let total = 0;
  let bit = 0;
  let width = 9;
  let next = 258;
  let previous = -1;
  let first = 0;
  earlyChange = earlyChange === 0 ? 0 : 1;

  function emit(c) {
    if (++total > MAX_DECODED) fail("Oversized LZW stream");
    if (used === out.length) {
      parts.push(out);
      out = new Uint8Array(65536);
      used = 0;
    }
    out[used++] = c;
  }

  while (bit + width <= data.length * 8) {
    let code = 0;
    for (let i = 0; i < width; i++, bit++) {
      code = code * 2 + ((data[Math.floor(bit / 8)] >> (7 - bit % 8)) & 1);
    }
    if (code === 257) break;
    if (code === 256) {
      width = 9;
      next = 258;
      previous = -1;
      continue;
    }

    const original = code;
    let top = 0;
    if (code === next && previous >= 0) {
      stack[top++] = first;
      code = previous;
    } else if (code >= next) {
      fail("Invalid LZW code");
    }

    while (code >= 258) {
      if (code >= next || top >= 4096) fail("Cyclic LZW dictionary");
      stack[top++] = suffix[code];
      code = prefix[code];
    }
    if (code < 0 || code > 255) fail("Invalid LZW sequence");
    first = code;
    emit(first);
    while (top > 0) emit(stack[--top]);

    if (previous >= 0 && next < 4096) {
      prefix[next] = previous;
      suffix[next] = first;
      next++;
      if (width < 12 && next + earlyChange === 2 ** width) width++;
    }
    previous = original;
  }

  if (used) parts.push(out.subarray(0, used));
  return join(parts, total);
}

function paeth(a, b, c) {
  const p = a + b - c;
  const x = Math.abs(p - a);
  const y = Math.abs(p - b);
  const z = Math.abs(p - c);
  return x <= y && x <= z ? a : y <= z ? b : c;
}

function predict(data, params, resolve) {
  if (!isDict(params)) return data;
  const get = (k, fallback) => resolve(params[k]) ?? fallback;
  const predictor = get("Predictor", 1);
  if (predictor === 1) return data;
  const colors = get("Colors", 1);
  const bits = get("BitsPerComponent", 8);
  const columns = get("Columns", 1);

  if (!integer(colors) || colors < 1 || colors > 65536 ||
      !integer(columns) || columns < 1 ||
      ![1, 2, 4, 8, 16].includes(bits)) {
    fail("Invalid predictor parameters");
  }

  const samples = colors * columns;
  const row = Math.ceil(samples * bits / 8);
  const pixel = Math.ceil(colors * bits / 8);
  if (!integer(row) || row < 1 || row > MAX_DECODED) {
    fail("Invalid predictor row length");
  }

  if (predictor === 2) {
    if (data.length % row) fail("Incomplete TIFF predictor row");
    const out = data.slice();
    const mask = (1 << bits) - 1;
    for (let at = 0; at < out.length; at += row) {
      if (bits === 8) {
        for (let j = colors; j < row; j++) out[at + j] += out[at + j - colors];
      } else if (bits === 16) {
        for (let j = colors * 2; j < row; j += 2) {
          const a = at + j;
          const b = a - colors * 2;
          const v = ((out[a] << 8) + out[a + 1] +
                     (out[b] << 8) + out[b + 1]) & 65535;
          out[a] = v >> 8;
          out[a + 1] = v;
        }
      } else {
        for (let j = colors; j < samples; j++) {
          const pos = j * bits;
          const prev = (j - colors) * bits;
          const a = at + Math.floor(pos / 8);
          const b = at + Math.floor(prev / 8);
          const shift = 8 - bits - pos % 8;
          const oldShift = 8 - bits - prev % 8;
          const v = (((out[a] >> shift) & mask) +
                     ((out[b] >> oldShift) & mask)) & mask;
          out[a] = (out[a] & ~(mask << shift)) | (v << shift);
        }
      }
    }
    return out;
  }

  if (!integer(predictor) || predictor < 10 || predictor > 15) {
    fail("Unsupported PDF predictor");
  }

  let tagged = data.length % (row + 1) === 0;
  if (tagged) {
    for (let p = 0; p < data.length; p += row + 1) {
      if (data[p] > 4) {
        tagged = false;
        break;
      }
    }
  }
  if (!tagged && (predictor === 15 || data.length % row)) {
    fail("Invalid PNG predictor rows");
  }

  const rows = data.length / (row + (tagged ? 1 : 0));
  const out = new Uint8Array(rows * row);
  let src = 0;
  for (let y = 0; y < rows; y++) {
    const filter = tagged ? data[src++] : predictor - 10;
    const base = y * row;
    for (let x = 0; x < row; x++) {
      const i = base + x;
      const a = x >= pixel ? out[i - pixel] : 0;
      const b = y ? out[i - row] : 0;
      const c = y && x >= pixel ? out[i - row - pixel] : 0;
      let v = data[src++];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += Math.floor((a + b) / 2);
      else if (filter === 4) v += paeth(a, b, c);
      else if (filter !== 0) fail("Invalid PNG predictor");
      out[i] = v;
    }
  }
  return out;
}

async function decodeStream(stream, resolve = v => v) {
  if (!(stream instanceof PdfStream)) fail("Expected PDF stream");
  const d = stream.dict;
  let filters = resolve(d.Filter);
  let params = resolve(d.DecodeParms ?? d.DP);
  if (filters == null) return stream.data;
  if (!Array.isArray(filters)) filters = [filters];
  if (!Array.isArray(params)) params = [params];
  if (filters.length > 64) fail("Too many stream filters");

  let data = stream.data;
  for (let i = 0; i < filters.length; i++) {
    const filter = resolve(filters[i]);
    const p = resolve(params[i]);
    switch (filter) {
      case "/FlateDecode":
      case "/Fl":
        data = predict(await inflate(data), p, resolve);
        break;
      case "/ASCIIHexDecode":
      case "/AHx":
        data = asciiHex(data);
        break;
      case "/ASCII85Decode":
      case "/A85":
        data = ascii85(data);
        break;
      case "/LZWDecode":
      case "/LZW":
        data = predict(lzw(data, resolve(p?.EarlyChange) ?? 1), p, resolve);
        break;
      default:
        fail("Unsupported PDF stream filter");
    }
    if (data.length > MAX_DECODED) fail("Decoded stream exceeds safety limit");
  }
  return data;
}

function readField(b, position, width) {
  let n = 0;
  for (let i = 0; i < width; i++) {
    n = n * 256 + b[position + i];
    if (!integer(n)) fail("Cross-reference field out of range");
  }
  return n;
}

async function parseXrefStream(stream) {
  const d = stream.dict;
  checkEncryption(d);
  const w = d.W;
  if (!Array.isArray(w) || w.length !== 3 ||
      w.some(v => !integer(v) || v < 0 || v > 8)) {
    fail("Invalid cross-reference widths");
  }
  const row = w[0] + w[1] + w[2];
  if (!row) fail("Empty cross-reference rows");
  const index = d.Index ?? [0, d.Size];
  if (!Array.isArray(index) || index.length % 2 ||
      index.length > MAX_OBJECTS * 2) {
    fail("Invalid cross-reference index");
  }
  const data = await decodeStream(stream);
  const entries = new Map();
  let p = 0;
  let total = 0;

  for (let i = 0; i < index.length; i += 2) {
    const start = index[i];
    const count = index[i + 1];
    if (!integer(start) || start < 0 || !integer(count) || count < 0 ||
        !integer(start + count) || (total += count) > MAX_OBJECTS ||
        count > Math.floor((data.length - p) / row)) {
      fail("Invalid or truncated cross-reference stream");
    }
    for (let j = 0; j < count; j++) {
      const type = w[0] ? readField(data, p, w[0]) : 1;
      const a = readField(data, p + w[0], w[1]);
      const b = readField(data, p + w[0] + w[1], w[2]);
      p += row;
      if (type === 0 || type === 1 || type === 2) {
        entries.set(start + j, { type, a, b });
      }
    }
  }
  return { entries, trailer: d, kind: "stream" };
}

function parseXrefTable(bytes, offset) {
  const p = new Parser(bytes, offset);
  p.skip();
  if (!p.take("xref", false)) fail("Missing cross-reference table");
  const entries = new Map();
  let total = 0;

  for (let section = 0; section < MAX_OBJECTS; section++) {
    p.skip();
    if (p.take("trailer", false)) {
      const trailer = p.value();
      if (!isDict(trailer)) fail("Invalid PDF trailer");
      checkEncryption(trailer);
      return { entries, trailer, kind: "table" };
    }

    let first = p.uint();
    const count = p.uint();
    if (!integer(first + count) || (total += count) > MAX_OBJECTS) {
      fail("Oversized cross-reference table");
    }

    for (let i = 0; i < count; i++) {
      p.skip();
      const start = p.p;
      while (p.p < p.end && digit(bytes[p.p])) p.p++;
      const length = p.p - start;
      let offsetValue;
      let generation;

      // Fixed-width fields sometimes lose the space between them.
      if (length === 15) {
        offsetValue = decimalBytes(bytes, start, start + 10);
        generation = decimalBytes(bytes, start + 10, p.p);
      } else {
        offsetValue = decimalBytes(bytes, start, p.p);
        generation = p.uint();
      }

      p.skip();
      const flag = bytes[p.p++];
      if ((flag !== 110 && flag !== 102) || generation > 65535) {
        fail("Invalid cross-reference entry");
      }
      if (i === 0 && first === 1 && flag === 102 &&
          (generation === 65535 || offsetValue === 0)) {
        first = 0;
      }
      entries.set(first + i, {
        type: flag === 110 ? 1 : 0,
        a: offsetValue,
        b: generation
      });
    }
  }
  fail("Missing PDF trailer");
}

async function parseSection(bytes, offset) {
  if (!integer(offset) || offset < 0 || offset >= bytes.length) {
    fail("Invalid cross-reference offset");
  }
  const p = skipSpace(bytes, offset);
  if (matches(bytes, p, "xref")) return parseXrefTable(bytes, p);
  const obj = parseIndirect(bytes, p);
  if (!(obj.value instanceof PdfStream) ||
      (obj.value.dict.Type !== "/XRef" && !obj.value.dict.W)) {
    fail("Expected cross-reference stream");
  }
  const section = await parseXrefStream(obj.value);
  section.number = obj.n;
  section.generation = obj.g;
  section.position = p;
  return section;
}

function lastStartXref(bytes) {
  const start = Math.max(0, bytes.length - 2048);
  for (let i = bytes.length - 9; i >= start; i--) {
    if (bytes[i] !== 115 || !matches(bytes, i, "startxref")) continue;
    try {
      const p = new Parser(bytes, i + 9);
      const n = p.uint();
      if (n < bytes.length) return n;
    } catch {
      // Continue through trailing garbage.
    }
  }
  return null;
}

function mergeTrailer(target, source) {
  checkEncryption(source);
  for (const key of Object.keys(source)) {
    if (!own(target, key)) target[key] = source[key];
  }
}

function validObjectNumber(n) {
  return integer(n) && n > 0 && n < Number.MAX_SAFE_INTEGER - 1;
}

class PdfFile {
  constructor(bytes, base = 0) {
    this.bytes = bytes;
    this.base = base;
    this.entries = new Map();
    this.cache = new Map();
    this.packs = new Map();
    this.loading = new Set();
    this.trailer = dict();
    this.highest = 0;
    this.previous = null;
    this.kind = "stream";
    this.rebuilt = false;
    this.pages = [];
    this.pageResources = [];
    this.rootPages = null;
    this.rootPagesRef = null;
    this.rootKids = null;
  }

  note(n) {
    if (!integer(n) || n < 0 || n >= Number.MAX_SAFE_INTEGER - 1) {
      fail("Invalid PDF object number");
    }
    if (n > this.highest) this.highest = n;
  }

  noteTrailer(d) {
    if (integer(d.Size) && d.Size > 0) this.note(d.Size - 1);
  }

  ref(n) {
    const e = this.entries.get(n);
    return new Ref(n, e?.type === 1 ? e.b : 0);
  }

  resolve(value, depth = 0) {
    while (value instanceof Ref) {
      if (++depth > MAX_DEPTH) fail("Cyclic indirect reference");
      value = this.getObject(value.n, depth);
    }
    return value;
  }

  finalRef(value) {
    let last = null;
    for (let i = 0; value instanceof Ref; i++) {
      if (i >= MAX_DEPTH) fail("Cyclic indirect reference");
      last = this.ref(value.n);
      value = this.getObject(value.n);
    }
    return last;
  }

  getObject(n, depth = 0) {
    if (n instanceof Ref) n = n.n;
    if (!validObjectNumber(n)) return null;
    if (this.cache.has(n)) return this.cache.get(n);
    if (depth > MAX_DEPTH || this.loading.has(n)) {
      fail("Cyclic PDF object");
    }

    const e = this.entries.get(n);
    if (!e || e.type === 0) return null;
    this.loading.add(n);
    try {
      let value;
      if (e.type === 1) {
        const obj = parseIndirect(
          this.bytes, e.a + this.base, r => this.resolve(r, depth + 1)
        );
        if (obj.n !== n || obj.g !== e.b) fail("Mismatched PDF object");
        value = obj.value;
      } else if (e.type === 2) {
        let pack = this.packs.get(e.a);
        let item = null;
        const seen = new Set();

        for (let i = 0; pack && i < MAX_DEPTH; i++) {
          if (seen.has(pack)) break;
          seen.add(pack);
          const indexed = pack.items[e.b];
          item = indexed?.n === n ? indexed : pack.byName.get(n);
          if (item) break;
          pack = this.packs.get(pack.extends);
        }
        if (!pack || !item) fail("Missing compressed PDF object");
        const p = new Parser(pack.data, item.start, item.end);
        value = p.value();
      } else {
        return null;
      }

      this.cache.set(n, value);
      return value;
    } finally {
      this.loading.delete(n);
    }
  }

  async loadPack(n, depth = 0, seen = new Set()) {
    if (this.packs.has(n)) return this.packs.get(n);
    if (depth > MAX_DEPTH || seen.has(n)) return null;
    seen.add(n);
    const e = this.entries.get(n);
    if (!e || e.type !== 1) fail("Missing object stream");

    const stream = this.getObject(n);
    if (!(stream instanceof PdfStream)) fail("Invalid object stream");
    const d = stream.dict;
    if (d.Type && d.Type !== "/ObjStm") fail("Expected object stream");
    const count = this.resolve(d.N);
    const first = this.resolve(d.First);
    if (!integer(count) || count < 0 || count > MAX_OBJECTS ||
        !integer(first) || first < 0) {
      fail("Invalid object stream header");
    }

    const data = await decodeStream(stream, v => this.resolve(v));
    if (first > data.length) fail("Truncated object stream");
    const p = new Parser(data, 0, first);
    const items = [];
    const byName = new Map();
    for (let i = 0; i < count; i++) {
      const number = p.uint();
      const relative = p.uint();
      const start = first + relative;
      if (!validObjectNumber(number) || !integer(start) || start >= data.length) {
        fail("Invalid compressed object offset");
      }
      const item = { n: number, start, end: data.length, index: i };
      items.push(item);
      byName.set(number, item);
      this.note(number);
    }

    const sorted = items.slice().sort((a, b) => a.start - b.start);
    for (let i = 0; i + 1 < sorted.length; i++) {
      if (sorted[i].start === sorted[i + 1].start) {
        fail("Duplicate compressed object offset");
      }
      sorted[i].end = sorted[i + 1].start;
    }

    const parent = d.Extends instanceof Ref ? d.Extends.n : null;
    const pack = { data, items, byName, extends: parent };
    this.packs.set(n, pack);
    if (parent && !seen.has(parent) && this.entries.get(parent)?.type === 1) {
      try {
        await this.loadPack(parent, depth + 1, seen);
      } catch (error) {
        if (error instanceof Encrypted) throw error;
        // Extends is optional for independently indexed members.
      }
    }
    return pack;
  }

  async loadPacks() {
    const numbers = new Set();
    for (const e of this.entries.values()) {
      if (e.type === 2) numbers.add(e.a);
    }
    for (const n of numbers) await this.loadPack(n);
  }

  async readChain(start) {
    this.previous = start;
    const visited = new Set();
    const pending = [start];
    let sections = 0;

    while (pending.length) {
      const raw = pending.pop();
      if (visited.has(raw)) continue;
      if (++sections > 65536) fail("Cross-reference chain limit");
      if (!integer(raw) || raw < 0 || raw + this.base >= this.bytes.length) {
        fail("Broken previous cross-reference pointer");
      }
      visited.add(raw);
      const section = await parseSection(this.bytes, raw + this.base);
      if (sections === 1) this.kind = section.kind;

      const d = section.trailer;
      mergeTrailer(this.trailer, d);
      this.noteTrailer(d);
      if (section.number) this.note(section.number);

      let supplementalPrev = null;
      if (section.kind === "table" && d.XRefStm != null) {
        const supplemental = d.XRefStm;
        if (!integer(supplemental) || supplemental < 0) {
          fail("Invalid hybrid cross-reference pointer");
        }
        if (!visited.has(supplemental)) {
          visited.add(supplemental);
          const hybrid = await parseSection(this.bytes, supplemental + this.base);
          if (hybrid.kind !== "stream") fail("Invalid hybrid cross-reference");
          mergeTrailer(this.trailer, hybrid.trailer);
          this.noteTrailer(hybrid.trailer);
          if (hybrid.number) this.note(hybrid.number);
          for (const [n, e] of hybrid.entries) section.entries.set(n, e);
          supplementalPrev = hybrid.trailer.Prev;
        }
      }

      // Newer sections win, including their free entries.
      for (const [n, e] of section.entries) {
        this.note(n);
        if (!this.entries.has(n)) this.entries.set(n, e);
      }
      if (this.entries.size > MAX_OBJECTS) fail("Too many PDF objects");

      if (supplementalPrev != null && supplementalPrev !== d.Prev &&
          supplementalPrev !== 0 && !visited.has(supplementalPrev)) {
        pending.push(supplementalPrev);
      }
      if (d.Prev != null && d.Prev !== 0 && !visited.has(d.Prev)) {
        pending.push(d.Prev);
      }
    }

    for (const [n, e] of this.entries) {
      if (e.type === 1) {
        const h = objectHeader(this.bytes, e.a + this.base);
        if (!h || h.n !== n || h.g !== e.b) fail("Incorrect cross-reference offset");
      } else if (e.type === 2) {
        if (!validObjectNumber(e.a) || !integer(e.b) || e.b < 0) {
          fail("Invalid compressed cross-reference entry");
        }
      }
    }

    await this.loadPacks();
    this.walkPages();
  }

  async rebuild() {
    this.rebuilt = true;
    this.kind = "stream";
    this.previous = null;
    this.base = 0;
    const b = this.bytes;
    const trailers = [];
    const candidates = new Map();
    const catalogs = [];
    let scanned = 0;

    for (let p = 0; p < b.length;) {
      const c = b[p];
      if (c === 116 && matches(b, p, "trailer") &&
          (p === 0 || delimiter(b[p - 1])) && delimiter(b[p + 7])) {
        try {
          const parser = new Parser(b, p + 7);
          const d = parser.value();
          if (isDict(d)) {
            checkEncryption(d);
            trailers.push({ position: p, d });
            this.noteTrailer(d);
            p = parser.p;
            continue;
          }
        } catch (error) {
          if (error instanceof Encrypted) throw error;
        }
      }

      if (!digit(c) || (p > 0 && !delimiter(b[p - 1]))) {
        p++;
        continue;
      }
      const h = objectHeader(b, p);
      if (!h || h.start !== p) {
        p++;
        continue;
      }
      if (++scanned > MAX_OBJECTS) fail("Too many objects during PDF recovery");
      this.note(h.n);
      this.entries.set(h.n, { type: 1, a: p, b: h.g });
      candidates.delete(h.n);

      try {
        const obj = parseIndirect(b, p);
        const value = obj.value;
        if (value instanceof PdfStream) {
          const d = value.dict;
          if (d.Type === "/ObjStm" ||
              (!d.Type && d.N != null && d.First != null)) {
            candidates.set(h.n, p);
          }
          if (d.Type === "/XRef" || (d.W && d.Root)) {
            checkEncryption(d);
            trailers.push({ position: p, d });
            this.noteTrailer(d);
          }
        } else if (isDict(value) && value.Type === "/Catalog" && value.Pages) {
          catalogs.push({ position: p, ref: new Ref(h.n, h.g) });
        }
        p = Math.max(obj.after, h.body);
      } catch (error) {
        if (error instanceof Encrypted) throw error;
        p = h.body;
      }
    }

    if (!this.entries.size) fail("No recoverable PDF objects");

    trailers.sort((a, b) => b.position - a.position);
    for (const t of trailers) mergeTrailer(this.trailer, t.d);

    const compressed = [];
    for (const [n, position] of candidates) {
      try {
        const pack = await this.loadPack(n);
        if (pack) compressed.push({ n, position, pack });
      } catch (error) {
        if (error instanceof Encrypted) throw error;
      }
    }

    compressed.sort((a, b) => a.position - b.position);
    const positions = new Map();
    for (const [n, e] of this.entries) positions.set(n, e.a);
    for (const { n, position, pack } of compressed) {
      for (const item of pack.items) {
        if (item.n === n || (positions.get(item.n) ?? -1) >= position) continue;
        positions.set(item.n, position);
        this.entries.set(item.n, { type: 2, a: n, b: item.index });
        this.cache.delete(item.n);
        if (this.entries.size > MAX_OBJECTS) fail("Too many recovered objects");
      }
    }

    const roots = [];
    for (const t of trailers) {
      if (t.d.Root instanceof Ref) roots.push(t.d.Root);
    }
    for (let i = catalogs.length - 1; i >= 0; i--) roots.push(catalogs[i].ref);

    const tried = new Set();
    const tryRoot = ref => {
      if (!(ref instanceof Ref) || tried.has(ref.n)) return false;
      tried.add(ref.n);
      this.trailer.Root = this.ref(ref.n);
      try {
        this.walkPages();
        return true;
      } catch (error) {
        if (error instanceof Encrypted) throw error;
        return false;
      }
    };

    for (const ref of roots) {
      if (tryRoot(ref)) return;
    }

    // A truncated file can lose its trailer while retaining a compressed catalog.
    for (const [n, e] of this.entries) {
      if (e.type !== 2 || tried.has(n)) continue;
      try {
        const v = this.getObject(n);
        if (isDict(v) && v.Type === "/Catalog" && v.Pages &&
            tryRoot(this.ref(n))) return;
      } catch (error) {
        if (error instanceof Encrypted) throw error;
      }
    }
    fail("No usable PDF catalog or page tree");
  }

  rectangle(value) {
    const a = this.resolve(value);
    if (!Array.isArray(a) || a.length !== 4) return null;
    const v = a.map(x => this.resolve(x));
    if (!v.every(Number.isFinite)) return null;
    const r = [
      Math.min(v[0], v[2]), Math.min(v[1], v[3]),
      Math.max(v[0], v[2]), Math.max(v[1], v[3])
    ];
    return r[2] > r[0] && r[3] > r[1] ? r : null;
  }

  walkPages() {
    checkEncryption(this.trailer);
    const catalog = this.resolve(this.trailer.Root);
    if (!isDict(catalog)) fail("Missing PDF catalog");
    const root = this.resolve(catalog.Pages);
    const rootRef = this.finalRef(catalog.Pages);
    if (!isDict(root) || !rootRef) fail("Missing root Pages object");
    const rootKids = this.resolve(root.Kids);
    if (!Array.isArray(rootKids)) fail("Invalid root Pages Kids");

    const pages = [];
    const resources = [];
    const visited = new Set();
    const direct = new WeakSet();
    const stack = [{ value: catalog.Pages, inherited: dict(), depth: 0 }];
    let nodes = 0;

    while (stack.length) {
      if (++nodes > MAX_OBJECTS) fail("Page tree size limit");
      const { value, inherited, depth } = stack.pop();
      if (value == null) continue;
      if (depth > MAX_DEPTH * 2) fail("Page tree depth limit");

      const ref = this.finalRef(value);
      if (ref) {
        if (visited.has(ref.n)) continue;
        visited.add(ref.n);
      }

      const d = this.resolve(value);
      if (!isDict(d)) continue;
      if (!ref) {
        if (direct.has(d)) continue;
        direct.add(d);
      }

      const attrs = dict(inherited);
      for (const key of ["Resources", "MediaBox", "CropBox", "Rotate"]) {
        if (d[key] != null) attrs[key] = d[key];
      }
      const kids = this.resolve(d.Kids);
      const type = this.resolve(d.Type);

      if (Array.isArray(kids) && type !== "/Page") {
        if (stack.length + kids.length > MAX_OBJECTS) fail("Page tree size limit");
        for (let i = kids.length - 1; i >= 0; i--) {
          if (kids[i] != null) {
            stack.push({ value: kids[i], inherited: attrs, depth: depth + 1 });
          }
        }
        continue;
      }
      if (type === "/Pages") continue;
      if (type && type !== "/Page") continue;
      if (!ref) fail("Direct page dictionary cannot be updated safely");

      // As PDF.js does it, which shows the page: ink is put where it was seen.
      const media = this.rectangle(attrs.MediaBox) || [0, 0, 612, 792];
      const crop = this.rectangle(attrs.CropBox);
      let box = media;
      if (crop) {
        const intersection = [
          Math.max(media[0], crop[0]), Math.max(media[1], crop[1]),
          Math.min(media[2], crop[2]), Math.min(media[3], crop[3])
        ];
        if (intersection[2] > intersection[0] &&
            intersection[3] > intersection[1]) box = intersection;
      }

      let rotate = this.resolve(attrs.Rotate);
      if (!Number.isFinite(rotate) || rotate % 90 !== 0) rotate = 0;
      rotate = ((rotate % 360) + 360) % 360;
      pages.push({ ref, dict: d, box, rotate });
      resources.push(attrs.Resources);
    }

    if (!pages.length) fail("No usable PDF pages");
    this.pages = pages;
    this.pageResources = resources;
    this.rootPages = root;
    this.rootPagesRef = rootRef;
    this.rootKids = rootKids;
  }
}

async function openPdf(bytes) {
  if (!(bytes instanceof Uint8Array) || !bytes.length) fail("Empty PDF");
  const header = findBytes(bytes, "%PDF-");
  const start = lastStartXref(bytes);

  if (start != null) {
    const bases = header > 0 ? [0, header] : [0];
    for (const base of bases) {
      try {
        const file = new PdfFile(bytes, base);
        await file.readChain(start);
        return file;
      } catch (error) {
        if (error instanceof Encrypted) throw error;
      }
    }
  }

  const file = new PdfFile(bytes);
  try {
    await file.rebuild();
    return file;
  } catch (error) {
    if (error instanceof Unsupported) throw error;
    fail("PDF recovery failed");
  }
}

export async function readPdf(bytes) {
  const file = await openPdf(bytes);
  return {
    pageCount: file.pages.length,
    trailer: file.trailer,
    getObject: n => file.getObject(n),
    pages: file.pages
  };
}

function numberText(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    fail("Invalid output number");
  }
  if (value === 0) return "0";
  const s = String(value);
  if (!/[eE]/.test(s)) return s;
  const sign = value < 0 ? "-" : "";
  const [coefficient, exponent] = s.replace(/^-/, "").split(/[eE]/);
  const point = coefficient.indexOf(".");
  const digits = coefficient.replace(".", "");
  const position = (point < 0 ? coefficient.length : point) + Number(exponent);
  if (position <= 0) return sign + "0." + "0".repeat(-position) + digits;
  if (position >= digits.length) {
    return sign + digits + "0".repeat(position - digits.length);
  }
  return sign + digits.slice(0, position) + "." + digits.slice(position);
}

function nameText(name) {
  let s = "/";
  for (let i = 0; i < name.length; i++) {
    const c = name.charCodeAt(i);
    if (c > 255) fail("PDF resource names must be byte strings");
    if (c < 33 || c > 126 || c === 35 || delimiter(c)) {
      s += "#" + c.toString(16).toUpperCase().padStart(2, "0");
    } else {
      s += name[i];
    }
  }
  return s;
}

function hexBytes(data) {
  let s = "";
  for (let i = 0; i < data.length; i++) {
    s += data[i].toString(16).toUpperCase().padStart(2, "0");
  }
  return s;
}

function hexPdfString(data) {
  return new PdfString(binary("<" + hexBytes(data) + ">"));
}

function utf16Hex(s) {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    out += s.charCodeAt(i).toString(16).toUpperCase().padStart(4, "0");
  }
  return out;
}

function pdfString(s) {
  if (typeof s !== "string") fail("Invalid PDF string");
  if (/[^\x20-\x7e]/.test(s)) {
    return new PdfString(binary("<FEFF" + utf16Hex(s) + ">"));
  }
  return new PdfString(binary("(" + s.replace(/[\\()]/g, "\\$&") + ")"));
}

class Writer {
  constructor(file) {
    this.file = file;
    this.parts = [file.bytes];
    this.length = file.bytes.length;
    this.buffer = "";
    this.next = Math.max(1, file.highest + 1);
    this.changed = new Map();
    this.objects = new Map();
    this.append("\n");
  }

  append(s) {
    this.buffer += s;
    if (this.buffer.length >= 32768) this.flush();
  }

  flush() {
    if (!this.buffer.length) return;
    const b = binary(this.buffer);
    this.parts.push(b);
    this.length += b.length;
    this.buffer = "";
  }

  bytes(b) {
    if (!(b instanceof Uint8Array)) fail("Invalid stream data");
    this.flush();
    if (b.length) this.parts.push(b);
    this.length += b.length;
  }

  offset() {
    const p = this.length + this.buffer.length - this.file.base;
    if (!integer(p) || p < 0) fail("Output offset out of range");
    return p;
  }

  reserve() {
    if (!validObjectNumber(this.next)) fail("PDF object number limit");
    return new Ref(this.next++, 0);
  }

  put(ref, value) {
    if (!(ref instanceof Ref) || !validObjectNumber(ref.n) ||
        !integer(ref.g) || ref.g < 0 || ref.g > 65535) {
      fail("Invalid output reference");
    }
    this.objects.set(ref.n, { ref, value });
    if (this.objects.size > MAX_OBJECTS) fail("Too many output objects");
    return ref;
  }

  add(value) {
    return this.put(this.reserve(), value);
  }

  stream(data, fields = dict()) {
    return this.add(new PdfStream(fields, data));
  }

  async compressed(data, fields = dict()) {
    const compressed = await deflate(data);
    return this.stream(compressed, dict(fields, { Filter: "/FlateDecode" }));
  }

  value(v, depth = 0) {
    if (depth > MAX_DEPTH + 8) fail("Output nesting limit");
    if (v === null) {
      this.append("null");
    } else if (v instanceof Ref) {
      this.append(`${numberText(v.n)} ${numberText(v.g)} R`);
    } else if (v instanceof PdfString) {
      this.bytes(v.raw);
    } else if (typeof v === "number") {
      this.append(numberText(v));
    } else if (typeof v === "boolean") {
      this.append(v ? "true" : "false");
    } else if (typeof v === "string" && v.startsWith("/")) {
      this.append(nameText(v.slice(1)));
    } else if (v && originals.has(v)) {
      this.bytes(originals.get(v));
    } else if (Array.isArray(v)) {
      this.append("[");
      for (let i = 0; i < v.length; i++) {
        if (i) this.append(" ");
        this.value(v[i], depth + 1);
      }
      this.append("]");
    } else if (isDict(v)) {
      this.append("<<");
      for (const key of Object.keys(v)) {
        this.append(" " + nameText(key) + " ");
        this.value(v[key], depth + 1);
      }
      this.append(" >>");
    } else {
      fail("Cannot serialize PDF value");
    }
  }

  writeObject(ref, value) {
    const offset = this.offset();
    this.changed.set(ref.n, { type: 1, a: offset, b: ref.g });
    this.append(`${numberText(ref.n)} ${numberText(ref.g)} obj\n`);
    if (value instanceof PdfStream) {
      this.value(dict(value.dict, { Length: value.data.length }));
      this.append("\nstream\n");
      this.bytes(value.data);
      this.append("\nendstream\n");
    } else {
      this.value(value);
      this.append("\n");
    }
    this.append("endobj\n");
  }

  finish(trailer) {
    for (const { ref, value } of this.objects.values()) {
      this.writeObject(ref, value);
    }

    const table = !this.file.rebuilt && this.file.kind === "table";
    const start = this.offset();
    const entries = new Map();
    entries.set(0, { type: 0, a: 0, b: 65535 });

    if (this.file.rebuilt) {
      for (const [n, e] of this.file.entries) {
        if (n > 0 && (e.type === 1 || e.type === 2)) entries.set(n, e);
      }
    }
    for (const [n, e] of this.changed) entries.set(n, e);

    let xrefRef = null;
    if (!table) {
      xrefRef = this.reserve();
      entries.set(xrefRef.n, { type: 1, a: start, b: 0 });
    }

    const numbers = Array.from(entries.keys()).sort((a, b) => a - b);
    const index = [];
    for (let i = 0; i < numbers.length;) {
      const first = numbers[i];
      let end = i + 1;
      while (end < numbers.length && numbers[end] === numbers[end - 1] + 1) end++;
      index.push(first, end - i);
      i = end;
    }

    const d = dict(trailer, { Size: this.next });
    if (!this.file.rebuilt && this.file.previous != null) {
      d.Prev = this.file.previous;
    }

    if (table) {
      this.append("xref\n");
      let k = 0;
      for (let i = 0; i < index.length; i += 2) {
        this.append(`${numberText(index[i])} ${index[i + 1]}\n`);
        for (let j = 0; j < index[i + 1]; j++) {
          const e = entries.get(numbers[k++]);
          if (e.type === 2 || e.a > 9999999999 || e.b > 65535) {
            fail("Classic cross-reference field overflow");
          }
          this.append(
            String(e.a).padStart(10, "0") + " " +
            String(e.b).padStart(5, "0") + " " +
            (e.type === 0 ? "f" : "n") + " \n"
          );
        }
      }
      this.append("trailer\n");
      this.value(d);
      this.append("\n");
    } else {
      let aWidth = 4;
      let bWidth = 2;
      for (const e of entries.values()) {
        while (aWidth < 8 && e.a >= 256 ** aWidth) aWidth++;
        while (bWidth < 8 && e.b >= 256 ** bWidth) bWidth++;
      }
      const row = 1 + aWidth + bWidth;
      if (numbers.length * row > MAX_DECODED) fail("Cross-reference size limit");
      const data = new Uint8Array(numbers.length * row);
      let p = 0;

      const field = (n, width) => {
        if (!integer(n) || n < 0) fail("Invalid cross-reference field");
        for (let i = width - 1; i >= 0; i--) {
          data[p + i] = n % 256;
          n = Math.floor(n / 256);
        }
        if (n) fail("Cross-reference field overflow");
        p += width;
      };

      for (const n of numbers) {
        const e = entries.get(n);
        data[p++] = e.type;
        field(e.a, aWidth);
        field(e.b, bWidth);
      }

      d.Type = "/XRef";
      d.W = [1, aWidth, bWidth];
      d.Index = index;
      this.writeObject(xrefRef, new PdfStream(d, data));
    }

    this.append(`startxref\n${numberText(start)}\n%%EOF\n`);
    this.flush();

    // The original byte array remains a view until this single final allocation.
    return join(this.parts, this.length);
  }
}

function skipInlineImage(parser) {
  const b = parser.b;
  const end = parser.end;
  const fields = dict();
  let key = null;
  let found = false;

  for (let i = 0; i < 65536 && parser.p < end; i++) {
    parser.skip();
    if (parser.take("ID")) {
      found = true;
      break;
    }
    if (parser.p >= end) break;
    if (key == null) {
      if (b[parser.p] !== 47) fail("Malformed inline image dictionary");
      key = parser.name().slice(1);
    } else {
      fields[key] = parser.value();
      key = null;
    }
  }
  if (!found || !white(b[parser.p])) fail("Malformed inline image");
  if (b[parser.p] === 13 && b[parser.p + 1] === 10) parser.p += 2;
  else parser.p++;

  const start = parser.p;
  const width = fields.W ?? fields.Width;
  const height = fields.H ?? fields.Height;
  const mask = fields.IM ?? fields.ImageMask;
  const bits = fields.BPC ?? fields.BitsPerComponent ?? (mask ? 1 : 8);
  const cs = fields.CS ?? fields.ColorSpace;
  const filter = fields.F ?? fields.Filter;
  let components = mask || cs === "/G" || cs === "/DeviceGray" ? 1 :
    cs === "/RGB" || cs === "/DeviceRGB" ? 3 :
    cs === "/CMYK" || cs === "/DeviceCMYK" ? 4 : 0;
  if (Array.isArray(cs) && (cs[0] === "/Indexed" || cs[0] === "/I")) {
    components = 1;
  }

  let length = fields.Length ?? fields.L;
  if (!integer(length) && !filter && components &&
      integer(width) && width > 0 && integer(height) && height > 0 &&
      integer(bits) && bits > 0) {
    length = Math.ceil(width * components * bits / 8) * height;
  }

  if (integer(length) && length >= 0 && length <= end - start) {
    let p = start + length;
    while (p < end && white(b[p])) p++;
    if (matches(b, p, "EI", end) && delimiter(b[p + 2])) {
      parser.p = p + 2;
      return;
    }
  }

  let search = start;
  const f = Array.isArray(filter) ? filter[0] : filter;
  if (f === "/ASCII85Decode" || f === "/A85") {
    const marker = findBytes(b, "~>", start, end);
    if (marker >= 0) search = marker + 2;
  } else if (f === "/ASCIIHexDecode" || f === "/AHx") {
    const marker = b.indexOf(62, start);
    if (marker >= 0 && marker < end) search = marker + 1;
  } else if (f === "/DCTDecode" || f === "/DCT") {
    const marker = findBytes(b, "\xff\xd9", start, end);
    if (marker >= 0) search = marker + 2;
  }

  let candidates = 0;
  while (search < end && candidates++ < 1000000) {
    const p = findBytes(b, "EI", search, end);
    if (p < 0) break;
    search = p + 2;
    if (p !== start && !white(b[p - 1])) continue;
    if (p + 2 < end && !delimiter(b[p + 2])) continue;
    let plausible = true;
    for (let j = p + 2; j < Math.min(end, p + 18); j++) {
      if ((b[j] < 32 && !white(b[j])) || b[j] > 126) {
        plausible = false;
        break;
      }
    }
    if (plausible) {
      parser.p = p + 2;
      return;
    }
  }
  fail("Unterminated inline image");
}

// Lex content operators so strings, comments and image bytes cannot alter
// graphics-stack accounting or resource-name substitutions.
function scanContent(data, visitor) {
  const p = new Parser(data);
  let previous = null;
  let count = 0;

  while (p.p < p.end) {
    if (++count > MAX_TOKENS) fail("Content token limit");
    p.skip();
    if (p.p >= p.end) break;
    const start = p.p;
    const c = data[start];

    if (c === 47) {
      const name = p.name().slice(1);
      previous = { name, start, end: p.p };
      continue;
    }
    if (c === 40 || c === 60) {
      p.value();
      previous = null;
      continue;
    }
    // An array may go on in the next stream of the page, and numbers in it may be odd: only its ends matter here.
    if (c === 91 || c === 93) {
      p.p++;
      previous = null;
      visitor(c === 91 ? "[" : "]", null, start, p.p);
      continue;
    }
    if (delimiter(c)) {
      p.p++;
      previous = null;
      continue;
    }

    const word = p.word();
    if (word === "BI") {
      skipInlineImage(p);
      previous = null;
      continue;
    }
    visitor(word, previous, start, p.p);
    previous = null;
  }
}

function renamedOps(ops, stateNames, imageNames) {
  if (typeof ops !== "string") fail("Page operators must be a string");
  if (!stateNames.size && !imageNames.size) return ops;

  const data = binary(ops);
  const parts = [];
  let last = 0;

  scanContent(data, (word, previous) => {
    if (!previous) return;
    const map = word === "gs" ? stateNames : word === "Do" ? imageNames : null;
    if (!map || !map.has(previous.name)) return;

    const replacement = map.get(previous.name);
    if (replacement === previous.name) return;
    parts.push(ops.slice(last, previous.start), nameText(replacement));
    last = previous.end;
  });

  if (!parts.length) return ops;
  parts.push(ops.slice(last));
  return parts.join("");
}

function contentRefs(file, value) {
  const out = [];
  const active = new Set();

  function walk(v, depth) {
    if (depth > MAX_DEPTH) fail("Nested Contents limit");
    if (v == null) return;
    if (v instanceof Ref) {
      if (active.has(v.n)) fail("Cyclic Contents reference");
      active.add(v.n);
      const obj = file.getObject(v.n);
      if (obj instanceof PdfStream) {
        out.push({ ref: v, stream: obj });
      } else if (Array.isArray(obj) || obj instanceof Ref) {
        walk(obj, depth + 1);
      } else if (obj != null) { // one that is not in the file counts as nothing
        fail("Invalid page content reference");
      }
      active.delete(v.n);
    } else if (Array.isArray(v)) {
      for (const item of v) walk(item, depth + 1);
    } else {
      fail("Invalid page Contents");
    }
    if (out.length > MAX_OBJECTS) fail("Too many page content streams");
  }

  walk(value, 0);
  return out;
}

async function originalContents(file, page, writer) {
  const items = contentRefs(file, page.dict.Contents);
  if (!items.length) return { contents: [], restore: "" };

  let level = 0;
  let minimum = 0;
  let textOpen = false;
  let marked = 0;
  let compatibility = 0;
  let arrays = 0;

  for (const { stream } of items) {
    const data = await decodeStream(stream, v => file.resolve(v));
    scanContent(data, word => {
      if (word === "[") {
        arrays++;
      } else if (word === "]") {
        if (arrays > 0) arrays--;
      } else if (arrays > 0) {
        return;
      } else if (word === "q") {
        level++;
      } else if (word === "Q") {
        level--;
        minimum = Math.min(minimum, level);
      } else if (word === "BT") {
        textOpen = true;
      } else if (word === "ET") {
        textOpen = false;
      } else if (word === "BMC" || word === "BDC") {
        marked++;
      } else if (word === "EMC") {
        if (marked > 0) marked--;
      } else if (word === "BX") {
        compatibility++;
      } else if (word === "EX") {
        if (compatibility > 0) compatibility--;
      }
      if (Math.abs(level) > MAX_STACK || -minimum > MAX_STACK ||
          marked > MAX_STACK || compatibility > MAX_STACK) {
        fail("Excessive content nesting");
      }
    });
  }

  // Whatever came after an array that is never closed would be taken for a part of it, the new ink as well.
  if (arrays) fail("Unterminated PDF array");

  // Extra saves absorb unmatched Q operators in the old page.
  const saves = 1 - minimum;
  const restores = saves + level;
  if (restores < 1 || restores > MAX_STACK * 2 + 1) {
    fail("Invalid page graphics stack");
  }
  const prefix = writer.stream(binary("q\n".repeat(saves)));
  const restore = "\n" + (textOpen ? "ET\n" : "") +
    "EX\n".repeat(compatibility) + "EMC\n".repeat(marked) +
    "n\n" + "Q\n".repeat(restores);

  return { contents: [prefix, ...items.map(v => v.ref)], restore };
}

function copyResources(file, value) {
  if (value == null) return dict();
  const source = file.resolve(value);
  if (source == null && !(value instanceof Ref)) return dict();
  if (!isDict(source)) fail("Invalid page resources");
  return dict(source);
}

function resourceDictionary(file, resources, key) {
  const value = resources[key];
  if (value == null) return dict();
  const resolved = file.resolve(value);
  if (!isDict(resolved)) fail("Invalid resource sub-dictionary");
  return dict(resolved);
}

function positive(value, label) {
  if (!Number.isFinite(value) || value <= 0) fail("Invalid " + label);
  return value;
}

function imageDimensions(image) {
  const { width, height } = image;
  if (!integer(width) || width <= 0 || !integer(height) || height <= 0 ||
      !integer(width * height)) {
    fail("Invalid image dimensions");
  }
  return { width, height, pixels: width * height };
}

async function imageObject(writer, image) {
  if (!image || typeof image !== "object") fail("Invalid image");
  const { width, height, pixels } = imageDimensions(image);
  const d = dict({
    Type: "/XObject",
    Subtype: "/Image",
    Width: width,
    Height: height,
    BitsPerComponent: 8
  });

  if (image.jpeg != null) {
    if (!(image.jpeg instanceof Uint8Array) || !image.jpeg.length) {
      fail("Invalid JPEG data");
    }
    d.ColorSpace = image.gray ? "/DeviceGray" : "/DeviceRGB";
    d.Filter = "/DCTDecode";
    return writer.stream(image.jpeg, d);
  }

  if (!(image.data instanceof Uint8Array) || image.data.length !== pixels * 3) {
    fail("Invalid RGB image data");
  }
  d.ColorSpace = "/DeviceRGB";
  if (image.alpha != null) {
    if (!(image.alpha instanceof Uint8Array) || image.alpha.length !== pixels) {
      fail("Invalid image alpha data");
    }
    d.SMask = await writer.compressed(image.alpha, dict({
      Type: "/XObject",
      Subtype: "/Image",
      Width: width,
      Height: height,
      BitsPerComponent: 8,
      ColorSpace: "/DeviceGray"
    }));
  }
  return writer.compressed(image.data, d);
}

function stateDictionary(state) {
  if (!state || typeof state !== "object") fail("Invalid graphics state");
  const d = dict({ Type: "/ExtGState" });
  for (const key of ["ca", "CA"]) {
    if (state[key] != null) {
      const v = state[key];
      if (!Number.isFinite(v) || v < 0 || v > 1) {
        fail("Invalid graphics-state opacity");
      }
      d[key] = v;
    }
  }
  if (state.BM != null) {
    const blend = value => {
      if (typeof value !== "string" || !value.length) fail("Invalid blend mode");
      return value.startsWith("/") ? value : "/" + value;
    };
    d.BM = Array.isArray(state.BM) ? state.BM.map(blend) : blend(state.BM);
  }
  return d;
}

// A drawing of its own that is see-through as a whole: what overlaps inside it is one sheet before it meets the page.
async function formObject(writer, form) {
  if (!form || typeof form.ops !== "string" || !Array.isArray(form.box) || form.box.length !== 4 || !form.box.every(Number.isFinite)) fail("Invalid form");
  const states = dict();
  for (const [name, state] of resourceEntries(form.states)) states[name] = stateDictionary(state);
  return writer.compressed(binary(form.ops), dict({
    Type: "/XObject", Subtype: "/Form", BBox: form.box.slice(),
    Group: dict({ Type: "/Group", S: "/Transparency", I: true, CS: "/DeviceRGB" }),
    Resources: dict({ ExtGState: states })
  }));
}

function blankTrueType() {
  const tables = new Map();
  function table(tag, length) {
    const bytes = new Uint8Array(length);
    const view = new DataView(bytes.buffer);
    tables.set(tag, bytes);
    return view;
  }

  const head = table("head", 54);
  head.setUint32(0, 0x00010000);
  head.setUint32(4, 0x00010000);
  head.setUint32(12, 0x5f0f3cf5);
  head.setUint16(16, 3);
  head.setUint16(18, 1000);
  head.setUint16(46, 8);
  head.setInt16(48, 2);
  head.setInt16(50, 0);

  const hhea = table("hhea", 36);
  hhea.setUint32(0, 0x00010000);
  hhea.setInt16(4, 1000);
  hhea.setInt16(6, 0);
  hhea.setUint16(10, 1000);
  hhea.setInt16(14, 1000);
  hhea.setInt16(18, 1);
  hhea.setUint16(34, 1);

  const maxp = table("maxp", 32);
  maxp.setUint32(0, 0x00010000);
  maxp.setUint16(4, 1);
  maxp.setUint16(14, 1);

  const hmtx = table("hmtx", 4);
  hmtx.setUint16(0, 1000);

  // One empty .notdef glyph, using short loca offsets.
  table("glyf", 12);
  const loca = table("loca", 4);
  loca.setUint16(2, 6);

  const cmap = table("cmap", 36);
  cmap.setUint16(2, 1);
  cmap.setUint16(4, 3);
  cmap.setUint16(6, 1);
  cmap.setUint32(8, 12);
  cmap.setUint16(12, 4);
  cmap.setUint16(14, 24);
  cmap.setUint16(18, 2);
  cmap.setUint16(20, 2);
  cmap.setUint16(26, 0xffff);
  cmap.setUint16(30, 0xffff);
  cmap.setUint16(32, 1);

  const os2 = table("OS/2", 96);
  os2.setUint16(0, 3);
  os2.setInt16(2, 1000);
  os2.setUint16(4, 400);
  os2.setUint16(6, 5);
  os2.setInt16(10, 650);
  os2.setInt16(12, 600);
  os2.setInt16(16, 75);
  os2.setInt16(18, 650);
  os2.setInt16(20, 600);
  os2.setInt16(24, 350);
  os2.setInt16(26, 50);
  os2.setInt16(28, 250);
  os2.setUint32(58, 0x4e4f4e45);
  os2.setUint16(62, 0x40);
  os2.setUint16(64, 0xffff);
  os2.setUint16(66, 0xffff);
  os2.setInt16(68, 1000);
  os2.setUint16(74, 1000);
  os2.setInt16(86, 500);
  os2.setInt16(88, 1000);
  os2.setUint16(92, 32);
  os2.setUint16(94, 1);

  const post = table("post", 32);
  post.setUint32(0, 0x00030000);
  post.setInt16(8, -100);
  post.setInt16(10, 50);
  post.setUint32(12, 1);

  const names = [
    [1, "OverlayBlank"],
    [2, "Regular"],
    [3, "OverlayBlank Regular 1.0"],
    [4, "OverlayBlank Regular"],
    [5, "Version 1.0"],
    [6, "OverlayBlank"]
  ];
  const storage = 6 + names.length * 12;
  let nameLength = storage;
  for (const [, s] of names) nameLength += s.length * 2;
  const name = table("name", nameLength);
  name.setUint16(2, names.length);
  name.setUint16(4, storage);
  let pos = storage;
  for (let i = 0; i < names.length; i++) {
    const [id, s] = names[i];
    const p = 6 + i * 12;
    name.setUint16(p, 3);
    name.setUint16(p + 2, 1);
    name.setUint16(p + 4, 0x0409);
    name.setUint16(p + 6, id);
    name.setUint16(p + 8, s.length * 2);
    name.setUint16(p + 10, pos - storage);
    for (let j = 0; j < s.length; j++, pos += 2) {
      name.setUint16(pos, s.charCodeAt(j));
    }
  }

  const tags = Array.from(tables.keys()).sort();
  const directory = 12 + tags.length * 16;
  const aligned = n => Math.ceil(n / 4) * 4;
  let length = directory;
  for (const tag of tags) length += aligned(tables.get(tag).length);

  const result = new Uint8Array(length);
  const view = new DataView(result.buffer);
  const power = Math.floor(Math.log2(tags.length));
  view.setUint32(0, 0x00010000);
  view.setUint16(4, tags.length);
  view.setUint16(6, 16 * 2 ** power);
  view.setUint16(8, power);
  view.setUint16(10, tags.length * 16 - 16 * 2 ** power);

  function checksum(start, length) {
    let sum = 0;
    for (let p = start; p < start + length; p += 4) {
      sum = (sum + view.getUint32(p)) >>> 0;
    }
    return sum;
  }

  let offset = directory;
  let headOffset = 0;
  for (let i = 0; i < tags.length; i++) {
    const tag = tags[i];
    const data = tables.get(tag);
    const p = 12 + i * 16;
    result.set(binary(tag), p);
    result.set(data, offset);
    view.setUint32(p + 4, checksum(offset, aligned(data.length)));
    view.setUint32(p + 8, offset);
    view.setUint32(p + 12, data.length);
    if (tag === "head") headOffset = offset;
    offset += aligned(data.length);
  }
  view.setUint32(headOffset + 8, (0xb1b0afba - checksum(0, length)) >>> 0);
  return result;
}

function cidHex(n) {
  return n.toString(16).toUpperCase().padStart(4, "0");
}

function toUnicodeCMap(characters) {
  const lines = [
    "/CIDInit /ProcSet findresource begin",
    "12 dict begin",
    "begincmap",
    "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
    "/CMapName /OverlayBlank-UCS def",
    "/CMapType 2 def",
    "1 begincodespacerange",
    "<0000> <FFFF>",
    "endcodespacerange"
  ];
  const entries = Array.from(characters.entries());
  for (let i = 0; i < entries.length; i += 100) {
    const end = Math.min(i + 100, entries.length);
    lines.push(`${end - i} beginbfchar`);
    for (let j = i; j < end; j++) {
      const [character, cid] = entries[j];
      lines.push(`<${cidHex(cid)}> <${utf16Hex(character)}>`);
    }
    lines.push("endbfchar");
  }
  lines.push(
    "endcmap",
    "CMapName currentdict /CMap defineresource pop",
    "end",
    "end",
    ""
  );
  return binary(lines.join("\n"));
}

function collectCharacters(requests) {
  const characters = new Map();
  let words = 0;
  for (const request of requests) {
    if (request.text == null) continue;
    if (!Array.isArray(request.text)) fail("Invalid OCR text");
    for (const word of request.text) {
      if (++words > MAX_OBJECTS) fail("Too many OCR words");
      if (!word || typeof word.s !== "string") fail("Invalid OCR word");
      if (!word.s.length) continue;
      if (!Number.isFinite(word.x) || !Number.isFinite(word.y)) {
        fail("Invalid OCR word position");
      }
      positive(word.w, "OCR word width");
      positive(word.h, "OCR word height");
      for (const character of word.s) {
        if (!characters.has(character)) {
          if (characters.size >= 65535) fail("Too many distinct OCR characters");
          characters.set(character, characters.size + 1);
        }
      }
    }
  }
  return characters;
}

async function makeTextFont(writer, characters) {
  if (!characters.size) return null;
  const ttf = blankTrueType();
  const fontFile = await writer.compressed(ttf, dict({ Length1: ttf.length }));
  const descriptor = writer.add(dict({
    Type: "/FontDescriptor",
    FontName: "/OverlayBlank",
    Flags: 4,
    FontBBox: [0, 0, 1000, 1000],
    ItalicAngle: 0,
    Ascent: 1000,
    Descent: 0,
    CapHeight: 1000,
    StemV: 80,
    MissingWidth: 1000,
    FontFile2: fontFile
  }));

  const glyphs = await writer.compressed(new Uint8Array((characters.size + 1) * 2));
  const cidFont = writer.add(dict({
    Type: "/Font",
    Subtype: "/CIDFontType2",
    BaseFont: "/OverlayBlank",
    CIDSystemInfo: dict({
      Registry: pdfString("Adobe"),
      Ordering: pdfString("Identity"),
      Supplement: 0
    }),
    FontDescriptor: descriptor,
    DW: 1000,
    CIDToGIDMap: glyphs
  }));

  const unicode = await writer.compressed(toUnicodeCMap(characters));
  return writer.add(dict({
    Type: "/Font",
    Subtype: "/Type0",
    BaseFont: "/OverlayBlank",
    Encoding: "/Identity-H",
    DescendantFonts: [cidFont],
    ToUnicode: unicode
  }));
}

function visualCharacters(s) {
  const chars = Array.from(s);
  let rtl = false;
  for (const c of chars) {
    if (!/\p{L}/u.test(c)) continue;
    rtl = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff\u{10800}-\u{10fff}\u{1e800}-\u{1eeff}]/u.test(c);
    break;
  }
  if (!rtl) return chars;

  // Keep combining marks attached to their base in visual order.
  const groups = [];
  for (const c of chars) {
    if (groups.length && /\p{M}/u.test(c)) groups[groups.length - 1].push(c);
    else groups.push([c]);
  }
  groups.reverse();
  const result = [];
  for (const group of groups) {
    for (const c of group) result.push(c);
  }
  return result;
}

function textOperators(words, fontName, characters) {
  if (!words?.length || !fontName) return "";
  const out = ["BT", "3 Tr", "0 Tc", "0 Tw", "0 Ts"];
  const font = nameText(fontName);

  for (const word of words) {
    if (!word.s.length) continue;
    const chars = visualCharacters(word.s);
    let encoded = "";
    for (const c of chars) {
      const cid = characters.get(c);
      if (!cid) fail("Unmapped OCR character");
      encoded += cidHex(cid);
    }
    const scale = 100 * word.w / (word.h * chars.length);
    if (!Number.isFinite(scale) || scale <= 0) fail("Invalid OCR scaling");
    out.push(
      `${font} ${numberText(word.h)} Tf`,
      `${numberText(scale)} Tz`,
      `1 0 0 -1 ${numberText(word.x)} ${numberText(word.y + word.h)} Tm`,
      `<${encoded}> Tj`
    );
  }
  out.push("ET");
  return out.join("\n") + "\n";
}

function resourceKey(key) {
  if (typeof key !== "string" || key.length === 0) fail("Invalid resource name");
  const bare = key.startsWith("/") ? key.slice(1) : key;
  if (!bare.length) fail("Empty resource name");
  nameText(bare);
  return bare;
}

function resourceEntries(value) {
  if (value == null) return [];
  if (typeof value !== "object" || Array.isArray(value)) {
    fail("Invalid resource collection");
  }
  const entries = [];
  const seen = new Set();
  for (const key of Object.keys(value)) {
    const name = resourceKey(key);
    if (seen.has(name)) fail("Duplicate resource name");
    seen.add(name);
    entries.push([name, value[key]]);
  }
  if (entries.length > MAX_OBJECTS) fail("Too many resources");
  return entries;
}

class PageResources {
  constructor(file, writer, original, font, characters) {
    this.file = file;
    this.writer = writer;
    this.resources = copyResources(file, original);
    this.font = font;
    this.characters = characters;
    this.modified = new Map();
    this.used = new Set();
    this.reserved = new Set();
    this.suffix = 1;
    this.fontName = null;

    for (const key of [
      "ExtGState", "XObject", "Font", "ColorSpace",
      "Pattern", "Shading", "Properties"
    ]) {
      if (this.resources[key] == null) continue;
      try {
        const d = file.resolve(this.resources[key]);
        if (isDict(d)) {
          for (const name of Object.keys(d)) this.used.add(name);
        }
      } catch (error) {
        if (error instanceof Encrypted) throw error;
      }
    }
  }

  sub(key) {
    if (!this.modified.has(key)) {
      const d = resourceDictionary(this.file, this.resources, key);
      this.modified.set(key, d);
      this.resources[key] = d;
    }
    return this.modified.get(key);
  }

  allocate(preferred) {
    let name = preferred;
    if (this.used.has(name)) {
      for (let i = 0; i < MAX_OBJECTS + 1; i++) {
        name = preferred + "_" + this.suffix++;
        if (!this.used.has(name) && !this.reserved.has(name)) break;
      }
      if (this.used.has(name) || this.reserved.has(name)) {
        fail("Resource name allocation failed");
      }
    }
    this.used.add(name);
    return name;
  }

  async drawing(request, box) {
    const states = resourceEntries(request.states);
    const images = resourceEntries(request.images);
    for (const [name] of states) this.reserved.add(name);
    for (const [name] of images) this.reserved.add(name);
    const forms = resourceEntries(request.forms);
    for (const [name] of forms) this.reserved.add(name);

    const stateNames = new Map();
    const imageNames = new Map();
    for (const [name, state] of states) {
      const actual = this.allocate(name);
      stateNames.set(name, actual);
      this.sub("ExtGState")[actual] = stateDictionary(state);
    }
    for (const [name, image] of images) {
      const actual = this.allocate(name);
      imageNames.set(name, actual);
      this.sub("XObject")[actual] = await imageObject(this.writer, image);
    }
    for (const [name, form] of forms) {
      const actual = this.allocate(name);
      imageNames.set(name, actual);
      this.sub("XObject")[actual] = await formObject(this.writer, form);
    }

    const ops = renamedOps(request.ops ?? "", stateNames, imageNames);
    const transform = `1 0 0 -1 ${numberText(box[0])} ${numberText(box[3])} cm`;
    let result = `q\n${transform}\n${ops}\nQ\n`;

    if (request.text?.some(word => word.s.length)) {
      if (!this.font) fail("Missing OCR font");
      if (!this.fontName) {
        this.fontName = this.allocate("OCR");
        this.sub("Font")[this.fontName] = this.font;
      }
      result += `q\n${transform}\n` +
        textOperators(request.text, this.fontName, this.characters) + "Q\n";
    }
    return result;
  }
}

function makeTrailer(file, writer, info) {
  const old = file.trailer;
  checkEncryption(old);
  if (!(old.Root instanceof Ref)) fail("Missing indirect catalog");
  const result = dict({ Root: old.Root });

  if (old.Info != null) result.Info = old.Info;
  if (info && own(info, "ModDate") && info.ModDate !== undefined) {
    const existing = old.Info == null ? null : file.resolve(old.Info);
    if (old.Info != null && !isDict(existing)) {
      fail("Cannot preserve invalid Info dictionary");
    }
    const updated = dict(existing, { ModDate: pdfString(info.ModDate) });
    const ref = old.Info instanceof Ref ? file.finalRef(old.Info) : null;
    result.Info = ref ? writer.put(ref, updated) : writer.add(updated);
  } else if (isDict(result.Info)) {
    result.Info = writer.add(result.Info);
  }

  const id = old.ID == null ? null : file.resolve(old.ID);
  const random = new Uint8Array(16);
  globalThis.crypto.getRandomValues(random);
  const changed = hexPdfString(random);
  if (Array.isArray(id) && id.length >= 1 &&
      (id[0] instanceof PdfString || id[0] instanceof Ref)) {
    result.ID = [id[0], changed];
  } else {
    result.ID = [changed, changed];
  }
  return result;
}

// `count`: how many pages the file has on the screen. Where the two do not agree (a page that stands in the file twice, a broken tree of
// pages), the third page here may not be the third one there, and ink would land on the wrong page without a word.
export async function addToPdf(bytes, { pages, extra = [], info = {}, count = null }) {
  if (!Array.isArray(pages) || !Array.isArray(extra)) {
    fail("Pages and extra must be arrays");
  }
  if (pages.length + extra.length > MAX_OBJECTS) fail("Too many page requests");

  const file = await openPdf(bytes);
  if (count != null && file.pages.length !== count) fail("The pages cannot be told apart");
  const writer = new Writer(file);
  const grouped = new Map();

  for (const request of pages) {
    if (!request || !integer(request.index) ||
        request.index < 0 || request.index >= file.pages.length) {
      fail("Page index out of range");
    }
    if (!grouped.has(request.index)) grouped.set(request.index, []);
    grouped.get(request.index).push(request);
  }

  for (const request of extra) {
    if (!request || typeof request !== "object") fail("Invalid extra page");
    positive(request.w, "page width");
    positive(request.h, "page height");
  }

  const characters = collectCharacters([...pages, ...extra]);
  const font = await makeTextFont(writer, characters);

  for (const [index, requests] of grouped) {
    const page = file.pages[index];
    const resources = new PageResources(
      file, writer, file.pageResources[index], font, characters
    );
    const { contents, restore } = await originalContents(file, page, writer);
    const drawing = [restore];

    for (const request of requests) {
      drawing.push(await resources.drawing(request, page.box));
    }
    contents.push(await writer.compressed(binary(drawing.join(""))));

    // Copy only the page and its changed resource dictionaries.
    const updated = dict(page.dict, {
      Contents: contents,
      Resources: writer.add(resources.resources)
    });
    writer.put(page.ref, updated);
  }

  if (extra.length) {
    const kids = file.rootKids.slice();
    const parent = file.rootPagesRef;

    for (const request of extra) {
      const box = [0, 0, request.w, request.h];
      const resources = new PageResources(file, writer, null, font, characters);
      const drawing = await resources.drawing(request, box);
      const contents = await writer.compressed(binary(drawing));
      const page = dict({
        Type: "/Page",
        Parent: parent,
        MediaBox: box,
        CropBox: box,
        Rotate: 0,
        Resources: writer.add(resources.resources),
        Contents: contents
      });
      kids.push(writer.add(page));
    }

    const root = dict(file.rootPages, {
      Kids: file.rootPages.Kids instanceof Ref ? writer.add(kids) : kids,
      Count: file.pages.length + extra.length
    });
    writer.put(parent, root);
  }

  const trailer = makeTrailer(file, writer, info);
  return writer.finish(trailer);
}
