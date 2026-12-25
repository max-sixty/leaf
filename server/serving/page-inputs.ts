/**
 * Page inputs, file-stamp readings, and scoped filesystem change feed.
 *
 * Declares every path inside and outside a page directory that moves its
 * reading token (`isPageInput`, `unleasedPageReadingMeta`,
 * `listingReading`, `sourceReading`), joins file stamps with presence fingerprints
 * (`joinReading`), and provides one shared scoped watcher (`openWatchFeed`)
 * that arms `FileSystem.watch` before the caller's first read, filters out
 * `UNWATCHED` noise, coalesces wakes via `Queue.sliding(1)`, and falls back to
 * a 1s poll only when native watching fails or hears nothing.
 */
import {
  Cause,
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
import { randomHex } from "../platform/util";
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

/** Fallback poll interval used ONLY when native `FileSystem.watch` fails or is silent. */
const WATCH_FALLBACK_INTERVAL: Duration.Duration = Duration.seconds(1);

/**
 * Brief settle after adding or dropping `FileSystem.watch` entries: on macOS,
 * Bun's `node:fs.watch` returns before `fseventsd` finishes registering the
 * stream over Mach IPC, dropping writes that land in the first few ms.
 */
const WATCH_ARM_SETTLE: Duration.Duration = Duration.millis(15);

/**
 * How long a change waits before it is told. On Linux, Bun reports nothing for a write
 * within 2 ms of the last one it reported to the same file (oven-sh/bun#45954), so a
 * reading taken at once can miss the last write of a burst for good.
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
  const logicalTop = recordName(top);
  if (UNWATCHED.has(logicalTop) || top.startsWith(`${OBSERVATIONS_FILE}.`)) {
    return false;
  }
  if (parts.length === 1) return true;
  return TREES_SET.has(top) || parts.length === 2;
};

/**
 * Whether an absolute path under `pageDir` is a top-level drafts record
 * (`drafts.json` / `drafts@*.json`, excluding staged temp files and locks).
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
  return !STAGED_NAME_RE.test(top) && recordName(top) === DRAFTS_FILE;
};

interface WatchFeedSpec {
  readonly pageDirs?: ReadonlyArray<string> | undefined;
  readonly extraDirs?: ReadonlyArray<string> | undefined;
  /** Single files, whose folders' other changes wake no one. */
  readonly files?: ReadonlyArray<string> | undefined;
}

export interface WatchFeedOptions extends WatchFeedSpec {
  /**
   * Optional separate callback fired on `drafts@*.json` changes using the same
   * OS directory watch without waking the main page feed queue.
   */
  readonly onDrafts?: Effect.Effect<void> | undefined;
}

export interface WatchFeed {
  /** Reconcile watched directories, arming newly added watches before returning. */
  readonly sync: (spec: WatchFeedSpec) => Effect.Effect<void>;
  /** Drain any queued change notifications prior to a fresh read pass. */
  readonly reset: Effect.Effect<void>;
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
 * Whether this process has heard an event since one of its feeds last added or
 * dropped a directory. Bun reports no error when macOS refuses a watch (which
 * happens once the user's programs hold 1,024 between them). Whenever a directory is
 * added or dropped, Bun registers every watched directory in the process again, so a
 * refusal can silence them all.
 */
let heard = false;

/**
 * Open a scoped filesystem change feed backed by non-recursive `FileSystem.watch`
 * and a bounded coalescing `Queue.sliding<void>(1)`.
 *
 * Every initial directory (and every directory added later via `sync`) awaits
 * `FileSystem.watch`'s `onReady` registration before returning, so callers that
 * open or sync before reading never miss writes landing during the read pass.
 * A watch stays on the folder it was set on when another takes its path, so an event
 * naming a folder, or the page folder in its parent, sets the watches again wherever
 * the folder has changed. So does one naming a path that is gone, since a folder made
 * there at once can go untold (`WATCH_BURST_SETTLE`).
 * When native watching fails (missing directory, `EMFILE`, or unsupported FS),
 * that entry falls back to `WATCH_FALLBACK_INTERVAL` (1s) and retries native
 * watching rather than spinning or polling unconditionally.
 *
 * Until the process has `heard` something, a feed looks every second, and writes a
 * staged file for a working watch to hear.
 */
export const openWatchFeed = Effect.fn("pageInputs.openWatchFeed")(function* (
  options: WatchFeedOptions = {},
): Effect.fn.Return<WatchFeed, never, Scope.Scope | FileSystem.FileSystem | Path.Path> {
  const parentScope = yield* Scope.Scope;
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const onDrafts = options.onDrafts;

  const queue = yield* Queue.sliding<void>(1);
  const folders = yield* Queue.sliding<void>(1);
  const entries = new Map<
    string,
    { readonly scope: Scope.Closeable; readonly folder: string | null }
  >();
  const reconcileLock = yield* Semaphore.make(1);
  let trackedSpec: {
    readonly pageDirs: ReadonlyArray<string>;
    readonly extraDirs: ReadonlyArray<string>;
    readonly files: ReadonlyArray<string>;
  } = { pageDirs: [], extraDirs: [], files: [] };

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
          return (
            trackedSpec.files.includes(changed) ||
            trackedSpec.pageDirs.includes(changed)
          );
        }
        if (pageDir === null) {
          return !STAGED_NAME_RE.test(pathService.basename(changedPath));
        }
        return isPageInput(pageDir, resolveChanged(changedPath), pathService);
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
              Queue.offerUnsafe(folders, undefined);
            }
          };

