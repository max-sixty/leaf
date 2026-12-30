/* Delivery refusals, queue recovery, in-flight undo adoption, and attempt guards
   (host/delivery.js, records/undo.js): coordinate-scoped refusal clearing and wording,
   draft send refusals, duplicate supplied attempt guards, poll-proven acceptance aborting
   a hung POST, server-appended undo while a gesture is in flight, and queued board-move
   refusal restoring complete sibling order. */
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import * as Fiber from "effect/Fiber";
import { Effect, Layer } from "/vendor/effect-ui.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { servedGestureCases, servedState, servedThread } from "../served.mjs";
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
const { clearDraft, loadDraft, saveDraft } = await import("/runtime/records/drafts.js");
const { sendMessage } = await import("/runtime/records/draft-delivery.js");
const { makeUndo } = await import("/runtime/records/undo.js");
const { threadStateAtom } = await import("/runtime/records/thread/state.js");
const { answering } = await import("./acts.mjs");

const { offerUndo } = answering(makeUndo);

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

const stateAt = (extra = {}) => {
  const s = ++seq;
  return servedState({
    taken: s,
    reading: `r-${s}`,
    ...extra,
    browser: {
      ...extra.browser,
      basis: { through_seq: s, ...extra.browser?.basis },
      views: {
        ...extra.browser?.views,
        1: {
          ...extra.browser?.views?.[1],
          basis: { through_seq: s, ...extra.browser?.views?.[1]?.basis },
        },
      },
    },
  });
};

