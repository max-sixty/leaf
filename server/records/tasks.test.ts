/**
 * Behavioral contract tests for own tasks, update tasks, goals, gates, starts,
 * handovers, message questions, work lists, owed-answer rules, and lock-ordered
 * claims (`server/records/tasks.ts`, `goals.ts`, `workflows.ts`, `activity.ts`, `admission.ts`,
 * `server/commands/task.ts`, `server/commands/thread.ts`, `server/agents/`).
 */
import { assert, it } from "@effect/vitest";
import { ConfigProvider, Deferred, Effect, Fiber, Layer, Option, Result } from "effect";
import defaultRegistryJson from "../../packages/default/registry.json";
import { Claims } from "../agents/claims";
import { Delivery } from "../agents/delivery";
import { LiveAgentsLayer } from "../agents/live-layer";
import { Presence } from "../agents/presence";
import { Sessions, turnIdOf } from "../agents/sessions";
import { testWorkspaceLayer, withEnv, Workspace } from "../agents/test-helpers";
import { Thread } from "../agents/thread";
import { Wake } from "../agents/wake";
import {
  type ThreadPageState,
  type WholePageState,
  cmdPageState,
} from "../commands/page-state";
import { taskCommand } from "../commands/task";
import { threadCommand } from "../commands/thread";
import { cmdClaim, cmdClose } from "../pages/hosting";
import { runLeafCommand } from "../platform/cli-presenter";
import { FileLock } from "../platform/file-lock";
import { Leases } from "../platform/leases";
import { localNowIso } from "../platform/refusals";
import { SignalExit } from "../platform/run-main";
import { acceptEvent } from "../serving/event-endpoint";
import { buildServedReading } from "../serving/served-page";
import { WakeNotifier } from "../serving/services";
import { parseSourceDocument } from "../source/html";
import { createSourceReading } from "../source/reading";
import type { ComposedRegistry, RegistryObject } from "../source/registry";
import { composeDefaultLayer } from "../source/registry-test-helpers";
import { listRevisions, loadRevision } from "../source/revisions";
import { EVENTS_FILE, KERNEL_PROTOCOL, canonicalPath } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { withActivatedPage } from "./activation";
import {
  type PresenceReading,
  type ServedAnswer,
  blockingAnswers,
  dueOwnTasks,
  turnAnswers,
  workLists,
  workState,
} from "./activity";
import { admitEvents, createMemoryPageView } from "./admission";
import { type EventRecord, readEvents, readPageLog } from "./events";
import { checkSource } from "./source-checks";
import { cmdStamp } from "./stamping";
import { answered, isOpen } from "./work-status";
import { TaskReading, answerRef } from "./tasks";
import { leafPage } from "./test-helpers";
import { withPageTransaction } from "./transaction";

const PAGE_GROUP = '<lf-options id="plan-choice" settled>';
const PAGE = `<!doctype html>
<html lang="en"><head><title>t</title></head><body><main>
<lf-group id="plan-questions" label="Open questions"><section id="plan">
  <h2>Plan</h2>
  <p>The cutoff lives in <a href="https://example.test/jobs/backfill.py#L88"><code>jobs/backfill.py:88</code></a>.</p>
  <lf-group id="plan-choice-decision" label="Which plan should lead?">
    <h3 id="plan-choice-question">Which plan should lead?</h3>
    ${PAGE_GROUP}
      <lf-option id="flag-first" label="Flag first"><strong>Flag first</strong> Ship dark.</lf-option>
      <lf-option id="backfill-first" label="Backfill first"><strong>Backfill first</strong> Verify, then flip.</lf-option>
    </lf-options>
  </lf-group>
</section></lf-group>
</main></body></html>
`;

const FLOW_PAGE = PAGE.replace(
  "</section>",
  `  <lf-diagram id="flow"><pre>\ngraph LR\n  A --> B\n  </pre></lf-diagram>\n</section>`,
);
const WORK_PAGE = FLOW_PAGE.replace(
  '<lf-diagram id="flow">',
  '<lf-board id="rollout"><lf-column id="rollout-now" label="Now">\n' +
    '  <lf-card id="rollout-card" label="Ship the rollout"><strong>Ship the rollout</strong> Check fallback.</lf-card>\n' +
    '</lf-column></lf-board>\n<lf-diagram id="flow">',
);
const OPTIONS_MARKUP =
  '<lf-options id="choice"><lf-option id="a">A</lf-option><lf-option id="b">B</lf-option></lf-options>';

/** A board each of whose moves gives work, and which asks until its order is sent. */
const QUEUE_BOARD_DECL: RegistryObject = {
  "lf-board": {
    ...defaultRegistryJson["lf-board"],
    question: "send",
    verbs: {
      move: { ...defaultRegistryJson["lf-board"].verbs.move, task: true },
      send: { unit: "widget", detail: { type: "object", additionalProperties: false } },
    },
  },
};

const DEFAULT_REG = composeDefaultLayer();
const QUEUE_BOARD_REG = composeDefaultLayer([QUEUE_BOARD_DECL]);

const IDLE_PRESENCE: PresenceReading = {
  session_alive: null,
  listening: false,
  turn_takes_input: false,
  input_wakes: false,
  handover: {},
  unanswered_wake: null,
};

const admitted = (
  html: string,
  rawEvents: ReadonlyArray<Record<string, unknown>>,
  registry: ComposedRegistry = DEFAULT_REG,
  now = "2026-10-13T10:00:00+00:00",
) => {
  const doc = parseSourceDocument(html);
  const view = createMemoryPageView({ document: doc, registry });
  const res = admitEvents(view, [], rawEvents, { now });
  assert.isTrue(Result.isSuccess(res));
  return {
    doc,
    view,
    reading: createSourceReading(doc, registry),
    events: Result.isSuccess(res) ? res.success : [],
  };
};

const kinds = (items: ReadonlyArray<{ readonly kind: string; readonly id: string }>) =>
  items.map((item) => [item.kind, item.id] as const);

const openOwnTasks = (state: {
  readonly tasks: ReadonlyArray<Readonly<Record<string, unknown>>>;
}) =>
  state.tasks.filter(
    (item) =>
      (item["source"] as { readonly kind?: string })?.kind === "task" &&
      item["state"] !== "ended",
  );

const stripRef = (
  items: ReadonlyArray<ServedAnswer>,
): ReadonlyArray<readonly [string, Record<string, unknown>]> =>
  items.map(({ input, answer: { ref: _ref, ...rest } }) => [input, rest]);

const SignalExitNoop = Layer.succeed(
  SignalExit,
  SignalExit.of({ setExitCode: () => Effect.void, receivedSignal: Effect.undefined }),
);

const TaskWorkspaceLayer = Layer.unwrap(
  Effect.map(Workspace, (ws) =>
    WakeNotifier.liveLayer.pipe(
      Layer.provideMerge(LiveAgentsLayer),
      Layer.provideMerge(
        Layer.mergeAll(
          ConfigProvider.layer(ConfigProvider.fromEnvRecord(ws.env)),
          SignalExitNoop,
        ),
      ),
    ),
  ),
).pipe(
  Layer.provideMerge(
    testWorkspaceLayer({
      prefix: "leaf-tasks-",
      extraEnv: (dir, p) => ({ XDG_CONFIG_HOME: p.join(dir, "xdg") }),
    }),
  ),
  Layer.orDie,
);

let pageSeq = 0;

type WrittenEvent = Record<string, unknown> & { readonly id: string };

interface CliResult {
  readonly exitCode: number;
  readonly output: string;
  readonly json: WrittenEvent | null;
  readonly findings: ReadonlyArray<{
    readonly code: string;
    readonly severity?: string;
    readonly text?: string;
    readonly values?: Readonly<Record<string, unknown>>;
  }>;
}

interface RefusalExpectation {
  readonly code?: string;
  readonly exitCode?: number;
  readonly includes?: string;
  readonly values?: Readonly<Record<string, unknown>>;
}

const parseJsonLine = Option.liftThrowable(
  (line: string) => JSON.parse(line) as WrittenEvent,
);

