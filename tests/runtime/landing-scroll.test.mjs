/* A box held at the band's foot as it grows
   travels only whole pixels, so the browser's snapping never carries it past; a reveal
   travels the fraction it asked for, so the browser's snapping never leaves its target
   clipped. Asked over boxes this file states, since happy-dom lays nothing out. */

import assert from "node:assert/strict";
import test from "node:test";

import { registerReadingRegion } from "/runtime/readings/reading-regions.js";
import { landingInsets } from "/runtime/dom/geometry.js";
import { keepInBand, scrollIntoView } from "/runtime/readings/landing-scroll.js";

let panes = 0;

// A scroller 300px wide and 400px tall, with no border or scrollbar, over content
// 1000px wide and 5000px tall, holding one box at `contentTop` and `contentLeft`, 100px
// tall and as wide as `width`; the box's viewport place is its content place less the
// scroller's scroll. It is a reading region (readings/reading-regions.js, `registerReadingRegion`), so the
// scroll walk finds it.
function laidOut(contentTop, contentLeft = 0, width = 300) {
  const scroller = document.createElement("div");
  scroller.style.overflow = "auto";
  document.body.append(scroller);
  registerReadingRegion({ id: `test-pane-${++panes}`, host: scroller, body: scroller });
  let scrollTop = 0;
  let scrollLeft = 0;
  Object.defineProperties(scroller, {
    scrollTop: {
      get: () => scrollTop,
      set: (value) => {
        scrollTop = value;
      },
    },
    scrollLeft: {
      get: () => scrollLeft,
      set: (value) => {
        scrollLeft = value;
      },
    },
    scrollHeight: { get: () => 5000 },
    scrollWidth: { get: () => 1000 },
    clientHeight: { get: () => 400 },
    clientWidth: { get: () => 300 },
    offsetHeight: { get: () => 400 },
    offsetWidth: { get: () => 300 },
  });
  scroller.scrollTo = ({ top = scrollTop, left = scrollLeft }) => {
    scrollTop = top;
    scrollLeft = left;
  };
  scroller.getBoundingClientRect = () => new DOMRect(0, 0, 300, 400);
  const box = document.createElement("section");
  box.tabIndex = 0;
  box.getBoundingClientRect = () =>
    new DOMRect(contentLeft - scrollLeft, contentTop - scrollTop, width, 100);
  scroller.append(box);
  return { scroller, box, scrollTo: (/** @type {number} */ y) => (scrollTop = y) };
}

test("a reveal reaches both axes on the first call and stays there on the next", () => {
  const { scroller, box } = laidOut(2100, 400, 100);
  scroller.style.scrollBehavior = "smooth";
  scrollIntoView(box, { block: "nearest" });
  assert.equal(scroller.scrollLeft, 200);
  assert.equal(scroller.scrollTop, 1800);
  scrollIntoView(box, { block: "nearest" });
  assert.equal(scroller.scrollTop, 1800);
  scroller.remove();
});

test("a box held at the band's foot travels only whole pixels", () => {
  // 450.578..550.578, so its foot is 150.578px below the scroller's 400px; the browser
  // would snap a move of that fraction to 151 and carry the foot a pixel past the band.
  const growing = laidOut(450.578);
  keepInBand(growing.box);
  assert.equal(growing.scroller.scrollTop, 150, "the held box travelled a fraction");
  growing.scroller.remove();
});

