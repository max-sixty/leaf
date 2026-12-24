import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  ConfigProvider,
  Effect,
  FileSystem,
  Layer,
  Path,
} from "effect";
import { FileLock } from "../platform/file-lock";
import { Leases } from "../platform/leases";
import { canonicalPath } from "../storage/files";
import { StateHome } from "../storage/state-home";
import {
  ANTIGRAVITY_APP,
  COMPLETION,
  DELIVERY,
  LIFECYCLE_SUFFIX,
  PAGE_CLAIM,
  sameSessionStamp,
  SESSION_LIFECYCLE,
  SESSION_STATE,
  STATE_SUFFIX,
} from "./schemas";
import {
  inputWakes,
  isSessionLive,
  isTurnClosed,
  isTurnOpen,
  parseCodexTranscript,
  pointedPages,
  sessionPhase,
  Sessions,
  unansweredWake,
} from "./sessions";

const makeLayer = (env: Record<string, string | undefined>) => {
  const envLayer = ConfigProvider.layer(ConfigProvider.fromEnvRecord(env));
  const infra = Layer.mergeAll(
    StateHome.layer.pipe(Layer.provide(envLayer)),
    FileLock.layer,
    Leases.layer,
    envLayer,
  );
  return Sessions.layer.pipe(
    Layer.provideMerge(infra),
    Layer.provideMerge(BunServices.layer),
  );
};

