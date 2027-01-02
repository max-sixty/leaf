/**
 * Page inputs, file-stamp readings, and scoped filesystem change feed.
 *
 * Declares every path inside and outside a page directory that moves its
 * reading token (`isPageInput`, `unleasedPageFingerprintMeta`, `pageFingerprint`,
 * `sourceFingerprint`), joins file stamps with presence fingerprints
 * (`joinFingerprint`), and provides one shared scoped watcher (`openWatchFeed`)
 * that arms `FileSystem.watch` before the caller's first read, filters out
 * `UNWATCHED` noise, coalesces wakes via `Queue.sliding(1)`, and re-reads
 * file stamps periodically (every 2 s unless its opener says otherwise) to recover
 * from dropped OS events, refused watches, and replaced folders.
 */
import {
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Option,
  Path,
  type PlatformError,
  Queue,
  Scope,
  Semaphore,
  Stream,
} from "effect";
import {
  LIFECYCLE_SUFFIX,
  PAGE_CLAIM,
  SESSION_STATE,
  STATE_SUFFIX,
} from "../agents/schemas";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { settledFileStamp } from "../platform/fs-ops";
import { boundPaths, observedFile } from "../source/file-bindings";
import {
  DATA_DIR,
  DRAFTS_FILE,
  DRAFTS_LOCK,
  EVENTS_FILE,
  OBSERVATIONS_ARCHIVE_DIR,
  OBSERVATIONS_FILE,
  READER_FILE,
  REVISIONS_DIR,
  STAGED_NAME_RE,
  VIEWER_LOCK,
  WAITER_LOCK,
  canonicalPath,
  fileStamp,
  isAbsentError,
  isWithinDir,
  statIfExists,
  walkDirectoryFiles,
} from "../storage/files";
import { StateHome, sha256Hex } from "../storage/state-home";

const UNWATCHED: ReadonlySet<string> = new Set([
  OBSERVATIONS_FILE,
  OBSERVATIONS_ARCHIVE_DIR,
  READER_FILE,
  DRAFTS_FILE,
  DRAFTS_LOCK,
  VIEWER_LOCK,
  REVISIONS_DIR,
]);

const TREES = ["page", DATA_DIR] as const;
const TREES_SET: ReadonlySet<string> = new Set(TREES);

const SESSION_FILES: ReadonlySet<string> = new Set([WAITER_LOCK]);

/** Periodic stamp re-read and failed-watch retry interval. */
export const WATCH_FALLBACK_INTERVAL: Duration.Duration = Duration.seconds(2);

/**
 * How often what runs all day looks for what no file event told it: a page's server while
 * nobody has the page open and its session is at rest, and a session's pages follower and
 * watch. Dozens run on one machine, so each look they make adds up.
 */
export const IDLE_LOOK_INTERVAL: Duration.Duration = Duration.seconds(10);

/**
 * How long a native watch wake waits before notifying. On Linux, Bun drops an event
 * landing within 2 ms of the previous one on the same file (oven-sh/bun#45954), so
 * waiting 5 ms lets a rapid write burst settle without stalling until the 2 s check.
 */
const WATCH_BURST_SETTLE: Duration.Duration = Duration.millis(5);

/**
 * Whether an absolute path under (or enclosing) `pageDir` is a relevant page
 * input (`UNWATCHED` files, staged temp files, and deep non-tree subpaths are
 * ignored).
 */
export const isPageInput = (
  pageDir: string,
  changedPath: string,
  pathService: Path.Path,
): boolean => {
  if (changedPath === pageDir || isWithinDir(pageDir, changedPath)) return true;
  const rel = pathService.relative(pageDir, changedPath);
  const parts = rel.split(/[\\/]+/).filter((part) => part.length > 0 && part !== ".");
  if (parts.length === 0) return true;
  const top = parts[0]!;
  const leaf = parts[parts.length - 1]!;
  if (STAGED_NAME_RE.test(leaf)) return false;
  if (UNWATCHED.has(top) || top.startsWith(`${OBSERVATIONS_FILE}.`)) {
    return false;
  }
  if (parts.length === 1) return true;
  return TREES_SET.has(top) || parts.length === 2;
};

