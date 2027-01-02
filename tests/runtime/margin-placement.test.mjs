/* Where a margin row stands: rail or pin, and how far down.

   A 1440px window with the column's padding box ending at 1057, so the rail's inner edge
   is 1079 and a 32px marker's half is 16. */

import assert from "node:assert/strict";
import test from "node:test";

import { overlaps } from "/runtime/shared/rect.js";

import {
  Footprints,
  arrivals,
  inSeatingOrder,
  packRow,
  placeRailRow,
  rowPlacement,
  placeRow,
  candidatesBy,
  shiftedPin,
} from "/runtime/annotations/annotation-overlay/margin-placement.js";

const posture = (blockRight, over = {}) =>
  rowPlacement({
    railStands: true,
    besideRail: true,
    blockRight,
    railInner: 1079,
    half: 16,
    ...over,
  });

test("a row stands in the rail beside a block that stays in the column", () => {
  assert.equal(posture(1033), "rail");
  // A block reaching into the rail by less than half a marker keeps it.
  assert.equal(posture(1094), "rail");
});

test("a row whose block grows past the rail stands on the block as a pin", () => {
  assert.equal(posture(1300), "pin");
});

test("without a rail, or in a region the rail is not beside, every row is a pin", () => {
  assert.equal(posture(700, { railStands: false }), "pin");
  assert.equal(posture(700, { besideRail: false }), "pin");
});

const rect = (left, top, width = 37, height = 32) => ({
  left,
  right: left + width,
  top,
  bottom: top + height,
});

test("rows that would overlap are pushed below the one placed first", () => {
  const pushes = packRows(
    [
      { key: "b", rect: rect(1079, 110) },
      { key: "a", rect: rect(1079, 100) },
      { key: "c", rect: rect(1079, 300) },
    ],
    4,
  );
  assert.deepEqual(Object.fromEntries(pushes), { a: 0, b: 26, c: 0 });
});

test("rail rows in separate bands stay where they are", () => {
  const pushes = packRows(
    [
      { key: "rail", rect: rect(1079, 100) },
      { key: "aside", rect: rect(900, 100) },
    ],
    4,
  );
  assert.deepEqual(Object.fromEntries(pushes), { rail: 0, aside: 0 });
});

test("a row that came earlier keeps its place and one that has just come moves", () => {
  const pushes = packRows(
    [
      { key: "late", rect: rect(1079, 90), came: 2 },
      { key: "first", rect: rect(1079, 100), came: 1 },
    ],
    4,
  );
  assert.deepEqual(Object.fromEntries(pushes), { first: 0, late: 46 });
});

test("a question's answers stand by their words, whatever came before them", () => {
  const pushes = packRows(
    [
      { key: "comment", rect: rect(1079, 100), came: 1 },
      { key: "lower", rect: rect(1079, 120), came: 2, answers: "waiting" },
      { key: "upper", rect: rect(1079, 100), came: 3, answers: "waiting" },
    ],
    4,
  );
  assert.deepEqual(Object.fromEntries(pushes), { upper: 0, lower: 16, comment: 72 });
});

test("a settled change's Undo gives way to a pair still waiting, though the user holds it", () => {
  const pushes = packRows(
    [
      { key: "undo", rect: rect(1079, 100), held: true, answers: "settled" },
      { key: "older", rect: rect(1079, 95), answers: "settled" },
      { key: "pair", rect: rect(1079, 104), answers: "waiting" },
      { key: "comment", rect: rect(1079, 90) },
    ],
    4,
  );
  assert.equal(pushes.get("pair"), 0);
  assert.deepEqual(
    [...pushes].map(([key]) => key),
    ["pair", "undo", "older", "comment"],
  );
});

test("a held row is packed from where it stands, not from its home", () => {
  // Held where it was pushed to, `late` stays there, and `first` keeps its place too.
  const pushes = packRows(
    [
      { key: "late", rect: rect(1079, 90), came: 2, held: true, pushed: 46 },
      { key: "first", rect: rect(1079, 100), came: 1 },
    ],
    4,
  );
  assert.deepEqual(Object.fromEntries(pushes), { late: 46, first: 0 });
});

test("rows are packed from the top, so a push carries on down the stack", () => {
  const pushes = packRows(
    [
      { key: "a", rect: rect(1079, 100) },
      { key: "b", rect: rect(1079, 136) },
      { key: "c", rect: rect(1079, 104) },
    ],
    4,
  );
  // c goes under a, which is where b stands, so b goes under c.
  assert.deepEqual(Object.fromEntries(pushes), { a: 0, c: 32, b: 36 });
});

