/* What a comment box offers beside its words, which every box opens the same way: a ⋯ just
   before Send (`optionsPress`), and the row of choices it opens over the page beside the
   field (`optionsRow`), the kit's `Popover` (effect/ui/kit). The anchored comment
   box offers Suggest and the reactions there (annotations/composing/box-view.ts), and a
   widget's field what its package draws (comment-field.ts, `WidgetField`).

   The choices go in place of the words, as a reaction does, or along with them
   (`withWords`), as the harness a new session starts in does. The first kind are presses
   on the page, each with its own face. The others are settings, which share one surface as
   wide as the field, so picking one moves none. The ⋯ goes at the first word, or stays.

   Escape from anywhere closes the row and puts the user in the field. A press outside it,
   and focus leaving it, ask the owner to close it. The owner holds whether it stands
   open. */
import { Html, Popover, Schema, type View } from "/vendor/effect.js";
import { KEY_SCOPE } from "../dom/keyboard/key-location.js";
import { KeyScopeRows } from "../dom/keyboard/key-scopes.js";
import { buttonView, buttonAttributes } from "../lib/controls.js";
import { contents, keepsFocus } from "../lib/effect-helpers.js";

/** How the user opened the row, which decides whether what takes focus in it wears its
 *  ring. */
export const OpenMethod = Schema.Literals(["keyboard", "mouse", "touch", "pen"]);
export type OpenMethod = typeof OpenMethod.Type;

/** How the press that `pointerType` names, as a click gives it, was made. */
const methodOf = (pointerType: string): OpenMethod =>
  pointerType === ""
    ? "keyboard"
    : pointerType === "touch" || pointerType === "pen"
      ? pointerType
      : "mouse";

/** The press that stays beside the words: the ⋯, or what the user chose. */
export const PRESS_BESIDE_WORDS =
  ".lf-response-trigger[data-lf-with-words], .lf-field-chosen";

type Press = {
  /** The id of the row it opens. */
  readonly id: string;
  readonly label: string;
  readonly open: boolean;
};
// What opens the row, whichever face it wears. It names the row, so the kit takes a press
// on it as its trigger's, and leaves the caret where it is.
const opens = <Msg>(
  press: ReturnType<Html.H<Msg>["button"]["attrs"]>,
  { id, open }: Press,
  onPress: (method: OpenMethod) => Msg,
) =>
  press
    .attr("aria-controls", id)
    .attr("aria-expanded", open ? "true" : "false")
    .on("mousedown", () => undefined, keepsFocus)
    .on("click", ({ pointerType }) => onPress(methodOf(pointerType)), {
      preventDefault: "always",
    });

/** The ⋯ that opens the row, in the field's `trailing` slot. */
export const optionsPress = <Msg>(
  h: Html.H<Msg>,
  {
    hidden = false,
    withWords,
    onPress,
    ...press
  }: Press & {
    readonly hidden?: boolean;
    readonly withWords: boolean;
    readonly onPress: (method: OpenMethod) => Msg;
  },
) =>
  buttonView(
    h,
    "symbol",
    "lf-response-trigger",
    press.label,
    { key: "trigger", action: "more" },
    (button) =>
      opens(button, press, onPress)
        .attr("data-lf-disc", "")
        .attr("hidden", hidden ? "" : undefined)
        .attr("data-lf-with-words", withWords ? "" : undefined),
  );

/** What the user chose in the row, named in the field's slot `foot` in place of the ⋯: a
 *  press in a box of its own, which stands on the field's paper where it comes over the
 *  words (response.css). */
export const chosenPress = <Msg>(
  h: Html.H<Msg>,
  {
    chosen,
    onPress,
    ...press
  }: Press & {
    readonly chosen: string;
    readonly onPress: (method: OpenMethod) => Msg;
  },
) =>
  h.span
    .key("chosen")
    .attrs({ class: "lf-field-chosen", slot: "foot" })
    .children(
      opens(h.button.attrs(buttonAttributes("inline")), press, onPress)
        .attr("data-lf-hint", "")
        .attr("aria-label", `${press.label}: ${chosen}`)
        .children(chosen),
    );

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
    withWords,
    floating = false,
    onClose,
    onLeave,
  }: {
    readonly id: string;
    readonly field: string;
    readonly label: string;
    /** How the user opened it, or null while it is closed. */
    readonly open: OpenMethod | null;
    readonly side: "top" | "bottom";
    readonly withWords: boolean;
    /** Whether it is drawn in a box that floats, whose own CSS anchor carries it. From the
     *  top layer it would be placed by script at each scroll, which reads the box where it
     *  stood before the scroll, and stay off it by a version's whole scroll. */
    readonly floating?: boolean;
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
      align: withWords ? "start" : "end",
      sideOffset: 4,
      collisionPadding: 8,
      // A pointer leaves the caret in words the choices go along with.
      initialFocus: !withWords || open === "keyboard",
      ...(floating ? { topLayer: false } : { positionMethod: "fixed" }),
    },
    onEmit: {
      RequestedOpen: () => undefined,
      RequestedClose: ({ reason }) => onLeave(reason === "focus-out"),
      Settled: () => undefined,
    },
    view: (popover) =>
      // A layer that carries the row's scope, so its Escape is read over a user in a modal
      // the row stands in (dom/keyboard/key-location.ts).
      popover.portal(h.div.attr(KEY_SCOPE, OPTIONS))?.children(
        popover.positioner(h.div).children(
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
            popover.popup(
              h.div
                .class(
                  withWords ? "lf-response-options lf-popover" : "lf-response-options",
                )
                .attr("aria-label", label),
            ),
            popover,
          ),
        ),
      ) ?? contents(h, []),
  });
const OPTIONS = "response-options";
