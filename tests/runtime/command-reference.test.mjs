/* What the command reference does with what the user does in it
   (panel/page-keys/command-reference.js): an opening reads where the user stands, then
   starts on its words, the search narrows the catalog it read, ↑ and ↓ choose among the
   commands it shows, and a press closes it and runs a command from where the user
   stood. What the catalog holds, and what a picked command does, are a browser's to
   show (tests/browser/navigation/test_command_reference.py). */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator, Story } from "effect/ui/testing";
import { HtmlScene } from "effect/ui/html/testing";
import { Component, Effect, HtmlCommand } from "/vendor/effect-ui.js";
import { QuickShortcuts } from "/runtime/dom/keyboard/bindings.js";
import { Keyboard } from "/runtime/dom/keyboard/keyboard.js";
import { KeyPresses, KeyReports } from "/runtime/dom/keyboard/key-scopes.js";
import { readKeys } from "/runtime/dom/keyboard/key-reading.js";
import {
  CaptureReference,
  CloseReference,
  CommandReference,
  KeepPlace,
  PlaceWalk,
  ReopenReference,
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
const catalogOf = (listed) => ({
  sections: [
    {
      id: "section-0",
      title: "On this page",
      words: "on this page",
      entries: listed,
    },
  ],
});
const on = catalogOf([
  entry("page.next", "Next section"),
  entry("browser.caret", "Caret browsing", { actionable: false }),
  entry("page.align", "Align", { description: "Align the page" }),
]);
const off = catalogOf([entry("page.next", "Next section")]);
// The places the catalogs' commands run on, as the register holds them.
const page = {};
const toolbar = {};
const readings = {
  on: {
    catalog: on,
    places: new Map([
      ["page.next", page],
      ["page.align", toolbar],
    ]),
  },
  off: { catalog: off, places: new Map([["page.next", page]]) },
};
/** @param {object} [facts] @param {object} [read] */
const opening = (facts = {}, read = {}) => ({
  key: 1,
  query: "",
  ended: false,
  caret: null,
  notice: null,
  standing: null,
  held: null,
  returnTo: null,
  captured: {
    ...readings,
    origin: null,
    place: { key: null, url: null },
    close: false,
    ...read,
  },
  ...facts,
});

// The reference as it opens: it reads where the user stands, and the opening it set
// comes back in its props.
/** @param {any} s @param {object} facts @param {object} read */
const read = (s, facts, read) => {
  s.expectExact(CaptureReference).resolve(CaptureReference, Component.noop);
  s.props({ opening: opening(facts, read) });
};

// Where the keyboard says the user is and what it would run: a thread offering Resolve,
// unless `does` says otherwise.
const RESOLVE = { scope: "thread", of: "T1", command: "thread.resolve" };
const NOWHERE = { types: false, names: false, steps: [], presses: [] };
/** @param {string} [does] @param {string} [of] */
const onThread = (does = "runs", of = "T1") => {
  const input = {
    location: { on: ["thread"], control: NOWHERE, around: [] },
    scopes: [
      {
        scope: "thread",
        of,
        title: "In a thread",
        stands: /** @type {const} */ ("around"),
        rows: [
          {
            command: "thread.resolve",
            title: "resolve",
            keys: ["r"],
            does: /** @type {any} */ (does),
          },
        ],
      },
    ],
  };
  return { input, reading: readKeys(input, true) };
};
const IN_REFERENCE = (() => {
  const input = {
    location: { on: [], control: NOWHERE, around: [{ scope: "command-reference" }] },
    scopes: [],
  };
  return { input, reading: readKeys(input, true) };
})();

/** @template T @param {(s: any) => T} steps @param {object} [facts] @param {object} [captured] @returns {T} */
const story = (steps, facts = {}, captured = {}) =>
  Effect.gen(function* () {
    const s = yield* Story.make(CommandReference, {
      opening: { ...opening(facts), captured: null },
    });
    s.shared(QuickShortcuts, true);
    s.shared(Keyboard, IN_REFERENCE);
    read(s, facts, captured);
    return steps(s);
  }).pipe(Effect.scoped, Effect.runSync);

test("an opening reads where the user stands, then starts on its words and notice, with the user in the search", () =>
  story(
    (s) => {
      assert.deepEqual(s.model, {
        query: "al",
        selectedCommandId: null,
        notice: "That command is no longer available",
        walked: 0,
        closing: false,
        picked: null,
        tip: null,
      });
      s.expectExact(HtmlCommand.Focus);
      assert.match(JSON.stringify(s.pending[0].command), /CommandReference\.search/);
      s.resolve(HtmlCommand.Focus, { found: true });
      // Words typed put the notice away.
      s.send({ _tag: "Searched", query: "a" });
      assert.equal(s.model.notice, null);
    },
    { query: "al", notice: "That command is no longer available" },
  ));

test("↓ from the search chooses the first command, leaving the user typing", () =>
  story((s) => {
    s.resolve(HtmlCommand.Focus, { found: true });
    s.send({ _tag: "Stepped", step: 1, from: null });
    assert.equal(s.model.selectedCommandId, "page.next");
    // Each step is one the panel says the place of (`PlaceWalk`).
    assert.equal(s.model.walked, 1);
    // Only the walk's reveal: focus stays in the search.
    s.expectExact(HtmlCommand.ScrollIntoView).resolve(HtmlCommand.ScrollIntoView, {
      found: true,
    });
    // From a command, ↓ skips what the reference can't run and moves the user on.
    s.send({ _tag: "Stepped", step: 1, from: "page.next" });
    assert.equal(s.model.selectedCommandId, "page.align");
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
    s.expectExact(HtmlCommand.Focus).resolve(HtmlCommand.Focus, { found: true });
  }));

test("a press closes the reference and runs the declaration it listed, from where the user stood", () =>
  story((s) => {
    s.resolve(HtmlCommand.Focus, { found: true });
    s.send({ _tag: "PressedCommand", id: "page.align" });
    assert.equal(s.model.closing, true);
    s.expectExact(CloseReference).keepPending(CloseReference);
    assert.deepEqual(s.pending[0].command.args, {
      key: 1,
      land: null,
      picked: null,
      run: "page.align",
      place: toolbar,
      returnTo: null,
    });
    // A second press while it closes runs nothing.
    s.send({ _tag: "PressedCommand", id: "page.next" }).expectExact(CloseReference);
    s.resolve(CloseReference, null);
    s.send({ _tag: "Closed" }).emitted({ _tag: "RequestedClose" });
  }));

test("Escape, Close or the backdrop closes it once, handing the user back", () =>
  story((s) => {
    s.resolve(HtmlCommand.Focus, { found: true });
    s.send({ _tag: "Dismissed" }).keepPending(CloseReference);
    s.send({ _tag: "Dismissed" }).expectExact(CloseReference);
    assert.deepEqual(s.pending[0].command.args, {
      key: 1,
      land: null,
      picked: null,
      run: null,
      place: null,
      returnTo: null,
    });
    s.resolve(CloseReference, null);
    s.send({ _tag: "Closed" }).emitted({ _tag: "RequestedClose" });
  }));

test("a command picked for a thread runs there once its owner offers it again", () =>
  story(
    (s) => {
      s.resolve(HtmlCommand.Focus, { found: true });
      s.send({ _tag: "PressedCommand", id: "thread.resolve" });
      assert.deepEqual(s.pending[0].command.args.picked, RESOLVE);
      assert.equal(s.pending[0].command.args.run, null);
      // The user is handed back before the keyboard has read that they are.
      s.resolve(CloseReference, RESOLVE);
      s.shared(Keyboard, onThread());
      s.sent(KeyPresses, { _tag: "Pressed", to: RESOLVE, binding: null });
      s.send({ _tag: "Closed" }).emitted({ _tag: "RequestedClose" });
    },
    { standing: onThread().input },
  ));

test("a command its thread no longer offers runs nothing, and the reference opens again", () =>
  [onThread("unavailable"), onThread("runs", "T2")].forEach((now) =>
    story(
      (s) => {
        s.resolve(HtmlCommand.Focus, { found: true });
        s.send({ _tag: "PressedCommand", id: "thread.resolve" });
        s.resolve(CloseReference, RESOLVE);
        s.shared(Keyboard, now);
        s.send({ _tag: "Closed" }).expectExact(ReopenReference);
        s.resolve(ReopenReference, Component.noop);
      },
      { standing: onThread().input },
    ),
  ));

test("an opening that keeps the user's passage starts them on Close", () =>
  story(
    (s) => {
      s.expectExact(HtmlCommand.Focus);
      assert.match(JSON.stringify(s.pending[0].command), /CommandReference\.close/);
      s.resolve(HtmlCommand.Focus, { found: true });
    },
    {},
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
    assert.equal(s.pending[0].command.args.place, page);
    s.resolve(CloseReference, null);
    s.send({ _tag: "Closed" }).emitted({ _tag: "RequestedClose" });
  }));

