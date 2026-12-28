/* Event delivery: serial POST, retries with held error, admission via poll race,
   and final refusal with dependent cleanup.

   `drainEffect` runs under Effect's `TestClock`, so retry pauses advance deterministically
   with no wall-clock waits. */
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import test from "node:test";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { Effect, Layer, Stream } from "/vendor/effect-ui.js";
import { applicationState, sendingAtom } from "/runtime/state/semantic-state.js";
import { servedMessage, servedState, servedThread } from "../served.mjs";
import { readAtom } from "/runtime/base/state-atom.js";

const canonical = document.createElement("link");
canonical.rel = "canonical";
canonical.dataset.lfRuntime = "";
canonical.href = "https://leaf.test/";
document.head.append(canonical);

const { coreServicesLayer } = await import("/runtime/document-root.js");
const { getService, provideDocumentLayer } =
  await import("/runtime/base/document-context.js");
const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
const { errorsAtom } = await import("/runtime/transport/errors.js");
const { ServerClient } = await import("/runtime/transport/server-client.js");
const { runtime } = await import("/runtime/state/context.js");
const { newAttempt } = await import("/runtime/state/storage.js");
const { Delivery } = await import("/runtime/host/delivery.js");
const { StateApplication } = await import("/runtime/host/state-application.js");
const { Versions } = await import("/runtime/features/version.js");
const { PAGE_DRAFT, loadDraft, replyContext, saveDraft } =
  await import("/runtime/records/drafts.js");
const { sendMessage } = await import("/runtime/records/draft-delivery.js");
const { noticeReadingAtom } = await import("/runtime/transport/notifications.js");

applicationState.identify(1);
applicationState.captureDocument({
  ...applicationState.peek().document,
  registry: {},
  authored: new Map(),
  descriptors: new Map(),
});

let seq = 0;
let attempts = 0;
applicationState.adopt(servedState({ taken: ++seq, reading: `init-${seq}` }));

const unsent = () =>
  applicationState
    .peek()
    .effective.workflows.filter(({ local }) => local)
    .map((workflow) => workflow.unsent);

const admittedEvent = (attempt) => ({
  id: `ev-${++seq}`,
  seq,
  kind: "comment",
  attempt,
  text: "hello",
  revision: 1,
  ts: "2026-12-01T00:00:00Z",
});

// The server's answer to the gesture sent under `attempt`, which its log now holds.
const accepts = (attempt) => {
  const event = admittedEvent(attempt);
  return Response.json({
    ok: true,
    event,
    needs_reply: false,
    state: servedState({ taken: ++seq, reading: `r-${seq}`, events: [event] }),
  });
};

// The page takes a reading whose log holds `event`.
const logs = (event) =>
  applicationState.adopt(
    servedState({ taken: ++seq, reading: `r-${seq}`, events: [event] }),
  );

function setupDelivery(t, { stateApplicationLayer } = {}) {
  const applied = [];
  const rejected = [];
  const core = coreServicesLayer;
  const appLayer =
    stateApplicationLayer ??
    Layer.succeed(StateApplication, {
      stateInHand: () => runtime.state,
      receiveState: (state) =>
        Effect.sync(() => {
          applied.push(state);
        }),
      settle: (commit) => Effect.sync(commit),
    });
  const restoreDelivery = provideDocumentLayer(
    document,
    Delivery.layer({
      accountRefused: (attempts) => rejected.push(...attempts),
    }).pipe(Layer.provideMerge(appLayer), Layer.provideMerge(core)),
  );
  const delivery = getService(Delivery);
  t.after(() => {
    restoreDelivery();
    window.happyDOM.cancelAsync();
    runtime.keyRefused = false;
    const remaining = applicationState.peek().unresolved;
    for (const entry of remaining) applicationState.refuse(entry.event.attempt);
  });
  return { delivery, applied, rejected };
}

