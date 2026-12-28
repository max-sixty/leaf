/**
 * In-process Bun server microbenchmarks (`leaf-dev bench --read server`).
 *
 * Delegates page setup, microsecond `process.cpuUsage()` timing (`--cpu`), and
 * deterministic Bun basic-block counting (`--count`, via `node:inspector`'s
 * `Profiler.startPreciseCoverage`) to `dev/ts/bench-server.ts`, running this
 * checkout's live TypeScript `server/` modules under an isolated temporary
 * `XDG_STATE_HOME` / `XDG_CONFIG_HOME`.
 */
import fs from "node:fs";
import path from "node:path";
import { Console, Effect, FileSystem } from "effect";
import type { CliError } from "effect/cli";
import type { ChildProcessSpawner } from "effect/process";
import { armEnvironment } from "../../lib/arms.ts";
import { asUserError, tryUser, userError } from "../../lib/cli.ts";
import {
  boundFiles,
  DEFAULT_PACKAGES,
  fileBindings,
  isDir,
  PAGE_FILES_DIR,
  pageFiles,
} from "../../lib/page-fixtures.ts";
import { runProcess } from "../../lib/process.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import { KEPT } from "./counts.ts";
import { type Collection, COLLECTIONS, collectionSources } from "./pages.ts";
import {
  BUDGET_MS,
  COUNT_FLOORS,
  exponent,
  fitsGrowth,
  formatFunctions,
  formatUnfitted,
  functionFits,
  steepest,
  table,
} from "./report.ts";

// A server path takes a browser input's time on a page several times the size, so
// the server's pages reach further in the same time.
export const SERVER_SIZES = [128, 256, 512, 1024, 1600] as const;
export const SERVER_AXES = [
  "widgets",
  "boards",
  "cards",
  "options",
  "threads",
  "messages",
  "events",
  "revisions",
  "batch",
] as const;

// The page size a server path is held to its budget at.
export const REFERENCE = 512;
const SERVER_PATHS = [
  "state",
  "append",
  "delivery",
  "agent",
  "cold",
  "thread",
  "activate",
] as const;
// A click's paths: admitting its event and computing the reading the server answers with.
const CLICK = ["append", "state"] as const;
const SERVER_ROUNDS = 3;
const RUNNER = path.join(REPO_ROOT, "dev", "ts", "bench-server.ts");

export type ServerRow = Record<string, number> & {
  readonly n: number;
  readonly events: number;
};

const runTsMode = <T>(
  mode: "--cpu" | "--count",
  plan: Record<string, unknown>,
  env: Readonly<Record<string, string>>,
): Effect.Effect<T, CliError.UserError, ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function* () {
    const result = yield* runProcess(
      process.execPath,
      [
        "--no-install",
        "--no-env-file",
        "--config=/dev/null",
        `--tsconfig-override=${path.join(REPO_ROOT, "dev", "tsconfig.json")}`,
        RUNNER,
        mode,
      ],
      {
        cwd: REPO_ROOT,
        env,
        extendEnv: false,
        stdin: JSON.stringify(plan),
      },
    );
    if (result.exitCode !== 0) {
      return yield* userError(
        `bench-server ${mode} failed (exit ${result.exitCode}):\n${result.stderr || result.stdout}`,
      );
    }
    return yield* tryUser(() => JSON.parse(result.stdout) as T);
  });

/**
 * Build `collection`'s pages at `sizes`, measure each server path's least in-process
 * Bun CPU time over `rounds` interleaved rounds (in ms), and count basic blocks and
 * per-function hottest blocks in one pass.
 */
const measureServer = Effect.fn("bench.measureServer")(function* (
  collection: Collection,
  sizes: ReadonlyArray<number>,
  directory: string,
  rounds: number = SERVER_ROUNDS,
): Effect.fn.Return<
  readonly [
    rows: Array<ServerRow>,
    functions: Map<number, Record<string, Record<string, number>>>,
  ],
  CliError.UserError,
  ChildProcessSpawner.ChildProcessSpawner
> {
  const plan = yield* tryUser(() => {
    fs.mkdirSync(directory, { recursive: true });
    const packages = JSON.parse(
      fs.readFileSync(DEFAULT_PACKAGES, "utf8"),
    ) as Array<string>;
    const pages = sizes.map((n) => {
      const authored = path.join(directory, `${n}.html`);
      if (collection.files !== undefined) {
        collection.files(authored, n, REPO_ROOT);
      }
      const pageDir = pageFiles(authored);
      const editableDir = boundFiles(authored);
      return {
        size: n,
        sources: collectionSources(collection, n),
        pageDir: isDir(pageDir) ? pageDir : null,
        editableDir: isDir(editableDir) ? editableDir : null,
        bindings: isDir(editableDir) ? fileBindings(authored) : {},
        data: collection.data(n),
        commands: collection.log(n),
      };
    });
    return {
      directory,
      packages,
      pageFilesDir: PAGE_FILES_DIR,
      rounds,
      keptFloor: KEPT,
      pages,
    };
  });

  const env = armEnvironment({
    XDG_STATE_HOME: path.join(directory, "state"),
    XDG_CONFIG_HOME: path.join(directory, "config"),
  });
  const rows = yield* runTsMode<Array<ServerRow>>("--cpu", plan, env);
  const counted = yield* runTsMode<{
    readonly blocks: Readonly<Record<string, Readonly<Record<string, number>>>>;
    readonly functions: Readonly<
      Record<string, Record<string, Record<string, number>>>
    >;
  }>("--count", plan, env);
  for (const row of rows) {
    const blocks = counted.blocks[String(row.n)];
    if (blocks === undefined) {
      return yield* userError(`bench-server --count omitted blocks for size ${row.n}`);
    }
    Object.assign(row, blocks);
  }
  const functions = new Map<number, Record<string, Record<string, number>>>(
    Object.entries(counted.functions).map(([n, perPath]) => [Number(n), perPath]),
  );
  return [rows, functions] as const;
});

