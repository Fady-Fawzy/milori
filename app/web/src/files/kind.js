// What kind of file this is. Its first bytes say so; the name only decides where they cannot.
import { unzip } from './zip.js';

const starts = (b, ...v) => v.every((x, i) => x === null || b[i] === x), said = (b, i, s) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));
const PLAIN = /\.(txt|md|markdown|csv|tsv|log|json|xml|ya?ml|ini|srt|c|cpp|h|java|py|js|ts|cs|sql|tex|html?|css)$/i;
export const no = (title, text) => Object.assign(new Error(text), { title });

// An SVG, perhaps after a few remarks. They are passed one at a time; one expression for all of them can take for ever.
function drawing(s) { s = s.replace(/^\uFEFF?\s*(<\?xml[^>]*>)?/i, ''); for (let m; (m = /^\s*(<!--[\s\S]*?-->|<!DOCTYPE svg[^>]*>)/i.exec(s));) s = s.slice(m[0].length); return /^\s*<svg[\s>]/i.test(s); }

export async function kindOf(blob, name = '') {
  const b = new Uint8Array(await blob.slice(0, 1024).arrayBuffer()); if (!b.length) return 'pdf';
  if (starts(b, 0x89, 0x50, 0x4e, 0x47) || starts(b, 0xff, 0xd8, 0xff) || said(b, 0, 'GIF8') || said(b, 0, 'RIFF') && said(b, 8, 'WEBP') || said(b, 4, 'ftypavi') || said(b, 0, 'BM') && /\.(bmp|dib)$/i.test(name)) return 'picture';
  if (starts(b, 0x50, 0x4b, 3, 4)) {
    const z = await unzip(blob).catch(() => null), called = name || 'This file'; if (!z) throw no('This file cannot be read', `${called} may be damaged or only partly downloaded. Download it again, or choose another file.`);
    const main = kindIn(z); if (main) return main; throw no('Milori cannot open this kind of file', 'It opens PDFs, Word, PowerPoint and Excel files, pictures and plain text.');
  }
  if (starts(b, 0xd0, 0xcf, 0x11, 0xe0)) throw no('This file has an old Office format', 'Open it in Office, save it as .docx, .pptx or .xlsx, and open that here. A file with a password looks like this too: take the password off first.');
  const head = new TextDecoder().decode(b); if (head.includes('%PDF-')) return 'pdf'; if (drawing(head)) return 'picture';
  return PLAIN.test(name) && (!b.includes(0) || starts(b, 0xff, 0xfe) || starts(b, 0xfe, 0xff)) ? 'text' : 'pdf'; // PDF.js says what is wrong with it
}
export const kindIn = z => z.has('word/document.xml') || z.has('word/document2.xml') ? 'word' : z.has('ppt/presentation.xml') ? 'slides' : z.has('xl/workbook.xml') ? 'sheets' : null;
