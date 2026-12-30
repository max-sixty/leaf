/* Refusal clearing by coordinate and refusal wording (host/delivery.js, records/undo.js):
   a widget refusal stands across accepted gestures on other coordinates, clears once a
   later gesture or undo on the same coordinate answers, formats widget-level vs
   unit-scoped actions, and suppresses action-name wording for draft sends. */
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { Effect, Layer } from "/vendor/effect-ui.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { servedGestureCases, servedState } from "../served.mjs";
import { effectTest } from "./effect-test.mjs";

const canonical = document.createElement("link");
canonical.rel = "canonical";
canonical.dataset.lfRuntime = "";
canonical.href = "https://leaf.test/";
document.head.append(canonical);

const { coreServicesLayer } = await import("/runtime/document-root.js");
const { getService, provideDocumentLayer } =
  await import("/runtime/base/document-context.js");
const { errorsAtom } = await import("/runtime/transport/errors.js");
const { runtimeAtoms } = await import("/runtime/state/context.js");
const { Delivery, sendingLayer } = await import("/runtime/host/delivery.js");
const { Sending } = await import("/runtime/records/app-services.js");
const { StateApplication } = await import("/runtime/host/state-application.js");
const { adoptRegistry } = await import("/runtime/state/registry.js");
const { stageAuthoredStates } = await import("/runtime/records/projection/authored.js");
const { stageWidgetDescriptors } =
  await import("/runtime/records/widget-descriptors.js");
const { clearDraft, loadDraft, saveDraft } =
  await import("/runtime/records/drafts.js");
const { sendMessage } = await import("/runtime/records/draft-delivery.js");

const { registry } = servedGestureCases();

const PAGE_HTML = `<main>
  <lf-group id="roof-q"><h2>Which roof?</h2>
    <lf-options id="roof">
      <lf-option id="felt" label="Felt">Felt</lf-option>
      <lf-option id="tin" label="Tin">Tin</lf-option>
    </lf-options>
  </lf-group>
  <lf-board id="jobs">
    <lf-column id="todo" label="Todo"><lf-card id="paint" label="Paint">Paint</lf-card><lf-card id="third" label="Third">Third</lf-card></lf-column>
    <lf-column id="done" label="Done"><lf-card id="buy" label="Buy">Buy</lf-card></lf-column>
  </lf-board>
  <lf-suggestion id="fence"><lf-old>Old fence.</lf-old><lf-new>New fence.</lf-new></lf-suggestion>
  <lf-draft id="sign"><pre>Shed going up in April.</pre></lf-draft>
</main>`;

const host = document.createElement("div");
host.innerHTML = PAGE_HTML;
document.body.append(host);
adoptRegistry(registry);
applicationState.identify(1);
applicationState.captureDocument({
  ...applicationState.peek().document,
  registry,
  authored: stageAuthoredStates(host),
  descriptors: stageWidgetDescriptors(host, { kind: "page", revision: 1 }),
});

let seq = 0;

function mountFixture(t, eventFetch) {
  t.mock.method(globalThis, "fetch", (url, init) => {
    const path = new URL(url, location.href).pathname;
    if (path === "/api/interaction")
      return Promise.resolve(new Response(null, { status: 204 }));
    if (path !== "/api/event")
      return Promise.resolve(new Response(null, { status: 400 }));
    return eventFetch(url, init);
  });
  applicationState.adopt(servedState({ taken: ++seq, reading: `init-${seq}` }));

  const appLayer = Layer.succeed(StateApplication, {
    stateInHand: () => readAtom(runtimeAtoms.state),
    receiveState: (state) =>
      Effect.sync(() => {
        applicationState.adopt(state);
      }),
    settle: (commit) => Effect.sync(commit),
  });
  const deliveryLayer = Delivery.layer({ accountRefused: () => {} }).pipe(
    Layer.provideMerge(appLayer),
    Layer.provideMerge(coreServicesLayer),
  );
  const restore = provideDocumentLayer(
    document,
    sendingLayer.pipe(Layer.provideMerge(deliveryLayer)),
  );
  const delivery = getService(Delivery);
  const sending = getService(Sending);
  t.after(() => {
    restore();
    window.happyDOM.cancelAsync();
    for (const entry of applicationState.peek().unresolved)
      applicationState.refuse(entry.event.attempt);
  });
  return { delivery, sending, host };
}

