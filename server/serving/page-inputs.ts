/**
 * Page inputs, file-stamp readings, and scoped filesystem change feed.
 *
 * Declares every path inside and outside a page directory that moves its
 * reading token (`isPageInput`, `unleasedPageReading`, `pageReading`,
 * `sourceReadings`), joins file stamps with presence fingerprints
 * (`joinReading`), and provides one shared scoped watcher (`openWatchFeed`)
 * that arms `FileSystem.watch` before the caller's first read, filters out
 * `UNWATCHED` noise, coalesces wakes via `Queue.sliding(1)`, and falls back to
 * a 1s poll only when native watching fails.
 */
import {
  Deferred,
  Duration,
  Effect,
  Exit,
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
  SESSION_LIFECYCLE,
  SESSION_STATE,
  STATE_SUFFIX,
} from "../agents/schemas";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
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
  WAITER_LOCK,
  canonicalPath,
  fileStamp,
  isAbsentError,
  isWithinDir,
  recordName,
  statIfExists,
  walkDirectoryFiles,
} from "../storage/files";
import type { RecordCorruptError } from "../storage/records";
import { StateHome, sha256Hex } from "../storage/state-home";

const UNWATCHED: ReadonlySet<string> = new Set([
  OBSERVATIONS_FILE,
  OBSERVATIONS_ARCHIVE_DIR,
  READER_FILE,
  DRAFTS_FILE,
  DRAFTS_LOCK,
  REVISIONS_DIR,
]);

const TREES = ["page", DATA_DIR] as const;
const TREES_SET: ReadonlySet<string> = new Set(TREES);

const SESSION_FILES: ReadonlySet<string> = new Set([WAITER_LOCK]);

/** Fallback poll interval used ONLY when native `FileSystem.watch` fails. */
export const WATCH_FALLBACK_INTERVAL: Duration.Duration = Duration.seconds(1);

/**
 * Brief settle after installing new `FileSystem.watch` entries: on macOS,
 * Bun's `node:fs.watch` returns before `fseventsd` finishes registering the
 * stream over Mach IPC, dropping writes that land in the first few ms.
 */
const WATCH_ARM_SETTLE: Duration.Duration = Duration.millis(15);

/**
 * Whether a filesystem event path reported under `pageDir` is a relevant page
 * input (`UNWATCHED` files, staged temp files, and deep non-tree subpaths are
 * ignored). Pass `{ includeDrafts: true }` for browser watchers that also track
 * `drafts@*.json`.
 */
export const isPageInput = (
  pageDir: string,
  changedPath: string,
  pathService: Path.Path,
  options?: { readonly includeDrafts?: boolean | undefined },
): boolean => {
  if (changedPath.length === 0 || changedPath === ".") return true;
  let rel = changedPath;
  if (pathService.isAbsolute(changedPath)) {
    if (changedPath === pageDir || isWithinDir(pageDir, changedPath)) {
      return true;
    }
    rel = pathService.relative(pageDir, changedPath);
    if (rel.length === 0) return true;
    if (rel === ".." || rel.startsWith("../") || rel.startsWith("..\\")) {
      return false;
    }
  }
  const parts = rel.split(/[\\/]+/).filter((part) => part.length > 0 && part !== ".");
  if (parts.length === 0) return true;
  const top = parts[0]!;
  const leaf = parts[parts.length - 1]!;
  if (STAGED_NAME_RE.test(leaf)) return false;
  const logicalTop = recordName(top);
  if (options?.includeDrafts === true && logicalTop === DRAFTS_FILE) return true;
  if (UNWATCHED.has(logicalTop) || top.startsWith(`${OBSERVATIONS_FILE}.`)) {
    return false;
  }
  if (parts.length === 1) return true;
  return TREES_SET.has(top) || parts.length === 2;
};

export interface WatchFeedSpec {
  readonly pageDirs?: ReadonlyArray<string> | undefined;
  readonly extraDirs?: ReadonlyArray<string> | undefined;
}

export interface WatchFeedOptions extends WatchFeedSpec {
  readonly includeDrafts?: boolean | undefined;
}

