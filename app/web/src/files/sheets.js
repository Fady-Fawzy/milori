import { unzip, kid, kids, attr, num, all } from './zip.js';
import { family, textOf } from './letters.js';
import { Lab } from './lab.js';
import { Theme, mul } from './shapes.js';
import { chartItems } from './charts.js';

const MARGIN = 28, HEAD = 20, LIMIT = 400, MIN_SCALE = 0.55;
const MAX_ROW = 1048576, MAX_COL = 16384;
const BLACK = '#000000', WHITE = '#ffffff', GREY = '#777777';
const GRID = '#d9d9d9', DAY = 86400000;
const RTL = /(?=\p{L})[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/u;
const DEFAULT_FONT = {
  style: 'normal 400', family: family('Calibri'), size: 11, color: BLACK,
  underline: '', strike: false
};

const PAPERS = {
  1: [612, 792], 2: [612, 792], 3: [792, 1224], 4: [1224, 792],
  5: [612, 1008], 6: [396, 612], 7: [522, 756], 8: [841.89, 1190.55],
  9: [595.28, 841.89], 10: [595.28, 841.89], 11: [419.53, 595.28],
  12: [728.5, 1031.81], 13: [515.91, 728.5], 14: [612, 936],
  15: [609.45, 779.53], 16: [720, 1008], 17: [792, 1224],
  18: [612, 792], 19: [279, 639], 20: [297, 684], 21: [324, 747],
  22: [342, 792], 23: [360, 828], 24: [1224, 1584], 25: [1584, 2448],
  26: [2448, 3168], 27: [311.81, 623.62], 28: [459.21, 649.13],
  29: [918.43, 1298.27], 30: [649.13, 918.43], 31: [323.15, 459.21],
  32: [323.15, 649.13], 33: [708.66, 1000.63], 34: [498.9, 708.66],
  35: [354.33, 498.9], 36: [311.81, 651.97], 37: [279, 540],
  38: [261, 468], 39: [266.4, 477], 40: [612, 864], 41: [612, 936],
  42: [609.45, 935.43], 43: [283.46, 419.53], 44: [648, 792],
  45: [720, 792], 46: [1080, 792], 47: [623.62, 623.62],
  50: [684, 864], 51: [684, 1080], 52: [841.89, 1296],
  53: [668.98, 912.76], 54: [612, 792], 55: [595.28, 841.89],
  56: [684, 864], 57: [643.46, 1009.13], 58: [864.57, 1380.47],
  59: [612, 913.68], 60: [595.28, 935.43], 61: [419.53, 595.28],
  62: [515.91, 728.5], 63: [912.76, 1261.42], 64: [493.23, 666.14],
  65: [569.76, 782.36], 66: [1190.55, 1683.78], 67: [841.89, 1190.55],
  68: [912.76, 1261.42], 69: [566.93, 419.53], 70: [297.64, 419.53]
};

const PALETTE = (
  '000000 ffffff ff0000 00ff00 0000ff ffff00 ff00ff 00ffff ' +
  '000000 ffffff ff0000 00ff00 0000ff ffff00 ff00ff 00ffff ' +
  '800000 008000 000080 808000 800080 008080 c0c0c0 808080 ' +
  '9999ff 993366 ffffcc ccffff 660066 ff8080 0066cc ccccff ' +
  '000080 ff00ff ffff00 00ffff 800080 800000 008080 0000ff ' +
  '00ccff ccffff ccffcc ffff99 99ccff ff99cc cc99ff ffcc99 ' +
  '3366ff 33cccc 99cc00 ffcc00 ff9900 ff6600 666699 969696 ' +
  '003366 339966 003300 333300 993300 993366 333399 333333'
).split(' ').map(s => '#' + s);

const THEME = [
  '#ffffff', '#000000', '#eeece1', '#1f497d', '#4f81bd', '#c0504d',
  '#9bbb59', '#8064a2', '#4bacc6', '#f79646', '#0000ff', '#800080'
];

const COLORS = {
  black: BLACK, blue: '#0000ff', cyan: '#00ffff', green: '#008000',
  magenta: '#ff00ff', red: '#ff0000', white: WHITE, yellow: '#ffff00'
};

// A date that was simply typed in is shown in the order of the computer it is opened on. Which one that is cannot be asked here, and 3/4 can be read in two ways.
const DATE = 'd mmm yyyy';
const FORMATS = {
  0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00',
  5: '"$"#,##0;("$"#,##0)', 6: '"$"#,##0;[Red]("$"#,##0)',
  7: '"$"#,##0.00;("$"#,##0.00)', 8: '"$"#,##0.00;[Red]("$"#,##0.00)',
  9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 13: '# ??/??',
  14: DATE, 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy',
  18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss',
  22: `${DATE} h:mm`, 27: 'yyyy/m/d', 28: 'yyyy/m/d', 29: 'yyyy/m/d',
  30: 'm/d/yy', 31: 'yyyy/m/d', 32: 'h:mm', 33: 'h:mm:ss',
  34: 'yyyy/m', 35: 'm/d', 36: 'yyyy/m/d',
  37: '#,##0;(#,##0)', 38: '#,##0;[Red](#,##0)',
  39: '#,##0.00;(#,##0.00)', 40: '#,##0.00;[Red](#,##0.00)',
  41: '#,##0;(#,##0);"-";@', 42: '"$"#,##0;("$"#,##0);"$"-;@',
  43: '#,##0.00;(#,##0.00);"-";@',
  44: '"$"#,##0.00;("$"#,##0.00);"$"-;@',
  45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mm:ss.0', 48: '##0.0E+0', 49: '@',
  50: 'yyyy/m/d', 51: 'yyyy/m/d', 52: 'yyyy/m', 53: 'm/d',
  54: 'yyyy/m', 55: 'yyyy/m', 56: 'yyyy/m', 57: 'yyyy/m', 58: 'm/d'
};

const MONTHS = 'January February March April May June July August September October November December'.split(' ');
const DAYS = 'Sunday Monday Tuesday Wednesday Thursday Friday Saturday'.split(' ');

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const round = v => Math.round(v * 1000) / 1000;
const pad = (v, n) => String(v).padStart(n, '0');
const val = e => attr(e, 'val');
const on = (e, key, fallback = false) => {
  const s = attr(e, key);
  return s == null ? fallback : !/^(?:0|false|off|no)$/i.test(s);
};
const enabled = e => !!e && on(e, 'val', true);
const rect = (x, y, w, h) => `${round(x)} ${round(y)} ${round(w)} ${round(h)} re`;
const line = (x, y, a, b) => `${round(x)} ${round(y)} m ${round(a)} ${round(b)} l`;
const colWidth = n => n > 0 ? (n * 7 + 5) * 0.75 : 0;

// 1.005 with two places is 1.01 in Excel, though the number kept for it is a hair less.
const precise = new Map();
function fixed(value, places) {
  if (!precise.has(places)) precise.set(places, new Intl.NumberFormat('en', { useGrouping: false, minimumFractionDigits: places, maximumFractionDigits: places }));
  return precise.get(places).format(value);
}

function clock(progress) {
  let last = performance.now(), reported = -1;
  return {
    due: () => performance.now() - last >= 24,
    async rest() {
      await new Promise(r => setTimeout(r));
      last = performance.now();
    },
    report(n) {
      n = clamp(n, 0, 1);
      if (n > reported && (n - reported >= 0.005 || n === 1)) {
        reported = n;
        progress?.(n);
      }
    }
  };
}

function address(s) {
  const m = /^\$?([a-z]{1,3})\$?(\d+)$/i.exec(s || '');
  if (!m) return null;
  let c = 0;
  for (const ch of m[1].toUpperCase()) c = c * 26 + ch.charCodeAt(0) - 64;
  const r = Number(m[2]);
  return c > 0 && c <= MAX_COL && r > 0 && r <= MAX_ROW ? { c, r } : null;
}

function range(s) {
  const [a, b = a] = (s || '').trim().split(':');
  const p = address(a), q = address(b);
  if (!p || !q) return null;
  return {
    c1: Math.min(p.c, q.c), c2: Math.max(p.c, q.c),
    r1: Math.min(p.r, q.r), r2: Math.max(p.r, q.r)
  };
}

function intersect(a, b) {
  if (!a || !b) return null;
  const c1 = Math.max(a.c1, b.c1), c2 = Math.min(a.c2, b.c2);
  const r1 = Math.max(a.r1, b.r1), r2 = Math.min(a.r2, b.r2);
  return c1 <= c2 && r1 <= r2 ? { c1, c2, r1, r2 } : null;
}

function extend(a, b) {
  if (!a) return { ...b };
  a.c1 = Math.min(a.c1, b.c1);
  a.c2 = Math.max(a.c2, b.c2);
  a.r1 = Math.min(a.r1, b.r1);
  a.r2 = Math.max(a.r2, b.r2);
  return a;
}

function splitOutside(s, separator, quote) {
  const out = [];
  let start = 0, quoted = false, bracket = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === quote) {
      if (quoted && s[i + 1] === quote) i++;
      else quoted = !quoted;
    } else if (!quoted) {
      if (ch === '\\' || (quote === '"' && (ch === '_' || ch === '*'))) i++;
      else if (ch === '[') bracket++;
      else if (ch === ']') bracket = Math.max(0, bracket - 1);
      else if (ch === separator && !bracket) {
        out.push(s.slice(start, i));
        start = i + 1;
      }
    }
  }
  out.push(s.slice(start));
  return out;
}

