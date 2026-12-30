/* What the command reference does with what the user does in it
   (panel/page-keys/command-reference.js): an opening reads where the user stands, takes
   what the keyboard lists there, then starts on its words, the search narrows the
   catalog it read, ↑ and ↓ choose among the commands it shows, and a press closes it and
   runs a command from where the user stood. What the catalog holds, and what a picked command does, are a browser's to
   show (tests/e2e/browser/navigation/command-reference.spec.ts). */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator, Story } from "effect/ui/testing";
import { HtmlScene } from "effect/ui/html/testing";
import { Component, Effect, HtmlCommand } from "/vendor/effect-ui.js";
import { QuickShortcuts } from "/runtime/dom/keyboard/bindings.js";
import { Keyboard } from "/runtime/dom/keyboard/shown-keys.js";
import { AskKey } from "/runtime/dom/keyboard/key-scopes.js";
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
import { sceneTest } from "./effect-test.mjs";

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
  captured: {
    ringed: false,
    place: null,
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
        steppedCommandId: null,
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
    assert.equal(s.model.steppedCommandId, "page.next");
    // Each step has the panel say where the command it chose stands among the ones the
    // search shows (`SayPlace`), and from the search focus stays there.
    s.expectExact(SayPlace.make({ chosen: "page.next" })).resolve(
      SayPlace,
      Component.noop,
    );
    // From a command, ↓ skips what the reference can't run and moves the user on, and on
    // the last it comes round to the first.
    for (const [from, to] of [
      ["page.next", "page.align"],
      ["page.align", "page.next"],
    ]) {
      s.shared(FocusedCommand, from).send({ _tag: "Stepped", step: 1 });
      assert.equal(s.model.steppedCommandId, to);
      s.expectExact(SayPlace.make({ chosen: to }), HtmlCommand.Focus)
        .resolve(SayPlace, Component.noop)
        .resolve(HtmlCommand.Focus, { found: true });
    }
  }));

test("typing takes back the choice ↓ made", () =>
  story((s) => {
    s.resolve(HtmlCommand.Focus, { found: true });
    s.send({ _tag: "Stepped", step: 1 }).resolve(SayPlace, Component.noop);
    s.send({ _tag: "Searched", query: "next" });
    assert.equal(s.model.steppedCommandId, null);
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
    assert.deepEqual(s.pending[0].command.args, { key: 1, picked: ALIGN });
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
    assert.deepEqual(s.pending[0].command.args, { key: 1, picked: null });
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
      s.expectExact(AskKey.make({ to: RESOLVE, binding: null })).resolve(
        AskKey,
        Component.noop,
      );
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
    s.send({ _tag: "Stepped", step: -1 }).resolve(SayPlace, Component.noop);
    assert.equal(s.model.steppedCommandId, "page.align");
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
      steppedCommandId: "page.align",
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
    // Words that filter it away choose the first command shown.
    s.given({ ...model, query: "next" });
    s.expectMount(KeepPlace({ key: 1 }));
    s.expectMount(
      WireSearch({ selected: "page.next", shown: ["page.next"], caret: null }),
    );
    assert.deepEqual(rows(), [["page.next", "0"]]);
    // Words that show nothing say so.
    s.given({ ...model, query: "zzz" });
    s.expectMount(KeepPlace({ key: 1 }));
    s.expectMount(WireSearch({ selected: null, shown: [], caret: null }));
    assert.deepEqual(rows(), []);
    assert.equal(empty(), true);
  }).pipe(Effect.scoped, Effect.runSync));

/** Open an `HtmlScene` on `CommandReference` at `place`, with `facts` on the opening.
 * @param {any} place @param {(s: any) => void} body @param {object} [facts] */
