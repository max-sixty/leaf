/**
 * Run a selection of the Python tests in a snapshot checkout, and parse JUnit XML
 * and Playwright JSON test reports (`leaf-dev suite flake`, `leaf-dev suite profile`).
 */
import fs from "node:fs";
import path from "node:path";
import { Effect, Option } from "effect";
import { ChildProcess } from "effect/process";
import { Window } from "happy-dom";
import type {
  JSONReport,
  JSONReportSuite,
  JSONReportTest,
} from "playwright/types/testReporter";
import { SignalExit } from "../../../../server/platform/run-main.ts";
import { isWithinDir } from "../../../../server/storage/files.ts";
import { tryUser, userError } from "../../lib/cli.ts";
import { runChecked } from "../../lib/process.ts";

export type ResultKind = "passed" | "failed" | "error" | "skipped" | "not run";
export interface Outcome {
  readonly result: ResultKind;
  readonly message: string;
}

export type PlaywrightReport = Partial<JSONReport>;
export type PlaywrightTest = JSONReportTest;

interface PlaywrightSpecEntry {
  readonly file: string;
  readonly line: number;
  readonly title: string;
  readonly suiteLines: ReadonlyArray<number>;
  readonly tests: ReadonlyArray<JSONReportTest>;
}

/** Walk every spec in a Playwright JSON report, yielding its inherited file path,
 *  line number, full `›`-joined title, nested describe line numbers, and tests. */
export const walkPlaywrightSpecs = (
  report: PlaywrightReport,
): Array<PlaywrightSpecEntry> => {
  const entries: Array<PlaywrightSpecEntry> = [];
  const walk = (
    suite: JSONReportSuite,
    titles: ReadonlyArray<string>,
    suiteLines: ReadonlyArray<number>,
    inheritedFile: string,
    isNested: boolean,
  ): void => {
    const file = suite.file || inheritedFile;
    const nextTitles = isNested && suite.title ? [...titles, suite.title] : titles;
    const nextLines = isNested ? [...suiteLines, suite.line ?? 0] : suiteLines;
    for (const spec of suite.specs ?? []) {
      entries.push({
        file: spec.file || file,
        line: spec.line ?? 0,
        title: [...nextTitles, spec.title].join(" › "),
        suiteLines: nextLines,
        tests: spec.tests ?? [],
      });
    }
    for (const child of suite.suites ?? []) {
      walk(child, nextTitles, nextLines, file, true);
    }
  };
  for (const suite of report.suites ?? []) walk(suite, [], [], "", false);
  return entries;
};

// xdist's `loadgroup` appends `@<group>` to the node id of a test in an xdist_group.
const XDIST_GROUP = /@[^@\]]+$/;
const TEST_PLACE = /(?:^|\/)(dev\/tests\/\S+?\.py:\d+):/gm;

/** Relative path under `root`, or `target` unchanged when outside `root`. */
export const relativeTo = (root: string, target: string): string => {
  const resolvedRoot = path.resolve(root);
  const resolvedTarget = path.resolve(target);
  return isWithinDir(resolvedTarget, resolvedRoot)
    ? path.relative(resolvedRoot, resolvedTarget)
    : target;
};

const git = (cwd: string, ...args: ReadonlyArray<string>) =>
  runChecked("git", ["-C", cwd, ...args], { cwd });

/** Run a command with stdout and stderr combined into `outPath`, returning its status.
 * It stays in this process group so Ctrl-C reaches pytest for clean teardowns. */
export const spawnToFile = (
  [command, ...args]: ReadonlyArray<string>,
  cwd: string,
  outPath: string,
  env: Record<string, string | undefined> = {},
) =>
  Effect.gen(function* () {
    const fd = yield* Effect.acquireRelease(
      Effect.sync(() => fs.openSync(outPath, "w")),
      (opened) => Effect.sync(() => fs.closeSync(opened)),
    );
    const child = yield* ChildProcess.make(command!, args, {
      cwd,
      env: { FORCE_COLOR: undefined, ...env },
      extendEnv: true,
      detached: false,
      stdin: "ignore",
      stdout: fd,
      stderr: fd,
    });
    const status = yield* child.exitStatus.pipe(
      Effect.onInterrupt(() =>
        Effect.gen(function* () {
          const exit = yield* Effect.serviceOption(SignalExit);
          // The terminal's Ctrl-C reached the child too, and a second signal would
          // abort pytest's teardowns. For any other, closing the scope ends it.
          if (Option.isSome(exit) && (yield* exit.value.receivedSignal) === "SIGINT")
            yield* Effect.ignore(child.exitStatus);
        }),
      ),
    );
    return status._tag === "Exited" ? Number(status.code) : 128;
  }).pipe(
    Effect.scoped,
    Effect.mapError((cause) => userError(`${command}: ${String(cause)}`, cause)),
  );

const runPytest = (
  root: string,
  args: ReadonlyArray<string>,
  outPath: string,
  under: ReadonlyArray<string> = [],
) =>
  spawnToFile(
    [...under, "uv", "run", "--frozen", "pytest", "--color=no", ...args],
    root,
    outPath,
    // The caller's own environment, which is wrong for a scratch checkout.
    { VIRTUAL_ENV: undefined },
  );

