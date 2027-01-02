/* What each key does, what `?` lists and what Escape closes, read from the scopes owners
   report and where the user is (dom/keyboard/key-reading.js). */
import assert from "node:assert/strict";
import test from "node:test";
import { Scene } from "effect/ui/testing";
import { Component, HtmlCommand } from "/vendor/effect-ui.js";
import { QuickShortcuts } from "/runtime/dom/keyboard/bindings.js";
import { Keyboard } from "/runtime/dom/keyboard/shown-keys.js";
import { KeyScopeRows } from "/runtime/dom/keyboard/key-scopes.js";
import { readKeys, readScope } from "/runtime/dom/keyboard/key-reading.js";
import {
  CaptureReference,
  CommandReference,
  FocusedCommand,
  KeepPlace,
  WireSearch,
} from "/runtime/panel/page-keys/command-reference.js";
import { sceneTest } from "./effect-test.mjs";

const NOTHING = {
  types: false,
  names: false,
  steps: [],
  presses: [],
  expanded: null,
  rtl: false,
};
const TYPING = { ...NOTHING, types: true };
const BUTTON = { ...NOTHING, presses: ["Enter", " "] };
/** @param {string} command @param {string[]} keys @param {object} [facts] */
const row = (command, keys, facts = {}) => ({
  command,
  title: command,
  keys,
  does: "runs",
  ...facts,
});
/** @param {string} scope @param {any[]} rows @param {object} [facts] @returns {any} */
const around = (scope, rows, facts = {}) => ({
  scope,
  title: scope,
  stands: "around",
  rows,
  ...facts,
});
const page = (/** @type {any[]} */ ...rows) => ({
  ...around("page", rows),
  title: null,
  stands: "page",
});
/** Where the user is: on the first scope named, inside the rest.
 * @param {(string | null)[]} scopes @param {object} [control] */
const at = ([on, ...outer], control = NOTHING) => ({
  on: on ? [on] : [],
  control,
  around: outer.map((scope) =>
    scope === "modal" || scope === "popover" ? { layer: scope } : { scope },
  ),
});
/** @param {any} location @param {any[]} scopes @param {boolean} [quick] @returns {any} */
const read = (location, scopes, quick = true) => readKeys({ location, scopes }, quick);
/** @param {any} reading */
const runs = (reading) =>
  Object.fromEntries(
    reading.bindings.map((/** @type {any} */ { binding, to }) => [binding, to.command]),
  );

const thread = around("thread", [
  row("reply", ["Enter"], { itself: true }),
  row("resolve", ["r"]),
  row("reopen", ["Shift+r"], { does: "unavailable" }),
]);
const reply = around("reply", [row("leave", ["Escape"])]);
const panel = around("panel", [row("close", ["Escape"])], { stands: "open" });
const shared = page(
  row("walk", ["t"], { repeat: true }),
  row("refresh", ["r"]),
  row("redo", ["Shift+r"]),
  row("help", ["?"], { everywhere: true }),
);

test("a nearer scope's key is its own, even while its command is unavailable", () => {
  const reading = read(at(["thread", "panel"]), [shared, panel, thread]);
  assert.deepEqual(runs(reading), {
    Enter: "reply",
    r: "resolve",
    t: "walk",
    "?": "help",
    Escape: "close",
  });
  assert.deepEqual(
    reading.bindings.filter((/** @type {any} */ { repeat }) => repeat),
    [
      {
        binding: "t",
        repeat: true,
        native: false,
        last: false,
        to: { scope: "page", command: "walk" },
      },
    ],
  );
  // From inside the thread, Enter is whatever the user is on.
  assert.equal(
    runs(read(at([null, "thread", "panel"]), [shared, panel, thread])).Enter,
    undefined,
  );
});

test("what the focused control answers is withheld from every scope around it", () => {
  const typing = read(at([null, "reply", "panel"], TYPING), [shared, panel, reply]);
  assert.deepEqual(runs(typing), { Escape: "leave" });
  // A box's own scope keeps the keys it gives another use, such as Enter to send.
  const box = around("box", [row("send", ["Enter"])]);
  assert.deepEqual(runs(read(at(["box", "reply"], TYPING), [box, reply])), {
    Enter: "send",
    Escape: "leave",
  });
  const outer = around("list", [row("open", ["Enter"]), row("next", ["ArrowDown"])]);
  assert.deepEqual(runs(read(at([null, "list"], BUTTON), [outer])), {
    ArrowDown: "next",
  });
});

