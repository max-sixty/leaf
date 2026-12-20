/* What a letter does while the Go-to sequence is armed (go-to-sequence.js), through the
   keyboard the document's root hosts. Armed, the sequence claims every key, so a letter
   no row of it binds, such as one a scene refresh retired, reports a miss and never falls
   through to the page command it names when the sequence rests. The hint session's own
   handling of the letter is hint-session.test.mjs's. */

import assert from "node:assert/strict";
import { after, test } from "node:test";

import {
  GoToKeys,
  GoToSequence,
  createGoToSequence,
  goToLayer,
} from "/runtime/panel/page-keys/go-to-sequence.js";
import { Atom, Equal, Layer } from "/vendor/effect-ui.js";
import { provideDocumentLayer } from "/runtime/base/document-context.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { handKey } from "/runtime/base/field-keys.js";
import { declareKeys } from "/runtime/dom/keyboard/outside-keys.js";
import { sayRan } from "/runtime/dom/keyboard/key-scopes.js";
import { keyReading } from "/runtime/dom/keyboard/shown-keys.js";
import { GO_TO_OPEN } from "/runtime/dom/keyboard/key-reading.js";
import {
  Notifications,
  gestureAtom,
  noticeReadingAtom,
} from "/runtime/transport/notifications.js";
import { wordsText } from "/runtime/base/voice.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { createStateAtom, readAtom } from "/runtime/base/state-atom.js";
import { hostKeyboard, settled } from "./keyboard-host.mjs";

after(
  provideDocumentLayer(
    document,
    Layer.merge(
      Notifications.layer(() => false),
      documentRuntime.layer,
    ),
  ),
);
applicationState.setPhase("ready");

const goTo = createGoToSequence({
  heldByMode: () => false,
  openPageMap: () => {},
  marginEntries: null,
  commentBox: () => null,
});
// The keyboard, with Go-to's keys as the chrome draws them, which press the sequence.
await hostKeyboard(
  { after },
  GoToKeys,
  goToLayer.pipe(
    Layer.provide(Layer.succeed(GoToSequence, goTo)),
    Layer.provide(Notifications.layer(() => false)),
    Layer.provide(documentRuntime.layer),
  ),
);

// The page's own rows: `e` reacts, as reactions open on a page, and `/` searches, which a
// visible control names as its command, so the control wears `/` while Go-to stands.
const ran = /** @type {string[]} */ ([]);
declareKeys(
  Atom.make(() => [
    {
      scope: "page",
      stands: "page",
      title: null,
      rows: [
        { command: "reaction.open", title: "react", keys: ["e"], does: "runs" },
        { command: "page.search.open", title: "search", keys: ["/"], does: "runs" },
      ],
    },
  ]).pipe(Atom.withEquality(Equal.equals)),
  ({ command }) => void ran.push(command),
);
const searchControl = document.createElement("button");
searchControl.type = "button";
searchControl.textContent = "Search";
searchControl.setAttribute("data-lf-command", "page.search.open");
const searchRect = new DOMRect(10, 10, 80, 24);
searchControl.getBoundingClientRect = () => searchRect;
searchControl.getClientRects = () => /** @type {any} */ ([searchRect]);
searchControl.checkVisibility = () => true;
let searched = 0;
searchControl.addEventListener("click", () => {
  searched += 1;
});

// The page's destinations, each a row its owner reports naming Go-to its door: one that
// waits for the saved reading, as `g V` does for Versions, one that can't run now, as
// `g i` with no draft, and one that runs, as `g H` hides the annotations.
const versionsReady = createStateAtom(true);
declareKeys(
  Atom.make((get) => [
    {
      scope: "page",
      stands: "page",
      title: null,
      rows: [
        {
          command: "writing.resume",
          title: "resume writing",
          keys: [],
          through: { command: GO_TO_OPEN, binding: "i" },
          does: "unavailable",
        },
        {
          command: "version.open",
          title: "versions",
          keys: [],
          through: { command: GO_TO_OPEN, binding: "Shift+v" },
          does: get(versionsReady.atom) ? "unavailable" : "pending",
        },
        {
          command: "annotations.toggle",
          title: "hide annotations",
          keys: [],
          through: { command: GO_TO_OPEN, binding: "Shift+h" },
          does: "runs",
        },
      ],
    },
  ]).pipe(Atom.withEquality(Equal.equals)),
  // An owner runs its row and says it ran, as every owner of a declared scope does.
  (row, _scope, binding) => {
    ran.push(`${row.command} ${binding}`);
    sayRan(row, binding);
  },
);
/** @param {string} key @param {KeyboardEventInit} [init] */
const press = async (key, init = {}) => {
  const event = new window.KeyboardEvent("keydown", { key, cancelable: true, ...init });
  const handled = handKey(event);
  await settled();
  await settled();
  return { handled, prevented: event.defaultPrevented };
};
const notice = () => {
  const reading = readAtom(noticeReadingAtom);
  return reading.visible ? wordsText(reading.message) : null;
};
const now = () => {
  const reading = keyReading(readAtom)?.reading;
  return {
    escape: reading?.closes?.command ?? null,
    says: reading?.mode?.says ?? null,
  };
};

