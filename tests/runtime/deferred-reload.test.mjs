/* A forced delivery reload (`admitResponse`, transport/server-client.js) waits while the
   user types (`dom/focus.js`, `typing`), and runs as they stop. */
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
const { onCurrentLocation, typing } = await import("/runtime/dom/focus.js");
const { Atom, Effect } = await import("/vendor/effect-ui.js");
const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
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

test("while a reload is owed, an answer settles a gesture only where it says what became of it", async (t) => {
  assert.equal(serverClient().deliveryReloading(), true);
  const event = { kind: "comment", text: "kept", attempt: "attempt-owed" };
  let answer;
  t.mock.method(globalThis, "fetch", async (url) =>
    new URL(url).pathname.endsWith("/api/event")
      ? answer
      : new Response(null, { status: 204 }),
  );
  const send = () => Effect.runPromise(serverClient().postEventEffect(event));

  // The updated server took it: its log holds the event.
  const held = { ...event, id: "ev-1", seq: 1 };
  answer = Response.json(
    { ok: true, event: held },
    { headers: { "Leaf-Release": "release-2", "Leaf-Layer": "layer-1" } },
  );
  assert.deepEqual(await send(), { logged: held });

  // Its layer gate turned it away.
  answer = Response.json(
    { layer: "layer-2" },
    { headers: { "Leaf-Release": "release-2", "Leaf-Layer": "layer-2" } },
  );
  assert.equal(await send(), null);

  // Something between the page and its server answered, so the send goes again.
  answer = new Response("<h1>Sign in to Wi-Fi</h1>");
  await assert.rejects(send());
});
