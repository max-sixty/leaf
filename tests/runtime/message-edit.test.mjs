/* A discarded rewrite is a gesture of the user's that ⌘Z takes back while it is their
   newest: after a newer gesture, once that one is taken back. */
import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import "./boot.mjs";
import * as editing from "/runtime/records/thread/message-edit.js";
import { wireInput } from "/runtime/annotations/composing/input.js";
import {
  clearDraft,
  loadDraft,
  rewriteContext,
  saveDraft,
} from "/runtime/records/drafts.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { noticeReadingAtom } from "/runtime/transport/notifications.js";
import { UndoKeys, createUndo } from "/runtime/records/undo.js";
import { servedState } from "../served.mjs";
import "/runtime/records/thread/landing.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { KEY_SCOPE } from "/runtime/dom/keyboard/key-location.js";
import { readKeys } from "/runtime/dom/keyboard/key-reading.js";
import { keyReading } from "/runtime/dom/keyboard/shown-keys.js";
import { hostKeyboard } from "./keyboard-host.mjs";
import { hearKey } from "/runtime/dom/keyboard/key-events.js";

// What a box the user types in keeps for itself (dom/keyboard/key-reading.js).
const control = {
  types: true,
  names: false,
  steps: [],
  presses: [],
  expanded: null,
  rtl: false,
};

applicationState.setPhase("ready");

// A reading whose undo list holds `attempts`, newest first, each the user's to take
// back, as another tab's gestures reach this one. Each gesture keeps the place in the
// log it was first given, and the reading has read through the latest.
let taken = 0;
const logged = new Map();
const reading = (attempts) => {
  for (const attempt of [...attempts].reverse())
    if (!logged.has(attempt)) logged.set(attempt, logged.size + 1);
  return servedState({
    taken: ++taken,
    browser: {
      basis: { through_seq: logged.size },
      views: {
        1: {
          basis: { through_seq: logged.size },
          undo: attempts.map((attempt, at) => ({
            event: {
              kind: "action",
              widget: "choice",
              action: "decide",
              detail: {},
              revision: 1,
              attempt,
              id: `e${logged.get(attempt)}`,
              seq: logged.get(attempt),
            },
            newest: at === 0,
          })),
        },
      },
    },
  });
};
applicationState.identify(1);

const visits = [];
const undo = createUndo({
  post: () => {
    throw new Error("A discard never reaches the log");
  },
  resumeDraft: async (ctx) => {
    visits.push(ctx);
  },
});
const takes = () => readAtom(noticeReadingAtom);

async function discard(id, text, said = "Original words") {
  const node = document.createElement("div");
  const actions = document.createElement("span");
  const editor = editing.attachRewriteEditor(node, actions, {
    id,
    wireInput,
    said: () => said,
    base: () => "revision-1",
    send: () => {
      throw new Error("Discard must not send");
    },
    land: () => {},
    saved: () => {},
    previous: () => null,
    reveal: () => {},
    onClose: ({ discard: shouldDiscard }) =>
      editing.closeRewrite(id, { discard: shouldDiscard }),
  });
  editor.input.value = text;
  editor.input.dispatchEvent(new Event("input", { bubbles: true }));
  actions.querySelector(".lf-msg-edit-cancel").click();
  editor.dispose();
  assert.equal(loadDraft(rewriteContext(id)), null);
}

test("⌘Z takes a discard back while it is the newest gesture", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  applicationState.adopt(reading(["older"]));
  await discard("unchanged", "Original words");
  assert.notEqual(takes().message, "Edit discarded");

  await discard("last", "  The last discarded rewrite\nwith its spacing.  ");
  const ctx = rewriteContext("last");
  assert.equal(takes().message, "Edit discarded");
  assert.equal(takes().press?.command, "history.undo");

  // An older gesture taken back by another route leaves the discard the newest.
  applicationState.adopt(reading([]));
  assert.equal(takes().press?.command, "history.undo");

  // A newer gesture, here another tab's, takes ⌘Z from it, and the notice keeps its
  // words without a press. Once that gesture is taken back, the discard is the newest
  // again.
  applicationState.adopt(reading(["newer"]));
  assert.equal(takes().message, "Edit discarded");
  assert.equal(takes().press?.command, null);
  applicationState.adopt(reading([]));
  assert.equal(takes().press?.command, "history.undo");

  // Words written since stay, after the ones coming back.
  saveDraft(ctx, "A newer draft");
  await undo.undoLast();
  assert.equal(
    loadDraft(ctx)?.text,
    "  The last discarded rewrite\nwith its spacing.  \n\nA newer draft",
  );
  assert.deepEqual(visits, [ctx]);
  assert.match(String(takes().message), /^Undone: discarded an edit of a message /);
  clearDraft(ctx);

  await discard("again", "Taken back with its revision");
  await undo.undoLast();
  assert.equal(
    loadDraft(rewriteContext("again"))?.text,
    "Taken back with its revision",
  );
  assert.deepEqual(loadDraft(rewriteContext("again"))?.payload, { over: "revision-1" });
  assert.deepEqual(visits, [ctx, rewriteContext("again")]);
  clearDraft(rewriteContext("again"));
});

