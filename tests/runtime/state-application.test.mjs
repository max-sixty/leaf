/* Applying the server's reading against the frames the page owes, and only as the page
   adopts it.

   The real semantic publisher and rendering loop run under a controlled frame clock:
   a frame runs only when the test runs the callbacks the page asked the browser for. */
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import test, { after } from "node:test";
import "./boot.mjs";
import { servedState, servedThread } from "../served.mjs";

/** @type {FrameRequestCallback[]} */
let asked = [];
globalThis.requestAnimationFrame = (callback) => asked.push(callback);
globalThis.cancelAnimationFrame = () => {};
// One rendering update: the frame callbacks asked for, then the tasks they queued.
async function frame() {
  const due = asked;
  asked = [];
  for (const callback of due) await callback(0);
  await new Promise((resolve) => setTimeout(resolve, 0));
}

const { Context, Effect, Exit, Fiber, Layer, Scope, Stream } =
  await import("/vendor/effect-ui.js");
const { documentContextFor } = await import("/runtime/base/document-context.js");
const { applicationState, stateApplying } =
  await import("/runtime/state/semantic-state.js");
const { nextRender } = await import("/runtime/lib/frame-pass.js");
const { StateApplication } = await import("/runtime/host/state-application.js");
const { Versions } = await import("/runtime/features/version.js");

const scope = Scope.makeUnsafe();
after(() => Effect.runSync(Scope.close(scope, Exit.void)));
/** State application whose revisions `prepareActivation` admits.
 *  @param {any} prepareActivation */
const makeStateApplication = (prepareActivation = () => Effect.succeed(null)) =>
  Context.get(
    Effect.runSync(
      Layer.buildWithScope(
        StateApplication.layer({ accountPending: () => {} }).pipe(
          Layer.provide(
            Layer.succeed(
              Versions,
              /** @type {any} */ ({ prepareActivation, rereads: Stream.empty }),
            ),
          ),
        ),
        scope,
      ).pipe(Effect.provide(documentContextFor(document))),
    ),
    StateApplication,
  );

applicationState.identify(1);
applicationState.captureDocument({
  ...applicationState.peek().document,
  registry: {},
  authored: new Map(),
  descriptors: new Map(),
});
const application = makeStateApplication();
let taken = 0;
// A reading from the layer this page was served with, which declares none here.
const reading = () => {
  const state = servedState({ taken: ++taken });
  state.layer.identity = undefined;
  return state;
};
// Whether the page has adopted its latest reading.
const adopted = () => applicationState.peek().authoritative?.taken === taken;
// Let a reading's preparation and every task it queues run, but no frame.
const settle = async () => {
  for (let step = 0; step < 5; step++) await setImmediate();
};

// After a long gesture task the browser may run an arriving reading before the frame
// that paints what the gesture drew; the reading waits for that frame instead
// (base/rendering.js, `afterOwedFrame`).
test("a reading arriving while a gesture's frame is owed is adopted after that frame", async () => {
  applicationState.enqueue(
    { kind: "comment", attempt: "sent", text: "Keep my words", revision: 1 },
    "now",
  );
  nextRender(() => {});
  void Effect.runPromise(application.receiveState(reading()));
  await settle();
  assert.equal(adopted(), false);
  await frame();
  await settle();
  assert.equal(adopted(), true);
  applicationState.refuse("sent");
  while (asked.length) await frame();
});

// With no gesture in flight nothing on screen is owed first, so a reading is adopted
// as it arrives, as while the page loads.
test("a reading with no gesture in flight is adopted without waiting for a frame", async () => {
  assert.deepEqual(applicationState.peek().unresolved, []);
  nextRender(() => {});
  void Effect.runPromise(application.receiveState(reading()));
  await settle();
  assert.equal(adopted(), true);
  while (asked.length) await frame();
});

