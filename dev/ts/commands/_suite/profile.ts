/**
 * Print where a test suite run's CPU and worker time went (`leaf-dev suite profile`).
 *
 * Reads `results.xml` (whose `profile` junit properties are written by the pytest plugin
 * `dev/leaf_dev/suite_profile.py`), `playwright-results.json` (Playwright's JSON
 * reporter output), `server-results.json` (Vitest's, from the server suite), py-spy's
 * `stacks.txt`, and `sa`'s `cpu-by-command.txt`. Accounting
 * names a process after its last thread to exit, so Chrome appears under names like
 * `ThreadPoolForeg`, Python file watchers as `notify-rs inoti`, and py-spy as `ctrl-c`.
 * Also lists passing tests over `BUDGETS`, server tests tagged `integration` aside, and
 * Playwright `journeys/` tests under the `browser/` budget.
 */
import fs from "node:fs";
import path from "node:path";
import { Config, Console, Effect, Option } from "effect";
import { Argument, type CliError, Command, Flag } from "effect/cli";
import { userError } from "../../lib/cli.ts";
import { junitCases, junitOutcome } from "./runs.ts";

// Per-test budgets on CI's runner (seconds per case); `journeys` has no budget.
const BUDGETS: Readonly<Record<string, number>> = {
  model: 3.0,
  process: 3.0,
  browser: 8.0,
  server: 3.0,
};
const PHASES = ["setup", "call", "teardown"] as const;
// py-spy raw records: a command line can hold `;` and newlines, so a record runs until
// the sample count ending a line before the next record or absolute end of input.
const STACK = /^(process \d+:".*?) (\d+)$(?=\nprocess \d+:"|\n?(?![\s\S]))/gms;
const PROCESS = /process (\d+):"([^"]*)"/g;
const FRAME = /^\S+ \([^()]*:\d+\)$/;
const HARNESS = [
  "_pytest/",
  "pluggy/",
  "xdist/",
  "execnet/",
  "pytest/",
  "click/",
  "<string>:",
];

type TestProfile = {
  readonly setup?: number;
  readonly call?: number;
  readonly teardown?: number;
  readonly cpu?: number;
  readonly cases?: number;
  readonly playwright: Readonly<Record<string, readonly [number, number]>>;
};
type CaseRecord = {
  readonly test: string;
  readonly file: string;
  readonly seconds: number;
  readonly profile: TestProfile | null;
  readonly passed: boolean;
};

const sum = <T>(xs: ReadonlyArray<T>, fn: (x: T) => number): number =>
  xs.reduce((acc, x) => acc + fn(x), 0);
const minutes = (s: number): string => (s / 60).toFixed(1);
const share = (part: number, whole: number): string =>
  whole ? `${Math.round((100 * part) / whole)}%` : "-";
const median = (values: ReadonlyArray<number>): number => {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};
const inc = (map: Map<string, number>, key: string, delta: number): void => {
  map.set(key, (map.get(key) ?? 0) + delta);
};
const topOf = (map: ReadonlyMap<string, number>, limit: number) =>
  [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit);
const pwSeconds = (profs: ReadonlyArray<TestProfile>) =>
  sum(profs, (p) => sum(Object.values(p.playwright), ([s]) => s));

const summarizeCommand = (line: string): string => {
  const words = line.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "(no command line)";
  const kept = [path.posix.basename(words[0]!)];
  for (const word of words.slice(1)) {
    if (word.includes("/")) break;
    kept.push(word);
  }
  return kept.join(" ").slice(0, 100);
};

const isHarnessFrame = (frame: string): boolean =>
  HARNESS.some((prefix) => frame.includes(` (${prefix}`));

const readCases = (reportPath: string): Array<CaseRecord> =>
  [...junitCases(reportPath)].map(([test, junit]) => {
    let profile: TestProfile | null = null;
    for (const c of junit)
      if (c.profileJson !== null) profile = JSON.parse(c.profileJson) as TestProfile;
    const seconds = profile
      ? sum(PHASES, (p) => profile![p] ?? 0)
      : sum(junit, (c) => c.time);
    return {
      test,
      file: test.split("::")[0]!,
      seconds,
      profile,
      passed: junitOutcome(junit).result === "passed",
    };
  });

