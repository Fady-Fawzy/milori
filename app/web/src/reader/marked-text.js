// Turns selected text into highlighter lines: one for each run of words on a line, as high as its letters, at any angle.
const AWAY = 1.5; // a wider gap than this, in letter heights, is another column

function* pieces(range) { // every bit of selected text with the element it stands in
  const root = range.commonAncestorContainer, walk = document.createTreeWalker(root.nodeType === 3 ? root.parentNode : root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const box = n.parentElement; if (!box.closest('.text') || !range.intersectsNode(n)) continue;
    const a = n === range.startContainer ? range.startOffset : 0, b = n === range.endContainer ? range.endOffset : n.length;
    if (n.data.slice(a, b).trim()) yield { n, a, b, box };
  }
}

// Answers with a list of { page, pts, width } in points on the unrotated page.
export function linesOf(range, viewport) {
  viewport.look(); const out = [], part = document.createRange(); let run = null;
  const end = () => { if (!run) return; const { page, d: [dx, dy], u0, u1, v0, v1 } = run, v = (v0 + v1) / 2, pad = (v1 - v0) * .06; out.push({ page, width: v1 - v0, pts: [u0 - pad, u1 + pad].flatMap(u => [u * dx - v * dy, u * dy + v * dx, .5]) }); run = null; };
  for (const { n, a, b, box } of pieces(range)) {
    part.setStart(n, a); part.setEnd(n, b);
    const page = +box.closest('.page').dataset.page, tall = parseFloat(box.style.fontSize), h = tall * viewport.scale, turn = (/rotate\(([-\d.]+)deg/.exec(box.style.transform)?.[1] ?? 0) * Math.PI / 180, cos = Math.cos(turn), sin = Math.sin(turn);
    for (const r of part.getClientRects()) {
      // What Brave gives is the upright box around the words. Their length is worked out back from it when they lie at an angle.
      const long = Math.abs(cos) > .7 ? (r.width - h * Math.abs(sin)) / Math.abs(cos) : (r.height - h * Math.abs(cos)) / Math.abs(sin); if (!(long > .5)) continue;
      const x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2, p = viewport.pointOn(page, x - long / 2 * cos, y - long / 2 * sin), q = viewport.pointOn(page, x + long / 2 * cos, y + long / 2 * sin);
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]), d = [(q[0] - p[0]) / l, (q[1] - p[1]) / l], u0 = p[0] * d[0] + p[1] * d[1], u1 = u0 + l, v = p[1] * d[0] - p[0] * d[1], v0 = v - tall * .5, v1 = v + tall * .64; // a little lower than the letters' box, for the tails of g and y
      const same = run && run.page === page && run.d[0] * d[0] + run.d[1] * d[1] > .999 && Math.min(run.v1, v1) - Math.max(run.v0, v0) > .5 * Math.min(run.v1 - run.v0, v1 - v0) && u0 - run.u1 < AWAY * tall && run.u0 - u1 < AWAY * tall;
      if (same) { run.u0 = Math.min(run.u0, u0); run.u1 = Math.max(run.u1, u1); run.v0 = Math.min(run.v0, v0); run.v1 = Math.max(run.v1, v1); }
      else { end(); run = { page, d, u0, u1, v0, v1 }; }
    }
  }
  end(); return out;
}
