/** What wakes a session, when a failed wake is tried again, and which page a wake is for. */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  Clock,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Equal,
  Fiber,
  FileSystem,
  Layer,
  Path,
  PlatformError,
} from "effect";
import { ChildProcessSpawner } from "effect/process";
import { TestClock } from "effect/testing";
import type { FileLock } from "../platform/file-lock";
import { retryDelaySeconds } from "../platform/util";
import {
  type PresenceReading,
  type ServedAnswer,
  claimantTurn,
  holdingStart,
  sessionPhase as activitySessionPhase,
  startHolds,
  workState,
} from "../records/activity";
import { type EventRecord, readEvents } from "../records/events";
import { withPageTransaction } from "../records/transaction";
import { acceptEvent } from "../serving/event-endpoint";
import { PageServices } from "../serving/service-record";
import type { RevisionCache } from "../source/revisions";
import { StateHome, pageKeyOfCanonical } from "../storage/state-home";
import { writeJsonFile } from "../platform/fs-test-helpers";
import { appendComment } from "../records/test-helpers";
import { Claims } from "./claims";
import {
  agentWorkspaceLayer,
  Workspace,
  claimSession,
  envFor,
  fakeServing,
  harnessOverrides,
  hook,
  initPage,
  makeAgentTestLayer,
  makeSpyFileLock,
  withAgentEnv,
} from "./test-helpers";
import { Delivery, reminded, selectPickups } from "./delivery";
import {
  HARNESS_CACHE_TTL,
  type HookHarnessName,
  type HookPayload,
} from "./harnesses/types";
import { Harnesses } from "./harnesses/index";
import { HookTransport } from "./hook-transport";
import { Hooks } from "./hooks";
import { runningWorkItems } from "./page-ops";
import { Presence, turnEnding } from "./presence";
import type { LiveTurn } from "./schemas";
import {
  Sessions,
  inputWakes,
  isSessionLive,
  isTurnClosed,
  isTurnOpen,
} from "./sessions";
import { Thread } from "./thread";
import { MAX_WAKE_ATTEMPTS, Wake } from "./wake";
import {
  REVIVAL_CHECK_INTERVAL,
  type ServerStatus,
  checkServerState,
  cmdWait,
  watchBetweenTurns,
} from "./watch";

const runHook = Effect.fnUntraced(function* (
  harness: HookHarnessName,
  payload: HookPayload,
) {
  const lines: Array<string> = [];
  yield* Hooks.use((h) =>
    h.cmdHook(harness, payload, {
      emit: (line) => Effect.sync(() => void lines.push(line)),
    }),
  );
  return lines.join("\n");
});

const ev = <T extends Record<string, unknown>>(fields: T): EventRecord =>
  ({
    seq: 1,
    id: "e1",
    ts: "2026-12-01T10:00:00Z",
    attention: false,
    ...fields,
  }) as unknown as EventRecord;

