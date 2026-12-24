import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Database } from "bun:sqlite";
import {
  ConfigProvider,
  Deferred,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Path,
  Schema,
} from "effect";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { HARNESS_IDENTITY_ENV_VARS, SANDBOX_ENV_VARS } from "../platform/env";
import { FileLock } from "../platform/file-lock";
import { Leases } from "../platform/leases";
import { ProcessInfo } from "../platform/process-info";
import { StateHome } from "../storage/state-home";
import {
  antigravityHookContext,
  antigravityHookPayload,
  claudeCodePrompt,
  claudeCodeTurn,
  codexHookContext,
  detachedEnv,
  fitsHookContext,
  Harnesses,
  parseClaudeCodeEntered,
  parseCodexEntered,
  questionsTitle,
  scrubbedEnv,
  uncountedName,
  CLAUDE_CODE_SPEC,
} from "./harnesses/index";
import { ANTIGRAVITY_APP, type SessionLifecycle } from "./schemas";
import { Sessions } from "./sessions";

const makeSession = (overrides: Partial<SessionLifecycle> = {}): SessionLifecycle => ({
  id: "s1",
  generation: "gen-1",
  revision: 1,
  beganAt: "2026-12-24T00:00:00Z",
  endedAt: null,
  providerNamedTurns: false,
  owner: { kind: "pid", pid: process.pid },
  turn: { kind: "unstarted" },
  ...overrides,
});

const mockHttpLayer = (
  handler: (req: {
    readonly url: string;
    readonly body: unknown;
  }) =>
    | { readonly status: number; readonly body: string }
    | "network-error"
    | "stalled-body",
) =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.suspend(() => {
        let parsedBody: unknown = undefined;
        if (request.body._tag === "Uint8Array") {
          parsedBody = JSON.parse(new TextDecoder().decode(request.body.body));
        }
        const out = handler({ url: request.url, body: parsedBody });
        if (out === "network-error") {
          return Effect.fail(
            new HttpClientError.HttpClientError({
              reason: new HttpClientError.TransportError({
                request,
                cause: new Error("connection refused"),
              }),
            }),
          );
        }
        if (out === "stalled-body") {
          const stream = new ReadableStream<Uint8Array>({
            start() {
              // Never closes or enqueues, simulating a stalled HTTP body after 200 headers.
            },
          });
          return Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              new Response(stream, {
                status: 200,
                headers: { "Content-Type": "application/json" },
              }),
            ),
          );
        }
        return Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            new Response(out.body, {
              status: out.status,
              headers: { "Content-Type": "application/json" },
            }),
          ),
        );
      }),
    ),
  );

const DeadHttpLayer = mockHttpLayer(() => "network-error");

const makeTestLayer = (
  env: Record<string, string | undefined>,
  httpLayer: Layer.Layer<HttpClient.HttpClient> = DeadHttpLayer,
  procLayer: Layer.Layer<ProcessInfo> = Layer.orDie(
    ProcessInfo.layer.pipe(Layer.provide(BunServices.layer)),
  ),
) => {
  const envLayer = ConfigProvider.layer(ConfigProvider.fromEnvRecord(env));
  const stateLayer = StateHome.layer.pipe(Layer.provide(envLayer));
  const infra = Layer.mergeAll(
    stateLayer,
    FileLock.layer,
    Leases.layer,
    procLayer,
    httpLayer,
    envLayer,
  );
  const sessionsLayer = Sessions.layer.pipe(Layer.provideMerge(infra));
  return Harnesses.layer.pipe(
    Layer.provideMerge(sessionsLayer),
    Layer.provideMerge(BunServices.layer),
  );
};

