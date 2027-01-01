import { pack } from './pack.js';

// Gets every change onto the disk. A change leaves this list only when the disk has confirmed it.
// If saving fails it tries again, sooner first and then every half minute, for as long as the tab is open.
export class Saver extends EventTarget {
  #store; #left = new Map(); #busy = false; #timer = 0; #tries = 0; error = null; stall = 20000; // ms after which a disk that has not answered is said to be silent
  constructor(store) { super(); this.#store = store; }
  get waiting() { return this.#left.size; }
  get all() { return [...this.#left.values()]; }
  holds(doc, page, id) { return this.#left.has(`${doc}/${page}/${id}`); }
  // What the disk does not have yet belongs on a page that is read from the disk meanwhile.
  pending(doc, page) { return [...this.#left.values()].filter(c => c.doc === doc && !c.fact && c.page === page); }
  facts(doc) { return Object.fromEntries([...this.#left.values()].filter(c => c.doc === doc && c.fact).map(c => [c.id, c.value])); }

  add(doc, gone, puts) {
    for (const { page, id } of gone) this.#left.set(`${doc}/${page}/${id}`, { doc, page, id, stroke: null });
    for (const s of puts) this.#left.set(`${doc}/${s.page}/${s.id}`, { doc, page: s.page, id: s.id, stroke: s });
    if (!this.error) this.#send(); else this.#tell();
  }
  // Small facts about a document that must not be lost either, such as how many pages its whiteboard has
  set(doc, values) { for (const [id, value] of Object.entries(values)) this.#left.set(`${doc}/set/${id}`, { doc, id, value, stroke: null, fact: true }); if (!this.error) this.#send(); else this.#tell(); }
  now() { clearTimeout(this.#timer); this.#timer = 0; return this.#send(); }
  async #send() {
    if (this.#busy || !this.#left.size) return;
    this.#busy = true;
    const batch = [...this.#left], byDoc = Map.groupBy(batch, ([, c]) => c.doc);
    // A disk, or the worker at it, that never answers must not look as if all were well.
    const silent = setTimeout(() => { this.error = Object.assign(new Error('The disk does not answer'), { name: 'Stalled' }); this.#tell(); }, this.stall);
    try {
      for (const [doc, list] of byDoc) {
        const facts = {}, puts = [], dels = []; for (const [, c] of list) if (c.fact) facts[c.id] = c.value; else if (c.stroke) puts.push(c.stroke); else dels.push([c.page, c.id]);
        const ink = pack(puts, dels); await this.#store.call('saveInk', { doc, ink, set: Object.keys(facts).length ? facts : null }, [ink.pts.buffer]);
        for (const [k, c] of list) if (this.#left.get(k) === c) this.#left.delete(k); // unless it changed again meanwhile
      }
      const failed = this.error; this.error = null; this.#tries = 0; this.#busy = false;
      if (failed) this.dispatchEvent(new Event('recovered'));
      if (this.#left.size) this.#send(); else this.dispatchEvent(new Event('saved'));
    } catch (e) {
      this.#busy = false; this.error = e; this.#tell();
      clearTimeout(this.#timer); this.#timer = setTimeout(() => this.now(), Math.min(30000, 500 * 2 ** this.#tries++));
    } finally { clearTimeout(silent); }
  }
  #tell() { this.dispatchEvent(new Event('failed')); }
}
