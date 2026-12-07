/* Bounded blocks delegate scrolling to their nearest `[data-lf-bound-box]` descendant
   without crossing nested `[data-lf-bound]` hosts, stamping `data-lf-bound-inner` on the
   host while delegated and clearing it when the inner box leaves or drops the attribute. */
import assert from "node:assert/strict";
import test from "node:test";

const { holdArrivingBounds, boundedBlockOf } =
  await import("/runtime/readings/bounds.js");
const { readingRegions } = await import("/runtime/readings/reading-regions.js");

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

holdArrivingBounds();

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
  t.after(() => outer.remove());
  await settle();

  assert.equal(boundedBlockOf(ownBox), outer);
  assert.equal(boundedBlockOf(nestedBox), inner);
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
  assert.equal(boundedBlockOf(outer), outer);
  assert.equal(boundedBlockOf(ownBox), null);
  assert.equal(outer.hasAttribute("data-lf-bound-inner"), false);

  // Re-adding `data-lf-bound-box` delegates again and stamps `data-lf-bound-inner`.
  ownBox.setAttribute("data-lf-bound-box", "");
  await settle();
  assert.equal(boundedBlockOf(ownBox), outer);
  assert.equal(outer.hasAttribute("data-lf-bound-inner"), true);

  // Replacing the inner box hands the region to the successor without dropping the mark.
  const replacement = document.createElement("div");
  replacement.id = "bounds-replacement";
  replacement.setAttribute("data-lf-bound-box", "");
  ownBox.replaceWith(replacement);
  await settle();
  assert.equal(boundedBlockOf(replacement), outer);
  assert.equal(boundedBlockOf(ownBox), null);
  assert.equal(outer.hasAttribute("data-lf-bound-inner"), true);

  // Removing `data-lf-bound` releases the hold and clears `data-lf-bound-inner`.
  outer.removeAttribute("data-lf-bound");
  await settle();
  assert.equal(boundedBlockOf(replacement), null);
  assert.equal(outer.hasAttribute("data-lf-bound-inner"), false);
});
