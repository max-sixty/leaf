/* Compiled from comment-press.ts by build/typescript.mjs; edit that file. */ /* The comment box's press for a point the user chose, which the widget draws in what it
   says of that point, such as a chart in a clicked bar's figures. It shows while the box
   would rest beside the point but the margin has no room for it, and makes `c`'s press,
   with the key it shows. A finger is shown none, as no box rests under one: in WebKit the
   tap that reads a point then clicks a press that has just opened within its reach. */
import {
  Atom,
  Command,
  Component,
  Effect,
  Equal,
  Html,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { askKey } from "../../dom/keyboard/outside-keys.js";
import { pressAttributes } from "../../lib/controls.js";
import { contents } from "../../lib/effect-helpers.js";
import { commentKeys, placement, resting } from "./box.js";

// The keys to show on the press: none while the box rests in the user's sight, or nowhere.
const Keys = UiAtom.share(
  Atom.make((get) => {
    const placed = get(placement.atom)?.placed;
    return get(resting) && placed && !get(placed.atom) ? commentKeys(get) : [];
  }).pipe(Atom.withEquality          (Equal.equals)),
  { name: "CommentPress", schema: Schema.Array(Schema.String) },
);
const PressMessage = UiSchema.TaggedEnum({ Pressed: {} });
const Ask = Command.make("CommentPress.ask", {}, () =>
  Effect.sync(() => {
    askKey({ scope: "page", command: "comment.create" });
    return Component.noop;
  }),
);

export const CommentPress = Html.component({
  name: "leaf/CommentPress",
  model: Schema.Null,
  message: PressMessage,
  reads: { keys: Keys },
}).make({
  init: () => null,
  update: { Pressed: ($) => $.run(Ask.make()) },
  view: (h) =>
    contents(h, [
      h.reads.keys.length > 0 &&
        h.button
          .attrs(pressAttributes("row", "lf-comment-press"))
          // `c` is its keyboard route, and focus stays on the point, which the box opens on.
          .attr("tabindex", "-1")
          .on("mousedown", () => undefined, { preventDefault: "always" })
          .on("click", PressMessage.Pressed())
          .children(
            "Comment",
            h.reads.keys.map((key) => h.kbd.class("lf-key-badge").children(key)),
          ),
    ]),
});
