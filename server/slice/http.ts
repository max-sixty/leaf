/**
 * HTTP + SSE surface for the Gate 0C vertical slice.
 *
 * Combines:
 * - `effect/http-api` (`SliceApi`) for JSON endpoints (`GET /api/state`,
 *   `POST /api/events`) with closed payload validation (`onExcessProperty: "error"`),
 *   testable in-memory via `HttpApiTest.groups`.
 * - `effect/http` (`HttpRouter`) for `GET /` (served authored page + interactive
 *   comment UI + `EventSource("/api/news")`), `GET /favicon.ico`, and
 *   `GET /api/news` (SSE stream framed by `effect/encoding/Sse`, backed by
 *   `FileSystem.watch` with install-before-observe semantics, `Schedule.spaced`
 *   heartbeat comments, and clean shutdown on `Scope` close).
 */
import { BunHttpServer } from "@effect/platform-bun";
import {
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  Layer,
  Schedule,
  Stream,
} from "effect";
import * as Sse from "effect/encoding/Sse";
import { HttpRouter, HttpServer, HttpServerResponse } from "effect/http";
import {
  HttpApi,
  HttpApiBuilder,
  HttpApiEndpoint,
  HttpApiGroup,
} from "effect/http-api";
import { PageStore } from "./page-store.ts";
import {
  AttemptConflictError,
  IncompatibleProtocolError,
  InvalidEventError,
  PageNotInitializedError,
  PageStorageError,
  PostCommentRequest,
  PostCommentResponse,
  SliceState,
  encodeNewsPayloadSync,
} from "./schema.ts";

export class SliceApi extends HttpApi.make("leaf-slice")
  .add(
    HttpApiGroup.make("page").add(
      HttpApiEndpoint.get("getState", "/api/state", {
        success: SliceState,
        error: [PageNotInitializedError, IncompatibleProtocolError, PageStorageError],
      }),
      HttpApiEndpoint.post("postEvent", "/api/events", {
        payload: PostCommentRequest,
        success: PostCommentResponse,
        error: [
          AttemptConflictError,
          InvalidEventError,
          PageNotInitializedError,
          IncompatibleProtocolError,
          PageStorageError,
        ],
      }),
    ),
  )
  .annotate(HttpApi.PayloadParseOptions, { onExcessProperty: "error" }) {}

export const SliceApiHandlersNoDeps = HttpApiBuilder.group(
  SliceApi,
  "page",
  Effect.fn(function* (handlers) {
    const store = yield* PageStore;

    return handlers.handleAll({
      getState: () => store.readState,
      postEvent: ({ payload }) =>
        store.admitComment(payload).pipe(
          Effect.map(({ event, appended, state }) => ({
            ok: true as const,
            event,
            appended,
            state,
          })),
        ),
    });
  }),
);

export const SliceHttpConfig = Context.Reference<{
  readonly heartbeatInterval: Duration.Input;
}>("leaf/server/slice/SliceHttpConfig", {
  defaultValue: () => ({ heartbeatInterval: Duration.seconds(15) }),
});

/**
 * Coordinates graceful teardown of open SSE response streams before
 * `BunHttpServer` drains connections during scope close.
 */
export class ShutdownSignal extends Context.Service<
  ShutdownSignal,
  {
    readonly await: Effect.Effect<void>;
    readonly trigger: Effect.Effect<void>;
  }
>()("leaf/server/slice/ShutdownSignal") {
  static readonly layer = Layer.effect(
    ShutdownSignal,
    Effect.gen(function* () {
      const deferred = yield* Deferred.make<void>();
      return ShutdownSignal.of({
        await: Deferred.await(deferred),
        trigger: Deferred.succeed(deferred, undefined).pipe(Effect.asVoid),
      });
    }),
  );
}

const formatNewsData = (state: SliceState): string =>
  encodeNewsPayloadSync({
    reading: state.reading,
    event_seq: state.event_seq,
    drafts: { store: "slice", version: 0 },
  });

