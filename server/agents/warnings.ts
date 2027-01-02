/**
 * What a change to a page did that its author should hear: `page check` reads it
 * for the saved source, and the first reply on a revision for every revision
 * since the agent's last reply, so a revision that answers a message needs no
 * check before its reply.
 */
import {
  Effect,
  FileSystem,
  Path,
  type PlatformError,
  Predicate,
  Result,
  Schema,
} from "effect";
import type { ChildProcessSpawner } from "effect/process";
import { BOUND_FILE_RE } from "../../browser/runtime/shared/bound-file";
import { type RefusedError, type StructuredFinding } from "../platform/refusals";
import { getOrInsert } from "../platform/util";
import { type EventMap, type EventRecord, type ServedAnchor } from "../records/events";
import { makeCheckFinding } from "../records/findings";
import { unpointableBlocks } from "../records/markup-checks";
import { type PageReading, pageReading } from "../records/projection";
import { type SourceCheck, revisionMoves } from "../records/source-checks";
import {
  buildThreads,
  actionNames,
  pickedMembers,
  threadNames,
} from "../records/threads";
import { PageServices } from "../serving/service-record";
import { drawnReadings, readData } from "../source/data";
import { linkedFile, namedBindings } from "../source/file-bindings";
import type { SourceDocument } from "../source/html";
import { installProvenance, isRunningLeaf } from "../source/layer";
import { collapse, valueCopies } from "../source/passages";
import {
  type RevisionArtifact,
  type RevisionCache,
  loadRevision,
  pageFilePath,
  sheetDrops,
} from "../source/revisions";
import { resourceReference } from "../source/urls";
import { canonicalPath, pluginRoot, walkDirectoryFiles } from "../storage/files";
import { defineRecord } from "../storage/records";
import { pageKeyOfCanonical, stateHomeRoot } from "../storage/state-home";

/**
 * Open threads that revisions after `after`, or activating `checked`, moved and
 * that still stand where the move left them.
 */
export const movedThreadEntries = Effect.fn("warnings.movedThreadEntries")(function* (
  pageDir: string,
  events: ReadonlyArray<EventRecord>,
  after: number,
  checked: SourceCheck,
): Effect.fn.Return<
  ReadonlyArray<{ readonly thread: string; readonly element: string | null }>,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | RevisionCache
> {
  const names = threadNames(events);
  const placed = new Map<
    string,
    { readonly event: EventRecord; readonly anchor: ServedAnchor | null }
  >();
  for (const event of events) {
    if (event.kind === "comment" && event.anchor !== undefined) {
      placed.set(event.id, { event, anchor: event.anchor });
    } else if (event.kind === "reply" && Object.hasOwn(event, "anchor")) {
      const tid = names.get(event.id);
      if (tid !== undefined) placed.set(tid, { event, anchor: event.anchor ?? null });
    }
    if (event.moved !== undefined) {
      for (const [tid, anchor] of Object.entries(event.moved)) {
        placed.set(tid, { event, anchor });
      }
    }
  }
  const checkedMoves = yield* revisionMoves(
    pageDir,
    events,
    checked.reading,
    checked.revision,
  );
  const threads = buildThreads(events, checked.reading);
  const combined = new Map<string, ServedAnchor | null>();
  for (const [tid, { event, anchor }] of placed) {
    const rev = event.revision ?? 0;
    const thread = threads.get(tid);
    if (
      rev > after &&
      event.moved !== undefined &&
      Object.hasOwn(event.moved, tid) &&
      !Object.hasOwn(checkedMoves, tid) &&
      thread !== undefined &&
      thread.resolved === null
    ) {
      combined.set(tid, anchor);
    }
  }
  for (const [tid, anchor] of Object.entries(checkedMoves)) {
    combined.set(tid, anchor);
  }
  return [...combined.entries()].map(([thread, anchor]) => ({
    thread,
    element:
      anchor !== null && Predicate.isString(anchor.element) ? anchor.element : null,
  }));
});

/**
 * Open threads on a selection in data whose source has changed since and no
 * longer holds the words. A change to data makes no revision, so nothing moves
 * such a thread. This reads the file rather than what a widget draws from it.
 */
const droppedQuotes = Effect.fnUntraced(function* (
  pageDir: string,
  events: ReadonlyArray<EventRecord>,
  checked: SourceCheck,
) {
  const { document } = checked.reading;
  const { registry } = checked;
  if (registry === null) return [];
  const found: Array<StructuredFinding> = [];
  for (const thread of buildThreads(events, checked.reading).values()) {
    const { quote, element, source, item, detached, identity, source_revision } =
      thread.anchor ?? {};
    if (
      thread.resolved !== null ||
      item === undefined ||
      detached ||
      !identity ||
      !quote ||
      !element ||
      !source
    ) {
      continue;
    }
    const widget = document.byId.get(element);
    if (widget === undefined) continue;
    const drawn = yield* drawnReadings(pageDir, widget, registry);
    const reading = drawn.get(source);
    if (
      reading === undefined ||
      reading.revision === source_revision ||
      valueCopies(reading.value, collapse(quote)) > 0
    ) {
      continue;
    }
    found.push(
      makeCheckFinding("dropped-quote", "", {
        thread: thread.id,
        element,
        quote,
      }),
    );
  }
  return found;
});

