/* What the command reference does with what the user does in it
   (panel/page-keys/command-reference.js): an opening reads where the user stands, takes
   what the keyboard lists there, then starts on its words, the search narrows the
   catalog it read, ↑ and ↓ choose among the commands it shows, and a press closes it and
   runs a command from where the user stood. What the catalog holds, and what a picked command does, are a browser's to
   show (tests/browser/navigation/test_command_reference.py). */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator, Story } from "effect/ui/testing";
import { HtmlScene } from "effect/ui/html/testing";
import { Component, Effect, HtmlCommand } from "/vendor/effect-ui.js";
import { QuickShortcuts } from "/runtime/dom/keyboard/bindings.js";
import { Keyboard } from "/runtime/dom/keyboard/keyboard.js";
import { KeyPresses } from "/runtime/dom/keyboard/key-scopes.js";
import { readKeys } from "/runtime/dom/keyboard/key-reading.js";
import {
  CaptureReference,
  CloseReference,
  CommandReference,
  FocusedCommand,
  KeepPlace,
  ReopenReference,
  SayPlace,
  WireSearch,
} from "/runtime/panel/page-keys/command-reference.js";

const NOWHERE = { types: false, names: false, steps: [], presses: [] };
// Where `?` was pressed: the page offers Next section by F2, Align by `a`, a printed key
// the quick shortcuts preference turns off, and Caret browsing, which the browser answers.
const PAGE = {
  location: { on: [], control: NOWHERE, around: [] },
  scopes: [
    {
      scope: "page",
      title: null,
      stands: /** @type {const} */ ("page"),
      rows: [
        { command: "page.next", title: "Next section", keys: ["F2"], does: "runs" },
        {
          command: "browser.caret",
          title: "Caret browsing",
          keys: ["F7"],
          does: "browser",
        },
        {
          command: "page.align",
          title: "Align",
          description: "Align the page",
          keys: ["a"],
          does: "runs",
        },
      ],
    },
  ],
};
// What `?` lists where the keyboard read `input`, with quick shortcuts on and off.
/** @param {any} input */
const listed = (input) => ({
  on: readKeys(input, true).commands,
  off: readKeys(input, false).commands,
});
const ALIGN = { scope: "page", command: "page.align" };
/** @param {object} [facts] @param {object} [read] */
const opening = (facts = {}, read = {}) => ({
  key: 1,
  query: "",
  ended: false,
  caret: null,
  notice: null,
  held: null,
  returnTo: null,
  captured: {
    origin: null,
    place: { key: null, url: null },
    close: false,
    ...read,
  },
  ...facts,
});

// The reference as it opens: it reads where the user stands, which the keyboard reads at
// `place`, and the opening it set comes back in its props; then the dialog takes the user.
/** @param {any} s @param {object} facts @param {object} read @param {any} place */
const read = (s, facts, read, place) => {
  s.expectExact(CaptureReference).resolve(CaptureReference, Component.noop);
  s.shared(Keyboard, { input: place, reading: readKeys(place, true) });
  s.props({ opening: opening(facts, read) }).keepPending(HtmlCommand.Focus);
  s.shared(Keyboard, IN_REFERENCE);
};

// Where the keyboard says the user is and what it would run: a thread offering Resolve,
// unless `does` says otherwise.
const RESOLVE = { scope: "thread", of: "T1", command: "thread.resolve" };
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

/** @template T @param {(s: any) => T} steps @param {object} [facts] @param {object} [captured] @param {any} [place] @returns {T} */
const story = (steps, facts = {}, captured = {}, place = PAGE) =>
  Effect.gen(function* () {
    const s = yield* Story.make(CommandReference, {
      opening: { ...opening(facts), captured: null },
    });
    s.shared(QuickShortcuts, true);
    s.shared(Keyboard, IN_REFERENCE);
    s.shared(FocusedCommand, null);
    read(s, facts, captured, place);
    return steps(s);
  }).pipe(Effect.scoped, Effect.runSync);

