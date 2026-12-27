/**
 * V8 CPU profiling, Chrome trace capture, main-thread long-frame attribution, and
 * profile display for `leaf-dev bench --profile`.
 */
import fs from "node:fs";
import path from "node:path";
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
  const file = cleaned.split("/").at(-1) ?? "";
  return `${name || "(anon)"} ${file}:${line}`;
};

interface RawProfileNode {
  readonly id: number;
  readonly callFrame: {
    readonly functionName: string;
    readonly url: string;
    readonly lineNumber: number;
  };
  readonly children?: ReadonlyArray<number>;
}

export interface RawCpuProfile {
  readonly nodes: ReadonlyArray<RawProfileNode>;
  readonly startTime: number;
  readonly samples?: ReadonlyArray<number>;
  readonly timeDeltas?: ReadonlyArray<number>;
}

interface ProfileSample {
  readonly at: number;
  readonly duration: number;
  readonly chain: ReadonlyArray<string>;
}

export interface CpuProfileData {
  readonly samples: ReadonlyArray<ProfileSample>;
}

/** Parse a V8 CPU profile object into a flat sample list. */
export const parseProfile = (profile: RawCpuProfile): CpuProfileData => {
  const samples: Array<ProfileSample> = [];
  const nodes = new Map<number, RawProfileNode>();
  const parent = new Map<number, number>();
  for (const node of profile.nodes) {
    nodes.set(node.id, node);
    for (const child of node.children ?? []) {
      parent.set(child, node.id);
    }
  }
  const label = (nodeId: number): string => {
    const frame = nodes.get(nodeId)!.callFrame;
    return functionName(frame.functionName, frame.url, frame.lineNumber + 1);
  };
  let at = profile.startTime;
  const rawSamples = profile.samples ?? [];
  const deltas = profile.timeDeltas ?? [];
  for (let i = 0; i < rawSamples.length; i++) {
    const delta = deltas[i] ?? 0;
    const following = deltas[i + 1] ?? 0;
    at += delta;
    const chain: Array<string> = [];
    let nodeId: number | undefined = rawSamples[i]!;
    while (nodeId !== undefined) {
      chain.push(label(nodeId));
      nodeId = parent.get(nodeId);
    }
    samples.push({ at, duration: following, chain });
  }
  return { samples };
};

const readCpuProfile = (filePath: string): CpuProfileData =>
  parseProfile(JSON.parse(fs.readFileSync(filePath, "utf8")) as RawCpuProfile);

const topEntries = (
  counts: ReadonlyMap<string, number>,
  limit?: number,
): Array<readonly [string, number]> => {
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  return limit === undefined ? sorted : sorted.slice(0, limit);
};

const addCount = (map: Map<string, number>, key: string, delta: number): void => {
  map.set(key, (map.get(key) ?? 0) + delta);
};

/** The two runtime call paths holding most samples between `lo` and `hi`. */
export const dominantPaths = (
  profile: CpuProfileData,
  lo: number,
  hi: number,
): Array<string> => {
  const paths = new Map<string, number>();
  for (const { at, chain } of profile.samples) {
    if (lo <= at && at < hi && chain.length > 0) {
      const named = [...chain]
        .reverse()
        .filter((f) => !OPAQUE.some((prefix) => f.startsWith(prefix)));
      const key = named.slice(0, 3).join(" > ") || chain[0]!;
      addCount(paths, key, 1);
    }
  }
  return topEntries(paths, 2).map(([key]) => key);
};

/** Each function's own and inclusive µs between `lo` and `hi`. */
export const profileFunctions = (
  profile: CpuProfileData,
  lo = -Infinity,
  hi = Infinity,
): {
  readonly own: Map<string, number>;
  readonly inclusive: Map<string, number>;
} => {
  const own = new Map<string, number>();
  const inclusive = new Map<string, number>();
  for (const { at, duration, chain } of profile.samples) {
    if (
      lo <= at &&
      at < hi &&
      chain.length > 0 &&
      !OPAQUE_OWN.some((prefix) => chain[0]!.startsWith(prefix))
    ) {
      addCount(own, chain[0]!, duration);
      for (const frame of new Set(chain)) {
        if (frame !== "(root) :0") {
          addCount(inclusive, frame, duration);
        }
      }
    }
  }
  return { own, inclusive };
};

