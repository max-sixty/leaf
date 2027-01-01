/* When a moment was said, whose `title` says the clock time behind it, which pointing at
   the time shows (readings/title-tips.js). */
import { Html, Schema } from "/vendor/effect-ui.js";
import { clockTime } from "../lib/clock-time.js";
import { Said } from "./clock.js";

/** When a moment was said (`state/clock.js`, `Said`). Reads only its own atom so a
 *  clock tick redraws only the timestamps whose words changed. With `tooltip: false`,
 *  the time has no title, for a row whose enclosing button owns the tooltip. */
export const SaidTime = Html.component({
  name: "SaidTime",
  props: Schema.Struct({
    ts: Schema.String,
    className: Schema.optional(Schema.String),
    tooltip: Schema.optional(Schema.Boolean),
  }),
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    said: { provider: Said, select: (_model: null, props: { ts: string }) => props.ts },
  },
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const { ts, className, tooltip = true } = h.props;
    const { day, time } = h.reads.said;
    return h.time
      .class(className)
      .attr("datetime", ts)
      .attr("dir", "auto")
      .attr("title", tooltip ? clockTime(ts) || undefined : undefined)
      .children([...(day ? [h.span.children(day), " "] : []), h.span.children(time)]);
  },
});
