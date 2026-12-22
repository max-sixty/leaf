/* The side a comment's surfaces take, the comment box and the thread card alike.

   A 1300px-wide, 900px-tall window throughout, whose boundary runs from 8 to 1292 across
   and from 50 to 847 down, and a card whose minimum width is 320. */

import assert from "node:assert/strict";
import test from "node:test";

import {
  LEAST_CAPPED_HEIGHT,
  LEAST_HEIGHT,
  commentBoundary,
  commentPlacement,
  commentReference,
  commentSide,
} from "/runtime/annotations/annotation-overlay/comment-placement.js";
import { floatingPlacement } from "/runtime/annotations/annotation-overlay/floating.js";

// The card's widths, as tokens.css declares them, which the placement reads off the
// root.
document.documentElement.style.setProperty("--lf-thread-card-min", "320px");
document.documentElement.style.setProperty("--lf-thread-card", "592px");
// How far a card's first message stands below its top (surfaces.css): beside its
// subject, a card stands that message, not its top, level with the subject's row.
const CARD_LINE = 33;
document.documentElement.style.setProperty("--lf-card-line", `${CARD_LINE}px`);
// The room the marks round a paragraph take past it on each side, their gap and band,
// as the attachment reads it (dom/geometry.js, `markedBox`).
const paragraph = { left: 8, top: 8, right: 8, bottom: 8 };

// A window boundary, keyed as commentBoundary keys the page's: by its right edge and
// the window's size, which here is its far corner. No chrome stands beside any
// columns, so its room across them is itself, and the window holds it.
const windowBoundary = (left, top, width, height) => {
  const boundary = Object.assign(new DOMRect(left, top, width, height), {
    cut: null,
    holders: { top: null, bottom: null },
    key: [left + width, left + width, top + height],
  });
  return Object.assign(boundary, { across: () => boundary });
};
const boundary = windowBoundary(8, 50, 1284, 797);
// A paragraph `width` wide from x = `left`, from y = `top` to `bottom`.
const block = (left, width, top, bottom) => new DOMRect(left, top, width, bottom - top);
// The element a surface is about, which no sticky box holds, so a scroll of the page
// carries it the whole way.
const subject = document.body.appendChild(document.createElement("p"));
// A page scrolled `scrollTop` into a document `height` tall, in an 850px scrollport.
const scroller = (scrollTop, height = 3000) => {
  const box = { scrollTop, scrollHeight: height, clientHeight: 850 };
  box.ownerDocument = { scrollingElement: box };
  return box;
};
// Floating UI's platform for a surface of `dimensions()` in the window, unscaled.
const windowPlatform = (dimensions) => ({
  getElementRects: ({ reference }) => ({
    reference: reference.getBoundingClientRect(),
    floating: { x: 0, y: 0, ...dimensions() },
  }),
  getOffsetParent: () => window,
  getDimensions: dimensions,
  getClippingRect: ({ rootBoundary }) => rootBoundary,
  convertOffsetParentRelativeRectToViewportRelativeRect: ({ rect }) => rect,
  isElement: () => false,
  getDocumentElement: () => document.documentElement,
  isRTL: () => false,
});
const side = (clear, { scrolled = 1000, document = 3000, coarse = false } = {}) =>
  commentSide({
    clear,
    room: paragraph,
    extent: clear,
    boundary,
    width: 320,
    element: subject,
    scroller: scroller(scrolled, document),
    coarse,
  });

test("beside needs room for the card, not only the box", () => {
  // 336px right of the paragraph holds the card's 320 and its 16 from the words: beside.
  assert.equal(side(block(300, 656, 300, 500)), "right");
  // 300px would hold a comment box but not the card, so neither stands there.
  assert.notEqual(side(block(300, 686, 300, 500)), "right");
});

test("left of the words when only that side holds the card", () => {
  assert.equal(side(block(400, 880, 300, 500)), "left");
});

test("under or over by the room the page can make, not the room it shows", () => {
  // More shows over the paragraph than under it, but the page can scroll further down.
  const low = block(40, 1240, 500, 700);
  assert.equal(side(low, { scrolled: 100 }), "bottom");
  // The same paragraph near the document's foot: only over it can the page make room.
  assert.equal(side(low, { scrolled: 2150 }), "top");
});

test("the side is the same wherever the page is scrolled", () => {
  // A scroll moves the paragraph by as much as it moves the travel left each way, so
  // under, where the document ends 300px past the paragraph, stays the smaller room.
  const at = (scrolled) =>
    side(block(40, 1240, 1400 - scrolled, 1600 - scrolled), {
      scrolled,
      document: 1900,
    });
  assert.deepEqual([700, 800, 900, 1000].map(at), ["top", "top", "top", "top"]);
});

test("where both sides can make the whole room, the one that shows more takes it", () => {
  const at = (scrolled) =>
    side(block(40, 1240, 1400 - scrolled, 1600 - scrolled), { scrolled });
  assert.deepEqual([900, 1300].map(at), ["top", "bottom"]);
});

test("a touch screen takes under wherever the page can make a surface's least room", () => {
  // At the document's foot, only what shows under the paragraph is room there: 847, the
  // boundary's foot, less the card's 16 from the words, less the paragraph's foot.
  const under = (room) => block(40, 1240, 847 - 16 - room - 200, 847 - 16 - room);
  assert.equal(side(under(LEAST_HEIGHT), { scrolled: 2150 }), "top");
  assert.equal(side(under(LEAST_HEIGHT), { scrolled: 2150, coarse: true }), "bottom");
  assert.equal(side(under(LEAST_HEIGHT - 1), { scrolled: 2150, coarse: true }), "top");
});

test("a submitted frame survives supersession until it lands, then follows scroll but not reflow", () => {
  const clear = block(300, 660, 300, 500);
  const input = {
    clear,
    room: paragraph,
    boundary,
    row: clear.top,
    element: subject,
    scroller: scroller(1000),
    coarse: false,
  };
  const editor = commentPlacement();
  const original = editor.choose(input);
  const box = new DOMRect(980, 317, 320, 160);
  const card = commentPlacement();
  card.adopt({ box, placement: editor.capture() });
  const opening = card.choose(input);
  assert.equal(opening.side, original.side);
  assert.equal(opening.fresh, false);
  assert.equal(opening.adopted, true);
  assert.equal(card.choose(input).adopted, true);

  const scrolled = block(300, 660, 200, 400);
  const reading = card.choose({ ...input, clear: scrolled, row: scrolled.top });
  assert.equal(reading.fresh, false);
  assert.equal(reading.adopted, true);
  card.landed({
    x: box.left,
    y: box.top - 100,
    middlewareData: {
      scaled: {
        scale: { x: 1, y: 1 },
        column: scrolled.right - 320,
        attachmentInline: scrolled.left,
        line: scrolled.top,
      },
      held: { height: box.height },
    },
  });
  assert.equal(card.choose({ ...input, clear: scrolled }).adopted, false);

  const reflowed = block(300, 700, 200, 400);
  assert.equal(card.choose({ ...input, clear: reflowed }).fresh, true);
  card.adopt({ box, placement: editor.capture() });
  const resized = windowBoundary(8, 50, 1084, 797);
  const afterResize = card.choose({ ...input, boundary: resized });
  assert.equal(afterResize.fresh, true);
  assert.equal(afterResize.adopted, false);
});

test("a page scroll that moves a region's shown bounds keeps the side", () => {
  // A region boundary is keyed by the region's whole size, so a scroll of the page that
  // moves and clips its shown bounds chooses no side afresh, while a resize does.
  const region = (top, height, size = [0, 0, 900, 600]) =>
    Object.assign(new DOMRect(100, top, 900, height), { cut: {}, key: size });
  const clear = block(120, 860, 300, 500);
  const input = {
    clear,
    room: paragraph,
    row: clear.top,
    element: subject,
    scroller: scroller(1000),
    coarse: false,
  };
  const card = commentPlacement();
  assert.equal(card.choose({ ...input, boundary: region(58, 597) }).fresh, true);
  // A placement superseded before it lands opened nothing, so the next is still
  // opening: a card opened as Floating UI first loads makes room clear of its target.
  // It keeps the side the first chose, so it is not fresh.
  const again = card.choose({ ...input, boundary: region(58, 597) });
  assert.deepEqual([again.fresh, again.opening], [false, true]);
  card.landed({
    x: clear.left,
    y: clear.bottom + 8,
    middlewareData: {
      scaled: {
        scale: { x: 1, y: 1 },
        column: clear.left,
        attachmentInline: clear.left,
        line: clear.bottom,
      },
      held: { height: 160 },
    },
  });
  const landed = card.choose({ ...input, boundary: region(50, 560) });
  assert.deepEqual([landed.fresh, landed.opening], [false, false]);
  assert.equal(
    card.choose({ ...input, boundary: region(50, 560, [0, 0, 900, 500]) }).fresh,
    true,
  );
});

