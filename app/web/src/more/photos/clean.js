// Pure image cleaning for photographed pages: finds the sheet, rectifies perspective, measures skew, whitens uneven lighting, and judges whether a picture is a page.
// Self-contained ES module: no imports, no DOM, no eval, no network, deterministic typed-array loops only.

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const clamp255 = v => (v < 0 ? 0 : v > 255 ? 255 : v + 0.5 | 0);

// Downsample RGBA to compact RGB and luminance planes (transparent counts as white).
function reduce(rgba, w, h, maxSide) {
  const long = Math.max(w, h);
  const scale = long > maxSide ? maxSide / long : 1;
  const sw = Math.max(1, Math.round(w * scale));
  const sh = Math.max(1, Math.round(h * scale));
  const n = sw * sh;
  const lum = new Uint8Array(n);
  const cr = new Uint8Array(n), cg = new Uint8Array(n), cb = new Uint8Array(n);
  const stepX = w / sw, stepY = h / sh;
  for (let y = 0; y < sh; y++) {
    const y0 = Math.floor(y * stepY), y1 = Math.max(y0 + 1, Math.min(h, Math.floor((y + 1) * stepY)));
    const rowStep = Math.max(1, (y1 - y0) >> 1);
    for (let x = 0; x < sw; x++) {
      const x0 = Math.floor(x * stepX), x1 = Math.max(x0 + 1, Math.min(w, Math.floor((x + 1) * stepX)));
      const colStep = Math.max(1, (x1 - x0) >> 1);
      let sr = 0, sg = 0, sb = 0, cnt = 0;
      for (let yy = y0; yy < y1; yy += rowStep) {
        let idx = (yy * w + x0) * 4;
        for (let xx = x0; xx < x1; xx += colStep, idx += colStep * 4) {
          const a = rgba[idx + 3];
          if (a === 255) {
            sr += rgba[idx]; sg += rgba[idx + 1]; sb += rgba[idx + 2];
          } else {
            const inv = 255 - a;
            sr += (rgba[idx] * a + 255 * inv + 127) / 255 | 0;
            sg += (rgba[idx + 1] * a + 255 * inv + 127) / 255 | 0;
            sb += (rgba[idx + 2] * a + 255 * inv + 127) / 255 | 0;
          }
          cnt++;
        }
      }
      const r = (sr / cnt + 0.5) | 0, g = (sg / cnt + 0.5) | 0, b = (sb / cnt + 0.5) | 0;
      const o = y * sw + x;
      cr[o] = r; cg[o] = g; cb[o] = b;
      lum[o] = (77 * r + 150 * g + 29 * b + 128) >> 8;
    }
  }
  return { sw, sh, lum, r: cr, g: cg, b: cb, sx: w / sw, sy: h / sh };
}

// Fast separable 5-tap Gaussian blur [1, 4, 6, 4, 1] / 16 on a Uint8Array plane.
function blur5(src, w, h, passes = 1) {
  let a = new Uint8Array(src), b = new Uint8Array(w * h);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const xm2 = x > 1 ? x - 2 : 0, xm1 = x > 0 ? x - 1 : 0;
        const xp1 = x + 1 < w ? x + 1 : w - 1, xp2 = x + 2 < w ? x + 2 : w - 1;
        b[row + x] = (a[row + xm2] + (a[row + xm1] << 2) + a[row + x] * 6 + (a[row + xp1] << 2) + a[row + xp2] + 8) >> 4;
      }
    }
    for (let y = 0; y < h; y++) {
      const ym2 = (y > 1 ? y - 2 : 0) * w, ym1 = (y > 0 ? y - 1 : 0) * w;
      const y0 = y * w;
      const yp1 = (y + 1 < h ? y + 1 : h - 1) * w, yp2 = (y + 2 < h ? y + 2 : h - 1) * w;
      for (let x = 0; x < w; x++) {
        a[y0 + x] = (b[ym2 + x] + (b[ym1 + x] << 2) + b[y0 + x] * 6 + (b[yp1 + x] << 2) + b[yp2 + x] + 8) >> 4;
      }
    }
  }
  return a;
}

// Order 4 corners as [topLeft, topRight, bottomRight, bottomLeft] in clockwise screen order.
function orderCorners(pts) {
  let cx = 0, cy = 0;
  for (let i = 0; i < 4; i++) { cx += pts[i][0]; cy += pts[i][1]; }
  cx *= 0.25; cy *= 0.25;
  const sorted = pts.slice().sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  // Top-left minimizes x + y (or closest to top-left quadrant); pick index with smallest x + y.
  let best = 0, bestSum = Infinity;
  for (let i = 0; i < 4; i++) {
    const s = sorted[i][0] + sorted[i][1];
    if (s < bestSum) { bestSum = s; best = i; }
  }
  const out = [sorted[best], sorted[(best + 1) & 3], sorted[(best + 2) & 3], sorted[(best + 3) & 3]];
  // Ensure clockwise orientation in screen coordinates (positive signed area).
  const area2 = (out[1][0] - out[0][0]) * (out[2][1] - out[0][1]) - (out[1][1] - out[0][1]) * (out[2][0] - out[0][0]);
  if (area2 < 0) { const t = out[1]; out[1] = out[3]; out[3] = t; }
  return out;
}

function quadArea(c) {
  let a = 0;
  for (let i = 0; i < 4; i++) {
    const p = c[i], q = c[(i + 1) & 3];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a) * 0.5;
}

function lineIntersect(a, b) {
  const det = a.cos * b.sin - a.sin * b.cos;
  if (Math.abs(det) < 0.2) return null;
  return [(a.rho * b.sin - b.rho * a.sin) / det, (a.cos * b.rho - b.cos * a.rho) / det];
}

// Clip polygon against the rectangle [0, w] x [0, h] to measure visible area inside the photo.
function clippedArea(poly, w, h) {
  let pts = poly;
  const planes = [
    [1, 0, 0], [-1, 0, w], [0, 1, 0], [0, -1, h],
  ];
  for (let k = 0; k < 4; k++) {
    const [nx, ny, d] = planes[k];
    const next = [];
    const n = pts.length;
    if (!n) return 0;
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % n];
      const da = nx * a[0] + ny * a[1] + d;
      const db = nx * b[0] + ny * b[1] + d;
      if (da >= 0) {
        next.push(a);
        if (db < 0) { const t = da / (da - db); next.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
      } else if (db >= 0) {
        const t = da / (da - db);
        next.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    }
    pts = next;
  }
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    area += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(area) * 0.5;
}

// Robustly fit a straight line (cos*x + sin*y = rho) to weighted edge points near an initial segment.
function refineSide(p0, p1, gx, gy, mag, w, h) {
  const dx = p1[0] - p0[0], dy = p1[1] - p0[1], len = Math.hypot(dx, dy);
  if (len < 16) return null;
  const tx = dx / len, ty = dy / len;
  const nx = -ty, ny = tx;
  const xs = [], ys = [], ws = [];
  const steps = Math.min(120, Math.max(24, len | 0));
  for (let i = 2; i < steps - 2; i++) {
    const f = i / steps;
    const bx = p0[0] + dx * f, by = p0[1] + dy * f;
    let bestM = 0, bestX = 0, bestY = 0;
    for (let d = -5; d <= 5; d++) {
      const px = Math.round(bx + nx * d), py = Math.round(by + ny * d);
      if (px < 1 || px >= w - 1 || py < 1 || py >= h - 1) continue;
      const o = py * w + px, m = mag[o];
      if (m <= bestM) continue;
      const align = Math.abs((gx[o] * nx + gy[o] * ny) / (m + 1e-6));
      if (align < 0.78) continue;
      const score = m * align;
      if (score > bestM) { bestM = score; bestX = px; bestY = py; }
    }
    if (bestM > 14) {
      // Subpixel peak refinement along normal using neighbors.
      const o = bestY * w + bestX;
      const x1 = clamp(Math.round(bestX - nx), 1, w - 2), y1 = clamp(Math.round(bestY - ny), 1, h - 2);
      const x2 = clamp(Math.round(bestX + nx), 1, w - 2), y2 = clamp(Math.round(bestY + ny), 1, h - 2);
      const m0 = mag[y1 * w + x1], m1 = mag[o], m2 = mag[y2 * w + x2];
      const denom = m0 - 2 * m1 + m2;
      const off = Math.abs(denom) > 1e-3 ? clamp(0.5 * (m0 - m2) / denom, -0.5, 0.5) : 0;
      xs.push(bestX + nx * off);
      ys.push(bestY + ny * off);
      ws.push(Math.min(bestM, 90));
    }
  }
  if (xs.length < 10) return null;
  // Iteratively reweighted total least squares (2 passes of Huber weights).
  let lnx = nx, lny = ny, rho = nx * p0[0] + ny * p0[1];
  const n = xs.length;
  for (let pass = 0; pass < 3; pass++) {
    let sw = 0, mx = 0, my = 0;
    for (let i = 0; i < n; i++) {
      let wt = ws[i];
      if (pass > 0) {
        const dist = Math.abs(lnx * xs[i] + lny * ys[i] - rho);
        if (dist > 3.5) wt = 0;
        else if (dist > 1.0) wt /= dist;
      }
      sw += wt; mx += wt * xs[i]; my += wt * ys[i];
    }
    if (sw < 1e-3) return null;
    mx /= sw; my /= sw;
    let sxx = 0, sxy = 0, syy = 0;
    for (let i = 0; i < n; i++) {
      let wt = ws[i];
      if (pass > 0) {
        const dist = Math.abs(lnx * xs[i] + lny * ys[i] - rho);
        if (dist > 3.5) wt = 0;
        else if (dist > 1.0) wt /= dist;
      }
      const vx = xs[i] - mx, vy = ys[i] - my;
      sxx += wt * vx * vx; sxy += wt * vx * vy; syy += wt * vy * vy;
    }
    const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy) + Math.PI * 0.5;
    lnx = Math.cos(ang); lny = Math.sin(ang);
    rho = lnx * mx + lny * my;
  }
  return { cos: lnx, sin: lny, rho };
}

// Fast separable 3-tap morphological closing (dilate then erode, radius 1): erases thin text and ruled lines without erasing table patterns or shifting sheet edges.
function close3(src, w, h) {
  const n = w * h;
  const a = new Uint8Array(n), b = new Uint8Array(n);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let m = src[row + x];
      if (x > 0 && src[row + x - 1] > m) m = src[row + x - 1];
      if (x + 1 < w && src[row + x + 1] > m) m = src[row + x + 1];
      a[row + x] = m;
    }
  }
  for (let y = 0; y < h; y++) {
    const ym1 = (y > 0 ? y - 1 : 0) * w, y0 = y * w, yp1 = (y + 1 < h ? y + 1 : h - 1) * w;
    for (let x = 0; x < w; x++) {
      let m = a[y0 + x];
      if (a[ym1 + x] > m) m = a[ym1 + x];
      if (a[yp1 + x] > m) m = a[yp1 + x];
      b[y0 + x] = m;
    }
  }
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let m = b[row + x];
      if (x > 0 && b[row + x - 1] < m) m = b[row + x - 1];
      if (x + 1 < w && b[row + x + 1] < m) m = b[row + x + 1];
      a[row + x] = m;
    }
  }
  for (let y = 0; y < h; y++) {
    const ym1 = (y > 0 ? y - 1 : 0) * w, y0 = y * w, yp1 = (y + 1 < h ? y + 1 : h - 1) * w;
    for (let x = 0; x < w; x++) {
      let m = a[y0 + x];
      if (a[ym1 + x] < m) m = a[ym1 + x];
      if (a[yp1 + x] < m) m = a[yp1 + x];
      b[y0 + x] = m;
    }
  }
  return b;
}

