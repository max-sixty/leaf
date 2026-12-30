/**
 * Codex delivery adapter (`Offers`, `ensureAdapter`, `startAdapter`, and
 * `runAdapter`).
 */
import {
  Cause,
  Clock,
  Duration,
  Effect,
  Exit,
  FileSystem,
  Path,
  type PlatformError,
  Schema,
  Scope,
} from "effect";
import { ChildProcessSpawner } from "effect/process";
import { noteFindings } from "../platform/command-result";
import { runCommandCapture, startDetached } from "../platform/detached";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { isDarwin, writeFdLine } from "../platform/fs-ops";
import { readEnv, retryDelaySeconds } from "../platform/util";
import { findExecutable } from "../platform/which";
import {
  KERNEL_PROTOCOL,
  LIFECYCLE_WAIT_TIMEOUT,
  Leases,
  readAdapterLeaf,
} from "../platform/leases";
import { RefusedError, errorMessage } from "../platform/refusals";
import { writeRefusal } from "../records/admission";
import { withPageTransaction } from "../records/transaction";
import { launcher } from "../storage/files";
import { openWatchFeed } from "../serving/page-inputs";
import { PageServices } from "../serving/service-record";
import { isRunningLeaf, installProvenance } from "../source/layer";
import { StateHome } from "../storage/state-home";
import { Claims } from "./claims";
import { needsTurn, recordTaken, waitingDelivery } from "./codex";
import { makeCodexDialog } from "./codex-dialog";
import { Delivery, deliveryPointerXml, type DeliveryPayload } from "./delivery";
import {
  detachedEnvOverlay,
  Harnesses,
  type HarnessInstance,
  serializeHarnessArg,
} from "./harnesses/index";
import { agentFindings } from "./page-ops";
import { Presence } from "./presence";
import { sameSessionStamp } from "./schemas";
import { ServerControl } from "./server-control";
import { Sessions, isSessionLive, isTurnOpen, turnIdOf } from "./sessions";
import { checkServerState, REVIVAL_CHECK_INTERVAL, type ServerStatus } from "./watch";

const QUEUE_TIMEOUT: Duration.Duration = Duration.seconds(20);
const POINTER_WINDOW_MS = 60_000;
const TURN_CHECK_INTERVAL: Duration.Duration = Duration.seconds(1);
const STARTUP_GRACE_MS = Duration.toMillis(LIFECYCLE_WAIT_TIMEOUT);
const EMPTY_GRACE_MS = 1_000;

/** Say on stderr, which is the task's `codex.log`, what went wrong. */
const note = (line: string) => writeFdLine(2, line).pipe(Effect.ignore);

const runCodexCommand = Effect.fn("codexAdapter.runCodex")(function* (
  program: string,
  args: ReadonlyArray<string>,
  what = "Codex queue command",
): Effect.fn.Return<
  void,
  RefusedError | PlatformError.PlatformError,
  ChildProcessSpawner.ChildProcessSpawner
> {
  const result = yield* runCommandCapture(program, args).pipe(
    Effect.timeoutOrElse({
      duration: QUEUE_TIMEOUT,
      orElse: () => Effect.fail(new RefusedError({ reason: `${what} timed out` })),
    }),
  );

  if (result.exitCode === 0) return;
  const detail =
    result.stderr.trim() ||
    result.stdout.trim() ||
    `${what} exited with status ${result.exitCode}`;
  return yield* new RefusedError({ reason: detail });
});

/** Prove that `codexPath` provides durable task queueing (`codex queue --help`). */
const checkQueueCommand = (codexPath: string) =>
  runCodexCommand(codexPath, ["queue", "--help"]);

/** Hand one XML pointer prompt to Codex's durable same-task queue. */
const queueDelivery = (codexPath: string, threadId: string, prompt: string) =>
  runCodexCommand(codexPath, ["queue", "--thread", threadId, "--message", prompt]);

const DESKTOP_ORIGINATORS = new Set(["Codex Desktop", "Codex"]);

/** Best-effort macOS Codex Desktop wake via `open -g codex://threads/wake/<id>`. */
const wakeDesktopQueue = Effect.fn("codexAdapter.wakeDesktopQueue")(function* (
  threadId: string,
): Effect.fn.Return<void, never, ChildProcessSpawner.ChildProcessSpawner> {
  if (!isDarwin) return;
  const originator = yield* readEnv("CODEX_INTERNAL_ORIGINATOR_OVERRIDE");
  if (originator === undefined || !DESKTOP_ORIGINATORS.has(originator)) return;
  yield* runCodexCommand(
    "open",
    ["-g", `codex://threads/wake/${threadId}`],
    "open",
  ).pipe(
    Effect.catch((error) =>
      note(`Codex queue wake failed; input remains queued: ${error.message}`),
    ),
  );
});

