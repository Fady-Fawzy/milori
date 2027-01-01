// Self-contained formula parser, interpreter and graph polyline generator.
// No imports, no DOM, no eval, no Function constructor, no network.

export class FormulaError extends Error {
  constructor(message, at = 0) { super(message); this.name = 'FormulaError'; this.at = at; }
}

/* Lexer */
const AR_DIG = '٠١٢٣٤٥٦٧٨٩', FA_DIG = '۰۱۲۳۴۵۶۷۸۹', SUP_DIG = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const FNS = new Set(['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'asin', 'acos', 'atan', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh', 'sqrt', 'cbrt', 'root', 'abs', 'ln', 'log', 'log2', 'exp', 'floor', 'ceil', 'round', 'sign', 'min', 'max']);
const FN_ALIAS = { arcsin: 'asin', arccos: 'acos', arctan: 'atan', sgn: 'sign' };
const MULTI_FN = new Set(['min', 'max', 'root', 'log']);
const AR_WORDS = { س: ['var', 'x'], ص: ['var', 'y'], جا: ['fn', 'sin'], جتا: ['fn', 'cos'], ظا: ['fn', 'tan'], ظتا: ['fn', 'cot'], قا: ['fn', 'sec'], قتا: ['fn', 'csc'], جذر: ['fn', 'sqrt'], لو: ['fn', 'log'], لط: ['fn', 'ln'], باي: ['const', 'pi'] };
const AR_PREFIX = ['جتا', 'ظتا', 'قتا', 'جذر', 'جا', 'ظا', 'قا', 'لو', 'لط'];
const SPLIT_VARS = new Set(['x', 'y', 't', 'r', 'e', 'pi', 'theta']);
const SPLIT_FNS = ['arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh', 'asin', 'acos', 'atan', 'sqrt', 'cbrt', 'log2', 'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'abs', 'exp', 'log', 'ln'];

function digitOf(ch) {
  const c = ch.charCodeAt(0);
  if (c >= 48 && c <= 57) return ch;
  const a = AR_DIG.indexOf(ch); if (a >= 0) return String(a);
  const f = FA_DIG.indexOf(ch); if (f >= 0) return String(f);
  return '';
}

function splitLatin(raw, at) {
  const low = raw.toLowerCase();
  if (FNS.has(low)) return [{ type: 'fn', val: FN_ALIAS[low] ?? low, at, end: at + raw.length }];
  if (low === 'pi' || low === 'e') return [{ type: 'const', val: low, at, end: at + raw.length }];
  if (low === 'theta') return [{ type: 'var', val: 't', raw: 'θ', at, end: at + raw.length }];
  if (low === 'x' || low === 'y' || low === 'r' || low === 't') return [{ type: 'var', val: low, at, end: at + raw.length }];
  // Common glued forms such as sinx, cosx, lnx, xsin, xy, pix
  for (const fn of SPLIT_FNS) {
    if (low.startsWith(fn) && low.length > fn.length) {
      const rest = low.slice(fn.length);
      if (rest === 'x' || rest === 'y' || rest === 't') return [{ type: 'fn', val: FN_ALIAS[fn] ?? fn, at, end: at + fn.length }, { type: 'var', val: rest, at: at + fn.length, end: at + raw.length }];
    }
    if (low.endsWith(fn) && low.length > fn.length) {
      const pre = low.slice(0, -fn.length);
      if (SPLIT_VARS.has(pre)) return [...splitLatin(pre, at), { type: 'fn', val: FN_ALIAS[fn] ?? fn, at: at + pre.length, end: at + raw.length }];
    }
  }
  const pairs = [['pi', 'x'], ['pi', 'y'], ['pi', 't'], ['x', 'pi'], ['y', 'pi'], ['t', 'pi'], ['x', 'y'], ['y', 'x'], ['x', 't'], ['t', 'x'], ['e', 'x'], ['x', 'e'], ['e', 'y'], ['y', 'e'], ['e', 't'], ['t', 'e']];
  for (const [a, b] of pairs) if (low === a + b) return [...splitLatin(a, at), ...splitLatin(b, at + a.length)];
  // Longer ones written in one go, such as xsinx or sinxcosx: only when all of it is made of known names and one of them is a function
  const names = [...SPLIT_FNS, 'theta', 'pi', 'x', 'y', 't', 'r', 'e'], parts = [];
  for (let i = 0; i < low.length;) { const name = names.find(n => low.startsWith(n, i)); if (!name) return null; parts.push([name, i]); i += name.length; }
  return parts.length > 1 && parts.some(([n]) => FNS.has(n)) ? parts.flatMap(([n, i]) => splitLatin(n, at + i)) : null;
}

function splitArabic(raw, at) {
  if (AR_WORDS[raw]) { const [type, val] = AR_WORDS[raw]; return [{ type, val, at, end: at + raw.length }]; }
  for (const p of AR_PREFIX) {
    if (raw.startsWith(p) && raw.length > p.length) {
      const rest = raw.slice(p.length);
      if (rest === 'س' || rest === 'ص') {
        const [ft, fv] = AR_WORDS[p], [vt, vv] = AR_WORDS[rest];
        return [{ type: ft, val: fv, at, end: at + p.length }, { type: vt, val: vv, at: at + p.length, end: at + raw.length }];
      }
    }
  }
  if (raw === 'سص') return [{ type: 'var', val: 'x', at, end: at + 1 }, { type: 'var', val: 'y', at: at + 1, end: at + 2 }];
  if (raw === 'صس') return [{ type: 'var', val: 'y', at, end: at + 1 }, { type: 'var', val: 'x', at: at + 1, end: at + 2 }];
  return null;
}

function lex(text) {
  const out = []; let i = 0, n = text.length;
  while (i < n) {
    const ch = text[i];
    if (/\s/.test(ch)) { i++; continue; }
    const at = i;
    // Number (ASCII, Arabic or Persian digits; point or Arabic decimal separator)
    if (digitOf(ch) || ((ch === '.' || ch === '٫') && i + 1 < n && digitOf(text[i + 1]))) {
      let s = '', dot = false;
      while (i < n) {
        const d = digitOf(text[i]);
        if (d) { s += d; i++; }
        else if ((text[i] === '.' || text[i] === '٫') && !dot) { dot = true; s += '.'; i++; }
        else break;
      }
      if (i < n && (text[i] === '.' || text[i] === '٫')) throw new FormulaError('This number has two decimal points.', i);
      if (/^e\d{1,3}(?![\d.])/i.test(text.slice(i, i + 5))) { const e = /^e(\d+)/i.exec(text.slice(i))[0]; s += e; dot = true; i += e.length; } // 2e3 is a number; 2e and 2e^3 have Euler's number in them
      out.push({ type: 'num', val: Number(s), raw: s, dot, at, end: i });
      continue;
    }
    // Superscript power (e.g. ², ³, ⁻¹, ²³)
    if (ch === '⁻' || ch === '⁺' || SUP_DIG.includes(ch)) {
      let sign = 1, s = '';
      if (ch === '⁻') { sign = -1; i++; } else if (ch === '⁺') i++;
      while (i < n && SUP_DIG.includes(text[i])) { s += String(SUP_DIG.indexOf(text[i])); i++; }
      if (!s) throw new FormulaError('The superscript power is incomplete.', at);
      out.push({ type: 'sup', val: sign * Number(s), at, end: i });
      continue;
    }
    // Single-character operators & symbols
    if (ch === '+') { out.push({ type: 'op', val: '+', at, end: ++i }); continue; }
    if (ch === '-' || ch === '−' || ch === '–' || ch === '—') { out.push({ type: 'op', val: '-', at, end: ++i }); continue; }
    if (ch === '*' || ch === '×' || ch === '·' || ch === '⋅' || ch === '∗') { out.push({ type: 'op', val: '*', at, end: ++i }); continue; }
    if (ch === '/' || ch === '÷') { out.push({ type: 'op', val: '/', at, end: ++i }); continue; }
    if (ch === '^') { out.push({ type: 'op', val: '^', at, end: ++i }); continue; }
    if (ch === '!') { out.push({ type: 'op', val: '!', at, end: ++i }); continue; }
    if (ch === '=') { out.push({ type: 'eq', val: '=', at, end: ++i }); continue; }
    if (ch === '(' || ch === '[') { out.push({ type: 'lp', val: ch, at, end: ++i }); continue; }
    if (ch === ')' || ch === ']') { out.push({ type: 'rp', val: ch, at, end: ++i }); continue; }
    if (ch === '|') { out.push({ type: 'bar', val: '|', at, end: ++i }); continue; }
    if (ch === ',' || ch === '،') { out.push({ type: 'comma', val: ',', at, end: ++i }); continue; }
    if (ch === '√') { out.push({ type: 'fn', val: 'sqrt', radical: true, at, end: ++i }); continue; }
    if (ch === '∛') { out.push({ type: 'fn', val: 'cbrt', radical: true, at, end: ++i }); continue; }
    if (ch === 'π') { out.push({ type: 'const', val: 'pi', at, end: ++i }); continue; }
    if (ch === 'θ' || ch === 'ϑ') { out.push({ type: 'var', val: 't', raw: 'θ', at, end: ++i }); continue; }
    // Latin words (including log2)
    if (/[A-Za-z_]/.test(ch)) {
      if (text.slice(i, i + 4).toLowerCase() === 'log2' && !/[A-Za-z0-9_]/.test(text[i + 4] ?? '')) {
        out.push({ type: 'fn', val: 'log2', at, end: i + 4 }); i += 4; continue;
      }
      while (i < n && /[A-Za-z_]/.test(text[i])) i++;
      const raw = text.slice(at, i), split = splitLatin(raw, at);
      if (split) { out.push(...split); continue; }
      // Single letter like f, g, h may be a function definition prefix such as f(x) = ...
      if (raw.length === 1) { out.push({ type: 'ident', val: raw, at, end: i }); continue; }
      throw new FormulaError(`I do not know what “${raw}” is.`, at);
    }
    // Arabic words
    if (/[\u0621-\u064A]/.test(ch)) {
      while (i < n && /[\u0621-\u064A]/.test(text[i])) i++;
      const raw = text.slice(at, i), split = splitArabic(raw, at);
      if (split) { out.push(...split); continue; }
      if (raw.length === 1) { out.push({ type: 'ident', val: raw, at, end: i }); continue; }
      throw new FormulaError(`I do not know what “${raw}” is.`, at);
    }
    throw new FormulaError(`I do not understand “${ch}” here.`, at);
  }
  return resolveDecimalCommas(out);
}

// Merge tight integer,integer into a decimal when it cannot be confused with a point or multi-argument comma.
function resolveDecimalCommas(toks) {
  const sep = new Set();
  const hasEq = toks.some(t => t.type === 'eq');
  const markMulti = (open, close) => {
    const commas = []; let depth = 0;
    for (let j = open + 1; j < close; j++) {
      if (toks[j].type === 'lp') depth++;
      else if (toks[j].type === 'rp') depth--;
      else if (depth === 0 && toks[j].type === 'comma') commas.push(j);
    }
    if (commas.length === 1) { sep.add(commas[0]); return; }
    if (commas.length > 1) {
      const tight = k => k > 0 && k + 1 < toks.length && toks[k - 1].type === 'num' && !toks[k - 1].dot && toks[k + 1].type === 'num' && !toks[k + 1].dot && toks[k - 1].end === toks[k].at && toks[k].end === toks[k + 1].at;
      const loose = commas.filter(k => !tight(k));
      for (const k of loose.length ? loose : commas) sep.add(k);
    }
  };
  const stack = [];
  for (let i = 0; i < toks.length; i++) {
    if (toks[i].type === 'lp') stack.push(i);
    else if (toks[i].type === 'rp' && stack.length) {
      const open = stack.pop();
      const prev = open > 0 ? toks[open - 1] : null;
      if (prev?.type === 'fn' && MULTI_FN.has(prev.val)) markMulti(open, i);
      else if (!hasEq && open === 0 && i === toks.length - 1 && toks[0].val === '(' && toks[i].val === ')') markMulti(open, i);
    }
  }
  const out = [];
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.type === 'comma' && !sep.has(i)) {
      const a = out[out.length - 1], b = toks[i + 1], c = toks[i + 2];
      const tight = a?.type === 'num' && !a.dot && b?.type === 'num' && !b.dot && a.end === t.at && t.end === b.at;
      const chained = c?.type === 'comma' && !sep.has(i + 2) && b.end === c.at && toks[i + 3]?.at === c.end;
      if (tight && !chained) {
        const s = `${a.raw}.${b.raw}`;
        out[out.length - 1] = { type: 'num', val: Number(s), raw: s, dot: true, at: a.at, end: b.end };
        i++; continue;
      }
    }
    out.push(t);
  }
  return out;
}

