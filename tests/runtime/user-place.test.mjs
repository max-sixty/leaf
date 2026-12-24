/* The user's place in a scroller, and the one hold that keeps it across a change.

   Asked over boxes this file states, since happy-dom lays nothing out: focus is where
   the user is while they see it on screen, a stuck header
   included, and not once they scrolled it away; a hold puts the node it read
   back where it stood, or its stand-in where the change hid it, paying only for what
   the browser's own anchoring left. The user's place across a reading is the first the
   change moved of those they named, a field they type in before a resting pointer and
   the pointer only on a control, and its keep yields to a scroll since in a box scrolling
   the place and to the user's own press or key, but not to typing into the field it
   holds. */

import assert from "node:assert/strict";
import test from "node:test";
import { byUser } from "./user-event.mjs";

import { registerReadingRegion } from "/runtime/readings/reading-regions.js";
import { recentPlaceInput } from "/runtime/dom/focus.js";
import { pointerAt } from "/runtime/base/pointer.js";
import { startScroll } from "/runtime/dom/scrolling.js";
import { provideDocumentLayer } from "/runtime/base/document-context.js";
import { scrollAimLayer } from "/runtime/readings/scroll-containers.js";
import {
  focusPlace,
  holdPlace,
  holdPlaceOf,
  holdUserPlace,
} from "/runtime/readings/user-place.js";

let panes = 0;

// A scroller whose boxes are stated: each node's viewport top is its content top less
// the scroller's scrollTop. It is a reading region (readings/reading-regions.js, `registerReadingRegion`), so
// the scroll walk finds it.
document.body.dataset.lfPresented = "";
function laidOut() {
  const scroller = document.createElement("div");
  scroller.style.overflowY = "auto";
  document.body.append(scroller);
  registerReadingRegion({ id: `test-pane-${++panes}`, host: scroller, body: scroller });
  let scrollTop = 0;
  Object.defineProperty(scroller, "scrollTop", {
    get: () => scrollTop,
    set: (value) => {
      scrollTop = value;
    },
  });
  Object.defineProperties(scroller, {
    scrollHeight: { get: () => 5000 },
    clientHeight: { get: () => 400 },
    clientWidth: { get: () => 300 },
  });
  scroller.scrollTo = ({ top }) => {
    scrollTop = top;
  };
  scroller.getBoundingClientRect = () => new DOMRect(0, 0, 300, 400);
  const at = new Map();
  const item = (id, contentTop, height = 100) => {
    const node = document.createElement("section");
    node.className = "item";
    node.dataset.id = id;
    at.set(node, contentTop);
    node.getBoundingClientRect = () =>
      new DOMRect(0, at.get(node) - scrollTop, 300, node.hidden ? 0 : height);
    return node;
  };
  return {
    scroller,
    item,
    at,
    scrolled: () => scrollTop,
    scrollTo: (y) => (scrollTop = y),
  };
}