test("an opening reads where the user stands, takes what the keyboard lists there, then starts on its words and notice, with the user in the search", () =>
  story(
    (s) => {
      assert.deepEqual(s.model, {
        standing: listed(PAGE),
        query: "al",
        selectedCommandId: null,
        notice: "That command is no longer available",
        closing: false,
        picked: null,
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
    s.send({ _tag: "Stepped", step: 1 });
    assert.equal(s.model.selectedCommandId, "page.next");
    // Each step has the panel say where the command it chose stands among the ones the
    // search shows (`SayPlace`), and from the search only the walk's reveal follows:
    // focus stays in the search.
    const ends = { first: "page.next", last: "page.align" };
    s.expectExact(
      SayPlace.make({ chosen: "page.next", ...ends }),
      HtmlCommand.ScrollIntoView,
    )
      .resolve(SayPlace, Component.noop)
      .resolve(HtmlCommand.ScrollIntoView, { found: true });
    // From a command, ↓ skips what the reference can't run and moves the user on.
    s.shared(FocusedCommand, "page.next").send({ _tag: "Stepped", step: 1 });
    assert.equal(s.model.selectedCommandId, "page.align");
    s.expectExact(
      SayPlace.make({ chosen: "page.align", ...ends }),
      HtmlCommand.Focus,
      HtmlCommand.ScrollIntoView,
    )
      .resolve(SayPlace, Component.noop)
      .resolve(HtmlCommand.Focus, { found: true })
      .resolve(HtmlCommand.ScrollIntoView, { found: true });
    // ↓ on the last command chooses it again, and says its place again.
    s.shared(FocusedCommand, "page.align").send({ _tag: "Stepped", step: 1 });
    assert.equal(s.model.selectedCommandId, "page.align");
    s.expectExact(
      SayPlace.make({ chosen: "page.align", ...ends }),
      HtmlCommand.Focus,
      HtmlCommand.ScrollIntoView,
    )
      .resolve(SayPlace, Component.noop)
      .resolve(HtmlCommand.Focus, { found: true })
      .resolve(HtmlCommand.ScrollIntoView, { found: true });
  }));

test("words that filter the chosen command away clear the choice", () =>
  story((s) => {
    s.resolve(HtmlCommand.Focus, { found: true });
    s.send({ _tag: "Stepped", step: 1 })
      .resolve(SayPlace, Component.noop)
      .resolve(HtmlCommand.ScrollIntoView, { found: true });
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

test("a press closes the reference and asks for the command it listed, by its address", () =>
  story((s) => {
    s.resolve(HtmlCommand.Focus, { found: true });
    s.send({ _tag: "PressedCommand", id: "page.align" });
    assert.equal(s.model.closing, true);
    s.expectExact(CloseReference).keepPending(CloseReference);
    assert.deepEqual(s.pending[0].command.args, { key: 1, land: null, picked: ALIGN });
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
    assert.deepEqual(s.pending[0].command.args, { key: 1, land: null, picked: null });
    s.resolve(CloseReference, null);
    s.send({ _tag: "Closed" }).emitted({ _tag: "RequestedClose" });
  }));

test("a command picked for a thread runs there once its owner offers it again", () =>
  story(
    (s) => {
      s.resolve(HtmlCommand.Focus, { found: true });
      s.send({ _tag: "PressedCommand", id: "thread.resolve" });
      assert.deepEqual(s.pending[0].command.args.picked, RESOLVE);
      // The user is handed back before the keyboard has read that they are.
      s.resolve(CloseReference, RESOLVE);
      s.shared(Keyboard, onThread());
      s.sent(KeyPresses, { _tag: "Pressed", to: RESOLVE, binding: null });
      s.send({ _tag: "Closed" }).emitted({ _tag: "RequestedClose" });
    },
    {},
    {},
    onThread().input,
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
      {},
      {},
      onThread().input,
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

test("Enter in an empty or blank search with nothing chosen presses no command", () =>
  story((s) => {
    s.resolve(HtmlCommand.Focus, { found: true });
    s.send({ _tag: "PressedCommand", id: null });
    assert.equal(s.pending.length, 0);
    s.send({ _tag: "Searched", query: "   " });
    s.send({ _tag: "PressedCommand", id: null });
    assert.equal(s.pending.length, 0);
    assert.equal(s.model.closing, false);
  }));

test("Enter in the search presses the first command the typed words match", () =>
  story((s) => {
    s.resolve(HtmlCommand.Focus, { found: true });
    s.send({ _tag: "Searched", query: "align" });
    s.send({ _tag: "PressedCommand", id: null }).expectExact(CloseReference);
    assert.deepEqual(s.pending[0].command.args.picked, ALIGN);
    s.resolve(CloseReference, null);
  }));

test("the quick shortcuts preference reads the catalog again where `?` was pressed", () =>
  story((s) => {
    s.resolve(HtmlCommand.Focus, { found: true });
    s.send({ _tag: "Stepped", step: -1 })
      .resolve(SayPlace, Component.noop)
      .resolve(HtmlCommand.ScrollIntoView, { found: true });
    assert.equal(s.model.selectedCommandId, "page.align");
    // With the printed keys off, Align is listed with no key of its own, and still the
    // one Enter presses.
    s.shared(QuickShortcuts, false);
    s.send({ _tag: "PressedCommand", id: null }).expectExact(CloseReference);
    assert.deepEqual(s.pending[0].command.args.picked, ALIGN);
    s.resolve(CloseReference, null);
    s.send({ _tag: "Closed" }).emitted({ _tag: "RequestedClose" });
  }));

test("the reference draws once it has read, the chosen command the results' one Tab stop", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(CommandReference, {
      opening: { ...opening(), captured: null },
    });
    s.shared(QuickShortcuts, true);
    s.shared(Keyboard, IN_REFERENCE);
    s.shared(FocusedCommand, null);
    assert.equal(s.all(Locator.attr("role", "listbox")).length, 0);
    s.expectExact(CaptureReference).resolve(CaptureReference, Component.noop);
    s.shared(Keyboard, { input: PAGE, reading: readKeys(PAGE, true) });
    s.props({ opening: opening() });
    const ids = ["page.next", "page.align"];
    s.resolve(HtmlCommand.Focus, { found: true });
    s.expectMount(KeepPlace({ key: 1 }));
    s.expectMount(WireSearch({ selected: null, shown: ids, caret: null }));
    const rows = () =>
      s
        .all(Locator.attr("role", "option"))
        // The row that says nothing matched names no command.
        .filter((/** @type {any} */ row) => row.attrs["data-lf-command"])
        .map((/** @type {any} */ row) => [
          row.attrs["data-lf-command"],
          row.attrs.tabindex ?? null,
        ]);
    const empty = () =>
      s.get(Locator.className("lf-rows-empty")).attrs.hidden === undefined;
    // A row the browser answers lists after the page's rows Leaf runs.
    assert.deepEqual(rows(), [
      ["page.next", "0"],
      ["page.align", "-1"],
      ["browser.caret", null],
    ]);
    assert.equal(empty(), false);
    // The chosen command takes the stop, and the search names it.
    const model = {
      standing: listed(PAGE),
      query: "",
      selectedCommandId: "page.align",
      notice: null,
      closing: false,
      picked: null,
    };
    s.given(model);
    s.expectMount(KeepPlace({ key: 1 }));
    s.expectMount(WireSearch({ selected: "page.align", shown: ids, caret: null }));
    assert.deepEqual(rows(), [
      ["page.next", "-1"],
      ["page.align", "0"],
      ["browser.caret", null],
    ]);
    // Words that filter it away give the stop to the first command shown.
    s.given({ ...model, query: "next" });
    s.expectMount(KeepPlace({ key: 1 }));
    s.expectMount(WireSearch({ selected: null, shown: ["page.next"], caret: null }));
    assert.deepEqual(rows(), [["page.next", "0"]]);
    // Words that show nothing say so.
    s.given({ ...model, query: "zzz" });
    s.expectMount(KeepPlace({ key: 1 }));
    s.expectMount(WireSearch({ selected: null, shown: [], caret: null }));
    assert.deepEqual(rows(), []);
    assert.equal(empty(), true);
  }).pipe(Effect.scoped, Effect.runSync));
