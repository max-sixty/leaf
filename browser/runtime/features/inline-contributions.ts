/* Contributed controls inside thread messages.

   A contribution whose target stands in a Thread, inside Leaf's chrome, has no margin
   there: the drawing of the message that holds the widget contributing it draws its
   controls in a group right after the widget, whichever annotation presentation the
   page selects. The widget's seat draws the group beside the widget
   (host/widget-seat.js, `Seat`), so the group comes and goes with the widget and the
   message's view stays the one owner of its tree. The group draws the controls of the
   contributions whose source is that widget as that drawing drew it (`seated`), faces
   and attributes included (`entryFace`, `entryAttributes`), as the margin's rail draws
   its own; with none, it draws no element, so it takes no place among the message's
   blocks.

   Each control stands as its contribution's inline control for its entry while it is
   drawn (features/contribution-controls.js, `standContributionControl`), so a user on
   one follows its entry to the margin when the target moves to the page, and back. A
   focus asked for one of the group's entries (`askedFocus`) lands from the group as the
   draw that stands its control commits (`LandAsked`). */
import {
  Atom,
  Command,
  Component,
  Effect,
  Html,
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
import { contributionEntries, followContributions } from "./contributions.js";
import { annotationInventory } from "./annotation-inventory.js";
import { agentAtom } from "../state/semantic-state.js";
import {
  AskedControlFocus,
  contributedControl,
  landAsked,
  pressContributionControl,
} from "./contribution-controls.js";
import type { ContributionOffer, ContributionSource } from "./contributions.js";

// What one widget's group draws: the widget, as the margin names a target
// (`targetPath`) and as a listener hears it, and each contribution's latest reading, in
// the group's order.
type Seat = {
  readonly widget: string;
  readonly label: string;
  readonly offers: readonly ContributionOffer[];
};

/** The key of one widget as one drawing of a message drew it, by the drawing and the
 *  key of the widget's Source, which its group is drawn for (`InlineContributions`). */
export const inlineGroupKey = (drawing: string, node: string) =>
  JSON.stringify([drawing, node]);

// Every widget's group, by `inlineGroupKey`: the contributions showing an entry whose target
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
      widget &&
      closestAcross(widget, `[${MESSAGE_DRAWING}]`)?.getAttribute(MESSAGE_DRAWING);
    if (
      !node ||
      !drawing ||
      !target?.isConnected ||
      !inChrome(target) ||
      !offered.reading.entries.some((entry) => entry.visible)
    )
      continue;
    const key = inlineGroupKey(drawing, node.key);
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

// One widget's group, by `inlineGroupKey`, read again only where it changes.
const seated = Atom.family((key: string) =>
  Atom.make((get) => get(seatsAtom).get(key) ?? null).pipe(Atom.withEquality(sameSeat)),
);
const Seated = UiAtom.family(seated, { name: "InlineContributions.seat" });

// The id a control's element wears, which a disclosure among its entries names in
// `aria-controls`.
const controlDomId = (seat: string, record: { owner: string; key: string }) =>
  `lf-inline-control-${encodeURIComponent(JSON.stringify([seat, record.owner, record.key]))}`;
const controlId = (record: { owner: string; key: string }) =>
  JSON.stringify([record.owner, record.key]);

const ControlRef = Html.ref("InlineContributions.control", "button");
// What the page calls its agent, which a receipt's words take.
const Agent = UiAtom.share(agentAtom, { name: "InlineContributions.agent" });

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

// Lands the focus a contribution asked for on the group's control for it, once the draw
// that stands that control has committed.
const LandAsked = Command.make("InlineContributions.landAsked", { args: {} }, () =>
  Effect.sync(() => {
    landAsked("inline");
    return Component.noop;
  }),
);

const Message = UiSchema.TaggedEnum({ Pressed: { id: Schema.String }, Asked: {} });

/** The group of controls a widget in a thread message draws right after itself, for the
 *  widget as one drawing of the message drew it (`seat`, `inlineGroupKey`). */
export const InlineContributions = Html.component({
  name: "InlineContributions",
  props: Schema.Struct({ seat: Schema.String }),
  model: Schema.Null,
  message: Message,
  reads: {
    seat: {
      provider: Seated,
      select: (_model, props) => props.seat,
    },
    agent: Agent,
    asked: {
      provider: AskedControlFocus,
      onChange: (asked) =>
        asked?.stands.some(({ surface }) => surface === "inline")
          ? Message.Asked()
          : undefined,
    },
  },
}).make({
  init: () => null,
  update: {
    Pressed: ($, { id }) => $.run(Press.make({ id })),
    // Only the group that draws the asked contribution lands it.
    Asked: ($) =>
      $.reads.seat?.offers.some(
        (offer) => offer.source() === $.reads.asked?.ask.offered,
      )
        ? $.run(LandAsked.make({}))
        : $.model,
  },
  view: (h) => {
    const seat = h.reads.seat;
    if (!seat) return contents(h, []);
    const key = h.props.seat;
    const drawn = seat.offers.flatMap((offer) =>
      offer.reading.entries
        .filter((entry) => entry.visible)
        .map((record) => ({ offer, record })),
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
          return contributedControl(h, {
            surface: "inline",
            offer,
            record,
            receipt: record.workflowReceipt ?? null,
            agent: h.reads.agent,
            id,
            attrs: { id: controlDomId(key, record) },
            related: (entry) =>
              shown.has(controlId(entry)) ? controlDomId(key, entry) : null,
            ref: ControlRef.at(id),
            pressed: Message.Pressed({ id }),
          });
        }),
      );
  },
});
