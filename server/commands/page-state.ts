/**
 * Agent-facing `leaf page state` projection and CLI command.
 *
 * Reads page context and presence once, folds into pure domain readings once,
 * and projects whole-page, widget, or thread state directly without building
 * browser-only wire payloads. Exposes an injectable `drawVisuals` seam for
 * out-of-lock visual-part rendering.
 */
import { BunHttpClient } from "@effect/platform-bun";
import {
  DateTime,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  type PlatformError,
  Predicate,
  Schema,
} from "effect";
import { Argument, Command, Flag } from "effect/cli";
import {
  type RunningServiceRecord,
  runningServerWithUrl,
} from "../agents/claims";
import { HarnessReaders } from "../agents/harnesses";
import { presence } from "../agents/presence";
import { resultCommand } from "../platform/command-result";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { ProcessInfo } from "../platform/process-info";
import { RefusedError } from "../platform/refusals";
import {
  type ActiveLoadedRevision,
  authoredDigest,
  authoredFiles,
  authoredRoots,
  withActivatedPage,
} from "../records/activation";
import {
  type ServedWorkflow,
  viewThreadLeading,
  workLists,
  workState,
} from "../records/activity";
import {
  checkFindingJson,
  makeCheckFinding,
  quotePy,
} from "../records/check-findings";
import type { EventRecord, FoldedMessage } from "../records/events";
import { unacknowledged } from "../records/events";
import {
  type StoredDataSnapshot,
  anchorContext,
  constructedContent,
  eventFacts,
} from "../records/facts";
import type { EventRefusedError } from "../records/findings";
import {
  type PageDataBindingInventoryEntry,
  pageDataBindingInventory,
} from "../records/page-data";
import {
  AuthoredOrders,
  type CanonicalReport,
  type StateProjection,
  canonicalReports,
  foldedPositions,
  retirementOutcomes,
} from "../records/projection";
import { viewedAt } from "../records/reader";
import {
  type DrawnVisual,
  type DrawnVisualPart,
  drawnVisuals,
} from "../records/render-reading";
import { loggedId } from "../records/source-checks";
import { type WorkRecord, answered, isOpen } from "../records/standing";
import { seenRevision, unreadContent } from "../records/tasks-workflows";
import {
  activeSummaries,
  idSubject,
  threadNames,
  threadWidgets,
} from "../records/threads";
import type { DuplicateEventIdError } from "../records/transaction";
import {
  dataErrors,
  dataRefused,
  readData,
  sourceFilePath,
} from "../source/data";
import { boundPaths, grantedFiles } from "../source/file-bindings";
import type { LfElementRecord } from "../source/html";
import { readLayerRecord, readPageCandidate } from "../source/layer";
import { pagePassages } from "../source/passages";
import { type RegistryObject, stateSpecs } from "../source/registry";
import {
  latestRevision,
  loadRevision,
  revisionLabels,
  stampedVersion,
  versionDescriptors,
} from "../source/revisions";
import {
  DATA_DIR,
  canonicalPath,
  resolvePageDir,
} from "../storage/files";
import type { RecordCorruptError } from "../storage/records";
import { StateHome } from "../storage/state-home";

/** Default message count for `leaf page state PAGE THREAD`. */
const HISTORY_LIMIT = 50;

// ============================================================================
// Output Schemas (`resultCommand` -> `--help` RESULT / TYPES)
// ============================================================================

const AnyRecord = Schema.Record(Schema.String, Schema.Unknown);

const LayerSchema = Schema.Struct({
  packages: Schema.Array(Schema.String),
}).annotate({ identifier: "LayerSelection" });

const ActiveRevisionSchema = Schema.Struct({
  revision: Schema.Int,
  version: Schema.NullOr(Schema.Int),
  url: Schema.String,
  label: Schema.String,
  executable: Schema.String,
  activated_at: Schema.String,
  file: Schema.String.annotateKey({
    description: "captured HTML path below the page directory",
  }),
}).annotate({ identifier: "ActiveRevision" });

const VersionEntrySchema = Schema.Struct({
  version: Schema.Int,
  revision: Schema.Int,
  url: Schema.String,
}).annotate({ identifier: "VersionEntry" });

const PageSourceSchema = Schema.Struct({
  file: Schema.String,
  digest: Schema.String.annotateKey({
    description: "digest of index.html and page/ for `page stamp --replace`",
  }),
  live: Schema.Boolean.annotateKey({
    description: "whether the saved source is active",
  }),
  error: Schema.NullOr(Schema.String).annotateKey({
    description: "activation error when the saved source could not go live",
  }),
}).annotate({ identifier: "PageSource" });

const VisualPartSchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
});

const PageElementSchema = Schema.Struct({
  tag: Schema.String,
  id: Schema.NullOr(Schema.String),
  line: Schema.Int,
  thread: Schema.NullOr(Schema.String),
  order: Schema.optionalKey(
    Schema.Record(
      Schema.String,
      Schema.Record(Schema.String, Schema.Array(Schema.String)),
    ),
  ),
  parts: Schema.optionalKey(Schema.Array(VisualPartSchema)),
}).annotate({ identifier: "PageElement" });

const GrantedFileEntrySchema = Schema.Struct({
  path: Schema.String,
  label: Schema.optionalKey(Schema.String),
  error: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "GrantedFile" });

