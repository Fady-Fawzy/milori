import { scan } from './scan.js';
import cards from './cards.js';
import everywhere from './everywhere.js';
import present from './present.js';
import snip from './snip.js';
import save from './export.js';
import plot from './plot.js';
import { photos } from './photos.js';
import clip from './clip.js';

const makers = [
  everywhere,
  save,
  cards,
  present,
  snip,
  plot,
  photos,
  scan,
  clip,
];

export function extras(app) {
  const all = makers.map(make => { try { return make(app) ?? {}; } catch (e) { console.error(e); return {}; } }); // one that fails takes nothing else with it
  return { tools: () => all.flatMap(x => x.tools ?? []), settings: () => all.flatMap(x => { try { return x.settings?.() ?? []; } catch (e) { console.error(e); return []; } }) };
}

// The styles of one of them, once: await style('record') loads styles/more/record.css
const sheets = new Map();
export const style = name => { if (!sheets.has(name)) sheets.set(name, new Promise(ok => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = `styles/more/${name}.css`; l.onload = l.onerror = ok; document.head.append(l); })); return sheets.get(name); };
