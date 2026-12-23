/* A forced delivery reload (`admitResponse`, transport/server-client.js) waits while the
   user types or presses, or has only just stopped (`dom/focus.js`, `midUse`), and while anything they did
   is still being sent, says that it waits (`reloadOwedAtom`), and runs once neither
   holds. A user who takes it ends only the first wait. */
import assert from "node:assert/strict";
import test from "node:test";
import { servedState } from "../served.mjs";
import { byUser } from "./user-event.mjs";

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
const { onCurrentLocation, midUse } = await import("/runtime/dom/focus.js");
const { userInputsLayer } = await import("/runtime/dom/user-inputs.js");
const { Atom } = await import("/vendor/effect-ui.js");
const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
const { ServerClient, reloadOwedAtom } =
  await import("/runtime/transport/server-client.js");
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
  const typingNow = Atom.make(midUse);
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

test("a press that takes the user out of a field counts as typing until its click has had its turn", async () => {
  const field = document.createElement("textarea");
  const button = document.createElement("button");
  document.body.append(field, button);
  const now = Atom.make(midUse);
  const stop = documentRuntime.registry.mount(now);
  const point = (type, pointerType) =>
    button.dispatchEvent(
      new window.PointerEvent(type, {
        bubbles: true,
        composed: true,
        isPrimary: true,
        pointerId: 1,
        pointerType,
      }),
    );
  const press = async (pointerType) => {
    let moved = nextLocation();
    field.focus();
    await moved;
    point("pointerdown", pointerType);
    moved = nextLocation();
    button.focus();
    await moved;
    assert.equal(documentRuntime.registry.get(now), true);
    point("pointerup", pointerType);
  };

  try {
    await press("mouse");
    // The browser delivers a mouse's click in the release's own task.
    assert.equal(documentRuntime.registry.get(now), true);
    await new Promise((resolve) => setTimeout(resolve));
    assert.equal(documentRuntime.registry.get(now), false);

    await press("touch");
    assert.equal(documentRuntime.registry.get(now), false);
  } finally {
    stop();
    button.blur();
    field.remove();
    button.remove();
  }
});

test("a user between one press and the next is still in the middle of something", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const stopInputs = provideDocumentLayer(document, userInputsLayer);
  const now = Atom.make(midUse);
  const stop = documentRuntime.registry.mount(now);
  const busy = () => documentRuntime.registry.get(now);
  const move = (type) =>
    document.body.dispatchEvent(
      byUser(
        new window.PointerEvent(type, {
          bubbles: true,
          composed: true,
          isPrimary: true,
          pointerId: 1,
          pointerType: "mouse",
        }),
      ),
    );

  try {
    assert.equal(busy(), false);
    move("pointerdown");
    move("pointerup");
    t.mock.timers.tick(2000);
    assert.equal(busy(), true);
    // On the way to the next control.
    move("pointermove");
    t.mock.timers.tick(2000);
    assert.equal(busy(), true);
    t.mock.timers.tick(500);
    assert.equal(busy(), false);
  } finally {
    stop();
    stopInputs();
  }
});

test("a reload onto an updated Leaf waits for the user's typing and for what they sent", async (t) => {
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
    assert.equal(documentRuntime.registry.get(reloadOwedAtom), false);
    assert.equal(serverClient().admitResponse(answer), false);
    assert.equal(serverClient().deliveryReloading(), true);
    // The page says the reload waits, which the floating panel's field offers to take.
    assert.equal(documentRuntime.registry.get(reloadOwedAtom), true);

    // Moving to another text field keeps the reload waiting for the user to stop typing.
    let moved = nextLocation();
    other.focus();
    await moved;
    assert.equal(reload.mock.callCount(), 0);

    // A Send takes the user out of the field. The reload waits for its answer.
    applicationState.enqueue(
      { kind: "comment", text: "words", attempt: "attempt-sent" },
      "2026-12-01T00:00:00Z",
    );
    moved = nextLocation();
    button.focus();
    await moved;
    assert.equal(reload.mock.callCount(), 0);

    applicationState.accept("attempt-sent", { id: "ev-0", attempt: "attempt-sent" });
    await within(reloaded.promise, "the reload");
    assert.equal(reload.mock.callCount(), 1);
    assert.equal(documentRuntime.registry.get(reloadOwedAtom), false);
  } finally {
    button.blur();
    field.remove();
    other.remove();
    button.remove();
  }
});

test("another Leaf's answer says what became of an event, and its state goes unread", async (t) => {
  const event = { kind: "comment", text: "kept", attempt: "attempt-owed" };
  const state = servedState({ taken: 1, reading: "r-1" });
  const logged = { ok: true, event: { ...event, id: "ev-1", seq: 1 }, state };
  const refused = { ok: false, error: "Not now", final: true, state };
  let respond;
  t.mock.method(globalThis, "fetch", async (url) =>
    new URL(url).pathname.endsWith("/api/event")
      ? respond()
      : new Response(null, { status: 204 }),
  );
  const answered = (answer, status, release) => {
    respond = () =>
      Response.json(answer, { status, headers: { "Leaf-Release": release } });
    return serverClient().postEvent(event);
  };

  // This document's own release is read, which a refusal shows however a reload stands.
  assert.ok((await answered(refused, 400, "release-1")).state);
  assert.deepEqual(await answered(refused, 400, "release-2"), {
    answer: refused,
    state: null,
  });
  assert.deepEqual(await answered(logged, 200, "release-2"), {
    answer: logged,
    state: null,
  });
});
