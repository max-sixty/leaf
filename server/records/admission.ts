/**
 * Pure event admission, semantic meaning compilation, `PageView` abstraction,
 * and Effect snapshot loader.
 *
 * `validateCommand` validates raw incoming commands once against the kernel
 * schema and narrows them into the discriminated `AdmittableCommand` union
 * derived from `browser/types/kernel.ts`, so every downstream gate and fact
 * builder operates on typed event fields rather than untyped records.
 */
import {
  DateTime,
  Effect,
  Equal,
  FileSystem,
  Option,
  Path,
  type PlatformError,
  Predicate,
  Result,
} from "effect";
import { deriveEventId } from "../../browser/runtime/shared/event-id";
import { givesAnswer, isQuiet } from "../../browser/runtime/shared/question";
import { SUGGESTION } from "../../browser/runtime/shared/suggestion";
import { namesWhole } from "../../browser/runtime/shared/thread-readings";
import { RefusedError, toStructuredFinding } from "../platform/refusals";
import { parseRfc3339Utc } from "../platform/rfc3339";
import {
  dataBindings,
  judgeDataReading,
  rawSourceReading,
  suppliedSources,
} from "../source/data";
import { boundPaths } from "../source/file-bindings";
import {
  type LfElementRecord,
  type SourceDocument,
  elementMarkup,
  inReadonlySample,
} from "../source/html";
import { readLayerRecord, readPageCandidate } from "../source/layer";
import { enclosingIds, enclosingOf } from "../source/passages";
import {
  type QuestionSources,
  type SourceReading,
  asks,
  createSourceReading,
  questionSources,
} from "../source/reading";
import {
  type ComposedRegistry,
  EMPTY_COMPOSED_REGISTRY,
  type KernelEventKindSpec,
  type StateDefinition,
  type VerbSpec,
  clears,
  detailSchema,
  elementDeclaration,
  kernelEventKinds,
  kernelEventOwnership,
  kindsDeclaring,
  stateDefinition,
  visualParts,
} from "../source/registry";
import {
  type RevisionArtifact,
  RevisionCache,
  listRevisions,
  loadRevision,
} from "../source/revisions";
import {
  type JsonSchemaObject,
  type JsonSchemaValidator,
  formatComplaint,
  jsonValidator,
  schemaComplaint,
  withLeafResources,
} from "../source/schema";
import { canonicalPath } from "../storage/files";
import {
  type EventMap,
  type EventRecord,
  acknowledged,
  loggedIds,
  newEventId,
  toEventRecord,
  withdrawnIds,
} from "./events";
import { described, elementNames, rewrite, widgetFacts } from "./facts";
import {
  type AdmissionFinding,
  eventRefused,
  makeFinding,
  withFindingValues,
} from "./findings";
import { attributeSlotErrors } from "./markup-checks";
import {
  AuthoredOrders,
  type PageReading,
  type ThreadMarkupReading,
  attributeMarks,
  containerOwner,
  foldedValue,
  markupValue,
  pageReading,
  projectedActionHolders,
  recordMembers,
  recordedOwner,
} from "./projection";
import { questionsInWords } from "./questions";
import { type DistributiveOmit, isOpen } from "./work-status";
import { parentTaskError } from "./goals";
import { readContractError } from "./read-state";
import { type TaskReading } from "./tasks";
import { WorkReading, agentInputs, attentionReading, pageWork } from "./workflows";
import {
  type ThreadStructure,
  contents,
  invalidatedReading,
  invalidatedUnder,
  retractions,
  spokenMessages,
  threadNames,
  threadStructure,
  undoError,
  keepsSettings,
  unsent,
  unshown,
} from "./threads";

// ============================================================================
// Narrowed command union derived from `EventMap` (`browser/types/kernel.ts`)
// ============================================================================

type DerivedEventFields = "seq" | "attention" | "facts" | "meaning";

type AdmittableCommandMap = {
  readonly [K in keyof EventMap]: DistributiveOmit<EventMap[K], DerivedEventFields> & {
    readonly id: string;
    readonly ts: string;
  };
};

type AdmittableCommand = AdmittableCommandMap[keyof AdmittableCommandMap];
type WidgetCommand = AdmittableCommandMap["action"];

interface AdmittedMeaning {
  readonly scope: "page" | "thread";
  readonly unit: string;
  readonly depends: ReadonlyArray<string>;
  readonly state: StateDefinition;
  answer?: string | null;
  reopens?: ReadonlyArray<string>;
}

// ============================================================================
// Pure `PageView` interface, `MemoryPageView`, and Effect snapshot loader
// ============================================================================

export interface DataSourceReading {
  readonly contract: string;
  readonly revision: string;
  readonly updated: string;
  readonly value?: unknown;
  readonly error?: string;
}

type Resources = RevisionArtifact["resources"];

export interface PageView {
  readonly isCandidate: boolean;
  readonly revisions: ReadonlyArray<number>;
  document(revision: number): SourceDocument;
  resources(revision: number): Resources;
  reading(revision: number, registry: ComposedRegistry): SourceReading;
  registry(revision: number | null): ComposedRegistry | null;
  readonly within: ReadonlyMap<string, ReadonlyArray<string>>;
  /** The names of the sources the page has, readable now or not. */
  readonly supplied: ReadonlySet<string>;
  source(source: string, registry: ComposedRegistry): DataSourceReading | null;
}

export interface MemoryPageViewOptions {
  readonly revisions?: ReadonlyMap<number, SourceReading>;
  readonly resources?: ReadonlyMap<number, Resources>;
  /** Every live revision, where `revisions` holds only those the gates read. */
  readonly live?: ReadonlyArray<number>;
  /** Shorthand for a single revision `[1]`. */
  readonly document?: SourceDocument;
  readonly registry?: ComposedRegistry | null;
  readonly isCandidate?: boolean;
  readonly supplied?: ReadonlySet<string>;
  readonly sources?: ReadonlyMap<
    string,
    DataSourceReading | ((registry: ComposedRegistry) => DataSourceReading | null)
  >;
  readonly within?: ReadonlyMap<string, ReadonlyArray<string>>;
}

const EMPTY_RESOURCES: Resources = new Map();
const EMPTY_WITHIN: ReadonlyMap<string, ReadonlyArray<string>> = new Map();
const NO_SOURCES: ReadonlySet<string> = new Set();
const EMPTY_SOURCES: ReadonlyMap<
  string,
  DataSourceReading | ((registry: ComposedRegistry) => DataSourceReading | null)
> = new Map();

