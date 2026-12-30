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

import { cancelRender, nextRender, sizeObserver } from "./frame-pass.js";

/** A `Schema.declare` whose `Schema.toEquivalence` is strict reference equality
 *  (`===`), for Mount args and Model fields holding opaque data snapshots that must
 *  compare by identity rather than deep structural traversal. Component props compare
 *  with `Equal.equals` instead (`Equal.byReferenceUnsafe`). */
export const strictRef =    (guard                                ) =>
  Schema.declare(guard).pipe(Schema.overrideToEquivalence(Equivalence.strictEqual));

const isObject = (value         )                  =>
  typeof value === "object" && value !== null;

/** Structural-equality schema for opaque non-null objects passed through components,
 *  messages, and Mounts. Use `objectRef` instead where identity (`===`) should compare. */
export const objectSchema =                            () =>
  Schema.declare((value)             => isObject(value));

/** Strict-reference schema for opaque non-null objects passed through components and
 *  Mounts. */
export const objectRef =                   () =>
  strictRef   ((value)             => isObject(value));

/** Strict-reference schema for callback props and Mount/Command args. */
export const callbackRef =                                          () =>
  strictRef   ((value)             => typeof value === "function");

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

/** Stream of `ResizeObserverEntry` deliveries for `target`, backed by `sizeObserver`
 *  (`frame-pass.js`) so Leaf's settled reading and `deliveringSizes` deferral track
 *  each delivery, disconnecting when the stream's scope closes. */
export const observeSize = (
  target         ,
  options                        ,
)                                     =>
  listenEvents((send) => {
    const observer = sizeObserver((entries) => {
      const entry = entries.at(-1);
      if (entry) send(entry);
    });
    observer.observe(target, options);
    return () => observer.disconnect();
  });

/** Holds what `register` registers, such as a reader of the document's events, for as
 *  long as the scope stands, and withdraws it through what `register` returns as the
 *  scope closes. */
export const registered = (register                     ) =>
  Effect.acquireRelease(Effect.sync(register), (withdraw) => Effect.sync(withdraw));

/** Waits for the next render pass (`frame-pass.js`, `nextRender`), cancelling the
 *  queued frame if interrupted. */
export const nextPass = Effect.callback      ((resume) => {
  const frame = nextRender(() => resume(Effect.void));
  return Effect.sync(() => cancelRender(frame));
});

/** Waits, in a Command, until the draw showing what the Command wrote has committed, or
 *  a frame where nothing it wrote is drawn. What follows runs in that commit's own task,
 *  so the gesture that ran the Command is still the one under way. */
export const nextDraw = Effect.gen(function* () {
  let drawn = () => {};
  yield* Renderer.onFlush({ after: () => drawn() });
  yield* Effect.callback      ((resume) => {
    const frame = nextRender(() => resume(Effect.void));
    drawn = () => {
      cancelRender(frame);
      resume(Effect.void);
    };
    return Effect.sync(() => cancelRender(frame));
  });
}).pipe(Effect.scoped);

/** Silent completion mapper for `HtmlCommand` calls that report no message. */
export const noop = () => Component.noop;

/** Event options for pointer/mouse handlers whose press must keep focus in the
 *  currently focused field or control. */
export const keepsFocus = { preventDefault: "always" }         ;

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
 *  wrapper element in the DOM. What the nodes require joins the caller's requirements,
 *  as it does for an element's `children`. */
export const contents =                                          (
  h             ,
  children   ,
) => Contents(h, { slots: { content: children } });
