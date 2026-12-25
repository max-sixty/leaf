/* The room the page shows past the chrome: a cover takes the room from itself to the
   edge it stands nearer, read in the viewport the caller asks for, so a visual viewport
   panned to the window's foot doesn't turn the floating panel's layout side around. */

import assert from "node:assert/strict";
import test from "node:test";

const { covered, declareCover, shownWindow } = await import("/runtime/dom/geometry.js");

test("a layout reading takes a cover's side from the layout viewport", (t) => {
  const surface = document.createElement("div");
  t.after(
    declareCover(surface, () => ({ left: 0, top: 500, right: 1000, bottom: 886 })),
  );
  const restore = Object.getOwnPropertyDescriptors(window.visualViewport);
  t.after(() => {
    for (const name of ["offsetTop", "pageTop", "width", "height", "scale"])
      Object.defineProperty(window.visualViewport, name, restore[name]);
  });
  // A 900px layout viewport zoomed to three times and panned to show y=600-900.
  const zoomed = {
    offsetTop: 600,
    pageTop: window.scrollY + 600,
    width: window.visualViewport.width / 3,
    height: 300,
    scale: 3,
  };
  for (const [name, value] of Object.entries(zoomed))
    Object.defineProperty(window.visualViewport, name, {
      configurable: true,
      get: () => value,
    });
  const clientHeight = Object.getOwnPropertyDescriptor(
    document.documentElement,
    "clientHeight",
  );
  Object.defineProperty(document.documentElement, "clientHeight", {
    configurable: true,
    get: () => 900,
  });
  t.after(() =>
    Object.defineProperty(document.documentElement, "clientHeight", clientHeight),
  );

  const layout = shownWindow({ viewport: "layout" });
  assert.deepEqual([layout.top, layout.bottom], [0, 500]);
  const visual = shownWindow();
  assert.deepEqual([visual.top, visual.bottom], [886, 900]);
});

test("a cover at the window's foot covers no seat scrolled below the window", (t) => {
  const surface = document.createElement("div");
  const { height } = window.visualViewport;
  const foot = { left: 0, top: height - 58, right: 1000, bottom: height - 14 };
  t.after(declareCover(surface, () => foot));
  const seat = document.createElement("div");
  document.body.append(seat);
  t.after(() => seat.remove());
  const at = (top, bottom) => covered({ left: 100, top, right: 500, bottom }, seat);
  assert.equal(at(height + 1000, height + 1040), false);
  assert.equal(at(height - 10, height), true);
  assert.equal(at(100, 100), false);
});