test("a box keeps its typing's chords, except one a scope on the box itself takes", () => {
  const undo = page(row("undo", ["Mod+z"]), row("walk", ["t"]));
  assert.deepEqual(runs(read(at([null], TYPING), [undo])), {});
  const reopened = around("box", [row("undo", ["Mod+z"])]);
  assert.deepEqual(runs(read(at(["box"], TYPING), [undo, reopened])), {
    "Mod+z": "undo",
  });
});

test("a box keeps what it types from the scope on the box itself", () => {
  const box = around("box", [
    row("too-long", ["1", "Alt+a"]),
    row("ask", ["?"]),
    row("save", ["Enter", "Mod+s"]),
  ]);
  const typing = read(at(["box"], TYPING), [box]);
  assert.deepEqual(runs(typing), { Enter: "save", "Mod+s": "save" });
  assert.deepEqual(
    typing.commands.map(({ at }) => at.command),
    ["save"],
  );
  assert.equal(runs(read(at(["box"]), [box]))["1"], "too-long");
});

test("past a modal only `?` answers, and past any layer Escape is the browser's", () => {
  const inside = around("menu", [row("pick", ["x"])]);
  assert.deepEqual(
    runs(read(at(["menu", "modal", "panel"]), [shared, panel, inside])),
    {
      x: "pick",
      "?": "help",
    },
  );
  assert.deepEqual(
    runs(read(at(["menu", "popover", "panel"]), [shared, panel, inside])),
    {
      x: "pick",
      t: "walk",
      r: "refresh",
      "Shift+r": "redo",
      "?": "help",
    },
  );
});

test("inside a modal, only what stands within it stands over the user", () => {
  const tooltip = { ...around("hint", [row("hide", ["Escape"])]), stands: "over" };
  const list = {
    ...around("reactions", [row("choose", ["1"]), row("cancel", ["Escape"])]),
    stands: "over",
    claims: "all",
  };
  const inside = around("menu", [row("pick", ["x"])]);
  const scopes = [shared, panel, inside, list, tooltip];
  /** @param {string[]} within */
  const inModal = (within) => ({
    on: ["menu"],
    control: NOTHING,
    around: [{ layer: "modal", within }, { scope: "panel" }],
  });
  // A list standing over the page beneath the modal takes nothing from inside it, and
  // Escape is the modal's own, which the browser takes.
  const beneath = read(inModal([]), scopes);
  assert.deepEqual(runs(beneath), { x: "pick", "?": "help" });
  assert.equal(beneath.closes, null);
  // A tooltip over one of the modal's controls still comes first.
  const held = read(inModal(["hint"]), scopes);
  assert.deepEqual(runs(held), { x: "pick", "?": "help", Escape: "hide" });
  // With no modal, the list stands over everything and claims its keys.
  assert.deepEqual(runs(read(at(["menu", "panel"]), scopes)), {
    1: "choose",
    "?": "help",
    Escape: "hide",
  });
});

test("Escape takes what stands over the user, then their own scopes, then what is open beside them", () => {
  const hint = { ...around("hint", [row("hide", ["Escape"])]), stands: "over" };
  const closes = (/** @type {any} */ location, /** @type {any[]} */ scopes) =>
    read(location, scopes).closes?.command ?? null;
  const preview = { ...around("preview", [row("away", ["Escape"])]), stands: "over" };
  const inReply = at([null, "reply", "panel"], TYPING);
  assert.equal(closes(inReply, [panel, reply, hint]), "hide");
  assert.equal(closes(inReply, [panel, reply]), "leave");
  // A preview, which opens by itself, waits for the user to leave the field.
  assert.equal(closes(inReply, [panel, reply, preview]), "leave");
  assert.equal(
    closes(at([null, "reply", "panel"], BUTTON), [panel, reply, preview]),
    "away",
  );
  // An unavailable step is passed, and one waiting for its input holds the rest.
  /** @param {string} does */
  const unready = (does) => around("reply", [row("leave", ["Escape"], { does })]);
  assert.equal(closes(inReply, [panel, unready("unavailable")]), "close");
  assert.equal(closes(inReply, [panel, unready("pending")]), null);
  // From the page, the panel standing open.
  assert.equal(closes(at([null]), [panel, shared]), "close");
  assert.equal(closes(at([null]), [{ ...panel, stands: "around" }, shared]), null);
});

