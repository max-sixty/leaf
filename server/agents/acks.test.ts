/** Acknowledging a delivery: the cursor, the page's owner, and the wait after it. */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  Deferred,
  Duration,
  Effect,
  Fiber,
  FileSystem,
  Path,
  PlatformError,
} from "effect";
import { runMainCli } from "../commands/cli-test-helpers";
import { Leases } from "../platform/leases";
import { RefusedError } from "../platform/refusals";
import {
  type EventRecord,
  acknowledged,
  readEvents,
  unacknowledged,
} from "../records/events";
import { answerRef } from "../records/tasks";
import {
  type PageTransactionHandle,
  withPageTransaction,
} from "../records/transaction";
import { EVENTS_FILE, KERNEL_PROTOCOL, canonicalPath } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { writeJsonFile } from "../platform/fs-test-helpers";
import { appendComment, appendRawRecord } from "../records/test-helpers";
import { Claims } from "./claims";
import { recordTaken } from "./codex";
import {
  claimSession,
  envFor,
  fakeServing,
  holdLease,
  holdLock,
  initPage,
  makeAgentTestLayer,
  makeSpyFileLock,
  withAgentEnv,
} from "./test-helpers";
import {
  Delivery,
  type DeliveryBatch,
  type DeliveryPayload,
  DeliveryRefusedError,
  selectPickups,
} from "./delivery";
import { Presence } from "./presence";
import { Sessions } from "./sessions";
import { Thread } from "./thread";
import { cmdWait } from "./watch";

const ackCursor = (pageDir: string) =>
  readEvents(pageDir).pipe(Effect.map(acknowledged));

const freezeEvents = Effect.fnUntraced(function* (
  pageDir: string,
  events: ReadonlyArray<EventRecord>,
) {
  const delivery = yield* Delivery;
  return yield* withPageTransaction(pageDir, {}, (txn) =>
    delivery
      .batchData(pageDir, txn, events)
      .pipe(Effect.flatMap((b) => delivery.recordDelivery([b]))),
  );
});

const answerRefsOf = (
  batches: ReadonlyArray<{
    readonly events: ReadonlyArray<Readonly<Record<string, unknown>>>;
  }>,
) =>
  batches.flatMap((b) =>
    b.events.flatMap((e) => {
      const ref = (e["answer"] as { readonly ref?: unknown } | undefined)?.ref;
      return typeof ref === "string" ? [ref] : [];
    }),
  );

