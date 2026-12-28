/**
 * Canonical versioned Leaf arms, `--base` commit resolution, working-tree/committed
 * checkout extraction, scrubbed subprocess environment, and temporary server startup
 * shared across `leaf-dev` commands (`placement`, `preview`, `stills`, `probe`, `words`,
 * `journey`).
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { Duration, Effect, FileSystem, Option, type Scope, Stream } from "effect";
import { type CliError, Flag } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { ensureTypescriptOutputs } from "../../../build/typescript.mjs";
import { ServerRunLineSchema } from "../../../server/commands/server.ts";
import { HARNESS_IDENTITY_ENV_VARS } from "../../../server/platform/env.ts";
import { accountHomeDir } from "../../../server/platform/fs-ops.ts";
import { BROWSER_EXECUTABLE_VAR } from "../../../server/platform/playwright.ts";
import { errorMessage } from "../../../server/platform/refusals.ts";
import { SERVED_TIMEOUT_MS } from "../../../server/render/readiness.ts";
import { asUserError, decodeJson, tryAsync, tryUser, userError } from "./cli.ts";
import { refreshComposition, safeRealPath } from "./page-fixtures.ts";
import { mergeBase, runChecked, runProcess } from "./process.ts";
import { REPO_ROOT } from "./repo.ts";

export interface Arm {
  readonly directory: string;
  readonly commit: string;
}

export interface Arms {
  readonly base?: Arm;
  readonly head: Arm;
}

export type ArmName = "base" | "head";

export const pairedBaseFlag = Flag.String("base").pipe(
  Flag.withDefault(""),
  Flag.withMetavar("REF"),
  Flag.withDescription("Compare with REF instead of the merge base with origin/main."),
);

export const optionalBaseFlag = Flag.String("base").pipe(
  Flag.withOptionalValue(""),
  Flag.optional,
  Flag.withMetavar("REF"),
  Flag.withDescription(
    "Also run the merge base with origin/main, or REF (--base=REF).",
  ),
);

export const authoredFlag = Flag.Boolean("authored").pipe(
  Flag.withDefault(false),
  Flag.withDescription("Build the base's pages from its own authored sources."),
);

export const armEntries = <T>(arms: {
  readonly base?: T;
  readonly head: T;
}): ReadonlyArray<readonly [ArmName, T]> =>
  arms.base !== undefined
    ? [
        ["base", arms.base],
        ["head", arms.head],
      ]
    : [["head", arms.head]];

export const describeArms = (arms: Readonly<Record<string, string>>): string =>
  Object.entries(arms)
    .map(([name, commit]) => `${name} ${commit.slice(0, 10)}`)
    .join(" vs ");

const IDENTITY_SET = new Set<string>([
  ...HARNESS_IDENTITY_ENV_VARS,
  "LEAF",
  "CODEX_INTERNAL_ORIGINATOR_OVERRIDE",
]);

const requireFromHere = createRequire(import.meta.url);
let cachedHeadlessShell: string | null | undefined;

const headlessShellExecutable = (): string | undefined => {
  if (cachedHeadlessShell !== undefined) return cachedHeadlessShell ?? undefined;
  try {
    const coreDir = path.dirname(
      requireFromHere.resolve("playwright-core/package.json"),
    );
    const { registry } = requireFromHere(path.join(coreDir, "lib/coreBundle.js")) as {
      readonly registry: {
        readonly registry: {
          findExecutable(name: string): { executablePath(): string } | undefined;
        };
      };
    };
    const exe = registry.registry
      .findExecutable("chromium-headless-shell")
      ?.executablePath();
    cachedHeadlessShell = exe && fs.existsSync(exe) ? exe : null;
  } catch {
    cachedHeadlessShell = null;
  }
  return cachedHeadlessShell ?? undefined;
};

const isUnderRoot = (entry: string): boolean => {
  if (!entry) return false;
  const rel = path.relative(REPO_ROOT, path.resolve(entry));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};

const isLeafBinDir = (entry: string): boolean => {
  if (!entry) return false;
  try {
    return fs.statSync(path.join(path.dirname(entry), "skills", "leaf")).isDirectory();
  } catch {
    return false;
  }
};

/** Subprocess environment scrubbed of parent agent session identity and checkout paths. */
export const armEnvironment = (
  extra: Readonly<Record<string, string | undefined>> = {},
  options?: {
    readonly payload?: string | undefined;
    readonly base?: Readonly<Record<string, string | undefined>>;
  },
): Record<string, string> => {
  const source = options?.base ?? Bun.env;
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) continue;
    if (IDENTITY_SET.has(key)) continue;
    if (
      (key.startsWith("CLAUDE") ||
        key.startsWith("CODEX_COMPANION") ||
        key.startsWith("ANTIGRAVITY")) &&
      key !== "CLAUDE_CONFIG_DIR" &&
      key !== "CLAUDE_CODE_OAUTH_TOKEN"
    ) {
      continue;
    }
    if (key !== "PATH" && value.includes(REPO_ROOT)) continue;
    env[key] = value;
  }
  if (!(BROWSER_EXECUTABLE_VAR in env)) {
    const exe = headlessShellExecutable();
    if (exe !== undefined) env[BROWSER_EXECUTABLE_VAR] = exe;
  }
  env["LEAF_RENDER_VIEWPORT"] ??= "fixed";
  env["UV_CACHE_DIR"] ??= path.join(accountHomeDir(), ".cache", "uv");
  const venv = source["VIRTUAL_ENV"];
  const venvBin = venv ? path.join(venv, "bin") : undefined;
  const cleanPath = (env["PATH"] ?? "")
    .split(path.delimiter)
    .filter(
      (entry) =>
        entry.length > 0 &&
        entry !== venvBin &&
        !isUnderRoot(entry) &&
        !isLeafBinDir(entry),
    );
  if (options?.payload !== undefined) {
    cleanPath.unshift(path.join(options.payload, "bin"));
  }
  env["PATH"] = cleanPath.join(path.delimiter);
  for (const [key, value] of Object.entries(extra)) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  return env;
};

