import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Database } from "bun:sqlite";
import { ConfigProvider, Effect, FileSystem, Layer, Path, PlatformError } from "effect";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
import { FileLock } from "../platform/file-lock";
import { ProcessInfo } from "../platform/process-info";
import { canonicalPath } from "../storage/files";
import { StateHome } from "../storage/state-home";
import {
  ACCESS,
  CLAIM,
  heldClaims,
  pageOrigin,
  pageRoot,
  pageUrl,
  readHostKey,
} from "./claims";
import {
  ANTIGRAVITY_ENDPOINT,
  claimIsActive,
  harnessOwner,
  HarnessReaders,
  resolvedClaims,
  sessionHarness,
  uncountedName,
} from "./harnesses";
import { SESSION, SESSION_SUFFIX, sessionRecord, type SessionRecord } from "./sessions";

const makeSession = (overrides: Partial<SessionRecord> = {}): SessionRecord => ({
  id: "s1",
  generation: "gen-1",
  ended: null,
  turn: null,
  turn_opened: null,
  turn_closed: null,
  began: "2026-12-24T00:00:00+00:00",
  revision: 1,
  provider: false,
  owner: { pid: process.pid },
  ...overrides,
});

const writeShapedRecord = (
  record: { file(basePath: string, pathService: Path.Path): string },
  format: string,
  basePath: string,
  value: Record<string, unknown>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const target = record.file(basePath, pathService);
    yield* fs.makeDirectory(pathService.dirname(target), { recursive: true });
    yield* fs.writeFileString(target, `${JSON.stringify({ format, ...value })}\n`);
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
) => {
  const envLayer = ConfigProvider.layer(ConfigProvider.fromEnvRecord(env));
  const stateLayer = StateHome.layer.pipe(Layer.provide(envLayer));
  const readersLayer = HarnessReaders.layer.pipe(
    Layer.provide(envLayer),
    Layer.provideMerge(stateLayer),
    Layer.provideMerge(ProcessInfo.layer),
    Layer.provideMerge(httpLayer),
  );
  return Layer.mergeAll(readersLayer, FileLock.layer, envLayer).pipe(
    Layer.provideMerge(BunServices.layer),
  );
};

