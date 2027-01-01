/**
 * Browser measurement passes (`cpuPass`, `countPass`, `paintPass`), each of which adds
 * its readings to a round's record, and the serving of each pass's page (`measurePage`)
 * for `leaf-dev bench`.
 */
import fs from "node:fs";
import path from "node:path";
import { median, sum } from "d3";
import { Effect } from "effect";
import type * as Playwright from "playwright-core";
import { errorMessage } from "../../../../server/platform/refusals.ts";
import { readStrippedTs } from "../../../../tests/e2e/harness/in-page.ts";
import { armEntries, type ArmName, type Arms } from "../../lib/arms.ts";
import { loadPage, openTab, WINDOWS } from "../../lib/browser.ts";
import { tryAsync, tryUser, userError } from "../../lib/cli.ts";
import { dataFile, namedSource } from "../../lib/page-fixtures.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import {
  armSource,
  type LongFrame,
  MAIN_THREAD_SCRIPT,
  mainThread,
  serveArmSource,
  type ServedPage,
  STARTUP_SCRIPT,
} from "../../lib/visits.ts";
import { startupProfile, startupReading } from "../../lib/website.ts";
import { type MainThreadClock, openMainThreadClock } from "./clock.ts";
import { openCounter } from "./counts.ts";
import {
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
  GECKO_MEASURE_PREFIX,
  profiledSpan,
  withPaintRecording,
} from "./profile.ts";
import {
  type BenchRecord,
  createRecord,
  interleaved,
  type PaintWindow,
} from "./report.ts";
import { createTraffic, epochMs, type Traffic } from "./traffic.ts";

// A half second in which the page's main thread spends under this is quiet; two in a
// row end the load (`cpuPass`), or QUIET_TRIES half seconds on a host too busy for two.
const QUIET_MS = 5;
const QUIET_TRIES = 20;

// How many rounds the count pass takes at least.
const COUNT_ROUNDS = 2;

const PAINTED_SCRIPT = path.join(REPO_ROOT, "dev", "in_page", "painted.ts");

/** The cold load's milestones, and its requests by presentation, from `startup.js`. */
const readLoad = async (page: Playwright.Page): Promise<Record<string, number>> => {
  const startup = startupProfile(await startupReading(page)) as Record<
    string,
    number | null
  >;
  // `startup.js` counts only `resource` entries; add the navigation document itself
  // and split request queueing (`requestStart`) from server wait.
  const nav = await page.evaluate(() => {
    const entry = performance.getEntriesByType("navigation")[0] as
      | PerformanceNavigationTiming
      | undefined;
    return {
      requestStart: entry?.requestStart ?? 0,
      encodedBodySize: entry?.encodedBodySize ?? 0,
    };
  });
  const out: Record<string, number> = {
    "load queue": nav.requestStart,
    "load ttfb": startup["htmlFirstByteMs"]! - nav.requestStart,
    "load upgraded": startup["upgradedMs"]!,
    "load presented": startup["presentedMs"]!,
    "load requests": 1 + startup["requestsAtPresentation"]!,
    "load KB": (nav.encodedBodySize + startup["bytesAtPresentation"]!) / 1000,
  };
  const fcp = startup["firstContentfulPaintMs"];
  if (fcp !== null && fcp !== undefined) out["load fcp"] = fcp;
  return out;
};

const eventPostsFn = () =>
  performance
    .getEntriesByType("resource")
    .filter((entry) => entry instanceof PerformanceResourceTiming)
    .filter((entry) => new URL(entry.name).pathname.endsWith("/api/event"))
    .map((entry) => ({
      ms: entry.responseStart - entry.requestStart,
      kb: entry.encodedBodySize / 1024,
    }));

/** Run `act` and return its value with the event posts the page made during it. */
const withPosts = async <T>(page: Playwright.Page, act: () => Promise<T>) => {
  const before = (await page.evaluate(eventPostsFn)).length;
  const value = await act();
  return [value, (await page.evaluate(eventPostsFn)).slice(before)] as const;
};

