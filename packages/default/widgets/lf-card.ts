/* lf-card: one card on a board, and the controls Leaf draws inside it: its grip and,
   where a phone shows them, the buttons that move it to another column. The card's
   words are the author's and stay where the author wrote them. The card draws on both
   sides of them, so in a shadow root of its own (browser/AGENTS.md, "Renderers"): the
   grip before them, as it stands in the card's top corner, and the buttons after them,
   below its prose; the root's slot shows the words in place. The board tells each card
   its face (the `face` property) as a
   host sets `state`, and makes every move (lf-board.js); a card draws what it is told
   and records nothing itself.

   The grip is a symbol (controls.js) whose keys are the board's: the face carries the
   grip's rows, which read the board as it stands when a key is pressed, and the card
   seats them on the grip, the one node they belong to (lf-board.js, "Keys"). A press of
   the grip or of a destination button, which names its column
   (`data-lf-board-target`), is the board's to hear.

   A card whose `shows` names another widget is a view of the pick that widget holds as
   its `choice`, which the card binds as an input, so Leaf sets it on `choice` as the
   pick moves. The card says `change` on itself each time it does, as a form control
   says its value moved, so its board reads its cards again and stands the card in the
   column the pick names. The card's owner is the widget its binding reads: the one
   `shows` named when Leaf first set `choice`, the moment Leaf captured the binding
   (host/data.js), so a drop asks the widget whose choice the card shows even after a
   script rewrites `shows` (`ownerOf`). A card whose binding finds no widget shows no
   choice and can't be moved. */
import { Component, Effect, Html, Mount, Schema, Stream } from "/vendor/effect-ui.js";
import { defineWidget, widgetProps } from "/runtime/effect-widget.js";
import {
  offerActionElement,
  offerAttributes,
  pressAttributes,
} from "/runtime/lib/controls.js";
import { PRESS } from "/runtime/lib/keys.js";

/** What a card shows of its board: its name and the column it stands in, which name
 *  its grip; whether it can move now and whether the user holds it; the grip's keys;
 *  and each column of the board, which its phone buttons name and offer where the
 *  card can go there. */
export const CardFace = Schema.Struct({
  title: Schema.String,
  column: Schema.String,
  movable: Schema.Boolean,
  held: Schema.Boolean,
  // The grip's command rows, which the board makes once for each card.
  rows: Schema.Any,
  destinations: Schema.Array(
    Schema.Struct({
      column: Schema.String,
      label: Schema.String,
      offered: Schema.Boolean,
    }),
  ),
});
export type CardFace = typeof CardFace.Type;

// The id each card's `shows` held as Leaf first set its `choice` (the header).
const owners = new WeakMap<Element, string | null>();

/** The id of the widget whose `choice` `card` shows, or null. */
export const ownerOf = (card: Element) =>
  owners.has(card) ? (owners.get(card) ?? null) : card.getAttribute("shows") || null;

/** The card whose root holds `control`, one of the controls a card draws, or null. */
export const cardHolding = (control: Element) => {
  const root = control.getRootNode();
  return root instanceof ShadowRoot && root.host.localName === "lf-card"
    ? (root.host as HTMLElement)
    : null;
};

/** The grip `card` draws, once its board has given it a face. */
export const gripOf = (card: Element) =>
  card.shadowRoot?.querySelector<HTMLElement>(".lf-grip") ?? null;

// The grip says the drag, as its description and under its name in its preview; the
// keys that grab it are its rows' own, its activation, which a control's preview leaves
// out, so the grip names them as key chips beside its name, which a finger never sees,
// and its `aria-keyshortcuts` names them for a screen reader. Held, the card is moving,
// so the grip says nothing over it until it drops.
const DRAG = "Drag to move";
const gripPreview = () => ({ keys: PRESS.map((binding) => [binding]), detail: [DRAG] });
const heldPreview = () => false;

