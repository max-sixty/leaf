/* Compiled from effect-helpers.ts by build/typescript.mjs; edit that file. */ /* Shared stateless Effect UI helpers for mounts, schemas, and commands.
 *
 * Keeps no page state and reaches nothing of Leaf's, so any package or runtime
 * component can import these helpers directly from the library without growing
 * Leaf's package interface. */
import {
  Command,
  Component,
  Effect,
  Equivalence,
  Html,
  Option,
  Queue,
  Renderer,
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

/** Whether `event` is `host`'s own rather than a nested element's of `host`'s tag: the
 *  nearest element of that tag on its path is `host`, as the kit's `Dismissal` tells
 *  where an event came from by its path. */
export const ownEvent = (event       , host         ) =>
  event
    .composedPath()
    .find((node) => node instanceof Element && node.localName === host.localName) ===
  host;

/** Silent completion mapper for `HtmlCommand` calls that report no message. */
export const noop = () => Component.noop;

/** Presses the control `ref` names in the issuing component, as a click would: a key
 *  that asks for what the control does, such as Enter on a list's match or a copy key,
 *  makes the press the pointer would. */
export const Press = Command.make("Press", { args: { ref: Renderer.Ref } }, ({ ref }) =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const control = Option.getOrNull(yield* refs.lookup(ref));
    if (control instanceof HTMLElement) control.click();
    return Component.noop;
  }),
);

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