test("focus is where the user is while they see it on screen", () => {
  const { scroller, item, scrollTo } = laidOut();
  const [first, second] = [item("a", 1000), item("b", 1250)];
  first.tabIndex = 0;
  // A heading sticking at the scroller's top, which holds it at its own place until
  // its section scrolls past that top.
  const heading = document.createElement("h2");
  heading.tabIndex = 0;
  heading.style.position = "sticky";
  heading.style.top = "0px";
  heading.getBoundingClientRect = () =>
    new DOMRect(0, Math.max(second.getBoundingClientRect().top, 0), 300, 20);
  second.append(heading);
  scroller.append(first, second);

  scrollTo(1000);
  first.focus();
  assert.equal(focusPlace(), first);
  scrollTo(3000);
  assert.equal(focusPlace(), null, "focus scrolled away was still where the user is");
  // Visibility follows the scroll position, even before the next paint.
  scrollTo(1000);
  assert.equal(focusPlace(), first);
  scrollTo(4000);
  assert.equal(focusPlace(), null);
  scrollTo(850);
  assert.equal(focusPlace(), first);
  scrollTo(3000);
  // A card sliding into view keeps focus current even while a box
  // clips it meanwhile; an endless animation, as the sheen's, a fade, a slide held paused
  // and one on a pseudo-element bring the user nowhere.
  const sliding =
    ({
      endTime = 150,
      playState = "running",
      property = "transform",
      pseudoElement = null,
    } = {}) =>
    () => [
      /** @type {Animation} */ (
        /** @type {unknown} */ ({
          playState,
          effect: {
            target: first,
            pseudoElement,
            getComputedTiming: () => ({ endTime }),
            getKeyframes: () => [{ [property]: "none" }],
          },
        })
      ),
    ];
  const animations = document.getAnimations;
  try {
    document.getAnimations = sliding();
    assert.equal(focusPlace(), first, "a slide under way didn't carry the user there");
    // A box unfolding by its edges and size, as the floating panel does from its mark,
    // carries the control it holds into place too.
    for (const property of ["width", "left", "height"]) {
      document.getAnimations = sliding({ property });
      assert.equal(focusPlace(), first, `a box's ${property} motion let go of focus`);
    }
    document.getAnimations = sliding({ endTime: Infinity });
    assert.equal(focusPlace(), null, "an endless animation kept focus the place");
    document.getAnimations = sliding({ property: "opacity" });
    assert.equal(focusPlace(), null, "a fade kept focus the place");
    document.getAnimations = sliding({ playState: "paused" });
    assert.equal(focusPlace(), null, "a slide held paused kept focus the place");
    document.getAnimations = sliding({ pseudoElement: "::before" });
    assert.equal(focusPlace(), null, "a pseudo-element's slide kept focus the place");
  } finally {
    document.getAnimations = animations;
  }

  // A stuck heading stays in front of the user, so a key pressed there acts there.
  scrollTo(1000);
  heading.focus();
  assert.equal(focusPlace(), heading);
  scrollTo(1300);
  assert.equal(
    focusPlace(),
    heading,
    "a stuck heading in view was not where the user is",
  );
  scroller.remove();
});

test("a wheel leaves the precise pointer position intact", () => {
  const movement = new Event("pointermove");
  Object.defineProperties(movement, {
    clientX: { value: 120.5 },
    clientY: { value: 240.25 },
  });
  document.dispatchEvent(movement);
  document.dispatchEvent(new Event("wheel"));
  assert.deepEqual(pointerAt(), { x: 120.5, y: 240.25 });
});

test("a mouse that leaves the window stands nowhere, and a lifted finger stays", () => {
  /** @param {string} type @param {object} fields */
  const send = (type, fields) => {
    const event = new Event(type);
    for (const [name, value] of Object.entries(fields))
      Object.defineProperty(event, name, { value });
    document.dispatchEvent(event);
  };
  send("pointermove", { clientX: 40, clientY: 50 });
  // Out to another element of the page: the mouse is still over it.
  send("pointerout", { pointerType: "mouse", relatedTarget: document.body });
  assert.deepEqual(pointerAt(), { x: 40, y: 50 });
  send("pointerout", { pointerType: "touch", relatedTarget: null });
  assert.deepEqual(pointerAt(), { x: 40, y: 50 });
  send("pointerout", { pointerType: "mouse", relatedTarget: null });
  assert.deepEqual(pointerAt(), { x: -1, y: -1 });
});

test("a hold pays for the growth above its node that anchoring left", () => {
  const { scroller, item, at, scrolled, scrollTo } = laidOut();
  const [above, read] = [item("a", 1000), item("b", 1150)];
  scroller.append(above, read);
  scrollTo(1100);
  const hold = holdPlaceOf(read);
  // The edit grows the block above by 126px, and the browser's anchoring, holding that
  // block's top, paid for none of it.
  at.set(read, 1276);
  hold();
  assert.equal(scrolled(), 1226);
  assert.equal(read.getBoundingClientRect().top, 50);
  // Where anchoring already paid, the hold has nothing left to pay.
  const again = holdPlaceOf(read);
  at.set(read, 1300);
  scrollTo(1250);
  again();
  assert.equal(scrolled(), 1250);
  scroller.remove();
});

test("a node the change hid or removed holds nothing", () => {
  const { scroller, item, scrolled, scrollTo } = laidOut();
  const [gist, folded] = [item("gist", 1000), item("folded", 1100)];
  scroller.append(gist, folded);
  scrollTo(1080);
  const hidden = holdPlaceOf(folded);
  // happy-dom applies no user-agent sheet, so the block states what `[hidden]` computes.
  folded.hidden = true;
  folded.style.display = "none";
  hidden();
  assert.equal(scrolled(), 1080);
  const removed = holdPlaceOf(gist);
  gist.remove();
  scrollTo(900);
  removed();
  assert.equal(scrolled(), 900);
  scroller.remove();
});

