/**
 * Measure what a Leaf page costs to load and to answer each input a user or agent
 * makes, in a browser or on the server, on this working tree and on a base.
 *
 *     dev/leaf-dev bench [PAGE ...] [--sizes 32,64,128,256] [--input NAME ...]
 *         [--read count|cpu|paint|server ...] [--rounds N] [--base [REF]] [--authored]
 *         [--browser firefox] [--profile] [--trace]
 *
 * Each PAGE names a page `COLLECTIONS` generates, which holds `n` of one collection and
 * a fixed amount of the rest, or an authored example or the corpus (`namedSource`).
 * A generated page is measured at each of `--sizes`. Root `AGENTS.md`, "Responsiveness",
 * sets the rule the sizes check: loading grows no faster than `n log n`, and an input's
 * cost should hardly grow at all.
 * With no PAGE, the browser reads `AXES` and the server `SERVER_AXES`.
 *
 * `--read` chooses what is read, by default `count`, `cpu` and `paint`, and in Firefox
 * `cpu`. With `--base` and no `--profile`, the default is `count` alone.
 *
 * - `count`: V8 executed blocks, Blink styled elements, style/layout passes, dirty boxes,
 *   and each function's hottest block (`_bench/counts.ts`).
 * - `cpu`: main-thread CPU for load and each input less idle CPU (`_bench/passes.ts`).
 * - `paint`: cold load milestones from `startup.js` (`load queue`, `ttfb`, `fcp`,
 *   `upgraded`, `presented`, `requests`, and `KB`), time from input (or agent file
 *   write) to first painted frame (`painted`), POST response (`answered`), server reading
 *   presented (`shown`), plus request counts and bytes (`_bench/traffic.ts`).
 * - `server`: in-process Bun `server/` microbenchmarks (`dev/ts/bench-server.ts`) for
 *   `state`, `listing`, `append`, `draft`, `delivery`, `agent`, `cold`, `thread`,
 *   `activate`, and `neighbors`.
 *
 * With three sizes or more, each count carries a fitted growth exponent `n^k`, with
 * `(> n^limit)` appended when `k` exceeds its limit: `GROWING` (`n^0.5`) for counts
 * held to what the input changes and the window shows (browser-local inputs, requests,
 * bytes, and style/layout passes in every span), and `SUPERLINEAR` (`n^1.5`) for load,
 * server, agent, POST-answering, and `whole` inputs whose work may grow linearly with
 * page size. Where a span's steepest function grows faster than the span's own `blocks`,
 * the cell prints both (`n^0.48, n^2.25 (> n^1.5)`), checks the function against the
 * limit, and lists functions over limit by runs per size. Flags are for a reader to
 * weigh; nothing passes or fails on them.
 *
 * Rounds are interleaved across sizes and arms, and tables report each reading's lowest
 * (`count` takes at least `COUNT_ROUNDS = 2`), since host load only adds time and timing
 * jitter only adds work. Every run persists its readings and `.lowest[]` into
 * `.tmp/bench/<run>/results.json`.
 *
 * CPU time spreads less than elapsed time on a loaded host; `event`, `painted`,
 * `answered` and `shown` are elapsed times stretched by a busy host or efficiency cores
 * (such as `taskpolicy -c utility`). `--profile` records V8 CPU profiles and Chrome
 * traces at the largest size in round 0, and `--trace` writes server Effect spans as
 * Chrome Trace Event JSON (which opens in Perfetto) in the run directory; both slow the
 * measured paths, so read proportions and spans from profiled/traced runs and durations
 * from unprofiled, untraced runs.
 *
 * `--browser firefox` measures Playwright's Firefox (CPU plus cold-load milestones from
 * `startup.js`: `queue`, `ttfb`, `fcp`, `upgraded`, `presented`, `requests`, and `KB`,
 * with no growth column). `--browser firefox --profile` records a Gecko shutdown profile
 * (`gecko.json` in the run directory) and prints each input window's main-thread CPU
 * split by owner and top inclusive Leaf frames.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Console, Effect, FileSystem, Option } from "effect";
import { Argument, type CliError, Command, Flag } from "effect/cli";
import {
  armCommit,
  armEntries,
  authoredFlag,
  chooseArms,
  describeArms,
  optionalBaseFlag,
} from "../lib/arms.ts";
import { launchEngine, launchHeadlessShell, visitEngineFlag } from "../lib/browser.ts";
import { asUserError, evidenceDirectory, tryUser, userError } from "../lib/cli.ts";
import { namedSource } from "../lib/page-fixtures.ts";
import { REPO_ROOT } from "../lib/repo.ts";
import { VisitsLayer } from "../lib/visits.ts";
import { INPUTS } from "./_bench/inputs.ts";
import { AXES, COLLECTIONS } from "./_bench/pages.ts";
import { measurePage } from "./_bench/passes.ts";
import {
  formatGeckoProfile,
  type GeckoProfile,
  readGeckoProfile,
} from "./_bench/profile.ts";
import { type BenchRecord, formatReport, lowestBySizeArm } from "./_bench/report.ts";
import {
  benchServer,
  SERVER_AXES,
  SERVER_SIZES,
  type ServerRow,
} from "./_bench/server.ts";

const OUT = path.join(REPO_ROOT, ".tmp", "bench");
const SIZES = [32, 64, 128, 256] as const;

const READ_KINDS = ["count", "cpu", "paint", "server"] as const;
type ReadKind = (typeof READ_KINDS)[number];
const INPUT_NAMES = Object.keys(INPUTS) as [string, ...Array<string>];

const loadAverage = (): string =>
  os
    .loadavg()
    .map((value) => value.toFixed(1))
    .join(" ");

export const parseSizes = (
  raw: string,
): Effect.Effect<Array<number>, CliError.UserError> => {
  const parts = raw.split(",").map((part) => part.trim());
  return parts.every((part) => /^[1-9]\d*$/.test(part))
    ? Effect.succeed(parts.map(Number))
    : userError(
        `--sizes: expected positive comma-separated integers, got ${JSON.stringify(raw)}`,
      );
};

/** Validate bench CLI option combinations and resolve effective reads and input order. */
export const resolveBenchPlan = (options: {
  readonly reads: ReadonlyArray<ReadKind>;
  readonly chosenInputs: ReadonlyArray<string>;
  readonly engine: string;
  readonly base: string | undefined;
  readonly profile: boolean;
  readonly namedPages: ReadonlyArray<string>;
  readonly rounds: number | undefined;
}) =>
  Effect.gen(function* () {
    if (options.rounds !== undefined && options.rounds < 1) {
      return yield* userError("--rounds must be at least 1");
    }
    const defaults: ReadonlyArray<ReadKind> =
      options.engine !== "chromium"
        ? ["cpu"]
        : options.base !== undefined && !options.profile
          ? ["count"]
          : ["count", "cpu", "paint"];
    const reads = new Set(options.reads.length > 0 ? options.reads : defaults);
    if (options.engine !== "chromium" && options.engine !== "firefox") {
      return yield* userError(
        "--browser: this reads Chromium's and Firefox's CPU only",
      );
    }
    if (options.engine === "firefox" && (reads.has("count") || reads.has("paint"))) {
      return yield* userError(
        "--browser firefox reads only cpu: the count and paint passes read " +
          "Chrome's DevTools protocol",
      );
    }
    if (
      reads.has("server") &&
      (options.base !== undefined || options.namedPages.length > 0)
    ) {
      return yield* userError(
        "--read server measures this checkout's generated pages only",
      );
    }
    const inputs = INPUT_NAMES.filter(
      (name) =>
        options.chosenInputs.length === 0 || options.chosenInputs.includes(name),
    );
    const paints = (name: string) => INPUTS[name]!.paints;
    if (reads.has("paint") && !inputs.some(paints)) {
      if (options.reads.length > 0) {
        return yield* userError(
          "--read paint: none of the inputs paints a result; those that do are " +
            INPUT_NAMES.filter(paints).join(", "),
        );
      }
      reads.delete("paint");
    }
    return { reads, inputs };
  });

