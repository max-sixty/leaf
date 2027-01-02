import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, DateTime, Effect, FileSystem, Layer, Path } from "effect";
import { FileLock } from "../platform/file-lock";
import { Leases } from "../platform/leases";
import { canonicalPath } from "../storage/files";
import { StateHome } from "../storage/state-home";
import {
  COMPLETION,
  DELIVERY,
  LIFECYCLE_SUFFIX,
  PAGE_CLAIM,
  type PageClaim,
  sameSessionStamp,
  SESSION_LIFECYCLE,
  STATE_SUFFIX,
} from "./schemas";
import {
  inputWakes,
  isSessionLive,
  isTurnClosed,
  isTurnOpen,
  pointedPages,
  Sessions,
  unansweredWake,
  wakeOpening,
} from "./sessions";

const makeLayer = (
  env: Record<string, string | undefined>,
  platform: typeof BunServices.layer = BunServices.layer,
) => {
  const envLayer = ConfigProvider.layer(ConfigProvider.fromEnvRecord(env));
  const infra = Layer.mergeAll(
    StateHome.layer.pipe(Layer.provide(envLayer)),
    FileLock.layer,
    Leases.layer,
    envLayer,
  );
  return Sessions.layer.pipe(Layer.provideMerge(infra), Layer.provideMerge(platform));
};

/** Record a claim with its session's link to it, as `Claims.publish` leaves them. */
const writeClaim = Effect.fnUntraced(function* (claim: PageClaim) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const home = yield* StateHome;
  const payload = home.claimPath(claim.page);
  yield* PAGE_CLAIM.write(payload, claim);
  yield* fs.makeDirectory(home.sessionClaims(claim.id), { recursive: true });
  yield* fs.symlink(
    claim.page,
    pathService.join(home.sessionClaims(claim.id), pathService.basename(payload)),
  );
});

