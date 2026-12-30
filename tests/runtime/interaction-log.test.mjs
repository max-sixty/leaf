/* The interaction log's backlog while the server refuses it: 512 records, from which
   repeated observations such as pointer moves go first, and its opt-out on read-only
   documents whose server discards interaction batches. */
import assert from "node:assert/strict";
import * as TestClock from "effect/testing/TestClock";
import { getService } from "/runtime/base/document-context.js";
import { InteractionLog } from "/runtime/transport/interaction-log.js";
import { UserInputs } from "/runtime/dom/user-inputs.js";
import { DocumentConfig, readDocumentConfig } from "/runtime/state/context.js";
import { Effect, Layer } from "/vendor/effect-ui.js";
import { effectTest, provideDocumentTestLayer } from "./effect-test.mjs";

const canonical = document.createElement("link");
canonical.rel = "canonical";
canonical.dataset.lfRuntime = "";
canonical.href = "https://leaf.test/";
document.head.append(canonical);

const startLog = (t) =>
  Effect.gen(function* () {
    const state = { refusing: true, refusals: 0, accepted: [] };
    t.mock.method(globalThis, "fetch", async (_url, { body }) => {
      if (state.refusing) {
        state.refusals += 1;
        return new Response(null, { status: 503 });
      }
      state.accepted.push(...JSON.parse(body).entries);
      return new Response(null, { status: 204 });
    });
    yield* provideDocumentTestLayer(
      InteractionLog.layer.pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            Layer.succeed(DocumentConfig, readDocumentConfig(document)),
            UserInputs.layer,
          ),
        ),
      ),
    );
    return { log: getService(InteractionLog), state };
  });

/** Advance `TestClock` through the log's flush and retry delays until `reached`. */
const until = (reached) =>
  Effect.gen(function* () {
    for (let tick = 0; !reached() && tick < 100; tick += 1) {
      yield* TestClock.adjust(250);
      // Let mocked `fetch` Promise settle so retries schedule their next sleep.
      yield* Effect.promise(() => Promise.resolve());
    }
    assert.ok(reached(), "interaction log never reached the expected state");
  });

effectTest("a stalled log keeps the user's click and sheds the moves around it", (t) =>
  Effect.gen(function* () {
    const { log, state } = yield* startLog(t);
    log.record("click", { n: 0 });
    yield* until(() => state.refusals > 0);
    for (let n = 0; n < 1200; n += 1) log.record("pointermove", { n });
    log.record("click", { n: 1 });
    state.refusing = false;
    yield* until(() =>
      state.accepted.some(({ type, n }) => type === "click" && n === 1),
    );

    assert.deepEqual(
      state.accepted.filter(({ type }) => type === "click").map(({ n }) => n),
      [0, 1],
    );
    const moves = state.accepted.filter(({ type }) => type === "pointermove");
    assert.ok(moves.length > 0 && moves.length < 512, String(moves.length));
    // The gap in the sequence tells a reader that records are missing.
    const sequences = state.accepted.map(({ sequence }) => sequence);
    assert.ok(sequences.some((at, i) => i > 0 && at - sequences[i - 1] > 1));
  }),
);

effectTest(
  "a stalled log full of clicks drops its oldest click before it takes a move",
  (t) =>
    Effect.gen(function* () {
      const { log, state } = yield* startLog(t);
      log.record("click", { n: -1 });
      yield* until(() => state.refusals > 0);
      for (let n = 0; n < 600; n += 1) log.record("click", { n });
      for (let n = 0; n < 100; n += 1) log.record("pointermove", { n });
      state.refusing = false;
      yield* until(() =>
        state.accepted.some(({ type, n }) => type === "click" && n === 599),
      );

      assert.deepEqual(
        state.accepted.map(({ type, n }) => [type, n]),
        Array.from({ length: 512 }, (_, i) => ["click", 88 + i]),
      );
    }),
);

effectTest("a document whose server marks the interaction log off posts nothing", (t) =>
  Effect.gen(function* () {
    const served = document.createElement("script");
    Object.assign(served.dataset, {
      lfRuntime: "",
      lfServer: "",
      lfInteractionLog: "off",
    });
    document.head.append(served);
    t.after(() => served.remove());
    const { log, state } = yield* startLog(t);
    log.record("click", { n: 0 });
    document.body.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    window.dispatchEvent(new Event("pagehide"));
    yield* TestClock.adjust(250);
    assert.equal(state.refusals, 0);
  }),
);