let stood = 10;
function pointerMoves(to) {
  const movement = new Event("pointermove");
  Object.defineProperties(movement, { clientX: { value: to }, clientY: { value: to } });
  document.dispatchEvent(movement);
}
// The pointer moved to rest over `node`, as the platform reports what lies under it.
/** @param {Element | null} node */
function restOn(node) {
  document.elementFromPoint = () => node;
  pointerMoves(++stood);
}

test("the keep puts back the first place the change moved", () => {
  const page = laidOut();
  const rail = laidOut();
  const read = page.item("read", 1150);
  const resting = rail.item("rail", 0);
  page.scroller.append(read);
  rail.scroller.append(resting);
  page.scrollTo(1100);
  read.tabIndex = 0;
  read.focus();
  // The pointer, moved last, rests on a rail of its own that the edit leaves still, so
  // the focused block it pushed down 126px is the place kept.
  restOn(resting);
  assert.equal(recentPlaceInput(), "pointer");
  const keep = holdUserPlace();
  page.at.set(read, 1276);
  keep();
  assert.equal(page.scrolled(), 1226);
  // With focus in a field that names no place, the row under the resting pointer is kept.
  const search = document.createElement("input");
  document.body.append(search);
  search.focus();
  read.setAttribute("role", "button");
  restOn(read);
  const row = holdUserPlace();
  page.at.set(read, 1400);
  row();
  assert.equal(page.scrolled(), 1350);
  [page.scroller, rail.scroller, search].forEach((node) => node.remove());
  restOn(null);
});

test("a move sent where the pointer already stands names no place", () => {
  const { scroller, item, scrollTo } = laidOut();
  const [resting, held] = [item("resting", 1120), item("held", 1150)];
  scroller.append(resting, held);
  scrollTo(1100);
  restOn(resting);
  held.tabIndex = 0;
  held.focus();
  // WebKit sends one as a scroll passes under a still pointer.
  pointerMoves(stood);
  assert.equal(recentPlaceInput(), "focus");
  scroller.remove();
  restOn(null);
});

test("a place the change left still keeps its scroller", () => {
  const { scroller, item, at, scrolled, scrollTo } = laidOut();
  const [above, below] = [item("above", 1150), item("below", 1300)];
  scroller.append(above, below);
  scrollTo(1100);
  // Focus arrives last on the upper block, with the pointer resting on the lower one;
  // news joins between them, and anchoring holds the upper block.
  below.setAttribute("role", "button");
  restOn(below);
  above.tabIndex = 0;
  above.focus();
  assert.equal(recentPlaceInput(), "focus");
  const keep = holdUserPlace();
  at.set(below, 1426);
  keep();
  assert.equal(scrolled(), 1100, "the block under the pointer moved the focused one");
  scroller.remove();
  restOn(null);
});

test("the keep yields to a scroll or the user's own act, and typing leaves it kept", () => {
  /** @param {string} type @param {Element} at */
  const key = (type, at) =>
    at.dispatchEvent(byUser(new Event(type, { bubbles: true })));
  for (const [act, typed, kept] of [
    [
      "a scroll under way",
      false,
      (_, /** @type {Element} */ box) => box.dispatchEvent(new Event("scroll")),
      1100,
    ],
    ["a press", false, (/** @type {Element} */ box) => key("pointerdown", box), 1100],
    [
      "a key at a control",
      false,
      (/** @type {Element} */ box) => key("keydown", box),
      1100,
    ],
    [
      "a key typed into the field",
      true,
      (/** @type {Element} */ box) => key("keydown", box),
      1226,
    ],
    [
      "words typed into the field",
      true,
      (/** @type {Element} */ box) => key("input", box),
      1226,
    ],
  ].map(([name, typed, since, kept]) => [{ name, since }, typed, kept])) {
    const { scroller, item, at, scrolled, scrollTo } = laidOut();
    const read = item("read", 1150);
    scroller.append(read);
    scrollTo(1100);
    if (typed) read.contentEditable = "true";
    else read.tabIndex = 0;
    read.focus();
    const keep = holdUserPlace();
    at.set(read, 1276);
    act.since(read, scroller);
    keep();
    assert.equal(scrolled(), kept, act.name);
    scroller.remove();
  }
});

