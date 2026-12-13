/* Where a thread is drawn: the outlets each page widget offers for the threads about it,
   and the one reading of which outlet draws each thread (`seatedThreadsAtom`).

   A widget offers an outlet by drawing `ThreadCards` (threads.ts) where it shows the
   threads about a datum it draws, or about itself. The outlet reports what it offers
   (`SeatOffer`): its element's id, the datum, and the hold a comment box standing in it
   offers as a second send. The widget's seat collects those reports (`SeatOutlets`,
   which `Seat` hosts, host/widget-seat.ts) and holds them under the widget's id
   (`outletsOf`), for as long as the outlets stand. So an outlet offers exactly while
   the widget draws it: a widget that shows a datum's threads only in some states, as a
   diff shows none on a line of a file the reader closed, offers no outlet there, and the
   margin lists the thread. A widget offers one outlet for each datum it shows threads
   on; where it draws two for one datum, one of them takes its threads. An outlet a page
   script moves or takes away while the widget still draws it stays offered, since Leaf
   serves what its views draw: Leaf draws its threads where the outlet went, or nowhere
   on the page once it has gone, and Threads still opens them.

   A thread is seated where an outlet offers its target and placement finds that target
   exactly: the widget itself, for a thread anchored to the widget's element and nothing
   inside it (state/thread/model.js, `seatOf`), or a datum the widget projects. A quote or
   visual part of a widget stays the margin's. The comment box being written on such a
   target stands in the same outlet (`composerOutlet`).

   Only a widget of the page offers outlets: an anchor names its section by an id of the
   page, so a widget in an agent's message has no place of its own for one to name. A
   page widget that draws `ThreadCards` with no id fails, once, since no thread could
   name it (`SeatOutlets`). An exported page offers none, as it seats no thread. */
