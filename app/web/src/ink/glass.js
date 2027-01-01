// A canvas the size of the window, lying on the column of pages, for what is being drawn right now.
import { Outline, fill } from './shape.js';

export class Glass {
  constructor(stage, fast) {
    this.el = document.createElement('canvas'); this.el.className = 'glass'; this.fast = fast; this.stage = stage;
    this.g = this.el.getContext('2d', { desynchronized: fast }); this.w = this.h = 0; this.known = new Set();
  }
  // Placed on whole device pixels, like the tiles below it, so ink looks the same on both. The highlighter's canvas lies
  // inside the page with the saved highlighter ink, below the pen ink, so nothing changes when it is lifted.
  lay(viewport, page = -1, kind = 'pen', color = '#000000') {
    const d = viewport.dpr, [x, y] = viewport.look(), [w, h] = viewport.size, X = Math.round(x * d), top_ = Math.round(viewport.over * d), Y = Math.round(y * d) - top_, W = Math.floor(w * d), H = Math.floor(h * d) + top_;
    if (this.w !== W || this.h !== H) { this.w = this.el.width = W; this.h = this.el.height = H; this.el.style.width = W / d + 'px'; this.el.style.height = H / d + 'px'; }
    else if (this.warm || this.X !== X || this.Y !== Y) this.wipe();
    const home = viewport.view(page)?.ink?.marks ?? this.stage, f = home === this.stage ? null : viewport.frameOf(page), left = f ? X - Math.round(f.left * d) : X, top = f ? Y - Math.round(f.top * d) : Y;
    this.X = X; this.Y = Y; if (this.left !== left || this.top !== top || this.d !== d) { this.left = left; this.top = top; this.d = d; this.el.style.left = left / d + 'px'; this.el.style.top = top / d + 'px'; }
    if (this.el.parentNode !== home) { if (!this.el.isConnected) this.known.clear(); home.append(this.el); }
    const way = kind === 'pencil' ? kind + color : 'plain'; if (!this.known.has(way)) { this.known.add(way); this.#warm(kind, color); }
  }
  // The first ink on a new canvas makes the graphics chip prepare for a moment. Better now than under the pen.
  #warm(kind, color) { this.warm = true; const { g } = this, o = new Outline(kind, 3); for (let i = 0; i < 12; i++) o.add(20 + 6 * i, 30 + 9 * Math.sin(i), .2 + i / 20); o.tail(); g.setTransform(1, 0, 0, 1, 0, 0); fill(g, { color, opacity: .004 }, o.path()); g.globalAlpha = 1; requestAnimationFrame(() => requestAnimationFrame(() => { if (this.warm) this.wipe(); })); }
  wipe(box = [0, 0, this.w, this.h]) { this.warm = false; this.g.setTransform(1, 0, 0, 1, 0, 0); this.g.clearRect(box[0], box[1], box[2] - box[0], box[3] - box[1]); }
  remove() { this.el.remove(); }
}
