/**
 * Unified `Sessions` service owning per-session lifecycle (`SESSION_LIFECYCLE`)
 * and operational state (`SESSION_STATE`) under `sessions/<key>.delivery.lock`.
 *
 * Uses `(generation, revision)` CAS tokens, `DateTime.Utc` instants decoded
 * directly by record schemas, and a discriminated `TurnState` that makes
 * invalid stamp combinations unrepresentable.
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
} from "effect";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { parseRfc3339Utc } from "../platform/rfc3339";
import { providing, randomHex } from "../platform/util";
import { PICKUP_GRACE } from "../records/activity";
import {
  canonicalPath,
  installedProtocol,
  isAbsentError,
  isPermissionDenied,
  KERNEL_PROTOCOL,
  protocolOrder,
  pluginRoot,
} from "../storage/files";
import { type LockedRecordError, pageExists } from "../storage/records";
import { sessionKey } from "../platform/session-paths";
import { StateHome } from "../storage/state-home";
import { makeCodexTranscripts } from "./codex-transcript";
import {
  LIFECYCLE_SUFFIX,
  type LiveTurn,
  PAGE_CLAIM,
  type PageClaim,
  sameSessionStamp,
  SESSION_LIFECYCLE,
  SESSION_STATE,
  CHANGES_SUFFIX,
  SESSION_CHANGES,
  type SessionChanges,
  type SessionLifecycle,
  type SessionOwner,
  type SessionStamp,
  type SessionState,
  STATE_SUFFIX,
  type TurnState,
  inOtherTerminal,
} from "./schemas";

/** Whether `record` names a session that has not ended. */
export const isSessionLive = (
  record: SessionLifecycle | null | undefined,
): record is SessionLifecycle =>
  record !== null && record !== undefined && record.endedAt === null;

/** Whether `record`'s latest turn is open (and matches `turnId` if provided). */
export const isTurnOpen = (
  record: SessionLifecycle | null | undefined,
  turnId?: string,
): record is SessionLifecycle & {
  readonly turn: Extract<TurnState, { readonly kind: "open" }>;
} =>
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

/** Whether `record`'s latest turn closed cut short, by the user's interrupt, a request
 *  that failed or the end of the process that ran it. */
export const isTurnCut = (record: SessionLifecycle | null | undefined): boolean =>
  record?.turn.kind === "closed" && record.turn.cut === true;

/**
 * Whether Codex holds back what its adapter queues. After an interrupt it starts no queued
 * message until the user writes in the terminal (`on_thread_idle` and `wake_if_loaded`
 * in its queue extension). A desktop chat is left out, since the adapter also wakes its app.
 */
export const isQueueHeld = (record: SessionLifecycle | null | undefined): boolean =>
  isTurnCut(record) && record?.owner.kind !== "codex-chat";

/** How long a wake may take to open its turn before the session may be woken again. */
export const SUCCESSOR_SECONDS = 5;

const openedSince = (record: SessionLifecycle, at: DateTime.Utc): boolean => {
  const opened = record.turn.kind === "unstarted" ? null : record.turn.openedAt;
  return opened !== null && DateTime.isGreaterThan(opened, at);
};

/** When the session was last woken, where no turn of its has opened since. */
const wakeWithoutTurn = (
  session: SessionLifecycle | null,
  state: SessionState | null | undefined,
): DateTime.Utc | undefined => {
  const at = state?.lastWake?.at;
  return at === undefined || (session !== null && openedSince(session, at))
    ? undefined
    : at;
};

/**
 * Whether the wake sent at `at` started the process that runs the session, which has yet
 * to take its prompt. Claude Code says such a process is idle while it loads the
 * conversation, so that idle doesn't mean the wake came to nothing. It has as long as an
 * update has to be picked up.
 */
const startedByWake = (
  live: LiveTurn | null,
  at: DateTime.Utc,
  now: DateTime.Utc,
): boolean =>
  live?.starting !== undefined &&
  live.starting > DateTime.toEpochMillis(at) &&
  DateTime.isLessThan(now, DateTime.addDuration(at, PICKUP_GRACE));

/**
 * Whether the last wake may still open its turn: while the process it started loads, and
 * otherwise for a few seconds. A running process gets no longer, since Claude Code can
 * hold the message for the user to allow, and nothing says so.
 */
export const wakeOpening = (
  session: SessionLifecycle | null,
  state: SessionState | null | undefined,
  live: LiveTurn | null,
  now: DateTime.Utc,
): boolean => {
  const at = wakeWithoutTurn(session, state);
  return (
    at !== undefined &&
    (startedByWake(live, at, now) ||
      DateTime.toEpochMillis(now) - DateTime.toEpochMillis(at) <
        SUCCESSOR_SECONDS * 1000)
  );
};

