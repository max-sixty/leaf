/**
 * Transport-neutral browser state projection (`ServedReading`, `ServedBrowser`,
 * `ServedView`, `ServedProjection`, `ServedThread`) built directly from pure
 * `server/records/` folds.
 *
 * Pure TypeScript functions with zero I/O or global caches. HTTP/SSE page
 * servers mount directly on `neededRevisions`, `buildServedReading`, and
 * `servedView` without duplicating any domain fold.
 */
import { outletOf } from "../../browser/runtime/shared/thread-readings";
import type { EventMap } from "../../browser/types/kernel";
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
import { history } from "../records/facts";
import {
  type PageReading,
  type StateProjection,
  foldedValue,
  pageReading,
} from "../records/projection";
import type { DocumentReading } from "../records/questions";
import type {
  ServedEvent,
  ServedMessage,
  ServedQuestion,
  ServedTask,
} from "../records/served-readings";
import { answered } from "../records/work-status";
import { seenRevision, unreadContent } from "../records/read-state";
import type { WorkReading } from "../records/workflows";
import {
  type FoldedThread,
  UndoReading,
  activeSummaries,
  anchorAt,
  contentVersion,
  contents,
  eventCoordinate,
  invalidatedUnder,
  updatesToAnswer,
} from "../records/threads";
import type { StoredData } from "../source/data";
import type { GrantedFileEntry } from "../source/file-bindings";
import { elementMarkup } from "../source/html";
import type { SourceReading } from "../source/reading";
import { kindsDeclaring } from "../source/registry";
import {
  type LoadedRevision,
  revisionDescriptor,
  revisionEvents,
  revisionLabels,
  versionDescriptors,
  versionRevisions,
} from "../source/revisions";
import { revisionDocument } from "../source/page-paths";
import type {
  ServedBrowser,
  ServedProjection,
  ServedReading,
  ServedThread,
  ServedVerb,
  ServedView,
  ServedViewDocument,
  ServedViewResponse,
} from "./served-state";

/**
 * The event as the browser receives it: the logged record less its `facts` and its
 * session's name, which only the server reads (`messageSessions`).
 */
export const servedEvent = <T extends EventRecord>(event: T): T => {
  if (!("facts" in event) && !("session_name" in event)) return event;
  const copy: T & { facts?: unknown; session_name?: string } = { ...event };
  delete copy.facts;
  delete copy.session_name;
  return copy;
};

/**
 * What the session that wrote each agent message in `threads` is called, by the
 * message's id, where more than one session has written there, so a reader can tell
 * them apart. Else empty. A session goes by the last name its harness gave it there.
 */
const messageSessions = (threads: WorkReading["threads"]): Record<string, string> => {
  const said = [...threads.values()]
    .flatMap((thread) => thread.msgs)
    .filter((message) => message.author === "agent" && message.session !== undefined)
    .sort((a, b) => a.seq - b.seq);
  if (new Set(said.map((message) => message.session)).size < 2) return {};
  const names = new Map(
    said.flatMap(({ session, session_name: name }) =>
      name === undefined ? [] : [[session, name] as const],
    ),
  );
  return Object.fromEntries(
    said.flatMap(({ id, session }) => {
      const name = names.get(session);
      return name === undefined ? [] : [[id, name]];
    }),
  );
};

const namedEvent = <T extends EventRecord>(event: T): T & { agent?: string } => {
  const name = agentName(event);
  const served = servedEvent(event);
  return name !== null ? { ...served, agent: name } : served;
};

/**
 * The events of `events` a browser tab reads: widget actions, `undo`, and
 * user-authored attempts.
 */
