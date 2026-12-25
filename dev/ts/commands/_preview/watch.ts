/**
 * Input discovery and native filesystem subscriptions for `leaf-dev preview`.
 *
 * Resolves every authored, package, server, and worker input a preview follows,
 * excludes compiled `.js` siblings of `.ts` sources so compiling never re-triggers the
 * watcher, and watches directories recursively and replaceable single files through
 * shallow parent watches with `(dev, ino, birthtime)` directory-replacement detection.
 */
import { existsSync, type FSWatcher, readFileSync, statSync, watch } from "node:fs";
import path from "node:path";
import { Duration, Effect, FileSystem, Path } from "effect";
import { FileLock } from "../../../../server/platform/file-lock.ts";
import { filesIdentity } from "../../../../server/serving/runtime.ts";
import { readPackageFiles } from "../../../../server/source/layer.ts";
import {
  collectImportedSheets,
  KERNEL_ASSET_FILES,
  readPackageBytes,
} from "../../../../server/source/layer-sheets.ts";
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
const WATCH_INTERVAL_MS = 2_000;
const WATCH_FALLBACK_MS = 500;
const WATCH_ARM_SETTLE_MS = 15;
const WATCH_COALESCE_MS = 20;
const STAGED_NAME_RE = /^\.leaf-[A-Za-z0-9._-]+$/;
const SNAPSHOT_SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "__pycache__",
  ".venv",
]);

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
  FileSystem.FileSystem | Path.Path | FileLock
> =>
  Effect.gen(function* () {
    const resolvedRuntime = safeRealPath(runtime);
    const runtimeBrowser = safeRealPath(path.join(resolvedRuntime, "browser"));
    const resolvedRoots = new Set(roots.map(safeRealPath));

    const pkgPaths: Array<string> = [
      ...(yield* readKernelAssetPaths(runtimeBrowser)),
    ];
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
      catch: (cause) => toPreviewError(cause),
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
  readonly close: () => void;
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
    if (STAGED_NAME_RE.test(path.basename(full))) return;
    if (stamps.has(full)) return;
    const stamp = fileStamp(full);
    if (stamp !== null) stamps.set(full, stamp);
  };
  for (const p of watched.paths) recordFile(p);
  for (const tree of watched.trees) {
    for (const full of walkFiles(tree)) {
      const parts = path.relative(tree, full).split(path.sep);
      if (parts.some((part) => SNAPSHOT_SKIP_DIRS.has(part))) continue;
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

const folderIdentity = (dir: string): string | null => {
  try {
    const info = statSync(dir, { bigint: true });
    if (!info.isDirectory()) return null;
    return `${info.dev}:${info.ino}:${info.birthtimeNs}`;
  } catch {
    return null;
  }
};

const mapsEqual = (
  left: ReadonlyMap<string, boolean>,
  right: ReadonlyMap<string, boolean>,
): boolean => {
  if (left.size !== right.size) return false;
  for (const [k, v] of left) {
    if (right.get(k) !== v) return false;
  }
  return true;
};

const tryWatch = (
  dir: string,
  recursive: boolean,
  onEvent: (filename: string | Buffer | null) => void,
  onError: () => void,
): FSWatcher | null => {
  try {
    const watcher = watch(dir, { recursive }, (_event, filename) => {
      onEvent(filename);
    });
    watcher.on("error", onError);
    return watcher;
  } catch {
    // Missing directory at subscription time; `matches()` will notice arrival.
    return null;
  }
};

/**
 * Install native `fs.watch` subscriptions immediately so writes landing before the
 * first `nextBatch()` read are captured. Single files watch their parent shallowly so
 * atomic editor renames survive inode changes; `matches()` detects replaced root dirs.
 */
export const openPreviewChanges = (
  watched: Watched,
): Effect.Effect<PreviewChanges> =>
  Effect.gen(function* () {
    const roots = watchRoots(watched);
    const identities = new Map<string, string | null>();
    const watchers: Array<FSWatcher> = [];
    const pending = new Set<string>();
    let snapshot = snapshotWatched(watched);
    let heard = false;
    let wakeup: (() => void) | null = null;
    let closed = false;

    const notify = (): void => {
      const fn = wakeup;
      wakeup = null;
      fn?.();
    };

    const record = (dir: string, filename: string | Buffer | null): void => {
      if (closed) return;
      heard = true;
      if (filename === null) {
        pending.add(dir);
        notify();
        return;
      }
      const rel = typeof filename === "string" ? filename : filename.toString("utf8");
      const full = path.resolve(dir, rel);
      const parts = full.split(path.sep);
      if (parts.includes("__pycache__")) return;
      if (STAGED_NAME_RE.test(path.basename(full))) return;
      pending.add(full);
      notify();
    };

    for (const [rawDir, recursive] of roots) {
      const dir = safeRealPath(rawDir);
      identities.set(rawDir, folderIdentity(dir));
      const watcher = tryWatch(
        dir,
        recursive,
        (filename) => record(dir, filename),
        () => notify(),
      );
      if (watcher !== null) watchers.push(watcher);
    }

    // Give macOS FSEvents a brief moment to register Mach IPC streams before returning.
    yield* Effect.sleep(Duration.millis(WATCH_ARM_SETTLE_MS));

    const drain = (): Set<string> => {
      const batch = new Set(pending);
      pending.clear();
      return batch;
    };

    const waitForEvent: Effect.Effect<void> = Effect.callback<void>((resume) => {
      if (closed || pending.size > 0) {
        resume(Effect.void);
        return;
      }
      const finish = (): void => {
        if (wakeup === finish) wakeup = null;
        resume(Effect.void);
      };
      wakeup = finish;
      return Effect.sync(() => {
        if (wakeup === finish) wakeup = null;
      });
    });

    const nextBatch = (
      timeoutMs: number = WATCH_INTERVAL_MS,
    ): Effect.Effect<Set<string>> =>
      Effect.gen(function* () {
        if (pending.size === 0) {
          const waitMs = heard ? timeoutMs : Math.min(timeoutMs, WATCH_FALLBACK_MS);
          yield* waitForEvent.pipe(Effect.timeoutOption(Duration.millis(waitMs)));
        }
        if (pending.size > 0) {
          yield* Effect.sleep(Duration.millis(WATCH_COALESCE_MS));
          return drain();
        }
        // Fallback when Bun's native fs.watch on macOS is silent (`!heard`).
        if (!heard) {
          const next = snapshotWatched(watched);
          const diff = diffSnapshots(snapshot, next);
          snapshot = next;
          if (diff.size > 0) return diff;
        }
        return drain();
      });

    const matches = (candidate: ReadonlyMap<string, boolean>): boolean => {
      if (!mapsEqual(roots, candidate)) return false;
      for (const [rawDir, expected] of identities) {
        if (folderIdentity(safeRealPath(rawDir)) !== expected) return false;
      }
      return true;
    };

    const close = (): void => {
      if (closed) return;
      closed = true;
      for (const watcher of watchers) {
        try {
          watcher.close();
        } catch {
          // Ignore close errors during teardown.
        }
      }
      watchers.length = 0;
      notify();
    };

    return { nextBatch, matches, close };
  });
