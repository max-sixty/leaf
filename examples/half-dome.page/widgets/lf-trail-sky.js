// A day's sky, hour by hour, and under it a walk's hours on bare rock for each start a
// question offers, so that the thunder and the rock are seen to meet.

import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  InputReading,
  Invoke,
  itemMarks,
  renderHost,
  widgetProps,
} from "/runtime/leaf.js";
import { clamp } from "/runtime/lib/rect.js";
import { at, clock, hourOf, lasts, milesAt, onRock, At, Pointing } from "../walk.js";

const Msg = UiSchema.TaggedEnum({
  At,
  Picked: { start: Schema.String },
});

// The chance of thunder, as a percentage, from which an hour is drawn as a storm.
const STORM = 40;
const BOLT = "M6 0L1 9H5L3 16L10 6H6L8 0Z";

// Every third hour is named in full, and the others by their number.
const nameOf = (hour) => {
  if (hour === 12) return "noon";
  return `${hour % 12}${hour % 3 ? "" : hour < 12 ? " am" : " pm"}`;
};

const startsOf = (props) => props.starts?.value?.options ?? [];
const spanOf = ({ hours }) => [hours[0].at, hours.at(-1).at + 1];

// The part of the hours between `from` and `to` that each hour of the forecast covers.
const during = ({ hours }, from, to) =>
  hours
    .filter((hour) => hour.at + 1 > from && hour.at < to)
    .map(({ at: start, thunder }) => ({
      from: Math.max(start, from),
      to: Math.min(start + 1, to),
      thunder,
    }));
// The start that pointing at the clouds follows: the one picked, or the one that has the
// worst of the thunder on the rock.
const followed = (props, walk, sky) =>
  props.starts?.value?.value ||
  startsOf(props)
    .map(({ value }) => value)
    .toSorted((a, b) => worstOn(walk, sky, b) - worstOn(walk, sky, a))[0];
const worstOn = (walk, sky, start) =>
  Math.max(
    ...during(sky, ...onRock(walk, hourOf(start))).map(({ thunder }) => thunder),
  );

// The day's color from left to right, one stop at the middle of each hour.
const colors = ({ hours, sunrise, sunset }) =>
  hours.map(({ at: hour, cloud, thunder }) => {
    const open = hour + 0.5 > sunrise && hour + 0.5 < sunset ? "--day" : "--night";
    const gray = `color-mix(in oklab, var(--overcast) ${cloud}%, var(${open}))`;
    return `color-mix(in oklab, var(--storm) ${Math.min(100, 1.4 * thunder)}%, ${gray})`;
  });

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
    // Along the row of the start `on`, or over the clouds, where `on` is empty.
    At: ($, { on, x }) => {
      const walk = $.props.walk?.value;
      const sky = $.props.sky?.value;
      const to = $.props.attrs?.for;
      if (!walk || !sky || !to) return $;
      const start = on || followed($.props, walk, sky);
      if (!start) return $;
      const [first, last] = spanOf(sky);
      const minutes = 60 * (first + x * (last - first) - hourOf(start));
      const value = String(milesAt(walk, clamp(minutes, 0, lasts(walk))));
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
    const { value: walk = null, origin = null } = h.props.walk ?? {};
    const sky = h.props.sky?.value ?? null;
    if (!walk || !sky) return renderHost(h, (root) => root);
    const { value: picked = "", disabled = true } = h.props.starts?.value ?? {};
    const place = h.props.place?.value ?? null;
    const starts = startsOf(h.props);
    const [first, last] = spanOf(sky);
    const across = (hour) => `${(100 * (hour - first)) / (last - first)}%`;
    const band = (from, to) => ({
      left: across(from),
      width: `${(100 * (to - from)) / (last - first)}%`,
    });
    const row = ({ value, label }, n) => {
      const sets = hourOf(value);
      const [on, off] = onRock(walk, sets);
      const worst = worstOn(walk, sky, value);
      const then = place === null ? null : sets + at(walk, place).minutes / 60;
      return h.div
        .key(value)
        .class("start")
        .class(value === picked ? "picked" : false)
        .attr("data-followed", value === followed(h.props, walk, sky) ? "" : undefined)
        .style({ "grid-row": String(n + 2) })
        .attrs(
          itemMarks(`start-${value}`, origin, {
            identity: value,
            label: `Leave ${label}`,
          }),
        )
        .children(
          h.button
            .attr("type", "button")
            .attr("aria-pressed", String(value === picked))
            .prop("disabled", disabled)
            .on("click", Msg.Picked({ start: value }))
            .children(label),
          h.div
            .class("day")
            .onMount(Pointing({ on: value }))
            .children(
              h.i.class("out").style(band(sets, sets + lasts(walk) / 60)),
              h.i.class("rock").style(band(on, off)),
              during(sky, on, off)
                .filter(({ thunder }) => thunder >= STORM)
                .map(({ from, to }) =>
                  h.i.key(`struck-${from}`).class("struck").style(band(from, to)),
                ),
              n === 0 &&
                h.span
                  .class("told")
                  .style({ left: across(off) })
                  .children("on bare rock"),
              then !== null && h.i.class("here-line").style({ left: across(then) }),
              then !== null &&
                h.strong
                  .class("then")
                  .attr("data-side", then > last - 5 ? "left" : "right")
                  .style({ left: across(then) })
                  .children(clock(then)),
            ),
          h.strong
            .class("worst")
            .attr("data-tone", worst >= STORM ? "danger" : undefined)
            .children(`${worst}%`),
        );
    };
    return renderHost(h, (root) =>
      root.children(
        h.div.class("sky").children(
          h.div.class("air").style({
            background: `linear-gradient(to right, ${colors(sky).join()})`,
            "grid-row": `1 / ${starts.length + 2}`,
          }),
          h.div
            .class("clouds")
            .attr("role", "img")
            .attr(
              "aria-label",
              `Chance of thunder: ${sky.hours
                .filter(({ thunder }) => thunder)
                .map(({ at: hour, thunder }) => `${clock(hour)} ${thunder}%`)
                .join(", ")}`,
            )
            .onMount(Pointing({ on: "" }))
            .children(
              sky.hours.map(({ at: hour, cloud, thunder }) =>
                h.span
                  .key(`hour-${hour}`)
                  .class("hour")
                  .attrs({
                    "data-storm": thunder >= STORM ? "" : undefined,
                    "data-third": hour % 3 ? undefined : "",
                  })
                  .style({
                    ...band(hour, hour + 1),
                    "--cloud": String(cloud / 100),
                    "--thunder": String(thunder / 100),
                  })
                  .children(
                    h.i.class("puff"),
                    thunder >= STORM &&
                      h.svg
                        .attr("viewBox", "0 0 11 16")
                        .children(h.path.attr("d", BOLT)),
                    thunder >= 10 &&
                      h.span
                        .class("chance")
                        .children(String(thunder), h.span.children("%")),
                  ),
              ),
            ),
          starts.map(row),
          h.div.class("clock").children(
            sky.hours.map(({ at: hour }) =>
              h.span
                .key(`at-${hour}`)
                .attr("data-third", hour % 3 ? undefined : "")
                .style({ left: across(hour) })
                .children(nameOf(hour)),
            ),
          ),
          h.span.class("head leave").children("Leave"),
          h.span.class("head most").children("Worst on the rock"),
        ),
      ),
    );
  },
});
