/**
 * V8 CPU profiling, Chrome trace capture, main-thread long-frame attribution, and
 * profile display for `leaf-dev bench --profile`.
 */
import fs from "node:fs";
import path from "node:path";
import { sum } from "d3";
import type * as Playwright from "playwright-core";

// How often V8 samples the stack, in microseconds.
const INTERVAL_US = 100;
// Frames that say nothing about which runtime code ran: the sampler's own states.
const OPAQUE = ["(root)", "(program)", "(idle)", "(garbage collector)"] as const;
const OPAQUE_OWN = OPAQUE.slice(0, 3);

// What --profile's trace records, and how `attribute` reads it.
const CATEGORIES = [
  "blink.user_timing",
  "devtools.timeline",
  "disabled-by-default-devtools.timeline",
  "disabled-by-default-devtools.timeline.invalidationTracking",
  "disabled-by-default-devtools.timeline.stack",
];

// Trace events that run script: style or layout nested inside one of these was forced.
const SCRIPT_EVENTS = new Set([
  "FunctionCall",
  "EventDispatch",
  "TimerFire",
  "FireAnimationFrame",
  "v8.callFunction",
  "EvaluateScript",
  "RunMicrotasks",
]);

const RENDER_EVENTS: Readonly<Record<string, string>> = {
  UpdateLayoutTree: "style",
  Layout: "layout",
  Paint: "paint",
  Commit: "commit",
};

// The shortest main-thread task a paint profile lists, how many entries each list
// keeps, and how many owners of the main thread the report prints for each input.
const TASK_MIN_MS = 2;
const TOP = 12;
const OWNERS = 6;

/**
 * A function's name as every bench reading gives it: its own name (or `(anon)`),
 * then its file's name from the URL or path `where`, and the line it starts on.
 */
