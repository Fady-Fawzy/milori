// Strokes on their way to or from a worker: what is said about all of them in one piece of text, and their positions in
// one block of memory, which is handed over instead of copied. Hundreds of small things in a message would hold up the
// page when an eraser is lifted. `dels` are strokes that are gone, as [page, id].
export function pack(strokes, dels = []) {
  let n = 0; for (const s of strokes) n += s.pts.length;
  const pts = new Float32Array(n); let at = 0; for (const s of strokes) { pts.set(s.pts, at); at += s.pts.length; }
  return { text: JSON.stringify([strokes.map(({ pts, ...s }) => ({ ...s, n: pts.length })), dels]), pts };
}
// The positions stay in the block. Before a stroke goes to the disk they need to be its `own`: a copy of a part copies the whole block.
export function unpack({ text, pts }, own = false) {
  const [strokes, dels] = JSON.parse(text); let at = 0;
  return { puts: strokes.map(({ n, ...s }) => ({ ...s, pts: own ? pts.slice(at, at += n) : pts.subarray(at, at += n) })), dels };
}
