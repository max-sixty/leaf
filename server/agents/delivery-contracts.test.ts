/**
 * Behavioral contract tests for Leaf delivery (`server/agents/delivery.ts`,
 * `server/records/events.ts`, `server/records/admission.ts`, `server/records/activity.ts`,
 * `server/agents/wake.ts`, `server/commands/page-state.ts`).
 *
 * Covers what `server/agents/delivery.test.ts` leaves out.
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import {
  cmdPageState,
  type ThreadPageState,
  type WholePageState,
} from "../commands/page-state";
import { cmdInit } from "../pages/vendoring";
import { type FileLock } from "../platform/file-lock";
import { type PresenceReading, workState } from "../records/activity";
import { withActivatedPage } from "../records/activation";
import { admitEvents, createMemoryPageView } from "../records/admission";
import {
  type EventMap,
  type EventRecord,
  readEvents,
  unacknowledged,
} from "../records/events";
import { actionSummary } from "../records/facts";
import { cmdStamp } from "../records/stamping";
import { buildThreads, isAnswer, unsent } from "../records/threads";
import { withPageTransaction } from "../records/transaction";
import { parseSourceDocument } from "../source/html";
import { createSourceReading } from "../source/reading";
import { type ComposedRegistry } from "../source/registry";
import { loadRevision, type RevisionCache } from "../source/revisions";
import { canonicalPath, EVENTS_FILE, KERNEL_PROTOCOL } from "../storage/files";
import { Claims } from "./claims";
import {
  applyHandlingClauses,
  Delivery,
  type DeliveryBatch,
  quotedInput,
  wakeInputs,
} from "./delivery";
import { Harnesses } from "./harnesses/index";
import { makeAgentTestLayer } from "./test-helpers";
import {
  HOLDS,
  STANDS,
  changesSince,
  eventClauses,
  quietActsAsWritten,
} from "./page-ops";
import { Presence } from "./presence";
import { Sessions } from "./sessions";
import { Thread } from "./thread";
import { Wake } from "./wake";
import { cmdWait } from "./watch";

type Rec = Readonly<Record<string, unknown>>;

const PAGE_GROUP = '<lf-options id="plan-choice" settled>';
const PAGE = `<!doctype html>
<html lang="en"><head><title>t</title></head><body><main>
<lf-group id="plan-questions" label="Open questions"><section id="plan">
  <h2>Plan</h2>
  <lf-group id="plan-choice-decision" label="Which plan?">
    ${PAGE_GROUP}
      <lf-option id="flag-first" label="Flag first"><small class="lf-tag">effort: low</small><small class="lf-tag">risk: med</small> <strong>Flag first</strong> Ship dark.</lf-option>
      <lf-option id="backfill-first" label="Backfill first"><small class="lf-tag">effort: med</small><small class="lf-tag">risk: low</small> <strong>Backfill first</strong> Verify first.</lf-option>
    </lf-options>
  </lf-group>
</section></lf-group>
</main></body></html>`;

const CHANGED_PAGE = PAGE.replace(
  PAGE_GROUP,
  '<lf-options id="choice" multiple>',
).replace(
  "</section>",
  '<lf-options id="one"><lf-option id="ship">Ship</lf-option>' +
    '<lf-option id="hold">Hold</lf-option></lf-options>' +
    '<lf-draft id="letter"><pre>Pay by 8 January.</pre></lf-draft>' +
    '<lf-sample id="shown" interactive><lf-draft id="shown-draft"><pre>Shown.</pre></lf-draft></lf-sample>' +
    '<lf-board id="moves"><lf-column id="todo" label="To do">' +
    Array.from(
      { length: 6 },
      (_, i) => `<lf-card id="card-${i}">Card ${i}</lf-card>`,
    ).join("") +
    '</lf-column><lf-column id="doing" label="Doing"></lf-column></lf-board></section>',
);

const boardHtml = (
  todo: ReadonlyArray<readonly [string, string, string]>,
  done: ReadonlyArray<readonly [string, string, string]>,
) => {
  const card = ([id, attrs, title]: readonly [string, string, string]) =>
    `<lf-card id="${id}"${attrs ? ` ${attrs}` : ""}><strong>${title}</strong></lf-card>`;
  return (
    `<lf-board id="b1"><lf-column id="c-todo" label="To do">${todo.map(card).join("")}</lf-column>` +
    `<lf-column id="c-done" label="Done">${done.map(card).join("")}</lf-column></lf-board>`
  );
};

const ANSWER_REF_RE = /^([0-9a-f]{8}|[0-9a-f]{16}):([0-9a-f]{8}):(.+)$/;
const idsOf = (xs: ReadonlyArray<Rec>) => xs.map((x) => x["id"]);
const threadMsgs = (t: Rec) => t["messages"] as ReadonlyArray<Rec>;
const threadActs = (t: Rec) => t["actions"] as ReadonlyArray<Rec>;
const batchEvs = (b: Rec) => b["events"] as ReadonlyArray<Rec>;
const recAt = (obj: Rec, key: string) => obj[key] as Rec;

const clausesFor = (
  batch: { readonly handling: Rec },
  event: Rec,
): ReadonlyArray<string> => {
  const map = batch.handling as Readonly<Record<string, string>>;
  const refs = (event["handling"] as ReadonlyArray<string> | undefined) ?? [];
  return refs.map((id) => map[id]!);
};

const successfulReplies = (
  events: ReadonlyArray<EventRecord>,
  inputId: string,
): ReadonlyArray<Rec> => {
  const out: Array<Rec> = [];
  for (const thread of buildThreads(events, { within: new Map() }).values()) {
    const folded = new Map(thread.msgs.map((m) => [m.id, m] as const));
    for (const turn of thread.turns) {
      if (!isAnswer(turn) || turn.responds !== inputId) continue;
      out.push((folded.get(turn.id) ?? turn) as unknown as Rec);
    }
  }
  return out;
};

interface PageFixture {
  readonly dir: string;
  readonly pageDir: string;
  readonly writeHtml: (html: string) => Effect.Effect<void, unknown>;
  readonly stamp: (text?: string) => Effect.Effect<EventRecord, unknown>;
  readonly post: (event: Rec) => Effect.Effect<EventRecord, unknown>;
  readonly user: (event: Rec) => Effect.Effect<EventRecord, unknown>;
  readonly comment: (text: string, extra?: Rec) => Effect.Effect<EventRecord, unknown>;
  readonly agentComment: (
    text: string,
    extra?: Rec,
  ) => Effect.Effect<EventRecord, unknown>;
  readonly reply: (
    parent: string,
    text: string,
    extra?: Rec,
  ) => Effect.Effect<EventRecord, unknown>;
  readonly userReply: (
    parent: string,
    text: string,
    extra?: Rec,
  ) => Effect.Effect<EventRecord, unknown>;
  readonly resolve: (thread: string) => Effect.Effect<EventRecord, unknown>;
  readonly reopen: (thread: string) => Effect.Effect<EventRecord, unknown>;
  readonly edit: (
    message: string,
    text: string,
    extra?: Rec,
  ) => Effect.Effect<EventRecord, unknown>;
  readonly act: (
    widget: string,
    verb: string,
    detail?: Rec,
    extra?: Rec,
  ) => Effect.Effect<EventRecord, unknown>;
  readonly undo: (undoes: string) => Effect.Effect<EventRecord, unknown>;
  readonly ackThrough: (seq: number) => Effect.Effect<void, unknown>;
  readonly deliverable: Effect.Effect<ReadonlyArray<EventRecord>, unknown>;
  readonly freeze: (events: ReadonlyArray<EventRecord>) => Effect.Effect<
    {
      readonly id: string;
      readonly batch: DeliveryBatch;
    },
    unknown
  >;
  readonly heard: Effect.Effect<ReadonlyArray<string>, unknown>;
  readonly wakingSuffix: Effect.Effect<string, unknown>;
  readonly readBatchLate: (
    deliveryId: string,
    noAck?: boolean,
  ) => Effect.Effect<Rec, unknown>;
}

const withPage = <A, E, R>(
  options: {
    readonly html?: string;
    readonly packages?: ReadonlyArray<string>;
    readonly stamp?: boolean;
  },
  use: (p: PageFixture) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const dir = yield* fs.realPath(
      yield* fs.makeTempDirectoryScoped({ prefix: "leaf-deliv-contract-" }),
    );
    const stateHome = pathService.join(dir, "state");
    const pageDir = yield* canonicalPath(pathService.join(dir, "page"));
    yield* fs.makeDirectory(pageDir, { recursive: true });
    yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
    yield* fs.writeFileString(
      pathService.join(pageDir, "layer.json"),
      JSON.stringify({
        format: `leaf-layer/${KERNEL_PROTOCOL}`,
        packages: options.packages ?? ["default"],
      }),
    );
    yield* fs.writeFileString(
      pathService.join(pageDir, "index.html"),
      options.html ?? PAGE,
    );

    const layer = makeAgentTestLayer({
      XDG_STATE_HOME: stateHome,
      CLAUDE_CODE_SESSION_ID: "sess-deliv-contract",
      CLAUDE_PID: String(process.pid),
    });

    return yield* Effect.gen(function* () {
      const claims = yield* Claims;
      const harnesses = yield* Harnesses;
      const sessions = yield* Sessions;
      const delivery = yield* Delivery;
      const presence = yield* Presence;
      const wake = yield* Wake;

      const harness = (yield* harnesses.fromEnv)!;
      yield* claims.publish(pageDir, yield* claims.prepare(harness, pageDir, dir));
      yield* sessions.promptTurn(harness.session, "turn-1");
      yield* sessions.recordHookSeen(harness.session);

      if (options.stamp !== false) {
        yield* withActivatedPage(pageDir, ({ activation }) =>
          Effect.sync(() => assert.isNull(activation.error)),
        );
      }

      const provide = Effect.provideContext(
        yield* Effect.context<
          FileSystem.FileSystem | Path.Path | FileLock | RevisionCache
        >(),
      );
      const writeHtml = (html: string) =>
        fs.writeFileString(pathService.join(pageDir, "index.html"), html);
      const stamp = (text = "stamped") => provide(cmdStamp(pageDir, text));
      const post = (event: Rec) =>
        provide(
          withPageTransaction(pageDir, {}, (txn) => txn.appendAdmitted(event)).pipe(
            Effect.map((r) => r.record),
          ),
        );
      const user = (event: Rec) => post({ author: "user", ...event });
      const comment = (text: string, extra: Rec = {}) =>
        user({ kind: "comment", revision: 1, text, ...extra });
      const agentComment = (text: string, extra: Rec = {}) =>
        post({ kind: "comment", author: "agent", revision: 1, text, ...extra });
      const reply = (parent: string, text: string, extra: Rec = {}) =>
        post({
          kind: "reply",
          author: "agent",
          parent,
          responds: parent,
          text,
          ...extra,
        });
      const userReply = (parent: string, text: string, extra: Rec = {}) =>
        user({ kind: "reply", parent, text, ...extra });
      const resolve = (thread: string) => user({ kind: "resolve", thread });
      const reopen = (thread: string) => user({ kind: "reopen", thread });
      const edit = (message: string, text: string, extra: Rec = {}) =>
        user({ kind: "edit", message, base: message, text, ...extra });
      const act = (widget: string, verb: string, detail: Rec = {}, extra: Rec = {}) =>
        user({ kind: "action", revision: 1, widget, verb, detail, ...extra });
      const undo = (undoes: string) => user({ kind: "undo", undoes });
      const ackThrough = (seq: number) =>
        provide(
          withPageTransaction(pageDir, {}, (txn) => delivery.recordAck(txn, seq)),
        );
      const deliverable = provide(
        withPageTransaction(pageDir, {}, (txn) => delivery.deliverable(txn)),
      );
      const freeze = (events: ReadonlyArray<EventRecord>) =>
        provide(
          withPageTransaction(pageDir, {}, (txn) =>
            Effect.gen(function* () {
              const batch = yield* delivery.batchData(pageDir, txn, events);
              const payload = yield* delivery.recordDelivery([batch]);
              return { id: payload.id, batch: payload.batches[0]! };
            }),
          ),
        );
      const heard = Effect.gen(function* () {
        const items = yield* deliverable;
        const { id, batch } = yield* freeze(items);
        yield* delivery.cmdDeliveryAck(id);
        return batch.events.map((e) => String(e["id"]));
      });
      const wakingSuffix = provide(
        withPageTransaction(pageDir, {}, (txn) =>
          Effect.gen(function* () {
            const reading = yield* presence.readWork(pageDir, txn.events);
            const inputs = wakeInputs(
              yield* delivery.deliverable(txn, { reading }),
              reading.work,
            );
            if (inputs.length === 0) return "";
            const opening = `${pageDir} has new input, which arrives with this message.`;
            const line = yield* wake.inputLine(pageDir, txn.events, inputs);
            assert.isTrue(line.startsWith(opening), `unexpected wake line: ${line}`);
            return line.slice(opening.length);
          }),
        ),
      );
      const readBatchLate = (deliveryId: string, noAck = false) =>
        delivery.cmdDeliveryRead(deliveryId, { noAck }).pipe(
          Effect.map((res) => {
            assert.strictEqual(res.batches.length, 1);
            return res.batches[0]!;
          }),
        );

      return yield* use({
        dir,
        pageDir,
        writeHtml,
        stamp,
        post,
        user,
        comment,
        agentComment,
        reply,
        userReply,
        resolve,
        reopen,
        edit,
        act,
        undo,
        ackThrough,
        deliverable,
        freeze,
        heard,
        wakingSuffix,
        readBatchLate,
      });
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer));

// ============================================================================
// 1. Handling clauses, broken declarations & custom package `when`
// ============================================================================

describe("delivery contracts — handling clauses & declaration survival", () => {
  it.live(
    "isolates per-case $events.handling clauses, deduplicates shared clauses, and formats wait ack",
    () =>
      withPage(
        {
          html: PAGE.replace(
            "</main>",
            '<lf-options id="w" settled><lf-option id="a">A</lf-option></lf-options></main>',
          ),
        },
        (p) =>
          Effect.gen(function* () {
            const presence = yield* Presence;
            const basePick = {
              kind: "action",
              author: "user",
              revision: 1,
              widget: "w",
              verb: "choose",
              detail: { value: ["a"] },
              meaning: {
                scope: "page",
                unit: "w",
                depends: ["a", "w"],
                answer: null,
              },
            };
            const drawing = {
              strokes: [
                [
                  [0, 0],
                  [10, 10],
                ],
              ],
              box: [640, 120],
              viewport: [1200, 900],
              scheme: "light",
            };
            yield* withPageTransaction(p.pageDir, {}, (txn) =>
              txn.appendRecords(
                [
                  {
                    kind: "comment",
                    id: "c1",
                    author: "user",
                    text: "hi",
                    attention: true,
                  },
                  {
                    kind: "comment",
                    id: "c2",
                    author: "user",
                    anchor: { element: "w" },
                    drawing,
                    attention: true,
                  },
                  {
                    kind: "comment",
                    id: "c3",
                    author: "user",
                    text: "never mind",
                    attention: true,
                  },
                  {
                    kind: "resolve",
                    id: "r3",
                    author: "user",
                    thread: "c3",
                    attention: true,
                  },
                  { ...basePick, id: "p1", attention: true },
                  {
                    ...basePick,
                    id: "p2",
                    attention: true,
                    meaning: { ...basePick.meaning, scope: "thread" },
                  },
                ].map((ev, i) => ({
                  seq: txn.events.length + i + 1,
                  ts: "2026-06-01T12:00:00Z",
                  ...ev,
                })) as ReadonlyArray<EventRecord>,
              ),
            );

            const waited = yield* cmdWait(p.pageDir, { maxPasses: 1 });
            assert.strictEqual(waited.exitCode, 0);
            const envelope = waited.delivery as unknown as {
              readonly id: string;
              readonly ack: string;
              readonly acknowledge: string | null;
              readonly batches: ReadonlyArray<Rec>;
            };
            const batch = envelope.batches[0]!;
            const handling = recAt(batch, "handling") as Readonly<
              Record<string, string>
            >;
            const shown = batchEvs(batch);
            assert.strictEqual(
              Object.values(handling).length,
              new Set(Object.values(handling)).size,
            );
            assert.include(
              shown[1]!["handling"] as ReadonlyArray<string>,
              (shown[0]!["handling"] as ReadonlyArray<string>)[0]!,
            );

            const [plain, drawn, closed, resolved, onPage, inThread] = shown.map((ev) =>
              clausesFor({ handling }, ev),
            );
            const declared = (yield* presence.readWork(
              p.pageDir,
              yield* readEvents(p.pageDir),
            )).registry.$events;
            const readingDrawing = (declared.handling["comment"] ?? []).filter(
              (c) =>
                JSON.stringify(c.when) === JSON.stringify({ required: ["drawing"] }),
            )[0]!.text;
            const replying = (declared.answering["reply"] ?? [])
              .filter((c) => c.when === undefined)
              .map((c) => c.text);

            assert.strictEqual(envelope.ack, "required");
            assert.include(
              envelope.acknowledge ?? "",
              `leaf delivery ack ${envelope.id}`,
            );
            assert.include(envelope.acknowledge ?? "", "`leaf wait`");
            assert.isFalse(
              Object.values(handling).some((t) => t.includes("delivery ack")),
            );
            assert.deepStrictEqual(plain!.slice(-replying.length), replying);
            assert.include(drawn!, readingDrawing);
            assert.deepStrictEqual(
              drawn!.filter((c) => c !== readingDrawing),
              plain,
            );
            assert.deepStrictEqual(closed, plain);
            assert.deepStrictEqual(resolved, [declared.handling["resolve"]![0]!.text]);

            const pageOnly = (declared.handling["action"] ?? [])
              .filter((c) => {
                const w = c.when as Rec | undefined;
                return (
                  w !== undefined &&
                  Object.keys(w).length === 1 &&
                  "not" in w &&
                  JSON.stringify(w["not"]).includes('"const":"thread"')
                );
              })
              .map((c) => c.text);
            assert.isAbove(pageOnly.length, 0);
            for (const text of pageOnly) {
              assert.include(onPage!, text);
              assert.notInclude(inThread!, text);
            }
            const replySet = new Set(replying);
            assert.isFalse([...onPage!, ...inThread!].some((t) => replySet.has(t)));
          }),
      ),
  );

  it.live(
    "preserves active revision handling across broken page/registry.json and omits handling without layer.json",
    () =>
      withPage({}, (p) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const active = yield* loadRevision(
            p.pageDir,
            1,
            yield* readEvents(p.pageDir),
          );
          const expected = eventClauses(
            {
              kind: "comment",
              id: "c1",
              author: "user",
              text: "hi",
              answer: { kind: "reply" },
              thread: { title: null },
            },
            active.reading.registry,
          ).map((c) => c.text);
          assert.isAbove(expected.length, 0);

          yield* fs.makeDirectory(pathService.join(p.pageDir, "page"), {
            recursive: true,
          });
          yield* fs.writeFileString(
            pathService.join(p.pageDir, "page", "registry.json"),
            '{"$events": {"handling": ',
          );
          const { batch } = yield* p.freeze([yield* p.comment("hi")]);
          assert.deepStrictEqual(clausesFor(batch, batch.events[0]!), expected);

          const bareDir = yield* canonicalPath(pathService.join(p.dir, "bare"));
          yield* fs.makeDirectory(bareDir, { recursive: true });
          yield* fs.writeFileString(pathService.join(bareDir, EVENTS_FILE), "");
          yield* fs.writeFileString(pathService.join(bareDir, "index.html"), PAGE);
          const bareEv: EventRecord = {
            seq: 1,
            id: "b1",
            ts: "2026-06-01T12:00:00Z",
            kind: "comment",
            author: "user",
            revision: 1,
            text: "hello",
            attention: true,
          };
          yield* withPageTransaction(bareDir, {}, (txn) => txn.appendRecords([bareEv]));
          const bareBatch = yield* withPageTransaction(bareDir, {}, (txn) =>
            Effect.flatMap(Delivery, (d) => d.batchData(bareDir, txn, [bareEv])),
          );
          assert.deepStrictEqual(bareBatch.handling, {});
          assert.isUndefined(bareBatch.events[0]!["handling"]);
        }),
      ),
  );

  it.live(
    "evaluates a custom package clause `when` against delivered `answer.ref`",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.realPath(
          yield* fs.makeTempDirectoryScoped({ prefix: "leaf-pkg-clause-" }),
        );
        const pkgDir = pathService.join(dir, "told");
        yield* fs.makeDirectory(pkgDir, { recursive: true });
        const clause = {
          when: {
            required: ["answer"],
            properties: { answer: { required: ["ref"] } },
          },
          text: "Keep the reference.",
        };
        yield* fs.writeFileString(
          pathService.join(pkgDir, "registry.json"),
          JSON.stringify({ $events: { handling: { comment: [clause] } } }),
        );
        const pageDir = pathService.join(dir, "asked");
        const rel = pathService.relative(process.cwd(), pkgDir);
        const pkgSpec = rel.startsWith(".") ? rel : `./${rel}`;
        yield* Effect.gen(function* () {
          yield* cmdInit(pageDir, { selected: [pkgSpec] });
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            "<!doctype html><html><head><title>Release</title></head><body><p>Ship it.</p></body></html>",
          );
          yield* withActivatedPage(pageDir, ({ activation }) =>
            Effect.sync(() => assert.isNull(activation.error)),
          );
          const comment = yield* withPageTransaction(pageDir, {}, (txn) =>
            txn.appendAdmitted({
              kind: "comment",
              author: "user",
              revision: 1,
              text: "Why?",
            }),
          ).pipe(Effect.map((r) => r.record));
          const batch = yield* withPageTransaction(pageDir, {}, (txn) =>
            Effect.flatMap(Delivery, (d) => d.batchData(pageDir, txn, [comment])),
          );
          assert.isString(recAt(batch.events[0]!, "answer")["ref"]);
          assert.include(clausesFor(batch, batch.events[0]!), clause.text);
        }).pipe(
          Effect.provide(
            makeAgentTestLayer({
              XDG_STATE_HOME: pathService.join(dir, "state"),
            }),
          ),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});

// ============================================================================
// 2. Delivery eligibility: resolve rules, composing vs input-in-hand, recordless
// ============================================================================

describe("delivery contracts — attention & eligibility rules", () => {
  it.live(
    "delivers user resolve/reopen only when retiring or restoring an agent question",
    () =>
      withPage({}, (p) =>
        Effect.gen(function* () {
          const presence = yield* Presence;
          const thread = yield* Thread;
          const write = (event: Rec) =>
            Effect.gen(function* () {
              const record = yield* p.user(event);
              assert.deepStrictEqual(
                unacknowledged(yield* readEvents(p.pageDir), record.seq - 1),
                record.attention ? [record] : [],
              );
              return record;
            });

          const question = yield* write({
            kind: "comment",
            revision: 1,
            text: "Please revise the plan.",
          });
          const newest = yield* write({
            kind: "reply",
            parent: question.id,
            text: "Keep the launch small.",
          });
          assert.isTrue(question.attention && newest.attention);
          yield* p.ackThrough(newest.seq);
          yield* p.post({
            kind: "task_status",
            author: "agent",
            agent: "Claude",
            session: "sess-deliv-contract",
            turn: "turn-1",
            item: newest.id,
            state: "running",
            detail: "Revising",
          });

          assert.isFalse(
            (yield* write({ kind: "resolve", thread: question.id })).attention,
          );
          const work1 = (yield* presence.readWork(
            p.pageDir,
            yield* readEvents(p.pageDir),
          )).work;
          assert.deepStrictEqual(
            work1.answers.map((a) => a.input),
            [newest.id],
          );
          assert.deepStrictEqual(
            work1.answers[0]!.started_by.map((s) => s.item),
            [newest.id],
          );
          assert.isFalse(
            (yield* write({ kind: "reopen", thread: question.id })).attention,
          );
          assert.isFalse(
            (yield* write({ kind: "resolve", thread: question.id })).attention,
          );

          const answeredMsg = yield* p.reply(
            newest.id,
            "The plan is revised. Ship it on Friday?",
            { question: true },
          );
          assert.deepStrictEqual(
            (yield* presence.readWork(p.pageDir, yield* readEvents(p.pageDir))).work
              .answers,
            [],
          );
          const retired = yield* write({
            kind: "resolve",
            thread: question.id,
          });
          assert.isTrue(retired.attention);
          assert.isTrue(
            (yield* write({ kind: "reopen", thread: question.id })).attention,
          );

          yield* thread.postReply(
            p.pageDir,
            { parent: question.id },
            { text: "Checking.", task: { title: "Check" } },
          );
          yield* p.post({ kind: "handoff", author: "agent" });
          assert.deepStrictEqual(
            (yield* presence.readWork(p.pageDir, yield* readEvents(p.pageDir))).work
              .answers,
            [],
          );
          assert.isTrue(
            unacknowledged(yield* readEvents(p.pageDir), newest.seq).some(
              (e) => e.id === retired.id,
            ),
          );
          assert.isFalse(
            (yield* write({
              kind: "read",
              messages: [{ message: answeredMsg.id, version: answeredMsg.id }],
            })).attention,
          );
        }),
      ),
  );

  it.live(
    "tells what the user is still setting from what they changed of input already in hand",
    () =>
      withPage(
        {
          html: PAGE.replace(PAGE_GROUP, '<lf-options id="choice" multiple>').replace(
            "</section>",
            '<lf-draft id="draft"><pre>Blue room.</pre></lf-draft></section>',
          ),
        },
        (p) =>
          Effect.gen(function* () {
            const composing = yield* p.act("choice", "mark", {
              value: ["flag-first"],
            });
            assert.isFalse(composing.attention);
            assert.deepStrictEqual(unacknowledged(yield* readEvents(p.pageDir), 0), []);

            const completed = yield* p.act("choice", "choose", {
              value: ["flag-first"],
            });
            assert.isTrue(completed.attention);
            yield* p.ackThrough(completed.seq);

            yield* p.post({
              kind: "task",
              author: "agent",
              subject: { kind: "widget", id: "choice" },
              title: "Build",
            });
            const undone = yield* p.undo(completed.id);
            const changed = yield* p.act("choice", "choose", {
              value: ["backfill-first"],
            });
            const undoChanged = yield* p.undo(changed.id);
            assert.isTrue(
              undone.attention && changed.attention && undoChanged.attention,
            );

            const quiet1 = yield* p.act("draft", "edit", {
              value: "Green room.",
            });
            assert.isFalse(quiet1.attention);
            assert.isFalse((yield* p.undo(quiet1.id)).attention);
            const quiet2 = yield* p.act("draft", "edit", {
              value: "Red room.",
            });
            yield* p.post({
              kind: "task",
              author: "agent",
              subject: { kind: "widget", id: "draft" },
              title: "Edit",
            });
            const edited = yield* p.act("draft", "edit", {
              value: "Orange room.",
            });
            assert.isFalse(edited.attention);
            const ticked = yield* p.act("choice", "mark", { value: [] });
            assert.isFalse(ticked.attention);

            const { batch } = yield* p.freeze([changed, edited]);
            assert.isFalse(
              Object.values(batch.handling).some((t) =>
                String(t).includes("pressed a button"),
              ),
            );
            const ids = unacknowledged(yield* readEvents(p.pageDir), completed.seq).map(
              (e) => e.id,
            );
            for (const { id } of [quiet2, edited, ticked]) assert.notInclude(ids, id);
            assert.include(ids, undone.id);
            assert.notInclude(ids, changed.id); // #11749: taken back unread by undoChanged
            assert.include(ids, undoChanged.id);
          }),
      ),
  );

  it.live(
    "opens a task for each press of a verb that gives the agent work, and none for a quiet one",
    () =>
      withPage({ stamp: false }, (p) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const presence = yield* Presence;
          const delivery = yield* Delivery;
          yield* fs.makeDirectory(pathService.join(p.pageDir, "page", "widgets"), {
            recursive: true,
          });
          yield* fs.writeFileString(
            pathService.join(p.pageDir, "page", "widgets", "lf-archive.js"),
            "export function upgrade() {}\n",
          );
          yield* fs.writeFileString(
            pathService.join(p.pageDir, "page", "registry.json"),
            JSON.stringify({
              "lf-archive": {
                description: "Archive button.",
                attributes: { required: ["id"] },
                verbs: {
                  archive: { unit: "widget", detail: {}, task: true },
                  edit: { unit: "widget", detail: {} },
                },
                example: '<lf-archive id="row">Archive this</lf-archive>',
              },
            }),
          );
          const source = PAGE.replace(
            "</section>",
            '<lf-archive id="row">Archive this</lf-archive></section>',
          );
          yield* p.writeHtml(source);
          yield* p.stamp("rev1");

          const durable = () =>
            readEvents(p.pageDir).pipe(
              Effect.flatMap((evs) => presence.readWork(p.pageDir, evs)),
              Effect.map((r) => r.work),
            );
          assert.deepStrictEqual((yield* durable()).durable.questions.all, []);
          const quiet = yield* p.act("row", "edit");
          const first = yield* p.act("row", "archive");
          assert.isFalse(quiet.attention);
          assert.isTrue(first.attention);
          const owed = () =>
            durable().pipe(
              Effect.map((work) => work.answers.map(({ input }) => input)),
            );
          assert.deepStrictEqual(yield* owed(), [first.id]);

          const batchItems = yield* p.deliverable;
          assert.deepStrictEqual(
            batchItems.map((e) => e.id),
            [quiet.id, first.id],
          );
          const { id, batch } = yield* p.freeze(batchItems);
          assert.deepStrictEqual(
            batch.events.map((ev) => "answer" in ev),
            [false, true],
          );
          assert.deepStrictEqual(
            batch.events.map((ev) =>
              clausesFor(batch, ev).some((t) => t.includes("pressed a button")),
            ),
            [false, true],
          );
          yield* delivery.cmdDeliveryAck(id);

          const repeated = yield* p.act("row", "archive");
          assert.isTrue(repeated.attention);
          assert.isFalse((yield* p.act("row", "edit")).attention);
          yield* p.writeHtml(source.replace("Archive this", "Archive this row"));
          assert.isFalse((yield* p.stamp("rev2")).attention);
          assert.deepStrictEqual(yield* owed(), [repeated.id]);

          const undone = yield* p.undo(repeated.id);
          const fresh = yield* p.act("row", "archive", {}, { revision: 2 });
          assert.isTrue(undone.attention && fresh.attention);
          assert.deepStrictEqual(
            unacknowledged(yield* readEvents(p.pageDir), first.seq).map((e) => e.id),
            [undone.id, fresh.id],
          );

          const threadMsg = yield* p.agentComment(
            'Optional:\n\n<lf-archive id="thread-row">Archive this</lf-archive>',
            { revision: 2 },
          );
          const threadMove = yield* p.act("thread-row", "archive", {}, { revision: 2 });
          assert.isTrue(threadMove.attention);
          assert.deepStrictEqual(yield* owed(), [fresh.id, threadMove.id]);
          yield* p.post({
            kind: "reply",
            author: "agent",
            parent: threadMsg.id,
            responds: threadMove.id,
            text: "Archived.",
          });
          assert.deepStrictEqual(yield* owed(), [fresh.id]);
          assert.isTrue(
            (yield* p.act("thread-row", "archive", {}, { revision: 2 })).attention,
          );
        }),
      ),
  );

  it.live("owes a widget's answer beside the work its other button gives", () =>
    withPage({ stamp: false }, (p) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const presence = yield* Presence;
        yield* fs.makeDirectory(pathService.join(p.pageDir, "page", "widgets"), {
          recursive: true,
        });
        yield* fs.writeFileString(
          pathService.join(p.pageDir, "page", "widgets", "lf-booking.js"),
          "export function upgrade() {}\n",
        );
        const slot = { properties: { slot: { type: "string" } }, required: ["slot"] };
        yield* fs.writeFileString(
          pathService.join(p.pageDir, "page", "registry.json"),
          JSON.stringify({
            "lf-booking": {
              description:
                "A calendar that takes a booking and can ask for free times.",
              attributes: { required: ["id"] },
              question: "book",
              verbs: { book: { detail: slot }, check: { detail: slot, task: true } },
              example: '<lf-booking id="visit">Pick a time</lf-booking>',
            },
          }),
        );
        yield* p.writeHtml(
          PAGE.replace(
            "</section>",
            '<lf-group id="when" label="When?"><lf-booking id="visit">Pick a time</lf-booking></lf-group></section>',
          ),
        );
        yield* p.stamp("rev1");
        const booked = yield* p.act("visit", "book", { slot: "Friday" });
        const checked = yield* p.act("visit", "check", { slot: "Saturday" });
        const { work } = yield* presence.readWork(
          p.pageDir,
          yield* readEvents(p.pageDir),
        );
        assert.deepStrictEqual(
          work.answers.map(({ input }) => input),
          [booked.id, checked.id],
        );
      }),
    ),
  );

  it.live("keeps widget actions, withdrawals, and errors deliverable", () =>
    withPage({ stamp: false }, (p) =>
      Effect.gen(function* () {
        yield* p.writeHtml(
          PAGE.replace(
            "</section>",
            '<lf-options id="permit"><lf-option id="publish">Publish</lf-option><lf-option id="hold">Hold</lf-option></lf-options></section>',
          ),
        );
        yield* p.stamp("rev1");
        const done = yield* p.act("permit", "choose", { value: ["publish"] });
        const undone = yield* p.undo(done.id);
        const error = yield* p.post({
          kind: "error",
          author: "page",
          revision: 1,
          text: "The task view failed.",
        });
        const pending = unacknowledged(yield* readEvents(p.pageDir), 0);
        assert.isTrue([done, undone, error].every((e) => e.attention));
        assert.deepStrictEqual(
          pending.map((e) => e.id),
          [undone.id, error.id],
        );
        assert.strictEqual(pending.filter((e) => e.author === "user").length, 1);
      }),
    ),
  );
});

// ============================================================================
// 3. Thread context, sent widgets, long-thread pinning, dual-thread & resolve-only
// ============================================================================

describe("delivery contracts — thread context, sent widgets & omission", () => {
  it.live(
    "carries thread title, prior reply context, rewritten anchor quote, and resolve state",
    () =>
      withPage(
        {
          html: PAGE.replace("<h2>Plan</h2>", '<h2>Plan</h2><p id="wording">Alpha</p>'),
        },
        (p) =>
          Effect.gen(function* () {
            const threadSvc = yield* Thread;
            const titledRoot = yield* p.comment("Which space is easier to find?");
            yield* threadSvc.cmdEdit(p.pageDir, titledRoot.id, undefined, {
              title: "Workshop venue",
            });
            const { batch: titleBatch } = yield* p.freeze([titledRoot]);
            assert.deepStrictEqual(titleBatch.threads, [
              {
                id: titledRoot.id,
                title: "Workshop venue",
                anchor: null,
                resolved: null,
                elided: { messages: 0, actions: 0 },
                messages: [],
                summaries: [],
                actions: [],
              },
            ]);
            yield* p.ackThrough(titledRoot.seq);

            const opened = yield* p.comment("Keep this word.", {
              anchor: { element: "wording", quote: "Alpha" },
            });
            const answeredReply = yield* p.post({
              kind: "reply",
              author: "agent",
              parent: opened.id,
              text: "No date yet.",
            });
            yield* p.writeHtml(
              PAGE.replace("<h2>Plan</h2>", '<h2>Plan</h2><p id="wording">Beta</p>'),
            );
            yield* p.stamp("Reworded");
            yield* p.ackThrough(answeredReply.seq);

            const followed = yield* p.userReply(
              answeredReply.id,
              "And if their release slips?",
            );
            const { batch: replyBatch } = yield* p.freeze([followed]);
            assert.deepStrictEqual(idsOf(replyBatch.events), [followed.id]);
            const ans = recAt(replyBatch.events[0]!, "answer");
            assert.strictEqual(ans["kind"], "reply");
            assert.strictEqual(ans["parent"], followed.id);
            assert.strictEqual(ans["responds"], followed.id);
            const refMatch = ANSWER_REF_RE.exec(String(ans["ref"]));
            assert.isNotNull(refMatch);
            assert.strictEqual(decodeURIComponent(refMatch![3]!), p.pageDir);

            const digest = replyBatch.threads[0]!;
            assert.strictEqual(digest["id"], opened.id);
            assert.deepStrictEqual(digest["anchor"], { element: "wording" });
            assert.isNull(digest["resolved"]);
            assert.deepStrictEqual(
              threadMsgs(digest).map((m) => [m["id"], m["author"]]),
              [
                [opened.id, "user"],
                [answeredReply.id, "agent"],
              ],
            );
            assert.deepStrictEqual(threadMsgs(digest)[0]!["anchor"], {
              element: "wording",
              quote: "Alpha",
            });
            assert.deepStrictEqual(
              ((yield* cmdPageState(p.pageDir, opened.id)) as ThreadPageState)
                .content[0]!["anchor"],
              {
                element: "wording",
                quote: "Alpha",
              },
            );

            const { batch: freshBatch } = yield* p.freeze([
              yield* p.comment("Rollout?", { revision: 2 }),
            ]);
            assert.isNull(freshBatch.threads[0]!["title"]);
            assert.deepStrictEqual(freshBatch.threads[0]!["messages"], []);

            const { batch: closedBatch } = yield* p.freeze([
              yield* p.resolve(opened.id),
            ]);
            assert.strictEqual(closedBatch.threads[0]!["resolved"], "user");
          }),
      ),
  );

  it.live(
    "carries sent-widget thread markup, actions across replies/undo, dual-thread resolves, and pins asking message in long threads",
    () =>
      withPage({}, (p) =>
        Effect.gen(function* () {
          const threadSvc = yield* Thread;
          const presence = yield* Presence;
          yield* p.agentComment(
            'Which region?\n\n<lf-options id="rg"><lf-option id="r-eu" label="EU"><strong>EU</strong></lf-option></lf-options>',
          );
          const asked = yield* p.agentComment(
            'Which mitigations?\n\n<lf-options id="gm">' +
              '<lf-option id="m-cap" label="Cap retries"><strong class="lf-recommended">Cap retries</strong> Bound retry load.</lf-option>' +
              '<lf-option id="m-alert" label="Alert"><strong>Alert</strong></lf-option></lf-options>',
          );
          const chose = yield* p.act("gm", "choose", { value: ["m-cap"] });
          const { batch: pickBatch } = yield* p.freeze([chose]);
          assert.strictEqual(pickBatch.threads[0]!["id"], asked.id);
          assert.include(
            String(threadMsgs(pickBatch.threads[0]!)[0]!["text"]),
            'id="m-cap"',
          );
          assert.deepStrictEqual(pickBatch.events[0]!["excerpts"], {
            "m-cap": "Cap retries Bound retry load.",
          });
          assert.deepStrictEqual(pickBatch.events[0]!["names"], {
            "m-cap": "Cap retries",
          });
          assert.strictEqual(
            quotedInput(yield* readEvents(p.pageDir), [chose]),
            "The user chose “Cap retries Bound retry load.”",
          );

          yield* p.ackThrough(chose.seq);
          const { batch: carriedBatch } = yield* p.freeze([
            yield* p.userReply(asked.id, "that is the list"),
          ]);
          assert.deepStrictEqual(
            threadActs(carriedBatch.threads[0]!).map((a) => [
              a["author"],
              a["widget"],
              a["verb"],
              a["detail"],
            ]),
            [["user", "gm", "choose", { value: ["m-cap"] }]],
          );

          const undone = yield* p.undo(chose.id);
          assert.deepStrictEqual(
            (yield* p.freeze([undone])).batch.threads[0]!["actions"],
            [],
          );
          const rechose = yield* p.act("gm", "choose", { value: ["m-cap"] });
          const w = "“Cap retries Bound retry load.”";
          assert.strictEqual(
            quotedInput(yield* readEvents(p.pageDir), [chose, undone, rechose]),
            `The user took back ${w}; the user chose ${w}`,
          );

          // Dual-thread membership: sent widget in `origin` resolving `target`.
          const target = yield* p.comment("Replace this wording?");
          const origin = yield* p.agentComment(
            `Proposed:\n\n<lf-suggestion id="thread-answer" resolves="${target.id}"><lf-old><p>Old.</p></lf-old><lf-new><p>New.</p></lf-new></lf-suggestion>`,
          );
          yield* p.ackThrough(origin.seq);
          const accepted = yield* p.act("thread-answer", "decide", {
            outcome: "accept",
          });
          const { batch: dualBatch } = yield* p.freeze([accepted]);
          assert.deepStrictEqual(idsOf(dualBatch.events), [accepted.id]);
          assert.deepStrictEqual(dualBatch.events[0]!["threads"], [
            origin.id,
            target.id,
          ]);
          assert.deepStrictEqual(idsOf(dualBatch.threads), [origin.id, target.id]);
          const memberships = (yield* presence.readWork(
            p.pageDir,
            yield* readEvents(p.pageDir),
          )).work.durable.memberships;
          assert.deepStrictEqual(memberships.get(accepted.id), [origin.id, target.id]);
          assert.strictEqual(
            (yield* threadSvc.postReply(
              p.pageDir,
              { parent: origin.id, responds: accepted.id },
              { text: "Applied." },
            ))["parent"],
            origin.id,
          );

          // Long-thread pinning: both for direct pick and for carried gesture under elision.
          let parent = (yield* p.agentComment("How to recover?")).id;
          let askId = "";
          for (let i = 0; i < 12; i += 1) {
            const msg = yield* p.post({
              kind: "reply",
              author: i % 2 === 0 ? "agent" : "user",
              parent,
              ...(i === 2
                ? {
                    revision: 1,
                    text: 'Pick:\n\n<lf-options id="long-opts" multiple><lf-option id="restart" label="Restart"><strong>Restart</strong></lf-option></lf-options>',
                  }
                : { text: `Context turn ${i}` }),
            });
            parent = msg.id;
            if (i === 2) askId = msg.id;
          }
          const longPick = yield* p.act("long-opts", "mark", {
            value: ["restart"],
          });
          assert.isTrue(
            threadMsgs((yield* p.freeze([longPick])).batch.threads[0]!).some(
              (m) => m["id"] === askId,
            ),
          );
          yield* p.ackThrough(longPick.seq);
          const pinThread = (yield* p.freeze([
            yield* p.userReply(parent, "So, settled?"),
          ])).batch.threads[0]!;
          assert.isAbove(
            (pinThread["elided"] as { readonly messages: number }).messages,
            0,
          );
          assert.isTrue(threadMsgs(pinThread).some((m) => m["id"] === askId));
          assert.deepStrictEqual(idsOf(threadActs(pinThread)), [longPick.id]);
        }),
      ),
  );

  it.live.each([true, false])(
    "agrees with page state on floor retraction (rewritten=%s)",
    (rewritten) =>
      withPage({ stamp: false }, (p) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          yield* fs.makeDirectory(pathService.join(p.pageDir, "page"), {
            recursive: true,
          });
          const optsDecl = structuredClone(
            (yield* (yield* Presence).readWork(p.pageDir, [])).registry["lf-options"]!,
          ) as Record<string, unknown>;
          (
            optsDecl["attributes"] as { properties: Record<string, unknown> }
          ).properties["resolves"] = { type: "string" };
          yield* fs.writeFileString(
            pathService.join(p.pageDir, "page", "registry.json"),
            JSON.stringify({ "lf-options": optsDecl }),
          );
          yield* p.writeHtml(
            PAGE.replace(
              PAGE_GROUP,
              '<lf-options id="plan-choice" resolves="which">',
            ).replace(
              '<lf-option id="flag-first" label="Flag first">',
              '<lf-option id="flag-first" label="Flag first" selected>',
            ),
          );
          yield* p.stamp("rev1");
          const opened = yield* p.comment("which of these?", {
            id: "which",
            anchor: { element: "plan-choice" },
          });
          const pick = yield* p.act("plan-choice", "choose", {
            value: ["flag-first"],
          });
          yield* p.writeHtml(
            PAGE.replace(PAGE_GROUP, '<lf-options id="plan-choice" resolves="which">')
              .replace(
                '<lf-option id="flag-first" label="Flag first">',
                `<lf-option id="flag-first" label="Flag first" selected${rewritten ? " invalidated" : ""}>`,
              )
              .replace(
                "<h2>Plan</h2>",
                rewritten ? "<h2>Plan</h2>" : "<h2>Plan v2</h2>",
              ),
          );
          yield* p.stamp(rewritten ? "rewrote option" : "tidied prose");
          yield* p.ackThrough(pick.seq);
          const before = (
            (yield* cmdPageState(p.pageDir, undefined, {
              includeFinished: true,
            })) as WholePageState
          ).threads.find((t) => t.id === opened.id)!;
          assert.strictEqual(before.resolved === null, rewritten);

          const { batch } = yield* p.freeze([
            yield* p.userReply(opened.id, "so which is it now?"),
          ]);
          const after = (
            (yield* cmdPageState(p.pageDir)) as WholePageState
          ).threads.find((t) => t.id === opened.id)!;
          assert.isNull(batch.threads[0]!["resolved"]);
          assert.strictEqual(batch.threads[0]!["resolved"], after.resolved);
        }),
      ),
  );

  it.live(
    "omits settled history in resolve-only batches while keeping owed turns, edits, widget picks, and resolved-owed threads in default state",
    () =>
      withPage({}, (p) =>
        Effect.gen(function* () {
          // 1. Settled thread resolved alone omits history but keeps `about`; mixed & reopen carry messages.
          const root = yield* p.comment("Should we ship dark?", {
            anchor: { element: "plan" },
          });
          const aReply = yield* p.reply(root.id, "Ship dark first.");
          yield* p.post({
            kind: "thread_title",
            author: "agent",
            agent: "Claude",
            session: "sess-deliv-contract",
            thread: root.id,
            title: "Dark ship",
          });
          const uReply = yield* p.userReply(root.id, "Sounds good.");
          yield* p.post({
            kind: "reply",
            author: "agent",
            parent: root.id,
            responds: uReply.id,
            no_reply: true,
          });
          const resolved = yield* p.resolve(root.id);

          const digest = (yield* p.freeze([resolved])).batch.threads[0]!;
          assert.strictEqual(digest["id"], root.id);
          assert.strictEqual(digest["title"], "Dark ship");
          assert.strictEqual(digest["resolved"], "user");
          assert.deepStrictEqual(digest["messages"], []);
          assert.deepStrictEqual(digest["summaries"], []);
          assert.deepStrictEqual(digest["actions"], []);
          assert.isUndefined(digest["summary_hint"]);
          assert.deepStrictEqual(digest["elided"], { messages: 3, actions: 0 });
          assert.isDefined(digest["about"]);
          assert.deepStrictEqual(
            idsOf(threadMsgs((yield* p.freeze([uReply, resolved])).batch.threads[0]!)),
            [root.id, aReply.id],
          );
          assert.strictEqual(
            threadMsgs((yield* p.freeze([yield* p.reopen(root.id)])).batch.threads[0]!)
              .length,
            3,
          );

          // 2. Unanswered root resolved alone carries the owed root and stays in default page state.
          const owedRoot = yield* p.comment("Rename flag to rollout-v2.", {
            anchor: { element: "plan" },
          });
          assert.deepStrictEqual(
            idsOf(
              threadMsgs(
                (yield* p.freeze([yield* p.resolve(owedRoot.id)])).batch.threads[0]!,
              ),
            ),
            [owedRoot.id],
          );

          // 3. Unanswered edit resolved alone carries the edited root.
          const edRoot = yield* p.comment("Keep flag.", {
            anchor: { element: "plan" },
          });
          yield* p.reply(edRoot.id, "Keeping it.");
          yield* p.edit(edRoot.id, "Rename flag to rollout-v2.");
          const edThread = (yield* p.freeze([yield* p.resolve(edRoot.id)])).batch
            .threads[0]!;
          assert.deepStrictEqual(idsOf(threadMsgs(edThread)), [edRoot.id]);
          assert.deepStrictEqual(edThread["elided"], {
            messages: 1,
            actions: 0,
          });

          // 4. Unanswered sent-widget pick resolved alone carries pick + pins asking message.
          const pickRoot = yield* p.comment("Which mode?", {
            anchor: { element: "plan" },
          });
          const pickAsk = yield* p.reply(
            pickRoot.id,
            'Pick one:\n\n<lf-options id="mode-pick"><lf-option id="mode-a" label="Mode A">Mode A</lf-option></lf-options>',
          );
          const pickAct = yield* p.act("mode-pick", "choose", {
            value: ["mode-a"],
          });
          const pickThread = (yield* p.freeze([yield* p.resolve(pickRoot.id)])).batch
            .threads[0]!;
          assert.deepStrictEqual(idsOf(threadActs(pickThread)), [pickAct.id]);
          assert.deepStrictEqual(idsOf(threadMsgs(pickThread)), [pickAsk.id]);

          assert.include(
            ((yield* cmdPageState(p.pageDir)) as WholePageState).threads.map(
              (t) => t.id,
            ),
            owedRoot.id,
          );
        }),
      ),
  );
});

// ============================================================================
// 4. Waking-line quoting, reading-words, form excerpt, empty Done & reactions
// ============================================================================

const SUGGESTION = (id: string) =>
  `<lf-suggestion id="${id}">\n<lf-old><p>Lock the gate at dusk.</p></lf-old><lf-new><p>Lock the gate at 8 pm.</p></lf-new></lf-suggestion>`;
const DECIDED = (id: string, outcome: string) =>
  ` The user sent {"widget":"${id}","verb":"decide","detail":{"outcome":"${outcome}"},"excerpts":{"${id}":"Lock the gate at dusk. Lock the gate at 8 pm."}}`;
const TABLE_ANSWERED =
  '{"widget":"branches","verb":"done","detail":{"answered":{"csv":"Delete","nav":"Keep"},"changed":[],"left":{}},"excerpts":{"branches":"Branch csv-import new-nav"}}';

type WakeAct = "undo" | readonly [string, string, Rec];
const TABLE_ACTS: ReadonlyArray<WakeAct> = [
  ["branches", "mark", { row: "csv", answer: "Delete" }],
  ["branches", "mark", { row: "nav", answer: "Keep" }],
  [
    "branches",
    "done",
    { answered: { csv: "Delete", nav: "Keep" }, changed: [], left: {} },
  ],
];

const WAKE_LINE_CASES: ReadonlyArray<
  readonly [string, ReadonlyArray<WakeAct>, string]
> = [
  ["reject", [["gate", "decide", { outcome: "reject" }]], DECIDED("gate", "reject")],
  ["accept", [["gate", "decide", { outcome: "accept" }]], DECIDED("gate", "accept")],
  [
    "thread-suggestion-rejected",
    [["sent", "decide", { outcome: "reject" }]],
    DECIDED("sent", "reject"),
  ],
  ["table-all", TABLE_ACTS, ` The user sent ${TABLE_ANSWERED}`],
  ["table-undone", [...TABLE_ACTS, "undo"], ` The user took back ${TABLE_ANSWERED}`],
  [
    "table-some",
    [
      [
        "branches",
        "done",
        {
          answered: { csv: "Delete", nav: "Keep" },
          changed: [],
          left: { nav: "Keep" },
        },
      ],
    ],
    ` The user sent ${TABLE_ANSWERED.replace('"left":{}', '"left":{"nav":"Keep"}')}`,
  ],
  [
    "form-send",
    [["look", "choose", { values: { tone: "loud" }, changed: ["tone"] }]],
    ' The user sent {"widget":"look","verb":"choose","detail":{"values":{"tone":"loud"},"changed":["tone"]},"excerpts":{"look":"Tone Use it"}}',
  ],
  [
    "second-pick-before-heard",
    [
      ["fence", "choose", { value: ["wire"] }],
      ["fence", "choose", { value: ["none"] }],
    ],
    " The user chose “No fence”",
  ],
  [
    "unticked-after-done",
    [
      ["crops", "mark", { value: ["bean", "leek"] }],
      ["crops", "choose", { value: ["bean", "leek"] }],
      ["crops", "mark", { value: ["bean"] }],
    ],
    " The user chose “Beans” and “Leeks”",
  ],
  [
    "done-with-nothing-ticked",
    [["crops", "choose", { value: [] }]],
    ' The user sent {"widget":"crops","verb":"choose","detail":{"value":[]},"excerpts":{}}',
  ],
];

describe("delivery contracts — waking lines, descriptions, reactions & successfulReplies", () => {
  it.live(
    "quotes long comments whole, draft edits/paragraph-diffs/removals, Fleet requests, edits, and two-tab picks",
    () =>
      withPage(
        {
          packages: ["default", "fleet"],
          html: PAGE.replace(
            "</section>",
            '<lf-draft id="letter"><pre>Dear Mrs Okonjo,\n\nCould we start from May?\n\nWith thanks</pre></lf-draft>' +
              '<lf-fleet id="fleet"></lf-fleet>' +
              boardHtml([["a", "", "Merge the pull request"]], [["b", "", "B"]]) +
              '<lf-options id="fence"><lf-option id="wire" label="Wire mesh"><p>Wire mesh</p></lf-option>' +
              '<lf-option id="none" label="No fence"><p>No fence</p></lf-option></lf-options></section>',
          ),
        },
        (p) =>
          Effect.gen(function* () {
            const repeated = "Merge the pull request once the checks pass. ".repeat(10);
            const longComment = yield* p.comment(
              `${repeated}\n\nActually, don't merge it: I want to read the diff first.`,
            );
            assert.strictEqual(
              quotedInput(yield* readEvents(p.pageDir), [longComment]),
              `The user wrote “${repeated}Actually, don't merge it: I want to read the diff first.”`,
            );

            // Removal-only draft save wakes nobody, omits `words`, quotes nothing; undo quotes nothing.
            const trimmed = "Dear Mrs Okonjo,\n\nWith thanks";
            const removedSave = yield* p.act("letter", "edit", {
              value: trimmed,
            });
            const events1 = yield* readEvents(p.pageDir);
            assert.isFalse(removedSave.attention);
            const { batch: remBatch } = yield* p.freeze([removedSave]);
            assert.deepStrictEqual(remBatch.events[0]!["detail"], {
              value: trimmed,
            });
            assert.isUndefined(remBatch.events[0]!["words"]);
            assert.strictEqual(quotedInput(events1, [removedSave]), "");
            assert.strictEqual(
              quotedInput(yield* readEvents(p.pageDir), [
                yield* p.undo(removedSave.id),
              ]),
              "",
            );

            // Rev 2 draft paragraph diff names only added paragraph; non-answering board move quotes nothing.
            const rev2Letter =
              "Dear Mrs Okonjo,\n\nCould we start from June?\n\nWith thanks";
            yield* p.writeHtml(
              PAGE.replace(
                "</section>",
                `<lf-draft id="letter"><pre>${rev2Letter}</pre></lf-draft><lf-fleet id="fleet"></lf-fleet>` +
                  boardHtml([["a", "", "Merge the pull request"]], [["b", "", "B"]]) +
                  '<h3>The fence</h3><lf-options id="fence"><lf-option id="wire" label="Wire mesh"><p>Wire mesh</p></lf-option>' +
                  '<lf-option id="none" label="No fence"><p>No fence</p></lf-option></lf-options></section>',
              ),
            );
            yield* p.stamp("June");
            const addedSave = yield* p.act(
              "letter",
              "edit",
              { value: `${rev2Letter}\n\nP.S. The family sends its love.` },
              { revision: 2 },
            );
            assert.deepStrictEqual(
              (yield* p.freeze([addedSave])).batch.events[0]!["words"],
              ["P.S. The family sends its love."],
            );
            const moved = yield* p.act(
              "b1",
              "move",
              { unit: "a", value: "c-done", rank: "0i" },
              { revision: 2 },
            );
            assert.strictEqual(
              quotedInput(yield* readEvents(p.pageDir), [
                moved,
                yield* p.undo(moved.id),
              ]),
              "",
            );

            // Two-tab picks (rev 2 then rev 1), edited comment, and two Fleet requests.
            yield* p.ackThrough((yield* readEvents(p.pageDir)).at(-1)!.seq);
            yield* (yield* Thread).postReply(
              p.pageDir,
              { parent: longComment.id, responds: longComment.id },
              { text: "Noted." },
            );
            yield* p.act("fence", "choose", { value: ["wire"] }, { revision: 2 });
            const secondFence = yield* p.act(
              "fence",
              "choose",
              { value: ["none"] },
              { revision: 1 },
            );
            assert.strictEqual(yield* p.wakingSuffix, " The user chose “No fence”");

            yield* p.ackThrough(secondFence.seq);
            yield* p.post({
              kind: "task_status",
              author: "agent",
              item: secondFence.id,
              state: "done",
            });
            const editedRoot = yield* p.comment("Halve this", { revision: 2 });
            const doubled = yield* p.edit(editedRoot.id, "Double this");
            assert.strictEqual(yield* p.wakingSuffix, " The user wrote “Double this”");
            yield* p.undo(doubled.id);
            yield* p.undo(editedRoot.id);
            assert.strictEqual(yield* p.wakingSuffix, "");

            yield* p.ackThrough((yield* readEvents(p.pageDir)).at(-1)!.seq);
            for (const request of ["r1", "r2"]) {
              yield* p.act(
                "fleet",
                "close",
                {
                  request,
                  asked: "2026-01-01T10:00:00Z",
                  page_key: "tidy",
                  title: "Tidy",
                },
                { revision: 2 },
              );
            }
            const fleetLine = yield* p.wakingSuffix;
            assert.strictEqual(fleetLine.split('"verb":"close"').length - 1, 2);
            assert.include(fleetLine, '"request":"r1"');
          }),
      ),
  );

  it.live.each(WAKE_LINE_CASES)("waking line for %s", ([_label, acts, expected]) =>
    withPage(
      {
        packages: ["default", "table", "playground"],
        html: PAGE.replace(
          "</section>",
          SUGGESTION("gate") +
            '<lf-group id="g-branches" label="Delete which?"><lf-table id="branches" answers="Delete, Keep"><table>' +
            '<thead><tr><th>Branch</th></tr></thead><tbody><tr id="csv" data-recommended="Delete"><td>csv-import</td></tr>' +
            '<tr id="nav" data-recommended="Keep"><td>new-nav</td></tr></tbody></table></lf-table></lf-group>' +
            '<lf-playground id="look" label="Which tone?"><form><label id="tone">Tone <input name="tone" value="calm" /></label><button>Use it</button></form></lf-playground>' +
            '<lf-group id="g-fence" label="Which fence?"><lf-options id="fence"><lf-option id="wire" label="Wire mesh"><p>Wire mesh</p></lf-option>' +
            '<lf-option id="none" label="No fence"><p>No fence</p></lf-option></lf-options></lf-group>' +
            '<lf-group id="g-crops" label="Which crops?"><lf-options id="crops" multiple><lf-option id="bean" label="Beans"><p>Beans</p></lf-option>' +
            '<lf-option id="leek" label="Leeks"><p>Leeks</p></lf-option></lf-options></lf-group></section>',
        ),
      },
      (p) =>
        Effect.gen(function* () {
          yield* p.agentComment(`Shall I change it?\n\n${SUGGESTION("sent")}`);
          for (const act of acts) {
            if (act === "undo")
              yield* p.undo((yield* readEvents(p.pageDir)).at(-1)!.id);
            else yield* p.act(act[0], act[1], act[2]);
          }
          assert.strictEqual(yield* p.wakingSuffix, expected);
        }),
    ),
  );

  it.live(
    "spells out versioned choices on user's version, reading words across edits/restates, form excerpts, and empty Done",
    () =>
      withPage(
        {
          packages: ["default", "playground"],
          html: PAGE.replace(
            PAGE_GROUP,
            '<lf-options id="plan-choice" multiple>',
          ).replace(
            "</section>",
            '<div id="around"><lf-draft id="letter"><pre>Pay by 8 January.</pre></lf-draft></div>' +
              '<div id="fix"><lf-suggestion id="sug"><lf-old>Old rate</lf-old><lf-new>New rate</lf-new></lf-suggestion></div>' +
              '<lf-board id="moves"><lf-column id="todo" label="To do"><lf-card id="card" label="Letter">' +
              '<lf-draft id="inner"><pre>Pay by 8 January.</pre></lf-draft></lf-card></lf-column><lf-column id="doing" label="Doing"></lf-column></lf-board>' +
              `<lf-group id="kitchen-q" label="Which kitchen?"><lf-playground id="kitchen"><form><p>${"Every worktop is priced for this kitchen. ".repeat(40)}</p>` +
              `<label id="top">Worktop <input name="worktop" value="laminate" /></label><button>Build it</button></form><output name='summary'>Build it.</output></lf-playground></lf-group>` +
              '<lf-options id="empty-opts" multiple><lf-option id="x">X</lf-option></lf-options></section>',
          ),
        },
        (p) =>
          Effect.gen(function* () {
            const threadSvc = yield* Thread;
            const beforeLetter = yield* p.comment("Shorter.", {
              anchor: { element: "letter" },
            });
            const beforeFix = yield* p.comment("Shorter.", {
              anchor: { element: "fix" },
            });
            yield* p.act("letter", "edit", { value: "Pay by 15 January." });
            yield* p.act("inner", "edit", { value: "Pay by 15 January." });
            yield* p.act("sug", "decide", { outcome: "accept" });

            const afterComments = [
              yield* p.comment("Check.", { anchor: { element: "letter" } }),
              yield* p.comment("Check.", { anchor: { element: "around" } }),
              yield* p.comment("Check.", { anchor: { element: "fix" } }),
            ];
            const excerptOf = (list: ReadonlyArray<EventRecord>) =>
              p.freeze(list).pipe(
                Effect.map(({ batch }) => {
                  const byId = new Map(
                    batch.threads.map((t) => [
                      String(t["id"]),
                      recAt(t, "about")["excerpt"],
                    ]),
                  );
                  return list.map((c) => byId.get(c.id));
                }),
              );
            assert.deepStrictEqual(yield* excerptOf(afterComments), [
              "Pay by 15 January.",
              "Pay by 15 January.",
              "New rate",
            ]);
            assert.deepStrictEqual(yield* excerptOf([beforeLetter, beforeFix]), [
              "Pay by 8 January.",
              "Old rate New rate",
            ]);
            assert.deepStrictEqual(
              (
                (yield* p.act("sug", "decide", {
                  outcome: "reject",
                })) as EventMap["action"]
              ).facts?.excerpts,
              { sug: "Old rate New rate" },
            );
            const cardMove = yield* p.act("moves", "move", {
              unit: "card",
              value: "doing",
              rank: "n",
            });
            assert.deepStrictEqual(
              (yield* p.freeze([cardMove])).batch.events[0]!["excerpts"],
              { card: "Pay by 15 January." },
            );
            assert.strictEqual(
              (yield* threadSvc.cmdComment(p.pageDir, "Is this date right?", {
                element: "letter",
                title: "Letter",
              })).facts?.element?.excerpt,
              "Pay by 15 January.",
            );

            // Playground excerpt stays bounded (< 1500 chars) and `tune` omits `excerpts`.
            yield* p.act("kitchen", "choose", {
              values: { worktop: "quartz" },
              changed: ["worktop"],
              says: { summary: "Build it." },
            });
            yield* p.act("kitchen", "tune", {
              values: { worktop: "laminate" },
            });
            const wholeState = (yield* cmdPageState(p.pageDir)) as WholePageState;
            const sentK = wholeState.state.find(
              (e) => e["widget"] === "kitchen" && e["verb"] === "choose",
            )!;
            const tunedK = wholeState.state.find(
              (e) => e["widget"] === "kitchen" && e["verb"] === "tune",
            )!;
            assert.isTrue(
              String(recAt(sentK, "excerpts")["kitchen"]).startsWith(
                "Every worktop is priced",
              ),
            );
            assert.isUndefined(tunedK["excerpts"]);
            assert.isBelow(JSON.stringify(sentK).length, 1500);
            assert.isBelow(JSON.stringify(tunedK).length, 1500);

            // A Done with nothing picked names nothing.
            const emptyEv = (yield* p.freeze([
              yield* p.act("empty-opts", "choose", { value: [] }),
            ])).batch.events[0]!;
            assert.deepStrictEqual(emptyEv["subject"], {
              kind: "widget",
              id: "empty-opts",
            });
            assert.deepStrictEqual(emptyEv["detail"], { value: [] });
            assert.isUndefined(emptyEv["excerpts"]);
            assert.isUndefined(emptyEv["names"]);

            // Versioned choice + agent reply restating a draft.
            const ref = String(
              recAt(
                (yield* p.freeze([
                  yield* p.comment("Formal.", {
                    anchor: { element: "letter" },
                  }),
                ])).batch.events[0]!,
                "answer",
              )["ref"],
            );
            yield* p.heard;
            yield* p.writeHtml(
              PAGE.replace(PAGE_GROUP, '<lf-options id="plan-choice" multiple>')
                .replace("Ship dark.", "Ship behind the flag, reworded.")
                .replace(
                  "<strong>Flag first</strong>",
                  "<strong>Reworded choice</strong>",
                )
                .replace(
                  "</section>",
                  '<lf-draft id="letter" invalidated><pre>Dear Mr Lee,</pre></lf-draft></section>',
                ),
            );
            assert.strictEqual(
              (yield* threadSvc.postAnswer(ref, {
                element: "letter",
                done: true,
                text: "Made it formal.",
              })).facts?.element?.excerpt,
              "Dear Mr Lee,",
            );
            assert.strictEqual(
              (yield* p.comment("Shorter.", {
                revision: 2,
                anchor: { element: "letter" },
              })).facts?.element?.excerpt,
              "Dear Mr Lee,",
            );

            const choseV1 = yield* p.act(
              "plan-choice",
              "mark",
              { value: ["flag-first"] },
              { revision: 1 },
            );
            const doneV2 = yield* p.act(
              "plan-choice",
              "choose",
              { value: ["flag-first"] },
              { revision: 2 },
            );
            const { batch: vBatch } = yield* p.freeze([choseV1, doneV2]);
            const expSays = {
              "flag-first": "effort: low risk: med Flag first Ship dark.",
            };
            const expNames = { "flag-first": "Flag first" };
            assert.deepStrictEqual(vBatch.events[0]!["names"], expNames);
            assert.deepStrictEqual(vBatch.events[1]!["excerpts"], {
              "flag-first":
                "effort: low risk: med Reworded choice Ship behind the flag, reworded.",
            });
            assert.deepStrictEqual(vBatch.events[1]!["names"], expNames);
            const inForce = (
              (yield* cmdPageState(p.pageDir)) as WholePageState
            ).state.find((e) => e["seq"] === choseV1.seq)!;
            for (const key of ["subject", "threads", "excerpts", "names"] as const)
              assert.deepStrictEqual(inForce[key], vBatch.events[0]![key]);
            const uEv = (yield* p.freeze([yield* p.undo(choseV1.id)])).batch.events[0]!;
            assert.deepStrictEqual(uEv["excerpts"], expSays);
            assert.deepStrictEqual(uEv["names"], expNames);
          }),
      ),
  );

  it.live(
    "wakes on emoji reactions with settled questions and folds successfulReplies accurately",
    () =>
      withPage({}, (p) =>
        Effect.gen(function* () {
          const threadSvc = yield* Thread;
          const q = yield* threadSvc.cmdComment(p.pageDir, "Forty?", {
            question: true,
          });
          const cut = yield* p.user({
            kind: "comment",
            revision: 1,
            emoji: "✂️",
          });
          const nod = yield* p.user({
            kind: "reply",
            parent: q.id,
            emoji: "👍",
          });
          assert.isTrue(cut.attention && nod.attention);
          const work = (yield* (yield* Presence).readWork(
            p.pageDir,
            yield* readEvents(p.pageDir),
          )).work;
          assert.deepStrictEqual(wakeInputs([cut, nod], work), [cut, nod]);
          const byId = new Map(
            (yield* p.freeze([cut, nod])).batch.events.map(
              (e) => [String(e["id"]), e] as const,
            ),
          );
          assert.strictEqual(byId.get(cut.id)!["emoji"], "✂️");
          assert.strictEqual(recAt(byId.get(cut.id)!, "answer")["kind"], "reply");
          assert.deepStrictEqual(
            idsOf(byId.get(nod.id)!["settled"] as ReadonlyArray<Rec>),
            [`message:${q.id}`],
          );

          // Synthetic `successfulReplies` matching + edit/undo/no_reply/emoji folding.
          const root = {
            kind: "comment",
            author: "user",
            id: "root",
            seq: 1,
            ts: "2026-06-01T12:00:00Z",
            attention: true,
          };
          const inp = {
            kind: "reply",
            author: "user",
            id: "input",
            parent: "root",
            seq: 2,
            ts: "2026-06-01T12:00:01Z",
            attention: true,
          };
          const ans = {
            kind: "reply",
            author: "agent",
            id: "reply-1",
            seq: 3,
            ts: "2026-06-01T12:00:02Z",
            parent: "root",
            responds: "input",
            text: "Checked",
            attention: false,
          };
          for (const [changes, ok] of [
            [{}, true],
            [{ failure: "turn_failed" }, false],
            [{ parent: "input", responds: "later-input" }, false],
            [{ parent: "input", responds: undefined }, false],
            [{ author: "user" }, false],
            [{ kind: "comment" }, false],
          ] as const) {
            assert.strictEqual(
              successfulReplies(
                [
                  root,
                  inp,
                  { ...ans, ...changes },
                ] as unknown as ReadonlyArray<EventRecord>,
                "input",
              ).length,
              ok ? 1 : 0,
            );
          }

          const asked = yield* p.comment("Question?");
          const reply = yield* threadSvc.postReply(
            p.pageDir,
            { parent: asked.id, responds: asked.id },
            { text: "blank  text" },
          );
          yield* threadSvc.cmdEdit(p.pageDir, reply.id, "first revision");
          const [secondEdit] = yield* threadSvc.cmdEdit(
            p.pageDir,
            reply.id,
            "`finance-ops pages` text",
          );
          const [folded] = successfulReplies(yield* readEvents(p.pageDir), asked.id);
          assert.strictEqual(folded!["id"], reply.id);
          assert.strictEqual(folded!["text"], "`finance-ops pages` text");
          assert.deepStrictEqual(
            {
              id: recAt(folded!, "edited")["id"],
              was: recAt(folded!, "edited")["was"],
            },
            { id: secondEdit!.id, was: "first revision" },
          );
          yield* p.undo(asked.id);
          assert.deepStrictEqual(
            idsOf(successfulReplies(yield* readEvents(p.pageDir), asked.id)),
            [reply.id],
          );

          const quiet = yield* p.comment("Thanks");
          const quietNod = yield* threadSvc.postReply(
            p.pageDir,
            { parent: quiet.id, responds: quiet.id },
            { noReply: true },
          );
          assert.deepStrictEqual(
            idsOf(successfulReplies(yield* readEvents(p.pageDir), quiet.id)),
            [quietNod.id],
          );
          yield* p.undo(quiet.id);
          assert.deepStrictEqual(
            successfulReplies(yield* readEvents(p.pageDir), quiet.id),
            [],
          );

          const reacted = yield* p.comment("Ship it");
          const thumbs = yield* threadSvc.postReply(
            p.pageDir,
            { parent: reacted.id, responds: reacted.id },
            { emoji: "👍" },
          );
          assert.deepStrictEqual(
            idsOf(successfulReplies(yield* readEvents(p.pageDir), reacted.id)),
            [thumbs.id],
          );
        }),
      ),
  );
});

// ============================================================================
// 5. Decisions (`waiting`/`questions`), playground settings, `meaning.state`, `about`
// ============================================================================

describe("delivery contracts — decisions, playground settings, meaning.state & section about", () => {
  it.live(
    "carries `waiting` on picks, the page's open `questions` with an update owed a reply, and strips `meaning.state`",
    () =>
      withPage(
        {
          html: PAGE.replace(
            "</section>",
            '</section><lf-group id="ship-ask" label="Ship on Friday?"><h2 id="ship-ask-h">Ship on Friday?</h2>' +
              '<lf-options id="permit"><lf-option id="publish">Publish</lf-option><lf-option id="hold">Private</lf-option></lf-options>' +
              '<lf-options id="rename"><lf-option id="keep">Keep</lf-option><lf-option id="change">Rename</lf-option></lf-options></lf-group>' +
              '<p id="aside">An aside.</p>',
          ),
        },
        (p) =>
          Effect.gen(function* () {
            const askAbout = (element: string) =>
              p.comment("Show me.", { anchor: { element } }).pipe(
                Effect.flatMap((r) =>
                  p.reply(r.id, "Try it before choosing.", {
                    agent: "Claude",
                    revision: 1,
                    question: true,
                  }),
                ),
              );
            const aboutQ = yield* askAbout("ship-ask");
            const asideQ = yield* askAbout("aside");
            const pick = yield* p.act("permit", "choose", {
              value: ["publish"],
            });
            assert.isDefined((pick as EventMap["action"]).meaning.state);
            const { batch: pickBatch } = yield* p.freeze([pick]);
            const delivered = pickBatch.events[0]!;
            const meaning = recAt(delivered, "meaning");
            assert.isUndefined(meaning["state"]);
            assert.strictEqual(meaning["scope"], "page");
            assert.strictEqual(meaning["unit"], "permit");
            assert.deepStrictEqual(meaning["depends"], ["permit", "publish"]);
            assert.deepStrictEqual(delivered["waiting"], [
              { id: `message:${aboutQ.id}`, text: "Try it before choosing." },
            ]);
            assert.isTrue(
              clausesFor(pickBatch, delivered).some((t) => t.includes("`waiting`")),
            );

            yield* p.undo(pick.id);
            const commentOn = (element: string) =>
              p
                .comment("Previews first.", { anchor: { element } })
                .pipe(
                  Effect.flatMap((c) =>
                    p
                      .freeze([c])
                      .pipe(Effect.map((r) => [r.batch, r.batch.events[0]!] as const)),
                  ),
                );
            const [optBatch, optEv] = yield* commentOn("publish");
            const open = [
              { id: "widget:permit", text: "Ship on Friday?" },
              { id: "widget:rename", text: "Ship on Friday?" },
              { id: `message:${aboutQ.id}`, text: "Try it before choosing." },
              { id: `message:${asideQ.id}`, text: "Try it before choosing." },
            ];
            assert.deepStrictEqual(optBatch.questions, open);
            assert.isTrue(
              clausesFor(optBatch, optEv).some(
                (t) =>
                  t.includes("`--blocks <id>`") &&
                  t.includes(HOLDS) &&
                  t.includes(STANDS),
              ),
            );
            // A comment about something else is told of them too: its work can still
            // change what they ask.
            assert.deepStrictEqual((yield* commentOn("aside"))[0].questions, open);
            assert.isUndefined(pickBatch.questions);

            // A pick names the question asked in words about its widget even while a
            // task holds that question, so the agent can close it.
            yield* p.post({
              kind: "task",
              author: "agent",
              agent: "Claude",
              subject: { kind: "page" },
              title: "Build it to try",
              blocks: [`message:${aboutQ.id}`],
            });
            const early = yield* p.act("permit", "choose", { value: ["hold"] });
            assert.deepStrictEqual(
              idsOf(
                (yield* p.freeze([early])).batch.events[0]![
                  "waiting"
                ] as ReadonlyArray<Rec>,
              ),
              [`message:${aboutQ.id}`],
            );
            yield* p.undo(early.id);

            const tc = yield* p.comment("To whom?", {
              anchor: { element: "permit" },
            });
            const ref = String(
              recAt((yield* p.freeze([tc])).batch.events[0]!, "answer")["ref"],
            );
            yield* (yield* Thread).postAnswer(ref, {
              question: true,
              text:
                'Depends:\n\n<lf-group id="store-ask" label="Which store?"><lf-options id="store">' +
                '<lf-option id="own">Its own</lf-option><lf-option id="shared">Shared</lf-option></lf-options></lf-group>' +
                '<lf-group id="queue-ask" label="Which queue?"><lf-options id="queue">' +
                '<lf-option id="fast">Fast</lf-option><lf-option id="slow">Slow</lf-option></lf-options></lf-group>',
            });
            const uReply = yield* p.userReply(tc.id, "Its own.");
            assert.deepStrictEqual(
              idsOf((yield* p.freeze([uReply])).batch.questions ?? []),
              [
                "widget:permit",
                "widget:rename",
                "widget:store",
                "widget:queue",
                `message:${aboutQ.id}`,
                `message:${asideQ.id}`,
              ],
            );
          }),
      ),
  );

  it.live(
    "tells of a playground's last settings with a comment made elsewhere, once, until it is sent",
    () => {
      const pg = (id: string) =>
        `<lf-group id="${id}-q" label="Which radius?"><lf-playground id="${id}" controls="top">` +
        `<form><label id="${id}-radius">Radius <input type="range" name="radius" value="8" max="20" /></label><button>Use these settings</button></form>` +
        `<output name="summary">Build it.</output></lf-playground></lf-group>`;
      return withPage(
        {
          packages: ["playground"],
          html: `<!doctype html><html lang="en"><head><title>t</title></head><body><main>${pg("notify")}<p id="aside">Aside.</p></main></body></html>`,
        },
        (p) =>
          Effect.gen(function* () {
            const delivery = yield* Delivery;
            const tune = (w: string, radius: number) =>
              p.act(w, "tune", { values: { radius } });
            const aside = p.comment("Too long.", { anchor: { element: "aside" } });
            const told = Effect.gen(function* () {
              const { id, batch } = yield* p.freeze(yield* p.deliverable);
              yield* delivery.cmdDeliveryAck(id);
              return batch;
            });

            // The moves alone wake nobody.
            for (const radius of [12, 4]) yield* tune("notify", radius);
            const last = yield* tune("notify", 6);
            yield* p.undo((yield* tune("notify", 9)).id);
            assert.deepStrictEqual(yield* p.deliverable, []);

            const first = yield* aside;
            const batch = yield* told;
            assert.deepStrictEqual(
              batch.events.map((ev) => [ev["id"], ev["detail"], ev["sent"]]),
              [
                [last.id, { values: { radius: 6 } }, false],
                [first.id, undefined, undefined],
              ],
            );
            assert.deepStrictEqual(
              batch.events.map((ev) =>
                clausesFor(batch, ev).some((t) =>
                  t.includes("saved this without asking"),
                ),
              ),
              [true, false],
            );

            // The same settings aren't told again.
            const again = yield* aside;
            assert.deepStrictEqual(yield* p.heard, [again.id]);

            // Once the playground is sent, the settings before it don't ride along.
            yield* tune("notify", 3);
            const submit = {
              values: { radius: 3 },
              changed: ["radius"],
              says: { summary: "Build it." },
            };
            const sent = yield* p.act("notify", "choose", submit);
            const [sentEvent, ...rest] = (yield* told).events;
            assert.deepStrictEqual(rest, []);
            assert.strictEqual(sentEvent!["id"], sent.id);
            assert.deepStrictEqual(sentEvent!["detail"], submit);
            const second = yield* aside;
            assert.deepStrictEqual(yield* p.heard, [second.id]);

            // What the user sets after sending it does, and so does one in a thread.
            const after = yield* tune("notify", 5);
            const asked = yield* p.agentComment(`Try this one.\n\n${pg("sent")}`);
            const inThread = yield* tune("sent", 2);
            const reply = yield* p.userReply(asked.id, "Too sharp.");
            assert.deepStrictEqual(yield* p.heard, [after.id, inThread.id, reply.id]);
          }),
      );
    },
  );

  it.live(
    "carries section `about` excerpt on bare section threads and `names` on `viewing` comments",
    () => {
      const longBody = Array.from({ length: 120 }, (_, i) => `word${i}`).join(" ");
      return withPage(
        {
          html:
            `<!doctype html><html lang="en"><head><title>Excerpts</title></head><body>` +
            `<section id="long-sec"><h2>Rollout Plan</h2><p>${longBody}</p></section>` +
            `<section id="bare-sec"><p>No heading here.</p></section></body></html>`,
        },
        (p) =>
          Effect.gen(function* () {
            const secC = yield* p.comment("Split into two phases.", {
              anchor: { element: "long-sec" },
            });
            const quotedC = yield* p.comment("Rename.", {
              anchor: { element: "long-sec", quote: "word0 word1" },
            });
            const drawnC = yield* p.user({
              kind: "comment",
              revision: 1,
              anchor: { element: "long-sec" },
              drawing: {
                strokes: [
                  [
                    [0, 0],
                    [10, 10],
                  ],
                ],
                box: [640, 120],
                viewport: [1200, 900],
                scheme: "light",
                excerpt: "Rollout Plan",
              },
            });
            const viewC = yield* p.comment("Looks clean.", {
              viewing: ["long-sec", "bare-sec"],
            });
            const { batch } = yield* p.freeze([secC, quotedC, drawnC, viewC]);
            const evById = new Map(
              batch.events.map((e) => [String(e["id"]), e] as const),
            );
            const thById = new Map(
              batch.threads.map((t) => [String(t["id"]), t] as const),
            );

            const secAbout = recAt(thById.get(secC.id)!, "about") as Readonly<
              Record<string, string>
            >;
            assert.strictEqual(secAbout["name"], "Rollout Plan");
            assert.isTrue(
              secAbout["excerpt"]!.startsWith("word0 ") &&
                secAbout["excerpt"]!.endsWith("…"),
            );
            assert.isAtMost(secAbout["excerpt"]!.length, 400);
            assert.isUndefined(evById.get(secC.id)!["excerpts"]);
            assert.isUndefined(thById.get(quotedC.id)!["about"]);
            assert.isUndefined(thById.get(drawnC.id)!["about"]);
            assert.isUndefined(evById.get(viewC.id)!["excerpts"]);
            assert.deepStrictEqual(evById.get(viewC.id)!["names"], {
              "long-sec": "Rollout Plan",
            });

            assert.deepStrictEqual(
              (yield* p.freeze([yield* p.userReply(secC.id, "By week.")])).batch
                .threads[0]!["about"],
              secAbout,
            );
            assert.deepStrictEqual(
              ((yield* cmdPageState(p.pageDir, secC.id)) as ThreadPageState).thread
                .about,
              secAbout,
            );
          }),
      );
    },
  );
});

// ============================================================================
// 6. Pure-fold quiet acts, untitled lists & invalidated answer-in-words
// ============================================================================

describe("delivery contracts — pure-fold quiet acts, untitled lists & invalidated words", () => {
  const loadRegistry = (...packages: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({
        prefix: "leaf-fold-reg-",
      });
      const pageDir = pathService.join(dir, "p");
      return yield* Effect.gen(function* () {
        yield* cmdInit(pageDir, {
          selected: packages.length > 0 ? packages : ["default"],
        });
        return (yield* (yield* Presence).readWork(pageDir, [])).registry;
      }).pipe(
        Effect.provide(
          makeAgentTestLayer({
            XDG_STATE_HOME: pathService.join(dir, "state"),
          }),
        ),
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer));

  const IDLE_PRESENCE: PresenceReading = {
    claim_session: null,
    claim_agent: null,
    claim_harness: null,
    claim_active: false,
    claim_live: false,
    claim_paused: false,
    claim_session_ended: false,
    session_alive: false,
    listening: false,
    live_turn: null,
    turn: null,
    turn_closed: null,
    turn_opened: null,
    session_began: null,
    claimed_at: null,
    turn_takes_input: true,
    session_cwd: null,
    input_wakes: false,
    handoff: {},
    unanswered_wake: null,
  };

  const fold = (
    pages: string | Readonly<Record<number, string>>,
    rawEvents: ReadonlyArray<Rec>,
    registry: ComposedRegistry,
  ) => {
    const readings = new Map<number, ReturnType<typeof createSourceReading>>();
    for (const [revStr, body] of Object.entries(
      typeof pages === "string" ? { 1: pages } : pages,
    )) {
      const doc = parseSourceDocument(
        `<!doctype html><html><head><title>t</title></head><body><main>${body}</main></body></html>`,
      );
      readings.set(Number(revStr), createSourceReading(doc, registry));
    }
    const view = createMemoryPageView({ revisions: readings, registry });
    const events: Array<EventRecord> = [];
    for (let i = 0; i < rawEvents.length; i += 1) {
      const raw = rawEvents[i]!;
      const id = (raw["id"] as string | undefined) ?? `e${i + 1}`;
      const kind = String(raw["kind"] ?? "");
      const record: Record<string, unknown> = {
        author: "user",
        ...(kind !== "undo" && kind !== "edit" ? { revision: 1 } : {}),
        ...raw,
        id,
      };
      if (kind === "activation") {
        events.push({
          seq: events.length + 1,
          ts: "2026-06-01T12:00:00Z",
          attention: false,
          ...record,
        } as unknown as EventRecord);
      } else {
        const res = admitEvents(view, events, [record], {
          now: "2026-06-01T12:00:00Z",
        });
        if (res._tag === "Failure")
          throw new Error(`admit failed on ${id}: ${res.failure.message}`);
        events.push(...res.success);
      }
    }
    const maxRev = Math.max(...readings.keys());
    return {
      events,
      work: workState(
        "/folded-page",
        events,
        readings.get(maxRev)!,
        maxRev,
        IDLE_PRESENCE,
        "2026-06-01T12:00:00Z",
      ),
    };
  };

  it.live(
    "tells table answers until their Done, parked fleet words and picks less an invalidated one, names untitled columns, and keeps typed words across restate",
    () =>
      Effect.gen(function* () {
        const fullReg = yield* loadRegistry("default", "table", "fleet", "playground");

        // 1. Table unsent answers across Done / change / undo Done.
        const tablePage =
          '<lf-group id="q" label="Delete?"><lf-table id="branches" answers="Delete, Keep"><table><thead><tr><th>Branch</th></tr></thead>' +
          '<tbody><tr id="csv" data-recommended="Delete"><td>csv-import</td></tr><tr id="pdf"><td>pdf-footer</td></tr></tbody></table></lf-table></lf-group>';
        const row = (r: string, a: string) => ({
          kind: "action",
          widget: "branches",
          verb: "mark",
          detail: { row: r, answer: a },
        });
        const done = (m: Record<string, string>) => ({
          kind: "action",
          widget: "branches",
          verb: "done",
          detail: { answered: m, changed: [], left: {} },
        });
        /** What the user set that the next delivery tells an agent told of nothing yet. */
        const quietAfter = (...given: Parameters<typeof fold>) => {
          const { events, work } = fold(...given);
          return changesSince(events, work, 0)
            .filter(unsent)
            .map((e) => [e.id, (e as EventMap["action"]).detail]);
        };
        const tableActs = [
          row("csv", "Keep"),
          row("pdf", "Keep"),
          done({ csv: "Keep", pdf: "Keep" }),
          row("csv", "Delete"),
          done({ csv: "Delete", pdf: "Keep" }),
          { kind: "undo", undoes: "e5" },
        ];
        assert.deepStrictEqual(
          [2, 3, 4, 5, 6].map((n) =>
            quietAfter(tablePage, tableActs.slice(0, n), fullReg).map(([id]) => id),
          ),
          [["e1", "e2"], [], ["e4"], [], ["e4"]],
        );

        // 2. A Fleet request leaves parked words to tell.
        const parked = { entry: "start", as: "Water the beans" };
        assert.deepStrictEqual(
          quietAfter(
            '<lf-fleet id="fleet" source="order" answers="answers" sessions="live"></lf-fleet>',
            [
              { kind: "action", widget: "fleet", verb: "park", detail: parked },
              {
                kind: "action",
                widget: "fleet",
                verb: "close",
                detail: {
                  request: "r1",
                  asked: "2026-01-01T00:00:00Z",
                  page_key: "prune",
                  title: "Prune",
                },
              },
            ],
            fullReg,
          ),
          [["e1", parked]],
        );

        // 3. A revision restating one option leaves the other of an unsent pick.
        const optPage = (r: string) =>
          `<lf-group id="q" label="Which?"><lf-options id="picks" multiple><lf-option id="a"${r}>One</lf-option><lf-option id="b">Two</lf-option></lf-options></lf-group>`;
        const activation = {
          kind: "activation",
          author: "page",
          revision: 2,
          activation: `r2-${"0".repeat(16)}`,
        };
        assert.deepStrictEqual(
          quietAfter(
            { 1: optPage(""), 2: optPage(" invalidated") },
            [
              {
                kind: "action",
                widget: "picks",
                verb: "mark",
                detail: { value: ["a", "b"] },
              },
              { ...activation, invalidated: ["a"] },
            ],
            fullReg,
          ),
          [["e1", { value: ["b"] }]],
        );

        // 4. A playground's settings carry no copy of its words.
        const pf = fold(
          '<lf-group id="q" label="Which?"><lf-playground id="play"><form><label id="size">Size <input type="range" name="size"></label><button>Use it</button></form></lf-playground></lf-group>',
          [
            {
              kind: "action",
              widget: "play",
              verb: "tune",
              detail: { values: { size: 3 } },
            },
          ],
          fullReg,
        );
        assert.deepStrictEqual(pf.events[0]!.facts, {
          excerpts: {},
          names: {},
          sent: false,
        });

        // 5. Move into untitled column names non-empty column by its words and empty one by id.
        const unlabeledColReg = structuredClone(fullReg);
        (
          (unlabeledColReg["lf-column"] as Record<string, unknown>)[
            "attributes"
          ] as Record<string, unknown>
        )["required"] = ["id"];
        const bf = fold(
          '<lf-board id="board"><lf-column id="todo"><lf-card id="a">One</lf-card></lf-column><lf-column id="full"><lf-card id="b">Two</lf-card></lf-column><lf-column id="empty"></lf-column></lf-board>',
          ["full", "empty"].map((to) => ({
            kind: "action",
            widget: "board",
            verb: "move",
            detail: { unit: "a", value: to, rank: "n" },
          })),
          unlabeledColReg,
        );
        assert.deepStrictEqual(
          bf.events.map(
            (e) => (actionSummary(e as EventMap["action"]) as { to?: string }).to,
          ),
          ["Two", "empty"],
        );
        assert.deepStrictEqual(
          bf.events.map((e) => e.facts?.excerpts),
          [{ a: "One" }, { a: "One" }],
        );

        // 6. Invalidated option or group keeps typed `words` while reopening question to `waiting`.
        const wPage = (g = "", o = "") =>
          `<lf-group id="q" label="Which?"><lf-options id="choice" multiple${g}><lf-option id="a"${o}>One</lf-option><lf-option id="b">Two</lf-option></lf-options></lf-group>`;
        for (const [rewritten, invalidated, kept] of [
          [wPage("", " invalidated"), "a", ["b"]],
          [wPage(" invalidated", ""), "choice", ["a", "b"]],
        ] as const) {
          const res = fold(
            { 1: wPage(), 2: rewritten },
            [
              {
                kind: "action",
                widget: "choice",
                verb: "choose",
                detail: { value: ["a", "b"], words: ["Neither"] },
              },
              { ...activation, invalidated: [invalidated] },
            ],
            fullReg,
          );
          const [q] = res.work.durable.questions.all;
          assert.strictEqual(q!.state, "waiting");
          assert.isNull(q!.answer);
          const [stands] = changesSince(res.events, res.work, 0);
          assert.deepStrictEqual((stands as EventMap["action"]).detail, {
            value: kept,
            words: ["Neither"],
          });
        }
      }),
  );

  it.live("tells what the user did on a widget that a revision then replaced", () =>
    Effect.gen(function* () {
      const reg = yield* loadRegistry("default");
      const jobs = (id: string) =>
        `<lf-group id="${id}-q" label="Which jobs?"><lf-options id="${id}" multiple><lf-option id="${id}-shed">Fix the shed</lf-option><lf-option id="${id}-bed">Dig the bed</lf-option></lf-options></lf-group>`;
      const { events, work } = fold(
        { 1: jobs("winter"), 2: jobs("spring") },
        [
          {
            kind: "action",
            widget: "winter",
            verb: "mark",
            detail: { value: ["winter-shed"] },
          },
          { kind: "activation", revision: 2, activation: "r2-x" },
          { kind: "comment", text: "Carry on." },
        ],
        reg,
      );
      const ids = (acts: ReadonlyArray<EventRecord>) => acts.map(({ id }) => id);
      assert.deepStrictEqual(ids(changesSince(events, work, 0)), ["e1"]);
      assert.deepStrictEqual(ids(quietActsAsWritten(events, work, 0)), ["e1"]);
      // Once told, it isn't told again.
      assert.deepStrictEqual(ids(changesSince(events, work, 2)), []);

      const { handling } = applyHandlingClauses(
        { page: "p", threads: [], events: [{ ...events[0]! }] },
        reg,
        new Set(),
        new Set(["e1"]),
      );
      const told = Object.values(handling).join("\n");
      assert.include(told, "taken `widget` off the page");
      assert.notInclude(told, "The user already sees the action applied.");
      assert.notInclude(told, "leave it out of the markup");
    }),
  );

  it.live(
    "carries each quiet act that stood as the user wrote each message, from one walk",
    () =>
      Effect.gen(function* () {
        const reg = yield* loadRegistry("default", "table");
        const page =
          '<lf-group id="q" label="Delete?"><lf-table id="branches" answers="Delete, Keep"><table><thead><tr><th>Branch</th></tr></thead>' +
          '<tbody><tr id="csv"><td>csv-import</td></tr><tr id="pdf"><td>pdf-footer</td></tr></tbody></table></lf-table></lf-group>';
        const row = (r: string, a: string) => ({
          kind: "action",
          widget: "branches",
          verb: "mark",
          detail: { row: r, answer: a },
        });
        const done = (m: Record<string, string>) => ({
          kind: "action",
          widget: "branches",
          verb: "done",
          detail: { answered: m, changed: [], left: {} },
        });
        const say = (text: string) => ({ kind: "comment", text });
        const { events, work } = fold(
          page,
          [
            row("csv", "Keep"),
            say("First."),
            row("csv", "Delete"),
            row("pdf", "Keep"),
            say("Second."),
            done({ csv: "Delete", pdf: "Keep" }),
            row("pdf", "Delete"),
            say("Third."),
            { kind: "undo", undoes: "e6" },
            say("Fourth."),
            { kind: "undo", undoes: "e7" },
            row("csv", "Keep"),
            say("Fifth."),
            // Done answers past the row set just before it, until undoing Done lets it stand.
            row("pdf", "Keep"),
            done({ csv: "Keep", pdf: "Keep" }),
            say("Sixth."),
            { kind: "undo", undoes: "e15" },
            say("Seventh."),
          ],
          reg,
        );
        // `changesSince` over the log up to each of the user's messages past `told`.
        const asEachWrote = (told: number) => {
          const out = new Map<string, EventRecord>();
          for (const { seq, kind } of events) {
            if (seq <= told || kind !== "comment") continue;
            for (const e of changesSince(
              events.filter((x) => x.seq <= seq),
              work,
              told,
            )) {
              if (unsent(e)) out.set(e.id, e);
            }
          }
          return out;
        };
        const byId = (acts: ReadonlyArray<EventRecord>) =>
          new Map(acts.map((e) => [e.id, e]));
        assert.deepStrictEqual(
          quietActsAsWritten(events, work, 0)
            .toSorted((a, b) => a.seq - b.seq)
            .map((e) => e.id),
          ["e1", "e3", "e4", "e7", "e12", "e14"],
        );
        for (let told = 0; told <= events.length; told += 1) {
          assert.deepStrictEqual(
            byId(quietActsAsWritten(events, work, told)),
            asEachWrote(told),
            `told through ${told}`,
          );
        }
      }),
  );
});

