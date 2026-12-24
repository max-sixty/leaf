/**
 * Unified Effect v4 page watch (`Watch`), turn-boundary wake gate (`WatchGate`),
 * `leaf wait` (`cmdWait`), between-turn watch (`watchBetweenTurns`), and
 * folded background-watch rewake supervisor (`runBackgroundWatch`), replacing
 * both `src/leaf/commands/session.py` and `hooks/scripts/background-watch.py`.
 *
 * Uses structured Effect `Scope`, `Leases.takeLease`, `FileSystem.watch` +
 * `REVIVAL_CHECK_INTERVAL` (5s) racing via `Effect.raceFirst`, and clean signal
 * interruption with automatic lease teardown — zero polling threads or
 * Python subprocess wrappers.
 */
import {
  Clock,
  DateTime,
  Duration,
  Effect,
  FileSystem,
  Option,
  Path,
  PlatformError,
  Scope,
  Stream,
} from "effect";
import { type HeldLock } from "../platform/file-lock";
import { shellQuote, writeFdLine } from "../platform/fs-ops";
import { Leases, WAITER_LOCK } from "../platform/leases";
import { ExitStatusError, RefusedError } from "../platform/refusals";
import type { EventRecord } from "../records/events";
import { PageServices } from "../serving/service-record";
import { canonicalPath, isAbsentError } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { Claims, claimantMatches } from "./claims";
import { Delivery, presented, wakeInputs } from "./delivery";
import { Harnesses, type HarnessInstance } from "./harnesses/index";
import { HOOK_TIMEOUT_SECONDS, type HookPayload, readEnv } from "./harnesses/types";
import {
  EventWriterPort,
  PageStatePort,
  type PageTransactionContext,
  ServerControlPort,
} from "./ports";
import { Presence } from "./presence";
import {
  type LiveTurn,
  parseAwareInstant,
  type SessionLifecycle,
} from "./schemas";
import { inputWakes, isTurnClosed, Sessions } from "./sessions";
import { leftLine, type LeftOwed, Wake } from "./wake";

const REVIVAL_CHECK_SECONDS = 5;
const REVIVAL_CHECK_INTERVAL: Duration.Duration = Duration.seconds(
  REVIVAL_CHECK_SECONDS,
);
export const SUCCESSOR_SECONDS = 5;
const MAX_INPUT_WAKES = 2;

const isAbsentPlatformError = (err: unknown): boolean =>
  PlatformError.isPlatformError(err) && isAbsentError(err);

// ============================================================================
// Pure Turn-Boundary Wake Gate (`session.WatchGate`)
// ============================================================================

export interface WatchGateConfig {
  readonly interrupted: boolean;
  readonly atPrompt: boolean;
  readonly followedTurn: string | null;
  readonly beganEpochSeconds: number;
  readonly settledMs: number;
}

const turnIdOf = (lifecycle: SessionLifecycle | null | undefined): string | null =>
  lifecycle !== null && lifecycle !== undefined && lifecycle.turn.kind !== "unstarted"
    ? lifecycle.turn.id
    : null;

/** Whether input may wake the session in a turn opened after `followedTurn`. */
export const laterTurnWakes = (
  gate: WatchGateConfig,
  lifecycle: SessionLifecycle,
  nowEpochSeconds: number,
  liveTurn: LiveTurn | null,
): boolean => {
  if (lifecycle.turn.kind === "closed") {
    const closed = parseAwareInstant(lifecycle.turn.closedAt);
    if (Option.isSome(closed)) {
      return (
        nowEpochSeconds >
        DateTime.toEpochMillis(closed.value) / 1000 + SUCCESSOR_SECONDS
      );
    }
    return true;
  }
  if (liveTurn === null) {
    return !gate.atPrompt;
  }
  return liveTurn.state === "idle";
};

/** Whether wakeable events on a page may wake the session now (`WatchGate.should_wake`). */
export const shouldWake = (
  gate: WatchGateConfig,
  lifecycle: SessionLifecycle | null | undefined,
  eventEpochSeconds: ReadonlyArray<number>,
  options: {
    readonly nowMs: number;
    readonly nowEpochSeconds: number;
    readonly liveTurn: LiveTurn | null;
  },
): boolean => {
  if (gate.interrupted) return true;
  if (
    lifecycle !== null &&
    lifecycle !== undefined &&
    turnIdOf(lifecycle) !== gate.followedTurn
  ) {
    return laterTurnWakes(gate, lifecycle, options.nowEpochSeconds, options.liveTurn);
  }
  return (
    isTurnClosed(lifecycle) ||
    eventEpochSeconds.some((ts) => ts >= gate.beganEpochSeconds) ||
    options.nowMs > gate.settledMs
  );
};

