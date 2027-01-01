import { textOf } from './letters.js';
// Reads the parts of a zip file, which is what Word documents and PowerPoint files are. Only the parts asked for are unpacked.
const MOST = 4e8, ALL = 1.2e9; // bytes that one part, and all that is unpacked of a file, may come to; a small file can be made to unpack without end
export async function unzip(blob) {
  const from = Math.max(0, blob.size - 65557), end = new DataView(await blob.slice(from).arrayBuffer()); let at = end.byteLength - 22; while (at >= 0 && end.getUint32(at, true) !== 0x06054b50) at--;
  if (at < 0) throw new Error('The file is not complete'); let size = end.getUint32(at + 12, true), start = end.getUint32(at + 16, true);
  // Some programs write sizes and places the long way, also for small files
  const long = (d, i) => Number(d.getBigUint64(i, true)); if (at >= 20 && end.getUint32(at - 20, true) === 0x07064b50) { const where = long(end, at - 12), d = new DataView(await blob.slice(where, where + 56).arrayBuffer()); if (d.byteLength === 56 && d.getUint32(0, true) === 0x06064b50) { size = long(d, 40); start = long(d, 48); } }
  const dir = new DataView(await blob.slice(start, start + size).arrayBuffer()), parts = new Map(), text = new TextDecoder();
  for (let i = 0; i + 46 <= dir.byteLength && dir.getUint32(i, true) === 0x02014b50;) { const n = dir.getUint16(i + 28, true); const p = { way: dir.getUint16(i + 10, true), packed: dir.getUint32(i + 20, true), full: dir.getUint32(i + 24, true), at: dir.getUint32(i + 42, true) };
    for (let j = i + 46 + n, stop = j + dir.getUint16(i + 30, true); j + 4 <= stop; j += 4 + dir.getUint16(j + 2, true)) if (dir.getUint16(j, true) === 1) { let k = j + 4; for (const key of ['full', 'packed', 'at']) if (p[key] === 0xffffffff) { p[key] = long(dir, k); k += 8; } }
    parts.set(text.decode(new Uint8Array(dir.buffer, i + 46, n)).replace(/\\/g, '/').toLowerCase(), p); i += 46 + n + dir.getUint16(i + 30, true) + dir.getUint16(i + 32, true); }
  let left = ALL; const measured = () => { let n = 0; return new TransformStream({ transform(b, to) { n += b.byteLength; left -= b.byteLength; if (n > MOST || left < 0) throw new Error('The file is too large when it is unpacked'); to.enqueue(b); } }); };
  async function part(name) {
    const p = parts.get(name.toLowerCase()); if (!p) return null; if (p.full > MOST) throw new Error('A part of the file is too large'); const head = new DataView(await blob.slice(p.at, p.at + 30).arrayBuffer()), data = p.at + 30 + head.getUint16(26, true) + head.getUint16(28, true), raw = blob.slice(data, data + p.packed);
    if (p.way === 0) return raw; if (p.way !== 8) throw new Error('A part of the file is packed in an unknown way'); return new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw')).pipeThrough(measured())).blob();
  }
  // A part that cannot be read costs only itself. Some programs write letters that XML does not allow; they are taken out and it is read again.
  const parse = s => { const d = new DOMParser().parseFromString(s, 'application/xml'); return d.querySelector('parsererror') ? null : d.documentElement; }, fine = v => v === 9 || v === 10 || v === 13 || v >= 32 && v < 0xd800 || v >= 0xe000 && v < 0xfffe || v >= 0x10000 && v <= 0x10ffff;
  const xml = async name => {
    try { const b = await part(name); if (!b) return null; const s = await textOf(b); return parse(s) ?? parse(s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '').replace(/&#(x[\da-f]+|\d+);/gi, (m, v) => fine(Number(v[0] === 'x' || v[0] === 'X' ? '0' + v : v)) ? m : '')); }
    catch (err) { if (/too large/.test(err.message)) throw err; console.warn(`A part was left out: ${err.message}`); return null; }
  };
  // What a part refers to: its pictures, links and so on, by their ids
  async function relations(name) {
    const cut = name.lastIndexOf('/') + 1, folder = name.slice(0, cut), out = new Map(), root = await xml(`${folder}_rels/${name.slice(cut)}.rels`);
    for (const r of root?.children ?? []) { const target = r.getAttribute('Target') ?? '', outside = r.getAttribute('TargetMode') === 'External'; out.set(r.getAttribute('Id'), { type: (r.getAttribute('Type') ?? '').split('/').pop(), outside, target: outside ? target : new URL(target, `http://a/${folder}`).pathname.slice(1).split('/').map(decodeURIComponent).join('/') }); }
    return out;
  }
  const maybe = name => part(name).catch(err => { console.warn(`A picture was left out: ${err.message}`); return null; }); // one that is damaged does not keep the rest from being read
  return { maybe, has: name => parts.has(name.toLowerCase()), names: () => [...parts.keys()], part, xml, relations };
}

/* Finding one's way in the XML, whatever its prefixes are */
export const kids = (e, name) => { const out = []; for (const c of e?.children ?? []) if (!name || c.localName === name) out.push(c); return out; };
export const kid = (e, ...path) => { for (const name of path) { let found = null; for (const c of e?.children ?? []) if (c.localName === name) { found = c; break; } if (!found) return null; e = found; } return e ?? null; };
export const attr = (e, name) => { if (!e) return null; for (const a of e.attributes) if (a.localName === name) return a.value; return null; };
export const num = (e, name, other = 0) => { const v = parseFloat(attr(e, name)); return Number.isFinite(v) ? v : other; };
export const all = (e, name) => e ? [...e.getElementsByTagNameNS('*', name)] : [];
