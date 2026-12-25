/**
 * Prompt, tool-boundary, and Stop hook delivery pipeline.
 *
 * Composes pending input, acknowledged response debt, due own tasks, marked
 * running items, queued agent lines, and pointer/inline fallback under the
 * hook's confirmation budget (`CONFIRM_WITHIN_MS`).
 */
import {
  Clock,
  Context,
  type DateTime,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Path,
} from "effect";
import { ChildProcessSpawner } from "effect/process";
import { FileLock } from "../platform/file-lock";
import { writeFdLine } from "../platform/fs-ops";
import type { Leases } from "../platform/leases";
import type { SourceFinding } from "../platform/refusals";
import type { CanonicalActivity, ServedAnswer } from "../records/activity";
import { writeRefusal } from "../records/admission";
import type { EventRecord } from "../records/events";
import { type OwnTaskRecord, waitsOnStep } from "../records/tasks-workflows";
import { withPageTransaction } from "../records/transaction";
import { renewLayer } from "../pages/renewal";
import { PageServices } from "../serving/service-record";
import type { RevisionCache } from "../source/revisions";
import { isAbsentError } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { markAgentLinesHeard, queuedAgentLines } from "./agent-queue";
import { Claims } from "./claims";
import {
  Delivery,
  type DeliveryBatch,
  type DeliveryPayload,
  inlineContext,
  pointerContext,
  reminded,
} from "./delivery";
import { Harnesses, type HarnessInstance, fitsHookContext } from "./harnesses/index";
import {
  ANSWER_INSTRUCTION,
  HOOK_TIMEOUT_SECONDS,
  type HookPayload,
} from "./harnesses/types";
import {
  type RunningItem,
  formatOwnTaskChoices,
  formatRunningList,
  formatUnanswered,
  notePages,
  runningWorkItems,
} from "./page-ops";
import { Presence } from "./presence";
import { type PageClaim, type SessionLifecycle, sameSessionStamp } from "./schemas";
import { Sessions, isTurnOpen, pointedPages, turnIdOf } from "./sessions";

const CONFIRM_WITHIN_SECONDS = HOOK_TIMEOUT_SECONDS / 2;
const CONFIRM_WITHIN_MS = CONFIRM_WITHIN_SECONDS * 1000;
const ATTENTION_OPENING = "Leaf needs attention:";

const utf8Encoder = new TextEncoder();

export interface PagePlan {
  readonly page: string;
  readonly claim: PageClaim;
  readonly lifecycle: SessionLifecycle;
  readonly harness: HarnessInstance;
  readonly state: CanonicalActivity;
  readonly listening: boolean;
  readonly pending: ReadonlyArray<EventRecord>;
  readonly batch: DeliveryBatch | null;
  readonly owed: ReadonlyArray<ServedAnswer>;
  readonly dueOwnTasks: ReadonlyArray<OwnTaskRecord>;
  readonly running: ReadonlyArray<RunningItem>;
  readonly watched: boolean;
  readonly preview: boolean;
  readonly unwritable: SourceFinding | null;
  readonly unready: SourceFinding | null;
}

const taskItemIds = (task: OwnTaskRecord): ReadonlySet<string> => new Set([task.id]);

/**
 * Whether a Stop hook should continue the turn (`hook_transport.stop_continues`).
 */
export const stopContinues = (
  plans: ReadonlyArray<PagePlan>,
  handing: ReadonlyArray<DeliveryBatch>,
  options: { readonly repeated: boolean; readonly reminds: boolean },
): boolean => {
  const newlyOwed = handing.some((batch) => batch.events.some((ev) => "answer" in ev));
  const needsAttention = plans.some(
    (plan) =>
      ((plan.owed.length > 0 || plan.dueOwnTasks.length > 0) && !options.reminds) ||
      plan.unready !== null ||
      (!plan.watched && (plan.pending.length > 0 || !plan.preview)),
  );
  return newlyOwed || (needsAttention && !options.repeated);
};

