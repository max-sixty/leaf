/* What the page search's count says (`SearchCount`, annotations/composing/target-picker.js):
   where the user stands among the matches, as words on screen and to a listener, while
   the search finds them and once it has. Which matches a query finds, and the field
   and steps around the count, are the browser suite's
   (tests/browser/test_render_semantic_selection.py). */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator, Scene } from "@effect/ui/testing";
import { Effect } from "/vendor/effect-ui.js";
import { SearchCount } from "/runtime/annotations/composing/target-picker.js";

/** @param {{ query: boolean, total: number, active: number, finding: boolean }} props */
const said = (props) =>
  Effect.gen(function* () {
    const s = yield* Scene.make(SearchCount, props);
    const count = s.get(Locator.attr("role", "status"));
    return [
      Locator.textOf(count),
      count.attrs?.["aria-label"],
      count.attrs?.["aria-busy"],
    ];
  }).pipe(Effect.scoped, Effect.runSync);

test("before a query the count says nothing", () => {
  assert.deepEqual(said({ query: false, total: 0, active: -1, finding: false }), [
    "",
    undefined,
    undefined,
  ]);
});

test("a search still finding its first match shows an ellipsis and is busy", () => {
  assert.deepEqual(said({ query: true, total: 0, active: -1, finding: true }), [
    "…",
    "Searching",
    "true",
  ]);
});

test("a landed search says where the user stands, so far while it still finds more", () => {
  assert.deepEqual(said({ query: true, total: 40, active: 2, finding: true }), [
    "3 of 40",
    "Match 3 of 40 so far",
    "true",
  ]);
  assert.deepEqual(said({ query: true, total: 52, active: 2, finding: false }), [
    "3 of 52",
    "Match 3 of 52",
    undefined,
  ]);
});

test("a search that found nothing says so", () => {
  assert.deepEqual(said({ query: true, total: 0, active: -1, finding: false }), [
    "0 of 0",
    "No matches",
    undefined,
  ]);
});