const waitQuiet = async (
  page: Playwright.Page,
  clock: MainThreadClock,
): Promise<number> => {
  const spent: Array<number> = [];
  while (
    spent.length < 2 ||
    (Math.max(spent.at(-2)!, spent.at(-1)!) >= QUIET_MS && spent.length < QUIET_TRIES)
  ) {
    const start = await clock.read();
    await page.waitForTimeout(500);
    spent.push((await clock.read()) - start);
  }
  return (spent.at(-2)! + spent.at(-1)!) / 1000;
};

/**
 * Make input `name` as often as its declaration says, summing what `read` measures
 * around each window of it into `readings`, per time it is made.
 */
const perInput = async (
  tab: Tab,
  name: string,
  readings: Record<string, number>,
  read: (act: () => Promise<void>, samples: number) => Promise<Record<string, number>>,
): Promise<void> => {
  const each = INPUTS[name]!;
  const { page } = tab;

  const one = async (goals: Goals): Promise<void> => {
    const facts = Object.values(goals);
    await Promise.all([
      facts.some(([fact]) => fact === "delivered") &&
        page.waitForResponse((r) => r.url().endsWith("/api/event")),
      each.act(tab),
    ]);
    for (const [fact, arg] of facts) {
      if (fact === "delivered") continue;
      await page
        .waitForFunction(([f, a]) => window.__leafBench.met(f, a), [fact, arg] as const)
        .catch((error: unknown) => {
          throw userError(
            `never met its goal ${fact} ${JSON.stringify(arg)}: ${errorMessage(error)}`,
            error,
          );
        });
    }
    await tab.quiet(each.after);
    tab.sample += 1;
  };

  tab.sample = 0;
  const [windows, samples] = each.each ? [each.count, 1] : [1, each.count];
  for (let i = 0; i < windows; i++) {
    const goals = (await each.ready(tab)) ?? {};
    const measured = await read(async () => {
      for (let j = 0; j < samples; j++) await one(goals);
      if (!each.each) await tab.quiet(600);
    }, samples);
    for (const [measure, value] of Object.entries(measured)) {
      const reading = `${name} ${measure}`;
      readings[reading] = (readings[reading] ?? 0) + value / each.count;
    }
    await each.leave(tab);
  }
};

export type BrowserRead = "count" | "cpu" | "paint";

/** Run `fn` for one input, tagging any failure with page, size, arm, pass, and input name. */
export const runBenchInput = async (
  record: Pick<BenchRecord, "page" | "size" | "arm">,
  pass: BrowserRead,
  input: string,
  fn: () => Promise<void>,
): Promise<void> => {
  try {
    await fn();
  } catch (error) {
    const size = record.size === null ? "authored" : `size ${record.size}`;
    throw userError(
      `${record.page} (${record.arm}, ${size}) ${pass} input ${input}: ${errorMessage(error)}`,
      error,
    );
  }
};

interface Pass {
  readonly browser: Playwright.Browser;
  readonly served: ServedPage;
  readonly inputs: ReadonlyArray<string>;
  readonly record: BenchRecord;
  /** Where to keep profiles of the pass, or `null` to take none. */
  readonly profiles: string | null;
}

/** Run `act` on a blank tab ready to load the pass's page. */
const onTab = (
  { browser, served }: Pass,
  act: (tab: Tab, clock: MainThreadClock) => Promise<void>,
) =>
  Effect.scoped(
    openTab(browser, WINDOWS.macbook).pipe(
      Effect.flatMap((page) =>
        tryAsync(async () => {
          page.setDefaultTimeout(DEADLINE_MS);
          await page.addInitScript(() =>
            performance.setResourceTimingBufferSize(100_000),
          );
          await page.addInitScript({ content: readStrippedTs(PAINTED_SCRIPT) });
          const clock = await openMainThreadClock(browser.browserType().name(), page);
          const tab = createTab(page, served, () => waitQuiet(page, clock));
          await tab.leaf(["page", "claim", served.directory]);
          await act(tab, clock);
        }),
      ),
    ),
  );