const DataBindingConsumerSchema = Schema.Struct({
  widget: Schema.NullOr(Schema.String),
  input: Schema.String,
  document: Schema.String,
});

const DataBindingEntrySchema = Schema.Struct({
  contract: Schema.String,
  consumers: Schema.Array(DataBindingConsumerSchema),
}).annotate({ identifier: "DataBinding" });

const WorkListRowSchema = Schema.Struct({
  kind: Schema.Literals(["task", "question"]),
  id: Schema.String,
  owner: Schema.Literals(["user", "agent"]),
  subject: AnyRecord,
  thread: Schema.NullOr(Schema.String),
  also: Schema.Array(Schema.String),
}).annotate({ identifier: "WorkListRow" });

const ThreadSummarySchema = Schema.Struct({
  id: Schema.String,
  title: Schema.NullOr(Schema.String),
  anchor: Schema.NullOr(AnyRecord),
  resolved: Schema.NullOr(Schema.String),
  unread: Schema.optionalKey(Schema.Array(Schema.String)),
  leading: Schema.optionalKey(Schema.NullOr(Schema.String)),
  summaries: Schema.optionalKey(Schema.Array(AnyRecord)),
  about: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
}).annotate({ identifier: "ThreadSummary" });

const OwedAnswerSchema = Schema.Struct({
  id: Schema.String,
  answer: AnyRecord,
});

const ActivitySummarySchema = Schema.Struct({
  presence: Schema.Literals(["here", "away", "gone"]),
  state: Schema.Literals(["running", "stalled", "waiting", "idle"]),
  reason: Schema.NullOr(Schema.String),
  intervention: Schema.NullOr(Schema.Literals(["terminal", "nudge", "reclaim"])),
  detail: Schema.String,
  detail_source: Schema.NullOr(
    Schema.Struct({ event_id: Schema.String, item: Schema.String }),
  ),
  observed: Schema.String,
  observed_kind: Schema.NullOr(Schema.String),
  counts: Schema.Struct({
    running: Schema.Int,
    waiting: Schema.Int,
    stalled: Schema.Int,
    undelivered: Schema.Int,
  }),
  ts: Schema.NullOr(Schema.String),
  next_transition_at: Schema.NullOr(Schema.String),
  answers: Schema.Array(OwedAnswerSchema).annotateKey({
    description: "answers the agent owes, each with its task id and answer ref",
  }),
}).annotate({ identifier: "ActivitySummary" });

const OmittedCountsSchema = Schema.Struct({
  ended_questions: Schema.optionalKey(Schema.Int),
  ended_tasks: Schema.optionalKey(Schema.Int),
  resolved_threads: Schema.optionalKey(Schema.Int),
}).annotate({
  identifier: "OmittedCounts",
  description: "counts omitted by default (pass --all to include them)",
});

const WholePageStateSchema = Schema.Struct({
  page: Schema.String.annotateKey({ description: "canonical page directory" }),
  layer: LayerSchema,
  title: Schema.String,
  active: Schema.NullOr(ActiveRevisionSchema).annotateKey({
    description: "live revision and its captured HTML file, or null before r1",
  }),
  versions: Schema.Array(VersionEntrySchema),
  source: PageSourceSchema,
  handover: AnyRecord,
  listening: Schema.Boolean,
  cursor: Schema.Int,
  user_unacknowledged: Schema.Int,
  agent: Schema.String,
  session_alive: Schema.NullOr(Schema.Boolean),
  claim_session: Schema.NullOr(Schema.String),
  session_name: Schema.NullOr(Schema.String),
  session_cwd: Schema.NullOr(Schema.String),
  turn: Schema.NullOr(Schema.String),
  turn_closed: Schema.NullOr(Schema.String),
  viewed: Schema.NullOr(Schema.Finite).annotateKey({
    description: "epoch seconds when a browser last viewed the page, or null",
  }),
  unacknowledged: Schema.Int,
  event_seq: Schema.Int.annotateKey({
    description: "latest event seq folded into this snapshot",
  }),
  server: Schema.NullOr(AnyRecord),
  elements: Schema.Array(PageElementSchema),
  state: Schema.Array(AnyRecord).annotateKey({
    description: "widget actions currently in force",
  }),
  reports: Schema.Array(AnyRecord),
  data: Schema.Struct({
    dir: Schema.String,
    errors: Schema.Array(Schema.String),
  }),
  files: Schema.Record(Schema.String, GrantedFileEntrySchema),
  work_lists: Schema.Struct({
    questions: Schema.Array(WorkListRowSchema),
    tasks: Schema.Array(WorkListRowSchema),
  }),
  questions: Schema.Array(AnyRecord),
  tasks: Schema.Array(AnyRecord),
  threads: Schema.Array(ThreadSummarySchema),
  activity: ActivitySummarySchema,
  workflows: Schema.Array(AnyRecord),
  seen: Schema.NullOr(
    Schema.Struct({ revision: Schema.Int, label: Schema.String }),
  ),
  data_bindings: Schema.optionalKey(
    Schema.Record(Schema.String, DataBindingEntrySchema),
  ),
  omitted: Schema.optionalKey(OmittedCountsSchema),
  findings: Schema.optionalKey(Schema.Array(AnyRecord)),
}).annotate({ identifier: "WholePageState" });