function printNames(book, sheets) {
  const names = sheets.map(() => ({ areas: [], title: null }));
  for (const e of kids(kid(book, 'definedNames'), 'definedName')) {
    const key = (attr(e, 'name') || '').toLowerCase();
    if (key !== '_xlnm.print_area' && key !== '_xlnm.print_titles') continue;
    const local = num(e, 'localSheetId', -1);
    for (let ref of splitOutside(e.textContent.replace(/^=/, ''), ',', '\'')) {
      ref = ref.trim();
      const cut = ref.lastIndexOf('!');
      let index = local;
      if (cut >= 0) {
        const name = ref.slice(0, cut).replace(/^'|'$/g, '').replace(/''/g, '\'');
        index = sheets.findIndex(s => (attr(s, 'name') || '').toLowerCase() === name.toLowerCase());
        ref = ref.slice(cut + 1);
      }
      if (!names[index]) continue;
      const rows = /^\$?(\d+):\$?(\d+)$/.exec(ref);
      const cols = /^\$?([a-z]+):\$?([a-z]+)$/i.exec(ref);
      let box = range(ref);
      if (rows) box = range(`A${rows[1]}:XFD${rows[2]}`);
      if (cols) box = range(`${cols[1]}1:${cols[2]}${MAX_ROW}`);
      if (!box) continue;
      if (key === '_xlnm.print_area') names[index].areas.push(box);
      else if (!cols) names[index].title = box.r1;
    }
  }
  return names;
}

function rgb(s) {
  return /^(?:[0-9a-f]{2})?[0-9a-f]{6}$/i.test(s || '') ? '#' + s.slice(-6).toLowerCase() : null;
}

// Excel applies tint to lightness, leaving hue and saturation alone.
function tint(color, t) {
  if (!t || !color) return color;
  const v = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16) / 255);
  const lo = Math.min(...v), hi = Math.max(...v), l = (lo + hi) / 2;
  const next = clamp(t < 0 ? l * (1 + t) : l + (1 - l) * t, 0, 1);
  const ratio = l === 0 || l === 1 ? 0 : Math.min(next, 1 - next) / Math.min(l, 1 - l);
  return '#' + v.map(x => Math.round(clamp(next + (x - l) * ratio, 0, 1) * 255)
    .toString(16).padStart(2, '0')).join('');
}

function colors(styles, theme) {
  const palette = PALETTE.slice(), scheme = THEME.slice();
  const names = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3',
    'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'];
  const root = kid(theme, 'themeElements', 'clrScheme');
  names.forEach((name, i) => {
    const e = kid(root, name)?.firstElementChild;
    scheme[i] = rgb(attr(e, 'lastClr')) || rgb(val(e)) || scheme[i];
  });
  kids(kid(styles, 'colors', 'indexedColors'), 'rgbColor').forEach((e, i) => {
    palette[i] = rgb(attr(e, 'rgb')) || palette[i];
  });
  function color(e, fallback = null) {
    if (!e || on(e, 'auto')) return fallback;
    let c = rgb(attr(e, 'rgb'));
    if (!c && attr(e, 'theme') != null) c = scheme[num(e, 'theme')];
    if (!c && attr(e, 'indexed') != null) {
      const i = num(e, 'indexed');
      c = i === 64 ? BLACK : i === 65 ? WHITE : palette[i];
    }
    return tint(c || fallback, clamp(num(e, 'tint'), -1, 1));
  }
  return { color, palette };
}

function readFont(e, color, base = DEFAULT_FONT) {
  if (!e) return base;
  const b = kid(e, 'b'), i = kid(e, 'i'), u = kid(e, 'u'), strike = kid(e, 'strike');
  const bold = b ? enabled(b) : base.style.endsWith('700');
  const italic = i ? enabled(i) : base.style.startsWith('italic');
  const name = val(kid(e, 'name')) || val(kid(e, 'rFont'));
  return {
    style: `${italic ? 'italic' : 'normal'} ${bold ? 700 : 400}`,
    family: name ? family(name) : base.family,
    size: clamp(num(kid(e, 'sz'), 'val', base.size), 1, 409),
    color: color(kid(e, 'color'), base.color),
    underline: u ? (val(u) === 'none' ? '' : val(u) || 'single') : base.underline,
    strike: strike ? enabled(strike) : base.strike
  };
}

const EDGES = {
  hair: [0.25], thin: [0.6], medium: [1.3], thick: [2.1], double: [0.6],
  dotted: [0.6, [0.7, 1.4]], dashed: [0.6, [3, 2]],
  mediumDashed: [1.3, [4, 2]], dashDot: [0.6, [3, 1.5, 0.7, 1.5]],
  mediumDashDot: [1.3, [4, 2, 1, 2]], dashDotDot: [0.6, [3, 1, 0.7, 1, 0.7, 1]],
  mediumDashDotDot: [1.3, [4, 2, 1, 2, 1, 2]], slantDashDot: [1.3, [4, 2, 1, 2]]
};

function readBorder(e, color) {
  const out = {};
  for (const side of ['left', 'right', 'top', 'bottom', 'start', 'end', 'diagonal']) {
    const edge = kid(e, side), kind = attr(edge, 'style');
    if (!kind || kind === 'none') continue;
    const [wide, dash] = EDGES[kind] || EDGES.thin;
    out[side] = { wide, dash, double: kind === 'double', color: color(kid(edge, 'color'), BLACK) };
  }
  out.up = on(e, 'diagonalUp');
  out.down = on(e, 'diagonalDown');
  return out;
}

function readFill(e, color) {
  const p = kid(e, 'patternFill'), kind = attr(p, 'patternType');
  if (kind === 'none') return null;
  if (p) {
    const fg = color(kid(p, 'fgColor')), bg = color(kid(p, 'bgColor'));
    return kind === 'solid' ? fg || bg : bg || fg;
  }
  const stop = kid(e, 'gradientFill', 'stop');
  return color(kid(stop, 'color'));
}

async function readStyles(root, theme, timer) {
  const { color, palette } = colors(root, theme);
  const fonts = [], fills = [], borders = [], formats = new Map(), styles = [];
  for (const e of kid(root, 'fonts')?.children || []) {
    fonts.push(readFont(e, color));
    if (timer.due()) await timer.rest();
  }
  for (const e of kid(root, 'fills')?.children || []) {
    fills.push(readFill(e, color));
    if (timer.due()) await timer.rest();
  }
  for (const e of kid(root, 'borders')?.children || []) {
    borders.push(readBorder(e, color));
    if (timer.due()) await timer.rest();
  }
  for (const e of kid(root, 'numFmts')?.children || []) {
    formats.set(num(e, 'numFmtId'), attr(e, 'formatCode') || 'General');
    if (timer.due()) await timer.rest();
  }
  const bases = kids(kid(root, 'cellStyleXfs'), 'xf');
  function read(e) {
    const base = bases[num(e, 'xfId', -1)];
    const id = (key, apply) => attr(e, apply) === '0' && base
      ? num(base, key) : num(e, key, num(base, key));
    const fmt = id('numFmtId', 'applyNumberFormat');
    const a = (on(e, 'applyAlignment', true) && kid(e, 'alignment')) || kid(base, 'alignment');
    return {
      font: fonts[id('fontId', 'applyFont')] || fonts[0] || DEFAULT_FONT,
      fill: fills[id('fillId', 'applyFill')] || null,
      border: borders[id('borderId', 'applyBorder')] || {},
      format: formats.get(fmt) ?? FORMATS[fmt] ?? 'General',
      horizontal: attr(a, 'horizontal') || 'general',
      vertical: attr(a, 'vertical') || 'bottom',
      wrap: on(a, 'wrapText'), shrink: on(a, 'shrinkToFit'),
      indent: clamp(num(a, 'indent'), 0, 250), direction: num(a, 'readingOrder')
    };
  }
  for (const e of kid(root, 'cellXfs')?.children || []) {
    styles.push(read(e));
    if (timer.due()) await timer.rest();
  }
  if (!styles.length) styles.push(read(null));
  return { styles, palette, color };
}

function stringValue(e) {
  if (!e) return '';
  let s = '';
  for (const c of e.children) {
    if (c.localName === 't') s += c.textContent;
    else if (c.localName === 'r') s += kid(c, 't')?.textContent || '';
  }
  return s.replace(/_x([0-9a-f]{4})_/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\r\n?/g, '\n');
}

async function sharedStrings(root, timer) {
  const strings = [];
  for (const e of root?.children || []) {
    if (e.localName === 'si') strings.push(stringValue(e));
    if (timer.due()) await timer.rest();
  }
  return strings;
}

