/* A forced delivery reload (`admitResponse`, transport/server-client.js) waits while the
   field the user is in holds words (`dom/focus.js`, `fieldHoldsWords`) and while
   anything they did is still being sent, and runs once neither holds. */
import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";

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
globalThis.fetch = async () => new Response("gone", { status: 404 });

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
const { onCurrentLocation, typing } = await import("/runtime/dom/focus.js");
const { Atom } = await import("/vendor/effect-ui.js");
const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
const { ServerClient } = await import("/runtime/transport/server-client.js");
const { applicationState } = await import("/runtime/state/semantic-state.js");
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

// The next move of the user's that Leaf hears (`onCurrentLocation`), and the task after
// it. Ask for it before the move: Leaf hears focus land on a node as it lands.
function nextLocation() {
  const { promise, resolve } = Promise.withResolvers();
  const stop = onCurrentLocation(() => {
    stop();
    setTimeout(resolve);
  });
  return within(promise, "the user's move");
}

test("typing follows the user into and out of text fields, from focus a field held before Leaf loaded", async () => {
  const first = document.createElement("input");
  first.type = "text";
  const second = document.createElement("textarea");
  const button = document.createElement("button");
  document.body.append(first, second, button);
  const typingNow = Atom.make(typing);
  const heard = [];
  const stop = documentRuntime.registry.subscribe(
    typingNow,
    (typed) => heard.push(typed),
    { immediate: true },
  );
  const typed = () => documentRuntime.registry.get(typingNow);

  try {
    assert.equal(typed(), true);
    let moved = nextLocation();
    prefocused.blur();
    await moved;
    assert.equal(typed(), false);

    // Moving from one text field to another keeps the user typing throughout.
    moved = nextLocation();
    first.focus();
    await moved;
    const entered = heard.length;
    moved = nextLocation();
    second.focus();
    await moved;
    assert.equal(typed(), true);
    assert.equal(heard.slice(entered).includes(false), false);

    moved = nextLocation();
    button.focus();
    await moved;
    assert.equal(typed(), false);
    assert.equal(heard.at(-1), false);
  } finally {
    stop();
    button.blur();
    prefocused.remove();
    first.remove();
    second.remove();
    button.remove();
  }
});

test("a reload onto an updated Leaf waits for the user's words and for what they sent", async (t) => {
  const reloaded = Promise.withResolvers();
  const reload = t.mock.method(location, "reload", () => reloaded.resolve());
  const field = document.createElement("textarea");
  const other = document.createElement("textarea");
  field.value = "words";
  other.value = "more words";
  document.body.append(field, other);

  try {
    field.focus();
    const answer = new Response("{}", {
      headers: { "Leaf-Release": "release-2", "Leaf-Layer": "layer-2" },
    });
    assert.equal(serverClient().deliveryReloading(), false);
    assert.equal(serverClient().admitResponse(answer), false);
    assert.equal(serverClient().deliveryReloading(), true);

    // Moving to another field that holds words keeps the reload waiting.
    const moved = nextLocation();
    other.focus();
    await moved;
    assert.equal(reload.mock.callCount(), 0);

    // A Send empties the box the user stays in. The reload waits for its answer.
    applicationState.enqueue(
      { kind: "comment", text: "more words", attempt: "attempt-sent" },
      "2026-12-01T00:00:00Z",
    );
    other.value = "";
    await setImmediate();
    assert.equal(reload.mock.callCount(), 0);

    applicationState.accept("attempt-sent", { id: "ev-0", attempt: "attempt-sent" });
    await within(reloaded.promise, "the reload");
    assert.equal(document.activeElement, other);
    assert.equal(reload.mock.callCount(), 1);
  } finally {
    field.remove();
    other.remove();
  }
});

test("a server running another Leaf still says what became of an event, and its state goes unread", async (t) => {
  assert.equal(serverClient().deliveryReloading(), true);
  const event = { kind: "comment", text: "kept", attempt: "attempt-owed" };
  const answer = {
    ok: true,
    event: { ...event, id: "ev-1", seq: 1 },
    state: { layer: { identity: "layer-1" } },
  };
  t.mock.method(globalThis, "fetch", async (url) =>
    new URL(url).pathname.endsWith("/api/event")
      ? Response.json(answer, { headers: { "Leaf-Release": "release-2" } })
      : new Response(null, { status: 204 }),
  );
  assert.deepEqual(await serverClient().postEvent(event), { answer, state: null });
});