const WidgetPageStateSchema = Schema.Struct({
  page: Schema.String,
  widget: PageElementSchema,
  state: Schema.Array(AnyRecord),
  reports: Schema.Array(AnyRecord),
  activity: Schema.Struct({ answers: Schema.Array(OwedAnswerSchema) }),
  workflows: Schema.Array(AnyRecord),
  questions: Schema.Array(AnyRecord),
  tasks: Schema.Array(AnyRecord),
  findings: Schema.optionalKey(Schema.Array(AnyRecord)),
}).annotate({ identifier: "WidgetPageState" });

const ThreadPageStateSchema = Schema.Struct({
  page: Schema.String,
  thread: ThreadSummarySchema,
  history: Schema.Struct({
    after: Schema.Int,
    limit: Schema.Int,
    next_after: Schema.NullOr(Schema.Int),
  }),
  content_source: Schema.Struct({
    kind: Schema.Literal("thread"),
    thread: Schema.String,
  }),
  content: Schema.Array(AnyRecord),
  elements: Schema.Array(PageElementSchema),
  state: Schema.Array(AnyRecord),
  reports: Schema.Array(AnyRecord),
  activity: Schema.Struct({ answers: Schema.Array(OwedAnswerSchema) }),
  workflows: Schema.Array(AnyRecord),
  questions: Schema.Array(AnyRecord),
  tasks: Schema.Array(AnyRecord),
  findings: Schema.optionalKey(Schema.Array(AnyRecord)),
}).annotate({ identifier: "ThreadPageState" });

const PageStateResultSchema = Schema.Union([
  WholePageStateSchema,
  WidgetPageStateSchema,
  ThreadPageStateSchema,
]);

export type WholePageState = typeof WholePageStateSchema.Type;
export type WidgetPageState = typeof WidgetPageStateSchema.Type;
export type ThreadPageState = typeof ThreadPageStateSchema.Type;
export type PageStateResult = typeof PageStateResultSchema.Type;

// ============================================================================
// Pure typed projection helpers
// ============================================================================

const stripLeadingSlash = (url: string): string =>
  url.startsWith("/") ? url.slice(1) : url;

interface PageElement {
  readonly tag: string;
  readonly id: string | null;
  readonly line: number;
  readonly thread: string | null;
  readonly order?: Readonly<
    Record<string, Readonly<Record<string, ReadonlyArray<string>>>>
  >;
  readonly parts?: ReadonlyArray<DrawnVisualPart>;
}

interface StateActionEntry {
  readonly widget: string;
  readonly unit: string;
  readonly verb: string;
  readonly detail: Readonly<Record<string, unknown>>;
  readonly revision: number;
  readonly seq: number;
  readonly thread: string | null;
  readonly [key: string]: unknown;
}

interface RenderedWorkRecord extends WorkRecord {
  readonly answered: boolean;
}

interface ThreadSummaryEntry {
  readonly id: string;
  readonly title: string | null;
  readonly anchor: Record<string, unknown> | null;
  readonly resolved: string | null;
  readonly unread?: ReadonlyArray<string>;
  readonly leading?: string | null;
  readonly summaries?: ReadonlyArray<Record<string, unknown>>;
  readonly about?: Readonly<Record<string, string>>;
}

const elementOrders = (
  record: LfElementRecord,
  orders: AuthoredOrders,
  projection: StateProjection,
  registry: RegistryObject,
):
  | Readonly<Record<string, Readonly<Record<string, ReadonlyArray<string>>>>>
  | undefined => {
  const owner = record.attrs.id;
  if (owner === undefined) return undefined;
  const entry = registry[record.tag];
  if (!Predicate.isObject(entry)) return undefined;
  const specs = stateSpecs(entry as RegistryObject).filter(
    ([, spec]) => spec.record?.kind === "position",
  );
  if (specs.length === 0) return undefined;
  const result: Record<string, Record<string, ReadonlyArray<string>>> = {};
  for (const [verb, spec] of specs) {
    result[verb] = Object.fromEntries(
      foldedPositions(owner, verb, spec.record!, orders, projection),
    );
  }
  return result;
};

const makeElement = (
  record: LfElementRecord,
  thread: string | null,
  order:
    | Readonly<Record<string, Readonly<Record<string, ReadonlyArray<string>>>>>
    | undefined,
  identity?: string,
  parts?: ReadonlyArray<DrawnVisualPart>,
): PageElement => ({
  tag: record.tag,
  id: identity ?? record.attrs.id ?? null,
  line: record.line,
  thread,
  ...(order !== undefined ? { order } : {}),
  ...(parts !== undefined ? { parts } : {}),
});

const stateEntry = (
  coordinate: readonly [string, string, string],
  event: Readonly<{
    readonly verb: string;
    readonly detail: Readonly<Record<string, unknown>>;
    readonly revision: number;
    readonly seq: number;
  }>,
  facts: Readonly<Record<string, unknown>>,
  thread: string | null = null,
): StateActionEntry => ({
  ...facts,
  widget: coordinate[0],
  unit: coordinate[1],
  verb: event.verb,
  detail: event.detail,
  revision: event.revision,
  seq: event.seq,
  thread,
});

const compareStrings = (a: string, b: string): number =>
  a < b ? -1 : a > b ? 1 : 0;