test("the keep yields to a finger once it travels as a scroll does, not to a tap's slide or a handle's drag", () => {
  const stop = provideDocumentLayer(document, scrollAimLayer);
  for (const [
    across,
    down,
    touchAction,
    kept,
    on = "words",
  ] of /** @type {[number, number, string, number, string?][]} */ ([
    [0, 4, "auto", 1226],
    [0, 20, "auto", 1100],
    [0, 20, "pan-y", 1100],
    [20, 0, "pan-y", 1226],
    [0, 20, "none", 1226],
    [0, 20, "auto", 1100, "slider"],
    [20, 0, "auto", 1226, "slider"],
  ])) {
    const { scroller, item, at, scrolled, scrollTo } = laidOut();
    const read = item("read", 1150);
    const slider = document.createElement("input");
    slider.type = "range";
    slider.style.touchAction = "auto";
    read.append(slider);
    scroller.append(read);
    scrollTo(1100);
    read.style.touchAction = touchAction;
    scroller.style.touchAction = "auto";
    read.tabIndex = 0;
    read.focus();
    /** @param {string} type @param {number} clientX @param {number} clientY */
    const finger = (type, clientX, clientY) =>
      (on === "slider" ? slider : read).dispatchEvent(
        byUser(
          Object.assign(new Event(type, { bubbles: true, composed: true }), {
            touches: [{ clientX, clientY }],
          }),
        ),
      );
    finger("touchstart", 200, 200);
    const keep = holdUserPlace();
    at.set(read, 1276);
    finger("touchmove", 200 + across, 200 + down);
    keep();
    assert.equal(
      scrolled(),
      kept,
      `${across}px across, ${down}px down on the ${on}, ${touchAction}`,
    );
    scroller.remove();
  }
  stop();
});

test("the keep yields to a choice in a box scrolling its place, not in another", () => {
  for (const [where, kept] of [
    ["another box", 1226],
    ["its own box", 1100],
  ]) {
    const page = laidOut();
    const other = laidOut();
    const read = page.item("read", 1150);
    page.scroller.append(read);
    page.scrollTo(1100);
    read.tabIndex = 0;
    read.focus();
    const keep = holdUserPlace();
    page.at.set(read, 1276);
    startScroll(where === "its own box" ? page.scroller : other.scroller);
    keep();
    assert.equal(page.scrolled(), kept, where);
    [page.scroller, other.scroller].forEach((node) => node.remove());
  }
});

test("a field the user types in comes before a resting pointer, which names a control", () => {
  const { scroller, item, at, scrolled, scrollTo } = laidOut();
  const [control, field] = [item("control", 1120), item("field", 1150)];
  control.setAttribute("role", "button");
  field.contentEditable = "true";
  scroller.append(control, field);
  scrollTo(1100);
  field.focus();
  // The pointer, moved last, rests on a control the answer joining between them leaves
  // still; the field being typed in is still the place kept.
  restOn(control);
  assert.equal(recentPlaceInput(), "pointer");
  const typing = holdUserPlace();
  at.set(field, 1276);
  typing();
  assert.equal(scrolled(), 1226);
  // Resting on the page's background, a pointer names nothing, and focus on a control
  // that types nothing is kept.
  const background = item("background", 1200);
  scroller.append(background);
  field.contentEditable = "false";
  field.tabIndex = 0;
  field.focus();
  restOn(background);
  const pointed = holdUserPlace();
  at.set(field, 1400);
  pointed();
  assert.equal(scrolled(), 1350);
  scroller.remove();
  restOn(null);
});

// What stands at the reading line, as the platform answers for the point: an element
// that holds no words.
/** @param {Element | null} node */
function readAt(node) {
  document.elementFromPoint = () => node;
  document.caretPositionFromPoint = () => null;
}