          const runExit = yield* fs.watch(watchDir, { onReady: onWatchReady }).pipe(
            Stream.runForEach((ev) =>
              Effect.gen(function* () {
                heard = true;
                if (pageDir !== null && onDrafts !== undefined) {
                  const changed = resolveChanged(ev.path);
                  if (isDraftsInput(pageDir, changed, pathService)) {
                    yield* onDrafts;
                    return;
                  }
                }
                if (!accepts(ev.path)) return;
                if (pageDir !== null || filesOnly) {
                  const info = yield* statIfExists(resolveChanged(ev.path)).pipe(
                    Effect.provideService(FileSystem.FileSystem, fs),
                    Effect.orElseSucceed(() => undefined),
                  );
                  if (info === undefined || info.type === "Directory") {
                    yield* Queue.offer(folders, undefined);
                    return;
                  }
                }
                yield* Queue.offer(queue, undefined).pipe(
                  Effect.delay(WATCH_BURST_SETTLE),
                  Effect.forkIn(parentScope),
                );
              }),
            ),
            Effect.provideService(FileSystem.FileSystem, fs),
            Effect.exit,
          );

          markReady();
          const errOpt = Exit.isFailure(runExit)
            ? Cause.findErrorOption(runExit.cause)
            : Option.none();
          const absentFailure = Option.isSome(errOpt) && isAbsentError(errOpt.value);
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
      return entryScope;
    });

  const reconcileOnce = Effect.gen(function* () {
    const desired = new Map<string, readonly [string | null, string]>();
    for (const pageDir of trackedSpec.pageDirs) {
      if (pageDir.length === 0) continue;
      const parent = pathService.dirname(pageDir);
      desired.set(`files:${parent}`, [null, parent]);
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

    let dropped = false;
    for (const [key, entry] of [...entries]) {
      const wanted = desired.get(key);
      if (wanted === undefined || (yield* folderIdentity(wanted[1])) !== entry.folder) {
        entries.delete(key);
        yield* Scope.close(entry.scope, Exit.void);
        dropped = true;
      }
    }

    const toAdd = [...desired].filter(([key]) => !entries.has(key));
    if (toAdd.length === 0 && !dropped) return false;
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
    heard = false;
    yield* Effect.sleep(WATCH_ARM_SETTLE);
    return true;
  }).pipe(
    Effect.provideService(FileSystem.FileSystem, fs),
    Effect.provideService(Path.Path, pathService),
  );

  /** Look again after changing any watch, since a folder can change before watches settle. */
  const reconcile = reconcileLock.withPermits(1)(
    Effect.repeat(reconcileOnce, { while: (changed) => changed }).pipe(Effect.asVoid),
  );

  const sync: WatchFeed["sync"] = (spec) => {
    trackedSpec = {
      pageDirs: [...(spec.pageDirs ?? [])],
      extraDirs: [...(spec.extraDirs ?? [])],
      files: [...(spec.files ?? [])],
    };
    return reconcile;
  };

  yield* sync(options);

  yield* Queue.take(folders).pipe(
    Effect.andThen(Effect.sleep(WATCH_BURST_SETTLE)),
    Effect.andThen(reconcile),
    Effect.andThen(Queue.offer(queue, undefined)),
    Effect.forever,
    Effect.forkIn(parentScope),
  );

  const lookUnlessHeard = Effect.gen(function* () {
    const watched = trackedSpec.pageDirs[0] ?? trackedSpec.extraDirs[0];
    if (heard || watched === undefined) return;
    const staged = pathService.join(watched, `.leaf-${randomHex(8)}`);
    yield* fs
      .writeFileString(staged, "")
      .pipe(Effect.andThen(fs.remove(staged)), Effect.ignore);
    yield* Queue.offer(queue, undefined);
  });
  yield* Effect.sleep(WATCH_FALLBACK_INTERVAL).pipe(
    Effect.andThen(lookUnlessHeard),
    Effect.forever,
    Effect.forkIn(parentScope),
  );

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

/** What a bound file's stamp is named by, before its binding. */
const FILE_STAMP = "$file:";

const claimIdCache = new WeakMap<
  FileSystem.FileSystem,
  Map<string, { readonly stamp: string | null; readonly claimId: string | null }>
>();

/**
 * Collect stamps for claim, session lifecycle, and bound files outside `pageDir`.
 */
const outsideStamps = Effect.fnUntraced(function* (
  pageDir: string,
  canonical = false,
): Effect.fn.Return<
  {
    readonly stamps: ReadonlyArray<readonly [string, unknown]>;
    readonly boundFiles: ReadonlyArray<string>;
  },
  RecordCorruptError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | StateHome
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const home = yield* StateHome;
  const canonicalDir = canonical ? pageDir : yield* canonicalPath(pageDir);
  const stamps: Array<readonly [string, unknown]> = [];

  const claimBasePath = home.claimPath(canonicalDir);
  const claimFilePath = PAGE_CLAIM.file(claimBasePath, pathService);
  const claimStamp = yield* fileStamp(claimFilePath);
  stamps.push(["$claim", claimStamp]);

  let byPath = claimIdCache.get(fs);
  if (byPath === undefined) {
    byPath = new Map();
    claimIdCache.set(fs, byPath);
  }
  const cached = byPath.get(claimFilePath);
  let claimId: string | null;
  if (cached !== undefined && cached.stamp === claimStamp) {
    claimId = cached.claimId;
  } else if (claimStamp === null) {
    claimId = null;
    byPath.set(claimFilePath, { stamp: null, claimId: null });
  } else {
    const claim = yield* PAGE_CLAIM.read(claimBasePath);
    claimId = claim?.id ?? null;
    byPath.set(claimFilePath, { stamp: claimStamp, claimId });
  }

  if (claimId !== null) {
    const lifecycleFilePath = SESSION_LIFECYCLE.file(
      home.sessionFile(claimId, LIFECYCLE_SUFFIX),
      pathService,
    );
    const stateFilePath = SESSION_STATE.file(
      home.sessionFile(claimId, STATE_SUFFIX),
      pathService,
    );
    stamps.push(["$session", yield* fileStamp(lifecycleFilePath)]);
    stamps.push(["$session_state", yield* fileStamp(stateFilePath)]);
  }

  const bindings = yield* boundPaths(canonicalDir).pipe(
    Effect.orElseSucceed(() => new Map<string, string>()),
  );
  for (const [name, target] of bindings) {
    stamps.push([`${FILE_STAMP}${name}`, yield* observedFile(target)]);
  }
  return { stamps, boundFiles: [...bindings.values()] };
});

