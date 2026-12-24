/**
 * Static source checks, message/sample document gates, and revision anchor
 * transitions.
 *
 * Pure per-call Effect functions with zero process-global caches.
 */
import {
  DateTime,
  Effect,
  FileSystem,
  Option,
  Path,
  type PlatformError,
  Predicate,
  Result,
} from "effect";
import { RefusedError } from "../platform/refusals";
import {
  type AnchorCaptureError,
  captureAnchor,
  copies,
} from "../source/anchor-capture";
import { declaredDataBindings, readContracts } from "../source/data";
import { type SourceDocument, parseSourceDocument } from "../source/html";
import { readPageCandidate } from "../source/layer";
import { composeLayerFiles, readPublicModules } from "../source/layer-sheets";
import { parseMarkdownTokens } from "../source/passages";
import { type SourceReading, createSourceReading } from "../source/reading";
import {
  type RegistryObject,
  kernelEventKinds,
  kindsDeclaring,
  visualParts,
} from "../source/registry";
import {
  type RevisionArtifact,
  captureCandidateArtifact,
  documentDrops,
  latestRevision,
  loadRevision,
  pageFileDrops,
  readRevisionManifestDigest,
  unansweredMedia,
  uncapturedErrors,
} from "../source/revisions";
import { MEDIA_DIR } from "../source/urls";
import { isAbsentError } from "../storage/files";
import {
  AdmissionReadings,
  admitEvent,
  commandError,
  createMemoryPageView,
} from "./admission";
import { type WorkState, answerCommand } from "./activity";
import {
  type CheckFinding,
  type CheckFindingValuesMap,
  CheckRejectedError,
  checkFindingJson,
  conflictToCheckFinding,
  makeCheckFinding,
  toCheckFinding,
  withCheckSamples,
} from "./check-findings";
import { type EventRecord, type ServedAnchor, loggedIds } from "./events";
import { parseAwareInstant } from "./observations";
import { loggedWords, pageReading } from "./projection";
import { ownTaskIds } from "./tasks-workflows";
import {
  type FoldedThread,
  buildThreads,
  loggedFragment,
  sampleEvents,
  threadNames,
  threadStructure,
} from "./threads";
import {
  authoredAllocationErrors,
  fragmentStyleErrors,
  inertAllocationAdvice,
  invokerErrors,
  loadSelectableWidgetPackages,
  markupFindings,
  messageScriptBodies,
  pageBoundaryErrors,
  questionErrors,
  referenceErrors,
  splitPreformatted,
  suggestionErrors,
} from "./markup-checks";

const utf8FatalDecoder = new TextDecoder("utf-8", { fatal: true });

export interface Transition {
  /** 0 where no revision is live yet. */
  readonly active: number;
  readonly candidate: number;
  /** True when the candidate's artifact digest matches the active revision's. */
  readonly unchanged: boolean;
}

const EMPTY_READING: SourceReading = createSourceReading(
  parseSourceDocument(""),
  {},
);
const FIRST_REVISION: Transition = {
  active: 0,
  candidate: 1,
  unchanged: false,
};

export interface SourceCheck {
  readonly reading: SourceReading;
  readonly registry: RegistryObject | null;
  readonly errors: ReadonlyArray<CheckFinding>;
  readonly moves: Readonly<Record<string, ServedAnchor | null>>;
  readonly artifact: RevisionArtifact | null;
  readonly revision: Transition;
  readonly notes: ReadonlyArray<CheckFinding>;
  readonly declarations: Readonly<Record<string, unknown>> | null;
}

// ============================================================================
// Page / message / sample document gates
// ============================================================================

const threadIdsOf = (events: ReadonlyArray<EventRecord>): Set<string> => {
  const ids = new Set<string>();
  for (const event of events) {
    if (event.kind === "comment") ids.add(event.id);
  }
  return ids;
};

