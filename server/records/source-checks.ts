/**
 * Static source checks, message/sample document gates, and revision anchor
 * transitions.
 *
 * Pure per-call Effect functions with zero process-global caches.
 */
import {
  Effect,
  FileSystem,
  Path,
  type PlatformError,
  Predicate,
  Result,
} from "effect";
import { RefusedError, localNowIso, toStructuredFinding } from "../platform/refusals";
import { isRfc3339 } from "../platform/rfc3339";
import { NO_BODY, shellJoin } from "../platform/util";
import { type AnchorCaptureError, captureAnchor } from "../source/anchor-capture";
import { declaredDataBindings, suppliedSources } from "../source/data";
import {
  type SourceDocument,
  parseSourceDocument,
  readIndexHtml,
} from "../source/html";
import { optionalPackages, packageAdvice, readPageCandidate } from "../source/layer";
import { readPublicModules } from "../source/layer-sheets";
import { parseMarkdownTokens } from "../source/passages";
import { passageNow } from "../source/passage-moves";
import { type SourceReading, createSourceReading } from "../source/reading";
import {
  type ComposedRegistry,
  EMPTY_COMPOSED_REGISTRY,
  declarationFindings,
  kernelEventKinds,
  kindsDeclaring,
  registryFinding,
  visualParts,
} from "../source/registry";
import {
  RevisionCache,
  type RevisionArtifact,
  captureCandidateArtifact,
  latestRevision,
  loadRevision,
  pageDocument,
  readRevisionManifestDigest,
  sheetDrops,
  unansweredMedia,
  uncapturedErrors,
} from "../source/revisions";
import { MEDIA_DIR } from "../source/urls";
import {
  AdmissionReadings,
  admitEvent,
  commandError,
  type PageView,
  createMemoryPageView,
} from "./admission";
import { type WorkState, answerCommand } from "./activity";
import {
  type CheckFinding,
  type CheckFindingCode,
  type CheckFindingValues,
  conflictToCheckFinding,
  findingToJson,
  makeCheckFinding,
  withCheckSamples,
} from "./findings";
import {
  type EventRecord,
  type ServedAnchor,
  loggedIds,
  toEventRecord,
} from "./events";
import { loggedWords, pageReading } from "./projection";
import { ownTaskIds } from "./tasks";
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
  markupFindings,
  messageScriptBodies,
  pageBoundaryErrors,
  questionErrors,
  referenceErrors,
  splitPreformatted,
  suggestionErrors,
} from "./markup-checks";

export interface Transition {
  /** 0 where no revision is live yet. */
  readonly active: number;
  readonly candidate: number;
  /** True when the candidate's artifact digest matches the active revision's. */
  readonly unchanged: boolean;
}

const EMPTY_READING: SourceReading = createSourceReading(
  parseSourceDocument(""),
  EMPTY_COMPOSED_REGISTRY,
);
const FIRST_REVISION: Transition = {
  active: 0,
  candidate: 1,
  unchanged: false,
};

export interface SourceCheck {
  readonly reading: SourceReading;
  readonly registry: ComposedRegistry | null;
  readonly errors: ReadonlyArray<CheckFinding>;
  /** What the check says that doesn't keep the source from going live. */
  readonly notes: ReadonlyArray<CheckFinding>;
  /** The names of the data sources the page has (`suppliedSources`). */
  readonly supplied: ReadonlySet<string>;
  readonly artifact: RevisionArtifact | null;
  readonly revision: Transition;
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
  registry: ComposedRegistry | null,
  threadIds: ReadonlySet<string>,
): Array<CheckFinding> => {
  const errors: Array<CheckFinding> = [
    ...pageBoundaryErrors(document),
    ...authoredAllocationErrors(document),
  ];
  if (registry === null) return errors;
  errors.push(...questionErrors(document, registry));
  errors.push(
    ...referenceErrors(document.lfElements, registry, document.ids, document.byId, {
      threadIds,
      taskIds: ownTaskIds(events),
    }),
  );
  errors.push(...invokerErrors(document, document.ids));
  errors.push(...suggestionErrors(document.lfElements));
  errors.push(...inertAllocationAdvice(document, registry));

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
  registry: ComposedRegistry | null,
  threadIds: ReadonlySet<string>,
): Array<CheckFinding> =>
  markupFindings(document, registry, () =>
    pageErrors(events, document, registry, threadIds),
  );

