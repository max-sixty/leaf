/**
 * Handing a Codex task the input its pages hold: waiting delivery construction
 * and pickup evidence.
 */
import { Effect, type FileSystem, type Path, type PlatformError } from "effect";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import type { WorkState } from "../records/activity";
import type { EventRecord } from "../records/events";
import {
  type PageTransactionHandle,
  withPageTransaction,
} from "../records/transaction";
import { isAbsentError } from "../storage/files";
import type { RecordCorruptError } from "../storage/records";
import { Claims } from "./claims";
import {
  Delivery,
  type DeliveryBatch,
  type DeliveryPayload,
  selectPickups,
  wakeInputs,
} from "./delivery";
import { Presence } from "./presence";

/**
 * Whether `batch` holds wakeable input that Codex's queue has not already
 * recorded a `queued` pickup for in `sessionId`.
 */
export const needsTurn = (
  events: ReadonlyArray<EventRecord>,
  batch: ReadonlyArray<EventRecord>,
  work: WorkState,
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
  FileSystem.FileSystem | Path.Path | FileLock | Claims | Presence | Delivery
> {
  const claims = yield* Claims;
  const presence = yield* Presence;
  const delivery = yield* Delivery;

  const held = yield* claims.held(sessionId);
  const batches: Array<DeliveryBatch> = [];
  let wakes = false;

  for (const resolved of held) {
    const pageDir = resolved.claim.page;
    yield* presence.readAhead(pageDir);
    const reading = yield* withPageTransaction(
      pageDir,
      {},
      (txn: PageTransactionHandle) =>
        Effect.gen(function* () {
          const holder = yield* claims.holder(txn.pageDir);
          if (holder === null || holder.claim.id !== sessionId) {
            return undefined;
          }
          const pageWork = yield* presence.readWork(txn.pageDir, txn.events);
          const batch = yield* delivery.deliverable(txn, { reading: pageWork });
          if (batch.length === 0) return undefined;
          const data = yield* delivery.batchData(txn.pageDir, txn, batch, {
            reading: pageWork,
          });
          const wants = needsTurn(txn.events, batch, pageWork.work, sessionId);
          return { data, wants };
        }),
    ).pipe(
      Effect.catchIf(isAbsentError, () => Effect.undefined),
      Effect.catchTag("RefusedError", () => Effect.undefined),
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
  FileSystem.FileSystem | Path.Path | FileLock | Delivery
> {
  const delivery = yield* Delivery;
  const taken: Array<string> = [];

  for (const batch of payload.batches) {
    const refs: Array<{ readonly id: string; readonly seq: number }> = [];
    for (const ev of batch.events) {
      if (typeof ev["id"] === "string" && typeof ev["seq"] === "number") {
        refs.push({ id: ev["id"], seq: ev["seq"] });
      }
    }
    const ok = yield* withPageTransaction(batch.page, {}, (txn) =>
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
    ).pipe(
      Effect.as(true),
      Effect.catchTags({
        DeliveryRefusedError: () => Effect.succeed(false),
        RefusedError: () => Effect.succeed(false),
        EventRefusedError: () => Effect.succeed(false),
        DuplicateEventIdError: () => Effect.succeed(false),
      }),
      Effect.catchIf(isAbsentError, () => Effect.succeed(false)),
    );
    if (ok) taken.push(batch.page);
  }
  return taken;
});
