/* Compiled from comment-press.ts by build/typescript.mjs; edit that file. */ /* The comment box's press for a point the user chose, which the widget draws in what it
   says of that point, such as a chart in a clicked bar's figures. It shows only while the
   box itself doesn't stand beside the point: where the margin has no room for it to rest,
   and under a finger, where no box rests. It makes `c`'s press, with the key it shows. */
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
import { underFinger } from "../../dom/keyboard/bindings.js";
import { askKey } from "../../dom/keyboard/outside-keys.js";
import { pressAttributes } from "../../lib/controls.js";
import { contents } from "../../lib/effect-helpers.js";
import { commentKeys, placement, resting } from "./box.js";

// The keys to show on the press, or null while the box rests in the user's sight or has
// nowhere to open.
const Offer = UiAtom.share(
  Atom.make((get)                           => {
    if (underFinger(get)) return [];
    const placed = get(placement.atom)?.placed;
    return get(resting) && placed && !get(placed.atom) ? commentKeys(get) : null;
  }).pipe(Atom.withEquality                          (Equal.equals)),
  { name: "CommentPress", schema: Schema.NullOr(Schema.Array(Schema.String)) },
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
  reads: { offer: Offer },
}).make({
  init: () => null,
  update: { Pressed: ($) => $.run(Ask.make()) },
  view: (h) =>
    contents(h, [
      h.reads.offer &&
        h.button
          .attrs(pressAttributes("row", "lf-comment-press"))
          // `c` is its keyboard route, and a press leaves focus on the point, which the
          // box opens on.
          .attr("tabindex", "-1")
          .on("mousedown", () => undefined, { preventDefault: "always" })
          .on("click", PressMessage.Pressed())
          .children(
            "Comment",
            h.reads.offer.map((key) => h.kbd.class("lf-key-badge").children(key)),
          ),
    ]),
});