export interface OffersHandle {
  readonly sessionId: string;
  readonly step: (
    waits: boolean,
  ) => Effect.Effect<
    boolean,
    RefusedError | PlatformError.PlatformError | FileLockError | LockTimeoutError,
    | FileSystem.FileSystem
    | Path.Path
    | FileLock
    | Sessions
    | Claims
    | Presence
    | Delivery
    | ChildProcessSpawner.ChildProcessSpawner
  >;
  readonly settle: Effect.Effect<
    void,
    PlatformError.PlatformError | FileLockError | LockTimeoutError,
    FileSystem.FileSystem | Path.Path | FileLock | Delivery
  >;
}

/**
 * Stateful offer controller for one Codex task.
 *
 * Offers at most one delivery pointer per idle turn, retrying unwritten queue
 * pickup records before queueing anything new.
 */
export const makeOffers = (
  codexPath: string,
  harness: HarnessInstance,
): OffersHandle => {
  const sessionId = harness.session;
  let handed: DeliveryPayload | null = null;
  let queued: { readonly atMs: number; readonly turn: string | null } | null = null;

  const settle: OffersHandle["settle"] = Effect.gen(function* () {
    if (handed !== null) {
      yield* recordTaken(handed, sessionId, null);
      handed = null;
    }
  });

  const step: OffersHandle["step"] = Effect.fn("codexAdapter.Offers.step")(function* (
    waits: boolean,
  ) {
    const sessions = yield* Sessions;
    const presence = yield* Presence;
    const delivery = yield* Delivery;

    const observed = yield* sessions.syncTranscriptTurn(sessionId);
    yield* settle;
    if (!waits) return false;

    const state = yield* sessions.readState(sessionId);
    const hooksHaveRun = state?.hooksRan === true;
    const transcript = observed?.transcriptPath;
    if (hooksHaveRun || transcript !== undefined) {
      const nowMs = yield* Clock.currentTimeMillis;
      const pointerWaits =
        queued !== null &&
        observed !== null &&
        turnIdOf(observed) === queued.turn &&
        nowMs - queued.atMs <= POINTER_WINDOW_MS;
      const current = yield* sessions.readLifecycle(sessionId);
      const running =
        isTurnOpen(current) && (yield* presence.sessionTurnRunning(sessionId));
      if (pointerWaits || running) return false;
    }

    yield* delivery.confirmEntered(harness, {
      ...(transcript !== undefined ? { transcript_path: transcript } : {}),
    });

    const payload = yield* waitingDelivery(sessionId);
    const latest = yield* sessions.readLifecycle(sessionId);
    if (payload === null) return false;
    if (!sameSessionStamp(observed, latest)) {
      return false;
    }

    yield* queueDelivery(codexPath, sessionId, deliveryPointerXml(payload.id));
    const nowMs = yield* Clock.currentTimeMillis;
    handed = payload;
    queued = { atMs: nowMs, turn: turnIdOf(observed) };
    yield* settle;
    if (latest?.owner.kind === "codex-chat") yield* wakeDesktopQueue(sessionId);
    return true;
  });

  return { sessionId, step, settle };
};

/** Spawn detached `leaf codex run`. */
const startAdapter = Effect.fn("codexAdapter.startAdapter")(function* (
  harness: HarnessInstance,
  codexPath: string,
  deadline?: Duration.Input,
): Effect.fn.Return<
  void,
  RefusedError | PlatformError.PlatformError,
  | FileSystem.FileSystem
  | Path.Path
  | StateHome
  | ChildProcessSpawner.ChildProcessSpawner
> {
  const home = yield* StateHome;
  const bin = yield* launcher();
  yield* startDetached({
    command: bin,
    args: [
      "codex",
      "run",
      "--codex-path",
      codexPath,
      "--harness",
      serializeHarnessArg(harness),
    ],
    what: "Codex delivery",
    cwd: home.root,
    answerSchema: Schema.Record(Schema.String, Schema.Unknown),
    env: detachedEnvOverlay(harness),
    logPath: home.sessionCodexLogPath(harness.session),
    deadline,
  }).pipe(
    Effect.catchTags({
      StillStartingError: () => Effect.void,
      DetachedStartError: (err) =>
        Effect.fail(new RefusedError({ reason: err.reason })),
    }),
  );
});

/**
 * Ensure a live Codex delivery adapter is running for `harness`. Where no
 * adapter could reach the task, start none and tell the agent to wait for the
 * user's input itself.
 */
