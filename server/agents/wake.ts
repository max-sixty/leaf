/**
 * What wakes a session for a page, and what the wake says.
 *
 * A session is woken for new input, or for what its closed turn left owed
 * (`leftOwed`): updates owed an answer that no start holds, and due own tasks.
 * Failed asynchronous wakes back off exponentially via `retryDelaySeconds` up to
 * `MAX_WAKE_ATTEMPTS` (6) before reaching terminal `failed`.
 */
import {
  Context,
  DateTime,
  Effect,
  Equal,
  FileSystem,
  Layer,
  Path,
  type PlatformError,
} from "effect";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { providing, retryDelaySeconds, shellJoin } from "../platform/util";
import { Leases } from "../platform/leases";
import { type RefusedError, errorMessage } from "../platform/refusals";
import {
  type ServedAnswer,
  dueOwnTasks,
  nudgeDue,
  turnAnswers,
} from "../records/activity";
import { writeRefusal } from "../records/admission";
import { type EventRecord, readEvents } from "../records/events";
import { noteObservation } from "../records/observations";
import type { OwnTaskRecord } from "../records/tasks";
import {
  type PageTransactionHandle,
  withPageTransaction,
} from "../records/transaction";
import { noteServerFault } from "../serving/lifetime";
import { RevisionCache } from "../source/revisions";
import { canonicalPath, isAbsentError } from "../storage/files";
import { StateHome, pageKeyOfCanonical } from "../storage/state-home";
import { Claims } from "./claims";
import { Completions } from "./completions";
import { Thread, type ThreadError } from "./thread";
import { Delivery, quotedInput, reminded, wakeInputs } from "./delivery";
import { Harnesses } from "./harnesses/index";
import { NUDGE_OPENING } from "./harnesses/types";
import {
  type PageWorkReading,
  formatOwnTaskChoices,
  formatUnanswered,
} from "./page-ops";
import { type LiveFacts, Presence, turnEnding } from "./presence";
import { type NudgeBackoff, type ResolvedClaim, type SessionState } from "./schemas";
import {
  Sessions,
  inputWakes,
  isTurnClosed,
  isTurnCut,
  turnIdOf,
  unansweredWake,
  wakeOpening,
} from "./sessions";

/** Total failed attempts for one turn ending before reaching terminal `failed`. */
export const MAX_WAKE_ATTEMPTS = 6;

// ============================================================================
// Pure Nudge Backoff State Machine
// ============================================================================

const backoffFor = (
  wake: NudgeBackoff | undefined,
  ending: string,
): NudgeBackoff | undefined =>
  wake !== undefined && wake.ending === ending && wake.state === "backoff"
    ? wake
    : undefined;

const dueBackoff = (
  wake: NudgeBackoff | undefined,
  ending: string,
  nowSeconds: number,
): boolean => {
  const backoff = backoffFor(wake, ending);
  if (backoff === undefined) return false;
  return backoff.retryAt === null || nowSeconds >= backoff.retryAt;
};

/** Whether `ending` may send a wake now given the page's recorded `wake` state. */
export const wakeDue = (
  wake: NudgeBackoff | undefined,
  ending: string,
  nowSeconds: number,
): boolean => {
  if (wake === undefined || wake.ending !== ending) return true;
  return dueBackoff(wake, ending, nowSeconds);
};

/** Transition wake state to `nudged` for `ending`, preserving prior attempts. */
export const markNudged = (
  wake: NudgeBackoff | undefined,
  ending: string,
): NudgeBackoff => ({
  ending,
  state: "nudged",
  attempts: wake !== undefined && wake.ending === ending ? wake.attempts : 0,
  retryAt: null,
});

/**
 * Advance a wake for `ending` after a failure into `backoff` (exponential delay
 * via `retryDelaySeconds`) or terminal `failed` at `MAX_WAKE_ATTEMPTS`.
 */
