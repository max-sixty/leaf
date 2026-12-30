import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Atom, Component, Effect, Exit, Scope } from "/vendor/effect-ui.js";
import "./boot.mjs";
import {
  AlreadyResolved,
  CardSource,
  ResolutionPress,
  ThreadCard,
} from "/runtime/records/thread/card.js";
import { ShowHeld, ThreadPlaces } from "/runtime/records/thread/held-news.js";
import { OpenFirstUnread } from "/runtime/records/thread/read.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { mountRoot } from "/runtime/readings/effect-root.js";
import { documentContextFor } from "/runtime/base/document-context.js";
import {
  ALONE,
  ThreadMessage,
  transcriptRows,
} from "/runtime/records/thread/transcript.js";
import * as editing from "/runtime/records/thread/message-edit.js";
import {
  authoredChange,
  prepareAuthoredMessage,
} from "/runtime/records/thread/messages.js";
import { seatLayer } from "/runtime/host/widget-seat.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { defineTestWidget } from "./test-widgets.mjs";
import { Options } from "../../packages/default/widgets/lf-options.js";
import { servedGestureCases } from "../served.mjs";
import { readAtom } from "/runtime/base/state-atom.js";
import { scopesNamed } from "/runtime/dom/keyboard/key-scopes.js";
import { whenApplicationPresented } from "/runtime/state/semantic-state.js";
import { mountChrome } from "./chrome-root.mjs";
import { mountCard, serveThreads } from "./seated-threads.mjs";
import { settled as drawn, turns } from "./timing.mjs";

// The acts a card drawn alone takes (`ThreadActions`): none the cases below press.
const cardCommands = {
  reply: { actions: {} },
  reaction: { actions: {} },
  resolution: {},
};
// The user's comment `text` opening the thread `id` about the element `section` names.
const opening = (id, section, text = "Why this?") => ({
  id,
  kind: "comment",
  author: "user",
  text,
  anchor: { element: section },
  seq: 1,
  ts: "2026-12-02T12:00:00+00:00",
});
// The page's part `id`, under the heading `heading`, holding `words`.
const pagePart = (id, heading = "Part", words = "Words") => {
  document.body.innerHTML = `<main><section id="${id}"><h2>${heading}</h2><p>${words}</p></section></main>`;
};

test("a thread card keeps the user on its resolution control as the thread resolves and reopens", async () => {
  pagePart("card-settle");
  const [thread] = serveThreads("card-settle", [
    { messages: [opening("settle", "card-settle")] },
  ]);
  const card = mountCard(thread.key, cardCommands);
  try {
    await turns();
    const button = card.host.querySelector(".lf-resolve");
    assert.ok(button, "an open thread offers Resolve");
    button.focus();
    serveThreads("card-settle", [
      { messages: [opening("settle", "card-settle")], resolved: true },
    ]);
    await turns();
    assert.equal(card.host.querySelector(".lf-resolve, .lf-reopen"), button);
    assert.equal(document.activeElement, button);
    assert.equal(button.getAttribute("aria-label"), "Reopen");
    serveThreads("card-settle", [{ messages: [opening("settle", "card-settle")] }]);
    await turns();
    assert.equal(card.host.querySelector(".lf-resolve, .lf-reopen"), button);
    assert.equal(document.activeElement, button);
    assert.equal(button.getAttribute("aria-label"), "Resolve thread");
  } finally {
    card.end();
    document.body.replaceChildren();
  }
});

test("a thread card names its thread by the opening of its name, not its whole first message", async () => {
  // An untitled thread's name is its first message, which the card reads next.
  const words =
    "The CLI exiting does not mean its background children have stopped. They could " +
    "still replace an output while we read it. Make an empty sandbox a precondition.";
  pagePart("card-name");
  for (const [fields, said] of [
    [{ title: "Sandbox export" }, "Thread, Sandbox export"],
    [{}, "Thread, The CLI exiting does not mean its background children have…"],
  ]) {
    const [thread] = serveThreads("card-name", [
      { messages: [opening("named", "card-name", words)], ...fields },
    ]);
    const card = mountCard(thread.key, cardCommands);
    try {
      await turns();
      const node = card.host.querySelector(".lf-page-thread");
      assert.equal(node.getAttribute("role"), "group");
      assert.equal(node.getAttribute("aria-label"), said);
    } finally {
      card.end();
    }
  }
  document.body.replaceChildren();
});

// The quote names where its words stand by reading the page, which can change with
// nothing about the thread or its placement changing, as a heading renamed under it.
// The card follows the page once placement places the thread again, as a draw that can
// move an anchor asks it to (records/thread/anchor-placement.js, `placeAgain`), without
// a paint of its own.
test("a thread card's quote follows a renamed heading once placement places it again", async () => {
  const { placeAgain } = await import("/runtime/records/thread/anchor-placement.js");
  pagePart("quoted-part", "First");
  const heading = document.querySelector("#quoted-part h2");
  const [thread] = serveThreads("quoted-part", [
    { messages: [opening("renamed", "quoted-part")] },
  ]);
  const card = mountCard(thread.key, cardCommands);
  const label = () => card.host.querySelector(".lf-quote-label")?.textContent ?? "";
  try {
    await turns();
    assert.match(label(), /First/);
    heading.textContent = "Second";
    placeAgain();
    await turns();
    assert.match(label(), /Second/);
  } finally {
    card.end();
    document.body.replaceChildren();
  }
});

