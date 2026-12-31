/* A data widget that draws row `a` and two rows keyed `dup`, and draws any other row
 * Leaf asks it to reveal (`Leaf`), reporting the trip it answered. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  itemMarks,
  type WidgetComponent,
  renderHost,
  Leaf,
  widgetProps,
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
    leaf: {
      provider: Leaf,
      optional: true,
      onChange: (ask) =>
        ask?._tag === "Show" ? Msg.Asked({ id: ask.id, key: ask.key }) : undefined,
      report: (model) => ({ shown: model.shown }),
    },
  },
}).make({
  init: () => ({ more: [], shown: null }),
  update: {
    Asked: ($, { id, key }) =>
      $.evolve({
        more: (more) => (key === "a" || more.includes(key) ? more : [...more, key]),
        shown: () => ({ id, at: key }),
      }),
  },
  view: (h, { more }) =>
    renderHost(h, (root) =>
      root.children(
        h.div.children(
          h.p.key("a").attrs(itemMarks("a", null)).children("Row a"),
          h.p.key("first").attrs(itemMarks("dup", null)).children("First copy"),
          h.p.key("second").attrs(itemMarks("dup", null)).children("Second copy"),
          more.map((key) =>
            h.p.key(key).attrs(itemMarks(key, null)).children(`Row ${key}`),
          ),
        ),
      ),
    ),
});

export default Revealing satisfies WidgetComponent;
