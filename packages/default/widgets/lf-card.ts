/* lf-card: one card on a board, and the controls Leaf draws inside it: its grip and,
   where a phone shows them, the buttons that move it to another column. The card draws
   its own `<lf-card>`, and the author's words in it via `drawSource`, between the grip
   (before) and the phone move buttons (after).

   The enclosing `lf-board` wraps each card in a `BoardCardShare` scope that hands the
   card its pure-data `CardFace` (title, column, movability, held state, key availability,
   and phone destination buttons), receives what the user does with the card's controls
   via `$.send(BoardCardShare, ...)`, and collects the card's bound `choice` input (when
   the card carries `for`). A card records nothing itself.

   A card with `for` stands for a question elsewhere on the page, so its title links
   there, where the user reads the case and answers.

   The grip's own events carry a pointer's press: a press captures its pointer
   (`capturePointer`), so the grip hears the press's moves and its release wherever the
   pointer goes, and the board hears them while it holds the press (`pressing`). The card
   measures its box as the press starts, which the label under the pointer keeps.

   A press on the grip focuses it, which Safari doesn't do by itself, so the keys go on
   from there. A key on a phone's button that moves the card focuses the grip too, since
   the move takes that button away. A tap on the button instead takes focus off the
   board's cards (`LeaveCards`).

   The board passes its writing direction in `CardFace`, which names the Left and Right
   keys and resolves column arrow steps, and as an arrow is pressed the card reads whether
   its board stacks its columns from `--lf-board-stacked` (board.css). */
import {
  Command,
  Component,
  Effect,
  Html,
  HtmlCommand,
  ListNavigation,
  Option,
  Renderer,
  Schema,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  defineWidget,
  type DrawnRow,
  drawRoot,
  drawSource,
  InputReading,
  type SourceNode,
  widgetProps,
  withKeys,
} from "/runtime/effect-widget.js";
import { actionPress, offerAttributes } from "/runtime/lib/controls.js";
import { PRESS } from "/runtime/lib/keys.js";
import { placeLink } from "/runtime/lib/tooltip.js";
import { Choice } from "./choice-schema.js";

/** Which of a card's grip rows the board's drawing makes available: a grab, and the
 *  steps, drop and cancel of a keyboard grab. */
export const CardOpen = Schema.Struct({
  grab: Schema.Boolean,
  held: Schema.Boolean,
});
export type CardOpen = typeof CardOpen.Type;

/** What a card shows of its board: its title and current column; whether it can move
 *  now and whether the user holds it; whether a pointer presses its grip; whether it
 *  shows another widget's choice; which grip key rows are available; and each column of
 *  the board for phone move buttons. */
export const CardFace = Schema.Struct({
  title: Schema.String,
  column: Schema.String,
  movable: Schema.Boolean,
  held: Schema.Boolean,
  pressing: Schema.Boolean,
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
  choice: Schema.NullOr(Choice),
});
export type CardChoiceReport = typeof CardChoiceReport.Type;

/** A point in the window, as a pointer stands at it. */
export const Point = Schema.Struct({ x: Schema.Number, y: Schema.Number });
export type Point = typeof Point.Type;

/** What a card sends its board, as fields by tag, which the board's own messages
 *  carry too. `PressedStep`'s `crosses`: whether a row step past the column's end
 *  continues into the column the step points at, which stands there only where the
 *  board stacks its columns. `PressedGrip`: a pointer pressing the grip, where, and
 *  whether a finger; `MeasuredCard`, the card's box as the press began. */
export const BOARD_CARD_MESSAGES = {
  PressedGrab: { card: Schema.String },
  PressedStep: { column: Schema.Number, row: Schema.Number, crosses: Schema.Boolean },
  PressedDrop: {},
  PressedCancel: {},
  PressedDestination: { card: Schema.String, column: Schema.String },
  PressedGrip: {
    card: Schema.String,
    at: Point,
    pointer: Schema.Number,
    touch: Schema.Boolean,
  },
  MeasuredCard: {
    card: Schema.String,
    box: Schema.Struct({ ...Point.fields, width: Schema.Number }),
  },
  MovedPointer: { at: Point },
  ReleasedPointer: { at: Point },
  CancelledPointer: {},
};
/** Messages a card sends up to its enclosing board through `BoardCardShare`. */
export const BoardCardMessage = UiSchema.TaggedEnum(BOARD_CARD_MESSAGES);
export type BoardCardMessage = typeof BoardCardMessage.Type;
/** Their tags, which each scope between a card and its board takes in. */
export const BOARD_CARD_TAGS = Object.keys(
  BOARD_CARD_MESSAGES,
) as BoardCardMessage["_tag"][];

