/**
 * Hosted Codex App Server harness and turn follower for `leaf.page`.
 *
 * Uses `Semaphore.make(1)` for serialized dispatch/commit accounting, an
 * `RcRef` (`idleTimeToLive: Duration.infinity`) + monotonic `Deferred` close
 * latch for race-free App Server lifecycle, a dedicated per-turn `Scope` owned
 * by setup on failure and by the follower fiber after `turn/start`, and
 * `Sessions.closeTurn` CAS for epoch-safe close.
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
  RcRef,
  Schema,
  Scope,
  Semaphore,
} from "effect";
import type { ChildProcessSpawner } from "effect/process";
import {
  type AppServerRequestRejectedError,
  type AppServerTimeoutError,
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
  type DeliveryWriteError,
  inlineContext,
} from "../../server/agents/delivery";
import { Harnesses, type HarnessInstance } from "../../server/agents/harnesses/index";
import { Inference } from "../../server/agents/inference/index";
import { CODEX_MODEL, isCodexRateLimited } from "../../server/agents/inference/types";
import { Presence } from "../../server/agents/presence";
import type { PageClaim, SessionLifecycle } from "../../server/agents/schemas";
import {
  Sessions,
  isSessionLive,
  isTurnClosed,
  isTurnOpen,
} from "../../server/agents/sessions";
import { Thread } from "../../server/agents/thread";
import {
  TITLE_INSTRUCTIONS,
  TITLE_OUTPUT_SCHEMA,
  ThreadTitles,
} from "../../server/agents/thread-titles";
import { FileLock, type FileLockError } from "../../server/platform/file-lock";
import { Leases, type ServerChangingError } from "../../server/platform/leases";
import { RefusedError } from "../../server/platform/refusals";
import { elapsedMs, findExecutable, readEnv } from "../../server/platform/util";
import type {
  WebSocketConnection,
  WebSocketError,
  WebSocketTimeoutError,
} from "../../server/platform/websocket";
import { activateSource, withActivatedPage } from "../../server/records/activation";
import type { EventRecord } from "../../server/records/events";
import { appendObservations } from "../../server/records/observations";
import { requests } from "../../server/records/tasks-workflows";
import {
  type PageTransactionHandle,
  withPageTransaction,
} from "../../server/records/transaction";
import { collapse } from "../../server/source/passages";
import type { RevisionCache } from "../../server/source/revisions";
import { canonicalPath, launcher } from "../../server/storage/files";
import { StateHome } from "../../server/storage/state-home";
import { answerWordless } from "./answer-choice.ts";
import {
  WEBSITE_AGENT,
  WEBSITE_AGENT_SESSION,
  agentEventFields,
  errorClassName,
  errorDetailMessage,
  faultFields,
  logAgent,
  terminalFault,
} from "./manifest";

/** Canonical hosted model shared with Codex inference. */
export const HOSTED_MODEL = CODEX_MODEL;
export const THREAD_CONFIG = { bypass_hook_trust: true } as const;
const STREAM_SILENCE = Duration.seconds(120);
const TURN_ABORT_WAIT = Duration.seconds(20);

export const FAILURE_ANSWERS = {
  startup_failed: "The agent could not be started. Send it again to retry.",
  rate_limited:
    "This public demo is busy right now. Wait a minute, then send it again.",
  turn_failed: "The agent's turn ended without an answer. Send it again to retry.",
} as const;

export type FailureCode = keyof typeof FAILURE_ANSWERS;

const CONTAINER_FAILURE: FailureCode = "turn_failed";
export const CROWDED = "The demo is busy, so your answer will take longer.";

export const HOSTED_TURN_RECORDS = {
  terminal: "turn_stream_completed",
  following: "turn_following_ended",
} as const;

const asRecord = (value: unknown): Readonly<Record<string, unknown>> | undefined =>
  Predicate.isObject(value) && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;

const timedLog = <A, E, R>(
  event: string,
  fields: Readonly<Record<string, unknown>>,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.gen(function* () {
    const startedMs = yield* Clock.currentTimeMillis;
    const value = yield* effect;
    yield* logAgent(event, { ...fields, durationMs: yield* elapsedMs(startedMs) });
    return value;
  });

export const websiteHarness = (threadId: string, pid: number): HarnessInstance => ({
  name: "embedded",
  session: threadId,
  agent: WEBSITE_AGENT,
  appServerPid: pid,
});

const loadCodexInstructions = Effect.fn("agent.loadCodexInstructions")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const instructionsPath = pathService.resolve(
    import.meta.dirname,
    "..",
    "hosted-agent.md",
  );
  return (yield* fs.readFileString(instructionsPath)).trim();
});