test("drain() starts the first POST synchronously in the calling task", async (t) => {
  const { delivery } = setupDelivery(t);
  const order = [];
  let handle;
  t.mock.method(globalThis, "fetch", async (url) => {
    const path = new URL(url, location.href).pathname;
    if (path === "/api/interaction") return new Response(null, { status: 204 });
    assert.equal(path, "/api/event");
    order.push("post-sync");
    return accepts(handle.event.attempt);
  });

  handle = delivery.enqueue({ kind: "comment", text: "immediate" });
  delivery.drain();
  order.push("after-drain-call");

  assert.equal((await handle.answer).attempt, handle.event.attempt);
  assert.deepEqual(order, ["post-sync", "after-drain-call"]);
});

test("concurrent drain() calls share one active drain fiber and serialize queued gestures", async (t) => {
  const { delivery } = setupDelivery(t);
  let inFlight = 0;
  let maxInFlight = 0;
  const gates = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const path = new URL(url, location.href).pathname;
    if (path === "/api/interaction") return new Response(null, { status: 204 });
    assert.equal(path, "/api/event");
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    const body = JSON.parse(String(init?.body));
    const gate = Promise.withResolvers();
    gates.push(gate);
    await gate.promise;
    inFlight -= 1;
    return accepts(body.attempt);
  });

  const first = delivery.enqueue({ kind: "comment", text: "one" });
  const second = delivery.enqueue({ kind: "comment", text: "two" });
  delivery.drain();
  delivery.drain();
  assert.equal(gates.length, 1);
  gates[0].resolve(undefined);
  await setImmediate();
  assert.equal(gates.length, 2);
  gates[1].resolve(undefined);
  const [firstAnswer, secondAnswer] = await Promise.all([first.answer, second.answer]);
  assert.equal(maxInFlight, 1);
  assert.equal(firstAnswer.attempt, first.event.attempt);
  assert.equal(secondAnswer.attempt, second.event.attempt);
});

test("transient network and 503 failures hold an error and retry on TestClock until accepted", async (t) => {
  const { delivery, applied } = setupDelivery(t);
  let calls = 0;
  let handle;
  t.mock.method(globalThis, "fetch", async (url) => {
    const path = new URL(url, location.href).pathname;
    if (path === "/api/interaction") return new Response(null, { status: 204 });
    assert.equal(path, "/api/event");
    calls += 1;
    if (calls === 1) throw new TypeError("Failed to fetch");
    if (calls === 2) return new Response("starting container", { status: 503 });
    return accepts(handle.event.attempt);
  });

  handle = delivery.enqueue({ kind: "comment", text: "hello" });

  await Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(delivery.drainEffect);
      // Let the forked fiber issue the first POST, fail, and enter the 2000 ms retry pause.
      yield* Effect.promise(() => setImmediate());
      assert.equal(calls, 1);
      assert.ok(
        readAtom(errorsAtom).some(
          (error) => error.message === "Comment not through yet — trying again…",
        ),
      );

      // Advance TestClock through the first retry pause -> hits 503.
      yield* TestClock.adjust(2000);
      yield* Effect.promise(() => setImmediate());
      assert.equal(calls, 2);
      assert.ok(
        readAtom(errorsAtom).some(
          (error) => error.message === "Comment not through yet — trying again…",
        ),
      );

      // Advance TestClock through the second retry pause -> accepted.
      yield* TestClock.adjust(2000);
      yield* Fiber.join(fiber);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  assert.equal(calls, 3);
  assert.equal(applied.length, 1);
  assert.equal((await handle.answer)?.attempt, handle.event.attempt);
  assert.equal(
    readAtom(errorsAtom).some((error) => error.message.includes("not through yet")),
    false,
    "held retry error must clear once delivery settles",
  );
  assert.equal((await handle.answer).attempt, handle.event.attempt);
});

test("a send the server answers without taking reads as unsent until it gets through", async (t) => {
  const { delivery } = setupDelivery(t);
  applicationState.setReach({ reach: "reached" });
  let taking = false;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const path = new URL(url, location.href).pathname;
    if (path === "/api/interaction") return new Response(null, { status: 204 });
    return taking
      ? accepts(JSON.parse(String(init?.body)).attempt)
      : Response.json({ ok: false, error: "No space left" }, { status: 500 });
  });
  const handles = ["one", "two"].map((text) =>
    delivery.enqueue({ kind: "comment", text }),
  );
  assert.deepEqual(unsent(), [false, false]);
  await Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(delivery.drainEffect);
      yield* Effect.promise(() => setImmediate());
      assert.deepEqual(unsent(), [true, true]);
      taking = true;
      yield* TestClock.adjust(2000);
      yield* Fiber.join(fiber);
    }).pipe(Effect.provide(TestClock.layer())),
  );
  assert.ok(await handles[1].answer);
  assert.ok(!unsent().includes(true));
});

