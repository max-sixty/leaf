/* lf-trend: a line per series of the table inside it, on one axis, with the table's
 * exact values in a disclosure below. The table is the widget's authored content, slotted
 * into the disclosure, so a reader who opens it reads and comments on the page's own
 * cells. */
import { Html, Schema } from "/vendor/effect-ui.js";
import { defineWidget } from "/runtime/effect-widget.js";

const WIDTH = 640;
const HEIGHT = 240;
const PAD = 32;
// Room right of the last point for each series' name.
const NAMES = 80;
const COLORS = ["#2f6f9f", "#b5532a", "#4f7d3a", "#7a4f9a"];

const AxisLabel = Schema.Struct({
  text: Schema.String,
  x: Schema.Number,
});

const Series = Schema.Struct({
  name: Schema.String,
  color: Schema.String,
  points: Schema.String,
  labelY: Schema.Number,
});

const Trend = Html.component({
  name: "Trend",
  props: Schema.Struct({
    label: Schema.String,
    axisLabels: Schema.Array(AxisLabel),
    series: Schema.Array(Series),
  }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const { label, axisLabels, series } = h.props;
    return h.div.style({ display: "contents" }).children(
      h.figure.style({ margin: "0" }).children(
        h.svg
          .attrs({
            viewBox: `0 0 ${WIDTH} ${HEIGHT}`,
            role: "img",
            "aria-label": label,
          })
          .style({ width: "100%", height: `${HEIGHT}px`, display: "block" })
          .children(
            axisLabels.map(({ text, x }, i) =>
              h.svgText
                .key(`x-${i}`)
                .attrs({
                  x: String(x),
                  y: String(HEIGHT - 8),
                  "font-size": "12",
                  "text-anchor": "middle",
                  fill: "currentColor",
                })
                .children(text),
            ),
            series.map(({ name, color, points, labelY }, s) =>
              h.g.key(`s-${s}`).children(
                h.polyline.attrs({
                  fill: "none",
                  stroke: color,
                  "stroke-width": "2.5",
                  points,
                }),
                h.svgText
                  .attrs({
                    x: String(WIDTH - NAMES + 8),
                    y: String(labelY),
                    "font-size": "12",
                    fill: color,
                  })
                  .children(name),
              ),
            ),
          ),
        h.figcaption.style({ height: "20px", "line-height": "20px" }).children(label),
      ),
      h.details.children(
        h.summary.style({ height: "24px", "line-height": "24px" }).children("Values"),
        h.slot,
      ),
    );
  },
});

defineWidget("lf-trend", Trend, {
  shadow: true,
  inputs: (host) => {
    const [head, ...rows] = [...host.querySelectorAll("tr")].map((row) =>
      [...row.cells].map((cell) => cell.textContent.trim()),
    );
    const names = head ? head.slice(1) : [];
    const values = rows.map((row) => row.slice(1).map(Number));
    const all = values.flat().filter(Number.isFinite);
    const low = Math.min(0, ...all);
    const high = Math.max(1, ...all);
    const x = (i) => PAD + (i * (WIDTH - PAD - NAMES)) / Math.max(1, rows.length - 1);
    const y = (v) => HEIGHT - PAD - ((v - low) * (HEIGHT - 2 * PAD)) / (high - low);
    return {
      label: host.getAttribute("label") ?? "",
      axisLabels: rows.map((row, i) => ({ text: row[0] ?? "", x: x(i) })),
      series: names.map((name, s) => ({
        name,
        color: COLORS[s % COLORS.length],
        points: values.map((row, i) => `${x(i)},${y(row[s])}`).join(" "),
        labelY: y(values.at(-1)?.[s] ?? 0) + 4,
      })),
    };
  },
});
