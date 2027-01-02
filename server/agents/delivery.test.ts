import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import { cmdTaskStatus } from "../commands/task";
import { collectFindings } from "../platform/command-result";
import { withActivatedPage } from "../records/activation";
import { type EventRecord, readEvents, readPageLog } from "../records/events";
import { withPageTransaction } from "../records/transaction";
import { canonicalPath, EVENTS_FILE, KERNEL_PROTOCOL } from "../storage/files";
import { Claims } from "./claims";
import {
  CUT_SHORT,
  Delivery,
  type PresentedDelivery,
  deliveryPointerXml,
  inlineContext,
  inlineDelivery,
  jsonBlock,
  pointedDeliveryId,
  pointerContext,
  presented,
  quotedInput,
  readJsonBlock,
  wakeInputs,
} from "./delivery";
import { Harnesses } from "./harnesses/index";
import { Presence } from "./presence";
import { Sessions } from "./sessions";
import { makeAgentTestLayer } from "./test-helpers";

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

    // Pages share each clause's text, and a page delivered alone brings only its own.
    const first = {
      page: "/tmp/a",
      events: [{ id: "e1", handling: ["Reply.", "A."] }],
    };
    const second = {
      page: "/tmp/b",
      events: [{ id: "e2", handling: ["B.", "Reply."] }, { id: "e3" }],
    };
    const both = presented({ id: "0123456789abcdef", batches: [first, second] });
    assert.deepStrictEqual(both.handling, { h1: "Reply.", h2: "A.", h3: "B." });
    assert.deepStrictEqual(both.batches, [
      { page: "/tmp/a", events: [{ id: "e1", handling: ["h1", "h2"] }] },
      { page: "/tmp/b", events: [{ id: "e2", handling: ["h3", "h1"] }, { id: "e3" }] },
    ]);
    const alone = presented({ id: "0123456789abcdef", batches: [second] });
    assert.deepStrictEqual(alone.handling, { h1: "B.", h2: "Reply." });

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
  });

  it.live(
    "delivers, records pickup/ack, confirms from transcript, and handles read/ack + retireGoneDeliveries",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({
          prefix: "leaf-deliv-test-",
        });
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
        const layer = makeAgentTestLayer(env);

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
          const contextText = inlineContext(payload);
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
          yield* delivery.confirmEntered(harness, {
            transcript_path: transcriptPath,
          });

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
          assert.deepStrictEqual(acked, {
            id: secondPayload.id,
            ack: "confirmed",
          });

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
        const dir = yield* fs.makeTempDirectoryScoped({
          prefix: "leaf-deliv-full-",
        });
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

        const layer = makeAgentTestLayer({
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

          // Non-attention board moves are delivered alongside comments and picks.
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

          // Registry $events.handling and $events.answering clauses include thread anchor/actions.
          const batch0 = firstBatch.batches[0]!;
          const handlingTexts = batch0.events.flatMap(
            (ev) => (ev["handling"] ?? []) as ReadonlyArray<string>,
          );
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

          // When a user changes pick from JWT to Cookie store, readDelivery marks JWT replaced and delivers Cookie store.
          const secondPick = yield* withPageTransaction(pageDir, {}, (txn) =>
            txn
              .appendAdmitted({
                kind: "action",
                author: "user",
                widget: "auth-pick",
                verb: "choose",
                revision: 1,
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

          // quotedInput uses canonical actionSummary ("The user chose “Cookie store”") rather than raw JSON.
          const allEvents = yield* readEvents(pageDir);
          const wakeQuote = quotedInput(allEvents, [secondPick]);
          assert.strictEqual(wakeQuote, "The user chose “Cookie store”");

          // An action's name for Undo stays in the log, where it names no element too.
          const says = "Answered “Neither”";
          const answered = yield* withPageTransaction(pageDir, {}, (txn) =>
            Effect.gen(function* () {
              const { record } = yield* txn.appendAdmitted({
                kind: "action",
                author: "user",
                widget: "auth-pick",
                verb: "choose",
                revision: 1,
                detail: { value: [], words: ["Neither"] },
                summary: says,
              });
              assert.strictEqual(record["summary"], says);
              return yield* delivery.batchData(pageDir, txn, [record]);
            }),
          );
          assert.notInclude(JSON.stringify(answered), says);
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  // A widget asks one question about every row, so asking about one of them leaves the
  // rest to answer, and asking about the whole widget hands the question to the agent.
  for (const [where, place, held] of [
    ["one datum", { item: "a" }, false],
    ["one part", { part: "row:a" }, false],
    ["the whole widget", {}, true],
  ] as const)
    it.live(
      `${held ? "takes a question from" : "leaves a question with"} the user on a comment about ${where}`,
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-deliv-row-",
          });
          const page = yield* canonicalPath(pathService.join(dir, "page"));
          yield* fs.makeDirectory(pathService.join(page, "page/widgets"), {
            recursive: true,
          });
          const ledger = {
            description: "Rows to pick from.",
            attributes: { required: ["id"] },
            question: "pick",
            visual: { prefixes: ["row:"] },
            verbs: {
              pick: { detail: { properties: { row: { type: "string" } } } },
            },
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
            ["page/widgets/lf-ledger.js", "export default null;\n"],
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
                assert.deepStrictEqual(batch.questions, [
                  { id: "widget:rows", text: "Which row?" },
                ]);
              }),
            );
          }).pipe(
            Effect.provide(makeAgentTestLayer({ XDG_STATE_HOME: `${dir}/state` })),
          );
        }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
    );

  it.live("suggests a summary in a long thread's delivery unless a fork makes it", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({
        prefix: "leaf-deliv-hint-",
      });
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

        const root = yield* say({
          kind: "comment",
          author: "user",
          text: "Tea?",
        });
        const reply = { kind: "reply", parent: root.id };
        let responds = root.id;
        for (const text of ["Green", "Black", "White"]) {
          yield* say({ ...reply, author: "agent", text, responds });
          responds = (yield* say({ ...reply, author: "user", text: "And?" })).id;
        }
        yield* say({ ...reply, author: "agent", text: "Mint", responds });

        const first = yield* say({
          ...reply,
          author: "user",
          text: "Which today?",
        });
        assert.isUndefined(yield* hinted(first));
        const line = { author: "agent", text: "Looking", progress: true };
        yield* say({ ...reply, ...line });
        const second = yield* say({
          ...reply,
          author: "user",
          text: "And tomorrow?",
        });
        assert.isDefined(yield* hinted(second));
      }).pipe(Effect.provide(makeAgentTestLayer({ XDG_STATE_HOME: `${dir}/state` })));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});

