/* lf-planet-explorer: every planet of a `planet-catalog` source, and the filters that
 * narrow them. A filter shows what pressing it would leave before it is pressed: a bar or
 * a value counts the planets the other filters pass (../planets.js, `read`). Every
 * filter that is on also stands as a chip, which takes it off, and where no planet is
 * left each filter offers the least change to it that would find one.
 *
 * The bars of a range are a listbox: the pointer presses or drags across them, and the
 * keyboard moves along them and picks, as in any list that takes several choices. Each
 * stands over its column, on whose scale the rows draw their values. The chart draws each
 * planet by two of the ranges, which the page can choose (`x`, `y`), on their scales, so a
 * box dragged on it sets both.
 *
 * Each row is a datum, and so is the line that counts the planets showing, keyed by the
 * spelling of the filters: Ask opens Leaf's comment box on either, and a link or a thread
 * on either brings its filters or its row back (`Leaf`). While they are away, a
 * thread rests on every planet, which is the same line and always shows (`standIn`). Leaf
 * rests one that names its data's source on the whole widget instead, where its card
 * opens over the filters at each Tab, so the data here name none. The filters and the
 * order of the rows are this tab's (`kept`). An address that names one of its places goes
 * on naming the filters that are on as they change (`Readdress`).
 *
 * What the page writes inside the element is its frame, in the classes drawn here, which
 * stands until the planets arrive. */
import {
  Command,
  Effect,
  Html,
  HtmlCommand,
  Mount,
  Schema,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  itemMarks,
  renderHost,
  renderSource,
  InputReading,
  Kept,
  Leaf,
  widgetProps,
  withKeys,
  ComposeThread,
  replaceEntry,
} from "/runtime/leaf.js";
import { listenEvents, noop } from "/runtime/lib/effect-helpers.js";
import { sizeObserver } from "/runtime/lib/frame-pass.js";
import { symbolSvg } from "/runtime/lib/symbols.js";
import { PRESS } from "/runtime/lib/keys.js";
import {
  ALL,
  along,
  drop,
  FACETS,
  FIELDS,
  filterWords,
  nearest,
  NONE,
  parse,
  prepare,
  RANGES,
  read,
  runWords,
  shownValue,
  spell,
  toggled,
  withRun,
} from "../planets.js";

const PAGE = 40;

// Planets of our own system, for scale. One stands on the chart where it has a value for
// both axes: none has a distance or a year it was found. Its name stands on its right, or
// on its left where Earth's ring would cover it (`left`).
const NEIGHBORS = [
  { name: "Mercury", size: 0.38, light: 6.67, orbit: 88 },
  { name: "Venus", size: 0.95, light: 1.91, orbit: 225 },
  { name: "Earth", size: 1, light: 1, orbit: 365 },
  { name: "Mars", size: 0.53, light: 0.43, orbit: 687 },
  { name: "Jupiter", size: 11.2, light: 0.037, orbit: 4333 },
  { name: "Saturn", size: 9.45, light: 0.011, orbit: 10756 },
];

const SORTS = ["name", ...FIELDS.map(({ key }) => key)];
// What the rows are sorted by: a field's value, or the name.
const sortValue = (by) => {
  const field = FIELDS.find(({ key }) => key === by);
  return field ? ({ row }) => row[field.column] : ({ name }) => name;
};

const Run = Schema.Tuple([Schema.Number, Schema.Number]);
const Filters = Schema.Struct({
  ranges: Schema.Array(Schema.NullOr(Run)),
  facets: Schema.Array(Schema.Array(Schema.Number)),
  name: Schema.String,
});
const Bin = Schema.Struct({ range: Schema.Number, bin: Schema.Number });
// The keyboard's place in one range's bars, and the bar a run it widens starts from.
const Cursor = Schema.Struct({
  range: Schema.Number,
  bin: Schema.Number,
  from: Schema.Number,
});
const Spot = Schema.Struct({ x: Schema.Number, y: Schema.Number });
const Size = { width: Schema.Number, height: Schema.Number };

const Msg = UiSchema.TaggedEnum({
  Ran: { range: Schema.Number, run: Schema.NullOr(Run) },
  Boxed: { from: Spot, to: Spot },
  Toggled: { facet: Schema.Number, value: Schema.Number },
  Walked: { facet: Schema.Number, by: Schema.Number },
  Named: { value: Schema.String },
  Changed: { filters: Filters },
  PointedBar: { at: Schema.NullOr(Bin) },
  PointedPlot: { at: Schema.NullOr(Spot), ratio: Schema.Number },
  PointedRow: { name: Schema.NullOr(Schema.String) },
  PressedPlot: { at: Spot, ratio: Schema.Number },
  Stepped: { range: Schema.Number, to: Schema.Number, widen: Schema.Boolean },
  PickedBar: { range: Schema.Number },
  LeftBars: {},
  Sized: Size,
  Sorted: { by: Schema.String },
  ShowedMore: {},
  Asked: { item: Schema.String },
  Travelled: { id: Schema.Number, key: Schema.String },
  Returned: { planet: Schema.String },
});

const Model = Schema.Struct({
  rows: Schema.Number,
  bar: Schema.NullOr(Bin),
  cursor: Schema.NullOr(Cursor),
  // The value of each facet that Tab reaches.
  stops: Schema.Array(Schema.Number),
  plot: Schema.Struct(Size),
  aimed: Schema.NullOr(Schema.String),
  picked: Schema.NullOr(Schema.String),
  shown: Schema.NullOr(
    Schema.Struct({ id: Schema.Number, at: Schema.NullOr(Schema.String) }),
  ),
});

// ---- What the data holds -------------------------------------------------------------

