import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Layer, Path } from "effect";
import { HttpClient, HttpClientError } from "effect/http";
import { FileLock } from "../platform/file-lock";
import { Leases } from "../platform/leases";
import { ProcessInfo } from "../platform/process-info";
import { withActivatedPage } from "../records/activation";
import type { EventRecord } from "../records/events";
import { withPageTransaction } from "../records/transaction";
import { PageServices } from "../serving/service-record";
import { canonicalPath, EVENTS_FILE, KERNEL_PROTOCOL } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { Claims } from "./claims";
import {
  CUT_SHORT,
  Delivery,
  deliveryPointerXml,
  inlineContext,
  inlineDelivery,
  jsonBlock,
  pointedDeliveryId,
  pointerContext,
  presented,
  quotedInput,
  readJsonBlock,
  reminded,
} from "./delivery";
import { Harnesses } from "./harnesses/index";
import { readPageEvents } from "./page-ops";
import { Presence } from "./presence";
import { Sessions } from "./sessions";

const DeadHttpLayer = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request) =>
    Effect.fail(
      new HttpClientError.HttpClientError({
        reason: new HttpClientError.TransportError({
          request,
          cause: new Error("unreachable"),
        }),
      }),
    ),
  ),
);

const makeDeliveryLayer = (env: Record<string, string | undefined>) => {
  const envLayer = ConfigProvider.layer(ConfigProvider.fromEnvRecord(env));
  const infra = Layer.mergeAll(
    StateHome.layer.pipe(Layer.provide(envLayer)),
    Layer.orDie(FileLock.layer),
    ProcessInfo.layer,
    DeadHttpLayer,
    envLayer,
  );
  const mid = Layer.mergeAll(
    Leases.layerNoDeps,
    Sessions.layer,
    PageServices.layer,
  ).pipe(Layer.provideMerge(infra));
  const harnessesLayer = Harnesses.layer.pipe(Layer.provideMerge(mid));
  const claimsLayer = Claims.layer.pipe(Layer.provideMerge(harnessesLayer));
  const presenceLayer = Presence.layer.pipe(Layer.provideMerge(claimsLayer));
  return Delivery.layer.pipe(
    Layer.provideMerge(presenceLayer),
    Layer.provideMerge(BunServices.layer),
  );
};

