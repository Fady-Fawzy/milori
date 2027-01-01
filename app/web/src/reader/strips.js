// Hands a finished picture to the graphics chip as thin strips, with room between them.
// As one piece, a page held the chip for 5 to 60 ms, mostly finding memory for it, and every frame due in that time
// was late. Small pieces come from memory that is kept ready.
const PIXELS = 4e5;

export async function toStrips(canvas, context, wanted) {
  const { width, height } = canvas, rows = Math.max(16, Math.floor(PIXELS / width)), strips = [];
  for (let y = 0; y < height; y += rows) {
    if (!wanted()) { for (const s of strips) s.bitmap.close(); return null; }
    const h = Math.min(rows + 1, height - y); // one row is shared with the next strip, so no gap can open while zooming
    const c = new OffscreenCanvas(width, h);
    c.getContext('2d', { alpha: false }).putImageData(context.getImageData(0, y, width, h), 0, 0);
    strips.push({ y, bitmap: c.transferToImageBitmap() });
    await new Promise(r => setTimeout(r, 1));
  }
  return { width, height, strips };
}
