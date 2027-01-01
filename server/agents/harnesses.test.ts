import { BunHttpClient, BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Database } from "bun:sqlite";
import {
  DateTime,
  Deferred,
  Duration,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Path,
} from "effect";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { TestClock } from "effect/testing";
import {
  HARNESS_IDENTITY_ENV_VARS,
  HARNESS_SESSION_ENV_VARS,
  SANDBOX_ENV_VARS,
} from "../platform/env";
import { ProcessInfo } from "../platform/process-info";
import { StateHome } from "../storage/state-home";
import {
  detachedEnvOverlay,
  Harnesses,
  questionsTitle,
  SCRUBBED_IDENTITY_OVERLAY,
  uncountedName,
} from "./harnesses/index";
import {
  ANTIGRAVITY_ENDPOINT,
  LIFECYCLE_SUFFIX,
  type SessionLifecycle,
  STATE_SUFFIX,
} from "./schemas";
import { describedCall } from "./harnesses/claude-code";
import { Sessions } from "./sessions";
import { DeadHttpLayer, makeAgentTestLayer } from "./test-helpers";

const makeSession = (overrides: Partial<SessionLifecycle> = {}): SessionLifecycle => ({
  id: "s1",
  generation: "gen-1",
  revision: 1,
  beganAt: DateTime.makeUnsafe("2026-12-24T00:00:00Z"),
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

const makeTestLayer = (
  env: Record<string, string | undefined>,
  httpLayer: Layer.Layer<HttpClient.HttpClient> = DeadHttpLayer,
  procLayer?: Layer.Layer<ProcessInfo>,
) =>
  makeAgentTestLayer(env, {
    http: httpLayer,
    ...(procLayer ? { proc: procLayer } : {}),
  });

describe("agents/harnesses", () => {
  it("handles pure naming and env-scrub overlays", () => {
    assert.strictEqual(uncountedName("🍃2 Fix the build"), "Fix the build");
    assert.strictEqual(uncountedName("🍃12 Ship notes"), "Ship notes");
    assert.strictEqual(uncountedName("🍃notanumber Title"), "🍃notanumber Title");
    assert.strictEqual(uncountedName("Plain title"), "Plain title");
    assert.strictEqual(questionsTitle("🍃2 Fix", 5), "🍃5 Fix");
    assert.strictEqual(questionsTitle("🍃2 Fix", 0), "Fix");

    for (const variable of HARNESS_IDENTITY_ENV_VARS) {
      assert.isTrue(variable in SCRUBBED_IDENTITY_OVERLAY);
      assert.isUndefined(SCRUBBED_IDENTITY_OVERLAY[variable]);
    }
    const codexOverlay = detachedEnvOverlay({
      name: "codex",
      session: "cx-1",
      agent: "Codex",
    });
    assert.isTrue("CLAUDE_CODE_SESSION_ID" in codexOverlay);
    assert.isTrue("CLAUDE_PID" in codexOverlay);
    assert.isFalse("CODEX_THREAD_ID" in codexOverlay);
    assert.isFalse("LEAF_SESSION_ID" in codexOverlay);
  });

  it.live(
    "matches all registered harness specs in server/platform/env.ts without shelling out",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-h-env-" });
        yield* Effect.gen(function* () {
          const harnesses = yield* Harnesses;
          const names = [
            "claude-code",
            "codex",
            "pi",
            "antigravity",
            "t3-code",
          ] as const;
          const identity = [
            ...names.flatMap((n) => harnesses.spec(n)!.identityVariables),
            "LEAF_AGENT",
          ];
          const session = names.flatMap((n) => harnesses.spec(n)!.sessionVariables);
          assert.deepStrictEqual([...HARNESS_IDENTITY_ENV_VARS], identity);
          assert.deepStrictEqual([...HARNESS_SESSION_ENV_VARS], session);
          assert.deepStrictEqual(
            [...SANDBOX_ENV_VARS],
            ["SANDBOX_RUNTIME", "CODEX_SANDBOX", "CODEX_SANDBOX_NETWORK_DISABLED"],
          );
        }).pipe(Effect.provide(makeTestLayer({ XDG_STATE_HOME: dir })));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "ownerLives checks all 8 SessionOwner variants including Antigravity GetConversation (with 1.5s body timeout) and T3 Code statev2.sqlite",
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
          const harnesses = yield* Harnesses;

          assert.isFalse(
            yield* harnesses.ownerLives(
              { kind: "pid", pid: process.pid },
              makeSession({ endedAt: DateTime.makeUnsafe("2026-12-24T00:01:00Z") }),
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

          const home = yield* StateHome;
          const sessions = yield* Sessions;
          yield* ANTIGRAVITY_ENDPOINT.write(home.antigravityEndpointPath(process.pid), {
            address: "127.0.0.1:58802",
            token: "secret-tok",
            pid: process.pid,
          });
          for (const sid of [
            "agy-live",
            "agy-archived",
            "agy-deleted",
            "agy-cli",
            "agy-stalled-body",
          ]) {
            yield* sessions.ensure(sid, { kind: "antigravity", pid: process.pid });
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
              { kind: "antigravity", pid: 999_999_999 },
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
          const t3StateDir = pathService.join(dir, "t3", "userdata");
          yield* fs.makeDirectory(t3StateDir, { recursive: true });
          const t3Db = new Database(pathService.join(t3StateDir, "statev2.sqlite"));
          t3Db.run(
            "CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT PRIMARY KEY, title TEXT NOT NULL, archived_at TEXT, deleted_at TEXT)",
          );
          t3Db.run(
            "INSERT INTO orchestration_v2_projection_threads (thread_id, title, archived_at, deleted_at) VALUES (?, ?, ?, ?)",
            ["t3-live", "Live Thread", null, null],
          );
          t3Db.run(
            "INSERT INTO orchestration_v2_projection_threads (thread_id, title, archived_at, deleted_at) VALUES (?, ?, ?, ?)",
            ["t3-archived", "Archived Thread", "2026-12-24T00:00:00Z", null],
          );
          t3Db.run(
            "INSERT INTO orchestration_v2_projection_threads (thread_id, title, archived_at, deleted_at) VALUES (?, ?, ?, ?)",
            ["t3-deleted", "Deleted Thread", null, "2026-12-24T00:00:00Z"],
          );
          t3Db.close();

          assert.isTrue(
            yield* harnesses.ownerLives(
              { kind: "t3-code", stateDir: t3StateDir },
              makeSession(),
              "t3-live",
            ),
          );
          assert.isFalse(
            yield* harnesses.ownerLives(
              { kind: "t3-code", stateDir: t3StateDir },
              makeSession(),
              "t3-archived",
            ),
          );
          assert.isFalse(
            yield* harnesses.ownerLives(
              { kind: "t3-code", stateDir: t3StateDir },
              makeSession(),
              "t3-deleted",
            ),
          );
          assert.isFalse(
            yield* harnesses.ownerLives(
              { kind: "t3-code", stateDir: t3StateDir },
              makeSession(),
              "t3-missing",
            ),
          );
        }).pipe(Effect.provide(makeTestLayer({ XDG_STATE_HOME: dir }, agyHttp)));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.effect(
    "expires all 4 harness caches after 1 second so busy->idle, renames, archived conversations, and summary DB updates refresh",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-h-ttl-" });
        const claudeConfig = pathService.join(dir, "claude");
        const codexHome = pathService.join(dir, "codex");
        const appData = pathService.join(dir, "agy-data");
        yield* fs.makeDirectory(pathService.join(claudeConfig, "sessions"), {
          recursive: true,
        });
        yield* fs.makeDirectory(codexHome, { recursive: true });
        yield* fs.makeDirectory(appData, { recursive: true });

        const ccSessionFile = pathService.join(
          claudeConfig,
          "sessions",
          `${process.pid}.json`,
        );
        yield* fs.writeFileString(
          ccSessionFile,
          JSON.stringify({
            pid: process.pid,
            sessionId: "cc-ttl",
            status: "busy",
            statusUpdatedAt: 1_700_000_000_000,
            name: "Initial CC",
          }),
        );

        const codexIndex = pathService.join(codexHome, "session_index.jsonl");
        yield* fs.writeFileString(
          codexIndex,
          '{"id": "cx-ttl", "thread_name": "Initial Codex"}\n',
        );

        const dbPath = pathService.join(appData, "conversation_summaries.db");
        const initDb = new Database(dbPath);
        initDb.run(`
          CREATE TABLE conversation_summaries (
            conversation_id TEXT PRIMARY KEY,
            parent_conversation_id TEXT,
            status TEXT NOT NULL DEFAULT '',
            not_fully_idle INTEGER NOT NULL DEFAULT 0,
            last_modified_time TEXT NOT NULL DEFAULT '',
            title TEXT NOT NULL DEFAULT ''
          )
        `);
        initDb.run("INSERT INTO conversation_summaries VALUES (?, NULL, ?, ?, ?, ?)", [
          "agy-db",
          "CASCADE_RUN_STATUS_RUNNING",
          1,
          "2026-12-24 02:00:00+00:00",
          "Before DB Rename",
        ]);
        initDb.close();

        let agyArchived = false;
        let agyRunState = "RUN_STATE_RUNNING";
        const dynamicHttp = mockHttpLayer(({ body }) => {
          const id = (body as { conversationId?: string }).conversationId;
          if (id === "agy-rpc") {
            return {
              status: 200,
              body: JSON.stringify({
                annotations: { title: "RPC Chat", archived: agyArchived },
                state: {
                  runState: agyRunState,
                  updateTime: "2026-12-24T02:05:00Z",
                },
              }),
            };
          }
          return { status: 404, body: "" };
        });

        const fakeProc = Layer.mock(ProcessInfo)({
          pidAlive: (pid) => Effect.succeed(pid === process.pid),
          processInfo: () => Effect.succeed({ ppid: 1, name: "claude" }),
          ancestry: () => Effect.succeed([{ pid: process.pid, name: "claude" }]),
          processArgv: () => Effect.succeed(["claude"]),
        });

        yield* Effect.gen(function* () {
          const sessions = yield* Sessions;
          const harnesses = yield* Harnesses;

          const home = yield* StateHome;
          yield* ANTIGRAVITY_ENDPOINT.write(home.antigravityEndpointPath(process.pid), {
            address: "127.0.0.1:58802",
            token: "tok",
            pid: process.pid,
            appData,
          });
          for (const sid of ["agy-rpc", "agy-db"]) {
            yield* sessions.ensure(sid, { kind: "antigravity", pid: process.pid });
          }

          const ccHarness = {
            name: "claude-code" as const,
            session: "cc-ttl",
            agent: "Claude",
          };
          const agyRpcHarness = {
            name: "antigravity" as const,
            session: "agy-rpc",
            agent: "Antigravity",
          };
          const agyDbHarness = {
            name: "antigravity" as const,
            session: "agy-db",
            agent: "Antigravity",
          };

          // Initial cached reads.
          assert.strictEqual((yield* harnesses.liveTurn(ccHarness))?.state, "busy");
          assert.strictEqual(
            yield* harnesses.sessionName(
              { harness: "codex", id: "cx-ttl", generation: "g1" },
              null,
            ),
            "Initial Codex",
          );
          assert.strictEqual((yield* harnesses.liveTurn(agyRpcHarness))?.state, "busy");
          assert.isTrue(
            yield* harnesses.ownerLives(
              { kind: "antigravity", pid: process.pid },
              makeSession(),
              "agy-rpc",
            ),
          );
          assert.strictEqual((yield* harnesses.liveTurn(agyDbHarness))?.state, "busy");
          assert.strictEqual(
            yield* harnesses.sessionName(
              { harness: "antigravity", id: "agy-db", generation: "g1" },
              null,
            ),
            "Before DB Rename",
          );

          // Mutate all 4 backing sources underneath the 1s TTL caches.
          yield* fs.writeFileString(
            ccSessionFile,
            JSON.stringify({
              pid: process.pid,
              sessionId: "cc-ttl",
              status: "idle",
              statusUpdatedAt: 1_700_000_005_000,
              name: "Updated CC",
            }),
          );
          yield* fs.writeFileString(
            codexIndex,
            '{"id": "cx-ttl", "thread_name": "Updated Codex"}\n',
          );
          agyArchived = true;
          agyRunState = "RUN_STATE_IDLE";
          const updDb = new Database(dbPath);
          updDb.run(
            "UPDATE conversation_summaries SET status = ?, not_fully_idle = 0, title = ? WHERE conversation_id = ?",
            ["CASCADE_RUN_STATUS_IDLE", "After DB Rename", "agy-db"],
          );
          updDb.close();

          // Before 1s TTL expires, cached readings still hold.
          assert.strictEqual((yield* harnesses.liveTurn(ccHarness))?.state, "busy");
          assert.strictEqual(
            yield* harnesses.sessionName(
              { harness: "codex", id: "cx-ttl", generation: "g1" },
              null,
            ),
            "Initial Codex",
          );

          // Advance TestClock past 1s TTL -> all 4 caches refresh immediately!
          yield* TestClock.adjust(Duration.millis(1100));

          assert.strictEqual((yield* harnesses.liveTurn(ccHarness))?.state, "idle");
          assert.strictEqual(
            yield* harnesses.sessionName(
              { harness: "claude-code", id: "cc-ttl", generation: "g1" },
              null,
            ),
            "Updated CC",
          );
          assert.strictEqual(
            yield* harnesses.sessionName(
              { harness: "codex", id: "cx-ttl", generation: "g1" },
              null,
            ),
            "Updated Codex",
          );
          assert.strictEqual((yield* harnesses.liveTurn(agyRpcHarness))?.state, "idle");
          assert.isFalse(
            yield* harnesses.ownerLives(
              { kind: "antigravity", pid: process.pid },
              makeSession(),
              "agy-rpc",
            ),
          );
          assert.strictEqual((yield* harnesses.liveTurn(agyDbHarness))?.state, "idle");
          assert.strictEqual(
            yield* harnesses.sessionName(
              { harness: "antigravity", id: "agy-db", generation: "g1" },
              null,
            ),
            "After DB Rename",
          );

          // A session that hasn't said how it stands is still that session.
          yield* fs.writeFileString(
            ccSessionFile,
            JSON.stringify({
              pid: process.pid,
              sessionId: "cc-ttl",
              name: "Resumed CC",
            }),
          );
          yield* TestClock.adjust(Duration.millis(1100));
          assert.isNull(yield* harnesses.liveTurn(ccHarness));
          assert.strictEqual(
            yield* harnesses.sessionName(
              { harness: "claude-code", id: "cc-ttl", generation: "g1" },
              null,
            ),
            "Resumed CC",
          );
        }).pipe(
          Effect.provide(
            makeTestLayer(
              {
                XDG_STATE_HOME: dir,
                CLAUDE_CONFIG_DIR: claudeConfig,
                CODEX_HOME: codexHome,
              },
              dynamicHttp,
              fakeProc,
            ),
          ),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "resolves sessionName, liveTurn, fromEnv, sidecarUrl (per-PID endpoint), and Claude Code Unix socket nudge",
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

        const fakeProc = Layer.mock(ProcessInfo)({
          pidAlive: (pid) => Effect.succeed(pid === process.pid),
          processInfo: () => Effect.succeed({ ppid: 1, name: "language_server" }),
          ancestry: () =>
            Effect.succeed([{ pid: process.pid, name: "language_server" }]),
          processArgv: () => Effect.succeed(["claude"]),
        });

        yield* Effect.gen(function* () {
          const home = yield* StateHome;
          const sessions = yield* Sessions;
          const harnesses = yield* Harnesses;

          // Per-PID antigravity/<pid>.json written as sidecars/leaf/state.mjs writes it.
          yield* ANTIGRAVITY_ENDPOINT.write(home.antigravityEndpointPath(process.pid), {
            pid: process.pid,
            sidecar: true,
            address: "127.0.0.1:58802",
            token: "",
            appData,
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
          assert.strictEqual(ccLive!.state, "awaiting_user");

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
          yield* sessions.ensure("agy-cli", { kind: "antigravity", pid: process.pid });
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

  it.live(
    "bypasses HTTP_PROXY for Antigravity loopback HTTP and drains Antigravity nudge onFailure on scope exit",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-agy-nudge-" });

        // Start a local target server + a local proxy server, set HTTP_PROXY to the proxy,
        // and verify DirectHttpClientLayer hits target directly and NEVER sends the CSRF token to proxy!
        let proxyHits = 0;
        let receivedToken = "";
        const targetServer = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({
              hostname: "127.0.0.1",
              port: 0,
              fetch(req) {
                receivedToken = req.headers.get("x-codeium-csrf-token") ?? "";
                return new Response(
                  JSON.stringify({
                    annotations: { title: "Direct OK", archived: false },
                    state: { runState: "RUN_STATE_IDLE" },
                  }),
                  { headers: { "Content-Type": "application/json" } },
                );
              },
            }),
          ),
          (srv) =>
            Effect.sync(() => {
              void srv.stop(true);
            }),
        );
        const proxyServer = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({
              hostname: "127.0.0.1",
              port: 0,
              fetch() {
                proxyHits += 1;
                return new Response("leaked to proxy", { status: 500 });
              },
            }),
          ),
          (srv) =>
            Effect.sync(() => {
              void srv.stop(true);
            }),
        );

        // Run BunHttpClient.layerOptions({ proxy: false }) inside a child process with HTTP_PROXY pointing to proxyServer
        // and verify the request hits targetServer directly and NEVER leaks the CSRF token to proxyServer!
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const probeCode = `
import { BunHttpClient } from "@effect/platform-bun";
import { Effect } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
const resp = await Effect.runPromise(
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    const res = yield* client.execute(
      HttpClientRequest.post("http://127.0.0.1:${targetServer.port}/ping").pipe(
        HttpClientRequest.setHeader("x-codeium-csrf-token", "secret-csrf-xyz"),
      ),
    );
    return yield* res.text;
  }).pipe(Effect.provide(BunHttpClient.layerOptions({ proxy: false }))),
);
console.log(resp);
`;
        const childOut = yield* Effect.scoped(
          Effect.gen(function* () {
            const handle = yield* spawner.spawn(
              ChildProcess.make(process.execPath, ["-e", probeCode], {
                env: {
                  HTTP_PROXY: `http://127.0.0.1:${proxyServer.port}`,
                  http_proxy: `http://127.0.0.1:${proxyServer.port}`,
                },
                extendEnv: true,
                stdin: "ignore",
                stdout: "pipe",
                stderr: "pipe",
              }),
            );
            return yield* handle.exitCode;
          }),
        );
        assert.strictEqual(Number(childOut), 0);
        assert.strictEqual(receivedToken, "secret-csrf-xyz");
        assert.strictEqual(proxyHits, 0);

        // Failing agentapi executable must invoke onFailure before scope exits.
        // A script written here could outlast the drain, since macOS checks a new one for
        // up to 3 s before it first runs.
        const fakeAgentApi = "/usr/bin/false";
        let failureCalled = false;
        yield* Effect.scoped(
          Effect.gen(function* () {
            const home = yield* StateHome;
            const sessions = yield* Sessions;
            const harnesses = yield* Harnesses;
            yield* sessions.ensure("agy-direct", {
              kind: "antigravity",
              pid: process.pid,
            });
            yield* ANTIGRAVITY_ENDPOINT.write(
              home.antigravityEndpointPath(process.pid),
              {
                address: `127.0.0.1:${targetServer.port}`,
                token: "secret-csrf-xyz",
                pid: process.pid,
                exe: fakeAgentApi,
              },
            );
            const live = yield* harnesses.ownerLives(
              { kind: "antigravity", pid: process.pid },
              makeSession(),
              "agy-direct",
            );
            assert.isTrue(live);

            const nudged = yield* harnesses.nudge(
              { name: "antigravity", session: "agy-direct", agent: "Antigravity" },
              () => "leaf wake: test",
              {
                title: "Wake",
                onFailure: () =>
                  Effect.sync(() => {
                    failureCalled = true;
                  }),
              },
            );
            assert.isTrue(nudged);
          }).pipe(
            Effect.provide(
              makeTestLayer(
                {
                  XDG_STATE_HOME: dir,
                  ANTIGRAVITY_AGENTAPI_EXE: fakeAgentApi,
                },
                BunHttpClient.layerOptions({ proxy: false }),
              ),
            ),
          ),
        );
        // Scope exit drained the pending nudge watcher and invoked onFailure cleanly!
        assert.isTrue(failureCalled);
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it("names the Claude Code call that is running, by what the agent said of it", () => {
    const line = (at: number, content: ReadonlyArray<object>, more = {}) =>
      JSON.stringify({
        timestamp: `2026-12-24T12:00:0${at}.000Z`,
        message: { content },
        ...more,
      });
    const call = (id: string, description?: string) => ({
      type: "tool_use",
      id,
      input: { command: "true", description },
    });
    const result = (id: string) => ({ type: "tool_result", tool_use_id: id });
    const said = (...lines: ReadonlyArray<string>) =>
      describedCall(lines.join("\n"))?.text;

    // One message's calls are recorded together and run in order.
    const two = [line(1, [call("a", "Run the tests")]), line(2, [call("b", "Commit")])];
    assert.strictEqual(said(...two), "Run the tests");
    assert.strictEqual(said(...two, line(3, [result("a")])), "Commit");
    // Between calls, and through one the agent said nothing of, the last one stands.
    assert.strictEqual(said(...two, line(3, [result("a"), result("b")])), "Commit");
    assert.strictEqual(
      said(...two, line(3, [result("a"), result("b")]), line(4, [call("c")])),
      "Commit",
    );
    // A call that a crash cut short never brings a result, and later ones go on.
    assert.strictEqual(
      said(...two, line(3, [result("b")]), line(4, [call("c", "Push")])),
      "Push",
    );
    // A subagent's calls aren't the session's, and a tail can start inside a line.
    assert.strictEqual(
      said(line(1, [call("s", "Read the docs")], { isSidechain: true })),
      undefined,
    );
    assert.strictEqual(said('ol_use","id":"z"}]}}', two[0]!), "Run the tests");
  });

  it.live("sees a Claude Code session as soon as it registers", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-registers-" });
      const registry = pathService.join(dir, "sessions");
      yield* fs.makeDirectory(registry);
      const harness = { name: "claude-code", session: "new", agent: "Claude" } as const;
      yield* Effect.gen(function* () {
        const harnesses = yield* Harnesses;
        assert.isNull(yield* harnesses.liveTurn(harness));
        yield* Effect.sleep("20 millis");
        yield* fs.writeFileString(
          pathService.join(registry, `${process.pid}.json`),
          JSON.stringify({
            pid: process.pid,
            sessionId: "new",
            status: "idle",
            statusUpdatedAt: 1,
          }),
        );
        assert.strictEqual((yield* harnesses.liveTurn(harness))?.state, "idle");
      }).pipe(
        Effect.provide(
          makeTestLayer({
            XDG_STATE_HOME: pathService.join(dir, "state"),
            CLAUDE_CONFIG_DIR: dir,
          }),
        ),
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("keeps a session's last described call past the pictures it opens", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-described-" });
      const transcript = pathService.join(dir, "transcript.jsonl");
      const entry = (block: object) =>
        JSON.stringify({
          timestamp: "2026-12-24T12:00:01.000Z",
          message: { content: [block] },
        }) + "\n";
      const input = { description: "Check the page" };
      yield* fs.writeFileString(
        transcript,
        entry({ type: "tool_use", id: "a", input }) +
          entry({ type: "tool_result", tool_use_id: "a" }),
      );
      yield* fs.makeDirectory(pathService.join(dir, "sessions"));
      yield* fs.writeFileString(
        pathService.join(dir, "sessions", `${process.pid}.json`),
        JSON.stringify({
          pid: process.pid,
          sessionId: "s",
          status: "busy",
          statusUpdatedAt: 1,
        }),
      );
      yield* Effect.gen(function* () {
        const harnesses = yield* Harnesses;
        const sessions = yield* Sessions;
        const harness = { name: "claude-code", session: "s", agent: "Claude" } as const;
        const record = yield* sessions.ensure("s", { kind: "pid", pid: process.pid });
        yield* sessions.recordTranscript(record, transcript);
        const said = harnesses
          .liveTurn(harness)
          .pipe(Effect.map((live) => live?.doing?.text));
        assert.strictEqual(yield* said, "Check the page");
        const picture = {
          type: "tool_result",
          tool_use_id: "b",
          data: "x".repeat(300_000),
        };
        yield* fs.writeFileString(transcript, entry(picture), { flag: "a" });
        assert.strictEqual(yield* said, "Check the page");
      }).pipe(
        Effect.provide(
          makeTestLayer({
            XDG_STATE_HOME: pathService.join(dir, "state"),
            CLAUDE_CONFIG_DIR: dir,
          }),
        ),
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "reads Antigravity's conversation_summaries.db idle, without leaving -wal/-shm, and with rows still in its -wal",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-agy-db-" });

        const seedSummaryDb = (subdir: string, row: [string, string, number, string]) =>
          Effect.gen(function* () {
            const folder = pathService.join(dir, subdir);
            yield* fs.makeDirectory(folder, { recursive: true });
            const dbPath = pathService.join(folder, "conversation_summaries.db");
            const db = new Database(dbPath);
            db.exec("PRAGMA journal_mode = WAL");
            db.exec("PRAGMA wal_autocheckpoint = 0");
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
            db.run(
              "INSERT INTO conversation_summaries VALUES (?, NULL, ?, ?, '2026-12-24T02:00:00Z', ?)",
              row,
            );
            return { folder, dbPath, db };
          });

        // 1. WAL DB with no -wal/-shm in a read-only dir with URI-special characters.
        const immutable = yield* seedSummaryDb("agy #1?%20 data", [
          "agy-immutable",
          "CASCADE_RUN_STATUS_RUNNING",
          1,
          "URI Escaped WAL Title",
        ]);
        immutable.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
        immutable.db.close();
        yield* fs.remove(`${immutable.dbPath}-wal`, { force: true });
        yield* fs.remove(`${immutable.dbPath}-shm`, { force: true });
        yield* fs.chmod(immutable.dbPath, 0o444);
        yield* fs.chmod(immutable.folder, 0o555);
        yield* Effect.addFinalizer(() =>
          fs
            .chmod(immutable.folder, 0o755)
            .pipe(Effect.andThen(fs.chmod(immutable.dbPath, 0o644)), Effect.ignore),
        );

        // 2. Active WAL DB with an open writer and an uncheckpointed row in -wal.
        const liveWal = yield* Effect.acquireRelease(
          seedSummaryDb("agy-live-wal", [
            "agy-wal",
            "CASCADE_RUN_STATUS_IDLE",
            0,
            "Uncheckpointed WAL Title",
          ]),
          ({ db }) => Effect.sync(() => db.close()),
        );
        assert.isTrue(yield* fs.exists(`${liveWal.dbPath}-wal`));

        const fakeProc = Layer.mock(ProcessInfo)({
          pidAlive: (pid) => Effect.succeed(pid === process.pid),
          processInfo: () => Effect.succeed({ ppid: 1, name: "language_server" }),
          ancestry: () =>
            Effect.succeed([{ pid: process.pid, name: "language_server" }]),
          processArgv: () => Effect.succeed(["agy"]),
        });

        yield* Effect.gen(function* () {
          const home = yield* StateHome;
          const sessions = yield* Sessions;
          const harnesses = yield* Harnesses;
          const bindSession = (sessionId: string, appData: string) =>
            sessions.ensure(sessionId, { kind: "antigravity", pid: process.pid }).pipe(
              Effect.andThen(
                ANTIGRAVITY_ENDPOINT.write(home.antigravityEndpointPath(process.pid), {
                  address: "127.0.0.1:58802",
                  token: "",
                  pid: process.pid,
                  appData,
                }),
              ),
            );

          yield* bindSession("agy-immutable", immutable.folder);
          assert.strictEqual(
            yield* harnesses.sessionName(
              { harness: "antigravity", id: "agy-immutable", generation: "g1" },
              null,
            ),
            "URI Escaped WAL Title",
          );
          assert.deepStrictEqual(yield* fs.readDirectory(immutable.folder), [
            "conversation_summaries.db",
          ]);

          yield* bindSession("agy-wal", liveWal.folder);
          assert.strictEqual(
            yield* harnesses.sessionName(
              { harness: "antigravity", id: "agy-wal", generation: "g1" },
              null,
            ),
            "Uncheckpointed WAL Title",
          );
        }).pipe(
          Effect.provide(
            makeTestLayer({ XDG_STATE_HOME: dir }, DeadHttpLayer, fakeProc),
          ),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.effect(
    "treats unreadable lifecycle and state files as absent in Claude Code normalizeHookPayload and Codex liveTurn/transcriptPath",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-h-corrupt-" });
        const codexHome = pathService.join(dir, "codex");
        yield* fs.makeDirectory(codexHome, { recursive: true });

        yield* Effect.gen(function* () {
          const home = yield* StateHome;
          const harnesses = yield* Harnesses;
          const codex = (session: string) =>
            ({ name: "codex", session, agent: "Codex" }) as const;

          assert.isNull(yield* harnesses.liveTurn(codex("cx-missing")));
          assert.isUndefined(yield* harnesses.transcriptPath(codex("cx-missing")));

          // Damaged optional state and lifecycle files read as absent.
          const corruptStateFile = home.sessionFile("cx-corrupt-state", STATE_SUFFIX);
          yield* fs.makeDirectory(pathService.dirname(corruptStateFile), {
            recursive: true,
          });
          yield* fs.writeFileString(corruptStateFile, "{corrupt json");
          assert.isNull(yield* harnesses.liveTurn(codex("cx-corrupt-state")));

          const ccFile = home.sessionFile("cc-corrupt-lc", LIFECYCLE_SUFFIX);
          const cxFile = home.sessionFile("cx-corrupt-lc", LIFECYCLE_SUFFIX);
          yield* fs.writeFileString(ccFile, "{corrupt json");
          yield* fs.writeFileString(cxFile, "{corrupt json");
          const normalized = yield* harnesses.normalizeHookPayload("claude-code", {
            session_id: "cc-corrupt-lc",
            prompt_id: "p2",
            hook_event_name: "UserPromptSubmit",
          });
          assert.strictEqual(normalized.session_id, "cc-corrupt-lc");
          assert.isNull(yield* harnesses.liveTurn(codex("cx-corrupt-lc")));
          assert.isUndefined(yield* harnesses.transcriptPath(codex("cx-corrupt-lc")));

          // Codex enteredContext unwraps <hook_prompt> via parse5 (handling `>` in
          // attributes and numeric XML entities) while leaving raw non-hook text intact.
          const rollout = pathService.join(dir, "codex-rollout.jsonl");
          const marker = "LEAF_DELIVERY_MARKER";
          yield* fs.writeFileString(
            rollout,
            [
              JSON.stringify({
                payload: {
                  type: "message",
                  content: [
                    {
                      text:
                        `<hook_prompt hook_run_id="stop:0" note="a>b">` +
                        `${marker} &#x3c;lf-options&#x3e;&#10;a &amp; &apos;b&apos;</hook_prompt>`,
                    },
                  ],
                },
              }),
              JSON.stringify({
                payload: {
                  type: "message",
                  content: [
                    {
                      text: `${marker} raw <lf-options> &amp; untouched`,
                    },
                    {
                      text: `<hook_prompt>${marker} unescaped <lf-options id="q1">ok</lf-options></hook_prompt>`,
                    },
                  ],
                },
              }),
            ].join("\n") + "\n",
          );
          assert.deepStrictEqual(
            yield* harnesses.enteredContext(
              codex("cx-xml"),
              { transcript_path: rollout },
              marker,
            ),
            [
              `${marker} <lf-options>\na & 'b'`,
              `${marker} raw <lf-options> &amp; untouched`,
              `${marker} unescaped <lf-options id="q1">ok</lf-options>`,
            ],
          );
        }).pipe(
          Effect.provide(
            makeTestLayer(
              { XDG_STATE_HOME: dir, CODEX_HOME: codexHome },
              DeadHttpLayer,
            ),
          ),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
