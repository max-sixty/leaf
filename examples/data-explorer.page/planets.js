/* The planets, the filters on them, and what each filter would leave.
 *
 * Every measured field is cut into bins of equal width on its own scale, and a range is a
 * run of bins, so a bar's count and what pressing the bar leaves are one number. A
 * filter's counts are taken over the planets every other filter passes (`read`), as in
 * Crossfilter.
 *
 * A set of filters has one spelling (`spell`), such as `size=0.8..1.25&star=red`. It is
 * the key a comment on the planets showing names them by, and what a link to
 * `#planets:<spelling>` restores, so both reach the same rows. */

const decades = (steps, from, to) => {
  const edges = [];
  for (let power = from; power <= to; power++)
    for (const step of steps) edges.push(Number((step * 10 ** power).toPrecision(3)));
  return edges;
};
const FIFTHS = [1, 1.6, 2.5, 4, 6.3];
const TENTHS = [1, 1.25, 1.6, 2, 2.5, 3.2, 4, 5, 6.3, 8];
const between = (edges, low, high) => edges.filter((e) => e >= low && e <= high);

const grouped = (value) => value.toLocaleString("en-US", { maximumFractionDigits: 4 });

/** The fields with a scale. `column` is the field's place in a row; `edges` are its bins'
 *  edges, and a value past the last or before the first counts in the end bin. A narrow
 *  column leaves out the `minor` ticks, and the chart has room for `chartTicks`. `earth` is
 *  our own planet's value, and `axis` is what the chart calls the field. */
export const RANGES = [
  {
    key: "size",
    column: 1,
    name: "Size",
    unit: "× Earth",
    axis: "Size, × Earth",
    edges: between(decades(TENTHS, -1, 1), 0.25, 32),
    ticks: [0.5, 1, 2, 5, 10, 20],
    minor: [0.5, 2, 10],
    earth: 1,
  },
  {
    key: "light",
    column: 3,
    name: "Sunlight",
    unit: "× Earth’s",
    axis: "Sunlight it gets, × Earth’s",
    edges: decades(FIFTHS, -3, 3).concat(10000),
    ticks: [0.01, 1, 100],
    chartTicks: [0.01, 0.1, 1, 10, 100, 1000],
    minor: [],
    earth: 1,
  },
  {
    key: "distance",
    column: 4,
    name: "Distance",
    unit: "light-years",
    axis: "Distance from us, light-years",
    edges: between(decades(FIFTHS, 0, 4), 4, 16000),
    ticks: [10, 100, 1000, 10000],
    minor: [100, 10000],
  },
  {
    key: "orbit",
    column: 5,
    name: "Orbit",
    unit: "days",
    axis: "Orbit, days",
    edges: between(decades(FIFTHS, -1, 5), 0.4, 100000),
    ticks: [1, 10, 100, 1000, 10000],
    minor: [10, 1000],
    earth: 365,
  },
  {
    key: "found",
    column: 6,
    name: "Found",
    unit: "",
    axis: "Year it was found",
    edges: Array.from({ length: 33 }, (_, i) => 1995 + i),
    ticks: [2000, 2010, 2020],
    minor: [2010],
    whole: true,
  },
];

/** The fields with a few values, each value by its place in a row's column. The values of
 *  one on a `scale` stand in its order, as star colors run from the coolest. */
export const FACETS = [
  {
    key: "star",
    column: 7,
    name: "Star color",
    scale: true,
    values: [
      ["red", "Red"],
      ["orange", "Orange"],
      ["yellow", "Like the Sun"],
      ["white", "White"],
      ["blue", "Blue"],
    ],
  },
  {
    key: "how",
    column: 8,
    name: "Found by",
    values: [
      ["dimmed", "Dimming its star"],
      ["tugged", "Tugging its star"],
      ["timed", "Timing"],
      ["pictured", "Photograph"],
      ["other", "Other ways"],
    ],
  },
];

