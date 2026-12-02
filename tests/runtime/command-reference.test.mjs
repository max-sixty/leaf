/* What the command reference does with what the user does in it
   (panel/page-keys/command-reference.js): the search narrows the catalog an opening
   captured, ↑ and ↓ choose among the commands it shows, and a press runs a command
   that can run from where the user is or says where one can. What the catalog holds,
   and what a picked command does, are the owner's, used in a browser
   (tests/browser/navigation/test_command_reference.py). */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator, Story } from "@effect/ui/testing";
import { HtmlScene } from "@effect/ui/html/testing";
import { Effect, Equal, HtmlCommand } from "/vendor/effect-ui.js";
import {
  CommandReference,
  PlaceWalk,
  WireSearch,
  ShowTop,
} from "/runtime/panel/page-keys/command-reference.js";

/** @param {string} id @param {string} title @param {object} [facts] */
const entry = (id, title, facts = {}) => ({
  id,
  sectionId: "section-0",
  sectionTitle: "On this page",
  sequenceControl: false,
  keyLabel: false,
  steps: [],
  keySequence: null,
  description: "",
  actionable: true,
  available: true,
  unavailableMessage: "Available in a thread",
  bindingForms: [],
  directWords: `${id} ${title}`.toLowerCase(),
  familyWords: `${id} ${title}`.toLowerCase(),
  title,
  ...facts,
});
const entries = [
  entry("page.next", "Next section"),
  entry("thread.resolve", "Resolve", { available: false }),
  entry("page.align", "Align", { description: "Align the page" }),
].map((one, order) => ({ ...one, order }));
const catalog = Equal.byReferenceUnsafe({
  total: entries.length,
  entries,
  sections: [
    {
      id: "section-0",
      title: "On this page",
      words: "on this page",
      order: 0,
      entries,
    },
  ],
});
const props = { catalog, quick: false };

/** @template T @param {(s: any) => T} steps @returns {T} */
const story = (steps) =>
  Effect.gen(function* () {
    return steps(yield* Story.make(CommandReference, props));
  }).pipe(Effect.scoped, Effect.runSync);

test("an opening starts on its words, with the user in the search", () =>
  story((s) => {
    s.send({ _tag: "Opened", fresh: true, query: "al", notice: null, close: false });
    assert.deepEqual(s.model, {
      query: "al",
      selectedCommandId: null,
      metaOverride: null,
      walked: 0,
    });
    s.expectExact(ShowTop, HtmlCommand.Focus)
      .resolve(ShowTop, undefined)
      .resolve(HtmlCommand.Focus, { found: true });
  }));

test("↓ from the search chooses the first command and says it, leaving the user typing", () =>
  story((s) => {
    s.send({ _tag: "Stepped", step: 1, from: null });
    assert.equal(s.model.selectedCommandId, "page.next");
    assert.equal(s.model.metaOverride, "Next section · ⏎ activate");
    // Each step is one the panel says the place of (`PlaceWalk`).
    assert.equal(s.model.walked, 1);
    // Only the walk's reveal: focus stays in the search.
    s.expectExact(HtmlCommand.ScrollIntoView).resolve(HtmlCommand.ScrollIntoView, {
      found: true,
    });
    s.send({ _tag: "Stepped", step: 1, from: "thread.resolve" });
    assert.equal(s.model.selectedCommandId, "page.align");
    assert.equal(s.model.metaOverride, "Align the page · ⏎ activate");
    s.expectExact(HtmlCommand.Focus, HtmlCommand.ScrollIntoView)
      .resolve(HtmlCommand.Focus, { found: true })
      .resolve(HtmlCommand.ScrollIntoView, { found: true });
  }));

test("words that filter the chosen command away clear the choice", () =>
  story((s) => {
    s.send({ _tag: "Stepped", step: 1, from: null }).resolve(
      HtmlCommand.ScrollIntoView,
      { found: true },
    );
    s.send({ _tag: "Searched", query: "align" });
    assert.equal(s.model.selectedCommandId, null);
    s.send({ _tag: "Searched", query: "" });
    assert.equal(s.model.selectedCommandId, null);
  }));