const makeTaskPage = Effect.fnUntraced(function* (options?: {
  readonly html?: string;
  readonly packages?: ReadonlyArray<string>;
  readonly queueBoard?: boolean;
  readonly sessionId?: string;
}) {
  const { at, env: baseEnv, fs, path: pathService } = yield* Workspace;
  const seq = ++pageSeq;
  const pageDir = yield* canonicalPath(at(`page-${seq}`));
  yield* fs.makeDirectory(pageDir, { recursive: true });
  yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
  yield* fs.writeFileString(
    pathService.join(pageDir, "layer.json"),
    JSON.stringify({
      format: `leaf-layer/${KERNEL_PROTOCOL}`,
      packages: options?.packages ?? ["default"],
    }) + "\n",
  );
  if (options?.queueBoard) {
    yield* fs.makeDirectory(pathService.join(pageDir, "page"), { recursive: true });
    yield* fs.writeFileString(
      pathService.join(pageDir, "page", "registry.json"),
      JSON.stringify(QUEUE_BOARD_DECL, null, 2) + "\n",
    );
  }
  yield* fs.writeFileString(
    pathService.join(pageDir, "index.html"),
    options?.html ?? PAGE,
  );

  const sessionId = options?.sessionId ?? `task-test-sess-${seq}`;
  let currentEnv: Record<string, string | undefined> = {
    ...baseEnv,
    LEAF_AGENT: undefined,
  };
  const inEnv = (override?: Record<string, string | undefined>) =>
    withEnv({ ...currentEnv, ...(override ?? {}) });

  const writeHtml = (html: string) =>
    fs.writeFileString(pathService.join(pageDir, "index.html"), html);
  const stamp = (text = "Initial version") => cmdStamp(pageDir, text).pipe(inEnv());
  const asking = () =>
    writeHtml(PAGE.replace(PAGE_GROUP, '<lf-options id="choice">')).pipe(
      Effect.andThen(stamp()),
    );
  const claim = (sid = sessionId) => {
    currentEnv = {
      ...currentEnv,
      CLAUDE_CODE_SESSION_ID: sid,
      CLAUDE_PID: String(process.pid),
    };
    return cmdClaim(pageDir).pipe(inEnv());
  };
  const watch = (sid = sessionId) =>
    Effect.gen(function* () {
      const leases = yield* Leases;
      const home = yield* StateHome;
      return yield* leases.takeLease(home.sessionLeasePath(sid, "wait"));
    }).pipe(inEnv());
  const append = (
    event: Readonly<Record<string, unknown>>,
    opts?: { readonly now?: string },
  ) =>
    withPageTransaction(
      pageDir,
      opts?.now !== undefined ? { now: Effect.succeed(opts.now) } : {},
      (tx) => tx.appendAdmitted(event),
    ).pipe(
      Effect.map((r) => r.record),
      inEnv(),
    );

  const comment = (text: string, extra?: Record<string, unknown>) =>
    append({ kind: "comment", author: "user", revision: 1, text, ...extra });
  const reply = (parent: string, text: string, extra?: Record<string, unknown>) =>
    append({ kind: "reply", author: "user", revision: 1, parent, text, ...extra });
  const choose = (widget: string, value: ReadonlyArray<string>, revision = 1) =>
    append({
      kind: "action",
      author: "user",
      revision,
      widget,
      verb: "choose",
      detail: { value },
    });
  const handover = () => append({ kind: "handover", author: "agent" });
  const ackThrough = (through: number) =>
    append({ kind: "ack", author: "page", through });

  const runCli = (
    group: "task" | "thread",
    args: ReadonlyArray<string>,
    envOverride?: Record<string, string | undefined>,
  ) =>
    Effect.gen(function* () {
      const stdout: Array<string> = [];
      const stderr: Array<string> = [];
      const opts = {
        version: "0.1.0-test",
        writeStdout: (line: string) => Effect.sync(() => void stdout.push(line)),
        writeStderr: (line: string) => Effect.sync(() => void stderr.push(line)),
      };
      const result = yield* (
        group === "task"
          ? runLeafCommand(taskCommand, args, opts)
          : runLeafCommand(threadCommand, args, opts)
      ).pipe(inEnv(envOverride));
      const out = stdout.join("\n");
      const lastLine = out.trim().split("\n").at(-1) ?? "";
      const parsed = lastLine.startsWith("{")
        ? Option.getOrNull(parseJsonLine(lastLine))
        : null;
      const findings = Array.isArray(parsed?.["findings"])
        ? (parsed!["findings"] as CliResult["findings"])
        : [];
      return {
        exitCode: result.exitCode,
        output: out || stderr.join("\n"),
        json: parsed,
        findings,
      } satisfies CliResult;
    });

  const written = (
    group: "task" | "thread",
    args: ReadonlyArray<string>,
    envOverride?: Record<string, string | undefined>,
  ) =>
    runCli(group, args, envOverride).pipe(
      Effect.map((res) => {
        assert.strictEqual(
          res.exitCode,
          0,
          `${group} ${args.join(" ")}: ${res.output}`,
        );
        assert.isNotNull(res.json);
        return res.json!;
      }),
    );

  const refuses = (
    group: "task" | "thread",
    args: ReadonlyArray<string>,
    expect?: string | RefusalExpectation,
  ) =>
    runCli(group, args).pipe(
      Effect.map((res) => {
        const label = `${group} ${args.join(" ")}`;
        if (typeof expect === "object" && expect.exitCode !== undefined) {
          assert.strictEqual(res.exitCode, expect.exitCode, label);
        } else {
          assert.notStrictEqual(res.exitCode, 0, `expected failure: ${label}`);
        }
        if (typeof expect === "string") {
          assert.strictEqual(res.findings[0]?.code, expect, `${label}: ${res.output}`);
        } else if (expect !== undefined) {
          if (expect.code !== undefined) {
            assert.strictEqual(
              res.findings[0]?.code,
              expect.code,
              `${label}: ${res.output}`,
            );
          }
          if (expect.includes !== undefined) {
            assert.include(res.output, expect.includes, label);
          }
          if (expect.values !== undefined) {
            for (const [k, v] of Object.entries(expect.values)) {
              assert.deepStrictEqual(
                res.findings[0]?.values?.[k],
                v,
                `${label} values.${k}`,
              );
            }
          }
        }
        return res;
      }),
    );

  const taskCreate = (
    subject: string,
    title: string,
    ...flags: ReadonlyArray<string>
  ) => written("task", ["create", pageDir, subject, "--title", title, ...flags]);
  const taskStatus = (
    id: string,
    status: string,
    flags: ReadonlyArray<string> = [],
    envOverride?: Record<string, string | undefined>,
  ) => written("task", ["status", pageDir, id, status, ...flags], envOverride);
  const threadCreate = (title: string, ...flags: ReadonlyArray<string>) =>
    written("thread", ["create", pageDir, "--title", title, ...flags]);
  const threadReply = (
    target: string | readonly [string, string],
    ...flags: ReadonlyArray<string>
  ) =>
    written("thread", [
      "reply",
      ...(typeof target === "string" ? [target] : target),
      ...flags,
    ]);

  const ref = (inputId: string) =>
    Effect.gen(function* () {
      const holder = yield* (yield* Claims).holder(pageDir);
      return answerRef(pageDir, inputId, holder?.claim.id ?? null);
    }).pipe(inEnv());

  const state = (opts?: { readonly all?: boolean }) =>
    cmdPageState(pageDir, undefined, { includeFinished: opts?.all }).pipe(
      Effect.map((r) => r as WholePageState),
      inEnv(),
    );
  const threadState = (target: string, opts?: { readonly all?: boolean }) =>
    cmdPageState(pageDir, target, { includeFinished: opts?.all }).pipe(
      Effect.map((r) => r as ThreadPageState),
      inEnv(),
    );
  const openTask = (id?: string) =>
    state().pipe(
      Effect.map((st) => {
        const open = openOwnTasks(st);
        return (id === undefined ? open[0] : open.find((t) => t["id"] === id))!;
      }),
    );
  const record = (id: string, opts?: { readonly all?: boolean }) =>
    state(opts).pipe(Effect.map((st) => st.tasks.find((t) => t.id === id)));
  const readWorkNow = () =>
    Effect.gen(function* () {
      const events = yield* readEvents(pageDir);
      const { work } = yield* (yield* Presence).readWork(pageDir, events);
      return { work, events };
    }).pipe(inEnv());
  const served = () =>
    Effect.gen(function* () {
      const presence = yield* Presence;
      const events = yield* readEvents(pageDir);
      const present = yield* presence.presence(pageDir, events);
      const { work, active } = yield* presence.readWork(pageDir, events);
      const allRevs = listRevisions(events);
      const revMap = new Map();
      for (const rev of allRevs) {
        const loaded = yield* loadRevision(pageDir, rev);
        if (loaded !== null) revMap.set(rev, loaded);
      }
      return buildServedReading({
        now: yield* localNowIso,
        taken: 1780315200,
        activeRevision: active?.revision ?? null,
        events,
        allRevisions: new Set(allRevs),
        revisions: revMap,
        work,
        data: { version: "empty", sources: {} },
        files: {},
        presence: present,
      });
    }).pipe(inEnv());
  const deliver = (batch: ReadonlyArray<EventRecord>) =>
    Effect.gen(function* () {
      const log = yield* readPageLog(pageDir);
      assert.isDefined(log);
      return yield* (yield* Delivery).batchData(pageDir, log!, batch);
    }).pipe(inEnv());

  return {
    pageDir,
    inEnv,
    writeHtml,
    stamp,
    asking,
    claim,
    watch,
    append,
    comment,
    reply,
    choose,
    handover,
    ackThrough,
    runCli,
    written,
    refuses,
    taskCreate,
    taskStatus,
    threadCreate,
    threadReply,
    ref,
    state,
    threadState,
    openTask,
    record,
    readWorkNow,
    served,
    deliver,
  };
});

const withTaskWorkspace = it.layer(TaskWorkspaceLayer, {
  excludeTestServices: true,
  buildPerTest: true,
});

withTaskWorkspace("update tasks, work lists, and owed-answer contracts", (it) => {
  it.effect(
    "two consecutive user messages publish one update record both workflows name, and answering clears both",
    () =>
      Effect.gen(function* () {
        const p = yield* makeTaskPage();
        yield* p.stamp();
        const first = yield* p.comment("A");
        const second = yield* p.reply(first.id, "B");

        const st = yield* p.state();
        const updates = st.tasks.filter(
          (item) => (item.source as { kind: string }).kind === "update",
        );
        assert.strictEqual(updates.length, 1);
        const rec = updates[0]!;
        assert.deepStrictEqual(
          [rec.id, rec.state, rec.next_actor],
          [second.id, "waiting", "agent"],
        );
        const expectedPairs = (
          [
            [first.id, rec.id],
            [second.id, rec.id],
          ] as Array<readonly [string, string | null]>
        ).sort((a, b) => a[0].localeCompare(b[0]));
        assert.deepStrictEqual(
          st.workflows
            .map((w) => [String(w["input"]), w.task] as const)
            .sort((a, b) => a[0].localeCompare(b[0])),
          expectedPairs,
        );
        assert.deepStrictEqual(
          st.work_lists.tasks.map((r) => r.id),
          [rec.id],
        );
        assert.deepStrictEqual(
          (st.activity["answers"] as ReadonlyArray<{ id: string }>).map((a) => a.id),
          [rec.id],
        );

        yield* Thread.use((t) =>
          t.postReply(
            p.pageDir,
            { parent: second.id, responds: second.id },
            { text: "Answered together" },
          ),
        ).pipe(p.inEnv());

        const after = yield* p.state({ all: true });
        assert.deepStrictEqual(after.workflows, []);
        assert.deepStrictEqual(after.work_lists.tasks, []);
        const [done] = after.tasks.filter(
          (item) => (item.source as { kind: string }).kind === "update",
        );
        assert.deepStrictEqual(
          [done!.id, done!.next_actor, done!.answered],
          [rec.id, null, true],
        );
      }),
  );

  it.effect(
    "lists a discussed widget once through the user's comment or reply and deduplicates cross-thread done answers",
    () =>
      Effect.sync(() => {
        const NOW = "2026-10-13T10:00:00+00:00";
        const fold = (
          html: string,
          rawEvents: ReadonlyArray<Record<string, unknown>>,
        ) => {
          const { reading, events } = admitted(html, rawEvents, DEFAULT_REG, NOW);
          const ws = workState("/tmp/p", events, reading, 1, IDLE_PRESENCE, NOW);
          const allRecords = [...ws.durable.questions.all, ...ws.tasks];
          const queues = workLists(
            ws.workflows,
            allRecords,
            ws.durable.threads,
            ws.durable.within,
          );
          return { allRecords, queues };
        };

        const listedOnce = (
          html: string,
          rawEvents: ReadonlyArray<Record<string, unknown>>,
        ) => {
          const { allRecords, queues } = fold(html, rawEvents);
          const listed = [...queues.questions, ...queues.tasks].map((r) => r.id);
          assert.strictEqual(listed.length, new Set(listed).size);
          for (const row of queues.tasks) assert.strictEqual(row.kind, "task");
          const owing = allRecords.filter(
            (r) => r.source.kind === "update" && r.next_actor === "agent",
          );
          for (const rec of allRecords) {
            if (rec.source.kind === "widget" && rec.next_actor === "agent") {
              assert.isTrue(
                owing.some((o) => rec.thread === null || o.thread === rec.thread),
              );
            }
          }
          return {
            questions: queues.questions.map((r) => r.id),
            tasks: queues.tasks.map((r) => r.id),
            agents: allRecords
              .filter(
                (r) =>
                  isOpen(r) && r.next_actor === "agent" && r.source.kind !== "task",
              )
              .map((r) => r.id)
              .sort(),
          };
        };

        assert.deepStrictEqual(
          listedOnce(leafPage("Questions", OPTIONS_MARKUP), [
            {
              kind: "comment",
              id: "c1",
              author: "user",
              revision: 1,
              text: "What does this mean?",
              anchor: { element: "a", quote: "A" },
            },
          ]),
          { questions: [], tasks: ["c1"], agents: ["c1", "widget:choice"] },
        );

        assert.deepStrictEqual(
          listedOnce(leafPage("Questions", "<p>Nothing to answer here.</p>"), [
            {
              kind: "comment",
              id: "t",
              author: "user",
              revision: 1,
              text: "Help me pick.",
            },
            {
              kind: "reply",
              id: "asked",
              author: "agent",
              revision: 1,
              parent: "t",
              responds: "t",
              text: `Which route?\n\n${OPTIONS_MARKUP.replaceAll('id="', 'id="t-')}`,
            },
            {
              kind: "reply",
              id: "r",
              author: "user",
              revision: 1,
              parent: "t",
              text: "C?",
            },
          ]),
          { questions: [], tasks: ["r"], agents: ["r", "widget:t-choice"] },
        );

        const { allRecords, queues } = fold(leafPage("Review", "<h1>Review</h1>"), [
          { kind: "comment", id: "e1", author: "user", revision: 1, text: "Q" },
          {
            kind: "comment",
            id: "e2",
            author: "user",
            revision: 1,
            text: "Another",
          },
          {
            kind: "reply",
            id: "e3",
            author: "agent",
            agent: "Agent",
            parent: "e2",
            responds: "e1",
            text: "First answer",
            ts: "2026-10-13T10:00:00z",
          },
          {
            kind: "reply",
            id: "e4",
            author: "agent",
            agent: "Agent",
            parent: "e1",
            responds: "e1",
            text: "Second answer",
            ts: "2026-10-13T11:00:00+00:00",
          },
        ]);
        const byId = new Map(allRecords.map((r) => [r.id, r]));
        assert.deepStrictEqual(
          queues.done.map((item) => {
            const ansEv = (
              byId.get(item.id)!.answer as { event: { id: string; ts: string } }
            ).event;
            return [item.owner, item.kind, item.id, item.thread, ansEv.id, ansEv.ts];
          }),
          [["agent", "task", "e1", "e2", "e3", "2026-10-13T10:00:00z"]],
        );
        assert.deepStrictEqual(
          queues.tasks.map((item) => item.id),
          ["e2"],
        );
      }),
  );

  it.effect(
    "blockingAnswers, turnAnswers, and Wake.leftOwed match owed updates and exclude queued/handed-back/quiet acts",
    () =>
      Effect.gen(function* () {
        const p = yield* makeTaskPage({
          queueBoard: true,
          html: PAGE.replace(PAGE_GROUP, '<lf-options id="choice">').replace(
            "</section>",
            '<lf-draft id="note"><pre>Blue room.</pre></lf-draft></section>',
          ),
        });
        yield* p.claim();
        yield* p.stamp();

        const first = yield* p.comment("A");
        const second = yield* p.reply(first.id, "B");
        const handedBack = yield* p.comment("C");
        yield* Thread.use((t) =>
          t.failAnswer(
            p.pageDir,
            handedBack.id,
            "turn_failed",
            "Turn ended without an answer.",
            {
              attempt: "the-failed-attempt",
            },
          ),
        ).pipe(p.inEnv());

        const board = yield* p.append({
          kind: "comment",
          author: "agent",
          revision: 1,
          text:
            'Sort these follow-ups.\n\n<lf-board id="triage">' +
            '<lf-column id="queue" label="Queued">' +
            '<lf-card id="card-a" label="Rolling expiry"><strong>Rolling expiry</strong></lf-card>' +
            '<lf-card id="card-b" label="Retry budget"><strong>Retry budget</strong></lf-card>' +
            '</lf-column><lf-column id="keep" label="Kept"></lf-column></lf-board>',
        });
        yield* p.append({
          kind: "action",
          author: "user",
          revision: 1,
          widget: "triage",
          verb: "move",
          detail: { unit: "card-a", value: "keep", rank: "i" },
        });
        const sent = yield* p.append({
          kind: "action",
          author: "user",
          revision: 1,
          widget: "triage",
          verb: "send",
          detail: {},
        });
        yield* p.append({
          kind: "action",
          author: "user",
          revision: 1,
          widget: "note",
          verb: "edit",
          detail: { value: "Green room." },
        });
        const picked = yield* p.choose("choice", ["backfill-first"]);

        yield* p.ackThrough(picked.seq);
        const { work } = yield* p.readWorkNow();
        const expected: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
          [second.id, { kind: "reply", parent: second.id, responds: second.id }],
          [sent.id, { kind: "reply", parent: board.id, responds: sent.id }],
          [picked.id, { kind: "status", action: picked.id }],
        ];
        assert.deepStrictEqual(stripRef(blockingAnswers(work)), expected);
        assert.deepStrictEqual(stripRef(turnAnswers(work)), expected);

        const qPage = yield* makeTaskPage({ sessionId: "queued-sess" });
        yield* qPage.claim("queued-sess");
        yield* qPage.stamp();
        const started = yield* qPage.comment("Tighten the lede.");
        const waiting = yield* qPage.comment("And the title?");
        yield* Effect.gen(function* () {
          const delivery = yield* Delivery;
          yield* withPageTransaction(qPage.pageDir, {}, (tx) =>
            delivery.recordPickup(tx, [started, waiting], {
              phase: "queued",
              session: "queued-sess",
            }),
          );
          yield* (yield* Sessions).closeTurn("queued-sess");
        }).pipe(qPage.inEnv());
        yield* qPage.ackThrough(waiting.seq);

        assert.deepStrictEqual(
          stripRef(blockingAnswers((yield* qPage.readWorkNow()).work)),
          [],
        );
        const leftBefore = yield* Wake.use((w) =>
          withPageTransaction(qPage.pageDir, {}, (tx) => w.leftOwed(tx)),
        ).pipe(qPage.inEnv());
        assert.isNull(leftBefore);

        yield* qPage.taskStatus(started.id, "running", ["--text", "Cutting the lede"]);
        const qAfter = (yield* qPage.readWorkNow()).work;
        assert.deepStrictEqual(stripRef(blockingAnswers(qAfter)), [
          [started.id, { kind: "reply", parent: started.id, responds: started.id }],
        ]);
        assert.deepStrictEqual(stripRef(turnAnswers(qAfter)), []);
      }),
  );

  it.effect(
    "tracks both work lists across invalid saves until settled, and puts a thread question ahead of a handed-back resend",
    () =>
      Effect.gen(function* () {
        const p = yield* makeTaskPage();
        yield* p.asking();
        const [widgetQ] = (yield* p.state()).work_lists.questions;
        const mine = yield* p.taskCreate("page", "Finish the plan");
        const qMsg = yield* p.threadCreate(
          "Agent thread",
          "--text",
          "Merge or abandon?",
          "--question",
        );

        const queue = yield* p.state();
        assert.deepStrictEqual(kinds(queue.work_lists.questions), [
          ["question", widgetQ!.id],
          ["question", `message:${qMsg.id}`],
        ]);
        assert.deepStrictEqual(kinds(queue.work_lists.tasks), [["task", mine.id]]);
        assert.strictEqual(queue.source.live, true);

        const validHtml = PAGE.replace(PAGE_GROUP, '<lf-options id="choice">');
        yield* p.writeHtml(validHtml.replace('id="choice"', 'id="plan"'));
        const invalid = yield* p.state();
        assert.isNotNull(invalid.source.error);
        assert.deepStrictEqual(
          invalid.work_lists.questions,
          queue.work_lists.questions,
        );
        yield* p.writeHtml(validHtml);

        const answer = yield* p.reply(qMsg.id, "Merge.");
        yield* p.choose("choice", ["flag-first"]);
        const afterAnswer = yield* p.state();
        assert.deepStrictEqual(afterAnswer.work_lists.questions, []);
        assert.isTrue(
          kinds(afterAnswer.work_lists.tasks).some(
            ([k, id]) => k === "task" && id === answer.id,
          ),
        );
        assert.isTrue(
          kinds(afterAnswer.work_lists.tasks).some(
            ([k, id]) => k === "task" && id === mine.id,
          ),
        );
        yield* p.taskStatus(mine.id, "done");
        assert.isFalse(
          kinds((yield* p.state()).work_lists.tasks).some(([, id]) => id === mine.id),
        );

        const tPage = yield* makeTaskPage();
        yield* tPage.stamp();
        const comment = yield* tPage.comment("Retitle it.");
        yield* tPage.append({
          kind: "reply",
          author: "agent",
          parent: comment.id,
          responds: comment.id,
          failure: "turn_failed",
          text: "No answer is coming.",
        });
        const failedState = yield* tPage.state();
        assert.deepStrictEqual(
          failedState.workflows.map((w) => w.task),
          [comment.id],
        );
        assert.deepStrictEqual(kinds(failedState.work_lists.questions), [
          ["task", comment.id],
        ]);

        const asked = yield* tPage.threadReply(
          [tPage.pageDir, comment.id],
          "--text",
          "Short or long title?",
          "--question",
        );
        const withQ = yield* tPage.state();
        assert.deepStrictEqual(kinds(withQ.work_lists.questions), [
          ["question", `message:${asked.id}`],
          ["task", comment.id],
        ]);
        assert.deepStrictEqual(withQ.work_lists.tasks, []);
        assert.strictEqual(withQ.threads[0]?.leading, `message:${asked.id}`);
      }),
  );
});

