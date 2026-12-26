/**
 * Hosted Codex App Server harness, turn follower, answer/progress, epoch CAS,
 * continuation, thread titling, and restored-retry tests for `worker/server/agent.ts`.
 */
import { BunServices } from "@effect/platform-bun";
import {
  Bytes,
  ConfigProvider,
  Data,
  Duration,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Path,
  Predicate,
  Ref,
  Scope,
} from "effect";
import { describe, expect, it } from "vitest";
import { Claims } from "../../server/agents/claims";
import { recordTaken } from "../../server/agents/codex";
import { inlineDelivery } from "../../server/agents/delivery";
import { Hooks } from "../../server/agents/hooks";
import { Presence } from "../../server/agents/presence";
import type { SessionLifecycle } from "../../server/agents/schemas";
import { Sessions, isTurnOpen } from "../../server/agents/sessions";
import { Thread } from "../../server/agents/thread";
import { Leases } from "../../server/platform/leases";
import { ProcessInfo } from "../../server/platform/process-info";
import { RefusedError } from "../../server/platform/refusals";
import { activateSource } from "../../server/records/activation";
import { type EventRecord, parseEvents, readEvents } from "../../server/records/events";
import { readObservations } from "../../server/records/observations";
import { withPageTransaction } from "../../server/records/transaction";
import { EVENTS_FILE } from "../../server/storage/files";
import { StateHome } from "../../server/storage/state-home";
import {
  CROWDED,
  FAILURE_ANSWERS,
  HOSTED_MODEL,
  HOSTED_TURN_RECORDS,
  THREAD_CONFIG,
  WebsiteCodexHarness,
  makeWebsiteCodexHarness,
  prepareCodexDelivery,
  startAppServerDelivery,
  websiteHarness,
  writeFailureAnswer,
} from "./agent";
import { startWebsiteServer } from "./http";
import { AGENT_START_PATH } from "./manifest";
import {
  Publications,
  draftsHostFromPublications,
  restorePublications,
} from "./storage";
import {
  BASIC_PAGE_HTML,
  type CapturedAgentLog,
  type MockAppServerSocket,
  appendUserComment,
  initPageFixture,
  initPageWithARequest,
  makeIsolatedWebsiteLayer,
  pressRow,
  rowAction,
  startFakePageStore,
  startMockUnixAppServer,
  writeTestManifest,
} from "./test-fixtures";

class SimulatedTestError extends Data.TaggedError("SimulatedTestError")<{
  readonly message: string;
}> {}