/** Record a V8 CPU profile of `page`'s renderer around `act` and write it to `outPath`. */
const withCpuProfile = async <T>(
  page: Playwright.Page,
  outPath: string,
  act: () => Promise<T>,
): Promise<T> => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.setSamplingInterval", { interval: INTERVAL_US });
  await cdp.send("Profiler.start");
  try {
    return await act();
  } finally {
    const { profile } = (await cdp.send("Profiler.stop")) as {
      readonly profile: unknown;
    };
    fs.writeFileSync(outPath, JSON.stringify(profile), "utf8");
    await cdp.detach().catch(() => undefined);
  }
};

export type SpanProfiler = <T>(name: string, act: () => Promise<T>) => Promise<T>;

/** Profile each named span into `directory` (`<name>-1.cpuprofile`, ...), or run directly when null. */
export const makeSpanProfiler = (
  page: Playwright.Page,
  directory: string | null,
): SpanProfiler => {
  if (directory === null) {
    return (_name, act) => act();
  }
  const spans = new Map<string, number>();
  return (name, act) => {
    const next = (spans.get(name) ?? 0) + 1;
    spans.set(name, next);
    fs.mkdirSync(directory, { recursive: true });
    return withCpuProfile(
      page,
      path.join(directory, `${name}-${next}.cpuprofile`),
      act,
    );
  };
};

export interface TracedRecording {
  readonly tracePath: string;
  readonly profile: CpuProfileData;
}

/** Trace and V8-profile `page` around `act` into `directory`. */
export const withTraced = async (
  page: Playwright.Page,
  directory: string,
  name: string,
  act: () => Promise<unknown>,
): Promise<TracedRecording> => {
  fs.mkdirSync(directory, { recursive: true });
  const prefix = `paint-${name}-`;
  const existing = fs
    .readdirSync(directory)
    .filter(
      (entry) => entry.startsWith(prefix) && entry.endsWith(".trace.json"),
    ).length;
  const run = existing + 1;
  const tracePath = path.join(directory, `paint-${name}-${run}.trace.json`);
  const profilePath = path.join(directory, `paint-${name}-${run}.cpuprofile`);
  const browser = page.context().browser()!;
  // The trace starts first: a profile started before it can hold no samples in the
  // window the trace's marks bound.
  await browser.startTracing(page, { path: tracePath, categories: CATEGORIES });
  try {
    await withCpuProfile(page, profilePath, act);
  } finally {
    await browser.stopTracing();
  }
  return { tracePath, profile: readCpuProfile(profilePath) };
};

interface TraceFrame {
  readonly functionName?: string;
  readonly lineNumber?: number;
}

