/* `<lf-note-view>`: draws the value of its declared `note` input in an `<output>`,
 * above its authored children. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  InputReading,
  type WidgetComponent,
  renderHost,
  renderSource,
  widgetProps,
} from "/runtime/effect-widget.js";

const NoteView = Html.component({
  name: "NoteView",
  props: Schema.Struct({ ...widgetProps, note: Schema.optional(InputReading()) }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    renderHost(h, (root) =>
      root.children(
        h.div.children(
          h.output.children(String(h.props.note?.value ?? "")),
          renderSource(h, h.props.children ?? []),
        ),
      ),
    ),
});

export default NoteView satisfies WidgetComponent;
