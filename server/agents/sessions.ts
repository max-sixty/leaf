/**
 * Unified `Sessions` service owning per-session lifecycle (`SESSION_LIFECYCLE`)
 * and operational state (`SESSION_STATE`) under `sessions/<key>.lock`
 * (`src/leaf/base/sessions.py`, `src/leaf/agents/agent_queue.py`,
 * `src/leaf/agents/session_changes.py`, `src/leaf/base/codex_transcript.py`).
 *
 * Replaces Python's 6 per-session files + mutable `CLAIM.wake` with two typed
 * records under one lock, `(generation, revision)` CAS checks, and a
 * discriminated `TurnState` that makes invalid stamp combinations unrepresentable.
 */
import {
  Context,
  DateTime,
  type Duration,
  Effect,
  Equal,
  FileSystem,
  Layer,
  Option,
  Path,
  type PlatformError,
  Predicate,
  Schema,
} from "effect";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { randomHex } from "../platform/fs-ops";
import {
  canonicalPath,
  installedProtocol,
  isAbsentError,
  KERNEL_PROTOCOL,
  pluginRoot,
  recordSince,
} from "../storage/files";
import { pageStands, type RecordCorruptError } from "../storage/records";
import { sessionKey, StateHome } from "../storage/state-home";
import {
  type AntigravityEndpoint,
  type LastWake,
  LIFECYCLE_SUFFIX,
  type LiveTurn,
  type NudgeBackoff,
  PAGE_CLAIM,
  parseAwareInstant,
  sameSessionStamp,
  SESSION_LIFECYCLE,
  SESSION_STATE,
  type SessionChanges,
  type SessionLifecycle,
  type SessionOwner,
  type SessionStamp,
  type SessionState,
  STATE_SUFFIX,
  type TurnState,
} from "./schemas";

/** Interval between tool-boundary status-line checks (seconds). */
const STATUS_RENEWAL_SECONDS = 120;

export type SessionPhase = "unstarted" | "open" | "closed" | "ended";

/** Pure phase reading for a `SessionLifecycle` (`sessions.session_phase`). */
export const sessionPhase = (
  record: SessionLifecycle | null | undefined,
): SessionPhase | undefined => {
  if (record === null || record === undefined) return undefined;
  if (record.endedAt !== null) return "ended";
  return record.turn.kind;
};

/** Whether `record` names a session that has not ended (`sessions.session_live`). */
export const isSessionLive = (
  record: SessionLifecycle | null | undefined,
): record is SessionLifecycle =>
  record !== null && record !== undefined && record.endedAt === null;

/** Whether `record`'s latest turn is open (and matches `turnId` if provided). */
export const isTurnOpen = (
  record: SessionLifecycle | null | undefined,
  turnId?: string,
): boolean =>
  isSessionLive(record) &&
  record.turn.kind === "open" &&
  (turnId === undefined || record.turn.id === turnId);

/** Whether `record`'s latest turn is closed (and matches `turnId` if provided). */
export const isTurnClosed = (
  record: SessionLifecycle | null | undefined,
  turnId?: string,
): boolean =>
  record !== null &&
  record !== undefined &&
  record.turn.kind === "closed" &&
  (turnId === undefined || record.turn.id === turnId);

/** Timestamp of the session's last unanswered wake when the harness is idle again. */
export const unansweredWake = (
  session: SessionLifecycle,
  state: SessionState | null | undefined,
  live: LiveTurn | null,
): string | undefined => {
  const wake = state?.lastWake;
  if (wake === undefined || live === null || live.state !== "idle") return undefined;
  const wakeAt = parseAwareInstant(wake.at);
  const liveSince = parseAwareInstant(live.since);
  if (Option.isNone(wakeAt) || Option.isNone(liveSince)) return undefined;
  const openedRaw =
    session.turn.kind === "open"
      ? session.turn.openedAt
      : session.turn.kind === "closed"
        ? session.turn.openedAt
        : null;
  if (openedRaw !== null) {
    const opened = parseAwareInstant(openedRaw);
    if (
      Option.isSome(opened) &&
      DateTime.toEpochMillis(opened.value) > DateTime.toEpochMillis(wakeAt.value)
    ) {
      return undefined;
    }
  }
  return DateTime.toEpochMillis(liveSince.value) > DateTime.toEpochMillis(wakeAt.value)
    ? wake.at
    : undefined;
};

/** How many wakes have already fired for `page`'s input ending at `newest`. */
export const inputWakes = (
  state: SessionState | null | undefined,
  page: string,
  newest: string,
): number => {
  const entry = state?.wokenByPage?.[page];
  return entry !== undefined && entry.newest === newest ? entry.wakes : 0;
};

/** Pages pointed at for the exact `(turnId, openedAt)` turn incarnation. */
export const pointedPages = (
  state: SessionState | null | undefined,
  turnId: string,
  openedAt: string,
): Readonly<Record<string, number>> => {
  const entry = state?.pointed;
  if (entry === undefined || entry.turn !== turnId || entry.openedAt !== openedAt) {
    return {};
  }
  return { ...entry.pages };
};

const openedSince = (record: SessionLifecycle, atSeconds: number): boolean => {
  const openedRaw =
    record.turn.kind === "open"
      ? record.turn.openedAt
      : record.turn.kind === "closed"
        ? record.turn.openedAt
        : null;
  if (openedRaw === null) return false;
  const parsed = parseAwareInstant(openedRaw);
  return (
    Option.isSome(parsed) && DateTime.toEpochMillis(parsed.value) / 1000 > atSeconds
  );
};

const closedTurnFor = (turn: TurnState, at: string): TurnState =>
  turn.kind === "closed"
    ? turn
    : turn.kind === "open"
      ? { kind: "closed", id: turn.id, openedAt: turn.openedAt, closedAt: at }
      : { kind: "closed", id: null, openedAt: null, closedAt: at };

const isEmptyState = (state: SessionState): boolean =>
  state.hooksRan === undefined &&
  state.hookRoot === undefined &&
  state.statusCheckedAt === undefined &&
  state.pointed === undefined &&
  state.dialogSince === undefined &&
  (state.queuedLines === undefined || state.queuedLines.length === 0) &&
  state.changes === undefined &&
  state.antigravityEndpoint === undefined &&
  state.lastWake === undefined &&
  (state.wokenByPage === undefined || Object.keys(state.wokenByPage).length === 0) &&
  (state.nudgeBackoff === undefined || Object.keys(state.nudgeBackoff).length === 0);

