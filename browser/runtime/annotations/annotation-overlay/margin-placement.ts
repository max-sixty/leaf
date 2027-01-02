/* Where a margin row stands, folded from rectangles the layout pass has already read.

   A row stands in one of two postures. In the rail it hangs off the column, in the strip
   the page reserves beside it, clear of any wide block running under the rail
   (`placeRailRow`). As a pin it stands over the page by its target, on the first seat
   touching the target that covers nothing (`placeRow`). Nothing here moves the page's
   content: a row's posture, seat and push are the row's own geometry.
   The layout pass writes the seat as the row's `margin-left` and `margin-top`, which
   stand it in its lane's grid cell (annotation-theme.css, at .lf-margin-cluster); only
   the carrier a row stands in is anchor-positioned.

   The layout pass (`margin-layout.js`) reads every rectangle first, asks these folds, and
   then writes. Each fold answers from its arguments alone, so `tests/runtime/` runs them
   without a browser. */

import { clamp, overlapsAcross, shifted, union } from "../../lib/rect.js";
import { overlaps } from "../../shared/rect.js";

import type { Box } from "../../base/box.js";

/** How far something has moved, or stands off, across and down the page. */
export type Move = { x: number; y: number };
/** What a rect overlaps first, if anything. */
type Blocked = (rect: Box) => Box | undefined;
export type SeatSet = {
  before: readonly (Box | null)[];
  home: Box;
  after: readonly (Box | null)[];
  along: readonly Box[];
  /** The target's own union box, bounding horizontal slides so no seat leaves the target. */
  span?: Box | undefined;
  /** Seat outside the target's left edge (when clear of neighbor blocks). */
  outsideLeft?: Box | null | undefined;
  /** Seats in the margin beside the block holding a run of words, nearest the words'
   *  line first. Absent where the target is no run of words in a block. */
  aside?: readonly Box[] | undefined;
};
/** Whether a row holds a question's answers the user has yet to choose between, or what
 *  a settled one leaves, as a decided change's Undo; null where it holds neither. */
export type RowAnswers = "waiting" | "settled" | null;
export type Row = {
  rect: Box;
  answers?: RowAnswers;
  came?: number | undefined;
  held?: boolean | Box | null;
};
export type Pin = {
  came?: number | undefined;
  held: Box | null;
  seats: SeatSet;
  floor: number;
  cover: readonly Box[];
  words: readonly Box[];
  controls: readonly Box[];
  bounds: Box;
  folds: { seats: SeatSet; open: number } | null;
  folded: boolean;
  level?: boolean;
  /** Vertical reach margin around the visible face (non-zero on coarse-pointer touch). */
  inset?: number;
};

// A row stands in the rail when the page has one, the rail stands beside the box that
// scrolls its target (the document, or a scrollable block in its flow; never a pane), and
// its block does not reach into the rail. A block grown past the rail's inner edge by
// more than half a marker would stand under a rail marker, so its row stands on it as a
// pin instead: the figure keeps its shape and the comment lands on what it is about.
export function rowPlacement({
  railStands,
  besideRail,
  blockRight,
  railInner,
  half,
}: {
  railStands: boolean;
  besideRail: boolean;
  blockRight: number;
  railInner: number;
  half: number;
}) {
  if (!railStands || !besideRail) return "pin";
  return blockRight - half > railInner ? "pin" : "rail";
}

