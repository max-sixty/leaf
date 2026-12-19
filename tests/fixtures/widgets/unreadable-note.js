/* Compiled from unreadable-note.ts by build/typescript.mjs; edit that file. */ /* `<lf-note-source>`: its `note` output starts as a value the page can't copy (it holds
 * a function), until its Mend button makes the note the word "mended". */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  WidgetOutput,
  defineWidget,
  drawRoot,
  widgetProps,
} from "/runtime/effect-widget.js";

const Msg = UiSchema.TaggedEnum({ Mended: {} });

const NoteSource = Html.component({
  name: "NoteSource",
  props: Schema.Struct(widgetProps),
  model: Schema.Unknown,
  message: Msg,
  reads: {
    output: { provider: WidgetOutput, optional: true, report: (m) => ({ note: m }) },
  },
}).make({
  init: () => ({ unreadable: () => {} }),
  update: { Mended: () => "mended" },
  view: (h) =>
    drawRoot(h, (root) =>
      root.children(h.button.class("mend").on("click", Msg.Mended()).children("Mend")),
    ),
});

export default defineWidget("lf-note-source", NoteSource);