/**
 * Whether an absolute path under `pageDir` is the top-level drafts record
 * (`drafts.json`, excluding staged temp files and locks).
 */
const isDraftsInput = (
  pageDir: string,
  changedPath: string,
  pathService: Path.Path,
): boolean => {
  if (changedPath === pageDir || isWithinDir(pageDir, changedPath)) return false;
  const rel = pathService.relative(pageDir, changedPath);
  const parts = rel.split(/[\\/]+/).filter((part) => part.length > 0 && part !== ".");
  if (parts.length !== 1) return false;
  const top = parts[0]!;
  return !STAGED_NAME_RE.test(top) && top === DRAFTS_FILE;
};

interface WatchFeedSpec {
  readonly pageDirs?: ReadonlyArray<string> | undefined;
  readonly extraDirs?: ReadonlyArray<string> | undefined;
  /** How the paths of the files heard begin. Their folders' other changes wake no one. */
  readonly files?: ReadonlyArray<string> | undefined;
}

export interface WatchFeedOptions extends WatchFeedSpec {
  /**
   * Optional separate callback fired on `drafts.json` watch events and on
   * each look without waking the main page feed queue.
   */
  readonly onDrafts?: Effect.Effect<void> | undefined;
  /** How often to look for a missed event, `WATCH_FALLBACK_INTERVAL` by default. */
  readonly lookEvery?: Duration.Duration | undefined;
}

export interface WatchFeed {
  /** Reconcile watched directories, arming newly added watches before returning. */
  readonly sync: (spec: WatchFeedSpec) => Effect.Effect<void>;
  /** Drain any queued change notifications prior to a fresh read pass. */
  readonly reset: Effect.Effect<void>;
  /** Re-read the stamps now, and wake `awaitChange` if an event was missed. */
  readonly look: Effect.Effect<void>;
  /** Wait for the next relevant change (`true`) or timeout (`false`). */
  readonly awaitChange: (timeout?: Duration.Duration) => Effect.Effect<boolean>;
}

/**
 * Expand `pageDir` into every non-recursive directory whose events cover all
 * `isPageInput` paths: `pageDir`, direct non-unwatched subdirectories, and all
 * nested subdirectories under `TREES` (`page/`, `data/`). Using non-recursive
 * watches avoids macOS FSEvents historical-event replay and matches Linux
 * inotify semantics directly.
 */
const pageWatchRoots = Effect.fnUntraced(function* (
  pageDir: string,
): Effect.fn.Return<ReadonlyArray<string>, never, FileSystem.FileSystem | Path.Path> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const roots: Array<string> = [pageDir];
  const entries = yield* fs
    .readDirectoryEntries(pageDir)
    .pipe(Effect.orElseSucceed(() => [] as const));

  const walkTreeDirs = (dirPath: string): Effect.Effect<void> =>
    Effect.gen(function* () {
      const sub = yield* fs
        .readDirectoryEntries(dirPath)
        .pipe(Effect.orElseSucceed(() => [] as const));
      for (const entry of sub) {
        if (entry.type !== "Directory" || STAGED_NAME_RE.test(entry.name)) continue;
        const next = pathService.join(dirPath, entry.name);
        roots.push(next);
        yield* walkTreeDirs(next);
      }
    });

  for (const entry of entries) {
    if (entry.type !== "Directory" || STAGED_NAME_RE.test(entry.name)) continue;
    if (UNWATCHED.has(entry.name)) continue;
    const child = pathService.join(pageDir, entry.name);
    roots.push(child);
    if (TREES_SET.has(entry.name)) {
      yield* walkTreeDirs(child);
    }
  }
  return roots;
});