const okResponse = (body, events = []) => {
  const event = {
    id: `ev-${++seq}`,
    seq,
    revision: 1,
    ts: "2026-12-01T00:00:00Z",
    ...body,
  };
  const all = [...events, event];
  const entries = all
    .filter((e) => e.kind === "action")
    .map((e) => {
      const origin = document.getElementById(e.widget)?.localName ?? "";
      const spec =
        applicationState.peek().document.descriptors.get(e.widget)?.declaration?.verbs?.[
          e.verb
        ];
      return spec
        ? {
            event: {
              ...e,
              meaning: { state: { origin, ...spec } },
            },
            coordinate: [
              e.widget,
              spec.unit === "widget" ? e.widget : (e.detail?.[spec.unit] ?? e.widget),
              e.verb,
            ],
            spec,
            scope: "page",
            value: e.detail?.value ?? e.verb,
            restated: [],
            rank: null,
            in_force: true,
          }
        : null;
    })
    .filter(Boolean);
  return {
    event,
    response: Response.json({
      ok: true,
      event,
      needs_reply: false,
      state: servedState({
        taken: ++seq,
        reading: `r-${seq}`,
        events: all,
        browser: {
          views: {
            1: {
              document: {
                projection: {
                  entries,
                  desired: entries.map(({ event: e }) => e.id),
                },
              },
            },
          },
        },
      }),
    }),
  };
};

const refuseResponse = (error = "refused here") =>
  Response.json({ ok: false, final: true, error }, { status: 400 });

const errorMessages = () => readAtom(errorsAtom).map(({ message }) => message);

effectTest(
  "a widget refusal stays across presses on other widgets and clears when the same coordinate answers",
  (t) =>
    Effect.gen(function* () {
      let refuseNext = true;
      const { delivery } = mountFixture(t, async (url, init) => {
        if (new URL(url, location.href).pathname === "/api/interaction")
          return new Response(null, { status: 204 });
        const body = JSON.parse(String(init?.body));
        if (refuseNext) {
          refuseNext = false;
          return refuseResponse();
        }
        return okResponse(body).response;
      });

      const first = delivery.enqueue({
        kind: "action",
        widget: "roof",
        verb: "choose",
        detail: { value: ["tin"] },
        says: "Tin",
        revision: 1,
      });
      yield* delivery.drainEffect;
      assert.equal(yield* Effect.promise(() => first.answer), null);
      yield* Effect.promise(() => setImmediate());
      assert.deepEqual(errorMessages(), [
        "Not saved: Tin in “Which roof?” — refused here",
      ]);

      // An accepted press on a different widget leaves the roof refusal standing.
      const other = delivery.enqueue({
        kind: "action",
        widget: "fence",
        verb: "decide",
        detail: { outcome: "accept" },
        says: "Accepted suggested change: New fence.",
        revision: 1,
      });
      yield* delivery.drainEffect;
      assert.ok(yield* Effect.promise(() => other.answer));
      assert.deepEqual(errorMessages(), [
        "Not saved: Tin in “Which roof?” — refused here",
      ]);

      // Retrying on the same coordinate clears the refusal.
      const retry = delivery.enqueue({
        kind: "action",
        widget: "roof",
        verb: "choose",
        detail: { value: ["tin"] },
        says: "Tin",
        revision: 1,
      });
      yield* delivery.drainEffect;
      assert.ok(yield* Effect.promise(() => retry.answer));
      assert.deepEqual(errorMessages(), []);
    }),
);

