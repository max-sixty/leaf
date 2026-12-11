import assert from "node:assert/strict";
import test from "node:test";
import { Atom, Effect, Exit, Scope } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { mountRoot } from "/runtime/readings/effect-root.js";
import { ALONE, ThreadMessage } from "/runtime/records/thread/transcript.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { ThreadView } from "/runtime/records/thread/thread-card.js";
import { commandDeclarationsWithin } from "/runtime/dom/keyboard/scopes.js";
import { whenApplicationPresented } from "/runtime/state/semantic-state.js";

// The card's view draws a microtask after it is presented (thread-view.js), so a task
// later its draws have committed.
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

/** A card's model with no messages, named `name`. */
const cardModel = (name = "A thread") => ({
  key: "card-presentation",
  id: "card-presentation",
  name,
  surface: "margin",
  messages: [],
  summaries: [],
  todos: [],
  working: null,
  news: null,
  settlement: { kind: "resolve", label: "Resolve", word: "Resolve" },
  source: { id: "card-presentation", anchor: null, root: {} },
});

test("a thread card's output updates its commands without invalidating its presenter", async () => {
  // About a datum, whose label the quote reads from the data the page drew.
  const model = {
    ...cardModel(),
    source: {
      id: "card-presentation",
      anchor: { section: "card-data", datum: "row" },
      root: {},
    },
  };
  const view = new ThreadView({ reply: { wireInput }, reaction: {} }, model);
  view.present(model);
  document.body.append(view.node);
  await drawn();
  const button = view.node.querySelector(".lf-resolve, .lf-reopen");
  button.focus();
  try {
    view.present({
      ...model,
      resolved: true,
      settlement: { kind: "unresolve", label: "Reopen" },
    });
    await drawn();
    assert.equal(view.node.querySelector(".lf-resolve, .lf-reopen"), button);
    assert.equal(document.activeElement, button);
    assert.equal(button.getAttribute("aria-label"), "Reopen");
    // The press declares what it now does; the card's notice, hidden while no news
    // waits, declares its own.
    assert.deepEqual(
      commandDeclarationsWithin(button).flatMap(({ scope }) =>
        scope.rows.map(({ id }) => id),
      ),
      ["thread.reopen"],
    );
  } finally {
    view.dispose();
    view.node.remove();
  }
});

test("a thread card names its thread by the opening of its name, not its whole first message", () => {
  // An untitled thread's name is its first message, which the card reads next.
  const opening =
    "The CLI exiting does not mean its background children have stopped. They could " +
    "still replace an output while we read it. Make an empty sandbox a precondition.";
  for (const [name, said] of [
    ["Sandbox export", "Thread, Sandbox export"],
    [opening, "Thread, The CLI exiting does not mean its background children have…"],
  ]) {
    const view = new ThreadView(
      { reply: { wireInput }, reaction: {} },
      cardModel(name),
    );
    try {
      view.present(cardModel(name));
      assert.equal(view.node.getAttribute("role"), "group");
      assert.equal(view.node.getAttribute("aria-label"), said);
    } finally {
      view.dispose();
    }
  }
});

// The quote names where its words stand by reading the page, which can change with
// nothing about the thread or its placement changing, as a heading renamed under it.
// The card follows the page as it is presented, without a paint of its own.
test("a thread card's quote follows a renamed heading once the document is presented", async () => {
  const { presentDocument } = await import("/runtime/state/semantic-state.js");
  document.body.innerHTML =
    '<main><section id="quoted-part"><h2>First</h2><p>Words</p></section></main>';
  const heading = document.querySelector("#quoted-part h2");
  const model = {
    ...cardModel(),
    source: {
      id: "card-presentation",
      anchor: { section: "quoted-part" },
      root: {},
    },
  };
  const view = new ThreadView({ reply: { wireInput }, reaction: {} }, model);
  const label = () => view.node.querySelector(".lf-quote-label")?.textContent ?? "";
  view.present(model);
  document.body.append(view.node);
  try {
    await drawn();
    assert.match(label(), /First/);
    heading.textContent = "Second";
    await presentDocument();
    await drawn();
    assert.match(label(), /Second/);
  } finally {
    view.dispose();
    document.body.replaceChildren();
  }
});

