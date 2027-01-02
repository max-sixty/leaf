/**
 * Server-Sent Events freshness stream (`GET /api/stream`) built on Effect
 * `Stream` + `Sse.encoder` over `PageSource`'s shared single-reading broadcaster.
 * The maintainer chose a held stream over tabs that poll.
 *
 * A reading that fails breaks the stream off rather than ending it. The tab reopens the
 * stream either way, but after a break it also asks for state at once, whose answer
 * names the fault.
 */
import { Deferred, Effect, Result, Stream } from "effect";
import { Sse } from "effect/encoding";
import { HttpServerResponse } from "effect/http";
import { PRESENCE_CACHE_TTL } from "../agents/presence";
import type { PageRequestContext } from "./context";
import { CACHE_CONTROL } from "./http-policy";
import type { PageSourceError } from "./page-source";

export const STREAM_HEADERS = {
  "Cache-Control": `${CACHE_CONTROL}, no-transform`,
  "X-Accel-Buffering": "no",
} as const;

const textEncoder = new TextEncoder();
const KEEPALIVE_FRAME = textEncoder.encode(":\n\n");

const encodeEventFrame = (event: string, data: string): Uint8Array =>
  textEncoder.encode(Sse.encoder.write({ _tag: "Event", event, id: undefined, data }));

/**
 * Build an SSE response for `ctx`. Snapshot/preview/publication sources emit
 * one reading frame and close cleanly; live sources stream from the shared
 * broadcaster, emit zero-I/O keepalive comments when silent for
 * `PRESENCE_CACHE_TTL`, and end with clean EOF on `ctx.shutdownSignal`.
 */
export const buildStreamResponse = Effect.fn("sse.buildStreamResponse")(function* (
  ctx: PageRequestContext,
  includePages: boolean,
): Effect.fn.Return<HttpServerResponse.HttpServerResponse, PageSourceError> {
  let emittedSinceTick = false;
  const sseStream = ctx.source
    .subscribeStream({ includePages, isSample: ctx.isSample })
    .pipe(
      Stream.map((frame) => encodeEventFrame(frame.event, frame.data)),
      Stream.merge(
        Stream.tick(PRESENCE_CACHE_TTL).pipe(
          Stream.drop(1),
          Stream.as("tick" as const),
        ),
        { haltStrategy: "left" },
      ),
      Stream.tap(() => ctx.noteRequest ?? Effect.void),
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

  // A tab holds its stream open only while it is visible (`host/state-feed.ts`).
  const held =
    ctx.holdViewer === undefined
      ? sseStream
      : Stream.unwrap(Effect.as(ctx.holdViewer, sseStream));

  return HttpServerResponse.stream(held, {
    status: 200,
    contentType: "text/event-stream",
    headers: STREAM_HEADERS,
  });
});
