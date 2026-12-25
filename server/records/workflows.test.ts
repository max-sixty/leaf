/**
 * Contract tests for workflows, update tasks, thread attention (`leading`),
 * terminal failure handback, quiet `--no-reply` settlement, Stop-hook gating,
 * and `pageWork` fold caching (`server/records/tasks-workflows.ts`,
 * `server/records/activity.ts`, `server/agents/thread.ts`,
 * `server/agents/delivery.ts`, `server/agents/hooks.ts`,
 * `server/serving/event-endpoint.ts`, `server/serving/page-source.ts`).
 *
 * `tests/turn_cases.json` is already covered in
 * `server/records/cross-runtime-folds.test.ts`.
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it, vi } from "@effect/vitest";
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
import { HttpClient, HttpClientError } from "effect/http";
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
import {
  LAYER_FILE,
  composePageFromSnapshots,
  readLayerPackages,
} from "../source/layer";
import { createSourceReading } from "../source/reading";
import { RevisionCache, latestRevision } from "../source/revisions";
import {
  EVENTS_FILE,
  KERNEL_PROTOCOL,
  canonicalPath,
  pluginRoot,
} from "../storage/files";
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
import {
  type UpdateTaskRecord,
  answerRef,
  attentionReading,
  pageWork,
} from "./tasks-workflows";
import { collection, leading, on } from "./standing";
import { buildThreads, threadNames } from "./threads";
import { withPageTransaction } from "./transaction";

const NOW = "2026-10-30T12:00:00+00:00";

const PAGE_GROUP = '<lf-options id="plan-choice" settled>';
const BASE_PAGE = `<!doctype html>
<html lang="en">
<head>
<title>t</title>
</head>
<body>
<main>
<lf-group id="plan-questions" label="Open questions"><section id="plan">
  <h2>Plan</h2>
  <p>The cutoff lives in <a href="https://example.test/jobs/backfill.py#L88"><code>jobs/backfill.py:88</code></a>.</p>
  <lf-group id="plan-choice-decision" label="Which plan should lead?">
    <h3 id="plan-choice-question">Which plan should lead?</h3>
    ${PAGE_GROUP}
      <lf-option id="flag-first" label="Flag first"><small class="lf-tag">effort: low</small><small class="lf-tag">risk: med</small> <strong>Flag first</strong>
        Ship dark.
      </lf-option>
      <lf-option id="backfill-first" label="Backfill first"><small class="lf-tag">effort: med</small><small class="lf-tag">risk: low</small> <strong>Backfill first</strong>
        Verify, then flip. <em>My take: do this first.</em>
      </lf-option>
    </lf-options>
  </lf-group>
</section></lf-group>
</main>
</body>
</html>
`;

const UNCLAIMED: PagePresence = {
  handover: {},
  listening: false,
  unanswered_wake: null,
  cursor: 0,
  user_unacknowledged: 0,
  agent: "Agent",
  session_alive: null,
  live_turn: null,
  claim_session: null,
  session_name: null,
  turn: null,
  turn_closed: null,
  turn_opened: null,
  session_began: null,
  claimed_at: null,
  turn_takes_input: false,
  input_wakes: false,
  session_cwd: null,
};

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
  CLAUDE_CODE_SESSION_ID: undefined,
  CLAUDE_PID: undefined,
  LEAF_SESSION_ID: undefined,
  CODEX_THREAD_ID: undefined,
  ANTIGRAVITY_CONVERSATION_ID: undefined,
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
  Layer.mergeAll(NoopServerControlLayer, DeadHttpLayer).pipe(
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
  return pageDir;
});

const appendEvent = (pageDir: string, event: Readonly<Record<string, unknown>>) =>
  withPageTransaction(pageDir, {}, (tx) =>
    tx.appendAdmitted(event).pipe(Effect.map(({ record }) => record)),
  );

const activateAndStamp = Effect.fnUntraced(function* (pageDir: string) {
  const activated = yield* activateSource(pageDir);
  assert.isNull(activated.error);
  assert.strictEqual(activated.revision, 1);
  return yield* appendEvent(pageDir, {
    kind: "version",
    author: "agent",
    version: 1,
    revision: 1,
    text: "stamped",
  });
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
          new Map([[activeRev, loaded.reading]]),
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

const owedFromState = (
  state: WholePageState,
): ReadonlyArray<
  Readonly<{
    readonly input: string;
    readonly task: string;
    readonly answer: Readonly<Record<string, unknown>>;
  }>
> => {
  const records = new Map(state.tasks.map((t) => [String(t["id"]), t]));
  const byInput = new Map(state.workflows.map((wf) => [String(wf["input"]), wf]));
  return state.activity.answers.map((entry) => {
    const task = String(entry["id"]);
    const source = records.get(task)?.["source"] as
      | { readonly id?: string }
      | undefined;
    const wf = source?.id !== undefined ? byInput.get(source.id) : undefined;
    return {
      input: String(wf?.["input"] ?? source?.id ?? task),
      task,
      answer: entry["answer"] as Readonly<Record<string, unknown>>,
    };
  });
};

const questionsOnUser = (state: WholePageState): ReadonlyArray<string> => {
  const byId = new Map(state.questions.map((q) => [String(q["id"]), q]));
  const out: Array<string> = [];
  for (const row of state.work_lists.questions) {
    if (row.kind !== "question") continue;
    const rec = byId.get(row.id);
    const source = rec?.["source"] as
      | { readonly kind?: string; readonly id?: string }
      | undefined;
    if (source?.kind === "widget" && typeof source.id === "string") {
      out.push(source.id);
    }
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

const offerChoice = Effect.fnUntraced(function* (pageDir: string) {
  const activated = yield* activateSource(pageDir);
  assert.isNull(activated.error);
  assert.strictEqual(activated.revision, 1);
  return yield* appendEvent(pageDir, {
    kind: "comment",
    author: "agent",
    revision: 1,
    text:
      'File the issue?\n\n<lf-options id="file-issue">' +
      '<lf-option id="file" label="File it"><strong>File it</strong></lf-option>' +
      '<lf-option id="skip" label="Leave it"><strong>Leave it</strong></lf-option>' +
      "</lf-options>",
  });
});

const chooseOption = (pageDir: string, option: string) =>
  appendEvent(pageDir, {
    kind: "action",
    author: "user",
    revision: 1,
    widget: "file-issue",
    verb: "choose",
    detail: { value: [option] },
    answered: true,
  });

const sayInThread = (pageDir: string, parentId: string, text: string) =>
  appendEvent(pageDir, {
    kind: "reply",
    author: "user",
    parent: parentId,
    text,
  });

const loadComposedRegistry = (packageNames: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const pathService = yield* Path.Path;
    const root = yield* pluginRoot();
    const packages = yield* readLayerPackages({ packages: packageNames }, root);
    const { registry } = yield* composePageFromSnapshots({
      packages,
      packageNames,
      pageRegistryPath: "page/registry.json",
      pageWidgets: [],
      layerPath: pathService.join(root, LAYER_FILE),
    });
    return registry;
  });

const ev = (record: Readonly<Record<string, unknown>>, seq: number): EventRecord =>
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
  it.effect(
    "consecutive user inputs share one task, older answers leave newer, and post-batch inputs don't revive old ones",
    () =>
      Effect.gen(function* () {
        const reg = yield* loadComposedRegistry([]);
        const reading = createSourceReading(parseSourceDocument(BASE_PAGE), reg);
        const fold = (raw: ReadonlyArray<Readonly<Record<string, unknown>>>) => {
          const events = raw.map((item, idx) => ev(item, idx + 1));
          return workState("page", events, reading, 1, UNCLAIMED, NOW);
        };

        // 1. Consecutive user inputs share one task on the newest input.
        const first = {
          kind: "comment",
          id: "batch-first",
          author: "user",
          revision: 1,
          text: "A",
        };
        const second = {
          kind: "reply",
          id: "batch-second",
          author: "user",
          revision: 1,
          parent: "batch-first",
          text: "B",
        };
        const twoInputs = fold([first, second]);
        assert.deepStrictEqual(
          twoInputs.workflows.map((w) => [w.input, w.task]),
          [
            ["batch-second", "batch-second"],
            ["batch-first", "batch-second"],
          ],
        );
        assert.deepStrictEqual(
          twoInputs.answers.map((a: ServedAnswer) => [a.input, a.answer]),
          [
            [
              "batch-second",
              { kind: "reply", parent: "batch-second", responds: "batch-second" },
            ],
          ],
        );
        const answeredTogether = fold([
          first,
          second,
          {
            kind: "reply",
            id: "batch-answer",
            author: "agent",
            revision: 1,
            parent: "batch-second",
            responds: "batch-second",
            text: "Answered together",
          },
        ]);
        assert.deepStrictEqual(answeredTogether.workflows, []);

        // 2. Answering an older input leaves the newer input's task.
        const olderOnly = fold([
          {
            kind: "comment",
            id: "older-first",
            author: "user",
            revision: 1,
            text: "A",
          },
          {
            kind: "reply",
            id: "older-second",
            author: "user",
            revision: 1,
            parent: "older-first",
            text: "B",
          },
          {
            kind: "reply",
            id: "older-answer",
            author: "agent",
            revision: 1,
            parent: "older-first",
            responds: "older-first",
            text: "A only",
          },
        ]);
        assert.deepStrictEqual(
          olderOnly.workflows.map((w) => [w.input, w.task]),
          [["older-second", "older-second"]],
        );
        assert.deepStrictEqual(
          olderOnly.answers.map((a) => [
            a.input,
            a.answer.kind === "reply" ? a.answer.responds : null,
          ]),
          [["older-second", "older-second"]],
        );

        // 3. Input after a settled batch does not revive older inputs.
        const afterSettled = fold([
          {
            kind: "comment",
            id: "closed-first",
            author: "user",
            revision: 1,
            text: "A",
          },
          {
            kind: "reply",
            id: "closed-second",
            author: "user",
            revision: 1,
            parent: "closed-first",
            text: "B",
          },
          {
            kind: "reply",
            id: "closed-answer",
            author: "agent",
            revision: 1,
            parent: "closed-second",
            responds: "closed-second",
            text: "A and B",
          },
          {
            kind: "reply",
            id: "closed-third",
            author: "user",
            revision: 1,
            parent: "closed-answer",
            text: "C",
          },
        ]);
        assert.deepStrictEqual(
          afterSettled.workflows.map((w) => [w.input, w.task]),
          [["closed-third", "closed-third"]],
        );

        // 4. Unrelated agent update does not clear an open question.
        const questionEvents = [
          ev(
            {
              kind: "comment",
              id: "ask-root",
              author: "user",
              revision: 1,
              text: "Start",
            },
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
          new Map([[1, reading]]),
          questionEvents,
          1,
          new Set([1]),
          qWork,
        );
        const [qThread] = servedThreads(qBrowser);
        const [owedQ] = servedThreadQuestions(qBrowser).user;
        assert.strictEqual(owedQ!.message, "ask-question");
        assert.strictEqual(qThread!.leading, owedQ!.id);
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.effect("settings the user has not sent ask nothing of the agent", () =>
    Effect.gen(function* () {
      const reg = yield* loadComposedRegistry(["playground"]);
      const doc = parseSourceDocument(
        '<!doctype html><html lang="en"><head><title>Tone</title></head><body><main>' +
          '<lf-group id="ask" label="Which tone?"><h2 id="ask-h">Which tone?</h2>' +
          '<lf-playground id="tone-playground" controls="top">' +
          '<form><fieldset id="tone"><legend>Tone</legend>' +
          '<label id="tone-calm"><input type="radio" name="tone" value="calm" checked /> Calm</label>' +
          '<label id="tone-urgent"><input type="radio" name="tone" value="urgent" /> Urgent</label>' +
          "</fieldset><button>Use these settings</button></form>" +
          "<p>Deployed.</p><output name='summary'>Build it.</output>" +
          "</lf-playground></lf-group></main></body></html>",
      );
      const view = createMemoryPageView({ document: doc, registry: reg });
      const log: Array<EventRecord> = [];
      const admit = (event: Readonly<Record<string, unknown>>): EventRecord => {
        const res = admitEvent(
          view,
          log,
          { id: `e${log.length + 1}`, ts: NOW, ...event },
          { now: NOW },
        );
        if (Result.isFailure(res)) {
          throw new Error(`Refused: ${res.failure.message}`);
        }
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
      const working = attentionReading(new AdmissionReadings(view, log, reg).work);
      assert.deepStrictEqual(working.work, [{ id: chosen.id, inputs: [chosen.id] }]);

      // Tuning after submission leaves the playground answered and attention unchanged.
      assert.isFalse(
        admit({ ...tune, detail: { values: { tone: "calm" } }, answered: true })
          .attention,
      );
      assert.deepStrictEqual(
        attentionReading(new AdmissionReadings(view, log, reg).work),
        working,
      );
    }).pipe(Effect.provide(BunServices.layer)),
  );

  it.effect(
    "thread attention names the record the thread waits on, and servedWorkflows lists strongest first",
    () =>
      Effect.gen(function* () {
        const reg = yield* loadComposedRegistry([]);
        const boardExample = (reg["lf-board"] as { readonly example: string }).example;
        const reading = createSourceReading(parseSourceDocument(BASE_PAGE), reg);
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
        const standUpdate = (raw: ReadonlyArray<Readonly<Record<string, unknown>>>) => {
          const events = raw.map((r, i) => ev(r, i + 1));
          const work = pageWork(events, reading, 1);
          const turn = claimantTurn(heldPresence, events, now);
          const act = canonicalActivity(
            "page",
            heldPresence,
            work,
            now,
            turn,
            new Map(),
          );
          return act.records.find((r) => r.source.kind === "update")!;
        };

        // Case 1: older running (taken_in=true) + newer waiting -> older running wins.
        const runningOlder = standUpdate([
          { kind: "comment", id: "older", author: "user", revision: 1, text: "A" },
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
          {
            kind: "reply",
            id: "newer",
            author: "user",
            revision: 1,
            parent: "older",
            text: "B",
          },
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
          { kind: "comment", id: "older", author: "user", revision: 1, text: "A" },
          {
            kind: "pickup",
            id: "pk1",
            author: "page",
            events: ["older"],
            phase: "opened",
            session: "s1",
            turn: "t1",
          },
          {
            kind: "reply",
            id: "newer",
            author: "user",
            revision: 1,
            parent: "older",
            text: "B",
          },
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
          registry: reg,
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
        const cardWork = pageWork(cardLog, reading, 1);
        const cardAct = canonicalActivity(
          "page",
          heldPresence,
          cardWork,
          now,
          claimantTurn(heldPresence, cardLog, now),
          new Map(),
        );
        const cardUpdate = cardAct.records.find((r) => r.id === "newer")!;
        assert.deepStrictEqual(
          [
            cardUpdate.workflow,
            cardUpdate.state,
            cardUpdate.reason,
            cardUpdate.taken_in,
          ],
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
          source: {
            kind: "update",
            id: "back",
            subject: { kind: "thread", id: "root" },
          },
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
            [
              mkWorkflow("stale", 1, "stalled", "quiet"),
              mkWorkflow("work", 2, "running"),
            ],
            ["work", "stale"],
          ],
          [
            [mkWorkflow("older", 1, "running"), mkWorkflow("newer", 2, "running")],
            ["newer", "older"],
          ],
          [
            [
              mkWorkflow("fresh", 1, "running"),
              mkWorkflow("stale", 2, "stalled", "quiet"),
            ],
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
          const ordered = servedWorkflows(wfs, () => "root", records);
          assert.deepStrictEqual(
            ordered.map((item) => item.id),
            expected,
          );
        }
      }).pipe(Effect.provide(BunServices.layer)),
  );
});

describe("records/workflows — failure recovery, resolve/reopen, thread widgets, and delivery", () => {
  it.live(
    "terminal harness failure hands back to user, survives pre-resolve, and clears on resend or post-resolve",
    () =>
      Effect.gen(function* () {
        const threadSvc = yield* Thread;

        // 1. Terminal failure recovery without a stop answer.
        const pageDir = yield* makePageDir();
        yield* activateAndStamp(pageDir);
        const source = yield* appendEvent(pageDir, {
          kind: "comment",
          id: "failed-input",
          author: "user",
          revision: 1,
          text: "A",
        });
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
        const resent = yield* appendEvent(pageDir, {
          kind: "reply",
          id: "failed-resent",
          author: "user",
          revision: 1,
          parent: failure!.id,
          text: "Please try again.",
        });
        const afterResend = yield* readServedState(pageDir);
        assert.deepStrictEqual(
          afterResend.work.workflows.map((w) => [w.input, w.task]),
          [[resent.id, resent.id]],
        );
        const [resendThread] = servedThreads(afterResend.browser);
        const [resendRecord] = servedUpdates(afterResend.browser);
        assert.strictEqual(resendThread!.leading, resent.id);
        assert.strictEqual(resendRecord!.id, resent.id);
        assert.deepStrictEqual(
          [resendRecord!.next_actor, resendRecord!.workflow],
          ["agent", resent.id],
        );

        // 2. Resolved-first keeps handed_back; resolved-after retires it.
        for (const resolvedFirst of [true, false]) {
          const dir = yield* makePageDir();
          yield* activateAndStamp(dir);
          const msg = yield* appendEvent(dir, {
            kind: "comment",
            author: "user",
            revision: 1,
            text: "A",
          });
          const resolve = { kind: "resolve", author: "user", thread: msg.id };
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
          const [t] = servedThreads(st.browser);
          assert.isNotNull(t!.resolved);
          assert.deepStrictEqual(st.work.answers, []);
          const handedBack = servedUpdates(st.browser).map((r) => [
            r.id,
            r.next_actor,
            r.reason,
          ]);
          assert.deepStrictEqual(
            handedBack,
            resolvedFirst ? [[msg.id, "user", "handed_back"]] : [],
          );
        }
      }).pipe(Effect.scoped, Effect.provide(makeAgentsLayer())),
  );

  it.live("a request outlives the user's resolve and not the agent's", () =>
    Effect.gen(function* () {
      const threadSvc = yield* Thread;
      const pageDir = yield* makePageDir();
      yield* activateAndStamp(pageDir);
      const asked = yield* appendEvent(pageDir, {
        kind: "comment",
        author: "user",
        revision: 1,
        text: "Say so in CLAUDE.md.",
      });

      const reading = Effect.gen(function* () {
        const state = (yield* cmdPageState(pageDir, undefined, {
          includeFinished: true,
        })) as WholePageState;
        const [thread] = state.threads;
        return {
          resolved: thread!.resolved,
          owed: owedFromState(state).map((item) => [item.input, item.task]),
          tasks: state.work_lists.tasks.map((row) => row.id),
        };
      });

      const stands = [[asked.id, asked.id]];
      assert.deepStrictEqual(yield* reading, {
        resolved: null,
        owed: stands,
        tasks: [asked.id],
      });

      yield* appendEvent(pageDir, {
        kind: "resolve",
        author: "user",
        thread: asked.id,
      });
      assert.deepStrictEqual(yield* reading, {
        resolved: "user",
        owed: stands,
        tasks: [asked.id],
      });
      const afterUserResolve = yield* readServedState(pageDir);
      const [browserThread] = servedThreads(afterUserResolve.browser);
      const [browserUpdate] = servedUpdates(afterUserResolve.browser);
      assert.deepStrictEqual(
        [browserThread!.leading, browserUpdate!.thread, browserUpdate!.next_actor],
        [null, asked.id, "agent"],
      );

      yield* threadSvc.cmdResolve(pageDir, asked.id);
      assert.deepStrictEqual(yield* reading, {
        resolved: "agent",
        owed: [],
        tasks: [],
      });

      // User closing an agent-closed thread revives nothing.
      yield* appendEvent(pageDir, {
        kind: "resolve",
        author: "user",
        thread: asked.id,
      });
      assert.deepStrictEqual(yield* reading, { resolved: "user", owed: [], tasks: [] });

      yield* appendEvent(pageDir, { kind: "reopen", author: "user", thread: asked.id });
      assert.deepStrictEqual(yield* reading, {
        resolved: null,
        owed: stands,
        tasks: [asked.id],
      });

      yield* appendEvent(pageDir, {
        kind: "resolve",
        author: "user",
        thread: asked.id,
      });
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
        const activated = yield* activateSource(pageDir);
        assert.isNull(activated.error);
        const asked = yield* appendEvent(pageDir, {
          kind: "comment",
          id: "widget-thread",
          author: "agent",
          revision: 1,
          text:
            'Which region?\n\n<lf-options id="thread-region">' +
            '<lf-option id="thread-east" label="East"><strong>East</strong></lf-option>' +
            "</lf-options>",
        });
        yield* appendEvent(pageDir, {
          kind: "action",
          author: "user",
          revision: 1,
          widget: "thread-region",
          verb: "choose",
          detail: { value: ["thread-east"] },
          answered: true,
        });
        const answered = yield* appendEvent(pageDir, {
          kind: "action",
          author: "user",
          revision: 1,
          widget: "thread-region",
          verb: "answer",
          detail: {},
          answered: true,
        });

        const beforeStart = yield* readServedState(pageDir);
        assert.strictEqual(beforeStart.work.answers.length, 1);
        const owedAns = beforeStart.work.answers[0]!.answer;
        assert.strictEqual(owedAns.kind === "reply" ? owedAns.parent : null, asked.id);

        yield* startItem(pageDir, answered.id, "Checking East");
        const running = yield* readServedState(pageDir);
        const wfRunning = running.work.workflows.find((w) => w.input === answered.id)!;
        assert.deepStrictEqual(
          [wfRunning.subject, wfRunning.state],
          [{ kind: "widget", id: "thread-region" }, "running"],
        );
        const runningThread = servedThreads(running.browser).find(
          (t) => t.id === asked.id,
        )!;
        const [runningRec] = servedUpdates(running.browser);
        assert.strictEqual(runningThread.leading, answered.id);
        assert.strictEqual(runningRec!.id, answered.id);
        assert.deepStrictEqual(
          [runningRec!.next_actor, runningRec!.workflow],
          ["agent", answered.id],
        );

        // Failure reply hands back to user.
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

        // User resolve retires the handed-back move.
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
        yield* activateSource(pickDir);
        const pickAsked = yield* appendEvent(pickDir, {
          kind: "comment",
          author: "agent",
          revision: 1,
          text:
            'Which region?\n\n<lf-options id="thread-region">' +
            '<lf-option id="thread-east" label="East"><strong>East</strong></lf-option>' +
            "</lf-options>",
        });
        const pickChosen = yield* appendEvent(pickDir, {
          kind: "action",
          author: "user",
          revision: 1,
          widget: "thread-region",
          verb: "choose",
          detail: { value: ["thread-east"] },
          answered: true,
        });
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
            pickState.work.answers[0]!.answer.kind === "reply"
              ? pickState.work.answers[0]!.answer.parent
              : null,
          ],
          [pickChosen.id, pickAsked.id],
        );
        yield* threadSvc.cmdResolve(pickDir, pickAsked.id);
        assert.deepStrictEqual((yield* readServedState(pickDir)).work.answers, []);

        // 3. Reopening a thread asks again what its resolve ended (except agent reopen over user resolve).
        const reopenDir = yield* makePageDir();
        yield* activateSource(reopenDir);
        const reopenAsked = yield* appendEvent(reopenDir, {
          kind: "comment",
          author: "agent",
          revision: 1,
          text:
            'Which region?\n\n<lf-options id="thread-region">' +
            '<lf-option id="thread-east" label="East"><strong>East</strong></lf-option>' +
            "</lf-options>",
        });
        const readQuestion = Effect.gen(function* () {
          const st = (yield* cmdPageState(reopenDir, undefined, {
            includeFinished: true,
          })) as WholePageState;
          const rec = st.questions.find((q) => q["id"] === "widget:thread-region")!;
          assert.strictEqual(rec["state"], "waiting");
          return [
            st.work_lists.questions.map((row) => row.id) as ReadonlyArray<string>,
            rec["next_actor"] as string | null,
          ] as const;
        });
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
        yield* activateSource(pageDir);
        const reg = yield* loadComposedRegistry([]);
        const boardExample = (reg["lf-board"] as { readonly example: string }).example;
        const asked = yield* appendEvent(pageDir, {
          kind: "comment",
          author: "user",
          revision: 1,
          text: "Lay the feeder work out on a board.",
        });
        yield* appendEvent(pageDir, {
          kind: "reply",
          author: "agent",
          parent: asked.id,
          responds: asked.id,
          revision: 1,
          text: `Here is the board.\n\n${boardExample}`,
        });
        let moved = yield* appendEvent(pageDir, {
          kind: "action",
          author: "user",
          revision: 1,
          widget: "feeder-board",
          verb: "move",
          detail: { unit: "card-baffle", value: "col-doing", rank: "0i" },
        });

        const readBoth = Effect.gen(function* () {
          const st = yield* readServedState(pageDir);
          const [t] = servedThreads(st.browser);
          return { st, leading: t!.leading };
        });

        const initial = yield* readBoth;
        const [wf0] = initial.st.work.workflows;
        assert.deepStrictEqual(
          [wf0!.input, wf0!.subject, wf0!.state, wf0!.taken_in, wf0!.task],
          [moved.id, { kind: "widget", id: "feeder-board" }, "waiting", false, null],
        );
        assert.deepStrictEqual(initial.st.work.answers, []);
        assert.isNull(initial.leading);

        const delivery = yield* freezeEvents(pageDir, [moved]);
        const [delivEvent] = delivery.batches[0]!.events;
        assert.isFalse("answer" in delivEvent!);

        // Starting the move makes it running without claiming thread attention.
        yield* startItem(pageDir, moved.id, "Rearranging the cards");
        const started = yield* readBoth;
        assert.strictEqual(started.st.work.workflows[0]!.state, "running");
        assert.isNull(started.leading);

        // Moving again supersedes the earlier move.
        moved = yield* appendEvent(pageDir, {
          kind: "action",
          author: "user",
          revision: 1,
          widget: "feeder-board",
          verb: "move",
          detail: { unit: "card-baffle", value: "col-done", rank: "0i" },
        });
        yield* startItem(pageDir, moved.id, "Moving it on");
        const superseded = yield* readBoth;
        assert.deepStrictEqual(
          superseded.st.work.workflows.map((w) => [w.input, w.state]),
          [[moved.id, "running"]],
        );

        // Agent's next turn (even an emoji) takes it in.
        yield* appendEvent(pageDir, {
          kind: "reply",
          author: "agent",
          parent: asked.id,
          emoji: "👍",
        });
        const takenIn = yield* readBoth;
        assert.deepStrictEqual(takenIn.st.work.workflows, []);
        assert.isNull(takenIn.leading);

        // Move after agent resolve still gets a receipt and owes nothing.
        yield* threadSvc.cmdResolve(pageDir, asked.id);
        const later = yield* appendEvent(pageDir, {
          kind: "action",
          author: "user",
          revision: 1,
          widget: "feeder-board",
          verb: "move",
          detail: { unit: "card-heater", value: "col-done", rank: "0i" },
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
        yield* activateSource(dupDir);
        yield* claimForCurrentHarness(dupDir);
        const c1 = yield* appendEvent(dupDir, {
          kind: "comment",
          id: "c1",
          author: "user",
          revision: 1,
          text: "why?",
        });
        yield* startItem(dupDir, "c1", "reading the traces");
        yield* withPageTransaction(dupDir, {}, (tx) => delivery.recordPickup(tx, [c1]));
        yield* appendEvent(dupDir, {
          kind: "reply",
          id: "c2",
          author: "user",
          revision: 1,
          parent: "c1",
          text: "and this?",
        });
        const dupState = yield* readServedState(dupDir);
        assert.deepStrictEqual(
          dupState.work.workflows.map((w) => [w.input, w.state, w.taken_in]),
          [
            ["c1", "running", true],
            ["c2", "waiting", false],
          ],
        );

        // 2. Quiet exact workflow from another session reads stalled/quiet after 20 min.
        const quietDir = yield* makePageDir();
        yield* activateSource(quietDir);
        yield* claimForCurrentHarness(quietDir);
        const comment = yield* appendEvent(quietDir, {
          kind: "comment",
          author: "user",
          revision: 1,
          text: "new input",
        });
        const startTs = yield* localNowIso;
        yield* startItem(quietDir, comment.id, "reading it", {
          session: "other-quiet-session",
          ts: startTs,
        });
        const laterIso = DateTime.formatIsoOffset(
          DateTime.addDuration(parseMoment(startTs)!, Duration.minutes(20)),
        );
        const quietState = yield* readServedState(quietDir, laterIso);
        const [quietWf] = quietState.work.workflows;
        assert.deepStrictEqual([quietWf!.state, quietWf!.reason], ["stalled", "quiet"]);

        // 3. Pickup from an older turn reads stalled/quiet after turn closes and a new turn opens.
        const turnDir = yield* makePageDir();
        yield* activateSource(turnDir);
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
        yield* appendEvent(turnDir, {
          kind: "comment",
          author: "user",
          revision: 1,
          text: "new input",
        });
        const emitted: Array<string> = [];
        const waited = yield* cmdWait(turnDir, {
          emit: (line) =>
            Effect.sync(() => {
              emitted.push(line);
            }),
        });
        assert.strictEqual(waited.exitCode, 0);
        assert.isTrue(emitted.length > 0);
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
        const newTurn =
          newClaim!.session?.turn.kind === "open" ? newClaim!.session.turn.id : null;
        assert.notStrictEqual(newTurn, oldTurn);

        const afterTurn = yield* readServedState(turnDir);
        const [turnWf] = afterTurn.work.workflows;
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
        yield* activateSource(superDir);
        const regionAsked = yield* appendEvent(superDir, {
          kind: "comment",
          author: "agent",
          revision: 1,
          text:
            'Which region?\n\n<lf-options id="region">' +
            '<lf-option id="east" label="East"><strong>East</strong></lf-option>' +
            '<lf-option id="west" label="West"><strong>West</strong></lf-option>' +
            "</lf-options>",
        });
        const chose = yield* appendEvent(superDir, {
          kind: "action",
          author: "user",
          revision: 1,
          widget: "region",
          verb: "choose",
          detail: { value: ["east"] },
          answered: true,
        });
        const newer = yield* sayInThread(
          superDir,
          regionAsked.id,
          "Wait, do not deploy yet.",
        );
        const [superOwed] = owedFromState(
          (yield* cmdPageState(superDir)) as WholePageState,
        );
        assert.deepStrictEqual(
          [superOwed!.input, superOwed!.answer],
          [newer.id, { kind: "reply", parent: newer.id, responds: newer.id }],
        );
        const superRefused = yield* threadSvc
          .postReply(
            superDir,
            { parent: regionAsked.id, responds: chose.id },
            { text: "East noted." },
          )
          .pipe(Effect.flip);
        assertRefusedCode(superRefused, "superseded-reply");
        assert.deepStrictEqual(
          owedFromState((yield* cmdPageState(superDir)) as WholePageState).map(
            (i) => i.input,
          ),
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
          const st = (yield* cmdPageState(dir)) as WholePageState;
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
          yield* threadSvc.postReply(
            dir,
            {
              parent: String(ans!.answer["parent"]),
              responds: String(ans!.answer["responds"]),
            },
            { text: "Filed it." },
          );
          const after = (yield* cmdPageState(dir)) as WholePageState;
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
          const [before] = owedFromState((yield* cmdPageState(dir)) as WholePageState);
          assert.strictEqual(before!.input, message.id);
          if (resolved) {
            yield* threadSvc.cmdResolve(dir, asked.id);
            assert.deepStrictEqual(
              owedFromState((yield* cmdPageState(dir)) as WholePageState),
              [],
            );
          }
          yield* appendEvent(dir, {
            kind: "undo",
            author: "user",
            undoes: changed.id,
            answered: true,
          });
          const [ans] = owedFromState((yield* cmdPageState(dir)) as WholePageState);
          assert.strictEqual(ans!.input, first.id);
          const refused = yield* threadSvc
            .postReply(
              dir,
              {
                parent: String(before!.answer["parent"]),
                responds: String(before!.answer["responds"]),
              },
              { text: "Waiting for approval." },
            )
            .pipe(Effect.flip);
          assertRefusedCode(refused, "superseded-reply");
          yield* threadSvc.postReply(
            dir,
            {
              parent: String(ans!.answer["parent"]),
              responds: String(ans!.answer["responds"]),
            },
            { text: "Filing it once you approve." },
          );
          assert.deepStrictEqual(
            owedFromState((yield* cmdPageState(dir)) as WholePageState),
            [],
          );
        }

        // 4. Undoing an answered pick owes an answer to the pick it brings back.
        const undoAnsDir = yield* makePageDir();
        const undoAsked = yield* offerChoice(undoAnsDir);
        const p1 = yield* chooseOption(undoAnsDir, "file");
        const p2 = yield* chooseOption(undoAnsDir, "skip");
        const [p2Ans] = owedFromState(
          (yield* cmdPageState(undoAnsDir)) as WholePageState,
        );
        assert.strictEqual(p2Ans!.input, p2.id);
        yield* threadSvc.postReply(
          undoAnsDir,
          {
            parent: String(p2Ans!.answer["parent"]),
            responds: String(p2Ans!.answer["responds"]),
          },
          { text: "Leaving it." },
        );
        assert.deepStrictEqual(
          owedFromState((yield* cmdPageState(undoAnsDir)) as WholePageState),
          [],
        );
        yield* appendEvent(undoAnsDir, {
          kind: "undo",
          author: "user",
          undoes: p2.id,
          answered: true,
        });
        const [revived] = owedFromState(
          (yield* cmdPageState(undoAnsDir)) as WholePageState,
        );
        assert.strictEqual(revived!.input, p1.id);
        assert.strictEqual(revived!.answer["parent"], undoAsked.id);

        // 5. Replying to a pick the user took back is refused (`changed-pick` & `only-pick`).
        for (const changed of [true, false]) {
          const dir = yield* makePageDir();
          yield* offerChoice(dir);
          const first = yield* chooseOption(dir, "file");
          const taken = changed ? yield* chooseOption(dir, "skip") : first;
          const [ans] = owedFromState((yield* cmdPageState(dir)) as WholePageState);
          assert.strictEqual(ans!.input, taken.id);
          yield* appendEvent(dir, {
            kind: "undo",
            author: "user",
            undoes: taken.id,
            answered: changed,
          });
          const refused = yield* threadSvc
            .postReply(
              dir,
              {
                parent: String(ans!.answer["parent"]),
                responds: String(ans!.answer["responds"]),
              },
              { text: "Leaving it." },
            )
            .pipe(Effect.flip);
          assertRefusedCode(refused, "superseded-reply");
          assert.deepStrictEqual(
            owedFromState((yield* cmdPageState(dir)) as WholePageState).map(
              (i) => i.input,
            ),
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
          const failed = (yield* cmdPageState(dir)) as WholePageState;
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
          const retried = (yield* cmdPageState(dir)) as WholePageState;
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
        const hooks = yield* Hooks;
        const threadSvc = yield* Thread;

        const pageDir = yield* makePageDir();
        yield* claimForCurrentHarness(pageDir);
        const waitLease = yield* leases.takeLease(
          home.sessionLeasePath(sessionId, "wait"),
        );
        assert.isTrue(Option.isSome(waitLease));

        const activated = yield* activateSource(pageDir);
        assert.isNull(activated.error);
        const asked = yield* appendEvent(pageDir, {
          kind: "comment",
          author: "agent",
          revision: 1,
          text:
            'Which regions?\n\n<lf-options id="regions" multiple>' +
            '<lf-option id="east" label="East"><strong>East</strong></lf-option>' +
            '<lf-option id="west" label="West"><strong>West</strong></lf-option>' +
            "</lf-options>",
        });
        yield* appendEvent(pageDir, {
          kind: "action",
          author: "user",
          revision: 1,
          widget: "regions",
          verb: "choose",
          detail: { value: ["east"] },
          answered: false,
        });

        const selecting = (yield* cmdPageState(pageDir)) as WholePageState;
        assert.deepStrictEqual(questionsOnUser(selecting), ["regions"]);
        assert.deepStrictEqual(owedFromState(selecting), []);
        assert.deepStrictEqual(selecting.workflows, []);
        assert.deepStrictEqual(unacknowledged(yield* readEvents(pageDir), 0), []);

        const stopLines1: Array<string> = [];
        yield* hooks.cmdHook(
          "pi",
          { hook_event_name: "Stop", session_id: sessionId },
          {
            emit: (line) =>
              Effect.sync(() => {
                stopLines1.push(line);
              }),
          },
        );
        assert.deepStrictEqual(stopLines1, []);

        let answered = yield* appendEvent(pageDir, {
          kind: "action",
          author: "user",
          revision: 1,
          widget: "regions",
          verb: "answer",
          detail: {},
          answered: true,
        });
        const completed = (yield* cmdPageState(pageDir)) as WholePageState;
        assert.deepStrictEqual(questionsOnUser(completed), []);
        assert.deepStrictEqual(
          owedFromState(completed).map((i) => i.input),
          [answered.id],
        );

        yield* sessions.promptTurn(sessionId);
        const pending = unacknowledged(yield* readEvents(pageDir), 0);
        const payload = yield* freezeEvents(pageDir, pending);
        yield* delivery.receiveDelivery(payload);

        const stopLines2: Array<string> = [];
        yield* hooks.cmdHook(
          "pi",
          { hook_event_name: "Stop", session_id: sessionId },
          {
            emit: (line) =>
              Effect.sync(() => {
                stopLines2.push(line);
              }),
          },
        );
        assert.strictEqual(stopLines2.length, 1);
        const blocked = JSON.parse(stopLines2[0]!) as {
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
        const resumed = (yield* cmdPageState(pageDir)) as WholePageState;
        assert.deepStrictEqual(questionsOnUser(resumed), ["regions"]);
        assert.deepStrictEqual(owedFromState(resumed), []);

        answered = yield* appendEvent(pageDir, {
          kind: "action",
          author: "user",
          revision: 1,
          widget: "regions",
          verb: "answer",
          detail: {},
          answered: true,
        });
        assert.deepStrictEqual(
          owedFromState((yield* cmdPageState(pageDir)) as WholePageState).map(
            (i) => i.input,
          ),
          [answered.id],
        );
        yield* threadSvc.postReply(
          pageDir,
          { parent: asked.id, responds: answered.id },
          { text: "East noted." },
        );
        assert.deepStrictEqual(
          owedFromState((yield* cmdPageState(pageDir)) as WholePageState),
          [],
        );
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
        yield* activateAndStamp(reactDir);
        const question = yield* threadSvc.cmdComment(reactDir, "Forty?", {
          question: true,
        });
        const beforeState = yield* readServedState(reactDir);
        const [beforeThread] = servedThreads(beforeState.browser);
        const [askedOb] = servedThreadQuestions(beforeState.browser).user;
        assert.strictEqual(askedOb!.message, question.id);
        assert.strictEqual(beforeThread!.leading, askedOb!.id);

        const nod = yield* appendEvent(reactDir, {
          kind: "reply",
          author: "user",
          parent: question.id,
          emoji: "👍",
        });
        const afterNod = yield* readServedState(reactDir);
        assert.deepStrictEqual(servedThreadQuestions(afterNod.browser).user, []);
        assert.isNull(servedThreads(afterNod.browser)[0]!.leading);
        assert.deepStrictEqual(
          owedFromState((yield* cmdPageState(reactDir)) as WholePageState).map(
            (i) => i.input,
          ),
          [nod.id],
        );

        const settled = yield* threadSvc.postReply(
          reactDir,
          { parent: nod.id, responds: nod.id },
          { noReply: true },
        );
        assert.strictEqual(settled.no_reply, true);
        const quietState = yield* readServedState(reactDir);
        const [quietThread] = servedThreads(quietState.browser);
        assert.isNull(quietThread!.leading);
        assert.isTrue(quietThread!.msgs.every((m) => m.id !== settled.id));
        assert.deepStrictEqual(quietThread!.unread, {});

        // 2. Quiet --no-reply clears earlier ephemeral progress (`completed_by: null`).
        const ephDir = yield* makePageDir();
        yield* activateSource(ephDir);
        const root = yield* appendEvent(ephDir, {
          kind: "comment",
          author: "user",
          revision: 1,
          text: "Thanks!",
        });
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
        yield* activateSource(lifeDir);
        const emojiRoot = yield* appendEvent(lifeDir, {
          kind: "comment",
          author: "user",
          revision: 1,
          emoji: "👍",
          anchor: { element: null, quote: "Ship dark" },
        });
        const ref = answerRef(lifeDir, emojiRoot.id, null);
        const cliRes = yield* runMainCli(["thread", "reply", ref, "--no-reply"], {
          env: claudeEnv("wf-no-reply-cli-1"),
        });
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

        // Repeating --no-reply refuses with `no-reply-nothing-owed`.
        const repeatErr = yield* threadSvc
          .postReply(
            lifeDir,
            { parent: emojiRoot.id, responds: emojiRoot.id },
            { noReply: true },
          )
          .pipe(Effect.flip);
        assertRefusedCode(repeatErr, "no-reply-nothing-owed");

        // A `no_reply` id is never a valid reply parent (`unknown-parent`).
        const badParentErr = yield* threadSvc
          .postReply(lifeDir, { parent: cliSettled.id }, { text: "Follow-up." })
          .pipe(Effect.flip);
        assertEventRefusedCode(badParentErr, "unknown-parent");

        // History omits quiet settlements.
        const lifeEvents = yield* readEvents(lifeDir);
        const historyRows = logHistory(
          lifeEvents,
          buildThreads(lifeEvents, new Map()),
          threadNames(lifeEvents),
          new Map(),
        );
        assert.isFalse(historyRows.some((row) => row.id === cliSettled.id));

        // Undoing the root removes the thread cleanly with no ghost.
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
      yield* activateSource(pageDir);
      yield* claimForCurrentHarness(pageDir);

      const leadingOf = (threadId: string) =>
        readServedState(pageDir).pipe(
          Effect.map(
            (st) => servedThreads(st.browser).find((t) => t.id === threadId)!.leading,
          ),
        );

      // 1. Standalone waiting reaction chip -> quiet (null), then running via ephemeral -> surfaces.
      const t1 = yield* appendEvent(pageDir, {
        kind: "comment",
        author: "agent",
        revision: 1,
        text: "Shipped it.",
      });
      const chip1 = yield* appendEvent(pageDir, {
        kind: "reply",
        author: "user",
        parent: t1.id,
        emoji: "👍",
      });
      assert.isNull(yield* leadingOf(t1.id));

      yield* sessions.promptTurn(sessionId);
      yield* threadSvc.postReply(
        pageDir,
        { parent: chip1.id, responds: chip1.id },
        { text: "Checking follow-up.", ephemeral: true },
      );
      assert.strictEqual(yield* leadingOf(t1.id), chip1.id);

      // 2. Unanswered text + reaction chip in same batch -> NOT quiet.
      const t2 = yield* appendEvent(pageDir, {
        kind: "comment",
        author: "agent",
        revision: 1,
        text: "Ready?",
      });
      yield* appendEvent(pageDir, {
        kind: "reply",
        author: "user",
        parent: t2.id,
        text: "One tweak.",
      });
      const chip2 = yield* appendEvent(pageDir, {
        kind: "reply",
        author: "user",
        parent: t2.id,
        emoji: "👍",
      });
      assert.strictEqual(yield* leadingOf(t2.id), chip2.id);

      // 3. Open --task + waiting reaction chip -> falls through to the --task.
      const t3 = yield* appendEvent(pageDir, {
        kind: "comment",
        author: "user",
        revision: 1,
        text: "Rebuild it.",
      });
      const todoReply = yield* threadSvc.postReply(
        pageDir,
        { parent: t3.id, responds: t3.id },
        { text: "On it.", task: { title: "Rebuild the banner" } },
      );
      yield* appendEvent(pageDir, {
        kind: "reply",
        author: "user",
        parent: todoReply.id,
        emoji: "👍",
      });
      assert.strictEqual(yield* leadingOf(t3.id), todoReply.id);

      // 4. Owed thread-widget pick + waiting reaction chip -> NOT quiet.
      const t4 = yield* appendEvent(pageDir, {
        kind: "comment",
        author: "agent",
        revision: 1,
        text:
          'Ship it?\n\n<lf-options id="ship-choice">' +
          '<lf-option id="ship-yes" label="Yes"><strong>Yes</strong></lf-option>' +
          '<lf-option id="ship-no" label="No"><strong>No</strong></lf-option>' +
          "</lf-options>",
      });
      yield* appendEvent(pageDir, {
        kind: "action",
        author: "user",
        revision: 1,
        widget: "ship-choice",
        verb: "choose",
        detail: { value: ["ship-yes"] },
        answered: true,
      });
      const chip4 = yield* appendEvent(pageDir, {
        kind: "reply",
        author: "user",
        parent: t4.id,
        emoji: "👍",
      });
      assert.strictEqual(yield* leadingOf(t4.id), chip4.id);
    }).pipe(
      Effect.scoped,
      Effect.provide(makeAgentsLayer(claudeEnv("wf-reaction-chips-1"))),
    ),
  );

  it.live(
    "admitted picks match fresh folds, pageWork reuses folds across stateFor/pageListing, and refused writes leave nothing in kept fold",
    () =>
      Effect.gen(function* () {
        const presence = yield* Presence;

        // 1. Admitted picks (`asking` vs `settled`) via `acceptEvent` + `makeLivePageSource`.
        for (const [group, expectedAttention] of [
          ['<lf-options id="choice">', true],
          ['<lf-options id="choice" settled>', false],
        ] as const) {
          const dir = yield* makePageDir(BASE_PAGE.replace(PAGE_GROUP, group));
          yield* activateAndStamp(dir);
          const source = yield* makeLivePageSource(dir);
          yield* source.stateFor(undefined);

          let latestState: Record<string, unknown> | undefined;
          for (const [idx, option] of (
            ["backfill-first", "flag-first"] as const
          ).entries()) {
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

            // `stateFor` followed by `pageListing` shares the kept `pageWork` fold without re-folding `readDocument`.
            const state = yield* source.stateFor(undefined);
            const events = yield* readEvents(dir);
            const loaded = yield* (yield* RevisionCache).load(dir, 1, events);
            const spy = vi.spyOn(loaded.reading, "decidedPassages");
            try {
              yield* source.pageListing;
              assert.strictEqual(spy.mock.calls.length, 0);
            } finally {
              spy.mockRestore();
            }
            latestState = state as unknown as Record<string, unknown>;
          }

          // Compare against a completely fresh `PageSource` (modulo `now` and `taken`).
          const freshSource = yield* makeLivePageSource(dir);
          const freshState = (yield* freshSource.stateFor(
            undefined,
          )) as unknown as Record<string, unknown>;
          const stripClock = (s: Record<string, unknown>) => {
            const { now: _now, taken: _taken, ...rest } = s;
            return rest;
          };
          assert.deepStrictEqual(stripClock(latestState!), stripClock(freshState));
        }

        // 2. Direct `pageWork` cache invalidation when newest event content changes at same id/length.
        const reg = yield* loadComposedRegistry([]);
        const reading = createSourceReading(parseSourceDocument(BASE_PAGE), reg);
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
        const falseEv = { ...trueEv, attention: false };
        const w1 = pageWork([baseEv, trueEv], reading, 1);
        const w1Again = pageWork([baseEv, { ...trueEv }], reading, 1);
        assert.strictEqual(w1Again, w1);
        const w2 = pageWork([baseEv, falseEv], reading, 1);
        assert.notStrictEqual(w2, w1);
        assert.strictEqual(w2.events[1]?.attention, false);

        // 3. Refused multi-event write leaves nothing in the kept fold.
        const refusedDir = yield* makePageDir();
        yield* activateAndStamp(refusedDir);
        const ownTask = {
          kind: "task",
          author: "agent",
          agent: "Claude",
          session: "task-test",
          subject: { kind: "page" },
          title: "Add a glossary",
        };
        const openTasks = yield* withPageTransaction(refusedDir, {}, (tx) =>
          Effect.gen(function* () {
            const err = yield* tx
              .appendAllAdmitted([ownTask, { ...ownTask, parent_task: "none" }])
              .pipe(Effect.flip);
            assertEventRefusedCode(err, "unknown-parent-task");
            const { work } = yield* presence.readWork(refusedDir, tx.events);
            return work.durable.log.openOwnTasks;
          }),
        );
        assert.deepStrictEqual(openTasks, []);
      }).pipe(Effect.scoped, Effect.provide(makeServingLayer())),
  );
});