const NOTHING = Object.freeze([]);
const prepared = new WeakMap();
const planetsOf = (props) => {
  const value = props.catalog?.value;
  if (!value) return NOTHING;
  let planets = prepared.get(value);
  if (!planets) prepared.set(value, (planets = prepare(value.planets)));
  return planets;
};
// The last reading, which an update and the view it leads to share.
let held = { planets: null, filters: null, reading: null };
const readingOf = (planets, filters) => {
  if (held.planets !== planets || held.filters !== filters)
    held = { planets, filters, reading: read(planets, filters) };
  return held.reading;
};

// The place of the explorer's that the address names, if it names one.
const placeIn = (id) =>
  location.hash.startsWith(`#${id}:`)
    ? decodeURIComponent(location.hash.slice(id.length + 2))
    : null;
const Readdress = Command.make(
  "lf-planet-explorer/Readdress",
  { args: { id: Schema.String, key: Schema.String } },
  ({ id, key }) =>
    Effect.sync(() => {
      const url = new URL(location.href);
      url.hash = key === ALL ? "" : encodeURI(`${id}:${key}`);
      if (placeIn(id) !== null) replaceEntry(url);
      return noop();
    }),
);

// The facet the chart's dots take their colors from.
const coloring = ({ attrs }) => (attrs?.color === "how" ? 1 : 0);

// The chart's two axes, as places among the ranges. An axis left unset is whichever of
// sunlight and size the other isn't, so setting one never draws a value against itself.
const axesOf = ({ attrs }) => {
  const place = (key) => RANGES.findIndex((range) => range.key === key);
  const x = attrs?.x ?? (attrs?.y === "light" ? "size" : "light");
  return { x: place(x), y: place(attrs?.y ?? (x === "size" ? "light" : "size")) };
};
// Where a value stands along a range of the chart. A year stands in the middle of its bin.
const onAxis = (range, value) =>
  along(RANGES[range], RANGES[range].whole ? value + 0.5 : value);
// Where a planet stands on the chart, from its top left corner.
const spotOf = (axes, { row }) => ({
  x: onAxis(axes.x, row[RANGES[axes.x].column]),
  y: 1 - onAxis(axes.y, row[RANGES[axes.y].column]),
});
const neighborsOn = (axes, { width, height }) => {
  const [x, y] = [RANGES[axes.x].key, RANGES[axes.y].key];
  const drawn = NEIGHBORS.filter((planet) => planet[x] && planet[y]).map((planet) => ({
    name: planet.name,
    x: onAxis(axes.x, planet[x]),
    y: 1 - onAxis(axes.y, planet[y]),
  }));
  const earth = drawn.find(({ name }) => name === "Earth");
  return drawn.map((planet) => {
    const across = (earth?.x - planet.x) * width;
    const down = Math.abs(earth?.y - planet.y) * height;
    return { ...planet, left: across > 0 && across < 60 && down < 18 };
  });
};

// The planet drawn nearest a spot on the chart, within reach of a pointer.
function planetAt(axes, planets, { x, y }, ratio) {
  let best = null;
  let least = 0.0009;
  for (const planet of planets) {
    const spot = spotOf(axes, planet);
    const dx = spot.x - x;
    const dy = (spot.y - y) * ratio;
    const off = dx * dx + dy * dy;
    if (off < least) {
      least = off;
      best = planet;
    }
  }
  return best;
}

const counted = (n) => `${n.toLocaleString("en-US")} ${n === 1 ? "planet" : "planets"}`;
const bins = (range) => RANGES[range].edges.length - 1;
const within = (range, place) => Math.min(bins(range), Math.max(0, place));
// Where the keyboard starts on a range's bars: its run, else our own planet, else the
// fullest bar.
function startOf(range, filters, counts) {
  if (filters.ranges[range]) return within(range, Math.floor(filters.ranges[range][0]));
  const { earth, edges } = RANGES[range];
  if (earth) return edges.findLastIndex((edge) => edge <= earth);
  const bars = counts.ranges[range];
  return bars.indexOf(Math.max(...bars));
}

// ---- The pointer on the bars and the chart -------------------------------------------

/* `user-select: none` on the host doesn't stop WebKit selecting the words a drag passes
 * once it leaves the host. */
const noSelection = (event) => event.preventDefault();

const fraction = (event, box) => ({
  x: Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)),
  y: Math.min(1, Math.max(0, (event.clientY - box.top) / box.height)),
});

/* A press on a bar picks it, or takes the filter off where that bar is all of it, and a
 * drag picks the bars it crosses. A drag that starts on an end of the run moves that end,
 * and one that starts within the run moves the run whole. */
const Bars = Mount.makeStream(
  "lf-planet-explorer/Bars",
  { args: { range: Schema.Number } },
  (host, { range }) =>
    listenEvents((send, signal) => {
      const last = bins(range) - 1;
      const binAt = (event) =>
        Math.min(
          last,
          Math.floor(fraction(event, host.getBoundingClientRect()).x * (last + 1)),
        );
      const runNow = () => host.dataset.run?.split(" ").map(Number) ?? null;
      let drag = null;
      const cancel = () => {
        if (drag?.moved) send(Msg.Ran({ range, run: drag.run }));
        drag = null;
      };
      const on = (type, act) => host.addEventListener(type, act, { signal });
      on("selectstart", noSelection);
      on("pointerdown", (event) => {
        if (!event.isPrimary) return cancel();
        if (event.button !== 0) return;
        const bin = binAt(event);
        const run = runNow();
        drag = { bin, at: bin, run, moved: false, from: bin };
        if (!run) return;
        const box = host.getBoundingClientRect();
        const reach = event.pointerType === "touch" ? 16 : 5;
        const near = (edge) =>
          Math.abs(event.clientX - box.left - (edge / (last + 1)) * box.width) <= reach;
        if (near(run[0])) drag.from = run[1];
        else if (near(run[1] + 1)) drag.from = run[0];
        else drag.whole = bin >= run[0] && bin <= run[1];
      });
      on("pointermove", (event) => {
        const bin = binAt(event);
        if (!drag) {
          if (event.pointerType !== "touch")
            send(Msg.PointedBar({ at: { range, bin } }));
          return;
        }
        if (bin === drag.at) return;
        if (!drag.moved) host.setPointerCapture(event.pointerId);
        drag.moved = true;
        drag.at = bin;
        if (drag.whole) {
          const by = Math.min(
            last - drag.run[1],
            Math.max(-drag.run[0], bin - drag.bin),
          );
          send(Msg.Ran({ range, run: [drag.run[0] + by, drag.run[1] + by] }));
        } else
          send(
            Msg.Ran({
              range,
              run: [Math.min(drag.from, bin), Math.max(drag.from, bin)],
            }),
          );
      });
      on("pointerup", () => {
        if (drag && !drag.moved) {
          const { bin, run } = drag;
          const alone = run && run[0] === bin && run[1] === bin;
          send(Msg.Ran({ range, run: alone ? null : [bin, bin] }));
        }
        drag = null;
      });
      on("pointercancel", cancel);
      on("pointerleave", () => send(Msg.PointedBar({ at: null })));
    }),
);

