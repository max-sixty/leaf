/**
 * Input discovery and file-stamp snapshots for `leaf-dev preview`.
 *
 * Resolves every authored, package, server, and worker input a preview follows
 * (mapping served `.js` module names back to their on-disk `.ts` sources), and
 * snapshots file stamps across those paths and trees for the 1 s loop.
 */
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { Effect, FileSystem, Path } from "effect";
import type { CliError } from "effect/cli";
import type { ChildProcessSpawner } from "effect/process";
import { FileLock } from "../../../../server/platform/file-lock.ts";
import { filesIdentity } from "../../../../server/serving/runtime.ts";
import { readPackageFiles } from "../../../../server/source/layer.ts";
import {
  collectImportedSheets,
  KERNEL_ASSET_FILES,
  readPackageBytes,
} from "../../../../server/source/layer-sheets.ts";
import { isWithinDir, STAGED_NAME_RE } from "../../../../server/storage/files.ts";
import { tryUser } from "../../lib/cli.ts";
import { ASSETS_LOCK, assetsCacheDir, assetsCheckout } from "../../lib/leaf-assets.ts";
import {
  captureFile,
  compositionInputs,
  dataCompanion,
  dataFile,
  DEFAULT_PACKAGES,
  isDir,
  isFile,
  mediaManifest,
  mediaSource,
  pageFiles,
  sourceManifest,
  sourceManifestCandidates,
  walkFiles,
} from "../../lib/page-fixtures.ts";
import { resolvePath, toPosix } from "../../lib/paths.ts";

const SKIP_DIRS = new Set([".git", "node_modules", "__pycache__", ".venv"]);

const onDiskPath = (file: string): string =>
  !isFile(file) && file.endsWith(".js") && isFile(`${file.slice(0, -3)}.ts`)
    ? `${file.slice(0, -3)}.ts`
    : file;

/**
 * Code, schemas, and manifests loaded by Bun (`server/` and `dev/ts/`), which a
 * server restart alone cannot refresh.
 */
export const workerInputs = (runtime: string): Array<string> => {
  const resolved = resolvePath(runtime);
  const probesDir = path.join(resolved, "server", "render", "render-probes");
  const vendorDir = path.join(resolved, "server", "vendor");
  const serverFiles = walkFiles(path.join(resolved, "server")).filter((file) => {
    if (isWithinDir(file, probesDir) || isWithinDir(file, vendorDir)) return false;
    if (file.endsWith(".test.ts")) return false;
    return file.endsWith(".ts") || file.endsWith(".js") || file.endsWith(".json");
  });
  const devFiles = walkFiles(path.join(resolved, "dev", "ts")).filter(
    (file) => file.endsWith(".ts") && !file.endsWith(".test.ts"),
  );
  const fixed = [
    path.join(resolved, "browser", "registry.json"),
    path.join(resolved, "browser", "runtime", "kernel-registry.json"),
    path.join(resolved, "dev", "tsconfig.json"),
    path.join(resolved, "package.json"),
    path.join(resolved, "pnpm-lock.yaml"),
  ].filter(isFile);
  return [...new Set([...serverFiles, ...devFiles, ...fixed])].sort();
};

export const workerIdentity = (runtime: string): string => {
  const resolved = resolvePath(runtime);
  const files = new Map<string, Uint8Array>();
  for (const full of workerInputs(resolved)) {
    const rel = toPosix(path.relative(resolved, full));
    files.set(rel, readFileSync(full));
  }
  return filesIdentity(files);
};

const readTreePaths = (
  root: string,
  names: ReadonlyArray<string>,
  dirs: ReadonlyArray<string>,
  options?: { readonly shipped?: boolean },
): Effect.Effect<Array<string>, never, FileSystem.FileSystem | Path.Path> =>
  isDir(root)
    ? readPackageFiles(root, names, dirs, options).pipe(
        Effect.map((rels) =>
          rels.map((rel) => resolvePath(onDiskPath(path.join(root, rel)))),
        ),
        Effect.orElseSucceed(() => [] as Array<string>),
      )
    : Effect.succeed([]);