// ============================================================================
// Acknowledgement Helper (`session.wait_acknowledgement`)
// ============================================================================

const waitAcknowledgement = (
  harness: HarnessInstance | null,
  pageDir: string,
  deliveryId: string,
  runAck: (command: string) => string,
): string => {
  const rearm =
    harness !== null ? "leaf wait" : `leaf wait ${shellQuote(pageDir)}`;
  return (
    `Before any other work, run \`leaf delivery ack ${deliveryId}\` to acknowledge ` +
    `it. Once the batch is handled, ${runAck(rearm)}.`
  );
};

// ============================================================================
// Scoped Page Watch (`Watch`)
// ============================================================================

interface ServerStatus {
  readonly dueMs: number;
  readonly state: "up" | "revived" | "lost";
}

const awaitFilesystemOrTimeout = (
  fs: FileSystem.FileSystem,
  dirs: ReadonlyArray<string>,
  timeout: Duration.Duration,
): Effect.Effect<boolean> => {
  const uniqueDirs = [...new Set(dirs.filter((d) => d.length > 0))];
  if (uniqueDirs.length === 0) {
    return Effect.sleep(timeout).pipe(Effect.as(false));
  }
  const streams = uniqueDirs.map((dir) =>
    fs.watch(dir).pipe(Stream.catch(() => Stream.empty)),
  );
  const firstEvent = Stream.mergeAll(streams, { concurrency: "unbounded" }).pipe(
    Stream.take(1),
    Stream.runDrain,
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );
  return firstEvent.pipe(
    Effect.timeoutOrElse({
      duration: timeout,
      orElse: () => Effect.succeed(false),
    }),
  );
};

const acquireWatchLeases = Effect.fn("watch.acquireLeases")(function* (
  leasePaths: ReadonlyArray<string>,
  supersede: boolean,
): Effect.fn.Return<Option.Option<ReadonlyArray<HeldLock>>, never, Leases | Scope.Scope> {
  const leases = yield* Leases;
  const held: Array<HeldLock> = [];
  for (const leasePath of leasePaths) {
    const acquired = yield* leases
      .takeLease(leasePath, { supersede })
      .pipe(Effect.orElseSucceed(() => Option.none<HeldLock>()));
    if (Option.isNone(acquired)) {
      return Option.none();
    }
    held.push(acquired.value);
  }
  return Option.some(held);
});

const leasePathsFor = (
  harness: HarnessInstance | null,
  explicitPages: ReadonlyArray<string>,
  home: StateHome["Service"],
  pathService: Path.Path,
): ReadonlyArray<string> =>
  harness !== null
    ? [home.sessionLeasePath(harness.session, "wait")]
    : explicitPages.map((p) => pathService.join(p, WAITER_LOCK));

const checkLeasesHeld = (
  held: ReadonlyArray<HeldLock>,
): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    for (const lock of held) {
      const still = yield* lock.stillNamed.pipe(
        Effect.orElseSucceed(() => false),
      );
      if (!still) return false;
    }
    return true;
  });

const checkServerState = (
  pageDir: string,
  servers: Map<string, ServerStatus>,
  pageServices: PageServices["Service"],
) =>
  Effect.gen(function* () {
    const service = yield* pageServices
      .readService(pageDir)
      .pipe(Effect.orElseSucceed(() => undefined));
    if (service === undefined || !service.enabled) {
      servers.delete(pageDir);
      return { lost: service === undefined, revive: false };
    }
    const existing = servers.get(pageDir) ?? { dueMs: 0, state: "up" as const };
    const nowMs = yield* Clock.currentTimeMillis;
    let revive = false;
    let state = existing.state;
    if (nowMs > existing.dueMs) {
      const running = yield* pageServices
        .runningServer(pageDir)
        .pipe(Effect.orElseSucceed(() => undefined));
      const up = running !== undefined;
      revive = !up && state === "up";
      state = up ? "up" : revive ? "revived" : "lost";
      servers.set(pageDir, {
        dueMs: nowMs + REVIVAL_CHECK_SECONDS * 1000,
        state,
      });
    }
    return { lost: state === "lost", revive };
  });

// ============================================================================
// `leaf wait [PAGE]` (`session.cmd_wait`)
// ============================================================================

