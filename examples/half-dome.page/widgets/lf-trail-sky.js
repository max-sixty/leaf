// A day's forecast with a walk laid under it, once for each start a question offers, so
// that the hours on bare rock can be read against the hours of thunder.

import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  InputReading,
  Invoke,
  itemMarks,
  renderHost,
  widgetProps,
} from "/runtime/leaf.js";
import { at, clock, hourOf, lasts, milesAt, At, Pointing } from "../walk.js";

const Msg = UiSchema.TaggedEnum({
  At,
  Picked: { start: Schema.String },
});

const walkOf = (props) => props.walk?.value ?? null;
const startsOf = (props) => props.starts?.value?.options ?? [];
const spanOf = ({ hours }) => [hours[0].at, hours.at(-1).at + 1];

export default Html.component({
  name: "TrailSky",
  props: Schema.Struct({
    ...widgetProps,
    walk: Schema.optional(InputReading()),
    sky: Schema.optional(InputReading()),
    place: Schema.optional(InputReading()),
    starts: Schema.optional(InputReading()),
  }),
  model: Schema.Struct({}),
  message: Msg,
}).make({
  init: () => ({}),
  update: {
    // Along the row of the start `on`.
    At: ($, { on, x }) => {
      const walk = walkOf($.props);
      const sky = $.props.sky?.value;
      const to = $.props.attrs?.for;
      if (!walk || !sky || !to) return $;
      const [first, last] = spanOf(sky);
      const minutes = 60 * (first + x * (last - first) - hourOf(on));
      if (minutes < 0 || minutes > lasts(walk)) return $;
      const value = String(milesAt(walk, minutes));
      return $.run(Invoke.make({ to, command: "--go", value }));
    },
    Picked: ($, { start }) =>
      $.run(
        Invoke.make({
          to: $.props.attrs.starts,
          command: "--choose",
          value: start,
          label: `Leave at ${startsOf($.props).find(({ value }) => value === start)?.label}`,
        }),
      ),
  },
  view: (h) => {
    const walk = walkOf(h.props);
    const sky = h.props.sky?.value ?? null;
    if (!walk || !sky) return renderHost(h, (root) => root);
    const starts = startsOf(h.props);
    const { value: picked = "", disabled = true } = h.props.starts?.value ?? {};
    const place = h.props.place?.value ?? null;
    const [first, last] = spanOf(sky);
    const across = (hour) => (100 * (hour - first)) / (last - first);
    const thunderAt = (hour) =>
      sky.hours.find(({ at: from }) => from === Math.floor(hour))?.thunder ?? 0;
    const row = ({ value, label }) => {
      const sets = hourOf(value);
      const hour = (mi) => sets + at(walk, mi).minutes / 60;
      const [on, off] = walk.bare.map(hour);
      const worst = Math.max(
        ...sky.hours
          .filter(({ at: from }) => from + 1 > on && from < off)
          .map(({ thunder }) => thunder),
      );
      const then = place === null ? null : hour(place);
      const band = (from, to) => ({
        left: `${across(from)}%`,
        width: `${across(to) - across(from)}%`,
      });
      return h.div
        .key(value)
        .class("start")
        .class(value === picked ? "picked" : false)
        .attrs(itemMarks(`start-${value}`, null, { identity: value, label: `Leave ${label}` }))
        .children(
          h.button
            .attr("type", "button")
            .attr("aria-pressed", String(value === picked))
            .prop("disabled", disabled)
            .on("click", Msg.Picked({ start: value }))
            .children(label),
          h.div.class("day").onMount(Pointing({ on: value })).children(
            h.i.class("out").style(band(sets, sets + lasts(walk) / 60)),
            h.i.class("bare").style(band(on, off)),
            then !== null &&
              h.span
                .class("then")
                .attr("data-tone", thunderAt(then) >= 40 ? "danger" : undefined)
                .style({ left: `${across(then)}%` })
                .children(h.strong.children(clock(then))),
          ),
          h.span
            .class("worst")
            .attr("data-tone", worst >= 40 ? "danger" : undefined)
            .children(h.strong.children(`${worst}%`)),
        );
    };
    return renderHost(h, (root) =>
      root.children(
        h.div.class("sky").children(
          h.span.class("head").children("Leave"),
          h.div.class("hours").children(
            ...sky.hours.map(({ at: hour, cloud, thunder }) =>
              h.div
                .key(String(hour))
                .class("hour")
                .attr("title", `${clock(hour)}: cloud ${cloud}%, thunder ${thunder}%`)
                .style({ "--cloud": String(cloud / 100), "--thunder": `${thunder}%` })
                .children(
                  h.span.class("chance").children(thunder ? `${thunder}%` : ""),
                  h.span.class("at").children(String(hour % 12 || 12)),
                ),
            ),
          ),
          h.span.class("head").children("Thunder on bare rock"),
          ...starts.map(row),
        ),
      ),
    );
  },
});