export const tabEvents = (
  events: ReadonlyArray<EventRecord>,
): ReadonlyArray<ServedEvent> => {
  const out: Array<ServedEvent> = [];
  for (const event of events) {
    if (
      event.kind === "action" ||
      event.kind === "undo" ||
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
    const entryEvent: EventMap["action"] = servedEvent({
      ...event,
      detail: standing.detail,
      // Whether it still answers its question, which a revision that asks again ends.
      meaning: standing.meaning,
    });
    entries.push({
      event: entryEvent,
      coordinate: eventCoordinate(event),
      spec: spec as ServedVerb,
      value: spec.record !== undefined ? foldedValue(standing, spec) : null,
      scope: options.scope,
      invalidated: invalidatedUnder(event, options.floors, inside),
      rank: projection.ranks.get(event.id) ?? null,
      in_force: projection.inForce.has(event.id),
    });
  }
  return { entries };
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

/** The view of `revision` as it stood once event `throughSeq` was appended, or without
 *  one, when a version stamped it, or as it stands now where none has. */
export const servedView = (
  reading: SourceReading,
  events: ReadonlyArray<EventRecord>,
  revision: number,
  throughSeq = events.find(
    (event) => event.kind === "version" && event.revision === revision,
  )?.seq ?? Infinity,
): ServedViewResponse => {
  const standing = events.filter((event) => event.seq <= throughSeq);
  return { document: browserDocument(pageReading(reading, standing, revision)) };
};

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
    if (event.author !== "user" || event.kind === "undo" || withdrawn.has(event.id)) {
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
    });
  }
  return candidates;
};

const toServedMessage = (
  message: FoldedMessage,
  hasHtml: boolean,
  completedBy: string | null | undefined,
  hasCompletedBy: boolean,
): ServedMessage => {
  const named = namedEvent(message);
  if (named.kind === "reply") {
    const { moved: _moved, ...rest } = named;
    return {
      ...rest,
      ...(hasHtml ? { html: true as const } : {}),
      content_version: contentVersion(message),
      ...(hasCompletedBy ? { completed_by: completedBy ?? null } : {}),
    };
  }
  if (named.kind !== "comment") {
    throw new Error(`Unexpected thread message kind: ${named.kind}`);
  }
  return {
    ...named,
    ...(hasHtml ? { html: true as const } : {}),
    content_version: contentVersion(message),
    ...(hasCompletedBy ? { completed_by: completedBy ?? null } : {}),
  };
};

/**
 * The one of `versions` a thread's drawing was made on, where `viewed`, a view's
 * revision, writes the element it was drawn on another way (`facts.markup`) or not at
 * all, so the view doesn't show it.
 */
const drawnOn = (
  { root }: FoldedThread,
  versions: ReadonlyMap<number, ServedThread["drawn_on"]>,
  viewed: ViewedRevision,
): ServedThread["drawn_on"] => {
  const markup = root.facts?.markup;
  if (
    markup === undefined ||
    root.revision === undefined ||
    markup ===
      elementMarkup(
        viewed.reading.document,
        viewed.artifact.resources,
        root.anchor?.element,
      )
  )
    return null;
  return versions.get(root.revision) ?? null;
};

/**
 * Serialize thread history shared across views of a log snapshot.
 */
const browserThreads = (
  work: WorkReading,
  runs: (message: FoldedMessage) => boolean,
): ReadonlyArray<Omit<ServedThread, "leading" | "drawn_on">> => {
  const { events, threads, thread: reading } = work;
  const fragments = reading.structure.fragments;
  const unread = unreadContent(events, threads, reading);
  const summariesFor = activeSummaries(events, threads);
  const rendered: Array<Omit<ServedThread, "leading" | "drawn_on">> = [];

  for (const [threadId, thread] of threads) {
    const owed = updatesToAnswer(thread);
    const ends = progressEnds(thread, owed[0]?.seq ?? null, runs);
    const [firstMsg, ...restMsgs] = thread.msgs.map((message) =>
      toServedMessage(
        message,
        fragments.has(message.id),
        ends.get(message.id),
        ends.has(message.id),
      ),
    );
    if (firstMsg === undefined) continue;
    const resolved = thread.resolved;
    rendered.push({
      id: thread.id,
      title: thread.title,
      anchor: thread.anchor as ServedThread["anchor"],
      msgs: [firstMsg, ...restMsgs] as const,
      resolved:
        resolved !== null && (resolved.kind === "resolve" || resolved.kind === "action")
          ? namedEvent(resolved)
          : null,
      gone_element: goneElement(thread, work.within),
      outlet: outletOf({ anchor: thread.anchor, about: thread.root.about }),
      summaries: (summariesFor.get(threadId) ?? []).map((s) => ({ ...s })),
      unread: Object.fromEntries(unread.get(threadId) ?? []),
    });
  }
  return rendered;
};

