/* Which inputs the browser scrolls for (`scrollsFor`): a wheel, and one of its scroll
   keys wherever focus rests on no control that takes that key. A touch may be a tap, so
   a finger scrolls only once it travels (`fingerWheel`), and a control takes keys of its
   own, as Space presses a button, though a label takes none; read as the reader's scroll,
   Space on a button or a tap on one made a keep holding the reader's place across what the press changed stand down. A link or a button takes no arrow or paging key,
   and a radio no paging key, so the browser scrolls for those. And which way such a
   scroll heads its box until it ends, and where it found the box (`readerScroll`),
   which a writer of the box's end asks first. */

import assert from "node:assert/strict";
import test from "node:test";

import { finishGlides, glideTo } from "/runtime/dom/arrivals.js";
import {
  aimScroll,
  fingerWheel,
  followEnd,
  readerScroll,
  scrollChoices,
  scrollsFor,
  steeredSince,
  stepTo,
} from "/runtime/dom/scrolling.js";

test("the browser scrolls for a wheel, and for a scroll key a control leaves it", () => {
  const button = document.createElement("button");
  const field = document.createElement("input");
  const link = Object.assign(document.createElement("a"), { href: "#there" });
  const radio = Object.assign(document.createElement("input"), { type: "radio" });
  const label = document.createElement("label");
  const choice = document.createElement("select");
  const file = Object.assign(document.createElement("input"), { type: "file" });
  const prose = document.createElement("p");
  const words = document.createElement("span");
  prose.append(words);
  document.body.append(button, field, link, radio, label, choice, file, prose);
  /** @param {Element} at @param {Event} event */
  const scrolls = (at, event) => {
    let asked = null;
    at.addEventListener(
      event.type,
      (/** @type {Event} */ heard) => {
        asked = scrollsFor(heard);
      },
      { once: true },
    );
    at.dispatchEvent(event);
    return asked;
  };
  /** @param {string} key */
  const key = (key) => new window.KeyboardEvent("keydown", { key, bubbles: true });
  assert.equal(scrolls(button, key(" ")), false);
  assert.equal(scrolls(button, key("ArrowUp")), true);
  assert.equal(scrolls(link, key("PageUp")), true);
  assert.equal(scrolls(link, key(" ")), true);
  assert.equal(scrolls(radio, key("ArrowUp")), false);
  assert.equal(scrolls(radio, key("PageUp")), true);
  assert.equal(scrolls(radio, key(" ")), false);
  assert.equal(scrolls(label, key(" ")), true);
  assert.equal(scrolls(choice, key(" ")), false);
  assert.equal(scrolls(choice, key("PageDown")), false);
  assert.equal(scrolls(file, key(" ")), false);
  assert.equal(scrolls(file, key("PageDown")), true);
  assert.equal(scrolls(field, key("ArrowDown")), false);
  assert.equal(scrolls(field, key("PageDown")), true);
  assert.equal(scrolls(words, key(" ")), true);
  assert.equal(scrolls(prose, key("PageDown")), true);
  assert.equal(scrolls(prose, key("d")), false);
  assert.equal(
    scrolls(button, new window.Event("touchstart", { bubbles: true })),
    false,
  );
  assert.equal(
    scrolls(button, new window.WheelEvent("wheel", { bubbles: true })),
    true,
  );
  [button, field, link, radio, label, choice, file, prose].forEach((node) =>
    node.remove(),
  );
});

test("a role overrides its tag's, so a tree's button row takes its own arrows", () => {
  const tree = document.createElement("div");
  tree.setAttribute("role", "tree");
  const row = document.createElement("button");
  row.setAttribute("role", "treeitem");
  const tabs = document.createElement("div");
  tabs.setAttribute("role", "tablist");
  const tab = Object.assign(document.createElement("a"), { href: "#there" });
  tab.setAttribute("role", "tab");
  tree.append(row);
  tabs.append(tab);
  document.body.append(tree, tabs);
  /** @param {Element} at @param {string} key */
  const scrolls = (at, key) => {
    let asked = null;
    at.addEventListener("keydown", (heard) => (asked = scrollsFor(heard)), {
      once: true,
    });
    at.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true }));
    return asked;
  };
  assert.equal(scrolls(row, "ArrowDown"), false);
  assert.equal(scrolls(row, "PageDown"), false);
  assert.equal(scrolls(tab, "ArrowRight"), false);
  [tree, tabs].forEach((node) => node.remove());
});

test("a finger scrolls as a wheel does once it travels as far as a browser needs", () => {
  /** @param {string} type @param {[number, number][]} points */
  const finger = (type, ...points) => {
    const wheel = fingerWheel(
      /** @type {TouchEvent} */ (
        /** @type {unknown} */ ({
          type,
          touches: points.map(([clientX, clientY]) => ({ clientX, clientY })),
        })
      ),
    );
    return wheel && [wheel.deltaX, wheel.deltaY];
  };
  assert.equal(finger("touchstart", [100, 100]), null);
  assert.equal(finger("touchmove", [100, 104]), null, "a tap that slides");
  assert.deepEqual(finger("touchmove", [102, 112]), [-2, -12], "a finger down");
  assert.equal(finger("touchmove", [102, 108]), null);
  assert.deepEqual(finger("touchmove", [102, 92]), [0, 20], "and back up");
  assert.equal(finger("touchend"), null);
  assert.equal(finger("touchstart", [100, 300]), null, "a new finger lands elsewhere");
  assert.equal(finger("touchstart", [100, 300], [200, 300]), null);
  assert.equal(finger("touchmove", [60, 300], [240, 300]), null, "a pinch");
  assert.equal(finger("touchmove", [60, 340]), null, "what a pinch leaves down");
});