const compactWholePage = (
  questions: ReadonlyArray<RenderedWorkRecord>,
  tasks: ReadonlyArray<RenderedWorkRecord>,
  threads: ReadonlyArray<ThreadSummaryEntry>,
) => {
  const openQuestions = questions.filter((item) => isOpen(item));
  const openTasks = tasks.filter((item) => isOpen(item));
  const endedQuestions = questions.length - openQuestions.length;
  const endedTasks = tasks.length - openTasks.length;

  const openRecordThreads = new Set<string>();
  for (const item of [...openQuestions, ...openTasks]) {
    if (item.thread !== null) openRecordThreads.add(item.thread);
  }

  const openThreads = threads.filter(
    (thread) => thread.resolved === null || openRecordThreads.has(thread.id),
  );
  const resolvedThreads = threads.length - openThreads.length;

  const omitted: {
    ended_questions?: number;
    ended_tasks?: number;
    resolved_threads?: number;
  } = {};
  if (endedQuestions > 0) omitted.ended_questions = endedQuestions;
  if (endedTasks > 0) omitted.ended_tasks = endedTasks;
  if (resolvedThreads > 0) omitted.resolved_threads = resolvedThreads;

  return {
    questions: openQuestions,
    tasks: openTasks,
    threads: openThreads,
    omitted: Object.keys(omitted).length > 0 ? omitted : undefined,
  };
};

const MESSAGE_COPY_KEYS = [
  "kind",
  "ts",
  "author",
  "agent",
  "session",
  "parent",
  "responds",
  "ephemeral",
  "revision",
  "anchor",
  "edited",
  "withdrawn",
  "suggestion",
  "viewing",
  "text",
  "emoji",
  "drawing",
] as const;

// ============================================================================
// Core `pageState` & `cmdPageState` Effect workflows
// ============================================================================

type VisualsDrawer = (
  pageDir: string,
  revision: number,
) => Effect.Effect<Readonly<Record<string, DrawnVisual>>>;

const noopDrawVisuals: VisualsDrawer = () => Effect.succeed({});

export interface PageStateOptions {
  readonly target?: string | undefined;
  readonly after?: number | undefined;
  readonly limit?: number | undefined;
  readonly includeFinished?: boolean | undefined;
  /** Include `data_bindings` on whole-page reads (default `false` in `pageState`, `true` in `cmdPageState`). */
  readonly includeDataBindings?: boolean | undefined;
  /** Pre-loaded active revision from `withActivatedPage` to avoid re-parsing. */
  readonly activeLoaded?: ActiveLoadedRevision | null | undefined;
  /** Explicit clock override for deterministic tests. */
  readonly nowIso?: string | undefined;
}

interface PageStateInternalResult {
  readonly state: PageStateResult;
  /** Present when a visual widget had no cached `parts` and awaits an out-of-lock draw. */
  readonly undrawnVisualRevision: number | null;
}

const requireLayerRecord = Effect.fnUntraced(function* (pageDir: string) {
  const layer = yield* readLayerRecord(pageDir);
  if (layer === null) {
    const finding = makeCheckFinding("no-layer", "", { page: pageDir });
    return yield* new RefusedError({
      reason: finding.text,
      findings: [checkFindingJson(finding)],
    });
  }
  return layer;
});

const loadActiveRevision = Effect.fnUntraced(function* (
  pageDir: string,
  events: ReadonlyArray<EventRecord>,
  preloaded: ActiveLoadedRevision | null | undefined,
): Effect.fn.Return<
  ActiveLoadedRevision | null,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const latest = latestRevision(events);
  if (latest === null) return null;
  if (
    preloaded !== undefined &&
    preloaded !== null &&
    preloaded.revision === latest
  ) {
    return preloaded;
  }
  const loaded = yield* loadRevision(pageDir, latest, events);
  return {
    revision: loaded.revision,
    name: loaded.name,
    activatedAt: loaded.activatedAt,
    htmlRelPath: loaded.htmlRelPath,
    executable: loaded.executable,
    digest: loaded.artifact.digest,
    reading: loaded.reading,
  };
});

/**
 * Compute page, widget, or thread state from one transaction-consistent
 * snapshot in a single pass.
 */
