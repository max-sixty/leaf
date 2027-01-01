/* What a comment box offers beside its words, which every box opens the same way: a ⋯ just
   before Send (`optionsPress`), and the row of choices it opens over the page beside the
   field (`optionsRow`), the kit's `Popover` (effect/ui/kit). The anchored comment
   box offers Suggest and the reactions there (annotations/composing/box-view.ts), and a
   widget's field what its package draws (comment-field.ts, `WidgetField`).

   Opening the row never changes the field's size or place. Escape from anywhere closes it
   and puts the user in the field. A press outside it, and focus leaving it, ask the owner
   to close it. The owner holds whether it stands open, since what closes it besides
   follows from what its choices do: a reaction goes in place of words, so the comment box
   offers its row only while the field is empty, and a choice that goes along with the words
   can still be made after them. */
import { Html, Popover, Schema, type View } from "/vendor/effect-ui.js";
import { KEY_SCOPE } from "../dom/keyboard/key-location.js";
import { KeyScopeRows } from "../dom/keyboard/key-scopes.js";
import { actionPress, buttonAttributes } from "../lib/controls.js";
import { contents, keepsFocus } from "../lib/effect-helpers.js";

/** How the user opened the row, which decides whether what takes focus in it wears its
 *  ring. */
export const OpenMethod = Schema.Literals(["keyboard", "mouse", "touch", "pen"]);
export type OpenMethod = typeof OpenMethod.Type;

/** How the press that `pointerType` names, as a click gives it, was made. */
export const methodOf = (pointerType: string): OpenMethod =>
  pointerType === ""
    ? "keyboard"
    : pointerType === "touch" || pointerType === "pen"
      ? pointerType
      : "mouse";

/** The ⋯ that opens the row `id`, in the field's `trailing` slot. */
export const optionsPress = <Msg>(
  h: Html.H<Msg>,
  {
    id,
    label,
    open,
    hidden = false,
    withWords = false,
    onPress,
  }: {
    readonly id: string;
    readonly label: string;
    readonly open: boolean;
    readonly hidden?: boolean;
    /** Whether its choices go along with the words, so that it stays beside them, or in
     *  their place, so that the first word takes it away (response.css). */
    readonly withWords?: boolean;
    readonly onPress: (method: OpenMethod) => Msg;
  },
) =>
  actionPress(
    h,
    "symbol",
    "lf-response-trigger",
    label,
    { key: "trigger", action: "more" },
    (press) =>
      press
        .attr("data-lf-disc", "")
        // The kit takes a press on it as its trigger's, by the row it names.
        .attr("aria-controls", id)
        .attr("aria-expanded", open ? "true" : "false")
        .attr("hidden", hidden ? "" : undefined)
        .attr("data-lf-with-words", withWords ? "" : undefined)
        .on("mousedown", () => undefined, keepsFocus)
        .on("click", ({ pointerType }) => onPress(methodOf(pointerType)), {
          preventDefault: "always",
        }),
  );

/** What the user chose in the row `id`, named in the field's slot `foot` in place of the ⋯,
 *  which it opens the row as. */
export const chosenPress = <Msg>(
  h: Html.H<Msg>,
  {
    id,
    label,
    open,
    chosen,
    onPress,
  }: {
    readonly id: string;
    readonly label: string;
    readonly open: boolean;
    readonly chosen: string;
    readonly onPress: (method: OpenMethod) => Msg;
  },
) =>
  h.button
    .key("chosen")
    .attrs(buttonAttributes("inline", "lf-field-chosen"))
    .attr("slot", "foot")
    .attr("aria-label", `${label}: ${chosen}`)
    .attr("aria-controls", id)
    .attr("aria-expanded", open ? "true" : "false")
    .on("mousedown", () => undefined, keepsFocus)
    .on("click", ({ pointerType }) => onPress(methodOf(pointerType)))
    .children(chosen);

/** The row `id`, which `draw` fills with its choices, over or under the field whose
 *  element is `field`. */
export const optionsRow = <Msg, R>(
  h: Html.H<Msg>,
  {
    id,
    field,
    label,
    open,
    side,
    align,
    floating = false,
    focuses = true,
    onClose,
    onLeave,
  }: {
    readonly id: string;
    readonly field: string;
    readonly label: string;
    /** How the user opened it, or null while it is closed. */
    readonly open: OpenMethod | null;
    readonly side: "top" | "bottom";
    /** The end of the field it stands at: `"end"`, by the ⋯, or `"start"`, where a choice
     *  that changes the width of one after it moves none before it. */
    readonly align: "start" | "end";
    /** Whether it is drawn in a box that floats, whose own CSS anchor carries it. From the
     *  top layer it would be placed by script at each scroll, which reads the box where it
     *  stood before the scroll, and stay off it by a version's whole scroll. */
    readonly floating?: boolean;
    /** Whether opening it takes the user there, or leaves them in their words. */
    readonly focuses?: boolean;
    readonly onClose: () => Msg;
    readonly onLeave: (byFocus: boolean) => Msg;
  },
  draw: (
    row: ReturnType<Html.H<Msg>["div"]["attr"]>,
    popover: Parameters<NonNullable<Parameters<typeof Popover<Msg, R>>[1]["view"]>>[0],
  ) => View.Content<Msg, R>,
) =>
  Popover(h, {
    key: "options",
    props: {
      open: open !== null,
      openMethod: open,
      id,
      anchor: field,
      side,
      align,
      sideOffset: 4,
      collisionPadding: 8,
      initialFocus: focuses,
      ...(floating ? { topLayer: false } : { positionMethod: "fixed" }),
    },
    onEmit: {
      RequestedOpen: () => undefined,
      RequestedClose: ({ reason }) => onLeave(reason === "focus-out"),
      Settled: () => undefined,
    },
    view: (popover) =>
      popover.portal(h.div)?.children(
        popover.positioner(h.div.attr(KEY_SCOPE, OPTIONS)).children(
          open
            ? KeyScopeRows(h, {
                key: "options-keys",
                props: {
                  scope: {
                    scope: OPTIONS,
                    title: `With ${label.toLowerCase()} open`,
                    stands: "over",
                    rows: [
                      {
                        command: "response.close",
                        keys: ["Escape"],
                        title: "close",
                        does: "runs",
                      },
                    ],
                  },
                },
                onEmit: { Pressed: onClose },
              })
            : null,
          draw(
            popover.popup(h.div.class("lf-response-options").attr("aria-label", label)),
            popover,
          ),
        ),
      ) ?? contents(h, []),
  });
const OPTIONS = "response-options";
