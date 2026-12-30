/* The Leaf menu shows beside a row the keys that run its command from where focus
   stands now, read as a field's end reads them (panel/menu.ts,
   `controlRow`), so a row shows no key a press there wouldn't run, as none while a
   text box keeps the row's letter for its typing. */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { Atom, Layer } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { registerPageControl } from "/runtime/base/page-controls.js";
import { createStateAtom, readAtom } from "/runtime/base/state-atom.js";
import { focusDestination } from "/runtime/dom/focus.js";
import { keyReading } from "/runtime/dom/keyboard/shown-keys.js";
import { createMenu } from "/runtime/panel/menu.js";
import { UndoKeys, undoLayer } from "/runtime/records/undo.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { acts } from "./acts.mjs";
import { hostKeyboard, offerKeys, withFocusedWindow } from "./keyboard-host.mjs";
import { settled } from "./timing.mjs";
import { panelStore, standingPanel } from "./panel-fixtures.mjs";
import { servedState, servedThread } from "../served.mjs";

const none = () => {};

test("a menu row shows only a key that runs its command from where focus stands", async (t) => {
  withFocusedWindow(t);
  await hostKeyboard(t);
  // Whether the command a row shows keys for runs, and whether the row is offered.
  const lends = createStateAtom(true);
  const offered = createStateAtom(true);
  const withdraw = offerKeys(
    Atom.make((get) => [
      {
        scope: "page",
        stands: "page",
        title: null,
        rows: [
          { command: "test.menu.alpha", title: "alpha", keys: ["a"], does: "runs" },
          {
            command: "test.menu.lent",
            title: "lent",
            keys: ["l"],
            does: get(lends.atom) ? "runs" : "unavailable",
          },
          { command: "test.menu.own", title: "own", keys: ["Shift+o"], does: "runs" },
        ],
      },
    ]),
    none,
  );
  registerPageControl({
    key: "test:alpha",
    rank: 1,
    label: "Alpha",
    command: "test.menu.alpha",
    group: "page",
    offered: (get) => get(offered.atom),
  });
  registerPageControl({
    key: "test:borrows",
    rank: 2,
    label: "Borrows",
    command: "test.menu.own",
    keysOf: "test.menu.lent",
    group: "page",
  });
  await standingPanel();
  const panel = panelStore();
  const menu = createMenu(panel);
  // The open menu's rows, as their seats hold them while it stands (`seatsAtom`).
  let rows = [];
  const stop = documentRuntime.registry.subscribe(
    Atom.make((get) => menu.menu(get).rows),
    (value) => (rows = value),
    { immediate: true },
  );
  const input = document.createElement("input");
  document.body.append(input);
  t.after(() => {
    stop();
    withdraw();
    lends.dispose();
    offered.dispose();
    input.remove();
  });
  const keys = () =>
    Object.fromEntries(
      rows.flatMap((row) => (row.key.startsWith("test:") ? [[row.key, row.keys]] : [])),
    );

  // The menu opens once the keyboard's reading stands, so its seats hold the keys then.
  await settled();
  panel.pushRoute({ view: "menu" });
  await settled();
  assert.deepEqual(keys(), { "test:alpha": ["a"], "test:borrows": ["l"] });

  // Where the command a row shows keys for doesn't run, the row shows its own command's.
  lends.set(false);
  await settled();
  assert.deepEqual(keys()["test:borrows"], ["O"]);

  // A row the menu holds after it leaves offer runs on no key, so it shows none.
  offered.set(false);
  await settled();
  assert.equal(rows.find((row) => row.key === "test:alpha")?.disabled, true);
  assert.deepEqual(keys()["test:alpha"], []);
  offered.set(true);

  // A text box keeps every letter for its typing, so no row shows one while focus is in
  // it, and the rows show their keys again once focus leaves it.
  focusDestination(input, "move");
  await settled();
  assert.deepEqual(keys(), { "test:alpha": [], "test:borrows": [] });
  input.blur();
  await settled();
  assert.deepEqual(keys(), { "test:alpha": ["a"], "test:borrows": ["O"] });

  // Its search finds a row by its name, and ends with the press that hands its words to
  // the command reference.
  panel.setQuery("borr");
  await settled();
  assert.deepEqual(
    rows.map(({ key, press }) => [key, press?._tag]),
    [
      ["test:borrows", "PressedControl"],
      ["rule", undefined],
      ["find-commands", "PressedFindCommands"],
    ],
  );
  assert.equal(rows.at(-1)?.press?.query, "borr");

  // A group's own rows end with neither.
  const { rows: grouped } = menu.group("page", readAtom);
  assert.ok(grouped.some(({ key }) => key === "test:borrows"));
  assert.equal(
    grouped.some(({ key }) => key === "rule" || key === "find-commands"),
    false,
  );
});

test("the menu's Undo row hides its key while focus is in search and restores it when focus leaves", async (t) => {
  withFocusedWindow(t);
  const comment = {
    kind: "comment",
    author: "user",
    id: "c-menu-undo",
    seq: 1,
    attempt: "att-menu-undo",
    revision: 1,
    text: "Menu undo check.",
    ts: "2026-11-27T00:00:00Z",
  };
  applicationState.identify(1);
  applicationState.adopt(
    servedState({
      taken: 20,
      events: [comment],
      browser: {
        basis: { through_seq: 1 },
        views: {
          1: {
            basis: { through_seq: 1 },
            undo: [{ event: comment, newest: true }],
            thread: { threads: [servedThread([comment])] },
          },
        },
      },
    }),
  );
  await hostKeyboard(
    t,
    UndoKeys,
    undoLayer.pipe(Layer.provide(acts({ post: () => Promise.resolve({}) }))),
  );
  await standingPanel();
  const panel = panelStore();
  const menu = createMenu(panel);
  const search = document.createElement("input");
  search.type = "search";
  document.body.append(search);
  t.after(() => {
    search.remove();
    applicationState.adopt(
      servedState({
        taken: 21,
        browser: {
          basis: { through_seq: 1 },
          views: { 1: { basis: { through_seq: 1 } } },
        },
      }),
    );
  });

  await settled();
  panel.pushRoute({ view: "menu" });
  focusDestination(search, "move");
  await settled();

  const undoRow = () =>
    menu.menu(readAtom).rows.find((row) => row.key === "command:history.undo");
  assert.match(String(undoRow()?.label), /^Undo: commented/);
  assert.deepEqual(undoRow()?.keys, []);
  assert.equal(
    keyReading(readAtom).reading.commands.some(
      ({ at, keys }) => at.command === "history.undo" && keys.length > 0,
    ),
    false,
  );

  search.blur();
  await settled();
  assert.ok((undoRow()?.keys ?? []).length > 0);
});
