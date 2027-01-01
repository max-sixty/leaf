import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  Clock,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  Option,
  Path,
  PubSub,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";
import { cmdInit } from "../pages/vendoring";
import { FileLock } from "../platform/file-lock";
import { Leases, SERVER_LOCK } from "../platform/leases";
import { RefusedError } from "../platform/refusals";
import { withActivatedPage } from "../records/activation";
import { withPageTransaction } from "../records/transaction";
import { openWatchFeed } from "../serving/page-inputs";
import { PageServices } from "../serving/service-record";
import { RevisionCache } from "../source/revisions";
import {
  canonicalPath,
  EVENTS_FILE,
  KERNEL_PROTOCOL,
  OBSERVATIONS_FILE,
} from "../storage/files";
import { StateHome } from "../storage/state-home";
import { Claims } from "./claims";
import { needsTurn, recordTaken, waitingDelivery } from "./codex";
import { runAdapter } from "./codex-adapter";
import { Delivery, inlineContext, inlineDelivery, pointedDeliveryId } from "./delivery";
import { Harnesses } from "./harnesses/index";
import { decodeHookPayloadJson } from "./harnesses/types";
import { HookTransport, stopContinues } from "./hook-transport";
import { Hooks } from "./hooks";
import { readEvents } from "../records/events";
import { appendComment } from "../records/test-helpers";
import { Presence } from "./presence";
import { Reconnect } from "./reconnect";
import { LIFECYCLE_SUFFIX, type SessionLifecycle } from "./schemas";
import { ServerControl } from "./server-control";
import { isSessionLive, isTurnClosed, Sessions, SUCCESSOR_SECONDS } from "./sessions";
import {
  claimPage,
  hookContext,
  makeAgentTestLayer,
  mockSpawnerLayer,
} from "./test-helpers";
import {
  checkServerState,
  laterTurnWakes,
  REVIVAL_CHECK_INTERVAL,
  shouldWake,
  watchBetweenTurns,
  type WatchGateConfig,
} from "./watch";

