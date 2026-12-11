/* Compiled from threads.ts by build/typescript.mjs; edit that file. */ /* The Thread widget API: reading conversations, acting on them, and seating Leaf's own
   thread UI inside a widget, all in one module (`/runtime/threads.js`).

   - `readThreads(get, scope?)`: reader of the page's (or `scope`'s) threads through
     `get`, with lazy `composing` (active open comment editor + whether it is seated
     inline) and `commentable` readings so thread-only widgets are not invalidated as the
     comment box moves.
   - `OpenThread`: Command service opening a thread, optionally at `"reply"` or at a
     specific `message` turn.
   - `ComposeThread`: element-bound Command service opening Leaf's comment box on this
     widget or its unique projected `datum`.
   - `ThreadAction`: Command service for all five log mutations (`start`, `reply`, `edit`,
     `resolve`, `react`), returning `"admitted" | "refused" | "unrecorded"`.
   - `ThreadCards`: declarative child component seating Leaf's inline thread cards and
     comment box inside a widget's view for this widget or its `datum`, rescuing active
     editors synchronously on unmount.
   - `PrimaryReader`: declarative streaming Mount registering this widget as the page's
     primary conversation reader, emitting `Open` requests and held `Threads` readings.
   - `ThreadPart`: declarative Mount seating a `"thread"`, `"message"`, or `"reply"` part
     inside a `PrimaryReader`.

   Leaf's margin stays in core. These names stay public as the package interface
   shrinks, so that another package can draw its own markers beside threads and
   questions as the margin does: here, `readThreads(get, document.body)` (each thread's
   `id`, `title`, `resolved`, `unread` and `attention.next_actor`, and `places`) and
   `OpenThread`; in widget-api.js, `readObligations(get, document.body)` (`user` and
   `places`), `placePreview` and `frameFor`; in effect-widget.js, `Navigate` to an
   obligation. Leaf adds no name that only a fuller margin would need, such as a
   thread's words as live Ranges or a key that puts a package widget on every page,
   until someone builds a package that draws a fuller margin. */
import {
  Component,
  Effect,
  Html,
  Mount,
  Queue,
  Renderer,
  Schema,

  Stream,
} from "/vendor/effect-ui.js";

import { drawingWidget } from "./base/widget-roots.js";
import { whileConnected } from "./dom/arrivals.js";
import { ComposeThread, OpenThread, ThreadAction } from "./host/leaf-services.js";
import {
  ThreadActions,


} from "./host/app-services.js";
import { getService } from "./base/document-context.js";
import { byRenderedOrder } from "./lib/shadow-tree.js";




export { ComposeThread, OpenThread, ThreadAction };






/** The page's threads, or those whose resolved anchor stands in `region`, read through
 *  `get`. A region's follow the threads' placement and the page as it is presented.
 *  `composing`, `commentable`, `places` and `outdated` are lazy getters that read
 *  through the same `get` as they are read, so a widget's `inputs` follows only what it
 *  reads of them there, and moving the comment box does not invalidate thread-only
 *  readers. */


export function readThreads(
  get          ,
  region               ,
)                                            {
  const threads = getService(ThreadActions);
  return region === undefined
    ? threads.readThreads(get)
    : threads.readThreads(get, region);
}

// Internal Mount backing `ThreadCards`.
const ThreadSeat = Mount.make(
  "ThreadSeat",
  {
    args: {
      datum: Schema.optional(Schema.String),
      hold: Schema.optional(Schema.String),
    },
  },
  (outlet         , args, changes) =>
    Effect.gen(function* () {
      const owner = drawingWidget(outlet);
      if (!owner) return Component.noop;
      const threads = getService(ThreadActions, owner.ownerDocument);
      const seat = yield* Effect.acquireRelease(
        Effect.sync(() =>
          threads.registerThreadSeat(owner, {
            outlet,
            datum: args.datum ?? null,
            hold: args.hold ?? null,
          }),
        ),
        (handle) => Effect.sync(() => handle.unregister()),
      );
      yield* Stream.runForEach(Stream.drop(changes, 1), (next) =>
        Effect.sync(() => {
          seat.update({
            datum: next.datum ?? null,
            hold: next.hold ?? null,
          });
        }),
      );
      return Component.noop;
    }),
);

/** Declarative child component seating Leaf's inline thread cards and comment box inside
 *  a widget's view: `ThreadCards(h, { key, props: { datum?, hold?, class? } })`. */
