/**
 * Browser measurement passes (`cpuPass`, `countPass`, `paintPass`, `measurePage`)
 * and per-pass page serving (`serving`) for `leaf-dev bench`.
 */
import fs from "node:fs";
import path from "node:path";
import { Effect, type Scope } from "effect";
import type { CliError } from "effect/cli";
import type * as Playwright from "playwright-core";
import { errorMessage } from "../../../../server/platform/refusals.ts";
import { type ArmName, type Arms, armSource } from "../../lib/arms.ts";
import { loadPage, openTab, WINDOWS } from "../../lib/browser.ts";
import { tryAsync, tryUser, userError } from "../../lib/cli.ts";
import { dataFile, namedSource } from "../../lib/page-fixtures.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import {
  type LongFrame,
  mainThread,
  serveArmSource,
  type VisitsServices,
} from "../../lib/visits.ts";
import { type MainThreadClock, openMainThreadClock } from "./clock.ts";
import { openCounter } from "./counts.ts";
import {
  type BenchPage,
  createBenchPage,
  createTab,
  DEADLINE_MS,
  ended,
  type Goals,
  holds,
  INPUTS,
  type Tab,
  told,
  until,
} from "./inputs.ts";
import { COLLECTIONS, collectionSources } from "./pages.ts";
import {
  attribute,
  makeSpanProfiler,
  type TracedRecording,
  withTraced,
} from "./profile.ts";
import {
  type BenchRecord,
  createRecord,
  interleaved,
  median,
  type PaintWindow,
  sizeArmKey,
} from "./report.ts";
import {
  type CdpLoadingEndedEvent,
  type CdpRequestWillBeSentEvent,
  createTraffic,
  epochMs,
  type Traffic,
} from "./traffic.ts";

// A half second in which the page's main thread spends under this is quiet; two in a
// row end the load (`cpuPass`), or QUIET_TRIES half seconds on a host too busy for two.
const QUIET_MS = 5;
const QUIET_TRIES = 20;

// How many rounds the count pass takes at least.
const COUNT_ROUNDS = 2;

const MAIN_THREAD_SCRIPT = path.join(REPO_ROOT, "dev", "leaf_dev", "main_thread.js");
const PAINTED_SCRIPT = path.join(REPO_ROOT, "dev", "leaf_dev", "in_page", "painted.js");

const eventPostsFn = (): Array<{ readonly ms: number; readonly kb: number }> =>
  (
    performance.getEntriesByType(
      "resource",
    ) as unknown as ReadonlyArray<PerformanceResourceTiming>
  )
    .filter((entry) => new URL(entry.name).pathname.endsWith("/api/event"))
    .map((entry) => ({
      ms: entry.responseStart - entry.requestStart,
      kb: entry.encodedBodySize / 1024,
    }));

const setResourceBufferFn = (): void => {
  performance.setResourceTimingBufferSize(100_000);
};

const idleRate = async (tab: Tab, clock: MainThreadClock): Promise<number> => {
  const spent: Array<number> = [];
  while (
    spent.length < 2 ||
    (Math.max(spent.at(-2)!, spent.at(-1)!) >= QUIET_MS && spent.length < QUIET_TRIES)
  ) {
    const start = await clock.read();
    await tab.quiet(500);
    spent.push((await clock.read()) - start);
  }
  return (spent.at(-2)! + spent.at(-1)!) / 1000;
};

