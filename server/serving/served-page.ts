/**
 * Transport-neutral browser state projection (`ServedReading`, `ServedBrowser`,
 * `ServedView`, `ServedProjection`, `ServedThread`, `ServedHistoryRow`) built
 * directly from pure `server/records/` folds.
 *
 * Pure TypeScript functions with zero I/O or global caches. HTTP/SSE page
 * servers mount directly on `buildServedReading` and `browserDocument` without
 * duplicating any domain fold.
 */
import type {
  EventMap,
  ServedActionWords,
  ServedBrowser,
  ServedEvent,
  ServedMessage,
  ServedProjection,
  ServedReading,
  ServedRevision,
  ServedThread,
  ServedVerb,
  ServedView,
  ServedViewDocument,
} from "../../browser/types/contract";
import type { PagePresence } from "../agents/presence";
import {
  type WorkState,
  goneElement,
  progressEnds,
  startHolds,
  viewThreadLeading,
  workLists,
} from "../records/activity";
import { type EventRecord, type FoldedMessage, agentName } from "../records/events";
import { actionSummary, history } from "../records/facts";
import {
  type PageReading,
  type StateProjection,
  foldedValue,
  pageReading,
} from "../records/projection";
import type { DocumentReading } from "../records/questions";
import { answered } from "../records/standing";
import {
  type WorkReading,
  seenRevision,
  unreadContent,
} from "../records/tasks-workflows";
import {
  type FoldedThread,
  UndoReading,
  activeSummaries,
  contentVersion,
  contents,
  eventCoordinate,
  restatedUnder,
  threadOutlet,
  updatesToAnswer,
} from "../records/threads";
import type { StoredData } from "../source/data";
import type { GrantedFileEntry } from "../source/file-bindings";
import type { SourceReading } from "../source/reading";
import { kindsDeclaring, verbWriters } from "../source/registry";
import { revisionLabels, versionDescriptors } from "../source/revisions";

export interface BrowserReading {
  readonly threads: ReadonlyMap<string, FoldedThread>;
  readonly thread: WorkReading["thread"];
  readonly documents: ReadonlyMap<number, DocumentReading>;
}

/**
 * The event as the browser receives it: the logged record less its `facts`,
 * which only the server reads.
 */
export const servedEvent = <T extends Readonly<Record<string, unknown>>>(
  event: T,
): ServedEvent => {
  const { facts: _facts, ...rest } = event;
  return rest as unknown as ServedEvent;
};

const namedEvent = (
  event: Readonly<Record<string, unknown>>,
): Record<string, unknown> => {
  const name = agentName(event);
  const served = servedEvent(event) as Record<string, unknown>;
  return name !== null ? { ...served, agent: name } : served;
};

/**
 * The events of `events` a browser tab reads: widget writers, `undo`, and
 * user-authored attempts.
 */
export const tabEvents = (
  events: ReadonlyArray<EventRecord>,
): ReadonlyArray<ServedEvent> => {
  const counted = new Set([...Object.keys(verbWriters()), "undo"]);
  const out: Array<ServedEvent> = [];
  for (const event of events) {
    if (
      counted.has(event.kind) ||
      (event.attempt !== undefined && event.author !== "agent")
    ) {
      out.push(servedEvent(event));
    }
  }
  return out;
};

/**
 * Serialize one declared `StateProjection` into `ServedProjection`.
 */
const browserProjection = (
  projection: StateProjection,
  options: {
    readonly scope: "page" | "thread";
    readonly within: ReadonlyMap<string, ReadonlyArray<string>>;
    readonly floors: ReadonlyMap<string, number>;
  },
): ServedProjection => {
  const inside = contents(options.within);
  const entries: Array<ServedProjection["entries"][number]> = [];
  for (const { event, spec } of projection.classified.values()) {
    const standing = projection.inForce.get(event.id) ?? event;
    entries.push({
      event: servedEvent({
        ...event,
        detail: standing.detail,
      }) as EventMap["action"] | EventMap["report"],
      coordinate: eventCoordinate(event),
      spec: spec as ServedVerb,
      value: spec.record !== undefined ? foldedValue(standing, spec) : null,
      scope: options.scope,
      restated:
        event.kind === "action"
          ? restatedUnder(event, options.floors, inside)
          : [],
      rank: projection.ranks.get(event.id) ?? null,
      in_force: projection.inForce.has(event.id),
    });
  }
  return {
    entries,
    actions: [...projection.actions.values()].map((e) => e.event.id),
    desired: [...projection.desired.values()].map((e) => e.event.id),
  };
};

