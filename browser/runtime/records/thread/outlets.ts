/* Where a thread is drawn: the outlets each page widget offers for the threads about it,
   and the one reading of which outlet draws each thread (`outletThreadsAtom`).

   A widget offers an outlet by drawing `ThreadCards` (annotations/thread-widgets.ts) where it shows the
   threads about a datum it draws, or about itself. The outlet reports what it offers
   (`CardsOffer`): its element's id, the datum, and the hold a comment box standing in it
   offers as a second send. The widget's host collects those reports (`WidgetOutlets`,
   which `WidgetHost` mounts, host/widget-host.ts) and holds them under the widget's id
   (`outletsOf`), for as long as the outlets stand. So an outlet offers exactly while
   the widget draws it: a widget that shows a datum's threads only in some states, as a
   diff shows none on a line of a file the reader closed, offers no outlet there, and the
   margin lists the thread. A widget offers one outlet for each datum it shows threads
   on; where it draws two for one datum, one of them takes its threads. An outlet a page
   script moves or takes away while the widget still draws it stays offered, since Leaf
   serves what its views draw: Leaf draws its threads where the outlet went, or nowhere
   on the page once it has gone, and Threads still opens them.

   A thread is placed in an outlet when that outlet offers its target and placement finds
   that target exactly: the widget itself, for a thread anchored to the widget's element
   and nothing inside it (shared/thread-readings.js, `outletOf`), or a datum the widget
   projects, which an agent's quote can name by its words alone
   (readings/anchor-resolution.js, `quoteInData`). Any other quote and a visual part of a
   widget stay the margin's. The comment box being written on such a target stands in the
   same outlet (`anchoredCommentBoxOutlet`).

   Only a widget of the page offers outlets: an anchor names its section by an id of the
   page, so a widget in an agent's message has no place of its own for one to name. A
   page widget that draws `ThreadCards` with no id fails, once, since no thread could
   name it (`WidgetOutlets`). An exported page offers none, as it places no thread. */