const perInput = async (
  tab: Tab,
  name: string,
  read: (name: string, act: () => Promise<void>) => Promise<Record<string, number>>,
): Promise<Record<string, number>> => {
  const each = INPUTS[name]!;
  const page = tab.page;
  let goals: Goals = {};

  const one = async (): Promise<void> => {
    if (Object.values(goals).some(([fact]) => fact === "delivered")) {
      await Promise.all([
        page.waitForResponse((r) => r.url().endsWith("/api/event")),
        each.act(tab),
      ]);
    } else {
      await each.act(tab);
    }
    for (const [fact, arg] of Object.values(goals)) {
      if (fact === "delivered") continue;
      try {
        await page.waitForFunction(
          ([f, a]: readonly [string, unknown]) => window.__leafBench.met(f, a),
          [fact, arg] as const,
        );
      } catch (error) {
        if (error instanceof Error && error.name === "TimeoutError") {
          throw userError(
            `${page.url()}: ${name} never met its goal ${fact} ${JSON.stringify(arg)} within the deadline`,
            error,
          );
        }
        throw error;
      }
    }
    await tab.quiet(each.after);
    tab.sample += 1;
  };

  const runWindow = async (samples: number, after: number): Promise<void> => {
    for (let i = 0; i < samples; i++) await one();
    await tab.quiet(after);
  };

  tab.sample = 0;
  if (!each.each) goals = await each.ready(tab);
  const totals: Record<string, number> = {};
  const windows: Array<readonly [number, number]> = each.each
    ? Array.from({ length: each.count }, () => [1, 0] as const)
    : [[each.count, 600]];
  for (const [samples, after] of windows) {
    if (each.each) goals = await each.ready(tab);
    const measured = await read(name, () => runWindow(samples, after));
    for (const [measure, value] of Object.entries(measured)) {
      totals[measure] = (totals[measure] ?? 0) + value;
    }
    if (each.each) await each.leave(tab);
  }
  if (!each.each) await each.leave(tab);

  const out: Record<string, number> = {};
  for (const [measure, total] of Object.entries(totals)) {
    out[`${name} ${measure}`] = total / each.count;
  }
  return out;
};

export interface PassContext {
  readonly page: string;
  readonly size: number | null;
  readonly arm: ArmName;
}

/** Run `fn` for one input, tagging any failure with page, size, arm, pass, and input name. */
export const runBenchInput = async <T>(
  context: PassContext,
  pass: BrowserRead,
  input: string,
  fn: () => Promise<T>,
): Promise<T> => {
  try {
    return await fn();
  } catch (error) {
    const size = context.size === null ? "authored" : `size ${context.size}`;
    throw userError(
      `${context.page} (${context.arm}, ${size}) ${pass} input ${input}: ${errorMessage(error)}`,
      error,
    );
  }
};

const cpuPass = (
  browser: Playwright.Browser,
  bench: BenchPage,
  inputs: ReadonlyArray<string>,
  profiles: string | null,
  context: PassContext,
): Effect.Effect<
  readonly [elements: number, readings: Record<string, number>, missing: Array<string>],
  CliError.UserError
> =>
  Effect.scoped(
    Effect.gen(function* () {
      const engine = browser.browserType().name();
      const page = yield* openTab(browser, WINDOWS.macbook);
      return yield* tryAsync(async () => {
        page.setDefaultTimeout(DEADLINE_MS);
        const clock = await openMainThreadClock(engine, page);
        try {
          const profiled = makeSpanProfiler(page, profiles);
          const current = createTab(page, bench);
          const timed = async (
            name: string,
            act: () => Promise<void>,
          ): Promise<readonly [number, number]> =>
            profiled(name, async () => {
              const start = await clock.read();
              const began = performance.now();
              await act();
              return [(await clock.read()) - start, performance.now() - began] as const;
            });

          await page.addInitScript(setResourceBufferFn);
          await page.addInitScript({ path: PAINTED_SCRIPT });
          let idle = 0;

          const [loadCpu] = await timed("load", async () => {
            await loadPage(page, bench.served.address);
            idle = await idleRate(current, clock);
          });
          const readings: Record<string, number> = { "load cpu": loadCpu };
          if (clock.confirm !== undefined) await clock.confirm();
          const elements = await page.evaluate(
            () => document.querySelectorAll("*").length,
          );
          const posts: Array<{ readonly ms: number; readonly kb: number }> = [];

          const read = async (
            name: string,
            act: () => Promise<void>,
          ): Promise<Record<string, number>> => {
            const posted = (await page.evaluate(eventPostsFn)).length;
            const [cpu, elapsed] = await timed(name, act);
            posts.push(...(await page.evaluate(eventPostsFn)).slice(posted));
            return { cpu: cpu - idle * elapsed };
          };

          const missing: Array<string> = [];
          for (const name of inputs) {
            await runBenchInput(context, "cpu", name, async () => {
              if (!(await holds(current, name))) {
                missing.push(name);
                return;
              }
              posts.length = 0;
              Object.assign(readings, await perInput(current, name, read));
              if (posts.length > 0) {
                readings[`${name} event`] = median(posts.map((p) => p.ms));
              }
            });
          }
          return [elements, readings, missing] as const;
        } finally {
          await clock.close();
        }
      });
    }),
  );

const countPass = (
  browser: Playwright.Browser,
  bench: BenchPage,
  inputs: ReadonlyArray<string>,
  context: PassContext,
): Effect.Effect<
  readonly [
    readings: Record<string, number>,
    functions: Record<string, Record<string, number>>,
    missing: Array<string>,
  ],
  CliError.UserError