// Fast O(N) separable box blur using a sliding window sum.
function boxBlur(src, w, h, rad, passes = 2) {
  let a = new Uint8Array(src), b = new Uint8Array(w * h);
  const win = rad * 2 + 1, inv = 1 / win;
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let sum = a[row] * (rad + 1);
      for (let k = 1; k <= rad; k++) sum += a[row + (k < w ? k : w - 1)];
      for (let x = 0; x < w; x++) {
        b[row + x] = (sum * inv + 0.5) | 0;
        const add = x + rad + 1 < w ? x + rad + 1 : w - 1;
        const sub = x - rad > 0 ? x - rad : 0;
        sum += a[row + add] - a[row + sub];
      }
    }
    for (let x = 0; x < w; x++) {
      let sum = b[x] * (rad + 1);
      for (let k = 1; k <= rad; k++) sum += b[(k < h ? k : h - 1) * w + x];
      for (let y = 0; y < h; y++) {
        a[y * w + x] = (sum * inv + 0.5) | 0;
        const add = y + rad + 1 < h ? y + rad + 1 : h - 1;
        const sub = y - rad > 0 ? y - rad : 0;
        sum += b[add * w + x] - b[sub * w + x];
      }
    }
  }
  return a;
}

export function findSheet(rgba, w, h) {
  if (!rgba || w < 32 || h < 32 || rgba.length < w * h * 4) return null;
  const { sw, sh, lum, r, g, b, sx, sy } = reduce(rgba, w, h, 420);
  if (sw < 24 || sh < 24) return null;
  const n = sw * sh;

  // 3x3 morphological closing removes thin text and ruled lines while preserving table patterns and sheet borders.
  const cl = close3(lum, sw, sh), cr = close3(r, sw, sh), cg = close3(g, sw, sh), cb = close3(b, sw, sh);
  const l1 = blur5(cl, sw, sh, 1);
  const r1 = blur5(cr, sw, sh, 1), g1 = blur5(cg, sw, sh, 1), b1 = blur5(cb, sw, sh, 1);
  // Smooth luminance, colour, and texture with Gaussian passes so Sobel NMS finds sharp single-pixel sheet edges.
  const l2 = blur5(cl, sw, sh, 3);
  const r2 = blur5(cr, sw, sh, 3), g2 = blur5(cg, sw, sh, 3), b2 = blur5(cb, sw, sh, 3);

  const tex = new Uint8Array(n); // local gradient activity on lightly denoised luminance (high on patterned tables, near zero on noisy paper)
  for (let y = 1; y < sh - 1; y++) {
    const row = y * sw;
    for (let x = 1; x < sw - 1; x++) {
      const o = row + x;
      tex[o] = clamp255(Math.abs(l1[o] - l1[o - 1]) + Math.abs(l1[o] - l1[o - sw]));
    }
    tex[row] = tex[row + 1]; tex[row + sw - 1] = tex[row + sw - 2];
  }
  for (let x = 0; x < sw; x++) { tex[x] = tex[sw + x]; tex[(sh - 1) * sw + x] = tex[(sh - 2) * sw + x]; }
  // Wide smoothing merges checkerboard/stripe tile borders into a flat high-texture table field.
  const texSmooth = boxBlur(tex, sw, sh, 8, 2);

  // Shadow-invariant paper-vs-table likelihood map: uses chromaticity (tint) and brightness-normalised texture
  // plus local-illumination-compensated lightness so a shadow across the sheet does not erase the sheet boundary.
  const localIllum = boxBlur(l2, sw, sh, Math.max(18, Math.round(Math.min(sw, sh) * 0.09)), 1);
  let bL = 0, bTint = 0, bT = 0, bN = 0;
  const rimX = Math.max(4, (sw * 0.04) | 0), rimY = Math.max(4, (sh * 0.04) | 0);
  for (let y = 0; y < sh; y += 2) {
    for (let x = 0; x < sw; x += 2) {
      if (x >= rimX && x < sw - rimX && y >= rimY && y < sh - rimY) continue;
      const o = y * sw + x;
      bL += l2[o] / Math.max(24, localIllum[o]);
      bTint += (b2[o] - r2[o]) / Math.max(30, r2[o] + g2[o] + b2[o]);
      bT += texSmooth[o] / Math.max(40, l2[o]);
      bN++;
    }
  }
  bL /= bN; bTint /= bN; bT /= bN;

  // Estimate paper appearance from the brightest, smoothest interior pixels.
  let pL = 0, pTint = 0, pT = 0, pN = 0;
  const inIdx = [];
  for (let y = (sh * 0.18) | 0; y < (sh * 0.82) | 0; y += 3) {
    for (let x = (sw * 0.18) | 0; x < (sw * 0.82) | 0; x += 3) inIdx.push(y * sw + x);
  }
  inIdx.sort((a, b) => (l2[b] / Math.max(24, localIllum[b]) - texSmooth[b] * 0.04) - (l2[a] / Math.max(24, localIllum[a]) - texSmooth[a] * 0.04));
  const topK = Math.max(12, (inIdx.length * 0.35) | 0);
  for (let k = 0; k < topK; k++) {
    const o = inIdx[k];
    pL += l2[o] / Math.max(24, localIllum[o]);
    pTint += (b2[o] - r2[o]) / Math.max(30, r2[o] + g2[o] + b2[o]);
    pT += texSmooth[o] / Math.max(40, l2[o]);
    pN++;
  }
  if (pN > 0) { pL /= pN; pTint /= pN; pT /= pN; }

  const dL = (pL - bL) * 180, dTi = (pTint - bTint) * 900, dTe = (bT - pT) * 900;
  const sepLen = Math.hypot(dL, dTi, dTe);
  const pmap = new Uint8Array(n);
  if (sepLen > 12) {
    const invSep = 1 / sepLen;
    const uL = dL * invSep, uTi = dTi * invSep, uTe = dTe * invSep;
    const midL = (pL + bL) * 0.5, midTi = (pTint + bTint) * 0.5, midTe = (pT + bT) * 0.5;
    for (let i = 0; i < n; i++) {
      const fL = (l2[i] / Math.max(24, localIllum[i]) - midL) * 180;
      const fTi = ((b2[i] - r2[i]) / Math.max(30, r2[i] + g2[i] + b2[i]) - midTi) * 900;
      const fTe = (midTe - texSmooth[i] / Math.max(40, l2[i])) * 900;
      const proj = fL * uL + fTi * uTi + fTe * uTe;
      pmap[i] = clamp255((proj / Math.max(12, sepLen * 0.45)) * 115 + 128);
    }
  }
  const pmapS = blur5(pmap, sw, sh, 2);

  // Macroscopic Sobel gradients (for Hough line voting) and sharper gradients (for subpixel refinement).
  const gx = new Float32Array(n), gy = new Float32Array(n), mag = new Float32Array(n);
  const rgx = new Float32Array(n), rgy = new Float32Array(n), rmag = new Float32Array(n);
  const tgx = new Float32Array(n), tgy = new Float32Array(n), tmag = new Float32Array(n);
  const pgx = new Float32Array(n), pgy = new Float32Array(n), pmag = new Float32Array(n);

  for (let y = 1; y < sh - 1; y++) {
    const row = y * sw, up = row - sw, dn = row + sw;
    for (let x = 1; x < sw - 1; x++) {
      const o = row + x;
      // Blurred appearance gradient (luminance + R/G/B)
      const lx = (-l2[up + x - 1] + l2[up + x + 1] - 2 * l2[row + x - 1] + 2 * l2[row + x + 1] - l2[dn + x - 1] + l2[dn + x + 1]) * 0.25;
      const ly = (-l2[up + x - 1] - 2 * l2[up + x] - l2[up + x + 1] + l2[dn + x - 1] + 2 * l2[dn + x] + l2[dn + x + 1]) * 0.25;
      const rx = (-r2[up + x - 1] + r2[up + x + 1] - 2 * r2[row + x - 1] + 2 * r2[row + x + 1] - r2[dn + x - 1] + r2[dn + x + 1]) * 0.25;
      const ry = (-r2[up + x - 1] - 2 * r2[up + x] - r2[up + x + 1] + r2[dn + x - 1] + 2 * r2[dn + x] + r2[dn + x + 1]) * 0.25;
      const gx_ = (-g2[up + x - 1] + g2[up + x + 1] - 2 * g2[row + x - 1] + 2 * g2[row + x + 1] - g2[dn + x - 1] + g2[dn + x + 1]) * 0.25;
      const gy_ = (-g2[up + x - 1] - 2 * g2[up + x] - g2[up + x + 1] + g2[dn + x - 1] + 2 * g2[dn + x] + g2[dn + x + 1]) * 0.25;
      const bx_ = (-b2[up + x - 1] + b2[up + x + 1] - 2 * b2[row + x - 1] + 2 * b2[row + x + 1] - b2[dn + x - 1] + b2[dn + x + 1]) * 0.25;
      const by_ = (-b2[up + x - 1] - 2 * b2[up + x] - b2[up + x + 1] + b2[dn + x - 1] + 2 * b2[dn + x] + b2[dn + x + 1]) * 0.25;
      let bx0 = lx, by0 = ly, bm0 = Math.hypot(lx, ly);
      const rm = Math.hypot(rx, ry), gm = Math.hypot(gx_, gy_), bm = Math.hypot(bx_, by_);
      if (rm > bm0) { bx0 = rx; by0 = ry; bm0 = rm; }
      if (gm > bm0) { bx0 = gx_; by0 = gy_; bm0 = gm; }
      if (bm > bm0) { bx0 = bx_; by0 = by_; bm0 = bm; }
      gx[o] = bx0; gy[o] = by0; mag[o] = bm0;

      // Texture-transition gradient (separate cue for patterned light tables)
      const tx = (-texSmooth[up + x - 1] + texSmooth[up + x + 1] - 2 * texSmooth[row + x - 1] + 2 * texSmooth[row + x + 1] - texSmooth[dn + x - 1] + texSmooth[dn + x + 1]) * 0.25;
      const ty = (-texSmooth[up + x - 1] - 2 * texSmooth[up + x] - texSmooth[up + x + 1] + texSmooth[dn + x - 1] + 2 * texSmooth[dn + x] + texSmooth[dn + x + 1]) * 0.25;
      tgx[o] = tx; tgy[o] = ty; tmag[o] = Math.hypot(tx, ty);

      // Paper-vs-table region boundary gradient (clean 4-sided silhouette even on checkerboard or striped tables)
      const px_ = (-pmapS[up + x - 1] + pmapS[up + x + 1] - 2 * pmapS[row + x - 1] + 2 * pmapS[row + x + 1] - pmapS[dn + x - 1] + pmapS[dn + x + 1]) * 0.25;
      const py_ = (-pmapS[up + x - 1] - 2 * pmapS[up + x] - pmapS[up + x + 1] + pmapS[dn + x - 1] + 2 * pmapS[dn + x] + pmapS[dn + x + 1]) * 0.25;
      pgx[o] = px_; pgy[o] = py_; pmag[o] = Math.hypot(px_, py_);

      // Sharper gradient for subpixel corner refinement
      const slx = (-l1[up + x - 1] + l1[up + x + 1] - 2 * l1[row + x - 1] + 2 * l1[row + x + 1] - l1[dn + x - 1] + l1[dn + x + 1]) * 0.25;
      const sly = (-l1[up + x - 1] - 2 * l1[up + x] - l1[up + x + 1] + l1[dn + x - 1] + 2 * l1[dn + x] + l1[dn + x + 1]) * 0.25;
      const sbx = (-b1[up + x - 1] + b1[up + x + 1] - 2 * b1[row + x - 1] + 2 * b1[row + x + 1] - b1[dn + x - 1] + b1[dn + x + 1]) * 0.25;
      const sby = (-b1[up + x - 1] - 2 * b1[up + x] - b1[up + x + 1] + b1[dn + x - 1] + 2 * b1[dn + x] + b1[dn + x + 1]) * 0.25;
      const srx = (-r1[up + x - 1] + r1[up + x + 1] - 2 * r1[row + x - 1] + 2 * r1[row + x + 1] - r1[dn + x - 1] + r1[dn + x + 1]) * 0.25;
      const sry = (-r1[up + x - 1] - 2 * r1[up + x] - r1[up + x + 1] + r1[dn + x - 1] + 2 * r1[dn + x] + r1[dn + x + 1]) * 0.25;
      let sx0 = slx, sy0 = sly, sm0 = Math.hypot(slx, sly);
      const sbm = Math.hypot(sbx, sby), srm = Math.hypot(srx, sry);
      if (sbm > sm0) { sx0 = sbx; sy0 = sby; sm0 = sbm; }
      if (srm > sm0) { sx0 = srx; sy0 = sry; sm0 = srm; }
      rgx[o] = sx0; rgy[o] = sy0; rmag[o] = sm0;
    }
  }

  // Gradient-oriented Hough voting from both appearance edges and texture-drop edges (each with its own adaptive threshold).
  const NTH = 180;
  const diag = Math.ceil(Math.hypot(sw, sh));
  const rhoStep = 2;
  const NRHO = Math.ceil((2 * diag) / rhoStep) + 1;
  const rhoOff = diag;
  const cosT = new Float32Array(NTH), sinT = new Float32Array(NTH);
  for (let t = 0; t < NTH; t++) { const a = t * Math.PI / NTH; cosT[t] = Math.cos(a); sinT[t] = Math.sin(a); }

  const probe = Math.max(6, Math.round(Math.min(sw, sh) * 0.025));

  function voteEdges(egx, egy, emag, minThr, scaleBoost, stepCheck, signFlip, hPos, hNeg) {
    const nms = new Float32Array(n);
    const hist = new Uint32Array(256);
    let edgeTotal = 0;
    for (let y = 2; y < sh - 2; y++) {
      const row = y * sw;
      for (let x = 2; x < sw - 2; x++) {
        const o = row + x, m = emag[o];
        if (m < minThr) continue;
        const inv = 1 / m, dx = egx[o] * inv, dy = egy[o] * inv;
        const sx1 = dx > 0.38 ? 1 : dx < -0.38 ? -1 : 0;
        const sy1 = dy > 0.38 ? 1 : dy < -0.38 ? -1 : 0;
        if (m >= emag[(y + sy1) * sw + x + sx1] && m >= emag[(y - sy1) * sw + x - sx1]) {
          nms[o] = m;
          const b_ = Math.min(255, (m * scaleBoost) | 0);
          hist[b_]++;
          edgeTotal++;
        }
      }
    }
    if (edgeTotal < 40) return 0;
    let thr = minThr, acc = 0, target = edgeTotal * 0.55;
    for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= target) { thr = Math.max(minThr, i / scaleBoost); break; } }

    for (let y = 2; y < sh - 2; y++) {
      const row = y * sw;
      for (let x = 2; x < sw - 2; x++) {
        const o = row + x, m = nms[o];
        if (m < thr) continue;
        const inv = 1 / m, nx = egx[o] * inv * signFlip, ny = egy[o] * inv * signFlip;
        let wgt = Math.min(m * scaleBoost, 70);
        if (stepCheck) {
          const ax = clamp(Math.round(x + nx * probe), 0, sw - 1), ay = clamp(Math.round(y + ny * probe), 0, sh - 1);
          const bx_ = clamp(Math.round(x - nx * probe), 0, sw - 1), by_ = clamp(Math.round(y - ny * probe), 0, sh - 1);
          const oa = ay * sw + ax, ob = by_ * sw + bx_;
          const dLum = Math.abs(l2[oa] - l2[ob]);
          const dCol = Math.abs(r2[oa] - r2[ob]) + Math.abs(g2[oa] - g2[ob]) + Math.abs(b2[oa] - b2[ob]);
          const dTex = Math.abs(texSmooth[oa] - texSmooth[ob]);
          const step = Math.max(dLum, dCol * 0.55, dTex * 2.0);
          if (step < 5) continue;
          wgt *= clamp(step / 22, 0.35, 1.5);
        }
        let ang = Math.atan2(ny, nx);
        if (ang < 0) ang += Math.PI;
        const tc = Math.round(ang * NTH / Math.PI) % NTH;
        for (let dt = -3; dt <= 3; dt++) {
          const t = (tc + dt + NTH) % NTH;
          const rIdx = Math.round((x * cosT[t] + y * sinT[t] + rhoOff) / rhoStep);
          if (rIdx >= 0 && rIdx < NRHO) {
            const targetArr = (nx * cosT[t] + ny * sinT[t]) >= 0 ? hPos : hNeg;
            targetArr[t * NRHO + rIdx] += wgt * (dt === 0 ? 1 : dt === -1 || dt === 1 ? 0.75 : 0.4);
          }
        }
      }
    }
    return edgeTotal;
  }

  function extractLines(hPos, hNeg, limit) {
    const hough = new Float32Array(NTH * NRHO);
    let hMax = 0;
    for (let i = 0; i < hough.length; i++) {
      const p = hPos[i], q = hNeg[i];
      const net = Math.abs(p - q), total = p + q;
      const v = total > 0 ? net * (net / total) : 0;
      hough[i] = v;
      if (v > hMax) hMax = v;
    }
    if (hMax < 80) return [];
    const peakMin = Math.max(70, hMax * 0.06);
    const peaks = [];
    for (let t = 0; t < NTH; t++) {
      const tRow = t * NRHO;
      for (let ri = 1; ri < NRHO - 1; ri++) {
        const v = hough[tRow + ri];
        if (v < peakMin) continue;
        if (v < hough[tRow + ri - 1] || v < hough[tRow + ri + 1]) continue;
        const tPrev = (t - 1 + NTH) % NTH, tNext = (t + 1) % NTH;
        const riPrev = t === 0 ? NRHO - 1 - ri : ri;
        const riNext = t === NTH - 1 ? NRHO - 1 - ri : ri;
        if (v < hough[tPrev * NRHO + riPrev] || v < hough[tNext * NRHO + riNext]) continue;
        peaks.push({ t, ri, v: v / hMax, theta: t * Math.PI / NTH, cos: cosT[t], sin: sinT[t], rho: ri * rhoStep - rhoOff, border: false });
      }
    }
    peaks.sort((a, b) => b.v - a.v);
    const out = [], bucket = new Uint8Array(18);
    const minRhoGap = Math.max(10, Math.min(sw, sh) * 0.035);
    for (let i = 0; i < peaks.length && out.length < limit; i++) {
      const p = peaks[i], b = Math.floor(p.t / 10) % 18;
      if (bucket[b] >= 4) continue;
      let dup = false;
      for (let j = 0; j < out.length; j++) {
        const q = out[j], dt = Math.abs(p.theta - q.theta);
        if (dt < 0.14 ? Math.abs(p.rho - q.rho) < minRhoGap : Math.PI - dt < 0.14 && Math.abs(p.rho + q.rho) < minRhoGap) { dup = true; break; }
      }
      if (!dup) { out.push(p); bucket[b]++; }
    }
    return out;
  }

  // Keep appearance edges separate from texture/paper-likelihood edges so repeating table stripes cannot drown out sheet borders.
  const hPos1 = new Float32Array(NTH * NRHO), hNeg1 = new Float32Array(NTH * NRHO);
  const hPos2 = new Float32Array(NTH * NRHO), hNeg2 = new Float32Array(NTH * NRHO);
  const e1 = voteEdges(gx, gy, mag, 3.5, 2.0, true, 1, hPos1, hNeg1);
  const e2 = voteEdges(tgx, tgy, tmag, 1.2, 6.0, false, -1, hPos2, hNeg2);
  const e3 = sepLen > 12 ? voteEdges(pgx, pgy, pmag, 5.0, 2.0, false, 1, hPos2, hNeg2) : 0;
  if (e1 + e2 + e3 < 50) return null;

  const lines = extractLines(hPos1, hNeg1, 12);
  const regLines = extractLines(hPos2, hNeg2, 12);
  const minRhoGap = Math.max(10, Math.min(sw, sh) * 0.035);
  for (let i = 0; i < regLines.length && lines.length < 20; i++) {
    const p = regLines[i];
    let dup = false;
    for (let j = 0; j < lines.length; j++) {
      const q = lines[j], dt = Math.abs(p.theta - q.theta);
      if (dt < 0.12 ? Math.abs(p.rho - q.rho) < minRhoGap : Math.PI - dt < 0.12 && Math.abs(p.rho + q.rho) < minRhoGap) { dup = true; break; }
    }
    if (!dup) lines.push(p);
  }
  if (lines.length < 3) return null;

  // Add image frame borders as fallback candidates (at most one border side allowed per quad, for a clipped edge/corner).
  const frame = [
    { theta: 0, cos: 1, sin: 0, rho: 1, border: true, v: 0 },
    { theta: 0, cos: 1, sin: 0, rho: sw - 2, border: true, v: 0 },
    { theta: Math.PI * 0.5, cos: 0, sin: 1, rho: 1, border: true, v: 0 },
    { theta: Math.PI * 0.5, cos: 0, sin: 1, rho: sh - 2, border: true, v: 0 },
  ];
  const all = lines.concat(frame);

  // Build candidate nearly-parallel pairs with angle diversity so repeating stripes at one angle cannot crowd out orthogonal sheet sides.
  const rawPairs = [];
  const minSep = Math.min(sw, sh) * 0.25;
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      const a = all[i], b = all[j];
      if (a.border && b.border) continue;
      let dt = Math.abs(a.theta - b.theta);
      let sep;
      if (dt <= 0.56) {
        sep = Math.abs(a.rho - b.rho);
      } else if (Math.PI - dt <= 0.56) {
        dt = Math.PI - dt;
        sep = Math.abs(a.rho + b.rho);
      } else continue;
      if (sep < minSep) continue;
      rawPairs.push([a, b, (a.theta + (Math.abs(a.theta - b.theta) > Math.PI * 0.5 ? b.theta + Math.PI : b.theta)) * 0.5 % Math.PI, a.v + b.v]);
    }
  }
  rawPairs.sort((a, b) => b[3] - a[3]);
  const pairs = [], pairBucket = new Uint8Array(12);
  for (let i = 0; i < rawPairs.length && pairs.length < 48; i++) {
    const p = rawPairs[i], bk = Math.floor(p[2] * 12 / Math.PI) % 12;
    if (pairBucket[bk] >= 8) continue;
    pairs.push(p); pairBucket[bk]++;
  }

  // Score candidate quadrilaterals formed by pairs of roughly orthogonal line pairs.
  const imgArea = sw * sh;
  const maxOut = Math.max(sw, sh) * 0.16;
  const margin = Math.max(4, Math.round(Math.min(sw, sh) * 0.022));
  const cosMin = Math.cos(125 * Math.PI / 180), cosMax = Math.cos(55 * Math.PI / 180);

  let bestScore = 0, bestQuad = null, bestMeta = null;

  function evalQuad(c, borderFlags) {
    // Check corners lie reasonably near/inside photo (at least 3 inside, 4th within 16% outside).
    let outside = 0;
    for (let i = 0; i < 4; i++) {
      const x = c[i][0], y = c[i][1];
      if (x < -maxOut || x > sw + maxOut || y < -maxOut || y > sh + maxOut) return null;
      if (x < -2 || x > sw + 2 || y < -2 || y > sh + 2) outside++;
    }
    if (outside > 1) return null;

    // Reject if essentially the whole photo (all 4 corners at the image corners).
    const nearEdge = c.filter(([x, y]) => (x < sw * 0.025 || x > sw * 0.975) && (y < sh * 0.025 || y > sh * 0.975)).length;
    if (nearEdge === 4) return null;

    // Convexity and interior angles in [55, 125] degrees.
    for (let i = 0; i < 4; i++) {
      const prev = c[(i + 3) & 3], cur = c[i], next = c[(i + 1) & 3];
      const v1x = prev[0] - cur[0], v1y = prev[1] - cur[1];
      const v2x = next[0] - cur[0], v2y = next[1] - cur[1];
      const l1 = Math.hypot(v1x, v1y), l2 = Math.hypot(v2x, v2y);
      if (l1 < minSep * 0.7 || l2 < minSep * 0.7) return null;
      const cross = v1x * v2y - v1y * v2x;
      if (cross >= 0) return null; // must be convex clockwise
      const cs = (v1x * v2x + v1y * v2y) / (l1 * l2);
      if (cs < cosMin || cs > cosMax) return null;
    }

    const visArea = clippedArea(c, sw, sh);
    if (visArea < imgArea * 0.25) return null;

    // Sample all 4 sides for aligned edge support and inside-vs-outside contrast.
    const sideEdge = [0, 0, 0, 0], sideContrast = [0, 0, 0, 0], sideSamePaper = [0, 0, 0, 0];
    let realSides = 0, borderSides = 0;
    for (let s = 0; s < 4; s++) {
      const p0 = c[s], p1 = c[(s + 1) & 3];
      const dx = p1[0] - p0[0], dy = p1[1] - p0[1], len = Math.hypot(dx, dy);
      // Inward normal for clockwise polygon in y-down screen coordinates is (-dy, dx).
      const nx = -dy / len, ny = dx / len;
      if (borderFlags[s]) {
        borderSides++;
        // A border side is only plausible if the paper itself reaches that edge (not dark/patterned table at the border).
        let bBright = 0, bTot = 0;
        for (let k = 2; k <= 10; k++) {
          const f = k / 12, px = clamp(Math.round(p0[0] + dx * f + nx * margin), 0, sw - 1), py = clamp(Math.round(p0[1] + dy * f + ny * margin), 0, sh - 1);
          const o = py * sw + px;
          bTot++;
          if (l2[o] > 140 && texSmooth[o] < 12) bBright++;
        }
        const ok = bTot > 0 && bBright / bTot > 0.65;
        sideEdge[s] = ok ? 0.42 : 0.1;
        sideContrast[s] = ok ? 0.25 : -0.2;
        continue;
      }
      realSides++;
      let hits = 0, samples = 0, contrastSum = 0, samePaper = 0;
      const steps = 28;
      for (let k = 2; k < steps - 1; k++) {
        const f = k / steps;
        const px = p0[0] + dx * f, py = p0[1] + dy * f;
        if (px < 2 || px >= sw - 2 || py < 2 || py >= sh - 2) continue;
        samples++;
        let bestAlign = 0;
        for (let d = -3; d <= 3; d++) {
          const sx_ = clamp(Math.round(px + nx * d), 1, sw - 2);
          const sy_ = clamp(Math.round(py + ny * d), 1, sh - 2);
          const o = sy_ * sw + sx_;
          const m1 = mag[o];
          if (m1 > 2.5) {
            // Inward polarity: brightness/colour rising into paper gives positive alignment.
            const al = (gx[o] * nx + gy[o] * ny) / (m1 + 1e-6);
            if (al > 0.74) { const v = Math.min(1, m1 / 10) * al; if (v > bestAlign) bestAlign = v; }
          }
          const m2 = tmag[o];
          if (m2 > 0.8) {
            // Inward polarity: texture dropping from patterned table into smooth paper gives negative dot product.
            const al = -(tgx[o] * nx + tgy[o] * ny) / (m2 + 1e-6);
            if (al > 0.74) { const v = Math.min(1, m2 / 3.5) * al; if (v > bestAlign) bestAlign = v; }
          }
          const m3 = pmag[o];
          if (m3 > 6) {
            const al = (pgx[o] * nx + pgy[o] * ny) / (m3 + 1e-6);
            if (al > 0.74) { const v = Math.min(1, m3 / 24) * al; if (v > bestAlign) bestAlign = v; }
          }
        }
        if (bestAlign > 0.30) hits += bestAlign;

        // Compare inside vs outside at margin along normal.
        const ix = clamp(Math.round(px + nx * margin), 0, sw - 1), iy = clamp(Math.round(py + ny * margin), 0, sh - 1);
        const ox = clamp(Math.round(px - nx * margin), 0, sw - 1), oy = clamp(Math.round(py - ny * margin), 0, sh - 1);
        const oi = iy * sw + ix, oo = oy * sw + ox;
        const dL = l2[oi] - l2[oo];
        const dC = Math.abs(r2[oi] - r2[oo]) + Math.abs(g2[oi] - g2[oo]) + Math.abs(b2[oi] - b2[oo]);
        const dT = texSmooth[oo] - texSmooth[oi];
        const cScore = Math.max(dL / 34, (dC / 55) * (dL > -18 ? 1 : 0.3), dT / 14);
        contrastSum += clamp(cScore, -0.4, 1.2);
        // Detect if flat bright paper continues seamlessly across this side (sign of an interior cut!).
        if (l2[oi] > 125 && l2[oo] > 125 && Math.abs(dL) < 10 && dC < 20 && texSmooth[oo] < 14) samePaper++;
      }
      if (samples < 6) return null;
      sideEdge[s] = hits / samples;
      sideContrast[s] = contrastSum / samples;
      sideSamePaper[s] = samePaper / samples;
    }
    if (borderSides > 1 || realSides < 3) return null;

    const minEdge = Math.min(sideEdge[0], sideEdge[1], sideEdge[2], sideEdge[3]);
    const meanEdge = (sideEdge[0] + sideEdge[1] + sideEdge[2] + sideEdge[3]) * 0.25;
    if (minEdge < 0.26 || meanEdge < 0.40) return null;

    const minContrast = Math.min(sideContrast[0], sideContrast[1], sideContrast[2], sideContrast[3]);
    const meanContrast = (sideContrast[0] + sideContrast[1] + sideContrast[2] + sideContrast[3]) * 0.25;
    const maxSamePaper = Math.max(sideSamePaper[0], sideSamePaper[1], sideSamePaper[2], sideSamePaper[3]);
    if (maxSamePaper > 0.65) return null; // cutting through continuous bright paper
    if (meanContrast < 0.16 || minContrast < -0.05) return null;

    // Interior vs exterior sampling (8x8 bilinear grid inside quad vs ring outside).
    const inLums = [];
    let inFlat = 0, inBright = 0, inN = 0, inTex = 0, inChroma = 0;
    for (let j = 1; j <= 7; j++) {
      const v = j / 8;
      const lx = c[0][0] + (c[3][0] - c[0][0]) * v, ly = c[0][1] + (c[3][1] - c[0][1]) * v;
      const rx = c[1][0] + (c[2][0] - c[1][0]) * v, ry = c[1][1] + (c[2][1] - c[1][1]) * v;
      for (let i = 1; i <= 7; i++) {
        const u = i / 8;
        const px = Math.round(lx + (rx - lx) * u), py = Math.round(ly + (ry - ly) * u);
        if (px < 0 || px >= sw || py < 0 || py >= sh) continue;
        const o = py * sw + px;
        const lv = l2[o], ch = Math.max(r2[o], g2[o], b2[o]) - Math.min(r2[o], g2[o], b2[o]);
        inLums.push(lv);
        if (lv > 110) inBright++;
        if (texSmooth[o] < 20) inFlat++;
        inTex += texSmooth[o];
        inChroma += ch;
        inN++;
      }
    }
    if (inN < 16) return null;
    inLums.sort((a, b) => a - b);
    const inP75 = inLums[(inN * 0.75) | 0], inMed = inLums[inN >> 1];
    if (inP75 < 115) return null; // interior does not look like light paper

    // Sample outside points around the perimeter.
    let outLumSum = 0, outTexSum = 0, outChromaSum = 0, outN = 0;
    for (let s = 0; s < 4; s++) {
      if (borderFlags[s]) continue;
      const p0 = c[s], p1 = c[(s + 1) & 3];
      const dx = p1[0] - p0[0], dy = p1[1] - p0[1], len = Math.hypot(dx, dy);
      const nx = -dy / len, ny = dx / len;
      for (let k = 1; k <= 6; k++) {
        const f = k / 7;
        for (const mult of [1.2, 2.5]) {
          const ox = Math.round(p0[0] + dx * f - nx * margin * mult);
          const oy = Math.round(p0[1] + dy * f - ny * margin * mult);
          if (ox < 0 || ox >= sw || oy < 0 || oy >= sh) continue;
          const o = oy * sw + ox;
          outLumSum += l2[o];
          outTexSum += texSmooth[o];
          outChromaSum += Math.max(r2[o], g2[o], b2[o]) - Math.min(r2[o], g2[o], b2[o]);
          outN++;
        }
      }
    }
    if (outN < 8) return null;
    const outLum = outLumSum / outN, outTex = outTexSum / outN, outChroma = outChromaSum / outN;
    const inTexMean = inTex / inN, inChromaMean = inChroma / inN;

    // Inside must be brighter than outside, OR clearly flatter / more neutral than a patterned light table.
    const brighter = clamp((inMed - outLum) / 55, -0.3, 1);
    const flatter = clamp((outTex - inTexMean) / 14, 0, 1);
    const cleaner = clamp((outChroma - inChromaMean) / 28, 0, 1);
    const sepScore = Math.max(brighter, flatter * 0.9, cleaner * 0.85, (brighter + flatter + cleaner) * 0.45);
    if (sepScore < 0.12) return null;

    const paperCue = clamp((inBright / inN) * 0.6 + (inFlat / inN) * 0.4, 0, 1);
    const areaBonus = clamp(visArea / (imgArea * 0.7), 0.75, 1.05);
    const borderPenalty = borderSides ? 0.78 : 1.0;
    const samePenalty = 1 - maxSamePaper * 0.6;

    const score = (minEdge * 0.34 + meanEdge * 0.28 + clamp(meanContrast, 0, 1) * 0.22 + sepScore * 0.16) * (0.65 + 0.35 * paperCue) * areaBonus * borderPenalty * samePenalty;
    return { score, minEdge, meanEdge, meanContrast, sepScore, paperCue, borderFlags };
  }

  for (let i = 0; i < pairs.length; i++) {
    const [a1, a2, ta] = pairs[i];
    for (let j = i + 1; j < pairs.length; j++) {
      const [b1, b2, tb] = pairs[j];
      const dt = Math.abs(ta - tb);
      const diff = Math.min(dt, Math.PI - dt);
      if (diff < 0.75) continue; // pairs must be roughly orthogonal (~43 to 90 degrees)
      if ((a1.border || a2.border) && (b1.border || b2.border)) continue;
      const p0 = lineIntersect(a1, b1), p1 = lineIntersect(a1, b2), p2 = lineIntersect(a2, b2), p3 = lineIntersect(a2, b1);
      if (!p0 || !p1 || !p2 || !p3) continue;
      const ordered = orderCorners([p0, p1, p2, p3]);
      // Track which side of the ordered quad came from a frame border line.
      const bFlags = [false, false, false, false];
      const srcLines = [a1, a2, b1, b2];
      for (let s = 0; s < 4; s++) {
        const u = ordered[s], v = ordered[(s + 1) & 3];
        for (let k = 0; k < 4; k++) {
          const L = srcLines[k];
          if (Math.abs(L.cos * u[0] + L.sin * u[1] - L.rho) < 1.5 && Math.abs(L.cos * v[0] + L.sin * v[1] - L.rho) < 1.5) {
            if (L.border) bFlags[s] = true;
            break;
          }
        }
      }
      const ev = evalQuad(ordered, bFlags);
      if (ev && ev.score > bestScore) { bestScore = ev.score; bestQuad = ordered; bestMeta = ev; }
    }
  }

  if (!bestQuad || bestScore < 0.36) return null;

  // Subpixel line refinement on each non-border side.
  const refinedLines = [];
  let canRefine = true;
  for (let s = 0; s < 4; s++) {
    const p0 = bestQuad[s], p1 = bestQuad[(s + 1) & 3];
    if (bestMeta.borderFlags[s]) {
      const dx = p1[0] - p0[0], dy = p1[1] - p0[1], len = Math.hypot(dx, dy);
      const nx = -dy / len, ny = dx / len;
      refinedLines.push({ cos: nx, sin: ny, rho: nx * p0[0] + ny * p0[1] });
    } else {
      const rLine = refineSide(p0, p1, rgx, rgy, rmag, sw, sh);
      if (rLine) refinedLines.push(rLine);
      else {
        const dx = p1[0] - p0[0], dy = p1[1] - p0[1], len = Math.hypot(dx, dy);
        const nx = -dy / len, ny = dx / len;
        refinedLines.push({ cos: nx, sin: ny, rho: nx * p0[0] + ny * p0[1] });
      }
    }
  }
  if (canRefine) {
    const rPts = [];
    let ok = true;
    for (let s = 0; s < 4; s++) {
      const pt = lineIntersect(refinedLines[(s + 3) & 3], refinedLines[s]);
      if (!pt || Math.hypot(pt[0] - bestQuad[s][0], pt[1] - bestQuad[s][1]) > Math.max(sw, sh) * 0.06) { ok = false; break; }
      rPts.push(pt);
    }
    if (ok) {
      const cand = orderCorners(rPts);
      const reEv = evalQuad(cand, bestMeta.borderFlags);
      if (reEv && reEv.score >= bestScore * 0.85) { bestQuad = cand; bestScore = Math.max(bestScore, reEv.score); }
    }
  }

  const sure = clamp((bestScore - 0.25) / 0.55, 0, 1);
  if (sure < 0.25) return null;
  const corners = bestQuad.map(([x, y]) => [x * sx, y * sy]);
  return { corners, sure };
}

