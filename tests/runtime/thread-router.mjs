/* The thread opening, its readings and acts in one record, with the routes anchor travel
   takes through it (features/thread-routes.js), for a test: travel's own steps stand in
   for `steps`, each landing at once unless the test says otherwise, and one navigation
   supersedes the one before, as anchor travel's do (`navigations`). The opening is the
   document's, so what a test attached or opened goes with `end`. */
import {
  AtomRegistry,
  Effect,
  Exit,
  Layer,
  Scheduler,
  Scope,
} from "/vendor/effect-ui.js";
import { documentRuntime, syncScheduler } from "/runtime/base/effect-runtime.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { navigations } from "/runtime/features/anchor-travel.js";
import { createThreadRoutes } from "/runtime/features/thread-routes.js";
import * as opening from "/runtime/records/thread/destination.js";

export function threadRouter(
  /** @type {any} */ options = {},
  /** @type {any} */ steps = {},
) {
  const readings = opening.createThreadDestinations({
    placeFirst: () => {},
    threadIdsAt: () => [],
    ...options,
  });
  // Travel's navigations, as its Layer makes them, in a scope the test ends.
  const scope = Scope.makeUnsafe();
  const { navigate } = Effect.runSync(
    navigations.pipe(
      Scope.provide(scope),
      Effect.provideService(AtomRegistry.AtomRegistry, documentRuntime.registry),
      Effect.provideService(Scheduler.Scheduler, syncScheduler),
    ),
  );
  const routes = createThreadRoutes(readings, {
    navigate,
    travellingTo: () => false,
    arrive: () => Effect.succeed(true),
    scrollToThread: () => Effect.succeed(true),
    revealThread: () => Effect.succeed(true),
    prepareNavigationStep: () => ({ plan: () => false, commit() {} }),
    notifications: {
      notice() {},
      announce() {},
      answerStep() {},
      gesture() {},
    },
    scope,
    ...steps,
  });
  /** @type {(() => void)[]} */
  const ends = [];
  return {
    ...opening,
    ...readings,
    ...routes,
    layer: Layer.merge(
      readings.layer,
      Layer.effectDiscard(routes.lifetime).pipe(
        Layer.provide(Layer.succeed(Scheduler.Scheduler, syncScheduler)),
      ),
    ),
    // The opening's readers, withdrawn as the test ends.
    attachPrimary: (/** @type {any} */ primary) => {
      const detach = opening.attachPrimary(primary);
      ends.push(detach);
      return detach;
    },
    supplyCard: (/** @type {any} */ card) => {
      const withdraw = opening.supplyCard(card);
      ends.push(withdraw);
      return withdraw;
    },
    // Withdraws what the test attached, closes the thread it opened and ends its
    // navigations.
    end() {
      const open = opening.drawn(readAtom);
      if (open) opening.release(open.key);
      for (const end of ends.splice(0)) end();
      Effect.runFork(Scope.close(scope, Exit.void));
    },
  };
}
