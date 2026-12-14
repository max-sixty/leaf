import assert from "node:assert/strict";
import test from "node:test";
import { Atom, Effect, Exit, Scope } from "/vendor/effect-ui.js";
import "./boot.mjs";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { mountRoot } from "/runtime/readings/effect-root.js";
import { ALONE, ThreadMessage } from "/runtime/records/thread/transcript.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { OutsideScopes } from "/runtime/dom/keyboard/outside-keys.js";
import { whenApplicationPresented } from "/runtime/state/semantic-state.js";
import { mountCard, serveThreads, turns } from "./seated-threads.mjs";

// A task later, the draws queued now have committed.
const drawn = () => new Promise((committed) => setTimeout(committed));

// Every card draws its reply box; this stands in for the box's input wiring, which
// composing-input.test.mjs covers.
const wireInput = () =>
  Object.assign(() => {}, {
    value: () => "",
    button: () => null,
    load() {},
    closed: () => false,
    cancelDictation() {},
    writingAtom: Atom.make(false),
  });

// The acts a card drawn alone takes (`ThreadActions`): none the cases below press.
const cardCommands = {
  read: {
    observeMessage: () => () => {},
    observeFeedback: () => () => {},
    observeSummary: () => () => {},
    firstUnread: () => Promise.resolve(),
    afterPass() {},
  },
  reply: { wireInput, actions: {} },
  reaction: { registerSurface: () => ({ close() {}, toggle() {} }), actions: {} },
  settlement: {},
};
// The user's comment `text` opening the thread `id` about the element `section` names.
const opening = (id, section, text = "Why this?") => ({
  id,
  kind: "comment",
  author: "user",
  text,
  anchor: { section },
  seq: 1,
  ts: "2026-12-02T12:00:00+00:00",
});
// The page's part `id`, under the heading `heading`, holding `words`.
const pagePart = (id, heading = "Part", words = "Words") => {
  document.body.innerHTML = `<main><section id="${id}"><h2>${heading}</h2><p>${words}</p></section></main>`;
};