export const markFailed = (
  wake: NudgeBackoff | undefined,
  ending: string,
  options: { readonly nowSeconds: number; readonly allowBackoff?: boolean | undefined },
): NudgeBackoff | undefined => {
  if (wake === undefined || wake.ending !== ending) return undefined;
  const allowed =
    options.allowBackoff === true
      ? wake.state === "nudged" || wake.state === "backoff"
      : wake.state === "nudged";
  if (!allowed) return undefined;

  const attempts = wake.attempts + 1;
  if (attempts >= MAX_WAKE_ATTEMPTS) {
    return {
      ending,
      state: "failed",
      attempts,
      retryAt: null,
    };
  }
  return {
    ending,
    state: "backoff",
    attempts,
    retryAt: options.nowSeconds + retryDelaySeconds(attempts),
  };
};

/** Pure retry deadline lookup from a `SessionState` for one `(pageKey, ending)`. */
export const wakeRetryAtFromState = (
  state: SessionState | null | undefined,
  pageKey: string,
  ending: string,
): number | null => {
  const backoff = backoffFor(state?.nudgeBackoff?.[pageKey], ending);
  return backoff?.retryAt ?? null;
};

// ============================================================================
// Left-Owed & Wake Lines
// ============================================================================

export interface LeftOwed {
  readonly updates: ReadonlyArray<ServedAnswer>;
  readonly ownTasks: ReadonlyArray<OwnTaskRecord>;
}

const itemIdsFor = (item: ServedAnswer | OwnTaskRecord): ReadonlySet<string> => {
  if ("input" in item) {
    const out = new Set<string>([item.input]);
    for (const start of item.started_by) out.add(start.item);
    return out;
  }
  return new Set([item.id]);
};

/** Format what a wake says of what the session's turn left owed. */
export const leftLine = (
  pageDir: string,
  events: ReadonlyArray<EventRecord>,
  left: LeftOwed,
): string => {
  const said: Array<string> = [];
  if (left.updates.length > 0) {
    const inputs = new Set(left.updates.map((u) => u.input));
    said.push(
      `your turn left ${formatUnanswered(left.updates, pageDir)}, and Leaf sees no ` +
        `work of yours going on for ${inputs.size === 1 ? "it" : "them"}. What you say ` +
        "in the terminal doesn't reach the page, so if you want the user's word first, " +
        "ask on the page.",
    );
    const quoted = quotedInput(
      events,
      events.filter((e) => inputs.has(e.id)),
    );
    if (quoted.length > 0) said.push(quoted);
  }
  if (left.ownTasks.length > 0) {
    said.push(`${formatOwnTaskChoices(left.ownTasks, pageDir)}.`);
  }
  return `${pageDir}: ${said.join(" ")}`;
};

/** Format a wake line pointing a hookless harness at `leaf delivery read <id>`. */
const deliveryWakeLine = (
  pageDir: string,
  events: ReadonlyArray<EventRecord>,
  inputs: ReadonlyArray<EventRecord>,
  deliveryId: string,
): string => {
  const head =
    `${pageDir} has new input — run \`${shellJoin("leaf", "delivery", "read", deliveryId)}\` ` +
    "to read and acknowledge it.";
  const quoted = quotedInput(events, inputs);
  return quoted.length > 0 ? `${head} ${quoted}` : head;
};

// ============================================================================
// Wake Service (`Context.Service`)
// ============================================================================

type WakeInfraError =
  | RefusedError
  | PlatformError.PlatformError
  | FileLockError
  | LockTimeoutError;