// The final footprints already placed in the shared seating order, held in order of
// their tops, so each question a row asks reads only the footprints level with the
// rectangle it names. Every pass seats every row, so a row scanning every footprint
// seated before it would make a pass grow with the square of the rows; read this way,
// a pass grows with the rows times the logarithm of their number (root `AGENTS.md`,
// "Responsiveness"). Footprints with the same top keep the order they were seated in.
export class Footprints {
  // Each footprint with its turn in the seating order, in order of their tops.
  #placed: { box: Box; seq: number }[] = [];
  #tallest = 0;
  constructor(boxes: Iterable<Box> = []) {
    for (const box of boxes) this.add(box);
  }
  add(box: Box) {
    const placed = this.#placed;
    placed.splice(this.#after(box.top), 0, { box, seq: placed.length });
    this.#tallest = Math.max(this.#tallest, box.bottom - box.top);
  }
  // The footprints in order of their tops, from the first whose bottom can reach below
  // `top`: none before it stands lower than `top`.
  *from(top: number) {
    for (const { box } of this.#reaching(top)) yield box;
  }
  // Of the footprints `rect` overlaps, the one seated first, or undefined: the one a
  // scan in the order they were seated meets first.
  hit(rect: Box) {
    let first: { box: Box; seq: number } | undefined;
    for (const footprint of this.#reaching(rect.top)) {
      if (footprint.box.top >= rect.bottom) break;
      if (overlaps(footprint.box, rect) && (!first || footprint.seq < first.seq))
        first = footprint;
    }
    return first?.box;
  }
  *#reaching(top: number) {
    const placed = this.#placed;
    for (let at = this.#after(top - this.#tallest - 1); at < placed.length; at += 1)
      yield placed[at]!;
  }
  // The index after every footprint whose top is no lower than `top`.
  #after(top: number) {
    const placed = this.#placed;
    let low = 0;
    let high = placed.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (placed[middle]!.box.top <= top) low = middle + 1;
      else high = middle;
    }
    return low;
  }
}

// A rail row that has no place level with its line is pushed down past the occupied
// footprints, where the page leaves room below (`placeRailRow`). The layout owns the shared seating order
// (`inSeatingOrder`); bands across the page do not collide. Pins use `placeRow`: packing a chosen pin again could move it into words.
// `occupied` holds the final footprints already placed in the shared seating order,
// including revealed held labels. Later rows in either posture avoid those footprints.
//
// A row supplies `{ rect, held, pushed }`: its rect the one it takes with
// no push, `came` the layout pass it came at, and `pushed` the push it stands at now. A
// held row is packed from where it stands, its rect pushed by `pushed`, so holding a row
// that stands pushed leaves it there; every other row is packed from its rect, and comes
// back up as the room above it frees. The answer is this row's push. A push only ever
// moves the row down, so the footprints from where it starts are read in order of their
// tops until one stands wholly below it.
export function packRow(
  {
    rect,
    held,
    pushed = 0,
  }: Pick<Row, "rect" | "held"> & { pushed?: number | undefined },
  gap: number,
  occupied: Footprints,
) {
  const height = rect.bottom - rect.top;
  let top = rect.top + (held ? pushed : 0);
  for (const box of occupied.from(top - gap)) {
    if (box.top - gap >= top + height) break;
    if (overlapsAcross(box, rect) && top < box.bottom + gap) top = box.bottom + gap;
  }
  return top - rect.top;
}

// The row a rail row's place meets first, `gap` kept over and under each.
const near =
  (occupied: Footprints, gap: number): Blocked =>
  (seat) =>
    occupied.hit({ ...seat, top: seat.top - gap, bottom: seat.bottom + gap });
/** The first free place level with `seat`, from there rightward, or null where the window
 *  ends (`shell`) first. */
export const levelPlace = (
  seat: Box,
  occupied: Footprints,
  gap: number,
  shell: number,
) => slid(seat, near(occupied, gap), gap, "right", shell);