// Estimate true rectangle dimensions from 4 perspective corners (TL, TR, BR, BL).
export function sizeFor(corners) {
  if (!corners || corners.length !== 4) return { w: 1, h: 1 };
  const [p0, p1, p2, p3] = corners;
  const top = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
  const bot = Math.hypot(p2[0] - p3[0], p2[1] - p3[1]);
  const left = Math.hypot(p3[0] - p0[0], p3[1] - p0[1]);
  const right = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
  const meanW = (top + bot) * 0.5, meanH = (left + right) * 0.5;
  if (meanW < 1e-3 || meanH < 1e-3) return { w: 1, h: 1 };

  let ratio = meanW / meanH; // w / h

  // Vanishing-point metric rectification (Zhang & He): solve [q1, -q2, q3] * [k1, k2, k3]^T = q0 around centroid.
  const cx = (p0[0] + p1[0] + p2[0] + p3[0]) * 0.25;
  const cy = (p0[1] + p1[1] + p2[1] + p3[1]) * 0.25;
  const x0 = p0[0] - cx, y0 = p0[1] - cy;
  const x1 = p1[0] - cx, y1 = p1[1] - cy;
  const x2 = p2[0] - cx, y2 = p2[1] - cy;
  const x3 = p3[0] - cx, y3 = p3[1] - cy;

  // Cramer's rule on 3x3 matrix columns: c0=(x1,y1,1), c1=(-x2,-y2,-1), c2=(x3,y3,1).
  const det3 = (a0, a1, a2, b0, b1, b2, c0, c1, c2) =>
    a0 * (b1 * c2 - b2 * c1) - b0 * (a1 * c2 - a2 * c1) + c0 * (a1 * b2 - a2 * b1);
  const D = det3(x1, y1, 1, -x2, -y2, -1, x3, y3, 1);
  if (Math.abs(D) > 1e-3) {
    const k1 = det3(x0, y0, 1, -x2, -y2, -1, x3, y3, 1) / D;
    const k3 = det3(x1, y1, 1, -x2, -y2, -1, x0, y0, 1) / D;
    const n1x = k1 * x1 - x0, n1y = k1 * y1 - y0, n1z = k1 - 1;
    const n2x = k3 * x3 - x0, n2y = k3 * y3 - y0, n2z = k3 - 1;
    const diag = Math.hypot(meanW, meanH);
    // Vanishing-point focal-length estimate is only well-conditioned under genuine two-point perspective (both sides visibly converging).
    if (Math.abs(n1z) > 0.04 && Math.abs(n2z) > 0.04) {
      const f2 = -(n1x * n2x + n1y * n2y) / (n1z * n2z);
      if (f2 > (0.55 * diag) ** 2 && f2 < (4.0 * diag) ** 2) {
        const vp = Math.sqrt((n1x * n1x + n1y * n1y + f2 * n1z * n1z) / (n2x * n2x + n2y * n2y + f2 * n2z * n2z));
        if (Number.isFinite(vp) && vp > ratio * 0.65 && vp < ratio * 1.55) ratio = vp;
      }
    }
  }

  // Snap to standard sheet proportions (A4/A5, Letter/17x22 exercise book, or square) only when within 4 %.
  const landscape = ratio >= 1;
  let norm = landscape ? ratio : 1 / ratio;
  const targets = [Math.SQRT2, 11 / 8.5, 1];
  let bestTarget = norm, bestErr = 0.04;
  for (let i = 0; i < targets.length; i++) {
    const err = Math.abs(norm - targets[i]) / targets[i];
    if (err <= bestErr) { bestErr = err; bestTarget = targets[i]; }
  }
  norm = bestTarget;
  const finalRatio = landscape ? norm : 1 / norm;

  const longSide = Math.max(top, bot, left, right);
  let outW, outH;
  if (landscape) { outW = longSide; outH = longSide / finalRatio; }
  else { outH = longSide; outW = longSide * finalRatio; }
  return { w: Math.max(1, Math.round(outW)), h: Math.max(1, Math.round(outH)) };
}