/**
 * What the file system says is at `dir`. The time it was made is part of it because a
 * folder made after another is removed is often given the same inode.
 */
const folderIdentity = (
  dir: string,
): Effect.Effect<string | null, never, FileSystem.FileSystem> =>
  statIfExists(dir).pipe(
    Effect.map((info) =>
      info === undefined
        ? null
        : [
            info.dev,
            Option.getOrUndefined(info.ino),
            Option.getOrUndefined(info.birthtime)?.getTime(),
          ].join(":"),
    ),
    Effect.orElseSucceed(() => null),
  );

/**
 * Open a scoped filesystem change feed backed by non-recursive `FileSystem.watch`
 * and a bounded coalescing `Queue.sliding<void>(1)`.
 *
 * Every initial directory (and every directory added later via `sync`) awaits
 * `FileSystem.watch`'s `onReady` registration before returning, so callers that
 * open or sync before reading never miss writes landing during the read pass.
 * Each wake re-checks watched directory identities (`folderIdentity`) so folders
 * replaced in place (rename-swap, rm+mkdir) re-arm onto the new inode immediately.
 * When native watching fails (missing directory, `EMFILE`, or unsupported FS),
 * that entry retries on `WATCH_FALLBACK_INTERVAL` (2 s). A periodic file-stamp
 * re-read (`lookEvery`) recovers from dropped OS events, refused/silent watches, and
 * replaced page roots.
 */