// Where a rail row stands, its footprint as it will be drawn. A comment's marker reads as
// the comment on the line it stands level with, so it takes the first free place to the
// right there. So does a decided change's Undo. A change's answers, which one press
// settles, stack below the change's line instead, and so does any row the window has no
// room for beside its line.
//
// The rail covers nothing of the page, and a block wider than the column, such as a
// table, can run under it above or below the row's own. Where stacking would push a row
// over one, the row takes the nearest place below its line in a column to the right, or
// else the nearest above, and never one past such a block. Where none is clear it stands
// where packing put it.
//
// `coverIn` answers what the page shows across a band of the rail, and `highest` the top
// no row stands above. Both are asked only of a row whose first place another has, and
// only as far as it needs.
//
// A held row stays where it stands (`pushed`), though one widened by its options steps
// back from the shell.
export function placeRailRow(
  {
    rect,
    held,
    pushed,
    answers,
  }: {
    rect: Box;
    held: boolean;
    pushed?: Move | undefined;
    answers?: RowAnswers;
  },
  {
    gap,
    occupied,
    shell,
    coverIn,
    highest,
  }: {
    gap: number;
    occupied: Footprints;
    shell: number;
    coverIn: (band: Pick<Box, "top" | "bottom">) => readonly Box[];
    highest: () => number;
  },
): Box {
  const at = (x: number) => shifted(rect, Math.min(x, shell - rect.right), 0);
  const packed = (from: Box) =>
    shifted(from, 0, packRow({ rect: from, held, pushed: pushed?.y }, gap, occupied));
  // Whether the page shows nothing in the column from a row's line to `seat`.
  const clears = (cover: readonly Box[], seat: Box, line: Box) =>
    !cover.some((box) =>
      overlaps(box, {
        ...seat,
        top: Math.min(seat.top, line.top),
        bottom: Math.max(seat.bottom, line.bottom),
      }),
    );
  const level = at((held && pushed?.x) || 0);
  if (answers === "settled" || (!answers && !held)) {
    const place = shifted(level, 0, (held && pushed?.y) || 0);
    const beside = levelPlace(place, occupied, gap, shell);
    if (
      beside &&
      (beside.left === place.left || clears(coverIn(beside), beside, beside))
    )
      return beside;
  }
  const first = packed(level);
  if (held || first.top === level.top) return first;
  const below = coverIn({ top: level.top, bottom: first.bottom });
  if (clears(below, first, level)) return first;
  const columns = [level];
  const pitch = rect.right - rect.left + gap;
  for (let x = pitch; rect.right + x <= shell; x += pitch) columns.push(at(x));
  for (const from of columns.slice(1)) {
    const seat = packed(from);
    if (seat.bottom <= first.bottom && clears(below, seat, level)) return seat;
  }
  const top = highest();
  const over = coverIn({ top, bottom: level.bottom });
  let above: Box | null = null;
  for (const from of columns) {
    const seat = slid(from, near(occupied, gap), gap, "up", top);
    if (seat && seat.top > (above?.top ?? -Infinity) && clears(over, seat, level))
      above = seat;
  }
  return above ?? first;
}

// The pass each row came at, carried from the last pass's answer (`previous`) to this
// one's. Each of this pass's rows is `{ row, at }`: the row's node and what it stands by,
// its target or the row inside it a comment pointed at, or null where it has no target
// shown. A row is news, coming at `pass`, only when neither the row nor what it stands by
// was there at the last pass: the projection builds a row again when an edit shifts an
// id-less target's path, and a renderer or a revision replaces a target's node under the
// same key, and neither is news. A row hidden and shown again keeps the pass it came at,
// and what has no row at this pass is forgotten, so a row it gains later is news. The
// answer maps each row, and what each stands by, to the pass it came at.
export function arrivals<K>(
  previous: ReadonlyMap<K, number>,
  rows: readonly { row: K; at: K | null }[],
  pass: number,
) {
  const next = new Map<K, number>();
  for (const { row, at } of rows) {
    const first =
      previous.get(row) ?? (at === null ? undefined : previous.get(at)) ?? pass;
    next.set(row, first);
    if (at) next.set(at, first);
  }
  return next;
}

// The order rows take their places in, each yielding to those before it. A row the user
// holds (`held`: under the pointer, with focus in it, or with its thread card open) comes
// first, so no row pushes it out from under the press or moves the card it opened. Then
// the rows whose press answers a question (`answers`), as a suggestion's Accept and
// Reject do, from the top whenever each came: one pushed down beside another change is
// pressed for that change, while a comment's marker pushed down still opens on the words
// it quotes. Then what settled ones leave, the one the user holds first. A decided
// change's Undo is held as soon as it is pressed for, and its words may have gone, which
// brings the next change up level with it, so holding it doesn't put it before a pair
// still waiting. Then the rest by the pass each came at, the earliest first (`came`), so a
// row that has just come takes the room those already there leave rather than moving
// them. Then from the top, which is how rows that came together, as a page's do at load,
// take their places.
const seatingRank = ({ held, answers }: Row) => {
  if (answers === "settled") return held ? 2 : 3;
  if (held) return 0;
  return answers ? 1 : 4;
};
export const inSeatingOrder = <R extends Row>(rows: readonly R[]) =>
  [...rows].sort(
    (a, b) =>
      seatingRank(a) - seatingRank(b) ||
      (a.answers ? 0 : (a.came ?? 0) - (b.came ?? 0)) ||
      a.rect.top - b.rect.top,
  );