/** What `buildBrowserState` reads of a `LoadedRevision`. */
interface ViewedRevision {
  readonly reading: SourceReading;
  readonly artifact: Pick<LoadedRevision["artifact"], "resources">;
}

/**
 * Build the `browser` section of `ServedReading` for the requested view
 * revisions (`viewRevisions`).
 */
export const buildBrowserState = (
  revisions: ReadonlyMap<number, ViewedRevision>,
  events: ReadonlyArray<EventRecord>,
  activeRevision: number,
  viewRevisions: ReadonlySet<number>,
  work: WorkState,
): ServedBrowser => {
  const throughSeq = events.length > 0 ? events[events.length - 1]!.seq : 0;
  const durable = work.durable;
  const activePage = durable.page;
  if (activePage === null) {
    throw new Error("buildBrowserState requires an active page reading");
  }
  const undoReading = new UndoReading(
    events,
    activePage.reading.registry,
    durable.structure.withdrawn,
  );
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
        activeStarts.add(start.seq);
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
  const tasks: ReadonlyArray<ServedTask> = work.tasks.map((record) => ({
    ...record,
    answered: answered(record),
  }));

  const stamps = new Map(
    [...versionRevisions(events)].map(([version, revision]) => [revision, version]),
  );
  const versions = new Map(
    [...revisionEvents(events)].map(([revision, { activation }]) => [
      revision,
      {
        url: `/${revisionDocument(activation!)}`,
        version: stamps.get(revision) ?? null,
      },
    ]),
  );
  const views: Record<string, ServedView> = {};
  const sortedRevisions = [...viewRevisions].sort((a, b) => a - b);

  for (const revision of sortedRevisions) {
    const loaded = revisions.get(revision);
    if (loaded === undefined) {
      throw new Error(`Missing loaded revision r${revision} in buildBrowserState`);
    }
    const page =
      revision === activeRevision
        ? activePage
        : pageReading(loaded.reading, events, revision);
    const viewed = durable.viewing(page);
    const docReading = viewed.document;
    if (docReading === null) {
      throw new Error(`Missing document reading for revision r${revision}`);
    }
    const questions: ReadonlyArray<ServedQuestion> = viewed.questions.all.map(
      (record) => ({
        ...record,
        answered: answered(record),
      }),
    );
    const records = [...questions, ...tasks];
    const leadingByThread = viewThreadLeading(
      records,
      renderedThreads,
      durable.threads,
      workflows,
    );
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
          anchor: anchorAt(
            durable.threads.get(t.id)!,
            revision,
          ) as ServedThread["anchor"],
          leading: leadingByThread.get(t.id) ?? null,
          drawn_on: drawnOn(durable.threads.get(t.id)!, versions, loaded),
        })),
      },
      questions,
      tasks,
      undo: browserUndoCandidates(
        events,
        docReading,
        viewed.thread.projection,
        undoReading,
      ),
      work_lists: workLists(workflows, records, durable.threads, docReading.within),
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
    basis: { through_seq: throughSeq },
    history: history(
      events,
      durable.threads,
      durable.thread.threadByName,
      durable.thread.threadByWidget,
    ),
    views,
    thread_memberships: threadMemberships,
    version_notes: versionNotes,
  };
};

/**
 * The sorted revision numbers `buildServedReading` needs loaded in its
 * `revisions` map (active, viewed, `seen`, and `last_visit`).
 */
