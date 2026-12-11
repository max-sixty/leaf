/* Reach reads the scroll surfaces their owners hold, through every nested shadow stage.
   happy-dom has no layout and delivers no sizes, so each test reads what is held with
   `reachScrollers`, and this checks style reading, not measured overflow. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { watchArrivalsIn } from "/runtime/dom/arrivals.js";
import { watchCodeBlocks } from "/runtime/records/code-copy.js";
import { reachScrollers, reachSurface } from "/runtime/dom/reach.js";
import { registry } from "/runtime/state/registry.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

/** Hold every `.lf-scroll` box under `root` as its owner would, until the release.
 * @param {ParentNode} root */
const holdScrollers = (root) => {
  const releases = [...root.querySelectorAll(".lf-scroll")].map(reachSurface);
  return () => releases.forEach((release) => release());
};

test("a held surface in a nested declared shadow stage reads no ordinary content", () => {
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
  const release = reachSurface(surface);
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
    release();
    assert.equal(surface.hasAttribute("data-lf-scrolls"), false);
  } finally {
    release();
    globalThis.getComputedStyle = computedStyle;
    outer.remove();
    delete registry[tag];
  }
});

test("late authored and native scroll surfaces enter reach", async () => {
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
    reachScrollers(document.body);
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

// The boxes whose overflow the paint after `widget`'s layout signal reads, once the
// surfaces held have been read as they stand.
/** @param {Element} widget */
async function overflowsRead(widget) {
  reachScrollers(document.body);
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
    const release = holdScrollers(document.body);
    try {
      return (
        await overflowsRead(/** @type {Element} */ (document.querySelector("#s3")))
      ).length;
    } finally {
      release();
    }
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
  const release = holdScrollers(root);
  try {
    const pane = /** @type {Element} */ (root.querySelector(".lf-scroll"));
    assert.ok((await overflowsRead(widget)).includes(pane));
  } finally {
    release();
    document.body.replaceChildren();
    delete registry[tag];
  }
});