// The card quotes the words its thread is about where placement puts them, and follows
// placement as the words leave the page, without the page being presented again.
test("a thread card's quote follows placement as the quoted words leave the page", async () => {
  const { placeAgain } = await import("/runtime/records/thread/anchor-placement.js");
  pagePart("quoted-words", "Part", "Alpha words");
  const [thread] = serveThreads("quoted-words", [
    {
      messages: [opening("placed", "quoted-words", "Why Alpha?")],
      anchor: { element: "quoted-words", quote: "Alpha" },
    },
  ]);
  const card = mountCard(thread.key, cardCommands);
  const status = () => card.host.querySelector(".lf-anchor-status")?.textContent ?? "";
  try {
    placeAgain();
    await turns();
    assert.equal(card.host.querySelector(".lf-thread-quote")?.textContent, "Alpha");
    assert.equal(status(), "");
    document.querySelector("#quoted-words p").textContent = "Other words";
    await turns();
    assert.notEqual(status(), "");
  } finally {
    card.end();
    document.body.replaceChildren();
  }
});

// A summary folds the messages it covers until the user opens it, by its press or by a
// find reaching a covered message's words, or by a rewrite of a covered message of
// theirs. The choice is the thread's, so the thread's next card shows the fold as the
// user left it.
test("a fold the user opens or closes stays as they left it, and a find or a rewrite inside opens it", async () => {
  const { openRewriteAt } = await import("/runtime/records/thread/message-edit.js");
  pagePart("card-folds");
  const said = (id, seq, author, text) => ({
    id,
    seq,
    kind: seq === 1 ? "comment" : "reply",
    author,
    text,
    ts: "2026-12-02T12:00:00+00:00",
    ...(seq === 1 ? { anchor: { element: "card-folds" } } : { parent: "f1" }),
  });
  const [thread] = serveThreads("card-folds", [
    {
      messages: [
        said("f1", 1, "user", "Which option?"),
        said("f2", 2, "agent", "The first."),
        said("f3", 3, "user", "Why?"),
      ],
      summaries: [
        {
          id: "s1",
          seq: 4,
          from: "f2",
          through: "f3",
          covers: ["f2", "f3"],
          text: "Settled on the first option.",
        },
      ],
    },
  ]);
  let card = mountCard(thread.key, cardCommands);
  const toggle = () => card.host.querySelector('[data-lf-summary-toggle="s1"]');
  const open = () => toggle().getAttribute("aria-expanded") === "true";
  const covered = () => card.host.querySelector('[data-lf-message="f2"]');
  try {
    await turns();
    assert.equal(open(), false, "a summary starts folded");
    assert.equal(covered().getAttribute("hidden"), "until-found");
    toggle().click();
    await turns();
    assert.equal(open(), true);
    assert.equal(covered().hasAttribute("hidden"), false);
    assert.equal(document.activeElement, toggle(), "the press lands on the toggle");
    // The thread's next card shows the fold as the user left it.
    card.end();
    card = mountCard(thread.key, cardCommands);
    await turns();
    assert.equal(open(), true);
    toggle().click();
    await turns();
    assert.equal(open(), false);
    covered().dispatchEvent(new Event("beforematch"));
    await turns();
    assert.equal(open(), true, "a find reaching a covered message opens its fold");
    toggle().click();
    await turns();
    assert.equal(open(), false);
    void openRewriteAt(
      card.host.querySelector('[data-lf-message="f3"]'),
      "f3",
      thread.key,
    );
    await turns();
    assert.equal(open(), true, "a rewrite of a covered message opens its fold");
  } finally {
    card.end();
    document.body.replaceChildren();
  }
});

const previewCommands = {
  reply: { actions: {} },
  reaction: { actions: {} },
  resolution: {},
  openThread() {},
  showTask() {},
};

// The opening a card records and the reading that puts its thread in the card, as the
// thread's destinations do where a card can stand (records/thread/destination.js).
// The margin's chrome drawing the card, as the document's root draws it
// (annotations/margin-chrome.js), with the card's feature provided.
const mountPreview = async (preview) => {
  const { MarginChrome } = await import("/runtime/annotations/margin-chrome.js");
  const { Component, Html, Layer, Schema } = await import("/vendor/effect-ui.js");
  // The margin's chrome draws the rail after the card; these tests draw the card alone.
  const NoRail = Html.component({
    name: "TestRail",
    props: Schema.Struct({}),
    model: Schema.Null,
    message: Schema.Never,
  }).make({ init: () => null, update: {}, view: (h) => h.span });
  const Margin = Html.component({
    name: "TestMargin",
    props: Schema.Struct({}),
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      MarginChrome.render(h, { key: "margin", props: {}, fallback: () => h.span }),
  });
  const host = document.createElement("div");
  document.body.append(host);
  const view = mountChrome(
    Component.provide(Margin, preview.chrome(NoRail, [], Layer.empty)),
    host,
    Atom.make({}),
  );
  await drawn();
  return () => {
    view.close();
    host.remove();
  };
};
const cardOpening = async () => {
  const { createStateAtom } = await import("/runtime/base/state-atom.js");
  const opened = createStateAtom(null);
  return {
    drawn: (get) => {
      const key = get(opened.atom);
      return key && { key, id: key, at: "card", placed: false };
    },
    opening: {
      record: (key) => opened.set(key),
      release: (key) => {
        if (opened.peek() === key) opened.set(null);
      },
    },
  };
};
const previewThread = (id, attempt = id) => ({
  id,
  key: attempt,
  root: { id, attempt, about: null, text: id, author: "user" },
  anchor: null,
  title: null,
  resolved: null,
  msgs: [],
  turns: [],
  questions: [],
  tasks: [],
  summaries: [],
  unread: [],
  workflows: [],
});