// Keep quoted text separate so its letters cannot turn a number into a date.
function tokens(code, palette) {
  const parts = [];
  let color = null, condition = null;
  const literal = s => {
    if (!s) return;
    const last = parts[parts.length - 1];
    if (last?.kind === 'literal') last.s += s;
    else parts.push({ kind: 'literal', s });
  };
  for (let i = 0; i < code.length;) {
    const ch = code[i++];
    if (ch === '"') {
      let s = '';
      while (i < code.length) {
        const c = code[i++];
        if (c !== '"') s += c;
        else if (code[i] === '"') {
          s += '"';
          i++;
        } else break;
      }
      literal(s);
    } else if (ch === '\\') literal(code[i++] || '');
    else if (ch === '_' || ch === '*') {
      if (ch === '_') literal(' ');
      i++;
    } else if (ch === '[') {
      const end = code.indexOf(']', i);
      if (end < 0) {
        literal(ch);
        continue;
      }
      const s = code.slice(i, end), lower = s.toLowerCase();
      i = end + 1;
      const test = /^(<=|>=|<>|=|<|>)([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)$/i.exec(s);
      const indexed = /^color\s*(\d+)$/i.exec(s);
      if (/^(?:h+|m+|s+)$/i.test(s)) parts.push({ kind: 'elapsed', s: lower });
      else if (Object.hasOwn(COLORS, lower)) color = COLORS[lower];
      else if (indexed) color = palette[Number(indexed[1]) + 7] || null;
      else if (test) condition = [test[1], Number(test[2])];
      else if (s.startsWith('$')) literal(s.slice(1).split('-')[0]);
    } else {
      const tail = code.slice(i - 1);
      const match = /^(AM\/PM|A\/P|General|E[+-]0+|y+|m+|d+|h+|s+)/i.exec(tail);
      if (match) {
        const s = match[0];
        i += s.length - 1;
        const kind = /^general$/i.test(s) ? 'general' : /^e[+-]/i.test(s) ? 'exponent'
          : /^a/i.test(s) ? 'ampm' : 'date';
        parts.push({ kind, s });
      } else if ('0#?.,%@/'.includes(ch)) parts.push({ kind: ch, s: ch });
      else literal(ch);
    }
  }
  return { parts, color, condition };
}

function satisfies(n, condition) {
  if (!condition) return true;
  const [op, v] = condition;
  switch (op) {
    case '<': return n < v;
    case '>': return n > v;
    case '<=': return n <= v;
    case '>=': return n >= v;
    case '<>': return n !== v;
    default: return n === v;
  }
}

function general(n) {
  if (!n) return '0';
  const rounded = Number(n.toPrecision(11)), a = Math.abs(rounded);
  if (a >= 1e11 || a < 1e-9) {
    const [mantissa, exponent] = rounded.toExponential(10).split('e');
    const exp = Number(exponent);
    return `${Number(mantissa)}E${exp < 0 ? '-' : '+'}${pad(Math.abs(exp), 2)}`;
  }
  return String(rounded);
}

function dateText(n, parts, date1904) {
  if (n < 0 || n > 2958466) return '#####';
  const time = parts.some(p => p.kind === 'ampm' || p.kind === 'elapsed' ||
    (p.kind === 'date' && /^[hs]/i.test(p.s)));
  const ampm = parts.some(p => p.kind === 'ampm');
  let decimals = 0, hasSeconds = false;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if ((p.kind === 'date' || p.kind === 'elapsed') && /^s/i.test(p.s)) {
      hasSeconds = true;
      if (parts[i + 1]?.kind === '.') {
        for (let j = i + 2; parts[j]?.kind === '0'; j++) decimals++;
      }
    }
  }
  // Without seconds in the format they are cut off, and not rounded up to the next minute or the next day.
  const quantum = 1000 / 10 ** (hasSeconds ? Math.min(decimals, 3) : 0), exact = Math.round(n * DAY / quantum) * quantum;
  const total = !time ? Math.floor(n) * DAY : hasSeconds ? exact : Math.floor(exact / 60000) * 60000;
  const serial = Math.floor(total / DAY), ms = total - serial * DAY;
  const fake = !date1904 && serial === 60;
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 31);
  const date = new Date(epoch + (serial - (!date1904 && serial >= 60 ? 1 : 0)) * DAY);
  if (!Number.isFinite(date.getTime())) return '#####';
  const year = date.getUTCFullYear(), month = date.getUTCMonth() + 1;
  const day = fake ? 29 : !date1904 && serial === 0 ? 0 : date.getUTCDate();
  const weekday = !date1904 && serial <= 60 ? (serial + 6) % 7 : date.getUTCDay();
  const hours = Math.floor(ms / 3600000), minutes = Math.floor(ms / 60000) % 60;
  const seconds = Math.floor(ms / 1000) % 60;
  function near(i, step) {
    for (let j = i + step; j >= 0 && j < parts.length; j += step) {
      const p = parts[j];
      if (p.kind === 'date' || p.kind === 'elapsed') return p.s[0].toLowerCase();
    }
    return '';
  }
  let out = '';
  for (let i = 0; i < parts.length; i++) {
    const { kind, s } = parts[i], len = s.length, key = s[0].toLowerCase();
    if (kind === 'ampm') {
      const label = hours < 12 ? 'AM' : 'PM';
      const t = len === 3 ? label[0] : label;
      out += s[0] === 'a' ? t.toLowerCase() : t;
    } else if (kind === 'elapsed') {
      const unit = key === 'h' ? 3600000 : key === 'm' ? 60000 : 1000;
      out += pad(Math.floor(total / unit), len);
    } else if (kind === 'date') {
      if (key === 'y') out += len <= 2 ? pad(year % 100, 2) : pad(year, len);
      else if (key === 'd') {
        out += len <= 2 ? pad(day, len) : len === 3 ? DAYS[weekday].slice(0, 3) : DAYS[weekday];
      } else if (key === 'm') {
        if (len <= 2 && (near(i, -1) === 'h' || near(i, 1) === 's')) out += pad(minutes, len);
        else if (len <= 2) out += pad(month, len);
        else {
          const name = MONTHS[month - 1];
          out += len === 3 ? name.slice(0, 3) : len === 5 ? name[0] : name;
        }
      } else if (key === 'h') out += pad(ampm ? hours % 12 || 12 : hours, len);
      else if (key === 's') out += pad(seconds, len);
    } else if (kind === '.' && parts[i + 1]?.kind === '0' && decimals) {
      let count = 0;
      while (parts[i + 1]?.kind === '0') {
        i++;
        count++;
      }
      out += '.' + pad(ms % 1000, 3).padEnd(count, '0').slice(0, count);
    } else out += s;
  }
  return out;
}

const digit = p => p && (p.kind === '0' || p.kind === '#' || p.kind === '?');

function numericText(n, parts) {
  const first = parts.findIndex(digit);
  if (first < 0) return parts.map(p => p.kind === 'general' || p.kind === '@' ? general(n) : p.s).join('');
  let last = first;
  for (let i = first + 1; i < parts.length; i++) {
    if (digit(parts[i]) || parts[i].kind === 'exponent') last = i;
  }
  const percent = parts.filter(p => p.kind === '%').length;
  let value = n * 100 ** percent;
  while (parts[last + 1]?.kind === ',') {
    value /= 1000;
    last++;
  }
  const prefix = parts.slice(0, first).map(p => p.s).join('');
  const suffix = parts.slice(last + 1).map(p => p.s).join('');
  const body = parts.slice(first, last + 1);
  if (!Number.isFinite(value)) return '#####';
  if (body.some(p => p.kind === '/')) {
    return prefix + String(Number(value.toFixed(6))) + suffix;
  }
  const exp = body.find(p => p.kind === 'exponent');
  const point = body.findIndex(p => p.kind === '.');
  const ints = body.slice(0, point < 0 ? body.length : point);
  const frac = point < 0 ? [] : body.slice(point + 1).filter(digit);
  const places = Math.min(frac.length, 100);
  const minInt = ints.filter(p => p.kind === '0').length;
  const group = ints.some(p => p.kind === ',');
  let exponent = '';
  if (exp) {
    const width = Math.max(1, ints.filter(digit).length);
    let power = value ? Math.floor(Math.log10(value)) : 0;
    if (width > 1) power = Math.floor(power / width) * width;
    value = value ? Number(`${value.toExponential().split('e')[0]}e${Math.floor(Math.log10(value)) - power}`) : 0;
    if (Number(fixed(value, places)) >= 10 ** width) {
      value /= 10 ** width;
      power += width;
    }
    exponent = 'E' + (power < 0 ? '-' : exp.s[1] === '+' ? '+' : '') + pad(Math.abs(power), exp.s.length - 2);
  }
  if (value >= 1e21) return prefix + general(value) + exponent + suffix;
  let [whole, fraction = ''] = fixed(value, places).split('.');
  whole = whole.padStart(minInt, '0');
  if (!minInt && whole === '0') whole = '';
  if (group) whole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  let end = fraction.length;
  while (end && fraction[end - 1] === '0' && frac[end - 1]?.kind !== '0') end--;
  fraction = fraction.slice(0, end);
  const space = frac.slice(end).filter(p => p.kind === '?').length;
  let rendered = whole + (fraction || space ? '.' + fraction + ' '.repeat(space) : '');
  // Preserve separators in masks such as phone numbers and product codes.
  if (!exp && point < 0 && !group && body.some(p => p.kind === 'literal')) {
    let index = whole.length, s = '';
    for (let i = body.length - 1; i >= 0; i--) {
      const p = body[i];
      if (digit(p)) s = (index > 0 ? whole[--index] : p.kind === '0' ? '0' : p.kind === '?' ? ' ' : '') + s;
      else if (p.kind === 'literal') s = p.s + s;
    }
    rendered = whole.slice(0, index) + s;
  }
  return prefix + rendered + exponent + suffix;
}

