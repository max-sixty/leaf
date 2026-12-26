/**
 * Server/agent journey tests covering registered `bin/leaf hook` / `session-end`
 * CLI entrypoints, Stop guard & Codex watcher recovery, Claude Code Unix-socket
 * wake delivery, `leaf wait` server revival & lifetime preservation, watch
 * takeover, bare-shell supersession, and Codex wait race boundaries.
 */
import { assert, describe, it } from "@effect/vitest";
import { DateTime, Duration, Effect, Exit, Fiber, Option, Queue, Scope } from "effect";
import { cmdClaim, handoffPage, startManagedPageServer } from "../pages/hosting";
import { FileLock } from "../platform/file-lock";
import { sendUnixSocket } from "../platform/fs-ops";
import { SCRUBBED_ENV } from "../platform/launcher-test-helpers";
import { Leases, WAITER_LOCK } from "../platform/leases";
import { PageServices } from "../serving/service-record";
import { launcher } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { queuedAgentLines } from "./agent-queue";
import { Claims } from "./claims";
import { Harnesses } from "./harnesses/index";
import { Hooks } from "./hooks";
import {
  appendComment,
  buildLiveContext,
  claudeEnv,
  createJourneyPage,
  declareHandover,
  deliveredBatch,
  freeLoopbackPort,
  heldWaitProbeScript,
  holdServingLock,
  hookContext,
  leafOk,
  makeJourneyEnv,
  makeRealLiveLayer,
  makeRealServingLayer,
  printedDelivery,
  promptHook,
  receiveThrough,
  runHook,
  runLeaf,
  runningServerUrl,
  seedClaim,
  spawnBunProbe,
  spawnInteractive,
  stopOnScopeExit,
  waitEmitted,
  waitUntil,
  withJourney,
  writeJson,
  writeServiceRecord,
} from "./journeys-test-helpers";
import { PAGE_CLAIM } from "./schemas";
import { Sessions, turnIdOf } from "./sessions";
import { Thread } from "./thread";
import { waitAcknowledgement } from "./watch";

