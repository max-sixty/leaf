/* A discarded rewrite is a gesture of the user's that ⌘Z takes back while it is their
   newest: after a newer gesture, once that one is taken back. The rewrite's acts are
   message-edit.js's, which its message's view runs as the user presses its controls
   (records/thread/transcript.js); its box is the comment field the view draws for it. */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import * as editing from "/runtime/records/thread/message-edit.js";
import { SESSION } from "/runtime/records/editor-sessions.js";
import { Effect, Html, Layer, Schema, UiAtom } from "/vendor/effect-ui.js";
import { fieldRoot, type } from "./comment-fields.mjs";
import { hostKeyboard } from "./keyboard-host.mjs";
import { contents } from "/runtime/lib/effect-helpers.js";
import {
  clearDraft,
  loadDraft,
  rewriteContext,
  saveDraft,
} from "/runtime/records/drafts.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { Notifications, noticeReadingAtom } from "/runtime/transport/notifications.js";
import { UndoKeys, makeUndo, undoLayer } from "/runtime/records/undo.js";
import { acts, answering } from "./acts.mjs";
import { servedState } from "../served.mjs";
import "/runtime/records/thread/landing.js";
import { createStateAtom, readAtom } from "/runtime/base/state-atom.js";
import { KEY_SCOPE } from "/runtime/dom/keyboard/key-location.js";
import { readKeys } from "/runtime/dom/keyboard/key-reading.js";
import { scopesNamed } from "/runtime/dom/keyboard/key-scopes.js";
import { handKey } from "/runtime/base/field-keys.js";
import { effectTest, provideDocumentTestLayer } from "./effect-test.mjs";
import "./first-answer.mjs";

// What a box the user types in keeps for itself (dom/keyboard/key-reading.js).
const control = {
  types: true,
  names: false,
  steps: [],
  presses: [],
  expanded: null,
  rtl: false,
};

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
              verb: "decide",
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
const answers = {
  post: () => {
    throw new Error("A discard never reaches the log");
  },
  resumeDraft: async (ctx) => {
    visits.push(ctx);
  },
};
const undo = answering(makeUndo, answers);
const takes = () => readAtom(noticeReadingAtom);

// How a rewrite of the message `id`, which says `said`, opened on it, ends: its view's
// own close settles it (transcript.js, `ClosedEdit`).
const ending = (id, said) => ({
  id,
  said,
  walked: false,
  land: () => {},
  saved: () => {},
  closed: ({ discard: shouldDiscard }) =>
    editing.closeRewrite(id, { discard: shouldDiscard }),
});

// The user rewrites the message `id` to `text` and presses Discard.
function discard(id, text, said = "Original words") {
  editing.openRewrite(id, "surface", "thread-1");
  editing.saveRewrite(id, text, said, "revision-1");
  editing.discardRewrite(ending(id, said), {
    notice() {},
    announce() {},
    answerStep() {},
    gesture() {},
  });
  assert.equal(loadDraft(rewriteContext(id)), null);
}

// ⌘Z's owner and the rewrite boxes standing now, drawn beside the keyboard in one root as
// the document's root draws them, so each box reports its keys where ⌘Z's owner does.
const standingBoxes = createStateAtom(
  /** @type {readonly { id: string, Root: any }[]} */ ([]),
);
const UndoAndBoxes = Html.component({
  name: "UndoAndBoxes",
  model: Schema.Null,
  message: Schema.Never,
  reads: { boxes: UiAtom.share(standingBoxes.atom, { name: "RewriteBoxes" }) },
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    contents(h, [
      UndoKeys(h, { key: "undo" }),
      ...h.reads.boxes.map(({ id, Root }) =>
        h.div
          .key(id)
          .attr("data-rewrite", id)
          .children(Root(h, { key: id })),
      ),
    ]),
});
/** The box of the rewrite of the message `id`, which says "Original words", as its
 *  message's view draws it (transcript.js), beside the keyboard, until it goes. */