/* A drag draws a box, which filters by the chart's two ranges; a press picks the planet
 * nearest. A finger that moves up or down scrolls the page instead: the browser cancels
 * the drag, here and on the bars, and the filters go back to what they were. A box is
 * dragged corner to corner, so on the chart a finger that goes at least half as far
 * across as down draws one, which the browser alone would take for a scroll. */
const Plot = Mount.makeStream("lf-planet-explorer/Plot", {}, (host) =>
  listenEvents((send, signal) => {
    let drag = null;
    const cancel = () => {
      if (drag?.moved) send(Msg.Changed({ filters: parse(drag.filters) }));
      drag = null;
    };
    const on = (type, act) => host.addEventListener(type, act, { signal });
    on("selectstart", noSelection);
    const sizes = sizeObserver(([{ contentRect }]) =>
      send(Msg.Sized({ width: contentRect.width, height: contentRect.height })),
    );
    sizes.observe(host);
    const spot = (event) => {
      const box = host.getBoundingClientRect();
      return { at: fraction(event, box), ratio: box.height / box.width };
    };
    on("pointerdown", (event) => {
      if (!event.isPrimary) return cancel();
      if (event.button === 0)
        drag = {
          x: event.clientX,
          y: event.clientY,
          from: spot(event).at,
          filters: host.dataset.filters,
          moved: false,
        };
    });
    on("pointermove", (event) => {
      const { at, ratio } = spot(event);
      if (!drag) {
        if (event.pointerType !== "touch") send(Msg.PointedPlot({ at, ratio }));
        return;
      }
      if (!drag.moved) {
        if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) return;
        drag.moved = true;
        host.setPointerCapture(event.pointerId);
      }
      send(Msg.Boxed({ from: drag.from, to: at }));
    });
    on("pointerup", (event) => {
      if (drag && !drag.moved) send(Msg.PressedPlot(spot(event)));
      drag = null;
    });
    on("pointercancel", cancel);
    on("pointerleave", () => send(Msg.PointedPlot({ at: null, ratio: 1 })));
    const aslant = (event) => {
      if (!drag || event.touches.length !== 1) return;
      const [{ clientX, clientY }] = event.touches;
      const [across, down] = [clientX - drag.x, clientY - drag.y].map(Math.abs);
      drag.drawing ||= across + down > 6 && across * 2 >= down;
      if (drag.drawing && event.cancelable) event.preventDefault();
    };
    host.addEventListener("touchmove", aslant, { signal, passive: false });
    return () => sizes.disconnect();
  }),
);

// Back and Forward take a planet's callout off the chart, or bring it back, with the link
// that put it there.
const Returns = Mount.makeStream("lf-planet-explorer/Returns", {}, (host) =>
  listenEvents((send, signal) => {
    const returned = () => send(Msg.Returned({ planet: placeIn(host.id) ?? "" }));
    addEventListener("popstate", returned, { signal });
  }),
);

const Value = Html.ref("lf-planet-explorer/Value", "button");

// ---- The widget ----------------------------------------------------------------------

const opening = ({ attrs }) => attrs?.filters ?? ALL;

let heldOpening = { raw: null, value: NONE };
const openingFilters = (raw) => {
  if (heldOpening.raw !== raw) heldOpening = { raw, value: parse(raw) ?? NONE };
  return heldOpening.value;
};
const filtersOf = (props, kept) => {
  const over = opening(props);
  return kept?.over === over ? kept.filters : openingFilters(over);
};

const EXPLORER_KEPT = {
  filters: Kept.atom({
    key: "filters",
    schema: Schema.UndefinedOr(
      Schema.Struct({ over: Schema.String, filters: Filters }),
    ),
    defaultValue: () => undefined,
  }),
  sort: Kept.atom({
    key: "sort",
    schema: Schema.Struct({ by: Schema.Literals(SORTS), down: Schema.Boolean }),
    defaultValue: () => ({ by: "distance", down: false }),
  }),
};

const keep = ($, name, value) => EXPLORER_KEPT[name].set($.props, value);

const narrowed = ($, filters) =>
  $.evolve({ rows: PAGE, picked: null }).run(
    keep($, "filters", { over: opening($.props), filters }),
  );
// The same as the user's own act, which the address follows.
const filtered = ($, filters) =>
  narrowed($, filters).run(Readdress.make({ id: $.props.id, key: spell(filters) }));