export interface CmdWaitResult {
  readonly exitCode: number;
  readonly delivery?: Readonly<Record<string, unknown>> | undefined;
  readonly findings: ReadonlyArray<{ readonly code: string; readonly values: Readonly<Record<string, unknown>> }>;
}

/**
 * Watch for the next batch on the session's held pages (or explicit `pageDir`)
 * and print one presented delivery (`session.cmd_wait`).
 */
export const cmdWait = Effect.fn("watch.cmdWait")(function* (
  pageDir?: string,
  options?: {
    readonly emit?: ((line: string) => Effect.Effect<void>) | undefined;
    readonly maxPasses?: number | undefined;
  },
): Effect.fn.Return<
  CmdWaitResult,
  RefusedError,
  | FileSystem.FileSystem
  | Path.Path
  | Leases
  | StateHome
  | Sessions
  | Harnesses
  | Claims
  | PageServices
  | EventWriterPort
  | PageStatePort
  | ServerControlPort
  | Presence
  | Delivery
  | Wake
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const home = yield* StateHome;
  const harnesses = yield* Harnesses;
  const claims = yield* Claims;
  const pageServices = yield* PageServices;
  const eventWriter = yield* EventWriterPort;
  const pageState = yield* PageStatePort;
  const serverControl = yield* ServerControlPort;
  const presence = yield* Presence;
  const delivery = yield* Delivery;
  const wake = yield* Wake;

  yield* eventWriter.recordCommand("wait");
  const harness = yield* harnesses.fromEnv;
  const explicit =
    pageDir !== undefined
      ? [yield* canonicalPath(pageDir).pipe(Effect.orElseSucceed(() => pageDir))]
      : [];

  if (harness === null && explicit.length === 0) {
    return yield* new RefusedError({
      reason: "outside an agent session, name PAGE to wait on: `leaf wait <page>`",
    });
  }

  const leasePaths = leasePathsFor(harness, explicit, home, pathService);
  const findings: Array<{ readonly code: string; readonly values: Readonly<Record<string, unknown>> }> = [];
  const servers = new Map<string, ServerStatus>();
  let handedOver = false;
  let passes = 0;

  return yield* Effect.scoped(
    Effect.gen(function* () {
      const maybeHeld = yield* acquireWatchLeases(leasePaths, false);
      if (Option.isNone(maybeHeld)) {
        const target = harness !== null ? "this session" : explicit.join(", ");
        findings.push({ code: "wait-active", values: { target } });
        return { exitCode: 2, findings };
      }
      const heldLeases = maybeHeld.value;

      while (options?.maxPasses === undefined || passes < options.maxPasses) {
        passes += 1;
        if (!(yield* checkLeasesHeld(heldLeases))) {
          findings.push({ code: "watch-taken-over", values: {} });
          return { exitCode: 2, findings };
        }

        const ownedList =
          harness !== null
            ? (yield* claims.list(harness.session).pipe(Effect.orElseSucceed(() => []))).map(
                (r) => r.claim.page,
              )
            : [];
        const pages = [...new Set([...explicit, ...ownedList])];

        const livePages: Array<string> = [];
        const lostPages: Array<string> = [];
        const unownedPages: Array<string> = [];

        for (const candidate of pages) {
          const readStep = yield* eventWriter
            .withTransaction(candidate, (txn: PageTransactionContext) =>
              Effect.gen(function* () {
                const holder = yield* claims.holder(txn.pageDir);
                const owned =
                  harness !== null
                    ? claimantMatches(holder?.claim, harness)
                    : holder === null;
                if (!owned) {
                  return { kind: "unowned" as const, holder };
                }
                const work = yield* presence.readWork(txn.pageDir, txn.events);
                const batch = yield* delivery.deliverable(txn, { work });
                const srv = yield* checkServerState(txn.pageDir, servers, pageServices);
                if (batch.length > 0) {
                  const data = yield* delivery.batchData(txn.pageDir, txn, batch, { work });
                  const recorded = yield* delivery.recordDelivery([data]);
                  const ackMsg = waitAcknowledgement(
                    harness,
                    txn.pageDir,
                    recorded.id,
                    (cmd) => harnesses.runAck(harness?.name ?? null, cmd),
                  );
                  return {
                    kind: "deliver" as const,
                    presented: presented(
                      {
                        id: recorded.id,
                        batches: recorded.batches.map((b) => ({ ...b })),
                      },
                      ackMsg,
                      { printed: true },
                    ),
                  };
                }
                return { kind: "idle" as const, lost: srv.lost, revive: srv.revive };
              }),
            )
            .pipe(
              Effect.catchIf(isAbsentPlatformError, () =>
                Effect.succeed({ kind: "missing" as const }),
              ),
              Effect.orElseSucceed(() => ({ kind: "missing" as const })),
            );

          if (readStep.kind === "missing") continue;
          if (readStep.kind === "unowned") {
            unownedPages.push(candidate);
            if (explicit.includes(candidate)) {
              findings.push({
                code: harness === null ? "held-for-a-session" : "not-owned",
                values: { pages: [candidate] },
              });
              return { exitCode: 2, findings };
            }
            continue;
          }
          if (readStep.kind === "deliver") {
            if (!(yield* checkLeasesHeld(heldLeases))) {
              findings.push({ code: "watch-taken-over", values: {} });
              return { exitCode: 2, findings };
            }
            const out: Readonly<Record<string, unknown>> = {
              ...readStep.presented,
              ...(findings.length > 0 ? { findings } : {}),
            };
            const emit =
              options?.emit ??
              ((line: string) =>
                writeFdLine(1, line).pipe(
                  Effect.catchTag("BrokenPipeError", () => Effect.void),
                  Effect.orDie,
                ));
            yield* emit(JSON.stringify(out));
            if (harness !== null && (yield* harnesses.hooksSilent(harness))) {
              yield* wake.noteWoken(harness.session).pipe(Effect.ignore);
            }
            return { exitCode: 0, delivery: out, findings };
          }
          if (readStep.revive) {
            const url = yield* serverControl
              .revive(candidate, harness)
              .pipe(Effect.orElseSucceed(() => undefined));
            if (url !== undefined) {
              findings.push({
                code: "server-restarted",
                values: { page: candidate, url },
              });
              livePages.push(candidate);
            } else {
              lostPages.push(candidate);
            }
          } else if (readStep.lost) {
            lostPages.push(candidate);
            if (explicit.includes(candidate)) {
              findings.push({ code: "server-down", values: { page: candidate } });
              return { exitCode: 2, findings };
            }
          } else {
            livePages.push(candidate);
          }
        }

        if (livePages.length === 0) {
          if (lostPages.length > 0) {
            for (const p of lostPages) {
              findings.push({ code: "server-down", values: { page: p } });
            }
          } else if (unownedPages.length > 0) {
            findings.push({ code: "not-owned", values: { pages: unownedPages } });
          } else {
            findings.push({
              code: "nothing-to-watch",
              values: { page: explicit[0] ?? null },
            });
          }
          return { exitCode: 2, findings };
        }

        if (harness !== null && !handedOver) {
          handedOver = true;
          for (const p of livePages) {
            const refusal = yield* pageState.writeRefusal(p);
            if (refusal !== undefined) continue;
            yield* eventWriter
              .withTransaction(p, (txn) =>
                Effect.gen(function* () {
                  const holder = yield* claims.holder(txn.pageDir);
                  if (claimantMatches(holder?.claim, harness)) {
                    yield* txn.appendAdmitted({ kind: "handover", author: "page" });
                  }
                }),
              )
              .pipe(Effect.ignore);
          }
        }

        if (options?.maxPasses !== undefined && passes >= options.maxPasses) {
          return { exitCode: 2, findings };
        }
        yield* awaitFilesystemOrTimeout(
          fs,
          [...livePages, home.claimsHome],
          REVIVAL_CHECK_INTERVAL,
        );
      }
      return { exitCode: 2, findings };
    }),
  );
});

