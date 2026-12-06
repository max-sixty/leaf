/* The Thread widget API: reading conversations, acting on them, and seating Leaf's own
   thread UI inside a widget, all in one portable-safe module (`/runtime/threads.js`).

   This module loads in any document (portable-api.js), so a portable widget such as
   `lf-diff` runs on a plain HTML page without Leaf: reads return an empty offline
   reading, Commands return `"unrecorded"` or no-op, and Mounts no-op cleanly.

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
   - `ThreadSeat`: declarative Mount seating Leaf's inline thread cards and comment box
     inside an empty element for this widget or its `datum`, rescuing active editors
     synchronously on unmount.
   - `PrimaryReader`: declarative streaming Mount registering this widget as the page's
     primary conversation reader, emitting `Open` requests and held `Threads` readings.
   - `ThreadPart`: declarative Mount seating a `"thread"`, `"message"`, or `"reply"` part
     inside a `PrimaryReader`. */
import {
  Component,
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  type Scope,
  Stream,
} from "/vendor/effect-ui.js";
import type { AtomRead } from "./base/state-atom.js";
import { drawingWidget } from "./base/widget-roots.js";
import { whileConnected } from "./dom/arrivals.js";
import { ComposeThread, OpenThread, ThreadAction } from "./host/leaf-services.js";
import {
  mounted,
  type PageThreadsReading,
  type RegionThreadsReading,
} from "./host/mounted.js";
import { byRenderedOrder } from "./lib/shadow-tree.js";
import type { ThreadRegion } from "./records/thread/placement.js";
import type { PrimaryCollection } from "./records/thread/primary-reader.js";
import type { ThreadPresentationHandle } from "./records/thread/presentation.js";

export { ComposeThread, OpenThread, ThreadAction };
export type {
  ActiveComposition,
  PageThreadsReading,
  RegionThreadsReading,
} from "./host/mounted.js";

const EMPTY_THREADS: PageThreadsReading["threads"] = Object.freeze([]);

const OFFLINE_PAGE: PageThreadsReading = Object.freeze({
  phase: "offline" as const,
  threads: EMPTY_THREADS,
  composing: null,
  commentable: false,
});

const OFFLINE_REGION: RegionThreadsReading = Object.freeze({
  phase: "offline" as const,
  threads: EMPTY_THREADS,
  get places(): ReadonlyMap<string, Element> {
    return new Map();
  },
  get outdated(): ReadonlySet<string> {
    return new Set();
  },
  composing: null,
  commentable: false,
});

/** The page's threads, or those whose resolved anchor stands in `region`, read through
 *  `get`. A region's follow the threads' placement and the page as it is presented.
 *  `composing`, `commentable`, `places` and `outdated` are lazy getters that read
 *  through the same `get` as they are read, so a widget's `inputs` follows only what it
 *  reads of them there, and moving the comment box does not invalidate thread-only
 *  readers. Off a Leaf page, returns an empty offline reading. */
export function readThreads(get: AtomRead): PageThreadsReading;
export function readThreads(get: AtomRead, region: ThreadRegion): RegionThreadsReading;
export function readThreads(
  get: AtomRead,
  region?: ThreadRegion,
): PageThreadsReading | RegionThreadsReading {
  const application = mounted();
  if (!application) return region === undefined ? OFFLINE_PAGE : OFFLINE_REGION;
  return region === undefined
    ? application.readThreads(get)
    : application.readThreads(get, region);
}

/** Seat Leaf's inline threads and comment box inside an empty element drawn by a widget:
 *  `h.div.onMount(ThreadSeat({ datum?, hold? }))`. Legacy Mount kept until Phase 3
 *  finishes moving widgets onto `ThreadCards`. */
export const ThreadSeat = Mount.make(
  "ThreadSeat",
  {
    args: {
      datum: Schema.optional(Schema.String),
      hold: Schema.optional(Schema.String),
    },
  },
  (outlet: Element, args, changes) =>
    Effect.gen(function* () {
      const owner = drawingWidget(outlet);
      const application = mounted();
      if (!owner || !application) return Component.noop;
      const seat = yield* Effect.acquireRelease(
        Effect.sync(() =>
          application.registerThreadSeat(owner, {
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
    else el = el.style({ display: "contents" });
    return el;
  },
});

type PartKind = "thread" | "message" | "reply";
type PartEntry = {
  node: Element;
  kind: PartKind;
  thread: string;
  message: string | null;
};
type PrimaryHostState = {
  parts: Set<PartEntry>;
  scheduleUpdate: (() => void) | null;
};

// Mounted `ThreadPart` outlets per widget host, shared with `PrimaryReader` regardless of
// whether the reader or its part children mount first.
const primaryHosts = new WeakMap<Element, PrimaryHostState>();
const primaryHostFor = (owner: Element): PrimaryHostState => {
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
  (node: Element, args, changes) =>
    Effect.suspend(() => {
      const owner = drawingWidget(node);
      if (!owner) return Effect.succeed(Component.noop);
      const state = primaryHostFor(owner);
      const entry: PartEntry = {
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
        const application = mounted();
        if (!owner || !application) return;
        const hostState = primaryHostFor(owner);
        let presentation: ThreadPresentationHandle | undefined;
        let inRender = false;
        let revealing = 0;
        let partsDirtyDuringReveal = false;
        let updateQueued = false;
        let pendingRelease = false;
        let emittedCollection: PrimaryCollection | null = null;
        let lastRelease = args.release;
        let latestReady = args.ready;
        let nextToken = 0;
        const commitWaiters = new Set<{ token: number; resolve: () => void }>();

        const settleReadyWaiters = () => {
          const matched: Array<{ token: number; resolve: () => void }> = [];
          for (const waiter of commitWaiters) {
            if (waiter.token <= latestReady) {
              commitWaiters.delete(waiter);
              matched.push(waiter);
            }
          }
          if (!matched.length) return;
          // Effect UI delivers a parent Mount's `changes` inline during patch before child
          // `ThreadPart` mounts settle; resolve after this commit's microtask.
          queueMicrotask(() => {
            for (const waiter of matched) waiter.resolve();
          });
        };

        const awaitCommit = (token: number, signal?: AbortSignal): Promise<void> => {
          if (signal?.aborted) return Promise.resolve();
          if (latestReady >= token)
            return new Promise((resolve) => queueMicrotask(resolve));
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
            key: string,
            request: {
              part: "thread" | "message" | "reply" | null;
              message: string | null;
              page: boolean;
              signal: AbortSignal;
            },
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
            collection: PrimaryCollection,
            parts: {
              signal: AbortSignal;
              thread: (key: string, outlet: Element) => void;
              message: (key: string, message: string, outlet: Element) => void;
              reply: (key: string, outlet: Element) => void;
            },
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
              const wholeThreads = new Set<string>();
              const fragmentThreads = new Set<string>();
              const claimedMessages = new Map<string, Set<string>>();
              const claimedReplies = new Set<string>();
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
              const registration = application.registerThreadPresentation(owner, spec);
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
            if (ready > latestReady) {
              latestReady = ready;
              settleReadyWaiters();
            }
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
