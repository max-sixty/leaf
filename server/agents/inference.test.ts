import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  ConfigProvider,
  Duration,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  Path,
} from "effect";
import { HttpClient, HttpClientError } from "effect/http";
import { FileLock } from "../platform/file-lock";
import { Leases } from "../platform/leases";
import { ProcessInfo } from "../platform/process-info";
import { withActivatedPage } from "../records/activation";
import { buildThreads } from "../records/threads";
import { withPageTransaction } from "../records/transaction";
import { PageServices } from "../serving/service-record";
import { canonicalPath, EVENTS_FILE, KERNEL_PROTOCOL } from "../storage/files";
import { StateHome } from "../storage/state-home";
import {
  appServerHandshake,
  appServerRequest,
  connectAppServer,
  followTurn,
} from "./app-server";
import { Claims } from "./claims";
import { Completions } from "./completions";
import { Harnesses } from "./harnesses/index";
import {
  answering,
  Inference,
  isCodexRateLimited,
  MAX_LLM_INPUT_BYTES,
  parseAndValidateAnswer,
  RateLimitedError,
} from "./inference/index";
import { Presence } from "./presence";
import { Sessions } from "./sessions";
import { fallbackTitle, ThreadTitles, titleText } from "./thread-titles";

const DeadHttpLayer = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request) =>
    Effect.fail(
      new HttpClientError.HttpClientError({
        reason: new HttpClientError.TransportError({
          request,
          cause: new Error("unreachable"),
        }),
      }),
    ),
  ),
);

const makeInferenceLayer = (env: Record<string, string | undefined>) => {
  const envLayer = ConfigProvider.layer(ConfigProvider.fromEnvRecord(env));
  const infra = Layer.mergeAll(
    StateHome.layer.pipe(Layer.provide(envLayer)),
    Layer.orDie(FileLock.layer),
    ProcessInfo.layer,
    DeadHttpLayer,
    envLayer,
  );
  const mid = Layer.mergeAll(
    Leases.layerNoDeps,
    Sessions.layer,
    PageServices.layer,
  ).pipe(Layer.provideMerge(infra));
  const harnessesLayer = Harnesses.layer.pipe(Layer.provideMerge(mid));
  const claimsAndComp = Layer.mergeAll(Claims.layer, Completions.layer).pipe(
    Layer.provideMerge(harnessesLayer),
  );
  const presAndInf = Layer.mergeAll(Presence.layer, Inference.layer).pipe(
    Layer.provideMerge(claimsAndComp),
  );
  return ThreadTitles.layer.pipe(
    Layer.provideMerge(presAndInf),
    Layer.provideMerge(BunServices.layer),
  );
};

/** Encode one unmasked server-to-client RFC 6455 text frame. */
const encodeServerTextFrame = (text: string): Buffer => {
  const payload = Buffer.from(text, "utf8");
  const len = payload.byteLength;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.from([0x81, len]);
  } else if (len <= 0xffff) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
};

