/* Event delivery: serial POST, retries with held error, admission via poll race,
   and final refusal with dependent cleanup.

   `drainEffect` runs under Effect's `TestClock`, so retry pauses advance deterministically
   with no wall-clock waits. */
import assert from "node:assert/strict";
import test from "node:test";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { Context, Effect, Latch, Layer, Queue, Stream } from "/vendor/effect-ui.js";
import { openLayer } from "./open-layer.mjs";
import {
  applicationState,
  sendingAtom,
  unsentAtom,
} from "/runtime/state/semantic-state.js";
import { servedState } from "../served.mjs";
import { readAtom } from "/runtime/base/state-atom.js";
import { effectTest } from "./effect-test.mjs";

const canonical = document.createElement("link");
canonical.rel = "canonical";
canonical.dataset.lfRuntime = "";
canonical.href = "https://leaf.test/";
document.head.append(canonical);

const { coreServicesLayer } = await import("/runtime/document-root.js");
const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
const { errorsAtom } = await import("/runtime/transport/errors.js");
const { ServerClient } = await import("/runtime/transport/server-client.js");
const { runtimeAtoms } = await import("/runtime/state/context.js");
const { newAttempt } = await import("/runtime/state/storage.js");
const { deriveEventId } = await import("/runtime/shared/event-id.js");
const { Delivery } = await import("/runtime/host/delivery.js");
const { StateApplication } = await import("/runtime/host/state-application.js");
const { Versions } = await import("/runtime/features/version.js");
const { PAGE_DRAFT, loadDraft, replyContext, saveDraft } =
  await import("/runtime/records/drafts.js");
const { sendMessage } = await import("/runtime/records/draft-delivery.js");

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
  id: deriveEventId(attempt),
  seq: ++seq,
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

const deliveryLayer = (stateApplicationLayer) => {
  const applied = [];
  const rejected = [];
  const appLayer =
    stateApplicationLayer ??
    Layer.succeed(StateApplication, {
      stateInHand: () => readAtom(runtimeAtoms.state),
      receiveState: (state) =>
        Effect.sync(() => {
          applied.push(state);
        }),
      settle: (commit) => Effect.sync(commit),
    });
  return {
    applied,
    rejected,
    layer: Delivery.layer({
      accountRefused: (attempts) => rejected.push(...attempts),
    }).pipe(Layer.provideMerge(appLayer), Layer.provideMerge(coreServicesLayer)),
  };
};

const clearUnresolved = () => {
  window.happyDOM.cancelAsync();
  const remaining = applicationState.peek().unresolved;
  for (const entry of remaining) applicationState.refuse(entry.event.attempt);
};

function setupDelivery(t) {
  const { layer, ...heard } = deliveryLayer();
  const scope = openLayer(layer);
  t.after(() => {
    scope.close();
    clearUnresolved();
  });
  return { delivery: scope.get(Delivery), ...heard };
}

const setupDeliveryEffect = (t, { stateApplicationLayer } = {}) =>
  Effect.gen(function* () {
    const { layer, ...heard } = deliveryLayer(stateApplicationLayer);
    const ctx = yield* Layer.build(layer);
    t.after(clearUnresolved);
    return {
      delivery: Context.get(ctx, Delivery),
      serverClient: Context.get(ctx, ServerClient),
      stateApplication: Context.get(ctx, StateApplication),
      ...heard,
    };
  });

/** Wait until `reached()` holds and its try has failed: a try in flight holds its 120 s
 *  timeout on `TestClock`, and a retry pause does not. */
const waitForRetryPause = (reached) =>
  TestClock.testClockWith((clock) =>
    Effect.yieldNow.pipe(
      Effect.repeat({
        until: () => {
          const { timestamp, sleeps } = clock.stateUnsafe();
          return reached() && !sleeps.some(([at]) => at - timestamp > 60_000);
        },
        times: 100,
      }),
      Effect.andThen(Effect.yieldNow),
      Effect.andThen(
        Effect.sync(() => assert.ok(reached(), "delivery never entered retry pause")),
      ),
    ),
  );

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
  const secondStarted = Promise.withResolvers();
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const path = new URL(url, location.href).pathname;
    if (path === "/api/interaction") return new Response(null, { status: 204 });
    assert.equal(path, "/api/event");
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    const body = JSON.parse(String(init?.body));
    const gate = Promise.withResolvers();
    gates.push(gate);
    if (gates.length === 2) secondStarted.resolve();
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
  await secondStarted.promise;
  assert.equal(gates.length, 2);
  gates[1].resolve(undefined);
  const [initialState, secondAnswer] = await Promise.all([first.answer, second.answer]);
  assert.equal(maxInFlight, 1);
  assert.equal(initialState.attempt, first.event.attempt);
  assert.equal(secondAnswer.attempt, second.event.attempt);
});