const pruneState = (state: SessionState): SessionState => {
  const out: { -readonly [K in keyof SessionState]?: SessionState[K] } = {};
  if (state.hooksRan !== undefined) out.hooksRan = state.hooksRan;
  if (state.hookRoot !== undefined) out.hookRoot = state.hookRoot;
  if (state.statusCheckedAt !== undefined) out.statusCheckedAt = state.statusCheckedAt;
  if (state.pointed !== undefined) out.pointed = state.pointed;
  if (state.dialogSince !== undefined) out.dialogSince = state.dialogSince;
  if (state.queuedLines !== undefined && state.queuedLines.length > 0) {
    out.queuedLines = state.queuedLines;
  }
  if (state.changes !== undefined) out.changes = state.changes;
  if (state.antigravityEndpoint !== undefined) {
    out.antigravityEndpoint = state.antigravityEndpoint;
  }
  if (state.lastWake !== undefined) out.lastWake = state.lastWake;
  if (state.wokenByPage !== undefined && Object.keys(state.wokenByPage).length > 0) {
    out.wokenByPage = state.wokenByPage;
  }
  if (state.nudgeBackoff !== undefined && Object.keys(state.nudgeBackoff).length > 0) {
    out.nudgeBackoff = state.nudgeBackoff;
  }
  return out;
};

const CodexTranscriptMetaSchema = Schema.fromJsonString(
  Schema.Struct({
    type: Schema.Literal("session_meta"),
    payload: Schema.Struct({
      id: Schema.NonEmptyString,
    }),
  }),
);
const decodeCodexMeta = Schema.decodeUnknownOption(CodexTranscriptMetaSchema);

const CodexTranscriptEventSchema = Schema.fromJsonString(
  Schema.Struct({
    type: Schema.Literal("event_msg"),
    timestamp: Schema.NonEmptyString,
    payload: Schema.Struct({
      type: Schema.Literals(["task_started", "task_complete", "turn_aborted"]),
      turn_id: Schema.NonEmptyString,
    }),
  }),
);
const decodeCodexEvent = Schema.decodeUnknownOption(CodexTranscriptEventSchema);

interface ParsedCodexTranscript {
  readonly sessionId: string;
  readonly started: ReadonlySet<string>;
  readonly turn: string | null;
  readonly openedAt: string | null;
  readonly closedAt: string | null;
}

/**
 * Pure parser for complete newline-terminated lines of a Codex native rollout
 * transcript (`src/leaf/base/codex_transcript.py`). Ignores any unterminated
 * trailing fragment.
 */
export const parseCodexTranscript = (
  text: string,
): ParsedCodexTranscript | undefined => {
  const firstNl = text.indexOf("\n");
  if (firstNl === -1) return undefined;
  const meta = decodeCodexMeta(text.slice(0, firstNl));
  if (Option.isNone(meta)) return undefined;

  const lastNl = text.lastIndexOf("\n");
  const started = new Set<string>();
  let turn: string | null = null;
  let openedAt: string | null = null;
  let closedAt: string | null = null;

  let pos = firstNl + 1;
  while (pos < lastNl) {
    const nextNl = text.indexOf("\n", pos);
    const end = nextNl === -1 ? lastNl : nextNl;
    const line = text.slice(pos, end);
    pos = end + 1;
    if (!line.includes('"event_msg"')) continue;
    const event = decodeCodexEvent(line);
    if (Option.isNone(event)) continue;
    if (Option.isNone(parseAwareInstant(event.value.timestamp))) continue;
    const { type, turn_id } = event.value.payload;
    if (type === "task_started") {
      started.add(turn_id);
      turn = turn_id;
      openedAt = event.value.timestamp;
      closedAt = null;
    } else if (turn_id === turn) {
      closedAt = event.value.timestamp;
    }
  }

  return {
    sessionId: meta.value.payload.id,
    started,
    turn,
    openedAt,
    closedAt,
  };
};

interface WakeUpdate {
  readonly lastWake?: LastWake | null | undefined;
  readonly countPageWake?:
    | { readonly page: string; readonly newest: string }
    | undefined;
  readonly nudgeBackoff?:
    | { readonly page: string; readonly backoff: NudgeBackoff | null }
    | undefined;
}

type SessionError =
  | RecordCorruptError
  | PlatformError.PlatformError
  | FileLockError
  | LockTimeoutError;

