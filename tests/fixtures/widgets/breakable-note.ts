/* `<lf-note-source>`: its `text` output is the document `notes.md`, which its Break
 * button makes a value the page can't copy (it holds a function) and its Mend button
 * makes readable again. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  Leaf,
  type WidgetComponent,
  renderHost,
  widgetProps,
} from "/runtime/effect-widget.js";

const Msg = UiSchema.TaggedEnum({ Broke: {}, Mended: {} });

const text = (lines: string, extra?: { readonly unreadable: () => void }) => ({
  name: "notes.md",
  text: lines,
  ...extra,
});

const NoteSource = Html.component({
  name: "NoteSource",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ text: Schema.Unknown }),
  message: Msg,
  reads: {
    leaf: {
      provider: Leaf,
      optional: true,
      report: (m) => ({ outputs: { text: m.text } }),
    },
  },
}).make({
  init: () => ({ text: text("one\ntwo\n") }),
  update: {
    Broke: () => ({ text: text("one\n", { unreadable: () => {} }) }),
    Mended: () => ({ text: text("one\ntwo\n") }),
  },
  view: (h) =>
    renderHost(h, (root) =>
      root.children(
        h.div.children(
          h.button.class("break").on("click", Msg.Broke()).children("Break"),
          h.button.class("mend").on("click", Msg.Mended()).children("Mend"),
        ),
      ),
    ),
});

export default NoteSource satisfies WidgetComponent;
