/**
 * Behavioral contract tests for Leaf delivery (`server/agents/delivery.ts`,
 * `server/records/events.ts`, `server/records/admission.ts`, `server/records/activity.ts`,
 * `server/agents/wake.ts`, `server/commands/page-state.ts`).
 *
 * Covers the uncovered behavioral contracts retired from `tests/model/test_delivery.py`
 * without overlapping `server/agents/delivery.test.ts`.
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Layer, Path } from "effect";
import {
  cmdPageState,
  type ThreadPageState,
  type WholePageState,
} from "../commands/page-state";
import { cmdInit } from "../pages/vendoring";
import { FileLock } from "../platform/file-lock";
import { Leases } from "../platform/leases";
import { ProcessInfo } from "../platform/process-info";
import { type PresenceReading, workState } from "../records/activity";
import { withActivatedPage } from "../records/activation";
import { admitEvents, createMemoryPageView } from "../records/admission";
import {
  type EventMap,
  type EventRecord,
  readEvents,
  unacknowledged,
} from "../records/events";
import { actionSummary, eventFacts } from "../records/facts";
import { cmdStamp } from "../records/stamping";
import { answered } from "../records/standing";
import { buildThreads, isAnswer } from "../records/threads";
import { withPageTransaction } from "../records/transaction";
import { PageServices } from "../serving/service-record";
import { parseSourceDocument } from "../source/html";
import { createSourceReading } from "../source/reading";
import { type ComposedRegistry } from "../source/registry";
import { loadRevision, RevisionCache } from "../source/revisions";
import { canonicalPath, EVENTS_FILE, KERNEL_PROTOCOL } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { Claims } from "./claims";
import { Delivery, quotedInput, wakeInputs } from "./delivery";
import { DeadHttpLayer, NoopServerControlLayer } from "./delivery-codex-test-helpers";
import { Harnesses } from "./harnesses/index";
import { eventClauses } from "./page-ops";
import { Presence } from "./presence";
import { Sessions } from "./sessions";
import { Thread } from "./thread";
import { Wake } from "./wake";
import { cmdWait } from "./watch";

type Rec = Readonly<Record<string, unknown>>;

const makeLayer = (env: Record<string, string | undefined>) => {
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
    NoopServerControlLayer,
    Sessions.layer,
    PageServices.layer,
  ).pipe(Layer.provideMerge(infra));
  const delivery = Delivery.layer.pipe(
    Layer.provideMerge(
      Presence.layer.pipe(
        Layer.provideMerge(
          Claims.layer.pipe(
            Layer.provideMerge(Harnesses.layer.pipe(Layer.provideMerge(mid))),
          ),
        ),
      ),
    ),
  );
  return Layer.mergeAll(Wake.layer, Thread.layer).pipe(
    Layer.provideMerge(delivery),
    Layer.provideMerge(BunServices.layer),
  );
};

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

const ANSWER_REF_RE = /^([0-9a-f]{8}):([0-9a-f]{8}):(.+)$/;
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
  for (const thread of buildThreads(events, new Map()).values()) {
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
  readonly undo: (
    undoes: string,
    answeredFlag?: boolean,
  ) => Effect.Effect<EventRecord, unknown>;
  readonly ackThrough: (seq: number) => Effect.Effect<void, unknown>;
  readonly deliverable: Effect.Effect<ReadonlyArray<EventRecord>, unknown>;
  readonly freeze: (events: ReadonlyArray<EventRecord>) => Effect.Effect<
    {
      readonly id: string;
      readonly batch: {
        readonly handling: Rec;
        readonly threads: ReadonlyArray<Rec>;
        readonly events: ReadonlyArray<Rec>;
      };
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

    const layer = makeLayer({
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
      const undo = (undoes: string, answeredFlag?: boolean) =>
        user({
          kind: "undo",
          undoes,
          ...(answeredFlag !== undefined ? { answered: answeredFlag } : {}),
        });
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
      withPage({}, (p) =>
        Effect.gen(function* () {
          const presence = yield* Presence;
          const basePick = {
            kind: "action",
            author: "user",
            revision: 1,
            widget: "w",
            verb: "choose",
            detail: { value: ["a"] },
            meaning: { scope: "page", unit: "w", depends: ["a", "w"], answer: null },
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

          const waited = yield* cmdWait(p.pageDir, {
            maxPasses: 1,
            emit: () => Effect.void,
          });
          assert.strictEqual(waited.exitCode, 0);
          const envelope = waited.delivery as unknown as {
            readonly id: string;
            readonly ack: string;
            readonly acknowledge: string | null;
            readonly batches: ReadonlyArray<Rec>;
          };
          const batch = envelope.batches[0]!;
          const handling = recAt(batch, "handling") as Readonly<Record<string, string>>;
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
            (c) => JSON.stringify(c.when) === JSON.stringify({ required: ["drawing"] }),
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
          when: { required: ["answer"], properties: { answer: { required: ["ref"] } } },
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
          Effect.provide(makeLayer({ XDG_STATE_HOME: pathService.join(dir, "state") })),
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
            kind: "start",
            author: "agent",
            agent: "Claude",
            session: "sess-deliv-contract",
            turn: "turn-1",
            item: newest.id,
            text: "Revising",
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
          const retired = yield* write({ kind: "resolve", thread: question.id });
          assert.isTrue(retired.attention);
          assert.isTrue(
            (yield* write({ kind: "reopen", thread: question.id })).attention,
          );

          yield* thread.postReply(
            p.pageDir,
            { parent: question.id },
            { text: "Checking.", task: { title: "Check" } },
          );
          yield* p.post({ kind: "handover", author: "agent" });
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
    "distinguishes composing a question from changing input already in hand",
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
            const composing = yield* p.act(
              "choice",
              "choose",
              { value: ["flag-first"] },
              { answered: false },
            );
            assert.isFalse(composing.attention);
            assert.deepStrictEqual(unacknowledged(yield* readEvents(p.pageDir), 0), []);

            const completed = yield* p.act("choice", "answer", {}, { answered: true });
            assert.isTrue(completed.attention);
            yield* p.ackThrough(completed.seq);

            yield* p.post({
              kind: "task",
              author: "agent",
              subject: { kind: "widget", id: "choice" },
              title: "Build",
            });
            const undone = yield* p.undo(completed.id, false);
            const changed = yield* p.act(
              "choice",
              "choose",
              { value: ["backfill-first"] },
              { answered: false },
            );
            const undoChanged = yield* p.undo(changed.id, false);
            assert.isTrue(
              undone.attention && changed.attention && undoChanged.attention,
            );

            const quiet1 = yield* p.act(
              "draft",
              "edit",
              { value: "Green room." },
              { answered: true },
            );
            assert.isFalse(quiet1.attention);
            assert.isFalse((yield* p.undo(quiet1.id, false)).attention);
            const quiet2 = yield* p.act(
              "draft",
              "edit",
              { value: "Red room." },
              { answered: true },
            );
            yield* p.post({
              kind: "task",
              author: "agent",
              subject: { kind: "widget", id: "draft" },
              title: "Edit",
            });
            const edited = yield* p.act(
              "draft",
              "edit",
              { value: "Orange room." },
              { answered: true },
            );
            assert.isTrue(edited.attention);

            const { batch } = yield* p.freeze([changed, edited]);
            assert.isFalse(
              Object.values(batch.handling).some((t) =>
                String(t).includes("pressed a button"),
              ),
            );
            const ids = unacknowledged(yield* readEvents(p.pageDir), completed.seq).map(
              (e) => e.id,
            );
            assert.notInclude(ids, quiet2.id);
            assert.include(ids, undone.id);
            assert.notInclude(ids, changed.id); // #11749: taken back unread by undoChanged
            assert.include(ids, undoChanged.id);
          }),
      ),
  );

  it.live(
    "wakes on recordless attention verbs without creating questions or owed answers",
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
                  archive: { unit: "widget", detail: {}, attention: true },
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
          assert.deepStrictEqual((yield* durable()).answers, []);

          const batchItems = yield* p.deliverable;
          assert.deepStrictEqual(
            batchItems.map((e) => e.id),
            [quiet.id, first.id],
          );
          const { id, batch } = yield* p.freeze(batchItems);
          assert.isFalse(batch.events.some((ev) => "answer" in ev));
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
          assert.deepStrictEqual((yield* durable()).workflows, []);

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
          assert.isFalse("answer" in (threadMove as EventMap["action"]).meaning);
          assert.deepStrictEqual((yield* durable()).answers, []);
          yield* p.post({
            kind: "reply",
            author: "agent",
            parent: threadMsg.id,
            text: "Archived.",
          });
          assert.isFalse(
            (yield* durable()).workflows.some((w) => w.input === threadMove.id),
          );
          assert.isTrue(
            (yield* p.act("thread-row", "archive", {}, { revision: 2 })).attention,
          );
        }),
      ),
  );

  it.live("keeps widget actions, withdrawals, reports, and errors deliverable", () =>
    withPage({ stamp: false }, (p) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        yield* fs.makeDirectory(pathService.join(p.pageDir, "page", "widgets"), {
          recursive: true,
        });
        yield* fs.writeFileString(
          pathService.join(p.pageDir, "page", "widgets", "lf-test-task.js"),
          "export function upgrade() {}\n",
        );
        yield* fs.writeFileString(
          pathService.join(p.pageDir, "page", "registry.json"),
          JSON.stringify({
            "lf-test-task": {
              description: "Task widget.",
              attributes: {
                properties: { id: { type: "string" }, status: { type: "string" } },
                required: ["id"],
              },
              verbs: {
                status: {
                  unit: "widget",
                  writer: "agent",
                  record: { kind: "value", attr: "status" },
                  attention: true,
                },
              },
              example: '<lf-test-task id="task">Check</lf-test-task>',
            },
          }),
        );
        yield* p.writeHtml(
          PAGE.replace(
            "</section>",
            '<lf-options id="permit"><lf-option id="publish">Publish</lf-option><lf-option id="hold">Hold</lf-option></lf-options>' +
              '<lf-test-task id="task">Check</lf-test-task></section>',
          ),
        );
        yield* p.stamp("rev1");
        const done = yield* p.act(
          "permit",
          "choose",
          { value: ["publish"] },
          { answered: true },
        );
        const undone = yield* p.undo(done.id, false);
        const report = yield* p.post({
          kind: "report",
          author: "agent",
          revision: 1,
          widget: "task",
          verb: "status",
          detail: { value: "done" },
        });
        const error = yield* p.post({
          kind: "error",
          author: "page",
          revision: 1,
          text: "The task view failed.",
        });
        const pending = unacknowledged(yield* readEvents(p.pageDir), 0);
        assert.isTrue([done, undone, report, error].every((e) => e.attention));
        assert.deepStrictEqual(
          pending.map((e) => e.id),
          [undone.id, report.id, error.id],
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
              '<lf-option id="m-cap" label="Cap retries" recommended><strong>Cap retries</strong> Bound retry load.</lf-option>' +
              '<lf-option id="m-alert" label="Alert"><strong>Alert</strong></lf-option></lf-options>',
          );
          const chose = yield* p.act(
            "gm",
            "choose",
            { value: ["m-cap"] },
            { answered: true },
          );
          const { batch: pickBatch } = yield* p.freeze([chose]);
          assert.strictEqual(pickBatch.threads[0]!["id"], asked.id);
          assert.include(
            String(threadMsgs(pickBatch.threads[0]!)[0]!["text"]),
            'id="m-cap"',
          );
          assert.deepStrictEqual(pickBatch.events[0]!["says"], {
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

          const undone = yield* p.undo(chose.id, false);
          assert.deepStrictEqual(
            (yield* p.freeze([undone])).batch.threads[0]!["actions"],
            [],
          );
          const rechose = yield* p.act(
            "gm",
            "choose",
            { value: ["m-cap"] },
            { answered: true },
          );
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
          const accepted = yield* p.act(
            "thread-answer",
            "decide",
            { outcome: "accept" },
            { answered: true },
          );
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
          const longPick = yield* p.act(
            "long-opts",
            "choose",
            { value: ["restart"] },
            { answered: false },
          );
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
          const pick = yield* p.act(
            "plan-choice",
            "choose",
            { value: ["flag-first"] },
            { answered: true },
          );
          yield* p.writeHtml(
            PAGE.replace(PAGE_GROUP, '<lf-options id="plan-choice" resolves="which">')
              .replace(
                '<lf-option id="flag-first" label="Flag first">',
                `<lf-option id="flag-first" label="Flag first" selected${rewritten ? " restated" : ""}>`,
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
          assert.deepStrictEqual(edThread["elided"], { messages: 1, actions: 0 });

          // 4. Unanswered sent-widget pick resolved alone carries pick + pins asking message.
          const pickRoot = yield* p.comment("Which mode?", {
            anchor: { element: "plan" },
          });
          const pickAsk = yield* p.reply(
            pickRoot.id,
            'Pick one:\n\n<lf-options id="mode-pick"><lf-option id="mode-a" label="Mode A">Mode A</lf-option></lf-options>',
          );
          const pickAct = yield* p.act(
            "mode-pick",
            "choose",
            { value: ["mode-a"] },
            { answered: true },
          );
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
  ` The user sent {"widget":"${id}","verb":"decide","detail":{"outcome":"${outcome}"},"says":{"${id}":"Lock the gate at dusk. Lock the gate at 8 pm."}}`;
const TABLE_ANSWERED =
  '{"widget":"branches","verb":"done","detail":{"answered":{"csv":"Delete","nav":"Keep"},"changed":[],"left":{}},"says":{"branches":"Branch csv-import new-nav"}}';

type WakeAct = "undo" | readonly [string, string, Rec, boolean];
const TABLE_ACTS: ReadonlyArray<WakeAct> = [
  ["branches", "answer", { row: "csv", answer: "Delete" }, false],
  ["branches", "answer", { row: "nav", answer: "Keep" }, false],
  [
    "branches",
    "done",
    { answered: { csv: "Delete", nav: "Keep" }, changed: [], left: {} },
    true,
  ],
];

const WAKE_LINE_CASES: ReadonlyArray<
  readonly [string, ReadonlyArray<WakeAct>, string]
> = [
  [
    "reject",
    [["gate", "decide", { outcome: "reject" }, true]],
    DECIDED("gate", "reject"),
  ],
  [
    "accept",
    [["gate", "decide", { outcome: "accept" }, true]],
    DECIDED("gate", "accept"),
  ],
  [
    "thread-suggestion-rejected",
    [["sent", "decide", { outcome: "reject" }, true]],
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
        true,
      ],
    ],
    ` The user sent ${TABLE_ANSWERED.replace('"left":{}', '"left":{"nav":"Keep"}')}`,
  ],
  [
    "form-send",
    [["look", "choose", { values: { tone: "loud" }, changed: ["tone"] }, true]],
    ' The user sent {"widget":"look","verb":"choose","detail":{"values":{"tone":"loud"},"changed":["tone"]},"says":{"look":"Tone Use it"}}',
  ],
  [
    "second-pick-before-heard",
    [
      ["fence", "choose", { value: ["wire"] }, true],
      ["fence", "choose", { value: ["none"] }, true],
    ],
    " The user chose “No fence”",
  ],
  [
    "unticked-after-done",
    [
      ["crops", "choose", { value: ["bean", "leek"] }, false],
      ["crops", "answer", {}, true],
      ["crops", "choose", { value: ["bean"] }, true],
    ],
    " The user chose “Beans”",
  ],
  [
    "done-with-nothing-ticked",
    [["crops", "answer", {}, true]],
    ' The user sent {"widget":"crops","verb":"answer","detail":{},"says":{},"picked":[]}',
  ],
];

describe("delivery contracts — waking lines, descriptions, reactions & successfulReplies", () => {
  it.live(
    "quotes long comments whole, draft edits/paragraph-diffs/removals, fleet launches, edits, and two-tab picks",
    () =>
      withPage(
        {
          packages: ["default", "fleet"],
          html: PAGE.replace(
            "</section>",
            '<lf-draft id="letter" required><pre>Dear Mrs Okonjo,\n\nCould we start from May?\n\nWith thanks</pre></lf-draft>' +
              '<lf-fleet id="fleet"></lf-fleet>' +
              boardHtml([["a", "", "Merge the pull request"]], [["b", "", "B"]]) +
              '<lf-options id="fence"><lf-option id="wire" label="Wire mesh"><p>Wire mesh</p></lf-option>' +
              '<lf-option id="none" label="No fence"><p>No fence</p></lf-option></lf-options></section>',
          ),
        },
        (p) =>
          Effect.gen(function* () {
            const presence = yield* Presence;
            const repeated = "Merge the pull request once the checks pass. ".repeat(10);
            const longComment = yield* p.comment(
              `${repeated}\n\nActually, don't merge it: I want to read the diff first.`,
            );
            assert.strictEqual(
              quotedInput(yield* readEvents(p.pageDir), [longComment]),
              `The user wrote “${repeated}Actually, don't merge it: I want to read the diff first.”`,
            );

            // Removal-only draft save answers and wakes, omits `words`, quotes nothing; undo quotes nothing.
            const trimmed = "Dear Mrs Okonjo,\n\nWith thanks";
            const removedSave = yield* p.act(
              "letter",
              "edit",
              { value: trimmed },
              { answered: true },
            );
            const events1 = yield* readEvents(p.pageDir);
            const work1 = (yield* presence.readWork(p.pageDir, events1)).work;
            const letterQ = work1.durable.questions.all.find(
              (q) => q.id === "widget:letter",
            )!;
            assert.isTrue(
              answered(letterQ) && letterQ.answer?.event?.id === removedSave.id,
            );
            assert.deepStrictEqual(wakeInputs([removedSave], work1), [removedSave]);
            const { batch: remBatch } = yield* p.freeze([removedSave]);
            assert.deepStrictEqual(remBatch.events[0]!["detail"], { value: trimmed });
            assert.isUndefined(remBatch.events[0]!["words"]);
            assert.strictEqual(quotedInput(events1, [removedSave]), "");
            assert.strictEqual(
              quotedInput(yield* readEvents(p.pageDir), [
                yield* p.undo(removedSave.id, false),
              ]),
              "",
            );

            // Rev 2 draft paragraph diff names only added paragraph; non-answering board move quotes nothing.
            const rev2Letter =
              "Dear Mrs Okonjo,\n\nCould we start from June?\n\nWith thanks";
            yield* p.writeHtml(
              PAGE.replace(
                "</section>",
                `<lf-draft id="letter" required><pre>${rev2Letter}</pre></lf-draft><lf-fleet id="fleet"></lf-fleet>` +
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
              { revision: 2, answered: true },
            );
            assert.deepStrictEqual(
              (yield* p.freeze([addedSave])).batch.events[0]!["words"],
              ["P.S. The family sends its love."],
            );
            assert.strictEqual(
              quotedInput(yield* readEvents(p.pageDir), [addedSave]),
              "The user wrote “P.S. The family sends its love.”",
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

            // Two-tab picks (rev 2 then rev 1), edited comment, and multi-launch fleet.
            yield* p.ackThrough((yield* readEvents(p.pageDir)).at(-1)!.seq);
            yield* (yield* Thread).postReply(
              p.pageDir,
              { parent: longComment.id, responds: longComment.id },
              { text: "Noted." },
            );
            yield* p.post({
              kind: "task_status",
              author: "agent",
              item: addedSave.id,
              state: "done",
            });
            yield* p.act(
              "fence",
              "choose",
              { value: ["wire"] },
              { revision: 2, answered: true },
            );
            const secondFence = yield* p.act(
              "fence",
              "choose",
              { value: ["none"] },
              { revision: 1, answered: true },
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
            yield* p.edit(editedRoot.id, "Double this");
            assert.strictEqual(yield* p.wakingSuffix, " The user wrote “Double this”");
            yield* p.undo(editedRoot.id);
            assert.strictEqual(yield* p.wakingSuffix, "");

            yield* p.ackThrough((yield* readEvents(p.pageDir)).at(-1)!.seq);
            for (const request of ["r1", "r2"]) {
              yield* p.act(
                "fleet",
                "launch",
                { request, asked: "2026-01-01T10:00:00Z", prompt: "Tidy" },
                { revision: 2 },
              );
            }
            const fleetLine = yield* p.wakingSuffix;
            assert.strictEqual(fleetLine.split('"verb":"launch"').length - 1, 2);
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
            '<thead><tr><th>Branch</th></tr></thead><tbody><tr id="csv" data-answer="Delete"><td>csv-import</td></tr>' +
            '<tr id="nav" data-answer="Keep"><td>new-nav</td></tr></tbody></table></lf-table></lf-group>' +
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
              yield* p.undo((yield* readEvents(p.pageDir)).at(-1)!.id, false);
            else yield* p.act(act[0], act[1], act[2], { answered: act[3] });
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
            yield* p.act(
              "letter",
              "edit",
              { value: "Pay by 15 January." },
              { answered: true },
            );
            yield* p.act(
              "inner",
              "edit",
              { value: "Pay by 15 January." },
              { answered: true },
            );
            yield* p.act("sug", "decide", { outcome: "accept" }, { answered: true });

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
                (yield* p.act(
                  "sug",
                  "decide",
                  { outcome: "reject" },
                  { answered: true },
                )) as EventMap["action"]
              ).facts?.says,
              { sug: "Old rate New rate" },
            );
            const cardMove = yield* p.act("moves", "move", {
              unit: "card",
              value: "doing",
              rank: "n",
            });
            assert.deepStrictEqual(
              (yield* p.freeze([cardMove])).batch.events[0]!["says"],
              { card: "Pay by 15 January." },
            );
            assert.strictEqual(
              (yield* threadSvc.cmdComment(p.pageDir, "Is this date right?", {
                element: "letter",
                title: "Letter",
              })).facts?.element?.says,
              "Pay by 15 January.",
            );

            // Playground excerpt stays bounded (< 1500 chars) and `tune` omits `says`.
            yield* p.act(
              "kitchen",
              "choose",
              {
                values: { worktop: "quartz" },
                changed: ["worktop"],
                says: { summary: "Build it." },
              },
              { answered: true },
            );
            yield* p.act(
              "kitchen",
              "tune",
              { values: { worktop: "laminate" } },
              { answered: true },
            );
            const wholeState = (yield* cmdPageState(p.pageDir)) as WholePageState;
            const sentK = wholeState.state.find(
              (e) => e["widget"] === "kitchen" && e["verb"] === "choose",
            )!;
            const tunedK = wholeState.state.find(
              (e) => e["widget"] === "kitchen" && e["verb"] === "tune",
            )!;
            assert.isTrue(
              String(recAt(sentK, "says")["kitchen"]).startsWith(
                "Every worktop is priced",
              ),
            );
            assert.isUndefined(tunedK["says"]);
            assert.isBelow(JSON.stringify(sentK).length, 1500);
            assert.isBelow(JSON.stringify(tunedK).length, 1500);

            // Empty-pick Done says `picked: []` without `says`/`names`.
            const emptyEv = (yield* p.freeze([
              yield* p.act("empty-opts", "answer", {}, { answered: true }),
            ])).batch.events[0]!;
            assert.deepStrictEqual(emptyEv["subject"], {
              kind: "widget",
              id: "empty-opts",
            });
            assert.deepStrictEqual(emptyEv["picked"], []);
            assert.isUndefined(emptyEv["says"]);
            assert.isUndefined(emptyEv["names"]);

            // Versioned choice + agent reply restating a draft.
            const ref = String(
              recAt(
                (yield* p.freeze([
                  yield* p.comment("Formal.", { anchor: { element: "letter" } }),
                ])).batch.events[0]!,
                "answer",
              )["ref"],
            );
            yield* p.writeHtml(
              PAGE.replace(PAGE_GROUP, '<lf-options id="plan-choice" multiple>')
                .replace("Ship dark.", "Ship behind the flag, reworded.")
                .replace(
                  "<strong>Flag first</strong>",
                  "<strong>Reworded choice</strong>",
                )
                .replace(
                  "</section>",
                  '<lf-draft id="letter" restated><pre>Dear Mr Lee,</pre></lf-draft></section>',
                ),
            );
            assert.strictEqual(
              (yield* threadSvc.postAnswer(ref, {
                element: "letter",
                done: true,
                text: "Made it formal.",
              })).facts?.element?.says,
              "Dear Mr Lee,",
            );
            assert.strictEqual(
              (yield* p.comment("Shorter.", {
                revision: 2,
                anchor: { element: "letter" },
              })).facts?.element?.says,
              "Dear Mr Lee,",
            );

            const choseV1 = yield* p.act(
              "plan-choice",
              "choose",
              { value: ["flag-first"] },
              { revision: 1, answered: false },
            );
            const doneV2 = yield* p.act(
              "plan-choice",
              "answer",
              {},
              { revision: 2, answered: true },
            );
            const { batch: vBatch } = yield* p.freeze([choseV1, doneV2]);
            const expSays = {
              "flag-first": "effort: low risk: med Flag first Ship dark.",
            };
            const expNames = { "flag-first": "Flag first" };
            assert.deepStrictEqual(vBatch.events[0]!["names"], expNames);
            assert.deepStrictEqual(vBatch.events[1]!["says"], expSays);
            assert.deepStrictEqual(vBatch.events[1]!["names"], expNames);
            const inForce = (
              (yield* cmdPageState(p.pageDir)) as WholePageState
            ).state.find((e) => e["seq"] === choseV1.seq)!;
            for (const key of ["subject", "threads", "says", "names"] as const)
              assert.deepStrictEqual(inForce[key], vBatch.events[0]![key]);
            const uEv = (yield* p.freeze([yield* p.undo(choseV1.id, false)])).batch
              .events[0]!;
            assert.deepStrictEqual(uEv["says"], expSays);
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
          const cut = yield* p.user({ kind: "comment", revision: 1, emoji: "✂️" });
          const nod = yield* p.user({ kind: "reply", parent: q.id, emoji: "👍" });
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
// 5. Decisions (`waiting`/`discussed`), playground `unsent`, `meaning.state`, `about`
// ============================================================================

describe("delivery contracts — decisions, playground unsent, meaning.state & section about", () => {
  it.live(
    "carries `waiting` on picks, `discussed` on decision comments/replies/edits/picks, and strips `meaning.state`",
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
            yield* askAbout("aside");
            const pick = yield* p.act(
              "permit",
              "choose",
              { value: ["publish"] },
              { answered: true },
            );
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

            yield* p.undo(pick.id, false);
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
            assert.deepStrictEqual(optEv["discussed"], [
              { id: "widget:permit", text: "Ship on Friday?" },
            ]);
            assert.isTrue(
              clausesFor(optBatch, optEv).some((t) => t.includes("`discussed`")),
            );
            assert.deepStrictEqual(
              idsOf(
                (yield* commentOn("ship-ask-h"))[1]["discussed"] as ReadonlyArray<Rec>,
              ),
              ["widget:permit", "widget:rename"],
            );
            assert.isUndefined((yield* commentOn("aside"))[1]["discussed"]);

            const tc = yield* p.comment("To whom?", { anchor: { element: "permit" } });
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
            const discussedIds = (ev: EventRecord) =>
              p
                .freeze([ev])
                .pipe(
                  Effect.map(({ batch }) =>
                    idsOf(batch.events[0]!["discussed"] as ReadonlyArray<Rec>),
                  ),
                );
            const uReply = yield* p.userReply(tc.id, "Its own.");
            assert.deepStrictEqual(yield* discussedIds(uReply), [
              "widget:permit",
              "widget:store",
              "widget:queue",
            ]);
            assert.deepStrictEqual(
              yield* discussedIds(yield* p.edit(uReply.id, "Its own, I think.")),
              ["widget:permit", "widget:store", "widget:queue"],
            );
            assert.deepStrictEqual(
              yield* discussedIds(
                yield* p.act("store", "choose", { value: ["own"] }, { answered: true }),
              ),
              ["widget:permit", "widget:queue"],
            );
          }),
      ),
  );

  it.live(
    "carries playground `unsent` settings across edits, thread moves, sent playgrounds, page state, and rev 2 redeclaration",
    () => {
      const pg = (id: string, card: string) =>
        `<lf-group id="${id}-q" label="Which radius?"><lf-playground id="${id}" controls="top">` +
        `<form><label id="${id}-radius">Radius <input type="range" name="radius" value="8" max="20" /></label><button>Use these settings</button></form>` +
        `<p id="${card}">Deployed.</p><output name='summary'>Build it.</output></lf-playground></lf-group>`;
      return withPage(
        {
          packages: ["playground"],
          html: `<!doctype html><html lang="en"><head><title>t</title></head><body><main>${pg("notify", "card")}${pg("other", "other-card")}<p id="aside">Aside.</p></main></body></html>`,
        },
        (p) =>
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            const pathService = yield* Path.Path;
            const submitted: Record<string, boolean> = {};
            const tune = (w: string, radius: number) =>
              p.act(
                w,
                "tune",
                { values: { radius } },
                { answered: submitted[w] ?? false },
              );

            yield* tune("notify", 12);
            yield* p.undo((yield* tune("notify", 4)).id, false);
            const submit = {
              values: { radius: 12 },
              changed: ["radius"],
              says: { summary: "Build it." },
            };
            const sent = yield* p.act("notify", "choose", submit, { answered: true });
            submitted["notify"] = true;
            assert.deepStrictEqual(
              (yield* p.freeze([sent])).batch.events[0]!["detail"],
              submit,
            );

            const opened = yield* p.comment("Too round.", {
              anchor: { element: "card" },
            });
            const sharper = yield* tune("notify", 6);
            const reply = yield* p.userReply(opened.id, "Now too sharp.");
            yield* p.undo(sharper.id, true);
            const moved = yield* tune("other", 3);
            yield* p.post({
              kind: "reply",
              author: "agent",
              agent: "Claude",
              revision: 1,
              parent: reply.id,
              text: "Compare.",
              anchor: { element: "other-card" },
            });
            const edit = yield* p.edit(reply.id, "Still too sharp.");
            const aside = yield* p.comment("Too round.", {
              anchor: { element: "aside" },
            });
            const asked = yield* p.agentComment(
              `Try this one.\n\n${pg("sent", "sent-card")}`,
              { agent: "Claude" },
            );
            const sentTune = yield* tune("sent", 2);
            const answeredThread = yield* p.userReply(asked.id, "Too sharp.");

            const pickFields = (ev: EventRecord) =>
              Object.fromEntries(
                (["id", "seq", "author", "widget", "verb", "detail"] as const).map(
                  (k) => [k, (ev as Rec)[k]],
                ),
              );
            const shown = (inputs: ReadonlyArray<EventRecord>) =>
              p
                .freeze(inputs)
                .pipe(
                  Effect.map(({ batch }) =>
                    Object.fromEntries(
                      batch.events.map((ev) => [
                        String(ev["id"]),
                        ev["unsent"] ?? null,
                      ]),
                    ),
                  ),
                );

            const onPage = {
              [opened.id]: null,
              [reply.id]: [pickFields(sharper)],
              [edit.id]: [pickFields(moved)],
              [aside.id]: null,
            };
            assert.deepStrictEqual(
              yield* shown([opened, reply, edit, aside, answeredThread]),
              { ...onPage, [answeredThread.id]: [pickFields(sentTune)] },
            );

            const { batch } = yield* p.freeze([opened, reply, edit, aside]);
            assert.deepStrictEqual(
              batch.events
                .filter((ev) =>
                  clausesFor(batch, ev).some((t) => t.includes("`unsent`")),
                )
                .map((ev) => String(ev["id"])),
              [reply.id, edit.id],
            );

            const threadUnsent = (tid: string) =>
              cmdPageState(p.pageDir, tid).pipe(
                Effect.map((st) =>
                  Object.fromEntries(
                    (st as ThreadPageState).content
                      .filter((m) => m["author"] === "user")
                      .map((m) => [String(m["message"]), m["unsent"] ?? null]),
                  ),
                ),
              );
            assert.deepStrictEqual(yield* threadUnsent(opened.id), {
              [opened.id]: null,
              [reply.id]: [pickFields(moved)],
            });
            assert.deepStrictEqual(yield* threadUnsent(asked.id), {
              [answeredThread.id]: [pickFields(sentTune)],
            });

            // Redeclaring `tune` without `unsent` in rev 2 preserves recorded facts.
            const playDecl = structuredClone(
              (yield* (yield* Presence).readWork(
                p.pageDir,
                yield* readEvents(p.pageDir),
              )).registry["lf-playground"]!,
            ) as Record<string, unknown>;
            delete (playDecl["verbs"] as Record<string, Record<string, unknown>>)[
              "tune"
            ]!["unsent"];
            yield* fs.makeDirectory(pathService.join(p.pageDir, "page"), {
              recursive: true,
            });
            yield* fs.writeFileString(
              pathService.join(p.pageDir, "page", "registry.json"),
              JSON.stringify({ "lf-playground": playDecl }),
            );
            yield* p.stamp("rev2");
            assert.deepStrictEqual(yield* shown([opened, reply, edit, aside]), onPage);
            const later = yield* p.comment("Too round.", {
              revision: 2,
              anchor: { element: "other-card" },
            });
            assert.deepStrictEqual(yield* shown([later]), {
              [later.id]: [pickFields(moved)],
            });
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
                says: "Rollout Plan",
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
            assert.isUndefined(evById.get(secC.id)!["says"]);
            assert.isUndefined(thById.get(quotedC.id)!["about"]);
            assert.isUndefined(thById.get(drawnC.id)!["about"]);
            assert.isUndefined(evById.get(viewC.id)!["says"]);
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
// 6. Pure-fold unsent narrowing, untitled lists & restated answer-in-words
// ============================================================================

describe("delivery contracts — pure-fold unsent narrowing, untitled lists & restated words", () => {
  const loadRegistry = (...packages: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-fold-reg-" });
      const pageDir = pathService.join(dir, "p");
      return yield* Effect.gen(function* () {
        yield* cmdInit(pageDir, {
          selected: packages.length > 0 ? packages : ["default"],
        });
        return (yield* (yield* Presence).readWork(pageDir, [])).registry;
      }).pipe(
        Effect.provide(makeLayer({ XDG_STATE_HOME: pathService.join(dir, "state") })),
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
    handover: {},
    unanswered_wake: null,
  };

  const fold = (
    pages: string | Readonly<Record<number, string>>,
    rawEvents: ReadonlyArray<Rec>,
    registry: ComposedRegistry,
  ) => {
    const revisions = new Map<
      number,
      {
        readonly document: ReturnType<typeof parseSourceDocument>;
        readonly registry: ComposedRegistry;
      }
    >();
    const readings = new Map<number, ReturnType<typeof createSourceReading>>();
    for (const [revStr, body] of Object.entries(
      typeof pages === "string" ? { 1: pages } : pages,
    )) {
      const doc = parseSourceDocument(
        `<!doctype html><html><head><title>t</title></head><body><main>${body}</main></body></html>`,
      );
      revisions.set(Number(revStr), { document: doc, registry });
      readings.set(Number(revStr), createSourceReading(doc, registry));
    }
    const view = createMemoryPageView({ revisions, registry });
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
    "narrows unsent table answers, preserves parked fleet words, narrows restated picks, keeps playground unsent across moves, names untitled columns, and keeps typed words across restate",
    () =>
      Effect.gen(function* () {
        const fullReg = yield* loadRegistry("default", "table", "fleet", "playground");

        // 1. Table unsent answers across Done / change / undo Done.
        const tablePage =
          '<lf-group id="q" label="Delete?"><lf-table id="branches" answers="Delete, Keep"><table><thead><tr><th>Branch</th></tr></thead>' +
          '<tbody><tr id="csv" data-answer="Delete"><td>csv-import</td></tr><tr id="pdf"><td>pdf-footer</td></tr></tbody></table></lf-table></lf-group>';
        const row = (r: string, a: string) => ({
          kind: "action",
          widget: "branches",
          verb: "answer",
          detail: { row: r, answer: a },
          answered: false,
        });
        const done = (m: Record<string, string>) => ({
          kind: "action",
          widget: "branches",
          verb: "done",
          detail: { answered: m, changed: [], left: {} },
          answered: true,
        });
        const cmt = { kind: "comment", text: "Why?", anchor: { element: "csv" } };
        const tf = fold(
          tablePage,
          [
            row("csv", "Keep"),
            row("pdf", "Keep"),
            cmt,
            done({ csv: "Keep", pdf: "Keep" }),
            cmt,
            row("csv", "Delete"),
            cmt,
            done({ csv: "Delete", pdf: "Keep" }),
            cmt,
            { kind: "undo", undoes: "e8", answered: false },
            cmt,
          ],
          fullReg,
        );
        assert.deepStrictEqual(
          tf.events
            .filter((e) => e.kind === "comment")
            .map((e) => (e.facts?.unsent ?? []).map((u) => u.id)),
          [["e1", "e2"], [], ["e6"], [], ["e6"]],
        );

        // 2. Fleet launch leaves parked words unsent.
        const ff = fold(
          '<lf-fleet id="fleet" source="order" answers="answers" sessions="live"></lf-fleet>',
          [
            {
              kind: "action",
              widget: "fleet",
              verb: "park",
              detail: { parked: { start: "Water the beans" } },
            },
            {
              kind: "action",
              widget: "fleet",
              verb: "launch",
              detail: { request: "r1", asked: "2026-01-01T00:00:00Z", prompt: "Prune" },
            },
            { kind: "comment", text: "Why?", anchor: { element: "fleet" } },
          ],
          fullReg,
        );
        assert.deepStrictEqual(
          (ff.events.at(-1)!.facts?.unsent ?? []).map((u) => u.id),
          ["e1"],
        );

        // 3. Revision restating one option narrows unsent pick to remaining option.
        const unsentOptReg = structuredClone(fullReg);
        (
          (unsentOptReg["lf-options"] as Record<string, unknown>)["verbs"] as Record<
            string,
            Record<string, unknown>
          >
        )["choose"]!["unsent"] = true;
        const optPage = (r: string) =>
          `<lf-group id="q" label="Which?"><lf-options id="picks" multiple><lf-option id="a"${r}>One</lf-option><lf-option id="b">Two</lf-option></lf-options></lf-group>`;
        const nf = fold(
          { 1: optPage(""), 2: optPage(" restated") },
          [
            {
              kind: "action",
              widget: "picks",
              verb: "choose",
              detail: { value: ["a", "b"] },
              answered: false,
            },
            {
              kind: "activation",
              author: "page",
              revision: 2,
              activation: `r2-${"0".repeat(16)}`,
              restated: ["a"],
            },
            {
              kind: "comment",
              revision: 2,
              text: "Why?",
              anchor: { element: "picks" },
            },
          ],
          unsentOptReg,
        );
        assert.deepStrictEqual(
          {
            id: nf.events.at(-1)!.facts?.unsent?.[0]?.id,
            detail: nf.events.at(-1)!.facts?.unsent?.[0]?.detail,
          },
          { id: "e1", detail: { value: ["b"] } },
        );

        // 4. Playground tune keeps empty says/names and message retains unsent after preview moves out.
        const preview = '<p id="preview">Sample text</p>';
        const playPage = (a: string, b: string) =>
          `<lf-group id="q" label="Which?"><lf-playground id="play"><aside><label id="size">Size <input type="range" name="size"></label></aside>${a}<output name='summary'>Use it</output></lf-playground></lf-group>${b}`;
        const pf = fold(
          { 1: playPage(preview, ""), 2: playPage("", preview) },
          [
            {
              kind: "action",
              widget: "play",
              verb: "tune",
              detail: { values: { size: 3 } },
              answered: false,
            },
            { kind: "comment", text: "Too big", anchor: { element: "preview" } },
            {
              kind: "activation",
              author: "page",
              revision: 2,
              activation: `r2-${"0".repeat(16)}`,
            },
          ],
          fullReg,
        );
        assert.deepStrictEqual(pf.events[0]!.facts, {
          says: {},
          names: {},
          sent: false,
        });
        assert.deepStrictEqual(
          (
            eventFacts(pf.work.durable, [pf.events[1]!]).get(pf.events[1]!.id)![
              "unsent"
            ] as ReadonlyArray<{ readonly id: string }>
          ).map((u) => u.id),
          [pf.events[0]!.id],
        );

        // 5. Move into untitled column names non-empty column by its words and empty one by id.
        const unlabelledColReg = structuredClone(fullReg);
        (
          (unlabelledColReg["lf-column"] as Record<string, unknown>)[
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
          unlabelledColReg,
        );
        assert.deepStrictEqual(
          bf.events.map(
            (e) => (actionSummary(e as EventMap["action"]) as { to?: string }).to,
          ),
          ["Two", "empty"],
        );
        assert.deepStrictEqual(
          bf.events.map((e) => e.facts?.says),
          [{ a: "One" }, { a: "One" }],
        );

        // 6. Restated option or group keeps typed `words` while reopening question to `waiting`.
        const wPage = (g = "", o = "") =>
          `<lf-group id="q" label="Which?"><lf-options id="choice" multiple${g}><lf-option id="a"${o}>One</lf-option><lf-option id="b">Two</lf-option></lf-options></lf-group>`;
        for (const [rewritten, restated, kept] of [
          [wPage("", " restated"), "a", ["b"]],
          [wPage(" restated", ""), "choice", ["a", "b"]],
        ] as const) {
          const res = fold(
            { 1: wPage(), 2: rewritten },
            [
              {
                kind: "action",
                widget: "choice",
                verb: "choose",
                detail: { value: ["a", "b"], words: ["Neither"] },
                answered: false,
              },
              {
                kind: "action",
                widget: "choice",
                verb: "answer",
                detail: {},
                answered: true,
              },
              {
                kind: "activation",
                author: "page",
                revision: 2,
                activation: `r2-${"0".repeat(16)}`,
                restated: [restated],
              },
            ],
            fullReg,
          );
          const [q] = res.work.durable.questions.all;
          assert.strictEqual(q!.state, "waiting");
          assert.deepStrictEqual(q!.answer?.value, kept);
          assert.deepStrictEqual(q!.answer?.words, ["Neither"]);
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
          base.act(draft, "edit", { value: words }, { answered: true, ...extra }),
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
          assert.deepStrictEqual(edit["detail"], { value: "Pay by 15 January." });
          assert.isUndefined(edit["says"]);
          assert.isUndefined(edit["names"]);
          assert.isUndefined(edit["answer"]);
          assert.notInclude(JSON.stringify(edit), "8 January");
          assert.include(
            clausesFor(batch, edit),
            "This action owes no answer of its own.",
          );
          yield* p.heard;

          const again = yield* p.ask;
          assert.deepStrictEqual(yield* p.heard, [again.id]);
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
                batch.events.find((e) => "widget" in e)![
                  "words"
                ] as ReadonlyArray<string>,
              ] as const;
            });

          yield* p.save("Pay by 13 January.\n\nThanks");
          const [items, words1] = yield* told();
          assert.deepStrictEqual(words1, ["Pay by 13 January.", "Thanks"]);
          yield* withPageTransaction(p.pageDir, {}, (txn) =>
            delivery.recordPickup(txn, items, { session: "s1", turn: "dropped" }),
          );
          yield* p.save("Pay by 13 January.\n\nWith thanks");
          assert.deepStrictEqual((yield* told())[1], [
            "Pay by 13 January.",
            "With thanks",
          ]);
          yield* p.heard;

          yield* p.undo((yield* p.save("Pay soon.\n\nWith thanks")).id, true);
          yield* p.save("Pay by 13 January.\n\nWith many thanks");
          assert.deepStrictEqual((yield* told())[1], ["With many thanks"]);
          yield* p.heard;

          const love = yield* p.save("Pay by 13 January.\n\nWith love");
          yield* p.ask;
          yield* p.heard;
          yield* p.undo(love.id, true);
          yield* p.save("Pay by 14 January.\n\nWith many thanks");
          assert.deepStrictEqual((yield* told())[1], ["Pay by 14 January."]);
        }),
      ),
  );

  it.live(
    "reports undos of heard changes, populates `withdrawn`, respects `unsent: true`, and handles restated revisions",
    () =>
      onChanged((p) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;

          const first = yield* p.save("Pay by 13 January.");
          const second = yield* p.save("Pay by 15 January.");
          const asked1 = yield* p.ask;
          assert.deepStrictEqual(yield* p.heard, [second.id, asked1.id]);

          const back = yield* p.undo(second.id, true);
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
            yield* p.act("one", "choose", { value: ["ship"] }, { answered: true }),
            yield* p.edit(c.id, "Hold it."),
            yield* p.user({ kind: "comment", revision: 1, emoji: "👍" }),
            yield* p.comment("Halve this."),
          ];
          yield* p.heard;
          for (const ev of [...acts].reverse())
            yield* p.undo(ev.id, ev.answered !== undefined ? false : undefined);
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
              { kind: "action", verb: "edit", detail: { value: "Pay by 16 January." } },
            ],
          );
          yield* p.heard;

          // Restated draft drops draft save & resets rev 2 `words` baseline.
          yield* p.save("Pay by 13 January.\n\nThanks");
          const keptMove = yield* p.move("card-0", "doing");
          yield* p.writeHtml(
            CHANGED_PAGE.replace('id="letter"', 'id="letter" restated').replace(
              "Pay by 8 January.",
              "Pay by 13 January.\n\nWith thanks",
            ),
          );
          yield* p.stamp("rev2");
          const asked3 = yield* p.ask;
          assert.deepStrictEqual(yield* p.heard, [keptMove.id, asked3.id]);
          yield* p.save("Pay by 13 January.\n\nMany thanks", "letter", { revision: 2 });
          yield* p.ask;
          assert.deepStrictEqual(
            (yield* p.freeze(yield* p.deliverable)).batch.events[0]!["words"],
            ["Many thanks"],
          );
          yield* p.heard;

          // Verb declaring `unsent: true` keeps moves out of comment deliveries.
          const boardDecl = structuredClone(
            (yield* (yield* Presence).readWork(p.pageDir, yield* readEvents(p.pageDir)))
              .registry["lf-board"]!,
          ) as Record<string, unknown>;
          (boardDecl["verbs"] as Record<string, Record<string, unknown>>)["move"]![
            "unsent"
          ] = true;
          yield* fs.makeDirectory(pathService.join(p.pageDir, "page"), {
            recursive: true,
          });
          yield* fs.writeFileString(
            pathService.join(p.pageDir, "page", "registry.json"),
            JSON.stringify({ "lf-board": boardDecl }),
          );
          yield* p.stamp("rev3");
          yield* p.act(
            "moves",
            "move",
            { unit: "card-1", value: "doing", rank: "z" },
            { revision: 3 },
          );
          const asked4 = yield* p.comment("Check.", { revision: 3 });
          assert.deepStrictEqual(yield* p.heard, [asked4.id]);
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
          const pick = (v: string) =>
            p.act("one", "choose", { value: [v] }, { answered: true });
          const first = yield* pick("ship");
          const { id: d2 } = yield* p.freeze(yield* p.deliverable);
          const second = yield* pick("hold");
          const b2a = yield* p.readBatchLate(d2);
          assert.deepStrictEqual(b2a["replaced"], [first.id]);
          assert.strictEqual(batchEvs(b2a)[0]!["id"], second.id);
          assert.strictEqual(recAt(batchEvs(b2a)[0]!, "answer")["action"], second.id);

          const back = yield* p.undo(second.id, true);
          const b2b = yield* p.readBatchLate(d2);
          assert.deepStrictEqual(idsOf(batchEvs(b2b)), [first.id, back.id]);
          assert.isUndefined(b2b["replaced"]);

          const gone = yield* p.undo(first.id, false);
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

          // 4. Unsent choose after Done replaces ticked and leaves Done unanswered.
          const ticked = yield* p.act(
            "choice",
            "choose",
            { value: ["flag-first"] },
            { answered: false },
          );
          const done = yield* p.act("choice", "answer", {}, { answered: true });
          const { id: d5 } = yield* p.freeze([ticked, done]);
          yield* p.act(
            "choice",
            "choose",
            { value: ["backfill-first"] },
            { answered: false },
          );
          const b5 = yield* p.readBatchLate(d5);
          assert.deepStrictEqual(b5["replaced"], [ticked.id]);
          assert.deepStrictEqual(idsOf(batchEvs(b5)), [done.id]);
          assert.isUndefined(batchEvs(b5)[0]!["answer"]);

          // 5. Restated option + draft narrows pick to `{ value: [] }` and drops draft.
          const third = yield* pick("ship");
          const savedBeforeRestate = yield* p.save("Pay by 18 January.");
          const { id: d7 } = yield* p.freeze([third, savedBeforeRestate]);
          yield* p.writeHtml(
            CHANGED_PAGE.replace('id="ship"', 'id="ship" restated').replace(
              'id="letter"',
              'id="letter" restated',
            ),
          );
          yield* p.stamp("restated");
          const b7 = yield* p.readBatchLate(d7);
          assert.strictEqual(batchEvs(b7).length, 1);
          assert.strictEqual(batchEvs(b7)[0]!["id"], third.id);
          assert.deepStrictEqual(batchEvs(b7)[0]!["detail"], { value: [] });
          assert.isUndefined(batchEvs(b7)[0]!["answer"]);
          assert.deepStrictEqual(b7["replaced"], [savedBeforeRestate.id]);
        }),
      ),
  );
});