// Half-size box filter along x, y, or both axes, compositing transparent pixels over white on the first pass.
function downsample2(src, w, h, halfX, halfY, firstPass) {
  const nw = halfX ? Math.max(1, w >> 1) : w;
  const nh = halfY ? Math.max(1, h >> 1) : h;
  const out = new Uint8ClampedArray(nw * nh * 4);
  const sx = halfX ? 2 : 1, sy = halfY ? 2 : 1;
  const norm = 1 / (sx * sy);
  for (let y = 0; y < nh; y++) {
    const y0 = y * sy;
    for (let x = 0; x < nw; x++) {
      const x0 = x * sx;
      let sr = 0, sg = 0, sb = 0;
      for (let dy = 0; dy < sy; dy++) {
        let idx = ((y0 + dy) * w + x0) * 4;
        for (let dx = 0; dx < sx; dx++, idx += 4) {
          if (firstPass && src[idx + 3] < 255) {
            const a = src[idx + 3], inv = 255 - a;
            sr += (src[idx] * a + 255 * inv + 127) / 255 | 0;
            sg += (src[idx + 1] * a + 255 * inv + 127) / 255 | 0;
            sb += (src[idx + 2] * a + 255 * inv + 127) / 255 | 0;
          } else {
            sr += src[idx]; sg += src[idx + 1]; sb += src[idx + 2];
          }
        }
      }
      const o = (y * nw + x) * 4;
      out[o] = sr * norm + 0.5 | 0;
      out[o + 1] = sg * norm + 0.5 | 0;
      out[o + 2] = sb * norm + 0.5 | 0;
      out[o + 3] = 255;
    }
  }
  return { data: out, w: nw, h: nh };
}