export interface SessionsService {
  readonly readLifecycle: (
    sessionId: string,
  ) => Effect.Effect<
    SessionLifecycle | null,
    RecordCorruptError | PlatformError.PlatformError
  >;
  readonly readState: (
    sessionId: string,
  ) => Effect.Effect<
    SessionState | null,
    RecordCorruptError | PlatformError.PlatformError
  >;
  readonly hasOtherLifecycleShape: (
    sessionId: string,
  ) => Effect.Effect<boolean, PlatformError.PlatformError>;
  readonly ensure: (
    sessionId: string,
    owner: SessionOwner,
  ) => Effect.Effect<SessionLifecycle, SessionError>;
  readonly promptTurn: (
    sessionId: string,
    turnId?: string,
  ) => Effect.Effect<SessionLifecycle | null, SessionError>;
  readonly stepTurn: (
    sessionId: string,
    expected?: SessionStamp,
  ) => Effect.Effect<SessionLifecycle | null, SessionError>;
  readonly openTurn: (
    sessionId: string,
  ) => Effect.Effect<SessionLifecycle | null, SessionError>;
  readonly startTurn: (
    sessionId: string,
    turnId: string,
    expected: SessionStamp | null,
  ) => Effect.Effect<SessionLifecycle | null, SessionError>;
  readonly advanceTurn: (
    sessionId: string,
    options: {
      readonly turnId?: string | undefined;
      readonly running: boolean;
      readonly observedAt?: string | undefined;
    },
  ) => Effect.Effect<SessionLifecycle | null, SessionError>;
  readonly closeTurn: (
    sessionId: string,
    options?: {
      readonly turnId?: string | undefined;
      readonly expected?: SessionStamp | undefined;
      readonly endedAtSeconds?: number | undefined;
    },
  ) => Effect.Effect<boolean, SessionError>;
  readonly endSession: (sessionId: string) => Effect.Effect<void, SessionError>;
  readonly endHarnessInstance: (
    sessionId: string,
    options?: { readonly endedAtSeconds?: number | undefined },
  ) => Effect.Effect<void, SessionError>;
  readonly takeUp: (
    over: SessionLifecycle,
    owner: SessionOwner,
  ) => Effect.Effect<SessionLifecycle | null, SessionError>;
  readonly carryOn: (
    over: SessionLifecycle,
    newSessionId: string,
    owner: SessionOwner,
  ) => Effect.Effect<SessionLifecycle | null, SessionError>;
  readonly actingTurn: (
    sessionId: string | null | undefined,
  ) => Effect.Effect<string | null, RecordCorruptError | PlatformError.PlatformError>;
  readonly recordHookSeen: (
    sessionId: string,
    root?: string,
  ) => Effect.Effect<boolean, SessionError>;
  readonly hooksRan: (
    sessionId: string,
  ) => Effect.Effect<boolean, RecordCorruptError | PlatformError.PlatformError>;
  readonly hooksBehind: (
    sessionId: string,
  ) => Effect.Effect<
    string | undefined,
    RecordCorruptError | PlatformError.PlatformError
  >;
  readonly statusCheckDue: (
    sessionId: string,
  ) => Effect.Effect<boolean, RecordCorruptError | PlatformError.PlatformError>;
  readonly takeStatusCheck: (
    sessionId: string,
    options?: { readonly deadline?: Duration.Input | undefined },
  ) => Effect.Effect<
    boolean,
    RecordCorruptError | PlatformError.PlatformError | FileLockError
  >;
  readonly notePointed: (
    sessionId: string,
    turnId: string,
    openedAt: string,
    pages: Readonly<Record<string, number>>,
    options?: { readonly deadline?: Duration.Input | undefined },
  ) => Effect.Effect<
    boolean,
    RecordCorruptError | PlatformError.PlatformError | FileLockError
  >;
  readonly noteDialog: (
    sessionId: string,
    shown: boolean,
  ) => Effect.Effect<void, SessionError>;
  readonly queueLines: (
    sessionId: string,
    lines: ReadonlyArray<string>,
  ) => Effect.Effect<void, SessionError>;
  readonly takeQueuedLines: (
    sessionId: string,
    lines?: ReadonlyArray<string>,
  ) => Effect.Effect<ReadonlyArray<string>, SessionError>;
  readonly setChanges: (
    sessionId: string,
    changes: SessionChanges,
  ) => Effect.Effect<SessionChanges, SessionError>;
  readonly listChanges: Effect.Effect<
    ReadonlyArray<SessionChanges>,
    RecordCorruptError | PlatformError.PlatformError
  >;
  readonly setAntigravityEndpoint: (
    sessionId: string,
    endpoint: AntigravityEndpoint | null,
  ) => Effect.Effect<void, SessionError>;
  readonly updateWake: (
    sessionId: string,
    update: WakeUpdate,
  ) => Effect.Effect<SessionState, SessionError>;
  readonly clearWake: (
    sessionId: string,
    page?: string,
  ) => Effect.Effect<void, SessionError>;
  readonly syncTranscriptTurn: (
    sessionId: string,
    transcriptPath?: string,
  ) => Effect.Effect<SessionLifecycle | null, SessionError>;
  readonly retireDead: (
    ownerLives: (session: SessionLifecycle) => Effect.Effect<boolean>,
  ) => Effect.Effect<number, SessionError>;
}