withTaskWorkspace(
  "own tasks, reply --task, subjects, browser door, and page close",
  (it) => {
    it.effect(
      "reply --task holds its thread past resolve, enforces answer declarations, preserves long titles, and gates page close",
      () =>
        Effect.gen(function* () {
          const p = yield* makeTaskPage();
          yield* p.stamp();
          const comment = yield* p.comment("Make the banner quieter.");
          assert.deepStrictEqual(kinds((yield* p.state()).work_lists.tasks), [
            ["task", comment.id],
          ]);
          const ref = yield* p.ref(comment.id);

          for (const [text, flags] of [
            ["On it.", []],
            ["On it.", ["--done", "--task", "Tighten"]],
            ["On it.", ["--task", "   "]],
            ["On it.", ["--ephemeral", "--done"]],
            ['On it.\n\n<figure id="sketch"><p>A sketch.</p></figure>', []],
          ] as const) {
            yield* p.refuses("thread", ["reply", ref, "--text", text, ...flags]);
          }
          assert.deepStrictEqual(kinds((yield* p.state()).work_lists.tasks), [
            ["task", comment.id],
          ]);

          const ownTask = yield* p.threadReply(
            ref,
            "--text",
            "Building it now.",
            "--task",
            "Rebuild the banner quieter",
          );
          assert.strictEqual(ownTask["kind"], "reply");
          assert.deepStrictEqual(ownTask["task"], {
            title: "Rebuild the banner quieter",
          });

          const st = yield* p.state();
          const [item] = openOwnTasks(st);
          assert.strictEqual(item!["id"], ownTask.id);
          assert.deepStrictEqual((item!["source"] as { subject: unknown }).subject, {
            kind: "thread",
            id: comment.id,
          });
          assert.deepStrictEqual(kinds(st.work_lists.tasks), [["task", ownTask.id]]);
          assert.strictEqual(st.threads[0]?.leading, ownTask.id);

          yield* p.append({ kind: "resolve", author: "user", thread: comment.id });
          const afterResolve = yield* p.state();
          assert.isNull(afterResolve.threads[0]?.leading);
          assert.deepStrictEqual(kinds(afterResolve.work_lists.tasks), [
            ["task", ownTask.id],
          ]);
          const viewBefore = Object.values((yield* p.served()).browser!.views)[0]!;
          assert.deepStrictEqual(
            viewBefore.tasks
              .filter((t) => t.source.kind === "task")
              .map((t) => t.prompt.text),
            ["Rebuild the banner quieter"],
          );
          assert.deepStrictEqual(
            openOwnTasks(yield* p.threadState(comment.id)).map((t) => t["id"]),
            [ownTask.id],
          );

          yield* p.ackThrough(comment.seq);
          const closeErr = yield* Effect.flip(cmdClose(p.pageDir).pipe(p.inEnv()));
          assert.include(
            closeErr.message,
            `1 open task: ${ownTask.id} (Rebuild the banner quieter)`,
          );
          assert.include(closeErr.message, "leaf task status <page> <id> done");

          const end = yield* p.taskStatus(ownTask.id, "done", ["--text", "version 2"]);
          assert.deepStrictEqual(
            [end["kind"], end["item"], end["state"], end["detail"]],
            ["task_status", ownTask.id, "done", "version 2"],
          );
          assert.deepStrictEqual((yield* p.state()).work_lists.tasks, []);
          const [endedTask] = Object.values(
            (yield* p.served()).browser!.views,
          )[0]!.tasks.filter((t) => t.source.kind === "task");
          assert.deepStrictEqual(
            [
              endedTask!.id,
              endedTask!.state,
              endedTask!.outcome,
              endedTask!.end?.detail,
            ],
            [ownTask.id, "ended", "done", "version 2"],
          );
          yield* cmdClose(p.pageDir).pipe(p.inEnv());

          const c2 = yield* p.comment("Tighten it.");
          const doneReply = yield* p.threadReply(
            yield* p.ref(c2.id),
            "--text",
            "Done.",
            "--done",
          );
          assert.isUndefined(doneReply["task"]);
          assert.deepStrictEqual((yield* p.state()).work_lists, {
            questions: [],
            tasks: [],
          });

          const longWords = "Check the snapshot diffs   ".repeat(5);
          const collapsed = longWords.trim().replace(/\s+/g, " ");
          assert.strictEqual(
            (yield* p.taskCreate("page", longWords))["title"],
            collapsed,
          );
          assert.deepStrictEqual(
            (yield* p.threadReply(
              [p.pageDir, c2.id],
              "--text",
              "On it.",
              "--task",
              longWords,
            ))["task"],
            { title: collapsed },
          );
        }),
    );

    it.effect(
      "validates subjects, widget tasks surviving widget removal, reaction roots, cross-session ending, and browser refusal",
      () =>
        Effect.gen(function* () {
          const p = yield* makeTaskPage({
            html: WORK_PAGE,
            packages: ["default", "diagram"],
          });
          yield* p.claim();
          yield* p.stamp();

          const flowTask = yield* p.taskCreate("flow", "Redraw the graph");
          assert.deepStrictEqual(flowTask["subject"], { kind: "widget", id: "flow" });
          yield* p.taskStatus(flowTask.id, "dropped", ["--text", "No"]);

          const cardTask = yield* p.taskCreate("rollout-card", "Check the rollout");
          assert.deepStrictEqual(cardTask["subject"], {
            kind: "widget",
            id: "rollout-card",
          });
          assert.strictEqual(cardTask["revision"], 1);
          yield* p.taskStatus(cardTask.id, "running", ["--text", "Checking fallback"]);
          assert.strictEqual(
            ((yield* p.openTask())["start"] as { text: string }).text,
            "Checking fallback",
          );

          yield* p.writeHtml(
            WORK_PAGE.replace("<title>t</title>", "<title>t v2</title>"),
          );
          yield* p.stamp("Elsewhere");
          assert.deepStrictEqual(
            openOwnTasks(yield* p.state()).map((t) => t["id"]),
            [cardTask.id],
          );
          yield* p.writeHtml(FLOW_PAGE);
          yield* p.stamp("Card gone");
          assert.deepStrictEqual(
            openOwnTasks(yield* p.state()).map((t) => t["id"]),
            [cardTask.id],
          );

          const doneCard = yield* p.taskStatus(cardTask.id, "done", [
            "--text",
            "Rollout checked",
          ]);
          assert.strictEqual(doneCard["detail"], "Rollout checked");
          const tr = new TaskReading(yield* readEvents(p.pageDir));
          const endedCard = tr.ownTasks.find((t) => t.id === cardTask.id)!;
          assert.deepStrictEqual(
            [endedCard.state, endedCard.outcome, endedCard.end?.detail],
            ["ended", "done", "Rollout checked"],
          );
          assert.isFalse(tr.starts.has(cardTask.id));

          const comment = yield* p.comment("Hm.");
          const threaded = yield* p.taskCreate(comment.id, "Look into it");
          assert.deepStrictEqual(threaded["subject"], {
            kind: "thread",
            id: comment.id,
          });
          yield* p.taskStatus(threaded.id, "dropped", ["--text", "not needed"]);
          for (const [args, expect] of [
            [
              ["create", p.pageDir, "no-such-thing", "--title", "Anything"],
              "unknown-subject",
            ],
            [["status", p.pageDir, "no-such-task", "done"], "unknown-task"],
            [
              ["status", p.pageDir, threaded.id, "done"],
              { includes: "already ended (dropped)" },
            ],
          ] as const) {
            yield* p.refuses("task", args, expect);
          }

          const beforeLen = (yield* readEvents(p.pageDir)).length;
          for (const bad of [
            { author: "user" },
            { title: "Two\nlines" },
            { subject: { kind: "thread", id: "missing-thread" } },
          ]) {
            const failed = yield* Effect.result(
              p.append({
                kind: "task",
                author: "agent",
                agent: "Claude",
                session: "task-test",
                subject: { kind: "page" },
                title: "Fine",
                ...bad,
              }),
            );
            assert.isTrue(Result.isFailure(failed), JSON.stringify(bad));
          }
          assert.strictEqual((yield* readEvents(p.pageDir)).length, beforeLen);

          // Cross-session end: opener -> worker starts -> third session fails it.
          const openedCross = yield* p.append({
            kind: "task",
            author: "agent",
            session: "opener",
            subject: { kind: "page" },
            title: "Plan",
          });
          yield* p.append({
            kind: "task_status",
            author: "agent",
            session: "worker",
            item: openedCross.id,
            state: "running",
            detail: "Working",
          });
          const endedCrossEv = yield* p.append({
            kind: "task_status",
            author: "agent",
            session: "third",
            item: openedCross.id,
            state: "failed",
          });
          const endedCross = new TaskReading(
            yield* readEvents(p.pageDir),
          ).ownTasks.find((t) => t.id === openedCross.id)!;
          assert.deepStrictEqual(
            [endedCross.state, endedCross.outcome, endedCross.end?.event.id],
            ["ended", "failed", endedCrossEv.id],
          );

          // Browser door refuses `task_status`; `task status running` on widget question refused.
          const bPage = yield* makeTaskPage();
          yield* bPage.asking();
          const mine = yield* bPage.taskCreate("page", "Glossary");
          const [qRow] = (yield* bPage.state()).work_lists.questions;
          for (const id of [mine.id, qRow!.id]) {
            const [status] = yield* acceptEvent(bPage.pageDir, {
              kind: "task_status",
              item: id,
              state: "done",
            }).pipe(bPage.inEnv());
            assert.strictEqual(status, 400);
          }
          yield* bPage.refuses("task", [
            "status",
            bPage.pageDir,
            qRow!.id,
            "running",
            "--text",
            "Answering it myself",
          ]);

          // Reaction root thread task survives Undo when attached first, refuses after Undo.
          for (const attachFirst of [true, false]) {
            const rPage = yield* makeTaskPage();
            yield* rPage.stamp();
            const root = yield* rPage.append({
              kind: "comment",
              author: "user",
              revision: 1,
              emoji: "👍",
              anchor: { element: "plan" },
            });
            const taskEv = {
              kind: "task",
              author: "agent",
              subject: { kind: "thread", id: root.id },
              title: "Check on a phone",
            };
            const undoEv = { kind: "undo", author: "user", undoes: root.id };
            if (attachFirst) {
              const opened = yield* rPage.append(taskEv);
              yield* rPage.append(undoEv);
              const kept = Object.values(
                (yield* rPage.served()).browser!.views,
              )[0]!.thread.threads.find((t) => t.id === root.id)!;
              assert.strictEqual(kept.msgs[0]?.withdrawn?.was, "👍");
              yield* rPage.append({ ...taskEv, title: "Check on a tablet" });
              assert.isTrue(
                (yield* rPage.state()).work_lists.tasks.some((i) => i.id === opened.id),
              );
            } else {
              yield* rPage.append(undoEv);
              assert.include(
                (yield* Effect.flip(rPage.append(taskEv))).message,
                "thread",
              );
            }
          }
        }),
    );
  },
);