export interface WatchFeed {
  /** Reconcile watched directories, arming newly added watches before returning. */
  readonly sync: (spec: WatchFeedSpec) => Effect.Effect<void>;
  /** Drain any queued change notifications prior to a fresh read pass. */
  readonly reset: Effect.Effect<void>;
  /** Wait for the next relevant change (`true`) or timeout (`false`). */
  readonly awaitChange: (timeout?: Duration.Duration) => Effect.Effect<boolean>;
  /** Coalesced stream of relevant change notifications. */
  readonly stream: Stream.Stream<void>;
}

interface WatchedEntry {
  readonly scope: Scope.Closeable;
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
    const logical = recordName(entry.name);
    if (UNWATCHED.has(logical)) continue;
    const child = pathService.join(pageDir, entry.name);
    roots.push(child);
    if (TREES_SET.has(entry.name)) {
      yield* walkTreeDirs(child);
    }
  }
  return roots;
});

/**
 * Open a scoped filesystem change feed backed by non-recursive `FileSystem.watch`
 * and a bounded coalescing `Queue.sliding<void>(1)`.
 *
 * Every initial directory (and every directory added later via `sync`) awaits
 * `FileSystem.watch`'s `onReady` registration before returning, so callers that
 * open or sync before reading never miss writes landing during the read pass.
 * When native watching fails (missing directory, `EMFILE`, or unsupported FS),
 * that entry falls back to `WATCH_FALLBACK_INTERVAL` (1s) and retries native
 * watching rather than spinning or polling unconditionally.
 */
