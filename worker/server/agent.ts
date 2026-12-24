/**
 * Hosted Codex App Server harness and turn follower for `leaf.page`.
 *
 * Uses `Semaphore.make(1)` for serialized dispatch/commit accounting, a
 * `Deferred` handoff inside each follower fiber's own `Effect.scoped` so the
 * WebSocket subscription never transfers ownership across scopes, and
 * `Sessions.closeTurn` CAS for epoch-safe turn closing.
 */
import {
  Clock,
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  FiberSet,
  FileSystem,
  Option,
  Path,
  type PlatformError,
  Predicate,
  Ref,
  Scope,
  Semaphore,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import {
  appServerHandshake,
  appServerRequest,
  connectAppServer,
  followTurn,
  type JsonRpcMessage,
  privateAppServer,
} from "../../server/agents/app-server";
import { Claims } from "../../server/agents/claims";
import { recordTaken } from "../../server/agents/codex";
import {
  Delivery,
  type DeliveryPayload,
  inlineContext,
} from "../../server/agents/delivery";
import { Harnesses, type HarnessInstance } from "../../server/agents/harnesses/index";
import { Inference } from "../../server/agents/inference/index";
import {
  CODEX_MODEL,
  isCodexRateLimited,
} from "../../server/agents/inference/types";
import { Presence } from "../../server/agents/presence";
import type { PageClaim, SessionLifecycle } from "../../server/agents/schemas";
import { Sessions, isSessionLive, isTurnOpen } from "../../server/agents/sessions";
import { Thread } from "../../server/agents/thread";
import {
  TITLE_INSTRUCTIONS,
  TITLE_OUTPUT_SCHEMA,
  ThreadTitles,
} from "../../server/agents/thread-titles";
import { FileLock } from "../../server/platform/file-lock";
import { Leases } from "../../server/platform/leases";
import { RefusedError } from "../../server/platform/refusals";
import { findExecutable, readEnv } from "../../server/platform/util";
import type { WebSocketConnection } from "../../server/platform/websocket";
import { withActivatedPage } from "../../server/records/activation";
import type { EventRecord } from "../../server/records/events";
import { appendObservations } from "../../server/records/observations";
import {
  type PageTransactionHandle,
  withPageTransaction,
} from "../../server/records/transaction";
import { collapse } from "../../server/source/passages";
import type { RevisionCache } from "../../server/source/revisions";
import { canonicalPath, launcher } from "../../server/storage/files";
import { StateHome } from "../../server/storage/state-home";
import {
  WEBSITE_AGENT,
  WEBSITE_AGENT_SESSION,
  agentEventFields,
  elapsedMs,
  errorClassName,
  errorDetailMessage,
  faultFields,
  logAgent,
  terminalFault,
} from "./manifest";

/** Canonical hosted model shared with Codex inference. */
export const HOSTED_MODEL = CODEX_MODEL;

/**
 * Enable the prepared Leaf plugin's hooks inside the container sandbox without
 * interactive hook-trust prompts.
 */
export const THREAD_CONFIG = { bypass_hook_trust: true } as const;

const STREAM_SILENCE: Duration.Duration = Duration.seconds(120);
const TURN_ABORT_WAIT: Duration.Duration = Duration.seconds(20);

export const FAILURE_ANSWERS = {
  startup_failed: "The agent could not be started. Send it again to retry.",
  rate_limited:
    "This public demo is busy right now. Wait a minute, then send it again.",
  turn_failed: "The agent's turn ended without an answer. Send it again to retry.",
} as const;

export type FailureCode = keyof typeof FAILURE_ANSWERS;

const CONTAINER_FAILURE: FailureCode = "turn_failed";
export const CROWDED = "The demo is busy, so your answer will take longer.";

const asRecord = (
  value: unknown,
): Readonly<Record<string, unknown>> | undefined =>
  Predicate.isObject(value) && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;

/** Diagnostic milestone names emitted by hosted turn followers. */
export const HOSTED_TURN_RECORDS = {
  terminal: "turn_stream_completed",
  following: "turn_following_ended",
} as const;

export const websiteHarness = (threadId: string, pid: number): HarnessInstance => ({
  name: "embedded",
  session: threadId,
  agent: WEBSITE_AGENT,
  appServerPid: pid,
});

const agentAttempt = (eventId: string): string => `website-agent-${eventId}`;

const loadCodexInstructions = Effect.fn("agent.loadCodexInstructions")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const instructionsPath = pathService.resolve(
    import.meta.dirname,
    "..",
    "leaf_website",
    "hosted-agent.md",
  );
  return (yield* fs.readFileString(instructionsPath)).trim();
});

export interface OwedUpdateTarget {
  readonly page: string;
  readonly responds: string;
}

const deliveryOwedUpdates = (
  payload: DeliveryPayload,
): ReadonlyArray<OwedUpdateTarget> => {
  const targets: Array<OwedUpdateTarget> = [];
  for (const batch of payload.batches) {
    for (const event of batch.events) {
      if ("answer" in event && typeof event["id"] === "string") {
        targets.push({ page: batch.page, responds: event["id"] });
      }
    }
  }
  return targets;
};

const appServerTurnStartParams = (
  threadId: string,
  payload: DeliveryPayload,
): Readonly<Record<string, unknown>> => ({
  threadId,
  clientUserMessageId: payload.id,
  input: [],
  toolOutput: {
    name: "leaf_delivery",
    output: inlineContext({
      id: payload.id,
      batches: payload.batches.map((batch) => ({ ...batch })),
    }),
  },
  turnTrigger: "leaf",
});

interface PreparedDelivery {
  readonly payload: DeliveryPayload;
  readonly previousClaim: PageClaim | null;
}

/**
 * Each input `pageDir` owes an answer, in log order, mapped to the provider
 * thread holding it or `null` when the next turn should take it.
 */
const inputHolders = Effect.fn("agent.inputHolders")(function* (
  pageDir: string,
  tx: PageTransactionHandle,
) {
  const presence = yield* Presence;
  const delivery = yield* Delivery;
  const reading = yield* presence.readWork(pageDir, tx.events);
  const waitingEvents = yield* delivery.deliverable(tx, { reading });
  const waiting = new Set(waitingEvents.map((ev) => ev.id));
  const holders = new Map<string, string | null>();
  for (const item of reading.work.answers) {
    holders.set(
      item.input,
      waiting.has(item.input) ? null : item.delivery_session,
    );
  }
  return holders;
});