test("a send the network never answers reads as unsent after two seconds, and goes on", async (t) => {
  const { delivery } = setupDelivery(t);
  applicationState.setReach({ reach: "reached" });
  const answered = Promise.withResolvers();
  let tries = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (new URL(url, location.href).pathname === "/api/interaction")
      return new Response(null, { status: 204 });
    tries += 1;
    await answered.promise;
    return accepts(JSON.parse(String(init?.body)).attempt);
  });
  const handle = delivery.enqueue({ kind: "comment", text: "one" });
  await Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(delivery.drainEffect);
      yield* TestClock.adjust(1999);
      assert.deepEqual(unsent(), [false]);
      yield* TestClock.adjust(1);
      assert.deepEqual(unsent(), [true]);
      answered.resolve();
      yield* Fiber.join(fiber);
    }).pipe(Effect.provide(TestClock.layer())),
  );
  assert.ok(await handle.answer);
  assert.equal(tries, 1);
  assert.ok(!unsent().includes(true));
});

test("sends behind a slow one read as unsent until each gets through", async (t) => {
  const { delivery } = setupDelivery(t);
  applicationState.setReach({ reach: "reached" });
  let answer;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (new URL(url, location.href).pathname === "/api/interaction")
      return new Response(null, { status: 204 });
    await new Promise((resolve) => (answer = resolve));
    return accepts(JSON.parse(String(init?.body)).attempt);
  });
  const attempts = ["one", "two", "three"].map(
    (text) => delivery.enqueue({ kind: "comment", text }).event.attempt,
  );
  const said = [];
  const stop = documentRuntime.registry.subscribe(
    applicationState.atom,
    ({ effective }) => {
      const last = effective.workflows.find(
        ({ id }) => id === `pending:${attempts[2]}`,
      );
      if (last && last.unsent !== said.at(-1)) said.push(last.unsent);
    },
  );
  t.after(stop);
  await Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(delivery.drainEffect);
      for (let sent = 0; sent < attempts.length; sent++) {
        yield* TestClock.adjust(3000);
        answer();
        yield* Effect.promise(() => setImmediate());
      }
      yield* Fiber.join(fiber);
    }).pipe(Effect.provide(TestClock.layer())),
  );
  // Unsent until its own answer, and never queued before it.
  assert.deepEqual(said, [true, false]);
  // Nothing waits now, so the next send starts afresh.
  assert.equal(applicationState.peek().missed, false);
});

test("a send behind a refused one stays unsent until its own try gets through", async (t) => {
  const { delivery } = setupDelivery(t);
  applicationState.setReach({ reach: "reached" });
  const failure = () => Response.json({ ok: false, error: "Full" }, { status: 500 });
  const second = Promise.withResolvers();
  let tries = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const path = new URL(url, location.href).pathname;
    if (path === "/api/interaction") return new Response(null, { status: 204 });
    const { attempt } = JSON.parse(String(init?.body));
    tries += 1;
    if (tries === 1) return failure();
    if (tries === 2)
      return Response.json(
        { ok: false, error: "refused", final: true, attempt },
        { status: 409 },
      );
    if (tries === 3) return second.promise;
    return accepts(attempt);
  });
  let waits;
  const said = [];
  const stop = documentRuntime.registry.subscribe(
    applicationState.atom,
    ({ effective }) => {
      const send = effective.workflows.find(({ id }) => id === `pending:${waits}`);
      if (send && send.unsent !== said.at(-1)) said.push(send.unsent);
    },
  );
  t.after(stop);

  delivery.enqueue({ kind: "comment", text: "one" });
  await Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(delivery.drainEffect);
      yield* Effect.promise(() => setImmediate());
      waits = delivery.enqueue({ kind: "comment", text: "two" }).event.attempt;
      yield* TestClock.adjust(2000);
      yield* Effect.promise(() => setImmediate());
      assert.equal(tries, 3);
      second.resolve(failure());
      yield* Effect.promise(() => setImmediate());
      assert.deepEqual(said, [true]);
      yield* TestClock.adjust(2000);
      yield* Fiber.join(fiber);
    }).pipe(Effect.provide(TestClock.layer())),
  );
  // Nothing waits now, so the next send starts afresh.
  assert.equal(applicationState.peek().missed, false);
});

