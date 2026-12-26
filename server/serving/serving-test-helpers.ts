/**
 * Shared no-op `WakeNotifier` / `HandoverRunner` layers and SSE stream helpers
 * for live `PageServer` tests (excluded from plugin archive).
 */
import { Duration, Effect, Layer, Option } from "effect";
import { expect } from "vitest";
import { HandoverRunner, WakeNotifier, type WakeNotifierService } from "./services";

const noopWake: WakeNotifierService = {
  wakePage: () => Effect.void,
  wakeInterrupted: () => Effect.void,
  wakeRetryAt: () => Effect.succeed(null),
  nameAdmittedThread: () => Effect.void,
  titleUntitledThreads: () => Effect.succeed(false),
};

export const NoopWakeLayer = Layer.succeed(WakeNotifier, noopWake);

export const noopWakeLayer = (overrides: Partial<WakeNotifierService>) =>
  Layer.succeed(WakeNotifier, { ...noopWake, ...overrides });

export const UnreadHandoverLayer = Layer.succeed(HandoverRunner, {
  runRenderPass: () =>
    Effect.succeed({
      outcome: "unread",
      dataVersion: null,
      findings: [],
      visuals: {},
      findingCodes: [],
    }),
});

export interface SseEventFrame {
  readonly event: string;
  readonly data: string;
}

export const openSseReader = Effect.fn("test.openSseReader")(function* (
  url: string,
  headers?: Record<string, string>,
) {
  const res = yield* Effect.promise(() => fetch(url, { headers }));
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toContain("text/event-stream");
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const pending: Array<SseEventFrame> = [];
  let closed = false;

  const parseBuffer = () => {
    for (let idx = buffer.indexOf("\n\n"); idx >= 0; idx = buffer.indexOf("\n\n")) {
      const chunk = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      let event = "message";
      const dataLines: Array<string> = [];
      for (const line of chunk.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
      }
      if (dataLines.length > 0) pending.push({ event, data: dataLines.join("\n") });
    }
  };

  const nextEvent = (
    expectedEvent?: string,
    timeoutMs = 15_000,
  ): Effect.Effect<SseEventFrame> =>
    Effect.gen(function* () {
      while (true) {
        while (pending.length === 0) {
          const result = yield* Effect.promise(() => reader.read());
          if (result.done) {
            closed = true;
            throw new Error("SSE stream closed before expected event");
          }
          buffer += decoder.decode(result.value, { stream: true });
          parseBuffer();
        }
        const frame = pending.shift()!;
        if (expectedEvent === undefined || frame.event === expectedEvent) return frame;
      }
    }).pipe(
      Effect.timeoutOption(Duration.millis(timeoutMs)),
      Effect.map(
        Option.getOrThrowWith(
          () =>
            new Error(
              `Timed out waiting for SSE ${expectedEvent ?? "any"} event after ${timeoutMs}ms`,
            ),
        ),
      ),
    );

  const waitClosed = (timeoutMs = 10_000): Effect.Effect<boolean> =>
    Effect.gen(function* () {
      if (closed) return true;
      while (!(yield* Effect.promise(() => reader.read())).done) {}
      closed = true;
      return true;
    }).pipe(
      Effect.timeoutOption(Duration.millis(timeoutMs)),
      Effect.map(Option.getOrElse(() => false)),
    );

  const close = Effect.promise(() => reader.cancel()).pipe(Effect.ignore);
  yield* Effect.addFinalizer(() => close);

  return { headers: res.headers, nextEvent, close, waitClosed };
});

export const readNewsSnapshot = (url: string, headers?: Record<string, string>) =>
  Effect.scoped(
    Effect.gen(function* () {
      const sse = yield* openSseReader(url, headers);
      const count = url.includes("pages=1") ? 2 : 1;
      const out: Record<string, unknown> = {};
      for (let i = 0; i < count; i++) {
        const frame = yield* sse.nextEvent();
        out[frame.event] = JSON.parse(frame.data);
      }
      return out;
    }),
  );
