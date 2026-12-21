/* Event delivery: serial POST, retries with held error, admission via poll race,
   and final refusal with dependent cleanup.

   `drainEffect` runs under Effect's `TestClock`, so retry pauses advance deterministically
   with no wall-clock waits. */
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import test from "node:test";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { Effect, Layer } from "/vendor/effect-ui.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { servedState } from "../served.mjs";
import { readAtom } from "/runtime/base/state-atom.js";
import { coreServicesLayer } from "/runtime/document-root.js";

const canonical = document.createElement("link");
canonical.rel = "canonical";
canonical.dataset.lfRuntime = "";
canonical.href = "https://leaf.test/";
document.head.append(canonical);

const { getService, provideDocumentLayer } =
  await import("/runtime/base/document-context.js");
const { errorsAtom } = await import("/runtime/transport/errors.js");
const { ServerClient } = await import("/runtime/transport/server-client.js");
const { runtime } = await import("/runtime/state/context.js");
const { createPendingLedger } = await import("/runtime/records/pending/state.js");
const { Delivery } = await import("/runtime/host/delivery.js");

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

const admittedEvent = (attempt) => ({
  id: `ev-${++seq}`,
  seq,
  kind: "comment",
  attempt,
  text: "hello",
  revision: 1,
  ts: "2026-12-01T00:00:00Z",
});

function setupDelivery(t) {
  const ledger = createPendingLedger({
    newAttempt: () => `attempt-${++attempts}`,
    enqueue: (event) => applicationState.enqueue(event, "2026-12-01T00:00:00Z"),
  });
  const applied = [];
  const rejected = [];
  const covered = [];
  const core = coreServicesLayer;
  const restoreDelivery = provideDocumentLayer(
    document,
    Delivery.layer({
      ledger,
      applyAcceptedState: async (state) => {
        applied.push(state);
      },
      settleRejected: async (entry, state, cover) => {
        rejected.push({ attempt: entry.event.attempt, state });
        return ledger.refuse(entry, (attempt) => {
          covered.push(attempt);
          cover(attempt);
        });
      },
    }).pipe(Layer.provideMerge(core)),
  );
  getService(ServerClient).revealLayer();
  const delivery = getService(Delivery);
  t.after(() => {
    restoreDelivery();
    window.happyDOM.cancelAsync();
    runtime.keyRefused = false;
    const remaining = applicationState.peek().unresolved;
    for (const entry of remaining) applicationState.refuse(entry.event.attempt);
  });
  return { ledger, delivery, applied, rejected, covered };
}

test("drain() starts the first POST synchronously in the calling task", async (t) => {
  const { ledger, delivery } = setupDelivery(t);
  const order = [];
  let handle;
  t.mock.method(globalThis, "fetch", async (url) => {
    const path = new URL(url).pathname;
    if (path === "/api/interaction") return new Response(null, { status: 204 });
    assert.equal(path, "/api/event");
    order.push("post-sync");
    const accepted = admittedEvent(handle.event.attempt);
    return Response.json({
      ok: true,
      state: servedState({ taken: ++seq, reading: `r-${seq}`, events: [accepted] }),
    });
  });

  handle = ledger.enqueue({ kind: "comment", text: "immediate" });
  delivery.drain();
  order.push("after-drain-call");

  assert.equal((await handle.answer).attempt, handle.event.attempt);
  assert.deepEqual(order, ["post-sync", "after-drain-call"]);
});