const SLICE_CLIENT_SNIPPET = `
<section id="lf-slice-panel" aria-label="Comments">
  <header>
    <h2>Comments</h2>
    <p id="lf-slice-status" data-sse-state="connecting" data-reading="" data-event-seq="0" data-news-count="0">
      Connecting…
    </p>
  </header>
  <form id="lf-comment-form">
    <label for="lf-comment-input">Comment on intro</label>
    <input id="lf-comment-input" name="text" type="text" autocomplete="off" required />
    <button id="lf-comment-submit" type="submit">Post comment</button>
  </form>
  <p id="lf-comment-error" role="alert" hidden></p>
  <ul id="lf-slice-threads"></ul>
</section>
<script type="module">
  const statusEl = document.getElementById("lf-slice-status");
  const formEl = document.getElementById("lf-comment-form");
  const inputEl = document.getElementById("lf-comment-input");
  const errorEl = document.getElementById("lf-comment-error");
  const listEl = document.getElementById("lf-slice-threads");

  let currentReading = "";
  let newsCount = 0;

  function renderState(state, via) {
    currentReading = state.reading;
    statusEl.dataset.reading = state.reading;
    statusEl.dataset.eventSeq = String(state.event_seq);
    statusEl.dataset.renderedVia = via;
    listEl.replaceChildren();
    for (const thread of state.threads) {
      const item = document.createElement("li");
      item.dataset.threadId = thread.id;
      item.dataset.seq = String(thread.root.seq);
      item.dataset.author = thread.root.author;
      if (thread.anchor?.element) {
        item.dataset.anchorElement = thread.anchor.element;
      }
      if (thread.anchor?.quote) {
        item.dataset.anchorQuote = thread.anchor.quote;
      }
      item.textContent = thread.root.text;
      listEl.append(item);
    }
  }

  async function refreshState(via) {
    const res = await fetch("/api/state", { cache: "no-store" });
    if (!res.ok) throw new Error("GET /api/state failed: " + res.status);
    const state = await res.json();
    renderState(state, via);
  }

  function randomAttempt() {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }

  const events = new EventSource("/api/news");
  events.addEventListener("open", () => {
    statusEl.dataset.sseState = "open";
    statusEl.textContent = "Live";
  });
  events.addEventListener("error", () => {
    statusEl.dataset.sseState = "error";
  });
  events.addEventListener("news", (event) => {
    const payload = JSON.parse(event.data);
    newsCount += 1;
    statusEl.dataset.newsCount = String(newsCount);
    statusEl.dataset.lastNewsReading = payload.reading;
    if (payload.reading !== currentReading) {
      void refreshState("sse");
    }
  });

  formEl.addEventListener("submit", async (event) => {
    event.preventDefault();
    const text = inputEl.value.trim();
    if (!text) return;
    errorEl.hidden = true;
    const introEl = document.getElementById("intro");
    const quote = introEl?.textContent?.trim();
    const body = {
      kind: "comment",
      revision: 1,
      text,
      attempt: randomAttempt(),
      ...(quote ? { anchor: { element: "intro", quote } } : {}),
    };
    const res = await fetch("/api/events", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      errorEl.textContent = "Post failed (" + res.status + ")";
      errorEl.hidden = false;
      return;
    }
    inputEl.value = "";
  });

  void refreshState("init");
</script>
`;

const injectSliceUi = (html: string): string =>
  html.includes("</body>")
    ? html.replace("</body>", `${SLICE_CLIENT_SNIPPET}</body>`)
    : `${html}${SLICE_CLIENT_SNIPPET}`;

const errorResponse = (
  error: PageNotInitializedError | IncompatibleProtocolError | PageStorageError,
): HttpServerResponse.HttpServerResponse => {
  const status =
    error._tag === "PageNotInitializedError"
      ? 404
      : error._tag === "IncompatibleProtocolError"
        ? 409
        : 500;
  return HttpServerResponse.jsonUnsafe(
    { _tag: error._tag, message: error.message },
    { status },
  );
};

