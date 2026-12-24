/**
 * Page inputs and file-stamp readings.
 *
 * Declares every path inside and outside a page directory that moves its
 * reading token (`unleasedPageReading`, `pageReading`, `sourceReadings`) and
 * joins file stamps with presence fingerprints (`joinReading`).
 */
import { Effect, FileSystem, Path, type PlatformError } from "effect";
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
  recordName,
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

const SESSION_FILES: ReadonlySet<string> = new Set([WAITER_LOCK]);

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