export const openWatchFeed = Effect.fn("pageInputs.openWatchFeed")(function* (
  options: WatchFeedOptions = {},
): Effect.fn.Return<WatchFeed, never, Scope.Scope | FileSystem.FileSystem | Path.Path> {
  const parentScope = yield* Scope.Scope;
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const onDrafts = options.onDrafts;

  const queue = yield* Queue.sliding<void>(1);
  const touched = yield* Queue.sliding<void>(1);
  yield* Queue.take(touched).pipe(
    Effect.andThen(Effect.sleep(WATCH_BURST_SETTLE)),
    Effect.andThen(Queue.offer(queue, undefined)),
    Effect.forever,
    Effect.forkIn(parentScope),
  );
  const entries = new Map<
    string,
    { readonly scope: Scope.Closeable; readonly folder: string | null }
  >();
  const syncLock = yield* Semaphore.make(1);
  let trackedSpec: {
    readonly pageDirs: ReadonlyArray<string>;
    readonly extraDirs: ReadonlyArray<string>;
    readonly files: ReadonlyArray<string>;
  } = { pageDirs: [], extraDirs: [], files: [] };
  let lastStamps: string | null = null;
  const prefixCache = new Map<
    string,
    {
      readonly dirStamp: string;
      readonly stamps: ReadonlyArray<readonly [string, string | null]>;
    }
  >();

  const prefixStamps = (
    prefix: string,
  ): Effect.Effect<ReadonlyArray<readonly [string, string | null]>> =>
    Effect.gen(function* () {
      const dir = pathService.dirname(prefix);
      // A folder's mtime can miss an entry created in the tick of the last scan, so
      // trust the scan only once the folder has settled.
      const dirStamp = yield* settledFileStamp(dir);
      const cached = prefixCache.get(prefix);
      if (dirStamp !== undefined && cached?.dirStamp === dirStamp) {
        return cached.stamps;
      }
      const base = pathService.basename(prefix);
      const names = yield* fs
        .readDirectory(dir)
        .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as Array<string>)));
      const matched = names
        .filter((name) => name.startsWith(base) && !STAGED_NAME_RE.test(name))
        .sort();
      const stamps: Array<readonly [string, string | null]> = [];
      for (const name of matched) {
        stamps.push([name, yield* fileStamp(pathService.join(dir, name))]);
      }
      if (dirStamp === undefined) prefixCache.delete(prefix);
      else prefixCache.set(prefix, { dirStamp, stamps });
      return stamps;
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.orElseSucceed(() => [] as const),
    );

  const feedStamps = Effect.gen(function* () {
    const stamps: Array<readonly [string, unknown]> = [];
    for (const pageDir of trackedSpec.pageDirs) {
      stamps.push([pageDir, yield* pageStamps(pageDir)]);
    }
    // A folder's own stamp moves with each record Leaf puts in it, which it renames
    // into place, so a look costs the same however many files it holds.
    for (const dir of trackedSpec.extraDirs) {
      stamps.push([dir, yield* fileStamp(dir)]);
    }
    for (const file of trackedSpec.files) {
      const exact = yield* fileStamp(file);
      stamps.push([file, exact ?? (yield* prefixStamps(file))]);
    }
    return hashStamps(stamps);
  }).pipe(
    Effect.provideService(FileSystem.FileSystem, fs),
    Effect.provideService(Path.Path, pathService),
    Effect.orElseSucceed(() => null),
  );

  const startEntry = (
    pageDir: string | null,
    watchDir: string,
    filesOnly: boolean,
  ): Effect.Effect<Scope.Closeable> =>
    Effect.gen(function* () {
      const entryScope = yield* Scope.fork(parentScope);
      const ready = yield* Deferred.make<void>();
      const markReady = () => {
        Deferred.doneUnsafe(ready, Exit.void);
      };
      const resolveChanged = (changedPath: string): string =>
        pathService.isAbsolute(changedPath)
          ? changedPath
          : pathService.join(watchDir, changedPath);
      const accepts = (changedPath: string): boolean => {
        if (filesOnly) {
          const changed = resolveChanged(changedPath);
          return trackedSpec.files.some((file) => changed.startsWith(file));
        }
        if (pageDir === null) {
          return !STAGED_NAME_RE.test(pathService.basename(changedPath));
        }
        return isPageInput(pageDir, resolveChanged(changedPath), pathService);
      };

      const watcher = yield* fs.watch(watchDir, { onReady: markReady }).pipe(
        Stream.runForEach((ev) => {
          if (
            pageDir !== null &&
            onDrafts !== undefined &&
            isDraftsInput(pageDir, resolveChanged(ev.path), pathService)
          ) {
            return onDrafts;
          }
          return accepts(ev.path) ? Queue.offer(touched, undefined) : Effect.void;
        }),
        Effect.exit,
        Effect.andThen(Effect.sync(markReady)),
        Effect.andThen(Effect.sleep(WATCH_FALLBACK_INTERVAL)),
        Effect.forever,
        Effect.forkIn(entryScope),
      );
      yield* Effect.raceFirst(Deferred.await(ready), Fiber.await(watcher));
      return entryScope;
    });

  const syncWatches = Effect.gen(function* () {
    const desired = new Map<string, readonly [string | null, string]>();
    for (const pageDir of trackedSpec.pageDirs) {
      if (pageDir.length === 0) continue;
      for (const root of yield* pageWatchRoots(pageDir)) {
        desired.set(`page:${pageDir}\0${root}`, [pageDir, root]);
      }
    }
    for (const dir of trackedSpec.extraDirs) {
      if (dir.length > 0) desired.set(`extra:${dir}`, [null, dir]);
    }
    for (const file of trackedSpec.files) {
      const dir = pathService.dirname(file);
      desired.set(`files:${dir}`, [null, dir]);
    }

    for (const [key, entry] of [...entries]) {
      const wanted = desired.get(key);
      if (wanted === undefined || (yield* folderIdentity(wanted[1])) !== entry.folder) {
        entries.delete(key);
        yield* Scope.close(entry.scope, Exit.void);
      }
    }

    const toAdd = [...desired].filter(([key]) => !entries.has(key));
    yield* Effect.forEach(
      toAdd,
      ([key, [pageDir, watchDir]]) =>
        Effect.gen(function* () {
          const folder = yield* folderIdentity(watchDir);
          const scope = yield* startEntry(pageDir, watchDir, key.startsWith("files:"));
          entries.set(key, { scope, folder });
        }),
      { concurrency: "unbounded", discard: true },
    );
  }).pipe(
    syncLock.withPermits(1),
    Effect.provideService(FileSystem.FileSystem, fs),
    Effect.provideService(Path.Path, pathService),
  );

  const sync: WatchFeed["sync"] = (spec) =>
    Effect.gen(function* () {
      trackedSpec = {
        pageDirs: [...(spec.pageDirs ?? [])],
        extraDirs: [...(spec.extraDirs ?? [])],
        files: [...(spec.files ?? [])],
      };
      prefixCache.clear();
      yield* syncWatches;
      lastStamps = yield* feedStamps;
    });

  yield* sync(options);

  const reset: WatchFeed["reset"] = Queue.clear(queue).pipe(Effect.asVoid);

  const look: WatchFeed["look"] = Effect.gen(function* () {
    if (onDrafts !== undefined) yield* onDrafts;
    const stamps = yield* feedStamps;
    if (stamps === lastStamps) return;
    lastStamps = stamps;
    yield* Queue.offer(queue, undefined);
  });
  yield* Effect.sleep(options.lookEvery ?? WATCH_FALLBACK_INTERVAL).pipe(
    Effect.andThen(look),
    Effect.forever,
    Effect.forkIn(parentScope),
  );

  const awaitChange: WatchFeed["awaitChange"] = (timeout) =>
    (timeout === undefined
      ? Queue.take(queue).pipe(Effect.as(true))
      : Queue.take(queue).pipe(Effect.timeoutOption(timeout), Effect.map(Option.isSome))
    ).pipe(
      Effect.tap((woke) =>
        woke
          ? Effect.gen(function* () {
              yield* syncWatches;
              lastStamps = yield* feedStamps;
            })
          : Effect.void,
      ),
    );

  return {
    sync,
    reset,
    look,
    awaitChange,
  };
});