// A rewrite emptied of words deletes its message (message-edit.js), so its Save turns to
// Delete and stays live, among the message's head controls after Discard, rather than
// Save drawn live and doing nothing.
test("a rewrite's Save shares the message's head with Discard, and turns to Delete once emptied", async () => {
  const { openRewriteAt } = await import("/runtime/records/thread/message-edit.js");
  const { type } = await import("./comment-fields.mjs");
  pagePart("card-rewrite");
  const [thread] = serveThreads("card-rewrite", [
    { messages: [opening("rewritten", "card-rewrite", "Original words")] },
  ]);
  const card = mountCard(thread.key, cardCommands);
  try {
    await turns();
    void openRewriteAt(
      card.host.querySelector('[data-lf-message="rewritten"]'),
      "rewritten",
      thread.key,
    );
    await turns();
    const actions = card.host.querySelector(".lf-msg-edit-actions");
    const editor = card.host.querySelector(".lf-msg-editor leaf-text");
    assert.ok(actions && editor);
    const save = () => actions.querySelector(".lf-msg-edit-save");
    const symbol = () =>
      save()?.querySelector(":scope > svg[data-lf-symbol]")?.dataset.lfSymbol;
    assert.equal(
      actions.firstElementChild,
      actions.querySelector(".lf-msg-edit-cancel"),
    );
    assert.equal(save()?.getAttribute("aria-label"), "Save");
    assert.equal(symbol(), "save");
    type(editor, "");
    await turns();
    assert.equal(save()?.getAttribute("aria-label"), "Delete");
    assert.equal(symbol(), "delete");
    assert.equal(save()?.getAttribute("aria-disabled"), "false");
    assert.equal(
      actions.firstElementChild,
      actions.querySelector(".lf-msg-edit-cancel"),
    );
    assert.equal(card.host.querySelector(".lf-msg-editor leaf-text"), editor);
  } finally {
    card.end();
    document.body.replaceChildren();
  }
});

test("a thread preview mounts with nothing shown and no keys before any conversation is selected", async (t) => {
  const { CARD_SCOPE, createMarginCard } =
    await import("/runtime/annotations/annotation-overlay/margin-card.js");
  const { createStateAtom } = await import("/runtime/base/state-atom.js");
  const inventoryAtom = createStateAtom([]);
  const preview = createMarginCard({
    inventory: {
      targetFor: () => null,
      entryPoint: () => null,
      entryPlace: () => null,
    },
    inventoryAtom: inventoryAtom.atom,
    controlFor: () => null,
    threadCommands: previewCommands,
    placedAt: () => undefined,
    openPageThread() {},
    openInPanel() {},
    onClose() {},
    dismiss() {},
    ...(await cardOpening()),
  });
  const unmount = await mountPreview(preview);
  t.after(unmount);
  assert.equal(preview.isOpen(), false);
  assert.equal(preview.selection(readAtom), null);
  assert.ok(preview.element.hidden);
  assert.deepEqual(scopesNamed(readAtom, [CARD_SCOPE]), []);
});