export const createMemoryPageView = (options: MemoryPageViewOptions): PageView => {
  const revMap = new Map(options.revisions);
  if (options.revisions === undefined && options.document !== undefined) {
    revMap.set(
      1,
      createSourceReading(
        options.document,
        options.registry ?? EMPTY_COMPOSED_REGISTRY,
      ),
    );
  }
  const sortedRevs = [...revMap.keys()].sort((a, b) => a - b);
  const newestRev = sortedRevs.length > 0 ? sortedRevs[sortedRevs.length - 1]! : null;
  const fallbackRegistry = options.registry ?? null;
  const supplied = options.supplied ?? NO_SOURCES;
  const sources = options.sources ?? EMPTY_SOURCES;

  return {
    isCandidate: options.isCandidate ?? false,
    revisions: options.live ?? sortedRevs,
    document(revision) {
      const entry = revMap.get(revision);
      if (entry === undefined) {
        throw new Error(`PageView holds no revision r${revision}`);
      }
      return entry.document;
    },
    resources: (revision) => options.resources?.get(revision) ?? EMPTY_RESOURCES,
    reading(revision, registry) {
      const entry = revMap.get(revision);
      if (entry === undefined) {
        throw new Error(`PageView holds no revision r${revision}`);
      }
      return registry === entry.registry
        ? entry
        : createSourceReading(entry.document, registry);
    },
    registry(revision) {
      if (revision !== null) {
        const entry = revMap.get(revision);
        if (entry !== undefined) return entry.registry;
      }
      if (newestRev !== null) return revMap.get(newestRev)!.registry;
      return fallbackRegistry;
    },
    get within() {
      if (options.within !== undefined) return options.within;
      return newestRev !== null
        ? enclosingIds(revMap.get(newestRev)!.document)
        : EMPTY_WITHIN;
    },
    supplied,
    source(sourceName, registry) {
      const entry = sources.get(sourceName);
      if (entry === undefined) return null;
      return typeof entry === "function" ? entry(registry) : entry;
    },
  };
};

/**
 * The sources that the widget of an action the user sent draws now, in the newest
 * revision or in the message that holds the widget. Settings they haven't sent have none.
 */
const drawnSources = (
  action: EventRecord | undefined,
  registry: ComposedRegistry,
  page: Pick<SourceDocument, "byId"> | undefined,
  thread: () => Pick<ThreadStructure, "byId">,
): ReadonlyArray<string> => {
  if (action?.kind !== "action" || keepsSettings(action)) return [];
  const holder = action.meaning.scope === "page" ? page : thread();
  const widget = holder?.byId.get(action.widget);
  return widget === undefined
    ? []
    : [...dataBindings([widget], registry)].map(({ source }) => source);
};

export interface LoadPageSnapshotOptions {
  readonly candidate?: {
    readonly revision: number;
    readonly reading: SourceReading;
  };
}

/**
 * Load the newest and batch-named stored revisions, active vocabulary, data
 * publications, and bound files (`files.json`) for `pageDir` once in Effect,
 * returning a pure `PageView` snapshot for admission.
 */
export const loadPageSnapshotView = Effect.fn("admission.loadPageSnapshotView")(
  function* (
    pageDir: string,
    events: ReadonlyArray<EventRecord>,
    batch: ReadonlyArray<Readonly<Record<string, unknown>>> = [],
    options?: LoadPageSnapshotOptions,
  ): Effect.fn.Return<
    PageView,
    RefusedError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path | RevisionCache
  > {
    const resolvedPageDir = yield* canonicalPath(pageDir);
    const revisions = listRevisions(events);
    const revMap = new Map<number, SourceReading>();
    const resources = new Map<number, Resources>();

    const newest = revisions.at(-1);
    const withdrawn = events.filter(({ id }) =>
      batch.some((event) => event["undoes"] === id),
    );
    const named = [...batch, ...withdrawn].map((event) => event["revision"]);
    // The sources these events' gates read: an anchor's, and each one that the widget of
    // an undone action draws (`writtenSince`).
    const read = new Set<string>();
    for (const event of batch) {
      if (
        Predicate.isObject(event["anchor"]) &&
        Predicate.isString(event["anchor"]["source"])
      ) {
        read.add(event["anchor"]["source"]);
      }
    }
    for (const rev of revisions.filter((r) => r === newest || named.includes(r))) {
      const loaded = yield* loadRevision(resolvedPageDir, rev, events);
      revMap.set(rev, loaded.reading);
      resources.set(rev, loaded.artifact.resources);
    }

    let fallbackRegistry: ComposedRegistry | null = null;
    if (options?.candidate !== undefined) {
      revMap.set(options.candidate.revision, options.candidate.reading);
    } else if (revisions.length === 0) {
      const candidate = yield* readPageCandidate(resolvedPageDir);
      fallbackRegistry = candidate !== null ? candidate.registry : null;
    }
    const active =
      options?.candidate?.reading ??
      (newest !== undefined ? revMap.get(newest) : undefined);
    const registry = active?.registry ?? fallbackRegistry ?? EMPTY_COMPOSED_REGISTRY;

    for (const undone of withdrawn) {
      const drawn = drawnSources(undone, registry, active?.document, () =>
        threadStructure(events),
      );
      for (const source of drawn) read.add(source);
    }

    const bound = yield* boundPaths(resolvedPageDir);
    const supplied = yield* suppliedSources(resolvedPageDir, bound);
    const sources = new Map<
      string,
      (registry: ComposedRegistry) => DataSourceReading | null
    >();
    for (const sourceName of read) {
      if (!supplied.has(sourceName)) continue;
      const raw = yield* rawSourceReading(resolvedPageDir, sourceName, bound);
      if (raw !== null) {
        sources.set(sourceName, (reg) => judgeDataReading(sourceName, raw, reg));
      }
    }

    return createMemoryPageView({
      revisions: revMap,
      resources,
      live:
        options?.candidate !== undefined
          ? [...revisions, options.candidate.revision]
          : revisions,
      registry: fallbackRegistry,
      isCandidate: options?.candidate !== undefined,
      supplied,
      sources,
      ...(options?.candidate !== undefined
        ? { within: options.candidate.reading.within }
        : {}),
    });
  },
);

/**
 * Check whether this Leaf may write events to `pageDir`: returns the
 * `older-protocol` or `newer-protocol` finding from `readLayerRecord` when
 * `layer.json` is at another page protocol, else `null`.
 */
export const writeRefusal = Effect.fn("admission.writeRefusal")(function* (
  pageDir: string,
): Effect.fn.Return<
  AdmissionFinding | null,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  return yield* readLayerRecord(pageDir).pipe(
    Effect.as(null as AdmissionFinding | null),
    Effect.catchTag("RefusedError", (err) => {
      const first = err.findings?.[0];
      if (
        first !== undefined &&
        (first.code === "older-protocol" || first.code === "newer-protocol")
      ) {
        return Effect.succeed(toStructuredFinding(first));
      }
      return Effect.fail(err);
    }),
  );
});

// ============================================================================
// Shared `AdmissionReadings`
// ============================================================================

export class AdmissionReadings {
  readonly view: PageView;
  readonly events: ReadonlyArray<EventRecord>;
  readonly registry: ComposedRegistry;
  private _work: WorkReading | undefined;
  private _threadNames: ReadonlyMap<string, string> | undefined;
  private readonly _pages = new Map<number, PageReading>();

  constructor(
    view: PageView,
    events: ReadonlyArray<EventRecord>,
    registry: ComposedRegistry,
  ) {
    this.view = view;
    this.events = events;
    this.registry = registry;
  }

  get work(): WorkReading {
    if (this._work === undefined) {
      const revisions = this.view.revisions;
      if (revisions.length === 0) {
        this._work = new WorkReading(this.events, this.registry);
      } else {
        const newest = revisions[revisions.length - 1]!;
        this._work = pageWork(
          this.events,
          this.view.reading(newest, this.registry),
          newest,
        );
      }
    }
    return this._work;
  }

  get log(): TaskReading {
    return this.work.log;
  }

  get thread(): ThreadMarkupReading {
    return this.work.thread;
  }

  get withdrawn(): ReadonlySet<string> {
    return this.work.structure.withdrawn;
  }

