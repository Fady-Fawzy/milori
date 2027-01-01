import { K, e, px } from './lab.js';

const family = '"Cambria Math",Cambria,"Times New Roman",serif';
const variants = new Map([
  ['ϴ', 0x1d6f3], ['∇', 0x1d6fb], ['∂', 0x1d715],
  ['ϵ', 0x1d716], ['ϑ', 0x1d717], ['ϰ', 0x1d718],
  ['ϕ', 0x1d719], ['ϱ', 0x1d71a], ['ϖ', 0x1d71b]
]);

const relation = /[=<>≤≥≠≈≃≅≡≢≪≫∼≍≔≕∝∈∉∋⊂⊃⊆⊇⊊⊋⊥∥→←↔⇒⇐⇔↦∣∤≺≻≼≽]/u;
const binary = /[+\-−±∓×÷⋅·∗*∘⊕⊖⊗⊘⊙∪∩∧∨∖⊎⊓⊔]/u;
const letter = /^[A-Za-zΑ-ΡΣ-Ωα-ωϴϵϑϰϕϱϖ∇∂]$/u;

function italic(c) {
  const n = c.codePointAt(0);
  if (c === 'h') return '\u210e';
  if (n >= 65 && n <= 90) return String.fromCodePoint(0x1d434 + n - 65);
  if (n >= 97 && n <= 122) return String.fromCodePoint(0x1d44e + n - 97);
  if (n >= 0x391 && n <= 0x3a9 && n !== 0x3a2) {
    return String.fromCodePoint(0x1d6e2 + n - 0x391);
  }
  if (n >= 0x3b1 && n <= 0x3c9) {
    return String.fromCodePoint(0x1d6fc + n - 0x3b1);
  }
  return variants.has(c) ? String.fromCodePoint(variants.get(c)) : c;
}

function child(el, name) {
  if (!el) return null;
  for (const c of el.children) {
    if (c.localName === name) return c;
  }
  return null;
}

function value(el, fallback = '') {
  if (!el) return fallback;
  for (const a of el.attributes) {
    if (a.localName === 'val') return a.value;
  }
  return fallback;
}

function prop(el, name, fallback = '') {
  return value(child(el, name), fallback);
}

function flag(el, name, fallback = false) {
  const p = child(el, name);
  return p ? !/^(0|false|off|no)$/i.test(value(p, '1')) : fallback;
}

function script(size) {
  return Math.max(5, size * 0.7);
}

function num(n) {
  return String(Math.round(n * 1000) / 1000);
}

function path(r, commands) {
  return commands.map(([op, ...coords]) => {
    const points = coords.map((v, i) => num(
      i % 2 ? r.y + v * r.h : r.x + v * r.w
    ));
    return [...points, op].join(' ');
  }).join(' ');
}

function stroke(d, color, wide) {
  return { d, line: color, wide };
}

function line(x1, y1, x2, y2) {
  return `${num(x1)} ${num(y1)} m ${num(x2)} ${num(y2)} l`;
}

// Keep the baseline independent of the last line in a stack.
function box(up, down, css = {}, ...children) {
  const node = e('span', '', {
    display: 'inline-block',
    position: 'relative',
    verticalAlign: 'top',
    boxSizing: 'border-box',
    height: px(up + down),
    fontSize: '0',
    lineHeight: '0',
    fontFamily: family,
    whiteSpace: 'nowrap',
    textAlign: 'center',
    direction: 'ltr',
    ...css
  }, ...children);
  return { node, up, down };
}

function height(b) {
  return b.up + b.down;
}

function space(w, h = 0) {
  return box(h, 0, { width: px(w) });
}

function place(b, top) {
  b.node.style.position = 'relative';
  b.node.style.verticalAlign = 'top';
  b.node.style.top = px(top);
  return b.node;
}

