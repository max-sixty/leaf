/**
 * Canonical versioned Leaf arms, `--base` commit resolution, working-tree/committed
 * checkout extraction, and scrubbed subprocess environment shared across `leaf-dev`
 * commands (`placement`, `preview`, `stills`, `probe`, `words`).
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { Effect, FileSystem, Option } from "effect";
import { type CliError, Flag } from "effect/cli";
import type { ChildProcessSpawner } from "effect/process";
import { ensureTypescriptOutputs } from "../../../build/typescript.mjs";
import { HARNESS_IDENTITY_ENV_VARS } from "../../../server/platform/env.ts";
import { accountHomeDir } from "../../../server/platform/fs-ops.ts";
import { BROWSER_EXECUTABLE_VAR } from "../../../server/platform/playwright.ts";
import { asUserError, tryAsync, tryUser, userError } from "./cli.ts";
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

export const armEntries = (arms: Arms): ReadonlyArray<readonly [ArmName, Arm]> =>
  arms.base
    ? [
        ["base", arms.base],
        ["head", arms.head],
      ]
    : [["head", arms.head]];

export const describeArms = (
  arms: Arms | Readonly<Record<string, string>>,
): string => {
  if ("head" in arms && typeof arms.head === "object" && arms.head !== null) {
    return armEntries(arms as Arms)
      .map(([name, arm]) => `${name} ${arm.commit.slice(0, 10)}`)
      .join(" vs ");
  }
  return Object.entries(arms as Readonly<Record<string, string>>)
    .map(([name, commit]) => `${name} ${commit.slice(0, 10)}`)
    .join(" vs ");
};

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

const isUnderRoot = (entry: string, root: string): boolean => {
  if (!entry) return false;
  const rel = path.relative(root, path.resolve(entry));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};

const isLeafBinDir = (entry: string): boolean => {
  if (!entry) return false;
  try {
    return fs
      .statSync(path.join(path.dirname(entry), "skills", "leaf"))
      .isDirectory();
  } catch {
    return false;
  }
};

/** This process's environment scrubbed of any parent agent session identity or checkout paths. */
export const armEnvironment = (
  extra: Readonly<Record<string, string | undefined>> = {},
  options?: { readonly root?: string; readonly payload?: string },
): Record<string, string> => {
  const root = options?.root ?? REPO_ROOT;
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(Bun.env)) {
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
    if (key !== "PATH" && value.includes(root)) continue;
    env[key] = value;
  }
  if (!(BROWSER_EXECUTABLE_VAR in env)) {
    const exe = headlessShellExecutable();
    if (exe !== undefined) env[BROWSER_EXECUTABLE_VAR] = exe;
  }
  env["LEAF_RENDER_VIEWPORT"] ??= "fixed";
  env["UV_CACHE_DIR"] ??= path.join(accountHomeDir(), ".cache", "uv");
  const venv = Bun.env["VIRTUAL_ENV"];
  const venvBin = venv ? path.join(venv, "bin") : undefined;
  const cleanPath = (env["PATH"] ?? "")
    .split(path.delimiter)
    .filter(
      (entry) =>
        entry.length > 0 &&
        entry !== venvBin &&
        !isUnderRoot(entry, root) &&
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
  const output = `${result.stdout}${result.stderr}`.trim();
  const detail = output
    ? `leaf ${args.join(" ")} exited ${result.exitCode}:\n${output}`
    : `leaf ${args.join(" ")} exited ${result.exitCode}`;
  return yield* userError(detail);
});