import {
  Atom,
  Command,
  Component,
  Effect,
  Html,
  Schema,
  Stream,
  Subscription,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import { contents } from "../../lib/effect-helpers.js";
import { offlineInteractive } from "../../state/context.js";
import { seatOf, seatRoot } from "../../state/thread/model.js";
import { placedThread, pendingPlacement } from "./anchor-placement.js";
import { threadCollectionAtom } from "./state.js";
import type { AtomRead } from "../../base/state-atom.js";
import type { Anchor } from "../../../types/domain.js";
import type { ThreadRecord } from "./workflow.js";

/** What an outlet offers: the id its element wears, the datum whose threads it shows,
 *  or null for the widget's own, and the hold label a comment box seated in it offers. */
export const SeatOffer = Schema.Struct({
  outlet: Schema.String,
  datum: Schema.NullOr(Schema.String),
  hold: Schema.NullOr(Schema.String),
});
export type SeatOffer = typeof SeatOffer.Type;
/** What a primary reader's outlet offers (primary-reader.js): the id its element wears,
 *  and the part of a thread, by the thread's key, Leaf draws in it: the whole thread, one
 *  message of it, by the message's key, or its reply box. */
export const PartOffer = Schema.Struct({
  outlet: Schema.String,
  part: Schema.Literals(["thread", "message", "reply"]),
  thread: Schema.String,
  message: Schema.NullOr(Schema.String),
});
export type PartOffer = typeof PartOffer.Type;
/** What an outlet offers: threads about a widget's target, or a part of one thread. */
export const ThreadOutlet = Schema.Union([SeatOffer, PartOffer]);
export type ThreadOutlet = typeof ThreadOutlet.Type;
type Offers = readonly ThreadOutlet[];
const isPart = (offer: ThreadOutlet): offer is PartOffer => "part" in offer;
const isSeat = (offer: ThreadOutlet): offer is SeatOffer => !isPart(offer);

/** The outlets a view's subtree draws, which an outlet reports to: a page widget's seat
 *  (`SeatOutlets`), or a root of the chrome's own that draws a primary reader's outlets
 *  (`ChromeOutlets`). */
export const ThreadOutlets = Component.sharedKey({
  name: "ThreadOutlets",
  schema: Schema.Null,
  reports: ThreadOutlet,
});

const NONE: Offers = Object.freeze([]);
// Each page widget's outlets, by the seat that drew them, so a seat that leaves as a newer
// one stands under the same id, as a revision's does, withdraws only its own.
const offersAtom = Atom.make<ReadonlyMap<string, ReadonlyMap<string, Offers>>>(
  new Map(),
).pipe(Atom.keepAlive);
const sameOffers = (a: Offers, b: Offers) =>
  a.length === b.length && a.every((offer, at) => offer === b[at]);
const outletsAtom = Atom.family((widget: string) =>
  Atom.make((get): Offers => {
    const seats = get(offersAtom).get(widget);
    return seats ? [...seats.values()].flat() : NONE;
  }).pipe(Atom.withEquality(sameOffers)),
);
const seatsAtom = Atom.family((widget: string) =>
  Atom.make((get): readonly SeatOffer[] => get(outletsAtom(widget)).filter(isSeat)),
);
const partsAtom = Atom.family((widget: string) =>
  Atom.make((get): readonly PartOffer[] => get(outletsAtom(widget)).filter(isPart)),
);
// The page widgets whose views draw outlets of parts, which their primary readers draw in.
const readersAtom = Atom.make((get) =>
  [...get(offersAtom)].flatMap(([widget, seats]) =>
    [...seats.values()].some((offers) => offers.some(isPart)) ? [widget] : [],
  ),
).pipe(
  Atom.withEquality(
    (a: readonly string[], b: readonly string[]) =>
      a.length === b.length && a.every((widget, at) => widget === b[at]),
  ),
);
/** The outlets the page widget with id `widget` offers for threads about it now, read
 *  through `get`. */
export const outletsOf = (get: AtomRead, widget: string) => get(seatsAtom(widget));
/** The outlets of parts of threads the page widget with id `widget` draws now, read
 *  through `get`, which its primary reader draws in. */
export const partsOf = (get: AtomRead, widget: string) => get(partsAtom(widget));

/** Hold `reports` as the outlets the seat `seat` offers for the page widget `widget`,
 *  in place of those it offered before, and none another seat offers. */
export const offerOutlets = (widget: string, seat: string, reports: Offers) =>
  documentRuntime.registry.update(offersAtom, (offers) => {
    const seats = new Map(offers.get(widget));
    if (reports.length) seats.set(seat, reports);
    else if (!seats.delete(seat)) return offers;
    const next = new Map(offers);
    if (seats.size) next.set(widget, seats);
    else next.delete(widget);
    return next;
  });
const Offer = Command.make(
  "leaf/SeatOutlets.offer",
  {
    args: {
      widget: Schema.String,
      seat: Schema.String,
      reports: Schema.Array(ThreadOutlet),
    },
  },
  ({ widget, seat, reports }) =>
    Effect.sync(() => {
      offerOutlets(widget, seat, reports);
      return Component.noop;
    }),
);

const OutletsMessage = UiSchema.TaggedEnum({
  Reported: { reports: Schema.Array(ThreadOutlet) },
});
const OutletsEvents = UiSchema.TaggedEnum({
  // A page widget with no id drew an outlet, which no thread could name.
  Unnamed: {},
});

/** Collects the outlets a widget's view draws (`ThreadCards`), and holds them under the
 *  widget's id while the seat stands: `widget` is the id of a page widget, null for a
 *  widget in a message, and "" for a page widget with none, which an outlet fails once.
 *  `seat` tells this seat from another under the same id. */
export const SeatOutlets = Html.component({
  name: "ThreadOutlets",
  props: Schema.Struct({ widget: Schema.NullOr(Schema.String), seat: Schema.String }),
  model: Schema.Struct({ unnamed: Schema.Boolean }),
  message: OutletsMessage,
  events: OutletsEvents,
  shares: {
    key: ThreadOutlets,
    value: () => null,
    schema: Schema.Null,
    collects: {
      schema: ThreadOutlet,
      onChange: (reports) => OutletsMessage.Reported({ reports }),
    },
  },
}).make({
  init: () => ({ unnamed: false }),
  update: {
    Reported: ($, { reports }) => {
      const { widget, seat } = $.props;
      if (widget === null || offlineInteractive) return $.model;
      if (widget === "")
        return reports.length && !$.model.unnamed
          ? $.set({ unnamed: true }).emit(OutletsEvents.Unnamed())
          : $.model;
      return $.run(Offer.make({ widget, seat, reports }));
    },
  },
  // A seat that leaves takes its outlets with it.
  subscriptions: ({ props: { widget, seat } }) =>
    widget
      ? [
          Subscription.make("outlets", [widget, seat], () =>
            Stream.callback<never>(() =>
              Effect.addFinalizer(() =>
                Effect.sync(() => offerOutlets(widget, seat, NONE)),
              ),
            ),
          ),
        ]
      : [],
  parts: () => ({}),
});

// The outlets a root of the chrome's own draws for the primary reader, as the floating
// panel's view does (`ChromeOutlets`).
const NO_PARTS: readonly PartOffer[] = Object.freeze([]);
const chromeOutlets = Atom.make(NO_PARTS).pipe(Atom.keepAlive);
const ChromeParts = UiAtom.share(chromeOutlets, { name: "ChromeParts" });
/** The outlets of parts of threads the floating panel draws now, read through `get`. */
export const chromeParts = (get: AtomRead) => get(chromeOutlets);
/** Collects the outlets a root of the chrome's own draws for the primary reader, as the
 *  floating panel's root does, until the item that moves the panel into the document's
 *  root has its seat draw them (notes/effect-ui-transition.md, item 10). */
export const ChromeOutlets = Component.define({
  name: "ThreadOutlets",
  model: Schema.Null,
  message: OutletsMessage,
  shares: {
    key: ThreadOutlets,
    value: () => null,
    schema: Schema.Null,
    collects: {
      schema: ThreadOutlet,
      onChange: (reports) => OutletsMessage.Reported({ reports }),
    },
  },
}).make({
  init: () => null,
  update: {
    Reported: ($, { reports }) => $.run(ChromeParts.set(reports.filter(isPart))),
  },
  // A root that closes takes its outlets with it.
  subscriptions: () => [
    Subscription.make("outlets", [], () =>
      Stream.callback<never>(() =>
        Effect.addFinalizer(() =>
          Effect.sync(() => documentRuntime.registry.set(chromeOutlets, NO_PARTS)),
        ),
      ),
    ),
  ],
});

/** Reports an outlet a view draws beside it, by the id its element wears (`outlet`), and
 *  what it offers. It draws nothing. */
export const OutletReport = Html.component({
  name: "leaf/OutletReport",
  props: PartOffer,
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    outlets: {
      provider: ThreadOutlets,
      optional: true,
      report: (_model, props) => props,
    },
  },
}).make({ init: () => null, update: {}, view: (h) => contents(h, []) });

