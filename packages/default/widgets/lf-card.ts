/* lf-card: one card on a board, and the controls Leaf draws inside it: its grip and,
   where a phone shows them, the buttons that move it to another column. The card's
   words are the author's, drawn via `drawSource` inside `[data-lf-authored]` between
   the grip (before) and the phone move buttons (after).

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
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  Contribute,
  defineWidget,
  drawSource,
  widgetProps,
  type DrawnRow,
} from "/runtime/effect-widget.js";
import {
  actionPress,
  offerAttributes,
  pressAttributes,
} from "/runtime/lib/controls.js";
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
  ...board.querySelectorAll<HTMLElement>(
    ":scope > [data-lf-gen] > [data-lf-authored] > lf-column",
  ),
];

/** The card that drew `control`, one of the controls a card draws, or null. */
export const cardHolding = (control: Element) =>
  control.closest<HTMLElement>("lf-card");

/** The grip `card` draws, once its board has given it a face: in the box its view
 *  draws, short of the author's words it holds (`[data-lf-authored]`). */
export const gripOf = (card: Element) =>
  card.querySelector<HTMLElement>(
    ":scope > [data-lf-gen] .lf-grip:not(:scope [data-lf-authored] *)",
  );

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

// The grip says the drag, as its description and under its name in its preview; the
// keys that grab it are its rows' own, its activation, which a control's preview leaves
// out, so the grip names them as key chips beside its name, which a finger never sees,
// and its `aria-keyshortcuts` names them for a screen reader. Held, the card is moving,
// so the grip says nothing over it until it drops.
const DRAG = "Drag to move";
const gripPreview = () => ({ keys: PRESS.map((binding) => [binding]), detail: [DRAG] });
const heldPreview = () => false;

const GripRef = Html.ref("Card.grip", "button");

const CardMessage = UiSchema.TaggedEnum({
  DetectedRtl: { rtl: Schema.Boolean },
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

// Dispatches `lf-preview` on the grip as the card is taken up or put down, since the
// grip previews nothing while the card moves, and detects RTL directionality once on
// mount so column arrow titles match text direction.
const GripWatch = Mount.makeStream(
  "CardGripWatch",
  { args: { held: Schema.Boolean } },
  (root: HTMLElement, _args, changes) =>
    Stream.callback<CardMsg>((queue) =>
      Effect.gen(function* () {
        const card = cardHolding(root);
        if (root.matches(":dir(rtl)"))
          Queue.offerUnsafe(queue, CardMessage.DetectedRtl({ rtl: true }));
        let saidHeld: boolean | null = null;
        yield* Stream.runForEach(changes, ({ held }) =>
          Effect.sync(() => {
            if (saidHeld !== null && saidHeld !== held && card) {
              gripOf(card)?.dispatchEvent(
                new CustomEvent("lf-preview", { bubbles: true, composed: true }),
              );
            }
            saidHeld = held;
          }),
        );
      }),
    ),
);

const gripRows = (face: CardFace, rtl: boolean): readonly DrawnRow<CardMsg>[] => {
  const back = rtl ? "ArrowRight" : "ArrowLeft";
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
    choice: Schema.optional(Schema.NullOr(Choice)),
  }),
  model: Schema.Struct({
    rtl: Schema.Boolean,
  }),
  message: CardMessage,
  reads: {
    face: {
      owner: BoardCardShare,
      optional: true,
      report: (_model, props): CardChoiceReport => ({
        id: props.id ?? "",
        shows: props.attrs?.shows || null,
        choice: props.choice ?? null,
      }),
    },
  },
}).make({
  init: () => ({ rtl: false }),
  update: {
    DetectedRtl: ($, { rtl }) => ($.model.rtl === rtl ? $.model : $.evolve({ rtl })),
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
  view: (h, model) => {
    const face = h.reads.face ?? null;
    return h.div
      .style({ display: "contents" })
      .onMount(GripWatch({ held: Boolean(face?.held) }))
      .children(
        // The grip wears the symbol role's face and names its card where it stands.
        face
          ? actionPress(
              h,
              "symbol",
              "lf-grip",
              `Move: ${face.title} — ${face.column}`,
              { action: "move" },
            )
              .ref(GripRef)
              .key("grip")
              // A page styles it as `lf-card [part~="grip"]`.
              .attr("part", "grip")
              // A revision that rewrites any card replaces the board, and a user on
              // this grip is on the same card's grip in the replacement
              // (records/carry.js).
              .attr("data-lf-carry", "grip")
              .attr("aria-description", DRAG)
              .attr("aria-disabled", face.movable ? "false" : "true")
              .attr("tabindex", face.movable ? "0" : "-1")
              .prop("lfPreview", face.held ? heldPreview : gripPreview)
              .onMount(
                Contribute<CardMsg>({
                  keys: {
                    title: "On a card grip",
                    rows: gripRows(face, model.rtl),
                  },
                }),
              )
          : null,
        h.div
          .key("words")
          .attr("data-lf-authored", "")
          .style({ display: "contents" })
          .children(drawSource(h, h.props.children ?? [])),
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
                  h.button
                    .key(column)
                    .attrs(pressAttributes("word", "lf-board-destination"))
                    .attr("hidden", offered ? undefined : "")
                    .attr("data-lf-board-target", column)
                    .attr("aria-label", `Move ${face.title} to ${label}`)
                    .attr("disabled", face.movable ? undefined : "")
                    .on("click", CardMessage.PressedDestination({ column }))
                    .children(label),
                ),
              )
          : null,
      );
  },
});

export default defineWidget("lf-card", Card);