export const ThreadCards = Html.component({
  name: "leaf/ThreadCards",
  props: Schema.Struct({
    datum: Schema.optional(Schema.String),
    hold: Schema.optional(Schema.String),
    class: Schema.optional(Schema.String),
  }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    let el = h.div.onMount(
      ThreadSeat({
        ...(h.props.datum !== undefined && { datum: h.props.datum }),
        ...(h.props.hold !== undefined && { hold: h.props.hold }),
      }),
    );
    if (h.props.class) el = el.class(h.props.class);
    return el;
  },
});













// Mounted `ThreadPart` outlets per widget host, shared with `PrimaryReader` regardless of
// whether the reader or its part children mount first.
const primaryHosts = new WeakMap                           ();
const primaryHostFor = (owner         )                   => {
  let state = primaryHosts.get(owner);
  if (!state) {
    state = { parts: new Set(), scheduleUpdate: null };
    primaryHosts.set(owner, state);
  }
  return state;
};

/** Seat one conversation part inside a widget's `PrimaryReader`:
 *  `h.div.onMount(ThreadPart({ kind: "thread" | "message" | "reply", thread, message? }))`.
 *  `message` is required when `kind` is `"message"` and names the turn's `key`. */
export const ThreadPart = Mount.make(
  "ThreadPart",
  {
    args: {
      kind: Schema.Literals(["thread", "message", "reply"]),
      thread: Schema.String,
      message: Schema.optional(Schema.String),
    },
  },
  (node         , args, changes) =>
    Effect.suspend(() => {
      const owner = drawingWidget(node);
      if (!owner) return Effect.succeed(Component.noop);
      const state = primaryHostFor(owner);
      const entry            = {
        node,
        kind: args.kind,
        thread: args.thread,
        message: args.message ?? null,
      };
      state.parts.add(entry);
      state.scheduleUpdate?.();
      return Stream.runForEach(Stream.drop(changes, 1), (next) =>
        Effect.sync(() => {
          const message = next.message ?? null;
          if (
            entry.kind === next.kind &&
            entry.thread === next.thread &&
            entry.message === message
          )
            return;
          entry.kind = next.kind;
          entry.thread = next.thread;
          entry.message = message;
          state.scheduleUpdate?.();
        }),
      ).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            state.parts.delete(entry);
            state.scheduleUpdate?.();
          }),
        ),
        Effect.as(Component.noop),
      );
    }),
);
















const sameCollection = (previous                          , next                   ) =>
  previous !== null &&
  previous.phase === next.phase &&
  previous.threads.length === next.threads.length &&
  previous.threads.every((thread, index) => thread === next.threads[index]);