test("concurrent drain() calls share one active drain fiber and serialize queued gestures", async (t) => {
  const { ledger, delivery } = setupDelivery(t);
  let inFlight = 0;
  let maxInFlight = 0;
  const gates = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const path = new URL(url).pathname;
    if (path === "/api/interaction") return new Response(null, { status: 204 });
    assert.equal(path, "/api/event");
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    const body = JSON.parse(String(init?.body));
    const gate = Promise.withResolvers();
    gates.push(gate);
    await gate.promise;
    inFlight -= 1;
    const accepted = admittedEvent(body.attempt);
    return Response.json({
      ok: true,
      state: servedState({ taken: ++seq, reading: `r-${seq}`, events: [accepted] }),
    });
  });

  const first = ledger.enqueue({ kind: "comment", text: "one" });
  const second = ledger.enqueue({ kind: "comment", text: "two" });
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
  const { ledger, delivery, applied } = setupDelivery(t);
  let calls = 0;
  let handle;
  t.mock.method(globalThis, "fetch", async (url) => {
    const path = new URL(url).pathname;
    if (path === "/api/interaction") return new Response(null, { status: 204 });
    assert.equal(path, "/api/event");
    calls += 1;
    if (calls === 1) throw new TypeError("Failed to fetch");
    if (calls === 2) return new Response("starting container", { status: 503 });
    const accepted = admittedEvent(handle.event.attempt);
    return Response.json({
      ok: true,
      state: servedState({ taken: ++seq, reading: `r-${seq}`, events: [accepted] }),
    });
  });

  handle = ledger.enqueue({ kind: "comment", text: "hello" });

  await Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(delivery.drainEffect);
      // Let the forked fiber issue the first POST, fail, and enter the 2000 ms retry pause.
      yield* Effect.promise(() => setImmediate());
      assert.equal(calls, 1);
      assert.ok(
        readAtom(errorsAtom).some(
          (error) =>
            error.message ===
            "Lost the connection — keep this tab open so the comment saves",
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
    readAtom(errorsAtom).some(
      (error) =>
        error.message.includes("Lost the connection") ||
        error.message.includes("not through yet"),
    ),
    false,
    "held retry error must clear once delivery settles",
  );
  assert.equal((await handle.answer).attempt, handle.event.attempt);
});

test("retry errors name a reaction and lost access, and an undo says it goes through", async (t) => {
  const { ledger, delivery } = setupDelivery(t);
  let calls = 0;
  let first;
  let second;
  t.mock.method(globalThis, "fetch", async (url) => {
    const path = new URL(url).pathname;
    if (path === "/api/interaction") return new Response(null, { status: 204 });
    assert.equal(path, "/api/event");
    calls += 1;
    if (calls === 1) throw new TypeError("Failed to fetch");
    if (calls === 2) return new Response("{}", { status: 401 });
    if (calls === 3) {
      const accepted = admittedEvent(first.event.attempt);
      return Response.json({
        ok: true,
        state: servedState({ taken: ++seq, reading: `r-${seq}`, events: [accepted] }),
      });
    }
    if (calls === 4) throw new TypeError("Failed to fetch");
    const accepted = admittedEvent(second.event.attempt);
    return Response.json({
      ok: true,
      state: servedState({ taken: ++seq, reading: `r-${seq}`, events: [accepted] }),
    });
  });

  first = ledger.enqueue({ kind: "comment", emoji: "👍", revision: 1 });

  await Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(delivery.drainEffect);
      yield* Effect.promise(() => setImmediate());
      assert.equal(
        readAtom(errorsAtom)[0]?.message,
        "Lost the connection — keep this tab open so the reaction saves",
      );

      // Lose tab access before the next retry, and queue an undo behind the reaction.
      second = ledger.enqueue({ kind: "undo", undoes: "ev-1" });
      yield* TestClock.adjust(2000);
      yield* Effect.promise(() => setImmediate());
      assert.equal(
        readAtom(errorsAtom)[0]?.message,
        "Lost access — reopen the link in a new tab so the reaction saves",
      );

      // Reaction succeeds on call 3; undo fails offline on call 4.
      yield* TestClock.adjust(2000);
      yield* Effect.promise(() => setImmediate());
      assert.equal(
        readAtom(errorsAtom)[0]?.message,
        "Lost the connection — keep this tab open so the undo goes through",
      );

      yield* TestClock.adjust(2000);
      yield* Fiber.join(fiber);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  assert.equal((await first.answer).attempt, first.event.attempt);
  assert.equal((await second.answer).attempt, second.event.attempt);
});

test("observing admission through a poll interrupts an active retry pause immediately", async (t) => {
  const { ledger, delivery } = setupDelivery(t);
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    const path = new URL(url).pathname;
    if (path === "/api/interaction") return new Response(null, { status: 204 });
    assert.equal(path, "/api/event");
    calls += 1;
    throw new TypeError("Failed to fetch");
  });

  const handle = ledger.enqueue({ kind: "comment", text: "from poll" });
  const accepted = admittedEvent(handle.event.attempt);

  await Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(delivery.drainEffect);
      // Let the first POST fail and enter the 2000 ms retry sleep.
      yield* Effect.promise(() => setImmediate());
      assert.equal(calls, 1);
      assert.ok(
        readAtom(errorsAtom).some((error) =>
          error.message.includes("Lost the connection"),
        ),
      );

      // Do NOT advance TestClock: resolving `read` interrupts the sleep at once.
      handle.resolveRead(accepted);
      yield* Fiber.join(fiber);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  assert.equal(calls, 1, "poll admission must not wait for or send another POST");
  assert.equal(
    readAtom(errorsAtom).some((error) => error.message.includes("Lost the connection")),
    false,
    "held retry error must clear when poll admission wins",
  );
  assert.equal((await handle.answer).id, accepted.id);
});