test("a scroll heads its box the furthest way any of its inputs does, until it ends", () => {
  const box = document.createElement("div");
  document.body.append(box);
  let top = 200;
  Object.defineProperties(box, {
    clientHeight: { value: 100 },
    scrollHeight: { value: 300 },
    scrollTop: { get: () => top },
    scrollLeft: { value: 0 },
  });
  /** @param {WheelEventInit} delta */
  const wheel = (delta) => new window.WheelEvent("wheel", delta);
  /** @param {string} key @param {boolean} [shiftKey] */
  const key = (key, shiftKey = false) =>
    new window.KeyboardEvent("keydown", { key, shiftKey });
  // The scroll moves the box and ends.
  const ended = () => {
    top -= 50;
    box.dispatchEvent(new window.Event("scrollend"));
  };
  aimScroll(box, wheel({ deltaY: 100 }));
  assert.deepEqual(readerScroll(box), {
    heads: "down",
    top: 200,
    fromEnd: 0,
    starts: 0,
  });
  top = 150;
  aimScroll(box, wheel({ deltaX: 80 }));
  aimScroll(box, wheel({ deltaY: 100 }));
  assert.deepEqual(
    readerScroll(box),
    { heads: "across", top: 200, fromEnd: 0, starts: 0 },
    "across, from where the first input found the box",
  );
  aimScroll(box, wheel({ deltaY: -100 }));
  assert.equal(readerScroll(box)?.heads, "up");
  ended();
  assert.equal(readerScroll(box), null, "until that scroll ends");
  for (const [input, heads] of /** @type {[Event, string][]} */ ([
    [wheel({ deltaX: 100, deltaY: -80 }), "across"],
    [wheel({ deltaY: 100, deltaX: 4 }), "down"],
    [wheel({ deltaY: -100, deltaX: 4 }), "up"],
    [key("PageUp"), "up"],
    [key(" ", true), "up"],
    [key("End"), "down"],
    [key(" "), "down"],
  ])) {
    aimScroll(box, input);
    assert.equal(readerScroll(box)?.heads, heads);
    ended();
  }
  // Where the browser applied the input's scroll before the input was heard, as
  // Chromium can a wheel's, the input found the box where the page last heard it.
  top = 200;
  box.dispatchEvent(new window.Event("scroll"));
  ended();
  box.dispatchEvent(new window.Event("scroll"));
  top = 100;
  aimScroll(box, wheel({ deltaY: -100 }));
  assert.deepEqual(readerScroll(box), {
    heads: "up",
    top: 150,
    fromEnd: 50,
    starts: 0,
  });
  box.remove();
});

test("opposite steps of a fractional page return to the top immediately", () => {
  // A box 268px tall over content 488px tall, which the browser scrolls only to whole
  // pixels, as Chrome does at one device pixel to the CSS pixel.
  const box = document.createElement("div");
  document.body.append(box);
  let top = 0;
  Object.defineProperties(box, {
    scrollTop: { get: () => top },
    scrollHeight: { get: () => 488 },
    clientHeight: { get: () => 268 },
  });
  box.scrollTo = ({ top: to = top }) => {
    top = Math.round(Math.min(Math.max(to, 0), 220));
  };
  const page = 159.7;
  stepTo(box, box.scrollTop + page);
  assert.equal(box.scrollTop, 160);
  stepTo(box, box.scrollTop - page);
  assert.equal(box.scrollTop, 0, "u left the box short of its top");
  box.remove();
});

test("an entry drawn during a glide keeps the reader at the end only where the glide goes there", () => {
  const box = document.createElement("div");
  document.body.append(box);
  let top = 150;
  let height = 300;
  Object.defineProperties(box, {
    scrollTop: { get: () => top },
    scrollHeight: { get: () => height },
    clientHeight: { get: () => 100 },
  });
  box.scrollTo = (/** @type {ScrollToOptions} */ { top: to = top }) => {
    top = to;
  };
  const end = followEnd(box);
  glideTo(box, 200);
  height += 20;
  end.check();
  assert.equal(top, 220, "d to the end stopped at the end it was pressed at");
  glideTo(box, 120);
  height += 20;
  end.check();
  assert.equal(top, 220, "u was taken back to the end");
  finishGlides();
  end.stop();
  box.remove();
});

test("a landing takes its box from a scroll key's sequence that moved nothing", () => {
  // ArrowDown in a list starts the page's sequence though the list takes the key, and an
  // undo's landing within the quiet spell after it is Leaf's, not the reader's: counted
  // as the reader's, it let go of the control the landing focused (#12505).
  const box = document.createElement("div");
  document.body.append(box);
  let top = 0;
  Object.defineProperties(box, {
    scrollTop: { get: () => top },
    scrollHeight: { get: () => 1000 },
    clientHeight: { get: () => 100 },
  });
  box.scrollTo = (/** @type {ScrollToOptions} */ { top: to = top }) => {
    top = to;
  };
  aimScroll(box, new window.KeyboardEvent("keydown", { key: "ArrowDown" }));
  stepTo(box, 400);
  const landed = scrollChoices();
  box.dispatchEvent(new window.Event("scroll"));
  assert.equal(readerScroll(box), null);
  assert.equal(steeredSince(landed), false, "the landing's scroll was the reader's");
  box.dispatchEvent(new window.Event("scrollend"));
  box.remove();
});