type PlaywrightJsonResult = {
  readonly duration?: number;
};
type PlaywrightJsonTest = {
  readonly projectName?: string;
  readonly status?: string;
  readonly results?: ReadonlyArray<PlaywrightJsonResult>;
};
type PlaywrightJsonSpec = {
  readonly title: string;
  readonly file?: string;
  readonly tests?: ReadonlyArray<PlaywrightJsonTest>;
};
type PlaywrightJsonSuite = {
  readonly title?: string;
  readonly file?: string;
  readonly suites?: ReadonlyArray<PlaywrightJsonSuite>;
  readonly specs?: ReadonlyArray<PlaywrightJsonSpec>;
};
type PlaywrightCaseRecord = {
  readonly test: string;
  readonly file: string;
  readonly tier: string;
  readonly seconds: number;
  readonly passed: boolean;
  readonly skipped: boolean;
};

const readPlaywrightCases = (reportPath: string): Array<PlaywrightCaseRecord> => {
  const parsed = JSON.parse(fs.readFileSync(reportPath, "utf8")) as {
    readonly suites?: ReadonlyArray<PlaywrightJsonSuite>;
  };
  const cases: Array<PlaywrightCaseRecord> = [];
  const walk = (
    suite: PlaywrightJsonSuite,
    ancestors: ReadonlyArray<string>,
    inheritedFile: string,
  ): void => {
    const file = suite.file || inheritedFile;
    const nextAncestors =
      suite.title && suite.title !== file ? [...ancestors, suite.title] : ancestors;
    for (const spec of suite.specs ?? []) {
      const specFile = spec.file || file;
      const tier = specFile.split("/")[0] ?? "";
      const fullTitle = [...nextAncestors, spec.title].join(" › ");
      for (const entry of spec.tests ?? []) {
        const project = entry.projectName ? ` [${entry.projectName}]` : "";
        const durationMs = sum(entry.results ?? [], (r) => r.duration ?? 0);
        cases.push({
          test: `${specFile}::${fullTitle}${project}`,
          file: specFile,
          tier,
          seconds: durationMs / 1000,
          passed: entry.status === "expected",
          skipped: entry.status === "skipped",
        });
      }
    }
    for (const child of suite.suites ?? []) walk(child, nextAncestors, file);
  };
  for (const suite of parsed.suites ?? []) walk(suite, [], "");
  return cases;
};

type VitestJsonFile = {
  readonly name: string;
  readonly assertionResults: ReadonlyArray<{
    readonly fullName: string;
    readonly status: string;
    readonly duration?: number | null;
    readonly tags: ReadonlyArray<string>;
  }>;
};

const readServerCases = (reportPath: string) =>
  (
    JSON.parse(fs.readFileSync(reportPath, "utf8")) as {
      readonly testResults: ReadonlyArray<VitestJsonFile>;
    }
  ).testResults.flatMap(({ name, assertionResults }) => {
    // The report names each file by its path on the runner.
    const file = /(?:worker\/)?server\/.+/.exec(name)?.[0] ?? name;
    return assertionResults.map((c) => ({
      test: `${file}::${c.fullName}`,
      seconds: (c.duration ?? 0) / 1000,
      passed: c.status === "passed",
      integration: c.tags.includes("integration"),
    }));
  });

