/**
 * Session lifecycle authority (`SESSION@69`) and per-session runtime
 * observations (`SESSION_RUNTIME@74`) (`src/leaf/base/sessions.py`).
 *
 * One atomic lifecycle record owns the session's owner, generation, turn
 * identity, and opening/ending stamps. Lock order is page -> session -> claims:
 * session transitions never acquire page locks, and `_retire` acquires only
 * `claims.lock` (via `heldClaims`) while holding `delivery.lock`.
 */
import {
  DateTime,
  Effect,
  Equal,
  FileSystem,
  Option,
  Path,
  type PlatformError,
  Schema,
} from "effect";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { isAbsentError } from "../storage/files";
import { defineRecord, type RecordCorruptError } from "../storage/records";
import { sessionKey, StateHome, type StateHomeService } from "../storage/state-home";
import { heldClaims } from "./claims";

export const SESSION_SUFFIX = "lifecycle";
export const RUNTIME_SUFFIX = "runtime";
export const SESSION_LOCK_SUFFIX = "delivery.lock";

export type SessionOwner = Readonly<Record<string, unknown>>;

const SessionRecordSchema = Schema.Struct({
  id: Schema.String,
  generation: Schema.String,
  ended: Schema.NullOr(Schema.String),
  turn: Schema.NullOr(Schema.String),
  turn_opened: Schema.NullOr(Schema.String),
  turn_closed: Schema.NullOr(Schema.String),
  began: Schema.String,
  revision: Schema.Int,
  provider: Schema.Boolean,
  owner: Schema.Record(Schema.String, Schema.Unknown),
  transcript_path: Schema.optional(Schema.String),
});

export type SessionRecord = typeof SessionRecordSchema.Type;

export const SESSION = defineRecord<SessionRecord>({
  kind: "session",
  since: 69,
  schema: SessionRecordSchema,
});

const SessionRuntimeSchema = Schema.StructWithRest(
  Schema.Struct({
    root: Schema.optional(Schema.String),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);

export type SessionRuntimeRecord = typeof SessionRuntimeSchema.Type;

export const SESSION_RUNTIME = defineRecord<SessionRuntimeRecord>({
  kind: "session-runtime",
  since: 74,
  schema: SessionRuntimeSchema,
});

/** Current wall time as local RFC 3339 with millisecond precision (`state.now_iso`). */
const nowIso: Effect.Effect<string> = DateTime.now.pipe(
  Effect.map((utc) =>
    DateTime.formatIsoOffset(DateTime.setZone(utc, DateTime.zoneMakeLocal())),
  ),
);

/** Path to `sessionId`'s serialization lock (`sessions.session_lock_path`). */
const sessionLockPath = (home: StateHomeService, sessionId: string): string =>
  home.sessionFile(sessionId, SESSION_LOCK_SUFFIX);

/** Acquire `sessionId`'s lock, creating `sessions/` on first write. */
export const withSessionLock = <A, E, R>(
  sessionId: string,
  use: () => Effect.Effect<A, E, R>,
): Effect.Effect<
  A,
  E | PlatformError.PlatformError | FileLockError | LockTimeoutError,
  R | FileSystem.FileSystem | FileLock | StateHome
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const fileLock = yield* FileLock;
    const home = yield* StateHome;
    yield* fs.makeDirectory(home.sessionsHome, { recursive: true });
    return yield* fileLock.withLock(sessionLockPath(home, sessionId), use);
  });

/** Whether `record` names a session generation that has not ended (`sessions.session_live`). */
export const sessionLive = (
  record: SessionRecord | undefined,
): record is SessionRecord => record !== undefined && record.ended === null;

/**
 * Whether `record`'s latest turn opened or was renewed after `atSeconds` (POSIX
 * seconds) (`sessions._opened_since`).
 */