withTaskWorkspace(
  "task state machine, starts, handovers, and lock-ordered claims",
  (it) => {
    it.effect(
      "enforces full task status state machine, CLI flags, update-status/not-pending-update rules, and coalesced page batches",
      () =>
        Effect.gen(function* () {
          const p = yield* makeTaskPage();
          yield* p.claim();
          yield* p.watch();
          yield* p.stamp();
          const tid = (yield* p.taskCreate("page", "Cut over wake gate")).id;
          const reading = () =>
            readEvents(p.pageDir).pipe(Effect.map((evs) => new TaskReading(evs)));

          const initTask = yield* p.openTask();
          assert.deepStrictEqual(
            [initTask["state"], initTask["detail"]],
            ["waiting", null],
          );

          for (const [args, expect] of [
            ...(["failed", "dropped"] as const).map(
              (s) =>
                [
                  ["status", p.pageDir, tid, s],
                  { includes: `${s} requires --text` },
                ] as const,
            ),
            ...(["--later", "--on-hold", "CI"] as const).map(
              (flag) =>
                [["create", p.pageDir, "page", "--title", "Bad", flag], {}] as const,
            ),
            ...(["", "   "] as const).map(
              (bad) =>
                [
                  ["status", p.pageDir, tid, "running", "--text", bad],
                  { includes: "task_status event is invalid" },
                ] as const,
            ),
          ]) {
            yield* p.refuses("task", args, expect);
          }

          // Optional `--text` works on running, on_hold, waiting, later, and done.
          const bareRun = yield* p.taskStatus(tid, "running");
          assert.deepStrictEqual(
            [bareRun["kind"], bareRun["state"], bareRun["detail"]],
            ["task_status", "running", undefined],
          );
          assert.strictEqual(
            ((yield* p.openTask())["start"] as { text: string | null }).text,
            null,
          );
          assert.strictEqual((yield* p.state()).activity["detail"], "");
          assert.strictEqual((yield* p.state()).activity["state"], "running");

          const bareHold = yield* p.taskStatus(tid, "on_hold");
          assert.deepStrictEqual(
            [bareHold["kind"], bareHold["state"], bareHold["detail"]],
            ["task_status", "on_hold", undefined],
          );
          assert.deepStrictEqual(
            [(yield* p.openTask())["state"], (yield* p.openTask())["detail"]],
            ["on_hold", null],
          );

          yield* p.taskStatus(tid, "waiting", ["--text", "Ready after lunch"]);
          assert.deepStrictEqual(
            [(yield* p.openTask())["state"], (yield* p.openTask())["detail"]],
            ["waiting", "Ready after lunch"],
          );
          yield* p.taskStatus(tid, "later", ["--text", "Next sprint"]);
          assert.deepStrictEqual(
            [(yield* p.openTask())["state"], (yield* p.openTask())["detail"]],
            ["later", "Next sprint"],
          );

          // Full transition walk.
          yield* p.taskStatus(tid, "running", ["--text", "Editing wake.ts"]);
          assert.strictEqual(
            ((yield* p.openTask())["start"] as { text: string }).text,
            "Editing wake.ts",
          );

          const held = yield* p.taskStatus(tid, "on_hold", ["--text", "PR review"]);
          assert.deepStrictEqual(
            [held["kind"], held["item"], held["state"], held["detail"]],
            ["task_status", tid, "on_hold", "PR review"],
          );
          assert.isFalse((yield* reading()).starts.has(tid));

          yield* p.taskStatus(tid, "on_hold", ["--text", "CI green"]);
          yield* p.handover();
          assert.strictEqual((yield* p.openTask())["detail"], "CI green");

          const deferred = yield* p.taskStatus(tid, "later");
          assert.isUndefined(deferred["detail"]);
          yield* p.handover();
          const afterLater = yield* p.openTask();
          assert.deepStrictEqual(
            [afterLater["state"], afterLater["detail"]],
            ["later", null],
          );

          yield* p.taskStatus(tid, "waiting");
          assert.strictEqual((yield* p.openTask())["state"], "waiting");

          yield* p.taskStatus(tid, "later");
          yield* p.taskStatus(tid, "running", ["--text", "Merging now"]);
          const promoted = yield* p.openTask();
          assert.deepStrictEqual(
            [
              promoted["state"],
              promoted["detail"],
              (promoted["start"] as { text: string }).text,
            ],
            ["running", null, "Merging now"],
          );

          yield* p.handover();
          const afterHo = yield* p.openTask();
          assert.deepStrictEqual(
            [afterHo["state"], afterHo["start"]],
            ["waiting", null],
          );

          yield* p.taskStatus(tid, "done", ["--text", "Merged"]);
          assert.deepStrictEqual((yield* reading()).openOwnTasks, []);

          yield* p.refuses(
            "task",
            ["status", p.pageDir, tid, "running", "--text", "Again"],
            "ended-task",
          );
          yield* p.refuses("task", ["status", p.pageDir, tid, "later"]);
          yield* p.refuses("task", [
            "status",
            p.pageDir,
            "missing1",
            "on_hold",
            "--text",
            "X",
          ]);

          // Comment update refuses non-running statuses naming `leaf task status <page> <id> running`.
          const comment = yield* p.comment("Follow up later");
          for (const badStatus of ["later", "waiting", "done"] as const) {
            yield* p.refuses("task", ["status", p.pageDir, comment.id, badStatus], {
              code: "update-status",
              includes: `leaf task status <page> ${comment.id} running`,
            });
          }
          assert.strictEqual(
            (yield* p.taskStatus(comment.id, "running", ["--text", "Investigating"]))[
              "kind"
            ],
            "task_status",
          );

          // Page widget presses: superseded -> `not-pending-update`, non-done -> `update-status` naming `done`, done settles once.
          yield* p.writeHtml(PAGE.replace(PAGE_GROUP, '<lf-options id="plan-choice">'));
          yield* p.stamp("Ask for a pick");
          const firstPick = yield* p.choose("plan-choice", ["flag-first"], 2);
          const secondPick = yield* p.choose("plan-choice", ["backfill-first"], 2);
          yield* p.refuses(
            "task",
            ["status", p.pageDir, firstPick.id, "done"],
            "not-pending-update",
          );
          for (const bad of [
            ["later"],
            ["waiting"],
            ["failed", "--text", "No"],
            ["dropped", "--text", "No"],
          ]) {
            yield* p.refuses("task", ["status", p.pageDir, secondPick.id, ...bad], {
              code: "update-status",
              includes: `leaf task status <page> ${secondPick.id} done`,
            });
          }
          assert.strictEqual(
            (yield* p.taskStatus(secondPick.id, "done", [
              "--text",
              "Applied backfill-first",
            ]))["detail"],
            "Applied backfill-first",
          );
          yield* p.refuses(
            "task",
            ["status", p.pageDir, secondPick.id, "done"],
            "not-pending-update",
          );

          // `reply --task --later` -> `on_hold` -> delivery `on_hold` -> `running` clears `on_hold` -> `done`.
          const replyTodo = yield* p.threadReply(
            yield* p.ref(comment.id),
            "--text",
            "Queued for later.",
            "--task",
            "Follow up after review",
            "--later",
          );
          assert.strictEqual((replyTodo["task"] as { state: string }).state, "later");
          yield* p.taskStatus(replyTodo.id, "on_hold", ["--text", "Upstream merge"]);
          const ping = yield* p.comment("Ping");
          assert.deepStrictEqual((yield* p.deliver([ping])).on_hold, [
            {
              id: replyTodo.id,
              text: "Follow up after review",
              detail: "Upstream merge",
            },
          ]);
          yield* p.taskStatus(replyTodo.id, "running", ["--text", "Finishing in v2"]);
          assert.isTrue((yield* reading()).starts.has(replyTodo.id));
          assert.isUndefined((yield* p.deliver([ping])).on_hold);
          yield* p.taskStatus(replyTodo.id, "done", ["--text", "Landed"]);
          assert.deepStrictEqual((yield* reading()).openOwnTasks, []);
          assert.isFalse((yield* reading()).starts.has(replyTodo.id));

          // Each press on a page widget is a task of its own, which only `done` ends.
          const boardHtml = PAGE.replace(
            "</section>",
            '<lf-board id="q"><lf-column id="todo" label="To do">' +
              '<lf-card id="c-a" label="Card A">Card A</lf-card>' +
              '<lf-card id="c-b" label="Card B">Card B</lf-card>' +
              '</lf-column><lf-column id="done" label="Done"></lf-column></lf-board></section>',
          );
          const { view: bView, events: bEvents } = admitted(
            boardHtml,
            [
              {
                kind: "action",
                id: "e1",
                author: "user",
                revision: 1,
                widget: "q",
                verb: "move",
                detail: { unit: "c-a", value: "done", rank: "i" },
              },
              {
                kind: "action",
                id: "e2",
                author: "user",
                revision: 1,
                widget: "q",
                verb: "send",
                detail: {},
              },
            ],
            QUEUE_BOARD_REG,
            "2026-10-12T12:00:00+00:00",
          );
          const settle = (item: string, state: string, log = bEvents) =>
            admitEvents(
              bView,
              log,
              [
                {
                  kind: "task_status",
                  id: `${item}-${state}`,
                  author: "agent",
                  item,
                  state,
                },
              ],
              { now: "2026-10-12T12:00:00+00:00" },
            );
          const dropped = settle("e1", "dropped");
          assert.isTrue(Result.isFailure(dropped));
          if (Result.isFailure(dropped)) {
            assert.strictEqual(dropped.failure.findings![0]!.code, "update-status");
            assert.include(
              dropped.failure.findings![0]!.text,
              "leaf task status <page> e1 done",
            );
            assert.notInclude(dropped.failure.findings![0]!.text, "reply");
          }
          const first = settle("e1", "done");
          assert.isTrue(Result.isSuccess(first));
          if (Result.isSuccess(first)) {
            const log = [...bEvents, ...first.success];
            assert.isTrue(Result.isSuccess(settle("e2", "done", log)));
            assert.isTrue(Result.isFailure(settle("e1", "done", log)));

            // Work done stays done where the user takes back a later press that Claude read.
            const later = [
              {
                ...bEvents[0]!,
                id: "e3",
                detail: { unit: "c-a", value: "todo", rank: "i" },
              },
              {
                kind: "pickup",
                id: "p3",
                author: "agent",
                phase: "opened",
                events: ["e3"],
              },
              { kind: "undo", id: "u3", author: "user", undoes: "e3" },
            ].map(
              (event, at) => ({ ...event, seq: log.length + at + 1 }) as EventRecord,
            );
            assert.isTrue(Result.isSuccess(settle("e3", "done", [...log, later[0]!])));
            assert.isTrue(Result.isFailure(settle("e1", "done", [...log, ...later])));
          }
        }),
    );

    it.effect(
      "starts track moves, corrections, page/widget tasks, handovers, equal timestamps, reopens, and stale recordless receipts",
      () =>
        Effect.gen(function* () {
          const p = yield* makeTaskPage();
          yield* p.claim();
          yield* p.watch();
          yield* p.stamp();
          const c1 = yield* p.comment("why?", { id: "c1" });
          yield* p.refuses(
            "task",
            ["status", p.pageDir, "nope", "running", "--text", "reading traces"],
            "not-pending-start",
          );

          const ownId = (yield* p.taskCreate("page", "Add a glossary")).id;
          yield* p.taskStatus(ownId, "running", ["--text", "Drafting glossary"]);
          const started = yield* p.taskStatus(
            c1.id,
            "running",
            ["--text", "reading the traces"],
            { LEAF_AGENT: "Trace reader" },
          );
          assert.deepStrictEqual(
            [started["item"], started["detail"], started["agent"]],
            ["c1", "reading the traces", "Trace reader"],
          );
          const live = yield* p.served();
          assert.isFalse("claims" in live);
          assert.deepStrictEqual(
            [
              live.workflows[0]!.state,
              live.workflows[0]!.detail,
              live.workflows[0]!.agent,
            ],
            ["running", "reading the traces", "Trace reader"],
          );
          assert.strictEqual(live.activity.detail, "reading the traces");

          const ho = yield* p.handover();
          assert.deepStrictEqual([ho.kind, ho.attention], ["handover", false]);
          const afterHo = yield* p.state();
          assert.notInclude(["running", "stalled"], String(afterHo.activity["state"]));
          assert.deepStrictEqual(
            afterHo.workflows.map((w) => [w.state, w.delivered]),
            [["waiting", false]],
          );
          assert.deepStrictEqual(
            [openOwnTasks(afterHo)[0]!["state"], openOwnTasks(afterHo)[0]!["start"]],
            ["waiting", null],
          );

          yield* p.taskStatus(ownId, "running", ["--text", "Drafting v2"]);
          assert.strictEqual((yield* p.state()).activity["detail"], "Drafting v2");
          yield* p.taskStatus(ownId, "done");

          yield* p.taskStatus("c1", "running", ["--text", "reading the traces"]);
          const c2 = yield* p.reply("c1", "and this?", { id: "c2" });
          const beforePickup = yield* p.served();
          assert.deepStrictEqual(
            beforePickup.workflows.map((w) => [w.input, w.state, w.delivered]),
            [
              ["c1", "running", true],
              ["c2", "waiting", false],
            ],
          );
          assert.deepStrictEqual(beforePickup.activity.counts, {
            running: 0,
            waiting: 0,
            stalled: 0,
            undelivered: 1,
          });
          yield* Delivery.use((d) =>
            withPageTransaction(p.pageDir, {}, (tx) =>
              d.recordPickup(tx, [c1, c2], { phase: "opened" }),
            ),
          ).pipe(p.inEnv());
          assert.deepStrictEqual(
            (yield* p.served()).workflows.map((w) => [w.input, w.state, w.delivered]),
            [
              ["c1", "running", true],
              ["c2", "waiting", true],
            ],
          );
          yield* p.threadReply(yield* p.ref("c2"), "--done", "--text", "Because.");
          assert.deepStrictEqual((yield* p.served()).workflows, []);
          yield* p.refuses("task", [
            "status",
            p.pageDir,
            "c1",
            "running",
            "--text",
            "More",
          ]);

          const first = yield* p.comment("Use A.", { id: "first" });
          yield* p.append({
            kind: "reply",
            author: "agent",
            parent: first.id,
            responds: first.id,
            text: "Which A?",
          });
          const ans = yield* p.reply(first.id, "A1.");
          const stAns = yield* p.taskStatus(ans.id, "running", ["--text", "Answering"]);
          yield* p.refuses("task", [
            "status",
            p.pageDir,
            first.id,
            "running",
            "--text",
            "Old",
          ]);
          const correction = yield* p.reply(first.id, "Correction: use B.");
          yield* p.taskStatus(ans.id, "running", ["--text", "Still on it"]);
          const corrWfs = (yield* p.served()).workflows;
          assert.deepStrictEqual(
            corrWfs.map((w) => [w.input, w.state]),
            [
              [ans.id, "running"],
              [correction.id, "waiting"],
            ],
          );
          assert.deepStrictEqual(corrWfs[1]!.started_by, []);
          const switched = yield* p.taskStatus(correction.id, "running", [
            "--text",
            "Switching to B",
          ]);
          assert.strictEqual(
            (yield* p.served()).workflows.find((w) => w.input === correction.id)!
              .started_by[0]!.seq,
            switched["seq"],
          );
          yield* p.append(
            {
              kind: "reply",
              author: "agent",
              parent: correction.id,
              responds: correction.id,
              text: "Done.",
            },
            { now: String(stAns["ts"]) },
          );
          assert.deepStrictEqual((yield* p.served()).workflows, []);

          const rComment = yield* p.comment("Reopen me");
          yield* p.taskStatus(rComment.id, "running", ["--text", "Checking"]);
          yield* p.append({ kind: "resolve", author: "agent", thread: rComment.id });
          yield* p.append({ kind: "reopen", author: "user", thread: rComment.id });
          assert.deepStrictEqual(
            (yield* p.served()).workflows.map((w) => [w.input, w.state]),
            [[rComment.id, "running"]],
          );

          const wPage = yield* makeTaskPage({
            html: PAGE.replace(PAGE_GROUP, '<lf-options id="choice">').replace(
              "</section>",
              '<lf-draft id="draft"><pre>Blue room.</pre></lf-draft></section>',
            ),
          });
          yield* wPage.claim();
          yield* wPage.watch();
          yield* wPage.stamp();
          const pick1 = yield* wPage.choose("choice", ["flag-first"]);
          yield* wPage.taskStatus(pick1.id, "running", ["--text", "Building flag"]);
          assert.strictEqual((yield* wPage.served()).workflows[0]!.state, "running");

          const pick2 = yield* wPage.choose("choice", ["backfill-first"]);
          assert.deepStrictEqual(
            (yield* wPage.served()).workflows.map((w) => [
              w.input,
              w.state,
              w.delivered,
            ]),
            [[pick2.id, "waiting", false]],
          );

          const widgetTaskId = (yield* wPage.taskCreate("choice", "Build chosen plan"))
            .id;
          const wtStart = yield* wPage.taskStatus(widgetTaskId, "running", [
            "--text",
            "Building backfill",
          ]);
          const heldWf = (yield* wPage.served()).workflows[0]!;
          assert.deepStrictEqual(
            [
              heldWf.input,
              heldWf.state,
              heldWf.detail,
              heldWf.started_by[0]?.item,
              heldWf.started_by[0]?.seq,
            ],
            [pick2.id, "running", "Building backfill", widgetTaskId, wtStart["seq"]],
          );
          const pick3 = yield* wPage.choose("choice", ["flag-first"]);
          const laterWf = (yield* wPage.served()).workflows[0]!;
          assert.deepStrictEqual(
            [laterWf.input, laterWf.state, laterWf.started_by],
            [pick3.id, "waiting", []],
          );

          const edit1 = yield* wPage.append({
            kind: "action",
            author: "user",
            revision: 1,
            widget: "draft",
            verb: "edit",
            detail: { value: "Green room." },
          });
          assert.strictEqual(edit1.attention, false);
          const draftTask = (yield* wPage.taskCreate("draft", "Read the draft")).id;
          yield* wPage.taskStatus(draftTask, "running", ["--text", "Reading draft"]);
          yield* wPage.handover();
          const edit2 = yield* wPage.append({
            kind: "action",
            author: "user",
            revision: 1,
            widget: "draft",
            verb: "edit",
            detail: { value: "Red room." },
          });
          assert.strictEqual(edit2.attention, false);

          const mHtml = PAGE.replace(
            PAGE_GROUP,
            '<lf-options id="plan-choice" multiple>',
          );
          const mPage = yield* makeTaskPage({ html: mHtml });
          yield* mPage.stamp("v1");
          yield* mPage.writeHtml(
            mHtml.replace("<title>t</title>", "<title>t v2</title>"),
          );
          yield* mPage.stamp("v2");
          const staleAnswer = yield* mPage.append({
            kind: "action",
            author: "user",
            revision: 1,
            widget: "plan-choice",
            verb: "choose",
            detail: { value: [] },
          });
          const beforeClaim = yield* mPage.served();
          assert.strictEqual(beforeClaim.activity.presence, "gone");
          assert.strictEqual(beforeClaim.activity.counts.undelivered, 1);
          assert.isTrue(beforeClaim.workflows.some((w) => w.input === staleAnswer.id));

          yield* mPage.claim("stale-sess");
          yield* Effect.gen(function* () {
            const life = yield* (yield* Sessions).openTurn("stale-sess");
            const delivery = yield* Delivery;
            yield* withPageTransaction(mPage.pageDir, {}, (tx) =>
              delivery.recordPickup(tx, [staleAnswer], {
                phase: "opened",
                session: "stale-sess",
                turn: turnIdOf(life),
              }),
            );
          }).pipe(mPage.inEnv());
          const afterPickup = yield* mPage.readWorkNow();
          assert.strictEqual(afterPickup.work.activity.state, "running");
          assert.deepStrictEqual(
            afterPickup.work.answers.map((a) => [a.input, a.handling]),
            [[staleAnswer.id, true]],
          );

          yield* mPage.taskStatus(staleAnswer.id, "running", [
            "--text",
            "checking completed choice",
          ]);
          yield* mPage.writeHtml(
            mHtml.replace("<title>t</title>", "<title>t v3</title>"),
          );
          yield* mPage.stamp("v3 without settling");
          assert.isTrue(
            (yield* mPage.served()).workflows.some((w) => w.input === staleAnswer.id),
          );
          yield* mPage.taskStatus(staleAnswer.id, "done");
          assert.isFalse(
            (yield* mPage.served()).workflows.some((w) => w.input === staleAnswer.id),
          );
        }),
    );

    it.effect(
      "starts thread own task via task status, progress on reference, and progress on task message; manages on_hold deliveries; and orders concurrent claims under the log lock",
      () =>
        Effect.gen(function* () {
          for (const route of ["status", "progress-ref", "progress-task"] as const) {
            const p = yield* makeTaskPage({ sessionId: `route-${route}` });
            yield* p.claim(`route-${route}`);
            yield* p.stamp();
            const c = yield* p.comment("Rebuild it.");
            const ref = yield* p.ref(c.id);
            const ownId = (yield* p.threadReply(
              ref,
              "--text",
              "On it.",
              "--task",
              "Rebuild the chart",
            )).id;
            if (route === "status") {
              yield* p.taskStatus(ownId, "running", ["--text", "Waiting on the build"]);
            } else {
              const addr =
                route === "progress-ref" ? ref : ([p.pageDir, ownId] as const);
              const prog = yield* p.threadReply(
                addr,
                "--ephemeral",
                "--text",
                "Waiting on the build",
              );
              assert.deepStrictEqual(prog["start"], { item: ownId });
            }
            const st = yield* p.state();
            assert.strictEqual(st.threads[0]?.leading, ownId);
            assert.strictEqual(
              (openOwnTasks(st)[0]!["start"] as { text: string }).text,
              "Waiting on the build",
            );
          }

          const hPage = yield* makeTaskPage();
          yield* hPage.stamp();
          const hc = yield* hPage.comment("Wait for it.");
          const hRef = yield* hPage.ref(hc.id);
          yield* hPage.refuses("thread", [
            "reply",
            hRef,
            "--text",
            "Held.",
            "--done",
            "--on-hold",
            "Whose Words",
          ]);
          const heldId = (yield* hPage.threadReply(
            hRef,
            "--text",
            "Held.",
            "--task",
            "Take up the card's top line",
            "--on-hold",
            "Whose Words",
          )).id;
          const fullWait = "its review by the release team and then CI";
          const createdId = (yield* hPage.taskCreate(
            "page",
            "Merge the change",
            "--status",
            "on_hold",
            "--text",
            fullWait,
          )).id;
          const ping = yield* hPage.comment("Picked.");
          const batch = yield* hPage.deliver([ping]);
          assert.deepStrictEqual(batch.on_hold, [
            {
              id: heldId,
              text: "Take up the card's top line",
              detail: "Whose Words",
            },
            { id: createdId, text: "Merge the change", detail: fullWait },
          ]);
          const handlingKeys = (batch.events[0]!["handling"] ??
            []) as ReadonlyArray<string>;
          assert.isTrue(
            handlingKeys.some((k) => batch.handling[k]?.includes("`on_hold`")),
          );

          yield* hPage.taskStatus(heldId, "running", ["--text", "Building"]);
          yield* hPage.handover();
          assert.deepStrictEqual(
            ((yield* hPage.deliver([ping])).on_hold ?? []).map((x) => x["id"]),
            [createdId],
          );
          yield* hPage.taskStatus(heldId, "done");
          yield* hPage.taskStatus(createdId, "dropped", ["--text", "No"]);
          assert.isUndefined((yield* hPage.deliver([ping])).on_hold);

          // Deterministic concurrency under events.jsonl lock (no wall-clock sleep).
          for (const mode of ["task-start", "progress-message"] as const) {
            const rPage = yield* makeTaskPage();
            yield* rPage.stamp();
            const c = yield* rPage.comment("Tighten it.");
            const ref = yield* rPage.ref(c.id);
            const lockHeld = yield* Deferred.make<void>();
            const waiterArrived = yield* Deferred.make<void>();
            const releaseLock = yield* Deferred.make<void>();

            const holderFiber = yield* withPageTransaction(rPage.pageDir, {}, (tx) =>
              Effect.gen(function* () {
                yield* Deferred.succeed(lockHeld, undefined);
                yield* Deferred.await(releaseLock);
                yield* tx.appendAdmitted({
                  kind: "resolve",
                  author: "agent",
                  thread: c.id,
                });
              }),
            ).pipe(rPage.inEnv(), Effect.forkChild);

            yield* Deferred.await(lockHeld);
            const realLock = yield* FileLock;
            const spyLock = Layer.succeed(
              FileLock,
              FileLock.of({
                ...realLock,
                withLock: (filePath, use, opts) =>
                  Effect.gen(function* () {
                    if (filePath.endsWith(`/${EVENTS_FILE}`)) {
                      yield* Deferred.succeed(waiterArrived, undefined);
                    }
                    return yield* realLock.withLock(filePath, use, opts);
                  }),
              }),
            );
            const waitLayer = Layer.fresh(Thread.layer).pipe(
              Layer.provideMerge(spyLock),
            );
            const runWaiter = Effect.gen(function* () {
              if (mode === "task-start") {
                return yield* withActivatedPage(rPage.pageDir, ({ tx }) =>
                  tx.appendAdmitted({
                    kind: "task_status",
                    author: "agent",
                    item: c.id,
                    state: "running",
                    detail: "Tightening it",
                  }),
                ).pipe(Effect.asVoid, Effect.result);
              }
              return yield* Thread.use((t) =>
                t.postAnswer(ref, { text: "Tightening it", ephemeral: true }),
              ).pipe(Effect.asVoid, Effect.result);
            }).pipe(rPage.inEnv(), Effect.provide(waitLayer));

            const claimFiber = yield* Effect.forkChild(runWaiter);
            yield* Deferred.await(waiterArrived);
            yield* Deferred.succeed(releaseLock, undefined);
            yield* Fiber.join(holderFiber);
            const outcome = yield* Fiber.join(claimFiber);
            const events = yield* readEvents(rPage.pageDir);
            const last = events[events.length - 1]!;

            if (mode === "task-start") {
              assert.isTrue(Result.isFailure(outcome));
              if (Result.isFailure(outcome)) {
                assert.strictEqual(outcome.failure._tag, "RefusedError");
                if (outcome.failure._tag === "RefusedError") {
                  assert.strictEqual(
                    outcome.failure.findings![0]!.code,
                    "not-pending-start",
                  );
                }
              }
              assert.strictEqual(last.kind, "resolve");
            } else {
              assert.isTrue(Result.isSuccess(outcome));
              assert.strictEqual(last.kind, "reply");
              assert.strictEqual(last.ephemeral, true);
              assert.isFalse("start" in last);
            }
            const finalState = yield* rPage.state();
            assert.deepStrictEqual(finalState.workflows, []);
            assert.notStrictEqual(finalState.activity["state"], "running");
          }
        }),
    );
  },
);