/** Run `<armDir>/bin/leaf` under an isolated state home and clean environment. */
export const runArmLeaf = Effect.fn("arms.runArmLeaf")(function* (
  armDir: string,
  stateDir: string | null,
  args: ReadonlyArray<string>,
  options?: {
    readonly stdin?: string;
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly cwd?: string;
  },
) {
  const env = armEnvironment({
    ...(stateDir !== null ? { XDG_STATE_HOME: stateDir } : {}),
    ...options?.env,
  });
  const result = yield* runProcess(path.join(armDir, "bin", "leaf"), args, {
    cwd: options?.cwd ?? REPO_ROOT,
    env,
    extendEnv: false,
    ...(options?.stdin !== undefined ? { stdin: options.stdin } : {}),
  });
  if (result.exitCode === 0) return result.stdout;
  const output = `${result.stdout}\n${result.stderr}`.trim();
  const last = output
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .at(-1);
  const cmd = `leaf ${args.join(" ")} exited ${result.exitCode}`;
  return yield* userError(last !== undefined ? `${last}\n${cmd}:\n${output}` : cmd);
});

/** Start `leaf server run --lifetime temporary` for `pageDir` inside `Scope` and return its URL. */
export const spawnTempServer = Effect.fn("arms.spawnTempServer")(function* (
  armDir: string,
  stateDir: string,
  pageDir: string,
): Effect.fn.Return<
  string,
  CliError.UserError,
  Scope.Scope | ChildProcessSpawner.ChildProcessSpawner
> {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const server = yield* spawner
    .spawn(
      ChildProcess.make(
        path.join(armDir, "bin", "leaf"),
        ["server", "run", "--lifetime", "temporary", pageDir],
        {
          cwd: REPO_ROOT,
          env: armEnvironment({ XDG_STATE_HOME: stateDir }),
          extendEnv: false,
          stdin: "ignore",
          stderr: "ignore",
          forceKillAfter: Duration.seconds(5),
        },
      ),
    )
    .pipe(
      Effect.mapError((err) => userError(`server start: ${errorMessage(err)}`, err)),
    );

  const first = yield* server.stdout.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.runHead,
    Effect.timeoutOrElse({
      duration: Duration.millis(SERVED_TIMEOUT_MS),
      orElse: () => Effect.fail(userError("leaf server run did not print its URL")),
    }),
    Effect.mapError((err) =>
      err._tag === "UserError"
        ? err
        : userError(`reading server URL: ${errorMessage(err)}`, err),
    ),
  );
  const raw = Option.isSome(first) ? first.value.trim() : "";
  const { url } = yield* decodeJson(
    ServerRunLineSchema,
    raw,
    "missing url in server record",
  );
  return url;
});

/** Resolve `ref` (default `HEAD`) to a 40-char commit SHA. */
export const armCommit = Effect.fn("arms.armCommit")(function* (ref?: string | null) {
  const { stdout, stderr, exitCode } = yield* runProcess(
    "git",
    ["-C", REPO_ROOT, "rev-parse", "--verify", "-q", `${ref || "HEAD"}^{commit}`],
    { cwd: REPO_ROOT },
  );
  if (exitCode !== 0) {
    return yield* userError(
      ref
        ? `no commit '${ref}'; omit --base to use the merge base`
        : stderr.trim() || "no commit HEAD",
    );
  }
  return stdout.trim();
});

const resolveBaseCommit = Effect.fn("arms.resolveBaseCommit")(function* (
  base: string | undefined,
): Effect.fn.Return<
  string | undefined,
  CliError.UserError,
  ChildProcessSpawner.ChildProcessSpawner
> {
  if (base === undefined) return undefined;
  return base === "" ? yield* mergeBase(REPO_ROOT) : yield* armCommit(base);
});

/** Copy tracked and unignored untracked working-tree files under `paths` into `dest`,
 *  keeping symlinks as links and preserving executable permissions. */
