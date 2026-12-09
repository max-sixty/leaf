/* Compiled from effect-helpers.ts by build/typescript.mjs; edit that file. */ /* Shared stateless Effect UI helpers for mounts, schemas, and commands.
 *
 * Keeps no page state and reaches nothing of Leaf's, so any package or runtime
 * component can import these helpers directly from the library without growing
 * Leaf's package interface. */
import {
  Component,
  Effect,
  Equivalence,
  Html,
  Queue,
  Schema,
  Stream,
} from "/vendor/effect-ui.js";

/** A `Schema.declare` whose `Schema.toEquivalence` is strict reference equality
 *  (`===`), for Mount args and Model fields holding opaque data snapshots that must
 *  compare by identity rather than deep structural traversal. Component props compare
 *  with `Equal.equals` instead (`Equal.byReferenceUnsafe`). */
export const strictRef =    (guard                                ) =>
  Schema.declare(guard).pipe(Schema.overrideToEquivalence(Equivalence.strictEqual));

/** Strict-reference schema for callback props and Mount/Command args. */
export const callbackRef =                                          () =>
  strictRef   ((value)             => typeof value === "function");

/** Works around Effect: nothing tells a waiter when the draw under way commits.
 *  Wait until the current Effect UI flush commits to the DOM: a microtask, which runs
 *  once the flush under way has committed, as `afterDraw` (readings/effect-root.ts)
 *  does for a Promise. A Subscription starts as the update or the props that key it
 *  arrive, before the draw they cause commits, and a wake from outside the view, as
 *  `HoldReading`'s, hears no commit; both wait on this Effect first. Effect UI hands
 *  a Mount each later draw's args only once that draw has committed
 *  (`internal/mountRun.js`, `schedule`), and `refs.lookup` resolves after any pending
 *  flush (`internal/refs.js`), so neither needs a wait.
 *  `Renderer.onFlush` (Effect-TS/effect#11577) reports each flush's commit,
 *  but a hook added during a flush joins the next one and a flush that writes nothing
 *  calls none, as its docs say, so a wait for the draw under way still needs this.
 *  Removed by the Seat carrying its draw in a Mount's args, which Effect UI hands over
 *  once the draw commits, and by `HoldReading` deciding its release in `update`. */
export const afterCommit                      = Effect.callback      ((resume) => {
  queueMicrotask(() => resume(Effect.void));
});

/** Build a Stream from DOM listeners wired to Effect's scoped `AbortSignal`.
 *  `setup` may return an additional teardown callback (for example, disconnecting
 *  an observer or cancelling a scheduled render). */
export const listenEvents =      (
  setup                                                                            ,
) =>
  Stream.callback     ((queue) =>
    Effect.gen(function* () {
      const signal = yield* Effect.abortSignal;
      const cleanup = setup((message) => Queue.offerUnsafe(queue, message), signal);
      if (cleanup) yield* Effect.addFinalizer(() => Effect.sync(cleanup));
    }),
  );

/** Silent completion mapper for `HtmlCommand` calls that report no message. */
export const noop = () => Component.noop;

/** Several nodes drawn where a view would draw one, without adding a wrapper element:
 *  `Contents(h, { slots: { content: [...] } })`. */
export const Contents = Html.component({
  name: "leaf/Contents",
  model: Schema.Null,
  message: Schema.Never,
  slots: ["content"],
}).make({
  init: () => null,
  update: {},
  view: (h) => h.slots.content,
});

/** Return several nodes directly where a component `view` would draw one, with no
 *  wrapper element in the DOM and no casts at the call site. */
export const contents =      (h             , children                    )        =>
  Contents(h         , { slots: { content: children          } })         ;