const LEDGER = {
  description: "Rows to pick from and lock.",
  content: "markup",
  attributes: { required: ["id"] },
  verbatim: true,
  question: "pick",
  verbs: {
    pick: {
      detail: { properties: { row: { type: "string" } }, required: ["row"] },
    },
    lock: {
      unit: "row",
      detail: { properties: { row: { type: "string" } }, required: ["row"] },
    },
  },
  example: '<lf-ledger id="rows">Rows</lf-ledger>',
};

const choice = (attrs = "") =>
  `<lf-group id="which" label="Which plans?"><lf-options id="choice" multiple${attrs}>` +
  `<lf-option id="flag" label="Flag first">Flag first</lf-option>` +
  `<lf-option id="fill" label="Backfill first">Backfill first</lf-option>` +
  `</lf-options></lf-group>`;

/**
 * A claimed page with a multiple choice, and a ledger that asks for a `pick` and takes a
 * `lock` on any row beside it, which is quiet unless `tasks` has it give the agent work.
 * A `tick` is quiet until `done` sends it. `heard` hands the agent what is deliverable and returns its ids.
 */
const makeLedger = Effect.fnUntraced(function* (tasks = false) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const claims = yield* Claims;
  const sessions = yield* Sessions;
  const delivery = yield* Delivery;
  const dir = yield* fs.makeTempDirectoryScoped({
    prefix: "leaf-deliv-ledger-",
  });
  const pageDir = yield* canonicalPath(pathService.join(dir, "page"));
  const put = (file: string, text: string) =>
    fs.writeFileString(pathService.join(pageDir, file), text);
  const ledger =
    `<lf-group id="what" label="Which row?">` +
    `<lf-ledger id="rows">Rows</lf-ledger></lf-group>`;
  const stamp = (choices: string, rows = ledger) =>
    put(
      "index.html",
      `<!doctype html><html lang="en"><head><title>Ledger</title></head><body>` +
        `${choices}${rows}</body></html>`,
    ).pipe(
      Effect.andThen(
        withActivatedPage(pageDir, ({ activation }) =>
          Effect.sync(() => assert.isNull(activation.error)),
        ),
      ),
    );

  yield* fs.makeDirectory(pathService.join(pageDir, "page", "widgets"), {
    recursive: true,
  });
  yield* put(EVENTS_FILE, "");
  yield* put(
    "layer.json",
    JSON.stringify({
      format: `leaf-layer/${KERNEL_PROTOCOL}`,
      packages: ["default"],
    }),
  );
  const { pick, lock } = LEDGER.verbs;
  yield* put(
    "page/registry.json",
    JSON.stringify({
      "lf-ledger": {
        ...LEDGER,
        verbs: { pick, lock: tasks ? { ...lock, task: true } : lock },
      },
    }),
  );
  yield* put("page/widgets/lf-ledger.js", "export default null;\n");
  const harness = (yield* (yield* Harnesses).fromEnv)!;
  yield* claims.publish(pageDir, yield* claims.prepare(harness, pageDir, dir));
  yield* sessions.promptTurn(harness.session, "turn-1");
  yield* stamp(choice());

  const post = (event: Record<string, unknown>) =>
    withPageTransaction(pageDir, {}, (txn) =>
      txn.appendAdmitted({ author: "user", ...event }),
    ).pipe(Effect.map(({ record }) => record.id));
  const act = (widget: string, verb: string, detail: Record<string, unknown>) =>
    post({ kind: "action", revision: 1, widget, verb, detail });
  const deliverable = withPageTransaction(pageDir, {}, (txn) =>
    delivery.deliverable(txn),
  );
  const frozen = withPageTransaction(pageDir, {}, (txn) =>
    Effect.gen(function* () {
      const batch = yield* delivery.batchData(
        pageDir,
        txn,
        yield* delivery.deliverable(txn),
      );
      return yield* delivery.recordDelivery([batch]);
    }),
  );
  return {
    pageDir,
    stamp,
    /** A revision without the ledger, whose declaration the page no longer holds. */
    dropLedger: put("page/registry.json", "{}").pipe(
      Effect.andThen(fs.remove(pathService.join(pageDir, "page/widgets/lf-ledger.js"))),
      Effect.andThen(stamp(choice(), "")),
    ),
    post,
    tick: act("choice", "mark", { value: ["flag"] }),
    done: act("choice", "choose", { value: ["flag"] }),
    clear: act("choice", "choose", { value: null }),
    ledger: (verb: "lock" | "pick", row: string) => act("rows", verb, { row }),
    comment: post({ kind: "comment", revision: 1, text: "Thanks, send it." }),
    undo: (undoes: string) => post({ kind: "undo", undoes }),
    deliverable,
    /** The ids that wake an idle agent. */
    waking: withPageTransaction(pageDir, {}, (txn) =>
      Effect.gen(function* () {
        const { work } = yield* (yield* Presence).readWork(pageDir, txn.events);
        return wakeInputs(yield* delivery.deliverable(txn), work).map(({ id }) => id);
      }),
    ),
    frozen,
    heard: Effect.gen(function* () {
      const { id, batches } = yield* frozen;
      yield* delivery.cmdDeliveryAck(id);
      return batches.flatMap(({ events }) => events.map((event) => event.id));
    }),
  };
});

