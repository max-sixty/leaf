/* The Thread widget API: reading conversations, acting on them, and seating Leaf's own
   thread UI inside a widget, all in one portable-safe module (`/runtime/threads.js`).

   This module loads in any document (portable-api.js), so a portable widget such as
   `lf-diff` runs on a plain HTML page without Leaf: reads return an empty offline
   reading, Commands return `"unrecorded"` or no-op, and Mounts no-op cleanly.

   - `readThreads(scope?)`: reactive signal reader of the page's (or `scope`'s) threads,
     with lazy `composing` (active open comment editor + whether it is seated inline) and
     `commentable` readings so thread-only widgets are not invalidated as the comment box
     moves.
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
  Mount,
  Queue,
  Schema,
  type Scope,
  Stream,
} from "/vendor/effect-ui.js";
import { whileConnected } from "./dom/arrivals.js";
import { drawerOf } from "./effect-widget.js";
import { ComposeThread, OpenThread, ThreadAction } from "./host/leaf-services.js";
import {
  mounted,
  type PageThreadsReading,
  type RegionThreadsReading,
} from "./host/mounted.js";
import { byRenderedOrder } from "./lib/shadow-tree.js";
import type { PrimaryCollection } from "./records/thread/primary-reader.js";
import type { ThreadPresentationHandle } from "./records/thread/presentation.js";

export { ComposeThread, OpenThread, ThreadAction };
export type {
  ActiveComposition,
  PageThreadsReading,
  RegionThreadsReading,
} from "./host/mounted.js";

const EMPTY_THREADS: PageThreadsReading["threads"] = Object.freeze([]);
const EMPTY_PLACES: ReadonlyMap<string, Element> = new Map();
const EMPTY_OUTDATED: ReadonlySet<string> = new Set();

const OFFLINE_PAGE: PageThreadsReading = Object.freeze({
  phase: "offline" as const,
  threads: EMPTY_THREADS,
  composing: null,
  commentable: false,
});

const OFFLINE_REGION: RegionThreadsReading = Object.freeze({
  phase: "offline" as const,
  threads: EMPTY_THREADS,
  places: EMPTY_PLACES,
  outdated: EMPTY_OUTDATED,
  composing: null,
  commentable: false,
});

/** Reactive reading of the page's threads, or of those whose resolved anchor stands in
 *  `region`. `composing` and `commentable` are lazy getters so moving the comment box
 *  does not invalidate thread-only readers. Off a Leaf page, returns an empty offline
 *  reading. */
export function readThreads(): PageThreadsReading;
export function readThreads(region: Node): RegionThreadsReading;
export function readThreads(
  region?: Node,
): PageThreadsReading | RegionThreadsReading {
  const application = mounted();
  if (!application) return region === undefined ? OFFLINE_PAGE : OFFLINE_REGION;
  return region === undefined
    ? application.readThreads()
    : application.readThreads(region);
}

/** Seat Leaf's inline threads and comment box inside an empty element drawn by a widget:
 *  `h.div.onMount(ThreadSeat({ datum?, hold? }))`. Omit `datum` to seat threads about the
 *  widget itself; pass `datum` to seat threads about that projected datum. `hold` names
 *  the second send label that holds the widget while its thread is open. Unmounting
 *  synchronously rescues any active composer or reply editor before DOM removal. */
export const ThreadSeat = Mount.make(
  "ThreadSeat",
  {
    args: {
      datum: Schema.optional(Schema.String),
      hold: Schema.optional(Schema.String),
    },
  },
  (outlet: Element, args, changes) =>
    Effect.suspend(() => {
      const owner = drawerOf(outlet);
      const application = mounted();
      if (!owner || !application) return Effect.succeed(Component.noop);
      const seat = application.registerThreadSeat(owner, {
        outlet,
        datum: args.datum ?? null,
        hold: args.hold ?? null,
      });
      return Stream.runForEach(Stream.drop(changes, 1), (next) =>
        Effect.sync(() => {
          seat.update({
            datum: next.datum ?? null,
            hold: next.hold ?? null,
          });
        }),
      ).pipe(
        Effect.ensuring(Effect.sync(() => seat.unregister())),
        Effect.as(Component.noop),
      );
    }),
);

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
      const owner = drawerOf(node);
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
      readonly thread: string;
      readonly part: "thread" | "message" | "reply" | null;
      readonly message: string | null;
    }
  | {
      readonly _tag: "Threads";
      readonly phase: PrimaryCollection["phase"];
      readonly threads: PrimaryCollection["threads"];
    };