// The layout seats both postures in one shared order, carrying each final footprint.
const packRows = (rows, gap, occupied = []) => {
  const placed = new Footprints(occupied);
  return new Map(
    inSeatingOrder(rows).map((row) => {
      const push = packRow(row, gap, placed);
      placed.add({
        ...row.rect,
        top: row.rect.top + push,
        bottom: row.rect.bottom + push,
      });
      return [row.key, push];
    }),
  );
};

// Rows for the one line at 100, seated in turn round `cover`, what the page shows there.
const railPlaces = (count, cover, { shell = 1440, top = 0, answers } = {}) => {
  const occupied = new Footprints();
  return Array.from({ length: count }, () => {
    const seat = placeRailRow(
      { rect: rect(1079, 100), held: false, answers },
      { gap: 4, occupied, shell, coverIn: () => cover, highest: () => top },
    );
    occupied.add(seat);
    return [seat.left, seat.top];
  });
};
const wideTable = { left: 300, right: 1300, top: 170, bottom: 500 };

test("comments on one line stand level with it, clear of what stands beside the rail", () => {
  assert.deepEqual(railPlaces(3, [wideTable]), [
    [1079, 100],
    [1120, 100],
    [1161, 100],
  ]);
  const note = { left: 1118, right: 1300, top: 90, bottom: 400 };
  assert.deepEqual(railPlaces(2, [note]), [
    [1079, 100],
    [1079, 136],
  ]);
});

test("a change's answers stack below its line, clear of a wide block", () => {
  const answers = "waiting";
  assert.deepEqual(railPlaces(2, [], { answers })[1], [1079, 136]);
  assert.deepEqual(railPlaces(3, [wideTable], { answers }).slice(1), [
    [1079, 136],
    [1120, 100],
  ]);
});

test("rows the window has no room for beside their line stand below it, then above", () => {
  const narrow = { shell: 1160 };
  assert.deepEqual(railPlaces(6, [wideTable], narrow), [
    [1079, 100],
    [1120, 100],
    [1079, 136],
    [1120, 136],
    [1079, 64],
    [1120, 64],
  ]);
  // Neither past the page's top nor past a block above: packed below, as a last resort.
  const last = [1079, 172];
  assert.deepEqual(railPlaces(5, [wideTable], { ...narrow, top: 80 })[4], last);
  const above = { ...wideTable, top: 40, bottom: 90 };
  assert.deepEqual(railPlaces(5, [wideTable, above], narrow)[4], last);
});

// A card at a phone's width, 342px of column in a 390px window, and its pin's seats as
// the layout pass offers them for a 44px marker: just outside the card's top-right
// corner, just inside it, and just above it. The first stands past the window's edge.
const box = (left, top, right, bottom) => ({ left, top, right, bottom });
const outside = box(370, 100, 414, 144);
const edge = box(342, 100, 386, 144);
const corner = box(318, 100, 362, 144);
const above = box(322, 52, 366, 96);
const heading = box(24, 60, 366, 96);
const title = box(24, 104, 362, 140);
const action = box(300, 104, 362, 140);
const seatSet = (seats, along = []) => ({
  before: seats.slice(0, 1),
  home: seats[1],
  after: seats.slice(2),
  along,
});
const pin = (over = {}) => {
  const value = {
    key: "card",
    came: 1,
    held: null,
    seats: [outside, corner, above],
    corner: 1,
    floor: 144,
    cover: [],
    words: [],
    controls: [],
    bounds: box(4, -Infinity, 386, Infinity),
    folds: null,
    folded: false,
    ...over,
  };
  if (Array.isArray(value.seats)) value.seats = seatSet(value.seats);
  if (value.folds && Array.isArray(value.folds.seats))
    value.folds = { ...value.folds, seats: seatSet(value.folds.seats) };
  return value;
};
const seatRows = (pins, { gap, occupied = [], deciding }) => {
  const placed = new Footprints(occupied);
  return new Map(
    inSeatingOrder(pins.map((pin) => ({ ...pin, rect: pin.seats.home }))).map((pin) => {
      const seat = placeRow(pin, { gap, occupied: placed, deciding });
      placed.add(seat.rect);
      return [pin.key, seat];
    }),
  );
};
const seatOf = (...pins) => seatRows(pins, { gap: 4 });

