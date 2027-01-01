/* The panel's field offers a notice's press by the keys that would make its command now,
   read from the keyboard's reading, so the field's reading follows the command as its
   owner says it can run. */
import assert from "node:assert/strict";
import test from "node:test";
import { useBoot } from "./boot.mjs";
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { createStateAtom } from "/runtime/base/state-atom.js";
import { focusDestination } from "/runtime/dom/focus.js";
import { createField } from "/runtime/panel/field.js";
import { Notifications } from "/runtime/transport/notifications.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { servedState, servedWorkListRow } from "../served.mjs";
import { hostKeyboard, offerKeys } from "./keyboard-host.mjs";
import { settled } from "./timing.mjs";
import { panelFixtures } from "./panel-fixtures.mjs";
import { answering } from "./acts.mjs";
import { byUser } from "./user-event.mjs";
import "./first-answer.mjs";

const boot = useBoot();
const { panelStore, standingBox, standingPanel } = panelFixtures(boot);

/** The page's field, unfolded, with nothing open above it. */
async function pageField() {
  await standingPanel();
  panelStore().setRestingState("row");
  return answering(
    createField(() => {}),
    {},
    boot.context,
  );
}

test("the field offers a notice's press once its owner says the command runs", async (t) => {
  await hostKeyboard(t, undefined, undefined, undefined, boot.context);
  // A page command that can't run until `open` says it can.
  const open = createStateAtom(false);
  const withdraw = offerKeys(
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
  boot.get(Notifications).notice("Version 2 is the latest", {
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
  await hostKeyboard(t, undefined, undefined, undefined, boot.context);
  const originalHasFocus = document.hasFocus;
  let windowFocused = true;
  document.hasFocus = () => windowFocused;
  window.dispatchEvent(new window.Event("focus"));
  const withdraw = offerKeys(
    Atom.make(() => [
      {
        scope: "page",
        stands: "page",
        title: null,
        rows: [
          {
            command: "question.next",
            title: "Next question",
            keys: ["q"],
            does: "runs",
          },
        ],
      },
    ]),
    () => {},
  );
  const input = document.createElement("input");
  document.body.append(input);
  // Something waits on the user, which `q` would take the user to.
  const record = {
    id: "ask-1",
    source: { kind: "update", id: "ask-1", subject: { kind: "page" } },
    thread: null,
    message: null,
    prompt: { text: "Which one?", target: null },
    answer: null,
    end: null,
    next_actor: "user",
    state: "open",
    answered: false,
  };
  const state = servedState({ taken: 1 });
  state.browser.views[1].questions = [record];
  state.browser.views[1].work_lists.questions = [
    servedWorkListRow(record, {
      kind: "task",
      owner: "user",
      subject: { kind: "page" },
    }),
  ];
  assert.ok(applicationState.adopt(state));
  const field = await pageField();
  const endWord = () => {
    const end = documentRuntime.registry.get(field.reading).end;
    return typeof end === "object" && end ? end.word : null;
  };
  try {
    await settled();
    assert.equal(endWord(), "Next question");

    // Blurring the window while between actions keeps the press offered.
    windowFocused = false;
    window.dispatchEvent(new window.Event("blur"));
    await settled();
    assert.equal(endWord(), "Next question");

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
    applicationState.adopt(servedState({ taken: 2 }));
    document.hasFocus = originalHasFocus;
    window.dispatchEvent(new window.Event("focus"));
    input.remove();
  }
});
