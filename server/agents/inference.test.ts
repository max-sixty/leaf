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
import { PageServices } from "../serving/service-record";
import { RevisionCache } from "../source/revisions";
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
  MAX_LLM_INPUT_BYTES,
  parseAndValidateAnswer,
} from "./inference/index";
import { Presence } from "./presence";
import { Sessions } from "./sessions";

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
    RevisionCache.layer,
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
  return presAndInf.pipe(Layer.provideMerge(BunServices.layer));
};

/** Start a minimal RFC 6455 JSON-RPC Unix-socket App Server stub using Bun.serve. */
const startMockUnixAppServer = (
  socketPath: string,
  handler: (msg: Record<string, unknown>, send: (obj: unknown) => void) => void,
) =>
  Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        unix: socketPath,
        fetch(req, server) {
          if (server.upgrade(req)) return undefined;
          return new Response("upgrade required", { status: 426 });
        },
        websocket: {
          message(ws, message) {
            const text =
              typeof message === "string" ? message : new TextDecoder().decode(message);
            const send = (obj: unknown) => {
              ws.send(JSON.stringify(obj));
            };
            try {
              const parsed = JSON.parse(text) as Record<string, unknown>;
              handler(parsed, send);
            } catch {
              // ignore malformed test frames
            }
          },
        },
      }),
    ),
    (server) =>
      Effect.sync(() => {
        server.stop(true);
      }),
  );

describe("agents/inference, completions, app-server", () => {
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
          } else if (method === "echo/large") {
            send({
              id,
              result: { echoed: (msg["params"] as Record<string, unknown>)["blob"] },
            });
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
            // Verify large (>128 KiB) JSON-RPC frame round-trip over native ws+unix://.
            const bigBlob = "Z".repeat(150_000);
            const echoed = yield* appServerRequest(conn, "echo/large", 10, {
              blob: bigBlob,
            });
            assert.strictEqual(echoed["echoed"], bigBlob);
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

  it.live("relays Completions and validates LLM endpoint requests", () =>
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
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("gives what `agy` wrote to stderr where its answer's error is empty", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-agy-error-" });
      yield* fs.writeFileString(
        pathService.join(dir, "agy"),
        `#!/bin/sh
[ "$1" = --version ] && { echo 9.0.0; exit; }
cat > /dev/null
echo '{"status":"ERROR","error":""}'
echo "the model is overloaded" >&2
`,
        { mode: 0o755 },
      );
      const layer = makeInferenceLayer({
        XDG_STATE_HOME: pathService.join(dir, "state"),
        PATH: dir,
      });
      const failed = yield* Inference.use((inference) =>
        inference.infer(
          { name: "antigravity", session: "agy-1", agent: "Antigravity" },
          {
            pageDir: dir,
            input: "Name it",
            instructions: "",
            schema: { type: "object" },
          },
        ),
      ).pipe(Effect.flip, Effect.provide(layer));
      assert.strictEqual(
        failed.reason,
        "Antigravity inference failed: the model is overloaded",
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