test("clearing the search empties the query and returns focus to the search input", () =>
  story((s) => {
    s.send({ _tag: "Searched", query: "align" });
    s.send({ _tag: "Stepped", step: 1, from: null }).resolve(
      HtmlCommand.ScrollIntoView,
      { found: true },
    );
    s.send({ _tag: "ClearedSearch" });
    assert.equal(s.model.query, "");
    assert.equal(s.model.metaOverride, null);
    s.expectExact(HtmlCommand.Focus).resolve(HtmlCommand.Focus, { found: true });
  }));

test("a command that can't run from here says where it can; one that can is picked", () =>
  story((s) => {
    s.send({ _tag: "PressedCommand", id: "thread.resolve" });
    assert.equal(s.model.metaOverride, "Available in a thread");
    s.send({ _tag: "PressedCommand", id: "page.align" });
    s.emitted({ _tag: "Picked", id: "page.align" });
  }));

test("the commands shown stand first, the chosen one the results' one Tab stop", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(CommandReference, props);
    const ids = ["page.next", "thread.resolve", "page.align"];
    s.expectMount(WireSearch({ selected: null }));
    s.expectMount(PlaceWalk({ ids, chosen: null, walked: 0 }));
    // Each command stands in a group of its own, which the search shows or hides.
    const rows = () => [
      ...s.all(Locator.attr("role", "group")).map((/** @type {any} */ group) => {
        const [row] = group.children;
        return [
          row.attrs["data-lf-command"],
          group.attrs.hidden === undefined ? "shown" : "hidden",
          row.attrs.tabindex ?? null,
        ];
      }),
      [
        "empty",
        s.get(Locator.className("lf-rows-empty")).attrs.hidden === undefined
          ? "shown"
          : "hidden",
        null,
      ],
    ];
    assert.deepEqual(rows(), [
      ["page.next", "shown", "0"],
      ["thread.resolve", "shown", "-1"],
      ["page.align", "shown", "-1"],
      ["empty", "hidden", null],
    ]);
    // The chosen command takes the stop, and the search names it.
    s.given({
      query: "",
      selectedCommandId: "page.align",
      metaOverride: null,
      walked: 0,
    });
    s.expectMount(WireSearch({ selected: "page.align" }));
    s.expectMount(PlaceWalk({ ids, chosen: "page.align", walked: 0 }));
    assert.deepEqual(rows(), [
      ["page.next", "shown", "-1"],
      ["thread.resolve", "shown", "-1"],
      ["page.align", "shown", "0"],
      ["empty", "hidden", null],
    ]);
    // Words that filter it away give the stop to the first command shown, and the rows
    // they hide stand after it, kept.
    s.given({
      query: "next",
      selectedCommandId: "page.align",
      metaOverride: null,
      walked: 0,
    });
    s.expectMount(WireSearch({ selected: null }));
    s.expectMount(PlaceWalk({ ids: ["page.next"], chosen: null, walked: 0 }));
    assert.deepEqual(rows(), [
      ["page.next", "shown", "0"],
      ["thread.resolve", "hidden", "-1"],
      ["page.align", "hidden", "-1"],
      ["empty", "hidden", null],
    ]);
  }).pipe(Effect.scoped, Effect.runSync));

test("a catalog captured again keeps the choice where it still shows it", () =>
  story((s) => {
    // ↑ from the search chooses the last command.
    s.send({ _tag: "Stepped", step: -1, from: null }).resolve(
      HtmlCommand.ScrollIntoView,
      { found: true },
    );
    s.send({ _tag: "ToggledQuickShortcuts", checked: false });
    s.emitted({ _tag: "ToggledQuickShortcuts", checked: false });
    s.send({ _tag: "PressedCommand", id: null });
    s.emitted({ _tag: "Picked", id: "page.align" });
    // A catalog that no longer shows it leaves Enter the first command shown.
    const kept = entries.filter((one) => one.id !== "page.align");
    s.props({
      catalog: {
        total: 2,
        entries: kept,
        sections: [{ ...catalog.sections[0], entries: kept }],
      },
      quick: true,
    });
    s.send({ _tag: "PressedCommand", id: null });
    s.emitted({ _tag: "Picked", id: "page.next" });
  }));
