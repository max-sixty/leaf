import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, DateTime, Effect, FileSystem, Layer, Path } from "effect";
import { FileLock } from "../platform/file-lock";
import { Leases } from "../platform/leases";
import { canonicalPath } from "../storage/files";
import { StateHome } from "../storage/state-home";
import {
  ANTIGRAVITY_APP,
  PAGE_CLAIM,
  sameSessionStamp,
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
        beganAt: DateTime.makeUnsafe("2026-12-24T00:00:00Z"),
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
      beganAt: DateTime.makeUnsafe("2026-12-24T00:00:00Z"),
      endedAt: null,
      providerNamedTurns: false,
      owner: { kind: "pid" as const, pid: 1 },
      turn: {
        kind: "open" as const,
        id: "t1",
        openedAt: DateTime.makeUnsafe("2026-12-24T00:01:00Z"),
      },
    };
    assert.strictEqual(sessionPhase(openedSession), "open");
    assert.isTrue(isTurnOpen(openedSession, "t1"));
    assert.isFalse(isTurnClosed(openedSession));

    const wakeState = {
      lastWake: { at: DateTime.makeUnsafe("2026-12-24T00:02:00Z"), ending: "e1" },
      wokenByPage: { "/p": { newest: "ev-5", wakes: 2 } },
      pointed: {
        turn: "t1",
        openedAt: DateTime.makeUnsafe("2026-12-24T00:01:00Z"),
        pages: { "/p": 42 },
      },
    };
    assert.strictEqual(
      unansweredWake(openedSession, wakeState, {
        state: "idle",
        since: "2026-12-24T00:03:00Z",
      }),
      "2026-12-24T00:02:00.000Z",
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
      pointedPages(wakeState, "t1", DateTime.makeUnsafe("2026-12-24T00:01:00Z")),
      { "/p": 42 },
    );
    assert.deepStrictEqual(
      pointedPages(wakeState, "t1", DateTime.makeUnsafe("2026-12-24T00:09:00Z")),
      {},
    );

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
    assert.strictEqual(
      DateTime.formatIso(parsed!.openedAt!),
      "2026-12-24T00:01:00.000Z",
    );
    assert.strictEqual(
      DateTime.formatIso(parsed!.closedAt!),
      "2026-12-24T00:02:00.000Z",
    );
    assert.isTrue(parsed!.started.has("turn-1"));
  });

  it.live(
    "drives lifecycle transitions with (generation, revision) CAS, closed-turn immutability, takeUp preserving queuedLines and changes across endSession, and carryOn",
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
          if (adopted.turn.kind !== "open") assert.fail("expected open turn");
          assert.isTrue(
            yield* sessions.notePointed("s1", adopted.turn.id, adopted.turn.openedAt, {
              "/page-a": 10,
            }),
          );
          const stepped = yield* sessions.stepTurn("s1", adopted);
          assert.isNotNull(stepped);
          if (stepped!.turn.kind !== "open") assert.fail("expected open turn");
          const afterStepState = yield* sessions.readState("s1");
          assert.deepStrictEqual(
            pointedPages(afterStepState, stepped!.turn.id, stepped!.turn.openedAt),
            { "/page-a": 10 },
          );

          // Stale CAS stamp on closeTurn is rejected; matching CAS closes turn.
          assert.isFalse(
            yield* sessions.closeTurn("s1", {
              expected: {
                generation: stepped!.generation,
                revision: stepped!.revision - 1,
              },
            }),
          );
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

          // Queue lines + record changes + ephemeral wake/dialog before endSession on a claimed session.
          yield* sessions.queueLines("s1", ["queued-before-end"]);
          yield* sessions.noteDialog("s1", true);
          yield* sessions.updateState("s1", (cur) =>
            Effect.succeed([
              {
                ...cur,
                changes: {
                  session: "s1",
                  worktrees: ["/wt/s1"],
                  branches: [{ repository: "/repo", branch: "feat-1" }],
                  seen: "2026-12-24T00:05:00Z",
                },
                lastWake: {
                  at: DateTime.makeUnsafe("2026-12-24T00:05:00Z"),
                  ending: "ev-9",
                },
              },
              undefined,
            ] as const),
          );

          // endSession with a standing claim preserves lifecycle, queuedLines, and changes while clearing ephemeral fields!
          const pageDir = yield* canonicalPath(dir);
          const home = yield* StateHome;
          yield* PAGE_CLAIM.write(home.claimPath(pageDir), {
            page: pageDir,
            ts: DateTime.makeUnsafe("2026-12-24T00:00:00Z"),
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
          assert.isNull(yield* sessions.actingTurn("s1"));

          const afterEndState = yield* sessions.readState("s1");
          assert.isNotNull(afterEndState);
          assert.deepStrictEqual(afterEndState!.queuedLines, ["queued-before-end"]);
          assert.strictEqual(afterEndState!.changes?.branches[0]?.branch, "feat-1");
          assert.isUndefined(afterEndState!.dialogSince);
          assert.isUndefined(afterEndState!.lastWake);
          assert.isUndefined(afterEndState!.pointed);

          // takeUp revives the ended generation on CAS match AND retains queuedLines + changes.
          const taken = yield* sessions.takeUp(ended!, {
            kind: "pid",
            pid: process.pid,
          });
          assert.isNotNull(taken);
          assert.strictEqual(taken!.generation, ended!.generation);
          assert.strictEqual(sessionPhase(taken), "closed");
          assert.isTrue(isSessionLive(taken));
          assert.deepStrictEqual(yield* sessions.takeQueuedLines("s1"), [
            "queued-before-end",
          ]);
          assert.strictEqual((yield* sessions.readState("s1"))?.changes?.session, "s1");

          // Re-running takeUp with stale ended stamp returns null.
          assert.isNull(
            yield* sessions.takeUp(ended!, { kind: "pid", pid: process.pid }),
          );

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
    "unifies SessionState (0o600) via updateState, queue, changes, endHarnessInstance, O(N+M) retireDead, and Codex transcript sync",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-sess-state-" });

        yield* Effect.gen(function* () {
          const sessions = yield* Sessions;
          const home = yield* StateHome;
          const locks = yield* FileLock;
          const leases = yield* Leases;

          // Unified SessionState writes mode 0o600.
          const movedFirst = yield* sessions.recordHookSeen("s-job");
          assert.isTrue(movedFirst);
          assert.isFalse(yield* sessions.recordHookSeen("s-job"));
          assert.strictEqual((yield* sessions.readState("s-job"))?.hooksRan, true);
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

          // Direct updateState sets changes, Antigravity endpoint, and wake fields; setting undefined clears them.
          yield* sessions.updateState("s-job", (cur) =>
            Effect.succeed([
              {
                ...cur,
                changes: {
                  session: "s-job",
                  worktrees: ["/wt/a"],
                  branches: [{ repository: "/repo", branch: "main" }],
                  seen: null,
                },
                antigravityEndpoint: {
                  address: "127.0.0.1:45678",
                  token: "secret-tok",
                  pid: process.pid,
                },
                lastWake: {
                  at: DateTime.makeUnsafe("2026-12-24T00:05:00Z"),
                  ending: "ev-1",
                },
                wokenByPage: { "/p": { newest: "ev-1", wakes: 1 } },
              },
              undefined,
            ] as const),
          );
          assert.strictEqual((yield* sessions.listChanges).length, 1);

          const stateFile = SESSION_STATE.file(
            home.sessionFile("s-job", STATE_SUFFIX),
            pathService,
          );
          const stat = yield* fs.stat(stateFile);
          assert.strictEqual(stat.mode & 0o7777, 0o600);

          yield* sessions.noteDialog("s-job", true);
          assert.isDefined((yield* sessions.readState("s-job"))?.dialogSince);
          yield* sessions.noteDialog("s-job", false);
          assert.isUndefined((yield* sessions.readState("s-job"))?.dialogSince);

          // Setting optional fields to undefined omits them cleanly on disk.
          yield* sessions.updateState("s-job", (cur) =>
            Effect.succeed([
              { ...cur, lastWake: undefined, wokenByPage: undefined },
              undefined,
            ] as const),
          );
          const clearedWake = yield* sessions.readState("s-job");
          assert.isUndefined(clearedWake?.lastWake);
          assert.isUndefined(clearedWake?.wokenByPage);

          // endHarnessInstance on a persistent job closes turn & clears ephemeral state,
          // preserving hookRoot, queuedLines, changes, and antigravityEndpoint.
          yield* sessions.ensure("s-job", { kind: "job", dir: "/tmp/job" });
          yield* sessions.endHarnessInstance("s-job");
          const afterEndJob = yield* sessions.readLifecycle("s-job");
          assert.isNotNull(afterEndJob);
          assert.strictEqual(sessionPhase(afterEndJob), "closed");
          const afterEndJobState = yield* sessions.readState("s-job");
          assert.isNotNull(afterEndJobState);
          assert.isDefined(afterEndJobState!.hookRoot);
          assert.deepStrictEqual(afterEndJobState!.queuedLines, ["note 1", "note 3"]);
          assert.isDefined(afterEndJobState!.changes);
          assert.isDefined(afterEndJobState!.antigravityEndpoint);

          // endHarnessInstance ignores app-server owned sessions.
          yield* sessions.ensure("s-embed", { kind: "app-server", pid: process.pid });
          yield* sessions.endHarnessInstance("s-embed");
          assert.strictEqual(
            sessionPhase(yield* sessions.readLifecycle("s-embed")),
            "open",
          );

          // endSession on unclaimed session leaves a held wait lease intact on disk!
          yield* sessions.ensure("s-ephem", { kind: "pid", pid: process.pid });
          const waitPath = home.sessionLeasePath("s-ephem", "wait");
          yield* Effect.scoped(
            Effect.gen(function* () {
              yield* leases.takeLease(waitPath);
              yield* sessions.endSession("s-ephem");
              assert.isNull(yield* sessions.readLifecycle("s-ephem"));
              assert.isTrue(yield* locks.probeHeld(waitPath));
            }),
          );

          // retireDead retires dead unclaimed sessions while skipping live, unowned, and claimed sessions.
          const claimedPage = yield* canonicalPath(pathService.join(dir, "claimed-p"));
          yield* fs.makeDirectory(claimedPage);
          const claimedSess = yield* sessions.ensure("s-claimed-dead", {
            kind: "pid",
            pid: 999_999_997,
          });
          yield* PAGE_CLAIM.write(home.claimPath(claimedPage), {
            page: claimedPage,
            ts: DateTime.makeUnsafe("2026-12-24T00:00:00Z"),
            id: "s-claimed-dead",
            generation: claimedSess.generation,
            acquisition: "acq-dead",
            harness: "claude-code",
            agent: "Claude",
            cwd: dir,
          });
          yield* sessions.ensure("s-dead-1", { kind: "pid", pid: 999_999_999 });
          yield* sessions.ensure("s-dead-2", { kind: "pid", pid: 999_999_998 });
          yield* sessions.ensure("s-unowned", { kind: "unowned" });

          const retiredCount = yield* sessions.retireDead((rec) =>
            Effect.succeed(rec.id === "s-embed" || rec.id === "s-job"),
          );
          assert.strictEqual(retiredCount, 2);
          assert.isNull(yield* sessions.readLifecycle("s-dead-1"));
          assert.isNull(yield* sessions.readLifecycle("s-dead-2"));
          assert.isNotNull(yield* sessions.readLifecycle("s-claimed-dead"));
          assert.isNotNull(yield* sessions.readLifecycle("s-unowned"));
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

          // Antigravity app record stays at @67 for sidecar compatibility.
          assert.strictEqual(ANTIGRAVITY_APP.since, 67);
          yield* ANTIGRAVITY_APP.write(home.antigravityAppPath, { pid: process.pid });
          assert.deepStrictEqual(yield* ANTIGRAVITY_APP.read(home.antigravityAppPath), {
            pid: process.pid,
          });
        }).pipe(Effect.provide(makeLayer({ XDG_STATE_HOME: dir })));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
