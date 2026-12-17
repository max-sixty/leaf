/* Contributed controls inside thread messages.

   A contribution whose target stands in a Thread, inside Leaf's chrome, has no margin
   there: the drawing of the message that holds the widget contributing it draws its
   controls in a group right after the widget, whichever annotation presentation the
   page selects. The widget's seat draws the group beside the widget
   (host/widget-seat.js, `Seat`), so the group comes and goes with the widget and the
   message's view stays the one owner of its tree. The group draws the controls of the
   contributions whose source is that widget as that drawing drew it (`seated`), faces
   included (`entryFace`), as the margin's rail draws its own; with none, it draws no
   element, so it takes no place among the message's blocks.

   Each control stands as its contribution's inline control for its entry while it is
   drawn (features/contribution-controls.js, `standContributionControl`), so a user on
   one follows its entry to the margin when the target moves to the page, and back, and
   a focus asked for the entry lands on it. */
import {
  Atom,
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Option,
  Renderer,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { kindWord } from "../readings/addressable-names.js";
import { compareContributions, spokenSubject } from "../base/contribution-model.js";
import { drawnFrom, inChrome, MESSAGE_DRAWING } from "../base/ui-marks.js";
import { closestAcross } from "../lib/shadow-tree.js";
import { contents } from "../lib/effect-helpers.js";
import { pressAttributes, offerAttributes } from "../lib/controls.js";
import { actionClass } from "../lib/control-faces.js";
import { SourceElementRef } from "../readings/seat.js";
import { contributionEntries, followContributions } from "./contributions.js";
import { annotationInventory } from "./annotation-inventory.js";
import {
  contributionHostTag,
  entryFace,
  presentContributionHost,
  presentContributionReceipts,
  pressContributionControl,
  standContributionControl,
} from "./contribution-controls.js";
import type { OwnedEntry } from "../base/contribution-model.js";
import type { ContributionOffer, ContributionSource } from "./contributions.js";

// What one widget's group draws: the widget, as the margin names a target
// (`targetPath`) and as a listener hears it, and each contribution's latest reading, in
// the group's order.
type Seat = {
  readonly widget: string;
  readonly label: string;
  readonly offers: readonly ContributionOffer[];
};

// The key of one widget as one drawing of a message drew it: the drawing, and the
// widget's Source.
const seatKey = (drawing: string, node: string) => JSON.stringify([drawing, node]);

// Every widget's group, by `seatKey`: the contributions showing an entry whose target
// stands in a Thread, each under the widget its source is, those that stand before the
// rest (`side`) first.
const seatsAtom = Atom.make((get) => {
  followContributions(get);
  const grouped = new Map<string, { widget: Element; offers: ContributionSource[] }>();
  for (const offered of contributionEntries()) {
    const target = offered.target();
    const widget = offered.source();
    const node = widget && drawnFrom(widget);
    const drawing =
      widget && closestAcross(widget, `[${MESSAGE_DRAWING}]`)?.getAttribute(MESSAGE_DRAWING);
    if (
      !node ||
      !drawing ||
      !target?.isConnected ||
      !inChrome(target) ||
      !offered.reading.entries.some((entry) => entry.visible)
    )
      continue;
    const key = seatKey(drawing, node.key);
    const seat = grouped.get(key) ?? { widget, offers: [] };
    seat.offers.push(offered);
    grouped.set(key, seat);
  }
  const seats = new Map<string, Seat>();
  for (const [key, { widget, offers }] of grouped) {
    const side = (side: "before" | "after") =>
      offers
        .filter((offered) => offered.reading.side === side)
        .map((offered) => offered.model)
        .sort(compareContributions);
    seats.set(key, {
      widget: widget.id || annotationInventory.targetPath(widget),
      label: `Actions for ${spokenSubject(kindWord(widget))}`,
      offers: [...side("before"), ...side("after")],
    });
  }
  return seats;
});

const sameSeat = (a: Seat | null, b: Seat | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.widget === b.widget &&
    a.label === b.label &&
    a.offers.length === b.offers.length &&
    a.offers.every((offer, index) => offer === b.offers[index]));

// One widget's group, by `seatKey`, read again only where it changes.
const seated = Atom.family((key: string) =>
  Atom.make((get) => get(seatsAtom).get(key) ?? null).pipe(Atom.withEquality(sameSeat)),
);
const Seated = UiAtom.family(seated, { name: "InlineContributions.seat" });

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null;
const Declared = Schema.declare(isObject);

// The id a control's element wears, which a disclosure among its entries names in
// `aria-controls`.
const controlDomId = (seat: string, record: { owner: string; key: string }) =>
  `lf-inline-control-${encodeURIComponent(JSON.stringify([seat, record.owner, record.key]))}`;
const controlId = (record: { owner: string; key: string }) =>
  JSON.stringify([record.owner, record.key]);

const ControlRef = Html.ref("InlineContributions.control", "button");

// The contribution owner's host attributes and receipt on a control, before the draw
// commits so a landing in that draw finds them, and the control standing as the
// contribution's inline control for its entry while it is drawn.
const PresentControl = Mount.make(
  "InlineContributions.control",
  {
    args: { offer: Declared, record: Declared, related: Schema.Array(Schema.String) },
    beforeCommit: true,
  },
  (control: HTMLElement, _first, changes) =>
    standContributionControl("inline", control, changes, (args) => {
      const record = args.record as OwnedEntry;
      presentContributionHost(control, record, { relatedControlIds: args.related });
      presentContributionReceipts(control, record.workflowReceipt, false);
      return { offered: (args.offer as ContributionOffer).source(), key: record.key };
    }),
);

// A press on a control: its contribution's activation, with the node pressed.
const Press = Command.make(
  "InlineContributions.press",
  { args: { id: Schema.String } },
  ({ id }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const control = Option.getOrNull(yield* refs.lookup(ControlRef.at(id)));
      if (control) pressContributionControl(control);
      return Component.noop;
    }),
);