interface TraceEvent {
  readonly pid: number;
  readonly tid: number;
  readonly ts: number;
  readonly dur?: number;
  readonly ph?: string;
  readonly name?: string;
  readonly cat?: string;
  readonly args?: {
    readonly name?: string;
    readonly elementCount?: number;
    readonly beginData?: {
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

export interface AttributedProfile {
  readonly window: number;
  readonly marks: Record<string, number>;
  readonly tasks: ReadonlyArray<readonly [number, number, ReadonlyArray<string>]>;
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

const stackLabel = (frames: ReadonlyArray<TraceFrame>, depth = 3): string =>
  frames
    .slice(0, depth)
    .map((f) => `${f.functionName || "(anon)"}:${f.lineNumber ?? ""}`)
    .join(" < ");

const rendererMain = (events: ReadonlyArray<TraceEvent>): Array<TraceEvent> => {
  const names = new Map<string, string>();
  for (const e of events) {
    if (e.ph === "M" && e.name === "thread_name" && e.args?.name !== undefined) {
      names.set(`${e.pid}:${e.tid}`, e.args.name);
    }
  }
  const busy = new Map<string, number>();
  for (const e of events) {
    const key = `${e.pid}:${e.tid}`;
    if (e.ph === "X" && names.get(key) === "CrRendererMain") {
      addCount(busy, key, e.dur ?? 0);
    }
  }
  const top = topEntries(busy, 1)[0];
  if (top === undefined) return [];
  const threadKey = top[0];
  return events
    .filter((e) => `${e.pid}:${e.tid}` === threadKey)
    .sort((a, b) => a.ts - b.ts || (b.dur ?? 0) - (a.dur ?? 0));
};

const SEP = "\x00";

export interface TraceGoal {
  readonly name: string;
  readonly at: number;
}

/**
 * What the main thread did in a paint window: from the input's start (`began` in
 * epoch milliseconds) to the frame the probe marked as painting its last goal.
 */
export const attribute = (
  tracePath: string,
  profile: CpuProfileData,
  began: number,
  goals: ReadonlyArray<TraceGoal>,
): AttributedProfile => {
  const raw = JSON.parse(fs.readFileSync(tracePath, "utf8")) as
    | ReadonlyArray<TraceEvent>
    | { readonly traceEvents: ReadonlyArray<TraceEvent> };
  const everything: ReadonlyArray<TraceEvent> =
    "traceEvents" in raw ? raw.traceEvents : raw;
  const marks: Record<string, number> = {};
  for (const e of everything) {
    if (e.name !== undefined && e.name.startsWith("lf-bench:")) {
      marks[e.name.slice("lf-bench:".length)] = e.ts;
    }
  }
  const firstGoal = goals[0]!;
  const start = marks[firstGoal.name]! + (began - firstGoal.at) * 1000;
  const end = Math.max(...Object.values(marks));
  const events = rendererMain(everything).filter((e) => e.ts <= end);
  const spans = events.filter((e) => e.ph === "X");

  const inside = (e: TraceEvent): number =>
    Math.min(e.ts + (e.dur ?? 0), end) - Math.max(e.ts, start);

  const tasks: Array<readonly [number, number, ReadonlyArray<string>]> = [];
  for (const e of spans) {
    const dur = inside(e);
    if (e.name === "RunTask" && dur >= TASK_MIN_MS * 1000) {
      tasks.push([
        Math.max(e.ts, start) - start,
        dur,
        dominantPaths(
          profile,
          Math.max(e.ts, start),
          Math.min(e.ts + (e.dur ?? 0), end),
        ),
      ]);
    }
  }

  const render = new Map<string, number>();
  const forced = new Map<string, number>();
  const recalcs = new Map<string, number>();
  const recalcTime = new Map<string, number>();
  const openSpans: Array<readonly [string, number]> = [];
  for (const e of spans) {
    while (openSpans.length > 0 && openSpans.at(-1)![1] <= e.ts) {
      openSpans.pop();
    }
    const kind = e.name !== undefined ? RENDER_EVENTS[e.name] : undefined;
    if (
      kind !== undefined &&
      e.ts >= start &&
      !openSpans.some(([n]) => RENDER_EVENTS[n] === kind)
    ) {
      const dur = inside(e);
      addCount(render, kind, dur);
      if (openSpans.some(([n]) => SCRIPT_EVENTS.has(n))) {
        addCount(forced, kind, dur);
        if (kind === "style") {
          const frames = e.args?.beginData?.stackTrace ?? [];
          const count = e.args?.elementCount ?? e.args?.endData?.elementCount ?? 0;
          const siteKey = `${stackLabel(frames, 4)}${SEP}${count}`;
          addCount(recalcs, siteKey, 1);
          addCount(recalcTime, siteKey, dur);
        }
      }
    }
    openSpans.push([e.name ?? "", e.ts + (e.dur ?? 0)]);
  }

  const userTiming = new Map<string, number>();
  const invalidations = new Map<string, number>();
  for (const e of events) {
    if (e.ts < start) continue;
    if (
      e.name !== undefined &&
      (e.cat ?? "").includes("blink.user_timing") &&
      (e.ph === "R" || e.ph === "I" || e.ph === "i" || e.ph === "b") &&
      !e.name.startsWith("lf-bench:")
    ) {
      addCount(userTiming, e.name, 1);
    }
    if (e.name !== undefined && e.name.includes("nvalidation")) {
      const data = e.args?.data;
      const cause =
        data?.reason ||
        data?.changedAttribute ||
        data?.changedClass ||
        data?.changedPseudo ||
        data?.changedId ||
        "";
      const where = stackLabel(data?.stackTrace ?? []);
      const key = `${e.name}${SEP}${cause}${SEP}${data?.nodeName ?? ""}${SEP}${where}`;
      addCount(invalidations, key, 1);
    }
  }

  const { own, inclusive } = profileFunctions(profile, start, end);
  return {
    window: end - start,
    marks: Object.fromEntries(Object.entries(marks).map(([k, at]) => [k, at - start])),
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

const perRunMs = (runs: ReadonlyArray<AttributedProfile>, value: number): string =>
  formatMs(value / runs.length);

const sumMaps = (
  maps: ReadonlyArray<ReadonlyMap<string, number>>,
): Map<string, number> => {
  const out = new Map<string, number>();
  for (const m of maps) {
    for (const [k, v] of m) addCount(out, k, v);
  }
  return out;
};

/** Format where each profiled paint window's time went, run by run and then per run. */
export const formatProfile = (
  runs: ReadonlyArray<AttributedProfile>,
): Array<string> => {
  const lines: Array<string> = [];
  runs.forEach((run, idx) => {
    const painted = Object.entries(run.marks)
      .map(([name, at]) => `${name} ${formatMs(at)}`)
      .join(", ");
    lines.push(`run ${idx + 1}: ms from input to each painted goal: ${painted}`);
    for (const [at, duration, paths] of run.tasks) {
      lines.push(
        `  ${formatMs(at).padStart(7)} ms  task ${formatMs(duration).padStart(6)} ms` +
          `  ${paths.join(" | ")}`,
      );
    }
  });
  const render = sumMaps(runs.map((r) => r.render));
  const forced = sumMaps(runs.map((r) => r.forced));
  lines.push(`\nper run, over ${runs.length} runs`);
  lines.push(
    "  render ms: " +
      topEntries(render)
        .map(
          ([k, v]) =>
            `${k} ${perRunMs(runs, v)} (forced ${perRunMs(runs, forced.get(k) ?? 0)})`,
        )
        .join(", "),
  );
  lines.push("  forced style recalculations (ms, count, elements, forced by):");
  const recalcs = sumMaps(runs.map((r) => r.recalcs));
  const recalcTime = sumMaps(runs.map((r) => r.recalcTime));
  for (const [siteKey, spent] of topEntries(recalcTime, TOP)) {
    const [where, rawCount] = siteKey.split(SEP);
    const count = Number(rawCount);
    lines.push(
      `    ${perRunMs(runs, spent).padStart(6)}  ${String(recalcs.get(siteKey) ?? 0).padStart(4)}` +
        `  ${(count ? String(count) : "?").padStart(5)}  ${where}`,
    );
  }
  lines.push("  style invalidations (count, event, cause, node, written by):");
  const invalidations = sumMaps(runs.map((r) => r.invalidations));
  for (const [key, n] of topEntries(invalidations, TOP)) {
    const [event, cause, node, where] = key.split(SEP);
    lines.push(
      `    ${String(n).padStart(4)}  ${event} | ${cause} | ${node} | ${where}`,
    );
  }
  for (const [label, maps] of [
    ["self", runs.map((r) => r.own)],
    ["inclusive", runs.map((r) => r.inclusive)],
  ] as const) {
    lines.push(`  JS by ${label} ms:`);
    for (const [frame, value] of topEntries(sumMaps(maps), TOP)) {
      lines.push(`    ${perRunMs(runs, value).padStart(7)}  ${frame}`);
    }
  }
  return lines;
};

/** Format user-timing marks and measures in the window: the count each run made, per arm. */
export const formatMarks = (
  arms: Readonly<Record<string, ReadonlyArray<AttributedProfile>>>,
): Array<string> => {
  const names = [
    ...new Set(
      Object.values(arms).flatMap((runs) =>
        runs.flatMap((r) => [...r.userTiming.keys()]),
      ),
    ),
  ].sort();
  const lines = ["\nuser-timing marks and measures in the window (count per run):"];
  if (names.length === 0) {
    lines.push("  none");
    return lines;
  }
  for (const name of names) {
    const counts = Object.entries(arms)
      .map(
        ([arm, runs]) =>
          `${arm} ${runs.map((r) => String(r.userTiming.get(name) ?? 0)).join(",")}`,
      )
      .join("   ");
    lines.push(`  ${name}: ${counts}`);
  }
  return lines;
};

/** The owners of the main thread's long frames, by mean script time per window. */
export const owners = (
  windows: ReadonlyArray<{
    readonly owners: Readonly<Record<string, readonly [number, number]>>;
    readonly render: number;
  }>,
): Array<string> => {
  const spent = new Map<string, [number, number]>();
  for (const win of windows) {
    for (const [owner, [ms, forced]] of Object.entries(win.owners)) {
      let each = spent.get(owner);
      if (each === undefined) {
        each = [0, 0];
        spent.set(owner, each);
      }
      each[0] += ms;
      each[1] += forced;
    }
  }
  const ranked = [...spent.entries()].sort((a, b) => b[1][0] - a[1][0]);
  const render = windows.reduce((sum, w) => sum + w.render, 0) / windows.length;
  return [
    ...ranked
      .slice(0, OWNERS)
      .map(
        ([owner, [ms, forced]]) =>
          `    ${(ms / windows.length).toFixed(0).padStart(6)} ${(forced / windows.length).toFixed(0).padStart(6)}  ${owner}`,
      ),
    `    ${render.toFixed(0).padStart(6)}         style, layout and paint after scripts`,
  ];
};
