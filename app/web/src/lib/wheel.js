// Two fingers on a touchpad and the wheel of a mouse with Ctrl come as the same event. Fingers say how far they went, and what is under
// them follows exactly. A wheel goes by notches, each a little larger, however many lines Windows scrolls for one.
const NOTCH = .14, MOST = 5; // a turn of one notch makes everything 15% larger; so many at most in one event
export function zoomOf(e) {
  const by = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 100 : 1), turns = Math.abs(e.wheelDeltaY || 0) / 120;
  if (!e.deltaMode && turns > .8 && Math.abs(by) < 33) return { fingers: true, times: Math.exp(-by / 100) }; // each of their events claims a whole notch, for a way much shorter than one
  return { fingers: false, times: Math.exp(-Math.sign(by) * Math.min(MOST, turns || Math.abs(by) / 100) * NOTCH) };
}
// How much of a way is gone after so many ms, so that it looks the same on a screen of 60 and of 144 pictures a second
export const eased = ms => 1 - Math.exp(-Math.min(50, ms) / 40);
