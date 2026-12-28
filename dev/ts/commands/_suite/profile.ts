/**
 * Print where a test suite run's worker time went (`leaf-dev suite profile`).
 *
 * Reads `playwright-results.json` (Playwright's JSON reporter output),
 * `server-results.json` (Vitest's, from the server suite) and `results.xml` (pytest's
 * `--junitxml`, for a run of `dev/tests/`). Also lists passing tests over `BUDGETS`,
 * server tests tagged `integration` aside, and Playwright `journeys/` tests under the
 * `browser/` budget.
 */
import fs from "node:fs";
import path from "node:path";
import { Console, Effect } from "effect";
import { Argument, type CliError, Command, Flag } from "effect/cli";
import type { JsonTestResults } from "vitest/node";
import { userError } from "../../lib/cli.ts";
import { junitCases } from "./runs.ts";

// Per-test budgets on CI's runner, in seconds; `journeys` has no budget.
const BUDGETS = { browser: 8.0, server: 3.0 } as const;

const sum = <T>(xs: ReadonlyArray<T>, fn: (x: T) => number): number =>
  xs.reduce((acc, x) => acc + fn(x), 0);
const minutes = (s: number): string => (s / 60).toFixed(1);
const median = (values: ReadonlyArray<number>): number => {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};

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

const readServerCases = (reportPath: string) =>
  (
    JSON.parse(fs.readFileSync(reportPath, "utf8")) as JsonTestResults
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
  options: { readonly top: number },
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

    const emitFiles = (
      title: string,
      cases: ReadonlyArray<{ readonly file: string; readonly seconds: number }>,
    ) =>
      emitTable(
        title,
        ["minutes", "tests", "median s", "file"],
        [...Map.groupBy(cases, (c) => c.file)]
          .map(([name, group]) => ({
            seconds: sum(group, (c) => c.seconds),
            count: group.length,
            med: median(group.map((c) => c.seconds)),
            name,
          }))
          .sort((a, b) => b.seconds - a.seconds)
          .slice(0, options.top)
          .map((r) => [minutes(r.seconds), r.count, r.med.toFixed(1), r.name]),
      );

    if (hasPytest) {
      const cases = [...junitCases(resultsPath)].map(([test, junit]) => ({
        file: test.split("::")[0]!,
        seconds: sum(junit, (c) => c.time),
      }));
      out.push(
        `\n${cases.length} pytest tests, ${minutes(sum(cases, (c) => c.seconds))} worker-minutes`,
      );
      emitFiles("Pytest by file", cases);
    }

    if (hasPlaywright) {
      const pwCases = readPlaywrightCases(playwrightPath).filter((c) => !c.skipped);
      const pwTotal = sum(pwCases, (c) => c.seconds);
      out.push(
        `\n${pwCases.length} Playwright tests, ${minutes(pwTotal)} worker-minutes`,
      );
      if (pwCases.length > 0) {
        emitFiles("Playwright by file", pwCases);
        const browserBudget = BUDGETS.browser;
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
      const budget = BUDGETS.server;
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

    return out.join("\n");
  });

export const profileCommand = Command.make(
  "profile",
  {
    directory: Argument.Directory("directory", { mustExist: true }),
    top: Flag.Int("top").pipe(
      Flag.withDescription("Rows per table (default 20)."),
      Flag.withDefault(20),
    ),
  },
  Effect.fn(function* ({ directory, top }) {
    yield* Console.log(yield* formatProfileReport(directory, { top }));
  }),
).pipe(
  Command.withShortDescription(
    "Where the test suites' time goes, read back after a run.",
  ),
  Command.withDescription(
    "Print where one suite run's worker time went, from the results in DIRECTORY: any of " +
      "`playwright-results.json`, `server-results.json` and pytest's `results.xml` " +
      "(`--junitxml`). CI's `test` job uploads the first two as its " +
      "`pytest-results-*` artifact.",
  ),
);
