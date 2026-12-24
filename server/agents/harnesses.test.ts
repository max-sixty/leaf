import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Database } from "bun:sqlite";
import { ConfigProvider, Effect, FileSystem, Layer, Path } from "effect";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
import { FileLock } from "../platform/file-lock";
import { ProcessInfo } from "../platform/process-info";
import { canonicalPath } from "../storage/files";
import {
  claimPath,
  claimsHome,
  sessionClaimsDir,
  sessionFile,
  stateHome,
} from "../storage/state-home";
import {
  ACCESS,
  CLAIM,
  claimIsActive,
  heldClaims,
  hostKey,
  pageOrigin,
  pageRoot,
  pageUrl,
  resolveClaim,
  resolvedClaims,
  SERVICE,
} from "./claims";
import {
  ANTIGRAVITY_ENDPOINT,
  claimHarness,
  createHarnessReadCache,
  ownerLives,
  sessionHarness,
  uncountedName,
} from "./harnesses";
import {
  SESSION,
  SESSION_SUFFIX,
  sessionLive,
  sessionPhase,
  sessionRecord,
  type SessionRecord,
  turnClosed,
  turnOpen,
} from "./sessions";

const makeSession = (overrides: Partial<SessionRecord> = {}): SessionRecord => ({
  id: "s1",
  generation: "gen-1",
  ended: null,
  turn: "t1",
  turn_opened: "2026-12-24T00:00:00+00:00",
  turn_closed: null,
  began: "2026-12-24T00:00:00+00:00",
  revision: 1,
  provider: false,
  owner: { pid: process.pid },
  ...overrides,
});

