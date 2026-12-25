/**
 * Agent-facing `leaf page state` projection and CLI command.
 *
 * Reads page context and presence once, folds into pure domain readings once,
 * and projects whole-page, widget, or thread state directly without building
 * browser-only wire payloads. Exposes an optional `drawVisuals` seam for
 * out-of-lock visual-part rendering.
 */
import {
  Effect,
  FileSystem,
  Option,
  Order,
  Path,
  type PlatformError,
  Predicate,
  Schema,
} from "effect";
import { Argument, Command, Flag } from "effect/cli";
import type { Claims } from "../agents/claims";
import type { Harnesses } from "../agents/harnesses/index";
import { LiveAgentsLayer } from "../agents/live-layer";
import { loggedHere } from "../agents/page-ops";
import { type PagePresence, Presence } from "../agents/presence";
import { drawVisuals } from "../pages/drawing";
import { noteFindings, resultCommand } from "../platform/command-result";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { RefusedError, formatQuoted, localNowIso } from "../platform/refusals";
import { PageServices, pageUrl } from "../serving/service-record";
import {
  authoredDigest,
  authoredFiles,
  authoredRoots,
  withActivatedPage,
} from "../records/activation";
import {
  type ServedWorkflow,
  type WorkLists,
  type WorkState,
  viewThreadLeading,
  workLists,
  workState,
} from "../records/activity";
import { makeCheckFinding } from "../records/findings";
import type { EventRecord } from "../records/events";
import { unacknowledged } from "../records/events";
import { anchorContext, constructedContent, eventFacts } from "../records/facts";
import type { EventRefusedError } from "../records/findings";
import { pageDataBindingInventory } from "../records/page-data";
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
  type StoredData,
  dataErrors,
  dataRefused,
  readData,
  sourceFilePath,
} from "../source/data";
import {
  type GrantedFileEntry,
  boundPaths,
  grantedFiles,
} from "../source/file-bindings";
import type { LfElementRecord } from "../source/html";
import { type LayerRecord, readLayerRecord, readPageCandidate } from "../source/layer";
import { pagePassages } from "../source/passages";
import {
  type ComposedRegistry,
  elementDeclaration,
  stateSpecs,
} from "../source/registry";
import {
  type LoadedRevision,
  RevisionCache,
  latestRevision,
  loadRevision,
  revisionDescriptor,
  revisionLabels,
  versionDescriptors,
} from "../source/revisions";
import { DATA_DIR, canonicalPath, resolvePageDir } from "../storage/files";
import type { RecordCorruptError } from "../storage/records";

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

const HandoverSchema = Schema.Struct({
  ts: Schema.optionalKey(Schema.String),
}).annotate({
  identifier: "Handover",
  description: "last handover timestamp, or empty before handover",
});

const ServerSchema = Schema.Struct({
  host: Schema.String,
  port: Schema.Int,
  enabled: Schema.Boolean,
  server_id: Schema.String,
  url: Schema.String.annotateKey({
    description: "openable URL for the running page server",
  }),
  bind: Schema.optionalKey(Schema.Unknown),
  lifetime: Schema.optionalKey(Schema.Unknown),
  runtime: Schema.optionalKey(Schema.Unknown),
}).annotate({ identifier: "Server" });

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