const num = val => ({ op: 'num', val, at: 0 }), call = (name, ...args) => ({ op: 'fn', name, args, at: 0 }), two = (op, a, b) => ({ op, a, b, at: 0 }), over = x => two('/', num(1), x);
const INVERSE = {
  sin: x => call('asin', x), cos: x => call('acos', x), tan: x => call('atan', x), sec: x => call('acos', over(x)), csc: x => call('asin', over(x)), cot: x => two('-', two('/', { op: 'const', val: 'pi', at: 0 }, num(2)), call('atan', x)),
  sinh: x => call('ln', two('+', x, call('sqrt', two('+', two('^', x, num(2)), num(1))))), cosh: x => call('ln', two('+', x, call('sqrt', two('-', two('^', x, num(2)), num(1))))), tanh: x => two('/', call('ln', two('/', two('+', num(1), x), two('-', num(1), x))), num(2)),
};
// An exponent such as 1/3 or −2/5 as [top, bottom], when the bottom is odd: such a root is there for numbers below zero too
function oddRoot(b) {
  let sign = 1; while (b.op === 'neg') { sign = -sign; b = b.a; } if (b.op !== '/') return null; const whole = n => { let s = 1; while (n.op === 'neg') { s = -s; n = n.a; } return n.op === 'num' && Number.isInteger(n.val) ? s * n.val : null; };
  let p = whole(b.a), q = whole(b.b); if (!p || !q) return null; const gcd = (x, y) => y ? gcd(y, x % y) : x, g = gcd(Math.abs(p), Math.abs(q)); p = sign * Math.sign(q) * p / g; q = Math.abs(q) / g; return q % 2 ? [p, q] : null;
}

/* Recursive descent parser */
function canStartImplicit(t, inAbs) {
  if (!t) return false;
  if (t.type === 'num' || t.type === 'var' || t.type === 'const' || t.type === 'fn' || t.type === 'lp') return true;
  if (t.type === 'bar' && inAbs === 0) return true;
  return false;
}

function parseTokens(toks, from = 0, to = toks.length) {
  let pos = from, absDepth = 0;
  const peek = (k = 0) => pos + k < to ? toks[pos + k] : null;
  const next = () => pos < to ? toks[pos++] : null;
  const endAt = () => to > from ? toks[to - 1].end : (toks[from]?.at ?? 0);

  function expr() {
    let left = mul();
    while (peek()?.type === 'op' && (peek().val === '+' || peek().val === '-')) {
      const op = next();
      if (!peek()) throw new FormulaError(`Something is missing after “${op.val}”.`, op.end);
      left = { op: op.val, a: left, b: mul(), at: op.at };
    }
    return left;
  }

  function mul() {
    let left = unary();
    for (;;) {
      const t = peek();
      if (t?.type === 'op' && (t.val === '*' || t.val === '/')) {
        next();
        if (!peek()) throw new FormulaError(`Something is missing after “${t.val}”.`, t.end);
        left = { op: t.val, a: left, b: unary(), at: t.at };
      } else if (canStartImplicit(t, absDepth)) {
        left = { op: '*', a: left, b: power(), at: t.at };
      } else break;
    }
    return left;
  }

  function unary() {
    const t = peek();
    if (t?.type === 'op' && (t.val === '+' || t.val === '-')) {
      next();
      if (!peek()) throw new FormulaError(`Something is missing after “${t.val}”.`, t.end);
      const a = unary();
      return t.val === '-' ? { op: 'neg', a, at: t.at } : a;
    }
    return power();
  }

  function power() {
    let base = postfix();
    if (peek()?.type === 'op' && peek().val === '^') {
      const op = next();
      if (!peek()) throw new FormulaError('Something is missing after “^”.', op.end);
      return { op: '^', a: base, b: unary(), at: op.at };
    }
    return base;
  }

  function postfix() {
    let node = primary();
    for (;;) {
      const t = peek();
      if (t?.type === 'sup') { next(); node = { op: '^', a: node, b: { op: 'num', val: t.val, at: t.at }, at: t.at }; }
      else if (t?.type === 'op' && t.val === '!') { next(); node = { op: '!', a: node, at: t.at }; }
      else break;
    }
    return node;
  }

  // Argument of a function written without brackets: sin 2x -> sin(2x), sin x + 1 -> sin(x) + 1, sin x cos x -> sin(x)*cos(x)
  function bareArg(fnTok) {
    const t = peek();
    if (!t) throw new FormulaError(`Something is missing after “${fnTok.val}”.`, fnTok.end);
    if (t.type === 'op' && (t.val === '+' || t.val === '-')) {
      next();
      const a = bareArg(fnTok);
      return t.val === '-' ? { op: 'neg', a, at: t.at } : a;
    }
    let node = power();
    while (peek() && peek().type !== 'fn' && canStartImplicit(peek(), absDepth)) {
      const at = peek().at;
      node = { op: '*', a: node, b: power(), at };
    }
    return node;
  }

  function primary() {
    const t = peek();
    if (!t) throw new FormulaError('Something is missing here.', endAt());
    if (t.type === 'num') { next(); return { op: 'num', val: t.val, at: t.at }; }
    if (t.type === 'const') { next(); return { op: 'const', val: t.val, at: t.at }; }
    if (t.type === 'var') { next(); return { op: 'var', val: t.val, raw: t.raw ?? t.val, at: t.at }; }
    if (t.type === 'ident') throw new FormulaError(`I do not know what “${t.val}” is.`, t.at);
    if (t.type === 'lp') {
      const open = next(), want = open.val === '(' ? ')' : ']';
      if (peek()?.type === 'rp' && peek().val === want) throw new FormulaError('These brackets are empty.', open.at);
      const inner = expr();
      const close = peek();
      if (!close) throw new FormulaError('A bracket is not closed.', open.at);
      if (close.type !== 'rp' || close.val !== want) {
        if (close.type === 'rp') throw new FormulaError(`Expected “${want}” to close “${open.val}”.`, close.at);
        if (close.type === 'comma') throw new FormulaError('A comma can only be used inside a point or function.', close.at);
        throw new FormulaError('A bracket is not closed.', open.at);
      }
      next();
      return inner;
    }
    if (t.type === 'bar') {
      const open = next();
      absDepth++;
      const nxt = peek(), after = peek(1);
      if (nxt?.type === 'bar' && (!after || after.type === 'rp' || after.type === 'comma' || after.type === 'op')) {
        absDepth--; throw new FormulaError('Absolute value bars “| |” are empty.', open.at);
      }
      const inner = expr();
      absDepth--;
      if (peek()?.type !== 'bar') throw new FormulaError('An absolute value bar “|” is not closed.', open.at);
      next();
      return { op: 'fn', name: 'abs', args: [inner], at: open.at };
    }
    if (t.type === 'fn') {
      const fn = next();
      // Radical symbols √ and ∛ bind to a single power or parenthesized expression
      if (fn.radical) {
        if (!peek()) throw new FormulaError(`Something is missing after “√”.`, fn.end);
        const arg = peek().type === 'lp' ? primary() : power();
        return { op: 'fn', name: fn.val, args: [arg], at: fn.at };
      }
      // Power right after function name: sin^2 x or sin²x or sin^2(x)
      let expNode = null;
      if (peek()?.type === 'sup') { const s = next(); expNode = { op: 'num', val: s.val, at: s.at }; }
      else if (peek()?.type === 'op' && peek().val === '^') {
        const op = next();
        if (!peek()) throw new FormulaError('Something is missing after “^”.', op.end);
        expNode = unary();
      }
      let args;
      if (peek()?.type === 'lp') {
        const open = next(), want = open.val === '(' ? ')' : ']';
        if (peek()?.type === 'rp' && peek().val === want) throw new FormulaError(`“${fn.val}” needs something inside its brackets.`, open.at);
        args = [expr()];
        while (peek()?.type === 'comma') { next(); args.push(expr()); }
        const close = peek();
        if (!close || close.type !== 'rp' || close.val !== want) throw new FormulaError('A bracket is not closed.', open.at);
        next();
      } else {
        if (fn.val === 'min' || fn.val === 'max') throw new FormulaError(`Write “${fn.val}(a, b)” with brackets and a comma.`, fn.at);
        args = [bareArg(fn)];
      }
      if ((fn.val === 'min' || fn.val === 'max') && args.length < 2) throw new FormulaError(`“${fn.val}” needs at least two values separated by a comma.`, fn.at);
      if ((fn.val === 'root' || fn.val === 'log') && args.length > 2) throw new FormulaError(`“${fn.val}” takes at most two values.`, fn.at);
      if (!MULTI_FN.has(fn.val) && args.length > 1) throw new FormulaError(`“${fn.val}” takes only one value.`, fn.at);
      const minusOne = expNode && (expNode.op === 'num' ? expNode.val === -1 : expNode.op === 'neg' && expNode.a.op === 'num' && expNode.a.val === 1);
      if (minusOne && args.length === 1 && INVERSE[fn.val]) return INVERSE[fn.val](args[0], fn.at); // sin⁻¹ x is the inverse of sin, not 1 / sin x
      let call = { op: 'fn', name: fn.val, args, at: fn.at };
      if (expNode) call = { op: '^', a: call, b: expNode, at: fn.at };
      return call;
    }
    if (t.type === 'rp') throw new FormulaError(`There is an extra “${t.val}” here.`, t.at);
    if (t.type === 'comma') throw new FormulaError('A comma can only be used inside a point or function.', t.at);
    throw new FormulaError(`I did not expect “${t.val}” here.`, t.at);
  }

  const ast = expr();
  if (pos < to) {
    const t = peek();
    if (t.type === 'rp') throw new FormulaError(`There is an extra “${t.val}” here.`, t.at);
    if (t.type === 'bar') throw new FormulaError('There is an extra “|” here.', t.at);
    if (t.type === 'comma') throw new FormulaError('A comma can only be used inside a point or function.', t.at);
    if (t.type === 'ident') throw new FormulaError(`I do not know what “${t.val}” is.`, t.at);
    throw new FormulaError(`I did not expect “${t.val}” here.`, t.at);
  }
  return ast;
}