describe("agents/sessions", () => {
  it("computes pure liveness, turn state, wake, pointed-pages, and CAS stamp", () => {
    assert.isFalse(isSessionLive(null));
    const unstartedSession = {
      id: "s1",
      generation: "g1",
      revision: 1,
      beganAt: DateTime.makeUnsafe("2026-12-24T00:00:00Z"),
      endedAt: null,
      providerNamedTurns: false,
      owner: { kind: "pid" as const, pid: 1 },
      turn: { kind: "unstarted" as const },
    };
    assert.isTrue(isSessionLive(unstartedSession));
    assert.isFalse(isTurnOpen(unstartedSession));
    assert.isFalse(isTurnClosed(unstartedSession));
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
    assert.isTrue(isSessionLive(openedSession));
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
    const soon = DateTime.makeUnsafe("2026-12-24T00:03:30Z");
    const late = DateTime.makeUnsafe("2026-12-24T00:04:00Z");
    const idle = { state: "idle" as const, since: "2026-12-24T00:03:00Z" };
    // Idle from the start, in a process that the wake started or that was there before it.
    const loading = { ...idle, starting: Date.parse("2026-12-24T00:02:59Z") };
    const before = { ...idle, starting: Date.parse("2026-12-24T00:01:59Z") };
    const unanswered = "2026-12-24T00:02:00.000Z";
    for (const [live, now, came] of [
      [idle, soon, unanswered],
      [{ ...idle, state: "busy" as const }, soon, undefined],
      [loading, soon, undefined],
      [loading, late, unanswered],
      [before, soon, unanswered],
    ] as const) {
      assert.strictEqual(unansweredWake(openedSession, wakeState, live, now), came);
      assert.strictEqual(
        wakeOpening(openedSession, wakeState, live, now),
        live === loading && now === soon,
      );
    }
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
            yield* sessions.notePointed("s1", adopted, {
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

          // Queue lines + record changes + ephemeral wake/turn before endSession on a claimed session.
          yield* sessions.queueLines("s1", ["queued-before-end"]);
          yield* sessions.updateChanges("s1", () => ({
            session: "s1",
            worktrees: ["/wt/s1"],
            branches: [{ repository: "/repo", branch: "feat-1" }],
            seen: null,
          }));
          yield* sessions.noteTurnSaid("s1", "awaiting_user", null);
          yield* sessions.updateState("s1", (cur) =>
            Effect.succeed([
              {
                ...cur,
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
          yield* writeClaim({
            page: pageDir,
            ts: DateTime.makeUnsafe("2026-12-24T00:00:00Z"),
            id: "s1",
            generation: started!.generation,
            acquisition: "acq-1",
            harness: "claude-code",
            agent: "Claude",
            cwd: dir,
          });
          const beforeEnd = yield* sessions.readLifecycle("s1");
          yield* sessions.endSession("s1");
          const ended = yield* sessions.readLifecycle("s1");
          assert.isNotNull(ended);
          assert.isFalse(isSessionLive(ended));
          assert.isTrue(isTurnClosed(ended));
          assert.isNull(yield* sessions.actingTurn("s1"));

          const afterEndState = yield* sessions.readState("s1");
          assert.isNotNull(afterEndState);
          assert.deepStrictEqual(afterEndState!.queuedLines, ["queued-before-end"]);
          const kept = yield* sessions.readChanges("s1");
          assert.strictEqual(kept?.branches[0]?.branch, "feat-1");
          assert.isUndefined(afterEndState!.turnSaid);
          assert.isUndefined(afterEndState!.lastWake);
          assert.isUndefined(afterEndState!.pointed);

          // takeUp revives the generation even if it ended after the resume read it, AND
          // retains queuedLines + changes.
          const taken = yield* sessions.takeUp(beforeEnd!, {
            kind: "pid",
            pid: process.ppid,
          });
          assert.isNotNull(taken);
          assert.strictEqual(taken!.generation, ended!.generation);
          assert.isTrue(isTurnClosed(taken));
          assert.isTrue(isSessionLive(taken));
          assert.deepStrictEqual(
            yield* sessions.takeQueuedLines("s1", ["queued-before-end"]),
            ["queued-before-end"],
          );
          assert.strictEqual((yield* sessions.readChanges("s1"))?.session, "s1");

          // Another process has taken the session up since `ended` was read.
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
          assert.isTrue(isTurnClosed(carried));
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

          yield* sessions.queueLines("s-job", ["note 1", "note 2", "note 3"]);
          const takenSubset = yield* sessions.takeQueuedLines("s-job", ["note 2"]);
          assert.deepStrictEqual(takenSubset, ["note 2"]);
          assert.deepStrictEqual((yield* sessions.readState("s-job"))?.queuedLines, [
            "note 1",
            "note 3",
          ]);

          // Direct updateState sets endpointAskedPid and wake fields; setting undefined clears them.
          yield* sessions.updateState("s-job", (cur) =>
            Effect.succeed([
              {
                ...cur,
                endpointAskedPid: process.pid,
                lastWake: {
                  at: DateTime.makeUnsafe("2026-12-24T00:05:00Z"),
                  ending: "ev-1",
                },
                wokenByPage: { "/p": { newest: "ev-1", wakes: 1 } },
              },
              undefined,
            ] as const),
          );
          yield* sessions.updateChanges("s-job", () => ({
            session: "s-job",
            worktrees: ["/wt/a"],
            branches: [{ repository: "/repo", branch: "main" }],
            seen: null,
          }));
          assert.strictEqual((yield* sessions.listChanges).length, 1);

          const stateFile = home.sessionFile("s-job", STATE_SUFFIX);
          const stat = yield* fs.stat(stateFile);
          assert.strictEqual(stat.mode & 0o7777, 0o600);

          // Tolerant SESSION_STATE decoding ignores unknown fields and falls back
          // on unreadable optional fields without wiping the rest of the state.
          const tolerantFile = home.sessionFile("s-tolerant", STATE_SUFFIX);
          yield* fs.writeFileString(
            tolerantFile,
            JSON.stringify({
              hookRoot: "/kept/root",
              movedPages: ["/kept/page"],
              futureField: { addedInNewerLeaf: true },
              nudgeBackoff: "incompatible-shape-from-newer-leaf",
              lastWake: { bad: 123 },
            }),
          );
          const tolerant = yield* sessions.readState("s-tolerant");
          assert.strictEqual(tolerant?.hookRoot, "/kept/root");
          assert.deepStrictEqual(tolerant?.movedPages, ["/kept/page"]);
          assert.isUndefined(tolerant?.nudgeBackoff);
          assert.isUndefined(tolerant?.lastWake);
          yield* sessions.recordHookSeen("s-job", "/kept/root");

          yield* sessions.noteTurnSaid("s-job", "awaiting_user", null);
          assert.isDefined((yield* sessions.readState("s-job"))?.turnSaid);
          yield* sessions.noteTurnSaid("s-job", null, null);
          assert.isUndefined((yield* sessions.readState("s-job"))?.turnSaid);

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
          // preserving hookRoot, queuedLines, changes, and endpointAskedPid.
          yield* sessions.ensure("s-job", { kind: "job", dir: "/tmp/job" });
          yield* sessions.endHarnessInstance("s-job");
          const afterEndJob = yield* sessions.readLifecycle("s-job");
          assert.isNotNull(afterEndJob);
          assert.isTrue(isTurnClosed(afterEndJob));
          const afterEndJobState = yield* sessions.readState("s-job");
          assert.isNotNull(afterEndJobState);
          assert.isDefined(afterEndJobState!.hookRoot);
          assert.deepStrictEqual(afterEndJobState!.queuedLines, ["note 1", "note 3"]);
          assert.isDefined(yield* sessions.readChanges("s-job"));
          assert.strictEqual(afterEndJobState!.endpointAskedPid, process.pid);

          // endHarnessInstance ignores app-server owned sessions.
          yield* sessions.ensure("s-embed", { kind: "app-server", pid: process.pid });
          yield* sessions.endHarnessInstance("s-embed");
          assert.isTrue(isTurnOpen(yield* sessions.readLifecycle("s-embed")));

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
          yield* writeClaim({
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
          assert.isTrue(isTurnClosed(synced, "t-a"));
        }).pipe(Effect.provide(makeLayer({ XDG_STATE_HOME: dir })));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("follows a long Codex transcript without reading it whole", () =>
    Effect.gen(function* () {
      const disk = yield* FileSystem.FileSystem;
      const dir = yield* disk.makeTempDirectoryScoped({ prefix: "leaf-long-codex-" });
      const path = `${dir}/rollout-cx-long.jsonl`;
      let bytesRead = 0;
      const counted = FileSystem.make({
        ...disk,
        readFile: (target) =>
          Effect.tap(disk.readFile(target), (bytes) =>
            Effect.sync(() => {
              if (target === path) bytesRead += bytes.length;
            }),
          ),
        open: (target, options) =>
          Effect.map(disk.open(target, options), (file) =>
            target !== path
              ? file
              : new Proxy(file, {
                  get: (held, name) =>
                    name === "read"
                      ? (buffer: Uint8Array) =>
                          Effect.tap(held.read(buffer), (size) =>
                            Effect.sync(() => {
                              bytesRead += Number(size);
                            }),
                          )
                      : Reflect.get(held, name, held),
                }),
          ),
      });

      const meta = `${JSON.stringify({ type: "session_meta", payload: { id: "cx-long" } })}\n`;
      const event = (type: string, turn: string) =>
        `${JSON.stringify({
          type: "event_msg",
          timestamp: "2026-12-24T01:00:00Z",
          payload: { type, turn_id: turn },
        })}\n`;
      const output = `${JSON.stringify({
        type: "response_item",
        payload: { type: "function_call_output", output: "seed ".repeat(20_000) },
      })}\n`;
      const append = (text: string) => disk.writeFileString(path, text, { flag: "a" });
      const before = event("task_started", "t-1") + output.repeat(200);
      yield* append(meta + before + event("task_started", "t-2") + output.repeat(5));

      yield* Effect.gen(function* () {
        const running = yield* Sessions;
        /** What a process that has read nothing yet makes of the transcript. */
        const hook = Effect.gen(function* () {
          return yield* (yield* Sessions).syncTranscriptTurn("cx-long", path);
        }).pipe(Effect.provide(Sessions.layer, { local: true }));
        const sync = running.syncTranscriptTurn("cx-long");

        yield* running.promptTurn("cx-long", "t-1");
        assert.isTrue(isTurnOpen(yield* hook, "t-2"));
        bytesRead = 0;
        assert.isTrue(isTurnOpen(yield* hook, "t-2"));
        assert.isBelow(bytesRead, 2_000_000);

        yield* sync;
        bytesRead = 0;
        const ending = event("task_complete", "t-2");
        yield* append(ending.slice(0, 40));
        assert.isTrue(isTurnOpen(yield* sync, "t-2"));
        yield* append(ending.slice(40));
        assert.isTrue(isTurnClosed(yield* sync, "t-2"));
        yield* append(event("task_started", "t-3"));
        assert.isTrue(isTurnOpen(yield* sync, "t-3"));
        assert.isBelow(bytesRead, 500_000);

        yield* running.promptTurn("cx-long", "t-4");
        assert.isTrue(isTurnOpen(yield* sync, "t-4"));
        bytesRead = 0;
        assert.isTrue(isTurnOpen(yield* sync, "t-4"));
        assert.isBelow(bytesRead, 500_000);
        yield* append(event("task_started", "t-4") + event("turn_aborted", "t-4"));
        const aborted = yield* sync;
        assert.isTrue(isTurnClosed(aborted, "t-4"));
        assert.propertyVal(aborted?.turn, "cut", true);

        const rewritten = meta + event("task_started", "t-4");
        yield* disk.writeFileString(path, rewritten + event("task_started", "t-5"));
        assert.isTrue(isTurnOpen(yield* sync, "t-5"));
        yield* disk.writeFileString(
          `${path}.next`,
          meta + event("task_started", "t-5") + event("task_started", "t-6"),
        );
        yield* disk.rename(`${path}.next`, path);
        assert.isTrue(isTurnOpen(yield* sync, "t-6"));
      }).pipe(
        Effect.provide(
          makeLayer(
            { XDG_STATE_HOME: dir },
            Layer.merge(
              BunServices.layer,
              Layer.succeed(FileSystem.FileSystem, counted),
            ),
          ),
        ),
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "round-trips lifecycle domain records, and decodes delivery and completion records",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-wire-interop-" });

        yield* Effect.gen(function* () {
          const home = yield* StateHome;
          const sessions = yield* Sessions;

          // All 8 SessionOwner variants + unstarted/open/closed turns + optional transcriptPath.
          const cases: ReadonlyArray<{
            readonly sid: string;
            readonly owner: Record<string, unknown>;
            readonly turn: Record<string, unknown>;
            readonly expectedTurnKind: "unstarted" | "open" | "closed";
            readonly transcriptPath?: string;
          }> = [
            {
              sid: "wire-unowned",
              owner: { kind: "unowned" },
              turn: { kind: "unstarted" },
              expectedTurnKind: "unstarted",
            },
            {
              sid: "wire-pid",
              owner: { kind: "pid", pid: 4242 },
              turn: {
                kind: "open",
                id: "turn-1",
                openedAt: "2026-12-24T12:00:00+00:00",
              },
              expectedTurnKind: "open",
            },
            {
              sid: "wire-ag",
              owner: { kind: "antigravity", pid: 4343 },
              turn: {
                kind: "closed",
                id: "turn-2",
                openedAt: "2026-12-24T12:00:00+00:00",
                closedAt: "2026-12-24T12:01:00+00:00",
              },
              expectedTurnKind: "closed",
            },
            {
              sid: "wire-app-server",
              owner: { kind: "app-server", pid: 4444 },
              turn: {
                kind: "closed",
                id: null,
                openedAt: null,
                closedAt: "2026-12-24T12:02:00+00:00",
              },
              expectedTurnKind: "closed",
            },
            {
              sid: "wire-job",
              owner: { kind: "job", dir: "/tmp/jobs/j1" },
              turn: {
                kind: "open",
                id: "turn-3",
                openedAt: "2026-12-24T12:00:00-08:00",
              },
              expectedTurnKind: "open",
            },
            {
              sid: "wire-app",
              owner: { kind: "app", recordPath: "/tmp/claude/desktop.json" },
              turn: { kind: "unstarted" },
              expectedTurnKind: "unstarted",
            },
            {
              sid: "wire-chat",
              owner: { kind: "codex-chat" },
              turn: {
                kind: "closed",
                id: "turn-4",
                openedAt: "2026-12-24T12:00:00Z",
                closedAt: "2026-12-24T12:03:00Z",
              },
              expectedTurnKind: "closed",
              transcriptPath: "/tmp/codex/rollout.jsonl",
            },
            {
              sid: "wire-t3",
              owner: { kind: "t3-code", stateDir: "/tmp/t3/userdata" },
              turn: {
                kind: "open",
                id: "run-1",
                openedAt: "2026-12-24T12:00:00Z",
              },
              expectedTurnKind: "open",
            },
          ];

          for (const c of cases) {
            const diskPath = home.sessionFile(c.sid, LIFECYCLE_SUFFIX);
            assert.isTrue(
              diskPath.endsWith(".lifecycle"),
              `expected .lifecycle suffix, got ${diskPath}`,
            );
            yield* fs.makeDirectory(pathService.dirname(diskPath), { recursive: true });
            const recordJson = {
              id: c.sid,
              generation: `gen-${c.sid}`,
              revision: 3,
              beganAt: "2026-12-24T11:00:00+00:00",
              endedAt: null,
              providerNamedTurns: true,
              owner: c.owner,
              turn: c.turn,
              ...(c.transcriptPath !== undefined
                ? { transcriptPath: c.transcriptPath }
                : {}),
            };
            yield* fs.writeFileString(diskPath, `${JSON.stringify(recordJson)}\n`);

            const decoded = yield* sessions.readLifecycle(c.sid);
            assert.isNotNull(decoded);
            assert.strictEqual(decoded!.generation, `gen-${c.sid}`);
            assert.strictEqual(decoded!.providerNamedTurns, true);
            assert.deepStrictEqual(decoded!.owner, c.owner);
            assert.strictEqual(decoded!.turn.kind, c.expectedTurnKind);
            assert.strictEqual(decoded!.transcriptPath, c.transcriptPath);

            // Round-trip encode directly without a format version wrapper.
            const reencoded = JSON.parse(
              new TextDecoder().decode(yield* SESSION_LIFECYCLE.encode(decoded!)),
            ) as Record<string, unknown>;
            assert.isUndefined(reencoded["format"]);
            assert.strictEqual(reencoded["id"], c.sid);
            assert.strictEqual(reencoded["providerNamedTurns"], true);
            assert.deepStrictEqual(reencoded["owner"], c.owner);
            assert.strictEqual(
              (reencoded["turn"] as Record<string, unknown>)["kind"],
              c.expectedTurnKind,
            );
            assert.strictEqual(reencoded["transcriptPath"], c.transcriptPath);
          }

          // Unknown owner shapes read as absent on tolerant read and fail readStrict.
          const badBase = home.sessionFile("wire-bad-owner", LIFECYCLE_SUFFIX);
          yield* fs.writeFileString(
            badBase,
            `${JSON.stringify({
              id: "wire-bad-owner",
              generation: "g-bad",
              revision: 1,
              beganAt: "2026-12-24T11:00:00Z",
              endedAt: null,
              providerNamedTurns: false,
              owner: { kind: "unknown" },
              turn: { kind: "unstarted" },
            })}\n`,
          );
          assert.isUndefined(yield* SESSION_LIFECYCLE.read(badBase));
          const badResult = yield* SESSION_LIFECYCLE.readStrict(badBase).pipe(
            Effect.flip,
          );
          assert.strictEqual(badResult._tag, "RecordCorruptError");

          // Rolled-over calendar dates are rejected instead of rolling to March 3.
          const rolledBase = home.sessionFile("wire-rolled-date", LIFECYCLE_SUFFIX);
          yield* fs.writeFileString(
            rolledBase,
            `${JSON.stringify({
              id: "wire-rolled-date",
              generation: "g-rolled",
              revision: 1,
              beganAt: "2026-02-31T00:00:00Z",
              endedAt: null,
              providerNamedTurns: false,
              owner: { kind: "unowned" },
              turn: { kind: "unstarted" },
            })}\n`,
          );
          assert.isUndefined(yield* SESSION_LIFECYCLE.read(rolledBase));
          const rolledResult = yield* SESSION_LIFECYCLE.readStrict(rolledBase).pipe(
            Effect.flip,
          );
          assert.strictEqual(rolledResult._tag, "RecordCorruptError");

          // Delivery JSON lives at `deliveries/<id>.json` and round-trips cleanly.
          const delivBase = home.deliveryPath("0123456789abcdef");
          assert.isTrue(delivBase.endsWith("0123456789abcdef.json"));
          yield* fs.makeDirectory(pathService.dirname(delivBase), { recursive: true });
          yield* fs.writeFileString(
            delivBase,
            `${JSON.stringify({
              id: "0123456789abcdef",
              batches: [{ page: "/tmp/p", events: [{ id: "e1", seq: 1 }] }],
            })}\n`,
          );
          const deliv = yield* DELIVERY.read(delivBase);
          assert.strictEqual(deliv?.id, "0123456789abcdef");
          const delivEncoded = JSON.parse(
            new TextDecoder().decode(yield* DELIVERY.encode(deliv!)),
          ) as Record<string, unknown>;
          assert.isUndefined(delivEncoded["format"]);

          // Completion record lives at `<digest>.completion.<id>` (no `.json`).
          const compBase = home.completionPath("wire-pid", "comp99");
          assert.isTrue(
            compBase.endsWith(".completion.comp99"),
            `expected .completion.comp99, got ${compBase}`,
          );
          yield* fs.writeFileString(
            compBase,
            `${JSON.stringify({
              request: { prompt: "hello" },
              deadline: 9999999999,
            })}\n`,
          );
          const comp = yield* COMPLETION.read(compBase);
          assert.deepStrictEqual(comp?.request, { prompt: "hello" });
          const compEncoded = JSON.parse(
            new TextDecoder().decode(yield* COMPLETION.encode(comp!)),
          ) as Record<string, unknown>;
          assert.isUndefined(compEncoded["format"]);
        }).pipe(Effect.provide(makeLayer({ XDG_STATE_HOME: dir })));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