// A card first presented with nothing to quote, as a thread whose anchor the reading
// hasn't given yet, quotes the words once a later presentation names them, and follows
// where placement puts them from then on.
test("a thread card's quote follows placement once a later presentation anchors it", async () => {
  const { presentDocument } = await import("/runtime/state/semantic-state.js");
  const { applicationState } = await import("/runtime/state/semantic-state.js");
  const { anchorPlacement } =
    await import("/runtime/records/thread/anchor-placement.js");
  const { setAnchoringReady } = await import("/runtime/readings/anchor-resolution.js");
  const { servedState, servedThread } = await import("../served.mjs");
  document.body.innerHTML =
    '<main><section id="quoted-part"><h2>Part</h2><p>Alpha words</p></section></main>';
  const anchor = { section: "quoted-part", quote: "Alpha" };
  const said = {
    id: "card-placement",
    seq: 1,
    ts: "2026-12-02T12:00:00+00:00",
    author: "user",
    revision: 1,
    kind: "comment",
    text: "Why Alpha?",
    attention: true,
    content_version: "card-placement",
  };
  applicationState.identify(1);
  applicationState.adopt(
    servedState({
      browser: {
        views: { 1: { thread: { threads: [servedThread([said], { anchor })] } } },
      },
    }),
  );
  setAnchoringReady(true);
  const { threadStateAtom } = await import("/runtime/records/thread/state.js");
  anchorPlacement.read({
    threads: readAtom(threadStateAtom).collection.threads,
    draft: { open: false, anchor: null },
    actionAnchor: null,
    saved: [],
  });
  const source = { id: "card-placement", anchor, root: {} };
  const unanchored = { ...cardModel(), source: { ...source, anchor: null } };
  const view = new ThreadView({ reply: { wireInput }, reaction: {} }, unanchored);
  const status = () => view.node.querySelector(".lf-anchor-status")?.textContent ?? "";
  view.present(unanchored);
  document.body.append(view.node);
  try {
    await presentDocument();
    await drawn();
    view.present({ ...cardModel(), source });
    await drawn();
    assert.equal(view.node.querySelector(".lf-thread-quote")?.textContent, "Alpha");
    assert.equal(status(), "");
    // The quoted words leave the page, and placement settles without the page being
    // presented again.
    document.querySelector("#quoted-part p").textContent = "Other words";
    anchorPlacement.settle(true);
    await drawn();
    assert.notEqual(status(), "");
  } finally {
    view.dispose();
    setAnchoringReady(false);
    applicationState.adopt(servedState());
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

test("a thread preview registers its keyboard routes before any conversation is selected", async (t) => {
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
  assert.deepEqual(
    commandDeclarationsWithin(preview.element).flatMap(({ scope }) =>
      scope.rows.map(({ id }) => id),
    ),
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

// The entry's Tab into the card asks the card's own stops (`openerKeys`), so the card
// publishes what it shows once it is built: a card opened on the entry the user is on,
// focus staying there, offers the step into it at once.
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
  const [enter] = preview.openerKeys;
  const offered = [];
  const stop = documentRuntime.registry.subscribe(
    Atom.make((get) => enter.when(get)),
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

// A card opened again while the last one fades out stands inert until it is shown, so
// the step into it is offered once it is shown and built (`cardDrawn`), not while the
// fade holds it.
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
  const [enter] = preview.openerKeys;
  const offered = [];
  const stop = documentRuntime.registry.subscribe(
    Atom.make((get) => enter.when(get)),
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

test("MarkdownWords reports pending-task completion for thread code blocks", async (t) => {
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
      body: { kind: "prose", authored: false, html, plainText: "" },
    },
    place: ALONE,
    folded: false,
    arrived: false,
    standalone: false,
    news: null,
    commands,
  });
  const pendingTargets = [];
  const onPending = (/** @type {Event} */ event) => {
    if (event.target instanceof Element) pendingTargets.push(event.target.className);
  };
  host.addEventListener("pending-task", onPending);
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
    host.removeEventListener("pending-task", onPending);
    void Effect.runFork(Scope.close(scope, Exit.void));
    host.remove();
  });
  await drawn();
  await whenApplicationPresented();
  assert.ok(pendingTargets.some((cls) => cls.includes("lf-msg-text")));
  const hasTokensIn = (code) =>
    [...CSS.highlights].some(
      ([name, highlight]) =>
        name.startsWith("lf-syntax-") &&
        [...highlight].some((range) => code.contains(range.startContainer)),
    );
  const firstCode = host.querySelector(".lf-msg-text code");
  assert.equal(firstCode?.getAttribute("data-lf-syntax"), "json");
  assert.ok(firstCode && hasTokensIn(firstCode));

  pendingTargets.length = 0;
  root.setProps(
    propsOf(
      '<pre style="--lf-code-block: 1"><code class="language-json">{"c": 3}\n</code></pre>',
    ),
  );
  await drawn();
  await whenApplicationPresented();
  assert.ok(pendingTargets.some((cls) => cls.includes("lf-msg-text")));
  const editedCode = host.querySelector(".lf-msg-text code");
  assert.equal(editedCode?.textContent, '{"c": 3}\n');
  assert.equal(editedCode?.getAttribute("data-lf-syntax"), "json");
  assert.ok(editedCode && hasTokensIn(editedCode));
});