test("a step the browser answers takes Escape from Leaf, and is listed where it does", () => {
  const dialog = around("dialog", [row("dismiss", ["Escape"], { does: "browser" })]);
  /** @param {any} location */
  const listed = (location) =>
    read(location, [panel, dialog]).commands.map(
      (/** @type {any} */ { at: { command }, keys, runs: can }) => [command, keys, can],
    );
  const inDialog = at([null, "dialog", "modal", "panel"]);
  assert.equal(read(inDialog, [panel, dialog]).closes, null);
  assert.deepEqual(listed(inDialog), [["dismiss", ["Escape"], false]]);
  // A nearer step Leaf runs closes first, and the browser's isn't listed for Escape.
  const inReply = at([null, "reply", "dialog", "modal", "panel"], TYPING);
  assert.equal(read(inReply, [panel, dialog, reply]).closes?.command, "leave");
  assert.deepEqual(
    read(inReply, [panel, dialog, reply]).commands.map(
      (/** @type {any} */ { at: { command } }) => command,
    ),
    ["leave"],
  );
});

test("the list is what works here, each command once, innermost scope first", () => {
  const goTo = page(
    row("go", ["g"]),
    row("go.threads", [], { through: { command: "go", binding: "Shift+t" } }),
    row("resolve", ["q"]),
    row("back", ["Mod+["], { does: "browser" }),
    row("quiet", ["z"], { listed: "never" }),
  );
  const listed = read(at(["thread", "panel"]), [goTo, panel, thread]).commands.map(
    (/** @type {any} */ { at: { command }, keys, through, runs: can }) => [
      command,
      keys.join(" ") || through.join(" "),
      can,
    ],
  );
  assert.deepEqual(listed, [
    ["reply", "Enter", true],
    ["resolve", "r", true],
    ["close", "Escape", true],
    ["go", "g", true],
    ["go.threads", "g Shift+t", true],
    ["back", "Mod+[", false],
  ]);
  // With printed keys off, their commands stay in the list without them.
  const quiet = read(at(["thread"]), [goTo, thread], false);
  assert.deepEqual(runs(quiet), { Enter: "reply" });
  assert.deepEqual(
    quiet.commands.map((/** @type {any} */ { at: { command } }) => command),
    ["reply", "resolve", "go", "go.threads", "back"],
  );
});

test("a row that can't be read loses its key and says what to change", () => {
  /** @param {any[]} rows */
  const refusal = (...rows) =>
    readScope(around("a scope", rows)).faults[0]?.replace("leaf: ", "");
  const copy = (/** @type {string[]} */ keys, facts = {}) => row("a.copy", keys, facts);
  assert.equal(
    refusal(copy(["x"]), row("a.cut", ["x"])),
    "a scope has two live meanings for x: a.copy; a.cut",
  );
  // One of them live is how a toggle's two commands share a key.
  assert.equal(
    refusal(copy(["x"]), row("a.cut", ["x"], { does: "unavailable" })),
    undefined,
  );
  assert.equal(refusal(copy(["x"]), copy(["y"])), "a scope declares a.copy twice");
  assert.equal(refusal(copy(["R"])), "a.copy binds R; write the canonical r");
  // A modifier the keyboard doesn't read would make the binding another key.
  assert.equal(refusal(copy(["Ctrl+k"])), "a.copy binds Ctrl+k; write the canonical k");
  assert.equal(
    refusal(row("copy", ["x"])),
    "a scope names copy, which is not a command id, such as panel.close",
  );
  // A name no key has would leave the command without a key that runs it.
  for (const name of ["Lft", "Space", "Shift+left", "Esc", "10", ""])
    assert.equal(
      refusal(copy([name])),
      `a.copy binds ${name}, which Leaf knows no key by; write what KeyboardEvent.key says, such as "ArrowLeft", or " " for the space bar`,
    );
  assert.equal(refusal(copy([" ", "Mod+PageUp", "F12", "MediaPlayPause"])), undefined);
  assert.equal(refusal(row("school-week.copy", ["x"])), undefined);
  // Rows drawn from data: each key that can be read runs the first row that has it.
  const { scope } = readScope(
    around("a scope", [
      row("a.one", ["1"]),
      row("a.one", ["2"]),
      row("a.ten", ["10", "t"]),
      row("a.tin", ["t"]),
    ]),
  );
  assert.deepEqual(
    scope.rows.map(({ command, keys }) => [command, keys]),
    [
      ["a.one", ["1"]],
      ["a.ten", ["t"]],
      ["a.tin", []],
    ],
  );
  assert.equal(
    refusal(copy(["x"], { last: true })),
    "a.copy is last for a key other than Escape",
  );
});

