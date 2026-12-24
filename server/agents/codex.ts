/**
 * Handing a Codex task the input its pages hold (`src/leaf/agents/codex.py`).
 *
 * Computes what waits on a Codex task's pages (`needsTurn`, `waitingDelivery`),
 * records queue/turn pickup evidence (`recordTaken`), builds App Server
 * `turn/start` parameters (`appServerTurnStartParams`, `startAppServerDelivery`),
 * and prepares embedded Codex deliveries (`prepareCodexDelivery`).
 */
import { Effect, PlatformError, Predicate } from "effect";
import type { FileLockError, LockTimeoutError } from "../platform/file-lock";
import { Leases, type ServerChangingError } from "../platform/leases";
import { RefusedError } from "../platform/refusals";
import type { EventRecord } from "../records/events";
import { isAbsentError } from "../storage/files";
import type { RecordCorruptError } from "../storage/records";
import { Claims } from "./claims";
import {
  Delivery,
  type DeliveryBatch,
  type DeliveryPayload,
  inlineContext,
  selectPickups,
  wakeInputs,
} from "./delivery";
import type { HarnessInstance } from "./harnesses/index";
import {
  EventWriterPort,
  type PageTransactionContext,
  type WorkSnapshot,
} from "./ports";
import { Presence } from "./presence";
import type { PageClaim, SessionLifecycle } from "./schemas";
import { Sessions } from "./sessions";

const isAbsentPlatformError = (err: unknown): boolean =>
  PlatformError.isPlatformError(err) && isAbsentError(err);

/** Build the App Server `turn/start` payload for a Leaf delivery turn. */
export const appServerTurnStartParams = (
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
      batches: payload.batches.map((b) => ({ ...b })),
    }),
  },
  turnTrigger: "leaf",
});

/**
 * Start one delivery turn on an idle Codex App Server thread and adopt the
 * provider turn id against the session's lifecycle stamp.
 */
