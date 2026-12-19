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
   - `ThreadMark`: a widget's unified Comment + thread button. At rest (no standing threads
     or put-away drafts on the widget) it draws a neutral Comment press that opens Leaf's
     comment box; once a thread or put-away draft stands there it owns that target's thread
     mark (accent/user-turn color, unread/draft dot, count pill) and opens Leaf's thread
     card from that button, leaving no duplicate thread pin in the margin.
   - `PrimaryReader`: declarative streaming Mount registering this widget as the page's
     primary conversation reader, emitting `Open` requests and held `Threads` readings.
   - `ThreadPart`: an outlet in the widget's view for a `"thread"`, `"message"`, or
     `"reply"` part its `PrimaryReader` draws.

   Leaf's margin stays in core. These names stay public as the package interface
   shrinks, so that another package can draw its own markers beside threads and
   questions as the margin does: here, `readThreads(get, document.body)` (each thread's
   `id`, `title`, `resolved`, `unread` and `leading.next_actor`, and `places`) and
   `OpenThread`; in widget-api.js, `readWork(get, document.body)` (`user` and
   `places`) and `frameFor`; in effect-widget.js, `Navigate` to a
   question. Leaf adds no name that only a fuller margin would need, such as a
   thread's words as live Ranges or a key that puts a package widget on every page,
   until someone builds a package that draws a fuller margin. */