const idsRead = ({ batches }: PresentedDelivery) =>
  batches.flatMap((batch) =>
    (batch["events"] as ReadonlyArray<EventRecord>).map((event) => event.id),
  );

type Ledger = Effect.Success<ReturnType<typeof makeLedger>>;

describe("what the user changed beside an open question", () => {
  const onLedger = <A, E, R>(
    use: (page: Ledger) => Effect.Effect<A, E, R>,
    tasks?: boolean,
  ) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const state = yield* fs.makeTempDirectoryScoped({
        prefix: "leaf-deliv-state-",
      });
      return yield* makeLedger(tasks).pipe(
        Effect.flatMap(use),
        Effect.provide(
          makeAgentTestLayer({
            XDG_STATE_HOME: state,
            CLAUDE_CODE_SESSION_ID: "sess-ledger",
            CLAUDE_PID: String(process.pid),
          }),
        ),
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer));

  // A lock waits for no answer, so an agent that proposes moves hears of it, and hears of
  // it once.
  it.live("goes with the next delivery, once, and wakes nobody", () =>
    onLedger((p) =>
      Effect.gen(function* () {
        const first = yield* p.ledger("lock", "a");
        const second = yield* p.ledger("lock", "b");
        assert.deepStrictEqual(yield* p.deliverable, []);
        let asked = yield* p.comment;
        assert.deepStrictEqual(yield* p.heard, [first, second, asked]);
        const back = yield* p.undo(first);
        assert.deepStrictEqual(yield* p.deliverable, []);
        asked = yield* p.comment;
        assert.deepStrictEqual(yield* p.heard, [back, asked]);
        const done = yield* p.ledger("pick", "c");
        assert.deepStrictEqual(yield* p.heard, [done]);
      }),
    ),
  );

  for (const verb of ["lock", "pick"] as const)
    it.live(`hands each ${verb} that needs the agent over once`, () =>
      onLedger(
        (p) =>
          Effect.gen(function* () {
            for (const row of ["a", "b", "c"]) {
              const made = yield* p.ledger(verb, row);
              assert.deepStrictEqual(yield* p.heard, [made]);
            }
            const asked = yield* p.comment;
            assert.deepStrictEqual(yield* p.heard, [asked]);
          }),
        true,
      ),
    );

  it.live(
    "shows a late reading the Done that sent a tick, and still hands it over",
    () =>
      onLedger((p) =>
        Effect.gen(function* () {
          const { cmdDeliveryRead } = yield* Delivery;
          const asked = yield* p.comment;
          const { id } = yield* p.frozen;
          yield* p.tick;
          const done = yield* p.done;
          assert.deepStrictEqual(idsRead(yield* cmdDeliveryRead(id)), [asked, done]);
          assert.deepStrictEqual(yield* p.heard, [done]);
        }),
      ),
  );

  it.live("brings a tick, as not sent, whose Done was taken back unread", () =>
    onLedger((p) =>
      Effect.gen(function* () {
        const ticked = yield* p.tick;
        const back = yield* p.undo(yield* p.done);
        const asked = yield* p.comment;
        const { batches } = yield* p.frozen;
        assert.deepStrictEqual(
          batches[0]!.events.map((event) => [event.id, event["sent"]]),
          [
            [ticked, false],
            [back, undefined],
            [asked, undefined],
          ],
        );
      }),
    ),
  );

  const beside =
    `<lf-board id="plan"><lf-column id="order" label="Order">` +
    `<lf-card id="importer">Importer</lf-card><lf-card id="search">Search</lf-card>` +
    `<lf-card id="export">Export</lf-card></lf-column></lf-board>` +
    `<lf-draft id="note"><pre>Ships on Friday.</pre></lf-draft>`;
  const onPlan = (
    p: Ledger,
    widget: string,
    verb: string,
    detail: Record<string, unknown>,
  ) => p.post({ kind: "action", revision: 2, widget, verb, detail });
  /** What a command told the agent, by the finding it printed. */
  const told = <A, E, R>(run: Effect.Effect<A, E, R>) =>
    collectFindings(run).pipe(
      Effect.map(({ findings }) =>
        findings.flatMap(({ code, text }) =>
          code === "changed-meanwhile" ? [text] : [],
        ),
      ),
    );

  it.live("tells the agent, as it acts on an answer and finishes it, what moved", () =>
    onLedger((p) =>
      Effect.gen(function* () {
        yield* p.stamp(choice(), beside);
        const answer = yield* p.done;
        assert.deepStrictEqual(yield* p.heard, [answer]);
        const status = (state: "running" | "done") =>
          told(cmdTaskStatus(p.pageDir, answer, state));
        const move = (rank: string) =>
          onPlan(p, "plan", "move", { unit: "export", value: "order", rank });

        yield* move("01");
        const [started] = yield* status("running");
        assert.include(
          started,
          'made {"form":"move","unit":"Export","to":"Order"} on `plan`',
        );
        assert.include(started, `leaf page state ${p.pageDir} plan`);
        assert.include(started, "`invalidated` asks it again");

        // Moved on and back to where it stood when the agent last heard.
        yield* p.undo(yield* move("z"));
        yield* move("z");
        yield* move("01");
        assert.deepStrictEqual(yield* status("running"), []);

        yield* onPlan(p, "note", "edit", { value: "Ships on Monday." });
        const [finished] = yield* status("done");
        assert.include(finished, 'made {"form":"edit"} on `note`');
        assert.notInclude(finished, "Export");
        assert.deepStrictEqual(yield* p.deliverable, []);
      }),
    ),
  );

  it.live("wakes the agent once for a change made after it finished", () =>
    onLedger((p) =>
      Effect.gen(function* () {
        yield* p.stamp(choice(), beside);
        const move = (rank: string) =>
          onPlan(p, "plan", "move", { unit: "export", value: "order", rank });
        yield* move("01");
        assert.deepStrictEqual(yield* p.deliverable, []);
        const answer = yield* p.done;
        yield* p.heard;
        yield* cmdTaskStatus(p.pageDir, answer, "done");
        assert.deepStrictEqual(yield* p.deliverable, []);

        const moved = yield* move("z");
        assert.deepStrictEqual(yield* p.waking, [moved]);
        yield* move("01");
        assert.deepStrictEqual(yield* p.waking, []);
        const last = yield* move("z");
        assert.deepStrictEqual(yield* p.heard, [last]);
        assert.deepStrictEqual(yield* p.waking, []);

        // A tick waits for the Done that sends it.
        yield* p.tick;
        assert.deepStrictEqual(yield* p.waking, []);
      }),
    ),
  );

  it.live("reads on past acts on a widget the page no longer declares", () =>
    onLedger((p) =>
      Effect.gen(function* () {
        yield* p.ledger("lock", "a");
        const picked = yield* p.ledger("pick", "a");
        yield* p.dropLedger;
        const asked = yield* p.comment;
        assert.deepStrictEqual(yield* p.heard, [picked, asked]);
      }),
    ),
  );

  // The agent isn't told that a lock it's about to read of still applies.
  it.live("hands over an act taken back unread only as its undo", () =>
    onLedger(
      (p) =>
        Effect.gen(function* () {
          const back = yield* p.undo(yield* p.ledger("lock", "a"));
          const asked = yield* p.comment;
          const deleted = yield* p.undo(asked);
          assert.deepStrictEqual(yield* p.heard, [back, deleted]);
          assert.deepStrictEqual(yield* p.deliverable, []);
        }),
      true,
    ),
  );

  it.live("ends a late reading of a comment since deleted at its undo", () =>
    onLedger((p) =>
      Effect.gen(function* () {
        const { cmdDeliveryRead } = yield* Delivery;
        const asked = yield* p.comment;
        const { id } = yield* p.frozen;
        const deleted = yield* p.undo(asked);
        assert.deepStrictEqual(idsRead(yield* cmdDeliveryRead(id)), [deleted]);
        assert.deepStrictEqual(yield* p.heard, [deleted]);
      }),
    ),
  );

  it.live(
    "shows a late reading the pick that replaced the one it names, and still hands it over",
    () =>
      onLedger((p) =>
        Effect.gen(function* () {
          const { cmdDeliveryRead } = yield* Delivery;
          yield* p.ledger("pick", "a");
          const { id } = yield* p.frozen;
          const second = yield* p.ledger("pick", "b");
          assert.deepStrictEqual(idsRead(yield* cmdDeliveryRead(id)), [second]);
          assert.deepStrictEqual(yield* p.heard, [second]);
        }),
      ),
  );

  it.live(
    "tells of a tick after Done with the next delivery, once, and wakes nobody",
    () =>
      onLedger((p) =>
        Effect.gen(function* () {
          yield* p.tick;
          const done = yield* p.done;
          assert.deepStrictEqual(yield* p.heard, [done]);
          const ticked = yield* p.tick;
          assert.deepStrictEqual(yield* p.deliverable, []);
          let asked = yield* p.comment;
          assert.deepStrictEqual(yield* p.heard, [ticked, asked]);
          asked = yield* p.comment;
          assert.deepStrictEqual(yield* p.heard, [asked]);
          const again = yield* p.done;
          assert.deepStrictEqual(yield* p.heard, [again]);
        }),
      ),
  );

  it.live("hands an answer cleared over, which owes nothing until its undo", () =>
    onLedger((p) =>
      Effect.gen(function* () {
        const presence = yield* Presence;
        const owed = Effect.gen(function* () {
          const events = yield* readEvents(p.pageDir);
          const { work } = yield* presence.readWork(p.pageDir, events);
          return work.answers.map(({ input }) => input);
        });
        const done = yield* p.done;
        assert.deepStrictEqual(yield* p.heard, [done]);
        assert.deepStrictEqual(yield* owed, [done]);
        const cleared = yield* p.clear;
        assert.deepStrictEqual(yield* p.heard, [cleared]);
        assert.deepStrictEqual(yield* owed, []);
        const back = yield* p.undo(cleared);
        assert.include(yield* p.heard, back);
        assert.deepStrictEqual(yield* owed, [done]);
      }),
    ),
  );

  // An agent never told of the later pick has nothing left to do; one that was may have
  // acted on it.
  for (const [told, before, after] of [
    ["never heard of", [], []],
    ["heard of", ["opened"], []],
    ["heard of late", ["queued"], ["opened"]],
    ["was to hear of and couldn't", ["queued", "failed"], []],
  ] as const) {
    const owed = [...before, ...after].includes("opened" as never);
    it.live(
      `${owed ? "owes a finished pick again" : "leaves a finished pick done"} once a later one the agent ${told} is taken back`,
      () =>
        onLedger((p) =>
          Effect.gen(function* () {
            const presence = yield* Presence;
            const first = yield* p.ledger("pick", "a");
            yield* p.heard;
            yield* p.post({
              kind: "task_status",
              author: "agent",
              item: first,
              state: "done",
            });
            const second = yield* p.ledger("pick", "b");
            const pickup = (phase: string) =>
              p.post({
                kind: "delivery",
                author: "page",
                events: [second],
                phase,
                session: "sess-ledger",
                turn: null,
                ...(phase === "failed" && { failure: "the harness gave up" }),
              });
            yield* Effect.forEach(before, pickup);
            yield* p.undo(second);
            yield* Effect.forEach(after, pickup);
            const { work } = yield* presence.readWork(
              p.pageDir,
              yield* readEvents(p.pageDir),
            );
            assert.deepStrictEqual(
              work.answers.map(({ input }) => input),
              owed ? [first] : [],
            );
          }),
        ),
    );
  }

  it.live("delivers a rewrite with the words it replaced when the user made it", () =>
    onLedger((p) =>
      Effect.gen(function* () {
        const message = yield* p.comment;
        const rewrite = (base: string, text: string) =>
          p.post({ kind: "edit", message, base, text });
        const second = yield* rewrite(message, "B.");
        const third = yield* rewrite(second, "C.");
        yield* p.undo(second);
        const { batches } = yield* p.frozen;
        const event = batches[0]!.events.find(({ id }) => id === third)!;
        assert.deepStrictEqual([event["text"], event["was"]], ["C.", "B."]);
      }),
    ),
  );

  it.live("keeps the newest exchange out of the suggested summary once rewritten", () =>
    onLedger((p) =>
      Effect.gen(function* () {
        const delivery = yield* Delivery;
        const opened = yield* p.comment;
        const reply = { kind: "reply", parent: opened, revision: 1 };
        const said = [opened];
        const answers: Array<string> = [];
        for (const n of [1, 2, 3]) {
          const answer = {
            author: "agent",
            text: `A${n}`,
            responds: said.at(-1)!,
          };
          answers.push(yield* p.post({ ...reply, ...answer }));
          if (n < 3) said.push(yield* p.post({ ...reply, text: `U${n}` }));
        }
        const newest = said.at(-1)!;
        const suggested = Effect.fnUntraced(function* (id: string) {
          const log = (yield* readPageLog(p.pageDir))!;
          const event = log.events.find((e) => e.id === id)!;
          const batch = yield* delivery.batchData(p.pageDir, log, [event]);
          const { from, through } = batch.threads[0]!["summary_hint"] as {
            readonly from: string;
            readonly through: string;
          };
          return [from, through];
        });
        assert.deepStrictEqual(yield* suggested(newest), [opened, answers[1]]);
        const edit = {
          kind: "edit",
          message: newest,
          base: newest,
          text: "Again",
        };
        assert.deepStrictEqual(yield* suggested(yield* p.post(edit)), [
          opened,
          answers[1],
        ]);
      }),
    ),
  );
});
