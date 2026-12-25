/**
 * Served thread, workflow, activity, tail, gesture, question-value, and state
 * records folded through the live Bun TypeScript server (`server/`), consumed
 * by `tests/served.mjs` for Node runtime tests.
 *
 * Each invocation emits records folded through `server/records/` and
 * `server/serving/` so runtime tests always exercise this checkout's live
 * server implementation rather than a static snapshot.
 */
import { BunServices } from "@effect/platform-bun";
import { Effect, Path, Result } from "effect";
import { authoredRank } from "../browser/runtime/lib/rank";
import type {
  ServedProvenance,
  ServedReading,
  ServedState,
  ServedTail,
} from "../browser/types/contract";
import { type PagePresence, presenceFingerprint } from "../server/agents/presence";
import { workState } from "../server/records/activity";
import {
  type DataSourceReading,
  admitEvent,
  createMemoryPageView,
} from "../server/records/admission";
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
  withdrawnIds,
} from "../server/records/threads";
import { joinReading } from "../server/serving/page-inputs";
import { buildServedReading } from "../server/serving/served-page";
import { type TailStore, makeTailStore } from "../server/serving/tail";
import {
  type DataSourceEntry,
  type StoredData,
  dataVersion,
  valueRevision,
} from "../server/source/data";
import { type SourceDocument, parseSourceDocument } from "../server/source/html";
import {
  LAYER_FILE,
  type PayloadProvenance,
  composePageFromSnapshots,
  payloadProvenance,
  readLayerPackages,
} from "../server/source/layer";
import { type SourceReading, createSourceReading } from "../server/source/reading";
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

const leafPage = (
  title: string,
  body: string,
  options: {
    readonly head?: string;
    readonly layout?: "column" | "workspace" | null;
  } = {},
): string => {
  const layout = options.layout === undefined ? "column" : options.layout;
  const extraHead = options.head ? `${options.head}\n` : "";
  const main = layout ? `<main class="layout-${layout}">` : "<main>";
  return `<!doctype html>
<html lang="en">
<head>
<title>${title}</title>
${extraHead}
</head>
<body>
${main}${body}</main>
</body>
</html>
`;
};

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

const overCurrentWords = (
  events: ReadonlyArray<EventRecord>,
  command: Readonly<Record<string, unknown>>,
): Record<string, unknown> => {
  if (
    command["kind"] !== "edit" ||
    (command["author"] ?? "user") !== "user" ||
    Object.hasOwn(command, "base")
  ) {
    return { ...command };
  }
  const withdrawn = withdrawnIds(events);
  const message = command["message"];
  const versions: Array<string> = [];
  for (const event of events) {
    if (
      event.kind === "edit" &&
      event.message === message &&
      !withdrawn.has(event.id)
    ) {
      versions.push(event.id);
    }
  }
  const base = versions.length > 0 ? versions[versions.length - 1]! : message;
  return { ...command, base };
};

const replacedRecord = (
  parsed: ReadonlyMap<number, SourceDocument>,
  registry: ComposedRegistry,
  revision: number,
  log: ReadonlyArray<EventRecord>,
) => {
  let previous = -Infinity;
  for (const rev of parsed.keys()) {
    if (rev < revision && rev > previous) previous = rev;
  }
  return replaced(
    pageReading(createSourceReading(parsed.get(previous)!, registry), log, previous),
    createSourceReading(parsed.get(revision)!, registry),
  );
};

interface FoldOptions {
  readonly registry?: ComposedRegistry;
  readonly viewRevision?: number;
  readonly presence?: PagePresence;
  readonly data?: StoredData;
  readonly held?: string;
}

interface FoldedInputs {
  readonly activeRevision: number;
  readonly allRevisions: ReadonlySet<number>;
  readonly revisions: ReadonlyMap<number, LoadedRevision>;
  readonly events: ReadonlyArray<EventRecord>;
  readonly registry: ComposedRegistry;
  readonly data: StoredData;
  readonly presence: PagePresence;
  readonly taken: number;
}