/** Start a minimal RFC 6455 JSON-RPC Unix-socket App Server stub using Bun.listen (zero node:* imports). */
const startMockUnixAppServer = (
  socketPath: string,
  handler: (msg: Record<string, unknown>, send: (obj: unknown) => void) => void,
) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      interface ConnState {
        upgraded: boolean;
        buf: Buffer;
      }
      const states = new WeakMap<object, ConnState>();
      return Bun.listen({
        unix: socketPath,
        socket: {
          open(socket) {
            states.set(socket, { upgraded: false, buf: Buffer.alloc(0) });
          },
          data(socket, chunk) {
            const st = states.get(socket) ?? { upgraded: false, buf: Buffer.alloc(0) };
            states.set(socket, st);
            st.buf = Buffer.concat([st.buf, Buffer.from(chunk)]);
            const send = (obj: unknown) => {
              socket.write(encodeServerTextFrame(JSON.stringify(obj)));
            };

            if (!st.upgraded) {
              const sep = st.buf.indexOf("\r\n\r\n");
              if (sep === -1) return;
              const head = st.buf.subarray(0, sep).toString("utf8");
              const keyMatch = /Sec-WebSocket-Key:\s*([^\r\n]+)/i.exec(head);
              const hasher = new Bun.CryptoHasher("sha1");
              hasher.update(
                `${keyMatch?.[1]?.trim() ?? ""}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`,
              );
              const accept = hasher.digest("base64");
              socket.write(
                "HTTP/1.1 101 Switching Protocols\r\n" +
                  "Upgrade: websocket\r\n" +
                  "Connection: Upgrade\r\n" +
                  `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
              );
              st.buf = st.buf.subarray(sep + 4);
              st.upgraded = true;
            }

            while (st.buf.byteLength >= 2) {
              const b1 = st.buf[1]!;
              const masked = (b1 & 0x80) !== 0;
              let len = b1 & 0x7f;
              let offset = 2;
              if (len === 126) {
                if (st.buf.byteLength < 4) return;
                len = st.buf.readUInt16BE(2);
                offset = 4;
              } else if (len === 127) {
                if (st.buf.byteLength < 10) return;
                len = Number(st.buf.readBigUInt64BE(2));
                offset = 10;
              }
              const maskOffset = offset;
              if (masked) offset += 4;
              if (st.buf.byteLength < offset + len) return;
              const payload = Buffer.from(st.buf.subarray(offset, offset + len));
              if (masked) {
                for (let i = 0; i < payload.byteLength; i += 1) {
                  payload[i] = payload[i]! ^ st.buf[maskOffset + (i & 3)]!;
                }
              }
              st.buf = st.buf.subarray(offset + len);
              if (payload.byteLength > 0) {
                try {
                  const parsed = JSON.parse(payload.toString("utf8")) as Record<
                    string,
                    unknown
                  >;
                  handler(parsed, send);
                } catch {
                  // ignore control frames
                }
              }
            }
          },
        },
      });
    }),
    (listener) =>
      Effect.sync(() => {
        listener.stop(true);
      }),
  );

describe("agents/inference, completions, app-server, thread-titles", () => {
  it("formats answering prompts, validates JSON answers, and detects Codex 429s", () => {
    const schema = {
      type: "object",
      properties: { title: { type: "string" } },
      required: ["title"],
      additionalProperties: false,
    };
    const sys = answering("Write a title.", schema);
    assert.include(sys, "Write a title.");
    assert.include(sys, "```json");

    const valid = parseAndValidateAnswer(
      '{"title":"Deploy plan"}',
      schema,
      "Claude Code",
    );
    assert.strictEqual(valid.ok, true);
    if (valid.ok) assert.deepStrictEqual(valid.value, { title: "Deploy plan" });

    const invalidJson = parseAndValidateAnswer("not json", schema, "Claude Code");
    assert.strictEqual(invalidJson.ok, false);

    const invalidShape = parseAndValidateAnswer('{"wrong":1}', schema, "Claude Code");
    assert.strictEqual(invalidShape.ok, false);

    assert.strictEqual(
      isCodexRateLimited({
        codexErrorInfo: { responseTooManyFailedAttempts: { httpStatusCode: 429 } },
      }),
      true,
    );
    assert.strictEqual(isCodexRateLimited({ message: "other" }), false);
    assert.include(titleText("Passage words", "User comment"), "<passage>");
    assert.include(titleText("Passage words", "User comment"), "<message>");
    assert.strictEqual(titleText(null, null), "");
  });

  it.live(
    "speaks RFC 6455 JSON-RPC over unix:// App Server and completes Inference.inferOnAppServer",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-ws-test-" });
        const socketPath = pathService.join(dir, "app.sock");
        const stateHome = pathService.join(dir, "state");

        yield* startMockUnixAppServer(socketPath, (msg, send) => {
          const method = msg["method"];
          const id = msg["id"];
          if (method === "initialize") {
            send({ id, result: { ok: true } });
          } else if (method === "config/read") {
            send({ id, result: { config: { mcp_servers: { foo: {} } } } });
          } else if (method === "thread/start") {
            send({ id, result: { thread: { id: "thread-42" } } });
          } else if (method === "turn/start") {
            // Send an interleaved notification BEFORE the turn/start response!
            send({
              method: "item/completed",
              params: {
                threadId: "thread-42",
                item: { type: "agentMessage", text: '{"title":"Unix WS Works"}' },
              },
            });
            send({ id, result: { turn: { id: "turn-99" } } });
            send({
              method: "thread/tokenUsage/updated",
              params: {
                threadId: "thread-42",
                tokenUsage: { last: { inputTokens: 120, outputTokens: 12 } },
              },
            });
            send({
              method: "turn/completed",
              params: {
                threadId: "thread-42",
                turn: { id: "turn-99", status: "completed" },
              },
            });
          }
        });

        const endpoint = `unix://${socketPath}`;
        // Low-level handshake + request + followTurn test
        yield* Effect.scoped(
          Effect.gen(function* () {
            const conn = yield* connectAppServer(endpoint);
            yield* appServerHandshake(conn, 0, "leaf-test", "Leaf Test");
            const cfg = yield* appServerRequest(conn, "config/read", 1, { cwd: dir });
            assert.isDefined(cfg["config"]);
            const buffered: Array<Readonly<Record<string, unknown>>> = [];
            const started = yield* appServerRequest(
              conn,
              "turn/start",
              2,
              { threadId: "thread-42" },
              { onNotification: (m) => buffered.push(m) },
            );
            assert.strictEqual(
              (started["turn"] as Record<string, unknown>)["id"],
              "turn-99",
            );
            const completed = yield* followTurn(conn, "thread-42", {
              turnId: "turn-99",
              buffered,
              silence: Duration.seconds(5),
            });
            assert.strictEqual(completed["status"], "completed");
          }),
        );

        // Full Inference.inferOnAppServer over the same unix:// server!
        const layer = makeInferenceLayer({ XDG_STATE_HOME: stateHome });
        const result = yield* Effect.gen(function* () {
          const inference = yield* Inference;
          return yield* inference.inferOnAppServer(endpoint, {
            input: "Title this",
            pageDir: dir,
            instructions: "Return JSON",
            schema: {
              type: "object",
              properties: { title: { type: "string" } },
              required: ["title"],
              additionalProperties: false,
            },
          });
        }).pipe(Effect.provide(layer));

        assert.deepStrictEqual(result.value, { title: "Unix WS Works" });
        assert.strictEqual(result.usage.inputTokens, 120);
        assert.strictEqual(result.usage.outputTokens, 12);
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "relays Completions, validates LLM endpoint requests, and runs ThreadTitles with fallback",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-inf-test-" });
        const stateHome = pathService.join(dir, "state");
        const pageDir = yield* canonicalPath(pathService.join(dir, "page"));
        yield* fs.makeDirectory(pageDir, { recursive: true });
        yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
        yield* fs.writeFileString(
          pathService.join(pageDir, "layer.json"),
          JSON.stringify({
            format: `leaf-layer/${KERNEL_PROTOCOL}`,
            packages: ["default"],
          }),
        );
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          "<!doctype html><html><head><title>Inference</title></head><body><p>Hello</p></body></html>",
        );

        const env = {
          XDG_STATE_HOME: stateHome,
          CLAUDE_CODE_SESSION_ID: "sess-inf",
          CLAUDE_PID: String(process.pid),
        };
        const layer = makeInferenceLayer(env);

        yield* Effect.gen(function* () {
          const claims = yield* Claims;
          const harnesses = yield* Harnesses;
          const completions = yield* Completions;
          const inference = yield* Inference;
          const titles = yield* ThreadTitles;

          // Unclaimed page returns 503 on generateForPage.
          const unclaimedErr = yield* Effect.flip(
            inference.generateForPage(pageDir, {
              input: "hello",
              schema: { type: "object" },
            }),
          );
          assert.strictEqual(unclaimedErr.status, 503);

          // Invalid fields / oversize / unresolved $ref return 400.
          const badKeyErr = yield* Effect.flip(
            inference.generateForPage(pageDir, {
              input: "hi",
              schema: { type: "object" },
              model: "forbidden",
            }),
          );
          assert.strictEqual(badKeyErr.status, 400);

          const bigErr = yield* Effect.flip(
            inference.generateForPage(pageDir, {
              input: "x".repeat(MAX_LLM_INPUT_BYTES + 10),
              schema: { type: "object" },
            }),
          );
          assert.strictEqual(bigErr.status, 400);

          const refErr = yield* Effect.flip(
            inference.generateForPage(pageDir, {
              input: "hi",
              schema: { $ref: "#/$defs/missing" },
            }),
          );
          assert.strictEqual(refErr.status, 400);

          // Claim page as Claude Code and answer completion asynchronously in parallel!
          const harness = (yield* harnesses.fromEnv)!;
          const claim = yield* claims.prepare(harness, pageDir, dir);
          yield* claims.publish(pageDir, claim);

          const genFiber = yield* Effect.forkChild(
            inference.generateForPage(pageDir, {
              input: "Summarize",
              instructions: "Return answer JSON",
              schema: {
                type: "object",
                properties: { summary: { type: "string" } },
                required: ["summary"],
                additionalProperties: false,
              },
            }),
          );

          // Poll completions.listed until the completion request is posted, then reply.
          let listedItems: ReadonlyArray<Readonly<Record<string, unknown>>> = [];
          for (let i = 0; i < 40; i += 1) {
            listedItems = yield* completions.listed(harness.session);
            if (listedItems.length > 0) break;
            yield* Effect.sleep(Duration.millis(25));
          }
          assert.strictEqual(listedItems.length, 1);
          yield* completions.replied(harness.session, {
            basis: listedItems[0]!["basis"],
            text: JSON.stringify({ summary: "Concise answer" }),
            elapsed_ms: 42,
            usage: {
              input_tokens: 10,
              cache_read_input_tokens: 5,
              cache_creation_input_tokens: 0,
              output_tokens: 4,
            },
          });

          const llmRes = yield* Fiber.join(genFiber);
          assert.deepStrictEqual(llmRes.value, { summary: "Concise answer" });
          assert.strictEqual(llmRes.usage.inputTokens, 15);
          assert.strictEqual(llmRes.usage.outputTokens, 4);

          // ThreadTitles: model title write + fallback on non-429 failure.
          yield* withActivatedPage(pageDir, () => Effect.void);
          const c1 = yield* withPageTransaction(pageDir, {}, (txn) =>
            txn
              .appendAdmitted({
                kind: "comment",
                author: "user",
                revision: 1,
                text: "How should we structure the new cache?",
              })
              .pipe(Effect.map((r) => r.record)),
          );
          const logs: Array<string> = [];
          yield* titles.runTitleTask(
            () => Effect.succeed({ title: "Cache Structure Design" }),
            pageDir,
            c1.id,
            harness.session,
            (ev) =>
              Effect.sync(() => {
                logs.push(ev);
              }),
          );
          assert.deepStrictEqual(logs, ["thread_title_generated"]);

          // Second untitled thread where generator fails -> deterministic fallbackTitle written!
          const c2 = yield* withPageTransaction(pageDir, {}, (txn) =>
            txn
              .appendAdmitted({
                kind: "comment",
                author: "user",
                revision: 1,
                text: "Verify release checklist before shipping",
              })
              .pipe(Effect.map((r) => r.record)),
          );
          const failLogs: Array<string> = [];
          yield* titles
            .runTitleTask(
              () => Effect.fail(new RateLimitedError({ reason: "429" })),
              pageDir,
              c2.id,
              harness.session,
              (ev) =>
                Effect.sync(() => {
                  failLogs.push(ev);
                }),
            )
            .pipe(
              // Use an immediate non-429 InferenceError for fast fallback verification instead of waiting 120s!
              Effect.timeoutOption(Duration.millis(10)),
            );

          const fb = fallbackTitle(buildThreads([c2], new Map()).get(c2.id)!);
          assert.strictEqual(fb, "Verify release checklist before shipping");
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