> =>
  Effect.scoped(
    Effect.gen(function* () {
      const origin = new URL(bench.served.address).origin;
      const page = yield* openTab(browser, WINDOWS.macbook);
      return yield* tryAsync(async () => {
        page.setDefaultTimeout(DEADLINE_MS);
        const clock = await openMainThreadClock("chromium", page);
        const counter = await openCounter(page, origin);
        try {
          await page.addInitScript(setResourceBufferFn);
          await page.addInitScript({ path: PAINTED_SCRIPT });
          const current = createTab(page, bench);

          const [loadCounts, loadFunctions] = await counter.counted(async () => {
            await loadPage(page, bench.served.address);
            await idleRate(current, clock);
          });
          const readings: Record<string, number> = {};
          for (const [measure, value] of Object.entries(loadCounts)) {
            readings[`load ${measure}`] = value;
          }
          const functions: Record<string, Record<string, number>> = {
            load: loadFunctions,
          };
          let hottest: Record<string, number> = {};

          const read = async (
            _name: string,
            act: () => Promise<void>,
          ): Promise<Record<string, number>> => {
            const posted = (await page.evaluate(eventPostsFn)).length;
            const [counts, each] = await counter.counted(async () => {
              await act();
              await told(page);
            });
            for (const [fn, n] of Object.entries(each)) {
              hottest[fn] = (hottest[fn] ?? 0) + n;
            }
            const posts = (await page.evaluate(eventPostsFn)).slice(posted);
            if (posts.length > 0) {
              counts["event KB"] = posts.reduce((sum, p) => sum + p.kb, 0);
            }
            return counts;
          };

          const missing: Array<string> = [];
          for (const name of inputs) {
            await runBenchInput(context, "count", name, async () => {
              if (!(await holds(current, name))) {
                missing.push(name);
                return;
              }
              hottest = {};
              Object.assign(readings, await perInput(current, name, read));
              const count = INPUTS[name]!.count;
              functions[name] = Object.fromEntries(
                Object.entries(hottest).map(([fn, n]) => [fn, n / count]),
              );
            });
          }
          return [readings, functions, missing] as const;
        } finally {
          await counter.close();
          await clock.close();
        }
      });
    }),
  );

const measurePaint = async (
  tab: Tab,
  traffic: Traffic,
  name: string,
  goals: Goals,
  profiles: string | null,
): Promise<PaintWindow> => {
  const page = tab.page;
  const armedGoals = Object.entries(goals).map(([goal, [fact, arg]]) => ({
    name: goal,
    fact,
    arg,
  }));
  await page.evaluate((gs) => window.__leafBench.arm(gs), armedGoals);
  let opened = 0;
  let start = 0;
  let watch: {
    readonly goals: ReadonlyArray<{
      readonly name: string;
      readonly at: number;
      readonly attempt?: string;
    }>;
  };
  let recorded: TracedRecording | null = null;
  let trips: {
    readonly install: string;
    readonly sends: number;
    readonly asked: number;
  };
  let frames: ReadonlyArray<LongFrame>;
  try {
    const run = async () => {
      opened = epochMs();
      const returned = await INPUTS[name]!.act(tab);
      start =
        returned ??
        (await until(page, () => window.__leafBench.input(), "no input seen"));
      watch = await until(
        page,
        () => {
          const w = window.__leafBench.watch();
          return w !== null && w.goals.every((g) => g.at !== null)
            ? (w as typeof watch)
            : null;
        },
        `${name} was never shown`,
      );
    };
    if (profiles !== null) {
      recorded = await withTraced(page, profiles, name, run);
    } else {
      await run();
    }
    await ended(page);
    trips = await page.evaluate(() => window.__leafBench.traffic());
    frames =
      (await page.evaluate(
        () => window.__leafBench.frames() as ReadonlyArray<LongFrame> | undefined,
      )) ?? [];
  } finally {
    await page.evaluate(() => window.__leafBench.disarm());
  }
  const end = Math.max(...watch!.goals.map((g) => g.at));
  let answered: number | null = null;
  for (const goal of watch!.goals) {
    if (goal.attempt !== undefined) {
      const at = traffic.answered(goal.attempt);
      if (at !== null) {
        answered = at;
        break;
      }
    }
  }
  const goalTimes: Record<string, number> = {};
  for (const goal of watch!.goals) {
    goalTimes[goal.name] = goal.at - start;
  }
  const attributed = mainThread(frames, start, end);
  return {
    input: name,
    start,
    opened,
    closed: epochMs(),
    ...goalTimes,
    ...(answered !== null ? { answered: answered - start } : {}),
    ...attributed,
    ...trips,
    ...(recorded !== null
      ? {
          profiled: attribute(
            recorded.tracePath,
            recorded.profile,
            start,
            watch!.goals,
          ),
        }
      : {}),
  };
};