/** Timestamp of the session's last unanswered wake when the harness is idle again. */
export const unansweredWake = (
  session: SessionLifecycle,
  state: SessionState | null | undefined,
  live: LiveTurn | null,
  now: DateTime.Utc,
): string | undefined => {
  const at = wakeWithoutTurn(session, state);
  if (at === undefined || live?.state !== "idle" || startedByWake(live, at, now)) {
    return undefined;
  }
  const liveSince = parseRfc3339Utc(live.since);
  return Option.isSome(liveSince) && DateTime.isGreaterThan(liveSince.value, at)
    ? DateTime.formatIso(at)
    : undefined;
};

/** Active or closed turn id recorded on `lifecycle`, or `null` when unstarted/absent. */
export const turnIdOf = (
  lifecycle: SessionLifecycle | null | undefined,
): string | null =>
  lifecycle !== null && lifecycle !== undefined && lifecycle.turn.kind !== "unstarted"
    ? lifecycle.turn.id
    : null;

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
  openedAt: DateTime.Utc,
): Readonly<Record<string, number>> => {
  const entry = state?.pointed;
  if (
    entry === undefined ||
    entry.turn !== turnId ||
    !Equal.equals(entry.openedAt, openedAt)
  ) {
    return {};
  }
  return { ...entry.pages };
};

const closedTurnFor = (
  turn: TurnState,
  at: DateTime.Utc,
): Extract<TurnState, { kind: "closed" }> =>
  turn.kind === "closed"
    ? turn
    : turn.kind === "open"
      ? { kind: "closed", id: turn.id, openedAt: turn.openedAt, closedAt: at }
      : { kind: "closed", id: null, openedAt: null, closedAt: at };

/** `record` as its process leaves it: what that process had started has stopped, however
 *  it ended, since a lost connection and a closed window end it alike. */
const leftByProcess = (record: SessionLifecycle, at: DateTime.Utc, cut = true) => ({
  ...record,
  beganAt: at,
  turn: {
    kind: "closed" as const,
    id: null,
    openedAt: record.turn.kind === "unstarted" ? null : record.turn.openedAt,
    closedAt: at,
    ...(cut && { cut: true as const }),
  },
});

/** Fields that survive a session restart (`endHarnessInstance` and claimed `endSession`). */
const preservePersistentState = (state: SessionState): SessionState => ({
  hookRoot: state.hookRoot,
  queuedLines: state.queuedLines,
  endpointAskedPid: state.endpointAskedPid,
  t3CliPath: state.t3CliPath,
  movedPages: state.movedPages,
  wokenByPage: state.wokenByPage,
});

const hasStateFields = (state: SessionState): boolean =>
  Object.values(state).some((value) => {
    if (value === undefined) return false;
    if (Array.isArray(value)) return value.length > 0;
    return true;
  });

/** The claims that name `sessionId`, found by its links, or every claim on the machine. */
export const readClaims = Effect.fn("sessions.readClaims")(function* (
  home: StateHome["Service"],
  sessionId?: string,
): Effect.fn.Return<
  ReadonlyArray<{
    readonly payloadPath: string;
    readonly claim: PageClaim;
  }>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const names = yield* PAGE_CLAIM.glob(
    sessionId === undefined ? home.claimsHome : home.sessionClaims(sessionId),
  ).pipe(Effect.catchIf(isPermissionDenied, () => Effect.succeed([])));
  const claims = yield* Effect.forEach(names, (name) => {
    const payloadPath = pathService.join(home.claimsHome, pathService.basename(name));
    return PAGE_CLAIM.read(payloadPath).pipe(
      Effect.map((claim) =>
        claim !== undefined && (sessionId === undefined || claim.id === sessionId)
          ? [{ payloadPath, claim }]
          : [],
      ),
    );
  });
  return claims.flat();
});

