/**
 * Server/agent journey tests covering cross-process concurrent delivery acks,
 * ack-rearm across claim transfer, indirect settling-thread delivery & bounded
 * thread digests, and turn activity/listening transitions.
 *
 * Replaces `tests/journeys/{test_acks,test_delivery,test_activity}.py`.
 */
import { assert, describe, it } from "@effect/vitest";
import { DateTime, Duration, Effect } from "effect";
import { cmdPageState, type WholePageState } from "../commands/page-state";
import { cmdClaim, handoffPage } from "../pages/hosting";
import { FileLock } from "../platform/file-lock";
import { acknowledged, readEvents } from "../records/events";
import { StateHome } from "../storage/state-home";
import { Claims } from "./claims";
import { Delivery } from "./delivery";
import {
  JOURNEY_PAGE_HTML,
  SESSIONLESS_ENV,
  SETTLING_ACCEPT,
  SETTLING_DECISION,
  appendComment,
  appendEvent,
  claudeEnv,
  createCodexClaimedPage,
  createJourneyPage,
  declareHandover,
  freezeEvents,
  heldWaitProbeScript,
  holdServingLock,
  leafOk,
  makeRealLiveLayer,
  printedDelivery,
  receiveThrough,
  seedClaim,
  setupSettlingPage,
  spawnBunProbe,
  waitEmitted,
  waitUntil,
  withJourney,
} from "./journeys-test-helpers";
import { Presence } from "./presence";
import { LIFECYCLE_SUFFIX, SESSION_LIFECYCLE } from "./schemas";
import { Sessions } from "./sessions";

const WORKING_GRACE = Duration.minutes(15);