/** Measure each of the pass's inputs the page holds what it needs for. */
const eachInput = async (
  { inputs, record }: Pass,
  pass: BrowserRead,
  tab: Tab,
  measure: (name: string) => Promise<void>,
): Promise<void> => {
  for (const name of inputs) {
    await runBenchInput(record, pass, name, async () => {
      if (await holds(tab, name)) await measure(name);
      else if (!record.missing.includes(name)) record.missing.push(name);
    });
  }
};

const cpuPass = (pass: Pass) =>
  onTab(pass, async (tab, clock) => {
    const { page } = tab;
    const { readings } = pass.record;
    const isFirefox = pass.browser.browserType().name() === "firefox";
    const timed = async (
      name: string,
      samples: number | null,
      act: () => Promise<void>,
    ) => {
      const measure = async () => {
        const start = await clock.read();
        const began = performance.now();
        await act();
        const cpu = (await clock.read()) - start;
        return { cpu, elapsed: performance.now() - began };
      };
      if (pass.profiles === null) return measure();
      if (!isFirefox) return profiledSpan(page, pass.profiles, name, measure);
      if (samples === null) return measure();
      const label = JSON.stringify({
        page: pass.record.page,
        arm: pass.record.arm,
        size: pass.record.size,
        input: name,
        samples,
      });
      const startMark = `lf-bench-start:${label}`;
      await page.evaluate((m) => performance.mark(m), startMark);
      const result = await measure();
      await page.evaluate(
        ([prefix, m, s]) => {
          performance.measure(`${prefix}${m}`, s);
          performance.clearMarks(s);
        },
        [GECKO_MEASURE_PREFIX, label, startMark] as const,
      );
      return result;
    };

    if (isFirefox) await page.addInitScript({ path: STARTUP_SCRIPT });
    let idle = 0;
    const load = await timed("load", null, async () => {
      await loadPage(page, pass.served.address);
      idle = await tab.settled();
    });
    readings["load cpu"] = load.cpu;
    if (isFirefox) Object.assign(readings, await readLoad(page));
    await clock.confirm?.();
    readings["elements"] = await page.evaluate(
      () => document.querySelectorAll("*").length,
    );

    await eachInput(pass, "cpu", tab, async (name) => {
      const answers: Array<number> = [];
      await perInput(tab, name, readings, async (act, samples) => {
        const [{ cpu, elapsed }, posts] = await withPosts(page, () =>
          timed(name, samples, act),
        );
        answers.push(...posts.map(({ ms }) => ms));
        return { cpu: cpu - idle * elapsed };
      });
      if (answers.length > 0) readings[`${name} event`] = median(answers)!;
    });
  });

const countPass = (pass: Pass) =>
  onTab(pass, async (tab) => {
    const { page } = tab;
    const { readings, functions } = pass.record;
    const counted = await openCounter(page, new URL(pass.served.address).origin);

    const [loadCounts, loadFunctions] = await counted(async () => {
      await loadPage(page, pass.served.address);
      await tab.settled();
    });
    for (const [measure, value] of Object.entries(loadCounts)) {
      readings[`load ${measure}`] = value;
    }
    functions["load"] = loadFunctions;

    await eachInput(pass, "count", tab, async (name) => {
      const hottest: Record<string, number> = {};
      await perInput(tab, name, readings, async (act) => {
        const [[counts, runs], posts] = await withPosts(page, () =>
          counted(async () => {
            await act();
            await (INPUTS[name]!.agent ? told(page) : ended(page));
          }),
        );
        for (const [fn, n] of Object.entries(runs)) {
          hottest[fn] = (hottest[fn] ?? 0) + n / INPUTS[name]!.count;
        }
        return posts.length > 0
          ? { ...counts, "event KB": sum(posts, ({ kb }) => kb) }
          : counts;
      });
      functions[name] = hottest;
    });
  });

