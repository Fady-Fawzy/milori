// Undo and redo for the open PDF and its whiteboard, in the order things were done. Only what was done in this tab is kept.
// A step is a list of parts that do not depend on each other: what was there before, and what came of it. Going back is the
// same change the other way round, except for parts that another tab has changed since: bringing those back would undo the
// other tab's work, or leave the ink twice.
const STEPS = 500, ROOM = 6e6; // steps, and numbers held by them (24 MB)

const partsOf = ({ before, after }) => {
  const parts = new Map(before.map(b => [b.id, { before: [b], after: [] }]));
  for (const a of after) { const p = parts.get(a.of) ?? parts.get(a.id); if (p) p.after.push(a); else parts.set(a.id, { before: [], after: [a] }); }
  return [...parts.values()];
};
const sizeOf = ({ parts }) => { let n = 0; for (const p of parts) for (const s of [...p.before, ...p.after]) n += s.pts.length; return n; };

export class History extends EventTarget {
  #back = []; #forth = []; #held = 0; #seen;
  // Steps on ink that is not `seen` are passed over and kept, so nothing ever changes out of sight.
  constructor(seen = () => true) { super(); this.#seen = seen; }
  join(notes) {
    notes.addEventListener('edit', ({ detail }) => {
      const step = { notes, parts: partsOf(detail) }; for (const s of this.#forth) this.#held -= sizeOf(s);
      this.#forth = []; this.#back.push(step); this.#held += sizeOf(step);
      this.#trim();
      this.tell();
    });
    notes.addEventListener('opened', () => { const others = pile => pile.filter(s => s.notes !== notes); this.#back = others(this.#back); this.#forth = others(this.#forth); this.#held = [...this.#back, ...this.#forth].reduce((n, s) => n + sizeOf(s), 0); this.tell(); });
  }
  #trim() { while (this.#back.length > STEPS || this.#held > ROOM && this.#back.length > 1) this.#held -= sizeOf(this.#back.shift()); }
  // Keep just this board's steps while another board uses the same Notes.
  save(notes) {
    const mine = pile => pile.filter(s => s.notes === notes), back = mine(this.#back), forth = mine(this.#forth);
    return back.length || forth.length ? { back, forth } : null;
  }
  restore({ back, forth }) {
    // A line written while the board was loading comes last and starts its own redo list.
    if (this.#back.length || this.#forth.length) forth = [];
    this.#back.unshift(...back); this.#forth.push(...forth);
    for (const step of [...back, ...forth]) this.#held += sizeOf(step); this.#trim(); this.tell();
  }
  #last(pile) { return pile.findLastIndex(s => this.#seen(s.notes)); }
  get canUndo() { return this.#last(this.#back) >= 0; }
  get canRedo() { return this.#last(this.#forth) >= 0; }
  // Both answer with the strokes concerned and whose they are, so the app can show the place, or null when there is nothing to do.
  undo() { return this.#go(this.#back, this.#forth, 'after', 'before'); }
  redo() { return this.#go(this.#forth, this.#back, 'before', 'after'); }
  #go(pile, other, from, to) {
    let shown = null;
    for (let i; !shown && (i = this.#last(pile)) >= 0;) {
      const [step] = pile.splice(i, 1), { notes } = step; this.#held -= sizeOf(step); const parts = step.parts.filter(p => p[from].every(s => notes.has(s)) && p[to].every(s => !notes.there(s) || p[from].some(f => f.id === s.id && f.page === s.page))); if (!parts.length) continue;
      const left = { notes, parts }; other.push(left); this.#held += sizeOf(left);
      const gone = parts.flatMap(p => p[from]), back = parts.flatMap(p => p[to]); notes.apply(gone, back); shown = { notes, strokes: back.length ? back : gone };
    }
    this.tell(); return shown;
  }
  tell() { this.dispatchEvent(new Event('changed')); }
}
