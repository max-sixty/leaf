/* Reach discovers declared scroll surfaces through every nested shadow stage.
   happy-dom has no layout, so this checks style discovery, not measured overflow. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { watchArrivalsIn } from "/runtime/dom/arrivals.js";
import { watchCodeBlocks } from "/runtime/records/code-copy.js";
import { reachScrollers } from "/runtime/dom/reach.js";
import { registry } from "/runtime/state/registry.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";

test("a sweep reaches a scroll surface in a nested declared shadow stage", () => {
  const tag = "x-reach-nested-stage";
  registry[tag] = {
    shadow: true,
  };
  const outer = document.createElement(tag);
  const outerRoot = outer.attachShadow({ mode: "open" });
  const inner = document.createElement(tag);
  const innerRoot = inner.attachShadow({ mode: "open" });
  const surface = document.createElement("div");
  surface.className = "lf-scroll";
  surface.style.overflow = "auto";
  const contents = new Set();
  for (let index = 0; index < 32; index++) {
    const span = document.createElement("span");
    span.textContent = "ordinary content";
    contents.add(span);
    (index % 2 ? surface : outerRoot).append(span);
  }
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
    globalThis.getComputedStyle = computedStyle;
    outer.remove();
    delete registry[tag];
  }
});

test("late authored and native scroll surfaces enter reach", async () => {
  reachScrollers(document.body);
  watchCodeBlocks();
  const authored = document.createElement("div");
  authored.className = "lf-scroll";
  authored.style.overflow = "auto";
  const native = document.createElement("pre");
  native.style.overflow = "auto";
  native.textContent = "a long native code line";
  try {
    document.body.append(authored, native);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.ok(native.hasAttribute("data-lf-scroll"));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    assert.equal(authored.getAttribute("data-lf-scrolls"), "");
    assert.equal(native.getAttribute("data-lf-scrolls"), "");
    authored.classList.remove("lf-scroll");
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(authored.hasAttribute("data-lf-scrolls"), false);
  } finally {
    authored.remove();
    native.remove();
  }
});

test("a surface that stops scrolling keeps a stop another owner gave it", async () => {
  reachScrollers(document.body);
  const panel = document.createElement("div");
  panel.className = "lf-scroll";
  panel.style.overflow = "auto";
  try {
    document.body.append(panel);
    // The arrival is heard a microtask after the append, and its reading runs in the
    // frame it asks for then.
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    assert.equal(panel.getAttribute("data-lf-scrolls"), "");
    // The open panel of a tab set is its set's stop (lib/roving.js).
    panel.setAttribute("tabindex", "0");
    panel.classList.remove("lf-scroll");
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(panel.hasAttribute("data-lf-scrolls"), false);
    assert.equal(panel.getAttribute("tabindex"), "0");
  } finally {
    panel.remove();
  }
});

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
// The boxes whose overflow the paint after `widget`'s layout signal reads, once the page
// `reachScrollers` swept has drawn.
/** @param {Element} widget */
async function overflowsRead(widget) {
  reachScrollers(document.body);
  await frame();
  const { get } = /** @type {PropertyDescriptor} */ (
    Object.getOwnPropertyDescriptor(Element.prototype, "scrollHeight")
  );
  /** @type {Element[]} */
  const read = [];
  Object.defineProperty(Element.prototype, "scrollHeight", {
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
    Object.defineProperty(Element.prototype, "scrollHeight", {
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
