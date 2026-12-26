/**
 * Served thread, workflow, activity, tail, gesture, question-value, and state
 * records folded through the live Bun TypeScript server (`server/`), consumed
 * by `tests/served.mjs` for Node runtime tests. Pass `--gestures` to fold
 * `tests/gesture_cases.json` before and after each gesture instead.
 */
import { BunServices } from "@effect/platform-bun";
import { Effect, Path, Result } from "effect";
import { authoredRank } from "../browser/runtime/lib/rank";
import type { ServedReading, ServedState, ServedTail } from "../browser/types/contract";
import { type PagePresence, presenceFingerprint } from "../server/agents/presence";
import { workState } from "../server/records/activity";
import { admitEvent, createMemoryPageView } from "../server/records/admission";
import {
  type EventMap,
  type EventRecord,
  toEventRecord,
} from "../server/records/events";
import { type EventRefusedError } from "../server/records/findings";
import {
  AuthoredOrders,
  type ProjectedEntry,
  StateProjection,
  attributeMarks,
  foldedValue,
  pageReading,
  questionValue,
  replaced,
} from "../server/records/projection";
import {
  type Coordinate,
  coordinateKey,
  restatedReading,
} from "../server/records/threads";
import { joinReading } from "../server/serving/page-inputs";
import { buildServedReading } from "../server/serving/served-page";
import { makeTailStore } from "../server/serving/tail";
import {
  type DataSourceEntry,
  type StoredData,
  dataVersion,
  valueRevision,
} from "../server/source/data";
import { type SourceDocument, parseSourceDocument } from "../server/source/html";
import {
  LAYER_FILE,
  composePageFromSnapshots,
  readLayerPackages,
} from "../server/source/layer";
import { createSourceReading } from "../server/source/reading";
import {
  type ComposedRegistry,
  EMPTY_COMPOSED_REGISTRY,
  type RecordSpec,
  type StateDefinition,
  type VerbSpec,
  stateDefinition,
} from "../server/source/registry";
import type { LoadedRevision } from "../server/source/revisions";
import { pluginRoot } from "../server/storage/files";
import gestureCasesJson from "./gesture_cases.json";
import stateDefinitionCasesJson from "./state_definition_cases.json";

const NOW = "2026-09-19T12:00:00+00:00";
const QUIET = "2026-09-19T11:30:00+00:00";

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

// A page the agent's live session holds while it works, and a moment past the
// grace a start's line stays current for (`WORKING_GRACE`).
const HELD: PagePresence = {
  ...UNCLAIMED,
  handover: { ts: NOW },
  listening: true,
  session_alive: true,
  claim_session: "served-records",
  turn: "turn-1",
  session_began: NOW,
  claimed_at: NOW,
};

const leafPage = (title: string, body: string): string => `<!doctype html>
<html lang="en">
<head>
<title>${title}</title>

</head>
<body>
<main class="layout-column">${body}</main>
</body>
</html>
`;

const reply = (
  parent: string,
  text: string,
  extra: Readonly<Record<string, unknown>> = {},
): Readonly<Record<string, unknown>> => ({
  kind: "reply",
  author: "agent",
  agent: "Agent",
  parent,
  text,
  ...extra,
});

const servedData = (
  sources: Readonly<Record<string, readonly [run: string, value: unknown]>>,
  contract: string,
): StoredData => {
  const readings: Record<string, DataSourceEntry> = {};
  for (const [source, [run, value]] of Object.entries(sources)) {
    readings[source] = {
      contract,
      revision: valueRevision(value),
      run,
      updated: NOW,
      value,
    };
  }
  return { version: dataVersion(readings), sources: readings };
};

interface FoldOptions {
  readonly registry?: ComposedRegistry;
  readonly viewRevision?: number;
  readonly presence?: PagePresence;
  readonly data?: StoredData;
  readonly held?: string;
}

const fold = (
  defaultLayer: ComposedRegistry,
  documents: string | Readonly<Record<number, string>>,
  commands: ReadonlyArray<Readonly<Record<string, unknown>>> = [],
  options: FoldOptions = {},
): Result.Result<
  {
    readonly reading: ServedReading;
    readonly registry: ComposedRegistry;
    readonly presence: PagePresence;
    readonly eventCount: number;
  },
  EventRefusedError
