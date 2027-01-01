// Looks through the words of every kept PDF, away from the page. It answers one PDF at a time, newest first, so that the first results
// are there at once. It lives only as long as the search is open, and so does what it holds in memory.
import { connect } from '../../lib/rpc.js';
import { open, got } from '../../store/db.js';
import { fold, query } from '../../reader/fold.js';

const HELD = 60e6; // letters kept in memory between one search and the next
const known = new Map(); let held = 0, turn = 0, wanted = null, found = new Map();
const { port1, port2 } = new MessageChannel(), gaps = [];
port1.onmessage = () => gaps.shift()();
const breathe = () => new Promise(r => { gaps.push(r); port2.postMessage(0); }); // lets the next search in

// Words in quotes are one phrase. The others must all be on one page, and are better still when they stand together.
function parse(q) {
  const terms = [], loose = [];
  const rest = q.replace(/["“”«»]([^"“”«»]*)["“”«»]/g, (_, s) => { const f = query(s); if (f) terms.push({ f, typed: s.trim() }); return ' '; });
  for (const typed of rest.split(/\s+/)) { const f = query(typed.replace(/["“”«»]/g, '')); if (f) { terms.push({ f, typed }); loose.push(typed); } }
  const phrase = loose.length > 1 && terms.length === loose.length ? { typed: loose.join(' '), f: query(loose.join(' ')) } : null;
  return { terms, phrase };
}

// The words of one PDF. What was read from the picture of a page is added to the words it has itself, such as a stamp or the number of the page.
async function textsOf(db, d) {
  let t = known.get(d.id); if (t && t.read === d.read) return t;
  const rec = await got(db.transaction('texts').objectStore('texts').get(d.id)); if (!rec) return null;
  t = { read: d.read, pages: rec.pages, raw: rec.raw, at: rec.at, pictured: new Map() };
  for (const w of await got(db.transaction('words').objectStore('words').getAll(IDBKeyRange.bound([d.id], [d.id, []])))) {
    if (!(w.page >= 0 && w.page < t.pages.length)) continue;
    const raw = (Array.isArray(w.lines) ? w.lines : []).map(l => (l?.words ?? []).map(x => (Array.isArray(x) ? x[5] : x?.t) ?? '').join(' ')).join('\n').normalize('NFKC');
    t.pictured.set(w.page, raw); t.pages[w.page] = `${t.pages[w.page]} ${fold([{ s: raw, end: false }]).text}`;
  }
  const size = t.pages.reduce((n, p) => n + p.length, 0); if (held + size <= HELD && !known.has(d.id)) { held += size; known.set(d.id, t); }
  return t;
}

// The line around one of the words, as parts of which every second one is a match
function line(raw, term, terms) {
  const all = fold([{ s: raw, end: false }], true), i = all.text.indexOf(term.f); if (i < 0) return null;
  const a = all.from[i], b = all.from[i + term.f.length - 1] + 1;
  let s = Math.max(0, a - 44), e = Math.min(raw.length, b + 90);
  if (s) { const gap = raw.slice(s, a).search(/\s/); if (gap >= 0) s += gap + 1; }
  if (e < raw.length) { const gap = Math.max(raw.lastIndexOf(' ', e), raw.lastIndexOf('\n', e)); if (gap > b) e = gap; }
  const cut = raw.slice(s, e).replace(/\s+/g, ' ').trim(), f = fold([{ s: cut, end: false }], true), spans = [];
  for (const t of [term, ...terms]) for (let k = f.text.indexOf(t.f); k >= 0; k = f.text.indexOf(t.f, k + t.f.length)) {
    const z = k + t.f.length - 1; let end = f.from[z] + String.fromCodePoint(cut.codePointAt(f.from[z])).length; while (end < cut.length && /\p{M}/u.test(cut[end])) end++;
    spans.push([f.from[k], end]);
  }
  const parts = []; let done = 0;
  for (const [x, y] of spans.sort((p, q) => p[0] - q[0])) { if (y <= done) continue; if (x <= done && parts.length) parts[parts.length - 1] += cut.slice(done, y); else parts.push(cut.slice(done, x), cut.slice(x, y)); done = y; }
  parts.push(cut.slice(done)); if (s) parts[0] = '…' + parts[0]; if (e < raw.length) parts[parts.length - 1] += '…';
  return { parts, rtl: (cut.match(/\p{Script=Arabic}/gu)?.length ?? 0) > (cut.match(/\p{Script=Latin}/gu)?.length ?? 0) };
}

async function hitsOf(t, pages) {
  const out = [];
  for (const { page, term } of pages) {
    const raw = [await t.raw.slice(t.at[page], t.at[page + 1]).text(), t.pictured.get(page)].filter(s => s?.trim()).join('\n'), l = line(raw, term, wanted.terms);
    out.push({ page, seek: term.typed, ...l ?? { parts: [raw.slice(0, 90)], rtl: false } });
  }
  return out;
}

const page = connect(self, {
  async search({ q, n }) {
    turn = n; wanted = parse(q); found = new Map();
    const { terms, phrase } = wanted, db = await open(), docs = (await got(db.transaction('docs').objectStore('docs').getAll())).filter(d => d.kept).sort((a, b) => b.opened - a.opened);
    const short = !terms.some(t => t.f.length > 1);
    if (!short) for (const d of docs) {
      await breathe(); if (turn !== n) return;
      const name = query(d.name ?? ''), named = terms.every(t => name.includes(t.f)), t = await textsOf(db, d).catch(e => (console.warn(`The words of ${d.name} could not be looked at: ${e.message}`), null)), pages = [], apart = [];
      for (let i = 0; t && i < t.pages.length; i++) {
        const text = t.pages[i]; if (!terms.every(x => text.includes(x.f))) continue;
        if (phrase && text.includes(phrase.f)) pages.push({ page: i, term: phrase });
        else (phrase ? apart : pages).push({ page: i, term: terms.reduce((a, b) => b.f.length > a.f.length ? b : a) });
      }
      const together = pages.length > 0; pages.push(...apart); // where they stand together first
      if (!pages.length && !named) continue;
      const hits = await hitsOf(t, pages.slice(0, 3)); if (turn !== n) return;
      found.set(d.id, { t, pages });
      page.send('found', { n, doc: { id: d.id, name: d.name, opened: d.opened, count: pages.length, rank: (together ? 4 : 0) + (named ? 2 : 0) + (pages.length ? 1 : 0), hits } });
    }
    page.send('finished', { n, docs: docs.length, short });
  },
  async more({ id, from, n }) { const f = found.get(id); if (!f || n !== turn) return []; return hitsOf(f.t, f.pages.slice(from, from + 10)); },
});
