/* The leaf's menu shows beside a row the keys that run its command from where focus
   stands now, read as a field's end reads them (panel/menu-controller.ts,
   `menuControlRow`), so a row shows no key a press there wouldn't run, as none while a
   text box keeps the row's letter for its typing. */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { registerPageControl } from "/runtime/base/page-controls.js";
import { createStateAtom } from "/runtime/base/state-atom.js";
import { focusDestination } from "/runtime/dom/focus.js";
import { declareKeys } from "/runtime/dom/keyboard/outside-keys.js";
import { createMenuController } from "/runtime/panel/menu-controller.js";
import { hostKeyboard, settled } from "./keyboard-host.mjs";

const none = () => {};

test("a menu row shows only a key that runs its command from where focus stands", async (t) => {
  const originalHasFocus = document.hasFocus;
  document.hasFocus = () => true;
  window.dispatchEvent(new window.Event("focus"));
  t.after(() => {
    document.hasFocus = originalHasFocus;
    window.dispatchEvent(new window.Event("focus"));
  });
  await hostKeyboard(t);
  // Whether the command a row shows keys for runs, and whether the row is offered.
  const lends = createStateAtom(true);
  const offered = createStateAtom(true);
  const withdraw = declareKeys(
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
  const closed = { copyRefused: false, trail: [], openingId: null, query: "" };
  const panel = createStateAtom(closed);
  const menu = createMenuController({
    stateAtom: panel.atom,
    refuseCopy: none,
    getStatus: () => ({ summaryParts: [], adds: "", addsParts: [] }),
    observeFeedback: () => none,
    unseenErrors: () => false,
    open: none,
    putAwayThen: none,
    openRow: none,
    getHeldCurrentLocation: () => null,
    getLeaf: () => document.body,
    runPress: none,
    replaceErrorsRoute: none,
  });
  // The open menu's rows, as their seats hold them while it stands (`menuSeats`).
  let rows = [];
  const stop = documentRuntime.registry.subscribe(
    Atom.make((get) => menu.menuProps(get).rows),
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
    panel.dispose();
    input.remove();
  });
  const keys = () =>
    Object.fromEntries(
      rows.flatMap((row) =>
        row.key.startsWith("test:") ? [[row.key, row.shortcut]] : [],
      ),
    );

  // The menu opens once the keyboard's reading stands, so its seats hold the keys then.
  await settled();
  panel.set({ ...closed, trail: [{ view: "menu" }], openingId: 1 });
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
});