const clone = (source: string, dest: string, ...opts: ReadonlyArray<string>) =>
  // Disable background git maintenance and fsmonitor so removal never races them.
  git(
    source,
    ...["clone", "-q", ...opts, "-c", "maintenance.auto=false"],
    ...["-c", "core.fsmonitor=false", source, dest],
  );

/** Clone `root` and commit its current working tree (uncommitted edits included). The
 * clone holds only the commit, for `checkout`, and no files. */
export const snapshot = Effect.fn(function* (root: string, dest: string) {
  yield* clone(root, dest, "--no-checkout");
  const exclude = ["rev-parse", "--path-format=absolute", "--git-path", "info/exclude"];
  const excludePath = (yield* git(root, ...exclude)).trim();
  yield* tryUser(() =>
    fs.copyFileSync(excludePath, path.join(dest, ".git/info/exclude")),
  );
  const into = [`--git-dir=${dest}/.git`, `--work-tree=${root}`];
  yield* git(root, ...into, "add", "--all");
  yield* git(
    root,
    ...[...into, "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false"],
    ...["-c", "user.name=Leaf snapshot", "-c", "user.email=snapshot@localhost"],
    ...["commit", "-q", "--allow-empty", "-m", "Working tree snapshot"],
  );
});

/** Clone `snapshotDir` into `dest` and symlink gitignored `node_modules` from `root`. */
export const checkout = Effect.fn(function* (
  root: string,
  snapshotDir: string,
  dest: string,
) {
  yield* clone(snapshotDir, dest);
  const ignored = ["--others", "--ignored", "--directory", "--exclude-standard"];
  const listed = yield* git(root, "ls-files", "-z", ...ignored);
  yield* tryUser(() => {
    for (const raw of listed.split("\0")) {
      const dep = raw.replace(/\/$/, "");
      if (path.basename(dep) === "node_modules")
        fs.symlinkSync(path.join(root, dep), path.join(dest, dep));
    }
  });
});

/** Expand `selection` to pytest node ids, refusing one pytest would not run whole. */
export const collect = Effect.fn(function* (
  root: string,
  selection: ReadonlyArray<string>,
  outPath: string,
) {
  const args = ["--collect-only", "-q", "-n0", ...selection];
  const status = yield* runPytest(root, args, outPath);
  const text = fs.readFileSync(outPath, "utf8");
  const items = text.split("\n").filter((line) => /^[^ ]*\.py(::|$)/.test(line));
  if (status !== 0 || items.length === 0)
    return yield* userError(
      `pytest will not run ${selection.join(" ")} (exit ${status}):\n${text.slice(-2000)}`,
    );
  return items;
});

/** Run `selection` in `root` with `--junitxml`, returning each item's outcome. */
export const runSelection = Effect.fn(function* (
  root: string,
  selection: ReadonlyArray<string>,
  items: ReadonlyArray<string>,
  outBase: string,
  args: ReadonlyArray<string> = [],
  under: ReadonlyArray<string> = [],
) {
  const report = `${outBase}.xml`;
  const status = yield* runPytest(
    root,
    [`--junitxml=${report}`, ...args, ...selection],
    `${outBase}.log`,
    under,
  );
  const cases = fs.existsSync(report) ? junitCases(report) : new Map();
  // No path in the message, so `suite flake`'s copies that ended alike group as one.
  const missing: Outcome = {
    result: "not run",
    message: `not in the report (pytest exited ${status})`,
  };
  return new Map<string, Outcome>(
    items.map((item) => {
      // A module that did not import is reported under its path.
      const found = cases.get(item) ?? cases.get(item.split("::")[0]!);
      return [item, found ? junitOutcome(found) : missing];
    }),
  );
});

/** Parse a pytest JUnit XML report into cases grouped by pytest node id. */
const junitCases = (reportPath: string): Map<string, Array<Outcome>> => {
  const { DOMParser } = new Window();
  const doc = new DOMParser().parseFromString(
    fs.readFileSync(reportPath, "utf8"),
    "text/xml",
  );
  const tests = new Map<string, Array<Outcome>>();
  for (const tc of doc.querySelectorAll("testcase")) {
    const cls = tc.getAttribute("classname");
    const name = tc.getAttribute("name") ?? "";
    const nodeid = cls
      ? `${cls.replaceAll(".", "/")}.py::${name.replace(XDIST_GROUP, "")}`
      : `${name.replaceAll(".", "/")}.py`;
    const children = [...tc.children];
    const bad = children.find((el) => /^(failure|error)$/.test(el.tagName));
    const place = [...(bad?.textContent ?? "").matchAll(TEST_PLACE)].at(-1);
    const cases = tests.get(nodeid) ?? [];
    tests.set(nodeid, cases);
    cases.push({
      result: bad
        ? bad.tagName === "failure"
          ? "failed"
          : "error"
        : children.some((el) => el.tagName === "skipped")
          ? "skipped"
          : "passed",
      message: (place ? `${place[1]}: ` : "") + (bad?.getAttribute("message") ?? ""),
    });
  }
  return tests;
};

/** One outcome from a test's cases: a failed call's stands over its teardown's error. */
const junitOutcome = (cases: ReadonlyArray<Outcome>): Outcome =>
  cases.find((c) => c.result === "failed" || c.result === "error") ?? cases.at(-1)!;
