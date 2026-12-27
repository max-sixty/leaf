/**
 * Growth-exponent fitting, round interleaving, lowest-value aggregation, and table
 * formatting shared by browser and server reads, plus browser page reporting (`formatReport`).
 */
import type { ArmName, Arms } from "../../lib/arms.ts";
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
// The floor of a step's growth in a function's hottest block (`functionFits`).
export const FUNCTION_FLOOR = 24;
// How many of a span's functions over its limit the report names, steepest first.
const NAMED = 8;
// Root `AGENTS.md`, "Responsiveness": a gesture shows the server's reading within this
// many ms on the largest page.
export const BUDGET_MS = 100;

export interface PaintWindow extends TrafficWindow {
  readonly input: string;
  readonly start: number;
  readonly opened: number;
  readonly closed: number;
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
  elements: number;
  readings: Record<string, number>;
  functions: Record<string, Record<string, number>>;
  missing: Array<string>;
  windows: Array<PaintWindow>;
  alone: LeftAloneSummary | Record<string, never>;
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
  elements: 0,
  readings: {},
  functions: {},
  missing: [],
  windows: [],
  alone: {},
});

export const median = (values: ReadonlyArray<number>): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

/** Whether a run of `sizes` has enough sizes to fit an exponent (`exponent`). */
export const fitsGrowth = (sizes: ReadonlyArray<unknown>): boolean =>
  sizes.length >= FIT_SIZES;

/**
 * Whether `reading` is a count held to what its input changes and what the window
 * shows, so it shouldn't grow with page size.
 */
export const held = (reading: string, readings: ReadonlySet<string>): boolean => {
  const words = reading.trim().split(/\s+/);
  const name = words[0]!;
  const measure = words.at(-1)!;
  if (measure === "passes") return true;
  const each = INPUTS[name];
  if (each === undefined || each.whole || !(measure in COUNT_FLOORS)) return false;
  if (measure === "KB" || measure === "requests") return true;
  return !each.agent && !readings.has(`${name} event KB`);
};

/** The exponent above which `reading` grows faster than Responsiveness allows. */
export const limit = (reading: string, readings: ReadonlySet<string>): number =>
  held(reading, readings) ? GROWING : SUPERLINEAR;

const linearRegressionSlope = (
  xs: ReadonlyArray<number>,
  ys: ReadonlyArray<number>,
): number => {
  const meanX = xs.reduce((a, b) => a + b, 0) / xs.length;
  const meanY = ys.reduce((a, b) => a + b, 0) / ys.length;
  let num = 0;
  let den = 0;
  for (let i = 0; i < xs.length; i++) {
    const dx = xs[i]! - meanX;
    num += dx * (ys[i]! - meanY);
    den += dx * dx;
  }
  return num / den;
};

/**
 * The exponent `k` of a count's growth over the `fitted` largest `sizes`, as
 * `a + b n^k` grows, or `null` where it doesn't grow over all of them.
 */
export const exponent = (
  sizes: ReadonlyArray<number>,
  counts: ReadonlyArray<number>,
  floor: number,
  options?: { readonly fitted?: number; readonly script?: boolean },
): number | null => {
  const fitted = options?.fitted ?? FITTED;
  const script = options?.script ?? false;
  const tailSizes = sizes.slice(-fitted);
  const tailCounts = counts.slice(-fitted);
  if (!fitsGrowth(tailSizes)) return null;
  const xs: Array<number> = [];
  const ys: Array<number> = [];
  for (let i = 0; i < tailSizes.length - 1; i++) {
    const n = tailSizes[i]!;
    const after = tailSizes[i + 1]!;
    const count = tailCounts[i]!;
    const grown = tailCounts[i + 1]!;
    if (grown - count < floor) return null;
    xs.push(Math.log((n + after) / 2));
    ys.push(Math.log((grown - count) / (after - n)));
  }
  const k = 1 + linearRegressionSlope(xs, ys);
  const smallest = tailSizes[0]!;
  const first = tailCounts[0]!;
  const largest = tailSizes.at(-1)!;
  const last = tailCounts.at(-1)!;
  if (script && first > 0) {
    return Math.min(k, Math.log(last / first) / Math.log(largest / smallest));
  }
  return k;
};

