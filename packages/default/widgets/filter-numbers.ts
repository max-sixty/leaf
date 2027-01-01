/* A field of numbers in `lf-filter`: how its values spread, as bars, and the range of
 * them the reader keeps.
 *
 * A range takes in both its ends, and an open end is null. Dragging across the bars sets
 * a range, dragging the range moves it, a knob moves one end, and a press takes one bar,
 * or takes the range off where that bar is all of it. The two numbers above the bars are
 * the range itself, to type over. The bars are cut from every row's number, so filtering
 * never moves them. */
import { Html, HtmlCommand, Mount, Schema, UiSchema } from "/vendor/effect-ui.js";
import { nice, ticks } from "/vendor/ticks.esm.js";
import { actionPress, offerAttributes } from "/runtime/lib/controls.js";
import { listenEvents, noop } from "/runtime/lib/effect-helpers.js";
import { clamp } from "/runtime/lib/rect.js";
import { hold } from "/runtime/lib/widget-events.js";

export const Range = Schema.Struct({
  from: Schema.NullOr(Schema.Number),
  to: Schema.NullOr(Schema.Number),
});
export type Range = typeof Range.Type;
export const ANY: Range = { from: null, to: null };
export const isOn = ({ from, to }: Range) => from !== null || to !== null;
const same = (a: Range, b: Range) => a.from === b.from && a.to === b.to;
export const within = ({ from, to }: Range, value: number) =>
  (from === null || value >= from) && (to === null || value <= to);
