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

/** A node an arg or a prop holds, made in this window or another, compared as itself:
 *  Effect UI compares args that differ by reference by their Schema's equivalence, and
 *  the default one would walk the node. `mountChrome` marks DOM nodes in props with
 *  `Equal.byReferenceUnsafe` (`markInputNodes`). */
export const SameNode = strictRef(isNode);

/** Wait until the current Effect UI patch commits to the DOM. Effect UI starts a
 *  Mount after its first draw commits, but delivers later args inline while still
 *  patching nodes; Mounts that read drawn DOM wait on this Effect first. */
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