export const neededRevisions = (
  events: ReadonlyArray<EventRecord>,
  activeRevision: number | null,
  options?: {
    readonly viewRevision?: number | null | undefined;
    readonly publication?: ServedReading["publication"] | undefined;
  },
): ReadonlyArray<number> => {
  const wanted = new Set<number>();
  if (activeRevision !== null) {
    wanted.add(activeRevision);
    if (options?.viewRevision !== undefined && options.viewRevision !== null) {
      wanted.add(options.viewRevision);
    }
  }
  if (options?.publication === undefined) {
    const seen = seenRevision(events);
    if (seen !== null) wanted.add(seen);
    if (activeRevision !== null) {
      const lastVisit = seenRevision(events, activeRevision);
      if (lastVisit !== null) wanted.add(lastVisit);
    }
  }
  return [...wanted].sort((a, b) => a - b);
};

export interface BuildServedReadingInput {
  readonly now: string;
  readonly taken: number;
  readonly activeRevision: number | null;
  readonly events: ReadonlyArray<EventRecord>;
  readonly allRevisions: ReadonlySet<number>;
  /** Loaded revisions for every revision returned by `neededRevisions(...)`. */
  readonly revisions: ReadonlyMap<number, LoadedRevision>;
  readonly work: WorkState;
  readonly data: StoredData;
  readonly files: Readonly<Record<string, GrantedFileEntry>>;
  readonly presence: PagePresence;
  readonly preview?: ServedReading["preview"] | undefined;
  readonly publication?: ServedReading["publication"] | undefined;
  readonly sourceError?: string | null | undefined;
  readonly viewRevision?: number | null | undefined;
}

/**
 * Assemble one complete `ServedReading` payload for `/api/state`.
 */
export const buildServedReading = (input: BuildServedReadingInput): ServedReading => {
  const { activeRevision, events, revisions, work } = input;
  const activeLoaded =
    activeRevision !== null ? (revisions.get(activeRevision) ?? null) : null;
  const active =
    activeLoaded !== null ? revisionDescriptor(activeLoaded, events) : null;

  let browser: ServedBrowser | null = null;
  if (activeRevision !== null) {
    const viewRev = input.viewRevision ?? activeRevision;
    const wanted = new Set<number>([activeRevision, viewRev]);
    browser = buildBrowserState(revisions, events, activeRevision, wanted, work);
  }

  const labelRevisions = new Set<number>(input.allRevisions);
  for (const event of events) {
    if (typeof event.revision === "number") labelRevisions.add(event.revision);
  }
  const labelsByRev = revisionLabels(
    events,
    [...labelRevisions].sort((a, b) => a - b),
  );
  const revisionLabelMap: Record<string, string> = {};
  for (const [rev, label] of Object.entries(labelsByRev)) {
    revisionLabelMap[rev] = label;
  }

  const seenRev = input.publication === undefined ? seenRevision(events) : null;
  const lastVisitRev =
    input.publication === undefined && activeRevision !== null
      ? seenRevision(events, activeRevision)
      : null;

  const descriptorFor = (rev: number | null) => {
    if (rev === null) return null;
    const loaded = revisions.get(rev);
    if (loaded === undefined) {
      throw new Error(`Missing loaded revision r${rev} for descriptor`);
    }
    return revisionDescriptor(loaded, events);
  };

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
  // What the page shows of the session's calls is in `activity`. One with no work in hand
  // shows no word of what its session does elsewhere.
  const { doing: _doing, held: _held, ...presence } = input.presence;

  return {
    now: input.now,
    taken: input.taken,
    active,
    versions: versionDescriptors(events),
    revision_labels: revisionLabelMap,
    seen: descriptorFor(seenRev),
    last_visit: descriptorFor(lastVisitRev),
    source_error: input.sourceError ?? null,
    data: input.data,
    files: servedFiles,
    ...presence,
    // A session's name may say what its user is working on, which a published page's
    // readers needn't learn.
    message_sessions:
      input.publication === undefined ? messageSessions(work.durable.threads) : {},
    activity: {
      ...activityBase,
      answers: work.answers.map((item) => item.task),
    },
    workflows: work.workflows,
    browser,
    events: tabEvents(events),
    ...(input.preview !== undefined ? { preview: input.preview } : {}),
    ...(input.publication !== undefined
      ? { publication: input.publication, agent: input.publication.agent }
      : {}),
  };
};