test("beside, clearing a margin row never costs the card width", async () => {
  const ui = await import("/vendor/floating-ui.esm.js");
  // A paragraph ending at 600, and a margin row 40px wide out past it.
  const clear = block(300, 300, 300, 500);
  const options = (rowRight) => {
    const placement = commentPlacement();
    const seat = placement.choose({
      clear,
      room: paragraph,
      boundary,
      element: subject,
      scroller: scroller(1000),
      coarse: false,
    });
    return seat.options(ui, {
      clear,
      room: paragraph,
      row: clear.top,
      margin: { left: rowRight - 40, right: rowRight },
      boundary,
      fit() {},
    });
  };
  const reference = (rowRight) => options(rowRight).reference;
  // Exactly the preferred 592px remains beyond the row and the 16px gap.
  assert.equal(reference(684).right, 684);
  // Even one pixel of lost message width puts the card over the row.
  assert.equal(reference(685).right, clear.right);
  // A readable but narrower lane still gives its space back to the message.
  assert.equal(reference(964).right, clear.right);

  // 600 client pixels do not hold a 592 CSS-pixel card at 120% zoom.
  const zoomed = options(676);
  const state = {
    rects: { reference: { x: clear.left, y: clear.top } },
    elements: { floating: {} },
    platform: {
      getOffsetParent: () => window,
      convertOffsetParentRelativeRectToViewportRelativeRect: () => ({
        width: 1.2,
        height: 1.2,
      }),
    },
  };
  const reset = await zoomed.middleware[0].fn(state);
  assert.deepEqual(reset, { reset: { rects: true } });
  assert.equal(zoomed.reference.right, clear.right);
  const settled = await zoomed.middleware[0].fn(state);
  assert.equal(settled.reset, undefined);
  assert.deepEqual(settled.data.scale, { x: 1.2, y: 1.2 });

  // At 75%, a 476 client-pixel lane holds the full 444px footprint.
  const smaller = options(800);
  const reduced = {
    ...state,
    platform: {
      ...state.platform,
      convertOffsetParentRelativeRectToViewportRelativeRect: () => ({
        width: 0.75,
        height: 0.75,
      }),
    },
  };
  assert.deepEqual(await smaller.middleware[0].fn(reduced), {
    reset: { rects: true },
  });
  assert.equal(smaller.reference.right, 800);
  assert.equal((await smaller.middleware[0].fn(reduced)).reset, undefined);
});

test("zoom clearance reaches the solver through the floating driver", async () => {
  const ui = await import("/vendor/floating-ui.esm.js");
  const clear = block(300, 300, 300, 500);
  for (const { scale, rowRight, expected } of [
    { scale: 1.2, rowRight: 676, expected: clear.right + 16 },
    { scale: 0.75, rowRight: 800, expected: 816 },
  ]) {
    const floating = document.createElement("div");
    document.body.append(floating);
    let width = 592;
    const referenceRights = [];
    const dimensions = () => ({ width, height: 100 });
    const toClient = ({ rect }) => ({
      x: rect.x * scale,
      y: rect.y * scale,
      width: rect.width * scale,
      height: rect.height * scale,
    });
    // The platform supplies measured geometry; the real solver owns reset, offset,
    // size and shift. Both application reference wrappers remain on the path.
    const platform = {
      getElementRects({ reference }) {
        const rect = reference.getBoundingClientRect();
        referenceRights.push(rect.right);
        return {
          reference: {
            x: rect.left / scale,
            y: rect.top / scale,
            width: rect.width / scale,
            height: rect.height / scale,
          },
          floating: { x: 0, y: 0, ...dimensions() },
        };
      },
      getOffsetParent: () => window,
      getDimensions: dimensions,
      getClippingRect: () => ({
        x: boundary.left,
        y: boundary.top,
        width: boundary.width,
        height: boundary.height,
      }),
      convertOffsetParentRelativeRectToViewportRelativeRect: toClient,
      isElement: () => false,
      getDocumentElement: () => document.documentElement,
      isRTL: () => false,
    };
    const rule = commentPlacement();
    const seat = rule.choose({
      clear,
      room: paragraph,
      boundary,
      element: subject,
      scroller: scroller(1000),
      coarse: false,
    });
    const { reference, placement, middleware, plane } = seat.options(ui, {
      clear,
      room: paragraph,
      row: clear.top,
      margin: { left: rowRight - 40, right: rowRight },
      boundary,
      fit: (room) => {
        width = Math.min(592, room.width);
      },
    });
    const driver = floatingPlacement({ floating, update() {} });
    driver.begin();
    const answer = await driver.position(
      ui.computePosition,
      commentReference(
        {
          element: null,
          contextNode: null,
          extent: clear,
          row: clear.top,
          geometry: { anchors: new Map() },
        },
        reference,
      ),
      { placement, middleware, platform },
      plane,
      null,
    );
    assert.ok(answer);
    assert.notEqual(referenceRights[0], expected - 16);
    assert.equal(referenceRights.at(-1), expected - 16);
    assert.ok(
      Math.abs(answer.x * scale - expected) < 0.01,
      `${scale}: ${answer.x * scale}`,
    );
    floating.remove();
  }
});

test("a carried surface stands where it was dropped, past the attachment limit", async () => {
  const ui = await import("/vendor/floating-ui.esm.js");
  const dimensions = () => ({ width: 320, height: 100 });
  const platform = windowPlatform(dimensions);
  // One line of words with the whole room right of it, which the surface stands beside,
  // and one across the window, which it stands under; each dropped well away from it.
  for (const { clear, dropped, side } of [
    {
      clear: block(300, 300, 300, 330),
      dropped: new DOMRect(700, 600, 320, 100),
      side: "right",
    },
    {
      clear: block(8, 1284, 400, 430),
      dropped: new DOMRect(500, 120, 320, 100),
      side: "bottom",
    },
  ]) {
    const stand = async (moved) => {
      const rule = commentPlacement();
      const input = {
        clear,
        boundary,
        element: subject,
        scroller: scroller(1000),
        coarse: false,
      };
      assert.equal(rule.choose(input).side, side);
      rule.adopt({ box: dropped, placement: { ...rule.capture(), moved } });
      const seat = rule.choose(input);
      assert.equal(seat.fresh, false);
      const { reference, placement, middleware } = seat.options(ui, {
        clear,
        room: paragraph,
        row: clear.top,
        boundary,
        fit() {},
      });
      return ui.computePosition(
        { getBoundingClientRect: () => reference },
        document.body,
        { placement, middleware, platform, strategy: "fixed" },
      );
    };
    // Handed over by Send, a frame that far away is held back to its words.
    const handed = await stand(false);
    assert.notEqual(handed.y, dropped.top, side);
    // Carried there by the user, it stands where it was put, and holds the edge its
    // inline offset is measured from.
    const carried = await stand(true);
    assert.deepEqual([carried.x, carried.y], [dropped.left, dropped.top], side);
    assert.equal(carried.middlewareData.hold.inline, "left");
  }
});

test("held in at the window's foot, a card may grow back to the tallest it stood", async () => {
  const ui = await import("/vendor/floating-ui.esm.js");
  let height = 300;
  const dimensions = () => ({ width: 320, height });
  const platform = windowPlatform(dimensions);
  // floating.js's own middleware, reduced to the height the landing reads.
  const held = { name: "held", fn: ({ rects }) => ({ data: rects.floating }) };
  const card = commentPlacement();
  // The height the last fit was told the card caps no lower than.
  let stood = null;
  // An element 700px down, `scrolled` further by a scroll of the page.
  const place = async (scrolled = 0) => {
    const clear = block(300, 300, 700 - scrolled, 730 - scrolled);
    const seat = card.choose({
      clear,
      room: paragraph,
      boundary,
      element: subject,
      scroller: scroller(1000),
      coarse: false,
    });
    const { reference, placement, middleware } = seat.options(ui, {
      clear,
      room: paragraph,
      row: clear.top,
      lastRow: clear.bottom,
      boundary,
      fit(room) {
        ({ stood } = room);
      },
      keeps: "top",
    });
    const answer = await ui.computePosition(
      { getBoundingClientRect: () => reference },
      document.body,
      { placement, middleware: [...middleware, held], platform, strategy: "fixed" },
    );
    card.landed(answer);
    return answer.y;
  };
  // Too tall for the room under its line, it stands against the boundary's foot.
  assert.equal(await place(), boundary.bottom - 300);
  // Shrunk, as a rewrite opening over long words shrinks it, it falls back level with
  // its line, and may still grow back to the height it stood at.
  height = 150;
  assert.equal(await place(), 700 - 8 - CARD_LINE);
  assert.equal(stood, 300);
  // Repeated fitting at the smaller size must not ratchet the growth room down.
  assert.equal(await place(), 700 - 8 - CARD_LINE);
  assert.equal(stood, 300);
  height = 300;
  assert.equal(await place(), boundary.bottom - 300);
  // Once a scroll moves its line, from the first fit after it, it keeps only the
  // height it stands at.
  height = 150;
  await place();
  assert.equal(stood, 300);
  await place(10);
  assert.equal(stood, 150);
});