  get threadByName(): ReadonlyMap<string, string> {
    return (this._threadNames ??= threadNames(this.events));
  }

  page(revision: number): PageReading {
    const revisions = this.view.revisions;
    if (revisions.length > 0 && revision === revisions[revisions.length - 1]) {
      return this.work.page!;
    }
    let cached = this._pages.get(revision);
    if (cached === undefined) {
      cached = pageReading(
        this.view.reading(revision, this.registry),
        this.events,
        revision,
      );
      this._pages.set(revision, cached);
    }
    return cached;
  }
}

// ============================================================================
// Event meaning compilation
// ============================================================================

const directDependencies = (event: WidgetCommand, spec: VerbSpec): Array<string> => {
  const owner = event.widget;
  const unit = spec.unit === "widget" ? owner : String(event.detail[spec.unit]);
  const dependencies = [owner, unit];
  const recordKind = spec.record?.kind;
  if (recordKind === "attribute" || recordKind === "position") {
    const value = event.detail["value"];
    if (Array.isArray(value)) {
      for (const item of value) dependencies.push(String(item));
    } else if (Predicate.isString(value)) {
      dependencies.push(value);
    }
  }
  return dependencies;
};

const stateMeaning = (
  event: WidgetCommand,
  record: LfElementRecord,
  registry: ComposedRegistry,
  scope: "page" | "thread",
): AdmittedMeaning => {
  const origin = record.tag;
  const entry = elementDeclaration(registry, origin)!;
  const spec = entry.verbs![event.verb]!;
  const dependencies = directDependencies(event, spec);
  return {
    scope,
    unit: dependencies[1]!,
    depends: [...new Set(dependencies)].sort(),
    state: stateDefinition(origin, entry, spec),
  };
};

/**
 * What an answer to a widget's question closes: the thread its `resolves` names, or null
 * where it closes none. Undefined for any other act, a cleared answer included.
 */
const answerMeaning = (
  record: LfElementRecord,
  event: WidgetCommand,
  registry: ComposedRegistry,
): string | null | undefined => {
  const question = elementDeclaration(registry, record.tag)?.question;
  if (event.verb !== question || !givesAnswer(event.detail)) {
    return undefined;
  }
  // Turning a suggestion down leaves the thread it would have closed open.
  const declined = record.tag === SUGGESTION && event.detail["outcome"] === "reject";
  return !declined && asks(record, registry)
    ? (record.attrs["resolves"] ?? null)
    : null;
};

/**
 * The widgets whose questions are about what a quiet act on `record` changes: those whose
 * question, the group its author put round it (`widgetGroups`), holds the widget. What the
 * user sets in a widget that asks is an answer of its own in the making, which changes no
 * other question.
 */
const questionsAbout = (
  record: LfElementRecord,
  event: WidgetCommand,
  sources: QuestionSources,
  within: ReadonlyMap<string, ReadonlyArray<string>>,
  registry: ComposedRegistry,
): ReadonlyArray<string> => {
  const entry = elementDeclaration(registry, record.tag)!;
  if (entry.question !== undefined || !isQuiet(entry, event.verb)) return [];
  const around = within.get(event.widget) ?? [];
  return sources.asking.flatMap(([{ attrs }, shown]) => {
    const id = attrs.id;
    return !shown && id && around.includes(sources.prompts.get(id)!.target) ? [id] : [];
  });
};

const admitWidgetEvent = (
  sender: SourceDocument,
  event: WidgetCommand,
  readings: AdmissionReadings,
): WidgetCommand & { readonly meaning: AdmittedMeaning } => {
  let record = sender.byId.get(event.widget);
  let scope: "page" | "thread" = "page";
  if (record === undefined) {
    record = readings.thread.byId.get(event.widget)!;
    scope = "thread";
  }
  const meaning = stateMeaning(event, record, readings.registry, scope);
  const closes = answerMeaning(record, event, readings.registry);
  if (closes !== undefined) meaning.answer = closes;
  const { questionSources: sources, within } =
    scope === "page"
      ? readings.page(event.revision).reading
      : {
          questionSources: questionSources(
            readings.thread.structure,
            readings.registry,
          ),
          within: enclosingOf(readings.thread.spoken),
        };
  const reopens = questionsAbout(record, event, sources, within, readings.registry);
  if (reopens.length > 0) meaning.reopens = reopens;
  return { ...event, meaning };
};

// ============================================================================
// Attempt identity, event id generation, and subject lookup
// ============================================================================

const ENVELOPE_FIELDS: ReadonlySet<string> = new Set(["id", "ts", "seq"]);

const attemptPayload = (
  event: Readonly<Record<string, unknown>>,
): Record<string, unknown> => {
  const leftOut = new Set<string>([
    ...ENVELOPE_FIELDS,
    ...kernelEventOwnership().derived,
    "author",
    "activation",
    "replaced",
    "moved",
    "through_seq",
  ]);
  if (
    Predicate.isString(event["kind"]) &&
    kindsDeclaring("message").has(event["kind"])
  ) {
    leftOut.add("revision");
    leftOut.add("viewing");
  }
  const payload: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(event)) {
    if (!leftOut.has(key)) payload[key] = value;
  }
  return payload;
};

/**
 * Look up an earlier event with the same `attempt`, returning a deep copy on
 * identical payload, `null` when absent, or failing with `attempt-conflict`
 * when the attempt was reused for a different payload.
 */
export const matchingAttempt = (
  events: ReadonlyArray<EventRecord>,
  event: Readonly<Record<string, unknown>>,
): Result.Result<EventRecord | null, RefusedError> => {
  const attempt = event["attempt"];
  if (!Predicate.isString(attempt) || attempt.length === 0) {
    return Result.succeed(null);
  }
  const candidatePayload = attemptPayload(event);
  for (const existing of events) {
    if (existing.attempt !== attempt) continue;
    if (!Equal.equals(attemptPayload(existing), candidatePayload)) {
      return Result.fail(
        eventRefused(makeFinding("attempt-conflict", { attempt }), event),
      );
    }
    return Result.succeed(structuredClone(existing));
  }
  return Result.succeed(null);
};

// ============================================================================
// Precompiled static event contract validators
// ============================================================================

const commandRecordSchema = (contract: KernelEventKindSpec): JsonSchemaObject => {
  const schema = contract.record;
  const derived = new Set(kernelEventOwnership().derived);
  const props = (schema["properties"] ?? {}) as Record<string, unknown>;
  const filteredProps: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(props)) {
    if (!derived.has(key)) filteredProps[key] = value;
  }
  const required = Array.isArray(schema["required"])
    ? (schema["required"] as ReadonlyArray<string>).filter((key) => !derived.has(key))
    : [];
  return withLeafResources({
    ...schema,
    properties: { ...Object(contract["browser"])["properties"], ...filteredProps },
    required,
  });
};

interface CompiledKindValidators {
  readonly record: JsonSchemaValidator;
  readonly command: JsonSchemaValidator;
  readonly browser: JsonSchemaValidator | null;
}

const compiledKindCache = new Map<string, CompiledKindValidators>();