import {
  Atom,
  AtomRegistry,
  Component,
  Effect,
  Html,
  Layer,
  Mount,
  Queue,
  Renderer,
  Scheduler,
  Schema,
  type Scope,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { invalidate, invalidation, type AtomRead } from "./base/state-atom.js";
import { countedKind, KINDS } from "./base/contribution-model.js";
import { drawingWidget } from "./base/widget-roots.js";
import { whileConnected } from "./dom/arrivals.js";
import {
  ComposeThread,
  OpenThread,
  PressMark,
  ThreadAction,
} from "./host/leaf-services.js";
import {
  ThreadActions,
  type PageThreadsReading,
  type RegionThreadsReading,
} from "./records/thread/actions.js";
import { getService } from "./base/document-context.js";
import {
  openMarkOutletAtom,
  OutletReport,
  partsOf,
  RegisterMark,
  THREAD_CARD,
  ThreadOutlets,
} from "./records/thread/outlets.js";
import { OutletSeat, SeatThreads } from "./records/thread/inline.js";
import {
  AnchoredCommentBox,
  CommentSeat,
} from "./annotations/composing/anchored-comment-box.js";
import { annotationInventory } from "./features/annotation-inventory.js";
import {
  awaitingUser,
  hasDrafts,
  markedOutletOf,
  spokenContext,
  unreadIn,
  unreadOnUser,
  type ThreadChoice,
} from "./features/margin-model.js";
import { actionPress } from "./lib/controls.js";
import { contents } from "./lib/effect-helpers.js";
import { documentRuntime, reportFault, syncScheduler } from "./base/effect-runtime.js";
import { sameFields } from "./base/snapshot.js";
import { progressFace } from "./records/thread/workflow.js";
import { asksToPlaceAgain } from "./records/thread/anchor-placement.js";
import { holdUserPlace } from "./readings/user-place.js";
import { applicationState } from "./state/semantic-state.js";
import { presentationClaims } from "./host/presentation-claims.js";
import { LAYOUT } from "./lib/widget-events.js";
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
    comment: CommentSeat,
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
        // The comment box being written on the outlet's target stands in its row
        // (annotations/composing/anchored-comment-box.js).
        slots: {
          anchoredCommentBox:
            h.reads.comment === id
              ? AnchoredCommentBox(h, { key: "comment", props: { surface: "inline" } })
              : null,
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

type MarkedOutlet = Readonly<{
  threads: ThreadChoice | null;
  putAwayDraft: boolean;
  workflow: string | null;
}>;
const NO_MARKED: ReadonlyMap<string, MarkedOutlet> = new Map();
const sameMarked = (
  a: ReadonlyMap<string, MarkedOutlet>,
  b: ReadonlyMap<string, MarkedOutlet>,
) =>
  a.size === b.size &&
  [...a].every(([outlet, entry]) => {
    const other = b.get(outlet);
    return (
      other !== undefined &&
      entry.threads === other.threads &&
      entry.putAwayDraft === other.putAwayDraft &&
      entry.workflow === other.workflow
    );
  });

const markedOutletsAtom = Atom.make((get) => {
  const { entries } = get(annotationInventory.atom);
  let byOutlet: Map<
    string,
    { threads: ThreadChoice | null; putAwayDraft: boolean }
  > | null = null;
  for (const entry of entries) {
    for (const choice of entry.choices) {
      if (choice.kind !== "comment") continue;
      const outlet = markedOutletOf(choice);
      if (!outlet) continue;
      byOutlet ??= new Map();
      const held = byOutlet.get(outlet) ?? { threads: null, putAwayDraft: false };
      held.threads = choice;
      byOutlet.set(outlet, held);
    }
    for (const item of entry.items) {
      if (item.kind !== "draft" || !item.markOutlet) continue;
      byOutlet ??= new Map();
      const held = byOutlet.get(item.markOutlet) ?? {
        threads: null,
        putAwayDraft: false,
      };
      held.putAwayDraft = true;
      byOutlet.set(item.markOutlet, held);
    }
  }
  if (!byOutlet) return NO_MARKED;
  const result = new Map<string, MarkedOutlet>();
  for (const [outlet, { threads, putAwayDraft }] of byOutlet) {
    result.set(
      outlet,
      Object.freeze({
        threads,
        putAwayDraft,
        workflow: threads
          ? progressFace(annotationInventory.workflowReceipt(get, threads.items))
          : null,
      }),
    );
  }
  return result as ReadonlyMap<string, MarkedOutlet>;
}).pipe(Atom.withEquality(sameMarked), Atom.keepAlive);

const WidgetCommentable = UiAtom.family(
  Atom.family((id: string): Atom.Atom<boolean> =>
    Atom.make((get) => readThreads(get, id).commentable),
  ),
  { name: "ThreadMark.commentable" },
);
const MarkedOutlets = UiAtom.share(markedOutletsAtom, { name: "ThreadMark.marks" });
const OpenMarkOutlet = UiAtom.share(openMarkOutletAtom, { name: "ThreadMark.open" });
const MarkMessage = UiSchema.TaggedEnum({ Pressed: {} });

const ThreadMarkControl = Html.component({
  name: "leaf/ThreadMarkControl",
  props: Schema.Struct({
    widget: Schema.String,
    role: Schema.optional(Schema.Literals(["mark", "symbol"])),
    class: Schema.optional(Schema.String),
  }),
  model: Schema.Null,
  message: MarkMessage,
  reads: {
    commentable: {
      provider: WidgetCommentable,
      select: (_model, { widget }) => widget,
    },
    marks: MarkedOutlets,
    openOutlet: OpenMarkOutlet,
  },
}).make({
  init: () => null,
  update: {
    Pressed: ($) => $.run(PressMark.make()),
  },
  view: (h) => {
    if (!h.reads.commentable) return contents(h, []);
    const outlet = h.id("outlet");
    const reading = h.reads.marks.get(outlet);
    const choice = reading?.threads ?? null;
    const items = choice?.items ?? NO_THREADS;
    const count = items.length;
    const hasThreads = count > 0;
    const unread = hasThreads ? unreadIn(items) : 0;
    const draft = (hasThreads && hasDrafts(items)) || Boolean(reading?.putAwayDraft);
    const dotted = unread > 0 || draft;
    const counted = count > 1;
    const open = hasThreads && h.reads.openOutlet === outlet;
    const role = h.props.role ?? "mark";
    const classes = ["lf-thread-mark", h.props.class].filter(Boolean).join(" ");
    const name = hasThreads ? countedKind(KINDS.comment, count) : "Comment";
    const context = choice
      ? spokenContext(choice)
      : reading?.putAwayDraft
        ? "Draft"
        : null;
    const label = context ? `${name}, ${context}` : name;
    const detail = context ? [context] : undefined;
    return contents(h, [
      actionPress(
        h,
        role,
        classes,
        label,
        { key: "comment", action: "comment", name, detail },
        (press) => {
          const wired = press
            .onMount(RegisterMark({ outlet }))
            .attrs({
              "data-lf-thread-mark": outlet,
              "data-lf-has-threads": hasThreads ? "" : undefined,
              "data-lf-turn": hasThreads && awaitingUser(items) ? "user" : undefined,
              "data-lf-agent-workflow":
                hasThreads && reading?.workflow ? reading.workflow : undefined,
              "aria-controls": hasThreads ? THREAD_CARD : undefined,
              "aria-expanded": hasThreads ? (open ? "true" : "false") : undefined,
            })
            .on("click", MarkMessage.Pressed());
          return dotted || counted
            ? wired.children(
                h.span
                  .class("lf-badges")
                  .attr("aria-hidden", "true")
                  .children(
                    dotted
                      ? h.span
                          .class("lf-unread-dot")
                          .attr(
                            "data-lf-turn",
                            unread > 0 && unreadOnUser(items) ? "user" : undefined,
                          )
                          .attr("data-lf-drafts", !unread && draft ? "" : undefined)
                      : null,
                    counted
                      ? h.span.class("lf-badge-count").children(String(count))
                      : null,
                  ),
              )
            : wired;
        },
      ),
      OutletReport(h, {
        key: "report",
        props: { kind: "mark", outlet },
      }),
    ]);
  },
});

/** Unified Comment + thread mark button in a widget's view:
 *  `ThreadMark(h, { key, props: { role?, class? } })`.
 *  Renders nothing when the widget seat is not commentable (unnamed, offline, or in a
 *  thread message). At rest it draws a neutral Comment press that opens Leaf's comment
 *  box; when standing threads or a put-away draft belong to the widget it takes
 *  ownership of their indicator and opens Leaf's thread card from this button,
 *  suppressing any duplicate margin pin. */
const ThreadMarkNoDeps = Html.component({
  name: "leaf/ThreadMark",
  props: Schema.Struct({
    role: Schema.optional(Schema.Literals(["mark", "symbol"])),
    class: Schema.optional(Schema.String),
  }),
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    widget: { provider: ThreadOutlets, optional: true },
  },
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    h.reads.widget
      ? ThreadMarkControl(h, {
          key: "control",
          props: {
            widget: h.reads.widget,
            role: h.props.role,
            class: h.props.class,
          },
        })
      : contents(h, []),
});
export const ThreadMark = Component.provide(
  ThreadMarkNoDeps,
  Layer.succeed(AtomRegistry.AtomRegistry, documentRuntime.registry),
);

/** An outlet in a primary reader's view where Leaf draws one part of a thread:
 *  `ThreadPart(h, { key, props: { kind: "thread" | "message" | "reply", thread,
 *  message?, class? } })`. Drawing it offers the outlet (records/thread/outlets.js), so a
 *  reader draws one where it shows the part now: a whole thread as the thread's card
 *  (records/thread/card.js), a message or the thread's reply box as a part of its own.
 *  `message` names the turn's `key` where `kind` is `"message"`. */
export const ThreadPart = Html.component({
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
    return contents(h, [
      h.div.key("outlet").attr("id", outlet).attr("class", h.props.class),
      OutletReport(h, {
        key: "report",
        props: { outlet, part: kind, thread, message: message ?? null },
      }),
    ]);
  },
});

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

