/* Where the recorder runs: on a page the user's own Leaf serves, for as long as the page
   stands. */
import assert from "node:assert/strict";
import { readAtom, until } from "/runtime/base/state-atom.js";
import { recorderAtom, recorderLayer } from "/runtime/host/recorder.js";
import { markPagePresented, whenArrived } from "/runtime/readings/presentation.js";
import { DocumentConfig, readDocumentConfig } from "/runtime/state/context.js";
import { Effect, Exit, Layer, Scope } from "/vendor/effect-ui.js";
import { effectTest } from "./effect-test.mjs";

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
      yield* Scope.close(scope, Exit.void);
      assert.equal(readAtom(recorderAtom), null);
      document.body.append(document.createElement("aside"));
      yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 0)));
      assert.doesNotMatch(taken(), /aside/);
    }),
);