describe("agents/acks", () => {
  it.live(
    "immutable delivery cursor, interrupted pickup, replaced log, and multi-page independence",
    () =>
      withAgentEnv({ prefix: "leaf-ack-mono-", sid: "s1" }, ({ dir, fs, path }) =>
        Effect.gen(function* () {
          const delivery = yield* Delivery;
          const presence = yield* Presence;

          // 1. Unknown 16-hex id refuses; monotonic cursor ignores retried & older deliveries.
          const p1 = yield* initPage(path.join(dir, "p1"));
          yield* claimSession(p1, { id: "s1" });
          const first = yield* appendComment(p1, "first");
          const older = yield* freezeEvents(p1, [first]);
          const second = yield* appendComment(p1, "second");
          const newer = yield* freezeEvents(p1, [first, second]);

          const missing = yield* delivery
            .cmdDeliveryAck("0000000000000000")
            .pipe(Effect.flip);
          assert.instanceOf(missing, RefusedError);
          assert.include(missing.reason, "unknown delivery");
          assert.strictEqual(yield* ackCursor(p1), 0);

          for (const payload of [newer, newer, older] as const) {
            const received = yield* delivery.receiveDelivery(payload);
            assert.deepStrictEqual(
              received.map((b) => b.page),
              [p1],
            );
            assert.strictEqual(yield* ackCursor(p1), second.seq);
          }
          const evs1 = yield* readEvents(p1);
          const pickups1 = evs1.filter((e) => e.kind === "delivery");
          assert.strictEqual(pickups1.length, 1);
          assert.deepStrictEqual(pickups1[0]!["events"], [first.id, second.id]);
          assert.deepStrictEqual(
            evs1.filter((e) => e.kind === "ack").map((e) => e["through"]),
            [second.seq],
          );

          // 2. Interrupted pickup leaves delivery unreceived; retry succeeds.
          const p2 = yield* initPage(path.join(dir, "p2"));
          yield* claimSession(p2, { id: "s1" });
          const c2 = yield* appendComment(p2, "Answer");
          const payload2 = yield* freezeEvents(p2, [c2]);

          const failed = yield* withPageTransaction(p2, {}, (txn) => {
            const failingTxn: PageTransactionHandle = {
              ...txn,
              appendAdmitted: (ev, opts) =>
                ev["kind"] === "delivery"
                  ? Effect.fail(
                      PlatformError.systemError({
                        _tag: "Unknown",
                        module: "FileSystem",
                        method: "write",
                        description: "pickup write interrupted",
                      }),
                    )
                  : txn.appendAdmitted(ev, opts),
            };
            return delivery.receiveOne(failingTxn, payload2.batches[0]!, "s1");
          }).pipe(Effect.flip);
          assert.include(String(failed), "pickup write interrupted");
          assert.strictEqual(yield* ackCursor(p2), 0);
          assert.strictEqual(
            (yield* presence.presence(p2, yield* readEvents(p2))).user_unacknowledged,
            1,
          );

          yield* delivery.receiveDelivery(payload2);
          assert.strictEqual(yield* ackCursor(p2), c2.seq);
          const evs2 = yield* readEvents(p2);
          assert.deepStrictEqual(
            selectPickups(evs2, { phase: "opened" }).map((p) => p["events"]),
            [[c2.id]],
          );
          const w2 = (yield* presence.readWork(p2, evs2)).work.answers[0]!;
          assert.deepStrictEqual([w2.state, w2.delivered], ["waiting", true]);

          // 3. Replaced log with matching seq refuses ack without modifying log.
          const p3 = yield* initPage(path.join(dir, "p3"));
          yield* claimSession(p3, { id: "s1" });
          const orig = yield* appendComment(p3, "Original");
          const origPayload = yield* freezeEvents(p3, [orig]);
          yield* fs.writeFileString(path.join(p3, EVENTS_FILE), "");
          const repl = yield* appendRawRecord(p3, {
            kind: "comment",
            author: "user",
            revision: 1,
            text: "Replacement",
            attention: true,
          });
          const replacedPayload: DeliveryPayload = {
            id: origPayload.id,
            batches: [
              {
                ...origPayload.batches[0]!,
                events: [{ ...origPayload.batches[0]!.events[0]!, seq: repl.seq }],
              },
            ],
          };
          assert.instanceOf(
            yield* delivery.receiveDelivery(replacedPayload).pipe(Effect.flip),
            DeliveryRefusedError,
          );
          assert.strictEqual(yield* ackCursor(p3), 0);
          assert.deepStrictEqual(yield* readEvents(p3), [repl]);

          // 4. Multi-page delivery advances each page independently and keeps later unacked input.
          const pA = yield* initPage(path.join(dir, "multi-a"));
          const pB = yield* initPage(path.join(dir, "multi-b"));
          const batches: Array<DeliveryBatch> = [];
          const asked = new Map<string, EventRecord>();
          for (const page of [pA, pB]) {
            yield* claimSession(page, { id: "s1" });
            const c = yield* appendComment(page, "Please answer");
            asked.set(page, c);
            batches.push(
              yield* withPageTransaction(page, {}, (t) =>
                delivery.batchData(page, t, [c]),
              ),
            );
          }
          const multi = yield* delivery.recordDelivery(batches);
          const laterB = yield* appendComment(pB, "Later");
          assert.deepStrictEqual(
            (yield* delivery.receiveDelivery(multi)).map((b) => b.page),
            [pA, pB],
          );
          for (const page of [pA, pB]) {
            assert.strictEqual(yield* ackCursor(page), asked.get(page)!.seq);
            const a = (yield* presence.readWork(page, yield* readEvents(page))).work
              .answers[0]!;
            assert.deepStrictEqual([a.state, a.delivered], ["waiting", true]);
          }
          const evsB = yield* readEvents(pB);
          assert.strictEqual(
            (yield* presence.presence(pB, evsB)).user_unacknowledged,
            1,
          );
          assert.strictEqual(
            unacknowledged(evsB, asked.get(pB)!.seq)[0]?.id,
            laterB.id,
          );
        }),
      ),
  );

  it.live(
    "post-lock ownership check, no reclaim from successor, and ack outliving refused rearm",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-ack-lock-" });
        const stateHome = path.join(dir, "state");
        const pageDir = yield* canonicalPath(path.join(dir, "page"));
        const eventsPath = path.join(pageDir, EVENTS_FILE);
        const spy = yield* makeSpyFileLock;

        const { payload, commentSeq } = yield* Effect.gen(function* () {
          const delivery = yield* Delivery;
          const claims = yield* Claims;
          yield* initPage(pageDir);
          yield* claimSession(pageDir, { id: "s1" });
          const comment = yield* appendComment(pageDir, "Answer");
          const frozen = yield* freezeEvents(pageDir, [comment]);

          const lock = yield* holdLock(eventsPath);
          spy.arm(eventsPath);
          const receiving = yield* Effect.forkChild(
            delivery.receiveDelivery(frozen).pipe(Effect.result),
          );
          yield* Deferred.await(spy.entered);
          spy.arm(null);
          yield* claimSession(pageDir, { id: "successor" });
          yield* lock.release;

          const outcome = yield* Fiber.join(receiving);
          assert.strictEqual(outcome._tag, "Failure");
          if (outcome._tag === "Failure") {
            assert.instanceOf(outcome.failure, DeliveryRefusedError);
            assert.include(outcome.failure.reason, "only a session that holds");
          }
          assert.strictEqual(yield* ackCursor(pageDir), 0);
          assert.isFalse(
            (yield* readEvents(pageDir)).some((e) => e.kind === "delivery"),
          );

          const directErr = yield* delivery.cmdDeliveryAck(frozen.id).pipe(Effect.flip);
          assert.instanceOf(directErr, DeliveryRefusedError);
          assert.include(directErr.reason, "only a session that holds");
          assert.strictEqual((yield* claims.read(pageDir))?.claim.id, "successor");
          return { payload: frozen, commentSeq: comment.seq };
        }).pipe(
          Effect.provide(
            makeAgentTestLayer(envFor("claude-code", stateHome, "s1"), {
              wrapFileLock: spy.wrapFileLock,
            }),
          ),
        );

        yield* Effect.gen(function* () {
          const delivery = yield* Delivery;
          const home = yield* StateHome;
          const lease = yield* holdLease(home.sessionLeasePath("successor", "wait"));
          assert.deepStrictEqual(yield* delivery.cmdDeliveryAck(payload.id), {
            id: payload.id,
            ack: "confirmed",
          });
          const waited = yield* cmdWait();
          assert.strictEqual(waited.exitCode, 2);
          assert.deepStrictEqual(waited.findings, [
            {
              code: "wait-active",
              severity: "warning",
              refuses: false,
              values: { target: "this session" },
              said: "another `leaf wait` is already active for this session",
              text: "another `leaf wait` is already active for this session",
            },
          ]);
          assert.strictEqual(yield* ackCursor(pageDir), commentSeq);
          yield* lease.release;
        }).pipe(
          Effect.provide(
            makeAgentTestLayer(envFor("claude-code", stateHome, "successor")),
          ),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "post-ack wait delivers only later input, preserves handoff, and reports sole-page transfer",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-ack-wait-" });
        const p2Path = yield* canonicalPath(path.join(dir, "p2"));
        const p2Events = path.join(p2Path, EVENTS_FILE);
        const spy = yield* makeSpyFileLock;

        // 1. Wait after ack in a Codex session delivers only later input and preserves handoff.
        yield* Effect.gen(function* () {
          const delivery = yield* Delivery;
          const leases = yield* Leases;
          const home = yield* StateHome;
          const presence = yield* Presence;
          const waitLease = home.sessionLeasePath("codex-thread", "wait");

          const p1 = yield* initPage(path.join(dir, "p1"));
          yield* fakeServing(p1, { serverId: "srv-1" });
          yield* claimSession(p1, {
            id: "codex-thread",
            harness: "codex",
            agent: "Codex",
          });
          const first = yield* appendComment(p1, "one", "c1");
          yield* delivery.cmdDeliveryAck((yield* freezeEvents(p1, [first])).id);

          const w1 = yield* Effect.forkChild(cmdWait(undefined));
          while (
            !(yield* leases.leaseSpeaksHere(waitLease)) ||
            !(yield* readEvents(p1)).some((e) => e.kind === "handoff")
          ) {
            assert.isUndefined(w1.pollUnsafe(), "wait exited prematurely");
            yield* Effect.sleep(Duration.millis(20));
          }
          assert.strictEqual(yield* ackCursor(p1), first.seq);
          const handoverBefore = (yield* presence.presence(p1, yield* readEvents(p1)))
            .handoff;
          assert.isDefined(handoverBefore.ts);

          const second = yield* appendComment(p1, "two", "c2");
          const out1 = yield* Fiber.join(w1);
          assert.strictEqual(out1.exitCode, 0);
          const [b1] = (
            out1.delivery as unknown as {
              batches: ReadonlyArray<{
                page: string;
                events: ReadonlyArray<Record<string, unknown>>;
              }>;
            }
          ).batches;
          assert.strictEqual(b1!.page, p1);
          assert.deepStrictEqual(
            b1!.events.map((e) => [e["id"], e["seq"], e["text"]]),
            [["c2", second.seq, "two"]],
          );
          assert.strictEqual(yield* ackCursor(p1), first.seq);
          assert.deepStrictEqual(
            (yield* presence.presence(p1, yield* readEvents(p1))).handoff,
            handoverBefore,
          );
        }).pipe(
          Effect.provide(
            makeAgentTestLayer(
              envFor("none", path.join(dir, "state-codex"), undefined, {
                CODEX_THREAD_ID: "codex-thread",
              }),
            ),
          ),
        );

        // 2. Sole page transfer after selection reports ownership loss, never server-down.
        yield* Effect.gen(function* () {
          const delivery = yield* Delivery;
          const leases = yield* Leases;
          const home = yield* StateHome;
          const claims = yield* Claims;
          const waitLease = home.sessionLeasePath("s1", "wait");

          const p2 = yield* initPage(p2Path);
          yield* fakeServing(p2, { serverId: "srv-2" });
          yield* claimSession(p2, { id: "s1" });
          const c = yield* appendComment(p2, "one", "first");
          yield* delivery.cmdDeliveryAck((yield* freezeEvents(p2, [c])).id);

          const hold = yield* holdLock(p2Events);
          spy.arm(p2Events);
          const w2 = yield* Effect.forkChild(cmdWait(undefined));
          yield* Deferred.await(spy.entered);
          spy.arm(null);
          assert.isTrue(yield* leases.leaseSpeaksHere(waitLease));
          yield* claimSession(p2, { id: "successor" });
          yield* hold.release;
          const out2 = yield* Fiber.join(w2);
          assert.strictEqual(out2.exitCode, 2);
          assert.deepStrictEqual(out2.findings, [
            {
              code: "not-owned",
              severity: "warning",
              refuses: false,
              values: { pages: [p2] },
              said: `not watching ${p2}: this session doesn't hold it; \`leaf page claim ${p2}\` takes it`,
              text: `not watching ${p2}: this session doesn't hold it; \`leaf page claim ${p2}\` takes it`,
            },
          ]);
          assert.strictEqual((yield* claims.read(p2))?.claim.id, "successor");
        }).pipe(
          Effect.provide(
            makeAgentTestLayer(envFor("claude-code", path.join(dir, "state"), "s1"), {
              wrapFileLock: spy.wrapFileLock,
            }),
          ),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "closed provider turn refusal, auto-confirm read, long Unicode, unreadable sibling, and new-owner refs",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-ack-read-" });
        const stateHome = path.join(dir, "state");

        const handoff = yield* Effect.gen(function* () {
          const sessions = yield* Sessions;
          const delivery = yield* Delivery;
          const presence = yield* Presence;

          // 1. Explicit ack refuses reopening a closed provider-named turn.
          const pProv = yield* initPage(path.join(dir, "provider"));
          yield* fakeServing(pProv, { serverId: "srv-p" });
          yield* claimSession(pProv, { id: "s1" });
          yield* sessions.promptTurn("s1", "provider-turn");
          yield* sessions.closeTurn("s1", { turnId: "provider-turn" });
          const ended = yield* sessions.readLifecycle("s1");
          yield* appendComment(pProv, "Later input");
          const waited = yield* cmdWait(pProv);
          assert.strictEqual(waited.exitCode, 0);
          const err = yield* delivery
            .cmdDeliveryAck(String((waited.delivery as { id: string }).id))
            .pipe(Effect.flip);
          assert.instanceOf(err, DeliveryRefusedError);
          assert.include(err.reason, "turn has ended");
          assert.deepStrictEqual(yield* sessions.readLifecycle("s1"), ended);
          assert.strictEqual(
            (yield* presence.presence(pProv, yield* readEvents(pProv)))
              .user_unacknowledged,
            1,
          );

          // 2. --no-ack vs auto-confirm read, idempotent ack, and long Unicode payload.
          yield* sessions.promptTurn("s1", "open-turn");
          const pAuto = yield* initPage(path.join(dir, "auto"));
          yield* claimSession(pAuto, { id: "s1" });
          const ev = yield* appendComment(pAuto, "Please answer");
          const payload = yield* freezeEvents(pAuto, [ev]);

          const noAck = yield* delivery.cmdDeliveryRead(payload.id, { noAck: true });
          assert.strictEqual(noAck.ack, "required");
          assert.include(noAck.acknowledge ?? "", `leaf delivery ack ${payload.id}`);
          assert.isBelow(yield* ackCursor(pAuto), ev.seq);
          assert.deepStrictEqual(
            selectPickups(yield* readEvents(pAuto), { phase: "opened" }),
            [],
          );

          const confirmed = yield* delivery.cmdDeliveryRead(payload.id);
          assert.deepStrictEqual(
            [confirmed.ack, confirmed.acknowledge],
            ["confirmed", null],
          );
          assert.strictEqual(yield* ackCursor(pAuto), ev.seq);
          assert.strictEqual(
            selectPickups(yield* readEvents(pAuto), { phase: "opened" }).length,
            1,
          );

          assert.deepStrictEqual(yield* delivery.cmdDeliveryAck(payload.id), {
            id: payload.id,
            ack: "confirmed",
          });
          assert.strictEqual(
            selectPickups(yield* readEvents(pAuto), { phase: "opened" }).length,
            1,
          );

          const longText = "A\\B\n🪴".repeat(9000);
          const longEv = yield* appendComment(pAuto, longText);
          const longRead = yield* delivery.cmdDeliveryRead(
            (yield* freezeEvents(pAuto, [longEv])).id,
          );
          const [longFirst] = longRead.batches[0]!["events"] as ReadonlyArray<
            Record<string, unknown>
          >;
          assert.strictEqual(longFirst!["text"], longText);
          assert.strictEqual(yield* ackCursor(pAuto), longEv.seq);

          // 3. Unreadable sibling page (newer page protocol) stays unacknowledged and is named.
          const good = yield* initPage(path.join(dir, "good"));
          const corrupt = yield* initPage(path.join(dir, "corrupt"));
          yield* claimSession(good, { id: "s1" });
          yield* claimSession(corrupt, { id: "s1" });
          const goodEv = yield* appendComment(good, "Answer good");
          const corruptEv = yield* appendComment(corrupt, "Answer corrupt");
          const pair = yield* delivery.recordDelivery([
            yield* withPageTransaction(good, {}, (t) =>
              delivery.batchData(good, t, [goodEv]),
            ),
            yield* withPageTransaction(corrupt, {}, (t) =>
              delivery.batchData(corrupt, t, [corruptEv]),
            ),
          ]);
          yield* writeJsonFile(path.join(corrupt, "layer.json"), {
            format: `leaf-layer/${KERNEL_PROTOCOL + 1}`,
            packages: ["default"],
          });
          const cli = yield* runMainCli(["delivery", "read", pair.id], {
            env: envFor("claude-code", stateHome, "s1"),
          });
          assert.strictEqual(cli.exitCode, 0, cli.stderr);
          const body = JSON.parse(cli.stdout) as {
            batches: ReadonlyArray<{ page: string }>;
            findings?: ReadonlyArray<{ code: string; text: string }>;
          };
          assert.deepStrictEqual(
            body.batches.map((b) => b.page),
            [good],
          );
          assert.isTrue(
            (body.findings ?? []).some(
              (f) =>
                f.code === "delivery-partly-acknowledged" && f.text.includes(corrupt),
            ),
          );
          assert.strictEqual(yield* ackCursor(good), goodEv.seq);
          assert.strictEqual(yield* ackCursor(corrupt), 0);

          const pHandoff = yield* initPage(path.join(dir, "handoff"));
          yield* claimSession(pHandoff, { id: "s1" });
          const hPayload = yield* freezeEvents(pHandoff, [
            yield* appendComment(pHandoff, "Answer"),
          ]);
          return { pHandoff, hPayload };
        }).pipe(
          Effect.provide(
            makeAgentTestLayer(
              envFor("claude-code", stateHome, "s1", {
                LEAF_DELIVERS: String(process.pid),
              }),
            ),
          ),
        );

        yield* Effect.gen(function* () {
          const delivery = yield* Delivery;
          const thread = yield* Thread;
          yield* claimSession(handoff.pHandoff, { id: "s2" });
          const read = yield* delivery.cmdDeliveryRead(handoff.hPayload.id);
          const [ref] = answerRefsOf(
            read.batches as ReadonlyArray<{
              events: ReadonlyArray<Record<string, unknown>>;
            }>,
          );
          assert.isDefined(ref);
          assert.notStrictEqual(ref, answerRefsOf(handoff.hPayload.batches)[0]);
          assert.strictEqual(
            (yield* thread.postAnswer(ref!, { noReply: true }))["no_reply"],
            true,
          );
        }).pipe(
          Effect.provide(makeAgentTestLayer(envFor("claude-code", stateHome, "s2"))),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "space-quoted refs/waits, bad-ref & cut-short hints, and transferred-pointer refusal",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-ack-edge-" });
        const stateHome = path.join(dir, "state");
        const bareEnv = envFor("none", stateHome);

        // 1. Paths with spaces: single-word ref & quoted standalone wait command.
        const rawSpace = path.join(dir, "leaf page: v2");
        yield* fs.makeDirectory(rawSpace, { recursive: true });
        const spaceDir = yield* canonicalPath(rawSpace);
        yield* fs.writeFileString(
          path.join(spaceDir, EVENTS_FILE),
          `${JSON.stringify({
            kind: "comment",
            id: "a1b2c3d4",
            seq: 1,
            ts: "2026-12-24T12:00:00Z",
            author: "user",
            text: "Answer",
            attention: true,
          })}\n`,
        );
        const spaceRef = answerRef(spaceDir, "a1b2c3d4", null);
        assert.isFalse(/\s/.test(spaceRef));
        const noIndex = yield* runMainCli(["thread", "reply", spaceRef, "--no-reply"], {
          env: bareEnv,
        });
        assert.strictEqual(noIndex.exitCode, 1);
        assert.include(
          JSON.parse(noIndex.stdout).error,
          `no ${path.join(spaceDir, "index.html")}`,
        );

        yield* Effect.gen(function* () {
          const spaceWait = yield* initPage(path.join(dir, "leaf page"));
          yield* appendComment(spaceWait, "Hi");
          const res = yield* cmdWait(spaceWait);
          assert.strictEqual(res.exitCode, 0);
          const deliv = res.delivery as { id: string; acknowledge: string };
          assert.include(deliv.acknowledge, `leaf delivery ack ${deliv.id}`);
          assert.include(deliv.acknowledge, `\`leaf wait '${spaceWait}'\``);
        }).pipe(Effect.provide(makeAgentTestLayer(bareEnv)));

        // 2. Malformed refs point to `leaf page state <page>`; 50KB read puts cut_short in first 1000 chars.
        yield* Effect.gen(function* () {
          const delivery = yield* Delivery;
          const thread = yield* Thread;
          const page = yield* initPage(path.join(dir, "hints"));
          yield* claimSession(page, { id: "s1" });
          const asked = yield* appendComment(page, "x".repeat(50_000));
          const validRef = answerRef(page, asked.id, "s1");

          for (const bad of [
            validRef.slice(0, -3),
            validRef.slice(0, validRef.lastIndexOf("/")),
            `/gone${validRef}`,
            validRef.replace(asked.id, "00000000"),
          ]) {
            const err = yield* thread
              .postAnswer(bad, { noReply: true })
              .pipe(Effect.flip);
            assert.include(
              "reason" in err ? err.reason : err.message,
              "`leaf page state <page>`",
            );
          }

          const payload = yield* freezeEvents(page, [asked]);
          for (const noAck of [true, false]) {
            const opening = JSON.stringify(
              yield* delivery.cmdDeliveryRead(payload.id, { noAck }),
            ).slice(0, 1000);
            assert.include(opening, "`leaf page state <page> <message>`");
            assert.notInclude(opening, " > ");
          }
        }).pipe(
          Effect.provide(makeAgentTestLayer(envFor("claude-code", stateHome, "s1"))),
        );

        // 3. Explicit pointer confirmation refuses transferred page for both Claude Code and Codex.
        for (const harnessName of ["claude-code", "codex"] as const) {
          const readerSid = `reader-${harnessName}`;
          yield* Effect.gen(function* () {
            const delivery = yield* Delivery;
            const sessions = yield* Sessions;
            const claims = yield* Claims;
            const xfer = yield* initPage(path.join(dir, `xfer-${harnessName}`));
            yield* claimSession(xfer, { id: readerSid, harness: "codex" });
            const ev = yield* appendComment(xfer, "Please answer");
            const payload = yield* freezeEvents(xfer, [ev]);
            yield* sessions.promptTurn(readerSid, "reader-turn");
            if (harnessName === "codex")
              yield* recordTaken(payload, readerSid, "reader-turn");
            yield* claimSession(xfer, { id: "successor", harness: "codex" });

            const before = yield* readEvents(xfer);
            const cursor = acknowledged(before);

            const autoErr = yield* delivery
              .cmdDeliveryRead(payload.id)
              .pipe(Effect.flip);
            assert.instanceOf(autoErr, DeliveryRefusedError);
            assert.include(autoErr.reason, "only a session that holds");
            assert.deepStrictEqual(
              [yield* ackCursor(xfer), yield* readEvents(xfer)],
              [cursor, before],
            );

            const inspect = yield* delivery.cmdDeliveryRead(payload.id, {
              noAck: true,
            });
            assert.strictEqual(inspect.ack, "required");
            assert.deepStrictEqual(
              [yield* ackCursor(xfer), yield* readEvents(xfer)],
              [cursor, before],
            );

            const ackErr = yield* delivery.cmdDeliveryAck(payload.id).pipe(Effect.flip);
            assert.instanceOf(ackErr, DeliveryRefusedError);
            assert.include(ackErr.reason, "only a session that holds");
            assert.strictEqual((yield* claims.read(xfer))?.claim.id, "successor");
          }).pipe(
            Effect.provide(
              makeAgentTestLayer(envFor(harnessName, stateHome, readerSid)),
            ),
          );
        }
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