test("the card's selection tracks open, switch without transient null, canonical-ID refresh, a step on from a thread the inventory drops, and close", async (t) => {
  const { createMarginCard } =
    await import("/runtime/annotations/annotation-overlay/margin-card.js");
  const { createStateAtom } = await import("/runtime/base/state-atom.js");
  const control = document.createElement("button");
  document.body.append(control);
  const inventoryAtom = createStateAtom([]);
  const reading = await cardOpening();
  const preview = createMarginCard({
    inventory: {
      targetFor: () => null,
      entryPoint: () => null,
      entryPlace: () => null,
    },
    inventoryAtom: inventoryAtom.atom,
    controlFor: () => control,
    threadCommands: previewCommands,
    placedAt: () => undefined,
    openPageThread() {},
    openInPanel() {},
    onClose() {},
    dismiss() {},
    ...reading,
  });
  const unmount = await mountPreview(preview);
  const seen = [];
  const stop = documentRuntime.registry.subscribe(
    Atom.make((get) => preview.selection(get)?.threadId ?? null),
    (id) => seen.push(id),
  );
  t.after(() => {
    stop();
    preview.close();
    unmount();
    control.remove();
  });

  const makeItem = (key, id, attempt = key) => ({
    id: `comment:${key}`,
    kind: "comment",
    thread: previewThread(id, attempt),
  });
  const makeEntry = (key, items) => ({
    key,
    targetId: "",
    title: key,
    choices: [{ key: "comment", kind: "comment", items, text: "" }],
  });

  const itemA = makeItem("k-a", "t-a");
  const itemB = makeItem("k-b", "t-b");
  const itemBCanonical = makeItem("k-b", "t-b-server");
  const itemC = makeItem("k-c", "t-c");
  const entryA = makeEntry("e1", [itemA]);
  const entryB = makeEntry("e2", [itemB]);
  const entryBCanonical = makeEntry("e2", [itemBCanonical, itemC]);

  inventoryAtom.set([entryA, entryB]);
  preview.show({ entry: entryA, choice: entryA.choices[0], reader: "card" });
  preview.show({ entry: entryB, choice: entryB.choices[0], reader: "card" });
  inventoryAtom.set([entryA, entryBCanonical]);
  // Resolve moves the card on in the batch that commits the inventory without the
  // thread it showed (margin-projection.js, `followCard`): the opening steps on to the
  // next thread at the place (destination.js, `leaveMargin`), and the card's place
  // follows it.
  const shown = preview.intent();
  Atom.batch(() => {
    inventoryAtom.set([entryA, makeEntry("e2", [itemC])]);
    reading.opening.record("k-c");
    preview.setIntent({ ...shown, threadKey: "k-c", index: 0 }, false);
  });
  preview.close();

  assert.deepEqual(seen, ["t-a", "t-b", "t-b-server", "t-c", null]);
});

// A key asking whether the user is on the entry the card hangs from reads what the card
// shows through `get` (`onOpener`), so it follows the card onto another control.
test("what the card shows follows it as it opens, hangs from another control and closes", async (t) => {
  const { createMarginCard } =
    await import("/runtime/annotations/annotation-overlay/margin-card.js");
  const { createStateAtom } = await import("/runtime/base/state-atom.js");
  const first = document.createElement("button");
  const second = document.createElement("button");
  document.body.append(first, second);
  const controlAtom = createStateAtom(first);
  const item = {
    id: "comment:k",
    kind: "comment",
    thread: previewThread("t"),
  };
  const entry = {
    key: "e",
    targetId: "",
    title: "e",
    choices: [{ key: "comment", kind: "comment", items: [item], text: "" }],
  };
  const inventoryAtom = createStateAtom([entry]);
  const preview = createMarginCard({
    inventory: {
      targetFor: () => null,
      entryPoint: () => null,
      entryPlace: () => null,
    },
    inventoryAtom: inventoryAtom.atom,
    controlFor: (get) => get(controlAtom.atom),
    threadCommands: previewCommands,
    placedAt: () => undefined,
    openPageThread() {},
    openInPanel() {},
    onClose() {},
    dismiss() {},
    ...(await cardOpening()),
  });
  const unmount = await mountPreview(preview);
  const controls = [];
  const stop = documentRuntime.registry.subscribe(
    Atom.make((get) => preview.opener(get)),
    (control) => controls.push(control),
    { immediate: true },
  );
  t.after(() => {
    stop();
    preview.close();
    unmount();
    first.remove();
    second.remove();
  });
  preview.show({ entry, choice: entry.choices[0], reader: "card" });
  controlAtom.set(second);
  preview.close();
  assert.deepEqual(controls, [null, first, second, null]);
});

// A card opened again while the last one fades out stands inert until it is shown, and
// the user goes on to the entry it now hangs from.
test("a card opened again as the last one fades stands live once shown, beside its entry", async (t) => {
  const { createMarginCard } =
    await import("/runtime/annotations/annotation-overlay/margin-card.js");
  const { createStateAtom } = await import("/runtime/base/state-atom.js");
  const { focusDestination } = await import("/runtime/dom/focus.js");
  const control = document.createElement("button");
  document.body.append(control);
  const controlAtom = createStateAtom(control);
  const item = {
    id: "comment:k",
    kind: "comment",
    thread: previewThread("t"),
  };
  const entry = {
    key: "e",
    targetId: "",
    title: "e",
    choices: [{ key: "comment", kind: "comment", items: [item], text: "" }],
  };
  const inventoryAtom = createStateAtom([entry]);
  const preview = createMarginCard({
    inventory: {
      targetFor: () => null,
      entryPoint: () => null,
      entryPlace: () => null,
    },
    inventoryAtom: inventoryAtom.atom,
    controlFor: (get) => get(controlAtom.atom),
    threadCommands: previewCommands,
    placedAt: () => undefined,
    openPageThread() {},
    openInPanel() {},
    onClose() {},
    dismiss() {},
    ...(await cardOpening()),
  });
  const unmount = await mountPreview(preview);
  // The card's fade out, which holds it shown and inert until it ends.
  const Transition = (globalThis.CSSTransition ??= class CSSTransition {});
  let faded = () => {};
  const fade = Object.assign(Object.create(Transition.prototype), {
    transitionProperty: "opacity",
    finished: new Promise((resolve) => (faded = resolve)),
  });
  t.after(() => {
    faded();
    preview.close();
    unmount();
    control.remove();
  });
  focusDestination(control, "move");
  preview.show({ entry, choice: entry.choices[0], reader: "card" });
  await drawn();
  preview.element.getAnimations = () => [fade];
  preview.close();
  await drawn();
  assert.ok(preview.element.inert, "the card fades out inert");
  // The entry drawn again as the card opens, as a margin's paint draws it, which the
  // card hangs from and the user goes on to.
  const next = document.createElement("button");
  document.body.append(next);
  t.after(() => next.remove());
  preview.show({
    entry,
    choice: entry.choices[0],
    reader: "card",
    prepare: () => {
      controlAtom.set(next);
      return next;
    },
  });
  await drawn();
  assert.equal(document.activeElement, next);
  assert.equal(preview.element.inert, false);
});

