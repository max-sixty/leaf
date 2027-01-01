/* What the city still holds once they have left the bag at the hotel. It knows opening
 * hours and daylight, and of the flight only when it has them there. */
import { Html, Schema } from "/vendor/effect-ui.js";
import { InputReading, itemMarks, renderHost, widgetProps } from "/runtime/leaf.js";
import {
  across,
  band,
  clock,
  HOURS,
  minutes,
  picked,
  reachesHotel,
  span,
  stat,
} from "../flights.js";

/** What of an outing is left for someone free from `free`: whether they can still do it,
 *  and the words that say so. */
const left = ({ opens, shuts, needs }, free) => {
  const rest = minutes(shuts) - free;
  if (free <= minutes(opens))
    return { fits: true, words: `Until ${clock(minutes(shuts))}` };
  if (rest >= needs) return { fits: true, words: `${span(rest)} left` };
  return { fits: false, words: rest > 0 ? `Only ${span(rest)} left` : "Over" };
};

const FirstDay = Html.component({
  name: "FirstDay",
  props: Schema.Struct({
    ...widgetProps,
    plans: Schema.optional(InputReading()),
    choice: Schema.optional(InputReading()),
  }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const plans = h.props.plans?.value;
    const origin = h.props.plans?.origin ?? null;
    const flight = picked(plans, h.props.choice?.value);
    if (!flight)
      return renderHost(h, (root) =>
        root.children(
          h.p.class("unpicked").children("Pick a flight to see what fits."),
        ),
      );

    const free = reachesHotel(flight);
    const light = minutes(plans.sunset) - free;
    return renderHost(h, (root) =>
      root.children(
        h.div
          .class("stats")
          .children(
            stat(h, "Bag dropped, out from", clock(free)),
            stat(h, "Daylight left", light > 0 ? span(light) : "None"),
          ),
        h.div.class("day").children(
          HOURS.map(({ at, label }) =>
            h.span
              .key(label)
              .class("hour")
              .style({ left: across(at) })
              .children(label),
          ),
          h.span
            .key("free")
            .class("free")
            .style({ left: across(free) }),
          h.ul.key("outings").children(
            plans.outings.map((outing) => {
              const { fits, words } = left(outing, free);
              const opens = minutes(outing.opens);
              const shuts = minutes(outing.shuts);
              return h.li
                .key(outing.id)
                .attrs({
                  ...itemMarks(outing.id, origin, {
                    identity: outing.id,
                    label: outing.name,
                  }),
                  tabindex: "-1",
                  "data-fits": fits ? "" : undefined,
                })
                .children(
                  h.span
                    .class("outing")
                    .children(h.strong.children(outing.name), h.span.children(words)),
                  h.span.class("open").style(band(opens, shuts)),
                  h.span
                    .class("rest")
                    .style(band(Math.min(Math.max(opens, free), shuts), shuts)),
                );
            }),
          ),
        ),
      ),
    );
  },
});

export default FirstDay;
