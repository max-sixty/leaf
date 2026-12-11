/* lf-metric: one live reading from a `metrics` source (registry.json), drawn as its
 * number, a bar, a sparkline, or the age of the source's readings.
 *
 * A feeder outside the conversation replaces the source's value at each poll, and Leaf
 * passes each value to every element bound to it as the `metrics` prop. So the widget is
 * a view of its props alone: no Model, messages or Commands, and each new value redraws
 * the same nodes with new words, so a reader's selection and the page around them hold.
 *
 * The decisions it embodies:
 *
 * - The value is the feeder's, the thresholds the page's. A reading carries its number,
 *   unit and recent series, which any feeder can produce and an agent reads straight
 *   from the source's file; `warn` and `danger` are the author's judgement of what needs
 *   a look, so they stand in markup, where a revision records them. A metric turns warn
 *   or danger from its threshold on, upward, or downward where `danger` stands below
 *   `warn`, and the tone colours every view of it.
 * - A reading's figure keeps three significant figures, and whole numbers from 100 up,
 *   unless `digits` fixes the digits after the point. Seconds (`unit: "s"`) take the
 *   largest of h, min, s and ms that leaves a whole number in front, a percentage
 *   (`%`) its sign, and any other unit its word after a no-break space.
 * - No reading, whether the value is `null`, the source lacks the key or no value has
 *   arrived, draws a dash: an old figure would read as current.
 * - The figure is no datum, so a reader comments on the words around it rather than on
 *   the figure. Leaf names a datum by the id of the widget that drew it
 *   (`records/projection/data.js`, `projectMarked`), which would ask an id of every
 *   metric on a dashboard; a datum anchored in the nearest section with an id would let
 *   the figure carry its key and follow the reading across polls. */
import { Html, Schema } from "/vendor/effect-ui.js";
import { defineWidget, widgetProps } from "/runtime/effect-widget.js";
import { strictRef } from "/runtime/lib/effect-helpers.js";
import type { DataMetrics } from "../../../browser/types/contract.js";

type Tone = "warn" | "danger" | undefined;

const Metrics = strictRef(
  (value: unknown): value is DataMetrics => typeof value === "object" && value !== null,
);

const MetricProps = Schema.Struct({
  ...widgetProps,
  metrics: Schema.optional(Schema.NullOr(Metrics)),
});

const NONE = "–";

// Leaf's own `<lf-age>`, which every page defines (runtime/age.js).
const Age = Html.customElement({ tag: "lf-age" });

const figure = (value: number, digits: number | undefined) =>
  new Intl.NumberFormat(
    undefined,
    digits !== undefined
      ? { minimumFractionDigits: digits, maximumFractionDigits: digits }
      : Math.abs(value) >= 100
        ? { maximumFractionDigits: 0 }
        : { maximumSignificantDigits: 3 },
  ).format(value);

const DURATIONS = [
  [3600, "h"],
  [60, "min"],
  [1, "s"],
  [0.001, "ms"],
] as const;

/** A figure in its unit, or a dash where there is none. */
const words = (value: number | null, unit: string | undefined, digits?: number) => {
  if (value === null) return NONE;
  if (unit === "s") {
    const [size, symbol] =
      DURATIONS.find(([size]) => Math.abs(value) >= size) ?? DURATIONS[3];
    return `${figure(value / size, digits)}\u00a0${symbol}`;
  }
  if (unit === "%") return `${figure(value, digits)}%`;
  return unit ? `${figure(value, digits)}\u00a0${unit}` : figure(value, digits);
};

/** The tone `value` takes from the author's thresholds. */
const toneOf = (
  value: number | null | undefined,
  warn: number | undefined,
  danger: number | undefined,
): Tone => {
  if (value === null || value === undefined) return undefined;
  const lowerIsWorse = warn !== undefined && danger !== undefined && danger < warn;
  const past = (limit: number | undefined) =>
    limit !== undefined && (lowerIsWorse ? value <= limit : value >= limit);
  return past(danger) ? "danger" : past(warn) ? "warn" : undefined;
};

const numberAttr = (text: string | undefined) =>
  text === undefined ? undefined : Number(text);

// The series as a polyline in a box one unit tall and a unit wide per step, which the
// sheet stretches to the element's width; a flat series runs through the middle.
const points = (series: readonly number[]) => {
  const low = Math.min(...series);
  const span = Math.max(...series) - low;
  return series
    .map((value, step) => `${step},${span ? 1 - (value - low) / span : 0.5}`)
    .join(" ");
};

export const Metric = Html.component({
  name: "lf-metric",
  props: MetricProps,
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const attrs = h.props.attrs ?? {};
    const metrics = h.props.metrics ?? null;
    if (attrs.view === "age")
      return metrics
        ? Age(h).attr("datetime", metrics.at)
        : h.span.class("lf-metric-value").children(NONE);

    const key = attrs.key ?? "";
    const reading = metrics?.metrics[key];
    const value = reading?.value ?? null;
    const unit = reading?.unit;
    const digits = numberAttr(attrs.digits);
    const say = (figure: number | null) => words(figure, unit, digits);
    const tone = toneOf(value, numberAttr(attrs.warn), numberAttr(attrs.danger));

    if (attrs.view === "bar") {
      const max = Number(attrs.max);
      const fill =
        value === null || !(max > 0) ? 0 : Math.min(1, Math.max(0, value / max));
      return h.span
        .class("lf-metric-bar")
        .attrs({
          role: "meter",
          "aria-label": key,
          "aria-valuemin": "0",
          "aria-valuemax": String(max),
          "aria-valuenow": value === null ? undefined : String(value),
          "aria-valuetext": `${say(value)} of ${say(max)}`,
          "data-lf-tone": tone,
        })
        .style({ "--lf-metric-fill": String(fill) });
    }

    if (attrs.view === "spark") {
      const series = reading?.series ?? [];
      const drawable = series.length > 1;
      return h.svg
        .class("lf-metric-spark")
        .attrs({
          viewBox: `0 0 ${Math.max(1, series.length - 1)} 1`,
          preserveAspectRatio: "none",
          role: "img",
          "aria-label": drawable
            ? `${key}: ${series.length} readings from ${say(Math.min(...series))} to ${say(Math.max(...series))}, latest ${say(series.at(-1) ?? null)}`
            : `${key}: no readings`,
          "data-lf-tone": tone,
        })
        .children(drawable ? h.polyline.attr("points", points(series)) : null);
    }

    return h.span
      .class("lf-metric-value")
      .attr("data-lf-tone", tone)
      .children(say(value));
  },
});

export default defineWidget("lf-metric", Metric);