export class Sessions extends Context.Service<Sessions, SessionsService>()(
  "leaf/server/agents/Sessions",
) {
  static readonly layer: Layer.Layer<
    Sessions,
    never,
    FileSystem.FileSystem | Path.Path | FileLock | StateHome
  > = Layer.effect(
    Sessions,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const fileLock = yield* FileLock;
      const home = yield* StateHome;

      const withFsPath = <A, E>(
        eff: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
      ): Effect.Effect<A, E> =>
        eff.pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
        );

      const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));
      const nowEpochSeconds = DateTime.now.pipe(
        Effect.map((dt) => DateTime.toEpochMillis(dt) / 1000),
      );

      const lifecyclePath = (sessionId: string) =>
        home.sessionFile(sessionId, LIFECYCLE_SUFFIX);
      const statePath = (sessionId: string) =>
        home.sessionFile(sessionId, STATE_SUFFIX);

      const withSessionLock = <A, E>(
        sessionId: string,
        use: () => Effect.Effect<A, E>,
        options?: { readonly deadline?: Duration.Input | undefined },
      ): Effect.Effect<
        A,
        E | PlatformError.PlatformError | FileLockError | LockTimeoutError
      > =>
        fs
          .makeDirectory(home.sessionsDir, { recursive: true })
          .pipe(
            Effect.andThen(
              fileLock.withLock(home.sessionLockPath(sessionId), () => use(), options),
            ),
          );

      const readLifecycle = Effect.fn("Sessions.readLifecycle")(function* (
        sessionId: string,
      ): Effect.fn.Return<
        SessionLifecycle | null,
        RecordCorruptError | PlatformError.PlatformError
      > {
        if (!sessionId) return null;
        const found = yield* withFsPath(
          SESSION_LIFECYCLE.read(lifecyclePath(sessionId)),
        );
        return found ?? null;
      });

      const readState = Effect.fn("Sessions.readState")(function* (
        sessionId: string,
      ): Effect.fn.Return<
        SessionState | null,
        RecordCorruptError | PlatformError.PlatformError
      > {
        if (!sessionId) return null;
        const found = yield* withFsPath(SESSION_STATE.read(statePath(sessionId)));
        return found ?? null;
      });

      const hasOtherLifecycleShape = Effect.fn("Sessions.hasOtherLifecycleShape")(
        function* (
          sessionId: string,
        ): Effect.fn.Return<boolean, PlatformError.PlatformError> {
          if (!sessionId) return false;
          const others = yield* withFsPath(
            SESSION_LIFECYCLE.others(lifecyclePath(sessionId)),
          );
          return others.length > 0;
        },
      );

      const writeLifecycleLocked = (
        record: Omit<SessionLifecycle, "revision"> & { readonly revision: number },
      ) =>
        withFsPath(
          SESSION_LIFECYCLE.write(lifecyclePath(record.id), {
            ...record,
            revision: record.revision + 1,
          }),
        );

      const writeOrRemoveStateLocked = (sessionId: string, next: SessionState) => {
        const cleaned = pruneState(next);
        if (isEmptyState(cleaned)) {
          return withFsPath(SESSION_STATE.remove(statePath(sessionId))).pipe(
            Effect.as(cleaned),
          );
        }
        return withFsPath(SESSION_STATE.write(statePath(sessionId), cleaned));
      };

      const makeNewSession = (
        sessionId: string,
        owner: SessionOwner,
        beganAt: string,
      ): Omit<SessionLifecycle, "revision"> & { readonly revision: number } => ({
        id: sessionId,
        generation: randomHex(16),
        revision: 0,
        beganAt,
        endedAt: null,
        providerNamedTurns: false,
        owner,
        turn: { kind: "unstarted" },
      });

      const sessionEntries = (
        sessionId: string,
      ): Effect.Effect<ReadonlyArray<string>, PlatformError.PlatformError> =>
        Effect.gen(function* () {
          const prefix = sessionKey(sessionId);
          const names = yield* fs
            .readDirectory(home.sessionsDir)
            .pipe(
              Effect.catchIf(isAbsentError, () => Effect.succeed([] as Array<string>)),
            );
          const paths: Array<string> = [];
          for (const name of names) {
            if (name.startsWith(`${prefix}.`) || name.startsWith(`${prefix}@`)) {
              paths.push(pathService.join(home.sessionsDir, name));
            }
          }
          return paths;
        });

      const hasStandingClaim = (
        sessionId: string,
      ): Effect.Effect<boolean, RecordCorruptError | PlatformError.PlatformError> =>
        Effect.gen(function* () {
          const claimPaths = yield* withFsPath(PAGE_CLAIM.glob(home.claimsHome)).pipe(
            Effect.catchIf(
              (err) => err.reason._tag === "PermissionDenied",
              () => Effect.succeed([] as ReadonlyArray<string>),
            ),
          );
          for (const claimFile of claimPaths) {
            const claim = yield* withFsPath(PAGE_CLAIM.read(claimFile));
            if (claim === undefined || claim.id !== sessionId) continue;
            if (
              yield* pageStands(claim.page).pipe(
                Effect.provideService(FileSystem.FileSystem, fs),
              )
            ) {
              return true;
            }
          }
          return false;
        });

      const retireSessionLocked = (
        sessionId: string,
      ): Effect.Effect<void, RecordCorruptError | PlatformError.PlatformError> =>
        Effect.gen(function* () {
          if (yield* hasStandingClaim(sessionId)) {
            yield* withFsPath(SESSION_STATE.remove(statePath(sessionId)));
            return;
          }
          const lockFile = home.sessionLockPath(sessionId);
          for (const entryPath of yield* sessionEntries(sessionId)) {
            if (entryPath === lockFile) continue;
            const info = yield* fs
              .stat(entryPath)
              .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
            if (info === undefined || info.type === "Directory") continue;
            yield* fileLock.unlinkIfUnheld(entryPath);
          }
          yield* fs.remove(lockFile, { force: true });
        });

      const advanceTurnLocked = (
        sessionId: string,
        options: {
          readonly turnId?: string | undefined;
          readonly running: boolean;
          readonly observedAt?: string | undefined;
        },
      ): Effect.Effect<
        SessionLifecycle | null,
        RecordCorruptError | PlatformError.PlatformError
      > =>
        Effect.gen(function* () {
          const at = options.observedAt ?? (yield* nowIso);
          let record:
            | (Omit<SessionLifecycle, "revision"> & { readonly revision: number })
            | null = yield* readLifecycle(sessionId);
          if (record === null) {
            record = makeNewSession(sessionId, { kind: "unowned" }, at);
          }
          if (record.endedAt !== null) {
            return null;
          }
          if (options.running) {
            if (
              options.turnId !== undefined &&
              record.turn.kind === "closed" &&
              record.turn.id === options.turnId
            ) {
              return null;
            }
            const providerNamedTurns =
              options.turnId !== undefined || record.providerNamedTurns;
            const nextTurnId =
              options.turnId ??
              (record.turn.kind === "open" ? record.turn.id : randomHex(8));
            if (
              record.turn.kind === "open" &&
              record.turn.id === nextTurnId &&
              record.revision > 0
            ) {
              return record as SessionLifecycle;
            }
            return yield* writeLifecycleLocked({
              ...record,
              providerNamedTurns,
              turn: { kind: "open", id: nextTurnId, openedAt: at },
            });
          }
          const currentTurnId =
            record.turn.kind === "unstarted" ? null : record.turn.id;
          if (options.turnId !== undefined && options.turnId !== currentTurnId) {
            return null;
          }
          return yield* writeLifecycleLocked({
            ...record,
            turn: closedTurnFor(record.turn, at),
          });
        });

      const ensure = Effect.fn("Sessions.ensure")(function* (
        sessionId: string,
        owner: SessionOwner,
      ): Effect.fn.Return<SessionLifecycle, SessionError> {
        return yield* withSessionLock(sessionId, () =>
          Effect.gen(function* () {
            const record = yield* readLifecycle(sessionId);
            if (isSessionLive(record)) {
              if (Equal.equals(record.owner, owner)) {
                return record;
              }
              if (record.owner.kind === "unowned") {
                return yield* writeLifecycleLocked({ ...record, owner });
              }
            }
            const opened = yield* nowIso;
            const next = makeNewSession(sessionId, owner, opened);
            return yield* writeLifecycleLocked({
              ...next,
              ...(owner.kind === "codex-chat" && record?.transcriptPath !== undefined
                ? { transcriptPath: record.transcriptPath }
                : {}),
              turn: { kind: "open", id: randomHex(8), openedAt: opened },
            });
          }),
        );
      });

      const promptTurn = Effect.fn("Sessions.promptTurn")(function* (
        sessionId: string,
        turnId?: string,
      ): Effect.fn.Return<SessionLifecycle | null, SessionError> {
        return yield* withSessionLock(sessionId, () =>
          Effect.gen(function* () {
            let record = yield* readLifecycle(sessionId);
            if (record !== null && !isSessionLive(record)) {
              record = yield* writeLifecycleLocked(
                makeNewSession(sessionId, { kind: "unowned" }, yield* nowIso),
              );
            }
            if (
              isTurnOpen(record, turnId) &&
              record !== null &&
              record.turn.kind === "open"
            ) {
              return yield* writeLifecycleLocked({
                ...record,
                turn: {
                  kind: "open",
                  id: record.turn.id,
                  openedAt: yield* nowIso,
                },
              });
            }
            return yield* advanceTurnLocked(sessionId, { turnId, running: true });
          }),
        );
      });

      const stepTurn = Effect.fn("Sessions.stepTurn")(function* (
        sessionId: string,
        expected?: SessionStamp,
      ): Effect.fn.Return<SessionLifecycle | null, SessionError> {
        return yield* withSessionLock(sessionId, () =>
          Effect.gen(function* () {
            const record = yield* readLifecycle(sessionId);
            if (!isSessionLive(record) || record.turn.kind !== "open") return null;
            if (expected !== undefined && !sameSessionStamp(record, expected)) {
              return null;
            }
            const prevTurn = record.turn;
            const renewedAt = yield* nowIso;
            const renewed = yield* writeLifecycleLocked({
              ...record,
              turn: { kind: "open", id: prevTurn.id, openedAt: renewedAt },
            });
            const state = yield* readState(sessionId);
            if (
              state?.pointed !== undefined &&
              state.pointed.turn === prevTurn.id &&
              state.pointed.openedAt === prevTurn.openedAt
            ) {
              yield* writeOrRemoveStateLocked(sessionId, {
                ...state,
                pointed: { ...state.pointed, openedAt: renewedAt },
              });
            }
            return renewed;
          }),
        );
      });

      const openTurn = Effect.fn("Sessions.openTurn")(function* (
        sessionId: string,
      ): Effect.fn.Return<SessionLifecycle | null, SessionError> {
        return yield* withSessionLock(sessionId, () =>
          Effect.gen(function* () {
            const record = yield* readLifecycle(sessionId);
            if (record !== null && record.providerNamedTurns && !isTurnOpen(record)) {
              return null;
            }
            return yield* advanceTurnLocked(sessionId, { running: true });
          }),
        );
      });

      const startTurn = Effect.fn("Sessions.startTurn")(function* (
        sessionId: string,
        turnId: string,
        expected: SessionStamp | null,
      ): Effect.fn.Return<SessionLifecycle | null, SessionError> {
        return yield* withSessionLock(sessionId, () =>
          Effect.gen(function* () {
            const current = yield* readLifecycle(sessionId);
            if (!sameSessionStamp(current, expected)) {
              if (
                current !== null &&
                expected !== null &&
                current.generation === expected.generation &&
                current.providerNamedTurns &&
                isTurnOpen(current, turnId)
              ) {
                return current;
              }
              return null;
            }
            return yield* advanceTurnLocked(sessionId, { turnId, running: true });
          }),
        );
      });

      const advanceTurn = Effect.fn("Sessions.advanceTurn")(function* (
        sessionId: string,
        options: {
          readonly turnId?: string | undefined;
          readonly running: boolean;
          readonly observedAt?: string | undefined;
        },
      ): Effect.fn.Return<SessionLifecycle | null, SessionError> {
        return yield* withSessionLock(sessionId, () =>
          advanceTurnLocked(sessionId, options),
        );
      });

      const closeTurn = Effect.fn("Sessions.closeTurn")(function* (
        sessionId: string,
        options?: {
          readonly turnId?: string | undefined;
          readonly expected?: SessionStamp | undefined;
          readonly endedAtSeconds?: number | undefined;
        },
      ): Effect.fn.Return<boolean, SessionError> {
        return yield* withSessionLock(sessionId, () =>
          Effect.gen(function* () {
            const record = yield* readLifecycle(sessionId);
            if (!isSessionLive(record)) return false;
            if (
              options?.expected !== undefined &&
              !sameSessionStamp(record, options.expected)
            ) {
              return false;
            }
            if (
              options?.endedAtSeconds !== undefined &&
              (isTurnClosed(record) || openedSince(record, options.endedAtSeconds))
            ) {
              return false;
            }
            const updated = yield* advanceTurnLocked(sessionId, {
              turnId: options?.turnId,
              running: false,
            });
            return updated !== null;
          }),
        );
      });

      const endSessionLocked = (sessionId: string) =>
        Effect.gen(function* () {
          const record = yield* readLifecycle(sessionId);
          if (record !== null) {
            const endedAt = yield* nowIso;
            yield* writeLifecycleLocked({
              ...record,
              endedAt,
              turn: closedTurnFor(record.turn, endedAt),
            });
          }
          yield* retireSessionLocked(sessionId);
        });

      const endSession = Effect.fn("Sessions.endSession")(function* (
        sessionId: string,
      ): Effect.fn.Return<void, SessionError> {
        if (!sessionId || (yield* sessionEntries(sessionId)).length === 0) {
          return;
        }
        yield* withSessionLock(sessionId, () => endSessionLocked(sessionId));
      });

      const endHarnessInstance = Effect.fn("Sessions.endHarnessInstance")(function* (
        sessionId: string,
        options?: { readonly endedAtSeconds?: number | undefined },
      ): Effect.fn.Return<void, SessionError> {
        if (!sessionId || (yield* sessionEntries(sessionId)).length === 0) {
          return;
        }
        yield* withSessionLock(sessionId, () =>
          Effect.gen(function* () {
            const record = yield* readLifecycle(sessionId);
            if (record !== null && record.owner.kind === "app-server") {
              return;
            }
            if (
              record !== null &&
              options?.endedAtSeconds !== undefined &&
              openedSince(record, options.endedAtSeconds)
            ) {
              return;
            }
            if (
              record !== null &&
              record.owner.kind !== "unowned" &&
              record.owner.kind !== "pid"
            ) {
              if (!isTurnClosed(record)) {
                yield* advanceTurnLocked(sessionId, {
                  turnId: record.turn.kind === "open" ? record.turn.id : undefined,
                  running: false,
                });
              }
              const state = yield* readState(sessionId);
              if (state !== null) {
                yield* writeOrRemoveStateLocked(sessionId, {
                  ...(state.hookRoot !== undefined ? { hookRoot: state.hookRoot } : {}),
                  ...(state.queuedLines !== undefined
                    ? { queuedLines: state.queuedLines }
                    : {}),
                  ...(state.changes !== undefined ? { changes: state.changes } : {}),
                  ...(state.antigravityEndpoint !== undefined
                    ? { antigravityEndpoint: state.antigravityEndpoint }
                    : {}),
                });
              }
              return;
            }
            yield* endSessionLocked(sessionId);
          }),
        );
      });

      const takeUp = Effect.fn("Sessions.takeUp")(function* (
        over: SessionLifecycle,
        owner: SessionOwner,
      ): Effect.fn.Return<SessionLifecycle | null, SessionError> {
        return yield* withSessionLock(over.id, () =>
          Effect.gen(function* () {
            const current = yield* readLifecycle(over.id);
            if (!sameSessionStamp(current, over)) return null;
            const now = yield* nowIso;
            return yield* writeLifecycleLocked({
              ...over,
              owner,
              endedAt: null,
              beganAt: now,
              turn: { kind: "closed", id: null, openedAt: null, closedAt: now },
            });
          }),
        );
      });

      const carryOn = Effect.fn("Sessions.carryOn")(function* (
        over: SessionLifecycle,
        newSessionId: string,
        owner: SessionOwner,
      ): Effect.fn.Return<SessionLifecycle | null, SessionError> {
        return yield* withSessionLock(newSessionId, () =>
          Effect.gen(function* () {
            const existing = yield* readLifecycle(newSessionId);
            if (existing !== null) return null;
            const now = yield* nowIso;
            const begun = makeNewSession(newSessionId, owner, now);
            return yield* writeLifecycleLocked({
              ...begun,
              providerNamedTurns: over.providerNamedTurns,
              turn: { kind: "closed", id: null, openedAt: null, closedAt: now },
            });
          }),
        );
      });

      const actingTurn = Effect.fn("Sessions.actingTurn")(function* (
        sessionId: string | null | undefined,
      ): Effect.fn.Return<
        string | null,
        RecordCorruptError | PlatformError.PlatformError
      > {
        if (!sessionId) return null;
        const record = yield* readLifecycle(sessionId);
        if (!isSessionLive(record)) return null;
        return record.turn.kind === "unstarted" ? null : record.turn.id;
      });

      const updateState = <A>(
        sessionId: string,
        change: (
          current: SessionState,
        ) => Effect.Effect<
          readonly [SessionState | undefined, A],
          RecordCorruptError | PlatformError.PlatformError
        >,
        options?: { readonly deadline?: Duration.Input | undefined },
      ): Effect.Effect<A, SessionError> =>
        withSessionLock(
          sessionId,
          () =>
            Effect.gen(function* () {
              const current = (yield* readState(sessionId)) ?? {};
              const [next, result] = yield* change(current);
              if (next !== undefined && !Equal.equals(next, current)) {
                yield* writeOrRemoveStateLocked(sessionId, next);
              }
              return result;
            }),
          options,
        );

      const recordHookSeen = Effect.fn("Sessions.recordHookSeen")(function* (
        sessionId: string,
        root?: string,
      ): Effect.fn.Return<boolean, SessionError> {
        const resolved = yield* withFsPath(
          root !== undefined ? canonicalPath(root) : pluginRoot(),
        );
        const existing = yield* readState(sessionId);
        const moved = existing?.hookRoot !== resolved;
        if (!moved && existing?.hooksRan === true) {
          return false;
        }
        yield* updateState(sessionId, (cur) =>
          Effect.succeed([
            { ...cur, hooksRan: true, hookRoot: resolved },
            undefined,
          ] as const),
        );
        return moved;
      });

      const hooksRan = Effect.fn("Sessions.hooksRan")(function* (
        sessionId: string,
      ): Effect.fn.Return<boolean, RecordCorruptError | PlatformError.PlatformError> {
        const state = yield* readState(sessionId);
        return state?.hooksRan === true;
      });

      const hooksBehind = Effect.fn("Sessions.hooksBehind")(function* (
        sessionId: string,
      ): Effect.fn.Return<
        string | undefined,
        RecordCorruptError | PlatformError.PlatformError
      > {
        const state = yield* readState(sessionId);
        const hookRoot = state?.hookRoot;
        if (hookRoot === undefined) return undefined;
        const currentRoot = yield* withFsPath(pluginRoot());
        if (hookRoot === currentRoot) return undefined;
        const proto = yield* withFsPath(installedProtocol(hookRoot));
        return proto !== undefined && proto < KERNEL_PROTOCOL ? hookRoot : undefined;
      });

      const isStatusDue = (state: SessionState | null, nowSeconds: number): boolean => {
        const checked = state?.statusCheckedAt;
        return checked === undefined || nowSeconds - checked >= STATUS_RENEWAL_SECONDS;
      };

      const statusCheckDue = Effect.fn("Sessions.statusCheckDue")(function* (
        sessionId: string,
      ): Effect.fn.Return<boolean, RecordCorruptError | PlatformError.PlatformError> {
        const state = yield* readState(sessionId);
        return isStatusDue(state, yield* nowEpochSeconds);
      });

      const takeStatusCheck = Effect.fn("Sessions.takeStatusCheck")(function* (
        sessionId: string,
        options?: { readonly deadline?: Duration.Input | undefined },
      ): Effect.fn.Return<
        boolean,
        RecordCorruptError | PlatformError.PlatformError | FileLockError
      > {
        if (!(yield* statusCheckDue(sessionId))) return false;
        return yield* updateState(
          sessionId,
          (cur) =>
            Effect.gen(function* () {
              const now = yield* nowEpochSeconds;
              if (!isStatusDue(cur, now)) return [undefined, false] as const;
              return [{ ...cur, statusCheckedAt: now }, true] as const;
            }),
          options,
        ).pipe(Effect.catchTag("LockTimeoutError", () => Effect.succeed(false)));
      });

      const notePointed = Effect.fn("Sessions.notePointed")(function* (
        sessionId: string,
        turnId: string,
        openedAt: string,
        pages: Readonly<Record<string, number>>,
        options?: { readonly deadline?: Duration.Input | undefined },
      ): Effect.fn.Return<
        boolean,
        RecordCorruptError | PlatformError.PlatformError | FileLockError
      > {
        return yield* updateState(
          sessionId,
          (cur) =>
            Effect.gen(function* () {
              const lifecycle = yield* readLifecycle(sessionId);
              if (
                lifecycle === null ||
                lifecycle.turn.kind !== "open" ||
                lifecycle.turn.id !== turnId ||
                lifecycle.turn.openedAt !== openedAt
              ) {
                return [undefined, false] as const;
              }
              const previous = cur.pointed;
              const noted =
                previous !== undefined &&
                previous.turn === turnId &&
                previous.openedAt === openedAt
                  ? previous.pages
                  : {};
              return [
                {
                  ...cur,
                  pointed: {
                    turn: turnId,
                    openedAt,
                    pages: { ...noted, ...pages },
                  },
                },
                true,
              ] as const;
            }),
          options,
        ).pipe(Effect.catchTag("LockTimeoutError", () => Effect.succeed(false)));
      });

      const noteDialog = Effect.fn("Sessions.noteDialog")(function* (
        sessionId: string,
        shown: boolean,
      ): Effect.fn.Return<void, SessionError> {
        const existing = yield* readState(sessionId);
        if (shown === (existing?.dialogSince !== undefined)) return;
        yield* updateState(sessionId, (cur) =>
          Effect.gen(function* () {
            if (shown) {
              return [{ ...cur, dialogSince: yield* nowIso }, undefined] as const;
            }
            const { dialogSince: _dropped, ...rest } = cur;
            return [rest, undefined] as const;
          }),
        );
      });

      const queueLines = Effect.fn("Sessions.queueLines")(function* (
        sessionId: string,
        lines: ReadonlyArray<string>,
      ): Effect.fn.Return<void, SessionError> {
        if (lines.length === 0) return;
        yield* updateState(sessionId, (cur) =>
          Effect.succeed([
            { ...cur, queuedLines: [...(cur.queuedLines ?? []), ...lines] },
            undefined,
          ] as const),
        );
      });

      const takeQueuedLines = Effect.fn("Sessions.takeQueuedLines")(function* (
        sessionId: string,
        lines?: ReadonlyArray<string>,
      ): Effect.fn.Return<ReadonlyArray<string>, SessionError> {
        if (lines !== undefined && lines.length === 0) return [];
        return yield* updateState<ReadonlyArray<string>>(sessionId, (cur) => {
          const existing = [...(cur.queuedLines ?? [])];
          if (existing.length === 0) return Effect.succeed([undefined, []] as const);
          if (lines === undefined) {
            const { queuedLines: _dropped, ...rest } = cur;
            return Effect.succeed([rest, existing] as const);
          }
          const taken: Array<string> = [];
          for (const line of lines) {
            const idx = existing.indexOf(line);
            if (idx !== -1) {
              existing.splice(idx, 1);
              taken.push(line);
            }
          }
          if (taken.length === 0) return Effect.succeed([undefined, []] as const);
          const { queuedLines: _dropped, ...rest } = cur;
          const next: SessionState =
            existing.length > 0 ? { ...rest, queuedLines: existing } : rest;
          return Effect.succeed([next, taken] as const);
        });
      });

      const setChanges = Effect.fn("Sessions.setChanges")(function* (
        sessionId: string,
        changes: SessionChanges,
      ): Effect.fn.Return<SessionChanges, SessionError> {
        return yield* updateState(sessionId, (cur) =>
          Effect.succeed([{ ...cur, changes }, changes] as const),
        );
      });

      const listChanges: Effect.Effect<
        ReadonlyArray<SessionChanges>,
        RecordCorruptError | PlatformError.PlatformError
      > = Effect.gen(function* () {
        const files = yield* withFsPath(
          SESSION_STATE.glob(home.sessionsDir, `*.${STATE_SUFFIX}`),
        );
        const found: Array<SessionChanges> = [];
        for (const filePath of files) {
          const state = yield* withFsPath(SESSION_STATE.read(filePath));
          if (state?.changes !== undefined) {
            found.push(state.changes);
          }
        }
        return found;
      }).pipe(Effect.withSpan("Sessions.listChanges"));

      const setAntigravityEndpoint = Effect.fn("Sessions.setAntigravityEndpoint")(
        function* (
          sessionId: string,
          endpoint: AntigravityEndpoint | null,
        ): Effect.fn.Return<void, SessionError> {
          yield* updateState(sessionId, (cur) => {
            if (endpoint === null) {
              const { antigravityEndpoint: _dropped, ...rest } = cur;
              return Effect.succeed([rest, undefined] as const);
            }
            return Effect.succeed([
              { ...cur, antigravityEndpoint: endpoint },
              undefined,
            ] as const);
          });
        },
      );

      const updateWake = Effect.fn("Sessions.updateWake")(function* (
        sessionId: string,
        update: WakeUpdate,
      ): Effect.fn.Return<SessionState, SessionError> {
        return yield* updateState<SessionState>(sessionId, (cur) => {
          let next: SessionState = { ...cur };
          if (update.lastWake === null) {
            const { lastWake: _dropped, ...rest } = next;
            next = rest;
          } else if (update.lastWake !== undefined) {
            next = { ...next, lastWake: update.lastWake };
          }
          if (update.countPageWake !== undefined) {
            const { page, newest } = update.countPageWake;
            const prevCount = inputWakes(next, page, newest);
            next = {
              ...next,
              wokenByPage: {
                ...(next.wokenByPage ?? {}),
                [page]: { newest, wakes: prevCount + 1 },
              },
            };
          }
          if (update.nudgeBackoff !== undefined) {
            const { page, backoff } = update.nudgeBackoff;
            const currentMap = { ...(next.nudgeBackoff ?? {}) };
            if (backoff === null) {
              delete currentMap[page];
            } else {
              currentMap[page] = backoff;
            }
            const { nudgeBackoff: _dropped, ...rest } = next;
            next =
              Object.keys(currentMap).length > 0
                ? { ...rest, nudgeBackoff: currentMap }
                : rest;
          }
          return Effect.succeed([next, pruneState(next)] as const);
        });
      });

      const clearWake = Effect.fn("Sessions.clearWake")(function* (
        sessionId: string,
        page?: string,
      ): Effect.fn.Return<void, SessionError> {
        yield* updateState(sessionId, (cur) => {
          if (page === undefined) {
            const {
              lastWake: _lw,
              wokenByPage: _wbp,
              nudgeBackoff: _nb,
              ...rest
            } = cur;
            return Effect.succeed([rest, undefined] as const);
          }
          const wokenByPage = { ...(cur.wokenByPage ?? {}) };
          const nudgeBackoff = { ...(cur.nudgeBackoff ?? {}) };
          delete wokenByPage[page];
          delete nudgeBackoff[page];
          const { wokenByPage: _wbp, nudgeBackoff: _nb, ...rest } = cur;
          const next: SessionState = {
            ...rest,
            ...(Object.keys(wokenByPage).length > 0 ? { wokenByPage } : {}),
            ...(Object.keys(nudgeBackoff).length > 0 ? { nudgeBackoff } : {}),
          };
          return Effect.succeed([next, undefined] as const);
        });
      });

      const syncTranscriptTurn = Effect.fn("Sessions.syncTranscriptTurn")(function* (
        sessionId: string,
        transcriptPath?: string,
      ): Effect.fn.Return<SessionLifecycle | null, SessionError> {
        const expected = yield* readLifecycle(sessionId);
        if (
          transcriptPath === undefined &&
          expected !== null &&
          !isSessionLive(expected)
        ) {
          return expected;
        }
        const source = transcriptPath ?? expected?.transcriptPath;
        if (source === undefined || source.length === 0) {
          return expected;
        }
        const resolvedPath = pathService.resolve(source);
        const text = yield* fs
          .readFileString(resolvedPath)
          .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
        if (text === undefined) return expected;

        const parsed = parseCodexTranscript(text);
        if (parsed === undefined || parsed.sessionId !== sessionId) {
          return expected;
        }
        const expectedTurnId =
          expected !== null && expected.turn.kind !== "unstarted"
            ? expected.turn.id
            : null;
        const ordered = expectedTurnId !== null && parsed.started.has(expectedTurnId);

        return yield* withSessionLock(sessionId, () =>
          Effect.gen(function* () {
            let current = yield* readLifecycle(sessionId);
            if (!sameSessionStamp(current, expected)) {
              return current;
            }
            if (current === null) {
              const now = yield* nowIso;
              current = yield* writeLifecycleLocked({
                ...makeNewSession(sessionId, { kind: "unowned" }, now),
                transcriptPath: resolvedPath,
              });
            } else if (current.transcriptPath !== resolvedPath) {
              current = yield* writeLifecycleLocked({
                ...current,
                transcriptPath: resolvedPath,
              });
            }
            if (!isSessionLive(current) || parsed.turn === null) {
              return current;
            }
            const currentTurnId =
              current.turn.kind === "unstarted" ? null : current.turn.id;
            if (parsed.turn !== currentTurnId) {
              if (current.providerNamedTurns && !ordered) {
                return current;
              }
              current = yield* advanceTurnLocked(sessionId, {
                turnId: parsed.turn,
                running: true,
                observedAt: parsed.openedAt ?? undefined,
              });
            }
            if (
              current !== null &&
              parsed.closedAt !== null &&
              !isTurnClosed(current)
            ) {
              current = yield* advanceTurnLocked(sessionId, {
                turnId: parsed.turn,
                running: false,
                observedAt: parsed.closedAt,
              });
            }
            return current;
          }),
        );
      });

      const hasNewerLifecycleShape = (sessionId: string) =>
        withFsPath(SESSION_LIFECYCLE.others(lifecyclePath(sessionId))).pipe(
          Effect.map((paths) =>
            paths.some((other) => {
              const since = recordSince(pathService.basename(other));
              return Predicate.isNumber(since) && since > SESSION_LIFECYCLE.since;
            }),
          ),
        );

      const retireDead = Effect.fn("Sessions.retireDead")(function* (
        ownerLives: (session: SessionLifecycle) => Effect.Effect<boolean>,
      ): Effect.fn.Return<number, SessionError> {
        const files = yield* withFsPath(
          SESSION_LIFECYCLE.glob(home.sessionsDir, `*.${LIFECYCLE_SUFFIX}`),
        );
        let retired = 0;
        for (const filePath of files) {
          const record = yield* withFsPath(SESSION_LIFECYCLE.read(filePath));
          if (record === undefined) continue;
          const live = isSessionLive(record);
          if (
            (live && record.owner.kind === "unowned") ||
            (yield* hasStandingClaim(record.id))
          ) {
            continue;
          }
          if (live && (yield* ownerLives(record))) {
            continue;
          }
          // Open lock without O_CREAT so a concurrent `endSession` that removed
          // the session never gets a recreated empty lock file left behind.
          const didRetire = yield* fileLock
            .withLock(
              home.sessionLockPath(record.id),
              () =>
                Effect.gen(function* () {
                  const current = yield* readLifecycle(record.id);
                  if (
                    sameSessionStamp(current, record) &&
                    !(yield* hasNewerLifecycleShape(record.id))
                  ) {
                    yield* retireSessionLocked(record.id);
                    return true;
                  }
                  return false;
                }),
              { openExisting: true },
            )
            .pipe(
              Effect.catchIf(
                (err) =>
                  err._tag === "FileLockError" &&
                  err.operation === "open" &&
                  (err.errno === 2 || err.message.includes("ENOENT")),
                () => Effect.succeed(false),
              ),
            );
          if (didRetire) retired++;
        }
        return retired;
      });

      return Sessions.of({
        readLifecycle,
        readState,
        hasOtherLifecycleShape,
        ensure,
        promptTurn,
        stepTurn,
        openTurn,
        startTurn,
        advanceTurn,
        closeTurn,
        endSession,
        endHarnessInstance,
        takeUp,
        carryOn,
        actingTurn,
        recordHookSeen,
        hooksRan,
        hooksBehind,
        statusCheckDue,
        takeStatusCheck,
        notePointed,
        noteDialog,
        queueLines,
        takeQueuedLines,
        setChanges,
        listChanges,
        setAntigravityEndpoint,
        updateWake,
        clearWake,
        syncTranscriptTurn,
        retireDead,
      });
    }),
  );
}
