/* Where two images differ: which pixels count, what each frame of a pair outlines, and
   the words that sum it up. */

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  changedPixels,
  describeDifference,
  differingRegions,
} from "../../packages/default/widgets/image-difference.js";

// A blank opaque image, and a copy with the given rectangles repainted.
const blank = (width, height) => ({
  width,
  height,
  data: new Uint8ClampedArray(width * height * 4).fill(255),
});
// A page: a blank image with a column of short lines down its right edge that every
// pair here keeps, as the rest of a real page stays when one part of it changes.
const page = (width, height) =>
  painted(
    blank(width, height),
    ...Array.from({ length: 8 }, (_, i) => [
      width - 30,
      4 + i * 12,
      20 + (i % 3) * 2,
      6,
    ]),
  );
// `value` is what the rectangle's one channel is set to; the default paints it black,
// far enough to draw, and a rectangle under LINE (40) pixels on each side reads as a
// mark, as text does.
const painted = (image, ...rects) => {
  const copy = { ...image, data: image.data.slice() };
  for (const [x, y, width, height, channel, value = 0] of rects)
    for (let row = y; row < y + height; row += 1)
      for (let column = x; column < x + width; column += 1)
        for (const c of channel === undefined ? [0, 1, 2] : [channel])
          copy.data[(row * image.width + column) * 4 + c] = value;
  return copy;
};
// An outline holds the pixels on both sides of its content's edges, so it stands one
// pixel outside what was painted.
const outlines = (reading, side) =>
  reading.regions
    .filter((region) => region.side === side)
    .map(({ x, y, width, height, kind }) => ({ x, y, width, height, kind }));

test("identical images differ nowhere", () => {
  const image = painted(blank(64, 48), [10, 10, 20, 8]);
  assert.deepEqual(differingRegions(image, image), {
    width: 64,
    height: 48,
    changed: 0,
    throughout: false,
    regions: [],
  });
});

test("a Node buffer that starts off a multiple of four reads as any other", () => {
  const image = painted(page(200, 100), [10, 10, 20, 10]);
  const shared = new Uint8Array(image.data.length + 1);
  shared.set(image.data, 1);
  assert.equal(
    differingRegions(image, { ...image, data: shared.subarray(1) }).changed,
    0,
  );
});

test("a card with a faint border that moves over its old place only moved", () => {
  // The border differs from the page by fewer levels than a change is outlined at, and the
  // words land where its lower edge was.
  const card = (y) => {
    const at = [20, y, 112, 60];
    const [x, , width, height] = at;
    return painted(
      page(300, 260),
      [x, y, width, 1, undefined, 217],
      [x, y + height - 1, width, 1, undefined, 217],
      [x, y, 1, height, undefined, 217],
      [x + width - 1, y, 1, height, undefined, 217],
      [x + 12, y + 14, 24, 9],
    );
  };
  assert.equal(
    describeDifference(differingRegions(card(100), card(141))),
    "1 area moved",
  );
});

test("an icon that went is no move to one beside it that stayed", () => {
  const icons = (count, ink, ...faint) =>
    painted(
      page(300, 200),
      ...faint,
      ...Array.from({ length: count }, (_, i) => [
        20 + i * 30,
        58,
        12,
        12,
        undefined,
        ink,
      ]),
    );
  // Something pale in one image alone: a tint behind those that stayed, a line under one,
  // and a dot inside one.
  const tint = [10, 50, 125, 30, undefined, 235];
  const line = [110, 70, 12, 1, undefined, 217];
  for (const ink of [0, 200])
    for (const [before, after] of [
      [icons(5, ink), icons(4, ink, tint)],
      [icons(5, ink, line), icons(4, ink)],
      [icons(5, ink), painted(icons(4, ink), [25, 61, 2, 2, undefined, ink + 30])],
    ])
      assert.equal(
        describeDifference(differingRegions(before, after)),
        "1 changed area",
      );
  // A tile, whose sides are long enough to be lines, and a pale ring inside the other.
  const tiles = (count) =>
    painted(
      page(300, 200),
      ...Array.from({ length: count }, (_, i) => [20 + i * 70, 58, 48, 48]),
    );
  const ringed = painted(
    tiles(1),
    [22, 60, 44, 44, undefined, 25],
    [23, 61, 42, 42, undefined, 0],
  );
  assert.equal(
    describeDifference(differingRegions(tiles(2), ringed)),
    "1 changed area",
  );
});

test("one level in any one channel, alpha included, is a change", () => {
  const image = blank(40, 40);
  for (const channel of [0, 1, 2, 3])
    assert.equal(
      differingRegions(image, painted(image, [5, 6, 1, 1, channel, 254])).changed,
      1,
    );
});