export function formatter(date1904, palette) {
  const cache = new Map();
  return (value, code, number) => {
    if (!cache.has(code)) {
      cache.set(code, splitOutside(code, ';', '"').slice(0, 4).map(s => tokens(s, palette)));
    }
    const sections = cache.get(code);
    if (!number) {
      const section = sections[3] || (sections.length === 1 && sections[0].parts.some(p => p.kind === '@')
        ? sections[0] : null);
      if (!section) return { text: String(value), color: null };
      return {
        text: section.parts.map(p => p.kind === '@' || p.kind === 'general' ? String(value) : p.s).join(''),
        color: section.color
      };
    }
    const n = value;
    let index = n < 0 && sections.length >= 2 ? 1 : n === 0 && sections.length >= 3 ? 2 : 0;
    const conditional = sections.slice(0, 3).some(s => s.condition);
    if (conditional) {
      index = sections.slice(0, 3).findIndex(s => satisfies(n, s.condition));
      if (index < 0) return { text: '#####', color: null };
    }
    const { parts, color } = sections[index];
    if (!parts.length) return { text: '', color };
    if (parts.some(p => p.kind === 'date' || p.kind === 'elapsed' || p.kind === 'ampm')) {
      return { text: dateText(n, parts, date1904), color };
    }
    const sign = n < 0 && (sections.length === 1 || conditional && index !== 1) ? '-' : ''; // the second one is most often for what is below nothing, and says so itself
    return { text: sign + numericText(Math.abs(n), parts), color };
  };
}

function cellValue(e, strings, style, format) {
  const type = attr(e, 't') || 'n', raw = kid(e, 'v')?.textContent;
  let value, number = false, centered = false;
  if (type === 'inlineStr') value = stringValue(kid(e, 'is'));
  else if (raw == null || raw === '') { // a program that cannot reckon keeps the sum but not what comes out: the sum itself is shown
    const sum = !attr(e, 't') && kid(e, 'f')?.textContent; return sum ? { text: '=' + sum, color: GREY, number: false, centered: false } : null;
  }
  else if (type === 's') value = strings[Number(raw)] ?? '';
  else if (type === 'b') {
    value = raw === '1' || raw === 'true' ? 'TRUE' : 'FALSE';
    centered = true;
  } else if (type === 'e') {
    value = raw;
    centered = true;
  } else if (type === 'str') value = raw;
  else if (type === 'd') {
    const iso = raw.trim(), ms = Date.parse(/T/i.test(iso) && !/(Z|[+-]\d\d:?\d\d)$/i.test(iso) ? iso + 'Z' : iso); // the time on the sheet, wherever this computer is
    if (Number.isFinite(ms)) {
      value = ms;
      return { iso: true, value, number: true, centered: false, text: raw, color: null };
    }
    value = raw;
  } else {
    value = Number(raw);
    number = Number.isFinite(value);
    if (!number) value = raw;
  }
  if (value === '') return null;
  const result = centered ? { text: value, color: null } : format(value, style.format, number);
  return { ...result, number, centered, ...(number && style.format === 'General' && { plain: value }), ...(number && style.format.startsWith(DATE) && { short: format(value, style.format.replace(DATE, 'd/m/yy'), true).text }) };
}

// Sparse runs keep a distant cell from allocating a million row objects.
function axis(defaultSize, changes, max) {
  const runs = [];
  let next = 1, offset = 0;
  function add(first, last, size) {
    if (last < first) return;
    runs.push({ first, last, size, offset });
    offset += (last - first + 1) * size;
  }
  const sorted = [...changes.keys()].sort((a, b) => a - b);
  for (const i of sorted) {
    if (i < 1 || i > max) continue;
    add(next, i - 1, defaultSize);
    add(i, i, changes.get(i));
    next = i + 1;
  }
  add(next, max, defaultSize);
  function find(i) {
    let lo = 0, hi = runs.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (runs[mid].last < i) lo = mid + 1;
      else hi = mid;
    }
    return runs[lo];
  }
  function pos(i) {
    if (i <= 1) return 0;
    if (i > max) return offset;
    const run = find(i);
    return run.offset + (i - run.first) * run.size;
  }
  function visible(i, end) {
    while (i <= end && i <= max) {
      const run = find(i);
      if (run.size > 0) return i;
      i = run.last + 1;
    }
    return end + 1;
  }
  function indexAt(x) {
    let lo = 1, hi = max;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pos(mid + 1) <= x) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  return { pos, visible, indexAt, size: i => i > 0 && i <= max ? find(i).size : 0 };
}

function paper(root) {
  const setup = kid(root, 'pageSetup');
  let [w, h] = PAPERS[num(setup, 'paperSize', 9)] || PAPERS[9];
  function length(s, fallback) {
    const m = /^(\d+(?:\.\d+)?)\s*(mm|cm|in|pt|px)?$/i.exec(s || '');
    if (!m) return fallback;
    const unit = (m[2] || 'pt').toLowerCase();
    const size = Number(m[1]) * ({ mm: 72 / 25.4, cm: 72 / 2.54, in: 72, pt: 1, px: 0.75 })[unit];
    return size >= 100 && size <= 14400 ? size : fallback;
  }
  w = length(attr(setup, 'paperWidth'), w);
  h = length(attr(setup, 'paperHeight'), h);
  const orientation = attr(setup, 'orientation');
  if ((orientation === 'landscape' && w < h) || (orientation === 'portrait' && w > h)) [w, h] = [h, w];
  return { w, h };
}