test("pressing a slotted notice press or row chrome begins no reply, and a press on its editor or beginReplyAt does", async (t) => {
  const { beginReplyAt, dismissReply, replyIsEditing } =
    await import("/runtime/records/thread/replies.js");
  const { ReplyBox } = await import("/runtime/records/thread/reply-box.js");

  // A thread's reply box, as a surface draws it, with a press at its field's end, as
  // the field slots one there (Show on page, Reopen, Undo).
  const mountReply = async (key) => {
    const host = document.createElement("div");
    document.body.append(host);
    const view = mountChrome(ReplyBox, host, Atom.make({ thread: key, hint: "Reply" }));
    await view.committed();
    const input = host.querySelector("leaf-text");
    const restPress = document.createElement("span");
    restPress.setAttribute("slot", "end");
    input.append(restPress);
    return {
      row: host.querySelector(".lf-thread-reply"),
      input,
      restPress,
      teardown: () => {
        view.close();
        host.remove();
      },
    };
  };

  // Pressing a slotted field-end control or the outer row must not begin a reply.
  const key = "reply-dictation-begin";
  const first = await mountReply(key);
  t.after(() => {
    dismissReply(key);
    first.teardown();
  });
  first.restPress.dispatchEvent(
    new PointerEvent("pointerdown", { bubbles: true, isPrimary: true }),
  );
  first.row.dispatchEvent(
    new PointerEvent("pointerdown", { bubbles: true, isPrimary: true }),
  );
  assert.equal(replyIsEditing(readAtom, key), false);

  // A command taking the user into the box, as Dictate's, begins it.
  beginReplyAt(first.input);
  assert.equal(replyIsEditing(readAtom, key), true);

  // Pressing the editor itself begins one.
  const editorKey = "reply-editor-press";
  const third = await mountReply(editorKey);
  t.after(() => {
    dismissReply(editorKey);
    third.teardown();
  });
  third.input.dispatchEvent(
    new PointerEvent("pointerdown", { bubbles: true, isPrimary: true }),
  );
  assert.equal(replyIsEditing(readAtom, editorKey), true);
});

test("the page presents a thread message once its code is dressed, and again after an edit", async (t) => {
  const host = document.createElement("div");
  document.body.append(host);
  const propsOf = (html) => ({
    message: {
      key: "m1",
      id: "m1",
      thread: "t1",
      by: "agent",
      author: "agent",
      version: 1,
      text: "Hello",
      markdown: "Hello",
      editable: false,
      reactions: null,
      body: {
        kind: "prose",
        authored: false,
        html,
        links: [],
        codeBlocks: [],
        plainText: "",
      },
    },
    place: ALONE,
    folded: false,
    arrived: false,
    news: null,
    copying: null,
    keys: null,
  });
  const scope = Scope.makeUnsafe();
  const root = Effect.runSync(
    mountRoot(
      ThreadMessage,
      propsOf(
        '<pre style="--lf-code-block: 1"><code class="language-json">{"a": 1}\n</code></pre>',
      ),
      host,
    ).pipe(Effect.provideContext(documentContextFor(document)), Scope.provide(scope)),
  );
  t.after(() => {
    void Effect.runFork(Scope.close(scope, Exit.void));
    host.remove();
  });
  await drawn();
  await whenApplicationPresented();
  const hasTokensIn = (code) =>
    [...CSS.highlights].some(
      ([name, highlight]) =>
        name.startsWith("lf-syntax-") &&
        [...highlight].some((range) => code.contains(range.startContainer)),
    );
  const firstCode = host.querySelector(".lf-msg-text code");
  assert.equal(firstCode?.getAttribute("data-lf-syntax"), "json");
  assert.ok(firstCode && hasTokensIn(firstCode));

  root.setProps(
    propsOf(
      '<pre style="--lf-code-block: 1"><code class="language-json">{"c": 3}\n</code></pre>',
    ),
  );
  await drawn();
  await whenApplicationPresented();
  const editedCode = host.querySelector(".lf-msg-text code");
  assert.equal(editedCode?.textContent, '{"c": 3}\n');
  assert.equal(editedCode?.getAttribute("data-lf-syntax"), "json");
  assert.ok(editedCode && hasTokensIn(editedCode));
});