const kindValidators = (kind: string): CompiledKindValidators | null => {
  const existing = compiledKindCache.get(kind);
  if (existing !== undefined) return existing;
  const contracts = kernelEventKinds();
  if (!Object.hasOwn(contracts, kind)) return null;
  const contract = contracts[kind]!;
  const record = jsonValidator(withLeafResources(contract.record));
  const command = jsonValidator(commandRecordSchema(contract));
  const browserSchema = contract["browser"];
  const browser =
    browserSchema !== undefined
      ? jsonValidator({ allOf: [commandRecordSchema(contract), browserSchema] })
      : null;
  const compiled = { record, command, browser };
  compiledKindCache.set(kind, compiled);
  return compiled;
};

const invalidEventFromValidator = (
  validator: JsonSchemaValidator,
  event: Readonly<Record<string, unknown>>,
): AdmissionFinding | null => {
  const err = validator(event);
  if (err === null) return null;
  return makeFinding("invalid-event", {
    kind: event["kind"],
    ...formatComplaint(err),
  });
};

export const eventRecordError = (
  kind: string,
  event: Readonly<Record<string, unknown>>,
): AdmissionFinding | null => {
  const validators = kindValidators(kind);
  if (validators === null) {
    return makeFinding("unknown-kind", {
      kind,
      kinds: Object.keys(kernelEventKinds()).sort(),
    });
  }
  return invalidEventFromValidator(validators.record, event);
};

export const commandError = (
  event: Readonly<Record<string, unknown>>,
  envelope: Readonly<{
    readonly id: string;
    readonly ts: string;
    readonly seq: number;
  }>,
): AdmissionFinding | null => {
  const kind = event["kind"];
  const contracts = kernelEventKinds();
  if (!Predicate.isString(kind) || !Object.hasOwn(contracts, kind)) {
    return makeFinding("unknown-kind", {
      kind,
      kinds: Object.keys(contracts).sort(),
    });
  }
  return invalidEventFromValidator(kindValidators(kind)!.command, {
    ...envelope,
    ...event,
  });
};

/** Validate one raw command against the kernel schema and return it narrowed. */
const validateCommand = (
  input: Readonly<Record<string, unknown>>,
  envelope: Readonly<{
    readonly id: string;
    readonly ts: string;
    readonly seq: number;
  }>,
): Result.Result<AdmittableCommand, AdmissionFinding> => {
  const err = commandError(input, envelope);
  if (err !== null) return Result.fail(err);
  return Result.succeed({
    ...input,
    id: Object.hasOwn(input, "id") ? String(input["id"]) : envelope.id,
    ts: Object.hasOwn(input, "ts") ? String(input["ts"]) : envelope.ts,
  } as AdmittableCommand);
};

export const browserCommandError = (
  kind: string,
  event: Readonly<Record<string, unknown>>,
  now: string,
): AdmissionFinding | null => {
  const validators = kindValidators(kind);
  if (validators === null || validators.browser === null) {
    return makeFinding("unknown-kind", {
      kind,
      kinds: Object.keys(kernelEventKinds()).sort(),
    });
  }
  return invalidEventFromValidator(validators.browser, {
    ...event,
    id: "00000000",
    ts: now,
    seq: 1,
  });
};

// ============================================================================
// Semantic admission gates (operating on narrowed `AdmittableCommand` values)
// ============================================================================

const declaredEventError = (
  event: WidgetCommand,
  rec: LfElementRecord,
  registry: ComposedRegistry,
): AdmissionFinding | null => {
  const tag = rec.tag;
  const entry = elementDeclaration(registry, tag);
  const named = { kind: event.kind, tag, verb: event.verb };
  const spec = entry?.verbs?.[event.verb] ?? null;
  if (spec === null) {
    return makeFinding("undeclared-verb", named);
  }
  if (clears(entry!, event)) return null;
  const complaint = schemaComplaint(detailSchema(entry!, spec), event.detail);
  if (complaint !== null) {
    return makeFinding("invalid-detail", { ...named, ...complaint });
  }
  return null;
};

const declaredActionError = (
  event: AdmittableCommandMap["action"],
  pageById: ReadonlyMap<string, LfElementRecord>,
  threadById: ReadonlyMap<string, LfElementRecord>,
  registry: ComposedRegistry,
): AdmissionFinding | null => {
  const rec = pageById.get(event.widget) ?? threadById.get(event.widget);
  if (rec === undefined) {
    return makeFinding("unknown-sender", {
      widget: event.widget,
      revision: event.revision,
    });
  }
  const err = declaredEventError(event, rec, registry);
  if (err !== null) return err;
  if (inReadonlySample(rec)) {
    return makeFinding("quoted-widget", { tag: rec.tag, widget: event.widget });
  }
  return null;
};

const positionRecordError = (
  event: WidgetCommand,
  spec: VerbSpec,
  current: LfElementRecord,
  byId: ReadonlyMap<string, LfElementRecord>,
  registry: ComposedRegistry,
  projectedHolders: ReadonlyMap<string, LfElementRecord>,
): AdmissionFinding | null => {
  const record = spec.record;
  if (record?.kind !== "position") return null;
  const unitId = String(event.detail["unit"]);
  const targetId = String(event.detail["value"]);
  const named = { unit: unitId, destination: targetId };
  const within = record.within;
  const target = byId.get(targetId);
  if (target === undefined || target.tag !== within) {
    return makeFinding("foreign-destination", { ...named, within });
  }

  const holderOf = (node: LfElementRecord): LfElementRecord | null => {
    const id = node.attrs.id;
    return (id !== undefined ? projectedHolders.get(id) : undefined) ?? node.holder;
  };

  const inside = (node: LfElementRecord | null, owner: LfElementRecord): boolean => {
    const seen = new Set<LfElementRecord>();
    let cur = node;
    while (cur !== null && !seen.has(cur)) {
      if (cur === owner) return true;
      seen.add(cur);
      cur = holderOf(cur);
    }
    return false;
  };

  const owner = event.widget;
  if (recordedOwner(unitId, record, byId, registry, projectedHolders) !== owner) {
    return makeFinding("foreign-unit", named);
  }
  const unit = byId.get(unitId)!;
  if (inside(target, unit)) return makeFinding("nested-unit", named);
  if (
    !inside(target, current) ||
    containerOwner(targetId, byId, registry, projectedHolders) !== owner
  ) {
    return makeFinding("outside-destination", named);
  }
  const owners = elementDeclaration(registry, unit.tag)?.owners ?? [];
  if (!owners.includes(within)) {
    return makeFinding("unowned-placement", {
      ...named,
      within,
      unit_tag: unit.tag,
    });
  }
  const affected = [...byId.values()].filter((node) => inside(node, unit));
  const nextHolders = new Map(projectedHolders);
  nextHolders.set(unitId, target);
  const collisions = attributeSlotErrors(affected, byId, registry, nextHolders);
  return collisions[0] ?? null;
};

const heldCommentError = (
  event: AdmittableCommandMap["comment"],
  pageById: ReadonlyMap<string, LfElementRecord>,
  registry: ComposedRegistry,
): AdmissionFinding | null => {
  const target = event.holds;
  if (target === undefined || target.length === 0) return null;
  const rec = pageById.get(target);
  if (
    rec === undefined ||
    elementDeclaration(registry, rec.tag) === undefined ||
    event.anchor?.element !== target ||
    !namesWhole(event.anchor)
  ) {
    return makeFinding("hold-target", { holds: target });
  }
  return null;
};