test("a rising card has the window's height and keeps the top it stood at", async () => {
  const ui = await import("/vendor/floating-ui.esm.js");
  let height = 120;
  const platform = windowPlatform(() => ({ width: 320, height }));
  const held = { name: "held", fn: ({ rects }) => ({ data: rects.floating }) };
  const card = commentPlacement();
  // The height the last fit offered the card.
  let room = null;
  // An element 700px down, with 155px of room under the card's line.
  const clear = block(300, 300, 700, 730);
  const place = async (rises = false) => {
    const seat = card.choose({
      clear,
      room: paragraph,
      boundary,
      element: subject,
      scroller: scroller(1000),
      coarse: false,
    });
    const { reference, placement, middleware } = seat.options(ui, {
      clear,
      room: paragraph,
      row: clear.top,
      lastRow: clear.bottom,
      boundary,
      fit(offered) {
        room = offered.height;
      },
      keeps: "top",
      rises,
    });
    const answer = await ui.computePosition(
      { getBoundingClientRect: () => reference },
      document.body,
      { placement, middleware: [...middleware, held], platform, strategy: "fixed" },
    );
    card.landed(answer);
    return answer.y;
  };
  await place();
  // Holding its top, a card is offered the room below it.
  height = 150;
  assert.equal(await place(), 692 - CARD_LINE);
  assert.equal(room, boundary.bottom - (692 - CARD_LINE));
  // Rising, it is offered the window's height, and the boundary lifts it.
  height = 400;
  assert.equal(await place(true), boundary.bottom - 400);
  assert.equal(room, boundary.height);
  // Shorter again, it comes back down to the top it held.
  height = 150;
  assert.equal(await place(true), 692 - CARD_LINE);
});

test("a card keeping a line of its own grows up over it and down under it", async () => {
  const ui = await import("/vendor/floating-ui.esm.js");
  // What stands over the card's own line, as its transcript does, and under it, as its
  // reply box does.
  let over = 200;
  let under = 40;
  const platform = windowPlatform(() => ({ width: 320, height: over + under }));
  const held = { name: "held", fn: ({ rects }) => ({ data: rects.floating }) };
  const card = commentPlacement();
  // What the last fit offered the card, and the height it caps no lower than.
  let room = null;
  let stood = null;
  // A tall element 400px down, `scrolled` further by a scroll of the page.
  const place = async (keeps, scrolled = 0) => {
    const clear = block(300, 300, 400 - scrolled, 2000 - scrolled);
    const seat = card.choose({
      clear,
      room: paragraph,
      boundary,
      element: subject,
      scroller: scroller(1000),
      coarse: false,
    });
    const { reference, placement, middleware } = seat.options(ui, {
      clear,
      room: paragraph,
      row: clear.top,
      lastRow: clear.bottom,
      boundary,
      fit(offered) {
        ({ height: room, stood } = offered);
      },
      keeps,
      under: () => under,
    });
    const answer = await ui.computePosition(
      { getBoundingClientRect: () => reference },
      document.body,
      {
        placement,
        middleware: [...middleware, held],
        platform,
        strategy: "fixed",
      },
    );
    card.landed(answer);
    return answer.y;
  };
  // Read, it keeps its top, level with its row.
  assert.equal(await place("top"), 392 - CARD_LINE);
  // A line the draft gains stands under the line: the top stays and the foot drops.
  // The card is offered the room over its line and what stands under it.
  under = 61;
  assert.equal(await place("line"), 392 - CARD_LINE);
  assert.equal(room, 392 - CARD_LINE + 200 + 61 - boundary.top);
  // A turn joining the transcript stands over the line, and lifts the top by its height.
  over = 300;
  assert.equal(await place("line"), 292 - CARD_LINE);
  // A line taken from the draft lifts the foot again.
  under = 40;
  assert.equal(await place("line"), 292 - CARD_LINE);
  // A scroll carries its rule's top past the window's head, which holds it in. A line
  // the draft gains there may still grow it, by as much as stands under its line.
  assert.equal(await place("line", 500), boundary.top);
  under = 61;
  assert.equal(await place("line", 500), boundary.top);
  assert.equal(stood, 300 + 61);
  // Filling the room, it may not outgrow it: a line the draft gains there takes its
  // room from what stands over the line, at this placement and the next.
  over = boundary.height - 61;
  await place("line", 500);
  for (const lines of [82, 103]) {
    over = boundary.height - lines;
    under = lines;
    assert.equal(await place("line", 500), boundary.top);
    assert.equal(Math.max(room, stood), boundary.height);
  }
});

test("a box beside the room's corner stands inside the room, in the window's plane", async () => {
  // An open box whose subject the page doesn't draw stands beside a point at the room's
  // top-left corner, which wears no mark (`windowCorner`): beside it, by the room's gap,
  // and held in at the room's top, where a scroll of the page leaves it.
  const ui = await import("/vendor/floating-ui.esm.js");
  const platform = windowPlatform(() => ({ width: 320, height: 120 }));
  const corner = new DOMRect(boundary.left, boundary.top, 0, 0);
  const box = commentPlacement();
  const seat = box.choose({
    clear: corner,
    boundary,
    element: subject,
    scroller: scroller(1000),
    coarse: false,
  });
  assert.equal(seat.side, "right");
  const { reference, placement, middleware, plane } = seat.options(ui, {
    clear: corner,
    row: corner.top,
    boundary,
    fit() {},
  });
  const answer = await ui.computePosition(
    { getBoundingClientRect: () => reference },
    document.body,
    { placement, middleware, platform, strategy: "fixed" },
  );
  assert.deepEqual([answer.x, answer.y], [boundary.left + 8, boundary.top]);
  assert.equal(plane(answer), "window");
});

test("a surface stands by the edge facing its subject, or the end of its place nearer it", async () => {
  const ui = await import("/vendor/floating-ui.esm.js");
  const platform = windowPlatform(() => ({ width: 320, height: 120 }));
  // The side a surface on `clear` takes, quoting words that start at `column` and read
  // in `direction`, the inline edge it is held by and widens away from, and where its
  // left edge lands.
  const stands = async (clear, column = null, direction = "ltr") => {
    const surface = commentPlacement();
    const seat = surface.choose({
      clear,
      room: paragraph,
      column,
      boundary,
      element: subject,
      scroller: scroller(100),
      coarse: false,
    });
    const { reference, placement, middleware } = seat.options(ui, {
      clear,
      room: paragraph,
      row: clear.top,
      column,
      direction,
      boundary,
      fit() {},
    });
    const answer = await ui.computePosition(
      { getBoundingClientRect: () => reference },
      document.body,
      { placement, middleware, platform, strategy: "fixed" },
    );
    return [seat.side, surface.capture().holds, Math.round(answer.x)];
  };
  assert.deepEqual((await stands(block(300, 656, 300, 500))).slice(0, 2), [
    "right",
    "left",
  ]);
  // Left of its words it holds the edge beside them.
  assert.deepEqual((await stands(block(400, 880, 300, 500))).slice(0, 2), [
    "left",
    "right",
  ]);
  // Under or over, its place is the measure's 592px from the quoted words, or from
  // 700, where the measure meets the room's right edge at 1292.
  const wide = block(40, 1240, 500, 700);
  assert.deepEqual(await stands(wide, 100), ["bottom", "left", 100]);
  // Words 200px into that place are nearer its start, so it stands there and still
  // reaches them.
  assert.deepEqual(await stands(wide, 900), ["bottom", "left", 700]);
  // Words 400px in are nearer its end: it stands against the room's edge.
  assert.deepEqual(await stands(wide, 1100), ["bottom", "right", 972]);
  // Right-to-left words starting at 900 read leftward, so the place ends there and
  // the box stands at that end, its right edge at their first character.
  assert.deepEqual(await stands(wide, 900, "rtl"), ["bottom", "right", 580]);
  // Starting 200px from the room's left edge, they are nearer the start of a place
  // the room holds there.
  assert.deepEqual(await stands(wide, 208, "rtl"), ["bottom", "left", 8]);
  // On the whole paragraph it starts at the paragraph's left edge when at least
  // LEAST_CAPPED_HEIGHT clears it, and ends at the room's right edge when cramped.
  assert.deepEqual(await stands(wide), ["bottom", "left", 40]);
  const cramped = block(40, 1240, 180, 700);
  assert.deepEqual(await stands(cramped), ["bottom", "right", 972]);
  // A quoted passage on a cramped block still aligns to its words.
  assert.deepEqual(await stands(cramped, 100), ["bottom", "left", 100]);
});