const pageErrors = (
  events: ReadonlyArray<EventRecord>,
  document: SourceDocument,
  registry: RegistryObject | null,
  threadIds: ReadonlySet<string>,
): Array<CheckFinding> => {
  const errors: Array<CheckFinding> = [
    ...pageBoundaryErrors(document),
    ...authoredAllocationErrors(document),
  ];
  if (registry === null) return errors;
  errors.push(...questionErrors(document, registry));
  errors.push(...inertAllocationAdvice(document, registry));
  errors.push(
    ...referenceErrors(
      document.lfElements,
      registry,
      document.ids,
      document.byId,
      { threadIds, taskIds: ownTaskIds(events) },
    ),
  );
  errors.push(...invokerErrors(document, document.ids));
  errors.push(...suggestionErrors(document.lfElements, registry));

  const holders = threadStructure(events).holders;
  const taken = [...document.ids].filter((id) => holders.has(id)).sort();
  if (taken.length > 0) {
    errors.push(makeCheckFinding("ids-taken-by-messages", "", { ids: taken }));
  }
  const eventIds = loggedIds(events);
  const logged = [...document.ids].filter((id) => eventIds.has(id)).sort();
  if (logged.length > 0) {
    errors.push(makeCheckFinding("ids-taken-by-events", "", { ids: logged }));
  }
  return errors;
};

export const authoredDocumentChecks = (
  document: SourceDocument,
  events: ReadonlyArray<EventRecord>,
  registry: RegistryObject | null,
  threadIds: ReadonlySet<string>,
  selectableProviders?: ReadonlyMap<string, ReadonlyArray<string>>,
): Array<CheckFinding> =>
  markupFindings(
    document,
    registry,
    () => pageErrors(events, document, registry, threadIds),
    selectableProviders,
  );

/** Each `/media/` reference in a message's Markdown that the page won't answer. */
export const textMediaErrors = Effect.fn("sourceChecks.textMediaErrors")(
  function* (
    text: string,
    pageDir: string,
    html = false,
  ): Effect.fn.Return<
    ReadonlyArray<CheckFinding>,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const refs = new Set<string>();
    const prefix = `/${MEDIA_DIR}/`;
    for (const token of parseMarkdownTokens(text, html)) {
      for (const child of token.children ?? []) {
        if (child.type !== "link_open" && child.type !== "image") continue;
        const url = child.attrGet(child.type === "link_open" ? "href" : "src");
        if (Predicate.isString(url) && url.startsWith(prefix)) {
          refs.add(url);
        }
      }
    }
    if (refs.size === 0) return [];
    const findings = yield* unansweredMedia(refs, pageDir);
    return findings.map(toCheckFinding);
  },
);

const uncapturedSampleErrors = Effect.fn("sourceChecks.uncapturedSampleErrors")(
  function* (
    pageDir: string,
    holder: SourceDocument,
  ): Effect.fn.Return<
    ReadonlyArray<CheckFinding>,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const errors: Array<CheckFinding> = [];
    const pending: Array<
      readonly [SourceDocument, ReadonlyArray<string | null>]
    > = [[holder, []]];
    for (let i = 0; i < pending.length; i++) {
      const [declaring, outer] = pending[i]!;
      for (const sample of declaring.samples) {
        const samples: ReadonlyArray<string | null> = [
          ...outer,
          sample.attrs.id ?? null,
        ];
        pending.push([sample.document, samples]);
        const missing = yield* unansweredMedia(
          sample.document.authoring.mediaRefs,
          pageDir,
        );
        for (const f of missing) {
          errors.push(withCheckSamples(toCheckFinding(f), samples));
        }
      }
    }
    return errors;
  },
);

type FixtureCode =
  | "sample-history"
  | "fixture-ts"
  | "fixture-id-repeated"
  | "fixture-media"
  | "fixture-markup"
  | "fixture-event"
  | "fixture-refused";

const fixtureRefused = <K extends FixtureCode>(
  code: K,
  values: CheckFindingValuesMap[K],
  nested?: ReadonlyArray<CheckFinding>,
): CheckRejectedError =>
  new CheckRejectedError({
    findings: [
      makeCheckFinding(
        code,
        "",
        {
          ...values,
          ...(nested !== undefined
            ? {
                findings: nested.map((f) => checkFindingJson(f, { text: false })),
              }
            : {}),
        } as CheckFindingValuesMap[K],
        nested !== undefined ? { nested } : undefined,
      ),
    ],
  });

const fixtureAnchor = (
  anchor: Readonly<Record<string, unknown>>,
  readings: AdmissionReadings,
): Result.Result<
  {
    readonly anchor: Record<string, unknown>;
    readonly finding: CheckFinding | null;
  },
  AnchorCaptureError
