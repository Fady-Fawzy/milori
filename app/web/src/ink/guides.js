// Lines that help to put things in order. When a shape, a picture or a group is moved, its edges and its middle catch on those of the
// others nearby, and a thin line shows what it stands level with. Shift keeps the way straight, and Ctrl lets it go free. Handwriting
// takes no part in this: words have no edges that anyone would want to line up, and would pull at everything.
import { boxThrough, isThing, join } from './shape.js';

const NEAR = 6, LARGE = 40, AROUND = 400; // CSS pixels: how near an edge catches, how large a thing must be, and how far outside the window others are looked for

// A drawn shape has the same thickness all along. What a hand writes never has.
export const isForm = s => isThing(s) || s.pts.length >= 6 && s.pts.every((v, i) => i % 3 !== 2 || v === s.pts[2]);

export class Guides {
  #lasso; #stage; #view; #notes; #lines = null; #shift = false; #ctrl = false; #of = null; #others = [];
  constructor(lasso, stage, view, notes) {
    this.#lasso = lasso; this.#stage = stage; this.#view = view; this.#notes = notes; let x = 0, y = 0;
    const hear = e => { if (e.type === 'pointermove') { if (e.clientX === x && e.clientY === y) return; x = e.clientX; y = e.clientY; } this.#shift = e.shiftKey; this.#ctrl = e.ctrlKey; }; // the engine makes up moves of its own that go nowhere and know of no keys
    for (const t of ['pointermove', 'pointerdown', 'keydown', 'keyup']) addEventListener(t, hear, { capture: true, passive: true });
  }
  // How far the chosen things really go when the hand has gone this far
  move(g, dx, dy) {
    const own = this.#lasso.plain, flat = Math.abs(dx) >= Math.abs(dy); if (this.#shift) { if (flat) dy = 0; else dx = 0; }
    if (this.#ctrl || Math.max(own[2] - own[0], own[3] - own[1]) < LARGE || !this.#lasso.strokes.some(s => isForm(s) || s.tie)) { this.hide(); return [dx, dy]; }
    if (this.#of !== g) { this.#of = g; this.#others = this.#find(own); }
    const across = this.#shift && !flat ? null : this.#catch(own, dx, 0), down = this.#shift && flat ? null : this.#catch(own, dy, 1); if (across) dx += across.by; if (down) dy += down.by;
    this.#draw([across, down], own.map((v, i) => v + (i % 2 ? dy : dx))); return [dx, dy];
  }
  // The boxes of what stands around, on the column of pages. What belongs together counts as one.
  #find(own) {
    const { page, strokes } = this.#lasso, p = this.#notes.page(page), mine = new Set(strokes), m = this.#view.matrixOf(page), [x, y] = this.#view.toStage(this.#view.originX, this.#view.originY), [w, h] = this.#view.size, ties = new Map(), all = [];
    for (const s of [...p.things.values(), ...p.strokes.values()]) {
      if (mine.has(s) || !(s.tie || isForm(s))) continue; const b = boxThrough(m, s.box); if (b[2] < x - AROUND || b[0] > x + w + AROUND || b[3] < y - AROUND || b[1] > y + h + AROUND) continue;
      if (s.tie) ties.set(s.tie, join(ties.get(s.tie) ?? null, b)); else all.push(b);
    }
    return [...all, ...ties.values()].filter(b => Math.max(b[2] - b[0], b[3] - b[1]) >= LARGE).slice(0, 500);
  }
  // Along one way: the nearest of the three lines of any other. Edges count before middles that are as near.
  #catch(own, by, way) {
    let best = null; const mine = [own[way], own[way + 2], (own[way] + own[way + 2]) / 2].map(v => v + by);
    for (const b of this.#others) for (const v of [b[way], b[way + 2], (b[way] + b[way + 2]) / 2]) for (const q of mine) { const off = v - q; if (Math.abs(off) <= NEAR && (!best || Math.abs(off) < Math.abs(best.by) - .01)) best = { by: off, at: v, box: b, way }; }
    return best;
  }
  #draw(found, box) {
    this.#lines ??= [0, 1].map(way => { const e = document.createElement('div'); e.className = `guide ${way ? 'level' : 'plumb'}`; e.hidden = true; return e; });
    found.forEach((f, way) => {
      const e = this.#lines[way]; e.hidden = !f; if (!f) return; if (!e.isConnected) this.#stage.append(e); const o = 1 - way, from = Math.min(box[o], f.box[o]) - 12, to = Math.max(box[o + 2], f.box[o + 2]) + 12;
      e.style.transform = way ? `translate(${from}px,${f.at}px) scaleX(${to - from})` : `translate(${f.at}px,${from}px) scaleY(${to - from})`;
    });
  }
  hide() { for (const e of this.#lines ?? []) e.hidden = true; }
  done() { this.hide(); this.#of = null; this.#others = []; for (const e of this.#lines ?? []) e.remove(); }
}
