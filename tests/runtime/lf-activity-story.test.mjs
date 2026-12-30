/* The activity feed's update as a story (`Story`, effect/ui/testing): what its presses
   and a thread's row ask of Leaf, and what the feed remembers, with no page, element or
   Leaf behind it. The drawing on a page, held arrivals included, is the browser suite's. */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator, Story } from "effect/ui/testing";
import { HtmlScene } from "effect/ui/html/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import "./boot.mjs";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { Kept } from "/runtime/effect-widget.js";
import { OpenThread } from "/runtime/threads.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import {
  Activity,
  ActivityHistory,
  LiveFragments,
} from "../../packages/default/widgets/lf-activity.js";
import { servedState } from "../served.mjs";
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
/** The feed's presentation as the tab kept it. @param {boolean} open */
const kept = (open) => ({
  presentation: {
    open,
    shown: first,
  },
});
const props = {
  id: "activity",
  kept: kept(false),
};

/** @param {boolean} open @param {readonly object[]} shown */
const keepCommand = (open, shown) =>
  Kept.set({ id: "activity", name: "presentation", scope: undefined }, { open, shown });

/** @param {(s: any) => void} steps @param {object} [given] */
const story = (steps, given = {}) =>
  Effect.gen(function* () {
    steps(yield* Story.make(Activity, { ...props, ...given }));
  }).pipe(Effect.scoped, Effect.runSync);

test("the fold opens a shut feed onto the latest rows", () =>
  story((s) => {
    const arrived = [row("b"), ...first];
    const keep = keepCommand(true, arrived);
    s.send({ _tag: "ClickedToggle", ready: true, current: arrived })
      .expectExact(keep)
      .resolve(keep, Component.noop);
    assert.deepEqual(s.model, { open: true, shown: arrived, printing: false });
  }));

test("closing an open feed keeps the rows it showed, to count arrivals against", () =>
  story(
    (s) => {
      const keep = keepCommand(false, first);
      s.send({ _tag: "ClickedToggle", ready: true, current: [row("b"), ...first] })
        .expectExact(keep)
        .resolve(keep, Component.noop);
      assert.deepEqual(s.model, { open: false, shown: first, printing: false });
    },
    { kept: kept(true) },
  ));

for (const open of [false, true])
  test(`the press announcing held news shows it, from ${open ? "an open" : "a shut"} feed`, () =>
    story(
      (s) => {
        const arrived = [row("b"), ...first];
        const keep = keepCommand(true, arrived);
        s.send({ _tag: "ClickedNews", current: arrived });
        assert.deepEqual(settleHtmlCommands(s), [
          ["HtmlCommand.focus", "Activity.toggle"],
        ]);
        s.expectExact(keep).resolve(keep, Component.noop);
        assert.deepEqual(s.model, { open: true, shown: arrived, printing: false });
      },
      { kept: kept(open) },
    ));

