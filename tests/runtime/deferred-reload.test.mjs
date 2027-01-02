/* A forced delivery reload (`admitResponse`, transport/server-client.js) waits while the
   user types, presses or holds something, or has only just stopped (`dom/focus.js`,
   `midUse`), and while anything they did is still being sent, says that it waits
   (`reloadOwedAtom`), and runs once neither holds and the server has a document to give.
   A user who takes it ends only the first wait. */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import * as TestClock from "effect/testing/TestClock";
import { servedState } from "../served.mjs";
import { byUser } from "./user-event.mjs";
import { effectTest } from "./effect-test.mjs";
import { settled } from "./timing.mjs";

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
globalThis.fetch = async (url) =>
  new Response(null, { status: String(url) === location.href ? 200 : 404 });

// Focus an input before `dom/focus.js` evaluates to exercise pre-existing focus
// (such as `autofocus` or a click before modules load) blurring to `document.body`.
const prefocused = document.createElement("input");
prefocused.type = "text";
document.body.append(prefocused);
prefocused.focus();

const { coreServicesLayer } = await import("/runtime/document-root.js");
const { Atom, Effect, Layer } = await import("/vendor/effect-ui.js");
const { openLayer } = await import("./open-layer.mjs");
const { currentLocationLayer, onLocationChange, midUse } =
  await import("/runtime/dom/focus.js");
const { fieldCaretsLayer } = await import("/runtime/dom/focus-targets.js");
const { pressLayer } = await import("/runtime/dom/press.js");
const { userInputsLayer } = await import("/runtime/dom/user-inputs.js");
const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
const { holdRevisions } = await import("/runtime/lib/widget-events.js");
const { ServerClient, reloadOwedAtom } =
  await import("/runtime/transport/server-client.js");
const { applicationState } = await import("/runtime/state/semantic-state.js");
const servicesScope = openLayer(
  Layer.mergeAll(coreServicesLayer, pressLayer, currentLocationLayer, fieldCaretsLayer),
);
after(() => servicesScope.close());
const serverClient = () => servicesScope.get(ServerClient);

// `promise`, or a failure naming `what` where it hasn't settled in ten seconds, far
// longer than any step here takes, so a step that never comes fails rather than hangs.
function within(promise, what) {
  let timer;
  const expired = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} never happened`)), 10_000);
  });
  return Promise.race([promise, expired]).finally(() => clearTimeout(timer));
}

// The next move of the user's that Leaf hears (`onLocationChange`), and the task after
// it. Ask for it before the move: Leaf hears focus land on a node as it lands.
function nextLocation() {
  const { promise, resolve } = Promise.withResolvers();
  const stop = onLocationChange(() => {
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

test("a user holding something in a widget by keys is in the middle of something until they let go", async () => {
  const now = Atom.make(midUse);
  const stop = documentRuntime.registry.mount(now);
  const busy = () => documentRuntime.registry.get(now);
  const board = document.createElement("div");
  document.body.append(board);

  try {
    assert.equal(busy(), false);
    const release = holdRevisions(board);
    assert.equal(busy(), true);
    release();
    await new Promise((resolve) => setTimeout(resolve));
    assert.equal(busy(), false);
  } finally {
    stop();
    board.remove();
  }
});

effectTest(
  "a user between one press and the next is still in the middle of something",
  (t) =>
    Effect.gen(function* () {
      const now = Atom.make(midUse);
      t.after(documentRuntime.registry.mount(now));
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

      assert.equal(busy(), false);
      move("pointerdown");
      move("pointerup");
      // Let the mouse release's click task finish (`press.ts`) so `midUse` is held by
      // `handsBusy` alone.
      yield* Effect.promise(settled);
      yield* TestClock.adjust(2000);
      assert.equal(busy(), true);
      // On the way to the next control.
      move("pointermove");
      yield* TestClock.adjust(2000);
      assert.equal(busy(), true);
      yield* TestClock.adjust(500);
      assert.equal(busy(), false);
    }),
  { layer: userInputsLayer },
);

test("a reload owed as the server goes leaves the page standing, and owes it again once another Leaf answers", async (t) => {
  const reload = t.mock.method(location, "reload", () => {});
  const field = document.createElement("textarea");
  document.body.append(field);
  const answerFromAnotherLeaf = () =>
    serverClient().admitResponse({
      status: 200,
      headers: { "leaf-release": "release-2", "leaf-layer": "layer-2" },
    });
  const owed = () => documentRuntime.registry.get(reloadOwedAtom);
  // Each ask for the document waits for the test, which answers it or loses it.
  const asks = [];
  let heard = Promise.withResolvers();
  t.mock.method(globalThis, "fetch", (url) => {
    assert.equal(String(url), location.href);
    const answer = Promise.withResolvers();
    asks.push(answer);
    heard.resolve();
    return answer.promise;
  });
  const asked = async () => {
    await within(heard.promise, "the ask for the document");
    heard = Promise.withResolvers();
    return asks.at(-1);
  };
  const settled = (value) => {
    const { promise, resolve } = Promise.withResolvers();
    const stop = documentRuntime.registry.subscribe(reloadOwedAtom, (now) => {
      if (now === value) resolve();
    });
    return within(promise, `a reload owed: ${value}`).finally(stop);
  };

  try {
    field.focus();
    answerFromAnotherLeaf();
    assert.equal(owed(), true);
    field.blur();
    const gone = settled(false);
    (await asked()).reject(new TypeError("gone"));
    await gone;
    assert.equal(serverClient().deliveryReloading(), false);
    assert.equal(reload.mock.callCount(), 0);

    // The server is back. The user goes back to typing as the page asks after it.
    answerFromAnotherLeaf();
    assert.equal(owed(), true);
    const first = await asked();
    let moved = nextLocation();
    field.focus();
    await moved;
    first.resolve(new Response(null));
    // The page takes the answer in this task, with the user typing.
    await new Promise((resolve) => setTimeout(resolve));
    moved = nextLocation();
    field.blur();
    await moved;
    // Asked again once they stop. The server has gone again, so the document can still
    // reload in the next test.
    const goneAgain = settled(false);
    (await asked()).reject(new TypeError("gone"));
    await goneAgain;
    assert.equal(asks.length, 3);
    assert.equal(reload.mock.callCount(), 0);
  } finally {
    field.remove();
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
    const answer = {
      status: 200,
      headers: { "leaf-release": "release-2", "leaf-layer": "layer-2" },
    };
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
    return Effect.runPromise(serverClient().postEvent(event));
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
