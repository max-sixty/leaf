/**
 * Native `@effect/vitest` tests for the Gate 0C vertical slice:
 * - Pure folds (`folds.ts`) tested synchronously without Effect.
 * - In-memory `HttpApiTest.groups` tests for `GET /api/state` and `POST /api/events`
 *   (including idempotent retry, attempt conflict, and protocol/init errors) plus
 *   in-memory `HttpRouter.toWebHandler` tests for malformed / excess-property payloads.
 * - Real `BunHttpServer` socket tests proving SSE `/api/news` delivery + heartbeats,
 *   concurrent requests, instant clean shutdown with open SSE clients, and full
 *   on-disk recovery after reopening the same page directory.
 */
import { BunHttpServer, BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Path,
  Scope,
  Stream,
} from "effect";
import * as Sse from "effect/encoding/Sse";
import { HttpRouter, HttpServer } from "effect/http";
import { HttpApiTest } from "effect/http-api";
import {
  attemptPayloadKey,
  buildThreads,
  parseEventLines,
  projectState,
  serializeEventLine,
} from "./folds.ts";
import {
  ShutdownSignal,
  SliceApi,
  SliceApiHandlersNoDeps,
  SliceRoutesNoDeps,
  serverBaseUrl,
  sliceBunServerLayer,
} from "./http.ts";
import { PageStore } from "./page-store.ts";
import {
  KERNEL_PROTOCOL,
  LAYER_FORMAT,
  decodeNewsPayloadSync,
  type CommentEvent,
  type StoredCommentEvent,
} from "./schema.ts";

const makeTestClient = HttpApiTest.groups(SliceApi, ["page"]);

describe("pure folds (server/slice/folds.ts)", () => {
  it("folds comment events into threads and deterministic reading tokens", () => {
    const events: ReadonlyArray<CommentEvent> = [
      {
        id: "a1b2c3d4",
        ts: "2026-01-01T00:00:00.000Z",
        author: "user",
        kind: "comment",
        seq: 1,
        attention: true,
        revision: 1,
        text: "First note",
        anchor: { element: "intro", quote: "Authored markup" },
        attempt: "attempt_0000000000000001",
      },
      {
        id: "deadbeef",
        ts: "2026-01-01T00:00:05.000Z",
        author: "user",
        kind: "comment",
        seq: 2,
        attention: true,
        revision: 1,
        text: "Page-level note",
      },
    ];

    const threads = buildThreads(events);
    assert.strictEqual(threads.length, 2);
    assert.strictEqual(threads[0]?.id, "a1b2c3d4");
    assert.deepStrictEqual(threads[0]?.anchor, {
      element: "intro",
      quote: "Authored markup",
    });
    assert.strictEqual(threads[1]?.anchor, null);

    const state = projectState(events);
    assert.strictEqual(state.protocol, KERNEL_PROTOCOL);
    assert.strictEqual(state.event_seq, 2);
    assert.strictEqual(state.reading, `p${KERNEL_PROTOCOL}:r1:s2:deadbeef`);
    assert.strictEqual(projectState([]).event_seq, 0);
    assert.strictEqual(projectState([]).reading, `p${KERNEL_PROTOCOL}:r1:s0:empty`);
  });

  it("serializes JSONL without seq, escapes line separators, and tolerates torn tails", () => {
    const stored: StoredCommentEvent = {
      id: "0123abcd",
      ts: "2026-01-01T00:00:00.000Z",
      author: "user",
      kind: "comment",
      attention: true,
      revision: 1,
      text: "line\u2028break\u2029and\u0085nel",
    };

    const line = serializeEventLine(stored);
    assert.isFalse(line.includes("\u2028"));
    assert.isFalse(line.includes("\u2029"));
    assert.isFalse(line.includes("\u0085"));
    assert.isFalse(line.includes('"seq"'));

    const parsed = parseEventLines(`${line}\n{"partial":`);
    assert.strictEqual(parsed.length, 1);
    assert.strictEqual(parsed[0]?.seq, 1);
    assert.strictEqual(parsed[0]?.text, stored.text);
  });

  it("matches attempt payloads regardless of revision for message kinds", () => {
    const a = attemptPayloadKey({
      kind: "comment",
      text: "Same words",
      attempt: "attempt_1234567890abcdef",
      anchor: { element: "intro", quote: "hello" },
    });
    const b = attemptPayloadKey({
      kind: "comment",
      text: "Same words",
      attempt: "attempt_1234567890abcdef",
      anchor: { quote: "hello", element: "intro" },
    });
    const c = attemptPayloadKey({
      kind: "comment",
      text: "Different words",
      attempt: "attempt_1234567890abcdef",
      anchor: { element: "intro", quote: "hello" },
    });
    assert.strictEqual(a, b);
    assert.notStrictEqual(a, c);
  });
});