/**
 * A revision's document as a view serves it (`GET /api/view` and `browser.views`).
 */
export const browserDocument = (page: PageReading): ServedViewDocument => ({
  revision: page.revision,
  projection: browserProjection(page.projection, {
    scope: "page",
    within: page.within,
    floors: page.floors,
  }),
});

/**
 * The user's undoable events this document can withdraw, newest first.
 */
const browserUndoCandidates = (
  events: ReadonlyArray<EventRecord>,
  document: DocumentReading,
  threadProjection: StateProjection,
  undoReading: UndoReading,
): ServedView["undo"] => {
  const candidates: Array<{
    readonly event: ServedEvent;
    readonly coordinate?: ReadonlyArray<string>;
    readonly newest?: true;
    readonly action?: ServedActionWords;
  }> = [];
  const withdrawn = undoReading.withdrawn;
  const bookkeeping = kindsDeclaring("bookkeeping");
  const messageKinds = kindsDeclaring("message");

  let newest: string | null = null;
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]!;
    if (
      event.author === "user" &&
      event.kind !== "undo" &&
      !bookkeeping.has(event.kind) &&
      !withdrawn.has(event.id)
    ) {
      newest = event.id;
      break;
    }
  }

  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]!;
    if (
      event.author !== "user" ||
      event.kind === "undo" ||
      withdrawn.has(event.id)
    ) {
      continue;
    }
    if (undoReading.error({ undoes: event.id }) !== null) continue;
    if (
      messageKinds.has(event.kind) &&
      event.emoji === undefined &&
      event.id !== newest
    ) {
      continue;
    }

    let coordinate: ReadonlyArray<string> | undefined;
    if (event.kind === "action") {
      if (document.projection.classified.has(event.id)) {
        if (!document.projection.inForce.has(event.id)) continue;
      } else if (!threadProjection.classified.has(event.id)) {
        continue;
      }
      coordinate = eventCoordinate(event);
    }

    const isHeadNewest = candidates.length === 0 && event.id === newest;
    candidates.push({
      event: servedEvent(event),
      ...(coordinate !== undefined ? { coordinate } : {}),
      ...(isHeadNewest ? { newest: true as const } : {}),
      ...(isHeadNewest && event.kind === "action"
        ? { action: actionSummary(event as unknown as EventMap["action"]) }
        : {}),
    });
  }
  return candidates;
};

/**
 * Serialize thread history shared across views of a log snapshot.
 */
const browserThreads = (
  work: WorkReading,
  runs: (message: FoldedMessage) => boolean,
): ReadonlyArray<Omit<ServedThread, "leading">> => {
  const { events, threads, thread: reading } = work;
  const fragments = reading.structure.fragments;
  const unread = unreadContent(events, threads, reading);
  const summariesFor = activeSummaries(events, threads);
  const rendered: Array<Omit<ServedThread, "leading">> = [];

  for (const [threadId, thread] of threads) {
    const owed = updatesToAnswer(thread);
    const ends = progressEnds(thread, owed[0]?.seq ?? null, runs);
    const msgs = thread.msgs.map((message) => {
      const { moved: _moved, ...rest } = namedEvent(message);
      return {
        ...rest,
        ...(fragments.has(message.id) ? { html: true as const } : {}),
        content_version: contentVersion(message),
        ...(ends.has(message.id) ? { completed_by: ends.get(message.id) } : {}),
      } as ServedMessage;
    });
    rendered.push({
      id: thread.id,
      title: thread.title,
      anchor: thread.anchor as ServedThread["anchor"],
      msgs: msgs as unknown as ServedThread["msgs"],
      resolved:
        thread.resolved !== null
          ? (namedEvent(thread.resolved) as ServedThread["resolved"])
          : null,
      gone_element: goneElement(thread, work.within),
      outlet: threadOutlet(thread),
      summaries: (summariesFor.get(threadId) ?? []).map((s) => ({ ...s })),
      unread: Object.fromEntries(unread.get(threadId) ?? []),
    });
  }
  return rendered;
};

