/**
 * Input discovery and native filesystem subscriptions for `leaf-dev preview`.
 *
 * Resolves every authored, package, server, and worker input a preview follows,
 * excludes compiled `.js` siblings of `.ts` sources so compiling never re-triggers
 * the watcher, and delegates native watching, settle, directory-replacement re-arming,
 * and silent-watch fallback to `server/serving/page-inputs.ts:openWatchFeed`.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { Clock, Duration, Effect, Equal, Exit, FileSystem, Path, Scope } from "effect";
import type { ChildProcessSpawner } from "effect/process";
import { FileLock } from "../../../../server/platform/file-lock.ts";
import {
  openWatchFeed,
  WATCH_FALLBACK_INTERVAL,
} from "../../../../server/serving/page-inputs.ts";
import { filesIdentity } from "../../../../server/serving/runtime.ts";
import { readPackageFiles } from "../../../../server/source/layer.ts";
import {
  collectImportedSheets,
  KERNEL_ASSET_FILES,
  readPackageBytes,
} from "../../../../server/source/layer-sheets.ts";
import { STAGED_NAME_RE } from "../../../../server/storage/files.ts";
import {
  ASSETS_LOCK,
  assetsCacheDir,
  assetsCheckout,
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
  type PreviewError,
  safeRealPath,
  sourceManifest,
  sourceManifestCandidates,
  toPreviewError,
  typescriptModules,
  walkFiles,
  withSuffix,
} from "./fixtures.ts";

/** Idle wake-up interval at which a preview checks its server and owning session. */
const WATCH_INTERVAL_MS = Duration.toMillis(WATCH_FALLBACK_INTERVAL);
const WATCH_COALESCE_MS = 20;
const SKIP_DIRS = new Set([".git", "node_modules", "__pycache__", ".venv"]);

const isInside = (child: string, parent: string): boolean => {
  const rel = path.relative(parent, child);
  return rel.length > 0 && !rel.startsWith("..") && !path.isAbsolute(rel);
};

const parentsOf = (filePath: string): Array<string> => {
  const parents: Array<string> = [];
  let current = path.dirname(filePath);
  while (true) {
    parents.push(current);
    const next = path.dirname(current);
    if (next === current) break;
    current = next;
  }
  return parents;
};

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

export class Watched {
  readonly roots: ReadonlyArray<string>;
  readonly paths: ReadonlySet<string>;
  readonly trees: ReadonlySet<string>;

  constructor(
    roots: ReadonlyArray<string>,
    paths: ReadonlySet<string>,
    trees: ReadonlySet<string>,
  ) {
    this.roots = roots;
    this.paths = paths;
    this.trees = trees;
  }

  relevant(changedPath: string): boolean {
    if (this.paths.has(changedPath)) return true;
    if (this.trees.has(changedPath)) return true;
    for (const parent of parentsOf(changedPath)) {
      if (this.trees.has(parent)) return true;
    }
    return false;
  }
}

/**
 * Compute all inputs one preview follows (`paths`), the directories where new files
 * may arrive (`trees`), and the deduplicated subscribed `roots`.
 */
export const watchPaths = (
  source: string,
  runtime: string,
  roots: ReadonlyArray<string>,
): Effect.Effect<
  Watched,
  PreviewError,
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
    const cacheDir = safeRealPath(yield* assetsCacheDir);
    const [composed, composedTrees] = yield* compositionInputs(source);
    const sharedMedia =
      sharedMediaManifest !== null && isFile(sharedMediaManifest)
        ? [path.join(path.dirname(sharedMediaManifest), "media")]
        : [];
    const { captures } = yield* Effect.try({
      try: () => dataCompanion(source),
      catch: toPreviewError,
    });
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

    const holders = new Set<string>();
    for (const t of trees) {
      holders.add(discovering.has(t) ? path.dirname(t) : t);
    }
    for (const p of layer) holders.add(p);
    for (const p of page) holders.add(p);

    const existing = new Set<string>();
    for (const holder of holders) {
      let current = holder;
      while (!existsSync(current)) {
        const next = path.dirname(current);
        if (next === current) break;
        current = next;
      }
      existing.add(safeRealPath(current));
    }

    const subscribed: Array<string> = [];
    for (const candidate of [...existing].sort()) {
      if (!subscribed.some((root) => isDir(root) && isInside(candidate, root))) {
        subscribed.push(candidate);
      }
    }

    const allPaths = new Set<string>([...layer, ...page]);
    const resolvedTrees = new Set<string>([...trees].map(safeRealPath));
    return new Watched(subscribed, allPaths, resolvedTrees);
  });

