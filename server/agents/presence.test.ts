import { BunServices } from "@effect/platform-bun";
import { Database } from "bun:sqlite";
import { ConfigProvider, Effect, FileSystem, Layer, Path } from "effect";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
import { describe, expect, it } from "vitest";
import { FileLock } from "../platform/file-lock";
import { ProcessInfo } from "../platform/process-info";
import { KERNEL_PROTOCOL } from "../source/registry";
import { StateHome } from "../storage/state-home";
import { CLAIM, adapterIsLive, pageClaim, waitIsLive } from "./claims";
import { ANTIGRAVITY_ENDPOINT, HarnessReaders } from "./harnesses";
import { pageAgent, presence } from "./presence";
import {
  RUNTIME_SUFFIX,
  SESSION,
  SESSION_RUNTIME,
  SESSION_SUFFIX,
} from "./sessions";

const mockHttpLayer = (
  handler: (url: string) => { status: number; body: unknown } | "error",
): Layer.Layer<HttpClient.HttpClient> =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) => {
      const res = handler(request.url);
      if (res === "error") {
        return Effect.fail(
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({
              request,
              cause: new Error("unreachable"),
            }),
          }),
        );
      }
      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          new Response(JSON.stringify(res.body), {
            status: res.status,
            headers: { "content-type": "application/json" },
          }),
        ),
      );
    }),
  );

const makeLayer = (
  env: Record<string, string>,
  httpLayer: Layer.Layer<HttpClient.HttpClient> = mockHttpLayer(() => "error"),
) => {
  const envLayer = ConfigProvider.layer(ConfigProvider.fromEnvRecord(env));
  const stateLayer = StateHome.layer.pipe(Layer.provide(envLayer));
  const readersLayer = HarnessReaders.layer.pipe(
    Layer.provide(envLayer),
    Layer.provideMerge(stateLayer),
    Layer.provideMerge(FileLock.layer),
    Layer.provideMerge(ProcessInfo.layer),
    Layer.provideMerge(httpLayer),
  );
  return Layer.mergeAll(readersLayer, envLayer).pipe(
    Layer.provideMerge(BunServices.layer),
  );
};

