/* A discarded rewrite is a gesture of the user's that ⌘Z takes back while it is their
   newest: after a newer gesture, once that one is taken back. The rewrite's acts are
   message-edit.js's, which its message's view runs as the user presses its controls
   (records/thread/transcript.js); its box is the comment field the view draws for it. */
import assert from "node:assert/strict";
import test from "node:test";
import { useBoot } from "./boot.mjs";
import * as editing from "/runtime/records/thread/message-edit.js";
import { SESSION } from "/runtime/records/editor-sessions.js";
import { Effect, Html, Layer, Schema, UiAtom } from "/vendor/effect-ui.js";
import { fieldRoot, type } from "./comment-fields.mjs";
import { hostKeyboard } from "./keyboard-host.mjs";
import { contents } from "/runtime/lib/effect-helpers.js";
import {
  clearDraft,
  currentWritingPlace,
  loadDraft,
  rewriteContext,
  saveDraft,
  savedWritingSelection,
} from "/runtime/records/drafts.js";
import {
  registerDraftEditor,
  rememberWriting,
} from "/runtime/records/draft-editors.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { Notifications, noticeReadingAtom } from "/runtime/transport/notifications.js";
import { UndoKeys, makeUndo, undoLayer } from "/runtime/records/undo.js";
import { acts } from "./acts.mjs";
import { servedState } from "../served.mjs";
import "/runtime/records/thread/landing.js";
import { createStateAtom, readAtom } from "/runtime/base/state-atom.js";
import { KEY_SCOPE } from "/runtime/dom/keyboard/key-location.js";
import { readKeys } from "/runtime/dom/keyboard/key-reading.js";
import { scopesNamed } from "/runtime/dom/keyboard/key-scopes.js";
import { handKey } from "/runtime/base/field-keys.js";
import { effectTest } from "./effect-test.mjs";
import "./first-answer.mjs";

const boot = useBoot();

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
  effectTest(
    name,
    (t) =>
      Effect.gen(function* () {
        const notifications = yield* Notifications;
        const undoEnv = Layer.merge(
          acts(answers, boot.context),
          Layer.succeed(Notifications, notifications),
        );
        const undo = yield* makeUndo.pipe(Effect.provide(undoEnv));
        yield* body(t, { undo, undoEnv });
      }),
    { layer: Notifications.layer(() => false) },
  );