function varsOf(node, set = new Map()) {
  if (!node) return set;
  if (node.op === 'var' && !set.has(node.val)) set.set(node.val, node.at);
  if (node.a) varsOf(node.a, set);
  if (node.b) varsOf(node.b, set);
  if (node.args) for (const a of node.args) varsOf(a, set);
  return set;
}

function hasTrig(node) {
  if (!node) return false;
  if (node.op === 'fn' && /^(sin|cos|tan|cot|sec|csc)$/.test(node.name)) return true;
  return hasTrig(node.a) || hasTrig(node.b) || (node.args ? node.args.some(hasTrig) : false);
}

/* Bytecode compiler and stack interpreter (zero eval, zero allocations per call) */
const OP_NUM = 0, OP_X = 1, OP_Y = 2, OP_T = 3, OP_ADD = 4, OP_SUB = 5, OP_MUL = 6, OP_DIV = 7, OP_POW = 8, OP_NEG = 9, OP_FACT = 10, OP_FN1 = 11, OP_FN2 = 12, OP_ROOT = 13;
const FN1_LIST = ['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'asin', 'acos', 'atan', 'sinh', 'cosh', 'tanh', 'sqrt', 'cbrt', 'abs', 'ln', 'log', 'log2', 'exp', 'floor', 'ceil', 'round', 'sign'];
const FN1_ID = Object.fromEntries(FN1_LIST.map((n, i) => [n, i]));
const FN2_ID = { min: 0, max: 1, root: 2, log: 3 };

function compile(node) {
  const ops = [], nums = [];
  const emit = n => {
    switch (n.op) {
      case 'num': ops.push(OP_NUM, nums.length); nums.push(n.val); return;
      case 'const': ops.push(OP_NUM, nums.length); nums.push(n.val === 'pi' ? Math.PI : Math.E); return;
      case 'var': ops.push(n.val === 'x' ? OP_X : n.val === 'y' ? OP_Y : OP_T); return;
      case 'neg': emit(n.a); ops.push(OP_NEG); return;
      case '!': emit(n.a); ops.push(OP_FACT); return;
      case '+': emit(n.a); emit(n.b); ops.push(OP_ADD); return;
      case '-': emit(n.a); emit(n.b); ops.push(OP_SUB); return;
      case '*': emit(n.a); emit(n.b); ops.push(OP_MUL); return;
      case '/': emit(n.a); emit(n.b); ops.push(OP_DIV); return;
      case '^': { emit(n.a); const root = oddRoot(n.b); if (root) { ops.push(OP_ROOT, nums.length); nums.push(...root); return; } emit(n.b); ops.push(OP_POW); return; }
      case 'fn':
        if (n.args.length === 1) {
          emit(n.args[0]);
          ops.push(OP_FN1, FN1_ID[n.name === 'root' ? 'sqrt' : n.name]);
        } else if (n.name === 'min' || n.name === 'max') {
          emit(n.args[0]);
          for (let i = 1; i < n.args.length; i++) { emit(n.args[i]); ops.push(OP_FN2, FN2_ID[n.name]); }
        } else {
          emit(n.args[0]); emit(n.args[1]); ops.push(OP_FN2, FN2_ID[n.name]);
        }
    }
  };
  emit(node);
  return { ops: Int32Array.from(ops), nums: Float64Array.from(nums) };
}

// Lanczos gamma for smooth real factorial x! = Gamma(x + 1)
const LANCZOS = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
function gamma(z) {
  if (z < 0.5) { const s = Math.sin(Math.PI * z); return Math.abs(s) < 1e-15 ? NaN : Math.PI / (s * gamma(1 - z)); }
  z -= 1; let x = LANCZOS[0];
  for (let i = 1; i < LANCZOS.length; i++) x += LANCZOS[i] / (z + i);
  const t = z + 7.5;
  return Math.sqrt(2 * Math.PI) * Math.pow(t, z + 0.5) * Math.exp(-t) * x;
}
function factorial(x) {
  if (!Number.isFinite(x)) return NaN;
  if (x >= 0 && x <= 170 && x === Math.floor(x)) { let r = 1; for (let i = 2; i <= x; i++) r *= i; return r; }
  if (x < 0 && Math.abs(x - Math.round(x)) < 1e-12) return NaN;
  if (x > 170) return Infinity;
  return gamma(x + 1);
}

const STACK = new Float64Array(512); // a formula has 400 parts at most
function evalProg(prog, x = 0, y = 0, t = 0) {
  const { ops, nums } = prog; let sp = 0;
  for (let i = 0; i < ops.length; i++) {
    switch (ops[i]) {
      case OP_NUM: STACK[sp++] = nums[ops[++i]]; break;
      case OP_X: STACK[sp++] = x; break;
      case OP_Y: STACK[sp++] = y; break;
      case OP_T: STACK[sp++] = t; break;
      case OP_ADD: sp--; STACK[sp - 1] += STACK[sp]; break;
      case OP_SUB: sp--; STACK[sp - 1] -= STACK[sp]; break;
      case OP_MUL: sp--; STACK[sp - 1] *= STACK[sp]; break;
      case OP_DIV: sp--; STACK[sp - 1] /= STACK[sp]; break;
      case OP_POW: sp--; STACK[sp - 1] = Math.pow(STACK[sp - 1], STACK[sp]); break;
      case OP_ROOT: { const p = nums[ops[++i]], q = nums[ops[i] + 1], a = STACK[sp - 1], r = Math.pow(Math.abs(a), p / q); STACK[sp - 1] = a < 0 && p % 2 ? -r : r; break; }
      case OP_NEG: STACK[sp - 1] = -STACK[sp - 1]; break;
      case OP_FACT: STACK[sp - 1] = factorial(STACK[sp - 1]); break;
      case OP_FN1: {
        const a = STACK[sp - 1], f = ops[++i];
        let r;
        switch (f) {
          case 0: r = Math.sin(a); break;
          case 1: r = Math.cos(a); break;
          case 2: r = Math.tan(a); break;
          case 3: { const tn = Math.tan(a); r = tn === 0 ? Infinity : 1 / tn; break; }
          case 4: { const cs = Math.cos(a); r = cs === 0 ? Infinity : 1 / cs; break; }
          case 5: { const sn = Math.sin(a); r = sn === 0 ? Infinity : 1 / sn; break; }
          case 6: r = Math.asin(a); break;
          case 7: r = Math.acos(a); break;
          case 8: r = Math.atan(a); break;
          case 9: r = Math.sinh(a); break;
          case 10: r = Math.cosh(a); break;
          case 11: r = Math.tanh(a); break;
          case 12: r = Math.sqrt(a); break;
          case 13: r = Math.cbrt(a); break;
          case 14: r = Math.abs(a); break;
          case 15: r = Math.log(a); break;
          case 16: r = Math.log10(a); break;
          case 17: r = Math.log2(a); break;
          case 18: r = Math.exp(a); break;
          case 19: r = Math.floor(a); break;
          case 20: r = Math.ceil(a); break;
          case 21: r = Math.round(a); break;
          case 22: r = Math.sign(a); break;
          default: r = NaN;
        }
        STACK[sp - 1] = r; break;
      }
      case OP_FN2: {
        const b = STACK[--sp], a = STACK[sp - 1], f = ops[++i];
        if (f === 0) STACK[sp - 1] = Math.min(a, b);
        else if (f === 1) STACK[sp - 1] = Math.max(a, b);
        else if (f === 2) { // root(n, x): n-th root of x, supporting negative x for odd integers
          if (a === 0) STACK[sp - 1] = NaN;
          else if (b < 0 && Math.abs(a - Math.round(a)) < 1e-12 && Math.round(a) % 2 !== 0) STACK[sp - 1] = -Math.pow(-b, 1 / a);
          else STACK[sp - 1] = Math.pow(b, 1 / a);
        } else STACK[sp - 1] = Math.log(b) / Math.log(a); // log(base, x)
        break;
      }
    }
  }
  return STACK[0];
}

/* Tidy formula formatting for labels */
function tidyExpr(n, prec = 0) {
  if (n.op === 'num') return Number.isInteger(n.val) ? String(n.val) : String(+n.val.toPrecision(8));
  if (n.op === 'const') return n.val === 'pi' ? 'π' : 'e';
  if (n.op === 'var') return n.raw === 'θ' ? 'θ' : n.val;
  if (n.op === 'neg') { const s = `−${tidyExpr(n.a, 3)}`; return prec > 2 ? `(${s})` : s; }
  if (n.op === '!') return `${tidyExpr(n.a, 5)}!`;
  if (n.op === 'fn') {
    if (n.name === 'abs') { const inside = tidyExpr(n.args[0], 0); return inside.includes('|') ? `abs(${inside})` : `|${inside}|`; } // bars inside bars cannot be told apart
    return `${n.name}(${n.args.map(a => tidyExpr(a, 0)).join(', ')})`;
  }
  const p = { '+': 1, '-': 1, '*': 2, '/': 2, '^': 4 }[n.op];
  let s;
  if (n.op === '+') s = `${tidyExpr(n.a, 1)} + ${tidyExpr(n.b, 1)}`;
  else if (n.op === '-') s = `${tidyExpr(n.a, 1)} − ${tidyExpr(n.b, 2)}`;
  else if (n.op === '*') {
    const a = tidyExpr(n.a, 2), b = tidyExpr(n.b, 2);
    const join = n.a.op === 'num' && (n.b.op === 'var' || n.b.op === 'const' || n.b.op === 'fn' || (n.b.op === '^' && n.b.a.op === 'var')) && !/^e\d/.test(b);
    s = join ? `${a}${b}` : `${a}·${b}`;
  } else if (n.op === '/') s = `${tidyExpr(n.a, 2)}/${tidyExpr(n.b, 3)}`;
  else {
    const a = tidyExpr(n.a, 5);
    if (n.b.op === 'num' && n.b.val === 2) s = `${a}²`;
    else if (n.b.op === 'num' && n.b.val === 3) s = `${a}³`;
    else s = `${a}^${tidyExpr(n.b, 4)}`;
  }
  return p < prec ? `(${s})` : s;
}

/* Public parse(text) and value(parsed, x) */
export function parse(text) {
  if (typeof text !== 'string') throw new FormulaError('Type a formula to draw.', 0);
  const toks = lex(text);
  if (!toks.length) throw new FormulaError('Type a formula to draw.', 0);
  let deep = 0; for (const t of toks) { if (t.type === 'lp') deep++; else if (t.type === 'rp') deep--; if (deep > 60) throw new FormulaError('There are too many brackets inside each other.', t.at); }
  if (toks.length > 400) throw new FormulaError('This formula is too long.', toks[400].at);

  const eqs = [];
  for (let i = 0; i < toks.length; i++) if (toks[i].type === 'eq') eqs.push(i);
  if (eqs.length > 1) throw new FormulaError('Only one “=” is allowed.', toks[eqs[1]].at);

  // Equation with '='
  if (eqs.length === 1) {
    const eq = eqs[0];
    if (eq === 0) throw new FormulaError('Something is missing before “=”.', toks[eq].at);
    if (eq === toks.length - 1) throw new FormulaError('Something is missing after “=”.', toks[eq].end);

    // Function definition header: f(x) = ..., g(y) = ..., r(t) = ..., r(θ) = ...
    if (eq === 4 && (toks[0].type === 'ident' || toks[0].type === 'var') && toks[1].type === 'lp' && toks[1].val === '(' && toks[2].type === 'var' && toks[3].type === 'rp' && toks[3].val === ')') {
      const fname = toks[0].val, arg = toks[2].val, rhs = parseTokens(toks, eq + 1, toks.length), vs = varsOf(rhs);
      if (fname === 'r' && arg === 't') {
        for (const [v, at] of vs) if (v !== 't') throw new FormulaError(`A polar formula uses t or θ, not “${v}”.`, at);
        return { kind: 'r', prog: compile(rhs), trig: true, label: `r = ${tidyExpr(rhs)}` };
      }
      if (arg === 'x') {
        for (const [v, at] of vs) if (v !== 'x') throw new FormulaError(`Use x on the right side of ${fname}(x) = ..., not “${v}”.`, at);
        return { kind: 'y', prog: compile(rhs), trig: hasTrig(rhs), label: `${fname}(x) = ${tidyExpr(rhs)}` };
      }
      if (arg === 'y') {
        for (const [v, at] of vs) if (v !== 'y') throw new FormulaError(`Use y on the right side of ${fname}(y) = ..., not “${v}”.`, at);
        return { kind: 'x', prog: compile(rhs), trig: hasTrig(rhs), label: `${fname}(y) = ${tidyExpr(rhs)}` };
      }
    }

    const lhs = parseTokens(toks, 0, eq), rhs = parseTokens(toks, eq + 1, toks.length);
    const lv = varsOf(lhs), rv = varsOf(rhs);

    // r = f(t) or f(t) = r
    if (lhs.op === 'var' && lhs.val === 'r' && !rv.has('r')) {
      for (const [v, at] of rv) if (v !== 't') throw new FormulaError(`A polar formula uses t or θ, not “${v}”.`, at);
      return { kind: 'r', prog: compile(rhs), trig: true, label: `r = ${tidyExpr(rhs)}` };
    }
    if (rhs.op === 'var' && rhs.val === 'r' && !lv.has('r')) {
      for (const [v, at] of lv) if (v !== 't') throw new FormulaError(`A polar formula uses t or θ, not “${v}”.`, at);
      return { kind: 'r', prog: compile(lhs), trig: true, label: `r = ${tidyExpr(lhs)}` };
    }
    // y = f(x) or f(x) = y
    if (lhs.op === 'var' && lhs.val === 'y' && !rv.has('y')) {
      for (const [v, at] of rv) if (v !== 'x') throw new FormulaError(`Use x in a formula for y, not “${v}”.`, at);
      return { kind: 'y', prog: compile(rhs), trig: hasTrig(rhs), label: `y = ${tidyExpr(rhs)}` };
    }
    if (rhs.op === 'var' && rhs.val === 'y' && !lv.has('y')) {
      for (const [v, at] of lv) if (v !== 'x') throw new FormulaError(`Use x in a formula for y, not “${v}”.`, at);
      return { kind: 'y', prog: compile(lhs), trig: hasTrig(lhs), label: `y = ${tidyExpr(lhs)}` };
    }
    // x = f(y) or f(y) = x
    if (lhs.op === 'var' && lhs.val === 'x' && !rv.has('x')) {
      for (const [v, at] of rv) if (v !== 'y') throw new FormulaError(`Use y in a formula for x, not “${v}”.`, at);
      return { kind: 'x', prog: compile(rhs), trig: hasTrig(rhs), label: `x = ${tidyExpr(rhs)}` };
    }
    if (rhs.op === 'var' && rhs.val === 'x' && !lv.has('x')) {
      for (const [v, at] of lv) if (v !== 'y') throw new FormulaError(`Use y in a formula for x, not “${v}”.`, at);
      return { kind: 'x', prog: compile(lhs), trig: hasTrig(lhs), label: `x = ${tidyExpr(lhs)}` };
    }
    // General implicit equation F(x, y) = lhs - rhs = 0
    for (const [v, at] of new Map([...lv, ...rv])) if (v !== 'x' && v !== 'y') throw new FormulaError(`An equation in x and y cannot use “${v}”.`, at);
    return { kind: 'implicit', prog: compile({ op: '-', a: lhs, b: rhs, at: toks[eq].at }), trig: hasTrig(lhs) || hasTrig(rhs), label: `${tidyExpr(lhs)} = ${tidyExpr(rhs)}` };
  }

  // Point (a, b) or parametric (x(t), y(t))
  if (toks[0].type === 'lp' && toks[0].val === '(' && toks[toks.length - 1].type === 'rp' && toks[toks.length - 1].val === ')') {
    let depth = 0, closedEarly = false, comma = -1, commas = 0;
    for (let i = 0; i < toks.length; i++) {
      if (toks[i].type === 'lp') depth++;
      else if (toks[i].type === 'rp') { depth--; if (depth === 0 && i < toks.length - 1) closedEarly = true; }
      else if (depth === 1 && toks[i].type === 'comma') { comma = i; commas++; }
    }
    if (!closedEarly && commas > 1) throw new FormulaError('A point or curve takes two coordinates separated by one comma.', toks[comma].at);
    if (!closedEarly && commas === 1) {
      if (comma === 1) throw new FormulaError('The first coordinate is missing.', toks[0].end);
      if (comma === toks.length - 2) throw new FormulaError('The second coordinate is missing.', toks[comma].end);
      const ax = parseTokens(toks, 1, comma), ay = parseTokens(toks, comma + 1, toks.length - 1);
      const vs = new Map([...varsOf(ax), ...varsOf(ay)]);
      if (vs.size === 0) {
        const px = evalProg(compile(ax)), py = evalProg(compile(ay));
        if (!Number.isFinite(px) || !Number.isFinite(py)) throw new FormulaError('This point does not have a finite position.', 0);
        return { kind: 'point', x: px, y: py, trig: false, label: `(${tidyExpr(ax)}, ${tidyExpr(ay)})` };
      }
      for (const [v, at] of vs) if (v !== 't') throw new FormulaError('Use t or θ for a parametric curve, such as (cos(t), sin(t)).', at);
      return { kind: 'param', xProg: compile(ax), yProg: compile(ay), trig: true, label: `(${tidyExpr(ax)}, ${tidyExpr(ay)})` };
    }
  }

  // Plain expression: y = f(x)
  const ast = parseTokens(toks, 0, toks.length), vs = varsOf(ast);
  if (vs.has('r')) throw new FormulaError('Write r = ... for a polar curve, such as r = 1 + cos(t).', vs.get('r'));
  if (vs.has('y')) throw new FormulaError('Add “=” to make an equation with y, such as x² + y² = 9.', vs.get('y'));
  if (vs.has('t')) throw new FormulaError('Use x here, or write r = ... or (cos(t), sin(t)).', vs.get('t'));
  return { kind: 'y', prog: compile(ast), trig: hasTrig(ast), label: `y = ${tidyExpr(ast)}` };
}

export function value(parsed, x) {
  if (!parsed || parsed.kind !== 'y') throw new FormulaError('value() expects a formula of y(x).', 0);
  return evalProg(parsed.prog, x, 0, 0);
}

/* Single-line vector font (normalized height 1.0, y down, smooth handwriting feel) */
const GLYPHS = {
  '0': { w: .58, s: [[[.29, 0], [.44, .06], [.54, .22], [.57, .5], [.54, .78], [.44, .94], [.29, 1], [.14, .94], [.04, .78], [.01, .5], [.04, .22], [.14, .06], [.29, 0]]] },
  '1': { w: .44, s: [[[.12, .22], [.28, .02], [.28, .02], [.28, 1]], [[.1, 1], [.44, 1]]] },
  '2': { w: .58, s: [[[.05, .24], [.13, .08], [.28, .01], [.44, .05], [.54, .18], [.53, .34], [.42, .52], [.04, .99], [.04, .99], [.57, .99]]] },
  '3': { w: .56, s: [[[.06, .18], [.16, .04], [.32, .01], [.46, .08], [.52, .22], [.46, .38], [.28, .47], [.22, .47], [.34, .49], [.49, .58], [.55, .74], [.49, .91], [.33, .99], [.15, .96], [.04, .84]]] },
  '4': { w: .6, s: [[[.44, 1], [.44, .02], [.44, .02], [.03, .67], [.03, .67], [.58, .67]]] },
  '5': { w: .56, s: [[[.51, .02], [.12, .02], [.12, .02], [.08, .45], [.2, .37], [.36, .37], [.49, .46], [.55, .64], [.51, .84], [.38, .97], [.21, .99], [.06, .91]]] },
  '6': { w: .58, s: [[[.5, .1], [.37, .01], [.2, .06], [.08, .24], [.04, .52], [.08, .8], [.2, .96], [.36, .99], [.5, .9], [.56, .72], [.51, .54], [.38, .44], [.22, .45], [.08, .56]]] },
  '7': { w: .56, s: [[[.05, .02], [.54, .02], [.54, .02], [.22, 1]]] },
  '8': { w: .58, s: [[[.29, .46], [.15, .39], [.08, .25], [.14, .09], [.29, .01], [.44, .09], [.5, .25], [.43, .39], [.29, .46], [.12, .56], [.04, .73], [.11, .91], [.29, .99], [.47, .91], [.54, .73], [.46, .56], [.29, .46]]] },
  '9': { w: .58, s: [[[.52, .42], [.39, .54], [.22, .55], [.09, .45], [.04, .28], [.09, .1], [.23, .01], [.39, .04], [.51, .19], [.55, .46], [.5, .76], [.38, .94], [.22, .99], [.09, .92]]] },
  '-': { w: .46, s: [[[.06, .54], [.42, .54]]] },
  '−': { w: .46, s: [[[.06, .54], [.42, .54]]] },
  '.': { w: .22, s: [[[.09, .92], [.14, .92]]] },
  ',': { w: .24, s: [[[.14, .9], [.08, 1.12]]] },
  '/': { w: .46, s: [[[.42, .05], [.04, .98]]] },
  '+': { w: .54, s: [[[.06, .52], [.48, .52]], [[.27, .3], [.27, .74]]] },
  'π': { w: .68, s: [[[.04, .34], [.14, .28], [.64, .28]], [[.23, .3], [.2, .74], [.14, .98]], [[.47, .3], [.46, .82], [.51, .96], [.61, .96]]] },
  'x': { w: .54, s: [[[.06, .32], [.48, .98]], [[.48, .32], [.06, .98]]] },
  'y': { w: .54, s: [[[.06, .32], [.28, .94]], [[.5, .32], [.22, 1.14], [.12, 1.24], [.04, 1.24]]] },
  'r': { w: .44, s: [[[.1, .32], [.1, .98]], [[.1, .52], [.2, .35], [.34, .32], [.42, .36]]] },
  'e': { w: .56, s: [[[.06, .64], [.5, .6], [.46, .42], [.34, .33], [.18, .37], [.07, .52], [.06, .72], [.14, .91], [.3, .99], [.48, .9]]] },
  'θ': { w: .58, s: [[[.29, 0], [.44, .07], [.54, .25], [.56, .5], [.54, .75], [.44, .93], [.29, 1], [.14, .93], [.04, .75], [.02, .5], [.04, .25], [.14, .07], [.29, 0]], [[.06, .5], [.52, .5]]] },
  '(': { w: .34, s: [[[.28, .02], [.14, .24], [.09, .5], [.14, .76], [.28, .98]]] },
  ')': { w: .34, s: [[[.06, .02], [.2, .24], [.25, .5], [.2, .76], [.06, .98]]] },
};

function textMetrics(str, size) {
  let w = 0; const gap = .16 * size;
  for (let i = 0; i < str.length; i++) { const g = GLYPHS[str[i]]; w += (g ? g.w : .4) * size + (i ? gap : 0); }
  return [w, size];
}

function textStrokes(str, x, y, size) {
  const lines = []; let cx = x; const gap = .16 * size;
  for (let i = 0; i < str.length; i++) {
    const g = GLYPHS[str[i]];
    if (g) {
      for (const s of g.s) lines.push({ kind: 'label', pts: s.map(([u, v]) => [cx + u * size, y + v * size]) });
      cx += g.w * size + gap;
    } else cx += .4 * size + gap;
  }
  return lines;
}

/* Geometry & simplification helpers */
const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
function distSqSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  if (l2 < 1e-12) return (px - ax) ** 2 + (py - ay) ** 2;
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / l2, 0, 1);
  return (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2;
}