describe("agents/delivery", () => {
  it("roundtrips jsonBlock, pointer/inline context, quotedInput, and reminded", () => {
    const sample = { a: 1, b: ["hello", "world"] };
    const block = jsonBlock(sample);
    const parsed = readJsonBlock(`${block}\ntrailing line`);
    assert.isDefined(parsed);
    assert.deepStrictEqual(parsed![0], sample);
    assert.strictEqual(parsed![1], "trailing line");
    assert.isUndefined(readJsonBlock(block.slice(0, -2)));

    const xml = deliveryPointerXml("0123456789abcdef");
    assert.strictEqual(pointedDeliveryId(xml), "0123456789abcdef");

    const fakeDelivery = {
      id: "0123456789abcdef",
      batches: [{ page: "/tmp/p", events: [{ id: "e1", seq: 1 }] }],
    };
    const ptr = pointerContext(fakeDelivery);
    assert.include(ptr, "1 update");
    assert.include(ptr, "leaf delivery read 0123456789abcdef");

    const inline = inlineContext(fakeDelivery);
    const extracted = inlineDelivery(`Other plugin header\n\n${inline}\nafter`);
    assert.isDefined(extracted);
    assert.strictEqual(extracted![0]["id"], "0123456789abcdef");
    assert.strictEqual(extracted![0]["ack"], "confirmed");
    assert.strictEqual(extracted![1], "after");

    const pres = presented(fakeDelivery, "Run ack", { printed: true });
    assert.strictEqual(pres.ack, "required");
    assert.strictEqual(pres.cut_short, CUT_SHORT);

    const events: ReadonlyArray<EventRecord> = [
      {
        seq: 1,
        id: "m1",
        kind: "comment",
        author: "user",
        ts: "2026-12-24T12:00:00Z",
        revision: 1,
        text: "Please ship it",
        attention: true,
      },
      {
        seq: 2,
        id: "m2",
        kind: "comment",
        author: "user",
        ts: "2026-12-24T12:01:00Z",
        revision: 1,
        text: "Actually wait",
        attention: true,
      },
      {
        seq: 3,
        id: "u1",
        kind: "undo",
        author: "user",
        ts: "2026-12-24T12:02:00Z",
        attention: false,
        undoes: "m2",
      },
    ];
    assert.strictEqual(
      quotedInput(events, [events[0]!, events[1]!]),
      "The user wrote “Please ship it”",
    );

    const logWithReminders: ReadonlyArray<EventRecord> = [
      {
        seq: 1,
        id: "p1",
        kind: "pickup",
        author: "page",
        ts: "2026-12-24T12:00:00Z",
        attention: false,
        phase: "opened",
        session: "s1",
        turn: null,
        events: ["m1"],
      },
      {
        seq: 2,
        id: "p2",
        kind: "pickup",
        author: "page",
        ts: "2026-12-24T12:01:00Z",
        attention: false,
        phase: "opened",
        session: "s1",
        turn: null,
        events: ["m1"],
        reminder: true,
      },
    ];
    assert.strictEqual(reminded(logWithReminders, new Set(["m1"]), "s1"), true);
    assert.strictEqual(reminded(logWithReminders, new Set(["m1"]), "s2"), false);
  });

  it.live(
    "delivers, records pickup/ack, confirms from transcript, and handles read/ack + retireGoneDeliveries",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-deliv-test-" });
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
          "<!doctype html><html><head><title>Delivery</title></head><body><p>Hello</p></body></html>",
        );

        const env = {
          XDG_STATE_HOME: stateHome,
          CLAUDE_CODE_SESSION_ID: "sess-deliv",
          CLAUDE_PID: String(process.pid),
        };
        const layer = makeDeliveryLayer(env);

        yield* Effect.gen(function* () {
          const claims = yield* Claims;
          const harnesses = yield* Harnesses;
          const sessions = yield* Sessions;
          const delivery = yield* Delivery;

          const harness = (yield* harnesses.fromEnv)!;
          const claim = yield* claims.prepare(harness, pageDir, dir);
          yield* claims.publish(pageDir, claim);
          const turn = yield* sessions.promptTurn(harness.session, "turn-1");
          assert.isNotNull(turn);
          yield* withActivatedPage(pageDir, () => Effect.void);

          // Append a user comment requiring agent attention.
          const userComment = yield* withPageTransaction(pageDir, {}, (txn) =>
            txn
              .appendAdmitted({
                kind: "comment",
                author: "user",
                revision: 1,
                text: "Can you benchmark this?",
              })
              .pipe(Effect.map((r) => r.record)),
          );

          // Build and record delivery.
          const payload = yield* withPageTransaction(pageDir, {}, (txn) =>
            Effect.gen(function* () {
              const items = yield* delivery.deliverable(txn);
              assert.strictEqual(items.length, 1);
              assert.strictEqual(items[0]!.id, userComment.id);
              const batch = yield* delivery.batchData(pageDir, txn, items);
              return yield* delivery.recordDelivery([batch]);
            }),
          );

          // `delivery read --no-ack` leaves cursor unadvanced.
          const readNoAck = yield* delivery.cmdDeliveryRead(payload.id, {
            noAck: true,
          });
          assert.strictEqual(readNoAck.ack, "required");
          assert.include(readNoAck.acknowledge ?? "", payload.id);

          // Hand over inline WITHOUT confirm (transcript mode), verify awaitingAck holds it.
          const heldBatches = yield* delivery.receiveHeld(
            payload,
            harness.session,
            turn,
            { confirm: false },
          );
          assert.strictEqual(heldBatches.length, 1);

          const stillDeliverableWhileOpen = yield* withPageTransaction(
            pageDir,
            {},
            (txn) => delivery.deliverable(txn),
          );
          assert.strictEqual(stillDeliverableWhileOpen.length, 0);

          // Write inline delivery into a Claude Code JSONL transcript & confirmEntered!
          const transcriptPath = pathService.join(dir, "transcript.jsonl");
          const contextText = inlineContext({
            id: payload.id,
            batches: payload.batches.map((b) => ({ ...b })),
          });
          yield* fs.writeFileString(
            transcriptPath,
            `${JSON.stringify({
              type: "attachment",
              attachment: {
                type: "hook_additional_context",
                content: [contextText],
              },
            })}\n`,
          );
          yield* delivery.confirmEntered(harness, { transcript_path: transcriptPath });

          // Cursor advanced past userComment.seq!
          const eventsAfter = yield* readPageEvents(pageDir);
          assert.isTrue(
            eventsAfter.some(
              (e) => e.kind === "ack" && e["through"] === userComment.seq,
            ),
          );

          // Also verify explicit `delivery ack` on a second user comment.
          const second = yield* withPageTransaction(pageDir, {}, (txn) =>
            txn
              .appendAdmitted({
                kind: "comment",
                author: "user",
                revision: 1,
                text: "Second question",
              })
              .pipe(Effect.map((r) => r.record)),
          );
          const secondPayload = yield* withPageTransaction(pageDir, {}, (txn) =>
            Effect.gen(function* () {
              const items = yield* delivery.deliverable(txn);
              const batch = yield* delivery.batchData(pageDir, txn, items);
              return yield* delivery.recordDelivery([batch]);
            }),
          );
          const acked = yield* delivery.cmdDeliveryAck(secondPayload.id);
          assert.deepStrictEqual(acked, { id: secondPayload.id, ack: "confirmed" });

          const eventsAfterSecond = yield* readPageEvents(pageDir);
          assert.isTrue(
            eventsAfterSecond.some(
              (e) => e.kind === "ack" && e["through"] === second.seq,
            ),
          );

          // Removing pageDir lets retireGoneDeliveries prune deliveries cleanly.
          yield* fs.remove(pageDir, { recursive: true });
          const retired = yield* delivery.retireGoneDeliveries;
          assert.isAtLeast(retired, 2);
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
