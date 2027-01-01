// The graphics chip can be reset at any moment, by its driver or by the browser, and whatever was drawn for it is gone then. A canvas
// that draws hears of it itself ('contextrestored'). One that was only handed a finished picture never does, so a canvas nobody sees
// listens here for all of those.
const all = new Set(); let scout = null;
function listen() {
  scout = document.createElement('canvas'); scout.width = scout.height = 16; const g = scout.getContext('2d'), mark = () => g.fillRect(0, 0, 16, 16); mark(); // an empty one has nothing to lose, and is not told
  scout.addEventListener('contextrestored', () => { mark(); setTimeout(() => { for (const f of all) f(); }); });
}
export function whenReset(f) { all.add(f); if (!scout) setTimeout(() => { if (!scout) listen(); }, 1000); } // not while the app starts
