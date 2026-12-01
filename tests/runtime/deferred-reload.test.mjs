/* A forced delivery reload (`admitResponse`, transport/layer-client.js) defers while the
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

const { isTyping, whenNotTyping } = await import("/runtime/dom/focus.js");
const { admitResponse, deliveryReloading, postEvent, revealLayer } =
  await import("/runtime/transport/layer-client.js");
revealLayer();

const nextTurn = () => new Promise((resolve) => setTimeout(resolve, 20));

test("whenNotTyping fires when pre-existing focus blurs to document.body", async () => {
  try {
    let fired = 0;
    assert.equal(isTyping(), true);
    whenNotTyping(() => {
      fired += 1;
    });
    assert.equal(fired, 0);

    prefocused.blur();
    await nextTurn();
    assert.equal(isTyping(), false);
    assert.equal(fired, 1);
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
    let fired = 0;
    first.focus();
    assert.equal(isTyping(), true);
    whenNotTyping(() => {
      fired += 1;
    });
    assert.equal(fired, 0);

    // Moving focus to another text input keeps the hold active.
    second.focus();
    await nextTurn();
    assert.equal(isTyping(), true);
    assert.equal(fired, 0);

    // IME composition holds even if focus leaves before compositionend.
    second.dispatchEvent(new window.Event("compositionstart", { bubbles: true }));
    button.focus();
    await nextTurn();
    assert.equal(isTyping(), true);
    assert.equal(fired, 0);

    second.dispatchEvent(new window.Event("compositionend", { bubbles: true }));
    await nextTurn();
    assert.equal(isTyping(), false);
    assert.equal(fired, 1);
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
    let fired = 0;
    field.focus();
    field.dispatchEvent(new window.Event("compositionstart", { bubbles: true }));
    whenNotTyping(() => {
      fired += 1;
    });
    assert.equal(isTyping(), true);

    field.remove();
    button.focus();
    await nextTurn();
    assert.equal(isTyping(), false);
    assert.equal(fired, 1);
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
    whenNotTyping(() => {
      ran.push("first");
      cancelSkipped();
      second.focus();
    });
    cancelSkipped = whenNotTyping(() => {
      ran.push("skipped");
    });
    whenNotTyping(() => {
      ran.push("third");
    });

    button.focus();
    await nextTurn();
    assert.deepEqual(ran, ["first"]);
    assert.equal(isTyping(), true);

    button.focus();
    await nextTurn();
    assert.deepEqual(ran, ["first", "third"]);
  } finally {
    button.blur();
    first.remove();
    second.remove();
    button.remove();
  }
});

test("a release-change reload defers while focused, short-circuits postEvent, and reloads on blur", async (t) => {
  const reload = t.mock.method(location, "reload", () => {});
  const field = document.createElement("textarea");
  const button = document.createElement("button");
  document.body.append(field, button);

  try {
    field.focus();
    const answer = new Response("{}", {
      headers: { "Leaf-Release": "release-2", "Leaf-Layer": "layer-2" },
    });
    assert.equal(deliveryReloading(), false);
    assert.equal(admitResponse(answer), false);
    assert.equal(deliveryReloading(), true);
    await nextTurn();
    assert.equal(reload.mock.callCount(), 0);

    const callsBefore = fetchCalls;
    const posted = await postEvent({ kind: "comment", text: "deferred" });
    assert.equal(posted, null);
    assert.equal(fetchCalls, callsBefore);

    button.focus();
    await nextTurn();
    assert.equal(reload.mock.callCount(), 1);
  } finally {
    button.blur();
    field.remove();
    button.remove();
  }
});