const rewriteBox = (id) =>
  Effect.gen(function* () {
    const said = "Original words";
    const given = createStateAtom(
      editing.rewriteField(id, said, "revision-1", said, true),
    );
    const Root = fieldRoot(given, (event) => {
      if (event._tag === "Edited") saveDraft(given.peek().draft, event.value);
    });
    standingBoxes.set([...standingBoxes.peek(), { id, Root }]);
    yield* Effect.yieldNow;
    return {
      input: document.querySelector(`[data-rewrite="${id}"] leaf-text`),
      remove: () => {
        standingBoxes.set(standingBoxes.peek().filter((box) => box.id !== id));
        given.dispose();
      },
    };
  });

const editTest = (name, body) =>
  effectTest(name, (t) =>
    Effect.gen(function* () {
      yield* provideDocumentTestLayer(Notifications.layer(() => false));
      yield* body(t);
    }),
  );

editTest("⌘Z takes a discard back while it is the newest gesture", () =>
  Effect.gen(function* () {
    applicationState.adopt(reading(["older"]));
    discard("unchanged", "Original words");
    assert.notEqual(takes().message, "Edit discarded");

    discard("last", "  The last discarded rewrite\nwith its spacing.  ");
    const ctx = rewriteContext("last");
    assert.equal(takes().message, "Edit discarded");
    assert.equal(takes().press?.command(readAtom), "history.undo");

    // An older gesture taken back by another route leaves the discard the newest.
    applicationState.adopt(reading([]));
    assert.equal(takes().press?.command(readAtom), "history.undo");

    // A newer gesture, here another tab's, takes ⌘Z from it, and the notice keeps its
    // words without a press. Once that gesture is taken back, the discard is the newest
    // again.
    applicationState.adopt(reading(["newer"]));
    assert.equal(takes().message, "Edit discarded");
    assert.equal(takes().press?.command(readAtom), null);
    applicationState.adopt(reading([]));
    assert.equal(takes().press?.command(readAtom), "history.undo");

    // Words written since stay, after the ones coming back.
    saveDraft(ctx, "A newer draft");
    yield* undo.undoLast;
    assert.equal(
      loadDraft(ctx)?.text,
      "  The last discarded rewrite\nwith its spacing.  \n\nA newer draft",
    );
    assert.deepEqual(visits, [ctx]);
    assert.match(String(takes().message), /^Undone: discarded an edit of a message /);
    clearDraft(ctx);

    discard("again", "Taken back with its revision");
    yield* undo.undoLast;
    assert.equal(
      loadDraft(rewriteContext("again"))?.text,
      "Taken back with its revision",
    );
    assert.deepEqual(loadDraft(rewriteContext("again"))?.payload, {
      over: "revision-1",
    });
    assert.deepEqual(visits, [ctx, rewriteContext("again")]);
    clearDraft(rewriteContext("again"));
  }),
);

editTest(
  "a discard made while no undo list is held is ordered once the list arrives",
  () =>
    Effect.gen(function* () {
      applicationState.identify(1);
      applicationState.adopt(reading(["older"]));
      // The page shows a revision its reading holds no view of, so it holds no list.
      applicationState.identify(2);
      discard("between", "Discarded between versions");
      applicationState.identify(1);
      assert.equal(takes().press?.command(readAtom), "history.undo");
      applicationState.adopt(reading(["later", "older"]));
      assert.equal(takes().press?.command(readAtom), null);
      applicationState.adopt(reading(["older"]));
      yield* undo.undoLast;
      clearDraft(rewriteContext("between"));
    }),
);

// ⌘Z pressed where the user stands, as the keyboard hears it, and what it runs done.
const pressUndo = Effect.gen(function* () {
  handKey(
    new window.KeyboardEvent("keydown", { key: "z", ctrlKey: true, cancelable: true }),
  );
  yield* Effect.yieldNow;
});

