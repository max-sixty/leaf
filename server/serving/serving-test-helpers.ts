/**
 * Shared no-op `WakeNotifier` layers, served-page helpers, in-process
 * `HttpEffect.toWebHandler` page app handles, and SSE stream helpers for
 * `PageServer` tests (excluded from plugin archive).
 */
import { BunHttpPlatform, BunServices } from "@effect/platform-bun";
import { assert } from "@effect/vitest";
import {
  Cause,
  ConfigProvider,
  Deferred,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Queue,
  Schema,
  type Scope,
  Stream,
} from "effect";
import { Sse } from "effect/encoding";
import { Headers, HttpEffect, HttpMiddleware, HttpServerRequest } from "effect/http";
import { expect } from "vitest";
import { LiveAgentsLayer } from "../agents/live-layer";
import {
  type TestEnv,
  type TestWorkspaceOptions,
  workspaceLayer,
  type Workspace,
} from "../agents/test-helpers";
import { capturePageSnapshot } from "../pages/snapshot";
import { cmdInit } from "../pages/vendoring";
import { activateSource } from "../records/activation";
import { readEvents } from "../records/events";
import { loadRevision } from "../source/revisions";
import { canonicalPath } from "../storage/files";
import {
  makePageHttpApp,
  type PageHttpApp,
  type StartPageServerOptions,
} from "./page-server";
import { type RuntimeSnapshot, ServingRuntime } from "./runtime";
import { WakeNotifier, type WakeNotifierService } from "./services";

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

/** Decode `value` against `schema`, refusing any excess properties. */
export const decodeStrict = <S extends Schema.Codec<unknown, unknown, never, never>>(
  schema: S,
  value: unknown,
): S["Type"] => Schema.decodeUnknownSync(schema, { onExcessProperty: "error" })(value);

export type { TestEnv };

export const agentsLayer = (env: TestEnv) =>
  LiveAgentsLayer.pipe(
    Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromEnvRecord(env))),
    Layer.provideMerge(BunServices.layer),
  );

let checkoutRuntimeSnapshot: Promise<RuntimeSnapshot> | undefined;

/**
 * `ServingRuntime` backed by a once-per-worker snapshot of this checkout's
 * immutable `browser/` and `packages/` assets, with fresh per-layer caches
 * bound to the caller's `FileSystem` and `Path`.
 */
export const SharedServingRuntimeLayer = Layer.effect(
  ServingRuntime,
  Effect.flatMap(
    Effect.promise(
      () =>
        (checkoutRuntimeSnapshot ??= Effect.runPromise(
          ServingRuntime.readSnapshot().pipe(Effect.provide(BunServices.layer)),
        )),
    ),
    (snapshot) => ServingRuntime.fromSnapshot(snapshot),
  ),
);

export const servingLayer = (env: TestEnv) =>
  Layer.mergeAll(SharedServingRuntimeLayer, NoopWakeLayer).pipe(
    Layer.provideMerge(agentsLayer(env)),
  );

/** Per-test `Workspace` + `servingLayer` (`SharedServingRuntimeLayer` + `NoopWakeLayer` + `LiveAgentsLayer`). */
export const servingWorkspaceLayer = (
  options?: TestWorkspaceOptions,
): Layer.Layer<Workspace | Layer.Success<ReturnType<typeof servingLayer>>> =>
  workspaceLayer((ws) => servingLayer(ws.env), options);

export type PageWebFetcher = (
  input: string,
  init?: RequestInit,
) => Effect.Effect<Response>;

const defaultWebFetch: PageWebFetcher = (input, init) =>
  Effect.promise(() => fetch(input, init));

/** Fetcher for either an in-process `PageAppHandle` or a live TCP `PageServerHandle`. */
export const fetchOf = (server: {
  readonly origin: string;
  readonly fetch?: PageWebFetcher | undefined;
}): PageWebFetcher => server.fetch ?? defaultWebFetch;

/** Bind a `PageHttpApp` as an in-process Web Fetch handler with loopback peer address (no TCP socket). */
export const makePageWebHandler = Effect.fn("test.makePageWebHandler")(function* (
  app: PageHttpApp,
  remoteAddress = "127.0.0.1",
): Effect.fn.Return<PageWebFetcher, never, Scope.Scope> {
  const platformCtx = yield* Layer.build(BunHttpPlatform.layer);
  const withPeer = HttpMiddleware.make((inner) =>
    Effect.updateService(inner, HttpServerRequest.HttpServerRequest, (req) =>
      req.modify({
        remoteAddress: Option.some(remoteAddress),
        ...(req.headers["host"] === undefined && URL.canParse(req.originalUrl)
          ? {
              headers: Headers.set(req.headers, "host", new URL(req.originalUrl).host),
            }
          : {}),
      }),
    ),
  );
  const handle = HttpEffect.toWebHandler(
    Effect.provideContext(withPeer(app), platformCtx),
  );
  return (input, init) => Effect.promise(() => handle(new Request(input, init)));
});

/**
 * Mount Leaf's `PageServer` in-process via `makePageHttpApp` + `HttpEffect.toWebHandler`
 * inside the caller's `Scope` (zero TCP sockets, clean SSE shutdown on scope exit).
 */
export const openPageApp = Effect.fn("test.openPageApp")(function* (
  options: StartPageServerOptions,
) {
  const built = yield* makePageHttpApp(options);
  yield* Effect.addFinalizer(() =>
    Deferred.succeed(built.shutdownSignal, undefined).pipe(Effect.ignore),
  );
  const handle = yield* makePageWebHandler(built.app);
  const origin = "http://127.0.0.1";
  return {
    ...built,
    origin,
    url: `${origin}${built.pageRoot}/?t=${built.token}`,
    fetch: handle,
  };
});