// The seats outside a part's edges, `size` wide and `height` tall, each null where it isn't
// offered (`candidatesBy`): `right` at its top, and `left` at `top`.
export const sidesOf = ({
  size,
  height,
  gap,
  bounds,
  lane,
  beside,
}: {
  size: number;
  height: number;
  gap: number;
  bounds: Box;
  lane: Pick<Box, "left" | "right">;
  beside: (rect: Box) => boolean;
}) => {
  const meetsLane = (left: number) => left < lane.right && lane.left < left + size;
  return {
    right(part: Box, passage = false) {
      const near = part.right + gap;
      const left = meetsLane(near) ? lane.right + gap : near;
      const edge = {
        left,
        right: left + size,
        top: part.top,
        bottom: part.top + height,
      };
      // A passage's highlight identifies its words even where the clip makes
      // the marker straddle their edge. Other subjects keep the outside seat.
      const seat = passage ? boundedHome(edge, bounds) : edge;
      const level = {
        ...seat,
        left: Math.min(near, seat.left),
        top: Math.max(seat.top, part.top),
        bottom: Math.min(seat.bottom, part.bottom),
      };
      return seat.right < part.left ||
        meetsLane(seat.left) ||
        level.bottom <= level.top ||
        beside(level)
        ? null
        : seat;
    },
    // Past the part's left edge, or beyond the lane there, offered when no neighbor block
    // stands level with it: lets a crowded row use a left gutter beside itself without
    // sliding across the viewport away from the target. In a gutter with no room past the
    // lane it stands in the lane: `placeRow` asks for this seat only when no other is
    // clear, and a bar behind the pin costs less than a pin over the row.
    left(part: Box, top = part.top) {
      const near = part.left - gap - size;
      const beyond = lane.left - gap - size;
      const left = meetsLane(near) && beyond >= bounds.left ? beyond : near;
      const seat = { left, right: left + size, top, bottom: top + height };
      const level = {
        ...seat,
        right: near + size,
        top: Math.max(seat.top, part.top),
        bottom: Math.min(seat.bottom, part.bottom),
      };
      return level.bottom <= level.top || beside(level) ? null : seat;
    },
  };
};