test("Story.explore: ThreadCard arrival, deduplicated Shown/OfferedUnread, surface ReplyChanged, and resolution routing invariants", () => {
  const reading = {
    key: "k1",
    id: "t1",
    name: "Thread one",
    resolved: false,
    resolvedBy: null,
    leading: null,
    attempt: "",
    source: { id: "t1", unread: [] },
    messages: [],
    summaries: [],
    keptOpen: [],
    working: null,
    news: null,
  };
  const shown = { ...reading, held: false };
  const places = {
    places: {
      margin: { seen: true, standing: reading, shown },
      panel: { seen: false, standing: reading, shown },
    },
  };
  const cardCmds = [
    [{ name: "ThreadCard.viewDrawn" }, { success: () => [Component.noop] }],
    [{ name: "ThreadCard.landInReply" }, { success: () => [Component.noop] }],
    [{ name: "ThreadCard.editMessage" }, { success: () => [Component.noop] }],
    [OpenFirstUnread, { success: () => [Component.noop] }],
    [ShowHeld, { success: () => [Component.noop] }],
    [AlreadyResolved, { success: () => [Component.noop] }],
    [ResolutionPress, { success: () => [Component.noop] }],
  ];

  for (const surface of ["margin", "panel"]) {
    const explored = Story.explore(
      ThreadCard,
      { thread: "k1", surface, folded: false },
      {
        shared: [
          [CardSource, { reading, quote: null, held: null }],
          [ThreadPlaces, places],
        ],
        messages: [
          { _tag: "Viewed" },
          { _tag: "PlacesChanged" },
          { _tag: "UnreadSeat", offered: true },
          { _tag: "UnreadSeat", offered: false },
          { _tag: "Awaits", stands: true },
          { _tag: "Awaits", stands: false },
          { _tag: "Heard", event: { _tag: "PressedNewReply" } },
          { _tag: "Heard", event: { _tag: "RequestedJump", to: "end" } },
          { _tag: "Heard", event: { _tag: "RequestedResolution", reopen: false } },
          { _tag: "Heard", event: { _tag: "RequestedResolution", reopen: true } },
          { _tag: "Heard", event: { _tag: "RequestedAlreadyResolved" } },
          { _tag: "Heard", event: { _tag: "RequestedNews" } },
          { _tag: "Heard", event: { _tag: "ReplyChanged" } },
          {
            _tag: "Heard",
            event: { _tag: "ReplySent", foot: { foot: 200, within: 40 } },
          },
        ],
        commands: cardCmds,
        transition: ({ before, message, after }) => {
          // arrived is strictly monotonic (false -> true).
          if (before.arrived) assert.equal(after.arrived, true);
          // asked.n and sent.n strictly advance when set.
          if (before.asked !== null) {
            assert.ok(after.asked !== null && after.asked.n >= before.asked.n);
          }
          if (before.sent !== null) {
            assert.ok(after.sent !== null && after.sent.n >= before.sent.n);
          }
        },
        invariant: ({ emitted, pending }) => {
          // Only floating margin cards forward ReplyChanged to resize their frame.
          if (surface !== "margin") {
            assert.equal(
              emitted.some((e) => e._tag === "ReplyChanged"),
              false,
              `${surface} card never emits ReplyChanged`,
            );
          }
          // Every ResolutionPress command carries this card's exact key, id, and surface.
          for (const { command } of pending) {
            if (command.name !== ResolutionPress.key) continue;
            assert.equal(command.args.key, "k1");
            assert.equal(command.args.id, "t1");
            assert.equal(command.args.surface, surface);
            assert.equal(typeof command.args.reopen, "boolean");
          }
        },
        depth: 3,
      },
    );
    assert.ok(
      explored.states > 40,
      `explored ${explored.states} ThreadCard (${surface}) states`,
    );
  }
});