function linkURL(s) {
  if (!s || !/^(?:https?:|mailto:|tel:)/i.test(s.trim())) return null;
  try {
    const url = new URL(s.trim());
    return ['http:', 'https:', 'mailto:', 'tel:'].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

function marker(e, cols, rows) {
  const read = name => Number(kid(e, name)?.textContent) || 0;
  const c = clamp(Math.floor(read('col')) + 1, 1, MAX_COL);
  const r = clamp(Math.floor(read('row')) + 1, 1, MAX_ROW);
  return {
    c, r, x: cols.pos(c) + read('colOff') / 12700,
    y: rows.pos(r) + read('rowOff') / 12700
  };
}

// A chart that was written without its numbers gets them from the cells it points at.
async function filled(chart, values) {
  for (const ref of [...all(chart, 'numRef'), ...all(chart, 'strRef')]) {
    const kind = ref.localName === 'numRef' ? 'numCache' : 'strCache';
    if (kid(ref, kind)) continue;
    const f = kid(ref, 'f')?.textContent || '', cut = f.lastIndexOf('!'), box = range(f.slice(cut + 1));
    if (cut < 0 || !box) continue;
    const list = await values(f.slice(0, cut).replace(/^'|'$/g, '').replace(/''/g, '\''), box);
    const make = (name, value) => { const x = chart.ownerDocument.createElementNS(chart.namespaceURI, name); if (value !== undefined) x.setAttribute('val', value); return x; };
    const cache = make(kind);
    cache.append(make('ptCount', list.length));
    list.forEach((text, i) => {
      if (text == null) return;
      const pt = make('pt'), v = make('v');
      pt.setAttribute('idx', i);
      v.textContent = text;
      pt.append(v);
      cache.append(pt);
    });
    ref.append(cache);
  }
}

// What stands in a text box, line under line, wrapped to the width of the box
async function textBox(body, w, h, tools, timer) {
  const items = [], font = DEFAULT_FONT, lead = font.size * 1.25;
  let y = 3 + font.size;
  for (const p of kids(body, 'p')) {
    const text = all(p, 't').map(t => t.textContent).join(''), right = RTL.test(text);
    for (const s of await wrapText(text, Math.max(8, w - 12), font, tools.width, 200, timer)) {
      if (y > h + lead) break;
      tools.word(items, s, right ? w - 6 - tools.width(s, font) : 6, y, font);
      y += lead;
    }
  }
  return items;
}

async function drawings(zip, root, rels, cols, rows, lab, timer, art, tools) {
  const pictures = [];
  for (const drawing of kids(root, 'drawing')) {
    const rel = rels.get(attr(drawing, 'id'));
    if (!rel?.target || rel.outside) continue;
    const xml = await zip.xml(rel.target);
    if (!xml) continue;
    const refs = await zip.relations(rel.target);
    for (const anchor of xml.children) {
      if (timer.due()) await timer.rest();
      if (anchor.localName !== 'twoCellAnchor' && anchor.localName !== 'oneCellAnchor') continue;
      const e = kid(anchor, 'pic'), from = kid(anchor, 'from');
      const chart = kid(anchor, 'graphicFrame', 'graphic', 'graphicData', 'chart'), body = kid(anchor, 'sp', 'txBody');
      const words = body && all(body, 't').some(t => t.textContent.trim());
      if (!from || !e && !chart && !words) continue;
      const image = e && refs.get(attr(kid(e, 'blipFill', 'blip'), 'embed'));
      const drawn = chart && refs.get(attr(chart, 'id'));
      if (e && (!image?.target || image.outside)) continue;
      const a = marker(from, cols, rows), to = kid(anchor, 'to'), ext = kid(anchor, 'ext');
      const b = to ? marker(to, cols, rows) : {
        x: a.x + num(ext, 'cx') / 12700, y: a.y + num(ext, 'cy') / 12700
      };
      const w = b.x - a.x, h = b.y - a.y;
      if (!(w > 0 && h > 0 && Number.isFinite(w) && Number.isFinite(h))) continue;
      let what;
      if (e) {
        const blob = await zip.maybe(image.target);
        if (!blob) continue;
        what = { pic: lab.picture(image.target, blob) };
      } else if (chart) {
        const xml = drawn?.target && await zip.xml(drawn.target);
        if (!xml) continue;
        await filled(xml, art.values);
        what = { items: chartItems(xml, w, h, art.x, lab) };
      } else what = { items: await textBox(body, w, h, tools, timer) };
      pictures.push({
        ...what, x: a.x, y: a.y, w, h,
        c1: a.c, r1: a.r, c2: cols.indexAt(b.x - 0.001), r2: rows.indexAt(b.y - 0.001)
      });
    }
  }
  return pictures;
}

async function readSheet(zip, path, root, name, print, shared, table, format, date1904, lab, timer, report, art) {
  const view = kid(root, 'sheetViews', 'sheetView'), pane = kid(view, 'pane');
  const rtl = on(view, 'rightToLeft'), grid = on(view, 'showGridLines', true);
  const frozen = /^frozen/i.test(attr(pane, 'state') || '') && num(pane, 'ySplit') >= 1;
  const defaults = kid(root, 'sheetFormatPr');
  const defaultCol = colWidth(clamp(num(defaults, 'defaultColWidth', 8.43), 0, 255));
  const defaultRow = clamp(num(defaults, 'defaultRowHeight', 15), 0, 409);
  const hiddenDefault = on(defaults, 'zeroHeight');
  const widths = new Map(), heights = new Map(), colStyles = new Map(), rowStyles = new Map();
  const cells = new Map(), merges = [], links = [];
  let used = null;
  for (const group of kids(root, 'cols')) {
    for (const e of group.children) {
      const first = clamp(Math.floor(num(e, 'min', 1)), 1, MAX_COL);
      const last = clamp(Math.floor(num(e, 'max', first)), first, MAX_COL);
      const width = on(e, 'hidden') ? 0 : attr(e, 'width') == null
        ? defaultCol : colWidth(clamp(num(e, 'width'), 0, 255));
      for (let c = first; c <= last; c++) {
        widths.set(c, width);
        if (attr(e, 'style') != null) colStyles.set(c, num(e, 'style'));
        if (timer.due()) await timer.rest();
      }
    }
  }
  const cols = axis(defaultCol, widths, MAX_COL);
  const data = kid(root, 'sheetData');
  const ruler = measureTools(lab), joined = new Set();
  for (const e of kid(root, 'mergeCells')?.children || []) {
    const box = range(attr(e, 'ref'));
    if (box) joined.add(`${box.r1}/${box.c1}`);
  }
  let previous = 0, count = 0;
  for (const row of data?.children || []) {
    if (row.localName !== 'row') continue;
    const r = Math.floor(num(row, 'r', previous + 1));
    previous = r;
    if (r < 1 || r > MAX_ROW) continue;
    const height = on(row, 'hidden') ? 0 : clamp(num(row, 'ht', defaultRow), 0, 409);
    if (hiddenDefault || height !== defaultRow) heights.set(r, height);
    if (attr(row, 's') != null) rowStyles.set(r, num(row, 's'));
    const entries = new Map();
    let prior = 0;
    for (const e of row.children) {
      if (e.localName !== 'c') continue;
      const c = address(attr(e, 'r'))?.c ?? prior + 1;
      prior = c;
      if (c < 1 || c > MAX_COL) continue;
      const id = num(e, 's', rowStyles.get(r) ?? colStyles.get(c) ?? 0);
      const style = table.styles[id] || table.styles[0];
      const value = cellValue(e, shared, style, format);
      if (value?.iso) {
        let serial = (value.value - Date.UTC(date1904 ? 1904 : 1899, date1904 ? 0 : 11, date1904 ? 1 : 31)) / DAY;
        if (!date1904 && serial >= 60) serial++;
        Object.assign(value, format(serial, style.format === 'General' ? 'yyyy-mm-dd' : style.format, true));
      }
      if (value || id || attr(e, 's') != null) entries.set(c, { style, value });
      if (value && height > 0 && cols.size(c) > 0) {
        used = extend(used, { c1: c, c2: c, r1: r, r2: r });
      }
      if (timer.due()) await timer.rest();
    }
    if (entries.size) cells.set(r, entries);
    if (height > 0 && attr(row, 'ht') == null) { // not every program writes down how high a row became
      let need = height;
      for (const [c, { style, value }] of entries) {
        if (!value?.text) continue;
        const lines = style.wrap && !value.number && !joined.has(`${r}/${c}`)
          ? (await wrapText(value.text.replace(/\r\n?/g, '\n'), Math.max(4, cols.size(c) - 4.2), style.font, ruler.width, 60, timer)).length : 1;
        need = Math.max(need, lines * style.font.size * 1.18 + 2);
      }
      if (need > height) heights.set(r, Math.min(409, need));
    }
    count++;
    if (timer.due()) {
      report(0.6 * count / Math.max(1, data.childElementCount));
      await timer.rest();
    }
  }
  const rows = axis(hiddenDefault ? 0 : defaultRow, heights, MAX_ROW);
  for (const e of kid(root, 'mergeCells')?.children || []) {
    const box = range(attr(e, 'ref'));
    if (!box) continue;
    if (cols.visible(box.c1, box.c2) > box.c2 || rows.visible(box.r1, box.r2) > box.r2) continue;
    merges.push(box);
    if (cells.get(box.r1)?.get(box.c1)?.value) used = extend(used, box);
    if (timer.due()) await timer.rest();
  }
  merges.sort((a, b) => a.r1 - b.r1 || a.c1 - b.c1);
  const rels = await zip.relations(path);
  for (const e of kid(root, 'hyperlinks')?.children || []) {
    const box = range(attr(e, 'ref')), ref = rels.get(attr(e, 'id'));
    const url = linkURL(ref?.outside ? ref.target : null);
    if (box && url) links.push({ ...box, url });
    if (timer.due()) await timer.rest();
  }
  const pictures = await drawings(zip, root, rels, cols, rows, lab, timer, art, ruler);
  for (const p of pictures) used = extend(used, p);
  report(0.7);
  function get(r, c) {
    return cells.get(r)?.get(c);
  }
  function styleAt(r, c) {
    return get(r, c)?.style || table.styles[rowStyles.get(r) ?? colStyles.get(c) ?? 0] || table.styles[0];
  }
  return {
    name, ...paper(root), rtl, grid, rows, cols, used, merges, links, pictures,
    print, frozen, get, styleAt, cells
  };
}

function measureTools(lab) {
  const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
  const widths = new Map();
  let current = '';
  function width(s, font) {
    if (!s) return 0;
    const face = `${font.style} 100px ${font.family}`;
    if (face !== current) {
      ctx.font = face;
      current = face;
    }
    const key = face + '\n' + s;
    let w = widths.get(key);
    if (w == null) {
      w = ctx.measureText(s).width / 100;
      if (s.length < 256) {
        if (widths.size >= 16000) widths.clear();
        widths.set(key, w);
      }
    }
    return w * font.size;
  }
  function word(items, t, x, y, font, measured = width(t, font)) {
    if (!t) return;
    const look = lab.look({ style: font.style, family: font.family, size: font.size, color: font.color });
    items.push({ t, x, y, wide: measured, rtl: RTL.test(t), look });
    const stroke = Math.max(0.3, font.size / 17);
    function rule(at) {
      items.push({ d: line(x, at, x + measured, at), line: font.color, wide: stroke });
    }
    if (font.underline) {
      rule(y + font.size * 0.12);
      if (/double/i.test(font.underline)) rule(y + font.size * 0.23);
    }
    if (font.strike) rule(y - font.size * 0.3);
  }
  return { width, word };
}

// Break only between graphemes, including when a single word is too wide.
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

function fitPrefix(s, available, font, width, fromEnd = false) {
  if (!s || available <= 0) return '';
  if (width(s, font) <= available) return s;
  const segments = graphemes.segment(s);
  let lo = 0, hi = s.length;
  const slice = n => fromEnd ? s.slice(s.length - n) : s.slice(0, n);
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (width(slice(mid), font) <= available) lo = mid;
    else hi = mid - 1;
  }
  if (!lo) return '';
  const boundary = fromEnd ? s.length - lo : lo;
  const part = segments.containing(boundary);
  if (part && part.index !== boundary) {
    lo = fromEnd ? s.length - part.index - part.segment.length : part.index;
  }
  return slice(lo);
}

async function wrapText(text, available, font, width, maxLines, timer) {
  const lines = [];
  for (let s of text.split('\n')) {
    if (!s) lines.push('');
    while (s && lines.length < maxLines) {
      if (timer.due()) await timer.rest();
      let piece = fitPrefix(s, available, font, width);
      if (!piece) {
        lines.push('');
        break;
      }
      if (piece.length < s.length) {
        const split = Math.max(piece.lastIndexOf(' '), piece.lastIndexOf('\t'));
        if (split > 0 && !/^\s/.test(s.slice(piece.length))) piece = piece.slice(0, split);
      }
      lines.push(piece.trimEnd());
      s = s.slice(piece.length).replace(/^[ \t]+/, '');
    }
    if (lines.length >= maxLines) break;
  }
  return lines;
}

function heading(page, sheet, tools) {
  const font = { ...DEFAULT_FONT, size: 9, color: GREY };
  const text = fitPrefix(sheet.name, page.w - 2 * MARGIN, font, tools.width);
  const wide = tools.width(text, font);
  tools.word(page.items, text, sheet.rtl ? page.w - MARGIN - wide : MARGIN, MARGIN + 9, font, wide);
}

function makePage(sheet, tools) {
  const page = { w: sheet.w, h: sheet.h, items: [], links: [] };
  heading(page, sheet, tools);
  return page;
}

function notice(page, text, tools, bottom = false) {
  const font = { ...DEFAULT_FONT, size: bottom ? 9 : 11, color: GREY };
  const y = bottom ? page.h - 12 : MARGIN + HEAD + 14;
  tools.word(page.items, text, MARGIN, y, font);
}

function band(axis, first, last, limit, repeat = null) {
  const entries = [];
  let used = 0, i = axis.visible(first, last);
  function add(index, size) {
    entries.push({ i: index, at: used, size });
    used += size;
  }
  if (repeat != null && repeat !== i && axis.size(repeat) > 0 && axis.size(repeat) < limit) {
    add(repeat, axis.size(repeat));
  }
  const start = entries.length;
  while (i <= last) {
    const size = axis.size(i);
    if (used + size > limit + 0.001 && entries.length > start) break;
    const room = limit - used;
    if (room <= 0) break;
    add(i, Math.min(size, room));
    i = axis.visible(i + 1, last);
    if (used >= limit - 0.001) break;
  }
  return { entries, next: i, used, start };
}

function locate(entries, index) {
  let lo = 0, hi = entries.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (entries[mid].i < index) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function span(entries, first, last) {
  const a = locate(entries, first), b = locate(entries, last + 1) - 1;
  return a <= b && a < entries.length ? [a, b] : null;
}

function stroke(items, edge, x, y, a, b, scale) {
  if (!edge) return;
  const item = { d: line(x, y, a, b), line: edge.color, wide: edge.wide * scale, round: false };
  if (edge.dash) item.dash = edge.dash.map(v => v * scale);
  if (edge.double) {
    const dx = x === a ? 0.8 * scale : 0, dy = y === b ? 0.8 * scale : 0;
    item.d = line(x - dx, y - dy, a - dx, b - dy) + ' ' + line(x + dx, y + dy, a + dx, b + dy);
  }
  items.push(item);
}

function borders(items, border, box, scale, rtl, sides = {}) {
  const { x, y, w, h } = box;
  const left = border.left || (rtl ? border.end : border.start);
  const right = border.right || (rtl ? border.start : border.end);
  if (sides.left !== false) stroke(items, left, x, y, x, y + h, scale);
  if (sides.right !== false) stroke(items, right, x + w, y, x + w, y + h, scale);
  if (sides.top !== false) stroke(items, border.top, x, y, x + w, y, scale);
  if (sides.bottom !== false) stroke(items, border.bottom, x, y + h, x + w, y + h, scale);
  if (border.up) stroke(items, border.diagonal, x, y + h, x + w, y, scale);
  if (border.down) stroke(items, border.diagonal, x, y, x + w, y + h, scale);
}

function alignment(style, value, rtl) {
  let align = style.horizontal;
  if (align === 'general') {
    if (value.centered) align = 'center';
    else if (value.number) align = 'right';
    else if (style.direction === 2 || (!style.direction && (rtl || RTL.test(value.text)))) align = 'right';
    else align = 'left';
  }
  if (align === 'centerContinuous') return 'center';
  if (align === 'distributed' || align === 'justify') return rtl ? 'right' : 'left';
  return align;
}

async function drawText(items, value, style, box, overflow, scale, rtl, tools, timer) {
  if (!value?.text || box.w <= 0 || box.h <= 0) return;
  const { width, word } = tools;
  let font = { ...style.font, size: style.font.size * scale, color: value.color || style.font.color };
  const align = alignment(style, value, rtl);
  const inset = 2.1 * scale;
  const indent = style.indent * width('   ', font);
  const left = inset + (align === 'left' ? indent : 0);
  const right = inset + (align === 'right' ? indent : 0);
  const available = box.w - left - right;
  if (available <= 0) return;
  const wrap = style.wrap && !value.number;
  let text = value.text.replace(/\r\n?/g, '\n');
  if (value.short && text !== '#####' && available / width(text, font) < 0.7) text = value.short; // rather than nothing but marks
  if (value.number && text !== '#####' && width(text, font) > available) {
    // A number that does not fit is rounded as far as Excel rounds it, then set a little smaller; only then is it lost to marks.
    for (let digits = 10; value.plain != null && digits > 1 && width(text, font) > available; digits--) {
      if (digits < String(Math.trunc(Math.abs(value.plain))).length) break; // whole figures are never rounded away
      text = general(Number(value.plain.toPrecision(digits)));
    }
    const long = width(text, font);
    if (long > available && available / long >= 0.7) font.size *= available / long * 0.999;
  }
  if (style.shrink && !wrap) {
    let longest = 0;
    for (const s of text.split('\n')) longest = Math.max(longest, width(s, font));
    if (longest > available) font.size *= available / longest;
  }
  if (font.size < 0.1) return;
  const leading = font.size * 1.18;
  const maxLines = Math.max(1, Math.floor((box.h + font.size * 0.12) / leading));
  let lines;
  if (wrap) lines = await wrapText(text, available, font, width, maxLines, timer);
  else if (value.number && (text === '#####' || width(text, font) > available + 0.01)) {
    const hashes = Math.floor(available / Math.max(0.01, width('#', font)));
    lines = ['#'.repeat(clamp(hashes, 1, 1000))];
  } else lines = text.split('\n').slice(0, maxLines);
  if (!lines.length) return;
  let top = box.y + Math.max(0, box.h - lines.length * leading - 0.5 * scale);
  let gap = leading;
  if (style.vertical === 'top') top = box.y + 0.5 * scale;
  else if (style.vertical === 'center') top = box.y + Math.max(0, (box.h - lines.length * leading) / 2);
  else if (style.vertical === 'justify' || style.vertical === 'distributed') {
    top = box.y + 0.5 * scale;
    if (lines.length > 1) gap = Math.max(leading, (box.h - leading - scale) / (lines.length - 1));
  }
  for (let i = 0; i < lines.length; i++) {
    if (timer.due()) await timer.rest();
    let t = lines[i];
    if (!t) continue;
    let wide = width(t, font);
    if (align === 'fill' && wide > 0 && wide < available) {
      t = t.repeat(Math.min(1000, Math.floor(available / wide)));
      wide = width(t, font);
    }
    let room = available;
    if (!wrap && !style.shrink && !value.number && wide > room && overflow) {
      room += overflow(align, wide - room);
    }
    if (wide > room + 0.01) {
      t = fitPrefix(t, room, font, width, align === 'right');
      wide = width(t, font);
    }
    if (!t) continue;
    let x = box.x + left;
    if (align === 'right') x = box.x + box.w - right - wide;
    else if (align === 'center') x = box.x + (box.w - wide) / 2;
    const baseline = top + i * gap + font.size * 0.91;
    if (i && baseline > box.y + box.h + 0.1) break; // the first line is always there, however low the row
    word(items, t, x, baseline, font, wide);
  }
}

function geometry(sheet, columns, rows, scale) {
  const top = MARGIN + HEAD, left = MARGIN, right = sheet.w - MARGIN;
  const x = at => sheet.rtl ? right - at * scale : left + at * scale;
  const y = at => top + at * scale;
  function box(a, b, first, last) {
    const c = columns[a], d = columns[b], r = rows[first], s = rows[last];
    const w = (d.at + d.size - c.at) * scale;
    return {
      x: sheet.rtl ? x(c.at) - w : x(c.at), y: y(r.at),
      w, h: (s.at + s.size - r.at) * scale
    };
  }
  return { x, y, box };
}

function drawGrid(items, columns, rows, geo) {
  const lastCol = columns[columns.length - 1], lastRow = rows[rows.length - 1];
  const x1 = geo.x(0), x2 = geo.x(lastCol.at + lastCol.size);
  const y1 = geo.y(0), y2 = geo.y(lastRow.at + lastRow.size);
  const paths = [line(x2, y1, x2, y2), line(x1, y2, x2, y2)];
  for (const c of columns) paths.push(line(geo.x(c.at), y1, geo.x(c.at), y2));
  for (const r of rows) paths.push(line(x1, geo.y(r.at), x2, geo.y(r.at)));
  items.push({ d: paths.join(' '), line: GRID, wide: 0.35, round: false });
}

function pageMerges(sheet, columns, rows, start) {
  const byRow = new Map();
  const ranges = start ? [[0, 0], [start, rows.length - 1]] : [[0, rows.length - 1]];
  for (const m of sheet.merges) {
    if (m.r1 > rows[rows.length - 1].i && (!start || m.r1 > rows[0].i)) break;
    const cs = span(columns, m.c1, m.c2);
    if (!cs) continue;
    for (const [from, to] of ranges) {
      if (from > to || m.r2 < rows[from].i || m.r1 > rows[to].i) continue;
      const subset = rows.slice(from, to + 1), rs = span(subset, m.r1, m.r2);
      if (!rs) continue;
      const merge = { ...m, a: cs[0], b: cs[1], first: from + rs[0], last: from + rs[1] };
      for (let j = merge.first; j <= merge.last; j++) {
        if (!byRow.has(j)) byRow.set(j, []);
        byRow.get(j).push(merge);
      }
    }
  }
  for (const list of byRow.values()) list.sort((a, b) => a.a - b.a);
  return byRow;
}

function mergedEdges(sheet, m, columns, rows, geo, edges, scale) {
  // Some writers put the outer borders on otherwise empty cells.
  for (let j = m.first; j <= m.last; j++) {
    for (const i of m.a === m.b ? [m.a] : [m.a, m.b]) {
      const border = sheet.get(rows[j].i, columns[i].i)?.style.border;
      if (!border) continue;
      const box = geo.box(i, i, j, j);
      const first = sheet.rtl ? i === m.b : i === m.a;
      const last = sheet.rtl ? i === m.a : i === m.b;
      if (first) stroke(edges, border.left, box.x, box.y, box.x, box.y + box.h, scale);
      if (last) stroke(edges, border.right, box.x + box.w, box.y, box.x + box.w, box.y + box.h, scale);
    }
  }
  for (let i = m.a; i <= m.b; i++) {
    for (const j of m.first === m.last ? [m.first] : [m.first, m.last]) {
      const border = sheet.get(rows[j].i, columns[i].i)?.style.border;
      if (!border) continue;
      const box = geo.box(i, i, j, j);
      if (j === m.first) stroke(edges, border.top, box.x, box.y, box.x + box.w, box.y, scale);
      if (j === m.last) stroke(edges, border.bottom, box.x, box.y + box.h, box.x + box.w, box.y + box.h, scale);
    }
  }
}

function appendItems(destination, source) {
  for (const item of source) destination.push(item);
}

async function drawCells(page, sheet, cb, rb, scale, tools, timer) {
  const columns = cb.entries, rows = rb.entries;
  const geo = geometry(sheet, columns, rows, scale);
  const merges = pageMerges(sheet, columns, rows, rb.start);
  const edges = [], words = [];
  if (sheet.grid) drawGrid(page.items, columns, rows, geo);
  for (let j = 0; j < rows.length; j++) {
    const r = rows[j].i, list = merges.get(j) || [];
    const occupied = new Set();
    for (const m of list) {
      for (let k = m.a; k <= m.b; k++) occupied.add(k);
    }
    let next = 0;
    for (let i = 0; i < columns.length; i++) {
      if (timer.due()) await timer.rest();
      while (next < list.length && list[next].b < i) next++;
      const m = list[next]?.a === i ? list[next] : null;
      if (m && j !== m.first) {
        i = m.b;
        continue;
      }
      if (!m && occupied.has(i)) continue;
      const c = columns[i].i, sourceR = m ? m.r1 : r, sourceC = m ? m.c1 : c;
      const cell = sheet.get(sourceR, sourceC), style = sheet.styleAt(sourceR, sourceC);
      const box = geo.box(i, m ? m.b : i, j, m ? m.last : j);
      if (style.fill || m && sheet.grid) {
        page.items.push({ d: rect(box.x, box.y, box.w, box.h), fill: style.fill || WHITE });
        if (m && sheet.grid && !style.fill) {
          page.items.push({ d: rect(box.x, box.y, box.w, box.h), line: GRID, wide: 0.35 });
        }
      }
      borders(edges, style.border, box, scale, sheet.rtl);
      if (m) mergedEdges(sheet, m, columns, rows, geo, edges, scale);
      function overflow(align, need) {
        if (align !== 'right' && align !== 'left') return 0;
        const direction = (align === 'right' ? -1 : 1) * (sheet.rtl ? -1 : 1);
        let extra = 0;
        for (let k = i + direction; k >= 0 && k < columns.length && extra < need; k += direction) {
          const col = columns[k].i;
          if (occupied.has(k) || sheet.get(r, col)?.value) break;
          const other = sheet.styleAt(r, col);
          if (other.fill || other.border.left || other.border.right) break;
          const neighbor = geo.box(k, k, j, j);
          if (sheet.grid) {
            const x = align === 'right' ? neighbor.x + neighbor.w : neighbor.x;
            page.items.push({ d: line(x, box.y + 0.25, x, box.y + box.h - 0.25), line: WHITE, wide: 0.65 });
          }
          extra += neighbor.w;
        }
        return extra;
      }
      // Cells joined over the end of a page say what they say once
      const says = !m || columns[m.a].i === sheet.cols.visible(m.c1, m.c2) && rows[m.first].i === sheet.rows.visible(m.r1, m.r2);
      if (cell?.value && says) {
        await drawText(words, cell.value, style, box, m ? null : overflow, scale, sheet.rtl, tools, timer);
      }
      if (m) i = m.b;
    }
  }
  appendItems(page.items, edges);
  appendItems(page.items, words);
  const groups = rb.start ? [[0, 0], [rb.start, rows.length - 1]] : [[0, rows.length - 1]];
  for (const link of sheet.links) {
    const cs = span(columns, link.c1, link.c2);
    if (!cs) continue;
    for (const [a, b] of groups) {
      const rs = span(rows.slice(a, b + 1), link.r1, link.r2);
      if (!rs) continue;
      const box = geo.box(cs[0], cs[1], a + rs[0], a + rs[1]);
      page.links.push({ ...box, url: link.url });
    }
    if (timer.due()) await timer.rest();
  }
  for (const p of sheet.pictures) {
    if (timer.due()) await timer.rest();
    const x0 = sheet.cols.pos(columns[0].i), x1 = x0 + cb.used;
    if (p.x >= x1 || p.x + p.w <= x0) continue;
    for (const [a, b] of groups) {
      const y0 = sheet.rows.pos(rows[a].i);
      const y1 = y0 + rows[b].at + rows[b].size - rows[a].at;
      if (p.y >= y1 || p.y + p.h <= y0) continue;
      // One that goes over the edge is drawn on each page it touches, as on paper, and there only as far as the cells go.
      const over = p.x < x0 - 0.001 || p.y < y0 - 0.001 || p.x + p.w > x1 + 0.001 || p.y + p.h > y1 + 0.001;
      const w = p.w * scale, h = p.h * scale, wide = cb.used * scale;
      const within = over ? { within: [sheet.rtl ? geo.x(0) - wide : geo.x(0), geo.y(rows[a].at), wide, (y1 - y0) * scale] } : null;
      if (w <= 0 || h <= 0) continue;
      const x = geo.x(p.x - x0) - (sheet.rtl ? w : 0);
      const y = geo.y(rows[a].at + p.y - y0);
      if (p.items) {
        const m = [scale, 0, 0, scale, x, y];
        for (const item of p.items) page.items.push({ ...item, m: item.m ? mul(m, item.m) : m, ...within });
      } else page.items.push({ pic: p.pic, x, y, w, h, ...within });
    }
  }
}

function areasFor(sheet) {
  if (!sheet.used) return [];
  if (!sheet.print.areas.length) return [sheet.used];
  const result = [];
  for (const area of sheet.print.areas) {
    const overlap = intersect(area, sheet.used);
    if (!overlap) continue;
    // Explicit print areas can include blank space before the first value.
    const box = { ...area, c2: overlap.c2, r2: overlap.r2 };
    if (area.c1 === 1 && area.c2 === MAX_COL) box.c1 = overlap.c1;
    if (area.r1 === 1 && area.r2 === MAX_ROW) box.r1 = overlap.r1;
    result.push(box);
  }
  return result;
}

async function paginate(sheet, pages, tools, timer, report) {
  const areas = areasFor(sheet);
  let made = 0;
  for (let k = 0; k < areas.length; k++) {
    const area = areas[k], { rows, cols } = sheet;
    const firstCol = cols.visible(area.c1, area.c2), firstRow = rows.visible(area.r1, area.r2);
    if (firstCol > area.c2 || firstRow > area.r2) continue;
    const width = cols.pos(area.c2 + 1) - cols.pos(firstCol);
    const usable = sheet.w - MARGIN * 2;
    const scale = clamp(usable / Math.max(width, 0.001), MIN_SCALE, 1);
    const maxWidth = usable / scale, maxHeight = (sheet.h - MARGIN * 2 - HEAD) / scale;
    const title = sheet.print.title ?? (sheet.frozen ? firstRow : null);
    const repeat = title != null && rows.size(title) > 0 ? title : null;
    let c = firstCol;
    while (c <= area.c2) {
      if (pages.length >= LIMIT) return false;
      const cb = band(cols, c, area.c2, maxWidth);
      if (!cb.entries.length || cb.next <= c) break;
      let r = firstRow;
      while (r <= area.r2) {
        if (pages.length >= LIMIT) return false;
        if (timer.due()) await timer.rest();
        const repeated = repeat != null && (r > firstRow || repeat < firstRow) ? repeat : null;
        const rb = band(rows, r, area.r2, maxHeight, repeated);
        if (rb.entries.length <= rb.start || rb.next <= r) break;
        const page = makePage(sheet, tools);
        await drawCells(page, sheet, cb, rb, scale, tools, timer);
        pages.push(page);
        made++;
        const x = (cols.pos(c) - cols.pos(firstCol)) / Math.max(0.001, width);
        const y = (rows.pos(rb.next) - rows.pos(firstRow)) /
          Math.max(0.001, rows.pos(area.r2 + 1) - rows.pos(firstRow));
        report(0.7 + 0.3 * (k + Math.min(1, x + y * cb.used / width)) / areas.length);
        r = rb.next;
      }
      c = cb.next;
    }
  }
  if (!made) {
    if (pages.length >= LIMIT) return false;
    const page = makePage(sheet, tools);
    notice(page, 'This sheet is empty', tools);
    pages.push(page);
  }
  return true;
}

function related(rels, type, fallback) {
  for (const rel of rels.values()) {
    if (rel.type === type && !rel.outside && rel.target) return rel.target;
  }
  return fallback;
}

// Values with commas between them, or semicolons or tabs, as a table: the first row is its head and is said again on every page.
function split(text, tabs) {
  const head = text.slice(0, 4000).split('\n')[0].replace(/"[^"]*"/g, ''), times = d => head.split(d).length;
  const by = tabs ? '\t' : [',', ';', '\t'].reduce((a, b) => times(b) > times(a) ? b : a);
  const rows = [], quoted = /"((?:[^"]|"")*)"?/y, plain = new RegExp(`[^${by}\n]*`, 'y');
  for (let at = 0, row = []; at < text.length && rows.length < 20000;) {
    const how = text[at] === '"' ? quoted : plain;
    how.lastIndex = at;
    const found = how.exec(text);
    let value = how === quoted ? found[1].replace(/""/g, '"') : found[0];
    at = how.lastIndex;
    if (how === quoted) { // what follows the closing mark belongs to it
      plain.lastIndex = at;
      value += plain.exec(text)[0];
      at = plain.lastIndex;
    }
    row.push(value.slice(0, 4000));
    const end = text[at++];
    if (end === by && at < text.length) continue;
    if (end === by) row.push('');
    rows.push(row);
    row = [];
  }
  return rows;
}