// Perspective warp mapping corners [TL, TR, BR, BL] onto an output RGBA buffer of W x H.
export function straighten(rgba, w, h, corners, W, H) {
  W = Math.max(1, W | 0);
  H = Math.max(1, H | 0);
  const out = new Uint8ClampedArray(W * H * 4);
  if (!rgba || w < 1 || h < 1 || rgba.length < w * h * 4 || !corners || corners.length !== 4) {
    out.fill(255);
    return out;
  }

  // Prefilter when shrinking by more than 1.5x so thin pen strokes do not flicker or vanish.
  const [c0, c1, c2, c3] = corners;
  const spanX = Math.max(Math.hypot(c1[0] - c0[0], c1[1] - c0[1]), Math.hypot(c2[0] - c3[0], c2[1] - c3[1]));
  const spanY = Math.max(Math.hypot(c3[0] - c0[0], c3[1] - c0[1]), Math.hypot(c2[0] - c1[0], c2[1] - c1[1]));
  let src = rgba, sw = w, sh = h, firstPass = true;
  let shrinkX = spanX / W, shrinkY = spanY / H;
  while ((shrinkX > 1.5 && sw >= 2) || (shrinkY > 1.5 && sh >= 2)) {
    const hx = shrinkX > 1.5 && sw >= 2, hy = shrinkY > 1.5 && sh >= 2;
    const next = downsample2(src, sw, sh, hx, hy, firstPass);
    src = next.data; sw = next.w; sh = next.h; firstPass = false;
    if (hx) shrinkX *= 0.5;
    if (hy) shrinkY *= 0.5;
  }

  // Exact closed-form homography from unit square [0,1]^2 to scaled source corners.
  const kx = sw / w, ky = sh / h;
  const x0 = c0[0] * kx, y0 = c0[1] * ky;
  const x1 = c1[0] * kx, y1 = c1[1] * ky;
  const x2 = c2[0] * kx, y2 = c2[1] * ky;
  const x3 = c3[0] * kx, y3 = c3[1] * ky;

  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  const det = dx1 * dy2 - dx2 * dy1;
  let g = 0, hh = 0;
  if (Math.abs(det) > 1e-9) {
    g = (dx3 * dy2 - dx2 * dy3) / det;
    hh = (dx1 * dy3 - dx3 * dy1) / det;
  }
  const a = x1 - x0 + g * x1, b = x3 - x0 + hh * x3, c = x0;
  const d = y1 - y0 + g * y1, e = y3 - y0 + hh * y3, f = y0;

  // Incremental projective step per output pixel center (u = (x + 0.5)/W, v = (y + 0.5)/H).
  const du = 1 / W, dv = 1 / H;
  const ha = a * du, hb = b * dv, hc = c + a * (0.5 * du) + b * (0.5 * dv);
  const hd = d * du, he = e * dv, hf = f + d * (0.5 * du) + e * (0.5 * dv);
  const hg = g * du, hi = hh * dv, hj = 1 + g * (0.5 * du) + hh * (0.5 * dv);

  const maxX = sw - 1, maxY = sh - 1, stride = sw * 4;
  // Check once whether the source has any transparent pixels so opaque photos skip per-pixel alpha reads.
  let opaque = !firstPass;
  if (!opaque) {
    opaque = true;
    for (let i = 3, len = src.length; i < len; i += 4) { if (src[i] !== 255) { opaque = false; break; } }
  }

  // If all four destination corners map strictly inside [0.5, maxX - 0.5] x [0.5, maxY - 0.5] and source is opaque, use the fast branch-free loop.
  const insideAll = opaque && sw >= 2 && sh >= 2
    && x0 >= 1 && x0 <= sw - 2 && y0 >= 1 && y0 <= sh - 2
    && x1 >= 1 && x1 <= sw - 2 && y1 >= 1 && y1 <= sh - 2
    && x2 >= 1 && x2 <= sw - 2 && y2 >= 1 && y2 <= sh - 2
    && x3 >= 1 && x3 <= sw - 2 && y3 >= 1 && y3 <= sh - 2;

  if (insideAll) {
    for (let y = 0, outIdx = 0; y < H; y++) {
      let U = hb * y + hc, V = he * y + hf, Q = hi * y + hj;
      for (let x = 0; x < W; x++, U += ha, V += hd, Q += hg, outIdx += 4) {
        const invQ = 1 / Q;
        const sx = U * invQ - 0.5, sy = V * invQ - 0.5;
        const ix = sx | 0, iy = sy | 0;
        const fx = sx - ix, fy = sy - iy;
        const i00 = iy * stride + (ix << 2);
        const i01 = i00 + stride;
        const w11 = fx * fy, w10 = fx - w11, w01 = fy - w11, w00 = 1 - fx - fy + w11;
        out[outIdx] = src[i00] * w00 + src[i00 + 4] * w10 + src[i01] * w01 + src[i01 + 4] * w11 + 0.5 | 0;
        out[outIdx + 1] = src[i00 + 1] * w00 + src[i00 + 5] * w10 + src[i01 + 1] * w01 + src[i01 + 5] * w11 + 0.5 | 0;
        out[outIdx + 2] = src[i00 + 2] * w00 + src[i00 + 6] * w10 + src[i01 + 2] * w01 + src[i01 + 6] * w11 + 0.5 | 0;
        out[outIdx + 3] = 255;
      }
    }
    return out;
  }

  for (let y = 0, outIdx = 0; y < H; y++) {
    let U = hb * y + hc, V = he * y + hf, Q = hi * y + hj;
    for (let x = 0; x < W; x++, U += ha, V += hd, Q += hg, outIdx += 4) {
      if (Math.abs(Q) < 1e-9) {
        out[outIdx] = 255; out[outIdx + 1] = 255; out[outIdx + 2] = 255; out[outIdx + 3] = 255;
        continue;
      }
      const invQ = 1 / Q;
      const sx = U * invQ - 0.5, sy = V * invQ - 0.5;
      if (sx < -0.5 || sx > maxX + 0.5 || sy < -0.5 || sy > maxY + 0.5) {
        out[outIdx] = 255; out[outIdx + 1] = 255; out[outIdx + 2] = 255; out[outIdx + 3] = 255;
        continue;
      }
      const cx = sx < 0 ? 0 : sx > maxX ? maxX : sx;
      const cy = sy < 0 ? 0 : sy > maxY ? maxY : sy;
      const ix = cx | 0, iy = cy | 0;
      const fx = cx - ix, fy = cy - iy;
      const ix1 = ix < maxX ? ix + 1 : maxX;
      const iy1 = iy < maxY ? iy + 1 : maxY;
      const i00 = iy * stride + (ix << 2);
      const i10 = iy * stride + (ix1 << 2);
      const i01 = iy1 * stride + (ix << 2);
      const i11 = iy1 * stride + (ix1 << 2);

      const w11 = fx * fy, w10 = fx - w11, w01 = fy - w11, w00 = 1 - fx - fy + w11;
      if (opaque) {
        out[outIdx] = src[i00] * w00 + src[i10] * w10 + src[i01] * w01 + src[i11] * w11 + 0.5 | 0;
        out[outIdx + 1] = src[i00 + 1] * w00 + src[i10 + 1] * w10 + src[i01 + 1] * w01 + src[i11 + 1] * w11 + 0.5 | 0;
        out[outIdx + 2] = src[i00 + 2] * w00 + src[i10 + 2] * w10 + src[i01 + 2] * w01 + src[i11 + 2] * w11 + 0.5 | 0;
        out[outIdx + 3] = 255;
      } else {
        const comp = (idx, ch) => { const a_ = src[idx + 3]; return (src[idx + ch] * a_ + 255 * (255 - a_)) / 255; };
        out[outIdx] = comp(i00, 0) * w00 + comp(i10, 0) * w10 + comp(i01, 0) * w01 + comp(i11, 0) * w11 + 0.5 | 0;
        out[outIdx + 1] = comp(i00, 1) * w00 + comp(i10, 1) * w10 + comp(i01, 1) * w01 + comp(i11, 1) * w11 + 0.5 | 0;
        out[outIdx + 2] = comp(i00, 2) * w00 + comp(i10, 2) * w10 + comp(i01, 2) * w01 + comp(i11, 2) * w11 + 0.5 | 0;
        out[outIdx + 3] = 255;
      }
    }
  }
  return out;
}

