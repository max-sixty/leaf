/**
 * Server/agent journey tests covering concurrent delivery acks,
 * ack-rearm across claim transfer, indirect settling-thread delivery & bounded
 * thread digests, and turn activity/listening transitions.
 */
import { assert, describe, it } from "@effect/vitest";
import { DateTime, Deferred, Duration, Effect, Fiber } from "effect";
import { cmdPageState, type WholePageState } from "../commands/page-state";
import { cmdClaim, handoffPage } from "../pages/hosting";
import { FileLock } from "../platform/file-lock";
import { SCRUBBED_ENV } from "../platform/launcher-test-helpers";
import { acknowledged, readEvents } from "../records/events";
import { appendComment, appendEvent } from "../records/test-helpers";
import { StateHome } from "../storage/state-home";
import { Claims } from "./claims";
import { Delivery } from "./delivery";
import {
  JOURNEY_PAGE_HTML,
  SETTLING_ACCEPT,
  SETTLING_DECISION,
  claudeEnv,
  createJourneyPage,
  declareHandover,
  freezeEvents,
  heldWaitProbeScript,
  leafOk,
  makeRealLiveLayer,
  printedDelivery,
  receiveThrough,
  setupSettlingPage,
  spawnBunProbe,
  waitEmitted,
  withJourney,
} from "./journeys-test-helpers";
import { Presence } from "./presence";
import { LIFECYCLE_SUFFIX, SESSION_LIFECYCLE } from "./schemas";
import { Sessions } from "./sessions";
import {
  claimSession,
  eventually,
  fakeServing,
  makeAgentTestLayer,
} from "./test-helpers";

const WORKING_GRACE = Duration.minutes(15);

describe("agents/acks-delivery-journeys", () => {
  it.live("concurrent acks observe one session without nesting page locks", () =>
    withJourney("leaf-acks-concurrent-", ({ root, env, p }) =>
      Effect.gen(function* () {
        const pages = [
          yield* createJourneyPage(p.join(root, "first")),
          yield* createJourneyPage(p.join(root, "second")),
          yield* createJourneyPage(p.join(root, "silent")),
        ] as const;

        const sessions = yield* Sessions;
        for (const page of pages) yield* claimSession(page, { id: "s1" });
        yield* sessions.recordHookSeen("s1");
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
        // Each ack stops as it reaches for the session's lock, holding its own page's.
        const acks = yield* Effect.forEach(deliveries, (id) =>
          Effect.gen(function* () {
            const arrived = yield* Deferred.make<void>();
            const go = yield* Deferred.make<void>();
            const layer = makeAgentTestLayer(env, {
              wrapFileLock: (real) => ({
                ...real,
                withLock: (path, use, options) =>
                  (path === lockPath
                    ? Deferred.succeed(arrived, undefined).pipe(
                        Effect.andThen(Deferred.await(go)),
                      )
                    : Effect.void
                  ).pipe(Effect.andThen(real.withLock(path, use, options))),
              }),
            });
            const ack = yield* Delivery.use((d) =>
              d.recordedDelivery(id).pipe(Effect.flatMap(d.receiveDelivery)),
            ).pipe(Effect.provide(layer, { local: true }), Effect.forkScoped);
            return { arrived, go, ack };
          }),
        );
        for (const { arrived } of acks) yield* Deferred.await(arrived);
        for (const { go } of acks) yield* Deferred.succeed(go, undefined);
        for (const { ack } of acks) yield* Fiber.join(ack);

        const claims = yield* Claims;
        const presence = yield* Presence;
        for (const pg of pages) {
          assert.strictEqual((yield* claims.read(pg))?.session?.turn.kind, "open");
        }
        for (const [i, pg] of pages.slice(0, 2).entries()) {
          const evs = yield* readEvents(pg);
          assert.strictEqual(acknowledged(evs), seqs[i]);
          const pickups = evs.filter((e) => e.kind === "pickup");
          assert.deepStrictEqual([pickups.length, pickups[0]!["phase"]], [1, "opened"]);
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
          yield* fakeServing(pageA, { serverId: "fixture-server-1", port: 1 });
          yield* fakeServing(pageB, { serverId: "fixture-server-2", port: 2 });
          yield* claimSession(pageA, { id: "codex-thread", harness: "codex" });
          yield* claimSession(pageB, { id: "codex-thread", harness: "codex" });
          yield* handoffPage(pageA);
          yield* handoffPage(pageB);
          const first = yield* appendComment(pageA, "one", { id: "first" });
          const deliveryId = (yield* freezeEvents(pageA, [first])).id;
          yield* (yield* Delivery).cmdDeliveryAck(deliveryId);

          const selected = p.join(root, "selected");
          const script = heldWaitProbeScript({ marker: selected, targetPage: pageA });
          const waiting = yield* spawnBunProbe(script, { env });
          yield* eventually(
            Effect.map(fs.exists(selected), (ok) => (ok ? true : undefined)),
          );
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
      { ...SCRUBBED_ENV, CODEX_THREAD_ID: "codex-thread" },
    ),
  );

  it.live(
    "settling a thread via a page widget, and undoing it, carries that thread",
    () =>
      withJourney("leaf-delivery-settle-", ({ root, p }) =>
        Effect.gen(function* () {
          const { page: p1, decision: d1 } = yield* setupSettlingPage(
            p.join(root, "acc"),
          );
          yield* claimSession(p1);
          yield* (yield* Sessions).recordHookSeen("s1");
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
          yield* claimSession(p2);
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
        const page = yield* createJourneyPage(p.join(root, "bound"), JOURNEY_PAGE_HTML);
        yield* fakeServing(page, { serverId: "fixture-server-1", port: 1 });
        const rootC = yield* appendComment(page, "y".repeat(188));
        const threadLen = () =>
          cmdPageState(page).pipe(
            Effect.map((s) => JSON.stringify((s as WholePageState).threads).length),
          );
        const initialSize = yield* threadLen();
        yield* claimSession(page);
        yield* (yield* Sessions).recordHookSeen("s1");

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
        const codexPage = yield* createJourneyPage(p.join(root, "codex-page"));
        yield* claimSession(codexPage, { id: "codex-thread", harness: "codex" });
        const ccPage = yield* createJourneyPage(p.join(root, "cc-page"));
        yield* claimSession(ccPage);
        yield* (yield* Sessions).recordHookSeen("s1");

        const now = yield* DateTime.now;
        const nowIso = DateTime.formatIso(now);
        yield* declareHandover(ccPage, nowIso);
        yield* declareHandover(codexPage, nowIso);

        const read = () =>
          Effect.all([
            cmdPageState(codexPage).pipe(Effect.map((s) => s as WholePageState)),
            Presence.use((pr) =>
              readEvents(codexPage).pipe(
                Effect.flatMap((evs) => pr.presence(codexPage, evs)),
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

        const act = () =>
          cmdPageState(ccPage).pipe(Effect.map((s) => (s as WholePageState).activity));
        assert.strictEqual((yield* act()).presence, "here");

        const wholeSec = (d: DateTime.Utc) =>
          DateTime.makeUnsafe(Math.floor(DateTime.toEpochMillis(d) / 1000) * 1000);
        const openedSec = wholeSec(DateTime.subtractDuration(now, Duration.minutes(1)));
        yield* claimSession(ccPage, { turnOpened: openedSec });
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
        yield* claimSession(ccPage, { turnOpened: staleOpened });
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