export async function csvPages(blob, name, progress) {
  const lab = new Lab();
  try {
    const timer = clock(progress), tools = measureTools(lab), pages = [];
    const data = split((await textOf(blob)).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'), /\.tsv$/i.test(name));
    const sizes = [], heights = new Map();
    const bold = { ...DEFAULT_FONT, style: 'normal 700' };
    const style = { font: DEFAULT_FONT, fill: null, border: {}, horizontal: 'general', vertical: 'bottom', wrap: true, shrink: false, indent: 0, direction: 0 };
    const headStyle = { ...style, font: bold };
    for (let r = 0; r < Math.min(data.length, 500); r++) {
      data[r].slice(0, 200).forEach((s, c) => {
        sizes[c] = Math.max(sizes[c] ?? 36, Math.min(260, tools.width(s.slice(0, 200), r ? DEFAULT_FONT : bold) + 8));
      });
      if (timer.due()) await timer.rest();
    }
    const cells = [];
    for (const [r, row] of data.entries()) {
      cells.push(row.slice(0, sizes.length).map(text => {
        const number = /^-?\d+([.,]\d+)?%?$/.test(text);
        return text ? { style: r ? style : headStyle, value: { text, number, centered: false, color: null } } : undefined;
      }));
      let lines = 1;
      for (const [c, s] of row.slice(0, sizes.length).entries()) {
        if (s.length * 3 < sizes[c] && !s.includes('\n')) continue; // too short to need a second line
        lines = Math.max(lines, (await wrapText(s, sizes[c] - 4.2, r ? DEFAULT_FONT : bold, tools.width, 40, timer)).length);
      }
      if (lines > 1) heights.set(r + 1, Math.min(409, lines * DEFAULT_FONT.size * 1.18 + 3));
      if (timer.due()) {
        timer.report(0.6 * r / data.length);
        await timer.rest();
      }
    }
    const widths = new Map(sizes.map((w, i) => [i + 1, w]));
    const cols = axis(48, widths, MAX_COL), rows = axis(15, heights, MAX_ROW);
    const total = sizes.reduce((a, w) => a + w, 0);
    let [w, h] = PAPERS[9];
    if (total * MIN_SCALE > w - MARGIN * 2 || total > (w - MARGIN * 2) * 1.2) [w, h] = [h, w];
    const first = (data[0] ?? []).join(' ') + (data[1] ?? []).join(' ');
    const sheet = {
      name, w, h, rtl: RTL.test(/\p{L}/u.exec(first)?.[0] ?? ''), grid: true, rows, cols,
      used: data.length && sizes.length ? { c1: 1, c2: sizes.length, r1: 1, r2: data.length } : null,
      merges: [], links: [], pictures: [], print: { areas: [], title: 1 }, frozen: true,
      get: (r, c) => cells[r - 1]?.[c - 1],
      styleAt: (r, c) => cells[r - 1]?.[c - 1]?.style ?? style
    };
    const report = fraction => timer.report(fraction);
    if (!await paginate(sheet, pages, tools, timer, report) || data.length >= 20000) {
      notice(pages[pages.length - 1], 'There is more in the file than is shown here.', tools, true);
    }
    return { pages, looks: lab.looks, pics: [] };
  } finally {
    lab.done();
  }
}

export async function sheetPages(blob, progress) {
  const lab = new Lab();
  try {
    const timer = clock(progress), pages = [];
    timer.report(0);
    const zip = await unzip(blob);
    const main = related(await zip.relations(''), 'officeDocument', 'xl/workbook.xml');
    const book = await zip.xml(main);
    const sheets = kids(kid(book, 'sheets'), 'sheet');
    const rels = await zip.relations(main);
    const folder = main.slice(0, main.lastIndexOf('/') + 1);
    const print = printNames(book, sheets);
    const visible = [];
    for (let i = 0; i < sheets.length; i++) {
      const e = sheets[i], state = attr(e, 'state');
      if (state && state !== 'visible') continue;
      const rel = rels.get(attr(e, 'id'));
      if (rel?.outside || rel && rel.type !== 'worksheet') continue;
      const path = rel?.target || `${folder}worksheets/sheet${i + 1}.xml`;
      if (zip.has(path)) visible.push({ path, name: attr(e, 'name') || `Sheet ${i + 1}`, print: print[i] });
    }
    if (!visible.length) throw new Error('There are no sheets in this file');
    if (timer.due()) await timer.rest();
    timer.report(0.03);
    const theme = await zip.xml(related(rels, 'theme', folder + 'theme/theme1.xml'));
    const styles = await zip.xml(related(rels, 'styles', folder + 'styles.xml'));
    const table = await readStyles(styles, theme, timer);
    timer.report(0.07);
    const shared = await sharedStrings(await zip.xml(related(rels, 'sharedStrings', folder + 'sharedStrings.xml')), timer);
    timer.report(0.12);
    const date1904 = on(kid(book, 'workbookPr'), 'date1904');
    const format = formatter(date1904, table.palette), tools = measureTools(lab);
    const themed = { theme: theme ? new Theme(theme) : null, map: { tx1: 'dk1', bg1: 'lt1', tx2: 'dk2', bg2: 'lt2' } };
    // What the cells of a sheet hold, for the charts that point at them
    const looked = new Map();
    const values = async (of, box) => {
      const path = visible.find(s => s.name.toLowerCase() === of.toLowerCase())?.path;
      if (!path) return [];
      if (!looked.has(path)) {
        const found = new Map(), data = kid(await zip.xml(path), 'sheetData');
        let r = 0;
        for (const row of kids(data, 'row')) {
          r = num(row, 'r', r + 1);
          let c = 0;
          for (const e of kids(row, 'c')) {
            c = address(attr(e, 'r'))?.c ?? c + 1;
            const type = attr(e, 't'), raw = kid(e, 'v')?.textContent;
            const text = type === 'inlineStr' ? stringValue(kid(e, 'is')) : type === 's' ? shared[Number(raw)] : raw;
            if (text) found.set(`${r}/${c}`, text);
          }
          if (timer.due()) await timer.rest();
        }
        looked.set(path, found);
      }
      const out = [];
      for (let r = box.r1; r <= box.r2 && out.length < 2000; r++) {
        for (let c = box.c1; c <= box.c2 && out.length < 2000; c++) out.push(looked.get(path).get(`${r}/${c}`) ?? null);
      }
      return out;
    };
    const art = { x: themed, values };
    let truncated = false;
    for (let i = 0; i < visible.length; i++) {
      if (timer.due()) await timer.rest();
      const { path, name, print: settings } = visible[i];
      if (pages.length >= LIMIT) {
        truncated = true;
        break;
      }
      const report = fraction => timer.report(0.12 + 0.88 * (i + fraction) / visible.length);
      // A sheet that cannot be read says so on a page of its own, and the others are shown
      try {
        const root = await zip.xml(path);
        if (root?.localName !== 'worksheet') throw new Error('it is damaged');
        const sheet = await readSheet(zip, path, root, name, settings, shared, table, format, date1904, lab, timer, report, art);
        if (!await paginate(sheet, pages, tools, timer, report)) {
          truncated = true;
          break;
        }
      } catch (err) {
        console.warn(`Sheet ${name} was left out: ${err.message}`);
        const page = makePage({ name, ...paper(null), rtl: false }, tools);
        notice(page, 'This sheet could not be read', tools);
        pages.push(page);
      }
      report(1);
    }
    if (!pages.length) throw new Error('There are no sheets in this file');
    if (truncated) notice(pages[pages.length - 1], 'There is more content. Only the first 400 pages are shown.', tools, true);
    timer.report(1);
    return { pages, looks: lab.looks, pics: lab.pics };
  } finally {
    lab.done();
  }
}