> => {
  const page = readings.page(1);
  let document = page.document;
  let projection = page.projection;
  const element = Predicate.isString(anchor["element"])
    ? anchor["element"]
    : "";
  const thread = readings.thread;
  if (element.length > 0 && thread.structure.ids.has(element)) {
    for (const fragment of thread.structure.fragments.values()) {
      if (fragment.ids.has(element)) {
        document = fragment;
        break;
      }
    }
    projection = thread.projection;
  }
  const lw = loggedWords(projection);
  const captureResult = captureAnchor(
    document,
    readings.registry,
    Object.hasOwn(anchor, "datum")
      ? ""
      : Predicate.isString(anchor["quote"])
        ? anchor["quote"]
        : "",
    element,
    {
      part: Predicate.isString(anchor["part"]) ? anchor["part"] : null,
      decided: lw.decided,
      rewrites: lw.rewrites,
    },
  );
  if (Result.isFailure(captureResult)) {
    return Result.fail(captureResult.failure);
  }
  const { anchor: captured, note } = captureResult.success;
  const finding =
    note !== null && note.code === "unplaced-quote"
      ? makeCheckFinding("unplaced-quote", "", note.values)
      : null;
  if (!Object.hasOwn(anchor, "prefix") && !Object.hasOwn(anchor, "suffix")) {
    return Result.succeed({ anchor: { ...anchor, ...captured }, finding });
  }
  const merged: Record<string, unknown> = { ...anchor };
  for (const [k, v] of Object.entries(captured)) {
    if (k !== "prefix" && k !== "suffix") merged[k] = v;
  }
  return Result.succeed({ anchor: merged, finding: null });
};

interface SampleEventsResult {
  readonly events: ReadonlyArray<EventRecord>;
  readonly notes: ReadonlyArray<CheckFinding>;
}

