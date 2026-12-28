/**
 * Growth-exponent fitting, round interleaving, lowest-value aggregation, and table
 * formatting shared by browser and server reads, plus browser page reporting (`formatReport`).
 */
import { mean, sum } from "d3";
import type { ArmName } from "../../lib/arms.ts";
import { INPUTS } from "./inputs.ts";
import {
  type AttributedProfile,
  formatMarks,
  formatProfile,
  owners,
} from "./profile.ts";
import type { LeftAloneSummary, TrafficWindow } from "./traffic.ts";

// An exponent above this is superlinear growth. It stands halfway between linear and
// quadratic: linear growth fits 1.0, and n log n about 1.2 over 32-256.
const SUPERLINEAR = 1.5;
// An exponent above this, halfway between constant and linear, is growth, where a
// reading shouldn't grow with the page at all (`held`).
const GROWING = 0.5;
// How many of the largest sizes the exponent is fitted over.
const FITTED = 4;
// The fewest sizes an exponent is fitted over: two steps of growth (`exponent`).
const FIT_SIZES = 3;
// The counts a reading may be, the measures with an exponent, each by the floor a
// step's growth must reach for the step to be fitted (`exponent`).
export const COUNT_FLOORS: Readonly<Record<string, number>> = {
  KB: 1,
  requests: 1,
  blocks: 1000,
  styles: 16,
  passes: 1,
  boxes: 16,
};
// The floor of a step's growth in a function's hottest block (`steepFunctions`).
export const FUNCTION_FLOOR = 24;
// How many of a span's functions over its limit the report names, steepest first.
const NAMED = 8;
// Root `AGENTS.md`, "Responsiveness": a gesture shows the server's reading within this
// many ms on the largest page.
export const BUDGET_MS = 100;

export interface PaintWindow extends TrafficWindow {
  readonly input: string;
  readonly start: number;
  readonly painted?: number;
  readonly answered?: number;
  readonly shown?: number;
  readonly owners: Readonly<Record<string, readonly [number, number]>>;
  readonly render: number;
  readonly install: string;
  readonly sends: number;
  readonly asked: number;
  readonly profiled?: AttributedProfile;
}

export interface BenchRecord {
  readonly page: string;
  readonly size: number | null;
  readonly arm: ArmName;
  readonly round: number;
  readonly engine: string;
  readings: Record<string, number>;
  functions: Record<string, Record<string, number>>;
  missing: Array<string>;
  windows: Array<PaintWindow>;
  alone?: LeftAloneSummary;
}

export const createRecord = (
  page: string,
  size: number | null,
  arm: ArmName,
  round: number,
  engine: string,
): BenchRecord => ({
  page,
  size,
  arm,
  round,
  engine,
  readings: {},
  functions: {},
  missing: [],
  windows: [],
});

const spanOf = (reading: string): string => reading.split(" ")[0]!;
const measureOf = (reading: string): string => reading.split(" ").at(-1)!;

/**
 * Whether `reading` is a count held to what its input changes and what the window
 * shows, so it shouldn't grow with page size.
 */
export const held = (reading: string, readings: ReadonlySet<string>): boolean => {
  const name = spanOf(reading);
  const measure = measureOf(reading);
  if (measure === "passes") return true;
  const each = INPUTS[name];
  if (each === undefined || each.whole || !(measure in COUNT_FLOORS)) return false;
  if (measure === "KB" || measure === "requests") return true;
  return !each.agent && !readings.has(`${name} event KB`);
};

/** The exponent above which `reading` grows faster than Responsiveness allows. */
export const limit = (reading: string, readings: ReadonlySet<string>): number =>
  held(reading, readings) ? GROWING : SUPERLINEAR;

/**
 * The exponent `k` of a count's growth over the largest `sizes`, as `a + b n^k` grows,
 * or `null` where it doesn't grow over all of them. A `script` count can take an extra
 * pass at any size, so its exponent is at most its overall growth's.
 */