const visualAnchorError = (
  event: AdmittableCommandMap["comment"],
  pageById: ReadonlyMap<string, LfElementRecord>,
  registry: ComposedRegistry,
): AdmissionFinding | null => {
  const anchor = event.anchor;
  const part = anchor?.part;
  if (part === undefined || part.length === 0) return null;
  if (anchor?.quote || anchor?.item) {
    return makeFinding("part-with-passage", { part });
  }
  const element = String(anchor?.element);
  const available = visualParts(pageById.get(element) ?? {}, registry);
  if (!available.has(part)) {
    return makeFinding("undeclared-part", {
      part,
      element,
      prefixes: [...available.prefixes],
    });
  }
  return null;
};

const datumAnchorError = (
  view: PageView,
  event: AdmittableCommandMap["comment"],
  pageById: ReadonlyMap<string, LfElementRecord>,
  registry: ComposedRegistry,
): AdmissionFinding | null => {
  const anchor = event.anchor;
  const source = anchor?.source;
  if (source === undefined) return null;
  const element = String(anchor?.element);
  const named = { source, element };
  const rec = pageById.get(element);
  const bound =
    rec !== undefined &&
    [...dataBindings([rec], registry)].some((binding) => binding.source === source);
  if (!bound) return makeFinding("item-unbound-source", named);
  const reading = view.source(source, registry);
  if (reading === null) {
    return view.supplied.has(source)
      ? null
      : makeFinding("item-unsupplied-source", named);
  }
  if (anchor?.source_revision !== reading.revision) return null;
  if (reading.error !== undefined) {
    return makeFinding("item-undrawn-source", { ...named, why: reading.error });
  }
  return null;
};

const staleMoveError = (
  view: PageView,
  event: WidgetCommand,
  spec: VerbSpec,
  events: ReadonlyArray<EventRecord>,
): AdmissionFinding | null => {
  const newest = view.revisions[view.revisions.length - 1]!;
  if (event.revision === newest) return null;
  const record = spec.record;
  if (record?.kind !== "position") return null;
  const owner = event.widget;
  const container = String(event.detail["value"]);
  const readOrder = (rev: number): ReadonlyArray<string> | undefined => {
    const reg = view.registry(rev) ?? EMPTY_COMPOSED_REGISTRY;
    return AuthoredOrders.read(view.reading(rev, reg)).of(owner, record).get(container);
  };
  const madeOn = readOrder(event.revision);
  const nowOrder = readOrder(newest);

  const into = new Set<string>();
  for (const logged of events) {
    if (
      logged.kind === "action" &&
      logged.widget === owner &&
      logged.verb === event.verb &&
      logged.detail["value"] === container
    ) {
      into.add(logged.id);
    }
  }
  let translated = false;
  for (const logged of events) {
    if (
      logged.replaced !== undefined &&
      logged.revision !== undefined &&
      logged.revision > event.revision
    ) {
      for (const identity of Object.keys(logged.replaced.ranks)) {
        if (into.has(identity)) {
          translated = true;
          break;
        }
      }
    }
    if (translated) break;
  }
  if (Equal.equals(madeOn, nowOrder) && !translated) return null;
  return makeFinding("stale-move", {
    kind: event.kind,
    verb: event.verb,
    widget: owner,
    revision: event.revision,
    newest,
    container,
  });
};

const recordContractError = (
  view: PageView,
  event: WidgetCommand,
  spec: VerbSpec,
  readings: AdmissionReadings,
  pageOwned = true,
): AdmissionFinding | null => {
  const recordKind = spec.record?.kind;
  if (recordKind !== "position" && recordKind !== "attribute") return null;
  const registry = readings.registry;
  let projection: PageReading["projection"];
  let byId: ReadonlyMap<string, LfElementRecord>;
  if (pageOwned) {
    const reading = readings.page(event.revision);
    if (recordKind === "position") {
      const stale = staleMoveError(view, event, spec, readings.events);
      if (stale !== null) return stale;
    }
    projection = reading.projection;
    byId = reading.document.byId;
  } else {
    const thread = readings.thread;
    projection = thread.projection;
    byId = thread.byId;
  }

  const current = byId.get(event.widget)!;
  const recordInfo = {
    kind: event.kind,
    tag: current.tag,
    verb: event.verb,
    widget: event.widget,
  };
  if (recordKind === "position") {
    const holders = projectedActionHolders(projection, byId, registry);
    const err = positionRecordError(event, spec, current, byId, registry, holders);
    if (err !== null) return withFindingValues(err, recordInfo);
  }
  if (recordKind === "attribute") {
    const members =
      recordMembers(spec.record!, projection, byId, registry).get(event.widget) ??
      new Set<string>();
    const named = (event.detail["value"] ?? []) as ReadonlyArray<string>;
    const strangers = [...new Set(named)].filter((id) => !members.has(id)).sort();
    if (strangers.length > 0) {
      return makeFinding("unknown-members", { ...recordInfo, strangers });
    }
  }
  return null;
};

const actionContractError = (
  view: PageView,
  event: AdmittableCommandMap["action"],
  readings: AdmissionReadings,
): AdmissionFinding | null => {
  const registry = readings.registry;
  const doc = view.document(event.revision);
  const threadById = readings.thread.byId;
  const declErr = declaredActionError(event, doc.byId, threadById, registry);
  if (declErr !== null) return declErr;
  const pageRec = doc.byId.get(event.widget);
  const rec = pageRec ?? threadById.get(event.widget)!;
  const spec = elementDeclaration(registry, rec.tag)!.verbs![event.verb]!;
  return recordContractError(view, event, spec, readings, pageRec !== undefined);
};

const staleDecisionError = (
  view: PageView,
  event: EventRecord,
  events: ReadonlyArray<EventRecord>,
): AdmissionFinding | null => {
  if (event.kind !== "action") return null;
  const action = event;
  const newest =
    view.revisions.length > 0 ? view.revisions[view.revisions.length - 1]! : null;
  if (
    rewrite(action) !== null &&
    action.meaning.scope === "page" &&
    newest !== null &&
    !view.document(newest).byId.has(action.widget)
  ) {
    return makeFinding("left-out-widget", {
      kind: action.kind,
      verb: action.verb,
      widget: action.widget,
      revision: action.revision,
      newest,
    });
  }
  const invalidated = invalidatedUnder(
    action,
    retractions(events),
    contents(view.within),
  );
  if (
    invalidated.length === 0 ||
    (keepsSettings(action) &&
      invalidated.length === 1 &&
      invalidated[0] === action.widget) ||
    invalidatedReading(action, new Set(invalidated)) !== null
  ) {
    return null;
  }
  return makeFinding("stale-decision", {
    kind: action.kind,
    verb: action.verb,
    widget: action.widget,
    revision: action.revision,
    invalidated,
  });
};

const unreadActionError = (
  event: EventRecord,
  events: ReadonlyArray<EventRecord>,
  through: unknown,
): AdmissionFinding | null => {
  if (event.kind !== "action") return null;
  const { widget, meaning, attempt = "" } = event;
  const withdrawn = withdrawnIds(events);
  // Another browser's, unread here. What the user set and their answer each stand
  // whatever became of the other.
  const unread = (logged: EventRecord) =>
    logged.kind === "action" &&
    logged.seq > Number(through) &&
    logged.widget === widget &&
    !withdrawn.has(logged.id) &&
    (unsent(event) === unsent(logged) || meaning.unit !== logged.meaning.unit) &&
    (meaning.unit === widget || [widget, meaning.unit].includes(logged.meaning.unit)) &&
    logged.attempt?.startsWith(attempt.slice(0, -32)) === false;
  return events.some(unread) ? makeFinding("unread-action", { widget }) : null;
};