export const openWatchFeed = Effect.fn("pageInputs.openWatchFeed")(function* (
  options: WatchFeedOptions = {},
): Effect.fn.Return<WatchFeed, never, Scope.Scope | FileSystem.FileSystem | Path.Path> {
  const parentScope = yield* Scope.Scope;
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const includeDrafts = options.includeDrafts === true;

  const queue = yield* Queue.sliding<void>(1);
  const entries = new Map<string, WatchedEntry>();
  const reconcileLock = yield* Semaphore.make(1);
  let closed = false;
  let trackedSpec: {
    readonly pageDirs: ReadonlyArray<string>;
    readonly extraDirs: ReadonlyArray<string>;
  } = { pageDirs: [], extraDirs: [] };

  yield* Scope.addFinalizer(
    parentScope,
    reconcileLock.withPermits(1)(
      Effect.gen(function* () {
        closed = true;
        const toClose = [...entries.values()];
        entries.clear();
        yield* Effect.forEach(toClose, (entry) => Scope.close(entry.scope, Exit.void), {
          discard: true,
        });
      }),
    ),
  );

  const startEntry = (
    pageDir: string | null,
    watchDir: string,
  ): Effect.Effect<WatchedEntry> =>
    Effect.gen(function* () {
      const entryScope = yield* Scope.make();
      const ready = yield* Deferred.make<void>();
      const markReady = () => {
        Deferred.doneUnsafe(ready, Exit.void);
      };
      const resolveChanged = (changedPath: string): string =>
        pathService.isAbsolute(changedPath)
          ? changedPath
          : pathService.join(watchDir, changedPath);
      const accepts = (changedPath: string): boolean => {
        if (pageDir === null) {
          return !STAGED_NAME_RE.test(pathService.basename(changedPath));
        }
        return isPageInput(pageDir, resolveChanged(changedPath), pathService, {
          includeDrafts,
        });
      };

      const watcherLoop = Effect.gen(function* () {
        let wasPresent = false;
        let wasAbsent = false;
        while (true) {
          const onWatchReady = () => {
            markReady();
            wasPresent = true;
            if (wasAbsent) {
              wasAbsent = false;
              Queue.offerUnsafe(queue, undefined);
            }
          };

          const runResult = yield* fs.watch(watchDir, { onReady: onWatchReady }).pipe(
            Stream.filter((ev) => accepts(ev.path)),
            Stream.runForEach((ev) =>
              Effect.gen(function* () {
                if (pageDir !== null && ev._tag !== "Remove") {
                  const changed = resolveChanged(ev.path);
                  if (!entries.has(`page:${pageDir}\0${changed}`)) {
                    const info = yield* statIfExists(changed).pipe(
                      Effect.provideService(FileSystem.FileSystem, fs),
                      Effect.orElseSucceed(() => undefined),
                    );
                    if (info?.type === "Directory") {
                      yield* reconcile(trackedSpec).pipe(Effect.ignore);
                    }
                  }
                }
                yield* Queue.offer(queue, undefined);
              }),
            ),
            Effect.provideService(FileSystem.FileSystem, fs),
            Effect.result,
          );

          markReady();
          const absentFailure =
            runResult._tag === "Failure" && isAbsentError(runResult.failure);
          if (absentFailure) {
            if (wasPresent) {
              wasPresent = false;
              yield* Queue.offer(queue, undefined).pipe(Effect.asVoid);
            }
            wasAbsent = true;
            yield* Effect.sleep(WATCH_FALLBACK_INTERVAL);
            continue;
          }

          yield* Effect.sleep(WATCH_FALLBACK_INTERVAL);
          yield* Queue.offer(queue, undefined).pipe(Effect.asVoid);
        }
      });

      yield* Effect.forkIn(watcherLoop, entryScope);
      yield* Deferred.await(ready);
      return { scope: entryScope };
    });

  const reconcile = (spec: {
    readonly pageDirs: ReadonlyArray<string>;
    readonly extraDirs: ReadonlyArray<string>;
  }): Effect.Effect<void> =>
    reconcileLock.withPermits(1)(
      Effect.gen(function* () {
        if (closed) return;
        const desired = new Map<string, readonly [string | null, string]>();
        for (const pageDir of spec.pageDirs) {
          if (pageDir.length === 0) continue;
          const roots = yield* pageWatchRoots(pageDir).pipe(
            Effect.provideService(FileSystem.FileSystem, fs),
            Effect.provideService(Path.Path, pathService),
          );
          for (const root of roots) {
            desired.set(`page:${pageDir}\0${root}`, [pageDir, root]);
          }
        }
        for (const dir of spec.extraDirs) {
          if (dir.length > 0) desired.set(`extra:${dir}`, [null, dir]);
        }

        for (const [key, entry] of [...entries.entries()]) {
          if (!desired.has(key)) {
            entries.delete(key);
            yield* Scope.close(entry.scope, Exit.void);
          }
        }

        const toAdd: Array<readonly [string, string | null, string]> = [];
        for (const [key, [pageDir, watchDir]] of desired) {
          if (!entries.has(key)) toAdd.push([key, pageDir, watchDir]);
        }

        if (toAdd.length > 0) {
          const started = yield* Effect.forEach(
            toAdd,
            ([key, pageDir, watchDir]) =>
              startEntry(pageDir, watchDir).pipe(
                Effect.map((entry) => [key, entry] as const),
              ),
            { concurrency: "unbounded" },
          );
          for (const [key, entry] of started) {
            if (closed) {
              yield* Scope.close(entry.scope, Exit.void);
            } else {
              entries.set(key, entry);
            }
          }
          if (!closed) {
            yield* Effect.sleep(WATCH_ARM_SETTLE);
          }
        }
      }),
    );

  const sync: WatchFeed["sync"] = (spec) => {
    trackedSpec = {
      pageDirs: [...(spec.pageDirs ?? [])],
      extraDirs: [...(spec.extraDirs ?? [])],
    };
    return reconcile(trackedSpec);
  };

  yield* sync({ pageDirs: options.pageDirs, extraDirs: options.extraDirs });

  const reset: Effect.Effect<void> = Queue.clear(queue).pipe(Effect.asVoid);

  const awaitChange: WatchFeed["awaitChange"] = (timeout) =>
    timeout === undefined
      ? Queue.take(queue).pipe(Effect.as(true))
      : Queue.take(queue).pipe(
          Effect.timeoutOption(timeout),
          Effect.map(Option.isSome),
        );

  return {
    sync,
    reset,
    awaitChange,
    stream: Stream.fromQueue(queue),
  };
});

const hashStamps = (stamps: ReadonlyArray<readonly [string, unknown]>): string =>
  sha256Hex(JSON.stringify(stamps)).slice(0, 16);