// Iterative Ramer-Douglas-Peucker simplification (bounded stack, deterministic)
function rdp(pts, tol) {
  const n = pts.length; if (n <= 2) return pts;
  const keep = new Uint8Array(n); keep[0] = 1; keep[n - 1] = 1;
  const stack = [[0, n - 1]], tol2 = tol * tol;
  while (stack.length) {
    const [a, b] = stack.pop(); if (b - a <= 1) continue;
    let best = 0, idx = -1; const [ax, ay] = pts[a], [bx, by] = pts[b];
    for (let i = a + 1; i < b; i++) { const d = distSqSeg(pts[i][0], pts[i][1], ax, ay, bx, by); if (d > best) { best = d; idx = i; } }
    if (best > tol2 && idx >= 0) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  const out = []; for (let i = 0; i < n; i++) if (keep[i]) out.push(pts[i]);
  return out;
}

function capPoints(polylines, limit) {
  let total = polylines.reduce((n, p) => n + p.length, 0);
  if (total <= limit) return polylines;
  let tol = 0.25;
  for (let k = 0; k < 10 && total > limit; k++, tol *= 1.6) {
    polylines = polylines.map(p => rdp(p, tol));
    total = polylines.reduce((n, p) => n + p.length, 0);
  }
  if (total <= limit) return polylines;
  const stride = Math.ceil(total / limit);
  return polylines.map(p => p.length <= 2 ? p : p.filter((_, i) => i === 0 || i === p.length - 1 || i % stride === 0));
}

// Liang-Barsky exact clipping of a segment to [0, W] x [0, H]
function clipSeg(ax, ay, bx, by, W, H) {
  let t0 = 0, t1 = 1; const dx = bx - ax, dy = by - ay;
  const p = [-dx, dx, -dy, dy], q = [ax, W - ax, ay, H - ay];
  for (let i = 0; i < 4; i++) {
    if (Math.abs(p[i]) < 1e-12) { if (q[i] < 0) return null; }
    else {
      const r = q[i] / p[i];
      if (p[i] < 0) { if (r > t1) return null; if (r > t0) t0 = r; }
      else { if (r < t0) return null; if (r < t1) t1 = r; }
    }
  }
  return [[ax + t0 * dx, ay + t0 * dy], [ax + t1 * dx, ay + t1 * dy], t0, t1];
}

/* Nice numbers, ticks and automatic ranges */
function niceStep(span, target = 6) {
  const raw = Math.abs(span) / Math.max(2, target);
  if (!Number.isFinite(raw) || raw <= 0) return 1;
  const exp = Math.floor(Math.log10(raw)), pow = Math.pow(10, exp), m = raw / pow;
  const pick = m <= 1.2 ? 1 : m <= 2.2 ? 2 : m <= 3.2 ? 2.5 : m <= 6.5 ? 5 : 10;
  return pick * pow;
}

function nicePiStep(span, target = 7) {
  const steps = [Math.PI / 6, Math.PI / 4, Math.PI / 2, Math.PI, 2 * Math.PI, 4 * Math.PI, 8 * Math.PI];
  const want = Math.abs(span) / Math.max(2, target);
  return steps.find(s => s >= want * 0.85) ?? niceStep(span, target);
}

function roundRange(lo, hi) {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [-5, 5];
  if (Math.abs(hi - lo) < 1e-9) { const c = lo || 0, d = Math.max(1, Math.abs(c) * 0.5); return [Math.floor(c - d), Math.ceil(c + d)]; }
  const step = niceStep(hi - lo, 9);
  let a = Math.floor(lo / step + 1e-9) * step, b = Math.ceil(hi / step - 1e-9) * step;
  if (b <= a) b = a + step;
  return [+a.toPrecision(10), +b.toPrecision(10)];
}

function formatNum(v) {
  if (Math.abs(v) < 1e-10) return '0';
  const r = +v.toPrecision(6);
  return String(r).replace('-', '−');
}

function formatPi(v) {
  if (Math.abs(v) < 1e-9) return '0';
  const sign = v < 0 ? '−' : '', q = Math.abs(v) / Math.PI;
  const denoms = [1, 2, 3, 4, 6];
  for (const d of denoms) {
    const n = Math.round(q * d);
    if (Math.abs(q * d - n) < 1e-6) {
      if (d === 1) return sign + (n === 1 ? 'π' : `${n}π`);
      return sign + (n === 1 ? `π/${d}` : `${n}π/${d}`);
    }
  }
  return formatNum(v);
}

function robustBounds(vals) {
  if (!vals.length) return [-5, 5];
  vals.sort((a, b) => a - b);
  const n = vals.length, at = p => vals[clamp(Math.floor(p * (n - 1)), 0, n - 1)];
  const lo = vals[0], hi = vals[n - 1], p05 = at(.05), p10 = at(.1), p25 = at(.25), p75 = at(.75), p90 = at(.9), p95 = at(.95);
  const iqr = Math.max(p75 - p25, (p90 - p10) * .25, 1e-6);
  // Keep full range when there are no extreme poles so bounded curves are never clipped
  if (hi - lo <= Math.max(2.6 * (p95 - p05), 7 * iqr, 1e-3)) return [lo, hi];
  const fLo = Math.max(lo, Math.max(p05, p25 - 2.2 * iqr));
  const fHi = Math.min(hi, Math.min(p95, p75 + 2.2 * iqr));
  return fHi > fLo ? [fLo, fHi] : [p10, p90];
}

function autoRanges(items, givenX, givenY, width, height, equal) {
  const hasTrigY = items.some(f => f.kind === 'y' && f.trig);
  const onlyTrigY = items.length > 0 && items.every(f => f.kind === 'y' && f.trig);
  let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity;
  const expandX = (a, b) => { if (a < xMin) xMin = a; if (b > xMax) xMax = b; };
  const expandY = (a, b) => { if (a < yMin) yMin = a; if (b > yMax) yMax = b; };

  // 1. Discover natural X (and Y for points/param/polar/implicit)
  if (givenX) { [xMin, xMax] = givenX; }
  else {
    for (const f of items) {
      if (f.kind === 'point') {
        const ax = Math.abs(f.x) <= 12 ? Math.min(0, f.x) : f.x, bx = Math.abs(f.x) <= 12 ? Math.max(0, f.x) : f.x;
        const ay = Math.abs(f.y) <= 12 ? Math.min(0, f.y) : f.y, by = Math.abs(f.y) <= 12 ? Math.max(0, f.y) : f.y;
        expandX(ax - 1, bx + 1); expandY(ay - 1, by + 1);
      } else if (f.kind === 'param') {
        const xs = [], ys = [];
        for (let i = 0; i <= 240; i++) {
          const t = i / 240 * 2 * Math.PI * turnsOf(f), vx = evalProg(f.xProg, 0, 0, t), vy = evalProg(f.yProg, 0, 0, t);
          if (Number.isFinite(vx) && Number.isFinite(vy)) { xs.push(vx); ys.push(vy); }
        }
        const [a, b] = robustBounds(xs), [c, d] = robustBounds(ys);
        expandX(a, b); expandY(c, d);
      } else if (f.kind === 'r') {
        const xs = [], ys = [];
        for (let i = 0; i <= 240; i++) {
          const t = i / 240 * 2 * Math.PI * turnsOf(f), r = evalProg(f.prog, 0, 0, t);
          if (Number.isFinite(r) && Math.abs(r) < 1e4) { xs.push(r * Math.cos(t)); ys.push(r * Math.sin(t)); }
        }
        const [a, b] = robustBounds(xs), [c, d] = robustBounds(ys);
        expandX(Math.min(0, a), Math.max(0, b)); expandY(Math.min(0, c), Math.max(0, d));
      } else if (f.kind === 'x') {
        const xs = [];
        for (let i = 0; i <= 120; i++) { const v = evalProg(f.prog, 0, -6 + i * 0.1, 0); if (Number.isFinite(v)) xs.push(v); }
        const [a, b] = robustBounds(xs);
        expandX(Math.min(0, a) - 2, Math.max(0, b) + 2);
      } else if (f.kind === 'implicit') {
        // Probe concentric boxes to find bounded contours (e.g. circles of radius 3 or 15)
        let found = null;
        for (const R of [5, 12, 30, 80]) {
          const N = 22, step = 2 * R / N; let lx = Infinity, hx = -Infinity, ly = Infinity, hy = -Infinity, hits = 0, edgeHits = 0;
          const grid = new Float64Array((N + 1) * (N + 1));
          for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) grid[j * (N + 1) + i] = evalProg(f.prog, -R + i * step, -R + j * step, 0);
          for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
            const v0 = grid[j * (N + 1) + i], v1 = grid[j * (N + 1) + i + 1], v2 = grid[(j + 1) * (N + 1) + i], v3 = grid[(j + 1) * (N + 1) + i + 1];
            if (!Number.isFinite(v0) || !Number.isFinite(v1) || !Number.isFinite(v2) || !Number.isFinite(v3)) continue;
            const lo = Math.min(v0, v1, v2, v3), hi = Math.max(v0, v1, v2, v3);
            if (lo <= 0 && hi >= 0) {
              hits++; const cx = -R + (i + .5) * step, cy = -R + (j + .5) * step;
              lx = Math.min(lx, cx - step); hx = Math.max(hx, cx + step); ly = Math.min(ly, cy - step); hy = Math.max(hy, cy + step);
              if (i === 0 || i === N - 1 || j === 0 || j === N - 1) edgeHits++;
            }
          }
          if (hits > 0) { found = edgeHits === 0 ? [lx, hx, ly, hy] : R === 5 ? [-4.5, 4.5, -4.5, 4.5] : [-R, R, -R, R]; break; } // it goes on beyond this box, and nearer to the middle there was nothing of it
        }
        const [a, b, c, d] = found ?? [-4.5, 4.5, -4.5, 4.5];
        expandX(a, b); expandY(c, d);
      } else if (f.kind === 'y') {
        if (f.trig) { expandX(onlyTrigY ? -2 * Math.PI : -4, onlyTrigY ? 2 * Math.PI : 4); }
        else {
          // Scan off-integer points to discover continuous domains, roots, turning points and poles
          const feats = []; let negOk = 0, posOk = 0, blowHi = Infinity;
          const scan = (lo, hi, n) => {
            let px = NaN, py = NaN, pdy = NaN;
            for (let i = 0; i <= n; i++) {
              const x = lo + (hi - lo) * (i + 0.13) / (n + 0.26), y = evalProg(f.prog, x, 0, 0);
              const ok = Number.isFinite(y) && Math.abs(y) < 1e6;
              if (ok) {
                if (x < -1e-4) negOk++; else if (x > 1e-4) posOk++;
                if (x > 0 && Math.abs(y) > 10 && blowHi === Infinity) blowHi = x;
                if (i > 0 && Number.isFinite(py)) {
                  if (py * y <= 0 && Math.abs(y - py) < 1e3) feats.push((px + x) / 2);
                  const dy = (y - py) / (x - px);
                  if (Number.isFinite(pdy) && pdy * dy < 0 && Math.abs(dy) < 500 && Math.abs(pdy) < 500) feats.push(px);
                  pdy = dy;
                } else if (i > 0) { feats.push(x); pdy = NaN; }
                px = x; py = y;
              } else { if (i > 0 && Number.isFinite(py)) feats.push(px); px = x; py = NaN; pdy = NaN; }
            }
          };
          scan(-10, 10, 160);
          if (!feats.length && negOk + posOk < 10) scan(-40, 40, 160);
          if (negOk === 0 && posOk > 0) {
            // Positive-only domain like sqrt(x), ln(x), x^x
            const hi = blowHi < 6 ? clamp(blowHi, 2.2, 5) : clamp(Math.max(...feats.filter(v => v >= 0), 4) * 1.5, 4, 10);
            expandX(-1, hi);
          } else if (posOk === 0 && negOk > 0) {
            const lo = clamp(Math.min(...feats.filter(v => v <= 0), -4) * 1.5, -10, -4);
            expandX(lo, 1);
          } else if (feats.length) {
            // Keep features within a sensible window so one distant root does not swallow everything
            const near = feats.filter(v => Math.abs(v) <= 15);
            const use = near.length ? near : feats;
            const fl = Math.min(...use, 0), fh = Math.max(...use, 0), rawSpan = fh - fl;
            if (rawSpan < 1.5) expandX(fl - 4, fh + 4);
            else expandX(Math.max(-20, fl - rawSpan * 0.25), Math.min(20, fh + rawSpan * 0.25));
          } else {
            expandX(-5, 5);
          }
        }
      }
    }
    if (!Number.isFinite(xMin) || !Number.isFinite(xMax)) { xMin = -5; xMax = 5; }
    if (!onlyTrigY) {
      const pad = items.some(f => f.kind === 'point' || f.kind === 'param' || f.kind === 'r' || f.kind === 'implicit') ? Math.max((xMax - xMin) * 0.1, 0.4) : 0;
      [xMin, xMax] = roundRange(xMin - pad, xMax + pad);
    }
  }

  // 2. Discover natural Y across the chosen X range
  if (givenY) { [yMin, yMax] = givenY; }
  else {
    const samples = [];
    for (const f of items) {
      if (f.kind === 'y') {
        // Sample the middle 90% densely so steep polynomial ends do not crush local turning points
        const N = 260, m = (xMax - xMin) * 0.04;
        for (let i = 0; i <= N; i++) {
          const x = (xMin + m) + (xMax - xMin - 2 * m) * i / N, v = evalProg(f.prog, x, 0, 0);
          if (Number.isFinite(v) && Math.abs(v) < 1e7) samples.push(v);
        }
      }
    }
    if (samples.length) {
      const [a, b] = robustBounds(samples);
      expandY(a, b);
    }
    if (!Number.isFinite(yMin) || !Number.isFinite(yMax)) { yMin = -5; yMax = 5; }
    let span = yMax - yMin;
    if (span < 1e-6) { const c = yMin; yMin = c - 3; yMax = c + 3; span = 6; }
    // Keep y = 0 in view when close so the x-axis sits nicely inside the graph
    if (yMin > 0 && yMin < span * 0.5) yMin = 0;
    if (yMax < 0 && -yMax < span * 0.5) yMax = 0;
    const pad = Math.max((yMax - yMin) * 0.12, 0.25);
    [yMin, yMax] = roundRange(yMin - pad, yMax + pad);
  }

  // 3. Enforce equal aspect ratio when requested or auto-chosen (implicit, polar, parametric)
  if (equal) {
    const ppuX = width / (xMax - xMin), ppuY = height / (yMax - yMin);
    if (ppuX > ppuY) {
      const want = width / ppuY, mid = (xMin + xMax) / 2;
      xMin = mid - want / 2; xMax = mid + want / 2;
    } else if (ppuY > ppuX) {
      const want = height / ppuX, mid = (yMin + yMax) / 2;
      yMin = mid - want / 2; yMax = mid + want / 2;
    }
  }
  const quarters = v => Math.abs(v / (Math.PI / 2) - Math.round(v / (Math.PI / 2))) < 0.02; // also a range that was typed, such as 0 to 2π
  return { x: [xMin, xMax], y: [yMin, yMax], trigX: hasTrigY && quarters(xMin) && quarters(xMax) };
}