withTaskWorkspace("goals (--parent and widget goal attribute)", (it) => {
  it.effect(
    "propagates steps and leading across nested goals, keeps rows for running/parked goals, and enforces --parent and widget goal rules",
    () =>
      Effect.gen(function* () {
        const p = yield* makeTaskPage();
        yield* p.claim();
        yield* p.watch();
        yield* p.stamp();
        const task = (title: string, ...flags: ReadonlyArray<string>) =>
          p.taskCreate("page", title, ...flags).pipe(Effect.map((r) => r.id));
        const reads = (id: string) =>
          p
            .record(id, { all: true })
            .pipe(Effect.map((rec) => [rec!["steps"], rec!["leading"]] as const));

        const goal = yield* task("Improve the chart");
        assert.deepStrictEqual(yield* reads(goal), [[], null]);
        assert.deepStrictEqual(kinds((yield* p.state()).work_lists.tasks), [
          ["task", goal],
        ]);

        const draw = yield* task("Draw two versions", "--parent", goal);
        const legend = yield* task("Move the legend", "--parent", draw);
        const ship = yield* task("Ship it", "--status", "later", "--parent", goal);
        yield* p.taskStatus(legend, "running", ["--text", "Moving it"]);
        assert.deepStrictEqual(yield* reads(goal), [[draw, ship], legend]);
        assert.deepStrictEqual(yield* reads(draw), [[legend], legend]);
        assert.deepStrictEqual(yield* reads(legend), [[], null]);
        assert.deepStrictEqual(kinds((yield* p.state()).work_lists.tasks), [
          ["task", legend],
          ["task", ship],
        ]);
        assert.deepStrictEqual(dueOwnTasks((yield* p.readWorkNow()).work), []);

        const asked = yield* p.threadCreate(
          "Which version",
          "--question",
          "--parent",
          goal,
          "--text",
          "Which of the two?",
        );
        const qId = `message:${asked.id}`;
        assert.deepStrictEqual(yield* reads(goal), [[draw, ship, qId], qId]);

        yield* p.taskStatus(draw, "done", ["--text", "Both on page"]);
        assert.deepStrictEqual(yield* reads(draw), [[legend], null]);
        assert.isTrue(
          kinds((yield* p.state()).work_lists.tasks).some(([, id]) => id === legend),
        );
        yield* p.taskStatus(legend, "done");

        yield* p.reply(asked.id, "The first");
        assert.deepStrictEqual(yield* reads(goal), [[draw, ship, qId], null]);
        assert.deepStrictEqual(
          dueOwnTasks((yield* p.readWorkNow()).work).map((t) => t.id),
          [goal],
        );

        const g2 = yield* makeTaskPage({ sessionId: "goal-row-sess" });
        yield* g2.claim("goal-row-sess");
        yield* g2.stamp();
        const tidyId = (yield* g2.taskCreate("page", "Tidy logs")).id;
        const q2 = yield* g2.threadCreate(
          "Old logs",
          "--question",
          "--parent",
          tidyId,
          "--text",
          "Can the old ones go?",
        );
        assert.deepStrictEqual((yield* g2.state()).work_lists.tasks, []);
        assert.notStrictEqual((yield* g2.state()).activity["state"], "waiting");
        for (const [status, ...flags] of [
          ["running", "--text", "Sorting them"],
          ["on_hold", "--text", "nightly backup"],
          ["later"],
        ] as const) {
          yield* g2.taskStatus(tidyId, status, flags);
          assert.deepStrictEqual(kinds((yield* g2.state()).work_lists.tasks), [
            ["task", tidyId],
          ]);
        }
        assert.strictEqual((yield* g2.record(tidyId))?.["leading"], `message:${q2.id}`);

        const mPage = yield* makeTaskPage();
        yield* mPage.asking();
        const mg = (yield* mPage.taskCreate("page", "Settle it")).id;
        const mc = yield* mPage.comment("Hm.");
        const owedStep = yield* mPage.threadReply(
          [mPage.pageDir, mc.id],
          "--parent",
          mg,
          "--text",
          "On it.",
          "--task",
          "Compare them",
        );
        const wordStep = yield* mPage.threadReply(
          [mPage.pageDir, mc.id],
          "--parent",
          mg,
          "--text",
          "Which one?",
          "--question",
        );
        const widgetReply = yield* Thread.use((t) =>
          t.postReply(
            mPage.pageDir,
            { parent: mc.id },
            {
              parentTask: mg,
              question: true,
              text:
                'Pick.\n\n<lf-options id="which"><lf-option id="which-a">A</lf-option>' +
                '<lf-option id="which-b">B</lf-option></lf-options>',
            },
          ),
        ).pipe(mPage.inEnv());
        assert.isUndefined(widgetReply["question"]);
        const expectedSteps = [owedStep.id, `message:${wordStep.id}`, "widget:which"];
        assert.deepStrictEqual((yield* mPage.record(mg))?.["steps"], expectedSteps);

        yield* mPage.refuses(
          "thread",
          [
            "reply",
            mPage.pageDir,
            mc.id,
            "--question",
            expectedSteps[1]!,
            "--text",
            "Still open?",
            "--parent",
            mg,
          ],
          { exitCode: 2, includes: "asked again keeps the task" },
        );
        yield* mPage.threadReply(
          [mPage.pageDir, mc.id],
          "--question",
          expectedSteps[1]!,
          "--text",
          "Still open?",
        );
        assert.deepStrictEqual((yield* mPage.record(mg))?.["steps"], expectedSteps);

        const wGoal = (yield* mPage.taskCreate("page", "Choose a plan")).id;
        yield* mPage.writeHtml(
          PAGE.replace(PAGE_GROUP, `<lf-options id="choice" goal="${wGoal}">`),
        );
        yield* mPage.stamp("With goal attr");
        const cmdStep = (yield* mPage.taskCreate(
          "page",
          "Compare",
          "--parent",
          wGoal,
          "--status",
          "later",
        )).id;
        const stGoal = yield* mPage.record(wGoal);
        assert.deepStrictEqual(
          [stGoal?.["steps"], stGoal?.["leading"]],
          [[cmdStep, "widget:choice"], "widget:choice"],
        );
        yield* mPage.choose("choice", ["flag-first"], 2);
        assert.isNull((yield* mPage.record(wGoal))?.["leading"]);

        const otherGoal = (yield* mPage.taskCreate("page", "Name the flag")).id;
        const flagThread = yield* Thread.use((t) =>
          t.cmdComment(
            mPage.pageDir,
            `Which?\n\n<lf-options id="flag" goal="${otherGoal}"><lf-option id="flag-a">A</lf-option><lf-option id="flag-b">B</lf-option></lf-options>`,
            { title: "Flag", question: true, parentTask: wGoal },
          ),
        ).pipe(mPage.inEnv());
        assert.strictEqual(flagThread.parent_task, wGoal);
        assert.deepStrictEqual((yield* mPage.record(wGoal))?.["steps"], [
          cmdStep,
          "widget:choice",
        ]);
        const otherRec = yield* mPage.record(otherGoal);
        assert.deepStrictEqual(
          [otherRec?.["steps"], otherRec?.["leading"]],
          [["widget:flag"], "widget:flag"],
        );

        // `unknown-goal` is advice (not an error) and the widget stays in Questions.
        const gCheck = yield* makeTaskPage();
        yield* gCheck.stamp();
        const gComment = yield* gCheck.comment("Hm.");
        for (const badGoal of ["", "no-such-task", gComment.id]) {
          yield* gCheck.writeHtml(
            PAGE.replace(PAGE_GROUP, `<lf-options id="choice" goal="${badGoal}">`),
          );
          const checked = yield* checkSource(
            gCheck.pageDir,
            yield* readEvents(gCheck.pageDir),
          ).pipe(gCheck.inEnv());
          assert.deepStrictEqual(checked.errors, []);
          const adv = checked.notes.find((f) => f.code === "unknown-goal");
          assert.isDefined(adv, `expected unknown-goal for ${JSON.stringify(badGoal)}`);
          assert.strictEqual(adv!.severity, "advice");
          assert.strictEqual(adv!.values["goal"], badGoal);
          assert.isTrue(
            (yield* gCheck.state()).work_lists.questions.some(
              (r) => r.id === "widget:choice",
            ),
            `expected widget:choice in Questions for badGoal=${JSON.stringify(badGoal)}`,
          );
        }

        const pPage = yield* makeTaskPage();
        yield* pPage.asking();
        const [wq] = (yield* pPage.state()).questions;
        const pc = yield* pPage.comment("Hm.");
        for (const badParent of ["no-such-task", pc.id, wq!.id]) {
          yield* pPage.refuses(
            "task",
            [
              "create",
              pPage.pageDir,
              "page",
              "--title",
              "A step",
              "--parent",
              badParent,
            ],
            { code: "unknown-parent-task", values: { parent: badParent } },
          );
        }
        assert.deepStrictEqual(openOwnTasks(yield* pPage.state()), []);
        const doneGoal = (yield* pPage.taskCreate("page", "Done goal")).id;
        yield* pPage.taskStatus(doneGoal, "done");
        const stepUnderDone = yield* pPage.taskCreate(
          "page",
          "After",
          "--parent",
          doneGoal,
          "--status",
          "running",
          "--text",
          "Go",
        );
        assert.strictEqual(stepUnderDone["parent_task"], doneGoal);
      }),
  );
});