/** Each round's number and each key once per round, reversing on odd rounds. */
export const interleaved = <K>(
  rounds: number,
  keys: ReadonlyArray<K>,
): Array<readonly [number, K]> => {
  const order: Array<readonly [number, K]> = [];
  for (let round = 0; round < rounds; round++) {
    const step = round % 2 === 0 ? keys : [...keys].reverse();
    for (const key of step) order.push([round, key]);
  }
  return order;
};

export const sizeArmKey = (size: number | null, arm: ArmName): string =>
  `${size === null ? "null" : String(size)}\x00${arm}`;

export interface LowestGroup {
  readonly size: number | null;
  readonly arm: ArmName;
  readonly readings: Record<string, number>;
}

/** Each `(size, arm)` key's lowest reading of each cost across rounds, preserving first-seen key order. */
export const lowestBySizeArm = (
  entries: ReadonlyArray<{
    readonly size: number | null;
    readonly arm: ArmName;
    readonly readings: Readonly<Record<string, number>>;
  }>,
): Map<string, LowestGroup> => {
  const least = new Map<string, LowestGroup>();
  for (const { size, arm, readings } of entries) {
    const k = sizeArmKey(size, arm);
    let group = least.get(k);
    if (group === undefined) {
      group = { size, arm, readings: {} };
      least.set(k, group);
    }
    for (const [cost, value] of Object.entries(readings)) {
      const prior = group.readings[cost];
      group.readings[cost] = prior === undefined ? value : Math.min(prior, value);
    }
  }
  return least;
};

/** Each span's functions by the lowest runs of their hottest block across rounds. */
export const lowestRuns = (
  records: ReadonlyArray<BenchRecord>,
): Record<string, Record<string, number>> => {
  const rounds = records
    .map((r) => r.functions)
    .filter((fns) => Object.keys(fns).length > 0);
  if (rounds.length === 0) return {};
  const spans = Object.keys(rounds[0]!).filter((span) =>
    rounds.every((round) => Object.hasOwn(round, span)),
  );
  const out: Record<string, Record<string, number>> = {};
  for (const span of spans) {
    const names = new Set<string>();
    for (const round of rounds) {
      for (const fn of Object.keys(round[span]!)) names.add(fn);
    }
    const perFn: Record<string, number> = {};
    for (const fn of names) {
      perFn[fn] = Math.min(...rounds.map((round) => round[span]![fn] ?? 0));
    }
    out[span] = perFn;
  }
  return out;
};

const measureOf = (reading: string): string => {
  const idx = reading.lastIndexOf(" ");
  return idx === -1 ? reading : reading.slice(idx + 1);
};

const label = (reading: string): string => {
  const measure = measureOf(reading);
  return measure in COUNT_FLOORS || measure === "elements" || measure === "events"
    ? reading
    : `${reading} ms`;
};

/** Format a reading's fitted growth, its steeper function's when present, and `bound` when exceeded. */
const growth = (
  slope: number | null,
  fnSlope: number | null,
  bound: number,
): string => {
  let shown = slope === null ? "-" : `n^${slope.toFixed(2)}`;
  if (fnSlope !== null) shown += `, n^${fnSlope.toFixed(2)}`;
  const grows = fnSlope === null ? slope : fnSlope;
  if (grows !== null && grows > bound) shown += ` (> n^${bound})`;
  return shown;
};

export interface FitColumn {
  readonly head: string;
  readonly slopes: Readonly<Record<string, number | null>>;
  readonly steeper: Readonly<Record<string, number>>;
  readonly read: ReadonlySet<string>;
}