// How often t has to go round until the curve is closed: twice for r = sin(t/2), and once for one that never closes, such as a spiral.
const wayOf = p => p.kind === 'r' ? t => { const r = evalProg(p.prog, 0, 0, t); return [r * Math.cos(t), r * Math.sin(t)]; } : t => [evalProg(p.xProg, 0, 0, t), evalProg(p.yProg, 0, 0, t)];
function turnsOf(p) {
  if (p.turns) return p.turns; const at = wayOf(p), all = 2 * Math.PI, same = (a, b) => a.every((v, i) => !Number.isFinite(v) && !Number.isFinite(b[i]) || Math.abs(v - b[i]) < 1e-6 * Math.max(1, Math.abs(v)));
  for (let k = 1; k <= 12; k++) if ([.137, .911, 1.7, 2.83, 3.9, 5.3].every(s => same(at(s), at(s + k * all)))) return p.turns = k; return p.turns = 1;
}

/* Curve samplers */
const MAX_PTS = 3800;

// Adaptive sampler for y = f(x) (and x = g(y) when swapped)
function sampleExplicit(prog, x0, x1, y0, y1, W, H, swapped) {
  const fn = swapped ? v => evalProg(prog, 0, v, 0) : v => evalProg(prog, v, 0, 0);
  const toPx = swapped
    ? (u, v) => [(v - y0) / (y1 - y0) * W, (x1 - u) / (x1 - x0) * H]
    : (u, v) => [(u - x0) / (x1 - x0) * W, (y1 - v) / (y1 - y0) * H];
  const uSpan = x1 - x0, vSpan = y1 - y0, uScale = (swapped ? H : W) / uSpan, vScale = (swapped ? W : H) / vSpan;
  const N = Math.max(180, Math.round((swapped ? H : W) * 0.65));

  // Bisect to locate exact edge crossing (v = edge) when one end is inside and the other outside
  const bisectEdge = (uA, vA, uB, vB, edge) => {
    let a = uA, fa = vA - edge, b = uB, fb = vB - edge;
    if (Math.abs(fa) < 1e-9) return [a, edge];
    if (Math.abs(fb) < 1e-9) return [b, edge];
    for (let k = 0; k < 14; k++) {
      const m = (a + b) / 2, fm = fn(m) - edge;
      if (!Number.isFinite(fm)) break;
      if ((fa <= 0 && fm <= 0) || (fa >= 0 && fm >= 0)) { a = m; fa = fm; } else { b = m; fb = fm; }
    }
    return [(a + b) / 2, edge];
  };

  // Bisect to locate a domain boundary where one side is finite and the other is NaN/Infinity
  const bisectDomain = (uOk, vOk, uBad) => {
    let ok = uOk, vok = vOk, bad = uBad;
    for (let k = 0; k < 12; k++) {
      const m = (ok + bad) / 2, vm = fn(m);
      if (Number.isFinite(vm)) { ok = m; vok = vm; } else bad = m;
    }
    return [ok, vok];
  };

  // A pole (tan, 1/x) or a step (floor, sign), and not only a steep line: looked at ever more closely, a line closes up, while a gap stays as wide or grows.
  const isJump = (a, va, b, vb) => {
    const wide = Math.abs(vb - va); if (wide * vScale < 2.2) return false;
    for (let k = 0; k < 14; k++) {
      const m = (a + b) / 2, vm = fn(m); if (!Number.isFinite(vm)) return true;
      if (Math.abs(vm - va) >= Math.abs(vb - vm)) { b = m; vb = vm; } else { a = m; va = vm; }
      if (Math.abs(vb - va) < wide * .2) return false;
    }
    return true;
  };

  const pieces = []; let cur = [], budget = MAX_PTS;
  const flush = () => { if (cur.length >= 2) pieces.push(rdp(cur, 0.12)); cur = []; };
  const pushPx = p => {
    const last = cur[cur.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 1e-4) cur.push([clamp(p[0], 0, W), clamp(p[1], 0, H)]);
  };

  const emitSeg = (a, va, b, vb) => {
    const inA = va >= y0 && va <= y1, inB = vb >= y0 && vb <= y1;
    if (!inA && !inB) {
      // Both above or both below: invisible
      if ((va < y0 && vb < y0) || (va > y1 && vb > y1)) { flush(); return; }
      // Crosses the entire visible window without a pole: clip both ends
      if (isJump(a, va, b, vb)) { flush(); return; }
      const [u1, v1] = bisectEdge(a, va, b, vb, va < y0 ? y0 : y1);
      const [u2, v2] = bisectEdge(a, va, b, vb, vb > y1 ? y1 : y0);
      flush(); pushPx(toPx(u1, v1)); pushPx(toPx(u2, v2)); flush();
      return;
    }
    if (isJump(a, va, b, vb)) { flush(); return; }
    if (inA && inB) {
      if (!cur.length) pushPx(toPx(a, va));
      pushPx(toPx(b, vb));
    } else if (inA && !inB) {
      if (!cur.length) pushPx(toPx(a, va));
      const [ue, ve] = bisectEdge(a, va, b, vb, vb > y1 ? y1 : y0);
      pushPx(toPx(ue, ve)); flush();
    } else {
      flush();
      const [ue, ve] = bisectEdge(a, va, b, vb, va > y1 ? y1 : y0);
      pushPx(toPx(ue, ve)); pushPx(toPx(b, vb));
    }
  };

  // Recursive adaptive subdivision on [a, b]
  const refine = (a, va, b, vb, depth) => {
    const okA = Number.isFinite(va), okB = Number.isFinite(vb);
    if (!okA && !okB) {
      if (depth < 2) {
        const m = (a + b) / 2, vm = fn(m);
        if (Number.isFinite(vm)) { refine(a, va, m, vm, depth + 1); refine(m, vm, b, vb, depth + 1); return; }
      }
      flush(); return;
    }
    if (okA && !okB) {
      const [uEnd, vEnd] = bisectDomain(a, va, b);
      if (uEnd > a + 1e-12) emitSeg(a, va, uEnd, vEnd);
      flush(); return;
    }
    if (!okA && okB) {
      flush();
      const [uStart, vStart] = bisectDomain(b, vb, a);
      if (b > uStart + 1e-12) emitSeg(uStart, vStart, b, vb);
      return;
    }
    // Both finite
    const bothOut = (va < y0 && vb < y0) || (va > y1 && vb > y1);
    const m = (a + b) / 2, vm = fn(m);
    if (bothOut && Number.isFinite(vm) && ((vm < y0 && va < y0) || (vm > y1 && va > y1))) {
      // Check if curving sharply back toward viewport
      if (depth >= 2) { flush(); return; }
    }
    if (depth < 10 && budget > 0) {
      const dpx = Math.abs((b - a) * uScale);
      const outMid = !Number.isFinite(vm);
      let need = outMid;
      if (!need) {
        const pa = toPx(a, va), pb = toPx(b, vb), pm = toPx(m, vm);
        const err2 = distSqSeg(pm[0], pm[1], pa[0], pa[1], pb[0], pb[1]);
        const dpy = Math.abs((vb - va) * vScale);
        // Subdivide on bend (> 0.15 pt), steep segment in view, or potential jump/pole
        need = err2 > 0.0225 || (dpx > 0.45 && (dpy > 10 || (va < y0 && vb > y1) || (va > y1 && vb < y0))) || (!bothOut && dpx > 0.35 && ((vm - va) * (vb - vm) < 0 && Math.abs(vm - (va + vb) / 2) * vScale > 0.15));
      }
      if (need && dpx > 0.18) {
        budget--;
        refine(a, va, m, vm, depth + 1);
        refine(m, vm, b, vb, depth + 1);
        return;
      }
    }
    emitSeg(a, va, b, vb);
  };

  let prevU = x0, prevV = fn(x0);
  for (let i = 1; i <= N; i++) {
    const u = x0 + uSpan * i / N, v = fn(u);
    refine(prevU, prevV, u, v, 0);
    prevU = u; prevV = v;
  }
  flush();
  return capPoints(pieces, MAX_PTS);
}

