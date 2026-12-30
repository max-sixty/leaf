/**
 * Contract tests for `leaf wait` and between-turn watches: unacknowledged
 * delivery stability, mid-work preservation, stopped/revived/vendored/ended
 * server handling, multi-page priority, paused hooks ack, Stop/Interrupt watch
 * gates, supersession, lease-probe handoff, and ownership handoff.
 */
import { assert, describe } from "@effect/vitest";
import {
  Clock,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Option,
  Path,
  Scope,
} from "effect";
import { TestClock } from "effect/testing";
import { cmdClaim, cmdClose, cmdStop } from "../pages/hosting";
import { FileLock } from "../platform/file-lock";
import { LOCK_NB, LOCK_SH, LOCK_UN } from "../platform/flock";
import { Leases, SERVER_LOCK, WAITER_LOCK } from "../platform/leases";
import { Posix } from "../platform/posix";
import { withActivatedPage } from "../records/activation";
import { acknowledged, readEvents } from "../records/events";
import { readObservations } from "../records/observations";
import { appendComment } from "../records/test-helpers";
import { withPageTransaction } from "../records/transaction";
import { PageServices, type ServiceRecord } from "../serving/service-record";
import { EVENTS_FILE, KERNEL_PROTOCOL } from "../storage/files";
import { renameSync, writeJsonFile as writeJson } from "../platform/fs-test-helpers";
import { StateHome } from "../storage/state-home";
import { Claims } from "./claims";
import {
  claimActive,
  claudeEnv,
  clockTest,
  deliverEvent,
  endInst,
  inClaude,
  liveTest,
  presenceOf,
  readClaim,
  readLife,
  receiveEvent,
  reviveServerControl,
  runWith,
  serveClaimed,
  watchHook,
  workOf,
  writeOldProtocol,
} from "./claims-wait-test-helpers";
import {
  createPage,
  fakeProcLayer,
  fakeServing as fakeServingBase,
  harnessOverrides,
  hookLines as hook,
  makeAgentTestLayer,
  writeServiceRecord,
} from "./test-helpers";
import { Delivery } from "./delivery";
import { Harnesses, type HarnessInstance } from "./harnesses/index";
import { type LiveTurn } from "./schemas";
import { ServerControl } from "./server-control";
import { isTurnClosed, isTurnOpen, Sessions, turnIdOf } from "./sessions";
import { Thread } from "./thread";
import {
  checkServerState,
  cmdWait,
  type CmdWaitResult,
  watchBetweenTurns,
} from "./watch";

const BOARD_HTML =
  '<!doctype html><html><head><title>Wait</title></head><body><main><p id="p1">Hello</p>' +
  '<lf-group id="g-choice" label="Pick"><lf-options id="choice"><lf-option id="opt-a">Option A</lf-option></lf-options></lf-group>' +
  '<lf-board id="b"><lf-column id="x" label="X"><lf-card id="c-card" label="Card">Card</lf-card></lf-column>' +
  '<lf-column id="y" label="Y"></lf-column></lf-board></main></body></html>';

const WORKER_REGISTRY = {
  "lf-worker-task": {
    description: "Worker status.",
    attributes: {
      properties: { status: { type: "string", enum: ["active", "review", "done"] } },
      required: ["status"],
    },
    content: "markup",
    verbs: { status: { writer: "agent", record: { kind: "value", attr: "status" } } },
    example: '<lf-worker-task id="t1" status="active">Task</lf-worker-task>',
    instructions: "Worker task.",
  },
};

const makePage = Effect.fnUntraced(function* (
  dir: string,
  name = "page",
  withWorker = false,
) {
  const html = withWorker
    ? BOARD_HTML.replace(
        "</main>",
        '<lf-worker-task id="t1" status="active">Task</lf-worker-task></main>',
      )
    : BOARD_HTML;
  const pageDir = yield* createPage(dir, html, name);
  if (withWorker) {
    const fs = yield* FileSystem.FileSystem;
    const p = yield* Path.Path;
    yield* fs.makeDirectory(p.join(pageDir, "page", "widgets"), { recursive: true });
    yield* writeJson(p.join(pageDir, "page", "registry.json"), WORKER_REGISTRY);
    yield* fs.writeFileString(
      p.join(pageDir, "page", "widgets", "lf-worker-task.js"),
      "export class LfWorkerTask extends HTMLElement {}\n",
    );
  }
  return pageDir;
});

const fakeServing = (
  pageDir: string,
  port: number,
  lifetime: "session" | "persistent" = "session",
) => fakeServingBase(pageDir, { serverId: "fixture-server", port, lifetime });

const silentWait = (pageDir?: string, maxPasses?: number) =>
  cmdWait(pageDir, maxPasses !== undefined ? { maxPasses } : undefined);

const firstBatch = (res: CmdWaitResult) => {
  const batch = (
    res.delivery!["batches"] as ReadonlyArray<Record<string, unknown>>
  )[0]!;
  return {
    ...batch,
    id: String(res.delivery!["id"]),
    page: String(batch["page"]),
    events: batch["events"] as ReadonlyArray<Record<string, unknown>>,
  };
};

const awaitUntil = <A, E, PE, PR>(
  fiber: Fiber.Fiber<A, E>,
  pred: Effect.Effect<boolean, PE, PR>,
) =>
  Effect.gen(function* () {
    while (!(yield* pred)) {
      assert.isUndefined(fiber.pollUnsafe());
      yield* Effect.sleep(Duration.millis(15));
    }
  });

const startTask = (pageDir: string, title: string, text: string) =>
  withPageTransaction(pageDir, {}, (txn) =>
    txn
      .appendAdmitted({
        kind: "task",
        author: "agent",
        agent: "Claude",
        session: "s1",
        subject: { kind: "page" },
        title,
        state: "running",
        detail: text,
      })
      .pipe(Effect.map(({ record }) => record)),
  );

