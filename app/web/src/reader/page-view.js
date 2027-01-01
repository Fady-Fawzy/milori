// One page on screen: the drawn PDF, a sharper patch when zoomed far in, selectable text, and links.
const make = (cls, tag = 'div') => { const e = document.createElement(tag); e.className = cls; return e; };
const SLICE = 6; // ms of work before giving the thread back
export const pause = () => scheduler.yield();

// The picture arrives in strips, already on the graphics chip. Showing them costs nothing here.
function paint({ height, strips }, cls) {
  const box = make(cls);
  for (const { y, bitmap } of strips) {
    const c = document.createElement('canvas');
    c.width = bitmap.width; c.height = bitmap.height;
    c.style.top = y / height * 100 + '%'; c.style.height = bitmap.height / height * 100 + '%';
    c.getContext('bitmaprenderer').transferFromImageBitmap(bitmap);
    box.append(c);
  }
  return box;
}

export class PageView {
  width = 0; height = 0; hasText = false; ink = null;
  #scale = 1; #points = [0, 0]; #host; #rotation; #sheet = null; #part = null; #area = null; #over = null;
  constructor(i, rotation, host) {
    this.i = i; this.#rotation = rotation; this.#host = host;
    this.el = make('page');
    this.el.dataset.page = i; this.el.dataset.label = `Page ${i + 1}`;
    this.el.setAttribute('role', 'region'); this.el.setAttribute('aria-label', `Page ${i + 1}`);
  }
  place({ left, top, width, height }, scale) {
    Object.assign(this.el.style, { left: left + 'px', top: top + 'px', width: width + 'px', height: height + 'px' });
    this.#scale = scale; this.#points = [width / scale, height / scale];
    if (this.#over) this.#over.style.transform = `scale(${scale})`;
    this.#dropPart();
  }
  show(picture) {
    this.width = picture.width; this.height = picture.height;
    const c = paint(picture, 'pdf');
    if (this.#sheet) this.#sheet.replaceWith(c); else this.el.prepend(c);
    this.#free(this.#sheet); this.#sheet = c;
    this.el.classList.add('ready'); this.el.classList.remove('failed');
  }
  showPart(picture, area) {
    const c = paint(picture, 'pdf part');
    Object.assign(c.style, { left: area.left + 'px', top: area.top + 'px', width: area.width + 'px', height: area.height + 'px' });
    const old = this.#part; this.#sheet ? this.#sheet.after(c) : this.el.prepend(c);
    old?.remove(); this.#free(old); this.#part = c; this.#area = area;
  }
  covers(l, t, r, b) { const a = this.#area; return !!a && a.left <= l + 1 && a.top <= t + 1 && a.left + a.width >= r - 1 && a.top + a.height >= b - 1; }
  // Marks the job as done so a page that cannot be drawn is not tried forever.
  fail(job) {
    if (job.text) { this.hasText = true; return; }
    if (job.area) { this.#area = job.area; return; }
    this.width = job.width; this.height = job.height;
    this.el.classList.add('failed'); this.el.dataset.label = `Page ${this.i + 1} cannot be shown`;
  }

  async loadText(live) {
    const at = { page: this.i, rotation: this.#rotation };
    const [items, links] = await Promise.all([this.#host.call('text', at), this.#host.call('links', at).catch(e => { console.warn(`The links of page ${this.i + 1} could not be read: ${e.message}`); return []; })]); // its words can be picked all the same
    if (!live()) return;
    const over = make('over'), text = make('text');
    Object.assign(over.style, { width: this.#points[0] + 'px', height: this.#points[1] + 'px', transform: `scale(${this.#scale})` });
    let since = performance.now();
    for (const t of items) {
      const s = document.createElement('span');
      s.textContent = t.s; if (t.rtl) s.dir = 'rtl';
      s.style.cssText = `left:${t.x.toFixed(2)}px;top:${t.y.toFixed(2)}px;font:${t.h.toFixed(2)}px/1 ${t.f};transform:${t.a ? `rotate(${t.a.toFixed(2)}deg) ` : ''}scaleX(${t.k.toFixed(4)})`;
      text.append(s); if (t.end) text.append(document.createElement('br'));
      if (performance.now() - since > SLICE) { await pause(); if (!live()) return; since = performance.now(); }
    }
    text.append(make('end'));
    over.append(text);
    for (const l of links) {
      const a = make('link', 'a');
      Object.assign(a.style, { left: l.x + 'px', top: l.y + 'px', width: l.w + 'px', height: l.h + 'px' });
      if (l.url) { a.href = l.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.title = l.url; } else { a.href = '#'; a.dest = l.dest; a.setAttribute('aria-label', 'Go to another place in this PDF'); }
      over.append(a);
    }
    this.#over?.remove(); this.#over = over; this.el.append(over);
    this.hasText = true;
  }

  // The graphics chip was reset and has lost the pictures. New ones take their places.
  lost() { this.width = this.height = 0; this.#area = null; }
  // Off screen but still inside a text selection: keep the text, give back the image memory.
  drop() {
    if (!this.width && !this.#sheet) return;
    this.#sheet?.remove(); this.#free(this.#sheet); this.#sheet = null; this.width = this.height = 0;
    this.#dropPart(); this.el.classList.remove('ready');
  }
  remove() { this.el.remove(); this.ink?.remove(); this.ink = null; this.#free(this.#sheet); this.#dropPart(); this.#sheet = null; }
  #dropPart() { this.#part?.remove(); this.#free(this.#part); this.#part = this.#area = null; }
  #free(box) { for (const c of box?.children ?? []) c.width = c.height = 0; }
}