describe("agents/harnesses", () => {
  it("handles pure naming, prompt-turn ordinals, hook formatting, entered-context parsing, and env scrubbing", () => {
    assert.strictEqual(uncountedName("🍃2 Fix the build"), "Fix the build");
    assert.strictEqual(uncountedName("🍃12 Ship notes"), "Ship notes");
    assert.strictEqual(uncountedName("🍃notanumber Title"), "🍃notanumber Title");
    assert.strictEqual(uncountedName("Plain title"), "Plain title");
    assert.strictEqual(questionsTitle("🍃2 Fix", 5), "🍃5 Fix");
    assert.strictEqual(questionsTitle("🍃2 Fix", 0), "Fix");

    assert.strictEqual(claudeCodePrompt("p1#3"), "p1");
    assert.strictEqual(claudeCodeTurn("p1", null), "p1");
    assert.strictEqual(
      claudeCodeTurn(
        "p1",
        makeSession({
          turn: {
            kind: "closed",
            id: "p1",
            openedAt: "2026-12-24T00:00:00Z",
            closedAt: "2026-12-24T00:01:00Z",
          },
        }),
      ),
      "p1#2",
    );
    assert.strictEqual(
      claudeCodeTurn(
        "p1",
        makeSession({
          turn: {
            kind: "closed",
            id: "p1#2",
            openedAt: "2026-12-24T00:00:00Z",
            closedAt: "2026-12-24T00:01:00Z",
          },
        }),
      ),
      "p1#3",
    );

    assert.isTrue(fitsHookContext(CLAUDE_CODE_SPEC, "short"));
    assert.isFalse(fitsHookContext(CLAUDE_CODE_SPEC, "x".repeat(10_000)));

    assert.deepStrictEqual(codexHookContext("Stop", "keep going"), {
      decision: "block",
      reason: "keep going",
    });
    assert.deepStrictEqual(antigravityHookContext("Stop", "continue turn"), {
      decision: "continue",
      reason: "continue turn",
    });
    assert.deepStrictEqual(antigravityHookContext("UserPromptSubmit", "hello"), {
      injectSteps: [{ systemMessage: { systemMessage: "hello" } }],
    });
    assert.deepStrictEqual(
      antigravityHookPayload({
        hookEventName: "PreInvocation",
        conversationId: "conv-1",
        invocationNum: 0,
      }),
      {
        hookEventName: "PreInvocation",
        conversationId: "conv-1",
        invocationNum: 0,
        session_id: "conv-1",
        hook_event_name: "UserPromptSubmit",
      },
    );
    assert.strictEqual(
      antigravityHookPayload({
        hookEventName: "PreInvocation",
        invocationNum: 2,
      })["hook_event_name"],
      "PostToolBatch",
    );
    assert.strictEqual(
      antigravityHookPayload({
        hookEventName: "Stop",
        terminationReason: "USER_CANCELED",
      })["hook_event_name"],
      "Interrupt",
    );

    assert.deepStrictEqual(
      parseClaudeCodeEntered([
        JSON.stringify({
          type: "hook_additional_context",
          attachment: { content: ["marker-1 body"] },
        }),
        JSON.stringify({ type: "other", attachment: { content: ["ignored"] } }),
      ]),
      ["marker-1 body"],
    );
    assert.deepStrictEqual(
      parseCodexEntered([
        JSON.stringify({
          payload: {
            type: "message",
            content: [{ text: "<hook_prompt>a &lt; b &amp; c</hook_prompt>" }],
          },
        }),
        JSON.stringify({
          payload: {
            type: "item_completed",
            item: { name: "leaf_delivery", output: "delivery text" },
          },
        }),
      ]),
      ["a < b & c", "delivery text"],
    );

    const mixedEnv = {
      PATH: "/usr/bin",
      CLAUDE_CODE_SESSION_ID: "cc-1",
      CLAUDE_PID: "123",
      CODEX_THREAD_ID: "cx-1",
      LEAF_AGENT: "Worker",
    };
    assert.deepStrictEqual(scrubbedEnv(mixedEnv), { PATH: "/usr/bin" });
    assert.deepStrictEqual(
      detachedEnv({ name: "codex", session: "cx-1", agent: "Codex" }, mixedEnv),
      {
        PATH: "/usr/bin",
        CODEX_THREAD_ID: "cx-1",
        LEAF_AGENT: "Worker",
      },
    );
  });

  it.live(
    "matches Python IDENTITY_VARIABLES and SANDBOX_REMEDIES in server/platform/env.ts",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const repoRoot = pathService.resolve(import.meta.dirname, "..", "..");
        const venvPython = pathService.join(repoRoot, ".venv", "bin", "python");
        const query =
          "import json; from leaf.base import harness, machine; " +
          "print(json.dumps({'identity': list(harness.IDENTITY_VARIABLES), 'sandbox': list(machine.SANDBOX_REMEDIES)}))";
        const command = (yield* fs.exists(venvPython))
          ? ChildProcess.make(venvPython, ["-P", "-c", query], { cwd: repoRoot })
          : ChildProcess.make(
              "uv",
              [
                "run",
                "-q",
                "--no-dev",
                "--project",
                repoRoot,
                "python",
                "-P",
                "-c",
                query,
              ],
              { cwd: repoRoot },
            );
        const raw = yield* spawner.string(command);
        const parsed = yield* Schema.decodeEffect(
          Schema.fromJsonString(
            Schema.Struct({
              identity: Schema.Array(Schema.String),
              sandbox: Schema.Array(Schema.String),
            }),
          ),
        )(raw);
        assert.deepStrictEqual([...HARNESS_IDENTITY_ENV_VARS], [...parsed.identity]);
        assert.deepStrictEqual([...SANDBOX_ENV_VARS], [...parsed.sandbox]);
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "ownerLives checks all 7 SessionOwner variants including Antigravity GetConversation (with 1.5s body timeout)",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-owners-" });

        const jobDir = pathService.join(dir, "job");
        yield* fs.makeDirectory(jobDir);
        yield* fs.writeFileString(pathService.join(jobDir, "state.json"), "{}");

        const appFile = pathService.join(dir, "app.json");
        yield* fs.writeFileString(
          appFile,
          JSON.stringify({ cliSessionId: "s-app", isArchived: false }),
        );
        const archivedAppFile = pathService.join(dir, "app-archived.json");
        yield* fs.writeFileString(
          archivedAppFile,
          JSON.stringify({ cliSessionId: "s-app", isArchived: true }),
        );

        const chatFile = pathService.join(dir, "rollout.jsonl");
        yield* fs.writeFileString(chatFile, "{}\n");

        const agyHttp = mockHttpLayer(({ body }) => {
          const id = (body as { conversationId?: string }).conversationId;
          if (id === "agy-live") {
            return {
              status: 200,
              body: JSON.stringify({
                annotations: { title: "Desktop chat", archived: false },
                state: { runState: "RUN_STATE_IDLE" },
              }),
            };
          }
          if (id === "agy-archived") {
            return {
              status: 200,
              body: JSON.stringify({ annotations: { archived: true } }),
            };
          }
          if (id === "agy-deleted") {
            return {
              status: 404,
              body: JSON.stringify({ code: "not_found" }),
            };
          }
          if (id === "agy-stalled-body") {
            return "stalled-body";
          }
          return { status: 404, body: "" };
        });

        yield* Effect.gen(function* () {
          const sessions = yield* Sessions;
          const harnesses = yield* Harnesses;

          assert.isFalse(
            yield* harnesses.ownerLives(
              { kind: "pid", pid: process.pid },
              makeSession({ endedAt: "2026-12-24T00:01:00Z" }),
              "s1",
            ),
          );
          assert.isFalse(
            yield* harnesses.ownerLives({ kind: "unowned" }, makeSession(), "s1"),
          );
          assert.isTrue(
            yield* harnesses.ownerLives(
              { kind: "pid", pid: process.pid },
              makeSession(),
              "s1",
            ),
          );
          assert.isFalse(
            yield* harnesses.ownerLives(
              { kind: "pid", pid: 999_999_999 },
              makeSession(),
              "s1",
            ),
          );
          assert.isTrue(
            yield* harnesses.ownerLives(
              { kind: "app-server", pid: process.pid },
              makeSession(),
              "s1",
            ),
          );
          assert.isTrue(
            yield* harnesses.ownerLives(
              { kind: "job", dir: jobDir },
              makeSession(),
              "s1",
            ),
          );
          assert.isFalse(
            yield* harnesses.ownerLives(
              { kind: "job", dir: pathService.join(dir, "missing-job") },
              makeSession(),
              "s1",
            ),
          );
          assert.isTrue(
            yield* harnesses.ownerLives(
              { kind: "app", recordPath: appFile },
              makeSession(),
              "s-app",
            ),
          );
          assert.isFalse(
            yield* harnesses.ownerLives(
              { kind: "app", recordPath: archivedAppFile },
              makeSession(),
              "s-app",
            ),
          );
          assert.isTrue(
            yield* harnesses.ownerLives(
              { kind: "codex-chat" },
              makeSession({ transcriptPath: chatFile }),
              "s-chat",
            ),
          );
          assert.isFalse(
            yield* harnesses.ownerLives(
              { kind: "codex-chat" },
              makeSession(),
              "s-chat",
            ),
          );

          for (const sid of [
            "agy-live",
            "agy-archived",
            "agy-deleted",
            "agy-cli",
            "agy-stalled-body",
          ]) {
            yield* sessions.setAntigravityEndpoint(sid, {
              address: "127.0.0.1:58802",
              token: "secret-tok",
              pid: process.pid,
            });
          }

          assert.isTrue(
            yield* harnesses.ownerLives(
              { kind: "antigravity", pid: process.pid },
              makeSession(),
              "agy-live",
            ),
          );
          assert.isFalse(
            yield* harnesses.ownerLives(
              { kind: "antigravity", pid: process.pid },
              makeSession(),
              "agy-archived",
            ),
          );
          assert.isFalse(
            yield* harnesses.ownerLives(
              { kind: "antigravity", pid: process.pid },
              makeSession(),
              "agy-deleted",
            ),
          );
          assert.isTrue(
            yield* harnesses.ownerLives(
              { kind: "antigravity", pid: process.pid },
              makeSession(),
              "agy-cli",
            ),
          );
          assert.isTrue(
            yield* harnesses.ownerLives(
              { kind: "antigravity", pid: process.pid },
              makeSession(),
              "agy-stalled-body",
            ),
          );
        }).pipe(Effect.provide(makeTestLayer({ XDG_STATE_HOME: dir }, agyHttp)));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "resolves sessionName, liveTurn, fromEnv, sidecarUrl (@67 compat), and Claude Code Unix socket nudge",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-h-full-" });
        const claudeConfig = pathService.join(dir, "claude");
        const codexHome = pathService.join(dir, "codex");
        const appData = pathService.join(dir, "agy-data");
        yield* fs.makeDirectory(pathService.join(claudeConfig, "sessions"), {
          recursive: true,
        });
        yield* fs.makeDirectory(codexHome, { recursive: true });
        yield* fs.makeDirectory(appData, { recursive: true });

        // Local Unix domain socket receiving a real Claude Code nudge frame.
        const sockPath = pathService.join(dir, "peer.sock");
        const received = yield* Deferred.make<string>();
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            let buf = "";
            return Bun.listen({
              unix: sockPath,
              socket: {
                data(_socket, chunk) {
                  buf += new TextDecoder().decode(chunk);
                },
                end() {
                  Deferred.doneUnsafe(received, Exit.succeed(buf));
                },
              },
            });
          }),
          (listener) => Effect.sync(() => listener.stop(true)),
        );

        yield* fs.writeFileString(
          pathService.join(claudeConfig, "sessions", `${process.pid}.json`),
          JSON.stringify({
            pid: process.pid,
            sessionId: "cc-1",
            status: "waiting",
            statusUpdatedAt: 1_700_000_000_000,
            name: "🍃3 Fix the build",
            messagingSocketPath: sockPath,
          }),
        );
        yield* fs.writeFileString(
          pathService.join(claudeConfig, "sessions", `${process.pid}.abc.key`),
          JSON.stringify({ peerToken: "peer-secret-1" }),
        );

        // Codex session index with rename + torn trailing line.
        yield* fs.writeFileString(
          pathService.join(codexHome, "session_index.jsonl"),
          '{"id": "cx-1", "thread_name": "First name"}\n' +
            '{"id": "cx-1", "thread_name": "Renamed thread"}\n' +
            '{"id": "cx-1", "thread_n',
        );

        // Antigravity SQLite summary database with active child conversation.
        const dbPath = pathService.join(appData, "conversation_summaries.db");
        const db = new Database(dbPath);
        db.run(`
          CREATE TABLE conversation_summaries (
            conversation_id TEXT PRIMARY KEY,
            parent_conversation_id TEXT,
            status TEXT NOT NULL DEFAULT '',
            not_fully_idle INTEGER NOT NULL DEFAULT 0,
            last_modified_time TEXT NOT NULL DEFAULT '',
            title TEXT NOT NULL DEFAULT ''
          )
        `);
        db.run("INSERT INTO conversation_summaries VALUES (?, NULL, ?, ?, ?, ?)", [
          "agy-cli",
          "CASCADE_RUN_STATUS_IDLE",
          1,
          "2026-12-24 02:00:00+00:00",
          "  CLI Summary Title  ",
        ]);
        db.run("INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?)", [
          "agy-child",
          "agy-cli",
          "CASCADE_RUN_STATUS_RUNNING",
          1,
          "2026-12-24 02:00:05+00:00",
          "Child Worker",
        ]);
        db.close();

        const fakeProc = Layer.succeed(
          ProcessInfo,
          ProcessInfo.of({
            pidAlive: (pid) => Effect.succeed(pid === process.pid),
            processInfo: () => Effect.succeed({ ppid: 1, name: "language_server" }),
            ancestry: () =>
              Effect.succeed([{ pid: process.pid, name: "language_server" }]),
            processArgv: () => Effect.succeed(["claude"]),
          }),
        );

        yield* Effect.gen(function* () {
          const home = yield* StateHome;
          const sessions = yield* Sessions;
          const harnesses = yield* Harnesses;

          // Compatible antigravity-app@67.json written as sidecars/leaf/state.mjs writes it!
          yield* ANTIGRAVITY_APP.write(home.antigravityAppPath, {
            pid: process.pid,
          });
          assert.strictEqual(
            yield* harnesses.sidecarUrl({
              name: "antigravity",
              session: "agy-cli",
              agent: "Antigravity",
            }),
            "sidecar://leaf/leaf/",
          );

          // fromEnv detects harness and honors LEAF_AGENT override.
          const detected = yield* harnesses.fromEnv;
          assert.isNotNull(detected);
          assert.strictEqual(detected!.name, "claude-code");
          assert.strictEqual(detected!.session, "cc-1");
          assert.strictEqual(detected!.agent, "Reviewer");

          // liveTurn for Claude Code (`waiting` -> `terminal`).
          const ccLive = yield* harnesses.liveTurn(detected!);
          assert.isNotNull(ccLive);
          assert.strictEqual(ccLive!.state, "terminal");

          // Nudge delivers auth + user NDJSON frames to Unix peer socket.
          const nudged = yield* harnesses.nudge(detected!, () => "leaf wake: hello", {
            title: "Wake",
          });
          assert.isTrue(nudged);
          const wire = yield* Deferred.await(received);
          const frames = wire
            .trim()
            .split("\n")
            .map((line) => JSON.parse(line) as Record<string, unknown>);
          assert.deepStrictEqual(frames[0], { type: "auth", token: "peer-secret-1" });
          assert.strictEqual(frames[1]!["session_id"], "cc-1");

          // Antigravity SQLite fallback reports busy because active child exists.
          yield* sessions.setAntigravityEndpoint("agy-cli", {
            address: "127.0.0.1:58802",
            token: "",
            pid: process.pid,
            appData,
          });
          const agyLive = yield* harnesses.liveTurn({
            name: "antigravity",
            session: "agy-cli",
            agent: "Antigravity",
          });
          assert.isNotNull(agyLive);
          assert.strictEqual(agyLive!.state, "busy");
          assert.strictEqual(
            yield* harnesses.sessionName(
              { harness: "antigravity", id: "agy-cli", generation: "g1" },
              null,
            ),
            "CLI Summary Title",
          );
          assert.strictEqual(
            yield* harnesses.sessionName(
              { harness: "claude-code", id: "cc-1", generation: "g1" },
              null,
            ),
            "Fix the build",
          );
          assert.strictEqual(
            yield* harnesses.sessionName(
              { harness: "codex", id: "cx-1", generation: "g1" },
              null,
            ),
            "Renamed thread",
          );
        }).pipe(
          Effect.provide(
            makeTestLayer(
              {
                XDG_STATE_HOME: dir,
                CLAUDE_CONFIG_DIR: claudeConfig,
                CODEX_HOME: codexHome,
                CLAUDE_CODE_SESSION_ID: "cc-1",
                CLAUDE_PID: String(process.pid),
                LEAF_AGENT: "Reviewer",
              },
              DeadHttpLayer,
              fakeProc,
            ),
          ),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