test("a pixel moved 48 levels is outlined, and none moved less is", () => {
  const image = painted(page(200, 100), [10, 10, 20, 10], [120, 60, 20, 10]);
  const slight = differingRegions(
    image,
    painted(image, [10, 10, 20, 10, undefined, 47]),
  );
  assert.equal(describeDifference(slight), "only slight changes");
  const strong = differingRegions(
    image,
    painted(image, [120, 60, 20, 10, undefined, 48]),
  );
  assert.deepEqual(outlines(strong, "before"), [
    { x: 119, y: 59, width: 22, height: 12, kind: "changed" },
  ]);
  assert.deepEqual(outlines(strong, "after"), outlines(strong, "before"));
});

test("pixel highlights retain slight edits with softer opacity than strong edits", () => {
  const before = blank(20, 12);
  const after = painted(before, [2, 2, 1, 1, 0, 0], [5, 5, 1, 1, 0, 230]);
  const { width, height, data } = changedPixels(before, after);
  const alpha = (x, y) => data[(y * width + x) * 4 + 3];
  assert.deepEqual([width, height], [20, 12]);
  assert.equal(alpha(2, 2), 255);
  assert.equal(alpha(5, 5), Math.round((255 * 25) / 96));
  assert.equal(alpha(9, 9), 0);
  assert.ok(changedPixels(before, before).data.every((value) => value === 0));
  for (const channel of [0, 1, 2, 3]) {
    const mask = changedPixels(before, painted(before, [5, 6, 1, 1, channel, 254]));
    const opacity = mask.data[(6 * width + 5) * 4 + 3];
    assert.ok(opacity > 0 && opacity < alpha(5, 5));
  }
});

test("pixel highlights ignore invisible RGB but detect changes to translucent pixels", () => {
  const pixel = (rgba) => ({ width: 1, height: 1, data: new Uint8ClampedArray(rgba) });
  assert.equal(changedPixels(pixel([255, 0, 0, 0]), pixel([0, 255, 0, 0])).data[3], 0);
  for (const [before, after] of [
    [
      [0, 0, 0, 0],
      [0, 0, 0, 1],
    ],
    [
      [0, 0, 0, 128],
      [1, 0, 0, 128],
    ],
  ]) {
    const { data } = changedPixels(pixel(before), pixel(after));
    assert.ok(data[3] > 0 && data[3] < 255);
  }
});

test("pixel highlights preserve unequal image extents including transparent edges", () => {
  const transparent = (width, height) => ({
    width,
    height,
    data: new Uint8ClampedArray(width * height * 4),
  });
  // Crossed extents leave a bottom-right corner belonging to neither image.
  const wide = transparent(3, 1);
  const tall = transparent(1, 3);
  for (const [before, after] of [
    [wide, tall],
    [tall, wide],
  ]) {
    const { width, height, data } = changedPixels(before, after);
    assert.deepEqual([width, height], [3, 3]);
    assert.deepEqual(
      Array.from(data.filter((_, i) => i % 4 === 3)),
      [0, 255, 255, 255, 0, 0, 255, 0, 0],
    );
  }
  // Each image's rows keep their coordinates when the widths differ.
  const { data } = changedPixels(blank(2, 2), painted(blank(3, 2), [1, 1, 1, 1]));
  assert.deepEqual(
    Array.from(data.filter((_, i) => i % 4 === 3)),
    [0, 0, 255, 0, 255, 255],
  );
});

test("content that changed in place is outlined in both frames, whole", () => {
  // A word becomes a longer word; the line beside it stays.
  const line = painted(page(300, 100), [200, 20, 30, 10]);
  const before = painted(line, [20, 20, 30, 10]);
  const after = painted(line, [20, 20, 50, 10]);
  const reading = differingRegions(before, after);
  assert.deepEqual(outlines(reading, "before"), [
    { x: 19, y: 19, width: 32, height: 12, kind: "changed" },
  ]);
  assert.deepEqual(outlines(reading, "after"), [
    { x: 19, y: 19, width: 52, height: 12, kind: "changed" },
  ]);
});

test("content pushed down by what grew above it moved, and is outlined where it is", () => {
  // A paragraph grows by a line, and the one below it is pushed down unchanged.
  const column = page(200, 200);
  const before = painted(column, [20, 20, 30, 10], [20, 60, 24, 10], [50, 60, 12, 10]);
  const after = painted(
    column,
    [20, 20, 30, 10],
    [20, 34, 20, 10],
    [20, 80, 24, 10],
    [50, 80, 12, 10],
  );
  const reading = differingRegions(before, after);
  // Nothing changed where the paragraph was, so before marks only the move.
  assert.deepEqual(outlines(reading, "before"), [
    { x: 19, y: 59, width: 44, height: 12, kind: "moved" },
  ]);
  assert.deepEqual(outlines(reading, "after"), [
    { x: 19, y: 19, width: 32, height: 26, kind: "changed" },
    { x: 19, y: 79, width: 44, height: 12, kind: "moved" },
  ]);
});