/** Recursive input directories and shallow parents for replaceable single files. */
export const watchRoots = (watched: Watched): Map<string, boolean> => {
  const dirs = new Set(watched.roots.filter(isDir));
  const roots = new Map<string, boolean>();
  for (const entry of watched.roots) {
    if (!dirs.has(entry)) {
      roots.set(path.dirname(entry), false);
    }
  }
  for (const dir of dirs) {
    roots.set(dir, true);
  }
  return roots;
};

export interface PreviewChanges {
  readonly nextBatch: (timeoutMs?: number) => Effect.Effect<Set<string>>;
  readonly matches: (roots: ReadonlyMap<string, boolean>) => boolean;
  readonly close: Effect.Effect<void>;
}

const fileStamp = (target: string): string | null => {
  try {
    const info = statSync(target, { bigint: true });
    if (!info.isFile()) return null;
    return `${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}`;
  } catch {
    return null;
  }
};

const snapshotWatched = (watched: Watched): Map<string, string> => {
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

const diffSnapshots = (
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

const feedSpecFor = (
  watched: Watched,
): { readonly extraDirs: ReadonlyArray<string> } => {
  const extraDirs = new Set<string>();
  const walkTreeDirs = (root: string): void => {
    if (!isDir(root)) return;
    extraDirs.add(root);
    for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const full = path.join(entry.parentPath, entry.name);
      const parts = path.relative(root, full).split(path.sep);
      if (parts.some((part) => SKIP_DIRS.has(part))) continue;
      extraDirs.add(full);
    }
  };
  for (const tree of watched.trees) walkTreeDirs(tree);
  for (const entry of watched.roots) {
    const dir = isDir(entry) ? entry : path.dirname(entry);
    if (isDir(dir)) extraDirs.add(dir);
  }
  for (const p of watched.paths) {
    const dir = isDir(p) ? p : path.dirname(p);
    if (isDir(dir)) extraDirs.add(dir);
  }
  return { extraDirs: [...extraDirs].sort() };
};

/**
 * Subscribe to `watched` via `openWatchFeed` and report changed paths by comparing
 * file stamps on each wake (and at `WATCH_FALLBACK_INTERVAL` if the OS watcher drops
 * an in-place file edit). Inherits `openWatchFeed`'s arm settle and directory-replacement
 * re-arming without polling rapidly while idle.
 */
export const openPreviewChanges = (
  watched: Watched,
): Effect.Effect<
  PreviewChanges,
  never,
  Scope.Scope | FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const parentScope = yield* Scope.Scope;
    const childScope = yield* Scope.fork(parentScope);
    const roots = watchRoots(watched);
    let spec = feedSpecFor(watched);
    let snapshot = snapshotWatched(watched);
    let lastSnapshotAt = yield* Clock.currentTimeMillis;
    const feed = yield* openWatchFeed(spec).pipe(Scope.provide(childScope));

    const scan = Effect.gen(function* () {
      const nextSpec = feedSpecFor(watched);
      if (!Equal.equals(nextSpec, spec)) {
        spec = nextSpec;
        yield* feed.sync(spec);
      }
      const next = snapshotWatched(watched);
      lastSnapshotAt = yield* Clock.currentTimeMillis;
      const diff = diffSnapshots(snapshot, next);
      snapshot = next;
      return diff;
    });

    const nextBatch = (
      timeoutMs: number = WATCH_INTERVAL_MS,
    ): Effect.Effect<Set<string>> =>
      Effect.gen(function* () {
        const woke = yield* feed.awaitChange(Duration.millis(timeoutMs));
        if (woke) {
          yield* Effect.sleep(Duration.millis(WATCH_COALESCE_MS));
          yield* feed.reset;
          return yield* scan;
        }
        if ((yield* Clock.currentTimeMillis) - lastSnapshotAt < WATCH_INTERVAL_MS) {
          return new Set<string>();
        }
        return yield* scan;
      });

    return {
      nextBatch,
      matches: (candidate) => Equal.equals(roots, candidate),
      close: Scope.close(childScope, Exit.void),
    };
  });
