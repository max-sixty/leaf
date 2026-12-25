/**
 * Server-Sent Events live news stream (`GET /api/news`) built on Effect
 * `Stream` + `Sse.encoder` over `PageSource`'s shared single-reading broadcaster.
 */
import { Bytes, Deferred, Effect, Result, Stream } from "effect";
import { Sse } from "effect/encoding";
import { HttpServerResponse } from "effect/http";
import { PRESENCE_CACHE_TTL } from "../agents/presence";
import type { PageRequestContext } from "./context";
import { CACHE_CONTROL } from "./delivery";
import type { PageSourceError } from "./page-source";

const SSE_HEADERS = {
  "Cache-Control": `${CACHE_CONTROL}, no-transform`,
  "X-Accel-Buffering": "no",
} as const;

const textEncoder = new TextEncoder();
const KEEPALIVE_FRAME = textEncoder.encode(":\n\n");

const encodeEventFrame = (event: string, data: string): Uint8Array =>
  textEncoder.encode(Sse.encoder.write({ _tag: "Event", event, id: undefined, data }));

/**
 * Build an SSE response for `ctx`. Snapshot/preview/publication sources return
 * one reading frame and close cleanly; live sources subscribe to the shared
 * broadcaster before taking their initial reading so writes landing during
 * connect are never missed, emit zero-I/O keepalive comments when silent for
 * `PRESENCE_CACHE_TTL`, and end with clean EOF on `ctx.shutdownSignal`.
 */
export const buildNewsResponse = Effect.fn("sse.buildNewsResponse")(function* (
  ctx: PageRequestContext,
  includePages: boolean,
): Effect.fn.Return<HttpServerResponse.HttpServerResponse, PageSourceError> {
  if (!ctx.source.writable) {
    const { initial } = yield* Effect.scoped(
      ctx.source.subscribeNews({ includePages, isSample: ctx.isSample }),
    );
    const frames = Object.entries(initial).map(([name, data]) =>
      encodeEventFrame(name, data),
    );
    return HttpServerResponse.uint8Array(Bytes.concat(frames), {
      status: 200,
      contentType: "text/event-stream",
      headers: SSE_HEADERS,
    });
  }

  const sseStream = Stream.unwrap(
    Effect.gen(function* () {
      const { initial, updates } = yield* ctx.source.subscribeNews({
        includePages,
        isSample: ctx.isSample,
      });
      const initialFrames = Object.entries(initial).map(([name, data]) =>
        encodeEventFrame(name, data),
      );
      let emittedSinceTick = false;

      const liveFrames = Stream.merge(
        updates.pipe(Stream.map((frame) => encodeEventFrame(frame.event, frame.data))),
        Stream.tick(PRESENCE_CACHE_TTL).pipe(Stream.as("tick" as const)),
      ).pipe(
        Stream.filterMap((item) => {
          if (item === "tick") {
            if (emittedSinceTick) {
              emittedSinceTick = false;
              return Result.failVoid;
            }
            return Result.succeed(KEEPALIVE_FRAME);
          }
          emittedSinceTick = true;
          return Result.succeed(item);
        }),
        Stream.interruptWhen(Deferred.await(ctx.shutdownSignal)),
      );

      return Stream.concat(Stream.fromIterable(initialFrames), liveFrames);
    }),
  );

  return HttpServerResponse.stream(sseStream, {
    status: 200,
    contentType: "text/event-stream",
    headers: SSE_HEADERS,
  });
});