export const SliceDocumentRoutes = HttpRouter.use(
  Effect.fn(function* (router) {
    const store = yield* PageStore;
    const shutdown = yield* ShutdownSignal;
    const { heartbeatInterval } = yield* SliceHttpConfig;

    yield* router.add("GET", "/", () =>
      store.readHtml.pipe(
        Effect.map((html) => HttpServerResponse.html(injectSliceUi(html))),
        Effect.catchTag(["PageNotInitializedError", "PageStorageError"], (error) =>
          Effect.succeed(errorResponse(error)),
        ),
      ),
    );

    yield* router.add("GET", "/favicon.ico", HttpServerResponse.empty({ status: 204 }));

    yield* router.add("GET", "/api/news", () =>
      Effect.gen(function* () {
        // First read runs inside the HTTP fault boundary so an uninitialized or
        // incompatible page returns a proper HTTP error instead of a broken stream.
        yield* store.readState;

        const sseBytes = Stream.unwrap(
          Effect.gen(function* () {
            const ready = yield* Deferred.make<void>();
            const watchQueue = yield* store
              .watchChanges({
                onReady: () => {
                  Deferred.doneUnsafe(ready, Exit.void);
                },
              })
              .pipe(Stream.toQueue({ capacity: 16 }));
            yield* Deferred.await(ready);

            const triggers = Stream.concat(
              Stream.make(undefined),
              Stream.fromQueue(watchQueue).pipe(Stream.as(undefined)),
            );

            const newsFrames = triggers.pipe(
              Stream.mapEffect(() => store.readState),
              Stream.changesWith((prev, next) => prev.reading === next.reading),
              Stream.map((state): Sse.Event => ({
                _tag: "Event",
                event: "news",
                id: undefined,
                data: formatNewsData(state),
              })),
              Stream.pipeThroughChannel(Sse.encode()),
            );

            const heartbeats = Stream.fromSchedule(
              Schedule.spaced(heartbeatInterval),
            ).pipe(Stream.map(() => ":\n\n"));

            return Stream.merge(newsFrames, heartbeats, {
              haltStrategy: "left",
            });
          }),
        ).pipe(Stream.interruptWhen(shutdown.await), Stream.encodeText);

        return HttpServerResponse.stream(sseBytes, {
          contentType: "text/event-stream",
          headers: {
            "cache-control": "no-cache",
            "x-accel-buffering": "no",
          },
        });
      }).pipe(
        Effect.catchTag(
          ["PageNotInitializedError", "IncompatibleProtocolError", "PageStorageError"],
          (error) => Effect.succeed(errorResponse(error)),
        ),
      ),
    );
  }),
);

export const SliceApiRoutesNoDeps = HttpApiBuilder.layer(SliceApi).pipe(
  Layer.provide(SliceApiHandlersNoDeps),
);

export const SliceRoutesNoDeps = Layer.mergeAll(
  SliceApiRoutesNoDeps,
  SliceDocumentRoutes,
);

/**
 * Registers the SSE shutdown trigger AFTER `HttpRouter.serve` registers
 * `BunHttpServer`'s stop finalizer so LIFO scope teardown closes open SSE
 * streams first and `server.stop()` finishes immediately.
 */
const TriggerShutdownBeforeStop = Layer.effectDiscard(
  Effect.gen(function* () {
    const shutdown = yield* ShutdownSignal;
    yield* Effect.addFinalizer(() => shutdown.trigger);
  }),
);

export interface SliceBunServerOptions {
  readonly pageDir: string;
  readonly hostname?: string;
  readonly port?: number;
  readonly heartbeatInterval?: Duration.Input;
}

export const sliceBunServerLayer = (options: SliceBunServerOptions) => {
  const bunServer = BunHttpServer.layer({
    hostname: options.hostname ?? "127.0.0.1",
    port: options.port ?? 0,
  });

  const shared = Layer.mergeAll(
    ShutdownSignal.layer,
    PageStore.layerFor(options.pageDir),
    Layer.succeed(SliceHttpConfig, {
      heartbeatInterval: options.heartbeatInterval ?? Duration.seconds(15),
    }),
  );

  const served = HttpRouter.serve(SliceRoutesNoDeps, {
    disableLogger: true,
    disableListenLog: true,
  });

  return TriggerShutdownBeforeStop.pipe(
    Layer.provideMerge(served),
    Layer.provideMerge(shared),
    Layer.provideMerge(bunServer),
  );
};

export const serverBaseUrl = (
  server: HttpServer.HttpServer["Service"],
): {
  readonly url: string;
  readonly port: number;
} => {
  const address = server.address;
  if (address._tag === "UnixPathAddress") {
    throw new Error(`Expected TCP address, received unix socket ${address.path}`);
  }
  return {
    url: HttpServer.formatAddress(address),
    port: address.port,
  };
};