/** Resolve `ref` (default `HEAD`) to a 40-char commit SHA in `root`. */
export const armCommit = Effect.fn("arms.armCommit")(function* (
  ref?: string | null,
  root: string = REPO_ROOT,
) {
  const { stdout, stderr, exitCode } = yield* runProcess(
    "git",
    ["-C", root, "rev-parse", "--verify", "-q", `${ref || "HEAD"}^{commit}`],
    { cwd: root },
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

/** Resolve an optional `--base` value (`undefined` -> none, `""` -> merge base, `REF` -> commit). */
const resolveBaseCommit = Effect.fn("arms.resolveBaseCommit")(function* (
  base: string | Option.Option<string> | undefined,
  root: string = REPO_ROOT,
): Effect.fn.Return<
  string | undefined,
  CliError.UserError,
  ChildProcessSpawner.ChildProcessSpawner
> {
  const raw = Option.isOption(base) ? Option.getOrUndefined(base) : base;
  if (raw === undefined) return undefined;
  return raw === "" ? yield* mergeBase(root) : yield* armCommit(raw, root);
});

/** Copy tracked and unignored untracked working-tree files under `paths` into `dest`,
 *  keeping symlinks as links and preserving executable permissions. */
const copyWorkingTree = Effect.fn("arms.copyWorkingTree")(function* (
  dest: string,
  paths: ReadonlyArray<string> = ["."],
  root: string = REPO_ROOT,
) {
  const listed = yield* runChecked(
    "git",
    [
      "-C",
      root,
      "ls-files",
      "-z",
      "--cached",
      "--others",
      "--exclude-standard",
      "--",
      ...paths,
    ],
    { cwd: root },
  );
  yield* tryUser(() => {
    fs.mkdirSync(dest, { recursive: true });
    for (const rel of new Set(listed.split("\0"))) {
      if (!rel) continue;
      const src = path.join(root, rel);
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
  options?: {
    readonly root?: string;
    readonly paths?: ReadonlyArray<string>;
  },
): Effect.fn.Return<
  string,
  CliError.UserError,
  FileSystem.FileSystem | ChildProcessSpawner.ChildProcessSpawner
> {
  const root = options?.root ?? REPO_ROOT;
  const armsDir = path.join(scratch, "arms");
  const dest = yield* tryUser(() => {
    fs.mkdirSync(armsDir, { recursive: true });
    return fs.mkdtempSync(path.join(armsDir, "arm-"));
  });
  const gitDir = (yield* runChecked(
    "git",
    ["-C", root, "rev-parse", "--absolute-git-dir"],
    { cwd: root },
  )).trim();
  const present =
    options?.paths && options.paths.length > 0 && options.paths[0] !== "."
      ? (yield* runChecked(
          "git",
          ["-C", root, "ls-tree", "--name-only", ref, ...options.paths],
          { cwd: root },
        ))
          .split(/\s+/)
          .filter(Boolean)
      : [];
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
          ...present,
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
  base: string | Option.Option<string> | undefined,
  scratch: string,
  options?: {
    readonly root?: string;
    readonly paths?: ReadonlyArray<string>;
    readonly ensureTypescript?: boolean;
    readonly verifyLauncher?: boolean;
  },
): Effect.fn.Return<
  Arms,
  CliError.UserError,
  FileSystem.FileSystem | ChildProcessSpawner.ChildProcessSpawner
> {
  const root = options?.root ?? REPO_ROOT;
  const paths = options?.paths ?? ["."];
  const verify = options?.verifyLauncher ?? true;
  const compileTs = options?.ensureTypescript ?? true;

  // Fix both commits before either copy starts so concurrent commits never relabel an arm.
  const headCommit = yield* armCommit(null, root);
  const baseCommit = yield* resolveBaseCommit(base, root);

  const armsDir = path.join(scratch, "arms");
  const headDir = yield* tryUser(() => {
    fs.mkdirSync(armsDir, { recursive: true });
    return fs.mkdtempSync(path.join(armsDir, "arm-"));
  });
  yield* copyWorkingTree(headDir, paths, root);
  if (compileTs) {
    yield* tryAsync(() => ensureTypescriptOutputs(headDir));
  }
  if (verify) {
    yield* runArmLeaf(headDir, path.join(scratch, "check-head"), ["--root"]);
  }
  const head: Arm = { directory: headDir, commit: headCommit };
  if (baseCommit === undefined) return { head };

  const baseDir = yield* extractCommittedArm(baseCommit, scratch, { root, paths });
  if (verify) {
    yield* runArmLeaf(baseDir, path.join(scratch, "check-base"), ["--root"]);
  }
  return { base: { directory: baseDir, commit: baseCommit }, head };
});

/** The authored source file `arm` builds: `source` itself unless `authored` reads `base`'s copy. */
export const armSource = Effect.fn("arms.armSource")(function* (
  arms: Arms,
  arm: ArmName,
  source: string,
  authored: boolean,
  root: string = REPO_ROOT,
) {
  if (!(authored && arm === "base") || !arms.base) return source;
  const rel = path.relative(safeRealPath(root), safeRealPath(source));
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    return yield* userError("--authored needs a source inside this checkout");
  }
  const own = path.join(arms.base.directory, rel);
  if (!fs.existsSync(own)) {
    yield* refreshComposition(own);
  }
  return own;
});
