// The kinds of pen, and what makes each of them itself. A pen differs from another in how its nib leaves ink (LAWS, used
// wherever ink is drawn or rubbed out) and in how it answers the hand (HANDS, used only while writing). What the hand did
// is kept in the third number of every position, so a finished line needs no more than that to look the same for ever.

// Half of the ink's thickness is width / 2 * (base + more * p), so p = .5 gives the chosen thickness in every kind.
// flat: a broad edge that turns with the line. thin: a broad edge that is held at one angle, and how thick that edge is.
// grain: leaves its mark only on the tooth of the paper.
export const LAWS = {
  pen: { base: .4, more: 1.2 },
  fountain: { base: .2, more: 1.6 },
  calligraphy: { base: .7, more: .6, thin: .13 },
  brush: { base: .06, more: 1.88 },
  pencil: { base: .84, more: .32, grain: true },
  marker: { base: 1, more: 0 },
  highlighter: { base: 1, more: 0, flat: true },
};
export const lawOf = tool => LAWS[tool] ?? LAWS.pen;

// press: how much pressure counts. speed: how much a quick hand takes away. from and to: how the line begins and ends,
// as [length in thicknesses, share of the thickness at the very end].
const HANDS = {
  pen: { press: .45, speed: 0 },
  fountain: { press: 1, speed: .24, from: [1.4, .5], to: [2.2, .3] },
  calligraphy: { press: .6, speed: 0 },
  brush: { press: 1.1, speed: .3, from: [2, .3], to: [4.5, .04] },
  pencil: { press: 1.1, speed: .16 },
  marker: { press: 0, speed: 0 },
  highlighter: { press: 0, speed: 0 },
};
const clamp = (v, lo = 0, hi = 1) => v < lo ? lo : v > hi ? hi : v;
export const handOf = kind => HANDS[kind] ?? HANDS.pen;
export const presses = kind => handOf(kind).press > 0;

const CALM = .6;    // CSS pixels in a millisecond: an ordinary hand, neither quick nor slow
const EASE = 40;    // ms over which a change of speed is felt
export const pace = (was, now, ms) => was + (now - was) * (1 - Math.exp(-ms / EASE));
// From pressure (0 to 1, .5 for a mouse) and speed to the number that is kept
export function answer(kind, pressure, speed, real) {
  const h = handOf(kind), quick = h.speed && speed > 0 ? clamp(Math.log2(speed / CALM) / 1.9, -.5, 1) * h.speed * (real ? .5 : 1) : 0;
  return clamp(.5 + (pressure - .5) * h.press - quick);
}

/* Lines that begin and end in a point. The end is where the pen is now, so the last bit of the line is always the thin one,
   also while writing: lifting the pen then changes nothing. A dot has no beginning or end, and stays round. */
const soft = t => t * (2 - t);
const reach = (kind, width) => { const { from, to } = handOf(kind); return to ? Math.max(from[0], to[0]) * width : 0; };
export class Ends {
  constructor(kind, width) { this.law = lawOf(kind); this.long = reach(kind, width); if (this.long) { const { from, to } = handOf(kind); this.a = from[0] * width; this.a1 = from[1]; this.b = to[0] * width; this.b1 = to[1]; } }
  // `at` is how far along the line this position is, `all` how long the line is
  at(p, at, all) {
    if (!this.long) return p;
    const whole = Math.min(1, all / this.long), one = this.a1 + (1 - this.a1) * soft(clamp(at / this.a)), two = this.b1 + (1 - this.b1) * soft(clamp((all - at) / this.b)), { base, more } = this.law;
    return clamp(((base + more * p) * (1 - whole * (1 - one * two)) - base) / more);
  }
}

// A whole line at once, from [x, y, pressure, speed]: for the pictures of the pens
export function written(kind, width, list, real) {
  const ends = new Ends(kind, width), far = [0]; for (let i = 1; i < list.length; i++) far.push(far[i - 1] + Math.hypot(list[i][0] - list[i - 1][0], list[i][1] - list[i - 1][1]));
  return list.map(([x, y, p, v], i) => [x, y, ends.at(answer(kind, p, v, real), far[i], far.at(-1))]);
}