// The seats by one subject, in the order a pin takes them, `size` wide and as tall as
// `home`, the pin's seat inside the subject's top-right corner, `gap` from the subject
// where they stand off it; `parts` are the subject's boxes, `inline` whether it is a
// run of words, which adds the seat after its last word, and `passage` whether the
// above seat hangs off quoted words. `cover` is what a pin keeps off, and `beside` says
// whether another block stands across a rect (pin-placement.js, `coverIn`). `lane` is where
// the target's bars stand (features/margin-bars.js, `barLane`): a seat beside the subject
// that would meet it stands `gap` beyond it instead, whether or not a bar stands there,
// and is offered only where no other block stands in the room it passes (`outsideLeft`
// says what a gutter with no room there does).
//
// A seat outside the subject, beside its corner or its last word, is offered only where
// no other block stands level with the part it stands by: a pin in a neighbor's box
// reads as the neighbor's, as a card's pin in the gap between board columns reads as
// the next column's card. Only the seat's span level with that part is asked, since a
// pin is taller than a line and its foot overhangs the block below, where it reads as
// the line's still. A seat not offered is null; `home` names the inside one.
//
// `along` holds the places level with `home` on the subject's own width, just left and
// just right of each thing in `cover` there, nearest `home` first, which `placeRow`
// ranks where no seat is clear: a crowded row's pin finds the end of its meter there.
export function candidatesBy(
  parts: readonly Box[],
  home: Box,
  inline: boolean,
  passage: boolean,
  {
    cover,
    beside,
  }: {
    cover: readonly Box[];
    beside: (rect: Box) => boolean;
  },
  {
    size,
    gap,
    inset,
    bounds,
    lane,
    floor = Infinity,
  }: {
    size: number;
    gap: number;
    inset: number;
    bounds: Box;
    lane: Pick<Box, "left" | "right">;
    floor?: number;
  },
): SeatSet {
  const height = home.bottom - home.top;
  const box = union(parts) ?? home;
  const end = parts.at(-1);
  const sides = sidesOf({ size, height, gap, bounds, lane, beside });
  // Measure below the subject's foot. A short subject's home is taller than
  // the subject itself and its foot would skip the block immediately below it.
  const under = {
    left: Math.min(home.left, box.left),
    right: home.right,
    top: box.bottom + gap,
    bottom: box.bottom + gap + height,
  };
  // A passage's highlight identifies its last word, even beside another line.
  // A block's pin below it reads as that block's only where the band is empty.
  const endRight = Math.min(end?.right ?? home.right, bounds.right);
  const below =
    passage && end
      ? { ...under, left: endRight - size, right: endRight }
      : box.bottom <= floor && !cover.some((box) => overlaps(box, under))
        ? { ...under, left: home.right - size }
        : null;
  const along = cover
    .filter((other) => other.bottom > home.top && other.top < home.top + height)
    .flatMap((other) => [other.left - gap - size, other.right + gap])
    .filter(
      (left) =>
        left >= Math.max(box.left, bounds.left) &&
        left + size <= Math.min(home.right, bounds.right),
    )
    .sort((a, b) => b - a)
    .map((left) => ({
      left,
      right: left + size,
      top: home.top,
      bottom: home.top + height,
    }));
  const aboveCorner = {
    left: passage ? box.right - inset : home.right - size,
    right: passage ? box.right - inset + size : home.right,
    top: box.top - gap - height,
    bottom: box.top - gap,
  };
  // When cover sits at the `above` corner (a group's top-right mark beside its heading,
  // or a heading's trailing words), slide left along that band into clear room over the
  // target.
  const above =
    (!passage &&
      cover.some((other) => overlaps(other, aboveCorner)) &&
      slid(
        aboveCorner,
        (rect) => cover.find((other) => overlaps(other, rect)),
        gap,
        "left",
        Math.max(box.left, bounds.left),
      )) ||
    aboveCorner;
  // Where another block stands within the gap over the target, as the row above does in a
  // table, the seat above is in that block and reads as its pin.
  const touched = beside({ ...above, top: above.bottom, bottom: box.top });
  return {
    before: [
      sides.right(box, passage),
      ...(inline && end ? [sides.right(end, passage)] : []),
    ],
    home: { ...home, left: home.right - size },
    along,
    after: [touched ? null : above, below],
    span: box,
    outsideLeft: sides.left(box, home.top),
  };
}