const measurePaint = async (
  tab: Tab,
  traffic: Traffic,
  name: string,
  profiles: string | null,
): Promise<PaintWindow> => {
  const { page } = tab;
  const goals = Object.entries((await INPUTS[name]!.ready(tab)) ?? {}).map(
    ([goal, [fact, arg]]) => ({ name: goal, fact, arg }),
  );
  await page.evaluate((armed) => window.__leafBench.arm(armed), goals);
  const run = async () => {
    const opened = epochMs();
    const start =
      (await INPUTS[name]!.act(tab)) ??
      (await until(page, () => window.__leafBench.input(), "no input seen"));
    const met = await until(
      page,
      () => {
        const armed = window.__leafBench.watch()?.goals;
        return armed?.every((goal) => goal.at !== null) && armed;
      },
      `${name} was never shown`,
    );
    return { opened, start, met: met.map((goal) => ({ ...goal, at: goal.at! })) };
  };
  const [{ opened, start, met }, recording] =
    profiles === null
      ? [await run(), null]
      : await withPaintRecording(page, profiles, name, run);
  await ended(page);
  const [trips, frames] = await page.evaluate(() => {
    const bench = window.__leafBench;
    const read = [bench.traffic(), bench.frames()] as const;
    bench.disarm();
    return read;
  });
  const answered = met
    .map(({ attempt }) => attempt && traffic.answered(attempt))
    .find((at) => typeof at === "number");
  return {
    input: name,
    start,
    opened,
    closed: epochMs(),
    ...Object.fromEntries(met.map((goal) => [goal.name, goal.at - start])),
    ...(answered === undefined ? {} : { answered: answered - start }),
    ...mainThread(
      (frames ?? []) as ReadonlyArray<LongFrame>,
      start,
      Math.max(...met.map(({ at }) => at)),
    ),
    ...trips,
    ...(recording === null ? {} : { profiled: attribute(recording, start, met) }),
  };
};

const paintPass = (pass: Pass, traffic: Traffic) =>
  onTab(pass, async (tab) => {
    const { page } = tab;
    await page.addInitScript({ path: MAIN_THREAD_SCRIPT });
    await page.addInitScript({ path: STARTUP_SCRIPT });
    const network = await page.context().newCDPSession(page);
    network.on("Network.requestWillBeSent", traffic.started);
    network.on("Network.loadingFinished", traffic.ended);
    network.on("Network.loadingFailed", traffic.ended);
    await network.send("Network.enable");
    await loadPage(page, pass.served.address);
    Object.assign(pass.record.readings, await readLoad(page));
    await ended(page);
    await traffic.alone();
    const inputs = pass.inputs.filter((name) => INPUTS[name]!.paints);
    await eachInput({ ...pass, inputs }, "paint", tab, async (name) => {
      const each = INPUTS[name]!;
      for (tab.sample = 0; tab.sample < each.count; tab.sample++) {
        pass.record.windows.push(await measurePaint(tab, traffic, name, pass.profiles));
        await each.leave(tab);
      }
    });
  });

/** Add each input's median paint times and traffic to the readings of its `record`. */
const readWindows = (record: BenchRecord): void => {
  for (const [input, taken] of Map.groupBy(record.windows, (w) => w.input)) {
    for (const measure of ["painted", "answered", "shown", "requests"] as const) {
      const value = median(taken, (w) => w[measure]);
      if (value !== undefined) record.readings[`${input} ${measure}`] = value;
    }
    record.readings[`${input} KB`] = median(taken, (w) => w.bytes)! / 1000;
  }
};