test("a keyOnly Escape step stays bound for the key and leaves close requests to the browser", () => {
  const listThread = around(
    "panel",
    [row("panel.view.close", ["Escape"], { keyOnly: true })],
    { stands: "open" },
  );
  const reading = read(at(["panel"]), [shared, listThread]);
  assert.equal(reading.closes, null);
  assert.equal(runs(reading).Escape, "panel.view.close");
});

test("Escape takes the places beside the user in one order, the page's last", () => {
  /** @param {string} scope @param {string} stands */
  const step = (scope, stands) => ({
    ...around(scope, [row(`${scope}.close`, ["Escape"])]),
    stands,
  });
  const closes = (/** @type {any[]} */ scopes) =>
    read(at([null]), scopes).closes?.command ?? null;
  const panel = step("panel", "open");
  const draw = step("draw-mode", "page");
  const selection = step("selection", "page");
  const foot = step("page", "page");
  assert.equal(closes([foot, draw, panel, selection]), "selection.close");
  assert.equal(closes([foot, draw, panel]), "panel.close");
  assert.equal(closes([foot, draw]), "draw-mode.close");
  assert.equal(closes([foot]), "page.close");
  // A surface the user is in closes before any place.
  const inPanel = read(at(["panel"]), [foot, selection, panel]).closes?.command;
  assert.equal(inPanel, "panel.close");
});

test("a mode keeps its keys from the page's while it can't run them", () => {
  const draw = {
    ...around("draw-mode", [row("draw.undo", ["z"], { does: "unavailable" })]),
    stands: "page",
  };
  const undo = page(row("history.undo", ["z"]));
  assert.deepEqual(runs(read(at([null]), [undo, draw])), {});
  assert.deepEqual(runs(read(at([null]), [undo])), { z: "history.undo" });
});

test("a scope that claims every key names what a printed key no row binds asks for", () => {
  const goTo = {
    ...around(
      "go-to",
      [row("go.threads", ["Shift+t"]), row("go.miss", [], { misses: true })],
      { claims: "all" },
    ),
    stands: "over",
  };
  const reading = read(at([null]), [goTo, shared]);
  assert.deepEqual(reading.misses, { scope: "go-to", command: "go.miss" });
  assert.equal(runs(reading).t, undefined);
  assert.equal(read(at([null]), [shared]).misses, null);
});

test("the innermost mode standing names its words and its way out with that row's title, in the order of places", () => {
  /** @param {string} place @param {string} says @param {any} [facts] @returns {any} */
  const mode = (place, says, facts = {}) => ({
    ...around(place, [row(`${place}.exit`, ["Escape"], facts)]),
    stands: place === "go-to" ? "over" : "page",
    mode: { says, exit: `${place}.exit` },
  });
  const draw = mode("draw-mode", "Draw");
  const goTo = mode("go-to", "Go to", { does: "unavailable" });
  assert.deepEqual(read(at([null]), [draw, goTo, shared]).mode, {
    says: "Go to",
    exit: { scope: "go-to", command: "go-to.exit" },
    title: "go-to.exit",
    runs: false,
  });
  assert.equal(read(at([null]), [draw]).mode?.says, "Draw");
  assert.equal(read(at([null]), [shared]).mode, null);
  assert.match(
    String(readScope({ ...draw, mode: { says: "Draw", exit: "draw.leave" } }).faults),
    /no row for/,
  );
});