const gatesError = (
  blocks: ReadonlyArray<string> | undefined,
  work: WorkReading,
): AdmissionFinding | null => {
  if (blocks === undefined || blocks.length === 0) return null;
  const asked = new Set(work.questions.all.map((item) => item.id));
  for (const target of blocks) {
    if (!asked.has(target)) return makeFinding("unknown-gate-target", { target });
  }
  return null;
};

const taskError = (
  event: AdmittableCommand,
  readings: AdmissionReadings,
): AdmissionFinding | null => {
  const work = readings.work;
  if (event.kind === "task") {
    if (event.subject.kind === "thread" && !work.threads.has(event.subject.id)) {
      return makeFinding("missing-thread", { thread: event.subject.id });
    }
    return gatesError(event.blocks, work);
  }
  if (event.kind === "reply" && event.start === undefined) {
    return event.task?.blocks !== undefined
      ? gatesError(event.task.blocks, work)
      : null;
  }
  if (event.kind !== "task_status" && event.kind !== "reply") return null;

  const identity = event.kind === "reply" ? event.start!.item : event.item;
  const running = event.kind === "reply" || event.state === "running";
  const blocks = event.kind === "task_status" ? event.blocks : undefined;
  const named = { task: identity };
  const ownTask = work.log.ownTasks.find((each) => each.id === identity);
  if (ownTask !== undefined) {
    if (!isOpen(ownTask)) {
      return makeFinding("ended-task", { ...named, state: ownTask.outcome });
    }
    return gatesError(blocks, work);
  }

  if (running) {
    if (!agentInputs(work).has(identity)) {
      return makeFinding("not-pending-start", { item: identity });
    }
    if (blocks === undefined) return null;
  }

  const target = event.kind === "task_status" ? event.state : "running";
  if (
    work.updates.all.some(
      ({ id, thread, next_actor }) =>
        id === identity && thread === null && next_actor !== null,
    )
  ) {
    if (target === "done") return null;
    return makeFinding("update-status", { item: identity, press: true });
  }
  if (agentInputs(work).has(identity)) {
    return makeFinding("update-status", { item: identity });
  }
  const press = work.events.find(
    (logged) =>
      logged.id === identity && logged.kind === "action" && logged.author === "user",
  );
  if (press !== undefined && press.kind === "action") {
    if (
      target === "done" &&
      Object.hasOwn(press.meaning, "answer") &&
      press.meaning.scope === "page" &&
      work.page !== null &&
      !work.page.document.byId.has(press.widget)
    ) {
      return null;
    }
    return makeFinding("not-pending-update", { item: identity });
  }
  return makeFinding("unknown-task", named);
};

const admittingRegistry = (
  view: PageView,
  event: Readonly<Record<string, unknown>>,
): ComposedRegistry => {
  const revisions = view.revisions;
  const rev = event["revision"];
  const named =
    Predicate.isNumber(rev) && Number.isInteger(rev) && revisions.includes(rev);
  const chosen = named
    ? rev
    : revisions.length > 0
      ? revisions[revisions.length - 1]!
      : null;
  return view.registry(chosen) ?? EMPTY_COMPOSED_REGISTRY;
};

const opensOnNewest = (event: EventRecord): boolean =>
  event.kind === "task" && event.subject.kind === "widget";

const activationError = (
  view: PageView,
  event: AdmittableCommand,
): AdmissionFinding | null =>
  "activation" in event && event.activation !== undefined && !view.isCandidate
    ? makeFinding("activation-owner", { activation: event.activation })
    : null;

const revisionError = (
  view: PageView,
  event: AdmittableCommand,
): AdmissionFinding | null => {
  if (!("revision" in event) || event.revision === undefined) return null;
  if (!view.revisions.includes(event.revision)) {
    return makeFinding("unknown-revision", {
      kind: event.kind,
      revision: event.revision,
      revisions: [...view.revisions],
    });
  }
  return null;
};

const anchoredCommentError = (
  view: PageView,
  event: AdmittableCommandMap["comment"],
  registry: ComposedRegistry,
): AdmissionFinding | null => {
  if (!event.holds && !event.anchor?.part && !event.anchor?.source) return null;
  const pageById = view.document(event.revision).byId;
  return (
    datumAnchorError(view, event, pageById, registry) ??
    heldCommentError(event, pageById, registry) ??
    visualAnchorError(event, pageById, registry)
  );
};

const parentError = (
  event: AdmittableCommandMap["reply"],
  readings: AdmissionReadings,
): AdmissionFinding | null => {
  const msgKinds = kindsDeclaring("message");
  const exists = readings.events.some(
    (logged) =>
      logged.id === event.parent && msgKinds.has(logged.kind) && !logged.no_reply,
  );
  if (!exists) return makeFinding("unknown-parent", { parent: event.parent });
  const says = event.author === "user" && Predicate.isString(event.text);
  if (!says && unshown(readings.events, readings.withdrawn).has(event.parent)) {
    return makeFinding("withdrawn-parent", { parent: event.parent });
  }
  return null;
};

const namedQuestionError = (
  event: AdmittableCommandMap["reply"],
  readings: AdmissionReadings,
): AdmissionFinding | null => {
  if (!Array.isArray(event.question)) return null;
  const names = readings.threadByName;
  const thread = names.get(event.parent) ?? "";
  const asked = questionsInWords(readings.events, names, thread);
  for (const question of event.question) {
    if (!asked.has(question)) return makeFinding("unasked-question", { question });
  }
  return null;
};

const editError = (
  event: AdmittableCommandMap["edit"],
  readings: AdmissionReadings,
): AdmissionFinding | null => {
  const msgKinds = kindsDeclaring("message");
  const target = readings.events.find(
    (logged) => msgKinds.has(logged.kind) && logged.id === event.message,
  );
  const message = { message: event.message };
  if (target === undefined) return makeFinding("unknown-message", message);
  if (target.author !== event.author) {
    return makeFinding("foreign-message", { ...message, author: event.author });
  }
  if (!Object.hasOwn(target, "text")) return makeFinding("wordless-message", message);
  const withdrawn = readings.withdrawn;
  if (withdrawn.has(event.message)) return makeFinding("withdrawn-message", message);
  let latest: EventRecord = target;
  for (const logged of readings.events) {
    if (
      logged.kind === "edit" &&
      logged.message === event.message &&
      !withdrawn.has(logged.id)
    ) {
      latest = logged;
    }
  }
  if ("base" in event && event.base !== undefined && event.base !== latest.id) {
    return makeFinding("stale-edit", {
      ...message,
      base: event.base,
      latest: latest.id,
    });
  }
  if (event.text === latest.text) return makeFinding("unchanged-edit", message);
  return null;
};

const threadGateError = (
  event:
    | AdmittableCommandMap["summary"]
    | AdmittableCommandMap["thread_title"]
    | AdmittableCommandMap["resolve"]
    | AdmittableCommandMap["reopen"],
  readings: AdmissionReadings,
): AdmissionFinding | null => {
  const thread = readings.work.threads.get(event.thread);
  if (thread === undefined)
    return makeFinding("missing-thread", { thread: event.thread });
  if (event.kind !== "summary") return null;
  const named = { thread: event.thread, from: event.from, through: event.through };
  const messages = spokenMessages(thread).map((m) => m.id);
  const start = messages.indexOf(event.from);
  const end = messages.indexOf(event.through);
  if (start === -1 || end === -1) return makeFinding("summary-endpoints", named);
  if (start > end) return makeFinding("summary-order", named);
  return null;
};