describe("agents/wait-hooks-journeys", () => {
  it.live(
    "registered `bin/leaf hook --if-claimed` and `bin/leaf session-end` obey ownership boundaries",
    () =>
      withJourney("leaf-hook-reg-journeys-", ({ root, p, fs }) =>
        Effect.gen(function* () {
          for (const event of ["PostToolBatch", "UserPromptSubmit"] as const) {
            const sub = p.join(root, event);
            const { env } = yield* makeJourneyEnv(sub);
            const ctx = yield* buildLiveContext(env);
            const page = yield* createJourneyPage(p.join(sub, "page"));
            const turnBefore = yield* Effect.gen(function* () {
              yield* (yield* Sessions).recordHookSeen("s1");
              yield* seedClaim(page);
              yield* appendComment(page, "hi");
              return turnIdOf((yield* (yield* Claims).read(page))?.session);
            }).pipe(Effect.provide(ctx));

            const runIfClaimed = (session_id: string) =>
              runLeaf(["hook", "--harness", "claude-code", "--if-claimed"], {
                env,
                stdin: JSON.stringify({ hook_event_name: event, session_id }),
              });
            const ans = yield* runIfClaimed("s1");
            assert.strictEqual(ans.exitCode, 0, ans.stderr);
            const out = JSON.parse(ans.stdout) as {
              hookSpecificOutput: { hookEventName: string; additionalContext: string };
            };
            assert.strictEqual(out.hookSpecificOutput.hookEventName, event);
            const batch = deliveredBatch(out.hookSpecificOutput.additionalContext);
            assert.deepStrictEqual(
              batch.events.map((e) => e["text"]),
              ["hi"],
            );
            if (event === "PostToolBatch") {
              const r = yield* Claims.use((c) => c.read(page)).pipe(
                Effect.provide(ctx),
              );
              assert.strictEqual(turnIdOf(r?.session), turnBefore);
              const again = yield* runIfClaimed("s1");
              assert.deepStrictEqual(
                [again.exitCode, again.stdout, again.stderr],
                [0, "", ""],
              );
            }
            const str = yield* runIfClaimed("s2");
            assert.deepStrictEqual([str.exitCode, str.stdout, str.stderr], [0, "", ""]);
          }

          const endRoot = p.join(root, "session-end");
          const { env: endEnv } = yield* makeJourneyEnv(endRoot);
          const endCtx = yield* buildLiveContext(endEnv);
          const page = yield* createJourneyPage(p.join(endRoot, "page"));
          const foreign = yield* createJourneyPage(p.join(endRoot, "foreign"));
          const missing = p.join(endRoot, "missing-page");

          const { foreignClaim, mPath, mBody } = yield* Effect.gen(function* () {
            const home = yield* StateHome;
            yield* seedClaim(page, { id: "ended-session" });
            yield* (yield* Sessions).recordHookSeen("ended-session");
            yield* fs.writeFileString(
              PAGE_CLAIM.file(p.join(home.claimsHome, "mal.json"), p),
              "{",
            );
            yield* fs.writeFileString(
              PAGE_CLAIM.file(p.join(home.claimsHome, "arr.json"), p),
              "[]",
            );
            const mp = PAGE_CLAIM.file(home.claimPath(missing), p);
            const mb = JSON.stringify({
              format: `leaf-claim/${PAGE_CLAIM.since}`,
              id: "ended-session",
              page: missing,
            });
            yield* fs.writeFileString(mp, mb);
            yield* seedClaim(foreign, { id: "another-session" });
            return {
              foreignClaim: yield* (yield* Claims).read(foreign),
              mPath: mp,
              mBody: mb,
            };
          }).pipe(Effect.provide(endCtx));

          const endOk = Effect.fnUntraced(function* (session_id: string) {
            const r = yield* runLeaf(["session-end"], {
              env: endEnv,
              stdin: JSON.stringify({ hook_event_name: "SessionEnd", session_id }),
            });
            assert.deepStrictEqual([r.exitCode, r.stdout, r.stderr], [0, "", ""]);
          });

          yield* endOk("ended-session");
          yield* Effect.gen(function* () {
            const claims = yield* Claims;
            assert.isFalse(yield* claims.isActive(yield* claims.read(page)));
            assert.isNotTrue(
              (yield* (yield* Sessions).readState("ended-session"))?.hooksRan,
            );
            assert.deepStrictEqual(yield* claims.read(foreign), foreignClaim);
            assert.strictEqual(yield* fs.readFileString(mPath), mBody);
            assert.isFalse(yield* fs.exists(missing));
          }).pipe(Effect.provide(endCtx));

          yield* endOk("empty");
        }),
      ),
  );

  it.live("Stop guard gates only claimed pages, and Codex Stop guides recovery", () =>
    withJourney(
      "leaf-stop-guard-journeys-",
      ({ root, env, p }) =>
        Effect.gen(function* () {
          const page = yield* createJourneyPage(p.join(root, "page"));
          yield* leafOk(["page", "check", page], env);
          assert.deepStrictEqual(yield* (yield* Claims).held("s7"), []);
          assert.strictEqual(
            yield* runHook({ hook_event_name: "Stop", session_id: "s7" }),
            "",
          );
          yield* appendComment(page, "hi");

          assert.strictEqual((yield* runLeaf(["wait", page], { env })).exitCode, 2);
          assert.deepStrictEqual(yield* (yield* Claims).held("s7"), []);
          yield* leafOk(["page", "claim", page], env);
          yield* leafOk(["wait", page], env);
          assert.deepStrictEqual(
            (yield* (yield* Claims).held("s7")).map((r) => r.claim.page),
            [page],
          );
          const evs = deliveredBatch(hookContext(yield* promptHook("s7"))).events;
          assert.deepStrictEqual(
            evs.map((e) => e["text"]),
            ["hi"],
          );

          const codexPage = yield* createJourneyPage(p.join(root, "codex-page"));
          const codex = yield* buildLiveContext({
            ...env,
            ...SCRUBBED_ENV,
            CODEX_THREAD_ID: "codex-thread",
          });
          yield* Effect.gen(function* () {
            yield* seedClaim(codexPage, { id: "codex-thread", harness: "codex" });
            yield* holdServingLock(codexPage);
            const home = yield* StateHome;
            const leases = yield* Leases;
            const harnesses = yield* Harnesses;
            yield* handoffPage(codexPage);

            const codexStop = (extra: Readonly<Record<string, unknown>> = {}) =>
              runHook(
                { hook_event_name: "Stop", session_id: "codex-thread", ...extra },
                "codex",
              ).pipe(
                Effect.map((s) =>
                  s ? (JSON.parse(s) as { decision: string; reason: string }) : null,
                ),
              );

            assert.deepStrictEqual(yield* codexStop(), {
              decision: "block",
              reason:
                "Leaf needs attention:\n" +
                `- ${codexPage}: no delivery adapter. Start \`leaf page claim ${codexPage}\` so this turn can finish and later updates start new turns; or run \`leaf page close <page>\` if the page is done.`,
            });

            const waitScope = yield* Scope.make();
            const waitLease = home.sessionLeasePath("codex-thread", "wait");
            assert.isTrue(
              Option.isSome(
                yield* leases.takeLease(waitLease).pipe(Scope.provide(waitScope)),
              ),
            );
            assert.deepStrictEqual(yield* codexStop(), {
              decision: "block",
              reason:
                "Leaf needs attention:\n" +
                `- ${codexPage}: the Codex page is still live. Keep this turn active and poll the existing shell session running \`leaf wait\`, alone or after \`leaf delivery ack\`, with \`write_stdin\`.`,
            });
            assert.isNull(yield* codexStop({ stop_hook_active: true }));

            yield* (yield* Sessions).promptTurn("codex-thread");
            const c = yield* appendComment(codexPage, "Check this.");
            const withInput = (yield* codexStop())!;
            assert.deepStrictEqual(
              deliveredBatch(withInput.reason).events.map((e) => e["id"]),
              [c.id],
            );
            assert.include(
              withInput.reason,
              "running `leaf wait`, alone or after `leaf delivery ack`",
            );
            assert.notInclude(withInput.reason, "background");

            const ack = waitAcknowledgement(
              { name: "codex", session: "codex-thread", agent: "Codex" },
              codexPage,
              "0a1b2c3d",
              (cmd) => harnesses.runAck("codex", cmd),
            );
            assert.include(ack, "run `leaf delivery ack 0a1b2c3d`");
            assert.include(ack, "run `leaf wait` in unified exec");
            assert.notInclude(ack, "background");

            const adapterScope = yield* Scope.make();
            const adLease = home.sessionLeasePath("codex-thread", "adapter");
            yield* leases.takeLease(adLease).pipe(Scope.provide(adapterScope));
            assert.isNull(yield* codexStop());
            yield* Scope.close(adapterScope, Exit.void);
            yield* Scope.close(waitScope, Exit.void);

            yield* receiveThrough(codexPage, c.seq);
            yield* (yield* Thread).postReply(
              codexPage,
              { parent: c.id, responds: c.id },
              { text: "so it does" },
            );
            yield* (yield* Claims).remove(codexPage);
            assert.isNull(yield* codexStop());
          }).pipe(Effect.provide(codex));
        }),
      { CLAUDE_CODE_SESSION_ID: "s7" },
    ),
  );

  it.live(
    "an unwatched user move messages its Claude Code Unix socket once per turn",
    () =>
      withJourney("leaf-cc-wake-", ({ root, dirs, env, p, fs }) =>
        Effect.gen(function* () {
          const sockDir = yield* fs.makeTempDirectoryScoped({ prefix: "lf-sk-" });
          const sessionsDir = p.join(dirs.claude, "sessions");
          yield* fs.makeDirectory(sessionsDir, { recursive: true });

          const received = {
            s1: yield* Queue.unbounded<
              ReadonlyArray<Readonly<Record<string, unknown>>>
            >(),
            s2: yield* Queue.unbounded<
              ReadonlyArray<Readonly<Record<string, unknown>>>
            >(),
          };
          const sockPaths = {
            s1: p.join(sockDir, `${process.pid}.sock`),
            s2: p.join(sockDir, "4102.sock"),
          };
          const listeners: Record<
            "s1" | "s2",
            {
              open: number;
              barrier: { readonly id: string; readonly done: () => void } | null;
              seen: boolean;
            }
          > = {
            s1: { open: 0, barrier: null, seen: false },
            s2: { open: 0, barrier: null, seen: false },
          };
          for (const [pid, sid] of [
            [process.pid, "s1"],
            [4102, "s2"],
          ] as const) {
            const sockPath = sockPaths[sid];
            yield* Effect.acquireRelease(
              Effect.sync(() =>
                Bun.listen<{ buf: string }>({
                  unix: sockPath,
                  socket: {
                    open(s) {
                      s.data = { buf: "" };
                      listeners[sid].open += 1;
                    },
                    data(s, chunk) {
                      s.data.buf += new TextDecoder().decode(chunk);
                    },
                    close(s) {
                      const frames = s.data.buf
                        .split("\n")
                        .filter(Boolean)
                        .map((l) => JSON.parse(l) as Readonly<Record<string, unknown>>);
                      const st = listeners[sid];
                      if (
                        st.barrier !== null &&
                        frames.length === 1 &&
                        frames[0]?.["type"] === "barrier" &&
                        frames[0]?.["id"] === st.barrier.id
                      ) {
                        st.seen = true;
                      } else if (frames.length > 0) {
                        Queue.offerUnsafe(received[sid], frames);
                      }
                      st.open -= 1;
                      if (st.seen && st.open === 0 && st.barrier !== null) {
                        const { done } = st.barrier;
                        st.barrier = null;
                        st.seen = false;
                        done();
                      }
                    },
                  },
                }),
              ),
              (srv) => Effect.sync(() => srv.stop(true)),
            );
            yield* writeJson(p.join(sessionsDir, `${pid}.json`), {
              pid,
              sessionId: sid,
              messagingSocketPath: sockPath,
              name: sid,
            });
            yield* writeJson(p.join(sessionsDir, `${pid}.k${pid}.key`), {
              peerToken: `token-${sid}`,
            });
          }

          const page = yield* createJourneyPage(p.join(root, "page"));
          yield* Effect.gen(function* () {
            const sessions = yield* Sessions;
            const home = yield* StateHome;
            const leases = yield* Leases;
            yield* sessions.recordHookSeen("s1");
            const server = yield* startManagedPageServer(page, {
              host: "127.0.0.1",
              bind: "127.0.0.1",
              port: 0,
              lifetime: "session",
            });
            const eventUrl = new URL(server.url);
            eventUrl.pathname = "/api/event";
            const react = (text: string) =>
              Effect.promise(async () => {
                const res = await fetch(eventUrl.toString(), {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ kind: "comment", revision: 1, text }),
                });
                assert.strictEqual(res.status, 200, await res.clone().text());
              });
            let barrierSeq = 0;
            // `POST /api/event` awaits `sendUnixSocket` before returning 200, so any wake
            // already entered the Unix socket's FIFO accept queue. A follow-up barrier
            // connection that waits until it and all earlier connections close drains any
            // in-flight frame before polling.
            const flushSocket = (sid: "s1" | "s2") =>
              Effect.gen(function* () {
                const id = String(++barrierSeq);
                let done!: () => void;
                const drained = new Promise<void>((resolve) => {
                  done = resolve;
                });
                listeners[sid].barrier = { id, done };
                listeners[sid].seen = false;
                assert.isTrue(
                  yield* sendUnixSocket(
                    sockPaths[sid],
                    `${JSON.stringify({ type: "barrier", id })}\n`,
                    20_000,
                  ),
                );
                yield* Effect.promise(() => drained).pipe(
                  Effect.timeoutOrElse({
                    duration: "20 seconds",
                    orElse: () => Effect.die(`timed out flushing socket ${sid}`),
                  }),
                );
              });
            const drain = (sid: "s1" | "s2", expectSome: boolean) =>
              expectSome
                ? Queue.take(received[sid]).pipe(
                    Effect.timeoutOrElse({
                      duration: "20 seconds",
                      orElse: () => Effect.die(`expected socket message on ${sid}`),
                    }),
                  )
                : flushSocket(sid).pipe(
                    Effect.andThen(Queue.poll(received[sid])),
                    Effect.map((opt) => (Option.isSome(opt) ? opt.value : null)),
                  );

            const closed = DateTime.makeUnsafe("2026-09-17T09:00:00+00:00");
            yield* seedClaim(page);
            yield* react("while the turn runs");
            assert.isNull(yield* drain("s1", false));

            yield* seedClaim(page, { turnClosed: closed });
            const ls = yield* Scope.make();
            yield* leases
              .takeLease(home.sessionLeasePath("s1", "wait"))
              .pipe(Scope.provide(ls));
            yield* react("while a wait holds the lease");
            yield* Scope.close(ls, Exit.void);
            assert.isNull(yield* drain("s1", false));

            yield* seedClaim(page, { harness: "codex", turnClosed: closed });
            yield* react("to a Codex task");
            assert.isNull(yield* drain("s1", false));

            yield* seedClaim(page, { harness: "claude-code", turnClosed: closed });
            yield* react("after the watcher died");
            const [auth, user] = (yield* drain("s1", true))!;
            assert.deepStrictEqual(auth, { type: "auth", token: "token-s1" });
            assert.deepStrictEqual(user, {
              type: "user",
              session_id: "s1",
              message: {
                role: "user",
                content:
                  `leaf wake: ${page} has new input, which arrives with this message. ` +
                  "The user wrote “while the turn runs”; the user wrote “while a wait holds the lease”; " +
                  "the user wrote “to a Codex task”; the user wrote “after the watcher died”",
              },
            });
            assert.isNull(yield* drain("s2", false));

            yield* react("in the same closed turn");
            assert.isNull(yield* drain("s1", false));

            yield* seedClaim(page, { turn: "turn-2", turnClosed: closed });
            yield* react("in the next closed turn");
            assert.isNotNull(yield* drain("s1", true));

            // Leaf reads the registry once a second, so wait until it has each change.
            const harnesses = yield* Harnesses;
            const registered = harnesses.sessionName(
              { harness: "claude-code", id: "s1", generation: "" },
              null,
            );
            const recPath = p.join(sessionsDir, `${process.pid}.json`);
            const saved = JSON.parse(yield* fs.readFileString(recPath)) as object;
            yield* fs.remove(recPath);
            yield* waitUntil(
              "s1 to leave",
              Effect.map(registered, (n) => n === null),
            );
            yield* seedClaim(page, { turn: "turn-3", turnClosed: closed });
            yield* react("once the claimant's session has left the registry");
            assert.isNull(yield* drain("s1", false));
            assert.isNull(yield* drain("s2", false));

            yield* writeJson(recPath, saved);
            yield* waitUntil("s1 to return", registered);
            yield* react("once it is back");
            assert.isNotNull(yield* drain("s1", true));

            const opened = DateTime.subtractDuration(
              yield* DateTime.now,
              Duration.minutes(20),
            );
            yield* seedClaim(page, { turn: "turn-4", turnOpened: opened });
            yield* declareHandover(page, DateTime.formatIso(opened));

            for (const [status, doPrompt, messaged] of [
              ["busy", false, false],
              ["idle", false, true],
              [null, false, false],
              ["shell", false, true],
              ["busy", true, false],
              ["idle", false, true],
            ] as const) {
              if (doPrompt) {
                yield* sessions.promptTurn("s1");
              }
              if (status !== null) {
                const at = yield* DateTime.now;
                yield* writeJson(recPath, {
                  ...saved,
                  status,
                  statusUpdatedAt: DateTime.toEpochMillis(at),
                });
                yield* waitUntil(
                  `s1's record to read ${status}`,
                  harnesses
                    .liveTurn({ name: "claude-code", session: "s1", agent: "Claude" })
                    .pipe(Effect.map((turn) => turn?.since === DateTime.formatIso(at))),
                );
              }
              yield* react(`while the session's record reads ${String(status)}`);
              assert.strictEqual(
                (yield* drain("s1", messaged)) !== null,
                messaged,
                String(status),
              );
            }
          }).pipe(Effect.provide(makeRealServingLayer(env), { local: true }));
        }),
      ),
  );

  it.live(
    "leaf wait revives a dead server, keeps persistent lifetime, and handles takeover & bare-shell supersession",
    () =>
      withJourney("leaf-wait-revive-takeover-", ({ root, env, p }) =>
        Effect.gen(function* () {
          const svcs = yield* PageServices;

          // 1. Real `bin/leaf wait` revives dead session server & queues tellAgent note.
          const p1 = yield* createJourneyPage(p.join(root, "session-revive"));
          yield* stopOnScopeExit(p1);
          yield* (yield* Sessions).recordHookSeen("s1");
          yield* writeServiceRecord(p1, {
            port: yield* freeLoopbackPort,
            lifetime: "session",
          });
          yield* seedClaim(p1);
          const post1 = yield* waitUntil("revived server", svcs.runningServer(p1)).pipe(
            Effect.andThen(appendComment(p1, "back up")),
            Effect.forkScoped,
          );
          const waited = yield* leafOk(["wait", p1], env);
          yield* Fiber.join(post1);
          const infoUrl = (yield* runningServerUrl(p1))!;
          const stateUrl = new URL(infoUrl);
          stateUrl.pathname = "/api/state";
          assert.strictEqual(
            (yield* Effect.promise(() => fetch(stateUrl.toString()))).status,
            200,
          );
          const deliv = JSON.parse(waited.stdout) as Record<string, unknown>;
          assert.isFalse("findings" in deliv);
          assert.deepStrictEqual(yield* queuedAgentLines("s1"), [
            `Leaf's note on \`leaf wait\` (${String(deliv["id"])}): ${p1}: server had died; restarted at ${infoUrl}`,
          ]);
          assert.strictEqual((yield* svcs.readService(p1))?.lifetime, "session");

          // 2. Reviving a persistent page keeps `lifetime: "persistent"`.
          const p2 = yield* createJourneyPage(p.join(root, "persistent-revive"));
          yield* stopOnScopeExit(p2);
          yield* seedClaim(p2);
          yield* writeServiceRecord(p2, {
            port: yield* freeLoopbackPort,
            lifetime: "persistent",
          });
          const post2 = yield* waitUntil(
            "persistent revived",
            svcs.runningServer(p2),
          ).pipe(Effect.andThen(appendComment(p2, "persistent")), Effect.forkScoped);
          assert.strictEqual((yield* waitEmitted(p2)).exitCode, 0);
          yield* Fiber.join(post2);
          assert.strictEqual((yield* (yield* Claims).read(p2))?.claim.id, "s1");
          assert.strictEqual((yield* svcs.readService(p2))?.lifetime, "persistent");

          // 3. Newest watch takes the session lease over from leaf wait and earlier watch.
          const sub3 = p.join(root, "takeover");
          const { env: env3 } = yield* makeJourneyEnv(sub3);
          const p3 = yield* createJourneyPage(p.join(sub3, "page"));
          yield* Effect.gen(function* () {
            const lock = yield* FileLock;
            const hooks = yield* Hooks;
            yield* (yield* Sessions).recordHookSeen("s1");
            yield* seedClaim(p3);
            yield* holdServingLock(p3, 1);
            yield* handoffPage(p3);
            const leasePath = (yield* StateHome).sessionLeasePath("s1", "wait");
            const stop = { hook_event_name: "Stop", session_id: "s1" };

            const waitF = yield* waitEmitted().pipe(Effect.forkScoped);
            yield* waitUntil("wait lease", lock.probeHeld(leasePath));
            const olderF = yield* hooks
              .cmdWatch("claude-code", stop)
              .pipe(Effect.forkScoped);
            const waitRes = yield* Fiber.join(waitF);
            assert.strictEqual(waitRes.exitCode, 2);
            assert.isTrue(waitRes.findings.some((f) => f.text.includes("took over")));
            assert.isTrue(yield* lock.probeHeld(leasePath));

            const newerF = yield* hooks
              .cmdWatch("claude-code", stop)
              .pipe(Effect.forkScoped);
            assert.isNull(yield* Fiber.join(olderF));
            assert.isTrue(yield* lock.probeHeld(leasePath));
            yield* appendComment(p3, "after");
            assert.isTrue(
              (yield* Fiber.join(newerF))?.startsWith(`${p3} has new input`) ?? false,
            );
            assert.isFalse(yield* lock.probeHeld(leasePath));
          }).pipe(Effect.provide(makeRealLiveLayer(env3), { local: true }));

          // 4. Harness claim supersedes a bare-shell `bin/leaf wait`.
          const sub4 = p.join(root, "bare-supersede");
          const { env: bareEnv } = yield* makeJourneyEnv(sub4, SCRUBBED_ENV);
          const hEnv = claudeEnv(bareEnv, "harness-owner");
          const ctx4 = yield* buildLiveContext(hEnv);
          const p4 = yield* createJourneyPage(p.join(sub4, "page"));
          const leafBin = yield* launcher();
          yield* Effect.gen(function* () {
            yield* handoffPage(p4);
            yield* holdServingLock(p4, 1);
          }).pipe(Effect.provide(ctx4));

          const bare = yield* spawnInteractive(leafBin, ["wait", p4], { env: bareEnv });
          const waiterLock = p.join(p4, WAITER_LOCK);
          yield* waitUntil(
            "bare lease",
            FileLock.use((l) => l.probeHeld(waiterLock)).pipe(Effect.provide(ctx4)),
          );
          yield* Sessions.use((s) => s.recordHookSeen("harness-owner")).pipe(
            Effect.provide(ctx4),
          );
          yield* leafOk(["page", "claim", p4], hEnv);
          const hWait = yield* spawnInteractive(leafBin, ["wait", p4], { env: hEnv });
          yield* waitUntil(
            "harness wait lease",
            Effect.gen(function* () {
              const c = yield* (yield* Claims).read(p4);
              const lp = (yield* StateHome).sessionLeasePath("harness-owner", "wait");
              return (
                c?.claim.id === "harness-owner" &&
                (yield* (yield* FileLock).probeHeld(lp))
              );
            }).pipe(Effect.provide(ctx4)),
          );
          yield* appendComment(p4, "hi", { id: "once" }).pipe(Effect.provide(ctx4));
          const bareDone = yield* bare.finish;
          const hDone = yield* hWait.finish;
          assert.strictEqual(bareDone.exitCode, 2, bareDone.stdout + bareDone.stderr);
          assert.include(
            bareDone.stdout,
            "session harness-owner holds it, and this Leaf acts for no",
          );
          assert.strictEqual(hDone.exitCode, 0, hDone.stderr);
          assert.deepStrictEqual(
            printedDelivery(hDone.stdout).batch.events.map((e) => e["id"]),
            ["once"],
          );
        }),
      ),
  );

  it.live(
    "stale Codex waiters decline revival, superseded batch, and mid-poll delivery",
    () =>
      withJourney("leaf-codex-wait-races-", ({ root, env, p, fs }) =>
        Effect.gen(function* () {
          const codexEnv = (session: string) => ({
            ...env,
            ...SCRUBBED_ENV,
            CODEX_THREAD_ID: session,
          });
          const claimAs = (session: string, page: string) =>
            cmdClaim(page).pipe(
              Effect.provide(makeRealLiveLayer(claudeEnv(env, session)), {
                local: true,
              }),
            );
          const claims = yield* Claims;
          const startRace = Effect.fnUntraced(function* (name: string, down = false) {
            const page = yield* createJourneyPage(p.join(root, name));
            if (down)
              yield* writeServiceRecord(page, { port: yield* freeLoopbackPort });
            else yield* holdServingLock(page);
            yield* seedClaim(page, { id: "leaf-watcher-1", harness: "codex" });
            yield* handoffPage(page);
            const marker = p.join(root, `${name}-selected`);
            const first = yield* spawnBunProbe(
              heldWaitProbeScript({ marker, targetPage: page, explicitPage: page }),
              { env: codexEnv("leaf-watcher-1") },
            );
            yield* waitUntil("held Codex waiter selected page", fs.exists(marker));
            return { page, first };
          });

          const assertLost = (done: {
            readonly exitCode: number;
            readonly stdout: string;
            readonly stderr: string;
          }) => {
            assert.strictEqual(done.exitCode, 2, done.stdout + done.stderr);
            assert.deepStrictEqual(Object.keys(JSON.parse(done.stdout)), ["findings"]);
            assert.include(done.stdout, "no longer owns it");
          };

          // 1. Wait revival cannot revive server after claim transfer.
          {
            const { page, first } = yield* startRace("revival", true);
            yield* claimAs("replacement-1", page);
            yield* first.sendStdin("continue\n");
            const done = yield* first.finish;
            assertLost(done);
            assert.notInclude(done.stdout, "the page closed");
            assert.strictEqual((yield* claims.read(page))?.claim.id, "replacement-1");
            assert.isUndefined(yield* (yield* PageServices).runningServer(page));
          }

          // 2. Superseded Codex waiter cannot deliver the new owner's batch.
          {
            const { page, first } = yield* startRace("superseded");
            yield* seedClaim(page, { id: "leaf-watcher-2", harness: "codex" });
            const second = yield* spawnInteractive(yield* launcher(), ["wait", page], {
              env: codexEnv("leaf-watcher-2"),
            });
            const lease = (yield* StateHome).sessionLeasePath("leaf-watcher-2", "wait");
            yield* waitUntil("second Codex wait", (yield* FileLock).probeHeld(lease));
            yield* first.sendStdin("continue\n");
            assertLost(yield* first.finish);
            assert.isTrue(yield* second.isRunning);

            const c = yield* appendComment(page, "hi");
            const done = yield* second.finish;
            assert.strictEqual(done.exitCode, 0, done.stdout + done.stderr);
            const { payload, batch } = printedDelivery(done.stdout);
            assert.isNotNull(payload.acknowledge);
            assert.deepStrictEqual(
              [batch.page, batch.events[0]!["seq"]],
              [page, c.seq],
            );
          }

          // 3. Claim transfer stops a waiter already inside a poll before printing new input.
          {
            const { page, first } = yield* startRace("mid-poll");
            yield* claimAs("replacement-3", page);
            yield* appendComment(page, "hi");
            yield* first.sendStdin("continue\n");
            assertLost(yield* first.finish);
            assert.strictEqual((yield* claims.read(page))?.claim.id, "replacement-3");
          }
        }),
      ),
  );
});