export interface SessionsService {
  readonly readLifecycle: (
    sessionId: string,
  ) => Effect.Effect<SessionLifecycle | null, PlatformError.PlatformError>;
  readonly readState: (
    sessionId: string,
  ) => Effect.Effect<SessionState | null, PlatformError.PlatformError>;
  readonly updateState: <A>(
    sessionId: string,
    change: (
      current: SessionState,
    ) => Effect.Effect<
      readonly [SessionState | undefined, A],
      PlatformError.PlatformError
    >,
    options?: { readonly deadline?: Duration.Input | undefined },
  ) => Effect.Effect<A, LockedRecordError>;
  readonly readChanges: (
    sessionId: string,
  ) => Effect.Effect<SessionChanges | undefined, PlatformError.PlatformError>;
  /** Rewrite what the session names as its own; `change` returns undefined to leave it. */
  readonly updateChanges: (
    sessionId: string,
    change: (current: SessionChanges | undefined) => SessionChanges | undefined,
  ) => Effect.Effect<SessionChanges | undefined, LockedRecordError>;
  readonly ensure: (
    sessionId: string,
    owner: SessionOwner,
  ) => Effect.Effect<SessionLifecycle, LockedRecordError>;
  /** `outlived` says that a subagent or fork of the session's works on from before. */
  readonly promptTurn: (
    sessionId: string,
    turnId?: string,
    outlived?: boolean,
  ) => Effect.Effect<SessionLifecycle | null, LockedRecordError>;
  readonly stepTurn: (
    sessionId: string,
    expected?: SessionStamp,
  ) => Effect.Effect<SessionLifecycle | null, LockedRecordError>;
  readonly openTurn: (
    sessionId: string,
  ) => Effect.Effect<SessionLifecycle | null, LockedRecordError>;
  readonly startTurn: (
    sessionId: string,
    turnId: string,
    expected: SessionStamp | null,
  ) => Effect.Effect<SessionLifecycle | null, LockedRecordError>;
  readonly advanceTurn: (
    sessionId: string,
    options: {
      readonly turnId?: string | undefined;
      readonly running: boolean;
      readonly observedAt?: DateTime.Utc | undefined;
    },
  ) => Effect.Effect<SessionLifecycle | null, LockedRecordError>;
  readonly closeTurn: (
    sessionId: string,
    options?: {
      readonly turnId?: string | undefined;
      readonly expected?: SessionStamp | null | undefined;
      readonly endedAt?: DateTime.Utc | undefined;
      readonly cut?: boolean | undefined;
    },
  ) => Effect.Effect<boolean, LockedRecordError>;
  readonly endSession: (sessionId: string) => Effect.Effect<void, LockedRecordError>;
  readonly endHarnessInstance: (
    sessionId: string,
    options?: {
      readonly endedAt?: DateTime.Utc | undefined;
      readonly owner?: SessionOwner | undefined;
      /** Where the harness has its saved conversation as it ends. */
      readonly transcriptPath?: string | undefined;
    },
  ) => Effect.Effect<void, LockedRecordError>;
  /** Give the session to `owner`. `running` says that the process it had still runs, as
   *  where a second terminal resumes the conversation, so that its work hasn't stopped. */
  readonly takeUp: (
    over: SessionLifecycle,
    owner: SessionOwner,
    options?: { readonly running?: boolean | undefined },
  ) => Effect.Effect<SessionLifecycle | null, LockedRecordError>;
  readonly carryOn: (
    over: SessionLifecycle,
    newSessionId: string,
    owner: SessionOwner,
  ) => Effect.Effect<SessionLifecycle | null, LockedRecordError>;
  readonly actingTurn: (
    sessionId: string | null | undefined,
  ) => Effect.Effect<string | null, PlatformError.PlatformError>;
  readonly recordHookSeen: (
    sessionId: string,
    root?: string,
  ) => Effect.Effect<boolean, LockedRecordError>;
  readonly hooksBehind: (
    sessionId: string,
  ) => Effect.Effect<string | undefined, PlatformError.PlatformError>;
  readonly notePointed: (
    sessionId: string,
    expected: SessionLifecycle,
    pages: Readonly<Record<string, number>>,
    options?: { readonly deadline?: Duration.Input | undefined },
  ) => Effect.Effect<boolean, PlatformError.PlatformError | FileLockError>;
  readonly noteTurnSaid: (
    sessionId: string,
    said: LiveTurn["state"] | null,
    /** When the turn it was said of opened. */
    opened: DateTime.Utc | null,
  ) => Effect.Effect<void, LockedRecordError>;
  readonly queueLines: (
    sessionId: string,
    lines: ReadonlyArray<string>,
  ) => Effect.Effect<void, LockedRecordError>;
  readonly takeQueuedLines: (
    sessionId: string,
    lines: ReadonlyArray<string>,
  ) => Effect.Effect<ReadonlyArray<string>, LockedRecordError>;
  readonly listChanges: Effect.Effect<
    ReadonlyArray<SessionChanges>,
    PlatformError.PlatformError
  >;
  readonly syncTranscriptTurn: (
    sessionId: string,
    transcriptPath?: string,
  ) => Effect.Effect<SessionLifecycle | null, LockedRecordError>;
  /** Keep where the harness says it saves the session's conversation and runs it. */
  readonly recordTranscript: (
    expected: SessionLifecycle | null,
    transcriptPath: string | null | undefined,
    folder?: string | null,
  ) => Effect.Effect<SessionLifecycle | null, LockedRecordError>;
  /** The file whose changes are the session's prompts, stops and end. */
  readonly lifecycleFile: (sessionId: string) => string;
  readonly retireDead: (
    ownerLives: (session: SessionLifecycle) => Effect.Effect<boolean>,
  ) => Effect.Effect<number, LockedRecordError>;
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