// Where one pin stands among the footprints the layout has already seated. It
// offers its seats in the order it prefers them (`seats`, pin-placement.js says
// which), and takes the first that covers nothing (`pinSpot`). Its home seat
// stands for the first spot down the target's right edge, as far as the target's
// `floor`, that clears what is there: the empty end of a line below a full one.
//
// A pin is meant to read as its target's, so every seat touches the target, or the lane
// its bars stand in, or stands level with it beside the block that holds it. Its corner seat slid left along the target's top, past the controls,
// pins and words there, to the first room that covers nothing, is one more clear seat,
// tried after the others: beside an option's mark, in the room its title leaves, rather
// than over the heading above.
// A pin for a run of words, whose block leaves it a margin, then stands there, level with
// its words (`aside`).
// Where no seat is clear, the pin still stands by its target rather than wandering off
// to room elsewhere on the page, and the reader hides annotations to see what it covers.
// It takes, of the places by its target that cover no control (where a press would
// reach the pin instead), the one that covers the least of the words pins are for
// (`deciding`), then the fewest other words, and of those the least of the rest
// (`leastCovering`): a pin over a meter's end beats one over the figure beside it, and
// one over the end of a heading's line beats one over a paragraph. The
// places are its seats, in their order, then the places along the target's top beside
// each thing that covers it (`candidatesBy`, `along`), then the corner pushed below any pin
// already seated there, as a short list item's pin stands below its neighbor's rather
// than over its words; the first wins a tie. The pushed seat competes only while it ends
// within one pin's height of `floor`, the room `cover` was read from, so what it covers
// is known. Failing all, the corner slid left past the controls and pins alone, which
// may leave the target's width, then the corner pushed below anyway, or the corner
// itself.
//
// A held pin keeps the rect it holds: unfolding its options widens it, and a seat taken
// again at that width could move the control the user is pressing. It is seated first,
// so no other pin takes its room, but for a decided change's Undo, which is seated again
// where a pair still waiting has taken it (`inSeatingOrder`). A held seat that no longer fits the current bounds is
// seated again, so narrowing a window keeps its controls reachable.
//
// A pin that finds no clear seat for its resting face stands folded where it can fold:
// one control, its options' toggle, seated as any pin is at that size, so it takes room
// the whole face could not. Held open, a folded pin spreads leftward from the toggle
// over whatever stands beside it, and every other pin keeps to its toggle, so opening it
// moves nothing the user sees but the pin itself. So that every action it opens to lands
// inside `bounds`, the toggle is seated only where the open width fits to its left: the
// search's bounds give up that width on the left.
//
// A pin kept `level` on a block of preformatted lines, such as a code block, has its
// home seat alone (pin-placement.js says where): seats beside words that reach as far as
// their neighbors' leave the line, and a seat slid left past the words lands at the
// window's edge. It stands there whatever words it covers, as Copy covers the first
// line's last ones, or where a control or a pin already seated stands there, slid left
// past those alone, so a line's pin stays level with its line.
//
// Each pin is `{ held, seats, floor, cover, words, controls, bounds, folds, folded,
// level }`: `held` the rect it holds or null, `seats` its candidate rects, null where one
// is not offered, `home` the nonnull one inside its target's corner, and `floor` the
// lowest bottom the pin searches down to (capped at half the scroller's height by
// pin-placement.js), `cover` what it keeps off (words, controls, drawings), `words` and
// `controls` the words and the controls among them, `folds` the same pin folded,
// `{ seats, open }` with `open` its width opened, where it can fold, and `folded`
// whether it stands folded now, which a held pin keeps. `occupied` holds the final
// footprints already placed, which every pin keeps off as it does a pin seated before it.
// The answer is its seat, `{ rect, folded }`.
export function placeRow(
  pin: Pin,
  {
    gap,
    occupied,
    deciding = () => [],
  }: {
    gap: number;
    occupied: Footprints;
    /** The words the pins in this one's block are for, read only where no seat is clear. */
    deciding?: () => readonly Box[];
  },
) {
  // What a rect overlaps first: one of `own`, the pin's own room, else a footprint.
  const blocking =
    (own: readonly Box[]): Blocked =>
    (rect) =>
      own.find((box) => overlaps(box, rect)) ?? occupied.hit(rect);
  if (pin.level) {
    const home = boundedHome(pin.seats.home, pin.bounds);
    const pressed = blocking(pin.controls);
    const rect =
      (pin.held && inside(pin.held, pin.bounds) ? pin.held : null) ??
      leastCovering([home], [], pressed, pin.bounds) ??
      slid(home, pressed, gap, "left", pin.bounds.left) ??
      home;
    return { rect, folded: false };
  }
  const open = { seats: pin.seats, bounds: pin.bounds, folded: false };
  const fold = pin.folds;
  const closed = fold && {
    seats: fold.seats,
    bounds: {
      ...pin.bounds,
      left: Math.min(
        pin.bounds.left + fold.open - (fold.seats.home.right - fold.seats.home.left),
        pin.bounds.right - (fold.seats.home.right - fold.seats.home.left),
      ),
    },
    folded: true,
  };
  let posture = pin.folded && closed ? closed : open;
  const held = pin.held && {
    ...pin.held,
    left: posture.folded
      ? pin.held.right - (posture.seats.home.right - posture.seats.home.left)
      : pin.held.left,
  };
  let rect = held && inside(held, posture.bounds) && !occupied.hit(held) ? held : null;
  const avoiding = blocking(pin.cover);
  const pressed = blocking(pin.controls);
  const cornerHit = (seats: SeatSet) =>
    pin.controls.find((box) => overlaps(box, seats.home));
  // Align a pin sliding left beside a corner control (such as a group's Thread button)
  // to that control's vertical center, keeping its visible face inside the target's span.
  const alignedWith = (home: Box, hit: Box | undefined, bounds: Box, span?: Box) => {
    const start = boundedHome(home, bounds);
    if (!hit) return start;
    const h = start.bottom - start.top;
    const reach = pin.inset ?? 0;
    const minTop = Math.max(bounds.top, start.top - reach);
    const maxTop = Math.max(
      minTop,
      Math.min(bounds.bottom - h, (span?.bottom ?? Infinity) - h + reach),
    );
    const top = clamp((hit.top + hit.bottom - h) / 2, minTop, maxTop);
    return { ...start, top, bottom: top + h };
  };
  // Horizontal slides stay within the target's own width (`span.left`) so a pin never
  // detaches across the viewport from what it marks.
  const leftLimit = (seats: SeatSet, bounds: Box) =>
    seats.span ? Math.max(seats.span.left, bounds.left) : bounds.left;
  const asideOf = (seats: SeatSet, bounds: Box, past: Blocked = pressed, hit?: Box) => {
    const limit = leftLimit(seats, bounds);
    return (
      (hit &&
        slid(
          alignedWith(seats.home, hit, bounds, seats.span),
          past,
          gap,
          "left",
          limit,
        )) ||
      slid(boundedHome(seats.home, bounds), past, gap, "left", limit)
    );
  };
  const lowered = (seats: SeatSet, bounds: Box) => {
    const hit = cornerHit(seats);
    return [
      ...seats.before,
      // When a page control sits in the target's top-right corner, slide left along the
      // top line beside it before dropping down the right edge (leaving words-only corners
      // to step down to a shorter second line, and folded pins to fit the corner first).
      ...(hit && (!closed || cornerHit(closed.seats))
        ? [asideOf(seats, bounds, avoiding, hit)]
        : []),
      slid(seats.home, avoiding, gap, "down", pin.floor),
      ...seats.after,
    ];
  };
  const clearAside = (seats: SeatSet, bounds: Box) =>
    pinSpot(
      [
        asideOf(seats, bounds, avoiding, cornerHit(seats)),
        seats.outsideLeft ?? null,
        ...(seats.aside ?? []),
      ],
      avoiding,
      bounds,
    );
  const take = (next: typeof open, seat: Box | null) => {
    if (!seat) return false;
    posture = next;
    rect = seat;
    return true;
  };
  if (
    !rect &&
    !take(open, pinSpot(lowered(open.seats, open.bounds), avoiding, open.bounds)) &&
    !(
      closed &&
      take(
        closed,
        pinSpot(lowered(closed.seats, closed.bounds), avoiding, closed.bounds),
      )
    ) &&
    !take(open, clearAside(open.seats, open.bounds)) &&
    !(closed && take(closed, clearAside(closed.seats, closed.bounds)))
  )
    posture = closed ?? open;
  const { seats, bounds, folded } = posture;
  const choices = [...seats.before, seats.home, ...seats.after];
  const corner = boundedHome(seats.home, bounds);
  if (!rect) {
    const push = packRow({ rect: corner }, gap, occupied);
    const below = { ...corner, top: corner.top + push, bottom: corner.bottom + push };
    const read = below.bottom <= pin.floor + gap + (corner.bottom - corner.top);
    rect =
      leastCovering(
        [
          // A run of words' places are brought inside the bounds, which an opened fold
          // narrows, so one beside the words still counts. Any other target's are passed
          // over there, since brought in one would straddle the target's edge.
          ...(seats.aside
            ? choices.map((seat) => seat && boundedHome(seat, bounds))
            : choices),
          ...seats.along,
          ...(read ? [below] : []),
        ],
        [deciding(), pin.words, pin.cover],
        pressed,
        bounds,
      ) ??
      pinSpot([asideOf(seats, bounds, pressed, cornerHit(seats))], pressed, bounds) ??
      (inside(below, bounds) ? below : corner);
  }
  return { rect, folded };
}

