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
import { createField } from "/runtime/panel/field.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { getService } from "/runtime/base/document-context.js";
import { Notifications } from "/runtime/transport/notifications.js";
import { hostKeyboard, settled } from "./keyboard-host.mjs";
import { restPanel } from "/runtime/panel/panel-state.js";
import { standingBox, standingPanel } from "./panel-fixtures.mjs";
import { byUser } from "./user-event.mjs";

applicationState.setPhase("ready");

/** The page's field, unfolded, with nothing open above it. */
async function pageField({ onMeLeads = false } = {}) {
  await standingPanel();
  restPanel("row");
  return createField({
    threadActions: {},
    onMeLeads: () => onMeLeads,
    showThread: () => {},
  });
}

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
  const field = await pageField();
  // About the version the page shows, which the field says itself unless the notice
  // offers a press it can make.
  getService(Notifications).notice("Version 2 is the latest", {
    about: "version",
    press: { action: "react", command: "reaction.open", stands: () => true },
  });
  const says = Atom.make((get) => get(field.reading).says);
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
  }
});

test("inputs with a resting pointer do not rebuild the page reading when its offer is unchanged", async (t) => {
  const { host } = await standingBox(t);
  host.dispatchEvent(new window.PointerEvent("pointermove", { clientX: 200 }));
  const field = await pageField();
  let builds = 0;
  const reading = Atom.make((get) => {
    builds += 1;
    return get(field.reading).end?.word ?? null;
  });
  const stop = documentRuntime.registry.subscribe(reading, () => {}, {
    immediate: true,
  });
  try {
    assert.equal(builds, 1);
    document.body.dispatchEvent(
      byUser(new PointerEvent("pointerdown", { bubbles: true, isPrimary: true })),
    );
    document.body.dispatchEvent(
      new PointerEvent("pointerup", { bubbles: true, isPrimary: true }),
    );
    document.body.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    document.body.dispatchEvent(
      byUser(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" })),
    );
    document.body.dispatchEvent(byUser(new Event("wheel", { bubbles: true })));
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(builds, 1);
  } finally {
    stop();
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
  const input = document.createElement("input");
  document.body.append(input);
  const field = await pageField({ onMeLeads: true });
  const endWord = () => {
    const end = documentRuntime.registry.get(field.reading).end;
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
    input.remove();
  }
});
