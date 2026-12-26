/**
 * Page watch, turn-boundary wake gate, `leaf wait`, and between-turn watch
 * built on Effect `Scope`, `Leases.takeLease`, and `openWatchFeed`.
 */
import {
  Clock,
  DateTime,
  Duration,
  Effect,
  type FileSystem,
  Option,
  Path,
  type Scope,
} from "effect";
import { flushCommandObservation } from "../platform/command-result";
import { type FileLock, type HeldLock } from "../platform/file-lock";
import { writeFdLine } from "../platform/fs-ops";
import { shellQuote } from "../platform/util";
import { Leases, WAITER_LOCK } from "../platform/leases";
import {
  type RefusedError,
  type StructuredFinding,
  asRefusal,
  findingToJson,
  formatFindingText,
} from "../platform/refusals";
import { writeRefusal } from "../records/admission";
import type { EventRecord } from "../records/events";
import {
  type PageTransactionHandle,
  withPageTransaction,
} from "../records/transaction";
import { openWatchFeed } from "../serving/page-inputs";
import { PageServices } from "../serving/service-record";
import type { RevisionCache } from "../source/revisions";
import { canonicalPath, isAbsentError } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { tellAgent } from "./agent-queue";
import { Claims, claimantMatches } from "./claims";
import { Delivery, presented, wakeInputs } from "./delivery";
import { Harnesses, type HarnessInstance } from "./harnesses/index";
import { HOOK_TIMEOUT_SECONDS, type HookPayload } from "./harnesses/types";
import { agentFindings, recordWatch } from "./page-ops";
import { Presence, turnEnding } from "./presence";
import { type LiveTurn, type SessionLifecycle, parseAwareInstant } from "./schemas";
import { ServerControl } from "./server-control";
import { Sessions, inputWakes, isTurnClosed, turnIdOf } from "./sessions";
import { type LeftOwed, Wake, leftLine } from "./wake";

export const REVIVAL_CHECK_INTERVAL: Duration.Duration = Duration.seconds(5);
const REVIVAL_CHECK_AT_MOST: Duration.Duration = Duration.seconds(30);
export const SUCCESSOR_SECONDS = 5;
const MAX_INPUT_WAKES = 2;

const serverRestartedFinding = (page: string, url: string): StructuredFinding => {
  const said = `${page}: server had died; restarted at ${url}`;
  return {
    code: "server-restarted",
    severity: "advice",
    refuses: false,
    values: { page, url },
    said,
    text: formatFindingText(said),
  };
};

export interface WatchGateConfig {
  readonly interrupted: boolean;
  readonly atPrompt: boolean;
  readonly followedTurn: string | null;
  readonly beganEpochSeconds: number;
  readonly settledMs: number;
}

/** Whether input may wake the session in a turn opened after `followedTurn`. */
export const laterTurnWakes = (
  gate: WatchGateConfig,
  lifecycle: SessionLifecycle,
  nowEpochSeconds: number,
  liveTurn: LiveTurn | null,
): boolean => {
  if (lifecycle.turn.kind === "closed") {
    return (
      nowEpochSeconds >
      DateTime.toEpochMillis(lifecycle.turn.closedAt) / 1000 + SUCCESSOR_SECONDS
    );
  }
  if (liveTurn === null) {
    return !gate.atPrompt;
  }
  return liveTurn.state === "idle";
};

/** Whether wakeable events on a page may wake the session now. */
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

export const waitAcknowledgement = (
  harness: HarnessInstance | null,
  pageDir: string,
  deliveryId: string,
  runAck: (command: string) => string,
): string => {
  const rearm = harness !== null ? "leaf wait" : `leaf wait ${shellQuote(pageDir)}`;
  return (
    `Before any other work, run \`leaf delivery ack ${deliveryId}\` to acknowledge ` +
    `it. Once the batch is handled, ${runAck(rearm)}.`
  );
};

export interface ServerStatus {
  readonly upMs: number;
  readonly dueMs: number;
}

const acquireWatchLeases = Effect.fn("watch.acquireLeases")(function* (
  leasePaths: ReadonlyArray<string>,
  supersede: boolean,
): Effect.fn.Return<
  Option.Option<ReadonlyArray<HeldLock>>,
  never,
  Leases | Scope.Scope
> {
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

const checkLeasesHeld = (held: ReadonlyArray<HeldLock>): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    for (const lock of held) {
      const still = yield* lock.stillNamed.pipe(Effect.orElseSucceed(() => false));
      if (!still) return false;
    }
    return true;
  });