const Explorer = Html.component({
  name: "lf-planet-explorer",
  props: Schema.Struct({
    ...widgetProps,
    catalog: Schema.optional(InputReading()),
  }),
  model: Model,
  message: Msg,
  reads: {
    filters: { provider: EXPLORER_KEPT.filters, select: (_model, props) => props },
    sort: { provider: EXPLORER_KEPT.sort, select: (_model, props) => props },
    leaf: {
      provider: Leaf,
      optional: true,
      onChange: (ask) =>
        ask?._tag === "Show" ? Msg.Travelled({ id: ask.id, key: ask.key }) : undefined,
      report: (model) => ({ shown: model.shown }),
    },
  },
}).make({
  init: () => ({
    rows: PAGE,
    bar: null,
    cursor: null,
    stops: FACETS.map(() => 0),
    plot: { width: 0, height: 0 },
    aimed: null,
    picked: null,
    shown: null,
  }),
  onPropsChange: (props, previous) =>
    opening(props) === opening(previous)
      ? undefined
      : Msg.Changed({ filters: parse(opening(props)) ?? NONE }),
  update: {
    Changed: ($, { filters }) => filtered($, filters),
    Ran: ($, { range, run }) =>
      filtered($, withRun(filtersOf($.props, $.reads.filters), range, run)),
    Toggled: ($, { facet, value }) =>
      filtered($, toggled(filtersOf($.props, $.reads.filters), facet, value)).evolve({
        stops: $.model.stops.with(facet, value),
      }),
    Walked: ($, { facet, by }) => {
      const last = FACETS[facet].values.length - 1;
      const value = Math.min(last, Math.max(0, $.model.stops[facet] + by));
      return $.evolve({ stops: $.model.stops.with(facet, value) }).run(
        HtmlCommand.focus(Value.at(`${facet}-${value}`), noop),
      );
    },
    Named: ($, { value }) =>
      filtered($, { ...filtersOf($.props, $.reads.filters), name: value }),
    Boxed: ($, { from, to }) => {
      const run = (range, a, b) => {
        const last = bins(range) - 1;
        const bin = (at) => Math.min(last, Math.floor(at * (last + 1)));
        return [bin(Math.min(a, b)), bin(Math.max(a, b))];
      };
      const { x, y } = axesOf($.props);
      const across = withRun(
        filtersOf($.props, $.reads.filters),
        x,
        run(x, from.x, to.x),
      );
      const both = withRun(across, y, run(y, 1 - from.y, 1 - to.y));
      return filtered($, both).evolve({ aimed: null });
    },
    PointedBar: ($, { at }) =>
      $.model.bar?.range === at?.range && $.model.bar?.bin === at?.bin
        ? $
        : $.evolve({ bar: at }),
    PointedRow: ($, { name }) =>
      $.model.aimed === name ? $ : $.evolve({ aimed: name }),
    PointedPlot: ($, { at, ratio }) => {
      const { shown } = readingOf(
        planetsOf($.props),
        filtersOf($.props, $.reads.filters),
      );
      const axes = axesOf($.props);
      const aimed = at ? (planetAt(axes, shown, at, ratio)?.name ?? null) : null;
      return aimed === $.model.aimed ? $ : $.evolve({ aimed });
    },
    PressedPlot: ($, { at, ratio }) => {
      const { shown } = readingOf(
        planetsOf($.props),
        filtersOf($.props, $.reads.filters),
      );
      const nearby = planetAt(axesOf($.props), shown, at, ratio);
      return $.evolve({ picked: nearby?.name ?? null });
    },
    Stepped: ($, { range, to, widen }) => {
      const filters = filtersOf($.props, $.reads.filters);
      const { cursor } = $.model;
      const { counts } = readingOf(planetsOf($.props), filters);
      const at =
        cursor?.range === range
          ? cursor
          : { bin: startOf(range, filters, counts), from: null };
      const bin = Math.min(bins(range) - 1, Math.max(0, at.bin + to));
      if (!widen) return $.evolve({ cursor: { range, bin, from: bin } });
      const from = at.from ?? at.bin;
      return filtered(
        $,
        withRun(filters, range, [Math.min(from, bin), Math.max(from, bin)]),
      ).evolve({ cursor: { range, bin, from } });
    },
    PickedBar: ($, { range }) => {
      const filters = filtersOf($.props, $.reads.filters);
      const { cursor } = $.model;
      const { counts } = readingOf(planetsOf($.props), filters);
      const bin =
        cursor?.range === range ? cursor.bin : startOf(range, filters, counts);
      const run = filters.ranges[range];
      const alone = run?.[0] === bin && run[1] === bin;
      return filtered($, withRun(filters, range, alone ? null : [bin, bin])).evolve({
        cursor: { range, bin, from: bin },
      });
    },
    LeftBars: ($) => $.evolve({ cursor: null }),
    Sized: ($, { width, height }) => $.evolve({ plot: { width, height } }),
    Sorted: ($, { by }) => {
      const sort = { by, down: $.reads.sort.by === by && !$.reads.sort.down };
      return $.evolve({ rows: PAGE }).run(keep($, "sort", sort));
    },
    ShowedMore: ($) => $.evolve({ rows: $.model.rows + PAGE }),
    Asked: ($, { item }) => $.run(ComposeThread.make({ item })),
    // The place is a set of filters, or a planet: its row comes first, and the filters
    // that hide it go.
    Travelled: ($, { id, key }) => {
      const filters = key === ALL || key.includes("=") ? parse(key) : null;
      if (filters)
        return narrowed($, filters).evolve({
          shown: () => ({ id, at: spell(filters) }),
        });
      const planet = planetsOf($.props).find(({ name }) => name === key);
      if (!planet) return $.evolve({ shown: () => ({ id, at: null }) });
      let open = filtersOf($.props, $.reads.filters);
      for (const filter of filterWords(open)) {
        const alone = filterWords(open)
          .filter((other) => other.key !== filter.key)
          .reduce((rest, other) => drop(rest, other.key), open);
        if (!read([planet], alone).shown.length) open = drop(open, filter.key);
      }
      return narrowed($, open).evolve({
        picked: key,
        shown: () => ({ id, at: key }),
      });
    },
    Returned: ($, { planet }) => {
      const known = planetsOf($.props).some(({ name }) => name === planet);
      return $.evolve({ picked: known ? planet : null });
    },
  },
  view: (h, model) => {
    const planets = planetsOf(h.props);
    const activeFilters = filtersOf(h.props, h.reads.filters);
    const { sort } = h.reads;
    const reading = readingOf(planets, activeFilters);
    if (!planets.length)
      return renderHost(h, (root) =>
        root.children((h.props.children ?? []).map((child) => renderSource(h, child))),
      );
    return renderHost(h, (root) =>
      root.onMount(Returns()).children(
        chart(h, model, activeFilters, reading, planets),
        planetSet(h.div, ALL)
          .key("summary")
          .class("summary")
          .children(showing(h, activeFilters, reading, planets)),
        filters(h, model, activeFilters, sort, reading),
        reading.shown.length
          ? table(h, model, sort, reading)
          : nothing(h, activeFilters, reading),
      ),
    );
  },
});