/** Browser runtime, compiled kernel, render probes, and server/worker code inputs. */
const payloadServerInputs = (
  runtime: string,
): Effect.Effect<Array<string>, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const resolved = resolvePath(runtime);
    const browserSource = yield* readTreePaths(
      path.join(resolved, "browser"),
      ["leaf.js"],
      ["runtime", "vendor"],
      { shipped: true },
    );
    const kernel = yield* readTreePaths(
      path.join(resolved, "dist", "kernel"),
      ["leaf.js"],
      ["runtime"],
    );
    const probes = yield* readTreePaths(
      path.join(resolved, "server", "render"),
      [],
      ["render-probes"],
    );
    return [...workerInputs(resolved), ...browserSource, ...kernel, ...probes];
  });

const readKernelAssetPaths = (
  browserDir: string,
): Effect.Effect<Array<string>, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    if (!isDir(browserDir)) return [];
    const rels = yield* readPackageFiles(
      browserDir,
      [...KERNEL_ASSET_FILES, "registry.json"],
      ["widgets"],
      { shipped: true },
    ).pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<string>));
    const files = new Map<string, Uint8Array>();
    for (const rel of rels) {
      const full = onDiskPath(path.join(browserDir, rel));
      if (isFile(full)) files.set(rel, readFileSync(full));
    }
    yield* collectImportedSheets(browserDir, files).pipe(Effect.ignore);
    return [...files.keys()].map((rel) =>
      resolvePath(onDiskPath(path.join(browserDir, rel))),
    );
  });

const readPackageInputPaths = (
  pkgRoot: string,
  shipped: boolean,
): Effect.Effect<Array<string>, never, FileSystem.FileSystem | Path.Path> =>
  readPackageBytes(pkgRoot, shipped ? { shipped: true } : undefined).pipe(
    Effect.map(({ bytes }) =>
      [...bytes.keys()].map((rel) => resolvePath(onDiskPath(path.join(pkgRoot, rel)))),
    ),
    Effect.orElseSucceed(() => [] as Array<string>),
  );

export interface Watched {
  readonly paths: ReadonlySet<string>;
  readonly trees: ReadonlySet<string>;
}

/**
 * Compute all inputs one preview follows (`paths`) and the directories where new
 * files may arrive (`trees`).
 */
export const watchPaths = (
  source: string,
  runtime: string,
  roots: ReadonlyArray<string>,
): Effect.Effect<
  Watched,
  CliError.UserError,
  FileSystem.FileSystem | Path.Path | FileLock | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const resolvedRuntime = resolvePath(runtime);
    const runtimeBrowser = resolvePath(path.join(resolvedRuntime, "browser"));
    const runtimePackages = resolvePath(path.join(resolvedRuntime, "packages"));
    const resolvedRoots = new Set(roots.map(resolvePath));

    const pkgPaths: Array<string> = [...(yield* readKernelAssetPaths(runtimeBrowser))];
    for (const root of roots) {
      const resolvedRoot = resolvePath(root);
      if (resolvedRoot === runtimeBrowser) continue;
      pkgPaths.push(
        ...(yield* readPackageInputPaths(
          root,
          path.dirname(resolvedRoot) === runtimePackages,
        )),
      );
    }

    const serverInputs = yield* payloadServerInputs(resolvedRuntime);
    const layer = new Set<string>([...pkgPaths, ...serverInputs]);

    const manifest = sourceManifest(source);
    const sharedMediaManifest = mediaManifest(source);
    const companions = pageFiles(source);
    const media = yield* mediaSource(source);
    const checkout = assetsCheckout(source);
    const cacheDir = resolvePath(yield* assetsCacheDir());
    const [composed, composedTrees] = yield* compositionInputs(source);
    const sharedMedia =
      sharedMediaManifest !== null && isFile(sharedMediaManifest)
        ? [path.join(path.dirname(sharedMediaManifest), "media")]
        : [];
    const { captures } = yield* tryUser(() => dataCompanion(source));
    const capturePaths: Array<string> = [];
    for (const spec of Object.values(captures)) {
      if (spec.asset === undefined) {
        capturePaths.push(yield* captureFile(source, spec));
      }
    }

    const mediaInsideCache = isWithinDir(resolvePath(media), cacheDir);
    const pageCandidates: Array<string> = [
      source,
      dataFile(source),
      ...capturePaths,
      ...composed,
      ...composedTrees,
      companions,
      ...walkFiles(companions),
      ...sourceManifestCandidates(source),
      manifest ?? DEFAULT_PACKAGES,
      ...(mediaInsideCache ? [] : walkFiles(media)),
      ...(checkout !== null ? [path.join(checkout, ASSETS_LOCK)] : []),
      path.join(path.dirname(source), "media"),
      ...sharedMedia,
    ];
    const page = new Set(pageCandidates.map(resolvePath));

    const discovering = new Set(
      [
        ...composedTrees,
        companions,
        path.join(path.dirname(source), "media"),
        ...sharedMedia,
      ].map(resolvePath),
    );

    const trees = new Set<string>([
      ...resolvedRoots,
      path.join(resolvedRuntime, "server"),
      path.join(resolvedRuntime, "dev", "ts"),
      ...pkgPaths.map((p) => path.dirname(p)),
      ...discovering,
    ]);

    return {
      paths: new Set<string>([...layer, ...page]),
      trees: new Set<string>([...trees].map(resolvePath)),
    };
  });