// The layout's record of a pin from an earlier pass, brought to where the page stands now
// (margin-layout.js, `seatings`): the window has scrolled `scroll` since, and what the pin
// read by its target has moved `move` across the page. Every positional field of `Pin`
// moves with both, so the pin keeps its seat beside its target, and a field added to it
// moves here. Only the bounds' sides move with the scroll alone, since they keep the pin
// from widening the page.
export function shiftedPin(pin: Pin, scroll: Move, move: Move = { x: 0, y: 0 }): Pin {
  const dx = scroll.x + move.x;
  const dy = scroll.y + move.y;
  const at = (box: Box) => shifted(box, dx, dy);
  const seatsAt = ({
    before,
    home,
    after,
    along,
    span,
    outsideLeft,
    aside,
  }: SeatSet) => ({
    before: before.map((seat) => seat && at(seat)),
    home: at(home),
    after: after.map((seat) => seat && at(seat)),
    along: along.map(at),
    ...(span ? { span: at(span) } : {}),
    ...(aside ? { aside: aside.map(at) } : {}),
    ...(outsideLeft !== undefined
      ? { outsideLeft: outsideLeft && at(outsideLeft) }
      : {}),
  });
  return {
    ...pin,
    held: pin.held && at(pin.held),
    seats: seatsAt(pin.seats),
    floor: pin.floor + dy,
    cover: pin.cover.map(at),
    words: pin.words.map(at),
    controls: pin.controls.map(at),
    bounds: shifted(pin.bounds, scroll.x, dy),
    folds: pin.folds && { ...pin.folds, seats: seatsAt(pin.folds.seats) },
  };
}