effectTest(
  "a unit-scoped refusal names its unit and clears only when that unit's coordinate answers",
  (t) =>
    Effect.gen(function* () {
      let refuseNext = true;
      const { delivery } = mountFixture(t, async (url, init) => {
        if (new URL(url, location.href).pathname === "/api/interaction")
          return new Response(null, { status: 204 });
        const body = JSON.parse(String(init?.body));
        if (refuseNext) {
          refuseNext = false;
          return refuseResponse();
        }
        return okResponse(body).response;
      });

      const paintRefused = delivery.enqueue({
        kind: "action",
        widget: "jobs",
        verb: "move",
        detail: { unit: "paint", value: "done", rank: "0i" },
        says: "Moved to Done",
        revision: 1,
      });
      yield* delivery.drainEffect;
      assert.equal(yield* Effect.promise(() => paintRefused.answer), null);
      yield* Effect.promise(() => setImmediate());
      assert.deepEqual(errorMessages(), [
        "Not saved: “Paint” · Moved to Done — refused here",
      ]);

      // Moving a sibling card ("buy") is a different coordinate and keeps Paint's refusal.
      const buyAccepted = delivery.enqueue({
        kind: "action",
        widget: "jobs",
        verb: "move",
        detail: { unit: "buy", value: "todo", rank: "0i" },
        says: "Moved to Todo",
        revision: 1,
      });
      yield* delivery.drainEffect;
      assert.ok(yield* Effect.promise(() => buyAccepted.answer));
      assert.deepEqual(errorMessages(), [
        "Not saved: “Paint” · Moved to Done — refused here",
      ]);

      // Moving Paint again shares the coordinate and clears the refusal.
      const paintAccepted = delivery.enqueue({
        kind: "action",
        widget: "jobs",
        verb: "move",
        detail: { unit: "paint", value: "done", rank: "0i" },
        says: "Moved to Done",
        revision: 1,
      });
      yield* delivery.drainEffect;
      assert.ok(yield* Effect.promise(() => paintAccepted.answer));
      assert.deepEqual(errorMessages(), []);
    }),
);

effectTest(
  "undoing on a coordinate clears its standing refusal",
  (t) =>
    Effect.gen(function* () {
      const logged = [];
      let call = 0;
      const { delivery } = mountFixture(t, async (url, init) => {
        if (new URL(url, location.href).pathname === "/api/interaction")
          return new Response(null, { status: 204 });
        const body = JSON.parse(String(init?.body));
        call += 1;
        if (call === 2) return refuseResponse();
        const { event, response } = okResponse(body, logged);
        logged.push(event);
        return response;
      });

      const first = delivery.enqueue({
        kind: "action",
        widget: "roof",
        verb: "choose",
        detail: { value: ["tin"] },
        says: "Tin",
        revision: 1,
      });
      yield* delivery.drainEffect;
      const accepted = yield* Effect.promise(() => first.answer);
      assert.ok(accepted);

      const second = delivery.enqueue({
        kind: "action",
        widget: "roof",
        verb: "choose",
        detail: { value: ["felt"] },
        says: "Felt",
        revision: 1,
      });
      yield* delivery.drainEffect;
      assert.equal(yield* Effect.promise(() => second.answer), null);
      yield* Effect.promise(() => setImmediate());
      assert.deepEqual(errorMessages(), [
        "Not saved: Felt in “Which roof?” — refused here",
      ]);

      const withdraw = delivery.enqueue({
        kind: "undo",
        undoes: accepted.id,
        revision: 1,
      });
      yield* delivery.drainEffect;
      assert.ok(yield* Effect.promise(() => withdraw.answer));
      assert.deepEqual(errorMessages(), []);
    }),
);

effectTest(
  "a refused draft save returns its words to the draft without naming the widget action",
  (t) =>
    Effect.gen(function* () {
      const { delivery } = mountFixture(t, async (url) => {
        if (new URL(url, location.href).pathname === "/api/interaction")
          return new Response(null, { status: 204 });
        return refuseResponse();
      });

      const context = "widget:edit:sign";
      saveDraft(context, "Soon: Shed going up in April.");
      let sent;
      sendMessage(
        context,
        () => true,
        (attempt) =>
          (sent = delivery.enqueue({
            kind: "action",
            widget: "sign",
            verb: "edit",
            detail: { value: "Soon: Shed going up in April." },
            says: "Edited sign",
            attempt,
            revision: 1,
          })).answer,
        () => {},
      );
      yield* delivery.drainEffect;
      assert.equal(yield* Effect.promise(() => sent.answer), null);
      yield* Effect.promise(() => setImmediate());
      assert.equal(loadDraft(context)?.text, "Soon: Shed going up in April.");
      // Draft sends omit the `: <act>` widget label because words return to the box.
      assert.equal(errorMessages()[0], "Not saved — refused here");
      assert.equal(readAtom(errorsAtom)[0]?.draft, context);
      clearDraft(context);
    }),
);