effectTest(
  "a send retries until accepted, and only an answer that fails it raises an error",
  (t) =>
    Effect.gen(function* () {
      const { delivery, applied } = yield* setupDeliveryEffect(t);
      let calls = 0;
      let handle;
      t.mock.method(globalThis, "fetch", async (url) => {
        const path = new URL(url, location.href).pathname;
        if (path === "/api/interaction") return new Response(null, { status: 204 });
        assert.equal(path, "/api/event");
        calls += 1;
        if (calls === 1) throw new TypeError("Failed to fetch");
        if (calls === 2) return new Response("starting container", { status: 503 });
        // The connection fails once the answer has begun.
        if (calls === 3)
          return new Response(
            new globalThis.ReadableStream({
              start: (body) => body.error(new TypeError("network error")),
            }),
          );
        return accepts(handle.event.attempt);
      });

      handle = delivery.enqueue({ kind: "comment", text: "hello" });

      const fiber = yield* Effect.forkChild(delivery.drainEffect);
      // Let the forked fiber issue the first POST, fail, and enter the 2000 ms retry pause.
      yield* waitForRetryPause(() => calls === 1);
      assert.deepEqual(readAtom(errorsAtom), []);
      assert.equal(readAtom(unsentAtom), true);

      // Advance TestClock through the first retry pause -> hits 503.
      yield* TestClock.adjust(2000);
      yield* waitForRetryPause(() => calls === 2);
      assert.ok(
        readAtom(errorsAtom).some(
          (error) => error.message === "Comment not through yet — trying again…",
        ),
      );

      // Through the second retry pause -> the answer is cut off.
      yield* TestClock.adjust(2000);
      yield* waitForRetryPause(() => calls === 3);
      assert.deepEqual(readAtom(errorsAtom), []);

      // Advance TestClock through the third retry pause -> accepted.
      yield* TestClock.adjust(2000);
      yield* Fiber.join(fiber);

      assert.equal(calls, 4);
      assert.equal(applied.length, 1);
      const answer = yield* Effect.promise(() => handle.answer);
      assert.equal(answer?.attempt, handle.event.attempt);
      assert.equal(
        readAtom(errorsAtom).some((error) => error.message.includes("not through yet")),
        false,
        "held retry error must clear once delivery settles",
      );
    }),
);

effectTest(
  "a send the server answers without taking reads as unsent until it gets through",
  (t) =>
    Effect.gen(function* () {
      const { delivery } = yield* setupDeliveryEffect(t);
      applicationState.setReach({ reach: "reached" });
      let taking = false;
      let tries = 0;
      t.mock.method(globalThis, "fetch", async (url, init) => {
        const path = new URL(url, location.href).pathname;
        if (path === "/api/interaction") return new Response(null, { status: 204 });
        tries += 1;
        return taking
          ? accepts(JSON.parse(String(init?.body)).attempt)
          : Response.json({ ok: false, error: "No space left" }, { status: 500 });
      });
      const handles = ["one", "two"].map((text) =>
        delivery.enqueue({ kind: "comment", text }),
      );
      assert.deepEqual(unsent(), [false, false]);
      const fiber = yield* Effect.forkChild(delivery.drainEffect);
      yield* waitForRetryPause(() => tries === 1);
      assert.deepEqual(unsent(), [true, true]);
      taking = true;
      yield* TestClock.adjust(2000);
      yield* Fiber.join(fiber);
      assert.ok(yield* Effect.promise(() => handles[1].answer));
      assert.ok(!unsent().includes(true));
    }),
);