/** Format readings as a fixed-width table with value columns and fitted growth columns. */
export const table = (
  title: string,
  columns: ReadonlyArray<readonly [string, Readonly<Record<string, number>>]>,
  readings: ReadonlyArray<string>,
  fits: ReadonlyArray<FitColumn>,
): string => {
  const width = Math.max(0, ...readings.map((r) => label(r).length)) + 1;
  const fitColumns = fits.map((fit) => {
    const cells = readings.map((reading) =>
      growth(
        fit.slopes[reading] ?? null,
        fit.steeper[reading] ?? null,
        limit(reading, fit.read),
      ),
    );
    const colWidth = Math.max(fit.head.length, ...cells.map((c) => c.length));
    return { head: fit.head, cells, colWidth };
  });
  const header = (
    " ".repeat(width) +
    columns.map(([head]) => head.padStart(12)).join("") +
    fitColumns.map((fc) => `  ${fc.head.padEnd(fc.colWidth)}`).join("")
  ).trimEnd();
  const lines = [title, header];
  readings.forEach((reading, idx) => {
    const valCells = columns.map(([, values]) =>
      Object.hasOwn(values, reading)
        ? values[reading]!.toFixed(1).padStart(12)
        : "-".padStart(12),
    );
    const growthCells = fitColumns.map(
      (fc) => `  ${fc.cells[idx]!.padEnd(fc.colWidth)}`,
    );
    lines.push(
      (
        label(reading).padEnd(width) +
        valCells.join("") +
        growthCells.join("")
      ).trimEnd(),
    );
  });
  if (fits.some((fit) => Object.keys(fit.steeper).length > 0)) {
    lines.push(
      "  a cell with two values holds the reading's own growth, then its " +
        "steepest function's",
    );
  }
  return lines.join("\n");
};

export const formatUnfitted = (sizes: ReadonlyArray<unknown>): string | null =>
  fitsGrowth(sizes)
    ? null
    : `  no growth column: growth is fitted over ${FIT_SIZES} sizes or more`;

export type FunctionFitRow = readonly [
  slope: number,
  runs: ReadonlyArray<number>,
  fnName: string,
];

/**
 * Each span's functions that have an exponent over the `fitted` largest sizes,
 * steepest first.
 */
export const functionFits = (
  counted: ReadonlyMap<
    number | null,
    Readonly<Record<string, Readonly<Record<string, number>>>>
  >,
  sizes: ReadonlyArray<number | null>,
  options?: { readonly fitted?: number; readonly script?: boolean },
): Record<string, Array<FunctionFitRow>> => {
  if (!fitsGrowth(sizes)) return {};
  for (const n of sizes) {
    const perSize = counted.get(n);
    if (perSize === undefined || Object.keys(perSize).length === 0) return {};
  }
  const largest = counted.get(sizes.at(-1)!)!;
  const numericSizes = sizes.map((n) => n ?? 0);
  const fits: Record<string, Array<FunctionFitRow>> = {};
  for (const [span, functions] of Object.entries(largest)) {
    const rows: Array<FunctionFitRow> = [];
    for (const fn of Object.keys(functions)) {
      const runs = sizes.map((n) => counted.get(n)?.[span]?.[fn] ?? 0);
      const slope = exponent(numericSizes, runs, FUNCTION_FLOOR, options);
      if (slope !== null) rows.push([slope, runs, fn]);
    }
    rows.sort((a, b) => {
      if (b[0] !== a[0]) return b[0] - a[0];
      for (let i = 0; i < Math.min(a[1].length, b[1].length); i++) {
        if (b[1][i]! !== a[1][i]!) return b[1][i]! - a[1][i]!;
      }
      return b[2] < a[2] ? -1 : b[2] > a[2] ? 1 : 0;
    });
    fits[span] = rows;
  }
  return fits;
};

/**
 * The span's `measure` readings in `slopes` whose steepest function in `fits` grows
 * faster than the reading's own count.
 */
export const steepest = (
  slopes: Readonly<Record<string, number | null>>,
  fits: Readonly<Record<string, ReadonlyArray<FunctionFitRow>>>,
  measure: string,
): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const [span, rows] of Object.entries(fits)) {
    const top = rows[0];
    if (top === undefined) continue;
    const reading = `${span} ${measure}`;
    if (!Object.hasOwn(slopes, reading)) continue;
    const own = slopes[reading] ?? null;
    if (own === null || top[0] > own) {
      out[reading] = top[0];
    }
  }
  return out;
};