describe("agents/sessions", () => {
  it("computes pure phase, wake, pointed-pages, CAS stamp, and Codex transcript parsing", () => {
    assert.isUndefined(sessionPhase(null));
    assert.strictEqual(
      sessionPhase({
        id: "s1",
        generation: "g1",
        revision: 1,
        beganAt: "2026-12-24T00:00:00Z",
        endedAt: null,
        providerNamedTurns: false,
        owner: { kind: "pid", pid: 1 },
        turn: { kind: "unstarted" },
      }),
      "unstarted",
    );
    assert.isTrue(
      sameSessionStamp(
        { generation: "g1", revision: 2 },
        { generation: "g1", revision: 2 },
      ),
    );
    assert.isFalse(
      sameSessionStamp(
        { generation: "g1", revision: 2 },
        { generation: "g1", revision: 3 },
      ),
    );
    assert.isTrue(sameSessionStamp(null, undefined));

    const openedSession = {
      id: "s1",
      generation: "g1",
      revision: 2,
      beganAt: "2026-12-24T00:00:00Z",
      endedAt: null,
      providerNamedTurns: false,
      owner: { kind: "pid" as const, pid: 1 },
      turn: {
        kind: "open" as const,
        id: "t1",
        openedAt: "2026-12-24T00:01:00Z",
      },
    };
    assert.strictEqual(sessionPhase(openedSession), "open");
    assert.isTrue(isTurnOpen(openedSession, "t1"));
    assert.isFalse(isTurnClosed(openedSession));

    const wakeState = {
      lastWake: { at: "2026-12-24T00:02:00Z", ending: "e1" },
      wokenByPage: { "/p": { newest: "ev-5", wakes: 2 } },
      pointed: {
        turn: "t1",
        openedAt: "2026-12-24T00:01:00Z",
        pages: { "/p": 42 },
      },
    };
    assert.strictEqual(
      unansweredWake(openedSession, wakeState, {
        state: "idle",
        since: "2026-12-24T00:03:00Z",
      }),
      "2026-12-24T00:02:00Z",
    );
    assert.isUndefined(
      unansweredWake(openedSession, wakeState, {
        state: "busy",
        since: "2026-12-24T00:03:00Z",
      }),
    );
    assert.strictEqual(inputWakes(wakeState, "/p", "ev-5"), 2);
    assert.strictEqual(inputWakes(wakeState, "/p", "ev-6"), 0);
    assert.deepStrictEqual(
      pointedPages(wakeState, "t1", "2026-12-24T00:01:00Z"),
      { "/p": 42 },
    );
    assert.deepStrictEqual(pointedPages(wakeState, "t1", "2026-12-24T00:09:00Z"), {});

    const parsed = parseCodexTranscript(
      [
        JSON.stringify({ type: "session_meta", payload: { id: "cx-1" } }),
        JSON.stringify({
          type: "event_msg",
          timestamp: "2026-12-24T00:01:00Z",
          payload: { type: "task_started", turn_id: "turn-1" },
        }),
        JSON.stringify({
          type: "event_msg",
          timestamp: "2026-12-24T00:02:00Z",
          payload: { type: "task_complete", turn_id: "turn-1" },
        }),
        '{"type":"event_msg","partial',
      ].join("\n"),
    );
    assert.isDefined(parsed);
    assert.strictEqual(parsed!.sessionId, "cx-1");
    assert.strictEqual(parsed!.turn, "turn-1");
    assert.strictEqual(parsed!.openedAt, "2026-12-24T00:01:00Z");
    assert.strictEqual(parsed!.closedAt, "2026-12-24T00:02:00Z");
    assert.isTrue(parsed!.started.has("turn-1"));
  });

  it.live(
    "drives lifecycle transitions with (generation, revision) CAS, closed-turn immutability, takeUp, carryOn, and stepTurn pointer preservation",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-sess-lc-" });

        yield* Effect.gen(function* () {
          const sessions = yield* Sessions;

          // Prompt before claim starts an unowned generation; ensure adopts it preserving generation!
          const prompted = yield* sessions.promptTurn("s1", "p-1");
          assert.isNotNull(prompted);
          assert.strictEqual(prompted!.owner.kind, "unowned");
          assert.strictEqual(prompted!.providerNamedTurns, true);
          assert.strictEqual(prompted!.turn.kind, "open");
          assert.strictEqual(yield* sessions.actingTurn("s1"), "p-1");

          const adopted = yield* sessions.ensure("s1", {
            kind: "pid",
            pid: process.pid,
          });
          assert.strictEqual(adopted.generation, prompted!.generation);
          assert.strictEqual(adopted.owner.kind, "pid");
          assert.strictEqual(adopted.revision, prompted!.revision + 1);

          // Same owner is a no-op (revision does not bump).
          const same = yield* sessions.ensure("s1", { kind: "pid", pid: process.pid });
          assert.strictEqual(same.revision, adopted.revision);

          // Note pointed pages, then stepTurn: pointed.openedAt tracks renewed turn!
          assert.strictEqual(adopted.turn.kind, "open");
          if (adopted.turn.kind !== "open") assert.fail("expected open turn");
          assert.isTrue(
            yield* sessions.notePointed("s1", adopted.turn.id, adopted.turn.openedAt, {
              "/page-a": 10,
            }),
          );
          const stepped = yield* sessions.stepTurn("s1", adopted);
          assert.isNotNull(stepped);
          assert.strictEqual(stepped!.turn.kind, "open");
          if (stepped!.turn.kind !== "open") assert.fail("expected open turn");
          const afterStepState = yield* sessions.readState("s1");
          assert.deepStrictEqual(
            pointedPages(afterStepState, stepped!.turn.id, stepped!.turn.openedAt),
            { "/page-a": 10 },
          );

          // Stale CAS stamp on closeTurn is rejected.
          assert.isFalse(
            yield* sessions.closeTurn("s1", {
              expected: { generation: stepped!.generation, revision: stepped!.revision - 1 },
            }),
          );
          // Matching CAS stamp closes the turn.
          assert.isTrue(
            yield* sessions.closeTurn("s1", { turnId: "p-1", expected: stepped! }),
          );

          // Closed turn id NEVER reopens, and openTurn refuses provider-named closed turns.
          assert.isNull(
            yield* sessions.advanceTurn("s1", { turnId: "p-1", running: true }),
          );
          assert.isNull(yield* sessions.openTurn("s1"));

          // startTurn adopts a new provider turn when CAS matches, and rejects stale CAS.
          const closedRec = yield* sessions.readLifecycle("s1");
          assert.isNotNull(closedRec);
          assert.isNull(
            yield* sessions.startTurn("s1", "p-2", {
              generation: closedRec!.generation,
              revision: 999,
            }),
          );
          const started = yield* sessions.startTurn("s1", "p-2", closedRec!);
          assert.isNotNull(started);
          assert.isTrue(isTurnOpen(started, "p-2"));

          // Provider prompt-hook race: if turn p-2 already opened in same generation, startTurn accepts it.
          const raced = yield* sessions.startTurn("s1", "p-2", closedRec!);
          assert.isNotNull(raced);
          assert.strictEqual(raced!.revision, started!.revision);

          // endSession with a standing claim preserves lifecycle and clears state.
          const pageDir = yield* canonicalPath(dir);
          const home = yield* StateHome;
          yield* PAGE_CLAIM.write(home.claimPath(pageDir), {
            page: pageDir,
            ts: "2026-12-24T00:00:00Z",
            id: "s1",
            generation: started!.generation,
            acquisition: "acq-1",
            harness: "claude-code",
            agent: "Claude",
            cwd: dir,
          });
          yield* sessions.endSession("s1");
          const ended = yield* sessions.readLifecycle("s1");
          assert.isNotNull(ended);
          assert.strictEqual(sessionPhase(ended), "ended");
          assert.isNull(yield* sessions.readState("s1"));
          assert.isNull(yield* sessions.actingTurn("s1"));

          // takeUp revives the ended generation on CAS match with closed null-id turn.
          const taken = yield* sessions.takeUp(ended!, { kind: "pid", pid: process.pid });
          assert.isNotNull(taken);
          assert.strictEqual(taken!.generation, ended!.generation);
          assert.strictEqual(sessionPhase(taken), "closed");
          assert.isTrue(isSessionLive(taken));
          // Re-running takeUp with stale ended stamp returns null.
          assert.isNull(yield* sessions.takeUp(ended!, { kind: "pid", pid: process.pid }));

          // carryOn starts a new session carrying providerNamedTurns and closed turn.
          const carried = yield* sessions.carryOn(taken!, "s2", {
            kind: "job",
            dir: "/tmp/job",
          });
          assert.isNotNull(carried);
          assert.strictEqual(carried!.providerNamedTurns, true);
          assert.strictEqual(sessionPhase(carried), "closed");
          // carryOn is idempotent when target already exists.
          assert.isNull(
            yield* sessions.carryOn(taken!, "s2", { kind: "job", dir: "/tmp/job" }),
          );
        }).pipe(Effect.provide(makeLayer({ XDG_STATE_HOME: dir })));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "unifies SessionState (0o600) across hooks, status checks, queue, changes, Antigravity endpoint, wakes, endHarnessInstance, and retireDead",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-sess-state-" });

        yield* Effect.gen(function* () {
          const sessions = yield* Sessions;
          const home = yield* StateHome;
          const leases = yield* Leases;

          // Unified SessionState writes mode 0o600.
          const movedFirst = yield* sessions.recordHookSeen("s-job");
          assert.isTrue(movedFirst);
          assert.isFalse(yield* sessions.recordHookSeen("s-job"));
          assert.isTrue(yield* sessions.hooksRan("s-job"));
          assert.isUndefined(yield* sessions.hooksBehind("s-job"));

          assert.isTrue(yield* sessions.statusCheckDue("s-job"));
          assert.isTrue(yield* sessions.takeStatusCheck("s-job"));
          assert.isFalse(yield* sessions.takeStatusCheck("s-job"));

          yield* sessions.queueLines("s-job", ["note 1", "note 2", "note 3"]);
          const takenSubset = yield* sessions.takeQueuedLines("s-job", ["note 2"]);
          assert.deepStrictEqual(takenSubset, ["note 2"]);
          assert.deepStrictEqual((yield* sessions.readState("s-job"))?.queuedLines, [
            "note 1",
            "note 3",
          ]);

          yield* sessions.setChanges("s-job", {
            session: "s-job",
            worktrees: ["/repo/wt"],
            branches: [{ repository: "/repo/.git", branch: "feat" }],
            seen: "/repo/wt",
          });
          assert.strictEqual((yield* sessions.listChanges).length, 1);

          yield* sessions.setAntigravityEndpoint("s-job", {
            address: "127.0.0.1:50000",
            token: "secret-csrf",
            pid: process.pid,
            appData: "/tmp/app",
          });

          yield* sessions.updateWake("s-job", {
            lastWake: { at: "2026-12-24T00:00:00Z", ending: "end-1" },
            countPageWake: { page: "/p1", newest: "e1" },
            nudgeBackoff: {
              page: "/p1",
              backoff: {
                ending: "end-1",
                state: "backoff",
                attempts: 1,
                retryAt: 12345.5,
              },
            },
          });
          yield* sessions.noteDialog("s-job", true);

          const stateFile = SESSION_STATE.file(
            home.sessionFile("s-job", STATE_SUFFIX),
            pathService,
          );
          const st = yield* fs.stat(stateFile);
          assert.strictEqual(st.mode & 0o7777, 0o600);

          // Job owner: endHarnessInstance suspends turn & drops per-instance fields while preserving hookRoot/queuedLines/changes/endpoint!
          yield* sessions.ensure("s-job", { kind: "job", dir: "/tmp/bg-job" });
          yield* sessions.endHarnessInstance("s-job");
          const afterSuspend = yield* sessions.readLifecycle("s-job");
          assert.strictEqual(sessionPhase(afterSuspend), "closed");
          const suspendedState = yield* sessions.readState("s-job");
          assert.isNotNull(suspendedState);
          assert.isUndefined(suspendedState!.hooksRan);
          assert.isUndefined(suspendedState!.dialogSince);
          assert.isUndefined(suspendedState!.lastWake);
          assert.isUndefined(suspendedState!.nudgeBackoff);
          assert.isDefined(suspendedState!.hookRoot);
          assert.deepStrictEqual(suspendedState!.queuedLines, ["note 1", "note 3"]);
          assert.isDefined(suspendedState!.changes);
          assert.isDefined(suspendedState!.antigravityEndpoint);

          // clearWake removes per-page or all wake state cleanly.
          yield* sessions.updateWake("s-job", {
            lastWake: { at: "2026-12-24T00:05:00Z", ending: "end-2" },
            nudgeBackoff: {
              page: "/p1",
              backoff: { ending: "end-2", state: "nudged", attempts: 0, retryAt: null },
            },
          });
          yield* sessions.clearWake("s-job", "/p1");
          assert.isUndefined((yield* sessions.readState("s-job"))?.nudgeBackoff);
          assert.isDefined((yield* sessions.readState("s-job"))?.lastWake);
          yield* sessions.clearWake("s-job");
          assert.isUndefined((yield* sessions.readState("s-job"))?.lastWake);

          // app-server owner: endHarnessInstance is a no-op (host closes its own turns).
          yield* sessions.ensure("s-embed", { kind: "app-server", pid: process.pid });
          yield* sessions.endHarnessInstance("s-embed");
          assert.strictEqual(
            sessionPhase(yield* sessions.readLifecycle("s-embed")),
            "open",
          );

          // pid owner: endHarnessInstance ends session and removes unheld files while preserving a held wait lease!
          yield* sessions.ensure("s-pid", { kind: "pid", pid: process.pid });
          yield* sessions.queueLines("s-pid", ["bye"]);
          const waitPath = home.sessionLeasePath("s-pid", "wait");
          yield* Effect.scoped(
            Effect.gen(function* () {
              yield* leases.takeWaitLease(waitPath);
              yield* sessions.endHarnessInstance("s-pid");
              assert.isNull(yield* sessions.readLifecycle("s-pid"));
              assert.isNull(yield* sessions.readState("s-pid"));
              assert.isTrue(yield* leases.isHeld(waitPath));
            }),
          );

          // retireDead retires dead unclaimed sessions and skips live / unowned / newer-shape sessions.
          yield* sessions.ensure("s-dead", { kind: "pid", pid: 999_999_999 });
          yield* sessions.ensure("s-newer", { kind: "pid", pid: 999_999_998 });
          const newerPath = SESSION_LIFECYCLE.file(
            home.sessionFile("s-newer", LIFECYCLE_SUFFIX),
            pathService,
          ).replace("@1.", "@2.");
          yield* fs.writeFileString(newerPath, '{"format":"leaf-session/2"}\n');

          const retiredCount = yield* sessions.retireDead((rec) =>
            Effect.succeed(rec.id === "s-embed" || rec.id === "s-job"),
          );
          assert.strictEqual(retiredCount, 1);
          assert.isNull(yield* sessions.readLifecycle("s-dead"));
          assert.isNotNull(yield* sessions.readLifecycle("s-newer"));
          assert.isNotNull(yield* sessions.readLifecycle("s-embed"));

          // syncTranscriptTurn adopts Codex rollout turns cleanly.
          const rolloutPath = pathService.join(dir, "rollout-cx-sync.jsonl");
          yield* fs.writeFileString(
            rolloutPath,
            [
              JSON.stringify({ type: "session_meta", payload: { id: "cx-sync" } }),
              JSON.stringify({
                type: "event_msg",
                timestamp: "2026-12-24T01:00:00Z",
                payload: { type: "task_started", turn_id: "t-a" },
              }),
              JSON.stringify({
                type: "event_msg",
                timestamp: "2026-12-24T01:01:00Z",
                payload: { type: "task_complete", turn_id: "t-a" },
              }),
            ].join("\n") + "\n",
          );
          const synced = yield* sessions.syncTranscriptTurn("cx-sync", rolloutPath);
          assert.isNotNull(synced);
          assert.strictEqual(synced!.transcriptPath, rolloutPath);
          assert.strictEqual(sessionPhase(synced), "closed");
          assert.isTrue(isTurnClosed(synced, "t-a"));

          // Delivery, completion, and @67 Antigravity app record round-trips.
          yield* fs.makeDirectory(home.deliveriesDir, { recursive: true, mode: 0o700 });
          const deliveryPath = home.deliveryPath("d-1");
          yield* DELIVERY.write(deliveryPath, {
            id: "d-1",
            batches: [{ page: dir, events: [{ id: "ev-1", seq: 4 }] }],
          });
          assert.deepStrictEqual(yield* DELIVERY.read(deliveryPath), {
            id: "d-1",
            batches: [{ page: dir, events: [{ id: "ev-1", seq: 4 }] }],
          });

          const completionPath = home.completionPath("s-job", "c-1");
          yield* COMPLETION.write(completionPath, {
            request: { prompt: "summarize" },
            deadline: 1_900_000_000,
            reply: { text: "ok" },
          });
          assert.deepStrictEqual(yield* COMPLETION.read(completionPath), {
            request: { prompt: "summarize" },
            deadline: 1_900_000_000,
            reply: { text: "ok" },
          });

          assert.strictEqual(ANTIGRAVITY_APP.since, 67);
          yield* ANTIGRAVITY_APP.write(home.antigravityAppPath, { pid: process.pid });
          assert.deepStrictEqual(yield* ANTIGRAVITY_APP.read(home.antigravityAppPath), {
            pid: process.pid,
          });
        }).pipe(Effect.provide(makeLayer({ XDG_STATE_HOME: dir })));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