const Message = UiSchema.TaggedEnum({ Pressed: { id: Schema.String } });

/** The group of controls a widget in a thread message draws right after itself, for the
 *  widget `node` as the drawing `drawing` drew it. */
export const InlineContributions = Html.component({
  name: "InlineContributions",
  props: Schema.Struct({ node: SourceElementRef, drawing: Schema.String }),
  model: Schema.Null,
  message: Message,
  reads: {
    seat: {
      provider: Seated,
      select: (_model, props) => seatKey(props.drawing, props.node.key),
    },
  },
}).make({
  init: () => null,
  update: { Pressed: ($, { id }) => $.run(Press.make({ id })) },
  view: (h) => {
    const seat = h.reads.seat;
    if (!seat) return contents(h, []);
    const key = seatKey(h.props.drawing, h.props.node.key);
    const drawn = seat.offers.flatMap((offer) =>
      offer.reading.entries
        .filter((entry) => entry.visible)
        .map((record) => ({ offer, record: record as OwnedEntry })),
    );
    const shown = new Set(drawn.map(({ record }) => controlId(record)));
    return h.div
      .class("lf-ui lf-margin-inline")
      .attrs({
        "data-lf-gen": "1",
        role: "group",
        "data-lf-margin-for": seat.widget,
        "aria-label": seat.label,
      })
      .children(
        drawn.map(({ offer, record }) => {
          const id = controlId(record);
          const present = PresentControl({
            offer,
            record,
            // The entries it relates to that the group draws.
            related:
              record.relation?.kind === "entries"
                ? record.relation.keys
                    .map((related) => ({ owner: record.owner, key: related }))
                    .filter((related) => shown.has(controlId(related)))
                    .map((related) => controlDomId(key, related))
                : [],
          });
          const face = entryFace(h, record);
          const attrs = { id: controlDomId(key, record) };
          // A status presses nothing.
          return contributionHostTag(record) === "span"
            ? h.span
                .key(id)
                .attrs(offerAttributes("span", actionClass("entry", "lf-margin-entry")))
                .attrs(attrs)
                .onMount(present)
                .children(face)
            : h.button
                .key(id)
                .ref(ControlRef.at(id))
                .attrs(pressAttributes("entry", "lf-margin-entry"))
                .attrs(attrs)
                .on("click", Message.Pressed({ id }))
                .onMount(present)
                .children(face);
        }),
      );
  },
});
