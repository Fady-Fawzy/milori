// A small writer of MP4 files with one H.264 picture track and no sound. The samples are as the encoder gives them in its
// `avc` format, each unit behind its length. The index comes before the pictures, so the film starts at once wherever it is sent.
const TICKS = 1000; // of the clock, in each frame

const u8 = (...v) => Uint8Array.from(v), u16 = (...v) => u8(...v.flatMap(n => [n >> 8 & 255, n & 255])), u32 = (...v) => u8(...v.flatMap(n => [n >>> 24, n >> 16 & 255, n >> 8 & 255, n & 255]));
const text = s => u8(...Array.from(s, c => c.charCodeAt(0)));
function cat(parts) { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; }
const box = (name, ...parts) => { const body = cat(parts); return cat([u32(body.length + 8), text(name), body]); };
const full = (name, flags, ...parts) => box(name, u32(flags), ...parts); // version 0
const MATRIX = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);

// How the colours were turned into brightness and colour difference, so that a player turns them back the same way
const PRIMARIES = { bt709: 1, bt470bg: 5, smpte170m: 6 }, TRANSFER = { bt709: 1, smpte170m: 6, 'iec61966-2-1': 13 }, MIX = { rgb: 0, bt709: 1, bt470bg: 5, smpte170m: 6 };
function colr(c) {
  const p = PRIMARIES[c?.primaries], t = TRANSFER[c?.transfer], m = MIX[c?.matrix]; if (p === undefined || t === undefined || m === undefined) return new Uint8Array(0);
  return box('colr', text('nclx'), u16(p, t, m), u8(c.fullRange ? 128 : 0));
}

// `samples` are { data, key }, in the order in which they are shown; `description` is the avcC record.
export function mp4({ samples, description, width, height, fps, colorSpace }) {
  const n = samples.length, scale = fps * TICKS, long = n * TICKS, avcC = new Uint8Array(ArrayBuffer.isView(description) ? description.buffer.slice(description.byteOffset, description.byteOffset + description.byteLength) : description.slice(0));
  const keys = samples.flatMap((s, i) => s.key ? [i + 1] : []), data = samples.reduce((sum, s) => sum + s.data.length, 0);
  const ftyp = box('ftyp', text('isom'), u32(512), text('isomiso2avc1mp41'));
  const moov = start => box('moov',
    full('mvhd', 0, u32(0, 0, scale, long, 0x10000), u16(0x100, 0), u32(0, 0), MATRIX, u32(0, 0, 0, 0, 0, 0), u32(2)),
    box('trak',
      full('tkhd', 3, u32(0, 0, 1, 0, long, 0, 0), u16(0, 0, 0, 0), MATRIX, u32(width * 65536, height * 65536)),
      box('mdia',
        full('mdhd', 0, u32(0, 0, scale, long), u16(0x55c4, 0)),
        full('hdlr', 0, u32(0), text('vide'), u32(0, 0, 0), text('Video\0')),
        box('minf',
          full('vmhd', 1, u16(0, 0, 0, 0)),
          box('dinf', full('dref', 0, u32(1), full('url ', 1))),
          box('stbl',
            full('stsd', 0, u32(1), box('avc1', u8(0, 0, 0, 0, 0, 0), u16(1), u32(0, 0, 0, 0), u16(width, height), u32(0x480000, 0x480000, 0), u16(1), new Uint8Array(32), u16(24, 0xffff), box('avcC', avcC), colr(colorSpace))),
            full('stts', 0, u32(1, n, TICKS)),
            full('stss', 0, u32(keys.length, ...keys)),
            full('stsc', 0, u32(1, 1, n, 1)),
            full('stsz', 0, u32(0, n), cat(samples.map(s => u32(s.data.length)))),
            full('stco', 0, u32(1, start)))))));
  const head = moov(ftyp.length + moov(0).length + 8);
  return new Blob([ftyp, head, u32(data + 8), text('mdat'), ...samples.map(s => s.data)], { type: 'video/mp4' });
}
