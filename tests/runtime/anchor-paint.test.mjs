/* What a paint of the page's marks reads of the user's focus (annotations/anchor-paint.js,
   `paintVisualStates`): the box that wears its ring only where the paint can draw that
   focus, since reading it styles the page. */
import assert from "node:assert/strict";
import test from "node:test";
import { createAnchorPaint } from "/runtime/annotations/anchor-paint.js";
import { focusDestination } from "/runtime/dom/focus.js";

// happy-dom has no highlights, which the paint registers its marks in, and makes a new
// `CSS` at each read.
globalThis.Highlight ??= class Highlight extends Set {};
Object.defineProperty(globalThis, "CSS", {
  value: Object.assign(CSS, { highlights: new Map() }),
  configurable: true,
});

const ringReads = (t) => {
  const read = window.getComputedStyle;
  const reads = { count: 0 };
  window.getComputedStyle = (element, pseudo) => {
    const style = read(element, pseudo);
    return new Proxy(style, {
      get(target, name) {
        const value = target[name];
        if (name !== "getPropertyValue")
          return value?.bind ? value.bind(target) : value;
        return (property) => {
          if (property === "--lf-wears-ring") reads.count += 1;
          return target.getPropertyValue(property);
        };
      },
    });
  };
  t.after(() => {
    window.getComputedStyle = read;
  });
  return reads;
};

test("a paint reads which box wears the ring only for focus it can draw", (t) => {
  // A comment box in the runtime's own chrome, and a control among the page's words.
  document.body.innerHTML = `
    <div class="lf-chrome"><input id="box" /></div>
    <main><article><p>Words <button id="control">Pick</button></p></article></main>`;
  t.after(() => {
    document.body.innerHTML = "";
  });
  const anchorPaint = createAnchorPaint({
    rowThread: () => null,
    threadRow: () => null,
    marginThread: () => null,
  });
  const reads = ringReads(t);
  const paint = () =>
    anchorPaint.paint({ readings: [], draft: { resolved: null }, action: null });

  // Typing in the comment box paints as its draft starts: the box is no page control
  // and wears no draft's outline, so the paint draws no focus there and reads no ring.
  focusDestination(document.getElementById("box"), "move");
  paint();
  assert.equal(reads.count, 0);

  // A page control's focus is the paint's to draw, ringed where it wears its own ring.
  focusDestination(document.getElementById("control"), "move");
  paint();
  assert.ok(reads.count > 0);
});
