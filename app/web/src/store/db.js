// The place on the disk where everything is kept
let db = null;
// Only ever gets more in it. So a tab of an older version that is still open goes on saving after a newer one has changed it.
export const open = () => db ??= new Promise((resolve, reject) => begin(resolve, reject, 6));
function begin(resolve, reject, version) {
  const r = version ? indexedDB.open('readpdf', version) : indexedDB.open('readpdf');
  r.onupgradeneeded = () => {
    const d = r.result, has = n => d.objectStoreNames.contains(n);
    if (!has('docs')) d.createObjectStore('docs', { keyPath: 'id' });                       // one per PDF: name and reading position
    if (!has('strokes')) d.createObjectStore('strokes', { keyPath: ['doc', 'page', 'id'] }); // one per stroke
    if (!has('files')) d.createObjectStore('files', { keyPath: 'id' });                     // the PDFs read last, so that a tab can be loaded again
    if (!has('gone')) d.createObjectStore('gone', { keyPath: ['doc', 'page', 'id'] });       // strokes that were erased, and when: another device may still have them
    if (!has('words')) d.createObjectStore('words', { keyPath: ['doc', 'page'] });           // words that were read from the picture of a page
    if (!has('texts')) d.createObjectStore('texts', { keyPath: 'doc' });                     // all words of a PDF, for the search through every PDF
    if (!has('pictures')) d.createObjectStore('pictures', { keyPath: 'id' });                // pictures on whiteboards, each under the sum of its bytes
  };
  r.onsuccess = () => { const d = r.result; d.onversionchange = () => { d.close(); db = null; }; d.onclose = () => { db = null; }; resolve(d); };
  r.onerror = () => { if (version && r.error?.name === 'VersionError') return begin(resolve, reject); db = null; reject(r.error); };
  r.onblocked = () => { db = null; reject(new Error('Another Milori tab uses an older version. Close it and try again.')); };
}
export const done = t => new Promise((ok, no) => { t.oncomplete = () => ok(); t.onabort = t.onerror = () => no(t.error ?? new Error('Saving failed')); });
export const got = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });

// A copy of a PDF is let go of when there are too many of them or they take too much room. The notes of the PDF stay.
const MANY = 40, ROOM = 2e9; export const LARGEST = 1e9;
// `now` is the one being opened: it counts as the newest, whatever a clock that was set back says. A PDF that was made here from another file
// and written on always stays: made again it can be laid out in another way, and the ink on it fits no other.
export const inkOn = (strokes, id) => got(strokes.getKey(IDBKeyRange.bound([id], [id, []])));
export async function tidy(docs, files, texts, strokes, now) { let room = 0, many = 0; for (const d of (await got(docs.getAll())).filter(d => d.kept).sort((a, b) => (b.id === now) - (a.id === now) || b.opened - a.opened)) if (d.from && await inkOn(strokes, d.id)) room += d.kept; else if (++many > MANY || (room += d.kept) > ROOM && many > 1) { files.delete(d.id); texts.delete(d.id); docs.put({ ...d, kept: 0 }); } }