/** Format the full `leaf-dev suite profile` report for `directory`. */
export const formatProfileReport = (
  directory: string,
  options: { readonly rate?: number | undefined; readonly top: number },
): Effect.Effect<string, CliError.UserError> =>
  Effect.gen(function* () {
    const resultsPath = path.join(directory, "results.xml");
    const playwrightPath = path.join(directory, "playwright-results.json");
    const serverPath = path.join(directory, "server-results.json");
    const hasPytest = fs.existsSync(resultsPath);
    const hasPlaywright = fs.existsSync(playwrightPath);
    const hasServer = fs.existsSync(serverPath);
    if (!hasPytest && !hasPlaywright && !hasServer)
      return yield* userError(
        `No results.xml, playwright-results.json or server-results.json in ${directory}`,
      );
    const out: Array<string> = [];
    const emitTable = (
      title: string,
      header: ReadonlyArray<string>,
      rows: ReadonlyArray<ReadonlyArray<string | number>>,
    ) => {
      out.push(`\n${title}`);
      const all = [header, ...rows];
      const widths = header
        .slice(0, -1)
        .map((_, i) => Math.max(...all.map((r) => String(r[i]).length)));
      for (const row of all) {
        out.push(
          [
            ...widths.map((w, i) => String(row[i]).padStart(w)),
            String(row.at(-1)),
          ].join("  "),
        );
      }
    };

    let cpu: number | null = null;
    if (hasPytest) {
      const cases = readCases(resultsPath);
      const total = sum(cases, (c) => c.seconds);
      const profiled = cases
        .map((c) => c.profile)
        .filter((p): p is TestProfile => p !== null);
      const timed =
        profiled.length > 0 && profiled.every((p) => typeof p.cpu === "number");
      cpu = timed ? sum(profiled, (p) => p.cpu!) : null;

      out.push(
        `\n${cases.length} tests, ${minutes(total)} worker-minutes` +
          (cpu !== null ? `, ${minutes(cpu)} CPU-minutes in the workers' cgroups` : ""),
      );
      if (profiled.length > 0) {
        const waits = pwSeconds(profiled);
        const phases = PHASES.map(
          (p) => `${p} ${minutes(sum(profiled, (prof) => prof[p] ?? 0))}`,
        );
        out.push(
          `${phases.join("  ")}  in Playwright ${minutes(waits)} (${share(waits, total)})`,
        );
      } else {
        out.push(
          "No test carries a `profile` property: the run did not load this plugin.",
        );
      }

      const fileRows = [...Map.groupBy(cases, (c) => c.file)]
        .map(([name, group]) => {
          const seconds = sum(group, (c) => c.seconds);
          const profs = group
            .map((c) => c.profile)
            .filter((p): p is TestProfile => p !== null);
          return {
            used: timed ? sum(profs, (p) => p.cpu!) : 0,
            seconds,
            name,
            count: group.length,
            med: median(group.map((c) => c.seconds)),
            setup: share(
              sum(profs, (p) => p.setup ?? 0),
              seconds,
            ),
            pw: share(pwSeconds(profs), seconds),
          };
        })
        .sort((a, b) => b.used - a.used || b.seconds - a.seconds)
        .slice(0, options.top);

      emitTable(
        `By file${cpu !== null ? ", most CPU first" : ""}`,
        ["CPU min", "minutes", "tests", "median s", "setup", "Playwright", "file"],
        fileRows.map((r) => [
          timed ? minutes(r.used) : "-",
          minutes(r.seconds),
          r.count,
          r.med.toFixed(1),
          r.setup,
          r.pw,
          r.name,
        ]),
      );

      const over: Array<readonly [number, number, string]> = [];
      for (const c of cases) {
        const parts = c.file.split("/");
        const budget = c.passed && parts.length >= 3 ? BUDGETS[parts[1]!] : undefined;
        const perCase = c.seconds / (c.profile?.cases ?? 1);
        if (budget !== undefined && perCase >= budget)
          over.push([perCase, budget, c.test]);
      }
      if (over.length > 0) {
        over.sort((a, b) => b[0] - a[0]);
        emitTable(
          "Over their directory's budget",
          ["seconds per case", "budget", "test"],
          over.map(([s, b, t]) => [s.toFixed(1), b.toFixed(0), t]),
        );
      }

      if (profiled.length > 0) {
        const methods = new Map<string, number>();
        const counts = new Map<string, number>();
        const callers = new Map<string, number>();
        for (const prof of profiled) {
          for (const [key, [s, n]] of Object.entries(prof.playwright)) {
            const method = key.split(" from ")[0]!;
            inc(methods, method, s);
            inc(counts, method, n);
            inc(callers, key, s);
          }
        }
        emitTable(
          "Playwright by method",
          ["minutes", "calls", "ms/call", "method"],
          topOf(methods, options.top).map(([m, s]) => [
            minutes(s),
            counts.get(m)!,
            ((1000 * s) / counts.get(m)!).toFixed(0),
            m,
          ]),
        );
        emitTable(
          "Playwright by method and caller",
          ["minutes", "method from caller"],
          topOf(callers, options.top).map(([k, s]) => [minutes(s), k]),
        );
      }
    }

    if (hasPlaywright) {
      const pwCases = readPlaywrightCases(playwrightPath).filter((c) => !c.skipped);
      const pwTotal = sum(pwCases, (c) => c.seconds);
      out.push(
        `\n${pwCases.length} Playwright tests, ${minutes(pwTotal)} worker-minutes`,
      );
      if (pwCases.length > 0) {
        const pwFileRows = [...Map.groupBy(pwCases, (c) => c.file)]
          .map(([name, group]) => ({
            seconds: sum(group, (c) => c.seconds),
            count: group.length,
            med: median(group.map((c) => c.seconds)),
            name,
          }))
          .sort((a, b) => b.seconds - a.seconds)
          .slice(0, options.top);
        emitTable(
          "Playwright by file",
          ["minutes", "tests", "median s", "file"],
          pwFileRows.map((r) => [
            minutes(r.seconds),
            r.count,
            r.med.toFixed(1),
            r.name,
          ]),
        );
        const browserBudget = BUDGETS["browser"]!;
        const overPw = pwCases
          .filter((c) => c.passed && c.tier === "browser" && c.seconds >= browserBudget)
          .sort((a, b) => b.seconds - a.seconds)
          .slice(0, options.top);
        if (overPw.length > 0) {
          emitTable(
            "Playwright over browser/ budget",
            ["seconds", "budget", "test"],
            overPw.map((c) => [c.seconds.toFixed(1), browserBudget.toFixed(0), c.test]),
          );
        }
        const underJourneys = pwCases
          .filter((c) => c.passed && c.tier === "journeys" && c.seconds < browserBudget)
          .sort((a, b) => a.seconds - b.seconds);
        if (underJourneys.length > 0) {
          emitTable(
            `Playwright journeys under ${browserBudget.toFixed(0)} s browser/ budget (${underJourneys.length} total)`,
            ["seconds", "budget", "test"],
            underJourneys
              .slice(0, options.top)
              .map((c) => [c.seconds.toFixed(1), browserBudget.toFixed(0), c.test]),
          );
        }
      }
    }

    if (hasServer) {
      const cases = readServerCases(serverPath);
      const integration = cases.filter((c) => c.integration);
      const seconds = (group: typeof cases) => minutes(sum(group, (c) => c.seconds));
      out.push(
        `\n${cases.length} server tests, ${seconds(cases)} worker-minutes, ` +
          `${integration.length} of them \`integration\` with ${seconds(integration)}`,
      );
      const budget = BUDGETS["server"]!;
      const over = cases
        .filter((c) => c.passed && !c.integration && c.seconds >= budget)
        .sort((a, b) => b.seconds - a.seconds);
      if (over.length > 0) {
        emitTable(
          "Server tests over budget without the `integration` tag",
          ["seconds", "budget", "test"],
          over.map((c) => [c.seconds.toFixed(1), budget.toFixed(0), c.test]),
        );
      }
    }

    const stacksPath = path.join(directory, "stacks.txt");
    if (fs.existsSync(stacksPath)) {
      if (options.rate === undefined) {
        return yield* userError("stacks.txt needs --rate, the rate py-spy sampled at");
      }
      const rate = options.rate;
      const text = fs.readFileSync(stacksPath, "utf8");
      const inclusive = new Map<string, number>();
      const innermost = new Map<string, number>();
      const runners = new Set<string>();
      const children = new Map<string, Map<string, number>>();
      let inside = 0;

      for (const match of text.matchAll(STACK)) {
        const stack = match[1]!;
        const samples = Number(match[2]!);
        const processes = [...stack.matchAll(PROCESS)];
        const frames = stack.split(";").filter((f) => FRAME.test(f));
        if (!frames.some((f) => f.startsWith("pytest_runtest_protocol "))) {
          const last = processes.at(-1);
          if (last) {
            const counts = children.get(last[1]!) ?? new Map<string, number>();
            children.set(last[1]!, counts);
            inc(counts, summarizeCommand(last[2]!), samples);
          }
          continue;
        }
        for (const [, pid] of processes) runners.add(pid!);
        inside += samples;
        for (const frame of new Set(frames))
          if (!isHarnessFrame(frame)) inc(inclusive, frame, samples);
        inc(innermost, frames.at(-1)!, samples);
      }
      const minRows = (map: ReadonlyMap<string, number>) =>
        topOf(map, options.top).map(([k, n]) => [minutes(n / rate), k]);
      emitTable(
        `Sampled stacks: ${minutes(inside / rate)} minutes of the test protocol outside Playwright`,
        ["minutes", "inclusive, by function"],
        minRows(inclusive),
      );
      emitTable("Innermost frame", ["minutes", "innermost frame"], minRows(innermost));
      const commands = new Map<string, number>();
      for (const [pid, counts] of children) {
        if (!runners.has(pid)) for (const [c, n] of counts) inc(commands, c, n);
      }
      emitTable(
        "Python processes the tests started",
        ["thread-minutes", "command"],
        minRows(commands),
      );
    }

    const accountingPath = path.join(directory, "cpu-by-command.txt");
    if (fs.existsSync(accountingPath)) {
      const lines = fs.readFileSync(accountingPath, "utf8").trimEnd().split("\n");
      out.push(
        "\nCPU by command (sa: calls, real and CPU minutes)",
        ...lines.slice(0, options.top + 1),
      );
      const matched = /([\d.]+)cp/.exec(lines[0] ?? "");
      if (!matched)
        return yield* userError(
          `unexpected sa summary line in ${accountingPath}: ${lines[0] ?? ""}`,
        );
      const recorded = 60 * Number(matched[1]);
      if (cpu !== null && recorded < 0.9 * cpu) {
        out.push(
          `sa recorded ${minutes(recorded)} of the workers' cgroups' ${minutes(cpu)} CPU-minutes: accounting stopped partway through.`,
        );
      }
    }
    return out.join("\n");
  });