test("under or over caps height to clear room when at least LEAST_CAPPED_HEIGHT fits, even after scroll", async () => {
  const ui = await import("/vendor/floating-ui.esm.js");
  const held = { name: "held", fn: ({ rects }) => ({ data: rects.floating }) };
  const placeAt = async (card, room, clear, floatingHeight) => {
    let offeredHeight = 0;
    const seat = card.choose({
      clear,
      room: paragraph,
      boundary: room,
      element: subject,
      scroller: scroller(1000),
      coarse: false,
    });
    const { reference, placement, middleware } = seat.options(ui, {
      clear,
      room: paragraph,
      row: clear.top,
      boundary: room,
      fit({ height }) {
        offeredHeight = Math.round(height);
      },
    });
    const answer = await ui.computePosition(
      { getBoundingClientRect: () => reference },
      document.body,
      {
        placement,
        middleware: [...middleware, held],
        platform: windowPlatform(() => ({ width: 592, height: floatingHeight })),
        strategy: "fixed",
      },
    );
    card.landed(answer);
    return { side: seat.side, x: Math.round(answer.x), offeredHeight };
  };

  // 960x1000-like room (height 926) over a 409px block: clearHeight = 501 >= 320.
  const tallRoom = windowBoundary(8, 8, 944, 926);
  const card = commentPlacement();
  const opened = await placeAt(card, tallRoom, block(120, 720, 525, 934), 501);
  assert.equal(opened.side, "top");
  assert.equal(opened.x, 120);
  assert.equal(opened.offeredHeight, 501);
  // Once the page scrolls the block 250px down, 750px shows above it, and the card is
  // still offered 501px.
  const scrolledUp = await placeAt(card, tallRoom, block(120, 720, 775, 1184), 501);
  assert.equal(scrolledUp.offeredHeight, 501);

  // Right at LEAST_CAPPED_HEIGHT (clearHeight = 320), the card caps; 1px tighter, it is
  // offered the full room height uncapped and aligns to the room's right edge.
  const atFloorHeight = 409 + 16 + LEAST_CAPPED_HEIGHT;
  const atFloor = await placeAt(
    commentPlacement(),
    windowBoundary(8, 8, 1264, atFloorHeight),
    block(280, 720, 196, 605),
    LEAST_CAPPED_HEIGHT,
  );
  assert.equal(atFloor.offeredHeight, LEAST_CAPPED_HEIGHT);
  assert.equal(atFloor.x, 280);

  const tightHeight = atFloorHeight - 1;
  const tight = await placeAt(
    commentPlacement(),
    windowBoundary(8, 8, 1264, tightHeight),
    block(280, 720, 196, 605),
    tightHeight,
  );
  assert.equal(tight.offeredHeight, tightHeight);
  assert.equal(tight.x, 1272 - 592);
});

test("a surface under words near a line's end crosses a sideways scroll with them", async () => {
  const ui = await import("/vendor/floating-ui.esm.js");
  const platform = windowPlatform(() => ({ width: 320, height: 120 }));
  // floating.js's own middleware, reduced to the width the landing reads.
  const held = { name: "held", fn: ({ rects }) => ({ data: rects.floating }) };
  const box = commentPlacement();
  // Words starting at `column`, in a log starting at `left` that a sideways scroll
  // moves them in, or that moves with them where a box around it scrolls.
  const place = async (column, left = 40) => {
    const wide = block(left, 1240, 500, 700);
    const seat = box.choose({
      clear: wide,
      room: paragraph,
      column,
      boundary,
      element: subject,
      scroller: scroller(100),
      coarse: false,
    });
    const { reference, placement, middleware } = seat.options(ui, {
      clear: wide,
      room: paragraph,
      row: wide.top,
      column,
      boundary,
      fit() {},
    });
    const answer = await ui.computePosition(
      { getBoundingClientRect: () => reference },
      document.body,
      { placement, middleware: [...middleware, held], platform, strategy: "fixed" },
    );
    box.landed(answer);
    return Math.round(answer.x);
  };
  // Words 1100px in stand the box against the room's right edge, its place held 192px
  // short of them by the room.
  assert.equal(await place(1100), 972);
  // A scroll carrying the words 200px left carries the box 200px with them.
  assert.equal(await place(900), 772);
  // Scrolled back, it returns to where it stood.
  assert.equal(await place(1100), 972);
  // A box around the log scrolling it 200px left carries the box the same 200px.
  assert.equal(await place(900, -160), 772);
});

test("the card Send opens holds the edge its comment box held", async () => {
  const ui = await import("/vendor/floating-ui.esm.js");
  const platform = windowPlatform(() => ({ width: 320, height: 120 }));
  const wide = block(40, 1240, 500, 700);
  // The box stood by its right edge, 1092px in, with its quoted words 200px further
  // left than where it was placed. The same task's sideways scroll carried the words to
  // 900px, nearer their place's start, where a fresh choice would hold the left edge
  // at 700px, and the place's right end stands at the room's edge, 1292px.
  const card = commentPlacement();
  card.adopt({
    box: new DOMRect(772, 716, 320, 120),
    placement: { side: "bottom", boundary: boundary.key, moved: false, holds: "right" },
  });
  const seat = card.choose({
    clear: wide,
    room: paragraph,
    column: 900,
    boundary,
    element: subject,
    scroller: scroller(100),
    coarse: false,
  });
  const { reference, placement, middleware } = seat.options(ui, {
    clear: wide,
    room: paragraph,
    row: wide.top,
    column: 900,
    boundary,
    fit() {},
  });
  const answer = await ui.computePosition(
    { getBoundingClientRect: () => reference },
    document.body,
    { placement, middleware, platform, strategy: "fixed" },
  );
  assert.equal(card.capture().holds, "right");
  assert.equal(Math.round(answer.x), 772);
});

test("a carried surface whose words scrolled past the room is no wider than the room", async () => {
  const ui = await import("/vendor/floating-ui.esm.js");
  const platform = windowPlatform(() => ({ width: 320, height: 120 }));
  const wide = block(40, 1240, 500, 700);
  // Dropped 400px left of words 900px in, which a sideways scroll then carried 1200px
  // further left, past the room's left edge.
  const surface = commentPlacement();
  surface.adopt({
    box: new DOMRect(500, 716, 320, 120),
    placement: { side: "bottom", boundary: boundary.key, moved: true, holds: "left" },
  });
  surface.choose({
    clear: wide,
    room: paragraph,
    column: 900,
    boundary,
    element: subject,
    scroller: scroller(100),
    coarse: false,
  });
  const seat = surface.choose({
    clear: wide,
    room: paragraph,
    column: -300,
    boundary,
    element: subject,
    scroller: scroller(100),
    coarse: false,
  });
  let width = null;
  const { reference, placement, middleware } = seat.options(ui, {
    clear: wide,
    room: paragraph,
    row: wide.top,
    column: -300,
    boundary,
    fit(room) {
      ({ width } = room);
    },
  });
  await ui.computePosition({ getBoundingClientRect: () => reference }, document.body, {
    placement,
    middleware,
    platform,
    strategy: "fixed",
  });
  assert.ok(width !== null && width <= boundary.width, String(width));
});

test("a surface carried left of its subject widens away from the left edge it holds", async () => {
  const ui = await import("/vendor/floating-ui.esm.js");
  const platform = windowPlatform(() => ({ width: 320, height: 120 }));
  // Words from 600px to 1280px leave room only on their left, where the box stood until
  // the reader carried it by its grip against the room's left edge.
  const words = block(600, 680, 300, 400);
  const surface = commentPlacement();
  surface.adopt({
    box: new DOMRect(8, 300, 320, 120),
    placement: { side: "left", boundary: boundary.key, moved: true, holds: "left" },
  });
  const seat = surface.choose({
    clear: words,
    room: paragraph,
    boundary,
    element: subject,
    scroller: scroller(100),
    coarse: false,
  });
  let width = null;
  const { reference, placement, middleware } = seat.options(ui, {
    clear: words,
    room: paragraph,
    row: words.top,
    boundary,
    fit(room) {
      ({ width } = room);
    },
  });
  await ui.computePosition({ getBoundingClientRect: () => reference }, document.body, {
    placement,
    middleware,
    platform,
    strategy: "fixed",
  });
  assert.equal(width, boundary.right - 8);
});

