/* The day of the picked flight, from getting up to having a room, as bands on a clock
 * that never moves. It knows the legs and when the hotel lets them in. Bands keep their
 * places in the row, so another pick slides and stretches them. */
import { Html, Schema } from "/vendor/effect-ui.js";
import { InputReading, itemMarks, renderHost, widgetProps } from "/runtime/leaf.js";
import { across, band, clock, HOURS, minutes, picked, span, stat } from "../flights.js";

const DoorToDoor = Html.component({
  name: "DoorToDoor",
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
        root.children(h.p.class("unpicked").children("Pick a flight to see its day.")),
      );

    const legs = flight.legs.map((leg, n) => ({
      ...leg,
      key: `${flight.id}/${n}`,
      from: minutes(leg.from),
      to: minutes(leg.to),
    }));
    const hotel = legs.at(-1).to;
    const room = Math.max(hotel, minutes(plans.checkIn));
    const stops = [
      ...legs,
      {
        key: `${flight.id}/hotel`,
        kind: "wait",
        name: room > hotel ? "Wait for room" : "Room is ready",
        from: hotel,
        to: room,
      },
    ];
    const up = legs[0].from;
    return renderHost(h, (root) =>
      root.children(
        h.div
          .class("stats")
          .children(
            flight.alarm
              ? stat(h, "Alarm", clock(up))
              : stat(h, "No alarm, leave at", clock(legs[0].to)),
            stat(h, "In the room", clock(room)),
          ),
        h.div
          .class("day")
          .attrs({
            role: "img",
            "aria-label": `From ${clock(up)} to ${clock(room)}`,
          })
          .children(
            HOURS.map(({ at, label }) =>
              h.span
                .key(label)
                .class("hour")
                .style({ left: across(at) })
                .children(label),
            ),
            stops.map((stop, n) =>
              h.span
                .key(`band-${n}`)
                .class("band")
                .attrs({
                  "data-kind": stop.kind,
                  hidden: stop.to === stop.from ? "" : undefined,
                })
                .style(band(stop.from, stop.to)),
            ),
          ),
        h.ol.class("legs").children(
          stops.map((stop, n) =>
            h.li
              .key(`leg-${n}`)
              .attrs({
                ...itemMarks(stop.key, origin, {
                  identity: stop.key,
                  label: `${stop.name}, ${flight.name} flight`,
                }),
                tabindex: "-1",
                "data-kind": stop.kind,
              })
              .children(
                h.span.class("when").children(clock(stop.from)),
                h.strong.children(stop.name),
                h.span
                  .class("long")
                  .children(
                    stop.to > stop.from ? span(stop.to - stop.from) : "No wait",
                  ),
              ),
          ),
        ),
        h.p
          .class("why")
          .children(
            legs.some((leg) => leg.kind === "taxi")
              ? `The first train reaches SFO at ${clock(minutes(plans.firstTrain.reaches))}, so it has to be a taxi.`
              : `BART gets you to SFO ${span(legs[3].from - legs[2].from)} before the flight.`,
          ),
      ),
    );
  },
});

export default DoorToDoor;
