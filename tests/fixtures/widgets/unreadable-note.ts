/* `<lf-note-source>`: its `note` output starts as a value the page can't copy (it holds
 * a function), until its Mend button makes the note the word "mended". */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  Leaf,
  type WidgetComponent,
  renderHost,
  widgetProps,
} from "/runtime/effect-widget.js";

const Msg = UiSchema.TaggedEnum({ Mended: {} });

const NoteSource = Html.component({
  name: "NoteSource",
  props: Schema.Struct(widgetProps),
  model: Schema.Unknown,
  message: Msg,
  reads: {
    leaf: {
      provider: Leaf,
      optional: true,
      report: (m) => ({ outputs: { note: m } }),
    },
  },
}).make({
  init: () => ({ unreadable: () => {} }),
  update: { Mended: () => "mended" },
  view: (h) =>
    renderHost(h, (root) =>
      root.children(h.button.class("mend").on("click", Msg.Mended()).children("Mend")),
    ),
});

export default NoteSource satisfies WidgetComponent;