effectTest(
  "a send the network never answers reads as unsent after two seconds, and goes on",
  (t) =>
    Effect.gen(function* () {
      const { delivery } = yield* setupDeliveryEffect(t);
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
      const fiber = yield* Effect.forkChild(delivery.drainEffect);
      yield* TestClock.adjust(1999);
      assert.deepEqual(unsent(), [false]);
      yield* TestClock.adjust(1);
      assert.deepEqual(unsent(), [true]);
      answered.resolve();
      yield* Fiber.join(fiber);
      assert.ok(yield* Effect.promise(() => handle.answer));
      assert.equal(tries, 1);
      assert.ok(!unsent().includes(true));
    }),
);

effectTest("sends behind a slow one read as unsent until each gets through", (t) =>
  Effect.gen(function* () {
    const { delivery } = yield* setupDeliveryEffect(t);
    applicationState.setReach({ reach: "reached" });
    const started = yield* Queue.unbounded();
    t.mock.method(globalThis, "fetch", async (url, init) => {
      if (new URL(url, location.href).pathname === "/api/interaction")
        return new Response(null, { status: 204 });
      await new Promise((resolve) => Queue.offerUnsafe(started, resolve));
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
          ({ id }) => id === deriveEventId(attempts[2]),
        );
        if (last && last.unsent !== said.at(-1)) said.push(last.unsent);
      },
    );
    t.after(stop);
    const fiber = yield* Effect.forkChild(delivery.drainEffect);
    for (let sent = 0; sent < attempts.length; sent++) {
      const answer = yield* Queue.take(started);
      yield* TestClock.adjust(3000);
      answer();
    }
    yield* Fiber.join(fiber);
    // Unsent until its own answer, and never queued before it.
    assert.deepEqual(said, [true, false]);
    // Nothing waits now, so the next send starts afresh.
    assert.equal(applicationState.peek().missed, false);
  }),
);

effectTest(
  "a send behind a refused one stays unsent until its own try gets through",
  (t) =>
    Effect.gen(function* () {
      const { delivery } = yield* setupDeliveryEffect(t);
      applicationState.setReach({ reach: "reached" });
      const failure = () =>
        Response.json({ ok: false, error: "Full" }, { status: 500 });
      const second = Promise.withResolvers();
      const thirdStarted = yield* Latch.make(false);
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
        if (tries === 3) {
          thirdStarted.openUnsafe();
          return second.promise;
        }
        return accepts(attempt);
      });
      let waits;
      const said = [];
      const stop = documentRuntime.registry.subscribe(
        applicationState.atom,
        ({ effective }) => {
          const send = effective.workflows.find(
            ({ id }) => id === (waits ? deriveEventId(waits) : ""),
          );
          if (send && send.unsent !== said.at(-1)) said.push(send.unsent);
        },
      );
      t.after(stop);

      delivery.enqueue({ kind: "comment", text: "one" });
      const fiber = yield* Effect.forkChild(delivery.drainEffect);
      yield* waitForRetryPause(() => tries === 1);
      waits = delivery.enqueue({ kind: "comment", text: "two" }).event.attempt;
      yield* TestClock.adjust(2000);
      yield* thirdStarted.await;
      assert.equal(tries, 3);
      second.resolve(failure());
      yield* waitForRetryPause(() => tries === 3);
      assert.deepEqual(said, [true]);
      yield* TestClock.adjust(2000);
      yield* Fiber.join(fiber);
      // Nothing waits now, so the next send starts afresh.
      assert.equal(applicationState.peek().missed, false);
    }),
);