describe("agents/presence & harness liveTurn/inputWakes/turnTakesInput", () => {
  it("reads unclaimed page presence and falls back pageAgent from events or UNNAMED_AGENT", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const root = yield* fs.realPath(
            yield* fs.makeTempDirectoryScoped({ prefix: "leaf-presence-" }),
          );
          const pageDir = pathService.join(root, "page");
          yield* fs.makeDirectory(pageDir, { recursive: true });

          const layer = makeLayer({
            XDG_STATE_HOME: pathService.join(root, "state"),
          });
          const reading = yield* presence(pageDir, [
            {
              id: "e1",
              seq: 1,
              ts: "2026-12-24T10:00:00+00:00",
              kind: "comment",
              author: "agent",
              agent: "Claude",
              revision: 1,
              text: "Hi",
              attention: false,
            },
          ]).pipe(Effect.provide(layer));

          expect(reading.session_alive).toBeNull();
          expect(reading.claim_session).toBeNull();
          expect(reading.agent).toBe("Claude");
          expect(reading.listening).toBe(false);
          expect(reading.turn_takes_input).toBe(false);
          expect(reading.input_wakes).toBe(false);
          expect(pageAgent(null, [])).toBe("Agent");
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("reads Claude Code liveTurn, peer inputWakes, hooksRan, wait lease, and unansweredWake", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const root = yield* fs.realPath(
            yield* fs.makeTempDirectoryScoped({ prefix: "leaf-presence-cc-" }),
          );
          const stateHome = pathService.join(root, "state");
          const claudeDir = pathService.join(root, "claude");
          const sessionsDir = pathService.join(claudeDir, "sessions");
          const cwd = pathService.join(root, "repo");
          const pageDir = pathService.join(root, "page");
          yield* fs.makeDirectory(sessionsDir, { recursive: true });
          yield* fs.makeDirectory(pathService.join(cwd, ".git"), {
            recursive: true,
          });
          yield* fs.makeDirectory(pageDir, { recursive: true });

          const pid = process.pid;
          const sessionId = "claude-sess-1";
          const statusUpdatedAt = 1798113900000; // 2026-12-24T12:05:00Z

          yield* fs.writeFileString(
            pathService.join(sessionsDir, `${pid}.json`),
            JSON.stringify({
              sessionId,
              pid,
              status: "idle",
              statusUpdatedAt,
              name: "🍃2 Ship release notes",
              cwd,
              messagingSocketPath: "/tmp/mock.sock",
            }),
          );
          yield* fs.writeFileString(
            pathService.join(sessionsDir, `${pid}.abc.key`),
            JSON.stringify({ peerToken: "secret-token" }),
          );
          yield* fs.writeFileString(
            pathService.join(claudeDir, "settings.json"),
            JSON.stringify({ crossSessionInbound: "accept" }),
          );

          const layer = makeLayer({
            XDG_STATE_HOME: stateHome,
            CLAUDE_CONFIG_DIR: claudeDir,
          });

          const result = yield* Effect.gen(function* () {
            const home = yield* StateHome;
            const fileLock = yield* FileLock;

            yield* fs.makeDirectory(
              pathService.dirname(home.claimPath(pageDir)),
              { recursive: true },
            );
            yield* fs.makeDirectory(
              pathService.dirname(home.sessionFile(sessionId, SESSION_SUFFIX)),
              { recursive: true },
            );

            yield* CLAIM.write(home.claimPath(pageDir), {
              page: pageDir,
              id: sessionId,
              generation: "gen-1",
              acquisition: "acq-1",
              harness: "claude-code",
              cwd,
              ts: "2026-12-24T11:00:00+00:00",
              agent: "Claude",
            });
            yield* SESSION.write(home.sessionFile(sessionId, SESSION_SUFFIX), {
              generation: "gen-1",
              ended: null,
              owner: { pid },
              turn: "t-1",
              turn_opened: "2026-12-24T11:50:00+00:00",
              turn_closed: "2026-12-24T11:55:00+00:00",
              began: "2026-12-24T11:00:00+00:00",
            });
            yield* SESSION_RUNTIME.write(
              home.sessionFile(sessionId, RUNTIME_SUFFIX),
              {
                hooks: true,
                last_wake: {
                  at: "2026-12-24T12:00:00+00:00",
                  ending: "t-1@2026-12-24T11:55:00+00:00",
                },
              },
            );

            const waitPath = home.sessionFile(sessionId, "wait");
            yield* fs.writeFileString(waitPath, String(KERNEL_PROTOCOL));

            return yield* fileLock.withLock(waitPath, () =>
              Effect.gen(function* () {
                const p = yield* presence(pageDir, []);
                const claim = yield* pageClaim(pageDir);
                const liveWait = yield* waitIsLive(pageDir, sessionId);
                return { p, claim, liveWait };
              }),
            );
          }).pipe(Effect.provide(layer));

          expect(result.liveWait).toBe(true);
          expect(result.claim?.turn).toBe("t-1");
          expect(result.p.session_alive).toBe(true);
          expect(result.p.listening).toBe(true);
          expect(result.p.session_name).toBe("Ship release notes");
          expect(result.p.turn_takes_input).toBe(true);
          expect(result.p.input_wakes).toBe(true);
          expect(result.p.live_turn?.state).toBe("idle");
          expect(result.p.unanswered_wake).toBe("2026-12-24T12:00:00+00:00");
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("reads Codex dialog terminal liveTurn and Antigravity active-child busy liveTurn", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const root = yield* fs.realPath(
            yield* fs.makeTempDirectoryScoped({ prefix: "leaf-presence-har-" }),
          );
          const stateHome = pathService.join(root, "state");
          const appData = pathService.join(root, "agy-data");
          yield* fs.makeDirectory(appData, { recursive: true });

          const db = new Database(
            pathService.join(appData, "conversation_summaries.db"),
          );
          db.run(
            "CREATE TABLE conversation_summaries (conversation_id TEXT, parent_conversation_id TEXT, status TEXT, not_fully_idle INTEGER, last_modified_time TEXT, title TEXT)",
          );
          db.run(
            "INSERT INTO conversation_summaries VALUES (?, NULL, 'CASCADE_RUN_STATUS_IDLE', 1, '2026-12-24 12:02:00+00:00', 'Parent Agy')",
            ["agy-1"],
          );
          db.run(
            "INSERT INTO conversation_summaries VALUES (?, ?, 'CASCADE_RUN_STATUS_RUNNING', 1, '2026-12-24 12:02:00+00:00', 'Child Worker')",
            ["agy-child", "agy-1"],
          );
          db.close();

          const fakeExe = pathService.join(root, "fake-agy");
          yield* fs.writeFileString(fakeExe, "#!/bin/sh\n");
          yield* fs.chmod(fakeExe, 0o755);

          const http = mockHttpLayer((url) =>
            url.includes("GetConversation")
              ? {
                  status: 200,
                  body: {
                    annotations: { title: "Agy RPC Title" },
                    state: {
                      runState: "RUN_STATE_IDLE",
                      updateTime: "2026-12-24T12:02:00+00:00",
                    },
                  },
                }
              : "error",
          );

          const layer = makeLayer({ XDG_STATE_HOME: stateHome }, http);

          const res = yield* Effect.gen(function* () {
            const home = yield* StateHome;
            const fileLock = yield* FileLock;
            const readers = yield* HarnessReaders;

            yield* fs.makeDirectory(
              pathService.dirname(home.sessionFile("codex-1", RUNTIME_SUFFIX)),
              { recursive: true },
            );
            yield* SESSION_RUNTIME.write(
              home.sessionFile("codex-1", RUNTIME_SUFFIX),
              { dialog: "2026-12-24T12:01:00+00:00" },
            );
            const codexSession = {
              generation: "g1",
              ended: null,
              owner: { pid: process.pid },
              turn: "ct-1",
              turn_opened: "2026-12-24T12:00:00+00:00",
              turn_closed: null,
            };
            const codexTurn = yield* fileLock.withLock(
              home.sessionFile("codex-1", "adapter"),
              () =>
                Effect.gen(function* () {
                  const adapterUp = yield* adapterIsLive("codex-1");
                  const turn = yield* readers.liveTurn(
                    { harness: "codex", id: "codex-1", generation: "g1" },
                    codexSession,
                  );
                  return { adapterUp, turn };
                }),
            );

            yield* ANTIGRAVITY_ENDPOINT.write(
              home.sessionFile("agy-1", "antigravity"),
              {
                address: "127.0.0.1:1",
                token: "tok",
                pid: process.pid,
                exe: fakeExe,
                app_data: appData,
              },
            );
            const agySession = {
              generation: "g1",
              ended: null,
              owner: { antigravity: process.pid },
              turn: "at-1",
              turn_opened: "2026-12-24T11:59:00+00:00",
              turn_closed: null,
            };
            const agyTurn = yield* readers.liveTurn(
              { harness: "antigravity", id: "agy-1", generation: "g1" },
              agySession,
            );
            const agyWakes = yield* readers.inputWakes(
              { harness: "antigravity", id: "agy-1", generation: "g1" },
              agySession,
            );
            return { codexTurn, agyTurn, agyWakes };
          }).pipe(Effect.provide(layer));

          expect(res.codexTurn.adapterUp).toBe(true);
          expect(res.codexTurn.turn).toEqual({
            state: "terminal",
            since: "2026-12-24T12:01:00+00:00",
          });
          expect(res.agyTurn).toEqual({
            state: "busy",
            since: "2026-12-24T11:59:00+00:00",
          });
          expect(res.agyWakes).toBe(true);
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });
});