export const openedSince = (record: SessionRecord, atSeconds: number): boolean => {
  if (record.turn_opened === null) return false;
  const parsed = DateTime.make(record.turn_opened);
  return Option.isSome(parsed) && parsed.value.epochMilliseconds / 1000 > atSeconds;
};

/**
 * Read `sessionId`'s lifecycle record at this Leaf's `SESSION` shape, or
 * `undefined` where none stands (`sessions.session_record`).
 */
export const sessionRecord = Effect.fn("sessions.sessionRecord")(function* (
  sessionId: string,
): Effect.fn.Return<
  SessionRecord | undefined,
  RecordCorruptError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | StateHome
> {
  const home = yield* StateHome;
  return yield* SESSION.read(home.sessionFile(sessionId, SESSION_SUFFIX));
});

const writeSession = Effect.fnUntraced(function* (
  record: SessionRecord,
): Effect.fn.Return<
  SessionRecord,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | StateHome
> {
  const home = yield* StateHome;
  const next: SessionRecord = { ...record, revision: record.revision + 1 };
  return yield* SESSION.write(home.sessionFile(record.id, SESSION_SUFFIX), next);
});

/**
 * Claim into the active generation, or create a new generation after ending
 * (`sessions.ensure_session`). Preserves a desktop Codex chat's validated
 * `transcript_path` when a new generation takes over.
 */
export const ensureSession = Effect.fn("sessions.ensureSession")(function* (
  sessionId: string,
  owner: SessionOwner,
): Effect.fn.Return<
  SessionRecord,
  RecordCorruptError | PlatformError.PlatformError | FileLockError | LockTimeoutError,
  FileSystem.FileSystem | Path.Path | FileLock | StateHome
> {
  return yield* withSessionLock(sessionId, () =>
    Effect.gen(function* () {
      const record = yield* sessionRecord(sessionId);
      if (sessionLive(record)) {
        if (Equal.equals(record.owner, owner)) {
          return record;
        }
        if (Object.keys(record.owner).length === 0) {
          return yield* writeSession({ ...record, owner });
        }
      }

      const now = yield* nowIso;
      const nextRecord: SessionRecord = {
        id: sessionId,
        generation: crypto.randomUUID(),
        ended: null,
        turn: crypto.randomUUID(),
        turn_opened: now,
        turn_closed: null,
        began: now,
        revision: 0,
        provider: false,
        owner,
        ...(owner["chat"] && record?.transcript_path !== undefined
          ? { transcript_path: record.transcript_path }
          : {}),
      };
      return yield* writeSession(nextRecord);
    }),
  );
});

const sessionPaths = Effect.fnUntraced(function* (
  sessionId: string,
): Effect.fn.Return<
  ReadonlyArray<{ readonly path: string; readonly isDirectory: boolean }>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | StateHome
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const home = yield* StateHome;
  const prefix = sessionKey(sessionId);
  const entries = yield* fs
    .readDirectoryEntries(home.sessionsHome)
    .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as const)));
  const found: Array<{ readonly path: string; readonly isDirectory: boolean }> = [];
  for (const entry of entries) {
    if (!entry.name.startsWith(prefix)) continue;
    const separator = entry.name[prefix.length];
    if (separator !== "." && separator !== "@") continue;
    found.push({
      path: pathService.join(home.sessionsHome, entry.name),
      isDirectory: entry.type === "Directory",
    });
  }
  return found;
});

/**
 * Drop per-instance runtime observations while keeping `root`, or remove the
 * runtime record when `root` is absent (`sessions._retire_runtime_locked`).
 * Caller holds `delivery.lock`.
 */
const retireRuntimeLocked = Effect.fnUntraced(function* (
  sessionId: string,
): Effect.fn.Return<
  void,
  RecordCorruptError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | StateHome
> {
  const home = yield* StateHome;
  const runtimePath = home.sessionFile(sessionId, RUNTIME_SUFFIX);
  const record = yield* SESSION_RUNTIME.read(runtimePath);
  if (record === undefined) return;
  const { root } = record;
  if (!root) {
    yield* SESSION_RUNTIME.remove(runtimePath);
  } else if (!Equal.equals(record, { root })) {
    yield* SESSION_RUNTIME.write(runtimePath, { root });
  }
});

