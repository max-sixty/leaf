/**
 * Shared no-op `WakeNotifier` / `HandoverRunner` layers, served-page helpers,
 * and SSE stream helpers for live `PageServer` tests (excluded from plugin archive).
 */
import { BunServices } from "@effect/platform-bun";
import { assert } from "@effect/vitest";
import {
  ConfigProvider,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Queue,
  type Scope,
  Stream,
} from "effect";
import { Sse } from "effect/encoding";
import { expect } from "vitest";
import { LiveAgentsLayer } from "../agents/live-layer";
import { capturePageSnapshot } from "../pages/snapshot";
import { cmdInit } from "../pages/vendoring";
import { activateSource } from "../records/activation";
import { readEvents } from "../records/events";
import { loadRevision } from "../source/revisions";
import { canonicalPath } from "../storage/files";
import { startPageServer } from "./page-server";
import { ServingRuntime } from "./runtime";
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

export type TestEnv = Readonly<Record<string, string | undefined>>;

export const agentsLayer = (env: TestEnv) =>
  LiveAgentsLayer.pipe(
    Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromEnvRecord(env))),
    Layer.provideMerge(BunServices.layer),
  );

export const servingLayer = (env: TestEnv) =>
  Layer.mergeAll(ServingRuntime.layer, NoopWakeLayer, UnreadHandoverLayer).pipe(
    Layer.provideMerge(agentsLayer(env)),
  );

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

/** Requests to one page's server, each with the page's key unless `Cookie` says otherwise. */
const requests = (server: {
  readonly origin: string;
  readonly pageRoot: string;
  readonly cookieName: string;
  readonly token: string;
}) => {
  const base = `${server.origin}${server.pageRoot}`;
  const headers = { Cookie: `${server.cookieName}=${server.token}` };
  const get = (path: string) =>
    Effect.promise(() => fetch(`${base}${path}`, { headers }));
  /** The status and JSON a POST answers; `keyless` sends no key. */
  const post = (path: string, body: unknown, keyless = false) =>
    Effect.promise(async () => {
      const answer = await fetch(new URL(path, `${base}/`), {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(keyless ? {} : headers) },
        body: JSON.stringify(body),
      });
      return [answer.status, (await answer.json()) as Record<string, any>] as const;
    });
  /** Takes the next `news` frame an open tab hears at `/api/news`. */
  const openNews = get("/api/news").pipe(
    Effect.flatMap(({ body }) =>
      Stream.fromReadableStream({
        evaluate: () => body!,
        onError: (cause) => cause,
      }).pipe(
        Stream.decodeText(),
        Stream.pipeThroughChannel(Sse.decode()),
        Stream.filter(({ event }) => event === "news"),
        Stream.map(({ data }) => JSON.parse(data)),
        Stream.toQueue({ capacity: "unbounded" }),
      ),
    ),
    Effect.map((news) => Queue.take(news).pipe(Effect.timeout("10 seconds"))),
  );
  return { get, post, openNews };
};

export const servePage = (pageDir: string) =>
  startPageServer({ mode: "live", pageDir }).pipe(Effect.map(requests));

/** The page's first revision, served as a read-only preview. */
export const servePreview = Effect.fn("test.servePreview")(function* (pageDir: string) {
  const { reading } = yield* loadRevision(pageDir, 1, yield* readEvents(pageDir));
  const snapshot = yield* capturePageSnapshot(pageDir, reading.document, 1, {
    url: "test",
  });
  return requests(
    yield* startPageServer({
      mode: "preview",
      snapshot: snapshot.sourceInput,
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