const buildPageState = Effect.fn("pageState.buildPageState")(function* (
  pageDir: string,
  events: ReadonlyArray<EventRecord>,
  sourceError: string | null = null,
  options: PageStateOptions = {},
): Effect.fn.Return<
  PageStateInternalResult,
  RefusedError | RecordCorruptError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock | StateHome | HarnessReaders
> {
  const pathService = yield* Path.Path;
  const resolvedPageDir = yield* canonicalPath(pageDir);
  const target = options.target;
  const includeFinished = options.includeFinished ?? true;

  const layer = yield* requireLayerRecord(resolvedPageDir);
  const activeLoaded = yield* loadActiveRevision(
    resolvedPageDir,
    events,
    options.activeLoaded,
  );

  let registry: RegistryObject | null;
  if (activeLoaded !== null) {
    registry = activeLoaded.reading.registry;
  } else {
    registry = yield* readPageCandidate(resolvedPageDir).pipe(
      Effect.map((c) => (c !== null ? c.registry : null)),
      Effect.catchTag("RefusedError", () => Effect.succeed(null)),
    );
  }

  const { source: sourcePath, companions: companionsDir } = authoredRoots(
    resolvedPageDir,
    pathService,
  );
  const [present, storedData, viewed, server, files, authored, nowIso] =
    yield* Effect.all(
      [
        presence(resolvedPageDir, events),
        readData(resolvedPageDir, registry),
        viewedAt(resolvedPageDir),
        runningServerWithUrl(resolvedPageDir),
        grantedFiles(resolvedPageDir),
        authoredFiles(sourcePath, companionsDir),
        options.nowIso !== undefined
          ? Effect.succeed(options.nowIso)
          : DateTime.now.pipe(Effect.map(DateTime.formatIso)),
      ],
      { concurrency: "unbounded" },
    );

  const work = workState(
    resolvedPageDir,
    events,
    activeLoaded !== null ? activeLoaded.reading : null,
    activeLoaded !== null ? activeLoaded.revision : null,
    present,
    nowIso,
  );
  const durable = work.durable;

  const activeDescriptor =
    activeLoaded !== null
      ? {
          revision: activeLoaded.revision,
          version: stampedVersion(events, activeLoaded.revision),
          url: `revisions/${activeLoaded.name}.html`,
          label: revisionLabels(events, [activeLoaded.revision])[
            activeLoaded.revision
          ]!,
          executable: activeLoaded.executable,
          activated_at: activeLoaded.activatedAt,
          file: activeLoaded.htmlRelPath,
        }
      : null;

  const versions = versionDescriptors(events).map((v) => ({
    ...v,
    url: stripLeadingSlash(v.url),
  }));

  const seenRev = seenRevision(events);
  const seen =
    seenRev !== null
      ? {
          revision: seenRev,
          label: revisionLabels(events, [seenRev])[seenRev]!,
        }
      : null;

  const {
    workflows: _wf,
    own_tasks: _ot,
    records: _rec,
    answers: foldedAnswers,
    ...activityBase
  } = work.activity;
  const activityAnswers = foldedAnswers.map((item) => ({
    id: item.task,
    answer: item.answer as unknown as Record<string, unknown>,
  }));
  const activity = {
    ...activityBase,
    answers: activityAnswers,
  };

  // Page-scoped tasks exist even before revision 1 so `activity.state`,
  // `tasks`, and `work_lists.tasks` stay coherent.
  const allTasks: ReadonlyArray<RenderedWorkRecord> = work.tasks.map(
    (record) => ({
      ...record,
      answered: answered(record),
    }),
  );

  let title = "";
  let elements: Array<PageElement> = [];
  let stateEntries: Array<StateActionEntry> = [];
  let reports: Array<CanonicalReport> = [];
  let allQuestions: ReadonlyArray<RenderedWorkRecord> = [];
  let lists = workLists(work.workflows, allTasks, durable.threads, new Map());
  let threadsList: Array<ThreadSummaryEntry> = [];

  if (activeLoaded !== null && registry !== null) {
    const docReading = durable.document!;
    const parser = docReading.document;
    const docProjection = docReading.projection;
    const threadReading = durable.thread;
    title = parser.title;

    const drawn = yield* drawnVisuals(
      resolvedPageDir,
      activeLoaded.digest,
      storedData.version,
    );

    const pageOrders = new AuthoredOrders(parser.byId, registry);
    elements = parser.lfElements.map((rec) => {
      const id = rec.attrs.id ?? "";
      const visual = id.length > 0 ? drawn[id] : undefined;
      return makeElement(
        rec,
        null,
        elementOrders(rec, pageOrders, docProjection, registry),
        undefined,
        visual !== undefined ? visual.parts : undefined,
      );
    });

    const pageInForce = [...docProjection.actions.values()];
    const pageFacts = eventFacts(
      durable,
      pageInForce.map((e) => e.event as unknown as FoldedMessage),
    );
    stateEntries = pageInForce.map((entry) =>
      stateEntry(
        entry.coordinate,
        entry.event,
        pageFacts.get(entry.event.id) ?? {},
      ),
    );

    reports = canonicalReports(docProjection);

    const threadOrders = new AuthoredOrders(threadReading.byId, registry);
    for (const [widget, rec] of threadReading.byId) {
      elements.push(
        makeElement(
          rec,
          threadReading.threadByWidget.get(widget) ?? null,
          elementOrders(rec, threadOrders, threadReading.projection, registry),
          widget,
        ),
      );
    }
    elements.sort(
      (a, b) =>
        compareStrings(a.thread ?? "", b.thread ?? "") || a.line - b.line,
    );

    const threadInForce = [...threadReading.projection.actions.values()];
    const threadFacts = eventFacts(
      durable,
      threadInForce.map((e) => e.event as unknown as FoldedMessage),
    );
    for (const entry of threadInForce) {
      stateEntries.push(
        stateEntry(
          entry.coordinate,
          entry.event,
          threadFacts.get(entry.event.id) ?? {},
          threadReading.threadByWidget.get(entry.coordinate[0]) ?? null,
        ),
      );
    }
    stateEntries.sort(
      (a, b) =>
        compareStrings(a.widget, b.widget) ||
        compareStrings(a.unit, b.unit) ||
        compareStrings(a.verb, b.verb),
    );

    allQuestions = durable.questions.all.map((record) => ({
      ...record,
      answered: answered(record),
    }));
    const allRecords: ReadonlyArray<WorkRecord> = [...allQuestions, ...allTasks];
    lists = workLists(
      work.workflows,
      allRecords,
      durable.threads,
      docReading.within,
    );

    const unreadByThread = unreadContent(events, durable.threads, threadReading);
    const rawThreadSummaries = [...durable.threads.entries()].map(
      ([threadId, thread]) => ({
        id: threadId,
        title: thread.title,
        anchor: (thread.anchor as Record<string, unknown> | null) ?? null,
        resolved: thread.resolved !== null ? thread.resolved.author : null,
      }),
    );
    const leadingByThread = viewThreadLeading(
      allRecords,
      rawThreadSummaries,
      durable.threads,
      work.workflows,
    );

    threadsList = rawThreadSummaries.map((t) => ({
      ...t,
      unread: [...(unreadByThread.get(t.id)?.keys() ?? [])],
      leading: leadingByThread.get(t.id) ?? null,
    }));
  }

  const workflows: ReadonlyArray<ServedWorkflow> = work.workflows;

  // --- Whole-page read ---
  if (target === undefined) {
    const compacted = includeFinished
      ? {
          questions: allQuestions,
          tasks: allTasks,
          threads: threadsList,
          omitted: undefined,
        }
      : compactWholePage(allQuestions, allTasks, threadsList);

    const dataBindings: Readonly<
      Record<string, PageDataBindingInventoryEntry>
    > | undefined = options.includeDataBindings
      ? registry !== null
        ? yield* pageDataBindingInventory(
            resolvedPageDir,
            registry,
            events,
            activeLoaded !== null
              ? {
                  revision: activeLoaded.revision,
                  document: activeLoaded.reading.document,
                  registry: activeLoaded.reading.registry,
                }
              : null,
          ).pipe(
            Effect.mapError((err) =>
              err._tag === "DataContractError" ? dataRefused(err) : err,
            ),
          )
        : {}
      : undefined;

    const wholeState: WholePageState = {
      page: resolvedPageDir,
      layer,
      title,
      active: activeDescriptor,
      versions,
      source: {
        file: "index.html",
        digest: authoredDigest(authored),
        live: sourceError === null && activeDescriptor !== null,
        error: sourceError,
      },
      handover: present.handover as Record<string, unknown>,
      listening: present.listening,
      cursor: present.cursor,
      user_unacknowledged: present.user_unacknowledged,
      agent: present.agent,
      session_alive: present.session_alive,
      claim_session: present.claim_session,
      session_name: present.session_name,
      session_cwd: present.session_cwd,
      turn: present.turn,
      turn_closed: present.turn_closed,
      viewed,
      unacknowledged: unacknowledged(events, present.cursor).length,
      event_seq: events.length > 0 ? events[events.length - 1]!.seq : 0,
      server: server as RunningServiceRecord | null as Record<
        string,
        unknown
      > | null,
      elements,
      state: stateEntries,
      reports: reports.map((r) => ({ ...r })),
      data: {
        dir: DATA_DIR,
        errors: [...dataErrors(storedData)],
      },
      files,
      work_lists: {
        questions: [...lists.questions],
        tasks: [...lists.tasks],
      },
      questions: compacted.questions.map(
        (q) => q as unknown as Record<string, unknown>,
      ),
      tasks: compacted.tasks.map(
        (t) => t as unknown as Record<string, unknown>,
      ),
      threads: compacted.threads,
      activity,
      workflows: workflows.map((w) => ({ ...w })),
      seen,
      ...(dataBindings !== undefined ? { data_bindings: dataBindings } : {}),
      ...(compacted.omitted !== undefined ? { omitted: compacted.omitted } : {}),
    };

    return { state: wholeState, undrawnVisualRevision: null };
  }

  // --- Resolve target (`widget` or `thread`) using already-loaded revision ---
  const pageWidgets = new Set<string>();
  if (activeLoaded !== null && registry !== null) {
    for (const [id, rec] of activeLoaded.reading.document.byId) {
      if (Object.hasOwn(registry, rec.tag)) pageWidgets.add(id);
    }
  }
  const structure = durable.structure;
  const names =
    activeLoaded !== null ? durable.thread.threadByName : threadNames(events);
  const byWidget =
    activeLoaded !== null
      ? durable.thread.threadByWidget
      : threadWidgets(structure, names);
  const enclosing =
    activeLoaded !== null
      ? activeLoaded.reading.within
      : new Map<string, ReadonlyArray<string>>();
  const subject = idSubject(events, pageWidgets, byWidget, enclosing, target, names);

  if (subject === null) {
    const held = loggedId(resolvedPageDir, work, target);
    return yield* new RefusedError({
      reason:
        `${quotePy(target)} names no thread or widget on this page` +
        (held !== null ? `; ${held}` : ""),
    });
  }

  // --- Widget target ---
  if (subject.kind === "widget") {
    if (options.after !== undefined || options.limit !== undefined) {
      return yield* new RefusedError({
        reason: `${quotePy(target)} is a widget; --after and --limit page a thread`,
      });
    }
    const widgetId = subject.id;
    const inside = (el: unknown): boolean =>
      Predicate.isString(el) && (enclosing.get(el) ?? []).includes(widgetId);
    const widgetElement = elements.find(
      (el) => el.id === widgetId && el.thread === null,
    )!;
    const widgetWorkflows = workflows.filter(
      (item) => item.subject.kind === "widget" && inside(item.subject.id),
    );
    const wfTaskIds = new Set(widgetWorkflows.map((w) => w.task));
    const widgetState: WidgetPageState = {
      page: resolvedPageDir,
      widget: widgetElement,
      state: stateEntries.filter(
        (r) => r.thread === null && (inside(r.widget) || inside(r.unit)),
      ),
      reports: reports
        .filter((r) => r.target.kind === "widget" && inside(r.target.id))
        .map((r) => ({ ...r })),
      activity: {
        answers: activity.answers.filter((a) => wfTaskIds.has(a.id)),
      },
      workflows: widgetWorkflows.map((w) => ({ ...w })),
      questions: allQuestions
        .filter(
          (q) =>
            q.thread === null &&
            q.source.kind === "widget" &&
            inside(q.source.id),
        )
        .map((q) => q as unknown as Record<string, unknown>),
      tasks: allTasks
        .filter(
          (t) =>
            t.thread === null &&
            t.source.subject?.["kind"] === "widget" &&
            inside(t.source.subject?.["id"]),
        )
        .map((t) => t as unknown as Record<string, unknown>),
    };

    const rawRegEntry =
      registry !== null ? registry[widgetElement.tag] : undefined;
    const isVisual =
      Predicate.isObject(rawRegEntry) && Predicate.isObject(rawRegEntry["visual"]);
    const undrawnVisualRevision =
      widgetElement.parts === undefined && isVisual && activeDescriptor !== null
        ? activeDescriptor.revision
        : null;

    return { state: widgetState, undrawnVisualRevision };
  }

  // --- Thread target ---
  const threadId = subject.id;
  const selected = threadsList.find((t) => t.id === threadId);
  if (selected === undefined || activeLoaded === null || registry === null) {
    return yield* new RefusedError({
      reason: `${quotePy(target)} names no thread or widget on this page`,
    });
  }

  const rawThread = durable.threads.get(threadId)!;
  const threadReading = durable.thread;
  const summariesMap = activeSummaries(events, durable.threads);
  const about = anchorContext(rawThread);
  const selectedThread: ThreadSummaryEntry = {
    ...selected,
    summaries: (summariesMap.get(threadId) ?? []).map((s) => ({ ...s })),
    ...(about !== null ? { about } : {}),
  };

  const after = options.after ?? 0;
  const limit = options.limit ?? HISTORY_LIMIT;
  const matching = rawThread.msgs.filter((msg) => msg.seq > after);
  const shown = matching.slice(0, limit);
  const history = {
    after,
    limit,
    next_after:
      matching.length > limit ? shown[shown.length - 1]!.seq : null,
  };

  const outcomes = retirementOutcomes(threadReading.projection.actions);
  const messageFacts = eventFacts(durable, shown);
  const granted = yield* boundPaths(resolvedPageDir);
  const grantedObj = Object.fromEntries(granted);

  const content: Array<Record<string, unknown>> = [];
  for (const event of shown) {
    const rawEv = event as unknown as Readonly<Record<string, unknown>>;
    const msg: Record<string, unknown> = {
      message: event.id,
      source: { kind: "message", event: event.id, seq: event.seq },
      edit: { kind: "thread", thread: threadId },
      content: [],
    };
    for (const key of MESSAGE_COPY_KEYS) {
      if (Object.hasOwn(rawEv, key) && rawEv[key] !== undefined) {
        msg[key] = rawEv[key];
      }
    }
    Object.assign(msg, messageFacts.get(event.id) ?? {});

    const fragment = threadReading.structure.fragments.get(event.id);
    if (fragment !== undefined) {
      const passages = pagePassages(fragment, registry, { decided: outcomes });
      const retired = new Set<string>([
        ...passages.retired.keys(),
        ...passages.gone.keys(),
      ]);
      msg["content"] = constructedContent({
        document: fragment,
        projection: threadReading.projection,
        spoken: threadReading.spoken,
        registry,
        stored: storedData as unknown as StoredDataSnapshot,
        pageDir: resolvedPageDir,
        files: grantedObj,
        outcomes,
        retired,
        thread: threadId,
        sourceFilePath: (source) =>
          sourceFilePath(resolvedPageDir, source, pathService),
      });
    }
    content.push(msg);
  }

  const threadWorkflows = workflows.filter((w) => w.thread === threadId);
  const wfTaskIds = new Set(threadWorkflows.map((w) => w.task));

  const threadState: ThreadPageState = {
    page: resolvedPageDir,
    thread: selectedThread,
    history,
    content_source: { kind: "thread", thread: threadId },
    content,
    elements: elements.filter((el) => el.thread === threadId),
    state: stateEntries.filter((r) => r.thread === threadId),
    reports: reports
      .filter((r) => threadReading.subjectThread(r.target) === threadId)
      .map((r) => ({ ...r })),
    activity: {
      answers: activity.answers.filter((a) => wfTaskIds.has(a.id)),
    },
    workflows: threadWorkflows.map((w) => ({ ...w })),
    questions: allQuestions
      .filter((q) => q.thread === threadId)
      .map((q) => q as unknown as Record<string, unknown>),
    tasks: allTasks
      .filter((t) => t.thread === threadId)
      .map((t) => t as unknown as Record<string, unknown>),
  };

  return { state: threadState, undrawnVisualRevision: null };
});

