/* Compiled from keyed-record-feed.ts by build/typescript.mjs; edit that file. */ /* A data widget drawing each deployment record it reads as a datum keyed by the
 * record's id and update, whose durable identity is the record's id. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  datumMarks,
  defineWidget,
  drawRoot,
  InputReading,
  widgetProps,
} from "/runtime/effect-widget.js";









const Feed = Html.component({
  name: "Feed",
  props: Schema.Struct({
    ...widgetProps,
    value: Schema.optional(InputReading      ()),
  }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const origin = h.props.value?.origin ?? null;
    const rows = h.props.value?.value?.rows ?? [];
    return drawRoot(h, (root) =>
      root.children(
        h.div.style({ display: "contents" }).children(
          rows.map((row) =>
            h.p
              .key(`${row.id}-${row.updated}`)
              .attrs(
                datumMarks(`${row.id}-${row.updated}`, origin, { identity: row.id }),
              )
              .children(`${row.label} ${row.updated}`),
          ),
        ),
      ),
    );
  },
});

export default defineWidget("lf-feed", Feed);