const hashStamps = (stamps: ReadonlyArray<readonly [string, unknown]>): string =>
  sha256Hex(JSON.stringify(stamps)).slice(0, 16);

export const joinFingerprint = (filesToken: string, presenceToken: string): string =>
  `${filesToken}.${presenceToken}`;

/**
 * Collect stat stamps for every page input inside `pageDir`.
 */
const pageStamps = Effect.fn("pageInputs.pageStamps")(function* (
  pageDir: string,
): Effect.fn.Return<
  ReadonlyArray<readonly [string, string | null]>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const names = yield* fs
    .readDirectory(pageDir)
    .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as Array<string>)));
  names.sort();

  const entries: Array<readonly [string, string]> = [];
  for (const entryName of names) {
    if (STAGED_NAME_RE.test(entryName)) continue;
    if (UNWATCHED.has(entryName)) continue;
    entries.push([entryName, pathService.join(pageDir, entryName)]);
  }

  for (const tree of TREES) {
    const treeRoot = pathService.join(pageDir, tree);
    const treeEntries = yield* walkDirectoryFiles(treeRoot, {
      includeDotfiles: true,
      regularFilesOnly: false,
    }).pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as const)));
    for (const entry of treeEntries) {
      if (STAGED_NAME_RE.test(pathService.basename(entry.fullPath))) continue;
      entries.push([`${tree}/${entry.relPath}`, entry.fullPath]);
    }
  }

  return yield* Effect.forEach(
    entries,
    ([name, full]) => Effect.map(fileStamp(full), (stamp) => [name, stamp] as const),
    { concurrency: 16 },
  );
});

/**
 * Collect stamps for claim, session lifecycle, and bound files outside `pageDir`, with
 * the files they cover.
 */
