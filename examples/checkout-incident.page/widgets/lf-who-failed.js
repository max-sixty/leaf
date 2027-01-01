/* lf-who-failed: the share of checkouts that failed in the stretch, split by how people
 * paid and where they shopped. Every bar is on one scale, from none to all. */
import { Html, Schema } from "/vendor/effect-ui.js";
import { InputReading, itemMarks, renderHost, widgetProps } from "/runtime/leaf.js";
import { count, sumIn } from "../hour.js";

const WhoFailed = Html.component({
  name: "lf-who-failed",
  props: Schema.Struct({
    ...widgetProps,
    data: Schema.optional(InputReading()),
    stretch: Schema.optional(InputReading()),
  }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const data = h.props.data?.value;
    const stretch = h.props.stretch?.value;
    if (!data || !stretch)
      return renderHost(h, (root) => root.children("The checkouts haven't come."));
    const row = ({ name, checkouts, failed }) => {
      const all = sumIn(checkouts, data.from, stretch);
      const lost = sumIn(failed, data.from, stretch);
      const percent = all ? (lost / all) * 100 : 0;
      return h.li
        .key(name)
        .attrs({
          ...itemMarks(name, h.props.data.origin, { label: name }),
          tabindex: "-1",
        })
        .children(
          h.span.children(name),
          h.span.class("bar").children(h.i.style({ width: `${percent}%` })),
          h.b.children(all ? `${percent.toFixed(percent < 10 ? 1 : 0)}%` : "–"),
          h.small.children(all ? `${count(lost)} of ${count(all)}` : "no checkouts"),
        );
    };
    return renderHost(h, (root) =>
      root.children(
        data.splits.map(({ name, rows }) =>
          h.section
            .key(name)
            .children(h.h3.children(name), h.ul.children(rows.map(row))),
        ),
      ),
    );
  },
});

export default WhoFailed;
