/**
 * Effect-scoped host-stall and main-thread unresponsiveness watchdog backed by
 * a dedicated Bun `Worker` thread (`stalls-worker.ts`).
 */
import { Effect, Queue, type Scope, Stream } from "effect";
import { logAgent } from "./manifest";
import {
  DEFAULT_TICK_MS,
  type StallRecord,
  type WatchStartMessage,
} from "./stalls-worker";

/**
 * Start watching the loopback HTTP server on `port` from a dedicated Bun
 * Worker thread for the lifetime of the caller's `Scope`, forwarding every
 * `container_stalled` and `container_unresponsive` record to `logAgent`.
 */
export const watchStalls = Effect.fn("stalls.watchStalls")(function* (
  port: number,
  options?: {
    readonly tickMs?: number | undefined;
    readonly onRecord?: ((record: StallRecord) => Effect.Effect<void>) | undefined;
  },
): Effect.fn.Return<void, never, Scope.Scope> {
  const tickMs = options?.tickMs ?? DEFAULT_TICK_MS;
  const sink =
    options?.onRecord ?? ((record: StallRecord) => logAgent(record.event, record.fields));

  const records = Stream.callback<StallRecord>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const worker = new Worker(
          new URL("./stalls-worker.ts", import.meta.url).href,
        );
        worker.onmessage = (event: MessageEvent<StallRecord>) => {
          Queue.offerUnsafe(queue, event.data);
        };
        const msg: WatchStartMessage = { type: "start", port, tickMs };
        worker.postMessage(msg);
        return worker;
      }),
      (worker) =>
        Effect.sync(() => {
          worker.terminate();
        }),
    ),
  );

  yield* Stream.runForEach(records, sink).pipe(Effect.forkScoped);
});
