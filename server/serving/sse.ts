/**
 * Server-Sent Events live news stream (`GET /api/news` and `Accept:
 * text/event-stream` on `GET /api/events`) built on Effect `Stream` +
 * `Sse.encoder`.
 */
import { Deferred, Duration, Effect, Stream } from "effect";
import { Sse } from "effect/encoding";
import { HttpServerResponse } from "effect/http";
import type { PageRequestContext } from "./context";
import { pagesReading } from "./listing-publisher";
import { PRESENCE_CACHE_MS } from "./services";

const textEncoder = new TextEncoder();
const KEEPALIVE_FRAME = textEncoder.encode(":\n\n");

const readNewsReadings = Effect.fnUntraced(function* (
  ctx: PageRequestContext,
  includePages: boolean,
): Effect.fn.Return<Readonly<Record<string, string>>, unknown> {
  const [reading, drafts] = yield* Effect.all([
    ctx.source.newsToken,
    ctx.source.drafts,
  ]);
  const out: Record<string, string> = {
    news: JSON.stringify({
      reading,
      drafts: { store: drafts.store, version: drafts.version },
    }),
  };
  if (includePages) {
    const listed = ctx.isSample ? [] : yield* ctx.source.otherPages;
    out["pages"] = JSON.stringify({
      reading: pagesReading(listed),
      pages: listed,
    });
  }
  return out;
});

/**
 * Build an SSE response for `ctx`. Snapshot/preview/publication sources return
 * one reading frame and close cleanly; live sources stream changes, keepalive
 * comments every `PRESENCE_CACHE_MS`, and end with clean EOF on
 * `ctx.shutdownSignal`.
 */
export const buildNewsResponse = Effect.fn("sse.buildNewsResponse")(function* (
  ctx: PageRequestContext,
  includePages: boolean,
): Effect.fn.Return<HttpServerResponse.HttpServerResponse, unknown> {
  ctx.meta.housekeeping = true;
  const first = yield* readNewsReadings(ctx, includePages);

  const initialFrames: Array<Uint8Array> = [];
  const told = new Map<string, string>();
  for (const [name, data] of Object.entries(first)) {
    told.set(name, data);
    initialFrames.push(
      textEncoder.encode(
        Sse.encoder.write({ _tag: "Event", event: name, id: undefined, data }),
      ),
    );
  }

  if (!ctx.source.writable) {
    let total = 0;
    for (const chunk of initialFrames) total += chunk.byteLength;
    const body = new Uint8Array(total);
    let offset = 0;
    for (const chunk of initialFrames) {
      body.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return HttpServerResponse.uint8Array(body, {
      status: 200,
      contentType: "text/event-stream",
      headers: { "X-Accel-Buffering": "no" },
    });
  }

  const sseStream = Stream.unwrap(
    Effect.gen(function* () {
      const changes = yield* ctx.source.watchChanges(includePages);
      const heartbeats = Stream.tick(Duration.millis(PRESENCE_CACHE_MS)).pipe(
        Stream.as("tick" as const),
      );
      const stopSignal = Stream.fromEffect(
        Deferred.await(ctx.shutdownSignal),
      ).pipe(Stream.as("stop" as const));

      const triggers = Stream.merge(
        Stream.merge(changes.pipe(Stream.as("change" as const)), heartbeats),
        stopSignal,
      ).pipe(Stream.takeWhile((kind) => kind !== "stop"));

      const updates = triggers.pipe(
        Stream.mapEffect((kind) =>
          readNewsReadings(ctx, includePages).pipe(
            Effect.map((readings) => {
              const frames: Array<Uint8Array> = [];
              for (const [name, data] of Object.entries(readings)) {
                if (told.get(name) !== data) {
                  told.set(name, data);
                  frames.push(
                    textEncoder.encode(
                      Sse.encoder.write({
                        _tag: "Event",
                        event: name,
                        id: undefined,
                        data,
                      }),
                    ),
                  );
                }
              }
              if (frames.length === 0 && kind === "tick") {
                return [KEEPALIVE_FRAME];
              }
              return frames;
            }),
          ),
        ),
        Stream.flatMap((chunks) => Stream.fromIterable(chunks)),
      );

      return Stream.concat(Stream.fromIterable(initialFrames), updates);
    }),
  );

  return HttpServerResponse.stream(sseStream, {
    status: 200,
    contentType: "text/event-stream",
    headers: { "X-Accel-Buffering": "no" },
  });
});
