/* The Page Map's update as a story (`Story`, effect/ui/testing): where an opening, the
   search's Down and the walk over the rows put the user, with no dialog, inventory or
   page behind it. The drawing, the keys' scopes, what the search's Enter presses and
   the owner's acts are the browser suite's (tests/browser/margin/test_page_map.py). */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Effect } from "/vendor/effect-ui.js";
import { PageMap } from "/runtime/panel/page-map-dialog.js";
import { settleHtmlCommands } from "./story-commands.mjs";

const item = (key) => ({ kind: "item", key });
const status = (key) => ({ kind: "control", key, record: { behavior: "status" } });
// A status leads the first group, which a walk passes over.
const groups = [
  { key: "intro", search: "intro waiting", actions: [status("busy"), item("ask")] },
  { key: "plan", search: "plan thread", actions: [item("thread")] },
];

/** @param {(s: any) => void} steps */
const story = (steps) =>
  Effect.gen(function* () {
    steps(
      yield* Story.make(PageMap, { groups, headings: new Map(), hasEntries: true }),
    );
  }).pipe(Effect.scoped, Effect.runSync);

const opened = (fields) => ({
  _tag: "Opened",
  fresh: true,
  group: null,
  row: null,
  coarse: false,
  ...fields,
});

test("a fresh opening empties the search and puts a keyboard there, a finger on the first row", () =>
  story((s) => {
    s.send({ _tag: "Searched", query: "plan" }).send(opened());
    assert.equal(s.model.query, "");
    assert.deepEqual(settleHtmlCommands(s), [["HtmlCommand.focus", "PageMap.search"]]);
    s.send(opened({ coarse: true }));
    assert.deepEqual(settleHtmlCommands(s), [
      ["HtmlCommand.focus", "PageMap.row[ask]"],
    ]);
  }));

test("an opening on an entry brings its group into view and puts the user on its row", () =>
  story((s) => {
    s.send(opened({ group: "plan", row: "thread" }));
    assert.deepEqual(settleHtmlCommands(s), [
      ["HtmlCommand.scrollIntoView", "PageMap.group[plan]"],
      ["HtmlCommand.focus", "PageMap.row[thread]"],
    ]);
  }));

test("Down in the search puts the user on the first row it shows", () =>
  story((s) => {
    s.send({ _tag: "SteppedIntoRows" });
    assert.deepEqual(settleHtmlCommands(s), [
      ["HtmlCommand.focus", "PageMap.row[ask]"],
      ["HtmlCommand.scrollIntoView", "PageMap.row[ask]"],
    ]);
    s.send({ _tag: "Searched", query: "plan" }).send({ _tag: "SteppedIntoRows" });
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
    // Where each step lands, which the list's walk lands the user on (`Walk`).
    const walk = (binding, from) =>
      s.send({ _tag: "Walked", binding, from }).model.walk?.key;
    // From no row, both arrows enter at the first; Home and End take the ends.
    assert.deepEqual(
      [
        walk("ArrowDown", null),
        walk("ArrowUp", null),
        walk("ArrowDown", "ask"),
        walk("ArrowDown", "thread"),
        walk("ArrowUp", "thread"),
        walk("End", null),
        walk("Home", "thread"),
      ],
      ["ask", "ask", "thread", "thread", "ask", "thread", "ask"],
    );
    // Each step is a landing of its own, a step onto the row the walk stands on too.
    assert.deepEqual(s.model.walk, { key: "ask", step: 7 });
    // ArrowUp on the first shown row returns focus to the search input instead of clamping.
    s.send({ _tag: "Walked", binding: "ArrowUp", from: "ask" });
    assert.deepEqual(s.model.walk, { key: "ask", step: 7 });
    assert.deepEqual(settleHtmlCommands(s), [["HtmlCommand.focus", "PageMap.search"]]);
    s.send({ _tag: "Searched", query: "plan" });
    s.send({ _tag: "Walked", binding: "ArrowUp", from: "thread" });
    assert.deepEqual(s.model.walk, { key: "ask", step: 7 });
    assert.deepEqual(settleHtmlCommands(s), [["HtmlCommand.focus", "PageMap.search"]]);
  }));

test("FocusedSearch focuses the search input without clearing the query", () =>
  story((s) => {
    s.send({ _tag: "Searched", query: "plan" }).send({ _tag: "FocusedSearch" });
    assert.equal(s.model.query, "plan");
    assert.deepEqual(settleHtmlCommands(s), [["HtmlCommand.focus", "PageMap.search"]]);
  }));

test("clearing the search empties the query and returns focus to the search input", () =>
  story((s) => {
    s.send({ _tag: "Searched", query: "plan" }).send({ _tag: "ClearedSearch" });
    assert.equal(s.model.query, "");
    assert.deepEqual(settleHtmlCommands(s), [["HtmlCommand.focus", "PageMap.search"]]);
  }));