> => {
  const entries: ReadonlyArray<readonly [number, string]> =
    typeof documents === "string"
      ? [[1, documents]]
      : Object.entries(documents).map(([rev, html]) => [Number(rev), html]);
  const parsed = new Map<number, SourceDocument>(
    entries.map(([rev, html]) => [rev, parseSourceDocument(html)]),
  );
  const sortedRevs = [...parsed.keys()].sort((a, b) => a - b);

  const registry: ComposedRegistry = {
    ...(options.registry ?? defaultLayer),
    $layer: { packages: [], identity: "0".repeat(16) },
  };
  const data: StoredData = options.data ?? { version: "0".repeat(16), sources: {} };
  const presence: PagePresence = options.presence ?? UNCLAIMED;

  const view = createMemoryPageView({
    revisions: new Map(
      sortedRevs.map((rev) => [rev, createSourceReading(parsed.get(rev)!, registry)]),
    ),
  });

  const kinds = registry.$events.kinds;
  const log: Array<EventRecord> = [];
  const pending = sortedRevs.slice(1);

  const activate = (through: number): void => {
    while (pending.length > 0 && pending[0]! <= through) {
      const revision = pending.shift()!;
      const previous = sortedRevs.findLast((rev) => rev < revision)!;
      log.push(
        toEventRecord({
          id: `r${revision}`,
          seq: log.length + 1,
          ts: NOW,
          author: "page",
          kind: "activation",
          attention: false,
          revision,
          activation: `r${revision}-${"0".repeat(16)}`,
          replaced: replaced(
            pageReading(
              createSourceReading(parsed.get(previous)!, registry),
              log,
              previous,
            ),
            createSourceReading(parsed.get(revision)!, registry),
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
    if (Result.isFailure(admitted)) return Result.fail(admitted.failure);
    log.push(admitted.success);
  }

  const activeRevision = sortedRevs[sortedRevs.length - 1]!;
  activate(activeRevision);

  const revisions = new Map<number, LoadedRevision>();
  for (const [rev, html] of entries) {
    revisions.set(rev, {
      revision: rev,
      name: `r${rev}-${"0".repeat(16)}`,
      activatedAt: NOW,
      htmlRelPath: `revisions/r${rev}.html`,
      executable: "0".repeat(64),
      artifact: {
        html: new TextEncoder().encode(html),
        resources: new Map(),
        packages: [],
        hasLayerPackages: true,
        manifestBytes: new Uint8Array(),
        digest: `sha256:${"0".repeat(16)}`,
      },
      reading: createSourceReading(parsed.get(rev)!, registry),
    });
  }

  const work = workState(
    "page",
    log,
    revisions.get(activeRevision)!.reading,
    activeRevision,
    presence,
    NOW,
  );
  return Result.succeed({
    reading: buildServedReading({
      now: NOW,
      taken: log.length + 1,
      activeRevision,
      events: log,
      allRevisions: new Set(sortedRevs),
      revisions,
      work,
      data,
      files: {},
      presence,
      viewRevision: options.viewRevision,
    }),
    registry,
    presence,
    eventCount: log.length,
  });
};

const PAGE = leafPage(
  "Served records",
  '<h1 id="h">Steps</h1><p id="p">Two steps.</p>',
);

// A question the agent asked in a thread of its own, about the page.
const QUESTION: Readonly<Record<string, unknown>> = {
  kind: "comment",
  author: "agent",
  agent: "Agent",
  session: "served-records",
  text: "Can you try the build on a phone, and reply once it opens?",
  question: true,
};

// Something of every kind on each list: a widget's question, a question in words, a
// reply that failed and a page action whose pickup failed are in Questions; a comment
// owed a reply and an own task the agent has in hand are in Tasks.
const BOTH_SIDES: ReadonlyArray<Readonly<Record<string, unknown>>> = [
  { kind: "comment", text: "Weekly?" },
  reply("e1", "Weekly or daily?", { responds: "e1", question: true }),
  { kind: "comment", text: "Tighten this." },
  { kind: "comment", text: "Rebuild the chart." },
  reply("e4", "On it after CI.", {
    session: "served-records",
    responds: "e4",
    task: { title: "Rebuild the chart" },
  }),
  { kind: "comment", text: "Retitle it." },
  reply("e6", "No answer is coming.", { responds: "e6", failure: "turn_failed" }),
  {
    kind: "action",
    widget: "ship",
    verb: "choose",
    detail: { value: ["ship-now"] },
    answered: true,
  },
  {
    kind: "pickup",
    author: "page",
    events: ["e8"],
    phase: "failed",
    failure: "turn_failed",
    session: "served-records",
    turn: "turn-1",
  },
  {
    kind: "start",
    author: "agent",
    agent: "Agent",
    session: "served-records",
    turn: "turn-1",
    item: "e5",
    text: "Redrawing the chart",
  },
];

const SUGGESTION_PAGE = leafPage(
  "Suggested change",
  '<lf-suggestion id="sug-refill" resolves="e1">' +
    '<lf-old><p id="refill-rule">Refill every morning.</p></lf-old>' +
    "<lf-new><p>Refill when half-empty.</p></lf-new>" +
    "</lf-suggestion>",
);

const SUGGESTED: ReadonlyArray<Readonly<Record<string, unknown>>> = [
  { kind: "comment", text: "Refill less often?" },
  reply("e1", "Suggested a rule above.", { responds: "e1" }),
];

// A comment the user rewrote twice.
const REWRITTEN_TWICE: ReadonlyArray<Readonly<Record<string, unknown>>> = [
  { kind: "comment", text: "Chart 2024." },
  { kind: "edit", message: "e1", base: "e1", text: "Chart 2025." },
  { kind: "edit", message: "e1", base: "e2", text: "Chart 2026." },
];

// A reaction the agent answered, the user's own reaction on that answer, and the
// agent's answer to it.
const ANSWERED_REACTION: ReadonlyArray<Readonly<Record<string, unknown>>> = [
  { kind: "comment", emoji: "❌" },
  reply("e1", "Which part?"),
  { kind: "reply", parent: "e2", emoji: "👍" },
  reply("e3", "Keeping it."),
];

// A reply the user sent in a thread, and the agent's answer to it.
const ANSWERED_REPLY: ReadonlyArray<Readonly<Record<string, unknown>>> = [
  { kind: "comment", text: "Too long?" },
  reply("e1", "Which part?"),
  { kind: "reply", parent: "e2", text: "The rollout section." },
  reply("e3", "Cutting it."),
];

const WORK_LISTS_PAGE = leafPage(
  "Served work lists",
  '<lf-group id="pick-ask" label="Which one?"><h2 id="pick-ask-h">Which one?</h2><lf-options id="pick">' +
    '<lf-option id="one">One</lf-option><lf-option id="two">Two</lf-option>' +
    "</lf-options></lf-group>" +
    '<lf-group id="ship-ask" label="Ship it?"><h2 id="ship-ask-h">Ship it?</h2><lf-options id="ship">' +
    '<lf-option id="ship-now">Now</lf-option><lf-option id="ship-later">Later</lf-option>' +
    "</lf-options></lf-group>",
);

const TAIL_PAGE = leafPage(
  "Served tails",
  '<p id="p">Two questions.</p>' +
    '<lf-group id="kinds-ask" label="Which kinds?"><h2 id="kinds-ask-h">Which kinds?</h2><lf-options id="kinds" multiple>' +
    '<lf-option id="red">Red</lf-option><lf-option id="blue">Blue</lf-option>' +
    "</lf-options></lf-group>" +
    '<lf-group id="ship-ask" label="Ship it?"><h2 id="ship-ask-h">Ship it?</h2><lf-options id="ship">' +
    '<lf-option id="now">Now</lf-option><lf-option id="later">Later</lf-option>' +
    "</lf-options></lf-group>",
);

const TAIL_LOG: ReadonlyArray<Readonly<Record<string, unknown>>> = [
  {
    kind: "action",
    widget: "kinds",
    verb: "choose",
    detail: { value: ["red"] },
    attempt: "tail-attempt-0001",
    answered: false,
  },
  {
    kind: "action",
    widget: "kinds",
    verb: "choose",
    detail: { value: ["red", "blue"] },
    attempt: "tail-attempt-0002",
    answered: false,
  },
  { kind: "comment", text: "Why both?", attempt: "tail-attempt-0003" },
  {
    kind: "action",
    widget: "ship",
    verb: "choose",
    detail: { value: ["now"] },
    attempt: "tail-attempt-0004",
    answered: true,
  },
  {
    kind: "undo",
    undoes: "e2",
    answered: false,
    attempt: "tail-attempt-0005",
  },
  {
    kind: "pickup",
    author: "page",
    events: ["e1", "e3", "e4"],
    phase: "opened",
    session: "served-records",
    turn: "turn-1",
  },
  reply("e3", "Red alone, then.", { session: "served-records", responds: "e3" }),
  {
    kind: "action",
    widget: "kinds",
    verb: "answer",
    detail: {},
    answered: true,
    attempt: "tail-attempt-0008",
  },
];

const questionValueCases = () => {
  const cases: Array<Record<string, unknown>> = [];

  const add = (
    name: string,
    record: RecordSpec | null = null,
    options: {
      readonly unit?: string;
      readonly body?: string;
      readonly initial?: unknown;
      readonly actions?: ReadonlyArray<readonly [string, Record<string, unknown>]>;
      readonly answered?: boolean;
      readonly restated?: ReadonlyArray<string>;
    } = {},
  ): void => {
    const unit = options.unit ?? "widget";
    const body = options.body ?? "";
    const initial = options.initial ?? null;
    const actions = options.actions ?? [];
    const answered = options.answered ?? false;
    const restated = options.restated ?? [];

    const spec: VerbSpec = {
      unit,
      ...(record !== null ? { record } : {}),
    };
    const registry: ComposedRegistry = {
      ...EMPTY_COMPOSED_REGISTRY,
      "lf-value": { verbs: { set: spec } },
    };
    const source = createSourceReading(
      parseSourceDocument(`<lf-value id="owner" >${body}</lf-value>`),
      registry,
    );
    const held = new Map<string, ProjectedEntry>();
    const entries: Array<Record<string, unknown>> = [];

    for (let i = 0; i < actions.length; i++) {
      const seq = i + 1;
      const [part, detail] = actions[i]!;
      const event = {
        kind: "action" as const,
        meaning: {},
        id: `e${seq}`,
        seq,
        widget: "owner",
        verb: "set",
        detail,
      };
      let standing = event as unknown as EventMap["action"];
      if (restated.length > 0) {
        const admitted = {
          ...event,
          meaning: {
            scope: "page" as const,
            unit: part,
            depends: detail["value"] as ReadonlyArray<string>,
            state: spec as unknown as StateDefinition,
          },
          facts: { says: {}, names: {} },
        } as unknown as EventMap["action"];
        const narrowed = restatedReading(admitted, new Set(restated));
        if (narrowed === null) {
          throw new Error(`restatedReading returned null for ${name}`);
        }
        standing = narrowed;
      }
      const coordinate: Coordinate = ["owner", part, "set"];
      held.set(coordinateKey(coordinate), { coordinate, event: standing, spec });
      entries.push({
        e: event,
        unit: part,
        spec,
        value: record !== null ? foldedValue(standing, spec) : null,
        coordinate: JSON.stringify(coordinate),
      });
    }

    const projection = new StateProjection({
      actions: held,
      reports: new Map(),
      desired: held,
      reportSettlements: new Map(),
      classified: new Map(),
      inForce: new Map(),
    });
    const [value, present] = questionValue(
      "owner",
      "set",
      spec,
      source.document.byId,
      attributeMarks(source.document.byId, source.spoken, registry),
      new AuthoredOrders(source.document.byId, registry),
      projection,
      answered,
    );

    const state: Record<string, unknown> = { value: initial };
    if (unit !== "widget") {
      state["units"] = {};
      if (record?.kind === "position") {
        const ranks: Record<string, string> = {};
        for (const parts of Object.values(
          (initial ?? {}) as Record<string, ReadonlyArray<string>>,
        )) {
          for (let idx = 0; idx < parts.length; idx++) {
            ranks[parts[idx]!] = authoredRank(idx);
          }
        }
        state["ranks"] = ranks;
      }
    }
    cases.push({
      name,
      spec,
      authored: state,
      entries,
      answered,
      expected: { value, present },
    });
  };

  const attribute: RecordSpec = { kind: "attribute", attr: "selected" };
  add("attribute authored empty", attribute, { initial: [] });
  add("attribute completed empty", attribute, { initial: [], answered: true });
  add("attribute sorted action", attribute, {
    body: '<lf-part id="a">A</lf-part><lf-part id="b">B</lf-part>',
    initial: [],
    actions: [["owner", { value: ["b", "a"] }]],
  });
  add("attribute a version narrowed", attribute, {
    body: '<lf-part id="a">A</lf-part><lf-part id="b">B</lf-part>',
    initial: [],
    actions: [["owner", { value: ["b", "a"] }]],
    restated: ["b"],
  });

  const valueSpec: RecordSpec = { kind: "value", attr: "value" };
  add("value absent despite completion", valueSpec, { initial: null, answered: true });
  for (const [label, scalar] of [
    ["False", false],
    ["0", 0],
    ["''", ""],
  ] as const) {
    add(`value action ${label}`, valueSpec, {
      initial: null,
      actions: [["owner", { value: scalar }]],
    });
  }

  add(
    "body exact source",
    { kind: "body" },
    {
      body: "<pre>  user words\n</pre>",
      initial: "  user words\n",
    },
  );
  add("body completed empty", { kind: "body" }, { initial: "", answered: true });
  add("custom undo despite completion", null, { initial: null, answered: true });
  add("custom empty action", null, { initial: null, actions: [["owner", {}]] });
  add("custom structured action", null, {
    initial: null,
    actions: [["owner", { outcome: "accept", text: "Ready" }]],
  });

  for (const kind of ["attribute", "value", "body", "custom"] as const) {
    const record: RecordSpec | null =
      kind === "attribute"
        ? attribute
        : kind === "value"
          ? valueSpec
          : kind === "body"
            ? { kind: "body" }
            : null;
    const detail: Record<string, unknown> =
      kind === "attribute"
        ? { value: ["b", "a"] }
        : kind !== "custom"
          ? { value: " source " }
          : { text: "detail" };
    add(`member ${kind}`, record, {
      unit: "part",
      initial: {},
      body: '<lf-part id="a">A</lf-part><lf-part id="b">B</lf-part>',
      actions: [
        ["b", detail],
        ["a", detail],
      ],
    });
  }

  add(
    "position complete containers",
    { kind: "position", within: "lf-container" },
    {
      unit: "part",
      initial: { left: ["a"], right: [] },
      body:
        '<lf-container id="left"><lf-part id="a">A</lf-part></lf-container>' +
        '<lf-container id="right"></lf-container>',
      actions: [["a", { value: "right", rank: "1" }]],
    },
  );

  return cases;
};

const stateDefinitionCases = () =>
  stateDefinitionCasesJson.map((entry) => ({
    id: entry.id,
    definitions: [
      stateDefinition("lf-local", {}, { unit: "widget", detail: entry.before }),
      stateDefinition("lf-local", {}, { unit: "widget", detail: entry.after }),
    ],
    same: entry.same,
  }));

const build = Effect.gen(function* () {
  const pathService = yield* Path.Path;
  const root = yield* pluginRoot();
  const packages = yield* readLayerPackages({ packages: [] }, root);
  const { registry: defaultLayer } = yield* composePageFromSnapshots({
    packages,
    packageNames: [],
    pageRegistryPath: "page/registry.json",
    pageWidgets: [],
    layerPath: pathService.join(root, LAYER_FILE),
  });
  const tailStore = yield* makeTailStore();

  const servedReading = (
    documents: string | Readonly<Record<number, string>>,
    events: ReadonlyArray<Readonly<Record<string, unknown>>> = [],
    options: FoldOptions = {},
  ): Effect.Effect<ServedReading | ServedTail, EventRefusedError> =>
    Effect.gen(function* () {
      const { reading } = yield* Effect.fromResult(
        fold(defaultLayer, documents, events, options),
      );
      return (yield* tailStore.formatDelivery(
        reading as unknown as Readonly<Record<string, unknown>>,
        { heldBasis: options.held },
      )) as unknown as ServedReading | ServedTail;
    });

  if (Bun.argv.includes("--gestures")) {
    const page = leafPage("Gesture cases", gestureCasesJson.page);
    const cases = [];
    for (const entry of gestureCasesJson.cases) {
      const gesture = { ...entry.gesture, attempt: "gesture-case-attempt" };
      cases.push({
        ...entry,
        gesture,
        before: yield* servedReading(page, entry.log),
        after: yield* servedReading(page, [...entry.log, gesture]),
      });
    }
    return {
      // The vocabulary the browser captures the page under, as a page fetches it.
      registry: { ...defaultLayer, $layer: { identity: "gesture-cases" } },
      page: gestureCasesJson.page,
      cases,
    };
  }

  const servedAnswer = (
    events: ReadonlyArray<Readonly<Record<string, unknown>>> = [],
  ): Effect.Effect<ServedState, EventRefusedError> =>
    Effect.gen(function* () {
      const { reading, registry, presence, eventCount } = yield* Effect.fromResult(
        fold(defaultLayer, PAGE, events),
      );
      const state: ServedState = {
        layer: {
          packages: registry.$layer.packages,
          identity: registry.$layer.identity!,
          producer: {},
        },
        ...reading,
        reading: joinReading(`fold-${eventCount}`, presenceFingerprint(presence)),
      };
      return (yield* tailStore.formatDelivery(
        state as unknown as Readonly<Record<string, unknown>>,
      )) as unknown as ServedState;
    });

  const servedSummary = (events: ReadonlyArray<Readonly<Record<string, unknown>>>) =>
    Effect.gen(function* () {
      const state = (yield* servedReading(PAGE, events)) as ServedReading;
      const [view] = Object.values(state.browser!.views);
      return {
        threads: view!.thread.threads,
        workflows: state.workflows,
        questions: view!.questions,
        tasks: view!.tasks,
      };
    });

  const gestureSequence = Effect.gen(function* () {
    const authored: Record<number, string> = {
      1: "Authored words.",
      2: "Rewritten words.",
      3: "Rewritten words.",
    };
    const documents = Object.fromEntries(
      Object.entries(authored).map(([rev, value]) => [
        Number(rev),
        leafPage(
          "Gesture sequence",
          `<lf-draft id="draft-ops"${Number(rev) === 2 ? " restated" : ""}><pre>${value}</pre></lf-draft>`,
        ),
      ]),
    ) as Record<number, string>;
    const withdrawal: Record<string, unknown> = {
      kind: "undo",
      undoes: "e3",
      answered: true,
      attempt: "sequence-undo-003",
    };
    const commands: Array<Record<string, unknown>> = [
      ...["First edit.", "Second edit.", "Authored words."].map((value, idx) => ({
        kind: "action",
        widget: "draft-ops",
        verb: "edit",
        detail: { value },
        answered: true,
        attempt: `sequence-edit-${String(idx + 1).padStart(3, "0")}`,
      })),
      withdrawal,
      ...[2, 3].map((revision) => ({
        kind: "version",
        author: "agent",
        version: revision - 1,
        revision,
        text: revision === 2 ? "Rewrote the draft" : "Unrelated edit",
        ...(revision === 2 ? { restated: ["draft-ops"] } : {}),
      })),
    ];

    const sliceDocs = (maxRev: number): Record<number, string> =>
      Object.fromEntries(
        Object.entries(documents).filter(([rev]) => Number(rev) <= maxRev),
      );

    const states: Array<ServedReading | ServedTail> = [];
    for (const [through, revision] of [
      [0, 1],
      [1, 1],
      [2, 1],
      [3, 1],
      [4, 1],
      [5, 2],
      [6, 3],
    ] as const) {
      states.push(
        yield* servedReading(sliceDocs(revision), commands.slice(0, through)),
      );
    }
    states.push(yield* servedReading(documents, commands, { viewRevision: 1 }));

    const duplicate: Record<string, unknown> = {
      ...withdrawal,
      attempt: "sequence-duplicate-undo",
    };
    const duplicateResult = yield* Effect.result(
      servedReading({ 1: documents[1]! }, [...commands.slice(0, 4), duplicate]),
    );
    if (
      Result.isSuccess(duplicateResult) ||
      duplicateResult.failure.finding.code !== "withdrawn-event"
    ) {
      throw new Error("The duplicate undo must be refused with withdrawn-event");
    }

    return {
      declaration: defaultLayer["lf-draft"],
      stamped: defaultLayer.$states["lf-draft"],
      authored,
      commands,
      states,
      refused: duplicate,
    };
  });

  const tailCases = Effect.gen(function* () {
    const tailCase = (
      name: string,
      page: string,
      heldEvents: ReadonlyArray<Readonly<Record<string, unknown>>>,
      nextEvents: ReadonlyArray<Readonly<Record<string, unknown>>>,
      options: {
        readonly heldOptions?: FoldOptions;
        readonly nextOptions?: FoldOptions;
      } = {},
    ) =>
      Effect.gen(function* () {
        const held = (yield* servedReading(
          page,
          heldEvents,
          options.heldOptions,
        )) as ServedReading;
        const key = held.browser!.basis.key!;
        const tail = yield* servedReading(page, nextEvents, {
          ...options.nextOptions,
          held: key,
        });
        if (!("since" in tail)) {
          throw new Error(`Expected tail patch for case: ${name}`);
        }
        const whole = yield* servedReading(page, nextEvents, options.nextOptions);
        return { name, held, tail, whole };
      });

    const exchange: Array<Readonly<Record<string, unknown>>> = [
      ...TAIL_LOG.slice(0, 3),
      ...Array.from({ length: 6 }, (_, at) =>
        at % 2 === 1
          ? { kind: "reply", parent: "e3", text: `And ${at}?` }
          : { kind: "reply", author: "agent", parent: "e3", text: `So ${at}.` },
      ),
      { kind: "reply", parent: "e3", text: "Thanks." },
    ];

    const cases: Array<Record<string, unknown>> = [];
    for (const [name, log, heldAt, through, presence] of [
      ["a pick after a pick", TAIL_LOG, 1, 2, UNCLAIMED],
      ["an undo of an older pick", TAIL_LOG, 4, 5, UNCLAIMED],
      ["a pickup", TAIL_LOG, 5, 6, UNCLAIMED],
      ["several events at once", TAIL_LOG, 2, TAIL_LOG.length, UNCLAIMED],
      ["nothing new", TAIL_LOG, TAIL_LOG.length, TAIL_LOG.length, UNCLAIMED],
      ["a session claims the page", TAIL_LOG, 3, 3, HELD],
      [
        "a reply to a long thread",
        exchange,
        exchange.length - 1,
        exchange.length,
        UNCLAIMED,
      ],
    ] as const) {
      cases.push(
        yield* tailCase(name, TAIL_PAGE, log.slice(0, heldAt), log.slice(0, through), {
          nextOptions: { presence },
        }),
      );
    }

    const valueAskRegistry: ComposedRegistry = {
      ...defaultLayer,
      "lf-value-ask": {
        attributes: {
          properties: {
            active: { type: "boolean" },
            value: {
              type: ["boolean", "integer", "array", "object"],
              items: { type: "string" },
            },
          },
          required: ["id"],
        },
        content: "none",
        awaits: { when: { active: [true] }, value: "set" },
        verbs: {
          set: { unit: "widget", record: { kind: "value", attr: "value" } },
        },
      },
    };
    const typed = leafPage("Typed", '<lf-value-ask id="typed" active></lf-value-ask>');
    const protoObj = JSON.parse('{"__proto__":{"n":1}}') as Record<string, unknown>;
    for (const [name, values] of [
      ["false, then 0", [false, 0]],
      ['[], then [""]', [[], [""]]],
      ["{}, then __proto__", [{}, protoObj]],
      ["__proto__, then {}", [protoObj, {}]],
      ["constructor, then {}", [{ constructor: 1 }, {}]],
    ] as const) {
      const sets = values.map((value) => ({
        kind: "action",
        widget: "typed",
        verb: "set",
        detail: { value },
        answered: true,
      }));
      cases.push(
        yield* tailCase(name, typed, sets.slice(0, 1), sets, {
          heldOptions: { registry: valueAskRegistry },
          nextOptions: { registry: valueAskRegistry },
        }),
      );
    }

    cases.push(
      yield* tailCase("data sources written", TAIL_PAGE, TAIL_LOG, TAIL_LOG, {
        heldOptions: {
          data: servedData(
            {
              rewritten: ["run-1", "Before.\n"],
              cleared: ["run-2", "Gone.\n"],
              still: ["run-3", "Unmoved.\n"],
            },
            "text-document",
          ),
        },
        nextOptions: {
          data: servedData(
            {
              rewritten: ["run-4", "After.\n"],
              still: ["run-3", "Unmoved.\n"],
              set: ["run-5", "New.\n"],
            },
            "text-document",
          ),
        },
      }),
    );

    return cases;
  });

  const records = yield* servedSummary([
    { kind: "comment", text: "Is the second step right?" },
    reply("e1", "Yes.", { responds: "e1" }),
    { kind: "read", messages: [{ message: "e2", version: "e2" }] },
    { kind: "comment", text: "And the third?" },
  ]);
  const threadsById = Object.fromEntries(records.threads.map((t) => [t.id, t]));
  const workflowsById = Object.fromEntries(records.workflows.map((w) => [w.id, w]));

  const boardExample = (defaultLayer["lf-board"] as { readonly example: string })
    .example;
  const workListsState = (yield* servedReading(
    WORK_LISTS_PAGE,
    BOTH_SIDES,
  )) as ServedReading;
  const questionRow = workListsState.browser!.views["1"]!.work_lists.questions.find(
    (item) => item.kind === "question" && item.thread === null,
  );
  if (questionRow === undefined) {
    throw new Error("Expected a page-level widget question row");
  }

  return {
    question_values: questionValueCases(),
    thread: threadsById["e1"],
    workflow: workflowsById["e4"],
    state: yield* servedAnswer(),
    activity: ((yield* servedReading(PAGE, [], { presence: HELD })) as ServedReading)
      .activity,
    gestures: yield* gestureSequence,
    tails: yield* tailCases,
    question_row: questionRow,
    state_definitions: stateDefinitionCases(),
    readings: {
      "thread move owes nothing": yield* servedSummary([
        { kind: "comment", text: "Lay the feeder work out on a board." },
        reply("e1", `Here is the board. Which card goes first?\n\n${boardExample}`, {
          responds: "e1",
          question: true,
        }),
        {
          kind: "action",
          widget: "feeder-board",
          verb: "move",
          detail: { unit: "card-baffle", value: "col-doing", rank: "0i" },
        },
      ]),
      "rewritten twice": yield* servedSummary(REWRITTEN_TWICE),
      "a reply answered": yield* servedSummary(ANSWERED_REPLY),
      "a reaction answered": yield* servedSummary(ANSWERED_REACTION),
      question: yield* servedAnswer([QUESTION]),
      "work lists on both sides": yield* servedReading(WORK_LISTS_PAGE, BOTH_SIDES, {
        presence: HELD,
      }),
      "quiet start": yield* servedReading(
        WORK_LISTS_PAGE,
        [
          ...["Rebuild the chart", "Check the colours"].map((title) => ({
            kind: "task",
            author: "agent",
            agent: "Agent",
            session: "served-records",
            subject: { kind: "page" },
            title,
          })),
          ...(
            [
              ["e1", "Redrawing the chart", QUIET, "another-session"],
              ["e2", "Comparing the palette", NOW, "served-records"],
            ] as const
          ).map(([item, text, ts, session]) => ({
            kind: "start",
            author: "agent",
            agent: "Agent",
            session,
            turn: "turn-1",
            item,
            text,
            ts,
          })),
        ],
        { presence: { ...HELD, claimed_at: QUIET } },
      ),
      "suggestion closes a thread": yield* servedReading(SUGGESTION_PAGE, SUGGESTED),
      "suggestion accepted": yield* servedReading(SUGGESTION_PAGE, [
        ...SUGGESTED,
        {
          kind: "action",
          widget: "sug-refill",
          verb: "decide",
          detail: { outcome: "accept" },
          answered: true,
        },
      ]),
      done: yield* servedReading(WORK_LISTS_PAGE, [
        {
          kind: "action",
          widget: "ship",
          verb: "choose",
          detail: { value: ["ship-now"] },
          answered: true,
        },
        { kind: "comment", text: "Rebuild the chart." },
        reply("e2", "Rebuilding it.", {
          session: "served-records",
          responds: "e2",
          task: { title: "Rebuild the chart" },
        }),
        reply("e2", "And checking the colours.", {
          session: "served-records",
          task: { title: "Check the colours" },
        }),
        {
          kind: "task_status",
          author: "agent",
          agent: "Agent",
          session: "served-records",
          item: "e4",
          state: "done",
          detail: "Matched the theme",
        },
      ]),
    },
  };
});

const result = await Effect.runPromise(build.pipe(Effect.provide(BunServices.layer)));
await Bun.write(Bun.stdout, `${JSON.stringify(result)}\n`);