// A number whose dots, if any, part its thousands and whose comma marks its decimals.
const DOTTED = /^-?(?:[1-9]\d{0,2}(?:\.\d{3})+|\d*)(?:,\d+)?[kKMB]?$/u;
// One that could be written either way, as `1.200` and `1,200` could.
const EITHER = /^-?(?:[1-9]\d{0,2}[.,]\d{3}|\d*)[kKMB]?$/u;
const stripped = (words: string, unit: string) =>
  words
    .replace(unit, "")
    .replace(unit.replace(/s$/u, ""), "")
    .replace(/[！-～]/gu, (wide) => wide.normalize("NFKC"))
    .replace(/[٠-٩۰-۹]/gu, (digit) => String(digit.charCodeAt(0) & 15))
    .replace("٫", ".")
    .replace(/[٬'’~≈\s]/gu, "")
    .replace("−", "-");
/** Whether a cell shows that its column writes dots between thousands, as `12,50` and
 *  `1.200.000` do. */
export const showsDots = (words: string, unit: string) => {
  const text = stripped(words, unit);
  return DOTTED.test(text) && !EITHER.test(text);
};
/** A number's words as `1200.5K`, without its field's unit or the marks people add to one,
 *  in whichever digits and marks its writer uses. Where it could be written either way, its
 *  column's `dots` decide. */
export const bare = (words: string, unit: string, dots: boolean) => {
  const text = stripped(words, unit);
  return DOTTED.test(text) && (dots || !EITHER.test(text))
    ? text.replaceAll(".", "").replace(",", ".")
    : text.replaceAll(",", "");
};

// ---- Bars ----------------------------------------------------------------------------

/** A bar holds the values from `low` to `high`, both among them. */
interface Bar {
  readonly low: number;
  readonly high: number;
}

interface Field {
  /** Every row's number, written with this many decimals. */
  readonly values: readonly number[];
  readonly decimals: number;
}

const BARS = 16;
const figure = (value: number, decimals: number) =>
  value.toLocaleString("en", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
/** The narrowest a field gets, in digits. */
const ROOM = 20;
/** The digits a field needs: `ROOM`, or as many as its longest range takes, so that
 *  setting a range never makes it outgrow its place. */
export const roomOf = ({
  values,
  decimals,
  unit,
}: Field & { readonly unit: string }) => {
  const ends = [Math.min(...values), Math.max(...values)];
  const longest = Math.max(...ends.map((value) => figure(value, decimals).length));
  return Math.max(ROOM, 2 * longest + unit.length + 5);
};
/** A number on the axis, `at` a share of the way along the bars. */
interface Name {
  readonly at: number;
  readonly text: string;
}
/** Whether a digit's room or more parts each name from the next, in the narrowest field
 *  and so in any other. */
const clear = (names: readonly Name[]) => {
  const start = ({ at, text }: Name) => at * (ROOM - text.length);
  return names
    .slice(1)
    .every((name, i) => start(name) >= start(names[i]!) + names[i]!.text.length + 1);
};
const barAt = (lows: readonly number[], value: number) =>
  Math.max(
    0,
    lows.findLastIndex((low) => low <= value),
  );
const count = (lows: readonly number[], values: readonly number[]) => {
  const counts = lows.map(() => 0);
  for (const value of values) counts[barAt(lows, value)]! += 1;
  return counts;
};
// The same steps through each power of ten.
const growing = (low: number, high: number, steps: readonly number[]) => {
  const first = Math.floor(Math.log10(low));
  const powers = Math.floor(Math.log10(high)) + 2 - first;
  return Array.from({ length: powers }, (_, at) =>
    steps.map((step) => Number(`${step}e${first + at}`)),
  ).flat();
};

/** The bars over `values`, and the names on their axis. The bars grow by powers of ten
 *  where that spreads the rows over them more evenly than one step does, as for prices
 *  and durations with a long tail. */
function barsOf({ values, decimals }: Field) {
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const unit = 10 ** -decimals;
  // The edges as precise as the values, from the last below them all to the first above.
  const cut = (edges: readonly number[]) => {
    const kept = edges.filter((edge) => Number(edge.toFixed(decimals)) === edge);
    return kept.slice(barAt(kept, low), kept.findIndex((edge) => edge > high) + 1);
  };
  const even = cut(ticks(...nice(low, high + unit, BARS), BARS));
  const above = values.filter((value) => value > 0);
  const grown =
    low < 0 || !above.length
      ? even
      : cut([
          ...(low ? [] : [0]),
          ...growing(Math.min(...above), high, [1, 1.5, 2, 3, 5, 7]),
        ]);
  const crowding = (edges: readonly number[]) =>
    count(edges, values).reduce((sum, rows) => sum + rows * Math.log(rows || 1), 0);
  const edges = crowding(grown) < crowding(even) ? grown : even;
  const bars = edges.slice(0, -1).map((low, at): Bar => ({
    low,
    high: Number((edges[at + 1]! - unit).toFixed(decimals)),
  }));
  const numbers =
    edges === even
      ? ticks(edges[0]!, edges.at(-1)!, 5)
      : growing(low || unit, high, [1, 3]);
  const notation = Math.max(-low, high) < 1e4 ? "standard" : "compact";
  const named = bars.flatMap(({ low, high }, at): Name[] => {
    if (!numbers.includes(low)) return [];
    const text = low.toLocaleString("en", {
      notation,
      useGrouping: false,
      maximumFractionDigits: 6,
    });
    return [{ at: (at + (low === high ? 0.5 : 0)) / bars.length, text }];
  });
  // All of them, or every second, or every third, until they stand clear.
  const names = named
    .map((_, skipped) => named.filter((_, at) => at % (skipped + 1) === 0))
    .find(clear);
  return { bars, names };
}

const barOver = (bars: readonly Bar[], at: number) =>
  Math.min(bars.length - 1, Math.floor(at * bars.length));
/** The bars a range touches, as the edges it stands between. */
const edgesOf = (bars: readonly Bar[], { from, to }: Range) => {
  const last = to === null ? -1 : bars.findIndex(({ high }) => high >= to);
  return {
    from:
      from === null
        ? 0
        : barAt(
            bars.map(({ low }) => low),
            from,
          ),
    to: last < 0 ? bars.length : last + 1,
  };
};
/** The range that takes in the bars between two edges, at least one of them. */
const between = (bars: readonly Bar[], a: number, b: number): Range => {
  const first = Math.min(a, b, bars.length - 1);
  const end = Math.max(a, b, first + 1);
  return {
    from: first ? bars[first]!.low : null,
    to: end < bars.length ? bars[end - 1]!.high : null,
  };
};

// ---- The field -----------------------------------------------------------------------

const End = Schema.Literals(["from", "to"]);
type End = typeof End.Type;
// A place along the bars runs from 0 at their start to 1 at their end.
const Message = UiSchema.TaggedEnum({
  Pressed: { at: Schema.Number, knob: Schema.NullOr(End) },
  Pointed: { at: Schema.NullOr(Schema.Number) },
  Released: {},
  Cancelled: {},
  Clicked: { end: End },
  Typed: { end: End, text: Schema.String },
  /** The typed number is meant. */
  Settled: {},
  Cleared: {},
});

const Drag = Mount.makeStream("FilterNumbers.Drag", {}, (plot: HTMLElement) =>
  listenEvents<typeof Message.Type>((send, signal) => {
    // Leaf brings in no revision under the reader's hand.
    let release = () => {};
    const cancel = () => {
      release();
      send(Message.Cancelled());
    };
    // A finger down, until it has gone 8px. The browser takes one that goes up or down to
    // scroll the page, but Safari can end a quick scroll with a pointerup, as it ends a tap.
    let finger: PointerEvent | null = null;
    const scrolls = ({ clientX, clientY }: PointerEvent) => {
      if (!finger) return false;
      const across = Math.abs(clientX - finger.clientX);
      const down = Math.abs(clientY - finger.clientY);
      if (Math.max(across, down) < 8) return false;
      finger = null;
      return down > across;
    };
    const at = ({ clientX }: PointerEvent) => {
      const { left, width } = plot.getBoundingClientRect();
      return clamp((clientX - left) / width, 0, 1);
    };
    const on = (
      type: `pointer${"down" | "move" | "up" | "cancel" | "leave"}`,
      hear: (event: PointerEvent) => void,
    ) =>
      plot.addEventListener(type, (event) => event.isPrimary && hear(event), {
        signal,
      });
    on("pointerdown", (event) => {
      if (event.button !== 0 || !(event.target instanceof HTMLElement)) return;
      plot.setPointerCapture(event.pointerId);
      release = hold(plot);
      finger = event.pointerType === "touch" ? event : null;
      const { lfEnd: end } = event.target.dataset;
      send(
        Message.Pressed({
          at: at(event),
          knob: end === "from" || end === "to" ? end : null,
        }),
      );
    });
    on("pointermove", (event) => {
      if (scrolls(event)) cancel();
      else send(Message.Pointed({ at: at(event) }));
    });
    on("pointerleave", () => send(Message.Pointed({ at: null })));
    on("pointerup", (event) => {
      if (scrolls(event)) return cancel();
      release();
      send(Message.Released());
    });
    on("pointercancel", cancel);
    return () => release();
  }),
);

const Events = UiSchema.TaggedEnum({ Changed: { range: Range } });
const changed = (range: Range) => Events.Changed({ range });
const EndField = Html.ref("FilterNumbers.End", "input");

type Typed = { readonly end: End; readonly text: string };
/** `range` with a typed end: open where the field is empty, and `2K` as an axis writes
 *  it. An end typed past the other opens the other, to be typed next. Words that aren't
 *  one number in the field's unit change nothing. */
const withTyped = (
  range: Range,
  { end, text }: Typed,
  { unit, dots }: { readonly unit: string; readonly dots: boolean },
): Range => {
  const [, digits, scale = ""] =
    /^(-?(?:\d+\.?\d*|\.\d+))([kKMB]?)$/u.exec(bare(text, unit, dots)) ?? [];
  if (!digits && text.trim()) return range;
  const thousands = " KMB".indexOf(scale.toUpperCase() || " ");
  const typed = { [end]: digits ? Number(digits) * 1000 ** thousands : null };
  const next: Range = { ...range, ...typed };
  const past = next.from !== null && next.to !== null && next.from > next.to;
  return past ? { ...ANY, ...typed } : next;
};

export const NumberRange = Html.component({
  name: "FilterNumbers",
  props: Schema.Struct({
    label: Schema.String,
    unit: Schema.String,
    decimals: Schema.Number,
    /** Whether the column writes dots between thousands, and so the range too. */
    dots: Schema.Boolean,
    /** Every row's number, and those of the rows the other filters leave. */
    values: Schema.Array(Schema.Number),
    left: Schema.Array(Schema.Number),
    range: Range,
  }),
  model: Schema.Struct({
    /** The bar under the pointer. */
    bar: Schema.NullOr(Schema.Number),
    /** A press under way: what it took hold of, the bar and the range it began on, and
     *  whether it has moved off that bar. */
    held: Schema.NullOr(
      Schema.Struct({
        part: Schema.Literals(["from", "to", "range", "bars"]),
        bar: Schema.Number,
        range: Range,
        moved: Schema.Boolean,
      }),
    ),
    typed: Schema.NullOr(Schema.Struct({ end: End, text: Schema.String })),
  }),
  message: Message,
  events: Events,
}).make({
  init: () => ({ bar: null, held: null, typed: null }),
  update: {
    Pressed: ($, { at, knob }) => {
      const { range } = $.props;
      const { bars } = barsOf($.props);
      const bar = barOver(bars, at);
      const { from, to } = edgesOf(bars, range);
      const part = knob ?? (isOn(range) && bar >= from && bar < to ? "range" : "bars");
      return $.evolve({ held: () => ({ part, bar, range, moved: false }) });
    },
    Pointed: ($, { at }) => {
      const { held } = $.model;
      const { bars } = barsOf($.props);
      const bar = at === null ? null : barOver(bars, at);
      if (!held || at === null || bar === null) return $.evolve({ bar });
      const { part, bar: began, range } = held;
      const { from, to } = edgesOf(bars, range);
      const by = clamp(bar - began, -from, bars.length - to);
      const moved = held.moved || bar !== began;
      const set =
        part === "range"
          ? between(bars, from + by, to + by)
          : part === "bars"
            ? between(bars, Math.min(began, bar), Math.max(began, bar) + 1)
            : between(bars, Math.round(at * bars.length), part === "from" ? to : from);
      const next = $.evolve({ bar, held: () => ({ ...held, moved }) });
      const knob = part === "from" || part === "to";
      return (moved || knob) && !same(set, $.props.range)
        ? next.emit(changed(set))
        : next;
    },
    Released: ($) => {
      const { held } = $.model;
      const next = $.evolve({ held: null });
      if (!held || held.moved) return next;
      const one = between(barsOf($.props).bars, held.bar, held.bar + 1);
      if (same(one, $.props.range)) return next.emit(changed(ANY));
      return held.part === "from" || held.part === "to"
        ? next
        : next.emit(changed(one));
    },
    Cancelled: ($) => {
      const { held } = $.model;
      const next = $.evolve({ held: null });
      return held ? next.emit(changed(held.range)) : next;
    },
    // The number is taken whole, to type over: on the click, since Safari lets go of a
    // selection made as the press gives focus.
    Clicked: ($, { end }) => $.run(HtmlCommand.select(EndField.at(end), noop)),
    Typed: ($, { end, text }) => $.evolve({ typed: () => ({ end, text }) }),
    Settled: ($) => {
      const { typed } = $.model;
      return typed
        ? $.evolve({ typed: null }).emit(
            changed(withTyped($.props.range, typed, $.props)),
          )
        : $.model;
    },
    Cleared: ($) => $.emit(changed(ANY)),
  },
  view: (h, { bar: pointed, held, typed }) => {
    const { label, unit, decimals, dots, values, left, range } = h.props;
    const marked = (text: string) =>
      dots ? text.replace(/[.,]/gu, (mark) => (mark === "." ? "," : ".")) : text;
    const { bars, names } = barsOf(h.props);
    const lows = bars.map(({ low }) => low);
    const every = count(lows, values);
    const open = count(lows, left);
    const kept = count(
      lows,
      left.filter((value) => isOn(range) && within(range, value)),
    );
    const most = Math.max(...every);
    const edges = edgesOf(bars, range);
    const on = isOn(range) ? "" : undefined;

    const sign = /^\p{Sc}/u.test(unit) ? unit : "";
    const after = sign || !unit ? "" : /^\p{L}/u.test(unit) ? `\u00a0${unit}` : unit;

    const end = (which: End) => {
      const value = range[which];
      const reach = Math[which === "from" ? "min" : "max"](...values);
      return h.input
        .key(which)
        .ref(EndField.at(which))
        .attrs(offerAttributes("input", "lf-filter-end"))
        .attrs({
          inputmode: "decimal",
          name: `${label} ${which}`,
          autocomplete: "off",
          "aria-label": `${label} ${which}`,
          "data-lf-filter-open": value === null ? "" : undefined,
        })
        .value(
          typed?.end === which ? typed.text : marked(figure(value ?? reach, decimals)),
        )
        .on("click", Message.Clicked({ end: which }))
        .on("input", ({ value: text }) => Message.Typed({ end: which, text }))
        .on("change", Message.Settled())
        .on("blur", Message.Settled());
    };

    const said = held || pointed === null ? undefined : bars[pointed];
    const axis = said
      ? h.span
          .key("said")
          .style({ "--at": String((pointed! + 0.5) / bars.length) })
          .children(
            [...new Set([said.low, said.high])]
              .map((value) => `${sign}${marked(figure(value, decimals))}`)
              .join(" – "),
            after,
            h.b.children(String(open[pointed!])),
          )
      : names?.map(({ at, text }) =>
          h.span
            .key(text)
            .style({ "--at": String(at) })
            .children(marked(text)),
        );

    return h.div
      .class("lf-filter-number")
      .attr("role", "group")
      .attr("aria-label", unit ? `${label}, ${unit}` : label)
      .attr("data-lf-on", on)
      .style({
        "--from": String(edges.from / bars.length),
        "--to": String(edges.to / bars.length),
      })
      .children(
        h.div.class("lf-filter-head").children(
          h.span.class("lf-filter-name").children(
            label,
            actionPress(
              h,
              "mark",
              "lf-filter-off",
              `Clear ${label}`,
              { action: "close", key: "off" },
              (press) => press.on("click", Message.Cleared()),
            ),
          ),
          h.span
            .class("lf-filter-range")
            .children(
              h.label.children(sign, end("from")),
              h.label.children(" – ", sign, end("to"), after),
            ),
        ),
        h.div
          .class("lf-filter-plot")
          .attr("aria-hidden", "true")
          .onMount(Drag())
          .children(
            bars.map((_, at) =>
              h.i
                .key(String(at))
                .attr("data-lf-said", said && at === pointed ? "" : undefined)
                .style({
                  "--every": String(every[at]! / most),
                  "--open": String(open[at]! / most),
                  "--kept": String(kept[at]! / most),
                }),
            ),
            h.b.key("from").class("lf-filter-knob").attr("data-lf-end", "from"),
            h.b.key("to").class("lf-filter-knob").attr("data-lf-end", "to"),
          ),
        h.div.class("lf-filter-axis").attr("aria-hidden", "true").children(axis),
      );
  },
});
