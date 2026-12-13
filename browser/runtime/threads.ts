/* The Thread widget API: reading conversations, acting on them, and seating Leaf's own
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
   - `ThreadCards`: an outlet in a widget's view, which offers it for the threads about the
     widget or its `datum` and the comment box written on them, and draws them.
   - `PrimaryReader`: declarative streaming Mount registering this widget as the page's
     primary conversation reader, emitting `Open` requests and held `Threads` readings.
   - `ThreadPart`: an outlet in the widget's view for a `"thread"`, `"message"`, or
     `"reply"` part its `PrimaryReader` draws.

   Leaf's margin stays in core. These names stay public as the package interface
   shrinks, so that another package can draw its own markers beside threads and
   questions as the margin does: here, `readThreads(get, document.body)` (each thread's
   `id`, `title`, `resolved`, `unread` and `attention.next_actor`, and `places`) and
   `OpenThread`; in widget-api.js, `readObligations(get, document.body)` (`user` and
   `places`) and `frameFor`; in effect-widget.js, `Navigate` to an
   obligation. Leaf adds no name that only a fuller margin would need, such as a
   thread's words as live Ranges or a key that puts a package widget on every page,
   until someone builds a package that draws a fuller margin. */
import {
  AtomRegistry,
  Component,
  Effect,
  Html,
  Layer,
  Mount,
  Queue,
  Renderer,
  Schema,
  type Scope,
  Stream,
} from "/vendor/effect-ui.js";
import type { AtomRead } from "./base/state-atom.js";
import { drawingWidget } from "./base/widget-roots.js";
import { whileConnected } from "./dom/arrivals.js";
import { ComposeThread, OpenThread, ThreadAction } from "./host/leaf-services.js";
import {
  ThreadActions,
  type PageThreadsReading,
  type RegionThreadsReading,
} from "./records/thread/actions.js";
import { getService } from "./base/document-context.js";
import { OutletReport, partsOf, ThreadOutlets } from "./records/thread/outlets.js";
import { OutletSeat, SeatThreads } from "./records/thread/inline.js";
import { ThreadCard } from "./records/thread/card.js";
import { contents } from "./lib/effect-helpers.js";
import { documentRuntime } from "./base/effect-runtime.js";
import type { ThreadRegion } from "./records/thread/placement.js";
import type { PrimaryCollection } from "./records/thread/primary-reader.js";
import type { ThreadPresentationHandle } from "./records/thread/presentation.js";

export { ComposeThread, OpenThread, ThreadAction };
export type {
  ActiveComposition,
  PageThreadsReading,
  RegionThreadsReading,
} from "./records/thread/actions.js";

/** The page's threads, or those whose resolved anchor stands in `region`, read through
 *  `get`. A region's follow the threads, their placement and the page's Source.
 *  `composing`, `commentable`, `places` and `outdated` are lazy getters that read
 *  through the same `get` as they are read, so a widget's `inputs` follows only what it
 *  reads of them there, and moving the comment box does not invalidate thread-only
 *  readers. */
export function readThreads(get: AtomRead): PageThreadsReading;
export function readThreads(get: AtomRead, region: ThreadRegion): RegionThreadsReading;
export function readThreads(
  get: AtomRead,
  region?: ThreadRegion,
): PageThreadsReading | RegionThreadsReading {
  const threads = getService(ThreadActions);
  return region === undefined
    ? threads.readThreads(get)
    : threads.readThreads(get, region);
}

const NO_THREADS: readonly never[] = Object.freeze([]);

/** An outlet in a widget's view where Leaf draws the threads about the widget, or about
 *  its `datum`, and the comment box being written on it:
 *  `ThreadCards(h, { key, props: { datum?, hold?, class? } })`. Drawing it offers the
 *  outlet (records/thread/outlets.js), so a widget draws one where it shows a datum's
 *  threads now, and one for each datum. `hold` labels the second send a comment box
 *  standing in it offers, which holds the widget while the thread is open. It draws
 *  the threads seated in it (records/thread/inline.js, `SeatThreads`), then the row the
 *  comment box stands in. */
const ThreadCardsNoDeps = Html.component({
  name: "leaf/ThreadCards",
  props: Schema.Struct({
    datum: Schema.optional(Schema.String),
    hold: Schema.optional(Schema.String),
    class: Schema.optional(Schema.String),
  }),
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    outlets: {
      provider: ThreadOutlets,
      optional: true,
      report: (_model, { datum, hold }, id) => ({
        outlet: id("outlet"),
        datum: datum ?? null,
        hold: hold ?? null,
      }),
    },
    seats: { provider: OutletSeat, select: (_model, { datum }) => datum ?? "" },
  },
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const id = h.id("outlet");
    const seat = h.reads.seats.get(id);
    return contents(h, [
      SeatThreads(h, {
        key: "outlet",
        props: {
          outlet: id,
          class: h.props.class,
          threads: seat?.threads ?? NO_THREADS,
          editing: seat?.editing ?? NO_THREADS,
        },
      }),
    ]);
  },
});
// The document's registry, which the root already provides, so the outlet asks a widget
// drawing it for nothing. Only the registry: the document runtime's async Scheduler
// would carry the cards' Mounts and messages into later tasks, past the frame their
// reading draws in, where the root runs them on its own (readings/effect-root.ts).
export const ThreadCards = Component.provide(
  ThreadCardsNoDeps,
  Layer.succeed(AtomRegistry.AtomRegistry, documentRuntime.registry),
);