test("retry errors name a reaction, lost access and an undo", async (t) => {
  const { delivery } = setupDelivery(t);
  let calls = 0;
  let first;
  let second;
  t.mock.method(globalThis, "fetch", async (url) => {
    const path = new URL(url, location.href).pathname;
    if (path === "/api/interaction") return new Response(null, { status: 204 });
    assert.equal(path, "/api/event");
    calls += 1;
    if (calls === 1) throw new TypeError("Failed to fetch");
    if (calls === 2) return new Response("{}", { status: 401 });
    if (calls === 3) {
      return accepts(first.event.attempt);
    }
    if (calls === 4) throw new TypeError("Failed to fetch");
    return accepts(second.event.attempt);
  });

  first = delivery.enqueue({ kind: "comment", emoji: "👍", revision: 1 });

  await Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(delivery.drainEffect);
      yield* Effect.promise(() => setImmediate());
      assert.equal(
        readAtom(errorsAtom)[0]?.message,
        "Reaction not through yet — trying again…",
      );

      // Lose tab access before the next retry, and queue an undo behind the reaction.
      second = delivery.enqueue({ kind: "undo", undoes: "ev-1" });
      yield* TestClock.adjust(2000);
      yield* Effect.promise(() => setImmediate());
      assert.equal(
        readAtom(errorsAtom)[0]?.message,
        "This tab lost access — open its link in a new tab",
      );

      // Reaction succeeds on call 3; undo fails offline on call 4.
      yield* TestClock.adjust(2000);
      yield* Effect.promise(() => setImmediate());
      assert.equal(
        readAtom(errorsAtom)[0]?.message,
        "Undo not through yet — trying again…",
      );

      yield* TestClock.adjust(2000);
      yield* Fiber.join(fiber);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  assert.equal((await first.answer).attempt, first.event.attempt);
  assert.equal((await second.answer).attempt, second.event.attempt);
});

test("a send while the server can't be reached waits without an error", async (t) => {
  const { delivery } = setupDelivery(t);
  applicationState.setReach({ reach: "unreachable" });
  let calls = 0;
  let handle;
  t.mock.method(globalThis, "fetch", async (url) => {
    if (new URL(url, location.href).pathname === "/api/interaction")
      return new Response(null, { status: 204 });
    calls += 1;
    if (calls === 1) throw new TypeError("Failed to fetch");
    return accepts(handle.event.attempt);
  });
  handle = delivery.enqueue({ kind: "comment", text: "while offline" });
  await Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(delivery.drainEffect);
      yield* Effect.promise(() => setImmediate());
      assert.equal(calls, 1);
      assert.deepEqual(readAtom(errorsAtom), []);
      yield* TestClock.adjust(2000);
      yield* Fiber.join(fiber);
    }).pipe(Effect.provide(TestClock.layer())),
  );
  assert.equal((await handle.answer).attempt, handle.event.attempt);
  applicationState.adopt(servedState({ taken: ++seq, reading: `held-${seq}` }));
});

test("a notice says what waits for the server, where no message draws its receipt", (t) => {
  const { delivery } = setupDelivery(t);
  t.mock.method(globalThis, "fetch", async () => {
    throw new TypeError("Failed to fetch");
  });
  const held = servedState({ taken: ++seq, reading: `held-${seq}` });
  held.browser.views[1].thread.threads = [
    servedThread([servedMessage("asked", { kind: "comment" })]),
  ];
  applicationState.adopt(held);
  applicationState.setReach({ reach: "unreachable" });
  t.after(() =>
    applicationState.adopt(servedState({ taken: ++seq, reading: `held-${seq}` })),
  );
  const notices = (event) => {
    const before = readAtom(noticeReadingAtom);
    delivery.drain(
      delivery.enqueue({ revision: 1, attempt: `waiting-${++attempts}`, ...event }),
    );
    return readAtom(noticeReadingAtom) !== before;
  };
  assert.equal(notices({ kind: "comment", text: "Anyone?" }), false);
  assert.equal(notices({ kind: "reply", parent: "asked", text: "Yes" }), false);
  assert.equal(notices({ kind: "reply", parent: "asked", emoji: "👍" }), true);
  assert.equal(notices({ kind: "resolve", thread: "asked" }), true);
});