/** Build and serve page `name` (generated at `n`, or authored when `n === null`) from `arm`. */
const serving = Effect.fn("bench.serving")(function* (
  name: string,
  n: number | null,
  arms: Arms,
  arm: ArmName,
  scratch: string,
  authored: boolean,
  traceFile?: string | undefined,
) {
  const { directory } = arms[arm]!;
  const served = path.join(scratch, "page");
  if (n === null) {
    const source = yield* armSource(arms, arm, yield* namedSource(name), authored);
    return yield* serveArmSource(directory, source, served, undefined, { traceFile });
  }
  const collection = COLLECTIONS[name]!;
  const source = path.join(scratch, "source", "page.html");
  const seed = path.join(scratch, "seed.jsonl");
  yield* tryUser(() => {
    const versions = path.join(path.dirname(source), "versions");
    fs.mkdirSync(versions, { recursive: true });
    const earlier = collectionSources(collection, n);
    fs.writeFileSync(source, earlier.pop()!, "utf8");
    earlier.forEach((markup, i) => {
      fs.writeFileSync(path.join(versions, `page.v${i + 1}.html`), markup, "utf8");
    });
    collection.files?.(source, n, directory);
    fs.writeFileSync(dataFile(source), JSON.stringify(collection.data(n)), "utf8");
    fs.writeFileSync(
      seed,
      collection
        .log(n)
        .map((event) => `${JSON.stringify(event)}\n`)
        .join(""),
      "utf8",
    );
  });
  return yield* serveArmSource(directory, source, served, seed, { traceFile });
});

/** Measure every round of page `name` at `sizes` (or once for an authored page) across `arms`. */
export const measurePage = Effect.fn("bench.measurePage")(function* (
  browser: Playwright.Browser,
  arms: Arms,
  name: string,
  options: {
    readonly sizes: ReadonlyArray<number>;
    readonly inputs: ReadonlyArray<string>;
    readonly reads: ReadonlySet<string>;
    readonly rounds: number;
    readonly run: string;
    readonly profile: boolean;
    readonly trace?: boolean | undefined;
    readonly authored: boolean;
  },
) {
  const { inputs, reads, rounds } = options;
  const sizes = Object.hasOwn(COLLECTIONS, name)
    ? options.sizes.toSorted((a, b) => a - b)
    : [null];
  const keys = sizes.flatMap((size) =>
    armEntries(arms).map(([arm]) => ({
      size,
      arm,
      traffic: createTraffic(),
      records: [] as Array<BenchRecord>,
    })),
  );
  const counted = reads.has("count") ? Math.max(rounds, COUNT_ROUNDS) : 0;

  const order = interleaved(Math.max(rounds, counted), keys);
  for (const [round, { size, arm, traffic, records }] of order) {
    const record = createRecord(name, size, arm, round, browser.browserType().name());
    records.push(record);
    const pageDir = path.join(options.run, `${name}-${arm}-${size}`);
    const profiles =
      options.profile && round === 0 && size === sizes.at(-1) ? pageDir : null;
    const passes = {
      cpu: [rounds, cpuPass],
      count: [counted, countPass],
      paint: [rounds, (pass: Pass) => paintPass(pass, traffic)],
    } as const;
    for (const [read, [times, pass]] of Object.entries(passes)) {
      if (!reads.has(read) || round >= times) continue;
      const scratch = path.join(pageDir, `${read}-${round}`);
      const traceFile = options.trace
        ? path.join(pageDir, `${read}-${round}.server.trace.json`)
        : undefined;
      yield* Effect.scoped(
        serving(name, size, arms, arm, scratch, options.authored, traceFile).pipe(
          Effect.flatMap((served) =>
            pass({ browser, served, inputs, record, profiles }),
          ),
        ),
      );
    }
  }

  if (reads.has("paint")) {
    for (const { traffic, records } of keys) {
      traffic.split(records.flatMap((record) => record.windows));
      for (const record of records) {
        record.alone = traffic.leftAlone();
        readWindows(record);
      }
    }
  }
  return order.map(([round, { records }]) => records[round]!);
});