export const ensureAdapter = Effect.fn("codexAdapter.ensureAdapter")(function* (
  harness: HarnessInstance,
  deadline?: Duration.Input,
): Effect.fn.Return<
  void,
  RefusedError | PlatformError.PlatformError | FileLockError | LockTimeoutError,
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | Leases
  | StateHome
  | Sessions
  | Harnesses
  | Claims
  | ChildProcessSpawner.ChildProcessSpawner
> {
  const leases = yield* Leases;
  const home = yield* StateHome;
  const sessions = yield* Sessions;
  const harnesses = yield* Harnesses;
  const claims = yield* Claims;

  // `codex queue` reaches only a task whose transcript this machine's Codex keeps. A
  // Codex Cloud machine runs a task's commands and keeps none of it.
  if ((yield* harnesses.transcriptPath(harness)) === undefined) {
    return yield* noteFindings(agentFindings.turnNotOpened());
  }

  const waitPath = home.sessionLeasePath(harness.session, "wait");
  const runningLeaf = yield* readAdapterLeaf(waitPath);
  const delivering =
    runningLeaf === undefined
      ? yield* leases.leaseSpeaksHere(waitPath)
      : (yield* isRunningLeaf(runningLeaf)) &&
        runningLeaf["protocol"] === KERNEL_PROTOCOL;
  if (delivering) return;

  const executable = yield* findExecutable("codex");
  if (executable === undefined) {
    return yield* new RefusedError({
      reason: "cannot find the `codex` executable on PATH",
    });
  }

  const held = yield* claims.held(harness.session);
  if (held.length === 0) {
    const owner = yield* harnesses.owner(harness);
    yield* sessions.ensure(harness.session, owner);
  }

  yield* startAdapter(
    harness,
    executable,
    runningLeaf !== undefined && deadline !== undefined ? Duration.zero : deadline,
  );
});

/**
 * Run the long-lived Codex delivery adapter loop, superseding any earlier wait
 * lease with adapter provenance, tracking terminal dialogs, and offering
 * waiting deliveries between turns. Retires once the session owner has ended or
 * zero held claims persist for the grace window (`STARTUP_GRACE_MS` before the
 * first claim lands, `EMPTY_GRACE_MS` thereafter, or `options.emptyGraceMs`).
 */