test("a letter is the page's until Go-to is armed, then a miss closes Go-to and runs nothing", async () => {
  assert.equal((await press("e")).handled, true);
  assert.deepEqual(ran.splice(0), ["reaction.open"]);
  assert.equal((await press("g")).handled, true);
  assert.match(now().says ?? "", /^Go to/);
  assert.deepEqual(await press("e"), { handled: true, prevented: true });
  assert.deepEqual(ran, []);
  assert.equal(now().says, null);
  assert.equal(notice(), "No g e shortcut here");
  assert.equal(readAtom(gestureAtom).moment, "error");
});

test("a miss names its keys as their keycaps, through Caps Lock and a filter", async () => {
  after(() => goTo.setGoToSequence(false));
  await press("g");
  assert.deepEqual(await press("Z", { shiftKey: true }), {
    handled: true,
    prevented: true,
  });
  assert.equal(notice(), "No g Z shortcut here");
  // A fresh Go-to retires the miss's notice at once.
  await press("g");
  assert.equal(notice(), null);
  // Caps Lock writes `I` for an unshifted `i`, which reports `g i`, a destination that
  // can't run now.
  await press("I");
  assert.equal(notice(), "No g i shortcut here");
  await press("g");
  await press("z", { shiftKey: true });
  assert.equal(notice(), "No g Z shortcut here");
  // Inside a filter, a miss closes Go-to too.
  const link = document.createElement("a");
  link.href = "#top";
  link.textContent = "Top";
  document.body.append(link);
  after(() => link.remove());
  await press("g");
  await press("h");
  await press("Z", { shiftKey: true });
  assert.equal(now().says, null);
  assert.equal(notice(), "No g h Z shortcut here");
});

// Go-to passes the press on to the row's owner, by the key that completed the sequence.
test("a destination's key runs its owner's row, and Go-to rests", async (t) => {
  // The interaction log hears the destination's command once: the press the keyboard
  // runs through the destination's door is Go-to's to report (keyboard.js, `PressedKeys`).
  const invoked = [];
  const heard = (event) => invoked.push(event.detail.id);
  document.addEventListener("lf-command-invoked", heard);
  t.after(() => document.removeEventListener("lf-command-invoked", heard));
  await press("g");
  invoked.splice(0);
  assert.deepEqual(await press("H", { shiftKey: true }), {
    handled: true,
    prevented: true,
  });
  assert.deepEqual(ran.splice(0), ["annotations.toggle Shift+h"]);
  assert.deepEqual(invoked, ["annotations.toggle"]);
  assert.equal(now().says, null);
  assert.equal(notice(), null);
  // The letter a destination completes leaves the generated alphabet.
  await press("g");
  const letters = keyReading(readAtom)?.reading.bindings.flatMap(({ binding, to }) =>
    to.command === "navigation.target" ? [binding] : [],
  );
  assert.equal(letters?.includes("i"), false);
  assert.equal(letters?.includes("a"), true);
  goTo.setGoToSequence(false);
});

test("a destination still waiting for its reading reports no miss", async () => {
  after(() => {
    versionsReady.set(true);
    goTo.setGoToSequence(false);
  });
  versionsReady.set(false);
  await press("g");
  await press("V", { shiftKey: true });
  assert.equal(notice(), null);
});

test("a page key a target wears takes it before the map is drawn", async () => {
  document.body.append(searchControl);
  const hit = document.elementFromPoint;
  document.elementFromPoint = () => searchControl;
  after(() => {
    document.elementFromPoint = hit;
    searchControl.remove();
    goTo.setGoToSequence(false);
  });
  await press("g");
  assert.deepEqual(await press("/"), { handled: true, prevented: true });
  assert.equal(searched, 1);
  assert.equal(now().says, null);
  assert.equal(notice(), null);
});

test("a modified key or one that prints nothing closes Go-to and keeps the browser's answer", async () => {
  after(() => goTo.setGoToSequence(false));
  for (const [key, init] of [
    ["l", { metaKey: true }],
    ["F2", {}],
  ]) {
    await press("g");
    assert.deepEqual(await press(key, init), { handled: true, prevented: false });
    assert.equal(now().says, null);
    assert.equal(notice(), null);
  }
  // A modifier alone is half of the next press, and leaves Go-to standing.
  await press("g");
  assert.equal((await press("Shift", { shiftKey: true })).handled, false);
  assert.match(now().says ?? "", /^Go to/);
});

test("a filter moves Escape's step and the mode's words", async () => {
  const link = document.createElement("a");
  link.href = "#top";
  link.textContent = "Top";
  document.body.append(link);
  after(() => {
    link.remove();
    goTo.setGoToSequence(false);
  });
  await press("g");
  assert.deepEqual(now(), { escape: "navigation.go-to.close", says: "Go to" });
  await press("h");
  assert.deepEqual(now(), {
    escape: "navigation.go-to.back",
    says: "Go to · hyperlinks",
  });
  await press("Escape");
  assert.match(now().says ?? "", /^Go to/);
  assert.deepEqual(now(), { escape: "navigation.go-to.close", says: "Go to" });
});