const fileStamp = (target: string): string | null => {
  try {
    const info = statSync(target, { bigint: true });
    if (!info.isFile()) return null;
    return `${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}`;
  } catch {
    return null;
  }
};

export const snapshotWatched = (watched: Watched): Map<string, string> => {
  const stamps = new Map<string, string>();
  const recordFile = (full: string): void => {
    if (STAGED_NAME_RE.test(path.basename(full)) || stamps.has(full)) return;
    const stamp = fileStamp(full);
    if (stamp !== null) stamps.set(full, stamp);
  };
  for (const p of watched.paths) recordFile(p);
  for (const tree of watched.trees) {
    for (const full of walkFiles(tree)) {
      const parts = path.relative(tree, full).split(path.sep);
      if (parts.some((part) => SKIP_DIRS.has(part))) continue;
      recordFile(full);
    }
  }
  return stamps;
};

export const diffSnapshots = (
  previous: ReadonlyMap<string, string>,
  current: ReadonlyMap<string, string>,
): Set<string> => {
  const changed = new Set<string>();
  for (const [file, stamp] of current) {
    if (previous.get(file) !== stamp) changed.add(file);
  }
  for (const file of previous.keys()) {
    if (!current.has(file)) changed.add(file);
  }
  return changed;
};

const isWatched = (file: string, watched: Watched): boolean => {
  if (watched.paths.has(file)) return true;
  for (const tree of watched.trees) {
    if (isWithinDir(file, tree)) return true;
  }
  return false;
};

/**
 * Carry `snapshot` across a rebuilt `Watched` set without swallowing creations
 * or deletions that happened inside previously watched inputs during a refresh.
 */
export const reconcileSnapshot = (
  snapshot: Map<string, string>,
  previous: Watched,
  rebuilt: Watched,
): void => {
  for (const key of [...snapshot.keys()]) {
    if (!isWatched(key, rebuilt)) snapshot.delete(key);
  }
  const addedTrees = new Set<string>();
  for (const tree of rebuilt.trees) {
    if (!previous.trees.has(tree)) addedTrees.add(tree);
  }
  const addedPaths = new Set<string>();
  for (const p of rebuilt.paths) {
    if (!isWatched(p, previous)) addedPaths.add(p);
  }
  if (addedTrees.size === 0 && addedPaths.size === 0) return;
  const added = snapshotWatched({ paths: addedPaths, trees: addedTrees });
  for (const [key, stamp] of added) {
    if (!snapshot.has(key) && !isWatched(key, previous)) {
      snapshot.set(key, stamp);
    }
  }
};