const number = (n) => n.toLocaleString("en-US");
const lower = ({ name, value, unit }) =>
  [name.toLowerCase(), value, unit].filter(Boolean).join(" ");

// What a comment on a set of planets is called, drawn or not.
const itemLabel = (key) => {
  const filters = key === ALL || key.includes("=") ? parse(key) : null;
  if (!filters) return key;
  const on = filterWords(filters);
  return on.length ? `Planets: ${on.map(lower).join(", ")}` : "Every planet";
};

// An element that stands for a set of planets, for a comment on the set.
const planetSet = (element, key) =>
  itemMarks(element, key, null, { label: itemLabel(key) });

function showing(h, filters, { shown, without }, planets) {
  const key = spell(filters);
  const on = filterWords(filters);
  // One box whichever set it names, so a filter pressed off in it keeps its neighbors.
  return (on.length ? planetSet(h.div, key) : h.div)
    .key("showing")
    .class("showing")
    .children(
      h.p
        .class("count")
        .attr("aria-live", "polite")
        .children(
          h.strong.children(number(shown.length)),
          on.length ? ` of ${counted(planets.length)}` : " planets",
        ),
      on.length
        ? h.ul
            .key("chips")
            .class("chips lf-scroll")
            .attr("aria-label", "Filters that are on")
            .children(
              on.map((filter) => {
                const more = number(without[filter.key] - shown.length);
                return h.li.key(filter.key).children(
                  h.button
                    .class("chip")
                    .attr("type", "button")
                    .attr("title", `Take it off, for ${more} more planets`)
                    .on("click", Msg.Changed({ filters: drop(filters, filter.key) }))
                    .children(
                      h.span.children(`${filter.name} `),
                      h.b.children(
                        filter.value,
                        filter.unit
                          ? h.span.class("unit").children(` ${filter.unit}`)
                          : null,
                      ),
                      symbolSvg(h, "cross", "chip-off"),
                    ),
                );
              }),
            )
        : h.p
            .key("hint")
            .class("chips hint")
            .children("Drag across the chart or any bars, or press a star color."),
      on.length > 1
        ? h.button
            .key("clear")
            .class("clear")
            .attr("type", "button")
            .on("click", Msg.Changed({ filters: NONE }))
            .children("Clear all")
        : null,
      h.button
        .key("ask")
        .class("ask-all")
        .attr("type", "button")
        .on("click", Msg.Asked({ item: key }))
        .children(
          symbolSvg(h, "comment", "ask-icon"),
          "Ask",
          h.span.children(
            !on.length
              ? " the agent about these planets"
              : !shown.length
                ? " the agent about these filters"
                : shown.length === 1
                  ? " the agent about this planet"
                  : ` the agent about these ${number(shown.length)}`,
          ),
        ),
    );
}

// ---- Filters -------------------------------------------------------------------------

// Each filter stands over its column, and its name sorts the rows by it.
function filters(h, model, activeFilters, sort, { counts }) {
  return h.div
    .key("filters")
    .class(coloring(h.props) ? "filters by-how" : "filters")
    .attr("role", "group")
    .attr("aria-label", "Filters")
    .children(
      h.div
        .key("name")
        .class("filter name")
        .children(
          sorter(h, sort, "name", "Planet"),
          h.input
            .attr("type", "search")
            .attr("name", "planet-name")
            .attr("aria-label", "Name")
            .attr("placeholder", "Name")
            .attr("autocomplete", "off")
            .attr("spellcheck", "false")
            .value(activeFilters.name)
            .on("input", ({ value }) => Msg.Named({ value })),
        ),
      facet(h, 0, model, activeFilters, sort, counts.facets[0]),
      RANGES.map((_, range) =>
        bars(h, range, model, activeFilters, sort, counts.ranges[range]),
      ),
      facet(h, 1, model, activeFilters, sort, counts.facets[1]),
    );
}

function sorter(h, sort, key, name) {
  const on = sort.by === key;
  const now = on ? (sort.down ? ", now falling" : ", now rising") : "";
  return h.button
    .class(on ? "sort on" : "sort")
    .attr("type", "button")
    .attr("aria-label", `Sort by ${name.toLowerCase()}${now}`)
    .on("click", Msg.Sorted({ by: key }))
    .children(name, symbolSvg(h, on && sort.down ? "down" : "up", "sort-mark"));
}

function facet(h, at, model, filters, sort, counts) {
  const { key, name, values } = FACETS[at];
  const top = Math.max(1, ...counts);
  const walk = (id, title, arrow, by) => ({
    id: `planets.${id}`,
    title,
    keys: [arrow],
    repeat: true,
    message: Msg.Walked({ facet: at, by }),
  });
  const rows = [
    walk("previous-value", "Previous value", "ArrowUp", -1),
    walk("next-value", "Next value", "ArrowDown", 1),
  ];
  return h.div
    .key(key)
    .class(`filter facet facet-${key}`)
    .children(
      sorter(h, sort, key, name),
      withKeys(h, { title: `In ${name.toLowerCase()}`, rows }, (keys) =>
        keys
          .scope(h.div)
          .attr("role", "group")
          .attr("aria-label", name)
          .children(
            values.map(([spelled, words], value) => {
              const on = filters.facets[at].includes(value);
              return h.button
                .key(spelled)
                .ref(Value.at(`${at}-${value}`))
                .class(counts[value] || on ? "value" : "value none")
                .attr("type", "button")
                .attr("tabindex", model.stops[at] === value ? "0" : "-1")
                .attr("aria-pressed", String(on))
                .on("click", Msg.Toggled({ facet: at, value }))
                .children(
                  key === "star" || coloring(h.props)
                    ? h.i.class(`dot star-${value}`)
                    : null,
                  h.span.children(words),
                  h.span.class("n").children(number(counts[value])),
                  h.i.class("bar").style({ "--w": String(counts[value] / top) }),
                );
            }),
          ),
      ),
    );
}

