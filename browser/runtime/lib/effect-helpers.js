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
  Mount,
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

/** Strict-reference schema for live DOM elements passed through components. */
export const elementRef = () =>
  strictRef         ((value)                   => value instanceof Element);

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

const Contents = Html.component({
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

/** A mount to run, as its factory and the args the latest draw gave it. */




const MountJobRef = strictRef          (
  (value)                    => typeof value === "object" && value !== null,
);
// The definition a Scene names the joined mount by (`joinMounts`).
export const JoinedMounts = Mount.makeStream(
  "leaf/JoinedMounts",
  { args: { first: MountJobRef, second: MountJobRef } },
  (node         , { first, second }, changes) =>
    Stream.callback                 ((queue) =>
      Effect.forEach(
        [first, second],
        (job, at) =>
          Mount.run(job.mount, {
            node,
            args: job.args,
            changes: Stream.map(
              changes,
              (next) => (at ? next.second : next.first).args,
            ),
            send: (result) =>
              Effect.sync(() => {
                if (!Component.isNoop(result)) Queue.offerUnsafe(queue, result);
              }),
          }),
        { concurrency: "unbounded", discard: true },
      ),
    ),
);
/** Works around Effect: an element takes one mount, and Effect UI composes none.
 *  Leaf needs two jobs on one node where both are its own, as a widget's contributed
 *  keys and the reading region its box scrolls. `onMount` throws on a second mount
 *  (effect/src/ui/View.ts:1717), and Effect UI offers no way to run two, so this runs
 *  both with `Mount.run` and forwards what each sends but `Component.noop`, which ends
 *  a mount that reports nothing. Removed by an Effect UI way to
 *  compose mounts on one element. */
export const joinMounts = (first          , second          ) =>
  JoinedMounts({ first, second });