export const FIELDS = [...RANGES, ...FACETS];
const RANGE = new Map(RANGES.map((range, at) => [range.key, at]));
const FACET = new Map(FACETS.map((facet, at) => [facet.key, at]));

/** Where a value stands along its field's scale, from 0 to 1. */
export const along = ({ edges, whole }, value) => {
  const low = edges[0];
  const high = edges.at(-1);
  const at = whole
    ? (value - low) / (high - low)
    : Math.log(value / low) / Math.log(high / low);
  return Math.min(1, Math.max(0, at));
};

const binOf = ({ edges }, value) => {
  let at = edges.length - 2;
  while (at > 0 && value < edges[at]) at--;
  return at;
};

// Where a value stands along its field's bins, and the value at such a place: a whole
// number is an edge, and a fraction is that far from one edge to the next. A value past
// either end carries on the end bin's scale.
const placeOf = ({ edges }, value) => {
  const at = binOf({ edges }, value);
  return at + Math.log(value / edges[at]) / Math.log(edges[at + 1] / edges[at]);
};
const valueAt = ({ edges }, place) => {
  const at = Math.min(edges.length - 2, Math.max(0, Math.floor(place)));
  const value = edges[at] * (edges[at + 1] / edges[at]) ** (place - at);
  return Number(value.toPrecision(4));
};

/** Each row with its bin in every range and its value in every facet. */
export const prepare = (rows) =>
  rows.map((row) => ({
    row,
    name: row[0],
    search: row[0].toLowerCase(),
    bins: RANGES.map((range) => binOf(range, row[range.column])),
    values: FACETS.map((facet) => row[facet.column]),
  }));

/** No filter on: a run of bins `[first, last]` or null for each range, the chosen values
 *  of each facet, and words a name holds. An end that falls within a bin is a fraction,
 *  and a first of 0 or a last of the last bin takes in every value past it. */
export const NONE = {
  ranges: RANGES.map(() => null),
  facets: FACETS.map(() => []),
  name: "",
};

// The filters that are on, by field key, each with the test a planet has to pass.
const testsOf = (filters) => {
  const tests = new Map();
  filters.ranges.forEach((run, at) => {
    if (!run) return;
    const { key, column, edges } = RANGES[at];
    const low = run[0] ? valueAt(RANGES[at], run[0]) : -Infinity;
    const high =
      run[1] === edges.length - 2 ? Infinity : valueAt(RANGES[at], run[1] + 1);
    tests.set(key, ({ row }) => row[column] >= low && row[column] < high);
  });
  filters.facets.forEach((chosen, at) => {
    if (chosen.length)
      tests.set(FACETS[at].key, ({ values }) => chosen.includes(values[at]));
  });
  const words = filters.name.trim().toLowerCase();
  if (words) tests.set("name", ({ search }) => search.includes(words));
  return tests;
};

/** The planets every filter passes, each field's counts over the planets its other
 *  filters pass, and for each filter that is on, how many would show without it. */
export function read(planets, filters) {
  const tests = [...testsOf(filters)];
  const counts = {
    ranges: RANGES.map(({ edges }) => new Array(edges.length - 1).fill(0)),
    facets: FACETS.map(({ values }) => new Array(values.length).fill(0)),
  };
  const shown = [];
  const without = Object.fromEntries(tests.map(([key]) => [key, 0]));
  const count = (planet, field) => {
    if (RANGE.has(field)) {
      const at = RANGE.get(field);
      counts.ranges[at][planet.bins[at]]++;
    } else if (FACET.has(field)) {
      const at = FACET.get(field);
      counts.facets[at][planet.values[at]]++;
    }
  };
  for (const planet of planets) {
    // The one filter this planet fails, or null; one that fails two shows in no count.
    let failed = null;
    let failures = 0;
    for (const [key, passes] of tests)
      if (!passes(planet)) {
        failed = key;
        if (++failures > 1) break;
      }
    if (failures > 1) continue;
    if (failures) {
      without[failed]++;
      count(planet, failed);
      continue;
    }
    shown.push(planet);
    for (const { key } of FIELDS) count(planet, key);
  }
  for (const key of Object.keys(without)) without[key] += shown.length;
  return { shown, counts, without };
}