/**
 * Build the `browser` section of `ServedReading` for the requested view
 * revisions (`viewRevisions`).
 */
export const buildBrowserState = (
  readings: ReadonlyMap<number, SourceReading>,
  events: ReadonlyArray<EventRecord>,
  activeRevision: number,
  viewRevisions: ReadonlySet<number>,
  work: WorkState,
  options: { readonly includeHistory?: boolean | undefined } = {},
): { readonly browser: ServedBrowser; readonly reading: BrowserReading } => {
  const throughSeq = events.length > 0 ? events[events.length - 1]!.seq : 0;
  const durable = work.durable;
  const activePage = durable.page;
  if (activePage === null) {
    throw new Error("buildBrowserState requires an active page reading");
  }
  const undoReading = new UndoReading(events, durable.structure.withdrawn);
  const workflows = work.workflows;

  const activeStarts = new Set<number>();
  for (const item of work.activity.own_tasks) {
    if (item.state === "running" && item.start !== null) {
      activeStarts.add(item.start.seq);
    }
  }
  for (const item of work.activity.workflows) {
    if (item.state === "running") {
      for (const start of item.started_by) {
        if (typeof start.seq === "number") activeStarts.add(start.seq);
      }
    }
  }

  const progressHolds = (message: FoldedMessage): boolean => {
    if (message.start !== undefined) return activeStarts.has(message.seq);
    return (
      (message.session ?? null) === (work.presence.claim_session ?? null) &&
      startHolds(message, work.presence)
    );
  };

  const renderedThreads = browserThreads(durable, progressHolds);
  const tasks = work.tasks.map((record) => ({
    ...record,
    answered: answered(record),
  }));

  const views: Record<string, ServedView> = {};
  const documents = new Map<number, DocumentReading>();
  const sortedRevisions = [...viewRevisions].sort((a, b) => a - b);

  for (const revision of sortedRevisions) {
    const page =
      revision === activeRevision
        ? activePage
        : pageReading(readings.get(revision)!, events, revision);
    const viewed = durable.viewing(page);
    const docReading = viewed.document;
    if (docReading === null) {
      throw new Error(`Missing document reading for revision r${revision}`);
    }
    const questions = viewed.questions.all.map((record) => ({
      ...record,
      answered: answered(record),
    }));
    const records = [...questions, ...tasks];
    const leadingByThread = viewThreadLeading(
      records,
      renderedThreads,
      durable.threads,
      workflows,
    );
    documents.set(revision, docReading);
    views[String(revision)] = {
      basis: { revision, through_seq: throughSeq },
      document: browserDocument(page),
      thread: {
        projection: browserProjection(viewed.thread.projection, {
          scope: "thread",
          within: new Map(),
          floors: new Map(),
        }),
        threads: renderedThreads.map((t) => ({
          ...t,
          leading: leadingByThread.get(t.id) ?? null,
        })),
      },
      questions: questions as unknown as ServedView["questions"],
      tasks: tasks as unknown as ServedView["tasks"],
      undo: browserUndoCandidates(
        events,
        docReading,
        viewed.thread.projection,
        undoReading,
      ),
      work_lists: workLists(
        workflows,
        records,
        durable.threads,
        docReading.within,
      ) as unknown as ServedView["work_lists"],
    };
  }

  const threadMemberships: Record<string, ReadonlyArray<string>> = {};
  for (const [identity, ids] of durable.memberships) {
    if (ids.length > 0) threadMemberships[identity] = ids;
  }

  const versionNotes: Record<string, string> = {};
  for (const event of events) {
    if (event.kind === "version") {
      versionNotes[String(event.version)] = event.text;
    }
  }

  return {
    browser: {
      basis: { through_seq: throughSeq },
      history:
        options.includeHistory === true
          ? history(
              events,
              durable.threads,
              durable.thread.threadByName,
              durable.thread.threadByWidget,
            )
          : [],
      views,
      thread_memberships: threadMemberships,
      version_notes: versionNotes,
    },
    reading: {
      threads: durable.threads,
      thread: durable.thread,
      documents,
    },
  };
};