/** Share key provided by `lf-board` around each `<lf-card>` (`Component.childMany`). */
export const BoardCardShare = Component.sharedKey({
  name: "BoardCard",
  schema: Schema.NullOr(CardFace),
  message: BoardCardMessage,
  receives: BOARD_CARD_TAGS,
  reports: CardChoiceReport,
});

// The two ways to grab the card, as the grip's description and under its name in its
// tooltip. A press on a button says no key of its own there, so the words name it.
const GRAB = "Drag to move, or press Enter";

// The card's own `<lf-card>`, and its grip.
const CardRoot = Renderer.ref<HTMLElement>("Card.root");
const Grip = Html.ref("Card.grip", "button");

const CardMessage = UiSchema.TaggedEnum({
  PressedGrab: {},
  PressedArrow: { binding: Schema.String },
  ResolvedStep: { column: Schema.Number, row: Schema.Number, crosses: Schema.Boolean },
  PressedDrop: {},
  PressedCancel: {},
  PressedDestination: { column: Schema.String },
  TappedDestination: { column: Schema.String },
  LeftCards: { column: Schema.String },
  PressedGrip: { at: Point, pointer: Schema.Number, touch: Schema.Boolean },
  Measured: { box: Schema.NullOr(BOARD_CARD_MESSAGES.MeasuredCard.box) },
  MovedPointer: { at: Point },
  ReleasedPointer: { at: Point },
  CancelledPointer: {},
});
type CardMsg = typeof CardMessage.Type;

const ResolveArrow = Command.make(
  "CardResolveArrow",
  { args: { binding: Schema.String, rtl: Schema.Boolean } },
  ({ binding, rtl }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const card = Option.getOrNull(yield* refs.lookup(CardRoot));
      const arrows = ListNavigation.arrowKeys("horizontal", rtl);
      const row = binding === "ArrowUp" ? -1 : binding === "ArrowDown" ? 1 : 0;
      const column = binding === arrows.previous ? -1 : binding === arrows.next ? 1 : 0;
      const stacked =
        card !== null &&
        getComputedStyle(card).getPropertyValue("--lf-board-stacked").trim() === "1";
      return CardMessage.ResolvedStep({
        column,
        row,
        crosses: Boolean(row) && stacked,
      });
    }),
);

// Takes focus off the board's cards before a tapped button moves one, so the view stays
// where the user is (lf-board.ts, `MoveCards`).
const LeaveCards = Command.make(
  "CardLeaveCards",
  { args: { column: Schema.String } },
  ({ column }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const card = Option.getOrNull(yield* refs.lookup(CardRoot));
      card?.closest("lf-board")?.querySelector<HTMLElement>(":focus")?.blur();
      return CardMessage.LeftCards({ column });
    }),
);

const destination = (card = "", column: string) =>
  BoardCardMessage.PressedDestination({ card, column });

// The user on the grip.
const standing = HtmlCommand.focus(Grip, () => Component.noop, { preventScroll: true });

const gripRows = (face: CardFace): readonly DrawnRow<CardMsg>[] => {
  const back = ListNavigation.arrowKeys("horizontal", face.rtl).previous;
  const columnTitle = (binding: string) =>
    `Move it to the ${binding === back ? "previous" : "next"} column`;
  // A card showing a choice only changes column, so it has no up or down.
  const moves = [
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
    ...moves.map(({ id, binding, title }) => ({
      id,
      keys: [binding],
      title,
      when: face.open.held,
      repeat: true,
      // The card goes where it is moved, and the view and the user with it.
      travels: true,
      message: CardMessage.PressedArrow({ binding }),
    })),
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
      when: face.open.held,
      message: CardMessage.PressedCancel(),
    },
  ];
};

const holdsLink = (node: SourceNode): boolean =>
  typeof node !== "string" && (node.tag === "a" || node.children.some(holdsLink));

