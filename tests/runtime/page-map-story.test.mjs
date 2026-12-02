/* The Page Map's update as a story (`Story`, @effect/ui/testing): where an opening and
   the search's keys put the user, and what the search's Enter presses, with no dialog,
   inventory or page behind it. Which row the search's keys find, the drawing and the
   owner's acts are the browser suite's (tests/browser/margin/test_page_map.py). */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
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
    assert.deepEqual(s.model, { query: "" });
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

test("Down in the search puts the user on the row it names", () =>
  story((s) => {
    s.send({ _tag: "SteppedIntoRows", key: "thread" });
    assert.deepEqual(settleHtmlCommands(s), [
      ["HtmlCommand.focus", "PageMap.row[thread]"],
      ["HtmlCommand.scrollIntoView", "PageMap.row[thread]"],
    ]);
  }));

test("clearing the search empties the query and returns focus to the search input", () =>
  story((s) => {
    s.send({ _tag: "Searched", query: "plan" }).send({ _tag: "ClearedSearch" });
    assert.deepEqual(s.model, { query: "" });
    assert.deepEqual(settleHtmlCommands(s), [["HtmlCommand.focus", "PageMap.search"]]);
  }));