// Adaptive sampler for parametric (fx(t), fy(t)) and polar (r(t)*cos(t), r(t)*sin(t))
function sampleParametric(evalXY, x0, x1, y0, y1, W, H, turns = 1) {
  const toPx = (mx, my) => [(mx - x0) / (x1 - x0) * W, (y1 - my) / (y1 - y0) * H];
  const N = 160 * turns, tMax = 2 * Math.PI * turns, diag = Math.hypot(W, H);
  const pieces = []; let cur = [], budget = MAX_PTS;
  const flush = () => { if (cur.length >= 2) pieces.push(rdp(cur, 0.12)); cur = []; };
  const pushPx = p => {
    const last = cur[cur.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 1e-4) cur.push([clamp(p[0], 0, W), clamp(p[1], 0, H)]);
  };

  const emitSeg = (pa, pb) => {
    if (!Number.isFinite(pa[0]) || !Number.isFinite(pa[1]) || !Number.isFinite(pb[0]) || !Number.isFinite(pb[1])) { flush(); return; }
    if (Math.hypot(pb[0] - pa[0], pb[1] - pa[1]) > diag * 0.6) { flush(); return; }
    const clipped = clipSeg(pa[0], pa[1], pb[0], pb[1], W, H);
    if (!clipped) { flush(); return; }
    const [c0, c1, t0, t1] = clipped;
    if (t0 > 0) flush();
    if (!cur.length) pushPx(c0);
    pushPx(c1);
    if (t1 < 1) flush();
  };

  const refine = (ta, pa, tb, pb, depth) => {
    const okA = Number.isFinite(pa[0]) && Number.isFinite(pa[1]);
    const okB = Number.isFinite(pb[0]) && Number.isFinite(pb[1]);
    if (!okA && !okB) { flush(); return; }
    if (depth < 8 && budget > 0) {
      const tm = (ta + tb) / 2, [mx, my] = evalXY(tm), pm = toPx(mx, my);
      const okM = Number.isFinite(pm[0]) && Number.isFinite(pm[1]);
      if (!okA || !okB || !okM) {
        if (depth < 6) { budget--; refine(ta, pa, tm, pm, depth + 1); refine(tm, pm, tb, pb, depth + 1); return; }
        flush(); return;
      }
      const dist = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
      const err2 = distSqSeg(pm[0], pm[1], pa[0], pa[1], pb[0], pb[1]);
      const nearView = !(Math.max(pa[0], pb[0], pm[0]) < -W || Math.min(pa[0], pb[0], pm[0]) > 2 * W || Math.max(pa[1], pb[1], pm[1]) < -H || Math.min(pa[1], pb[1], pm[1]) > 2 * H);
      if (nearView && (err2 > 0.0225 || dist > 16)) {
        budget--;
        refine(ta, pa, tm, pm, depth + 1);
        refine(tm, pm, tb, pb, depth + 1);
        return;
      }
    }
    emitSeg(pa, pb);
  };

  let pt = 0, [sx, sy] = evalXY(0), pp = toPx(sx, sy);
  for (let i = 1; i <= N; i++) {
    const t = tMax * i / N, [x, y] = evalXY(t), p = toPx(x, y);
    refine(pt, pp, t, p, 0);
    pt = t; pp = p;
  }
  flush();
  return capPoints(pieces, MAX_PTS);
}