test("a reveal in an inner scrollport travels the fraction it asks for", () => {
  // A 200px scrollport that only a script scrolls, at the top of the reading scroller,
  // stands at 100 with its box's foot 1.75px past its own foot. Cut to the whole pixel,
  // the reveal would leave 0.75px clipped, which a retry is too short to move
  // (dom/arrivals.js, `setScroll`).
  const { scroller } = laidOut(0);
  const inner = document.createElement("div");
  inner.style.overflow = "hidden";
  let scrollTop = 100;
  Object.defineProperties(inner, {
    scrollTop: {
      get: () => scrollTop,
      set: (value) => {
        scrollTop = value;
      },
    },
    scrollLeft: { get: () => 0, set: () => {} },
    scrollHeight: { get: () => 1000 },
    scrollWidth: { get: () => 300 },
    clientHeight: { get: () => 200 },
    clientWidth: { get: () => 300 },
    offsetHeight: { get: () => 200 },
    offsetWidth: { get: () => 300 },
  });
  inner.scrollTo = ({ top = scrollTop }) => {
    scrollTop = top;
  };
  inner.getBoundingClientRect = () => new DOMRect(0, 0, 300, 200);
  const box = document.createElement("section");
  box.tabIndex = 0;
  box.getBoundingClientRect = () => new DOMRect(0, 201.75 - scrollTop, 300, 100);
  inner.append(box);
  scroller.append(inner);
  scrollIntoView(box, { block: "nearest" });
  assert.equal(inner.scrollTop, 101.75, "the reveal stopped short of the box's foot");
  scroller.remove();
});

test("root landings honor a larger root scroll-padding-top while keeping --lf-landing-top as a floor", () => {
  const root = document.documentElement;
  const savedStyle = root.getAttribute("style");
  const savedScrollTop = Object.getOwnPropertyDescriptor(root, "scrollTop");
  const savedScrollLeft = Object.getOwnPropertyDescriptor(root, "scrollLeft");
  const savedScrollHeight = Object.getOwnPropertyDescriptor(root, "scrollHeight");
  const savedScrollWidth = Object.getOwnPropertyDescriptor(root, "scrollWidth");
  const savedClientHeight = Object.getOwnPropertyDescriptor(root, "clientHeight");
  const savedClientWidth = Object.getOwnPropertyDescriptor(root, "clientWidth");
  const savedScrollTo = root.scrollTo;
  const savedWindowScrollTo = window.scrollTo;
  const box = document.createElement("section");
  try {
    root.style.setProperty("--lf-landing-top", "12px");
    root.style.setProperty("scroll-padding-top", "72px");
    assert.equal(landingInsets(root).top, 72);

    // Leaf's own clearance still holds when the root's scroll-padding-top is smaller
    // (as while a floating editor clears scroll-padding for the browser alone).
    root.style.setProperty("scroll-padding-top", "0px");
    assert.equal(landingInsets(root).top, 12);

    // And a walk/scroll landing into the document clears root scroll-padding-top
    // plus any per-element scroll-margin-top.
    root.style.setProperty("scroll-padding-top", "72px");
    let scrollTop = 1000;
    Object.defineProperties(root, {
      scrollTop: {
        configurable: true,
        get: () => scrollTop,
        set: (value) => {
          scrollTop = value;
        },
      },
      scrollLeft: { configurable: true, get: () => 0, set: () => {} },
      scrollHeight: { configurable: true, get: () => 5000 },
      scrollWidth: { configurable: true, get: () => 800 },
      clientHeight: { configurable: true, get: () => 600 },
      clientWidth: { configurable: true, get: () => 800 },
    });
    const setRootScroll = ({ top = scrollTop }) => {
      scrollTop = top;
    };
    root.scrollTo = setRootScroll;
    window.scrollTo = setRootScroll;
    box.tabIndex = 0;
    box.style.setProperty("scroll-margin-top", "10px");
    box.getBoundingClientRect = () => new DOMRect(0, 500 - scrollTop, 300, 100);
    document.body.append(box);
    scrollIntoView(box, { block: "start" });
    assert.equal(scrollTop, 500 - 72 - 10);
  } finally {
    box.remove();
    if (savedStyle === null) root.removeAttribute("style");
    else root.setAttribute("style", savedStyle);
    for (const [key, descriptor] of [
      ["scrollTop", savedScrollTop],
      ["scrollLeft", savedScrollLeft],
      ["scrollHeight", savedScrollHeight],
      ["scrollWidth", savedScrollWidth],
      ["clientHeight", savedClientHeight],
      ["clientWidth", savedClientWidth],
    ]) {
      if (descriptor) Object.defineProperty(root, key, descriptor);
      else delete (/** @type {any} */ (root)[key]);
    }
    root.scrollTo = savedScrollTo;
    window.scrollTo = savedWindowScrollTo;
  }
});
