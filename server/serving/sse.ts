/**
 * Server-Sent Events live news stream (`GET /api/news`) built on Effect
 * `Stream` + `Sse.encoder`.
 */
import { Bytes, Deferred, Duration, Effect, Stream } from "effect";
import { Sse } from "effect/encoding";
import { HttpServerResponse } from "effect/http";
import { PRESENCE_CACHE_TTL } from "../agents/presence";
import type { PageRequestContext } from "./context";
import { CACHE_CONTROL } from "./delivery";
import { pagesReading } from "./listing-publisher";
import type { PageSourceError } from "./page-source";

const PRESENCE_CACHE_MS = Duration.toMillis(PRESENCE_CACHE_TTL);

const SSE_HEADERS = {
  "Cache-Control": `${CACHE_CONTROL}, no-transform`,
  "X-Accel-Buffering": "no",
} as const;

const textEncoder = new TextEncoder();
const KEEPALIVE_FRAME = textEncoder.encode(":\n\n");

const readNewsReadings = Effect.fnUntraced(function* (
  ctx: PageRequestContext,
  includePages: boolean,
): Effect.fn.Return<Readonly<Record<string, string>>, PageSourceError> {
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

const encodeInitialFrames = (
  first: Readonly<Record<string, string>>,
): {
  readonly frames: Array<Uint8Array>;
  readonly told: Map<string, string>;
} => {
  const frames: Array<Uint8Array> = [];
  const told = new Map<string, string>();
  for (const [name, data] of Object.entries(first)) {
    told.set(name, data);
    frames.push(
      textEncoder.encode(
        Sse.encoder.write({ _tag: "Event", event: name, id: undefined, data }),
      ),
    );
  }
  return { frames, told };
};

/**
 * Build an SSE response for `ctx`. Snapshot/preview/publication sources return
 * one reading frame and close cleanly; live sources subscribe before taking
 * their initial reading so writes landing during startup are never missed,
 * stream changes + keepalive comments every `PRESENCE_CACHE_MS`, and end with
 * clean EOF on `ctx.shutdownSignal`.
 */
export const buildNewsResponse = Effect.fn("sse.buildNewsResponse")(function* (
  ctx: PageRequestContext,
  includePages: boolean,
): Effect.fn.Return<HttpServerResponse.HttpServerResponse, PageSourceError> {
  if (!ctx.source.writable) {
    const first = yield* readNewsReadings(ctx, includePages);
    const { frames } = encodeInitialFrames(first);
    return HttpServerResponse.uint8Array(Bytes.concat(frames), {
      status: 200,
      contentType: "text/event-stream",
      headers: SSE_HEADERS,
    });
  }

  const sseStream = Stream.unwrap(
    Effect.gen(function* () {
      const changes = yield* ctx.source.watchChanges(includePages);
      const first = yield* readNewsReadings(ctx, includePages);
      const { frames: initialFrames, told } = encodeInitialFrames(first);

      const heartbeats = Stream.tick(Duration.millis(PRESENCE_CACHE_MS)).pipe(
        Stream.as("tick" as const),
      );
      const stopSignal = Stream.fromEffect(Deferred.await(ctx.shutdownSignal)).pipe(
        Stream.as("stop" as const),
      );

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
    headers: SSE_HEADERS,
  });
});