interface OwedUpdateTarget {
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

const inputHolders = Effect.fn("agent.inputHolders")(function* (
  pageDir: string,
  tx: PageTransactionHandle,
) {
  const presence = yield* Presence;
  const delivery = yield* Delivery;
  const reading = yield* presence.readWork(pageDir, tx.events);
  const waiting = new Set(
    (yield* delivery.deliverable(tx, { reading })).map((ev) => ev.id),
  );
  const holders = new Map<string, string | null>();
  for (const item of reading.work.answers) {
    holders.set(item.input, waiting.has(item.input) ? null : item.delivery_session);
  }
  for (const { id, seq } of requests(reading.work.durable)) {
    if (waiting.has(id) && seq > tx.cursor && !holders.has(id)) holders.set(id, null);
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
      attempt: `website-agent-${responds}`,
      identity: { agent: WEBSITE_AGENT, session: WEBSITE_AGENT_SESSION },
      fence: onlyIfUnclaimed
        ? (txn) =>
            inputHolders(pageDir, txn).pipe(
              Effect.provideService(Presence, presence),
              Effect.provideService(Delivery, delivery),
              Effect.map((holders) => holders.get(responds) === null),
            )
        : undefined,
    },
  );
});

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

  const [written, failures] = yield* Effect.partition(targets, (target) =>
    writeFailureAnswer(target.page, target.responds, CONTAINER_FAILURE, {
      onlyIfUnclaimed: false,
    }),
  );
  const settled = written.filter((ev) => ev !== null).length;
  if (settled > 0 || failures.length > 0) {
    yield* record("turn_failure_reported", { settled, outstanding: failures.length });
  }
  const firstFailure = failures[0];
  if (firstFailure !== undefined) {
    return yield* firstFailure;
  }
});

/** Have each press among `inputs` that is over end with words on the page. */
const answerPresses = Effect.fn("agent.answerPresses")(function* (
  pageDir: string,
  inputs: ReadonlySet<string>,
  record: (
    event: string,
    fields: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<void>,
) {
  const page = (yield* Path.Path).basename(pageDir);
  for (const control of yield* answerWordless(pageDir, inputs)) {
    yield* record("press_answered_by_site", { page, control });
  }
  yield* activateSource(pageDir);
});

/** Every input from the first of `eventIds` on that no later turn is to take. */
const inputsTaken = Effect.fn("agent.inputsTaken")(function* (
  pageDir: string,
  eventIds: ReadonlyArray<string>,
) {
  return yield* withPageTransaction(pageDir, {}, (tx) =>
    Effect.gen(function* () {
      const holders = yield* inputHolders(pageDir, tx);
      const first = tx.events.findIndex(({ id }) => eventIds.includes(id));
      const taken = tx.events.slice(first).map(({ id }) => id);
      return new Set(taken.filter((id) => holders.get(id) !== null));
    }),
  );
});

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

const nextUnacceptedAgentEvent = Effect.fn("agent.nextUnacceptedAgentEvent")(function* (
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
});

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
  yield* (
    previousClaim !== null
      ? claims.publish(pageDir, previousClaim)
      : claims.remove(pageDir)
  ).pipe(Effect.ignore);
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
  const previousClaim = (yield* claims.read(canonicalDir))?.claim ?? null;
  let published = false;

  return yield* Effect.scoped(
    Effect.gen(function* () {
      yield* leases.acquireServing(canonicalDir);
      return yield* withPageTransaction(canonicalDir, {}, (tx) =>
        Effect.gen(function* () {
          yield* claims.publish(
            canonicalDir,
            yield* claims.prepare(harness, canonicalDir, canonicalDir),
          );
          published = true;
          const batch = yield* delivery.deliverable(tx);
          if (batch.length === 0) {
            return yield* new RefusedError({
              reason: "the page has no Leaf input to deliver",
            });
          }
          const payload = yield* delivery.recordDelivery([
            yield* delivery.batchData(canonicalDir, tx, batch),
          ]);
          return { payload, previousClaim };
        }),
      );
    }),
  ).pipe(
    Effect.onError(() =>
      published ? restoreClaim(canonicalDir, previousClaim) : Effect.void,
    ),
  );
});

