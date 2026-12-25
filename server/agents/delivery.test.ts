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
import { RevisionCache } from "../source/revisions";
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
import { readEvents, readPageLog } from "../records/events";
import { Harnesses } from "./harnesses/index";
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
    RevisionCache.layer,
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
          // A hole stands for a session longer than one string can hold.
          yield* fs.writeFileString(transcriptPath, "{}\n");
          yield* fs.truncate(transcriptPath, 2 ** 31);
          yield* fs.writeFileString(
            transcriptPath,
            `\n${JSON.stringify({
              type: "attachment",
              attachment: {
                type: "hook_additional_context",
                content: [contextText],
              },
            })}\n`,
            { flag: "a" },
          );
          yield* delivery.confirmEntered(harness, { transcript_path: transcriptPath });

          // Cursor advanced past userComment.seq!
          const eventsAfter = yield* readEvents(pageDir);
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

          const eventsAfterSecond = yield* readEvents(pageDir);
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

  it.live(
    "delivers non-attention board moves alongside comments, exact registry handling clauses, replaced picks, and actionSummary wakes (Holds A-D)",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-deliv-full-" });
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
          `<!doctype html>
<html>
<head><title>Delivery Structure</title></head>
<body>
  <p id="p1">Review paragraph one.</p>
  <lf-group id="auth-ask" label="Auth store">
    <h2>Where should sessions live?</h2>
    <lf-options id="auth-pick">
      <lf-option id="opt-jwt" label="JWT token">JWT token</lf-option>
      <lf-option id="opt-cookie" label="Cookie store">Cookie store</lf-option>
    </lf-options>
  </lf-group>
  <lf-board id="board-1">
    <lf-column id="col-todo" label="To do">
      <lf-card id="card-1" label="Card One">Card One</lf-card>
    </lf-column>
    <lf-column id="col-doing" label="Doing"></lf-column>
  </lf-board>
</body>
</html>`,
        );

        const layer = makeDeliveryLayer({
          XDG_STATE_HOME: stateHome,
          CLAUDE_CODE_SESSION_ID: "sess-full",
          CLAUDE_PID: String(process.pid),
        });

        yield* Effect.gen(function* () {
          const delivery = yield* Delivery;
          yield* withActivatedPage(pageDir, () => Effect.void);

          const { cardMove, firstPick, comment } = yield* withPageTransaction(
            pageDir,
            {},
            (txn) =>
              Effect.gen(function* () {
                const { record: cardMove } = yield* txn.appendAdmitted({
                  kind: "action",
                  author: "user",
                  widget: "board-1",
                  verb: "move",
                  revision: 1,
                  detail: { unit: "card-1", value: "col-doing", rank: "0i" },
                });
                const { record: firstPick } = yield* txn.appendAdmitted({
                  kind: "action",
                  author: "user",
                  widget: "auth-pick",
                  verb: "choose",
                  revision: 1,
                  answered: true,
                  detail: { value: ["opt-jwt"] },
                });
                const { record: comment } = yield* txn.appendAdmitted({
                  kind: "comment",
                  author: "user",
                  revision: 1,
                  anchor: { element: "p1", quote: "Review paragraph one." },
                  text: "Take a look at paragraph one.",
                });
                return { cardMove, firstPick, comment };
              }),
          );

          // Hold A: non-attention board move MUST be delivered alongside comment & pick!
          const firstBatch = yield* withPageTransaction(pageDir, {}, (txn) =>
            Effect.gen(function* () {
              const items = yield* delivery.deliverable(txn);
              const ids = items.map((e) => e.id);
              assert.include(ids, cardMove.id);
              assert.include(ids, firstPick.id);
              assert.include(ids, comment.id);
              const batch = yield* delivery.batchData(pageDir, txn, items);
              return yield* delivery.recordDelivery([batch]);
            }),
          );

          // Hold B: exact registry $events.handling & $events.answering clauses + thread anchor/actions!
          const batch0 = firstBatch.batches[0]!;
          assert.isDefined(batch0.handling);
          const handlingTexts = Object.values(batch0.handling ?? {});
          assert.isTrue(
            handlingTexts.some((t) =>
              t.includes("The user already sees the action applied."),
            ),
          );
          assert.isTrue(
            handlingTexts.some((t) => t.includes("leaf task status <page>")),
          );
          assert.isTrue(
            handlingTexts.some((t) => t.includes("leaf thread reply <answer.ref>")),
          );
          const threadsList = batch0.threads ?? [];
          assert.strictEqual(threadsList.length, 1);
          assert.deepStrictEqual(
            (threadsList[0] as Record<string, unknown>)["anchor"],
            { element: "p1", quote: "Review paragraph one." },
          );

          // Hold C: user changes pick from JWT -> Cookie store; readDelivery marks JWT `replaced` and delivers Cookie store!
          const secondPick = yield* withPageTransaction(pageDir, {}, (txn) =>
            txn
              .appendAdmitted({
                kind: "action",
                author: "user",
                widget: "auth-pick",
                verb: "choose",
                revision: 1,
                answered: true,
                detail: { value: ["opt-cookie"] },
              })
              .pipe(Effect.map((r) => r.record)),
          );
          const reread = yield* delivery.readDelivery(firstBatch.id);
          const rereadBatch = reread.batches[0]!;
          assert.deepStrictEqual(rereadBatch.replaced, [firstPick.id]);
          const rereadIds = rereadBatch.events.map((e) => e["id"]);
          assert.notInclude(rereadIds, firstPick.id);
          assert.include(rereadIds, secondPick.id);

          // Hold D: quotedInput uses canonical actionSummary ("The user chose “Cookie store”"), never raw JSON!
          const allEvents = yield* readEvents(pageDir);
          const wakeQuote = quotedInput(allEvents, [secondPick]);
          assert.strictEqual(wakeQuote, "The user chose “Cookie store”");
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  // A widget asks one question about every row, so asking about one of them leaves the
  // rest to answer, and asking about the whole widget hands the question to the agent.
  for (const [where, place, held] of [
    ["one datum", { datum: "a" }, false],
    ["one part", { part: "row:a" }, false],
    ["the whole widget", {}, true],
  ] as const)
    it.live(
      `${held ? "takes a question from" : "leaves a question with"} the user on a comment about ${where}`,
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-deliv-row-" });
          const page = yield* canonicalPath(pathService.join(dir, "page"));
          yield* fs.makeDirectory(pathService.join(page, "page/widgets"), {
            recursive: true,
          });
          const ledger = {
            description: "Rows to pick from.",
            attributes: { required: ["id"] },
            awaits: { value: "pick" },
            visual: { prefixes: ["row:"] },
            verbs: { pick: { detail: { properties: { row: { type: "string" } } } } },
            example: '<lf-ledger id="rows">Rows</lf-ledger>',
          };
          for (const [file, text] of [
            [EVENTS_FILE, ""],
            [
              "layer.json",
              JSON.stringify({
                format: `leaf-layer/${KERNEL_PROTOCOL}`,
                packages: ["default"],
              }),
            ],
            ["page/registry.json", JSON.stringify({ "lf-ledger": ledger })],
            ["page/widgets/lf-ledger.js", "export function upgrade() {}\n"],
            [
              "index.html",
              '<!doctype html><html lang="en"><head><title>Rows</title></head><body>' +
                `<lf-group id="what" label="Which row?">${ledger.example}</lf-group></body></html>`,
            ],
          ] as const)
            yield* fs.writeFileString(pathService.join(page, file), text);
          yield* Effect.gen(function* () {
            const delivery = yield* Delivery;
            const presence = yield* Presence;
            yield* withActivatedPage(page, ({ activation }) =>
              Effect.sync(() => assert.isNull(activation.error)),
            );
            yield* withPageTransaction(page, {}, (txn) =>
              Effect.gen(function* () {
                const { record } = yield* txn.appendAdmitted({
                  kind: "comment",
                  author: "user",
                  revision: 1,
                  text: "What does this mean?",
                  anchor: { element: "rows", ...place },
                });
                const { work } = yield* presence.readWork(page, txn.events);
                assert.deepStrictEqual(
                  work.durable.questions.all.map(({ next_actor }) => next_actor),
                  [held ? "agent" : "user"],
                );
                const batch = yield* delivery.batchData(page, txn, [record]);
                assert.deepStrictEqual(
                  batch.events[0]!["discussed"],
                  held ? [{ id: "widget:rows", text: "Which row?" }] : undefined,
                );
              }),
            );
          }).pipe(
            Effect.provide(makeDeliveryLayer({ XDG_STATE_HOME: `${dir}/state` })),
          );
        }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
    );

  it.live("suggests a summary in a long thread's delivery unless a fork makes it", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-deliv-hint-" });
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
        "<!doctype html><html><head><title>Tea</title></head><body><p>Tea</p></body></html>",
      );
      yield* Effect.gen(function* () {
        const delivery = yield* Delivery;
        yield* withActivatedPage(page, () => Effect.void);
        const say = (event: Record<string, unknown>) =>
          withPageTransaction(page, {}, (txn) =>
            txn.appendAdmitted({ revision: 1, ...event }),
          ).pipe(Effect.map(({ record }) => record));
        const hinted = (message: EventRecord) =>
          Effect.gen(function* () {
            const log = (yield* readPageLog(page))!;
            const batch = yield* delivery.batchData(page, log, [message], {
              besideLine: true,
            });
            return batch.threads[0]!["summary_hint"];
          });

        const root = yield* say({ kind: "comment", author: "user", text: "Tea?" });
        const reply = { kind: "reply", parent: root.id };
        let responds = root.id;
        for (const text of ["Green", "Black", "White"]) {
          yield* say({ ...reply, author: "agent", text, responds });
          responds = (yield* say({ ...reply, author: "user", text: "And?" })).id;
        }
        yield* say({ ...reply, author: "agent", text: "Mint", responds });

        const first = yield* say({ ...reply, author: "user", text: "Which today?" });
        assert.isUndefined(yield* hinted(first));
        const line = { author: "agent", text: "Looking", ephemeral: true };
        yield* say({ ...reply, ...line });
        const second = yield* say({ ...reply, author: "user", text: "And tomorrow?" });
        assert.isDefined(yield* hinted(second));
      }).pipe(Effect.provide(makeDeliveryLayer({ XDG_STATE_HOME: `${dir}/state` })));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
