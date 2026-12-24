/**
 * End-to-end in-process Effect integration proof of unified Wave 3
 * (Stage 3A live `PageServer` + Stage 3B-2 `@1` `Sessions`, `Claims`,
 * `Harnesses`, `Presence`, `Wake`, `Delivery`, `Thread`, `HandoverRunner`,
 * `LlmProvider`, and `ServerControlLiveLayer`).
 *
 * Uses the real production `LiveLayer` with ZERO no-op or stubbed layers,
 * real TCP sockets on `127.0.0.1:0`, a real Unix domain socket for Claude Code
 * peer wake delivery, live SSE streaming, and real detached `server _serve`
 * lifecycle teardown.
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  Clock,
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
} from "effect";
import { Claims } from "../agents/claims";
import { Delivery } from "../agents/delivery";
import { agentFindings } from "../agents/page-ops";
import { ServerControl } from "../agents/server-control";
import { Sessions } from "../agents/sessions";
import { Thread } from "../agents/thread";
import { LiveLayer } from "../live-layer";
import {
  cmdClaim,
  cmdClose,
  cmdRelease,
  cmdStop,
  startManagedPageServer,
} from "../pages/hosting";
import { cmdInit } from "../pages/vendoring";
import { activateSource } from "../records/activation";
import { withPageTransaction } from "../records/transaction";
import { PageServices } from "../serving/service-record";
import { HandoverRunner } from "../serving/services";
import { canonicalPath } from "../storage/files";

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
  <title>Wave 3 Integrated Page</title>
</head>
<body>
  <main class="layout-column">
    <h1 id="title">Wave 3 Integrated Page</h1>
    <p id="intro">One live Effect v4 server wired directly to unified agent services.</p>
  </main>
</body>
</html>
`;

const makeRealLiveLayer = (env: Readonly<Record<string, string>>) => {
  const envLayer = ConfigProvider.layer(ConfigProvider.fromEnvRecord(env));
  return LiveLayer.pipe(
    Layer.provideMerge(envLayer),
    Layer.provideMerge(BunServices.layer),
  );
};

describe("integration/live-lifecycle (Stage 3A + Stage 3B-2 unified LiveLayer)", () => {
  it.live(
    "drives start PageServer -> claim -> HTTP /api/event comment -> real WakeNotifier Unix socket wake -> delivery read with handling -> thread reply --done -> live SSE update -> clean server stop",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const tmpRoot = yield* fs.realPath(
          yield* fs.makeTempDirectoryScoped({ prefix: "leaf-wave3-live-" }),
        );
        const stateHome = pathService.join(tmpRoot, "state");
        const claudeConfig = pathService.join(tmpRoot, "claude");
        const claudeSessions = pathService.join(claudeConfig, "sessions");
        const pageDir = pathService.join(tmpRoot, "page");
        const socketPath = pathService.join(tmpRoot, "peer.sock");
        const sessionId = "sess-wave3-live";
        const peerToken = "tok-wave3-peer";

        yield* fs.makeDirectory(claudeSessions, { recursive: true });

        // Real Unix domain socket simulating a live idle Claude Code peer receiver.
        const wakeReceived = yield* Deferred.make<string>();
        let sockBuf = "";
        yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.listen({
              unix: socketPath,
              socket: {
                data(_socket, chunk) {
                  sockBuf += new TextDecoder().decode(chunk);
                },
                end() {
                  Deferred.doneUnsafe(wakeReceived, Exit.succeed(sockBuf));
                },
                close() {
                  if (sockBuf.length > 0) {
                    Deferred.doneUnsafe(wakeReceived, Exit.succeed(sockBuf));
                  }
                },
              },
            }),
          ),
          (listener) => Effect.sync(() => listener.stop(true)),
        );

        const layer = makeRealLiveLayer({
          XDG_STATE_HOME: stateHome,
          CLAUDE_CONFIG_DIR: claudeConfig,
          CLAUDE_CODE_SESSION_ID: sessionId,
          CLAUDE_PID: String(process.pid),
          LEAF_RENDER_PASS: "off",
        });

        yield* Effect.gen(function* () {
          // 1. Initialize & activate real page with bundled `default` package.
          yield* cmdInit(pageDir, { selected: ["default"] });
          const canonDir = yield* canonicalPath(pageDir);
          yield* fs.writeFileString(
            pathService.join(canonDir, "index.html"),
            PAGE_HTML,
          );
          yield* activateSource(canonDir);

          // Write real Claude Code peer session registry & key file for this process.
          const nowMs = yield* Clock.currentTimeMillis;
          yield* fs.writeFileString(
            pathService.join(claudeSessions, `${process.pid}.json`),
            JSON.stringify({
              sessionId,
              pid: process.pid,
              statusUpdatedAt: nowMs,
              status: "idle",
              name: "Wave 3 Integration",
              cwd: canonDir,
              messagingSocketPath: socketPath,
            }),
          );
          yield* fs.writeFileString(
            pathService.join(claudeSessions, `${process.pid}.peer.key`),
            JSON.stringify({ peerToken }),
          );

          const claims = yield* Claims;
          const sessions = yield* Sessions;
          const delivery = yield* Delivery;
          const thread = yield* Thread;
          const pageServices = yield* PageServices;
          const handoverRunner = yield* HandoverRunner;

          // Verify HandoverRunner.liveLayer runs real static checks cleanly and
          // single-quoted finding text matches Python `repr`.
          const passCheck = yield* handoverRunner.runRenderPass(canonDir, "ignored");
          assert.strictEqual(passCheck.outcome, "unread");
          assert.include(
            agentFindings.unplacedQuote("It is online.", 0, null).text,
            "finds 'It is online.' nowhere",
          );

          // 2. Claim the page via `cmdClaim` and close the opening turn so new user input wakes the session.
          const claimed = yield* cmdClaim(canonDir);
          assert.strictEqual(claimed.session, sessionId);
          assert.strictEqual(claimed.questions, 0);
          assert.strictEqual(claimed.tasks, 0);
          yield* sessions.promptTurn(sessionId, "turn-open-1");
          yield* sessions.closeTurn(sessionId, { turnId: "turn-open-1" });

          // 3. Start ONE real managed live PageServer (bound to 127.0.0.1:0).
          const serverScope = yield* Scope.make();
          const managed = yield* startManagedPageServer(canonDir, {
            host: "127.0.0.1",
            bind: "127.0.0.1",
            lifetime: "session",
          }).pipe(Effect.provideService(Scope.Scope, serverScope));

          const endFiber = yield* Effect.forkScoped(
            managed.waitUntilEnded.pipe(
              Effect.ensuring(Scope.close(serverScope, Exit.void)),
            ),
          );

          // Confirm live HTTP GET serves the page & service@1.json is live.
          const pageRes = yield* Effect.promise(() => fetch(managed.url));
          assert.strictEqual(pageRes.status, 200);
          assert.isDefined(yield* pageServices.runningServer(canonDir));

          // Connect live SSE /api/news stream and consume initial reading frame.
          const sse = yield* openSseStream(
            `${managed.origin}${managed.pageRoot}/api/news?t=${managed.token}`,
          );
          const initialFrame = yield* sse.nextFrame();
          assert.isNotNull(initialFrame);
          assert.strictEqual(initialFrame!.event, "news");
          const initialReading = (
            JSON.parse(initialFrame!.data) as { readonly reading: string }
          ).reading;

          // 4. POST a real user comment via HTTP /api/event.
          const postRes = yield* Effect.promise(() =>
            fetch(`${managed.origin}${managed.pageRoot}/api/event?t=${managed.token}`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                kind: "comment",
                revision: 1,
                text: "Can we ship Wave 3 today?",
                anchor: { element: "intro" },
              }),
            }),
          );
          assert.strictEqual(postRes.status, 200);
          const postBody = (yield* Effect.promise(() => postRes.json())) as {
            readonly ok: boolean;
            readonly event: { readonly id: string; readonly seq: number };
          };
          assert.isTrue(postBody.ok);
          const commentId = postBody.event.id;

          // 5. Real WakeNotifier.liveLayer -> Wake.wakePage -> Claude Code Unix socket fired!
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
          assert.include(String(wakeMsg["content"]), "Can we ship Wave 3 today?");

          const stateAfterWake = yield* sessions.readState(sessionId);
          assert.isDefined(stateAfterWake?.lastWake);
          assert.strictEqual(
            stateAfterWake?.wokenByPage?.[canonDir]?.newest,
            commentId,
          );

          // 6. Record delivery & verify `delivery read` returns the comment with real registry `handling`.
          yield* sessions.promptTurn(sessionId, "turn-answer-2");
          const deliveryId = yield* withPageTransaction(canonDir, {}, (txn) =>
            Effect.gen(function* () {
              const batch = yield* delivery.deliverable(txn);
              assert.isTrue(batch.some((ev) => ev.id === commentId));
              const payload = yield* delivery.batchData(canonDir, txn, batch);
              const rec = yield* delivery.recordDelivery([payload]);
              return rec.id;
            }),
          );

          const deliveryRead = yield* delivery.cmdDeliveryRead(deliveryId);
          assert.strictEqual(deliveryRead.id, deliveryId);
          assert.strictEqual(deliveryRead.batches.length, 1);
          const readBatch = deliveryRead.batches[0]!;
          const handling = readBatch["handling"];
          assert.isTrue(
            Predicate.isObject(handling) && Object.keys(handling).length > 0,
            "delivery read batch must carry real registry handling clauses",
          );
          const batchEvents = readBatch["events"] as ReadonlyArray<
            Readonly<Record<string, unknown>>
          >;
          const deliveredComment = batchEvents.find((e) => e["id"] === commentId);
          assert.isDefined(deliveredComment);
          assert.strictEqual(deliveredComment!["text"], "Can we ship Wave 3 today?");
          assert.isTrue(
            Array.isArray(deliveredComment!["handling"]) &&
              (deliveredComment!["handling"] as ReadonlyArray<string>).some(
                (key) => key in (handling as Readonly<Record<string, string>>),
              ),
          );

          // Drain the SSE reading frame produced by comment + ack before posting reply.
          let readingBeforeReply = initialReading;
          const postCommentFrame = yield* sse.nextFrame();
          assert.isNotNull(postCommentFrame);
          if (postCommentFrame!.event === "news") {
            readingBeforeReply = (
              JSON.parse(postCommentFrame!.data) as { readonly reading: string }
            ).reading;
          }

          // While the acknowledged comment still owes an answer, `page close` refuses.
          const closeWhileOwed = yield* cmdClose(canonDir).pipe(Effect.flip);
          assert.strictEqual(closeWhileOwed._tag, "RefusedError");
          assert.include(closeWhileOwed.message, "with no answer");

          // 7. Post agent answer (`thread reply --done`) using the exact `answer.ref` from `delivery read`, and observe live SSE push!
          const deliveredAnswer = deliveredComment!["answer"] as
            | Readonly<{ readonly ref?: string }>
            | undefined;
          assert.isTrue(
            typeof deliveredAnswer?.ref === "string" && deliveredAnswer.ref.length > 0,
            "delivered comment must include answer.ref",
          );
          const replyEvent = yield* thread.postAnswer(deliveredAnswer!.ref!, {
            done: true,
            text: "Yes — Wave 3 is integrated and verified!",
          });
          assert.strictEqual(replyEvent.kind, "reply");
          assert.strictEqual(replyEvent["responds"], commentId);

          // Wait until SSE emits a news frame whose reading reflects the new reply.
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
                  msg["text"] === "Yes — Wave 3 is integrated and verified!",
              );
            if (foundReply !== undefined) {
              assert.strictEqual(served.activity.answers.length, 0);
              sawReplyOnState = true;
              break;
            }
          }
          assert.isTrue(sawReplyOnState, "SSE stream should notify after agent reply");

          // 8. `server stop` tears down the live managed server cleanly, then `page close` drops the settled claim and `page claim` + `page release` round-trip.
          const stopped = yield* cmdStop(canonDir);
          assert.isTrue(stopped);
          const endReason = yield* Fiber.join(endFiber);
          assert.strictEqual(endReason, "stopped");
          assert.isUndefined(yield* pageServices.runningServer(canonDir));
          const finalService = yield* pageServices.readService(canonDir);
          assert.isFalse(finalService?.enabled);

          const closed = yield* cmdClose(canonDir);
          assert.strictEqual(closed.session, sessionId);
          assert.isNull(yield* claims.read(canonDir));

          yield* cmdClaim(canonDir);
          assert.isNotNull(yield* claims.read(canonDir));
          const released = yield* cmdRelease(canonDir);
          assert.strictEqual(released.session, sessionId);
          assert.isNull(yield* claims.read(canonDir));
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "ServerControlLiveLayer starts a real detached `server _serve` child via ensureServing, serves HTTP 200, and stops cleanly",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const tmpRoot = yield* fs.realPath(
          yield* fs.makeTempDirectoryScoped({ prefix: "leaf-wave3-ctrl-" }),
        );
        const stateHome = pathService.join(tmpRoot, "state");
        const pageDir = pathService.join(tmpRoot, "page");

        const layer = makeRealLiveLayer({
          XDG_STATE_HOME: stateHome,
          LEAF_RENDER_PASS: "off",
        });

        yield* Effect.gen(function* () {
          yield* cmdInit(pageDir, { selected: ["default"] });
          const canonDir = yield* canonicalPath(pageDir);
          yield* fs.writeFileString(
            pathService.join(canonDir, "index.html"),
            PAGE_HTML,
          );
          yield* activateSource(canonDir);

          const control = yield* ServerControl;
          const pageServices = yield* PageServices;

          const liveUrl = yield* Effect.acquireRelease(
            control.ensureServing(canonDir),
            () => cmdStop(canonDir).pipe(Effect.ignore),
          );
          assert.isTrue(Predicate.isString(liveUrl) && liveUrl.startsWith("http://"));

          const res = yield* Effect.promise(() => fetch(liveUrl!));
          assert.strictEqual(res.status, 200);
          const html = yield* Effect.promise(() => res.text());
          assert.include(html, "Wave 3 Integrated Page");

          const running = yield* pageServices.runningServer(canonDir);
          assert.isDefined(running);
          assert.strictEqual(running!.enabled, true);

          // Stop cleanly and confirm no server holds `server.lock` anymore.
          assert.isTrue(yield* cmdStop(canonDir));
          assert.isUndefined(yield* pageServices.runningServer(canonDir));
        }).pipe(Effect.scoped, Effect.provide(layer));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
