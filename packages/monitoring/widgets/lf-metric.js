/* Compiled from lf-metric.ts by build/typescript.mjs; edit that file. */ /* lf-metric: one live reading from a `metrics` source (registry.json), drawn as its
 * figure, a bar, a sparkline, or the age of the source's readings.
 *
 * A poller outside the conversation replaces the source's value. Each element selects
 * the one place in it that it shows (`select`, below): a figure, bar or sparkline the
 * reading under `metrics` at its `key`, and an age the poll's `at`. Leaf passes that as
 * the `reading` prop, and a poll that leaves it as it was redraws none of the elements
 * that show it. The widget is a view of its props alone, with no Model, messages or
 * Commands, and a new reading redraws the same nodes with new words.
 *
 * The decisions it embodies:
 *
 * - The value is the poller's, and the thresholds are the page's. A reading carries its
 *   number, unit and recent series, which any poller can produce and an agent reads
 *   straight from the source's file. `warn` and `danger` are the author's judgement of
 *   what needs a look, so they stand in markup, where a revision records them. A reading
 *   takes a tone from its threshold on, upward, or downward where `danger` stands below
 *   `warn`, and the tone colours the figure and the bar. A sparkline takes it only where
 *   its line reaches a reading past a threshold, and its scale takes in the first
 *   threshold. On the age, the thresholds are seconds, so a poller that stopped turns it
 *   amber, then red.
 * - A figure shows three significant figures, and whole numbers from 100 up, unless
 *   `digits` fixes the digits after the point. Seconds (`unit: "s"`) take the largest of
 *   d, h, min, s and ms whose rounded figure has a whole number in front. A unit that
 *   starts with a letter follows the figure after a no-break space, and any other, such
 *   as `%` or `/min`, joins it.
 * - A `null` value, a key the source lacks, a source with no value yet and a source that
 *   fails all draw `no data`, and a bar without a value a dashed track, since an old
 *   figure would read as current and a dash or an empty bar as zero; Leaf says once why
 *   a source failed. A `null` in a series is a gap the line breaks at, so the values
 *   either side keep their places in time.
 * - The figure is no datum, so a reader comments on the words around it rather than on
 *   the figure. Leaf names a datum by the id of the widget that drew it
 *   (`base/widget-roots.js`, `drawingWidget`), which would ask an id of every
 *   metric on a dashboard. A datum anchored in the nearest section with an id would let
 *   the figure carry its key and follow the reading across polls. */
import { Atom, Html, Schema, UiAtom } from "/vendor/effect-ui.js";
import {
  Clock,
  defineWidget,
  drawRoot,
  InputReading,
  widgetProps,
} from "/runtime/effect-widget.js";
import { clamp } from "/runtime/lib/rect.js";



// One reading of a `metrics` poll (registry.json).
const Reading = Schema.Struct({
  value: Schema.NullOr(Schema.Number),
  unit: Schema.optional(Schema.String),
  series: Schema.optional(Schema.Array(Schema.NullOr(Schema.Number))),
});

const MetricProps = Schema.Struct({
  ...widgetProps,
  // The reading under the element's key, or for an age the poll's `at` (`select`).
  reading: Schema.optional(InputReading                              ()),
});

const NONE = "no data";

const rounding = (value        , digits                    ) =>
  digits !== undefined
    ? { minimumFractionDigits: digits, maximumFractionDigits: digits }
    : Math.abs(value) >= 100
      ? { maximumFractionDigits: 0 }
      : { maximumSignificantDigits: 3 };

// A small negative value that rounds to zero reads 0, not -0.
const figure = (value        , digits                    ) =>
  new Intl.NumberFormat(undefined, {
    ...rounding(value, digits),
    signDisplay: "negative",
  }).format(value);

// Smallest magnitude that rounds up to 1 under `rounding` (3 significant figures near 1
// is 3 decimal places), so duration unit selection matches `figure` without formatting.
const roundsToOne = (digits                    ) => 1 - 0.5 * 10 ** -(digits ?? 3);

const DURATIONS = [
  [86400, "d"],
  [3600, "h"],
  [60, "min"],
  [1, "s"],
  [0.001, "ms"],
]         ;

/** A figure, the space before its unit and the unit, or `no data` alone where there is
 *  none. */
const parts = (
  value               ,
  unit                    ,
  digits         ,
)                                    => {
  if (value === null) return [NONE, "", ""];
  if (unit === "s") {
    // The unit is chosen by the figure as rounded, so 59.98 s reads 1 min, not 60 s.
    const cutoff = roundsToOne(digits);
    const [size, symbol] =
      DURATIONS.find(([size]) => Math.abs(value / size) >= cutoff) ?? DURATIONS[4];
    return [figure(value / size, digits), "\u00a0", symbol];
  }
  if (!unit) return [figure(value, digits), "", ""];
  return [figure(value, digits), /^\p{L}/u.test(unit) ? "\u00a0" : "", unit];
};

