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
import { isNode } from "./shadow-tree.js";

/** A `Schema.declare` whose `Schema.toEquivalence` is strict reference equality
 *  (`===`), for Mount args and Model fields holding DOM nodes or opaque data
 *  snapshots that must compare by identity rather than deep structural traversal.
 *  Component props compare with `Equal.equals` instead (`Equal.byReferenceUnsafe`). */
export const strictRef =    (guard                                ) =>
  Schema.declare(guard).pipe(Schema.overrideToEquivalence(Equivalence.strictEqual));

/** Works around Effect: `Equal.equals` walks a DOM node through all its getters.
 *  A node an arg or a prop holds, made in this window or another, compared as itself:
 *  Effect UI compares args that differ by reference by their Schema's equivalence, and
 *  the default one, `Equal.equals`, walks the node as a record, reading every property
 *  on its prototype chain. `mountChrome` marks DOM nodes in props with
 *  `Equal.byReferenceUnsafe` (`markInputNodes`). Removed by upgrading to Effect 4.2.1,
 *  whose `Equal.equals` compares a DOM node as itself (Effect-TS/effect#11445). */
export const SameNode = strictRef(isNode);

/** Works around Effect: nothing tells a waiter when the draw under way commits.
 *  Wait until the current Effect UI flush commits to the DOM: a microtask, which runs
 *  once the flush under way has committed, as `afterDraw` (readings/effect-root.ts)
 *  does for a Promise. A Subscription starts as the update or the props that key it
 *  arrive, before the draw they cause commits, and a wake from outside the view, as
 *  `HoldReading`'s, hears no commit; both wait on this Effect first. Effect 4.2.0 hands
 *  a Mount each later draw's args only once that draw has committed
 *  (`internal/mountRun.js`, `schedule`), so a Mount's `changes` need no wait. Effect
 *  4.2.1's `Renderer.onFlush` (Effect-TS/effect#11577) reports each flush's commit,
 *  but a hook added during a flush joins the next one and a flush that writes nothing
 *  calls none, so a wait for the draw under way still needs this (not filed). */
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
