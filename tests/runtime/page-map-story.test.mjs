/* The Page Map's update as a story (`Story`, effect/ui/testing): where an opening, the
   search's Down and the walk over the rows put the user, with no dialog, inventory or
   page behind it. The drawing, the keys' scopes, what the search's Enter presses and
   the acts a row runs are the browser suite's (tests/e2e/browser/margin/page-map.spec.ts). */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import {
  landingOf,
  PageMapFocusedRow,
  PageMap,
  PageMapSheet,
} from "/runtime/panel/page-map-dialog.js";
import { settleHtmlCommands } from "./story-commands.mjs";

const item = (key) => ({ kind: "item", key });
const status = (key) => ({ kind: "control", key, record: { behavior: "status" } });
// A status leads the first group, which a walk passes over.
const groups = [
  { key: "intro", search: "intro waiting", actions: [status("busy"), item("ask")] },
  { key: "plan", search: "plan thread", actions: [item("thread")] },
];

const sheet = (shown) => ({ targets: new Map(), groups: shown, headings: new Map() });

const opening = ({ entry = null, coarse = false, query = "" }) => ({
  key: 1,
  entry,
  returnTo: null,
  landing: landingOf(groups, { entry, spilled: null, coarse, query }),
  place: null,
  query,
  caret: null,
  ended: false,
});

/** @param {(s: any) => void} steps @param {object} [fields] */
const story = (steps, fields = {}) =>
  Effect.gen(function* () {
    const s = yield* Story.make(PageMap, { opening: opening(fields) });
    s.shared(PageMapSheet, sheet(groups));
    s.shared(PageMapFocusedRow, null);
    steps(s);
  }).pipe(Effect.scoped, Effect.runSync);

test("an opening starts on its words, a keyboard in the search and a finger on the first row it shows", () => {
  story(
    (s) => {
      assert.equal(s.model.query, "plan");
      assert.deepEqual(settleHtmlCommands(s), [
        ["HtmlCommand.focus", "PageMap.search"],
      ]);
    },
    { query: "plan" },
  );
  story(
    (s) =>
      assert.deepEqual(settleHtmlCommands(s), [
        ["HtmlCommand.focus", "PageMap.row[ask]"],
      ]),
    { coarse: true },
  );
});

test("an opening on an entry brings its group into view and puts the user on its row", () =>
  story(
    (s) =>
      assert.deepEqual(settleHtmlCommands(s), [
        ["HtmlCommand.scrollIntoView", "PageMap.group[plan]"],
        ["HtmlCommand.focus", "PageMap.row[thread]"],
      ]),
    { entry: "plan" },
  ));

test("Down in the search puts the user on the first row it shows", () =>
  story((s) => {
    settleHtmlCommands(s);
    s.send({ _tag: "SteppedIntoRows" });
    assert.deepEqual(settleHtmlCommands(s), [
      ["HtmlCommand.focus", "PageMap.row[ask]"],
      ["HtmlCommand.scrollIntoView", "PageMap.row[ask]"],
    ]);
    // The row typing chooses comes into view, and Down goes on to it.
    s.send({ _tag: "Searched", query: "plan" });
    assert.deepEqual(settleHtmlCommands(s), [
      ["HtmlCommand.scrollIntoView", "PageMap.row[thread]"],
    ]);
    s.send({ _tag: "SteppedIntoRows" });
    assert.deepEqual(settleHtmlCommands(s), [
      ["HtmlCommand.focus", "PageMap.row[thread]"],
      ["HtmlCommand.scrollIntoView", "PageMap.row[thread]"],
    ]);
    // Words no group holds leave nothing to step into.
    s.send({ _tag: "Searched", query: "nothing" }).send({ _tag: "SteppedIntoRows" });
    assert.deepEqual([...s.pending], []);
  }));

test("the walk steps over the rows the search shows, passing a status by", () =>
  story((s) => {
    settleHtmlCommands(s);
    // The rows the landings each step issues name (`LandOnRow`), each settled.
    const walk = (binding, from) => {
      s.shared(PageMapFocusedRow, from).send({ _tag: "Walked", binding });
      return [...s.pending].flatMap(({ command }) => {
        if (command.name !== "PageMap.walk") return [];
        s.resolve(command, Component.noop);
        return [command.args.key];
      });
    };
    // From no row, both arrows enter at the first; Home and End take the ends. Each
    // step is a landing of its own, a step onto the row the user stands on too, as a
    // second Home.
    assert.deepEqual(
      [
        walk("ArrowDown", null),
        walk("ArrowUp", null),
        walk("ArrowDown", "ask"),
        walk("ArrowDown", "thread"),
        walk("ArrowUp", "thread"),
        walk("End", null),
        walk("Home", "thread"),
        walk("Home", "ask"),
      ],
      [["ask"], ["ask"], ["thread"], ["thread"], ["ask"], ["thread"], ["ask"], ["ask"]],
    );
    // ArrowUp on the first shown row returns focus to the search input instead of clamping.
    assert.deepEqual(walk("ArrowUp", "ask"), []);
    assert.deepEqual(settleHtmlCommands(s), [["HtmlCommand.focus", "PageMap.search"]]);
    // A step walks the rows under the search's words.
    s.send({ _tag: "Searched", query: " Plan " });
    settleHtmlCommands(s);
    assert.deepEqual(walk("End", null), ["thread"]);
    assert.deepEqual(walk("ArrowUp", "thread"), []);
    assert.deepEqual(settleHtmlCommands(s), [["HtmlCommand.focus", "PageMap.search"]]);
  }));

test("clearing the search empties the query and returns focus to the search input", () =>
  story((s) => {
    settleHtmlCommands(s);
    s.send({ _tag: "Searched", query: "plan" });
    settleHtmlCommands(s);
    s.send({ _tag: "ClearedSearch" });
    assert.equal(s.model.query, "");
    assert.deepEqual(settleHtmlCommands(s), [["HtmlCommand.focus", "PageMap.search"]]);
  }));

test("a refresh that takes the row the user stands on hands them to the search", () =>
  story((s) => {
    settleHtmlCommands(s);
    const [intro, plan] = groups;
    const search = [["HtmlCommand.focus", "PageMap.search"]];
    s.shared(PageMapFocusedRow, "thread");
    // Another row going, or its group's words changing, leaves them on it.
    s.shared(PageMapSheet, sheet([{ ...intro, actions: [status("busy")] }, plan]));
    assert.deepEqual([...s.pending], []);
    s.shared(PageMapSheet, sheet([intro, { ...plan, actions: [status("thread")] }]));
    assert.deepEqual(settleHtmlCommands(s), search);
    // A row its group's new words hide is gone too.
    s.shared(PageMapSheet, sheet(groups)).send({ _tag: "Searched", query: "plan" });
    settleHtmlCommands(s);
    assert.deepEqual([...s.pending], []);
    s.shared(PageMapSheet, sheet([intro, { ...plan, search: "renamed" }]));
    assert.deepEqual(settleHtmlCommands(s), search);
  }));
