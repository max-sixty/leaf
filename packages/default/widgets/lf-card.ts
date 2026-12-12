/* lf-card: one card on a board, and the controls Leaf draws inside it: its grip and,
   where a phone shows them, the buttons that move it to another column. The card's
   words are the author's, drawn directly via `contents` and `drawSource` between the
   grip (before) and the phone move buttons (after).

   The enclosing `lf-board` wraps each card in a `BoardCardShare` scope that hands the
   card its pure-data `CardFace` (title, column, movability, held state, key availability,
   and phone destination buttons), receives keyboard and button move messages up via
   `$.send(BoardCardShare, ...)`, and collects the card's bound `choice` input (when the
   card carries `shows`). A card records nothing itself. */
import {
  Command,
  Component,
  Effect,
  Html,
  Option,
  Renderer,
  Schema,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  Contribute,
  defineWidget,
  drawSource,
  InputReading,
  widgetProps,
  type DrawnRow,
} from "/runtime/effect-widget.js";
import { actionPress, offerAttributes } from "/runtime/lib/controls.js";
import { contents } from "/runtime/lib/effect-helpers.js";
import { PRESS, rowArrows } from "/runtime/lib/keys.js";

/** A `choice` value, as the registry's `$data.contracts` declares it. */
export const Choice = Schema.Struct({
  value: Schema.String,
  options: Schema.Array(Schema.Struct({ value: Schema.String, label: Schema.String })),
  disabled: Schema.Boolean,
});
export type Choice = typeof Choice.Type;

/** Which of a card's grip rows the board's drawing makes available. */
export const CardOpen = Schema.Struct({
  grab: Schema.Boolean,
  held: Schema.Boolean,
  cancel: Schema.Boolean,
});
export type CardOpen = typeof CardOpen.Type;

/** What a card shows of its board: its id, title and current column; whether it can move
 *  now and whether the user holds it; whether it shows another widget's choice; which
 *  grip key rows are available; and each column of the board for phone move buttons. */
export const CardFace = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  column: Schema.String,
  movable: Schema.Boolean,
  held: Schema.Boolean,
  shows: Schema.Boolean,
  rtl: Schema.Boolean,
  open: CardOpen,
  destinations: Schema.Array(
    Schema.Struct({
      column: Schema.String,
      label: Schema.String,
      offered: Schema.Boolean,
    }),
  ),
});
export type CardFace = typeof CardFace.Type;

/** What a card reports up to its enclosing `BoardCardShare` scope. */
export const CardChoiceReport = Schema.Struct({
  id: Schema.String,
  shows: Schema.NullOr(Schema.String),
  choice: Schema.NullOr(Choice),
});
export type CardChoiceReport = typeof CardChoiceReport.Type;

/** Messages a card sends up to its enclosing board through `BoardCardShare`. */
export const BoardCardMessage = UiSchema.TaggedEnum({
  PressedGrab: { card: Schema.String },
  PressedStep: { column: Schema.Number, row: Schema.Number, crosses: Schema.Boolean },
  PressedDrop: {},
  PressedCancel: {},
  PressedDestination: { card: Schema.String, column: Schema.String },
});
export type BoardCardMessage = typeof BoardCardMessage.Type;

/** Share key provided by `lf-board` around each `<lf-card>` (`Component.childMany`). */
export const BoardCardShare = Component.sharedKey({
  name: "BoardCard",
  schema: Schema.NullOr(CardFace),
  message: BoardCardMessage,
  receives: [
    "PressedGrab",
    "PressedStep",
    "PressedDrop",
    "PressedCancel",
    "PressedDestination",
  ],
  reports: CardChoiceReport,
});

/** Direct `<lf-column>` elements owned by `board`, excluding nested boards. */
export const boardColumnsOf = (board: Element) => [
  ...board.querySelectorAll<HTMLElement>(":scope > [data-lf-authored] > lf-column"),
];

/** The card that drew `control`, one of the controls a card draws, or null. */
export const cardHolding = (control: Element) =>
  control.closest<HTMLElement>("lf-card");

/** The grip `card` draws, once its board has given it a face. */
export const gripOf = (card: Element) =>
  card.querySelector<HTMLElement>(":scope > .lf-grip");

// Whether the column a row step past the end of `card`'s column points at stands on
// that side of it, as it does where the board stacks its columns; side by side,
// nothing stands there and the card stays.
function stacked(card: HTMLElement, row: number) {
  const column = card.parentElement;
  const board = column?.closest("lf-board");
  const columns = board ? boardColumnsOf(board) : [];
  const beside = column && columns[columns.indexOf(column as HTMLElement) + row];
  if (!column || !beside) return false;
  const here = column.getBoundingClientRect();
  const there = beside.getBoundingClientRect();
  return row > 0 ? there.top >= here.bottom - 1 : there.bottom <= here.top + 1;
}

// The two ways to grab the card, as the grip's description and under its name in its
// tooltip. A press on a button says no key of its own there, so the words name it.
const GRAB = "Drag to move, or press Enter";

const GripRef = Html.ref("Card.grip", "button");

const CardMessage = UiSchema.TaggedEnum({
  PressedGrab: {},
  PressedArrow: { binding: Schema.String },
  ResolvedStep: { column: Schema.Number, row: Schema.Number, crosses: Schema.Boolean },
  PressedDrop: {},
  PressedCancel: {},
  PressedDestination: { column: Schema.String },
});
type CardMsg = typeof CardMessage.Type;

const arrowMessage = (binding: string) => CardMessage.PressedArrow({ binding });