/** What renewing the session's pages left (`renewal.renewLayer`), each by its page. */
interface Renewal {
  readonly unready: ReadonlyMap<string, SourceFinding>;
  readonly unreadable: ReadonlyMap<string, string>;
}

export interface HookTransportService {
  readonly newInput: (sessionId: string) => Effect.Effect<boolean>;
  readonly stepWaits: (sessionId: string) => Effect.Effect<boolean>;
  readonly readPlans: (
    sessionId: string,
    options?: {
      readonly deadline?: Duration.Input | undefined;
      readonly lists?: boolean | undefined;
      readonly renewal?: Renewal | undefined;
    },
  ) => Effect.Effect<readonly [ReadonlyArray<PagePlan>, ReadonlyArray<string>]>;
  readonly remedies: (
    plans: ReadonlyArray<PagePlan>,
    handing?: ReadonlyArray<DeliveryBatch>,
  ) => Effect.Effect<ReadonlyArray<readonly [string, string | null]>>;
  readonly pickUpAcknowledged: (
    sessionId: string,
    plans: ReadonlyArray<PagePlan>,
    options?: {
      readonly handed?: ReadonlySet<string> | undefined;
      readonly deadline?: Duration.Input | undefined;
    },
  ) => Effect.Effect<void>;
  readonly carryTurn: (
    harness: HarnessInstance,
    event: string,
    sessionId: string,
    payload: HookPayload,
    expected: SessionLifecycle | null,
    options: {
      readonly startedMs: number;
      readonly unserved: ReadonlyArray<SourceFinding>;
      readonly emit?: ((line: string) => Effect.Effect<void>) | undefined;
    },
  ) => Effect.Effect<boolean>;
}

const sameTurn = (a: SessionLifecycle | null, b: SessionLifecycle | null): boolean => {
  if (a === null || b === null) return a === b;
  return sameSessionStamp(a, b);
};

const turnOpenedOf = (lifecycle: SessionLifecycle | null): DateTime.Utc | null =>
  lifecycle !== null && lifecycle.turn.kind !== "unstarted"
    ? lifecycle.turn.openedAt
    : null;

export class HookTransport extends Context.Service<
  HookTransport,
  HookTransportService