withTaskWorkspace("task gates and atomic compound writes", (it) => {
  it.effect(
    "gates widget questions across task create, reply --task, and task status, and rolls back invalid compound writes atomically",
    () =>
      Effect.gen(function* () {
        const twoDecisions = leafPage(
          "Two decisions",
          '<lf-group id="grp-a" label="Pick A"><lf-options id="decide-a">' +
            '<lf-option id="a1">One</lf-option><lf-option id="a2">Two</lf-option></lf-options></lf-group>' +
            '<lf-group id="grp-b" label="Pick B"><lf-options id="decide-b">' +
            '<lf-option id="b1">Yes</lf-option><lf-option id="b2">No</lf-option></lf-options></lf-group>',
        );
        const p = yield* makeTaskPage({ html: twoDecisions });
        yield* p.claim();
        yield* p.stamp();

        // A `--task` reply without `--gates` returns the decision its comment was on to Questions.
        const cUngated = yield* p.comment("Check A first.", {
          anchor: { element: "grp-a" },
        });
        assert.deepStrictEqual(
          (yield* p.state()).work_lists.questions.map((r) => r.id),
          ["widget:decide-b"],
        );
        const ungated = yield* p.threadReply(
          yield* p.ref(cUngated.id),
          "--task",
          "Double-check A",
          "--text",
          "Checking without gating.",
        );
        assert.deepStrictEqual(
          (yield* p.state()).work_lists.questions.map((r) => r.id),
          ["widget:decide-a", "widget:decide-b"],
        );
        yield* p.taskStatus(ungated.id, "done");

        // A task that no message started says which questions it leaves standing, and how
        // to hold one without losing the task's line or the questions it already holds.
        const own = yield* p.taskCreate(
          "page",
          "Redraw both",
          "--status",
          "running",
          "--text",
          "it's half drawn",
          "--gates",
          "widget:decide-a",
        );
        const [note] = own["findings"] as ReadonlyArray<{
          readonly code: string;
          readonly text: string;
          readonly values: unknown;
        }>;
        assert.strictEqual(note!.code, "open-questions");
        assert.deepStrictEqual(note!.values, {
          questions: [{ id: "widget:decide-b", text: "Pick B" }],
        });
        assert.include(
          note!.text,
          `\`leaf task status ${p.pageDir} ${own.id} running --text 'it'"'"'s half drawn' --gates widget:decide-a --gates <id>\``,
        );
        const quiet = yield* p.taskCreate(
          "page",
          "Redraw B",
          "--gates",
          "widget:decide-b",
        );
        assert.isUndefined(quiet["findings"]);
        yield* p.taskStatus(quiet.id, "done");
        yield* p.taskStatus(own.id, "done");

        const comment = yield* p.comment("Audit this first.", {
          anchor: { element: "grp-a" },
        });
        const ref = yield* p.ref(comment.id);

        for (const bad of [
          ["--done", "--gates", "widget:decide-a", "--text", "Done"],
          ["--no-reply", "--gates", "widget:decide-a"],
          ["--done", "--running", "Working", "--text", "Done."],
          ["--task", "Build", "--running", "Go", "--later", "--text", "On it."],
          ["--task", "Build", "--running", "Go", "--on-hold", "CI", "--text", "On it."],
        ]) {
          yield* p.refuses("thread", ["reply", ref, ...bad], { exitCode: 2 });
        }

        yield* p.refuses(
          "task",
          ["create", p.pageDir, "page", "--title", "Audit", "--gates", "decide-a"],
          "unknown-gate-target",
        );
        yield* p.refuses(
          "thread",
          [
            "reply",
            ref,
            "--task",
            "Audit",
            "--gates",
            "decide-a",
            "--text",
            "Auditing.",
          ],
          "unknown-gate-target",
        );
        yield* p.refuses(
          "task",
          ["create", p.pageDir, "page", "--title", "Audit", "--gates", "message:x"],
          "unknown-gate-target",
        );

        // Blank start text in `--running` / `--status running --text` writes nothing.
        const beforeCount = (yield* readEvents(p.pageDir)).length;
        yield* p.refuses("thread", [
          "reply",
          ref,
          "--task",
          "Rebuild chart",
          "--running",
          "   ",
          "--text",
          "Starting now.",
        ]);
        yield* p.refuses("task", [
          "create",
          p.pageDir,
          "page",
          "--title",
          "Build index",
          "--status",
          "running",
          "--text",
          "",
        ]);
        assert.strictEqual((yield* readEvents(p.pageDir)).length, beforeCount);

        const replied = yield* p.threadReply(
          ref,
          "--task",
          "Audit A",
          "--on-hold",
          "subagent auditing",
          "--gates",
          "widget:decide-a",
          "--text",
          "Auditing A.",
        );
        assert.deepStrictEqual((replied["task"] as { gates: unknown }).gates, [
          "widget:decide-a",
        ]);
        assert.deepStrictEqual(
          (yield* p.state()).work_lists.questions.map((r) => r.id),
          ["widget:decide-b"],
        );
        yield* p.taskStatus(replied.id, "later");
        assert.deepStrictEqual(
          (yield* p.state()).work_lists.questions.map((r) => r.id),
          ["widget:decide-b"],
        );
        yield* p.refuses(
          "task",
          ["status", p.pageDir, replied.id, "done", "--gates", "widget:decide-a"],
          { exitCode: 2 },
        );
        yield* p.taskStatus(replied.id, "done", ["--text", "Posted"]);

        const beforeCreateRunning = (yield* readEvents(p.pageDir)).length;
        const cid = (yield* p.taskCreate(
          "page",
          "Defer B",
          "--status",
          "running",
          "--text",
          "Scanning files",
          "--gates",
          "widget:decide-b",
        )).id;
        assert.deepStrictEqual(
          (yield* readEvents(p.pageDir)).slice(beforeCreateRunning).map((e) => e.kind),
          ["task"],
        );
        assert.deepStrictEqual(
          (yield* p.state()).work_lists.questions.map((r) => r.id),
          ["widget:decide-a"],
        );

        // `task status ... running --text ... --gates`: blank detail & update target refuse cleanly.
        const c2 = yield* p.comment("Rework.", { anchor: { element: "grp-a" } });
        const beforeRg = (yield* readEvents(p.pageDir)).length;
        for (const bad of [
          [cid, "running", "--text", "", "--gates", "widget:decide-a"],
          [c2.id, "running", "--text", "Checking", "--gates", "widget:decide-a"],
        ]) {
          yield* p.refuses("task", ["status", p.pageDir, ...bad]);
        }
        assert.strictEqual((yield* readEvents(p.pageDir)).length, beforeRg);

        const startedRg = yield* p.taskStatus(cid, "running", [
          "--text",
          "Prototyping",
          "--gates",
          "widget:decide-a",
        ]);
        assert.strictEqual(startedRg["kind"], "task_status");
        assert.deepStrictEqual(
          (yield* readEvents(p.pageDir)).slice(beforeRg).map((e) => e.kind),
          ["task_status"],
        );
        assert.deepStrictEqual(
          (yield* p.state()).work_lists.questions.map((r) => r.id),
          ["widget:decide-b"],
        );
        yield* p.taskStatus(cid, "running", ["--text", "Running tests"]);
        assert.deepStrictEqual((yield* p.openTask(cid))["gates"], ["widget:decide-a"]);

        const beforeReplyRun = (yield* readEvents(p.pageDir)).length;
        const r2id = (yield* p.threadReply(
          yield* p.ref(c2.id),
          "--task",
          "Review process",
          "--running",
          "Parsing series",
          "--text",
          "Starting now.",
        )).id;
        assert.deepStrictEqual(
          (yield* readEvents(p.pageDir)).slice(beforeReplyRun).map((e) => e.kind),
          ["reply"],
        );
        yield* p.taskStatus(r2id, "on_hold", [
          "--text",
          "subagent auditing",
          "--gates",
          "widget:decide-b",
        ]);
        const finalSt = yield* p.state();
        assert.deepStrictEqual(finalSt.work_lists.questions, []);
        assert.deepStrictEqual(finalSt.tasks.find((t) => t.id === r2id)?.["gates"], [
          "widget:decide-b",
        ]);

        // Bare `--running` and bare `--on-hold` on `thread reply` omit detail in 1 event.
        const c3 = yield* p.comment("Try bare flags.");
        const bareReplyRun = yield* p.threadReply(
          yield* p.ref(c3.id),
          "--task",
          "Run bare",
          "--running",
          "--text",
          "On it.",
        );
        assert.deepStrictEqual(bareReplyRun["task"], {
          title: "Run bare",
          state: "running",
        });
        const c4 = yield* p.comment("Try bare hold.");
        const bareReplyHold = yield* p.threadReply(
          yield* p.ref(c4.id),
          "--task",
          "Hold bare",
          "--on-hold",
          "--text",
          "Holding.",
        );
        assert.deepStrictEqual(bareReplyHold["task"], {
          title: "Hold bare",
          state: "on_hold",
        });
      }),
  );
});