// Measure tilt of text or ruled lines in radians (-0.35..0.35) using coarse-to-fine projection profiles; returns 0 when unsure.
export function skewOf(rgba, w, h) {
  if (!rgba || w < 32 || h < 32 || rgba.length < w * h * 4) return 0;
  const { sw, sh, lum } = reduce(rgba, w, h, 500);
  if (sw < 24 || sh < 24) return 0;

  // Integral image for fast adaptive thresholding across uneven lighting and shadows.
  const iw = sw + 1;
  const integ = new Float64Array(iw * (sh + 1));
  for (let y = 0; y < sh; y++) {
    let rowSum = 0;
    const rSrc = y * sw, rCur = (y + 1) * iw, rPrev = y * iw;
    for (let x = 0; x < sw; x++) {
      rowSum += lum[rSrc + x];
      integ[rCur + x + 1] = integ[rPrev + x + 1] + rowSum;
    }
  }

  // Collect ink pixel coordinates inside an inscribed ellipse (so rectangular borders cannot bias toward 0).
  const rad = Math.max(6, Math.round(Math.min(sw, sh) * 0.03));
  const cx = sw * 0.5, cy = sh * 0.5;
  const rx = sw * 0.45, ry = sh * 0.45;
  const invRx2 = 1 / (rx * rx), invRy2 = 1 / (ry * ry);
  const rawX = [], rawY = [];
  let insideCount = 0;

  for (let y = 4; y < sh - 4; y++) {
    const dy = y - cy, dy2 = dy * dy * invRy2;
    if (dy2 >= 1) continue;
    const y0 = Math.max(0, y - rad), y1 = Math.min(sh, y + rad + 1);
    const r0 = y0 * iw, r1 = y1 * iw;
    for (let x = 4; x < sw - 4; x++) {
      const dx = x - cx;
      if (dx * dx * invRx2 + dy2 >= 1) continue;
      insideCount++;
      const x0 = Math.max(0, x - rad), x1 = Math.min(sw, x + rad + 1);
      const mean = (integ[r1 + x1] - integ[r0 + x1] - integ[r1 + x0] + integ[r0 + x0]) / ((x1 - x0) * (y1 - y0));
      const thr = Math.max(10, mean * 0.07);
      if (lum[y * sw + x] < mean - thr) { rawX.push(dx); rawY.push(dy); }
    }
  }

  const totalInk = rawX.length;
  if (totalInk < 80 || totalInk > insideCount * 0.42) return 0;

  // Deterministic stride cap to keep projection fast even on dense pages.
  const cap = 36000;
  const step = totalInk > cap ? totalInk / cap : 1;
  const m = step > 1 ? cap : totalInk;
  const px = new Float32Array(m), py = new Float32Array(m);
  for (let i = 0; i < m; i++) {
    const k = step > 1 ? Math.floor(i * step) : i;
    px[i] = rawX[k]; py[i] = rawY[k];
  }

  const maxR = Math.ceil(Math.hypot(rx, ry)) + 2;
  const bins = maxR * 2 + 4;
  const hist = new Float32Array(bins);

  // Linearly splatted projection profile avoids pixel-grid quantization spikes at 0 degrees.
  function score(theta) {
    hist.fill(0);
    const s = Math.sin(theta), c = Math.cos(theta);
    for (let i = 0; i < m; i++) {
      const v = py[i] * c - px[i] * s + maxR;
      const b = v | 0, f = v - b;
      hist[b] += 1 - f;
      hist[b + 1] += f;
    }
    let e = 0;
    for (let i = 1; i < bins; i++) {
      const d = hist[i] - hist[i - 1];
      e += d * d;
    }
    return e;
  }

  // Coarse search over [-0.35, 0.35] radians.
  const N = 71;
  const angles = new Float64Array(N), scores = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const a = -0.35 + i * 0.01;
    angles[i] = a;
    scores[i] = score(a);
  }
  const sorted = Float64Array.from(scores).sort();
  const med = sorted[N >> 1];

  // Pick top 2 local peaks for fine search.
  const peaks = [];
  for (let i = 0; i < N; i++) {
    const v = scores[i];
    if ((i === 0 || v >= scores[i - 1]) && (i === N - 1 || v >= scores[i + 1])) peaks.push(i);
  }
  peaks.sort((a, b) => scores[b] - scores[a]);

  let bestA = 0, bestS = -1;
  const checkCount = Math.min(2, peaks.length);
  for (let k = 0; k < checkCount; k++) {
    const center = angles[peaks[k]];
    const lo = Math.max(-0.35, center - 0.014);
    const hi = Math.min(0.35, center + 0.014);
    for (let a = lo; a <= hi + 1e-6; a += 0.001) {
      const s = score(a);
      if (s > bestS) { bestS = s; bestA = a; }
    }
  }

  // Parabolic interpolation for sub-0.1 degree accuracy.
  if (bestA > -0.349 && bestA < 0.349) {
    const sL = score(bestA - 0.001), sR = score(bestA + 0.001);
    const denom = sL - 2 * bestS + sR;
    if (denom < -1e-9) bestA = clamp(bestA + 0.0005 * (sL - sR) / denom, -0.35, 0.35);
  }

  // Confidence check: peak must rise clearly above baseline across angles.
  if (bestS < med * 1.18) return 0;
  return Math.abs(bestA) < 0.0005 ? 0 : bestA;
}

// Smooth a 2D float grid in place with a [0.25, 0.5, 0.25] separable kernel.
function smoothGrid(grid, gx, gy, passes = 1) {
  const tmp = new Float32Array(gx * gy);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < gy; y++) {
      const row = y * gx;
      for (let x = 0; x < gx; x++) {
        const xm = x > 0 ? x - 1 : 0, xp = x + 1 < gx ? x + 1 : gx - 1;
        tmp[row + x] = grid[row + xm] * 0.25 + grid[row + x] * 0.5 + grid[row + xp] * 0.25;
      }
    }
    for (let y = 0; y < gy; y++) {
      const ym = (y > 0 ? y - 1 : 0) * gx, y0 = y * gx, yp = (y + 1 < gy ? y + 1 : gy - 1) * gx;
      for (let x = 0; x < gx; x++) {
        grid[y0 + x] = tmp[ym + x] * 0.25 + tmp[y0 + x] * 0.5 + tmp[yp + x] * 0.25;
      }
    }
  }
}