>()("leaf/server/agents/HookTransport") {
  static readonly layer: Layer.Layer<
    HookTransport,
    never,
    | FileSystem.FileSystem
    | Path.Path
    | FileLock
    | Leases
    | StateHome
    | Sessions
    | Harnesses
    | Claims
    | PageServices
    | RevisionCache
    | ChildProcessSpawner.ChildProcessSpawner
    | Presence
    | Delivery
  > = Layer.effect(
    HookTransport,
    Effect.gen(function* () {
      const ctx = yield* Effect.context<
        | FileSystem.FileSystem
        | Path.Path
        | FileLock
        | Leases
        | StateHome
        | Sessions
        | Harnesses
        | Claims
        | PageServices
        | RevisionCache
        | ChildProcessSpawner.ChildProcessSpawner
      >();
      const provide = Effect.provideContext(ctx);
      const fileLock = yield* FileLock;
      const home = yield* StateHome;
      const sessions = yield* Sessions;
      const harnesses = yield* Harnesses;
      const claims = yield* Claims;
      const pageServices = yield* PageServices;
      const presence = yield* Presence;
      const delivery = yield* Delivery;

      const newInput: HookTransportService["newInput"] = Effect.fn(
        "HookTransport.newInput",
      )(function* (sessionId) {
        const held = yield* claims.list(sessionId).pipe(Effect.orElseSucceed(() => []));
        for (const resolved of held) {
          const has = yield* provide(
            withPageTransaction(resolved.claim.page, {}, (txn) =>
              Effect.gen(function* () {
                const holder = yield* claims.holder(txn.pageDir);
                if (holder === null || holder.claim.id !== sessionId) return false;
                const pending = yield* delivery.deliverable(txn, { received: false });
                return pending.length > 0;
              }),
            ),
          ).pipe(Effect.orElseSucceed(() => false));
          if (has) return true;
        }
        return false;
      });

      const stepWaits: HookTransportService["stepWaits"] = Effect.fn(
        "HookTransport.stepWaits",
      )(function* (sessionId) {
        const lines = yield* provide(queuedAgentLines(sessionId)).pipe(
          Effect.orElseSucceed((): ReadonlyArray<string> => []),
        );
        if (lines.length > 0) return true;
        return yield* newInput(sessionId);
      });

      const renewPages = Effect.fn("HookTransport.renewPages")(function* (
        sessionId: string,
        deadline: Duration.Input,
      ): Effect.fn.Return<Renewal> {
        const unready = new Map<string, SourceFinding>();
        const unreadable = new Map<string, string>();
        const held = yield* claims.list(sessionId).pipe(Effect.orElseSucceed(() => []));
        for (const { claim, session } of held) {
          if (
            yield* pageServices
              .isPreview(claim.page)
              .pipe(Effect.orElseSucceed(() => false))
          ) {
            continue;
          }
          yield* provide(
            renewLayer(claim.page, harnesses.fromClaim(claim, session), { deadline }),
          ).pipe(
            Effect.tap((finding) =>
              Effect.sync(() => {
                if (finding !== null) unready.set(claim.page, finding);
              }),
            ),
            Effect.catchTag("RefusedError", (err) =>
              Effect.sync(() => {
                unreadable.set(claim.page, `${claim.page}: ${err.reason}`);
              }),
            ),
            Effect.ignore,
          );
        }
        return { unready, unreadable };
      });

      const readPlans: HookTransportService["readPlans"] = Effect.fn(
        "HookTransport.readPlans",
      )(function* (sessionId, options) {
        const held = yield* claims.list(sessionId).pipe(Effect.orElseSucceed(() => []));
        const plans: Array<PagePlan> = [];
        const unreadable = [...(options?.renewal?.unreadable.values() ?? [])];

        for (const resolved of held) {
          const pageDir = resolved.claim.page;
          if (options?.renewal?.unreadable.has(pageDir)) continue;

          const planOutcome = yield* provide(
            withPageTransaction(pageDir, { deadline: options?.deadline }, (txn) =>
              Effect.gen(function* () {
                const holder = yield* claims.holder(txn.pageDir);
                const harness =
                  holder !== null
                    ? harnesses.fromClaim(holder.claim, holder.session)
                    : null;
                if (
                  holder === null ||
                  holder.claim.id !== sessionId ||
                  harness === null
                ) {
                  return undefined;
                }

                // Loop until lifecycle stamp is stable across work fold.
                let lifecycle = yield* sessions.readLifecycle(sessionId);
                let reading = yield* presence.readWork(txn.pageDir, txn.events);
                let latest = yield* sessions.readLifecycle(sessionId);
                while (!sameTurn(lifecycle, latest)) {
                  lifecycle = latest;
                  reading = yield* presence.readWork(txn.pageDir, txn.events);
                  latest = yield* sessions.readLifecycle(sessionId);
                }
                const currentHolder = yield* claims.holder(txn.pageDir);
                if (
                  currentHolder === null ||
                  currentHolder.claim.id !== sessionId ||
                  lifecycle === null
                ) {
                  return undefined;
                }

                const work = reading.work;
                const pending = yield* delivery.deliverable(txn, { reading });
                const listening = work.presence.listening;
                const watched = yield* harnesses.watcherLive(harness, listening);
                const redelivered = new Set(pending.map((e) => e.id));
                const owed = work.answers.filter(
                  (item) =>
                    item.seq <= txn.cursor &&
                    !item.queued &&
                    item.state !== "running" &&
                    !redelivered.has(item.input),
                );
                const batch =
                  pending.length > 0
                    ? yield* delivery.batchData(txn.pageDir, txn, pending, { reading })
                    : null;
                const dueOwnTasks = work.activity.own_tasks.filter(
                  (task) =>
                    (task.state === "waiting" || task.state === "stalled") &&
                    !waitsOnStep(task) &&
                    !reminded(txn.events, taskItemIds(task), sessionId),
                );
                const preview = yield* pageServices
                  .isPreview(txn.pageDir)
                  .pipe(Effect.orElseSucceed(() => false));
                const rawRefusal = yield* provide(writeRefusal(txn.pageDir));
                const unwritable: SourceFinding | null =
                  rawRefusal !== null
                    ? {
                        code: rawRefusal.code,
                        severity: rawRefusal.severity,
                        values: rawRefusal.values,
                        text: rawRefusal.text,
                      }
                    : null;

                return {
                  page: txn.pageDir,
                  claim: currentHolder.claim,
                  lifecycle,
                  harness,
                  state: work.activity,
                  listening,
                  pending,
                  batch,
                  owed,
                  dueOwnTasks,
                  running: options?.lists ? runningWorkItems(work) : [],
                  watched,
                  preview,
                  unwritable,
                  unready: options?.renewal?.unready.get(pageDir) ?? null,
                } satisfies PagePlan;
              }),
            ),
          ).pipe(
            Effect.map((plan) => ({ ok: true as const, plan })),
            Effect.catchIf(isAbsentError, () =>
              Effect.succeed({ ok: true as const, plan: undefined }),
            ),
            Effect.catch((err) =>
              Effect.gen(function* () {
                const cause = yield* provide(writeRefusal(pageDir)).pipe(
                  Effect.orElseSucceed(() => null),
                );
                const detail =
                  cause !== null
                    ? cause.text
                    : `${pageDir}: ${err instanceof Error ? err.message : String(err)}`;
                return { ok: false as const, error: detail };
              }),
            ),
          );

          if (!planOutcome.ok) {
            unreadable.push(planOutcome.error);
          } else if (planOutcome.plan !== undefined) {
            plans.push(planOutcome.plan);
          }
        }
        return [plans, unreadable] as const;
      });

      const remedies: HookTransportService["remedies"] = Effect.fn(
        "HookTransport.remedies",
      )(function* (plans, handing = []) {
        const handed = new Set<string>();
        for (const batch of handing) {
          for (const ev of batch.events) {
            if (typeof ev["id"] === "string") {
              handed.add(`${batch.page}:${ev["id"]}`);
            }
          }
        }
        const reasons: Array<readonly [string, string | null]> = [];
        const nowMs = yield* Clock.currentTimeMillis;

        for (const plan of plans) {
          if (plan.unready !== null || plan.unwritable !== null) {
            reasons.push([(plan.unready ?? plan.unwritable)!.text, null]);
          }
          const owed = plan.owed.filter(
            (item) => !handed.has(`${plan.page}:${item.input}`),
          );
          if (owed.length > 0) {
            reasons.push([
              `${plan.page}: ${formatUnanswered(owed, plan.page, { of: "acknowledged" })}.`,
              ANSWER_INSTRUCTION,
            ]);
          }
          if (plan.dueOwnTasks.length > 0) {
            reasons.push([
              `${plan.page}: ${formatOwnTaskChoices(plan.dueOwnTasks, plan.page)}.`,
              null,
            ]);
          }
          if (plan.running.length > 0) {
            reasons.push([
              `${plan.page}: ${formatRunningList(plan.running, nowMs)}.`,
              null,
            ]);
          }
          if (!plan.watched) {
            const unhanded = plan.pending.filter(
              (ev) => !handed.has(`${plan.page}:${ev.id}`),
            ).length;
            if (unhanded > 0) {
              reasons.push([
                `${plan.page}: ${unhanded} update${unhanded === 1 ? "" : "s"} you haven't picked up. ` +
                  harnesses.inputUnpicked(plan.harness, plan.page, plan.listening),
                null,
              ]);
            } else if (!plan.preview) {
              reasons.push([
                `${plan.page}: ` +
                  harnesses.nothingListening(plan.harness, plan.page, plan.listening),
                null,
              ]);
            }
          }
        }
        return reasons;
      });

      const pickUpAcknowledged: HookTransportService["pickUpAcknowledged"] = Effect.fn(
        "HookTransport.pickUpAcknowledged",
      )(function* (sessionId, plans, options) {
        const handed = options?.handed ?? new Set<string>();
        for (const plan of plans) {
          if (
            (plan.owed.length === 0 && plan.dueOwnTasks.length === 0) ||
            plan.unwritable !== null
          ) {
            continue;
          }
          yield* provide(
            withPageTransaction(plan.page, { deadline: options?.deadline }, (txn) =>
              fileLock.withLock(
                home.sessionLockPath(sessionId),
                () =>
                  Effect.gen(function* () {
                    const current = yield* sessions.readLifecycle(sessionId);
                    if (!sameTurn(current, plan.lifecycle)) return;
                    const holder = yield* claims.holder(txn.pageDir);
                    if (
                      holder === null ||
                      holder.claim.id !== sessionId ||
                      holder.claim.generation !== plan.claim.generation
                    ) {
                      return;
                    }
                    const { work } = yield* presence.readWork(txn.pageDir, txn.events);
                    const stillOwed = new Set(
                      work.answers
                        .filter((a) => a.state !== "running")
                        .map((a) => a.input),
                    );
                    const stillDue = new Set(
                      work.activity.own_tasks
                        .filter(
                          (t) =>
                            (t.state === "waiting" || t.state === "stalled") &&
                            !waitsOnStep(t),
                        )
                        .map((t) => t.id),
                    );
                    const byId = new Map(txn.events.map((e) => [e.id, e]));
                    const eventsToRemind: Array<EventRecord> = [];

                    for (const item of plan.owed) {
                      const ev = byId.get(item.input);
                      if (
                        ev !== undefined &&
                        stillOwed.has(item.input) &&
                        !handed.has(`${plan.page}:${item.input}`)
                      ) {
                        eventsToRemind.push(ev);
                      }
                    }
                    for (const task of plan.dueOwnTasks) {
                      const ev = byId.get(task.id);
                      if (ev !== undefined && stillDue.has(task.id)) {
                        eventsToRemind.push(ev);
                      }
                    }
                    if (eventsToRemind.length > 0) {
                      yield* delivery.recordPickup(txn, eventsToRemind, {
                        phase: "opened",
                        session: sessionId,
                        turn: turnIdOf(current),
                        reminder: true,
                      });
                    }
                  }),
                { deadline: options?.deadline },
              ),
            ),
          ).pipe(Effect.ignore);
        }
      });

      const notePointedDelivery = (
        sessionId: string,
        expected: SessionLifecycle,
        payload: {
          readonly batches: ReadonlyArray<{
            readonly page: string;
            readonly events: ReadonlyArray<Readonly<Record<string, unknown>>>;
          }>;
        },
        deadline: Duration.Duration,
      ): Effect.Effect<boolean> => {
        const turnId = turnIdOf(expected);
        const openedAt = turnOpenedOf(expected);
        if (turnId === null || openedAt === null) return Effect.succeed(false);
        const pages: Record<string, number> = {};
        for (const batch of payload.batches) {
          const last = batch.events[batch.events.length - 1];
          const seq =
            last !== undefined && typeof last["seq"] === "number" ? last["seq"] : 0;
          pages[batch.page] = seq;
        }
        return sessions
          .notePointed(sessionId, turnId, openedAt, pages, { deadline })
          .pipe(Effect.orElseSucceed(() => false));
      };

      const buildDeliveryMessage = Effect.fn("HookTransport.buildDeliveryMessage")(
        function* (
          harness: HarnessInstance,
          event: string,
          sessionId: string,
          payload: DeliveryPayload,
          trailing: ReadonlyArray<string>,
          expected: SessionLifecycle,
          deadlineMs: number,
        ): Effect.fn.Return<string | null> {
          const spec = harnesses.specFor(harness.name);
          const candidate = [
            inlineContext({
              id: payload.id,
              batches: payload.batches.map((b) => ({ ...b })),
            }),
            ...trailing,
          ].join("\n");

          let message = candidate;
          let reason: string | undefined;
          let omitted: Array<string> = [];
          const nowMs = yield* Clock.currentTimeMillis;

          if (!fitsHookContext(harness.name, candidate)) {
            reason = "context_limit";
          } else if (nowMs >= deadlineMs) {
            reason = "deadline";
          } else {
            const remaining = Duration.millis(Math.max(0, deadlineMs - nowMs));
            const recorded = yield* delivery.receiveHeld(payload, sessionId, expected, {
              deadline: remaining,
              confirm: spec.deliveryAck === "on_return",
            });
            if (recorded.length === 0) {
              reason = "no_batches_opened";
            } else if (recorded.length < payload.batches.length) {
              const opened = new Set(recorded.map((b) => b.page));
              omitted = payload.batches
                .filter((b) => !opened.has(b.page))
                .map((b) => b.page);
              message = [
                inlineContext({
                  id: payload.id,
                  batches: recorded.map((b) => ({ ...b })),
                }),
                ...trailing,
              ].join("\n");
            }
          }

          if (reason !== undefined) {
            const remMs = Math.max(0, deadlineMs - (yield* Clock.currentTimeMillis));
            const noted = yield* notePointedDelivery(
              sessionId,
              expected,
              payload,
              Duration.millis(remMs),
            );
            if (!noted) {
              const now = yield* sessions
                .readLifecycle(sessionId)
                .pipe(Effect.orElseSucceed(() => null));
              const turnId = turnIdOf(expected);
              if (
                !sameTurn(now, expected) &&
                turnId !== null &&
                isTurnOpen(now, turnId)
              ) {
                return null;
              }
            }
            message = [pointerContext(payload), ...trailing].join("\n");
          }

          yield* provide(
            notePages(
              payload.batches.map((b) => b.page),
              {
                type: "hook_delivery",
                session: sessionId,
                harness: harness.name,
                hook: event,
                delivery: payload.id,
                turn: turnIdOf(expected),
                route: reason !== undefined ? "pointer" : "inline",
                candidateBytes: utf8Encoder.encode(candidate).byteLength,
                contextBytes: utf8Encoder.encode(message).byteLength,
                limitBytes: spec.hookContextBytes,
                ...(reason !== undefined ? { reason } : {}),
                ...(omitted.length > 0 ? { omittedPages: omitted } : {}),
              },
            ),
          );
          return message;
        },
      );

      const carryTurn: HookTransportService["carryTurn"] = Effect.fn(
        "HookTransport.carryTurn",
      )(function* (harness, event, sessionId, payload, expected, options) {
        const deadlineMs = options.startedMs + CONFIRM_WITHIN_MS;
        const boundary = event === "PostToolBatch" || event === "PostToolUse";
        if (boundary && !(yield* stepWaits(sessionId))) {
          return false;
        }

        const told =
          boundary || event === "UserPromptSubmit"
            ? yield* queuedAgentLines(sessionId).pipe(
                Effect.provideService(Sessions, sessions),
                Effect.orElseSucceed((): ReadonlyArray<string> => []),
              )
            : [];

        const watches =
          event === "Stop" && (yield* harnesses.watchesBetweenTurns(harness));
        const remaining = Effect.map(Clock.currentTimeMillis, (nowMs) =>
          Duration.millis(Math.max(0, deadlineMs - nowMs)),
        );
        const renewal = yield* renewPages(sessionId, yield* remaining);
        const [plans, unreadable] = yield* readPlans(sessionId, {
          deadline: yield* remaining,
          lists: event === "UserPromptSubmit",
          renewal,
        });

        const observed = yield* sessions
          .readLifecycle(sessionId)
          .pipe(Effect.orElseSucceed(() => null));
        if (
          !sameTurn(observed, expected) ||
          plans.some((plan) => !sameTurn(plan.lifecycle, expected))
        ) {
          return false;
        }

        const payloadTurnId =
          typeof payload["turn_id"] === "string" ? payload["turn_id"] : undefined;
        if (
          payloadTurnId !== undefined &&
          plans.some((plan) => turnIdOf(plan.lifecycle) !== payloadTurnId)
        ) {
          return false;
        }

        const repeated = event === "Stop" && Boolean(payload["stop_hook_active"]);
        const prompted = event === "UserPromptSubmit";
        if (prompted && expected !== null && typeof payload["prompt"] === "string") {
          const named = yield* delivery
            .pointedDelivery(payload["prompt"])
            .pipe(Effect.orElseSucceed(() => null));
          if (named !== null) {
            const rem = Math.max(0, deadlineMs - (yield* Clock.currentTimeMillis));
            yield* notePointedDelivery(
              sessionId,
              expected,
              named,
              Duration.millis(rem),
            );
          }
        }

        const spec = harnesses.specFor(harness.name);
        let through: Readonly<Record<string, number>> = {};
        if (expected !== null && (boundary || prompted || (repeated && spec.adapter))) {
          const tId = turnIdOf(expected);
          const tOpen = turnOpenedOf(expected);
          if (tId !== null && tOpen !== null) {
            const state = yield* sessions
              .readState(sessionId)
              .pipe(Effect.orElseSucceed(() => null));
            through = pointedPages(state, tId, tOpen);
          }
        }

        const batches: Array<DeliveryBatch> = [];
        for (const plan of plans) {
          if (plan.batch === null || watches) continue;
          const cut = through[plan.page] ?? 0;
          if (plan.pending.some((item) => item.seq <= cut)) continue;
          batches.push(plan.batch);
        }

        if (boundary && batches.length === 0 && told.length === 0) {
          return false;
        }
        if (
          event === "Stop" &&
          !stopContinues(plans, batches, { repeated, reminds: watches })
        ) {
          return true;
        }

        const reminding = boundary ? [] : plans;
        const reasons: Array<readonly [string, string | null]> = [
          ...options.unserved.map((f) => [f.text, null] as const),
          ...(boundary ? [] : unreadable.map((line) => [line, null] as const)),
          ...(yield* remedies(reminding, batches)),
        ];

        const protocols = [
          ...new Set(reasons.map(([, p]) => p).filter((p): p is string => p !== null)),
        ];
        const attention: Array<string> =
          reasons.length > 0
            ? [
                ATTENTION_OPENING,
                ...reasons.map(([line]) => `- ${line}`),
                ...protocols.map((p) => `\n${p}`),
                ...told,
              ]
            : [...told];

        let message: string | null = null;
        if (batches.length > 0 && expected !== null) {
          const recordedPayload = yield* delivery
            .recordDelivery(batches)
            .pipe(Effect.orElseSucceed(() => undefined));
          if (recordedPayload !== undefined) {
            message = yield* buildDeliveryMessage(
              harness,
              event,
              sessionId,
              recordedPayload,
              attention,
              expected,
              deadlineMs,
            );
          }
        } else if (attention.length > 0) {
          message = attention.join("\n");
        }

        if (message !== null && message.length > 0) {
          if (prompted || (event === "Stop" && !watches)) {
            const handed = new Set<string>();
            for (const batch of batches) {
              for (const ev of batch.events) {
                if (typeof ev["id"] === "string") {
                  handed.add(`${batch.page}:${ev["id"]}`);
                }
              }
            }
            const rem = Math.max(0, deadlineMs - (yield* Clock.currentTimeMillis));
            yield* pickUpAcknowledged(sessionId, plans, {
              handed,
              deadline: Duration.millis(rem),
            });
          }
          const formatted = JSON.stringify(
            harnesses.formatHookContext(harness.name, event, message),
          );
          const emit =
            options.emit ??
            ((line: string) =>
              writeFdLine(1, line).pipe(
                Effect.catchTag("BrokenPipeError", () => Effect.void),
                Effect.orDie,
              ));
          yield* emit(formatted);
          yield* markAgentLinesHeard(sessionId, told).pipe(
            Effect.provideService(Sessions, sessions),
            Effect.ignore,
          );
        }

        return false;
      });

      return HookTransport.of({
        newInput,
        stepWaits,
        readPlans,
        remedies,
        pickUpAcknowledged,
        carryTurn,
      });
    }),
  );
}