test("observing admission through a poll interrupts an active retry pause immediately", async (t) => {
  const { delivery } = setupDelivery(t);
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    const path = new URL(url, location.href).pathname;
    if (path === "/api/interaction") return new Response(null, { status: 204 });
    assert.equal(path, "/api/event");
    calls += 1;
    throw new TypeError("Failed to fetch");
  });

  const handle = delivery.enqueue({ kind: "comment", text: "from poll" });
  const accepted = admittedEvent(handle.event.attempt);

  await Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(delivery.drainEffect);
      // Let the first POST fail and enter the 2000 ms retry sleep.
      yield* Effect.promise(() => setImmediate());
      assert.equal(calls, 1);
      assert.ok(
        readAtom(errorsAtom).some((error) => error.message.includes("not through yet")),
      );

      // Do NOT advance TestClock: a reading that logs the gesture interrupts the sleep.
      logs(accepted);
      yield* Fiber.join(fiber);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  assert.equal(calls, 1, "poll admission must not wait for or send another POST");
  assert.equal(
    readAtom(errorsAtom).some((error) => error.message.includes("not through yet")),
    false,
    "held retry error must clear when poll admission wins",
  );
  assert.equal((await handle.answer).id, accepted.id);
});

test("interrupting an in-flight POST on poll admission still pairs sends and acked", async (t) => {
  const { delivery } = setupDelivery(t);
  let aborted = false;
  t.mock.method(globalThis, "fetch", (url, init) => {
    const path = new URL(url, location.href).pathname;
    if (path === "/api/interaction")
      return Promise.resolve(new Response(null, { status: 204 }));
    assert.equal(path, "/api/event");
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        aborted = true;
        reject(new DOMException("aborted", "AbortError"));
      });
    });
  });

  const handle = delivery.enqueue({ kind: "comment", text: "in flight" });
  const accepted = admittedEvent(handle.event.attempt);

  await Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(delivery.drainEffect);
      yield* Effect.promise(() => setImmediate());
      logs(accepted);
      yield* Fiber.join(fiber);
    }),
  );

  const traffic = JSON.parse(document.documentElement.getAttribute("data-lf-traffic"));
  assert.equal(aborted, true);
  assert.equal(traffic.acked, traffic.sends);
  assert.equal((await handle.answer).id, accepted.id);
});

test("a send abandoned with its server goes again, and the gesture behind it follows", async (t) => {
  const { delivery } = setupDelivery(t);
  const posted = [];
  let answers = false;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const path = new URL(url, location.href).pathname;
    if (path === "/api/interaction") return new Response(null, { status: 204 });
    assert.equal(path, "/api/event");
    const { attempt } = JSON.parse(String(init?.body));
    posted.push(attempt);
    // A connection that died without a word: only the page can end the request.
    if (!answers)
      return new Promise((_, reject) =>
        init.signal.addEventListener("abort", () => reject(init.signal.reason)),
      );
    return accepts(attempt);
  });

  const first = delivery.enqueue({ kind: "comment", text: "one" });
  const second = delivery.enqueue({ kind: "comment", text: "two" });
  await Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(delivery.drainEffect);
      yield* Effect.promise(() => setImmediate());
      assert.deepEqual(posted, [first.event.attempt]);

      yield* getService(ServerClient).abandonRequests;
      yield* Effect.promise(() => setImmediate());
      assert.match(readAtom(errorsAtom)[0]?.message, /not through yet/u);

      answers = true;
      yield* TestClock.adjust(2000);
      yield* Fiber.join(fiber);
      assert.deepEqual(posted, [
        first.event.attempt,
        first.event.attempt,
        second.event.attempt,
      ]);
    }).pipe(Effect.provide(TestClock.layer())),
  );
});