export const copyWorkingTree = Effect.fn("arms.copyWorkingTree")(function* (
  dest: string,
  paths: ReadonlyArray<string> = ["."],
) {
  const listed = yield* runChecked(
    "git",
    [
      "-C",
      REPO_ROOT,
      "ls-files",
      "-z",
      "--cached",
      "--others",
      "--exclude-standard",
      "--",
      ...paths,
    ],
    { cwd: REPO_ROOT },
  );
  yield* tryUser(() => {
    fs.mkdirSync(dest, { recursive: true });
    for (const rel of new Set(listed.split("\0"))) {
      if (!rel) continue;
      const src = path.join(REPO_ROOT, rel);
      let stat: fs.Stats;
      try {
        stat = fs.lstatSync(src);
      } catch {
        continue;
      }
      if (!stat.isFile() && !stat.isSymbolicLink()) continue;
      const dst = path.join(dest, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      if (stat.isSymbolicLink()) {
        fs.symlinkSync(fs.readlinkSync(src), dst);
      } else {
        fs.copyFileSync(src, dst);
        fs.chmodSync(dst, stat.mode);
      }
    }
  });
});

/** Extract `ref` (committed tree) into a fresh arm directory under `scratch/arms/`,
 *  including files `.gitattributes`'s `export-ignore` omits from installs. */
export const extractCommittedArm = Effect.fn("arms.extractCommittedArm")(function* (
  ref: string,
  scratch: string,
): Effect.fn.Return<
  string,
  CliError.UserError,
  FileSystem.FileSystem | ChildProcessSpawner.ChildProcessSpawner
> {
  const armsDir = path.join(scratch, "arms");
  const dest = yield* tryUser(() => {
    fs.mkdirSync(armsDir, { recursive: true });
    return fs.mkdtempSync(path.join(armsDir, "arm-"));
  });
  const gitDir = (yield* runChecked(
    "git",
    ["-C", REPO_ROOT, "rev-parse", "--absolute-git-dir"],
    { cwd: REPO_ROOT },
  )).trim();
  const fileSystem = yield* FileSystem.FileSystem;
  // Run `--worktree-attributes` with the empty `dest` as cwd so `.gitattributes`'s
  // `export-ignore` on `/dev/**` does not strip the arm's developer tooling.
  yield* Effect.scoped(
    Effect.gen(function* () {
      const tarDir = yield* fileSystem
        .makeTempDirectoryScoped({ directory: scratch, prefix: ".tar-" })
        .pipe(Effect.mapError(asUserError));
      const archive = path.join(tarDir, "arm.tar");
      yield* runChecked(
        "git",
        [
          `--git-dir=${gitDir}`,
          "archive",
          "--worktree-attributes",
          `--output=${archive}`,
          ref,
        ],
        { cwd: dest },
      );
      yield* runChecked("tar", ["-xf", archive, "-C", dest], { cwd: dest });
    }),
  );
  return dest;
});

/** Build `head` (snapshot of this working tree with fresh compiled TS) and optional `base`
 *  under `scratch/arms/`, fixing both commits up front and verifying each arm's launcher. */
export const chooseArms = Effect.fn("arms.chooseArms")(function* (
  base: string | undefined,
  scratch: string,
): Effect.fn.Return<
  Arms,
  CliError.UserError,
  FileSystem.FileSystem | ChildProcessSpawner.ChildProcessSpawner
> {
  // Fix both commits before either copy starts so concurrent commits never relabel an arm.
  const headCommit = yield* armCommit(null);
  const baseCommit = yield* resolveBaseCommit(base);

  const armsDir = path.join(scratch, "arms");
  const headDir = yield* tryUser(() => {
    fs.mkdirSync(armsDir, { recursive: true });
    return fs.mkdtempSync(path.join(armsDir, "arm-"));
  });
  yield* copyWorkingTree(headDir);
  yield* tryAsync(() => ensureTypescriptOutputs(headDir));
  yield* runArmLeaf(headDir, path.join(scratch, "check-head"), ["--root"]);
  const head: Arm = { directory: headDir, commit: headCommit };
  if (baseCommit === undefined) return { head };

  const baseDir = yield* extractCommittedArm(baseCommit, scratch);
  yield* runArmLeaf(baseDir, path.join(scratch, "check-base"), ["--root"]);
  return { base: { directory: baseDir, commit: baseCommit }, head };
});

/** The authored source file `arm` builds: `source` itself unless `authored` reads `base`'s copy. */
export const armSource = Effect.fn("arms.armSource")(function* (
  arms: Arms,
  arm: ArmName,
  source: string,
  authored: boolean,
) {
  if (!(authored && arm === "base") || !arms.base) return source;
  const rel = path.relative(safeRealPath(REPO_ROOT), safeRealPath(source));
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    return yield* userError("--authored needs a source inside this checkout");
  }
  const own = path.join(arms.base.directory, rel);
  yield* refreshComposition(own);
  if (!fs.existsSync(own)) {
    return yield* userError(`${rel} is not present in the base arm`);
  }
  return own;
});