// Marching squares with edge root refinement and polyline stitching for implicit F(x, y) = 0
function* sampleImplicitSteps(prog, x0, x1, y0, y1, W, H) {
  const nx = 96, ny = Math.max(48, Math.min(112, Math.round(nx * H / W)));
  const dx = (x1 - x0) / nx, dy = (y1 - y0) / ny, cols = nx + 1;
  const grid = new Float64Array(cols * (ny + 1));

  // Evaluate grid in bands so preview can yield between bands
  for (let j = 0; j <= ny; j++) {
    const my = y1 - j * dy, off = j * cols;
    for (let i = 0; i <= nx; i++) grid[off + i] = evalProg(prog, x0 + i * dx, my, 0);
    if ((j & 15) === 15) yield;
  }

  // Refine crossing along a grid edge using 4 steps of bracketed secant/bisection
  const refineEdge = (ax, ay, va, bx, by, vb) => {
    // Reject asymptotes/poles where midpoint explodes instead of approaching zero
    const mx0 = (ax + bx) / 2, my0 = (ay + by) / 2, vm0 = evalProg(prog, mx0, my0, 0);
    if (!Number.isFinite(vm0) || Math.abs(vm0) > Math.max(Math.abs(va), Math.abs(vb)) * 4 + 1e-6) return null;
    let t0 = 0, f0 = va, t1 = 1, f1 = vb;
    if (Math.abs(f0) < 1e-12) return [ax, ay];
    if (Math.abs(f1) < 1e-12) return [bx, by];
    for (let k = 0; k < 5; k++) {
      let tm = (t0 + t1) / 2;
      if (k < 2 && Math.abs(f1 - f0) > 1e-12) {
        const sec = t0 - f0 * (t1 - t0) / (f1 - f0);
        if (sec > t0 + (t1 - t0) * 0.05 && sec < t1 - (t1 - t0) * 0.05) tm = sec;
      }
      const fm = evalProg(prog, ax + tm * (bx - ax), ay + tm * (by - ay), 0);
      if (!Number.isFinite(fm)) break;
      if ((f0 <= 0 && fm <= 0) || (f0 >= 0 && fm >= 0)) { t0 = tm; f0 = fm; } else { t1 = tm; f1 = fm; }
    }
    const t = Math.abs(f1 - f0) > 1e-12 ? clamp(t0 - f0 * (t1 - t0) / (f1 - f0), t0, t1) : (t0 + t1) / 2;
    return [ax + t * (bx - ax), ay + t * (by - ay)];
  };

  const toPx = ([mx, my]) => [clamp((mx - x0) / (x1 - x0) * W, 0, W), clamp((y1 - my) / (y1 - y0) * H, 0, H)];
  // Edge IDs: horizontal edge (i, j) -> (j * cols + i) * 2; vertical edge (i, j) -> (j * cols + i) * 2 + 1
  const hKey = (i, j) => (j * cols + i) * 2;
  const vKey = (i, j) => (j * cols + i) * 2 + 1;
  const edgePt = new Map(), adj = new Map();
  const addEdge = (k1, p1, k2, p2) => {
    if (!edgePt.has(k1)) edgePt.set(k1, p1);
    if (!edgePt.has(k2)) edgePt.set(k2, p2);
    let a = adj.get(k1); if (!a) adj.set(k1, a = []); a.push(k2);
    let b = adj.get(k2); if (!b) adj.set(k2, b = []); b.push(k1);
  };

  const edgePos = (dir, i, j, va, vb) => {
    const key = dir === 0 ? hKey(i, j) : vKey(i, j);
    if (edgePt.has(key)) return [key, edgePt.get(key)];
    const ax = x0 + i * dx, ay = y1 - j * dy;
    const bx = dir === 0 ? ax + dx : ax, by = dir === 0 ? ay : ay - dy;
    const pt = refineEdge(ax, ay, va, bx, by, vb);
    if (!pt) return null;
    const px = toPx(pt);
    edgePt.set(key, px);
    return [key, px];
  };

  // Standard marching squares edge pairs (0: top, 1: right, 2: bottom, 3: left)
  const CASES = [
    [], [[3, 2]], [[2, 1]], [[3, 1]], [[0, 1]], null, [[0, 2]], [[0, 3]],
    [[0, 3]], [[0, 2]], null, [[0, 1]], [[3, 1]], [[2, 1]], [[3, 2]], [],
  ];

  for (let j = 0; j < ny; j++) {
    const r0 = j * cols, r1 = r0 + cols;
    for (let i = 0; i < nx; i++) {
      // Corners: tl (bit 3), tr (bit 2), br (bit 1), bl (bit 0)
      const tl = grid[r0 + i], tr = grid[r0 + i + 1], br = grid[r1 + i + 1], bl = grid[r1 + i];
      if (!Number.isFinite(tl) || !Number.isFinite(tr) || !Number.isFinite(br) || !Number.isFinite(bl)) continue;
      const code = (tl >= 0 ? 8 : 0) | (tr >= 0 ? 4 : 0) | (br >= 0 ? 2 : 0) | (bl >= 0 ? 1 : 0);
      if (code === 0 || code === 15) continue;
      let pairs = CASES[code];
      if (!pairs) {
        // Saddle decider via center evaluation
        const vc = evalProg(prog, x0 + (i + .5) * dx, y1 - (j + .5) * dy, 0);
        if (code === 5) pairs = vc >= 0 ? [[0, 3], [2, 1]] : [[0, 1], [3, 2]];
        else pairs = vc >= 0 ? [[0, 1], [3, 2]] : [[0, 3], [2, 1]];
      }
      const get = e => e === 0 ? edgePos(0, i, j, tl, tr) : e === 1 ? edgePos(1, i + 1, j, tr, br) : e === 2 ? edgePos(0, i, j + 1, bl, br) : edgePos(1, i, j, tl, bl);
      for (const [e1, e2] of pairs) {
        const a = get(e1), b = get(e2);
        if (a && b && a[0] !== b[0]) addEdge(a[0], a[1], b[0], b[1]);
      }
    }
    if ((j & 15) === 15) yield;
  }

  // Stitch edge segments into long polylines (open chains first, then closed loops)
  const used = new Set();
  const segId = (a, b) => a < b ? `${a}:${b}` : `${b}:${a}`;
  const trace = start => {
    const chain = [edgePt.get(start)]; let cur = start;
    for (let guard = 0; guard < 12000; guard++) {
      const nexts = adj.get(cur); if (!nexts) break;
      let picked = null;
      for (const nxt of nexts) { const id = segId(cur, nxt); if (!used.has(id)) { used.add(id); picked = nxt; break; } }
      if (picked === null) break;
      chain.push(edgePt.get(picked));
      cur = picked;
    }
    return chain;
  };

  const chains = [];
  for (const [k, nexts] of adj) if (nexts.length === 1) { const c = trace(k); if (c.length >= 2) chains.push(c); }
  for (const [k, nexts] of adj) {
    for (const nxt of nexts) if (!used.has(segId(k, nxt))) { const c = trace(k); if (c.length >= 2) chains.push(c); }
  }
  return capPoints(chains.map(c => rdp(c, 0.1)), MAX_PTS);
}