// A reading that logs a gesture takes it off the application's ledger before its sender
// has the answer that reading came with. Its attempt names it until the sender has it,
// or a second gesture under the same attempt would take the first one's answer.
test("an attempt stays taken until its sender has its answer, after a reading logs it", (t) => {
  const { delivery } = setupDelivery(t);
  const handle = delivery.enqueue({
    kind: "comment",
    text: "first",
    attempt: "reused",
  });
  const admitted = admittedEvent("reused");
  applicationState.accept("reused", admitted);
  logs(admitted);
  assert.equal(applicationState.entry("reused"), undefined);
  assert.equal(
    delivery.enqueue({ kind: "comment", text: "second", attempt: "reused" }),
    null,
  );
  handle.resolve(admitted);
});

test("a final server refusal settles without retrying and reports the server's reason", async (t) => {
  const { delivery, rejected } = setupDelivery(t);
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    const path = new URL(url, location.href).pathname;
    if (path === "/api/interaction") return new Response(null, { status: 204 });
    assert.equal(path, "/api/event");
    calls += 1;
    return Response.json(
      { ok: false, final: true, error: "section is locked" },
      { status: 409 },
    );
  });

  const handle = delivery.enqueue({ kind: "comment", text: "locked" });

  await Effect.runPromise(delivery.drainEffect.pipe(Effect.provide(TestClock.layer())));

  assert.equal(calls, 1);
  assert.deepEqual(rejected, [handle.event.attempt]);
  assert.equal(await handle.answer, null);
  await setImmediate();
  assert.equal(
    readAtom(errorsAtom)[0]?.message,
    "Comment not saved: Commented “locked” — section is locked",
  );
});

test("an action says what its tab had read, and a refusal names each act before the reason", async (t) => {
  const { delivery } = setupDelivery(t);
  const posted = [];
  t.mock.method(globalThis, "fetch", async (url, { body } = {}) => {
    if (new URL(url, location.href).pathname === "/api/interaction")
      return new Response(null, { status: 204 });
    posted.push(JSON.parse(body));
    return Response.json(
      { ok: false, final: true, error: "it changed" },
      { status: 400 },
    );
  });
  const act = {
    kind: "action",
    widget: "roof",
    verb: "choose",
    detail: {},
    says: "set the roof",
    revision: 1,
  };
  const { through_seq } = applicationState.peek().authoritative.browser.basis;

  delivery.enqueue(act);
  const second = delivery.enqueue(act);
  await Effect.runPromise(delivery.drainEffect.pipe(Effect.provide(TestClock.layer())));

  assert.deepEqual(
    posted.map(({ through_seq }) => through_seq),
    [through_seq, through_seq],
  );
  assert.equal(await second.answer, null);
  await setImmediate();
  const said = readAtom(errorsAtom).map(({ message }) => message);
  assert.deepEqual(
    said,
    Array(2).fill("Not saved: Set the roof in a widget — it changed"),
  );
});

test("an attempt starts with its browser's id, which every tab shares after a clearing", (t) => {
  const start = () => newAttempt().slice(0, 32);
  const [one, other] = [newAttempt(), newAttempt()];
  assert.equal(one.slice(0, 32), other.slice(0, 32));
  assert.notEqual(one, other);
  // The next load, or another tab, finds the id the first kept.
  const key = Object.keys(localStorage).find((name) => name.endsWith("lf-browser"));
  assert.equal(localStorage[key], one.slice(0, 32));
  // Cleared, the store gets the same id back.
  localStorage.clear();
  assert.equal(start(), one.slice(0, 32));
  // A tab opened after a clearing has put its own there first.
  localStorage[key] = "b".repeat(32);
  assert.equal(start(), "b".repeat(32));
  t.mock.getter(globalThis, "localStorage", () => {
    throw new Error("refused");
  });
  assert.equal(newAttempt().length, 32);
});

