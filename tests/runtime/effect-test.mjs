/* Concise Effect, Story, HtmlScene, and HtmlPlay test runners for `tests/runtime/`. */
import test from "node:test";
import * as Clock from "effect/Clock";
import * as TestClock from "effect/testing/TestClock";
import { Story, TestHost } from "effect/ui/testing";
import { HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { AtomRegistry, Effect, Layer, Scheduler } from "/vendor/effect-ui.js";
import { provideDocumentLayer } from "/runtime/base/document-context.js";

/** Run a scoped Effect test under `TestClock.layer()`, as `@effect/vitest`'s `it.effect`
 *  does. Optional `layer` merges over `TestClock.layer()`. */
export function effectTest(name, body, { layer, ...options } = {}) {
  const env = layer
    ? layer.pipe(Layer.provideMerge(TestClock.layer()))
    : TestClock.layer();
  return test(name, options, (t) =>
    Effect.runPromise(
      Effect.suspend(() => body(t)).pipe(Effect.scoped, Effect.provide(env)),
    ),
  );
}

/** Merge `layer` into `doc`'s shared document context for the active Effect scope,
 *  carrying the active `Clock` and `Scheduler` so `TestClock` drives background timers
 *  and fibers built inside `layer`. */
export const provideDocumentTestLayer = (layer = Layer.empty, doc = document) =>
  Effect.gen(function* () {
    const clock = yield* Clock.Clock;
    const scheduler = yield* Scheduler.Scheduler;
    const withEnv = layer.pipe(
      Layer.provideMerge(
        Layer.merge(
          Layer.succeed(Clock.Clock, clock),
          Layer.succeed(Scheduler.Scheduler, scheduler),
        ),
      ),
    );
    yield* Effect.acquireRelease(
      Effect.sync(() => provideDocumentLayer(doc, withEnv)),
      (restore) => Effect.sync(restore),
    );
  });

const syncRunner = (make, name) => (component, props, body) =>
  Effect.gen(function* () {
    const result = body(yield* make(component, props));
    if (
      Effect.isEffect(result) ||
      (result != null && typeof result.then === "function")
    )
      throw new TypeError(
        `${name} body must be synchronous (use effectTest or playTest for Effects/Promises)`,
      );
    return result;
  }).pipe(Effect.scoped, Effect.runSync);

/** Run a scoped synchronous `Story.make(component, props)` block. */
export const storyTest = syncRunner(Story.make, "storyTest");

/** Run a scoped synchronous `HtmlScene.make(component, props)` block. */
export const sceneTest = syncRunner(HtmlScene.make, "sceneTest");

/** Run a scoped `HtmlPlay.make(component, props)` Effect over `TestHost` + `TestClock` +
 *  `AtomRegistry` (plus optional `layer` built on top of the host scheduler). */
export const playTest = (component, props, body, { layer } = {}) => {
  const base = AtomRegistry.layer.pipe(
    Layer.provideMerge(TestHost.layer()),
    Layer.provideMerge(TestClock.layer()),
  );
  const env = layer ? layer.pipe(Layer.provideMerge(base)) : base;
  return Effect.gen(function* () {
    return yield* body(yield* HtmlPlay.make(component, props));
  }).pipe(Effect.scoped, Effect.provide(env), Effect.runPromise);
};
