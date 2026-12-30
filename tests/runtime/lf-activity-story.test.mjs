/* The activity feed's update as a story (`Story`, effect/ui/testing): what its presses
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
  ActivityHistory,
  ActivityKept,
  LiveFragments,
} from "../../packages/default/widgets/lf-activity.js";
import { settleHtmlCommands } from "./story-commands.mjs";

/** @param {string} id */
const row = (id) => ({
  id,
  ts: "2026-10-21T00:00:00Z",
  actor: "Me",
  what: "commented on",
  label: id,
  thread: `thread-${id}`,
  excerpt: null,
  withdrawn: false,
});
const first = [row("a")];
const props = { id: "activity" };

/** @param {boolean} open @param {readonly object[] | null} shown */
const keepCommand = (open, shown) => ActivityKept.set(props, { open, shown });

/** @param {(s: any) => void} steps @param {boolean} [open] */
const story = (steps, open = false) =>
  Effect.gen(function* () {
    const s = yield* Story.make(Activity, props);
    s.shared(ActivityKept, { open, shown: first });
    steps(s);
  }).pipe(Effect.scoped, Effect.runSync);

test("the fold opens a shut feed onto the latest rows", () =>
  story((s) => {
    const arrived = [row("b"), ...first];
    const keep = keepCommand(true, arrived);
    s.send({ _tag: "ClickedToggle", ready: true, current: arrived })
      .expectExact(keep)
      .resolve(keep, Component.noop);
  }));

test("closing an open feed keeps the rows it showed, to count arrivals against", () =>
  story((s) => {
    const keep = keepCommand(false, first);
    s.send({ _tag: "ClickedToggle", ready: true, current: [row("b"), ...first] })
      .expectExact(keep)
      .resolve(keep, Component.noop);
  }, true));

for (const open of [false, true])
  test(`the press announcing held news shows it, from ${open ? "an open" : "a shut"} feed`, () =>
    story((s) => {
      const arrived = [row("b"), ...first];
      const keep = keepCommand(true, arrived);
      s.send({ _tag: "ClickedNews", current: arrived });
      assert.deepEqual(settleHtmlCommands(s), [
        ["HtmlCommand.focus", "Activity.toggle"],
      ]);
      s.expectExact(keep).resolve(keep, Component.noop);
    }, open));

test("the tab keeps the presentation on transitions, and leaves it alone while printing", () => {
  const served = [row("b"), ...first];
  story((s) => {
    const keep = keepCommand(true, served);
    s.send({ _tag: "ShowCurrent", current: served })
      .expectExact(keep)
      .resolve(keep, Component.noop);
    s.shared(ActivityKept, { open: true, shown: served });
    s.send({ _tag: "ChangedPrinting", printing: true });
    s.send({ _tag: "ShowCurrent", current: first });
    s.send({ _tag: "ClickedToggle", ready: true, current: served });
    assert.equal(s.model.printing, true);
  }, true);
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
    const s = yield* HtmlScene.make(Activity, props);
    s.shared(ActivityKept, { open: false, shown: first });
    // The rows link nowhere: a thread's row is a button, and no row names a widget.
    s.shared(ActivityHistory, { ready: false, current: served });
    s.shared(LiveFragments, []);
    // The list scrolls inside a bounded feed, marked as a scroll surface.
    s.expect(Locator.className("lf-activity-list")).toHaveAttribute(
      "data-lf-scroll",
      "",
    );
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
    s.shared(ActivityHistory, { ready: true, current: served });
    s.expect(rows).toHaveCount(2);
  }).pipe(Effect.scoped, Effect.runSync));