test("a pin takes the first of its seats that stands inside its bounds and covers nothing", () => {
  assert.deepEqual(seatOf(pin({ bounds: box(4, 0, 500, 900) })).get("card"), {
    rect: outside,
    folded: false,
  });
  assert.deepEqual(seatOf(pin()).get("card"), { rect: corner, folded: false });
  assert.deepEqual(seatOf(pin({ cover: [title] })).get("card"), {
    rect: above,
    folded: false,
  });
});

test("a pin whose corner holds words takes the first clear spot down its target's edge", () => {
  // A taller target: its first line runs to the corner, its second ends short of it.
  const tall = pin({ floor: 300, cover: [title, box(24, 148, 200, 184)] });
  assert.deepEqual(seatOf(tall).get("card").rect, box(318, 144, 362, 188));
  // Below its floor is not the target's, so a short one takes the room above instead.
  assert.deepEqual(seatOf(pin({ cover: [title] })).get("card").rect, above);
});

test("with no clear seat, a pin stands over words but keeps off a control", () => {
  // The card's own words fill its corner, and the heading's the room above: the pin
  // takes whichever covers less, and passes over the seat past the window's edge.
  const crowded = { cover: [heading, title] };
  assert.deepEqual(seatOf(pin(crowded)).get("card").rect, corner);
  // A run of words' seat there is brought inside the window instead.
  const run = { ...seatSet([outside, corner, above]), aside: [] };
  assert.deepEqual(seatOf(pin({ ...crowded, seats: run })).get("card").rect, edge);
  const short = box(24, 60, 330, 96);
  assert.deepEqual(seatOf(pin({ cover: [short, title] })).get("card").rect, above);
  // A control at the corner, an option's mark beside a short title, slides the pin left
  // past it into the room the title leaves, rather than over the heading's words.
  assert.deepEqual(
    seatOf(pin({ cover: [heading, action], controls: [action] })).get("card").rect,
    box(252, 100, 296, 144),
  );
  // A title set right against the control leaves its room on its other side.
  const right = box(200, 104, 296, 140);
  assert.deepEqual(
    seatOf(pin({ cover: [heading, right, action], controls: [action] })).get("card")
      .rect,
    box(152, 100, 196, 144),
  );
  // Where the title runs from the control to the target's left edge, every room along
  // the top is words, and the pin takes the heading's end instead.
  const long = box(24, 104, 296, 140);
  assert.deepEqual(
    seatOf(pin({ cover: [heading, long, action], controls: [action] })).get("card")
      .rect,
    above,
  );
  // Controls in every seat slide the pin left along its target's top, past them.
  const buttons = [box(300, 40, 386, 150)];
  assert.deepEqual(
    seatOf(pin({ cover: buttons, controls: buttons })).get("card").rect,
    box(252, 100, 296, 144),
  );
  // A corner past the bounds' foot is brought inside them before it slides.
  const low = [box(300, 86, 386, 130)];
  assert.deepEqual(
    seatOf(pin({ cover: low, controls: low, bounds: box(4, -Infinity, 386, 130) })).get(
      "card",
    ).rect,
    box(252, 86, 296, 130),
  );
  // With no room left of them either, the pin keeps its corner, over the controls.
  const across = [box(4, 40, 386, 150)];
  assert.deepEqual(
    seatOf(pin({ cover: across, controls: across })).get("card").rect,
    corner,
  );
});

test("a pin that finds every seat taken by pins before it stands below them", () => {
  const filled = [box(4, 40, 386, 150)];
  const seats = seatOf(
    pin({ key: "first", cover: filled, controls: filled }),
    pin({ key: "second", came: 2, cover: filled, controls: filled }),
  );
  assert.deepEqual(seats.get("first").rect, corner);
  assert.deepEqual(seats.get("second").rect, box(318, 148, 362, 192));
  // The layout pass seats one pin at a time, handing over what is already placed.
  const alone = seatRows([pin({ cover: filled, controls: filled })], {
    gap: 4,
    occupied: [corner],
  });
  assert.deepEqual(alone.get("card").rect, box(318, 148, 362, 192));
  // A push that would leave the bounds keeps the corner instead.
  const short = seatRows(
    [pin({ cover: filled, controls: filled, bounds: box(4, 40, 386, 150) })],
    { gap: 4, occupied: [corner] },
  );
  assert.deepEqual(short.get("card").rect, corner);
});