test("chrome beside a card's columns leaves it the window's height", async () => {
  const ui = await import("/vendor/floating-ui.esm.js");
  const platform = windowPlatform(() => ({ width: 320, height: 700 }));
  // A row like the floating panel's stands under the columns left of 600, so a card
  // reaching over them has 45px less room than the window's foot.
  const whole = windowBoundary(8, 50, 1284, 842);
  const rowed = Object.assign(windowBoundary(8, 50, 1284, 797), {
    across: ({ left }) => (left < 600 ? rowed : whole),
  });
  const placed = async (clear) => {
    const card = commentPlacement();
    const seat = card.choose({
      clear,
      room: paragraph,
      boundary: rowed,
      element: subject,
      scroller: scroller(1000),
      coarse: false,
    });
    let offered = null;
    const { reference, placement, middleware } = seat.options(ui, {
      clear,
      room: paragraph,
      row: clear.top,
      boundary: rowed,
      fit: ({ room }) => (offered = room),
      rises: true,
    });
    const { x, y } = await ui.computePosition(
      { getBoundingClientRect: () => reference },
      document.body,
      { placement, middleware, platform, strategy: "fixed" },
    );
    return { x, foot: y + 700, room: offered };
  };
  // Beside words that end at 600, the card stands in the margin, past the row.
  const margin = await placed(block(100, 500, 300, 330));
  assert.equal(margin.x, 616);
  assert.equal(margin.room, whole);
  assert.equal(margin.foot, whole.bottom);
  // Beside words that end at 500, it reaches over the row's columns and stops above it.
  const over = await placed(block(100, 400, 300, 330));
  assert.equal(over.room, rowed);
  assert.equal(over.foot, rowed.bottom);
});

test("a surface stands clear of chrome across the columns it may widen into", async () => {
  const ui = await import("/vendor/floating-ui.esm.js");
  const platform = windowPlatform(() => ({ width: 320, height: 700 }));
  // A panel like the floating panel stands at the window's foot right of 800. A surface
  // 320px wide right of words ending at 400 stops short of it, but widening with its
  // words to the measure would take it over the panel.
  const whole = windowBoundary(8, 50, 1284, 842);
  const paneled = Object.assign(windowBoundary(8, 50, 1284, 700), {
    across: ({ right }) => (right > 800 ? paneled : whole),
  });
  const surface = commentPlacement();
  const clear = block(100, 300, 300, 330);
  const seat = surface.choose({
    clear,
    room: paragraph,
    boundary: paneled,
    element: subject,
    scroller: scroller(1000),
    coarse: false,
  });
  let offered = null;
  const { reference, placement, middleware } = seat.options(ui, {
    clear,
    room: paragraph,
    row: clear.top,
    boundary: paneled,
    fit: ({ room }) => (offered = room),
    rises: true,
  });
  const { x, y } = await ui.computePosition(
    { getBoundingClientRect: () => reference },
    document.body,
    { placement, middleware, platform, strategy: "fixed" },
  );
  assert.equal(x, 416);
  assert.equal(offered, paneled);
  assert.equal(y + 700, paneled.bottom);
});

test("commentBoundary stays in the layout viewport across visual-viewport changes", (t) => {
  const layout = { width: 1440, height: 900 };
  const restoreDoc = {
    clientWidth: Object.getOwnPropertyDescriptor(
      document.documentElement,
      "clientWidth",
    ),
    clientHeight: Object.getOwnPropertyDescriptor(
      document.documentElement,
      "clientHeight",
    ),
    bodyRect: document.body.getBoundingClientRect,
  };
  const restoreVisual = Object.getOwnPropertyDescriptors(window.visualViewport);
  t.after(() => {
    Object.defineProperty(
      document.documentElement,
      "clientWidth",
      restoreDoc.clientWidth,
    );
    Object.defineProperty(
      document.documentElement,
      "clientHeight",
      restoreDoc.clientHeight,
    );
    document.body.getBoundingClientRect = restoreDoc.bodyRect;
    for (const name of ["offsetLeft", "offsetTop", "width", "height", "scale"])
      Object.defineProperty(window.visualViewport, name, restoreVisual[name]);
  });
  Object.defineProperty(document.documentElement, "clientWidth", {
    configurable: true,
    get: () => layout.width,
  });
  Object.defineProperty(document.documentElement, "clientHeight", {
    configurable: true,
    get: () => layout.height,
  });
  document.body.getBoundingClientRect = () =>
    new DOMRect(0, 0, layout.width, layout.height);

  const setVisual = (values) => {
    for (const [name, value] of Object.entries(values))
      Object.defineProperty(window.visualViewport, name, {
        configurable: true,
        get: () => value,
      });
  };

  setVisual({ offsetLeft: 0, offsetTop: 0, width: 1440, height: 900, scale: 1 });
  const resting = commentBoundary();

  // Pinch-zoom shrinks and pans the visual viewport; the boundary keeps the layout
  // viewport so open cards and comment boxes stay where the page placed them.
  setVisual({ offsetLeft: 120, offsetTop: 80, width: 720, height: 450, scale: 2 });
  const pinched = commentBoundary();
  assert.deepEqual(pinched.key, resting.key);
  assert.deepEqual(
    [pinched.left, pinched.top, pinched.right, pinched.bottom],
    [resting.left, resting.top, resting.right, resting.bottom],
  );
});

test("commentAttachment resolves a bounded block's enclosing scroller and commentBoundary cuts only once at crosses it", async (t) => {
  const { commentAttachment } =
    await import("/runtime/annotations/annotation-overlay/comment-placement.js");
  const { holdBound } = await import("/runtime/readings/bounds.js");
  const { registerReadingRegion } =
    await import("/runtime/readings/reading-regions.js");
  const { carriersOf, enclosingScroller, scrollChainOf, scrollersOf } =
    await import("/runtime/readings/scroll-containers.js");
  const { carried } = await import("/runtime/dom/geometry.js");

  const blockEl = document.createElement("div");
  blockEl.id = "bounded-unit-test";
  blockEl.setAttribute("data-lf-bound", "start");
  blockEl.style.overflowY = "auto";
  const childEl = document.createElement("p");
  const textNode = document.createTextNode("Quoted text inside block");
  childEl.append(textNode);
  blockEl.append(childEl);
  document.body.append(blockEl);

  const origDocWidth = Object.getOwnPropertyDescriptor(
    document.documentElement,
    "clientWidth",
  );
  const origDocHeight = Object.getOwnPropertyDescriptor(
    document.documentElement,
    "clientHeight",
  );
  const origBodyRect = document.body.getBoundingClientRect;
  Object.defineProperty(document.documentElement, "clientWidth", {
    configurable: true,
    get: () => 1440,
  });
  Object.defineProperty(document.documentElement, "clientHeight", {
    configurable: true,
    get: () => 900,
  });
  document.body.getBoundingClientRect = () => new DOMRect(0, 0, 1440, 900);
  Object.defineProperty(blockEl, "scrollHeight", {
    configurable: true,
    get: () => 600,
  });
  Object.defineProperty(blockEl, "clientHeight", {
    configurable: true,
    get: () => 200,
  });
  blockEl.getBoundingClientRect = () => new DOMRect(40, 500, 700, 200);
  childEl.getBoundingClientRect = () => new DOMRect(40, 500, 700, 24);
  blockEl.checkVisibility = () => true;
  childEl.checkVisibility = () => true;

  // Hold the block as the view that draws it does, so reading-regions knows it.
  const letGo = holdBound(blockEl, "start", (box) =>
    registerReadingRegion({
      id: "lf-region:bounded-unit-test:bound",
      host: blockEl,
      body: box,
    }),
  );

  t.after(() => {
    letGo();
    blockEl.remove();
    if (origDocWidth)
      Object.defineProperty(document.documentElement, "clientWidth", origDocWidth);
    if (origDocHeight)
      Object.defineProperty(document.documentElement, "clientHeight", origDocHeight);
    document.body.getBoundingClientRect = origBodyRect;
  });

  // Whole bounded block: scrolled by the page, never by itself.
  assert.deepEqual([...scrollersOf(blockEl)], [document.scrollingElement]);
  assert.deepEqual([...carriersOf(blockEl)], [document.scrollingElement]);
  assert.equal(enclosingScroller(blockEl), document.scrollingElement);
  assert.deepEqual([...scrollChainOf(blockEl)], [blockEl, document.scrollingElement]);
  assert.equal(carried(blockEl, blockEl, 100), 0);
  const onBlock = commentAttachment({ target: blockEl });
  assert.equal(onBlock?.scroller, document.scrollingElement);

  // Child, text node, and Range inside the bounded block: scrolled by the block.
  assert.deepEqual([...scrollersOf(childEl)], [blockEl, document.scrollingElement]);
  assert.deepEqual([...scrollersOf(textNode)], [blockEl, document.scrollingElement]);
  const directText = document.createTextNode("Direct text in block");
  blockEl.append(directText);
  const directRange = document.createRange();
  directRange.setStart(directText, 0);
  directRange.setEnd(directText, 6);
  assert.deepEqual([...scrollersOf(directRange)], [blockEl, document.scrollingElement]);
  assert.deepEqual([...carriersOf(directRange)], [blockEl, document.scrollingElement]);
  assert.equal(carried(directRange, blockEl, 100), 100);
  const onChild = commentAttachment({ target: childEl });
  assert.equal(onChild?.scroller, blockEl);
  const onQuote = commentAttachment({
    target: blockEl,
    passage: { contextNode: textNode, attachment: new DOMRect(40, 500, 100, 20) },
  });
  assert.equal(onQuote?.scroller, blockEl);

  // Bounded block cut: null while at.y >= block.top (even at y === 500), cuts at 500
  // once at.y < 500.
  const atTop = commentBoundary({ scroller: blockEl, at: { x: 40, y: 500 } });
  assert.equal(atTop.cut, null);
  const crossedTop = commentBoundary({ scroller: blockEl, at: { x: 40, y: 499 } });
  assert.equal(crossedTop.cut?.top, 500);
});

