/* What Versions draws of the versions the panel reads and what a press on it tells the
   panel (panel/versions-list.ts): each version's name and note, which one the page
   shows, which one Versions opens at, Compare or Hide where the picker offers it, what
   a failed save's check found, and the version shown where there is none to list. What
   a press runs, and the panel's walk and keys over the rows, are the panel's
   (tests/e2e/browser/startup/versions.spec.ts). */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator } from "effect/ui/testing";
import { HtmlLocator } from "effect/ui/html/testing";
import { Effect, Html, Schema } from "/vendor/effect-ui.js";
import { PanelEvents } from "/runtime/panel/panel-events.js";
import { versionsListView } from "/runtime/panel/versions-list.js";
import { playTest } from "./effect-test.mjs";
import { versionsReading } from "./panel-fixtures.mjs";

const VersionsList = Html.component({
  name: "VersionsListTestHost",
  props: Schema.Record(Schema.String, Schema.Unknown),
  model: Schema.Struct({}),
  message: PanelEvents,
  events: PanelEvents,
}).make({
  init: () => ({}),
  update: ($, event) => $.emit(event),
  view: (h) => versionsListView(h, h.props),
});

const props = versionsReading(
  [
    { version: 3, name: "v3 (latest)", current: true },
    {
      version: 2,
      note: "Tightened the summary",
      ts: "2026-12-28T23:24:00.000Z",
      comparable: true,
    },
    { version: 1, comparable: true },
  ],
  { token: "v3", offered: 2, base: 1 },
);

/** @param {object} given @param {(s: any) => any} steps */
const scene = (given, steps) =>
  playTest(VersionsList, given, (play) => Effect.sync(() => steps(play)));

test("each version says its name, date, and note, the one shown, and the one it opens at", () =>
  playTest(VersionsList, props, (play) =>
    Effect.gen(function* () {
      const shown = play.root.get(HtmlLocator.role("button", { name: "v3 (latest)" }));
      assert.equal(shown.attrs["aria-current"], "location");
      yield* play.expect(Locator.text("Showing")).toExist();
      yield* play
        .expect(Locator.attr("datetime", "2026-12-28T23:24:00.000Z"))
        .toExist();
      const stamp = Locator.textOf(
        play.root.get(Locator.attr("datetime", "2026-12-28T23:24:00.000Z")),
      );
      assert.ok(stamp.length > 0);
      assert.equal(
        Locator.textOf(play.root.get(Locator.attr("data-lf-key", "version:2"))),
        `v2 Tightened the summary ${stamp}`,
      );
      assert.equal(
        Locator.textOf(play.root.get(Locator.attr("data-lf-at", ""))),
        `v2 Tightened the summary ${stamp}Compare`,
      );
    }),
  ));

test("Compare offers each comparable version, Hide the one the page compares with", () =>
  playTest(VersionsList, props, (play) =>
    Effect.gen(function* () {
      yield* play
        .expect(HtmlLocator.role("button", { name: "Compare with v2" }))
        .toExist();
      const hide = play.root.get(
        HtmlLocator.role("button", { name: "Hide changes since v1" }),
      );
      assert.equal(hide.attrs["aria-pressed"], "true");
      yield* play
        .expect(HtmlLocator.role("button", { name: /^Compare with v3/ }))
        .toHaveCount(0);
    }),
  ));

test("a press tells the panel which version to show or compare with", () =>
  playTest(VersionsList, props, (play) =>
    Effect.gen(function* () {
      yield* play
        .expect(Locator.attr("datetime", "2026-12-28T23:24:00.000Z"))
        .toExist();
      const stamp = Locator.textOf(
        play.root.get(Locator.attr("datetime", "2026-12-28T23:24:00.000Z")),
      );
      yield* play.click(
        HtmlLocator.role("button", { name: `v2 Tightened the summary ${stamp}` }),
      );
      yield* play.click(HtmlLocator.role("button", { name: "Compare with v2" }));
      assert.deepEqual(play.root.emitted, [
        { _tag: "PressedVersion", revision: 2, current: false, active: false },
        { _tag: "PressedCompare", revision: 2 },
      ]);
    }),
  ));

test("a failed save keeps what its check found behind a disclosure, and no versions say the one shown", () =>
  scene(
    versionsReading([], {
      token: "Current",
      latest: {
        failed: true,
        label: "Latest edit not shown",
        error: "line 3: bad tag",
      },
    }),
    (play) => {
      // The check's words scroll in their own box, marked as a scroll surface.
      assert.equal(
        play.root.get(Locator.className("lf-fp-failed-error")).attrs["data-lf-scroll"],
        "",
      );
      assert.ok(play.root.get(Locator.text("Latest edit not shown")));
      assert.ok(
        play.root.get(
          Locator.inside(Locator.tag("details"), Locator.text("line 3: bad tag")),
        ),
      );
      assert.ok(play.root.get(Locator.text("Showing Current")));
    },
  ));