describe("agents/wake-contracts — pure state machines", () => {
  it("evaluates startHolds, claimantTurn, and holdingStart across closes, interrupts, and generations", () => {
    const base = DateTime.makeUnsafe("2026-12-01T10:00:00.000Z");
    const iso = (m: number) =>
      DateTime.formatIso(DateTime.addDuration(base, Duration.minutes(m)));
    const present = (o: Partial<PresenceReading> = {}): PresenceReading => ({
      session_alive: true,
      listening: false,
      turn_takes_input: true,
      input_wakes: false,
      claim_session: "s1",
      turn: "t2",
      turn_opened: iso(5),
      turn_closed: null,
      session_began: iso(4),
      live_turn: null,
      handoff: { ts: iso(0) },
      unanswered_wake: null,
      ...o,
    });
    const holds = (turn: string, m: number, o?: Partial<PresenceReading>) =>
      startHolds({ turn, ts: iso(m) }, present(o));

    assert.isTrue(holds("t1", 4));
    assert.isTrue(holds("t1", 4, { turn_closed: iso(6) }));
    assert.isTrue(holds("t1", 4, { live_turn: { state: "idle", since: iso(6) } }));
    assert.isTrue(holds("t1", 4, { turn: "t3", turn_opened: iso(7) }));
    assert.isFalse(holds("t0", 3));
    assert.isTrue(holds("t2", 3));
    assert.isFalse(holds("t1", 4, { session_alive: false }));

    for (const session of ["s1", "s2"] as const) {
      const startEv = ev({
        kind: "task_status",
        seq: 3,
        ts: iso(8),
        author: "agent",
        session,
        item: "c1",
        state: "running",
        detail: "w",
      });
      const intr = claimantTurn(
        present({ live_turn: { state: "idle", since: iso(7) } }),
        [startEv],
        DateTime.addDuration(base, Duration.minutes(9)),
      );
      assert.isFalse(intr.running);
      assert.isTrue(
        intr.ended !== null &&
          Equal.equals(intr.ended, DateTime.addDuration(base, Duration.minutes(7))),
      );
      const unseen = claimantTurn(
        present(),
        [startEv],
        DateTime.addDuration(base, Duration.minutes(21)),
      );
      assert.deepStrictEqual([unseen.running, unseen.ended], [session === "s1", null]);
    }

    const owed = {
      seq: 1,
      handed_seq: 2,
      started_by: [
        {
          id: "st1",
          item: "e1",
          text: "on it",
          session: "s1",
          turn: "t2",
          seq: 3,
          ts: iso(6),
        },
      ],
    } as unknown as ServedAnswer;
    assert.isDefined(
      holdingStart(owed, present({ live_turn: { state: "idle", since: iso(7) } })),
    );
  });

  it("reminds a session once per running item until status change, handoff + new start, or new delivery", () => {
    const rem = (seq: number, session = "s1") =>
      ev({
        kind: "delivery",
        id: `r${seq}`,
        seq,
        author: "page",
        phase: "opened",
        events: ["t"],
        session,
        turn: null,
        reminder: true,
      });
    const start = (seq: number) =>
      ev({
        kind: "task_status",
        id: `s${seq}`,
        seq,
        author: "agent",
        item: "t",
        state: "running",
        detail: "w",
      });
    const moved = ev({
      kind: "task_status",
      id: "m4",
      seq: 4,
      author: "agent",
      item: "t",
      state: "later",
    });
    const hand = ev({ kind: "handoff", id: "h4", seq: 4, author: "agent" });
    const deliv = ev({
      kind: "delivery",
      id: "p4",
      seq: 4,
      author: "page",
      phase: "opened",
      events: ["t"],
      session: "s1",
      turn: null,
    });

    const cases: ReadonlyArray<readonly [ReadonlyArray<EventRecord>, boolean]> = [
      [[], false],
      [[rem(1)], true],
      [[rem(1, "s2")], false],
      [[rem(1), start(2)], false],
      [[start(1), rem(2)], true],
      [[start(1), rem(2), start(3), start(5)], true],
      [[start(1), rem(2), moved], false],
      [[start(1), rem(2), deliv], false],
      [[start(1), rem(2), hand], true],
      [[start(1), rem(2), hand, start(5)], false],
      [[start(1), rem(2), moved, rem(5), start(6)], false],
    ];
    for (const [events, expected] of cases) {
      assert.strictEqual(reminded(events, new Set(["t"]), "s1"), expected);
    }
  });

  it("keeps a thread correction owed over an invalidated start", () => {
    const base = DateTime.makeUnsafe("2026-12-12T00:00:00.000Z");
    const at = (m: number) =>
      DateTime.formatIso(DateTime.addDuration(base, Duration.minutes(m)));
    const present: PresenceReading = {
      session_alive: true,
      claim_session: "s",
      turn: "1",
      turn_opened: at(0),
      turn_closed: null,
      session_began: at(0),
      live_turn: null,
      handoff: {},
      cursor: 99,
      listening: true,
      unanswered_wake: null,
      turn_takes_input: true,
      input_wakes: false,
    };
    const mk = (kind: string, seq: number, fields: Record<string, unknown>) =>
      ev({
        kind,
        seq,
        id: `e${seq}`,
        ts: at(seq),
        author: "agent",
        revision: 1,
        ...fields,
      });
    const pu = (seq: number, item: string) =>
      mk("delivery", seq, {
        author: "page",
        events: [item],
        session: "s",
        turn: "1",
        phase: "opened",
      });
    const st = (seq: number, item: string, detail: string) =>
      mk("task_status", seq, {
        session: "s",
        turn: "1",
        item,
        state: "running",
        detail,
      });

    const events = [
      mk("comment", 1, { author: "user", text: "why?" }),
      pu(2, "e1"),
      st(3, "e1", "checking"),
      mk("reply", 6, { author: "user", parent: "e1", text: "Actually cancel it." }),
      pu(7, "e6"),
    ];
    const invalidated = [...events, st(8, "e1", "still checking")];
    for (const log of [events, invalidated]) {
      const ws = workState(
        "page",
        log,
        null,
        null,
        { ...present, turn_closed: at(9) },
        at(30),
      );
      assert.deepStrictEqual(
        ws.answers
          .filter((i) => holdingStart(i, ws.presence) === undefined)
          .map((i) => i.input),
        ["e6"],
      );
      assert.deepStrictEqual(runningWorkItems(ws), []);
    }
    const wsStarted = workState(
      "page",
      [...invalidated, st(10, "e6", "cancelling")],
      null,
      null,
      { ...present, turn_closed: at(11) },
      at(30),
    );
    assert.deepStrictEqual(
      wsStarted.answers.filter(
        (i) => holdingStart(i, wsStarted.presence) === undefined,
      ),
      [],
    );
    assert.deepStrictEqual(
      runningWorkItems(wsStarted).map((r) => [r.item, r.text]),
      [["e6", "cancelling"]],
    );
  });
});