test("a module's hold lands the stand-in where the block its change hid began", () => {
  const { scroller, item, scrolled, scrollTo } = laidOut();
  const [gist, folded, line] = [
    item("gist", 1000),
    item("folded", 1100, 300),
    item("line", 1250, 20),
  ];
  folded.append(line);
  scroller.append(gist, folded);
  /** @param {Element} node */
  const standIn = (node) => (folded.contains(node) ? gist : null);
  // The block began 40px down the window, with the line read 150px inside it.
  scrollTo(1060);
  readAt(line);
  const hold = holdPlace(scroller, standIn);
  folded.style.display = "none";
  hold();
  assert.equal(gist.getBoundingClientRect().top, 40);
  // A block that began above the window: the stand-in lands where the line stood.
  folded.style.display = "";
  scrollTo(1200);
  const begun = holdPlace(scroller, standIn);
  folded.style.display = "none";
  begun();
  assert.equal(gist.getBoundingClientRect().top, 50);
  assert.equal(scrolled(), 950);
  scroller.remove();
  readAt(null);
});

test("a block folded until found gives way to its stand-in, though it keeps a box", () => {
  const { scroller, item, scrolled, scrollTo } = laidOut();
  const [gist, folded] = [item("gist", 1000), item("folded", 1100)];
  scroller.append(gist, folded);
  scrollTo(1080);
  readAt(folded);
  const hold = holdPlace(scroller, (node) => (node === folded ? gist : null));
  // `hidden="until-found"` keeps the block's box and hides its contents.
  folded.setAttribute("hidden", "until-found");
  folded.style.display = "block";
  assert.ok(folded.checkVisibility());
  hold();
  assert.equal(scrolled(), 980);
  scroller.remove();
  readAt(null);
});

test("a module's hold asks the stand-in of the widget whose own tree held the words", () => {
  const { scroller, item, scrollTo } = laidOut();
  const [gist, widget, line] = [
    item("gist", 1000),
    item("widget", 1100, 300),
    item("line", 1250, 20),
  ];
  widget.attachShadow({ mode: "open" }).append(line);
  scroller.append(gist, widget);
  scrollTo(1060);
  readAt(line);
  /** @type {Element[]} */
  const asked = [];
  const hold = holdPlace(scroller, (node) => {
    asked.push(node);
    return gist;
  });
  // happy-dom's `checkVisibility` stops at a shadow root, so the line states what the
  // browser answers for a node under a hidden host.
  widget.style.display = "none";
  line.style.display = "none";
  hold();
  assert.deepEqual(asked, [widget]);
  assert.equal(gist.getBoundingClientRect().top, 40);
  scroller.remove();
  readAt(null);
});

test("a box with no box of its own marks no place for a stand-in", () => {
  const { scroller, item, scrollTo } = laidOut();
  const [gist, folded] = [item("gist", 1000), item("folded", 1100)];
  // A wrapper that is `display: contents`, as the platform answers for one.
  const wrapper = document.createElement("div");
  wrapper.checkVisibility = () => false;
  wrapper.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
  wrapper.append(gist, folded);
  scroller.append(wrapper);
  scrollTo(1060);
  readAt(folded);
  const hold = holdPlace(scroller, () => gist);
  folded.style.display = "none";
  hold();
  assert.equal(gist.getBoundingClientRect().top, 40);
  scroller.remove();
  readAt(null);
});

test("with no stand-in, the nearest box the change left drawn goes back, if its top showed", () => {
  const { scroller, item, at, scrolled, scrollTo } = laidOut();
  const [above, disclosure, line] = [
    item("above", 1000),
    item("disclosure", 1100, 300),
    item("line", 1250, 20),
  ];
  disclosure.append(line);
  scroller.append(above, disclosure);
  scrollTo(1060);
  readAt(line);
  const hold = holdPlace(scroller);
  // The change closes the disclosure over the line, and what stands above it grows by
  // 60px, which the browser's anchoring paid for none of.
  line.style.display = "none";
  at.set(disclosure, 1160);
  hold();
  assert.equal(disclosure.getBoundingClientRect().top, 40);
  assert.equal(scrolled(), 1120);
  // A disclosure that began above the window marks no place.
  line.style.display = "";
  scrollTo(1300);
  const begun = holdPlace(scroller);
  line.style.display = "none";
  at.set(disclosure, 1220);
  begun();
  assert.equal(scrolled(), 1300);
  // The line still drawn goes back itself.
  line.style.display = "";
  at.set(disclosure, 1100);
  scrollTo(1060);
  const still = holdPlace(scroller);
  at.set(line, 1330);
  still();
  assert.equal(line.getBoundingClientRect().top, 190);
  scroller.remove();
  readAt(null);
});