/** An outlet in a primary reader's view where Leaf draws one part of a thread:
 *  `ThreadPart(h, { key, props: { kind: "thread" | "message" | "reply", thread,
 *  message?, class? } })`. A whole thread (`"thread"`) is the thread's card, drawn here as
 *  every surface draws one (records/thread/card.js); a message or a reply is drawn by
 *  the reader, which drawing the outlet offers it (records/thread/outlets.js), so a
 *  reader draws one where it shows the part now. `message` names the turn's `key` where
 *  `kind` is `"message"`. */
const ThreadPartNoDeps = Html.component({
  name: "leaf/ThreadPart",
  props: Schema.Struct({
    kind: Schema.Literals(["thread", "message", "reply"]),
    thread: Schema.String,
    message: Schema.optional(Schema.String),
    class: Schema.optional(Schema.String),
  }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const { kind, thread, message } = h.props;
    const outlet = h.id("outlet");
    if (kind === "thread")
      return h.div
        .key("outlet")
        .attr("class", h.props.class)
        .children(
          ThreadCard(h, {
            key: thread,
            props: { thread, surface: "reader", folded: false },
          }),
        );
    return contents(h, [
      h.div.key("outlet").attr("id", outlet).attr("class", h.props.class),
      OutletReport(h, {
        key: "report",
        props: { outlet, part: kind, thread, message: message ?? null },
      }),
    ]);
  },
});
export const ThreadPart = Component.provide(
  ThreadPartNoDeps,
  Layer.succeed(AtomRegistry.AtomRegistry, documentRuntime.registry),
);

export type PrimaryEvent =
  | {
      readonly _tag: "Open";
      readonly token: number;
      readonly thread: string;
      readonly part: "thread" | "message" | "reply" | null;
      readonly message: string | null;
    }
  | {
      readonly _tag: "Threads";
      readonly token: number;
      readonly phase: PrimaryCollection["phase"];
      readonly threads: PrimaryCollection["threads"];
    };

const sameCollection = (previous: PrimaryCollection | null, next: PrimaryCollection) =>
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
    node: Element,
    args: {
      readonly ready: number;
      readonly release?: number | undefined;
    },
    changes: Stream.Stream<{
      readonly ready: number;
      readonly release?: number | undefined;
    }>,
  ): Stream.Stream<PrimaryEvent, never, Scope.Scope> =>
    Stream.callback((queue) =>
      Effect.gen(function* () {
        const owner = drawingWidget(node);
        if (!owner) return;
        const threads = getService(ThreadActions, owner.ownerDocument);
        let presentation: ThreadPresentationHandle | undefined;
        let emittedCollection: PrimaryCollection | null = null;
        let lastRelease = args.release;
        let latestReady = args.ready;
        let nextToken = 0;
        const commitWaiters = new Set<{ token: number; resolve: () => void }>();

        const settleReadyWaiters = () => {
          for (const waiter of commitWaiters) {
            if (waiter.token <= latestReady) waiter.resolve();
          }
        };

        // Run after the flush commits and starts newly drawn child `ThreadPart`s.
        yield* Renderer.onFlush({ after: settleReadyWaiters });

        const awaitCommit = (token: number, signal?: AbortSignal): Promise<void> => {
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
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            for (const waiter of [...commitWaiters]) waiter.resolve();
            commitWaiters.clear();
          }),
        );

        const spec = {
          // The parts the widget's view draws (`ThreadPart`), which its seat holds under
          // its id (records/thread/outlets.js).
          parts: (get: AtomRead) => partsOf(get, owner.id),
          reveal(
            key: string,
            request: {
              part: "thread" | "message" | "reply" | null;
              message: string | null;
              page: boolean;
              signal: AbortSignal;
            },
          ) {
            if (request.page) return false;
            const token = ++nextToken;
            Queue.offerUnsafe(queue, {
              _tag: "Open",
              token,
              thread: key,
              part: request.part,
              message: request.message,
            });
            return awaitCommit(token, request.signal);
          },
          // The threads the reader holds, which the widget's view draws parts of.
          held(collection: PrimaryCollection) {
            if (sameCollection(emittedCollection, collection)) return;
            emittedCollection = collection;
            Queue.offerUnsafe(queue, {
              _tag: "Threads",
              token: ++nextToken,
              phase: collection.phase,
              threads: collection.threads,
            });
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
              void presentation?.update({ release: true });
            }
          }),
        );
      }),
    ),
);

/** Register this widget as the page's primary conversation reader:
 *  `h.section.onMount(PrimaryReader({ release: model.layout, ready: model.token }).pipe(Mount.map(...)))`.
 *  Emits `Open` when Leaf asks to reveal a thread and `Threads` when the held collection
 *  updates; Leaf draws each part in the `ThreadPart` the widget's view draws for it.
 *  Echoing `token` in `ready` acknowledges the exact committed layout (even across
 *  deferred view transitions or empty/unchanged layouts). Advancing `release` explicitly
 *  releases held thread news. */
export const PrimaryReader = PrimaryReaderMount;