export const joinReading = (filesToken: string, presenceToken: string): string =>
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

  const stamps: Array<readonly [string, string | null]> = [];
  for (const entryName of names) {
    if (STAGED_NAME_RE.test(entryName)) continue;
    const logical = recordName(entryName);
    if (UNWATCHED.has(logical)) continue;
    const full = pathService.join(pageDir, entryName);
    stamps.push([logical, yield* fileStamp(full)]);
  }

  for (const tree of TREES) {
    const treeRoot = pathService.join(pageDir, tree);
    const treeEntries = yield* walkDirectoryFiles(treeRoot, {
      includeDotfiles: true,
      regularFilesOnly: false,
    }).pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as const)));
    for (const entry of treeEntries) {
      if (STAGED_NAME_RE.test(pathService.basename(entry.fullPath))) continue;
      stamps.push([`${tree}/${entry.relPath}`, yield* fileStamp(entry.fullPath)]);
    }
  }

  return stamps;
});

/**
 * Collect stamps for claim, session lifecycle, and bound files outside `pageDir`.
 */
const outsideStamps = Effect.fnUntraced(function* (
  pageDir: string,
): Effect.fn.Return<
  ReadonlyArray<readonly [string, unknown]>,
  RecordCorruptError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | StateHome
> {
  const pathService = yield* Path.Path;
  const home = yield* StateHome;
  const canonicalDir = yield* canonicalPath(pageDir);
  const stamps: Array<readonly [string, unknown]> = [];

  const claimBasePath = home.claimPath(canonicalDir);
  const claimFilePath = PAGE_CLAIM.file(claimBasePath, pathService);
  stamps.push(["$claim", yield* fileStamp(claimFilePath)]);

  const claim = yield* PAGE_CLAIM.read(claimBasePath);
  if (claim !== undefined) {
    const lifecycleFilePath = SESSION_LIFECYCLE.file(
      home.sessionFile(claim.id, LIFECYCLE_SUFFIX),
      pathService,
    );
    const stateFilePath = SESSION_STATE.file(
      home.sessionFile(claim.id, STATE_SUFFIX),
      pathService,
    );
    stamps.push(["$session", yield* fileStamp(lifecycleFilePath)]);
    stamps.push(["$session_state", yield* fileStamp(stateFilePath)]);
  }

  const bindings = yield* boundPaths(canonicalDir).pipe(
    Effect.orElseSucceed(() => new Map<string, string>()),
  );
  const sortedNames = [...bindings.keys()].sort();
  for (const name of sortedNames) {
    const target = bindings.get(name)!;
    stamps.push([`$file:${name}`, yield* observedFile(target)]);
  }
  return stamps;
});

/**
 * Unleased page reading token across every page input + claim/session/bound files
 *. Safe inside a page transaction or hot
 * SSE refresh without acquiring `events.jsonl`'s lock.
 */
export const unleasedPageReading = Effect.fn("pageInputs.unleasedPageReading")(
  function* (
    pageDir: string,
  ): Effect.fn.Return<
    string,
    RecordCorruptError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path | StateHome
  > {
    const own = yield* pageStamps(pageDir);
    const external = yield* outsideStamps(pageDir);
    return hashStamps([...own, ...external]);
  },
);

/**
 * Page reading token taken under `events.jsonl`'s exclusive lock so it never
 * observes a half-written append.
 */
export const pageReading = Effect.fn("pageInputs.pageReading")(function* (
  pageDir: string,
): Effect.fn.Return<
  string,
  RecordCorruptError | FileLockError | LockTimeoutError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock | StateHome
> {
  const pathService = yield* Path.Path;
  const fileLock = yield* FileLock;
  const canonicalDir = yield* canonicalPath(pageDir);
  return yield* fileLock.withLock(
    pathService.join(canonicalDir, EVENTS_FILE),
    () => unleasedPageReading(canonicalDir),
    { openExisting: true },
  );
});

/**
 * Split page reading into `(sourceToken, historyToken)` excluding session lock
 * files.
 */
export const sourceReadings = Effect.fn("pageInputs.sourceReadings")(function* (
  pageDir: string,
): Effect.fn.Return<
  readonly [sourceToken: string, historyToken: string],
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const stamps = (yield* pageStamps(pageDir)).filter(
    ([name]) => !SESSION_FILES.has(name),
  );
  const sourceOnly = stamps.filter(([name]) => name !== EVENTS_FILE);
  const historyOnly = stamps.filter(([name]) => name === EVENTS_FILE);
  return [hashStamps(sourceOnly), hashStamps(historyOnly)] as const;
});