/** A run of bins in the reader's words, such as `0.8–1.25`, `up to 100` or `2020–2026`. */
export function runWords(range, [first, last]) {
  const low = valueAt(range, first);
  const high = valueAt(range, last + 1);
  if (range.whole) return low === high - 1 ? String(low) : `${low}–${high - 1}`;
  const open = last === range.edges.length - 2;
  if (first === 0) return open ? "any" : `up to ${grouped(high)}`;
  return open ? `over ${grouped(low)}` : `${grouped(low)}–${grouped(high)}`;
}

/** Each filter that is on, in the order the fields stand: its key and its words, a
 *  range's unit apart from its value. */
export function filterWords(filters) {
  const words = [];
  if (filters.name.trim())
    words.push({ key: "name", name: "Name", value: `“${filters.name.trim()}”` });
  filters.facets.forEach((chosen, at) => {
    const { key, name, values } = FACETS[at];
    if (chosen.length)
      words.push({ key, name, value: chosen.map((v) => values[v][1]).join(" or ") });
  });
  filters.ranges.forEach((run, at) => {
    const range = RANGES[at];
    if (run)
      words.push({
        key: range.key,
        name: range.name,
        value: runWords(range, run),
        unit: range.unit,
      });
  });
  return words;
}

/** `filters` with the one on `key` off. */
export function drop(filters, key) {
  if (key === "name") return { ...filters, name: "" };
  if (RANGE.has(key)) return withRun(filters, RANGE.get(key), null);
  const at = FACET.get(key);
  return { ...filters, facets: filters.facets.with(at, []) };
}

/** `filters` with a range on `run`; a run of every bin is no filter. */
export function withRun(filters, at, run) {
  const whole = run && run[0] === 0 && run[1] === RANGES[at].edges.length - 2;
  return { ...filters, ranges: filters.ranges.with(at, whole ? null : run) };
}

/** `filters` with a facet's value on where it was off, and off where it was on. */
export function toggled(filters, at, value) {
  const chosen = filters.facets[at];
  const next = chosen.includes(value)
    ? chosen.filter((v) => v !== value)
    : [...chosen, value].sort((a, b) => a - b);
  return { ...filters, facets: filters.facets.with(at, next) };
}

/** Where no planet is left, the least change to each filter that finds some: a range
 *  reaches its nearest bin that holds any, a facet takes the value that holds most, or on
 *  a scale the nearest that holds any, and a name goes. A filter no change to which helps
 *  is left out. */
export function nearest(filters, { counts, without }) {
  const changes = [];
  const sum = (some) => some.reduce((a, b) => a + b, 0);
  if (without.name)
    changes.push({
      key: "name",
      words: "Any name",
      count: without.name,
      filters: drop(filters, "name"),
    });
  filters.facets.forEach((chosen, at) => {
    const { key, name, values, scale } = FACETS[at];
    const held = counts.facets[at];
    const off = (value) => Math.min(...chosen.map((v) => Math.abs(v - value)));
    const [value] = values
      .map((_, value) => value)
      .filter((value) => held[value])
      .sort((a, b) => (scale ? off(a) - off(b) : 0) || held[b] - held[a]);
    if (!chosen.length || value === undefined) return;
    const next = toggled(filters, at, value);
    changes.push({
      key,
      words: `${name}: ${next.facets[at].map((v) => values[v][1]).join(" or ")}`,
      count: held[value],
      filters: next,
    });
  });
  filters.ranges.forEach((run, at) => {
    if (!run) return;
    const bars = counts.ranges[at];
    const below = bars.findLastIndex((n, bin) => n && bin < run[0]);
    const above = bars.findIndex((n, bin) => n && bin > run[1]);
    if (below < 0 && above < 0) return;
    const down = above < 0 || (below >= 0 && run[0] - below < above - run[1]);
    const wider = down ? [below, Math.ceil(run[1])] : [Math.floor(run[0]), above];
    const next = withRun(filters, at, wider);
    const range = RANGES[at];
    changes.push({
      key: range.key,
      words: next.ranges[at]
        ? `${range.name} ${runWords(range, wider)} ${range.unit}`.trim()
        : `Any ${range.name.toLowerCase()}`,
      count: sum(bars.slice(wider[0], wider[1] + 1)),
      filters: next,
    });
  });
  return changes;
}

