/* What Versions draws of the versions the panel reads and what a press on it tells the
   panel (panel/versions-list.ts): each version's name and note, which one the page
   shows, which one Versions opens at, Compare or Hide where the picker offers it, what
   a failed save's check found, and the version shown where there is none to list. What
   a press runs, and the panel's walk and keys over the rows, are the panel's
   (tests/browser/startup/test_versions.py). */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator } from "effect/ui/testing";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Atom, Effect, Html, Schema } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import {
  bindComparisonSelection,
  versionsAtom,
} from "/runtime/features/version-picker.js";
import {
  VersionsListEvents,
  VersionsListProps,
  versionsListView,
} from "/runtime/panel/versions-list.js";
import { ReadingRegion } from "/runtime/readings/reading-regions.js";

const VersionsList = Html.component({
  name: "VersionsListTestHost",
  props: VersionsListProps,
  model: Schema.Struct({}),
  message: VersionsListEvents,
  events: VersionsListEvents,
}).make({
  init: () => ({}),
  update: ($, event) => $.emit(event),
  view: (h) => versionsListView(h, h.props, (event) => event),
});

/** @param {number} version @param {object} [facts] */
const row = (version, facts = {}) => ({
  key: `version:${version}`,
  version,
  active: false,
  name: `v${version}`,
  note: null,
  current: false,
  at: false,
  comparable: false,
  comparing: false,
  ...facts,
});
const props = {
  failed: null,
  rows: [
    row(3, { name: "v3 (latest version)", current: true }),
    row(2, { note: "Tightened the summary", comparable: true, at: true }),
    row(1, { comparable: true, comparing: true }),
  ],
  token: "v3",
};

/** @template T @param {object} given @param {(s: any) => T} steps */
const scene = (given, steps) =>
  Effect.gen(function* () {
    return steps(yield* HtmlScene.make(VersionsList, given));
  }).pipe(Effect.scoped, Effect.runSync);

test("each version says its name and note, the one shown, and the one it opens at", () =>
  scene(props, (s) => {
    const shown = HtmlLocator.role("button", { name: "v3 (latest version)" });
    assert.equal(s.get(shown).attrs["aria-current"], "location");
    s.expect(Locator.text("Showing")).toExist();
    const noted = s.get(Locator.attr("data-lf-key", "version:2"));
    assert.equal(Locator.textOf(noted), "v2 Tightened the summary");
    const opensAt = s.get(Locator.attr("data-lf-at", ""));
    assert.equal(Locator.textOf(opensAt), "v2 Tightened the summaryCompare");
  }));

test("Compare offers each comparable version, Hide the one the page compares with", () =>
  scene(props, (s) => {
    s.expect(HtmlLocator.role("button", { name: "Compare with v2" })).toExist();
    const hide = s.get(HtmlLocator.role("button", { name: "Hide changes since v1" }));
    assert.equal(hide.attrs["aria-pressed"], "true");
    s.expect(HtmlLocator.role("button", { name: /^Compare with v3/ })).toHaveCount(0);
  }));

test("a press tells the panel which version to show or compare with", () =>
  scene(props, (s) => {
    s.click(HtmlLocator.role("button", { name: "v2 Tightened the summary" }));
    s.emitted({ _tag: "RequestedShow", version: 2, current: false, active: false });
    s.click(HtmlLocator.role("button", { name: "Compare with v2" }));
    s.emitted({ _tag: "RequestedCompare", version: 2 });
  }));

test("a failed save says what its check found, and no versions say the one shown", () =>
  scene(
    {
      failed: { label: "Latest edit not shown", error: "line 3: bad tag" },
      rows: [],
      token: "Draft",
    },
    (s) => {
      // The check's words scroll in their own box.
      s.expectMount(ReadingRegion({ name: "" }));
      s.expect(Locator.text("Latest edit not shown")).toExist();
      s.expect(Locator.text("line 3: bad tag")).toExist();
      s.expect(Locator.text("Showing Draft")).toExist();
    },
  ));

test("versionsAtom tracks bound comparison selection updates in documentRuntime", (t) => {
  assert.equal(Atom.isWritable(versionsAtom), false);
  const selection = Atom.make({ base: null, on: false }).pipe(Atom.keepAlive);
  const seen = [];
  const stop = documentRuntime.registry.subscribe(versionsAtom, (model) => {
    seen.push([model.selection.on, model.selection.base]);
  });
  t.after(() => {
    stop();
    bindComparisonSelection({
      read: () => ({ base: null, on: false }),
      atom: Atom.make({ base: null, on: false }),
    });
  });

  bindComparisonSelection({
    read: () => documentRuntime.registry.get(selection),
    atom: selection,
  });
  documentRuntime.registry.set(selection, {
    base: { revision: 2, url: "/versions/v2.html", name: "v2" },
    on: true,
  });
  assert.deepEqual(seen.at(-1), [true, 2]);
});
