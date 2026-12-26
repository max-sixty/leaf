/**
 * Fetch and publish binary files Leaf keeps in `max-sixty/leaf-assets`.
 *
 * `.config/leaf-assets.json` pins one commit of the asset repository. Every checkout on
 * the machine shares one cached download of each revision under
 * `$XDG_CACHE_HOME/leaf-dev/leaf-assets/<revision>`, serialized by `FileLock`.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Effect, FileSystem, Path } from "effect";
import { CliError } from "effect/cli";
import { FileLock } from "../../../server/platform/file-lock.ts";
import { errorMessage } from "../../../server/platform/refusals.ts";
import { readEnv } from "../../../server/platform/util.ts";
import { userError } from "./cli.ts";
import { runChecked } from "./process.ts";
import { REPO_ROOT } from "./repo.ts";

export const ASSETS_LOCK = ".config/leaf-assets.json";
const CHANGE_REF = "refs/leaf-assets/change";

const asUserError = (cause: unknown): CliError.UserError =>
  cause instanceof CliError.UserError ? cause : userError(errorMessage(cause), cause);

interface AssetsSpec {
  readonly repository: string;
  readonly revision: string;
}

const specification = (root: string = REPO_ROOT): AssetsSpec => {
  const locked = JSON.parse(fs.readFileSync(path.join(root, ASSETS_LOCK), "utf8")) as {
    readonly repository: string;
    readonly revision: string;
  };
  return { repository: locked.repository, revision: locked.revision };
};

export const rawPrefix = (repository: string): string =>
  `https://raw.githubusercontent.com/${repository}/`;

const runGit = (args: ReadonlyArray<string>, cwd: string) =>
  runChecked("git", args, { cwd }).pipe(Effect.map((out) => out.trim()));

const assetsCacheDir = Effect.fn("leafAssets.cacheDir")(function* () {
  const xdg = yield* readEnv("XDG_CACHE_HOME");
  return path.join(xdg ?? path.join(os.homedir(), ".cache"), "leaf-dev", "leaf-assets");
});

const downloadAssets = Effect.fn("leafAssets.download")(function* (
  repository: string,
  revision: string,
  target: string,
) {
  const files = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const url = `https://github.com/${repository}.git`;

  yield* Effect.scoped(
    Effect.gen(function* () {
      const raw = yield* files
        .makeTempDirectoryScoped({ directory: pathService.dirname(target) })
        .pipe(Effect.mapError(asUserError));
      const payload = pathService.join(raw, "payload");
      const gitDir = pathService.join(raw, "repository.git");
      const archive = pathService.join(raw, "assets.tar");
      fs.mkdirSync(payload, { recursive: true });
      yield* runGit(["init", "--bare", gitDir], raw);
      yield* runGit(["fetch", "--depth", "1", url, revision], gitDir);
      yield* runGit(
        [
          "-c",
          `core.attributesFile=${os.devNull}`,
          "-c",
          "core.autocrlf=false",
          "archive",
          "--worktree-attributes",
          `--output=${archive}`,
          revision,
        ],
        gitDir,
      );
      yield* runChecked("tar", ["-xf", archive, "-C", payload], { cwd: raw });
      yield* Effect.try({
        try: () => fs.renameSync(payload, target),
        catch: asUserError,
      });
    }),
  ).pipe(
    Effect.mapError((err) =>
      userError(`could not fetch ${url} at ${revision}: ${err.message}`, err),
    ),
  );
});

/** Return the cached tree of the revision the checkout at `root` pins. */
export const pinnedAssets = Effect.fn("leafAssets.pinnedAssets")(function* (
  root: string = REPO_ROOT,
) {
  const { repository, revision } = yield* Effect.try({
    try: () => specification(root),
    catch: asUserError,
  });
  const cacheDir = yield* assetsCacheDir();
  const target = path.join(cacheDir, revision);
  if (fs.statSync(target, { throwIfNoEntry: false })?.isDirectory()) {
    return target;
  }
  fs.mkdirSync(cacheDir, { recursive: true });
  const fileLock = yield* FileLock;
  yield* fileLock
    .withLock(path.join(cacheDir, `${revision}.lock`), () =>
      Effect.gen(function* () {
        if (fs.statSync(target, { throwIfNoEntry: false })?.isDirectory()) return;
        yield* downloadAssets(repository, revision, target);
      }),
    )
    .pipe(Effect.mapError(asUserError));
  return target;
});