const inside = (rect: Box, bounds: Box) =>
  rect.left >= bounds.left &&
  rect.right <= bounds.right &&
  rect.top >= bounds.top &&
  rect.bottom <= bounds.bottom;

function boundedHome(home: Box, bounds: Box) {
  const width = home.right - home.left;
  const height = home.bottom - home.top;
  const left = clamp(home.left, bounds.left, bounds.right - width);
  const top = clamp(home.top, bounds.top, bounds.bottom - height);
  return { left, right: left + width, top, bottom: top + height };
}

// Of the offered `seats` inside `bounds` that `pressed` finds clear, the first of those
// that cover the least area of the first of `covers`, of those the least of the next, and
// so on, or null: a hidden figure misleads the reader, where a covered drawing's end
// only hides it.
function leastCovering(
  seats: readonly (Box | null)[],
  covers: readonly (readonly Box[])[],
  pressed: Blocked,
  bounds: Box,
) {
  const shared = (a: Box, b: Box) =>
    Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
    Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  const area = (boxes: readonly Box[], seat: Box) =>
    boxes.reduce((sum, box) => sum + shared(box, seat), 0);
  let best: Box | null = null;
  let least = covers.map(() => Infinity);
  for (const seat of seats) {
    if (!seat || !inside(seat, bounds) || pressed(seat)) continue;
    const covered = covers.map((boxes) => area(boxes, seat));
    const differs = covered.findIndex((covers, i) => covers !== least[i]);
    if (differs >= 0 && covered[differs]! < least[differs]!)
      [best, least] = [seat, covered];
  }
  return best;
}

// `seat` moved past each box `blocked` finds it overlapping, `left`, `right`, `up` or
// `down`, or null once it passes `limit`: the edge on that side it may not cross.
function slid(
  seat: Box,
  blocked: Blocked,
  gap: number,
  way: "left" | "right" | "up" | "down",
  limit: number,
) {
  let rect = seat;
  for (let hit: Box | undefined; (hit = blocked(rect));) {
    const width = rect.right - rect.left;
    const height = rect.bottom - rect.top;
    rect =
      way === "left"
        ? { ...rect, left: hit.left - gap - width, right: hit.left - gap }
        : way === "right"
          ? { ...rect, left: hit.right + gap, right: hit.right + gap + width }
          : way === "up"
            ? { ...rect, top: hit.top - gap - height, bottom: hit.top - gap }
            : { ...rect, top: hit.bottom + gap, bottom: hit.bottom + gap + height };
    if (
      way === "left"
        ? rect.left < limit
        : way === "up"
          ? rect.top < limit
          : (way === "right" ? rect.right : rect.bottom) > limit
    )
      return null;
  }
  return rect;
}

// The first of a pin's `seats` inside `bounds` that `blocked` finds clear, or null.
const pinSpot = (seats: readonly (Box | null)[], blocked: Blocked, bounds: Box) =>
  seats.find((seat) => seat && inside(seat, bounds) && !blocked(seat)) ?? null;