test("the page's controls list the rows a finger reaches, the nearer first, once each", () => {
  const near = around("near", [
    row("a.draw", ["w"], { touch: { words: "Draw on the page" } }),
    row("a.undo", ["z"], {
      touch: { words: "Undo", retains: true },
      does: "unavailable",
    }),
  ]);
  const far = page(
    row("a.draw", ["Shift+w"], { touch: { words: "Draw" } }),
    row("a.back", ["Mod+["], {
      touch: { words: "Back" },
      does: "browser",
    }),
    row("a.walk", ["t"]),
  );
  assert.deepEqual(read(at(["near"]), [far, near]).touch, [
    {
      at: { scope: "near", command: "a.draw" },
      words: "Draw on the page",
      retains: false,
      stays: false,
      runs: true,
    },
    {
      at: { scope: "near", command: "a.undo" },
      words: "Undo",
      retains: true,
      stays: false,
      runs: false,
    },
  ]);
});

test("nested scopes assign each key where its press lands and drop masked browser rows and composite labels", () => {
  const outer = around(
    "outer",
    [
      row("test.outer", ["x", "y"]),
      row("test.outer.note", ["z"], { does: "browser" }),
      row("test.shared", ["F8"]),
    ],
    { title: "In the outer box" },
  );
  const inner = around(
    "inner",
    [
      row("test.inner", ["x", "z"]),
      row("test.shared", ["F9"], { does: "unavailable" }),
    ],
    { title: "In the outer box" },
  );
  const reading = read(at(["inner", "outer"]), [outer, inner]);
  assert.deepEqual(runs(reading), {
    x: "test.inner",
    y: "test.outer",
    z: "test.inner",
    F8: "test.shared",
  });
  assert.deepEqual(
    reading.commands.map(
      (/** @type {any} */ { at: { scope, command }, keys, section }) => [
        scope,
        command,
        keys,
        section,
      ],
    ),
    [
      ["inner", "test.inner", ["x", "z"], "In the outer box"],
      ["outer", "test.outer", ["y"], "In the outer box"],
      ["outer", "test.shared", ["F8"], "In the outer box"],
    ],
  );

  // Masking one key of a composite label drops the label and leaves only the live key.
  const arrowsOuter = around("arrows-outer", [
    row("test.arrows", ["ArrowLeft", "ArrowRight"], {
      label: "← →",
      does: "browser",
    }),
    row("test.seven", ["F7"]),
    row("test.eight", ["F8"], { does: "unavailable" }),
  ]);
  const arrowsInner = around("arrows-inner", [row("test.left", ["ArrowLeft"])]);
  const arrows = read(at(["arrows-inner", "arrows-outer"]), [arrowsOuter, arrowsInner]);
  assert.deepEqual(
    arrows.commands.map((/** @type {any} */ { at: { command }, keys, label }) => [
      command,
      keys,
      label,
    ]),
    [
      ["test.left", ["ArrowLeft"], null],
      ["test.arrows", ["ArrowRight"], null],
      ["test.seven", ["F7"], null],
    ],
  );

  // A composite label also drops when quick shortcuts turn off one of the keys it names.
  const labeled = around("labeled", [
    row("test.labeled", ["z", "F9"], { label: "z / F9" }),
  ]);
  assert.deepEqual(
    read(at(["labeled"]), [labeled], true).commands.map(
      (/** @type {any} */ { keys, label }) => [keys, label],
    ),
    [[["z", "F9"], "z / F9"]],
  );
  assert.deepEqual(
    read(at(["labeled"]), [labeled], false).commands.map(
      (/** @type {any} */ { keys, label }) => [keys, label],
    ),
    [[["F9"], null]],
  );
});

