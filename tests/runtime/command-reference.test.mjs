/* What the command reference does with what the user does in it
   (panel/page-keys/command-reference.js): an opening starts on its words, the search
   narrows the catalog it read, ↑ and ↓ choose among the commands it shows, and a press
   closes it and runs a command from where the user stood. What the catalog holds, and
   what a picked command does, are a browser's to show
   (tests/browser/navigation/test_command_reference.py). */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator, Story } from "effect/ui/testing";
import { HtmlScene } from "effect/ui/html/testing";
import { Effect, HtmlCommand } from "/vendor/effect-ui.js";
import { QuickShortcuts } from "/runtime/dom/keyboard/bindings.js";
import { DeclareKeys } from "/runtime/dom/keyboard/scopes.js";
import {
  CloseReference,
  CommandReference,
  PlaceWalk,
  WireSearch,
} from "/runtime/panel/page-keys/command-reference.js";

/** @param {string} id @param {string} title @param {object} [facts] */
const entry = (id, title, facts = {}) => ({
  id,
  sectionId: "section-0",
  sectionTitle: "On this page",
  sequenceControl: false,
  steps: [],
  keySequence: null,
  description: "",
  actionable: true,
  bindingForms: [],
  directWords: `${id} ${title}`.toLowerCase(),
  familyWords: `${id} ${title}`.toLowerCase(),
  title,
  ...facts,
});
/** @param {ReturnType<typeof entry>[]} listed */
const catalogOf = (listed) => {
  const entries = listed.map((one, order) => ({ ...one, order }));
  return {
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
  };
};
const on = catalogOf([
  entry("page.next", "Next section"),
  entry("browser.caret", "Caret browsing", { actionable: false }),
  entry("page.align", "Align", { description: "Align the page" }),
]);
const off = catalogOf([entry("page.next", "Next section")]);
/** @param {object} [facts] */
const opening = (facts = {}) => ({
  key: 1,
  catalogs: { on, off },
  query: "",
  notice: null,
  close: false,
  origin: null,
  returnTo: null,
  ...facts,
});

/** @template T @param {(s: any) => T} steps @param {object} [facts] @returns {T} */
const story = (steps, facts = {}) =>
  Effect.gen(function* () {
    const s = yield* Story.make(CommandReference, { opening: opening(facts) });
    s.shared(QuickShortcuts, true);
    return steps(s);
  }).pipe(Effect.scoped, Effect.runSync);

test("an opening starts on its words and notice, with the user in the search", () =>
  story(
    (s) => {
      assert.deepEqual(s.model, {
        query: "al",
        selectedCommandId: null,
        metaOverride: "That command is no longer available",
        walked: 0,
        closing: false,
      });
      s.expectExact(HtmlCommand.Focus).resolve(HtmlCommand.Focus, { found: true });
    },
    { query: "al", notice: "That command is no longer available" },
  ));

test("↓ from the search chooses the first command and says it, leaving the user typing", () =>
  story((s) => {
    s.resolve(HtmlCommand.Focus, { found: true });
    s.send({ _tag: "Stepped", step: 1, from: null });
    assert.equal(s.model.selectedCommandId, "page.next");
    assert.equal(s.model.metaOverride, "Next section · ⏎ activate");
    // Each step is one the panel says the place of (`PlaceWalk`).
    assert.equal(s.model.walked, 1);
    // Only the walk's reveal: focus stays in the search.
    s.expectExact(HtmlCommand.ScrollIntoView).resolve(HtmlCommand.ScrollIntoView, {
      found: true,
    });
    // From a command, ↓ skips what the reference can't run and moves the user on.
    s.send({ _tag: "Stepped", step: 1, from: "page.next" });
    assert.equal(s.model.selectedCommandId, "page.align");
    assert.equal(s.model.metaOverride, "Align the page · ⏎ activate");
    s.expectExact(HtmlCommand.Focus, HtmlCommand.ScrollIntoView)
      .resolve(HtmlCommand.Focus, { found: true })
      .resolve(HtmlCommand.ScrollIntoView, { found: true });
  }));

test("words that filter the chosen command away clear the choice", () =>
  story((s) => {
    s.resolve(HtmlCommand.Focus, { found: true });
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
    s.resolve(HtmlCommand.Focus, { found: true });
    s.send({ _tag: "Searched", query: "align" });
    s.send({ _tag: "ClearedSearch" });
    assert.equal(s.model.query, "");
    assert.equal(s.model.metaOverride, null);
    s.expectExact(HtmlCommand.Focus).resolve(HtmlCommand.Focus, { found: true });
  }));

