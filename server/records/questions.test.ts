/**
 * Contract tests for page & thread question inventories, canonical values,
 * revision/restatement survival, task gates, discussion attribution, listing
 * rows, and form-submitting widget questions (`server/records/questions.ts`,
 * `server/serving/served-page.ts`, `server/serving/listing-publisher.ts`,
 * `server/source/reading.ts`).
 *
 * `tests/name_cases.json` and `tests/exhibit_cases.json` are already covered
 * in `server/source/cross-runtime-fixtures.test.ts`.
 */
import { BunServices } from "@effect/platform-bun";
import { assert, layer } from "@effect/vitest";
import { Context, Effect, Layer, Path, Result } from "effect";
import type {
  ServedBrowser,
  ServedQuestion,
  ServedThread,
  ServedView,
} from "../../browser/types/contract";
import type { PagePresence } from "../agents/presence";
import {
  questionRows as listingQuestionRows,
  unreadThreadHeaders,
} from "../serving/listing-publisher";
import { buildBrowserState } from "../serving/served-page";
import { type SourceDocument, parseSourceDocument } from "../source/html";
import {
  LAYER_FILE,
  composePageFromSnapshots,
  readLayerPackages,
} from "../source/layer";
import {
  type SourceReading,
  askingIds,
  createSourceReading,
  questionSources,
} from "../source/reading";
import {
  type ComposedRegistry,
  EMPTY_COMPOSED_REGISTRY,
  type RegistryObject,
} from "../source/registry";
import { pluginRoot } from "../storage/files";
import { workState } from "./activity";
import { admitEvent, createMemoryPageView } from "./admission";
import { type EventRecord, toEventRecord } from "./events";
import { pageReading, replaced } from "./projection";
import { answered, collection } from "./standing";

const NOW = "2026-09-19T12:00:00+00:00";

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

interface TestRegistriesValue {
  readonly defaultLayer: ComposedRegistry;
  readonly playgroundLayer: ComposedRegistry;
}