test("content moved across the page marks nothing at the place it left", () => {
  // A list moves from under a chart to beside it.
  const chart = painted(page(400, 300), [20, 20, 200, 120, undefined, 120]);
  const list = (x, y) => [
    [x, y, 30, 10],
    [x, y + 20, 26, 10],
    [x, y + 40, 34, 10],
  ];
  const reading = differingRegions(
    painted(chart, ...list(20, 180)),
    painted(chart, ...list(250, 20)),
  );
  assert.deepEqual(outlines(reading, "before"), [
    { x: 19, y: 179, width: 36, height: 52, kind: "moved" },
  ]);
  assert.deepEqual(outlines(reading, "after"), [
    { x: 249, y: 19, width: 36, height: 52, kind: "moved" },
  ]);
});

test("a rounded frame that moved with its words is outlined whole, and no text beside it", () => {
  // The curve has non-line edge pixels, but the border is not a paragraph. A frame
  // near static text that joined it would then fragment the moving frame into changes.
  const framed = (x) => {
    const image = painted(
      blank(360, 180),
      [x, 20, 140, 50],
      [x + 2, 22, 136, 46, undefined, 255],
      ...[
        [0, 0],
        [138, 0],
        [0, 48],
        [138, 48],
      ].map(([dx, dy]) => [x + dx, 20 + dy, 2, 2, undefined, 255]),
      [x + 12, 34, 20, 10],
      [x + 44, 34, 18, 10],
      ...Array.from({ length: 4 }, (_, i) => [20 + i * 25, 78, 18, 10]),
    );
    return image;
  };
  const reading = differingRegions(framed(20), framed(60));
  assert.deepEqual(outlines(reading, "before"), [
    { x: 19, y: 19, width: 142, height: 52, kind: "moved" },
  ]);
  assert.deepEqual(outlines(reading, "after"), [
    { x: 59, y: 19, width: 142, height: 52, kind: "moved" },
  ]);
});

test("a card that only shrank is outlined between its two edges, not whole", () => {
  // A panel loses its empty room below unchanged contents. Its contents are the same
  // blocks in both frames, so the card gives way to them like any other container.
  // A faint rule under it follows it up, so the card's old sides, a gray near the
  // rule's, cross where the rule now stands: the ground beside the rule changed there,
  // which is the card's change, not the rule's.
  const card = (height) =>
    painted(
      blank(300, 220),
      [20, 20, 200, height, undefined, 200],
      [22, 22, 196, height - 4, undefined, 255],
      [40, 40, 30, 10],
      [80, 40, 24, 10],
      [40, 60, 50, 10],
      [0, 30 + height, 300, 2, undefined, 225],
    );
  const reading = differingRegions(card(150), card(100));
  assert.deepEqual(outlines(reading, "before"), [
    { x: 20, y: 120, width: 200, height: 51, kind: "changed" },
  ]);
  assert.deepEqual(outlines(reading, "after"), [
    { x: 20, y: 116, width: 200, height: 4, kind: "changed" },
  ]);
  // A word that arrives beside the card's border is outlined where it is, and the border
  // it stands next to, which didn't change, is not.
  const beside = differingRegions(card(150), painted(card(100), [226, 75, 10, 5]));
  assert.deepEqual(outlines(beside, "before"), outlines(reading, "before"));
  assert.deepEqual(
    outlines(beside, "after").map(({ y }) => y),
    [74, 116],
  );
});

test("a rule drawn in the image's commonest color still changes where it is drawn", () => {
  // A black rule on a white band of a black page: the rule's own color is the page's
  // ground, but not the band's it stands on.
  const band = painted(
    blank(300, 200),
    [0, 0, 300, 200, undefined, 0],
    [0, 20, 300, 80, undefined, 255],
  );
  const reading = differingRegions(
    painted(band, [0, 60, 300, 2, undefined, 0]),
    painted(band, [0, 60, 300, 2, undefined, 120]),
  );
  assert.deepEqual(outlines(reading, "before"), outlines(reading, "after"));
  assert.equal(outlines(reading, "before").length, 1);
});

test("outlines near one another are one place, at any capture density", () => {
  // A table's words changed in every row, and one word far from it.
  const table = Array.from({ length: 12 }, (_, i) => [
    20 + (i % 3) * 40,
    20 + Math.floor(i / 3) * 24,
    24,
    10,
  ]);
  for (const scale of [1, 2, 3]) {
    const rects = [...table, [500, 300, 24, 10]].map((rect) =>
      rect.map((value) => value * scale),
    );
    const source = blank(600 * scale, 400 * scale);
    const reading = differingRegions(
      painted(source, ...rects),
      painted(source, ...rects.map((rect) => [...rect, undefined, 100])),
    );
    const places = outlines(reading, "after");
    assert.equal(places.length, 2);
    assert.deepEqual(places[0], {
      x: 20 * scale - 1,
      y: 20 * scale - 1,
      width: 104 * scale + 2,
      height: 82 * scale + 2,
      kind: "changed",
    });
  }
});