// ============================================================================
// 7. Unacknowledged changes & late-reading suite (`changed_page`)
// ============================================================================

describe("delivery contracts — unacknowledged changes & late readings", () => {
  const onChanged = <A, E, R>(
    use: (
      p: PageFixture & {
        readonly save: (
          words: string,
          draft?: string,
          extra?: Rec,
        ) => Effect.Effect<EventRecord, unknown>;
        readonly move: (
          card: string,
          column: string,
          rank?: string,
        ) => Effect.Effect<EventRecord, unknown>;
        readonly ask: Effect.Effect<EventRecord, unknown>;
      },
    ) => Effect.Effect<A, E, R>,
  ) =>
    withPage({ html: CHANGED_PAGE }, (base) =>
      use({
        ...base,
        save: (words, draft = "letter", extra = {}) =>
          base.act(draft, "edit", { value: words }, extra),
        move: (card, column, rank = "q") =>
          base.act("moves", "move", { unit: card, value: column, rank }),
        ask: base.comment("Thanks, please send it."),
      }),
    );

  it.live(
    "delivers standing moves & latest draft save once alongside next comment, excluding exhibits",
    () =>
      onChanged((p) =>
        Effect.gen(function* () {
          yield* p.save("Pay by 13 January.");
          const moves: Array<EventRecord> = [];
          for (const [step, column] of ["doing", "todo", "doing"].entries()) {
            for (let card = 0; card < 6; card += 1)
              moves.push(yield* p.move(`card-${card}`, column, String(step + 1)));
          }
          yield* p.undo((yield* p.move("card-0", "todo")).id);
          const saved = yield* p.save("Pay by 15 January.");
          yield* p.save("Tried.", "shown-draft");
          yield* p.writeHtml(CHANGED_PAGE.replace("Ship dark.", "Ship it."));
          yield* p.stamp("rev2");
          assert.deepStrictEqual(yield* p.deliverable, []);

          const asked = yield* p.ask;
          const batchItems = yield* p.deliverable;
          assert.deepStrictEqual(
            batchItems.map((e) => e.id),
            [...moves.slice(-6).map((m) => m.id), saved.id, asked.id],
          );
          const { batch } = yield* p.freeze(batchItems);
          const edit = batch.events[batch.events.length - 2]!;
          assert.deepStrictEqual(edit["detail"], {
            value: "Pay by 15 January.",
          });
          assert.isUndefined(edit["excerpts"]);
          assert.isUndefined(edit["names"]);
          assert.isUndefined(edit["answer"]);
          assert.notInclude(JSON.stringify(edit), "8 January");
          yield* p.heard;

          const again = yield* p.ask;
          assert.deepStrictEqual(yield* p.heard, [again.id]);

          // Words about how a widget stands reach the agent with that, though the user has
          // written and changed it since, unless they took it back.
          const shown = yield* p.save("Pay by 20 January.");
          const taken = yield* p.move("card-0", "todo");
          const about = yield* p.ask;
          const next = yield* p.save("Pay by 24 January.");
          const elsewhere = yield* p.comment("Halve this.");
          const since = yield* p.save("Pay by 27 January.");
          yield* p.undo(taken.id);
          assert.deepStrictEqual(yield* p.heard, [
            shown.id,
            about.id,
            next.id,
            elsewhere.id,
            since.id,
          ]);
        }),
      ),
  );

  it.live(
    "accumulates unreceived draft paragraph diffs across dropped pickups and undos",
    () =>
      onChanged((p) =>
        Effect.gen(function* () {
          const delivery = yield* Delivery;
          const told = () =>
            Effect.gen(function* () {
              yield* p.ask;
              const items = yield* p.deliverable;
              const { batch } = yield* p.freeze(items);
              return [
                items,
                batch.events.findLast((e) => "widget" in e)![
                  "words"
                ] as ReadonlyArray<string>,
              ] as const;
            });

          yield* p.save("Pay by 13 January.\n\nThanks");
          const [items, words1] = yield* told();
          assert.deepStrictEqual(words1, ["Pay by 13 January.", "Thanks"]);
          yield* withPageTransaction(p.pageDir, {}, (txn) =>
            delivery.recordPickup(txn, items, {
              session: "s1",
              turn: "dropped",
            }),
          );
          yield* p.save("Pay by 13 January.\n\nWith thanks");
          assert.deepStrictEqual((yield* told())[1], [
            "Pay by 13 January.",
            "With thanks",
          ]);
          yield* p.heard;

          yield* p.undo((yield* p.save("Pay soon.\n\nWith thanks")).id);
          yield* p.save("Pay by 13 January.\n\nWith many thanks");
          assert.deepStrictEqual((yield* told())[1], ["With many thanks"]);
          yield* p.heard;

          const love = yield* p.save("Pay by 13 January.\n\nWith love");
          yield* p.ask;
          yield* p.heard;
          yield* p.undo(love.id);
          yield* p.save("Pay by 14 January.\n\nWith many thanks");
          assert.deepStrictEqual((yield* told())[1], ["Pay by 14 January."]);
        }),
      ),
  );

  it.live(
    "reports undos of heard changes, populates `withdrawn`, and handles invalidated revisions",
    () =>
      onChanged((p) =>
        Effect.gen(function* () {
          const first = yield* p.save("Pay by 13 January.");
          const second = yield* p.save("Pay by 15 January.");
          const asked1 = yield* p.ask;
          assert.deepStrictEqual(yield* p.heard, [second.id, asked1.id]);

          const back = yield* p.undo(second.id);
          yield* p.undo((yield* p.move("card-0", "doing")).id);
          const asked2 = yield* p.ask;
          assert.notInclude(
            JSON.stringify((yield* p.freeze(yield* p.deliverable)).batch.events),
            "8 January",
          );
          assert.deepStrictEqual(yield* p.heard, [first.id, back.id, asked2.id]);

          // `withdrawn` summarizes what each undo took back.
          const c = yield* p.ask;
          const acts = [
            yield* p.save("Pay by 16 January."),
            yield* p.act("one", "choose", { value: ["ship"] }),
            yield* p.edit(c.id, "Hold it."),
            yield* p.user({ kind: "comment", revision: 1, emoji: "👍" }),
            yield* p.comment("Halve this."),
          ];
          yield* p.heard;
          for (const ev of [...acts].reverse()) yield* p.undo(ev.id);
          const keep = ["kind", "text", "emoji", "verb", "detail"] as const;
          assert.deepStrictEqual(
            (yield* p.freeze(yield* p.deliverable)).batch.events
              .filter((e) => e["kind"] === "undo")
              .map((e) =>
                Object.fromEntries(
                  keep
                    .filter((k) => k in recAt(e, "withdrawn"))
                    .map((k) => [k, recAt(e, "withdrawn")[k]]),
                ),
              ),
            [
              { kind: "comment", text: "Halve this." },
              { kind: "comment", emoji: "👍" },
              { kind: "edit", text: "Hold it." },
              { kind: "action", verb: "choose", detail: { value: ["ship"] } },
              {
                kind: "action",
                verb: "edit",
                detail: { value: "Pay by 16 January." },
              },
            ],
          );
          yield* p.heard;

          // Invalidated draft drops a save the agent has & resets rev 2 `words` baseline.
          yield* p.save("Pay by 13 January.\n\nThanks");
          yield* p.ask;
          yield* p.heard;
          const keptMove = yield* p.move("card-0", "doing");
          yield* p.writeHtml(
            CHANGED_PAGE.replace('id="letter"', 'id="letter" invalidated').replace(
              "Pay by 8 January.",
              "Pay by 13 January.\n\nWith thanks",
            ),
          );
          yield* p.stamp("rev2");
          const asked3 = yield* p.ask;
          assert.deepStrictEqual(yield* p.heard, [keptMove.id, asked3.id]);
          yield* p.save("Pay by 13 January.\n\nMany thanks", "letter", {
            revision: 2,
          });
          yield* p.ask;
          assert.deepStrictEqual(
            (yield* p.freeze(yield* p.deliverable)).batch.events[0]!["words"],
            ["Many thanks"],
          );
          yield* p.heard;
        }),
      ),
  );

  it.live(
    "carries concurrent edits on next batch and hands thread-draft changes to a page's new owner",
    () =>
      onChanged((p) =>
        Effect.gen(function* () {
          const delivery = yield* Delivery;
          const firstAsk = yield* p.ask;
          const { id } = yield* p.freeze(yield* p.deliverable);
          const saved = yield* p.save("Pay by 13 January.");
          yield* delivery.cmdDeliveryAck(id);
          const asked2 = yield* p.ask;
          assert.deepStrictEqual(yield* p.heard, [saved.id, asked2.id]);
          yield* p.reply(firstAsk.id, "Ok.");
          yield* p.reply(asked2.id, "Ok.");

          yield* p.agentComment(
            'Sent this:\n\n<lf-draft id="note"><pre>Thanks.</pre></lf-draft>',
          );
          const threadSaved = yield* p.save("Many thanks.", "note");
          const nextLc = yield* (yield* Sessions).ensure("new-owner", {
            kind: "pid",
            pid: process.pid,
          });
          yield* (yield* Claims).publish(p.pageDir, {
            page: p.pageDir,
            ts: nextLc.beganAt,
            id: "new-owner",
            generation: nextLc.generation,
            acquisition: "acq-new-owner",
            harness: "claude-code",
            agent: "Claude",
            cwd: p.dir,
          });
          const askedNew = yield* p.ask;
          assert.deepStrictEqual(
            (yield* p.deliverable).map((e) => e.id),
            [threadSaved.id, askedNew.id],
          );
        }),
      ),
  );

  it.live(
    "reflects standing edits, replies, picks, restates, and passed-over changes in late readings",
    () =>
      onChanged((p) =>
        Effect.gen(function* () {
          const threadSvc = yield* Thread;

          // 1. Edited comment + later reply + settled reply.
          const asked = yield* p.comment("Deploy");
          const { id: d1 } = yield* p.freeze(yield* p.deliverable);
          const rewriteEv = yield* p.edit(asked.id, "DO NOT deploy");
          for (const noAck of [true, false, false]) {
            const b = yield* p.readBatchLate(d1, noAck);
            assert.deepStrictEqual(b["replaced"], [asked.id]);
            const evs = batchEvs(b);
            assert.deepStrictEqual(
              evs.map((e) => [e["id"], e["was"], e["text"]]),
              [[rewriteEv.id, "Deploy", "DO NOT deploy"]],
            );
            assert.deepStrictEqual(
              threadMsgs((b["threads"] as ReadonlyArray<Rec>)[0]!).map(
                (m) => m["text"],
              ),
              ["DO NOT deploy"],
            );
          }
          assert.deepStrictEqual(yield* p.deliverable, []);

          const added = yield* p.userReply(asked.id, "Ask Sam about Friday");
          const bReplyEvs = batchEvs(yield* p.readBatchLate(d1));
          assert.deepStrictEqual(idsOf(bReplyEvs), [rewriteEv.id, added.id]);
          assert.isUndefined(bReplyEvs[0]!["answer"]);
          assert.deepStrictEqual(yield* p.deliverable, []);

          yield* threadSvc.postAnswer(String(recAt(bReplyEvs[1]!, "answer")["ref"]), {
            done: true,
            text: "Held.",
          });
          const bSettledEvs = batchEvs(yield* p.readBatchLate(d1));
          assert.deepStrictEqual(idsOf(bSettledEvs), [rewriteEv.id]);
          assert.isUndefined(bSettledEvs[0]!["answer"]);

          // 2. Pick replaced -> undone -> undone.
          const pick = (v: string) => p.act("one", "choose", { value: [v] });
          const first = yield* pick("ship");
          const { id: d2 } = yield* p.freeze(yield* p.deliverable);
          const second = yield* pick("hold");
          const b2a = yield* p.readBatchLate(d2);
          assert.deepStrictEqual(b2a["replaced"], [first.id]);
          assert.strictEqual(batchEvs(b2a)[0]!["id"], second.id);
          assert.strictEqual(recAt(batchEvs(b2a)[0]!, "answer")["action"], second.id);

          const back = yield* p.undo(second.id);
          const b2b = yield* p.readBatchLate(d2);
          assert.deepStrictEqual(idsOf(batchEvs(b2b)), [first.id, back.id]);
          assert.isUndefined(b2b["replaced"]);

          const gone = yield* p.undo(first.id);
          const b2c = yield* p.readBatchLate(d2);
          assert.deepStrictEqual(idsOf(batchEvs(b2c)), [gone.id]);
          assert.deepStrictEqual(b2c["replaced"], [first.id]);

          // 3. Leaves unrelated elsewhere comment deliverable; carries passed-over saves/moves/replies.
          const c1 = yield* p.ask;
          const { id: d3 } = yield* p.freeze([c1]);
          const elsewhere = yield* p.ask;
          const r1 = yield* p.userReply(c1.id, "Today.");
          assert.deepStrictEqual(idsOf(batchEvs(yield* p.readBatchLate(d3))), [
            c1.id,
            r1.id,
          ]);
          assert.deepStrictEqual(
            (yield* p.deliverable).map((e) => e.id),
            [elsewhere.id],
          );
          yield* p.heard;

          const c2 = yield* p.ask;
          const { id: d4 } = yield* p.freeze([c2]);
          const s4 = yield* p.save("Pay by 14 January.");
          const m4 = yield* p.move("card-0", "doing");
          const f1 = yield* p.userReply(c2.id, "Send as left.");
          const f2 = yield* p.userReply(c2.id, "Today, please.");
          assert.deepStrictEqual(idsOf(batchEvs(yield* p.readBatchLate(d4))), [
            c2.id,
            s4.id,
            m4.id,
            f1.id,
            f2.id,
          ]);
          assert.deepStrictEqual(yield* p.deliverable, []);

          // 4. A tick after Done replaces the one before it and leaves Done to answer.
          const ticked = yield* p.act("choice", "mark", { value: ["flag-first"] });
          const done = yield* p.act("choice", "choose", { value: ["flag-first"] });
          const { id: d5 } = yield* p.freeze([ticked, done]);
          const later = yield* p.act("choice", "mark", { value: ["backfill-first"] });
          const b5 = yield* p.readBatchLate(d5);
          assert.deepStrictEqual(b5["replaced"], [ticked.id]);
          assert.deepStrictEqual(
            batchEvs(b5).map((e) => [e["id"], e["sent"], "answer" in e]),
            [
              [done.id, undefined, true],
              [later.id, false, false],
            ],
          );

          // 5. Invalidated sole option (no words) stops applying (#11775); a draft's save
          // stands until the agent has it.
          const third = yield* pick("ship");
          const savedBeforeRestate = yield* p.save("Pay by 18 January.");
          const { id: d7 } = yield* p.freeze([third, savedBeforeRestate]);
          yield* p.writeHtml(
            CHANGED_PAGE.replace('id="ship"', 'id="ship" invalidated').replace(
              'id="letter"',
              'id="letter" invalidated',
            ),
          );
          yield* p.stamp("invalidated");
          const b7 = yield* p.readBatchLate(d7);
          assert.deepStrictEqual(idsOf(batchEvs(b7)), [savedBeforeRestate.id]);
          assert.deepStrictEqual(b7["replaced"], [third.id]);
        }),
      ),
  );
});