import {
  Atom,
  Component,
  Effect,
  Equal,
  Html,
  Schema,
  Stream,
  Subscription,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import { followKeys, invalidateKeys, type AtomRead } from "../../base/state-atom.js";
import { contents } from "../../lib/effect-helpers.js";
import { outletOf } from "../../shared/thread-readings.js";
import { HostAvailable, runtimeAtoms } from "../../state/context.js";
import { threadOutlet } from "../../state/thread/model.js";
import { draftsAtom } from "../draft-editors.js";
import { draftAnchor } from "../drafts.js";
import { placedThread, pendingPlacement, savedDraftPlace } from "./anchor-placement.js";
import { threadCollectionAtom } from "./state.js";
import type { ResolvedTarget } from "../../readings/resolved-target.js";
import type { Anchor } from "../../../types/domain.js";
import type { ThreadRecord } from "./workflow.js";

/** What an outlet offers: the id its element wears, the datum whose threads it shows,
 *  or null for the widget's own, and the hold label a comment box seated in it offers. */
export const CardsOffer = Schema.Struct({
  outlet: Schema.String,
  item: Schema.NullOr(Schema.String),
  hold: Schema.NullOr(Schema.String),
});
export type CardsOffer = typeof CardsOffer.Type;
/** What a primary thread view's part offers (annotations/thread-widgets.ts, `ThreadPart`; primary-reader.js):
 *  an id of its own, and the part of a thread, by the thread's key, it draws: the whole
 *  thread, one message of it, by the message's key, or its reply box. */
const PartOffer = Schema.Struct({
  outlet: Schema.String,
  part: Schema.Literals(["thread", "message", "reply"]),
  thread: Schema.String,
  message: Schema.NullOr(Schema.String),
});
export type PartOffer = typeof PartOffer.Type;
/** What a widget's `<ThreadMark />` offers (annotations/thread-widgets.ts): the id its outlet wears.
 *  Widget-level threads and drafts stand on the mark instead of the margin rail,
 *  opening Leaf's thread card or comment box from that button. */
const MarkOffer = Schema.Struct({
  kind: Schema.Literal("mark"),
  outlet: Schema.String,
});
type MarkOffer = typeof MarkOffer.Type;
// What an outlet offers: threads about a widget's target, a part of one thread, or a
// widget mark that owns a target's thread indicator and opener.
const OutletOffer = Schema.Union([CardsOffer, PartOffer, MarkOffer]);
type OutletOffer = typeof OutletOffer.Type;
type Offers = readonly OutletOffer[];
const isPart = (offer: OutletOffer): offer is PartOffer => "part" in offer;
const isMark = (offer: OutletOffer): offer is MarkOffer =>
  "kind" in offer && offer.kind === "mark";
const isCards = (offer: OutletOffer): offer is CardsOffer =>
  !isPart(offer) && !isMark(offer);

/** The outlets a view's subtree draws, which an outlet reports to: a page widget's seat
 *  (`WidgetOutlets`). Its shared value is the page widget's id (`""` when unnamed, `null`
 *  for a widget in a thread message). */
export const ThreadOutlets = Component.sharedKey({
  name: "ThreadOutlets",
  schema: Schema.NullOr(Schema.String),
  reports: OutletOffer,
});

const NONE: Offers = Object.freeze([]);
// What a seat offers now, or withdraws with none. A widget's outlets are its newest
// seat's, so one that leaves as a newer seat stands under the same id, as a revision's
// does, withdraws none of the newer seat's.
type Offering = Readonly<{ seat: string; offers: Offers }>;
/** The outlets each page widget's seat holds, by the widget's id; written with an
 *  `Offering`. */
export const widgetOutletsAtom = Atom.family((_widget: string) => {
  const held: Atom.Writable<Offering, Offering> = Atom.writable(
    (): Offering => ({ seat: "", offers: NONE }),
    (ctx, offering: Offering) => {
      if (offering.offers.length || ctx.get(held).seat === offering.seat)
        Atom.batch(() => ctx.setSelf(offering));
    },
  ).pipe(Atom.keepAlive);
  return held;
});
const OutletOffers = UiAtom.family(widgetOutletsAtom, {
  name: "OutletOffers",
});
const outletsAtom = Atom.family((widget: string) =>
  Atom.make((get): Offers => get(widgetOutletsAtom(widget)).offers).pipe(
    Atom.withEquality(Equal.equals),
  ),
);
// The first outlet offered for each datum the widget draws, and for the widget itself
// (null).
const byDatumAtom = Atom.family((widget: string) =>
  Atom.make((get) => {
    const byDatum = new Map<string | null, CardsOffer>();
    for (const offer of get(outletsAtom(widget)))
      if (isCards(offer) && !byDatum.has(offer.item)) byDatum.set(offer.item, offer);
    return byDatum as ReadonlyMap<string | null, CardsOffer>;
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
 *  through `get`, which say what its primary thread view draws. */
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
export const WidgetOutlets = Html.component({
  name: "ThreadOutlets",
  props: Schema.Struct({
    widget: Schema.NullOr(Schema.String),
    seat: Schema.String,
  }),
  model: Schema.Struct({ unnamed: Schema.Boolean }),
  message: OutletsMessage,
  events: OutletsEvents,
  reads: { hostAvailable: HostAvailable },
  shares: {
    key: ThreadOutlets,
    value: ({ props: { widget } }) => widget,
    schema: Schema.NullOr(Schema.String),
    collects: { schema: OutletOffer, onChange: () => OutletsMessage.Reported() },
  },
}).make({
  init: () => ({ unnamed: false }),
  update: {
    Reported: ($) => {
      const { widget, seat } = $.props;
      if (widget === null || !$.reads.hostAvailable) return $.model;
      if (widget === "")
        return $.collected.length && !$.model.unnamed
          ? $.set({ unnamed: true }).emit(OutletsEvents.Unnamed())
          : $.model;
      return $.run(OutletOffers.set(widget, { seat, offers: $.collected }));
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
function matchesOutlet(
  anchor: Anchor,
  placement: Partial<ResolvedTarget> | null | undefined,
  seat: string | null,
) {
  if (placement?.status !== "exact") return false;
  if (placement.datumElement) return true;
  return !anchor.item && seat === anchor.element && placement.kind === "element";
}
/** The datum `anchor` stands on: the one it names, or the one placement found an agent's
 *  quote in. */
export const datumOf = (
  anchor: Anchor,
  placement: Partial<ResolvedTarget> | null | undefined,
): string | null =>
  anchor.item ?? placement?.datumElement?.getAttribute("data-lf-item") ?? null;

/** The outlet that draws `thread`, read through `get`: the offer for its target, where
 *  placement finds that target exactly. */
export function outletForThread(
  get: AtomRead,
  thread: ThreadRecord,
): CardsOffer | null {
  const anchor = thread.anchor;
  const widget = anchor?.element;
  if (!anchor || !widget || !get(runtimeAtoms.hostAvailable)) return null;
  const placement = placedThread(get, thread.id);
  const offer = outletsOf(get, widget).get(datumOf(anchor, placement));
  return offer && matchesOutlet(anchor, placement, threadOutlet(thread)) ? offer : null;
}

/** The outlet that draws each seated thread, by the thread's id, read through `get`. */
export const outletThreadsAtom = Atom.make((get) => {
  const seated = new Map<string, CardsOffer>();
  for (const thread of get(threadCollectionAtom).threads) {
    const offer = outletForThread(get, thread);
    if (offer) seated.set(thread.id, offer);
  }
  return seated as ReadonlyMap<string, CardsOffer>;
}).pipe(Atom.withEquality(Equal.equals));

/** The outlet the comment box being written on `composing` stands in, read through
 *  `get`: the offer for its target, where placement finds it exactly. */
export function anchoredCommentBoxOutlet(
  get: AtomRead,
  composing: { anchor: Anchor; about: string | null } | null,
): CardsOffer | null {
  const anchor = composing?.anchor;
  const widget = anchor?.element;
  if (!anchor || !widget || !get(runtimeAtoms.hostAvailable)) return null;
  const offer = outletsOf(get, widget).get(anchor.item ?? null);
  return offer && matchesOutlet(anchor, pendingPlacement(get), outletOf(composing))
    ? offer
    : null;
}

// The `<ThreadMark />` outlet owning a widget-level target when no inline `ThreadCards`
// outlet claims it and placement finds that widget exactly.
function markedOffer(
  get: AtomRead,
  anchor: Anchor | null | undefined,
  placement: Partial<ResolvedTarget> | null | undefined,
  seat: string | null,
): MarkOffer | null {
  const widget = anchor?.element;
  if (!anchor || !widget || anchor.item) return null;
  if (outletsOf(get, widget).has(null)) return null;
  const offer = markOf(get, widget);
  return offer && matchesOutlet(anchor, placement, seat) ? offer : null;
}

/** DOM id of Leaf's floating thread card, shared by margin rows and `<ThreadMark />`
 *  so each disclosure opener names the same `aria-controls` target. */
export const THREAD_CARD = "lf-margin-preview";

/** The `<ThreadMark />` outlet owning each widget-marked thread, by thread id. */
export const markedThreadsAtom = Atom.make((get) => {
  const marked = new Map<string, MarkOffer>();
  if (!get(runtimeAtoms.hostAvailable)) return marked as ReadonlyMap<string, MarkOffer>;
  const seated = get(outletThreadsAtom);
  for (const thread of get(threadCollectionAtom).threads) {
    if (seated.has(thread.id)) continue;
    const offer = markedOffer(
      get,
      thread.anchor,
      placedThread(get, thread.id),
      threadOutlet(thread),
    );
    if (offer) marked.set(thread.id, offer);
  }
  return marked as ReadonlyMap<string, MarkOffer>;
}).pipe(Atom.withEquality(Equal.equals));

/** The `<ThreadMark />` outlet owning each active new-comment draft (open or put away),
 *  by draft context. */
export const markedDraftsAtom = Atom.make((get) => {
  const marked = new Map<string, MarkOffer>();
  if (!get(runtimeAtoms.hostAvailable)) return marked as ReadonlyMap<string, MarkOffer>;
  for (const draft of get(draftsAtom)) {
    const anchor = draftAnchor(draft);
    const offer = markedOffer(
      get,
      anchor,
      savedDraftPlace(get, draft.context),
      outletOf({ anchor, about: null }),
    );
    if (offer) marked.set(draft.context, offer);
  }
  return marked as ReadonlyMap<string, MarkOffer>;
}).pipe(Atom.withEquality(Equal.equals));

// Live `<ThreadMark />` buttons, registered while mounted so the margin card hangs from
// and hands focus back to the widget's mark rather than a duplicate margin row.
const markControls = new Map<string, HTMLElement>();
const markControlKey = (outlet: string) => `thread-mark:${outlet}`;
/** Registers a `<ThreadMark />` button with the live mark directory while mounted. */
export const registerMarkControl = (
  outlet: string,
  node: HTMLElement,
  mounted: boolean,
) => {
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
