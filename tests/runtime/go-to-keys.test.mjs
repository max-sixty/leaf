/* Which command a letter reaches while the Go-to sequence is armed (go-to-sequence.js,
   dispatched through dispatch.js). Every letter of the hint alphabet is the sequence's
   while it stands, so a letter no hint names now, such as one a scene refresh retired,
   is reported as a miss and never falls through to the page command it names when the
   sequence is not armed. The hint session's own handling of the letter is
   hint-session.test.mjs's. */

import assert from "node:assert/strict";
import test from "node:test";

import { createGoToSequence } from "/runtime/panel/page-keys/go-to-sequence.js";
import { Atom, Layer } from "/vendor/effect-ui.js";
import { provideDocumentLayer } from "/runtime/base/document-context.js";
import {
  dispatchKey,
  escapeInvocation,
  innermostStance,
} from "/runtime/dom/keyboard/dispatch.js";
import { word } from "/runtime/dom/keyboard/bindings.js";
import { reflectKeys } from "/runtime/dom/keyboard/scopes.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { pageCommand } from "/runtime/dom/keyboard/register.js";
import {
  Notifications,
  gestureAtom,
  liveEl,
  noticeReadingAtom,
} from "/runtime/transport/notifications.js";
import { wordsText } from "/runtime/base/voice.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { createStateAtom } from "/runtime/base/state-atom.js";
import { readAtom } from "/runtime/base/state-atom.js";

test.beforeEach((t) => {
  t.after(
    provideDocumentLayer(
      document,
      Layer.merge(Notifications.layer, documentRuntime.layer),
    ),
  );
});

applicationState.setPhase("ready");

// A page command on a letter of the hint alphabet, as `e` opens reactions on a page.
const reacted = [];
pageCommand({
  id: "reaction.open",
  keys: ["e"],
  touch: false,
  title: "react",
  description: "React to what you stand on",
  run: () => reacted.push("e"),
});

// A page command worn by a visible control (`/`), to verify fast `g /` before the scene
// finishes arming still takes that target rather than posting a false miss notice.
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
pageCommand({
  id: "page.search.open",
  keys: ["/"],
  touch: false,
  title: "search",
  control: () => (searchControl.isConnected ? searchControl : null),
  run: () => searchControl.click(),
});

// A saved-reading destination (like `g V` for Versions) whose `ready` stays false until
// startup finishes, and an unavailable destination (`g i` with no draft). Its readiness
// is an atom its `ready` reads through `get`, as a declared predicate's input is.
const versionsReady = createStateAtom(true);
const door = { shows: () => false, press: () => {} };
const goTo = createGoToSequence({
  doors: {
    threads: door,
    queue: door,
    agent: { ...door, name: () => "On Agent" },
    leaves: door,
  },
  heldByStance: () => false,
  openPageMap: () => {},
  directDestinations: () => [
    {
      id: "writing.resume",
      keys: ["i"],
      title: "resume writing",
      when: () => false,
      run: () => {},
    },
    {
      id: "version.open",
      keys: ["Shift+v"],
      title: "versions",
      ready: (get) => get(versionsReady.atom),
      when: () => false,
      run: () => {},
    },
  ],
});

const press = (key, init = {}) => {
  const ev = new window.KeyboardEvent("keydown", { key, cancelable: true, ...init });
  return { handled: dispatchKey(ev), prevented: ev.defaultPrevented };
};

test("a letter is the page command's until Go-to is armed, then a hint miss bounces Go-to without firing the page command or letting the next key trigger a hint", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  assert.equal(press("e").handled, true);
  assert.deepEqual(reacted, ["e"]);
  reacted.length = 0;

  assert.equal(press("g").handled, true);
  assert.equal(goTo.goToSequenceActive(), true);
  t.after(() => goTo.setGoToSequence(false));

  assert.equal(press("e").handled, true);
  t.mock.timers.tick(30);
  assert.equal(liveEl.textContent, "No g e shortcut here");
  assert.equal(wordsText(readAtom(noticeReadingAtom).message), "No g e shortcut here");
  assert.deepEqual(reacted, []);
  assert.equal(goTo.goToSequenceActive(), false);
});

