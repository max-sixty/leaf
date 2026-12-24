/**
 * Shared page-reading, message-validation, observation-append, and formatting
 * helpers composed directly on `server/records/*` and `server/source/*`.
 */
import {
  DateTime,
  Effect,
  FileSystem,
  Path,
  type PlatformError,
  Predicate,
  Result,
} from "effect";
import { jsonlLine } from "../platform/command-result";
import { randomHex } from "../platform/fs-ops";
import { RefusedError, type SourceFinding } from "../platform/refusals";
import {
  type PresenceReading,
  type ServedAnswer,
  type WorkState,
  answerCommand,
  workState,
} from "../records/activity";
import {
  type EventRecord,
  loggedIds,
  parseEvents,
  requiresAgentAttention,
} from "../records/events";
import { loggedWords, pageReading } from "../records/projection";
import { messageMarkupFindings, textMediaErrors } from "../records/source-checks";
import type { OwnTaskRecord } from "../records/tasks-workflows";
import { activeSummaries, spokenMessages } from "../records/threads";
import { captureAnchor } from "../source/anchor-capture";
import { type SourceDocument, parseSourceDocument, shownIn } from "../source/html";
import { readPageCandidate } from "../source/layer";
import { collapse, drawnMarkup, pagePassages } from "../source/passages";
import { asks } from "../source/reading";
import { type ComposedRegistry, EMPTY_COMPOSED_REGISTRY } from "../source/registry";
import {
  type LoadedRevision,
  latestRevision,
  loadRevision,
} from "../source/revisions";
import {
  EVENTS_FILE,
  OBSERVATIONS_FILE,
  canonicalPath,
  isAbsentError,
} from "../storage/files";

export const PAGE_SUBJECT = "page";
export const ANSWER_REF_RE = /^([^:]+):([0-9a-f]{8}):(.+)$/;

const textEncoder = new TextEncoder();

export interface PageWorkReading {
  readonly pageDir: string;
  readonly work: WorkState;
  readonly active: LoadedRevision | null;
  readonly registry: ComposedRegistry;
  readonly events: ReadonlyArray<EventRecord>;
}

/** Parse an `answer.ref` string into `{ inputId, ownerPrefix, pageDir }`. */
export const parseAnswerRef = (
  reference: string,
):
  | {
      readonly inputId: string;
      readonly ownerPrefix: string;
      readonly pageDir: string;
    }
  | undefined => {
  const match = ANSWER_REF_RE.exec(reference);
  if (match === null) return undefined;
  try {
    return {
      inputId: match[1]!,
      ownerPrefix: match[2]!,
      pageDir: decodeURIComponent(match[3]!),
    };
  } catch {
    return undefined;
  }
};

/** Mint a unique 8-hex event id not present in `events`. */
export const newEventId = (events: ReadonlyArray<EventRecord>): string => {
  const used = loggedIds(events);
  while (true) {
    const candidate = randomHex(4);
    if (!used.has(candidate)) return candidate;
  }
};

/** Build shared `task` / `task_status` / `reply.task` fields. */
export const taskFields = (
  state: string | undefined,
  text: string | undefined,
  gates: ReadonlyArray<string> | undefined,
): Readonly<Record<string, unknown>> => {
  const fields: Record<string, unknown> = {};
  if (state !== undefined) fields["state"] = state;
  if (text !== undefined) {
    if (state === "on_hold") {
      fields["waiting_on"] = collapse(text);
    } else {
      fields["detail"] = text;
    }
  }
  if (gates !== undefined && gates.length > 0) {
    fields["gates"] = [...gates];
  }
  return fields;
};

/** Read all valid events from `<pageDir>/events.jsonl` (`[]` when absent). */
export const readPageEvents = Effect.fn("pageOps.readPageEvents")(function* (
  pageDir: string,
): Effect.fn.Return<
  ReadonlyArray<EventRecord>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const canonical = yield* canonicalPath(pageDir);
  const bytes = yield* fs
    .readFile(pathService.join(canonical, EVENTS_FILE))
    .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
  return bytes === undefined ? [] : parseEvents(bytes);
});

/** Append one observation record to `<pageDir>/observations.jsonl`, ignoring I/O failure. */
export const appendObservation = (
  pageDir: string,
  record: Readonly<Record<string, unknown>>,
): Effect.Effect<void, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const ts = DateTime.formatIso(yield* DateTime.now);
    const line = `${jsonlLine({ source: "server", ts, ...record })}\n`;
    yield* fs.writeFile(
      pathService.join(pageDir, OBSERVATIONS_FILE),
      textEncoder.encode(line),
      { flag: "a" },
    );
  }).pipe(Effect.ignore);

