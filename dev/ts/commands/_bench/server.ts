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
import { TRACE_FILE_ENV } from "../../../../server/serving/tracer.ts";
import type { BenchPlan } from "../../lib/bench-server.ts";
import { armEnvironment } from "../../lib/arms.ts";
import { asUserError, tryUser } from "../../lib/cli.ts";
import {
  boundFiles,
  DEFAULT_PACKAGES,
  fileBindings,
  isDir,
  PAGE_FILES_DIR,
  pageFiles,
} from "../../lib/page-fixtures.ts";
import { ISOLATED_BUN_FLAGS, runChecked } from "../../lib/process.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import { KEPT } from "./counts.ts";
import { COLLECTIONS, collectionSources } from "./pages.ts";
import { BUDGET_MS, formatTable, type SpanFunctions } from "./report.ts";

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
  "neighbors",
] as const;

// The page size a server path is held to its budget at.
export const REFERENCE = 512;
const SERVER_PATHS = [
  "state",
  "listing",
  "append",
  "draft",
  "delivery",
  "agent",
  "cold",
  "thread",
  "activate",
  "neighbors",
  "document",
] as const;
// A click's paths: admitting its event and computing the reading the server answers with.
const CLICK = ["append", "state"] as const;
const RUNNER = path.join(REPO_ROOT, "dev", "ts", "bench-server.ts");

export type ServerRow = Record<string, number> & {
  readonly n: number;
  readonly events: number;
};

const runTsMode = <T>(
  mode: "--cpu" | "--count",
  plan: BenchPlan,
  traceFile?: string | undefined,
) =>
  runChecked(
    process.execPath,
    [
      ...ISOLATED_BUN_FLAGS,
      `--tsconfig-override=${path.join(REPO_ROOT, "dev", "tsconfig.json")}`,
      RUNNER,
      mode,
    ],
    {
      cwd: REPO_ROOT,
      env: armEnvironment({
        XDG_STATE_HOME: path.join(plan.directory, "state"),
        XDG_CONFIG_HOME: path.join(plan.directory, "config"),
        [TRACE_FILE_ENV]: traceFile,
      }),
      extendEnv: false,
      stdin: JSON.stringify(plan),
      label: `bench-server ${mode}`,
    },
  ).pipe(Effect.flatMap((stdout) => tryUser(() => JSON.parse(stdout) as T)));

/** Page `name` at `sizes`, with its files written into `directory`. */
const benchPlan = (
  name: string,
  sizes: ReadonlyArray<number>,
  directory: string,
  rounds: number,
): BenchPlan => {
  const collection = COLLECTIONS[name]!;
  fs.mkdirSync(directory, { recursive: true });
  return {
    directory,
    packages: JSON.parse(fs.readFileSync(DEFAULT_PACKAGES, "utf8")) as Array<string>,
    pageFilesDir: PAGE_FILES_DIR,
    rounds,
    keptFloor: KEPT,
    pages: sizes.map((size) => {
      const authored = path.join(directory, `${size}.html`);
      collection.files?.(authored, size, REPO_ROOT);
      const pageDir = pageFiles(authored);
      const editableDir = boundFiles(authored);
      return {
        size,
        sources: collectionSources(collection, size),
        pageDir: isDir(pageDir) ? pageDir : null,
        editableDir: isDir(editableDir) ? editableDir : null,
        bindings: isDir(editableDir) ? fileBindings(authored) : {},
        data: collection.data(size),
        commands: collection.log(size),
        ...(name === "neighbors" ? { listings: size } : {}),
      };
    }),
  };
};

/** Why a click's paths together take more than `BUDGET_MS` at `REFERENCE`, or `null`. */
export const overBudget = (rows: ReadonlyArray<ServerRow>): string | null => {
  const at = rows.find((row) => row.n === REFERENCE);
  if (at === undefined) return null;
  const total = CLICK.reduce((sum, p) => sum + at[p]!, 0);
  // A page whose log leaves nothing to append has no such path, and no total.
  if (!(total > BUDGET_MS)) return null;
  return `${CLICK.join(" + ")} take ${total.toFixed(0)} ms at ${REFERENCE}, over ${BUDGET_MS} ms`;
};

/** Format one server page's report lines, `functions` holding each row's (pure). */
export const formatServerPage = (
  name: string,
  rows: ReadonlyArray<ServerRow>,
  functions: ReadonlyArray<SpanFunctions>,
): Array<string> => {
  const paths = SERVER_PATHS.filter((p) => Object.hasOwn(rows[0]!, p));
  const why = overBudget(rows);
  return [
    ...formatTable(
      name,
      rows.map((row) => row.n),
      [
        "events",
        ...paths.flatMap((p) => [p, `${p} blocks`]),
        ...(Object.hasOwn(rows[0]!, "document KB") ? ["document KB"] : []),
      ],
      [{ name: "", readings: rows, functions }],
    ),
    ...(why === null ? [] : [`  click: ${why}`]),
    "",
  ];
};

/**
 * Print each page's table of each server path's least in-process Bun CPU time over
 * `rounds` interleaved rounds (in ms), and of the blocks one counting pass of it runs.
 */
export const benchServer = Effect.fn("bench.benchServer")(function* (
  pages: ReadonlyArray<string>,
  sizes: ReadonlyArray<number>,
  rounds = 3,
  traceDir?: string | undefined,
) {
  yield* Console.log(
    `Bun server paths of this checkout, least CPU of ${rounds} rounds\n`,
  );
  const results: Record<string, Array<ServerRow>> = {};
  const fileSystem = yield* FileSystem.FileSystem;
  yield* Effect.scoped(
    Effect.gen(function* () {
      const root = yield* fileSystem
        .makeTempDirectoryScoped({ prefix: "leaf-bench-server-" })
        .pipe(Effect.mapError(asUserError));
      for (const name of pages) {
        const plan = yield* tryUser(() =>
          benchPlan(name, sizes, path.join(root, name), rounds),
        );
        const traceFile =
          traceDir !== undefined
            ? path.join(traceDir, `${name}-server.trace.json`)
            : undefined;
        const timed = yield* runTsMode<Array<ServerRow>>("--cpu", plan, traceFile);
        const counted = yield* runTsMode<{
          readonly blocks: Readonly<Record<string, Readonly<Record<string, number>>>>;
          readonly functions: Readonly<Record<string, SpanFunctions>>;
        }>("--count", plan);
        const rows = timed.map((row) => ({ ...row, ...counted.blocks[row.n] }));
        results[name] = rows;
        const functions = rows.map((row) => counted.functions[row.n]!);
        for (const line of formatServerPage(name, rows, functions)) {
          yield* Console.log(line);
        }
      }
    }),
  );
  return results;
});