const makeLoadedRevision = (
  revision: number,
  html: string,
  reading: SourceReading,
): LoadedRevision => ({
  revision,
  name: `r${revision}-${"0".repeat(16)}`,
  activatedAt: NOW,
  htmlRelPath: `revisions/r${revision}.html`,
  executable: "0".repeat(64),
  artifact: {
    html: new TextEncoder().encode(html),
    resources: new Map(),
    packages: [],
    hasLayerPackages: true,
    manifestBytes: new Uint8Array(),
    digest: `sha256:${"0".repeat(16)}`,
  },
  reading,
});

const foldInputs = (
  defaultLayer: ComposedRegistry,
  documents: string | Readonly<Record<number, string>>,
  commands: ReadonlyArray<Readonly<Record<string, unknown>>> = [],
  options: FoldOptions = {},
): Result.Result<FoldedInputs, EventRefusedError> => {
  const htmlByRev = new Map<number, string>();
  const parsed = new Map<number, SourceDocument>();
  if (typeof documents === "string") {
    htmlByRev.set(1, documents);
    parsed.set(1, parseSourceDocument(documents));
  } else {
    for (const [revKey, html] of Object.entries(documents)) {
      const rev = Number(revKey);
      htmlByRev.set(rev, html);
      parsed.set(rev, parseSourceDocument(html));
    }
  }

  const registry: ComposedRegistry = {
    ...(options.registry ?? defaultLayer),
    $layer: { packages: [], identity: "0".repeat(16) },
  };
  const data: StoredData = options.data ?? { version: "0".repeat(16), sources: {} };
  const presence: PagePresence = options.presence ?? UNCLAIMED;

  const sortedRevs = [...parsed.keys()].sort((a, b) => a - b);
  const viewRevs = new Map<
    number,
    { readonly document: SourceDocument; readonly registry: ComposedRegistry }
  >();
  for (const rev of sortedRevs) {
    viewRevs.set(rev, { document: parsed.get(rev)!, registry });
  }
  const contracts = new Map<string, string>();
  const sources = new Map<string, DataSourceReading>();
  for (const [name, entry] of Object.entries(data.sources)) {
    contracts.set(name, entry.contract);
    sources.set(name, entry);
  }
  const view = createMemoryPageView({
    revisions: viewRevs,
    contracts,
    sources,
  });

  const kinds = registry.$events.kinds;
  const log: Array<EventRecord> = [];
  const pending = sortedRevs.slice(1);
  const explicit = new Set<number>();
  for (const command of commands) {
    if (command["kind"] === "activation" && typeof command["revision"] === "number") {
      explicit.add(command["revision"]);
    }
  }

  const activate = (through: number): void => {
    while (pending.length > 0 && pending[0]! <= through) {
      const revision = pending.shift()!;
      if (explicit.has(revision)) continue;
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
          replaced: replacedRecord(parsed, registry, revision, log),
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
    const cmdRev = typeof command["revision"] === "number" ? command["revision"] : 1;
    activate(cmdRev);
    const stamped: Record<string, unknown> = {
      id: `e${i + 1}`,
      ts: NOW,
      author: "user",
      ...(Object.hasOwn(props, "revision") ? { revision: 1 } : {}),
    };
    if (kind === "activation") {
      log.push(
        toEventRecord({
          ...stamped,
          seq: log.length + 1,
          attention: false,
          replaced: replacedRecord(parsed, registry, cmdRev, log),
          ...command,
        }),
      );
      continue;
    }
    const prepared = overCurrentWords(log, { ...stamped, ...command });
    const admitted = admitEvent(view, log, prepared, { now: NOW });
    if (Result.isFailure(admitted)) {
      return Result.fail(admitted.failure);
    }
    log.push(admitted.success);
  }

  const activeRevision = sortedRevs[sortedRevs.length - 1]!;
  activate(activeRevision);

  const revisions = new Map<number, LoadedRevision>();
  for (const rev of sortedRevs) {
    const reading = createSourceReading(parsed.get(rev)!, registry);
    revisions.set(rev, makeLoadedRevision(rev, htmlByRev.get(rev)!, reading));
  }

  return Result.succeed({
    activeRevision,
    allRevisions: new Set(sortedRevs),
    revisions,
    events: log,
    registry,
    data,
    presence,
    taken: log.length + 1,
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
  {
    kind: "reply",
    author: "agent",
    agent: "Agent",
    parent: "e1",
    responds: "e1",
    text: "Weekly or daily?",
    question: true,
  },
  { kind: "comment", text: "Tighten this." },
  { kind: "comment", text: "Rebuild the chart." },
  {
    kind: "reply",
    author: "agent",
    agent: "Agent",
    session: "served-records",
    parent: "e4",
    responds: "e4",
    text: "On it after CI.",
    task: { title: "Rebuild the chart" },
  },
  { kind: "comment", text: "Retitle it." },
  {
    kind: "reply",
    author: "agent",
    agent: "Agent",
    parent: "e6",
    responds: "e6",
    failure: "turn_failed",
    text: "No answer is coming.",
  },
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
  {
    kind: "reply",
    author: "agent",
    agent: "Agent",
    parent: "e1",
    responds: "e1",
    text: "Suggested a rule above.",
  },
];

// A comment the user rewrote twice.
const REWRITTEN_TWICE: ReadonlyArray<Readonly<Record<string, unknown>>> = [
  { kind: "comment", text: "Chart 2024." },
  { kind: "edit", message: "e1", text: "Chart 2025." },
  { kind: "edit", message: "e1", text: "Chart 2026." },
];

// A reaction the agent answered, the user's own reaction on that answer, and the
// agent's answer to it.
const ANSWERED_REACTION: ReadonlyArray<Readonly<Record<string, unknown>>> = [
  { kind: "comment", emoji: "❌" },
  {
    kind: "reply",
    author: "agent",
    agent: "Agent",
    parent: "e1",
    text: "Which part?",
  },
  { kind: "reply", parent: "e2", emoji: "👍" },
  {
    kind: "reply",
    author: "agent",
    agent: "Agent",
    parent: "e3",
    text: "Keeping it.",
  },
];

// A reply the user sent in a thread, and the agent's answer to it.
const ANSWERED_REPLY: ReadonlyArray<Readonly<Record<string, unknown>>> = [
  { kind: "comment", text: "Too long?" },
  {
    kind: "reply",
    author: "agent",
    agent: "Agent",
    parent: "e1",
    text: "Which part?",
  },
  { kind: "reply", parent: "e2", text: "The rollout section." },
  {
    kind: "reply",
    author: "agent",
    agent: "Agent",
    parent: "e3",
    text: "Cutting it.",
  },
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
  {
    kind: "reply",
    author: "agent",
    agent: "Agent",
    session: "served-records",
    parent: "e3",
    responds: "e3",
    text: "Red alone, then.",
  },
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
      readonly attrs?: string;
      readonly initial?: unknown;
      readonly actions?: ReadonlyArray<readonly [string, Record<string, unknown>]>;
      readonly answered?: boolean;
      readonly restated?: ReadonlyArray<string>;
    } = {},
  ): void => {
    const unit = options.unit ?? "widget";
    const body = options.body ?? "";
    const attrs = options.attrs ?? "";
    const initial = options.initial ?? null;
    const actions = options.actions ?? [];
    const answered = options.answered ?? false;
    const restated = options.restated ?? [];

    const spec: VerbSpec = {
      unit,
      ...(record !== null ? { record } : {}),
    };
    const markup = `<lf-value id="owner" ${attrs}>${body}</lf-value>`;
    const registry: ComposedRegistry = {
      ...EMPTY_COMPOSED_REGISTRY,
      "lf-value": {
        verbs: { set: spec },
      },
    };
    const source = createSourceReading(parseSourceDocument(markup), registry);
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
      let standing: EventMap["action"] = event as unknown as EventMap["action"];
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
      if (record !== null && record.kind === "position") {
        const ranks: Record<string, string> = {};
        const initialContainers = (initial ?? {}) as Record<
          string,
          ReadonlyArray<string>
        >;
        for (const parts of Object.values(initialContainers)) {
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

const toServedProvenance = (p: PayloadProvenance): ServedProvenance => ({
  ...(p.path !== undefined ? { path: p.path } : {}),
  ...(p.commit !== undefined ? { commit: p.commit } : {}),
  ...(p.dirty !== undefined ? { dirty: p.dirty } : {}),
  ...(p.committed !== undefined ? { committed: p.committed } : {}),
  ...(p.installed !== undefined ? { installed: p.installed } : {}),
});

const build = Effect.gen(function* () {
  const pathService = yield* Path.Path;
  const root = yield* pluginRoot();
  const packages = yield* readLayerPackages({ packages: [] }, root);
  const composed = yield* composePageFromSnapshots({
    packages,
    packageNames: [],
    pageRegistryPath: "page/registry.json",
    pageWidgets: [],
    layerPath: pathService.join(root, LAYER_FILE),
  });
  const defaultLayer = composed.registry;
  const producer: ServedProvenance = toServedProvenance(
    yield* payloadProvenance().pipe(Effect.orElseSucceed(() => ({}))),
  );
  const tailStore: TailStore = yield* makeTailStore();

  const servedReading = (
    documents: string | Readonly<Record<number, string>>,
    events: ReadonlyArray<Readonly<Record<string, unknown>>> = [],
    options: FoldOptions = {},
  ): Effect.Effect<ServedReading | ServedTail, EventRefusedError> =>
    Effect.gen(function* () {
      const folded = yield* Effect.fromResult(
        foldInputs(defaultLayer, documents, events, options),
      );
      const activeLoaded = folded.revisions.get(folded.activeRevision)!;
      const work = workState(
        "page",
        folded.events,
        activeLoaded.reading,
        folded.activeRevision,
        folded.presence,
        NOW,
      );
      const reading = buildServedReading({
        now: NOW,
        taken: folded.taken,
        activeRevision: folded.activeRevision,
        events: folded.events,
        allRevisions: folded.allRevisions,
        revisions: folded.revisions,
        work,
        data: folded.data,
        files: {},
        presence: folded.presence,
        viewRevision: options.viewRevision,
      });
      return (yield* tailStore.formatDelivery(
        reading as unknown as Readonly<Record<string, unknown>>,
        { heldBasis: options.held },
      )) as unknown as ServedReading | ServedTail;
    });

  const servedAnswer = (
    documents: string | Readonly<Record<number, string>>,
    events: ReadonlyArray<Readonly<Record<string, unknown>>> = [],
    options: FoldOptions = {},
  ): Effect.Effect<ServedState, EventRefusedError> =>
    Effect.gen(function* () {
      const folded = yield* Effect.fromResult(
        foldInputs(defaultLayer, documents, events, options),
      );
      const activeLoaded = folded.revisions.get(folded.activeRevision)!;
      const work = workState(
        "page",
        folded.events,
        activeLoaded.reading,
        folded.activeRevision,
        folded.presence,
        NOW,
      );
      const shown =
        options.viewRevision !== undefined &&
        folded.allRevisions.has(options.viewRevision)
          ? options.viewRevision
          : folded.activeRevision;
      const reading = buildServedReading({
        now: NOW,
        taken: folded.taken,
        activeRevision: folded.activeRevision,
        events: folded.events,
        allRevisions: folded.allRevisions,
        revisions: folded.revisions,
        work,
        data: folded.data,
        files: {},
        presence: folded.presence,
        viewRevision: shown,
      });
      const state: ServedState = {
        layer: {
          packages: folded.registry.$layer.packages,
          identity: folded.registry.$layer.identity!,
          producer,
        },
        ...reading,
        reading: joinReading(
          `fold-${folded.events.length}`,
          presenceFingerprint(folded.presence),
        ),
      };
      return (yield* tailStore.formatDelivery(
        state as unknown as Readonly<Record<string, unknown>>,
      )) as unknown as ServedState;
    });

  const servedSummary = (events: ReadonlyArray<Readonly<Record<string, unknown>>>) =>
    Effect.gen(function* () {
      const state = (yield* servedReading(PAGE, events)) as ServedReading;
      const views = Object.values(state.browser!.views);
      if (views.length !== 1) {
        throw new Error(`Expected 1 view, got ${views.length}`);
      }
      const view = views[0]!;
      return {
        threads: view.thread.threads,
        workflows: state.workflows,
        questions: view.questions,
        tasks: view.tasks,
      };
    });

  const gestureSequence = Effect.gen(function* () {
    const authored: Record<number, string> = {
      1: "Authored words.",
      2: "Rewritten words.",
      3: "Rewritten words.",
    };
    const documents: Record<number, string> = {};
    for (const [revKey, value] of Object.entries(authored)) {
      const rev = Number(revKey);
      documents[rev] = leafPage(
        "Gesture sequence",
        `<lf-draft id="draft-ops"${rev === 2 ? " restated" : ""}><pre>${value}</pre></lf-draft>`,
      );
    }
    const edits = ["First edit.", "Second edit.", "Authored words."];
    const commands: Array<Record<string, unknown>> = edits.map((value, idx) => ({
      kind: "action",
      widget: "draft-ops",
      verb: "edit",
      detail: { value },
      answered: true,
      attempt: `sequence-edit-${String(idx + 1).padStart(3, "0")}`,
    }));
    const withdrawal: Record<string, unknown> = {
      kind: "undo",
      undoes: "e3",
      answered: true,
      attempt: "sequence-undo-003",
    };
    commands.push(withdrawal);
    for (const revision of [2, 3]) {
      commands.push({
        kind: "version",
        author: "agent",
        version: revision - 1,
        revision,
        text: revision === 2 ? "Rewrote the draft" : "Unrelated edit",
        ...(revision === 2 ? { restated: ["draft-ops"] } : {}),
      });
    }

    const sliceDocs = (maxRev: number): Record<number, string> => {
      const subset: Record<number, string> = {};
      for (const [revKey, html] of Object.entries(documents)) {
        const rev = Number(revKey);
        if (rev <= maxRev) subset[rev] = html;
      }
      return subset;
    };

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
    if (Result.isSuccess(duplicateResult)) {
      throw new Error("The duplicate undo must be refused");
    }
    if (duplicateResult.failure.finding.code !== "withdrawn-event") {
      throw duplicateResult.failure;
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
      const reading = (yield* servedReading(
        TAIL_PAGE,
        log.slice(0, heldAt),
      )) as ServedReading;
      const key = reading.browser!.basis.key!;
      const tail = yield* servedReading(TAIL_PAGE, log.slice(0, through), {
        presence,
        held: key,
      });
      if (!("since" in tail)) {
        throw new Error(`Expected tail patch for case: ${name}`);
      }
      const whole = yield* servedReading(TAIL_PAGE, log.slice(0, through), {
        presence,
      });
      cases.push({ name, held: reading, tail, whole });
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
        awaits: {
          when: { active: [true] },
          value: "set",
        },
        verbs: {
          set: {
            unit: "widget",
            record: { kind: "value", attr: "value" },
          },
        },
      },
    };
    const typed = leafPage("Typed", '<lf-value-ask id="typed" active></lf-value-ask>');
    const protoObj = JSON.parse('{"__proto__":{"n":1}}') as Record<string, unknown>;
    for (const [name, values] of [
      ["false, then 0", [false, 0]],
      ['[], then [""]', [[], [""]]],
      ["{}, then __proto__", [{}, protoObj]],
    ] as const) {
      const sets = values.map((value) => ({
        kind: "action",
        widget: "typed",
        verb: "set",
        detail: { value },
        answered: true,
      }));
      const reading = (yield* servedReading(typed, sets.slice(0, 1), {
        registry: valueAskRegistry,
      })) as ServedReading;
      const key = reading.browser!.basis.key!;
      const tail = yield* servedReading(typed, sets, {
        registry: valueAskRegistry,
        held: key,
      });
      if (!("since" in tail)) {
        throw new Error(`Expected tail patch for case: ${name}`);
      }
      const whole = yield* servedReading(typed, sets, {
        registry: valueAskRegistry,
      });
      cases.push({ name, held: reading, tail, whole });
    }

    const heldData = servedData(
      {
        rewritten: ["run-1", "Before.\n"],
        cleared: ["run-2", "Gone.\n"],
        still: ["run-3", "Unmoved.\n"],
      },
      "text-document",
    );
    const nextData = servedData(
      {
        rewritten: ["run-4", "After.\n"],
        still: ["run-3", "Unmoved.\n"],
        set: ["run-5", "New.\n"],
      },
      "text-document",
    );
    const reading = (yield* servedReading(TAIL_PAGE, TAIL_LOG, {
      data: heldData,
    })) as ServedReading;
    const key = reading.browser!.basis.key!;
    const tail = yield* servedReading(TAIL_PAGE, TAIL_LOG, {
      data: nextData,
      held: key,
    });
    if (!("since" in tail)) {
      throw new Error("Expected tail patch for case: data sources written");
    }
    const whole = yield* servedReading(TAIL_PAGE, TAIL_LOG, { data: nextData });
    cases.push({ name: "data sources written", held: reading, tail, whole });

    return cases;
  });

  const servedQuestionRow = Effect.gen(function* () {
    const state = (yield* servedReading(WORK_LISTS_PAGE, BOTH_SIDES)) as ServedReading;
    const row = state.browser!.views["1"]!.work_lists.questions.find(
      (item) => item.kind === "question" && item.thread === null,
    );
    if (row === undefined) {
      throw new Error("Expected a page-level widget question row");
    }
    return row;
  });

  const records = yield* servedSummary([
    { kind: "comment", text: "Is the second step right?" },
    {
      kind: "reply",
      author: "agent",
      agent: "Agent",
      parent: "e1",
      responds: "e1",
      text: "Yes.",
    },
    { kind: "read", messages: [{ message: "e2", version: "e2" }] },
    { kind: "comment", text: "And the third?" },
  ]);
  const threadsById = Object.fromEntries(records.threads.map((t) => [t.id, t]));
  const workflowsById = Object.fromEntries(records.workflows.map((w) => [w.id, w]));

  const boardExample = (defaultLayer["lf-board"] as { readonly example: string })
    .example;

  return {
    question_values: questionValueCases(),
    thread: threadsById["e1"],
    workflow: workflowsById["e4"],
    state: yield* servedAnswer(PAGE),
    activity: ((yield* servedReading(PAGE, [], { presence: HELD })) as ServedReading)
      .activity,
    gestures: yield* gestureSequence,
    tails: yield* tailCases,
    question_row: yield* servedQuestionRow,
    state_definitions: stateDefinitionCases(),
    readings: {
      "thread move owes nothing": yield* servedSummary([
        { kind: "comment", text: "Lay the feeder work out on a board." },
        {
          kind: "reply",
          author: "agent",
          agent: "Agent",
          parent: "e1",
          responds: "e1",
          text: `Here is the board. Which card goes first?\n\n${boardExample}`,
          question: true,
        },
        {
          kind: "action",
          widget: "feeder-board",
          verb: "move",
          detail: {
            unit: "card-baffle",
            value: "col-doing",
            rank: "0i",
          },
        },
      ]),
      "rewritten twice": yield* servedSummary(REWRITTEN_TWICE),
      "a reply answered": yield* servedSummary(ANSWERED_REPLY),
      "a reaction answered": yield* servedSummary(ANSWERED_REACTION),
      question: yield* servedAnswer(PAGE, [QUESTION]),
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
        {
          kind: "reply",
          author: "agent",
          agent: "Agent",
          session: "served-records",
          parent: "e2",
          responds: "e2",
          text: "Rebuilding it.",
          task: { title: "Rebuild the chart" },
        },
        {
          kind: "reply",
          author: "agent",
          agent: "Agent",
          session: "served-records",
          parent: "e2",
          text: "And checking the colours.",
          task: { title: "Check the colours" },
        },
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
