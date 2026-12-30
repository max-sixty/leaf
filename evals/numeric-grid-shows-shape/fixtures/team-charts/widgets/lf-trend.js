/* lf-trend: a line per series of the table inside it, on one axis, with the table's
 * exact values in a disclosure below. The table is the widget's authored content, drawn
 * inside the disclosure in `[data-lf-authored]`, so a reader who opens it reads and comments
 * on the page's own cells. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  renderHost,
  renderSource,
  sourceText,
  widgetProps,
} from "/runtime/effect-widget.js";

const WIDTH = 640;
const HEIGHT = 240;
const PAD = 32;
// Room right of the last point for each series' name.
const NAMES = 80;
const COLORS = ["#2f6f9f", "#b5532a", "#4f7d3a", "#7a4f9a"];

// The authored table's rows, each a list of its cells' words.
function rowsOf(nodes) {
  const rows = [];
  const walk = (node) => {
    if (typeof node === "string") return;
    if (node.tag === "tr") {
      rows.push(
        node.children
          .filter((cell) => typeof cell !== "string" && /^t[dh]$/.test(cell.tag))
          .map((cell) => sourceText(cell).trim()),
      );
      return;
    }
    node.children.forEach(walk);
  };
  nodes.forEach(walk);
  return rows;
}

function chartOf(nodes) {
  const [head, ...rows] = rowsOf(nodes);
  const names = head ? head.slice(1) : [];
  const values = rows.map((row) => row.slice(1).map(Number));
  const all = values.flat().filter(Number.isFinite);
  const low = Math.min(0, ...all);
  const high = Math.max(1, ...all);
  const x = (i) => PAD + (i * (WIDTH - PAD - NAMES)) / Math.max(1, rows.length - 1);
  const y = (v) => HEIGHT - PAD - ((v - low) * (HEIGHT - 2 * PAD)) / (high - low);
  return {
    axisLabels: rows.map((row, i) => ({ text: row[0] ?? "", x: x(i) })),
    series: names.map((name, s) => ({
      name,
      color: COLORS[s % COLORS.length],
      points: values.map((row, i) => `${x(i)},${y(row[s])}`).join(" "),
      labelY: y(values.at(-1)?.[s] ?? 0) + 4,
    })),
  };
}

const Trend = Html.component({
  name: "Trend",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const children = h.props.children ?? [];
    const label = h.props.attrs?.label ?? "";
    const { axisLabels, series } = chartOf(children);
    return renderHost(h, (root) =>
      root.children(
        h.figure
          .attr("data-lf-gen", "1")
          .style({ margin: "0" })
          .children(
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
            h.figcaption
              .style({ height: "20px", "line-height": "20px" })
              .children(label),
          ),
        h.details.children(
          h.summary
            .attr("data-lf-gen", "1")
            .style({ height: "24px", "line-height": "24px" })
            .children("Values"),
          h.div
            .attr("data-lf-authored", "")
            .style({ display: "contents" })
            .children(renderSource(h, children)),
        ),
      ),
    );
  },
});

export default defineWidget("lf-trend", Trend);