test("a refusal gives back its words and its reply's with the error, before either sender hears", async (t) => {
  const { delivery } = setupDelivery(t);
  t.mock.method(globalThis, "fetch", async (url) => {
    const path = new URL(url, location.href).pathname;
    if (path !== "/api/event") return new Response(null, { status: 204 });
    return Response.json(
      { ok: false, final: true, error: "refused before append" },
      { status: 400 },
    );
  });
  // What the user finds as `sent`'s sender hears.
  const heard = [];
  const send = (ctx, text, event) => {
    saveDraft(ctx, text);
    let sent;
    sendMessage(
      ctx,
      () => true,
      (attempt) => (sent = delivery.enqueue({ ...event, text, attempt })).answer,
      () => heard.push(`back to ${loadDraft(ctx)?.text}`),
    );
    assert.equal(loadDraft(ctx), null);
    void sent.answer.then(() =>
      heard.push([
        loadDraft(PAGE_DRAFT)?.text,
        loadDraft(PAGE_DRAFT)?.held,
        readAtom(errorsAtom)[0]?.message.includes("refused before append"),
      ]),
    );
    return sent.event.attempt;
  };
  const comment = send(PAGE_DRAFT, "refused", { kind: "comment" });
  send(replyContext(comment), "under it", {
    kind: "reply",
    parent: applicationState.entry(comment).localId,
  });

  await Effect.runPromise(delivery.drainEffect.pipe(Effect.provide(TestClock.layer())));
  await setImmediate();

  const found = ["refused", "under it", true];
  assert.deepEqual(heard, ["back to refused", found, found]);
});

test("an answer that says nothing of the gesture is no answer, so the gesture goes again", async (t) => {
  const { delivery } = setupDelivery(t);
  // What something between the page and its server may say in its place.
  const bodies = [
    "null",
    '"ok"',
    "[]",
    '{"ok":true}',
    '{"ok":true,"event":{"id":"ev-other","attempt":"another"}}',
    "<h1>Sign in to Wi-Fi</h1>",
  ];
  const posted = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const path = new URL(url, location.href).pathname;
    if (path === "/api/interaction") return new Response(null, { status: 204 });
    assert.equal(path, "/api/event");
    const { attempt } = JSON.parse(String(init?.body));
    posted.push(attempt);
    const body = bodies[posted.length - 1];
    return body === undefined ? accepts(attempt) : new Response(body);
  });

  const first = delivery.enqueue({ kind: "comment", text: "one" });
  const second = delivery.enqueue({ kind: "comment", text: "two" });
  await Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(delivery.drainEffect);
      for (const body of bodies) {
        yield* Effect.promise(() => setImmediate());
        assert.equal(
          readAtom(errorsAtom)[0]?.message,
          "Comment not through yet — trying again…",
          body,
        );
        yield* TestClock.adjust(2000);
      }
      yield* Fiber.join(fiber);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  assert.equal((await first.answer).attempt, first.event.attempt);
  assert.equal((await second.answer).attempt, second.event.attempt);
  assert.deepEqual(posted, [
    ...Array(bodies.length + 1).fill(first.event.attempt),
    second.event.attempt,
  ]);
});

test("an answer whose state this page can't read still says the log holds the gesture", async (t) => {
  const { delivery, applied } = setupDelivery(t);
  const reported = Promise.withResolvers();
  t.mock.method(console, "error", () => {});
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const path = new URL(url, location.href).pathname;
    if (path === "/api/interaction") return new Response(null, { status: 204 });
    const event = JSON.parse(String(init?.body));
    if (event.kind === "error") {
      reported.resolve(event.text);
      return Response.json({ ok: true, event });
    }
    return event.text === "malformed"
      ? Response.json({ ok: true, event: admittedEvent(event.attempt), state: {} })
      : accepts(event.attempt);
  });

  const first = delivery.enqueue({ kind: "comment", text: "malformed" });
  const second = delivery.enqueue({ kind: "comment", text: "behind it" });
  await Effect.runPromise(delivery.drainEffect.pipe(Effect.provide(TestClock.layer())));

  assert.equal((await first.answer).attempt, first.event.attempt);
  assert.equal((await second.answer).attempt, second.event.attempt);
  assert.equal(applied.length, 1);
  assert.match(await reported.promise, /state in event response/u);
});

