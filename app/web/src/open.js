// The ways a PDF can come in: a chosen file, a dropped file, or an address.
import { refused, reach, CREDENTIALS } from './platform.js';
import { run } from './shortcuts.js';

const isPicture = f => /^image\//i.test(f.type) || /\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(f.name);

export class OpenError extends Error { constructor(title, message, local) { super(message); this.title = title; this.local = local; } }
const nameFrom = url => { try { return decodeURIComponent(new URL(url).pathname.split('/').pop()) || new URL(url).hostname; } catch { return 'Document.pdf'; } };

export function parseAddress(text) {
  const t = text.trim();
  if (!t) return null;
  // A name and a port number are not a kind of address. A name without a dot is one of a local network only when "http" says it is an address.
  try { const u = new URL(/^[a-z][a-z\d+.-]*:(?!\d+(\/|$))/i.test(t) ? t : 'https://' + t); return u.protocol === 'file:' || /^https?:$/.test(u.protocol) && (/^https?:\/\//i.test(t) || /^(localhost|\[[\da-f:.]+\]|[^\s%]+\.[^\s%]+)$/i.test(u.hostname)) ? u.href : null; } catch { return null; }
}

// The name a website gives the file. One in other letters comes coded in filename*, beside a plainer one for old programs, or as it is, byte for byte.
function saidName(header) {
  const coded = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header)?.[1];
  if (coded) try { return decodeURIComponent(coded.trim()); } catch {}
  const m = /filename\s*=\s*(?:"([^"]*)"|([^;]+))/i.exec(header); let name = (m?.[1] ?? m?.[2])?.trim(); if (!name) return null;
  if (/^[\x00-\xff]*$/.test(name)) try { name = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(name, c => c.charCodeAt(0))); } catch {}
  try { return decodeURIComponent(name); } catch { return name; }
}

// `spare`: there is a copy of it here, so a website that refuses is not worth a question.
export async function download(url, progress, signal, spare = false) {
  const host = new URL(url).hostname, get = async () => fetch(await reach(url), { credentials: CREDENTIALS, signal });
  let r;
  try { r = await get(); } catch (e) {
    if (signal.aborted) throw e;
    const why = await refused(url, spare); if (why === false) return null; if (why) throw new OpenError(why.title, why.text, why.local);
    try { r = await get(); } catch { throw new OpenError('The file could not be downloaded', `${host} could not be reached. Check your connection and try again.`); }
  }
  if (!r.ok) throw new OpenError('The file could not be downloaded', `${host} answered with error ${r.status}. Check the address, or download the file and open it here.`);
  const total = +r.headers.get('content-length') || 0, parts = [];
  let size = 0;
  try { for await (const chunk of r.body ?? []) { parts.push(chunk); size += chunk.length; progress(total ? Math.min(1, size / total) : null); } }
  catch (e) { if (signal.aborted) throw e; throw new OpenError('The file could not be downloaded', `The connection to ${host} stopped before the whole file had arrived. Check your connection and try again.`); }
  return { blob: new Blob(parts, { type: r.headers.get('content-type')?.split(';')[0] ?? '' }), name: saidName(r.headers.get('content-disposition') ?? '') || nameFrom(url) };
}

export function watchDrops(onFile, onAddress) {
  const has = (e, t) => e.dataTransfer?.types.includes(t);
  let depth = 0;
  addEventListener('dragstart', e => { if (e.target.closest?.('img, a, canvas')) e.preventDefault(); });
  const off = () => { depth = 0; document.body.classList.remove('dropping'); };
  const taken = () => document.querySelector('.photos-dlg[open]'); // what is dropped while pages are made of photos is for those pages
  addEventListener('dragenter', e => { if (!taken() && (has(e, 'Files') || has(e, 'text/uri-list'))) { depth++; document.body.classList.add('dropping'); } });
  addEventListener('dragleave', () => { if (--depth <= 0) off(); });
  addEventListener('dragover', e => { if (!e.defaultPrevented && (has(e, 'Files') || has(e, 'text/uri-list'))) { e.preventDefault(); e.dataTransfer.dropEffect = taken() ? 'none' : 'copy'; } });
  addEventListener('drop', e => {
    off();
    if (e.defaultPrevented) return; if (taken()) return e.preventDefault(); // or the browser would leave this page for the file
    const all = [...e.dataTransfer?.files ?? []];
    if (all.length > 1 && all.every(isPicture)) { e.preventDefault(); return run('photos', all); }
    const file = all.find(f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) ?? all[0], url = parseAddress(e.dataTransfer?.getData('text/uri-list').split('\n')[0] ?? '');
    if (file || url) e.preventDefault();
    if (file) onFile(file, all); else if (url) onAddress(url);
  });
}