/** A figure in its unit, or `no data` where there is none. */
const words = (value               , unit                    , digits         ) =>
  parts(value, unit, digits).join("");

/** The tone `value` takes from the author's thresholds. */
const toneOf = (
  value               ,
  warn                    ,
  danger                    ,
)       => {
  if (value === null) return undefined;
  const lowerIsWorse = warn !== undefined && danger !== undefined && danger < warn;
  const past = (limit                    ) =>
    limit !== undefined && (lowerIsWorse ? value <= limit : value >= limit);
  return past(danger) ? "danger" : past(warn) ? "warn" : undefined;
};

const numberAttr = (text                    ) =>
  text === undefined ? undefined : Number(text);

/** How many readings a series holds, its lowest, highest and last, in one pass however
 *  long it runs, or `null` where it holds none. */
const summary = (series                            ) => {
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
const line = (
  series                            ,
  { low, high }                               ,
) => {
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
  Atom.family(({ at, warn, danger }                      ) => {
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
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const attrs = h.props.attrs ?? {};
    const shown = h.props.reading?.value ?? null;
    if (typeof shown === "string")
      return drawRoot(h, (root) =>
        root.children(
          ReadingsAge(h, {
            key: "age",
            props: { at: shown, warn: attrs.warn, danger: attrs.danger },
          }),
        ),
      );
    const noData = () =>
      drawRoot(h, (root) =>
        root.children(
          h.span.class("lf-metric-value").attr("data-lf-none", "").children(NONE),
        ),
      );
    if (attrs.view === "age") return noData();

    const key = attrs.key ?? "";
    const reading = shown;
    const value = reading?.value ?? null;
    const none = value === null ? "" : undefined;
    const unit = reading?.unit;
    const digits = numberAttr(attrs.digits);
    const say = (figure               ) => words(figure, unit, digits);
    const warn = numberAttr(attrs.warn);
    const danger = numberAttr(attrs.danger);
    const tone = toneOf(value, warn, danger);

    if (attrs.view === "bar") {
      const max = Number(attrs.max);
      const filled = value === null ? 0 : clamp(value, 0, max);
      return drawRoot(h, (root) =>
        root.children(
          h.span
            .class("lf-metric-bar")
            .attrs({
              role: "img",
              "aria-label": `${key}: ${value === null ? NONE : `${say(value)} of ${say(max)}`}`,
              "data-lf-tone": tone,
              "data-lf-none": none,
            })
            .style({ "--lf-metric-fill": String(filled / max) }),
        ),
      );
    }

    if (attrs.view === "spark") {
      const series = reading?.series ?? [];
      const readings = summary(series);
      if (!readings) return noData();
      const scale = summary([...series, warn ?? danger ?? null]) ?? readings;
      const drawn = (part                            ) =>
        h.path.attr("d", line(part, scale));
      const tones = series.map((reading) => toneOf(reading, warn, danger));
      const reaching = (tone      ) =>
        series.map((reading, step) =>
          tones.slice(Math.max(0, step - 1), step + 2).includes(tone) ? reading : null,
        );
      return drawRoot(h, (root) =>
        root.children(
          h.svg
            .class("lf-metric-spark")
            .attrs({
              viewBox: `0 0 ${Math.max(1, series.length - 1)} 1`,
              preserveAspectRatio: "none",
              role: "img",
              "aria-label": `${key}: ${figure(readings.count, 0)} reading${readings.count === 1 ? "" : "s"} from ${say(readings.low)} to ${say(readings.high)}, the last ${say(readings.last)}`,
            })
            .children(
              drawn(series),
              (["warn", "danger"]         )
                .filter((tone) => tones.includes(tone))
                .map((tone) =>
                  drawn(reaching(tone)).key(tone).attr("data-lf-tone", tone),
                ),
            ),
        ),
      );
    }

    // The unit stands in a span of its own, with the space before it, so a page can set
    // it apart from the figure and every figure ends on its own last digit.
    const [shownFigure, gap, shownUnit] = parts(value, unit, digits);
    return drawRoot(h, (root) =>
      root.children(
        h.span
          .class("lf-metric-value")
          .attrs({ "data-lf-tone": tone, "data-lf-none": none })
          .children(
            shownFigure,
            shownUnit ? h.span.class("lf-metric-unit").children(gap + shownUnit) : null,
          ),
      ),
    );
  },
});

export default defineWidget("lf-metric", Metric, {
  select: {
    metrics: (attrs) => (attrs.view === "age" ? ["at"] : ["metrics", attrs.key ?? ""]),
  },
});
