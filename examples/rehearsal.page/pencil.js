/* What the conductor's pencil draws over the engraving, in the engraving's own units. A
 * mark is gone over once more for each week it came back, and its line is drawn from its
 * id, so it is the same line at every redraw. */

function hand(seed) {
  let state = 2166136261;
  for (const letter of seed) state = Math.imul(state ^ letter.charCodeAt(0), 16777619);
  return () => {
    state = Math.imul(state ^ (state >>> 15), 2246822507);
    state = Math.imul(state ^ (state >>> 13), 3266489909);
    return ((state >>> 0) % 10000) / 5000 - 1;
  };
}

/** A stretch of bars as the systems it crosses, each with the box of its staves and, for
 *  `voices`, the height of their notes. */
export function stretches(layout, from, to, voices = "") {
  const found = [];
  for (const [bar, system, left, right, , heads] of layout.bars) {
    if (bar < from || bar > to) continue;
    let piece = found.at(-1);
    if (piece?.system !== system) {
      const [top, bottom] = layout.systems[system];
      piece = { system, left, right, top, bottom, high: Infinity, low: -Infinity };
      found.push(piece);
    }
    piece.right = right;
    for (const voice of voices) {
      if (!heads[voice]) continue;
      piece.high = Math.min(piece.high, heads[voice][0]);
      piece.low = Math.max(piece.low, heads[voice][1]);
    }
  }
  for (const piece of found)
    if (piece.high === Infinity)
      Object.assign(piece, { high: piece.top, low: piece.bottom });
  return found;
}

/** A lasso round one stretch, gone over `times` times. */
export function lasso({ left, right, high, low }, seed, times) {
  const next = hand(seed);
  const x = (left + right) / 2;
  const y = (high + low) / 2;
  const w = (right - left) / 2 + 40;
  const h = (low - high) / 2 + 270;
  const lines = [];
  for (let turn = 0; turn < times; turn++) {
    const off = () => next() * (45 + turn * 28);
    const tilt = next() * 60;
    const p = (a, b) =>
      `${Math.round(x + a * w + off())} ${Math.round(y + b * h + a * tilt + off())}`;
    // A lasso starts and ends near its upper left, the ends passing each other.
    const flat = Math.max(0.55, 1 - 700 / w);
    lines.push(
      `M${p(-flat - 0.12, -0.78)}` +
        `C${p(-flat * 0.6, -1.12)} ${p(flat * 0.7, -1.1)} ${p(flat, -0.92)}` +
        `C${p(1.05, -0.7)} ${p(1.07, 0.6)} ${p(flat, 0.9)}` +
        `C${p(flat * 0.6, 1.12)} ${p(-flat * 0.6, 1.1)} ${p(-flat, 0.92)}` +
        `C${p(-1.06, 0.66)} ${p(-1.05, -0.6)} ${p(-flat + 0.08, -1.02)}`,
    );
  }
  return lines.join("");
}

/** A line over a stretch with its ends turned down. */
export function over({ left, right, top }, seed) {
  const next = hand(seed);
  const y = top - 330;
  const n = () => Math.round(next() * 35);
  return `M${left + 30} ${y + 150 + n()}L${left + 40 + n()} ${y + n()}C${left + (right - left) / 3} ${y - 40 + n()} ${left + (2 * (right - left)) / 3} ${y + 40 + n()} ${right - 40 + n()} ${y + n()}L${right - 30} ${y + 150 + n()}`;
}

/** Square brackets round a stretch, open where it runs on to another line. */
export function brackets(parts, seed) {
  const next = hand(seed);
  const n = (size = 25) => Math.round(next() * size);
  return parts
    .map(({ left, right, top, bottom }, i) => {
      const [y, z] = [top - 180, bottom + 180];
      const opens = `M${left + 150 + n()} ${y + n()}L${left + 10 + n()} ${y + n()}L${left + 10 + n()} ${z + n()}L${left + 150 + n()} ${z + n()}`;
      const closes = `M${right - 190 + n()} ${y + n()}L${right - 10 + n()} ${y + n()}L${right - 10 + n()} ${z + n()}L${right - 190 + n()} ${z + n()}`;
      return (i ? "" : opens) + (i === parts.length - 1 ? closes : "");
    })
    .join("");
}

/** How much of two boxes, each [left, top, right, bottom], they share. */
export const overlap = (a, b) =>
  Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) *
  Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));

/** The boxes the engraving's notes fill, in pixels at `scale`. */
export function inked(layout, scale) {
  return layout.bars.flatMap(([, , left, right, , , slices]) =>
    slices.map(([top, bottom], i) => [
      (left + ((right - left) * i) / 4) * scale,
      top * scale,
      (left + ((right - left) * (i + 1)) / 4) * scale,
      bottom * scale,
    ]),
  );
}

/** Places words written over or under the staves: none covers another, and each stands
 *  as near the place it asks for as it can without lying on the notes. */
export function settle(words, width, ink) {
  const taken = [];
  const shifts = [0, 24, -24, 48, -48, 80, -80, 120, -120, 170, -170, 230, -230];
  return words.map((word) => {
    let best = null;
    for (const line of [0, 0.2, 0.4, 0.6, 0.8, 1, 1.3, -0.2, -0.4])
      for (const shift of shifts) {
        const x = Math.max(0, Math.min(word.x + shift, width - word.wide));
        const y = word.y + word.away * line * word.tall;
        const box = [x - 4, y + 2, x + word.wide + 4, y + word.tall - 2];
        const hit = taken.reduce((sum, other) => sum + overlap(box, other), 0);
        const on = ink.reduce((sum, other) => sum + overlap(box, other), 0);
        const cost =
          hit * 60 + on * 3 + (Math.abs(x - word.x) + Math.abs(line) * word.tall) * 4;
        if (!best || cost < best.cost) best = { cost, x, y, box };
      }
    taken.push(best.box);
    // Two that touch keep 24px each to be pressed in.
    const { x, box } = best;
    const near = taken.find(
      ([left, top, right]) =>
        top !== box[1] &&
        right > box[0] &&
        left < box[2] &&
        Math.abs(top - box[1]) < 24,
    );
    const y = near ? near[1] - 2 + Math.sign(box[1] - near[1]) * 24 : best.y;
    return { ...word, x, y };
  });
}
