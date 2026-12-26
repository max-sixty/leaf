/**
 * Contract tests for workflows, update tasks, thread attention (`leading`),
 * terminal failure handback, quiet `--no-reply` settlement, Stop-hook gating,
 * and `pageWork` fold caching (`server/records/tasks-workflows.ts`,
 * `server/records/activity.ts`, `server/agents/thread.ts`,
 * `server/agents/delivery.ts`, `server/agents/hooks.ts`,
 * `server/serving/event-endpoint.ts`, `server/serving/page-source.ts`).
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it, test, vi } from "@effect/vitest";
import {
  Config,
  ConfigProvider,
  DateTime,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Result,
} from "effect";
import type {
  ServedBrowser,
  ServedThread,
  ServedView,
  ServedWorkflow,
} from "../../browser/types/contract";
import { Claims } from "../agents/claims";
import { Delivery } from "../agents/delivery";
import { Harnesses } from "../agents/harnesses/index";
import { Hooks } from "../agents/hooks";
import { LiveAgentsLayer } from "../agents/live-layer";
import { startEvent } from "../agents/page-ops";
import { type PagePresence, Presence } from "../agents/presence";
import { ServerControl } from "../agents/server-control";
import { Sessions } from "../agents/sessions";
import { Thread } from "../agents/thread";
import { cmdWait } from "../agents/watch";
import { runMainCli } from "../commands/cli-test-helpers";
import { type WholePageState, cmdPageState } from "../commands/page-state";
import { LiveLayer } from "../live-layer";
import { FileLock } from "../platform/file-lock";
import { Leases, SERVER_LOCK } from "../platform/leases";
import { localNowIso } from "../platform/refusals";
import { acceptEvent } from "../serving/event-endpoint";
import { makeLivePageSource } from "../serving/page-source";
import { ServingRuntime } from "../serving/runtime";
import { buildBrowserState } from "../serving/served-page";
import { PageServices } from "../serving/service-record";
import { WakeNotifier } from "../serving/services";
import { parseSourceDocument } from "../source/html";
import { LAYER_FILE } from "../source/layer";
import { createSourceReading } from "../source/reading";
import { RevisionCache, latestRevision } from "../source/revisions";
import { EVENTS_FILE, KERNEL_PROTOCOL, canonicalPath } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { activateSource } from "./activation";
import {
  type ServedAnswer,
  type WorkState,
  canonicalActivity,
  claimantTurn,
  parseMoment,
  servedWorkflows,
  workState,
} from "./activity";
import { AdmissionReadings, admitEvent, createMemoryPageView } from "./admission";
import { type EventRecord, readEvents, toEventRecord, unacknowledged } from "./events";
import { history as logHistory } from "./facts";
import { collection, leading, on } from "./standing";
import {
  type AnswerAddress,
  type UpdateTaskRecord,
  answerRef,
  attentionReading,
  pageWork,
} from "./tasks-workflows";
import { UNCLAIMED, loadComposedRegistry } from "./test-helpers";
import { buildThreads, threadNames } from "./threads";
import { withPageTransaction } from "./transaction";

type Command = Readonly<Record<string, unknown>>;

const NOW = "2026-10-30T12:00:00+00:00";

const defaultLayer = await loadComposedRegistry([]);
const playgroundLayer = await loadComposedRegistry(["playground"]);

const PAGE_GROUP = '<lf-options id="plan-choice" settled>';
const BASE_PAGE =
  '<!doctype html><html lang="en"><head><title>t</title></head><body><main><section id="plan"><h2>Plan</h2>' +
  `<lf-group id="plan-choice-decision" label="Which plan?">${PAGE_GROUP}` +
  '<lf-option id="flag-first" label="Flag first"><strong>Flag first</strong> Ship dark.</lf-option>' +
  '<lf-option id="backfill-first" label="Backfill first"><strong>Backfill first</strong> Verify, then flip.</lf-option>' +
  "</lf-options></lf-group></section></main></body></html>";

const REGION =
  'Which region?\n\n<lf-options id="thread-region">' +
  '<lf-option id="thread-east" label="East"><strong>East</strong></lf-option></lf-options>';

const NoopServerControlLayer = Layer.succeed(
  ServerControl,
  ServerControl.of({
    revive: () => Effect.undefined,
    moveServer: () => Effect.void,
  }),
);

const NoopWakeNotifierLayer = Layer.succeed(
  WakeNotifier,
  WakeNotifier.of({
    wakePage: () => Effect.void,
    wakeInterrupted: () => Effect.void,
    wakeRetryAt: () => Effect.succeed(null),
    titleUntitledThreads: () => Effect.succeed(false),
    nameAdmittedThread: () => Effect.void,
  }),
);

const claudeEnv = (sessionId: string): Record<string, string | undefined> => ({
  CLAUDE_CODE_SESSION_ID: sessionId,
  CLAUDE_PID: String(process.pid),
  LEAF_SESSION_ID: undefined,
  CODEX_THREAD_ID: undefined,
  PI_SESSION_ID: undefined,
  LEAF_PI_PID: undefined,
  ANTIGRAVITY_CONVERSATION_ID: undefined,
});

const piEnv = (sessionId: string): Record<string, string | undefined> => ({
  PI_SESSION_ID: sessionId,
  LEAF_PI_PID: String(process.pid),
});

const envConfigLayer = (env: Record<string, string | undefined>) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const stateHome = yield* Config.option(Config.String("XDG_STATE_HOME"));
      const configHome = yield* Config.option(Config.String("XDG_CONFIG_HOME"));
      return ConfigProvider.layer(
        ConfigProvider.fromEnvRecord({
          ...(Option.isSome(stateHome) ? { XDG_STATE_HOME: stateHome.value } : {}),
          ...(Option.isSome(configHome) ? { XDG_CONFIG_HOME: configHome.value } : {}),
          ...env,
        }),
      );
    }),
  ).pipe(Layer.orDie);

const makeAgentsLayer = (env: Record<string, string | undefined> = {}) =>
  LiveAgentsLayer.pipe(
    Layer.provideMerge(envConfigLayer(env)),
    Layer.provideMerge(BunServices.layer),
  );

const makeHooksLayer = (env: Record<string, string | undefined>) =>
  NoopServerControlLayer.pipe(
    Layer.provideMerge(LiveLayer),
    Layer.provideMerge(envConfigLayer(env)),
    Layer.provideMerge(BunServices.layer),
  );

const makeServingLayer = () =>
  Layer.mergeAll(ServingRuntime.layer, NoopWakeNotifierLayer).pipe(
    Layer.provideMerge(LiveAgentsLayer),
    Layer.provideMerge(BunServices.layer),
  );

const makePageDir = Effect.fnUntraced(function* (
  html: string = BASE_PAGE,
  packages: ReadonlyArray<string> = ["default"],
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-wf-" });
  const pageDir = yield* canonicalPath(pathService.join(root, "page"));
  yield* fs.makeDirectory(pageDir, { recursive: true });
  yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
  yield* fs.writeFileString(
    pathService.join(pageDir, LAYER_FILE),
    `${JSON.stringify({ format: `leaf-layer/${KERNEL_PROTOCOL}`, packages })}\n`,
  );
  yield* fs.writeFileString(pathService.join(pageDir, "index.html"), html);
  const activated = yield* activateSource(pageDir);
  assert.isNull(activated.error);
  assert.strictEqual(activated.revision, 1);
  return pageDir;
});

const appendEvent = (pageDir: string, event: Command) =>
  withPageTransaction(pageDir, {}, (tx) =>
    tx.appendAdmitted(event).pipe(Effect.map(({ record }) => record)),
  );

const comment = (pageDir: string, text: string, extra: Command = {}) =>
  appendEvent(pageDir, {
    kind: "comment",
    author: "user",
    revision: 1,
    text,
    ...extra,
  });

const sayInThread = (
  pageDir: string,
  parent: string,
  text: string,
  extra: Command = {},
) => appendEvent(pageDir, { kind: "reply", author: "user", parent, text, ...extra });

const thumbsUp = (pageDir: string, parent: string) =>
  appendEvent(pageDir, { kind: "reply", author: "user", parent, emoji: "👍" });

const act = (
  pageDir: string,
  widget: string,
  verb: string,
  detail: Command,
  extra: Command = {},
) =>
  appendEvent(pageDir, {
    kind: "action",
    author: "user",
    revision: 1,
    widget,
    verb,
    detail,
    ...extra,
  });

const stamp = (pageDir: string) =>
  appendEvent(pageDir, {
    kind: "version",
    author: "agent",
    version: 1,
    revision: 1,
    text: "stamped",
  });

const claimForCurrentHarness = Effect.fnUntraced(function* (pageDir: string) {
  const harnesses = yield* Harnesses;
  const claims = yield* Claims;
  const harness = yield* harnesses.fromEnv;
  assert.isNotNull(harness);
  const prepared = yield* claims.prepare(harness!, pageDir, pageDir);
  return yield* claims.publish(pageDir, prepared);
});

const startItem = Effect.fnUntraced(function* (
  pageDir: string,
  item: string,
  text: string,
  override?: {
    readonly agent?: string;
    readonly session?: string;
    readonly ts?: string;
  },
) {
  const harnesses = yield* Harnesses;
  const sessions = yield* Sessions;
  const identity =
    override?.session !== undefined
      ? { agent: override.agent ?? "Agent", session: override.session }
      : yield* harnesses.messageIdentity;
  const turn = yield* sessions.actingTurn(identity?.session);
  const ev = startEvent(item, text, identity, turn);
  return yield* withPageTransaction(
    pageDir,
    override?.ts !== undefined ? { now: Effect.succeed(override.ts) } : {},
    (tx) => tx.appendAdmitted(ev).pipe(Effect.map(({ record }) => record)),
  );
});

const readServedState = Effect.fnUntraced(function* (pageDir: string, nowIso?: string) {
  const canonical = yield* canonicalPath(pageDir);
  const events = yield* readEvents(canonical);
  const presence = yield* Presence;
  const present = yield* presence.presence(canonical, events);
  const now = nowIso ?? (yield* localNowIso);
  const activeRev = latestRevision(events);
  const cache = yield* RevisionCache;
  const loaded =
    activeRev !== null ? yield* cache.load(canonical, activeRev, events) : null;
  const work: WorkState = workState(
    canonical,
    events,
    loaded?.reading ?? null,
    activeRev,
    present,
    now,
  );
  const browser: ServedBrowser | null =
    loaded !== null && activeRev !== null
      ? buildBrowserState(
          new Map([
            [
              activeRev,
              { reading: loaded.reading, artifact: { resources: new Map() } },
            ],
          ]),
          events,
          activeRev,
          new Set([activeRev]),
          work,
        )
      : null;
  return { work, browser };
});

const onlyView = (browser: ServedBrowser | null): ServedView => {
  assert.isNotNull(browser);
  const views = Object.values(browser!.views);
  assert.strictEqual(views.length, 1);
  return views[0]!;
};

const servedThreads = (browser: ServedBrowser | null): ReadonlyArray<ServedThread> =>
  onlyView(browser).thread.threads;

const servedUpdates = (browser: ServedBrowser | null) =>
  onlyView(browser).tasks.filter((item) => item.source.kind === "update");

const servedThreadQuestions = (browser: ServedBrowser | null) =>
  collection(onlyView(browser).questions.filter((item) => item.thread !== null));

const pageState = (pageDir: string, includeFinished = false) =>
  cmdPageState(
    pageDir,
    undefined,
    includeFinished ? { includeFinished: true } : undefined,
  ).pipe(Effect.map((s) => s as WholePageState));

const owedFromState = (
  state: WholePageState,
): ReadonlyArray<{
  readonly input: string;
  readonly task: string;
  readonly answer: AnswerAddress;
}> => {
  const records = new Map(state.tasks.map((t) => [String(t["id"]), t]));
  const byInput = new Map(state.workflows.map((wf) => [String(wf["input"]), wf]));
  return state.activity.answers.map((entry) => {
    const task = String(entry["id"]);
    const source = records.get(task)?.["source"] as
      | { readonly id?: string }
      | undefined;
    assert.isString(source?.id, `owed answer ${task} missing task source id`);
    const wf = byInput.get(source!.id!);
    assert.isDefined(wf, `owed answer ${task} (${source!.id}) missing workflow`);
    return {
      input: String(wf!["input"]),
      task,
      answer: entry["answer"] as unknown as AnswerAddress,
    };
  });
};

const owedOn = (pageDir: string) => pageState(pageDir).pipe(Effect.map(owedFromState));

const replyTarget = (answer: AnswerAddress) => {
  assert.strictEqual(answer.kind, "reply");
  return answer as Extract<AnswerAddress, { readonly kind: "reply" }>;
};

const questionsOnUser = (state: WholePageState): ReadonlyArray<string> => {
  const byId = new Map(state.questions.map((q) => [String(q["id"]), q]));
  const out: Array<string> = [];
  for (const row of state.work_lists.questions) {
    if (row.kind !== "question") continue;
    const source = byId.get(row.id)?.["source"] as
      | { readonly kind?: string; readonly id?: string }
      | undefined;
    if (source?.kind === "widget" && typeof source.id === "string") out.push(source.id);
  }
  return out;
};

const freezeEvents = Effect.fnUntraced(function* (
  pageDir: string,
  events: ReadonlyArray<EventRecord>,
) {
  const delivery = yield* Delivery;
  const batch = yield* withPageTransaction(pageDir, {}, (tx) => {
    const byId = new Map(tx.events.map((e) => [e.id, e]));
    return delivery.batchData(
      pageDir,
      tx,
      events.map((e) => byId.get(e.id)!),
    );
  });
  return yield* delivery.recordDelivery([batch]);
});

const offerChoice = (pageDir: string) =>
  comment(
    pageDir,
    'File the issue?\n\n<lf-options id="file-issue">' +
      '<lf-option id="file" label="File it"><strong>File it</strong></lf-option>' +
      '<lf-option id="skip" label="Leave it"><strong>Leave it</strong></lf-option></lf-options>',
    { author: "agent" },
  );

const chooseOption = (pageDir: string, option: string) =>
  act(pageDir, "file-issue", "choose", { value: [option] }, { answered: true });

const stopHook = Effect.fnUntraced(function* (sessionId: string) {
  const hooks = yield* Hooks;
  const lines: Array<string> = [];
  yield* hooks.cmdHook(
    "pi",
    { hook_event_name: "Stop", session_id: sessionId },
    {
      emit: (line) =>
        Effect.sync(() => {
          lines.push(line);
        }),
    },
  );
  return lines;
});

const ev = (record: Command, seq: number): EventRecord =>
  toEventRecord({ ts: NOW, attention: true, ...record }, seq);

const assertRefusedCode = (err: { readonly _tag: string }, code: string): void => {
  if (err._tag === "RefusedError" && "findings" in err) {
    assert.strictEqual(
      (err.findings as ReadonlyArray<{ readonly code: string }> | undefined)?.[0]?.code,
      code,
    );
    return;
  }
  assert.fail(`Expected RefusedError(${code}), got ${err._tag}`);
};

const assertEventRefusedCode = (err: { readonly _tag: string }, code: string): void => {
  if (err._tag === "EventRefusedError" && "finding" in err) {
    assert.strictEqual((err.finding as { readonly code: string }).code, code);
    return;
  }
  assert.fail(`Expected EventRefusedError(${code}), got ${err._tag}`);
};

describe("records/workflows — pure folds & ordering", () => {
  test("consecutive user inputs share one task, older answers leave newer, and post-batch inputs don't revive old ones", () => {
    const reading = createSourceReading(parseSourceDocument(BASE_PAGE), defaultLayer);
    const fold = (raw: ReadonlyArray<Command>) =>
      workState(
        "page",
        raw.map((item, idx) => ev(item, idx + 1)),
        reading,
        1,
        UNCLAIMED,
        NOW,
      );

    const first: Command = {
      kind: "comment",
      id: "first",
      author: "user",
      revision: 1,
      text: "A",
    };
    const second: Command = {
      kind: "reply",
      id: "second",
      author: "user",
      revision: 1,
      parent: "first",
      text: "B",
    };

    // 1. Consecutive user inputs share one task on the newest input.
    const twoInputs = fold([first, second]);
    assert.deepStrictEqual(
      twoInputs.workflows.map((w) => [w.input, w.task]),
      [
        ["second", "second"],
        ["first", "second"],
      ],
    );
    assert.deepStrictEqual(
      twoInputs.answers.map((a: ServedAnswer) => [a.input, a.answer]),
      [["second", { kind: "reply", parent: "second", responds: "second" }]],
    );
    const answerBoth: Command = {
      kind: "reply",
      id: "batch-answer",
      author: "agent",
      revision: 1,
      parent: "second",
      responds: "second",
      text: "Answered together",
    };
    assert.deepStrictEqual(fold([first, second, answerBoth]).workflows, []);

    // 2. Answering an older input leaves the newer input's task.
    const olderOnly = fold([
      first,
      second,
      {
        kind: "reply",
        id: "older-answer",
        author: "agent",
        revision: 1,
        parent: "first",
        responds: "first",
        text: "A only",
      },
    ]);
    assert.deepStrictEqual(
      olderOnly.workflows.map((w) => [w.input, w.task]),
      [["second", "second"]],
    );
    assert.deepStrictEqual(
      olderOnly.answers.map((a) => [
        a.input,
        a.answer.kind === "reply" ? a.answer.responds : null,
      ]),
      [["second", "second"]],
    );

    // 3. Input after a settled batch does not revive older inputs.
    const afterSettled = fold([
      first,
      second,
      answerBoth,
      {
        kind: "reply",
        id: "third",
        author: "user",
        revision: 1,
        parent: "batch-answer",
        text: "C",
      },
    ]);
    assert.deepStrictEqual(
      afterSettled.workflows.map((w) => [w.input, w.task]),
      [["third", "third"]],
    );

    // 4. Unrelated agent update does not clear an open question.
    const questionEvents = [
      ev(
        { kind: "comment", id: "ask-root", author: "user", revision: 1, text: "Start" },
        1,
      ),
      ev(
        {
          kind: "reply",
          id: "ask-question",
          author: "agent",
          parent: "ask-root",
          responds: "ask-root",
          text: "Which option?",
          question: true,
          revision: 1,
        },
        2,
      ),
      ev(
        {
          kind: "reply",
          id: "ask-update",
          author: "agent",
          parent: "ask-question",
          text: "The checks finished.",
          revision: 1,
        },
        3,
      ),
    ];
    const qWork = workState("page", questionEvents, reading, 1, UNCLAIMED, NOW);
    const qBrowser = buildBrowserState(
      new Map([[1, { reading, artifact: { resources: new Map() } }]]),
      questionEvents,
      1,
      new Set([1]),
      qWork,
    );
    const [owedQ] = servedThreadQuestions(qBrowser).user;
    assert.strictEqual(owedQ!.message, "ask-question");
    assert.strictEqual(servedThreads(qBrowser)[0]!.leading, owedQ!.id);
  });

  test("settings the user has not sent ask nothing of the agent", () => {
    const doc = parseSourceDocument(
      '<!doctype html><html lang="en"><head><title>Tone</title></head><body><main>' +
        '<lf-group id="ask" label="Which tone?"><h2 id="ask-h">Which tone?</h2>' +
        '<lf-playground id="tone-playground" controls="top"><form><fieldset id="tone"><legend>Tone</legend>' +
        '<label id="tone-calm"><input type="radio" name="tone" value="calm" checked /> Calm</label>' +
        '<label id="tone-urgent"><input type="radio" name="tone" value="urgent" /> Urgent</label>' +
        "</fieldset><button>Use these settings</button></form><p>Deployed.</p>" +
        "<output name='summary'>Build it.</output></lf-playground></lf-group></main></body></html>",
    );
    const view = createMemoryPageView({ document: doc, registry: playgroundLayer });
    const log: Array<EventRecord> = [];
    const admit = (event: Command): EventRecord => {
      const res = admitEvent(
        view,
        log,
        { id: `e${log.length + 1}`, ts: NOW, ...event },
        { now: NOW },
      );
      if (Result.isFailure(res)) throw new Error(`Refused: ${res.failure.message}`);
      log.push(res.success);
      return res.success;
    };

    const base = {
      kind: "action",
      author: "user",
      revision: 1,
      widget: "tone-playground",
    };
    const tune = {
      ...base,
      verb: "tune",
      detail: { values: { tone: "urgent" } },
      answered: false,
    };
    assert.isFalse(admit(tune).attention);

    const chosen = admit({
      ...base,
      verb: "choose",
      detail: {
        values: { tone: "urgent" },
        changed: ["tone"],
        says: { summary: "Build it." },
      },
      answered: true,
    });
    assert.isTrue(chosen.attention);

    admit({
      kind: "start",
      author: "agent",
      agent: "Agent",
      session: "s",
      item: chosen.id,
      text: "Building",
    });
    const working = attentionReading(
      new AdmissionReadings(view, log, playgroundLayer).work,
    );
    assert.deepStrictEqual(working.work, [{ id: chosen.id, inputs: [chosen.id] }]);

    // Tuning after submission leaves the playground answered and attention unchanged.
    assert.isFalse(
      admit({ ...tune, detail: { values: { tone: "calm" } }, answered: true })
        .attention,
    );
    assert.deepStrictEqual(
      attentionReading(new AdmissionReadings(view, log, playgroundLayer).work),
      working,
    );
  });

  test("thread attention names the record the thread waits on, and servedWorkflows lists strongest first", () => {
    const boardExample = (defaultLayer["lf-board"] as { readonly example: string })
      .example;
    const reading = createSourceReading(parseSourceDocument(BASE_PAGE), defaultLayer);
    const heldPresence: PagePresence = {
      ...UNCLAIMED,
      session_alive: true,
      listening: true,
      claim_session: "s1",
      turn: "t1",
      turn_opened: NOW,
      session_began: NOW,
      claimed_at: NOW,
    };
    const now = parseMoment(NOW)!;
    const standUpdate = (raw: ReadonlyArray<Command>) => {
      const events = raw.map((r, i) => ev(r, i + 1));
      const work = pageWork(events, reading, 1);
      const actReading = canonicalActivity(
        "page",
        heldPresence,
        work,
        now,
        claimantTurn(heldPresence, events, now),
        new Map(),
      );
      return actReading.records.find((r) => r.source.kind === "update")!;
    };

    const older: Command = {
      kind: "comment",
      id: "older",
      author: "user",
      revision: 1,
      text: "A",
    };
    const newer: Command = {
      kind: "reply",
      id: "newer",
      author: "user",
      revision: 1,
      parent: "older",
      text: "B",
    };

    // Case 1: older running (taken_in=true) + newer waiting -> older running wins.
    const runningOlder = standUpdate([
      older,
      {
        kind: "start",
        id: "st1",
        author: "agent",
        agent: "A",
        session: "s1",
        turn: "t1",
        item: "older",
        text: "Working",
      },
      newer,
    ]);
    assert.deepStrictEqual(
      [
        runningOlder.workflow,
        runningOlder.state,
        runningOlder.reason,
        runningOlder.taken_in,
      ],
      ["older", "running", null, true],
    );

    // Case 2: older waiting (taken_in=true via pickup) + newer waiting -> older taken_in wins.
    const pickedOlder = standUpdate([
      older,
      {
        kind: "pickup",
        id: "pk1",
        author: "page",
        events: ["older"],
        phase: "opened",
        session: "s1",
        turn: "t1",
      },
      newer,
    ]);
    assert.deepStrictEqual(
      [
        pickedOlder.workflow,
        pickedOlder.state,
        pickedOlder.reason,
        pickedOlder.taken_in,
      ],
      ["older", "waiting", null, true],
    );

    // Case 3: newer waiting + unrelated thread card-move running (task=null) -> newer waiting stays untouched.
    const view = createMemoryPageView({
      document: parseSourceDocument(BASE_PAGE),
      registry: defaultLayer,
    });
    const cardLog: Array<EventRecord> = [];
    for (const cmd of [
      {
        kind: "comment",
        id: "root",
        author: "agent",
        revision: 1,
        text: `Board:\n\n${boardExample}`,
      },
      {
        kind: "reply",
        id: "newer",
        author: "user",
        revision: 1,
        parent: "root",
        text: "Please review",
      },
      {
        kind: "action",
        id: "card-move",
        author: "user",
        revision: 1,
        widget: "feeder-board",
        verb: "move",
        detail: { unit: "card-baffle", value: "col-doing", rank: "0i" },
      },
      {
        kind: "start",
        id: "st-card",
        author: "agent",
        agent: "A",
        session: "s1",
        turn: "t1",
        item: "card-move",
        text: "Moving",
      },
    ]) {
      const admitted = admitEvent(view, cardLog, { ts: NOW, ...cmd }, { now: NOW });
      assert.isTrue(Result.isSuccess(admitted));
      if (Result.isSuccess(admitted)) cardLog.push(admitted.success);
    }
    const cardAct = canonicalActivity(
      "page",
      heldPresence,
      pageWork(cardLog, reading, 1),
      now,
      claimantTurn(heldPresence, cardLog, now),
      new Map(),
    );
    const cardUpdate = cardAct.records.find((r) => r.id === "newer")!;
    assert.deepStrictEqual(
      [cardUpdate.workflow, cardUpdate.state, cardUpdate.reason, cardUpdate.taken_in],
      ["newer", "waiting", null, false],
    );

    // Own task keeps thread on agent; update task speaks ahead of it.
    const ownTask = {
      id: "t1",
      source: {
        kind: "task",
        id: "t1",
        subject: { kind: "thread" as const, id: "root" },
      },
      thread: "root",
      message: null,
      prompt: { text: "Do", target: "root" },
      answer: null,
      end: null,
      ...on("agent"),
    };
    assert.strictEqual(leading([ownTask]), ownTask);
    assert.strictEqual(leading([ownTask, cardUpdate]), cardUpdate);

    // servedWorkflows ordering comparator across all 5 cases.
    const mkWorkflow = (
      id: string,
      seq: number,
      state: ServedWorkflow["state"],
      reason: ServedWorkflow["reason"] = null,
      opts?: { readonly taken_in?: boolean; readonly task?: string | null },
    ): ServedWorkflow => ({
      id,
      input: id,
      subject: { kind: "thread", id: "root" },
      message: id,
      seq,
      revision: 1,
      coordinate: ["thread", "root"],
      task: opts?.task ?? null,
      detail: null,
      detail_seq: null,
      ts: NOW,
      delivery_seq: null,
      delivery_session: null,
      delivery_turn: null,
      handed_seq: null,
      agent: null,
      session: null,
      failure: null,
      started_by: [],
      state,
      reason,
      taken_in: opts?.taken_in ?? true,
      thread: null,
    });
    const handedBackRecord: UpdateTaskRecord = {
      id: "back",
      source: { kind: "update", id: "back", subject: { kind: "thread", id: "root" } },
      thread: "root",
      message: "back",
      prompt: { text: null, target: "root" },
      answer: null,
      end: null,
      ...on("user"),
      taken_in: true,
      workflow: "back",
    };
    const orderingCases: ReadonlyArray<
      readonly [ReadonlyArray<ServedWorkflow>, ReadonlyArray<string>]
    > = [
      [
        [mkWorkflow("stale", 1, "stalled", "quiet"), mkWorkflow("work", 2, "running")],
        ["work", "stale"],
      ],
      [
        [mkWorkflow("older", 1, "running"), mkWorkflow("newer", 2, "running")],
        ["newer", "older"],
      ],
      [
        [mkWorkflow("fresh", 1, "running"), mkWorkflow("stale", 2, "stalled", "quiet")],
        ["fresh", "stale"],
      ],
      [
        [
          mkWorkflow("work", 1, "running"),
          mkWorkflow("back", 2, "waiting", "handed_back", { task: "back" }),
        ],
        ["back", "work"],
      ],
      [
        [
          mkWorkflow("opened", 1, "waiting"),
          mkWorkflow("sent", 2, "waiting", null, { taken_in: false }),
        ],
        ["opened", "sent"],
      ],
    ];
    const records = collection([handedBackRecord]);
    for (const [wfs, expected] of orderingCases) {
      assert.deepStrictEqual(
        servedWorkflows(wfs, () => "root", records).map((item) => item.id),
        expected,
      );
    }
  });
});

describe("records/workflows — failure recovery, resolve/reopen, thread widgets, and delivery", () => {
  it.live(
    "terminal harness failure hands back to user, survives pre-resolve, and clears on resend or post-resolve",
    () =>
      Effect.gen(function* () {
        const threadSvc = yield* Thread;

        const pageDir = yield* makePageDir();
        yield* stamp(pageDir);
        const source = yield* comment(pageDir, "A", { id: "failed-input" });
        const failure = yield* threadSvc.failAnswer(
          pageDir,
          source.id,
          "turn_failed",
          "The agent's turn ended without an answer. Send it again to retry.",
          { attempt: "the-failed-attempt" },
        );
        assert.isNotNull(failure);
        const state = yield* readServedState(pageDir);
        const [wf] = state.work.workflows;
        assert.deepStrictEqual(
          [wf!.input, wf!.task, wf!.state, wf!.reason, wf!.ts],
          [source.id, source.id, "waiting", "handed_back", failure!.ts],
        );
        const [record] = servedUpdates(state.browser);
        assert.deepStrictEqual(
          [record!.id, record!.next_actor, record!.state, record!.reason],
          [source.id, "user", "waiting", "handed_back"],
        );
        assert.deepStrictEqual(state.work.answers, []);
        assert.deepStrictEqual(
          new Set(Object.values(state.work.activity.counts)),
          new Set([0]),
        );
        assert.strictEqual(servedThreads(state.browser)[0]?.leading, record!.id);

        // User resend clears terminal failure recovery.
        const resent = yield* sayInThread(pageDir, failure!.id, "Please try again.", {
          id: "failed-resent",
          revision: 1,
        });
        const afterResend = yield* readServedState(pageDir);
        assert.deepStrictEqual(
          afterResend.work.workflows.map((w) => [w.input, w.task]),
          [[resent.id, resent.id]],
        );
        const [resendRecord] = servedUpdates(afterResend.browser);
        assert.strictEqual(servedThreads(afterResend.browser)[0]!.leading, resent.id);
        assert.strictEqual(resendRecord!.id, resent.id);
        assert.deepStrictEqual(
          [resendRecord!.next_actor, resendRecord!.workflow],
          ["agent", resent.id],
        );

        // Resolved-first keeps handed_back; resolved-after retires it.
        for (const resolvedFirst of [true, false]) {
          const dir = yield* makePageDir();
          yield* stamp(dir);
          const msg = yield* comment(dir, "A");
          const resolve: Command = { kind: "resolve", author: "user", thread: msg.id };
          if (resolvedFirst) yield* appendEvent(dir, resolve);
          yield* threadSvc.failAnswer(
            dir,
            msg.id,
            "turn_failed",
            "The agent's turn ended without an answer. Send it again to retry.",
            { attempt: `failed-attempt-${resolvedFirst}` },
          );
          if (!resolvedFirst) yield* appendEvent(dir, resolve);

          const st = yield* readServedState(dir);
          assert.isNotNull(servedThreads(st.browser)[0]!.resolved);
          assert.deepStrictEqual(st.work.answers, []);
          assert.deepStrictEqual(
            servedUpdates(st.browser).map((r) => [r.id, r.next_actor, r.reason]),
            resolvedFirst ? [[msg.id, "user", "handed_back"]] : [],
          );
        }
      }).pipe(Effect.scoped, Effect.provide(makeAgentsLayer())),
  );

  it.live("a request outlives the user's resolve and not the agent's", () =>
    Effect.gen(function* () {
      const threadSvc = yield* Thread;
      const pageDir = yield* makePageDir();
      yield* stamp(pageDir);
      const asked = yield* comment(pageDir, "Say so in CLAUDE.md.");
      const userResolve = () =>
        appendEvent(pageDir, { kind: "resolve", author: "user", thread: asked.id });

      const reading = pageState(pageDir, true).pipe(
        Effect.map((state) => ({
          resolved: state.threads[0]!.resolved,
          owed: owedFromState(state).map((item) => [item.input, item.task]),
          tasks: state.work_lists.tasks.map((row) => row.id),
        })),
      );

      const stands = [[asked.id, asked.id]];
      assert.deepStrictEqual(yield* reading, {
        resolved: null,
        owed: stands,
        tasks: [asked.id],
      });

      yield* userResolve();
      assert.deepStrictEqual(yield* reading, {
        resolved: "user",
        owed: stands,
        tasks: [asked.id],
      });
      const afterUserResolve = yield* readServedState(pageDir);
      const [browserUpdate] = servedUpdates(afterUserResolve.browser);
      assert.deepStrictEqual(
        [
          servedThreads(afterUserResolve.browser)[0]!.leading,
          browserUpdate!.thread,
          browserUpdate!.next_actor,
        ],
        [null, asked.id, "agent"],
      );

      yield* threadSvc.cmdResolve(pageDir, asked.id);
      assert.deepStrictEqual(yield* reading, {
        resolved: "agent",
        owed: [],
        tasks: [],
      });

      yield* userResolve();
      assert.deepStrictEqual(yield* reading, { resolved: "user", owed: [], tasks: [] });

      yield* appendEvent(pageDir, { kind: "reopen", author: "user", thread: asked.id });
      assert.deepStrictEqual(yield* reading, {
        resolved: null,
        owed: stands,
        tasks: [asked.id],
      });

      yield* userResolve();
      yield* threadSvc.postReply(
        pageDir,
        { parent: asked.id, responds: asked.id },
        { text: "It says so now." },
      );
      assert.deepStrictEqual(yield* reading, { resolved: "user", owed: [], tasks: [] });
    }).pipe(Effect.scoped, Effect.provide(makeAgentsLayer())),
  );

  it.live(
    "thread widget workflow contributes to thread attention, outlives user resolve, and honors reopen rules",
    () =>
      Effect.gen(function* () {
        const threadSvc = yield* Thread;

        // 1. Thread widget workflow lifecycle (start -> running -> failure handback -> resolve retires).
        const pageDir = yield* makePageDir();
        yield* claimForCurrentHarness(pageDir);
        const asked = yield* comment(pageDir, REGION, {
          id: "widget-thread",
          author: "agent",
        });
        yield* act(
          pageDir,
          "thread-region",
          "choose",
          { value: ["thread-east"] },
          { answered: true },
        );
        const answered = yield* act(
          pageDir,
          "thread-region",
          "answer",
          {},
          { answered: true },
        );

        const beforeStart = yield* readServedState(pageDir);
        assert.strictEqual(beforeStart.work.answers.length, 1);
        assert.strictEqual(
          replyTarget(beforeStart.work.answers[0]!.answer).parent,
          asked.id,
        );

        yield* startItem(pageDir, answered.id, "Checking East");
        const running = yield* readServedState(pageDir);
        const wfRunning = running.work.workflows.find((w) => w.input === answered.id)!;
        assert.deepStrictEqual(
          [wfRunning.subject, wfRunning.state],
          [{ kind: "widget", id: "thread-region" }, "running"],
        );
        const [runningRec] = servedUpdates(running.browser);
        assert.strictEqual(
          servedThreads(running.browser).find((t) => t.id === asked.id)!.leading,
          answered.id,
        );
        assert.strictEqual(runningRec!.id, answered.id);
        assert.deepStrictEqual(
          [runningRec!.next_actor, runningRec!.workflow],
          ["agent", answered.id],
        );

        yield* appendEvent(pageDir, {
          kind: "reply",
          author: "agent",
          parent: asked.id,
          responds: answered.id,
          failure: "turn_failed",
          text: "No answer is coming.",
        });
        const failed = yield* readServedState(pageDir);
        const [wfFailed] = failed.work.workflows;
        assert.deepStrictEqual(
          [wfFailed!.input, wfFailed!.task, wfFailed!.state, wfFailed!.reason],
          [answered.id, answered.id, "waiting", "handed_back"],
        );
        const [failedRec] = servedUpdates(failed.browser);
        assert.deepStrictEqual(
          [failedRec!.id, failedRec!.next_actor],
          [answered.id, "user"],
        );
        assert.deepStrictEqual(failed.work.answers, []);
        assert.strictEqual(servedThreads(failed.browser)[0]?.leading, failedRec!.id);

        yield* appendEvent(pageDir, {
          kind: "resolve",
          author: "user",
          thread: asked.id,
        });
        const retired = yield* readServedState(pageDir);
        assert.deepStrictEqual(retired.work.workflows, []);
        assert.deepStrictEqual(servedUpdates(retired.browser), []);

        // 2. Owed pick in a thread outlives user resolve; agent resolve clears it.
        const pickDir = yield* makePageDir();
        const pickAsked = yield* comment(pickDir, REGION, { author: "agent" });
        const pickChosen = yield* act(
          pickDir,
          "thread-region",
          "choose",
          { value: ["thread-east"] },
          { answered: true },
        );
        yield* appendEvent(pickDir, {
          kind: "resolve",
          author: "user",
          thread: pickAsked.id,
        });
        const pickState = yield* readServedState(pickDir);
        assert.strictEqual(pickState.work.answers.length, 1);
        assert.deepStrictEqual(
          [
            pickState.work.answers[0]!.input,
            replyTarget(pickState.work.answers[0]!.answer).parent,
          ],
          [pickChosen.id, pickAsked.id],
        );
        yield* threadSvc.cmdResolve(pickDir, pickAsked.id);
        assert.deepStrictEqual((yield* readServedState(pickDir)).work.answers, []);

        // 3. Reopening a thread asks again what its resolve ended (except agent reopen over user resolve).
        const reopenDir = yield* makePageDir();
        const reopenAsked = yield* comment(reopenDir, REGION, { author: "agent" });
        const readQuestion = pageState(reopenDir, true).pipe(
          Effect.map((st) => {
            const rec = st.questions.find((q) => q["id"] === "widget:thread-region")!;
            assert.strictEqual(rec["state"], "waiting");
            return [
              st.work_lists.questions.map((row) => row.id) as ReadonlyArray<string>,
              rec["next_actor"] as string | null,
            ] as const;
          }),
        );
        const waiting: readonly [ReadonlyArray<string>, string | null] = [
          ["widget:thread-region"],
          "user",
        ];
        const ended: readonly [ReadonlyArray<string>, string | null] = [[], null];
        assert.deepStrictEqual(yield* readQuestion, waiting);
        yield* threadSvc.cmdResolve(reopenDir, reopenAsked.id);
        assert.deepStrictEqual(yield* readQuestion, ended);
        yield* threadSvc.cmdReopen(reopenDir, reopenAsked.id);
        assert.deepStrictEqual(yield* readQuestion, waiting);
        yield* appendEvent(reopenDir, {
          kind: "resolve",
          author: "user",
          thread: reopenAsked.id,
        });
        assert.deepStrictEqual(yield* readQuestion, ended);
        yield* appendEvent(reopenDir, {
          kind: "reopen",
          author: "user",
          thread: reopenAsked.id,
        });
        assert.deepStrictEqual(yield* readQuestion, waiting);
        yield* appendEvent(reopenDir, {
          kind: "resolve",
          author: "user",
          thread: reopenAsked.id,
        });
        yield* threadSvc.cmdReopen(reopenDir, reopenAsked.id);
        assert.deepStrictEqual(yield* readQuestion, ended);
      }).pipe(
        Effect.scoped,
        Effect.provide(makeAgentsLayer(claudeEnv("wf-thread-widget-1"))),
      ),
  );

  it.live(
    "a thread move that answers no question keeps a receipt, owes nothing, and clears on agent turn",
    () =>
      Effect.gen(function* () {
        const threadSvc = yield* Thread;
        const pageDir = yield* makePageDir();
        yield* claimForCurrentHarness(pageDir);
        const boardExample = (defaultLayer["lf-board"] as { readonly example: string })
          .example;
        const asked = yield* comment(pageDir, "Lay the feeder work out on a board.");
        yield* sayInThread(pageDir, asked.id, `Here is the board.\n\n${boardExample}`, {
          author: "agent",
          responds: asked.id,
          revision: 1,
        });
        let moved = yield* act(pageDir, "feeder-board", "move", {
          unit: "card-baffle",
          value: "col-doing",
          rank: "0i",
        });

        const readBoth = readServedState(pageDir).pipe(
          Effect.map((st) => ({ st, leading: servedThreads(st.browser)[0]!.leading })),
        );

        const initial = yield* readBoth;
        const [wf0] = initial.st.work.workflows;
        assert.deepStrictEqual(
          [wf0!.input, wf0!.subject, wf0!.state, wf0!.taken_in, wf0!.task],
          [moved.id, { kind: "widget", id: "feeder-board" }, "waiting", false, null],
        );
        assert.deepStrictEqual(initial.st.work.answers, []);
        assert.isNull(initial.leading);

        const delivery = yield* freezeEvents(pageDir, [moved]);
        assert.isFalse("answer" in delivery.batches[0]!.events[0]!);

        yield* startItem(pageDir, moved.id, "Rearranging the cards");
        const started = yield* readBoth;
        assert.strictEqual(started.st.work.workflows[0]!.state, "running");
        assert.isNull(started.leading);

        moved = yield* act(pageDir, "feeder-board", "move", {
          unit: "card-baffle",
          value: "col-done",
          rank: "0i",
        });
        yield* startItem(pageDir, moved.id, "Moving it on");
        assert.deepStrictEqual(
          (yield* readBoth).st.work.workflows.map((w) => [w.input, w.state]),
          [[moved.id, "running"]],
        );

        yield* appendEvent(pageDir, {
          kind: "reply",
          author: "agent",
          parent: asked.id,
          emoji: "👍",
        });
        const takenIn = yield* readBoth;
        assert.deepStrictEqual(takenIn.st.work.workflows, []);
        assert.isNull(takenIn.leading);

        yield* threadSvc.cmdResolve(pageDir, asked.id);
        const later = yield* act(pageDir, "feeder-board", "move", {
          unit: "card-heater",
          value: "col-done",
          rank: "0i",
        });
        const afterResolve = yield* readBoth;
        const [wfLater] = afterResolve.st.work.workflows;
        assert.deepStrictEqual(
          [wfLater!.input, wfLater!.state, wfLater!.taken_in, wfLater!.task],
          [later.id, "waiting", false, null],
        );
        assert.isNull(afterResolve.leading);
      }).pipe(
        Effect.scoped,
        Effect.provide(makeAgentsLayer(claudeEnv("wf-board-move-1"))),
      ),
  );

  it.live(
    "a weaker old receipt does not duplicate a claim, quiet starts stall, and older-turn pickups stall quiet",
    () =>
      Effect.gen(function* () {
        const delivery = yield* Delivery;
        const sessions = yield* Sessions;
        const claims = yield* Claims;
        const pageServices = yield* PageServices;
        const fileLock = yield* FileLock;
        const pathService = yield* Path.Path;

        // 1. Weaker pickup receipt after start does not duplicate workflow.
        const dupDir = yield* makePageDir();
        yield* claimForCurrentHarness(dupDir);
        const c1 = yield* comment(dupDir, "why?", { id: "c1" });
        yield* startItem(dupDir, "c1", "reading the traces");
        yield* withPageTransaction(dupDir, {}, (tx) => delivery.recordPickup(tx, [c1]));
        yield* sayInThread(dupDir, "c1", "and this?", { id: "c2", revision: 1 });
        assert.deepStrictEqual(
          (yield* readServedState(dupDir)).work.workflows.map((w) => [
            w.input,
            w.state,
            w.taken_in,
          ]),
          [
            ["c1", "running", true],
            ["c2", "waiting", false],
          ],
        );

        // 2. Quiet exact workflow from another session reads stalled/quiet after 20 min.
        const quietDir = yield* makePageDir();
        yield* claimForCurrentHarness(quietDir);
        const msg = yield* comment(quietDir, "new input");
        const startTs = yield* localNowIso;
        yield* startItem(quietDir, msg.id, "reading it", {
          session: "other-quiet-session",
          ts: startTs,
        });
        const laterIso = DateTime.formatIsoOffset(
          DateTime.addDuration(parseMoment(startTs)!, Duration.minutes(20)),
        );
        const [quietWf] = (yield* readServedState(quietDir, laterIso)).work.workflows;
        assert.deepStrictEqual([quietWf!.state, quietWf!.reason], ["stalled", "quiet"]);

        // 3. Pickup from an older turn reads stalled/quiet after turn closes and a new turn opens.
        const turnDir = yield* makePageDir();
        yield* claimForCurrentHarness(turnDir);
        yield* fileLock.acquire(pathService.join(turnDir, SERVER_LOCK));
        yield* pageServices.writeService(turnDir, {
          host: "127.0.0.1",
          bind: "127.0.0.1",
          port: 1,
          enabled: true,
          lifetime: "persistent",
          runtime: {},
          serverId: "test-srv",
        });
        yield* comment(turnDir, "new input");
        const emitted: Array<string> = [];
        const waited = yield* cmdWait(turnDir, {
          emit: (line) =>
            Effect.sync(() => {
              emitted.push(line);
            }),
        });
        assert.strictEqual(waited.exitCode, 0);
        const waitPayload = JSON.parse(emitted.join("\n")) as {
          readonly id: string;
          readonly acknowledge: string | null;
          readonly batches: ReadonlyArray<{
            readonly page: string;
            readonly events: ReadonlyArray<{
              readonly id: string;
              readonly seq: number;
            }>;
          }>;
        };
        assert.isNotNull(waitPayload.acknowledge);
        const oldClaim = yield* claims.read(turnDir);
        assert.isNotNull(oldClaim);
        yield* delivery.receive(waitPayload, oldClaim!.claim.id);
        const oldTurn =
          oldClaim!.session?.turn.kind === "open" ? oldClaim!.session.turn.id : null;
        yield* sessions.closeTurn(oldClaim!.claim.id);
        yield* sessions.promptTurn(oldClaim!.claim.id);
        yield* claimForCurrentHarness(turnDir);
        const newClaim = yield* claims.read(turnDir);
        assert.notStrictEqual(
          newClaim!.session?.turn.kind === "open" ? newClaim!.session.turn.id : null,
          oldTurn,
        );
        const [turnWf] = (yield* readServedState(turnDir)).work.workflows;
        assert.deepStrictEqual(
          [turnWf!.state, turnWf!.reason, turnWf!.taken_in],
          ["stalled", "quiet", true],
        );
      }).pipe(
        Effect.scoped,
        Effect.provide(makeHooksLayer(claudeEnv("wf-quiet-turns-1"))),
      ),
  );

  it.live(
    "thread reply + widget pick batching, undo revival, superseded refusals, and failed-batch handback",
    () =>
      Effect.gen(function* () {
        const threadSvc = yield* Thread;

        // 1. Widget reply does not settle newer thread input (`superseded-reply`).
        const superDir = yield* makePageDir();
        const regionAsked = yield* comment(
          superDir,
          'Which region?\n\n<lf-options id="region">' +
            '<lf-option id="east" label="East"><strong>East</strong></lf-option>' +
            '<lf-option id="west" label="West"><strong>West</strong></lf-option></lf-options>',
          { author: "agent" },
        );
        const chose = yield* act(
          superDir,
          "region",
          "choose",
          { value: ["east"] },
          { answered: true },
        );
        const newer = yield* sayInThread(
          superDir,
          regionAsked.id,
          "Wait, do not deploy yet.",
        );
        const [superOwed] = yield* owedOn(superDir);
        assert.deepStrictEqual(
          [superOwed!.input, superOwed!.answer],
          [newer.id, { kind: "reply", parent: newer.id, responds: newer.id }],
        );
        assertRefusedCode(
          yield* threadSvc
            .postReply(
              superDir,
              { parent: regionAsked.id, responds: chose.id },
              { text: "East noted." },
            )
            .pipe(Effect.flip),
          "superseded-reply",
        );
        assert.deepStrictEqual(
          (yield* owedOn(superDir)).map((i) => i.input),
          [newer.id],
        );

        // 2. Reply and pick in one thread owe one answer (both orders).
        for (const pickFirst of [false, true]) {
          const dir = yield* makePageDir();
          const asked = yield* offerChoice(dir);
          const older = pickFirst
            ? yield* chooseOption(dir, "file")
            : yield* sayInThread(
                dir,
                asked.id,
                "ok, can we file an issue requesting this?",
              );
          const newest = pickFirst
            ? yield* sayInThread(
                dir,
                asked.id,
                "ok, can we file an issue requesting this?",
              )
            : yield* chooseOption(dir, "file");
          const st = yield* pageState(dir);
          const [ans] = owedFromState(st);
          assert.strictEqual(ans!.input, newest.id);
          assert.deepStrictEqual(
            Object.fromEntries(st.workflows.map((w) => [w["input"], w["task"]])),
            { [older.id]: newest.id, [newest.id]: newest.id },
          );
          const envelope = yield* freezeEvents(dir, [older, newest]);
          assert.deepStrictEqual(
            envelope.batches[0]!.events.map((e) => [e["id"], "answer" in e]),
            [
              [older.id, false],
              [newest.id, true],
            ],
          );
          yield* threadSvc.postReply(dir, replyTarget(ans!.answer), {
            text: "Filed it.",
          });
          const after = yield* pageState(dir);
          assert.deepStrictEqual(owedFromState(after), []);
          assert.deepStrictEqual(after.workflows, []);
        }

        // 3. A pick an undo brings back is the thread's newest input (open & agent-resolved).
        for (const resolved of [false, true]) {
          const dir = yield* makePageDir();
          const asked = yield* offerChoice(dir);
          const first = yield* chooseOption(dir, "file");
          const changed = yield* chooseOption(dir, "skip");
          const message = yield* sayInThread(
            dir,
            asked.id,
            "File it only after I approve the draft.",
          );
          const [before] = yield* owedOn(dir);
          assert.strictEqual(before!.input, message.id);
          if (resolved) {
            yield* threadSvc.cmdResolve(dir, asked.id);
            assert.deepStrictEqual(yield* owedOn(dir), []);
          }
          yield* appendEvent(dir, {
            kind: "undo",
            author: "user",
            undoes: changed.id,
            answered: true,
          });
          const [ans] = yield* owedOn(dir);
          assert.strictEqual(ans!.input, first.id);
          assertRefusedCode(
            yield* threadSvc
              .postReply(dir, replyTarget(before!.answer), {
                text: "Waiting for approval.",
              })
              .pipe(Effect.flip),
            "superseded-reply",
          );
          yield* threadSvc.postReply(dir, replyTarget(ans!.answer), {
            text: "Filing it once you approve.",
          });
          assert.deepStrictEqual(yield* owedOn(dir), []);
        }

        // 4. Undoing an answered pick owes an answer to the pick it brings back.
        const undoAnsDir = yield* makePageDir();
        const undoAsked = yield* offerChoice(undoAnsDir);
        const p1 = yield* chooseOption(undoAnsDir, "file");
        const p2 = yield* chooseOption(undoAnsDir, "skip");
        const [p2Ans] = yield* owedOn(undoAnsDir);
        assert.strictEqual(p2Ans!.input, p2.id);
        yield* threadSvc.postReply(undoAnsDir, replyTarget(p2Ans!.answer), {
          text: "Leaving it.",
        });
        assert.deepStrictEqual(yield* owedOn(undoAnsDir), []);
        yield* appendEvent(undoAnsDir, {
          kind: "undo",
          author: "user",
          undoes: p2.id,
          answered: true,
        });
        const [revived] = yield* owedOn(undoAnsDir);
        assert.strictEqual(revived!.input, p1.id);
        assert.strictEqual(replyTarget(revived!.answer).parent, undoAsked.id);

        // 5. Replying to a pick the user took back is refused (`changed-pick` & `only-pick`).
        for (const changed of [true, false]) {
          const dir = yield* makePageDir();
          yield* offerChoice(dir);
          const first = yield* chooseOption(dir, "file");
          const taken = changed ? yield* chooseOption(dir, "skip") : first;
          const [ans] = yield* owedOn(dir);
          assert.strictEqual(ans!.input, taken.id);
          yield* appendEvent(dir, {
            kind: "undo",
            author: "user",
            undoes: taken.id,
            answered: changed,
          });
          assertRefusedCode(
            yield* threadSvc
              .postReply(dir, replyTarget(ans!.answer), { text: "Leaving it." })
              .pipe(Effect.flip),
            "superseded-reply",
          );
          assert.deepStrictEqual(
            (yield* owedOn(dir)).map((i) => i.input),
            changed ? [first.id] : [],
          );
        }

        // 6. Failed answer hands the thread's batch back once, cleared by retry message or pick.
        for (const againKind of ["message", "pick"] as const) {
          const dir = yield* makePageDir();
          yield* claimForCurrentHarness(dir);
          const asked = yield* offerChoice(dir);
          const picked = yield* chooseOption(dir, "file");
          const message = yield* sayInThread(
            dir,
            asked.id,
            "ok, can we file an issue requesting this?",
          );
          for (const evRec of [picked, message]) {
            yield* threadSvc.failAnswer(
              dir,
              evRec.id,
              "turn_failed",
              "Send it again if I still need an answer.",
              {
                attempt: `turn-failed-${evRec.id}`,
                identity: { agent: "Agent", session: "wf-batch-1" },
              },
            );
          }
          const failed = yield* pageState(dir);
          assert.deepStrictEqual(owedFromState(failed), []);
          assert.deepStrictEqual(
            Object.fromEntries(
              failed.tasks
                .filter(
                  (t) =>
                    (t["source"] as { readonly kind?: string } | undefined)?.kind ===
                    "update",
                )
                .map((t) => [t["id"], t["next_actor"]]),
            ),
            { [message.id]: "user" },
          );
          assert.deepStrictEqual(
            Object.fromEntries(
              failed.workflows.map((w) => [w["input"], [w["task"], w["reason"]]]),
            ),
            {
              [picked.id]: [message.id, "handed_back"],
              [message.id]: [message.id, "handed_back"],
            },
          );
          const retry =
            againKind === "message"
              ? yield* sayInThread(dir, asked.id, "retry")
              : yield* chooseOption(dir, "skip");
          const retried = yield* pageState(dir);
          assert.deepStrictEqual(
            owedFromState(retried).map((i) => i.input),
            [retry.id],
          );
          assert.deepStrictEqual(
            retried.workflows.map((w) => w["input"]),
            [retry.id],
          );
        }
      }).pipe(Effect.scoped, Effect.provide(makeAgentsLayer(claudeEnv("wf-batch-1")))),
  );

  it.live(
    "settling a thread widget move does not revive its superseded move (pi Stop hook)",
    () =>
      Effect.gen(function* () {
        const sessionId = "wf-pi-stop-1";
        const home = yield* StateHome;
        const leases = yield* Leases;
        const sessions = yield* Sessions;
        const delivery = yield* Delivery;
        const threadSvc = yield* Thread;

        const pageDir = yield* makePageDir();
        yield* claimForCurrentHarness(pageDir);
        assert.isTrue(
          Option.isSome(
            yield* leases.takeLease(home.sessionLeasePath(sessionId, "wait")),
          ),
        );

        const asked = yield* comment(
          pageDir,
          'Which regions?\n\n<lf-options id="regions" multiple>' +
            '<lf-option id="east" label="East"><strong>East</strong></lf-option>' +
            '<lf-option id="west" label="West"><strong>West</strong></lf-option></lf-options>',
          { author: "agent" },
        );
        yield* act(
          pageDir,
          "regions",
          "choose",
          { value: ["east"] },
          { answered: false },
        );

        const selecting = yield* pageState(pageDir);
        assert.deepStrictEqual(questionsOnUser(selecting), ["regions"]);
        assert.deepStrictEqual(owedFromState(selecting), []);
        assert.deepStrictEqual(selecting.workflows, []);
        assert.deepStrictEqual(unacknowledged(yield* readEvents(pageDir), 0), []);
        assert.deepStrictEqual(yield* stopHook(sessionId), []);

        let answered = yield* act(pageDir, "regions", "answer", {}, { answered: true });
        const completed = yield* pageState(pageDir);
        assert.deepStrictEqual(questionsOnUser(completed), []);
        assert.deepStrictEqual(
          owedFromState(completed).map((i) => i.input),
          [answered.id],
        );

        yield* sessions.promptTurn(sessionId);
        const payload = yield* freezeEvents(
          pageDir,
          unacknowledged(yield* readEvents(pageDir), 0),
        );
        yield* delivery.receiveDelivery(payload);

        const stopLines = yield* stopHook(sessionId);
        assert.strictEqual(stopLines.length, 1);
        const blocked = JSON.parse(stopLines[0]!) as {
          readonly hookSpecificOutput?: {
            readonly hookEventName?: string;
            readonly additionalContext?: string;
          };
        };
        assert.strictEqual(blocked.hookSpecificOutput?.hookEventName, "Stop");
        const context = blocked.hookSpecificOutput?.additionalContext ?? "";
        assert.include(context, "1 acknowledged user update with no answer");
        assert.include(context, answered.id);

        yield* appendEvent(pageDir, {
          kind: "undo",
          author: "user",
          undoes: answered.id,
          answered: false,
        });
        const resumed = yield* pageState(pageDir);
        assert.deepStrictEqual(questionsOnUser(resumed), ["regions"]);
        assert.deepStrictEqual(owedFromState(resumed), []);

        answered = yield* act(pageDir, "regions", "answer", {}, { answered: true });
        assert.deepStrictEqual(
          (yield* owedOn(pageDir)).map((i) => i.input),
          [answered.id],
        );
        yield* threadSvc.postReply(
          pageDir,
          { parent: asked.id, responds: answered.id },
          { text: "East noted." },
        );
        assert.deepStrictEqual(yield* owedOn(pageDir), []);
      }).pipe(Effect.scoped, Effect.provide(makeHooksLayer(piEnv("wf-pi-stop-1")))),
  );
});

describe("records/workflows — --no-reply, reaction chip quietness, and kept fold", () => {
  it.live(
    "reaction on a question hands back to agent, and --no-reply settles quietly, clears ephemeral progress, titles, omits history, and refuses invalid reuse",
    () =>
      Effect.gen(function* () {
        const threadSvc = yield* Thread;

        // 1. Reaction on agent question answers it and hands back; --no-reply settles quietly.
        const reactDir = yield* makePageDir();
        yield* stamp(reactDir);
        const question = yield* threadSvc.cmdComment(reactDir, "Forty?", {
          question: true,
        });
        const beforeState = yield* readServedState(reactDir);
        const [askedOb] = servedThreadQuestions(beforeState.browser).user;
        assert.strictEqual(askedOb!.message, question.id);
        assert.strictEqual(servedThreads(beforeState.browser)[0]!.leading, askedOb!.id);

        const nod = yield* thumbsUp(reactDir, question.id);
        const afterNod = yield* readServedState(reactDir);
        assert.deepStrictEqual(servedThreadQuestions(afterNod.browser).user, []);
        assert.isNull(servedThreads(afterNod.browser)[0]!.leading);
        assert.deepStrictEqual(
          (yield* owedOn(reactDir)).map((i) => i.input),
          [nod.id],
        );

        const settled = yield* threadSvc.postReply(
          reactDir,
          { parent: nod.id, responds: nod.id },
          { noReply: true },
        );
        assert.strictEqual(settled.no_reply, true);
        const [quietThread] = servedThreads((yield* readServedState(reactDir)).browser);
        assert.isNull(quietThread!.leading);
        assert.isTrue(quietThread!.msgs.every((m) => m.id !== settled.id));
        assert.deepStrictEqual(quietThread!.unread, {});

        // 2. Quiet --no-reply clears earlier ephemeral progress (`completed_by: null`).
        const ephDir = yield* makePageDir();
        const root = yield* comment(ephDir, "Thanks!");
        const step = yield* threadSvc.postReply(
          ephDir,
          { parent: root.id, responds: root.id },
          { text: "Checking.", ephemeral: true },
        );
        yield* threadSvc.postReply(
          ephDir,
          { parent: root.id, responds: root.id },
          { noReply: true },
        );
        const [ephThread] = servedThreads((yield* readServedState(ephDir)).browser);
        const progress = ephThread!.msgs.find((m) => m.id === step.id)!;
        assert.isTrue("completed_by" in progress);
        assert.isNull(progress.completed_by);

        // 3. Full --no-reply lifecycle (including CLI `--no-reply`), refusals, history omission, and ghost-free undo.
        const lifeDir = yield* makePageDir();
        const emojiRoot = yield* appendEvent(lifeDir, {
          kind: "comment",
          author: "user",
          revision: 1,
          emoji: "👍",
          anchor: { element: null, quote: "Ship dark" },
        });
        const cliRes = yield* runMainCli(
          ["thread", "reply", answerRef(lifeDir, emojiRoot.id, null), "--no-reply"],
          { env: claudeEnv("wf-no-reply-cli-1") },
        );
        assert.strictEqual(cliRes.exitCode, 0, cliRes.stderr || cliRes.stdout);
        const cliSettled = JSON.parse(cliRes.stdout) as {
          readonly id: string;
          readonly no_reply: boolean;
        };
        assert.strictEqual(cliSettled.no_reply, true);

        const [lifeThread] = servedThreads((yield* readServedState(lifeDir)).browser);
        assert.strictEqual(lifeThread!.title, "Ship dark");
        assert.deepStrictEqual(
          lifeThread!.msgs.map((m) => m.id),
          [emojiRoot.id],
        );

        assertRefusedCode(
          yield* threadSvc
            .postReply(
              lifeDir,
              { parent: emojiRoot.id, responds: emojiRoot.id },
              { noReply: true },
            )
            .pipe(Effect.flip),
          "no-reply-nothing-owed",
        );
        assertEventRefusedCode(
          yield* threadSvc
            .postReply(lifeDir, { parent: cliSettled.id }, { text: "Follow-up." })
            .pipe(Effect.flip),
          "unknown-parent",
        );

        const lifeEvents = yield* readEvents(lifeDir);
        const historyRows = logHistory(
          lifeEvents,
          buildThreads(lifeEvents, new Map()),
          threadNames(lifeEvents),
          new Map(),
        );
        assert.isFalse(historyRows.some((row) => row.id === cliSettled.id));

        yield* appendEvent(lifeDir, {
          kind: "undo",
          author: "user",
          undoes: emojiRoot.id,
        });
        assert.deepStrictEqual(
          servedThreads((yield* readServedState(lifeDir)).browser),
          [],
        );
      }).pipe(
        Effect.scoped,
        Effect.provide(makeAgentsLayer(claudeEnv("wf-no-reply-1"))),
      ),
  );

  it.live("server thread attention quiets only waiting reaction chips", () =>
    Effect.gen(function* () {
      const sessionId = "wf-reaction-chips-1";
      const sessions = yield* Sessions;
      const threadSvc = yield* Thread;
      const pageDir = yield* makePageDir();
      yield* claimForCurrentHarness(pageDir);

      const leadingOf = (threadId: string) =>
        readServedState(pageDir).pipe(
          Effect.map(
            (st) => servedThreads(st.browser).find((t) => t.id === threadId)!.leading,
          ),
        );

      // 1. Standalone waiting reaction chip -> quiet (null), then running via ephemeral -> surfaces.
      const t1 = yield* comment(pageDir, "Shipped it.", { author: "agent" });
      const chip1 = yield* thumbsUp(pageDir, t1.id);
      assert.isNull(yield* leadingOf(t1.id));
      yield* sessions.promptTurn(sessionId);
      yield* threadSvc.postReply(
        pageDir,
        { parent: chip1.id, responds: chip1.id },
        { text: "Checking follow-up.", ephemeral: true },
      );
      assert.strictEqual(yield* leadingOf(t1.id), chip1.id);

      // 2. Unanswered text + reaction chip in same batch -> NOT quiet.
      const t2 = yield* comment(pageDir, "Ready?", { author: "agent" });
      yield* sayInThread(pageDir, t2.id, "One tweak.");
      const chip2 = yield* thumbsUp(pageDir, t2.id);
      assert.strictEqual(yield* leadingOf(t2.id), chip2.id);

      // 3. Open --task + waiting reaction chip -> falls through to the --task.
      const t3 = yield* comment(pageDir, "Rebuild it.");
      const todoReply = yield* threadSvc.postReply(
        pageDir,
        { parent: t3.id, responds: t3.id },
        { text: "On it.", task: { title: "Rebuild the banner" } },
      );
      yield* thumbsUp(pageDir, todoReply.id);
      assert.strictEqual(yield* leadingOf(t3.id), todoReply.id);

      // 4. Owed thread-widget pick + waiting reaction chip -> NOT quiet.
      const t4 = yield* comment(
        pageDir,
        'Ship it?\n\n<lf-options id="ship-choice">' +
          '<lf-option id="ship-yes" label="Yes"><strong>Yes</strong></lf-option>' +
          '<lf-option id="ship-no" label="No"><strong>No</strong></lf-option></lf-options>',
        { author: "agent" },
      );
      yield* act(
        pageDir,
        "ship-choice",
        "choose",
        { value: ["ship-yes"] },
        { answered: true },
      );
      const chip4 = yield* thumbsUp(pageDir, t4.id);
      assert.strictEqual(yield* leadingOf(t4.id), chip4.id);
    }).pipe(
      Effect.scoped,
      Effect.provide(makeAgentsLayer(claudeEnv("wf-reaction-chips-1"))),
    ),
  );

  it.live(
    "admitted picks share keptWork folds across acceptEvent/stateFor/pageListing, match fresh folds, and refused writes leave nothing in kept fold",
    () =>
      Effect.gen(function* () {
        const presence = yield* Presence;
        const revCache = yield* RevisionCache;

        // 1. Admitted picks (`asking`: 1 fold, `settled`: 2 folds) via `acceptEvent` + `makeLivePageSource`.
        for (const [group, expectedAttention] of [
          ['<lf-options id="choice">', true],
          ['<lf-options id="choice" settled>', false],
        ] as const) {
          const dir = yield* makePageDir(BASE_PAGE.replace(PAGE_GROUP, group));
          yield* stamp(dir);
          const source = yield* makeLivePageSource(dir);
          yield* source.stateFor(undefined);

          const loaded = yield* revCache.load(dir, 1, yield* readEvents(dir));
          const spy = vi.spyOn(loaded.reading, "decidedPassages");
          let latestState: Record<string, unknown> | undefined;
          try {
            for (const [idx, option] of (
              ["backfill-first", "flag-first"] as const
            ).entries()) {
              spy.mockClear();
              const [status, body] = yield* acceptEvent(dir, {
                kind: "action",
                revision: 1,
                widget: "choice",
                verb: "choose",
                detail: { value: [option] },
                answered: true,
                attempt: `pick-attempt-${String(idx).padStart(10, "0")}`,
              });
              assert.strictEqual(status, 200);
              assert.isTrue(body.ok);
              if (body.ok) assert.strictEqual(body.event.attention, expectedAttention);
              // 1 widgetFacts call + 1 candidate after-fold (before-fold hit keptWork).
              assert.strictEqual(spy.mock.calls.length, 2);

              const state = yield* source.stateFor(undefined);
              // Asking pick reuses admit's fold (+0); settled pick folds once for attention=false (+1).
              assert.strictEqual(spy.mock.calls.length, expectedAttention ? 2 : 3);

              yield* source.pageListing;
              // pageListing reuses keptWork in both cases (+0).
              assert.strictEqual(spy.mock.calls.length, expectedAttention ? 2 : 3);
              latestState = state as unknown as Record<string, unknown>;
            }
          } finally {
            spy.mockRestore();
          }

          // Fresh serving layer (fresh RevisionCache / SourceReading) produces identical state.
          const freshState = (yield* Effect.gen(function* () {
            const freshSource = yield* makeLivePageSource(dir);
            return yield* freshSource.stateFor(undefined);
          }).pipe(
            Effect.scoped,
            Effect.provide(makeServingLayer()),
          )) as unknown as Record<string, unknown>;
          const stripClock = ({
            now: _now,
            taken: _taken,
            ...rest
          }: Record<string, unknown>) => rest;
          assert.deepStrictEqual(stripClock(latestState!), stripClock(freshState));
        }

        // 2. Direct `pageWork` cache invalidation on both `newest` content and `prior` identity changes.
        const reading = createSourceReading(
          parseSourceDocument(BASE_PAGE),
          defaultLayer,
        );
        const baseEv = ev(
          { kind: "comment", id: "e1", author: "user", revision: 1, text: "First" },
          1,
        );
        const trueEv = ev(
          {
            kind: "action",
            id: "e2",
            author: "user",
            revision: 1,
            widget: "plan-choice",
            verb: "choose",
            detail: { value: ["flag-first"] },
            attention: true,
          },
          2,
        );
        const w1 = pageWork([baseEv, trueEv], reading, 1);
        assert.strictEqual(pageWork([baseEv, { ...trueEv }], reading, 1), w1);
        // Changing `prior` (distinct object) while keeping `newest` identical invalidates the cache.
        const changedBase = ev(
          { kind: "comment", id: "e1", author: "user", revision: 1, text: "Changed" },
          1,
        );
        const wPrior = pageWork([changedBase, trueEv], reading, 1);
        assert.notStrictEqual(wPrior, w1);
        // Changing `newest` content while keeping `prior` identical also invalidates.
        const w2 = pageWork([changedBase, { ...trueEv, attention: false }], reading, 1);
        assert.notStrictEqual(w2, wPrior);
        assert.strictEqual(w2.events[1]?.attention, false);

        // 3. Refused multi-event write leaves nothing in the kept fold.
        const refusedDir = yield* makePageDir();
        yield* stamp(refusedDir);
        const ownTask: Command = {
          kind: "task",
          author: "agent",
          agent: "Claude",
          session: "task-test",
          subject: { kind: "page" },
          title: "Add a glossary",
        };
        const openTasks = yield* withPageTransaction(refusedDir, {}, (tx) =>
          Effect.gen(function* () {
            assertEventRefusedCode(
              yield* tx
                .appendAllAdmitted([ownTask, { ...ownTask, parent_task: "none" }])
                .pipe(Effect.flip),
              "unknown-parent-task",
            );
            return (yield* presence.readWork(refusedDir, tx.events)).work.durable.log
              .openOwnTasks;
          }),
        );
        assert.deepStrictEqual(openTasks, []);
      }).pipe(Effect.scoped, Effect.provide(makeServingLayer())),
  );
});