/* Axes, grid, ticks and collision-free labels */
function buildFrame(xRange, yRange, W, H, trigX, curveLines) {
  const [x0, x1] = xRange, [y0, y1] = yRange;
  const toX = mx => (mx - x0) / (x1 - x0) * W, toY = my => (y1 - my) / (y1 - y0) * H;
  const axX = clamp(toX(0), 0, W), axY = clamp(toY(0), 0, H);
  const lines = [];

  const stepX = trigX ? nicePiStep(x1 - x0, Math.max(4, Math.round(W / 60))) : niceStep(x1 - x0, Math.max(4, Math.round(W / 58)));
  const stepY = niceStep(y1 - y0, Math.max(4, Math.round(H / 52)));
  const ticksOf = (lo, hi, step) => {
    const out = [], start = Math.ceil(lo / step - 1e-9), end = Math.floor(hi / step + 1e-9);
    for (let k = start; k <= end && out.length < 40; k++) out.push(k * step);
    return out;
  };
  const xTicks = ticksOf(x0, x1, stepX), yTicks = ticksOf(y0, y1, stepY);

  // Grid lines first (lowest z)
  for (const tx of xTicks) { const px = toX(tx); if (px > 1 && px < W - 1 && Math.abs(px - axX) > 1.5) lines.push({ kind: 'grid', pts: [[px, 0], [px, H]] }); }
  for (const ty of yTicks) { const py = toY(ty); if (py > 1 && py < H - 1 && Math.abs(py - axY) > 1.5) lines.push({ kind: 'grid', pts: [[0, py], [W, py]] }); }

  // Axes
  lines.push({ kind: 'axis', pts: [[0, axY], [W, axY]] });
  lines.push({ kind: 'axis', pts: [[axX, H], [axX, 0]] });

  // Crisp inward arrow heads at positive ends of both axes
  const arr = 5, wing = 2.8;
  lines.push({ kind: 'arrow', pts: [[W - arr, clamp(axY - wing, 0, H)], [W, axY]] });
  lines.push({ kind: 'arrow', pts: [[W - arr, clamp(axY + wing, 0, H)], [W, axY]] });
  lines.push({ kind: 'arrow', pts: [[clamp(axX - wing, 0, W), arr], [axX, 0]] });
  lines.push({ kind: 'arrow', pts: [[clamp(axX + wing, 0, W), arr], [axX, 0]] });

  // Tick marks
  const tk = 3;
  for (const tx of xTicks) {
    const px = toX(tx);
    if (px < 4 || px > W - 10 || Math.abs(px - axX) < 4) continue;
    const tTop = axY > H - 4 ? axY - 2 * tk : Math.max(0, axY - tk);
    const tBot = axY < 4 ? axY + 2 * tk : Math.min(H, axY + tk);
    lines.push({ kind: 'tick', pts: [[px, tTop], [px, tBot]] });
  }
  for (const ty of yTicks) {
    const py = toY(ty);
    if (py < 10 || py > H - 4 || Math.abs(py - axY) < 4) continue;
    const tL = axX < 4 ? axX : Math.max(0, axX - tk);
    const tR = axX > W - 4 ? axX : Math.min(W, axX + tk);
    lines.push({ kind: 'tick', pts: [[tL, py], [tR, py]] });
  }

  // Build curve segment list for label-avoidance scoring
  const segs = [];
  for (const l of curveLines) {
    if (l.kind === 'dot') { const [px, py] = l.pts[0]; segs.push([px, py, px, py]); continue; }
    for (let i = 1; i < l.pts.length; i++) segs.push([l.pts[i - 1][0], l.pts[i - 1][1], l.pts[i][0], l.pts[i][1]]);
  }
  const placed = [];
  const labelSize = clamp(W * 0.021, 7, 12);

  // Minimum clearance from a box [l, t, r, b] to any curve segment
  const curveClearance = (l, t, r, b) => {
    let best = 999; const cx = (l + r) / 2, cy = (t + b) / 2, hw = (r - l) / 2, hh = (b - t) / 2;
    for (let i = 0; i < segs.length; i++) {
      const [ax, ay, bx, by] = segs[i];
      if (Math.max(ax, bx) < l - best || Math.min(ax, bx) > r + best || Math.max(ay, by) < t - best || Math.min(ay, by) > b + best) continue;
      // Fast check: segment bounding box vs label box, then sample points along segment
      const steps = Math.max(1, Math.min(8, Math.ceil(Math.hypot(bx - ax, by - ay) / 4)));
      for (let s = 0; s <= steps; s++) {
        const px = ax + (bx - ax) * s / steps, py = ay + (by - ay) * s / steps;
        const dx = Math.max(0, Math.abs(px - cx) - hw), dy = Math.max(0, Math.abs(py - cy) - hh);
        const d = Math.hypot(dx, dy);
        if (d < best) { best = d; if (best === 0) return 0; }
      }
    }
    return best;
  };

  const hitsAxis = (l, t, r, b) => (l < axX + 1.5 && r > axX - 1.5) || (t < axY + 1.5 && b > axY - 1.5);
  const hitsPlaced = (l, t, r, b) => placed.some(([L, T, R, B]) => l < R + 2 && r > L - 2 && t < B + 2 && b > T - 2);

  const placeLabel = (str, candidates, mustAvoidAxis = true) => {
    const [tw, th] = textMetrics(str, labelSize);
    let best = null, bestScore = -1;
    for (let i = 0; i < candidates.length; i++) {
      const [x, y] = candidates[i], l = x, t = y, r = x + tw, b = y + th;
      if (l < 2 || t < 2 || r > W - 2 || b > H - 2) continue;
      if (mustAvoidAxis && hitsAxis(l, t, r, b)) continue;
      if (hitsPlaced(l, t, r, b)) continue;
      const clr = curveClearance(l, t, r, b);
      // Prefer canonical position if it has generous clearance (>= 3 pt), else pick largest clearance
      const score = Math.min(clr, 5) * 10 - i * 0.4;
      if (clr >= 3 && i === 0) { best = [x, y, l, t, r, b]; break; }
      if (score > bestScore) { bestScore = score; best = [x, y, l, t, r, b]; }
    }
    if (!best) return;
    placed.push([best[2], best[3], best[4], best[5]]);
    lines.push(...textStrokes(str, best[0], best[1], labelSize));
  };

  // Axis name labels ('x' and 'y')
  {
    const [xw, xh] = textMetrics('x', labelSize);
    placeLabel('x', [[W - xw - 4, axY + 5], [W - xw - 4, axY - xh - 5]]);
    const [yw, yh] = textMetrics('y', labelSize);
    placeLabel('y', [[axX + 6, 4], [axX - yw - 6, 4], [axX + 6, 12]]);
  }

  // X-axis tick labels
  for (const tx of xTicks) {
    const px = toX(tx);
    if (px < 8 || px > W - 18 || Math.abs(px - axX) < 12) continue;
    const str = trigX ? formatPi(tx) : formatNum(tx), [tw, th] = textMetrics(str, labelSize);
    const below = [px - tw / 2, axY + 6], above = [px - tw / 2, axY - th - 6];
    const cands = axY > H - th - 10
      ? [above, [px + 4, axY - th - 6], [px - tw - 4, axY - th - 6]]
      : [below, above, [px + 4, axY + 6], [px - tw - 4, axY + 6], [px + 4, axY - th - 6], [px - tw - 4, axY - th - 6]];
    placeLabel(str, cands);
  }

  // Y-axis tick labels
  for (const ty of yTicks) {
    const py = toY(ty);
    if (py < 14 || py > H - 8 || Math.abs(py - axY) < 12) continue;
    const str = formatNum(ty), [tw, th] = textMetrics(str, labelSize);
    const left = [axX - tw - 6, py - th / 2], right = [axX + 6, py - th / 2];
    const cands = axX < tw + 10
      ? [right, [axX + 6, py - th - 3], [axX + 6, py + 3]]
      : [left, right, [axX - tw - 6, py - th - 3], [axX - tw - 6, py + 3], [axX + 6, py - th - 3], [axX + 6, py + 3]];
    placeLabel(str, cands);
  }

  return lines;
}

/* Public plot() and cooperative plotSteps() generator */
export function* plotSteps(formulas, { x = null, y = null, width = 360, height = null, equal = null } = {}) {
  const list = (formulas ?? []).map((f, idx) => (typeof f === 'string' ? (f.trim() ? { idx, p: parse(f) } : null) : f ? { idx, p: f } : null)).filter(Boolean);
  const parsed = list.map(e => e.p);
  const eq = equal ?? parsed.some(f => f.kind === 'implicit' || f.kind === 'r' || f.kind === 'param' || (f.kind === 'point' && parsed.every(g => g.kind === 'point')));
  const H = height ?? Math.round(width * 0.72);
  const ranges = autoRanges(parsed, x, y, width, H, eq);
  const [x0, x1] = ranges.x, [y0, y1] = ranges.y;
  const curveLines = [];

  for (const { idx, p } of list) {
    if (p.kind === 'point') {
      if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1) {
        curveLines.push({ kind: 'dot', of: idx, pts: [[(p.x - x0) / (x1 - x0) * width, (y1 - p.y) / (y1 - y0) * H]] });
      }
    } else if (p.kind === 'y') {
      for (const pts of sampleExplicit(p.prog, x0, x1, y0, y1, width, H, false)) curveLines.push({ kind: 'curve', of: idx, pts });
    } else if (p.kind === 'x') {
      for (const pts of sampleExplicit(p.prog, y0, y1, x0, x1, width, H, true)) curveLines.push({ kind: 'curve', of: idx, pts });
    } else if (p.kind === 'r') {
      for (const pts of sampleParametric(wayOf(p), x0, x1, y0, y1, width, H, turnsOf(p))) curveLines.push({ kind: 'curve', of: idx, pts });
    } else if (p.kind === 'param') {
      for (const pts of sampleParametric(wayOf(p), x0, x1, y0, y1, width, H, turnsOf(p))) curveLines.push({ kind: 'curve', of: idx, pts });
    } else if (p.kind === 'implicit') {
      const polylines = yield* sampleImplicitSteps(p.prog, x0, x1, y0, y1, width, H);
      for (const pts of polylines) curveLines.push({ kind: 'curve', of: idx, pts });
    }
    yield;
  }

  const frameLines = buildFrame(ranges.x, ranges.y, width, H, ranges.trigX, curveLines);
  return { width, height: H, x: ranges.x, y: ranges.y, lines: [...frameLines, ...curveLines] };
}

export function plot(formulas, opts = {}) {
  const gen = plotSteps(formulas, opts);
  for (;;) { const step = gen.next(); if (step.done) return step.value; }
}