export interface WakeService {
  readonly wakeRetryAt: (
    resolved: ResolvedClaim | null | undefined,
  ) => Effect.Effect<number | null, PlatformError.PlatformError>;
  readonly leftOwed: (
    txn: PageTransactionHandle,
    reading?: PageWorkReading,
  ) => Effect.Effect<LeftOwed | null, RefusedError | PlatformError.PlatformError>;
  readonly recordReminder: (
    txn: PageTransactionHandle,
    left: LeftOwed,
  ) => Effect.Effect<
    void,
    RefusedError | PlatformError.PlatformError | FileLockError | LockTimeoutError
  >;
  readonly inputLine: (
    pageDir: string,
    events: ReadonlyArray<EventRecord>,
    inputs: ReadonlyArray<EventRecord>,
  ) => Effect.Effect<string, PlatformError.PlatformError>;
  readonly wakePage: (
    txn: PageTransactionHandle,
    left?: LeftOwed | null,
  ) => Effect.Effect<boolean, WakeInfraError>;
  readonly wakePendingPage: (
    pageDir: string,
    options?: { readonly onlyInterrupted?: boolean | undefined },
  ) => Effect.Effect<boolean, WakeInfraError>;
  readonly wakeSession: (sessionId: string) => Effect.Effect<void, WakeInfraError>;
  readonly wakeInterrupted: (
    pageDir: string,
    live: Pick<LiveFacts, "listening" | "live_turn"> & Partial<LiveFacts>,
  ) => Effect.Effect<boolean, WakeInfraError | ThreadError>;
  readonly noteWoken: (sessionId: string) => Effect.Effect<void, WakeInfraError>;
  /** Whether the user's Interrupt on the page is under way. A wake waits for it, since the
   *  harness can say that the turn is over before Leaf has recorded why. */
  readonly stopping: (sessionId: string) => Effect.Effect<boolean>;
}

const withUpdatedBackoff = (
  state: SessionState,
  pageKey: string,
  next: NudgeBackoff | undefined,
): SessionState => {
  const map: Record<string, NudgeBackoff> = { ...(state.nudgeBackoff ?? {}) };
  if (next === undefined) {
    delete map[pageKey];
  } else {
    map[pageKey] = next;
  }
  return {
    ...state,
    nudgeBackoff: Object.keys(map).length > 0 ? map : undefined,
  };
};

export const withCountedInputWake = (
  state: SessionState,
  pageDir: string,
  newestInputId: string,
): SessionState => {
  const prev = state.wokenByPage?.[pageDir];
  const wakes =
    prev !== undefined && prev.newest === newestInputId ? prev.wakes + 1 : 1;
  return {
    ...state,
    wokenByPage: {
      ...(state.wokenByPage ?? {}),
      [pageDir]: { newest: newestInputId, wakes },
    },
  };
};

