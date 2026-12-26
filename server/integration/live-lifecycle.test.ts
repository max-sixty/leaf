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
import { PAGE_CLAIM } from "../agents/schemas";
import { Sessions } from "../agents/sessions";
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
import { SignalExit } from "../platform/run-main";
import { activateSource } from "../records/activation";
import { readObservations } from "../records/observations";
import { PageServices } from "../serving/service-record";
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
      version: "0.0.0-test",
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
});