effectTest("retry errors name a reaction, lost access and an undo", (t) =>
  Effect.gen(function* () {
    const { delivery } = yield* setupDeliveryEffect(t);
    let calls = 0;
    let first;
    let second;
    t.mock.method(globalThis, "fetch", async (url) => {
      const path = new URL(url, location.href).pathname;
      if (path === "/api/interaction") return new Response(null, { status: 204 });
      assert.equal(path, "/api/event");
      calls += 1;
      if (calls === 1 || calls === 4) return new Response("", { status: 503 });
      if (calls === 2) return new Response("{}", { status: 401 });
      if (calls === 3) {
        return accepts(first.event.attempt);
      }
      return accepts(second.event.attempt);
    });

    first = delivery.enqueue({ kind: "comment", emoji: "👍", revision: 1 });

    const fiber = yield* Effect.forkChild(delivery.drainEffect);
    yield* waitForRetryPause(() => calls === 1);
    assert.equal(
      readAtom(errorsAtom)[0]?.message,
      "Reaction not through yet — trying again…",
    );

    // Lose tab access before the next retry, and queue an undo behind the reaction.
    second = delivery.enqueue({ kind: "undo", undoes: "ev-1" });
    yield* TestClock.adjust(2000);
    yield* waitForRetryPause(() => calls === 2);
    assert.equal(
      readAtom(errorsAtom)[0]?.message,
      "Lost access — open the agent’s link in a new tab",
    );

    // Reaction succeeds on call 3; the server fails the undo on call 4.
    yield* TestClock.adjust(2000);
    yield* waitForRetryPause(() => calls === 4);
    assert.equal(
      readAtom(errorsAtom)[0]?.message,
      "Undo not through yet — trying again…",
    );

    yield* TestClock.adjust(2000);
    yield* Fiber.join(fiber);

    assert.equal(
      (yield* Effect.promise(() => first.answer)).attempt,
      first.event.attempt,
    );
    assert.equal(
      (yield* Effect.promise(() => second.answer)).attempt,
      second.event.attempt,
    );
  }),
);

effectTest("a send while the server can't be reached waits without an error", (t) =>
  Effect.gen(function* () {
    const { delivery } = yield* setupDeliveryEffect(t);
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
    const fiber = yield* Effect.forkChild(delivery.drainEffect);
    yield* waitForRetryPause(() => calls === 1);
    assert.deepEqual(readAtom(errorsAtom), []);
    yield* TestClock.adjust(2000);
    yield* Fiber.join(fiber);
    assert.equal(
      (yield* Effect.promise(() => handle.answer)).attempt,
      handle.event.attempt,
    );
    applicationState.adopt(servedState({ taken: ++seq, reading: `held-${seq}` }));
  }),
);

effectTest("an act that draws no message waits to send from when the page knows", (t) =>
  Effect.gen(function* () {
    const { delivery } = yield* setupDeliveryEffect(t);
    applicationState.setReach({ reach: "reached" });
    const started = yield* Queue.unbounded();
    t.mock.method(globalThis, "fetch", async (url, init) => {
      if (new URL(url, location.href).pathname === "/api/interaction")
        return new Response(null, { status: 204 });
      await new Promise((resolve) => Queue.offerUnsafe(started, resolve));
      return accepts(JSON.parse(String(init?.body)).attempt);
    });
    for (const [act, knows] of [
      [{ kind: "resolve", thread: "asked" }, TestClock.adjust(2000)],
      [
        { kind: "reply", parent: "asked", emoji: "👍" },
        Effect.sync(() => applicationState.setReach({ reach: "unreachable" })),
      ],
    ]) {
      delivery.enqueue({ revision: 1, attempt: `waiting-${++attempts}`, ...act });
      const fiber = yield* Effect.forkChild(delivery.drainEffect);
      const answer = yield* Queue.take(started);
      assert.equal(readAtom(unsentAtom), false, act.kind);
      yield* knows;
      assert.equal(readAtom(unsentAtom), true, act.kind);
      answer();
      yield* Fiber.join(fiber);
      assert.equal(readAtom(unsentAtom), false, act.kind);
    }
    applicationState.adopt(servedState({ taken: ++seq, reading: `held-${seq}` }));
  }),
);

effectTest(
  "observing admission through a poll interrupts an active retry pause immediately",
  (t) =>
    Effect.gen(function* () {
      const { delivery } = yield* setupDeliveryEffect(t);
      let calls = 0;
      t.mock.method(globalThis, "fetch", async (url) => {
        const path = new URL(url, location.href).pathname;
        if (path === "/api/interaction") return new Response(null, { status: 204 });
        assert.equal(path, "/api/event");
        calls += 1;
        return new Response("starting container", { status: 503 });
      });

      const handle = delivery.enqueue({ kind: "comment", text: "from poll" });
      const accepted = admittedEvent(handle.event.attempt);

      const fiber = yield* Effect.forkChild(delivery.drainEffect);
      // Let the first POST fail and enter the 2000 ms retry sleep.
      yield* waitForRetryPause(() => calls === 1);
      assert.ok(
        readAtom(errorsAtom).some((error) => error.message.includes("not through yet")),
      );

      // Do NOT advance TestClock: a reading that logs the gesture interrupts the sleep.
      logs(accepted);
      yield* Fiber.join(fiber);

      assert.equal(calls, 1, "poll admission must not wait for or send another POST");
      assert.equal(
        readAtom(errorsAtom).some((error) => error.message.includes("not through yet")),
        false,
        "held retry error must clear when poll admission wins",
      );
      assert.equal((yield* Effect.promise(() => handle.answer)).id, accepted.id);
    }),
);