/** Format functions whose hottest block grows faster than their span's limit. */
export const formatFunctions = (
  title: string,
  fits: Readonly<Record<string, ReadonlyArray<FunctionFitRow>>>,
  measure: string,
  read: ReadonlySet<string>,
): Array<string> => {
  const lines: Array<string> = [];
  for (const [span, rows] of Object.entries(fits)) {
    const bound = limit(`${span} ${measure}`, read);
    const over = rows.filter(([slope]) => slope > bound).slice(0, NAMED);
    if (over.length === 0) continue;
    lines.push(
      `  ${title}${span}: functions whose hottest block grows faster than n^${bound}, runs by size`,
    );
    for (const [slope, runs, fn] of over) {
      const counts = runs.map((n) => n.toFixed(0).padStart(9)).join("");
      lines.push(`  ${counts}  ${growth(slope, null, bound)}  ${fn}`);
    }
  }
  return lines;
};

/** Format one page's complete benchmark report as lines. */
export const formatReport = (
  records: ReadonlyArray<BenchRecord>,
  arms: Arms,
  profile: boolean,
): Array<string> => {
  const lines: Array<string> = [];
  const name = records[0]!.page;
  const engine = records[0]!.engine;
  const armNames: Array<ArmName> = arms.base ? ["base", "head"] : ["head"];
  const sizes = [...new Set(records.map((r) => r.size))].sort(
    (a, b) => (a ?? 0) - (b ?? 0),
  );
  const least = lowestBySizeArm(records);
  for (const r of records) {
    const kept = least.get(sizeArmKey(r.size, r.arm))!.readings;
    kept["elements"] = Math.max(kept["elements"] ?? 0, r.elements);
  }
  const spans = ["elements", "load", ...Object.keys(INPUTS)];
  const readingOrder = new Set<string>();
  for (const group of least.values()) {
    for (const r of Object.keys(group.readings)) readingOrder.add(r);
  }
  const hasElements = records.some((r) => r.elements > 0);
  const readings = [...readingOrder]
    .filter((r) => r !== "elements" || hasElements)
    .sort((a, b) => spans.indexOf(a.split(" ")[0]!) - spans.indexOf(b.split(" ")[0]!));

  const columns: Array<readonly [string, Readonly<Record<string, number>>]> = [];
  for (const n of sizes) {
    for (const arm of armNames) {
      const parts = [
        n !== null ? String(n) : "",
        armNames.length > 1 ? arm : "",
      ].filter(Boolean);
      const head = parts.join(" ") || arm;
      columns.push([head, least.get(sizeArmKey(n, arm))!.readings]);
    }
  }

  const seen = new Map<ArmName, Set<string>>();
  for (const arm of armNames) {
    const set = new Set<string>();
    for (const n of sizes) {
      for (const r of Object.keys(least.get(sizeArmKey(n, arm))!.readings)) {
        set.add(r);
      }
    }
    seen.set(arm, set);
  }

  const functions = new Map<ArmName, Record<string, Array<FunctionFitRow>>>();
  for (const arm of armNames) {
    const counted = new Map<number | null, Record<string, Record<string, number>>>();
    for (const n of sizes) {
      counted.set(n, lowestRuns(records.filter((r) => r.size === n && r.arm === arm)));
    }
    functions.set(arm, functionFits(counted, sizes, { script: true }));
  }

  const countedReadings = readings.filter((r) => measureOf(r) in COUNT_FLOORS);
  const fits: Array<FitColumn> = [];
  if (fitsGrowth(sizes) && countedReadings.length > 0) {
    const numericSizes = sizes.map((n) => n ?? 0);
    for (const arm of armNames) {
      const slopes: Record<string, number | null> = {};
      for (const reading of countedReadings) {
        if (
          sizes.every((n) =>
            Object.hasOwn(least.get(sizeArmKey(n, arm))!.readings, reading),
          )
        ) {
          slopes[reading] = exponent(
            numericSizes,
            sizes.map((n) => least.get(sizeArmKey(n, arm))!.readings[reading]!),
            COUNT_FLOORS[measureOf(reading)]!,
            { script: reading.endsWith(" blocks") },
          );
        }
      }
      const head = armNames.length === 1 ? "growth" : `${arm} growth`;
      fits.push({
        head,
        slopes,
        steeper: steepest(slopes, functions.get(arm)!, "blocks"),
        read: seen.get(arm)!,
      });
    }
  }

  const rounds = 1 + Math.max(...records.map((r) => r.round));
  const title = `${name} (${engine}), lowest of ${rounds} rounds`;
  lines.push(table(title, columns, readings, fits));
  if (countedReadings.length > 0) {
    const unfitted = formatUnfitted(sizes);
    if (unfitted !== null) lines.push(unfitted);
  }
  for (const arm of armNames) {
    lines.push(
      ...formatFunctions(`${arm} `, functions.get(arm)!, "blocks", seen.get(arm)!),
    );
  }
  const missing = [...new Set(records.flatMap((r) => r.missing))].sort();
  if (missing.length > 0) {
    lines.push(`  missing, with nothing on the page they need: ${missing.join(", ")}`);
  }
  const largest = sizes.at(-1)!;
  for (const arm of armNames) {
    const over = Object.entries(least.get(sizeArmKey(largest, arm))!.readings)
      .filter(([reading, value]) => reading.endsWith(" shown") && value > BUDGET_MS)
      .map(([reading, value]) => `${reading.split(" ")[0]} ${value.toFixed(0)}`);
    if (over.length > 0) {
      lines.push(
        `  ${arm} shows the server's reading in over ${BUDGET_MS} ms at ` +
          `${largest ?? name}: ${over.join(", ")}`,
      );
    }
  }
  const painted = [...new Set(records.flatMap((r) => r.windows.map((w) => w.input)))];
  for (const each of painted) {
    const taken = records.flatMap((r) => r.windows.filter((w) => w.input === each));
    const reloads = taken.filter((w) => w.install === "reload").length;
    if (reloads > 0) {
      lines.push(
        `  ${each} reloaded the page in ${reloads} of ${taken.length} windows`,
      );
    }
  }
  if (painted.length > 0) {
    lines.push("  requests the page started on its own, per second left alone:");
    for (const r of records) {
      if (r.round === 0 && "requests" in r.alone) {
        lines.push(
          `    ${r.size ?? name} ${r.arm}: ${r.alone.requests.toFixed(1)} ` +
            `requests, ${(r.alone.bytes / 1000).toFixed(1)} KB`,
        );
      }
    }
    lines.push(
      "  main thread in long frames to the last painted goal at the largest " +
        "size, mean ms per window:\n    script forced  owner",
    );
  }
  for (const each of painted) {
    for (const arm of armNames) {
      const taken = records
        .filter((r) => r.size === largest && r.arm === arm)
        .flatMap((r) => r.windows.filter((w) => w.input === each));
      if (taken.some((w) => Object.keys(w.owners).length > 0 || w.render > 0)) {
        lines.push(`  ${each} ${arm}\n${owners(taken).join("\n")}`);
      }
    }
  }
  lines.push("");

  if (profile) {
    for (const each of painted) {
      const byArm: Record<string, Array<AttributedProfile>> = {};
      for (const arm of armNames) {
        const runs = records
          .filter((r) => r.arm === arm)
          .flatMap((r) =>
            r.windows
              .filter((w) => w.input === each && w.profiled !== undefined)
              .map((w) => w.profiled!),
          );
        byArm[arm] = runs;
        lines.push(`\n=== ${name} ${each} ${arm} ===`);
        lines.push(...formatProfile(runs));
      }
      lines.push(...formatMarks(byArm));
    }
  }
  return lines;
};