// Wait past the microtask that delivers a queued Mount stream message and the microtask
// that runs Effect UI's flush (mounting/updating/detaching any `ThreadPart` children).
const waitForEffectCommit = (signal?: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", finish);
      resolve();
    };
    signal?.addEventListener("abort", finish, { once: true });
    queueMicrotask(() => {
      if (settled) return;
      queueMicrotask(finish);
    });
  });

const collectionSignature = (collection: PrimaryCollection) =>
  JSON.stringify([
    collection.phase,
    collection.threads.map((thread) => [
      thread.key,
      thread.resolved ?? null,
      thread.turns.map((turn) => turn.key),
    ]),
  ]);

const PrimaryReaderMount = Mount.makeStream(
  "PrimaryReader",
  { args: { release: Schema.optional(Schema.Number) } },
  (
    node: Element,
    args: { readonly release?: number | undefined },
    changes: Stream.Stream<{ readonly release?: number | undefined }>,
  ): Stream.Stream<PrimaryEvent, never, Scope.Scope> =>
    Stream.callback((queue) =>
      Effect.gen(function* () {
        const owner = drawerOf(node);
        const application = mounted();
        if (!owner || !application) return;
        const hostState = primaryHostFor(owner);
        let presentation: ThreadPresentationHandle | undefined;
        let inRender = false;
        let updateQueued = false;
        let emittedSignature: string | null = null;
        let lastRelease = args.release;

        const scheduleUpdate = () => {
          if (inRender || updateQueued || !presentation) return;
          updateQueued = true;
          queueMicrotask(() => {
            updateQueued = false;
            if (!inRender && presentation) void presentation.update();
          });
        };
        hostState.scheduleUpdate = scheduleUpdate;
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            if (hostState.scheduleUpdate === scheduleUpdate)
              hostState.scheduleUpdate = null;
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
            Queue.offerUnsafe(queue, {
              _tag: "Open",
              thread: key,
              part: request.part,
              message: request.message,
            });
            return waitForEffectCommit(request.signal);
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
              const signature = collectionSignature(collection);
              if (signature !== emittedSignature) {
                emittedSignature = signature;
                Queue.offerUnsafe(queue, {
                  _tag: "Threads",
                  phase: collection.phase,
                  threads: collection.threads,
                });
                await waitForEffectCommit(parts.signal);
              }
              if (parts.signal.aborted) return;
              const byKey = new Map(
                collection.threads.map((thread) => [thread.key, thread]),
              );
              const ordered = byRenderedOrder(
                [...hostState.parts].filter((entry) => entry.node.isConnected),
                (entry) => entry.node,
              );
              const claimed = new Set<string>();
              const wholeThreads = new Set<string>();
              for (const entry of ordered) {
                const thread = byKey.get(entry.thread);
                if (!thread) continue;
                if (entry.kind === "thread") {
                  if (wholeThreads.has(entry.thread)) continue;
                  // Skip if any fragment of this thread was already nominated.
                  if ([...claimed].some((id) => id.startsWith(`${entry.thread}:`)))
                    continue;
                  wholeThreads.add(entry.thread);
                  claimed.add(`${entry.thread}:thread`);
                  parts.thread(entry.thread, entry.node);
                } else if (entry.kind === "message") {
                  if (
                    entry.message === null ||
                    wholeThreads.has(entry.thread) ||
                    !thread.turns.some((turn) => turn.key === entry.message)
                  )
                    continue;
                  const id = `${entry.thread}:message:${entry.message}`;
                  if (claimed.has(id)) continue;
                  claimed.add(id);
                  parts.message(entry.thread, entry.message, entry.node);
                } else {
                  if (wholeThreads.has(entry.thread)) continue;
                  const id = `${entry.thread}:reply`;
                  if (claimed.has(id)) continue;
                  claimed.add(id);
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
              emittedSignature = null;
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

        yield* Stream.runForEach(Stream.drop(changes, 1), ({ release }) =>
          Effect.sync(() => {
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
 *  `h.section.onMount(PrimaryReader({ release: model.layout }).pipe(Mount.map(...)))`.
 *  Emits `Open` when Leaf asks to reveal a thread and `Threads` when the held collection
 *  updates. Advancing `release` explicitly releases held thread news. */
export const PrimaryReader = PrimaryReaderMount;