// The author's words, with the title, the first `<strong>` (board.css), a link to the
// question the card shows, unless the author linked it themselves.
const words = (
  h: Html.H<CardMsg>,
  children: readonly SourceNode[],
  question: string | undefined,
) => {
  const title = children.find(
    (node) => typeof node !== "string" && node.tag === "strong",
  );
  if (!question || !title || typeof title === "string" || holdsLink(title))
    return drawSource(h, children);
  return children.map((node) =>
    node === title
      ? drawSource(h, title, {
          children: placeLink(
            h,
            h.a.attr("href", `#${question}`).children(drawSource(h, title.children)),
            "question",
          ),
        })
      : drawSource(h, node),
  );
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
    PressedArrow: ($, { binding }) =>
      $.run(ResolveArrow.make({ binding, rtl: $.reads.face?.rtl ?? false })),
    ResolvedStep: ($, step) =>
      $.send(BoardCardShare, BoardCardMessage.PressedStep(step)),
    PressedDrop: ($) => $.send(BoardCardShare, BoardCardMessage.PressedDrop()),
    PressedCancel: ($) => $.send(BoardCardShare, BoardCardMessage.PressedCancel()),
    PressedDestination: ($, { column }) =>
      $.send(BoardCardShare, destination($.props.id, column)).run(standing),
    TappedDestination: ($, { column }) => $.run(LeaveCards.make({ column })),
    LeftCards: ($, { column }) =>
      $.send(BoardCardShare, destination($.props.id, column)),
    PressedGrip: ($, press) => {
      const card = $.props.id ?? "";
      return card
        ? $.send(BoardCardShare, BoardCardMessage.PressedGrip({ card, ...press }))
            .run(
              HtmlCommand.measure(CardRoot, (box) =>
                CardMessage.Measured({ box: Option.getOrNull(box) }),
              ),
            )
            .run(standing)
        : $.model;
    },
    Measured: ($, { box }) =>
      box
        ? $.send(
            BoardCardShare,
            BoardCardMessage.MeasuredCard({
              card: $.props.id ?? "",
              box: { x: box.x, y: box.y, width: box.width },
            }),
          )
        : $.model,
    MovedPointer: ($, { at }) =>
      $.send(BoardCardShare, BoardCardMessage.MovedPointer({ at })),
    ReleasedPointer: ($, { at }) =>
      $.send(BoardCardShare, BoardCardMessage.ReleasedPointer({ at })),
    CancelledPointer: ($) =>
      $.send(BoardCardShare, BoardCardMessage.CancelledPointer()),
  },
  view: (h) => {
    const face = h.reads.face ?? null;
    const pressing = Boolean(face?.pressing);
    return drawRoot(h, (root) =>
      root.ref(CardRoot).children(
        face
          ? withKeys(h, { title: "On a card grip", rows: gripRows(face) }, (keys) =>
              actionPress(
                h,
                "symbol",
                "lf-grip",
                `Move: ${face.title} — ${face.column}`,
                {
                  action: "move",
                  key: "grip",
                  detail: [GRAB],
                  // Held, the card is moving, so the grip raises no tooltip over it
                  // until it drops, and Escape reaches the grab rather than a tooltip
                  // first.
                  disabled: face.held,
                },
                (press) =>
                  keys
                    .control(keys.scope(press))
                    .ref(Grip)
                    // A page styles it as `lf-card [part~="grip"]`.
                    .attr("part", "grip")
                    // A revision that rewrites any card replaces the board, and a
                    // user on this grip is on the same card's grip in the
                    // replacement (records/carry.js).
                    .attr("data-lf-carry", "grip")
                    .attr("aria-description", GRAB)
                    .attr("aria-disabled", face.movable ? "false" : "true")
                    .attr("tabindex", face.movable ? "0" : "-1")
                    .on(
                      "pointerdown",
                      ({ button, x, y, pointerId, pointerType }) =>
                        button === 0 && face.movable
                          ? CardMessage.PressedGrip({
                              at: { x, y },
                              pointer: pointerId,
                              touch: pointerType === "touch",
                            })
                          : undefined,
                      { capturePointer: true },
                    )
                    .on("pointermove", ({ x, y }) =>
                      pressing ? CardMessage.MovedPointer({ at: { x, y } }) : undefined,
                    )
                    .on("pointerup", ({ x, y }) =>
                      pressing
                        ? CardMessage.ReleasedPointer({ at: { x, y } })
                        : undefined,
                    )
                    .on("pointercancel", () =>
                      pressing ? CardMessage.CancelledPointer() : undefined,
                    )
                    // Where the user's selection covers the grip, the browser drags the
                    // selected words instead, which takes the pointer.
                    .on("dragstart", () => undefined, { preventDefault: "always" }),
              ),
            )
          : null,
        words(h, h.props.children ?? [], h.props.attrs?.for),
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
                        .on("click", ({ pointerType }) =>
                          pointerType
                            ? CardMessage.TappedDestination({ column })
                            : CardMessage.PressedDestination({ column }),
                        )
                        .children(label),
                  ),
                ),
              )
          : null,
      ),
    );
  },
});

export default defineWidget("lf-card", Card);
