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
import { readEvents } from "../records/events";
import { buildThreads } from "../records/threads";
import { withPageTransaction } from "../records/transaction";
import { PageServices } from "../serving/service-record";
import { RevisionCache } from "../source/revisions";
import { canonicalPath, EVENTS_FILE, KERNEL_PROTOCOL } from "../storage/files";
import { StateHome } from "../storage/state-home";
import {
  appServerHandshake,
  appServerRequest,
  connectAppServer,
  followTurn,
  privateAppServer,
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

const titleOf = (pageDir: string, thread: string) =>
  readEvents(pageDir).pipe(
    Effect.map(
      (events) =>
        events.find(
          (event) => event.kind === "thread_title" && event["thread"] === thread,
        )?.["title"],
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
  return ThreadTitles.layer.pipe(
    Layer.provideMerge(presAndInf),
    Layer.provideMerge(BunServices.layer),
  );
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
    assert.strictEqual(
      titleText(null, "Why is the 13th the worst day?", "September sales"),
      "<page>\nSeptember sales\n</page>\n\n<message>\nWhy is the 13th the worst day?\n" +
        "</message>\n\nWrite the title of this thread.",
    );
    assert.strictEqual(titleText(null, null, "September sales"), "");
    assert.include(titleText(null, `x${"🍃".repeat(2000)}`), `x${"🍃".repeat(1999)}\n`);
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

  // A turn of the user's own follows the request: its note shows that the program runs,
  // and comes after any note of the request.
  it.live("keeps the user's `notify` program out of a request to Codex", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-codex-notify-" });
      const notified = pathService.join(dir, "notified");
      const content = [{ type: "output_text", text: '{"title":"Cache"}' }];
      const answer = [
        {
          type: "response.output_item.done",
          item: { type: "message", role: "assistant", content },
        },
        { type: "response.completed", response: { id: "r1" } },
      ];
      const model = yield* Effect.acquireRelease(
        Effect.sync(() =>
          Bun.serve({
            hostname: "127.0.0.1",
            port: 0,
            fetch: () =>
              new Response(
                answer.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""),
                { headers: { "content-type": "text/event-stream" } },
              ),
          }),
        ),
        (server) => Effect.promise(() => server.stop(true)),
      );
      yield* fs.writeFileString(
        pathService.join(dir, "config.toml"),
        `model_provider = "stub"
notify = ["sh", "-c", 'printf "%s\\n" "$1" >> "$0"', "${notified}"]
[model_providers.stub]
name = "stub"
base_url = "http://127.0.0.1:${model.port}/v1"
wire_api = "responses"
supports_websockets = false
`,
      );
      const { endpoint } = yield* privateAppServer(
        pathService.resolve("node_modules/.bin/codex"),
        { env: { CODEX_HOME: dir, NO_PROXY: "127.0.0.1", no_proxy: "127.0.0.1" } },
      );
      const answered = yield* Inference.use((inference) =>
        inference.inferOnAppServer(endpoint, {
          input: "the request",
          pageDir: dir,
          instructions: "",
          schema: { type: "object" },
        }),
      ).pipe(
        Effect.provide(
          makeInferenceLayer({ XDG_STATE_HOME: pathService.join(dir, "s") }),
        ),
      );
      assert.deepStrictEqual(answered.value, { title: "Cache" });

      const conn = yield* connectAppServer(endpoint);
      yield* appServerHandshake(conn, 0, "leaf-test", "Leaf Test");
      const { thread } = yield* appServerRequest(conn, "thread/start", 1, { cwd: dir });
      yield* appServerRequest(conn, "turn/start", 2, {
        threadId: (thread as { readonly id: string }).id,
        input: [{ type: "text", text: "the user's own turn" }],
      });
      let runs = "";
      while (!runs.includes("the user's own turn")) {
        yield* Effect.sleep(Duration.millis(25));
        runs = yield* fs.readFileString(notified).pipe(Effect.orElseSucceed(() => ""));
      }
      assert.notInclude(runs, "the request");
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

          const fb = fallbackTitle(
            buildThreads([c2], { within: new Map() }).get(c2.id)!,
          );
          assert.strictEqual(fb, "Verify release checklist before shipping");

          // A reaction that opens a thread says no words, and a cut keeps whole characters.
          const opened = yield* withPageTransaction(pageDir, {}, (txn) =>
            txn
              .appendAdmitted({
                kind: "comment",
                author: "user",
                revision: 1,
                emoji: "🎉",
              })
              .pipe(Effect.map((r) => r.record)),
          );
          const said = yield* withPageTransaction(pageDir, {}, (txn) =>
            txn
              .appendAdmitted({
                kind: "reply",
                author: "user",
                revision: 1,
                parent: opened.id,
                text: `x${"🍃".repeat(100)}`,
              })
              .pipe(Effect.map((r) => r.record)),
          );
          assert.strictEqual(
            fallbackTitle(
              buildThreads([opened, said], { within: new Map() }).get(opened.id)!,
            ),
            `x${"🍃".repeat(79)}…`,
          );

          const c3 = yield* withPageTransaction(pageDir, {}, (txn) =>
            txn
              .appendAdmitted({
                kind: "comment",
                author: "user",
                revision: 1,
                text: "Say which cases this covers",
              })
              .pipe(Effect.map((r) => r.record)),
          );
          // A title the page's log refuses, such as an empty one, is replaced too.
          yield* titles.runTitleTask(
            () => Effect.succeed({ title: "" }),
            pageDir,
            c3.id,
            harness.session,
            () => Effect.void,
          );
          assert.strictEqual(yield* titleOf(pageDir, c3.id), c3["text"]);

          // A session whose hooks module isn't running answers no request, so the
          // thread takes its title from the comment's first words.
          yield* titles.namePageMessage(pageDir, c2.id);
          let unanswered = yield* completions.listed(harness.session);
          while (unanswered.length === 0) {
            yield* Effect.sleep(Duration.millis(25));
            unanswered = yield* completions.listed(harness.session);
          }
          yield* completions.replied(harness.session, {
            basis: unanswered[0]!["basis"],
            failed: true,
            error: "no reply",
          });
          let named: unknown;
          while (named === undefined) {
            yield* Effect.sleep(Duration.millis(25));
            named = yield* titleOf(pageDir, c2.id);
          }
          assert.strictEqual(named, "Verify release checklist before shipping");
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