export interface CmdPageStateOptions {
  readonly after?: number | undefined;
  readonly limit?: number | undefined;
  readonly includeFinished?: boolean | undefined;
  readonly nowIso?: string | undefined;
  /**
   * Optional out-of-lock drawer invoked when targeting a visual widget whose
   * parts are not yet cached in `render-reading@57` or `drawn-visuals@74`.
   */
  readonly drawVisuals?: VisualsDrawer | undefined;
}

/**
 * Top-level `leaf page state` workflow: validates CLI flag combinations,
 * activates the saved source under one transaction, builds the requested state
 * snapshot in one pass, invokes the optional `drawVisuals` seam out-of-lock for
 * an uncached visual widget, and attaches a `source-not-activated` finding when
 * activation had an error.
 */
export const cmdPageState = Effect.fn("pageState.cmdPageState")(function* (
  pageDir: string,
  target?: string,
  options: CmdPageStateOptions = {},
): Effect.fn.Return<
  PageStateResult,
  | RefusedError
  | EventRefusedError
  | DuplicateEventIdError
  | RecordCorruptError
  | LockTimeoutError
  | FileLockError
  | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock | StateHome | HarnessReaders
> {
  const after = options.after;
  const limit = options.limit;
  const includeFinished = options.includeFinished ?? false;

  if (target === undefined && (after !== undefined || limit !== undefined)) {
    return yield* new RefusedError({
      reason: "--after and --limit page a thread; name one as ID",
    });
  }
  if (target !== undefined && includeFinished) {
    return yield* new RefusedError({
      reason:
        "--all applies only to whole-page state; omit it when naming a thread or widget",
    });
  }

  const resolvedPageDir = yield* canonicalPath(pageDir);
  const { state, undrawnVisualRevision, activationError } =
    yield* withActivatedPage(
      resolvedPageDir,
      ({ tx, activation, activeReading }) =>
        Effect.gen(function* () {
          const built = yield* buildPageState(
            resolvedPageDir,
            tx.events,
            activation.error,
            {
              target,
              after,
              limit,
              includeFinished,
              includeDataBindings: target === undefined,
              activeLoaded: activeReading,
              nowIso: options.nowIso,
            },
          );
          return {
            state: built.state,
            undrawnVisualRevision: built.undrawnVisualRevision,
            activationError: activation.error,
          };
        }),
      options.nowIso !== undefined
        ? { now: Effect.succeed(options.nowIso) }
        : {},
    );

  let result: PageStateResult = state;

  if (
    undrawnVisualRevision !== null &&
    "widget" in result &&
    result.widget.id !== null
  ) {
    const drawer = options.drawVisuals ?? noopDrawVisuals;
    const drawn = yield* drawer(resolvedPageDir, undrawnVisualRevision);
    const visual = drawn[result.widget.id];
    if (visual !== undefined) {
      result = {
        ...result,
        widget: { ...result.widget, parts: visual.parts },
      };
    }
  }

  if (activationError !== null) {
    const finding = checkFindingJson(
      makeCheckFinding("source-not-activated", "", { error: activationError }),
    );
    result = {
      ...result,
      findings: [...(result.findings ?? []), finding],
    };
  }

  return result;
});