// The grip wears the symbol role's face, which a view's attributes can't draw
// (controls.js, `pressAttributes`), names its card where it stands, and carries the
// rows its face gives it. Its rows read whether the card can move and is held, so the
// grip says `lf-commands` as either changes, and `lf-preview` as the card is taken up
// or put down.
const OfferGrip = Mount.make(
  "OfferGrip",
  {
    args: {
      name: Schema.String,
      held: Schema.Boolean,
      movable: Schema.Boolean,
      rows: Schema.Any,
    },
  },
  (grip: HTMLButtonElement, _args, changes) => {
    let held: boolean | undefined;
    return Stream.runForEach(changes, (args) =>
      Effect.sync(() => {
        offerActionElement(grip, "symbol", "lf-grip", args.name, { action: "move" });
        if (grip.lfCommands?.rows !== args.rows)
          grip.lfCommands = { title: "On a card grip", rows: args.rows };
        grip.dispatchEvent(
          new CustomEvent("lf-commands", { bubbles: true, composed: true }),
        );
        if (held !== undefined && held !== args.held)
          grip.dispatchEvent(
            new CustomEvent("lf-preview", { bubbles: true, composed: true }),
          );
        held = args.held;
      }),
    ).pipe(Effect.as(Component.noop));
  },
);

// Says `change` on the card each time Leaf sets its `choice`, keeping the id its
// binding read.
const SaysChoice = Mount.make(
  "SaysChoice",
  { args: { choice: Schema.Unknown } },
  (root: HTMLElement, _args, changes) => {
    const card = cardHolding(root);
    return Stream.runForEach(changes, ({ choice }) =>
      Effect.sync(() => {
        if (!card || choice === undefined) return;
        if (!owners.has(card)) owners.set(card, card.getAttribute("shows") || null);
        card.dispatchEvent(new Event("change"));
      }),
    ).pipe(Effect.as(Component.noop));
  },
);

export const Card = Html.component({
  name: "Card",
  props: Schema.Struct({
    ...widgetProps,
    face: Schema.optional(CardFace),
    choice: Schema.optional(Schema.Unknown),
  }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const { face, choice } = h.props;
    return h.div
      .style({ display: "contents" })
      .onMount(SaysChoice({ choice }))
      .children(
        face
          ? h.button
              .key("grip")
              // A revision that rewrites any card replaces the board, and a user on
              // this grip is on the same card's grip in the replacement
              // (records/carry.js).
              .attr("data-lf-carry", "grip")
              .attr("aria-description", DRAG)
              .attr("aria-disabled", String(!face.movable))
              .attr("tabindex", face.movable ? "0" : "-1")
              .prop("lfPreview", face.held ? heldPreview : gripPreview)
              .onMount(
                OfferGrip({
                  name: `Move: ${face.title} — ${face.column}`,
                  held: face.held,
                  movable: face.movable,
                  rows: face.rows,
                }),
              )
          : null,
        h.slot.key("words"),
        // A button for every column, hidden where the card can't go now, so a move
        // changes only which buttons show and the page's words stay as they were.
        face?.destinations.length
          ? h.div
              .key("destinations")
              .attrs(offerAttributes("div", "lf-board-destinations"))
              .attr("hidden", face.destinations.some((d) => d.offered) ? undefined : "")
              .attr("role", "group")
              .attr("aria-label", `Move ${face.title} to`)
              .children(
                h.span
                  .class("lf-board-destinations-label")
                  .attr("data-lf-gen", "1")
                  .children("Move to"),
                ...face.destinations.map(({ column, label, offered }) =>
                  h.button
                    .key(column)
                    .attrs(pressAttributes("word", "lf-board-destination"))
                    .attr("hidden", offered ? undefined : "")
                    .attr("data-lf-board-target", column)
                    .attr("aria-label", `Move ${face.title} to ${label}`)
                    .attr("disabled", face.movable ? undefined : "")
                    .children(label),
                ),
              )
          : null,
      );
  },
});

defineWidget("lf-card", Card, { shadow: true, properties: ["face", "choice"] });
