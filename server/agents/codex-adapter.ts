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
import { KERNEL_PROTOCOL, Leases, readLeaseRecord } from "../platform/leases";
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
import { makeCodexObserver } from "./codex-observer";
import { Delivery, deliveryPointerXml, type DeliveryPayload } from "./delivery";
import { detachedEnvOverlay, Harnesses, type HarnessInstance } from "./harnesses/index";
import { agentFindings } from "./page-ops";
import { Presence } from "./presence";
import { sameSessionStamp } from "./schemas";
import { ServerControl } from "./server-control";
import { Sessions, isQueueHeld, isTurnClosed, isTurnOpen, turnIdOf } from "./sessions";
import { Wake } from "./wake";
import { checkServerState, REVIVAL_CHECK_INTERVAL, type ServerStatus } from "./watch";

const QUEUE_TIMEOUT: Duration.Duration = Duration.seconds(20);
const POINTER_WINDOW_MS = 60_000;
const TURN_CHECK_INTERVAL: Duration.Duration = Duration.seconds(1);

/** Say on stderr, which is the task's `codex.log`, what went wrong. */
const note = (line: string) => writeFdLine(2, line).pipe(Effect.ignore);

const runCodexCommand = Effect.fn("codexAdapter.runCodex")(function* (
  program: string,
  args: ReadonlyArray<string>,
  what = "Codex queue command",
  cwd?: string,
): Effect.fn.Return<
  void,
  RefusedError | PlatformError.PlatformError,
  ChildProcessSpawner.ChildProcessSpawner
> {
  const result = yield* runCommandCapture(program, args, { cwd }).pipe(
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
const checkQueueCommand = (codexPath: string, cwd?: string) =>
  runCodexCommand(codexPath, ["queue", "--help"], "Codex queue command", cwd);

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
    /** The pages the session holds. */
    pages: ReadonlyArray<string>,
  ) => Effect.Effect<
    boolean,
    RefusedError | PlatformError.PlatformError | FileLockError | LockTimeoutError,
    | FileSystem.FileSystem
    | Path.Path
    | FileLock
    | Sessions
    | Harnesses
    | Claims
    | Presence
    | Delivery
    | Wake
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
  /** The latest turn as Codex was handed a pointer, and when. */
  let queued: { readonly atMs: number; readonly turn: string | null } | null = null;
  /** The user stopped the turn that had the pointer, so its input is queued again. */
  let stopped = false;
  let ended: string | null = null;

  const settle: OffersHandle["settle"] = Effect.gen(function* () {
    if (handed !== null) {
      yield* recordTaken(handed, sessionId, null, { after: queued?.turn ?? null });
      handed = null;
    }
  });

  const step: OffersHandle["step"] = Effect.fn("codexAdapter.Offers.step")(function* (
    waits: boolean,
    pages: ReadonlyArray<string>,
  ) {
    const sessions = yield* Sessions;
    const harnesses = yield* Harnesses;
    const presence = yield* Presence;
    const delivery = yield* Delivery;

    const observed = yield* sessions.syncTranscriptTurn(
      sessionId,
      yield* harnesses.transcriptPath(harness),
    );
    yield* settle;
    if (isTurnClosed(observed) && turnIdOf(observed) !== ended) {
      const wake = yield* Wake;
      let told = true;
      for (const page of pages) {
        yield* wake.failUnanswered(page).pipe(
          Effect.catch((error) => {
            told = false;
            return note(`Codex's failure is not on ${page}: ${errorMessage(error)}`);
          }),
        );
      }
      const turn = turnIdOf(observed);
      if (queued !== null && queued.turn !== turn) {
        stopped = isQueueHeld(observed);
        queued = null;
      }
      if (told) ended = turn;
    }
    if (!waits && !stopped) return false;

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
      // Without hooks, nothing closes a turn that only a claim opened.
      const running =
        isTurnOpen(current) &&
        (hooksHaveRun || current.providerNamedTurns) &&
        (yield* presence.sessionTurnRunning(sessionId));
      if (pointerWaits || running) return false;
    }

    yield* delivery.confirmEntered(harness, {
      ...(transcript !== undefined ? { transcript_path: transcript } : {}),
    });

    // The prompt that ends the hold hands over what waits, through its hook.
    if (isQueueHeld(observed)) return false;

    const payload = yield* waitingDelivery(sessionId, stopped);
    stopped = false;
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
      "--session",
      harness.session,
      "--agent",
      harness.agent,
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
 * Ensure a live Codex delivery adapter is running for `harness`. When
 * `options.publishClaim` is supplied, validates `codex queue` before running it
 * (so a missing/unsupported `codex` leaves any existing claim untouched) and
 * rechecks `.wait` afterward (so a retiring adapter cannot strand the new claim).
 * Where no adapter could reach the task, start none and tell the agent to wait
 * for the user's input itself.
 */
export const ensureAdapter = Effect.fn("codexAdapter.ensureAdapter")(function* <
  E = never,
  R = never,
>(
  harness: HarnessInstance,
  options?: {
    readonly deadline?: Duration.Input | undefined;
    readonly publishClaim?: Effect.Effect<void, E, R> | undefined;
  },
): Effect.fn.Return<
  void,
  E | RefusedError | PlatformError.PlatformError | FileLockError | LockTimeoutError,
  | R
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | Leases
  | StateHome
  | Harnesses
  | ChildProcessSpawner.ChildProcessSpawner
> {
  const fs = yield* FileSystem.FileSystem;
  const leases = yield* Leases;
  const home = yield* StateHome;
  const harnesses = yield* Harnesses;

  // `codex queue` reaches only a task whose transcript this machine's Codex keeps. A
  // Codex Cloud machine runs a task's commands and keeps none of it.
  if ((yield* harnesses.transcriptPath(harness)) === undefined) {
    if (options?.publishClaim !== undefined) yield* options.publishClaim;
    return yield* noteFindings(agentFindings.turnNotOpened());
  }

  const waitPath = home.sessionLeasePath(harness.session, "wait");
  const checkDelivering = Effect.gen(function* () {
    const runningLeaf = yield* readLeaseRecord(waitPath);
    const live =
      runningLeaf === undefined
        ? yield* leases.leaseSpeaksHere(waitPath)
        : (yield* isRunningLeaf(runningLeaf)) &&
          runningLeaf["protocol"] === KERNEL_PROTOCOL;
    return { live, replacing: runningLeaf !== undefined };
  });

  const verifyCodex = Effect.gen(function* () {
    const executable = yield* findExecutable("codex");
    if (executable === undefined) {
      return yield* new RefusedError({
        reason: "cannot find the `codex` executable on PATH",
      });
    }
    yield* fs.makeDirectory(home.root, { recursive: true });
    // The adapter checks it too, but only once the claim is taken.
    if (options?.publishClaim !== undefined) {
      yield* checkQueueCommand(executable, home.root);
    }
    return executable;
  });

  let status = yield* checkDelivering;
  let executable = status.live ? undefined : yield* verifyCodex;

  if (options?.publishClaim !== undefined) {
    yield* options.publishClaim;
    if (status.live) status = yield* checkDelivering;
  }
  if (status.live) return;

  executable ??= yield* verifyCodex;
  yield* startAdapter(
    harness,
    executable,
    status.replacing && options?.deadline !== undefined
      ? Duration.zero
      : options?.deadline,
  );
});

/**
 * Run the long-lived Codex delivery adapter loop, superseding any earlier wait
 * lease with adapter provenance, tracking what Codex says of its turn, offering waiting
 * deliveries between turns, and ending the session once Codex unloads its thread.
 * Retires as soon as no live claims remain, rechecking once after releasing `.wait`
 * so a concurrent claim-first start cannot miss a retiring adapter.
 */
export const runAdapter = Effect.fn("codexAdapter.runAdapter")(function* (
  harness: HarnessInstance,
  codexPath: string,
  options?: {
    readonly onReady?: (() => Effect.Effect<void>) | undefined;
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
  | Wake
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

  yield* checkQueueCommand(codexPath, home.root);
  const provenance = yield* installProvenance({ includePath: true });

  return yield* Effect.scoped(
    Effect.gen(function* () {
      const adapterScope = yield* Scope.Scope;
      const waitPath = home.sessionLeasePath(harness.session, "wait");
      const leaseMeta = { ...provenance, protocol: KERNEL_PROTOCOL };

      let watch = yield* Scope.fork(adapterScope);
      let waitLease = yield* leases
        .supersede(waitPath, leaseMeta)
        .pipe(Scope.provide(watch));
      const observer = yield* makeCodexObserver(harness.session);

      if (options?.onReady !== undefined) {
        yield* options.onReady();
      }

      const offers = makeOffers(codexPath, harness);
      const feed = yield* openWatchFeed({ extraDirs: [home.claimsHome] });
      const servers = new Map<string, ServerStatus>();
      const loggedErrors = new Set<string>();
      let failures = 0;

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
            yield* Scope.close(watch, Exit.void).pipe(Effect.ignore);
            if ((yield* claims.held(harness.session)).length === 0) {
              yield* fs
                .remove(home.sessionCodexLogPath(harness.session), { force: true })
                .pipe(Effect.ignore);
              return "retired" as const;
            }
            watch = yield* Scope.fork(adapterScope);
            waitLease = yield* leases
              .supersede(waitPath, leaseMeta)
              .pipe(Scope.provide(watch));
            return "resumed" as const;
          }
          const known = yield* sessions.readLifecycle(harness.session);
          yield* feed.sync({
            pageDirs: held.map(({ claim }) => claim.page),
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
          for (const { claim } of held) {
            const { revive } = yield* checkServerState(
              claim.page,
              servers,
              pageServices,
              { graceFirstLook: true },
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
          return (yield* offers.step(
            waits,
            held.map(({ claim }) => claim.page),
          ))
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
        if (pass.value === "resumed") continue;

        const latest = yield* sessions.readLifecycle(harness.session);
        const turnOpen = isTurnOpen(latest);
        yield* sessions.noteTurnSaid(
          harness.session,
          turnOpen ? yield* observer.turnState : null,
          turnOpen ? latest.turn.openedAt : null,
        );

        if (pass.value === "quiet") {
          const unloaded = yield* Effect.raceFirst(
            feed
              .awaitChange(turnOpen ? TURN_CHECK_INTERVAL : REVIVAL_CHECK_INTERVAL)
              .pipe(Effect.as(false)),
            observer.unloaded.pipe(Effect.as(true)),
          );
          const owner = unloaded
            ? (yield* sessions.readLifecycle(harness.session))?.owner
            : undefined;
          // The user may have opened the thread again since.
          if (
            owner?.kind === "codex-thread" &&
            !(yield* fileLock.probeHeld(owner.lockPath))
          ) {
            yield* sessions.endSession(harness.session);
          }
        }
      }
    }),
  );
});