describe("agents/acks-delivery-journeys", () => {
  it.live(
    "concurrent cross-process acks observe one session without nesting page locks",
    () =>
      withJourney("leaf-acks-concurrent-", ({ root, env, p, fs }) =>
        Effect.gen(function* () {
          const pages = [
            yield* createJourneyPage(p.join(root, "first")),
            yield* createJourneyPage(p.join(root, "second")),
            yield* createJourneyPage(p.join(root, "silent")),
          ] as const;

          const sessions = yield* Sessions;
          yield* sessions.recordHookSeen("s1");
          for (const page of pages) yield* seedClaim(page, { id: "s1" });
          yield* sessions.closeTurn("s1");
          yield* sessions.promptTurn("s1");

          const deliveries: Array<string> = [];
          const seqs: Array<number> = [];
          for (const page of pages.slice(0, 2)) {
            const c = yield* appendComment(page, "Please answer");
            seqs.push(c.seq);
            deliveries.push((yield* freezeEvents(page, [c])).id);
          }

          const lockPath = (yield* StateHome).sessionLockPath("s1");
          const arrivals = [p.join(root, "s0"), p.join(root, "s1")] as const;
          const ackProbe = (deliveryId: string, arrival: string) =>
            `import { BunServices } from "@effect/platform-bun";
import { Effect, Layer } from "effect";
import { HttpClient, HttpClientError } from "effect/http";
import { Claims } from "./server/agents/claims.ts";
import { Delivery } from "./server/agents/delivery.ts";
import { Harnesses } from "./server/agents/harnesses/index.ts";
import { Presence } from "./server/agents/presence.ts";
import { Sessions } from "./server/agents/sessions.ts";
import { FileLock } from "./server/platform/file-lock.ts";
import { Leases } from "./server/platform/leases.ts";
import { ProcessInfo } from "./server/platform/process-info.ts";
import { PageServices } from "./server/serving/service-record.ts";
import { RevisionCache } from "./server/source/revisions.ts";
import { StateHome } from "./server/storage/state-home.ts";
let paused = false;
const syncLock = Layer.effect(FileLock, Effect.gen(function* () {
  const real = yield* FileLock;
  return FileLock.of({ ...real, withLock: (lp, use, o) => Effect.gen(function* () {
    if (!paused && lp === ${JSON.stringify(lockPath)}) {
      paused = true;
      yield* Effect.promise(async () => { await Bun.write(${JSON.stringify(arrival)}, "1"); for await (const _ of console) break; });
    }
    return yield* real.withLock(lp, use, o);
  }) });
})).pipe(Layer.provide(FileLock.layer));
const deadHttp = Layer.succeed(HttpClient.HttpClient, HttpClient.make((request) => Effect.fail(new HttpClientError.HttpClientError({ reason: new HttpClientError.TransportError({ request, cause: new Error("unreachable") }) }))));
const mid = Layer.mergeAll(Leases.layerNoDeps, Sessions.layer, PageServices.layer).pipe(Layer.provideMerge(Layer.mergeAll(StateHome.layer, syncLock, ProcessInfo.layer, RevisionCache.layer, deadHttp)));
const layer = Delivery.layer.pipe(Layer.provideMerge(Presence.layer), Layer.provideMerge(Claims.layer), Layer.provideMerge(Harnesses.layer), Layer.provideMerge(mid), Layer.provideMerge(BunServices.layer));
await Effect.runPromise(Delivery.use((d) => d.recordedDelivery(${JSON.stringify(deliveryId)}).pipe(Effect.flatMap(d.receiveDelivery))).pipe(Effect.provide(layer)));`;

          const procs = [
            yield* spawnBunProbe(ackProbe(deliveries[0]!, arrivals[0]), { env }),
            yield* spawnBunProbe(ackProbe(deliveries[1]!, arrivals[1]), { env }),
          ] as const;
          yield* waitUntil(
            "both acks at session lock",
            Effect.all(arrivals.map((a) => fs.exists(a))).pipe(
              Effect.map((a) => a.every(Boolean)),
            ),
          );
          for (const c of procs) yield* c.sendStdin("continue\n");
          for (const c of procs) {
            const done = yield* c.finish;
            assert.strictEqual(done.exitCode, 0, done.stdout + done.stderr);
          }

          const claims = yield* Claims;
          const presence = yield* Presence;
          for (const pg of pages) {
            assert.notStrictEqual(
              (yield* claims.read(pg))?.session?.turn.kind,
              "closed",
            );
          }
          for (const [i, pg] of pages.slice(0, 2).entries()) {
            const evs = yield* readEvents(pg);
            assert.strictEqual(acknowledged(evs), seqs[i]);
            const pickups = evs.filter((e) => e.kind === "pickup");
            assert.deepStrictEqual(
              [pickups.length, pickups[0]!["phase"]],
              [1, "opened"],
            );
            const { work } = yield* presence.readWork(pg, evs);
            assert.deepStrictEqual(
              [work.answers[0]!.state, work.answers[0]!.taken_in],
              ["waiting", true],
            );
          }
          assert.strictEqual(acknowledged(yield* readEvents(pages[2])), 0);
        }),
      ),
  );

  it.live("ack rearm keeps sibling pages when its batch page transfers", () =>
    withJourney(
      "leaf-ack-rearm-",
      ({ root, env, p, fs }) =>
        Effect.gen(function* () {
          const pageA = yield* createJourneyPage(p.join(root, "page-a"));
          const pageB = yield* createJourneyPage(p.join(root, "page-b"));
          yield* holdServingLock(pageA, 1);
          yield* holdServingLock(pageB, 2);
          yield* seedClaim(pageA, { id: "codex-thread", harness: "codex" });
          yield* seedClaim(pageB, { id: "codex-thread", harness: "codex" });
          yield* handoffPage(pageA);
          yield* handoffPage(pageB);
          const first = yield* appendComment(pageA, "one", { id: "first" });
          const deliveryId = (yield* freezeEvents(pageA, [first])).id;
          yield* (yield* Delivery).cmdDeliveryAck(deliveryId);

          const selected = p.join(root, "selected");
          const script = heldWaitProbeScript({ marker: selected, targetPage: pageA });
          const waiting = yield* spawnBunProbe(script, { env });
          yield* waitUntil("rearm watcher selected batch page", fs.exists(selected));
          assert.strictEqual(acknowledged(yield* readEvents(pageA)), first.seq);
          const lease = (yield* StateHome).sessionLeasePath("codex-thread", "wait");
          assert.isTrue(yield* (yield* FileLock).probeHeld(lease));
          assert.isTrue(yield* waiting.isRunning);

          const nextLayer = makeRealLiveLayer(claudeEnv(env, "successor"));
          yield* cmdClaim(pageA).pipe(Effect.provide(nextLayer, { local: true }));
          yield* appendComment(pageB, "two", { id: "second" });

          yield* waiting.sendStdin("continue\n");
          const done = yield* waiting.finish;
          assert.strictEqual(done.exitCode, 0, done.stdout + done.stderr);
          const { payload, batch } = printedDelivery(done.stdout);
          assert.isNotNull(payload.acknowledge);
          assert.strictEqual(batch.page, pageB);
          assert.deepStrictEqual(
            batch.events.map((e) => [e["id"], e["text"]]),
            [["second", "two"]],
          );
          assert.strictEqual(acknowledged(yield* readEvents(pageB)), 0);
          assert.strictEqual(
            (yield* (yield* Claims).read(pageA))?.claim.id,
            "successor",
          );
        }),
      { ...SESSIONLESS_ENV, CODEX_THREAD_ID: "codex-thread" },
    ),
  );

  it.live(
    "settling a thread via a page widget, and undoing it, carries that thread",
    () =>
      withJourney("leaf-delivery-settle-", ({ root, p }) =>
        Effect.gen(function* () {
          yield* (yield* Sessions).recordHookSeen("s1");

          const { page: p1, decision: d1 } = yield* setupSettlingPage(
            p.join(root, "acc"),
          );
          yield* seedClaim(p1);
          yield* receiveThrough(p1, d1.seq);
          yield* appendEvent(p1, SETTLING_ACCEPT);
          const w1 = yield* waitEmitted(p1);
          assert.strictEqual(w1.exitCode, 0);
          const st1 = (yield* cmdPageState(p1, undefined, {
            includeFinished: true,
          })) as WholePageState;
          assert.deepStrictEqual(
            st1.threads.map((t) => t.resolved),
            ["user"],
          );
          assert.deepStrictEqual(
            w1.batch!.threads.map((t) => t.id),
            ["c1"],
          );
          const msg = w1.batch!.threads[0]!.messages[0]!;
          assert.isFalse("text" in msg);
          assert.deepStrictEqual(msg["drawing"], SETTLING_DECISION["drawing"]);

          const { page: p2 } = yield* setupSettlingPage(p.join(root, "undo"));
          yield* seedClaim(p2);
          const acc = yield* appendEvent(p2, SETTLING_ACCEPT);
          yield* receiveThrough(p2, acc.seq);
          yield* appendEvent(p2, {
            kind: "undo",
            author: "user",
            undoes: acc.id,
            answered: false,
          });
          const w2 = yield* waitEmitted(p2);
          assert.strictEqual(w2.exitCode, 0);
          const st2 = (yield* cmdPageState(p2)) as WholePageState;
          assert.deepStrictEqual(
            st2.threads.map((t) => t.resolved),
            [null],
          );
          assert.deepStrictEqual(
            w2.batch!.threads.map((t) => t.id),
            ["c1"],
          );
        }),
      ),
  );

  it.live("delivery envelope and page-state thread stay bounded across 30 turns", () =>
    withJourney("leaf-delivery-bound-", ({ root, p }) =>
      Effect.gen(function* () {
        yield* (yield* Sessions).recordHookSeen("s1");
        const page = yield* createJourneyPage(p.join(root, "bound"), JOURNEY_PAGE_HTML);
        yield* holdServingLock(page, 1);
        const rootC = yield* appendComment(page, "y".repeat(188));
        const threadLen = () =>
          cmdPageState(page).pipe(
            Effect.map((s) => JSON.stringify((s as WholePageState).threads).length),
          );
        const initialSize = yield* threadLen();
        yield* seedClaim(page);

        const optsHtml = (i: string) =>
          `<lf-options id="${i}">${[0, 1, 2]
            .map(
              (n) =>
                `<lf-option id="${i}-o${n}" label="Option ${n}"><strong>Option ${n}</strong> ${"z".repeat(60)}</lf-option>`,
            )
            .join("")}</lf-options>`;

        let parent = rootC.id;
        const sizes: Array<number> = [];
        let lastBatch = (yield* waitEmitted(page)).batch;
        yield* receiveThrough(page, rootC.seq);

        for (let turn = 0; turn < 30; turn += 1) {
          const agent = yield* appendEvent(page, {
            kind: "reply",
            author: "agent",
            parent,
            revision: 1,
            text: `${"x".repeat(532)}\n\n${optsHtml(`w${turn}`)}`,
          });
          const user = yield* appendEvent(page, {
            kind: "reply",
            author: "user",
            parent: agent.id,
            text: "ok",
          });
          parent = user.id;
          const w = yield* waitEmitted(page);
          assert.strictEqual(w.exitCode, 0);
          lastBatch = w.batch;
          sizes.push(JSON.stringify(lastBatch!.threads).length);
          yield* receiveThrough(page, user.seq);
          yield* appendEvent(page, {
            kind: "resolve",
            author: "agent",
            thread: rootC.id,
          });
        }

        assert.isBelow(sizes.at(-1)! - sizes[9]!, 100);
        assert.isBelow((yield* threadLen()) - initialSize, 100);
        const [thread] = lastBatch!.threads;
        assert.deepStrictEqual(
          [
            thread!.messages.length,
            thread!.elided?.messages,
            thread!.messages[0]!["id"],
          ],
          [8, 52, rootC.id],
        );
      }),
    ),
  );

  it.live("only a fresh turn whose hooks take input reads listening", () =>
    withJourney("leaf-activity-fresh-", ({ root, env, p, fs }) =>
      Effect.gen(function* () {
        const codex = yield* createCodexClaimedPage(p.join(root, "cx"));
        const ccPage = yield* createJourneyPage(p.join(root, "cc-page"));
        yield* (yield* Sessions).recordHookSeen("s1");
        yield* seedClaim(ccPage);

        const now = yield* DateTime.now;
        const nowIso = DateTime.formatIso(now);
        yield* declareHandover(ccPage, nowIso);
        yield* declareHandover(codex.pageDir, nowIso).pipe(Effect.provide(codex.ctx));

        yield* Effect.gen(function* () {
          const read = () =>
            Effect.all([
              cmdPageState(codex.pageDir).pipe(Effect.map((s) => s as WholePageState)),
              Presence.use((pr) =>
                readEvents(codex.pageDir).pipe(
                  Effect.flatMap((evs) => pr.presence(codex.pageDir, evs)),
                ),
              ),
            ]);
          const [bS, bP] = yield* read();
          assert.deepStrictEqual(
            [
              bS.session_alive,
              bS.turn !== null,
              bS.turn_closed,
              bP.turn_opened !== null,
              bP.turn_takes_input,
              bS.listening,
              bS.activity.presence,
            ],
            [true, true, null, true, false, false, "away"],
          );
          yield* (yield* Sessions).recordHookSeen("codex-thread");
          const [aS, aP] = yield* read();
          assert.deepStrictEqual(
            [aP.turn_takes_input, aS.listening, aS.activity.presence],
            [true, false, "here"],
          );
        }).pipe(Effect.provide(codex.ctx));

        const act = () =>
          cmdPageState(ccPage).pipe(Effect.map((s) => (s as WholePageState).activity));
        assert.strictEqual((yield* act()).presence, "here");

        const wholeSec = (d: DateTime.Utc) =>
          DateTime.makeUnsafe(Math.floor(DateTime.toEpochMillis(d) / 1000) * 1000);
        const openedSec = wholeSec(DateTime.subtractDuration(now, Duration.minutes(1)));
        yield* seedClaim(ccPage, { turnOpened: openedSec });
        yield* declareHandover(ccPage, "2020-01-01T00:00:00+00:00");
        const listening = yield* act();
        assert.strictEqual(listening.presence, "here");
        assert.strictEqual(
          DateTime.toEpochMillis(DateTime.makeUnsafe(listening.next_transition_at!)),
          DateTime.toEpochMillis(DateTime.addDuration(openedSec, WORKING_GRACE)),
        );

        const ts = "2020-01-01T00:00:00+00:00";
        const oldTask = yield* appendEvent(ccPage, {
          kind: "task",
          author: "agent",
          subject: { kind: "page" },
          title: "Work on the page",
          session: "s0",
          ts,
        });
        yield* appendEvent(ccPage, {
          kind: "start",
          author: "agent",
          item: oldTask.id,
          text: "an old task",
          session: "s0",
          ts,
        });
        const due = yield* act();
        assert.deepStrictEqual([due.presence, due.state], ["here", "waiting"]);
        yield* leafOk(["task", "status", ccPage, oldTask.id, "done"], env);

        const staleAgo = Duration.sum(WORKING_GRACE, Duration.minutes(1));
        const staleOpened = wholeSec(DateTime.subtractDuration(now, staleAgo));
        yield* seedClaim(ccPage, { turnOpened: staleOpened });
        yield* declareHandover(ccPage, DateTime.formatIso(staleOpened));
        const stale = (yield* cmdPageState(ccPage)) as WholePageState;
        const stalePres = yield* (yield* Presence).presence(
          ccPage,
          yield* readEvents(ccPage),
        );
        assert.deepStrictEqual(
          [stalePres.turn_takes_input, stale.turn_closed, stale.activity.presence],
          [true, null, "away"],
        );

        yield* declareHandover(ccPage, DateTime.formatIso(yield* DateTime.now));
        assert.strictEqual((yield* act()).presence, "here");

        const basePath = (yield* StateHome).sessionFile("s1", LIFECYCLE_SUFFIX);
        yield* SESSION_LIFECYCLE.remove(basePath);
        const parsed = p.parse(basePath);
        const oldFile = p.join(parsed.dir, `${parsed.name}@13${parsed.ext}`);
        yield* fs.writeFileString(
          oldFile,
          JSON.stringify({ format: "leaf-session/13", id: "s1" }),
        );
        assert.strictEqual((yield* act()).presence, "gone");
      }),
    ),
  );
});
