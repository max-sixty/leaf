/**
 * Run a selection of the Python test suite in a snapshot checkout and read JUnit XML
 * outcomes (`leaf-dev suite flake`, `bugback`, `profile`).
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DateTime, Effect, FileSystem, Option } from "effect";
import { CliError } from "effect/cli";
import { ChildProcess } from "effect/process";
import { Window } from "happy-dom";
import { SignalExit } from "../../../../server/platform/run-main.ts";

export type ResultKind = "passed" | "failed" | "error" | "skipped" | "not run";
export interface Outcome {
  readonly result: ResultKind;
  readonly message: string;
}
export interface JunitCase extends Outcome {
  readonly time: number;
  readonly profileJson: string | null;
}

// xdist's `loadgroup` appends `@<group>` to the node id of a test in an xdist_group.
const XDIST_GROUP = /@[^@\]]+$/;
const TEST_PLACE = /(?:^|\/)(tests\/\S+?\.py:\d+):/gm;

export const userError = (userMessage: string, cause?: unknown): CliError.UserError =>
  new CliError.UserError({ cause, userMessage });

export const tryUser = <A>(fn: () => A): Effect.Effect<A, CliError.UserError> =>
  Effect.try({ try: fn, catch: (cause) => userError(String(cause), cause) });

/** Allocate one invocation's evidence dir named `run-YYYYMMDD-HHMMSS-…`, and a scratch
 * directory in it that is removed when the scope closes. */
export const runDirectory = Effect.fn(function* (root: string, command: string) {
  const parent = path.join(root, ".tmp", command);
  const stamp = DateTime.formatLocal(DateTime.nowUnsafe(), {
    locale: "sv",
    dateStyle: "short",
    timeStyle: "medium",
  });
  const outDir = yield* tryUser(() => {
    fs.mkdirSync(parent, { recursive: true });
    const name = stamp.replace(/[-:]/g, "").replace(" ", "-");
    return fs.mkdtempSync(path.join(parent, `run-${name}-`));
  });
  const files = yield* FileSystem.FileSystem;
  const scratch = yield* files
    .makeTempDirectoryScoped({ directory: outDir, prefix: "work-" })
    .pipe(Effect.mapError((cause) => userError(String(cause), cause)));
  return { outDir, scratch };
});

/** Relative path under `root`, or `target` unchanged when outside `root`. */
export const relativeTo = (root: string, target: string): string => {
  const rel = path.relative(root, target);
  return rel.startsWith("..") ? target : rel;
};

export const git = (cwd: string, ...args: ReadonlyArray<string>): string =>
  execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });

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
export const snapshot = (root: string, dest: string): void => {
  clone(root, dest, "--no-checkout");
  const exclude = ["rev-parse", "--path-format=absolute", "--git-path", "info/exclude"];
  fs.copyFileSync(git(root, ...exclude).trim(), path.join(dest, ".git/info/exclude"));
  const into = [`--git-dir=${dest}/.git`, `--work-tree=${root}`];
  git(root, ...into, "add", "--all");
  git(
    root,
    ...[...into, "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false"],
    ...["-c", "user.name=Leaf snapshot", "-c", "user.email=snapshot@localhost"],
    ...["commit", "-q", "--allow-empty", "-m", "Working tree snapshot"],
  );
};

/** Clone `snapshotDir` into `dest` and symlink gitignored `node_modules` from `root`. */
export const checkout = (root: string, snapshotDir: string, dest: string): void => {
  clone(snapshotDir, dest);
  const ignored = ["--others", "--ignored", "--directory", "--exclude-standard"];
  for (const raw of git(root, "ls-files", "-z", ...ignored).split("\0")) {
    const dep = raw.replace(/\/$/, "");
    if (path.basename(dep) === "node_modules")
      fs.symlinkSync(path.join(root, dep), path.join(dest, dep));
  }
};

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
export const junitCases = (reportPath: string): Map<string, Array<JunitCase>> => {
  const { DOMParser } = new Window();
  const doc = new DOMParser().parseFromString(
    fs.readFileSync(reportPath, "utf8"),
    "text/xml",
  );
  const tests = new Map<string, Array<JunitCase>>();
  for (const tc of doc.querySelectorAll("testcase")) {
    const cls = tc.getAttribute("classname");
    const name = tc.getAttribute("name") ?? "";
    const nodeid = cls
      ? `${cls.replaceAll(".", "/")}.py::${name.replace(XDIST_GROUP, "")}`
      : `${name.replaceAll(".", "/")}.py`;
    const children = [...tc.children];
    const bad = children.find((el) => /^(failure|error)$/.test(el.tagName));
    const place = [...(bad?.textContent ?? "").matchAll(TEST_PLACE)].at(-1);
    const prop = tc.querySelector('properties > property[name="profile"]');
    const cases = tests.get(nodeid) ?? [];
    tests.set(nodeid, cases);
    cases.push({
      time: Number(tc.getAttribute("time") ?? 0),
      profileJson: prop?.getAttribute("value") ?? null,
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
export const junitOutcome = (cases: ReadonlyArray<JunitCase>): Outcome =>
  cases.find((c) => c.result === "failed" || c.result === "error") ?? cases.at(-1)!;