test("growing over its text pins the top edge, and scrolling or shrinking releases it", async () => {
  const ui = await import("/vendor/floating-ui.esm.js");
  let height = 161;
  const platform = windowPlatform(() => ({ width: 320, height }));
  const held = { name: "held", fn: ({ rects }) => ({ data: rects.floating }) };
  const box = commentPlacement();
  // Full-width element with 170px clear above it (50..220), so a 161px box stands at
  // y = 59 with 9px of headroom below boundary.top (50).
  const place = async (scrolled = 0) => {
    const clear = block(8, 1284, 236 - scrolled, 700 - scrolled);
    const seat = box.choose({
      clear,
      room: paragraph,
      boundary,
      element: subject,
      scroller: scroller(1000),
      coarse: false,
    });
    assert.equal(seat.side, "top");
    const { reference, placement, middleware } = seat.options(ui, {
      clear,
      room: paragraph,
      row: clear.top,
      lastRow: clear.bottom,
      boundary,
      fit() {},
    });
    const answer = await ui.computePosition(
      { getBoundingClientRect: () => reference },
      document.body,
      { placement, middleware: [...middleware, held], platform, strategy: "fixed" },
    );
    box.landed(answer);
    return answer;
  };
  assert.equal((await place()).y, 59);
  // Adding a 21px line exceeds the 9px headroom above: shift holds top at 59 and grows down.
  height = 182;
  const line2 = await place();
  assert.equal(line2.y, 59);
  assert.equal(line2.middlewareData.shift.y, 21);
  // A third line keeps top pinned at 59.
  height = 203;
  assert.equal((await place()).y, 59);
  // Scrolling down keeps the pinned box at 59; scrolling up past the rule's line
  // releases the pin and returns the box clear above its text, where the next line grows up.
  assert.equal((await place(20)).y, 59);
  assert.equal((await place(0)).y, 59);
  assert.equal((await place(-150)).y, 236 + 150 - 16 - 203);
  height = 224;
  assert.equal((await place(-150)).y, 236 + 150 - 16 - 224);
  // Back at the original scroll, shrinking to one line releases the pin cleanly, and
  // re-growing still pins top at 59.
  height = 161;
  assert.equal((await place(0)).y, 59);
  assert.equal((await place(0)).middlewareData.shift.y, 0);
  height = 182;
  assert.equal((await place(0)).y, 59);
  // Growing to the full boundary height yields to boundary.top so the box stays inside.
  height = boundary.height;
  assert.equal((await place(0)).y, boundary.top);
});

test("growing near the foot pins the foot edge, while a clamped card still regrows to the foot", async () => {
  const ui = await import("/vendor/floating-ui.esm.js");
  const over = 135;
  let under = 40;
  const platform = windowPlatform(() => ({ width: 320, height: over + under }));
  const held = { name: "held", fn: ({ rects }) => ({ data: rects.floating }) };
  const card = commentPlacement();
  const place = async ({ keeps, rises = false, scrolled = 0 }) => {
    const at = block(300, 300, 700 - scrolled, 730 - scrolled);
    const seat = card.choose({
      clear: at,
      room: paragraph,
      boundary,
      element: subject,
      scroller: scroller(1000),
      coarse: false,
    });
    assert.equal(seat.side, "right");
    const { reference, placement, middleware } = seat.options(ui, {
      clear: at,
      room: paragraph,
      row: at.top,
      lastRow: at.bottom,
      boundary,
      fit() {},
      keeps,
      under: () => under,
      rises,
    });
    const answer = await ui.computePosition(
      { getBoundingClientRect: () => reference },
      document.body,
      { placement, middleware: [...middleware, held], platform, strategy: "fixed" },
    );
    card.landed(answer);
    return answer;
  };
  // Top = 692 - CARD_LINE (659), bottom = 834, 13px above boundary.bottom (847).
  assert.equal((await place({ keeps: "line" })).y, 692 - CARD_LINE);
  // Adding a 21px line in the reply box exceeds the 13px headroom below: pin foot at 834
  // and lift top by 21px instead of moving both edges.
  under = 61;
  const line2 = await place({ keeps: "line" });
  assert.equal(line2.y, 692 - CARD_LINE - 21);
  assert.equal(line2.middlewareData.shift.y, -21);
  // Switching back to reading (`keeps: "top", rises: true`, as Escape does) holds the
  // card where it stood with no jump; scrolling up releases the pin.
  assert.equal((await place({ keeps: "top", rises: true })).y, 692 - CARD_LINE - 21);
  assert.equal(
    (await place({ keeps: "top", rises: true, scrolled: 60 })).y,
    692 - 60 - CARD_LINE,
  );

  // A card under its text that already stood clamped against the foot returns to the
  // foot after shrinking and growing back (for example, a rewrite opening and closing).
  let underHeight = 700;
  const below = commentPlacement();
  const belowPlatform = windowPlatform(() => ({ width: 320, height: underHeight }));
  const wide = block(8, 1284, 50, 230);
  const placeBelow = async () => {
    const seat = below.choose({
      clear: wide,
      room: paragraph,
      boundary,
      element: subject,
      scroller: scroller(1000),
      coarse: false,
    });
    assert.equal(seat.side, "bottom");
    const { reference, placement, middleware } = seat.options(ui, {
      clear: wide,
      room: paragraph,
      row: wide.top,
      lastRow: wide.bottom,
      boundary,
      fit() {},
      keeps: "top",
    });
    const answer = await ui.computePosition(
      { getBoundingClientRect: () => reference },
      document.body,
      {
        placement,
        middleware: [...middleware, held],
        platform: belowPlatform,
        strategy: "fixed",
      },
    );
    below.landed(answer);
    return answer.y;
  };
  assert.equal(await placeBelow(), boundary.bottom - 700);
  underHeight = 300;
  assert.equal(await placeBelow(), wide.bottom + 16);
  underHeight = 700;
  assert.equal(await placeBelow(), boundary.bottom - 700);
});