/** Construct a live sample's admitted initial history. */
const initialSampleEvents = Effect.fn(
  "sourceChecks.initialSampleEvents",
)(function* (params: {
  readonly pageDir: string;
  readonly parent: SourceDocument;
  readonly parentEvents: ReadonlyArray<EventRecord>;
  readonly holder: SourceDocument;
  readonly template: SourceDocument["samples"][number];
  readonly registry: RegistryObject;
  readonly contracts: ReadonlyMap<string, string>;
  readonly selectableProviders?:
    | ReadonlyMap<string, ReadonlyArray<string>>
    | undefined;
}): Effect.fn.Return<
  SampleEventsResult,
  CheckRejectedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const {
    pageDir,
    parent,
    parentEvents,
    holder,
    template,
    registry,
    contracts,
    selectableProviders,
  } = params;
  const attrs = template.attrs;
  if (!Object.hasOwn(attrs, "data-sample-events")) {
    const selected = new Set(
      (attrs["data-sample-threads"] ?? "")
        .split(/\s+/)
        .filter((s) => s.length > 0),
    );
    const copied = sampleEvents(parent, parentEvents, selected).map(
      (ev, index) => ({ ...ev, seq: index + 1 }) as unknown as EventRecord,
    );
    const conflicts: Array<CheckFinding> = [];
    for (const [message, fragment] of threadStructure(copied).fragments) {
      const { conflicts: found } = declaredDataBindings(
        fragment.lfElements,
        registry,
        `copied message '${message}'`,
      );
      for (const f of found) conflicts.push(conflictToCheckFinding(f));
    }
    if (conflicts.length > 0) {
      return yield* new CheckRejectedError({ findings: conflicts });
    }
    return { events: copied, notes: [] };
  }

  const reference = attrs["data-sample-events"] ?? "";
  const scripts = [
    ...holder.inlineScripts,
    ...holder.externalScripts,
  ].filter((script) => script.attrs.id === reference);

  if (scripts.length !== 1) {
    return yield* fixtureRefused("sample-history", {
      reference,
      error: `${scripts.length} scripts have that id`,
    });
  }
  const body =
    "body" in scripts[0]! && Predicate.isString(scripts[0]!.body)
      ? scripts[0]!.body
      : "";
  const parsedJson = Result.try({
    try: () => JSON.parse(body) as unknown,
    catch: (err) => (err instanceof Error ? err.message : String(err)),
  });
  if (Result.isFailure(parsedJson)) {
    return yield* fixtureRefused("sample-history", {
      reference,
      error: parsedJson.failure,
    });
  }
  if (
    !Array.isArray(parsedJson.success) ||
    !parsedJson.success.every((item) => Predicate.isObject(item))
  ) {
    return yield* fixtureRefused("sample-history", {
      reference,
      error: "not an array of objects",
    });
  }
  const commands = parsedJson.success as Array<Record<string, unknown>>;

  const child = template.document;
  const view = createMemoryPageView({ document: child, registry, contracts });
  const events: Array<EventRecord> = [];
  const notes: Array<CheckFinding> = [];
  const kinds = kernelEventKinds();
  const constructedAt = DateTime.formatIso(yield* DateTime.now);

  for (let i = 0; i < commands.length; i++) {
    const seq = i + 1;
    const event: Record<string, unknown> = structuredClone(commands[i]!);
    const kind = event["kind"];
    const known = Predicate.isString(kind) && Object.hasOwn(kinds, kind);
    const recordSpec = known
      ? (kinds[kind]!["record"] as Readonly<{
          readonly properties?: Readonly<Record<string, unknown>>;
        }>)
      : { properties: {} };
    if (!Object.hasOwn(event, "id")) {
      event["id"] = seq.toString(16).padStart(8, "0");
    }
    if (!Object.hasOwn(event, "ts")) event["ts"] = constructedAt;
    if (!Object.hasOwn(event, "author")) event["author"] = "user";
    event["seq"] = seq;
    if (
      Predicate.isObject(recordSpec.properties) &&
      Object.hasOwn(recordSpec.properties, "revision")
    ) {
      event["revision"] = 1;
    }

    const cmdErr = commandError(event, {
      id: String(event["id"]),
      ts: String(event["ts"]),
      seq,
    });
    if (cmdErr !== null) {
      return yield* fixtureRefused(
        "fixture-event",
        { reference, event: seq },
        [toCheckFinding(cmdErr)],
      );
    }
    if (
      !Predicate.isString(event["ts"]) ||
      Option.isNone(parseAwareInstant(event["ts"]))
    ) {
      return yield* fixtureRefused("fixture-ts", { reference, event: seq });
    }
    if (events.some((logged) => logged.id === event["id"])) {
      return yield* fixtureRefused("fixture-id-repeated", {
        reference,
        event: seq,
        id: String(event["id"]),
      });
    }

    if (
      Predicate.isObject(event["anchor"]) &&
      Object.keys(event["anchor"]).length > 0
    ) {
      const anchored = fixtureAnchor(
        event["anchor"] as Readonly<Record<string, unknown>>,
        new AdmissionReadings(view, events, registry),
      );
      if (Result.isFailure(anchored)) {
        return yield* fixtureRefused("fixture-refused", {
          reference,
          event: seq,
          error: anchored.failure.message,
        });
      }
      event["anchor"] = anchored.success.anchor;
      if (anchored.success.finding !== null) notes.push(anchored.success.finding);
    }

    const fragment = loggedFragment(event as unknown as EventRecord);
    if (Predicate.isString(event["text"])) {
      const mediaErrs = yield* textMediaErrors(
        event["text"],
        pageDir,
        fragment !== null,
      );
      if (mediaErrs.length > 0) {
        return yield* fixtureRefused(
          "fixture-media",
          { reference, event: seq },
          mediaErrs,
        );
      }
    }

    if (fragment !== null) {
      const targetParent = Predicate.isString(event["parent"])
        ? event["parent"]
        : Predicate.isString(event["message"])
          ? event["message"]
          : "";
      const threadId =
        kind === "comment"
          ? String(event["id"])
          : (threadNames(events).get(targetParent) ?? null);
      const found = yield* messageMarkupFindings({
        pageDir,
        frag: fragment,
        events,
        registry,
        page: child,
        priorIds: new Set(),
        contracts,
        threadId,
        replacing: Predicate.isString(event["message"])
          ? event["message"]
          : null,
        selectableProviders,
      });
      const refusing = found.filter((f) => f.refuses);
      if (refusing.length > 0) {
        return yield* fixtureRefused(
          "fixture-markup",
          { reference, event: seq, kind: String(kind) },
          refusing,
        );
      }
    }

    const admitted = admitEvent(view, events, event, { now: constructedAt });
    if (Result.isFailure(admitted)) {
      return yield* fixtureRefused(
        "fixture-event",
        { reference, event: seq },
        [toCheckFinding(admitted.failure.finding)],
      );
    }
    events.push(admitted.success);
  }

  return { events, notes };
});