effectTest(
  "one supplied attempt cannot name two queued actions and raises an error",
  (t) =>
    Effect.gen(function* () {
      const posted = [];
      const gate = Promise.withResolvers();
      const { sending } = mountFixture(t, async (url, init) => {
        if (new URL(url, location.href).pathname === "/api/interaction")
          return new Response(null, { status: 204 });
        const body = JSON.parse(String(init?.body));
        posted.push(body);
        await gate.promise;
        return okResponse(body).response;
      });

      const first = sending.send({
        kind: "action",
        widget: "jobs",
        verb: "move",
        detail: { unit: "paint", value: "done", rank: "0i" },
        says: "Moved to Done",
        attempt: "one-attempt-two-actions",
        revision: 1,
      });
      const second = sending.send({
        kind: "action",
        widget: "jobs",
        verb: "move",
        detail: { unit: "buy", value: "todo", rank: "0i" },
        says: "Moved to Todo",
        attempt: "one-attempt-two-actions",
        revision: 1,
      });
      assert.ok(first);
      assert.equal(second, null);
      assert.deepEqual(errorMessages(), [
        "Not sent — attempt one-attempt-two-actions is already in use",
      ]);
      gate.resolve();
      assert.ok(yield* Effect.promise(() => first.answer));
      assert.equal(posted.length, 1);
      assert.equal(posted[0].detail.unit, "paint");
    }),
);

effectTest(
  "a plain-text 503 on an action reports Update not through yet and retries with the same attempt",
  (t) =>
    Effect.gen(function* () {
      const attempts = [];
      const { delivery } = mountFixture(t, async (url, init) => {
        if (new URL(url, location.href).pathname === "/api/interaction")
          return new Response(null, { status: 204 });
        const body = JSON.parse(String(init?.body));
        attempts.push(body.attempt);
        if (attempts.length <= 2) {
          return new Response(
            "There is no Container instance available at this time.",
            { status: 503, headers: { "Content-Type": "text/plain;charset=UTF-8" } },
          );
        }
        return okResponse(body).response;
      });

      const handle = delivery.enqueue({
        kind: "action",
        widget: "jobs",
        verb: "move",
        detail: { unit: "paint", value: "done", rank: "0i" },
        says: "Moved to Done",
        revision: 1,
      });
      const fiber = yield* Effect.forkChild(delivery.drainEffect);
      yield* Effect.promise(() => setImmediate());
      assert.equal(attempts.length, 1);
      assert.ok(
        errorMessages().some((msg) => msg.includes("Update not through yet")),
      );
      yield* TestClock.adjust(2000);
      yield* Effect.promise(() => setImmediate());
      assert.equal(attempts.length, 2);
      yield* TestClock.adjust(2000);
      yield* Fiber.join(fiber);

      assert.equal(new Set(attempts).size, 1);
      assert.ok(yield* Effect.promise(() => handle.answer));
      assert.deepEqual(errorMessages(), []);
    }),
);

