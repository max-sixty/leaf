/* A forced delivery reload (`admitResponse`, transport/server-client.js) defers while the
   user is focused in a text input or composing with an IME (`dom/focus.js`, `isTyping`,
   `whenNotTyping`), and triggers once focus leaves text entry and composition ends. */
import assert from "node:assert/strict";
import test from "node:test";

const canonical = document.createElement("link");
canonical.rel = "canonical";
canonical.dataset.lfRuntime = "";
canonical.href = "https://leaf.test/examples/triage-board/";
document.head.append(canonical);
const script = document.createElement("script");
Object.assign(script.dataset, {
  lfRuntime: "",
  lfServer: "",
  lfLayer: "layer-1",
  lfRelease: "release-1",
  lfProbe: "/_leaf-release/release-1/registry.json",
});
document.head.append(script);
window.BroadcastChannel = class extends window.BroadcastChannel {
  /** @param {string} name */
  constructor(name) {
    super(name);
    this.unref();
  }
};
let fetchCalls = 0;
globalThis.fetch = async () => {
  fetchCalls += 1;
  return new Response("gone", { status: 404 });
};

// Focus an input before `dom/focus.js` evaluates to exercise pre-existing focus
// (such as `autofocus` or a click before modules load) blurring to `document.body`.
const prefocused = document.createElement("input");
prefocused.type = "text";
document.body.append(prefocused);
prefocused.focus();

const { coreServicesLayer } = await import("/runtime/document-root.js");
const { getService, provideDocumentLayer } =
  await import("/runtime/base/document-context.js");
provideDocumentLayer(document, coreServicesLayer);
const { isTyping, onCurrentLocation, whenNotTyping } =
  await import("/runtime/dom/focus.js");
const { ServerClient } = await import("/runtime/transport/server-client.js");
const serverClient = () => getService(ServerClient);
serverClient().revealLayer();