describe("agents/wait contracts", () => {
  liveTest(
    "prints unacked input without pickup, repeats stable batches until ack, answers across delivery refs, and wakes on agent reports",
    "leaf-wait-batch-",
    function* ({ dir, st, fs, p }) {
      const page = yield* makePage(dir, "p1", true);

      yield* inClaude(st, undefined, function* () {
        const d = yield* Delivery;
        const th = yield* Thread;
        yield* fakeServing(page, 1, "persistent");
        yield* withActivatedPage(page, () => Effect.void);

        const c1 = yield* appendComment(page, "hi", "c1");
        const act = yield* withPageTransaction(page, {}, (txn) =>
          txn
            .appendAdmitted({
              kind: "action",
              author: "user",
              revision: 1,
              widget: "choice",
              verb: "choose",
              detail: { value: ["opt-a"] },
            })
            .pipe(Effect.map((r) => r.record)),
        );

        // Prints without acking or writing pickups; repeated wait keeps facts & mints a new ref.
        const w1 = yield* silentWait(page);
        assert.strictEqual(w1.exitCode, 0);
        const b1 = firstBatch(w1);
        assert.deepStrictEqual(
          b1.events.map((e) => e["kind"]),
          ["comment", "action"],
        );
        assert.strictEqual(acknowledged(yield* readEvents(page)), 0);
        assert.strictEqual((yield* presenceOf(page)).user_unacknowledged, 2);

        const b2 = firstBatch(yield* silentWait(page));
        assert.notStrictEqual(b2.id, b1.id);
        const firstRef = (b1.events[0]!["answer"] as { ref: string }).ref;
        const retryRef = (b2.events[0]!["answer"] as { ref: string }).ref;
        const stripRefs = (batch: typeof b1) => ({
          ...batch,
          id: "",
          events: batch.events.map((e) => {
            const ans = e["answer"] as Record<string, unknown> | undefined;
            return ans !== undefined ? { ...e, answer: { ...ans, ref: "" } } : e;
          }),
        });
        assert.deepStrictEqual(stripRefs(b2), stripRefs(b1));
        assert.isFalse((yield* readEvents(page)).some((e) => e.kind === "pickup"));

        // Newcomer grows unacked batch; idempotent double ack leaves only c2.
        const c2 = yield* appendComment(page, "later", "c2");
        assert.deepStrictEqual(
          firstBatch(yield* silentWait(page)).events.map((e) => e["id"]),
          [c1.id, act.id, c2.id],
        );
        yield* d.cmdDeliveryAck(b1.id);
        yield* d.cmdDeliveryAck(b1.id);
        assert.strictEqual(acknowledged(yield* readEvents(page)), act.seq);
        assert.strictEqual((yield* presenceOf(page)).user_unacknowledged, 1);

        // Progress via firstRef + idempotent `--done` via retryRef resolve c1 cleanly.
        assert.strictEqual(
          (yield* th.postAnswer(firstRef, { ephemeral: true, text: "Checking" }))[
            "parent"
          ],
          c1.id,
        );
        const done1 = yield* th.postAnswer(retryRef, { done: true, text: "Hello" });
        assert.strictEqual(done1["responds"], c1.id);
        assert.deepStrictEqual(
          yield* th.postAnswer(retryRef, { done: true, text: "Hello" }),
          done1,
        );
        const replies = (yield* readEvents(page)).filter(
          (e) =>
            e.kind === "reply" && e["responds"] === c1.id && e["failure"] === undefined,
        );
        assert.deepStrictEqual(replies, [done1]);

        // Second wait delivers c2; ack clears user_unacknowledged and writes seq-less pickups.
        const b3 = firstBatch(yield* silentWait(page));
        assert.deepStrictEqual(
          b3.events.map((e) => e["id"]),
          [c2.id],
        );
        yield* d.cmdDeliveryAck(b3.id);
        const prNow = yield* presenceOf(page);
        assert.strictEqual(prNow.user_unacknowledged, 0);
        assert.deepStrictEqual(prNow.handover, {});
        const pickups = (yield* readEvents(page)).filter((e) => e.kind === "pickup");
        assert.deepStrictEqual(
          pickups.map((e) => e["events"]),
          [[c1.id, act.id], [c2.id]],
        );
        for (const line of (yield* fs.readFileString(p.join(page, EVENTS_FILE)))
          .trim()
          .split("\n")) {
          const row = JSON.parse(line) as Record<string, unknown>;
          if (row["kind"] === "pickup") assert.isUndefined(row["seq"]);
        }

        // Agent worker report keeps user_unacknowledged === 0 yet wakes cmdWait.
        yield* withPageTransaction(page, {}, (txn) =>
          txn.appendAdmitted({
            kind: "report",
            author: "agent",
            agent: "Indexer",
            session: "worker-1",
            widget: "t1",
            verb: "status",
            detail: { value: "review" },
            revision: 1,
          }),
        );
        assert.strictEqual((yield* presenceOf(page)).user_unacknowledged, 0);
        assert.deepStrictEqual(
          firstBatch(yield* silentWait(page)).events.map((e) => [
            e["kind"],
            e["agent"],
          ]),
          [["report", "Indexer"]],
        );
      });
    },
  );

  liveTest(
    "preserves running work on immediate delivery, writes one handover on blocking wait (skipping closed sibling & bare shell)",
    "leaf-wait-hand-",
    function* ({ dir, st, p }) {
      const [midWork, held, closed, unclaimed] = yield* Effect.all([
        makePage(dir, "mid-work"),
        makePage(dir, "held"),
        makePage(dir, "closed"),
        makePage(dir, "unclaimed"),
      ]);

      yield* inClaude(st, "s1", function* () {
        const c = yield* Claims;
        yield* serveClaimed(midWork, 1);
        const task = yield* startTask(midWork, "Suite", "running the browser suite");
        const beforeHandover = (yield* presenceOf(midWork)).handover;
        yield* appendComment(midWork, "one more thing", "c1");
        assert.strictEqual((yield* silentWait(midWork)).exitCode, 0);
        assert.deepStrictEqual((yield* presenceOf(midWork)).handover, beforeHandover);
        const own = (yield* workOf(midWork)).work.activity.own_tasks;
        assert.strictEqual(own[0]?.id, task.id);
        assert.strictEqual(own[0]?.start?.text, "running the browser suite");
        yield* c.remove(midWork);

        yield* serveClaimed(held, 2);
        yield* serveClaimed(closed, 3, true);
        yield* c.remove(closed);
        const closedBefore = yield* readEvents(closed);
        yield* startTask(held, "Draft", "drafting reply");

        const waiter = yield* Effect.forkChild(silentWait());
        yield* awaitUntil(
          waiter,
          readEvents(held).pipe(
            Effect.map((es) => es.some((e) => e.kind === "handover")),
          ),
        );
        assert.notStrictEqual((yield* workOf(held)).work.activity.state, "running");
        assert.deepStrictEqual(yield* readEvents(closed), closedBefore);
        yield* appendComment(held, "next");
        assert.strictEqual((yield* Fiber.join(waiter)).exitCode, 0);
        assert.strictEqual(
          (yield* readEvents(held)).filter((e) => e.kind === "handover").length,
          1,
        );
      });

      yield* inClaude(st, undefined, function* () {
        const locks = yield* FileLock;
        yield* fakeServing(unclaimed, 4, "persistent");
        yield* withActivatedPage(unclaimed, () => Effect.void);
        const waiter = yield* Effect.forkChild(silentWait(unclaimed));
        yield* awaitUntil(waiter, locks.probeHeld(p.join(unclaimed, WAITER_LOCK)));
        assert.isFalse(
          (yield* readEvents(unclaimed)).some((e) => e.kind === "handover"),
        );
        yield* appendComment(unclaimed, "bare");
        assert.strictEqual((yield* Fiber.join(waiter)).exitCode, 0);
        assert.isFalse(
          (yield* readEvents(unclaimed)).some((e) => e.kind === "handover"),
        );
      });
    },
  );

  liveTest(
    "handles stopped servers, never-served watch logging, revival backoff, delayed stop vs revival, other-Leaf vendored pages, and SessionEnd overtaking revival",
    "leaf-wait-srv-",
    function* ({ dir, st, p }) {
      // 1. Stopped (disabled) server neither revives nor ends cmdWait; closing claim ends wait.
      const stoppedPage = yield* makePage(dir, "stopped");
      let reviveCalled = 0;
      const failOnRevive = Layer.succeed(
        ServerControl,
        ServerControl.of({
          revive: () => Effect.sync(() => ((reviveCalled += 1), undefined)),
          moveServer: () => Effect.void,
        }),
      );
      yield* inClaude(
        st,
        "s-stop",
        function* () {
          yield* writeServiceRecord(stoppedPage, 41111, { lifetime: "persistent" });
          assert.isFalse(yield* cmdStop(stoppedPage));
          yield* cmdClaim(stoppedPage);
          assert.deepStrictEqual((yield* silentWait(stoppedPage, 1)).findings, []);
          assert.strictEqual(reviveCalled, 0);
          yield* cmdClose(stoppedPage);
          const afterClose = yield* silentWait(stoppedPage);
          assert.strictEqual(afterClose.exitCode, 2);
          assert.include(
            afterClose.findings[0]?.text ?? "",
            "this session doesn't hold it",
          );
        },
        { serverControl: failOnRevive },
      );

      // 2. Never-served page on session wait ends cleanly, and watchBetweenTurns logs `ended: "server-down"`.
      const neverPage = yield* makePage(dir, "never-served");
      yield* inClaude(p.join(dir, "st-never"), "s-never", function* () {
        yield* cmdClaim(neverPage);
        const res = yield* silentWait(undefined, 1);
        assert.strictEqual(res.exitCode, 2);
        assert.include(
          res.findings[0]?.text ?? "",
          `restart it with \`leaf server start ${neverPage}\``,
        );
        const h = (yield* Harnesses.use((hs) => hs.fromEnv))!;
        assert.isNull(
          yield* watchBetweenTurns(h, { hook_event_name: "Stop" }, { maxPasses: 1 }),
        );
        assert.strictEqual(
          (yield* readObservations(neverPage, { types: ["watch"] })).at(-1)?.["ended"],
          "server-down",
        );
      });

      // 3. checkServerState backoff clamps between 5s and 30s across repeated deaths (#11700).
      const srvRec: ServiceRecord = {
        host: "127.0.0.1",
        bind: "127.0.0.1",
        port: 8000,
        enabled: true,
        lifetime: "session",
        runtime: {},
        serverId: "s1",
      };
      let monoMs = 1_000;
      const baseClock = yield* Clock.clockWith(Effect.succeed);
      const stepClock = Layer.succeed(Clock.Clock, {
        ...baseClock,
        monotonicTimeNanosUnsafe: () => BigInt(monoMs) * 1_000_000n,
        monotonicTimeNanos: Effect.sync(() => BigInt(monoMs) * 1_000_000n),
      });
      yield* Effect.gen(function* () {
        const ps = {
          ...(yield* PageServices),
          readService: () => Effect.succeed(srvRec),
          runningServer: () => Effect.undefined,
        };
        const servers = new Map();
        const steps = [
          [1_000, true],
          [5_000, false],
          [13_000, true],
          [24_000, false],
          [101_000, true],
          [130_000, false],
          [132_000, true],
        ] as const;
        for (const [atMs, expectRevive] of steps) {
          monoMs = atMs;
          assert.strictEqual(
            (yield* checkServerState("/p", servers, ps)).revive,
            expectRevive,
            `at ${atMs}ms`,
          );
        }
        // Background watchers (`graceFirstLook: true`) and in-flight `starting-` starts
        // wait one interval before reviving, then revive on the next due look.
        const graceServers = new Map();
        monoMs = 1_000;
        assert.isFalse(
          (yield* checkServerState("/g", graceServers, ps, { graceFirstLook: true }))
            .revive,
        );
        monoMs = 7_000;
        assert.isTrue(
          (yield* checkServerState("/g", graceServers, ps, { graceFirstLook: true }))
            .revive,
        );
        const startingPs = {
          ...ps,
          readService: () => Effect.succeed({ ...srvRec, serverId: "starting-s1" }),
        };
        const startingServers = new Map();
        monoMs = 1_000;
        assert.isFalse(
          (yield* checkServerState("/s", startingServers, startingPs)).revive,
        );
        monoMs = 7_000;
        assert.isTrue(
          (yield* checkServerState("/s", startingServers, startingPs)).revive,
        );
      }).pipe(
        Effect.provide(Layer.merge(makeAgentTestLayer(claudeEnv(st)), stepClock)),
      );

      // 4. Delayed revival cannot cross explicit `cmdStop`: service stays disabled and cmdWait stays live.
      const raceStopPage = yield* makePage(dir, "race-stop");
      const stopRace = {
        entered: yield* Deferred.make<void>(),
        release: yield* Deferred.make<void>(),
      };
      yield* inClaude(
        st,
        undefined,
        function* () {
          yield* writeServiceRecord(raceStopPage, 41222);
          const waiting = yield* Effect.forkChild(silentWait(raceStopPage, 1));
          yield* Deferred.await(stopRace.entered);
          assert.isFalse(yield* cmdStop(raceStopPage));
          yield* Deferred.succeed(stopRace.release, undefined);
          assert.deepStrictEqual((yield* Fiber.join(waiting)).findings, []);
          assert.strictEqual(
            (yield* PageServices.use((s) => s.readService(raceStopPage)))?.enabled,
            false,
          );
          assert.isFalse(
            yield* FileLock.use((l) => l.probeHeld(p.join(raceStopPage, SERVER_LOCK))),
          );
        },
        { serverControl: reviveServerControl(stopRace) },
      );

      // 5. Wait does NOT revive a page another Leaf vendored at another protocol.
      const foreignProtoPage = yield* makePage(dir, "foreign-proto");
      yield* inClaude(
        st,
        "s-proto",
        function* () {
          yield* cmdClaim(foreignProtoPage);
          yield* writeServiceRecord(foreignProtoPage, 41223);
          yield* writeOldProtocol(foreignProtoPage);
          const refused = yield* silentWait(foreignProtoPage, 1);
          assert.strictEqual(refused.exitCode, 2);
          const texts = refused.findings.map((f) => f.text).join("\n");
          assert.include(texts, `leaf page init ${foreignProtoPage}`);
          assert.notInclude(texts, "server was down; restarted");
          assert.isUndefined(
            yield* PageServices.use((s) => s.runningServer(foreignProtoPage)),
          );
        },
        { serverControl: reviveServerControl() },
      );

      // 6. SessionEnd overtaking a wait's stale live-page snapshot prevents server revival.
      const sePage = yield* makePage(dir, "se-race");
      const seRace = {
        entered: yield* Deferred.make<void>(),
        release: yield* Deferred.make<void>(),
      };
      yield* inClaude(
        p.join(dir, "se-state"),
        "s1",
        function* () {
          yield* cmdClaim(sePage);
          yield* writeServiceRecord(sePage, 41224);
          const waiter = yield* Effect.forkChild(silentWait(sePage));
          yield* Deferred.await(seRace.entered);
          yield* endInst("s1");
          yield* Deferred.succeed(seRace.release, undefined);
          const res = yield* Fiber.join(waiter);
          assert.strictEqual(res.exitCode, 2);
          assert.isTrue(
            res.findings.some((f) => f.text.includes("this session doesn't hold it")),
          );
          assert.isFalse(yield* claimActive(sePage));
          assert.isUndefined(yield* PageServices.use((s) => s.runningServer(sePage)));
          assert.deepStrictEqual((yield* presenceOf(sePage)).handover, {});
        },
        { serverControl: reviveServerControl(seRace) },
      );
    },
    { tags: ["integration"] },
  );

  liveTest(
    "watches all held pages (including mid-wait joiners and undeclared siblings), prioritizes named page, and enforces bare-shell / unknown-harness / foreign-owner boundaries",
    "leaf-wait-multi-",
    function* ({ dir, st }) {
      const [pageA, pageB, joined] = yield* Effect.all([
        makePage(dir, "a-copy"),
        makePage(dir, "b-main"),
        makePage(dir, "c-joined"),
      ]);

      yield* inClaude(st, "s-multi", function* () {
        const c = yield* Claims;
        const d = yield* Delivery;
        for (const [idx, pg] of [pageA, pageB, joined].entries()) {
          yield* fakeServing(pg, idx + 1);
          yield* withActivatedPage(pg, () => Effect.void);
        }

        // Empty session matches exact retired snapshot text.
        const empty = yield* silentWait();
        assert.strictEqual(empty.exitCode, 2);
        assert.strictEqual(
          empty.findings[0]?.text,
          "nothing to watch: no page named and none claimed by this session",
        );

        // Undeclared sibling `a-copy` sorts ahead of `b-main`; unnamed wait skips it and delivers `b-main`.
        yield* cmdClaim(pageA);
        yield* cmdClaim(pageB, { alongside: true });
        yield* Sessions.use((s) =>
          s.recordHookSeen("s-multi").pipe(Effect.andThen(s.promptTurn("s-multi"))),
        );
        const comment = yield* appendComment(pageB, "still there?");
        const b = firstBatch(yield* silentWait());
        assert.strictEqual(b.page, pageB);
        assert.strictEqual(b.events[0]!["id"], comment.id);
        const copyAct = (yield* workOf(pageA)).work.activity;
        assert.strictEqual(copyAct.presence, "here");
        assert.strictEqual(copyAct.state, "idle");

        // Named page priority, then mid-wait newly claimed page joining running wait.
        yield* appendComment(pageA, "from A");
        for (const target of [pageB, pageA])
          assert.strictEqual(firstBatch(yield* silentWait(target)).page, target);
        for (const pg of [pageA, pageB])
          yield* d.cmdDeliveryAck(firstBatch(yield* silentWait(pg)).id);

        const runningWait = yield* Effect.forkChild(silentWait());
        yield* awaitUntil(
          runningWait,
          readEvents(pageA).pipe(
            Effect.map((es) => es.some((e) => e.kind === "handover")),
          ),
        );
        yield* cmdClaim(joined, { alongside: true });
        yield* appendComment(joined, "joined mid-wait");
        assert.strictEqual(firstBatch(yield* Fiber.join(runningWait)).page, joined);

        for (const pg of [pageA, pageB, joined]) yield* c.remove(pg);
        assert.strictEqual((yield* silentWait()).exitCode, 2);
      });

      const [barePage, foreignPage] = yield* Effect.all([
        makePage(dir, "bare"),
        makePage(dir, "foreign"),
      ]);
      yield* inClaude(st, undefined, function* () {
        yield* fakeServing(barePage, 4, "persistent");
        yield* fakeServing(foreignPage, 5, "persistent");
        yield* withActivatedPage(barePage, () => Effect.void);
        yield* withActivatedPage(foreignPage, () => Effect.void);
        yield* appendComment(barePage, "bare input");
        assert.strictEqual((yield* silentWait(barePage)).exitCode, 0);
        assert.isNull(yield* readClaim(barePage));

        const s1 = yield* Sessions.use((s) =>
          s.ensure("s1", { kind: "pid", pid: process.pid }),
        );
        yield* Claims.use((c) =>
          c.publish(foreignPage, {
            page: foreignPage,
            ts: DateTime.makeUnsafe("2026-12-24T00:00:00Z"),
            id: "s1",
            generation: s1.generation,
            acquisition: "acq-unk",
            harness: "a-harness-a-later-leaf-named",
            agent: "Future",
            cwd: dir,
          }),
        );
        yield* appendComment(foreignPage, "private");
        const cursorBefore = acknowledged(yield* readEvents(foreignPage));
        assert.strictEqual((yield* silentWait()).exitCode, 2);
        const bareOnUnk = yield* silentWait(foreignPage);
        assert.strictEqual(bareOnUnk.exitCode, 2);
        assert.include(
          bareOnUnk.findings[0]?.text ?? "",
          "session s1 holds it, and this command runs outside any agent session",
        );
        assert.strictEqual(acknowledged(yield* readEvents(foreignPage)), cursorBefore);
      });
      yield* inClaude(st, "s2", function* () {
        const observed = yield* silentWait(foreignPage);
        assert.strictEqual(observed.exitCode, 2);
        assert.include(observed.findings[0]?.text ?? "", "doesn't hold it");
        assert.strictEqual((yield* readClaim(foreignPage))?.claim.id, "s1");
      });
    },
  );

  liveTest(
    "acknowledges waits when hooks pause or stop, and hands a new owner the predecessor's unanswered update",
    "leaf-wait-ack-",
    function* ({ dir, st }) {
      // 1. Paused hooks-module ack: closed turn refuses ack with LEAF_DELIVERS set, succeeds when paused.
      const pausePage = yield* makePage(dir, "pause");
      let pausedId = "";
      yield* inClaude(
        st,
        "s-pause",
        function* () {
          const s = yield* Sessions;
          yield* serveClaimed(pausePage, 1);
          yield* s.promptTurn("s-pause", "prompt");
          yield* s.closeTurn("s-pause", { turnId: "prompt" });
          yield* appendComment(pausePage, "hi");
          pausedId = firstBatch(yield* silentWait(pausePage)).id;
          const err = yield* Delivery.use((d) => d.cmdDeliveryAck(pausedId)).pipe(
            Effect.flip,
          );
          assert.include(err.message, "receiving provider turn has ended");
        },
        { extra: { LEAF_DELIVERS: String(process.pid) } },
      );
      yield* inClaude(st, "s-pause", function* () {
        const d = yield* Delivery;
        yield* d.cmdDeliveryAck(pausedId);
        assert.deepStrictEqual(
          yield* withPageTransaction(pausePage, {}, (txn) => d.deliverable(txn)),
          [],
        );
      });

      // 2. Explicit wait still delivers & opens a fresh turn even after hooks ran and then stopped.
      const unhookedPage = yield* makePage(dir, "unhooked");
      yield* inClaude(st, "unhooked", function* () {
        const s = yield* Sessions;
        const d = yield* Delivery;
        yield* serveClaimed(unhookedPage, 2);
        const first = yield* appendComment(unhookedPage, "first");
        const w1 = yield* silentWait(unhookedPage);
        const b1 = firstBatch(w1);
        assert.include(
          String(w1.delivery!["acknowledge"]),
          `leaf delivery ack ${b1.id}`,
        );
        assert.include(String(w1.delivery!["acknowledge"]), "`leaf wait");
        assert.strictEqual(b1.events[0]!["id"], first.id);
        yield* d.cmdDeliveryAck(b1.id);

        yield* runWith(
          claudeEnv(st, "unhooked", { LEAF_DELIVERS: String(process.pid) }),
          hook("claude-code", "UserPromptSubmit", "unhooked"),
        );
        assert.isTrue((yield* s.readState("unhooked"))?.hooksRan);
        yield* s.closeTurn("unhooked");
        const prevTurn = turnIdOf(yield* s.readLifecycle("unhooked"));

        const second = yield* appendComment(unhookedPage, "second");
        const b2 = firstBatch(yield* silentWait(unhookedPage));
        assert.strictEqual(b2.events[0]!["id"], second.id);
        assert.strictEqual((yield* presenceOf(unhookedPage)).user_unacknowledged, 1);
        yield* d.cmdDeliveryAck(b2.id);
        assert.strictEqual((yield* presenceOf(unhookedPage)).user_unacknowledged, 0);
        const obs = yield* s.readLifecycle("unhooked");
        assert.isTrue(isTurnOpen(obs));
        assert.notStrictEqual(turnIdOf(obs), prevTurn);
        yield* s.endHarnessInstance("unhooked");
        assert.isUndefined((yield* s.readState("unhooked"))?.hooksRan);
      });

      // 3. New owner inherits predecessor's received-but-unanswered update with a fresh answer.ref.
      const inheritPage = yield* makePage(dir, "inherit");
      let staleRef = "";
      let askedId = "";
      yield* inClaude(st, undefined, function* () {
        const c = yield* Claims;
        yield* fakeServing(inheritPage, 3);
        yield* withActivatedPage(inheritPage, () => Effect.void);
        const prior: HarnessInstance = {
          name: "embedded",
          session: "prior",
          agent: "Prior",
          appServerPid: process.pid,
        };
        yield* c.publish(inheritPage, yield* c.prepare(prior, inheritPage, dir));
        yield* Sessions.use((s) => s.openTurn("prior"));
        const asked = yield* appendComment(inheritPage, "why here?");
        askedId = asked.id;
        const rec = yield* deliverEvent(inheritPage, "prior", asked);
        staleRef = (rec.batches[0]!.events[0]!["answer"] as { ref: string }).ref;
      });
      yield* inClaude(st, "new-owner", function* () {
        const d = yield* Delivery;
        const th = yield* Thread;
        yield* fakeServing(inheritPage, 3);
        yield* cmdClaim(inheritPage);
        const staleErr = yield* th
          .postAnswer(staleRef, { done: true, text: "Here." })
          .pipe(Effect.flip);
        assert.include(staleErr.message, "delivered to no longer holds");
        const b = firstBatch(yield* silentWait(inheritPage));
        assert.strictEqual(b.events[0]!["id"], askedId);
        yield* d.cmdDeliveryAck(b.id);
        assert.deepStrictEqual(
          yield* withPageTransaction(inheritPage, {}, (txn) => d.deliverable(txn)),
          [],
        );
        yield* th.postAnswer((b.events[0]!["answer"] as { ref: string }).ref, {
          done: true,
          text: "Here.",
        });
        assert.deepStrictEqual((yield* workOf(inheritPage)).work.answers, []);
      });
    },
  );

  liveTest(
    "drives Stop/Interrupt watch gates, later-turn handoff, mid-pass supersession, lease-probe handoff, and answered-unreceived suppression",
    "leaf-wait-watch-",
    function* ({ dir, p }) {
      // 1. watchesBetweenTurns argv matrix for Claude Code `-p` / `--input-format stream-json`.
      for (const [argv, expected] of [
        [["claude", "-p", "hello"], false],
        [["claude", "-p", "hello", "--output-format", "stream-json"], false],
        [["claude", "-p", "--input-format", "stream-json"], true],
      ] as const) {
        const proc = fakeProcLayer({
          ancestry: [{ pid: process.pid, name: "claude" }],
          alivePids: new Set([process.pid]),
          argvByPid: { [process.pid]: argv },
        });
        const got = yield* runWith(
          claudeEnv(dir, "s-argv"),
          Harnesses.use((hs) =>
            hs.fromEnv.pipe(Effect.flatMap((h) => hs.watchesBetweenTurns(h!))),
          ),
          { proc },
        );
        assert.strictEqual(got, expected, argv.join(" "));
      }

      // 2. Lease probe reads through an atomic inode handoff (`newerEnds: false | true`).
      for (const newerEnds of [false, true]) {
        const leasePath = p.join(dir, `handoff-${String(newerEnds)}`);
        const stagedPath = `${leasePath}.next`;
        const realPosix = yield* Posix.use(Effect.succeed).pipe(
          Effect.provide(Posix.layer),
        );
        const [dispScope, newScope] = [yield* Scope.make(), yield* Scope.make()];
        let handedOff = false;
        const baseLocks = yield* FileLock.use(Effect.succeed).pipe(
          Effect.provide(FileLock.layer),
        );
        const disp = yield* baseLocks
          .takeLease(leasePath)
          .pipe(Scope.provide(dispScope));
        const repl = yield* baseLocks
          .takeLease(stagedPath)
          .pipe(Scope.provide(newScope));
        const spyPosix = Layer.succeed(
          Posix,
          Posix.of({
            ...realPosix,
            flock: (fd, op) => {
              if (op === (LOCK_SH | LOCK_NB) && !handedOff) {
                handedOff = true;
                renameSync(stagedPath, leasePath);
                assert.strictEqual(
                  realPosix.flock(
                    Option.getOrThrow(newerEnds ? repl : disp).fd,
                    LOCK_UN,
                  ),
                  0,
                );
              }
              return realPosix.flock(fd, op);
            },
          }),
        );
        const probed = yield* FileLock.use((l) => l.probeHeld(leasePath)).pipe(
          Effect.provide(FileLock.layerNoDeps.pipe(Layer.provide(spyPosix))),
        );
        assert.strictEqual(probed, !newerEnds);
        yield* Scope.close(dispScope, Exit.void);
        yield* Scope.close(newScope, Exit.void);
      }

      // 3. Stop watch: pre-existing held until closeTurn, new arrival quotes user, mid-pass supersession, harness exit nudge.
      const watchPage = yield* makePage(dir, "watch-page");
      const nudged: Array<string> = [];
      let alive = true;
      yield* inClaude(
        p.join(dir, "watch-state"),
        "s1",
        function* () {
          const s = yield* Sessions;
          const leases = yield* Leases;
          const waitLease = (yield* StateHome).sessionLeasePath("s1", "wait");

          yield* serveClaimed(watchPage, 1);
          yield* s.recordHookSeen("s1");
          assert.isNull(yield* watchHook("Stop", "s-other"));

          const beforeTs = DateTime.formatIso(
            DateTime.subtract(yield* DateTime.now, { seconds: 1 }),
          );
          const beforeRec = yield* withPageTransaction(watchPage, {}, (txn) =>
            txn
              .appendAdmitted({
                kind: "comment",
                author: "user",
                revision: 1,
                text: "before",
                ts: beforeTs,
              })
              .pipe(Effect.map((r) => r.record)),
          );
          assert.isNull(yield* watchHook("Stop", "s1", 1));
          const watch1 = yield* Effect.forkChild(watchHook("Stop", "s1"));
          yield* awaitUntil(watch1, leases.leaseSpeaksHere(waitLease));
          yield* s.closeTurn("s1");
          assert.isTrue(
            (yield* Fiber.join(watch1))?.startsWith(`${watchPage} has new input`),
          );
          assert.isFalse(yield* leases.leaseSpeaksHere(waitLease));
          const obs = (yield* readObservations(watchPage, { types: ["watch"] })).at(-1);
          assert.strictEqual(obs?.["ended"], "woke");
          assert.strictEqual(obs?.["protocol"], KERNEL_PROTOCOL);

          yield* s.promptTurn("s1");
          yield* receiveEvent(watchPage, "s1", beforeRec);
          const watch2 = yield* Effect.forkChild(watchHook("Stop", "s1"));
          yield* awaitUntil(watch2, leases.leaseSpeaksHere(waitLease));
          yield* appendComment(watchPage, "after");
          assert.strictEqual(
            yield* Fiber.join(watch2),
            `${watchPage} has new input, which arrives with this message. The user wrote “after”`,
          );

          yield* s.promptTurn("s1");
          yield* s.closeTurn("s1");
          yield* appendComment(watchPage, "orphaned");
          alive = false;
          assert.isNull(yield* watchHook("Stop", "s1"));
          assert.isFalse(yield* leases.leaseSpeaksHere(waitLease));
          assert.isTrue(nudged.some((l) => l.includes(watchPage)));
          alive = true;
        },
        {
          wrapHarnesses: harnessOverrides({
            nudge: (line) => Effect.sync(() => (nudged.push(line()), true)),
            processRuns: () => Effect.sync(() => alive),
          }),
        },
      );

      // 3b. A watch superseded mid-pass returns null and leaves its input for the newer watch.
      const supPage = yield* makePage(dir, "sup-page");
      yield* inClaude(p.join(dir, "sup-state"), "s1", function* () {
        const s = yield* Sessions;
        const leases = yield* Leases;
        const waitLease = (yield* StateHome).sessionLeasePath("s1", "wait");
        yield* serveClaimed(supPage, 1);
        yield* s.recordHookSeen("s1");
        yield* s.closeTurn("s1");
        yield* appendComment(supPage, "race");

        const supScope = yield* Scope.make();
        const realDeliv = yield* Delivery;
        const h = (yield* Harnesses.use((hs) => hs.fromEnv))!;
        let intercepted = false;
        const supCheck = yield* watchBetweenTurns(
          h,
          { hook_event_name: "Stop", session_id: "s1" },
          { maxPasses: 1 },
        ).pipe(
          Effect.provideService(
            Delivery,
            Delivery.of({
              ...realDeliv,
              deliverable: (log, opts) => {
                intercepted = true;
                return leases
                  .supersede(waitLease)
                  .pipe(
                    Scope.provide(supScope),
                    Effect.ignore,
                    Effect.andThen(realDeliv.deliverable(log, opts)),
                  );
              },
            }),
          ),
        );
        assert.isTrue(intercepted);
        assert.isNull(supCheck);
        yield* Scope.close(supScope, Exit.void);
        assert.strictEqual(
          yield* watchBetweenTurns(
            h,
            { hook_event_name: "Stop", session_id: "s1" },
            { maxPasses: 1 },
          ),
          `${supPage} has new input, which arrives with this message. The user wrote “race”`,
        );
      });

      // 4. Later-turn handoff (`Stop` successor vs `Escape` idle wakeup).
      for (const ending of ["Stop", "Escape"] as const) {
        const ltPage = yield* makePage(dir, `ltp-${ending}`);
        let live: LiveTurn = {
          state: "busy",
          since: DateTime.formatIso(yield* DateTime.now),
        };
        const asked = yield* Deferred.make<void>();
        yield* inClaude(
          p.join(dir, `lt-${ending}`),
          "s1",
          function* () {
            const s = yield* Sessions;
            const leases = yield* Leases;
            const waitLease = (yield* StateHome).sessionLeasePath("s1", "wait");
            yield* serveClaimed(ltPage, 1);
            yield* s.recordHookSeen("s1");
            yield* s.closeTurn("s1");

            const earlier = yield* Effect.forkChild(watchHook("Stop", "s1"));
            yield* awaitUntil(earlier, leases.leaseSpeaksHere(waitLease));
            yield* s.promptTurn("s1");
            yield* appendComment(ltPage, "during");
            yield* Deferred.await(asked);
            assert.isUndefined(earlier.pollUnsafe());

            if (ending === "Stop") {
              yield* s.closeTurn("s1");
              assert.isUndefined(earlier.pollUnsafe());
              assert.isTrue(
                (yield* watchHook("Stop", "s1"))?.startsWith(`${ltPage} has new input`),
              );
              assert.isNull(yield* Fiber.join(earlier));
            } else {
              live = { state: "idle", since: DateTime.formatIso(yield* DateTime.now) };
              yield* appendComment(ltPage, "after");
              assert.isTrue(
                (yield* Fiber.join(earlier))?.startsWith(`${ltPage} has new input`),
              );
            }
          },
          {
            wrapHarnesses: harnessOverrides({
              liveTurn: () =>
                Effect.sync(() => (Deferred.doneUnsafe(asked, Exit.void), live)),
            }),
          },
        );
      }

      // 5. Interrupt watch: ignores received input, wakes on later/unreceived comment & error, respects #11784, suppresses answered/failed.
      const intPage = yield* makePage(dir, "int-page");
      yield* inClaude(p.join(dir, "int-state"), "s1", function* () {
        const s = yield* Sessions;
        const leases = yield* Leases;
        const waitLease = (yield* StateHome).sessionLeasePath("s1", "wait");
        yield* serveClaimed(intPage, 1);
        yield* s.recordHookSeen("s1");
        yield* s.promptTurn("s1");
        yield* receiveEvent(
          intPage,
          "s1",
          yield* appendComment(intPage, "handed over"),
        );

        assert.isNull(yield* watchHook("Interrupt", "s1", 1));
        const watch = yield* Effect.forkChild(watchHook("Interrupt", "s1"));
        yield* awaitUntil(watch, leases.leaseSpeaksHere(waitLease));
        assert.isTrue(isTurnClosed(yield* s.readLifecycle("s1")));
        yield* appendComment(intPage, "after");
        assert.isTrue(
          (yield* Fiber.join(watch))?.startsWith(`${intPage} has new input`),
        );

        // Duplicate Stop on same woken ending holds off (#11784); next ending wakes immediately.
        assert.isNull(yield* watchHook("Stop", "s1", 1));
        yield* s.promptTurn("s1");
        yield* s.closeTurn("s1");
        assert.isTrue(
          (yield* watchHook("Stop", "s1", 1))?.startsWith(`${intPage} has new input`),
        );
      });

      for (const kind of ["comment", "error"] as const) {
        const pg = yield* makePage(dir, `int-unrec-p-${kind}`);
        yield* inClaude(p.join(dir, `int-unrec-${kind}`), "s1", function* () {
          yield* serveClaimed(pg, 1);
          yield* Sessions.use((s) =>
            s.recordHookSeen("s1").pipe(Effect.andThen(s.promptTurn("s1"))),
          );
          yield* withPageTransaction(pg, {}, (txn) =>
            txn.appendAdmitted(
              kind === "comment"
                ? {
                    kind: "comment",
                    author: "user",
                    revision: 1,
                    text: "held outside context",
                  }
                : {
                    kind: "error",
                    author: "page",
                    revision: 1,
                    text: "a widget failed",
                  },
            ),
          );
          assert.isTrue(
            (yield* watchHook("Interrupt", "s1", 1))?.startsWith(`${pg} has new input`),
            kind,
          );
        });
      }

      for (const failure of [null, "turn_failed", "recovered"] as const) {
        const pg = yield* makePage(dir, `ansp-${failure ?? "ok"}`);
        yield* inClaude(p.join(dir, `ans-${failure ?? "ok"}`), "s1", function* () {
          const s = yield* Sessions;
          const th = yield* Thread;
          yield* serveClaimed(pg, 1);
          yield* s.recordHookSeen("s1");
          yield* s.promptTurn("s1");
          const source = yield* appendComment(pg, "already answered");
          if (failure !== null)
            yield* th.failAnswer(pg, source.id, "turn_failed", "done", {
              attempt: "the-failed-attempt",
            });
          if (failure !== "turn_failed")
            yield* th.postReply(
              pg,
              { parent: source.id, responds: source.id },
              { text: "answer" },
            );
          const answered = (yield* readEvents(pg)).some(
            (e) =>
              e.kind === "reply" &&
              e["responds"] === source.id &&
              e["failure"] === undefined,
          );
          assert.strictEqual(answered, failure !== "turn_failed");
          yield* s.closeTurn("s1");
          assert.isNull(yield* watchHook("Stop", "s1", 1));
          yield* withPageTransaction(pg, {}, (txn) =>
            txn.appendAdmitted({
              kind: "reply",
              author: "user",
              parent: source.id,
              revision: 1,
              text: "retry or new question",
            }),
          );
          assert.isTrue(
            (yield* watchHook("Stop", "s1", 1))?.startsWith(`${pg} has new input`),
          );
        });
      }
    },
  );

  clockTest(
    "ignores late Interrupt older than renewed turn and keeps closed timestamp stable on repeat",
    "leaf-wait-lateint-",
    function* ({ dir }) {
      yield* inClaude(dir, "s1", function* () {
        const s = yield* Sessions;
        const opened = (yield* s.promptTurn("s1"))!;
        const t0 =
          opened.turn.kind === "open"
            ? DateTime.toEpochMillis(opened.turn.openedAt)
            : 0;
        yield* TestClock.adjust(Duration.seconds(2));
        yield* s.promptTurn("s1");
        yield* hook("claude-code", "Interrupt", "s1", { ended_at: (t0 + 1000) / 1000 });
        assert.isTrue(isTurnOpen(yield* readLife("s1")));
        yield* hook("claude-code", "Interrupt", "s1", { ended_at: (t0 + 3000) / 1000 });
        const closed = yield* readLife("s1");
        assert.isTrue(isTurnClosed(closed));
        yield* hook("claude-code", "Interrupt", "s1", { ended_at: (t0 + 4000) / 1000 });
        assert.deepStrictEqual(yield* readLife("s1"), closed);
      });
    },
  );
});
