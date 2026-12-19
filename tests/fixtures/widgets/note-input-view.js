/* Compiled from note-input-view.ts by build/typescript.mjs; edit that file. */ /* `<lf-note-view>`: draws the value of its declared `note` input in an `<output>`,
 * above its authored children. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  InputReading,
  defineWidget,
  drawRoot,
  drawSource,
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
    drawRoot(h, (root) =>
      root.children(
        h.div.children(
          h.output.children(String(h.props.note?.value ?? "")),
          drawSource(h, h.props.children ?? []),
        ),
      ),
    ),
});

export default defineWidget("lf-note-view", NoteView);