test("masked same-id commands show no outer key, typing strips door keys, and ? follows typing and quick shortcuts", () => {
  // Inner declares test.press with no key while outer declares it on F8: F8 runs outer,
  // and the listed row belongs to inner with no keycap.
  const outerPress = around("outer-press", [row("test.press", ["F8"])]);
  const innerPress = around("inner-press", [row("test.press", [])]);
  const pressReading = read(at(["inner-press", "outer-press"]), [
    outerPress,
    innerPress,
  ]);
  assert.deepEqual(
    pressReading.bindings.map((/** @type {any} */ { binding, to }) => [
      binding,
      to.scope,
      to.command,
    ]),
    [["F8", "outer-press", "test.press"]],
  );
  assert.deepEqual(
    pressReading.commands.map((/** @type {any} */ { at: { scope, command }, keys }) => [
      scope,
      command,
      keys,
    ]),
    [["inner-press", "test.press", []]],
  );

  // While typing, Go-to door `g` is withheld, so destinations list without `g`.
  const goTo = page(
    row("navigation.go-to.open", ["g"]),
    row("navigation.page-map", [], {
      through: { command: "navigation.go-to.open", binding: "Shift+p" },
    }),
    row("navigation.panel.threads", [], {
      through: { command: "navigation.go-to.open", binding: "Shift+t" },
    }),
  );
  assert.deepEqual(
    read(at([null], TYPING), [goTo]).commands.map(
      (/** @type {any} */ { at: { command }, through }) => [command, through],
    ),
    [
      ["navigation.page-map", []],
      ["navigation.panel.threads", []],
    ],
  );

  // Inside the command reference, read the real `REFERENCE_SCOPE` mounted by
  // `CommandReference` so a binding change on it fails this test: `?` types in search,
  // does nothing on a row or checkbox when quick shortcuts are off, and jumps to search
  // on a row when quick shortcuts are on.
  let referenceScope = null;
  const emptyPlace = { location: at([null]), scopes: [] };
  const emptyKeyboard = { input: emptyPlace, reading: readKeys(emptyPlace, true) };
  sceneTest(
    CommandReference,
    {
      opening: {
        key: 1,
        query: "",
        ended: false,
        caret: null,
        notice: null,
        captured: null,
      },
    },
    (s) => {
      s.shared(QuickShortcuts, true);
      s.shared(Keyboard, emptyKeyboard);
      s.shared(FocusedCommand, null);
      s.expectExact(CaptureReference).resolve(CaptureReference, Component.noop);
      s.props({
        opening: {
          key: 1,
          query: "",
          ended: false,
          caret: null,
          notice: null,
          captured: { ringed: false, place: null, close: false },
        },
      });
      s.resolve(HtmlCommand.Focus, { found: true });
      s.expectMount(KeepPlace);
      s.expectMount(WireSearch);
      referenceScope = Scene.children(s.view, KeyScopeRows).find(
        (child) => child.key === "keys",
      )?.props.scope;
    },
  );
  assert.ok(referenceScope, "CommandReference must mount its key scope");
  const CHECKBOX = {
    types: false,
    names: false,
    steps: [],
    presses: [" "],
    expanded: null,
    rtl: false,
  };
  assert.equal(
    runs(read(at([null, "command-reference"], TYPING), [referenceScope], true))["?"],
    undefined,
  );
  assert.equal(
    runs(read(at([null, "command-reference"], BUTTON), [referenceScope], false))["?"],
    undefined,
  );
  assert.equal(
    runs(read(at([null, "command-reference"], CHECKBOX), [referenceScope], false))["?"],
    undefined,
  );
  assert.equal(
    runs(read(at([null, "command-reference"], BUTTON), [referenceScope], true))["?"],
    "command.reference.search",
  );
});

test("at the page's place, titled scopes list before the untitled page scope, and Leaf rows before browser rows", () => {
  // Put the untitled page scope BEFORE the titled scope at the page's place so stable
  // sorting alone would put untitled first if `listingRank` omitted the title rank.
  const untitledPage = {
    scope: "page",
    title: null,
    stands: "page",
    rows: [row("page.browser", ["F7"], { does: "browser" }), row("page.run", ["F2"])],
  };
  const titledPage = {
    scope: "page",
    title: "On this card",
    stands: "page",
    rows: [row("card.browser", ["F8"], { does: "browser" }), row("card.run", ["F3"])],
  };
  const focusedAround = around("focused", [row("focused.run", ["F4"])], {
    title: "In the box",
  });
  const reading = read(at(["focused"]), [untitledPage, titledPage, focusedAround]);
  assert.deepEqual(
    reading.commands.map((/** @type {any} */ { at: { command } }) => command),
    ["focused.run", "card.run", "card.browser", "page.run", "page.browser"],
  );
});