export class Wake extends Context.Service<Wake, WakeService>()(
  "leaf/server/agents/Wake",
) {
  static readonly layer: Layer.Layer<
    Wake,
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
    | Completions
    | Presence
    | Delivery
    | Thread
  > = Layer.effect(
    Wake,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const leases = yield* Leases;
      const home = yield* StateHome;
      const sessions = yield* Sessions;
      const harnesses = yield* Harnesses;
      const claims = yield* Claims;
      const completions = yield* Completions;
      const presence = yield* Presence;
      const delivery = yield* Delivery;
      const thread = yield* Thread;

      const withFsPathLock = yield* providing(
        FileSystem.FileSystem,
        Path.Path,
        FileLock,
        RevisionCache,
      );
      const lastUnavailable = new Map<string, string | null>();

      const wakeRetryAt: WakeService["wakeRetryAt"] = Effect.fn("Wake.wakeRetryAt")(
        function* (resolved) {
          if (resolved === null || resolved === undefined) return null;
          if (!(yield* claims.isActive(resolved))) return null;
          const canonical = yield* canonicalPath(resolved.claim.page);
          const pageKey = pageKeyOfCanonical(canonical);
          const state = yield* sessions.readState(resolved.claim.id);
          return wakeRetryAtFromState(state, pageKey, turnEnding(resolved.session));
        },
        withFsPathLock,
      );

      const leftOwed: WakeService["leftOwed"] = Effect.fn("Wake.leftOwed")(function* (
        txn,
        providedReading,
      ) {
        const holder = yield* claims.holder(txn.pageDir);
        if (holder === null || !isTurnClosed(holder.session)) return null;
        // The user may have stopped it on purpose, and a failed request would fail again.
        if (isTurnCut(holder.session)) return null;
        const refusal = yield* writeRefusal(txn.pageDir).pipe(
          Effect.catchTag("RefusedError", () => Effect.succeed(null)),
        );
        if (refusal !== null) return null;

        const reading =
          providedReading ?? (yield* presence.readWork(txn.pageDir, txn.events));
        const work = reading.work;
        const sessionId = holder.claim.id;
        const updates = turnAnswers(work).filter(
          (item) =>
            item.answer.ref !== undefined &&
            !reminded(txn.events, itemIdsFor(item), sessionId),
        );
        const ownTasks = dueOwnTasks(work).filter(
          (task) => !reminded(txn.events, itemIdsFor(task), sessionId),
        );
        if (updates.length === 0 && ownTasks.length === 0) return null;
        return { updates, ownTasks };
      }, withFsPathLock);

      const recordReminder: WakeService["recordReminder"] = Effect.fn(
        "Wake.recordReminder",
      )(function* (txn, left) {
        const named = new Set<string>([
          ...left.updates.map((u) => u.input),
          ...left.ownTasks.map((t) => t.id),
        ]);
        yield* delivery.recordPickup(
          txn,
          txn.events.filter((e) => named.has(e.id)),
          { reminder: true },
        );
      });

      const inputLine: WakeService["inputLine"] = Effect.fn("Wake.inputLine")(
        function* (pageDir, events, inputs) {
          const holder = yield* claims.holder(pageDir);
          const harness =
            holder !== null ? harnesses.fromClaim(holder.claim, holder.session) : null;
          // A closed session's hooks run again in the process this starts.
          const reopens = harness !== null && !(yield* harnesses.sessionOpen(harness));
          const reaches =
            harness === null || reopens || (yield* harnesses.inputReaches(harness));
          const live =
            holder !== null && harness !== null && reaches
              ? yield* harnesses.liveTurn(harness)
              : null;
          const state =
            holder !== null ? yield* sessions.readState(holder.claim.id) : null;

          let arrives = "which arrives with this message";
          if (
            harness !== null &&
            harnesses.specFor(harness.name).deliveryAck === "none"
          ) {
            arrives = `which \`${shellJoin("leaf", "page", "state", pageDir)}\` shows`;
          } else if (!reaches) {
            arrives = `which \`${shellJoin("leaf", "wait", pageDir)}\` hands you`;
          } else if (
            reopens ||
            (holder !== null &&
              holder.session !== null &&
              unansweredWake(holder.session, state, live, yield* DateTime.now) !==
                undefined)
          ) {
            arrives += `; if it didn't, \`${shellJoin("leaf", "wait", pageDir)}\` hands it to you`;
          }

          let line = `${pageDir} has new input, ${arrives}.`;
          const quoted = quotedInput(events, inputs);
          if (quoted.length > 0) {
            const turn = holder?.session?.turn;
            if (live?.state === "idle" && turn?.kind === "closed" && turn.cut) {
              const { closedAt } = turn;
              // Claude Code tells the model that the user hasn't written since a stop,
              // until they type in the terminal, and not to go on with what they stopped.
              // Only what the user did after the stop answers it.
              line += inputs.some(
                ({ author, ts }) =>
                  author === "user" &&
                  DateTime.isGreaterThan(DateTime.makeUnsafe(ts), closedAt),
              )
                ? " The user acted on the page after you were stopped, and that counts as" +
                  " their next message here: a note that they have not written since the" +
                  " stop sees only what they type in the terminal."
                : " The user stopped your last turn after their latest message in the" +
                  " terminal, so that request is over, even where it stands below this in" +
                  " your context: do no more of it unless what they wrote here asks for it." +
                  " They are waiting on the page for your answer.";
            }
            line += ` ${quoted}`;
          }
          return line;
        },
      );

      const unwatchedInput = (txn: PageTransactionHandle) =>
        Effect.gen(function* () {
          const reading = yield* presence.readWork(txn.pageDir, txn.events);
          const batch = yield* delivery.deliverable(txn, { reading });
          return wakeInputs(batch, reading.work);
        });

      const clearDueBackoff = (
        sessionId: string,
        pageKey: string,
        ending: string,
        nowSeconds: number,
      ) =>
        sessions
          .updateState(sessionId, (state) => {
            if (!dueBackoff(state.nudgeBackoff?.[pageKey], ending, nowSeconds)) {
              return Effect.succeed([undefined, undefined] as const);
            }
            return Effect.succeed([
              withUpdatedBackoff(state, pageKey, undefined),
              undefined,
            ] as const);
          })
          .pipe(Effect.ignore);

      const recordWakeFailure = Effect.fnUntraced(function* (
        pageDir: string,
        pageKey: string,
        sessionId: string,
        ending: string,
        harnessName: string,
        code: number,
        detail: string,
      ) {
        yield* noteObservation(
          pageDir,
          {
            type: "wake_failed",
            harness: harnessName,
            returncode: code,
            detail,
          },
          { source: "server" },
        );
        const nowSeconds = DateTime.toEpochMillis(yield* DateTime.now) / 1000;
        yield* sessions
          .updateState(sessionId, (state) => {
            const failed = markFailed(state.nudgeBackoff?.[pageKey], ending, {
              nowSeconds,
            });
            if (failed === undefined) {
              return Effect.succeed([undefined, undefined] as const);
            }
            let next = withUpdatedBackoff(state, pageKey, failed);
            if (next.lastWake?.ending === ending) {
              next = { ...next, lastWake: undefined };
            }
            return Effect.succeed([next, undefined] as const);
          })
          .pipe(Effect.ignore);
      }, withFsPathLock);

      /** The page's holder, and whether a process has its session open. One that died
       *  without ending its session ends it here. */
      const holderNow = Effect.fn("Wake.holderNow")(function* (pageDir: string) {
        const holder = yield* claims.holder(pageDir);
        if (holder === null) return null;
        const open = yield* claims.sessionOpen(holder);
        // `agy` tells Leaf nothing as it quits, whether or not a turn was running.
        const left =
          holder.session?.owner.kind === "antigravity" &&
          turnIdOf(holder.session) !== null;
        if (open || (isTurnClosed(holder.session) && !left)) return { ...holder, open };
        yield* sessions.endHarnessInstance(holder.claim.id);
        const ended = yield* claims.holder(pageDir);
        return ended === null ? null : { ...ended, open };
      });

      const stopping: WakeService["stopping"] = (sessionId) =>
        completions.pending(sessionId).pipe(
          Effect.map((asked) => asked.some((each) => each.do === "abort")),
          Effect.orElseSucceed(() => false),
        );

      const wakePage: WakeService["wakePage"] = Effect.fn("Wake.wakePage")(function* (
        txn,
        left,
      ) {
        const holder = yield* holderNow(txn.pageDir);
        if (holder === null) return false;
        const sessionId = holder.claim.id;
        if (yield* stopping(sessionId)) return false;
        const pageKey = pageKeyOfCanonical(txn.pageDir);
        const mark = turnEnding(holder.session);
        const nowInstant = yield* DateTime.now;
        const nowSeconds = DateTime.toEpochMillis(nowInstant) / 1000;

        if (yield* leases.leaseSpeaksHere(home.sessionLeasePath(sessionId, "wait"))) {
          yield* clearDueBackoff(sessionId, pageKey, mark, nowSeconds);
          return false;
        }

        const [present, turn] = yield* presence.claimantReading(
          txn.pageDir,
          txn.events,
        );
        if (!nudgeDue(present, turn)) {
          yield* clearDueBackoff(sessionId, pageKey, mark, nowSeconds);
          return false;
        }

        const harness = harnesses.fromClaim(holder.claim, holder.session);
        if (harness === null) return false;

        // Precompute what the nudge needs outside the session lock.
        const inputs = yield* unwatchedInput(txn);
        // The user may have closed the terminal to stop what it left owed, so only
        // something they have done since starts the session again.
        if (!holder.open && !inputs.some((event) => event.author === "user")) {
          yield* clearDueBackoff(sessionId, pageKey, mark, nowSeconds);
          return false;
        }
        // Each run of a closed conversation costs the user, so input that several have
        // ended without taking starts no more.
        const newest = inputs.at(-1)?.id;
        if (
          !holder.open &&
          newest !== undefined &&
          inputWakes(yield* sessions.readState(sessionId), txn.pageDir, newest) >=
            MAX_WAKE_ATTEMPTS
        ) {
          // As after as many failed launches, so the page says to ask in the agent.
          const failed: NudgeBackoff = {
            ending: mark,
            state: "failed",
            attempts: MAX_WAKE_ATTEMPTS,
            retryAt: null,
          };
          yield* sessions.updateState(sessionId, (state) =>
            Effect.succeed([
              Equal.equals(state.nudgeBackoff?.[pageKey], failed)
                ? undefined
                : withUpdatedBackoff(state, pageKey, failed),
              undefined,
            ] as const),
          );
          return false;
        }
        const hookless = harnesses.specFor(harness.name).deliveryAck === "none";
        if (hookless && (left === null || left === undefined) && inputs.length === 0) {
          return false;
        }
        const live = yield* harnesses.liveTurn(harness);
        const recordsDelivery =
          hookless &&
          (left === null || left === undefined) &&
          inputs.length > 0 &&
          (yield* harnesses.inputWakes(harness));
        const deliveryBatch = recordsDelivery
          ? yield* delivery.batchData(txn.pageDir, txn, inputs)
          : undefined;
        const fallbackMessage =
          deliveryBatch !== undefined
            ? undefined
            : left !== null && left !== undefined
              ? NUDGE_OPENING + leftLine(txn.pageDir, txn.events, left)
              : NUDGE_OPENING + (yield* inputLine(txn.pageDir, txn.events, inputs));
        const newestInputId =
          inputs.length > 0 ? inputs[inputs.length - 1]!.id : undefined;

        let unavailable:
          | { readonly reason: string; readonly detail: string }
          | undefined;
        const nudged = yield* sessions.updateState(sessionId, (state) =>
          Effect.gen(function* () {
            const current = yield* claims.holder(txn.pageDir);
            if (current === null || turnEnding(current.session) !== mark) {
              return [undefined, false] as const;
            }
            const at = yield* DateTime.now;
            const tSeconds = DateTime.toEpochMillis(at) / 1000;
            const currentBackoff = state.nudgeBackoff?.[pageKey];

            const wakeWasUnanswered =
              current.session !== null &&
              unansweredWake(current.session, state, live, at) !== undefined &&
              newestInputId !== undefined &&
              inputWakes(state, txn.pageDir, newestInputId) === 0;

            const alreadyWoken =
              state.lastWake?.ending === mark ||
              wakeOpening(current.session, state, live, at);
            if (
              !wakeWasUnanswered &&
              (alreadyWoken || !wakeDue(currentBackoff, mark, tSeconds))
            ) {
              if (dueBackoff(currentBackoff, mark, tSeconds)) {
                return [withUpdatedBackoff(state, pageKey, undefined), false] as const;
              }
              return [undefined, false] as const;
            }

            let messageText: string;
            let recordedDeliveryId: string | undefined;
            if (deliveryBatch !== undefined) {
              const recorded = yield* delivery.recordDelivery([deliveryBatch]);
              recordedDeliveryId = recorded.id;
              messageText =
                NUDGE_OPENING +
                deliveryWakeLine(txn.pageDir, txn.events, inputs, recorded.id);
            } else {
              messageText = fallbackMessage!;
            }

            const sent = yield* harnesses.nudge(harness, () => messageText, {
              title: left ? "Leaf: reminder" : "Leaf: new input",
              onFailure: (code, detail) =>
                recordWakeFailure(
                  txn.pageDir,
                  pageKey,
                  sessionId,
                  mark,
                  harness.name,
                  code,
                  detail,
                ),
              onUnavailable: (reason, detail) => {
                unavailable = { reason, detail };
              },
            });

            if (!sent) {
              if (recordedDeliveryId !== undefined) {
                yield* fs
                  .remove(home.deliveryPath(recordedDeliveryId), { force: true })
                  .pipe(Effect.ignore);
              }
              if (backoffFor(currentBackoff, mark) !== undefined) {
                const failed = markFailed(currentBackoff, mark, {
                  nowSeconds: tSeconds,
                  allowBackoff: true,
                });
                return [withUpdatedBackoff(state, pageKey, failed), false] as const;
              }
              return [undefined, false] as const;
            }

            let next = withUpdatedBackoff(
              state,
              pageKey,
              markNudged(currentBackoff, mark),
            );
            next = { ...next, lastWake: { at, ending: mark } };
            if (newestInputId !== undefined) {
              next = withCountedInputWake(next, txn.pageDir, newestInputId);
            }
            return [next, true] as const;
          }),
        );

        if (nudged) {
          lastUnavailable.delete(txn.pageDir);
        } else if (unavailable !== undefined) {
          lastUnavailable.set(
            txn.pageDir,
            yield* noteServerFault(
              txn.pageDir,
              "wake_failed",
              unavailable.detail,
              lastUnavailable.get(txn.pageDir) ?? null,
              { harness: harness.name, error: unavailable.reason },
            ),
          );
        }

        return nudged;
      }, withFsPathLock);

      const wakePendingPage: WakeService["wakePendingPage"] = Effect.fn(
        "Wake.wakePendingPage",
      )(function* (pageDir, options) {
        const onlyInterrupted = options?.onlyInterrupted ?? false;
        yield* presence.readAhead(pageDir);
        return yield* withPageTransaction(pageDir, {}, (txn) =>
          Effect.gen(function* () {
            const holder = yield* holderNow(txn.pageDir);
            if (holder === null) return false;
            const sessionId = holder.claim.id;
            const pageKey = pageKeyOfCanonical(txn.pageDir);
            const mark = turnEnding(holder.session);
            const now = yield* DateTime.now;
            const nowSeconds = DateTime.toEpochMillis(now) / 1000;

            const harness = harnesses.fromClaim(holder.claim, holder.session);
            const resumed = turnIdOf(holder.session) === null;
            const live = harness !== null ? yield* harnesses.liveTurn(harness) : null;
            if (resumed && live !== null && live.state === "busy") {
              yield* clearDueBackoff(sessionId, pageKey, mark, nowSeconds);
              return false;
            }

            const reading = yield* presence.readWork(txn.pageDir, txn.events);
            const batch = yield* delivery.deliverable(txn, { reading });
            const inputs = wakeInputs(batch, reading.work);

            if (
              onlyInterrupted &&
              isTurnClosed(holder.session) &&
              !resumed &&
              (harness === null || (yield* harnesses.watchesBetweenTurns(harness)))
            ) {
              const state = yield* sessions.readState(sessionId);
              const newestId =
                inputs.length > 0 ? inputs[inputs.length - 1]!.id : undefined;
              const wakeWasUnanswered =
                holder.session !== null &&
                (isTurnCut(holder.session) ||
                  unansweredWake(holder.session, state, live, now) !== undefined) &&
                newestId !== undefined &&
                inputWakes(state, txn.pageDir, newestId) === 0;
              if (!wakeWasUnanswered) {
                yield* clearDueBackoff(sessionId, pageKey, mark, nowSeconds);
                return false;
              }
            }

            if (inputs.length > 0) {
              return yield* wakePage(txn);
            }
            const left = resumed ? null : yield* leftOwed(txn, reading);
            if (left !== null) {
              return yield* wakePage(txn, left);
            }
            yield* clearDueBackoff(sessionId, pageKey, mark, nowSeconds);
            return false;
          }),
        );
      }, withFsPathLock);

      const wakeSession: WakeService["wakeSession"] = Effect.fn("Wake.wakeSession")(
        function* (sessionId) {
          const held = yield* claims.held(sessionId);
          for (const resolved of held) {
            yield* wakePendingPage(resolved.claim.page).pipe(
              Effect.catchIf(isAbsentError, () => Effect.void),
              Effect.catch((err) =>
                noteObservation(
                  resolved.claim.page,
                  { type: "wake_failed", detail: errorMessage(err) },
                  { source: "server" },
                ),
              ),
            );
          }
        },
        withFsPathLock,
      );

      /** Say on the page why the session's last turn ended without an answer, where a
       *  request of its failed, as when the user is signed out or at a usage limit. */
      const failUnanswered = Effect.fn("Wake.failUnanswered")(function* (
        pageDir: string,
      ) {
        const holder = yield* claims.holder(pageDir);
        if (holder === null) return;
        const { claim, session } = holder;
        const harness = harnesses.fromClaim(claim, session);
        const turn = session?.turn;
        if (harness === null || turn?.kind !== "closed" || turn.openedAt === null)
          return;
        const events = yield* readEvents(pageDir);
        const opened = DateTime.toEpochMillis(turn.openedAt);
        const delivered = new Set(
          events.flatMap((e) =>
            e.kind === "delivery" &&
            e.session === claim.id &&
            DateTime.toEpochMillis(DateTime.makeUnsafe(e.ts)) >= opened
              ? e.events
              : [],
          ),
        );
        const { answers } = (yield* presence.readWork(pageDir, events)).work;
        const taken = answers.filter(({ input }) => delivered.has(input));
        if (taken.length === 0) return;
        const came = yield* harnesses.lastAnswer(harness, turn.openedAt, turn.closedAt);
        if (!came?.failed) return;
        const why = (came.why ?? came.failed).replace(/\.$/, "");
        for (const { input } of taken) {
          yield* thread.failAnswer(
            pageDir,
            input,
            came.failed,
            `${claim.agent} couldn’t answer: ${why}. Once that’s ` +
              "sorted, write again here, or run `claude -c`.",
            {
              attempt: `${claim.id}-${DateTime.toEpochMillis(turn.closedAt)}-${input}`,
              identity: { agent: claim.agent, session: claim.id },
            },
          );
        }
      }, withFsPathLock);

      const wakeInterrupted: WakeService["wakeInterrupted"] = Effect.fn(
        "Wake.wakeInterrupted",
      )(function* (pageDir, live) {
        // What the process that ran the session left settles once it has gone.
        if (live.session_alive === true && live.session_open === false) {
          yield* failUnanswered(pageDir);
          return yield* wakePendingPage(pageDir);
        }
        if (live.listening) return false;
        if (live.live_turn?.state === "idle") {
          return yield* wakePendingPage(pageDir, { onlyInterrupted: true });
        }
        const resolved = yield* claims.read(pageDir);
        const retryAt = yield* wakeRetryAt(resolved);
        const nowSeconds = DateTime.toEpochMillis(yield* DateTime.now) / 1000;
        if (retryAt !== null && nowSeconds >= retryAt) {
          return yield* wakePendingPage(pageDir, { onlyInterrupted: true });
        }
        return false;
      });

      const noteWoken: WakeService["noteWoken"] = Effect.fn("Wake.noteWoken")(
        function* (sessionId) {
          const lifecycle = yield* sessions.readLifecycle(sessionId);
          if (lifecycle === null) return;
          const at = yield* DateTime.now;
          const ending = turnEnding(lifecycle);
          yield* sessions.updateState(sessionId, (state) =>
            Effect.succeed([
              { ...state, lastWake: { at, ending } },
              undefined,
            ] as const),
          );
        },
      );

      return Wake.of({
        wakeRetryAt,
        leftOwed,
        recordReminder,
        inputLine,
        wakePage,
        wakePendingPage,
        wakeSession,
        wakeInterrupted,
        noteWoken,
        stopping,
      });
    }),
  );
}
