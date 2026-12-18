/* The panel's field offers a notice's press by the keys that would make its command now,
   read from the keyboard's reading, so the field's reading follows the command as its
   owner says it can run. */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { createStateAtom } from "/runtime/base/state-atom.js";
import { focusDestination } from "/runtime/dom/focus.js";
import { declareKeys } from "/runtime/dom/keyboard/outside-keys.js";
import { createFieldController } from "/runtime/panel/field-controller.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { getService } from "/runtime/base/document-context.js";
import { Notifications } from "/runtime/transport/notifications.js";
import { hostKeyboard, settled } from "./keyboard-host.mjs";

applicationState.setPhase("ready");

test("the field offers a notice's press once its owner says the command runs", async (t) => {
  await hostKeyboard(t);
  // A page command that can't run until `open` says it can.
  const open = createStateAtom(false);
  const withdraw = declareKeys(
    Atom.make((get) => [
      {
        scope: "page",
        stands: "page",
        title: null,
        rows: [
          {
            command: "reaction.open",
            title: "react",
            keys: ["e"],
            does: get(open.atom) ? "runs" : "unavailable",
          },
        ],
      },
    ]),
    () => {},
  );
  const host = document.createElement("div");
  const field = document.createElement("div");
  host.append(field);
  document.body.append(host);
  const none = () => {};
  const fields = createFieldController({
    host,
    field,
    threadActions: {},
    observeFeedback: () => () => {},
    getStatus: () => ({ summaryParts: [] }),
    getTop: () => undefined,
    isFolded: () => false,
    hasPointerAtom: Atom.make(false),
    hasActiveSearch: () => false,
    onMeLeads: () => false,
    streamSend: none,
    showThread: none,
    openPageField: none,
    writeOnPage: none,
    whenCommitted: () => Promise.resolve(),
    focusPageField: none,
  });
  // About the version the page shows, which the field says itself unless the notice
  // offers a press it can make.
  getService(Notifications).notice("Version 2 is the latest", {
    about: "version",
    press: { action: "react", command: "reaction.open", stands: () => true },
  });
  const says = Atom.make((get) => fields.fieldReading(null, null, get).says);
  let latest;
  const stop = documentRuntime.registry.subscribe(says, (value) => (latest = value), {
    immediate: true,
  });
  try {
    await settled();
    assert.notEqual(latest, "notice");
    open.set(true);
    await settled();
    assert.equal(latest, "notice");
  } finally {
    stop();
    withdraw();
    open.dispose();
    host.remove();
  }
});

test("inputs with a resting pointer do not rebuild the page reading when its offer is unchanged", async () => {
  const host = document.createElement("div");
  const field = document.createElement("div");
  host.append(field);
  document.body.append(host);
  const pointer = createStateAtom(true);
  const none = () => {};
  const fields = createFieldController({
    host,
    field,
    threadActions: {},
    observeFeedback: () => () => {},
    getStatus: () => ({ summaryParts: [] }),
    getTop: () => undefined,
    isFolded: () => false,
    hasPointerAtom: pointer.atom,
    hasActiveSearch: () => false,
    onMeLeads: () => false,
    streamSend: none,
    showThread: none,
    openPageField: none,
    writeOnPage: none,
    whenCommitted: () => Promise.resolve(),
    focusPageField: none,
  });
  let builds = 0;
  const reading = Atom.make((get) => {
    builds += 1;
    return fields.fieldReading(null, null, get).end?.word ?? null;
  });
  const stop = documentRuntime.registry.subscribe(reading, none, { immediate: true });
  try {
    assert.equal(builds, 1);
    field.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, isPrimary: true }),
    );
    field.dispatchEvent(
      new PointerEvent("pointerup", { bubbles: true, isPrimary: true }),
    );
    field.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    field.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" }),
    );
    field.dispatchEvent(new Event("wheel", { bubbles: true }));
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(builds, 1);
  } finally {
    stop();
    host.remove();
  }
});

test("window blur keeps a press between actions and keeps it cleared while the caret stays in a text box", async (t) => {
  await hostKeyboard(t);
  const originalHasFocus = document.hasFocus;
  let windowFocused = true;
  document.hasFocus = () => windowFocused;
  window.dispatchEvent(new window.Event("focus"));
  const withdraw = declareKeys(
    Atom.make(() => [
      {
        scope: "page",
        stands: "page",
        title: null,
        rows: [
          {
            command: "navigation.on-list.next",
            title: "Next On Me",
            keys: ["m"],
            does: "runs",
          },
        ],
      },
    ]),
    () => {},
  );
  const host = document.createElement("div");
  const field = document.createElement("div");
  const input = document.createElement("input");
  host.append(field);
  document.body.append(host, input);
  const none = () => {};
  const fields = createFieldController({
    host,
    field,
    threadActions: {},
    observeFeedback: () => () => {},
    getStatus: () => ({ summaryParts: [] }),
    getTop: () => undefined,
    isFolded: () => false,
    hasPointerAtom: Atom.make(false),
    hasActiveSearch: () => false,
    onMeLeads: () => true,
    streamSend: none,
    showThread: none,
    openPageField: none,
    writeOnPage: none,
    whenCommitted: () => Promise.resolve(),
    focusPageField: none,
  });
  const endWord = () => {
    const end = fields.fieldReading(null, null).end;
    return typeof end === "object" && end ? end.word : null;
  };
  try {
    await settled();
    assert.equal(endWord(), "Next On Me");

    // Blurring the window while between actions keeps the press offered.
    windowFocused = false;
    window.dispatchEvent(new window.Event("blur"));
    await settled();
    assert.equal(endWord(), "Next On Me");

    // Moving the caret into a text box clears the press, and switching windows while
    // the caret stays there does not bring it back.
    windowFocused = true;
    window.dispatchEvent(new window.Event("focus"));
    focusDestination(input, "move");
    await settled();
    assert.equal(endWord(), null);

    windowFocused = false;
    window.dispatchEvent(new window.Event("blur"));
    await settled();
    assert.equal(endWord(), null);
  } finally {
    withdraw();
    document.hasFocus = originalHasFocus;
    window.dispatchEvent(new window.Event("focus"));
    host.remove();
    input.remove();
  }
});