/**
 * Remove what an ended session no longer needs under `delivery.lock`
 * (`sessions._retire`).
 */
const retireLocked = Effect.fnUntraced(function* (
  sessionId: string,
): Effect.fn.Return<
  void,
  RecordCorruptError | PlatformError.PlatformError | FileLockError | LockTimeoutError,
  FileSystem.FileSystem | Path.Path | FileLock | StateHome
> {
  const fs = yield* FileSystem.FileSystem;
  const fileLock = yield* FileLock;
  const home = yield* StateHome;
  if ((yield* heldClaims(sessionId)).length > 0) {
    yield* SESSION_RUNTIME.remove(home.sessionFile(sessionId, RUNTIME_SUFFIX));
    return;
  }
  const lock = sessionLockPath(home, sessionId);
  for (const entry of yield* sessionPaths(sessionId)) {
    if (entry.path !== lock && !entry.isDirectory) {
      // A wait lease a running watch still holds stays.
      yield* Effect.scoped(
        Effect.gen(function* () {
          if (Option.isSome(yield* fileLock.takeLease(entry.path))) {
            yield* fs.remove(entry.path, { force: true });
          }
        }),
      );
    }
  }
  yield* fs.remove(lock, { force: true });
});

const endSessionLocked = Effect.fnUntraced(function* (
  sessionId: string,
): Effect.fn.Return<
  void,
  RecordCorruptError | PlatformError.PlatformError | FileLockError | LockTimeoutError,
  FileSystem.FileSystem | Path.Path | FileLock | StateHome
> {
  const record = yield* sessionRecord(sessionId);
  if (record !== undefined) {
    const ended = yield* nowIso;
    yield* writeSession({
      ...record,
      ended,
      turn_closed: record.turn_closed ?? ended,
    });
  }
  yield* retireLocked(sessionId);
});

/**
 * End a process-backed session, or suspend an instance whose owner outlives it
 * (`sessions.end_harness_instance`).
 *
 * - `app_server` owner: no-op (embedded host owns its turns).
 * - `endedAt` (POSIX seconds) earlier than `turn_opened`: no-op (resumed since).
 * - Non-`pid` owner (`job`, `app`, `chat`, `antigravity`): closes open turn and
 *   retires per-instance runtime observations while retaining `root` and lifecycle.
 * - `pid` or empty owner: ends the generation and retires unheld session files.
 */
export const endHarnessInstance = Effect.fn("sessions.endHarnessInstance")(function* (
  sessionId: string,
  endedAt?: number,
): Effect.fn.Return<
  void,
  RecordCorruptError | PlatformError.PlatformError | FileLockError | LockTimeoutError,
  FileSystem.FileSystem | Path.Path | FileLock | StateHome
> {
  if (sessionId.length === 0 || (yield* sessionPaths(sessionId)).length === 0) {
    return;
  }
  yield* withSessionLock(sessionId, () =>
    Effect.gen(function* () {
      const record = yield* sessionRecord(sessionId);
      if (record !== undefined && "app_server" in record.owner) {
        return;
      }
      if (
        record !== undefined &&
        endedAt !== undefined &&
        openedSince(record, endedAt)
      ) {
        return;
      }
      if (
        record !== undefined &&
        Object.keys(record.owner).length > 0 &&
        !("pid" in record.owner)
      ) {
        if (sessionLive(record) && record.turn_closed === null) {
          yield* writeSession({ ...record, turn_closed: yield* nowIso });
        }
        yield* retireRuntimeLocked(sessionId);
        return;
      }
      yield* endSessionLocked(sessionId);
    }),
  );
});