describe("HttpApiTest.groups in-memory API", () => {
  it.live(
    "admits comments, handles idempotent retries, and rejects conflicting attempts",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const pageDir = yield* fs.makeTempDirectoryScoped({
          prefix: "leaf-slice-api-",
        });

        const appLayer = SliceApiHandlersNoDeps.pipe(
          Layer.provideMerge(PageStore.layerFor(pageDir)),
          Layer.provideMerge(BunHttpServer.layerHttpServices),
        );

        yield* Effect.gen(function* () {
          const store = yield* PageStore;
          const client = yield* makeTestClient;

          // Uninitialized directory fails with PageNotInitializedError (404).
          const beforeInit = yield* client.page.getState().pipe(Effect.flip);
          assert.strictEqual(beforeInit._tag, "PageNotInitializedError");

          yield* store.initialize();

          const initial = yield* client.page.getState();
          assert.strictEqual(initial.event_seq, 0);
          assert.strictEqual(initial.protocol, KERNEL_PROTOCOL);
          assert.strictEqual(initial.threads.length, 0);

          const attempt = "retry_attempt_0000000001";
          const first = yield* client.page.postEvent({
            payload: {
              kind: "comment",
              revision: 1,
              text: "Hello from HttpApiTest",
              anchor: { element: "intro", quote: "Authored markup" },
              attempt,
            },
          });
          assert.isTrue(first.ok);
          assert.isTrue(first.appended);
          assert.strictEqual(first.event.seq, 1);
          assert.strictEqual(first.event.author, "user");
          assert.isTrue(first.event.attention);
          assert.match(first.event.id, /^[0-9a-f]{8}$/);
          assert.strictEqual(first.state.event_seq, 1);

          // Idempotent retry with same attempt & payload returns existing record.
          const replay = yield* client.page.postEvent({
            payload: {
              kind: "comment",
              revision: 2,
              text: "Hello from HttpApiTest",
              anchor: { element: "intro", quote: "Authored markup" },
              attempt,
            },
          });
          assert.isFalse(replay.appended);
          assert.deepStrictEqual(replay.event, first.event);

          // Reusing the same attempt with different text fails with 409 AttemptConflictError.
          const conflict = yield* client.page
            .postEvent({
              payload: {
                kind: "comment",
                revision: 1,
                text: "Mutated text on same attempt",
                attempt,
              },
            })
            .pipe(Effect.flip);
          assert.strictEqual(conflict._tag, "AttemptConflictError");

          // Verify raw on-disk Leaf files: layer.json & events.jsonl (without seq).
          const layerRaw = yield* fs.readFileString(path.join(pageDir, "layer.json"));
          assert.deepStrictEqual(JSON.parse(layerRaw), {
            format: LAYER_FORMAT,
            packages: [],
          });

          const logRaw = yield* fs.readFileString(path.join(pageDir, "events.jsonl"));
          const lines = logRaw.trim().split("\n");
          assert.strictEqual(lines.length, 1);
          const storedRecord = JSON.parse(lines[0]!) as Record<string, unknown>;
          assert.isUndefined(storedRecord.seq);
          assert.strictEqual(storedRecord.id, first.event.id);
          assert.strictEqual(storedRecord.author, "user");
          assert.strictEqual(storedRecord.attention, true);

          // Incompatible layer.json protocol fails with 409 IncompatibleProtocolError.
          yield* fs.writeFileString(
            path.join(pageDir, "layer.json"),
            JSON.stringify({ format: "leaf-layer/999", packages: [] }),
          );
          const incompatible = yield* client.page.getState().pipe(Effect.flip);
          assert.strictEqual(incompatible._tag, "IncompatibleProtocolError");
        }).pipe(Effect.provide(appLayer));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("rejects malformed and excess-property payloads at the HTTP boundary", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pageDir = yield* fs.makeTempDirectoryScoped({
        prefix: "leaf-slice-bad-",
      });

      const webLayer = SliceRoutesNoDeps.pipe(
        Layer.provideMerge(PageStore.layerFor(pageDir)),
        Layer.provideMerge(ShutdownSignal.layer),
        Layer.provideMerge(BunHttpServer.layerHttpServices),
      );

      yield* PageStore.use((store) => store.initialize()).pipe(
        Effect.provide(PageStore.layerFor(pageDir)),
      );

      const { handler, dispose } = HttpRouter.toWebHandler(webLayer, {
        disableLogger: true,
      });

      try {
        const badPayloads: ReadonlyArray<Record<string, unknown>> = [
          // Empty text
          { kind: "comment", revision: 1, text: "" },
          // Wrong kind
          { kind: "reply", revision: 1, text: "nope" },
          // Attempt too short for kernel regex
          { kind: "comment", revision: 1, text: "hi", attempt: "short" },
          // Excess / forged server field (rejected by onExcessProperty: "error")
          { kind: "comment", revision: 1, text: "hi", author: "agent" },
          // Invalid anchor (neither element nor quote)
          { kind: "comment", revision: 1, text: "hi", anchor: {} },
        ];

        for (const body of badPayloads) {
          const response = yield* Effect.promise(() =>
            handler(
              new Request("http://slice.test/api/events", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify(body),
              }),
            ),
          );
          assert.strictEqual(
            response.status,
            400,
            `Expected 400 for payload ${JSON.stringify(body)}`,
          );
        }

        const stateRes = yield* Effect.promise(() =>
          handler(new Request("http://slice.test/api/state")),
        );
        assert.strictEqual(stateRes.status, 200);
        const state = (yield* Effect.promise(() => stateRes.json())) as {
          event_seq: number;
          threads: ReadonlyArray<unknown>;
        };
        assert.strictEqual(state.event_seq, 0);
        assert.strictEqual(state.threads.length, 0);
      } finally {
        yield* Effect.promise(dispose);
      }
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});

describe("real BunHttpServer socket lifecycle", () => {
  it.live(
    "streams SSE /api/news pushes & heartbeats, handles concurrent requests, shuts down cleanly, and recovers after restart",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pageDir = yield* fs.makeTempDirectoryScoped({
          prefix: "leaf-slice-bun-",
        });

        yield* PageStore.use((store) => store.initialize()).pipe(
          Effect.provide(PageStore.layerFor(pageDir)),
        );

        // Start server instance #1 in its own closable Scope.
        const server1Scope = yield* Scope.make();
        const server1Context = yield* Layer.buildWithScope(
          sliceBunServerLayer({
            pageDir,
            port: 0,
            heartbeatInterval: Duration.millis(80),
          }),
          server1Scope,
        );
        const server1 = yield* HttpServer.HttpServer.useSync((s) => s).pipe(
          Effect.provide(server1Context),
        );
        const { url } = serverBaseUrl(server1);

        // Open real SSE stream over TCP.
        const sseRes = yield* Effect.promise((signal) =>
          fetch(`${url}/api/news`, { signal }),
        );
        assert.strictEqual(sseRes.status, 200);
        assert.include(sseRes.headers.get("content-type") ?? "", "text/event-stream");
        assert.strictEqual(sseRes.headers.get("x-accel-buffering"), "no");

        const receivedNews: Array<{ reading: string; event_seq: number }> = [];
        const initialReady = yield* Deferred.make<void>();
        const heartbeatReady = yield* Deferred.make<void>();
        const seq3Ready = yield* Deferred.make<void>();

        const parser = Sse.makeParser((event) => {
          if (event._tag === "Event" && event.event === "news") {
            const payload = decodeNewsPayloadSync(event.data);
            receivedNews.push({
              reading: payload.reading,
              event_seq: payload.event_seq,
            });
            Deferred.doneUnsafe(initialReady, Exit.void);
            if (payload.event_seq === 3) {
              Deferred.doneUnsafe(seq3Ready, Exit.void);
            }
          }
        });

        const bodyStream = sseRes.body;
        assert.isNotNull(bodyStream);

        const sseReaderFiber = yield* Stream.fromReadableStream({
          evaluate: () => bodyStream!,
          onError: (cause) => cause,
        }).pipe(
          Stream.decodeText(),
          Stream.runForEach((chunk) =>
            Effect.sync(() => {
              if (chunk.includes(":\n\n")) {
                Deferred.doneUnsafe(heartbeatReady, Exit.void);
              }
              parser.feed(chunk);
            }),
          ),
          Effect.ignore,
          Effect.forkChild,
        );

        // Initial reading arrives immediately on connect + heartbeat comment arrives.
        yield* Effect.all([
          Deferred.await(initialReady),
          Deferred.await(heartbeatReady),
        ]).pipe(
          Effect.timeoutOrElse({
            duration: Duration.seconds(5),
            orElse: () =>
              Effect.die("Timed out waiting for initial SSE news and heartbeat"),
          }),
        );
        assert.strictEqual(receivedNews[0]?.event_seq, 0);

        // Fire concurrent POSTs and GETs while SSE is open.
        const postOne = (index: number) =>
          Effect.promise(async () => {
            const res = await fetch(`${url}/api/events`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                kind: "comment",
                revision: 1,
                text: `Concurrent comment ${index}`,
                attempt: `concurrent_attempt_${String(index).padStart(8, "0")}`,
              }),
            });
            assert.strictEqual(res.status, 200);
            return (await res.json()) as {
              event: CommentEvent;
              state: { event_seq: number; reading: string };
            };
          });

        const getState = Effect.promise(async () => {
          const res = await fetch(`${url}/api/state`);
          assert.strictEqual(res.status, 200);
          return (await res.json()) as { event_seq: number };
        });

        const [p1, p2, p3, stateA, stateB] = yield* Effect.all(
          [postOne(1), postOne(2), postOne(3), getState, getState],
          { concurrency: "unbounded" },
        );

        const seqs = [p1.event.seq, p2.event.seq, p3.event.seq].sort((a, b) => a - b);
        assert.deepStrictEqual(seqs, [1, 2, 3]);
        assert.isAtLeast(stateA.event_seq, 0);
        assert.isAtLeast(stateB.event_seq, 0);

        // SSE stream observes the tip seq=3 via FileSystem.watch.
        yield* Deferred.await(seq3Ready).pipe(
          Effect.timeoutOrElse({
            duration: Duration.seconds(5),
            orElse: () => Effect.die("Timed out waiting for SSE news push for seq=3"),
          }),
        );

        // Close server1Scope WHILE the SSE client is STILL open (no client abort!).
        // ShutdownSignal triggers before BunHttpServer's stop(), so teardown completes
        // well below gracefulShutdownTimeout (20s).
        yield* Scope.close(server1Scope, Exit.void).pipe(
          Effect.timeoutOrElse({
            duration: Duration.seconds(5),
            orElse: () => Effect.die("Server scope close hung with open SSE stream"),
          }),
        );
        // The SSE reader fiber finishes cleanly because the server closed the stream.
        yield* Fiber.await(sseReaderFiber);

        // Restart fresh server #2 on the SAME pageDir (ephemeral port avoids
        // @effect/platform-bun@4.2.1's `server.stop(false)` leaving idle in-process
        // HTTP/1.1 keep-alive sockets pointed at server #1's 503 fallback handler).
        const server2Scope = yield* Scope.make();
        try {
          const server2Context = yield* Layer.buildWithScope(
            sliceBunServerLayer({ pageDir, port: 0 }),
            server2Scope,
          );
          const server2 = yield* HttpServer.HttpServer.useSync((s) => s).pipe(
            Effect.provide(server2Context),
          );
          const { url: url2 } = serverBaseUrl(server2);

          const recoveredRes = yield* Effect.promise(() => fetch(`${url2}/api/state`));
          assert.strictEqual(recoveredRes.status, 200);
          const recovered = (yield* Effect.promise(() => recoveredRes.json())) as {
            event_seq: number;
            threads: ReadonlyArray<{ root: CommentEvent }>;
          };

          assert.strictEqual(recovered.event_seq, 3);
          assert.strictEqual(recovered.threads.length, 3);
          const texts = recovered.threads.map((t) => t.root.text).sort();
          assert.deepStrictEqual(texts, [
            "Concurrent comment 1",
            "Concurrent comment 2",
            "Concurrent comment 3",
          ]);
        } finally {
          yield* Scope.close(server2Scope, Exit.void);
        }
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
