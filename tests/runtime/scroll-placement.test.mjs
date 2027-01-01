import assert from "node:assert/strict";
import { test } from "node:test";
import { carriedBy, nearestScrollBy } from "../../browser/runtime/shared/rect.js";

test("nearest alignment keeps the visible end of an oversized destination", () => {
  assert.equal(nearestScrollBy(-400, 800, 52, 844), -44);
  assert.equal(nearestScrollBy(100, 1300, 52, 844), 48);
  assert.equal(nearestScrollBy(-400, 1300, 52, 844), 0);
});

test("nearest alignment reveals a short destination without moving one already shown", () => {
  assert.equal(nearestScrollBy(20, 80, 52, 844), -32);
  assert.equal(nearestScrollBy(800, 860, 52, 844), 16);
  assert.equal(nearestScrollBy(100, 160, 52, 844), 0);
});

test("carriedBy separates whole-box translation from in-place growth", () => {
  const start = { left: 20, right: 100, top: 40, bottom: 80 };
  assert.equal(
    carriedBy(start, { left: 30, right: 110, top: 40, bottom: 80 }, "x"),
    10,
  );
  assert.equal(
    carriedBy(start, { left: 20, right: 100, top: 28, bottom: 68 }, "y"),
    -12,
  );
  // One-edge growth and symmetric in-place growth carry neither box.
  assert.equal(carriedBy(start, { left: 20, right: 140, top: 40, bottom: 80 }, "x"), 0);
  assert.equal(carriedBy(start, { left: 10, right: 110, top: 40, bottom: 80 }, "x"), 0);
  // Carrying while widening reports the translation, not the widened far edge.
  assert.equal(
    carriedBy(start, { left: 30, right: 130, top: 40, bottom: 80 }, "x"),
    10,
  );
  // Sub-pixel jitter under 1 px is ignored.
  assert.equal(
    carriedBy(start, { left: 20.5, right: 100.5, top: 40, bottom: 80 }, "x"),
    0,
  );
});