// ============================================================================
// CLI Command (`leaf page state`)
// ============================================================================

const NonNegativeInt = Schema.Int.pipe(
  Schema.check(Schema.isGreaterThanOrEqualTo(0)),
);
const LimitInt = Schema.Int.pipe(
  Schema.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
);

const LivePageStateDeps = HarnessReaders.layer.pipe(
  Layer.provideMerge(StateHome.layer),
  Layer.provideMerge(FileLock.layer),
  Layer.provideMerge(ProcessInfo.layer),
  Layer.provideMerge(BunHttpClient.layer),
);

export const pageStateCommand = resultCommand(
  "state",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
    target: Argument.optional(
      Argument.String("target").pipe(
        Argument.withDescription("Optional thread/message or widget id."),
      ),
    ),
    after: Flag.optional(
      Flag.Int("after").pipe(
        Flag.withMetavar("SEQ"),
        Flag.withSchema(NonNegativeInt),
        Flag.withDescription("only the thread's messages after this sequence"),
      ),
    ),
    limit: Flag.optional(
      Flag.Int("limit").pipe(
        Flag.withMetavar("N"),
        Flag.withSchema(LimitInt),
        Flag.withDescription(
          "how many of the thread's messages to print (default: 50)",
        ),
      ),
    ),
    all: Flag.Boolean("all").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "include ended questions and tasks and resolved threads",
      ),
    ),
  },
  PageStateResultSchema,
  ({ page, target, after, limit, all }) =>
    Effect.gen(function* () {
      const pageDir = yield* resolvePageDir(page);
      return yield* cmdPageState(pageDir, Option.getOrUndefined(target), {
        after: Option.getOrUndefined(after),
        limit: Option.getOrUndefined(limit),
        includeFinished: all,
      }).pipe(
        Effect.catchTag("FileLockError", (err) =>
          Effect.fail(
            new RefusedError({
              reason: `not an initialized Leaf page: ${err.message}`,
            }),
          ),
        ),
      );
    }).pipe(Effect.provide(LivePageStateDeps)),
).pipe(
  Command.withDescription(
    "Print where the page, a thread, or a widget stands.",
  ),
);