/** Write the canonical harness failure answer for one user move. */
export const writeFailureAnswer = Effect.fn("agent.writeFailureAnswer")(function* (
  pageDir: string,
  responds: string,
  failure: FailureCode,
  options?: { readonly onlyIfUnclaimed?: boolean | undefined },
) {
  const thread = yield* Thread;
  const presence = yield* Presence;
  const delivery = yield* Delivery;
  const onlyIfUnclaimed = options?.onlyIfUnclaimed ?? true;

  return yield* thread.failAnswer(
    pageDir,
    responds,
    failure,
    FAILURE_ANSWERS[failure],
    {
      attempt: agentAttempt(responds),
      identity: { agent: WEBSITE_AGENT, session: WEBSITE_AGENT_SESSION },
      fence: onlyIfUnclaimed
        ? (txn) =>
            inputHolders(pageDir, txn).pipe(
              Effect.provideService(Presence, presence),
              Effect.provideService(Delivery, delivery),
              Effect.map((holders) => holders.get(responds) === null),
              Effect.orElseSucceed(() => false),
            )
        : undefined,
    },
  );
});

/**
 * Write `turn_failed` for every update `sessionId` took (plus `startedWith`)
 * that still owes an answer once its turn has ended.
 */
const failUnanswered = Effect.fn("agent.failUnanswered")(function* (
  pageDir: string,
  sessionId: string,
  startedWith: ReadonlyArray<OwedUpdateTarget>,
  record: (
    event: string,
    fields: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<void>,
) {
  const harnesses = yield* Harnesses;
  const delivery = yield* Delivery;
  const codexHarness: HarnessInstance = {
    name: "codex",
    session: sessionId,
    agent: WEBSITE_AGENT,
  };
  const transcriptPath = yield* harnesses.transcriptPath(codexHarness);
  yield* delivery
    .confirmEntered(codexHarness, {
      ...(transcriptPath !== undefined ? { transcript_path: transcriptPath } : {}),
    })
    .pipe(Effect.ignore);

  const holders = yield* withPageTransaction(pageDir, {}, (tx) =>
    inputHolders(pageDir, tx),
  );
  const named = new Set(startedWith.map((t) => t.responds));
  const targets: Array<OwedUpdateTarget> = [...startedWith];
  for (const [move, holder] of holders) {
    if (holder === sessionId && !named.has(move)) {
      targets.push({ page: pageDir, responds: move });
    }
  }

  let settled = 0;
  let outstanding = 0;
  let firstFault: unknown = undefined;

  for (const target of targets) {
    const res = yield* writeFailureAnswer(
      target.page,
      target.responds,
      CONTAINER_FAILURE,
      { onlyIfUnclaimed: false },
    ).pipe(Effect.result);
    if (res._tag === "Failure") {
      if (firstFault === undefined) firstFault = res.failure;
      outstanding += 1;
      continue;
    }
    if (res.success !== null) settled += 1;
  }

  if (settled > 0 || firstFault !== undefined) {
    yield* record("turn_failure_reported", { settled, outstanding });
  }
  if (firstFault !== undefined) {
    return yield* Effect.fail(firstFault);
  }
});

/** Admit a hosted dispatch against activated source and one page snapshot. */
const pendingAgentInputs = Effect.fn("agent.pendingAgentInputs")(function* (
  pageDir: string,
) {
  return yield* withActivatedPage(pageDir, (ctx) =>
    Effect.gen(function* () {
      if (ctx.activation.error !== null) {
        return yield* new RefusedError({ reason: ctx.activation.error });
      }
      return yield* inputHolders(pageDir, ctx.tx);
    }),
  );
});

/** Return the next unanswered move that no turn holds, reading only the log. */
const nextUnacceptedAgentEvent = Effect.fn("agent.nextUnacceptedAgentEvent")(
  function* (
    pageDir: string,
    excluding: ReadonlySet<string> = new Set(),
  ) {
    return yield* withPageTransaction(pageDir, {}, (tx) =>
      Effect.gen(function* () {
        const holders = yield* inputHolders(pageDir, tx);
        for (const [move, holder] of holders) {
          if (!excluding.has(move) && holder === null) return move;
        }
        return null;
      }),
    );
  },
);

/** Queue a restored move once so a move crashing every container retries at most once. */
const markRetry = Effect.fn("agent.markRetry")(function* (
  pageDir: string,
  move: string,
) {
  const delivery = yield* Delivery;
  yield* withPageTransaction(pageDir, {}, (tx) =>
    Effect.gen(function* () {
      const named = tx.events.filter((ev) => ev.id === move);
      const written = yield* delivery.recordPickup(tx, named, {
        phase: "queued",
        session: WEBSITE_AGENT_SESSION,
      });
      if (written === null) {
        return yield* new RefusedError({
          reason: "an earlier container already tried this update again",
        });
      }
    }),
  );
});

const restoreClaim = Effect.fnUntraced(function* (
  pageDir: string,
  previousClaim: PageClaim | null,
) {
  const claims = yield* Claims;
  if (previousClaim !== null) {
    yield* claims.publish(pageDir, previousClaim).pipe(Effect.ignore);
  } else {
    yield* claims.remove(pageDir).pipe(Effect.ignore);
  }
});

/** Claim `pageDir` under its serving lock and record the delivery payload to start with. */
export const prepareCodexDelivery = Effect.fn("agent.prepareCodexDelivery")(function* (
  pageDir: string,
  harness: HarnessInstance,
) {
  const leases = yield* Leases;
  const claims = yield* Claims;
  const delivery = yield* Delivery;
  const canonicalDir = yield* canonicalPath(pageDir);

  const previous = yield* claims.read(canonicalDir);
  const previousClaim = previous?.claim ?? null;
  let published = false;

  return yield* Effect.scoped(
    Effect.gen(function* () {
      yield* leases.acquireServing(canonicalDir);
      return yield* withPageTransaction(canonicalDir, {}, (tx) =>
        Effect.gen(function* () {
          const preparedClaim = yield* claims.prepare(
            harness,
            canonicalDir,
            canonicalDir,
          );
          yield* claims.publish(canonicalDir, preparedClaim);
          published = true;
          const batch = yield* delivery.deliverable(tx);
          if (batch.length === 0) {
            return yield* new RefusedError({
              reason: "the page has no Leaf input to deliver",
            });
          }
          const data = yield* delivery.batchData(canonicalDir, tx, batch);
          const payload = yield* delivery.recordDelivery([data]);
          return { payload, previousClaim } satisfies PreparedDelivery;
        }),
      );
    }),
  ).pipe(
    Effect.onError(() =>
      published ? restoreClaim(canonicalDir, previousClaim) : Effect.void,
    ),
  );
});

/** Send `turn/start` for a delivery and adopt its provider turn id via CAS. */
const startAppServerDelivery = Effect.fn("agent.startAppServerDelivery")(
  function* (
    send: (
      method: string,
      params: Readonly<Record<string, unknown>>,
    ) => Effect.Effect<Readonly<Record<string, unknown>>, unknown>,
    threadId: string,
    payload: DeliveryPayload,
  ) {
    const sessions = yield* Sessions;
    const expected = yield* sessions.readLifecycle(threadId);
    const started = yield* send(
      "turn/start",
      appServerTurnStartParams(threadId, payload),
    ).pipe(
      Effect.mapError(
        (err) =>
          new RefusedError({
            reason: `the Codex App Server turn was not acknowledged: ${errorDetailMessage(err)}`,
          }),
      ),
    );
    const turnObj = asRecord(started["turn"]);
    const turnId =
      turnObj !== undefined && typeof turnObj["id"] === "string" && turnObj["id"].length > 0
        ? turnObj["id"]
        : undefined;
    if (turnId === undefined) {
      return yield* new RefusedError({
        reason: "Codex App Server returned no turn id",
      });
    }
    const admitted = yield* sessions.startTurn(threadId, turnId, expected);
    if (admitted === null) {
      return yield* new RefusedError({
        reason: "a newer session epoch superseded the provider start",
      });
    }
    return { lifecycle: admitted, turnId };
  },
);

export interface AgentHarnessService {
  readonly attach: (
    pageDir: string,
    eventId: string,
  ) => Effect.Effect<string | null, unknown>;
  readonly takeUp: (
    pageDir: string,
    publish: Effect.Effect<void, unknown>,
  ) => Effect.Effect<void>;
  readonly failureAnswer: (
    pageDir: string,
    eventId: string,
    failure: FailureCode,
  ) => Effect.Effect<EventRecord | null, unknown>;
  readonly prewarm: Effect.Effect<void>;
  readonly close: Effect.Effect<void>;
}

/** Hosted agent harness service used by the website HTTP routes. */
export class WebsiteCodexHarness extends Context.Service<
  WebsiteCodexHarness,
  AgentHarnessService
>()("leaf/worker/server/WebsiteCodexHarness") {}

export type WebsiteHarnessRuntimeServices =
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | Leases
  | StateHome
  | RevisionCache
  | Harnesses
  | Sessions
  | Claims
  | Presence
  | Delivery
  | Thread
  | ThreadTitles
  | Inference
  | ChildProcessSpawner.ChildProcessSpawner;

export interface HostedServerProcess {
  readonly endpoint: string;
  readonly pid: number;
  readonly isRunning: Effect.Effect<boolean>;
}

export interface MakeWebsiteCodexHarnessOptions {
  readonly codexPath?: string | undefined;
  readonly logPath?: string | undefined;
  readonly siteRoot?: string | undefined;
  readonly streamSilence?: Duration.Input | undefined;
  readonly turnAbortWait?: Duration.Input | undefined;
  readonly spawnServer?: () => Effect.Effect<
    HostedServerProcess,
    unknown,
    Scope.Scope
  >;
  readonly warmLeafCli?: Effect.Effect<void, unknown>;
}

interface TokenUsage {
  modelRequests: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
}

/**
 * Construct a scoped `WebsiteCodexHarness`. Closing its `Scope` stops App
 * Server (dropping open subscriptions so followers write `turn_failed`), waits
 * for every active follower to finish accounting, and releases all leases.
 */
export const makeWebsiteCodexHarness = Effect.fn("agent.makeWebsiteCodexHarness")(
  function* (
    options: MakeWebsiteCodexHarnessOptions = {},
  ): Effect.fn.Return<
    AgentHarnessService & {
      readonly finishTurn: (
        pageDir: string,
        threadId: string,
        turnId: string,
        expected: SessionLifecycle | null,
      ) => Effect.Effect<void, unknown>;
      readonly awaitFollowers: Effect.Effect<void>;
      readonly awaitTitles: Effect.Effect<void>;
    },
    PlatformError.PlatformError,
    Scope.Scope | WebsiteHarnessRuntimeServices
  > {
    const scope = yield* Scope.Scope;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const leases = yield* Leases;
    const home = yield* StateHome;
    const claims = yield* Claims;
    const sessions = yield* Sessions;
    const presence = yield* Presence;
    const thread = yield* Thread;
    const threadTitles = yield* ThreadTitles;
    const inference = yield* Inference;
    const pathService = yield* Path.Path;
    const deps = yield* Effect.context<WebsiteHarnessRuntimeServices>();
    const provideAll = <A, E>(
      effect: Effect.Effect<A, E, WebsiteHarnessRuntimeServices>,
    ): Effect.Effect<A, E> => Effect.provideContext(effect, deps);

    const instructions = yield* loadCodexInstructions();
    const leafBin = yield* launcher();
    const silence = options.streamSilence ?? STREAM_SILENCE;
    const abortWaitMs = Duration.toMillis(
      Duration.fromInputUnsafe(options.turnAbortWait ?? TURN_ABORT_WAIT),
    );

    const harnessLock = yield* Semaphore.make(1);
    const closedRef = yield* Ref.make(false);
    const followingThreads = new Set<string>();
    const followers = yield* FiberSet.make<void, never>();
    const titleFibers = yield* FiberSet.make<void, never>();
    const prewarmFibers = yield* FiberSet.make<void, never>();

    let serverScope: Scope.Closeable | null = null;
    let activeServer: HostedServerProcess | null = null;
    let waitersScope: Scope.Closeable | null = null;
    const heldWaiters = new Set<string>();
    let nextRequestId = 0;

    const allocRequestId = (): number => {
      const id = nextRequestId;
      nextRequestId += 1;
      return id;
    };

    const sendRpc = (
      conn: WebSocketConnection,
      method: string,
      params: Readonly<Record<string, unknown>>,
      pending?: Array<JsonRpcMessage>,
    ) =>
      appServerRequest(conn, method, allocRequestId(), params, {
        ...(pending !== undefined ? { onNotification: (m) => pending.push(m) } : {}),
      });

    const ensureServer = (): Effect.Effect<HostedServerProcess, unknown> =>
      Effect.gen(function* () {
        if (yield* Ref.get(closedRef)) {
          return yield* new RefusedError({ reason: "the website harness is closed" });
        }
        if (activeServer !== null && (yield* activeServer.isRunning)) {
          return activeServer;
        }
        if (serverScope !== null) {
          yield* Scope.close(serverScope, Exit.void).pipe(Effect.ignore);
          serverScope = null;
          activeServer = null;
        }
        const startedMs = yield* Clock.currentTimeMillis;
        yield* logAgent("app_server_spawn_started");

        const nextScope = yield* Scope.make();
        const spawned = yield* Effect.gen(function* () {
          if (options.spawnServer !== undefined) {
            return yield* options.spawnServer().pipe(
              Effect.provideService(Scope.Scope, nextScope),
            );
          }
          const codexExecutable = options.codexPath ?? (yield* findExecutable("codex"));
          if (codexExecutable === undefined) {
            return yield* new RefusedError({
              reason: "cannot find the `codex` executable on PATH",
            });
          }
          const currentPath = (yield* readEnv("PATH")) ?? "";
          const leafDir = pathService.dirname(leafBin);
          const siteCwd =
            options.siteRoot ?? (yield* readEnv("LEAF_SITE_ROOT")) ?? "/app/site";
          const started = yield* provideAll(
            privateAppServer(codexExecutable, {
              env: {
                PATH: currentPath.length > 0 ? `${leafDir}:${currentPath}` : leafDir,
              },
              cwd: siteCwd,
              logPath: options.logPath,
            }).pipe(Effect.provideService(Scope.Scope, nextScope)),
          );
          return {
            endpoint: started.endpoint,
            pid: Number(started.handle.pid),
            isRunning: started.handle.isRunning.pipe(Effect.orElseSucceed(() => false)),
          } satisfies HostedServerProcess;
        }).pipe(
          Effect.onError(() => Scope.close(nextScope, Exit.void).pipe(Effect.ignore)),
        );

        serverScope = nextScope;
        activeServer = spawned;
        yield* logAgent("app_server_spawn_completed", {
          durationMs: yield* elapsedMs(startedMs),
        });
        return spawned;
      });

    const holdWaiter = (threadId: string): Effect.Effect<void, unknown> =>
      Effect.gen(function* () {
        if (heldWaiters.has(threadId)) return;
        if (waitersScope === null) {
          waitersScope = yield* Scope.make();
        }
        const leasePath = home.sessionLeasePath(threadId, "wait");
        const acquired = yield* leases
          .takeLease(leasePath)
          .pipe(Effect.provideService(Scope.Scope, waitersScope));
        if (Option.isNone(acquired)) {
          return yield* new RefusedError({
            reason: "another Leaf waiter already owns this Codex task",
          });
        }
        heldWaiters.add(threadId);
      });

    const interruptTurn = (
      endpoint: string,
      threadId: string,
      turnId: string,
      fields: Readonly<Record<string, unknown>>,
    ): Effect.Effect<void> =>
      Effect.scoped(
        Effect.gen(function* () {
          const conn = yield* connectAppServer(endpoint);
          yield* appServerHandshake(conn, allocRequestId(), "leaf-website", "Leaf website");
          yield* sendRpc(conn, "turn/interrupt", { threadId, turnId });
          yield* logAgent("turn_interrupted", {
            turnId: turnId.length > 0 ? turnId : null,
            ...fields,
          });
        }),
      ).pipe(
        Effect.catch((error) =>
          logAgent("turn_interrupt_failed", {
            turnId: turnId.length > 0 ? turnId : null,
            ...fields,
            ...faultFields(error),
          }),
        ),
      );

    const finishTurn = (
      pageDir: string,
      threadId: string,
      turnId: string,
      expected: SessionLifecycle | null,
    ): Effect.Effect<void, unknown> =>
      provideAll(
        Effect.gen(function* () {
          const activationError = yield* withActivatedPage(pageDir, (ctx) =>
            Effect.gen(function* () {
              if (expected !== null) {
                const resolved = yield* claims.holder(pageDir);
                if (
                  resolved !== null &&
                  resolved.claim.id === threadId &&
                  resolved.session !== null &&
                  resolved.session.generation === expected.generation &&
                  isTurnOpen(resolved.session, turnId)
                ) {
                  const closed = yield* sessions.closeTurn(threadId, {
                    turnId,
                    expected,
                  });
                  if (closed) {
                    yield* ctx.tx.appendAdmitted(
                      { kind: "handover", author: "agent" },
                      { voice: { agent: resolved.claim.agent, session: threadId } },
                    );
                  }
                }
              }
              return ctx.activation.error;
            }),
          );
          if (activationError !== null) {
            return yield* new RefusedError({ reason: activationError });
          }
        }),
      );

    const recordTurn = (
      pageDir: string,
      eventFields: Readonly<Record<string, unknown>>,
      turnId: string,
      event: string,
      fields: Readonly<Record<string, unknown>> = {},
    ): Effect.Effect<void> =>
      Effect.gen(function* () {
        yield* provideAll(
          appendObservations(pageDir, [
            {
              source: "server",
              type: event,
              ...eventFields,
              turnId,
              ...fields,
            },
          ]),
        ).pipe(Effect.ignore);
        yield* logAgent(event, { ...eventFields, turnId, ...fields });
      });

    const sayProgress = (
      pageDir: string,
      sessionId: string,
      line: string,
    ): Effect.Effect<void> =>
      Effect.gen(function* () {
        const answers = yield* provideAll(
          withPageTransaction(pageDir, {}, (tx) =>
            presence
              .readWork(pageDir, tx.events)
              .pipe(Effect.map((r) => r.work.answers)),
          ),
        ).pipe(Effect.orElseSucceed(() => [] as const));
        for (const item of answers) {
          const ref = item.answer.ref;
          if (ref === undefined || item.delivery_session !== sessionId) continue;
          yield* thread
            .postAnswer(ref, {
              text: line,
              ephemeral: true,
              identity: { agent: WEBSITE_AGENT, session: sessionId },
            })
            .pipe(Effect.ignore);
        }
      });

    const currentTurnEpoch = (
      sessionId: string,
      generation: string,
      turnId: string,
    ): Effect.Effect<SessionLifecycle | null> =>
      sessions.readLifecycle(sessionId).pipe(
        Effect.map((current) =>
          isSessionLive(current) &&
          current.generation === generation &&
          isTurnOpen(current, turnId)
            ? current
            : null,
        ),
        Effect.orElseSucceed(() => null),
      );

    const runHostedTurnBody = (params: {
      readonly endpoint: string;
      readonly conn: WebSocketConnection;
      readonly pageDir: string;
      readonly threadId: string;
      readonly delivery: DeliveryPayload;
      readonly eventIds: ReadonlyArray<string>;
      readonly turnId: string;
      readonly generation: string;
      readonly buffered: ReadonlyArray<JsonRpcMessage>;
      readonly closeConnection: Effect.Effect<void>;
    }): Effect.Effect<void, unknown> =>
      Effect.gen(function* () {
        const {
          endpoint,
          conn,
          pageDir,
          threadId,
          delivery,
          eventIds,
          turnId,
          generation,
          buffered,
          closeConnection,
        } = params;
        const fields = agentEventFields(eventIds);
        const startedMs = yield* Clock.currentTimeMillis;
        let firstNotification = false;
        let crowded = false;
        let announced = false;
        const itemStartedAt = new Map<string, number>();
        const tokens: TokenUsage = {
          modelRequests: 0,
          inputTokens: 0,
          cachedInputTokens: 0,
          outputTokens: 0,
        };
        let fault: { readonly error: string; readonly detail?: string } | undefined;

        const record = (event: string, extra?: Readonly<Record<string, unknown>>) =>
          recordTurn(pageDir, fields, turnId, event, extra);

        const observe = (message: JsonRpcMessage): Effect.Effect<void> =>
          Effect.gen(function* () {
            const method = message["method"];
            const msgParams = asRecord(message["params"]) ?? {};
            if (!firstNotification) {
              firstNotification = true;
              yield* record("turn_first_notification", {
                durationMs: yield* elapsedMs(startedMs),
              });
            }
            if (method === "error") {
              if (
                msgParams["willRetry"] === true &&
                isCodexRateLimited(msgParams["error"]) &&
                !crowded
              ) {
                crowded = true;
                yield* sayProgress(pageDir, threadId, CROWDED);
              }
            } else if (method === "thread/tokenUsage/updated") {
              const last = asRecord(asRecord(msgParams["tokenUsage"])?.["last"]);
              if (last !== undefined) {
                tokens.modelRequests += 1;
                if (typeof last["inputTokens"] === "number") {
                  tokens.inputTokens += last["inputTokens"];
                }
                if (typeof last["cachedInputTokens"] === "number") {
                  tokens.cachedInputTokens += last["cachedInputTokens"];
                }
                if (typeof last["outputTokens"] === "number") {
                  tokens.outputTokens += last["outputTokens"];
                }
              }
            } else if (
              method === "hook/completed" &&
              (msgParams["turnId"] === undefined ||
                msgParams["turnId"] === null ||
                msgParams["turnId"] === turnId)
            ) {
              const run = asRecord(msgParams["run"]);
              if (run !== undefined) {
                yield* record("turn_hook_completed", {
                  hookEvent: run["eventName"],
                  status: run["status"],
                  ...(run["durationMs"] !== undefined && run["durationMs"] !== null
                    ? { durationMs: run["durationMs"] }
                    : {}),
                });
              }
            } else if (
              (method === "item/started" || method === "item/completed") &&
              (msgParams["turnId"] === undefined ||
                msgParams["turnId"] === null ||
                msgParams["turnId"] === turnId)
            ) {
              const item = asRecord(msgParams["item"]);
              if (item === undefined) return;
              const itemId = typeof item["id"] === "string" ? item["id"] : "";
              if (method === "item/started") {
                const at =
                  typeof msgParams["startedAtMs"] === "number"
                    ? msgParams["startedAtMs"]
                    : 0;
                itemStartedAt.set(itemId, at);
                yield* record("turn_item_started", {
                  itemId,
                  itemType: item["type"],
                  itemAtMs: at,
                });
                return;
              }
              const at =
                typeof msgParams["completedAtMs"] === "number"
                  ? msgParams["completedAtMs"]
                  : 0;
              const itemStart = itemStartedAt.get(itemId);
              itemStartedAt.delete(itemId);
              yield* record("turn_item_completed", {
                itemId,
                itemType: item["type"],
                itemAtMs: at,
                ...(itemStart !== undefined ? { durationMs: at - itemStart } : {}),
                ...(item["status"] ? { status: item["status"] } : {}),
                ...(item["exitCode"] !== undefined && item["exitCode"] !== null
                  ? { exitCode: item["exitCode"] }
                  : {}),
              });
              if (
                item["type"] === "agentMessage" &&
                item["phase"] === "commentary" &&
                typeof item["text"] === "string" &&
                !announced
              ) {
                announced = true;
                crowded = false;
                yield* sayProgress(pageDir, threadId, collapse(item["text"]));
              }
            }
          });

        const streamOutcome = yield* Effect.gen(function* () {
          yield* record("turn_following_started");
          const epoch = yield* currentTurnEpoch(threadId, generation, turnId);
          if (!isTurnOpen(epoch)) {
            return yield* new RefusedError({
              reason: "the hosted turn no longer owns its session epoch",
            });
          }
          const taken = yield* provideAll(recordTaken(delivery, threadId, turnId));
          if (taken.length === 0) {
            return yield* new RefusedError({
              reason: "the App Server delivery no longer owns its page",
            });
          }
          yield* record("turn_delivery_bound", { deliveryId: delivery.id });
          return yield* followTurn(conn, threadId, {
            turnId,
            buffered,
            silence,
            onNotification: observe,
          });
        }).pipe(Effect.ensuring(closeConnection), Effect.result);

        let terminal: Readonly<Record<string, unknown>>;
        if (streamOutcome._tag === "Success") {
          terminal = streamOutcome.success;
        } else {
          yield* interruptTurn(endpoint, threadId, turnId, fields);
          fault = faultFields(streamOutcome.failure);
          const name = errorClassName(streamOutcome.failure);
          const detailMsg = errorDetailMessage(streamOutcome.failure);
          const summary = detailMsg.length > 0 ? `${name}: ${detailMsg}` : name;
          terminal = {
            id: turnId,
            status: "failed",
            error: { message: `App Server turn stream failed: ${summary}` },
          };
        }

        yield* record(HOSTED_TURN_RECORDS.terminal, {
          durationMs: yield* elapsedMs(startedMs),
          status: terminal["status"] ?? null,
          ...tokens,
          ...(fault ?? terminalFault(terminal)),
        });

        yield* harnessLock.withPermit(
          Effect.gen(function* () {
            const expected = yield* currentTurnEpoch(threadId, generation, turnId);
            const finishRes = yield* finishTurn(
              pageDir,
              threadId,
              turnId,
              expected,
            ).pipe(Effect.result);
            const failRes = yield* provideAll(
              failUnanswered(
                pageDir,
                threadId,
                deliveryOwedUpdates(delivery),
                (ev, extra) =>
                  record(ev, { deliveryId: delivery.id, ...extra }),
              ),
            ).pipe(Effect.result);
            if (finishRes._tag === "Failure") {
              return yield* Effect.fail(finishRes.failure);
            }
            if (failRes._tag === "Failure") {
              return yield* Effect.fail(failRes.failure);
            }
          }),
        );
      });

    const endUnfollowedTurn = (
      conn: WebSocketConnection,
      threadId: string,
      pending: Array<JsonRpcMessage>,
      eventId: string,
    ): Effect.Effect<void, unknown> =>
      Effect.gen(function* () {
        const startedMs = yield* Clock.currentTimeMillis;
        yield* logAgent("turn_abandoned_interrupt_started", { eventId });
        yield* sendRpc(conn, "turn/interrupt", { threadId, turnId: "" }, pending);
        const deadlineMs = (yield* Clock.currentTimeMillis) + abortWaitMs;
        const turn = yield* followTurn(conn, threadId, {
          buffered: pending,
          deadlineMs,
        }).pipe(
          Effect.catchTags({
            AppServerTimeoutError: () =>
              Effect.fail(
                new RefusedError({
                  reason: "the running Codex App Server turn did not stop",
                }),
              ),
            WebSocketTimeoutError: () =>
              Effect.fail(
                new RefusedError({
                  reason: "the running Codex App Server turn did not stop",
                }),
              ),
          }),
        );
        pending.length = 0;
        yield* logAgent("turn_abandoned_interrupt_completed", {
          eventId,
          turnId: turn["id"],
          durationMs: yield* elapsedMs(startedMs),
        });
      });

    const startTurnOnConnection = (
      endpoint: string,
      conn: WebSocketConnection,
      pageDir: string,
      threadId: string,
      pid: number,
      pending: Array<JsonRpcMessage>,
    ) =>
      Effect.gen(function* () {
        const startedMs = yield* Clock.currentTimeMillis;
        yield* holdWaiter(threadId);
        const prepared = yield* provideAll(
          prepareCodexDelivery(pageDir, websiteHarness(threadId, pid)),
        );
        const preparedEvents = prepared.payload.batches.flatMap((b) =>
          b.events
            .map((ev) => ev["id"])
            .filter((id): id is string => typeof id === "string"),
        );
        const eventFields = agentEventFields(preparedEvents);
        yield* logAgent("turn_start_started", eventFields);

        const admitted = yield* provideAll(
          startAppServerDelivery(
            (method, params) => sendRpc(conn, method, params, pending),
            threadId,
            prepared.payload,
          ),
        ).pipe(
          Effect.onError(() =>
            Effect.gen(function* () {
              yield* interruptTurn(endpoint, threadId, "", eventFields);
              yield* provideAll(restoreClaim(pageDir, prepared.previousClaim));
            }),
          ),
          Effect.mapError(
            (err) =>
              new RefusedError({
                reason: `Codex App Server did not start a turn: ${errorDetailMessage(err)}`,
              }),
          ),
        );

        yield* logAgent("turn_start_acknowledged", {
          ...eventFields,
          turnId: admitted.turnId,
          durationMs: yield* elapsedMs(startedMs),
        });
        return {
          delivery: prepared.payload,
          eventIds: preparedEvents,
          turnId: admitted.turnId,
          generation: admitted.lifecycle.generation,
          buffered: [...pending],
        };
      });

    const launchFollower = (params: {
      readonly mode: "start" | "resume";
      readonly pageDir: string;
      readonly resumeThreadId?: string | undefined;
      readonly server: HostedServerProcess;
      readonly eventId: string;
    }): Effect.Effect<
      | { readonly ok: true; readonly threadId: string }
      | { readonly ok: false; readonly notResumed: true },
      unknown
    > =>
      Effect.gen(function* () {
        const startedMs = yield* Clock.currentTimeMillis;
        const handoff = yield* Deferred.make<
          | { readonly ok: true; readonly threadId: string }
          | { readonly ok: false; readonly notResumed: true },
          unknown
        >();

        const fiberBody: Effect.Effect<void> = Effect.gen(function* () {
          const connScope = yield* Scope.make();
          const closeConn = Scope.close(connScope, Exit.void).pipe(Effect.ignore);

          const setup = yield* Effect.gen(function* () {
            const conn = yield* connectAppServer(params.server.endpoint).pipe(
              Effect.provideService(Scope.Scope, connScope),
            );
            const pending: Array<JsonRpcMessage> = [];
            yield* appServerHandshake(
              conn,
              allocRequestId(),
              "leaf-website",
              "Leaf website",
              { onNotification: (m) => pending.push(m) },
            );

            let threadId: string;
            if (params.mode === "start") {
              const result = yield* sendRpc(
                conn,
                "thread/start",
                {
                  model: HOSTED_MODEL,
                  cwd: params.pageDir,
                  approvalPolicy: "never",
                  sandbox: "danger-full-access",
                  baseInstructions: instructions,
                  config: { ...THREAD_CONFIG, model_reasoning_effort: "low" },
                },
                pending,
              );
              const threadObj = asRecord(result["thread"]);
              if (threadObj === undefined || typeof threadObj["id"] !== "string") {
                return yield* new RefusedError({
                  reason: "Codex App Server thread/start returned no thread id",
                });
              }
              threadId = threadObj["id"];
            } else {
              threadId = params.resumeThreadId!;
              const resumeRes = yield* sendRpc(
                conn,
                "thread/resume",
                {
                  threadId,
                  cwd: params.pageDir,
                  excludeTurns: true,
                  config: THREAD_CONFIG,
                },
                pending,
              ).pipe(Effect.result);
              if (resumeRes._tag === "Failure") {
                return { notResumed: true as const };
              }
              const statusObj = asRecord(asRecord(resumeRes.success["thread"])?.["status"]);
              if (statusObj?.["type"] === "active") {
                yield* endUnfollowedTurn(conn, threadId, pending, params.eventId);
              }
              yield* sessions.closeTurn(threadId).pipe(Effect.ignore);
              yield* provideAll(
                failUnanswered(pageDir, threadId, [], (ev, extra) =>
                  logAgent(ev, { eventId: params.eventId, ...extra }),
                ),
              );
            }

            const started = yield* startTurnOnConnection(
              params.server.endpoint,
              conn,
              params.pageDir,
              threadId,
              params.server.pid,
              pending,
            );
            return { notResumed: false as const, conn, threadId, started };
          }).pipe(Effect.result);

          if (setup._tag === "Failure") {
            yield* closeConn;
            yield* Deferred.fail(handoff, setup.failure).pipe(Effect.ignore);
            return;
          }
          if (setup.success.notResumed) {
            yield* closeConn;
            yield* Deferred.succeed(handoff, {
              ok: false,
              notResumed: true,
            }).pipe(Effect.ignore);
            return;
          }

          const { conn, threadId, started } = setup.success;
          followingThreads.add(threadId);
          yield* Deferred.succeed(handoff, { ok: true, threadId }).pipe(Effect.ignore);

          let completed = false;
          const eventFields = agentEventFields(started.eventIds);
          yield* Effect.gen(function* () {
            yield* runHostedTurnBody({
              endpoint: params.server.endpoint,
              conn,
              pageDir: params.pageDir,
              threadId,
              delivery: started.delivery,
              eventIds: started.eventIds,
              turnId: started.turnId,
              generation: started.generation,
              buffered: started.buffered,
              closeConnection: closeConn,
            }).pipe(
              Effect.ensuring(
                Effect.gen(function* () {
                  yield* harnessLock.withPermit(
                    Effect.sync(() => {
                      followingThreads.delete(threadId);
                    }),
                  );
                  yield* continuePage(
                    params.pageDir,
                    new Set(started.eventIds),
                    new Set(),
                    Effect.void,
                  );
                }),
              ),
            );
            completed = true;
          }).pipe(
            Effect.ignore,
            Effect.ensuring(
              Effect.suspend(() =>
                recordTurn(
                  params.pageDir,
                  eventFields,
                  started.turnId,
                  HOSTED_TURN_RECORDS.following,
                  { completed },
                ),
              ),
            ),
          );
        });

        const pageDir = params.pageDir;
        yield* FiberSet.run(followers, fiberBody);
        const outcome = yield* Deferred.await(handoff);
        if (outcome.ok) {
          yield* logAgent(
            params.mode === "start"
              ? "thread_start_completed"
              : "thread_resume_completed",
            {
              eventId: params.eventId,
              durationMs: yield* elapsedMs(startedMs),
            },
          );
        }
        return outcome;
      });

    const continuePage = (
      pageDir: string,
      initialExcluding: ReadonlySet<string>,
      restored: ReadonlySet<string>,
      publish: Effect.Effect<void, unknown>,
    ): Effect.Effect<void> =>
      Effect.gen(function* () {
        const excluding = new Set(initialExcluding);
        while (!(yield* Ref.get(closedRef))) {
          const continuation = yield* harnessLock
            .withPermit(provideAll(nextUnacceptedAgentEvent(pageDir, excluding)))
            .pipe(Effect.orElseSucceed(() => null));
          if (continuation === null) return;

          const res = yield* Effect.gen(function* () {
            if (restored.has(continuation)) {
              yield* provideAll(markRetry(pageDir, continuation));
              yield* publish;
            }
            return yield* attach(pageDir, continuation);
          }).pipe(Effect.result);

          if (res._tag === "Success") {
            if (res.success !== null) return;
          } else {
            const accepted = yield* failureAnswer(
              pageDir,
              continuation,
              "startup_failed",
            ).pipe(Effect.orElseSucceed(() => null));
            yield* logAgent("container_continuation_failure_answered", {
              eventId: continuation,
              settled: accepted !== null,
            });
          }
          excluding.add(continuation);
        }
      });

    const nameThreadBackground = (
      endpoint: string,
      pageDir: string,
      eventId: string,
      sessionId: string,
    ): Effect.Effect<void> => {
      const generate = (request: string, targetPageDir: string) =>
        inference
          .inferOnAppServer(endpoint, {
            input: request,
            pageDir: targetPageDir,
            schema: TITLE_OUTPUT_SCHEMA,
            instructions: TITLE_INSTRUCTIONS,
          })
          .pipe(
            Effect.map((res) => {
              const val = asRecord(res.value) ?? {};
              return {
                title: typeof val["title"] === "string" ? val["title"] : "",
                model: res.model,
                durationMs: res.durationMs,
                inputTokens: res.usage.inputTokens,
                outputTokens: res.usage.outputTokens,
              };
            }),
          );
      return FiberSet.run(
        titleFibers,
        threadTitles
          .runTitleTask(generate, pageDir, eventId, sessionId, (event, fields) =>
            logAgent(event, { eventId, ...fields }),
          )
          .pipe(Effect.ignore),
      ).pipe(Effect.asVoid);
    };

    const attach: AgentHarnessService["attach"] = Effect.fn("WebsiteCodexHarness.attach")(
      function* (pageDir, eventId) {
        const startedMs = yield* Clock.currentTimeMillis;
        yield* logAgent("container_start_received", { eventId });

        const outcome = yield* harnessLock
          .withPermit(
            Effect.gen(function* () {
              let inputs = yield* provideAll(pendingAgentInputs(pageDir));
              let threadId = inputs.get(eventId) ?? null;

              if (inputs.has(eventId) && threadId === null) {
                const serverStartedMs = yield* Clock.currentTimeMillis;
                const server = yield* ensureServer();
                yield* logAgent("app_server_available", {
                  eventId,
                  durationMs: yield* elapsedMs(serverStartedMs),
                });

                const existingClaim = yield* claims.holder(pageDir);
                threadId =
                  existingClaim !== null && existingClaim.claim.harness === "embedded"
                    ? existingClaim.claim.id
                    : null;

                if (threadId === null || !followingThreads.has(threadId)) {
                  inputs = yield* provideAll(pendingAgentInputs(pageDir));
                  if (inputs.has(eventId) && inputs.get(eventId) === null) {
                    let startedThread: string | null = null;
                    if (threadId !== null) {
                      const resumed = yield* launchFollower({
                        mode: "resume",
                        pageDir,
                        resumeThreadId: threadId,
                        server,
                        eventId,
                      });
                      if (resumed.ok) startedThread = resumed.threadId;
                    }
                    if (startedThread === null) {
                      const started = yield* launchFollower({
                        mode: "start",
                        pageDir,
                        server,
                        eventId,
                      });
                      if (started.ok) startedThread = started.threadId;
                    }
                    threadId = startedThread;
                    if (threadId === null || !followingThreads.has(threadId)) {
                      inputs = yield* provideAll(pendingAgentInputs(pageDir));
                    }
                  }
                }
              }

              const attached =
                threadId !== null && followingThreads.has(threadId)
                  ? threadId
                  : (inputs.get(eventId) ?? null);
              return { attached, endpoint: activeServer?.endpoint ?? "" };
            }),
          )
          .pipe(Effect.result);

        if (outcome._tag === "Failure") {
          yield* logAgent("container_start_failed", {
            eventId,
            durationMs: yield* elapsedMs(startedMs),
            ...faultFields(outcome.failure),
          });
          return yield* Effect.fail(outcome.failure);
        }

        yield* logAgent("container_start_completed", {
          eventId,
          durationMs: yield* elapsedMs(startedMs),
        });

        const { attached, endpoint } = outcome.success;
        if (attached !== null && endpoint.length > 0) {
          yield* nameThreadBackground(endpoint, pageDir, eventId, attached);
        }
        return attached;
      },
    );

    const failureAnswer: AgentHarnessService["failureAnswer"] = Effect.fn(
      "WebsiteCodexHarness.failureAnswer",
    )(function* (pageDir, eventId, failure) {
      return yield* harnessLock.withPermit(
        provideAll(writeFailureAnswer(pageDir, eventId, failure)),
      );
    });

    const takeUp: AgentHarnessService["takeUp"] = Effect.fn(
      "WebsiteCodexHarness.takeUp",
    )(function* (pageDir, publish) {
      const restored = yield* provideAll(
        withPageTransaction(pageDir, {}, (tx) => inputHolders(pageDir, tx)),
      ).pipe(
        Effect.map((holders) => {
          const owed = new Set<string>();
          for (const [move, holder] of holders) {
            if (holder === null) owed.add(move);
          }
          return owed as ReadonlySet<string>;
        }),
        Effect.orElseSucceed(() => new Set<string>()),
      );
      if (restored.size > 0) {
        yield* FiberSet.run(
          followers,
          continuePage(pageDir, new Set(), restored, publish),
        );
      }
    });

    const warmLeafCli: Effect.Effect<void> = Effect.gen(function* () {
      const startedMs = yield* Clock.currentTimeMillis;
      yield* logAgent("leaf_cli_prewarm_started");
      const res = yield* (
        options.warmLeafCli ??
        Effect.scoped(
          Effect.gen(function* () {
            const handle = yield* spawner.spawn(
              ChildProcess.make(leafBin, ["--version"], {
                stdin: "ignore",
                stdout: "ignore",
                stderr: "ignore",
              }),
            );
            const code = Number(yield* handle.exitCode);
            if (code !== 0) {
              return yield* new RefusedError({
                reason: `leaf --version exited with status ${code}`,
              });
            }
          }),
        ).pipe(
          Effect.timeoutOrElse({
            duration: Duration.seconds(20),
            orElse: () =>
              Effect.fail(new RefusedError({ reason: "leaf --version timed out" })),
          }),
        )
      ).pipe(Effect.result);

      if (res._tag === "Failure") {
        yield* logAgent("leaf_cli_prewarm_failed", {
          durationMs: yield* elapsedMs(startedMs),
          ...faultFields(res.failure),
        });
        return;
      }
      yield* logAgent("leaf_cli_prewarm_completed", {
        durationMs: yield* elapsedMs(startedMs),
      });
    });

    const prewarm: Effect.Effect<void> = FiberSet.run(
      prewarmFibers,
      Effect.gen(function* () {
        const startedMs = yield* Clock.currentTimeMillis;
        yield* logAgent("app_server_prewarm_started");
        yield* FiberSet.run(prewarmFibers, warmLeafCli);
        const res = yield* harnessLock.withPermit(ensureServer()).pipe(Effect.result);
        if (res._tag === "Failure") {
          yield* logAgent("app_server_prewarm_failed", {
            durationMs: yield* elapsedMs(startedMs),
            ...faultFields(res.failure),
          });
          return;
        }
        yield* logAgent("app_server_prewarm_completed", {
          durationMs: yield* elapsedMs(startedMs),
        });
      }),
    ).pipe(Effect.asVoid);

    const close: Effect.Effect<void> = Effect.gen(function* () {
      yield* Ref.set(closedRef, true);
      yield* harnessLock.withPermit(
        Effect.gen(function* () {
          if (waitersScope !== null) {
            yield* Scope.close(waitersScope, Exit.void).pipe(Effect.ignore);
            waitersScope = null;
          }
          heldWaiters.clear();
          activeServer = null;
        }),
      );
      if (serverScope !== null) {
        const closingServer = serverScope;
        serverScope = null;
        yield* Scope.close(closingServer, Exit.void).pipe(Effect.ignore);
      }
      yield* FiberSet.awaitEmpty(followers);
    });

    // Register `close` AFTER FiberSets so LIFO teardown stops App Server and
    // lets active turn followers finish writing `turn_failed` before exit.
    yield* Scope.addFinalizer(scope, close);

    return {
      attach,
      takeUp,
      failureAnswer,
      prewarm,
      close,
      finishTurn,
      awaitFollowers: FiberSet.awaitEmpty(followers),
      awaitTitles: FiberSet.awaitEmpty(titleFibers),
    };
  },
);