// A reading's messages bring their widgets only as the page adopts it. One the page
// refuses leaves no widget for a node to take up, as a renderer's replacement for a
// widget's node does, nor any element under the widget's id; one it adopts gives both.
test("a refused reading leaves its messages' widgets unfound, and an adopted one finds them", async () => {
  const { adoptRegistry } = await import("/runtime/state/registry.js");
  const { widgetDescriptorFor } =
    await import("/runtime/records/widget-descriptors.js");
  const { addressableAt } = await import("/runtime/records/thread/messages.js");
  adoptRegistry({ $layer: { identity: "refused-reading" }, "lf-refused": {} });
  const message = {
    id: "refused-message",
    kind: "comment",
    author: "agent",
    text: '<lf-refused id="refused-widget">Words</lf-refused>',
    html: true,
    seq: 1,
    ts: "2026-03-01T12:00:00Z",
  };
  /** @param {ReturnType<typeof reading>} state */
  const holdingMessage = (state) => {
    state.browser.views[state.active.revision].thread.threads = [
      servedThread([message]),
    ];
    return state;
  };
  const replacement = { id: "refused-widget", tag: "lf-refused" };

  // An answer about a revision this page doesn't show, which it can't adopt.
  const elsewhere = reading();
  const view = elsewhere.browser.views[1];
  elsewhere.active = { ...elsewhere.active, revision: 2 };
  elsewhere.browser.views = { 2: { ...view, basis: { ...view.basis, revision: 2 } } };
  await Effect.runPromise(application.receiveState(holdingMessage(elsewhere)));
  assert.equal(adopted(), false);
  assert.equal(widgetDescriptorFor(replacement), null);
  assert.equal(addressableAt("refused-widget"), null);

  let shown = false;
  const showing = Effect.runPromise(
    application.receiveState(holdingMessage(reading())),
  ).then(() => (shown = true));
  await settle();
  assert.equal(adopted(), true);
  assert.equal(widgetDescriptorFor(replacement)?.document.message, "refused-message");
  assert.equal(addressableAt("refused-widget")?.localName, "lf-refused");
  while (!shown) {
    await frame();
    await settle();
  }
  await showing;
});

test("concurrent state admissions serialize and release the permit on failure", async () => {
  const events = [];
  const gate = Promise.withResolvers();
  let calls = 0;
  const serialized = makeStateApplication((state) => {
    const id = ++calls;
    return Effect.succeed(() => ({
      revision: state.active.revision,
      install: Effect.gen(function* () {
        events.push(`start:${id}`);
        if (id === 1) {
          yield* Effect.promise(() => gate.promise);
          events.push(`fail:${id}`);
          return yield* Effect.fail(new Error("install failed"));
        }
        events.push(`done:${id}`);
        return null;
      }),
    }));
  });

  const first = Effect.runPromise(serialized.receiveState(reading()));
  const second = Effect.runPromise(serialized.receiveState(reading()));
  await settle();
  assert.deepEqual(events, ["start:1"]);

  gate.resolve();
  await assert.rejects(first, /install failed/);
  await second;
  assert.deepEqual(events, ["start:1", "fail:1", "start:2", "done:2"]);
});

test("a throw inside adopt clears stateApplying and inHand and releases the permit", async (t) => {
  t.mock.method(console, "error", () => {});
  t.mock.method(globalThis, "fetch", async () => Response.json({ ok: true }));

  const baseline = reading();
  await Effect.runPromise(application.receiveState(baseline));
  assert.equal(application.stateInHand()?.taken, baseline.taken);

  // `events: null` passes preparation and `canAdopt`, then throws synchronously inside
  // `applicationState.adopt` (a defect in `Effect.gen`).
  const broken = { ...reading(), events: null };

  await assert.rejects(Effect.runPromise(application.receiveState(broken)), TypeError);
  assert.equal(stateApplying.now, false);
  assert.equal(application.stateInHand()?.taken, baseline.taken);

  const next = reading();
  await Effect.runPromise(application.receiveState(next));
  assert.equal(adopted(), true);
  assert.equal(application.stateInHand()?.taken, next.taken);
});

test("interrupting after install starts finishes the commit, while reload stays interruptible", async () => {
  const steps = [];
  const drawGate = Promise.withResolvers();
  const uninterruptible = makeStateApplication((state) =>
    Effect.succeed(() => ({
      revision: state.active.revision,
      install: Effect.sync(() => {
        steps.push("install");
        return {
          document: applicationState.peek().document,
          draw: Effect.promise(() => drawGate.promise).pipe(
            Effect.andThen(Effect.sync(() => steps.push("draw"))),
          ),
          land: Effect.sync(() => steps.push("land")),
        };
      }),
    })),
  );

  const commitFiber = Effect.runFork(uninterruptible.receiveState(reading()));
  assert.deepEqual(steps, ["install"]);
  assert.equal(adopted(), true);

  const interrupting = Effect.runPromise(Fiber.interrupt(commitFiber));
  await settle();
  assert.deepEqual(steps, ["install"]);

  drawGate.resolve();
  await interrupting;
  assert.deepEqual(steps, ["install", "draw", "land"]);

  const reloadSteps = [];
  const reloading = makeStateApplication((state) =>
    Effect.succeed(() => ({
      revision: state.active.revision,
      install: Effect.sync(() => {
        reloadSteps.push("reload");
      }).pipe(Effect.andThen(Effect.interruptible(Effect.never))),
    })),
  );

  const prior = reloading.stateInHand();
  const reloadState = reading();
  const reloadFiber = Effect.runFork(reloading.receiveState(reloadState));
  assert.deepEqual(reloadSteps, ["reload"]);
  assert.equal(reloading.stateInHand(), reloadState);

  await Effect.runPromise(Fiber.interrupt(reloadFiber));
  assert.equal(reloading.stateInHand()?.taken, prior?.taken);
});