test("unavailable or unbound Go-to chords disarm with standard keycaps via dispatchKey, handling CapsLock, filters, startup readiness, and fast page-keyed targets", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => {
    versionsReady.set(true);
    searchControl.remove();
    goTo.setGoToSequence(false);
  });

  // Unbound uppercase key: disarms via Scope.onMiss, notifies with standard keycaps.
  assert.equal(press("g").handled, true);
  const unbound = press("Z", { shiftKey: true });
  assert.deepEqual(unbound, { handled: true, prevented: true });
  assert.equal(goTo.goToSequenceActive(), false);
  assert.equal(readAtom(noticeReadingAtom).visible, true);
  assert.equal(wordsText(readAtom(noticeReadingAtom).message), "No g Z shortcut here");
  assert.equal(readAtom(gestureAtom).moment, "error");
  t.mock.timers.tick(30);
  assert.equal(liveEl.textContent, "No g Z shortcut here");

  // Starting a fresh Go-to retires the prior miss notice immediately.
  assert.equal(press("g").handled, true);
  assert.equal(readAtom(noticeReadingAtom).visible, false);

  // CapsLock safety: unshifted `i` (ev.key === "I", shiftKey: false) reports `g i`,
  // and shifted `z` (ev.key === "z", shiftKey: true) reports `g Z`.
  assert.deepEqual(press("I", { shiftKey: false }), { handled: true, prevented: true });
  assert.equal(wordsText(readAtom(noticeReadingAtom).message), "No g i shortcut here");

  assert.equal(press("g").handled, true);
  assert.deepEqual(press("z", { shiftKey: true }), { handled: true, prevented: true });
  assert.equal(wordsText(readAtom(noticeReadingAtom).message), "No g Z shortcut here");

  // Inside a filter, both lowercase and uppercase misses bounce out of Go-to.
  assert.equal(press("g").handled, true);
  const link = document.createElement("a");
  link.href = "#top";
  link.textContent = "Top";
  document.body.append(link);
  t.after(() => link.remove());
  assert.equal(press("h").handled, true);
  assert.deepEqual(press("Z", { shiftKey: true }), { handled: true, prevented: true });
  assert.equal(goTo.goToSequenceActive(), false);
  assert.equal(
    wordsText(readAtom(noticeReadingAtom).message),
    "No g h Z shortcut here",
  );

  // Startup INPUT_PENDING (`ready() === false`) must not trigger a false miss notice.
  versionsReady.set(false);
  assert.equal(press("g").handled, true);
  assert.deepEqual(press("V", { shiftKey: true }), {
    handled: false,
    prevented: false,
  });
  assert.equal(readAtom(noticeReadingAtom).visible, false);
  versionsReady.set(true);
  goTo.setGoToSequence(false);

  // Fast page-keyed target (`g /`) pressed before armingDrawn resolves reads the map and
  // takes the target rather than reporting a false miss.
  document.body.append(searchControl);
  const originalHit = document.elementFromPoint;
  document.elementFromPoint = () => searchControl;
  t.after(() => {
    document.elementFromPoint = originalHit;
  });
  searched = 0;
  assert.equal(press("g").handled, true);
  assert.deepEqual(press("/"), { handled: true, prevented: true });
  assert.equal(searched, 1);
  assert.equal(goTo.goToSequenceActive(), false);
  assert.equal(readAtom(noticeReadingAtom).visible, false);
  searchControl.remove();

  // Modified shortcuts and non-character keys are not claimed as missing shortcuts.
  assert.equal(press("g").handled, true);
  assert.equal(press("l", { metaKey: true }).handled, false);
  assert.equal(press("F2").handled, false);
  assert.equal(press(" ").handled, false);
  assert.equal(goTo.goToSequenceActive(), true);
  assert.equal(readAtom(noticeReadingAtom).visible, false);
});

// The sequence's rows and words read the filter and the letters typed through `get`, so
// what Escape would do and what the stance says follow a filter as it comes and goes,
// with no paint of the keys.
test("a filter moves Escape's step and the stance's words", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { registry } = documentRuntime;
  const reading = Atom.make((get) => {
    const stance = innermostStance(get);
    return {
      escape: escapeInvocation(get)?.row.id ?? null,
      says: stance && word(get, stance.scope.says),
    };
  });
  const stop = registry.mount(reading);
  const link = document.createElement("a");
  link.href = "#top";
  link.textContent = "Top";
  document.body.append(link);
  t.after(() => {
    stop();
    link.remove();
    goTo.setGoToSequence(false);
  });
  const now = () => {
    reflectKeys();
    return registry.get(reading);
  };

  assert.equal(press("g").handled, true);
  assert.deepEqual(now(), { escape: "navigation.go-to.close", says: "Go to" });
  assert.equal(press("h").handled, true);
  assert.deepEqual(now(), {
    escape: "navigation.go-to.back",
    says: "Go to · hyperlinks",
  });
  assert.equal(press("Escape").handled, true);
  assert.equal(goTo.goToSequenceActive(), true);
  assert.deepEqual(now(), { escape: "navigation.go-to.close", says: "Go to" });
});