describe("worker/server/agent", () => {
  it.each([
    { ends: "with its Stop hook run", stopHook: true, phase: "commentary" },
    // Codex leaves some opening lines unmarked.
    { ends: "with no Stop hook", stopHook: false, phase: null },
  ])(
    "runs a full hosted turn that ends $ends over Unix WebSocket, records items/hooks/tokens, posts crowded + commentary progress, titles thread, and closes cleanly",
    async ({ stopHook, phase }) => {
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            const pathService = yield* Path.Path;
            const root = yield* fs.makeTempDirectoryScoped({
              prefix: "leaf-web-agent-turn-",
            });
            const stateRoot = pathService.join(root, "state");
            const socketPath = pathService.join(root, "app-server.sock");
            const pageDir = pathService.join(root, "page");
            const logsRef = yield* Ref.make<Array<CapturedAgentLog>>([]);
            const deliveryBound = Promise.withResolvers<void>();
            const commentaryObserved = Promise.withResolvers<void>();
            const titleGenerated = Promise.withResolvers<CapturedAgentLog>();
            const layer = makeIsolatedWebsiteLayer({
              stateRoot,
              logsRef,
              onLog: (entry) => {
                if (entry.event === "turn_delivery_bound") {
                  deliveryBound.resolve();
                } else if (
                  entry.event === "turn_item_completed" &&
                  entry["itemId"] === "item-c1"
                ) {
                  commentaryObserved.resolve();
                } else if (entry.event === "thread_title_generated") {
                  titleGenerated.resolve(entry);
                }
              },
            });

            yield* Effect.gen(function* () {
              yield* initPageFixture(pageDir, BASIC_PAGE_HTML, { stamp: "v1" });
              const comment = yield* appendUserComment(
                pageDir,
                "Make the plan clearer",
                {
                  anchor: {
                    element: "p1",
                    quote: "Ship the hosted Effect website server.",
                  },
                },
              );

              const seenThreadStart: Array<Readonly<Record<string, unknown>>> = [];
              const seenTurnStart: Array<Readonly<Record<string, unknown>>> = [];
              const sendProgress = Promise.withResolvers<void>();
              const turnReadyToComplete = Promise.withResolvers<void>();
              const turnStarted = Promise.withResolvers<void>();

              const mockServer = yield* startMockUnixAppServer(
                socketPath,
                (msg, sock) => {
                  const method = msg["method"];
                  const id = msg["id"];
                  const params = Predicate.isObject(msg["params"])
                    ? (msg["params"] as Readonly<Record<string, unknown>>)
                    : {};
                  if (method === "initialize") {
                    sock.send({ id, result: { ok: true } });
                  } else if (method === "config/read") {
                    sock.send({ id, result: { config: { mcp_servers: {} } } });
                  } else if (method === "thread/start") {
                    const isTitle =
                      typeof params["baseInstructions"] === "string" &&
                      params["baseInstructions"].includes(
                        "titles for discussion threads",
                      );
                    if (isTitle) {
                      sock.send({ id, result: { thread: { id: "title-thread-1" } } });
                    } else {
                      seenThreadStart.push(params);
                      sock.send({ id, result: { thread: { id: "hosted-thread-1" } } });
                    }
                  } else if (method === "turn/start") {
                    if (params["threadId"] === "title-thread-1") {
                      sock.send({ id, result: { turn: { id: "title-turn-1" } } });
                      sock.send({
                        method: "item/completed",
                        params: {
                          threadId: "title-thread-1",
                          item: {
                            type: "agentMessage",
                            text: '{"title":"Plan clarity"}',
                          },
                        },
                      });
                      sock.send({
                        method: "turn/completed",
                        params: {
                          threadId: "title-thread-1",
                          turn: { id: "title-turn-1", status: "completed" },
                        },
                      });
                      return;
                    }
                    seenTurnStart.push(params);
                    // Interleaved notification BEFORE turn/start response!
                    sock.send({
                      method: "item/started",
                      params: {
                        threadId: "hosted-thread-1",
                        turnId: "turn-1",
                        startedAtMs: 1000,
                        item: { id: "item-1", type: "commandExecution" },
                      },
                    });
                    sock.send({ id, result: { turn: { id: "turn-1" } } });
                    turnStarted.resolve();
                    void sendProgress.promise.then(() => {
                      // Rate limit warning -> CROWDED progress
                      sock.send({
                        method: "error",
                        params: {
                          threadId: "hosted-thread-1",
                          willRetry: true,
                          error: {
                            codexErrorInfo: {
                              responseTooManyFailedAttempts: { httpStatusCode: 429 },
                            },
                          },
                        },
                      });
                      // First commentary -> replaces CROWDED progress
                      sock.send({
                        method: "item/completed",
                        params: {
                          threadId: "hosted-thread-1",
                          turnId: "turn-1",
                          completedAtMs: 1250,
                          item: {
                            id: "item-c1",
                            type: "agentMessage",
                            phase,
                            text: "Updating the plan heading.",
                          },
                        },
                      });
                      sock.send({
                        method: "item/started",
                        params: {
                          threadId: "hosted-thread-1",
                          turnId: "turn-1",
                          startedAtMs: 1260,
                          item: { id: "item-2", type: "commandExecution" },
                        },
                      });
                    });
                    void turnReadyToComplete.promise.then(() => {
                      // Command completion, hook completion, token usage, then turn completed.
                      sock.send({
                        method: "item/completed",
                        params: {
                          threadId: "hosted-thread-1",
                          turnId: "turn-1",
                          completedAtMs: 1400,
                          item: {
                            id: "item-1",
                            type: "commandExecution",
                            status: "completed",
                            exitCode: 0,
                          },
                        },
                      });
                      sock.send({
                        method: "hook/completed",
                        params: {
                          threadId: "hosted-thread-1",
                          turnId: "turn-1",
                          run: {
                            eventName: "PreToolUse",
                            status: "ok",
                            durationMs: 12,
                          },
                        },
                      });
                      sock.send({
                        method: "thread/tokenUsage/updated",
                        params: {
                          threadId: "hosted-thread-1",
                          tokenUsage: {
                            last: {
                              inputTokens: 200,
                              cachedInputTokens: 50,
                              outputTokens: 30,
                            },
                          },
                        },
                      });
                      sock.send({
                        method: "turn/completed",
                        params: {
                          threadId: "hosted-thread-1",
                          turn: { id: "turn-1", status: "completed" },
                        },
                      });
                    });
                  }
                },
              );

              const harnessScope = yield* Scope.make();
              const harness = yield* makeWebsiteCodexHarness({
                siteRoot: root,
                spawnServer: () =>
                  Effect.acquireRelease(
                    Effect.succeed({
                      endpoint: mockServer.endpoint,
                      pid: process.pid,
                      isRunning: Effect.succeed(true),
                    }),
                    () => Effect.sync(() => mockServer.closeAllConnections()),
                  ),
              }).pipe(Effect.provideService(Scope.Scope, harnessScope));

              const attached = yield* harness.attach(pageDir, comment.id);
              expect(attached).toBe("hosted-thread-1");
              yield* Effect.promise(() => turnStarted.promise);
              yield* Effect.promise(() => deliveryBound.promise);

              // Waiter lease is held while the turn runs.
              const leases = yield* Leases;
              const home = yield* StateHome;
              expect(
                yield* leases.leaseSpeaksHere(
                  home.sessionLeasePath("hosted-thread-1", "wait"),
                ),
              ).toBe(true);

              // Verify thread/start and turn/start wire contract.
              expect(seenThreadStart).toHaveLength(1);
              expect(seenThreadStart[0]!["model"]).toBe(HOSTED_MODEL);
              expect(seenThreadStart[0]!["sandbox"]).toBe("danger-full-access");
              expect(seenThreadStart[0]!["approvalPolicy"]).toBe("never");
              expect(seenThreadStart[0]!["config"]).toEqual({
                ...THREAD_CONFIG,
                model_reasoning_effort: "low",
              });
              const told = String(seenThreadStart[0]!["baseInstructions"]);
              const install = pathService.resolve(import.meta.dirname, "../..");
              for (const name of [
                "worker/hosted-agent.md",
                "skills/leaf/SKILL.md",
                "skills/leaf/SOUL.md",
                "skills/leaf/references/page-authoring.md",
                "skills/leaf/references/authoring-revisions.md",
              ]) {
                const text = yield* fs.readFileString(pathService.join(install, name));
                const body = text.replace(/^---\n.*?\n---\n/s, "");
                expect(told, name).toContain(body.trim());
              }
              expect(told).not.toContain("allowed-tools:");
              expect(told).toContain(BASIC_PAGE_HTML);
              expect(seenTurnStart).toHaveLength(1);
              expect(seenTurnStart[0]!["turnTrigger"]).toBe("leaf");
              expect(
                (seenTurnStart[0]!["toolOutput"] as Record<string, unknown>)["name"],
              ).toBe("leaf_delivery");
              expect(
                (seenTurnStart[0]!["toolOutput"] as Record<string, unknown>)["output"],
              ).toContain("final message as your answer");

              // Emit CROWDED + commentary progress BEFORE the real answer arrives.
              // Wait until `sayProgress` actually writes the commentary reply to
              // `events.jsonl` (since `turn_item_completed` logs before `sayProgress`).
              sendProgress.resolve();
              yield* Effect.promise(() => commentaryObserved.promise);
              let commentaryRecorded = false;
              for (let attempt = 0; attempt < 200; attempt += 1) {
                const current = yield* readEvents(pageDir);
                if (
                  current.some(
                    (e) =>
                      e.kind === "reply" &&
                      e.text === "Updating the plan heading." &&
                      e.ephemeral === true,
                  )
                ) {
                  commentaryRecorded = true;
                  break;
                }
                yield* Effect.sleep("10 millis");
              }
              expect(commentaryRecorded).toBe(true);

              // Post real agent answer via Thread.postAnswer before turn finishes.
              const thread = yield* Thread;
              const presence = yield* Presence;
              const work = yield* presence.readWork(
                pageDir,
                yield* readEvents(pageDir),
              );
              const answerRef = work.work.answers[0]!.answer.ref!;
              expect(answerRef).toBeDefined();
              yield* thread.postAnswer(answerRef, {
                text: "Clarified the plan.",
                identity: { agent: "Agent", session: "hosted-thread-1" },
              });

              // Codex runs its Stop hook, which closes the turn, before it reports the end.
              if (stopHook) {
                const sessions = yield* Sessions;
                yield* sessions.closeTurn("hosted-thread-1", { turnId: "turn-1" });
              }
              turnReadyToComplete.resolve();
              yield* harness.awaitFollowers;
              const titleLog = yield* Effect.promise(() => titleGenerated.promise);

              const events = yield* readEvents(pageDir);
              const replies = events.filter((e) => e.kind === "reply");
              // Contains ephemeral progress + one answer, and NO failure.
              expect(
                replies.some((r) => r.text === CROWDED && r.ephemeral === true),
              ).toBe(true);
              expect(
                replies.some(
                  (r) =>
                    r.text === "Updating the plan heading." && r.ephemeral === true,
                ),
              ).toBe(true);
              expect(
                replies.filter((r) => r.ephemeral !== true).map((r) => r.text),
              ).toEqual([
                "Clarified the plan.",
                "This is a demo. [Get Leaf for your own agent](https://leaf.page/#install).",
              ]);
              expect(replies.some((r) => r.failure !== undefined)).toBe(false);
              expect(events.some((e) => e.kind === "handover")).toBe(true);
              expect(
                titleLog["written"],
                `thread_title_generated=${JSON.stringify(titleLog)}`,
              ).toBe(true);
              expect(
                events.some(
                  (e) => e.kind === "thread_title" && e.title === "Plan clarity",
                ),
                `thread_title_generated=${JSON.stringify(titleLog)}`,
              ).toBe(true);

              // Observations recorded items, hook, token usage, and following completion.
              const obs = yield* readObservations(pageDir);
              expect(
                obs.some(
                  (r) => r["type"] === "turn_item_started" && r["itemId"] === "item-1",
                ),
              ).toBe(true);
              expect(
                obs.some(
                  (r) =>
                    r["type"] === "turn_item_completed" &&
                    r["itemId"] === "item-1" &&
                    r["durationMs"] === 400 &&
                    r["exitCode"] === 0,
                ),
              ).toBe(true);
              expect(obs.some((r) => r["type"] === "turn_hook_completed")).toBe(true);
              const terminalObs = obs.find(
                (r) => r["type"] === HOSTED_TURN_RECORDS.terminal,
              );
              expect(terminalObs).toBeDefined();
              expect(terminalObs!["modelRequests"]).toBe(1);
              expect(terminalObs!["inputTokens"]).toBe(200);
              expect(terminalObs!["cachedInputTokens"]).toBe(50);
              expect(terminalObs!["outputTokens"]).toBe(30);
              expect(
                obs.some(
                  (r) =>
                    r["type"] === HOSTED_TURN_RECORDS.following &&
                    r["completed"] === true,
                ),
              ).toBe(true);
              // Ephemeral progress saw both CROWDED and commentary (or at least recorded them before answer).
              expect(CROWDED.length).toBeGreaterThan(0);

              // Closing harness scope releases the waiter lease.
              yield* Scope.close(harnessScope, Exit.void);
              expect(
                yield* leases.leaseSpeaksHere(
                  home.sessionLeasePath("hosted-thread-1", "wait"),
                ),
              ).toBe(false);
            }).pipe(Effect.provide(layer));
          }),
        ).pipe(Effect.provide(BunServices.layer)),
      );
    },
  );

  it("posts a turn's last message as its answer, and asks once more for an update that still has none", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const root = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-web-agent-last-",
          });
          const pageDir = pathService.join(root, "page");
          const source = pathService.join(pageDir, "index.html");
          const layer = makeIsolatedWebsiteLayer({
            stateRoot: pathService.join(root, "state"),
          });

          yield* Effect.gen(function* () {
            yield* initPageFixture(pageDir, BASIC_PAGE_HTML, { stamp: "v1" });
            // What each turn does first and ends on, and what it was started with.
            const ends: Array<{
              readonly text?: string;
              readonly phase?: string;
              readonly first?: Effect.Effect<
                void,
                never,
                FileSystem.FileSystem | Path.Path
              >;
            }> = [];
            const told: Array<string> = [];
            const run = Effect.runPromiseWith(
              yield* Effect.context<FileSystem.FileSystem | Path.Path>(),
            );
            let started = 0;
            const mockServer = yield* startMockUnixAppServer(
              pathService.join(root, "app-server.sock"),
              async (msg, sock) => {
                const id = msg["id"];
                const params = (msg["params"] ?? {}) as Readonly<
                  Record<string, unknown>
                >;
                if (msg["method"] === "initialize") {
                  sock.send({ id, result: { ok: true } });
                } else if (
                  // Naming the threads is another session's work.
                  String(params["baseInstructions"]).includes("titles for discussion")
                ) {
                  sock.send({ id, error: { code: -32000, message: "no titles here" } });
                } else if (msg["method"] === "thread/start") {
                  sock.send({ id, result: { thread: { id: "thread-last" } } });
                } else if (msg["method"] === "thread/resume") {
                  sock.send({
                    id,
                    result: { thread: { id: "thread-last", status: { type: "idle" } } },
                  });
                } else if (msg["method"] === "turn/start") {
                  if (params["threadId"] !== "thread-last") return;
                  const output = params["toolOutput"] as { readonly output: string };
                  told.push(output.output);
                  const turnId = `turn-${(started += 1)}`;
                  const { text, phase, first = Effect.void } = ends.shift() ?? {};
                  sock.send({ id, result: { turn: { id: turnId } } });
                  await run(first);
                  if (text !== undefined) {
                    sock.send({
                      method: "item/completed",
                      params: {
                        threadId: "thread-last",
                        turnId,
                        item: { id: "last", type: "agentMessage", phase, text },
                      },
                    });
                  }
                  sock.send({
                    method: "turn/completed",
                    params: {
                      threadId: "thread-last",
                      turn: { id: turnId, status: "completed" },
                    },
                  });
                }
              },
            );
            const harness = yield* makeWebsiteCodexHarness({
              siteRoot: root,
              spawnServer: () =>
                Effect.succeed({
                  endpoint: mockServer.endpoint,
                  pid: process.pid,
                  isRunning: Effect.succeed(true),
                }),
            });
            /** Comment, end each turn as `next` says, and return the new replies and what was told. */
            const turn = Effect.fnUntraced(function* (
              asked: ReadonlyArray<string>,
              ...next: typeof ends
            ) {
              const before = (yield* readEvents(pageDir)).length;
              told.length = 0;
              ends.push(...next);
              const comments: Array<string> = [];
              for (const text of asked) {
                const quote = "Ship the hosted Effect website server.";
                const anchor = { element: "p1", quote };
                comments.push((yield* appendUserComment(pageDir, text, { anchor })).id);
              }
              // The agent rewrites the words that they are on.
              yield* fs.writeFileString(
                source,
                BASIC_PAGE_HTML.replace("Ship the hosted", `${asked[0]} The hosted`),
              );
              yield* harness.attach(pageDir, comments[0]!);
              yield* harness.awaitFollowers;
              const said = (yield* readEvents(pageDir))
                .slice(before)
                .filter((e) => e.kind === "reply" && e.ephemeral !== true)
                .map((e) => [
                  e.failure ?? e.text,
                  e.responds === undefined ? null : comments.indexOf(e.responds),
                ]);
              expect(ends).toEqual([]);
              return { said, told: told.slice(1) };
            });
            // The first answer has the demo's line under it, and a later one hasn't.
            const demo =
              "This is a demo. [Get Leaf for your own agent](https://leaf.page/#install).";
            expect(
              yield* turn(["Why?"], { text: "To see it.", phase: "final_answer" }),
            ).toEqual({
              said: [
                ["To see it.", 0],
                [demo, null],
              ],
              told: [],
            });
            // Codex marks some answers as commentary.
            expect(
              yield* turn(["When?"], { text: "On Monday.", phase: "commentary" }),
            ).toEqual({ said: [["On Monday.", 0]], told: [] });

            // An answer that only promises an edit leaves it open as a task, which the turn's
            // last message ends.
            const thread = yield* Thread;
            const promise = Effect.gen(function* () {
              const { id } = (yield* readEvents(pageDir)).findLast(
                (e) => e.kind === "comment",
              )!;
              yield* thread.postReply(
                pageDir,
                { parent: id, responds: id },
                {
                  text: "I will cut it.",
                  task: { title: "Cut it" },
                  running: "Cutting it",
                  element: "p1",
                  identity: { agent: "Agent", session: "thread-last" },
                },
              );
            }).pipe(Effect.orDie);
            expect(
              yield* turn(["Cut this."], { first: promise, text: "It is cut." }),
            ).toEqual({
              said: [
                ["I will cut it.", 0],
                ["It is cut.", null],
              ],
              told: [],
            });
            const promised = yield* turn(
              ["Cut that."],
              { first: promise },
              { text: "That is cut." },
            );
            expect(promised.said).toEqual([
              ["I will cut it.", 0],
              ["That is cut.", null],
            ]);
            expect(promised.told[0]).toContain("1 waiting task: ");
            const { work } = yield* (yield* Presence).readWork(
              pageDir,
              yield* readEvents(pageDir),
            );
            expect(work.durable.log.openOwnTasks).toEqual([]);

            // What Leaf refuses goes back to the agent with the reason.
            const refused = yield* turn(
              ["Where is it?"],
              { text: "In a <section>." },
              { text: "In a section." },
            );
            expect(refused.said).toEqual([["In a section.", 0]]);
            expect(refused.told[0]).toContain("1 user update with no answer");
            expect(refused.told[0]).toContain("wasn't posted as the answer: ");

            // So does a turn that ends without words, and one message for two threads. Each
            // is asked for once more.
            const silent = yield* turn(["And now?"], {}, { text: "Now it is." });
            expect(silent.said).toEqual([["Now it is.", 0]]);
            const both = yield* turn(
              ["Which day?", "Which city?"],
              { text: "Monday, in Rome." },
              { text: "Monday, in Rome." },
            );
            expect(both.told).toHaveLength(1);
            expect(both.told[0]).toContain("2 user updates with no answer");
            expect(both.told[0]).toContain("Your last message is in no thread");
            expect(both.said).toEqual([
              ["turn_failed", 0],
              ["turn_failed", 1],
            ]);
          }).pipe(Effect.provide(layer));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("writes turn_failed on unanswered turn, dropped stream, silence timeout, and harness close", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const root = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-web-agent-fail-",
          });
          const stateRoot = pathService.join(root, "state");
          const socketPath = pathService.join(root, "app-server.sock");
          const pageDir = pathService.join(root, "page");
          const logsRef = yield* Ref.make<Array<CapturedAgentLog>>([]);
          const layer = makeIsolatedWebsiteLayer({ stateRoot, logsRef });

          yield* Effect.gen(function* () {
            yield* initPageFixture(pageDir, BASIC_PAGE_HTML, { stamp: "v1" });
            const c1 = yield* appendUserComment(pageDir, "First comment");

            const interrupts: Array<{ threadId: string; turnId: string }> = [];
            let mode: "drop" | "silent" | "hang" = "drop";
            const hangStarted = Promise.withResolvers<void>();
            const heldSockets: Array<MockAppServerSocket> = [];

            const mockServer = yield* startMockUnixAppServer(
              socketPath,
              (msg, sock) => {
                const method = msg["method"];
                const id = msg["id"];
                const params = Predicate.isObject(msg["params"])
                  ? (msg["params"] as Readonly<Record<string, unknown>>)
                  : {};
                if (method === "initialize") {
                  sock.send({ id, result: { ok: true } });
                } else if (method === "thread/start") {
                  sock.send({ id, result: { thread: { id: "thread-fail-1" } } });
                } else if (method === "thread/resume") {
                  sock.send({
                    id,
                    result: {
                      thread: { id: params["threadId"], status: { type: "idle" } },
                    },
                  });
                } else if (method === "turn/interrupt") {
                  interrupts.push({
                    threadId: String(params["threadId"]),
                    turnId: String(params["turnId"]),
                  });
                  sock.send({ id, result: {} });
                } else if (method === "turn/start") {
                  const turnId = `turn-${mode}`;
                  sock.send({ id, result: { turn: { id: turnId } } });
                  if (mode === "drop") {
                    sock.close();
                  } else if (mode === "hang") {
                    heldSockets.push(sock);
                    hangStarted.resolve();
                  }
                }
              },
            );

            const harnessScope = yield* Scope.make();
            const harness = yield* makeWebsiteCodexHarness({
              siteRoot: root,
              streamSilence: Duration.millis(80),
              spawnServer: () =>
                Effect.acquireRelease(
                  Effect.succeed({
                    endpoint: mockServer.endpoint,
                    pid: process.pid,
                    isRunning: Effect.succeed(true),
                  }),
                  () => Effect.sync(() => mockServer.closeAllConnections()),
                ),
            }).pipe(Effect.provideService(Scope.Scope, harnessScope));

            // Case 1: dropped WebSocket stream interrupts turn & writes turn_failed.
            expect(yield* harness.attach(pageDir, c1.id)).toBe("thread-fail-1");
            yield* harness.awaitFollowers;
            let events = yield* readEvents(pageDir);
            expect(
              events.some(
                (e) =>
                  e.kind === "reply" &&
                  e.responds === c1.id &&
                  e.failure === "turn_failed" &&
                  e.text === FAILURE_ANSWERS.turn_failed,
              ),
            ).toBe(true);
            expect(interrupts.some((i) => i.turnId === "turn-drop")).toBe(true);

            // Case 2: silent stream times out via streamSilence, interrupts, and fails move.
            mode = "silent";
            const c2 = yield* appendUserComment(pageDir, "Second comment");
            expect(yield* harness.attach(pageDir, c2.id)).toBe("thread-fail-1");
            yield* harness.awaitFollowers;
            events = yield* readEvents(pageDir);
            expect(
              events.some(
                (e) =>
                  e.kind === "reply" &&
                  e.responds === c2.id &&
                  e.failure === "turn_failed",
              ),
            ).toBe(true);
            expect(interrupts.some((i) => i.turnId === "turn-silent")).toBe(true);

            // Case 3: closing harness mid-turn drops App Server and waits for turn_failed!
            mode = "hang";
            const c3 = yield* appendUserComment(pageDir, "Third comment");
            expect(yield* harness.attach(pageDir, c3.id)).toBe("thread-fail-1");
            yield* Effect.promise(() => hangStarted.promise);
            yield* Scope.close(harnessScope, Exit.void);

            events = yield* readEvents(pageDir);
            expect(
              events.some(
                (e) =>
                  e.kind === "reply" &&
                  e.responds === c3.id &&
                  e.failure === "turn_failed",
              ),
            ).toBe(true);
          }).pipe(Effect.provide(layer));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("handles resumed active thread interrupt, epoch CAS protection, invalid source on close, continuation, and restored retry fence", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const root = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-web-agent-edge-",
          });
          const stateRoot = pathService.join(root, "state");
          const socketPath = pathService.join(root, "app-server.sock");
          const pageDir = pathService.join(root, "page");
          const logsRef = yield* Ref.make<Array<CapturedAgentLog>>([]);
          const layer = makeIsolatedWebsiteLayer({ stateRoot, logsRef });

          yield* Effect.gen(function* () {
            yield* initPageFixture(pageDir, BASIC_PAGE_HTML, { stamp: "v1" });
            const sessions = yield* Sessions;
            const claims = yield* Claims;

            // 1. Stale generation / older turn CAS cannot close a newer open turn,
            //    and failure answers still land even when candidate source is invalid.
            const cEpoch = yield* appendUserComment(pageDir, "Epoch guard test");
            const hInstance = websiteHarness("epoch-thread", process.pid);
            const prepared = yield* prepareCodexDelivery(pageDir, hInstance);
            const firstLifecycle = yield* sessions.startTurn(
              "epoch-thread",
              "turn-old",
              yield* sessions.readLifecycle("epoch-thread"),
            );
            expect(firstLifecycle).not.toBeNull();
            yield* recordTaken(prepared.payload, "epoch-thread", "turn-old");
            yield* sessions.closeTurn("epoch-thread", { turnId: "turn-old" });
            const newerLifecycle = yield* sessions.startTurn(
              "epoch-thread",
              "turn-new",
              yield* sessions.readLifecycle("epoch-thread"),
            );
            expect(newerLifecycle).not.toBeNull();
            // Stale turn id against newerLifecycle is refused by CAS.
            expect(
              yield* sessions.closeTurn("epoch-thread", {
                turnId: "turn-old",
                expected: newerLifecycle!,
              }),
            ).toBe(false);
            expect(
              isTurnOpen(yield* sessions.readLifecycle("epoch-thread"), "turn-new"),
            ).toBe(true);

            // Failure answer survives invalid candidate source.
            yield* fs.writeFileString(
              pathService.join(pageDir, "index.html"),
              "<main>unclosed invalid html",
            );
            const failedEvenBroken = yield* writeFailureAnswer(
              pageDir,
              cEpoch.id,
              "turn_failed",
              { onlyIfUnclaimed: false },
            );
            expect(failedEvenBroken?.failure).toBe("turn_failed");
            yield* sessions.closeTurn("epoch-thread", { turnId: "turn-new" });

            // Restore valid HTML for continuation & restored-page retry fence tests.
            yield* fs.writeFileString(
              pathService.join(pageDir, "index.html"),
              BASIC_PAGE_HTML,
            );
            yield* claims.remove(pageDir);

            // 2. Resumed thread with active unfollowed turn gets interrupted before next turn starts,
            //    and continuation chain picks up queued second comment automatically!
            const cFirst = yield* appendUserComment(pageDir, "First queued");
            const cSecond = yield* appendUserComment(pageDir, "Second queued");

            let activeOnResume = true;
            const resumedThreads: Array<string> = [];
            let startedCount = 0;

            const mockServer = yield* startMockUnixAppServer(
              socketPath,
              (msg, sock) => {
                const method = msg["method"];
                const id = msg["id"];
                const params = Predicate.isObject(msg["params"])
                  ? (msg["params"] as Readonly<Record<string, unknown>>)
                  : {};
                if (method === "initialize") {
                  sock.send({ id, result: { ok: true } });
                } else if (method === "thread/resume") {
                  const tid = String(params["threadId"]);
                  resumedThreads.push(tid);
                  sock.send({
                    id,
                    result: {
                      thread: {
                        id: tid,
                        status: { type: activeOnResume ? "active" : "idle" },
                      },
                    },
                  });
                } else if (method === "turn/interrupt") {
                  activeOnResume = false;
                  sock.send({ id, result: {} });
                  sock.send({
                    method: "turn/completed",
                    params: {
                      threadId: String(params["threadId"]),
                      turn: { id: "abandoned-turn", status: "interrupted" },
                    },
                  });
                } else if (method === "thread/start") {
                  sock.send({ id, result: { thread: { id: "resumed-thread" } } });
                } else if (method === "turn/start") {
                  startedCount += 1;
                  const turnId = `turn-cont-${startedCount}`;
                  sock.send({ id, result: { turn: { id: turnId } } });
                  sock.send({
                    method: "turn/completed",
                    params: {
                      threadId: String(params["threadId"]),
                      turn: { id: turnId, status: "completed" },
                    },
                  });
                }
              },
            );

            // Pre-claim page as `resumed-thread` so attach exercises `thread/resume` + active interrupt.
            const claimPrepared = yield* claims.prepare(
              websiteHarness("resumed-thread", process.pid),
              pageDir,
              pageDir,
            );
            yield* claims.publish(pageDir, claimPrepared);

            const contScope = yield* Scope.make();
            const contHarness = yield* makeWebsiteCodexHarness({
              siteRoot: root,
              spawnServer: () =>
                Effect.succeed({
                  endpoint: mockServer.endpoint,
                  pid: process.pid,
                  isRunning: Effect.succeed(true),
                }),
            }).pipe(Effect.provideService(Scope.Scope, contScope));

            expect(yield* contHarness.attach(pageDir, cFirst.id)).toBe(
              "resumed-thread",
            );
            yield* contHarness.awaitFollowers;

            expect(resumedThreads).toContain("resumed-thread");
            const logs = yield* Ref.get(logsRef);
            expect(
              logs.some((l) => l.event === "turn_abandoned_interrupt_completed"),
            ).toBe(true);
            // Both comments were reached and settled (turn_failed since mock didn't reply).
            const afterCont = yield* readEvents(pageDir);
            expect(afterCont.some((e) => e.responds === cFirst.id)).toBe(true);
            expect(afterCont.some((e) => e.responds === cSecond.id)).toBe(true);

            // 3. Restored-page takeUp: marks retry once, refuses to start if publish fails,
            //    and fails with startup_failed on a second container restore!
            const cRestored = yield* appendUserComment(
              pageDir,
              "Lost in prior container",
            );
            let publishedMark = false;
            yield* contHarness.takeUp(
              pageDir,
              Effect.sync(() => {
                publishedMark = true;
              }),
            );
            yield* contHarness.awaitFollowers;
            expect(publishedMark).toBe(true);
            const afterFirstRestore = yield* readEvents(pageDir);
            expect(
              afterFirstRestore.some(
                (e) =>
                  e.kind === "pickup" &&
                  e.phase === "queued" &&
                  e.events?.includes(cRestored.id),
              ),
            ).toBe(true);

            // A second restored move whose publish refuses MUST NOT start and gets startup_failed.
            const cBlocked = yield* appendUserComment(pageDir, "Store refuses mark");
            let startedOnRefusedPublish = false;
            const refusingHarness = yield* makeWebsiteCodexHarness({
              siteRoot: root,
              spawnServer: () =>
                Effect.sync(() => {
                  startedOnRefusedPublish = true;
                  return {
                    endpoint: mockServer.endpoint,
                    pid: process.pid,
                    isRunning: Effect.succeed(true),
                  };
                }),
            });
            yield* refusingHarness.takeUp(
              pageDir,
              Effect.fail(
                new SimulatedTestError({ message: "page store refused retry mark" }),
              ),
            );
            yield* refusingHarness.awaitFollowers;
            expect(startedOnRefusedPublish).toBe(false);
            const afterBlocked = yield* readEvents(pageDir);
            expect(
              afterBlocked.some(
                (e) =>
                  e.kind === "reply" &&
                  e.responds === cBlocked.id &&
                  e.failure === "startup_failed",
              ),
            ).toBe(true);

            // Release contHarness's waiter lease cleanly before step 4 starts a new harness on the same thread.
            yield* Scope.close(contScope, Exit.void);

            // 4. Prewarm failure logs app_server_prewarm_failed and next attach retries startup cleanly.
            let spawnCalls = 0;
            const retryHarness = yield* makeWebsiteCodexHarness({
              siteRoot: root,
              spawnServer: () =>
                Effect.suspend(() => {
                  spawnCalls += 1;
                  if (spawnCalls === 1) {
                    return Effect.fail(
                      new RefusedError({
                        reason: "transient prewarm spawn failure",
                      }),
                    );
                  }
                  return Effect.succeed({
                    endpoint: mockServer.endpoint,
                    pid: process.pid,
                    isRunning: Effect.succeed(true),
                  });
                }),
            });
            const prewarmFiber = yield* retryHarness.prewarm.pipe(Effect.forkChild);
            yield* Fiber.join(prewarmFiber);
            const cRetry = yield* appendUserComment(pageDir, "After failed prewarm");
            expect(yield* retryHarness.attach(pageDir, cRetry.id)).toBe(
              "resumed-thread",
            );
            yield* retryHarness.awaitFollowers;
            expect(spawnCalls).toBeGreaterThanOrEqual(2);
          }).pipe(Effect.provide(layer));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("publishes turn_failed to the Durable Object page store on shutdown during an active turn", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const root = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-web-sigterm-turn-",
          });
          const stateRoot = pathService.join(root, "state");
          const socketPath = pathService.join(root, "app-server.sock");
          const site = pathService.join(root, "site");
          const pageDir = pathService.join(site, "page");
          const deliveryBound = Promise.withResolvers<void>();
          const layer = makeIsolatedWebsiteLayer({
            stateRoot,
            onLog: (entry) => {
              if (entry.event === "turn_delivery_bound") {
                deliveryBound.resolve();
              }
            },
          });

          yield* Effect.gen(function* () {
            const store = yield* startFakePageStore();
            yield* initPageFixture(pageDir, BASIC_PAGE_HTML, { stamp: "v1" });
            yield* writeTestManifest(site, {
              "/example": { directory: "page", kind: "example" },
            });

            const mockServer = yield* startMockUnixAppServer(
              socketPath,
              (msg, sock) => {
                const method = msg["method"];
                const id = msg["id"];
                if (method === "initialize") {
                  sock.send({ id, result: { ok: true } });
                } else if (method === "thread/start") {
                  sock.send({ id, result: { thread: { id: "sigterm-thread-1" } } });
                } else if (method === "turn/start") {
                  // Hold turn open without completing until shutdown drops sockets.
                  sock.send({ id, result: { turn: { id: "sigterm-turn-1" } } });
                } else if (method === "turn/interrupt") {
                  sock.send({ id, result: {} });
                }
              },
            );

            // Wire in exact main.ts LIFO order: Publications -> Harness -> HTTP Server.
            const appScope = yield* Scope.make();
            const pubs = (yield* restorePublications(site, {
              storeUrl: store.url,
            }).pipe(Effect.provideService(Scope.Scope, appScope)))!;

            const harness = yield* makeWebsiteCodexHarness({
              siteRoot: site,
              spawnServer: () =>
                Effect.acquireRelease(
                  Effect.succeed({
                    endpoint: mockServer.endpoint,
                    pid: process.pid,
                    isRunning: Effect.succeed(true),
                  }),
                  () => Effect.sync(() => mockServer.closeAllConnections()),
                ),
            }).pipe(Effect.provideService(Scope.Scope, appScope));

            const server = yield* startWebsiteServer({
              siteRoot: site,
              host: "127.0.0.1",
              port: 0,
            }).pipe(
              Effect.provideService(Scope.Scope, appScope),
              Effect.provide(
                Layer.mergeAll(
                  draftsHostFromPublications(pubs),
                  Layer.succeed(Publications, pubs),
                  Layer.succeed(WebsiteCodexHarness, harness),
                ),
              ),
            );

            // Post a user comment and start an active turn over HTTP.
            const postRes = (yield* Effect.promise(() =>
              fetch(`${server.origin}/example/api/event`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  kind: "comment",
                  revision: 1,
                  text: "Interrupted by container SIGTERM",
                  attempt: "sigterm-attempt-1",
                }),
              }).then((r) => r.json()),
            )) as { ok: boolean; event: { id: string } };
            expect(postRes.ok).toBe(true);

            const startRes = yield* Effect.promise(() =>
              fetch(`${server.origin}/example${AGENT_START_PATH}`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ event: postRes.event.id }),
              }),
            );
            expect(startRes.status).toBe(200);
            yield* Effect.promise(() => deliveryBound.promise);

            // Close appScope (simulating SIGTERM): HTTP & PageSources stop first,
            // Harness drops App Server & writes turn_failed, Publications flushes last!
            yield* Scope.close(appScope, Exit.void);

            const committed = store.state.committed.get("/example");
            expect(committed).toBeDefined();
            const eventsEntry = committed!.record[EVENTS_FILE];
            expect(eventsEntry).toBeDefined();
            const storedBytes = Bytes.concat(
              eventsEntry!.chunks.map((d) => store.state.blobs.get(d)!),
            );
            const storedEvents = parseEvents(storedBytes);
            expect(
              storedEvents.some(
                (e) =>
                  e.kind === "reply" &&
                  e.responds === postRes.event.id &&
                  e.failure === "turn_failed",
              ),
            ).toBe(true);
          }).pipe(Effect.provide(layer));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  /**
   * A harness whose App Server fails each turn it starts, `turn-1` on, once `during`
   * settles, and the events each of those turns was handed.
   */
  const failingTurns = Effect.fnUntraced(function* (
    root: string,
    during: (turn: number) => Promise<void> = () => Promise.resolve(),
  ) {
    const pathService = yield* Path.Path;
    const handed: Array<ReadonlyArray<string>> = [];
    const mockServer = yield* startMockUnixAppServer(
      pathService.join(root, "app-server.sock"),
      async (msg, sock) => {
        const { id, method } = msg;
        const params = msg["params"] as Readonly<Record<string, unknown>>;
        if (method === "initialize") {
          sock.send({ id, result: { ok: true } });
        } else if (method === "thread/start" || method === "thread/resume") {
          sock.send({
            id,
            result: { thread: { id: "hosted-thread", status: { type: "idle" } } },
          });
        } else if (method === "turn/start") {
          const { output } = params["toolOutput"] as { readonly output: string };
          const [delivery] = inlineDelivery(output)!;
          const { batches } = delivery as unknown as {
            readonly batches: ReadonlyArray<{
              readonly events: ReadonlyArray<{ readonly id: string }>;
            }>;
          };
          handed.push(batches.flatMap(({ events }) => events.map((event) => event.id)));
          const turn = handed.length;
          sock.send({ id, result: { turn: { id: `turn-${turn}` } } });
          await during(turn);
          sock.send({
            method: "turn/completed",
            params: {
              threadId: "hosted-thread",
              turn: { id: `turn-${turn}`, status: "failed" },
            },
          });
        }
      },
    );
    const harness = yield* makeWebsiteCodexHarness({
      siteRoot: root,
      spawnServer: () =>
        Effect.succeed({
          endpoint: mockServer.endpoint,
          pid: process.pid,
          isRunning: Effect.succeed(true),
        }),
    });
    return { harness, handed };
  });

  it("starts one turn for a press that asks for the agent, and none for taking it back or for an edit", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const root = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-web-press-" });
          const site = pathService.join(root, "site");
          const pageDir = pathService.join(site, "row");
          const layer = makeIsolatedWebsiteLayer({
            stateRoot: pathService.join(root, "state"),
          });
          yield* Effect.gen(function* () {
            yield* initPageWithARequest(pageDir);
            yield* writeTestManifest(site, {
              "/examples/row": { directory: "row", kind: "example" },
            });
            const { harness, handed } = yield* failingTurns(root);
            const server = yield* startWebsiteServer({
              siteRoot: site,
              host: "127.0.0.1",
              port: 0,
            }).pipe(Effect.provideService(WebsiteCodexHarness, harness));
            const post = (path: string, body: unknown) =>
              Effect.promise(() =>
                fetch(`${server.origin}/examples/row${path}`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(body),
                }).then((res) => res.json()),
              );
            const send = Effect.fnUntraced(function* (
              event: Readonly<Record<string, unknown>>,
            ) {
              const accepted = (yield* post("/api/event", event)) as {
                readonly event: { readonly id: string };
                readonly needs_reply: boolean;
              };
              const started: Array<string> = [];
              for (let ask = 0; ask < 2; ask += 1) {
                const answer = (yield* post(AGENT_START_PATH, {
                  event: accepted.event.id,
                })) as { readonly status: string };
                started.push(answer.status);
                yield* harness.awaitFollowers;
              }
              return { id: accepted.event.id, asks: accepted.needs_reply, started };
            });

            const none = { asks: false, started: ["settled", "settled"] };
            const one = { asks: true, started: ["started", "settled"] };
            expect(yield* send(rowAction("edit"))).toMatchObject(none);
            const first = yield* send(rowAction("archive"));
            expect(first).toMatchObject(one);
            const second = yield* send(rowAction("archive"));
            expect(second).toMatchObject(one);
            expect(yield* send({ kind: "undo", undoes: second.id })).toMatchObject(
              none,
            );

            expect(handed.map((events) => events.at(-1))).toEqual([
              first.id,
              second.id,
            ]);
            expect(
              (yield* readEvents(pageDir)).filter(
                (event) => "failure" in event && event.failure !== undefined,
              ),
            ).toEqual([]);
          }).pipe(Effect.provide(layer));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  interface OpenTurn {
    readonly pageDir: string;
    readonly index: string;
    readonly harness: Effect.Success<ReturnType<typeof makeWebsiteCodexHarness>>;
    readonly handed: ReadonlyArray<ReadonlyArray<string>>;
    readonly comment: EventRecord;
    /** The controls the site's own words answered, in order. */
    readonly answered: ReadonlyArray<unknown>;
    /** What Leaf's tool hook prints between two steps of the turn. */
    readonly toolStep: Effect.Effect<string, unknown, WebsiteServices>;
    /** Puts what the hook printed in the model's context. */
    readonly read: (printed: string) => Effect.Effect<void, unknown, WebsiteServices>;
    /** Fails the turn, and waits for every turn that leads to. */
    readonly end: Effect.Effect<void>;
  }
  type WebsiteServices = Layer.Success<ReturnType<typeof makeIsolatedWebsiteLayer>>;

  /** Runs `use` while a turn that a comment started on a page with a request is open. */
  const inOpenTurn = (
    use: (turn: OpenTurn) => Effect.Effect<void, unknown, WebsiteServices>,
    duringNext: (index: string) => Promise<void> = () => Promise.resolve(),
  ) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-web-open-turn-" });
      const pageDir = pathService.join(root, "page");
      const index = pathService.join(pageDir, "index.html");
      const rollout = pathService.join(root, "rollout.jsonl");
      const record = (type: string, payload: Readonly<Record<string, unknown>>) =>
        fs.writeFileString(
          rollout,
          `${JSON.stringify({ timestamp: "2026-01-01T00:00:00.000Z", type, payload })}\n`,
          { flag: "a" },
        );
      yield* record("session_meta", { id: "hosted-thread" });
      yield* record("event_msg", { type: "task_started", turn_id: "turn-1" });
      const bound = Promise.withResolvers<void>();
      const ends = Promise.withResolvers<void>();
      const answered: Array<unknown> = [];
      const layer = makeIsolatedWebsiteLayer({
        stateRoot: pathService.join(root, "state"),
        onLog: ({ event, page, control }) => {
          if (event === "turn_delivery_bound") bound.resolve();
          if (event === "press_answered_by_site") answered.push({ page, control });
        },
      });
      yield* Effect.gen(function* () {
        yield* initPageWithARequest(pageDir);
        const { harness, handed } = yield* failingTurns(root, (turn) =>
          turn === 1 ? ends.promise : duringNext(index),
        );
        const comment = yield* appendUserComment(pageDir, "Edit the page");
        yield* harness.attach(pageDir, comment.id);
        yield* Effect.promise(() => bound.promise);
        yield* use({
          pageDir,
          index,
          harness,
          handed,
          comment,
          answered,
          toolStep: Effect.gen(function* () {
            const printed: Array<string> = [];
            yield* (yield* Hooks).dispatchHook(
              "codex",
              {
                hook_event_name: "PostToolUse",
                session_id: "hosted-thread",
                turn_id: "turn-1",
                transcript_path: rollout,
              },
              { emitStdout: (line) => Effect.sync(() => void printed.push(line)) },
            );
            return printed.join("");
          }),
          read: (printed) =>
            record("response_item", {
              type: "message",
              role: "developer",
              content: [
                {
                  type: "input_text",
                  text: JSON.parse(printed).hookSpecificOutput.additionalContext,
                },
              ],
            }),
          end: Effect.sync(() => ends.resolve()).pipe(
            Effect.andThen(harness.awaitFollowers),
          ),
        });
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer), Effect.runPromise);

  it("starts the next turn, and no other, for a press handed to a turn that died before reading it, and writes its words once that turn is over", async () => {
    const worded: Array<boolean> = [];
    const hasWords = async (index: string) =>
      (await Bun.file(index).text()).includes("demo-choice");
    await inOpenTurn(
      ({ pageDir, index, harness, handed, comment, toolStep, end }) =>
        Effect.gen(function* () {
          const press = yield* pressRow(pageDir);
          expect(yield* toolStep).toContain(press.id);
          expect(yield* harness.attach(pageDir, press.id)).toBeNull();

          yield* end;
          expect(handed).toEqual([[comment.id], [press.id]]);
          expect(yield* harness.attach(pageDir, press.id)).toBeNull();
          expect(worded).toEqual([false]);
          expect(yield* Effect.promise(() => hasWords(index))).toBe(true);
        }),
      async (index) => void worded.push(await hasWords(index)),
    );
  });

  it("answers a press that is over without words in the site's own, once", async () => {
    await inOpenTurn(({ pageDir, index, harness, answered, toolStep, read, end }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const words = fs
          .readFileString(index)
          .pipe(
            Effect.map((source) =>
              [
                ...source.matchAll(
                  /data-press="(.+?)">(?:<p>)?Your choice is saved on this page\./g,
                ),
              ].map(([, press]) => press),
            ),
          );
        yield* fs.writeFileString(
          index,
          (yield* fs.readFileString(index)).replace(
            "<lf-archive",
            '<lf-group id="ask" label="Which?"><lf-options id="choice">' +
              '<lf-option id="one">One</lf-option></lf-options></lf-group><lf-archive',
          ),
        );
        const { revision } = yield* activateSource(pageDir);
        const append = (event: Readonly<Record<string, unknown>>) =>
          withPageTransaction(pageDir, {}, (tx) => tx.appendAdmitted(event)).pipe(
            Effect.map(({ record }) => record.id),
          );
        const pickOne = append({
          kind: "action",
          author: "user",
          revision,
          widget: "choice",
          verb: "choose",
          detail: { value: ["one"] },
          answered: true,
        });

        const pick = yield* pickOne;
        const press = yield* pressRow(pageDir);
        yield* read(yield* toolStep);
        yield* append({
          kind: "task_status",
          author: "agent",
          item: pick,
          state: "done",
        });
        yield* end;
        expect(yield* words).toEqual([pick, press.id]);
        expect(answered).toEqual([
          { page: "page", control: "choice" },
          { page: "page", control: "row" },
        ]);

        yield* fs.writeFileString(
          index,
          (yield* fs.readFileString(index)).replace(
            /<(p|dialog)\b[^>]*demo-choice.*?<\/\1>/g,
            "",
          ),
        );
        const later = yield* appendUserComment(pageDir, "Add the camera");
        expect(yield* harness.attach(pageDir, later.id)).not.toBeNull();
        yield* harness.awaitFollowers;
        expect(yield* readEvents(pageDir)).toContainEqual(
          expect.objectContaining({ responds: later.id, failure: "turn_failed" }),
        );
        expect(yield* words).toEqual([]);

        const failed = yield* pickOne;
        expect(yield* harness.attach(pageDir, failed)).not.toBeNull();
        yield* harness.awaitFollowers;
        expect(yield* words).toEqual([failed]);

        const unstarted = yield* pressRow(pageDir);
        yield* harness.failureAnswer(pageDir, unstarted.id, "rate_limited");
        expect(yield* words).toEqual([failed, unstarted.id]);
      }),
    );
  });

  it("rejects attach with RefusedError and ignores prewarm after its scope closes without reviving App Server", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const tmp = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-web-agent-closed-",
          });
          const site = pathService.join(tmp, "site");
          const pageDir = pathService.join(site, "page");
          const stateRoot = pathService.join(tmp, "state");
          yield* fs.makeDirectory(site, { recursive: true });

          let spawns = 0;
          const layer = makeIsolatedWebsiteLayer({ stateRoot });
          yield* Effect.gen(function* () {
            yield* initPageFixture(pageDir, BASIC_PAGE_HTML, { stamp: "v1" });
            const comment = yield* appendUserComment(pageDir, "After close");

            const harnessScope = yield* Scope.make();
            const harness = yield* makeWebsiteCodexHarness({
              siteRoot: site,
              spawnServer: () =>
                Effect.sync(() => {
                  spawns += 1;
                  return {
                    endpoint: "unix:///unused",
                    pid: process.pid,
                    isRunning: Effect.succeed(true),
                  };
                }),
            }).pipe(Effect.provideService(Scope.Scope, harnessScope));

            yield* Scope.close(harnessScope, Exit.void);
            yield* harness.prewarm;
            const err = yield* harness.attach(pageDir, comment.id).pipe(Effect.flip);
            expect(err).toBeInstanceOf(RefusedError);
            expect(spawns).toBe(0);
          }).pipe(Effect.provide(layer));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("invalidates a dead App Server via RcRef and closes its scope before respawning", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const tmp = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-web-agent-respawn-",
          });
          const stateRoot = pathService.join(tmp, "state");
          const socketPath = pathService.join(tmp, "app-server.sock");
          const pageDir = pathService.join(tmp, "page");
          const layer = makeIsolatedWebsiteLayer({ stateRoot });

          yield* Effect.gen(function* () {
            yield* initPageFixture(pageDir, BASIC_PAGE_HTML, { stamp: "v1" });
            let turnCount = 0;
            const mockServer = yield* startMockUnixAppServer(
              socketPath,
              (msg, sock) => {
                const method = msg["method"];
                const id = msg["id"];
                if (method === "initialize") {
                  sock.send({ id, result: { ok: true } });
                } else if (method === "thread/start" || method === "thread/resume") {
                  sock.send({
                    id,
                    result: {
                      thread: { id: "respawn-thread", status: { type: "idle" } },
                    },
                  });
                } else if (method === "turn/start") {
                  turnCount += 1;
                  const turnId = `turn-${turnCount}`;
                  sock.send({ id, result: { turn: { id: turnId } } });
                  sock.send({
                    method: "turn/completed",
                    params: {
                      threadId: "respawn-thread",
                      turn: { id: turnId, status: "completed" },
                    },
                  });
                }
              },
            );

            let spawns = 0;
            let releasedScopes = 0;
            let firstAlive = true;

            const harness = yield* makeWebsiteCodexHarness({
              siteRoot: tmp,
              spawnServer: () =>
                Effect.suspend(() => {
                  spawns += 1;
                  const generation = spawns;
                  return Effect.acquireRelease(
                    Effect.succeed({
                      endpoint: mockServer.endpoint,
                      pid: process.pid,
                      isRunning: Effect.sync(() =>
                        generation === 1 ? firstAlive : true,
                      ),
                    }),
                    () =>
                      Effect.sync(() => {
                        releasedScopes += 1;
                      }),
                  );
                }),
            });

            const c1 = yield* appendUserComment(pageDir, "First attempt");
            expect(yield* harness.attach(pageDir, c1.id)).toBe("respawn-thread");
            yield* harness.awaitFollowers;
            expect(spawns).toBe(1);
            expect(releasedScopes).toBe(0);

            firstAlive = false;
            const c2 = yield* appendUserComment(pageDir, "After server crash");
            expect(yield* harness.attach(pageDir, c2.id)).toBe("respawn-thread");
            yield* harness.awaitFollowers;
            expect(releasedScopes).toBe(1);
            expect(spawns).toBe(2);
          }).pipe(Effect.provide(layer));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("releases a dead privateAppServer socket dir in RcRef serverScope on real PATH respawn", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const tmp = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-web-agent-real-scope-",
          });
          const stateRoot = pathService.join(tmp, "state");
          const binDir = pathService.join(tmp, "bin");
          const spawnsFile = pathService.join(tmp, "spawns.log");
          const codexPath = pathService.join(binDir, "codex");
          yield* fs.makeDirectory(binDir, { recursive: true });
          yield* fs.writeFileString(
            codexPath,
            [
              "#!/bin/sh",
              'while [ "$#" -gt 0 ]; do',
              '  if [ "$1" = "--listen" ]; then',
              '    sock="${2#unix://}"',
              "    break",
              "  fi",
              "  shift",
              "done",
              `printf '%s %s\\n' "$(dirname "$sock")" "$$" >> '${spawnsFile}'`,
              ': > "$sock"',
              "exec sleep 60",
              "",
            ].join("\n"),
          );
          yield* fs.chmod(codexPath, 0o755);

          let prewarmWaiter: PromiseWithResolvers<void> | undefined;
          let spawnCount = 0;
          const baseLayer = makeIsolatedWebsiteLayer({
            stateRoot,
            onLog: (entry) => {
              if (entry.event === "app_server_spawn_completed") {
                spawnCount += 1;
              } else if (entry.event === "app_server_prewarm_completed") {
                prewarmWaiter?.resolve();
              }
            },
          });
          const envLayer = ConfigProvider.layer(
            ConfigProvider.fromEnv({
              env: {
                XDG_STATE_HOME: stateRoot,
                XDG_CONFIG_HOME: `${stateRoot}/config`,
                PATH: `${binDir}:/bin:/usr/bin`,
              },
            }),
          );
          const layer = Layer.mergeAll(
            baseLayer,
            ProcessInfo.layer.pipe(Layer.provide(BunServices.layer)),
          );

          const readSpawns = fs.readFileString(spawnsFile).pipe(
            Effect.map((text) =>
              text
                .trim()
                .split("\n")
                .filter((line) => line.length > 0)
                .map((line) => {
                  const [dir, pidStr] = line.split(" ");
                  return { dir: dir!, pid: Number(pidStr) };
                }),
            ),
          );

          yield* Effect.gen(function* () {
            const proc = yield* ProcessInfo;
            const harnessScope = yield* Scope.make();
            const harness = yield* makeWebsiteCodexHarness({
              siteRoot: tmp,
            }).pipe(
              Effect.provideService(Scope.Scope, harnessScope),
              Effect.provide(envLayer),
            );

            const runPrewarm = Effect.gen(function* () {
              prewarmWaiter = Promise.withResolvers<void>();
              yield* harness.prewarm;
              yield* Effect.promise(() => prewarmWaiter!.promise);
            });

            yield* runPrewarm;
            expect(spawnCount).toBe(1);
            const [first] = yield* readSpawns;
            expect(first).toBeDefined();
            expect(yield* fs.exists(first!.dir)).toBe(true);

            process.kill(first!.pid, "SIGKILL");
            while (yield* proc.pidAlive(first!.pid)) {
              yield* Effect.sleep(Duration.millis(20));
            }
            while (spawnCount < 2) {
              yield* runPrewarm;
              if (spawnCount < 2) yield* Effect.sleep(Duration.millis(20));
            }

            const spawns = yield* readSpawns;
            expect(spawns).toHaveLength(2);
            const second = spawns[1]!;
            expect(second.dir).not.toBe(first!.dir);
            expect(yield* fs.exists(first!.dir)).toBe(false);
            expect(yield* fs.exists(second.dir)).toBe(true);

            yield* Scope.close(harnessScope, Exit.void);
            expect(yield* fs.exists(second.dir)).toBe(false);
            expect(yield* proc.pidAlive(second.pid)).toBe(false);
          }).pipe(Effect.provide(layer));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("refuses to adopt a delivery turn when a newer session epoch overtakes turn/start", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const tmp = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-web-agent-overtake-",
          });
          const stateRoot = pathService.join(tmp, "state");
          const layer = makeIsolatedWebsiteLayer({ stateRoot });

          yield* Effect.gen(function* () {
            const sessions = yield* Sessions;
            yield* sessions.ensure("s-overtake", { kind: "pid", pid: process.pid });

            const payload = { id: "aaaaaaaaaaaaaaaa", batches: [] };
            let winnerLifecycle: SessionLifecycle | null = null;

            const err = yield* startAppServerDelivery(
              (method, params) =>
                Effect.gen(function* () {
                  expect(method).toBe("turn/start");
                  expect(params["clientUserMessageId"]).toBe(payload.id);
                  yield* sessions.endSession("s-overtake");
                  yield* sessions.promptTurn("s-overtake", "same-turn");
                  winnerLifecycle = yield* sessions.readLifecycle("s-overtake");
                  return { turn: { id: "same-turn" } };
                }).pipe(Effect.orDie),
              "s-overtake",
              payload,
            ).pipe(Effect.flip);
            expect(err._tag).toBe("RefusedError");
            if (err._tag === "RefusedError") {
              expect(err.reason).toContain("newer session epoch");
            }
            expect(yield* sessions.readLifecycle("s-overtake")).toEqual(
              winnerLifecycle,
            );
          }).pipe(Effect.provide(layer));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });
});
