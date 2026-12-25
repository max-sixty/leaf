/**
 * Codex delivery adapter (`Offers`, `preparingAdapter`, `startAdapter`, and
 * `runAdapter`).
 */
import {
  Clock,
  Duration,
  Effect,
  Exit,
  FileSystem,
  Option,
  Path,
  type PlatformError,
  Schema,
  Scope,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { formatFailureReason, startDetached } from "../platform/detached";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
  type StartLock,
} from "../platform/file-lock";
import { isDarwin, writeFdLine } from "../platform/fs-ops";
import { findExecutable, readEnv, retryDelaySeconds } from "../platform/util";
import { Leases } from "../platform/leases";
import { RefusedError } from "../platform/refusals";
import { withPageTransaction } from "../records/transaction";
import { launcher } from "../storage/files";
import { openWatchFeed } from "../serving/page-inputs";
import { PageServices } from "../serving/service-record";
import { isRunningLeaf, payloadProvenance } from "../source/layer";
import type { RecordCorruptError } from "../storage/records";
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
import { Sessions, isTurnOpen, turnIdOf } from "./sessions";
import { checkServerState, REVIVAL_CHECK_INTERVAL, type ServerStatus } from "./watch";

const QUEUE_TIMEOUT: Duration.Duration = Duration.seconds(20);
export const POINTER_WINDOW_MS = 60_000;
const TURN_CHECK_INTERVAL: Duration.Duration = Duration.seconds(1);

/** Say on stderr, which is the task's `codex.log`, what went wrong. */
const note = (line: string) => writeFdLine(2, line).pipe(Effect.ignore);

const runCodexCommand = Effect.fn("codexAdapter.runCodex")(function* (
  codexPath: string,
  args: ReadonlyArray<string>,
): Effect.fn.Return<
  void,
  RefusedError | PlatformError.PlatformError,
  ChildProcessSpawner.ChildProcessSpawner
> {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const result = yield* Effect.scoped(
    Effect.gen(function* () {
      const handle = yield* spawner.spawn(
        ChildProcess.make(codexPath, args, {
          stdin: "ignore",
          stdout: "pipe",
          stderr: "pipe",
        }),
      );
      const [stdout, stderr, exitCode] = yield* Effect.all(
        [
          Stream.mkString(Stream.decodeText(handle.stdout)),
          Stream.mkString(Stream.decodeText(handle.stderr)),
          handle.exitCode,
        ],
        { concurrency: "unbounded" },
      );
      return { stdout, stderr, exitCode: Number(exitCode) };
    }),
  ).pipe(
    Effect.timeoutOrElse({
      duration: QUEUE_TIMEOUT,
      orElse: () =>
        Effect.fail(new RefusedError({ reason: "Codex queue command timed out" })),
    }),
  );

  if (result.exitCode === 0) return;
  const detail =
    result.stderr.trim() ||
    result.stdout.trim() ||
    `Codex exited with status ${result.exitCode}`;
  return yield* new RefusedError({ reason: detail });
});

/** Prove that `codexPath` provides durable task queueing (`codex queue --help`). */
const checkQueueCommand = (codexPath: string) =>
  runCodexCommand(codexPath, ["queue", "--help"]);

/** Hand one XML pointer prompt to Codex's durable same-task queue. */
const queueDelivery = (codexPath: string, threadId: string, prompt: string) =>
  runCodexCommand(codexPath, ["queue", "--thread", threadId, "--message", prompt]);

/** Best-effort macOS Codex Desktop wake via `open -g codex://threads/wake/<id>`. */
const wakeDesktopQueue = Effect.fn("codexAdapter.wakeDesktopQueue")(function* (
  threadId: string,
  onNote: (line: string) => Effect.Effect<void> = note,
): Effect.fn.Return<void, never, ChildProcessSpawner.ChildProcessSpawner> {
  if (!isDarwin) return;
  const originator = yield* readEnv("CODEX_INTERNAL_ORIGINATOR_OVERRIDE");
  if (originator !== "Codex Desktop") return;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  yield* Effect.scoped(
    Effect.gen(function* () {
      const handle = yield* spawner.spawn(
        ChildProcess.make("open", ["-g", `codex://threads/wake/${threadId}`], {
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
        }),
      );
      const code = Number(yield* handle.exitCode);
      if (code !== 0) {
        yield* onNote(
          `Codex queue wake failed; input remains queued: open exited with status ${code}`,
        );
      }
    }),
  ).pipe(
    Effect.timeout(QUEUE_TIMEOUT),
    Effect.catch((error) =>
      onNote(`Codex queue wake failed; input remains queued: ${error.message}`),
    ),
  );
});