test("a pin crowded off its seats takes the less covered of slid aside and pushed below", () => {
  // A pin already stands in the corner and a control above it; words run to 300px.
  const heading = box(24, 60, 366, 96);
  const words = box(24, 104, 300, 140);
  const crowded = (occupied) =>
    seatRows([pin({ cover: [heading, words], controls: [heading] })], {
      gap: 4,
      occupied,
    }).get("card").rect;
  // Slid left it would cover the words' end; pushed below the other pin, nothing.
  assert.deepEqual(crowded([corner]), box(318, 148, 362, 192));
  // Pushed past the room read below the target, what it covers is unknown, so the pin
  // takes the slid seat.
  assert.deepEqual(crowded([corner, box(318, 148, 362, 192)]), box(270, 100, 314, 144));
});

test("a pin with no clear seat stands beside its block, and never on the words it is for", () => {
  // Words fill every line, and the change is the end of one.
  const words = box(24, 52, 366, 196);
  const change = box(280, 100, 366, 130);
  const beside = box(-60, 100, -16, 144);
  const wide = box(-100, -Infinity, 386, Infinity);
  const crowded = {
    cover: [words],
    words: [words],
    bounds: wide,
  };
  const seats = {
    ...seatSet([null, corner, box(200, 52, 244, 96)]),
    span: words,
    aside: [beside],
  };
  const stood = (over) =>
    seatRows([pin({ ...crowded, ...over })], { gap: 4, deciding: () => [change] }).get(
      "card",
    ).rect;
  assert.deepEqual(stood({ seats }), beside);
  const line = box(200, 52, 244, 96);
  assert.deepEqual(stood({ seats: { ...seats, aside: [] } }), line);
});

test("a pin with no clear seat covers a drawing before any words", () => {
  // A table row: a label, a bar filling the room to its figure, and Ask in the corner,
  // with the row above's Ask above it. Each place along the row's top covers something.
  // Just left of Ask the pin would cover the least, but half of it is the figure, so it
  // takes the bar's end beside the figure.
  const label = box(24, 116, 40, 128);
  const bar = box(44, 104, 300, 140);
  const figure = box(304, 108, 326, 136);
  const ask = box(330, 104, 362, 140);
  const askAbove = box(330, 60, 362, 92);
  const cover = [label, bar, figure, ask, askAbove];
  const { along } = candidatesBy(
    [box(24, 100, 362, 144)],
    corner,
    false,
    false,
    { cover, controls: [], beside: () => false },
    {
      size: 44,
      gap: 4,
      inset: 0,
      bounds: box(4, -Infinity, 386, Infinity),
      lane: box(8, 0, 11, 0),
    },
  );
  const row = (words) =>
    pin({
      seats: seatSet([outside, corner, above], along),
      cover,
      words,
      controls: [ask, askAbove],
    });
  assert.deepEqual(
    seatOf(row([label, figure])).get("card").rect,
    box(256, 100, 300, 144),
  );
  // Ranked by area alone, it would stand over the figure.
  assert.deepEqual(seatOf(row([])).get("card").rect, box(282, 100, 326, 144));
});

// The same card's pin folded to its one control, opening leftward to 140px.
const folds = {
  seats: [outside, corner, above].map((seat) => ({ ...seat, left: seat.right - 44 })),
  open: 140,
};
const wide = (seat) => ({ ...seat, left: seat.right - 96 });

test("a pin with no clear seat for its face stands folded where one control finds one", () => {
  // The whole face would cover the card's Action and the heading's end above; the
  // toggle alone clears both, in the card's corner.
  const cover = [box(24, 60, 300, 96), box(250, 104, 300, 140)];
  const input = pin({
    seats: [outside, corner, above].map(wide),
    cover,
    controls: [cover[1]],
    folds,
  });
  assert.deepEqual(seatOf(input).get("card"), { rect: corner, folded: true });
});

test("a folded pin stands only where its opened actions stay inside its bounds", () => {
  const input = pin({
    seats: [outside, corner, above].map(wide),
    cover: [box(24, 40, 386, 150)],
    folds,
    bounds: box(200, -Infinity, 386, Infinity),
  });
  // Every seat covers words, so the toggle takes the first whose opened actions stay
  // inside the bounds, over those words.
  const seat = seatOf(input).get("card");
  assert.deepEqual(seat, { rect: corner, folded: true });
  assert.ok(seat.rect.right - folds.open >= 200, JSON.stringify(seat));
});