test("a thread card keeps the user on its settlement as the thread resolves and reopens", async () => {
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
// The card follows the page as it is presented, without a paint of its own.
test("a thread card's quote follows a renamed heading once the document is presented", async () => {
  const { presentDocument } = await import("/runtime/state/semantic-state.js");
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
    await presentDocument();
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
  const { presentDocument } = await import("/runtime/state/semantic-state.js");
  pagePart("quoted-words", "Part", "Alpha words");
  const [thread] = serveThreads("quoted-words", [
    {
      messages: [opening("placed", "quoted-words", "Why Alpha?")],
      anchor: { section: "quoted-words", quote: "Alpha" },
    },
  ]);
  const card = mountCard(thread.key, cardCommands);
  const status = () => card.host.querySelector(".lf-anchor-status")?.textContent ?? "";
  try {
    await presentDocument();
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
  const { openMessageEditIn } = await import("/runtime/records/thread/message-edit.js");
  pagePart("card-folds");
  const said = (id, seq, author, text) => ({
    id,
    seq,
    kind: seq === 1 ? "comment" : "reply",
    author,
    text,
    ts: "2026-12-02T12:00:00+00:00",
    ...(seq === 1 ? { anchor: { section: "card-folds" } } : { parent: "f1" }),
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
    void openMessageEditIn(card.host, "f3");
    await turns();
    assert.equal(open(), true, "a rewrite of a covered message opens its fold");
  } finally {
    card.end();
    document.body.replaceChildren();
  }
});

test("a primary reply forwards the field's live hint and accessible name callbacks", async () => {
  const { createReplyView } = await import("/runtime/records/thread/replies.js");
  const hintParts = () => ["Waiting on the agent"];
  const hintLead = () => ["Reply"];
  const accessibleName = () => "Reply to this thread";
  let inputOptions;
  const view = createReplyView(
    "hint-forwarding",
    {
      wireInput: (_input, options) => {
        inputOptions = options;
        return wireInput();
      },
    },
    { hintParts, hintLead, accessibleName },
  );
  try {
    assert.deepEqual(inputOptions.hintParts(), hintParts());
    assert.deepEqual(inputOptions.hintLead(), hintLead());
    assert.equal(inputOptions.accessibleName(), accessibleName());
  } finally {
    view.dispose();
  }
});

const previewCommands = {
  reply: { wireInput, actions: {} },
  read: {
    observeMessage: () => () => {},
    observeFeedback: () => () => {},
    observeSummary: () => () => {},
    firstUnread: () => Promise.resolve(),
    afterPass: () => {},
  },
  reaction: { registerSurface: () => () => {} },
  settlement: {},
  openThread() {},
  showTodo() {},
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
  obligations: [],
  summaries: [],
  unread: [],
  workflows: [],
});

test("a thread preview mounts with no thread's commands before any conversation is selected", async (t) => {
  const { createThreadPreview } =
    await import("/runtime/annotations/annotation-overlay/thread-preview.js");
  const { chromeForeground, chromeRoot } = await import("/runtime/base/chrome.js");
  const { createStateAtom } = await import("/runtime/base/state-atom.js");
  const inventoryAtom = createStateAtom([]);
  const preview = createThreadPreview({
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
  });
  assert.equal(preview.element, null);
  assert.equal(preview.isOpen(), false);
  assert.equal(preview.selection(readAtom), null);
  assert.equal(Atom.isWritable(preview.shownThreadAtom), false);
  assert.equal(documentRuntime.registry.get(preview.shownThreadAtom), null);
  chromeRoot.append(chromeForeground);
  preview.mount(() => {});
  t.after(() => {
    preview.element?.remove();
    chromeForeground.remove();
    chromeRoot.replaceChildren();
  });
  // With no thread selected, no thread's command stands.
  t.after(documentRuntime.registry.mount(OutsideScopes.atom));
  assert.deepEqual(
    documentRuntime.registry
      .get(OutsideScopes.atom)
      .flatMap(({ rows }) => rows.map(({ command }) => command))
      .filter((command) => command.startsWith("thread.")),
    [],
  );
});

test("thread preview shownThreadAtom tracks open, switch without transient null, canonical-ID refresh, and close", async (t) => {
  const { createThreadPreview } =
    await import("/runtime/annotations/annotation-overlay/thread-preview.js");
  const { chromeForeground, chromeRoot } = await import("/runtime/base/chrome.js");
  const { createStateAtom } = await import("/runtime/base/state-atom.js");
  const control = document.createElement("button");
  document.body.append(control);
  const inventoryAtom = createStateAtom([]);
  const preview = createThreadPreview({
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
  });
  chromeRoot.append(chromeForeground);
  preview.mount(() => {});
  const seen = [];
  const stop = documentRuntime.registry.subscribe(preview.shownThreadAtom, (id) => {
    seen.push(id);
  });
  t.after(() => {
    stop();
    preview.close();
    preview.element?.remove();
    chromeForeground.remove();
    chromeRoot.replaceChildren();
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
  const entryA = makeEntry("e1", [itemA]);
  const entryB = makeEntry("e2", [itemB]);
  const entryBCanonical = makeEntry("e2", [itemBCanonical]);

  inventoryAtom.set([entryA, entryB]);
  preview.show({ entry: entryA, choice: entryA.choices[0] });
  preview.show({ entry: entryB, choice: entryB.choices[0] });
  inventoryAtom.set([entryA, entryBCanonical]);
  preview.close();

  assert.deepEqual(seen, ["t-a", "t-b", "t-b-server", null]);
});

// A key asking whether the user is on the entry the card hangs from reads what the card
// shows through `get` (`onOpener`), so it follows the card onto another control.
// New reply's wait is the thread's, for the answer to the user's last turn
// (answers.ts, `answerWaitAtom`): a turn the user sends from any surface, as a primary
// reader's reply part, which no card hears, takes it away.
test("New reply's wait ends once the turn it answers is no longer the user's last", async () => {
  const { answerWaitAtom } = await import("/runtime/records/thread/answers.js");
  const { threadReadingAtom } = await import("/runtime/records/thread/thread-card.js");
  const { registry } = documentRuntime;
  pagePart("wait-turn");
  const said = (id, seq, author, text) => ({
    id,
    kind: "reply",
    author,
    parent: "wait",
    text,
    seq,
    ts: "2026-12-02T12:00:00+00:00",
  });
  const asked = [opening("wait", "wait-turn"), said("answer", 2, "agent", "Because.")];
  const [thread] = serveThreads("wait-turn", [{ messages: asked }]);
  const lastTurn = () =>
    registry
      .get(threadReadingAtom(thread.key))
      ?.messages.findLast((message) => message.author === "user")?.key;
  const answer = registry
    .get(threadReadingAtom(thread.key))
    ?.messages.find((message) => message.author === "agent")?.key;
  const turn = lastTurn();
  assert.ok(turn && answer);
  const wait = answerWaitAtom(thread.key);
  registry.set(wait, { message: answer, label: "New reply", turn });
  assert.equal(registry.get(wait)?.message, answer);
  serveThreads("wait-turn", [
    { messages: [...asked, said("next", 3, "user", "And?")] },
  ]);
  assert.notEqual(lastTurn(), turn);
  assert.equal(registry.get(wait), null);
});

// An answer is only a box's to place (answers.ts, `answering`): a card no box scrolls,
// as a seat, keeps its landings standing (reply-landing.ts, `keepThreadLanding`) while
// another surface's New reply waits for the thread's answer.
test("a card no box scrolls places no answer while another surface's New reply waits", async () => {
  const { answerWaitAtom, threadAnswers } =
    await import("/runtime/records/thread/answers.js");
  const { registry } = documentRuntime;
  pagePart("wait-seat");
  const said = {
    id: "answer",
    kind: "reply",
    author: "agent",
    parent: "seat",
    text: "Because.",
    seq: 2,
    ts: "2026-12-02T12:00:00+00:00",
  };
  const [thread] = serveThreads("wait-seat", [
    { messages: [opening("seat", "wait-seat"), said] },
  ]);
  const node = document.createElement("div");
  const answers = (box) =>
    threadAnswers({
      node: () => node,
      transcript: () => node,
      box: () => box,
      redraw: () => {},
      reply: () => null,
      wait: answerWaitAtom(thread.key),
      registry,
    });
  registry.set(answerWaitAtom(thread.key), {
    message: "answer",
    label: "New reply",
    turn: "seat",
  });
  assert.equal(answers(null).answering(), false, "a seat places no answer");
  assert.equal(answers(node).answering(), true, "a box places the answer it waits for");
});

test("what the card shows follows it as it opens, hangs from another control and closes", async (t) => {
  const { createThreadPreview } =
    await import("/runtime/annotations/annotation-overlay/thread-preview.js");
  const { chromeForeground, chromeRoot } = await import("/runtime/base/chrome.js");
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
  const preview = createThreadPreview({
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
  });
  chromeRoot.append(chromeForeground);
  preview.mount(() => {});
  const controls = [];
  const stop = documentRuntime.registry.subscribe(
    Atom.make((get) => preview.opener(get)),
    (control) => controls.push(control),
    { immediate: true },
  );
  t.after(() => {
    stop();
    preview.close();
    preview.element?.remove();
    chromeForeground.remove();
    chromeRoot.replaceChildren();
    first.remove();
    second.remove();
  });
  preview.show({ entry, choice: entry.choices[0] });
  controlAtom.set(second);
  preview.close();
  assert.deepEqual(controls, [null, first, second, null]);
});

// The entry's Tab into the card follows the card shown and the entry it hangs from
// (`openerRows`): a card opened on the entry the user is on, focus staying there, offers
// the step into it at once.
test("the entry under an opening card offers the step into it", async (t) => {
  const { createThreadPreview } =
    await import("/runtime/annotations/annotation-overlay/thread-preview.js");
  const { chromeForeground, chromeRoot } = await import("/runtime/base/chrome.js");
  const { createStateAtom } = await import("/runtime/base/state-atom.js");
  const { focusDestination } = await import("/runtime/dom/focus.js");
  const control = document.createElement("button");
  document.body.append(control);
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
  const preview = createThreadPreview({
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
  });
  chromeRoot.append(chromeForeground);
  preview.mount(() => {});
  // The margin holds the card beside its entries.
  document.body.append(preview.element);
  const offered = [];
  const stop = documentRuntime.registry.subscribe(
    Atom.make((get) => preview.openerRows(get)[0].does === "runs"),
    (offers) => offered.push(offers),
    { immediate: true },
  );
  t.after(() => {
    stop();
    preview.close();
    preview.element?.remove();
    chromeForeground.remove();
    chromeRoot.replaceChildren();
    control.remove();
  });
  focusDestination(control, "move");
  preview.show({ entry, choice: entry.choices[0] });
  await drawn();
  assert.equal(offered.at(-1), true);
  preview.close();
  await drawn();
  assert.equal(offered.at(-1), false);
});

// A card opened again while the last one fades out stands inert until it is shown, and
// the step into it is offered from the entry it now hangs from.
test("a card opened again as the last one fades offers the step into it once shown", async (t) => {
  const { createThreadPreview } =
    await import("/runtime/annotations/annotation-overlay/thread-preview.js");
  const { chromeForeground, chromeRoot } = await import("/runtime/base/chrome.js");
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
  const preview = createThreadPreview({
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
  });
  chromeRoot.append(chromeForeground);
  preview.mount(() => {});
  document.body.append(preview.element);
  const offered = [];
  const stop = documentRuntime.registry.subscribe(
    Atom.make((get) => preview.openerRows(get)[0].does === "runs"),
    (offers) => offered.push(offers),
    { immediate: true },
  );
  // The card's fade out, which holds it shown and inert until it ends.
  const Transition = (globalThis.CSSTransition ??= class CSSTransition {});
  let faded = () => {};
  const fade = Object.assign(Object.create(Transition.prototype), {
    transitionProperty: "opacity",
    finished: new Promise((resolve) => (faded = resolve)),
  });
  t.after(() => {
    faded();
    stop();
    preview.close();
    preview.element?.remove();
    chromeForeground.remove();
    chromeRoot.replaceChildren();
    control.remove();
  });
  focusDestination(control, "move");
  preview.show({ entry, choice: entry.choices[0] });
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
    prepare: () => {
      controlAtom.set(next);
      return next;
    },
  });
  await drawn();
  assert.equal(document.activeElement, next);
  assert.equal(preview.element.inert, false);
  assert.equal(offered.at(-1), true);
});

test("pressing a slotted notice press or row chrome leaves the reply session closed while beginReplyAt holds dictation across remounts", async (t) => {
  const {
    beginReplyAt,
    createReplyView,
    dismissReply,
    holdReplyCompositions,
    replyIsEditing,
  } = await import("/runtime/records/thread/replies.js");

  let finalized = 0;
  const sharedDictation = Atom.make((get) => {
    get.addFinalizer(() => {
      finalized += 1;
    });
    return { active: true };
  });
  const writingAtom = Atom.make((get) => get(sharedDictation).active);

  const mountReply = (key) => {
    let restPress;
    const view = createReplyView(key, {
      wireInput: (input) => {
        restPress = document.createElement("span");
        restPress.setAttribute("slot", "end");
        input.append(restPress);
        return Object.assign(() => {}, {
          value: () => "",
          button: () => null,
          load() {},
          closed: () => false,
          cancelDictation() {},
          writingAtom,
        });
      },
    });
    document.body.append(view.node);
    const unmountDictation = documentRuntime.registry.mount(sharedDictation);
    return {
      view,
      restPress,
      teardown: () => {
        view.dispose();
        view.node.remove();
        unmountDictation();
      },
    };
  };

  // Pressing a slotted field-end control (Show on page, Reopen, Undo) or the outer row
  // must not begin a reply session.
  const key = "reply-dictation-begin";
  const first = mountReply(key);
  t.after(() => {
    dismissReply(key);
    first.teardown();
  });
  first.restPress.dispatchEvent(
    new PointerEvent("pointerdown", { bubbles: true, isPrimary: true }),
  );
  first.view.node.dispatchEvent(
    new PointerEvent("pointerdown", { bubbles: true, isPrimary: true }),
  );
  assert.equal(replyIsEditing(readAtom, key), false);

  // Starting dictation calls beginReplyAt(field) before any words arrive, opening the
  // session so holdReplyCompositions keeps writingAtom mounted across a macrotask handoff.
  beginReplyAt(first.view.input);
  assert.equal(replyIsEditing(readAtom, key), true);

  const hold = holdReplyCompositions([{ id: key, msgs: [] }], async () => null);
  t.after(() => hold.clearHold());
  first.teardown();
  await drawn();
  assert.equal(finalized, 0);

  const second = mountReply(key);
  t.after(() => second.teardown());
  hold.clearHold();
  await drawn();
  assert.equal(finalized, 0);

  second.teardown();
  await drawn();
  assert.equal(finalized, 1);

  // Pressing the editor itself begins a session.
  const editorKey = "reply-editor-press";
  const third = mountReply(editorKey);
  t.after(() => {
    dismissReply(editorKey);
    third.teardown();
  });
  third.view.input.dispatchEvent(
    new PointerEvent("pointerdown", { bubbles: true, isPrimary: true }),
  );
  assert.equal(replyIsEditing(readAtom, editorKey), true);
});

test("the page presents a thread message once its code is dressed, and again after an edit", async (t) => {
  const host = document.createElement("div");
  document.body.append(host);
  const commands = {
    read: { observeMessage: () => () => {} },
    reply: { wireInput },
    reaction: {
      registerSurface: () => ({ close() {}, toggle() {} }),
      actions: { setReaction: () => {} },
    },
    edit: {
      land: () => {},
      saved: () => {},
      previous: () => null,
      opening: () => {},
      reveal: () => {},
    },
    showTodo: () => {},
  };
  const propsOf = (html) => ({
    message: {
      key: "m1",
      id: "m1",
      thread: "t1",
      by: "agent",
      author: "agent",
      version: 1,
      editable: false,
      reactions: null,
      todos: [],
      body: { kind: "prose", authored: false, html, codeBlocks: [], plainText: "" },
    },
    place: ALONE,
    folded: false,
    arrived: false,
    news: null,
    commands,
  });
  const scope = Scope.makeUnsafe();
  const root = Effect.runSync(
    mountRoot(
      ThreadMessage,
      propsOf(
        '<pre style="--lf-code-block: 1"><code class="language-json">{"a": 1}\n</code></pre>',
      ),
      host,
    ).pipe(Scope.provide(scope)),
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
