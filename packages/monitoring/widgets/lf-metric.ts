/* lf-metric: one live reading from a `metrics` source (registry.json), drawn as its
 * figure, a bar, a sparkline, or the age of the source's readings.
 *
 * A poller outside the conversation replaces the source's value. Each element reads only
 * the reading it names, through `DataReading` (`/runtime/effect-widget.js`): a figure,
 * bar or sparkline the value under `metrics` at its `key`, and an age the poll's `at`.
 * A poll that leaves a reading as it was redraws none of the elements that read it, so
 * a dashboard's cost per poll grows with the readings that changed, not with the
 * elements on it. The widget is a view of its props and its reading, with no Model,
 * messages or Commands, and a new reading redraws the same nodes with new words.
 *
 * The decisions it embodies:
 *
 * - The value is the poller's, and the thresholds are the page's. A reading carries its
 *   number, unit and recent series, which any poller can produce and an agent reads
 *   straight from the source's file. `warn` and `danger` are the author's judgement of
 *   what needs a look, so they stand in markup, where a revision records them. A reading
 *   takes a tone from its threshold on, upward, or downward where `danger` stands below
 *   `warn`, and the tone colours the figure, the bar and the sparkline alike. On the age,
 *   the thresholds are seconds, so a poller that stopped turns it amber, then red.
 * - A figure shows three significant figures, and whole numbers from 100 up, unless
 *   `digits` fixes the digits after the point. Seconds (`unit: "s"`) take the largest of
 *   d, h, min, s and ms whose rounded figure has a whole number in front. A unit that
 *   starts with a letter follows the figure after a no-break space, and any other, such
 *   as `%` or `/min`, joins it.
 * - A `null` value, a key the source lacks, a source with no value yet and a source that
 *   fails all draw `no data`, and a bar without a value a dashed track, since an old
 *   figure would read as current and a dash or an empty bar as zero. A `null` in a
 *   series is a gap the line breaks at, so the values either side keep their places in
 *   time.
 * - The figure is no datum, so a reader comments on the words around it rather than on
 *   the figure. Leaf names a datum by the id of the widget that drew it
 *   (`records/projection/data.js`, `projectMarked`), which would ask an id of every
 *   metric on a dashboard. A datum anchored in the nearest section with an id would let
 *   the figure carry its key and follow the reading across polls. */
import { AsyncResult, Atom, Html, Schema, UiAtom } from "/vendor/effect-ui.js";
import {
  Clock,
  DataReading,
  defineWidget,
  widgetProps,
} from "/runtime/effect-widget.js";
import type { DataMetrics } from "../../../browser/types/contract.js";

type Tone = "warn" | "danger" | undefined;
type MetricReading = DataMetrics["metrics"][string];

const MetricProps = Schema.Struct(widgetProps);

// A source's value reaches the page only once it fits its contract (`metrics`).
const metricOf = (value: unknown) =>
  value !== null && typeof value === "object" ? (value as MetricReading) : null;

const NONE = "no data";

const rounding = (value: number, digits: number | undefined) =>
  digits !== undefined
    ? { minimumFractionDigits: digits, maximumFractionDigits: digits }
    : Math.abs(value) >= 100
      ? { maximumFractionDigits: 0 }
      : { maximumSignificantDigits: 3 };

const figure = (value: number, digits: number | undefined) =>
  new Intl.NumberFormat(undefined, rounding(value, digits)).format(value);

// The number a figure shows, read back from a plain rendering of it.
const shown = (value: number, digits: number | undefined) =>
  Number(
    new Intl.NumberFormat("en-US", {
      ...rounding(value, digits),
      useGrouping: false,
    }).format(value),
  );

const DURATIONS = [
  [86400, "d"],
  [3600, "h"],
  [60, "min"],
  [1, "s"],
  [0.001, "ms"],
] as const;

/** A figure, the space before its unit and the unit, or `no data` alone where there is
 *  none. */
const parts = (
  value: number | null,
  unit: string | undefined,
  digits?: number,
): readonly [string, string, string] => {
  if (value === null) return [NONE, "", ""];
  if (unit === "s") {
    // The unit is chosen by the figure as rounded, so 59.98 s reads 1 min, not 60 s.
    const [size, symbol] =
      DURATIONS.find(([size]) => Math.abs(shown(value / size, digits)) >= 1) ??
      DURATIONS[4];
    return [figure(value / size, digits), "\u00a0", symbol];
  }
  if (!unit) return [figure(value, digits), "", ""];
  return [figure(value, digits), /^\p{L}/u.test(unit) ? "\u00a0" : "", unit];
};

/** A figure in its unit, or `no data` where there is none. */
const words = (value: number | null, unit: string | undefined, digits?: number) =>
  parts(value, unit, digits).join("");

/** The tone `value` takes from the author's thresholds. */
const toneOf = (
  value: number | null,
  warn: number | undefined,
  danger: number | undefined,
): Tone => {
  if (value === null) return undefined;
  const lowerIsWorse = warn !== undefined && danger !== undefined && danger < warn;
  const past = (limit: number | undefined) =>
    limit !== undefined && (lowerIsWorse ? value <= limit : value >= limit);
  return past(danger) ? "danger" : past(warn) ? "warn" : undefined;
};

const numberAttr = (text: string | undefined) =>
  text === undefined ? undefined : Number(text);

