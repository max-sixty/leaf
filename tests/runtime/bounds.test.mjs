/* A bounded block delegates scrolling to its nearest `[data-lf-bound-box]` descendant
   without crossing nested `[data-lf-bound]` hosts, stamping `data-lf-bound-inner` on the
   host while delegated and clearing it when the inner box leaves or drops the attribute
   or the hold stops. */
import assert from "node:assert/strict";
import test from "node:test";

const { holdBound } = await import("/runtime/readings/bounds.js");
const { readingRegionOfBody, readingRegions, registerReadingRegion } =
  await import("/runtime/readings/reading-regions.js");
const boundHost = (/** @type {Element} */ box) =>
  readingRegionOfBody(box)?.host ?? null;

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

// Hold `bounded` at its start as its view's Mount does, under the region its id names.
const hold = (/** @type {Element} */ bounded) =>
  holdBound(bounded, "start", (box) =>
    registerReadingRegion({
      id: `lf-region:${bounded.id}:bound`,
      host: bounded,
      body: box,
    }),
  );

test("a bounded host adopts its own [data-lf-bound-box], skips nested bounds, and syncs data-lf-bound-inner", async (t) => {
  const outer = document.createElement("div");
  outer.id = "bounds-outer";
  outer.setAttribute("data-lf-bound", "start");

  const inner = document.createElement("div");
  inner.id = "bounds-inner";
  inner.setAttribute("data-lf-bound", "start");
  const nestedBox = document.createElement("div");
  nestedBox.id = "bounds-nested-box";
  nestedBox.setAttribute("data-lf-bound-box", "");
  inner.append(nestedBox);

  const ownBox = document.createElement("div");
  ownBox.id = "bounds-own-box";
  ownBox.setAttribute("data-lf-bound-box", "");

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
  assert.equal(outer.hasAttribute("data-lf-bound-inner"), true);
  assert.equal(inner.hasAttribute("data-lf-bound-inner"), true);
  assert.deepEqual(
    Object.fromEntries(
      readingRegions()
        .filter(({ host }) => host === outer || host === inner)
        .map(({ host, body }) => [host.id, body.id]),
    ),
    { "bounds-outer": "bounds-own-box", "bounds-inner": "bounds-nested-box" },
  );

  // Removing `data-lf-bound-box` in place reverts the host to scrolling itself.
  ownBox.removeAttribute("data-lf-bound-box");
  await settle();
  assert.equal(boundHost(outer), outer);
  assert.equal(boundHost(ownBox), null);
  assert.equal(outer.hasAttribute("data-lf-bound-inner"), false);

  // Re-adding `data-lf-bound-box` delegates again and stamps `data-lf-bound-inner`.
  ownBox.setAttribute("data-lf-bound-box", "");
  await settle();
  assert.equal(boundHost(ownBox), outer);
  assert.equal(outer.hasAttribute("data-lf-bound-inner"), true);

  // Replacing the inner box hands the region to the successor without dropping the mark.
  const replacement = document.createElement("div");
  replacement.id = "bounds-replacement";
  replacement.setAttribute("data-lf-bound-box", "");
  ownBox.replaceWith(replacement);
  await settle();
  assert.equal(boundHost(replacement), outer);
  assert.equal(boundHost(ownBox), null);
  assert.equal(outer.hasAttribute("data-lf-bound-inner"), true);

  // Stopping the hold, as the view's Mount does once the view unbounds the block or the
  // block goes, releases its region and clears `data-lf-bound-inner`.
  letGoOuter();
  assert.equal(boundHost(replacement), null);
  assert.equal(outer.hasAttribute("data-lf-bound-inner"), false);
  assert.equal(
    readingRegions().some(({ host }) => host === outer),
    false,
  );
});