effectTest(
  "interrupting an in-flight POST on poll admission still pairs sends and acked",
  (t) =>
    Effect.gen(function* () {
      const { delivery } = yield* setupDeliveryEffect(t);
      let aborted = false;
      const inFlight = yield* Latch.make(false);
      t.mock.method(globalThis, "fetch", (url, init) => {
        const path = new URL(url, location.href).pathname;
        if (path === "/api/interaction")
          return Promise.resolve(new Response(null, { status: 204 }));
        assert.equal(path, "/api/event");
        inFlight.openUnsafe();
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            aborted = true;
            reject(new DOMException("aborted", "AbortError"));
          });
        });
      });

      const handle = delivery.enqueue({ kind: "comment", text: "in flight" });
      const accepted = admittedEvent(handle.event.attempt);

      const fiber = yield* Effect.forkChild(delivery.drainEffect);
      yield* inFlight.await;
      logs(accepted);
      yield* Fiber.join(fiber);

      const traffic = JSON.parse(
        document.documentElement.getAttribute("data-lf-traffic"),
      );
      assert.equal(aborted, true);
      assert.equal(traffic.acked, traffic.sends);
      assert.equal((yield* Effect.promise(() => handle.answer)).id, accepted.id);
    }),
);

effectTest(
  "a send abandoned with its server goes again, and the gesture behind it follows",
  (t) =>
    Effect.gen(function* () {
      const { delivery, serverClient } = yield* setupDeliveryEffect(t);
      const posted = [];
      let answers = false;
      const inFlight = yield* Latch.make(false);
      t.mock.method(globalThis, "fetch", async (url, init) => {
        const path = new URL(url, location.href).pathname;
        if (path === "/api/interaction") return new Response(null, { status: 204 });
        assert.equal(path, "/api/event");
        const { attempt } = JSON.parse(String(init?.body));
        posted.push(attempt);
        // A connection that died without a word: only the page can end the request.
        if (!answers) {
          inFlight.openUnsafe();
          return new Promise((_, reject) =>
            init.signal.addEventListener("abort", () => reject(init.signal.reason)),
          );
        }
        return accepts(attempt);
      });

      const first = delivery.enqueue({ kind: "comment", text: "one" });
      const second = delivery.enqueue({ kind: "comment", text: "two" });
      const fiber = yield* Effect.forkChild(delivery.drainEffect);
      yield* inFlight.await;
      // Let `whileAnswering`'s `raceFirst` sibling attach to `answersFail` before release.
      yield* Effect.yieldNow;
      assert.deepEqual(posted, [first.event.attempt]);

      yield* serverClient.abandonRequests;
      yield* waitForRetryPause(() => posted.length === 1);
      assert.deepEqual(readAtom(errorsAtom), []);

      answers = true;
      yield* TestClock.adjust(2000);
      yield* Fiber.join(fiber);
      assert.deepEqual(posted, [
        first.event.attempt,
        first.event.attempt,
        second.event.attempt,
      ]);
    }),
);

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

effectTest(
  "a final server refusal settles without retrying and reports the server's reason",
  (t) =>
    Effect.gen(function* () {
      const { delivery, rejected } = yield* setupDeliveryEffect(t);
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

      yield* delivery.drainEffect;

      assert.equal(calls, 1);
      assert.deepEqual(rejected, [handle.event.attempt]);
      assert.equal(yield* Effect.promise(() => handle.answer), null);
      assert.equal(
        readAtom(errorsAtom)[0]?.message,
        "Comment not saved: Commented “locked” — section is locked",
      );
    }),
);