/**
 * Elements whose text changed since revision `after` under a user's edit that
 * still stands. The page shows the user's text from their first standing edit
 * on, so the change is measured from that edit where it is the later one. `log`
 * holds the event that activates `page`, whose `invalidated` may take the edit
 * back.
 */
const coveredRewrites = Effect.fnUntraced(function* (
  pageDir: string,
  log: ReadonlyArray<EventRecord>,
  after: number,
  page: PageReading,
) {
  const { document } = page;
  const edits = new Map<string, Array<EventMap["action"]>>();
  for (const action of page.projection.inForce.values()) {
    if (action.meaning.state?.record?.kind === "body") {
      getOrInsert(edits, action.meaning.unit, () => []).push(action);
    }
  }
  const body = (shown: SourceDocument, element: string) =>
    (shown.byId.get(element)?.body ?? "").trim();
  const found: Array<StructuredFinding> = [];
  for (const [element, standing] of edits) {
    const since = yield* loadRevision(
      pageDir,
      Math.max(after, standing[0]!.revision),
      log,
    );
    const written = body(document, element);
    if (
      written !== body(since.reading.document, element) &&
      written !== String(standing.at(-1)!.detail["value"]).trim()
    ) {
      found.push(
        makeCheckFinding("covered-rewrite", "", {
          element,
          marked: document.invalidated.has(element),
          page: pageDir,
        }),
      );
    }
  }
  return found;
});

/**
 * What the user decided that names something `page` no longer holds and revision `after`
 * did: a move into it, where what they moved is still written where it was, so it goes
 * back there, and a pick of it, which the page keeps by name (`withRemoved`). Writing
 * what they moved elsewhere says where it goes now.
 */
const unplacedDecisions = Effect.fn("warnings.unplacedDecisions")(function* (
  pageDir: string,
  log: ReadonlyArray<EventRecord>,
  after: number,
  page: PageReading,
) {
  const units = new Map<string, Array<string>>();
  const picks = new Map<string, Map<string, string>>();
  const now = page.document.byId;
  for (const action of page.projection.unplaced) {
    const { detail, meaning, revision, widget } = action;
    const { reading } = yield* loadRevision(pageDir, Math.max(after, revision), log);
    const then = reading.document.byId;
    const names = actionNames(action);
    for (const member of pickedMembers(action)) {
      if (!then.has(member) || now.has(member)) continue;
      const name = names.get(member) ?? `#${member}`;
      getOrInsert(picks, widget, () => new Map()).set(member, name);
    }
    if (meaning.state?.record?.kind !== "position") continue;
    const place = String(detail["value"]);
    const holder = (byId: typeof then) => byId.get(meaning.unit)?.holder?.attrs.id;
    if (then.has(place) && holder(then) === holder(now)) {
      getOrInsert(units, JSON.stringify([widget, place]), () => []).push(meaning.unit);
    }
  }
  return [
    ...[...units].map(([key, moved]) => {
      const [element, place] = JSON.parse(key) as [string, string];
      return makeCheckFinding("unplaced-moves", "", { element, place, units: moved });
    }),
    ...[...picks].map(([element, lost]) =>
      makeCheckFinding("unplaced-picks", "", {
        element,
        picks: Object.fromEntries(lost),
      }),
    ),
  ];
});

/** What the user did that a changed declaration stopped, by widget and verb. */
export const stoppedActions = (page: PageReading): Array<StructuredFinding> =>
  [
    ...Map.groupBy(page.projection.stopped, ({ widget, verb }) =>
      JSON.stringify([widget, verb]),
    ).values(),
  ].map((actions) =>
    makeCheckFinding("stopped-actions", "", {
      element: actions[0]!.widget,
      verb: actions[0]!.verb,
      count: actions.length,
    }),
  );

const droppedCss = Effect.fnUntraced(function* (
  pageDir: string,
  document: SourceDocument,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const sheets = [...document.deliveredSheets()];
  for (const file of yield* walkDirectoryFiles(pathService.join(pageDir, "page"), {
    regularFilesOnly: true,
  })) {
    if (!file.relPath.endsWith(".css")) continue;
    sheets.push({
      css: yield* fs.readFileString(file.fullPath),
      sheet: `/page/${file.relPath}`,
      declarations: false,
    });
  }
  return sheetDrops(sheets);
});

/**
 * Links to a file that the revision doesn't hold, or that `bound` doesn't name among the
 * page's bound files, so a press opens an error, and to a `file:` address, which no
 * browser opens from a served page. Another path from the root, as `/using/`, may name a
 * page of the site this one is published to.
 */