describe("agents/wake-contracts — lifecycle, hooks, revival, and multi-page wake coordination", () => {
  it.effect(
    "4-state sessionPhase, turn_closed on endSession, beganAt immutability, and turnEnding",
    () =>
      withAgentEnv(
        { prefix: "leaf-wake-phase-", harness: "none", clock: "2026-12-01T10:00:00Z" },
        ({ dir, path }) =>
          Effect.gen(function* () {
            const sessions = yield* Sessions;
            const presence = yield* Presence;
            const wake = yield* Wake;

            const page = yield* initPage(path.join(dir, "p"));
            yield* claimSession(page, { id: "s-phase-2" });
            const opened = yield* sessions.promptTurn("s-phase-2", "t1");
            assert.isTrue(isSessionLive(opened));
            assert.isTrue(isTurnOpen(opened, "t1"));
            assert.strictEqual(
              activitySessionPhase(yield* presence.presence(page, [])),
              "open",
            );

            yield* TestClock.adjust(Duration.seconds(10));
            assert.isTrue(yield* sessions.closeTurn("s-phase-2", { turnId: "t1" }));
            const closed2 = yield* sessions.readLifecycle("s-phase-2");
            assert.isTrue(isSessionLive(closed2));
            assert.isTrue(isTurnClosed(closed2, "t1"));
            if (closed2?.turn.kind !== "closed") assert.fail("expected closed turn");
            const firstClose = closed2.turn.closedAt;

            yield* TestClock.adjust(Duration.seconds(30));
            yield* sessions.endSession("s-phase-2");
            const ended = yield* sessions.readLifecycle("s-phase-2");
            assert.isFalse(isSessionLive(ended));
            assert.isTrue(isTurnClosed(ended, "t1"));
            if (ended?.turn.kind !== "closed") assert.fail("expected closed turn");
            assert.isTrue(Equal.equals(ended.turn.closedAt, firstClose));

            const first = yield* sessions.ensure("s-began", {
              kind: "job",
              dir: path.join(dir, "job"),
            });
            const began = first.beganAt;
            yield* TestClock.adjust(Duration.seconds(5));
            const adv = (yield* sessions.advanceTurn("s-began", {
              turnId: "t1",
              running: true,
            }))!;
            assert.isTrue(Equal.equals(adv.beganAt, began));
            assert.isTrue(yield* sessions.closeTurn("s-began"));
            assert.isTrue(
              Equal.equals((yield* sessions.readLifecycle("s-began"))!.beganAt, began),
            );
            yield* sessions.endHarnessInstance("s-began");
            const suspended = (yield* sessions.readLifecycle("s-began"))!;
            assert.isTrue(
              isSessionLive(suspended) && Equal.equals(suspended.beganAt, began),
            );

            yield* TestClock.adjust(Duration.seconds(5));
            yield* sessions.endSession("s-began");
            yield* TestClock.adjust(Duration.seconds(5));
            const fresh = yield* sessions.ensure("s-began", {
              kind: "pid",
              pid: process.pid,
            });
            assert.notStrictEqual(fresh.generation, first.generation);
            assert.isTrue(DateTime.isGreaterThan(fresh.beganAt, began));

            yield* sessions.promptTurn("agy-mark");
            const markOpen = turnEnding(yield* sessions.readLifecycle("agy-mark"));
            yield* wake.noteWoken("agy-mark");
            assert.strictEqual(
              (yield* sessions.readState("agy-mark"))?.lastWake?.ending,
              markOpen,
            );
            yield* TestClock.adjust(Duration.seconds(2));
            yield* sessions.closeTurn("agy-mark");
            const markClosed = turnEnding(yield* sessions.readLifecycle("agy-mark"));
            assert.notStrictEqual(markClosed, markOpen);
            yield* wake.noteWoken("agy-mark");
            assert.strictEqual(
              (yield* sessions.readState("agy-mark"))?.lastWake?.ending,
              markClosed,
            );
            yield* TestClock.adjust(Duration.seconds(2));
            yield* sessions.promptTurn("agy-mark");
            assert.notStrictEqual(
              turnEnding(yield* sessions.readLifecycle("agy-mark")),
              markClosed,
            );
          }),
      ),
  );

  it.live(
    "Antigravity same-turn Stop reminder suppression & Codex queued/transferred non-reminders",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-wake-rem-" });
        const stateHome = path.join(dir, "state");

        const agySid = "agy-stop-remind";
        yield* Effect.gen(function* () {
          const sessions = yield* Sessions;
          const wake = yield* Wake;
          const page = yield* initPage(path.join(dir, "agy"));
          yield* fakeServing(page, { serverId: "srv-agy" });
          yield* claimSession(page, { id: agySid, harness: "antigravity" });
          yield* sessions.closeTurn(agySid);
          const c = yield* appendComment(page, "Needs a reply.");

          yield* runHook("antigravity", {
            hookEventName: "PreInvocation",
            conversationId: agySid,
            invocationNum: 0,
          });
          assert.isFalse(reminded(yield* readEvents(page), new Set([c.id]), agySid));

          yield* runHook("antigravity", {
            hookEventName: "Stop",
            conversationId: agySid,
            terminationReason: "NO_TOOL_CALL",
          });
          const afterStop = yield* readEvents(page);
          assert.isTrue(reminded(afterStop, new Set([c.id]), agySid));
          assert.strictEqual(
            selectPickups(afterStop, { phase: "opened", inputId: c.id }).length,
            2,
          );

          yield* sessions.closeTurn(agySid);
          assert.isNull(
            yield* withPageTransaction(page, {}, (txn) => wake.leftOwed(txn)),
          );
        }).pipe(
          Effect.provide(makeAgentTestLayer(envFor("antigravity", stateHome, agySid))),
        );

        yield* Effect.gen(function* () {
          const delivery = yield* Delivery;
          const sessions = yield* Sessions;
          const presence = yield* Presence;
          const ht = yield* HookTransport;
          const codexSid = "codex-queued-1";
          const page = yield* initPage(path.join(dir, "cx"));
          yield* fakeServing(page, { serverId: "srv-cx" });
          yield* claimSession(page, { id: codexSid, harness: "codex" });
          yield* sessions.promptTurn(codexSid, "t-codex-1");

          const queued = yield* appendComment(page, "Queued for next turn.");
          yield* withPageTransaction(page, {}, (t) =>
            delivery.receivePassed(t, new Set([queued.id])).pipe(
              Effect.andThen(
                delivery.recordPickup(t, [queued], {
                  phase: "queued",
                  session: codexSid,
                }),
              ),
            ),
          );
          const [plans1] = yield* ht.readPlans(codexSid);
          assert.deepStrictEqual(plans1[0]!.owed, []);
          yield* ht.pickUpAcknowledged(codexSid, plans1);
          assert.deepStrictEqual(
            selectPickups(yield* readEvents(page), {
              phase: "opened",
              inputId: queued.id,
            }),
            [],
          );

          yield* claimSession(page, {
            id: "prior-owner",
            harness: "claude-code",
          });
          yield* sessions.promptTurn("prior-owner", "t-prior");
          const xfer = yield* appendComment(page, "From prior session.");
          yield* withPageTransaction(page, {}, (t) =>
            Effect.gen(function* () {
              const reading = yield* presence.readWork(page, t.events);
              const batch = yield* delivery.batchData(page, t, [xfer], { reading });
              const frozen = (yield* delivery.recordDelivery([batch])).batches[0]!;
              yield* delivery.receiveOne(t, frozen, "prior-owner");
            }),
          );
          yield* claimSession(page, { id: codexSid, harness: "codex" });
          yield* sessions.promptTurn(codexSid, "t-codex-2");
          const [plans2] = yield* ht.readPlans(codexSid);
          assert.isTrue(plans2[0]!.owed.every((i) => i.input !== xfer.id));
          yield* ht.pickUpAcknowledged(codexSid, plans2);
          const cxPickups = selectPickups(yield* readEvents(page), {
            phase: "opened",
            inputId: xfer.id,
          });
          assert.deepStrictEqual(
            cxPickups.filter((p) => p["session"] === codexSid),
            [],
          );
        }).pipe(Effect.provide(makeAgentTestLayer(envFor("none", stateHome))));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.effect(
    "backoff retries without live_turn, settled/stale cleanup, and dead server revival backoff (#11700)",
    () => {
      const calls: Array<number> = [];
      const results = [false, true];
      const agySid = "agy-row-backoff";
      return withAgentEnv(
        {
          prefix: "leaf-wake-bo-",
          harness: "antigravity",
          sid: agySid,
          clock: 2_000_000,
          harnessOverrides: {
            liveTurn: () => Effect.succeed(null),
            nudge: () =>
              Clock.currentTimeMillis.pipe(
                Effect.map((ms) => {
                  calls.push(ms / 1000);
                  return results.shift() ?? true;
                }),
              ),
          },
        },
        ({ dir, path }) =>
          Effect.gen(function* () {
            const sessions = yield* Sessions;
            const claims = yield* Claims;
            const delivery = yield* Delivery;
            const thread = yield* Thread;
            const wake = yield* Wake;

            const page = yield* initPage(path.join(dir, "bo"));
            yield* claimSession(page, { id: agySid, harness: "antigravity" });
            yield* sessions.promptTurn(agySid, "t1");
            yield* sessions.closeTurn(agySid, { turnId: "t1" });
            const comment = yield* appendComment(page, "Wake me.");

            const resolved = (yield* claims.read(page))!;
            const mark = turnEnding(resolved.session);
            const pk = pageKeyOfCanonical(page);
            const setBackoff = (ending: string, attempts: number, retryAt: number) =>
              sessions.updateState(agySid, (cur) =>
                Effect.succeed([
                  {
                    ...cur,
                    nudgeBackoff: {
                      [pk]: { ending, state: "backoff" as const, attempts, retryAt },
                    },
                  },
                  undefined,
                ] as const),
              );
            const idleLive = { listening: false, live_turn: null };

            yield* setBackoff(mark, 1, 2001);
            assert.isFalse(yield* wake.wakeInterrupted(page, idleLive));
            assert.strictEqual(yield* wake.wakeRetryAt(resolved), 2001);

            yield* TestClock.adjust(Duration.seconds(1));
            assert.isFalse(yield* wake.wakeInterrupted(page, idleLive));
            assert.deepStrictEqual(calls, [2001]);
            const expectedNext = 2001 + retryDelaySeconds(2);
            assert.strictEqual(yield* wake.wakeRetryAt(resolved), expectedNext);

            yield* TestClock.adjust(Duration.seconds(retryDelaySeconds(2)));
            assert.isTrue(yield* wake.wakeInterrupted(page, idleLive));
            assert.strictEqual(
              (yield* sessions.readState(agySid))?.nudgeBackoff?.[pk]?.state,
              "nudged",
            );

            yield* withPageTransaction(page, {}, (t) =>
              delivery.receivePassed(t, new Set([comment.id])),
            );
            yield* thread.postReply(
              page,
              { parent: comment.id, responds: comment.id },
              { text: "Answered", done: true },
            );
            yield* setBackoff(mark, 1, expectedNext);
            assert.isFalse(yield* wake.wakeInterrupted(page, idleLive));
            assert.isUndefined((yield* sessions.readState(agySid))?.nudgeBackoff?.[pk]);

            yield* setBackoff("old-turn@2026-12-01T00:00:00Z", 1, 100);
            assert.isNull(yield* wake.wakeRetryAt(resolved));

            // Server revival (#11700): unserved -> lost, disabled -> idle, dead -> backoff 5s..30s & reset once up.
            const svc = {
              host: "127.0.0.1",
              bind: "127.0.0.1",
              port: 8100,
              enabled: true,
              lifetime: "session" as const,
              runtime: {},
              serverId: "s1",
            };
            let service: typeof svc | undefined = undefined;
            let running: typeof svc | undefined = undefined;
            const mockSvc = {
              ...(yield* PageServices),
              readService: () => Effect.sync(() => service),
              runningServer: () => Effect.sync(() => running),
            };
            const servers = new Map<string, ServerStatus>();
            const step = () => checkServerState("/p", servers, mockSvc);

            assert.deepStrictEqual(yield* step(), { lost: true, revive: false });
            service = { ...svc, enabled: false };
            assert.deepStrictEqual(yield* step(), { lost: false, revive: false });
            service = svc;
            assert.deepStrictEqual(yield* step(), { lost: false, revive: true });
            assert.deepStrictEqual(yield* step(), { lost: false, revive: false });
            yield* TestClock.adjust(Duration.seconds(6));
            assert.deepStrictEqual(yield* step(), { lost: false, revive: true });
            yield* TestClock.adjust(Duration.seconds(40));
            assert.deepStrictEqual(yield* step(), { lost: false, revive: true });
            yield* TestClock.adjust(Duration.seconds(10));
            assert.deepStrictEqual(yield* step(), { lost: false, revive: false });
            yield* TestClock.adjust(Duration.seconds(25));
            running = svc;
            assert.deepStrictEqual(yield* step(), { lost: false, revive: false });
            running = undefined;
            yield* TestClock.adjust(
              Duration.sum(REVIVAL_CHECK_INTERVAL, Duration.millis(1)),
            );
            assert.deepStrictEqual(yield* step(), { lost: false, revive: true });
          }),
      );
    },
  );

  it.effect(
    "multi-page wake dedup, async failure freeing sibling, and unanswered wakes across closed/open turns",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(
          DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-01T12:00:00Z")),
        );
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-wake-multi-" });
        const stateHome = path.join(dir, "state");

        const agySid = "agy-multi-1";
        const nudges: Array<string> = [];
        const failCbs: Array<(code: number, detail: string) => Effect.Effect<void>> =
          [];
        let liveTurnVal: LiveTurn | null = null;
        yield* Effect.gen(function* () {
          const sessions = yield* Sessions;
          const wake = yield* Wake;
          const pA = yield* initPage(path.join(dir, "a"));
          const pB = yield* initPage(path.join(dir, "b"));
          for (const p of [pA, pB]) {
            yield* claimSession(p, { id: agySid, harness: "antigravity" });
            yield* appendComment(p, `Comment on ${path.basename(p)}`);
          }
          yield* sessions.promptTurn(agySid, "t1");
          yield* sessions.closeTurn(agySid, { turnId: "t1" });

          yield* wake.wakeSession(agySid);
          assert.strictEqual(nudges.length, 1);
          assert.include(nudges[0]!, pA);
          const st1 = yield* sessions.readState(agySid);
          assert.strictEqual(
            st1?.nudgeBackoff?.[pageKeyOfCanonical(pA)]?.state,
            "nudged",
          );
          assert.isUndefined(st1?.nudgeBackoff?.[pageKeyOfCanonical(pB)]);
          assert.isFalse(yield* wake.wakePendingPage(pB));

          yield* TestClock.adjust(Duration.seconds(1));
          liveTurnVal = {
            state: "idle",
            since: DateTime.formatIso(yield* DateTime.now),
          };
          yield* failCbs[failCbs.length - 1]!(1, "transport down");
          yield* appendComment(pA, "Another on A");
          assert.isFalse(yield* wake.wakePendingPage(pA));
          assert.isTrue(yield* wake.wakePendingPage(pB));
          assert.include(nudges[1]!, pB);

          yield* TestClock.adjust(Duration.seconds(2));
          yield* sessions.promptTurn(agySid, "t2");
          yield* sessions.closeTurn(agySid, { turnId: "t2" });
          nudges.length = 0;
          const [sA] = yield* acceptEvent(pA, {
            kind: "comment",
            revision: 1,
            text: "Second A",
          });
          const [sB] = yield* acceptEvent(pB, {
            kind: "comment",
            revision: 1,
            text: "Second B",
          });
          assert.deepStrictEqual([sA, sB, nudges.length], [200, 200, 1]);
          assert.include(nudges[0]!, pA);
        }).pipe(
          Effect.provide(
            makeAgentTestLayer(envFor("antigravity", stateHome, agySid), {
              wrapHarnesses: harnessOverrides({
                liveTurn: () => Effect.sync(() => liveTurnVal),
                nudge: (line, opts) =>
                  Effect.sync(() => {
                    nudges.push(line());
                    if (opts?.onFailure) failCbs.push(opts.onFailure);
                    return true;
                  }),
              }),
            }),
          ),
        );

        for (const left of ["closed", "open"] as const) {
          const ccNudged: Array<string> = [];
          let reaches = true;
          const sid = `cc-unans-${left}`;
          const ccCfg = path.join(dir, `claude-${left}`);
          yield* Effect.gen(function* () {
            const wake = yield* Wake;
            const presence = yield* Presence;
            const page = yield* initPage(path.join(dir, `unans-${left}`));
            yield* claimSession(page, { id: sid });

            const claude = (status: string, loading = false) =>
              Effect.gen(function* () {
                yield* TestClock.adjust(
                  Duration.sum(HARNESS_CACHE_TTL, Duration.millis(10)),
                );
                yield* writeJsonFile(
                  path.join(ccCfg, "sessions", `${process.pid}.json`),
                  {
                    sessionId: sid,
                    pid: process.pid,
                    startedAt: yield* Clock.currentTimeMillis,
                    ...(!loading && { promptedAt: yield* Clock.currentTimeMillis }),
                    status,
                    statusUpdatedAt: yield* Clock.currentTimeMillis,
                  },
                );
                const live = yield* presence.liveFacts(
                  page,
                  yield* Claims.use((c) => c.read(page)),
                );
                yield* wake.wakeInterrupted(page, live);
                return live;
              });
            const comment = (text: string) =>
              TestClock.adjust(Duration.seconds(2)).pipe(
                Effect.andThen(
                  acceptEvent(page, { kind: "comment", revision: 1, text }),
                ),
                Effect.tap(([s]) => Effect.sync(() => assert.strictEqual(s, 200))),
              );

            yield* hook("claude-code", "UserPromptSubmit", sid);
            if (left === "closed") yield* hook("claude-code", "Stop", sid);
            yield* claude("idle");
            yield* comment("First.");
            assert.strictEqual(ccNudged.length, 1);
            assert.notInclude(ccNudged[0]!, "leaf wait");

            // The process that the wake started reads idle until it takes its prompt, which
            // can be after SUCCESSOR_SECONDS.
            yield* TestClock.adjust(Duration.seconds(10));
            const loading = yield* claude("idle", true);
            assert.isNull(loading.unanswered_wake);
            assert.isTrue(loading.input_wakes);
            yield* comment("Sent while wake on its way.");
            assert.strictEqual(ccNudged.length, 1);
            yield* claude("busy");
            yield* comment("Sent while Claude runs.");
            assert.strictEqual(ccNudged.length, 1);

            yield* claude("idle");
            assert.strictEqual(ccNudged.length, 2);
            assert.include(ccNudged[1]!, `\`leaf wait ${page}\` hands it to you`);
            assert.include(ccNudged[1]!, "“First.”");
            assert.include(ccNudged[1]!, "“Sent while wake on its way.”");

            yield* claude("busy");
            yield* claude("idle");
            assert.strictEqual(ccNudged.length, 2);

            yield* comment("Sent after both.");
            assert.strictEqual(ccNudged.length, 3);

            yield* claude("busy");
            yield* claude("idle");
            reaches = false;
            yield* comment("Sent where Leaf's hooks never ran.");
            assert.strictEqual(ccNudged.length, 4);
            assert.strictEqual(ccNudged[3]!.split("leaf wait").length - 1, 1);
          }).pipe(
            Effect.provide(
              makeAgentTestLayer(
                envFor("claude-code", stateHome, sid, {
                  CLAUDE_CONFIG_DIR: ccCfg,
                  LEAF_DELIVERS: String(process.pid),
                }),
                {
                  wrapHarnesses: harnessOverrides({
                    nudge: (line) => Effect.sync(() => (ccNudged.push(line()), true)),
                    inputReaches: () => Effect.sync(() => reaches),
                  }),
                },
              ),
            ),
          );
        }
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.effect(
    "a closed terminal is woken for a comment its agent never had, and not for what it left",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-wake-closed-" });
        const sid = "cc-closed";
        const saved = path.join(dir, `${sid}.jsonl`);
        const nudges: Array<string> = [];
        yield* Effect.gen(function* () {
          const claims = yield* Claims;
          const sessions = yield* Sessions;
          const wake = yield* Wake;
          const delivery = yield* Delivery;
          const page = yield* initPage(path.join(dir, "page"));
          yield* claimSession(page, { id: sid });
          const other = { name: "claude-code", session: "cc-other" } as const;
          const refused = yield* claims.refuseHeld(page, other).pipe(Effect.flip);
          assert.include(refused.message, "is held by session");
          yield* fs.writeFileString(saved, "{}\n");
          yield* sessions.recordTranscript(yield* sessions.promptTurn(sid), saved, dir);
          const taken = yield* appendComment(page, "Taken by the turn.");
          const unbegun = yield* appendComment(page, "Taken, and not begun.");
          yield* withPageTransaction(page, {}, (t) =>
            delivery
              .recordPickup(t, [taken, unbegun], { phase: "opened", session: sid })
              .pipe(Effect.andThen(delivery.recordAck(t, unbegun.seq))),
          );

          yield* withPageTransaction(page, {}, (t) =>
            t.appendAdmitted({
              kind: "task_status",
              author: "agent",
              session: sid,
              item: taken.id,
              state: "running",
              detail: "Looking",
            }),
          );
          const inHand = Effect.gen(function* () {
            const reading = yield* (yield* Presence).readWork(
              page,
              yield* readEvents(page),
            );
            const { activity, answers } = reading.work;
            return [activity, ...answers].map(({ state, reason }) => [state, reason]);
          });
          assert.deepStrictEqual((yield* inHand).slice(0, 2), [
            ["running", null],
            ["running", null],
          ]);

          yield* TestClock.adjust("1 second");
          yield* sessions.endHarnessInstance(sid);
          // What the process had in hand stopped with it, and the page says so.
          assert.deepStrictEqual(
            yield* inHand,
            ["the page", taken, unbegun].map(() => ["stalled", "stopped"]),
          );
          const holder = yield* claims.holder(page);
          assert.deepStrictEqual(holder?.session?.owner, { kind: "conversation" });
          // Another conversation may serve the page now, which takes it.
          yield* claims.refuseHeld(page, other);
          yield* wake.wakeSession(sid);
          yield* withPageTransaction(page, {}, (t) =>
            t.appendAdmitted({
              kind: "error",
              author: "page",
              revision: 1,
              text: "a script on the page threw",
            }),
          );
          yield* wake.wakeSession(sid);
          assert.deepStrictEqual(nudges, []);

          // The process may run on with another session, so its watch leaves the comment.
          const since = yield* appendComment(page, "Written since.");
          const harness = (yield* (yield* Harnesses).fromEnv)!;
          assert.isNull(
            yield* watchBetweenTurns(harness, {
              hook_event_name: "Stop",
              session_id: sid,
            }),
          );
          assert.strictEqual(nudges.length, 1);
          assert.include(nudges[0]!, "Written since.");

          // What comes as a run finishes starts the next once its process has gone.
          const closed = {
            listening: false,
            live_turn: null,
            session_alive: true,
            session_open: false,
          } as const;
          yield* sessions.promptTurn(sid);
          const last = yield* appendComment(page, "Written as it finished.");
          yield* sessions.endHarnessInstance(sid);
          assert.isTrue(yield* wake.wakeInterrupted(page, closed));
          assert.strictEqual(nudges.length, 2);

          // A run that couldn't reach the model took the comment, so the page says why.
          yield* sessions.promptTurn(sid);
          yield* withPageTransaction(page, {}, (t) =>
            delivery
              .recordPickup(t, [since, last], { phase: "opened", session: sid })
              .pipe(Effect.andThen(delivery.recordAck(t, last.seq))),
          );
          const said = {
            type: "assistant",
            timestamp: DateTime.formatIso(yield* DateTime.now),
            isApiErrorMessage: true,
            error: "rate_limit",
            message: {
              model: "<synthetic>",
              content: [{ type: "text", text: "Limit" }],
            },
          };
          yield* fs.writeFileString(saved, `${JSON.stringify(said)}\n`);
          yield* sessions.endHarnessInstance(sid);
          yield* wake.wakeInterrupted(page, closed);
          assert.strictEqual(nudges.length, 2);
          const failures = (yield* readEvents(page)).filter((e) => e.kind === "reply");
          // An earlier turn took the first comment.
          assert.deepStrictEqual(
            failures.map((e) => [e.responds, e.failure]),
            [since, last].map(({ id }) => [id, "rate_limit"]),
          );
          assert.include(String(failures[0]?.text), "couldn’t answer: Limit");

          // Runs that end without taking a comment stop at some point, and the page says so.
          yield* fs.writeFileString(saved, "{}\n");
          yield* appendComment(page, "Never taken.");
          const presence = Effect.gen(function* () {
            const events = yield* readEvents(page);
            const reading = yield* (yield* Presence).readWork(page, events);
            return reading.work.activity.presence;
          });
          for (let run = 0; run < MAX_WAKE_ATTEMPTS; run++) {
            assert.strictEqual(yield* presence, "here");
            assert.isTrue(yield* wake.wakeInterrupted(page, closed));
            yield* TestClock.adjust("1 second");
            yield* sessions.promptTurn(sid);
            yield* sessions.endHarnessInstance(sid);
          }
          assert.isFalse(yield* wake.wakeInterrupted(page, closed));
          assert.strictEqual(yield* presence, "away");
          nudges.length = 1;

          // A process that dies in a turn leaves the turn open.
          yield* sessions.promptTurn(sid);
          yield* appendComment(page, "Written after a crash.");
          yield* wake.wakeSession(sid);
          assert.strictEqual(nudges.length, 2);

          // Claude Code has moved the file by the time it ends a session in a worktree.
          const moved = path.join(dir, "moved.jsonl");
          yield* fs.rename(saved, moved);
          yield* sessions.endHarnessInstance(sid, { transcriptPath: moved });
          assert.isNotNull(yield* claims.holder(page));

          // Once its saved conversation is gone, nothing can reopen it.
          yield* fs.remove(moved);
          assert.isNull(yield* claims.holder(page));
        }).pipe(
          Effect.provide(
            makeAgentTestLayer(
              envFor("claude-code", path.join(dir, "state"), sid, {
                CLAUDE_CONFIG_DIR: path.join(dir, "claude"),
              }),
              {
                wrapHarnesses: harnessOverrides({
                  nudge: (line) => Effect.sync(() => (nudges.push(line()), true)),
                }),
              },
            ),
          ),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "a closed terminal reopens in its own folder, and the page says when that fails",
    () => {
      const sid = "cc-folder";
      const startedIn: Array<string | undefined> = [];
      const cannotStart = ChildProcessSpawner.make((command) =>
        Effect.suspend(() => {
          if (command._tag === "StandardCommand") startedIn.push(command.options.cwd);
          return Effect.fail(
            PlatformError.systemError({
              _tag: "NotFound",
              module: "ChildProcess",
              method: "spawn",
            }),
          );
        }),
      );
      return Effect.gen(function* () {
        const { fs, at } = yield* Workspace;
        const project = at("project");
        const running = at("claude/sessions/1.json");
        const saved = at(`${sid}.jsonl`);
        const sessions = yield* Sessions;
        const harnesses = yield* Harnesses;
        const page = yield* initPage(at("page"));
        yield* fs.makeDirectory(project);
        yield* fs.writeFileString(saved, "{}\n");
        yield* writeJsonFile(running, {
          sessionId: sid,
          pid: process.pid,
          cwd: project,
        });
        // Its last command on the page ran in another folder.
        yield* claimSession(page, { id: sid, cwd: at("elsewhere") });
        yield* harnesses.reconcileTurn(
          (yield* harnesses.fromEnv)!,
          { hook_event_name: "UserPromptSubmit", transcript_path: saved },
          yield* sessions.promptTurn(sid),
        );
        yield* sessions.endHarnessInstance(sid);
        yield* fs.remove(running);

        const reading = Effect.gen(function* () {
          const { activity } = (yield* (yield* Presence).readWork(
            page,
            yield* readEvents(page),
          )).work;
          return [activity.presence, activity.intervention];
        });
        yield* appendComment(page, "Ship on Monday?");
        assert.deepStrictEqual(yield* reading, ["here", null]);
        yield* (yield* Wake).wakeSession(sid);
        assert.deepStrictEqual(startedIn, [project]);
        yield* reading.pipe(
          Effect.repeat({ until: ([presence]) => presence === "away" }),
        );
        assert.deepStrictEqual(yield* reading, ["away", "nudge"]);
      }).pipe(
        Effect.provide(
          agentWorkspaceLayer({
            prefix: "leaf-wake-folder-",
            harness: "claude-code",
            sid,
            extraEnv: (dir, path) => ({ CLAUDE_CONFIG_DIR: path.join(dir, "claude") }),
            agentOpts: {
              spawner: Layer.succeed(
                ChildProcessSpawner.ChildProcessSpawner,
                cannotStart,
              ),
            },
          }),
        ),
      );
    },
  );

  it.effect(
    "sibling-page unanswered wakes, wake counting by unanswered input, and cmdWait as wake",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(
          DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-01T14:00:00Z")),
        );
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-wake-sib-" });
        const stateHome = path.join(dir, "state");

        for (const arrives of ["before", "during"] as const) {
          const sid = `sib-${arrives}`;
          let idleSince = DateTime.formatIso(yield* DateTime.now);
          const nudgedPages: Array<string> = [];
          let onNudge: (() => Effect.Effect<void>) | undefined;
          let first = "";
          let second = "";

          yield* Effect.gen(function* () {
            const sessions = yield* Sessions;
            const wake = yield* Wake;
            const ctx = yield* Effect.context<
              FileSystem.FileSystem | Path.Path | FileLock | RevisionCache
            >();
            first = yield* initPage(path.join(dir, `${arrives}-a`));
            second = yield* initPage(path.join(dir, `${arrives}-b`));
            yield* claimSession(first, { id: sid });
            yield* claimSession(second, { id: sid });
            yield* sessions.promptTurn(sid);
            yield* sessions.closeTurn(sid);
            const tick = TestClock.adjust(Duration.seconds(1)).pipe(
              Effect.andThen(DateTime.now),
              Effect.tap((t) => Effect.sync(() => (idleSince = DateTime.formatIso(t)))),
            );
            yield* tick;

            if (arrives === "before") yield* appendComment(second, "Shorten this.");
            else
              onNudge = () =>
                appendComment(second, "Shorten this.").pipe(
                  Effect.provideContext(ctx),
                  Effect.ignore,
                );
            yield* appendComment(first, "Shorten this.");
            assert.isTrue(yield* wake.wakePendingPage(first));
            assert.isFalse(yield* wake.wakePendingPage(second));

            yield* tick;
            assert.isTrue(yield* wake.wakePendingPage(second));
            yield* tick;
            assert.isFalse(yield* wake.wakePendingPage(first));
            assert.isFalse(yield* wake.wakePendingPage(second));
            assert.deepStrictEqual(nudgedPages, [first, second]);
          }).pipe(
            Effect.provide(
              makeAgentTestLayer(envFor("claude-code", stateHome, sid), {
                wrapHarnesses: harnessOverrides({
                  liveTurn: () =>
                    Effect.sync(() => ({ state: "idle" as const, since: idleSince })),
                  nudge: (line) =>
                    Effect.gen(function* () {
                      nudgedPages.push(line().includes(first) ? first : second);
                      if (onNudge) {
                        const fn = onNudge;
                        onNudge = undefined;
                        yield* fn();
                      }
                      return true;
                    }),
                }),
              }),
            ),
          );
        }

        const sid2 = "sib-count";
        let idleSince2 = DateTime.formatIso(yield* DateTime.now);
        const nudged2: Array<string> = [];
        yield* Effect.gen(function* () {
          const sessions = yield* Sessions;
          const wake = yield* Wake;
          const page = yield* initPage(path.join(dir, "count-p"));
          yield* fakeServing(page, { serverId: "srv-cnt" });
          yield* claimSession(page, { id: sid2 });
          yield* sessions.promptTurn(sid2);
          yield* sessions.closeTurn(sid2);
          yield* TestClock.adjust(Duration.seconds(1));
          idleSince2 = DateTime.formatIso(yield* DateTime.now);

          const waiting = yield* appendComment(page, "Waiting one.");
          const answered = yield* appendComment(page, "Answered one.");
          yield* withPageTransaction(page, {}, (t) =>
            t.appendAdmitted({
              kind: "reply",
              author: "agent",
              agent: "Claude",
              parent: answered.id,
              responds: answered.id,
              text: "Shortened.",
            }),
          );
          assert.isTrue(yield* wake.wakePendingPage(page));
          assert.strictEqual(
            inputWakes(yield* sessions.readState(sid2), page, waiting.id),
            1,
          );
          yield* TestClock.adjust(Duration.seconds(1));
          idleSince2 = DateTime.formatIso(yield* DateTime.now);
          assert.isFalse(yield* wake.wakePendingPage(page));
          assert.strictEqual(nudged2.length, 1);

          yield* appendComment(page, "Next for wait.");
          assert.strictEqual((yield* cmdWait(page)).exitCode, 0);
          assert.isFalse(yield* wake.wakePendingPage(page));
          assert.strictEqual(nudged2.length, 1);
        }).pipe(
          Effect.provide(
            makeAgentTestLayer(
              envFor("claude-code", stateHome, sid2, { LEAF_DELIVERS: undefined }),
              {
                wrapHarnesses: harnessOverrides({
                  liveTurn: () =>
                    Effect.sync(() => ({ state: "idle" as const, since: idleSince2 })),
                  nudge: (line) => Effect.sync(() => (nudged2.push(line()), true)),
                }),
              },
            ),
          ),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.effect(
    "deduplicates concurrent sibling wakes serialized under the session lock",
    () =>
      Effect.gen(function* () {
        const nudged: Array<string> = [];
        let idleSince = DateTime.formatIso(yield* DateTime.now);
        const inNudge = yield* Deferred.make<void>();
        const releaseNudge = yield* Deferred.make<void>();
        let holdFirst = false;
        const spy = yield* makeSpyFileLock;

        yield* withAgentEnv(
          {
            prefix: "leaf-wake-race-",
            sid: "sib-race",
            wrapFileLock: spy.wrapFileLock,
            harnessOverrides: {
              liveTurn: () =>
                Effect.sync(() => ({ state: "idle" as const, since: idleSince })),
              nudge: (line) =>
                Effect.gen(function* () {
                  nudged.push(line());
                  if (holdFirst) {
                    holdFirst = false;
                    yield* Deferred.succeed(inNudge, undefined);
                    yield* Deferred.await(releaseNudge);
                  }
                  return true;
                }),
            },
          },
          ({ dir, path }) =>
            Effect.gen(function* () {
              const sessions = yield* Sessions;
              const wake = yield* Wake;
              const pA = yield* initPage(path.join(dir, "race-a"));
              const pB = yield* initPage(path.join(dir, "race-b"));
              yield* claimSession(pA, { id: "sib-race" });
              yield* claimSession(pB, { id: "sib-race" });
              yield* sessions.promptTurn("sib-race");
              yield* sessions.closeTurn("sib-race");
              yield* TestClock.adjust(Duration.seconds(1));
              idleSince = DateTime.formatIso(yield* DateTime.now);

              yield* appendComment(pA, "Initial.");
              assert.isTrue(yield* wake.wakePendingPage(pA));
              yield* appendComment(pA, "Second A.");
              yield* appendComment(pB, "Second B.");
              yield* TestClock.adjust(Duration.seconds(1));
              idleSince = DateTime.formatIso(yield* DateTime.now);

              holdFirst = true;
              const fA = yield* Effect.forkChild(wake.wakePendingPage(pA));
              yield* Deferred.await(inNudge);
              // The second wake has read all it reads before it asks for the session's lock.
              spy.arm((yield* StateHome).sessionLockPath("sib-race"));
              const fB = yield* Effect.forkChild(wake.wakePendingPage(pB));
              yield* Deferred.await(spy.entered);
              yield* Deferred.succeed(releaseNudge, undefined);
              assert.deepStrictEqual(
                yield* Effect.all([Fiber.join(fA), Fiber.join(fB)]),
                [true, false],
              );
              assert.strictEqual(nudged.length, 2);
            }),
        );
      }),
  );
});
