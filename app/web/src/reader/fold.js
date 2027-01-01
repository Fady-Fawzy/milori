// Search compares letters, not their looks: capitals, accents, Arabic vowel marks, the forms of alef, ya and ta marbuta,
// and Arabic digits all count as their plain letter. A hyphen inside a word is passed over, because a line may break there.
const LIKE = { 'ٱ': 'ا', 'ى': 'ي', 'ی': 'ي', 'ې': 'ي', 'ک': 'ك', 'ة': 'ه', 'ہ': 'ه', 'ە': 'ه', 'ـ': '', 'ß': 'ss', 'æ': 'ae', 'œ': 'oe', 'ø': 'o', 'ł': 'l', 'đ': 'd', 'ı': 'i', '‘': "'", '’': "'", '‚': "'", '“': '"', '”': '"', '„': '"', '−': '-' };
const known = new Map(); // what each letter counts as, worked out once
function plain(ch) {
  let k = known.get(ch);
  if (k === undefined) {
    let s = ''; for (const c of ch.normalize('NFKD').toLowerCase()) s += LIKE[c] ?? (/[\p{M}\p{Cf}\p{Cc}]/u.test(c) && !/\s/.test(c) ? '' : /\s/.test(c) ? ' ' : /\p{Pd}/u.test(c) ? '-' : /[٠-٩]/.test(c) ? String(c.charCodeAt(0) - 0x660) : /[۰-۹]/.test(c) ? String(c.charCodeAt(0) - 0x6f0) : c);
    known.set(ch, k = { s, letter: /\p{L}$/u.test(s), begins: /^\p{L}/u.test(s) });
  }
  return k;
}

// Pieces are { s, end }, as they stand on the page. With `where`, it also tells which piece and place each letter came from.
export function fold(pieces, where = false) {
  const at = where ? [] : null, from = where ? [] : null; let text = '', letter = false, dash = null, gap = true;
  const put = (s, i, j) => { text += s; gap = false; if (where) for (let n = 0; n < s.length; n++) { at.push(i); from.push(j); } };
  const space = (i, j) => { if (!gap) put(' ', i, j); gap = true; letter = false; };
  const keepDash = () => { if (!dash) return; const [i, j, wide] = dash; dash = null; put('-', i, j); letter = false; if (wide) space(i, j); };
  for (let i = 0; i < pieces.length; i++) {
    const { s, end } = pieces[i];
    for (let j = 0, ch; j < s.length; j += ch.length) {
      ch = String.fromCodePoint(s.codePointAt(j)); const k = plain(ch); if (!k.s) continue;
      if (ch === ' ' && /[\u064b-\u0652]/.test(s[j + 1] ?? '')) continue; // two marks on one letter can come out of a PDF with a space before them, inside the word
      if (k.s === ' ') { if (dash) dash[2] = true; else space(i, j); continue; }
      if (k.s === '-' && letter && !dash) { dash = [i, j, false]; continue; }
      if (dash) { if (k.begins && !dash[2]) dash = null; else keepDash(); }
      put(k.s, i, j); letter = k.letter;
    }
    if (end && !dash) space(i, s.length);
  }
  return { text, at, from };
}
export const query = s => fold([{ s, end: false }]).text.trim();

export function count(text, wanted) { let n = 0; if (wanted) for (let i = text.indexOf(wanted); i >= 0; i = text.indexOf(wanted, i + wanted.length)) n++; return n; }

// Every match on a page as [first piece, place in it, last piece, place just after it].
export function matches(pieces, wanted) {
  const { text, at, from } = fold(pieces, true), out = [];
  if (wanted) for (let i = text.indexOf(wanted); i >= 0; i = text.indexOf(wanted, i + wanted.length)) {
    const z = i + wanted.length - 1, s = pieces[at[z]].s; let b = from[z] + String.fromCodePoint(s.codePointAt(from[z])).length;
    while (b < s.length && /\p{M}/u.test(s[b])) b++; // the vowel marks of its last letter
    out.push(at[i], from[i], at[z], b);
  }
  return Int32Array.from(out);
}