/** The spelling of every filter off. */
export const ALL = "all";

/** The one spelling of a set of filters. An open end of a range is left empty, and the
 *  name comes last, so it may hold any character. */
export function spell(filters) {
  const parts = [];
  filters.facets.forEach((chosen, at) => {
    const { key, values } = FACETS[at];
    if (chosen.length)
      parts.push(`${key}=${chosen.map((v) => values[v][0]).join(",")}`);
  });
  filters.ranges.forEach((run, at) => {
    if (!run) return;
    const { key, edges, whole } = RANGES[at];
    const low = run[0] === 0 ? "" : valueAt(RANGES[at], run[0]);
    const high =
      run[1] === edges.length - 2
        ? ""
        : valueAt(RANGES[at], run[1] + 1) - (whole ? 1 : 0);
    parts.push(`${key}=${low}..${high}`);
  });
  if (filters.name.trim()) parts.push(`name=${filters.name.trim()}`);
  return parts.join("&") || ALL;
}

/** The filters a spelling names, or null where it names none. */
export function parse(spelling) {
  if (spelling === ALL) return NONE;
  // The name runs from its key to the end.
  const named = `&${spelling}`.indexOf("&name=");
  const fields = named < 0 ? spelling : spelling.slice(0, Math.max(0, named - 1));
  let filters = { ...NONE, name: named < 0 ? "" : spelling.slice(named + 5) };
  for (const part of fields ? fields.split("&") : []) {
    const at = part.indexOf("=");
    const key = part.slice(0, at);
    const value = part.slice(at + 1);
    if (at < 1 || !value) return null;
    if (FACET.has(key)) {
      const facet = FACETS[FACET.get(key)];
      const chosen = value
        .split(",")
        .map((word) => facet.values.findIndex(([spelled]) => spelled === word));
      if (chosen.includes(-1)) return null;
      filters = { ...filters, facets: filters.facets.with(FACET.get(key), chosen) };
    } else if (RANGE.has(key)) {
      const range = RANGES[RANGE.get(key)];
      const ends = value.split("..");
      if (ends.length !== 2) return null;
      const [low, high] =
        !ends.includes("") && Number(ends[0]) > Number(ends[1]) ? ends.reverse() : ends;
      const past = Number(high) + (range.whole ? 1 : 0);
      if (!(high === "" || Number(low) < past)) return null;
      const first = low === "" ? 0 : placeOf(range, Number(low));
      const end = high === "" ? range.edges.length - 1 : placeOf(range, past);
      filters = withRun(filters, RANGE.get(key), [first, end - 1]);
    } else return null;
  }
  return filters;
}

/** How a field's value reads in a row. */
export const shownValue = {
  size: (row) => `${row[2] ? "~" : ""}${row[1]}`,
  light: (row) =>
    row[3] < 0.001
      ? "under 0.001"
      : grouped(row[3] < 100 ? row[3] : Math.round(row[3])),
  distance: (row) => grouped(row[4]),
  orbit: (row) =>
    row[5] < 1000 ? grouped(row[5]) : `${grouped(Math.round(row[5] / 365.25))} years`,
  found: (row) => String(row[6]),
};