/** Append the same observation record to every page in `pageDirs`. */
export const notePages = (
  pageDirs: ReadonlyArray<string>,
  record: Readonly<Record<string, unknown>>,
): Effect.Effect<void, never, FileSystem.FileSystem | Path.Path> =>
  Effect.forEach(pageDirs, (dir) => appendObservation(dir, record), {
    discard: true,
  });

/** Record a `watch_ended` observation across `pageDirs`. */
export const recordWatch = (
  pageDirs: ReadonlyArray<string>,
  sessionId: string,
  beganEpochSeconds: number,
  ended: string,
): Effect.Effect<void, never, FileSystem.FileSystem | Path.Path> =>
  notePages(pageDirs, {
    type: "watch_ended",
    session: sessionId,
    began: beganEpochSeconds,
    ended,
  });

/** Record a `follower_started` observation across `pageDirs`. */
export const recordFollower = (
  pageDirs: ReadonlyArray<string>,
  sessionId: string,
): Effect.Effect<void, never, FileSystem.FileSystem | Path.Path> =>
  notePages(pageDirs, {
    type: "follower_started",
    session: sessionId,
  });

/** Load the active revision of `pageDir` if one exists in `events` (or return `preloaded`). */
export const loadActiveRevision = Effect.fn("pageOps.loadActiveRevision")(function* (
  pageDir: string,
  events: ReadonlyArray<EventRecord>,
  preloaded?: LoadedRevision | null,
): Effect.fn.Return<
  LoadedRevision | null,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const rev = latestRevision(events);
  if (rev === null) return null;
  if (preloaded !== undefined && preloaded !== null && preloaded.revision === rev) {
    return preloaded;
  }
  return yield* loadRevision(pageDir, rev).pipe(
    Effect.catchTag("RefusedError", () => Effect.succeed(null)),
  );
});

/**
 * Load the active revision (when present) and build the canonical `WorkState`
 * from `server/records/activity.ts` for `(pageDir, events, present)`.
 */
export const readPageWork = Effect.fn("pageOps.readPageWork")(function* (
  pageDir: string,
  events: ReadonlyArray<EventRecord>,
  present: PresenceReading,
  options?: {
    readonly nowIso?: string | undefined;
    readonly preloaded?: LoadedRevision | null | undefined;
  },
): Effect.fn.Return<
  PageWorkReading,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const canonical = yield* canonicalPath(pageDir);
  const active = yield* loadActiveRevision(canonical, events, options?.preloaded);
  const registry: ComposedRegistry =
    active !== null
      ? active.reading.registry
      : yield* readPageCandidate(canonical).pipe(
          Effect.map((c) => (c !== null ? c.registry : EMPTY_COMPOSED_REGISTRY)),
          Effect.catchTag("RefusedError", () => Effect.succeed(EMPTY_COMPOSED_REGISTRY)),
        );
  const nowIso = options?.nowIso ?? DateTime.formatIso(yield* DateTime.now);
  const work = workState(
    canonical,
    events,
    active !== null ? active.reading : null,
    active !== null ? active.revision : null,
    present,
    nowIso,
  );
  return {
    pageDir: canonical,
    work,
    active,
    registry,
    events,
  };
});

/**
 * Whether `fragment` contains a widget whose composed registry declaration
 * asks the user (and is not shown inside an exhibit).
 */
export const widgetAsks = (
  fragment: SourceDocument | null,
  registry: ComposedRegistry,
): boolean =>
  fragment !== null &&
  fragment.lfElements.some((rec) => asks(rec, registry) && !shownIn(rec, registry));

/**
 * Validate a message body against the page's composed registry and active
 * revision via `messageMarkupFindings` and `textMediaErrors`, returning
 * whether the rendered markup contains an asking widget.
 */