export const exponent = (
  sizes: ReadonlyArray<number>,
  counts: ReadonlyArray<number>,
  floor: number,
  script = false,
): number | null => {
  const ns = sizes.slice(-FITTED);
  const ys = counts.slice(-FITTED);
  if (ns.length < FIT_SIZES) return null;
  const steps = ns.slice(1).map((after, i) => ({
    grown: ys[i + 1]! - ys[i]!,
    x: Math.log((ns[i]! + after) / 2),
    y: Math.log((ys[i + 1]! - ys[i]!) / (after - ns[i]!)),
  }));
  if (steps.some(({ grown }) => grown < floor)) return null;
  const meanX = mean(steps, ({ x }) => x)!;
  // The slope of the least-squares line through the steps.
  const k =
    1 +
    sum(steps, ({ x, y }) => (x - meanX) * y) / sum(steps, ({ x }) => (x - meanX) ** 2);
  return script && ys[0]! > 0
    ? Math.min(k, Math.log(ys.at(-1)! / ys[0]!) / Math.log(ns.at(-1)! / ns[0]!))
    : k;
};

/** Each round's number and each key once per round, reversing on odd rounds. */
export const interleaved = <K>(
  rounds: number,
  keys: ReadonlyArray<K>,
): Array<readonly [number, K]> =>
  Array.from({ length: rounds }, (_, round) =>
    (round % 2 === 0 ? keys : keys.toReversed()).map((key) => [round, key] as const),
  ).flat();

/** Each size and arm's lowest reading of each cost across rounds, in first-seen order. */
export const lowestBySizeArm = (records: ReadonlyArray<BenchRecord>) =>
  [...Map.groupBy(records, ({ size, arm }) => `${size} ${arm}`).values()].map(
    (rounds) => {
      const readings: Record<string, number> = {};
      for (const [cost, value] of rounds.flatMap((r) => Object.entries(r.readings))) {
        readings[cost] = Math.min(readings[cost] ?? Infinity, value);
      }
      return { size: rounds[0]!.size, arm: rounds[0]!.arm, readings };
    },
  );

/** Each span's functions, each by the runs of its hottest block. */
export type SpanFunctions = Readonly<Record<string, Readonly<Record<string, number>>>>;

/** Each span's functions by the lowest runs of their hottest block across rounds. */
export const lowestRuns = (
  records: ReadonlyArray<Pick<BenchRecord, "functions">>,
): SpanFunctions => {
  const rounds = records
    .map((r) => r.functions)
    .filter((functions) => Object.keys(functions).length > 0);
  const spans = Object.keys(rounds[0] ?? {}).filter((span) =>
    rounds.every((round) => Object.hasOwn(round, span)),
  );
  return Object.fromEntries(
    spans.map((span) => [
      span,
      Object.fromEntries(
        rounds
          .flatMap((round) => Object.keys(round[span]!))
          .map((fn) => [fn, Math.min(...rounds.map((round) => round[span]![fn] ?? 0))]),
      ),
    ]),
  );
};

const label = (reading: string): string =>
  [...Object.keys(COUNT_FLOORS), "elements", "events"].includes(measureOf(reading))
    ? reading
    : `${reading} ms`;

/** Format a reading's fitted growth, its steeper function's when present, and `bound` when exceeded. */
const growth = (
  slope: number | null,
  fnSlope: number | null,
  bound: number,
): string => {
  let shown = slope === null ? "-" : `n^${slope.toFixed(2)}`;
  if (fnSlope !== null) shown += `, n^${fnSlope.toFixed(2)}`;
  const grows = fnSlope ?? slope;
  if (grows !== null && grows > bound) shown += ` (> n^${bound})`;
  return shown;
};

/** One arm's lowest readings at each of a table's sizes, and its functions' runs there. */
export interface TableArm {
  readonly name: string;
  readonly readings: ReadonlyArray<Readonly<Record<string, number>>>;
  readonly functions: ReadonlyArray<SpanFunctions>;
}