export const messageMarkupFindings = Effect.fn(
  "sourceChecks.messageMarkupFindings",
)(function* (params: {
  readonly pageDir: string;
  readonly frag: SourceDocument;
  readonly events: ReadonlyArray<EventRecord>;
  readonly registry: RegistryObject;
  readonly page: SourceDocument;
  readonly priorIds: ReadonlySet<string>;
  readonly contracts: ReadonlyMap<string, string>;
  readonly threadId: string | null;
  readonly replacing?: string | null | undefined;
  readonly selectableProviders?:
    | ReadonlyMap<string, ReadonlyArray<string>>
    | undefined;
}): Effect.fn.Return<
  ReadonlyArray<CheckFinding>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const {
    pageDir,
    frag,
    events,
    registry,
    page,
    priorIds,
    contracts,
    threadId,
    replacing,
    selectableProviders,
  } = params;

  const broken = [
    ...splitPreformatted(frag),
    ...messageScriptBodies(frag, registry),
  ];
  if (broken.length > 0) return broken;

  const extra: Array<CheckFinding> = [];
  extra.push(...fragmentStyleErrors(frag));
  const publicModules = yield* readPublicModules();
  const uncaptured = yield* uncapturedErrors(frag, pageDir, publicModules);
  for (const f of uncaptured) extra.push(toCheckFinding(f));

  const held = new Set<string>();
  for (const [identity, message] of threadStructure(events).holders) {
    if (message !== replacing) held.add(identity);
  }
  const clash = [...frag.ids]
    .filter((id) => priorIds.has(id) || page.ids.has(id) || held.has(id))
    .sort();
  if (clash.length > 0) {
    extra.push(makeCheckFinding("ids-taken", "", { ids: clash }));
  }
  const eventIds = loggedIds(events);
  const logged = [...frag.ids].filter((id) => eventIds.has(id)).sort();
  if (logged.length > 0) {
    extra.push(makeCheckFinding("ids-taken-by-events", "", { ids: logged }));
  }

  const ids = new Set<string>([...page.ids, ...frag.ids]);
  const byId = new Map([...page.byId, ...frag.byId]);
  extra.push(
    ...referenceErrors(frag.lfElements, registry, ids, byId, {
      threadIds: threadIdsOf(events),
      taskIds: ownTaskIds(events),
    }),
  );
  extra.push(...invokerErrors(frag, ids));

  const looping = frag.samples
    .filter((sample) => {
      const sel = (sample.attrs["data-sample-threads"] ?? "")
        .split(/\s+/)
        .filter((s) => s.length > 0);
      return threadId !== null && sel.includes(threadId);
    })
    .map((sample) => sample.attrs.id ?? "<unnamed>")
    .sort();
  if (looping.length > 0 && threadId !== null) {
    extra.push(
      makeCheckFinding("sample-loop", "", {
        samples: looping,
        thread: threadId,
      }),
    );
  }

  const sampleErrs = yield* sampleErrors({
    pageDir,
    parent: page,
    events,
    holder: frag,
    registry,
    contracts,
    selectableProviders,
  });
  extra.push(...sampleErrs);
  extra.push(...(yield* uncapturedSampleErrors(pageDir, frag)));
  for (const f of documentDrops(frag)) extra.push(toCheckFinding(f));

  return markupFindings(frag, registry, () => extra, selectableProviders);
});