/** Build the `.lowest[]` and serialized `.records[]` entries added to `results.json` for one page. */
export const serializePageResults = (
  page: string,
  engine: string,
  records: ReadonlyArray<BenchRecord>,
) => ({
  lowest: lowestBySizeArm(records).map((lowest) => ({ page, engine, ...lowest })),
  records: records.map((r) => ({
    ...r,
    windows: r.windows.map(({ profiled: _profiled, ...rest }) => rest),
  })),
});

type PageResults = ReturnType<typeof serializePageResults>;

export default Command.make(
  "bench",
  {
    pages: Argument.String("pages").pipe(
      Argument.variadic(),
      Argument.withDescription(
        "Generated page names or authored example names (default: AXES or SERVER_AXES).",
      ),
    ),
    sizes: Flag.String("sizes").pipe(
      Flag.optional,
      Flag.withMetavar("N,N,..."),
      Flag.withDescription(
        `Comma-separated sizes of a generated page [default: ${SIZES.join(",")}, or for the server ${SERVER_SIZES.join(",")}].`,
      ),
    ),
    chosenInputs: Flag.Literals("input", INPUT_NAMES).pipe(
      Flag.atLeast(0),
      Flag.withDescription(
        "Make only this input; repeat for more [default: every input].",
      ),
    ),
    reads: Flag.Literals("read", READ_KINDS).pipe(
      Flag.atLeast(0),
      Flag.withDescription(
        "Read only this; repeat for more [default: count, cpu and paint; with --base and no --profile, count; in Firefox, cpu].",
      ),
    ),
    rounds: Flag.Int("rounds").pipe(
      Flag.optional,
      Flag.withDescription(
        "Measure every page this many times, interleaved, and report each reading's lowest [default: 1, or for the server 3; the count pass takes at least 2].",
      ),
    ),
    engine: visitEngineFlag,
    base: optionalBaseFlag,
    authored: authoredFlag,
    profile: Flag.Boolean("profile").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Profile each reading's spans."),
    ),
    trace: Flag.Boolean("trace").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "Record server Effect spans as Chrome Trace Event JSON in the run directory.",
      ),
    ),
  },
  Effect.fn(function* (args) {
    const baseOpt = Option.getOrUndefined(args.base);
    if (baseOpt) yield* armCommit(baseOpt);
    const namedPages = args.pages.filter((name) => !Object.hasOwn(COLLECTIONS, name));
    for (const name of namedPages) {
      yield* namedSource(name).pipe(
        Effect.mapError((err) =>
          userError(
            `${err.userMessage}; or a generated page: ${Object.keys(COLLECTIONS).join(", ")}`,
            err,
          ),
        ),
      );
    }

    const roundsOpt = Option.getOrUndefined(args.rounds);
    const plan = yield* resolveBenchPlan({
      reads: args.reads,
      chosenInputs: args.chosenInputs,
      engine: args.engine,
      base: baseOpt,
      profile: args.profile,
      namedPages,
      rounds: roundsOpt,
    });

    const sizes = Option.isSome(args.sizes)
      ? yield* parseSizes(args.sizes.value)
      : undefined;
    const readsServer = plan.reads.has("server");
    const readsBrowser = plan.reads.size > (readsServer ? 1 : 0);

    const run = yield* evidenceDirectory(OUT);
    const results: PageResults & { server?: Record<string, Array<ServerRow>> } = {
      lowest: [],
      records: [],
    };
    const writeResults = () =>
      tryUser(() =>
        fs.writeFileSync(
          path.join(run, "results.json"),
          JSON.stringify(results, null, 1),
          "utf8",
        ),
      );

    if (readsBrowser) {
      const fileSystem = yield* FileSystem.FileSystem;
      const geckoPath =
        args.engine === "firefox" && args.profile
          ? path.join(run, "gecko.json")
          : undefined;
      yield* Effect.scoped(
        Effect.gen(function* () {
          const built = yield* fileSystem
            .makeTempDirectoryScoped({ directory: run, prefix: "arms-" })
            .pipe(Effect.mapError(asUserError));
          const browser =
            args.engine === "chromium"
              ? yield* launchHeadlessShell()
              : yield* launchEngine(
                  "firefox",
                  geckoPath !== undefined
                    ? {
                        env: {
                          MOZ_PROFILER_STARTUP: "1",
                          MOZ_PROFILER_SHUTDOWN: geckoPath,
                          MOZ_PROFILER_STARTUP_FEATURES: "js",
                          MOZ_PROFILER_STARTUP_FILTERS: "GeckoMain,StyleThread",
                          MOZ_PROFILER_STARTUP_ENTRIES: "134217728",
                        },
                      }
                    : {},
                );
          const arms = yield* chooseArms(baseOpt, built);
          const armCommits = Object.fromEntries(
            armEntries(arms).map(([arm, { commit }]) => [arm, commit]),
          );
          yield* Console.log(
            `${describeArms(armCommits)}, load average ${loadAverage()}\n`,
          );
          const selectedPages = args.pages.length > 0 ? args.pages : AXES;
          for (const name of selectedPages) {
            const records = yield* measurePage(browser, arms, name, {
              ...plan,
              sizes: sizes ?? SIZES,
              rounds: roundsOpt ?? 1,
              run,
              profile: args.profile,
              trace: args.trace,
              authored: args.authored,
            });
            for (const line of formatReport(records)) yield* Console.log(line);
            const serialized = serializePageResults(name, args.engine, records);
            results.lowest.push(...serialized.lowest);
            results.records.push(...serialized.records);
            yield* writeResults();
          }
        }),
      ).pipe(Effect.provide(VisitsLayer));
      if (geckoPath !== undefined && fs.existsSync(geckoPath)) {
        const lines = yield* tryUser(() => {
          const raw = JSON.parse(fs.readFileSync(geckoPath, "utf8")) as GeckoProfile;
          return formatGeckoProfile(readGeckoProfile(raw));
        });
        for (const line of lines) yield* Console.log(line);
      }
    }

    if (readsServer) {
      const serverSizes = (sizes ?? SERVER_SIZES).toSorted((a, b) => a - b);
      const selectedPages = args.pages.length > 0 ? args.pages : SERVER_AXES;
      results.server = yield* benchServer(
        selectedPages,
        serverSizes,
        roundsOpt,
        args.trace ? run : undefined,
      );
      yield* writeResults();
    }

    yield* Console.log(
      `load average ${loadAverage()} after; results in ${path.relative(REPO_ROOT, run)}`,
    );
  }),
).pipe(
  Command.withDescription(
    `Measure what a page costs to load and to answer each input.

A page's table prints once every size and arm of it is read. With no PAGE, the browser reads the AXES pages and the server the SERVER_AXES pages, which the daily bench job does over several hours. At the default sizes, one page beside a base can take half an hour or more, most of it at the largest size. To check one change, name the pages it touches and pass three smaller sizes, the fewest an exponent is fitted from, such as --sizes 16,32,64.`,
  ),
);