/** The checkout holding `target` whose `.config/leaf-assets.json` pins its assets. */
export const assetsCheckout = (target: string): string | null => {
  let current = path.dirname(path.resolve(target));
  while (true) {
    if (
      fs.statSync(path.join(current, ASSETS_LOCK), { throwIfNoEntry: false })?.isFile()
    ) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
};

/** Where the pinned assets hold `target`, or `null` outside any asset-pinned checkout. */
export const pinnedCopy = Effect.fn("leafAssets.pinnedCopy")(function* (
  target: string,
) {
  const checkout = assetsCheckout(target);
  if (checkout === null) return null;
  const cached = yield* pinnedAssets(checkout);
  return path.join(cached, path.relative(checkout, path.resolve(target)));
});

/** Clone `max-sixty/leaf-assets` into `staging` checked out at the pinned revision. */
export const cloneAssets = Effect.fn("leafAssets.clone")(function* (
  staging: string,
  root: string = REPO_ROOT,
) {
  const { repository, revision } = yield* Effect.try({
    try: () => specification(root),
    catch: asUserError,
  });
  const dest = path.join(staging, "leaf-assets");
  yield* runGit(
    ["clone", "--depth", "1", `https://github.com/${repository}.git`, dest],
    staging,
  );
  yield* runGit(["fetch", "--depth", "1", "origin", revision], dest);
  yield* runGit(["checkout", "--detach", revision], dest);
  return dest;
});

/** Clone pinned assets into `staging` with each named directory's direct files replaced. */
export const stageAssets = Effect.fn("leafAssets.stage")(function* (
  directories: Readonly<Record<string, Readonly<Record<string, Uint8Array>>>>,
  staging: string,
  root: string = REPO_ROOT,
) {
  const checkout = yield* cloneAssets(staging, root);
  for (const [directory, files] of Object.entries(directories)) {
    const target = path.join(checkout, directory);
    fs.mkdirSync(target, { recursive: true });
    for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
      if (entry.isFile() && !Object.hasOwn(files, entry.name)) {
        fs.unlinkSync(path.join(target, entry.name));
      }
    }
    for (const [name, content] of Object.entries(files)) {
      fs.writeFileSync(path.join(target, name), content);
    }
  }
  return checkout;
});

const replayChange = Effect.fn("leafAssets.replay")(function* (
  clonePath: string,
  branch: string,
) {
  yield* runGit(["fetch", "--depth", "1", "origin", branch], clonePath);
  yield* runGit(["checkout", "--detach", "FETCH_HEAD"], clonePath);
  const raw = yield* runChecked(
    "git",
    ["diff", "--name-status", "--no-renames", "-z", `${CHANGE_REF}^`, CHANGE_REF],
    { cwd: clonePath },
  );
  const fields = raw.split("\0").slice(0, -1);
  const kept: Array<string> = [];
  const removed: Array<string> = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    if (fields[i] === "D") removed.push(fields[i + 1]!);
    else kept.push(fields[i + 1]!);
  }
  if (kept.length > 0) {
    yield* runGit(["checkout", CHANGE_REF, "--", ...kept], clonePath);
  }
  if (removed.length > 0) {
    yield* runGit(["rm", "-q", "--ignore-unmatch", "--", ...removed], clonePath);
  }
  if ((yield* runGit(["status", "--porcelain"], clonePath)).length > 0) {
    yield* runGit(["commit", "-C", CHANGE_REF], clonePath);
  }
});

/** Commit, replay onto remote head, push, and advance `.config/leaf-assets.json` + README. */
export const publishAssets = Effect.fn("leafAssets.publish")(function* (
  clonePath: string,
  message: string,
  root: string = REPO_ROOT,
) {
  const { repository, revision: pinned } = yield* Effect.try({
    try: () => specification(root),
    catch: asUserError,
  });
  const branch = (yield* runGit(
    ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"],
    clonePath,
  )).replace(/^origin\//, "");
  yield* runGit(["add", "-A"], clonePath);
  if ((yield* runGit(["status", "--porcelain"], clonePath)).length > 0) {
    yield* runGit(["commit", "-m", message], clonePath);
    yield* runGit(["update-ref", CHANGE_REF, "HEAD"], clonePath);
  }
  if ((yield* runGit(["for-each-ref", CHANGE_REF], clonePath)).length > 0) {
    yield* replayChange(clonePath, branch);
  }
  const revision = yield* runGit(["rev-parse", "HEAD"], clonePath);
  if (revision !== pinned) {
    yield* runGit(["push", "origin", `HEAD:refs/heads/${branch}`], clonePath);
  }
  const lockPath = path.join(root, ASSETS_LOCK);
  const locked = JSON.parse(fs.readFileSync(lockPath, "utf8")) as Record<
    string,
    unknown
  >;
  locked["revision"] = revision;
  fs.writeFileSync(lockPath, `${JSON.stringify(locked, null, 2)}\n`, "utf8");
  const readmePath = path.join(root, "README.md");
  const readme = fs.readFileSync(readmePath, "utf8");
  const pattern = new RegExp(
    `(${RegExp.escape(rawPrefix(repository))})[0-9a-f]{40}/`,
    "g",
  );
  fs.writeFileSync(readmePath, readme.replace(pattern, `$1${revision}/`), "utf8");
  return revision;
});