const sampleErrors = Effect.fn("sourceChecks.sampleErrors")(function* (
  params: {
    readonly pageDir: string;
    readonly parent: SourceDocument;
    readonly events: ReadonlyArray<EventRecord>;
    readonly holder: SourceDocument;
    readonly registry: RegistryObject | null;
    readonly contracts: ReadonlyMap<string, string>;
    readonly selectableProviders?:
      | ReadonlyMap<string, ReadonlyArray<string>>
      | undefined;
  },
): Effect.fn.Return<
  ReadonlyArray<CheckFinding>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const {
    pageDir,
    parent,
    events,
    holder,
    registry,
    contracts,
    selectableProviders,
  } = params;
  const errors: Array<CheckFinding> = [];
  const pending: Array<
    readonly [
      SourceDocument,
      ReadonlyArray<EventRecord>,
      SourceDocument,
      ReadonlyArray<string | null>,
    ]
  > = [[parent, events, holder, []]];

  for (let i = 0; i < pending.length; i++) {
    const [document, documentEvents, declaring, outer] = pending[i]!;
    for (const sample of declaring.samples) {
      const samples: ReadonlyArray<string | null> = [
        ...outer,
        sample.attrs.id ?? null,
      ];
      const child = sample.document;
      const selected = new Set(
        (sample.attrs["data-sample-threads"] ?? "")
          .split(/\s+/)
          .filter((s) => s.length > 0),
      );

      let childEvents: ReadonlyArray<EventRecord> = [];
      if (registry !== null) {
        const res = yield* initialSampleEvents({
          pageDir,
          parent: document,
          parentEvents: documentEvents,
          holder: declaring,
          template: sample,
          registry,
          contracts,
          selectableProviders,
        }).pipe(
          Effect.match({
            onSuccess: ({ events: ev, notes }) => ({
              ok: true as const,
              ev,
              notes,
            }),
            onFailure: (err) => ({ ok: false as const, err }),
          }),
        );
        if (res.ok) {
          childEvents = res.ev;
          for (const note of res.notes) {
            errors.push(withCheckSamples(note, samples));
          }
        } else if (res.err._tag === "CheckRejectedError") {
          for (const f of res.err.findings) {
            errors.push(withCheckSamples(f, samples));
          }
        } else {
          return yield* res.err;
        }
      }

      pending.push([child, childEvents, child, samples]);
      const combinedThreads = new Set<string>([
        ...selected,
        ...threadIdsOf(childEvents),
      ]);
      const childErrors = authoredDocumentChecks(
        child,
        childEvents,
        registry,
        combinedThreads,
        selectableProviders,
      );
      for (const err of childErrors) {
        errors.push(withCheckSamples(err, samples));
      }
    }
  }
  return errors;
});

// ============================================================================
// Revision transitions & anchor relocation
// ============================================================================

const transition = Effect.fn("sourceChecks.transition")(function* (
  pageDir: string,
  events: ReadonlyArray<EventRecord>,
  artifact: RevisionArtifact | null,
): Effect.fn.Return<
  Transition,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const active = latestRevision(events);
  if (active === null) return FIRST_REVISION;
  let unchanged = false;
  if (artifact !== null) {
    const activeDigest = yield* readRevisionManifestDigest(
      pageDir,
      active,
      events,
    );
    unchanged = artifact.digest === activeDigest;
  }
  return {
    active,
    candidate: unchanged ? active : active + 1,
    unchanged,
  };
});

export const revisionMoves = Effect.fn("sourceChecks.revisionMoves")(function* (
  pageDir: string,
  events: ReadonlyArray<EventRecord>,
  reading: SourceReading,
  revision: Transition,
  previousReading?: SourceReading,
): Effect.fn.Return<
  Readonly<Record<string, ServedAnchor | null>>,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  if (revision.unchanged || revision.active === 0) return {};
  const prevSource =
    previousReading ??
    (yield* loadRevision(pageDir, revision.active, events)).reading;
  const previous = pageReading(prevSource, events, revision.active);
  const current = pageReading(reading, events, revision.candidate);

  let prevPassages: ReturnType<SourceReading["decidedPassages"]> | undefined;
  let currPassages: ReturnType<SourceReading["decidedPassages"]> | undefined;
  const getPrevPassages = () => {
    if (prevPassages === undefined) {
      const lw = previous.loggedWords;
      prevPassages = previous.reading.decidedPassages(lw.decided, lw.rewrites);
    }
    return prevPassages;
  };
  const getCurrPassages = () => {
    if (currPassages === undefined) {
      const lw = current.loggedWords;
      currPassages = current.reading.decidedPassages(lw.decided, lw.rewrites);
    }
    return currPassages;
  };

  const moves: Record<string, ServedAnchor | null> = {};
  for (const thread of buildThreads(events, previous.within).values()) {
    const anchor = thread.anchor;
    if (thread.resolved !== null || anchor === null) continue;
    const element = Predicate.isString(anchor.element) ? anchor.element : null;
    if (
      element !== null &&
      element.length > 0 &&
      !previous.document.ids.has(element)
    ) {
      continue;
    }
    const surviving =
      element !== null &&
      element.length > 0 &&
      getCurrPassages().enclosing.has(element);
    const quoted =
      Predicate.isString(anchor.quote) &&
      anchor.quote.length > 0 &&
      !anchor.source &&
      !anchor.datum &&
      !anchor.detached;

    let missing: boolean;
    if (
      surviving &&
      element !== null &&
      Predicate.isString(anchor.part) &&
      anchor.part.length > 0
    ) {
      const prevParts = visualParts(
        previous.document.byId.get(element) ?? {},
        previous.registry,
      );
      const currParts = visualParts(
        current.document.byId.get(element) ?? {},
        current.registry,
      );
      missing = prevParts.has(anchor.part) && !currParts.has(anchor.part);
    } else if (quoted && (surviving || element === null || element.length === 0)) {
      missing =
        copies(getPrevPassages(), anchor.quote!, element).length > 0 &&
        copies(getCurrPassages(), anchor.quote!, element).length === 0;
    } else {
      missing = element !== null && element.length > 0 && !surviving;
    }
    if (missing) {
      moves[thread.id] = surviving && element !== null ? { element } : null;
    }
  }
  return moves;
});