/** How many readings a series holds, its lowest, highest and last, in one pass however
 *  long it runs, or `null` where it holds none. */
const summary = (series: readonly (number | null)[]) => {
  let count = 0;
  let low = Infinity;
  let high = -Infinity;
  let last = 0;
  for (const value of series)
    if (value !== null) {
      count++;
      low = Math.min(low, value);
      high = Math.max(high, value);
      last = value;
    }
  return count ? { count, low, high, last } : null;
};

// The series as a path in a box one unit tall and a unit wide per step, which the sheet
// stretches to the element's width. A gap lifts the pen, and each run starts with a
// segment of no length, which a round cap draws as a dot, so a reading between two gaps
// still shows. A flat series runs through the middle.
const line = (series: readonly (number | null)[], low: number, high: number) => {
  let path = "";
  let run = false;
  series.forEach((value, step) => {
    if (value === null) run = false;
    else {
      const at = `${step},${high > low ? 1 - (value - low) / (high - low) : 0.5}`;
      path += run ? `L${at}` : `M${at}L${at}`;
      run = true;
    }
  });
  return path;
};

// Leaf's own `<lf-age>`, which every page defines (runtime/age.js).
const Age = Html.customElement({ tag: "lf-age" });

const AgeProps = Schema.Struct({
  at: Schema.String,
  warn: Schema.optional(Schema.String),
  danger: Schema.optional(Schema.String),
});

// The tone the readings' age takes from the page's thresholds, in seconds, as the page's
// clock ticks. A member is keyed by an age's props, and a tick that leaves its tone as it
// was redraws nothing.
const AgeTone = UiAtom.family(
  Atom.family(({ at, warn, danger }: typeof AgeProps.Type) => {
    const taken = Date.parse(at);
    return Atom.make((get) =>
      toneOf((get(Clock.atom) - taken) / 1000, numberAttr(warn), numberAttr(danger)),
    );
  }),
  { name: "lf-metric/AgeTone" },
);

const ReadingsAge = Html.component({
  name: "lf-metric/ReadingsAge",
  props: AgeProps,
  model: Schema.Null,
  message: Schema.Never,
  reads: { tone: { provider: AgeTone, select: (_model, props) => props } },
}).make({
  init: () => null,
  update: {},
  view: (h) => Age(h).attr("datetime", h.props.at).attr("data-lf-tone", h.reads.tone),
});

export const Metric = Html.component({
  name: "lf-metric",
  props: MetricProps,
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    // An age reads the poll's time, and any other view the reading under its key.
    reading: {
      provider: DataReading,
      select: (_model, { attrs = {} }) => ({
        source: attrs.source ?? "",
        contract: "metrics",
        path: attrs.view === "age" ? ["at"] : ["metrics", attrs.key ?? ""],
      }),
    },
  },
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const attrs = h.props.attrs ?? {};
    const read = h.reads.reading;
    const found = AsyncResult.isSuccess(read) ? read.value.value : null;
    if (attrs.view === "age")
      return typeof found === "string"
        ? ReadingsAge(h, {
            key: "age",
            props: { at: found, warn: attrs.warn, danger: attrs.danger },
          })
        : h.span.class("lf-metric-value").attr("data-lf-none", "").children(NONE);

    const key = attrs.key ?? "";
    const reading = metricOf(found);
    const value = reading?.value ?? null;
    const none = value === null ? "" : undefined;
    const unit = reading?.unit;
    const digits = numberAttr(attrs.digits);
    const say = (figure: number | null) => words(figure, unit, digits);
    const tone = toneOf(value, numberAttr(attrs.warn), numberAttr(attrs.danger));

    if (attrs.view === "bar") {
      const max = Number(attrs.max);
      const filled = value === null ? 0 : Math.min(max, Math.max(0, value));
      return h.span
        .class("lf-metric-bar")
        .attrs({
          role: "img",
          "aria-label": `${key}: ${value === null ? NONE : `${say(value)} of ${say(max)}`}`,
          "data-lf-tone": tone,
          "data-lf-none": none,
        })
        .style({ "--lf-metric-fill": String(filled / max) });
    }

    if (attrs.view === "spark") {
      const series = reading?.series ?? [];
      const readings = summary(series);
      return h.svg
        .class("lf-metric-spark")
        .attrs({
          viewBox: `0 0 ${Math.max(1, series.length - 1)} 1`,
          preserveAspectRatio: "none",
          role: "img",
          "aria-label": readings
            ? `${key}: ${figure(readings.count, 0)} reading${readings.count === 1 ? "" : "s"} from ${say(readings.low)} to ${say(readings.high)}, the last ${say(readings.last)}`
            : `${key}: ${NONE}`,
          "data-lf-tone": tone,
        })
        .children(
          readings ? h.path.attr("d", line(series, readings.low, readings.high)) : null,
        );
    }

    // The unit stands in a span of its own, so a page can set it apart from the figure.
    const [shownFigure, gap, shownUnit] = parts(value, unit, digits);
    return h.span
      .class("lf-metric-value")
      .attrs({ "data-lf-tone": tone, "data-lf-none": none })
      .children(
        shownFigure + gap,
        shownUnit ? h.span.class("lf-metric-unit").children(shownUnit) : null,
      );
  },
});

export default defineWidget("lf-metric", Metric);