export const profileCommand = Command.make(
  "profile",
  {
    directory: Argument.Directory("directory", { mustExist: true }),
    rate: Flag.Finite("rate").pipe(
      Flag.withDescription(
        "py-spy's samples per second in `stacks.txt` (CI's `PY_SPY_RATE`).",
      ),
      Flag.withFallbackConfig(Config.Finite("PY_SPY_RATE")),
      Flag.optional,
    ),
    top: Flag.Int("top").pipe(
      Flag.withDescription("Rows per table (default 20)."),
      Flag.withDefault(20),
    ),
  },
  Effect.fn(function* ({ directory, rate, top }) {
    yield* Console.log(
      yield* formatProfileReport(directory, { rate: Option.getOrUndefined(rate), top }),
    );
  }),
).pipe(
  Command.withShortDescription(
    "Where the Python suite's time goes: recorded during a run, read back after it.",
  ),
  Command.withDescription(
    "Print where one suite run's CPU and worker time went, from the results in DIRECTORY: " +
      "`results.xml` with `leaf_dev.suite_profile`'s `profile` properties, and, where present, " +
      "py-spy's `stacks.txt` and `sa`'s `cpu-by-command.txt`. CI's `test` job uploads " +
      "all three as its `pytest-results-*` artifact.",
  ),
);
