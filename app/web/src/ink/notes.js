// The ink of the open PDF. Pages are read when first needed. Every edit is one kind of change: these strokes were there
// before, and these are there after. Drawing, erasing, moving and undoing are all that same thing.
import { boxOf, layerOf, lookOf, join, meets, isThing } from './shape.js';
import { Swap, HEAVY, FRESH } from './sheet.js';
import { pack, unpack } from './pack.js';

const CELL = 48, LARGE = 600; // points; the side of a square in the index of what lies where. A line that lies in more squares than this is kept aside

class Index {
  #cells = new Map(); #all = new Set(); #large = new Set();
  #count([l, t, r, b]) { return (Math.floor(r / CELL) - Math.floor(l / CELL) + 1) * (Math.floor(b / CELL) - Math.floor(t / CELL) + 1); }
  #each([l, t, r, b], f) { for (let y = Math.floor(t / CELL); y <= Math.floor(b / CELL); y++) for (let x = Math.floor(l / CELL); x <= Math.floor(r / CELL); x++) f(y * 65536 + x); }
  add(s) { this.#all.add(s); if (this.#count(s.box) > LARGE) return void this.#large.add(s); this.#each(s.box, k => { const c = this.#cells.get(k); if (c) c.add(s); else this.#cells.set(k, new Set([s])); }); }
  remove(s) { this.#all.delete(s); if (this.#large.delete(s)) return; this.#each(s.box, k => { const c = this.#cells.get(k); c?.delete(s); if (c?.size === 0) this.#cells.delete(k); }); }
  near(box) { // in drawing order
    const found = new Set(), look = list => { for (const s of list) if (meets(s.box, box)) found.add(s); };
    if (this.#count(box) > this.#all.size) look(this.#all); else { this.#each(box, k => { const c = this.#cells.get(k); if (c) look(c); }); look(this.#large); } // a whiteboard seen from far away has more squares than lines
    return [...found].sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : 1));
  }
}

const pileOf = (page, s) => s.tool === 'cover' ? page.covers : isThing(s) ? page.things : null, isInk = s => s.tool !== 'cover' && !isThing(s);

export class PageNotes {
  strokes = new Map(); covers = new Map(); things = new Map(); flaps = new Set(); sheets = new Set(); // covers and things are kept as strokes are, and are no ink: whatever goes through the ink does not meet them. `flaps` show them
  loaded = false; ready; gone = new Set(); #index = { mark: new Index(), pen: new Index() }; top = 0;
  constructor(page, painter) { this.page = page; this.painter = painter; }
  // Gives the painter this page's ink. After that it only hears of changes.
  #handed = false;
  hand() {
    if (this.#handed) return; this.#handed = this.loaded; // while the ink is still being read this is only a part, so it is given again
    const ink = pack([...this.strokes.values()].map(record)); this.painter.send('page', { page: this.page, ink }, [ink.pts.buffer]);
  }
  // A place in the drawing order for new ink here: above what is here, also when this computer's clock is behind that.
  #given = 0;
  newZ() { return this.#given = Math.max(nextZ(), Math.floor(Math.max(this.top, this.#given)) + 1 + share); }
  near(layer, box) { return this.#index[layer].near(box); }
  find(id) { return this.strokes.get(id) ?? this.covers.get(id) ?? this.things.get(id); } // in any form
  put(s) { this.take(s.id); s.box ??= boxOf(s); if (s.z > this.top) this.top = s.z; /* also things: what is put down next lies above them */ const pile = pileOf(this, s); if (pile) { pile.set(s.id, s); return; } s.path = null; this.strokes.set(s.id, s); this.#index[layerOf(s.tool)].add(s); }
  take(id) { for (const pile of [this.covers, this.things]) { const c = pile.get(id); if (c) { pile.delete(id); return c; } } const s = this.strokes.get(id); if (!s) { if (!this.loaded) this.gone.add(id); return null; } this.strokes.delete(id); this.#index[layerOf(s.tool)].remove(s); s.path = s.near = null; return s; }
  rest() { for (const s of this.strokes.values()) s.path = s.near = null; if (this.#handed) { this.#handed = false; this.painter.send('forget', { page: this.page }); } } // off screen: keep the ink, give back what is quick to make again
  show(...a) { for (const s of this.sheets) s.changed(...a); }
  work(...a) { let n = 0; for (const s of this.sheets) n += s.work(...a); return n; }
}

// On the page a stroke may also carry `path`, `box` and `near`, which can be made again, and `of`: the id of the stroke it was cut from.
const record = s => ({ page: s.page, id: s.id, ...lookOf(s), z: s.z, pts: s.pts });
let last = 0, changes = 0; // changes are counted over the PDF and the whiteboard together
const share = crypto.getRandomValues(new Uint16Array(1))[0] % 4096 / 4096; // this tab's own part of a millisecond, so two tabs never give the same place
export const nextZ = () => (last = Math.max(last + 1, Date.now())) + share; // later ink lies on top, also ink from another tab
const mine = [...crypto.getRandomValues(new Uint8Array(12))].map(v => v.toString(36).padStart(2, '0')).join(''); let made = 0; // this tab's own start, unlike any other tab's, and a count: an eraser needs hundreds of ids a second
export const newId = () => mine + (made++).toString(36);

export class Notes extends EventTarget {
  #store; #saver; #painter; #pages = new Map(); doc = null;
  constructor(store, saver, painter) { super(); this.#store = store; this.#saver = saver; this.#painter = painter; }
  open(doc) { this.#pages = new Map(); this.doc = doc; this.#painter.send('reset'); this.dispatchEvent(new Event('opened')); }

  page(i) {
    let p = this.#pages.get(i);
    if (!p) { p = new PageNotes(i, this.#painter); this.#pages.set(i, p); p.ready = this.#load(p, this.doc); }
    return p;
  }
  async #load(p, doc) {
    for (let wait = 200; ; wait = Math.min(5000, wait * 2)) {
      try {
        const unsaved = this.#saver.pending(doc, p.page), ink = await this.#store.call('ink', { doc, page: p.page });
        // What was still on its way to the disk when it was asked counts more than what it answers.
        for (const c of unsaved) if (!c.stroke) p.gone.add(c.id); else if (!p.gone.has(c.id) && !p.find(c.id)) p.put({ ...c.stroke });
        for (const s of unpack(ink).puts) if (!p.gone.has(s.id) && !p.find(s.id)) { s.page = p.page; p.put(s); }
        break;
      } catch (e) { // ink that cannot be read must never look like a page without ink
        if (this.doc !== doc) return;
        console.warn(`Notes of page ${p.page + 1} not read yet: ${e.message}`); this.dispatchEvent(new CustomEvent('unread', { detail: e.message }));
        await new Promise(r => setTimeout(r, wait));
      }
    }
    p.loaded = true; p.gone.clear();
    // Whatever arrived while reading is on the page already, in the right order.
  }

  // The one way ink changes here. It shows at once and is on its way to the disk before this returns.
  change(before, after) { this.show(before, after); this.keep(before, after); }
  // The two halves, for a change that grows while the pen is down, like rubbing out. `area` is all that looks different.
  // With `then` everything changes on screen in one moment, and that is called in the same moment.
  show(before, after, area, then) { this.#apply(before, after, area, then); }
  keep(before, after) { this.#save(before, after); this.dispatchEvent(new CustomEvent('edit', { detail: { before, after } })); }
  apply(before, after) { this.#apply(before, after); this.#save(before, after); } // for undo, which is not itself a new edit
  #save(before, after) {
    const stay = new Set(after.map(a => `${a.page}/${a.id}`)); this.#saver.add(this.doc, before.filter(b => !stay.has(`${b.page}/${b.id}`)), after.map(record));
  }
  #apply(before, after, area, then) {
    const areas = new Map(), folded = new Set(), touch = (s, page) => { if (!isInk(s)) return folded.add(page); const k = `${page}/${layerOf(s.tool)}`; areas.set(k, join(areas.get(k), s.box)); };
    for (const s of before) { const was = this.page(s.page).take(s.id); if (was) touch(was, s.page); }
    const plain = !before.length && after.length === 1 && after[0].z > this.page(after[0].page).top;
    for (const s of after) { this.page(s.page).put(s); touch(s, s.page); }
    const seq = ++changes, ink = pack(after.filter(isInk).map(record), before.map(s => [s.page, s.id])); this.#painter.send('change', { seq, ink }, [ink.pts.buffer]);
    const fold = () => { for (const page of folded) for (const f of this.page(page).flaps) f.draw(); };
    const list = [...areas].map(([k, box]) => { const [page, layer] = k.split('/'); return [this.page(+page), layer, area ?? box]; });
    const swap = then && list.reduce((n, [page, layer, box]) => n + page.work(layer, box), 0) > FRESH ? new Swap(() => { fold(); then(); }) : null; // too much to draw at once: drawn aside, then shown together
    for (const [page, layer, box] of list) page.show(layer, box, plain ? after[0] : null, seq, swap, area ? HEAVY : FRESH); if (swap) swap.close(); else { fold(); then?.(); }
    this.dispatchEvent(new CustomEvent('changed', { detail: [...new Set([...before, ...after].map(s => s.page))] }));
  }
  there({ page, id }) { return !!this.#pages.get(page)?.find(id); }
  // Is this stroke still here, as it was?
  has(s) {
    const now = this.#pages.get(s.page)?.find(s.id); if (now === s) return true;
    return !!now && now.color === s.color && now.width === s.width && now.opacity === s.opacity && now.text === s.text && now.size === s.size && now.pts.length === s.pts.length && now.pts.every((v, i) => v === s.pts[i]);
  }
  // Another tab changed this same PDF. It has saved its ink already, so this only shows it.
  absorb({ puts, dels }) {
    const before = [], after = [];
    for (const [page, id] of dels) if (!this.#saver.holds(this.doc, page, id)) before.push({ page, id, tool: 'pen' });
    for (const r of puts) if (!this.#saver.holds(this.doc, r.page, r.id)) { if (this.there(r)) before.push(r); after.push(r); }
    const known = s => this.#pages.has(s.page); // a page not read yet will find the change on the disk
    const [gone, come] = [before.filter(known), after.filter(known)]; this.#apply(gone, come);
    this.dispatchEvent(new CustomEvent('absorbed', { detail: { gone, come } }));
  }
}