/** @param {any} node @returns {Generator<any>} */
function* descendants(node) {
  for (const child of node.children ?? []) {
    yield child;
    yield* descendants(child);
  }
}

test("the reference draws once it has read, the chosen command the results' one Tab stop", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(CommandReference, {
      opening: { ...opening(), captured: null },
    });
    s.shared(QuickShortcuts, true);
    s.shared(Keyboard, IN_REFERENCE);
    assert.equal(s.all(Locator.attr("role", "listbox")).length, 0);
    read(s, {}, {});
    const ids = ["page.next", "page.align"];
    s.resolve(HtmlCommand.Focus, { found: true });
    s.expectMount(KeepPlace({ key: 1 }));
    s.expectMount(WireSearch({ selected: null, caret: null }));
    s.expectMount(PlaceWalk({ ids, chosen: null, walked: 0 }));
    // Each command the words show stands in a group of its own.
    const rows = () =>
      s.all(Locator.attr("role", "group")).map((/** @type {any} */ group) => {
        // A described row stands in its tooltip's part, so it is found by what it says.
        const row = [...descendants(group)].find(
          ({ attrs }) => attrs?.["data-lf-command"],
        );
        return [row.attrs["data-lf-command"], row.attrs.tabindex ?? null];
      });
    const empty = () =>
      s.get(Locator.className("lf-rows-empty")).attrs.hidden === undefined;
    assert.deepEqual(rows(), [
      ["page.next", "0"],
      ["browser.caret", null],
      ["page.align", "-1"],
    ]);
    assert.equal(empty(), false);
    // The chosen command takes the stop, and the search names it.
    const model = {
      query: "",
      selectedCommandId: "page.align",
      notice: null,
      walked: 0,
      closing: false,
      picked: null,
      tip: null,
    };
    s.given(model);
    s.expectMount(KeepPlace({ key: 1 }));
    s.expectMount(WireSearch({ selected: "page.align", caret: null }));
    s.expectMount(PlaceWalk({ ids, chosen: "page.align", walked: 0 }));
    assert.deepEqual(rows(), [
      ["page.next", "-1"],
      ["browser.caret", null],
      ["page.align", "0"],
    ]);
    // Words that filter it away give the stop to the first command shown.
    s.given({ ...model, query: "next" });
    s.expectMount(KeepPlace({ key: 1 }));
    s.expectMount(WireSearch({ selected: null, caret: null }));
    s.expectMount(PlaceWalk({ ids: ["page.next"], chosen: null, walked: 0 }));
    assert.deepEqual(rows(), [["page.next", "0"]]);
    // Words that show nothing say so.
    s.given({ ...model, query: "zzz" });
    s.expectMount(KeepPlace({ key: 1 }));
    s.expectMount(WireSearch({ selected: null, caret: null }));
    s.expectMount(PlaceWalk({ ids: [], chosen: null, walked: 0 }));
    assert.deepEqual(rows(), []);
    assert.equal(empty(), true);
  }).pipe(Effect.scoped, Effect.runSync));