// Even out paper brightness and tint, remove shadows and paper noise, preserve faint pencil and coloured pictures.
export function whiten(rgba, w, h, { amount = 1, colour = true } = {}) {
  if (!rgba || w < 1 || h < 1 || rgba.length < w * h * 4) return rgba;
  const amt = clamp(amount, 0, 1);
  if (amt <= 0) return rgba;

  const bs = Math.max(8, Math.round(Math.max(w, h) / 48));
  const gx = Math.max(1, Math.ceil(w / bs));
  const gy = Math.max(1, Math.ceil(h / bs));
  const gn = gx * gy;

  const bgR = new Float32Array(gn), bgG = new Float32Array(gn), bgB = new Float32Array(gn);
  const bgL = new Float32Array(gn), blkNoise = new Float32Array(gn);
  const blkChroma = new Float32Array(gn), blkDark = new Float32Array(gn);
  const valid = new Uint8Array(gn);

  // Histogram buffers reused per block (no per-pixel allocations).
  const lHist = new Uint32Array(256);
  const rSum = new Float64Array(256), gSum = new Float64Array(256), bSum = new Float64Array(256);

  // Pass 1: estimate robust high-percentile paper brightness and tint per block.
  for (let by = 0; by < gy; by++) {
    const y0 = by * bs, y1 = Math.min(h, y0 + bs);
    const sy = Math.max(1, Math.floor((y1 - y0) / 16));
    for (let bx = 0; bx < gx; bx++) {
      const x0 = bx * bs, x1 = Math.min(w, x0 + bs);
      const sx = Math.max(1, Math.floor((x1 - x0) / 16));
      lHist.fill(0); rSum.fill(0); gSum.fill(0); bSum.fill(0);
      let cnt = 0;
      for (let y = y0; y < y1; y += sy) {
        let idx = (y * w + x0) * 4;
        for (let x = x0; x < x1; x += sx, idx += sx * 4) {
          let r = rgba[idx], g = rgba[idx + 1], b = rgba[idx + 2];
          const a = rgba[idx + 3];
          if (a < 255) {
            const inv = 255 - a;
            r = (r * a + 255 * inv + 127) / 255 | 0;
            g = (g * a + 255 * inv + 127) / 255 | 0;
            b = (b * a + 255 * inv + 127) / 255 | 0;
          }
          const l = (77 * r + 150 * g + 29 * b + 128) >> 8;
          lHist[l]++; rSum[l] += r; gSum[l] += g; bSum[l] += b;
          cnt++;
        }
      }
      const bi = by * gx + bx;
      if (!cnt) { bgR[bi] = 255; bgG[bi] = 255; bgB[bi] = 255; bgL[bi] = 255; continue; }

      // Find percentiles: p50, p70, p78, p88, p96.
      let acc = 0, p50 = 0, p70 = 0, p78 = 0, p88 = 0, p96 = 0;
      const t50 = cnt * 0.50, t70 = cnt * 0.70, t78 = cnt * 0.78, t88 = cnt * 0.88, t96 = cnt * 0.96;
      for (let i = 0; i < 256; i++) {
        acc += lHist[i];
        if (!p50 && acc >= t50) p50 = i;
        if (!p70 && acc >= t70) p70 = i;
        if (!p78 && acc >= t78) p78 = i;
        if (!p88 && acc >= t88) p88 = i;
        if (!p96 && acc >= t96) { p96 = i; break; }
      }
      if (!p96) p96 = 255;

      // Average RGB across the upper paper band [p78..p96].
      let sr = 0, sg = 0, sb = 0, sc = 0;
      for (let i = p78; i <= p96; i++) { sr += rSum[i]; sg += gSum[i]; sb += bSum[i]; sc += lHist[i]; }
      if (sc > 0) {
        bgR[bi] = Math.max(24, sr / sc);
        bgG[bi] = Math.max(24, sg / sc);
        bgB[bi] = Math.max(24, sb / sc);
      } else {
        bgR[bi] = bgG[bi] = bgB[bi] = Math.max(24, p88);
      }
      bgL[bi] = 0.299 * bgR[bi] + 0.587 * bgG[bi] + 0.114 * bgB[bi];
      blkNoise[bi] = Math.max(0, p96 - p70);
    }
  }

  // Estimate global paper tint from the upper neutral blocks so yellow paper is not mistaken for a coloured picture.
  const brightOrder = Array.from({ length: gn }, (_, i) => i).sort((a, b) => bgL[b] - bgL[a]);
  const topN = Math.max(1, Math.ceil(gn * 0.35));
  let gR = 0, gG = 0, gB = 0, gL = 0, gW = 0;
  for (let k = 0; k < topN; k++) {
    const bi = brightOrder[k];
    const ch = Math.max(bgR[bi], bgG[bi], bgB[bi]) - Math.min(bgR[bi], bgG[bi], bgB[bi]);
    const wt = 1 / (1 + ch * 0.04);
    gR += bgR[bi] * wt; gG += bgG[bi] * wt; gB += bgB[bi] * wt; gL += bgL[bi] * wt; gW += wt;
  }
  gR = Math.max(32, gR / gW); gG = Math.max(32, gG / gW); gB = Math.max(32, gB / gW); gL = Math.max(32, gL / gW);

  // Pass 2: detect blocks covering coloured photos or dense dark areas ("holes") relative to global paper tint.
  const photo = new Float32Array(gn);
  let validCount = 0;
  for (let by = 0; by < gy; by++) {
    const y0 = by * bs, y1 = Math.min(h, y0 + bs);
    const sy = Math.max(1, Math.floor((y1 - y0) / 14));
    for (let bx = 0; bx < gx; bx++) {
      const x0 = bx * bs, x1 = Math.min(w, x0 + bs);
      const sx = Math.max(1, Math.floor((x1 - x0) / 14));
      let cnt = 0, colCnt = 0, darkCnt = 0;
      const bi = by * gx + bx;
      const localL = Math.max(bgL[bi], gL * 0.5);
      for (let y = y0; y < y1; y += sy) {
        let idx = (y * w + x0) * 4;
        for (let x = x0; x < x1; x += sx, idx += sx * 4) {
          let r = rgba[idx], g = rgba[idx + 1], b = rgba[idx + 2];
          const a = rgba[idx + 3];
          if (a < 255) {
            const inv = 255 - a;
            r = (r * a + 255 * inv + 127) / 255 | 0;
            g = (g * a + 255 * inv + 127) / 255 | 0;
            b = (b * a + 255 * inv + 127) / 255 | 0;
          }
          // Normalise chromaticity against global paper tint so yellow paper has ~0 colourfulness.
          const nr = r / gR, ng = g / gG, nb = b / gB;
          const mx = Math.max(nr, ng, nb), mn = Math.min(nr, ng, nb);
          const relChroma = mx - mn;
          const rawChroma = Math.max(r, g, b) - Math.min(r, g, b);
          if (relChroma > 0.20 && rawChroma > 24) colCnt++;
          const l = 0.299 * r + 0.587 * g + 0.114 * b;
          if (l < localL * 0.65) darkCnt++;
          cnt++;
        }
      }
      const cf = colCnt / Math.max(1, cnt), df = darkCnt / Math.max(1, cnt);
      blkChroma[bi] = cf; blkDark[bi] = df;
      const bgRelChroma = Math.max(bgR[bi] / gR, bgG[bi] / gG, bgB[bi] / gB) - Math.min(bgR[bi] / gR, bgG[bi] / gG, bgB[bi] / gB);
      const isColPhoto = cf > 0.28 || (cf > 0.16 && bgRelChroma > 0.16);
      const isDarkBlock = bgL[bi] < gL * 0.42 && (df > 0.35 || cf > 0.12) || df > 0.55;
      if (isColPhoto || isDarkBlock) {
        valid[bi] = 0;
        photo[bi] = isColPhoto ? clamp((cf - 0.14) / 0.26, 0.35, 1) : clamp((df - 0.40) / 0.30, 0.25, 0.85);
      } else {
        valid[bi] = 1;
        validCount++;
      }
    }
  }

  // If almost the entire image is flagged (e.g. solid photo), treat all blocks as valid background so division stays bounded.
  if (validCount < Math.max(1, gn * 0.08)) {
    valid.fill(1);
    photo.fill(0.85);
  } else {
    // Fill holes smoothly from valid neighbours via iterative relaxation.
    const iters = Math.min(48, Math.max(gx, gy) + 4);
    const nR = new Float32Array(bgR), nG = new Float32Array(bgG), nB = new Float32Array(bgB);
    const has = new Uint8Array(valid);
    for (let it = 0; it < iters; it++) {
      let changed = false;
      for (let by = 0; by < gy; by++) {
        for (let bx = 0; bx < gx; bx++) {
          const bi = by * gx + bx;
          if (valid[bi]) continue;
          let sr = 0, sg = 0, sb = 0, sw_ = 0;
          if (bx > 0 && has[bi - 1]) { sr += bgR[bi - 1]; sg += bgG[bi - 1]; sb += bgB[bi - 1]; sw_++; }
          if (bx + 1 < gx && has[bi + 1]) { sr += bgR[bi + 1]; sg += bgG[bi + 1]; sb += bgB[bi + 1]; sw_++; }
          if (by > 0 && has[bi - gx]) { sr += bgR[bi - gx]; sg += bgG[bi - gx]; sb += bgB[bi - gx]; sw_++; }
          if (by + 1 < gy && has[bi + gx]) { sr += bgR[bi + gx]; sg += bgG[bi + gx]; sb += bgB[bi + gx]; sw_++; }
          if (sw_ > 0) {
            nR[bi] = sr / sw_; nG[bi] = sg / sw_; nB[bi] = sb / sw_;
            has[bi] = 1; changed = true;
          }
        }
      }
      bgR.set(nR); bgG.set(nG); bgB.set(nB);
      if (!changed && it > 4) break;
    }
  }

  // Smooth the background surface and photo mask so transitions never show block seams.
  smoothGrid(bgR, gx, gy, 2);
  smoothGrid(bgG, gx, gy, 2);
  smoothGrid(bgB, gx, gy, 2);
  smoothGrid(photo, gx, gy, 1);

  // Estimate typical paper noise from valid blocks to choose a clean white point that keeps faint pencil lines.
  const noises = [];
  for (let i = 0; i < gn; i++) if (valid[i]) noises.push(blkNoise[i]);
  noises.sort((a, b) => a - b);
  const medSpan = noises.length ? noises[noises.length >> 1] : 10; // p96 - p70 on paper
  const estSigma = medSpan * 0.55;
  const whitePt = clamp(0.955 - 1.35 * (estSigma / 255), 0.875, 0.955);
  const blackPt = 0.05;
  const gamma = 1.48;

  // Precompute tone curve LUT (1024 entries) for fast inner loop.
  const LUT_N = 1024;
  const lut = new Uint8Array(LUT_N + 1);
  const invSpan = 1 / (whitePt - blackPt);
  for (let i = 0; i <= LUT_N; i++) {
    const v = i / LUT_N;
    if (v >= whitePt) lut[i] = 255;
    else if (v <= blackPt) lut[i] = 0;
    else lut[i] = Math.round(255 * Math.pow((v - blackPt) * invSpan, gamma));
  }

  // Precompute bilinear grid coordinates per x column and y row.
  const bx0 = new Int32Array(w), bx1 = new Int32Array(w), bfx = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const u = clamp((x + 0.5) / bs - 0.5, 0, gx - 1);
    const i0 = u | 0;
    bx0[x] = i0; bx1[x] = i0 + 1 < gx ? i0 + 1 : gx - 1; bfx[x] = u - i0;
  }

  const invAmt = 1 - amt;
  const rowBR = new Float32Array(gx), rowBG = new Float32Array(gx), rowBB = new Float32Array(gx), rowPW = new Float32Array(gx);

  for (let y = 0; y < h; y++) {
    const v = clamp((y + 0.5) / bs - 0.5, 0, gy - 1);
    const j0 = v | 0, j1 = j0 + 1 < gy ? j0 + 1 : gy - 1, fy = v - j0, ify = 1 - fy;
    const r0 = j0 * gx, r1 = j1 * gx;
    for (let bx = 0; bx < gx; bx++) {
      rowBR[bx] = bgR[r0 + bx] * ify + bgR[r1 + bx] * fy;
      rowBG[bx] = bgG[r0 + bx] * ify + bgG[r1 + bx] * fy;
      rowBB[bx] = bgB[r0 + bx] * ify + bgB[r1 + bx] * fy;
      rowPW[bx] = photo[r0 + bx] * ify + photo[r1 + bx] * fy;
    }

    let idx = y * w * 4;
    for (let x = 0; x < w; x++, idx += 4) {
      let r = rgba[idx], g = rgba[idx + 1], b = rgba[idx + 2];
      const a = rgba[idx + 3];
      if (a < 255) {
        const inv = 255 - a;
        r = (r * a + 255 * inv + 127) / 255 | 0;
        g = (g * a + 255 * inv + 127) / 255 | 0;
        b = (b * a + 255 * inv + 127) / 255 | 0;
      }

      const i0 = bx0[x], i1 = bx1[x], fx = bfx[x], ifx = 1 - fx;
      const br = rowBR[i0] * ifx + rowBR[i1] * fx;
      const bg = rowBG[i0] * ifx + rowBG[i1] * fx;
      const bb = rowBB[i0] * ifx + rowBB[i1] * fx;
      const pw = rowPW[i0] * ifx + rowPW[i1] * fx;

      const nr = r / br, ng = g / bg, nb = b / bb;
      const ir = nr >= 1 ? LUT_N : nr <= 0 ? 0 : (nr * LUT_N + 0.5) | 0;
      const ig = ng >= 1 ? LUT_N : ng <= 0 ? 0 : (ng * LUT_N + 0.5) | 0;
      const ib = nb >= 1 ? LUT_N : nb <= 0 ? 0 : (nb * LUT_N + 0.5) | 0;

      let dr = lut[ir], dg = lut[ig], db = lut[ib];

      // Slight saturation boost for coloured pens on white paper without colouring neutral grey/white.
      if (colour && (dr < 245 || dg < 245 || db < 245)) {
        const mx = dr > dg ? (dr > db ? dr : db) : (dg > db ? dg : db);
        const mn = dr < dg ? (dr < db ? dr : db) : (dg < db ? dg : db);
        if (mx - mn > 18) {
          const l = 0.299 * dr + 0.587 * dg + 0.114 * db;
          dr = clamp255(l + (dr - l) * 1.14);
          dg = clamp255(l + (dg - l) * 1.14);
          db = clamp255(l + (db - l) * 1.14);
        }
      }

      // Preserve photo/coloured illustration tones with gentle light balancing instead of paper clipping.
      if (pw > 0.01) {
        const gain = Math.min(1.45, 240 / Math.max(48, 0.299 * br + 0.587 * bg + 0.114 * bb));
        const pr = clamp255(r * gain * (gL / br * 0.35 + 0.65));
        const pg = clamp255(g * gain * (gL / bg * 0.35 + 0.65));
        const pb = clamp255(b * gain * (gL / bb * 0.35 + 0.65));
        const ipw = 1 - pw;
        dr = (dr * ipw + pr * pw + 0.5) | 0;
        dg = (dg * ipw + pg * pw + 0.5) | 0;
        db = (db * ipw + pb * pw + 0.5) | 0;
      }

      if (!colour) {
        const gray = (77 * dr + 150 * dg + 29 * db + 128) >> 8;
        dr = dg = db = gray;
      }

      if (amt < 1) {
        rgba[idx] = (r * invAmt + dr * amt + 0.5) | 0;
        rgba[idx + 1] = (g * invAmt + dg * amt + 0.5) | 0;
        rgba[idx + 2] = (b * invAmt + db * amt + 0.5) | 0;
      } else {
        rgba[idx] = dr; rgba[idx + 1] = dg; rgba[idx + 2] = db;
      }
      rgba[idx + 3] = 255;
    }
  }
  return rgba;
}