const openScene = (place, body, facts = {}) =>
  sceneTest(
    CommandReference,
    { opening: { ...opening(facts), captured: null } },
    (s) => {
      s.shared(QuickShortcuts, true);
      s.shared(Keyboard, IN_REFERENCE);
      s.shared(FocusedCommand, null);
      s.expectExact(CaptureReference).resolve(CaptureReference, Component.noop);
      s.shared(Keyboard, { input: place, reading: readKeys(place, true) });
      s.props({ opening: opening(facts) });
      s.resolve(HtmlCommand.Focus, { found: true });
      s.expectMount(KeepPlace);
      s.expectMount(WireSearch);
      s.shared(Keyboard, IN_REFERENCE);
      s.expectMount(KeepPlace);
      s.expectMount(WireSearch);
      body(s);
    },
  );

const ackMounts = (/** @type {any} */ s) => {
  s.expectMount(KeepPlace);
  s.expectMount(WireSearch);
};

/** Text inside every `kbd` under option `command`. @param {any} s @param {string} command */
const keycaps = (s, command) => {
  const row = s
    .all(Locator.attr("data-lf-command", command))
    .find((/** @type {any} */ node) => node.attrs.role === "option");
  if (!row) return null;
  return Locator.all(row, Locator.tag("kbd")).map((/** @type {any} */ kbd) =>
    Locator.textOf(kbd).trim(),
  );
};

const plainKey = (/** @type {string} */ key, extra = {}) => ({
  key,
  repeat: false,
  ctrlKey: false,
  altKey: false,
  metaKey: false,
  shiftKey: false,
  ...extra,
});

test("sections list innermost scope first, Escape last on the page, and quick shortcuts toggle only quick keycaps", () => {
  const rich = {
    location: {
      on: ["options"],
      control: NOWHERE,
      around: [{ scope: "heading" }],
    },
    scopes: [
      {
        scope: "page",
        title: null,
        stands: /** @type {const} */ ("page"),
        rows: [
          {
            command: "navigation.release",
            title: "Let go",
            keys: ["Escape"],
            does: "runs",
          },
          {
            command: "thread.next",
            title: "Next thread",
            keys: ["t"],
            does: "runs",
          },
          {
            command: "aim.comment",
            title: "Comment on passage",
            keys: [],
            label: "⌥ click",
            does: "browser",
          },
          {
            command: "browser.caret",
            title: "Caret browsing",
            keys: ["F7"],
            does: "browser",
          },
        ],
      },
      {
        scope: "heading",
        title: "On a section heading",
        stands: /** @type {const} */ ("around"),
        rows: [
          {
            command: "test.labelled",
            title: "Labelled act",
            keys: ["z", "F9"],
            label: "z / F9",
            does: "runs",
          },
        ],
      },
      {
        scope: "options",
        title: "In the options",
        stands: /** @type {const} */ ("around"),
        rows: [
          {
            command: "option.choose-two",
            title: "Token",
            keys: ["2"],
            does: "runs",
          },
        ],
      },
    ],
  };
  openScene(rich, (s) => {
    const headings = () =>
      s.all(Locator.tag("h3")).map((/** @type {any} */ node) => Locator.textOf(node));
    const orderedIds = () =>
      s
        .all(Locator.attr("role", "option"))
        .map((/** @type {any} */ row) => row.attrs["data-lf-command"])
        .filter(Boolean);

    assert.deepEqual(headings(), [
      "In the options",
      "On a section heading",
      "On this page",
    ]);
    // Within "On this page", runnable commands come before browser rows and Escape is last.
    const ids = orderedIds();
    const onPage = ids.slice(ids.indexOf("thread.next"));
    assert.deepEqual(onPage, [
      "thread.next",
      "aim.comment",
      "browser.caret",
      "navigation.release",
    ]);
    assert.deepEqual(keycaps(s, "option.choose-two"), ["2"]);
    assert.deepEqual(keycaps(s, "test.labelled"), ["z / F9"]);
    assert.deepEqual(keycaps(s, "aim.comment"), ["⌥ click"]);

    // Turning quick shortcuts off keeps headings and keyless labels, strips quick keys,
    // and drops composite labels whose quick key is off.
    s.shared(QuickShortcuts, false);
    ackMounts(s);
    assert.deepEqual(headings(), [
      "In the options",
      "On a section heading",
      "On this page",
    ]);
    assert.deepEqual(keycaps(s, "option.choose-two"), []);
    assert.deepEqual(keycaps(s, "test.labelled"), ["F9"]);
    assert.deepEqual(keycaps(s, "aim.comment"), ["⌥ click"]);

    s.shared(QuickShortcuts, true);
    ackMounts(s);
    assert.deepEqual(keycaps(s, "option.choose-two"), ["2"]);
    assert.deepEqual(keycaps(s, "test.labelled"), ["z / F9"]);
  });
});