test("hiding or restoring a quoted passage keeps its seated surface in place", async () => {
  const ui = await import("/vendor/floating-ui.esm.js");
  const held = { name: "held", fn: ({ rects }) => ({ data: rects.floating }) };
  const platform = windowPlatform(() => ({ width: 320, height: 200 }));
  const placeOn =
    (card, boxAt, rowOffset) =>
    async (column, scrolled = 0) => {
      const clear = boxAt(scrolled);
      const row = column !== null ? clear.top + rowOffset : clear.top;
      const seat = card.choose({
        clear,
        room: paragraph,
        row,
        column,
        boundary,
        element: subject,
        scroller: scroller(1000),
        coarse: false,
      });
      let offeredWidth = null;
      const { reference, placement, middleware } = seat.options(ui, {
        clear,
        room: paragraph,
        row,
        lastRow: clear.bottom,
        column,
        boundary,
        fit(room) {
          offeredWidth = room.width;
        },
        keeps: "top",
      });
      const answer = await ui.computePosition(
        { getBoundingClientRect: () => reference },
        document.body,
        { placement, middleware: [...middleware, held], platform, strategy: "fixed" },
      );
      card.landed(answer);
      return {
        side: seat.side,
        x: Math.round(answer.x),
        y: Math.round(answer.y),
        offeredWidth,
      };
    };

  // Beside: a 700px block from x=200..900 with a quote 212px in, 120px below its top.
  const placeBeside = placeOn(
    commentPlacement(),
    (scrolled) => block(200, 700, 220 - scrolled, 700 - scrolled),
    120,
  );
  const withQuote = await placeBeside(412);
  assert.equal(withQuote.side, "right");
  assert.equal(withQuote.x, 916);
  // Hiding the passage keeps the card at the same spot and lane width, scrolling still
  // carries it with the block, and restoring returns cleanly to passage tracking.
  assert.deepEqual(await placeBeside(null), withQuote);
  const scrolledHidden = await placeBeside(null, 80);
  assert.deepEqual(scrolledHidden, { ...withQuote, y: withQuote.y - 80 });
  assert.deepEqual(await placeBeside(412, 80), scrolledHidden);

  // Below: wide block whose card stands under its quote; hiding the quote while the
  // page scrolls keeps the card horizontally aligned and vertically clear of the block.
  const placeBelow = placeOn(
    commentPlacement(),
    (scrolled) => block(40, 1240, 200 - scrolled, 420 - scrolled),
    80,
  );
  const underQuote = await placeBelow(260);
  assert.equal(underQuote.side, "bottom");
  assert.deepEqual([underQuote.x, underQuote.y], [260, 436]);
  const hiddenBelow = await placeBelow(null, 50);
  assert.deepEqual([hiddenBelow.x, hiddenBelow.y], [260, 386]);
  assert.deepEqual(await placeBelow(260, 50), hiddenBelow);
});

test("commentAttachment falls back contextNode to target when a passage has no drawn attachment", async (t) => {
  const { commentAttachment } =
    await import("/runtime/annotations/annotation-overlay/comment-placement.js");
  const host = document.createElement("div");
  const hidden = document.createElement("p");
  const text = document.createTextNode("hidden quote");
  hidden.append(text);
  host.append(hidden);
  document.body.append(host);
  host.getBoundingClientRect = () => new DOMRect(100, 200, 600, 300);
  host.checkVisibility = () => true;
  hidden.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
  hidden.checkVisibility = () => false;
  t.after(() => host.remove());

  const place = commentAttachment({
    target: host,
    passage: { contextNode: text, attachment: null },
  });
  assert.equal(place?.contextNode, host);
  assert.equal(place?.column, null);
});

const setViewport = (t, width, height) => {
  const root = document.documentElement;
  const origW = Object.getOwnPropertyDescriptor(root, "clientWidth");
  const origH = Object.getOwnPropertyDescriptor(root, "clientHeight");
  const origBody = document.body.getBoundingClientRect;
  Object.defineProperties(root, {
    clientWidth: { configurable: true, get: () => width },
    clientHeight: { configurable: true, get: () => height },
  });
  document.body.getBoundingClientRect = () => new DOMRect(0, 0, width, height);
  t.after(() => {
    if (origW) Object.defineProperty(root, "clientWidth", origW);
    if (origH) Object.defineProperty(root, "clientHeight", origH);
    document.body.getBoundingClientRect = origBody;
  });
};

test("commentBoundary unwraps in-flow and sticky widget scrollers while keeping panes and full-height workspace regions bounded", async (t) => {
  const { registerReadingRegion } =
    await import("/runtime/readings/reading-regions.js");
  const { flowOf } =
    await import("/runtime/annotations/annotation-overlay/margin-layout.js");
  setViewport(t, 1440, 900);

  const stops = [];
  const makeBox = (
    id,
    rect,
    { host, attrs = {}, hostAttrs = {}, style = {}, hostStyle = {} } = {},
  ) => {
    const el = document.createElement("div");
    el.id = id;
    el.style.overflowY = "auto";
    for (const [k, v] of Object.entries(style)) el.style.setProperty(k, v);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    el.getBoundingClientRect = () => new DOMRect(...rect);
    el.checkVisibility = () => true;
    const regionHost = host ?? el;
    if (host) {
      for (const [k, v] of Object.entries(hostAttrs)) host.setAttribute(k, v);
      for (const [k, v] of Object.entries(hostStyle)) host.style.setProperty(k, v);
      host.getBoundingClientRect = () => new DOMRect(...rect);
      host.checkVisibility = () => true;
      host.append(el);
      document.body.append(host);
    } else {
      document.body.append(el);
    }
    stops.push(
      registerReadingRegion({ id: `lf-region:${id}:r`, host: regionHost, body: el }),
    );
    return { el, host: regionHost };
  };

  // Sticky toolbar in a full-height split (still unwraps because it is sticky).
  const workspaceSplit = document.createElement("div");
  workspaceSplit.style.setProperty("--lf-full-height", "1");
  document.body.append(workspaceSplit);
  const toolbarEl = document.createElement("div");
  toolbarEl.id = "widget-toolbar";
  toolbarEl.style.overflowY = "auto";
  toolbarEl.style.position = "sticky";
  toolbarEl.getBoundingClientRect = () => new DOMRect(24, 490, 900, 210);
  toolbarEl.checkVisibility = () => true;
  workspaceSplit.append(toolbarEl);
  stops.push(
    registerReadingRegion({
      id: "lf-region:widget-toolbar:r",
      host: toolbarEl,
      body: toolbarEl,
    }),
  );

  // In-flow widget-generated pane (e.g. stacked controls bar in a column playground:
  // no `--lf-full-height: 1`, so it unwraps into the page flow).
  const inFlowGenPane = makeBox("in-flow-gen-body", [24, 260, 600, 115], {
    host: document.createElement("div"),
    hostAttrs: { "data-lf-reading-role": "pane", "data-lf-generated": "" },
  });

  // Full-height widget-generated pane (e.g. workspace playground preview pane).
  const fullHeightGenPane = makeBox("workspace-gen-body", [24, 60, 900, 700], {
    host: document.createElement("div"),
    hostAttrs: { "data-lf-reading-role": "pane", "data-lf-generated": "" },
    hostStyle: { "--lf-full-height": "1" },
  });

  // Full-height side-list tab panel (no `reading-role="pane"`, parent has `--lf-full-height: 1`).
  const sideTabs = document.createElement("div");
  sideTabs.style.setProperty("--lf-full-height", "1");
  document.body.append(sideTabs);
  const tabPanel = document.createElement("div");
  tabPanel.id = "side-tab-panel";
  tabPanel.style.overflowY = "auto";
  tabPanel.getBoundingClientRect = () => new DOMRect(300, 40, 1100, 820);
  tabPanel.checkVisibility = () => true;
  sideTabs.append(tabPanel);
  stops.push(
    registerReadingRegion({
      id: "lf-region:side-tab-panel:panel",
      host: tabPanel,
      body: tabPanel,
    }),
  );

  // Authored pane (data-lf-reading-role="pane", even without `--lf-full-height: 1`).
  const authoredPane = makeBox("authored-pane-body", [24, 60, 600, 700], {
    host: document.createElement("div"),
    hostAttrs: { "data-lf-reading-role": "pane" },
  });

  // Workspace body (parent `<main class="layout-workspace">` carries `--lf-full-height: 1`).
  const workspaceMain = document.createElement("main");
  workspaceMain.style.setProperty("--lf-full-height", "1");
  document.body.append(workspaceMain);
  const workspaceBody = document.createElement("div");
  workspaceBody.id = "workspace-body";
  workspaceBody.style.overflowY = "auto";
  workspaceBody.setAttribute("data-lf-scroll", "layout");
  workspaceBody.getBoundingClientRect = () => new DOMRect(12, 48, 1416, 840);
  workspaceBody.checkVisibility = () => true;
  workspaceMain.append(workspaceBody);
  stops.push(
    registerReadingRegion({
      id: "lf-region:workspace-body:layout",
      host: workspaceBody,
      body: workspaceBody,
    }),
  );

  t.after(() => {
    for (const stop of stops) stop();
    for (const node of [
      workspaceSplit,
      sideTabs,
      workspaceMain,
      inFlowGenPane.host,
      fullHeightGenPane.host,
      authoredPane.host,
    ])
      node.remove();
  });

  // Sticky widget toolbar and in-flow generated controls bar unwrap to page flow, take
  // window height, and cut only once `at` crosses their edges.
  for (const [label, el, insideAt, outsideAt, expectedTop] of [
    ["sticky toolbar", toolbarEl, { x: 100, y: 510 }, { x: 100, y: 480 }, 490],
    [
      "in-flow generated pane",
      inFlowGenPane.el,
      { x: 100, y: 290 },
      { x: 100, y: 250 },
      260,
    ],
  ]) {
    assert.deepEqual(
      flowOf(el),
      {
        blocks: [el],
        flow: document.scrollingElement,
        frame: document.scrollingElement,
      },
      label,
    );
    const room = commentBoundary({ scroller: el, at: insideAt });
    assert.equal(room.height, 900 - 16, label);
    assert.equal(room.cut, null, label);
    const cut = commentBoundary({ scroller: el, at: outsideAt });
    assert.equal(cut.cut?.top, expectedTop, label);
  }

  // Full-height workspace regions, authored panes, and workspace bodies keep their own room.
  for (const [label, box, expectedHeight] of [
    ["full-height generated pane", fullHeightGenPane.el, 700 - 16],
    ["full-height side-tab panel", tabPanel, 820 - 16],
    ["authored pane", authoredPane.el, 700 - 16],
    ["workspace body", workspaceBody, 840 - 16],
  ]) {
    assert.deepEqual(flowOf(box), { blocks: [], flow: box, frame: box }, label);
    const room = commentBoundary({ scroller: box, at: { x: 400, y: 200 } });
    assert.equal(room.height, expectedHeight, label);
    assert.notEqual(room.cut, null, label);
  }
});