describe("agents/hooks, hook-transport, watch, reconnect, codex", () => {
  it("evaluates WatchGate (shouldWake, laterTurnWakes) and stopContinues accurately", () => {
    const gate: WatchGateConfig = {
      interrupted: false,
      atPrompt: false,
      followedTurn: "t-1",
      beganEpochSeconds: 1000,
      settledMs: 20_000,
    };
    const openT1: SessionLifecycle = {
      id: "s1",
      generation: "g1",
      revision: 1,
      beganAt: DateTime.makeUnsafe("2026-12-24T12:00:00Z"),
      endedAt: null,
      providerNamedTurns: true,
      owner: { kind: "unowned" },
      turn: {
        kind: "open",
        id: "t-1",
        openedAt: DateTime.makeUnsafe("2026-12-24T12:00:00Z"),
      },
    };

    // Old event while t-1 is still open and within startup grace does not wake.
    assert.strictEqual(
      shouldWake(gate, openT1, [900], {
        nowMs: 10_000,
        nowEpochSeconds: 1001,
        liveTurn: null,
      }),
      false,
    );
    // Arrival at/after beganEpochSeconds wakes immediately.
    assert.strictEqual(
      shouldWake(gate, openT1, [1000], {
        nowMs: 10_000,
        nowEpochSeconds: 1001,
        liveTurn: null,
      }),
      true,
    );
    // Past settledMs grace wakes even for older events.
    assert.strictEqual(
      shouldWake(gate, openT1, [900], {
        nowMs: 25_000,
        nowEpochSeconds: 1020,
        liveTurn: null,
      }),
      true,
    );

    // Later turn t-2 closed: waits for SUCCESSOR_SECONDS before waking.
    const closedT2: SessionLifecycle = {
      ...openT1,
      turn: {
        kind: "closed",
        id: "t-2",
        openedAt: DateTime.makeUnsafe("2026-12-24T12:01:00Z"),
        closedAt: DateTime.makeUnsafe("2026-12-24T12:02:00Z"),
      },
    };
    const closedEpoch = Date.parse("2026-12-24T12:02:00Z") / 1000;
    assert.strictEqual(laterTurnWakes(gate, closedT2, closedEpoch + 1, null), false);
    assert.strictEqual(
      laterTurnWakes(gate, closedT2, closedEpoch + SUCCESSOR_SECONDS + 1, null),
      true,
    );

    // Later turn open: wakes only when liveTurn is idle.
    const openT2: SessionLifecycle = {
      ...openT1,
      turn: {
        kind: "open",
        id: "t-2",
        openedAt: DateTime.makeUnsafe("2026-12-24T12:01:00Z"),
      },
    };
    assert.strictEqual(
      laterTurnWakes(gate, openT2, closedEpoch, {
        state: "busy",
        since: "2026-12-24T12:01:05Z",
      }),
      false,
    );
    assert.strictEqual(
      laterTurnWakes(gate, openT2, closedEpoch, {
        state: "idle",
        since: "2026-12-24T12:01:05Z",
      }),
      true,
    );

    // stopContinues: newly owed input always continues, even on repeated Stop.
    assert.strictEqual(
      stopContinues(
        [],
        [
          {
            page: "/tmp/p",
            threads: [],
            handling: {},
            events: [{ id: "e1", answer: { kind: "reply" } }],
          },
        ],
        { repeated: true, reminds: true },
      ),
      true,
    );
    assert.strictEqual(
      stopContinues([], [], { repeated: false, reminds: true }),
      false,
    );
  });

  it.live(
    "dispatches hooks across Claude Code, Codex, Pi, and Antigravity, handles pointer fallback, --watch --rewake, cmdPages, cmdFork, and Codex delivery helpers",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({
          prefix: "leaf-hooks-test-",
        });
        const stateHome = pathService.join(dir, "state");
        const pageDir = yield* canonicalPath(pathService.join(dir, "page"));
        yield* fs.makeDirectory(pageDir, { recursive: true });
        yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
        yield* fs.writeFileString(
          pathService.join(pageDir, "layer.json"),
          JSON.stringify({
            format: `leaf-layer/${KERNEL_PROTOCOL}`,
            packages: ["default"],
          }),
        );
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          "<!doctype html><html><head><title>Hooks</title></head><body><p>Hello</p></body></html>",
        );

        const env = {
          XDG_STATE_HOME: stateHome,
          CLAUDE_CODE_SESSION_ID: "sess-cc",
          CLAUDE_PID: String(process.pid),
          LEAF_DELIVERS: String(process.pid),
        };
        const layer = makeAgentTestLayer(env);

        yield* Effect.gen(function* () {
          const harnesses = yield* Harnesses;
          const claims = yield* Claims;
          const sessions = yield* Sessions;
          const hooks = yield* Hooks;
          const presence = yield* Presence;
          const delivery = yield* Delivery;
          const reconnect = yield* Reconnect;

          // Verify all 4 harness payload normalizations & context shapes.
          const ccNorm = yield* harnesses.normalizeHookPayload("claude-code", {
            session_id: "sess-cc",
            hook_event_name: "UserPromptSubmit",
            prompt_id: "p-1",
          });
          assert.strictEqual(ccNorm["turn_id"], "p-1");

          const agyNorm = yield* harnesses.normalizeHookPayload("antigravity", {
            hookEventName: "PreInvocation",
            conversationId: "traj-1",
            invocationNum: 0,
          });
          assert.strictEqual(agyNorm["hook_event_name"], "UserPromptSubmit");
          assert.strictEqual(agyNorm["session_id"], "traj-1");

          const agyBatchNorm = yield* harnesses.normalizeHookPayload("antigravity", {
            hookEventName: "PreInvocation",
            conversationId: "traj-1",
            invocationNum: 2,
          });
          assert.strictEqual(agyBatchNorm["hook_event_name"], "PostToolBatch");

          const agyInterruptNorm = yield* harnesses.normalizeHookPayload(
            "antigravity",
            {
              hookEventName: "Stop",
              conversationId: "traj-1",
              terminationReason: "USER_CANCELLED",
            },
          );
          assert.strictEqual(agyInterruptNorm["hook_event_name"], "Interrupt");

          const piCtx = harnesses.formatHookContext("pi", "Stop", "Carry on");
          assert.strictEqual(
            (piCtx["hookSpecificOutput"] as Record<string, unknown>)[
              "additionalContext"
            ],
            "Carry on",
          );

          const codexStopCtx = harnesses.formatHookContext("codex", "Stop", "Continue");
          assert.strictEqual(codexStopCtx["decision"], "block");
          assert.strictEqual(codexStopCtx["reason"], "Continue");

          const agyStopCtx = harnesses.formatHookContext(
            "antigravity",
            "Stop",
            "Keep going",
          );
          assert.strictEqual(agyStopCtx["decision"], "continue");
          assert.strictEqual(agyStopCtx["reason"], "Keep going");

          const codexCtx = harnesses.formatHookContext(
            "codex",
            "UserPromptSubmit",
            "Hello Codex",
          );
          assert.strictEqual(
            (codexCtx["hookSpecificOutput"] as Record<string, unknown>)[
              "additionalContext"
            ],
            "Hello Codex",
          );

          // Claim page for Claude Code session.
          yield* withActivatedPage(pageDir, () => Effect.void);
          const ccHarness = (yield* harnesses.fromEnv)!;
          const claim = yield* claims.prepare(ccHarness, pageDir, dir);
          yield* claims.publish(pageDir, claim);

          // PreToolUse opens turn on unclaimed session; on claimed session it runs quietly.
          yield* hooks.cmdHook("claude-code", {
            session_id: "sess-unclaimed",
            hook_event_name: "PreToolUse",
            prompt_id: "pre-1",
          });

          // Append user comment & queue an agent line, then fire UserPromptSubmit!
          const userEv = yield* withPageTransaction(pageDir, {}, (txn) =>
            txn
              .appendAdmitted({
                kind: "comment",
                author: "user",
                revision: 1,
                text: "Review hook delivery",
              })
              .pipe(Effect.map((r) => r.record)),
          );
          yield* Sessions.use((s) =>
            s.queueLines("sess-cc", ["Queued notice for next prompt"]),
          );

          const emitted: Array<string> = [];
          yield* hooks.dispatchHook(
            "claude-code",
            {
              session_id: "sess-cc",
              hook_event_name: "UserPromptSubmit",
              prompt_id: "turn-cc-1",
              cwd: dir,
            },
            {
              emitStdout: (line) =>
                Effect.sync(() => {
                  emitted.push(line);
                }),
            },
          );

          assert.strictEqual(emitted.length, 1);
          const ctx = hookContext(emitted[0]!);
          const parsedInline = inlineDelivery(ctx);
          assert.isDefined(parsedInline);
          assert.include(ctx, "Review hook delivery");
          assert.include(ctx, "Queued notice for next prompt");

          // SessionStart compact emits reloadSkill notice mentioning the page.
          const compactOut: Array<string> = [];
          yield* hooks.dispatchHook(
            "claude-code",
            {
              session_id: "sess-cc",
              hook_event_name: "SessionStart",
              source: "compact",
            },
            {
              emitStdout: (line) =>
                Effect.sync(() => {
                  compactOut.push(line);
                }),
            },
          );
          assert.strictEqual(compactOut.length, 1);
          assert.include(compactOut[0]!, pageDir);

          // Stop closes the turn on Claude Code (stopContinues = false).
          yield* hooks.dispatchHook("claude-code", {
            session_id: "sess-cc",
            hook_event_name: "Stop",
            prompt_id: "turn-cc-1",
          });
          const afterStop = yield* sessions.readLifecycle("sess-cc");
          assert.strictEqual(isTurnClosed(afterStop), true);

          // Append a second comment and verify `--watch` emits the wake line on stdout.
          yield* withPageTransaction(pageDir, {}, (txn) =>
            txn.appendAdmitted({
              kind: "comment",
              author: "user",
              revision: 1,
              text: "Wake me up now",
            }),
          );
          const watchStdout: Array<string> = [];
          yield* hooks.dispatchHook(
            "claude-code",
            {
              session_id: "sess-cc",
              hook_event_name: "Stop",
            },
            {
              watch: true,
              maxPasses: 1,
              emitStdout: (line) =>
                Effect.sync(() => {
                  watchStdout.push(line);
                }),
            },
          );
          assert.strictEqual(watchStdout.length, 1);
          assert.include(watchStdout[0]!, "Wake me up now");

          // cmdPages emits a valid JSON listing with `pages`, `do`, and `waiting`.
          const pagesLines: Array<string> = [];
          yield* hooks.cmdPages({ session_id: "sess-cc" }, "claude-code", {
            maxPasses: 1,
            emit: (line) =>
              Effect.sync(() => {
                pagesLines.push(line);
              }),
          });
          assert.strictEqual(pagesLines.length, 1);
          const pageFrame = JSON.parse(pagesLines[0]!) as Record<string, unknown>;
          assert.isArray(pageFrame["pages"]);
          assert.isArray(pageFrame["do"]);
          assert.strictEqual(typeof pageFrame["waiting"], "boolean");

          // cmdFork routes unknown kinds cleanly with a log line and turn_end with check fork.
          const unknownFork = yield* hooks.cmdFork({
            session_id: "sess-cc",
            basis: { kind: "future-kind" },
          });
          assert.isNotNull(unknownFork);
          assert.include(String(unknownFork!["log"]), "future-kind");

          const turnEndFork = yield* hooks.cmdFork({
            session_id: "sess-cc",
            turn_end: true,
          });
          assert.isNotNull(turnEndFork);
          assert.isArray(turnEndFork!["do"]);

          // Reconnect toServe returns [] when no service.json exists (never served).
          assert.deepStrictEqual(yield* reconnect.toServe(ccHarness), []);

          // Codex delivery helpers: waitingDelivery, recordTaken, needsTurn.
          const codexLifecycle = yield* sessions.ensure("codex-thread-1", {
            kind: "pid",
            pid: process.pid,
          });
          yield* claims.publish(pageDir, {
            page: pageDir,
            ts: yield* DateTime.now,
            id: "codex-thread-1",
            generation: codexLifecycle.generation,
            acquisition: "acq-codex-1",
            harness: "codex",
            agent: "Codex",
            cwd: dir,
          });

          const waiting = yield* waitingDelivery("codex-thread-1");
          assert.isNotNull(waiting);

          const takenPages = yield* recordTaken(waiting!, "codex-thread-1", null);
          assert.deepStrictEqual(takenPages, [pageDir]);

          // After queued pickup, needsTurn is false for the same events.
          const eventsNow = yield* readEvents(pageDir);
          const readingNow = yield* presence.readWork(pageDir, eventsNow);
          const batchNow = yield* withPageTransaction(pageDir, {}, (txn) =>
            delivery.deliverable(txn, { reading: readingNow }),
          );
          assert.strictEqual(
            needsTurn(eventsNow, batchNow, readingNow.work, "codex-thread-1"),
            false,
          );

          // Oversized delivery triggers pointer fallback on Codex (10 KB cap)!
          yield* withPageTransaction(pageDir, {}, (txn) =>
            txn.appendAdmitted({
              kind: "comment",
              author: "user",
              revision: 1,
              text: "X".repeat(12_000),
            }),
          );
          const codexOut: Array<string> = [];
          yield* hooks.dispatchHook(
            "codex",
            {
              session_id: "codex-thread-1",
              hook_event_name: "UserPromptSubmit",
              turn_id: "codex-t-1",
              cwd: dir,
            },
            {
              emitStdout: (line) =>
                Effect.sync(() => {
                  codexOut.push(line);
                }),
            },
          );
          assert.strictEqual(codexOut.length, 1);
          const codexCtxText = hookContext(codexOut[0]!);
          assert.isDefined(pointedDeliveryId(codexCtxText));
          assert.include(codexCtxText, "leaf delivery read");
          assert.isDefined(userEv.id);
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "reports corrupt layer.json, bounds missing-dir watch polling, holds fork-lane for Pi, supersedes Codex adapters, and exits cleanly on EPIPE",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({
          prefix: "leaf-holds-jkl-",
        });
        const stateHome = pathService.join(dir, "state");
        const pageDir = yield* canonicalPath(pathService.join(dir, "page"));
        yield* fs.makeDirectory(pageDir, { recursive: true });
        yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
        yield* fs.writeFileString(
          pathService.join(pageDir, "layer.json"),
          "{corrupt json",
        );
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          "<!doctype html><html><head><title>Corrupt</title></head><body><p>Hi</p></body></html>",
        );

        const layer = makeAgentTestLayer({
          XDG_STATE_HOME: stateHome,
          CLAUDE_CODE_SESSION_ID: "sess-jkl",
          CLAUDE_PID: String(process.pid),
        });

        yield* Effect.gen(function* () {
          const claims = yield* Claims;
          const sessions = yield* Sessions;
          const hookTransport = yield* HookTransport;
          const hooks = yield* Hooks;
          const leases = yield* Leases;
          const home = yield* StateHome;

          const lc = yield* sessions.ensure("sess-jkl", {
            kind: "pid",
            pid: process.pid,
          });
          yield* claims.publish(pageDir, {
            page: pageDir,
            ts: yield* DateTime.now,
            id: "sess-jkl",
            generation: lc.generation,
            acquisition: "acq-jkl",
            harness: "claude-code",
            agent: "Claude",
            cwd: dir,
          });

          // Corrupt layer.json is reported in `unreadable`, not treated as writable or dropped.
          const [plans, unreadable] = yield* hookTransport.readPlans("sess-jkl");
          assert.strictEqual(plans.length, 0);
          assert.strictEqual(unreadable.length, 1);
          assert.include(unreadable[0]!, pageDir);

          // Failed directory watches fall back to bounded poll interval (never 0ms busy-spin!).
          const t0 = yield* Clock.currentTimeMillis;
          yield* Effect.scoped(
            Effect.gen(function* () {
              const feed = yield* openWatchFeed({
                extraDirs: [pathService.join(dir, "does-not-exist-anywhere")],
              });
              const woke = yield* feed.awaitChange(Duration.millis(200));
              assert.isFalse(woke);
            }),
          );
          const elapsed = (yield* Clock.currentTimeMillis) - t0;
          assert.isAtLeast(elapsed, 150);

          // #11412: non-Claude (pi) `cmdPages` takes `fork-lane` lease while running, omits Claude `waiting`!
          const piLc = yield* sessions.ensure("sess-pi-lane", {
            kind: "pid",
            pid: process.pid,
          });
          const validPage = yield* canonicalPath(pathService.join(dir, "valid-page"));
          yield* fs.makeDirectory(validPage, { recursive: true });
          yield* fs.writeFileString(pathService.join(validPage, EVENTS_FILE), "");
          yield* fs.writeFileString(
            pathService.join(validPage, "layer.json"),
            JSON.stringify({
              format: `leaf-layer/${KERNEL_PROTOCOL}`,
              packages: ["default"],
            }),
          );
          yield* fs.writeFileString(
            pathService.join(validPage, "index.html"),
            "<!doctype html><html><head><title>Valid</title></head><body><p>OK</p></body></html>",
          );
          yield* claims.publish(validPage, {
            page: validPage,
            ts: yield* DateTime.now,
            id: "sess-pi-lane",
            generation: piLc.generation,
            acquisition: "acq-pi",
            harness: "pi",
            agent: "Pi",
            cwd: dir,
          });
          let leaseLiveDuringPages = false;
          const piFrames: Array<string> = [];
          yield* hooks.cmdPages({ session_id: "sess-pi-lane" }, "pi", {
            maxPasses: 1,
            emit: (line) =>
              Effect.gen(function* () {
                piFrames.push(line);
                leaseLiveDuringPages = yield* leases.leaseSpeaksHere(
                  home.sessionLeasePath("sess-pi-lane", "fork-lane"),
                );
              }),
          });
          assert.strictEqual(piFrames.length, 1);
          assert.isTrue(leaseLiveDuringPages);
          const parsedPi = JSON.parse(piFrames[0]!) as Record<string, unknown>;
          assert.isUndefined(parsedPi["waiting"]);

          // Codex adapter checks `stillNamed` and exits cleanly when superseded.
          const fakeCodex = pathService.join(dir, "fake-codex");
          yield* fs.writeFileString(fakeCodex, "#!/bin/sh\nexit 0\n");
          yield* fs.chmod(fakeCodex, 0o755);
          const cxLc = yield* sessions.ensure("cx-supersede", {
            kind: "pid",
            pid: process.pid,
          });
          yield* claims.publish(validPage, {
            page: validPage,
            ts: yield* DateTime.now,
            id: "cx-supersede",
            generation: cxLc.generation,
            acquisition: "acq-cx",
            harness: "codex",
            agent: "Codex",
            cwd: dir,
          });
          const adapterFiber = yield* Effect.forkChild(
            runAdapter(
              { name: "codex", session: "cx-supersede", agent: "Codex" },
              fakeCodex,
              {
                onReady: () =>
                  // Supersede the wait lease right after adapter signals ready!
                  Effect.scoped(
                    leases.supersede(home.sessionLeasePath("cx-supersede", "wait")),
                  ).pipe(Effect.ignore),
              },
            ),
          );
          assert.strictEqual(yield* Fiber.join(adapterFiber), 0);

          // An adapter with no held pages releases its wait lease and retires immediately.
          const fileLock = yield* FileLock;
          const waitPath = home.sessionLeasePath("cx-no-page", "wait");
          let heldAtReady = false;
          yield* runAdapter(
            { name: "codex", session: "cx-no-page", agent: "Codex" },
            fakeCodex,
            {
              onReady: () =>
                fileLock.probeHeld(waitPath).pipe(
                  Effect.map((held) => {
                    heldAtReady = held;
                  }),
                ),
            },
          );
          assert.isTrue(heldAtReady);
          assert.isFalse(yield* fileLock.probeHeld(waitPath));

          // `cmdPages` follower cache tracks `events.jsonl` so a newly
          // appended user comment (with index.html/layer.json untouched) triggers a line fork.
          const cachePage = yield* canonicalPath(pathService.join(dir, "cache-page"));
          yield* fs.makeDirectory(cachePage, { recursive: true });
          yield* fs.writeFileString(pathService.join(cachePage, EVENTS_FILE), "");
          yield* fs.writeFileString(
            pathService.join(cachePage, "layer.json"),
            JSON.stringify({
              format: `leaf-layer/${KERNEL_PROTOCOL}`,
              packages: ["default"],
            }),
          );
          yield* fs.writeFileString(
            pathService.join(cachePage, "index.html"),
            "<!doctype html><html><head><title>Cache</title></head><body><p>Ready</p></body></html>",
          );
          yield* withActivatedPage(cachePage, () => Effect.void);

          const cacheLc = yield* sessions.ensure("sess-cc-cache", {
            kind: "pid",
            pid: process.pid,
          });
          yield* claims.publish(cachePage, {
            page: cachePage,
            ts: yield* DateTime.now,
            id: "sess-cc-cache",
            generation: cacheLc.generation,
            acquisition: "acq-cache",
            harness: "claude-code",
            agent: "Claude",
            cwd: dir,
          });
          const cacheCtx = yield* Effect.context<
            FileSystem.FileSystem | Path.Path | FileLock | RevisionCache
          >();
          const cacheFrames: Array<Record<string, unknown>> = [];
          const gotReport =
            yield* Deferred.make<ReadonlyArray<Record<string, unknown>>>();
          let commented = false;
          const pagesFiber = yield* Effect.forkChild(
            hooks.cmdPages({ session_id: "sess-cc-cache" }, "claude-code", {
              emit: (line) =>
                Effect.gen(function* () {
                  const parsed = JSON.parse(line) as Record<string, unknown>;
                  cacheFrames.push(parsed);
                  const doList = parsed["do"] as ReadonlyArray<Record<string, unknown>>;
                  if (!commented) {
                    commented = true;
                    yield* Effect.forkChild(
                      withPageTransaction(cachePage, {}, (txn) =>
                        txn.appendAdmitted({
                          kind: "comment",
                          author: "user",
                          revision: 1,
                          text: "New comment after initial follower snapshot",
                        }),
                      ).pipe(Effect.provideContext(cacheCtx), Effect.ignore),
                    );
                  } else if (doList.length > 0) {
                    yield* Deferred.succeed(gotReport, doList);
                  }
                }),
            }),
          );
          const secondDo = yield* Deferred.await(gotReport).pipe(
            Effect.ensuring(Fiber.interrupt(pagesFiber)),
          );
          assert.isAtLeast(cacheFrames.length, 2);
          assert.deepStrictEqual(cacheFrames[0]!["do"], []);
          assert.strictEqual(secondDo.length, 1);
          assert.strictEqual(secondDo[0]!["do"], "report");
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.effect.each(["pages follower", "watch between turns"])(
    "looks again when its own session's records change, and not for another session's: %s",
    (name) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({
          prefix: "leaf-heard-",
        });

        yield* Effect.gen(function* () {
          const sessions = yield* Sessions;
          const claims = yield* Claims;
          const hooks = yield* Hooks;
          const lifecycle = yield* sessions.ensure("sess-own", {
            kind: "antigravity",
            pid: process.pid,
          });
          const pageDir = pathService.join(dir, "page");
          yield* cmdInit(pageDir, { selected: [] });
          const page = yield* canonicalPath(pageDir);
          yield* claims.publish(page, {
            page,
            ts: yield* DateTime.now,
            id: "sess-own",
            generation: lifecycle.generation,
            acquisition: "acq-own",
            harness: "antigravity",
            agent: "Antigravity",
            cwd: dir,
          });

          yield* PageServices.use((services) =>
            services.writeService(page, {
              host: "127.0.0.1",
              bind: "127.0.0.1",
              port: 9999,
              enabled: true,
              lifetime: "persistent",
              runtime: {},
              serverId: "srv",
            }),
          );

          // The system's own watch can tell late, or not at all, on a busy machine.
          const home = yield* StateHome;
          const written = yield* PubSub.unbounded<string>();
          const tellsAll = FileSystem.WatchBackend.of({
            register: (watched, _info, options) =>
              Option.some(
                Stream.unwrap(
                  Effect.gen(function* () {
                    const heard = yield* PubSub.subscribe(written);
                    options?.onReady?.();
                    return Stream.fromSubscription(heard).pipe(
                      Stream.filter((file) => pathService.dirname(file) === watched),
                      Stream.map((path) => ({ _tag: "Update" as const, path })),
                    );
                  }),
                ),
              ),
          });
          const tenLooks = yield* Effect.forkChild(
            name === "pages follower"
              ? hooks.cmdPages({ session_id: "sess-own" }, "antigravity", {
                  maxPasses: 10,
                  emit: () => Effect.void,
                })
              : watchBetweenTurns(
                  {
                    name: "antigravity",
                    session: "sess-own",
                    agent: "Antigravity",
                  },
                  { hook_event_name: "Stop" },
                  { maxPasses: 10 },
                ),
          ).pipe(Effect.provideService(FileSystem.WatchBackend, tellsAll));
          // The clock stays short of the look each takes with nothing heard.
          const promptUntilTheyEnd = (sessionId: string, prompts: number) =>
            Effect.gen(function* () {
              for (let prompt = 0; prompt < prompts; prompt += 1) {
                if (tenLooks.pollUnsafe() !== undefined) return;
                yield* sessions.promptTurn(sessionId, `p-${prompt}`);
                yield* PubSub.publish(written, `${home.sessionFiles(sessionId)}.json`);
                yield* TestClock.withLive(Effect.sleep("10 millis"));
                yield* TestClock.adjust("1 millis");
              }
            });
          yield* promptUntilTheyEnd("sess-other", 100);
          assert.isUndefined(tenLooks.pollUnsafe());
          yield* promptUntilTheyEnd("sess-own", 3_000);
          assert.isDefined(tenLooks.pollUnsafe());
        }).pipe(Effect.provide(makeAgentTestLayer({ XDG_STATE_HOME: dir })));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "leaves a turn open when its session's resume hook comes after its prompt",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const stateHome = yield* fs.makeTempDirectoryScoped({
          prefix: "leaf-resume-",
        });

        yield* Effect.gen(function* () {
          const sessions = yield* Sessions;
          const reconnect = yield* Reconnect;
          const harness = {
            name: "claude-code",
            session: "sess-resumed",
            agent: "Claude",
          } as const;
          const prompted = yield* sessions.promptTurn(harness.session, "p-1");
          yield* reconnect.serveResumed(harness);
          assert.strictEqual(prompted?.turn.kind, "open");
          assert.deepStrictEqual(
            yield* sessions.readLifecycle(harness.session),
            prompted,
          );
        }).pipe(
          Effect.provide(
            makeAgentTestLayer({
              XDG_STATE_HOME: stateHome,
              CLAUDE_CODE_SESSION_ID: "sess-resumed",
              CLAUDE_PID: String(process.pid),
              LEAF_DELIVERS: String(process.pid),
            }),
          ),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.effect("starts a dead server again though the clock was set back an hour", () =>
    Effect.gen(function* () {
      const service = {
        host: "127.0.0.1",
        bind: "127.0.0.1",
        port: 8000,
        enabled: true,
        lifetime: "session" as const,
        runtime: {},
        serverId: "server-1",
      };
      let running: typeof service | undefined = service;
      const pageServices = {
        ...(yield* PageServices),
        readService: () => Effect.succeed(service),
        runningServer: () => Effect.sync(() => running),
      };
      const clock = yield* Clock.clockWith(Effect.succeed);
      let wallMs = Date.UTC(2026, 6, 1);
      let upMs = 1_000;
      const servers = new Map();
      const look = checkServerState("/page", servers, pageServices).pipe(
        Effect.provideService(Clock.Clock, {
          ...clock,
          currentTimeMillisUnsafe: () => wallMs,
          currentTimeMillis: Effect.sync(() => wallMs),
          monotonicTimeNanosUnsafe: () => BigInt(upMs) * 1_000_000n,
          monotonicTimeNanos: Effect.sync(() => BigInt(upMs) * 1_000_000n),
        }),
      );
      assert.isFalse((yield* look).revive);

      running = undefined;
      wallMs -= 3_600_000;
      upMs += 6_000;
      assert.isTrue((yield* look).revive);
    }).pipe(Effect.scoped, Effect.provide(makeAgentTestLayer({}))),
  );

  it.live("hands Codex a comment as the page moves, not at its next look", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({
        prefix: "leaf-codex-idle-",
      });
      const page = yield* canonicalPath(pathService.join(dir, "page"));
      yield* fs.makeDirectory(page);
      yield* fs.writeFileString(pathService.join(page, EVENTS_FILE), "");
      yield* fs.writeFileString(
        pathService.join(page, "layer.json"),
        JSON.stringify({
          format: `leaf-layer/${KERNEL_PROTOCOL}`,
          packages: ["default"],
        }),
      );
      yield* fs.writeFileString(
        pathService.join(page, "index.html"),
        "<!doctype html><html><head><title>Feeder</title></head><body><p>Thistle</p></body></html>",
      );
      const queuedThread = yield* Deferred.make<string>();
      const spawner = mockSpawnerLayer((cmd, args) => {
        if (cmd === "codex" && args[0] === "queue" && args[1] === "--help") {
          return { exitCode: 0 };
        }
        if (
          cmd === "codex" &&
          args[0] === "queue" &&
          args[1] === "--thread" &&
          args[2] !== undefined
        ) {
          return Deferred.succeed(queuedThread, args[2]).pipe(
            Effect.as({ exitCode: 0 }),
          );
        }
        return { exitCode: 1 };
      });

      yield* Effect.gen(function* () {
        yield* withActivatedPage(page, () => Effect.void);
        const session = yield* Sessions.use((sessions) =>
          sessions.ensure("cx-idle", { kind: "pid", pid: process.pid }),
        );
        const claims = yield* Claims;
        yield* claims.publish(page, {
          page,
          ts: yield* DateTime.now,
          id: "cx-idle",
          generation: session.generation,
          acquisition: "acq-idle",
          harness: "codex",
          agent: "Codex",
          cwd: dir,
        });
        yield* Sessions.use((sessions) => sessions.closeTurn("cx-idle"));

        // Between turns the adapter waits for its next look, which never comes due here.
        const looked = yield* Deferred.make<void>();
        const clock = yield* Clock.clockWith(Effect.succeed);
        const adapter = yield* runAdapter(
          { name: "codex", session: "cx-idle", agent: "Codex" },
          "codex",
        ).pipe(
          Effect.provideService(Clock.Clock, {
            ...clock,
            currentTimeMillisUnsafe: () => clock.currentTimeMillisUnsafe(),
            currentTimeNanosUnsafe: () => clock.currentTimeNanosUnsafe(),
            monotonicTimeNanosUnsafe: () => clock.monotonicTimeNanosUnsafe(),
            sleep: (duration) =>
              Duration.toSeconds(duration) < 1
                ? clock.sleep(duration)
                : (Duration.equals(duration, REVIVAL_CHECK_INTERVAL)
                    ? Deferred.succeed(looked, undefined)
                    : Effect.void
                  ).pipe(Effect.andThen(Effect.never)),
          }),
          Effect.forkChild,
        );
        yield* Deferred.await(looked);

        yield* withPageTransaction(page, {}, (txn) =>
          txn.appendAdmitted({
            kind: "comment",
            author: "user",
            revision: 1,
            text: "Why thistle?",
          }),
        );
        assert.strictEqual(yield* Deferred.await(queuedThread), "cx-idle");
        yield* Fiber.interrupt(adapter);
      }).pipe(
        Effect.provide(
          makeAgentTestLayer(
            {
              HOME: pathService.join(dir, "home"),
              XDG_STATE_HOME: pathService.join(dir, "state"),
            },
            { spawner },
          ),
        ),
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "gives a resumed session to its new process while another has the old one's id",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const stateHome = yield* fs.makeTempDirectoryScoped({
          prefix: "leaf-resume-",
        });

        yield* Effect.gen(function* () {
          const sessions = yield* Sessions;
          const reconnect = yield* Reconnect;
          const harness = {
            name: "claude-code",
            session: "sess-pid-reused",
            agent: "Claude",
          } as const;
          const left = yield* sessions.ensure(harness.session, {
            kind: "pid",
            pid: process.ppid,
          });

          yield* reconnect.serveResumed(harness);
          const resumed = yield* sessions.readLifecycle(harness.session);
          assert.strictEqual(resumed?.generation, left.generation);
          assert.deepStrictEqual(resumed?.owner, {
            kind: "conversation",
            pid: process.pid,
          });
          assert.isTrue(isTurnClosed(resumed));

          const prompted = yield* sessions.promptTurn(harness.session, "p-1");
          yield* reconnect.serveResumed(harness);
          assert.deepStrictEqual(
            yield* sessions.readLifecycle(harness.session),
            prompted,
          );
        }).pipe(
          Effect.provide(
            makeAgentTestLayer({
              XDG_STATE_HOME: stateHome,
              CLAUDE_CODE_SESSION_ID: "sess-pid-reused",
              CLAUDE_PID: String(process.pid),
              LEAF_DELIVERS: String(process.pid),
            }),
          ),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("leaves open the turn another process is still answering, and says so", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-resume-run-" });
      const registry = pathService.join(dir, "claude", "sessions");
      yield* fs.makeDirectory(registry, { recursive: true });
      const register = (pid: number, status: string, statusUpdatedAt: number) =>
        fs.writeFileString(
          pathService.join(registry, `${pid}.json`),
          JSON.stringify({ sessionId: "s-run", pid, status, statusUpdatedAt }),
        );
      yield* register(process.ppid, "busy", 1);
      yield* register(process.pid, "idle", 2);

      yield* Effect.gen(function* () {
        const sessions = yield* Sessions;
        yield* sessions.ensure("s-run", { kind: "conversation", pid: process.ppid });
        const answering = yield* sessions.promptTurn("s-run", "comment");

        const found = yield* Reconnect.use((r) =>
          r.serveResumed({ name: "claude-code", session: "s-run", agent: "Claude" }),
        );
        assert.deepStrictEqual(
          found.map(({ code }) => code),
          ["answering-elsewhere"],
        );
        const resumed = yield* sessions.readLifecycle("s-run");
        assert.deepStrictEqual(resumed?.owner, {
          kind: "conversation",
          pid: process.pid,
        });
        assert.deepStrictEqual(resumed?.turn, answering?.turn);
      }).pipe(
        Effect.provide(
          makeAgentTestLayer({
            XDG_STATE_HOME: pathService.join(dir, "state"),
            CLAUDE_CONFIG_DIR: pathService.join(dir, "claude"),
            CLAUDE_CODE_SESSION_ID: "s-run",
            CLAUDE_PID: String(process.pid),
          }),
        ),
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "SessionStart resume skips takeover and still revives held pages when owner env is missing",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({
          prefix: "leaf-resume-no-owner-",
        });
        const stateHome = pathService.join(dir, "state");
        const pageDir = pathService.join(dir, "page");
        const harness = {
          name: "claude-code" as const,
          session: "sess-resume-no-owner",
          agent: "Claude",
        };

        const page = yield* Effect.gen(function* () {
          const claims = yield* Claims;
          const pageServices = yield* PageServices;
          yield* cmdInit(pageDir, { selected: [] });
          const canonical = yield* canonicalPath(pageDir);
          yield* pageServices.writeService(canonical, {
            host: "127.0.0.1",
            bind: "127.0.0.1",
            port: 8000,
            enabled: true,
            lifetime: "session",
            runtime: {},
            serverId: "srv-prior",
          });
          yield* claims.publish(
            canonical,
            yield* claims.prepare(harness, canonical, dir),
          );
          return canonical;
        }).pipe(
          Effect.provide(
            makeAgentTestLayer({
              XDG_STATE_HOME: stateHome,
              CLAUDE_CODE_SESSION_ID: harness.session,
              CLAUDE_PID: String(process.ppid),
              LEAF_DELIVERS: String(process.ppid),
            }),
          ),
        );

        const revived: Array<string> = [];
        yield* Effect.gen(function* () {
          const hooks = yield* Hooks;
          const sessions = yield* Sessions;
          yield* hooks.cmdHook("claude-code", {
            hook_event_name: "SessionStart",
            session_id: harness.session,
            source: "resume",
          });
          assert.deepStrictEqual(
            (yield* sessions.readLifecycle(harness.session))?.owner,
            { kind: "conversation", pid: process.ppid },
          );
          assert.deepStrictEqual(revived, [page]);
        }).pipe(
          Effect.provide(
            makeAgentTestLayer(
              {
                XDG_STATE_HOME: stateHome,
                CLAUDE_CODE_SESSION_ID: harness.session,
                CLAUDE_PID: undefined,
                CLAUDE_JOB_DIR: undefined,
                CLAUDE_CODE_HOST_SESSION_ID: undefined,
              },
              {
                serverControl: Layer.succeed(
                  ServerControl,
                  ServerControl.of({
                    revive: (p) =>
                      Effect.sync(() => {
                        revived.push(p);
                        return undefined;
                      }),
                    moveServer: () => Effect.void,
                  }),
                ),
              },
            ),
          ),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "a start in place of another session preserves that one and fails when owner lookup fails",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({
          prefix: "leaf-takemoved-owner-",
        });
        const stateHome = pathService.join(dir, "state");
        const jobDir = pathService.join(dir, "job");
        const pageDir = pathService.join(dir, "page");
        yield* fs.makeDirectory(jobDir, { recursive: true });

        const oldHarness = {
          name: "claude-code" as const,
          session: "sess-old",
          agent: "Claude",
        };
        const newHarness = {
          name: "claude-code" as const,
          session: "sess-new",
          agent: "Claude",
        };

        const page = yield* Effect.gen(function* () {
          const claims = yield* Claims;
          yield* cmdInit(pageDir, { selected: [] });
          const canonical = yield* canonicalPath(pageDir);
          yield* claims.publish(
            canonical,
            yield* claims.prepare(oldHarness, canonical, dir),
          );
          return canonical;
        }).pipe(
          Effect.provide(
            makeAgentTestLayer({
              XDG_STATE_HOME: stateHome,
              CLAUDE_CODE_SESSION_ID: "sess-old",
              CLAUDE_PID: String(process.pid),
              LEAF_DELIVERS: String(process.pid),
            }),
          ),
        );

        // 1. Real Claude Code harness: a missing job state fails `movedFrom`.
        yield* Effect.gen(function* () {
          const claims = yield* Claims;
          const sessions = yield* Sessions;

          const err = yield* (yield* Harnesses).movedFrom(newHarness).pipe(Effect.flip);
          assert.instanceOf(err, RefusedError);
          assert.include(err.reason, "CLAUDE_JOB_DIR names no job record");
          assert.isTrue(isSessionLive(yield* sessions.readLifecycle("sess-old")));
          assert.strictEqual((yield* claims.holder(page))?.claim.id, "sess-old");
          assert.isNull(yield* sessions.readLifecycle("sess-new"));
        }).pipe(
          Effect.provide(
            makeAgentTestLayer({
              XDG_STATE_HOME: stateHome,
              CLAUDE_CODE_SESSION_ID: "sess-new",
              CLAUDE_JOB_DIR: jobDir,
              CLAUDE_PID: String(process.pid),
              LEAF_DELIVERS: String(process.pid),
            }),
          ),
        );

        // 2. Direct reorder check: `owner` fails before `endSession("sess-old")` would run.
        yield* Effect.gen(function* () {
          const claims = yield* Claims;
          const sessions = yield* Sessions;
          const reconnect = yield* Reconnect;

          const err = yield* reconnect
            .serveResumed(newHarness, { replaced: "sess-old", directory: dir })
            .pipe(Effect.flip);
          assert.instanceOf(err, RefusedError);
          assert.include(err.reason, "owner unavailable");
          assert.isTrue(isSessionLive(yield* sessions.readLifecycle("sess-old")));
          assert.strictEqual((yield* claims.holder(page))?.claim.id, "sess-old");
          assert.isNull(yield* sessions.readLifecycle("sess-new"));
        }).pipe(
          Effect.provide(
            makeAgentTestLayer(
              {
                XDG_STATE_HOME: stateHome,
                CLAUDE_CODE_SESSION_ID: "sess-new",
              },
              {
                wrapHarnesses: (real) =>
                  Harnesses.of({
                    ...real,
                    owner: () =>
                      Effect.fail(new RefusedError({ reason: "owner unavailable" })),
                  }),
              },
            ),
          ),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("hands over a comment while something else holds the page's trace", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({
        prefix: "leaf-trace-held-",
      });

      yield* Effect.gen(function* () {
        const harness = (yield* (yield* Harnesses).fromEnv)!;
        const claims = yield* Claims;
        const hooks = yield* Hooks;
        const locks = yield* FileLock;
        const pageDir = pathService.join(dir, "page");
        yield* cmdInit(pageDir, { selected: [] });
        const page = yield* canonicalPath(pageDir);
        yield* claims.publish(page, yield* claims.prepare(harness, page, dir));
        yield* fs.writeFileString(
          pathService.join(page, "index.html"),
          "<!doctype html><html><head><title>Birds</title></head><body><p>Seed</p></body></html>",
        );
        yield* withActivatedPage(page, () => Effect.void);
        yield* withPageTransaction(page, {}, (txn) =>
          txn.appendAdmitted({
            kind: "comment",
            author: "user",
            revision: 1,
            text: "Feed the birds at noon",
          }),
        );

        const said: Array<string> = [];
        yield* locks.withLock(pathService.join(page, OBSERVATIONS_FILE), () =>
          hooks.dispatchHook(
            "claude-code",
            {
              session_id: harness.session,
              hook_event_name: "UserPromptSubmit",
              prompt_id: "p-1",
              cwd: dir,
            },
            {
              emitStdout: (line) =>
                Effect.sync(() => {
                  said.push(line);
                }),
            },
          ),
        );
        assert.include(said.join("\n"), "Feed the birds at noon");
      }).pipe(
        Effect.provide(
          makeAgentTestLayer({
            XDG_STATE_HOME: pathService.join(dir, "state"),
            CLAUDE_CODE_SESSION_ID: "sess-trace-held",
            CLAUDE_PID: String(process.pid),
            LEAF_DELIVERS: String(process.pid),
          }),
        ),
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("keeps the count in a session's name while its page's listing is out", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({
        prefix: "leaf-uncounted-",
      });
      yield* fs.makeDirectory(pathService.join(dir, "sessions"));
      yield* fs.writeFileString(
        pathService.join(dir, "sessions", `${process.pid}.json`),
        JSON.stringify({
          pid: process.pid,
          sessionId: "sess-count",
          name: "🍃1 Work",
        }),
      );

      yield* Effect.gen(function* () {
        const harness = (yield* (yield* Harnesses).fromEnv)!;
        const claims = yield* Claims;
        const hooks = yield* Hooks;
        const pageDir = pathService.join(dir, "page");
        yield* cmdInit(pageDir, { selected: [] });
        const page = yield* canonicalPath(pageDir);
        yield* claims.publish(page, yield* claims.prepare(harness, page, dir));
        yield* (yield* PageServices).writeService(page, {
          host: "127.0.0.1",
          bind: "127.0.0.1",
          port: 1,
          enabled: true,
          lifetime: "session",
          runtime: { path: dir, dirty: false },
          serverId: "srv-count",
        });
        const title = Effect.gen(function* () {
          const lines: Array<string> = [];
          yield* hooks.cmdPages({ session_id: harness.session }, "claude-code", {
            maxPasses: 1,
            emit: (line) => Effect.sync(() => void lines.push(line)),
          });
          return (JSON.parse(lines[0]!) as Record<string, unknown>)["title"];
        });

        const lockPath = pathService.join(page, SERVER_LOCK);
        yield* fs.writeFileString(lockPath, "srv-count");
        const starting = (yield* FileLock).withLock(lockPath, () => title);
        assert.isUndefined(yield* starting);
        // With no server, the page asks nothing.
        assert.strictEqual(yield* title, "Work");
      }).pipe(
        Effect.provide(
          makeAgentTestLayer({
            XDG_STATE_HOME: pathService.join(dir, "state"),
            CLAUDE_CONFIG_DIR: dir,
            CLAUDE_CODE_SESSION_ID: "sess-count",
            CLAUDE_PID: String(process.pid),
          }),
        ),
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.effect(
    "decodes HookPayload via Schema preserving extra harness keys and rejecting bad shapes",
    () =>
      Effect.gen(function* () {
        const decoded = yield* decodeHookPayloadJson(
          JSON.stringify({
            session_id: "s-1",
            hook_event_name: "PreToolUse",
            cwd: null,
            terminationReason: null,
            tool_name: "Bash",
            tool_input: { command: "ls" },
            basis: { kind: "check", extra_basis: 42 },
          }),
        );
        assert.strictEqual(decoded.session_id, "s-1");
        assert.strictEqual(decoded.hook_event_name, "PreToolUse");
        assert.isNull(decoded.cwd);
        assert.isNull(decoded.terminationReason);
        assert.strictEqual(decoded.basis?.kind, "check");
        assert.strictEqual(decoded["tool_name"], "Bash");
        assert.deepStrictEqual(decoded["tool_input"], { command: "ls" });

        for (const bad of [
          "{not json",
          "[]",
          "null",
          '"string"',
          JSON.stringify({ ended_at: "not-a-number" }),
          JSON.stringify({ basis: "not-an-object" }),
        ]) {
          const failure = yield* decodeHookPayloadJson(bad).pipe(Effect.flip);
          assert.strictEqual(failure._tag, "RefusedError");
          assert.include(
            failure.reason,
            "hook expects the harness's JSON payload on stdin",
          );
        }
      }),
  );

  it.live(
    "carries on past unreadable lifecycles/claims while skipping unreadable page folders and closing Stop turns on unreadable page logs",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({
          prefix: "leaf-hook-faults-",
        });
        const pageDir = pathService.join(dir, "page");

        const layer = makeAgentTestLayer({
          XDG_STATE_HOME: pathService.join(dir, "state"),
          CLAUDE_CODE_SESSION_ID: "sess-hook-faults",
          CLAUDE_PID: String(process.pid),
          LEAF_DELIVERS: String(process.pid),
        });

        yield* Effect.gen(function* () {
          const hooks = yield* Hooks;
          const home = yield* StateHome;
          const claims = yield* Claims;
          const harnesses = yield* Harnesses;
          const sessions = yield* Sessions;

          // 1. Unreadable or older-shape lifecycle record reads as absent so UserPromptSubmit
          //    starts a fresh generation rather than blocking the session.
          yield* fs.makeDirectory(home.sessionsDir, { recursive: true });
          const corruptLifecyclePath = home.sessionFile(
            "sess-corrupt-lc",
            LIFECYCLE_SUFFIX,
          );
          yield* fs.writeFileString(
            corruptLifecyclePath,
            JSON.stringify({ id: "sess-corrupt-lc", generation: "old" }),
          );
          yield* hooks.dispatchHook("claude-code", {
            session_id: "sess-corrupt-lc",
            hook_event_name: "UserPromptSubmit",
          });
          const refreshed = yield* sessions.readLifecycle("sess-corrupt-lc");
          assert.isNotNull(refreshed);
          assert.notStrictEqual(refreshed!.generation, "old");

          // 1b. Unreadable page claim record reads as absent without blocking UserPromptSubmit.
          const damagedDir = pathService.join(dir, "damaged-claim-page");
          yield* cmdInit(damagedDir, { selected: [] });
          const damagedPage = yield* canonicalPath(damagedDir);
          const damagedHarness = {
            name: "claude-code" as const,
            session: "sess-corrupt-claim",
            agent: "Claude",
          };
          yield* claims.publish(
            damagedPage,
            yield* claims.prepare(damagedHarness, damagedPage, dir),
          );
          const damagedClaimPath = home.claimPath(damagedPage);
          yield* fs.writeFileString(damagedClaimPath, "{corrupt claim");
          yield* hooks.dispatchHook("claude-code", {
            session_id: "sess-corrupt-claim",
            hook_event_name: "UserPromptSubmit",
          });

          // 2. Unreadable page log at Stop still closes the turn despite confirmEntered I/O error,
          //    and an unreadable page folder pauses neither UserPromptSubmit nor cmdPages.
          yield* cmdInit(pageDir, { selected: [] });
          const page = yield* canonicalPath(pageDir);
          yield* fs.writeFileString(
            pathService.join(page, "index.html"),
            "<!doctype html><html><head><title>F</title></head><body><p>Hi</p></body></html>",
          );
          const harness = (yield* harnesses.fromEnv)!;
          yield* claims.publish(page, yield* claims.prepare(harness, page, dir));

          const transcriptPath = pathService.join(dir, "transcript.jsonl");
          yield* fs.writeFileString(
            transcriptPath,
            `${JSON.stringify({
              type: "hook_additional_context",
              attachment: {
                content: [
                  inlineContext({
                    id: "0123456789abcdef",
                    batches: [{ page, events: [{ id: "ev-1", seq: 1 }] }],
                  }),
                ],
              },
            })}\n`,
          );

          yield* hooks.dispatchHook("claude-code", {
            session_id: harness.session,
            hook_event_name: "UserPromptSubmit",
            prompt_id: "p-open",
            cwd: dir,
          });
          const eventsPath = pathService.join(page, EVENTS_FILE);
          yield* Effect.ensuring(
            Effect.gen(function* () {
              yield* fs.chmod(eventsPath, 0o000);
              yield* hooks.dispatchHook("claude-code", {
                session_id: harness.session,
                hook_event_name: "Stop",
                transcript_path: transcriptPath,
              });
              assert.isTrue(
                isTurnClosed(yield* sessions.readLifecycle(harness.session)),
              );
            }),
            fs.chmod(eventsPath, 0o644).pipe(Effect.ignore),
          );

          // 3. Holding an unreadable page folder alongside a readable page still delivers
          //    the readable page's comment on UserPromptSubmit and does not fail cmdPages.
          const goodDir = pathService.join(dir, "good-page");
          yield* cmdInit(goodDir, { selected: [] });
          const goodPage = yield* canonicalPath(goodDir);
          yield* fs.writeFileString(
            pathService.join(goodPage, "index.html"),
            "<!doctype html><html><head><title>Good</title></head><body><p>Ready</p></body></html>",
          );
          yield* claims.publish(
            goodPage,
            yield* claims.prepare(harness, goodPage, dir),
          );
          yield* withActivatedPage(goodPage, () => Effect.void);
          yield* withPageTransaction(goodPage, {}, (txn) =>
            txn.appendAdmitted({
              kind: "comment",
              author: "user",
              revision: 1,
              text: "Still readable",
            }),
          );

          yield* Effect.ensuring(
            Effect.gen(function* () {
              yield* fs.chmod(page, 0o000);
              const said: Array<string> = [];
              yield* hooks.dispatchHook(
                "claude-code",
                {
                  session_id: harness.session,
                  hook_event_name: "UserPromptSubmit",
                  prompt_id: "p-unreadable-dir",
                  cwd: dir,
                },
                {
                  emitStdout: (line) =>
                    Effect.sync(() => {
                      said.push(line);
                    }),
                },
              );
              assert.include(said.join("\n"), "Still readable");
              const lines: Array<string> = [];
              yield* hooks.cmdPages({ session_id: harness.session }, "claude-code", {
                maxPasses: 1,
                emit: (line) =>
                  Effect.sync(() => {
                    lines.push(line);
                  }),
              });
              assert.isAbove(lines.length, 0);
            }),
            fs.chmod(page, 0o700).pipe(Effect.ignore),
          );
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "records nothing when taking Codex input from a page vendored at another protocol",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({
          prefix: "leaf-codex-proto-",
        });

        yield* Effect.gen(function* () {
          const pageDir = pathService.join(dir, "page");
          yield* cmdInit(pageDir, { selected: [] });
          const page = yield* canonicalPath(pageDir);
          yield* fs.writeFileString(
            pathService.join(page, "index.html"),
            "<!doctype html><html><head><title>Proto</title></head><body><p>Why?</p></body></html>",
          );
          yield* withActivatedPage(page, () => Effect.void);
          yield* claimPage(page, "codex-proto", "codex", "Codex");
          yield* appendComment(page, "Why?");

          const payload = yield* waitingDelivery("codex-proto");
          assert.isNotNull(payload);
          const before = yield* readEvents(page);

          // Simulate a page re-vendored at another protocol before recordTaken runs.
          yield* fs.writeFileString(
            pathService.join(page, "layer.json"),
            JSON.stringify({
              format: `leaf-layer/${KERNEL_PROTOCOL + 1}`,
              packages: [],
            }),
          );
          const taken = yield* recordTaken(payload!, "codex-proto", null);
          assert.deepStrictEqual(taken, []);
          assert.deepStrictEqual(yield* readEvents(page), before);
        }).pipe(
          Effect.provide(
            makeAgentTestLayer({
              HOME: pathService.join(dir, "home"),
              XDG_STATE_HOME: pathService.join(dir, "state"),
            }),
          ),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "survives an unforeseen delivery pass defect and resets the retry ladder after a clean offer",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({
          prefix: "leaf-codex-retry-",
        });
        const codex = pathService.join(dir, "codex");
        yield* fs.writeFileString(codex, "#!/bin/sh\nexit 0\n", {
          mode: 0o755,
        });

        yield* Effect.gen(function* () {
          const pageDir = pathService.join(dir, "page");
          yield* cmdInit(pageDir, { selected: [] });
          const page = yield* canonicalPath(pageDir);
          yield* fs.writeFileString(
            pathService.join(page, "index.html"),
            "<!doctype html><html><head><title>Retry</title></head><body><p>Go</p></body></html>",
          );
          yield* withActivatedPage(page, () => Effect.void);
          const claims = yield* Claims;
          yield* claimPage(page, "cx-retry", "codex", "Codex");
          yield* Sessions.use((s) => s.closeTurn("cx-retry"));
          yield* appendComment(page, "Retry me");

          const retrySleeps: Array<number> = [];
          let passCount = 0;
          let expectingRetry = false;
          const clock = yield* Clock.clockWith(Effect.succeed);
          const wrappedClaims = Claims.of({
            ...claims,
            held: (sessionId) =>
              Effect.suspend(() => {
                passCount += 1;
                if (passCount === 1) {
                  expectingRetry = true;
                  return Effect.die(new Error("unforeseen delivery defect"));
                }
                if (passCount === 2 || passCount === 3) {
                  return claims.held(sessionId);
                }
                if (passCount === 4) {
                  expectingRetry = true;
                  return Effect.die(new Error("second failure after clean offer"));
                }
                return Effect.succeed([]);
              }),
          });

          const exitCode = yield* runAdapter(
            { name: "codex", session: "cx-retry", agent: "Codex" },
            codex,
          ).pipe(
            Effect.provideService(Claims, wrappedClaims),
            Effect.provideService(Clock.Clock, {
              ...clock,
              currentTimeMillisUnsafe: () => clock.currentTimeMillisUnsafe(),
              currentTimeNanosUnsafe: () => clock.currentTimeNanosUnsafe(),
              monotonicTimeNanosUnsafe: () => clock.monotonicTimeNanosUnsafe(),
              sleep: (duration) => {
                if (expectingRetry && Duration.toSeconds(duration) >= 1) {
                  expectingRetry = false;
                  retrySleeps.push(Duration.toSeconds(duration));
                  return Effect.void;
                }
                return clock.sleep(duration);
              },
            }),
          );

          assert.strictEqual(exitCode, 0);
          assert.deepStrictEqual(retrySleeps, [1, 1]);
        }).pipe(
          Effect.provide(
            makeAgentTestLayer({
              HOME: pathService.join(dir, "home"),
              XDG_STATE_HOME: pathService.join(dir, "state"),
            }),
          ),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