const barsKeys = (range, on) => [
  {
    id: "planets.previous-bar",
    title: "Previous bar",
    keys: ["ArrowLeft"],
    repeat: true,
    message: Msg.Stepped({ range, to: -1, widen: false }),
  },
  {
    id: "planets.next-bar",
    title: "Next bar",
    keys: ["ArrowRight"],
    repeat: true,
    message: Msg.Stepped({ range, to: 1, widen: false }),
  },
  {
    id: "planets.pick-bar",
    title: "Filter by the bar, or take it off",
    keys: PRESS,
    message: Msg.PickedBar({ range }),
  },
  {
    id: "planets.widen-left",
    title: "Widen to the left",
    keys: ["Shift+ArrowLeft"],
    repeat: true,
    message: Msg.Stepped({ range, to: -1, widen: true }),
  },
  {
    id: "planets.widen-right",
    title: "Widen to the right",
    keys: ["Shift+ArrowRight"],
    repeat: true,
    message: Msg.Stepped({ range, to: 1, widen: true }),
  },
  {
    id: "planets.clear-bars",
    title: "Take the filter off",
    keys: ["Backspace", "Delete"],
    when: on,
    message: Msg.Ran({ range, run: null }),
  },
];

function bars(h, range, model, filters, sort, counts) {
  const field = RANGES[range];
  const { key, name, unit, earth, ticks, minor, whole } = field;
  const { bar, cursor } = model;
  const run = filters.ranges[range];
  const top = Math.max(1, ...counts);
  const total = counts.length;
  const at = cursor?.range === range ? cursor.bin : null;
  // The bar under the pointer, or else the keyboard's outside the run, which the reading
  // says.
  const said =
    bar?.range === range ? bar.bin : run && at >= run[0] && at <= run[1] ? null : at;
  // For `aria-activedescendant` alone: with Leaf's prefix, a bar isn't named as a part of
  // the page.
  const option = (bin) => `lf-bin${h.id(`${key}-${bin}`)}`;
  const words = (bin) => runWords(field, [bin, bin]);
  const reading =
    said !== null
      ? h.span
          .class("reading")
          .children(`${words(said)}: `, h.b.children(number(counts[said])))
      : h.span
          .class("reading")
          .children(
            run ? h.b.children(runWords(field, run)) : null,
            h.span.children(` ${unit}`),
          );
  return h.div
    .key(key)
    .class("filter range")
    .children(
      sorter(h, sort, key, name),
      reading,
      withKeys(
        h,
        {
          title: `On the bars of ${name.toLowerCase()}`,
          rows: barsKeys(range, Boolean(run)),
        },
        (keys) =>
          keys
            .scope(h.div)
            .class("bars")
            .attr("role", "listbox")
            .attr("aria-orientation", "horizontal")
            .attr("aria-multiselectable", "true")
            .attr("aria-label", [name, unit].filter(Boolean).join(", "))
            .attr("aria-activedescendant", at === null ? undefined : option(at))
            .attr("tabindex", "0")
            .attr("data-run", run ? run.join(" ") : undefined)
            .style({
              "--bins": String(total),
              "--from": String(within(range, run?.[0] ?? 0)),
              "--to": String(run ? within(range, run[1] + 1) : total),
            })
            .on("focus", ({ focusVisible }) =>
              focusVisible ? Msg.Stepped({ range, to: 0, widen: false }) : undefined,
            )
            .on("blur", Msg.LeftBars())
            .onMount(Bars({ range }))
            .children(
              run ? h.i.key("run").class("run").attr("aria-hidden", "true") : null,
              counts.map((count, bin) => {
                const inside = !run || (bin + 1 > run[0] && bin < run[1] + 1);
                return h.span
                  .key(String(bin))
                  .class(
                    `bin${inside ? "" : " out"}${said === bin || at === bin ? " aimed" : ""}`,
                  )
                  .attr("role", "option")
                  .attr("id", option(bin))
                  .attr("aria-selected", String(Boolean(run) && inside))
                  .attr(
                    "aria-label",
                    `${[words(bin), unit].filter(Boolean).join(" ")}, ${counted(count)}`,
                  )
                  .children(count ? h.i.style({ "--h": String(count / top) }) : null);
              }),
              earth
                ? h.i
                    .key("earth")
                    .class(along(field, earth) < 0.5 ? "earth before" : "earth")
                    .attr("aria-hidden", "true")
                    .style({ "--at": String(along(field, earth)) })
                    .children("Earth")
                : null,
            ),
      ),
      h.p
        .class("ticks")
        .attr("aria-hidden", "true")
        .children(
          ticks.map((tick) =>
            h.span
              .key(String(tick))
              .class(minor.includes(tick) ? "minor" : "")
              .style({ "--at": String(along(field, whole ? tick + 0.5 : tick)) })
              .children(
                whole ? String(tick) : tick >= 1000 ? `${tick / 1000}k` : String(tick),
              ),
          ),
        ),
    );
}

// ---- Chart ---------------------------------------------------------------------------

const ticksOf = (range) => RANGES[range].chartTicks ?? RANGES[range].ticks;
const tickWords = (range, tick) => (RANGES[range].whole ? String(tick) : number(tick));