test("interrupting an in-flight POST on poll admission still pairs sends and acked", async (t) => {
  const { ledger, delivery } = setupDelivery(t);
  let aborted = false;
  t.mock.method(globalThis, "fetch", (url, init) => {
    const path = new URL(url).pathname;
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

  const handle = ledger.enqueue({ kind: "comment", text: "in flight" });
  const accepted = admittedEvent(handle.event.attempt);

  await Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(delivery.drainEffect);
      yield* Effect.promise(() => setImmediate());
      handle.resolveRead(accepted);
      yield* Fiber.join(fiber);
    }),
  );

  const traffic = JSON.parse(document.documentElement.getAttribute("data-lf-traffic"));
  assert.equal(aborted, true);
  assert.equal(traffic.acked, traffic.sends);
  assert.equal((await handle.answer).id, accepted.id);
});

// A reading that logs a gesture takes it off the application's ledger before its sender
// has the answer that reading came with. Its attempt names it until the sender has it,
// or a second gesture under the same attempt would take the first one's answer.
// The page asks before it is left when this returns false.
const leave = () =>
  window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

test("a send abandoned with its server goes again, and leaving asks while a gesture has no request out", async (t) => {
  const { ledger, delivery } = setupDelivery(t);
  const posted = [];
  let answers = false;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const path = new URL(url).pathname;
    if (path === "/api/interaction") return new Response(null, { status: 204 });
    assert.equal(path, "/api/event");
    const { attempt } = JSON.parse(String(init?.body));
    posted.push(attempt);
    // A connection that died without a word: only the page can end the request.
    if (!answers)
      return new Promise((_, reject) =>
        init.signal.addEventListener("abort", () => reject(init.signal.reason)),
      );
    return Response.json({
      ok: true,
      state: servedState({
        taken: ++seq,
        reading: `r-${seq}`,
        events: [admittedEvent(attempt)],
      }),
    });
  });

  assert.equal(leave(), true);
  const first = ledger.enqueue({ kind: "comment", text: "one" });
  await Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(delivery.drainEffect);
      yield* Effect.promise(() => setImmediate());
      // The request that is out outlives the page (`keepalive`), so leaving asks nothing.
      assert.equal(leave(), true);
      const second = ledger.enqueue({ kind: "comment", text: "two" });
      assert.equal(leave(), false);

      getService(ServerClient).abandonRequests();
      yield* Effect.promise(() => setImmediate());
      assert.match(readAtom(errorsAtom)[0]?.message, /^Lost the connection/u);
      assert.equal(leave(), false);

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
  assert.equal(leave(), true);
});

test("an attempt stays taken until its sender has its answer, after a reading logs it", (t) => {
  const { ledger } = setupDelivery(t);
  const handle = ledger.enqueue({ kind: "comment", text: "first", attempt: "reused" });
  const admitted = admittedEvent("reused");
  ledger.accept(handle, admitted);
  applicationState.adopt(
    servedState({ taken: ++seq, reading: `r-${seq}`, events: [admitted] }),
  );
  assert.equal(applicationState.entry("reused"), undefined);
  assert.equal(
    ledger.enqueue({ kind: "comment", text: "second", attempt: "reused" }),
    null,
  );
  handle.resolve(admitted);
});

test("a final server refusal settles without retrying and reports the server's reason", async (t) => {
  const { ledger, delivery, rejected } = setupDelivery(t);
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    const path = new URL(url).pathname;
    if (path === "/api/interaction") return new Response(null, { status: 204 });
    assert.equal(path, "/api/event");
    calls += 1;
    return Response.json(
      { ok: false, final: true, error: "section is locked" },
      { status: 409 },
    );
  });

  const handle = ledger.enqueue({ kind: "comment", text: "locked" });

  await Effect.runPromise(delivery.drainEffect.pipe(Effect.provide(TestClock.layer())));

  assert.equal(calls, 1);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].attempt, handle.event.attempt);
  assert.equal(await handle.answer, null);
  await setImmediate();
  assert.equal(
    readAtom(errorsAtom)[0]?.message,
    "Comment not saved — section is locked",
  );
});