function row(parts, up, down) {
  const items = parts.filter(Boolean);
  if (up == null) up = Math.max(0, ...items.map(b => b.up));
  if (down == null) down = Math.max(0, ...items.map(b => b.down));
  return box(up, down, {}, ...items.map(b => place(b, up - b.up)));
}

// Explicit breaks let the widest row set the width without measuring the DOM.
function stack(parts, up, align = 'center') {
  const items = parts.filter(Boolean);
  const h = items.reduce((sum, b) => sum + height(b), 0);
  const nodes = [];
  for (const b of items) {
    if (nodes.length) nodes.push(e('br', '', {}));
    nodes.push(place(b, 0));
  }
  return box(up, h - up, { textAlign: align }, ...nodes);
}

function axis(b, size) {
  const h = height(b);
  b.up = h / 2 + size * 0.25;
  b.down = h - b.up;
  return b;
}

function pad(b, left, right = left) {
  return row([space(left), b, space(right)], b.up, b.down);
}

function inset(b, top, bottom = top) {
  return box(b.up + top, b.down + bottom, {}, place(b, top));
}

function shifted(b, rise) {
  return box(b.up + rise, b.down - rise, {}, place(b, 0));
}

function finish(b) {
  const up = Math.max(0, b.up);
  const down = Math.max(0, b.down);
  const strut = e('span', '', {
    display: 'inline-block',
    width: '0',
    height: px(up),
    fontSize: '0',
    lineHeight: '0',
    verticalAlign: 'baseline'
  });
  const node = e('span', '', {
    display: 'inline-block',
    verticalAlign: 'baseline',
    height: px(up + down),
    fontSize: '0',
    lineHeight: '0',
    fontFamily: family,
    whiteSpace: 'nowrap',
    direction: 'ltr',
    unicodeBidi: 'isolate'
  }, strut, place(b, up - b.up));
  node.whole = true;
  return node;
}