/**
 * What the page's listing is read from (`pageListing`, page-source.ts): every input less
 * the values it draws. A source counts by its name alone, since a sample's events can
 * wait on one being there.
 */
const listedStamps = (
  stamps: ReadonlyArray<readonly [string, unknown]>,
): ReadonlyArray<readonly [string, unknown]> =>
  stamps
    .filter(([name]) => !name.startsWith(FILE_STAMP))
    .map(([name, stamp]) => [name, name.startsWith(`${DATA_DIR}/`) ? "" : stamp]);

/**
 * Unleased page reading token (`reading`), the one that moves only with what the page's
 * listing says (`listed`), and the bound files the first covers, which may lie outside
 * `pageDir`.
 */
export const unleasedPageReadingMeta = Effect.fn("pageInputs.unleasedPageReadingMeta")(
  function* (
    pageDir: string,
    options?: { readonly canonical?: boolean | undefined },
  ): Effect.fn.Return<
    {
      readonly reading: string;
      readonly listed: string;
      readonly boundFiles: ReadonlyArray<string>;
    },
    RecordCorruptError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path | StateHome
  > {
    const own = yield* pageStamps(pageDir);
    const { stamps: external, boundFiles } = yield* outsideStamps(
      pageDir,
      options?.canonical === true,
    );
    const stamps = [...own, ...external];
    return {
      reading: hashStamps(stamps),
      listed: hashStamps(listedStamps(stamps)),
      boundFiles,
    };
  },
);

/**
 * The listing's token (`listedStamps`) taken under `events.jsonl`'s exclusive lock so it never
 * observes a half-written append.
 */
export const listingReading = Effect.fn("pageInputs.listingReading")(function* (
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
    () =>
      unleasedPageReadingMeta(canonicalDir, { canonical: true }).pipe(
        Effect.map((r) => r.listed),
      ),
    { openExisting: true },
  );
});

/**
 * A token for the page's files, leaving out its log and session lock files.
 */
export const sourceReading = Effect.fn("pageInputs.sourceReading")(function* (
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