// Judge whether a picture looks like a photographed/scanned page of writing and how uneven its lighting is.
export function judge(rgba, w, h) {
  if (!rgba || w < 8 || h < 8 || rgba.length < w * h * 4) return { paper: 0, uneven: 0 };
  const { sw, sh, lum, r, g, b } = reduce(rgba, w, h, 320);
  const n = sw * sh;
  if (n < 64) return { paper: 0, uneven: 0 };

  // Global luminance percentiles.
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) hist[lum[i]]++;
  let acc = 0, p50 = 0, p85 = 0, p95 = 0;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (!p50 && acc >= n * 0.50) p50 = i;
    if (!p85 && acc >= n * 0.85) p85 = i;
    if (!p95 && acc >= n * 0.95) { p95 = i; break; }
  }

  // Estimate dominant bright colour (paper tint candidate) from pixels near [p70..p95].
  let prSum = 0, pgSum = 0, pbSum = 0, pCnt = 0;
  const loBand = Math.max(90, p85 - 25);
  for (let i = 0; i < n; i++) {
    if (lum[i] >= loBand && lum[i] <= p95) { prSum += r[i]; pgSum += g[i]; pbSum += b[i]; pCnt++; }
  }
  if (pCnt < n * 0.08 || p85 < 105) return { paper: 0, uneven: 0 };
  const gR = prSum / pCnt, gG = pgSum / pCnt, gB = pbSum / pCnt;
  const gL = 0.299 * gR + 0.587 * gG + 0.114 * gB;
  const tintCast = (Math.max(gR, gG, gB) - Math.min(gR, gG, gB)) / Math.max(1, gL);

  // Classify pixels: light-flat background, colourful non-paper, dark blobs vs thin dark strokes near light paper.
  const isLightFlat = new Uint8Array(n);
  let lightFlatCnt = 0, vividCnt = 0, darkCnt = 0, pureWhiteCnt = 0, flatNoiseSum = 0;
  const lightThr = Math.max(95, gL * 0.62);

  for (let y = 1; y < sh - 1; y++) {
    const row = y * sw;
    for (let x = 1; x < sw - 1; x++) {
      const o = row + x, lv = lum[o];
      const grad = Math.abs(lv - lum[o - 1]) + Math.abs(lv - lum[o - sw]);
      const nr = r[o] / Math.max(1, gR), ng = g[o] / Math.max(1, gG), nb = b[o] / Math.max(1, gB);
      const relChroma = Math.max(nr, ng, nb) - Math.min(nr, ng, nb);
      const rawChroma = Math.max(r[o], g[o], b[o]) - Math.min(r[o], g[o], b[o]);
      if (rawChroma > 34 && relChroma > 0.18) vividCnt++;
      if (lv >= lightThr && grad < 22 && relChroma < 0.20) {
        isLightFlat[o] = 1;
        lightFlatCnt++;
        flatNoiseSum += grad;
        if (r[o] >= 250 && g[o] >= 250 && b[o] >= 250) pureWhiteCnt++;
      } else if (lv < gL * 0.78) {
        darkCnt++;
      }
    }
  }

  // Thin dark strokes: pixels noticeably darker than nearby light-flat paper within a small radius.
  let thinStrokeCnt = 0, solidDarkCnt = 0;
  const rad = 4;
  for (let y = rad; y < sh - rad; y++) {
    const row = y * sw;
    for (let x = rad; x < sw - rad; x++) {
      const o = row + x;
      if (isLightFlat[o]) continue;
      // Check 4 cardinal neighbours at distance rad for nearby light-flat paper.
      const nL = isLightFlat[o - rad] ? lum[o - rad] : 0;
      const nR = isLightFlat[o + rad] ? lum[o + rad] : 0;
      const nU = isLightFlat[o - rad * sw] ? lum[o - rad * sw] : 0;
      const nD = isLightFlat[o + rad * sw] ? lum[o + rad * sw] : 0;
      const nearMax = Math.max(nL, nR, nU, nD);
      if (nearMax > 0 && lum[o] < nearMax - 18) thinStrokeCnt++;
      else if (lum[o] < gL * 0.72) solidDarkCnt++;
    }
  }

  const innerN = Math.max(1, (sw - 2) * (sh - 2));
  const lightFrac = lightFlatCnt / innerN;
  const vividFrac = vividCnt / innerN;
  const strokeFrac = thinStrokeCnt / innerN;
  const thinRatio = thinStrokeCnt / Math.max(1, thinStrokeCnt + solidDarkCnt);

  // A page of writing has lots of flat neutral light area, thin dark strokes (not huge solid dark regions), and low colour saturation overall.
  const lightScore = clamp((lightFrac - 0.28) / 0.42, 0, 1);
  const strokeScore = clamp((strokeFrac - 0.0025) / 0.028, 0, 1) * clamp((thinRatio - 0.12) / 0.38, 0, 1);
  const neutralScore = clamp(1 - (vividFrac - 0.14) / 0.28, 0, 1) * clamp(1 - (tintCast - 0.30) / 0.25, 0, 1);
  const paper = clamp(lightScore * (0.25 + 0.75 * strokeScore) * neutralScore, 0, 1);

  // Measure lighting unevenness across paper-bearing blocks (16 blocks along longer side).
  const bs = Math.max(8, Math.round(Math.max(sw, sh) / 14));
  const gx = Math.max(1, Math.ceil(sw / bs)), gy = Math.max(1, Math.ceil(sh / bs));
  const blockBg = [];
  for (let by = 0; by < gy; by++) {
    const y0 = by * bs, y1 = Math.min(sh, y0 + bs);
    for (let bx = 0; bx < gx; bx++) {
      const x0 = bx * bs, x1 = Math.min(sw, x0 + bs);
      const vals = [];
      for (let y = y0; y < y1; y++) {
        const row = y * sw;
        for (let x = x0; x < x1; x++) if (isLightFlat[row + x]) vals.push(lum[row + x]);
      }
      if (vals.length >= (x1 - x0) * (y1 - y0) * 0.25) {
        vals.sort((a, b) => a - b);
        blockBg.push(vals[(vals.length * 0.75) | 0]);
      }
    }
  }
  blockBg.sort((a, b) => a - b);

  let range = 0, dimness = 0;
  if (blockBg.length >= 2) {
    const lo = blockBg[Math.floor(blockBg.length * 0.08)];
    const hi = blockBg[Math.min(blockBg.length - 1, Math.floor(blockBg.length * 0.92))];
    const med = blockBg[blockBg.length >> 1];
    range = (hi - lo) / 255;
    dimness = (255 - med) / 255;
  } else {
    dimness = (255 - p85) / 255;
  }
  const flatNoise = lightFlatCnt > 0 ? (flatNoiseSum / lightFlatCnt) / 255 : 0;
  const pureFrac = lightFlatCnt > 0 ? pureWhiteCnt / lightFlatCnt : 0;

  // Flat pure-white screenshots and drawings have range ~ 0, dimness ~ 0, tintCast ~ 0, noise ~ 0.
  let uneven = clamp(range * 2.2 + Math.max(0, dimness - 0.02) * 1.8 + Math.max(0, tintCast - 0.03) * 1.4 + Math.max(0, flatNoise - 0.005) * 4, 0, 1);
  if (pureFrac > 0.92 && range < 0.02) uneven *= 0.1;

  return { paper, uneven };
}