/** Each picture, and each link to `/media/`, in a message's Markdown that the page won't
 *  answer. */
export const textMediaErrors = Effect.fn("sourceChecks.textMediaErrors")(function* (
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
      if (
        Predicate.isString(url) &&
        (child.type === "image" || url.startsWith(prefix))
      ) {
        refs.add(url);
      }
    }
  }
  if (refs.size === 0) return [];
  return yield* unansweredMedia(refs, pageDir);
});

/** The text an agent wrote, refused where it is empty or names media the page lacks. */
export const checkedText = Effect.fn("sourceChecks.checkedText")(function* (
  pageDir: string,
  text: string | undefined,
  options: { readonly allowEmpty?: boolean; readonly html?: boolean } = {},
): Effect.fn.Return<
  string,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const allowEmpty = options.allowEmpty === true;
  if (text === undefined || (!allowEmpty && text.length === 0)) {
    const hint = allowEmpty ? "; pass --text '' to fold without summary prose" : "";
    return yield* new RefusedError({ reason: `empty text (${NO_BODY}${hint})` });
  }
  const findings = yield* textMediaErrors(text, pageDir, options.html);
  if (findings.length > 0) {
    return yield* new RefusedError({
      reason: `text names media the page won't show:\n${findings.map((f) => `  - ${f.text}`).join("\n")}`,
      findings: [...findings],
    });
  }
  return text;
});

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
    const pending: Array<readonly [SourceDocument, ReadonlyArray<string | null>]> = [
      [holder, []],
    ];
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
          errors.push(withCheckSamples(f, samples));
        }
      }
    }
    return errors;
  },
);

const fixtureRefused = <K extends CheckFindingCode>(
  code: K,
  values: CheckFindingValues<K>,
  nested?: ReadonlyArray<CheckFinding>,
): RefusedError => {
  const finding = makeCheckFinding(
    code,
    "",
    {
      ...values,
      ...(nested !== undefined
        ? {
            findings: nested.map((f) => findingToJson(f, { text: false })),
          }
        : {}),
    } as CheckFindingValues<K>,
    nested !== undefined ? { nested } : undefined,
  );
  return new RefusedError({ reason: finding.text, findings: [finding] });
};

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
  const element = Predicate.isString(anchor["element"]) ? anchor["element"] : "";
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
    Object.hasOwn(anchor, "item")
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
export const initialSampleEvents = Effect.fn("sourceChecks.initialSampleEvents")(
  function* (params: {
    readonly pageDir: string;
    readonly parent: SourceDocument;
    readonly parentEvents: ReadonlyArray<EventRecord>;
    readonly holder: SourceDocument;
    readonly template: SourceDocument["samples"][number];
    readonly registry: ComposedRegistry;
    readonly supplied: ReadonlySet<string>;
  }): Effect.fn.Return<
    SampleEventsResult,
    RefusedError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const { pageDir, parent, parentEvents, holder, template, registry, supplied } =
      params;
    const attrs = template.attrs;
    if (!Object.hasOwn(attrs, "data-sample-events")) {
      const selected = new Set(
        (attrs["data-sample-threads"] ?? "").split(/\s+/).filter((s) => s.length > 0),
      );
      const copied = sampleEvents(parent, parentEvents, selected).map((ev, index) =>
        toEventRecord(ev, index + 1),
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
        return yield* new RefusedError({
          reason: conflicts.map((f) => f.text).join("; "),
          findings: conflicts,
        });
      }
      return { events: copied, notes: [] };
    }

    const reference = attrs["data-sample-events"] ?? "";
    const scripts = [...holder.inlineScripts, ...holder.externalScripts].filter(
      (script) => script.attrs.id === reference,
    );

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
    const view = createMemoryPageView({ document: child, registry, supplied });
    const events: Array<EventRecord> = [];
    const notes: Array<CheckFinding> = [];
    const kinds = kernelEventKinds();
    const constructedAt = yield* localNowIso;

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
        return yield* fixtureRefused("fixture-event", { reference, event: seq }, [
          cmdErr,
        ]);
      }
      if (!Predicate.isString(event["ts"]) || !isRfc3339(event["ts"])) {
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

      const fragment = loggedFragment(event);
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
          supplied,
          threadId,
          replacing: Predicate.isString(event["message"]) ? event["message"] : null,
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
          refusedErrorToFindings(admitted.failure, "fixture-event"),
        );
      }
      events.push(admitted.success);
    }

    return { events, notes };
  },
);