export const checkMessageMarkup = Effect.fn("pageOps.checkMessageMarkup")(function* (
  pageDir: string,
  body: string,
  events: ReadonlyArray<EventRecord>,
  options?: {
    readonly threadId?: string | null | undefined;
    readonly replacing?: string | null | undefined;
    readonly active?: LoadedRevision | null | undefined;
  },
): Effect.fn.Return<
  { readonly hasAskingWidget: boolean },
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const canonical = yield* canonicalPath(pageDir);
  const active = yield* loadActiveRevision(canonical, events, options?.active);
  let registry: ComposedRegistry = EMPTY_COMPOSED_REGISTRY;
  let pageDoc: SourceDocument = parseSourceDocument("");
  if (active !== null) {
    registry = active.reading.registry;
    pageDoc = active.reading.document;
  } else {
    const candidate = yield* readPageCandidate(canonical).pipe(
      Effect.catchTag("RefusedError", () => Effect.succeed(null)),
    );
    if (candidate !== null) {
      registry = candidate.registry;
    }
    const rawHtml = yield* fs
      .readFileString(pathService.join(canonical, "index.html"))
      .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed("")));
    pageDoc = parseSourceDocument(rawHtml);
  }

  const frag = parseSourceDocument(drawnMarkup(body), { fragment: true });
  const mediaErrs = yield* textMediaErrors(body, canonical);
  const markupErrs = yield* messageMarkupFindings({
    pageDir: canonical,
    frag,
    events,
    registry,
    page: pageDoc,
    priorIds: new Set(),
    contracts: new Map(),
    threadId: options?.threadId ?? null,
    replacing: options?.replacing ?? null,
  });

  const allFindings = [...mediaErrs, ...markupErrs];
  const errors = allFindings.filter((f) => f.severity === "error");
  if (errors.length > 0) {
    return yield* new RefusedError({
      reason: errors.map((e) => e.text).join("; "),
      findings: errors.map((e) => ({
        code: e.code,
        severity: e.severity,
        values: e.values,
        text: e.text,
      })),
    });
  }

  return { hasAskingWidget: widgetAsks(frag, registry) };
});

/**
 * Capture an anchor against the active revision's `SourceDocument` and
 * `ComposedRegistry` (with retired/rewritten passages applied).
 */
export const capturePageAnchor = Effect.fn("pageOps.capturePageAnchor")(function* (
  pageDir: string,
  events: ReadonlyArray<EventRecord>,
  target: {
    readonly quote?: string | undefined;
    readonly element?: string | undefined;
    readonly part?: string | undefined;
  },
  preloaded?: LoadedRevision | null,
): Effect.fn.Return<
  {
    readonly anchor: Readonly<Record<string, unknown>>;
    readonly findings: ReadonlyArray<SourceFinding>;
  },
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const canonical = yield* canonicalPath(pageDir);
  const active = yield* loadActiveRevision(canonical, events, preloaded);
  if (active === null) {
    const anchor: Record<string, unknown> = { element: target.element ?? null };
    if (target.quote) anchor["quote"] = collapse(target.quote);
    if (target.part) anchor["part"] = target.part;
    return { anchor, findings: [] };
  }

  const reading = pageReading(active.reading, events, active.revision);
  const { decided, rewrites } = loggedWords(reading.projection);
  const result = captureAnchor(
    active.reading.document,
    active.reading.registry,
    target.quote ?? "",
    target.element ?? null,
    { decided, rewrites, part: target.part ?? null },
  );
  if (Result.isFailure(result)) {
    return yield* new RefusedError({ reason: result.failure.message });
  }
  const findings: Array<SourceFinding> = [];
  if (result.success.note !== null) {
    const note = result.success.note;
    findings.push({
      code: note.code,
      severity: "advice",
      values: note.values,
      text: `quote ${JSON.stringify(target.quote ?? "")} matched ${String(note.values["found"])} times in the active revision`,
    });
  }
  return {
    anchor: { ...result.success.anchor },
    findings,
  };
});

/** Render the active revision's readable page passages text (empty when unactivated). */
export const pagePassagesText = (reading: PageWorkReading): string => {
  if (reading.active === null) return "";
  const page = reading.work.durable.page;
  const words = page !== null ? loggedWords(page.projection) : undefined;
  return pagePassages(reading.active.reading.document, reading.active.reading.registry, {
    decided: words?.decided,
    rewrites: words?.rewrites,
  }).text;
};

