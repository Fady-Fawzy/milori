export const $ = (q, root = document) => root.querySelector(q);

// el('button.btn.primary', { type: 'button', onclick }, 'Open', icon('pen'))
export function el(spec, props = {}, ...children) {
  const [tag, ...classes] = spec.split('.');
  const e = document.createElement(tag || 'div');
  if (classes.length) e.className = classes.join(' ');
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') || k in e && !k.startsWith('aria')) e[k] = v; else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...children.filter(c => c !== null && c !== undefined && c !== false));
  return e;
}

// Call this when elements are about to be moved by their transform in every frame, and what it answers when that is over.
// An animation that stands still and changes nothing lets the browser move their layers alone. Without one it puts all
// layers of the app in order again in each frame, which costs milliseconds and leaves memory behind to be tidied up.
export function gliding(...els) {
  const all = els.map(e => e.animate({ transform: ['none', 'none'] }, { duration: 1, fill: 'both', composite: 'add' })); for (const a of all) a.pause();
  return () => { for (const a of all.splice(0)) a.cancel(); };
}