export type PageAppHandle = Effect.Success<ReturnType<typeof openPageApp>>;

/** Run `use` in a directory of its own, with `layer` built over a state home in it. */
export const inDirectory = <A, E, R, LE>(
  layer: (env: { readonly XDG_STATE_HOME: string }) => Layer.Layer<R, LE>,
  use: (
    dir: string,
    env: { readonly XDG_STATE_HOME: string },
  ) => Effect.Effect<A, E, R | Scope.Scope>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* canonicalPath(
      yield* fs.makeTempDirectoryScoped({ prefix: "leaf-serving-" }),
    );
    const env = { XDG_STATE_HOME: `${dir}/state` };
    return yield* use(dir, env).pipe(Effect.provide(layer(env)));
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer));

/** A page holding `body`, activated as its first revision. */
export const activatedPage = Effect.fn("test.activatedPage")(function* (
  dir: string,
  body = '<p id="p1">Body</p>',
) {
  const fs = yield* FileSystem.FileSystem;
  const pageDir = `${dir}/page`;
  yield* cmdInit(pageDir, { selected: [] });
  yield* fs.writeFileString(
    `${pageDir}/index.html`,
    `<!doctype html><html lang="en"><head><title>P</title></head><body><main>${body}</main></body></html>`,
  );
  assert.isNull((yield* activateSource(pageDir)).error);
  return pageDir;
});

/** Requests to one page's server or in-process app, each with the page's key unless `Cookie` says otherwise. */
export const requests = (server: {
  readonly origin: string;
  readonly pageRoot: string;
  readonly cookieName: string;
  readonly token: string;
  readonly fetch?: PageWebFetcher | undefined;
}) => {
  const send = fetchOf(server);
  const base = `${server.origin}${server.pageRoot}`;
  const headers = { Cookie: `${server.cookieName}=${server.token}` };
  const get = (path: string) => send(`${base}${path}`, { headers });
  /** The status and JSON a POST answers; `keyless` sends no key. */
  const post = (path: string, body: unknown, keyless = false) =>
    send(new URL(path, `${base}/`).href, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(keyless ? {} : headers) },
      body: JSON.stringify(body),
    }).pipe(
      Effect.flatMap((answer) =>
        Effect.promise(
          async () =>
            [answer.status, (await answer.json()) as Record<string, any>] as const,
        ),
      ),
    );
  /** Takes the next `freshness` frame an open tab hears at `/api/stream`. */
  const openNews = get("/api/stream").pipe(
    Effect.flatMap(({ body }) =>
      Stream.fromReadableStream({
        evaluate: () => body!,
        onError: (cause) => cause,
      }).pipe(
        Stream.decodeText(),
        Stream.pipeThroughChannel(Sse.decode()),
        Stream.filter(({ event }) => event === "freshness"),
        Stream.map(({ data }) => JSON.parse(data)),
        Stream.toQueue({ capacity: "unbounded" }),
      ),
    ),
    Effect.map((news) => Queue.take(news).pipe(Effect.timeout("10 seconds"))),
  );
  return { get, post, openNews };
};

export const servePage = (pageDir: string) =>
  openPageApp({ pageDir }).pipe(Effect.map((app) => requests(app)));

/** The page's first revision, served in-process as a read-only preview. */
export const servePreview = Effect.fn("test.servePreview")(function* (pageDir: string) {
  const { reading } = yield* loadRevision(pageDir, 1, yield* readEvents(pageDir));
  const snapshot = yield* capturePageSnapshot(pageDir, reading.document, 1, {
    url: "test",
  });
  return requests(
    yield* openPageApp({
      snapshot: snapshot.source,
      token: "preview-token",
    }),
  );
});
export interface SseEventFrame {
  readonly event: string;
  readonly data: string;
}

export const openSseReader = Effect.fn("test.openSseReader")(function* (
  url: string,
  headers?: Record<string, string>,
  send: PageWebFetcher = defaultWebFetch,
) {
  const res = yield* send(url, { headers });
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toContain("text/event-stream");

  const queue = yield* Stream.fromReadableStream({
    evaluate: () => res.body!,
    onError: (cause) => cause,
  }).pipe(
    Stream.decodeText(),
    Stream.pipeThroughChannel(Sse.decode()),
    Stream.map((ev): SseEventFrame => ({ event: ev.event, data: ev.data })),
    Stream.toQueue({ capacity: "unbounded" }),
  );

  const nextEvent = (
    expectedEvent?: string,
    timeoutMs = 15_000,
  ): Effect.Effect<SseEventFrame> =>
    Effect.gen(function* () {
      while (true) {
        const frame = yield* Queue.take(queue).pipe(
          Effect.catch((err) =>
            Cause.isDone(err)
              ? Effect.die(new Error("SSE stream closed before expected event"))
              : Effect.die(err),
          ),
        );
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
      while (true) {
        const done = yield* Queue.take(queue).pipe(
          Effect.as(false),
          Effect.catch((err) =>
            Cause.isDone(err) ? Effect.succeed(true) : Effect.die(err),
          ),
        );
        if (done) return true;
      }
    }).pipe(
      Effect.timeoutOption(Duration.millis(timeoutMs)),
      Effect.map(Option.getOrElse(() => false)),
    );

  return { headers: res.headers, nextEvent, waitClosed };
});

export const readNewsSnapshot = (
  url: string,
  headers?: Record<string, string>,
  send: PageWebFetcher = defaultWebFetch,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const sse = yield* openSseReader(url, headers, send);
      const count = url.includes("pages=1") ? 2 : 1;
      const out: Record<string, unknown> = {};
      for (let i = 0; i < count; i++) {
        const frame = yield* sse.nextEvent();
        out[frame.event] = JSON.parse(frame.data);
      }
      return out;
    }),
  );