      const withFsPath = yield* providing(FileSystem.FileSystem, Path.Path);

      const lifecyclePath = (sessionId: string) =>
        home.sessionFile(sessionId, LIFECYCLE_SUFFIX);
      const statePath = (sessionId: string) =>
        home.sessionFile(sessionId, STATE_SUFFIX);

      const withSessionLock = <A, E, R = never>(
        sessionId: string,
        use: () => Effect.Effect<A, E, R>,
        options?: { readonly deadline?: Duration.Input | undefined },
      ): Effect.Effect<
        A,
        E | PlatformError.PlatformError | FileLockError | LockTimeoutError,
        R
      > =>
        fs
          .makeDirectory(home.sessionsDir, { recursive: true })
          .pipe(
            Effect.andThen(
              fileLock.withLock(home.sessionLockPath(sessionId), () => use(), options),
            ),
          );

      const readLifecycle: SessionsService["readLifecycle"] = Effect.fn(
        "Sessions.readLifecycle",
      )(function* (sessionId) {
        if (!sessionId) return null;
        const found = yield* SESSION_LIFECYCLE.read(lifecyclePath(sessionId));
        return found ?? null;
      }, withFsPath);

      const readState: SessionsService["readState"] = Effect.fn("Sessions.readState")(
        function* (sessionId) {
          if (!sessionId) return null;
          const found = yield* SESSION_STATE.read(statePath(sessionId));
          return found ?? null;
        },
        withFsPath,
      );

      const writeLifecycleLocked = (
        record: SessionLifecycle,
        revision: number = record.revision + 1,
      ) =>
        withFsPath(
          SESSION_LIFECYCLE.write(lifecyclePath(record.id), {
            ...record,
            revision,
          }),
        );

      const writeOrRemoveStateLocked = Effect.fnUntraced(function* (
        sessionId: string,
        next: SessionState,
      ) {
        if (!hasStateFields(next)) {
          yield* SESSION_STATE.remove(statePath(sessionId));
          return next;
        }
        return yield* SESSION_STATE.write(statePath(sessionId), next);
      }, withFsPath);