export const messageMarkupFindings = Effect.fn("sourceChecks.messageMarkupFindings")(
  function* (params: {
    readonly pageDir: string;
    readonly frag: SourceDocument;
    readonly events: ReadonlyArray<EventRecord>;
    readonly registry: ComposedRegistry;
    readonly page: SourceDocument;
    readonly priorIds: ReadonlySet<string>;
    readonly supplied: ReadonlySet<string>;
    readonly threadId: string | null;
    readonly replacing?: string | null | undefined;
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
      supplied,
      threadId,
      replacing,
    } = params;

    const broken = [...splitPreformatted(frag), ...messageScriptBodies(frag, registry)];
    if (broken.length > 0) return broken;

    const extra: Array<CheckFinding> = [];
    extra.push(...fragmentStyleErrors(frag));
    const publicModules = yield* readPublicModules();
    extra.push(...(yield* uncapturedErrors(frag, pageDir, publicModules)));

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
      supplied,
    });
    extra.push(...sampleErrs);
    extra.push(...(yield* uncapturedSampleErrors(pageDir, frag)));
    extra.push(...sheetDrops(frag.deliveredSheets()));

    return yield* addUnknownWidgetHints(markupFindings(frag, registry, () => extra));
  },
);

const sampleErrors = Effect.fn("sourceChecks.sampleErrors")(function* (params: {
  readonly pageDir: string;
  readonly parent: SourceDocument;
  readonly events: ReadonlyArray<EventRecord>;
  readonly holder: SourceDocument;
  readonly registry: ComposedRegistry | null;
  readonly supplied: ReadonlySet<string>;
}): Effect.fn.Return<
  ReadonlyArray<CheckFinding>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const { pageDir, parent, events, holder, registry, supplied } = params;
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
      const samples: ReadonlyArray<string | null> = [...outer, sample.attrs.id ?? null];
      const child = sample.document;
      const selected = new Set(
        (sample.attrs["data-sample-threads"] ?? "")
          .split(/\s+/)
          .filter((s) => s.length > 0),
      );

      let childEvents: ReadonlyArray<EventRecord> = [];
      if (registry !== null) {
        const res = yield* Effect.result(
          initialSampleEvents({
            pageDir,
            parent: document,
            parentEvents: documentEvents,
            holder: declaring,
            template: sample,
            registry,
            supplied,
          }),
        );
        if (Result.isSuccess(res)) {
          childEvents = res.success.events;
          for (const note of res.success.notes) {
            errors.push(withCheckSamples(note, samples));
          }
        } else if (res.failure._tag === "RefusedError") {
          for (const finding of refusedErrorToFindings(res.failure, "fixture-event")) {
            errors.push(withCheckSamples(finding, samples));
          }
        } else {
          return yield* res.failure;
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
    const activeDigest = yield* readRevisionManifestDigest(pageDir, active, events);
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
  FileSystem.FileSystem | Path.Path | RevisionCache
> {
  if (revision.unchanged || revision.active === 0) return {};
  const prevSource =
    previousReading ?? (yield* loadRevision(pageDir, revision.active, events)).reading;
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
  for (const thread of buildThreads(events, previous).values()) {
    const anchor = thread.anchor;
    if (thread.resolved !== null || anchor === null) continue;
    const element = Predicate.isString(anchor.element) ? anchor.element : null;
    if (element !== null && element.length > 0 && !previous.document.ids.has(element)) {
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
      !anchor.item &&
      !anchor.detached;

    if (quoted && (surviving || element === null || element.length === 0)) {
      const place = passageNow(getPrevPassages(), getCurrPassages(), {
        element,
        quote: anchor.quote!,
        prefix: anchor.prefix,
        suffix: anchor.suffix,
      });
      if (place !== undefined) {
        const { quote } = place;
        moves[thread.id] =
          quote === undefined
            ? element
              ? { element }
              : null
            : { ...(quote === anchor.quote ? anchor : {}), ...place, quote };
      }
      continue;
    }
    let missing = element !== null && element.length > 0 && !surviving;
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
    }
    if (missing) {
      moves[thread.id] = surviving && element !== null ? { element } : null;
    }
  }
  return moves;
});

/** The user's comments in `admitted` with where the live revision leaves the words each
 *  quotes, for one made on an earlier revision, as while the page waited for them to
 *  finish typing. */
export const commentMoves = Effect.fn("sourceChecks.commentMoves")(function* (
  pageDir: string,
  view: PageView,
  events: ReadonlyArray<EventRecord>,
  admitted: ReadonlyArray<EventRecord>,
) {
  const live = view.revisions.at(-1) ?? 0;
  const read = (revision: number) =>
    view.reading(revision, view.registry(revision) ?? EMPTY_COMPOSED_REGISTRY);
  return yield* Effect.forEach(admitted, (event) => {
    const made = event.revision ?? live;
    if (event.kind !== "comment" || !event.anchor?.quote || made >= live)
      return Effect.succeed(event);
    const between = { active: made, candidate: live, unchanged: false };
    const log = [...events, event];
    return revisionMoves(pageDir, log, read(live), between, read(made)).pipe(
      Effect.map((moved): EventRecord =>
        Object.hasOwn(moved, event.id)
          ? { ...event, moved: { [event.id]: moved[event.id] ?? null } }
          : event,
      ),
    );
  });
});

// ============================================================================
// Top-level static source check
// ============================================================================

const addUnknownWidgetHints = Effect.fnUntraced(function* (
  findings: ReadonlyArray<CheckFinding>,
): Effect.fn.Return<
  ReadonlyArray<CheckFinding>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  if (!findings.some((f) => f.code === "unknown-widget")) return findings;
  const optional = yield* optionalPackages();
  return findings.map((f) => {
    if (f.code !== "unknown-widget" || f.at === undefined) return f;
    const tag = f.at.slice(1, -1).split(" ", 1)[0]!;
    const packages = optional
      .filter(({ entries }) => entries.includes(tag))
      .map(({ name }) => name);
    const line =
      f.values !== undefined && "line" in f.values
        ? (f.values as { readonly line?: unknown }).line
        : undefined;
    if (packages.length === 0 || typeof line !== "number") {
      return f;
    }
    return makeCheckFinding(
      "unknown-widget",
      f.at,
      { line, packages },
      f.samples !== undefined ? { samples: f.samples } : undefined,
    );
  });
});

const refusedErrorToFindings = (
  err: RefusedError,
  fallbackCode: string,
): ReadonlyArray<CheckFinding> =>
  err.findings !== undefined && err.findings.length > 0
    ? err.findings.map(toStructuredFinding)
    : [
        {
          code: fallbackCode,
          severity: "error",
          refuses: true,
          values: {},
          said: err.reason,
          text: err.reason,
        },
      ];

/**
 * Validate `pageDir`'s saved `index.html`, layer, samples, and local resources.
 */
export const checkSource = Effect.fn("sourceChecks.checkSource")(function* (
  pageDir: string,
  events: ReadonlyArray<EventRecord>,
): Effect.fn.Return<
  SourceCheck,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const read = yield* readIndexHtml(pageDir);
  if (read._tag !== "ok") {
    const error =
      read._tag === "missing"
        ? makeCheckFinding("no-source", "", { path: read.path })
        : makeCheckFinding("not-utf8", "", { path: read.path, error: read.error });
    return {
      reading: EMPTY_READING,
      registry: null,
      errors: [error],
      notes: [],
      supplied: new Set(),
      artifact: null,
      revision: FIRST_REVISION,
    };
  }
  const { html } = read;

  const allFindings: Array<CheckFinding> = [];
  const candidateResult = yield* Effect.result(readPageCandidate(pageDir));

  let pageCandidate: Effect.Success<ReturnType<typeof readPageCandidate>> = null;
  let registry: ComposedRegistry | null = null;

  if (Result.isSuccess(candidateResult)) {
    pageCandidate = candidateResult.success;
    if (pageCandidate === null) {
      allFindings.push(registryFinding("no-layer", { page: pageDir }));
    } else {
      registry = pageCandidate.registry;
    }
  } else if (candidateResult.failure._tag === "RefusedError") {
    const typed = refusedErrorToFindings(candidateResult.failure, "layer-unavailable");
    const incompatible = typed.some(
      (f) => f.code === "older-protocol" || f.code === "newer-protocol",
    );
    if (incompatible) {
      return {
        reading: createSourceReading(
          parseSourceDocument(html),
          EMPTY_COMPOSED_REGISTRY,
        ),
        registry: null,
        errors: typed,
        notes: [],
        supplied: new Set(),
        artifact: null,
        revision: FIRST_REVISION,
      };
    }
    allFindings.push(...typed);
  } else {
    return yield* candidateResult.failure;
  }

  const document = pageDocument(html);
  const reading = createSourceReading(document, registry ?? EMPTY_COMPOSED_REGISTRY);
  const supplied = yield* suppliedSources(pageDir);

  allFindings.push(
    ...authoredDocumentChecks(document, events, registry, threadIdsOf(events)),
  );
  allFindings.push(
    ...(yield* sampleErrors({
      pageDir,
      parent: document,
      events,
      holder: document,
      registry,
      supplied,
    })),
  );

  let artifact: RevisionArtifact | null = null;
  if (pageCandidate !== null) {
    const captureResult = yield* Effect.result(
      captureCandidateArtifact(pageDir, document, pageCandidate),
    );
    if (Result.isSuccess(captureResult)) {
      artifact = captureResult.success;
    } else if (captureResult.failure._tag === "RefusedError") {
      allFindings.push(
        ...refusedErrorToFindings(captureResult.failure, "dependency-unreadable"),
      );
    } else {
      return yield* captureResult.failure;
    }
  }

  const rev = yield* transition(pageDir, events, artifact);
  const pathService = yield* Path.Path;
  if (pageCandidate !== null) {
    const { declarations, packages, registry: composed } = pageCandidate;
    const path = pathService.join(pageDir, "page", "registry.json");
    // A change to the page is refused while it declares a name Leaf doesn't know. A
    // revision that already stands, as on a page opened after Leaf was updated, goes on
    // without it.
    for (const finding of declarationFindings(declarations, composed, path))
      allFindings.push(
        toStructuredFinding(
          rev.unchanged ? { ...finding, severity: "warning" } : finding,
        ),
      );
    allFindings.push(...(yield* packageAdvice(packages, composed)));
  }
  const errors = yield* addUnknownWidgetHints(allFindings.filter((f) => f.refuses));

  return {
    reading,
    registry,
    errors,
    notes: allFindings.filter((f) => !f.refuses),
    supplied,
    artifact,
    revision: rev,
  };
});

/** Say what the page's log holds a bare id as, and which writer takes it now. */
export const loggedId = (
  pageDir: string,
  work: WorkState,
  value: string,
  mayReceive: boolean,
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
        return `${held}, and nothing is owed for it \u2014 \`${shellJoin("leaf", "thread", "reply", pageDir, value)}\` replies to it`;
      }
      return `${held}, and its thread is owed a reply \u2014 ${answerCommand(owed, pageDir, mayReceive)} answers it`;
    }
  }
  if (owed === null) return `${held}, and nothing is owed for it`;
  return `${held} \u2014 ${answerCommand(owed, pageDir, mayReceive)} answers it`;
};