export interface OffersHandle {
  readonly sessionId: string;
  readonly step: (
    waits: boolean,
  ) => Effect.Effect<
    boolean,
    | RefusedError
    | RecordCorruptError
    | PlatformError.PlatformError
    | FileLockError
    | LockTimeoutError,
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
    RecordCorruptError | PlatformError.PlatformError | FileLockError | LockTimeoutError,
    FileSystem.FileSystem | Path.Path | FileLock | Delivery
  >;
}

/**
 * Stateful offer controller for one Codex task (`codex_adapter.Offers`).
 *
 * Offers at most one delivery pointer per idle turn, retrying unwritten queue
 * pickup records before queueing anything new.
 */
export const makeOffers = (
  codexPath: string,
  harness: HarnessInstance,
  options?: { readonly onNote?: ((line: string) => Effect.Effect<void>) | undefined },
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
    if (
      (observed === null) !== (latest === null) ||
      (observed !== null && latest !== null && !sameSessionStamp(observed, latest))
    ) {
      return false;
    }

    yield* queueDelivery(codexPath, sessionId, deliveryPointerXml(payload.id));
    const nowMs = yield* Clock.currentTimeMillis;
    handed = payload;
    queued = { atMs: nowMs, turn: turnIdOf(observed) };
    yield* settle;
    yield* wakeDesktopQueue(sessionId, options?.onNote);
    return true;
  });

  return { sessionId, step, settle };
};