test("a seat the layout pass does not offer is passed over, at either size", () => {
  // The outside seat is not offered, as where another block stands beside the card.
  assert.deepEqual(
    seatOf(pin({ seats: [null, corner, above] })).get("card").rect,
    corner,
  );
  // With every offered seat over words, the pin takes the one covering least of them.
  const crowded = pin({ seats: [null, corner, above], cover: [box(24, 40, 386, 150)] });
  assert.deepEqual(seatOf(crowded).get("card").rect, corner);
  // Folded, its width is read from the corner seat, which is always offered.
  const input = pin({
    seats: [null, wide(corner), wide(above)],
    cover: [box(24, 60, 300, 96), box(250, 104, 300, 140)],
    controls: [box(250, 104, 300, 140)],
    folds: { ...folds, seats: [null, ...folds.seats.slice(1)] },
  });
  assert.deepEqual(seatOf(input).get("card"), { rect: corner, folded: true });
});

test("a seat beside its subject is offered only where no other block stands level", () => {
  // A 44px pin by a run of words whose last line, 27px tall, ends short of the first.
  const lines = [box(24, 600, 300, 627), box(24, 627, 270, 654)];
  const home = box(256, 600, 300, 644);
  const blocks = (...standing) => ({
    cover: [],
    controls: [],
    beside: (rect) => standing.some((block) => overlaps(block, rect)),
  });
  const seats = (room, bounds = box(0, 0, 400, 1000)) =>
    candidatesBy(lines, home, true, true, room, {
      size: 44,
      gap: 4,
      inset: 0,
      bounds,
      lane: box(8, 0, 11, 0),
    });
  const corner = box(304, 600, 348, 644);
  const afterWord = box(274, 627, 318, 671);
  assert.deepEqual(seats(blocks()).before, [corner, afterWord]);
  // When the final word reaches the clip, its seat below still fits under that
  // word. Losing that seat would put the pin on the far side of the passage.
  assert.deepEqual(
    seats(blocks(), box(0, 0, 269, 1000)).after.at(-1),
    box(225, 658, 269, 702),
  );
  // The next block starts 15px below the last line: the pin after it overhangs that
  // block and still reads as the line's, so both seats stay offered.
  const below = box(24, 669, 400, 720);
  assert.deepEqual(seats(blocks(below)).before, [corner, afterWord]);
  // A block level with the words, as the next column's card stands, takes both away;
  // the seat inside the corner keeps its index.
  const offered = seats(blocks(box(308, 560, 400, 720)));
  assert.deepEqual(
    { before: offered.before, home: offered.home },
    { before: [null, null], home: { ...home, left: 256 } },
  );
});

test("a block's below seat is omitted when its bottom lies past floor", () => {
  const tall = [box(24, 100, 300, 900)];
  const home = box(256, 100, 300, 144);
  const room = { cover: [], controls: [], beside: () => false };
  const space = {
    size: 44,
    gap: 4,
    inset: 0,
    bounds: box(0, 0, 400, 1000),
    lane: box(8, 0, 11, 0),
  };
  assert.equal(
    candidatesBy(tall, home, false, false, room, { ...space, floor: 500 }).after[1],
    null,
  );
  assert.deepEqual(
    candidatesBy(tall, home, false, false, room, { ...space, floor: 900 }).after[1],
    box(256, 904, 300, 948),
  );
});

test("a pin level with a code line stands at the block's edge, or left of a control there", () => {
  // A line of code running to the block's right edge, and Copy over that edge.
  const line = box(24, 100, 366, 116);
  const edge = box(318, 95, 362, 121);
  const copy = box(334, 92, 362, 120);
  const level = (over) =>
    seatOf(
      pin({ level: true, seats: [null, edge], floor: 121, cover: [line], ...over }),
    ).get("card").rect;
  // Over the line's last words, where seats beside it would leave the line.
  assert.deepEqual(level({}), edge);
  // Off a control, slid left along the line rather than up, down or to the window's edge.
  assert.deepEqual(level({ controls: [copy] }), box(286, 95, 330, 121));
  const held = box(200, 95, 244, 121);
  assert.deepEqual(level({ held }), held);
});

test("a held pin keeps its seat, and one that no longer fits its bounds is seated again", () => {
  const held = box(200, 300, 244, 344);
  assert.deepEqual(seatOf(pin({ held, cover: [held] })).get("card").rect, held);
  const narrowed = seatOf(pin({ held: box(380, 100, 424, 144) })).get("card");
  assert.deepEqual(narrowed.rect, corner);
});