const withdrawalError = (
  event: AdmittableCommandMap["undo"],
  readings: AdmissionReadings,
): AdmissionFinding | null => {
  const err = undoError(event, readings.events, readings.registry);
  if (err !== null) return err;
  const target = readings.events.find((e) => e.id === event.undoes)!;
  const revises = (e: EventRecord) => e.kind === "edit" && e.message === target.id;
  if (readings.events.some((e) => revises(e) && !readings.withdrawn.has(e.id))) {
    return makeFinding("edited-message", { message: target.id });
  }
  return null;
};

const kindGateError = (
  view: PageView,
  event: AdmittableCommand,
  registry: ComposedRegistry,
  readings: AdmissionReadings,
): AdmissionFinding | null => {
  switch (event.kind) {
    case "action":
      return actionContractError(view, event, readings);
    case "comment":
      return anchoredCommentError(view, event, registry);
    case "reply":
      return (
        parentError(event, readings) ??
        namedQuestionError(event, readings) ??
        taskError(event, readings)
      );
    case "edit":
      return editError(event, readings);
    case "summary":
    case "thread_title":
    case "resolve":
    case "reopen":
      return threadGateError(event, readings);
    case "read":
      return readContractError(event.messages, readings.events);
    case "undo":
      return withdrawalError(event, readings);
    case "task":
    case "task_status":
      return taskError(event, readings);
    default:
      return null;
  }
};

const admissionError = (
  view: PageView,
  event: AdmittableCommand,
  registry: ComposedRegistry,
  readings: AdmissionReadings,
): AdmissionFinding | null =>
  activationError(view, event) ??
  revisionError(view, event) ??
  kindGateError(view, event, registry, readings) ??
  parentTaskError(event, readings.log);

// ============================================================================
// Attention, recorded facts, voicing, and `admitEvent`
// ============================================================================

const settledAttention = (
  event: EventRecord,
  contract: KernelEventKindSpec,
): boolean | null => {
  if (event.kind === "error") return true;
  if (event.kind === "render") {
    return event.findings.some((f) => f.severity === "error");
  }
  if (event.author !== "user" || contract["bookkeeping"]) return false;
  if (contract.message) return true;
  // Only the agent can put back what a save left out of its changes.
  if (event.kind === "action" && event.detail["unmerged"] !== undefined) return true;
  if (unsent(event) && !(event.kind === "action" && event.meaning.reopens))
    return false;
  return null;
};

const recordedFacts = (
  event: EventRecord,
  readings: AdmissionReadings,
): Record<string, unknown> => {
  if (event.kind === "action") {
    const received = acknowledged(readings.events);
    if (event.meaning.scope === "page") {
      const page = readings.page(event.revision);
      return widgetFacts(event, page.reading, page.projection, received);
    }
    const thread = readings.thread;
    const message = thread.structure.messageByWidget.get(event.widget)!;
    const fragment = thread.structure.fragments.get(message)!;
    const reading = createSourceReading(fragment, readings.registry);
    return widgetFacts(event, reading, thread.projection, received);
  }

  const facts: Record<string, unknown> = {};
  if (
    "viewing" in event &&
    Array.isArray(event.viewing) &&
    event.viewing.length > 0 &&
    event.revision !== undefined
  ) {
    const reading = readings.view.reading(event.revision, readings.registry);
    const names = elementNames(reading, event.viewing);
    if (Object.keys(names).length > 0) facts["names"] = names;
  }
  if (
    (event.kind === "comment" || event.kind === "reply") &&
    event.anchor !== undefined &&
    event.anchor !== null &&
    Predicate.isString(event.anchor.element) &&
    event.anchor.element.length > 0 &&
    event.anchor.item === undefined &&
    event.revision !== undefined
  ) {
    let page = readings.page(event.revision);
    if ("invalidated" in event && event.invalidated !== undefined) {
      page = pageReading(page.reading, [...readings.events, event], page.revision);
    }
    const desc = described(page.reading, page.projection, event.anchor.element);
    if (desc !== null && Object.keys(desc).length > 0) facts["element"] = desc;
  }
  if (event.kind === "comment" && event.drawing !== undefined) {
    const markup = elementMarkup(
      readings.view.document(event.revision),
      readings.view.resources(event.revision),
      event.anchor?.element,
    );
    if (markup !== null) facts["markup"] = markup;
  }
  return facts;
};

/**
 * Whether the agent may have written what the action said into the page since: into data
 * its widget draws, or into the widget's markup, which changed (the order of its units,
 * for a position) and holds what the action records. Any change counts where a verb that
 * isn't quiet declares no record. Taking the action back then changes nothing until the agent does.
 */
const writtenSince = (readings: AdmissionReadings, action: EventRecord): boolean => {
  const { view, registry } = readings;
  const { page } = readings.work;
  if (page && action.kind === "action" && !keepsSettings(action)) {
    const { document, spoken, projection } = page;
    const spec = projection.classified.get(action.id)?.spec;
    const [now, then] = [page.revision, action.revision].map((at) =>
      spec?.record?.kind === "position"
        ? AuthoredOrders.read(view.reading(at, registry)).of(action.widget, spec.record)
        : elementMarkup(view.document(at), view.resources(at), action.widget),
    );
    const marks = attributeMarks(document.byId, spoken, registry);
    const held = spec && markupValue(action.meaning.unit, spec, document.byId, marks);
    const changed = !Equal.equals(now, then);
    if (spec && changed && Equal.equals(held, foldedValue(action, spec))) return true;
  }
  const structure = () => readings.thread.structure;
  const drawn = drawnSources(action, registry, page?.document, structure);
  return drawn.some((source) => {
    const reading = view.source(source, registry);
    if (reading === null || reading.error !== undefined) return false;
    const updated = parseRfc3339Utc(reading.updated);
    const acted = parseRfc3339Utc(action.ts);
    return (
      Option.isSome(updated) &&
      Option.isSome(acted) &&
      DateTime.isGreaterThan(updated.value, acted.value)
    );
  });
};

export interface AgentVoice {
  readonly agent?: string | undefined;
  readonly session?: string | undefined;
}

/**
 * Stamp an agent event with explicit `voice` when neither `agent` nor `session`
 * is already set, without reading global harness state.
 */
export const voiced = (
  event: Readonly<Record<string, unknown>>,
  voice?: AgentVoice,
): Record<string, unknown> => {
  if (
    event["author"] !== "agent" ||
    Object.hasOwn(event, "agent") ||
    Object.hasOwn(event, "session") ||
    voice === undefined
  ) {
    return { ...event };
  }
  const stamped: Record<string, unknown> = {
    kind: event["kind"],
    author: "agent",
  };
  if (voice.agent !== undefined) stamped["agent"] = voice.agent;
  if (voice.session !== undefined) stamped["session"] = voice.session;
  return { ...stamped, ...event };
};