/** Why a click's paths together take more than `BUDGET_MS` at `REFERENCE`, or `null`. */
export const overBudget = (rows: ReadonlyArray<ServerRow>): string | null => {
  const at = rows.find((row) => row.n === REFERENCE);
  if (at === undefined || !CLICK.every((p) => Object.hasOwn(at, p))) return null;
  const total = CLICK.reduce((sum, p) => sum + at[p]!, 0);
  if (total <= BUDGET_MS) return null;
  return `${CLICK.join(" + ")} take ${total.toFixed(0)} ms at ${REFERENCE}, over ${BUDGET_MS} ms`;
};

/** Format one server page's report lines (pure). */
export const formatServerPage = (
  name: string,
  rows: ReadonlyArray<ServerRow>,
  functions: ReadonlyMap<
    number,
    Readonly<Record<string, Readonly<Record<string, number>>>>
  >,
): Array<string> => {
  const first = rows[0]!;
  const paths = SERVER_PATHS.filter((p) => Object.hasOwn(first, p));
  const blockReadings = paths.map((p) => `${p} blocks`);
  const readings = new Set<string>([...paths, ...blockReadings]);
  const sized = rows.map((r) => r.n);
  const slopes: Record<string, number | null> = {};
  for (const reading of blockReadings) {
    slopes[reading] = exponent(
      sized,
      rows.map((r) => r[reading]!),
      COUNT_FLOORS["blocks"]!,
      { script: true },
    );
  }
  const fitted = functionFits(functions, sized, { script: true });
  const columns = rows.map((row) => [String(row.n), row] as const);
  const order = ["events", ...paths.flatMap((p) => [p, `${p} blocks`])];
  const exponents = fitsGrowth(sized)
    ? [
        {
          head: "growth",
          slopes,
          steeper: steepest(slopes, fitted, "blocks"),
          read: readings,
        },
      ]
    : [];
  const lines = [table(name, columns, order, exponents)];
  const unfitted = formatUnfitted(sized);
  if (unfitted !== null) lines.push(unfitted);
  lines.push(...formatFunctions("", fitted, "blocks", readings));
  const why = overBudget(rows);
  if (why !== null) lines.push(`  click: ${why}`);
  lines.push("");
  return lines;
};

/** Time and count each Bun server path on each generated page in-process and print each table. */
export const benchServer = Effect.fn("bench.benchServer")(function* (
  pages: ReadonlyArray<string>,
  sizes: ReadonlyArray<number>,
  rounds: number | undefined,
): Effect.fn.Return<
  Record<string, Array<ServerRow>>,
  CliError.UserError,
  FileSystem.FileSystem | ChildProcessSpawner.ChildProcessSpawner
> {
  const effectiveRounds = rounds ?? SERVER_ROUNDS;
  yield* Console.log(
    `Bun server paths of this checkout, least CPU of ${effectiveRounds} rounds\n`,
  );
  const results: Record<string, Array<ServerRow>> = {};
  const fileSystem = yield* FileSystem.FileSystem;
  yield* Effect.scoped(
    Effect.gen(function* () {
      const root = yield* fileSystem
        .makeTempDirectoryScoped({ prefix: "leaf-bench-server-" })
        .pipe(Effect.mapError(asUserError));
      for (const name of pages) {
        const [rows, functions] = yield* measureServer(
          COLLECTIONS[name]!,
          sizes,
          path.join(root, name),
          effectiveRounds,
        );
        results[name] = rows;
        for (const line of formatServerPage(name, rows, functions)) {
          yield* Console.log(line);
        }
      }
    }),
  );
  return results;
});
