/**
 * Input discovery, TypeScript compilation, and file-stamp snapshots for `leaf-dev preview`.
 *
 * Resolves every authored, package, server, and worker input a preview follows,
 * excludes compiled `.js` siblings of `.ts` sources so compiling never re-triggers
 * a refresh, and snapshots file stamps across those paths and trees for the 1 s loop.
 */
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Effect, FileSystem, Path } from "effect";
import type { CliError } from "effect/cli";
import type { ChildProcessSpawner } from "effect/process";
import { FileLock } from "../../../../server/platform/file-lock.ts";
import { readEnv } from "../../../../server/platform/util.ts";
import { filesIdentity } from "../../../../server/serving/runtime.ts";
import { readPackageFiles } from "../../../../server/source/layer.ts";
import {
  collectImportedSheets,
  KERNEL_ASSET_FILES,
  readPackageBytes,
} from "../../../../server/source/layer-sheets.ts";
import { STAGED_NAME_RE } from "../../../../server/storage/files.ts";
import { tryAsync, tryUser, userError } from "../../lib/cli.ts";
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
  safeRealPath,
  sourceManifest,
  sourceManifestCandidates,
  walkFiles,
  withSuffix,
} from "../../lib/page-fixtures.ts";
import { REPO_ROOT } from "../../lib/repo.ts";

const SKIP_DIRS = new Set([".git", "node_modules", "__pycache__", ".venv"]);

const isInside = (child: string, parent: string): boolean => {
  const rel = path.relative(parent, child);
  return rel.length > 0 && !rel.startsWith("..") && !path.isAbsolute(rel);
};

// --- TypeScript compilation (`build/typescript.mjs`) ---

interface TypescriptBuildModule {
  readonly typescriptModules: (directory?: string) => Promise<Array<string>>;
  readonly writeTypescriptOutputs: (
    directory?: string,
    options?: { readonly allowOverwrite?: boolean },
  ) => Promise<void>;
}

const loadTypescriptBuild: Effect.Effect<TypescriptBuildModule, CliError.UserError> =
  Effect.gen(function* () {
    const envPath = yield* readEnv("LEAF_TYPESCRIPT_BUILD");
    const buildPath = envPath || path.join(REPO_ROOT, "build", "typescript.mjs");
    return yield* tryAsync(
      () => import(pathToFileURL(buildPath).href) as Promise<TypescriptBuildModule>,
    ).pipe(
      Effect.mapError((err) =>
        userError(`could not load ${buildPath}: ${err.message}`, err),
      ),
    );
  });

/** Compile changed `.ts` modules in `runtime` to their sibling `.js` files. */
export const compileTypescript = (
  runtime: string = REPO_ROOT,
): Effect.Effect<void, CliError.UserError> =>
  Effect.gen(function* () {
    if (!isFile(path.join(runtime, "build", "typescript.mjs"))) return;
    const mod = yield* loadTypescriptBuild;
    yield* tryAsync(() =>
      mod.writeTypescriptOutputs(runtime, { allowOverwrite: true }),
    );
  });

/** Resolved `.ts` source modules that `build/typescript.mjs` compiles in `runtime`. */
const typescriptModules = (
  runtime: string = REPO_ROOT,
): Effect.Effect<Array<string>, CliError.UserError> =>
  Effect.gen(function* () {
    if (!isFile(path.join(runtime, "build", "typescript.mjs"))) return [];
    const mod = yield* loadTypescriptBuild;
    return yield* tryAsync(async () =>
      (await mod.typescriptModules(runtime)).map((rel) =>
        safeRealPath(path.join(runtime, rel)),
      ),
    );
  });

/**
 * Code, schemas, and manifests loaded by Bun (`server/` and `dev/ts/`), which a
 * server restart alone cannot refresh.
 */