/** Each span's functions that grow over the largest `sizes`, steepest first. */
const steepFunctions = (
  sizes: ReadonlyArray<number>,
  counted: ReadonlyArray<SpanFunctions>,
) =>
  Object.entries(counted.at(-1)!).map(([span, functions]) => ({
    span,
    steepest: Object.keys(functions)
      .flatMap((fn) => {
        const runs = counted.map((spans) => spans[span]?.[fn] ?? 0);
        const slope = exponent(sizes, runs, FUNCTION_FLOOR, true);
        return slope === null ? [] : [{ fn, runs, slope }];
      })
      .sort((a, b) => b.slope - a.slope || (a.fn < b.fn ? -1 : 1)),
  }));

/**
 * Format `arms`' `readings` at each of `sizes`, side by side with each count's fitted
 * growth, then the functions whose hottest block grows faster than their span may.
 */
export const formatTable = (
  title: string,
  sizes: ReadonlyArray<number | null>,
  readings: ReadonlyArray<string>,
  arms: ReadonlyArray<TableArm>,
): Array<string> => {
  const counts = readings.filter((r) => measureOf(r) in COUNT_FLOORS);
  // Only an authored page has no size, and it is measured once, so nothing is fitted.
  const ns = sizes.map((n) => n ?? 0);
  const fits =
    ns.length < FIT_SIZES || counts.length === 0
      ? []
      : arms.map((arm) => {
          const read = new Set(arm.readings.flatMap((r) => Object.keys(r)));
          const spans = steepFunctions(ns, arm.functions);
          const cells = readings.map((reading) => {
            const measure = measureOf(reading);
            const values = arm.readings.map((r) => r[reading]);
            if (!(measure in COUNT_FLOORS) || values.includes(undefined)) {
              return { steeper: null, shown: "-" };
            }
            const script = measure === "blocks";
            const slope = exponent(
              ns,
              values as Array<number>,
              COUNT_FLOORS[measure]!,
              script,
            );
            const steepest = script
              ? spans.find(({ span }) => span === spanOf(reading))?.steepest[0]?.slope
              : undefined;
            const steeper =
              steepest !== undefined && steepest > (slope ?? -Infinity)
                ? steepest
                : null;
            return {
              steeper,
              shown: growth(slope, steeper, limit(reading, read)),
            };
          });
          const head = arms.length > 1 ? `${arm.name} growth` : "growth";
          const width = Math.max(head.length, ...cells.map((c) => c.shown.length));
          return { arm, read, spans, cells, head, width };
        });
  const columns = sizes.flatMap((size, i) =>
    arms.map((arm) => ({
      head:
        [size, arms.length > 1 ? arm.name : null]
          .filter((part) => part !== null)
          .join(" ") || arm.name,
      values: arm.readings[i]!,
    })),
  );
  const width = Math.max(...readings.map((r) => label(r).length)) + 1;
  const lines = [
    title,
    " ".repeat(width) +
      columns.map(({ head }) => head.padStart(12)).join("") +
      fits.map((fit) => `  ${fit.head.padEnd(fit.width)}`).join(""),
    ...readings.map(
      (reading, i) =>
        label(reading).padEnd(width) +
        columns
          .map(({ values }) => (values[reading]?.toFixed(1) ?? "-").padStart(12))
          .join("") +
        fits.map((fit) => `  ${fit.cells[i]!.shown.padEnd(fit.width)}`).join(""),
    ),
  ].map((line) => line.trimEnd());
  if (fits.some(({ cells }) => cells.some(({ steeper }) => steeper !== null))) {
    lines.push(
      "  a cell with two values holds the reading's own growth, then its " +
        "steepest function's",
    );
  }
  if (counts.length > 0 && fits.length === 0) {
    lines.push(`  no growth column: growth is fitted over ${FIT_SIZES} sizes or more`);
  }
  for (const { arm, read, spans } of fits) {
    for (const { span, steepest } of spans) {
      const bound = limit(`${span} blocks`, read);
      const over = steepest.filter(({ slope }) => slope > bound).slice(0, NAMED);
      if (over.length === 0) continue;
      lines.push(
        `  ${`${arm.name} ${span}`.trim()}: functions whose hottest block grows ` +
          `faster than n^${bound}, runs by size`,
        ...over.map(
          ({ fn, runs, slope }) =>
            `  ${runs.map((n) => n.toFixed(0).padStart(9)).join("")}` +
            `  ${growth(slope, null, bound)}  ${fn}`,
        ),
      );
    }
  }
  return lines;
};