const outsideStamps = Effect.fnUntraced(function* (
  pageDir: string,
  canonical = false,
): Effect.fn.Return<
  {
    readonly stamps: ReadonlyArray<readonly [string, unknown]>;
    readonly files: ReadonlyArray<string>;
    readonly binds: boolean;
  },
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | StateHome
> {
  const home = yield* StateHome;
  const canonicalDir = canonical ? pageDir : yield* canonicalPath(pageDir);
  const stamps: Array<readonly [string, unknown]> = [];

  const claimFilePath = home.claimPath(canonicalDir);
  const files = [claimFilePath];
  stamps.push(["$claim", yield* fileStamp(claimFilePath)]);

  const claimId = (yield* PAGE_CLAIM.read(claimFilePath))?.id;
  if (claimId !== undefined) {
    const lifecycleFilePath = home.sessionFile(claimId, LIFECYCLE_SUFFIX);
    const stateFilePath = home.sessionFile(claimId, STATE_SUFFIX);
    // The page's listing also follows the session's wakes and leases, which don't move the
    // reading. A session at rest is looked at rarely, so each is heard.
    files.push(
      lifecycleFilePath,
      stateFilePath,
      home.sessionLeasePath(claimId, "wait"),
      home.sessionLeasePath(claimId, "fork-lane"),
    );
    stamps.push(["$session", yield* fileStamp(lifecycleFilePath)]);
    // The call a dialog asks about or was refused, so that the page drops the last one's at
    // once. Nothing else there moves the reading.
    const state = yield* SESSION_STATE.read(stateFilePath);
    stamps.push(["$held", [state?.asks, state?.refusals]]);
  }

  const bindings = yield* boundPaths(canonicalDir).pipe(
    Effect.orElseSucceed(() => new Map<string, string>()),
  );
  for (const [name, target] of bindings) {
    files.push(target);
    stamps.push([`$file:${name}`, yield* observedFile(target)]);
  }
  return { stamps, files, binds: bindings.size > 0 };
});

/**
 * Unleased page reading token together with the files outside `pageDir` it covers, and
 * whether the page binds any of them.
 */
export const unleasedPageFingerprintMeta = Effect.fn(
  "pageInputs.unleasedPageFingerprintMeta",
)(function* (
  pageDir: string,
  options?: { readonly canonical?: boolean | undefined },
): Effect.fn.Return<
  {
    readonly reading: string;
    readonly files: ReadonlyArray<string>;
    readonly binds: boolean;
  },
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | StateHome
> {
  const own = yield* pageStamps(pageDir);
  const { binds, files, stamps } = yield* outsideStamps(
    pageDir,
    options?.canonical === true,
  );
  return { reading: hashStamps([...own, ...stamps]), files, binds };
});

/**
 * Page reading token taken under `events.jsonl`'s exclusive lock so it never
 * observes a half-written append.
 */
export const pageFingerprint = Effect.fn("pageInputs.pageFingerprint")(function* (
  pageDir: string,
): Effect.fn.Return<
  string,
  FileLockError | LockTimeoutError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock | StateHome
> {
  const pathService = yield* Path.Path;
  const fileLock = yield* FileLock;
  const canonicalDir = yield* canonicalPath(pageDir);
  return yield* fileLock.withLock(
    pathService.join(canonicalDir, EVENTS_FILE),
    () =>
      unleasedPageFingerprintMeta(canonicalDir, { canonical: true }).pipe(
        Effect.map((r) => r.reading),
      ),
    { openExisting: true },
  );
});

/**
 * A token for the page's files, leaving out its log and session lock files.
 */
export const sourceFingerprint = Effect.fn("pageInputs.sourceFingerprint")(function* (
  pageDir: string,
): Effect.fn.Return<
  string,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const stamps = yield* pageStamps(pageDir);
  return hashStamps(
    stamps.filter(([name]) => !SESSION_FILES.has(name) && name !== EVENTS_FILE),
  );
});