effectTest(
  "an action says what its tab had read, and a refusal names each act before the reason",
  (t) =>
    Effect.gen(function* () {
      const { delivery } = yield* setupDeliveryEffect(t);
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
        summary: "set the roof",
        revision: 1,
      };
      const { through_seq } = applicationState.peek().authoritative.browser.basis;

      delivery.enqueue(act);
      const second = delivery.enqueue(act);
      yield* delivery.drainEffect;

      assert.deepEqual(
        posted.map(({ through_seq }) => through_seq),
        [through_seq, through_seq],
      );
      assert.equal(yield* Effect.promise(() => second.answer), null);
      const said = readAtom(errorsAtom).map(({ message }) => message);
      assert.deepEqual(
        said,
        Array(2).fill("Not saved: Set the roof in a widget — it changed"),
      );
    }),
);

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

effectTest(
  "a refusal gives back its words and its reply's with the error, before either sender hears",
  (t) =>
    Effect.gen(function* () {
      const { delivery } = yield* setupDeliveryEffect(t);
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
      const answers = [];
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
        answers.push(
          sent.answer.then(() =>
            heard.push([
              loadDraft(PAGE_DRAFT)?.text,
              loadDraft(PAGE_DRAFT)?.held,
              readAtom(errorsAtom)[0]?.message.includes("refused before append"),
            ]),
          ),
        );
        return sent.event.attempt;
      };
      const comment = send(PAGE_DRAFT, "refused", { kind: "comment" });
      send(replyContext(deriveEventId(comment)), "under it", {
        kind: "reply",
        parent: applicationState.entry(comment).localId,
      });

      yield* delivery.drainEffect;
      yield* Effect.promise(() => Promise.all(answers));

      const found = ["refused", "under it", true];
      assert.deepEqual(heard, ["back to refused", found, found]);
    }),
);

effectTest(
  "an answer that says nothing of the gesture is no answer, so the gesture goes again",
  (t) =>
    Effect.gen(function* () {
      const { delivery } = yield* setupDeliveryEffect(t);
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
      const fiber = yield* Effect.forkChild(delivery.drainEffect);
      for (const [index, body] of bodies.entries()) {
        yield* waitForRetryPause(() => posted.length === index + 1);
        assert.equal(
          readAtom(errorsAtom)[0]?.message,
          "Comment not through yet — trying again…",
          body,
        );
        yield* TestClock.adjust(2000);
      }
      yield* Fiber.join(fiber);

      assert.equal(
        (yield* Effect.promise(() => first.answer)).attempt,
        first.event.attempt,
      );
      assert.equal(
        (yield* Effect.promise(() => second.answer)).attempt,
        second.event.attempt,
      );
      assert.deepEqual(posted, [
        ...Array(bodies.length + 1).fill(first.event.attempt),
        second.event.attempt,
      ]);
    }),
);

effectTest(
  "an answer whose state this page can't read still says the log holds the gesture",
  (t) =>
    Effect.gen(function* () {
      const { delivery, applied } = yield* setupDeliveryEffect(t);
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
      yield* delivery.drainEffect;

      assert.equal(
        (yield* Effect.promise(() => first.answer)).attempt,
        first.event.attempt,
      );
      assert.equal(
        (yield* Effect.promise(() => second.answer)).attempt,
        second.event.attempt,
      );
      assert.equal(applied.length, 1);
      assert.match(
        yield* Effect.promise(() => reported.promise),
        /state in event response/u,
      );
    }),
);

effectTest(
  "accepted state is in hand before the gesture leaves the queue and its scoped application does not block the next send",
  (t) =>
    Effect.gen(function* () {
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
      const { delivery, stateApplication } = yield* setupDeliveryEffect(t, {
        stateApplicationLayer,
      });

      const posted = [];
      t.mock.method(globalThis, "fetch", async (url, init) => {
        const path = new URL(url, location.href).pathname;
        if (path !== "/api/event") return new Response(null, { status: 204 });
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
      yield* delivery.drainEffect;
      assert.deepEqual(posted, [first.event.attempt, second.event.attempt]);
      assert.equal(inHandAtAccept, firstReading);
      assert.equal(
        (yield* Effect.promise(() => second.answer)).attempt,
        second.event.attempt,
      );
      assert.equal(firstResolved, false);

      // Settling first's state application resolves first.answer.
      firstApplyGate.resolve();
      assert.equal(
        (yield* Effect.promise(() => first.answer)).attempt,
        first.event.attempt,
      );
    }),
);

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