test("commentBoundary bounds a bounded pane's header and footer to its host while keeping flow and narrow panes clear", async (t) => {
  const { COMMENT_GAP, commentAttachment, makeRoom } =
    await import("/runtime/annotations/annotation-overlay/comment-placement.js");
  const { registerReadingRegion } =
    await import("/runtime/readings/reading-regions.js");
  setViewport(t, 1440, 900);

  const stops = [];
  const rectOf = (el, [x, y, w, h]) => {
    el.getBoundingClientRect = () => new DOMRect(x, y, w, h);
    el.checkVisibility = () => true;
    Object.defineProperties(el, {
      clientWidth: { configurable: true, get: () => w },
      clientHeight: { configurable: true, get: () => h },
    });
  };
  const makePane = (
    id,
    [x, y, w, h],
    { overflowY = "auto", parent = document.body } = {},
  ) => {
    const [head, body, foot] = ["header", "div", "footer"].map((tag) =>
      document.createElement(tag),
    );
    const [host, headChild, bodyChild, footChild] = ["div", "h2", "p", "div"].map(
      (tag) => document.createElement(tag),
    );
    const footText = document.createTextNode("Decision");
    host.id = id;
    host.setAttribute("data-lf-reading-role", "pane");
    body.id = `${id}-body`;
    body.style.overflowY = overflowY;
    rectOf(host, [x, y, w, h]);
    rectOf(head, [x, y, w, 40]);
    rectOf(headChild, [x, y, w, 40]);
    rectOf(body, [x, y + 40, w, h - 100]);
    rectOf(bodyChild, [x, y + 50, w, 24]);
    rectOf(foot, [x, y + h - 60, w, 60]);
    rectOf(footChild, [x, y + h - 60, w, 60]);
    head.append(headChild);
    body.append(bodyChild);
    footChild.append(footText);
    foot.append(footChild);
    host.append(head, body, foot);
    parent.append(host);
    stops.push(registerReadingRegion({ id: `lf-region:${id}:body`, host, body }));
    return { host, headChild, body, bodyChild, footChild, footText };
  };

  const ws = document.createElement("main");
  ws.style.setProperty("--lf-full-height", "1");
  rectOf(ws, [0, 0, 1440, 900]);
  const grid = document.createElement("div");
  grid.id = "ws-grid";
  grid.style.overflowY = "auto";
  rectOf(grid, [16, 48, 1408, 840]);
  Object.defineProperty(grid, "scrollHeight", { configurable: true, get: () => 3000 });
  ws.append(grid);
  document.body.append(ws);
  stops.push(
    registerReadingRegion({ id: "lf-region:ws-grid:layout", host: grid, body: grid }),
  );

  const review = makePane("review", [1064, 48, 360, 840], { parent: grid });
  const narrow = makePane("narrow", [16, 48, 260, 840], { parent: grid });
  const flowing = makePane("flowing", [100, 100, 400, 500], { overflowY: "visible" });
  const outer = makePane("outer", [400, 48, 600, 800]);
  const innerFlow = makePane("inner-flow", [420, 120, 500, 260], {
    overflowY: "visible",
    parent: outer.body,
  });
  const innerBounded = makePane("inner-bounded", [420, 400, 400, 360], {
    parent: outer.body,
  });

  t.after(() => {
    for (const stop of stops) stop();
    for (const node of [ws, flowing.host, outer.host]) node.remove();
  });

  const roomFor = (target, passage = null, at = null) => {
    const { scroller: s, contextNode: context } = commentAttachment({
      target,
      passage,
    });
    return commentBoundary({ scroller: s, context, at });
  };
  const doc = document.scrollingElement;
  const g = COMMENT_GAP;
  const revCut = { left: 1064, top: 48, right: 1424, bottom: 888 };
  const revEdge = { inRegion: true, left: 1064 + g, right: 1424 - g, cut: revCut };
  const winEdge = { inRegion: false, width: 1440 - 2 * g, cut: null };
  const footQuote = {
    contextNode: review.footText,
    attachment: block(1070, 60, 840, 860),
  };
  const cases = [
    ["footer", review.footChild, null, { x: 1070, y: 840 }, review.host, grid, revEdge],
    [
      "footer text",
      review.footChild,
      footQuote,
      { x: 1070, y: 840 },
      review.host,
      grid,
      revEdge,
    ],
    ["header", review.headChild, null, { x: 1070, y: 60 }, review.host, grid, revEdge],
    [
      "body",
      review.bodyChild,
      null,
      null,
      review.body,
      review.body,
      { top: 88 + g, bottom: 828 - g },
    ],
    ["pane host", review.host, null, null, grid, grid, { inRegion: true }],
    ["narrow", narrow.footChild, null, null, narrow.host, grid, winEdge],
    ["flowing", flowing.footChild, null, null, doc, doc, winEdge],
    ["nested flow", innerFlow.footChild, null, null, outer.body, outer.body, {}],
    [
      "nested",
      innerBounded.footChild,
      null,
      null,
      innerBounded.host,
      outer.body,
      { left: 420 + g, right: 820 - g },
    ],
  ];
  for (const [label, target, passage, at, frame, scrollerEl, extra] of cases) {
    const room = roomFor(target, passage, at);
    for (const [k, v] of Object.entries({ frame, scroller: scrollerEl, ...extra }))
      assert.deepEqual(room[k], v, `${label}.${k}`);
  }
  assert.equal(commentBoundary({ context: review.footChild }).frame, review.host);

  // `makeRoom` and `commentSide` cap travel to `frame`'s clipped overhang when
  // `inRegion && frame !== scroller`: unclipped never loops, clipped stops at overhang,
  // and a narrow pane yielded to the window still scrolls.
  const noRoom = { left: 0, top: 0, right: 0, bottom: 0 };
  const checkMove = (side, el, clear, h, moved, top) => {
    const near = { clear, extent: clear, room: noRoom, element: el };
    assert.equal(makeRoom(side, near, h, roomFor(el), grid), moved);
    assert.equal(grid.scrollTop, top);
  };
  grid.scrollTop = 300;
  checkMove("bottom", review.headChild, block(1064, 360, 100, 140), 760, false, 300);
  const clipped = makePane("clipped", [600, 400, 360, 508], { parent: grid });
  checkMove("bottom", clipped.headChild, block(600, 360, 450, 490), 420, true, 320);
  rectOf(clipped.host, [600, 18, 360, 600]);
  checkMove("top", clipped.footChild, block(600, 360, 530, 570), 500, true, 290);
  checkMove("bottom", narrow.footChild, block(16, 260, 780, 820), 200, true, 426);

  grid.scrollTop = 0;
  const shortPane = makePane("short", [600, 48, 360, 200], { parent: grid });
  const clear = block(600, 360, 134, 174);
  assert.equal(
    commentSide({
      clear,
      extent: clear,
      room: noRoom,
      boundary: roomFor(shortPane.footChild),
      width: 320,
      scroller: grid,
      element: shortPane.footChild,
      coarse: false,
    }),
    "top",
  );
});
