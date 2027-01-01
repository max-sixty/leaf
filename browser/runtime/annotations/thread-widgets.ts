/* The thread parts of `/runtime/leaf.js`.

   Leaf's margin stays in core. These names are public because packages draw their own
   markers beside threads and questions as the margin does, as `lf-toc`'s marks do
   (`packages/default/widgets/lf-toc.ts`): `readThreads(get, document.body)`
   (each thread's `id`, `title`, `resolved`, `unread` and `leading.next_actor`, and
   `places`), `OpenThread`, `readWork(get, document.body)` (`user` and `places`),
   `frameFor`, and `Navigate` to a question. Leaf adds no name that only a fuller margin
   would need, such as a thread's words as live Ranges or a key that puts a package
   widget on every page, until someone builds a package that draws a fuller margin. */
import {
  Atom,
  AtomRegistry,
  Component,
  Effect,
  Equal,
  Html,
  Layer,
  Mount,
  Queue,
  Renderer,
  Schema,
  type Scope,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { type AtomRead } from "../base/state-atom.js";
import { countedKind, KINDS } from "../base/contribution-model.js";
import { widgetAt } from "../base/widget-roots.js";
import { whileConnected } from "../dom/arrivals.js";
import { PressMark } from "../host/leaf-services.js";
import { ThreadActions } from "../records/thread/actions.js";
import {
  datumOf,
  markedDraftsAtom,
  OutletReport,
  registerMarkControl,
  THREAD_CARD,
  ThreadOutlets,
} from "../records/thread/outlets.js";
import { ThreadOutlet, OutletThreads } from "../records/thread/inline.js";
import { draftAtom, draftsAtom } from "../records/drafts.js";
import { putAwayDraftsAtom } from "../records/draft-editors.js";
import { standsFor } from "../dom/press.js";
import { drawn, openMarkOutlet } from "../records/thread/destination.js";
import { AnchoredCommentBox } from "./composing/box-view.js";
import {
  boxDraftOnPage,
  boxElement,
  boxOnWidget,
  commentOfferAtom,
  CommentOutlet,
} from "./composing/box.js";
import { elementById } from "../readings/passages.js";
import { runtimeAtoms } from "../state/context.js";
import { sourceHolds } from "../state/page-source.js";
import { readPageSourceIndex } from "../state/widget-output.js";
import { immutable } from "../base/snapshot.js";
import type { Anchor } from "../../types/domain.js";
import { annotationInventory } from "../features/annotation-inventory.js";
import {
  awaitingUser,
  hasDrafts,
  markedOutletOf,
  spokenContext,
  unreadIn,
  unreadUserTurn,
  type ThreadChoice,
} from "../features/margin-model.js";
import { actionPress } from "../lib/controls.js";
import { contributionEntry } from "../base/contribution-model.js";
import { entryFace } from "../features/contribution-controls.js";
import { contents, registered } from "../lib/effect-helpers.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { presentationClaims } from "../host/presentation-claims.js";
import { measuringParts } from "../records/thread/message-part.js";
import {
  heldThreadsAtom,
  ReaderPart,
  readerPartsAtom,
  showReaderHeld,
  standLaidOut,
  type PrimaryCollection,
} from "../records/thread/primary-reader.js";
import {
  nodeInRegion,
  pendingPlacement,
  placedThread,
  readThreads as readPlacementThreads,
  threadsInSection,
  type ThreadRegion,
} from "../records/thread/placement.js";
import {
  threadCollectionAtom,
  threadNamed,
  threadStateAtom,
  type ThreadCollection,
} from "../records/thread/state.js";

type ActiveComposition = Readonly<{
  anchor: Anchor;
  seated: boolean;
  exact: boolean;
}>;

export type PageThreadsReading = ThreadCollection & {
  /** The reply the user hasn't sent in each thread that holds one, by its id. */
  readonly drafted: ReadonlyMap<string, string>;
  /** The key of the thread that stands open, wherever Leaf draws it, or null. */
  readonly open: string | null;
  readonly composing: ActiveComposition | null;
  readonly commentable: boolean;
};

export type RegionThreadsReading = ThreadCollection & {
  readonly places: ReadonlyMap<string, Element>;
  readonly datums: ReadonlyMap<string, string>;
  readonly composing: ActiveComposition | null;
  readonly commentable: boolean;
};

// Whether the section an anchor names, drawn or not, is `region` or stands in it.
const sectionIn = (get: AtomRead, section: string, region: ThreadRegion) => {
  if (typeof region !== "string" && !("tag" in region))
    return region instanceof Element && region.id === section;
  const id = typeof region === "string" ? region : region.attrs.id;
  return section === id || sourceHolds(readPageSourceIndex(get), region, section);
};

// The comment the user is writing, about the page or a place in `region`: what it is
// about, whether a widget seats its box there, and whether placement finds that exactly.
const readActiveComposition = (
  get: AtomRead,
  region?: ThreadRegion,
): ActiveComposition | null => {
  const anchor = boxDraftOnPage(get)?.anchor;
  if (!anchor) return null;
  const seat = get(commentOfferAtom);
  const pending = pendingPlacement(get);
  if (
    region !== undefined &&
    !(anchor.element && sectionIn(get, anchor.element, region)) &&
    !nodeInRegion(pending?.place ?? null, region)
  )
    return null;
  return Object.freeze({
    anchor: immutable(structuredClone(anchor)) as Anchor,
    seated:
      seat !== null &&
      (region === undefined || nodeInRegion(elementById(seat.outlet), region)),
    exact: pending?.status === "exact",
  });
};

/** The page's threads, or those whose resolved anchor stands in `region`, read through
 *  `get`. A region's follow the threads, their placement and the page's Source.
 *  `drafted`, `open`, `composing`, `commentable`, `places` and `datums` are lazy getters
 *  that read through the same `get` as they are read, so a widget's `inputs` follows only
 *  what it reads of them there, and moving the comment box does not invalidate thread-only
 *  readers. A page's own reader goes by `open` to put away a thread that Back closed.
 *  `datums` names the item each thread stands on, by the thread's id, but for a thread on
 *  earlier data. */
export function readThreads(get: AtomRead): PageThreadsReading;
export function readThreads(get: AtomRead, region: ThreadRegion): RegionThreadsReading;
export function readThreads(
  get: AtomRead,
  region?: ThreadRegion,
): PageThreadsReading | RegionThreadsReading {
  if (region === undefined) {
    const page = readPlacementThreads(get);
    return Object.freeze({
      phase: page.phase,
      threads: page.threads,
      get drafted() {
        const state = get(threadStateAtom);
        const words = new Map<string, string>();
        for (const draft of get(draftsAtom)) {
          const thread = draft.part === "reply" && threadNamed(draft.name, state);
          if (thread) words.set(thread.id, get(draftAtom(draft.context))?.text ?? "");
        }
        return Object.freeze(words);
      },
      get open() {
        return drawn(get)?.id ?? null;
      },
      get composing() {
        return readActiveComposition(get);
      },
      get commentable() {
        return get(runtimeAtoms.hostAvailable);
      },
    }) satisfies PageThreadsReading;
  }
  const scoped = readPlacementThreads(get, region);
  const regionId =
    typeof region === "string"
      ? region
      : "tag" in region
        ? (region.attrs.id ?? "")
        : region instanceof Element
          ? region.id
          : "";
  return Object.freeze({
    phase: scoped.phase,
    threads: scoped.threads,
    get places() {
      return scoped.places;
    },
    get datums() {
      const datums = new Map<string, string>();
      for (const { id, anchor } of regionId ? threadsInSection(get, regionId) : []) {
        const placement = placedThread(get, id);
        const datum = anchor && datumOf(anchor, placement);
        if (datum && placement?.status !== "outdated") datums.set(id, datum);
      }
      return Object.freeze(datums);
    },
    get composing() {
      return readActiveComposition(get, region);
    },
    get commentable() {
      return (
        get(runtimeAtoms.hostAvailable) && readPageSourceIndex(get).byId.has(regionId)
      );
    },
  }) satisfies RegionThreadsReading;
}

/** Shared `UiAtom` of the page's threads (`{ phase, threads }`). Use
 *  `readThreads(get, region?)` for regional queries or lazy fields (`drafted`, `open`,
 *  `composing`, `commentable`, `places`, `datums`). */
export const Threads: UiAtom.Shared<"leaf/Threads", ThreadCollection> = UiAtom.share(
  threadCollectionAtom,
  { name: "leaf/Threads" },
);

const NO_THREADS: readonly never[] = Object.freeze([]);

/** An outlet in a widget's view where Leaf draws the threads about the widget, or about
 *  its `item`, and the comment box being written on it:
 *  `ThreadCards(h, { key, props: { item?, hold?, class? } })`. Drawing it offers the
 *  outlet (records/thread/outlets.js), so a widget draws one where it shows an item's
 *  threads now, and one for each item. `hold` labels the second send a comment box
 *  standing in it offers, which holds the widget while the thread is open. It draws
 *  the threads seated in it (records/thread/inline.js, `OutletThreads`), then the row the
 *  comment box stands in. */
const ThreadCardsNoDeps = Html.component({
  name: "leaf/ThreadCards",
  props: Schema.Struct({
    item: Schema.optional(Schema.String),
    hold: Schema.optional(Schema.String),
    class: Schema.optional(Schema.String),
  }),
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    outlets: {
      provider: ThreadOutlets,
      optional: true,
      report: (_model, { item, hold }, id) => ({
        outlet: id("outlet"),
        item: item ?? null,
        hold: hold ?? null,
      }),
    },
    seats: { provider: ThreadOutlet, select: (_model, { item }) => item ?? "" },
    comment: CommentOutlet,
  },
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const id = h.id("outlet");
    const seat = h.reads.seats.get(id);
    return contents(h, [
      OutletThreads(h, {
        key: "outlet",
        props: {
          outlet: id,
          class: h.props.class,
          threads: seat?.threads ?? NO_THREADS,
          editing: seat?.editing ?? NO_THREADS,
        },
        // The comment box being written on the outlet's target stands in its row
        // (annotations/composing/box-view.js).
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

type MarkedOutlet = {
  threads: ThreadChoice | null;
  draft: "open" | "away" | null;
};
const markedOutletsAtom = Atom.make((get) => {
  const byOutlet = new Map<string, MarkedOutlet>();
  for (const entry of get(annotationInventory.atom).entries)
    for (const choice of entry.choices) {
      const outlet = choice.kind === "comment" && markedOutletOf(choice);
      if (outlet) byOutlet.set(outlet, { threads: choice, draft: null });
    }
  const away = new Set(get(putAwayDraftsAtom).map((draft) => draft.context));
  for (const [context, { outlet }] of get(markedDraftsAtom))
    byOutlet.set(outlet, {
      threads: byOutlet.get(outlet)?.threads ?? null,
      draft: away.has(context) ? "away" : "open",
    });
  return byOutlet as ReadonlyMap<string, MarkedOutlet>;
}).pipe(Atom.withEquality(Equal.equals), Atom.keepAlive);

const WidgetCommentable = UiAtom.family(
  Atom.family((id: string): Atom.Atom<boolean> =>
    Atom.make((get) => readThreads(get, id).commentable),
  ),
  { name: "ThreadMark.commentable" },
);
const MarkedOutlets = UiAtom.share(markedOutletsAtom, { name: "ThreadMark.marks" });
const OpenMarkOutlet = UiAtom.share(Atom.make(openMarkOutlet), {
  name: "ThreadMark.open",
});
const BoxOnWidget = UiAtom.family(
  Atom.family((id: string) => Atom.make((get) => boxOnWidget(get, id))),
  { name: "ThreadMark.box" },
);
// Keeps the live mark where the margin's card finds it. While the mark owns no thread and
// its widget's comment box stands open, a press on the mark counts as one in that box
// (dom/press.js, `standsFor`) so the mark toggles the box shut itself.
const RegisterMark = Mount.make(
  "ThreadMark.control",
  { args: { outlet: Schema.String, widget: Schema.String } },
  (node: HTMLButtonElement, { outlet, widget }) =>
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const get: AtomRead = (atom) => registry.get(atom);
      registerMarkControl(outlet, node, true);
      standsFor(node, () =>
        !get(markedOutletsAtom).get(outlet)?.threads && boxOnWidget(get, widget)
          ? boxElement(get)
          : null,
      );
      return yield* Effect.never.pipe(
        Effect.ensuring(Effect.sync(() => registerMarkControl(outlet, node, false))),
      );
    }),
);
const MarkMessage = UiSchema.TaggedEnum({ Pressed: {} });

const ThreadMarkControl = Html.component({
  name: "leaf/ThreadMarkControl",
  props: Schema.Struct({
    widget: Schema.String,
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
    boxOpen: { provider: BoxOnWidget, select: (_model, { widget }) => widget },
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
    const hasDraft = Boolean(reading?.draft);
    const open = hasThreads ? h.reads.openOutlet === outlet : h.reads.boxOpen;
    const name = hasThreads ? countedKind(KINDS.comment, count) : "Comment";
    const context = choice ? spokenContext(choice) : hasDraft ? "Draft" : null;
    // The face a margin entry for these threads wears (features/contribution-controls.js,
    // `entryFace`): the thread's symbol, its dot and its count.
    const entry = contributionEntry({
      key: "thread",
      symbol: KINDS.comment.symbol,
      label: name,
      behavior: "disclosure",
      count,
    });
    return contents(h, [
      actionPress(
        h,
        "entry",
        h.props.class,
        undefined,
        { key: "comment", name, detail: context ? [context] : undefined },
        (press) =>
          press
            .attrs({
              "aria-label": context ? `${name}, ${context}` : name,
              "data-lf-behavior": entry.behavior,
              "data-lf-kinds": hasThreads ? "comment" : hasDraft ? "draft" : undefined,
              "data-lf-thread-mark": outlet,
              "data-lf-has-threads": hasThreads ? "" : undefined,
              "data-lf-turn": awaitingUser(items) ? "user" : undefined,
              "aria-controls": hasThreads ? THREAD_CARD : undefined,
              "aria-expanded": open ? "true" : "false",
            })
            .onMount(RegisterMark({ outlet, widget: h.props.widget }))
            .on("click", MarkMessage.Pressed())
            .children(
              entryFace(h, entry, {
                unread: unreadIn(items) > 0,
                unreadUserTurn: unreadUserTurn(items),
                draft: hasDrafts(items) || reading?.draft === "away",
              }),
            ),
      ),
      OutletReport(h, {
        key: "report",
        props: { kind: "mark", outlet },
      }),
    ]);
  },
});

/** A widget's Thread button in its view, in a margin entry's face:
 *  `ThreadMark(h, { key, props: { class? } })`, `class` placing it.
 *  Renders nothing when the widget seat is not commentable (unnamed, offline, or in a
 *  thread message). At rest it is a Comment press that opens Leaf's comment box; while
 *  its thread card stands open (or its comment box while no thread stands there) it sets
 *  `aria-expanded="true"` and toggles shut on press; when standing threads or a draft
 *  belong to the widget it takes ownership of their indicator and suppresses any
 *  duplicate margin pin. */
const ThreadMarkNoDeps = Html.component({
  name: "leaf/ThreadMark",
  props: Schema.Struct({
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
            class: h.props.class,
          },
        })
      : contents(h, []),
});
export const ThreadMark = Component.provide(
  ThreadMarkNoDeps,
  Layer.succeed(AtomRegistry.AtomRegistry, documentRuntime.registry),
);

/** A part of a thread in a primary thread view, which Leaf draws there:
 *  `ThreadPart(h, { key, props: { kind: "thread" | "message" | "reply", thread,
 *  message?, hint?, resolves?, class? } })`, in an element of its own wearing `class`.
 *  `thread` names the thread by its id, and `message` the turn's `id` where `kind` is
 *  `"message"`. `hint` is what an empty `"reply"` box says. A whole
 *  thread draws as the thread's card (records/thread/card.js), without its Resolve where
 *  `resolves` is false because the view offers it (`ThreadAction`), and a message or the
 *  thread's reply box as a part of its own (records/thread/primary-reader.js,
 *  `ReaderPart`). Drawing it offers the part (records/thread/outlets.js), so a reader
 *  draws one where it shows the part now; a part of a thread it also draws whole draws
 *  nothing. */
const ThreadPartNoDeps = Html.component({
  name: "leaf/ThreadPart",
  props: Schema.Struct({
    kind: Schema.Literals(["thread", "message", "reply"]),
    thread: Schema.String,
    message: Schema.optional(Schema.String),
    hint: Schema.optional(Schema.String),
    resolves: Schema.optional(Schema.Boolean),
    class: Schema.optional(Schema.String),
  }),
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    widget: {
      provider: ThreadOutlets,
      optional: true,
      report: (_model, { kind, thread, message }, id) => ({
        outlet: id("outlet"),
        part: kind,
        thread,
        message: message ?? null,
      }),
    },
  },
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const { kind, thread, message, hint, resolves } = h.props;
    const widget = h.reads.widget;
    return h.div
      .key("outlet")
      .attr("class", h.props.class)
      .children(
        widget
          ? ReaderPart(h, {
              key: "part",
              props: {
                widget,
                outlet: h.id("outlet"),
                kind,
                thread,
                message: message ?? null,
                hint,
                resolves: resolves ?? true,
              },
            })
          : null,
      );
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

// The reader the widget drawing it is, for as long as it stands connected: the page's
// primary thread view (records/thread/destination.js) while it stands, which tells the view
// each thread as the reader shows it (`Threads`, records/thread/primary-reader.js,
// `heldThreadsAtom`) and asks it to show one (`Open`). A token numbers each, which the
// view echoes in `ready` once it has committed the layout that answers it; a route Leaf
// opens lands once the flush that commits its token has drawn the parts. Its region of
// the page's presentation stands unfinished from a `Threads` until the view has laid
// it out, so the page isn't presented before the parts it lays out for it are, whose
// widgets hold their own. It measures the news of the threads the view draws parts of
// (message-part.js, `measuringParts`), and advancing `release` shows what the reader's
// places hold (`showReaderHeld`). As the widget puts its conversations out of sight
// (`hidden`), the thread open in it closes, as one does when its view goes
// (records/thread/destination.js, `closeIn`).
/** Register this widget as the page's primary thread view:
 *  `h.section.onMount(PrimaryThreadView({ release: model.layout, ready: model.token }).pipe(Mount.map(...)))`.
 *  Emits `Open` when Leaf asks to show a thread and `Threads` with each thread as the
 *  reader shows it, held news and all; the view draws a `ThreadPart` for each part it
 *  shows. Echoing each event's `token` in `ready` acknowledges the exact committed layout
 *  (even across deferred view transitions or empty/unchanged layouts), which Leaf waits
 *  for before it counts the page as presented or a route lands. Advancing `release`
 *  explicitly releases held thread news. A send lands the user on the thread, as Leaf's
 *  own views do; with `keeps`, as in a chat, it leaves them in the box they wrote in, the
 *  last field the widget draws, which `c` enters too from anywhere on the page but
 *  something they can comment on.
 *  A widget that can put its conversations out of sight, as a switch between them and
 *  another view does, says so with `hidden`: the thread open there closes, and the next
 *  `Open` asks for them again.
 *  The widget needs an `id`. */
export const PrimaryThreadView = Mount.makeStream(
  "PrimaryThreadView",
  {
    args: {
      ready: Schema.Number,
      release: Schema.optional(Schema.Number),
      keeps: Schema.optional(Schema.Boolean),
      hidden: Schema.optional(Schema.Boolean),
    },
  },
  (
    node: Element,
    args: {
      readonly ready: number;
      readonly release?: number | undefined;
      readonly keeps?: boolean | undefined;
      readonly hidden?: boolean | undefined;
    },
    changes: Stream.Stream<{
      readonly ready: number;
      readonly release?: number | undefined;
      readonly hidden?: boolean | undefined;
    }>,
  ): Stream.Stream<
    PrimaryEvent,
    never,
    Scope.Scope | AtomRegistry.AtomRegistry | ThreadActions
  > =>
    Stream.callback((queue) =>
      Effect.gen(function* () {
        const owner = widgetAt(node);
        if (!owner) return;
        const widget = owner.id;
        const threads = yield* ThreadActions;
        const registry = yield* AtomRegistry.AtomRegistry;
        const claims = yield* presentationClaims(`reader:${widget}`);
        let tokens = 0;
        // The layout the view last committed, and the threads it was last told of.
        let ready = args.ready;
        let told = 0;
        let release = args.release;
        let hidden = args.hidden ?? false;
        // The claim a `Threads` the view has yet to lay out holds.
        let owed: ReturnType<typeof claims.hold> | null = null;
        // The opens waiting on the layout that answers them.
        const waiting = new Set<{ token: number; done: () => void }>();
        yield* Renderer.onFlush({
          after: () => {
            for (const open of waiting) if (open.token <= ready) open.done();
            if (ready < told) return;
            standLaidOut(widget, true);
            owed?.("settle");
            owed = null;
          },
        });
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            for (const open of [...waiting]) open.done();
            owed?.("settle");
            standLaidOut(widget, true);
          }),
        );
        yield* registered(() =>
          registry.subscribe(
            heldThreadsAtom(widget),
            ({ phase, threads }) => {
              told = ++tokens;
              owed ??= claims.hold({ region: true });
              standLaidOut(widget, false);
              Queue.offerUnsafe(queue, {
                _tag: "Threads",
                token: told,
                phase,
                threads,
              });
            },
            { immediate: true },
          ),
        );
        const reveal = (
          key: string,
          request: {
            part: "thread" | "message" | "reply" | null;
            message: string | null;
            signal: AbortSignal;
          },
        ) => {
          const token = ++tokens;
          Queue.offerUnsafe(queue, {
            _tag: "Open",
            token,
            thread: key,
            part: request.part,
            message: request.message,
          });
          return new Promise<void>((resolve) => {
            const open = {
              token,
              done: () => {
                waiting.delete(open);
                request.signal.removeEventListener("abort", open.done);
                resolve();
              },
            };
            if (request.signal.aborted) return open.done();
            waiting.add(open);
            request.signal.addEventListener("abort", open.done, { once: true });
          });
        };
        // Own `whileConnected` so a replaced primary thread view releases in the connection
        // batch before the new one registers, and retiring the Mount stops the watch.
        yield* registered(() =>
          whileConnected(owner, () =>
            threads.registerThreadPresentation(owner, reveal, args.keeps),
          ),
        );
        yield* measuringParts(
          owner,
          Stream.map(Atom.toStream(readerPartsAtom(widget)), ({ parted }) =>
            [...parted].map(([thread, drawn]) => ({
              thread,
              messages: [...drawn.keys()],
            })),
          ),
          { shows: false },
        ).pipe(Effect.forkScoped({ startImmediately: true }));
        yield* Stream.runForEach(Stream.drop(changes, 1), (next) =>
          Effect.sync(() => {
            ready = Math.max(ready, next.ready);
            if (next.hidden && !hidden) threads.closeIn(owner);
            hidden = next.hidden ?? false;
            if (next.release === release) return;
            release = next.release;
            showReaderHeld(registry.get(readerPartsAtom(widget)));
          }),
        );
      }),
    ),
);