test("a folded pin held open keeps its fold, and the others keep to its toggle", () => {
  // Open under the finger, the pin is three controls wide, its toggle at the right.
  const open = box(222, 52, 366, 96);
  const seats = seatOf(
    pin({ held: open, folded: true, folds }),
    pin({ key: "beside", came: 2, seats: [box(240, 52, 284, 96), corner] }),
  );
  assert.deepEqual(seats.get("card"), { rect: above, folded: true });
  assert.deepEqual(seats.get("beside").rect, box(240, 52, 284, 96));
});

test("a pin that came earlier is seated first, and a held pin before either", () => {
  const seats = seatOf(pin({ key: "second", came: 2 }), pin({ key: "first" }));
  assert.deepEqual(seats.get("first").rect, corner);
  assert.deepEqual(seats.get("second").rect, above);
  const held = seatOf(
    pin({ key: "second", came: 2, held: corner }),
    pin({ key: "first" }),
  );
  assert.deepEqual(held.get("second").rect, corner);
  assert.deepEqual(held.get("first").rect, above);
});

test("a held row is packed first, so nothing pushes it from under the press", () => {
  const pushes = packRows(
    [
      { key: "first", rect: rect(1079, 100), came: 1 },
      { key: "held", rect: rect(1079, 110), came: 2, held: true },
    ],
    4,
  );
  assert.deepEqual(Object.fromEntries(pushes), { held: 0, first: 46 });
});

test("a row is news only when neither it nor what it stands by was there", () => {
  const [row, rebuilt, target, replaced, other] = ["row", "rebuilt", "t", "t2", "o"];
  const last = arrivals(new Map(), [{ row, at: target }], 1);
  // Built again for the same target, as an edit shifting an id-less path does.
  assert.equal(arrivals(last, [{ row: rebuilt, at: target }], 4).get(rebuilt), 1);
  // Its target's node replaced under the same key, the row kept.
  assert.equal(arrivals(last, [{ row, at: replaced }], 4).get(row), 1);
  // Both new: a row arriving.
  assert.equal(arrivals(last, [{ row: other, at: replaced }], 4).get(other), 4);
});

test("a hidden row keeps the pass it came at, and what has no row is forgotten", () => {
  const last = arrivals(new Map(), [{ row: "row", at: "t" }], 1);
  const hidden = arrivals(last, [{ row: "row", at: null }], 2);
  assert.equal(arrivals(hidden, [{ row: "row", at: "t" }], 3).get("row"), 1);
  // The row gone for a pass, a row its target gains later is news.
  const gone = arrivals(last, [], 2);
  assert.equal(arrivals(gone, [{ row: "new", at: "t" }], 3).get("new"), 3);
});

test("the footprints answer what a scan in the order they were seated answers", () => {
  // Footprints of mixed heights, many overlapping, seated in no order of their tops,
  // some sharing a top. A slide moves a seat past the first footprint it meets, so which
  // of several overlapping footprints answers decides where the seat lands.
  let seed = 7;
  const next = (span) => (seed = (seed * 48271) % 2147483647) % span;
  const seated = Array.from({ length: 400 }, () => {
    const top = next(40) * 25;
    return box(next(300), top, 0, top + 4 + next(120));
  }).map((footprint) => ({ ...footprint, right: footprint.left + 10 + next(80) }));
  const footprints = new Footprints(seated);
  for (let probe = 0; probe < 400; probe += 1) {
    const top = next(1100) - 50;
    const seat = box(next(300), top, 0, top + 1 + next(60));
    seat.right = seat.left + 1 + next(60);
    assert.equal(
      footprints.hit(seat),
      seated.find((footprint) => overlaps(footprint, seat)),
    );
    assert.deepEqual(
      [...footprints.from(top)].filter((footprint) => footprint.bottom > top),
      seated
        .filter((footprint) => footprint.bottom > top)
        .toSorted((a, b) => a.top - b.top),
    );
  }
});

test("rail packing preserves already held pin footprints", () => {
  const held = rect(1141, 162, 31, 26);
  const pushes = packRows([{ key: "rail", rect: rect(1126, 162) }], 4, [held]);
  assert.equal(pushes.get("rail"), 30);
});

