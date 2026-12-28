/**
 * Run Playwright tests as concurrent copies so a failure that needs a loaded machine
 * shows.
 *
 *   dev/leaf-dev suite flake tests/e2e/browser/aim/aiming.spec.ts
 *
 * Runs `.spec.ts[:LINE]` selections once with Playwright's `--repeat-each`, `--workers`
 * copies at a time (in macOS's background band `taskpolicy -b` outside CI, with optional
 * `--load` busy loops beside them). Dispatches to CI's macOS runner via `ci`'s `flake`
 * input:
 *
 *   gh workflow run ci --ref BRANCH -f flake="--workers 3 --project webkit-main SPEC:LINE"
 */
import fs from "node:fs";
import path from "node:path";
import { Console, Effect, Option } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { ChildProcess } from "effect/process";
import { evidenceDirectory, userError } from "../../lib/cli.ts";
import { runInherited } from "../../lib/process.ts";
import { REPO_ROOT } from "../../lib/repo.ts";

// On a shared Mac, run copies and load loops in the background band so other work
// isn't starved; a CI runner has no other users, so it runs at normal priority to
// match the nightly suite's conditions on `test-macos`.
const BACKGROUND: ReadonlyArray<string> =
  process.platform === "darwin" && !("CI" in process.env) ? ["taskpolicy", "-b"] : [];

// Spins only while this command is still its parent, so even a SIGKILL ends the loop.
const SPIN = "const p = Number(process.argv.at(-1)); while (process.ppid === p) {}";

type ResultKind = "passed" | "failed" | "skipped" | "not run";
interface Outcome {
  readonly result: ResultKind;
  readonly message: string;
}

const LINES = 12;
const RESULTS: ReadonlyArray<ResultKind> = ["passed", "failed", "skipped", "not run"];
const SPEC = /\.spec\.ts(:\d+)?$/;
const ANSI = /\u001b\[[0-9;]*m/g;

/** Relative path under `root`, or `target` unchanged when outside `root`. */
const relativeTo = (root: string, target: string): string => {
  const rel = path.relative(root, target);
  return rel.startsWith("..") ? target : rel;
};

/** Run a command with stdout and stderr combined into `outPath`, returning its status.
 * It stays in this process group so Ctrl-C reaches Playwright, which closes its
 * browsers and writes its results. */
const spawnToFile = (
  [command, ...args]: ReadonlyArray<string>,
  cwd: string,
  outPath: string,
  env: Record<string, string | undefined> = {},
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const fd = yield* Effect.acquireRelease(
        Effect.sync(() => fs.openSync(outPath, "w")),
        (opened) => Effect.sync(() => fs.closeSync(opened)),
      );
      return yield* runInherited(command!, args, {
        cwd,
        env: { FORCE_COLOR: undefined, ...env },
        extendEnv: true,
        stdin: "ignore",
        outputFd: fd,
      }).pipe(
        Effect.as(0),
        Effect.catchTag("ExitStatusError", ({ exitCode }) => Effect.succeed(exitCode)),
      );
    }),
  );

type PwError = {
  readonly message?: string;
  readonly location?: { readonly file: string; readonly line: number };
};
type PwTest = {
  readonly projectName: string;
  readonly status: string;
  readonly expectedStatus: string;
  readonly results: ReadonlyArray<{
    readonly status: string;
    readonly error?: PwError;
  }>;
};
type PwSuite = {
  readonly title: string;
  readonly line?: number;
  readonly specs?: ReadonlyArray<{
    readonly file: string;
    readonly line: number;
    readonly title: string;
    readonly tests: ReadonlyArray<PwTest>;
  }>;
  readonly suites?: ReadonlyArray<PwSuite>;
};
type PwReport = {
  readonly config?: { readonly rootDir: string };
  readonly suites?: ReadonlyArray<PwSuite>;
  readonly errors?: ReadonlyArray<{ readonly message?: string }>;
};

export interface FlakeOptions {
  readonly copies: number;
  readonly workers: number;
  readonly load: number;
  readonly throttle?: number | undefined;
  readonly projects: ReadonlyArray<string>;
}

