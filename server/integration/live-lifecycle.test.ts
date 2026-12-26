/**
 * End-to-end in-process Effect integration tests for Leaf's unified live
 * server, agent claim/session/hook/wake/delivery/thread lifecycle, detached
 * `startPage` hosting, and command note queueing (`tellAgent`).
 *
 * Uses the real production `LiveServingLayer` and `LiveLayer` with zero no-op
 * layers, real TCP sockets on `127.0.0.1:0`, a real Unix domain socket for
 * Claude Code peer wake delivery, real hook dispatch, and live SSE streaming.
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  Clock,
  Config,
  ConfigProvider,
  DateTime,
  Deferred,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Path,
  Predicate,
  Scope,
  Stream,
} from "effect";
import { Command } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { queuedAgentLines } from "../agents/agent-queue";
import { Claims } from "../agents/claims";
import { Delivery, inlineDelivery } from "../agents/delivery";
import { Harnesses } from "../agents/harnesses/index";
import { Hooks } from "../agents/hooks";
import { startEvent } from "../agents/page-ops";
import { Presence } from "../agents/presence";
import { PAGE_CLAIM } from "../agents/schemas";
import { Sessions } from "../agents/sessions";
import { eventually } from "../agents/test-helpers";
import { Thread } from "../agents/thread";
import { threadCommand } from "../commands/thread";
import { LiveLayer } from "../live-layer";
import { LiveServingLayer } from "../serving-layer";
import {
  cmdClaim,
  cmdClose,
  cmdRelease,
  cmdStop,
  startManagedPageServer,
  startPage,
} from "../pages/hosting";
import { cmdInit } from "../pages/vendoring";
import { runLeafCommand } from "../platform/cli-presenter";
import { FileLock } from "../platform/file-lock";
import { writeLeaseFd } from "../platform/fs-ops";
import { KERNEL_PROTOCOL, Leases, SERVER_LOCK, SERVING_LOCK } from "../platform/leases";
import { SignalExit } from "../platform/run-main";
import { activateSource } from "../records/activation";
import { writeRefusal } from "../records/admission";
import { readObservations } from "../records/observations";
import { cmdStamp } from "../records/stamping";
import { withPageTransaction } from "../records/transaction";
import { pageListingPath } from "../serving/listing-publisher";
import { PageServices } from "../serving/service-record";
import { readLayerRecord, writeLayerRecord } from "../source/layer";
import { EVENTS_FILE, canonicalPath, pluginRoot } from "../storage/files";
import { StateHome } from "../storage/state-home";

interface SseFrame {
  readonly event: string;
  readonly data: string;
}

const openSseStream = Effect.fn("liveLifecycle.openSseStream")(function* (url: string) {
  const res = yield* Effect.promise(() => fetch(url));
  assert.strictEqual(res.status, 200);
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const nextFrame = Effect.fnUntraced(function* (): Effect.fn.Return<SseFrame | null> {
    while (true) {
      const boundary = buffer.indexOf("\n\n");
      if (boundary !== -1) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        if (block.startsWith(":") || block.trim().length === 0) continue;
        let event = "message";
        const dataLines: Array<string> = [];
        for (const line of block.split("\n")) {
          if (line.startsWith("event:")) event = line.slice(6).trim();
          else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
        }
        return { event, data: dataLines.join("\n") };
      }
      const chunk = yield* Effect.promise(() => reader.read());
      if (chunk.done) return null;
      buffer += decoder.decode(chunk.value, { stream: true });
    }
  });

  yield* Effect.addFinalizer(() =>
    Effect.promise(() => reader.cancel()).pipe(Effect.ignore),
  );

  return { nextFrame };
});

const PAGE_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Live Lifecycle Page</title>
</head>
<body>
  <main class="layout-column">
    <h1 id="title">Live Lifecycle Page</h1>
    <p id="intro">The deployment checklist is ready for review.</p>
  </main>
</body>
</html>
`;

const makeRealServingLayer = (env: Record<string, string>) => {
  const envLayer = ConfigProvider.layer(ConfigProvider.fromEnvRecord(env));
  const sigLayer = Layer.succeed(
    SignalExit,
    SignalExit.of({
      setExitCode: () => Effect.void,
      receivedSignal: Effect.succeed("SIGTERM"),
    }),
  );
  return LiveServingLayer.pipe(
    Layer.provideMerge(envLayer),
    Layer.provideMerge(sigLayer),
    Layer.provideMerge(BunServices.layer),
  );
};

const makeRealFastLayer = (env: Record<string, string>) => {
  const envLayer = ConfigProvider.layer(ConfigProvider.fromEnvRecord(env));
  return LiveLayer.pipe(
    Layer.provideMerge(envLayer),
    Layer.provideMerge(BunServices.layer),
  );
};

const rootWithThread = Command.make("leaf").pipe(
  Command.withSubcommands([threadCommand]),
);

const runCliLines = (args: ReadonlyArray<string>, env: Record<string, string>) =>
  Effect.gen(function* () {
    const stdout: Array<string> = [];
    const stderr: Array<string> = [];
    const result = yield* runLeafCommand(rootWithThread, args, {
      writeStdout: (line) => Effect.sync(() => void stdout.push(line)),
      writeStderr: (line) => Effect.sync(() => void stderr.push(line)),
    });
    return {
      exitCode: result.exitCode,
      stdout: stdout.join("\n"),
      stderr: stderr.join("\n"),
    };
  }).pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnvRecord(env))));

describe("integration/live-lifecycle", () => {
  it.live("says in its exit status which signal ended `leaf server run`", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-server-run-" });
      const page = pathService.join(dir, "page");
      const leafBin = pathService.join(yield* pluginRoot(), "bin", "leaf");
      const env = {
        HOME: pathService.join(dir, "home"),
        XDG_STATE_HOME: pathService.join(dir, "state"),
        PATH: `${pathService.dirname(process.execPath)}:${yield* Config.String("PATH")}`,
      };
      const leaf = (...args: ReadonlyArray<string>) =>
        ChildProcess.make(leafBin, args, { env, stdin: "ignore", stderr: "inherit" });
      yield* spawner.exitCode(leaf("page", "init", page));
      yield* fs.writeFileString(
        pathService.join(page, "index.html"),
        "<!doctype html><html lang=en><head><title>Feeder</title></head><body><main><p>Thistle</p></main></body></html>",
      );

      const statuses = yield* Effect.forEach(
        [
          ["persistent", "SIGINT"],
          ["persistent", "SIGTERM"],
          ["temporary", "SIGINT"],
        ] as const,
        ([lifetime, signal]) =>
          Effect.gen(function* () {
            const server = yield* spawner.spawn(
              leaf("server", "run", page, "--lifetime", lifetime),
            );
            yield* server.stdout.pipe(Stream.take(1), Stream.runDrain);
            process.kill(server.pid, signal);
            return Number(yield* server.exitCode);
          }),
      );
      assert.deepStrictEqual(statuses, [130, 143, 130]);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "drives HTTP comment -> real Unix socket wake -> hook delivery -> tellAgent note queueing -> thread reply -> SSE push -> SIGTERM server_exit & claim close",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const tmpRoot = yield* fs.realPath(
          yield* fs.makeTempDirectoryScoped({ prefix: "leaf-live-lifecycle-" }),
        );
        const stateHome = yield* Config.String("XDG_STATE_HOME");
        const configHome = yield* Config.String("XDG_CONFIG_HOME");
        const claudeConfig = pathService.join(tmpRoot, "claude");
        const claudeSessions = pathService.join(claudeConfig, "sessions");
        const pageDir = pathService.join(tmpRoot, "page");
        const socketPath = pathService.join(tmpRoot, "cc.sock");
        const sessionId = "sess-live-lifecycle-1";
        const peerToken = "tok-live-lifecycle-peer";

        yield* fs.makeDirectory(claudeSessions, { recursive: true });

        // Real Unix domain socket listener simulating a live Claude Code session.
        const wakeReceived = yield* Deferred.make<string>();
        const unixServer = yield* Effect.acquireRelease(
          Effect.sync(() => {
            let received = "";
            return Bun.listen({
              unix: socketPath,
              socket: {
                data(_socket, chunk) {
                  received += new TextDecoder().decode(chunk);
                  if (received.split("\n").filter((l) => l.length > 0).length >= 2) {
                    Deferred.doneUnsafe(wakeReceived, Exit.succeed(received));
                  }
                },
                open() {},
                close() {},
                error() {},
              },
            });
          }),
          (srv) => Effect.sync(() => srv.stop(true)),
        );
        assert.isDefined(unixServer);

        const env = {
          XDG_STATE_HOME: stateHome,
          XDG_CONFIG_HOME: configHome,
          CLAUDE_CODE_SESSION_ID: sessionId,
          CLAUDE_PID: String(process.pid),
          LEAF_DELIVERS: String(process.pid),
          CLAUDE_CONFIG_DIR: claudeConfig,
          LEAF_RENDER_PASS: "off",
        };
        const layer = makeRealServingLayer(env);
        const liveCtx = yield* Layer.build(layer);
        const inLive = <A, E, R>(eff: Effect.Effect<A, E, R>) =>
          eff.pipe(Effect.provide(liveCtx));

        // 1. Initialize & activate real page with bundled `default` package, write peer session, and claim.
        const canonDir = yield* inLive(
          Effect.gen(function* () {
            yield* cmdInit(pageDir, { selected: ["default"] });
            const canon = yield* canonicalPath(pageDir);
            yield* fs.writeFileString(pathService.join(canon, "index.html"), PAGE_HTML);
            yield* activateSource(canon);

            const nowMs = yield* Clock.currentTimeMillis;
            yield* fs.writeFileString(
              pathService.join(claudeSessions, `${process.pid}.json`),
              JSON.stringify({
                sessionId,
                pid: process.pid,
                statusUpdatedAt: nowMs,
                status: "idle",
                name: "Live Lifecycle Session",
                cwd: canon,
                messagingSocketPath: socketPath,
              }),
            );
            yield* fs.writeFileString(
              pathService.join(claudeSessions, `${process.pid}.peer.key`),
              JSON.stringify({ peerToken }),
            );

            const claimed = yield* cmdClaim(canon);
            assert.strictEqual(claimed.session, sessionId);
            assert.strictEqual(claimed.questions, 0);
            assert.strictEqual(claimed.tasks, 0);
            return canon;
          }),
        );

        // 2. Run CLI outside the pre-provided layer so it builds `LiveLayer` via the single production path.
        // Before any hook has run (`turnTakesInput` = false), command advice stays in stdout JSON.
        const unhookedThread = yield* runCliLines(
          [
            "thread",
            "create",
            canonDir,
            "--title",
            "Pre-hook note",
            "--quote",
            "Nowhere on page",
            "--text",
            "Checking fallback output",
          ],
          env,
        );
        assert.strictEqual(unhookedThread.exitCode, 0);
        const unhookedJson = JSON.parse(unhookedThread.stdout) as {
          readonly findings?: ReadonlyArray<Readonly<Record<string, unknown>>>;
        };
        assert.isTrue(
          Array.isArray(unhookedJson.findings) &&
            unhookedJson.findings.some((f) => f["code"] === "unplaced-quote"),
          "advice must stay in command output when no hook has run yet",
        );

        // 3–6. Start live PageServer, POST comment, await Unix socket wake, and deliver via real hook.
        let namedAsItCloses: unknown = "the server hasn't ended";
        const livePhase = yield* inLive(
          Effect.gen(function* () {
            assert.deepStrictEqual(yield* queuedAgentLines(sessionId), []);

            const sessions = yield* Sessions;
            const hooks = yield* Hooks;
            const pageServices = yield* PageServices;

            yield* sessions.promptTurn(sessionId, "turn-open-1");
            yield* sessions.closeTurn(sessionId, { turnId: "turn-open-1" });

            const serverScope = yield* Scope.make();
            const managed = yield* startManagedPageServer(canonDir, {
              host: "127.0.0.1",
              bind: "127.0.0.1",
              lifetime: "session",
            }).pipe(Effect.provideService(Scope.Scope, serverScope));

            const endFiber = yield* Effect.forkScoped(
              managed.waitUntilEnded.pipe(
                Effect.ensuring(
                  pageServices.runningServer(canonDir).pipe(
                    Effect.map((running) => (namedAsItCloses = running)),
                    Effect.ignore,
                    Effect.andThen(Scope.close(serverScope, Exit.void)),
                  ),
                ),
              ),
            );

            const pageRes = yield* Effect.promise(() => fetch(managed.url));
            assert.strictEqual(pageRes.status, 200);
            assert.isDefined(yield* pageServices.runningServer(canonDir));

            const sse = yield* openSseStream(
              `${managed.origin}${managed.pageRoot}/api/news?t=${managed.token}`,
            );
            const initialFrame = yield* sse.nextFrame();
            assert.isNotNull(initialFrame);
            assert.strictEqual(initialFrame!.event, "news");
            const initialReading = (
              JSON.parse(initialFrame!.data) as { readonly reading: string }
            ).reading;

            const postRes = yield* Effect.promise(() =>
              fetch(
                `${managed.origin}${managed.pageRoot}/api/event?t=${managed.token}`,
                {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    kind: "comment",
                    revision: 1,
                    text: "Can we ship this checklist today?",
                    anchor: { element: "intro" },
                  }),
                },
              ),
            );
            assert.strictEqual(postRes.status, 200);
            const postBody = (yield* Effect.promise(() => postRes.json())) as {
              readonly ok: boolean;
              readonly event: { readonly id: string; readonly seq: number };
            };
            assert.isTrue(postBody.ok);
            const commentId = postBody.event.id;

            const wakePayload = yield* Deferred.await(wakeReceived);
            const wakeFrames = wakePayload
              .trim()
              .split("\n")
              .map((line) => JSON.parse(line) as Readonly<Record<string, unknown>>);
            assert.strictEqual(wakeFrames.length, 2);
            assert.strictEqual(wakeFrames[0]!["type"], "auth");
            assert.strictEqual(wakeFrames[0]!["token"], peerToken);
            assert.strictEqual(wakeFrames[1]!["type"], "user");
            assert.strictEqual(wakeFrames[1]!["session_id"], sessionId);
            const wakeMsg = wakeFrames[1]!["message"] as Readonly<
              Record<string, unknown>
            >;
            assert.include(
              String(wakeMsg["content"]),
              "Can we ship this checklist today?",
            );

            const hookOut: Array<string> = [];
            yield* hooks.cmdHook(
              "claude-code",
              {
                hook_event_name: "UserPromptSubmit",
                session_id: sessionId,
                cwd: canonDir,
                prompt: "Please answer the checklist comment.",
              },
              {
                emit: (line) => Effect.sync(() => void hookOut.push(line)),
              },
            );
            assert.isAbove(hookOut.length, 0);
            const hookPayload = JSON.parse(hookOut[0]!) as {
              readonly hookSpecificOutput?: { readonly additionalContext?: string };
            };
            const deliveredText =
              hookPayload.hookSpecificOutput?.additionalContext ?? "";
            assert.include(deliveredText, "Can we ship this checklist today?");

            const parsedInline = inlineDelivery(deliveredText);
            assert.isDefined(parsedInline, "hook output must carry an inline delivery");
            const [deliveredPayload] = parsedInline!;
            const batches = deliveredPayload["batches"] as ReadonlyArray<
              Readonly<Record<string, unknown>>
            >;
            assert.strictEqual(batches.length, 1);
            const readBatch = batches[0]!;
            const handling = readBatch["handling"];
            assert.isTrue(
              Predicate.isObject(handling) && Object.keys(handling).length > 0,
              "hook delivery batch must carry real registry handling clauses",
            );
            const batchEvents = readBatch["events"] as ReadonlyArray<
              Readonly<Record<string, unknown>>
            >;
            const deliveredComment = batchEvents.find((e) => e["id"] === commentId);
            assert.isDefined(deliveredComment);

            return {
              managed,
              endFiber,
              sse,
              initialReading,
              commentId,
              deliveredPayload,
              deliveredComment: deliveredComment!,
            };
          }),
        );

        // Now that the Claude Code hook ran (`turnTakesInput` = true) and the session
        // holds an active claim, `resultCommand` queues advisory notes via `tellAgent`
        // (through `registerAdviceQueue` inside `LiveLayer`) instead of JSON stdout!
        const hookedThread = yield* runCliLines(
          [
            "thread",
            "create",
            canonDir,
            "--title",
            "Hooked note",
            "--quote",
            "Still nowhere on page",
            "--text",
            "Checking queued advice",
          ],
          env,
        );
        assert.strictEqual(hookedThread.exitCode, 0);
        const hookedJson = JSON.parse(hookedThread.stdout) as {
          readonly id: string;
          readonly findings?: ReadonlyArray<unknown>;
        };
        assert.isUndefined(
          hookedJson.findings,
          "queued command advice must be omitted from JSON output",
        );

        // 7–9. Verify queued advice, `page close` refusals, reply -> SSE push, SIGTERM exit, and claim settlement.
        yield* inLive(
          Effect.gen(function* () {
            const claims = yield* Claims;
            const delivery = yield* Delivery;
            const thread = yield* Thread;
            const pageServices = yield* PageServices;
            const {
              managed,
              endFiber,
              sse,
              initialReading,
              commentId,
              deliveredPayload,
              deliveredComment,
            } = livePhase;

            const queuedLines = yield* queuedAgentLines(sessionId);
            assert.isTrue(
              queuedLines.some(
                (line) =>
                  line.includes(`\`leaf thread create\` (${hookedJson.id})`) &&
                  line.includes("finds 'Still nowhere on page' nowhere"),
              ),
              "tellAgent must queue the command note for the agent's next step",
            );

            // Before delivery ack (Claude Code confirms via transcript/ack), `page close` refuses on unacknowledged input.
            const closeUnacked = yield* cmdClose(canonDir).pipe(Effect.flip);
            assert.strictEqual(closeUnacked._tag, "RefusedError");
            assert.include(closeUnacked.message, "not acknowledged");

            // Acknowledge the hook's delivery -> `page close` now refuses because the update still owes an answer.
            const deliveryId = String(deliveredPayload["id"]);
            yield* delivery.cmdDeliveryAck(deliveryId);
            const closeWhileOwed = yield* cmdClose(canonDir).pipe(Effect.flip);
            assert.strictEqual(closeWhileOwed._tag, "RefusedError");
            assert.include(closeWhileOwed.message, "with no answer");

            // Drain the SSE frame produced before posting the reply.
            let readingBeforeReply = initialReading;
            const postCommentFrame = yield* sse.nextFrame();
            assert.isNotNull(postCommentFrame);
            if (postCommentFrame!.event === "news") {
              readingBeforeReply = (
                JSON.parse(postCommentFrame!.data) as { readonly reading: string }
              ).reading;
            }

            // 7. Post agent answer (`thread reply --done`) using delivered `answer.ref`, and observe live SSE push!
            const deliveredAnswer = deliveredComment["answer"] as
              | Readonly<{ readonly ref?: string }>
              | undefined;
            assert.isTrue(
              typeof deliveredAnswer?.ref === "string" &&
                deliveredAnswer.ref.length > 0,
              "delivered comment must include answer.ref",
            );
            const replyEvent = yield* thread.postAnswer(deliveredAnswer!.ref!, {
              done: true,
              text: "Yes — checklist is signed off!",
            });
            assert.strictEqual(replyEvent.kind, "reply");
            assert.strictEqual(replyEvent["responds"], commentId);

            let sawReplyOnState = false;
            for (let attempt = 0; attempt < 20; attempt++) {
              const frame = yield* sse.nextFrame();
              assert.isNotNull(frame);
              if (frame!.event !== "news") continue;
              const reading = (JSON.parse(frame!.data) as { readonly reading: string })
                .reading;
              if (reading === readingBeforeReply) continue;
              const stateRes = yield* Effect.promise(() =>
                fetch(
                  `${managed.origin}${managed.pageRoot}/api/state?t=${managed.token}`,
                ),
              );
              assert.strictEqual(stateRes.status, 200);
              const served = (yield* Effect.promise(() => stateRes.json())) as {
                readonly browser: {
                  readonly views: Readonly<
                    Record<
                      string,
                      {
                        readonly thread: {
                          readonly threads: ReadonlyArray<{
                            readonly id: string;
                            readonly msgs: ReadonlyArray<
                              Readonly<Record<string, unknown>>
                            >;
                          }>;
                        };
                      }
                    >
                  >;
                };
                readonly activity: { readonly answers: ReadonlyArray<unknown> };
              };
              const viewThreads = served.browser.views["1"]?.thread.threads ?? [];
              const foundReply = viewThreads
                .flatMap((t) => t.msgs)
                .find(
                  (msg) =>
                    msg["id"] === replyEvent.id &&
                    msg["text"] === "Yes — checklist is signed off!",
                );
              if (foundReply !== undefined) {
                assert.strictEqual(served.activity.answers.length, 0);
                sawReplyOnState = true;
                break;
              }
            }
            assert.isTrue(
              sawReplyOnState,
              "SSE stream should notify after agent reply",
            );

            // Each event the session wrote, by a command, a hook or an answer, is stored
            // with what the harness says of the session, and the user's comment isn't.
            const stored = (yield* fs.readFileString(
              pathService.join(canonDir, EVENTS_FILE),
            ))
              .trim()
              .split("\n")
              .map((line) => JSON.parse(line) as Readonly<Record<string, unknown>>);
            const bySession = stored.filter((event) => event["session"] === sessionId);
            assert.includeMembers(
              bySession.map((event) => event["kind"]),
              ["comment", "pickup", "reply"],
            );
            for (const { context, kind } of bySession) {
              assert.isTrue(Predicate.isObject(context), String(kind));
              assert.include(context, { harness: "claude-code", cwd: process.cwd() });
            }
            assert.isString(
              (bySession.at(-1)!["context"] as { readonly turn?: unknown }).turn,
            );
            assert.isUndefined(
              stored.find((event) => event["id"] === commentId)!["context"],
            );

            // 8. Interrupting `waitUntilEnded` (SIGTERM path) records a `server_exit` observation with reason `"signal"`.
            yield* Fiber.interrupt(endFiber);
            const exitObs = yield* readObservations(canonDir, {
              types: ["server_exit"],
            });
            assert.isTrue(
              exitObs.some(
                (obs) => obs["reason"] === "signal" && obs["status"] === 143,
              ),
              "SIGTERM interrupt must record server_exit with reason 'signal'",
            );
            // A start must not answer with this server's address while it closes.
            assert.isUndefined(namedAsItCloses);
            assert.isUndefined(yield* pageServices.runningServer(canonDir));

            // 9. Settle claim via `page close` and verify `page claim` + `page release` round-trip.
            const closed = yield* cmdClose(canonDir);
            assert.strictEqual(closed.session, sessionId);
            assert.isNull(yield* claims.read(canonDir));

            yield* cmdClaim(canonDir);
            assert.isNotNull(yield* claims.read(canonDir));
            const released = yield* cmdRelease(canonDir);
            assert.strictEqual(released.session, sessionId);
            assert.isNull(yield* claims.read(canonDir));
          }),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "drives detached `startPage` (isolated XDG_STATE_HOME), multi-page reclaim (#1), inactive-claim cleanup (#1), and `page init` refusal from another live session (#3)",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const tmpRoot = yield* fs.realPath(
          yield* fs.makeTempDirectoryScoped({ prefix: "leaf-start-page-" }),
        );
        const stateHome = yield* Config.String("XDG_STATE_HOME");
        const configHome = yield* Config.String("XDG_CONFIG_HOME");
        const claudeConfig = pathService.join(tmpRoot, "claude");
        const claudeSessions = pathService.join(claudeConfig, "sessions");
        const pageA = pathService.join(tmpRoot, "page-a");
        const pageB = pathService.join(tmpRoot, "page-b");
        const pageC = pathService.join(tmpRoot, "page-c");
        yield* fs.makeDirectory(claudeSessions, { recursive: true });

        const session1 = "sess-owner-1";
        const session2 = "sess-other-2";

        const envFor = (sid: string) => ({
          XDG_STATE_HOME: stateHome,
          XDG_CONFIG_HOME: configHome,
          CLAUDE_CODE_SESSION_ID: sid,
          CLAUDE_PID: String(process.pid),
          CLAUDE_CONFIG_DIR: claudeConfig,
          LEAF_RENDER_PASS: "off",
        });

        // Write live Claude Code registry record for session 1 (bound to this process pid).
        const nowMs = yield* Clock.currentTimeMillis;
        yield* fs.writeFileString(
          pathService.join(claudeSessions, `${process.pid}.json`),
          JSON.stringify({
            sessionId: session1,
            pid: process.pid,
            statusUpdatedAt: nowMs,
            status: "idle",
            name: "Session 1",
            cwd: tmpRoot,
          }),
        );

        let canonA = "";
        let canonB = "";
        let canonC = "";

        // Session 1 initializes A, B, C, starts detached server on A, claims B --alongside,
        // and reclaims A without --alongside (#1).
        yield* Effect.gen(function* () {
          const claims = yield* Claims;
          const harnesses = yield* Harnesses;
          const pageServices = yield* PageServices;
          const sessions = yield* Sessions;

          for (const dir of [pageA, pageB, pageC]) {
            yield* cmdInit(dir, { selected: ["default"] });
            const canon = yield* canonicalPath(dir);
            yield* fs.writeFileString(pathService.join(canon, "index.html"), PAGE_HTML);
            yield* activateSource(canon);
          }
          canonA = yield* canonicalPath(pageA);
          canonB = yield* canonicalPath(pageB);
          canonC = yield* canonicalPath(pageC);

          const harness1 = yield* harnesses.fromEnv;
          assert.isNotNull(harness1);

          // Start detached `_serve` on A using `startPage` (inherits Vitest globalSetup's XDG homes).
          const claimA = yield* claims.prepare(harness1!, canonA, canonA);
          const startedA = yield* Effect.acquireRelease(
            startPage(canonA, { claim: claimA, harness: harness1 }),
            () => cmdStop(canonA).pipe(Effect.ignore),
          );
          assert.isTrue(startedA.url.startsWith("http://"));
          assert.strictEqual(startedA.lifetime, "session");

          const res = yield* Effect.promise(() => fetch(startedA.url));
          assert.strictEqual(res.status, 200);
          assert.include(
            yield* Effect.promise(() => res.text()),
            "Live Lifecycle Page",
          );
          assert.isDefined(yield* pageServices.runningServer(canonA));

          // Claim B with --alongside so session 1 now holds both A and B.
          const claimedB = yield* cmdClaim(canonB, { alongside: true });
          assert.strictEqual(claimedB.session, session1);

          // #1: Re-running `startPage` and `cmdClaim` on already-held page A without `--alongside` MUST succeed!
          const reclaimA = yield* claims.prepare(harness1!, canonA, canonA);
          const restartedA = yield* startPage(canonA, {
            claim: reclaimA,
            harness: harness1,
          });
          assert.strictEqual(restartedA.url, startedA.url);
          const reclaimedA = yield* cmdClaim(canonA);
          assert.strictEqual(reclaimedA.session, session1);

          // Claiming an unheld 3rd page C without `--alongside` MUST still refuse.
          const refusedC = yield* cmdClaim(canonC).pipe(Effect.flip);
          assert.strictEqual(refusedC._tag, "RefusedError");
          assert.include(refusedC.message, "already holds");

          // Stop A cleanly before testing session 2 cross-session refusal (#3).
          assert.isTrue(yield* cmdStop(canonA));
          assert.isUndefined(yield* pageServices.runningServer(canonA));

          // Now verify #3: a SECOND live session calling `cmdInit` on page B (held by live session 1) MUST be refused!
          const initRefused = yield* cmdInit(canonB, { selected: ["default"] }).pipe(
            Effect.provide(makeRealFastLayer(envFor(session2))),
            Effect.flip,
          );
          assert.strictEqual(initRefused._tag, "RefusedError");
          assert.include(initRefused.message, `held by session ${session1}`);

          // #1: Stale inactive claims (e.g. from a prior session generation after
          // release/restart) MUST NOT block claiming a new page without `--alongside`.
          const claimAStored = (yield* claims.read(canonA))!.claim;
          yield* PAGE_CLAIM.write((yield* StateHome).claimPath(canonA), {
            ...claimAStored,
            generation: "stale-gen-0",
          });
          yield* claims.remove(canonB);
          const claimedC = yield* cmdClaim(canonC);
          assert.strictEqual(claimedC.session, session1);

          // #3: Once session 1 ends, its claims are inactive so session 2 can `cmdInit` page C.
          yield* sessions.endSession(session1);
          const initAfterEnd = yield* cmdInit(canonC, {
            selected: ["default"],
            dryRun: true,
          }).pipe(Effect.provide(makeRealFastLayer(envFor(session2))));
          assert.strictEqual(initAfterEnd.page, canonC);
        }).pipe(Effect.provide(makeRealFastLayer(envFor(session1))));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "keeps a live server's listing fresh without browser visits across title, comment, turn close, terminal dialog, waiter lease, agent exit, and stop",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const tmpRoot = yield* fs.realPath(
          yield* fs.makeTempDirectoryScoped({ prefix: "leaf-listing-live-" }),
        );
        const stateHome = pathService.join(tmpRoot, "state");
        const configHome = pathService.join(tmpRoot, "config");
        const claudeConfig = pathService.join(tmpRoot, "claude");
        const claudeSessions = pathService.join(claudeConfig, "sessions");
        const askingDir = pathService.join(tmpRoot, "asking");

        const env = {
          HOME: pathService.join(tmpRoot, "home"),
          XDG_STATE_HOME: stateHome,
          XDG_CONFIG_HOME: configHome,
          CLAUDE_CONFIG_DIR: claudeConfig,
          LEAF_RENDER_PASS: "off",
        };
        const liveCtx = yield* Layer.build(makeRealServingLayer(env));

        yield* Effect.gen(function* () {
          const home = yield* StateHome;
          const sessions = yield* Sessions;
          const claims = yield* Claims;
          const presence = yield* Presence;
          const leases = yield* Leases;
          const pageServices = yield* PageServices;

          yield* cmdInit(askingDir, { selected: [] });
          const asking = yield* canonicalPath(askingDir);
          yield* fs.writeFileString(pathService.join(asking, "index.html"), PAGE_HTML);
          yield* activateSource(asking);

          const neighborRaw = pathService.join(home.pagesDir, "invisible");
          yield* cmdInit(neighborRaw, { selected: [] });
          const neighbor = yield* canonicalPath(neighborRaw);
          yield* fs.writeFileString(
            pathService.join(neighbor, "index.html"),
            PAGE_HTML.replaceAll("Live Lifecycle Page", "Invisible"),
          );
          yield* activateSource(neighbor);

          const agent = yield* Effect.acquireRelease(
            spawner.spawn(
              ChildProcess.make(process.execPath, ["-e", "await Bun.sleep(600_000)"], {
                stdin: "ignore",
                stdout: "ignore",
                stderr: "ignore",
              }),
            ),
            (p) => p.kill().pipe(Effect.ignore),
          );

          const session = yield* sessions.ensure("invisible", {
            kind: "pid",
            pid: agent.pid,
          });
          yield* claims.publish(neighbor, {
            page: neighbor,
            ts: yield* DateTime.now,
            id: "invisible",
            generation: session.generation,
            acquisition: "acq-inv",
            harness: "claude-code",
            agent: "Claude",
            cwd: "/work/invisible",
          });
          const task = yield* withPageTransaction(neighbor, {}, (tx) =>
            tx.appendAdmitted({
              kind: "task",
              author: "agent",
              title: "measuring",
              subject: { kind: "page" },
            }),
          );
          yield* withPageTransaction(neighbor, {}, (tx) =>
            tx.appendAdmitted(startEvent(task.record.id, "measuring", undefined, null)),
          );

          const serverScope = yield* Scope.make();
          const managed = yield* startManagedPageServer(neighbor, {
            host: "127.0.0.1",
            bind: "127.0.0.1",
            lifetime: "persistent",
          }).pipe(Effect.provideService(Scope.Scope, serverScope));
          yield* Effect.forkScoped(
            managed.waitUntilEnded.pipe(
              Effect.ensuring(Scope.close(serverScope, Exit.void)),
            ),
          );

          type ListingRow = {
            readonly title: string;
            readonly session_cwd: string | null;
            readonly activity: {
              readonly state: string;
              readonly presence: string;
              readonly observed_kind: string | null;
              readonly counts: { readonly undelivered: number };
            };
          };
          const awaitListing = (pred: (row: ListingRow) => boolean) =>
            eventually(
              presence.otherPages(asking).pipe(
                Effect.map((rows) => {
                  if (rows.length !== 1) return undefined;
                  const row = rows[0] as unknown as ListingRow;
                  return pred(row) ? row : undefined;
                }),
              ),
            );

          const first = yield* awaitListing((r) => r.activity.state === "running");
          assert.strictEqual(first.session_cwd, "/work/invisible");

          // Source title edit + comment refresh listing without any browser tab.
          yield* fs.writeFileString(
            pathService.join(neighbor, "index.html"),
            PAGE_HTML.replaceAll("Live Lifecycle Page", "Revised unseen"),
          );
          yield* withPageTransaction(neighbor, {}, (tx) =>
            tx.appendAdmitted({
              kind: "comment",
              author: "user",
              revision: 1,
              text: "why?",
            }),
          );
          yield* awaitListing(
            (r) => r.title === "Revised unseen" && r.activity.counts.undelivered === 1,
          );

          // Ending work + closing turn moves presence to "away".
          yield* withPageTransaction(neighbor, {}, (tx) =>
            tx.appendAdmitted({
              kind: "task_status",
              author: "agent",
              item: task.record.id,
              state: "done",
              detail: "done",
            }),
          );
          yield* sessions.closeTurn("invisible");
          yield* awaitListing((r) => r.activity.presence === "away");

          // External Claude Code terminal dialog file flips observed_kind to "terminal" and back.
          yield* fs.makeDirectory(claudeSessions, { recursive: true });
          const ccRecord = pathService.join(claudeSessions, `${agent.pid}.json`);
          const nowMs = yield* Clock.currentTimeMillis;
          yield* fs.writeFileString(
            ccRecord,
            JSON.stringify({
              pid: agent.pid,
              sessionId: "invisible",
              status: "waiting",
              statusUpdatedAt: nowMs + 1000,
            }),
          );
          yield* awaitListing((r) => r.activity.observed_kind === "terminal");
          yield* fs.remove(ccRecord);
          yield* awaitListing((r) => r.activity.presence === "away");

          // Holding waiter lease flips presence to "here" and releasing returns to "away".
          const waitScope = yield* Scope.make();
          yield* leases
            .takeLease(home.sessionLeasePath("invisible", "wait"))
            .pipe(Scope.provide(waitScope));
          yield* awaitListing((r) => r.activity.presence === "here");
          yield* Scope.close(waitScope, Exit.void);
          yield* awaitListing((r) => r.activity.presence === "away");

          // Agent process exit flips presence to "gone" while persistent server keeps serving.
          yield* agent.kill();
          yield* agent.exitCode.pipe(Effect.ignore);
          yield* awaitListing((r) => r.activity.presence === "gone");
          assert.isDefined(yield* pageServices.runningServer(neighbor));

          // Stopping the server clears the listing and retires its listing file.
          assert.isTrue(yield* cmdStop(neighbor));
          assert.deepStrictEqual(yield* presence.otherPages(asking), []);
          assert.isFalse(yield* fs.exists(yield* pageListingPath(neighbor)));
        }).pipe(Effect.provide(liveCtx));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "lists live pages on /api/news?pages=1, skips dead/self/corrupt logs, ignores deleted pages, retires unheld listings, and hides stale listings under a successor server.lock",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const rootDir = yield* pluginRoot();
        const leafBin = pathService.join(rootDir, "bin", "leaf");
        const basePath = yield* Config.String("PATH");
        const tmpRoot = yield* fs.realPath(
          yield* fs.makeTempDirectoryScoped({ prefix: "leaf-neighbors-" }),
        );
        const env = {
          HOME: pathService.join(tmpRoot, "home"),
          XDG_STATE_HOME: pathService.join(tmpRoot, "state"),
          XDG_CONFIG_HOME: pathService.join(tmpRoot, "config"),
          LEAF_RENDER_PASS: "off",
          PATH: `${pathService.dirname(process.execPath)}:${basePath}`,
        };
        const runBin = Effect.fnUntraced(function* (
          args: ReadonlyArray<string>,
          stdinText?: string,
          extraEnv?: Readonly<Record<string, string>>,
        ) {
          const proc = yield* spawner.spawn(
            ChildProcess.make(leafBin, args, {
              env: extraEnv ? { ...env, ...extraEnv } : env,
              cwd: tmpRoot,
              stdin:
                stdinText !== undefined
                  ? Stream.make(new TextEncoder().encode(stdinText))
                  : "ignore",
              stdout: "pipe",
              stderr: "pipe",
            }),
          );
          const [stdout, stderr, code] = yield* Effect.all(
            [
              Stream.mkString(Stream.decodeText(proc.stdout)),
              Stream.mkString(Stream.decodeText(proc.stderr)),
              proc.exitCode,
            ],
            { concurrency: "unbounded" },
          );
          return { exitCode: Number(code), stdout, stderr };
        });
        const liveCtx = yield* Layer.build(makeRealServingLayer(env));

        yield* Effect.gen(function* () {
          const home = yield* StateHome;
          const fileLock = yield* FileLock;
          const sessions = yield* Sessions;
          const claims = yield* Claims;
          const presence = yield* Presence;
          const pageServices = yield* PageServices;

          const makePage = Effect.fnUntraced(function* (
            dir: string,
            title: string | null,
            stamped = true,
          ) {
            yield* cmdInit(dir, { selected: [] });
            const canon = yield* canonicalPath(dir);
            const html =
              title === null
                ? "<!doctype html><html><head></head><body><main><p>Untitled</p></main></body></html>"
                : PAGE_HTML.replaceAll("Live Lifecycle Page", title);
            yield* fs.writeFileString(pathService.join(canon, "index.html"), html);
            yield* activateSource(canon);
            if (stamped) yield* cmdStamp(canon, "v1");
            return canon;
          });

          const startPersistent = Effect.fnUntraced(function* (pageDir: string) {
            const started = yield* Effect.acquireRelease(
              runBin(["server", "start", "--lifetime", "persistent", pageDir]).pipe(
                Effect.map((res) => {
                  assert.strictEqual(res.exitCode, 0, res.stdout + res.stderr);
                  return JSON.parse(res.stdout) as { readonly url: string };
                }),
              ),
              () => cmdStop(pageDir).pipe(Effect.ignore),
            );
            const listPath = yield* pageListingPath(pageDir);
            yield* eventually(
              fs.exists(listPath).pipe(Effect.map((ok) => (ok ? true : undefined))),
            );
            return started;
          });

          const asking = yield* makePage(pathService.join(tmpRoot, "asking"), "Self");
          // Start `asking` before setting up `deleted` so startup `knownPages()` housekeeping
          // does not race with our assertion that `otherPages` itself leaves `deleted`'s claim alone.
          const askingScope = yield* Scope.make();
          const askingServer = yield* startManagedPageServer(asking, {
            host: "127.0.0.1",
            bind: "127.0.0.1",
            lifetime: "persistent",
          }).pipe(Effect.provideService(Scope.Scope, askingScope));
          yield* Effect.addFinalizer(() =>
            Scope.close(askingScope, Exit.void).pipe(Effect.ignore),
          );
          const live = yield* makePage(
            pathService.join(home.pagesDir, "live"),
            "The other page",
          );
          const dead = yield* makePage(
            pathService.join(home.pagesDir, "dead"),
            "A dead server's page",
          );
          const unstamped = yield* makePage(
            pathService.join(home.pagesDir, "unstamped"),
            "Nothing to link",
            false,
          );
          const corrupt = yield* makePage(
            pathService.join(home.pagesDir, "corrupt"),
            "A corrupted page",
          );
          const scratch = yield* makePage(pathService.join(tmpRoot, "scratch"), null);
          const reserved = yield* makePage(
            pathService.join(tmpRoot, "reserved"),
            "Reserved",
          );
          const deleted = yield* makePage(
            pathService.join(tmpRoot, "deleted"),
            "Deleted",
          );

          const [liveStarted, unstampedStarted, corruptStarted, scratchStarted] =
            yield* Effect.all(
              [
                startPersistent(live),
                startPersistent(unstamped),
                startPersistent(corrupt),
                startPersistent(scratch),
              ],
              { concurrency: "unbounded" },
            );

          // Start & stop `dead`, `deleted`, and `reserved` while unclaimed to leave stale listing files behind.
          yield* Effect.forEach(
            [dead, deleted, reserved],
            (dir) => startPersistent(dir).pipe(Effect.andThen(cmdStop(dir))),
            { concurrency: "unbounded" },
          );

          // Claim `live` (Codex, /work/api), `scratch`, and `deleted` after starting persistent servers.
          const s9 = yield* sessions.ensure("s9", { kind: "pid", pid: process.pid });
          yield* sessions.closeTurn("s9");
          yield* claims.publish(live, {
            page: live,
            ts: yield* DateTime.now,
            id: "s9",
            generation: s9.generation,
            acquisition: "acq-s9",
            harness: "codex",
            agent: "Codex",
            cwd: "/work/api",
          });
          const sScratch = yield* sessions.ensure("s-scratch", {
            kind: "pid",
            pid: process.pid,
          });
          yield* claims.publish(scratch, {
            page: scratch,
            ts: yield* DateTime.now,
            id: "s-scratch",
            generation: sScratch.generation,
            acquisition: "acq-sc",
            harness: "claude-code",
            agent: "Claude",
            cwd: tmpRoot,
          });
          const sDel = yield* sessions.ensure("s-del", {
            kind: "pid",
            pid: process.pid,
          });
          yield* claims.publish(deleted, {
            page: deleted,
            ts: yield* DateTime.now,
            id: "s-del",
            generation: sDel.generation,
            acquisition: "acq-del",
            harness: "claude-code",
            agent: "Claude",
            cwd: tmpRoot,
          });
          // Wait for `live`'s publisher to pick up the published claim + closed turn before opening SSE.
          yield* eventually(
            presence.otherPages(asking).pipe(
              Effect.map((rows) => {
                const row = rows.find((r) => r["title"] === "The other page");
                if (
                  row !== undefined &&
                  row["session_cwd"] === "/work/api" &&
                  (row["activity"] as { readonly presence?: string } | undefined)
                    ?.presence === "away"
                ) {
                  return true;
                }
                return undefined;
              }),
            ),
          );
          // Re-create listing files for dead, deleted, reserved to test reader retirement rules.
          const writeFakeListing = (pageDir: string, title: string, srvId: string) =>
            Effect.gen(function* () {
              const p = yield* pageListingPath(pageDir);
              yield* fs.writeFileString(
                p,
                JSON.stringify({
                  page: pageDir,
                  server_id: srvId,
                  url: "http://127.0.0.1:1/",
                  title,
                }),
              );
            });
          yield* writeFakeListing(dead, "A dead server's page", "dead-srv");
          yield* writeFakeListing(deleted, "Deleted", "deleted-srv");
          yield* writeFakeListing(reserved, "Reserved", "reserved-old");
          yield* fs.remove(deleted, { recursive: true });

          // Hold `reserved/server.lock` with `"successor"` (different serverId than listing).
          const reservedLease = yield* fileLock.acquire(
            pathService.join(reserved, SERVER_LOCK),
          );
          yield* writeLeaseFd(reservedLease.fd, "successor");

          // Corrupt `corrupt`'s log after its listing was published.
          yield* fs.writeFileString(
            pathService.join(corrupt, EVENTS_FILE),
            '{"kind": "version", "author"',
          );

          // Read `asking`'s `/api/news?pages=1` SSE `pages` event.
          const sse = yield* openSseStream(
            `${askingServer.origin}${askingServer.pageRoot}/api/news?pages=1&t=${askingServer.token}`,
          );
          let pagesRows: ReadonlyArray<Readonly<Record<string, unknown>>> | undefined;
          for (let i = 0; i < 10; i += 1) {
            const frame = yield* sse.nextFrame();
            if (frame?.event === "pages") {
              pagesRows = (
                JSON.parse(frame.data) as {
                  readonly pages: ReadonlyArray<Readonly<Record<string, unknown>>>;
                }
              ).pages;
              break;
            }
          }
          assert.isDefined(pagesRows);
          const byTitle = new Map(pagesRows!.map((row) => [String(row["title"]), row]));
          assert.deepStrictEqual(
            [...byTitle.keys()],
            ["A corrupted page", "Nothing to link", "scratch", "The other page"],
          );
          assert.strictEqual(
            byTitle.get("A corrupted page")!["url"],
            corruptStarted.url,
          );
          assert.strictEqual(
            byTitle.get("Nothing to link")!["url"],
            unstampedStarted.url,
          );
          assert.strictEqual(byTitle.get("scratch")!["url"], scratchStarted.url);
          assert.strictEqual(byTitle.get("The other page")!["url"], liveStarted.url);
          assert.strictEqual(
            byTitle.get("The other page")!["session_cwd"],
            "/work/api",
          );
          assert.strictEqual(
            (
              byTitle.get("The other page")!["activity"] as {
                readonly presence: string;
              }
            ).presence,
            "away",
          );
          for (const row of byTitle.values()) {
            assert.isFalse("answers" in (row["activity"] as Record<string, unknown>));
          }

          // Reader retired dead & deleted listings, kept live & reserved listings, and left deleted's claim.
          assert.isTrue(yield* fs.exists(yield* pageListingPath(live)));
          assert.isTrue(yield* fs.exists(yield* pageListingPath(reserved)));
          assert.isFalse(yield* fs.exists(yield* pageListingPath(dead)));
          assert.isFalse(yield* fs.exists(yield* pageListingPath(deleted)));
          assert.isTrue(
            yield* fs.exists(PAGE_CLAIM.file(home.claimPath(deleted), pathService)),
          );

          // Stop `scratch` while keeping `enabled: true` (as a crash/restart leaves it), hold
          // `server.lock` as `"starting-server"` -> not advertised; hook revival -> new serverId at same port!
          const prevScratch = (yield* pageServices.runningServer(scratch))!;
          yield* cmdStop(scratch);
          yield* pageServices.writeService(scratch, {
            ...prevScratch,
            enabled: true,
            serverId: "",
          });
          const startingScope = yield* Scope.make();
          const startingLock = yield* fileLock
            .acquire(pathService.join(scratch, SERVER_LOCK))
            .pipe(Scope.provide(startingScope));
          yield* writeLeaseFd(startingLock.fd, "starting-server");
          assert.isUndefined(yield* pageServices.runningServer(scratch));
          assert.isFalse(
            (yield* presence.otherPages(asking)).some((r) => r["title"] === "scratch"),
          );
          yield* Scope.close(startingScope, Exit.void);

          const hookRevive = yield* runBin(
            ["hook", "--harness", "claude-code"],
            JSON.stringify({
              hook_event_name: "UserPromptSubmit",
              session_id: "s-scratch",
              cwd: tmpRoot,
            }),
            { CLAUDE_PID: String(process.pid) },
          );
          assert.strictEqual(
            hookRevive.exitCode,
            0,
            hookRevive.stdout + hookRevive.stderr,
          );
          const revived = yield* eventually(pageServices.runningServer(scratch));
          assert.strictEqual(revived.port, prevScratch.port);
          assert.notStrictEqual(revived.serverId, prevScratch.serverId);
          yield* eventually(
            presence
              .otherPages(asking)
              .pipe(
                Effect.map((rows) =>
                  rows.some((r) => r["title"] === "scratch") ? true : undefined,
                ),
              ),
          );
        }).pipe(Effect.provide(liveCtx));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "recovers listing publication after claim corruption without restarting and never lets a transaction-blocked listing read block server stop",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const rootDir = yield* pluginRoot();
        const leafBin = pathService.join(rootDir, "bin", "leaf");
        const basePath = yield* Config.String("PATH");
        const tmpRoot = yield* fs.realPath(
          yield* fs.makeTempDirectoryScoped({ prefix: "leaf-listing-repair-" }),
        );
        const env = {
          HOME: pathService.join(tmpRoot, "home"),
          XDG_STATE_HOME: pathService.join(tmpRoot, "state"),
          XDG_CONFIG_HOME: pathService.join(tmpRoot, "config"),
          LEAF_RENDER_PASS: "off",
          PATH: `${pathService.dirname(process.execPath)}:${basePath}`,
        };
        const liveCtx = yield* Layer.build(makeRealFastLayer(env));

        yield* Effect.gen(function* () {
          const home = yield* StateHome;
          const presence = yield* Presence;
          const pageServices = yield* PageServices;
          const sessions = yield* Sessions;
          const claims = yield* Claims;

          const askingDir = pathService.join(tmpRoot, "asking");
          yield* cmdInit(askingDir, { selected: [] });
          const asking = yield* canonicalPath(askingDir);

          const neighborRaw = pathService.join(home.pagesDir, "broken-listing");
          yield* cmdInit(neighborRaw, { selected: [] });
          const neighbor = yield* canonicalPath(neighborRaw);
          yield* fs.writeFileString(
            pathService.join(neighbor, "index.html"),
            PAGE_HTML.replaceAll("Live Lifecycle Page", "Repairable"),
          );
          yield* activateSource(neighbor);

          yield* Effect.acquireRelease(
            spawner
              .exitCode(
                ChildProcess.make(
                  leafBin,
                  ["server", "start", "--lifetime", "persistent", neighbor],
                  { env, cwd: tmpRoot, stdin: "ignore", stderr: "inherit" },
                ),
              )
              .pipe(
                Effect.tap((c) => Effect.sync(() => assert.strictEqual(Number(c), 0))),
              ),
            () => cmdStop(neighbor).pipe(Effect.ignore),
          );
          yield* eventually(
            presence
              .otherPages(asking)
              .pipe(Effect.map((rows) => (rows.length === 1 ? rows : undefined))),
          );
          const original = (yield* pageServices.runningServer(neighbor))!;

          // Corrupt the page's claim file -> publisher logs `page_listing_publication_failed` while same serverId stays up.
          const claimFile = PAGE_CLAIM.file(home.claimPath(neighbor), pathService);
          yield* fs.makeDirectory(pathService.dirname(claimFile), { recursive: true });
          yield* fs.writeFileString(claimFile, "{invalid");

          const failed = yield* eventually(
            readObservations(neighbor, {
              types: ["page_listing_publication_failed"],
            }).pipe(Effect.map((obs) => (obs.length > 0 ? obs : undefined))),
          );
          assert.strictEqual(failed[0]!["source"], "server");
          assert.strictEqual(
            (yield* pageServices.runningServer(neighbor))?.serverId,
            original.serverId,
          );

          // Repair claim + declare running work -> SAME server incarnation recovers listing publication.
          yield* fs.remove(claimFile);
          const sess = yield* sessions.ensure("repaired-sess", {
            kind: "pid",
            pid: process.pid,
          });
          yield* claims.publish(neighbor, {
            page: neighbor,
            ts: yield* DateTime.now,
            id: "repaired-sess",
            generation: sess.generation,
            acquisition: "acq-rep",
            harness: "claude-code",
            agent: "Claude",
            cwd: tmpRoot,
          });
          const t = yield* withPageTransaction(neighbor, {}, (tx) =>
            tx.appendAdmitted({
              kind: "task",
              author: "agent",
              title: "repaired",
              subject: { kind: "page" },
            }),
          );
          yield* withPageTransaction(neighbor, {}, (tx) =>
            tx.appendAdmitted(startEvent(t.record.id, "repaired", undefined, null)),
          );
          const [row] = yield* eventually(
            presence
              .otherPages(asking)
              .pipe(
                Effect.map((rows) =>
                  rows.length === 1 &&
                  (rows[0]!["activity"] as { readonly detail: string }).detail ===
                    "repaired"
                    ? rows
                    : undefined,
                ),
              ),
          );
          assert.strictEqual(
            (row!["activity"] as { readonly state: string }).state,
            "running",
          );
          assert.strictEqual(
            (yield* pageServices.runningServer(neighbor))?.serverId,
            original.serverId,
          );

          // Holding `events.jsonl` (blocking any listing read) MUST NOT block `cmdStop`.
          yield* withPageTransaction(neighbor, {}, () =>
            Effect.gen(function* () {
              yield* fs.writeFileString(
                pathService.join(neighbor, "index.html"),
                PAGE_HTML.replaceAll("Live Lifecycle Page", "During lock"),
              );
              assert.isTrue(yield* cmdStop(neighbor));
            }),
          );

          assert.isUndefined(yield* pageServices.runningServer(neighbor));
          const exits = yield* readObservations(neighbor, { types: ["server_exit"] });
          assert.strictEqual(exits.length, 1);
          assert.strictEqual(exits[0]!["source"], "server");
          assert.strictEqual(exits[0]!["status"], 0);
          assert.strictEqual(exits[0]!["reason"], "stopped");
        }).pipe(Effect.provide(liveCtx));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "detached `bin/leaf server start` handles --host 0.0.0.0, payload provenance, foreign-Leaf replacement, unavailable packages, protocol renewal/refusal, and runs in stateHome",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const rootDir = yield* pluginRoot();
        const leafBin = pathService.join(rootDir, "bin", "leaf");
        const basePath = yield* Config.String("PATH");
        const tmpRoot = yield* fs.realPath(
          yield* fs.makeTempDirectoryScoped({ prefix: "leaf-cli-start-" }),
        );
        const stateHome = pathService.join(tmpRoot, "state");
        const configHome = pathService.join(tmpRoot, "config");
        const ephemeralCwd = pathService.join(tmpRoot, "ephemeral-plugin");
        yield* fs.makeDirectory(ephemeralCwd, { recursive: true });

        const cliEnv: Record<string, string> = {
          HOME: pathService.join(tmpRoot, "home"),
          XDG_STATE_HOME: stateHome,
          XDG_CONFIG_HOME: configHome,
          PATH: `${pathService.dirname(process.execPath)}:${basePath}`,
        };
        const runBin = Effect.fnUntraced(function* (
          args: ReadonlyArray<string>,
          cwd: string = tmpRoot,
        ) {
          const proc = yield* spawner.spawn(
            ChildProcess.make(leafBin, args, {
              env: cliEnv,
              cwd,
              stdin: "ignore",
              stdout: "pipe",
              stderr: "pipe",
            }),
          );
          const [stdout, stderr, code] = yield* Effect.all(
            [
              Stream.mkString(Stream.decodeText(proc.stdout)),
              Stream.mkString(Stream.decodeText(proc.stderr)),
              proc.exitCode,
            ],
            { concurrency: "unbounded" },
          );
          return { exitCode: Number(code), stdout, stderr };
        });

        const serverCwdOf = Effect.fnUntraced(function* (pageDir: string) {
          if (process.platform === "darwin") {
            const lockOut = yield* spawner.string(
              ChildProcess.make("lsof", [
                "-F",
                "p",
                "--",
                pathService.join(pageDir, SERVER_LOCK),
              ]),
            );
            const pidMatch = /^p(\d+)/m.exec(lockOut);
            assert.isNotNull(pidMatch, `no holder pid for ${pageDir}: ${lockOut}`);
            const cwdOut = yield* spawner.string(
              ChildProcess.make("lsof", [
                "-a",
                "-p",
                pidMatch![1]!,
                "-d",
                "cwd",
                "-Fn",
              ]),
            );
            const cwdMatch = /^n(.+)$/m.exec(cwdOut);
            assert.isNotNull(cwdMatch, `no cwd for pid ${pidMatch![1]}: ${cwdOut}`);
            return yield* fs.realPath(cwdMatch![1]!);
          }
          const entries = yield* fs.readDirectory("/proc");
          for (const entry of entries) {
            if (!/^\d+$/.test(entry)) continue;
            const raw = yield* fs
              .readFileString(`/proc/${entry}/cmdline`)
              .pipe(Effect.orElseSucceed(() => ""));
            if (raw.includes("_serve") && raw.includes(pageDir)) {
              return yield* fs.realPath(yield* fs.readLink(`/proc/${entry}/cwd`));
            }
          }
          throw new Error(`no _serve process found for ${pageDir}`);
        });

        const fastCtx = yield* Layer.build(makeRealFastLayer(cliEnv));
        const inFast = <A, E, R>(eff: Effect.Effect<A, E, R>) =>
          eff.pipe(Effect.provide(fastCtx));

        // 1. `--host 0.0.0.0 --lifetime persistent` without SSH_CONNECTION emits no findings.
        const pageHost = pathService.join(tmpRoot, "page-host");
        assert.strictEqual((yield* runBin(["page", "init", pageHost])).exitCode, 0);
        yield* fs.writeFileString(pathService.join(pageHost, "index.html"), PAGE_HTML);
        const hostStart = yield* Effect.acquireRelease(
          runBin([
            "server",
            "start",
            "--lifetime",
            "persistent",
            "--host",
            "0.0.0.0",
            pageHost,
          ]),
          () => runBin(["server", "stop", pageHost]).pipe(Effect.ignore),
        );
        assert.strictEqual(hostStart.exitCode, 0, hostStart.stdout + hostStart.stderr);
        assert.isFalse("findings" in JSON.parse(hostStart.stdout));

        // 2. Runtime payload, `page state` parity, detached server cwd == stateHome,
        //    own-Leaf reuse, foreign-Leaf replacement at same URL, and absent-package refusal.
        const page = pathService.join(tmpRoot, "page-main");
        assert.strictEqual((yield* runBin(["page", "init", page])).exitCode, 0);
        const canonPage = yield* canonicalPath(page);
        yield* fs.writeFileString(pathService.join(canonPage, "index.html"), PAGE_HTML);

        const started = yield* Effect.acquireRelease(
          runBin(
            ["server", "start", "--lifetime", "persistent", canonPage],
            ephemeralCwd,
          ),
          () => runBin(["server", "stop", canonPage]).pipe(Effect.ignore),
        );
        assert.strictEqual(started.exitCode, 0, started.stdout + started.stderr);
        const reading = JSON.parse(started.stdout) as {
          readonly url: string;
          readonly page: string;
          readonly lifetime: string;
          readonly stop: string;
          readonly runtime: { readonly path: string; readonly commit: string };
        };
        assert.strictEqual(reading.page, canonPage);
        assert.strictEqual(reading.lifetime, "persistent");
        assert.strictEqual(reading.stop, `leaf server stop ${canonPage}`);
        assert.strictEqual(reading.runtime.path, yield* fs.realPath(rootDir));

        const stateOut = yield* runBin(["page", "state", canonPage]);
        assert.strictEqual(stateOut.exitCode, 0, stateOut.stderr);
        const stateServer = (
          JSON.parse(stateOut.stdout) as {
            readonly server: {
              readonly url: string;
              readonly runtime: { readonly path: string };
            };
          }
        ).server;
        assert.strictEqual(stateServer.runtime.path, yield* fs.realPath(rootDir));
        assert.strictEqual(stateServer.url, reading.url);

        // Detached `_serve` runs in stateHome, NOT the ephemeral caller cwd or page dir!
        const expectedStateRoot = yield* fs.realPath(
          yield* inFast(StateHome.useSync((h) => h.root)),
        );
        assert.strictEqual(yield* serverCwdOf(canonPage), expectedStateRoot);

        // Starting again under this Leaf keeps the exact same serverId.
        const firstService = (yield* inFast(
          PageServices.use((s) => s.runningServer(canonPage)),
        ))!;
        const kept = yield* runBin([
          "server",
          "start",
          "--lifetime",
          "persistent",
          canonPage,
        ]);
        assert.strictEqual(kept.exitCode, 0, kept.stdout + kept.stderr);
        assert.strictEqual(
          (yield* inFast(PageServices.use((s) => s.runningServer(canonPage))))
            ?.serverId,
          firstService.serverId,
        );

        // Rewriting service runtime to another Leaf causes `server start` to replace it at the same URL.
        const markAnotherLeaf = inFast(
          PageServices.use((s) =>
            s.readService(canonPage).pipe(
              Effect.flatMap((svc) =>
                s.writeService(canonPage, {
                  ...svc!,
                  runtime: {
                    ...(svc!.runtime as Record<string, unknown>),
                    path: "/elsewhere/leaf",
                    commit: "0".repeat(12),
                  },
                }),
              ),
            ),
          ),
        );
        yield* markAnotherLeaf;
        const restarted = yield* runBin([
          "server",
          "start",
          "--lifetime",
          "persistent",
          canonPage,
        ]);
        assert.strictEqual(restarted.exitCode, 0, restarted.stdout + restarted.stderr);
        const replaced = (yield* inFast(
          PageServices.use((s) => s.runningServer(canonPage)),
        ))!;
        assert.notStrictEqual(replaced.serverId, firstService.serverId);
        assert.strictEqual(
          (JSON.parse(restarted.stdout) as { readonly url: string }).url,
          reading.url,
        );
        assert.strictEqual(
          (replaced.runtime as { readonly path: string }).path,
          reading.runtime.path,
        );

        // Unavailable package under another Leaf is refused while leaving the running server untouched.
        const origLayer = (yield* inFast(readLayerRecord(canonPage)))!;
        yield* inFast(
          writeLayerRecord(canonPage, { ...origLayer, packages: ["absent"] }),
        );
        yield* markAnotherLeaf;
        const refusedPkg = yield* runBin([
          "server",
          "start",
          "--lifetime",
          "persistent",
          canonPage,
        ]);
        assert.notStrictEqual(refusedPkg.exitCode, 0);
        assert.include(refusedPkg.stdout + refusedPkg.stderr, "absent");
        assert.strictEqual(
          (yield* inFast(PageServices.use((s) => s.runningServer(canonPage))))
            ?.serverId,
          replaced.serverId,
        );

        // 3. Protocol refusal (`newer-layer` with future fields) and re-vendoring (`foreign-layer`).
        const pageProto = pathService.join(tmpRoot, "page-proto");
        assert.strictEqual((yield* runBin(["page", "init", pageProto])).exitCode, 0);
        const canonProto = yield* canonicalPath(pageProto);
        yield* fs.writeFileString(
          pathService.join(canonProto, "index.html"),
          PAGE_HTML,
        );
        const layerFile = pathService.join(canonProto, "layer.json");
        const vendoredRaw = yield* fs.readFileString(layerFile);

        yield* fs.writeFileString(
          layerFile,
          JSON.stringify({
            format: `leaf-layer/${KERNEL_PROTOCOL + 1}`,
            packages: [],
          }),
        );
        const refusedNewer = yield* runBin(["server", "start", canonProto]);
        assert.notStrictEqual(refusedNewer.exitCode, 0);
        assert.include(refusedNewer.stdout + refusedNewer.stderr, "Use a newer Leaf");
        assert.isNull(yield* inFast(Claims.use((c) => c.read(canonProto))));
        assert.isUndefined(
          yield* inFast(PageServices.use((s) => s.readService(canonProto))),
        );
        assert.isFalse(
          yield* inFast(
            FileLock.use((l) => l.probeHeld(pathService.join(canonProto, SERVER_LOCK))),
          ),
        );

        // Unknown future fields in a newer layer record still refuse with "Use a newer Leaf".
        yield* fs.writeFileString(
          layerFile,
          JSON.stringify({
            format: `leaf-layer/${KERNEL_PROTOCOL + 1}`,
            packages: [],
            future: 1,
          }),
        );
        const refusedFuture = yield* runBin([
          "server",
          "start",
          "--lifetime",
          "persistent",
          canonProto,
        ]);
        assert.notStrictEqual(refusedFuture.exitCode, 0);
        assert.include(refusedFuture.stdout + refusedFuture.stderr, "Use a newer Leaf");

        // Older protocol is re-vendored cleanly on start; bumping to newer while running refuses reuse.
        yield* fs.writeFileString(layerFile, vendoredRaw);
        const olderRecord = JSON.parse(vendoredRaw) as Record<string, unknown>;
        yield* fs.writeFileString(
          layerFile,
          JSON.stringify({
            ...olderRecord,
            format: `leaf-layer/${KERNEL_PROTOCOL - 1}`,
          }),
        );
        const reVendored = yield* Effect.acquireRelease(
          runBin(["server", "start", canonProto]),
          () => runBin(["server", "stop", canonProto]).pipe(Effect.ignore),
        );
        assert.strictEqual(
          reVendored.exitCode,
          0,
          reVendored.stdout + reVendored.stderr,
        );
        assert.isDefined(
          yield* inFast(PageServices.use((s) => s.runningServer(canonProto))),
        );
        assert.isNull(yield* inFast(writeRefusal(canonProto)));

        yield* fs.writeFileString(
          layerFile,
          JSON.stringify({
            format: `leaf-layer/${KERNEL_PROTOCOL + 1}`,
            packages: [],
          }),
        );
        const refusedRunning = yield* runBin(["server", "start", canonProto]);
        assert.notStrictEqual(refusedRunning.exitCode, 0);
        assert.include(
          refusedRunning.stdout + refusedRunning.stderr,
          "Use a newer Leaf",
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("serializes a concurrent startPage behind cmdStop on serving.lock", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const tmpRoot = yield* fs.realPath(
        yield* fs.makeTempDirectoryScoped({ prefix: "leaf-stop-start-race-" }),
      );
      const stateHome = yield* Config.String("XDG_STATE_HOME");
      const configHome = yield* Config.String("XDG_CONFIG_HOME");
      const env = {
        XDG_STATE_HOME: stateHome,
        XDG_CONFIG_HOME: configHome,
        LEAF_RENDER_PASS: "off",
      };
      const fastCtx = yield* Layer.build(makeRealFastLayer(env));

      yield* Effect.gen(function* () {
        const fileLock = yield* FileLock;
        const pageServices = yield* PageServices;
        const leases = yield* Leases;
        const pageDir = pathService.join(tmpRoot, "page");
        yield* cmdInit(pageDir, { selected: [] });
        const canonPage = yield* canonicalPath(pageDir);
        yield* fs.writeFileString(pathService.join(canonPage, "index.html"), PAGE_HTML);
        yield* activateSource(canonPage);

        yield* Effect.acquireRelease(
          startPage(canonPage, { persistent: true, claim: null }),
          () => cmdStop(canonPage).pipe(Effect.ignore),
        );

        const transitioned = yield* Deferred.make<void>();
        const resumeStop = yield* Deferred.make<void>();
        const startReachedLock = yield* Deferred.make<boolean>();

        // Pause `cmdStop` right after writing `enabled: false` (while `serving.lock` stays held).
        const pausedServices = PageServices.of({
          ...pageServices,
          writeService: (dir, record) =>
            pageServices
              .writeService(dir, record)
              .pipe(
                Effect.tap(() =>
                  !record.enabled
                    ? Deferred.succeed(transitioned, undefined).pipe(
                        Effect.andThen(Deferred.await(resumeStop)),
                      )
                    : Effect.void,
                ),
              ),
        });
        const observedLeases = Leases.of({
          ...leases,
          acquireServing: (dir, opts) =>
            fileLock.probeHeld(pathService.join(canonPage, SERVING_LOCK)).pipe(
              Effect.flatMap((held) => Deferred.succeed(startReachedLock, held)),
              Effect.andThen(leases.acquireServing(dir, opts)),
            ),
        });

        const stopping = yield* cmdStop(canonPage).pipe(
          Effect.provideService(PageServices, pausedServices),
          Effect.forkScoped,
        );
        yield* Deferred.await(transitioned);
        // Wait for the stopped server to release `server.lock` while `cmdStop` still holds `serving.lock`.
        yield* eventually(
          fileLock
            .probeHeld(pathService.join(canonPage, SERVER_LOCK))
            .pipe(Effect.map((held) => (!held ? true : undefined))),
        );

        const starting = yield* startPage(canonPage, {
          persistent: true,
          claim: null,
        }).pipe(Effect.provideService(Leases, observedLeases), Effect.forkScoped);
        const sawServingHeld = yield* Deferred.await(startReachedLock);
        assert.isTrue(sawServingHeld, "cmdStop must hold serving.lock while stopping");

        yield* Deferred.succeed(resumeStop, undefined);
        assert.isTrue(yield* Fiber.join(stopping));
        const restarted = yield* Fiber.join(starting);
        assert.isTrue(restarted.url.startsWith("http://"));
        assert.isDefined(yield* pageServices.runningServer(canonPage));
      }).pipe(Effect.provide(fastCtx));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