export const workerInputs = (runtime: string): Array<string> => {
  const resolved = safeRealPath(runtime);
  const probesDir = path.join(resolved, "server", "render", "render-probes");
  const vendorDir = path.join(resolved, "server", "vendor");
  const serverFiles = walkFiles(path.join(resolved, "server")).filter((file) => {
    if (isInside(file, probesDir) || isInside(file, vendorDir)) return false;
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
  const resolved = safeRealPath(runtime);
  const files = new Map<string, Uint8Array>();
  for (const full of workerInputs(resolved)) {
    const rel = path.relative(resolved, full).split(path.sep).join("/");
    files.set(rel, readFileSync(full));
  }
  return filesIdentity(files);
};

const readTreePaths = (
  root: string,
  names: ReadonlyArray<string>,
  dirs: ReadonlyArray<string>,
): Effect.Effect<Array<string>, never, FileSystem.FileSystem | Path.Path> =>
  isDir(root)
    ? readPackageFiles(root, names, dirs).pipe(
        Effect.map((rels) => rels.map((rel) => safeRealPath(path.join(root, rel)))),
        Effect.orElseSucceed(() => [] as Array<string>),
      )
    : Effect.succeed([]);

/** Browser runtime, compiled kernel, render probes, and server/worker code inputs. */
const payloadServerInputs = (
  runtime: string,
): Effect.Effect<Array<string>, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const resolved = safeRealPath(runtime);
    const browserSource = yield* readTreePaths(
      path.join(resolved, "browser"),
      ["leaf.js"],
      ["runtime", "vendor"],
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
    ).pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<string>));
    const files = new Map<string, Uint8Array>();
    for (const rel of rels) {
      const full = path.join(browserDir, rel);
      if (isFile(full)) files.set(rel, readFileSync(full));
    }
    yield* collectImportedSheets(browserDir, files).pipe(Effect.ignore);
    return [...files.keys()].map((rel) => safeRealPath(path.join(browserDir, rel)));
  });

const readPackageInputPaths = (
  pkgRoot: string,
): Effect.Effect<Array<string>, never, FileSystem.FileSystem | Path.Path> =>
  readPackageBytes(pkgRoot).pipe(
    Effect.map(({ bytes }) =>
      [...bytes.keys()].map((rel) => safeRealPath(path.join(pkgRoot, rel))),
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
    const resolvedRuntime = safeRealPath(runtime);
    const runtimeBrowser = safeRealPath(path.join(resolvedRuntime, "browser"));
    const resolvedRoots = new Set(roots.map(safeRealPath));

    const pkgPaths: Array<string> = [...(yield* readKernelAssetPaths(runtimeBrowser))];
    for (const root of roots) {
      if (safeRealPath(root) === runtimeBrowser) continue;
      pkgPaths.push(...(yield* readPackageInputPaths(root)));
    }

    const tsSources = yield* typescriptModules(resolvedRuntime);
    const compiledSiblings = new Set(tsSources.map((p) => withSuffix(p, ".js")));
    const serverInputs = yield* payloadServerInputs(resolvedRuntime);
    const layer = new Set<string>();
    for (const p of [...pkgPaths, ...tsSources, ...serverInputs]) {
      if (!compiledSiblings.has(p)) layer.add(p);
    }

    const manifest = sourceManifest(source);
    const sharedMediaManifest = mediaManifest(source);
    const companions = pageFiles(source);
    const media = yield* mediaSource(source);
    const checkout = assetsCheckout(source);
    const cacheDir = safeRealPath(yield* assetsCacheDir());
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

    const mediaInsideCache =
      safeRealPath(media) === cacheDir || isInside(safeRealPath(media), cacheDir);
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
    const page = new Set(pageCandidates.map(safeRealPath));

    const discovering = new Set(
      [
        ...composedTrees,
        companions,
        path.join(path.dirname(source), "media"),
        ...sharedMedia,
      ].map(safeRealPath),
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
      trees: new Set<string>([...trees].map(safeRealPath)),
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
    if (isInside(file, tree)) return true;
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