test("a discard made while no undo list is held is ordered once the list arrives", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  applicationState.identify(1);
  applicationState.adopt(reading(["older"]));
  // The page shows a revision its reading holds no view of, so it holds no list.
  applicationState.identify(2);
  await discard("between", "Discarded between versions");
  applicationState.identify(1);
  assert.equal(takes().press?.command, "history.undo");
  applicationState.adopt(reading(["later", "older"]));
  assert.equal(takes().press?.command, null);
  applicationState.adopt(reading(["older"]));
  await undo.undoLast();
  clearDraft(rewriteContext("between"));
});

// ⌘Z pressed where the user stands, as the keyboard hears it, and what it runs done.
const pressUndo = async () => {
  hearKey(
    new window.KeyboardEvent("keydown", { key: "z", ctrlKey: true, cancelable: true }),
  );
  await setImmediate();
};

test("discarded edits stack in LIFO order, and ⌘Z in a reopened untouched box is undo's", async (t) => {
  await hostKeyboard(t, UndoKeys, undo.layer);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  applicationState.identify(1);
  applicationState.adopt(reading(["base"]));
  await discard("first", "First discarded rewrite");
  await discard("second", "Second discarded rewrite");

  // In an untouched editor reopened for the newest discard, ⌘Z runs undo; typing makes
  // it the box's own again, and in a different editor it is never undo's. Each is read
  // as the keyboard reads a key pressed in the box, from the scopes reported to it.
  const undoes = async (input) => {
    // What the root draws as the box's report changes, which no mocked timer holds.
    await setImmediate();
    const location = {
      on: input.getAttribute(KEY_SCOPE).split(" "),
      control,
      around: [],
    };
    const scopes = keyReading(readAtom)?.input.scopes ?? [];
    return readKeys({ location, scopes }, true).bindings.some(
      ({ binding, to }) => binding === "Mod+z" && to.command === "history.undo",
    );
  };
  const openEditor = (id) => {
    const node = document.createElement("div");
    const actions = document.createElement("span");
    const editor = editing.attachRewriteEditor(node, actions, {
      id,
      wireInput,
      said: () => "Original words",
      base: () => "revision-1",
      send: () => {},
      land: () => {},
      saved: () => {},
      previous: () => null,
      reveal: () => {},
      onClose: ({ discard: shouldDiscard }) =>
        editing.closeRewrite(id, { discard: shouldDiscard }),
    });
    return editor;
  };
  const reopenedSecond = openEditor("second");
  const reopenedFirst = openEditor("first");
  try {
    assert.equal(await undoes(reopenedSecond.input), true);
    assert.equal(await undoes(reopenedFirst.input), false);
    reopenedSecond.input.value = "Fresh typing";
    reopenedSecond.input.dispatchEvent(new Event("input", { bubbles: true }));
    assert.equal(await undoes(reopenedSecond.input), false);
  } finally {
    reopenedSecond.dispose();
    reopenedFirst.dispose();
    clearDraft(rewriteContext("second"));
  }

  // LIFO recovery across interleaved newer logged gestures.
  applicationState.adopt(reading(["between", "base"]));
  await discard("third", "Third discarded rewrite");
  await pressUndo();
  assert.equal(loadDraft(rewriteContext("third"))?.text, "Third discarded rewrite");
  clearDraft(rewriteContext("third"));

  // "between" stands ahead of "second" and "first" until taken back.
  const blocked = openEditor("second");
  try {
    assert.equal(await undoes(blocked.input), false);
    applicationState.adopt(reading(["base"]));
    assert.equal(await undoes(blocked.input), true);
  } finally {
    blocked.dispose();
  }
  await pressUndo();
  assert.equal(loadDraft(rewriteContext("second"))?.text, "Second discarded rewrite");
  clearDraft(rewriteContext("second"));
  await pressUndo();
  assert.equal(loadDraft(rewriteContext("first"))?.text, "First discarded rewrite");
  clearDraft(rewriteContext("first"));
});

test("an unchanged rewrite survives surface release while focused and closes when unfocused", () => {
  const id = "held-unchanged";
  const node = document.createElement("div");
  const actions = document.createElement("span");
  document.body.append(node, actions);
  editing.openRewrite(id, "surface-a", "thread-1");
  const editor = editing.attachRewriteEditor(node, actions, {
    id,
    wireInput,
    said: () => "Original words",
    base: () => "revision-1",
    send: () => {},
    land: () => {},
    saved: () => {},
    previous: () => null,
    reveal: () => {},
    onClose: ({ discard: shouldDiscard }) =>
      editing.closeRewrite(id, { discard: shouldDiscard }),
  });
  try {
    editor.enter(false);
    editing.releaseRewrite(id, "surface-a");
    assert.equal(editing.claimReleasedRewrite(id, "surface-b"), true);

    document.body.focus();
    editing.releaseRewrite(id, "surface-b");
    assert.equal(editing.claimReleasedRewrite(id, "surface-c"), false);
  } finally {
    editor.dispose();
    editing.closeRewrite(id, { discard: true });
    node.remove();
    actions.remove();
  }
});