/** Resolve `name` to a thread, widget, or element subject on `work`. */
export const pageSubject = (
  work: WorkState,
  name: string,
): { readonly kind: "thread" | "widget" | "element"; readonly id: string } | undefined => {
  if (work.durable.threads.has(name)) {
    return { kind: "thread", id: name };
  }
  const byId = work.durable.document?.document.byId;
  if (byId !== undefined) {
    const rec = byId.get(name);
    if (rec !== undefined) {
      return { kind: rec.tag.startsWith("lf-") ? "widget" : "element", id: name };
    }
    if (work.durable.document?.document.ids.has(name)) {
      return { kind: "element", id: name };
    }
  }
  return undefined;
};

/** Compute a suggested summary range when a thread has >= 8 unsummarized spoken messages. */
export const summaryHintForThread = (
  work: WorkState,
  threadId: string,
): { readonly from: string; readonly through: string } | undefined => {
  const thread = work.durable.threads.get(threadId);
  if (thread === undefined) return undefined;
  const spoken = spokenMessages(thread);
  const covered = new Set<string>();
  const summaries =
    activeSummaries(work.durable.events, work.durable.threads).get(threadId) ?? [];
  for (const s of summaries) {
    for (const id of s.covers) covered.add(id);
  }
  const uncovered = spoken.filter((m) => !covered.has(m.id));
  if (uncovered.length < 8) return undefined;
  const keepTail = 4;
  return {
    from: uncovered[0]!.id,
    through: uncovered[uncovered.length - keepTail - 1]!.id,
  };
};

/** User attention-worthy events in `events` past `toldSeq`. */
export const changesSince = (
  events: ReadonlyArray<EventRecord>,
  toldSeq: number,
): ReadonlyArray<EventRecord> =>
  events.filter(
    (e) => e.seq > toldSeq && e.author === "user" && requiresAgentAttention(e),
  );

/** Map of message id -> latest edited text across `events`. */
export const editedTexts = (
  events: ReadonlyArray<EventRecord>,
): ReadonlyMap<string, string> => {
  const out = new Map<string, string>();
  for (const ev of events) {
    if (ev.kind === "edit" && Predicate.isString(ev["message"]) && Predicate.isString(ev["text"])) {
      out.set(ev["message"], ev["text"]);
    } else if (Predicate.isString(ev["text"])) {
      out.set(ev.id, ev["text"]);
    }
  }
  return out;
};

/** Format unanswered user items for wake / turn-end messages. */
export const formatUnanswered = (
  items: ReadonlyArray<ServedAnswer>,
  pageDir: string,
  mayReceive = true,
): string => {
  const parts = items.map((item) => {
    const cmd = answerCommand(item.answer, pageDir, mayReceive);
    return `${item.input} (${cmd})`;
  });
  return `Unanswered on ${pageDir}: ${parts.join(", ")}.`;
};

/** Format due own-task choices for wake messages. */
export const formatOwnTaskChoices = (
  tasks: ReadonlyArray<OwnTaskRecord>,
  pageDir: string,
): string =>
  tasks
    .map(
      (t) =>
        `\`${t.id}\` (${t.prompt.text ?? t.id}) — \`leaf task status ${pageDir} ${t.id} done\``,
    )
    .join("; ");

/** Format running items for wake messages. */
export const formatRunningList = (
  items: ReadonlyArray<Readonly<{ readonly item: string; readonly label: string }>>,
): string => items.map((r) => `${r.item} (${r.label})`).join(", ");

/** Extract currently running items from `WorkState` (answers + own tasks in state `"running"`). */
export const runningWorkItems = (
  work: WorkState,
): ReadonlyArray<{ readonly item: string; readonly label: string; readonly text: string }> => {
  const out: Array<{ readonly item: string; readonly label: string; readonly text: string }> = [];
  const seen = new Set<string>();
  const startByItem = work.durable.log.starts;

  for (const item of work.answers) {
    if (item.state !== "running" || seen.has(item.input)) continue;
    seen.add(item.input);
    const start = startByItem.get(item.input);
    out.push({
      item: item.input,
      label: item.subject.id ?? item.input,
      text: start !== undefined && Predicate.isString(start["text"]) ? start["text"] : "",
    });
  }
  for (const task of work.durable.log.openOwnTasks) {
    const stood = work.activity.own_tasks.find((t) => t.id === task.id) ?? task;
    if (stood.state !== "running" || seen.has(task.id)) continue;
    seen.add(task.id);
    const start = startByItem.get(task.id);
    out.push({
      item: task.id,
      label: task.prompt.text ?? task.id,
      text: start !== undefined && Predicate.isString(start["text"]) ? start["text"] : "",
    });
  }
  return out;
};