const deadLinks = (
  document: SourceDocument,
  { resources }: RevisionArtifact,
  bound: ReadonlySet<string>,
) => {
  const links = document.authoring.linked.filter(({ href }) => {
    if (/^\s*file:/i.test(href)) return true;
    if (BOUND_FILE_RE.test(href))
      return (
        !bound.has(href.slice("/files/".length)) && !resources.has(pageFilePath(href))
      );
    const reference = resourceReference(href, "/");
    if (href.trim().startsWith("/") || Result.isFailure(reference)) return false;
    const path = reference.success;
    return (
      path !== null &&
      !/^\/(?:$|media\/|versions\/)/.test(path) &&
      !resources.has(pageFilePath(path))
    );
  });
  return links.length > 0 ? [makeCheckFinding("dead-link", "", { links })] : [];
};

const otherServingLeaf = Effect.fnUntraced(function* (pageDir: string) {
  const services = yield* PageServices;
  const server = yield* services.runningServer(pageDir);
  if (server === undefined || (yield* isRunningLeaf(server.runtime))) return [];
  const { path, commit, installed } = server.runtime;
  return [
    makeCheckFinding("another-leaf-serving", "", {
      page: pageDir,
      path,
      ...(commit === undefined ? { installed } : { commit }),
    }),
  ];
});

const sourceWarnings = Effect.fnUntraced(function* (
  pageDir: string,
  { reading: { document }, registry, notes, artifact }: SourceCheck,
) {
  const { sources } = yield* readData(pageDir, registry);
  const bound = new Set<string>();
  for (const [name, entry] of yield* namedBindings(pageDir))
    if ((yield* linkedFile(entry)) !== undefined) bound.add(name);
  return [
    ...notes,
    ...(yield* droppedCss(pageDir, document)),
    ...Object.entries(sources).flatMap(([source, { error }]) =>
      error === undefined
        ? []
        : [makeCheckFinding("unreadable-data", "", { source, error })],
    ),
    ...unpointableBlocks(document),
    ...(artifact === null ? [] : deadLinks(document, artifact, bound)),
    ...(yield* otherServingLeaf(pageDir)),
  ];
});

const ANSWERING_LEAF = defineRecord({
  kind: "answering-leaf",
  schema: Schema.Struct({
    path: Schema.String,
    commit: Schema.optionalKey(Schema.String),
    installed: Schema.optionalKey(Schema.String),
  }),
});

/**
 * Whether the last answer on the page came from a Leaf other than this one, which then
 * becomes the one that answered last. It is kept for the page rather than the session,
 * since a later session may answer next, and an update may replace Leaf in place.
 */
export const takeLeafChange = Effect.fn("warnings.takeLeafChange")(function* (
  pageDir: string,
) {
  const key = pageKeyOfCanonical(yield* canonicalPath(pageDir));
  const target = (yield* Path.Path).join(
    yield* stateHomeRoot(),
    "answering-leaf",
    `${key}.json`,
  );
  const last = yield* ANSWERING_LEAF.read(target);
  if (last !== undefined && (yield* isRunningLeaf(last))) return false;
  const { commit, installed } = yield* installProvenance({ identityOnly: true });
  yield* ANSWERING_LEAF.write(target, {
    path: yield* pluginRoot(),
    ...(commit === undefined ? {} : { commit }),
    ...(installed === undefined ? {} : { installed }),
  });
  return true;
});

/**
 * Everything the revision `checked` makes gives its author to hear, beside what
 * refuses it. `events` is the log before `activation`, the event that puts it
 * live; `after` is the last revision the author has heard about, and `leafChanged`
 * says that they heard it from another Leaf, which may have found other faults in the
 * same source; `settled` is a thread they are placing or closing in this same write.
 */
export const revisionWarnings = Effect.fn("warnings.revisionWarnings")(function* (
  pageDir: string,
  checked: SourceCheck,
  {
    events,
    activation,
    after,
    leafChanged = false,
    settled,
  }: {
    readonly events: ReadonlyArray<EventRecord>;
    readonly activation: EventRecord | null;
    readonly after: number;
    readonly leafChanged?: boolean;
    readonly settled?: string | undefined;
  },
): Effect.fn.Return<
  ReadonlyArray<StructuredFinding>,
  RefusedError | PlatformError.PlatformError,
  | FileSystem.FileSystem
  | Path.Path
  | ChildProcessSpawner.ChildProcessSpawner
  | RevisionCache
  | PageServices
> {
  const fresh = checked.revision.candidate > after;
  const threads = [
    ...(fresh
      ? (yield* movedThreadEntries(pageDir, events, after, checked)).map((values) =>
          makeCheckFinding("relocated-anchor", "", values),
        )
      : []),
    ...(yield* droppedQuotes(pageDir, events, checked)),
  ].filter((finding) => finding.values["thread"] !== settled);
  if (!fresh)
    return leafChanged
      ? [...threads, ...(yield* sourceWarnings(pageDir, checked))]
      : threads;
  const log = activation === null ? events : [...events, activation];
  const page = pageReading(checked.reading, log, checked.revision.candidate);
  return [
    ...threads,
    ...(yield* coveredRewrites(pageDir, log, after, page)),
    ...(yield* unplacedDecisions(pageDir, log, after, page)),
    ...(yield* sourceWarnings(pageDir, checked)),
  ];
});