withTaskWorkspace("message questions, reactions, reopening, and word answers", (it) => {
  it.effect(
    "handles explicit --question routes, reactions/undo, resolve-ending, reopening single/multiple questions, and word answers to thread choices",
    () =>
      Effect.gen(function* () {
        for (const route of ["open", "proactive", "addressed"] as const) {
          const p = yield* makeTaskPage();
          yield* p.stamp();
          let threadId: string | null = null;
          let msg: WrittenEvent;
          if (route === "open") {
            msg = yield* p.threadCreate(
              "Release environment",
              "--question",
              "--text",
              "Which environment?",
            );
          } else {
            const root = yield* p.append({
              kind: "comment",
              author: route === "addressed" ? "user" : "agent",
              revision: 1,
              text: "Release notes",
            });
            threadId = root.id;
            const addr =
              route === "addressed"
                ? yield* p.ref(root.id)
                : ([p.pageDir, root.id] as const);
            msg = yield* p.threadReply(
              addr,
              "--question",
              "--text",
              "Which environment?",
            );
          }
          const qId = `message:${msg.id}`;
          assert.isUndefined(msg["html"]);
          const st = yield* p.state();
          const item = st.questions.find((q) => q.id === qId)!;
          assert.deepStrictEqual(item.source, { kind: "message", id: msg.id });
          assert.strictEqual(item.thread, threadId ?? msg.id);
          assert.strictEqual(item.prompt.text, "Which environment?");
          assert.isTrue(kinds(st.work_lists.questions).some(([, id]) => id === qId));

          const ans = yield* p.reply(threadId ?? msg.id, "Staging.");
          const endedItem = (yield* p.state({ all: true })).questions.find(
            (q) => q.id === qId,
          )!;
          assert.isTrue(endedItem.answered);
          assert.deepStrictEqual(endedItem.answer, {
            value: { text: "Staging." },
            says: "Staging.",
            event: {
              id: ans.id,
              kind: ans.kind,
              seq: ans.seq,
              ts: ans.ts,
              author: ans.author,
            },
          });
        }

        for (const answerKind of ["reply", "reaction"] as const) {
          const p = yield* makeTaskPage();
          yield* p.stamp();
          const q = yield* p.append({
            kind: "comment",
            author: "agent",
            revision: 1,
            text: "Which colour?",
            question: true,
          });
          yield* p.append({
            kind: "edit",
            author: "agent",
            agent: "Claude",
            session: "edit-sess",
            message: q.id,
            text: "Warm or cool?",
          });
          yield* p.append({
            kind: "reply",
            author: "agent",
            parent: q.id,
            text: "Still checking.",
            ephemeral: true,
          });
          const openIds = () =>
            p.served().pipe(
              Effect.map((s) =>
                Object.values(s.browser!.views)[0]!
                  .questions.filter((r) => isOpen(r) && r.next_actor === "user")
                  .map((r) => r.source.id),
              ),
            );
          assert.deepStrictEqual(yield* openIds(), [q.id]);
          const ans = yield* p.append({
            kind: "reply",
            author: "user",
            revision: 1,
            parent: q.id,
            ...(answerKind === "reply" ? { text: "Warm." } : { emoji: "👍" }),
          });
          const [endedQ] = Object.values((yield* p.served()).browser!.views)[0]!
            .questions;
          assert.isTrue(answered(endedQ!));
          assert.strictEqual(endedQ!.answer?.event?.id, ans.id);
          if (answerKind === "reaction") {
            yield* p.append({ kind: "undo", author: "user", undoes: ans.id });
            assert.deepStrictEqual(yield* openIds(), [q.id]);
          }
        }

        const p = yield* makeTaskPage();
        yield* p.asking();
        const [widgetItem] = (yield* p.state()).work_lists.questions;
        const c1 = yield* p.comment("Which colour?");
        const q1 = yield* p.threadReply(
          yield* p.ref(c1.id),
          "--text",
          "Warm or cool?",
          "--question",
        );
        const q1Id = `message:${q1.id}`;
        for (const id of [widgetItem!.id, q1Id]) {
          for (const args of [["done", "--text", "In chat"], ["later"]]) {
            yield* p.refuses(
              "task",
              ["status", p.pageDir, id, ...args],
              "unknown-task",
            );
          }
        }
        yield* p.written("thread", ["resolve", p.pageDir, q1.id]);
        yield* p.threadReply([p.pageDir, q1.id], "--text", "Warm it is.");
        const afterResolve = yield* p.state();
        assert.deepStrictEqual(kinds(afterResolve.work_lists.questions), [
          ["question", widgetItem!.id],
        ]);
        assert.isUndefined(afterResolve.questions.find((q) => q.id === q1Id));
        assert.strictEqual(afterResolve.omitted?.ended_questions, 1);
        const q1Rec = (yield* p.state({ all: true })).questions.find(
          (q) => q.id === q1Id,
        )!;
        assert.deepStrictEqual(
          [q1Rec.state, q1Rec.answer, q1Rec.next_actor],
          ["waiting", null, null],
        );
        assert.isFalse(
          Object.values((yield* p.served()).browser!.views)[0]!.work_lists.done.some(
            (r) => r.id === q1Id,
          ),
        );

        const rPage = yield* makeTaskPage();
        yield* rPage.stamp();
        const otherRoot = yield* rPage.comment("Other?");
        const elsewhere = yield* rPage.threadReply(
          yield* rPage.ref(otherRoot.id),
          "--question",
          "--text",
          "Which store?",
        );
        const root = yield* rPage.comment("Ready?");
        const firstQ = yield* rPage.threadReply(
          yield* rPage.ref(root.id),
          "--question",
          "--text",
          "Can you try the build?",
        );
        const secondQ = yield* rPage.threadReply(
          [rPage.pageDir, firstQ.id],
          "--question",
          "--text",
          "And the docs preview?",
        );
        const askedIds = [`message:${firstQ.id}`, `message:${secondQ.id}`];
        const userAskedBack = yield* rPage.reply(secondQ.id, "Where?");
        const deliv = yield* rPage.deliver([userAskedBack]);
        assert.deepStrictEqual(
          (deliv.events[0]!["settled"] as ReadonlyArray<{ id: string }>).map(
            (x) => x.id,
          ),
          askedIds,
        );
        const hKeys = (deliv.events[0]!["handling"] ?? []) as ReadonlyArray<string>;
        assert.isTrue(
          hKeys.some((k) => deliv.handling[k]?.includes("--question <id>")),
        );

        const backRef = yield* rPage.ref(userAskedBack.id);
        yield* rPage.refuses(
          "thread",
          [
            "reply",
            backRef,
            "--question",
            `message:${elsewhere.id}`,
            "--text",
            "Wrong thread",
          ],
          "unasked-question",
        );
        yield* rPage.refuses(
          "thread",
          [
            "reply",
            backRef,
            "--question",
            "--question",
            askedIds[0]!,
            "--text",
            "Both?",
          ],
          { includes: "not both" },
        );

        const reopened = yield* rPage.threadReply(
          backRef,
          "--question",
          askedIds[0]!,
          "--question",
          askedIds[1]!,
          "--text",
          "Both are under /previews.",
        );
        yield* rPage.refuses(
          "thread",
          [
            "reply",
            rPage.pageDir,
            reopened.id,
            "--question",
            `message:${reopened.id}`,
            "--text",
            "Still?",
          ],
          "unasked-question",
        );

        const stReopen = yield* rPage.state();
        for (const qid of askedIds) {
          const rec = stReopen.questions.find((q) => q.id === qid)!;
          assert.deepStrictEqual(
            [rec.state, rec.next_actor, rec.message],
            ["waiting", "user", reopened.id],
          );
        }
        assert.strictEqual(
          stReopen.questions.find((q) => q.id === askedIds[0])?.prompt.text,
          "Can you try the build?",
        );
        assert.strictEqual(
          stReopen.work_lists.questions.filter((r) => r.thread === root.id).length,
          1,
        );

        const reactAns = yield* rPage.append({
          kind: "reply",
          author: "user",
          revision: 1,
          parent: reopened.id,
          emoji: "🤔",
        });
        const afterReact = (yield* rPage.state({ all: true })).questions.find(
          (q) => q.id === askedIds[0],
        )!;
        assert.isTrue(afterReact.answered);
        assert.strictEqual(
          (afterReact.answer as { event: { id: string } }).event.id,
          reactAns.id,
        );

        const cPage = yield* makeTaskPage();
        yield* cPage.asking();
        const cc = yield* cPage.comment("Which store?");
        const ccRef = yield* cPage.ref(cc.id);
        yield* Thread.use((t) =>
          t.postAnswer(ccRef, {
            question: true,
            text:
              'Which store should own sessions?\n\n<lf-options id="store">' +
              '<lf-option id="store-account" label="Account store"><strong>Account store</strong></lf-option>' +
              '<lf-option id="store-own" label="Their own store"><strong>Their own store</strong></lf-option></lf-options>',
          }),
        ).pipe(cPage.inEnv());
        const said = yield* cPage.reply(cc.id, "Account.");
        const delivered = yield* cPage.deliver([said]);
        const delivWords = delivered.events[0]!;
        const [waitingChoice] = delivWords["waiting"] as ReadonlyArray<{
          id: string;
          text: string;
        }>;
        assert.strictEqual(waitingChoice!.id, "widget:store");
        assert.isTrue(
          waitingChoice!.text.startsWith("Which store should own sessions?"),
        );
        assert.deepStrictEqual(
          delivered.questions?.find(({ id }) => id === "widget:store"),
          waitingChoice,
        );

        yield* cPage.threadReply(
          yield* cPage.ref(said.id),
          "--done",
          "--text",
          "Sessions stay in account store.",
        );
        assert.isTrue(
          (yield* cPage.state()).work_lists.questions.some(
            (r) => r.id === "widget:store",
          ),
        );
        yield* cPage.written("thread", ["resolve", cPage.pageDir, "store"]);
        const afterStoreResolve = yield* cPage.state();
        assert.isFalse(
          afterStoreResolve.work_lists.questions.some((r) => r.id === "widget:store"),
        );
        assert.isUndefined(
          afterStoreResolve.questions.find((q) => q.id === "widget:store"),
        );
        const storeRec = (yield* cPage.state({ all: true })).questions.find(
          (q) => q.id === "widget:store",
        )!;
        assert.deepStrictEqual(
          [storeRec.state, storeRec.next_actor, storeRec.answer],
          ["waiting", null, null],
        );
        const laterWords = yield* cPage.reply(cc.id, "Thanks.");
        assert.isUndefined((yield* cPage.deliver([laterWords])).events[0]!["waiting"]);

        const qGuard = yield* makeTaskPage();
        yield* qGuard.stamp();
        const qRoot = yield* qGuard.threadCreate("Agent thread", "--text", "Status");
        const beforeGuard = (yield* readEvents(qGuard.pageDir)).length;
        for (const extra of [
          { author: "user" },
          { ephemeral: true },
          { task: { title: "Work" } },
          { failure: "failed", responds: qRoot.id },
        ]) {
          const res = yield* Effect.result(
            qGuard.append({
              kind: "reply",
              author: "agent",
              parent: qRoot.id,
              text: "Question?",
              question: true,
              ...extra,
            }),
          );
          assert.isTrue(Result.isFailure(res), JSON.stringify(extra));
        }
        assert.strictEqual((yield* readEvents(qGuard.pageDir)).length, beforeGuard);
      }),
  );
});