test("same-title nested scopes merge under one heading, and masked-key rows render no keycap yet run inner", () => {
  const nested = {
    location: { on: ["inner"], control: NOWHERE, around: [{ scope: "outer" }] },
    scopes: [
      {
        scope: "outer",
        title: "In the outer box",
        stands: /** @type {const} */ ("around"),
        rows: [
          { command: "test.outer", title: "Run outer", keys: ["x", "y"], does: "runs" },
          {
            command: "test.outer.note",
            title: "Outer note",
            keys: ["z"],
            does: "browser",
          },
          { command: "test.shared", title: "Run shared", keys: ["F8"], does: "runs" },
          { command: "test.press", title: "Press it", keys: ["F8"], does: "runs" },
        ],
      },
      {
        scope: "inner",
        title: "In the outer box",
        stands: /** @type {const} */ ("around"),
        rows: [
          { command: "test.inner", title: "Run inner", keys: ["x", "z"], does: "runs" },
          {
            command: "test.shared",
            title: "Run shared",
            keys: ["F9"],
            does: "unavailable",
          },
          { command: "test.press", title: "Press it", keys: [], does: "runs" },
        ],
      },
    ],
  };
  openScene(nested, (s) => {
    assert.deepEqual(
      s.all(Locator.tag("h3")).map((/** @type {any} */ node) => Locator.textOf(node)),
      ["In the outer box"],
    );
    assert.deepEqual(keycaps(s, "test.inner"), ["x", "z"]);
    assert.deepEqual(keycaps(s, "test.outer"), ["y"]);
    assert.deepEqual(keycaps(s, "test.shared"), ["F8"]);
    assert.equal(keycaps(s, "test.outer.note"), null);
    assert.deepEqual(keycaps(s, "test.press"), []);

    // Masking one key of a composite browser label renders only the surviving keycap.
    const maskedArrows = {
      location: {
        on: ["arrows-inner"],
        control: NOWHERE,
        around: [{ scope: "arrows-outer" }],
      },
      scopes: [
        {
          scope: "arrows-outer",
          title: "Outer box",
          stands: /** @type {const} */ ("around"),
          rows: [
            {
              command: "test.arrows",
              title: "Move along",
              keys: ["ArrowLeft", "ArrowRight"],
              label: "← →",
              does: "browser",
            },
          ],
        },
        {
          scope: "arrows-inner",
          title: "Inner control",
          stands: /** @type {const} */ ("around"),
          rows: [
            {
              command: "test.left",
              title: "Inner left",
              keys: ["ArrowLeft"],
              does: "runs",
            },
          ],
        },
      ],
    };
    openScene(maskedArrows, (arrowScene) => {
      assert.deepEqual(keycaps(arrowScene, "test.arrows"), ["→"]);
    });

    // Clicking the masked-key row picks inner's address, not outer's.
    s.click(Locator.attr("data-lf-command", "test.press")).keepPending(CloseReference);
    ackMounts(s);
    assert.deepEqual(s.pending[0].command.args.picked, {
      scope: "inner",
      command: "test.press",
    });
    s.resolve(CloseReference, { scope: "inner", command: "test.press" });
    ackMounts(s);
    s.shared(Keyboard, { input: nested, reading: readKeys(nested, true) });
    ackMounts(s);
    s.expectExact(
      AskKey.make({
        to: { scope: "inner", command: "test.press" },
        binding: null,
      }),
    ).resolve(AskKey, Component.noop);
    ackMounts(s);
  });
});

