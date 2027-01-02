// The height of a walk against the miles walked. It owns the place the reader is looking
// at, which every other drawing of the walk reads and asks it to change.

import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  InputReading,
  Leaf,
  renderHost,
  widgetProps,
  withKeys,
} from "/runtime/leaf.js";
import { clamp } from "/runtime/lib/rect.js";
import { at, length, whereabouts, At, Pointing } from "../walk.js";

const Msg = UiSchema.TaggedEnum({
  At,
  Stepped: { by: Schema.Number },
  Went: { mi: Schema.Number },
});

const walkOf = (props) => props.walk?.value ?? null;
// How far down the drawing a height stands, as a percentage, with room under the lowest
// place on the walk and over the highest, and the round heights to rule across it.
const scaleOf = ({ trail }) => {
  const heights = trail.map(([, , , feet]) => feet);
  const [low, high] = [Math.min(...heights), Math.max(...heights)];
  const floor = low - (high - low) * 0.11;
  const ceiling = high + (high - low) * 0.055;
  const step =
    [200, 500, 1000, 2000].find((feet) => (ceiling - floor) / feet <= 4) ?? 5000;
  const levels = [];
  for (let feet = Math.ceil(floor / step) * step; feet < ceiling; feet += step)
    levels.push(feet);
  return { up: (feet) => (100 * (ceiling - feet)) / (ceiling - floor), levels };
};
// The round miles to mark along it.
const milesOf = (total) => {
  const step = [1, 2, 5, 10].find((miles) => total / miles <= 4) ?? 20;
  return Array.from({ length: Math.ceil(total / step) - 1 }, (_, i) => step * (i + 1));
};
const STEP = 0.1;

const go = ($, mi) => {
  const walk = walkOf($.props);
  return walk ? $.evolve({ mi: clamp(mi, 0, length(walk)) }) : $;
};

export default Html.component({
  name: "TrailClimb",
  props: Schema.Struct({ ...widgetProps, walk: Schema.optional(InputReading()) }),
  model: Schema.Struct({ mi: Schema.Number }),
  message: Msg,
  reads: {
    leaf: {
      provider: Leaf,
      optional: true,
      onChange: (ask) =>
        ask?._tag === "Invoke" && ask.command === "--go"
          ? Msg.Went({ mi: Number(ask.value) })
          : undefined,
      report: ({ mi }, props) => ({ outputs: { place: walkOf(props) ? mi : null } }),
    },
  },
}).make({
  init: ($) => ({ mi: Number($.props.attrs?.at ?? 0) }),
  update: {
    At: ($, { x }) => {
      const walk = walkOf($.props);
      return walk ? go($, x * length(walk)) : $;
    },
    // A step that would pass a stop lands on it, so the keys reach each one.
    Stepped: ($, { by }) => {
      const from = $.model.mi;
      const between = ({ mi }) => (mi - from) * (mi - from - by) < -1e-6;
      return go($, walkOf($.props)?.stops.find(between)?.mi ?? from + by);
    },
    Went: ($, { mi }) => (Number.isFinite(mi) ? go($, mi) : $),
  },
  view: (h, { mi }) => {
    const walk = walkOf(h.props);
    if (!walk) return renderHost(h, (root) => root);
    const total = length(walk);
    const across = (miles) => `${(100 * miles) / total}%`;
    const { up, levels } = scaleOf(walk);
    const here = at(walk, mi);
    const line = walk.trail.map(
      ([miles, , , feet]) =>
        `${((1000 * miles) / total).toFixed(1)} ${up(feet).toFixed(2)}`,
    );
    const [from, to] = walk.bare.map((miles) => (1000 * miles) / total);
    const area = `M0 100L${line.join("L")}L1000 100Z`;
    const key = (id, title, keys, message) => ({ id, title, keys, message });
    const rows = [
      key(
        "trail.back",
        "Back along the walk",
        ["ArrowLeft", "ArrowDown"],
        Msg.Stepped({ by: -STEP }),
      ),
      key(
        "trail.on",
        "On along the walk",
        ["ArrowRight", "ArrowUp"],
        Msg.Stepped({ by: STEP }),
      ),
      key("trail.start", "The start of the walk", ["Home"], Msg.Went({ mi: 0 })),
      key("trail.end", "The end of the walk", ["End"], Msg.Went({ mi: total })),
    ];
    return withKeys(h, { title: "The climb", rows }, (keys) =>
      renderHost(h, (root) =>
        root.children(
          keys
            .scope(h.div)
            .class("climb")
            .attr("tabindex", "0")
            .attr("role", "slider")
            .attr("aria-label", "Place on the walk")
            .attr("aria-valuemin", "0")
            .attr("aria-valuemax", total.toFixed(1))
            .attr("aria-valuenow", mi.toFixed(1))
            .attr(
              "aria-valuetext",
              `${whereabouts(walk, mi)}, ${Math.round(here.feet)} feet`,
            )
            .onMount(Pointing({ on: "climb" }))
            .children(
              h.svg
                .attr("viewBox", "0 0 1000 100")
                .attr("preserveAspectRatio", "none")
                .attr("aria-hidden", "true")
                .children(
                  h.defs.children(
                    h.clipPath.attr("id", "bare-rock").children(
                      h.rect.attrs({
                        x: String(from),
                        width: String(to - from),
                        y: "0",
                        height: "100",
                      }),
                    ),
                  ),
                  h.path.class("ground").attr("d", area),
                  h.path
                    .class("ground bare")
                    .attr("d", area)
                    .attr("clip-path", "url(#bare-rock)"),
                  h.path.class("line").attr("d", `M${line.join("L")}`),
                ),
              milesOf(total).map((miles) =>
                h.span
                  .key(`mi-${miles}`)
                  .class("miles")
                  .style({ left: across(miles) })
                  .children(`${miles} mi`),
              ),
              h.span
                .key("mi-end")
                .class("miles end")
                .children(`${total.toFixed(1)} mi`),
              levels.map((feet) =>
                h.span
                  .key(`ft-${feet}`)
                  .class("level")
                  .style({ top: `${up(feet)}%` })
                  .children(`${feet.toLocaleString("en-US")} ft`),
              ),
              h.i.class("here-line").style({ left: across(mi) }),
              h.i.class("here").style({ left: across(mi), top: `${up(here.feet)}%` }),
              h.span
                .class("said")
                .attr("data-side", mi > total * 0.7 ? "left" : "right")
                .style({ left: across(mi), top: `${up(here.feet)}%` })
                .children(
                  h.strong.children(
                    `${(Math.round(here.feet / 10) * 10).toLocaleString("en-US")} ft`,
                  ),
                  ` after ${mi.toFixed(1)} miles`,
                ),
            ),
        ),
      ),
    );
  },
});