export const runFlake = Effect.fn(function* (
  selection: ReadonlyArray<string>,
  options: FlakeOptions,
  root: string = REPO_ROOT,
) {
  const other = selection.find((s) => !SPEC.test(s));
  if (other !== undefined)
    return yield* userError(
      `${other} is not a Playwright spec file (\`.spec.ts\`, with an optional :LINE).`,
    );
  const outDir = yield* evidenceDirectory(path.join(root, ".tmp", "flake"));
  const [spin, ...args] = [...BACKGROUND, process.execPath, "-e", SPIN];
  for (let i = 0; i < options.load; i++)
    yield* ChildProcess.make(spin!, [...args, String(process.pid)], {
      detached: false,
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    }).pipe(Effect.mapError((cause) => userError(String(cause), cause)));
  const [items, results] = yield* playwrightCopies(root, selection, options, outDir);
  return yield* reportFlake(root, items, results, outDir);
}, Effect.scoped);

const playwrightOutcome = (root: string, test: PwTest): Outcome => {
  if (test.results.length === 0)
    return { result: "not run", message: "Playwright did not run it" };
  if (test.status === "skipped") return { result: "skipped", message: "" };
  if (test.status === "expected") return { result: "passed", message: "" };
  const last = test.results.at(-1)!;
  const err = last.error ?? {};
  let text = (err.message || last.status).replace(ANSI, "");
  if (last.status === "passed")
    text = `passed, but expected to be ${test.expectedStatus}`;
  if (err.location)
    text = `${relativeTo(root, err.location.file)}:${err.location.line}: ${text}`;
  return { result: "failed", message: text };
};

const playwrightCopies = Effect.fn(function* (
  root: string,
  selection: ReadonlyArray<string>,
  options: FlakeOptions,
  outDir: string,
) {
  const reportFile = path.join(outDir, "report.json");
  const logFile = path.join(outDir, "playwright.log");
  const command = [
    ...BACKGROUND,
    "node",
    path.join(root, "node_modules/playwright/cli.js"),
    "test",
    `--config=${path.join(root, ".config/playwright.config.ts")}`,
    `--repeat-each=${options.copies}`,
    `--workers=${options.workers}`,
    "--retries=0",
    "--reporter=json",
    `--output=${path.join(outDir, "results")}`,
    ...options.projects.map((p) => `--project=${p}`),
    ...selection,
  ];
  const status = yield* spawnToFile(command, root, logFile, {
    PLAYWRIGHT_JSON_OUTPUT_FILE: reportFile,
    ...(options.throttle && { LEAF_CPU_THROTTLE: String(options.throttle) }),
  });
  const data: PwReport = fs.existsSync(reportFile)
    ? JSON.parse(fs.readFileSync(reportFile, "utf8"))
    : {};
  const rootDir = data.config?.rootDir ?? root;
  const runs = new Map<string, Array<Outcome>>();
  const named = new Set<string>();

  const walk = (
    suite: PwSuite,
    titles: ReadonlyArray<string>,
    lines: ReadonlyArray<string>,
  ): void => {
    for (const spec of suite.specs ?? []) {
      const specPath = relativeTo(root, path.join(rootDir, spec.file));
      const where = `${specPath}:${spec.line}`;
      named.add(specPath);
      named.add(where);
      for (const n of lines) named.add(`${specPath}:${n}`);
      const name = [...titles, spec.title].join(" › ");
      for (const test of spec.tests) {
        const key = `${where} › ${name} [${test.projectName}]`;
        runs.set(key, [...(runs.get(key) ?? []), playwrightOutcome(root, test)]);
      }
    }
    for (const child of suite.suites ?? []) {
      walk(child, [...titles, child.title], [...lines, String(child.line ?? 0)]);
    }
  };
  for (const suite of data.suites ?? []) walk(suite, [], []);

  const errors = (data.errors ?? [])
    .map((e) => (e.message ?? "").replace(ANSI, ""))
    .join("\n");
  if (errors && runs.size > 0)
    yield* Console.log(`Playwright reported errors outside a test:\n${errors}\n`);
  if (runs.size === 0)
    return yield* userError(
      `Playwright will not run ${selection.join(" ")} (exit ${status}):\n` +
        (errors || fs.readFileSync(logFile, "utf8").slice(-2000)),
    );
  for (const raw of selection) {
    const line = SPEC.exec(raw)?.[1] ?? "";
    const filePart = line ? raw.slice(0, -line.length) : raw;
    const target = `${path.isAbsolute(filePart) ? relativeTo(root, filePart) : filePart}${line}`;
    if (![...named].some((n) => n.endsWith(target))) {
      return yield* userError(`Playwright ran no test ${raw} names.`);
    }
  }
  const items = [...runs.keys()].sort();
  const missing: Outcome = {
    result: "not run",
    message: `not in the report (Playwright exited ${status})`,
  };
  return [
    items,
    Array.from(
      { length: options.copies },
      (_, n) => new Map(items.map((item) => [item, runs.get(item)![n] ?? missing])),
    ),
  ] as const;
});