test("a pin read before a scroll and a move of its target moves every field that stands on the page", () => {
  // The layout seats a row from the pin an earlier pass prepared, carried by the scroll
  // since and by its target's move across the page (margin-layout.js, `seatings`): each
  // field read off the page moves with both, its bounds' sides, which keep it from
  // widening the page, with the scroll alone, and every other field stays as it was.
  const at = (left, top) => box(left, top, left + 44, top + 44);
  const moved = (left, top) => at(left + 13, top - 250 + 40);
  const read = {
    came: 3,
    held: at(10, 20),
    seats: {
      before: [at(1, 2), null],
      home: at(3, 4),
      after: [null, at(5, 6)],
      along: [at(19, 20)],
    },
    level: false,
    floor: 300,
    cover: [at(7, 8)],
    words: [at(17, 18)],
    controls: [at(9, 10)],
    folds: {
      seats: { before: [at(11, 12)], home: at(13, 14), after: [at(15, 16)], along: [] },
      open: 140,
    },
    folded: true,
    bounds: box(4, 15, 386, 65),
  };
  assert.deepEqual(shiftedPin(read, { x: 13, y: -250 }, { x: 0, y: 40 }), {
    came: 3,
    held: moved(10, 20),
    seats: {
      before: [moved(1, 2), null],
      home: moved(3, 4),
      after: [null, moved(5, 6)],
      along: [moved(19, 20)],
    },
    level: false,
    floor: 90,
    cover: [moved(7, 8)],
    words: [moved(17, 18)],
    controls: [moved(9, 10)],
    folds: {
      seats: {
        before: [moved(11, 12)],
        home: moved(13, 14),
        after: [moved(15, 16)],
        along: [],
      },
      open: 140,
    },
    folded: true,
    bounds: box(17, -195, 399, -145),
  });
});

test("a pin slides left along the top line past a corner control before dropping down", () => {
  // A tall target whose corner holds a control (such as a group's Comment mark), with
  // clear space both left of the control and further down the target's right edge.
  const mark = box(334, 104, 362, 132);
  const tall = pin({
    floor: 300,
    cover: [box(24, 104, 200, 132), mark],
    controls: [mark],
  });
  assert.deepEqual(seatOf(tall).get("card").rect, box(286, 100, 330, 144));
  // If a folded pin can stand in the corner itself without hitting the control, folding
  // still wins before sliding left (keeps folded controls anchored to the corner).
  const narrow = pin({
    seats: [outside, wide(corner), wide(above)],
    cover: [box(24, 60, 300, 96), box(250, 104, 300, 140)],
    controls: [box(250, 104, 300, 140)],
    folds,
  });
  assert.deepEqual(seatOf(narrow).get("card"), { rect: corner, folded: true });
});

test("a block's above seat slides left past a corner control while keeping its index", () => {
  const target = [box(24, 100, 362, 260)];
  const home = box(318, 100, 362, 144);
  const mark = box(334, 56, 362, 84);
  const heading = box(24, 56, 200, 84);
  const space = {
    size: 44,
    gap: 4,
    inset: 0,
    bounds: box(4, -Infinity, 386, Infinity),
    lane: box(8, 0, 11, 0),
  };
  const seats = candidatesBy(
    target,
    home,
    false,
    false,
    { cover: [heading, mark], controls: [mark], beside: () => false },
    space,
  );
  assert.equal(seats.after.length, 2);
  assert.deepEqual(seats.after[0], box(286, 52, 330, 96));
  // Passages keep their hanging above seat untouched.
  const passage = candidatesBy(
    target,
    home,
    true,
    true,
    { cover: [heading, mark], controls: [mark], beside: () => false },
    space,
  );
  assert.deepEqual(passage.after[0], box(362, 52, 406, 96));
});

test("asideOf stays within the target span, while outsideLeft preserves a left gutter", () => {
  // A target standing in the right half of the window with its right corner covered:
  // `asideOf` must not slide left past `span.left` into an unrelated column at x=6.
  const span = box(400, 100, 760, 220);
  const home = box(716, 100, 760, 144);
  const fullTop = box(408, 104, 756, 132);
  const bounded = pin({
    seats: {
      before: [],
      home,
      after: [],
      along: [],
      span,
    },
    floor: 220,
    cover: [fullTop],
    controls: [fullTop],
    bounds: box(4, -Infinity, 796, Infinity),
  });
  const placed = seatOf(bounded).get("card").rect;
  assert.ok(placed.left >= span.left, `left ${placed.left} must stay >= ${span.left}`);

  // When a short row (e.g. a 40px chart row) has no room inside its span but has clear
  // room outside its left edge (`outsideLeft`), `clearAside` picks that gutter cleanly.
  const leftGutter = box(352, 100, 396, 144);
  const withGutter = pin({
    seats: {
      before: [],
      home,
      after: [],
      along: [],
      span: box(400, 100, 760, 140),
      outsideLeft: leftGutter,
    },
    floor: 140,
    cover: [fullTop],
    controls: [fullTop],
    bounds: box(4, -Infinity, 796, Infinity),
  });
  assert.deepEqual(seatOf(withGutter).get("card").rect, leftGutter);
});