export class HostedHarnessClosedError extends Schema.TaggedError<
  HostedHarnessClosedError,
  { readonly brand: unique symbol }
>()("HostedHarnessClosedError", {
  reason: Schema.String,
}) {
  override get message(): string {
    return this.reason;
  }
}

export class HostedServerSpawnError extends Schema.TaggedError<
  HostedServerSpawnError,
  { readonly brand: unique symbol }
>()("HostedServerSpawnError", {
  reason: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.reason;
  }
}

type ThreadFailureError = Effect.Error<ReturnType<Thread["Service"]["failAnswer"]>>;

type AppServerRpcError =
  | AppServerRequestRejectedError
  | WebSocketError
  | WebSocketTimeoutError;

type HostedServerAcquireError =
  | HostedHarnessClosedError
  | HostedServerSpawnError
  | RefusedError
  | PlatformError.PlatformError;

type HostedAgentError =
  | HostedHarnessClosedError
  | HostedServerSpawnError
  | ThreadFailureError
  | ServerChangingError
  | AppServerRpcError
  | AppServerTimeoutError;

const startAppServerDelivery = Effect.fn("agent.startAppServerDelivery")(function* (
  send: (
    method: string,
    params: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<Readonly<Record<string, unknown>>, AppServerRpcError>,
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
    typeof turnObj?.["id"] === "string" && turnObj["id"].length > 0
      ? turnObj["id"]
      : undefined;
  if (turnId === undefined) {
    return yield* new RefusedError({ reason: "Codex App Server returned no turn id" });
  }
  const lifecycle = yield* sessions.startTurn(threadId, turnId, expected);
  if (lifecycle === null) {
    return yield* new RefusedError({
      reason: "a newer session epoch superseded the provider start",
    });
  }
  return { lifecycle, turnId };
});

export interface AgentHarnessService {
  readonly attach: (
    pageDir: string,
    eventId: string,
  ) => Effect.Effect<string | null, HostedAgentError>;
  readonly takeUp: <E>(
    pageDir: string,
    publish: Effect.Effect<void, E>,
  ) => Effect.Effect<void>;
  readonly failureAnswer: (
    pageDir: string,
    eventId: string,
    failure: FailureCode,
  ) => Effect.Effect<EventRecord | null, ThreadFailureError>;
  readonly prewarm: Effect.Effect<void>;
}

/** Hosted agent harness service used by the website HTTP routes. */
export class WebsiteCodexHarness extends Context.Service<
  WebsiteCodexHarness,
  AgentHarnessService
>()("leaf/worker/server/WebsiteCodexHarness") {}

type WebsiteHarnessRuntimeServices =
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

interface HostedServerProcess {
  readonly endpoint: string;
  readonly pid: number;
  readonly isRunning: Effect.Effect<boolean>;
}

interface MakeWebsiteCodexHarnessOptions {
  readonly siteRoot?: string | undefined;
  readonly streamSilence?: Duration.Input | undefined;
  readonly spawnServer?: () => Effect.Effect<HostedServerProcess, Error, Scope.Scope>;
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
    AgentHarnessService & { readonly awaitFollowers: Effect.Effect<void> },
    PlatformError.PlatformError,
    Scope.Scope | WebsiteHarnessRuntimeServices
  > {
    const scope = yield* Scope.Scope;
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
    const withDeps = Effect.provideContext(deps);

    const instructions = yield* loadCodexInstructions();
    const leafBin = yield* launcher();
    const silence = options.streamSilence ?? STREAM_SILENCE;
    const abortWaitMs = Duration.toMillis(TURN_ABORT_WAIT);

    const harnessLock = yield* Semaphore.make(1);
    const closed = yield* Deferred.make<void>();
    const isClosed = Deferred.isDone(closed);
    const followingThreads = new Map<string, string>();
    const heldWaiters = new Set<string>();
    let nextRequestId = 0;

    // Acquire waiter leases in a dedicated child scope registered BEFORE the
    // FiberSets so LIFO teardown finishes active followers before releasing leases.
    const waitersScope = yield* Scope.make();
    yield* Scope.addFinalizer(
      scope,
      Effect.sync(() => {
        heldWaiters.clear();
      }).pipe(Effect.andThen(Scope.close(waitersScope, Exit.void))),
    );

    const followers = yield* FiberSet.make<void, never>();
    const titleFibers = yield* FiberSet.make<void, never>();
    const prewarmFibers = yield* FiberSet.make<void, never>();

    const spawnHostedServer: Effect.Effect<
      HostedServerProcess,
      HostedServerSpawnError | RefusedError | PlatformError.PlatformError,
      Scope.Scope
    > = Effect.gen(function* () {
      const serverScope = yield* Scope.Scope;
      yield* logAgent("app_server_spawn_started");
      return yield* timedLog(
        "app_server_spawn_completed",
        {},
        Effect.gen(function* () {
          if (options.spawnServer !== undefined) {
            return yield* options.spawnServer().pipe(
              Effect.mapError((cause) =>
                cause instanceof RefusedError
                  ? cause
                  : new HostedServerSpawnError({
                      reason: errorDetailMessage(cause),
                      cause,
                    }),
              ),
            );
          }
          const codexExecutable = yield* findExecutable("codex");
          if (codexExecutable === undefined) {
            return yield* new RefusedError({
              reason: "cannot find the `codex` executable on PATH",
            });
          }
          const currentPath = (yield* readEnv("PATH")) ?? "";
          const currentAgent = (yield* readEnv("LEAF_AGENT")) ?? WEBSITE_AGENT;
          const leafDir = pathService.dirname(leafBin);
          const install = pathService.dirname(leafDir);
          const commands = `${leafDir}:${pathService.join(install, "worker/server")}`;
          const siteCwd =
            options.siteRoot ?? (yield* readEnv("LEAF_SITE_ROOT")) ?? "/app/site";
          const started = yield* privateAppServer(codexExecutable, {
            env: {
              PATH: currentPath.length > 0 ? `${commands}:${currentPath}` : commands,
              LEAF_INSTALL: install,
              LEAF_AGENT: currentAgent,
            },
            cwd: siteCwd,
          }).pipe(withDeps, Effect.provideService(Scope.Scope, serverScope));
          return {
            endpoint: started.endpoint,
            pid: Number(started.handle.pid),
            isRunning: started.handle.isRunning.pipe(Effect.orElseSucceed(() => false)),
          } satisfies HostedServerProcess;
        }),
      );
    });

    // Register follower drain BEFORE `serverRef` and `closed` so LIFO teardown:
    // 1. latches `closed` (stopping continuations and late spawns),
    // 2. closes `serverRef` (stopping App Server so followers see dropped sockets),
    // 3. awaits every follower writing `turn_failed`,
    // 4. finalizes FiberSets and releases waiter leases.
    yield* Scope.addFinalizer(scope, FiberSet.awaitEmpty(followers));

    const serverRef = yield* RcRef.make({
      acquire: spawnHostedServer,
      idleTimeToLive: Duration.infinity,
    });

    yield* Scope.addFinalizer(
      scope,
      Deferred.succeed(closed, undefined).pipe(Effect.asVoid),
    );

    const allocRequestId = (): number => nextRequestId++;

    const sendRpc = (
      conn: WebSocketConnection,
      method: string,
      params: Readonly<Record<string, unknown>>,
      pending?: Array<JsonRpcMessage>,
    ) =>
      appServerRequest(conn, method, allocRequestId(), params, {
        ...(pending !== undefined ? { onNotification: (m) => pending.push(m) } : {}),
      });

    const ensureOpen = Effect.gen(function* () {
      if (yield* isClosed) {
        return yield* new HostedHarnessClosedError({
          reason: "the website harness is closed",
        });
      }
    });

    const ensureServer = (): Effect.Effect<
      HostedServerProcess,
      HostedServerAcquireError
    > =>
      Effect.gen(function* () {
        yield* ensureOpen;
        const existing = yield* Effect.scoped(
          Effect.gen(function* () {
            const server = yield* RcRef.get(serverRef);
            if (yield* server.isRunning) return server;
            yield* RcRef.invalidate(serverRef);
            return undefined;
          }),
        );
        if (existing !== undefined) return existing;
        yield* ensureOpen;
        return yield* Effect.scoped(RcRef.get(serverRef));
      });

    const holdWaiter = (
      threadId: string,
    ): Effect.Effect<void, RefusedError | FileLockError> =>
      Effect.gen(function* () {
        if (heldWaiters.has(threadId)) return;
        const acquired = yield* leases
          .takeLease(home.sessionLeasePath(threadId, "wait"))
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
          yield* appServerHandshake(
            conn,
            allocRequestId(),
            "leaf-website",
            "Leaf website",
          );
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
      generation: string,
      turnId: string,
    ): Effect.Effect<void, DeliveryWriteError> =>
      withActivatedPage(pageDir, (ctx) =>
        Effect.gen(function* () {
          const resolved = yield* claims.holder(pageDir);
          const session = resolved?.session ?? null;
          // Codex runs its Stop hook, which closes the turn, before it reports the end.
          if (
            resolved?.claim.id === threadId &&
            session?.generation === generation &&
            (isTurnOpen(session, turnId) || isTurnClosed(session, turnId))
          ) {
            if (isTurnOpen(session, turnId)) {
              yield* sessions.closeTurn(threadId, { turnId, expected: session });
            }
            yield* ctx.tx.appendAdmitted(
              { kind: "handover", author: "agent" },
              { voice: { agent: resolved.claim.agent, session: threadId } },
            );
          }
          return ctx.activation.error;
        }),
      ).pipe(
        withDeps,
        Effect.flatMap((err) =>
          err !== null ? Effect.fail(new RefusedError({ reason: err })) : Effect.void,
        ),
      );

    const recordTurn = (
      pageDir: string,
      eventFields: Readonly<Record<string, unknown>>,
      turnId: string,
      event: string,
      fields: Readonly<Record<string, unknown>> = {},
    ): Effect.Effect<void> =>
      Effect.gen(function* () {
        yield* appendObservations(pageDir, [
          { source: "server", type: event, ...eventFields, turnId, ...fields },
        ]).pipe(withDeps, Effect.ignore);
        yield* logAgent(event, { ...eventFields, turnId, ...fields });
      });

    const sayProgress = (
      pageDir: string,
      sessionId: string,
      line: string,
    ): Effect.Effect<void> =>
      Effect.gen(function* () {
        const answers = yield* withPageTransaction(pageDir, {}, (tx) =>
          presence.readWork(pageDir, tx.events).pipe(Effect.map((r) => r.work.answers)),
        ).pipe(
          withDeps,
          Effect.orElseSucceed(() => [] as const),
        );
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

    const followHostedTurn = (params: {
      readonly endpoint: string;
      readonly conn: WebSocketConnection;
      readonly closeConn: Effect.Effect<void>;
      readonly pageDir: string;
      readonly threadId: string;
      readonly delivery: DeliveryPayload;
      readonly eventIds: ReadonlyArray<string>;
      readonly turnId: string;
      readonly generation: string;
      readonly buffered: ReadonlyArray<JsonRpcMessage>;
    }): Effect.Effect<void> => {
      const {
        endpoint,
        conn,
        closeConn,
        pageDir,
        threadId,
        delivery,
        eventIds,
        turnId,
        generation,
        buffered,
      } = params;
      const fields = agentEventFields(eventIds);
      const record = (event: string, extra?: Readonly<Record<string, unknown>>) =>
        recordTurn(pageDir, fields, turnId, event, extra);
      let completed = false;

      return Effect.gen(function* () {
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
              (msgParams["turnId"] == null || msgParams["turnId"] === turnId)
            ) {
              const run = asRecord(msgParams["run"]);
              if (run !== undefined) {
                yield* record("turn_hook_completed", {
                  hookEvent: run["eventName"],
                  status: run["status"],
                  ...(run["durationMs"] != null
                    ? { durationMs: run["durationMs"] }
                    : {}),
                });
              }
            } else if (
              (method === "item/started" || method === "item/completed") &&
              (msgParams["turnId"] == null || msgParams["turnId"] === turnId)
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
                ...(item["exitCode"] != null ? { exitCode: item["exitCode"] } : {}),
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
          if (!isTurnOpen(yield* currentTurnEpoch(threadId, generation, turnId))) {
            return yield* new RefusedError({
              reason: "the hosted turn no longer owns its session epoch",
            });
          }
          const taken = yield* recordTaken(delivery, threadId, turnId).pipe(withDeps);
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
        }).pipe(Effect.ensuring(closeConn), Effect.result);

        let terminal: Readonly<Record<string, unknown>>;
        if (streamOutcome._tag === "Success") {
          terminal = streamOutcome.success;
        } else {
          yield* interruptTurn(endpoint, threadId, turnId, fields);
          fault = faultFields(streamOutcome.failure);
          const name = errorClassName(streamOutcome.failure);
          const detailMsg = errorDetailMessage(streamOutcome.failure);
          terminal = {
            id: turnId,
            status: "failed",
            error: {
              message: `App Server turn stream failed: ${detailMsg ? `${name}: ${detailMsg}` : name}`,
            },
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
            const finishRes = yield* finishTurn(
              pageDir,
              threadId,
              generation,
              turnId,
            ).pipe(Effect.result);
            const failRes = yield* failUnanswered(
              pageDir,
              threadId,
              deliveryOwedUpdates(delivery),
              (ev, extra) => record(ev, { deliveryId: delivery.id, ...extra }),
            ).pipe(withDeps, Effect.result);
            if (finishRes._tag === "Failure") return yield* finishRes.failure;
            if (failRes._tag === "Failure") return yield* failRes.failure;
            yield* inputsTaken(pageDir, eventIds).pipe(
              Effect.flatMap((taken) => answerPresses(pageDir, taken, record)),
              withDeps,
            );
          }),
        );
        completed = true;
      }).pipe(
        Effect.ensuring(
          Effect.gen(function* () {
            yield* harnessLock.withPermit(
              Effect.sync(() => {
                followingThreads.delete(threadId);
              }),
            );
            yield* continuePage(pageDir, new Set(eventIds), new Set(), Effect.void);
          }),
        ),
        Effect.ignore,
        Effect.ensuring(
          Effect.suspend(() => record(HOSTED_TURN_RECORDS.following, { completed })),
        ),
      );
    };

    const endUnfollowedTurn = (
      conn: WebSocketConnection,
      threadId: string,
      pending: Array<JsonRpcMessage>,
      eventId: string,
    ): Effect.Effect<void, AppServerRpcError | RefusedError> =>
      Effect.gen(function* () {
        const startedMs = yield* Clock.currentTimeMillis;
        yield* logAgent("turn_abandoned_interrupt_started", { eventId });
        yield* sendRpc(conn, "turn/interrupt", { threadId, turnId: "" }, pending);
        const deadlineMs = (yield* Clock.currentTimeMillis) + abortWaitMs;
        const turn = yield* followTurn(conn, threadId, {
          buffered: pending,
          deadlineMs,
        }).pipe(
          Effect.catchTag(["AppServerTimeoutError", "WebSocketTimeoutError"], () =>
            Effect.fail(
              new RefusedError({
                reason: "the running Codex App Server turn did not stop",
              }),
            ),
          ),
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
        yield* holdWaiter(threadId);
        const prepared = yield* prepareCodexDelivery(
          pageDir,
          websiteHarness(threadId, pid),
        ).pipe(withDeps);
        const eventIds = prepared.payload.batches.flatMap((b) =>
          b.events
            .map((ev) => ev["id"])
            .filter((id): id is string => typeof id === "string"),
        );
        const eventFields = agentEventFields(eventIds);
        yield* logAgent("turn_start_started", eventFields);

        const startedMs = yield* Clock.currentTimeMillis;
        const admitted = yield* startAppServerDelivery(
          (method, params) => sendRpc(conn, method, params, pending),
          threadId,
          prepared.payload,
        ).pipe(
          withDeps,
          Effect.onError(() =>
            interruptTurn(endpoint, threadId, "", eventFields).pipe(
              Effect.andThen(
                restoreClaim(pageDir, prepared.previousClaim).pipe(withDeps),
              ),
            ),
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
          eventIds,
          turnId: admitted.turnId,
          generation: admitted.lifecycle.generation,
          buffered: [...pending],
        };
      });

    // Setup runs synchronously under `harnessLock` so defects always release
    // `connScope` and the lock; only the post-start follower runs in `FiberSet`.
    const startOrResumeTurn = (
      pageDir: string,
      server: HostedServerProcess,
      eventId: string,
      resumeThreadId?: string,
    ): Effect.Effect<string | null, HostedAgentError> =>
      Effect.gen(function* () {
        const startedMs = yield* Clock.currentTimeMillis;
        const connScope = yield* Scope.make();
        const closeConn = Scope.close(connScope, Exit.void).pipe(Effect.ignore);
        let handedOff = false;

        return yield* Effect.gen(function* () {
          const conn = yield* connectAppServer(server.endpoint).pipe(
            Effect.provideService(Scope.Scope, connScope),
          );
          const pending: Array<JsonRpcMessage> = [];
          yield* appServerHandshake(
            conn,
            allocRequestId(),
            "leaf-website",
            "Leaf website",
            {
              onNotification: (m) => pending.push(m),
            },
          );

          let threadId: string;
          if (resumeThreadId !== undefined) {
            threadId = resumeThreadId;
            const resumeRes = yield* sendRpc(
              conn,
              "thread/resume",
              { threadId, cwd: pageDir, excludeTurns: true, config: THREAD_CONFIG },
              pending,
            ).pipe(Effect.result);
            if (resumeRes._tag === "Failure") return null;
            const statusObj = asRecord(
              asRecord(resumeRes.success["thread"])?.["status"],
            );
            if (statusObj?.["type"] === "active") {
              yield* endUnfollowedTurn(conn, threadId, pending, eventId);
            }
            yield* sessions.closeTurn(threadId).pipe(Effect.ignore);
            yield* failUnanswered(pageDir, threadId, [], (ev, extra) =>
              logAgent(ev, { eventId, ...extra }),
            ).pipe(withDeps);
          } else {
            const result = yield* sendRpc(
              conn,
              "thread/start",
              {
                model: HOSTED_MODEL,
                cwd: pageDir,
                approvalPolicy: "never",
                sandbox: "danger-full-access",
                baseInstructions: instructions,
                config: { ...THREAD_CONFIG, model_reasoning_effort: "low" },
              },
              pending,
            );
            const threadObj = asRecord(result["thread"]);
            if (typeof threadObj?.["id"] !== "string") {
              return yield* new RefusedError({
                reason: "Codex App Server thread/start returned no thread id",
              });
            }
            threadId = threadObj["id"];
          }

          const started = yield* startTurnOnConnection(
            server.endpoint,
            conn,
            pageDir,
            threadId,
            server.pid,
            pending,
          );
          followingThreads.set(threadId, server.endpoint);
          handedOff = true;
          yield* FiberSet.run(
            followers,
            followHostedTurn({
              endpoint: server.endpoint,
              conn,
              closeConn,
              pageDir,
              threadId,
              ...started,
            }),
          );
          yield* logAgent(
            resumeThreadId !== undefined
              ? "thread_resume_completed"
              : "thread_start_completed",
            { eventId, durationMs: yield* elapsedMs(startedMs) },
          );
          return threadId;
        }).pipe(Effect.onExit(() => (handedOff ? Effect.void : closeConn)));
      });

    const continuePage = <E>(
      pageDir: string,
      initialExcluding: ReadonlySet<string>,
      restored: ReadonlySet<string>,
      publish: Effect.Effect<void, E>,
    ): Effect.Effect<void> =>
      Effect.gen(function* () {
        const excluding = new Set(initialExcluding);
        while (!(yield* isClosed)) {
          const continuation = yield* harnessLock
            .withPermit(nextUnacceptedAgentEvent(pageDir, excluding).pipe(withDeps))
            .pipe(Effect.orElseSucceed(() => null));
          if (continuation === null) return;

          const res = yield* Effect.gen(function* () {
            if (restored.has(continuation)) {
              yield* markRetry(pageDir, continuation).pipe(withDeps);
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
    ): Effect.Effect<void> =>
      FiberSet.run(
        titleFibers,
        threadTitles
          .runTitleTask(
            (request, targetPageDir) =>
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
                ),
            pageDir,
            eventId,
            sessionId,
            (event, fields) => logAgent(event, { eventId, ...fields }),
          )
          .pipe(Effect.ignore),
      ).pipe(Effect.asVoid);

    const attach: AgentHarnessService["attach"] = Effect.fn(
      "WebsiteCodexHarness.attach",
    )(function* (pageDir, eventId) {
      const startedMs = yield* Clock.currentTimeMillis;
      yield* logAgent("container_start_received", { eventId });

      const outcome = yield* harnessLock
        .withPermit(
          Effect.gen(function* () {
            let inputs = yield* pendingAgentInputs(pageDir).pipe(withDeps);
            let threadId = inputs.get(eventId) ?? null;
            let serverEndpoint = "";

            if (inputs.has(eventId) && threadId === null) {
              const server = yield* timedLog(
                "app_server_available",
                { eventId },
                ensureServer(),
              );
              serverEndpoint = server.endpoint;
              const existingClaim = yield* claims.holder(pageDir);
              threadId =
                existingClaim !== null && existingClaim.claim.harness === "embedded"
                  ? existingClaim.claim.id
                  : null;

              if (threadId === null || !followingThreads.has(threadId)) {
                inputs = yield* pendingAgentInputs(pageDir).pipe(withDeps);
                if (inputs.has(eventId) && inputs.get(eventId) === null) {
                  const resumed =
                    threadId !== null
                      ? yield* startOrResumeTurn(pageDir, server, eventId, threadId)
                      : null;
                  threadId =
                    resumed ?? (yield* startOrResumeTurn(pageDir, server, eventId));
                  if (threadId === null || !followingThreads.has(threadId)) {
                    inputs = yield* pendingAgentInputs(pageDir).pipe(withDeps);
                  }
                }
              }
            }

            const attached =
              threadId !== null && followingThreads.has(threadId)
                ? threadId
                : (inputs.get(eventId) ?? null);
            return {
              attached,
              endpoint:
                serverEndpoint ||
                (attached !== null ? (followingThreads.get(attached) ?? "") : ""),
            };
          }),
        )
        .pipe(Effect.result);

      if (outcome._tag === "Failure") {
        yield* logAgent("container_start_failed", {
          eventId,
          durationMs: yield* elapsedMs(startedMs),
          ...faultFields(outcome.failure),
        });
        return yield* outcome.failure;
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
    });

    const failureAnswer: AgentHarnessService["failureAnswer"] = Effect.fn(
      "WebsiteCodexHarness.failureAnswer",
    )(function* (pageDir, eventId, failure) {
      return yield* harnessLock.withPermit(
        Effect.gen(function* () {
          const answer = yield* writeFailureAnswer(pageDir, eventId, failure);
          const holders = yield* withPageTransaction(pageDir, {}, (tx) =>
            inputHolders(pageDir, tx),
          );
          // A turn that has the move is the one to answer it.
          if (answer !== null || holders.get(eventId) === null) {
            yield* answerPresses(pageDir, new Set([eventId]), (event, fields) =>
              logAgent(event, { eventId, ...fields }),
            );
          }
          return answer;
        }).pipe(withDeps),
      );
    });

    const takeUp: AgentHarnessService["takeUp"] = Effect.fn(
      "WebsiteCodexHarness.takeUp",
    )(function* (pageDir, publish) {
      const res = yield* withPageTransaction(pageDir, {}, (tx) =>
        inputHolders(pageDir, tx),
      ).pipe(withDeps, Effect.result);
      if (res._tag === "Failure") {
        yield* logAgent("container_restore_takeup_failed", faultFields(res.failure));
        return;
      }
      const restored = new Set<string>();
      for (const [move, holder] of res.success) {
        if (holder === null) restored.add(move);
      }
      if (restored.size > 0) {
        yield* FiberSet.run(
          followers,
          continuePage(pageDir, new Set(), restored, publish),
        );
      }
    });

    const prewarm: Effect.Effect<void> = FiberSet.run(
      prewarmFibers,
      Effect.gen(function* () {
        const startedMs = yield* Clock.currentTimeMillis;
        yield* logAgent("app_server_prewarm_started");
        const res = yield* harnessLock.withPermit(ensureServer()).pipe(Effect.result);
        yield* logAgent(
          res._tag === "Success"
            ? "app_server_prewarm_completed"
            : "app_server_prewarm_failed",
          {
            durationMs: yield* elapsedMs(startedMs),
            ...(res._tag === "Failure" ? faultFields(res.failure) : {}),
          },
        );
      }),
    ).pipe(Effect.asVoid);

    return {
      attach,
      takeUp,
      failureAnswer,
      prewarm,
      awaitFollowers: FiberSet.awaitEmpty(followers),
    };
  },
);
