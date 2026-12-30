/* A scrollable block delegates scrolling to its nearest `[data-lf-scroll-box]` descendant
   without crossing nested `[data-lf-scrollable]` hosts, stamping `data-lf-scroll-inner` on the
   host while delegated and clearing it when the inner box leaves or drops the attribute
   or the hold stops. */
import assert from "node:assert/strict";
import test from "node:test";
import { settled as settle } from "./timing.mjs";

const { holdBound } = await import("/runtime/readings/bounds.js");
const { readingRegionOfBody, readingRegions, registerReadingRegion } =
  await import("/runtime/readings/reading-regions.js");
const boundHost = (/** @type {Element} */ box) =>
  readingRegionOfBody(box)?.host ?? null;

// Hold `bounded` at its start as its view's Mount does, under the region its id names.
const hold = (/** @type {Element} */ bounded) =>
  holdBound(bounded, "start", (box) =>
    registerReadingRegion({
      id: `lf-region:${bounded.id}:bound`,
      host: bounded,
      body: box,
    }),
  );

test("a bounded host adopts its own [data-lf-scroll-box], skips nested bounds, and syncs data-lf-scroll-inner", async (t) => {
  const outer = document.createElement("div");
  outer.id = "bounds-outer";
  outer.setAttribute("data-lf-scrollable", "start");

  const inner = document.createElement("div");
  inner.id = "bounds-inner";
  inner.setAttribute("data-lf-scrollable", "start");
  const nestedBox = document.createElement("div");
  nestedBox.id = "bounds-nested-box";
  nestedBox.setAttribute("data-lf-scroll-box", "");
  inner.append(nestedBox);

  const ownBox = document.createElement("div");
  ownBox.id = "bounds-own-box";
  ownBox.setAttribute("data-lf-scroll-box", "");

  outer.append(inner, ownBox);
  document.body.append(outer);
  const letGoOuter = hold(outer);
  const letGoInner = hold(inner);
  t.after(() => {
    letGoInner();
    outer.remove();
  });

  assert.equal(boundHost(ownBox), outer);
  assert.equal(boundHost(nestedBox), inner);
  assert.equal(outer.hasAttribute("data-lf-scroll-inner"), true);
  assert.equal(inner.hasAttribute("data-lf-scroll-inner"), true);
  assert.deepEqual(
    Object.fromEntries(
      readingRegions()
        .filter(({ host }) => host === outer || host === inner)
        .map(({ host, body }) => [host.id, body.id]),
    ),
    { "bounds-outer": "bounds-own-box", "bounds-inner": "bounds-nested-box" },
  );

  // Removing `data-lf-scroll-box` in place reverts the host to scrolling itself.
  ownBox.removeAttribute("data-lf-scroll-box");
  await settle();
  assert.equal(boundHost(outer), outer);
  assert.equal(boundHost(ownBox), null);
  assert.equal(outer.hasAttribute("data-lf-scroll-inner"), false);

  // Re-adding `data-lf-scroll-box` delegates again and stamps `data-lf-scroll-inner`.
  ownBox.setAttribute("data-lf-scroll-box", "");
  await settle();
  assert.equal(boundHost(ownBox), outer);
  assert.equal(outer.hasAttribute("data-lf-scroll-inner"), true);

  // Replacing the inner box hands the region to the successor without dropping the mark.
  const replacement = document.createElement("div");
  replacement.id = "bounds-replacement";
  replacement.setAttribute("data-lf-scroll-box", "");
  ownBox.replaceWith(replacement);
  await settle();
  assert.equal(boundHost(replacement), outer);
  assert.equal(boundHost(ownBox), null);
  assert.equal(outer.hasAttribute("data-lf-scroll-inner"), true);

  // Stopping the hold, as the view's Mount does once the view unbounds the block or the
  // block goes, releases its region and clears `data-lf-scroll-inner`.
  letGoOuter();
  assert.equal(boundHost(replacement), null);
  assert.equal(outer.hasAttribute("data-lf-scroll-inner"), false);
  assert.equal(
    readingRegions().some(({ host }) => host === outer),
    false,
  );
});