test("? returns focus to search keeping query, meta updates on search/step/quick toggle, and repeated Enter runs nothing", () => {
  // ? on a command focuses search without clearing typed words.
  story((s) => {
    s.resolve(HtmlCommand.Focus, { found: true });
    s.send({ _tag: "Searched", query: "page" });
    s.send({ _tag: "FocusedSearch" })
      .expectExact(HtmlCommand.Focus)
      .resolve(HtmlCommand.Focus, { found: true });
    assert.equal(s.model.query, "page");
  });

  openScene(PAGE, (s) => {
    const meta = () =>
      Locator.textOf(s.get(Locator.className("lf-command-reference-meta")));
    const search = Locator.attr("role", "combobox");

    // Typing updates the match count; ArrowDown shows the chosen command's description
    // and key; turning quick shortcuts off drops the quick-key match back to a count.
    s.type(search, "a align");
    ackMounts(s);
    assert.equal(meta(), "1 of 3");
    s.fire(search, "keydown", plainKey("ArrowDown")).resolve(SayPlace, Component.noop);
    ackMounts(s);
    assert.equal(meta(), "Align the page · a");
    s.shared(QuickShortcuts, false);
    ackMounts(s);
    assert.equal(meta(), "0 of 3");
    s.shared(QuickShortcuts, true);
    ackMounts(s);

    // Non-matching query ignores Enter; matching query ignores repeated Enter and runs fresh Enter.
    s.type(search, "align!");
    ackMounts(s);
    assert.equal(s.get(Locator.className("lf-rows-empty")).attrs.hidden, undefined);
    s.fire(search, "keydown", plainKey("Enter")).expectIgnored();
    assert.equal(s.pending.length, 0);

    s.type(search, "align");
    ackMounts(s);
    s.fire(search, "keydown", plainKey("Enter", { repeat: true })).expectIgnored();
    assert.equal(s.pending.length, 0);
    s.fire(search, "keydown", plainKey("Enter")).expectExact(CloseReference);
    ackMounts(s);
    assert.deepEqual(s.pending[0].command.args.picked, ALIGN);
    s.resolve(CloseReference, null);
    ackMounts(s);
  });
});

test("typed binding prefixes rank first in the case typed, and arrows wrap around from search", () => {
  const goToPage = {
    location: { on: [], control: NOWHERE, around: [] },
    scopes: [
      {
        scope: "page",
        title: null,
        stands: /** @type {const} */ ("page"),
        rows: [
          {
            command: "navigation.go-to.open",
            title: "Go to",
            keys: ["g"],
            does: "runs",
          },
          {
            command: "page.guide",
            title: "Read g guide",
            keys: ["F2"],
            does: "runs",
          },
          {
            command: "navigation.panel.tasks",
            title: "Tasks",
            keys: [],
            through: { command: "navigation.go-to.open", binding: "t" },
            does: "runs",
          },
          {
            command: "navigation.panel.threads",
            title: "Threads",
            keys: [],
            through: { command: "navigation.go-to.open", binding: "Shift+t" },
            does: "runs",
          },
        ],
      },
    ],
  };
  openScene(goToPage, (s) => {
    const search = Locator.attr("role", "combobox");
    const shownIds = () =>
      s
        .all(Locator.attr("role", "option"))
        .map((/** @type {any} */ row) => row.attrs["data-lf-command"])
        .filter(Boolean);

    // ArrowUp from search wraps to last command, ArrowDown wraps back to first.
    s.fire(search, "keydown", plainKey("ArrowUp"))
      .expectExact(SayPlace.make({ chosen: "navigation.panel.threads" }))
      .resolve(SayPlace, Component.noop);
    ackMounts(s);
    assert.equal(
      s.get(Locator.attr("aria-selected", "true")).attrs["data-lf-command"],
      "navigation.panel.threads",
    );
    s.fire(search, "keydown", plainKey("ArrowDown"))
      .expectExact(SayPlace.make({ chosen: "navigation.go-to.open" }))
      .resolve(SayPlace, Component.noop);
    ackMounts(s);
    assert.equal(
      s.get(Locator.attr("aria-selected", "true")).attrs["data-lf-command"],
      "navigation.go-to.open",
    );

    // `g ` leads with commands whose displayed shortcut starts with `g `.
    s.type(search, "g ");
    ackMounts(s);
    assert.deepEqual(shownIds().slice(0, 2), [
      "navigation.panel.tasks",
      "navigation.panel.threads",
    ]);

    // `g T` ranks exact-case `g T` ahead of folded `g t`.
    s.type(search, "g T");
    ackMounts(s);
    assert.equal(shownIds()[0], "navigation.panel.threads");
  });
});