// The reader's paint (records/thread/presentation.js), which this Mount owns: it paints
// the reader from its reading after the task that changed it, and in the outlets the
// view draws after the flush that drew them, where the view has drawn the layout its
// last `Threads` asked for (`ready`). Its region of the page's presentation stands
// unfinished from the publication that changes its reading, as that publication's
// task, until its paint of the reading has drawn and its widgets have presented, so
// the page isn't presented before the reader's parts are. Around a paint of a reading
// from outside the tab it keeps the user's place (readings/user-place.js,
// `holdUserPlace`), since its parts draw in roots of their own, outside the document
// root's hold (`ReadingPlace`). A paint that fails is reported here, and the reader
// gives its place back to the floating panel's (presentation.js, `fallBack`).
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
  ): Stream.Stream<PrimaryEvent, never, Scope.Scope | AtomRegistry.AtomRegistry> =>
    Stream.callback((queue) =>
      Effect.gen(function* () {
        const owner = drawingWidget(node);
        if (!owner) return;
        const threads = getService(ThreadActions, owner.ownerDocument);
        const registry = yield* AtomRegistry.AtomRegistry;
        const claims = yield* presentationClaims(`reader:${owner.id}`);
        let presentation: ThreadPresentationHandle | undefined;
        let emittedCollection: PrimaryCollection | null = null;
        let lastRelease = args.release;
        let latestReady = args.ready;
        let paintedReady = args.ready;
        let nextToken = 0;
        // The token of the threads the view was last given (`held`), which it has laid
        // out once it echoes it in `ready`.
        let toldToken = 0;
        const laidOut = () => latestReady >= toldToken;
        const commitWaiters = new Set<{ token: number; resolve: () => void }>();

        // The reader's reading, which the view's outlets are part of, read anew for a
        // paint something besides its reading asks for (`paintAgain`).
        const asked = invalidation();
        const reading = Atom.make((get) => {
          get(asked);
          return presentation?.read(get) ?? null;
        }).pipe(Atom.withEquality(sameFields));
        // A paint the reader owes: its claims on the region, and the place held where a
        // reading from outside the tab owes it, one the page hadn't drawn by its last
        // flush (`authoritative`), which the paint keeps once its parts have drawn. A
        // paint drawn before the view had laid out the threads it gave it hands its
        // claims, and a hold taken anew, to the paint after it has (`carried`), as its
        // parts of those threads draw only then.
        type Owed = {
          ends: ReturnType<typeof claims.hold>[];
          keep: (() => void) | null;
        };
        let owed: Owed | null = null;
        let carried: Owed | null = null;
        const readingNow = () => registry.get(applicationState.atom).authoritative;
        let authoritative = readingNow();
        const owe = (fromReading = false) => {
          owed ??= { ends: [claims.hold({ region: true })], keep: null };
          if (fromReading && readingNow() !== authoritative)
            owed.keep ??= holdUserPlace();
        };
        const settleOwed = ({ ends, keep }: Owed) => {
          keep?.();
          for (const end of ends) end("settle");
        };
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            for (const left of [owed, carried]) if (left) settleOwed(left);
          }),
        );
        // Two owed paints as one: the place held longest is the one to keep, and a newer
        // hold taken before anything drew lets go where it stands.
        const merged = (older: Owed | null, newer: Owed): Owed => {
          if (!older) return newer;
          if (older.keep && newer.keep) newer.keep();
          return {
            ends: [...older.ends, ...newer.ends],
            keep: older.keep ?? newer.keep,
          };
        };
        let painted: Promise<void> = Promise.resolve();
        const paint = () => {
          if (!owed) return painted;
          const run = merged(carried, owed);
          owed = null;
          carried = null;
          // Whether the paint drew before the view had laid out the threads it gave it,
          // and so handed its claims on to the paint after it has, as it drew.
          let handed = false;
          const drawn = () => {
            const held = run.keep !== null;
            run.keep?.();
            run.keep = null;
            if (laidOut() || !presentation?.primary) return;
            handed = true;
            carried = merged(carried, {
              ends: run.ends,
              keep: held ? holdUserPlace() : null,
            });
          };
          const now = registry.get(reading);
          painted = (
            (now && presentation?.paint(now, drawn)) ??
            Promise.resolve()
          ).then(
            () => {
              if (!handed) settleOwed(run);
            },
            (error: unknown) => {
              if (!handed) settleOwed(run);
              throw error;
            },
          );
          void painted.catch((error: unknown) =>
            reportFault("Presentation failed", error),
          );
          return painted;
        };
        const paintAgain = () => {
          invalidate(asked);
          owe();
          return paint();
        };

        const settleReadyWaiters = (ready: number) => {
          for (const waiter of commitWaiters) {
            if (waiter.token <= ready) waiter.resolve();
          }
        };
        // After the flush that committed the layout the view's last `Threads` asked for,
        // the reader paints in the outlets it now draws, and a route waiting for that
        // layout lands once the reader has drawn in it.
        yield* Renderer.onFlush({
          after: () => {
            authoritative = readingNow();
            const ready = latestReady;
            if (ready > paintedReady) {
              paintedReady = ready;
              owe();
            }
            const settle = () => settleReadyWaiters(ready);
            void paint().then(settle, settle);
          },
        });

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
              signal: AbortSignal;
            },
          ) {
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
            toldToken = ++nextToken;
            Queue.offerUnsafe(queue, {
              _tag: "Threads",
              token: toldToken,
              phase: collection.phase,
              threads: collection.threads,
            });
          },
          laidOut,
          paint: paintAgain,
        };

        // Own `whileConnected` so a replaced primary reader releases in the connection
        // batch before the new one registers, and retiring the Mount stops the watch.
        yield* Effect.acquireRelease(
          Effect.sync(() =>
            whileConnected(owner, () => {
              emittedCollection = null;
              const registration = threads.registerThreadPresentation(owner, spec);
              presentation = registration;
              void paintAgain().catch(() => {});
              return () => {
                presentation = undefined;
                registration.unregister();
              };
            }),
          ),
          (stop) => Effect.sync(stop),
        );
        // The region stands from the publication that changes the reading, in its task.
        yield* Effect.acquireRelease(
          Effect.sync(() => registry.subscribe(reading, () => owe(true))),
          (stop) => Effect.sync(stop),
        );
        // The reader paints its reading once the task that changed it ends.
        yield* Stream.runForEach(Atom.toStream(reading), () =>
          Effect.sync(() => void paint()),
        ).pipe(
          Effect.forkScoped({ startImmediately: true }),
          Effect.provideService(Scheduler.Scheduler, syncScheduler),
        );
        // Authored content that says its layout changed can move or replace the outlets
        // the view draws without a publication (anchor-placement.js, `asksToPlaceAgain`).
        const layoutChanged = (event: Event) => {
          if (asksToPlaceAgain(event)) void paintAgain().catch(() => {});
        };
        yield* Effect.acquireRelease(
          Effect.sync(() => document.addEventListener(LAYOUT, layoutChanged)),
          () => Effect.sync(() => document.removeEventListener(LAYOUT, layoutChanged)),
        );

        yield* Stream.runForEach(Stream.drop(changes, 1), ({ release, ready }) =>
          Effect.sync(() => {
            if (ready > latestReady) latestReady = ready;
            if (release !== lastRelease) {
              lastRelease = release;
              presentation?.update({ release: true });
              void paintAgain().catch(() => {});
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
 *  deferred view transitions or empty/unchanged layouts), which Leaf draws the parts in
 *  before it counts the page as presented or a route lands. Advancing `release`
 *  explicitly releases held thread news. */
export const PrimaryReader = PrimaryReaderMount;