const PrimaryReaderMount = Mount.makeStream(
  "PrimaryReader",
  {
    args: {
      ready: Schema.Number,
      release: Schema.optional(Schema.Number),
    },
  },
  (
    node         ,
    args


     ,
    changes


      ,
  )                                                  =>
    Stream.callback((queue) =>
      Effect.gen(function* () {
        const owner = drawingWidget(node);
        if (!owner) return;
        const threads = getService(ThreadActions, owner.ownerDocument);
        const hostState = primaryHostFor(owner);
        let presentation                                      ;
        let inRender = false;
        let revealing = 0;
        let partsDirtyDuringReveal = false;
        let updateQueued = false;
        let pendingRelease = false;
        let emittedCollection                           = null;
        let lastRelease = args.release;
        let latestReady = args.ready;
        let nextToken = 0;
        const commitWaiters = new Set                                        ();

        const settleReadyWaiters = () => {
          for (const waiter of commitWaiters) {
            if (waiter.token <= latestReady) waiter.resolve();
          }
        };

        // Run after the flush commits and starts newly drawn child `ThreadPart` Mounts.
        yield* Renderer.onFlush({ after: settleReadyWaiters });

        const awaitCommit = (token        , signal              )                => {
          if (signal?.aborted || latestReady >= token) return Promise.resolve();
          return new Promise((resolve) => {
            let settled = false;
            const done = () => {
              if (settled) return;
              settled = true;
              commitWaiters.delete(waiter);
              signal?.removeEventListener("abort", done);
              resolve();
            };
            const waiter = { token, resolve: done };
            commitWaiters.add(waiter);
            signal?.addEventListener("abort", done, { once: true });
          });
        };

        const scheduleUpdate = ({ release = false } = {}) => {
          if (release) pendingRelease = true;
          if (revealing > 0 && !release) {
            partsDirtyDuringReveal = true;
            return;
          }
          if (inRender || updateQueued || !presentation) return;
          updateQueued = true;
          queueMicrotask(() => {
            updateQueued = false;
            if (inRender || (revealing > 0 && !pendingRelease) || !presentation) return;
            const releaseNow = pendingRelease;
            pendingRelease = false;
            void presentation.update(releaseNow ? { release: true } : undefined);
          });
        };
        hostState.scheduleUpdate = scheduleUpdate;
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            if (hostState.scheduleUpdate === scheduleUpdate)
              hostState.scheduleUpdate = null;
            for (const waiter of [...commitWaiters]) waiter.resolve();
            commitWaiters.clear();
          }),
        );

        const spec = {
          reveal(
            key        ,
            request




             ,
          ) {
            if (request.page) return false;
            revealing += 1;
            const token = ++nextToken;
            Queue.offerUnsafe(queue, {
              _tag: "Open",
              token,
              thread: key,
              part: request.part,
              message: request.message,
            });
            return awaitCommit(token, request.signal).finally(() => {
              revealing -= 1;
              if (revealing === 0 && partsDirtyDuringReveal) {
                partsDirtyDuringReveal = false;
                if (request.signal.aborted) scheduleUpdate();
              }
            });
          },
          async render(
            collection                   ,
            parts




             ,
          ) {
            if (parts.signal.aborted) return;
            inRender = true;
            try {
              if (!sameCollection(emittedCollection, collection)) {
                emittedCollection = collection;
                const token = ++nextToken;
                Queue.offerUnsafe(queue, {
                  _tag: "Threads",
                  token,
                  phase: collection.phase,
                  threads: collection.threads,
                });
                await awaitCommit(token, parts.signal);
              }
              if (parts.signal.aborted) return;
              const byKey = new Map(
                collection.threads.map((thread) => [thread.key, thread]),
              );
              const ordered = byRenderedOrder(
                [...hostState.parts].filter((entry) => entry.node.isConnected),
                (entry) => entry.node,
              );
              const wholeThreads = new Set        ();
              const fragmentThreads = new Set        ();
              const claimedMessages = new Map                     ();
              const claimedReplies = new Set        ();
              for (const entry of ordered) {
                const thread = byKey.get(entry.thread);
                if (!thread) continue;
                if (entry.kind === "thread") {
                  if (
                    wholeThreads.has(entry.thread) ||
                    fragmentThreads.has(entry.thread)
                  )
                    continue;
                  wholeThreads.add(entry.thread);
                  parts.thread(entry.thread, entry.node);
                } else if (entry.kind === "message") {
                  if (
                    entry.message === null ||
                    wholeThreads.has(entry.thread) ||
                    !thread.turns.some((turn) => turn.key === entry.message)
                  )
                    continue;
                  let messages = claimedMessages.get(entry.thread);
                  if (messages?.has(entry.message)) continue;
                  if (!messages) {
                    messages = new Set();
                    claimedMessages.set(entry.thread, messages);
                  }
                  messages.add(entry.message);
                  fragmentThreads.add(entry.thread);
                  parts.message(entry.thread, entry.message, entry.node);
                } else {
                  if (
                    wholeThreads.has(entry.thread) ||
                    claimedReplies.has(entry.thread)
                  )
                    continue;
                  claimedReplies.add(entry.thread);
                  fragmentThreads.add(entry.thread);
                  parts.reply(entry.thread, entry.node);
                }
              }
            } finally {
              inRender = false;
            }
          },
        };

        // Own `whileConnected` so a replaced primary reader releases in the connection
        // batch before the new one registers, and retiring the Mount stops the watch.
        yield* Effect.acquireRelease(
          Effect.sync(() =>
            whileConnected(owner, () => {
              emittedCollection = null;
              const registration = threads.registerThreadPresentation(owner, spec);
              presentation = registration;
              return () => {
                presentation = undefined;
                registration.unregister();
              };
            }),
          ),
          (stop) => Effect.sync(stop),
        );

        yield* Stream.runForEach(Stream.drop(changes, 1), ({ release, ready }) =>
          Effect.sync(() => {
            if (ready > latestReady) latestReady = ready;
            if (release !== lastRelease) {
              lastRelease = release;
              scheduleUpdate({ release: true });
            }
          }),
        );
      }),
    ),
);

/** Register this widget as the page's primary conversation reader:
 *  `h.section.onMount(PrimaryReader({ release: model.layout, ready: model.token }).pipe(Mount.map(...)))`.
 *  Emits `Open` when Leaf asks to reveal a thread and `Threads` when the held collection
 *  updates. Echoing `token` in `ready` acknowledges the exact committed layout (even
 *  across deferred view transitions or empty/unchanged layouts). Advancing `release`
 *  explicitly releases held thread news. */
export const PrimaryReader = PrimaryReaderMount;