class TestRegistries extends Context.Service<TestRegistries, TestRegistriesValue>()(
  "test/QuestionsRegistries",
) {
  static readonly layer: Layer.Layer<TestRegistries> = Layer.effect(
    TestRegistries,
    Effect.gen(function* () {
      const pathService = yield* Path.Path;
      const root = yield* pluginRoot();
      const load = (packageNames: ReadonlyArray<string>) =>
        Effect.gen(function* () {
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
      return {
        defaultLayer: yield* load([]),
        playgroundLayer: yield* load(["playground"]),
      };
    }),
  ).pipe(Layer.provide(BunServices.layer), Layer.orDie);
}

const leafPage = (title: string, body: string): string =>
  `<!doctype html><html lang="en"><head><title>${title}</title></head>` +
  `<body><main class="layout-column">${body}</main></body></html>`;

const optionsMarkup = (attrs = "", idPrefix = ""): string =>
  `<lf-options id="${idPrefix}choice"${attrs ? ` ${attrs}` : ""}>` +
  `<lf-option id="${idPrefix}a">A</lf-option>` +
  `<lf-option id="${idPrefix}b">B</lf-option>` +
  `</lf-options>`;

const optionsPage = (attrs = "", context?: string): string => {
  let content = optionsMarkup(attrs);
  if (context !== undefined) {
    content = `<lf-group id="${context}" label="Which route?"><h2 id="${context}-h">Which route?</h2>${content}</lf-group>`;
  }
  return leafPage("Questions", content);
};

const foldEvents = (
  defaultLayer: ComposedRegistry,
  documents: string | Readonly<Record<number, string>>,
  commands: ReadonlyArray<Readonly<Record<string, unknown>>> = [],
  options?: { readonly registry?: ComposedRegistry },
): {
  readonly events: ReadonlyArray<EventRecord>;
  readonly readings: Map<number, SourceReading>;
  readonly activeRevision: number;
  readonly registry: ComposedRegistry;
} => {
  const entries: ReadonlyArray<readonly [number, string]> =
    typeof documents === "string"
      ? [[1, documents]]
      : Object.entries(documents).map(([rev, html]) => [Number(rev), html]);
  const parsed = new Map<number, SourceDocument>(
    entries.map(([rev, html]) => [rev, parseSourceDocument(html)]),
  );
  const sortedRevs = [...parsed.keys()].sort((a, b) => a - b);
  const registry: ComposedRegistry = {
    ...(options?.registry ?? defaultLayer),
    $layer: { packages: [], identity: "0".repeat(16) },
  };
  const view = createMemoryPageView({
    revisions: new Map(
      sortedRevs.map((rev) => [rev, { document: parsed.get(rev)!, registry }]),
    ),
  });
  const kinds = registry.$events.kinds;
  const log: Array<EventRecord> = [];
  const pending = sortedRevs.slice(1);

  const activate = (through: number): void => {
    while (pending.length > 0 && pending[0]! <= through) {
      const rev = pending.shift()!;
      const previous = sortedRevs.findLast((r) => r < rev)!;
      log.push(
        toEventRecord({
          id: `r${rev}`,
          seq: log.length + 1,
          ts: NOW,
          author: "page",
          kind: "activation",
          attention: false,
          revision: rev,
          activation: `r${rev}-${"0".repeat(16)}`,
          replaced: replaced(
            pageReading(
              createSourceReading(parsed.get(previous)!, registry),
              log,
              previous,
            ),
            createSourceReading(parsed.get(rev)!, registry),
          ),
        }),
      );
    }
  };

  for (let i = 0; i < commands.length; i++) {
    const command = commands[i]!;
    const kind = typeof command["kind"] === "string" ? command["kind"] : "";
    const props = (kinds[kind]?.record?.["properties"] ?? {}) as Record<
      string,
      unknown
    >;
    activate(typeof command["revision"] === "number" ? command["revision"] : 1);
    const stamped: Record<string, unknown> = {
      id: `e${i + 1}`,
      ts: NOW,
      author: "user",
      ...(Object.hasOwn(props, "revision") ? { revision: 1 } : {}),
      ...command,
    };
    const admitted = admitEvent(view, log, stamped, { now: NOW });
    if (Result.isFailure(admitted)) {
      throw new Error(
        `Command ${i + 1} refused (${admitted.failure.finding.code}): ${admitted.failure.message}`,
      );
    }
    log.push(admitted.success);
  }

  const activeRevision = sortedRevs[sortedRevs.length - 1]!;
  activate(activeRevision);
  const readings = new Map<number, SourceReading>(
    sortedRevs.map((rev) => [rev, createSourceReading(parsed.get(rev)!, registry)]),
  );
  return { events: log, readings, activeRevision, registry };
};

const foldReading = (
  defaultLayer: ComposedRegistry,
  documents: string | Readonly<Record<number, string>>,
  commands: ReadonlyArray<Readonly<Record<string, unknown>>> = [],
  options?: {
    readonly registry?: ComposedRegistry;
    readonly viewRevision?: number;
  },
): ServedBrowser => {
  const { events, readings, activeRevision } = foldEvents(
    defaultLayer,
    documents,
    commands,
    options,
  );
  const work = workState(
    "page",
    events,
    readings.get(activeRevision)!,
    activeRevision,
    UNCLAIMED,
    NOW,
  );
  const wanted = new Set<number>([activeRevision]);
  if (options?.viewRevision !== undefined) wanted.add(options.viewRevision);
  return buildBrowserState(readings, events, activeRevision, wanted, work);
};

const viewOf = (browser: ServedBrowser, revision = 1): ServedView =>
  browser.views[String(revision)]!;

const onlyView = (browser: ServedBrowser): ServedView => {
  const views = Object.values(browser.views);
  assert.strictEqual(views.length, 1);
  return views[0]!;
};

const pageQuestions = (browser: ServedBrowser, revision = 1) =>
  collection(viewOf(browser, revision).questions.filter((q) => q.thread === null));

const threadQuestions = (browser: ServedBrowser) =>
  collection(onlyView(browser).questions.filter((q) => q.thread !== null));

const threadsById = (browser: ServedBrowser): ReadonlyMap<string, ServedThread> =>
  new Map(onlyView(browser).thread.threads.map((t) => [t.id, t]));

const lists = (
  browser: ServedBrowser,
): readonly [
  questions: ReadonlyArray<string>,
  tasks: ReadonlyArray<string>,
  agentQuestions: ReadonlyArray<string>,
] => {
  const view = viewOf(browser, 1);
  return [
    view.work_lists.questions.map((row) => row.id).sort(),
    view.work_lists.tasks.map((row) => row.id).sort(),
    view.questions
      .filter((item) => item.state === "waiting" && item.next_actor === "agent")
      .map((item) => item.id)
      .sort(),
  ];
};

const answeredInWords = (
  ...later: ReadonlyArray<Readonly<Record<string, unknown>>>
): ReadonlyArray<Readonly<Record<string, unknown>>> => [
  { kind: "comment", id: "t", author: "user", text: "Schedule it." },
  {
    kind: "reply",
    id: "asking",
    author: "agent",
    parent: "t",
    responds: "t",
    text: "Weekly or daily?",
    question: true,
  },
  ...later,
];

const reopenedInWords = (
  ...later: ReadonlyArray<Readonly<Record<string, unknown>>>
): ReadonlyArray<Readonly<Record<string, unknown>>> =>
  answeredInWords(
    {
      kind: "reply",
      id: "r",
      author: "user",
      parent: "t",
      text: "What's the difference?",
    },
    {
      kind: "reply",
      id: "again",
      author: "agent",
      parent: "r",
      responds: "r",
      text: "Daily costs more. Weekly or daily?",
      question: ["message:asking"],
    },
    ...later,
  );

const FRAMED = leafPage(
  "Questions",
  '<p id="intro">Context.</p><section id="case"><p>Two weeks of work.</p>' +
    '<lf-group id="frame" label="Two routes"><h2 id="head">Two routes</h2><div id="first">' +
    optionsMarkup() +
    "</div>" +
    optionsMarkup("", "y-") +
    optionsMarkup("settled", "shown-") +
    "</lf-group></section>",
);

const signoffRegistry = (defaultLayer: ComposedRegistry): ComposedRegistry => ({
  ...structuredClone(defaultLayer),
  "lf-signoff": {
    attributes: { required: ["id"] },
    content: "members",
    verbs: {
      decide: {
        unit: "step",
        detail: {
          type: "object",
          properties: {
            step: { type: "string" },
            outcome: { enum: ["signed", "returned"] },
          },
          required: ["step", "outcome"],
          additionalProperties: false,
        },
      },
    },
    awaits: { value: "decide" },
  },
  "lf-signoff-step": {
    attributes: { required: ["id"] },
    content: "markup",
    owners: ["lf-signoff"],
  },
});

const signoffPage = (
  steps: ReadonlyArray<string>,
  restated: ReadonlyArray<string> = [],
): string =>
  leafPage(
    "Release",
    '<lf-signoff id="release">' +
      steps
        .map(
          (step) =>
            `<lf-signoff-step id="${step}"${restated.includes(step) ? " restated" : ""}>${step}</lf-signoff-step>`,
        )
        .join("") +
      "</lf-signoff>",
  );

const decided = (
  step: string,
  isAnswered: boolean,
  outcome: "signed" | "returned" = "signed",
): Readonly<Record<string, unknown>> => ({
  kind: "action",
  widget: "release",
  verb: "decide",
  detail: { step, outcome },
  answered: isAnswered,
});

const valueAskRegistry = (
  defaultLayer: ComposedRegistry,
  attr: string,
  valueType: "boolean" | ReadonlyArray<string> = "boolean",
): ComposedRegistry => ({
  ...structuredClone(defaultLayer),
  "lf-value-ask": {
    attributes: {
      properties: {
        active: { type: "boolean" },
        value: { type: valueType },
        chosen: { type: "boolean" },
      },
      required: ["id"],
    },
    content: "none",
    awaits: {
      when: { active: [true] },
      value: "set",
    },
    verbs: {
      set: { unit: "widget", record: { kind: "value", attr } },
    },
  },
});

layer(TestRegistries.layer)("records/questions", (it) => {
  it.effect(
    "context changes prompt target without changing question identity or value",
    () =>
      Effect.gen(function* () {
        const { defaultLayer } = yield* TestRegistries;
        const browser = foldReading(
          defaultLayer,
          { 1: optionsPage(), 2: optionsPage("", "evidence") },
          [
            {
              kind: "action",
              widget: "choice",
              verb: "choose",
              detail: { value: ["a"] },
              answered: true,
            },
          ],
        );
        const [item] = pageQuestions(browser, 2).all;
        assert.isDefined(item);
        assert.deepStrictEqual(
          [item!.id, item!.source.id],
          ["widget:choice", "choice"],
        );
        assert.deepStrictEqual(item!.prompt, {
          text: "Which route?",
          target: "evidence",
        });
        assert.deepStrictEqual(item!.answer?.value, ["a"]);
        assert.isTrue(answered(item!));
      }),
  );

  it.effect("a decision is independent and survives revision until restated", () =>
    Effect.gen(function* () {
      const { defaultLayer } = yield* TestRegistries;
      const permit =
        '<lf-options id="permit"><lf-option id="publish">Publish</lf-option>' +
        '<lf-option id="hold">Keep it private</lf-option></lf-options>';
      const doc = leafPage("Permission", permit + optionsMarkup());
      const approved = {
        kind: "action",
        id: "approval",
        widget: "permit",
        verb: "choose",
        detail: { value: ["publish"] },
        answered: true,
      };
      const initial = foldReading(defaultLayer, doc, [approved]);
      const initialItems = new Map(pageQuestions(initial).all.map((q) => [q.id, q]));
      assert.isTrue(answered(initialItems.get("widget:permit")!));
      assert.strictEqual(
        initialItems.get("widget:permit")?.answer?.event?.id,
        "approval",
      );
      assert.strictEqual(initialItems.get("widget:choice")?.state, "waiting");
      assert.isTrue(
        viewOf(initial, 1).work_lists.tasks.some((item) => item.id === "approval"),
      );

      // Explicit `task_status` `done` settles the agent's update while the log keeps the pick.
      const revised = doc.replace("Permission", "Permission and progress");
      const stamp = {
        kind: "version",
        author: "agent",
        version: 1,
        revision: 2,
        text: "Published the report.",
      };
      const settled = {
        kind: "task_status",
        author: "agent",
        item: "approval",
        state: "done",
      };
      const doneState = foldReading(defaultLayer, { 1: doc, 2: revised }, [
        approved,
        stamp,
        settled,
      ]);
      const doneItems = new Map(pageQuestions(doneState, 2).all.map((q) => [q.id, q]));
      assert.isTrue(answered(doneItems.get("widget:permit")!));
      assert.deepStrictEqual(viewOf(doneState, 2).work_lists.tasks, []);

      // Undo reopens the decision.
      const undone = foldReading(defaultLayer, doc, [
        approved,
        { kind: "undo", undoes: "approval", answered: false },
      ]);
      const undoneItems = new Map(pageQuestions(undone).all.map((q) => [q.id, q]));
      assert.strictEqual(undoneItems.get("widget:permit")?.state, "waiting");

      // Restating asks again, so the new version carries no pick.
      const changed = doc.replace('id="permit"', 'id="permit" restated');
      const restated = foldReading(defaultLayer, { 1: doc, 2: changed }, [
        approved,
        { ...stamp, restated: ["permit"] },
      ]);
      const restatedItems = new Map(
        pageQuestions(restated, 2).all.map((q) => [q.id, q]),
      );
      assert.strictEqual(restatedItems.get("widget:permit")?.state, "waiting");
    }),
  );

  it.effect(
    "questions name their exact owning message without conflating thread identity",
    () =>
      Effect.gen(function* () {
        const { defaultLayer } = yield* TestRegistries;
        const browser = foldReading(defaultLayer, optionsPage(), [
          {
            kind: "version",
            id: "stamp",
            author: "agent",
            version: 1,
            text: "Ready",
          },
          {
            kind: "comment",
            id: "thread",
            author: "agent",
            text: `Choose the first route.\n\n${optionsMarkup("", "root-")}`,
          },
          {
            kind: "reply",
            id: "later",
            author: "agent",
            parent: "thread",
            text: `Choose the later route too.\n\n${optionsMarkup("", "later-")}`,
          },
          {
            kind: "comment",
            id: "prompt",
            author: "agent",
            text: "Is this useful?",
            question: true,
          },
        ]);
        const inventory = Object.fromEntries(
          [...pageQuestions(browser).all, ...threadQuestions(browser).all].map((q) => [
            q.id,
            [q.thread, q.message],
          ]),
        );
        assert.deepStrictEqual(inventory, {
          "widget:choice": [null, null],
          "widget:root-choice": ["thread", "thread"],
          "widget:later-choice": ["thread", "later"],
          "message:prompt": ["prompt", "prompt"],
        });
      }),
  );

  it.effect("an edit moves what its message asks", () =>
    Effect.gen(function* () {
      const { defaultLayer } = yield* TestRegistries;
      const browser = foldReading(defaultLayer, optionsPage(), [
        {
          kind: "comment",
          id: "thread",
          author: "agent",
          text: `Choose a route.\n\n${optionsMarkup("", "root-")}`,
        },
        { kind: "comment", id: "plain", author: "agent", text: "Which store?" },
        {
          kind: "edit",
          id: "withdraw",
          author: "agent",
          agent: "Claude",
          session: "s1",
          message: "thread",
          text: "Withdrawn: the later thread asks instead.",
        },
        {
          kind: "edit",
          id: "ask",
          author: "agent",
          agent: "Claude",
          session: "s1",
          message: "plain",
          text: `Which store?\n\n${optionsMarkup("", "store-")}`,
        },
      ]);
      const asked = Object.fromEntries(
        threadQuestions(browser).all.map((q) => [q.id, q.message]),
      );
      assert.deepStrictEqual(asked, { "widget:store-choice": "plain" });
      const drawn = Object.fromEntries(
        [...threadsById(browser).values()].flatMap((thread) =>
          thread.msgs.map((message) => [message.id, message.html === true]),
        ),
      );
      assert.deepStrictEqual(drawn, { thread: false, plain: true });
    }),
  );

  it.effect(
    "partial and completed empty values are distinct from no answer and undo reopens",
    () =>
      Effect.gen(function* () {
        const { defaultLayer } = yield* TestRegistries;
        const doc = optionsPage("multiple");
        const [initial] = pageQuestions(foldReading(defaultLayer, doc)).all;
        assert.isNull(initial!.answer);

        const events: Array<Readonly<Record<string, unknown>>> = [
          {
            kind: "action",
            widget: "choice",
            verb: "choose",
            detail: { value: [] },
            answered: false,
          },
        ];
        const [partial] = pageQuestions(foldReading(defaultLayer, doc, events)).all;
        assert.deepStrictEqual(
          [partial!.state, partial!.answer?.value],
          ["waiting", []],
        );

        events.push({
          kind: "action",
          widget: "choice",
          verb: "answer",
          detail: {},
          answered: true,
        });
        const [completed] = pageQuestions(foldReading(defaultLayer, doc, events)).all;
        assert.isTrue(answered(completed!));
        assert.deepStrictEqual(completed!.answer?.value, []);
        assert.strictEqual(completed!.answer?.event?.id, "e2");

        events.push({ kind: "undo", undoes: "e2", answered: false });
        const [reopened] = pageQuestions(foldReading(defaultLayer, doc, events)).all;
        assert.deepStrictEqual(
          [reopened!.state, reopened!.answer?.value],
          ["waiting", []],
        );
      }),
  );

  it.effect(
    "a widget never asked is absent, one that stops asking withdraws, and an earlier exhibit never asked",
    () =>
      Effect.gen(function* () {
        const { defaultLayer } = yield* TestRegistries;
        assert.deepStrictEqual(
          pageQuestions(foldReading(defaultLayer, optionsPage("settled"))).all,
          [],
        );

        const [withdrawn] = pageQuestions(
          foldReading(defaultLayer, { 1: optionsPage(), 2: optionsPage("settled") }),
          2,
        ).all;
        assert.deepStrictEqual(
          [
            withdrawn!.state,
            withdrawn!.outcome,
            withdrawn!.answer,
            withdrawn!.next_actor,
          ],
          ["ended", "dropped", null, null],
        );

        const restating = {
          kind: "version",
          author: "agent",
          version: 1,
          revision: 2,
          text: "Reworded the question.",
          restated: ["choice"],
        };
        assert.deepStrictEqual(
          pageQuestions(
            foldReading(
              defaultLayer,
              { 1: optionsPage(), 2: optionsPage("settled restated") },
              [restating],
            ),
            2,
          ).all,
          [],
        );

        // Outlives a version that drops its widget, then returns settled.
        const gone = leafPage("Questions", "<p>Elsewhere.</p>");
        const [outlived] = pageQuestions(
          foldReading(defaultLayer, {
            1: optionsPage(),
            2: gone,
            3: optionsPage("settled"),
          }),
          3,
        ).all;
        assert.deepStrictEqual(
          [outlived!.id, outlived!.state, outlived!.outcome],
          ["widget:choice", "ended", "dropped"],
        );

        // Shown inside an exhibit in r1 never asked.
        const shown = leafPage(
          "Questions",
          `<lf-sample id="kit" label="Kit">${optionsMarkup()}</lf-sample>`,
        );
        assert.deepStrictEqual(
          pageQuestions(
            foldReading(defaultLayer, { 1: shown, 2: optionsPage("settled") }),
            2,
          ).all,
          [],
        );
      }),
  );

  it.effect("a view reads what earlier versions asked from the log", () =>
    Effect.gen(function* () {
      const { defaultLayer } = yield* TestRegistries;
      const readings = new Map<number, SourceReading>(
        [1, 2, 3, 4].map((rev) => [
          rev,
          createSourceReading(
            parseSourceDocument(optionsPage(rev === 2 ? "" : "settled")),
            defaultLayer,
          ),
        ]),
      );
      const events: ReadonlyArray<EventRecord> = [2, 3, 4].map((rev) =>
        toEventRecord({
          id: `r${rev}`,
          seq: rev - 1,
          ts: NOW,
          author: "page",
          kind: "activation",
          attention: false,
          revision: rev,
          activation: `r${rev}-${"0".repeat(16)}`,
          replaced: replaced(
            pageReading(readings.get(rev - 1)!, [], rev - 1),
            readings.get(rev)!,
          ),
        }),
      );
      const work = workState("page", events, readings.get(4)!, 4, UNCLAIMED, NOW);
      const browser = buildBrowserState(
        new Map([
          [3, readings.get(3)!],
          [4, readings.get(4)!],
        ]),
        events,
        4,
        new Set([3, 4]),
        work,
      );
      for (const rev of [3, 4]) {
        const [item] = pageQuestions(browser, rev).all;
        assert.deepStrictEqual(
          [item!.id, item!.state, item!.outcome],
          ["widget:choice", "ended", "dropped"],
        );
      }
    }),
  );

  it.effect("a pinned view reads its threads under its own registry", () =>
    Effect.gen(function* () {
      const { defaultLayer } = yield* TestRegistries;
      const earlier = valueAskRegistry(defaultLayer, "value");
      const later = valueAskRegistry(defaultLayer, "chosen");
      const doc = leafPage("Value", '<p id="p">Notes.</p>');
      const { events } = foldEvents(
        defaultLayer,
        doc,
        [
          {
            kind: "comment",
            author: "agent",
            text: 'Ship it?\n\n<lf-value-ask id="typed" active></lf-value-ask>',
          },
          {
            kind: "action",
            widget: "typed",
            verb: "set",
            detail: { value: true },
            answered: true,
          },
        ],
        { registry: later },
      );
      const parsed = parseSourceDocument(doc);
      const readings = new Map<number, SourceReading>([
        [1, createSourceReading(parsed, earlier)],
        [2, createSourceReading(parsed, later)],
      ]);
      const work = workState("page", events, readings.get(2)!, 2, UNCLAIMED, NOW);
      const browser = buildBrowserState(readings, events, 2, new Set([1, 2]), work);

      const read = (rev: number) => {
        const view = viewOf(browser, rev);
        const [thread] = view.thread.threads;
        const [item] = view.questions.filter(
          (q) => q.thread !== null && q.source.kind === "widget",
        );
        return {
          entries: view.thread.projection.entries.map((entry) => entry.event.id),
          question: [item!.id, item!.state, item!.outcome],
          leading: thread!.leading,
          workListQuestions: view.work_lists.questions.map((row) => row.id),
        };
      };

      assert.deepStrictEqual(read(2), {
        entries: [events[1]!.id],
        question: ["widget:typed", "ended", "done"],
        leading: events[1]!.id,
        workListQuestions: [],
      });
      assert.deepStrictEqual(read(1), {
        entries: [],
        question: ["widget:typed", "waiting", null],
        leading: "widget:typed",
        workListQuestions: ["widget:typed"],
      });
    }),
  );

  it.effect("false and 0 are typed answers", () =>
    Effect.gen(function* () {
      const { defaultLayer } = yield* TestRegistries;
      const reg = valueAskRegistry(defaultLayer, "value", ["boolean", "integer"]);
      const doc = leafPage("Value", '<lf-value-ask id="typed" active></lf-value-ask>');
      for (const value of [false, 0] as const) {
        const browser = foldReading(
          defaultLayer,
          doc,
          [
            {
              kind: "action",
              widget: "typed",
              verb: "set",
              detail: { value },
              answered: true,
            },
          ],
          { registry: reg },
        );
        const [item] = pageQuestions(browser).all;
        assert.isTrue(answered(item!));
        assert.strictEqual(item!.answer?.value, value);
      }
    }),
  );

  it.effect("changed value does not reuse an earlier completion event", () =>
    Effect.gen(function* () {
      const { defaultLayer } = yield* TestRegistries;
      const browser = foldReading(defaultLayer, optionsPage("multiple"), [
        {
          kind: "action",
          widget: "choice",
          verb: "choose",
          detail: { value: ["a"] },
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
          kind: "action",
          widget: "choice",
          verb: "choose",
          detail: { value: ["b"] },
          answered: true,
        },
      ]);
      const [item] = pageQuestions(browser).all;
      assert.deepStrictEqual(item!.answer?.value, ["b"]);
      assert.strictEqual(item!.answer?.event?.id, "e3");
    }),
  );

  it.effect("a question in a reply waits on the user until their next message", () =>
    Effect.gen(function* () {
      const { defaultLayer } = yield* TestRegistries;
      const before = foldReading(
        defaultLayer,
        optionsPage("settled"),
        answeredInWords(),
      );
      const [waiting] = threadQuestions(before).all;
      assert.deepStrictEqual(
        [waiting!.id, waiting!.state, waiting!.next_actor],
        ["message:asking", "waiting", "user"],
      );
      assert.strictEqual(waiting!.prompt.text, "Weekly or daily?");

      const after = foldReading(
        defaultLayer,
        optionsPage("settled"),
        answeredInWords({
          kind: "reply",
          id: "r",
          author: "user",
          parent: "t",
          text: "Daily",
        }),
      );
      const [done] = threadQuestions(after).all;
      assert.isTrue(answered(done!));
      assert.isNull(done!.next_actor);
      assert.deepStrictEqual(done!.answer?.value, { text: "Daily" });
      assert.strictEqual(done!.answer?.event?.id, "r");
      assert.deepStrictEqual(lists(after), [[], ["r"], []]);
    }),
  );

  it.effect("a reopened question keeps its id and words and stands on the reply", () =>
    Effect.gen(function* () {
      const { defaultLayer } = yield* TestRegistries;
      const open = foldReading(defaultLayer, optionsPage("settled"), reopenedInWords());
      const [item] = threadQuestions(open).all;
      assert.deepStrictEqual(
        [item!.id, item!.state, item!.next_actor],
        ["message:asking", "waiting", "user"],
      );
      assert.strictEqual(item!.message, "again");
      assert.strictEqual(item!.prompt.text, "Weekly or daily?");
      assert.isNull(item!.answer);
      assert.deepStrictEqual(lists(open)[0], ["message:asking"]);

      const settled = foldReading(
        defaultLayer,
        optionsPage("settled"),
        reopenedInWords({
          kind: "reply",
          id: "settled",
          author: "user",
          parent: "again",
          text: "Weekly",
        }),
      );
      const [done] = threadQuestions(settled).all;
      assert.strictEqual(done!.id, "message:asking");
      assert.isTrue(answered(done!));
      assert.deepStrictEqual(done!.answer?.value, { text: "Weekly" });
    }),
  );

  it.effect(
    "resolve/reopen semantics for message questions and served answered flag",
    () =>
      Effect.gen(function* () {
        const { defaultLayer } = yield* TestRegistries;
        const settledDoc = optionsPage("settled");
        const resolved = { kind: "resolve", id: "first", author: "agent", thread: "t" };
        const later = { kind: "reply", id: "later", author: "user", parent: "t" };
        const again = {
          kind: "reply",
          id: "again",
          author: "agent",
          parent: "t",
          text: "Weekly or daily, after all?",
          question: ["message:asking"],
        };
        for (const [events, actor] of [
          [[resolved], null],
          [[resolved, { ...later, text: "Fix the heading's typo too." }], null],
          [[resolved, again], "user"],
          [[resolved, again, { ...resolved, id: "second" }], null],
        ] as const) {
          const browser = foldReading(
            defaultLayer,
            settledDoc,
            answeredInWords(...events),
          );
          const [item] = threadQuestions(browser).all;
          assert.deepStrictEqual([item!.state, item!.next_actor], ["waiting", actor]);
        }

        // Reopening takes back only closings since the thread last stood open.
        const close = { kind: "resolve", id: "close", author: "user", thread: "t" };
        const reopen = { kind: "reopen", id: "reopen", author: "user", thread: "t" };
        const size = {
          kind: "reply",
          id: "size",
          author: "agent",
          parent: "t",
          text: "Which size?",
          question: true,
        };
        const standing = (
          ...events: ReadonlyArray<Readonly<Record<string, unknown>>>
        ) =>
          Object.fromEntries(
            threadQuestions(
              foldReading(defaultLayer, settledDoc, answeredInWords(...events)),
            ).all.map((q) => [q.id, [q.state, q.next_actor] as const]),
          );

        const waiting = ["waiting", "user"] as const;
        const closed = ["waiting", null] as const;
        assert.deepStrictEqual(standing(close, reopen), { "message:asking": waiting });
        for (const seq of [
          [close, size, { ...close, id: "again" }, reopen],
          [close, size, reopen],
        ] as const) {
          assert.deepStrictEqual(standing(...seq), {
            "message:asking": closed,
            "message:size": waiting,
          });
        }
        assert.deepStrictEqual(standing(close, { ...reopen, author: "agent" }), {
          "message:asking": closed,
        });

        // Served record `answered` distinguishes user words from agent resolve.
        const servedOne = (
          ...laterEvents: ReadonlyArray<Readonly<Record<string, unknown>>>
        ): ServedQuestion =>
          threadQuestions(
            foldReading(defaultLayer, settledDoc, answeredInWords(...laterEvents)),
          ).all[0]!;
        assert.isFalse(servedOne().answered);
        assert.isTrue(
          servedOne({
            kind: "reply",
            id: "said",
            author: "user",
            parent: "asking",
            text: "Weekly",
          }).answered,
        );
        const closedRecord = servedOne({
          kind: "resolve",
          id: "close-it",
          author: "agent",
          thread: "t",
        });
        assert.deepStrictEqual(
          [closedRecord.next_actor, closedRecord.answered],
          [null, false],
        );
      }),
  );

  it.effect(
    "a group stays one question and work_lists merges co-located questions onto one row",
    () =>
      Effect.gen(function* () {
        const { defaultLayer } = yield* TestRegistries;
        const [grouped] = pageQuestions(
          foldReading(defaultLayer, optionsPage("", "frame")),
        ).all;
        assert.deepStrictEqual(
          [grouped!.id, grouped!.prompt.target],
          ["widget:choice", "frame"],
        );

        const doc = leafPage(
          "Questions",
          `<p id="intro">Context.</p><section id="case"><h2>Which route?</h2>${optionsMarkup()}</section>`,
        );
        const asked = (
          thread: string,
          anchor: string,
          ...replies: ReadonlyArray<string>
        ): ReadonlyArray<Readonly<Record<string, unknown>>> => [
          {
            kind: "comment",
            id: thread,
            author: "user",
            text: "Show me.",
            anchor: { element: anchor },
          },
          ...replies.map((id) => ({
            kind: "reply",
            id,
            author: "agent",
            parent: thread,
            responds: thread,
            text: "Try it before choosing.",
            question: true,
          })),
        ];
        const events = [
          ...asked("about", "case", "r1", "r2"),
          ...asked("aside", "intro", "r3"),
        ];
        const rows = (browser: ServedBrowser) =>
          viewOf(browser, 1)
            .work_lists.questions.map((row) => [row.id, [...row.also]] as const)
            .sort((a, b) => a[0].localeCompare(b[0]));

        assert.deepStrictEqual(rows(foldReading(defaultLayer, doc, events)), [
          ["message:r3", []],
          ["widget:choice", ["message:r1", "message:r2"]],
        ]);
        const chosen = {
          kind: "action",
          widget: "choice",
          verb: "choose",
          detail: { value: ["a"] },
          answered: true,
        };
        assert.deepStrictEqual(
          rows(foldReading(defaultLayer, doc, [...events, chosen])),
          [
            ["message:r1", ["message:r2"]],
            ["message:r3", []],
          ],
        );
      }),
  );

  it.effect("a page listing names the rows questions holds and unread threads", () =>
    Effect.gen(function* () {
      const { defaultLayer } = yield* TestRegistries;
      const asked: ReadonlyArray<Readonly<Record<string, unknown>>> = [
        { kind: "comment", id: "t", author: "user", text: "Why poll?" },
        {
          kind: "reply",
          id: "r1",
          author: "agent",
          parent: "t",
          responds: "t",
          text: "Use **5 s** or `30 s`?\n\n- fewer reads\n- fresher",
          question: true,
        },
      ];
      const titled = {
        kind: "thread_title",
        author: "agent",
        thread: "t",
        title: "Poll interval",
        agent: "Claude",
        session: "s1",
      };
      const readReply = {
        kind: "read",
        author: "user",
        messages: [{ message: "r1", version: "r1" }],
      };
      const resolvedThread: ReadonlyArray<Readonly<Record<string, unknown>>> = [
        { kind: "comment", id: "t2", author: "user", text: "Done?" },
        {
          kind: "reply",
          id: "r2",
          author: "agent",
          parent: "t2",
          responds: "t2",
          text: "Yes.",
        },
        { kind: "resolve", author: "user", thread: "t2" },
      ];
      const plain = leafPage("Questions", '<p id="intro">Context.</p>');

      const listingFor = (
        doc: string,
        events: ReadonlyArray<Readonly<Record<string, unknown>>>,
      ) => {
        const view = viewOf(foldReading(defaultLayer, doc, events), 1);
        return {
          questions: listingQuestionRows(view),
          unread: unreadThreadHeaders(view.thread.threads),
        };
      };

      assert.deepStrictEqual(listingFor(optionsPage("", "route"), asked), {
        questions: [
          {
            id: "widget:choice",
            kind: "widget",
            title: "Which route?",
            target: "route",
            thread: null,
          },
          {
            id: "message:r1",
            kind: "message",
            title: null,
            target: null,
            thread: "t",
          },
        ],
        unread: [{ id: "t", title: null, last_unread: "r1" }],
      });

      assert.deepStrictEqual(listingFor(optionsPage("", "route"), [...asked, titled]), {
        questions: [
          {
            id: "widget:choice",
            kind: "widget",
            title: "Which route?",
            target: "route",
            thread: null,
          },
          {
            id: "message:r1",
            kind: "message",
            title: "Poll interval",
            target: null,
            thread: "t",
          },
        ],
        unread: [{ id: "t", title: "Poll interval", last_unread: "r1" }],
      });

      // Read and resolved threads stay out of unread_threads.
      assert.deepStrictEqual(
        listingFor(optionsPage("", "route"), [
          ...asked,
          titled,
          readReply,
          ...resolvedThread,
        ]).unread,
        [],
      );
      assert.deepStrictEqual(listingFor(plain, []), { questions: [], unread: [] });

      const longTitle =
        "Which route should the nightly export take " +
        "past the archive ".repeat(8) +
        "now?";
      const longDoc = optionsPage("", "route").replaceAll("Which route?", longTitle);
      const longListing = listingFor(longDoc, []);
      assert.deepStrictEqual(
        longListing.questions.map((item) => item.title),
        [longTitle],
      );
      assert.deepStrictEqual(longListing.unread, []);
    }),
  );

  it.effect(
    "a comment on a question hands it to the agent by anchor specificity until reply or gate end",
    () =>
      Effect.gen(function* () {
        const { defaultLayer } = yield* TestRegistries;
        const cases: ReadonlyArray<
          readonly [
            label: string,
            anchor: Readonly<Record<string, unknown>>,
            held: ReadonlyArray<string>,
          ]
        > = [
          ["option", { element: "a", quote: "A" }, ["widget:choice"]],
          [
            "name",
            { element: "head", quote: "Two" },
            ["widget:choice", "widget:y-choice"],
          ],
          [
            "display-only",
            { element: "shown-a", quote: "A" },
            ["widget:choice", "widget:y-choice"],
          ],
          ["part", { element: "first" }, ["widget:choice"]],
          ["section", { element: "case" }, ["widget:choice", "widget:y-choice"]],
          ["section-words", { element: "case", quote: "Two weeks" }, []],
          ["section-row", { element: "case", datum: "row-1" }, []],
          ["elsewhere", { element: "intro", quote: "Context" }, []],
        ];
        const items = ["widget:choice", "widget:y-choice"];
        const resolve = { kind: "resolve", author: "user", thread: "c1" };
        const reply = {
          kind: "reply",
          author: "agent",
          parent: "c1",
          responds: "c1",
          text: "It means the first route.",
        };
        const ownTask = { ...reply, id: "p1", task: { title: "Follow up on docs" } };
        const gating = {
          ...reply,
          id: "p2",
          task: {
            title: "Audit first route",
            state: "on_hold",
            waiting_on: "subagent audit",
            gates: ["widget:choice"],
          },
        };
        const end = {
          kind: "task_status",
          author: "agent",
          item: "p2",
          state: "done",
        };

        for (const [label, anchor, held] of cases) {
          const comment = {
            kind: "comment",
            id: "c1",
            author: "user",
            text: "What does this mean?",
            anchor,
          };
          const owed = items.filter((id) => !held.includes(id)).sort();
          assert.deepStrictEqual(
            lists(foldReading(defaultLayer, FRAMED, [comment])),
            [owed, ["c1"], [...held]],
            label,
          );
          assert.deepStrictEqual(
            lists(foldReading(defaultLayer, FRAMED, [comment, resolve])),
            [owed, ["c1"], [...held]],
            `${label} resolved`,
          );
          assert.deepStrictEqual(
            lists(foldReading(defaultLayer, FRAMED, [comment, reply])),
            [items, [], []],
            `${label} replied`,
          );
          assert.deepStrictEqual(
            lists(foldReading(defaultLayer, FRAMED, [comment, ownTask, resolve])),
            [items, ["p1"], []],
            `${label} own-task`,
          );
          const gated = foldReading(defaultLayer, FRAMED, [comment, gating]);
          assert.deepStrictEqual(
            lists(gated),
            [["widget:y-choice"], ["p2"], ["widget:choice"]],
            `${label} gated`,
          );
          const gatedTask = viewOf(gated, 1).tasks.find((t) => t.id === "p2");
          assert.deepStrictEqual(
            gatedTask?.source.kind === "task" ? gatedTask.gates : undefined,
            ["widget:choice"],
          );
          assert.deepStrictEqual(
            lists(foldReading(defaultLayer, FRAMED, [comment, gating, end])),
            [items, [], []],
            `${label} gate-ended`,
          );
        }
      }),
  );

  it.effect(
    "standalone task gates release on any task end and preserve early answer and undo",
    () =>
      Effect.gen(function* () {
        const { defaultLayer } = yield* TestRegistries;
        const ownTask = {
          kind: "task",
          id: "t1",
          author: "agent",
          subject: { kind: "page" },
          title: "Audit first route",
          state: "on_hold",
          waiting_on: "subagent",
          gates: ["widget:choice"],
        };
        assert.deepStrictEqual(lists(foldReading(defaultLayer, FRAMED, [ownTask])), [
          ["widget:y-choice"],
          ["t1"],
          ["widget:choice"],
        ]);

        const pick = {
          kind: "action",
          id: "a1",
          author: "user",
          widget: "choice",
          verb: "choose",
          detail: { value: ["a"] },
          answered: true,
        };
        const early = viewOf(foldReading(defaultLayer, FRAMED, [ownTask, pick]), 1);
        const choiceQ = early.questions.find((q) => q.id === "widget:choice")!;
        const taskRec = early.tasks.find((t) => t.id === "t1")!;
        assert.strictEqual(choiceQ.state, "ended");
        assert.isNull(choiceQ.next_actor);
        assert.notStrictEqual(taskRec.state, "ended");

        const undo = {
          kind: "undo",
          id: "u1",
          author: "user",
          undoes: "a1",
          answered: false,
        };
        assert.deepStrictEqual(
          lists(foldReading(defaultLayer, FRAMED, [ownTask, pick, undo])),
          [["widget:y-choice"], ["t1"], ["widget:choice"]],
        );

        for (const outcome of ["done", "failed", "dropped"] as const) {
          const end = {
            kind: "task_status",
            author: "agent",
            item: "t1",
            state: outcome,
          };
          assert.deepStrictEqual(
            lists(foldReading(defaultLayer, FRAMED, [ownTask, end])),
            [["widget:choice", "widget:y-choice"], [], []],
          );
        }
      }),
  );

  it.effect(
    "a reply after a thread question is the agent's turn until the agent replies or a gate ends",
    () =>
      Effect.gen(function* () {
        const { defaultLayer } = yield* TestRegistries;
        const asked = {
          kind: "reply",
          id: "question",
          author: "agent",
          parent: "t",
          text: `Which route?\n\n${optionsMarkup("", "t-")}`,
        };
        const opened = {
          kind: "comment",
          id: "t",
          author: "user",
          text: "Help me pick.",
        };
        const later = {
          kind: "reply",
          id: "r",
          author: "user",
          parent: "t",
          text: "C?",
        };
        const agentReply = {
          kind: "reply",
          author: "agent",
          parent: "t",
          responds: "r",
          text: "No C, sorry.",
        };
        const doc = optionsPage("settled");

        assert.deepStrictEqual(lists(foldReading(defaultLayer, doc, [opened, asked])), [
          ["widget:t-choice"],
          ["t"],
          [],
        ]);
        assert.deepStrictEqual(
          lists(foldReading(defaultLayer, doc, [opened, asked, later])),
          [[], ["r"], ["widget:t-choice"]],
        );
        assert.deepStrictEqual(
          lists(foldReading(defaultLayer, doc, [opened, asked, later, agentReply])),
          [["widget:t-choice"], [], []],
        );
        const tasked = { ...agentReply, id: "p", task: { title: "Follow up on C" } };
        assert.deepStrictEqual(
          lists(foldReading(defaultLayer, doc, [opened, asked, later, tasked])),
          [["widget:t-choice"], ["p"], []],
        );
        const gating = {
          ...agentReply,
          id: "p2",
          task: { title: "Investigate C", gates: ["widget:t-choice"] },
        };
        assert.deepStrictEqual(
          lists(foldReading(defaultLayer, doc, [opened, asked, later, gating])),
          [[], ["p2"], ["widget:t-choice"]],
        );
        const end = {
          kind: "task_status",
          author: "agent",
          item: "p2",
          state: "done",
        };
        assert.deepStrictEqual(
          lists(foldReading(defaultLayer, doc, [opened, asked, later, gating, end])),
          [["widget:t-choice"], [], []],
        );
      }),
  );

  it.effect(
    "settled request repicks keep the new user gesture as provenance without reclosing thread",
    () =>
      Effect.gen(function* () {
        const { defaultLayer } = yield* TestRegistries;
        const repicked = foldReading(
          defaultLayer,
          { 1: optionsPage(), 2: optionsPage("settled") },
          [
            {
              kind: "action",
              widget: "choice",
              verb: "choose",
              detail: { value: ["a"] },
              answered: true,
            },
            {
              kind: "action",
              widget: "choice",
              verb: "choose",
              detail: { value: ["b"] },
              revision: 2,
              answered: true,
            },
          ],
        );
        const [item] = pageQuestions(repicked, 2).all;
        assert.isTrue(answered(item!));
        assert.deepStrictEqual(item!.answer?.value, ["b"]);
        assert.strictEqual(item!.answer?.event?.id, "e2");

        // Repicking a withdrawn `resolves` request records provenance without reclosing a reopened thread.
        const reg = structuredClone(defaultLayer) as Record<string, unknown>;
        const lfOptions = reg["lf-options"] as {
          attributes: { properties: Record<string, unknown> };
        };
        lfOptions.attributes.properties["resolves"] = { type: "string" };
        const docs = {
          1: optionsPage('resolves="thread"'),
          2: optionsPage('settled resolves="thread"'),
        };
        const events: Array<Readonly<Record<string, unknown>>> = [
          { kind: "comment", id: "thread", text: "Which choice resolves this?" },
          {
            kind: "action",
            widget: "choice",
            verb: "choose",
            detail: { value: ["a"] },
            answered: true,
          },
        ];
        const closed = foldReading(defaultLayer, docs, events, {
          registry: reg as ComposedRegistry,
        });
        assert.isNotNull(threadsById(closed).get("thread")?.resolved);

        events.push(
          { kind: "reopen", thread: "thread" },
          {
            kind: "action",
            widget: "choice",
            verb: "choose",
            detail: { value: ["b"] },
            revision: 2,
            answered: true,
          },
        );
        const reopened = foldReading(defaultLayer, docs, events, {
          registry: reg as ComposedRegistry,
        });
        assert.isNull(threadsById(reopened).get("thread")?.resolved);
        const answer = pageQuestions(reopened, 2).all[0]?.answer;
        assert.deepStrictEqual(answer?.value, ["b"]);
        assert.strictEqual(answer?.event?.id, "e4");
      }),
  );

  it.effect(
    "the widget's word on each gesture answers or reopens, and restating any decided step asks again",
    () =>
      Effect.gen(function* () {
        const { defaultLayer } = yield* TestRegistries;
        const reg = signoffRegistry(defaultLayer);
        const two = signoffPage(["notes", "rollback"]);
        const isAnswered = (
          docs: string | Readonly<Record<number, string>>,
          events: ReadonlyArray<Readonly<Record<string, unknown>>>,
          rev = 1,
        ) =>
          answered(
            pageQuestions(
              foldReading(defaultLayer, docs, events, { registry: reg }),
              rev,
            ).all[0]!,
          );

        assert.isFalse(isAnswered(two, [decided("notes", false)]));
        const both = [decided("notes", false), decided("rollback", true)];
        assert.isTrue(isAnswered(two, both));
        assert.isFalse(
          isAnswered(two, [...both, { kind: "undo", undoes: "e2", answered: false }]),
        );
        // An undo that leaves an answer standing keeps it answered.
        const third = [...both, decided("notes", true, "returned")];
        assert.isTrue(
          isAnswered(two, [...third, { kind: "undo", undoes: "e3", answered: true }]),
        );
        const restatedDocs = {
          1: two,
          2: signoffPage(["notes", "rollback"], ["rollback"]),
        };
        const stamp = {
          kind: "version",
          author: "agent",
          version: 1,
          revision: 2,
          text: "Rewrote the rollback step.",
          restated: ["rollback"],
        };
        assert.isFalse(isAnswered(restatedDocs, [...both, stamp], 2));

        // Restating a step decided before the last gesture also asks again until re-decided.
        const reverseOrder = [decided("rollback", false), decided("notes", true)];
        assert.isTrue(isAnswered(restatedDocs, reverseOrder, 2));
        assert.isFalse(isAnswered(restatedDocs, [...reverseOrder, stamp], 2));
        assert.isTrue(
          isAnswered(
            restatedDocs,
            [...reverseOrder, stamp, { ...decided("rollback", true), revision: 2 }],
            2,
          ),
        );
      }),
  );

  it.effect(
    "a view of an earlier version reads no later restatement and markup alone answers nothing",
    () =>
      Effect.gen(function* () {
        const { defaultLayer } = yield* TestRegistries;
        const restated = leafPage(
          "Questions",
          '<lf-options id="choice" restated><lf-option id="a">A</lf-option>' +
            '<lf-option id="b">B</lf-option></lf-options>',
        );
        const pick = (value: string, revision: number) => ({
          kind: "action",
          widget: "choice",
          verb: "choose",
          detail: { value: [value] },
          revision,
          answered: true,
        });
        const note = (
          version: number,
          revision: number,
          extra?: Readonly<Record<string, unknown>>,
        ) => ({
          kind: "version",
          author: "agent",
          version,
          revision,
          text: "A version.",
          ...extra,
        });
        const events = [
          pick("a", 1),
          note(1, 2),
          pick("b", 2),
          note(2, 3, { restated: ["choice"] }),
        ];
        const docs = { 1: optionsPage(), 2: optionsPage(), 3: restated };
        for (const [rev, expected] of [
          [1, true],
          [3, false],
        ] as const) {
          const browser = foldReading(defaultLayer, docs, events, {
            viewRevision: rev,
          });
          assert.strictEqual(answered(pageQuestions(browser, rev).all[0]!), expected);
        }

        // Markup `selected` alone answers no question.
        const preselected = leafPage(
          "Questions",
          '<lf-options id="choice"><lf-option id="a" selected>A</lf-option>' +
            '<lf-option id="b">B</lf-option></lf-options>',
        );
        const [item] = pageQuestions(foldReading(defaultLayer, preselected)).all;
        assert.isFalse(answered(item!));
        assert.strictEqual(item!.next_actor, "user");
      }),
  );

  it.effect(
    "a widget that submits asks while its own form can be sent, and settled ends it",
    () =>
      Effect.gen(function* () {
        const { playgroundLayer } = yield* TestRegistries;
        const submitReg: ComposedRegistry = {
          ...EMPTY_COMPOSED_REGISTRY,
          "lf-playground": { awaits: { value: "choose", submits: true } },
          "lf-sample": { exhibit: true } as RegistryObject,
        };
        const cases: ReadonlyArray<readonly [markup: string, asks: boolean]> = [
          ["<form><button>Send</button></form>", true],
          ["<form id=f></form><input type=submit form=f>", true],
          [
            '<form method="dialog"><button formmethod="post">Send</button></form>',
            true,
          ],
          [
            "<form><button type=button>Try</button><button type=reset>R</button></form>",
            false,
          ],
          ['<form method="dialog"><button>Close</button></form>', false],
          [
            '<form><button commandfor="d" command="show-modal">More</button></form>',
            false,
          ],
          ["<button>No form</button>", false],
          ["<lf-sample id=s><form><button>Send</button></form></lf-sample>", false],
          [
            "<form></form><lf-playground id=in><form><button>S</button></form></lf-playground>",
            false,
          ],
          [
            "<form id=f></form><lf-playground id=in><button form=f>S</button></lf-playground>",
            false,
          ],
          ["<template><form><button>Send</button></form></template>", false],
        ];
        for (const [markup, shouldAsk] of cases) {
          const doc = parseSourceDocument(
            `<button form=f>Outside</button><lf-playground id=p>${markup}</lf-playground>`,
          );
          const asked = askingIds(questionSources(doc, submitReg), submitReg);
          assert.strictEqual(asked.has("p"), shouldAsk, markup);
        }

        // Bundled playground registry: `settled` ends the form's question.
        for (const [attrs, shouldAsk] of [
          ["", true],
          [" settled", false],
        ] as const) {
          const doc = parseSourceDocument(
            `<lf-playground id=p${attrs}><form><button>Send</button></form></lf-playground>`,
          );
          const asked = askingIds(
            questionSources(doc, playgroundLayer),
            playgroundLayer,
          );
          assert.strictEqual(asked.has("p"), shouldAsk, `attrs=${attrs}`);
        }
      }),
  );
});
