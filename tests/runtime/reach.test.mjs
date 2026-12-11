/* Reach reads the scroll surfaces their owners hold, through every nested shadow stage:
   a box a view holds, and markup no view draws, which reach holds while it stands.
   happy-dom has no layout and delivers no sizes, so each test reads what is held with
   `reachScrollers`, and this checks style reading, not measured overflow. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { watchArrivalsIn } from "/runtime/dom/arrivals.js";
import {
  reachReadingScroller,
  reachScrollers,
  reachSurface,
} from "/runtime/dom/reach.js";
import { registry } from "/runtime/state/registry.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
const delivered = () => new Promise((resolve) => setTimeout(resolve, 0));

test("a held surface in a nested declared shadow stage reads no ordinary content", async () => {
  const tag = "x-reach-nested-stage";
  registry[tag] = {
    shadow: true,
  };
  const outer = document.createElement(tag);
  const outerRoot = outer.attachShadow({ mode: "open" });
  const inner = document.createElement(tag);
  const innerRoot = inner.attachShadow({ mode: "open" });
  // A box a view draws wears the mark and holds itself from its Mount.
  const surface = document.createElement("div");
  surface.setAttribute("data-lf-scroll", "");
  surface.style.overflow = "auto";
  const contents = new Set();
  for (let index = 0; index < 32; index++) {
    const span = document.createElement("span");
    span.textContent = "ordinary content";
    contents.add(span);
    (index % 2 ? surface : outerRoot).append(span);
  }
  const release = reachSurface(surface);
  innerRoot.append(surface);
  outerRoot.append(inner);
  document.body.append(outer);
  watchArrivalsIn(outerRoot);
  watchArrivalsIn(innerRoot);
  const computedStyle = globalThis.getComputedStyle;
  const inspectedContents = new Set();
  globalThis.getComputedStyle = (node, ...args) => {
    if (contents.has(node)) inspectedContents.add(node);
    return computedStyle(node, ...args);
  };
  try {
    reachScrollers(document.body);
    assert.equal(inspectedContents.size, 0, "ordinary content needs no style read");
    assert.equal(surface.getAttribute("data-lf-scrolls"), "");
  } finally {
    // The view stops drawing the box's mark as its Mount lets go.
    release();
    surface.removeAttribute("data-lf-scroll");
    globalThis.getComputedStyle = computedStyle;
  }
  // Let go as the releasing script ends.
  await delivered();
  assert.equal(surface.hasAttribute("data-lf-scrolls"), false);
  outer.remove();
  delete registry[tag];
});

test("late authored and native scroll surfaces enter reach", async () => {
  const authored = document.createElement("div");
  authored.className = "lf-scroll";
  authored.style.overflow = "auto";
  const native = document.createElement("pre");
  native.style.overflow = "auto";
  native.textContent = "a long native code line";
  try {
    document.body.append(authored, native);
    await delivered();
    assert.ok(native.hasAttribute("data-lf-scroll"));
    reachScrollers(document.body);
    assert.equal(authored.getAttribute("data-lf-scrolls"), "");
    assert.equal(native.getAttribute("data-lf-scrolls"), "");
    authored.classList.remove("lf-scroll");
    await delivered();
    assert.equal(authored.hasAttribute("data-lf-scrolls"), false);
  } finally {
    authored.remove();
    native.remove();
  }
});

// The boxes whose overflow the paint after `widget`'s layout signal reads, once the
// surfaces held have been read as they stand.
/** @param {Element} widget */
async function overflowsRead(widget) {
  await delivered();
  reachScrollers(document.body);
  await frame();
  await frame();
  const { get } = /** @type {PropertyDescriptor} */ (
    Object.getOwnPropertyDescriptor(Element.prototype, "scrollWidth")
  );
  /** @type {Element[]} */
  const read = [];
  Object.defineProperty(Element.prototype, "scrollWidth", {
    configurable: true,
    get() {
      read.push(this);
      return get?.call(this);
    },
  });
  try {
    layoutChanged(widget);
    await frame();
    await frame();
  } finally {
    Object.defineProperty(Element.prototype, "scrollWidth", {
      configurable: true,
      get,
    });
  }
  return read;
}

test("a widget's layout signal reads as many scrollers on a page of 64 as of 8", async () => {
  // A widget says its layout changed on every draw, as a keystroke into its field
  // brings, so the paint that follows reads the scrollers in and around that widget
  // and none of the page's others. Its work is counted in the overflows it reads.
  /** @param {number} n */
  const reads = async (n) => {
    document.body.innerHTML = Array.from(
      { length: n },
      (_, k) =>
        `<section id="s${k}"><div class="lf-scroll" style="overflow: auto">` +
        `<p>Words ${k}</p></div></section>`,
    ).join("");
    return (await overflowsRead(/** @type {Element} */ (document.querySelector("#s3"))))
      .length;
  };
  try {
    const few = await reads(8);
    assert.ok(few > 0, "the changed widget's scroller is read");
    assert.equal(await reads(64), few);
  } finally {
    document.body.replaceChildren();
  }
});

test("a widget's layout signal reads the scroller it is slotted into", async () => {
  // A pane a widget's shadow tree draws holds the page's own widget through a slot, so
  // the widget's change can move what the pane shows past its edge.
  const tag = "x-reach-slotting-pane";
  registry[tag] = { shadow: true };
  const host = document.createElement(tag);
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = '<div class="lf-scroll" style="overflow: auto"><slot></slot></div>';
  const widget = document.createElement("section");
  host.append(widget);
  document.body.append(host);
  watchArrivalsIn(root);
  try {
    const pane = /** @type {Element} */ (root.querySelector(".lf-scroll"));
    assert.ok((await overflowsRead(widget)).includes(pane));
  } finally {
    document.body.replaceChildren();
    delete registry[tag];
  }
});

test("a body two regions hold keeps its cues while either holds it", async () => {
  // A bound and a named region on one box, or a region handing its box to another,
  // each hold the body; the first to let go leaves the other's cues standing.
  const body = document.createElement("div");
  body.style.overflowY = "auto";
  for (const [name, value] of /** @type {const} */ ([
    ["scrollHeight", 600],
    ["clientHeight", 200],
    ["scrollTop", 0],
  ]))
    Object.defineProperty(body, name, { configurable: true, get: () => value });
  document.body.append(body);
  try {
    const first = reachReadingScroller(body);
    const second = reachReadingScroller(body);
    await delivered();
    assert.ok(body.hasAttribute("data-lf-more-below"));
    first();
    await delivered();
    assert.ok(
      body.hasAttribute("data-lf-more-below"),
      "the other region keeps its cue",
    );
    second();
    await delivered();
    assert.equal(body.hasAttribute("data-lf-more-below"), false);
  } finally {
    body.remove();
  }
});