const mockHttpLayer = (
  handler: (req: {
    readonly url: string;
    readonly headers: Record<string, string>;
    readonly body: unknown;
  }) => { readonly status: number; readonly body: string } | "network-error",
) =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.suspend(() => {
        const headers: Record<string, string> = {};
        for (const [k, v] of Object.entries(request.headers)) {
          headers[k] = v;
        }
        let parsedBody: unknown = undefined;
        if (request.body._tag === "Uint8Array") {
          parsedBody = JSON.parse(new TextDecoder().decode(request.body.body));
        }
        const out = handler({ url: request.url, headers, body: parsedBody });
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

const LiveBaseLayer = Layer.mergeAll(
  FileLock.layer,
  ProcessInfo.layer,
  DeadHttpLayer,
).pipe(Layer.provideMerge(BunServices.layer));

describe("agents/sessions, agents/harnesses, and agents/claims", () => {
  it("computes sessionPhase, sessionLive, turnOpen, and turnClosed across all four phases", () => {
    assert.isUndefined(sessionPhase(undefined));
    assert.isFalse(sessionLive(undefined));

    const unstarted = makeSession({ turn: null, turn_opened: null, turn_closed: null });
    assert.strictEqual(sessionPhase(unstarted), "unstarted");
    assert.isTrue(sessionLive(unstarted));
    assert.isFalse(turnOpen(unstarted));
    assert.isFalse(turnClosed(unstarted));

    const open = makeSession({ turn: "t1", turn_closed: null });
    assert.strictEqual(sessionPhase(open), "open");
    assert.isTrue(sessionLive(open));
    assert.isTrue(turnOpen(open));
    assert.isTrue(turnOpen(open, "t1"));
    assert.isFalse(turnOpen(open, "t2"));
    assert.isFalse(turnClosed(open));

    const closed = makeSession({
      turn: "t1",
      turn_closed: "2026-12-24T00:05:00+00:00",
    });
    assert.strictEqual(sessionPhase(closed), "closed");
    assert.isTrue(sessionLive(closed));
    assert.isFalse(turnOpen(closed));
    assert.isTrue(turnClosed(closed));
    assert.isTrue(turnClosed(closed, "t1"));
    assert.isFalse(turnClosed(closed, "t2"));

    const ended = makeSession({
      ended: "2026-12-24T00:06:00+00:00",
      turn_closed: "2026-12-24T00:06:00+00:00",
    });
    assert.strictEqual(sessionPhase(ended), "ended");
    assert.isFalse(sessionLive(ended));
    assert.isFalse(turnOpen(ended));
    assert.isTrue(turnClosed(ended));
  });

  it("strips On Me leaf counters cleanly in uncountedName", () => {
    assert.strictEqual(uncountedName("🍃2 Fix the build"), "Fix the build");
    assert.strictEqual(uncountedName("🍃12 Ship notes"), "Ship notes");
    assert.strictEqual(uncountedName("🍃notanumber Title"), "🍃notanumber Title");
    assert.strictEqual(uncountedName("Plain title"), "Plain title");
  });

  it.effect(
    "sessionHarness picks the nearest nested harness by ancestry and ignores cross-user ancestors",
    () =>
      Effect.gen(function* () {
        // Codex running inside Claude Code: codex (pid 200) is nearer than claude (pid 100).
        const mockProc = Layer.succeed(
          ProcessInfo,
          ProcessInfo.of({
            pidAlive: (pid) => Effect.succeed(pid === 200 || pid === 100),
            processInfo: () => Effect.undefined,
            ancestry: () =>
              Effect.succeed([
                { pid: 300, name: "bun" },
                { pid: 200, name: "codex" },
                { pid: 100, name: "claude" },
              ]),
            processArgv: () => Effect.undefined,
          }),
        );

        const codexInsideClaude = yield* sessionHarness().pipe(
          Effect.provide(
            Layer.mergeAll(
              mockProc,
              ConfigProvider.layer(
                ConfigProvider.fromEnvRecord({
                  CLAUDE_CODE_SESSION_ID: "c1",
                  CLAUDE_PID: "100",
                  CODEX_THREAD_ID: "t1",
                }),
              ),
            ),
          ),
        );
        assert.isDefined(codexInsideClaude);
        assert.strictEqual(codexInsideClaude!.name, "codex");
        assert.strictEqual(codexInsideClaude!.session, "t1");
        assert.strictEqual(codexInsideClaude!.agent, "Codex");

        // Cross-user ancestor: `codex` at pid 200 belongs to another user (pidAlive=false),
        // so Claude Code at pid 100 wins instead of adopting the cross-user ancestor.
        const crossUserProc = Layer.succeed(
          ProcessInfo,
          ProcessInfo.of({
            pidAlive: (pid) => Effect.succeed(pid === 100),
            processInfo: () => Effect.undefined,
            ancestry: () =>
              Effect.succeed([
                { pid: 300, name: "bun" },
                { pid: 200, name: "codex" },
                { pid: 100, name: "claude" },
              ]),
            processArgv: () => Effect.undefined,
          }),
        );
        const crossUserWinner = yield* sessionHarness().pipe(
          Effect.provide(
            Layer.mergeAll(
              crossUserProc,
              ConfigProvider.layer(
                ConfigProvider.fromEnvRecord({
                  CLAUDE_CODE_SESSION_ID: "c1",
                  CLAUDE_PID: "100",
                  CODEX_THREAD_ID: "t1",
                  LEAF_AGENT: "Reviewer",
                }),
              ),
            ),
          ),
        );
        assert.isDefined(crossUserWinner);
        assert.strictEqual(crossUserWinner!.name, "claude-code");
        assert.strictEqual(crossUserWinner!.session, "c1");
        assert.strictEqual(crossUserWinner!.agent, "Reviewer");
      }),
  );

  it.live(
    "ownerLives checks all owner kinds including Antigravity GetConversation and unknown future owners",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-owners-" });
        const envLayer = ConfigProvider.layer(
          ConfigProvider.fromEnvRecord({ XDG_STATE_HOME: dir }),
        );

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
          // agy CLI returns 404 without Connect not_found body.
          return { status: 404, body: "" };
        });

        const testLayer = Layer.mergeAll(LiveBaseLayer, envLayer, agyHttp);

        yield* Effect.gen(function* () {
          // Ended session is never live even with a live PID.
          assert.isFalse(
            yield* ownerLives(
              { id: "s1", pid: process.pid },
              makeSession({ ended: "2026-12-24T00:01:00+00:00" }),
            ),
          );
          assert.isTrue(yield* ownerLives({ id: "s1", pid: process.pid }, makeSession()));
          assert.isFalse(yield* ownerLives({ id: "s1", pid: 999_999_999 }, makeSession()));
          assert.isTrue(
            yield* ownerLives({ id: "s1", app_server: process.pid }, makeSession()),
          );

          // Job owner
          assert.isTrue(yield* ownerLives({ id: "s1", job: jobDir }, makeSession()));
          assert.isFalse(
            yield* ownerLives(
              { id: "s1", job: pathService.join(dir, "missing-job") },
              makeSession(),
            ),
          );

          // Claude desktop app owner
          assert.isTrue(
            yield* ownerLives({ id: "s-app", app: appFile }, makeSession({ id: "s-app" })),
          );
          assert.isFalse(
            yield* ownerLives(
              { id: "s-app", app: archivedAppFile },
              makeSession({ id: "s-app" }),
            ),
          );
          assert.isFalse(
            yield* ownerLives({ id: "other", app: appFile }, makeSession({ id: "other" })),
          );

          // Desktop Codex chat owner
          assert.isTrue(
            yield* ownerLives(
              { id: "s-chat", chat: true },
              makeSession({ id: "s-chat", transcript_path: chatFile }),
            ),
          );
          assert.isFalse(
            yield* ownerLives(
              { id: "s-chat", chat: true },
              makeSession({ id: "s-chat" }),
            ),
          );

          // Antigravity owner across Desktop live, archived, deleted, and CLI 404
          for (const sid of ["agy-live", "agy-archived", "agy-deleted", "agy-cli"]) {
            yield* ANTIGRAVITY_ENDPOINT.write(yield* sessionFile(sid, "antigravity"), {
              address: "127.0.0.1:58802",
              token: "secret-tok",
              pid: process.pid,
            });
          }
          assert.isTrue(
            yield* ownerLives(
              { id: "agy-live", antigravity: process.pid },
              makeSession({ id: "agy-live" }),
            ),
          );
          assert.isFalse(
            yield* ownerLives(
              { id: "agy-archived", antigravity: process.pid },
              makeSession({ id: "agy-archived" }),
            ),
          );
          assert.isFalse(
            yield* ownerLives(
              { id: "agy-deleted", antigravity: process.pid },
              makeSession({ id: "agy-deleted" }),
            ),
          );
          assert.isTrue(
            yield* ownerLives(
              { id: "agy-cli", antigravity: process.pid },
              makeSession({ id: "agy-cli" }),
            ),
          );

          // Empty owner owns nothing; unknown future owner kind reads as live until ended.
          assert.isFalse(yield* ownerLives({ id: "s1" }, makeSession()));
          assert.isTrue(
            yield* ownerLives({ id: "s1", future_kind: "xyz" }, makeSession()),
          );
        }).pipe(Effect.provide(testLayer));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "claimHarness resolves sessionName for Claude Code, Codex, Antigravity (RPC + SQLite), Pi, Embedded, and unknown",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-names-" });
        const claudeConfig = pathService.join(dir, "claude");
        const codexHome = pathService.join(dir, "codex");
        const appData = pathService.join(dir, "agy-data");
        yield* fs.makeDirectory(pathService.join(claudeConfig, "sessions"), {
          recursive: true,
        });
        yield* fs.makeDirectory(codexHome, { recursive: true });
        yield* fs.makeDirectory(appData, { recursive: true });

        // Claude Code registry with a live record (carrying On Me count) + stale dead record.
        yield* fs.writeFileString(
          pathService.join(claudeConfig, "sessions", `${process.pid}.json`),
          JSON.stringify({
            pid: process.pid,
            sessionId: "cc-1",
            status: "idle",
            statusUpdatedAt: 2000,
            name: "🍃3 Fix the build",
          }),
        );
        yield* fs.writeFileString(
          pathService.join(claudeConfig, "sessions", "999999999.json"),
          JSON.stringify({
            pid: 999_999_999,
            sessionId: "cc-1",
            status: "idle",
            statusUpdatedAt: 9999,
            name: "Dead newer record",
          }),
        );

        // Background job fallback when no worker registry record exists.
        const jobDir = pathService.join(dir, "bg-job");
        yield* fs.makeDirectory(jobDir);
        yield* fs.writeFileString(
          pathService.join(jobDir, "state.json"),
          JSON.stringify({ sessionId: "cc-job", name: "🍃1 Background review" }),
        );

        // Codex session index with rename + torn trailing line.
        yield* fs.writeFileString(
          pathService.join(codexHome, "session_index.jsonl"),
          '{"id": "cx-1", "thread_name": "First name"}\n' +
            '{"id": "cx-1", "thread_name": "Renamed thread"}\n' +
            '{"id": "cx-1", "thread_n',
        );

        // Antigravity SQLite summary database for CLI fallback.
        const dbPath = pathService.join(appData, "conversation_summaries.db");
        const db = new Database(dbPath);
        db.run(`
          CREATE TABLE conversation_summaries (
            conversation_id TEXT PRIMARY KEY,
            title TEXT NOT NULL DEFAULT ''
          )
        `);
        db.run(
          "INSERT INTO conversation_summaries (conversation_id, title) VALUES (?, ?)",
          ["agy-cli", "  CLI Summary Title  "],
        );
        db.close();

        const agyHttp = mockHttpLayer(({ body }) => {
          const id = (body as { conversationId?: string }).conversationId;
          if (id === "agy-title") {
            return {
              status: 200,
              body: JSON.stringify({
                annotations: { title: "  Desktop Title  " },
                state: { summary: "Fallback" },
              }),
            };
          }
          if (id === "agy-summary") {
            return {
              status: 200,
              body: JSON.stringify({
                annotations: {},
                state: { summary: "State Summary Title" },
              }),
            };
          }
          return { status: 404, body: "" };
        });

        const envLayer = ConfigProvider.layer(
          ConfigProvider.fromEnvRecord({
            XDG_STATE_HOME: dir,
            CLAUDE_CONFIG_DIR: claudeConfig,
            CODEX_HOME: codexHome,
          }),
        );

        yield* Effect.gen(function* () {
          for (const sid of ["agy-title", "agy-summary", "agy-cli"]) {
            yield* ANTIGRAVITY_ENDPOINT.write(yield* sessionFile(sid, "antigravity"), {
              address: "127.0.0.1:58802",
              token: "",
              pid: process.pid,
              app_data: appData,
            });
          }

          const cache = createHarnessReadCache();
          assert.strictEqual(
            yield* claimHarness({
              harness: "claude-code",
              id: "cc-1",
              agent: "Claude",
            })!.sessionName(cache),
            "Fix the build",
          );
          assert.strictEqual(
            yield* claimHarness(
              {
                harness: "claude-code",
                id: "cc-job",
                agent: "Claude",
                generation: "gen-job",
              },
              makeSession({
                id: "cc-job",
                generation: "gen-job",
                owner: { job: jobDir },
              }),
            )!.sessionName(cache),
            "Background review",
          );
          assert.strictEqual(
            yield* claimHarness({
              harness: "codex",
              id: "cx-1",
              agent: "Codex",
            })!.sessionName(cache),
            "Renamed thread",
          );
          assert.strictEqual(
            yield* claimHarness({
              harness: "antigravity",
              id: "agy-title",
              agent: "Antigravity",
            })!.sessionName(cache),
            "Desktop Title",
          );
          assert.strictEqual(
            yield* claimHarness({
              harness: "antigravity",
              id: "agy-summary",
              agent: "Antigravity",
            })!.sessionName(cache),
            "State Summary Title",
          );
          assert.strictEqual(
            yield* claimHarness({
              harness: "antigravity",
              id: "agy-cli",
              agent: "Antigravity",
            })!.sessionName(cache),
            "CLI Summary Title",
          );
          assert.isNull(
            yield* claimHarness({
              harness: "pi",
              id: "p1",
              agent: "Pi",
            })!.sessionName(cache),
          );
          assert.isNull(
            yield* claimHarness({
              harness: "embedded",
              id: "e1",
              agent: "Agent",
            })!.sessionName(cache),
          );
          assert.isUndefined(
            claimHarness({ harness: "future-harness", id: "f1", agent: "Future" }),
          );
        }).pipe(Effect.provide(Layer.mergeAll(LiveBaseLayer, envLayer, agyHttp)));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "heldClaims retires gone pages and locators under claims.lock, and hostKey mints 0o600 access@13.json",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-claims-" });
        const envLayer = ConfigProvider.layer(
          ConfigProvider.fromEnvRecord({ XDG_STATE_HOME: dir }),
        );

        yield* Effect.gen(function* () {
          const livePage = yield* canonicalPath(pathService.join(dir, "live-page"));
          const gonePage = yield* canonicalPath(pathService.join(dir, "gone-page"));
          yield* fs.makeDirectory(livePage);
          yield* fs.makeDirectory(gonePage);
          yield* fs.makeDirectory(yield* claimsHome(), { recursive: true });

          // Write SESSION for s1 and CLAIMs for both pages (with locator symlink for gonePage).
          yield* SESSION.write(
            yield* sessionFile("s1", SESSION_SUFFIX),
            makeSession({ id: "s1", generation: "g-live", owner: { pid: process.pid } }),
          );

          const liveClaimPath = yield* claimPath(livePage);
          const goneClaimPath = yield* claimPath(gonePage);
          yield* CLAIM.write(liveClaimPath, {
            page: livePage,
            ts: "2026-12-24T00:00:00+00:00",
            id: "s1",
            generation: "g-live",
            acquisition: "acq-1",
            harness: "claude-code",
            agent: "Claude",
            cwd: "/work",
          });
          yield* CLAIM.write(goneClaimPath, {
            page: gonePage,
            ts: "2026-12-24T00:00:00+00:00",
            id: "s-gone",
            generation: "g-gone",
            acquisition: "acq-2",
            harness: "claude-code",
            agent: "Claude",
            cwd: "/work",
          });

          const gonePartition = yield* sessionClaimsDir("s-gone");
          yield* fs.makeDirectory(gonePartition, { recursive: true });
          const goneLocator = pathService.join(
            gonePartition,
            pathService.basename(CLAIM.file(goneClaimPath, pathService)),
          );
          yield* fs.symlink(gonePage, goneLocator);

          // Remove gonePage from disk; heldClaims must retire its claim + locator + empty partition.
          yield* fs.remove(gonePage, { recursive: true });
          const remaining = yield* heldClaims();
          assert.strictEqual(remaining.length, 1);
          assert.strictEqual(remaining[0]!.page, livePage);
          assert.isUndefined(yield* CLAIM.read(goneClaimPath));
          assert.isFalse(yield* fs.exists(goneLocator));
          assert.isFalse(yield* fs.exists(gonePartition));

          // resolvedClaims + claimIsActive + generation mismatch.
          const resolved = yield* resolvedClaims();
          assert.strictEqual(resolved.length, 1);
          assert.strictEqual(resolved[0]!.session?.turn, "t1");
          assert.isTrue(yield* claimIsActive(resolved[0]));
          assert.isDefined(yield* sessionRecord("s1"));

          const staleGen = yield* resolveClaim({
            ...remaining[0]!,
            generation: "old-gen",
          });
          assert.isFalse(yield* claimIsActive(staleGen));

          // hostKey mints access@13.json with 0o600 and stays stable.
          const token1 = yield* hostKey();
          const token2 = yield* hostKey();
          assert.strictEqual(token1, token2);
          assert.isTrue(token1.length >= 20);
          const accessFile = ACCESS.file(
            pathService.join(yield* stateHome(), "access.json"),
            pathService,
          );
          const accessStat = yield* fs.stat(accessFile);
          assert.strictEqual(accessStat.mode & 0o7777, 0o600);

          // pageOrigin brackets IPv6; pageUrl combines origin + HMAC root + query.
          assert.strictEqual(pageOrigin("127.0.0.1", 8080), "http://127.0.0.1:8080");
          assert.strictEqual(pageOrigin("::1", 8080), "http://[::1]:8080");
          assert.strictEqual(
            pageUrl(livePage, "127.0.0.1", 8080, token1),
            `http://127.0.0.1:8080${pageRoot(livePage, token1)}/?t=${token1}`,
          );
          assert.strictEqual(SERVICE.since, 15);
        }).pipe(Effect.provide(Layer.mergeAll(LiveBaseLayer, envLayer)));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