/** Spawn detached `leaf codex run` inheriting `lock` (`codex_adapter.start_adapter`). */
const startAdapter = Effect.fn("codexAdapter.startAdapter")(function* (
  harness: HarnessInstance,
  codexPath: string,
  lock: StartLock,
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
    lock,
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
 * Acquire the session start lock and ensure a live Codex delivery adapter is
 * running while the caller commits page ownership (`codex_adapter.preparing_adapter`).
 */
export const preparingAdapter = Effect.fn("codexAdapter.preparingAdapter")(function* (
  harness: HarnessInstance,
  deadline?: Duration.Input,
): Effect.fn.Return<
  void,
  | RefusedError
  | RecordCorruptError
  | PlatformError.PlatformError
  | FileLockError
  | LockTimeoutError,
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | Leases
  | StateHome
  | Sessions
  | Harnesses
  | Claims
  | ChildProcessSpawner.ChildProcessSpawner
  | Scope.Scope
> {
  const fileLock = yield* FileLock;
  const leases = yield* Leases;
  const home = yield* StateHome;
  const sessions = yield* Sessions;
  const harnesses = yield* Harnesses;
  const claims = yield* Claims;

  const startLock = yield* fileLock
    .acquireForStart(home.sessionStartLockPath(harness.session), { deadline })
    .pipe(
      Effect.catchTag(
        "LockTimeoutError",
        () =>
          new RefusedError({
            reason: "the task's Codex delivery is still being prepared",
          }),
      ),
    );

  const runningLeaf = yield* leases.readAdapterLeaf(
    home.sessionLeasePath(harness.session, "adapter"),
  );
  const delivering =
    runningLeaf === undefined
      ? yield* leases.leaseSpeaksHere(home.sessionLeasePath(harness.session, "wait"))
      : yield* isRunningLeaf(runningLeaf);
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
    startLock,
    runningLeaf !== undefined && deadline !== undefined ? Duration.zero : deadline,
  );
});

/**
 * Run the long-lived Codex delivery adapter loop (`codex_run.run_adapter`),
 * superseding any earlier wait lease, taking the adapter lease, tracking
 * terminal dialogs, and offering waiting deliveries between turns.
 */
export const runAdapter = Effect.fn("codexAdapter.runAdapter")(function* (
  harness: HarnessInstance,
  codexPath: string,
  options?: {
    readonly onReady?: (() => Effect.Effect<void>) | undefined;
  },
): Effect.fn.Return<
  number,
  | RefusedError
  | RecordCorruptError
  | PlatformError.PlatformError
  | FileLockError
  | LockTimeoutError,
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | Leases
  | StateHome
  | Sessions
  | Claims
  | Presence
  | Delivery
  | PageServices
  | ServerControl
  | ChildProcessSpawner.ChildProcessSpawner
> {
  const fs = yield* FileSystem.FileSystem;
  const fileLock = yield* FileLock;
  const leases = yield* Leases;
  const home = yield* StateHome;
  const sessions = yield* Sessions;
  const claims = yield* Claims;
  const presence = yield* Presence;
  const delivery = yield* Delivery;
  const pageServices = yield* PageServices;
  const serverControl = yield* ServerControl;

  const provenance = yield* payloadProvenance({ includePath: true });
  yield* checkQueueCommand(codexPath);

  return yield* Effect.scoped(
    Effect.gen(function* () {
      const waitPath = home.sessionLeasePath(harness.session, "wait");
      const adapterPath = home.sessionLeasePath(harness.session, "adapter");
      const startLockPath = home.sessionStartLockPath(harness.session);

      const watch = yield* Scope.fork(yield* Scope.Scope);
      const waitLease = yield* leases
        .takeLease(waitPath, { supersede: true })
        .pipe(Scope.provide(watch));
      if (Option.isNone(waitLease)) return 0;

      const takeAdapterLease = leases
        .takeLease(adapterPath, { content: { ...provenance } })
        .pipe(Scope.provide(watch));
      let adapterLease = yield* takeAdapterLease;
      const dialog = yield* makeCodexDialog(harness.session);

      if (options?.onReady !== undefined) {
        yield* options.onReady();
      }

      while (Option.isNone(adapterLease)) {
        const stillHolds = yield* waitLease.value.stillNamed.pipe(
          Effect.orElseSucceed(() => false),
        );
        if (!stillHolds) return 0;
        yield* Effect.sleep(Duration.millis(50));
        adapterLease = yield* takeAdapterLease;
      }
      const heldAdapter = adapterLease.value;

      const offers = makeOffers(codexPath, harness);
      const feed = yield* openWatchFeed({ extraDirs: [home.claimsHome] });
      const servers = new Map<string, ServerStatus>();
      let failures = 0;

      while (true) {
        const waitStillNamed = yield* waitLease.value.stillNamed.pipe(
          Effect.orElseSucceed(() => false),
        );
        const adapterStillNamed = yield* heldAdapter.stillNamed.pipe(
          Effect.orElseSucceed(() => false),
        );
        if (!waitStillNamed || !adapterStillNamed) {
          return 0;
        }
        yield* feed.reset;
        const pass = yield* Effect.gen(function* () {
          const held = yield* fileLock.withLock(startLockPath, () =>
            claims.held(harness.session).pipe(
              Effect.tap((pages) =>
                // A claim that takes this lock next must find no adapter to join.
                pages.length > 0
                  ? Effect.void
                  : Scope.close(watch, Exit.void).pipe(
                      Effect.andThen(
                        fs.remove(home.sessionCodexLogPath(harness.session), {
                          force: true,
                        }),
                      ),
                      Effect.ignore,
                    ),
              ),
            ),
          );
          if (held.length === 0) return "retired" as const;
          const known = yield* sessions.readLifecycle(harness.session);
          yield* feed.sync({
            pageDirs: held.map(({ claim }) => claim.page),
            extraDirs: [home.claimsHome],
            files: [
              waitPath,
              adapterPath,
              sessions.lifecycleFile(harness.session),
              ...(known?.transcriptPath !== undefined && !isTurnOpen(known)
                ? [known.transcriptPath]
                : []),
            ],
          });
          let waits = false;
          for (const { claim } of held) {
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
                const reading = yield* presence.readWork(txn.pageDir, txn.events);
                const batch = yield* delivery.deliverable(txn, { reading });
                return needsTurn(txn.events, batch, reading.work, harness.session);
              }),
            ).pipe(Effect.orElseSucceed(() => false));
            if (pageWaits) waits = true;
          }
          return (yield* offers.step(waits))
            ? ("offered" as const)
            : ("quiet" as const);
        }).pipe(Effect.exit);

        if (Exit.isFailure(pass)) {
          failures += 1;
          if (failures === 1) {
            yield* note(`Codex delivery retry: ${formatFailureReason(pass.cause)}`);
          }
          yield* Effect.sleep(Duration.seconds(retryDelaySeconds(failures)));
          continue;
        }
        if (pass.value === "retired") return 0;
        failures = 0;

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