test("places in a capture of a whole page stand as far apart as in a window", () => {
  const rows = [
    [20, 400, 200, 28],
    [20, 610, 200, 28],
  ];
  for (const height of [844, 5000]) {
    const source = blank(390, height);
    const reading = differingRegions(
      painted(source, ...rows),
      painted(source, ...rows.map((rect) => [...rect, undefined, 100])),
    );
    assert.equal(outlines(reading, "after").length, 2);
  }
});

test("a row added to a list is outlined apart from the rows it pushed down", () => {
  const row = (y, width) => [20, y, width, 10];
  const rows = (top, gap) =>
    [30, 24, 36, 27].map((width, i) => row(top + i * 24 + (i ? gap : 0), width));
  const reading = differingRegions(
    painted(page(400, 300), ...rows(20, 0)),
    painted(page(400, 300), ...rows(20, 24), row(44, 50)),
  );
  assert.deepEqual(outlines(reading, "after"), [
    { x: 19, y: 43, width: 52, height: 12, kind: "changed" },
    { x: 19, y: 67, width: 38, height: 60, kind: "moved" },
  ]);
});

test("a change to one row takes in no row across a rule", () => {
  // The rules run to the card's border, so they and it are one piece.
  const card = painted(
    blank(300, 260),
    [10, 10, 280, 240, undefined, 200],
    [11, 11, 278, 238, undefined, 255],
    [10, 60, 280, 1, undefined, 200],
    [10, 112, 280, 1, undefined, 200],
    [20, 20, 30, 30],
    [20, 72, 30, 30],
    [20, 124, 30, 30],
  );
  const reading = differingRegions(
    card,
    painted(card, [20, 72, 30, 30, undefined, 100]),
  );
  assert.deepEqual(outlines(reading, "after"), [
    { x: 19, y: 71, width: 32, height: 32, kind: "changed" },
  ]);
});

test("rows only the taller image has are a change, though they draw nothing", () => {
  const reading = differingRegions(blank(64, 40), blank(64, 60));
  assert.equal(reading.changed, 64 * 20);
  assert.deepEqual(outlines(reading, "before"), []);
  assert.deepEqual(outlines(reading, "after"), [
    { x: 0, y: 40, width: 64, height: 20, kind: "changed" },
  ]);
});

test("content in rows only the taller image has is one area with them", () => {
  const reading = differingRegions(
    painted(blank(64, 40), [10, 10, 20, 8]),
    painted(blank(64, 60), [10, 10, 20, 8], [10, 46, 20, 8]),
  );
  assert.deepEqual(outlines(reading, "after"), [
    { x: 0, y: 40, width: 64, height: 20, kind: "changed" },
  ]);
});

test("a strong change over most of the image points nowhere", () => {
  const image = page(160, 160);
  const most = differingRegions(image, painted(image, [0, 0, 160, 90, 1, 0]));
  assert.deepEqual([most.throughout, most.regions], [true, []]);
  assert.equal(describeDifference(most), "changed throughout");
  // Slight everywhere, as a contrast shift is, is still only slight.
  assert.equal(
    describeDifference(
      differingRegions(
        blank(160, 160),
        painted(blank(160, 160), [0, 0, 160, 160, 1, 250]),
      ),
    ),
    "only slight changes",
  );
});

test("the description", () => {
  const reading = (changed, throughout, regions = []) => ({
    changed,
    throughout,
    regions,
  });
  const region = (side, kind, x = 0) => ({
    x,
    y: 0,
    width: 10,
    height: 10,
    side,
    kind,
  });
  assert.equal(describeDifference(reading(0, false)), "identical");
  assert.equal(describeDifference(reading(5, false)), "only slight changes");
  assert.equal(describeDifference(reading(5, true)), "changed throughout");
  // A change seen in both frames counts once; one seen in only one frame counts too.
  assert.equal(
    describeDifference(
      reading(5, false, [region("before", "changed"), region("after", "changed")]),
    ),
    "1 changed area",
  );
  assert.equal(
    describeDifference(
      reading(5, false, [region("after", "changed"), region("after", "changed", 50)]),
    ),
    "2 changed areas",
  );
  assert.equal(
    describeDifference(
      reading(5, false, [
        region("before", "changed"),
        region("after", "changed"),
        region("before", "moved", 50),
        region("after", "moved", 90),
      ]),
    ),
    "1 changed area, 1 moved",
  );
});