editTest("⌘Z takes a discard back while it is the newest gesture", (_t, { undo }) =>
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
  (_t, { undo }) =>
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
  (t, { undoEnv }) =>
    Effect.gen(function* () {
      yield* Effect.promise(() =>
        hostKeyboard(
          t,
          UndoAndBoxes,
          undoLayer.pipe(Layer.provide(undoEnv)),
          undefined,
          boot.context,
        ),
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

test("dual-surface RewriteOwner closes unchanged edits across surfaces and hands dirty edits over on release", () => {
  const ownerOf = (id) => readAtom(editing.RewriteOwner.family(id));
  try {
    // Same message: opening on surface-b takes over from unchanged surface-a.
    editing.openRewrite("m-same", "surface-a", "thread-1");
    assert.equal(ownerOf("m-same")?.owner, "surface-a");
    editing.openRewrite("m-same", "surface-b", "thread-1");
    assert.equal(ownerOf("m-same")?.owner, "surface-b");

    // Another message in the same thread: closes unchanged edit on surface-b.
    editing.openRewrite("m-other", "surface-a", "thread-1");
    assert.equal(ownerOf("m-same"), null);
    assert.equal(ownerOf("m-other")?.owner, "surface-a");

    // Dirty edit released by surface-a can be claimed by surface-b even without focus.
    editing.saveRewrite("m-other", "Changed text", "Original text", "v1");
    editing.releaseRewrite("m-other", "surface-a");
    assert.equal(editing.claimReleasedRewrite("m-other", "surface-b"), true);
    assert.equal(ownerOf("m-other")?.owner, "surface-b");

    // Saving over base "v1" retains `over` so a newer server version is detected.
    assert.equal(loadDraft(rewriteContext("m-other"))?.payload?.over, "v1");
    // Trailing whitespace is treated as an exact change (not trimmed away).
    editing.saveRewrite("m-other", "Thanks. ", "Thanks.", "v1");
    assert.equal(loadDraft(rewriteContext("m-other"))?.text, "Thanks. ");
    // Attached media round-trip: unchanged pictured message clears draft; removing 1 of 2 saves 1.
    const twoPics = "Look\n\n![](/media/a.png)\n\n![](/media/b.png)";
    editing.saveRewrite("m-other", twoPics, twoPics, "v1");
    assert.equal(loadDraft(rewriteContext("m-other")), null);
    editing.saveRewrite("m-other", "Look\n\n![](/media/a.png)", twoPics, "v1");
    assert.equal(
      loadDraft(rewriteContext("m-other"))?.text,
      "Look\n\n![](/media/a.png)",
    );
    // Mod+s is declared among the rewrite field's send keys, and blank keeps `over: base`
    // so an upload landing after Escape preserves the original message words and base version.
    const field = editing.rewriteField("m-other", "Thanks.", "v1", "Thanks.", false);
    assert.ok(field.extraSendKeys?.includes("Mod+s"));
    assert.deepEqual(field.blank, { text: "Thanks.", payload: { over: "v1" } });
    assert.equal(
      editing.rewriteField("m-other", "Thanks.", "v1", "", false).sends,
      "delete",
    );
    // Emptying a rewrite without saving drops its draft when Escape (`keepRewrite`) closes it.
    editing.saveRewrite("m-other", "", "Original text", "v1");
    editing.keepRewrite(
      {
        id: "m-other",
        said: "Original text",
        walked: false,
        land: () => {},
        saved: () => {},
        back: () => {},
        closed: ({ discard }) => editing.closeRewrite("m-other", { discard }),
      },
      { notice: () => {}, announce: () => {} },
    );
    assert.equal(loadDraft(rewriteContext("m-other")), null);

    // Releasing from a non-owning surface leaves the panel's edit untouched.
    editing.openRewrite("m-panel", "panel", "thread-3");
    editing.saveRewrite("m-panel", "Edited in panel", "Original", "v1");
    editing.releaseRewrite("m-panel", "diff-seat");
    assert.equal(ownerOf("m-panel")?.owner, "panel");
  } finally {
    for (const id of ["m-same", "m-other", "m-panel"]) {
      editing.closeRewrite(id, { discard: true });
      clearDraft(rewriteContext(id));
    }
  }
});

test("openedRewrite detects stale bases, holdShown preserves editor text, and Discard clears caret and falls back", () => {
  const id = "m-conflict";
  const ctx = rewriteContext(id);
  const priorReply = "reply:prior-writing";
  const editor = document.createElement("textarea");
  const holder = document.createElement("div");
  const box = document.createElement("div");
  box.className = "lf-msg-editor";
  const leafText = document.createElement("leaf-text");
  Object.defineProperty(leafText, "value", { value: "Saved in B.", writable: true });
  box.append(leafText);
  holder.append(box);
  document.body.append(editor, holder);
  const unregister = registerDraftEditor(ctx, { input: editor });
  /** @type {string[]} */
  const raised = [];
  const errors = /** @type {any} */ ({
    raiseError: (msg) => raised.push(msg),
  });

  try {
    // 1. Stale `over` base raises conflict error and rebases draft onto the latest base.
    saveDraft(ctx, "My kept rewrite", { over: "e1" });
    editing.openedRewrite(id, "Saved in A.", "e2", errors);
    assert.deepEqual(raised, [
      "This message changed since this edit began. It now says: “Saved in A.”",
    ]);
    assert.equal(loadDraft(ctx)?.payload?.over, "e2");

    // 2. Matching `over` base raises no conflict error.
    raised.length = 0;
    saveDraft(ctx, "My kept rewrite", { over: "e3" });
    editing.openedRewrite(id, "Admitted text.", "e3", errors);
    assert.deepEqual(raised, []);
    assert.equal(loadDraft(ctx)?.payload?.over, "e3");

    // 3. Empty draft is cleared on open so the box opens on the message's own words.
    saveDraft(ctx, "", { over: "e3" });
    editing.openedRewrite(id, "Current words.", "e3", errors);
    assert.equal(loadDraft(ctx), null);

    // 4. holdShown keeps the words displayed in the editor if another tab cleared the draft.
    editing.holdShown(id, "Saved in A.", "e2", holder);
    assert.equal(loadDraft(ctx)?.text, "Saved in B.");
    assert.equal(loadDraft(ctx)?.payload?.over, "e2");

    // 5. Discarding a rewrite clears its saved caret and promotes the earlier writing place.
    saveDraft(priorReply, "A reply in progress");
    rememberWriting(null, priorReply);
    saveDraft(ctx, "Draft with caret", { over: "e2" });
    editor.value = "Draft with caret";
    editor.setSelectionRange(5, 5);
    editor.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    assert.deepEqual(savedWritingSelection(ctx), [5, 5, "none"]);
    assert.equal(currentWritingPlace()?.context, ctx);

    editing.openRewrite(id, "panel", "t-conflict");
    editing.closeRewrite(id, { discard: true });
    assert.equal(loadDraft(ctx), null);
    assert.equal(savedWritingSelection(ctx), null);
    assert.equal(currentWritingPlace()?.context, priorReply);
  } finally {
    unregister();
    editor.remove();
    holder.remove();
    editing.closeRewrite(id, { discard: true });
    clearDraft(ctx);
    clearDraft(priorReply);
  }
});

test("sendRewrite posts empty deletion, keeps original base over concurrent edits, and enterRewrite restores kept caret", async () => {
  const id = "m-send";
  const ctx = rewriteContext(id);
  /** @type {Array<{ text: string, options: any }>} */
  const sent = [];
  /** @type {string[]} */
  const announced = [];
  const notifications = /** @type {any} */ ({
    notice: () => {},
    announce: (msg) => announced.push(msg),
  });
  const send = (text, options) => {
    sent.push({ text, options });
    return Promise.resolve({ id: `ed-${sent.length}`, kind: "edit", text });
  };
  const ending = (said) => ({
    id,
    said,
    walked: false,
    land: () => {},
    saved: () => {},
    back: () => {},
    closed: ({ discard }) => editing.closeRewrite(id, { discard }),
  });

  // Mount a minimal rewrite editor DOM for enterRewrite caret assertions.
  const host = document.createElement("div");
  const input = document.createElement("leaf-text");
  let selection = [0, 0];
  let value = "Kept rewrite words";
  Object.defineProperty(input, "value", {
    get: () => value,
    set: (next) => {
      value = next;
    },
  });
  input.setSelectionRange = (start, end) => {
    selection = [start, end];
  };
  input.focus = () => {};
  const foot = document.createElement("div");
  foot.className = "lf-msg-edit-foot";
  host.append(input, foot);
  document.body.append(host);
  const unregister = registerDraftEditor(ctx, { input });

  try {
    // 1. Emptying a message (whitespace-only or empty) posts "" to delete it and announces deletion.
    editing.openRewrite(id, "panel", "t-send");
    editing.saveRewrite(id, "   ", "Original words.", "v1");
    await editing.sendRewrite(ending("Original words."), "v1", send, notifications);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].text, "");
    assert.equal(sent[0].options.base, "v1");
    assert.equal(announced.at(-1), "Message deleted");

    // 2. A rewrite drafted against "v1" still sends base "v1" when the message has since moved to "v2",
    //    so the server detects the concurrent edit instead of silently overwriting it.
    sent.length = 0;
    editing.openRewrite(id, "panel", "t-send");
    editing.saveRewrite(id, "Second tab edit.", "Original words.", "v1");
    await editing.sendRewrite(ending("Original words."), "v2", send, notifications);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].text, "Second tab edit.");
    assert.equal(sent[0].options.base, "v1");

    // 3. Reopening a kept edit restores the saved caret via enterRewrite; without one it lands at the end.
    saveDraft(ctx, "Kept rewrite words", { over: "v2" });
    value = "Kept rewrite words";
    Object.defineProperty(input, "selectionStart", { value: 2, configurable: true });
    Object.defineProperty(input, "selectionEnd", { value: 5, configurable: true });
    Object.defineProperty(input, "selectionDirection", {
      value: "forward",
      configurable: true,
    });
    input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    editing.openRewrite(id, "panel", "t-send");
    const stopKept = editing.enterRewrite(id, host, () => {});
    stopKept();
    assert.deepEqual(selection, [2, 5]);

    editing.closeRewrite(id, { discard: true });
    editing.openRewrite(id, "panel", "t-send");
    const stopFresh = editing.enterRewrite(id, host, () => {});
    stopFresh();
    assert.deepEqual(selection, [value.length, value.length]);
  } finally {
    unregister();
    host.remove();
    editing.closeRewrite(id, { discard: true });
    clearDraft(ctx);
  }
});
