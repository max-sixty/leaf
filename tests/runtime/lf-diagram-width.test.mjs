/* The width a diagram is laid out at (`widthToDraw`, lf-diagram.js): from the room its
   box reports and the drawing it shows. Pele's drawing itself is the browser suite's. */
import assert from "node:assert/strict";
import test from "node:test";
import { widthToDraw } from "../../packages/diagram/widgets/lf-diagram.js";

test("a shown diagram waits for its box's room, and a folded one draws at its natural size", () => {
  assert.equal(widthToDraw(undefined, true, null), null);
  assert.equal(widthToDraw(undefined, false, null), 0);
  assert.equal(widthToDraw(400, true, null), 400);
});

test("a diagram follows its box's room and does not chase its own width", () => {
  const drawn = { room: 400, width: 240.5 };
  assert.equal(widthToDraw(400, true, drawn), null);
  // A box that shrinks to its drawing reports the drawing's own width.
  assert.equal(widthToDraw(240, true, drawn), null);
  assert.equal(widthToDraw(200, true, drawn), 200);
  assert.equal(widthToDraw(600, true, drawn), 600);
});

test("a folded diagram drawn at its natural size draws again once its box has room", () => {
  const natural = { room: 0, width: 520 };
  assert.equal(widthToDraw(0, true, natural), null);
  assert.equal(widthToDraw(360, true, natural), 360);
});