      const makeNewSession = (
        sessionId: string,
        owner: SessionOwner,
        beganAt: DateTime.Utc,
      ): SessionLifecycle => ({
        id: sessionId,
        generation: randomHex(16),
        revision: 1,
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
            if (name.startsWith(`${prefix}.`)) {
              paths.push(pathService.join(home.sessionsDir, name));
            }
          }
          return paths;
        });

      const hasExistingClaim = Effect.fnUntraced(function* (sessionId: string) {
        const moved = (yield* readState(sessionId))?.movedPages ?? [];
        const named = yield* readClaims(home, sessionId);
        for (const page of [...moved, ...named.map(({ claim }) => claim.page)]) {
          if (yield* pageExists(page)) return true;
        }
        return false;
      }, withFsPath);

      const pruneStateForRestartLocked = (
        sessionId: string,
      ): Effect.Effect<void, PlatformError.PlatformError> =>
        Effect.gen(function* () {
          const state = yield* readState(sessionId);
          if (state !== null) {
            yield* writeOrRemoveStateLocked(sessionId, preservePersistentState(state));
          }
        });

      const retireSessionLocked = (
        sessionId: string,
      ): Effect.Effect<void, PlatformError.PlatformError> =>
        Effect.gen(function* () {
          if (yield* hasExistingClaim(sessionId)) {
            yield* pruneStateForRestartLocked(sessionId);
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
          yield* fs.remove(home.sessionClaims(sessionId), {
            recursive: true,
            force: true,
          });
          yield* fs.remove(lockFile, { force: true });
        });

      const advanceTurnLocked = (
        sessionId: string,
        options: {
          readonly turnId?: string | undefined;
          readonly running: boolean;
          readonly observedAt?: DateTime.Utc | undefined;
          readonly cut?: boolean | undefined;
          readonly outlived?: boolean | undefined;
        },
      ): Effect.Effect<SessionLifecycle | null, PlatformError.PlatformError> =>
        Effect.gen(function* () {
          const at = options.observedAt ?? (yield* DateTime.now);
          const existing = yield* readLifecycle(sessionId);
          const isNew = existing === null;
          const record = existing ?? makeNewSession(sessionId, { kind: "unowned" }, at);
          const nextRevision = isNew ? 1 : record.revision + 1;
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
            if (record.turn.kind === "open" && record.turn.id === nextTurnId) {
              return record;
            }
            const { outlivedTurns = [], ...rest } = record;
            return yield* writeLifecycleLocked(
              {
                ...rest,
                ...(options.outlived && {
                  outlivedTurns: isTurnCut(record)
                    ? [...outlivedTurns, turnIdOf(record) ?? ""]
                    : outlivedTurns,
                }),
                providerNamedTurns,
                turn: { kind: "open", id: nextTurnId, openedAt: at },
              },
              nextRevision,
            );
          }
          const currentTurnId = turnIdOf(record);
          if (options.turnId !== undefined && options.turnId !== currentTurnId) {
            return null;
          }
          return yield* writeLifecycleLocked(
            {
              ...record,
              turn: {
                ...closedTurnFor(record.turn, at),
                ...(options.cut && { cut: true as const }),
              },
              ...(options.cut &&
                currentTurnId !== null && {
                  cutTurns: [...(record.cutTurns ?? []), currentTurnId],
                }),
            },
            nextRevision,
          );
        });

      const ensure = Effect.fn("Sessions.ensure")(function* (
        sessionId: string,
        owner: SessionOwner,
      ): Effect.fn.Return<SessionLifecycle, LockedRecordError> {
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
            const opened = yield* DateTime.now;
            const next = makeNewSession(sessionId, owner, opened);
            // An Antigravity conversation that a new process runs goes on with its pages.
            const reopened =
              isSessionLive(record) &&
              record.owner.kind === "antigravity" &&
              owner.kind === "antigravity";
            // Hooks that ran in an earlier process say nothing of this one's.
            yield* pruneStateForRestartLocked(sessionId);
            return yield* writeLifecycleLocked(
              {
                ...next,
                ...(reopened ? { generation: record.generation } : {}),
                ...(record?.transcriptPath !== undefined
                  ? { transcriptPath: record.transcriptPath }
                  : {}),
                ...(record?.folder !== undefined ? { folder: record.folder } : {}),
                turn: { kind: "open", id: randomHex(8), openedAt: opened },
              },
              reopened ? record.revision + 1 : 1,
            );
          }),
        );
      });

      const promptTurn = Effect.fn("Sessions.promptTurn")(function* (
        sessionId: string,
        turnId?: string,
        outlived?: boolean,
      ): Effect.fn.Return<SessionLifecycle | null, LockedRecordError> {
        return yield* withSessionLock(sessionId, () =>
          Effect.gen(function* () {
            let record = yield* readLifecycle(sessionId);
            if (record !== null && !isSessionLive(record)) {
              record = yield* writeLifecycleLocked(
                makeNewSession(sessionId, { kind: "unowned" }, yield* DateTime.now),
                1,
              );
            }
            if (isTurnOpen(record, turnId)) {
              return yield* writeLifecycleLocked({
                ...record,
                turn: {
                  kind: "open",
                  id: record.turn.id,
                  openedAt: yield* DateTime.now,
                },
              });
            }
            return yield* advanceTurnLocked(sessionId, {
              turnId,
              running: true,
              outlived,
            });
          }),
        );
      });

      const stepTurn = Effect.fn("Sessions.stepTurn")(function* (
        sessionId: string,
        expected?: SessionStamp,
      ): Effect.fn.Return<SessionLifecycle | null, LockedRecordError> {
        return yield* withSessionLock(sessionId, () =>
          Effect.gen(function* () {
            const record = yield* readLifecycle(sessionId);
            if (!isTurnOpen(record)) return null;
            if (expected !== undefined && !sameSessionStamp(record, expected)) {
              return null;
            }
            const prevTurn = record.turn;
            const renewedAt = yield* DateTime.now;
            const renewed = yield* writeLifecycleLocked({
              ...record,
              turn: { kind: "open", id: prevTurn.id, openedAt: renewedAt },
            });
            const state = yield* readState(sessionId);
            if (
              state?.pointed !== undefined &&
              state.pointed.turn === prevTurn.id &&
              Equal.equals(state.pointed.openedAt, prevTurn.openedAt)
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
      ): Effect.fn.Return<SessionLifecycle | null, LockedRecordError> {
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
      ): Effect.fn.Return<SessionLifecycle | null, LockedRecordError> {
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
          readonly observedAt?: DateTime.Utc | undefined;
        },
      ): Effect.fn.Return<SessionLifecycle | null, LockedRecordError> {
        return yield* withSessionLock(sessionId, () =>
          advanceTurnLocked(sessionId, options),
        );
      });

      const closeTurn = Effect.fn("Sessions.closeTurn")(function* (
        sessionId: string,
        options?: {
          readonly turnId?: string | undefined;
          readonly expected?: SessionStamp | null | undefined;
          readonly endedAt?: DateTime.Utc | undefined;
          readonly cut?: boolean | undefined;
        },
      ): Effect.fn.Return<boolean, LockedRecordError> {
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
              options?.endedAt !== undefined &&
              (isTurnClosed(record) || openedSince(record, options.endedAt))
            ) {
              return false;
            }
            const updated = yield* advanceTurnLocked(sessionId, {
              turnId: options?.turnId,
              running: false,
              observedAt: options?.endedAt,
              cut: options?.cut,
            });
            return updated !== null;
          }),
        );
      });

      const endSessionLocked = (sessionId: string) =>
        Effect.gen(function* () {
          const record = yield* readLifecycle(sessionId);
          if (record !== null) {
            const endedAt = yield* DateTime.now;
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
      ): Effect.fn.Return<void, LockedRecordError> {
        if (!sessionId || (yield* sessionEntries(sessionId)).length === 0) {
          return;
        }
        yield* withSessionLock(sessionId, () => endSessionLocked(sessionId));
      });

      const endHarnessInstance = Effect.fn("Sessions.endHarnessInstance")(function* (
        sessionId: string,
        options?: {
          readonly endedAt?: DateTime.Utc | undefined;
          readonly owner?: SessionOwner | undefined;
          readonly transcriptPath?: string | undefined;
        },
      ): Effect.fn.Return<void, LockedRecordError> {
        if (!sessionId || (yield* sessionEntries(sessionId)).length === 0) {
          return;
        }
        yield* withSessionLock(sessionId, () =>
          Effect.gen(function* () {
            const record = yield* readLifecycle(sessionId);
            // Codex says it of each thread as its background process restarts too.
            if (
              record?.owner.kind === "app-server" ||
              record?.owner.kind === "codex-thread"
            ) {
              return;
            }
            if (inOtherTerminal(record?.owner, options?.owner)) return;
            if (
              record !== null &&
              options?.endedAt !== undefined &&
              openedSince(record, options.endedAt)
            ) {
              return;
            }
            // A closed conversation is kept for its pages, which a comment can reopen.
            const outlives =
              record?.owner.kind === "conversation"
                ? yield* hasExistingClaim(sessionId)
                : record?.owner.kind !== "unowned" && record?.owner.kind !== "pid";
            if (record !== null && outlives) {
              const at = yield* DateTime.now;
              yield* writeLifecycleLocked({
                ...(record.owner.kind === "conversation"
                  ? { ...leftByProcess(record, at), owner: { kind: "conversation" } }
                  : record.owner.kind === "antigravity"
                    ? leftByProcess(record, at, false)
                    : { ...record, turn: closedTurnFor(record.turn, at) }),
                ...(options?.transcriptPath
                  ? { transcriptPath: options.transcriptPath }
                  : {}),
              });
              yield* pruneStateForRestartLocked(sessionId);
              return;
            }
            yield* endSessionLocked(sessionId);
          }),
        );
      });

      const takeUp = Effect.fn("Sessions.takeUp")(function* (
        over: SessionLifecycle,
        owner: SessionOwner,
        options?: { readonly running?: boolean | undefined },
      ): Effect.fn.Return<SessionLifecycle | null, LockedRecordError> {
        return yield* withSessionLock(over.id, () =>
          Effect.gen(function* () {
            const current = yield* readLifecycle(over.id);
            // The process before may have written its end since `over` was read.
            if (
              current?.generation !== over.generation ||
              !Equal.equals(current.owner, over.owner)
            ) {
              return null;
            }
            const now = yield* DateTime.now;
            yield* pruneStateForRestartLocked(over.id);
            return yield* writeLifecycleLocked({
              ...leftByProcess(current, now, !options?.running),
              owner,
              endedAt: null,
            });
          }),
        );
      });

      const carryOn = Effect.fn("Sessions.carryOn")(function* (
        over: SessionLifecycle,
        newSessionId: string,
        owner: SessionOwner,
      ): Effect.fn.Return<SessionLifecycle | null, LockedRecordError> {
        return yield* withSessionLock(newSessionId, () =>
          Effect.gen(function* () {
            const existing = yield* readLifecycle(newSessionId);
            if (existing !== null) return null;
            const now = yield* DateTime.now;
            const begun = makeNewSession(newSessionId, owner, now);
            return yield* writeLifecycleLocked(
              {
                ...begun,
                providerNamedTurns: over.providerNamedTurns,
                turn: { kind: "closed", id: null, openedAt: null, closedAt: now },
              },
              1,
            );
          }),
        );
      });

      const actingTurn = Effect.fn("Sessions.actingTurn")(function* (
        sessionId: string | null | undefined,
      ): Effect.fn.Return<string | null, PlatformError.PlatformError> {
        if (!sessionId) return null;
        const record = yield* readLifecycle(sessionId);
        if (!isSessionLive(record)) return null;
        return turnIdOf(record);
      });

      const updateState = <A>(
        sessionId: string,
        change: (
          current: SessionState,
        ) => Effect.Effect<
          readonly [SessionState | undefined, A],
          PlatformError.PlatformError
        >,
        options?: { readonly deadline?: Duration.Input | undefined },
      ): Effect.Effect<A, LockedRecordError> =>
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

      const recordHookSeen: SessionsService["recordHookSeen"] = Effect.fn(
        "Sessions.recordHookSeen",
      )(function* (sessionId, root) {
        const resolved = yield* root !== undefined ? canonicalPath(root) : pluginRoot();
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
      }, withFsPath);

      const hooksBehind: SessionsService["hooksBehind"] = Effect.fn(
        "Sessions.hooksBehind",
      )(function* (sessionId) {
        const state = yield* readState(sessionId);
        const hookRoot = state?.hookRoot;
        if (hookRoot === undefined) return undefined;
        const currentRoot = yield* pluginRoot();
        if (hookRoot === currentRoot) return undefined;
        const proto = yield* installedProtocol(hookRoot);
        return proto !== undefined && protocolOrder(proto, KERNEL_PROTOCOL) < 0
          ? hookRoot
          : undefined;
      }, withFsPath);

      const notePointed = Effect.fn("Sessions.notePointed")(function* (
        sessionId: string,
        expected: SessionLifecycle,
        pages: Readonly<Record<string, number>>,
        options?: { readonly deadline?: Duration.Input | undefined },
      ): Effect.fn.Return<boolean, PlatformError.PlatformError | FileLockError> {
        if (expected.turn.kind !== "open") return false;
        const { id: turnId, openedAt } = expected.turn;
        return yield* updateState(
          sessionId,
          (cur) =>
            Effect.gen(function* () {
              const lifecycle = yield* readLifecycle(sessionId);
              if (
                lifecycle === null ||
                lifecycle.turn.kind !== "open" ||
                lifecycle.turn.id !== turnId ||
                !Equal.equals(lifecycle.turn.openedAt, openedAt)
              ) {
                return [undefined, false] as const;
              }
              const previous = cur.pointed;
              const noted =
                previous !== undefined &&
                previous.turn === turnId &&
                Equal.equals(previous.openedAt, openedAt)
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

      const noteTurnSaid = Effect.fn("Sessions.noteTurnSaid")(function* (
        sessionId: string,
        said: LiveTurn["state"] | null,
        opened: DateTime.Utc | null,
      ): Effect.fn.Return<void, LockedRecordError> {
        const existing = yield* readState(sessionId);
        const before = existing?.turnSaid;
        if (said === (before?.state ?? null)) {
          if (before === undefined || opened === null) return;
          if (DateTime.isGreaterThanOrEqualTo(before.since, opened)) return;
        }
        yield* updateState(sessionId, (cur) =>
          Effect.gen(function* () {
            return [
              {
                ...cur,
                turnSaid:
                  said === null
                    ? undefined
                    : { state: said, since: yield* DateTime.now },
              },
              undefined,
            ] as const;
          }),
        );
      });

      const queueLines = Effect.fn("Sessions.queueLines")(function* (
        sessionId: string,
        lines: ReadonlyArray<string>,
      ): Effect.fn.Return<void, LockedRecordError> {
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
        lines: ReadonlyArray<string>,
      ): Effect.fn.Return<ReadonlyArray<string>, LockedRecordError> {
        if (lines.length === 0) return [];
        return yield* updateState<ReadonlyArray<string>>(sessionId, (cur) => {
          const existing = [...(cur.queuedLines ?? [])];
          const taken: Array<string> = [];
          for (const line of lines) {
            const idx = existing.indexOf(line);
            if (idx !== -1) {
              existing.splice(idx, 1);
              taken.push(line);
            }
          }
          if (taken.length === 0) return Effect.succeed([undefined, []] as const);
          return Effect.succeed([
            { ...cur, queuedLines: existing.length > 0 ? existing : undefined },
            taken,
          ] as const);
        });
      });

      const readChanges = (sessionId: string) =>
        withFsPath(SESSION_CHANGES.read(home.sessionFile(sessionId, CHANGES_SUFFIX)));

      const updateChanges: SessionsService["updateChanges"] = Effect.fn(
        "Sessions.updateChanges",
      )(function* (sessionId, change) {
        const file = home.sessionFile(sessionId, CHANGES_SUFFIX);
        return yield* withSessionLock(sessionId, () =>
          Effect.gen(function* () {
            const next = change(yield* readChanges(sessionId));
            if (next !== undefined) yield* SESSION_CHANGES.write(file, next);
            return next;
          }),
        );
      }, withFsPath);

      const listChanges: Effect.Effect<
        ReadonlyArray<SessionChanges>,
        PlatformError.PlatformError
      > = Effect.gen(function* () {
        const files = yield* SESSION_CHANGES.glob(
          home.sessionsDir,
          `*.${CHANGES_SUFFIX}`,
        );
        const found: Array<SessionChanges> = [];
        for (const filePath of files) {
          const changes = yield* SESSION_CHANGES.read(filePath);
          if (changes !== undefined) found.push(changes);
        }
        return found;
      }).pipe(withFsPath, Effect.withSpan("Sessions.listChanges"));

      const recordTranscript = Effect.fn("Sessions.recordTranscript")(function* (
        expected: SessionLifecycle | null,
        transcriptPath: string | null | undefined,
        folder?: string | null,
      ): Effect.fn.Return<SessionLifecycle | null, LockedRecordError> {
        if (!isSessionLive(expected)) return expected;
        const saved = {
          ...expected,
          ...(transcriptPath ? { transcriptPath } : {}),
          ...(folder ? { folder } : {}),
        };
        if (Equal.equals(saved, expected)) return expected;
        return yield* withSessionLock(expected.id, () =>
          Effect.gen(function* () {
            const current = yield* readLifecycle(expected.id);
            return current !== null && sameSessionStamp(current, expected)
              ? yield* writeLifecycleLocked(saved)
              : expected;
          }),
        );
      });

      const readCodexTurns = makeCodexTranscripts(fs);

      const syncTranscriptTurn = Effect.fn("Sessions.syncTranscriptTurn")(function* (
        sessionId: string,
        transcriptPath?: string,
      ): Effect.fn.Return<SessionLifecycle | null, LockedRecordError> {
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
        const named = expected?.providerNamedTurns === true ? turnIdOf(expected) : null;
        const parsed = yield* readCodexTurns(resolvedPath, named);
        if (parsed === undefined || parsed.sessionId !== sessionId) {
          return expected;
        }
        const ordered = named !== null && parsed.started.has(named);

        return yield* withSessionLock(sessionId, () =>
          Effect.gen(function* () {
            let current = yield* readLifecycle(sessionId);
            if (!sameSessionStamp(current, expected)) {
              return current;
            }
            if (current === null) {
              const now = yield* DateTime.now;
              current = yield* writeLifecycleLocked(
                {
                  ...makeNewSession(sessionId, { kind: "unowned" }, now),
                  transcriptPath: resolvedPath,
                },
                1,
              );
            } else if (current.transcriptPath !== resolvedPath) {
              current = yield* writeLifecycleLocked({
                ...current,
                transcriptPath: resolvedPath,
              });
            }
            if (!isSessionLive(current) || parsed.turn === null) {
              return current;
            }
            const currentTurnId = turnIdOf(current);
            if (parsed.turn !== currentTurnId) {
              // The file a rewind begins doesn't hold the turn before it.
              const later =
                parsed.openedAt !== null &&
                current.turn.kind !== "unstarted" &&
                current.turn.openedAt !== null &&
                DateTime.isGreaterThan(parsed.openedAt, current.turn.openedAt);
              if (current.providerNamedTurns && !ordered && !later) {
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
                cut: parsed.cut,
              });
            }
            return current;
          }),
        );
      });

      const retireDead: SessionsService["retireDead"] = Effect.fn(
        "Sessions.retireDead",
      )(function* (ownerLives) {
        const files = yield* SESSION_LIFECYCLE.glob(
          home.sessionsDir,
          `*.${LIFECYCLE_SUFFIX}`,
        );
        let retired = 0;
        for (const filePath of files) {
          const record = yield* SESSION_LIFECYCLE.read(filePath);
          if (record === undefined) continue;
          const live = isSessionLive(record);
          if (
            (live && record.owner.kind === "unowned") ||
            (yield* hasExistingClaim(record.id))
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
                  if (sameSessionStamp(current, record)) {
                    yield* retireSessionLocked(record.id);
                    return true;
                  }
                  return false;
                }),
              { openExisting: true },
            )
            .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed(false)));
          if (didRetire) retired++;
        }
        return retired;
      }, withFsPath);

      return Sessions.of({
        readLifecycle,
        readState,
        updateState,
        readChanges,
        updateChanges,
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
        hooksBehind,
        notePointed,
        noteTurnSaid,
        queueLines,
        takeQueuedLines,
        listChanges,
        recordTranscript,
        syncTranscriptTurn,
        lifecycleFile: lifecyclePath,
        retireDead,
      });
    }),
  );
}