effectTest(
  "poll-proven acceptance aborts a hung POST and sends the queued second gesture",
  (t) =>
    Effect.gen(function* () {
      const posted = [];
      let abortedFirst = false;
      const { delivery } = mountFixture(t, (url, init) => {
        if (new URL(url, location.href).pathname === "/api/interaction")
          return Promise.resolve(new Response(null, { status: 204 }));
        const body = JSON.parse(String(init?.body));
        posted.push(body);
        if (posted.length === 1) {
          return new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              abortedFirst = true;
              reject(new DOMException("aborted", "AbortError"));
            });
          });
        }
        return Promise.resolve(okResponse(body).response);
      });

      const first = delivery.enqueue({
        kind: "action",
        widget: "jobs",
        verb: "move",
        detail: { unit: "paint", value: "done", rank: "0i" },
        says: "Moved to Done",
        revision: 1,
      });
      const second = delivery.enqueue({
        kind: "action",
        widget: "jobs",
        verb: "move",
        detail: { unit: "buy", value: "todo", rank: "0i" },
        says: "Moved to Todo",
        revision: 1,
      });

      const fiber = yield* Effect.forkChild(delivery.drainEffect);
      yield* Effect.promise(() => setImmediate());
      assert.equal(posted.length, 1);

      // A poll adopts the first gesture before its POST answers.
      const loggedFirst = {
        id: `ev-${++seq}`,
        seq,
        revision: 1,
        ts: "2026-12-01T00:00:00Z",
        ...first.event,
      };
      applicationState.adopt(
        servedState({
          taken: ++seq,
          reading: `poll-${seq}`,
          events: [loggedFirst],
        }),
      );
      yield* Fiber.join(fiber);

      assert.equal(abortedFirst, true);
      assert.equal(posted.length, 2);
      assert.notEqual(posted[0].attempt, posted[1].attempt);
      assert.equal((yield* Effect.promise(() => first.answer)).id, loggedFirst.id);
      assert.ok(yield* Effect.promise(() => second.answer));
    }),
);

effectTest(
  "refused queued board moves restore from the log and surviving outbox without disturbing sibling order",
  (t) =>
    Effect.gen(function* () {
      // First establish a logged move of "buy" into "todo" ahead of "paint".
      let mode = "accept";
      const { delivery } = mountFixture(t, async (url, init) => {
        if (new URL(url, location.href).pathname === "/api/interaction")
          return new Response(null, { status: 204 });
        const body = JSON.parse(String(init?.body));
        if (mode === "refuse") return refuseResponse();
        return okResponse(body).response;
      });
      const boardOrder = (column) =>
        applicationState.peek().effective.widgets.get("jobs")?.state.move.value[column];

      // Move "buy" to "todo" ahead of "paint" and "third" and log it.
      const loggedBuy = delivery.enqueue({
        kind: "action",
        widget: "jobs",
        verb: "move",
        detail: { unit: "buy", value: "todo", rank: "0" },
        says: "Moved to Todo",
        revision: 1,
      });
      yield* delivery.drainEffect;
      assert.ok(yield* Effect.promise(() => loggedBuy.answer));
      assert.deepEqual(boardOrder("todo"), ["buy", "paint", "third"]);

      // Queue three optimistic moves of "paint" and refuse all three one by one.
      mode = "refuse";
      const moves = [
        delivery.enqueue({
          kind: "action",
          widget: "jobs",
          verb: "move",
          detail: { unit: "paint", value: "done", rank: "5" },
          says: "Moved to Done",
          revision: 1,
        }),
        delivery.enqueue({
          kind: "action",
          widget: "jobs",
          verb: "move",
          detail: { unit: "paint", value: "done", rank: "6" },
          says: "Reordered in Done",
          revision: 1,
        }),
        delivery.enqueue({
          kind: "action",
          widget: "jobs",
          verb: "move",
          detail: { unit: "paint", value: "done", rank: "4" },
          says: "Reordered in Done",
          revision: 1,
        }),
      ];
      assert.deepEqual(boardOrder("done"), ["paint"]);
      assert.deepEqual(boardOrder("todo"), ["buy", "third"]);

      // Once all three are refused, the complete logged sibling order ["buy", "paint", "third"] is restored.
      yield* delivery.drainEffect;
      for (const m of moves) assert.equal(yield* Effect.promise(() => m.answer), null);
      assert.deepEqual(boardOrder("todo"), ["buy", "paint", "third"]);
      assert.deepEqual(boardOrder("done"), []);

      // A single refused reorder of "paint" past "third" also restores the complete 3-card order.
      const singleRefused = delivery.enqueue({
        kind: "action",
        widget: "jobs",
        verb: "move",
        detail: { unit: "paint", value: "todo", rank: "s" },
        says: "Reordered in Todo",
        revision: 1,
      });
      assert.deepEqual(boardOrder("todo"), ["buy", "third", "paint"]);
      yield* delivery.drainEffect;
      assert.equal(yield* Effect.promise(() => singleRefused.answer), null);
      assert.deepEqual(boardOrder("todo"), ["buy", "paint", "third"]);
    }),
);