// ============================================================================
// Top-level static source check
// ============================================================================

const readSourceBytes = Effect.fnUntraced(function* (pageDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const indexPath = pathService.join(pageDir, "index.html");
  const bytes = yield* fs
    .readFile(indexPath)
    .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
  if (bytes === undefined) {
    return {
      html: null as string | null,
      error: makeCheckFinding("no-source", "", { path: indexPath }),
    };
  }
  const decoded = Result.try({
    try: () => utf8FatalDecoder.decode(bytes),
    catch: (err) => (err instanceof Error ? err.message : String(err)),
  });
  if (Result.isFailure(decoded)) {
    return {
      html: null as string | null,
      error: makeCheckFinding("not-utf8", "", {
        path: indexPath,
        error: decoded.failure,
      }),
    };
  }
  return { html: decoded.success as string | null, error: null };
});

const hasUnknownWidgetTag = (
  document: SourceDocument,
  registry: RegistryObject,
): boolean => {
  for (const rec of document.lfElements) {
    if (!Object.hasOwn(registry, rec.tag)) return true;
  }
  for (const sample of document.samples) {
    if (hasUnknownWidgetTag(sample.document, registry)) return true;
  }
  return false;
};

/**
 * Validate `pageDir`'s saved `index.html`, layer, samples, and local resources,
 * and derive automatic anchor moves.
 */