/** Format one page's complete benchmark report as lines. */
export const formatReport = (records: ReadonlyArray<BenchRecord>): Array<string> => {
  const { page, engine } = records[0]!;
  const least = lowestBySizeArm(records).sort((a, b) => (a.size ?? 0) - (b.size ?? 0));
  const sizes = [...new Set(least.map(({ size }) => size))];
  const largest = sizes.at(-1)!;
  const arms = [...Map.groupBy(least, ({ arm }) => arm)].map(([name, lowest]) => ({
    name,
    readings: lowest.map(({ readings }) => readings),
    functions: lowest.map(({ size }) =>
      lowestRuns(records.filter((r) => r.size === size && r.arm === name)),
    ),
  }));
  const spans = ["elements", "load", ...Object.keys(INPUTS)];
  const readings = [
    ...new Set(least.flatMap((group) => Object.keys(group.readings))),
  ].sort((a, b) => spans.indexOf(spanOf(a)) - spans.indexOf(spanOf(b)));

  const rounds = 1 + Math.max(...records.map((r) => r.round));
  const lines = formatTable(
    `${page} (${engine}), lowest of ${rounds} rounds`,
    sizes,
    readings,
    arms,
  );
  const missing = [...new Set(records.flatMap((r) => r.missing))].sort();
  if (missing.length > 0) {
    lines.push(`  missing, with nothing on the page they need: ${missing.join(", ")}`);
  }
  for (const arm of arms) {
    const over = Object.entries(arm.readings.at(-1)!)
      .filter(([reading, value]) => reading.endsWith(" shown") && value > BUDGET_MS)
      .map(([reading, value]) => `${spanOf(reading)} ${value.toFixed(0)}`);
    if (over.length > 0) {
      lines.push(
        `  ${arm.name} shows the server's reading in over ${BUDGET_MS} ms at ` +
          `${largest ?? page}: ${over.join(", ")}`,
      );
    }
  }
  const windows = records.flatMap(({ size, arm, windows: taken }) =>
    taken.map((window) => ({ ...window, size, arm })),
  );
  const painted = Map.groupBy(windows, ({ input }) => input);
  for (const [input, taken] of painted) {
    const reloads = taken.filter((w) => w.install === "reload").length;
    if (reloads > 0) {
      lines.push(
        `  ${input} reloaded the page in ${reloads} of ${taken.length} windows`,
      );
    }
  }
  if (painted.size > 0) {
    lines.push("  requests the page started on its own, per second left alone:");
    for (const { round, size, arm, alone } of records) {
      if (round === 0 && alone !== undefined) {
        lines.push(
          `    ${size ?? page} ${arm}: ${alone.requests.toFixed(1)} ` +
            `requests, ${(alone.bytes / 1000).toFixed(1)} KB`,
        );
      }
    }
    lines.push(
      "  main thread in long frames to the last painted goal at the largest " +
        "size, mean ms per window:\n    script forced  owner",
    );
  }
  for (const [input, all] of painted) {
    for (const { name } of arms) {
      const taken = all.filter((w) => w.size === largest && w.arm === name);
      if (taken.some((w) => Object.keys(w.owners).length > 0 || w.render > 0)) {
        lines.push(`  ${input} ${name}`, ...owners(taken));
      }
    }
  }
  lines.push("");

  for (const [input, taken] of painted) {
    const profiled = taken.filter((w) => w.profiled !== undefined);
    if (profiled.length === 0) continue;
    const byArm = Object.fromEntries(
      arms.map(({ name }) => [
        name,
        profiled.filter((w) => w.arm === name).map((w) => w.profiled!),
      ]),
    );
    for (const [arm, runs] of Object.entries(byArm)) {
      lines.push(`\n=== ${page} ${input} ${arm} ===`, ...formatProfile(runs));
    }
    lines.push(...formatMarks(byArm));
  }
  return lines;
};