test("an agent edit swapping plain text and widget islands keeps the exact .lf-msg DOM node", async (t) => {
  const { registry } = servedGestureCases();
  const optionsRegistry = {
    ...registry,
    $modules: { "lf-options": "widgets/lf-options.js" },
  };
  adoptRegistry(optionsRegistry);
  defineTestWidget("lf-options", Options, { kept: ["settledOpen"] });
  const host = document.createElement("div");
  document.body.append(host);
  const SeatedMessage = Component.provide(ThreadMessage, seatLayer);
  const makeMsg = (text, version, html = false) => {
    const raw = {
      id: "m-swap",
      author: "agent",
      text,
      ...(html ? { html: true } : {}),
    };
    const prepared = html ? prepareAuthoredMessage(raw, "t-swap") : null;
    if (prepared) authoredChange([{ message: raw, prepared }]).commit();
    return {
      message: {
        key: "m-swap",
        id: "m-swap",
        thread: "t-swap",
        by: "agent",
        author: "agent",
        version,
        markdown: text,
        editable: false,
        reactions: null,
        body: prepared
          ? {
              kind: "authored",
              authored: true,
              html: "",
              links: [],
              codeBlocks: [],
              plainText: prepared.body.text,
              document: prepared.body.document,
            }
          : {
              kind: "prose",
              authored: false,
              html: `<p>${text}</p>`,
              links: [],
              codeBlocks: [],
              plainText: text,
            },
      },
      place: ALONE,
      folded: false,
      arrived: false,
      news: null,
      copying: null,
      keys: null,
    };
  };
  const scope = Scope.makeUnsafe();
  const root = Effect.runSync(
    mountRoot(SeatedMessage, makeMsg("Plain first", 1, false), host).pipe(
      Effect.provideContext(documentContextFor(document)),
      Scope.provide(scope),
    ),
  );
  t.after(() => {
    authoredChange([{ message: { id: "m-swap" }, prepared: null }]).commit();
    void Effect.runFork(Scope.close(scope, Exit.void));
    host.remove();
  });
  await drawn();
  await whenApplicationPresented();
  const initialNode = host.querySelector('.lf-msg[data-lf-message="m-swap"]');
  assert.ok(initialNode);
  assert.equal(initialNode.querySelector("lf-options"), null);

  root.setProps(
    makeMsg(
      'Pick one.\n\n<lf-options id="reply-choice"><lf-option id="c1">One</lf-option></lf-options>',
      2,
      true,
    ),
  );
  await drawn();
  await whenApplicationPresented();
  assert.equal(host.querySelector('.lf-msg[data-lf-message="m-swap"]'), initialNode);
  assert.ok(initialNode.querySelector("#reply-choice"));

  root.setProps(
    makeMsg(
      'Pick another.\n\n<lf-options id="reply-later"><lf-option id="c2">Two</lf-option></lf-options>',
      3,
      true,
    ),
  );
  await drawn();
  await whenApplicationPresented();
  assert.equal(host.querySelector('.lf-msg[data-lf-message="m-swap"]'), initialNode);
  assert.equal(initialNode.querySelector("#reply-choice"), null);
  assert.ok(initialNode.querySelector("#reply-later"));

  authoredChange([{ message: { id: "m-swap" }, prepared: null }]).commit();
  root.setProps(makeMsg("Plain again", 4, false));
  await drawn();
  await whenApplicationPresented();
  assert.equal(host.querySelector('.lf-msg[data-lf-message="m-swap"]'), initialNode);
  assert.equal(initialNode.querySelector("lf-options"), null);
  assert.match(initialNode.textContent ?? "", /Plain again/);
});

test("ThreadMessage renders .lf-msg-leaves as plain text when unlinked and as a button when actionable, guards dblclick targets, and hides edit on deleted messages", async (t) => {
  const host = document.createElement("div");
  document.body.append(host);
  const baseProps = (overrides = {}) => ({
    message: {
      key: "m-leaf",
      id: "m-leaf",
      thread: "t-leaf",
      by: "agent",
      author: "agent",
      version: 1,
      text: "Hello",
      markdown: "Hello",
      editable: false,
      reactions: null,
      leaves: null,
      opens: "Open Tasks",
      body: {
        kind: "prose",
        authored: false,
        html: '<p>Hello</p><button class="lf-code-copy">Copy</button>',
        links: [],
        codeBlocks: [],
        plainText: "Hello",
      },
      ...overrides,
    },
    place: ALONE,
    folded: false,
    arrived: false,
    news: null,
    copying: { scope: "m-scope", of: "t-leaf", at: "t-scope", latest: true },
    keys: { thread: "t-scope", messages: "m-scope", of: "t-leaf", replies: false },
  });
  const scope = Scope.makeUnsafe();
  const root = Effect.runSync(
    mountRoot(
      ThreadMessage,
      baseProps({
        leaves: {
          word: { text: "Still to do", parts: [{ text: "Still to do" }] },
          task: null,
        },
      }),
      host,
    ).pipe(Effect.provideContext(documentContextFor(document)), Scope.provide(scope)),
  );
  t.after(() => {
    void Effect.runFork(Scope.close(scope, Exit.void));
    host.remove();
  });
  await drawn();
  // Unlinked goal waiting on child step: plain span, 0 buttons.
  assert.equal(host.querySelector(".lf-msg-leaves")?.localName, "span");
  assert.equal(host.querySelector("button.lf-msg-leaves"), null);

  // Unblocked goal: renders button with accessible name.
  root.setProps(
    baseProps({
      leaves: {
        word: { text: "Still to do", parts: [{ text: "Still to do" }] },
        task: "goal-1",
      },
    }),
  );
  await drawn();
  const btn = host.querySelector("button.lf-msg-leaves");
  assert.ok(btn);
  assert.equal(btn.getAttribute("aria-label"), "Still to do, Open Tasks");

  // Deleted user message renders .lf-msg-deleted with no edit button.
  root.setProps(
    baseProps({
      author: "user",
      by: "user",
      editable: true,
      leaves: null,
      body: {
        kind: "prose",
        authored: false,
        html: '<p class="body-p">Hello</p><button class="lf-code-copy">Copy</button>',
        links: [],
        codeBlocks: [],
        plainText: "Hello",
        text: "Hello",
      },
    }),
  );
  await drawn();
  // Double-clicking a code copy button or timestamp ignores edit; double-clicking body opens it.
  const ownerOf = () => readAtom(editing.RewriteOwner.family("m-leaf"));
  try {
    host
      .querySelector(".lf-code-copy")
      ?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    host
      .querySelector(".lf-msg-meta time")
      ?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await drawn();
    assert.equal(ownerOf(), null);
    host
      .querySelector(".body-p")
      ?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await drawn();
    assert.ok(ownerOf());
  } finally {
    editing.closeRewrite("m-leaf", { discard: true });
  }

  root.setProps(
    baseProps({
      author: "user",
      by: "user",
      editable: false,
      leaves: null,
      body: {
        kind: "deleted",
        authored: false,
        html: "",
        links: [],
        codeBlocks: [],
        plainText: "",
      },
    }),
  );
  await drawn();
  assert.ok(host.querySelector(".lf-msg-deleted"));
  assert.equal(host.querySelector(".lf-msg-edit"), null);
});