test("a seat before its target stands clear of the bars' lane", () => {
  // A 32px price, its pin 31px wide, with the lane 14px off its start edge.
  const price = [box(340, 145, 372, 172)];
  const home = box(338, 145, 369, 171);
  const seats = (lane, { edge = 4, right = 800, passage = false, standing } = {}) =>
    candidatesBy(
      price,
      home,
      false,
      passage,
      { cover: [], beside: (rect) => Boolean(standing && overlaps(standing, rect)) },
      { size: 31, gap: 5, inset: 0, bounds: box(edge, 0, right, 400), lane },
    );
  const left = seats({ left: 323, right: 326 });
  assert.deepEqual(left.outsideLeft, box(287, 145, 318, 171));
  assert.deepEqual(left.before, [box(377, 145, 408, 171)]);
  // A gutter with no room past the lane keeps the seat by its words.
  assert.deepEqual(
    seats({ left: 323, right: 326 }, { edge: 290 }).outsideLeft,
    box(304, 145, 335, 171),
  );
  // In right-to-left text the lane stands past the right edge.
  const right = seats({ left: 386, right: 389 });
  assert.deepEqual(right.outsideLeft, box(304, 145, 335, 171));
  assert.deepEqual(right.before, [box(394, 145, 425, 171)]);
  // A passage deep in its line stands far from its block's lane, so its seat keeps by it.
  const far = seats({ left: 10, right: 13 });
  assert.deepEqual(far.outsideLeft, box(304, 145, 335, 171));
  // A narrow first cell between a cell and its table's lane keeps its own side: a pin
  // past it would read as that cell's.
  const cellLeft = box(316, 145, 336, 172);
  assert.equal(
    seats({ left: 304, right: 307 }, { standing: cellLeft }).outsideLeft,
    null,
  );
  const cellRight = box(376, 145, 396, 172);
  assert.deepEqual(seats({ left: 405, right: 408 }, { standing: cellRight }).before, [
    null,
  ]);
  // A passage's seat the window's edge would hold on the lane isn't offered.
  const cut = seats({ left: 386, right: 389 }, { right: 410, passage: true });
  assert.deepEqual(cut.before, [null]);
});

test("a pin sliding left past a corner control vertically aligns with that control", () => {
  // A tall home at y=100..144 beside a 22px corner control at y=106..128: the slid pin
  // centers on the control's midline (y=117 => 95..139, clamped inside span.top=100).
  const span = box(24, 100, 362, 260);
  const mark = box(334, 114, 356, 136); // mid = 125 => aligned top = 125 - 22 = 103
  const aligned = pin({
    seats: {
      before: [],
      home: box(318, 100, 362, 144),
      after: [],
      along: [],
      span,
    },
    floor: 260,
    cover: [box(24, 110, 200, 136), mark],
    controls: [mark],
  });
  assert.deepEqual(seatOf(aligned).get("card").rect, box(286, 103, 330, 147));

  // On coarse-pointer touch (`inset: 9`), a 44px touch box around a 26px face may extend
  // its transparent reach above an unbordered group's top so its visible face centers
  // cleanly on a top-flush corner control (mid=115 => top=93, visible face=102..128).
  const topMark = box(334, 102, 356, 128);
  const touchAligned = pin({
    seats: {
      before: [],
      home: box(318, 100, 362, 144),
      after: [],
      along: [],
      span,
    },
    floor: 260,
    cover: [box(24, 104, 200, 128), topMark],
    controls: [topMark],
    inset: 9,
  });
  assert.deepEqual(seatOf(touchAligned).get("card").rect, box(286, 93, 330, 137));
});

test("a block's above seat slides left past any cover, not only controls", () => {
  const target = [box(24, 100, 362, 260)];
  const home = box(318, 100, 362, 144);
  const badgeAbove = box(320, 56, 360, 84);
  const headingAbove = box(24, 56, 200, 84);
  const space = {
    size: 44,
    gap: 4,
    inset: 0,
    bounds: box(4, -Infinity, 386, Infinity),
    lane: box(8, 0, 11, 0),
  };
  const seats = candidatesBy(
    target,
    home,
    false,
    false,
    { cover: [headingAbove, badgeAbove], beside: () => false },
    space,
  );
  assert.deepEqual(seats.after[0], box(272, 52, 316, 96));
});