/**
 * Whether a page's server is to be started again, and whether the page can't be served.
 * Each look at a page that is down waits as long as the page has been, within limits, so
 * a server that dies at every start costs little.
 */
export const checkServerState = (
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
    const nowMs = Number(yield* Clock.monotonicTimeNanos) / 1e6;
    const existing = servers.get(pageDir) ?? { upMs: nowMs, dueMs: 0 };
    if (nowMs <= existing.dueMs) return { lost: false, revive: false };
    const running = yield* pageServices
      .runningServer(pageDir)
      .pipe(Effect.orElseSucceed(() => undefined));
    const upMs = running === undefined ? existing.upMs : nowMs;
    const untilNext = Duration.clamp(Duration.millis(nowMs - upMs), {
      minimum: REVIVAL_CHECK_INTERVAL,
      maximum: REVIVAL_CHECK_AT_MOST,
    });
    servers.set(pageDir, {
      upMs,
      dueMs: nowMs + Duration.toMillis(untilNext),
    });
    return { lost: false, revive: running === undefined };
  });

export interface CmdWaitResult {
  readonly exitCode: number;
  readonly delivery?: Readonly<Record<string, unknown>> | undefined;
  readonly findings: ReadonlyArray<StructuredFinding>;
}

/**
 * Watch for the next batch on the session's held pages (or explicit `pageDir`)
 * and print one presented delivery.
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
  | FileLock
  | Leases
  | RevisionCache
  | StateHome
  | Sessions
  | Harnesses
  | Claims
  | PageServices
  | ServerControl
  | Presence
  | Delivery
  | Wake
> {
  const pathService = yield* Path.Path;
  const home = yield* StateHome;
  const harnesses = yield* Harnesses;
  const claims = yield* Claims;
  const pageServices = yield* PageServices;
  const serverControl = yield* ServerControl;
  const presence = yield* Presence;
  const delivery = yield* Delivery;
  const wake = yield* Wake;

  const harness = yield* harnesses.fromEnv;
  const explicit =
    pageDir !== undefined
      ? [yield* canonicalPath(pageDir).pipe(Effect.orElseSucceed(() => pageDir))]
      : [];

  if (harness === null && explicit.length === 0) {
    return { exitCode: 2, findings: [agentFindings.nothingToWatch(null)] };
  }

  const leasePaths = leasePathsFor(harness, explicit, home, pathService);
  yield* flushCommandObservation("wait");
  let findings: Array<StructuredFinding> = [];
  const say = (finding: StructuredFinding): Effect.Effect<void> => {
    findings.push(finding);
    return writeFdLine(2, finding.text).pipe(
      Effect.catchTag("BrokenPipeError", () => Effect.void),
      Effect.orDie,
    );
  };
  const servers = new Map<string, ServerStatus>();
  let handedOver = false;
  let passes = 0;
  let changed = true;

  return yield* Effect.scoped(
    Effect.gen(function* () {
      const maybeHeld = yield* acquireWatchLeases(leasePaths, false);
      if (Option.isNone(maybeHeld)) {
        const target = harness !== null ? "this session" : explicit.join(", ");
        yield* say(agentFindings.waitActive(target));
        return { exitCode: 2, findings };
      }
      const heldLeases = maybeHeld.value;
      const feed = yield* openWatchFeed({
        pageDirs: explicit,
        extraDirs: [home.claimsHome],
      });

      while (options?.maxPasses === undefined || passes < options.maxPasses) {
        passes += 1;
        if (!(yield* checkLeasesHeld(heldLeases))) {
          yield* say(agentFindings.watchTakenOver());
          return { exitCode: 2, findings };
        }

        yield* feed.reset;
        const ownedList =
          harness !== null
            ? (yield* claims
                .held(harness.session)
                .pipe(Effect.orElseSucceed(() => []))).map((r) => r.claim.page)
            : [];
        const pages = [...new Set([...explicit, ...ownedList])];
        yield* feed.sync({ pageDirs: pages, extraDirs: [home.claimsHome] });

        const livePages: Array<string> = [];
        const lostPages: Array<string> = [];
        const unownedPages: Array<string> = [];
        let unreadable: RefusedError | undefined;

        for (const candidate of pages) {
          let refused = false;
          const readPage = (changed ? presence.readAhead(candidate) : Effect.void).pipe(
            Effect.andThen(
              withPageTransaction(candidate, {}, (txn: PageTransactionHandle) =>
                Effect.gen(function* () {
                  const holder = yield* claims.holder(txn.pageDir);
                  const owned =
                    harness !== null
                      ? claimantMatches(holder?.claim, harness)
                      : holder === null;
                  if (!owned) {
                    return { kind: "unowned" as const, holder };
                  }
                  const srv = refused
                    ? { lost: true, revive: false }
                    : yield* checkServerState(txn.pageDir, servers, pageServices);
                  if (srv.revive) return { kind: "revive" as const };
                  const reading = yield* presence.readWork(txn.pageDir, txn.events);
                  const batch = yield* delivery.deliverable(txn, { reading });
                  if (batch.length > 0) {
                    const data = yield* delivery.batchData(txn.pageDir, txn, batch, {
                      reading,
                    });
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
                  return { kind: "idle" as const, lost: srv.lost };
                }),
              ),
            ),
            Effect.catchIf(isAbsentError, () =>
              Effect.succeed({ kind: "missing" as const }),
            ),
            Effect.catch((err) =>
              Effect.succeed({ kind: "unreadable" as const, refusal: asRefusal(err) }),
            ),
          );
          let readStep = yield* readPage;
          if (readStep.kind === "revive") {
            const finding = yield* serverControl.revive(candidate, harness).pipe(
              Effect.map((url) =>
                url === undefined ? undefined : serverRestartedFinding(candidate, url),
              ),
              Effect.catch((refusal) =>
                Effect.gen(function* () {
                  const current = yield* pageServices
                    .readService(candidate)
                    .pipe(Effect.orElseSucceed(() => undefined));
                  if (current !== undefined && !current.enabled) {
                    return undefined;
                  }
                  refused = true;
                  return agentFindings.reviveRefused(candidate, refusal.reason);
                }),
              ),
            );
            if (
              finding !== undefined &&
              !findings.some((earlier) => earlier.text === finding.text)
            ) {
              findings = findings.filter(
                (earlier) => earlier.values["page"] !== candidate,
              );
              yield* say(finding);
            }
            readStep = yield* readPage;
          }

          if (readStep.kind === "missing" || readStep.kind === "revive") continue;
          if (readStep.kind === "unreadable") {
            if (explicit.includes(candidate)) return yield* readStep.refusal;
            unreadable ??= readStep.refusal;
            continue;
          }
          if (readStep.kind === "unowned") {
            unownedPages.push(candidate);
            if (explicit.includes(candidate)) {
              const holderName =
                readStep.holder !== null
                  ? `session ${readStep.holder.claim.id}`
                  : "another session";
              yield* say(
                harness === null
                  ? agentFindings.heldForSession(candidate, holderName)
                  : agentFindings.notOwned([candidate]),
              );
              return { exitCode: 2, findings };
            }
            continue;
          }
          if (readStep.kind === "deliver") {
            if (!(yield* checkLeasesHeld(heldLeases))) {
              yield* say(agentFindings.watchTakenOver());
              return { exitCode: 2, findings };
            }
            const queued = yield* tellAgent(
              "wait",
              { id: readStep.presented.id },
              findings,
            ).pipe(Effect.orElseSucceed(() => false));
            const out: Readonly<Record<string, unknown>> = {
              ...readStep.presented,
              ...(findings.length > 0 && !queued
                ? { findings: findings.map((f) => findingToJson(f, { text: true })) }
                : {}),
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
          if (readStep.lost) {
            lostPages.push(candidate);
            if (explicit.includes(candidate)) {
              yield* say(agentFindings.serverDown(candidate));
              return { exitCode: 2, findings };
            }
          } else {
            livePages.push(candidate);
          }
        }

        if (livePages.length === 0) {
          if (lostPages.length > 0) {
            for (const p of lostPages) {
              yield* say(agentFindings.serverDown(p));
            }
          } else if (unreadable !== undefined) {
            return yield* unreadable;
          } else if (unownedPages.length > 0) {
            yield* say(agentFindings.notOwned(unownedPages));
          } else {
            yield* say(agentFindings.nothingToWatch(explicit[0] ?? null));
          }
          return { exitCode: 2, findings };
        }

        if (harness !== null && !handedOver) {
          handedOver = true;
          const voice = { agent: harness.agent, session: harness.session };
          for (const p of livePages) {
            yield* withPageTransaction(p, {}, (txn) =>
              Effect.gen(function* () {
                const holder = yield* claims.holder(txn.pageDir);
                if (!claimantMatches(holder?.claim, harness)) return;
                if ((yield* writeRefusal(txn.pageDir)) !== null) return;
                yield* txn.appendAdmitted(
                  { kind: "handover", author: "agent" },
                  { voice },
                );
              }),
            ).pipe(
              Effect.catchIf(isAbsentError, () => Effect.void),
              Effect.mapError(asRefusal),
            );
          }
        }

        if (options?.maxPasses !== undefined && passes >= options.maxPasses) {
          return { exitCode: 2, findings };
        }
        changed = yield* feed.awaitChange(REVIVAL_CHECK_INTERVAL);
      }
      return { exitCode: 2, findings };
    }),
  );
});

/**
 * Watch a session's held pages between turns, returning the wake line when
 * deliverable input or left-owed work wakes the session, or `null` when
 * superseded, retired, or the harness exited.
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
  | FileLock
  | Leases
  | RevisionCache
  | StateHome
  | Sessions
  | Harnesses
  | Claims
  | PageServices
  | ServerControl
  | Presence
  | Delivery
  | Wake
> {
  const pathService = yield* Path.Path;
  const home = yield* StateHome;
  const sessions = yield* Sessions;
  const harnesses = yield* Harnesses;
  const claims = yield* Claims;
  const pageServices = yield* PageServices;
  const serverControl = yield* ServerControl;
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
  let startedOn: ReadonlyArray<string> | undefined;
  let ended = "stopped";
  let passes = 0;
  let changed = true;

  const woke = yield* Effect.scoped(
    Effect.gen(function* () {
      const maybeHeld = yield* acquireWatchLeases(leasePaths, true);
      if (Option.isNone(maybeHeld)) return null;
      const heldLeases = maybeHeld.value;
      const heard = {
        extraDirs: [home.claimsHome],
        files: [home.sessionFiles(harness.session)],
      };
      const feed = yield* openWatchFeed(heard);

      while (
        (options?.maxPasses === undefined || passes < options.maxPasses) &&
        (yield* harnesses.processRuns(harness))
      ) {
        passes += 1;
        yield* feed.reset;
        const held = yield* claims
          .held(harness.session)
          .pipe(Effect.orElseSucceed(() => []));
        watchedPages = held.map((r) => r.claim.page);
        startedOn ??= watchedPages;
        yield* feed.sync({ ...heard, pageDirs: watchedPages });

        const livePages: Array<string> = [];
        for (const pageDir of watchedPages) {
          if (changed) yield* presence.readAhead(pageDir);
          const outcome = yield* withPageTransaction(pageDir, {}, (txn) =>
            Effect.gen(function* () {
              const holder = yield* claims.holder(txn.pageDir);
              if (holder === null || holder.claim.id !== harness.session) {
                return { kind: "skip" as const };
              }
              const srv = yield* checkServerState(txn.pageDir, servers, pageServices);
              if (srv.revive) {
                return { kind: "revive" as const };
              }
              const reading = yield* presence.readWork(txn.pageDir, txn.events);
              const batch = yield* delivery.deliverable(txn, { reading });
              const inputs = wakeInputs(batch, reading.work);
              const state = yield* sessions
                .readState(harness.session)
                .pipe(Effect.orElseSucceed(() => null));

              let found:
                | {
                    readonly kind: "inputs";
                    readonly items: ReadonlyArray<EventRecord>;
                  }
                | { readonly kind: "left"; readonly left: LeftOwed }
                | undefined;

              if (inputs.length > 0) {
                const newestId = inputs[inputs.length - 1]!.id;
                if (inputWakes(state, txn.pageDir, newestId) < MAX_INPUT_WAKES) {
                  found = { kind: "inputs", items: inputs };
                }
              } else if (!interrupted) {
                const left = yield* wake.leftOwed(txn, reading);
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
                // The page's server may just have woken the session for this ending, and
                // that wake may not have opened its turn yet. It gets a few seconds to, and
                // no longer: Claude Code can hold the message for the user to allow, and
                // nothing says so.
                const lastWake = state?.lastWake;
                const woken =
                  lastWake?.ending === turnEnding(holder.session) &&
                  curMs - DateTime.toEpochMillis(lastWake.at) <
                    SUCCESSOR_SECONDS * 1000;
                if (
                  !woken &&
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
          ).pipe(Effect.orElseSucceed(() => ({ kind: "skip" as const })));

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
        changed = yield* feed.awaitChange(REVIVAL_CHECK_INTERVAL);
      }
      ended = "harness-exited";
      return null;
    }),
  ).pipe(
    Effect.ensuring(
      Effect.suspend(() => recordWatch(startedOn ?? [], harness.session, nowMs, ended)),
    ),
  );

  if (woke === null && ended === "harness-exited") {
    yield* wake.wakeSession(harness.session).pipe(Effect.ignore);
  }
  return woke;
});