const ResolveArrow = Command.make(
  "CardResolveArrow",
  { args: { binding: Schema.String } },
  ({ binding }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const grip = Option.getOrNull(yield* refs.lookup(GripRef));
      const card = grip && cardHolding(grip);
      const board = card?.closest("lf-board");
      const [back, ahead] = board ? rowArrows(board) : ["ArrowLeft", "ArrowRight"];
      const row = binding === "ArrowUp" ? -1 : binding === "ArrowDown" ? 1 : 0;
      const column = binding === back ? -1 : binding === ahead ? 1 : 0;
      const crosses = Boolean(row) && Boolean(card && stacked(card, row));
      return CardMessage.ResolvedStep({ column, row, crosses });
    }),
);

const gripRows = (face: CardFace): readonly DrawnRow<CardMsg>[] => {
  const back = face.rtl ? "ArrowRight" : "ArrowLeft";
  const columnTitle = (binding: string) =>
    `Move it to the ${binding === back ? "previous" : "next"} column`;
  // A card showing a choice only changes column, so it has no up or down.
  const routes = [
    { id: "board.move-up", binding: "ArrowUp", title: "Move it up" },
    { id: "board.move-down", binding: "ArrowDown", title: "Move it down" },
    { id: "board.move-left", binding: "ArrowLeft", title: columnTitle("ArrowLeft") },
    { id: "board.move-right", binding: "ArrowRight", title: columnTitle("ArrowRight") },
  ].slice(face.shows ? 2 : 0);
  return [
    {
      id: "board.grab",
      keys: PRESS,
      title: "grab the card",
      when: face.open.grab,
      message: CardMessage.PressedGrab(),
    },
    {
      id: "board.move",
      keys: routes.map((route) => route.binding),
      routes,
      label: "arrows",
      title: "move",
      when: face.open.held,
      repeat: true,
      // The card goes where it is moved, and the view and the user with it.
      travels: true,
      message: arrowMessage,
    },
    {
      id: "board.drop",
      keys: PRESS,
      title: "drop",
      when: face.open.held,
      message: CardMessage.PressedDrop(),
    },
    {
      id: "board.cancel",
      keys: ["Escape"],
      title: "cancel the move",
      travels: true,
      when: face.open.cancel,
      message: CardMessage.PressedCancel(),
    },
  ];
};

export const Card = Html.component({
  name: "Card",
  props: Schema.Struct({
    ...widgetProps,
    choice: Schema.optional(InputReading<Choice>()),
  }),
  model: Schema.Null,
  message: CardMessage,
  reads: {
    face: {
      provider: BoardCardShare,
      optional: true,
      report: (_model, props): CardChoiceReport => ({
        id: props.id ?? "",
        shows: props.attrs?.shows || null,
        choice: props.choice?.value ?? null,
      }),
    },
  },
}).make({
  init: () => null,
  update: {
    PressedGrab: ($) => {
      const card = $.props.id ?? "";
      return card
        ? $.send(BoardCardShare, BoardCardMessage.PressedGrab({ card }))
        : $.model;
    },
    PressedArrow: ($, { binding }) => $.run(ResolveArrow.make({ binding })),
    ResolvedStep: ($, step) =>
      $.send(BoardCardShare, BoardCardMessage.PressedStep(step)),
    PressedDrop: ($) => $.send(BoardCardShare, BoardCardMessage.PressedDrop()),
    PressedCancel: ($) => $.send(BoardCardShare, BoardCardMessage.PressedCancel()),
    PressedDestination: ($, { column }) => {
      const card = $.props.id ?? "";
      return card
        ? $.send(BoardCardShare, BoardCardMessage.PressedDestination({ card, column }))
        : $.model;
    },
  },
  view: (h) => {
    const face = h.reads.face ?? null;
    return contents(h, [
      // The grip wears the symbol role's face and names its card where it stands.
      face
        ? actionPress(
            h,
            "symbol",
            "lf-grip",
            `Move: ${face.title} — ${face.column}`,
            {
              action: "move",
              key: "grip",
              // Held, the card is moving, so the grip says nothing over it until it drops.
              name: face.held ? "" : undefined,
              detail: [!face.held && GRAB],
            },
            (press) =>
              press
                .ref(GripRef)
                // A page styles it as `lf-card [part~="grip"]`.
                .attr("part", "grip")
                // A revision that rewrites any card replaces the board, and a user on
                // this grip is on the same card's grip in the replacement
                // (records/carry.js).
                .attr("data-lf-carry", "grip")
                .attr("aria-description", GRAB)
                .attr("aria-disabled", face.movable ? "false" : "true")
                .attr("tabindex", face.movable ? "0" : "-1")
                .onMount(
                  Contribute<CardMsg>({
                    keys: {
                      title: "On a card grip",
                      rows: gripRows(face),
                    },
                  }),
                ),
          )
        : null,
      ...drawSource(h, h.props.children ?? []),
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
              face.destinations.map(({ column, label, offered }) =>
                actionPress(
                  h,
                  "word",
                  "lf-board-destination",
                  undefined,
                  { key: column },
                  (press) =>
                    press
                      .attr("hidden", offered ? undefined : "")
                      .attr("data-lf-board-target", column)
                      .attr("aria-label", `Move ${face.title} to ${label}`)
                      .attr("disabled", face.movable ? undefined : "")
                      .on("click", CardMessage.PressedDestination({ column }))
                      .children(label),
                ),
              ),
            )
        : null,
    ]);
  },
});

export default defineWidget("lf-card", Card);