test("transcriptRows places a standing working face before later user turns, hides completed steps even under summaries, and preserves older answer beside newer live work", () => {
  const msg = (id, seq, extra = {}) => ({
    id,
    key: id,
    sequence: seq,
    author: "agent",
    by: "agent",
    timestamp: "2026-03-01T12:00:00Z",
    progress: false,
    body: { plainText: id },
    ...extra,
  });

  // 1. A standing progress step before a later user turn hosts the single live working face
  //    before the later user turn, with zero summary disclosures.
  const rows = transcriptRows(
    [
      msg("u1", 1, { author: "user", by: "user" }),
      msg("p2", 3, { progress: true, body: { plainText: "Newest step." } }),
      msg("u2", 4, { author: "user", by: "user" }),
    ],
    [],
    {
      position: 3,
      words: "Newest step",
      live: true,
      condition: null,
      who: "agent",
      timestamp: null,
      feedback: null,
    },
  );
  const faces = rows.filter((r) => r.kind === "face");
  assert.equal(faces.length, 1);
  assert.equal(faces[0].words, "Newest step");
  assert.ok(
    rows.indexOf(faces[0]) <
      rows.findIndex((r) => r.kind === "message" && r.message.id === "u2"),
    "working face stands before later user turn",
  );
  assert.equal(rows.filter((r) => r.kind === "summary").length, 0);

  // 2. Older answer to root stays a message while newer turn's live progress stays the single face.
  const interleaved = transcriptRows(
    [
      msg("root", 1, { author: "user", by: "user" }),
      msg("newer", 2, { author: "user", by: "user" }),
      msg("p-new", 3, { progress: true, body: { plainText: "Working on newer." } }),
      msg("ans-root", 4, { body: { plainText: "Answer to root." } }),
    ],
    [],
    {
      position: 3,
      words: "Working on newer",
      live: true,
      condition: null,
      who: "agent",
      timestamp: null,
      feedback: null,
    },
  );
  assert.ok(
    interleaved.some((r) => r.kind === "message" && r.message.id === "ans-root"),
  );
  const liveFaces = interleaved.filter((r) => r.kind === "face");
  assert.equal(liveFaces.length, 1);
  assert.equal(liveFaces[0].live, true);
  assert.equal(liveFaces[0].words, "Working on newer");
  assert.equal(
    interleaved.some((r) => r.kind === "message" && r.message.id === "p-new"),
    false,
  );

  // 3. Completed progress excluded from messages stays hidden even when a summary covers surrounding turns.
  const summarized = transcriptRows(
    [
      msg("u1", 1, { author: "user", by: "user" }),
      msg("a1", 3, { body: { plainText: "Done." } }),
    ],
    [{ id: "s1", covers: ["u1", "a1"], text: "Summary", label: "Work" }],
    null,
  );
  assert.equal(summarized.filter((r) => r.kind === "face").length, 0);
  assert.equal(summarized.filter((r) => r.kind === "summary").length, 1);
});

test("MessageKeys lists message.copy before message.link in the active message scope", async () => {
  const { MessageKeys, messageScopes, nameMessage } =
    await import("/runtime/records/thread/thread-keys.js");
  const { scopesNamed } = await import("/runtime/dom/keyboard/key-scopes.js");
  const { KEY_SCOPE } = await import("/runtime/dom/keyboard/key-location.js");
  const { focusDestination } = await import("/runtime/dom/focus.js");
  const host = document.createElement("div");
  host.dataset.lfThread = "t-keys";
  host.setAttribute(KEY_SCOPE, messageScopes("card"));
  const msgEl = document.createElement("div");
  msgEl.dataset.lfMessage = "m-keys";
  nameMessage(msgEl, "m-keys", "card");
  msgEl.tabIndex = -1;
  host.append(msgEl);
  document.body.append(host);
  focusDestination(msgEl, "move");
  const view = mountChrome(
    MessageKeys,
    msgEl,
    Atom.make({
      scope: "card",
      of: "t-keys",
      at: "",
      message: { id: "m-keys", key: "m-keys", copies: true, links: true },
      latest: true,
    }),
  );
  try {
    await view.committed();
    const scopes = scopesNamed(readAtom, messageScopes("card").split(" "));
    const active = scopes.find((s) => s.scope === "card");
    assert.ok(active, "card message scope is published");
    const commands = active.rows.map((r) => r.command);
    assert.ok(
      commands.indexOf("message.copy") >= 0 &&
        commands.indexOf("message.link") > commands.indexOf("message.copy"),
      `expected message.copy before message.link, got ${JSON.stringify(commands)}`,
    );
  } finally {
    view.close();
    host.remove();
  }
});