// Whether placement finds `anchor`'s target exactly, on its widget or a datum the widget
// projects, the targets a widget's outlet is offered (the header). `about` names a thread
// the comment box is about, which no widget seats.
function seatable(
  anchor: Anchor,
  placement:
    | { status?: string; kind: string; datumElement?: unknown }
    | null
    | undefined,
  seat: string | null,
) {
  if (placement?.status !== "exact") return false;
  if (anchor.datum) return placement.datumElement instanceof Element;
  return seat === anchor.section && placement.kind === "element";
}

// The offer among `offers` for `anchor`'s datum, or the widget's own.
const offerFor = (offers: readonly SeatOffer[], anchor: Anchor) =>
  offers.find((offer) => offer.datum === (anchor.datum ?? null)) ?? null;

/** The outlet that draws `thread`, read through `get`: the offer for its target, where
 *  placement finds that target exactly. */
export function seatedIn(get: AtomRead, thread: ThreadRecord): SeatOffer | null {
  const anchor = thread.anchor;
  const widget = anchor?.section;
  if (!anchor || !widget || offlineInteractive) return null;
  const offers = outletsOf(get, widget);
  if (!offers.length) return null;
  const offer = offerFor(offers, anchor);
  return offer && seatable(anchor, placedThread(get, thread.id), seatRoot(thread))
    ? offer
    : null;
}

/** Where each message an agent sent stands drawn now, by the message's id: the page
 *  widgets that draw it, by their ids, or null for a drawing the chrome holds. A widget
 *  whose outlet seats a thread draws all its messages; a primary reader draws those of
 *  a whole thread, or one message, in the outlets its view draws. */
export const messageDrawingsAtom = Atom.make((get) => {
  const drawings = new Map<string, (string | null)[]>();
  const add = (message: string, widget: string | null) => {
    const held = drawings.get(message);
    if (!held) drawings.set(message, [widget]);
    else if (!held.includes(widget)) held.push(widget);
  };
  const threads = get(threadCollectionAtom).threads;
  const seated = get(seatedThreadsAtom);
  for (const thread of threads) {
    const widget = thread.anchor?.section;
    if (widget && seated.has(thread.id))
      for (const message of thread.msgs) add(message.id, widget);
  }
  const drawnBy = (widget: string | null, parts: readonly PartOffer[]) => {
    for (const part of parts) {
      if (part.part === "reply") continue;
      const thread = threads.find(({ key }) => key === part.thread);
      for (const message of thread?.msgs ?? [])
        if (part.part === "thread" || message.key === part.message)
          add(message.id, widget);
    }
  };
  for (const widget of get(readersAtom)) drawnBy(widget, partsOf(get, widget));
  drawnBy(null, get(chromeOutlets));
  return drawings as ReadonlyMap<string, readonly (string | null)[]>;
});

// Whether two seatings seat the same threads in the same outlets.
const sameSeating = (
  a: ReadonlyMap<string, SeatOffer>,
  b: ReadonlyMap<string, SeatOffer>,
) => a.size === b.size && [...a].every(([id, offer]) => b.get(id) === offer);

/** The outlet that draws each seated thread, by the thread's id, read through `get`. */
export const seatedThreadsAtom = Atom.make((get) => {
  const seated = new Map<string, SeatOffer>();
  for (const thread of get(threadCollectionAtom).threads) {
    const offer = seatedIn(get, thread);
    if (offer) seated.set(thread.id, offer);
  }
  return seated as ReadonlyMap<string, SeatOffer>;
}).pipe(Atom.withEquality(sameSeating));

/** The outlet the comment box being written on `composing` stands in, read through
 *  `get`: the offer for its target, where placement finds it exactly. */
export function composerOutlet(
  get: AtomRead,
  composing: { anchor: Anchor; about: string | null } | null,
): SeatOffer | null {
  const anchor = composing?.anchor;
  const widget = anchor?.section;
  if (!anchor || !widget || offlineInteractive) return null;
  const offer = offerFor(outletsOf(get, widget), anchor);
  return offer && seatable(anchor, pendingPlacement(get), seatOf(composing))
    ? offer
    : null;
}
