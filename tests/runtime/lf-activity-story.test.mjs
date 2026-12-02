/* The activity feed's update as a story (`Story`, effect/ui/testing): what its notice
   and a thread's row ask of Leaf, and what the feed remembers, with no page, element or
   Leaf behind it. The drawing on a page, held arrivals included, is the browser suite's. */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator, Story } from "effect/ui/testing";
import { HtmlScene } from "effect/ui/html/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { OpenThread } from "/runtime/threads.js";
import {
  Activity,
  presentationOf,
} from "../../packages/default/widgets/lf-activity.js";

/** @param {string} id */
const row = (id) => ({
  id,
  ts: "2026-10-21T00:00:00Z",
  actor: "Me",
  what: "commented on",
  label: id,
  thread: `thread-${id}`,
  excerpt: null,
  undone: false,
});
const first = [row("a")];
/** The feed's presentation as the tab kept it. @param {boolean} open */
const kept = (open) => ({
  presentation: {
    open,
    shown: first,
    label: open ? "Hide activity" : "Show activity",
    targets: [],
  },
});
const props = {
  ready: true,
  current: first,
  host: document.createElement("div"),
  targets: [],
  kept: kept(false),
};

/** @param {(s: any) => void} steps @param {object} [given] */
const story = (steps, given = {}) =>
  Effect.gen(function* () {
    steps(yield* Story.make(Activity, { ...props, ...given }));
  }).pipe(Effect.scoped, Effect.runSync);

test("the notice opens a shut feed onto the latest rows", () =>
  story((s) => {
    s.send({ _tag: "ClickedNotice" });
    assert.equal(s.model.open, true);
  }));

test("closing an open feed remembers the rows it showed, to count arrivals against", () =>
  story(
    (s) => {
      s.send({ _tag: "ClickedNotice" });
      assert.deepEqual(s.model, { open: false, shown: first, printing: null });
    },
    { kept: kept(true) },
  ));

test("a notice announcing held news opens onto it rather than closing", () =>
  story(
    (s) => {
      s.send({ _tag: "ClickedNotice" });
      assert.deepEqual(s.model, {
        open: true,
        shown: [row("b"), ...first],
        printing: null,
      });
    },
    { kept: kept(true), current: [row("b"), ...first] },
  ));

test("the tab keeps the presentation the feed draws, once the history is ready and the page is on screen", () => {
  const served = [row("b"), ...first];
  const given = { ...props, kept: kept(true), current: served, targets: ["#b"] };
  story((s) => {
    // Until the browser has said the page is on screen, the tab keeps what it holds.
    assert.equal(presentationOf(s.model, given), undefined);
    s.send({ _tag: "ChangedPrinting", printing: false });
    assert.equal(presentationOf(s.model, { ...given, ready: false }), undefined);
    // The open feed holds back the row that arrived, which its notice offers.
    assert.deepEqual(presentationOf(s.model, given), {
      open: true,
      shown: first,
      label: "Show 1 new",
      targets: ["#b"],
    });
    s.send({ _tag: "ClickedNotice" });
    assert.deepEqual(presentationOf(s.model, given), {
      open: true,
      shown: served,
      label: "Hide activity",
      targets: ["#b"],
    });
    s.send({ _tag: "ChangedPrinting", printing: true });
    assert.equal(presentationOf(s.model, given), undefined);
  }, given);
});

test("a thread's row asks Leaf to open that thread", () =>
  story((s) => {
    s.send({ _tag: "ClickedThread", id: "thread-a" })
      .expectExact(OpenThread.make({ thread: "thread-a", part: "thread" }))
      .resolve(OpenThread, Component.noop);
  }));

test("paper shows the history as served, before it is ready and past held rows", () =>
  Effect.gen(function* () {
    const served = [row("b"), ...first];
    const s = yield* HtmlScene.make(Activity, {
      ...props,
      ready: false,
      current: served,
    });
    const rows = Locator.className("lf-activity-row");
    // On screen, the feed stands as the tab kept it until the history is ready.
    s.expect(rows).toHaveCount(1);
    /** Send the browser's word on printing. @param {boolean} on */
    const paper = (on) => s.mediaQuery("print", on);
    paper(true);
    s.expect(rows).toHaveCount(2);
    s.expect(Locator.className("lf-activity-list")).toHaveAttribute("hidden", false);
    // Back on screen, the kept rows stand again until the history is ready.
    paper(false);
    s.expect(rows).toHaveCount(1);
    paper(true);
    s.props({ ...props, current: served });
    s.expect(rows).toHaveCount(2);
  }).pipe(Effect.scoped, Effect.runSync));