const reportFlake = (
  root: string,
  items: ReadonlyArray<string>,
  results: ReadonlyArray<ReadonlyMap<string, Outcome>>,
  outDir: string,
): Effect.Effect<boolean> => {
  const lines = [
    `| test | ${RESULTS.join(" | ")} |`,
    `|---|${"---|".repeat(RESULTS.length)}`,
  ];
  const details: Array<string> = [];
  for (const item of items) {
    const counts = new Map<ResultKind, number>();
    const grouped = new Map<string, [ResultKind, string, Array<number>]>();
    results.forEach((copy, i) => {
      const { result, message } = copy.get(item)!;
      counts.set(result, (counts.get(result) ?? 0) + 1);
      if (result === "passed" || result === "skipped") return;
      const key = `${result}\0${message}`;
      const hit = grouped.get(key);
      if (hit) hit[2].push(i + 1);
      else grouped.set(key, [result, message, [i + 1]]);
    });
    lines.push(
      `| \`${item}\` | ${RESULTS.map((r) => String(counts.get(r) ?? 0)).join(" | ")} |`,
    );
    if (grouped.size > 0) details.push(`\n\`${item}\`:`);
    for (const [result, message, ns] of grouped.values()) {
      const msgLines = message.split(/\r?\n/);
      const shown =
        msgLines.length > LINES ? [...msgLines.slice(0, LINES), "…"] : msgLines;
      details.push(`- copies ${ns.join(", ")} (${result}): ${shown.join("\n    ")}`);
    }
  }
  lines.push(...details, `\nlogs: ${relativeTo(root, outDir)}/`);
  return Console.log(lines.join("\n")).pipe(
    Effect.as(
      results.every((copy) =>
        items.every((item) => copy.get(item)!.result === "passed"),
      ),
    ),
  );
};

const intAtLeast = (name: string, min: number, def: number, desc: string) =>
  Flag.Int(name).pipe(
    Flag.filter(
      (n) => n >= min,
      () => `integer >= ${min}`,
    ),
    Flag.withDescription(`${desc} (default ${def})`),
    Flag.withDefault(def),
  );

export const flakeCommand = Command.make(
  "flake",
  {
    selection: Argument.String("selection").pipe(Argument.variadic({ min: 1 })),
    copies: intAtLeast("copies", 1, 18, "How many copies of the selection to run."),
    workers: intAtLeast("workers", 1, 6, "How many copies run at once."),
    load: intAtLeast("load", 0, 0, "How many busy loops run beside the copies."),
    throttle: Flag.Finite("cpu-throttle").pipe(
      Flag.filter(
        (n) => n >= 1,
        () => "number >= 1",
      ),
      Flag.withDescription(
        "Slow every Chromium page the specs open this many times. One rate can miss " +
          "what another reproduces; try more than one, from 6 to 20.",
      ),
      Flag.optional,
    ),
    projects: Flag.String("project").pipe(
      Flag.withDescription(
        "A Playwright project to run a spec selection in; repeat for more.",
      ),
      Flag.atLeast(0),
    ),
  },
  Effect.fn(function* ({ selection, copies, workers, load, throttle, projects }) {
    const green = yield* runFlake(selection, {
      copies,
      workers,
      load,
      throttle: Option.getOrUndefined(throttle),
      projects,
    });
    if (!green) process.exitCode = 1;
  }),
).pipe(
  Command.withShortDescription(
    "Run tests as concurrent copies, so a failure that needs a loaded machine shows.",
  ),
  Command.withDescription(
    "Run tests as concurrent copies to surface load flakes.\n\n" +
      "Runs SELECTION, Playwright spec files (with an optional :LINE), from the " +
      "working tree, as concurrent copies, and prints each test's count per outcome " +
      "and every failure's message; the run's output stays under .tmp/flake/. On macOS the copies run at background priority. Exits 1 unless " +
      "every copy of every test passed.",
  ),
);