// ============================================================================
// Between-Turn Watch (`session.watch_between_turns`)
// ============================================================================

/**
 * Watch a session's held pages between turns, returning the wake line when
 * deliverable input or left-owed work wakes the session, or `null` when
 * superseded, retired, or the harness exited (`session.watch_between_turns`).
 */
export const watchBetweenTurns = Effect.fn("watch.watchBetweenTurns")(function* (
  harness: HarnessInstance,
  payload: HookPayload,
  options?: { readonly maxPasses?: number | undefined },
): Effect.fn.Return<
  string | null,
  never,
  | FileSystem.FileSystem
  | Path.Path
  | Leases
  | StateHome
  | Sessions
  | Harnesses
  | Claims
  | PageServices
  | EventWriterPort
  | PageStatePort
  | ServerControlPort
  | Presence
  | Delivery
  | Wake
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const home = yield* StateHome;
  const sessions = yield* Sessions;
  const harnesses = yield* Harnesses;
  const claims = yield* Claims;
  const pageServices = yield* PageServices;
  const eventWriter = yield* EventWriterPort;
  const serverControl = yield* ServerControlPort;
  const presence = yield* Presence;
  const delivery = yield* Delivery;
  const wake = yield* Wake;

  const interrupted = payload["hook_event_name"] === "Interrupt";
  const atPrompt = payload["hook_event_name"] === "UserPromptSubmit";
  const nowMs = yield* Clock.currentTimeMillis;
  const beganEpochSeconds = Math.floor(nowMs) / 1000;
  const settledMs = nowMs + HOOK_TIMEOUT_SECONDS * 1000;

  const initialLifecycle = atPrompt
    ? null
    : yield* sessions
        .readLifecycle(harness.session)
        .pipe(Effect.orElseSucceed(() => null));
  const gate: WatchGateConfig = {
    interrupted,
    atPrompt,
    followedTurn: turnIdOf(initialLifecycle),
    beganEpochSeconds,
    settledMs,
  };

  const leasePaths = leasePathsFor(harness, [], home, pathService);
  const servers = new Map<string, ServerStatus>();
  let watchedPages: ReadonlyArray<string> = [];
  let ended = "stopped";
  let passes = 0;

  const woke = yield* Effect.scoped(
    Effect.gen(function* () {
      const maybeHeld = yield* acquireWatchLeases(leasePaths, true);
      if (Option.isNone(maybeHeld)) return null;
      const heldLeases = maybeHeld.value;

      while (
        (options?.maxPasses === undefined || passes < options.maxPasses) &&
        (yield* harnesses.processRuns(harness))
      ) {
        passes += 1;
        const held = yield* claims
          .list(harness.session)
          .pipe(Effect.orElseSucceed(() => []));
        watchedPages = held.map((r) => r.claim.page);

        const livePages: Array<string> = [];
        for (const pageDir of watchedPages) {
          const outcome = yield* eventWriter
            .withTransaction(pageDir, (txn) =>
              Effect.gen(function* () {
                const holder = yield* claims.holder(txn.pageDir);
                if (holder === null || holder.claim.id !== harness.session) {
                  return { kind: "skip" as const };
                }
                const srv = yield* checkServerState(txn.pageDir, servers, pageServices);
                if (srv.revive) {
                  return { kind: "revive" as const };
                }
                const work = yield* presence.readWork(txn.pageDir, txn.events);
                const batch = yield* delivery.deliverable(txn, { work });
                const inputs = wakeInputs(batch, work);
                const state = yield* sessions
                  .readState(harness.session)
                  .pipe(Effect.orElseSucceed(() => null));

                let found:
                  | { readonly kind: "inputs"; readonly items: ReadonlyArray<EventRecord> }
                  | { readonly kind: "left"; readonly left: LeftOwed }
                  | undefined;

                if (inputs.length > 0) {
                  const newestId = inputs[inputs.length - 1]!.id;
                  if (inputWakes(state, txn.pageDir, newestId) < MAX_INPUT_WAKES) {
                    found = { kind: "inputs", items: inputs };
                  }
                } else if (!interrupted) {
                  const left = yield* wake.leftOwed(txn, work);
                  if (left !== null) {
                    found = { kind: "left", left };
                  }
                }

                if (found !== undefined) {
                  const curMs = yield* Clock.currentTimeMillis;
                  const timestamps =
                    found.kind === "inputs"
                      ? found.items
                          .map((ev) => parseAwareInstant(ev.ts))
                          .filter(Option.isSome)
                          .map((opt) => DateTime.toEpochMillis(opt.value) / 1000)
                      : [];
                  const live = yield* harnesses.liveTurn(harness);
                  if (
                    shouldWake(gate, holder.session, timestamps, {
                      nowMs: curMs,
                      nowEpochSeconds: curMs / 1000,
                      liveTurn: live,
                    })
                  ) {
                    if (!(yield* checkLeasesHeld(heldLeases))) {
                      return { kind: "superseded" as const };
                    }
                    if (found.kind === "inputs") {
                      const newestId = found.items[found.items.length - 1]!.id;
                      yield* sessions
                        .updateState(harness.session, (cur) => {
                          const prev = cur.wokenByPage?.[txn.pageDir];
                          const count =
                            prev !== undefined && prev.newest === newestId
                              ? prev.wakes + 1
                              : 1;
                          return Effect.succeed([
                            {
                              ...cur,
                              wokenByPage: {
                                ...(cur.wokenByPage ?? {}),
                                [txn.pageDir]: { newest: newestId, wakes: count },
                              },
                            },
                            undefined,
                          ] as const);
                        })
                        .pipe(Effect.ignore);
                      const line = yield* wake.inputLine(
                        txn.pageDir,
                        txn.events,
                        found.items,
                      );
                      return { kind: "wake" as const, line, isLeft: false };
                    }
                    yield* wake.recordReminder(txn, found.left);
                    return {
                      kind: "wake" as const,
                      line: leftLine(txn.pageDir, txn.events, found.left),
                      isLeft: true,
                    };
                  }
                }

                return { kind: srv.lost ? ("lost" as const) : ("live" as const) };
              }),
            )
            .pipe(Effect.orElseSucceed(() => ({ kind: "skip" as const })));

          if (outcome.kind === "revive") {
            yield* serverControl.revive(pageDir, harness).pipe(Effect.ignore);
            livePages.push(pageDir);
            continue;
          }
          if (outcome.kind === "superseded") {
            ended = "superseded";
            return null;
          }
          if (outcome.kind === "wake") {
            const stillHolds = yield* checkLeasesHeld(heldLeases);
            if (!stillHolds && !outcome.isLeft) {
              ended = "superseded";
              return null;
            }
            ended = "woke";
            yield* wake.noteWoken(harness.session).pipe(Effect.ignore);
            return outcome.line;
          }
          if (outcome.kind === "live") {
            livePages.push(pageDir);
          }
        }

        if (!(yield* checkLeasesHeld(heldLeases))) {
          ended = "superseded";
          return null;
        }
        if (livePages.length === 0) {
          ended = watchedPages.length === 0 ? "no-pages" : "server-down";
          return null;
        }
        if (options?.maxPasses !== undefined && passes >= options.maxPasses) {
          return null;
        }
        yield* awaitFilesystemOrTimeout(
          fs,
          [...livePages, home.claimsHome],
          REVIVAL_CHECK_INTERVAL,
        );
      }
      ended = "harness-exited";
      return null;
    }),
  ).pipe(
    Effect.ensuring(
      eventWriter.recordWatch(watchedPages, harness.session, beganEpochSeconds, ended),
    ),
  );

  if (woke === null && ended === "harness-exited") {
    yield* wake.wakeSession(harness.session).pipe(Effect.ignore);
  }
  return woke;
});