export const runAdapter = Effect.fn("codexAdapter.runAdapter")(function* (
  harness: HarnessInstance,
  codexPath: string,
  options?: {
    readonly onReady?: (() => Effect.Effect<void>) | undefined;
    readonly emptyGraceMs?: number | undefined;
  },
): Effect.fn.Return<
  number,
  RefusedError | PlatformError.PlatformError | FileLockError | LockTimeoutError,
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | Leases
  | StateHome
  | Sessions
  | Harnesses
  | Claims
  | Presence
  | Delivery
  | PageServices
  | ServerControl
  | ChildProcessSpawner.ChildProcessSpawner
> {
  const fs = yield* FileSystem.FileSystem;
  const leases = yield* Leases;
  const home = yield* StateHome;
  const sessions = yield* Sessions;
  const harnesses = yield* Harnesses;
  const claims = yield* Claims;
  const presence = yield* Presence;
  const delivery = yield* Delivery;
  const pageServices = yield* PageServices;
  const serverControl = yield* ServerControl;

  const provenance = yield* installProvenance({ includePath: true });
  yield* checkQueueCommand(codexPath);

  return yield* Effect.scoped(
    Effect.gen(function* () {
      const waitPath = home.sessionLeasePath(harness.session, "wait");

      const watch = yield* Scope.fork(yield* Scope.Scope);
      const waitLease = yield* leases
        .supersede(waitPath, { ...provenance, protocol: KERNEL_PROTOCOL })
        .pipe(Scope.provide(watch));
      const dialog = yield* makeCodexDialog(harness.session);

      if (options?.onReady !== undefined) {
        yield* options.onReady();
      }

      const offers = makeOffers(codexPath, harness);
      const feed = yield* openWatchFeed({ extraDirs: [home.claimsHome] });
      const servers = new Map<string, ServerStatus>();
      const loggedErrors = new Set<string>();
      let failures = 0;
      let seenClaim = false;
      let emptySinceMs: number | null = null;

      while (true) {
        const waitStillNamed = yield* waitLease.stillNamed.pipe(
          Effect.orElseSucceed(() => false),
        );
        if (!waitStillNamed) {
          return 0;
        }
        yield* feed.reset;
        const pass = yield* Effect.gen(function* () {
          const held = yield* claims.held(harness.session);
          if (held.length === 0) {
            const known = yield* sessions.readLifecycle(harness.session);
            const ownerGone =
              known !== null &&
              (!isSessionLive(known) ||
                !(yield* harnesses.ownerLives(known.owner, known, harness.session)));
            const nowMs = yield* Clock.currentTimeMillis;
            if (emptySinceMs === null) emptySinceMs = nowMs;
            const graceMs =
              options?.emptyGraceMs ?? (seenClaim ? EMPTY_GRACE_MS : STARTUP_GRACE_MS);
            if (ownerGone || nowMs - emptySinceMs >= graceMs) {
              if ((yield* claims.held(harness.session)).length === 0) {
                yield* Scope.close(watch, Exit.void).pipe(
                  Effect.andThen(
                    fs.remove(home.sessionCodexLogPath(harness.session), {
                      force: true,
                    }),
                  ),
                  Effect.ignore,
                );
                return "retired" as const;
              }
              seenClaim = true;
              emptySinceMs = null;
            } else {
              yield* feed.sync({
                pageDirs: [],
                extraDirs: [home.claimsHome],
                files: [waitPath, sessions.lifecycleFile(harness.session)],
              });
              return "empty" as const;
            }
          }
          seenClaim = true;
          emptySinceMs = null;
          const activeHeld =
            held.length > 0 ? held : yield* claims.held(harness.session);
          if (activeHeld.length === 0) return "empty" as const;
          const known = yield* sessions.readLifecycle(harness.session);
          yield* feed.sync({
            pageDirs: activeHeld.map(({ claim }) => claim.page),
            extraDirs: [home.claimsHome],
            files: [
              waitPath,
              sessions.lifecycleFile(harness.session),
              ...(known?.transcriptPath !== undefined && !isTurnOpen(known)
                ? [known.transcriptPath]
                : []),
            ],
          });
          let waits = false;
          for (const { claim } of activeHeld) {
            const { revive } = yield* checkServerState(
              claim.page,
              servers,
              pageServices,
            );
            if (revive) {
              yield* serverControl
                .revive(claim.page, harness)
                .pipe(
                  Effect.catch((refused) =>
                    note(agentFindings.reviveRefused(claim.page, refused.reason).text),
                  ),
                );
            }
            yield* presence.readAhead(claim.page);
            const pageWaits = yield* withPageTransaction(claim.page, {}, (txn) =>
              Effect.gen(function* () {
                const refusal = yield* writeRefusal(txn.pageDir);
                if (refusal !== null) {
                  return yield* new RefusedError({ reason: refusal.text });
                }
                const reading = yield* presence.readWork(txn.pageDir, txn.events);
                const batch = yield* delivery.deliverable(txn, { reading });
                return needsTurn(txn.events, batch, reading.work, harness.session);
              }),
            ).pipe(
              Effect.catch((error) => {
                const line = `Codex delivery skipped ${claim.page}: ${errorMessage(error)}`;
                if (loggedErrors.has(line)) return Effect.succeed(false);
                loggedErrors.add(line);
                return note(line).pipe(Effect.as(false));
              }),
            );
            if (pageWaits) waits = true;
          }
          return (yield* offers.step(waits))
            ? ("offered" as const)
            : ("quiet" as const);
        }).pipe(Effect.exit);

        if (Exit.isFailure(pass)) {
          failures += 1;
          if (failures === 1) {
            yield* note(
              `Codex delivery retry: ${errorMessage(Cause.squash(pass.cause))}`,
            );
          }
          yield* Effect.sleep(Duration.seconds(retryDelaySeconds(failures)));
          continue;
        }
        if (pass.value === "retired") return 0;
        failures = 0;

        if (pass.value === "empty") {
          const nowMs = yield* Clock.currentTimeMillis;
          const graceMs =
            options?.emptyGraceMs ?? (seenClaim ? EMPTY_GRACE_MS : STARTUP_GRACE_MS);
          const remainingMs =
            emptySinceMs === null
              ? graceMs
              : Math.max(10, graceMs - (nowMs - emptySinceMs));
          yield* feed.awaitChange(
            Duration.millis(
              Math.min(Duration.toMillis(TURN_CHECK_INTERVAL), remainingMs),
            ),
          );
          continue;
        }

        const turnOpen = isTurnOpen(yield* sessions.readLifecycle(harness.session));
        if (turnOpen) {
          yield* sessions.noteDialog(harness.session, yield* dialog.shown);
        } else {
          yield* dialog.close;
          yield* sessions.noteDialog(harness.session, false);
        }

        if (pass.value === "quiet") {
          yield* feed.awaitChange(
            turnOpen ? TURN_CHECK_INTERVAL : REVIVAL_CHECK_INTERVAL,
          );
        }
      }
    }),
  );
});
