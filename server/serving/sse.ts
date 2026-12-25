/**
 * Server-Sent Events live news stream (`GET /api/news`) built on Effect
 * `Stream` + `Sse.encoder` over `PageSource`'s shared single-reading broadcaster.
 * The maintainer chose a held stream over tabs that poll.
 *
 * A reading that fails breaks the stream off rather than ending it. The tab reopens the
 * stream either way, but after a break it also asks for state at once, whose answer
 * names the fault.
 */
import { Bytes, Deferred, Duration, Effect, Stream } from "effect";
import { Sse } from "effect/encoding";
import { HttpServerResponse } from "effect/http";
import { PRESENCE_CACHE_TTL } from "../agents/presence";
import type { PageRequestContext } from "./context";
import { CACHE_CONTROL } from "./delivery";
import { pagesReading } from "./listing-publisher";
import type { NewsPushEvent, PageSourceError } from "./page-source";

const PRESENCE_CACHE_MS = Duration.toMillis(PRESENCE_CACHE_TTL);

const SSE_HEADERS = {
  "Cache-Control": `${CACHE_CONTROL}, no-transform`,
  "X-Accel-Buffering": "no",
} as const;

const textEncoder = new TextEncoder();
const KEEPALIVE_FRAME = textEncoder.encode(":\n\n");

const encodeEventFrame = (event: string, data: string): Uint8Array =>
  textEncoder.encode(Sse.encoder.write({ _tag: "Event", event, id: undefined, data }));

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
    frames.push(encodeEventFrame(name, data));
  }
  return { frames, told };
};

/**
 * Build an SSE response for `ctx`. Snapshot/preview/publication sources return
 * one reading frame and close cleanly; live sources subscribe to the shared
 * broadcaster before taking their initial reading so writes landing during
 * connect are never missed, emit zero-I/O keepalive comments when silent for
 * `PRESENCE_CACHE_MS`, and end with clean EOF on `ctx.shutdownSignal`.
 */
export const buildNewsResponse = Effect.fn("sse.buildNewsResponse")(function* (
  ctx: PageRequestContext,
  includePages: boolean,
): Effect.fn.Return<HttpServerResponse.HttpServerResponse, PageSourceError> {
  if (!ctx.source.writable) {
    const [reading, drafts] = yield* Effect.all([
      ctx.source.newsToken,
      ctx.source.drafts,
    ]);
    const first: Record<string, string> = {
      news: JSON.stringify({
        reading,
        drafts: { store: drafts.store, version: drafts.version },
      }),
      ...(includePages
        ? { pages: JSON.stringify({ reading: pagesReading([]), pages: [] }) }
        : {}),
    };
    const { frames } = encodeInitialFrames(first);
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
      const { frames: initialFrames, told } = encodeInitialFrames(initial);
      let emittedSinceTick = false;

      type StreamItem =
        | { readonly _tag: "push"; readonly push: NewsPushEvent }
        | { readonly _tag: "tick" }
        | { readonly _tag: "stop" };

      const pushStream: Stream.Stream<StreamItem> = updates.pipe(
        Stream.map((push): StreamItem => ({ _tag: "push", push })),
      );
      const keepaliveTicks: Stream.Stream<StreamItem> = Stream.tick(
        Duration.millis(PRESENCE_CACHE_MS),
      ).pipe(Stream.as<StreamItem>({ _tag: "tick" }));
      const stopSignal: Stream.Stream<StreamItem> = Stream.fromEffect(
        Deferred.await(ctx.shutdownSignal),
      ).pipe(Stream.as<StreamItem>({ _tag: "stop" }));

      const merged = Stream.merge(
        Stream.merge(pushStream, keepaliveTicks),
        stopSignal,
      ).pipe(Stream.takeWhile((item) => item._tag !== "stop"));

      const liveFrames = merged.pipe(
        Stream.mapEffect(
          (item): Effect.Effect<ReadonlyArray<Uint8Array>, PageSourceError> => {
            if (item._tag === "tick") {
              if (emittedSinceTick) {
                emittedSinceTick = false;
                return Effect.succeed([]);
              }
              return Effect.succeed([KEEPALIVE_FRAME]);
            }
            if (item._tag !== "push") return Effect.succeed([]);
            if (item.push._tag === "error") {
              return Effect.fail(item.push.error);
            }
            const { event, data } = item.push;
            if (told.get(event) === data) {
              return Effect.succeed([]);
            }
            told.set(event, data);
            emittedSinceTick = true;
            return Effect.succeed([encodeEventFrame(event, data)]);
          },
        ),
        Stream.flatMap((chunks) => Stream.fromIterable(chunks)),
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