const WidgetActionSchema = Schema.StructWithRest(
  Schema.Struct({
    widget: Schema.String,
    unit: Schema.String,
    verb: Schema.String,
    detail: AnyRecord,
    revision: Schema.Int,
    seq: Schema.Int,
    thread: Schema.NullOr(Schema.String),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
).annotate({
  identifier: "WidgetAction",
  description: "standing widget action with resolved labels and words",
});

const WidgetReportSchema = Schema.Struct({
  id: Schema.String,
  target: Schema.Struct({
    kind: Schema.Literal("widget"),
    id: Schema.String,
  }),
  source: Schema.Literal("report"),
  verb: Schema.String,
  detail: AnyRecord,
  text: Schema.Unknown,
  ts: Schema.String,
  revision: Schema.Int,
  seq: Schema.Int,
  agent: Schema.NullOr(Schema.String),
  session: Schema.NullOr(Schema.String),
  disposition: Schema.Literals(["effective", "outranked", "settled"]),
}).annotate({ identifier: "WidgetReport" });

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

const WorkRecordSchema = Schema.StructWithRest(
  Schema.Struct({
    id: Schema.String,
    state: Schema.String,
    next_actor: Schema.NullOr(Schema.Literals(["user", "agent"])),
    answered: Schema.Boolean,
    thread: Schema.NullOr(Schema.String),
    message: Schema.NullOr(Schema.String),
    source: AnyRecord,
    prompt: Schema.Struct({
      text: Schema.NullOr(Schema.String),
      target: Schema.NullOr(Schema.String),
    }),
    answer: Schema.NullOr(AnyRecord),
    end: Schema.NullOr(AnyRecord),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
).annotate({
  identifier: "WorkRecord",
  description: "question or task standing with source, prompt, answer, and end details",
});

const WorkflowSchema = Schema.StructWithRest(
  Schema.Struct({
    task: Schema.NullOr(Schema.String),
    state: Schema.String,
    reason: Schema.NullOr(Schema.String),
    taken_in: Schema.Boolean,
    subject: AnyRecord,
    thread: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
).annotate({
  identifier: "Workflow",
  description: "agent work-cycle evidence for one open or recent task",
});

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

const ThreadMessageSchema = Schema.StructWithRest(
  Schema.Struct({
    message: Schema.String,
    source: Schema.Struct({
      kind: Schema.Literal("message"),
      event: Schema.String,
      seq: Schema.Int,
    }),
    edit: Schema.Struct({
      kind: Schema.Literal("thread"),
      thread: Schema.String,
    }),
    content: Schema.Array(Schema.Union([Schema.String, AnyRecord])),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
).annotate({
  identifier: "ThreadMessage",
  description: "thread message event with rendered widget content",
});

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

const FindingSchema = Schema.Struct({
  code: Schema.String,
  severity: Schema.Literals(["error", "advice"]),
  at: Schema.optionalKey(Schema.String),
  samples: Schema.optionalKey(Schema.Array(Schema.NullOr(Schema.String))),
  values: Schema.optionalKey(AnyRecord),
  text: Schema.String,
}).annotate({ identifier: "Finding" });

const WholePageStateSchema = Schema.Struct({
  page: Schema.String.annotateKey({ description: "canonical page directory" }),
  layer: LayerSchema,
  title: Schema.String,
  active: Schema.NullOr(ActiveRevisionSchema).annotateKey({
    description: "live revision and its captured HTML file, or null before r1",
  }),
  versions: Schema.Array(VersionEntrySchema),
  source: PageSourceSchema,
  handover: HandoverSchema,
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
  server: Schema.NullOr(ServerSchema),
  elements: Schema.Array(PageElementSchema),
  state: Schema.Array(WidgetActionSchema).annotateKey({
    description: "widget actions currently in force",
  }),
  reports: Schema.Array(WidgetReportSchema),
  data: Schema.Struct({
    dir: Schema.String,
    errors: Schema.Array(Schema.String),
  }),
  files: Schema.Record(Schema.String, GrantedFileEntrySchema),
  work_lists: Schema.Struct({
    questions: Schema.Array(WorkListRowSchema),
    tasks: Schema.Array(WorkListRowSchema),
  }),
  questions: Schema.Array(WorkRecordSchema),
  tasks: Schema.Array(WorkRecordSchema),
  threads: Schema.Array(ThreadSummarySchema),
  activity: ActivitySummarySchema,
  workflows: Schema.Array(WorkflowSchema),
  seen: Schema.NullOr(Schema.Struct({ revision: Schema.Int, label: Schema.String })),
  data_bindings: Schema.optionalKey(
    Schema.Record(Schema.String, DataBindingEntrySchema),
  ),
  omitted: Schema.optionalKey(OmittedCountsSchema),
  findings: Schema.optionalKey(Schema.Array(FindingSchema)),
}).annotate({ identifier: "WholePageState" });

const WidgetPageStateSchema = Schema.Struct({
  page: Schema.String,
  widget: PageElementSchema,
  state: Schema.Array(WidgetActionSchema),
  reports: Schema.Array(WidgetReportSchema),
  activity: Schema.Struct({ answers: Schema.Array(OwedAnswerSchema) }),
  workflows: Schema.Array(WorkflowSchema),
  questions: Schema.Array(WorkRecordSchema),
  tasks: Schema.Array(WorkRecordSchema),
  findings: Schema.optionalKey(Schema.Array(FindingSchema)),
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
  content: Schema.Array(ThreadMessageSchema),
  elements: Schema.Array(PageElementSchema),
  state: Schema.Array(WidgetActionSchema),
  reports: Schema.Array(WidgetReportSchema),
  activity: Schema.Struct({ answers: Schema.Array(OwedAnswerSchema) }),
  workflows: Schema.Array(WorkflowSchema),
  questions: Schema.Array(WorkRecordSchema),
  tasks: Schema.Array(WorkRecordSchema),
  findings: Schema.optionalKey(Schema.Array(FindingSchema)),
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

type PageElement = typeof PageElementSchema.Type;
type ThreadSummaryEntry = typeof ThreadSummarySchema.Type;
type StateActionEntry = typeof WidgetActionSchema.Type;
type RenderedWorkRecord = WorkRecord & { readonly answered: boolean };

// ============================================================================
// Pure typed projection helpers
// ============================================================================

const stripLeadingSlash = (url: string): string =>
  url.startsWith("/") ? url.slice(1) : url;

const elementOrders = (
  record: LfElementRecord,
  orders: AuthoredOrders,
  projection: StateProjection,
  registry: ComposedRegistry,
):
  | Readonly<Record<string, Readonly<Record<string, ReadonlyArray<string>>>>>
  | undefined => {
  const owner = record.attrs.id;
  if (owner === undefined) return undefined;
  const entry = elementDeclaration(registry, record.tag);
  if (entry === undefined) return undefined;
  const specs = stateSpecs(entry).filter(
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

const compactWholePage = (
  questions: ReadonlyArray<RenderedWorkRecord>,
  tasks: ReadonlyArray<RenderedWorkRecord>,
  threads: ReadonlyArray<ThreadSummaryEntry>,
) => {
  // A question its thread's closing ended is unanswered but waits on nobody.
  const openQuestions = questions.filter((item) => item.next_actor !== null);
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

const toWorkRecords = (
  records: ReadonlyArray<RenderedWorkRecord>,
): Array<typeof WorkRecordSchema.Type> =>
  records.map((r): typeof WorkRecordSchema.Type => ({ ...r }));

const toWorkflows = (
  workflows: ReadonlyArray<ServedWorkflow>,
): Array<typeof WorkflowSchema.Type> =>
  workflows.map((w): typeof WorkflowSchema.Type => ({ ...w }));

// ============================================================================
// Single-pass snapshot loading & focused whole / widget / thread projectors
// ============================================================================

type VisualsDrawer = (
  pageDir: string,
  revision: number,
) => Effect.Effect<
  Readonly<Record<string, DrawnVisual>>,
  Effect.Error<ReturnType<typeof drawVisuals>>
>;

interface LoadedPageContext {
  readonly pageDir: string;
  readonly events: ReadonlyArray<EventRecord>;
  readonly sourceError: string | null;
  readonly layer: LayerRecord;
  readonly activeLoaded: LoadedRevision | null;
  readonly activeDescriptor: typeof ActiveRevisionSchema.Type | null;
  readonly versions: ReadonlyArray<typeof VersionEntrySchema.Type>;
  readonly seen: { readonly revision: number; readonly label: string } | null;
  readonly registry: ComposedRegistry | null;
  readonly present: PagePresence;
  readonly storedData: StoredData;
  readonly viewed: number | null;
  readonly server: typeof ServerSchema.Type | null;
  readonly files: Readonly<Record<string, GrantedFileEntry>>;
  readonly sourceDigest: string;
  readonly work: WorkState;
  readonly activity: typeof ActivitySummarySchema.Type;
  readonly title: string;
  readonly elements: ReadonlyArray<PageElement>;
  readonly stateEntries: ReadonlyArray<StateActionEntry>;
  readonly reports: ReadonlyArray<CanonicalReport>;
  readonly allQuestions: ReadonlyArray<RenderedWorkRecord>;
  readonly allTasks: ReadonlyArray<RenderedWorkRecord>;
  readonly lists: WorkLists;
  readonly threadsList: ReadonlyArray<ThreadSummaryEntry>;
  readonly workflows: ReadonlyArray<ServedWorkflow>;
}

const requireLayerRecord = Effect.fnUntraced(function* (pageDir: string) {
  const layer = yield* readLayerRecord(pageDir);
  if (layer === null) {
    const finding = makeCheckFinding("no-layer", "", { page: pageDir });
    return yield* new RefusedError({
      reason: finding.text,
      findings: [finding],
    });
  }
  return layer;
});

const loadActiveRevision = Effect.fnUntraced(function* (
  pageDir: string,
  events: ReadonlyArray<EventRecord>,
  preloaded: LoadedRevision | null,
): Effect.fn.Return<
  LoadedRevision | null,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | RevisionCache
> {
  const latest = latestRevision(events);
  if (latest === null) return null;
  if (preloaded !== null && preloaded.revision === latest) return preloaded;
  return yield* loadRevision(pageDir, latest, events);
});

const loadPageContext = Effect.fn("pageState.loadPageContext")(function* (
  pageDir: string,
  events: ReadonlyArray<EventRecord>,
  sourceError: string | null,
  preloaded: LoadedRevision | null,
  nowIsoOverride?: string,
): Effect.fn.Return<
  LoadedPageContext,
  RefusedError | RecordCorruptError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | RevisionCache | Presence | PageServices
> {
  const pathService = yield* Path.Path;
  const presenceService = yield* Presence;
  const pageServices = yield* PageServices;
  const resolvedPageDir = yield* canonicalPath(pageDir);
  const layer = yield* requireLayerRecord(resolvedPageDir);
  const activeLoaded = yield* loadActiveRevision(resolvedPageDir, events, preloaded);

  const registry: ComposedRegistry | null =
    activeLoaded !== null
      ? activeLoaded.reading.registry
      : yield* readPageCandidate(resolvedPageDir).pipe(
          Effect.map((c) => (c !== null ? c.registry : null)),
          Effect.catchTag("RefusedError", () => Effect.succeed(null)),
        );

  const { source: sourcePath, companions: companionsDir } = authoredRoots(
    resolvedPageDir,
    pathService,
  );
  const readRunningServer = Effect.gen(function* () {
    const running = yield* pageServices.runningServer(resolvedPageDir);
    if (running === undefined) return null;
    const token = yield* pageServices.readHostKey;
    if (token === undefined) return null;
    const url = pageUrl(resolvedPageDir, running.host, running.port, token);
    return {
      host: running.host,
      port: running.port,
      enabled: running.enabled,
      server_id: running.serverId,
      url,
      bind: running.bind,
      lifetime: running.lifetime,
      runtime: running.runtime,
    };
  });
  const [present, storedData, viewed, server, files, authored, nowIso] =
    yield* Effect.all(
      [
        presenceService.presence(resolvedPageDir, events),
        readData(resolvedPageDir, registry),
        viewedAt(resolvedPageDir),
        readRunningServer,
        grantedFiles(resolvedPageDir),
        authoredFiles(sourcePath, companionsDir),
        nowIsoOverride !== undefined ? Effect.succeed(nowIsoOverride) : localNowIso,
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
      ? (() => {
          const desc = revisionDescriptor(activeLoaded, events);
          return {
            ...desc,
            url: stripLeadingSlash(desc.url),
            file: activeLoaded.htmlRelPath,
          };
        })()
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
    workflows: _workflows,
    own_tasks: _ownTasks,
    records: _records,
    answers: foldedAnswers,
    ...activityBase
  } = work.activity;
  const activity: typeof ActivitySummarySchema.Type = {
    ...activityBase,
    answers: foldedAnswers.map((item) => ({
      id: item.task,
      answer: { ...item.answer },
    })),
  };

  // Page-scoped tasks exist even before revision 1 so `activity.state`,
  // `tasks`, and `work_lists.tasks` stay coherent.
  const allTasks: ReadonlyArray<RenderedWorkRecord> = work.tasks.map((record) => ({
    ...record,
    answered: answered(record),
  }));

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
      activeLoaded.artifact.digest,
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
      pageInForce.map((e) => e.event),
    );
    stateEntries = pageInForce.map((entry) =>
      stateEntry(entry.coordinate, entry.event, pageFacts.get(entry.event.id) ?? {}),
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
      (a, b) => Order.String(a.thread ?? "", b.thread ?? "") || a.line - b.line,
    );

    const threadInForce = [...threadReading.projection.actions.values()];
    const threadFacts = eventFacts(
      durable,
      threadInForce.map((e) => e.event),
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
        Order.String(a.widget, b.widget) ||
        Order.String(a.unit, b.unit) ||
        Order.String(a.verb, b.verb),
    );

    const said = new Map<string, string | undefined>();
    for (const { msgs } of durable.threads.values()) {
      for (const message of msgs) said.set(message.id, message.text);
    }
    allQuestions = durable.questions.all.map((record) => {
      // Options with no name of their own are asked in the words of their message.
      const words = record.message !== null ? said.get(record.message) : undefined;
      return {
        ...record,
        prompt: {
          ...record.prompt,
          text: record.prompt.text || (words ?? record.prompt.text),
        },
        answered: answered(record),
      };
    });
    const allRecords: ReadonlyArray<WorkRecord> = [...allQuestions, ...allTasks];
    lists = workLists(work.workflows, allRecords, durable.threads, docReading.within);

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

  return {
    pageDir: resolvedPageDir,
    events,
    sourceError,
    layer,
    activeLoaded,
    activeDescriptor,
    versions,
    seen,
    registry,
    present,
    storedData,
    viewed,
    server,
    files,
    sourceDigest: authoredDigest(authored),
    work,
    activity,
    title,
    elements,
    stateEntries,
    reports,
    allQuestions,
    allTasks,
    lists,
    threadsList,
    workflows: work.workflows,
  };
});

const projectWholePage = Effect.fn("pageState.projectWholePage")(function* (
  ctx: LoadedPageContext,
  includeFinished: boolean,
): Effect.fn.Return<
  WholePageState,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | RevisionCache
> {
  const compacted = includeFinished
    ? {
        questions: ctx.allQuestions,
        tasks: ctx.allTasks,
        threads: ctx.threadsList,
        omitted: undefined,
      }
    : compactWholePage(ctx.allQuestions, ctx.allTasks, ctx.threadsList);

  const dataBindings =
    ctx.registry !== null
      ? yield* pageDataBindingInventory(
          ctx.pageDir,
          ctx.registry,
          ctx.events,
          ctx.activeLoaded !== null
            ? {
                revision: ctx.activeLoaded.revision,
                document: ctx.activeLoaded.reading.document,
                registry: ctx.activeLoaded.reading.registry,
              }
            : null,
        ).pipe(
          Effect.mapError((err) =>
            err._tag === "DataContractError" ? dataRefused(err) : err,
          ),
        )
      : {};

  return {
    page: ctx.pageDir,
    layer: ctx.layer,
    title: ctx.title,
    active: ctx.activeDescriptor,
    versions: [...ctx.versions],
    source: {
      file: "index.html",
      digest: ctx.sourceDigest,
      live: ctx.sourceError === null && ctx.activeDescriptor !== null,
      error: ctx.sourceError,
    },
    handover: ctx.present.handover,
    listening: ctx.present.listening,
    cursor: ctx.present.cursor,
    user_unacknowledged: ctx.present.user_unacknowledged,
    agent: ctx.present.agent,
    session_alive: ctx.present.session_alive,
    claim_session: ctx.present.claim_session,
    session_name: ctx.present.session_name,
    session_cwd: ctx.present.session_cwd,
    turn: ctx.present.turn,
    turn_closed: ctx.present.turn_closed,
    viewed: ctx.viewed,
    unacknowledged: unacknowledged(ctx.events, ctx.present.cursor).length,
    event_seq: ctx.events.length > 0 ? ctx.events[ctx.events.length - 1]!.seq : 0,
    server: ctx.server,
    elements: [...ctx.elements],
    state: [...ctx.stateEntries],
    reports: [...ctx.reports],
    data: {
      dir: DATA_DIR,
      errors: [...dataErrors(ctx.storedData)],
    },
    files: ctx.files,
    work_lists: {
      questions: [...ctx.lists.questions],
      tasks: [...ctx.lists.tasks],
    },
    questions: toWorkRecords(compacted.questions),
    tasks: toWorkRecords(compacted.tasks),
    threads: [...compacted.threads],
    activity: ctx.activity,
    workflows: toWorkflows(ctx.workflows),
    seen: ctx.seen,
    data_bindings: dataBindings,
    ...(compacted.omitted !== undefined ? { omitted: compacted.omitted } : {}),
  };
});

const projectWidgetPage = (
  ctx: LoadedPageContext,
  widgetId: string,
  enclosing: ReadonlyMap<string, ReadonlyArray<string>>,
): {
  readonly state: WidgetPageState;
  readonly undrawnVisualRevision: number | null;
} => {
  const inside = (el: unknown): boolean =>
    Predicate.isString(el) && (enclosing.get(el) ?? []).includes(widgetId);
  const widgetElement = ctx.elements.find(
    (el) => el.id === widgetId && el.thread === null,
  )!;
  const widgetWorkflows = ctx.workflows.filter(
    (item) => item.subject.kind === "widget" && inside(item.subject.id),
  );
  const wfTaskIds = new Set(widgetWorkflows.map((w) => w.task));
  const state: WidgetPageState = {
    page: ctx.pageDir,
    widget: widgetElement,
    state: ctx.stateEntries.filter(
      (r) => r.thread === null && (inside(r.widget) || inside(r.unit)),
    ),
    reports: ctx.reports.filter(
      (r) => r.target.kind === "widget" && inside(r.target.id),
    ),
    activity: {
      answers: ctx.activity.answers.filter((a) => wfTaskIds.has(a.id)),
    },
    workflows: toWorkflows(widgetWorkflows),
    questions: toWorkRecords(
      ctx.allQuestions.filter(
        (q) => q.thread === null && q.source.kind === "widget" && inside(q.source.id),
      ),
    ),
    tasks: toWorkRecords(
      ctx.allTasks.filter(
        (t) =>
          t.thread === null &&
          t.source.subject?.["kind"] === "widget" &&
          inside(t.source.subject?.["id"]),
      ),
    ),
  };

  const visual =
    ctx.registry !== null
      ? elementDeclaration(ctx.registry, widgetElement.tag)?.visual
      : undefined;
  const isVisual = Predicate.isObject(visual);
  const undrawnVisualRevision =
    widgetElement.parts === undefined && isVisual && ctx.activeDescriptor !== null
      ? ctx.activeDescriptor.revision
      : null;

  return { state, undrawnVisualRevision };
};

const projectThreadPage = Effect.fn("pageState.projectThreadPage")(function* (
  ctx: LoadedPageContext,
  threadId: string,
  target: string,
  after: number,
  limit: number,
): Effect.fn.Return<
  ThreadPageState,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const selected = ctx.threadsList.find((t) => t.id === threadId);
  if (selected === undefined || ctx.activeLoaded === null || ctx.registry === null) {
    return yield* new RefusedError({
      reason: `${formatQuoted(target)} names no thread or widget on this page`,
    });
  }

  const durable = ctx.work.durable;
  const rawThread = durable.threads.get(threadId)!;
  const threadReading = durable.thread;
  const summariesMap = activeSummaries(ctx.events, durable.threads);
  const about = anchorContext(rawThread);
  const selectedThread: ThreadSummaryEntry = {
    ...selected,
    summaries: (summariesMap.get(threadId) ?? []).map((s) => ({ ...s })),
    ...(about !== null ? { about } : {}),
  };

  const matching = rawThread.msgs.filter((msg) => msg.seq > after);
  const shown = matching.slice(0, limit);
  const history = {
    after,
    limit,
    next_after: matching.length > limit ? shown[shown.length - 1]!.seq : null,
  };

  const outcomes = retirementOutcomes(threadReading.projection.actions);
  const messageFacts = eventFacts(durable, shown);
  const grantedObj = Object.fromEntries(yield* boundPaths(ctx.pageDir));

  const content: Array<typeof ThreadMessageSchema.Type> = [];
  for (const event of shown) {
    const msg: Record<string, unknown> = {
      message: event.id,
      source: { kind: "message", event: event.id, seq: event.seq },
      edit: { kind: "thread", thread: threadId },
      content: [],
    };
    for (const key of MESSAGE_COPY_KEYS) {
      if (Object.hasOwn(event, key) && event[key] !== undefined) {
        msg[key] = event[key];
      }
    }
    Object.assign(msg, messageFacts.get(event.id) ?? {});

    const fragment = threadReading.structure.fragments.get(event.id);
    if (fragment !== undefined) {
      const passages = pagePassages(fragment, ctx.registry, {
        decided: outcomes,
      });
      const retired = new Set<string>([
        ...passages.retired.keys(),
        ...passages.gone.keys(),
      ]);
      msg["content"] = constructedContent({
        document: fragment,
        projection: threadReading.projection,
        spoken: threadReading.spoken,
        registry: ctx.registry,
        stored: ctx.storedData,
        pageDir: ctx.pageDir,
        files: grantedObj,
        outcomes,
        retired,
        thread: threadId,
        sourceFilePath: (source) => sourceFilePath(ctx.pageDir, source, pathService),
      });
    }
    content.push(msg as typeof ThreadMessageSchema.Type);
  }

  const threadWorkflows = ctx.workflows.filter((w) => w.thread === threadId);
  const wfTaskIds = new Set(threadWorkflows.map((w) => w.task));

  return {
    page: ctx.pageDir,
    thread: selectedThread,
    history,
    content_source: { kind: "thread", thread: threadId },
    content,
    elements: ctx.elements.filter((el) => el.thread === threadId),
    state: ctx.stateEntries.filter((r) => r.thread === threadId),
    reports: ctx.reports.filter(
      (r) => threadReading.subjectThread(r.target) === threadId,
    ),
    activity: {
      answers: ctx.activity.answers.filter((a) => wfTaskIds.has(a.id)),
    },
    workflows: toWorkflows(threadWorkflows),
    questions: toWorkRecords(ctx.allQuestions.filter((q) => q.thread === threadId)),
    tasks: toWorkRecords(ctx.allTasks.filter((t) => t.thread === threadId)),
  };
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
 * activates the saved source under one transaction, projects whole-page,
 * widget, or thread state in one pass, invokes the optional `drawVisuals` seam
 * out-of-lock for an uncached visual widget, and notes a
 * `source-not-activated` finding when activation had an error.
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
  | PlatformError.PlatformError
  | Effect.Error<ReturnType<VisualsDrawer>>,
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | RevisionCache
  | Presence
  | PageServices
  | Harnesses
  | Claims
> {
  const { after, limit, nowIso, drawVisuals: draw } = options;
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
  const { state, undrawnVisualRevision, activationError } = yield* withActivatedPage(
    resolvedPageDir,
    ({ tx, activation, activeReading }) =>
      Effect.gen(function* () {
        const ctx = yield* loadPageContext(
          resolvedPageDir,
          tx.events,
          activation.error,
          activeReading,
          nowIso,
        );

        if (target === undefined) {
          return {
            state: yield* projectWholePage(ctx, includeFinished),
            undrawnVisualRevision: null as number | null,
            activationError: activation.error,
          };
        }

        const pageWidgets = new Set<string>();
        if (ctx.activeLoaded !== null && ctx.registry !== null) {
          for (const [id, rec] of ctx.activeLoaded.reading.document.byId) {
            if (Object.hasOwn(ctx.registry, rec.tag)) pageWidgets.add(id);
          }
        }
        const durable = ctx.work.durable;
        const names =
          ctx.activeLoaded !== null
            ? durable.thread.threadByName
            : threadNames(ctx.events);
        const byWidget =
          ctx.activeLoaded !== null
            ? durable.thread.threadByWidget
            : threadWidgets(durable.structure, names);
        const enclosing =
          ctx.activeLoaded !== null
            ? ctx.activeLoaded.reading.within
            : new Map<string, ReadonlyArray<string>>();
        const subject = idSubject(
          ctx.events,
          pageWidgets,
          byWidget,
          enclosing,
          target,
          names,
        );

        if (subject === null) {
          const held = yield* loggedHere(ctx.pageDir, ctx.work, target);
          return yield* new RefusedError({
            reason:
              `${formatQuoted(target)} names no thread or widget on this page` +
              (held !== null ? `; ${held}` : ""),
          });
        }

        if (subject.kind === "widget") {
          if (after !== undefined || limit !== undefined) {
            return yield* new RefusedError({
              reason: `${formatQuoted(target)} is a widget; --after and --limit page a thread`,
            });
          }
          const projected = projectWidgetPage(ctx, subject.id, enclosing);
          return {
            state: projected.state,
            undrawnVisualRevision: projected.undrawnVisualRevision,
            activationError: activation.error,
          };
        }

        return {
          state: yield* projectThreadPage(
            ctx,
            subject.id,
            target,
            after ?? 0,
            limit ?? HISTORY_LIMIT,
          ),
          undrawnVisualRevision: null as number | null,
          activationError: activation.error,
        };
      }),
    nowIso !== undefined ? { now: Effect.succeed(nowIso) } : {},
  );

  let result: PageStateResult = state;

  if (
    draw !== undefined &&
    undrawnVisualRevision !== null &&
    "widget" in result &&
    result.widget.id !== null
  ) {
    const drawn = yield* draw(resolvedPageDir, undrawnVisualRevision);
    const visual = drawn[result.widget.id];
    if (visual !== undefined) {
      result = {
        ...result,
        widget: { ...result.widget, parts: visual.parts },
      };
    }
  }

  if (activationError !== null) {
    yield* noteFindings(
      makeCheckFinding("source-not-activated", "", { error: activationError }),
    );
  }

  return result;
});

// ============================================================================
// CLI Command (`leaf page state`)
// ============================================================================

const NonNegativeInt = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)));
const LimitInt = Schema.Int.pipe(
  Schema.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
);

export const pageStateCommand = resultCommand(
  "state",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
    target: Argument.optional(
      Argument.String("target").pipe(
        Argument.withDescription(
          "The id of a message, whose thread is printed, or of a widget.",
        ),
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
          "how many of the thread's messages to print, at most 100 (default: 50)",
        ),
      ),
    ),
    all: Flag.Boolean("all").pipe(
      Flag.withDefault(false),
      Flag.withDescription("include ended questions and tasks and resolved threads"),
    ),
  },
  PageStateResultSchema,
  ({ page, target, after, limit, all }) =>
    Effect.gen(function* () {
      const pageDir = yield* resolvePageDir(page);
      const services =
        yield* Effect.context<Effect.Services<ReturnType<typeof drawVisuals>>>();
      return yield* cmdPageState(pageDir, Option.getOrUndefined(target), {
        drawVisuals: (dir, revision) =>
          drawVisuals(dir, revision).pipe(Effect.provideContext(services)),
        after: Option.getOrUndefined(after),
        limit: Option.getOrUndefined(limit),
        includeFinished: all,
      });
    }).pipe(Effect.provide(LiveAgentsLayer)),
).pipe(
  Command.withShortDescription("Print where the page, a thread, or a widget stands."),
  Command.withDescription(
    "Print where the page, a thread, or a widget stands. This first activates the saved source, so a valid save goes live even on a page nothing serves; `leaf page events` reads a page without doing so.\n\n" +
      "`active` names the live revision and its HTML `file`; `source` has the saved source's `digest`, and its `error` where it can't go live. `state` holds the widget actions in force and `reports` the workers' reports. `work_lists`, `questions` and `tasks` say what waits on the user and on you, and `activity.answers` the answers you owe, each with the `answer.ref` that `leaf thread reply` takes once its update has been delivered. `threads` lists the open threads, each with the ids of your messages the user hasn't read (`unread`). `data_bindings` gives each data source's contract and the elements that read it. `viewed` is when a browser last showed the user the page, in epoch seconds. `omitted` counts the ended questions and tasks and the resolved threads that only --all prints.\n\n" +
      "A message id prints its thread, with the messages in it; a widget id prints its element, actions, reports, questions and tasks.",
  ),
);