test("a press closes the reference and runs the command from where the user stood", () =>
  story((s) => {
    s.resolve(HtmlCommand.Focus, { found: true });
    s.send({ _tag: "PressedCommand", id: "page.align" });
    assert.equal(s.model.closing, true);
    s.expectExact(CloseReference).keepPending(CloseReference);
    assert.deepEqual(s.pending[0].command.args, {
      land: null,
      run: "page.align",
      returnTo: null,
    });
    // A second press while it closes runs nothing.
    s.send({ _tag: "PressedCommand", id: "page.next" }).expectExact(CloseReference);
    s.resolve(CloseReference, { _tag: "Closed" });
    s.emitted({ _tag: "RequestedClose" });
  }));

test("Escape, Close or the backdrop closes it once, handing the user back", () =>
  story((s) => {
    s.resolve(HtmlCommand.Focus, { found: true });
    s.send({ _tag: "Dismissed" }).keepPending(CloseReference);
    s.send({ _tag: "Dismissed" }).expectExact(CloseReference);
    assert.deepEqual(s.pending[0].command.args, {
      land: null,
      run: null,
      returnTo: null,
    });
    s.resolve(CloseReference, { _tag: "Closed" });
    s.emitted({ _tag: "RequestedClose" });
  }));

test("an opening that keeps the user's passage starts them on Close", () =>
  story(
    (s) => {
      s.expectExact(HtmlCommand.Focus);
      assert.match(JSON.stringify(s.pending[0].command), /CommandReference\.close/);
      s.resolve(HtmlCommand.Focus, { found: true });
    },
    { close: true },
  ));

test("the quick shortcuts preference shows the other catalog the opening read", () =>
  story((s) => {
    s.resolve(HtmlCommand.Focus, { found: true });
    s.send({ _tag: "Stepped", step: -1, from: null }).resolve(
      HtmlCommand.ScrollIntoView,
      { found: true },
    );
    assert.equal(s.model.selectedCommandId, "page.align");
    s.shared(QuickShortcuts, false);
    // The choice the other catalog no longer shows leaves Enter the first command shown.
    s.send({ _tag: "PressedCommand", id: null }).expectExact(CloseReference);
    assert.equal(s.pending[0].command.args.run, "page.next");
    s.resolve(CloseReference, { _tag: "Closed" });
    s.emitted({ _tag: "RequestedClose" });
  }));

test("the commands shown stand first, the chosen one the results' one Tab stop", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(CommandReference, { opening: opening() });
    s.shared(QuickShortcuts, true);
    const ids = ["page.next", "page.align"];
    s.resolve(HtmlCommand.Focus, { found: true });
    // Escape stands in the register, beside the preview over it.
    s.mounted(DeclareKeys);
    s.expectMount(WireSearch({ selected: null, anyShown: true }));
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
      ["browser.caret", "shown", null],
      ["page.align", "shown", "-1"],
      ["empty", "hidden", null],
    ]);
    // The chosen command takes the stop, and the search names it.
    const model = {
      query: "",
      selectedCommandId: "page.align",
      metaOverride: null,
      walked: 0,
      closing: false,
    };
    s.given(model).mounted(DeclareKeys);
    s.expectMount(WireSearch({ selected: "page.align", anyShown: true }));
    s.expectMount(PlaceWalk({ ids, chosen: "page.align", walked: 0 }));
    assert.deepEqual(rows(), [
      ["page.next", "shown", "-1"],
      ["browser.caret", "shown", null],
      ["page.align", "shown", "0"],
      ["empty", "hidden", null],
    ]);
    // Words that filter it away give the stop to the first command shown, and the rows
    // they hide stand after it, kept.
    s.given({ ...model, query: "next" }).mounted(DeclareKeys);
    s.expectMount(WireSearch({ selected: null, anyShown: true }));
    s.expectMount(PlaceWalk({ ids: ["page.next"], chosen: null, walked: 0 }));
    assert.deepEqual(rows(), [
      ["page.next", "shown", "0"],
      ["browser.caret", "hidden", null],
      ["page.align", "hidden", "-1"],
      ["empty", "hidden", null],
    ]);
  }).pipe(Effect.scoped, Effect.runSync));