// `promise`, or a failure naming `what` where it hasn't settled in ten seconds, far
// longer than any step here takes, so a step that never comes fails rather than hangs.
function within(promise, what) {
  let timer;
  const expired = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} never happened`)), 10_000);
  });
  return Promise.race([promise, expired]).finally(() => clearTimeout(timer));
}

// A `whenNotTyping` reader that does `work`, with the count of its runs and `ran`,
// which settles at its first. Await `ran` through `within`, which starts its deadline.
function typingEnd(work = () => {}) {
  const { promise, resolve } = Promise.withResolvers();
  const reader = { runs: 0, ran: promise };
  whenNotTyping(() => {
    reader.runs += 1;
    work();
    resolve();
  });
  return reader;
}

// The next move of the user's that Leaf hears (`onCurrentLocation`), and the task after
// it, by when any `whenNotTyping` reader that move started has run. Ask for it before
// the move: Leaf hears focus land on a node as it lands.
function nextLocation() {
  const { promise, resolve } = Promise.withResolvers();
  const stop = onCurrentLocation(() => {
    stop();
    setTimeout(resolve);
  });
  return within(promise, "the user's move");
}

test("whenNotTyping fires when pre-existing focus blurs to document.body", async () => {
  try {
    assert.equal(isTyping(), true);
    const ended = typingEnd();
    assert.equal(ended.runs, 0);

    prefocused.blur();
    await within(ended.ran, "the reader's run after the blur");
    assert.equal(isTyping(), false);
    assert.equal(ended.runs, 1);
  } finally {
    prefocused.remove();
  }
});

test("whenNotTyping defers across focused text inputs and IME composition", async () => {
  const first = document.createElement("input");
  first.type = "text";
  const second = document.createElement("textarea");
  const button = document.createElement("button");
  document.body.append(first, second, button);

  try {
    first.focus();
    assert.equal(isTyping(), true);
    const ended = typingEnd();
    assert.equal(ended.runs, 0);

    // Moving focus to another text input keeps the hold active.
    let moved = nextLocation();
    second.focus();
    await moved;
    assert.equal(isTyping(), true);
    assert.equal(ended.runs, 0);

    // IME composition holds even if focus leaves before compositionend.
    second.dispatchEvent(new window.Event("compositionstart", { bubbles: true }));
    moved = nextLocation();
    button.focus();
    await moved;
    assert.equal(isTyping(), true);
    assert.equal(ended.runs, 0);

    second.dispatchEvent(new window.Event("compositionend", { bubbles: true }));
    await within(ended.ran, "the reader's run after compositionend");
    assert.equal(isTyping(), false);
    assert.equal(ended.runs, 1);
  } finally {
    button.blur();
    first.remove();
    second.remove();
    button.remove();
  }
});

test("detaching a composing node releases typing state and fires whenNotTyping", async () => {
  const field = document.createElement("textarea");
  const button = document.createElement("button");
  document.body.append(field, button);

  try {
    field.focus();
    field.dispatchEvent(new window.Event("compositionstart", { bubbles: true }));
    const ended = typingEnd();
    assert.equal(isTyping(), true);
    assert.equal(ended.runs, 0);

    field.remove();
    button.focus();
    await within(ended.ran, "the reader's run after the field left");
    assert.equal(isTyping(), false);
    assert.equal(ended.runs, 1);
  } finally {
    button.blur();
    field.remove();
    button.remove();
  }
});

test("notifyTypingEnded skips cancelled callbacks and pauses if an earlier callback re-focuses a text input", async () => {
  const first = document.createElement("input");
  first.type = "text";
  const second = document.createElement("input");
  second.type = "text";
  const button = document.createElement("button");
  document.body.append(first, second, button);

  try {
    const ran = [];
    first.focus();
    let cancelSkipped = () => {};
    const firstReader = typingEnd(() => {
      ran.push("first");
      cancelSkipped();
      second.focus();
    });
    cancelSkipped = whenNotTyping(() => {
      ran.push("skipped");
    });
    const thirdReader = typingEnd(() => {
      ran.push("third");
    });

    // The pass that runs the first reader stops in the same task, once that reader has
    // put the user back in a text input, so the third has not run by the first's end.
    button.focus();
    await within(firstReader.ran, "the first reader's run");
    assert.deepEqual(ran, ["first"]);
    assert.equal(isTyping(), true);

    button.focus();
    await within(thirdReader.ran, "the third reader's run");
    assert.deepEqual(ran, ["first", "third"]);
  } finally {
    button.blur();
    first.remove();
    second.remove();
    button.remove();
  }
});

test("a release-change reload defers while focused, short-circuits postEvent, and reloads on blur", async (t) => {
  const reloaded = Promise.withResolvers();
  const reload = t.mock.method(location, "reload", () => reloaded.resolve());
  const field = document.createElement("textarea");
  const other = document.createElement("textarea");
  const button = document.createElement("button");
  document.body.append(field, other, button);

  try {
    field.focus();
    const answer = new Response("{}", {
      headers: { "Leaf-Release": "release-2", "Leaf-Layer": "layer-2" },
    });
    assert.equal(serverClient().deliveryReloading(), false);
    assert.equal(serverClient().admitResponse(answer), false);
    assert.equal(serverClient().deliveryReloading(), true);

    const callsBefore = fetchCalls;
    const posted = await serverClient().postEvent({
      kind: "comment",
      text: "deferred",
    });
    assert.equal(posted, null);
    assert.equal(fetchCalls, callsBefore);

    // Moving to another text field keeps the reload waiting for the user to stop typing.
    const moved = nextLocation();
    other.focus();
    await moved;
    assert.equal(reload.mock.callCount(), 0);

    button.focus();
    await within(reloaded.promise, "the reload");
    assert.equal(reload.mock.callCount(), 1);
  } finally {
    button.blur();
    field.remove();
    other.remove();
    button.remove();
  }
});
