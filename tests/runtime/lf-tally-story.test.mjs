/* The tally's update as a story (`Story`, effect/ui/testing): what a press asks of
   Leaf, with no page, element or Leaf behind it. The drawing on a page is the browser
   suite's. */
import assert from "node:assert/strict";
import test from "node:test";
import { Component } from "/vendor/effect-ui.js";
import { Navigate } from "/runtime/leaf.js";
import { Tally, TallyReading } from "../../packages/default/widgets/lf-tally.js";
import { storyTest } from "./effect-test.mjs";

const reading = {
  ready: true,
  words: "1 left to answer",
  awaitingUser: 1,
  awaitingAgent: 0,
};

test("a press on Next question asks Leaf to step within the tally's region", () =>
  storyTest(Tally, { id: "tally", attrs: { for: "queue", next: "" } }, (s) => {
    s.shared(TallyReading, reading);
    s.send({ _tag: "ClickedNext" })
      .expectExact(Navigate.make({ to: { nextQuestionIn: "queue" } }))
      .resolve(Navigate, Component.noop);
  }));

test("a press on Next question with no region steps through the whole page", () =>
  storyTest(Tally, { id: "tally", attrs: { next: "" } }, (s) => {
    s.shared(TallyReading, reading);
    s.send({ _tag: "ClickedNext" })
      .expectExact(Navigate.make({ to: { nextQuestionIn: null } }))
      .resolve(Navigate, Component.noop);
  }));

test("a press before the region is found asks nothing", () =>
  storyTest(Tally, { id: "tally", attrs: { for: "queue", next: "" } }, (s) => {
    s.shared(TallyReading, { ...reading, ready: false });
    s.send({ _tag: "ClickedNext" });
    assert.equal(s.model, null);
    s.expectNone();
  }));
