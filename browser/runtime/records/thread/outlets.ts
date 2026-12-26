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
   inside it (state/thread/model.js, `outletOf`), or a datum the widget projects, which an
   agent's quote can name by its words alone (readings/anchor-resolution.js,
   `quoteInData`). Any other quote and a visual part of a widget stay the margin's. The comment box being written on such a
   target stands in the same outlet (`anchoredCommentBoxOutlet`).

   Only a widget of the page offers outlets: an anchor names its section by an id of the
   page, so a widget in an agent's message has no place of its own for one to name. A
   page widget that draws `ThreadCards` with no id fails, once, since no thread could
   name it (`SeatOutlets`). An exported page offers none, as it seats no thread. */
import {
  Atom,
  Component,
  Effect,
  Html,
  Mount,
  Schema,
  Stream,
  Subscription,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import { followKeys, invalidateKeys, type AtomRead } from "../../base/state-atom.js";
import { contents } from "../../lib/effect-helpers.js";
import { offlineInteractive } from "../../state/context.js";
import { outletOf, threadOutlet } from "../../state/thread/model.js";
import { draftAnchor } from "../drafts.js";
import { putAwayDraftsAtom } from "../draft-editors.js";
import { placedThread, pendingPlacement, savedDraftPlace } from "./anchor-placement.js";
import { threadCollectionAtom } from "./state.js";
import type { ResolvedTarget } from "../../readings/resolved-target.js";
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
/** What a primary reader's part offers (threads.js, `ThreadPart`; primary-reader.js):
 *  an id of its own, and the part of a thread, by the thread's key, it draws: the whole
 *  thread, one message of it, by the message's key, or its reply box. */
const PartOffer = Schema.Struct({
  outlet: Schema.String,
  part: Schema.Literals(["thread", "message", "reply"]),
  thread: Schema.String,
  message: Schema.NullOr(Schema.String),
});
export type PartOffer = typeof PartOffer.Type;
/** What a widget's `<ThreadMark />` offers (threads.ts): the id its outlet wears.
 *  Widget-level threads and put-away drafts stand on the mark instead of the margin rail,
 *  opening Leaf's thread card from that button. */
const MarkOffer = Schema.Struct({
  kind: Schema.Literal("mark"),
  outlet: Schema.String,
});
type MarkOffer = typeof MarkOffer.Type;
// What an outlet offers: threads about a widget's target, a part of one thread, or a
// widget mark that owns a target's thread indicator and opener.
const ThreadOutlet = Schema.Union([SeatOffer, PartOffer, MarkOffer]);
type ThreadOutlet = typeof ThreadOutlet.Type;
type Offers = readonly ThreadOutlet[];
const isPart = (offer: ThreadOutlet): offer is PartOffer => "part" in offer;
const isMark = (offer: ThreadOutlet): offer is MarkOffer =>
  "kind" in offer && offer.kind === "mark";
const isSeat = (offer: ThreadOutlet): offer is SeatOffer =>
  !isPart(offer) && !isMark(offer);

/** The outlets a view's subtree draws, which an outlet reports to: a page widget's seat
 *  (`SeatOutlets`). Its shared value is the page widget's id (`""` when unnamed, `null`
 *  for a widget in a thread message). */
export const ThreadOutlets = Component.sharedKey({
  name: "ThreadOutlets",
  schema: Schema.NullOr(Schema.String),
  reports: ThreadOutlet,
});

const NONE: Offers = Object.freeze([]);
// What a seat offers now, or withdraws with none. A seat replaces only its own offers, so
// one that leaves as a newer seat stands under the same id, as a revision's does,
// withdraws none of the newer seat's.
type Offering = Readonly<{ seat: string; offers: Offers }>;
type HeldOffers = ReadonlyMap<string, Offers>;
const offered = (held: HeldOffers, { seat, offers }: Offering): HeldOffers => {
  if (!offers.length && !held.has(seat)) return held;
  const next = new Map(held);
  if (offers.length) next.set(seat, offers);
  else next.delete(seat);
  return next;
};
/** The outlets each page widget's seats hold, by the widget's id, each seat's by its key;
 *  written with an `Offering`. */
export const widgetOutletsAtom = Atom.family((_widget: string) => {
  const held: Atom.Writable<HeldOffers, Offering> = Atom.writable(
    (): HeldOffers => new Map(),
    (ctx, offering) => ctx.setSelf(offered(ctx.get(held), offering)),
  );
  return held.pipe(Atom.keepAlive);
});
const WidgetOutlets = UiAtom.family(widgetOutletsAtom, { name: "WidgetOutlets" });
const sameOffers = (a: Offers, b: Offers) =>
  a.length === b.length && a.every((offer, at) => offer === b[at]);
const outletsAtom = Atom.family((widget: string) =>
  Atom.make((get): Offers => {
    const held = get(widgetOutletsAtom(widget));
    return held.size ? [...held.values()].flat() : NONE;
  }).pipe(Atom.withEquality(sameOffers)),
);
// The first outlet offered for each datum the widget draws, and for the widget itself
// (null).
const byDatumAtom = Atom.family((widget: string) =>
  Atom.make((get) => {
    const byDatum = new Map<string | null, SeatOffer>();
    for (const offer of get(outletsAtom(widget)))
      if (isSeat(offer) && !byDatum.has(offer.datum)) byDatum.set(offer.datum, offer);
    return byDatum as ReadonlyMap<string | null, SeatOffer>;
  }),
);
const partsAtom = Atom.family((widget: string) =>
  Atom.make((get): readonly PartOffer[] => get(outletsAtom(widget)).filter(isPart)),
);
const markAtom = Atom.family((widget: string) =>
  Atom.make((get): MarkOffer | null => get(outletsAtom(widget)).find(isMark) ?? null),
);
/** The outlets the page widget with id `widget` offers for the threads about it now,
 *  each by its datum, null for the widget's own, read through `get`. */
export const outletsOf = (get: AtomRead, widget: string) => get(byDatumAtom(widget));
/** The outlets of parts of threads the page widget with id `widget` draws now, read
 *  through `get`, which say what its primary reader draws. */
export const partsOf = (get: AtomRead, widget: string) => get(partsAtom(widget));
/** The `<ThreadMark />` outlet the page widget with id `widget` offers now, or null. */
export const markOf = (get: AtomRead, widget: string) => get(markAtom(widget));

const OutletsMessage = UiSchema.TaggedEnum({ Reported: {} });
const OutletsEvents = UiSchema.TaggedEnum({
  // A page widget with no id drew an outlet, which no thread could name.
  Unnamed: {},
});

/** Collects the outlets a widget's view draws (`ThreadCards`, `ThreadPart`, `ThreadMark`),
 *  and holds them under the widget's id while the seat stands: `widget` is the id of a
 *  page widget, null for a widget in a message, and "" for a page widget with none, which
 *  an outlet fails once. `seat` tells this seat from another under the same id. */
export const SeatOutlets = Html.component({
  name: "ThreadOutlets",
  props: Schema.Struct({
    widget: Schema.NullOr(Schema.String),
    seat: Schema.String,
  }),
  model: Schema.Struct({ unnamed: Schema.Boolean }),
  message: OutletsMessage,
  events: OutletsEvents,
  shares: {
    key: ThreadOutlets,
    value: ({ props: { widget } }) => widget,
    schema: Schema.NullOr(Schema.String),
    collects: { schema: ThreadOutlet, onChange: () => OutletsMessage.Reported() },
  },
}).make({
  init: () => ({ unnamed: false }),
  update: {
    Reported: ($) => {
      const { widget, seat } = $.props;
      if (widget === null || offlineInteractive) return $.model;
      if (widget === "")
        return $.collected.length && !$.model.unnamed
          ? $.set({ unnamed: true }).emit(OutletsEvents.Unnamed())
          : $.model;
      return $.run(WidgetOutlets.set(widget, { seat, offers: $.collected }));
    },
  },
  // A seat that leaves takes its outlets with it.
  subscriptions: ({ props: { widget, seat } }) =>
    widget
      ? [
          Subscription.make("outlets", [widget, seat], () =>
            Stream.callback<never>(() =>
              Effect.addFinalizer(() =>
                Effect.sync(() =>
                  documentRuntime.registry.set(widgetOutletsAtom(widget), {
                    seat,
                    offers: NONE,
                  }),
                ),
              ),
            ),
          ),
        ]
      : [],
  parts: () => ({}),
});

/** Reports a thread part or `<ThreadMark />` outlet to the enclosing widget seat without
 *  drawing a DOM node. */
export const OutletReport = Html.component({
  name: "leaf/OutletReport",
  props: Schema.Union([PartOffer, MarkOffer]),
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
// projects, the targets a widget's outlet is offered (the header). `seat` is the widget
// whose seat the message stands in (`outletOf`, `threadOutlet`), null for a comment about a
// thread, which no widget seats.
function seatable(
  anchor: Anchor,
  placement: Partial<ResolvedTarget> | null | undefined,
  seat: string | null,
) {
  if (placement?.status !== "exact") return false;
  if (placement.datumElement) return true;
  return !anchor.datum && seat === anchor.element && placement.kind === "element";
}
/** The datum `anchor` stands on: the one it names, or the one placement found an agent's
 *  quote in. */
export const datumOf = (
  anchor: Anchor,
  placement: Partial<ResolvedTarget> | null | undefined,
): string | null =>
  anchor.datum ?? placement?.datumElement?.getAttribute("data-lf-datum") ?? null;

/** The outlet that draws `thread`, read through `get`: the offer for its target, where
 *  placement finds that target exactly. */
export function seatedIn(get: AtomRead, thread: ThreadRecord): SeatOffer | null {
  const anchor = thread.anchor;
  const widget = anchor?.element;
  if (!anchor || !widget || offlineInteractive) return null;
  const placement = placedThread(get, thread.id);
  const offer = outletsOf(get, widget).get(datumOf(anchor, placement));
  return offer && seatable(anchor, placement, threadOutlet(thread)) ? offer : null;
}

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
export function anchoredCommentBoxOutlet(
  get: AtomRead,
  composing: { anchor: Anchor; about: string | null } | null,
): SeatOffer | null {
  const anchor = composing?.anchor;
  const widget = anchor?.element;
  if (!anchor || !widget || offlineInteractive) return null;
  const offer = outletsOf(get, widget).get(anchor.datum ?? null);
  return offer && seatable(anchor, pendingPlacement(get), outletOf(composing))
    ? offer
    : null;
}

const sameMarks = (
  a: ReadonlyMap<string, MarkOffer>,
  b: ReadonlyMap<string, MarkOffer>,
) => a.size === b.size && [...a].every(([id, offer]) => b.get(id) === offer);

/** DOM id of Leaf's floating thread card, shared by margin rows and `<ThreadMark />`
 *  so each disclosure opener names the same `aria-controls` target. */
export const THREAD_CARD = "lf-margin-preview";

/** The `<ThreadMark />` outlet owning each widget-marked thread, by thread id. */
export const markedThreadsAtom = Atom.make((get) => {
  const marked = new Map<string, MarkOffer>();
  if (offlineInteractive) return marked as ReadonlyMap<string, MarkOffer>;
  const seated = get(seatedThreadsAtom);
  for (const thread of get(threadCollectionAtom).threads) {
    if (seated.has(thread.id)) continue;
    const anchor = thread.anchor;
    const widget = anchor?.element;
    if (!anchor || !widget || anchor.datum) continue;
    const offer = markOf(get, widget);
    if (offer && seatable(anchor, placedThread(get, thread.id), threadOutlet(thread)))
      marked.set(thread.id, offer);
  }
  return marked as ReadonlyMap<string, MarkOffer>;
}).pipe(Atom.withEquality(sameMarks));

/** The `<ThreadMark />` outlet owning each put-away new-comment draft, by draft context. */
export const markedDraftsAtom = Atom.make((get) => {
  const marked = new Map<string, MarkOffer>();
  if (offlineInteractive) return marked as ReadonlyMap<string, MarkOffer>;
  for (const draft of get(putAwayDraftsAtom)) {
    const anchor = draftAnchor(draft);
    const widget = anchor?.element;
    if (!anchor || !widget || anchor.datum) continue;
    if (outletsOf(get, widget).has(null)) continue;
    const offer = markOf(get, widget);
    if (
      offer &&
      seatable(
        anchor,
        savedDraftPlace(get, draft.context),
        outletOf({ anchor, about: null }),
      )
    )
      marked.set(draft.context, offer);
  }
  return marked as ReadonlyMap<string, MarkOffer>;
}).pipe(Atom.withEquality(sameMarks));

// Live `<ThreadMark />` buttons, registered while mounted so the margin card hangs from
// and hands focus back to the widget's mark rather than a duplicate margin row.
const markControls = new Map<string, HTMLElement>();
const markControlKey = (outlet: string) => `thread-mark:${outlet}`;
const registerMarkControl = (outlet: string, node: HTMLElement, mounted: boolean) => {
  if (mounted) markControls.set(outlet, node);
  else if (markControls.get(outlet) === node) markControls.delete(outlet);
  invalidateKeys([markControlKey(outlet)]);
};
export const markControl = (
  get: AtomRead | null,
  outlet: string,
): HTMLElement | null => {
  if (get) followKeys(get, [markControlKey(outlet)]);
  const node = markControls.get(outlet);
  return node?.isConnected ? node : null;
};
/** Registers a `<ThreadMark />` button with the live mark directory while mounted. */
export const RegisterMark = Mount.make(
  "ThreadMark.control",
  { args: { outlet: Schema.String }, beforeCommit: true },
  (node: HTMLButtonElement, { outlet }) => {
    registerMarkControl(outlet, node, true);
    return Effect.never.pipe(
      Effect.ensuring(Effect.sync(() => registerMarkControl(outlet, node, false))),
    );
  },
);