// Every planet as a dot in one path of its color: a line of no length with round ends.
const dots = (axes, planets) =>
  planets
    .map((planet) => {
      const { x, y } = spotOf(axes, planet);
      return `M${(x * 1000).toFixed(1)} ${(y * 1000).toFixed(1)}h0`;
    })
    .join("");

const NAMED = 40;
const LINE = 14;
// The first `NAMED` planets, each with the nearest place where its name covers no other
// name, named dot, planet of ours or scale, and doesn't seem to be another dot's. One
// with no such place is left out.
function placed(axes, planets, { width, height }, radius) {
  const box = (x, y, wide) => [x, y - LINE / 2, x + wide, y + LINE / 2];
  const named = planets.slice(0, NAMED).map((planet) => {
    const { x, y } = spotOf(axes, planet);
    return { name: planet.name, x: x * width, y: y * height };
  });
  const taken = [
    ...named.map(({ x, y }) => [x - radius, y - radius, x + radius, y + radius]),
    ...neighborsOn(axes, { width, height }).map(({ name, left, ...planet }) => {
      const [x, y] = [planet.x * width, planet.y * height];
      if (name === "Earth") return [x - 20, y - 11, x + 20, y + 28];
      return box(left ? x - 50 : x - 6, y, 56);
    }),
  ];
  const free = ([l, t, r, b]) =>
    l > 0 &&
    t > 20 &&
    r < width &&
    b < height - 18 &&
    !taken.some((on) => l < on[2] && on[0] < r && t < on[3] && on[1] < b);
  const places = Array.from({ length: 13 }, (_, line) => (line - 6) * LINE)
    .flatMap((down) => [5, 20, 44].map((gap) => [radius + gap, down]))
    .flatMap(([across, down]) => [
      [-across, down],
      [across, down],
    ])
    .sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
  return named.flatMap(({ name, x, y }) => {
    const wide = name.length * 7;
    const boxAt = ([across, down]) =>
      box(x + across - (across < 0 ? wide : 0), y + down, wide);
    const strays = ([across, down]) =>
      named.some(
        (dot) =>
          dot.name !== name &&
          2 * Math.hypot(dot.x - x - across, dot.y - y - down) <
            Math.hypot(across, down),
      );
    const place = places.find((place) => free(boxAt(place)) && !strays(place));
    if (!place) return [];
    taken.push(boxAt(place));
    return [{ name, x, y, across: place[0], down: place[1] }];
  });
}

function chart(h, { plot, aimed, picked }, filters, { shown }, planets) {
  const by = coloring(h.props);
  const byColor = FACETS[by].values.map(() => []);
  for (const planet of shown) byColor[planet.values[by]].push(planet);
  const { labels, dots: times = "1" } = h.props.attrs ?? {};
  const wanted = labels ? parse(labels) : null;
  const labeled = wanted ? read(shown, wanted).shown : NOTHING;
  const passing = new Set(shown);
  const rest =
    shown.length === planets.length
      ? []
      : planets.filter((planet) => !passing.has(planet));
  const named = shown.find(({ name }) => name === (aimed ?? picked)) ?? null;
  const axes = axesOf(h.props);
  const across = filters.ranges[axes.x];
  const up = filters.ranges[axes.y];
  const usual =
    shown.length > 2000 ? 3 : shown.length > 300 ? 5 : shown.length > 40 ? 7 : 10;
  const dot = usual * Number(times);
  const names = placed(axes, labeled, plot, dot / 2 + 2);
  const pointed = named && spotOf(axes, named);
  return h.div
    .key("chart")
    .class("chart")
    .children(
      h.div
        .class("plot")
        .attr("role", "img")
        .attr(
          "aria-label",
          `${counted(shown.length)} by ${RANGES[axes.y].name.toLowerCase()} and by ${RANGES[axes.x].name.toLowerCase()}. The table below lists them.`,
        )
        // A link to a planet's row then lands with its dot on the chart in view too, where
        // the window holds both.
        .attr("aria-details", picked ? h.id("picked") : undefined)
        .attr("data-filters", spell(filters))
        .style({ "--dot": `${dot}px` })
        .onMount(Plot())
        .children(
          across || up
            ? h.i
                .key("box")
                .class("box")
                .style({
                  "--l": String((across?.[0] ?? 0) / bins(axes.x)),
                  "--r": String(across ? (across[1] + 1) / bins(axes.x) : 1),
                  "--b": String((up?.[0] ?? 0) / bins(axes.y)),
                  "--t": String(up ? (up[1] + 1) / bins(axes.y) : 1),
                })
            : null,
          h.svg
            .key("dots")
            .class(by ? "by-how" : "")
            .attrs({
              viewBox: "0 0 1000 1000",
              preserveAspectRatio: "none",
              "aria-hidden": "true",
            })
            .children(
              h.path.key("rest").class("rest").attr("d", dots(axes, rest)),
              h.path.key("ring").class("ring").attr("d", dots(axes, labeled)),
              byColor.map((some, color) =>
                h.path
                  .key(`star${color}`)
                  .class(`star-${color}`)
                  .attr("d", dots(axes, some)),
              ),
            ),
          ticksOf(axes.y).map((tick) =>
            h.span
              .key(`y${tick}`)
              .class("grid-y")
              .style({ "--y": String(1 - onAxis(axes.y, tick)) })
              .children(tickWords(axes.y, tick)),
          ),
          ticksOf(axes.x).map((tick) => {
            const x = onAxis(axes.x, tick);
            const words = tickWords(axes.x, tick);
            // A label with no room after its line stands before it.
            const before =
              plot.width && x * plot.width + 4 + words.length * 7 > plot.width;
            return h.span
              .key(`x${tick}`)
              .class(before ? "grid-x before" : "grid-x")
              .style({ "--x": String(x) })
              .children(words);
          }),
          neighborsOn(axes, plot).map(({ name, x, y, left }) =>
            h.span
              .key(name)
              .class(`neighbor ${name.toLowerCase()}${left ? " left" : ""}`)
              .style({ "--x": String(x), "--y": String(y) })
              .children(name),
          ),
          h.svg
            .key("names")
            .attr("aria-hidden", "true")
            .children(
              h.path
                .key("leads")
                .class("leads")
                .attr(
                  "d",
                  names
                    .map(({ x, y, across, down }) => `M${x} ${y}l${across} ${down}`)
                    .join(""),
                ),
              names.map(({ name, x, y, across, down }) =>
                h.svgText
                  .key(name)
                  .attrs({
                    x: String(x + across),
                    y: String(y + down),
                    "text-anchor": across < 0 ? "end" : "start",
                  })
                  .children(name),
              ),
            ),
          h.span.key("axis-y").class("axis axis-y").children(RANGES[axes.y].axis),
          h.span.key("axis-x").class("axis axis-x").children(RANGES[axes.x].axis),
          named
            ? h.div
                .key("callout")
                .class(
                  `callout${pointed.x > 0.6 ? " left" : ""}${pointed.y > 0.5 ? " above" : ""}`,
                )
                .style({ "--x": String(pointed.x), "--y": String(pointed.y) })
                .children(
                  h.div
                    .class("card")
                    .children(
                      h.b.children(named.name),
                      h.span.children(
                        `${shownValue.size(named.row)} × Earth’s size, ${shownValue.light(named.row)} × its sunlight`,
                      ),
                      h.span.children(
                        `${shownValue.distance(named.row)} light-years away`,
                      ),
                    ),
                )
            : null,
        ),
    );
}