// ============================================================================
// Unified `leaf hook --watch --rewake` (replaces `hooks/scripts/background-watch.py`)
// ============================================================================

/**
 * Check whether Claude Code's rewake guard (`LEAF_DELIVERS === CLAUDE_PID`)
 * permits this background watch to run (`hooks/scripts/background-watch.py`).
 */
export const rewakePermitted: Effect.Effect<boolean> = Effect.gen(function* () {
  const delivers = yield* readEnv("LEAF_DELIVERS");
  const claudePid = yield* readEnv("CLAUDE_PID");
  return (
    delivers !== undefined &&
    delivers.length > 0 &&
    claudePid !== undefined &&
    delivers === claudePid
  );
});

/**
 * Emit a watch wake line:
 * - In `--rewake` mode (Claude Code asyncRewake): write wake text to stderr
 *   and exit with status 2 (`ExitStatusError`), or exit 0 quietly if empty.
 * - Otherwise (Pi / direct `--watch`): write wake text to stdout and exit 0.
 */
export const emitWatchOutcome = Effect.fn("watch.emitWatchOutcome")(function* (
  woke: string | null,
  options: {
    readonly rewake: boolean;
    readonly writeStdout?: ((line: string) => Effect.Effect<void>) | undefined;
    readonly writeStderr?: ((line: string) => Effect.Effect<void>) | undefined;
  },
): Effect.fn.Return<void, ExitStatusError> {
  if (woke === null || woke.trim().length === 0) return;
  const out =
    options.writeStdout ??
    ((line: string) =>
      writeFdLine(1, line).pipe(
        Effect.catchTag("BrokenPipeError", () => Effect.void),
        Effect.orDie,
      ));
  const err =
    options.writeStderr ??
    ((line: string) =>
      writeFdLine(2, line).pipe(
        Effect.catchTag("BrokenPipeError", () => Effect.void),
        Effect.orDie,
      ));
  if (options.rewake) {
    yield* err(woke);
    return yield* new ExitStatusError({ exitCode: 2 });
  }
  yield* out(woke);
});