/** Rebase a user message written against a stale/replaced page copy onto this page. */
export const onThisPage = (
  revisions: ReadonlyArray<number>,
  events: ReadonlyArray<EventRecord>,
  event: Readonly<Record<string, unknown>>,
): Record<string, unknown> => {
  if (
    event["author"] !== "user" ||
    !Predicate.isString(event["kind"]) ||
    !kindsDeclaring("message").has(event["kind"])
  ) {
    return { ...event };
  }
  let out: Record<string, unknown> = { ...event };
  if (revisions.length > 0) {
    const newest = revisions[revisions.length - 1]!;
    const rev = Object.hasOwn(out, "revision") ? out["revision"] : newest;
    if (!Predicate.isNumber(rev) || !revisions.includes(rev)) {
      out["revision"] = newest;
    }
  }
  const wordedReply = out["kind"] === "reply" && Object.hasOwn(out, "text");
  if (
    wordedReply &&
    (!Predicate.isString(out["parent"]) || !loggedIds(events).has(out["parent"]))
  ) {
    const { parent: _parent, ...rest } = out;
    out = { ...rest, kind: "comment" };
  }
  return out;
};

export interface AdmitEventOptions {
  /** Explicit RFC 3339 timestamp stamped uniformly onto admitted events. */
  readonly now: string;
  /** Optional explicit agent identity applied via `voiced`. */
  readonly voice?: AgentVoice;
}

/**
 * Pure event admission: validates and narrows one command against `view` and
 * `events`, returning `Result` with an `EventRecord` carrying uniform `id`,
 * `ts`, `seq`, `attention`, and any derived `meaning`/`facts`, or
 * `RefusedError`.
 */
export const admitEvent = (
  view: PageView,
  events: ReadonlyArray<EventRecord>,
  rawEvent: Readonly<Record<string, unknown>>,
  options: AdmitEventOptions,
): Result.Result<EventRecord, RefusedError> => {
  const { through_seq: through, ...input } = voiced(rawEvent, options.voice);
  const nextSeq = events.length > 0 ? events[events.length - 1]!.seq + 1 : 1;
  const attempt =
    input["author"] === "user" &&
    Predicate.isString(input["attempt"]) &&
    input["attempt"].length > 0
      ? input["attempt"]
      : null;
  const envelope = {
    id: Object.hasOwn(input, "id")
      ? String(input["id"])
      : attempt !== null
        ? deriveEventId(attempt)
        : newEventId(events),
    ts: Object.hasOwn(input, "ts") ? String(input["ts"]) : options.now,
    seq: nextSeq,
  };

  const registry = admittingRegistry(view, input);
  const contracts = kernelEventKinds();
  const validated = validateCommand(input, envelope);
  if (Result.isFailure(validated)) {
    return Result.fail(eventRefused(validated.failure, input));
  }
  const command = validated.success;

  const readings = new AdmissionReadings(view, events, registry);
  const gateErr = admissionError(view, command, registry, readings);
  if (gateErr !== null) return Result.fail(eventRefused(gateErr, command));

  let event: EventRecord = toEventRecord(
    {
      ...(command.kind === "action"
        ? admitWidgetEvent(view.document(command.revision), command, readings)
        : command),
      attention: false,
    },
    nextSeq,
  );

  const facts = recordedFacts(event, readings);
  if (Object.keys(facts).length > 0) {
    event = Object.assign({}, event, { facts });
  }
  const staleErr =
    staleDecisionError(view, event, events) ??
    unreadActionError(event, events, through);
  if (staleErr !== null) return Result.fail(eventRefused(staleErr, event));

  if (opensOnNewest(event) && view.revisions.length > 0) {
    event = Object.assign({}, event, {
      revision: view.revisions[view.revisions.length - 1]!,
    });
  }

  const recordErr = eventRecordError(command.kind, event);
  if (recordErr !== null) return Result.fail(eventRefused(recordErr, event));

  let attention = settledAttention(event, contracts[command.kind]!);
  if (attention === null && event.kind === "undo") {
    // The agent was told of the event, so it is told of the withdrawal, whether it has
    // yet to read the event or has already acted on it.
    const withdrawn = events.find((logged) => logged.id === event.undoes)!;
    const kept = events.some(({ kept = {} }) =>
      Object.values(kept).includes(withdrawn.id),
    );
    attention =
      withdrawn.attention || kept || writtenSince(readings, withdrawn) ? true : null;
  }
  if (attention === null) {
    const candidate: EventRecord = Object.assign({}, event, { attention: true });
    const revisions = view.revisions;
    const activeRegistry =
      view.registry(revisions.length > 0 ? revisions[revisions.length - 1]! : null) ??
      EMPTY_COMPOSED_REGISTRY;
    const before =
      activeRegistry === registry
        ? readings
        : new AdmissionReadings(view, events, activeRegistry);
    const after = new AdmissionReadings(view, [...events, candidate], activeRegistry);
    attention = !Equal.equals(
      attentionReading(before.work),
      attentionReading(after.work),
    );
  }

  return Result.succeed(Object.assign({}, event, { attention }));
};

type AttemptResolution =
  | { readonly matched: true; readonly record: EventRecord }
  | { readonly matched: false; readonly event: Record<string, unknown> };

/**
 * Rebase one event onto this page (`onThisPage`, `voiced`) and check attempt
 * idempotency and conflict against `log`.
 */
export const resolveAttempt = (
  log: ReadonlyArray<EventRecord>,
  rawEvent: Readonly<Record<string, unknown>>,
  options?: Pick<AdmitEventOptions, "voice">,
): Result.Result<AttemptResolution, RefusedError> => {
  const event = onThisPage(listRevisions(log), log, voiced(rawEvent, options?.voice));
  const existing = matchingAttempt(log, event);
  if (Result.isFailure(existing)) return Result.fail(existing.failure);
  if (existing.success !== null) {
    return Result.succeed({ matched: true, record: existing.success });
  }
  return Result.succeed({ matched: false, event });
};

/**
 * Admit one event with attempt idempotency and conflict detection: returns an
 * already-logged attempt with `appended: false`, or admits a fresh event against
 * `view` with `appended: true`.
 */
export const admitOneEvent = (
  view: PageView,
  log: ReadonlyArray<EventRecord>,
  rawEvent: Readonly<Record<string, unknown>>,
  options: AdmitEventOptions,
): Result.Result<
  { readonly record: EventRecord; readonly appended: boolean },
  RefusedError
> => {
  const resolved = resolveAttempt(log, rawEvent, options);
  if (Result.isFailure(resolved)) return Result.fail(resolved.failure);
  if (resolved.success.matched) {
    return Result.succeed({ record: resolved.success.record, appended: false });
  }
  const admitted = admitEvent(view, log, resolved.success.event, options);
  if (Result.isFailure(admitted)) return Result.fail(admitted.failure);
  return Result.succeed({ record: admitted.success, appended: true });
};

/** Admit a batch of events sequentially against `log`; fails on the first refusal. */
export const admitEvents = (
  view: PageView,
  log: ReadonlyArray<EventRecord>,
  events: ReadonlyArray<Readonly<Record<string, unknown>>>,
  options: AdmitEventOptions,
): Result.Result<ReadonlyArray<EventRecord>, RefusedError> => {
  const trial: Array<EventRecord> = [...log];
  const admitted: Array<EventRecord> = [];
  for (const event of events) {
    const result = admitEvent(view, trial, event, options);
    if (Result.isFailure(result)) return Result.fail(result.failure);
    trial.push(result.success);
    admitted.push(result.success);
  }
  return Result.succeed(admitted);
};