editTest(
  "discarded edits stack in LIFO order, and ⌘Z in a reopened untouched box is undo's",
  (t) =>
    Effect.gen(function* () {
      yield* Effect.promise(() =>
        hostKeyboard(t, UndoAndBoxes, undoLayer.pipe(Layer.provide(acts(answers)))),
      );
      t.after(() => standingBoxes.set([]));
      applicationState.identify(1);
      applicationState.adopt(reading(["base"]));
      discard("first", "First discarded rewrite");
      discard("second", "Second discarded rewrite");

      // In an untouched editor reopened for the newest discard, ⌘Z runs undo; typing makes
      // it the box's own again, and in a different editor it is never undo's. Each is read
      // as the keyboard reads a key pressed in the box, from the scopes reported to it.
      const undoes = (input) =>
        Effect.gen(function* () {
          yield* Effect.yieldNow;
          const location = {
            on: input.getAttribute(KEY_SCOPE).split(" "),
            control,
            around: [],
          };
          const scopes = scopesNamed(readAtom, location.on);
          return readKeys({ location, scopes }, true).bindings.some(
            ({ binding, to }) => binding === "Mod+z" && to.command === "history.undo",
          );
        });
      const reopenedSecond = yield* rewriteBox("second");
      const reopenedFirst = yield* rewriteBox("first");
      try {
        assert.equal(yield* undoes(reopenedSecond.input), true);
        assert.equal(yield* undoes(reopenedFirst.input), false);
        type(reopenedSecond.input, "Fresh typing");
        assert.equal(yield* undoes(reopenedSecond.input), false);
      } finally {
        reopenedSecond.remove();
        reopenedFirst.remove();
        clearDraft(rewriteContext("second"));
      }

      // LIFO recovery across interleaved newer logged gestures.
      applicationState.adopt(reading(["between", "base"]));
      discard("third", "Third discarded rewrite");
      yield* pressUndo;
      assert.equal(loadDraft(rewriteContext("third"))?.text, "Third discarded rewrite");
      clearDraft(rewriteContext("third"));

      // "between" stands ahead of "second" and "first" until taken back.
      const blocked = yield* rewriteBox("second");
      try {
        assert.equal(yield* undoes(blocked.input), false);
        applicationState.adopt(reading(["base"]));
        assert.equal(yield* undoes(blocked.input), true);
      } finally {
        blocked.remove();
      }
      yield* pressUndo;
      assert.equal(
        loadDraft(rewriteContext("second"))?.text,
        "Second discarded rewrite",
      );
      clearDraft(rewriteContext("second"));
      yield* pressUndo;
      assert.equal(loadDraft(rewriteContext("first"))?.text, "First discarded rewrite");
      clearDraft(rewriteContext("first"));
    }),
);

test("an unchanged rewrite survives surface release while focused and closes when unfocused", () => {
  const id = "held-unchanged";
  editing.openRewrite(id, "surface-a", "thread-1");
  // The rewrite's box names its editing session, as its Save and Discard do.
  const input = document.createElement("textarea");
  input.setAttribute(SESSION, rewriteContext(id));
  document.body.append(input);
  try {
    input.focus();
    editing.releaseRewrite(id, "surface-a");
    assert.equal(editing.claimReleasedRewrite(id, "surface-b"), true);

    const elsewhere = document.createElement("button");
    input.after(elsewhere);
    elsewhere.focus();
    editing.releaseRewrite(id, "surface-b");
    elsewhere.remove();
    assert.equal(editing.claimReleasedRewrite(id, "surface-c"), false);
  } finally {
    input.remove();
    editing.closeRewrite(id, { discard: true });
  }
});

editTest(
  "a rewrite edited back to its message's words gives way when another rewrite opens",
  () =>
    Effect.sync(() => {
      const said = "Fit the north bracket.";
      const ownerOf = (id) => readAtom(editing.RewriteOwner.family(id));
      try {
        editing.openRewrite("first", "surface", "thread-1");
        editing.saveRewrite("first", `${said}!`, said, "rev-1");
        editing.openRewrite("second", "surface", "thread-1");
        assert.equal(ownerOf("first")?.owner, "surface", "changed rewrite stays open");
        editing.closeRewrite("second", { discard: true });

        editing.saveRewrite("first", said, said, "rev-1");
        assert.equal(loadDraft(rewriteContext("first")), null);
        editing.openRewrite("second", "surface", "thread-1");
        assert.equal(ownerOf("first"), null, "reverted rewrite gives way");
        assert.equal(ownerOf("second")?.owner, "surface");
      } finally {
        editing.closeRewrite("first", { discard: true });
        editing.closeRewrite("second", { discard: true });
      }
    }),
);
