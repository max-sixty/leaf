/* Compiled from revealing-rows.ts by build/typescript.mjs; edit that file. */ /* A data widget that draws row `a` and two rows keyed `dup`, and draws any other row
 * Leaf asks it to reveal (`WidgetReveal`), reporting the trip it answered. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  datumMarks,
  defineWidget,
  drawRoot,
  widgetProps,
  WidgetReveal,
} from "/runtime/effect-widget.js";

const Shown = Schema.Struct({ id: Schema.Number, at: Schema.NullOr(Schema.String) });
const Msg = UiSchema.TaggedEnum({ Asked: { id: Schema.Number, key: Schema.String } });

const Revealing = Html.component({
  name: "Revealing",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({
    more: Schema.Array(Schema.String),
    shown: Schema.NullOr(Shown),
  }),
  message: Msg,
  reads: {
    reveal: {
      provider: WidgetReveal,
      optional: true,
      onChange: (trip) => (trip ? Msg.Asked(trip) : undefined),
      report: (model) => model.shown,
    },
  },
}).make({
  init: () => ({ more: [], shown: null }),
  update: {
    Asked: ($, { id, key }) =>
      !key
        ? $.evolve({ shown: () => ({ id, at: null }) })
        : $.evolve({
            more: (more) => (key === "a" || more.includes(key) ? more : [...more, key]),
            shown: () => ({ id, at: key }),
          }),
  },
  view: (h, { more }) =>
    drawRoot(h, (root) =>
      root.children(
        h.div.children(
          h.p.key("a").attrs(datumMarks("a", null)).children("Row a"),
          h.p.key("first").attrs(datumMarks("dup", null)).children("First copy"),
          h.p.key("second").attrs(datumMarks("dup", null)).children("Second copy"),
          more.map((key) =>
            h.p.key(key).attrs(datumMarks(key, null)).children(`Row ${key}`),
          ),
        ),
      ),
    ),
});

export default defineWidget("lf-revealing", Revealing);
