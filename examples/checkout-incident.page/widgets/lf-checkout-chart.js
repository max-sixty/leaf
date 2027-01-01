/* lf-checkout-chart: failed checkouts and response time, minute by minute, and the
 * stretch of the hour being read. It owns that stretch: the pointer draws it (`brush.js`),
 * the keyboard moves either end, and other widgets ask for one with `--show`. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  InputReading,
  Kept,
  Leaf,
  Tell,
  itemMarks,
  renderHost,
  widgetProps,
} from "/runtime/leaf.js";
import { offerAttributes } from "/runtime/lib/controls.js";
import {
  along,
  clock,
  count,
  minuteOf,
  readStretch,
  spell,
  sumIn,
  within,
} from "../hour.js";
import { Brush } from "./brush.js";

const Msg = UiSchema.TaggedEnum({
  Dragged: { from: Schema.Number, to: Schema.Number },
  Moved: { end: Schema.Literals(["from", "to"]), minute: Schema.Number },
  Asked: { command: Schema.String, value: Schema.String },
});
const Drag = Brush(Msg.Dragged);

const Stretch = Kept.atom({
  key: "stretch",
  schema: Schema.NullOr(Schema.Struct({ from: Schema.String, to: Schema.String })),
  defaultValue: () => null,
});

const hourOf = ({ from, minutes }) => ({
  from,
  to: clock(minuteOf(from) + minutes.length),
});
const TOP = { failed: 120, p95: 2500 };
const seconds = (ms) => `${(ms / 1000).toFixed(2)} s`;

const Chart = Html.component({
  name: "lf-checkout-chart",
  props: Schema.Struct({ ...widgetProps, data: Schema.optional(InputReading()) }),
  model: Schema.Null,
  message: Msg,
  reads: {
    stretch: { provider: Stretch, select: (_model, props) => props },
    leaf: {
      provider: Leaf,
      optional: true,
      onChange: (ask) =>
        ask?._tag === "Invoke"
          ? Msg.Asked({ command: ask.command, value: ask.value })
          : undefined,
    },
  },
}).make({
  init: () => null,
  update: {
    Dragged: ($, { from, to }) => show($, (start) => [start + from, start + to]),
    Moved: ($, { end, minute }) =>
      show($, () => {
        const now = $.reads.stretch ?? readStretch($.props.attrs.opens);
        const [from, to] = [minuteOf(now.from), minuteOf(now.to)];
        return end === "from"
          ? [Math.min(minute, to - 1), to]
          : [from, Math.max(minute, from + 1)];
      }),
    Asked: ($, { command, value }) => {
      const asked = command === "--show" ? readStretch(value) : null;
      return asked ? show($, () => [minuteOf(asked.from), minuteOf(asked.to)]) : $;
    },
  },
  view: (h) => {
    const data = h.props.data?.value;
    if (!data)
      return renderHost(h, (root) =>
        root.children("The checkout figures haven't come."),
      );
    const hour = hourOf(data);
    const stretch = h.reads.stretch ?? readStretch(h.props.attrs.opens);
    const start = minuteOf(hour.from);
    const [from, to] = [minuteOf(stretch.from), minuteOf(stretch.to)];
    const total = (field) =>
      sumIn(
        data.minutes.map((minute) => minute[field]),
        hour.from,
        stretch,
      );

    const grid = (field, values, words) =>
      values.map((value) =>
        h.div
          .key(`${field}-${value}`)
          .class("grid")
          .style({ bottom: `${(value / TOP[field]) * 100}%` })
          .children(h.span.children(words(value))),
      );
    const column = (minute, i) => {
      const time = clock(start + i);
      const words = `${time}, ${count(minute.failed)} of ${count(minute.checkouts)} failed, ${seconds(minute.p95)}`;
      return h.div
        .key(time)
        .class("minute", start + i >= from && start + i < to && "in")
        .attrs({
          ...itemMarks(time, h.props.data.origin, { label: words }),
          title: words,
        })
        .children(h.i.style({ "--share": String(minute.failed / TOP.failed) }));
    };
    const handle = (end, label) =>
      h.label
        .key(end)
        .class("end")
        .attr("data-lf-focus-face", "")
        .style({ left: `${along(hour, stretch[end]) * 100}%` })
        .children(
          h.input
            .attrs({
              ...offerAttributes("input", "", { type: "range" }),
              type: "range",
              min: String(start),
              max: String(start + data.minutes.length),
              "aria-label": label,
              "aria-valuetext": stretch[end],
              "data-lf-focus-face": "control",
            })
            .prop("value", String(minuteOf(stretch[end])))
            .on("input", ({ value }) => Msg.Moved({ end, minute: Number(value) })),
        );

    return renderHost(h, (root) =>
      root.children(
        Tell(h, {
          key: "stretch",
          props: {
            outputs: {
              stretch,
              totals: {
                at: `${data.day}T${hour.to}:00Z`,
                metrics: {
                  checkouts: { value: total("checkouts") },
                  failed: { value: total("failed") },
                  length: { value: (to - from) * 60, unit: "s" },
                },
              },
            },
          },
        }),
        h.div
          .class("plot")
          .onMount(
            Drag({ from: from - start, to: to - start, length: data.minutes.length }),
          )
          .children(
            h.div.class("band").style({
              left: `${along(hour, stretch.from) * 100}%`,
              right: `${(1 - along(hour, stretch.to)) * 100}%`,
            }),
            h.div
              .class("failed")
              .children(
                h.b.children("Failed checkouts a minute"),
                grid("failed", [0, 50, 100], String),
              ),
            h.div.class("p95").children(
              h.b.children("Response time, 95th percentile"),
              grid("p95", [0, 1000, 2000], (ms) => `${ms / 1000} s`),
              h.svg
                .attrs({
                  viewBox: `0 0 ${data.minutes.length} ${TOP.p95}`,
                  preserveAspectRatio: "none",
                  "aria-hidden": "true",
                })
                .children(
                  h.polyline.attr(
                    "points",
                    data.minutes
                      .map(({ p95 }, i) => `${i + 0.5},${TOP.p95 - p95}`)
                      .join(" "),
                  ),
                ),
            ),
            h.div.class("minutes").children(data.minutes.map(column)),
            handle("from", "Start of the stretch"),
            handle("to", "End of the stretch"),
            h.output
              .style({
                "--middle": String(
                  (along(hour, stretch.from) + along(hour, stretch.to)) / 2,
                ),
              })
              .children(`${stretch.from} – ${stretch.to}`),
          ),
        h.div
          .class("ticks")
          .attr("aria-hidden", "true")
          .children(
            [0, 10, 20, 30, 40, 50, 60].map((i) =>
              h.span
                .key(String(i))
                .style({ left: `${(i / data.minutes.length) * 100}%` })
                .children(clock(start + i)),
            ),
          ),
      ),
    );
  },
});

// Keeps the stretch that `pick` gives, as its two ends in minutes of the day, given the
// minute the hour starts.
function show($, pick) {
  const data = $.props.data?.value;
  if (!data) return $;
  const hour = hourOf(data);
  const next = within(hour, ...pick(minuteOf(hour.from)));
  return readStretch(spell(next)) ? $.run(Stretch.set($.props, next)) : $;
}

export default Chart;
