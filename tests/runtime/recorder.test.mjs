/* Where the recorder runs: on a page the user's own Leaf serves, for as long as the page
   stands. */
import assert from "node:assert/strict";
import * as TestClock from "effect/testing/TestClock";
import { readAtom, until } from "/runtime/base/state-atom.js";
import { recorderAtom, recorderLayer } from "/runtime/host/recorder.js";
import { markPagePresented, whenArrived } from "/runtime/readings/presentation.js";
import { DocumentConfig, readDocumentConfig } from "/runtime/state/context.js";
import { Effect, Exit, Layer, Scope } from "/vendor/effect-ui.js";
import { effectTest } from "./effect-test.mjs";
import { byUser } from "./user-event.mjs";

const SERVED = {
  ...readDocumentConfig(document),
  pageRoot: "https://leaf.test/",
  interactionLog: true,
};
/** @param {any} config @param {Scope.Scope} scope */
const records = (config, scope) =>
  Layer.buildWithScope(
    recorderLayer.pipe(Layer.provide(Layer.succeed(DocumentConfig, config))),
    scope,
  );

effectTest(
  "a page of the user's own is recorded until it goes, and a published one never is",
  () =>
    Effect.gen(function* () {
      markPagePresented();
      const scope = yield* Scope.make();
      const published = { ...SERVED, delivery: { ...SERVED.delivery, release: "r1" } };
      yield* records(published, scope);
      yield* Effect.promise(whenArrived);
      yield* Effect.promise(() => import("/vendor/rrweb-record.esm.js"));
      assert.equal(readAtom(recorderAtom), null);

      yield* records(SERVED, scope);
      const take = yield* Effect.promise(() => until((get) => get(recorderAtom)));
      const taken = () => JSON.stringify(take());
      assert.match(taken(), /tagName/);

      // Chromium's autofill sends a keydown that is no KeyboardEvent and has no key.
      const field = document.createElement("input");
      document.body.append(field);
      field.dispatchEvent(byUser(new Event("keydown", { bubbles: true })));
      field.dispatchEvent(
        byUser(new KeyboardEvent("keydown", { key: "F7", bubbles: true })),
      );
      field.remove();
      const keys = take().filter((/** @type {any} */ { data }) => data.tag === "keys");
      assert.deepEqual(
        keys.map((/** @type {any} */ { data }) => data.payload),
        ["F7"],
      );
      yield* Scope.close(scope, Exit.void);
      assert.equal(readAtom(recorderAtom), null);
      document.body.append(document.createElement("aside"));
      yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 0)));
      assert.doesNotMatch(taken(), /aside/);
    }),
);

effectTest(
  "the whole page is drawn again once what changed on it outgrows the last drawing, and not before",
  () =>
    Effect.gen(function* () {
      markPagePresented();
      const scope = yield* Scope.make();
      yield* records(SERVED, scope);
      const take = yield* Effect.promise(() => until((get) => get(recorderAtom)));
      const drawings = () =>
        take().filter((/** @type {any} */ { data }) => data.node).length;
      const box = document.createElement("section");
      document.body.append(box);
      // The recorder hears a change, and ends a drawing, in a task.
      const halfMinute = Effect.gen(function* () {
        yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 0)));
        yield* TestClock.adjust("30 seconds");
        yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 0)));
      });
      box.title = "one more line";
      yield* halfMinute;
      assert.equal(drawings(), 1);

      box.title = "x".repeat(JSON.stringify(take()).length);
      yield* halfMinute;
      assert.equal(drawings(), 2);

      yield* halfMinute;
      assert.equal(drawings(), 2);
      box.remove();
      yield* Scope.close(scope, Exit.void);
    }),
);