export const startAppServerDelivery = Effect.fn("codex.startAppServerDelivery")(
  function* (
    send: (
      method: string,
      params: Readonly<Record<string, unknown>>,
    ) => Effect.Effect<Readonly<Record<string, unknown>>, RefusedError>,
    threadId: string,
    payload: DeliveryPayload,
  ): Effect.fn.Return<
    SessionLifecycle,
    | RefusedError
    | RecordCorruptError
    | PlatformError.PlatformError
    | FileLockError
    | LockTimeoutError,
    Sessions
  > {
    const sessions = yield* Sessions;
    const expected = yield* sessions.readLifecycle(threadId);
    const started = yield* send(
      "turn/start",
      appServerTurnStartParams(threadId, payload),
    ).pipe(
      Effect.mapError(
        (error) =>
          new RefusedError({
            reason: `the Codex App Server turn was not acknowledged: ${error.reason}`,
          }),
      ),
    );
    const turnObj = Predicate.isObject(started["turn"])
      ? (started["turn"] as Readonly<Record<string, unknown>>)
      : undefined;
    const turnId = typeof turnObj?.["id"] === "string" ? turnObj["id"] : undefined;
    if (turnId === undefined || turnId.length === 0) {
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
    return admitted;
  },
);

/**
 * Whether `batch` holds wakeable input that Codex's queue has not already
 * recorded a `queued` pickup for in `sessionId`.
 */
export const needsTurn = (
  events: ReadonlyArray<EventRecord>,
  batch: ReadonlyArray<EventRecord>,
  work: WorkSnapshot,
  sessionId: string,
): boolean => {
  const queued = new Set<string>();
  for (const pickup of selectPickups(events, { phase: "queued" })) {
    if (pickup["session"] !== sessionId) continue;
    const ids = Array.isArray(pickup["events"]) ? pickup["events"] : [];
    for (const id of ids) {
      if (typeof id === "string") queued.add(id);
    }
  }
  return wakeInputs(batch, work).some((ev) => !queued.has(ev.id));
};

/**
 * Record a delivery of what waits on every page `sessionId` holds, or `null`
 * where none of it needs a new turn (`needsTurn`).
 */
export const waitingDelivery = Effect.fn("codex.waitingDelivery")(function* (
  sessionId: string,
): Effect.fn.Return<
  DeliveryPayload | null,
  RecordCorruptError | PlatformError.PlatformError | FileLockError | LockTimeoutError,
  Claims | EventWriterPort | Presence | Delivery
> {
  const claims = yield* Claims;
  const eventWriter = yield* EventWriterPort;
  const presence = yield* Presence;
  const delivery = yield* Delivery;

  const held = yield* claims.list(sessionId);
  const batches: Array<DeliveryBatch> = [];
  let wakes = false;

  for (const resolved of held) {
    const pageDir = resolved.claim.page;
    const reading = yield* eventWriter
      .withTransaction(pageDir, (txn: PageTransactionContext) =>
        Effect.gen(function* () {
          const holder = yield* claims.holder(txn.pageDir);
          if (holder === null || holder.claim.id !== sessionId) {
            return undefined;
          }
          const work = yield* presence.readWork(txn.pageDir, txn.events);
          const batch = yield* delivery.deliverable(txn, { work });
          if (batch.length === 0) return undefined;
          const data = yield* delivery.batchData(txn.pageDir, txn, batch, { work });
          const wants = needsTurn(txn.events, batch, work, sessionId);
          return { data, wants };
        }),
      )
      .pipe(
        Effect.catchTag("PageUnreadableError", () => Effect.undefined),
        Effect.catchIf(isAbsentPlatformError, () => Effect.undefined),
      );
    if (reading !== undefined) {
      batches.push(reading.data);
      if (reading.wants) wakes = true;
    }
  }

  return wakes ? yield* delivery.recordDelivery(batches) : null;
});

/**
 * Record on each page of `payload` that Codex has its batch (in `turn` as
 * `opened` + ack, or queued when `turn === null`).
 */
export const recordTaken = Effect.fn("codex.recordTaken")(function* (
  payload: DeliveryPayload,
  sessionId: string,
  turn: string | null,
): Effect.fn.Return<
  ReadonlyArray<string>,
  RecordCorruptError | PlatformError.PlatformError | FileLockError | LockTimeoutError,
  EventWriterPort | Delivery
> {
  const eventWriter = yield* EventWriterPort;
  const delivery = yield* Delivery;
  const taken: Array<string> = [];

  for (const batch of payload.batches) {
    const refs: Array<{ readonly id: string; readonly seq: number }> = [];
    for (const ev of batch.events) {
      if (typeof ev["id"] === "string" && typeof ev["seq"] === "number") {
        refs.push({ id: ev["id"], seq: ev["seq"] });
      }
    }
    const ok = yield* eventWriter
      .withTransaction(batch.page, (txn) =>
        delivery.receiveBatch(
          txn,
          { events: refs },
          sessionId,
          turn !== null,
          (matched) =>
            delivery.recordPickup(txn, matched, {
              phase: turn !== null ? "opened" : "queued",
              session: sessionId,
              turn,
            }),
        ),
      )
      .pipe(
        Effect.as(true),
        Effect.catchTags({
          DeliveryRefusedError: () => Effect.succeed(false),
          RefusedError: () => Effect.succeed(false),
        }),
        Effect.catchIf(isAbsentPlatformError, () => Effect.succeed(false)),
      );
    if (ok) taken.push(batch.page);
  }
  return taken;
});

/** Every update in one delivery that owed an answer when it was built. */
export const deliveryOwedUpdates = (
  payload: DeliveryPayload,
): ReadonlyArray<{ readonly page: string; readonly responds: string }> => {
  const out: Array<{ readonly page: string; readonly responds: string }> = [];
  for (const batch of payload.batches) {
    for (const event of batch.events) {
      if ("answer" in event && typeof event["id"] === "string") {
        out.push({ page: batch.page, responds: event["id"] });
      }
    }
  }
  return out;
};

interface PreparedDelivery {
  readonly payload: DeliveryPayload;
  readonly previousClaim: PageClaim | null;
}

/**
 * Claim `pageDir` and record deliverable input for an embedded Codex task turn
 * under the page's serving lock, restoring any prior claim on failure.
 */
export const prepareCodexDelivery = Effect.fn("codex.prepareCodexDelivery")(function* (
  pageDir: string,
  harness: HarnessInstance,
  cwd: string,
): Effect.fn.Return<
  PreparedDelivery,
  | RefusedError
  | ServerChangingError
  | RecordCorruptError
  | PlatformError.PlatformError
  | FileLockError
  | LockTimeoutError,
  Claims | Leases | EventWriterPort | Delivery
> {
  const claims = yield* Claims;
  const leases = yield* Leases;
  const eventWriter = yield* EventWriterPort;
  const delivery = yield* Delivery;

  const prior = yield* claims.read(pageDir);
  const previousClaim = prior?.claim ?? null;

  const restore = Effect.gen(function* () {
    if (previousClaim !== null) {
      yield* claims.publish(pageDir, previousClaim);
    } else {
      yield* claims.remove(pageDir);
    }
  }).pipe(Effect.ignore);

  return yield* Effect.scoped(
    Effect.gen(function* () {
      yield* leases.acquireServing(pageDir);
      const preparedClaim = yield* claims.prepare(harness, pageDir, cwd);
      yield* claims.publish(pageDir, preparedClaim);
      return yield* eventWriter.withTransaction(pageDir, (txn) =>
        Effect.gen(function* () {
          const batch = yield* delivery.deliverable(txn).pipe(
            Effect.mapError(
              (err) =>
                err._tag === "PageUnreadableError"
                  ? new RefusedError({ reason: err.reason })
                  : err,
            ),
          );
          if (batch.length === 0) {
            return yield* new RefusedError({
              reason: "the page has no Leaf input to deliver",
            });
          }
          const data = yield* delivery.batchData(txn.pageDir, txn, batch).pipe(
            Effect.mapError(
              (err) =>
                err._tag === "PageUnreadableError"
                  ? new RefusedError({ reason: err.reason })
                  : err,
            ),
          );
          const payload = yield* delivery.recordDelivery([data]);
          return { payload, previousClaim };
        }),
      );
    }),
  ).pipe(Effect.onError(() => restore));
});