test("accepted state is in hand before the gesture leaves the queue and its scoped application does not block the next send", async (t) => {
  const firstApplyGate = Promise.withResolvers();
  let firstReading = null;
  const stateApplicationLayer = StateApplication.layer({
    accountPending: () => {},
  }).pipe(
    Layer.provide(
      Layer.succeed(
        Versions,
        /** @type {any} */ ({
          prepareActivation: (state) =>
            state.reading === firstReading
              ? Effect.promise(() => firstApplyGate.promise).pipe(Effect.as(null))
              : Effect.succeed(null),
          rereads: Stream.empty,
        }),
      ),
    ),
  );
  const { delivery } = setupDelivery(t, { stateApplicationLayer });
  const stateApplication = getService(StateApplication);

  const posted = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const path = new URL(url, location.href).pathname;
    if (path === "/api/interaction") return new Response(null, { status: 204 });
    const { attempt } = JSON.parse(String(init?.body));
    posted.push(attempt);
    const event = admittedEvent(attempt);
    const nextState = servedState({
      taken: ++seq,
      reading: `r-${seq}`,
      events: [event],
    });
    nextState.layer.identity = undefined;
    if (posted.length === 1) firstReading = nextState.reading;
    return Response.json({ ok: true, event, needs_reply: false, state: nextState });
  });

  const first = delivery.enqueue({ kind: "comment", text: "first" });
  const second = delivery.enqueue({ kind: "comment", text: "second" });
  let inHandAtAccept = null;
  const stopSendingWatch = documentRuntime.registry.subscribe(
    sendingAtom,
    (attempts) => {
      if (inHandAtAccept === null && !attempts.includes(first.event.attempt))
        inHandAtAccept = stateApplication.stateInHand()?.reading ?? null;
    },
  );
  t.after(stopSendingWatch);

  let firstResolved = false;
  void first.answer.then(() => {
    firstResolved = true;
  });

  // Drain finishes POSTing both gestures without waiting for first's state application.
  await Effect.runPromise(delivery.drainEffect.pipe(Effect.provide(TestClock.layer())));
  await setImmediate();
  assert.deepEqual(posted, [first.event.attempt, second.event.attempt]);
  assert.equal(inHandAtAccept, firstReading);
  assert.equal(firstResolved, false);
  assert.equal((await second.answer).attempt, second.event.attempt);

  // Settling first's state application resolves first.answer.
  firstApplyGate.resolve();
  assert.equal((await first.answer).attempt, first.event.attempt);
});

test("bookkeeping delivery reports accepted, refused, or unreached and applies returned state", async (t) => {
  const { delivery, applied } = setupDelivery(t);
  let mode = "accept";
  t.mock.method(globalThis, "fetch", async (url) => {
    const path = new URL(url, location.href).pathname;
    if (path === "/api/interaction") return new Response(null, { status: 204 });
    if (mode === "unreached") throw new TypeError("Failed to fetch");
    if (mode === "refused")
      return Response.json({ ok: false, final: true, error: "gone" }, { status: 400 });
    return Response.json({
      ok: true,
      event: {
        id: `ev-${++seq}`,
        seq,
        kind: "seen",
        revision: 1,
        ts: "2026-12-01T00:00:00Z",
      },
      state: servedState({ taken: ++seq, reading: `r-${seq}` }),
    });
  });

  assert.equal(
    await delivery.deliverBookkeeping({ kind: "seen", revision: 1 }),
    "accepted",
  );
  assert.equal(applied.length, 1);

  mode = "refused";
  assert.equal(
    await delivery.deliverBookkeeping({ kind: "seen", revision: 1 }),
    "refused",
  );

  mode = "unreached";
  assert.equal(
    await delivery.deliverBookkeeping({ kind: "seen", revision: 1 }),
    "unreached",
  );
});

test("a fault in a bookkeeping send reaches its sender rather than reading as unreached", async (t) => {
  const { delivery } = setupDelivery(t);
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 204 }));
  // A body that can't be written as JSON is Leaf's own mistake, not a lost request.
  const event = { kind: "seen", revision: 1n };
  await assert.rejects(delivery.deliverBookkeeping(event), TypeError);
});