test("a refusal covers the reply it takes down before the reply's sender hears", async (t) => {
  const { ledger, delivery, covered } = setupDelivery(t);
  t.mock.method(globalThis, "fetch", async (url) => {
    const path = new URL(url).pathname;
    if (path === "/api/interaction") return new Response(null, { status: 204 });
    return Response.json(
      { ok: false, final: true, error: "refused before append" },
      { status: 400 },
    );
  });
  const comment = ledger.enqueue({ kind: "comment", text: "refused" });
  const pending = applicationState.entry(comment.event.attempt).localId;
  const reply = ledger.enqueue({ kind: "reply", parent: pending, text: "under it" });
  // The reply's words wait for the refusal's error only where its attempt is covered
  // (records/draft-delivery.js, `coverRefusal`) by the time its answer reaches them.
  const coveredWhenAnswered = reply.answer.then(() =>
    covered.includes(reply.event.attempt),
  );

  await Effect.runPromise(delivery.drainEffect.pipe(Effect.provide(TestClock.layer())));

  assert.equal(await reply.answer, null);
  assert.equal(await coveredWhenAnswered, true);
});

test("an unexpected defect in delivery fails fast, clears held errors, and does not wedge the queue", async (t) => {
  const { ledger, delivery } = setupDelivery(t);
  let calls = 0;
  let second;
  t.mock.method(globalThis, "fetch", async (url) => {
    const path = new URL(url).pathname;
    if (path === "/api/interaction") return new Response(null, { status: 204 });
    assert.equal(path, "/api/event");
    calls += 1;
    if (calls === 1) throw new TypeError("Failed to fetch");
    // A malformed state answer makes `completeState` throw synchronously.
    if (calls === 2)
      return Response.json({
        ok: true,
        state: {},
      });
    const accepted = admittedEvent(second.event.attempt);
    return Response.json({
      ok: true,
      state: servedState({ taken: ++seq, reading: `r-${seq}`, events: [accepted] }),
    });
  });

  const first = ledger.enqueue({ kind: "comment", text: "bad-state" });

  await assert.rejects(
    Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(delivery.drainEffect);
        yield* Effect.promise(() => setImmediate());
        assert.ok(
          readAtom(errorsAtom).some((error) =>
            error.message.includes("Lost the connection"),
          ),
        );
        yield* TestClock.adjust(2000);
        yield* Fiber.join(fiber);
      }).pipe(Effect.provide(TestClock.layer())),
    ),
    TypeError,
  );

  assert.equal(
    readAtom(errorsAtom).some((error) => error.message.includes("Lost the connection")),
    false,
    "held retry error must clear even when delivery exits with a defect",
  );

  // Drop the wedged entry and confirm a subsequent gesture still drains.
  ledger.refuse(first, () => {});
  second = ledger.enqueue({ kind: "comment", text: "after-defect" });
  delivery.drain();
  assert.equal((await second.answer).attempt, second.event.attempt);
});

test("a comment POST returning JSON null in delivery.drain() reaches the defect reporter", async (t) => {
  const { ledger, delivery } = setupDelivery(t);
  const logged = [];
  const postedErrors = [];
  const errorPosted = Promise.withResolvers();
  t.mock.method(console, "error", (...args) => logged.push(args.join(" ")));
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const path = new URL(url).pathname;
    if (path === "/api/interaction") return new Response(null, { status: 204 });
    assert.equal(path, "/api/event");
    const payload = JSON.parse(String(init?.body ?? "{}"));
    if (payload.kind === "error") {
      postedErrors.push(payload.text);
      errorPosted.resolve();
      return Response.json({ ok: true });
    }
    return new Response("null", {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });

  const first = ledger.enqueue({ kind: "comment", text: "null answer" });
  delivery.drain();
  await errorPosted.promise;

  assert.ok(
    logged.some((line) => /event delivery/i.test(line) && /TypeError/.test(line)),
    `expected defect console log, got: ${JSON.stringify(logged)}`,
  );
  assert.ok(
    postedErrors.some((text) => /event delivery/i.test(text) && /TypeError/.test(text)),
    `expected reported error event, got: ${JSON.stringify(postedErrors)}`,
  );
  ledger.refuse(first, () => {});
});