const paintPass = (
  browser: Playwright.Browser,
  bench: BenchPage,
  traffic: Traffic,
  inputs: ReadonlyArray<string>,
  profiles: string | null,
  context: PassContext,
): Effect.Effect<
  readonly [windows: Array<PaintWindow>, missing: Array<string>],
  CliError.UserError
> =>
  Effect.scoped(
    Effect.gen(function* () {
      const page = yield* openTab(browser, WINDOWS.macbook);
      return yield* tryAsync(async () => {
        page.setDefaultTimeout(DEADLINE_MS);
        await page.context().addInitScript({ path: MAIN_THREAD_SCRIPT });
        await page.context().addInitScript({ path: PAINTED_SCRIPT });
        const network = await page.context().newCDPSession(page);
        network.on("Network.requestWillBeSent", (ev: unknown) =>
          traffic.started(ev as CdpRequestWillBeSentEvent),
        );
        network.on("Network.loadingFinished", (ev: unknown) =>
          traffic.ended(ev as CdpLoadingEndedEvent),
        );
        network.on("Network.loadingFailed", (ev: unknown) =>
          traffic.ended(ev as CdpLoadingEndedEvent),
        );
        await network.send("Network.enable");
        try {
          await loadPage(page, bench.served.address);
          await ended(page);
          await traffic.alone();
          const current = createTab(page, bench);
          const windows: Array<PaintWindow> = [];
          const missing: Array<string> = [];
          for (const name of inputs) {
            const each = INPUTS[name]!;
            if (!each.paints) continue;
            await runBenchInput(context, "paint", name, async () => {
              if (!(await holds(current, name))) {
                missing.push(name);
                return;
              }
              for (let sample = 0; sample < each.count; sample++) {
                current.sample = sample;
                const goals = await each.ready(current);
                windows.push(
                  await measurePaint(current, traffic, name, goals, profiles),
                );
                await each.leave(current);
              }
            });
          }
          return [windows, missing] as const;
        } finally {
          await network.detach().catch(() => undefined);
        }
      });
    }),
  );

/** Build and serve page `name` (generated at `n`, or authored when `n === null`) from `arm`. */
const serving = Effect.fn("bench.serving")(function* (
  name: string,
  n: number | null,
  arms: Arms,
  arm: ArmName,
  scratch: string,
  authored: boolean,
): Effect.fn.Return<BenchPage, CliError.UserError, Scope.Scope | VisitsServices> {
  const version = arm === "base" ? arms.base! : arms.head;
  let source: string;
  let seed: string | null = null;
  if (n === null) {
    source = yield* armSource(arms, arm, yield* namedSource(name), authored);
  } else {
    const collection = COLLECTIONS[name]!;
    const allSources = collectionSources(collection, n);
    const earlier = allSources.slice(0, -1);
    const currentMarkup = allSources.at(-1)!;
    source = path.join(scratch, "source", "page.html");
    yield* tryUser(() => {
      const versionsDir = path.join(path.dirname(source), "versions");
      fs.mkdirSync(versionsDir, { recursive: true });
      fs.writeFileSync(source, currentMarkup, "utf8");
      earlier.forEach((markup, idx) => {
        fs.writeFileSync(
          path.join(versionsDir, `page.v${idx + 1}.html`),
          markup,
          "utf8",
        );
      });
      if (collection.files !== undefined) {
        collection.files(source, n, version.directory);
      }
      const values = collection.data(n);
      if (Object.keys(values).length > 0) {
        fs.writeFileSync(dataFile(source), JSON.stringify(values), "utf8");
      }
      const events = collection.log(n);
      if (events.length > 0) {
        seed = path.join(scratch, "seed.jsonl");
        fs.writeFileSync(
          seed,
          events.map((event) => `${JSON.stringify(event)}\n`).join(""),
          "utf8",
        );
      }
    });
  }
  const served = yield* serveArmSource(
    version.directory,
    source,
    path.join(scratch, "page"),
    seed,
  );
  const bench = createBenchPage(served);
  yield* tryAsync(() => bench.claim());
  return bench;
});