function mountFixture(t, eventFetch) {
  t.mock.method(globalThis, "fetch", (url, init) => {
    const path = new URL(url, location.href).pathname;
    if (path === "/api/interaction")
      return Promise.resolve(new Response(null, { status: 204 }));
    if (path !== "/api/event")
      return Promise.resolve(new Response(null, { status: 400 }));
    return eventFetch(url, init);
  });
  applicationState.adopt(stateAt());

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
  return { delivery, sending };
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
      const spec = applicationState.peek().document.descriptors.get(e.widget)
        ?.declaration?.verbs?.[e.verb];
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
            invalidated: [],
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
      state: stateAt({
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

const action = (widget, verb, detail, summary) => ({
  kind: "action",
  widget,
  verb,
  detail,
  summary,
  revision: 1,
});
const pick = (id, summary) => action("roof", "choose", { value: [id] }, summary);
const move = (unit, value, rank = "0i", summary = "Moved to Done") =>
  action("jobs", "move", { unit, value, rank }, summary);
const acceptFence = action(
  "fence",
  "decide",
  { outcome: "accept" },
  "Accepted suggested change: New fence.",
);

for (const [name, press, elsewhere, words] of [
  ["an option", pick("tin", "Tin"), acceptFence, "Tin in “Which roof?”"],
  // A sibling card is another coordinate of the same board.
  ["a card", move("paint", "done"), move("buy", "todo"), "“Paint” · Moved to Done"],
])
  effectTest(
    `a refused press on ${name} stands until a press on the same thing is answered`,
    (t) =>
      Effect.gen(function* () {
        let refuses = true;
        const { delivery } = mountFixture(t, async (_url, init) => {
          const body = JSON.parse(String(init?.body));
          return refuses ? refuseResponse() : okResponse(body).response;
        });
        const send = function* (event) {
          const { answer } = delivery.enqueue(event);
          yield* delivery.drainEffect;
          const accepted = yield* Effect.promise(() => answer);
          yield* Effect.promise(() => setImmediate());
          return accepted;
        };
        const refusal = [`Not saved: ${words} — refused here`];
        assert.equal(yield* send(press), null);
        assert.deepEqual(errorMessages(), refusal);
        refuses = false;
        assert.ok(yield* send(elsewhere));
        assert.deepEqual(errorMessages(), refusal);
        assert.ok(yield* send(press));
        assert.deepEqual(errorMessages(), []);
      }),
  );

effectTest("undoing on a coordinate clears its standing refusal", (t) =>
  Effect.gen(function* () {
    const logged = [];
    let call = 0;
    const { delivery } = mountFixture(t, async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      call += 1;
      if (call === 2) return refuseResponse();
      const { event, response } = okResponse(body, logged);
      logged.push(event);
      return response;
    });

    const first = delivery.enqueue(pick("tin", "Tin"));
    yield* delivery.drainEffect;
    const accepted = yield* Effect.promise(() => first.answer);
    assert.ok(accepted);

    const second = delivery.enqueue(pick("felt", "Felt"));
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
      const { delivery } = mountFixture(t, async () => {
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
            summary: "Edited sign",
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
      const { sending } = mountFixture(t, async (_url, init) => {
        const body = JSON.parse(String(init?.body));
        posted.push(body);
        await gate.promise;
        return okResponse(body).response;
      });

      const first = sending.send({
        ...move("paint", "done"),
        attempt: "one-attempt-two-actions",
      });
      const second = sending.send({
        ...move("buy", "todo", "0i", "Moved to Todo"),
        attempt: "one-attempt-two-actions",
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
  "poll-proven acceptance aborts a hung POST and sends the queued second gesture",
  (t) =>
    Effect.gen(function* () {
      const posted = [];
      let abortedFirst = false;
      const { delivery } = mountFixture(t, (_url, init) => {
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

      const first = delivery.enqueue(move("paint", "done"));
      const second = delivery.enqueue(move("buy", "todo", "0i", "Moved to Todo"));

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
      applicationState.adopt(stateAt({ events: [loggedFirst] }));
      yield* Fiber.join(fiber);

      assert.equal(abortedFirst, true);
      assert.equal(posted.length, 2);
      assert.notEqual(posted[0].attempt, posted[1].attempt);
      assert.equal((yield* Effect.promise(() => first.answer)).id, loggedFirst.id);
      assert.ok(yield* Effect.promise(() => second.answer));
    }),
);

effectTest(
  "an undo adopted while a gesture is in flight withdraws it, drops Undo, and ignores the late POST answer",
  (t) =>
    Effect.gen(function* () {
      for (const scenario of [
        {
          label: "board card move",
          event: move("paint", "done"),
          assertApplied: () => {
            assert.deepEqual(
              applicationState.peek().effective.widgets.get("jobs")?.state.move.value
                .done,
              ["paint", "buy"],
            );
          },
          assertWithdrawn: () => {
            assert.deepEqual(
              applicationState.peek().effective.widgets.get("jobs")?.state.move.value
                .todo,
              ["paint", "third"],
            );
            assert.deepEqual(
              applicationState.peek().effective.widgets.get("jobs")?.state.move.value
                .done,
              ["buy"],
            );
          },
        },
        {
          label: "suggestion settlement",
          event: acceptFence,
          assertApplied: () => {
            assert.equal(
              applicationState.peek().effective.widgets.get("fence")?.state.decide
                ?.detail?.outcome,
              "accept",
            );
          },
          assertWithdrawn: () => {
            const decide = applicationState.peek().effective.widgets.get("fence")
              ?.state.decide;
            assert.equal(decide?.value, null);
            assert.equal(decide?.detail?.outcome, undefined);
          },
        },
      ]) {
        const posted = Promise.withResolvers();
        const releasePost = Promise.withResolvers();
        const { delivery } = mountFixture(t, (_url, init) => {
          const body = JSON.parse(String(init?.body));
          posted.resolve(body);
          return releasePost.promise;
        });

        const sent = delivery.enqueue(scenario.event);
        assert.ok(sent, scenario.label);
        scenario.assertApplied();
        assert.equal(
          offerUndo(sent.event.attempt).command(readAtom),
          "history.undo",
          scenario.label,
        );
        assert.equal(
          offerUndo(sent.event.attempt).stands(readAtom),
          true,
          scenario.label,
        );

        const fiber = yield* Effect.forkChild(delivery.drainEffect);
        const body = yield* Effect.promise(() => posted.promise);
        // The server accepted the POST at an earlier `taken`, then another tab undid it
        // before the POST response reached this tab.
        const { event: logged, response: lateResponse } = okResponse(body);
        const latePayload = yield* Effect.promise(() => lateResponse.clone().json());
        latePayload.state.browser.views[1].undo = [{ event: logged, newest: true }];
        const undoEvent = {
          id: `ev-${++seq}`,
          seq,
          revision: 1,
          ts: "2026-12-01T00:00:01Z",
          kind: "undo",
          author: "user",
          undoes: logged.id,
        };
        const polled = stateAt({
          events: [logged, undoEvent],
          browser: {
            views: {
              1: {
                undo: [],
                document: { projection: { entries: [], desired: [] } },
              },
            },
          },
        });

        // Adopting the reading carrying the undo withdraws the optimistic state and
        // drops the Undo offer immediately, while the POST is still in flight.
        assert.equal(applicationState.adopt(polled), true, scenario.label);
        scenario.assertWithdrawn();
        assert.equal(
          offerUndo(sent.event.attempt).command(readAtom),
          null,
          scenario.label,
        );

        // Even when the late POST response arrives afterwards carrying the pre-undo
        // state, it is overtaken and never repaints the withdrawn decision or offers Undo.
        releasePost.resolve(Response.json(latePayload));
        yield* Fiber.join(fiber);
        assert.equal(applicationState.adopt(latePayload.state), false, scenario.label);
        yield* Effect.promise(() => setImmediate());
        scenario.assertWithdrawn();
        assert.equal(
          offerUndo(sent.event.attempt).command(readAtom),
          null,
          scenario.label,
        );
        assert.equal(
          offerUndo(sent.event.attempt).stands(readAtom),
          false,
          scenario.label,
        );
      }
    }),
);

effectTest(
  "refused queued board moves restore from the log and surviving outbox without disturbing sibling order",
  (t) =>
    Effect.gen(function* () {
      // First establish a logged move of "buy" into "todo" ahead of "paint".
      let mode = "accept";
      let refusedCalls = 0;
      const refuseGates = [
        Promise.withResolvers(),
        Promise.withResolvers(),
        Promise.withResolvers(),
      ];
      const { delivery } = mountFixture(t, async (_url, init) => {
        const body = JSON.parse(String(init?.body));
        if (mode === "refuse") {
          const gate = refuseGates[refusedCalls++];
          if (gate) await gate.promise;
          return refuseResponse();
        }
        return okResponse(body).response;
      });
      const boardOrder = (column) =>
        applicationState.peek().effective.widgets.get("jobs")?.state.move.value[column];

      // Move "buy" to "todo" ahead of "paint" and "third" and log it.
      const loggedBuy = delivery.enqueue(move("buy", "todo", "0", "Moved to Todo"));
      yield* delivery.drainEffect;
      assert.ok(yield* Effect.promise(() => loggedBuy.answer));
      assert.deepEqual(boardOrder("todo"), ["buy", "paint", "third"]);

      // Queue three optimistic moves of "paint" and refuse them one by one.
      mode = "refuse";
      const moves = [
        delivery.enqueue(move("paint", "done", "5", "Moved to Done")),
        delivery.enqueue(move("paint", "done", "6", "Reordered in Done")),
        delivery.enqueue(move("paint", "done", "4", "Reordered in Done")),
      ];
      assert.deepEqual(boardOrder("done"), ["paint"]);
      assert.deepEqual(boardOrder("todo"), ["buy", "third"]);

      const fiber = yield* Effect.forkChild(delivery.drainEffect);
      // After each of the first two refusals, surviving queued moves keep "paint" in Done.
      for (const [index, expectedRemaining] of [
        [0, 2],
        [1, 1],
      ]) {
        refuseGates[index].resolve();
        assert.equal(yield* Effect.promise(() => moves[index].answer), null);
        assert.equal(applicationState.peek().unresolved.length, expectedRemaining);
        assert.deepEqual(boardOrder("done"), ["paint"]);
        assert.deepEqual(boardOrder("todo"), ["buy", "third"]);
      }

      // Once all three are refused, the complete logged sibling order ["buy", "paint", "third"] is restored.
      refuseGates[2].resolve();
      yield* Fiber.join(fiber);
      assert.equal(yield* Effect.promise(() => moves[2].answer), null);
      assert.equal(applicationState.peek().unresolved.length, 0);
      assert.deepEqual(boardOrder("todo"), ["buy", "paint", "third"]);
      assert.deepEqual(boardOrder("done"), []);

      // A single refused reorder of "paint" past "third" also restores the complete 3-card order.
      const singleRefused = delivery.enqueue(
        move("paint", "todo", "s", "Reordered in Todo"),
      );
      assert.deepEqual(boardOrder("todo"), ["buy", "third", "paint"]);
      yield* delivery.drainEffect;
      assert.equal(yield* Effect.promise(() => singleRefused.answer), null);
      assert.deepEqual(boardOrder("todo"), ["buy", "paint", "third"]);
    }),
);

effectTest(
  "chained edits rewrite base to the admitted first edit, and refusing the first cancels queued edits and restores the latest draft",
  (t) =>
    Effect.gen(function* () {
      const rootMsg = {
        id: "e-root",
        seq: ++seq,
        kind: "comment",
        author: "user",
        revision: 1,
        text: "Original words.",
        content_version: "e-root",
        ts: "2026-12-01T00:00:00Z",
      };
      const seedThread = (text = "Original words.", version = "e-root", extra = []) =>
        stateAt({
          events: [rootMsg, ...extra],
          browser: {
            views: {
              1: {
                thread: {
                  threads: [
                    servedThread([{ ...rootMsg, text, content_version: version }]),
                  ],
                },
              },
            },
          },
        });

      // 1. Queued second edit rewrites its `base` to the admitted first edit's id.
      const posted = [];
      const gate = Promise.withResolvers();
      const { delivery } = mountFixture(t, async (_url, init) => {
        const body = JSON.parse(String(init?.body));
        posted.push(body);
        if (posted.length === 1) await gate.promise;
        const ev = {
          id: `ed-${++seq}`,
          seq,
          revision: 1,
          ts: "2026-12-01T00:00:01Z",
          ...body,
        };
        return Response.json({
          ok: true,
          event: ev,
          needs_reply: false,
          state: seedThread(body.text, ev.id, [ev]),
        });
      });
      applicationState.adopt(seedThread());

      const first = delivery.enqueue({
        kind: "edit",
        message: "e-root",
        text: "First rewrite.",
        base: "e-root",
        revision: 1,
      });
      const second = delivery.enqueue({
        kind: "edit",
        message: "e-root",
        text: "Second rewrite.",
        base: `pending:${first.event.attempt}`,
        revision: 1,
      });
      const fiber = yield* Effect.forkChild(delivery.drainEffect);
      yield* Effect.promise(() => setImmediate());
      assert.equal(posted.length, 1);
      gate.resolve();
      const admittedFirst = yield* Effect.promise(() => first.answer);
      const admittedSecond = yield* Effect.promise(() => second.answer);
      yield* Fiber.join(fiber);
      assert.ok(admittedFirst && admittedSecond);
      assert.equal(posted.length, 2);
      assert.equal(posted[1].base, admittedFirst.id);

      // 2. Refusing first edit cancels queued 2nd & 3rd edits without posting them.
      posted.length = 0;
      const refuseGate = Promise.withResolvers();
      const { delivery: d2 } = mountFixture(t, async (_url, init) => {
        const body = JSON.parse(String(init?.body));
        posted.push(body);
        await refuseGate.promise;
        return refuseResponse("conflict");
      });
      applicationState.adopt(seedThread("Original words.", "e-root"));

      const e1 = d2.enqueue({
        kind: "edit",
        message: "e-root",
        text: "First.",
        base: "e-root",
        revision: 1,
      });
      const e2 = d2.enqueue({
        kind: "edit",
        message: "e-root",
        text: "Second.",
        base: `pending:${e1.event.attempt}`,
        revision: 1,
      });
      const e3 = d2.enqueue({
        kind: "edit",
        message: "e-root",
        text: "Third.",
        base: `pending:${e2.event.attempt}`,
        revision: 1,
      });
      const f2 = yield* Effect.forkChild(d2.drainEffect);
      yield* Effect.promise(() => setImmediate());
      refuseGate.resolve();
      assert.equal(yield* Effect.promise(() => e1.answer), null);
      assert.equal(yield* Effect.promise(() => e2.answer), null);
      assert.equal(yield* Effect.promise(() => e3.answer), null);
      yield* Fiber.join(f2);
      assert.equal(
        posted.length,
        1,
        "refused first edit prevents queued 2nd and 3rd from posting",
      );
    }),
);

effectTest(
  "in-flight resolve queues reopen serially and withdraws Undo offer on refusal or sibling reopen",
  (t) =>
    Effect.gen(function* () {
      const rootMsg = {
        id: "res-root",
        seq: ++seq,
        kind: "comment",
        author: "user",
        revision: 1,
        text: "Settle me.",
        content_version: "res-root",
        ts: "2026-12-01T00:00:00Z",
      };
      const threadState = (resolved = null, extra = []) =>
        stateAt({
          events: [rootMsg, ...extra],
          browser: {
            views: {
              1: {
                undo: extra.length ? [{ event: extra.at(-1), newest: true }] : [],
                thread: {
                  threads: [servedThread([rootMsg], resolved ? { resolved } : {})],
                },
              },
            },
          },
        });

      const posted = [];
      const gate = Promise.withResolvers();
      const { delivery } = mountFixture(t, async (_url, init) => {
        const body = JSON.parse(String(init?.body));
        posted.push(body);
        if (posted.length === 1) await gate.promise;
        const ev = {
          id: `st-${++seq}`,
          seq,
          revision: 1,
          author: "user",
          ts: "2026-12-01T00:00:01Z",
          ...body,
        };
        return Response.json({
          ok: true,
          event: ev,
          needs_reply: false,
          state: threadState(body.kind === "resolve" ? ev : null, [ev]),
        });
      });
      applicationState.adopt(threadState());

      // Enqueue resolve then immediately enqueue reopen while resolve is in flight.
      const res = delivery.enqueue({
        kind: "resolve",
        thread: "res-root",
        revision: 1,
      });
      assert.ok(readAtom(threadStateAtom).collection.threads[0]?.resolved);
      const reopen = delivery.enqueue({
        kind: "reopen",
        thread: "res-root",
        revision: 1,
      });
      assert.equal(readAtom(threadStateAtom).collection.threads[0]?.resolved, null);
      const fiber = yield* Effect.forkChild(delivery.drainEffect);
      yield* Effect.promise(() => setImmediate());
      assert.deepEqual(
        posted.map((p) => p.kind),
        ["resolve"],
      );
      gate.resolve();
      assert.ok(yield* Effect.promise(() => res.answer));
      assert.ok(yield* Effect.promise(() => reopen.answer));
      yield* Fiber.join(fiber);
      assert.deepEqual(
        posted.map((p) => p.kind),
        ["resolve", "reopen"],
      );

      // Refusing a resolve drops its Undo offer and restores open thread state.
      const { delivery: dRefuse } = mountFixture(t, async () =>
        refuseResponse("cannot resolve"),
      );
      applicationState.adopt(threadState());
      const refused = dRefuse.enqueue({
        kind: "resolve",
        thread: "res-root",
        revision: 1,
      });
      assert.equal(offerUndo(refused.event.attempt).stands(readAtom), true);
      yield* dRefuse.drainEffect;
      assert.equal(yield* Effect.promise(() => refused.answer), null);
      assert.equal(offerUndo(refused.event.attempt).stands(readAtom), false);
      assert.equal(readAtom(threadStateAtom).collection.threads[0]?.resolved, null);

      // Delivery of an admitted resolve keeps its Undo offer standing until a sibling
      // reopen arrives, which drops that resolve's Undo offer.
      const { delivery: dKeep } = mountFixture(t, async (_url, init) => {
        const body = JSON.parse(String(init?.body));
        const ev = {
          id: `st-${++seq}`,
          seq,
          revision: 1,
          author: "user",
          ts: "2026-12-01T00:00:02Z",
          ...body,
        };
        return Response.json({
          ok: true,
          event: ev,
          needs_reply: false,
          state: threadState(ev, [ev]),
        });
      });
      applicationState.adopt(threadState());
      const kept = dKeep.enqueue({ kind: "resolve", thread: "res-root", revision: 1 });
      yield* dKeep.drainEffect;
      const loggedResolve = yield* Effect.promise(() => kept.answer);
      assert.ok(loggedResolve);
      assert.equal(offerUndo(kept.event.attempt).stands(readAtom), true);

      const siblingReopen = {
        id: `st-${++seq}`,
        seq,
        revision: 1,
        kind: "reopen",
        thread: "res-root",
        author: "user",
        ts: "2026-12-01T00:00:03Z",
      };
      assert.equal(
        applicationState.adopt(threadState(null, [loggedResolve, siblingReopen])),
        true,
      );
      assert.equal(offerUndo(kept.event.attempt).stands(readAtom), false);

      // Refusing an optimistic page comment withdraws the optimistic thread cleanly.
      const { delivery: dComment } = mountFixture(t, async () =>
        refuseResponse("comment refused"),
      );
      applicationState.adopt(threadState());
      const pendingComment = dComment.enqueue({
        kind: "comment",
        text: "Refused page comment",
        revision: 1,
      });
      assert.equal(readAtom(threadStateAtom).collection.threads.length, 2);
      yield* dComment.drainEffect;
      assert.equal(yield* Effect.promise(() => pendingComment.answer), null);
      assert.equal(readAtom(threadStateAtom).collection.threads.length, 1);
    }),
);