// ---- Rows ----------------------------------------------------------------------------

function table(h, { rows, picked, aimed }, sort, { shown }) {
  const value = sortValue(sort.by);
  const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const sorted = shown.toSorted(
    (a, b) =>
      order(value(a), value(b)) * (sort.down ? -1 : 1) ||
      order(a.row[4], b.row[4]) ||
      order(a.name, b.name),
  );
  const first = sorted.findIndex(({ name }) => name === picked);
  if (first > 0) sorted.unshift(...sorted.splice(first, 1));
  const drawn = sorted.slice(0, rows);
  const more = Math.min(PAGE, sorted.length - drawn.length);
  return h.div
    .key("rows")
    .class("rows")
    .children(
      h.div
        .class("table")
        .attr("role", "table")
        .attr("aria-label", "Planets")
        .children(
          h.div
            .key("head")
            .class("row names")
            .attr("role", "row")
            .children(
              [
                "Planet",
                FACETS[0].name,
                ...RANGES.map(({ name }) => name),
                FACETS[1].name,
              ].map((name) =>
                h.span.key(name).attr("role", "columnheader").children(name),
              ),
            ),
          drawn.map((planet) => row(h, planet, { picked, aimed })),
        ),
      h.p
        .key("foot")
        .class("foot")
        .children(
          more > 0
            ? h.button
                .class("more")
                .attr("type", "button")
                .on("click", Msg.ShowedMore())
                .children(`Show ${more} more`)
            : null,
          drawn.some(({ row }) => row[2])
            ? "~ a size estimated from the planet’s mass"
            : null,
        ),
    );
}

function row(h, { row, name, values }, { picked, aimed }) {
  const [star, how] = values;
  return itemMarks(h.div, name, null, { label: name })
    .attr("id", picked === name ? h.id("picked") : undefined)
    .class(`row${picked === name ? " picked" : ""}${aimed === name ? " aimed" : ""}`)
    .attr("role", "row")
    .on("pointerenter", ({ pointerType }) =>
      pointerType === "touch" ? undefined : Msg.PointedRow({ name }),
    )
    .on("pointerleave", Msg.PointedRow({ name: null }))
    .children(
      h.b.class("c-name").attr("role", "rowheader").children(name),
      h.span
        .class("c-star")
        .attr("role", "cell")
        .children(
          h.i.class(`dot star-${star}`),
          h.span.children(FACETS[0].values[star][1]),
        ),
      // Each value stands under its place on the bars above.
      RANGES.map((field) => {
        const at = along(
          field,
          field.whole ? row[field.column] + 0.5 : row[field.column],
        );
        return h.span
          .key(field.key)
          .class(`c-${field.key} strip${at > 0.62 ? " end" : ""}`)
          .attr("role", "cell")
          .style({
            "--at": String(at),
            "--earth": field.earth ? String(along(field, field.earth)) : undefined,
          })
          .children(
            h.i.class(`dot star-${star}`),
            h.span
              .attr(
                "title",
                field.key === "size" && row[2] ? "Estimated from its mass" : undefined,
              )
              .children(shownValue[field.key](row)),
          );
      }),
      h.span.class("c-how").attr("role", "cell").children(FACETS[1].values[how][1]),
      h.span
        .class("c-ask")
        .attr("role", "cell")
        .children(
          h.button
            .class("ask")
            .attr("type", "button")
            .attr("aria-label", `Ask the agent about ${name}`)
            .on("click", Msg.Asked({ item: name }))
            .children(symbolSvg(h, "comment", "ask-icon")),
        ),
    );
}

// Where nothing is left, each filter's least change that finds a planet.
function nothing(h, filters, reading) {
  const changes = nearest(filters, reading);
  const change = (key, words, count, next) =>
    h.li.key(key).children(
      h.button
        .class("change")
        .attr("type", "button")
        .on("click", Msg.Changed({ filters: next }))
        .children(h.b.children(words), count),
    );
  return h.div
    .key("nothing")
    .class("nothing")
    .children(
      h.p.children(
        changes.length
          ? "No known planet fits. Loosen one filter:"
          : "No known planet fits, nor would one with any one of these changed.",
      ),
      h.ul.children(
        changes.length
          ? changes.map(({ key, words, count, filters }) =>
              change(key, words, counted(count), filters),
            )
          : change("clear", "Clear all", null, NONE),
      ),
    );
}

export const standIn = () => [ALL];

export default Explorer;
