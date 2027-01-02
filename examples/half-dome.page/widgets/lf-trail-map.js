// The ground a walk crosses, with a dot at the place another drawing of it holds.

import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { InputReading, Invoke, renderHost, widgetProps } from "/runtime/leaf.js";
import { at, whereabouts, At, Pointing } from "../walk.js";

const Msg = UiSchema.TaggedEnum({ At });

// How near the trail the pointer has to be, in the map's units.
const REACH = 90;

const walkOf = (props) => props.walk?.value ?? null;
const placeOf = (props) => props.place?.value ?? null;

// The trail's point under the pointer. Where the way back runs beside the way up, the one
// nearer the place already held, so that a pointer following the trail stays on its leg.
const under = (walk, x, y, held) => {
  const near = walk.trail
    .map(([mi, px, py]) => ({ mi, off: Math.hypot(px - x, py - y) }))
    .filter(({ off }) => off < REACH);
  const closest = Math.min(...near.map(({ off }) => off));
  return near
    .filter(({ off }) => off < closest + 6)
    .sort((a, b) => Math.abs(a.mi - held) - Math.abs(b.mi - held))[0];
};

export default Html.component({
  name: "TrailMap",
  props: Schema.Struct({
    ...widgetProps,
    walk: Schema.optional(InputReading()),
    place: Schema.optional(InputReading()),
  }),
  model: Schema.Struct({}),
  message: Msg,
}).make({
  init: () => ({}),
  update: {
    At: ($, { x, y }) => {
      const walk = walkOf($.props);
      if (!walk) return $;
      const { width, height } = walk.map;
      const found = under(walk, x * width, y * height, placeOf($.props) ?? 0);
      const to = $.props.attrs?.for;
      return found && to
        ? $.run(Invoke.make({ to, command: "--set", value: String(found.mi) }))
        : $;
    },
  },
  view: (h) => {
    const walk = walkOf(h.props);
    if (!walk) return renderHost(h, (root) => root);
    const { width, height, contours, bands, water, marks, mile } = walk.map;
    const place = placeOf(h.props);
    const here = place === null ? null : at(walk, place);
    const put = ({ x, y }) => ({
      left: `${(100 * x) / width}%`,
      top: `${(100 * y) / height}%`,
    });
    // On the side with more room, where the words wrap once it runs out.
    const beside = (at) => {
      const { left, top } = put(at);
      return at.x > width * 0.5
        ? { right: `calc(100% - ${left})`, top }
        : { left, top };
    };
    const [from, to] = walk.bare;
    const line = (rows) => `M${rows.map(([, x, y]) => `${x} ${y}`).join("L")}`;
    return renderHost(h, (root) =>
      root.children(
        h.div
          .class("map")
          .style({ "aspect-ratio": `${width} / ${height}` })
          .onMount(Pointing({ on: "map" }))
          .children(
            h.svg
              .attr("viewBox", `0 0 ${width} ${height}`)
              .attr("role", "img")
              .attr("aria-label", "Map of the walk, from Happy Isles to Half Dome")
              .children(
                bands.map(({ ft, d }) =>
                  h.path.key(`band-${ft}`).class("band").attr("d", d),
                ),
                contours.map(({ ft, d }) =>
                  h.path
                    .key(`line-${ft}`)
                    .class(ft % 1000 ? "contour" : "contour thousand")
                    .attr("d", d),
                ),
                h.path.class("water").attr("d", water),
                h.path.class("trail").attr("d", line(walk.trail)),
                h.path
                  .class("trail bare")
                  .attr("d", line(walk.trail.filter(([mi]) => mi >= from && mi <= to))),
              ),
            marks
              // The place's own label names a mark it stands on.
              .filter(({ x, y }) => !here || Math.hypot(x - here.x, y - here.y) > 15)
              .map(({ name, x, y, kind, side }) =>
                h.span
                  .key(name)
                  .class(`mark ${kind}`)
                  .attr("data-side", side)
                  .style(put({ x, y }))
                  .children(name),
              ),
            h.span
              .class("scale")
              .style({ width: `${(100 * mile) / width}%` })
              .children("1 mile"),
            here && h.i.class("here").style(put(here)),
            here &&
              h.span
                .class("said")
                .style(beside(here))
                .children(h.strong.children(whereabouts(walk, place))),
          ),
      ),
    );
  },
});