export const checkSource = Effect.fn("sourceChecks.checkSource")(function* (
  pageDir: string,
  events: ReadonlyArray<EventRecord>,
): Effect.fn.Return<
  SourceCheck,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const { html, error: sourceError } = yield* readSourceBytes(pageDir);
  if (sourceError !== null || html === null) {
    return {
      reading: EMPTY_READING,
      registry: null,
      errors: [sourceError!],
      moves: {},
      artifact: null,
      revision: FIRST_REVISION,
      notes: [],
      declarations: null,
    };
  }

  const allFindings: Array<CheckFinding> = [];
  const candidateResult = yield* readPageCandidate(pageDir).pipe(
    Effect.match({
      onSuccess: (page) => ({ ok: true as const, page }),
      onFailure: (err) => ({ ok: false as const, err }),
    }),
  );

  let pageCandidate: Awaited<
    ReturnType<typeof readPageCandidate> extends Effect.Effect<infer A, unknown, unknown>
      ? A
      : never
  > = null;
  let registry: RegistryObject | null = null;

  if (candidateResult.ok) {
    pageCandidate = candidateResult.page;
    if (pageCandidate === null) {
      allFindings.push(makeCheckFinding("no-layer", "", { page: pageDir }));
    } else {
      registry = pageCandidate.registry;
    }
  } else if (candidateResult.err._tag === "RefusedError") {
    const rawFindings = (candidateResult.err.findings ?? []).map((f) =>
      toCheckFinding(f as { readonly code: string }),
    );
    const incompatible = rawFindings.some(
      (f) => f.code === "foreign-layer" || f.code === "newer-layer",
    );
    if (incompatible) {
      return {
        reading: createSourceReading(parseSourceDocument(html), {}),
        registry: null,
        errors: rawFindings,
        moves: {},
        artifact: null,
        revision: FIRST_REVISION,
        notes: [],
        declarations: null,
      };
    }
    if (rawFindings.length > 0) {
      allFindings.push(...rawFindings);
    } else {
      allFindings.push(
        toCheckFinding({
          code: "layer-unavailable",
          severity: "error",
          text: candidateResult.err.reason,
        }),
      );
    }
  } else {
    return yield* candidateResult.err;
  }

  const document = parseSourceDocument(html);
  const reading = createSourceReading(document, registry ?? {});
  const contracts = yield* readContracts(pageDir);
  const selectableProviders =
    registry !== null && hasUnknownWidgetTag(document, registry)
      ? yield* loadSelectableWidgetPackages()
      : undefined;

  allFindings.push(
    ...authoredDocumentChecks(
      document,
      events,
      registry,
      threadIdsOf(events),
      selectableProviders,
    ),
  );
  allFindings.push(
    ...(yield* sampleErrors({
      pageDir,
      parent: document,
      events,
      holder: document,
      registry,
      contracts,
      selectableProviders,
    })),
  );

  let artifact: RevisionArtifact | null = null;
  if (registry !== null && pageCandidate !== null) {
    const [layerFiles, publicModules] = yield* Effect.all(
      [composeLayerFiles(pageCandidate.packages), readPublicModules()],
      { concurrency: "unbounded" },
    );
    const captureResult = yield* captureCandidateArtifact(
      pageDir,
      document,
      registry,
      layerFiles,
      publicModules,
    ).pipe(
      Effect.match({
        onSuccess: (captured) => ({ ok: true as const, captured }),
        onFailure: (err) => ({ ok: false as const, err }),
      }),
    );
    if (captureResult.ok) {
      artifact = captureResult.captured;
    } else if (captureResult.err._tag === "RefusedError") {
      const rawFindings = (captureResult.err.findings ?? []).map((f) =>
        toCheckFinding(f as { readonly code: string }),
      );
      if (rawFindings.length > 0) {
        allFindings.push(...rawFindings);
      } else {
        allFindings.push(
          toCheckFinding({
            code: "dependency-unreadable",
            severity: "error",
            text: captureResult.err.reason,
          }),
        );
      }
    } else {
      return yield* captureResult.err;
    }
  }

  for (const f of documentDrops(document)) allFindings.push(toCheckFinding(f));
  for (const f of yield* pageFileDrops(pageDir)) {
    allFindings.push(toCheckFinding(f));
  }

  const notes = allFindings.filter((f) => !f.refuses);
  const errors = allFindings.filter((f) => f.refuses);
  const rev = yield* transition(pageDir, events, artifact);
  const moves = yield* revisionMoves(pageDir, events, reading, rev);

  return {
    reading,
    registry,
    errors,
    moves,
    artifact,
    revision: rev,
    notes,
    declarations: pageCandidate?.declarations ?? null,
  };
});

/** Say what the page's log holds a bare id as, and which writer takes it now. */
export const loggedId = (
  pageDir: string,
  work: WorkState,
  value: string,
): string | null => {
  const event = work.durable.events.find((e) => e.id === value);
  if (event === undefined) return null;
  const kind = event.kind;
  const article = /^[aeiou]/.test(kind) ? "an" : "a";
  const held = `${value} is ${article} ${kind} in this page's log`;
  let owed = work.answerByInput.get(value) ?? null;
  if (owed === null && kindsDeclaring("message").has(kind) && !event.no_reply) {
    const name = work.durable.thread.threadByName.get(value);
    if (name !== undefined) {
      owed = work.replyOwed(name);
      if (owed === null) {
        const thread: FoldedThread | undefined = work.durable.threads.get(name);
        const resolution = thread?.answered_by ?? null;
        if (
          resolution !== null &&
          resolution.kind === "resolve" &&
          resolution.author === "agent"
        ) {
          return `${held}; the agent resolved the thread at ${resolution.ts}, so no reply is owed`;
        }
        return `${held}, and nothing is owed for it \u2014 \`leaf thread reply <page> ${value}\` replies to it`;
      }
      return `${held}, and its thread is owed a reply \u2014 ${answerCommand(owed, pageDir)} answers it`;
    }
  }
  if (owed === null) return `${held}, and nothing is owed for it`;
  return `${held} \u2014 ${answerCommand(owed, pageDir)} answers it`;
};