test("the tab keeps the presentation on transitions, and leaves it alone while printing", () => {
  const served = [row("b"), ...first];
  const given = { ...props, kept: kept(true) };
  story((s) => {
    const keep = keepCommand(true, served);
    s.send({ _tag: "ShowCurrent", current: served })
      .expectExact(keep)
      .resolve(keep, Component.noop);
    s.send({ _tag: "ChangedPrinting", printing: true });
    s.send({ _tag: "ShowCurrent", current: first });
    s.send({ _tag: "ClickedToggle", ready: true, current: served });
    assert.equal(s.model.printing, true);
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
    const s = yield* HtmlScene.make(Activity, props);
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

test("a held pick keeps its historical wording and drops its link once evicted from served history or removed", () =>
  Effect.gen(function* () {
    const pick = {
      id: "e-pick",
      ts: "2026-10-21T00:00:00Z",
      actor: "Me",
      what: "chose “Fast path” in",
      label: "Which route?",
      widget: "route",
      excerpt: null,
      withdrawn: false,
    };
    const newer = Array.from({ length: 50 }, (_, index) => row(`later-${index + 1}`));
    // Mount an already-open feed holding the pick from r1 while LiveFragments includes `#route`.
    const s = yield* HtmlScene.make(Activity, {
      id: "feed",
      kept: { presentation: { open: true, shown: [pick] } },
    });
    s.shared(ActivityHistory, { ready: true, current: [pick] });
    s.shared(LiveFragments, ["#route"]);
    s.expect(Locator.className("lf-activity-row")).toHaveCount(1);
    s.expect(Locator.className("lf-activity-row")).toHaveText(/chose “Fast path” in/);
    s.expect(Locator.className("lf-activity-target")).toHaveAttribute("href", "#route");

    // 50 newer rows arrive (evicting the pick from the server's 50-row history window),
    // and the live fragment set derived from `readHistory` no longer holds `#route`.
    applicationState.identify(1);
    applicationState.adopt(
      servedState({
        taken: 50,
        browser: {
          basis: { through_seq: 51 },
          history: newer.map((item, i) => ({
            id: item.id,
            seq: i + 2,
            ts: item.ts,
            author: "user",
            kind: "comment",
            excerpt: item.id,
            withdrawn: false,
          })),
        },
      }),
    );
    const computedLive = documentRuntime.registry.get(LiveFragments.family("#route"));
    assert.deepEqual(computedLive, []);

    s.shared(ActivityHistory, { ready: true, current: newer });
    s.shared(LiveFragments, computedLive);
    if (s.view.mount) s.expectMount(s.view.mount);
    s.expect(Locator.className("lf-activity-news")).toHaveText("Show 50 new");
    s.expect(Locator.className("lf-activity-row")).toHaveCount(1);
    s.expect(Locator.className("lf-activity-row")).toHaveText(/chose “Fast path” in/);
    s.expect(Locator.className("lf-activity-target")).toHaveAttribute("href", false);
    applicationState.adopt(servedState({ taken: 51 }));
  }).pipe(Effect.scoped, Effect.runSync));

test("arrivals while away stay held against kept rows, stay counted when closed, and reveal on reopen", () =>
  Effect.gen(function* () {
    const r1 = row("first");
    const r2 = row("second");
    const r3 = row("while-away");
    const s = yield* HtmlScene.make(Activity, {
      id: "feed",
      kept: { presentation: { open: true, shown: [r2, r1] } },
    });
    s.shared(ActivityHistory, { ready: true, current: [r3, r2, r1] });
    s.shared(LiveFragments, []);
    if (s.view.mount) s.expectMount(s.view.mount);
    // Reopened document with kept `[r2, r1]` holds `[r3]` behind "Show 1 new".
    s.expect(Locator.className("lf-activity-news")).toHaveText("Show 1 new");
    s.expect(Locator.className("lf-activity-row")).toHaveCount(2);

    // Closing the feed hides its rows while keeping "Show 1 new" counted.
    const keepClosed = Kept.set(
      { id: "feed", name: "presentation", scope: undefined },
      { open: false, shown: [r2, r1] },
    );
    s.click(Locator.className("lf-activity-toggle"))
      .expectExact(keepClosed)
      .resolve(keepClosed, Component.noop);
    s.expect(Locator.className("lf-activity-list")).toHaveAttribute("hidden", "");
    s.expect(Locator.className("lf-activity-news")).toHaveText("Show 1 new");

    // Reopening reveals all 3 rows and clears "Show 1 new".
    const keepOpen = Kept.set(
      { id: "feed", name: "presentation", scope: undefined },
      { open: true, shown: [r3, r2, r1] },
    );
    s.click(Locator.className("lf-activity-toggle"))
      .expectExact(keepOpen)
      .resolve(keepOpen, Component.noop);
    s.expect(Locator.className("lf-activity-list")).toHaveAttribute("hidden", false);
    s.expect(Locator.className("lf-activity-row")).toHaveCount(3);
    s.expect(Locator.className("lf-activity-news")).toHaveCount(0);
  }).pipe(Effect.scoped, Effect.runSync));
