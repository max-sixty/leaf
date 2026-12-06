/* The tally's update as a story (`Story`, effect/ui/testing): what a press asks of
   Leaf, with no page, element or Leaf behind it. The drawing on a page is the browser
   suite's. */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { Navigate } from "/runtime/effect-widget.js";
import { Tally, TallyReading } from "../../packages/default/widgets/lf-tally.js";

const reading = {
  ready: true,
  region: null,
  generic: "",
  named: "",
  words: "1 waits on you",
  onUser: 1,
  onAgent: 0,
};

test("a press on Next On Me asks Leaf to step within the tally's region", () => {
  Effect.gen(function* () {
    const s = yield* Story.make(Tally, {
      id: "tally",
      attrs: { for: "queue", next: "" },
    });
    s.shared(TallyReading, { ...reading, region: "queue" });
    s.send({ _tag: "ClickedNext" })
      .expectExact(Navigate.make({ to: { nextOnMeIn: "queue" } }))
      .resolve(Navigate, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync);
});

test("a press before the region is found asks nothing", () => {
  Effect.gen(function* () {
    const s = yield* Story.make(Tally, { id: "tally", attrs: { next: "" } });
    s.shared(TallyReading, reading);
    s.send({ _tag: "ClickedNext" });
    assert.deepEqual(s.model, {});
  }).pipe(Effect.scoped, Effect.runSync);
});