export const functionName = (
  name: string,
  where: string,
  line: number | string,
): string => {
  const cleaned = where.replace(/[?#].*/, "");
  const file = cleaned.split("/").at(-1);
  return `${name || "(anon)"} ${file}:${line}`;
};

/** The part of a V8 CPU profile a reading uses (CDP's `Profiler.Profile`). */
export interface RawCpuProfile {
  readonly nodes: ReadonlyArray<{
    readonly id: number;
    readonly callFrame: {
      readonly functionName: string;
      readonly url: string;
      readonly lineNumber: number;
    };
    readonly children?: ReadonlyArray<number>;
  }>;
  readonly startTime: number;
  readonly samples?: ReadonlyArray<number>;
  readonly timeDeltas?: ReadonlyArray<number>;
}

interface ProfileSample {
  readonly at: number;
  readonly duration: number;
  readonly chain: ReadonlyArray<string>;
}

/** Each sample of a V8 CPU profile, with its stack from the innermost frame out. */
export const parseProfile = (profile: RawCpuProfile): Array<ProfileSample> => {
  const label = new Map<number, string>();
  const parent = new Map<number, number>();
  for (const { id, callFrame, children } of profile.nodes) {
    const { functionName: name, url, lineNumber } = callFrame;
    label.set(id, functionName(name, url, lineNumber + 1));
    for (const child of children ?? []) parent.set(child, id);
  }
  const deltas = profile.timeDeltas ?? [];
  let at = profile.startTime;
  return (profile.samples ?? []).map((leaf, i) => {
    at += deltas[i] ?? 0;
    const chain: Array<string> = [];
    for (let id: number | undefined = leaf; id !== undefined; id = parent.get(id)) {
      chain.push(label.get(id)!);
    }
    return { at, duration: deltas[i + 1] ?? 0, chain };
  });
};

const topEntries = (
  counts: ReadonlyMap<string, number>,
  limit?: number,
): Array<[string, number]> => [...counts].sort((a, b) => b[1] - a[1]).slice(0, limit);

const addCount = (map: Map<string, number>, key: string, delta: number): void => {
  map.set(key, (map.get(key) ?? 0) + delta);
};

/** The two runtime call paths holding most samples between `lo` and `hi`. */
export const dominantPaths = (
  samples: ReadonlyArray<ProfileSample>,
  lo: number,
  hi: number,
): Array<string> => {
  const paths = new Map<string, number>();
  for (const { at, chain } of samples) {
    if (at < lo || at >= hi) continue;
    const named = chain.filter((f) => !OPAQUE.some((prefix) => f.startsWith(prefix)));
    addCount(paths, named.reverse().slice(0, 3).join(" > ") || chain[0]!, 1);
  }
  return topEntries(paths, 2).map(([key]) => key);
};

/** Each function's own and inclusive µs between `lo` and `hi`. */
export const profileFunctions = (
  samples: ReadonlyArray<ProfileSample>,
  lo: number,
  hi: number,
) => {
  const own = new Map<string, number>();
  const inclusive = new Map<string, number>();
  for (const { at, duration, chain } of samples) {
    if (at < lo || at >= hi) continue;
    if (OPAQUE_OWN.some((prefix) => chain[0]!.startsWith(prefix))) continue;
    addCount(own, chain[0]!, duration);
    for (const frame of new Set(chain)) {
      if (frame !== "(root) :0") addCount(inclusive, frame, duration);
    }
  }
  return { own, inclusive };
};

/** The first `<directory>/<name>-<run>` no earlier run has written a profile at. */
const nextRun = (directory: string, name: string): string => {
  fs.mkdirSync(directory, { recursive: true });
  let run = 1;
  while (fs.existsSync(path.join(directory, `${name}-${run}.cpuprofile`))) run += 1;
  return path.join(directory, `${name}-${run}`);
};

/** Record a V8 CPU profile of `page`'s renderer around `act` and write it to `outPath`. */
const withCpuProfile = async <T>(
  page: Playwright.Page,
  outPath: string,
  act: () => Promise<T>,
): Promise<readonly [T, RawCpuProfile]> => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.setSamplingInterval", { interval: INTERVAL_US });
  await cdp.send("Profiler.start");
  const value = await act();
  const { profile } = await cdp.send("Profiler.stop");
  await cdp.detach();
  fs.writeFileSync(outPath, JSON.stringify(profile), "utf8");
  return [value, profile];
};

/** Run the span `name`, profiled into `directory` unless that is null. */
export const profiledSpan = async <T>(
  page: Playwright.Page,
  directory: string | null,
  name: string,
  act: () => Promise<T>,
): Promise<T> =>
  directory === null
    ? act()
    : (await withCpuProfile(page, `${nextRun(directory, name)}.cpuprofile`, act))[0];

/** Trace `page` around `act`, whose value comes back with the trace's events. */
export const withTrace = async <T>(
  page: Playwright.Page,
  options: { readonly path?: string; readonly categories: Array<string> },
  act: () => Promise<T>,
): Promise<readonly [T, ReadonlyArray<TraceEvent>]> => {
  const browser = page.context().browser()!;
  await browser.startTracing(page, options);
  const value = await act();
  const trace = JSON.parse((await browser.stopTracing()).toString("utf8")) as {
    readonly traceEvents: ReadonlyArray<TraceEvent>;
  };
  return [value, trace.traceEvents];
};

export interface PaintRecording {
  readonly trace: ReadonlyArray<TraceEvent>;
  readonly samples: ReadonlyArray<ProfileSample>;
}

/** Trace and V8-profile the paint window `name` around `act` into `directory`. */
export const withPaintRecording = async <T>(
  page: Playwright.Page,
  directory: string,
  name: string,
  act: () => Promise<T>,
): Promise<readonly [T, PaintRecording]> => {
  const run = nextRun(directory, `paint-${name}`);
  // The trace starts first: a profile started before it can hold no samples in the
  // window the trace's marks bound.
  const [[value, profile], trace] = await withTrace(
    page,
    { path: `${run}.trace.json`, categories: CATEGORIES },
    () => withCpuProfile(page, `${run}.cpuprofile`, act),
  );
  return [value, { trace, samples: parseProfile(profile) }];
};

interface TraceFrame {
  readonly functionName?: string;
  readonly lineNumber?: number;
}

export interface TraceEvent {
  readonly pid: number;
  readonly tid: number;
  readonly ts: number;
  readonly dur?: number;
  readonly ph?: string;
  readonly name: string;
  readonly cat?: string;
  readonly args?: {
    readonly name?: string;
    readonly elementCount?: number;
    readonly beginData?: {
      readonly dirtyObjects?: number;
      readonly stackTrace?: ReadonlyArray<TraceFrame>;
    };
    readonly endData?: {
      readonly elementCount?: number;
    };
    readonly data?: {
      readonly reason?: string;
      readonly changedAttribute?: string;
      readonly changedClass?: string;
      readonly changedPseudo?: string;
      readonly changedId?: string;
      readonly nodeName?: string;
      readonly stackTrace?: ReadonlyArray<TraceFrame>;
    };
  };
}

interface TaskSpan {
  readonly at: number;
  readonly duration: number;
  readonly paths: ReadonlyArray<string>;
}

export interface AttributedProfile {
  readonly window: number;
  readonly marks: Record<string, number>;
  readonly tasks: ReadonlyArray<TaskSpan>;
  readonly render: ReadonlyMap<string, number>;
  readonly forced: ReadonlyMap<string, number>;
  readonly recalcs: ReadonlyMap<string, number>;
  readonly recalcTime: ReadonlyMap<string, number>;
  readonly invalidations: ReadonlyMap<string, number>;
  readonly userTiming: ReadonlyMap<string, number>;
  readonly own: ReadonlyMap<string, number>;
  readonly inclusive: ReadonlyMap<string, number>;
}

const formatMs = (us: number): string => (us / 1000).toFixed(1);

const stackLabel = (depth: number, frames: ReadonlyArray<TraceFrame> = []): string =>
  frames
    .slice(0, depth)
    .map((f) => `${f.functionName || "(anon)"}:${f.lineNumber ?? ""}`)
    .join(" < ");

const rendererMain = (events: ReadonlyArray<TraceEvent>): Array<TraceEvent> => {
  const thread = (e: TraceEvent) => `${e.pid}:${e.tid}`;
  const renderers = new Set(
    events
      .filter((e) => e.name === "thread_name" && e.args?.name === "CrRendererMain")
      .map(thread),
  );
  const busy = new Map<string, number>();
  for (const e of events) {
    if (e.ph === "X" && renderers.has(thread(e))) addCount(busy, thread(e), e.dur ?? 0);
  }
  const busiest = topEntries(busy, 1)[0]?.[0];
  return events
    .filter((e) => thread(e) === busiest)
    .sort((a, b) => a.ts - b.ts || (b.dur ?? 0) - (a.dur ?? 0));
};

const MARK = "lf-bench:";

/**
 * What the main thread did in a paint window: from the input's start (`began` in
 * epoch milliseconds) to the frame the probe marked as painting its last goal.
 */
export const attribute = (
  { trace, samples }: PaintRecording,
  began: number,
  goals: ReadonlyArray<{ readonly name: string; readonly at: number }>,
): AttributedProfile => {
  const marks = new Map(
    trace
      .filter((e) => e.name.startsWith(MARK))
      .map((e) => [e.name.slice(MARK.length), e.ts]),
  );
  const firstGoal = goals[0]!;
  const start = marks.get(firstGoal.name)! + (began - firstGoal.at) * 1000;
  const end = Math.max(...marks.values());
  const events = rendererMain(trace).filter((e) => e.ts <= end);
  const spans = events.filter((e) => e.ph === "X");
  const clipped = (e: TraceEvent) => {
    const from = Math.max(e.ts, start);
    const to = Math.min(e.ts + (e.dur ?? 0), end);
    return { from, to, duration: to - from };
  };

  const tasks = spans
    .filter((e) => e.name === "RunTask")
    .map(clipped)
    .filter(({ duration }) => duration >= TASK_MIN_MS * 1000)
    .map(({ from, to, duration }) => ({
      at: from - start,
      duration,
      paths: dominantPaths(samples, from, to),
    }));

  const render = new Map<string, number>();
  const forced = new Map<string, number>();
  const recalcs = new Map<string, number>();
  const recalcTime = new Map<string, number>();
  const openSpans: Array<readonly [string, number]> = [];
  for (const e of spans) {
    while (openSpans.length > 0 && openSpans.at(-1)![1] <= e.ts) {
      openSpans.pop();
    }
    const kind = RENDER_EVENTS[e.name];
    if (
      kind !== undefined &&
      e.ts >= start &&
      !openSpans.some(([n]) => RENDER_EVENTS[n] === kind)
    ) {
      const { duration } = clipped(e);
      addCount(render, kind, duration);
      if (openSpans.some(([n]) => SCRIPT_EVENTS.has(n))) {
        addCount(forced, kind, duration);
        if (kind === "style") {
          const count = e.args?.elementCount ?? e.args?.endData?.elementCount;
          const site =
            `${String(count || "?").padStart(5)}  ` +
            stackLabel(4, e.args?.beginData?.stackTrace);
          addCount(recalcs, site, 1);
          addCount(recalcTime, site, duration);
        }
      }
    }
    openSpans.push([e.name, e.ts + (e.dur ?? 0)]);
  }

  const userTiming = new Map<string, number>();
  const invalidations = new Map<string, number>();
  for (const { ts, name, cat, ph, args } of events) {
    if (ts < start) continue;
    if (
      cat?.includes("blink.user_timing") &&
      ["R", "I", "i", "b"].includes(ph ?? "") &&
      !name.startsWith(MARK)
    ) {
      addCount(userTiming, name, 1);
    }
    if (name.includes("nvalidation")) {
      const data = args?.data;
      const cause =
        data?.reason ||
        data?.changedAttribute ||
        data?.changedClass ||
        data?.changedPseudo ||
        data?.changedId;
      const written = [name, cause, data?.nodeName, stackLabel(3, data?.stackTrace)];
      addCount(invalidations, written.join(" | "), 1);
    }
  }

  const { own, inclusive } = profileFunctions(samples, start, end);
  return {
    window: end - start,
    marks: Object.fromEntries([...marks].map(([k, at]) => [k, at - start])),
    tasks,
    render,
    forced,
    recalcs,
    recalcTime,
    invalidations,
    userTiming,
    own,
    inclusive,
  };
};

/** Format where each profiled paint window's time went, run by run and then per run. */
export const formatProfile = (
  runs: ReadonlyArray<AttributedProfile>,
): Array<string> => {
  const perRun = (us: number): string => formatMs(us / runs.length);
  const summed = (
    counts: (run: AttributedProfile) => ReadonlyMap<string, number>,
  ): Map<string, number> => {
    const out = new Map<string, number>();
    for (const run of runs) {
      for (const [key, value] of counts(run)) addCount(out, key, value);
    }
    return out;
  };
  const forced = summed((run) => run.forced);
  const recalcs = summed((run) => run.recalcs);
  return [
    ...runs.flatMap((run, idx) => [
      `run ${idx + 1}: ms from input to each painted goal: ` +
        Object.entries(run.marks)
          .map(([name, at]) => `${name} ${formatMs(at)}`)
          .join(", "),
      ...run.tasks.map(
        ({ at, duration, paths }) =>
          `  ${formatMs(at).padStart(7)} ms  task ${formatMs(duration).padStart(6)} ms` +
          `  ${paths.join(" | ")}`,
      ),
    ]),
    `\nper run, over ${runs.length} runs`,
    "  render ms: " +
      topEntries(summed((run) => run.render))
        .map(([k, v]) => `${k} ${perRun(v)} (forced ${perRun(forced.get(k) ?? 0)})`)
        .join(", "),
    "  forced style recalculations (ms, count, elements, forced by):",
    ...topEntries(
      summed((run) => run.recalcTime),
      TOP,
    ).map(
      ([site, spent]) =>
        `    ${perRun(spent).padStart(6)}  ${String(recalcs.get(site)).padStart(4)}  ${site}`,
    ),
    "  style invalidations (count, event, cause, node, written by):",
    ...topEntries(
      summed((run) => run.invalidations),
      TOP,
    ).map(([written, n]) => `    ${String(n).padStart(4)}  ${written}`),
    ...(["own", "inclusive"] as const).flatMap((kind) => [
      `  JS by ${kind === "own" ? "self" : kind} ms:`,
      ...topEntries(
        summed((run) => run[kind]),
        TOP,
      ).map(([frame, value]) => `    ${perRun(value).padStart(7)}  ${frame}`),
    ]),
  ];
};

/** Format user-timing marks and measures in the window: the count each run made, per arm. */
export const formatMarks = (
  arms: Readonly<Record<string, ReadonlyArray<AttributedProfile>>>,
): Array<string> => {
  const names = new Set(
    Object.values(arms).flatMap((runs) =>
      runs.flatMap((r) => [...r.userTiming.keys()]),
    ),
  );
  return [
    "\nuser-timing marks and measures in the window (count per run):",
    ...(names.size === 0 ? ["  none"] : []),
    ...[...names].sort().map((name) => {
      const counts = Object.entries(arms).map(
        ([arm, runs]) =>
          `${arm} ${runs.map((r) => r.userTiming.get(name) ?? 0).join(",")}`,
      );
      return `  ${name}: ${counts.join("   ")}`;
    }),
  ];
};

/** The owners of the main thread's long frames, by mean script time per window. */
export const owners = (
  windows: ReadonlyArray<{
    readonly owners: Readonly<Record<string, readonly [number, number]>>;
    readonly render: number;
  }>,
): Array<string> => {
  const script = new Map<string, number>();
  const forced = new Map<string, number>();
  for (const [owner, [ms, forcedMs]] of windows.flatMap((w) =>
    Object.entries(w.owners),
  )) {
    addCount(script, owner, ms);
    addCount(forced, owner, forcedMs);
  }
  const mean = (total: number) => (total / windows.length).toFixed(0).padStart(6);
  return [
    ...topEntries(script, OWNERS).map(
      ([owner, ms]) => `    ${mean(ms)} ${mean(forced.get(owner)!)}  ${owner}`,
    ),
    `    ${mean(sum(windows, (w) => w.render))}         style, layout and paint after scripts`,
  ];
};

// --- Gecko shutdown profile attribution (`--browser firefox --profile`) ---

/** Prefix on `performance.measure` names marking Firefox CPU input windows. */
export const GECKO_MEASURE_PREFIX = "lf-bench-gecko:";

type GeckoRow = ReadonlyArray<unknown>;

interface GeckoTable {
  readonly schema: Readonly<Record<string, number>>;
  readonly data: ReadonlyArray<GeckoRow>;
}

interface GeckoMeta {
  readonly categories?: ReadonlyArray<{ readonly name: string }>;
  readonly sampleUnits?: { readonly threadCPUDelta?: string };
}

interface GeckoThread {
  readonly name?: string;
  readonly processType?: string;
  readonly stringTable: ReadonlyArray<string>;
  readonly markers: GeckoTable;
  readonly samples: GeckoTable;
  readonly stackTable: GeckoTable;
  readonly frameTable: GeckoTable;
}

/** The part of a Gecko shutdown profile read to attribute Firefox input windows. */
export interface GeckoProfile {
  readonly meta?: GeckoMeta;
  readonly threads?: ReadonlyArray<GeckoThread>;
  readonly processes?: ReadonlyArray<GeckoProfile>;
}

interface GeckoMeasureLabel {
  readonly page: string;
  readonly arm: string;
  readonly size: number | null;
  readonly input: string;
  readonly samples: number;
}

export interface GeckoWindow {
  readonly page: string;
  readonly arm: string;
  readonly size: number | null;
  readonly input: string;
  readonly steps: number;
  readonly owners: ReadonlyArray<readonly [owner: string, msPerStep: number]>;
  readonly top: ReadonlyArray<readonly [frame: string, msPerStep: number]>;
}

const CPU_DELTA_DIVISORS: Readonly<Record<string, number>> = {
  ns: 1e6,
  µs: 1e3,
  us: 1e3,
  ms: 1,
};

const GECKO_GEO =
  /^(Element\.getBoundingClientRect|Element\.getClientRects|Range\.getClientRects|Range\.getBoundingClientRect|Window\.getComputedStyle|get (Element|HTMLElement)\.(client|offset|scroll)\w+|Document\.caretPositionFromPoint|Document\.elementsFromPoint|Document\.elementFromPoint|get CSSStyleProperties\.\w+|CSSStyleDeclaration\.getPropertyValue|Element\.checkVisibility)$/;

const LEAF_FRAME = /[(/](?:runtime|vendor|packages)\/[^)?#\s]+/;

const cell = (row: GeckoRow, index: number | undefined): unknown =>
  index !== undefined && index < row.length ? row[index] : undefined;

const geckoThreads = function* (
  profile: GeckoProfile,
  rootMeta?: GeckoMeta,
): Generator<readonly [GeckoMeta, GeckoThread]> {
  const meta = profile.meta ?? {};
  const inherited = rootMeta ?? meta;
  const merged: GeckoMeta = {
    ...meta,
    ...(meta.sampleUnits === undefined && inherited.sampleUnits !== undefined
      ? { sampleUnits: inherited.sampleUnits }
      : {}),
  };
  for (const thread of profile.threads ?? []) yield [merged, thread];
  for (const child of profile.processes ?? []) yield* geckoThreads(child, inherited);
};

const shortFrame = (loc: string): string =>
  loc.replace(/https?:\/\/[^/]+\/\w+\/revisions\/\w+\//, "").replace(/\[\d+\]$/, "");

const leafFile = (loc: string): string | undefined => {
  const match = LEAF_FRAME.exec(shortFrame(loc));
  if (!match) return undefined;
  return (
    match[0]
      .replace(/:\d+(?::\d+)?$/, "")
      .split("/")
      .at(-1) || undefined
  );
};

const cpuDeltaDivisor = (meta: GeckoMeta): number => {
  const unit = meta.sampleUnits?.threadCPUDelta;
  const divisor = unit !== undefined ? CPU_DELTA_DIVISORS[unit] : undefined;
  if (divisor === undefined) {
    throw new Error(`unexpected Firefox threadCPUDelta unit: ${JSON.stringify(unit)}`);
  }
  return divisor;
};

/** Split each marked Firefox `GeckoMain` input window's CPU by owner. */
export const readGeckoProfile = (profile: GeckoProfile): Array<GeckoWindow> => {
  const grouped = new Map<
    string,
    {
      readonly page: string;
      readonly arm: string;
      readonly size: number | null;
      readonly input: string;
      steps: number;
      readonly owners: Map<string, number>;
      readonly inclusive: Map<string, number>;
    }
  >();

  for (const [meta, thread] of geckoThreads(profile)) {
    if (thread.name !== "GeckoMain" || thread.processType !== "tab") continue;
    const strings = thread.stringTable;
    const cats = (meta.categories ?? []).map((c) => c.name);
    const ms = thread.markers.schema;
    const ss = thread.samples.schema;
    const st = thread.stackTable.schema;
    const fsSchema = thread.frameTable.schema;

    const measures = thread.markers.data.flatMap((row) => {
      const data = cell(row, ms["data"]) as
        | {
            readonly type?: string;
            readonly entryType?: string;
            readonly name?: string;
          }
        | undefined;
      const startTime = cell(row, ms["startTime"]);
      const endTime = cell(row, ms["endTime"]);
      if (
        data?.type !== "UserTiming" ||
        data.entryType !== "measure" ||
        typeof data.name !== "string" ||
        !data.name.startsWith(GECKO_MEASURE_PREFIX) ||
        typeof startTime !== "number" ||
        typeof endTime !== "number"
      ) {
        return [];
      }
      const label = JSON.parse(
        data.name.slice(GECKO_MEASURE_PREFIX.length),
      ) as GeckoMeasureLabel;
      return [{ label, lo: startTime, hi: endTime }];
    });
    if (measures.length === 0) continue;

    const divisor = cpuDeltaDivisor(meta);
    for (const { label, lo, hi } of measures) {
      const key = JSON.stringify([label.page, label.arm, label.size, label.input]);
      let acc = grouped.get(key);
      if (acc === undefined) {
        acc = {
          page: label.page,
          arm: label.arm,
          size: label.size,
          input: label.input,
          steps: 0,
          owners: new Map(),
          inclusive: new Map(),
        };
        grouped.set(key, acc);
      }
      acc.steps += label.samples;

      for (const row of thread.samples.data) {
        const at = cell(row, ss["time"]);
        if (typeof at !== "number" || at < lo || at > hi) continue;
        const deltaMs =
          ((cell(row, ss["threadCPUDelta"]) as number | undefined) ?? 0) / divisor;
        let stack = cell(row, ss["stack"]) as number | null | undefined;
        const names: Array<string> = [];
        let cat: string | undefined;
        while (stack !== null && stack !== undefined) {
          const stackRow = thread.stackTable.data[stack]!;
          const frame = cell(stackRow, st["frame"]) as number;
          const frameRow = thread.frameTable.data[frame]!;
          const locIndex = cell(frameRow, fsSchema["location"]) as number;
          names.push(strings[locIndex] ?? "");
          const catIndex = cell(frameRow, fsSchema["category"]);
          if (cat === undefined && typeof catIndex === "number") {
            cat = cats[catIndex];
          }
          stack = cell(stackRow, st["prefix"]) as number | null | undefined;
        }

        if (cat !== "Idle") {
          for (const loc of new Set(names)) {
            if (LEAF_FRAME.test(loc)) addCount(acc.inclusive, shortFrame(loc), deltaMs);
          }
        }

        let owner: string | undefined;
        if (cat === "GC / CC") owner = "GC / CC";
        else if (names.some((name) => GECKO_GEO.test(name))) {
          owner = "Geometry reads, style and layout";
        } else {
          for (const name of names) {
            owner = leafFile(name);
            if (owner !== undefined) break;
          }
        }
        if (owner === undefined) {
          if (cat === "Idle" || names.length === 0) owner = "(idle)";
          else if (cat === "Layout") owner = "Style and layout";
          else if (cat === "Graphics") owner = "Display list and paint";
          else owner = "Other browser work";
        }
        addCount(acc.owners, owner, deltaMs);
      }
    }
  }

  return [...grouped.values()].map((acc) => ({
    page: acc.page,
    arm: acc.arm,
    size: acc.size,
    input: acc.input,
    steps: acc.steps,
    owners: topEntries(acc.owners, TOP).map(([k, v]) => [k, v / acc.steps]),
    top: topEntries(acc.inclusive, 6).map(([k, v]) => [k, v / acc.steps]),
  }));
};

/** Format Firefox input windows split by owner and top inclusive Leaf frames. */
export const formatGeckoProfile = (
  windows: ReadonlyArray<GeckoWindow>,
): Array<string> => {
  if (windows.length === 0) return ["\nfirefox profile: no input windows found"];
  return [
    "\nfirefox profile (ms/step, main-thread CPU by owner):",
    ...windows.flatMap((win) => [
      `  ${win.page} (${win.arm}, ${win.size === null ? "authored" : `size ${win.size}`}) ${win.input} (${win.steps} steps):`,
      ...win.owners.map(([owner, ms]) => `    ${ms.toFixed(2).padStart(7)}  ${owner}`),
      ...(win.top.length === 0
        ? []
        : [
            "    top inclusive Leaf frames:",
            ...win.top.map(
              ([frame, ms]) => `      ${ms.toFixed(2).padStart(7)}  ${frame}`,
            ),
          ]),
    ]),
  ];
};