test("revalidation rejects an outer scope sharing the same command id, and accepts a republished same address", () => {
  const actInput = (includeInner) => {
    const scopes = [
      {
        scope: "outer",
        title: "In the box",
        stands: /** @type {const} */ ("around"),
        rows: [
          { command: "test.act", title: "Run outer act", keys: ["F7"], does: "runs" },
        ],
      },
      ...(includeInner
        ? [
            {
              scope: "inner",
              of: "btn-1",
              title: "On the control",
              stands: /** @type {const} */ ("around"),
              rows: [
                {
                  command: "test.act",
                  title: "Run inner act",
                  keys: ["F7"],
                  does: "runs",
                },
              ],
            },
          ]
        : []),
    ];
    const input = {
      location: {
        on: includeInner ? ["inner"] : [],
        control: NOWHERE,
        around: [{ scope: "outer" }],
      },
      scopes,
    };
    return { input, reading: readKeys(input, true) };
  };

  // When inner disappears leaving only outer's `test.act`, picking inner's `test.act`
  // must NOT fall back to outer; it reopens the reference instead.
  story(
    (s) => {
      s.resolve(HtmlCommand.Focus, { found: true });
      s.send({ _tag: "PressedCommand", id: "test.act" });
      const picked = { scope: "inner", of: "btn-1", command: "test.act" };
      assert.deepEqual(s.pending[0].command.args.picked, picked);
      s.resolve(CloseReference, picked);
      s.shared(Keyboard, actInput(false));
      s.send({ _tag: "Closed" }).expectExact(ReopenReference);
      s.resolve(ReopenReference, Component.noop);
    },
    {},
    {},
    actInput(true).input,
  );

  // When inner republishes a fresh declaration with the same address, it runs.
  story(
    (s) => {
      s.resolve(HtmlCommand.Focus, { found: true });
      s.send({ _tag: "PressedCommand", id: "test.act" });
      const picked = { scope: "inner", of: "btn-1", command: "test.act" };
      s.resolve(CloseReference, picked);
      s.shared(Keyboard, actInput(true));
      s.expectExact(AskKey.make({ to: picked, binding: null })).resolve(
        AskKey,
        Component.noop,
      );
      s.send({ _tag: "Closed" }).emitted({ _tag: "RequestedClose" });
    },
    {},
    {},
    actInput(true).input,
  );

  // Reopening after an unavailable pick displays the notice and only the newly live command.
  const swapped = {
    location: { on: ["changing"], control: NOWHERE, around: [] },
    scopes: [
      {
        scope: "changing",
        title: "Changing commands",
        stands: /** @type {const} */ ("around"),
        rows: [
          {
            command: "test.changing.first",
            title: "Run the first changing command",
            keys: ["F8"],
            does: "unavailable",
          },
          {
            command: "test.changing.second",
            title: "Run the second changing command",
            keys: ["F8"],
            does: "runs",
          },
        ],
      },
    ],
  };
  openScene(
    swapped,
    (s) => {
      assert.equal(
        Locator.textOf(s.get(Locator.className("lf-command-reference-meta"))),
        "That command is no longer available",
      );
      assert.equal(keycaps(s, "test.changing.first"), null);
      assert.deepEqual(keycaps(s, "test.changing.second"), ["F8"]);
    },
    { notice: "That command is no longer available" },
  );
});