const mergeMissing = (
  existing: ReadonlyArray<string>,
  added: ReadonlyArray<string>,
): Array<string> => [...new Set([...existing, ...added])];

export type BrowserRead = "count" | "cpu" | "paint";

/** Measure every round of page `name` at `sizes` (or once for an authored page) across `arms`. */
export const measurePage = Effect.fn("bench.measurePage")(function* (
  browser: Playwright.Browser,
  arms: Arms,
  name: string,
  sizes: ReadonlyArray<number>,
  inputs: ReadonlyArray<string>,
  reads: ReadonlySet<BrowserRead>,
  rounds: number,
  run: string,
  profile: boolean,
  authored: boolean,
): Effect.fn.Return<Array<BenchRecord>, CliError.UserError, VisitsServices> {
  const sized: Array<number | null> = Object.hasOwn(COLLECTIONS, name)
    ? [...sizes].sort((a, b) => a - b)
    : [null];
  const armNames: Array<ArmName> = arms.base ? ["base", "head"] : ["head"];
  const keys = sized.flatMap((n) => armNames.map((arm) => [n, arm] as const));
  const trafficByKey = new Map<string, Traffic>(
    keys.map(([n, arm]) => [sizeArmKey(n, arm), createTraffic()]),
  );
  const records: Array<BenchRecord> = [];
  const counted = reads.has("count") ? Math.max(rounds, COUNT_ROUNDS) : 0;
  const engine = browser.browserType().name();
  const largest = sized.at(-1)!;

  for (const [number, [n, arm]] of interleaved(Math.max(rounds, counted), keys)) {
    const record = createRecord(name, n, arm, number, engine);
    const sizeLabel = n === null ? "None" : String(n);
    const pageDir = path.join(run, `${name}-${arm}-${sizeLabel}`);
    const profiles = profile && number === 0 && n === largest ? pageDir : null;

    const built = <A>(
      pass: string,
      read: (bench: BenchPage) => Effect.Effect<A, CliError.UserError>,
    ) =>
      Effect.scoped(
        serving(
          name,
          n,
          arms,
          arm,
          path.join(pageDir, `${pass}-${number}`),
          authored,
        ).pipe(Effect.flatMap(read)),
      );

    const context: PassContext = { page: name, size: n, arm };
    if (reads.has("cpu") && number < rounds) {
      [record.elements, record.readings, record.missing] = yield* built(
        "cpu",
        (bench) => cpuPass(browser, bench, inputs, profiles, context),
      );
    }
    if (number < counted) {
      const [counts, functions, missing] = yield* built("count", (bench) =>
        countPass(browser, bench, inputs, context),
      );
      record.readings = { ...record.readings, ...counts };
      record.functions = functions;
      record.missing = mergeMissing(record.missing, missing);
    }
    if (reads.has("paint") && number < rounds) {
      const [windows, missing] = yield* built("paint", (bench) =>
        paintPass(
          browser,
          bench,
          trafficByKey.get(sizeArmKey(n, arm))!,
          inputs,
          profiles,
          context,
        ),
      );
      record.windows = windows;
      record.missing = mergeMissing(record.missing, missing);
    }

    records.push(record);
  }

  if (reads.has("paint")) {
    for (const [n, arm] of keys) {
      const seen = trafficByKey.get(sizeArmKey(n, arm))!;
      const own = records.filter((r) => r.size === n && r.arm === arm);
      seen.split(own.flatMap((r) => r.windows));
      for (const record of own) {
        record.alone = seen.leftAlone();
        const inputNames = [...new Set(record.windows.map((w) => w.input))];
        for (const inputName of inputNames) {
          const taken = record.windows.filter((w) => w.input === inputName);
          for (const measureName of [
            "painted",
            "answered",
            "shown",
            "requests",
          ] as const) {
            const values = taken
              .map((w) => w[measureName])
              .filter((v): v is number => typeof v === "number");
            if (values.length > 0) {
              record.readings[`${inputName} ${measureName}`] = median(values);
            }
          }
          const kb = median(taken.map((w) => w.bytes ?? 0)) / 1000;
          record.readings[`${inputName} KB`] = kb;
        }
      }
    }
  }

  return records;
});