describe("agents/sessions, agents/harnesses, and agents/claims", () => {
  it("strips Questions leaf counters cleanly in uncountedName", () => {
    assert.strictEqual(uncountedName("🍃2 Fix the build"), "Fix the build");
    assert.strictEqual(uncountedName("🍃12 Ship notes"), "Ship notes");
    assert.strictEqual(uncountedName("🍃notanumber Title"), "🍃notanumber Title");
    assert.strictEqual(uncountedName("Plain title"), "Plain title");
  });

  it.live(
    "ownerLives checks all owner kinds including Antigravity GetConversation (with body timeout) and unknown future owners",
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
        const partialAppFile = pathService.join(dir, "app-partial.json");
        yield* fs.writeFileString(
          partialAppFile,
          JSON.stringify({ cliSessionId: "s-app" }),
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
          const home = yield* StateHome;
          const readers = yield* HarnessReaders;

          // Ended session is never live even with a live PID.
          assert.isFalse(
            yield* readers.ownerLives(
              { id: "s1", pid: process.pid },
              makeSession({ ended: "2026-12-24T00:01:00+00:00" }),
            ),
          );
          assert.isTrue(
            yield* readers.ownerLives({ id: "s1", pid: process.pid }, makeSession()),
          );
          assert.isFalse(
            yield* readers.ownerLives({ id: "s1", pid: 999_999_999 }, makeSession()),
          );
          assert.isTrue(
            yield* readers.ownerLives(
              { id: "s1", app_server: process.pid },
              makeSession(),
            ),
          );

          // Job owner
          assert.isTrue(
            yield* readers.ownerLives({ id: "s1", job: jobDir }, makeSession()),
          );
          assert.isFalse(
            yield* readers.ownerLives(
              { id: "s1", job: pathService.join(dir, "missing-job") },
              makeSession(),
            ),
          );

          // Claude desktop app owner (including partial/malformed JSON safety)
          assert.isTrue(
            yield* readers.ownerLives({ id: "s-app", app: appFile }, makeSession()),
          );
          assert.isFalse(
            yield* readers.ownerLives(
              { id: "s-app", app: archivedAppFile },
              makeSession(),
            ),
          );
          assert.isFalse(
            yield* readers.ownerLives(
              { id: "s-app", app: partialAppFile },
              makeSession(),
            ),
          );
          assert.isFalse(
            yield* readers.ownerLives({ id: "other", app: appFile }, makeSession()),
          );

          // Desktop Codex chat owner
          assert.isTrue(
            yield* readers.ownerLives(
              { id: "s-chat", chat: true },
              makeSession({ transcript_path: chatFile }),
            ),
          );
          assert.isFalse(
            yield* readers.ownerLives({ id: "s-chat", chat: true }, makeSession()),
          );

          // Antigravity owner across live, archived, deleted, CLI 404, and stalled response body.
          for (const sid of [
            "agy-live",
            "agy-archived",
            "agy-deleted",
            "agy-cli",
            "agy-stalled-body",
          ]) {
            yield* writeShapedRecord(
              ANTIGRAVITY_ENDPOINT,
              "leaf-antigravity/66",
              home.sessionFile(sid, "antigravity"),
              { address: "127.0.0.1:58802", token: "secret-tok", pid: process.pid },
            );
          }
          assert.isTrue(
            yield* readers.ownerLives(
              { id: "agy-live", antigravity: process.pid },
              makeSession(),
            ),
          );
          assert.isFalse(
            yield* readers.ownerLives(
              { id: "agy-archived", antigravity: process.pid },
              makeSession(),
            ),
          );
          assert.isFalse(
            yield* readers.ownerLives(
              { id: "agy-deleted", antigravity: process.pid },
              makeSession(),
            ),
          );
          assert.isTrue(
            yield* readers.ownerLives(
              { id: "agy-cli", antigravity: process.pid },
              makeSession(),
            ),
          );
          // Stalled body after 200 headers must time out cleanly at 1.5s (treating session live).
          assert.isTrue(
            yield* readers.ownerLives(
              { id: "agy-stalled-body", antigravity: process.pid },
              makeSession(),
            ),
          );

          // Empty owner owns nothing; unknown future owner kind reads as live until ended.
          assert.isFalse(yield* readers.ownerLives({ id: "s1" }, makeSession()));
          assert.isTrue(
            yield* readers.ownerLives({ id: "s1", future_kind: "xyz" }, makeSession()),
          );
        }).pipe(Effect.provide(makeTestLayer({ XDG_STATE_HOME: dir }, agyHttp)));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "sessionName resolves Claude Code, Codex, Antigravity (RPC + SQLite), and returns null for other harnesses",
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

        // Claude Code registry with live record (Questions count) + stale dead record.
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

        yield* Effect.gen(function* () {
          const home = yield* StateHome;
          const readers = yield* HarnessReaders;

          for (const sid of ["agy-title", "agy-summary", "agy-cli"]) {
            yield* writeShapedRecord(
              ANTIGRAVITY_ENDPOINT,
              "leaf-antigravity/66",
              home.sessionFile(sid, "antigravity"),
              {
                address: "127.0.0.1:58802",
                token: "",
                pid: process.pid,
                app_data: appData,
              },
            );
          }

          assert.strictEqual(
            yield* readers.sessionName(
              { harness: "claude-code", id: "cc-1", generation: "g1" },
              undefined,
            ),
            "Fix the build",
          );
          assert.strictEqual(
            yield* readers.sessionName(
              { harness: "claude-code", id: "cc-job", generation: "gen-job" },
              makeSession({
                generation: "gen-job",
                owner: { job: jobDir },
              }),
            ),
            "Background review",
          );
          assert.strictEqual(
            yield* readers.sessionName(
              { harness: "codex", id: "cx-1", generation: "g1" },
              undefined,
            ),
            "Renamed thread",
          );
          assert.strictEqual(
            yield* readers.sessionName(
              { harness: "antigravity", id: "agy-title", generation: "g1" },
              undefined,
            ),
            "Desktop Title",
          );
          assert.strictEqual(
            yield* readers.sessionName(
              { harness: "antigravity", id: "agy-summary", generation: "g1" },
              undefined,
            ),
            "State Summary Title",
          );
          assert.strictEqual(
            yield* readers.sessionName(
              { harness: "antigravity", id: "agy-cli", generation: "g1" },
              undefined,
            ),
            "CLI Summary Title",
          );
          assert.isNull(
            yield* readers.sessionName(
              { harness: "pi", id: "p1", generation: "g1" },
              undefined,
            ),
          );
          assert.isNull(
            yield* readers.sessionName(
              { harness: "embedded", id: "e1", generation: "g1" },
              undefined,
            ),
          );
          assert.isNull(
            yield* readers.sessionName(
              { harness: "future-harness", id: "f1", generation: "g1" },
              undefined,
            ),
          );
        }).pipe(
          Effect.provide(
            makeTestLayer(
              {
                XDG_STATE_HOME: dir,
                CLAUDE_CONFIG_DIR: claudeConfig,
                CODEX_HOME: codexHome,
              },
              agyHttp,
            ),
          ),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "heldClaims retires gone pages/locators, ignores unread malformed fields, recovers unreadable claims/, and readHostKey never mints",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-claims-" });

        yield* Effect.gen(function* () {
          const home = yield* StateHome;
          const livePage = yield* canonicalPath(pathService.join(dir, "live-page"));
          const gonePage = yield* canonicalPath(pathService.join(dir, "gone-page"));
          yield* fs.makeDirectory(livePage);
          yield* fs.makeDirectory(gonePage);

          // Write SESSION with an extra unknown field +
          // CLAIM with malformed unread `wake.state`: neither may fail decoding.
          yield* writeShapedRecord(
            SESSION,
            "leaf-session/69",
            home.sessionFile("s1", SESSION_SUFFIX),
            {
              id: "s1",
              generation: "g-live",
              ended: null,
              turn: "t1",
              turn_opened: "2026-12-24T00:00:00+00:00",
              turn_closed: null,
              began: "2026-12-24T00:00:00+00:00",
              revision: 1,
              provider: false,
              owner: { pid: process.pid },
              extraUnknown: 12345,
            },
          );

          const liveClaimPath = home.claimPath(livePage);
          const goneClaimPath = home.claimPath(gonePage);
          yield* writeShapedRecord(CLAIM, "leaf-claim/68", liveClaimPath, {
            page: livePage,
            ts: "2026-12-24T00:00:00+00:00",
            id: "s1",
            generation: "g-live",
            acquisition: "acq-1",
            harness: "claude-code",
            agent: "Claude",
            cwd: "/work",
            wake: { state: "bogus-future-wake-state", attempts: "not-an-int" },
          });
          yield* writeShapedRecord(CLAIM, "leaf-claim/68", goneClaimPath, {
            page: gonePage,
            ts: "2026-12-24T00:00:00+00:00",
            id: "s-gone",
            generation: "g-gone",
            acquisition: "acq-2",
            harness: "claude-code",
            agent: "Claude",
            cwd: "/work",
          });

          const gonePartition = home.sessionClaimsDir("s-gone");
          yield* fs.makeDirectory(gonePartition, { recursive: true });
          const goneLocator = pathService.join(
            gonePartition,
            pathService.basename(CLAIM.file(goneClaimPath, pathService)),
          );
          yield* fs.symlink(gonePage, goneLocator);

          // Remove gonePage; heldClaims must retire its claim, locator, and empty partition.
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
          assert.isTrue(yield* claimIsActive(resolved[0]));
          assert.isDefined(yield* sessionRecord("s1"));
          assert.isFalse(
            yield* claimIsActive({
              claim: { ...remaining[0]!, generation: "old-gen" },
              session: resolved[0]!.session,
            }),
          );

          // readHostKey returns undefined without minting access@13.json, then reads it once present.
          assert.isUndefined(yield* readHostKey());
          assert.isFalse(yield* fs.exists(ACCESS.file(home.accessPath, pathService)));
          yield* writeShapedRecord(ACCESS, "leaf-access/13", home.accessPath, {
            token: "test-token-123",
          });
          assert.strictEqual(yield* readHostKey(), "test-token-123");

          assert.strictEqual(pageOrigin("127.0.0.1", 8080), "http://127.0.0.1:8080");
          assert.strictEqual(pageOrigin("::1", 8080), "http://[::1]:8080");
          assert.strictEqual(
            pageUrl(livePage, "127.0.0.1", 8080, "test-token-123"),
            `http://127.0.0.1:8080${pageRoot(livePage, "test-token-123")}/?t=test-token-123`,
          );
        }).pipe(Effect.provide(makeTestLayer({ XDG_STATE_HOME: dir })));

        // Unreadable claims/ directory recovers cleanly to [] instead of failing.
        const deniedClaimsFs = FileSystem.layerNoop({
          readDirectory: (p) =>
            Effect.fail(
              PlatformError.systemError({
                _tag: "PermissionDenied",
                module: "FileSystem",
                method: "readDirectory",
                pathOrDescriptor: p,
              }),
            ),
        });
        const mockState = Layer.succeed(
          StateHome,
          StateHome.of({
            claimsHome: "/state/leaf/claims",
            claimsLockPath: "/state/leaf/claims.lock",
            pageListingsDir: "/state/leaf/page-listings",
            accessPath: "/state/leaf/access.json",
            sessionsHome: "/state/leaf/sessions",
            sessionFile: (sid, suffix) => `/state/leaf/sessions/${sid}.${suffix}`,
            claimPath: (p) => `/state/leaf/claims/${p}.json`,
            sessionClaimsDir: (sid) => `/state/leaf/claims/${sid}`,
            pageListingPath: (p) => `/state/leaf/page-listings/${p}.json`,
          }),
        );
        const deniedClaims = yield* heldClaims().pipe(
          Effect.provide(
            Layer.mergeAll(deniedClaimsFs, Path.layer, FileLock.layer, mockState),
          ),
        );
        assert.deepStrictEqual(deniedClaims, []);
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "sessionHarness resolves environment harnesses, ancestor tie-breaks, and harnessOwner rules",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-howner-" });

        const makeOwnerLayer = (
          env: Record<string, string | undefined>,
          procOverride?: ProcessInfo["Service"],
        ) => {
          const envLayer = ConfigProvider.layer(ConfigProvider.fromEnvRecord(env));
          const stateLayer = StateHome.layer.pipe(Layer.provide(envLayer));
          const procLayer =
            procOverride !== undefined
              ? Layer.succeed(ProcessInfo, procOverride)
              : ProcessInfo.layer;
          return Layer.mergeAll(stateLayer, procLayer, envLayer);
        };

        const runWith = <A, E>(
          eff: Effect.Effect<
            A,
            E,
            FileSystem.FileSystem | Path.Path | ProcessInfo | StateHome
          >,
          env: Record<string, string | undefined>,
          procOverride?: ProcessInfo["Service"],
        ) =>
          eff.pipe(
            Effect.provide(
              makeOwnerLayer({ XDG_STATE_HOME: dir, ...env }, procOverride),
            ),
          );

        // Outside any harness -> undefined.
        assert.isUndefined(yield* runWith(sessionHarness(), {}));

        // Claude Code with LEAF_AGENT override + pid owner.
        const claude = yield* runWith(sessionHarness(), {
          CLAUDE_CODE_SESSION_ID: "cc-1",
          LEAF_AGENT: "Worker",
        });
        assert.deepStrictEqual(claude, {
          name: "claude-code",
          session: "cc-1",
        });
        assert.deepStrictEqual(
          yield* runWith(harnessOwner(claude!), { CLAUDE_PID: String(process.pid) }),
          { pid: process.pid },
        );

        // Missing or non-integer CLAUDE_PID is refused cleanly (no ValueError crash).
        const badPid = yield* Effect.flip(
          runWith(harnessOwner(claude!), { CLAUDE_PID: "not-a-pid" }),
        );
        assert.strictEqual(badPid._tag, "RefusedError");
        assert.include(badPid.message, "CLAUDE_PID is unset");

        // CLAUDE_JOB_DIR matching session returns canonical job owner; mismatched falls back to pid; missing state.json refuses.
        const jobDir = yield* canonicalPath(pathService.join(dir, "job-a"));
        yield* fs.makeDirectory(jobDir);
        const missingJob = yield* Effect.flip(
          runWith(harnessOwner(claude!), {
            CLAUDE_JOB_DIR: jobDir,
            CLAUDE_PID: String(process.pid),
          }),
        );
        assert.strictEqual(missingJob._tag, "RefusedError");
        assert.include(missingJob.message, "CLAUDE_JOB_DIR names no job record");

        yield* fs.writeFileString(
          pathService.join(jobDir, "state.json"),
          JSON.stringify({ sessionId: "cc-1" }),
        );
        assert.deepStrictEqual(
          yield* runWith(harnessOwner(claude!), {
            CLAUDE_JOB_DIR: jobDir,
            CLAUDE_PID: String(process.pid),
          }),
          { job: jobDir },
        );
        yield* fs.writeFileString(
          pathService.join(jobDir, "state.json"),
          JSON.stringify({ sessionId: "other-session" }),
        );
        assert.deepStrictEqual(
          yield* runWith(harnessOwner(claude!), {
            CLAUDE_JOB_DIR: jobDir,
            CLAUDE_PID: String(process.pid),
          }),
          { pid: process.pid },
        );

        // Nested harnesses: nearer ancestor wins (Pi inside Claude Code).
        const fakeProc: ProcessInfo["Service"] = {
          pidAlive: () => Effect.succeed(true),
          processInfo: () => Effect.undefined,
          ancestry: () =>
            Effect.succeed([
              { pid: 300, name: "bun" },
              { pid: 200, name: "pi" },
              { pid: 100, name: "claude" },
            ]),
          processArgv: (pid) =>
            Effect.succeed(
              pid === 400
                ? ["codex", "app-server", "--analytics"]
                : pid === 401
                  ? ["codex", "app-server", "--listen", "unix://"]
                  : undefined,
            ),
        };
        const nested = yield* runWith(
          sessionHarness(),
          {
            CLAUDE_CODE_SESSION_ID: "cc-parent",
            CLAUDE_PID: "100",
            PI_SESSION_ID: "pi-child",
            LEAF_PI_PID: "200",
          },
          fakeProc,
        );
        assert.deepStrictEqual(nested, {
          name: "pi",
          session: "pi-child",
        });
        assert.deepStrictEqual(
          yield* runWith(harnessOwner(nested!), { LEAF_PI_PID: "200" }, fakeProc),
          { pid: 200 },
        );

        // Codex desktop app-server chat vs terminal daemon vs missing ancestor.
        const codexDesktopProc: ProcessInfo["Service"] = {
          ...fakeProc,
          ancestry: () =>
            Effect.succeed([
              { pid: 405, name: "bun" },
              { pid: 400, name: "codex" },
            ]),
        };
        const codexHarness = yield* runWith(
          sessionHarness(),
          { LEAF_SESSION_ID: "cx-1", CODEX_THREAD_ID: "cx-fallback" },
          codexDesktopProc,
        );
        assert.deepStrictEqual(codexHarness, {
          name: "codex",
          session: "cx-1",
        });
        const noTranscriptErr = yield* Effect.flip(
          runWith(harnessOwner(codexHarness!), {}, codexDesktopProc),
        );
        assert.strictEqual(noTranscriptErr._tag, "RefusedError");
        assert.include(noTranscriptErr.message, "validated native transcript");

        const rollout = pathService.join(dir, "rollout.jsonl");
        yield* fs.writeFileString(rollout, "{}\n");
        yield* runWith(
          Effect.gen(function* () {
            const home = yield* StateHome;
            yield* SESSION.write(home.sessionFile("cx-1", SESSION_SUFFIX), {
              ...makeSession({ id: "cx-1", owner: { chat: true } }),
              transcript_path: rollout,
            });
          }),
          {},
        );
        assert.deepStrictEqual(
          yield* runWith(harnessOwner(codexHarness!), {}, codexDesktopProc),
          { chat: true },
        );

        // Codex terminal daemon (`unix://` in argv) uses pid owner.
        const codexDaemonProc: ProcessInfo["Service"] = {
          ...fakeProc,
          ancestry: () =>
            Effect.succeed([
              { pid: 405, name: "bun" },
              { pid: 401, name: "codex" },
            ]),
        };
        assert.deepStrictEqual(
          yield* runWith(harnessOwner(codexHarness!), {}, codexDaemonProc),
          { pid: 401 },
        );

        // Antigravity owner records 0o600 endpoint and enforces sandbox remedy.
        const agyProc: ProcessInfo["Service"] = {
          ...fakeProc,
          ancestry: () =>
            Effect.succeed([
              { pid: 505, name: "bun" },
              { pid: 500, name: "language_server" },
            ]),
        };
        const agyHarness = yield* runWith(
          sessionHarness(),
          { ANTIGRAVITY_CONVERSATION_ID: "agy-1" },
          agyProc,
        );
        assert.deepStrictEqual(agyHarness, {
          name: "antigravity",
          session: "agy-1",
        });
        assert.deepStrictEqual(
          yield* runWith(
            harnessOwner(agyHarness!),
            {
              ANTIGRAVITY_LS_ADDRESS: "127.0.0.1:45678",
              ANTIGRAVITY_CSRF_TOKEN: "secret-tok",
            },
            agyProc,
          ),
          { antigravity: 500 },
        );
        yield* runWith(
          Effect.gen(function* () {
            const home = yield* StateHome;
            const epPath = home.sessionFile("agy-1", "antigravity");
            const stored = yield* ANTIGRAVITY_ENDPOINT.read(epPath);
            assert.deepStrictEqual(stored, {
              address: "127.0.0.1:45678",
              token: "secret-tok",
              pid: 500,
            });
            const epStat = yield* fs.stat(
              ANTIGRAVITY_ENDPOINT.file(epPath, pathService),
            );
            assert.strictEqual(epStat.mode & 0o7777, 0o600);
          }),
          {},
        );

        const sandboxErr = yield* Effect.flip(
          runWith(harnessOwner(agyHarness!), { SANDBOX_RUNTIME: "1" }, agyProc),
        );
        assert.strictEqual(sandboxErr._tag, "RefusedError");
        assert.include(sandboxErr.message, "SANDBOX_RUNTIME=1");

        const agySandboxErr = yield* Effect.flip(
          runWith(
            harnessOwner(agyHarness!),
            {
              ANTIGRAVITY_AGENT: "1",
              ANTIGRAVITY_LS_ADDRESS: "127.0.0.1:1",
            },
            agyProc,
          ),
        );
        assert.strictEqual(agySandboxErr._tag, "RefusedError");
        assert.include(agySandboxErr.message, "BypassSandbox: true");
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