export function mathNodes(lab, el, look) {
  const color = look.color;
  const style = (look.style || 'normal 400').replace(
    /^(italic|oblique)\b/, 'normal'
  );
  const metrics = lab.metric(style, family);

  function rule(size) {
    return Math.max(1 / K, size * 0.055);
  }

  function text(s, size) {
    if (!s) return space(0);
    const h = metrics.line * size;
    const up = (metrics.up + (metrics.line - metrics.box) / 2) * size;
    const span = lab.run(s, { ...look, style, family, size }, h);
    span.style.display = 'inline-block';
    span.style.verticalAlign = 'top';
    span.style.whiteSpace = 'pre';
    return box(up, h - up, {}, span);
  }

  function letters(s, size, plain) {
    const parts = [];
    let buf = '';

    function flush() {
      if (buf) parts.push(text(buf, size));
      buf = '';
    }

    // Keep words intact so names such as sin and log stay upright.
    for (const token of s.match(/[\p{L}\p{M}]+|[^\p{L}\p{M}]/gu) || []) {
      if (relation.test(token) || binary.test(token)) {
        flush();
        const gap = size * (relation.test(token) ? 0.17 : 0.12);
        parts.push(pad(text(token, size), gap));
      } else if (!plain && letter.test(token)) {
        buf += italic(token);
      } else {
        buf += token;
      }
    }
    flush();
    return row(parts);
  }

  function run(el, size, plain) {
    const pr = child(el, 'rPr');
    const upright = plain || flag(pr, 'nor') || prop(pr, 'sty') === 'p';
    const parts = [];
    let buf = '';

    function flush() {
      if (buf) parts.push(letters(buf, size, upright));
      buf = '';
    }

    for (const c of el.childNodes) {
      if (c.nodeType === 3) {
        if (c.nodeValue.trim()) buf += c.nodeValue;
      } else if (c.nodeType === 1) {
        if (c.localName === 't') {
          buf += c.textContent;
        } else if (c.localName !== 'rPr') {
          flush();
          parts.push(read(c, size, upright));
        }
      }
    }
    flush();
    return row(parts);
  }

  function contents(el, size, plain, skip) {
    const parts = [];
    if (!el) return space(0);
    for (const c of el.childNodes) {
      if (c.nodeType === 3) {
        if (c.nodeValue.trim()) parts.push(letters(c.nodeValue, size, plain));
      } else if (c.nodeType === 1 && !skip?.has(c)) {
        parts.push(read(c, size, plain));
      }
    }
    return row(parts);
  }

  function fraction(a, b, type, size) {
    const gap = size * 0.12;
    const wide = rule(size);
    if (type === 'lin') {
      return row([a, pad(text('/', size), size * 0.07), b]);
    }
    if (type === 'skw') {
      const left = shifted(a, size * 0.26);
      const right = shifted(b, -size * 0.18);
      const h = Math.max(size * 1.2, left.up + right.down);
      const slash = axis(space(size * 0.45, h), size);
      slash.paint = null;
      slash.node.paint = r => [
        stroke(path(r, [['m', 0.04, 0.98], ['l', 0.96, 0.02]]), color, wide)
      ];
      return row([left, slash, right]);
    }

    const top = pad(a, gap);
    const bottom = pad(b, gap);
    const middle = type === 'noBar' ? gap : gap * 2 + wide;
    const h = height(top) + middle + height(bottom);
    const b0 = stack([top, space(0, middle), bottom], h / 2 + size * 0.25);

    if (type !== 'noBar') {
      b0.node.paint = r => {
        const y = r.y + height(top) + middle / 2;
        return [stroke(line(r.x, y, r.x + r.w, y), color, wide)];
      };
    }
    return b0;
  }

  function scripts(base, sub, sup, size, pre = false) {
    if (!sub && !sup) return base;

    const gap = size * 0.1;
    let rise = sup ? Math.max(size * 0.42, base.up - size * 0.38) : 0;
    let drop = sub ? Math.max(size * 0.24, base.down + size * 0.12) : 0;

    if (sup && sub) {
      const overlap = sup.down + sub.up + gap - rise - drop;
      if (overlap > 0) {
        rise += overlap / 2;
        drop += overlap / 2;
      }
    }

    const up = Math.max(0, sup ? sup.up + rise : sub.up - drop);
    const down = Math.max(0, sub ? sub.down + drop : sup.down - rise);
    const top = sup ? up - rise - sup.up : 0;
    const bottom = sub ? down - drop - sub.down : 0;
    const parts = [];

    if (sup) {
      if (top > 0) parts.push(space(0, top));
      parts.push(sup);
    }
    if (sup && sub) {
      parts.push(space(0, Math.max(0, rise + drop - sup.down - sub.up)));
    }
    if (sub) {
      if (!sup && up + drop > sub.up) {
        parts.push(space(0, up + drop - sub.up));
      }
      parts.push(sub);
    }
    if (sub && bottom > 0) parts.push(space(0, bottom));
    if (!sub && down + rise > sup.down) {
      parts.push(space(0, down + rise - sup.down));
    }

    const side = stack(parts, up, pre ? 'right' : 'left');
    const kern = space(size * 0.045);
    return pre ? row([side, kern, base]) : row([base, kern, side]);
  }

  function limits(base, low, high, size) {
    const gap = size * 0.075;
    const parts = [];
    let up = base.up;
    if (high) {
      parts.push(high, space(0, gap));
      up += height(high) + gap;
    }
    parts.push(base);
    if (low) parts.push(space(0, gap), low);
    return stack(parts, up);
  }

  function radical(body, degree, size) {
    const wide = rule(size);
    const gap = size * 0.1;
    const h = Math.max(size, height(body) + gap * 2 + wide);
    const signWidth = Math.max(size * 0.64, Math.min(h * 0.48, size * 1.1));
    const sign = space(signWidth, h);
    const inner = box(h, 0, { paddingRight: px(gap) },
      place(body, h - height(body) - gap));

    sign.node.paint = r => [
      stroke(path(r, [
        ['m', 0.02, 0.55], ['l', 0.22, 0.49],
        ['l', 0.45, 0.94], ['l', 0.94, 0.04],
        ['l', 1, 0.04]
      ]), color, wide)
    ];
    inner.node.paint = r => {
      const y = r.y + h * 0.04;
      return [stroke(line(r.x, y, r.x + r.w, y), color, wide)];
    };

    const root = axis(row([sign, inner], h, 0), size);
    if (!degree) return root;

    const rise = root.up - h * 0.38 - degree.down;
    const index = shifted(degree, rise);
    index.node.style.marginRight = px(-signWidth * 0.32);
    index.node.style.zIndex = '1';
    return row([index, root]);
  }

  function delimiter(c, h, size) {
    if (!c) return space(0);
    const normal = metrics.line * size;
    if (h <= normal * 1.08) return axis(text(c, size), size);

    const mirror = ')]}⟩⌉⌋'.includes(c);
    const key = ({
      ')': '(', ']': '[', '}': '{', '⟩': '⟨', '⌉': '⌈', '⌋': '⌊'
    })[c] || c;
    const wide = rule(size);
    let w = size * 0.38;
    let commands;

    switch (key) {
      case '(':
        commands = [
          ['m', 0.9, 0.01], ['c', 0.1, 0.2, 0.1, 0.8, 0.9, 0.99]
        ];
        break;
      case '[':
        commands = [
          ['m', 0.9, 0.02], ['l', 0.25, 0.02],
          ['l', 0.25, 0.98], ['l', 0.9, 0.98]
        ];
        break;
      case '⌈':
        commands = [
          ['m', 0.9, 0.02], ['l', 0.25, 0.02], ['l', 0.25, 0.99]
        ];
        break;
      case '⌊':
        commands = [
          ['m', 0.25, 0.01], ['l', 0.25, 0.98], ['l', 0.9, 0.98]
        ];
        break;
      case '{':
        w = size * 0.5;
        commands = [
          ['m', 0.95, 0.01],
          ['c', 0.42, 0.01, 0.52, 0.13, 0.52, 0.28],
          ['c', 0.52, 0.43, 0.42, 0.48, 0.07, 0.5],
          ['c', 0.42, 0.52, 0.52, 0.57, 0.52, 0.72],
          ['c', 0.52, 0.87, 0.42, 0.99, 0.95, 0.99]
        ];
        break;
      case '⟨':
        commands = [
          ['m', 0.9, 0.01], ['l', 0.12, 0.5], ['l', 0.9, 0.99]
        ];
        break;
      case '|':
      case '∣':
        w = size * 0.22;
        commands = [['m', 0.5, 0.01], ['l', 0.5, 0.99]];
        break;
      case '‖':
      case '∥':
        w = size * 0.35;
        commands = [
          ['m', 0.3, 0.01], ['l', 0.3, 0.99],
          ['m', 0.7, 0.01], ['l', 0.7, 0.99]
        ];
        break;
      default:
        return axis(text(c, Math.max(size, h / metrics.box)), size);
    }

    if (mirror) {
      commands = commands.map(([op, ...coords]) => [
        op, ...coords.map((v, i) => i % 2 ? v : 1 - v)
      ]);
    }
    const b = axis(space(w, h), size);
    b.node.paint = r => [stroke(path(r, commands), color, wide)];
    return b;
  }

  function delimit(parts, pr, size) {
    const h = Math.max(metrics.line * size, ...parts.map(height));
    const beg = prop(pr, 'begChr', '(');
    const end = prop(pr, 'endChr', ')');
    const sep = prop(pr, 'sepChr', '|');
    const items = [delimiter(beg, h, size)];
    for (let i = 0; i < parts.length; i++) {
      if (i) items.push(pad(delimiter(sep, h, size), size * 0.08));
      items.push(parts[i]);
    }
    items.push(delimiter(end, h, size));
    return axis(row(items), size);
  }

  function matrix(rows, size, array = false) {
    if (!rows.length) return space(0);
    const count = Math.max(1, ...rows.map(r => r.length));
    const gap = size * 0.18;
    const columns = [];
    const dims = rows.map(cells => ({
      up: Math.max(0, ...cells.map(b => b.up)),
      down: Math.max(0, ...cells.map(b => b.down))
    }));

    // Equal row heights keep independent inline-block columns aligned.
    for (let j = 0; j < count; j++) {
      const cells = [];
      for (let i = 0; i < rows.length; i++) {
        if (i) cells.push(space(0, gap));
        const { up, down } = dims[i];
        cells.push(row([rows[i][j] || space(0)], up, down));
      }
      if (j) columns.push(space(size * 0.55));
      columns.push(axis(stack(cells, 0, array ? 'left' : 'center'), size));
    }
    return axis(row(columns), size);
  }

  function accent(body, c, below, size, group = false) {
    if (!c) return body;
    const wide = rule(size);
    const gap = size * 0.06;
    let h = size * 0.22;
    let commands;

    switch (c) {
      case '\u0302':
      case '\u02c6':
      case '^':
      case '̂':
        commands = [
          ['m', 0.08, 0.87], ['l', 0.5, 0.13], ['l', 0.92, 0.87]
        ];
        break;
      case '\u0305':
      case '\u0304':
      case '\u0332':
      case '¯':
      case '‾':
      case '_':
        h = wide * 2;
        commands = [['m', 0, 0.5], ['l', 1, 0.5]];
        break;
      case '\u20d7':
      case '→':
      case '\u20d6':
      case '←': {
        h = size * 0.23;
        const left = c === '←' || c === '\u20d6';
        const b = below ? inset(body, 0, h + gap) : inset(body, h + gap, 0);
        b.node.paint = r => {
          const y = r.y + (below ? r.h - h / 2 : h / 2);
          const tip = left ? r.x : r.x + r.w;
          const tail = left ? r.x + r.w : r.x;
          const back = tip + (left ? 1 : -1) * Math.min(size * 0.22, r.w * 0.4);
          const d = `${line(tail, y, tip, y)} ${line(back, y - h * 0.4, tip, y)} ` +
            `${num(back)} ${num(y + h * 0.4)} l`;
          return [stroke(d, color, wide)];
        };
        return b;
      }
      case '\u0303':
      case '\u02dc':
      case '~':
        commands = [
          ['m', 0.05, 0.72],
          ['c', 0.35, -0.35, 0.65, 1.35, 0.95, 0.28]
        ];
        break;
      case '\u0307':
      case '\u0308':
      case '˙':
      case '¨':
      case '·': {
        const double = c === '\u0308' || c === '¨';
        const dot = text(double ? '··' : '·', size * 0.85);
        const mark = box(h, 0, {}, place(dot, (h - height(dot)) / 2));
        return below
          ? stack([body, space(0, gap), mark], body.up)
          : stack([mark, space(0, gap), body], body.up + h + gap);
      }
      case '⏞':
      case '⏟':
      case '︷':
      case '︸':
        h = size * 0.3;
        commands = [
          ['m', 0.01, 0.95],
          ['c', 0.01, 0.42, 0.13, 0.52, 0.28, 0.52],
          ['c', 0.43, 0.52, 0.48, 0.42, 0.5, 0.06],
          ['c', 0.52, 0.42, 0.57, 0.52, 0.72, 0.52],
          ['c', 0.87, 0.52, 0.99, 0.42, 0.99, 0.95]
        ];
        break;
      default: {
        const mark = text(c, group ? size : size * 0.75);
        return below
          ? stack([body, space(0, gap), mark], body.up)
          : stack([mark, space(0, gap), body], body.up + height(mark) + gap);
      }
    }

    if (below && group) {
      commands = commands.map(([op, ...coords]) => [
        op, ...coords.map((v, i) => i % 2 ? 1 - v : v)
      ]);
    }
    const b = below ? inset(body, 0, h + gap) : inset(body, h + gap, 0);
    b.node.paint = r => {
      const area = { ...r, y: below ? r.y + r.h - h : r.y, h };
      return [stroke(path(area, commands), color, wide)];
    };
    return b;
  }

  function border(body, pr, size) {
    const gap = size * 0.15;
    const b = inset(pad(body, gap), gap);
    const wide = rule(size);
    b.node.paint = r => {
      const x = r.x + wide / 2;
      const y = r.y + wide / 2;
      const right = r.x + r.w - wide / 2;
      const bottom = r.y + r.h - wide / 2;
      const paths = [];
      if (!flag(pr, 'hideTop')) paths.push(line(x, y, right, y));
      if (!flag(pr, 'hideBot')) paths.push(line(x, bottom, right, bottom));
      if (!flag(pr, 'hideLeft')) paths.push(line(x, y, x, bottom));
      if (!flag(pr, 'hideRight')) paths.push(line(right, y, right, bottom));
      return paths.length ? [stroke(paths.join(' '), color, wide)] : [];
    };
    b.node.overlay = r => {
      const { x, y, w, h } = r;
      const paths = [];
      if (flag(pr, 'strikeH')) paths.push(line(x, y + h / 2, x + w, y + h / 2));
      if (flag(pr, 'strikeV')) paths.push(line(x + w / 2, y, x + w / 2, y + h));
      if (flag(pr, 'strikeBLTR')) paths.push(line(x, y + h, x + w, y));
      if (flag(pr, 'strikeTLBR')) paths.push(line(x, y, x + w, y + h));
      return paths.length ? [stroke(paths.join(' '), color, wide)] : [];
    };
    return b;
  }

  function read(el, size, plain = false) {
    if (!el) return space(0);
    const name = el.localName;
    if (name === 't') return letters(el.textContent, size, plain);
    if (name === 'r') return run(el, size, plain);
    if (name === 'tab') return text('\u2003', size);
    if (name === 'br' || name === 'cr') return space(size * 0.25);

    // Property trees may contain formatting, but no equation operands.
    if (name.endsWith('Pr') || name === 'ctrlPr') {
      const parts = [];
      for (const t of el.getElementsByTagNameNS('*', 't')) {
        parts.push(letters(t.textContent, size, plain));
      }
      return row(parts);
    }

    const pr = child(el, `${name}Pr`);
    const used = new Set();
    const small = script(size);

    function take(key, at = size, upright = plain) {
      const c = child(el, key);
      if (!c) return null;
      used.add(c);
      return read(c, at, upright);
    }

    function all(key, at = size) {
      const parts = [];
      for (const c of el.children) {
        if (c.localName !== key) continue;
        used.add(c);
        parts.push(read(c, at, plain));
      }
      return parts;
    }

    function base() {
      return take('e') || space(0);
    }

    // Preserve extra operands and unfamiliar wrappers in imperfect documents.
    function done(b) {
      const extra = contents(el, size, plain, used);
      return extra.node.hasChildNodes() ? row([b, extra]) : b;
    }

    switch (name) {
      case 'f': {
        const type = prop(pr, 'type', 'bar');
        const at = type === 'lin' ? size : Math.max(5, size * 0.9);
        const a = take('num', at) || space(0);
        const b = take('den', at) || space(0);
        return done(fraction(a, b, type, size));
      }

      case 'sSup':
      case 'sSub':
      case 'sSubSup':
      case 'sPre': {
        const b = base();
        const sub = take('sub', small);
        const sup = take('sup', small);
        return done(scripts(b, sub, sup, size, name === 'sPre'));
      }

      case 'rad': {
        const degree = take('deg', small);
        const hide = flag(pr, 'degHide');
        const b = radical(base(), hide ? null : degree, size);
        if (hide && degree) {
          degree.node.style.visibility = 'hidden';
          degree.node.style.position = 'absolute';
          b.node.appendChild(degree.node);
        }
        return done(b);
      }

      case 'nary': {
        const c = prop(pr, 'chr', '∫');
        const integral = /[∫∬∭∮∯∰∱∲∳]/u.test(c);
        const loc = prop(pr, 'limLoc', integral ? 'subSup' : 'undOvr');
        const sign = axis(text(c, size * (integral ? 1.55 : 1.4)), size);
        let sub = take('sub', small);
        let sup = take('sup', small);

        if (sub && flag(pr, 'subHide')) {
          sub.node.style.visibility = 'hidden';
          sub.node.style.position = 'absolute';
          sign.node.appendChild(sub.node);
          sub = null;
        }
        if (sup && flag(pr, 'supHide')) {
          sup.node.style.visibility = 'hidden';
          sup.node.style.position = 'absolute';
          sign.node.appendChild(sup.node);
          sup = null;
        }

        const op = loc === 'undOvr'
          ? limits(sign, sub, sup, size)
          : scripts(sign, sub, sup, size);
        return done(row([op, space(size * 0.13), base()]));
      }

      case 'd':
        return done(delimit(all('e'), pr, size));

      case 'm': {
        const rows = [];
        for (const c of el.children) {
          if (c.localName !== 'mr') continue;
          used.add(c);
          const cells = [];
          for (const cell of c.childNodes) {
            if (cell.nodeType === 1) {
              if (cell.localName === 'e') {
                cells.push(read(cell, size, plain));
              } else {
                const b = read(cell, size, plain);
                if (b.node.hasChildNodes()) cells.push(b);
              }
            } else if (cell.nodeType === 3 && cell.nodeValue.trim()) {
              cells.push(letters(cell.nodeValue, size, plain));
            }
          }
          rows.push(cells);
        }
        return done(matrix(rows, size));
      }

      case 'mr':
        return done(matrix([all('e')], size));

      case 'eqArr':
        return done(matrix(all('e').map(b => [b]), size, true));

      case 'func': {
        const fn = take('fName', size, true) || space(0);
        return done(row([fn, space(size * 0.12), base()]));
      }

      case 'fName':
        return contents(el, size, true);

      case 'limLow':
      case 'limUpp': {
        const b = base();
        const lim = take('lim', small);
        return done(name === 'limLow'
          ? limits(b, lim, null, size)
          : limits(b, null, lim, size));
      }

      case 'acc':
        return done(accent(base(), prop(pr, 'chr', '\u0302'), false, size));

      case 'bar':
        return done(accent(base(), '\u0305', prop(pr, 'pos', 'bot') === 'bot', size));

      case 'groupChr': {
        const below = prop(pr, 'pos', 'bot') === 'bot';
        const c = prop(pr, 'chr', below ? '⏟' : '⏞');
        return done(accent(base(), c, below, size, true));
      }

      case 'box':
        return done(base());

      case 'borderBox':
        return done(border(base(), pr, size));

      case 'phant': {
        const b = base();
        const up = flag(pr, 'zeroAsc') ? 0 : b.up;
        const down = flag(pr, 'zeroDesc') ? 0 : b.down;
        const css = {};
        if (!flag(pr, 'show', true)) css.visibility = 'hidden';
        if (flag(pr, 'zeroWid')) css.width = '0';
        const phantom = box(up, down, css, place(b, up - b.up));
        return done(phantom);
      }

      default:
        return contents(el, size, plain);
    }
  }

  const result = [];
  if (el.localName === 'oMathPara') {
    for (const c of el.childNodes) {
      if (c.nodeType === 1) {
        const b = read(c, look.size);
        if (b.node.hasChildNodes() || height(b)) result.push(finish(b));
      } else if (c.nodeType === 3 && c.nodeValue.trim()) {
        result.push(finish(letters(c.nodeValue, look.size, false)));
      }
    }
  } else {
    result.push(finish(read(el, look.size)));
  }
  return result;
}