export interface BuildServedReadingInput {
  readonly now: string;
  readonly taken: number;
  readonly active: ServedRevision | null;
  readonly events: ReadonlyArray<EventRecord>;
  readonly revisions: ReadonlySet<number>;
  readonly revisionReading: (revision: number) => SourceReading;
  readonly revisionDescriptor: (revision: number) => ServedRevision;
  readonly work: WorkState;
  readonly data: StoredData;
  readonly files: Readonly<Record<string, GrantedFileEntry>>;
  readonly presence: PagePresence;
  readonly preview?: ServedReading["preview"] | undefined;
  readonly publication?: ServedReading["publication"] | undefined;
  readonly sourceError?: string | null | undefined;
  readonly viewRevision?: number | null | undefined;
  readonly includeHistory?: boolean | undefined;
}

/**
 * Assemble one complete `ServedReading` payload for `/api/state`.
 */
export const buildServedReading = (
  input: BuildServedReadingInput,
): {
  readonly state: ServedReading;
  readonly reading: BrowserReading | null;
  readonly data: StoredData;
} => {
  const { active, events, work } = input;
  let browser: ServedBrowser | null = null;
  let reading: BrowserReading | null = null;

  if (active !== null) {
    const viewRev = input.viewRevision ?? active.revision;
    const wanted = new Set<number>([active.revision, viewRev]);
    const readings = new Map<number, SourceReading>();
    for (const rev of [...wanted].sort((a, b) => a - b)) {
      readings.set(rev, input.revisionReading(rev));
    }
    const projected = buildBrowserState(
      readings,
      events,
      active.revision,
      wanted,
      work,
      { includeHistory: input.includeHistory },
    );
    browser = projected.browser;
    reading = projected.reading;
  }

  const allRevisions = new Set<number>(input.revisions);
  for (const event of events) {
    if (typeof event.revision === "number") allRevisions.add(event.revision);
  }
  const labelsByRev = revisionLabels(
    events,
    [...allRevisions].sort((a, b) => a - b),
  );
  const revisionLabelMap: Record<string, string> = {};
  for (const [rev, label] of Object.entries(labelsByRev)) {
    revisionLabelMap[rev] = label;
  }

  const seenRev =
    input.publication === undefined ? seenRevision(events) : null;
  const lastVisitRev =
    input.publication === undefined && active !== null
      ? seenRevision(events, active.revision)
      : null;

  const servedFiles: Record<string, { readonly label: string }> = {};
  for (const [name, entry] of Object.entries(input.files)) {
    if (entry.label !== undefined) servedFiles[name] = { label: entry.label };
  }

  const {
    workflows: _workflows,
    own_tasks: _ownTasks,
    records: _records,
    answers: _answers,
    ...activityBase
  } = work.activity;

  const state: ServedReading = {
    now: input.now,
    taken: input.taken,
    active,
    versions: versionDescriptors(events),
    revision_labels: revisionLabelMap,
    seen: seenRev !== null ? input.revisionDescriptor(seenRev) : null,
    last_visit:
      lastVisitRev !== null ? input.revisionDescriptor(lastVisitRev) : null,
    source_error: input.sourceError ?? null,
    data: input.data as ServedReading["data"],
    files: servedFiles,
    ...input.presence,
    activity: {
      ...activityBase,
      answers: work.answers.map((item) => item.task),
    } as ServedReading["activity"],
    workflows: work.workflows as unknown as ServedReading["workflows"],
    browser,
    events: tabEvents(events),
    ...(input.preview !== undefined ? { preview: input.preview } : {}),
    ...(input.publication !== undefined
      ? { publication: input.publication, agent: input.publication.agent }
      : {}),
  };

  return { state, reading, data: input.data };
};
