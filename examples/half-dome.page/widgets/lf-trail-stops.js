// The named places on a walk and the time at each, for every start a question offers. It
// takes the map's place on the page where names and times say more than the ground does.

import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  InputReading,
  Invoke,
  itemMarks,
  renderHost,
  widgetProps,
} from "/runtime/leaf.js";
import { at, clock, hourOf, named, nearest } from "../walk.js";

const Msg = UiSchema.TaggedEnum({ Went: { mi: Schema.Number } });

export default Html.component({
  name: "TrailStops",
  props: Schema.Struct({
    ...widgetProps,
    walk: Schema.optional(InputReading()),
    place: Schema.optional(InputReading()),
    starts: Schema.optional(InputReading()),
  }),
  model: Schema.Struct({}),
  message: Msg,
}).make({
  init: () => ({}),
  update: {
    Went: ($, { mi }) => {
      const to = $.props.attrs?.for;
      return to ? $.run(Invoke.make({ to, command: "--go", value: String(mi) })) : $;
    },
  },
  view: (h) => {
    const { value: walk = null, origin = null } = h.props.walk ?? {};
    if (!walk) return renderHost(h, (root) => root);
    const place = h.props.place?.value ?? null;
    const { value: picked, options: starts } = h.props.starts?.value ?? { options: [] };
    const here = place === null ? null : nearest(walk, place);
    const mark = (start) => (start.value === picked ? "picked" : false);
    return renderHost(h, (root) =>
      root.children(
        h.table.class("stops").children(
          h.thead.children(
            h.tr.children(
              h.th.attr("scope", "col").children("Place"),
              h.th.attr("scope", "col").class("num miles").children("Miles"),
              starts.map((start) =>
                h.th
                  .key(start.value)
                  .attr("scope", "col")
                  .class("num")
                  .class(mark(start))
                  .children(`Leave ${start.label}`),
              ),
            ),
          ),
          h.tbody.children(
            walk.stops.map((stop) =>
              h.tr
                .key(stop.id)
                .attrs(
                  itemMarks(stop.id, origin, {
                    identity: stop.id,
                    label: named(walk, stop),
                  }),
                )
                .attr("aria-current", stop === here ? "location" : undefined)
                .on("pointerenter", Msg.Went({ mi: stop.mi }))
                .children(
                  h.th.attr("scope", "row").children(
                    h.button
                      .attr("type", "button")
                      .on("click", Msg.Went({ mi: stop.mi }))
                      .children(named(walk, stop)),
                  ),
                  h.td.class("num miles").children(stop.mi.toFixed(1)),
                  starts.map((start) =>
                    h.td
                      .key(start.value)
                      .class("num")
                      .class(mark(start))
                      .children(
                        clock(
                          hourOf(start.value) + at(walk, stop.mi).minutes / 60,
                        ).slice(0, -3),
                      ),
                  ),
                ),
            ),
          ),
        ),
      ),
    );
  },
});
