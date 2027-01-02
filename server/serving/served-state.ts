/**
 * Canonical Effect Schema for every JSON payload Leaf's server serves a page's
 * runtime (`/api/state`, `/api/event`, `/api/view`, `/api/events`, `/api/stream`,
 * `/api/drafts`, `/api/draft`, `/api/samples`, `/api/media`,
 * `/api/files/<binding>`, `/api/answer`, `/api/pages/<key>/answer`,
 * `/api/connections/<name>`, `/api/llm`) and publishes for neighbor listings.
 *
 * A page's own endpoints are written and read by the serving Leaf without
 * in-flight decoding; cross-page `/api/answer` forwarding (`handOn` in
 * `server/serving/answers.ts`) crosses a server boundary and decodes the
 * neighboring page's reply with `ServedAnswerOrRefusal` (mapping a mismatch to
 * 502), so changing `ServedAnswerResponse` or `ServedRefusal` affects
 * neighboring pages running another Leaf. Server contract tests decode real
 * readings with `{ onExcessProperty: "error" }`, the browser build derives
 * `browser/types/contract.ts` via `servedStateJsonSchema()` (`server/` infers
 * its types from these schemas and never imports that file), and
 * `dev/ts/lib/docs.ts` renders `docs/data-structures.html` from it. This schema
 * is not part of the page protocol: the serving Leaf supplies the runtime that
 * reads it, so changes need no protocol bump.
 *
 * The definitions that `records/` and `source/` produce, such as a question or a
 * workflow, are in `server/records/served-readings.ts`. Verbs reuse `VerbSpecSchema`
 * directly.
 */
import { Predicate, Schema, SchemaRepresentation } from "effect";
import { NonNegativeInt } from "../platform/util";
import {
  NullableInt,
  NullableString,
  OfferSchema,
  ServedActivity,
  ServedAnchor,
  ServedCompactActivity,
  ServedEvent,
  ServedHistoryRow,
  ServedMessage,
  ServedProvenance,
  ServedQuestion,
  ServedRevision,
  ServedTask,
  ServedWorkListRow,
  ServedWorkflow,
  Strings,
  ThreadsCountSchema,
  UnreadThreadSchema,
  definitions,
  doc,
  logged,
  named,
} from "../records/served-readings";
import { FileSnapshotSchema } from "../source/file-bindings";
import { VerbSpecSchema } from "../source/registry";
import type { JsonSchemaObject } from "../source/schema";
import { DraftPartsSchema } from "../records/drafts-store";

const AnyObject = Schema.Record(Schema.String, Schema.Unknown);
const BrowserUrl = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((value) => URL.canParse(value) || "must be a valid URI", {
      toJsonSchema: () => ({ format: "uri" }),
    }),
  ),
);

const ServedVerb = VerbSpecSchema.annotate({ identifier: "Verb" });
export type ServedVerb = typeof ServedVerb.Type;

// --- Threads, projections, views, and browser reading ---

const ServedThread = named(
  "Thread",
  Schema.Struct({
    id: Schema.String,
    title: NullableString,
    anchor: ServedAnchor,
    gone_element: doc(
      Schema.NullOr(
        Schema.Struct({
          tag: Schema.String,
          name: Schema.String,
          excerpt: Schema.String,
        }),
      ),
      "The element the thread is about, where the active revision doesn't hold it, as the message that placed the thread on it recorded it (`activity.goneElement`); else null.",
    ),
    drawn_on: doc(
      Schema.NullOr(Schema.Struct({ url: Schema.String, version: NullableInt })),
      "The version the thread's drawing was made on, where this view doesn't show it (`drawnOn`); else null.",
    ),
    msgs: doc(
      Schema.TupleWithRest(Schema.Tuple([ServedMessage]), [ServedMessage]),
      "The thread's messages in log order, the first the comment that opened it, whose id is the thread's.",
    ),
    resolved: doc(
      Schema.NullOr(
        logged(["resolve", "action"], { agent: Schema.optionalKey(Schema.String) }),
      ),
      "What resolved the thread, an agent's named by `agent` (`events.agentName`), or null while it is open.",
    ),
    outlet: doc(
      NullableString,
      "The widget whose outlet holds the thread, where its root names that widget and nothing else (`thread-readings.outletOf`), or null.",
    ),
    summaries: doc(
      Schema.Array(
        Schema.Struct({
          id: Schema.String,
          seq: Schema.Int,
          from: Schema.String,
          through: Schema.String,
          covers: Strings,
          text: Schema.String,
          label: Schema.optionalKey(Schema.String),
        }),
      ),
      "The thread's disjoint summaries in message order (`threads.activeSummaries`).",
    ),
    unread: doc(
      Schema.Record(Schema.String, Schema.String),
      "The content version of each message the user hasn't read, by the message's id (`read-state.unreadContent`).",
    ),
    leading: doc(
      NullableString,
      "Whose turn the thread is and where it stands: the id of the open question or task that speaks for it (`standing.leading`), in the view's `questions` or `tasks`, or null for nobody's (`activity.viewThreadLeading`).",
    ),
  }),
  "One thread, keyed by the comment that opened it (`threads.buildThreads`), as `served-page.browserThreads` serves it.",
);
export type ServedThread = typeof ServedThread.Type;

const ServedProjection = named(
  "Projection",
  Schema.Struct({
    entries: doc(
      Schema.Array(
        Schema.Struct({
          event: logged(["action"]),
          coordinate: Schema.Tuple([Schema.String, Schema.String, Schema.String]),
          spec: ServedVerb.annotateKey({
            description:
              "The operation the event was admitted under, by the immutable registry of the revision that interpreted it, which may differ from the active document's. Browser folds read this rather than reinterpreting history through whichever registry the current DOM selected.",
          }),
          value: Schema.Unknown.annotateKey({
            description:
              "The record of the action as it stands, which the browser folds rather than the event's own detail: a revision that rewrote a member of the set an `attribute` record holds leaves the set without that member.",
          }),
          scope: Schema.Literals(["page", "thread"]),
          invalidated: Strings,
          rank: doc(
            NullableString,
            "The rank a revision since this move's own translated it to (`projection.translatedRanks`), which places its unit in place of its detail's rank; null where none did.",
          ),
          in_force: doc(
            Schema.Boolean,
            "Whether nothing has withdrawn this action or retracted it, so it holds its coordinate once every newer one is withdrawn.",
          ),
        }),
      ),
      "Each widget event this projection classifies, in log order, or in an answer with `since` those new or changed since.",
    ),
  }),
  "One declared state projection (`served-page.browserProjection`).",
);
export type ServedProjection = typeof ServedProjection.Type;

const ServedViewDocument = named(
  "ViewDocument",
  Schema.Struct({ revision: Schema.Int, projection: ServedProjection }),
  "A revision's document as a view serves it: its widget state's projection under the registry it captured (`served-page.browserDocument`).",
);
export type ServedViewDocument = typeof ServedViewDocument.Type;

export const ServedViewResponse = named(
  "ViewResponse",
  Schema.Struct({ document: ServedViewDocument }),
  "The response `GET /api/view` gives (`page-source.ts`): what a comparison folds of one revision, a stamped one as it stood at its stamp.",
);
export type ServedViewResponse = typeof ServedViewResponse.Type;

const ServedView = named(
  "View",
  Schema.Struct({
    basis: Schema.Struct({ revision: Schema.Int, through_seq: Schema.Int }),
    document: ServedViewDocument,
    thread: doc(
      Schema.Struct({
        projection: ServedProjection,
        threads: Schema.Array(ServedThread),
      }),
      "The threads as this revision reads them: its registry classifies their widgets' decisions, and so the questions and attention those give.",
    ),
    questions: doc(
      Schema.Array(ServedQuestion),
      "Every question of this view, its document's then its threads', answered and withdrawn ones included. The one copy of each: a list row or plan step names a question by `id`.",
    ),
    tasks: doc(
      Schema.Array(ServedTask),
      "Every task on the page, the updates' and then the agent's own, ended ones included. The one copy of each: a list row or plan step names a task by `id`.",
    ),
    undo: doc(
      Schema.Array(
        Schema.Struct({
          event: ServedEvent,
          coordinate: Schema.optionalKey(Strings),
          newest: Schema.optionalKey(Schema.Literal(true)),
        }),
      ),
      "The user's undoable events this document can withdraw, newest first (`served-page.browserUndoCandidates`), or in an answer with `since` those new or changed since; `newest` marks the user's newest undoable event.",
    ),
    work_lists: doc(
      Schema.Struct({
        questions: Schema.Array(ServedWorkListRow),
        tasks: Schema.Array(ServedWorkListRow),
        done: Schema.Array(ServedWorkListRow),
      }),
      "Questions and Tasks and what each has finished, newest first (`activity.workLists`).",
    ),
  }),
  "One revision's view: its document, the threads as its registry reads them, and the work and undo readings drawn on it.",
);
export type ServedView = typeof ServedView.Type;

const ServedBrowser = named(
  "Browser",
  Schema.Struct({
    basis: doc(
      Schema.Struct({
        through_seq: Schema.Int,
        key: Schema.optionalKey(Schema.String),
      }),
      "The log position the reading was taken through, and, in an answer a page server sent, `key`, the reading's name, which a request sends back in `Leaf-State-Key` to be answered with only what changed since (`Delta`).",
    ),
    history: doc(
      Schema.Array(ServedHistoryRow),
      "The newest rows, newest first (`facts.history`).",
    ),
    views: doc(
      Schema.Record(Schema.String, ServedView),
      "Each projected revision's view, by revision number.",
    ),
    thread_memberships: doc(
      Schema.Record(Schema.String, Strings),
      "Every thread whose history each logged event changes (`threads.threadMemberships`), which the browser reads for the event an unsent undo withdraws or an unsent action replaces.",
    ),
    version_notes: doc(
      Schema.Record(Schema.String, Schema.String),
      "Each version's note, by version.",
    ),
  }),
  "What the browser reads of the page's revisions and the work on them (`served-page.buildBrowserState`).",
);
export type ServedBrowser = typeof ServedBrowser.Type;

// --- Whole reading and served state ---

const DataSourceBase = {
  contract: Schema.String,
  revision: Schema.String,
  run: Schema.String,
  updated: Schema.String,
};

const DataSourceEntry = doc(
  Schema.Union([
    Schema.Struct({ ...DataSourceBase, value: Schema.Unknown }),
    Schema.Struct({ ...DataSourceBase, error: Schema.String }),
  ]),
  "One source, published or bound to a file, with its metadata and value or error. A source with neither is omitted.",
);

const ServedReading = named(
  "Reading",
  Schema.Struct({
    now: doc(
      Schema.String,
      "The server clock used to calibrate browser timestamps and relative ages; a laptop an hour out would otherwise date new comments an hour out too. An edge host refreshes this and `taken` together at delivery; captured event timestamps and already-folded activity keep their original dates.",
    ),
    taken: doc(
      Schema.Finite,
      "The moment this answer was taken, for a tab holding two. Answers cross (two sockets, one held by a proxy or a test while a later one lands, a POST's answer beside a read), and the log's sequence orders everything in a state but the reading and its data, which are hashes with no order of their own. Live answers are stamped inside their page transaction; an edge host dates a fresh read of its stored publication at delivery. The wall clock rather than a counter, which would start over with the server and make a tab open across that restart refuse every answer until the count caught up.",
    ),
    active: doc(
      Schema.NullOr(ServedRevision),
      "The revision the live root serves (`revisions.revisionDescriptor`), or null before the first.",
    ),
    versions: doc(
      Schema.Array(
        Schema.Struct({
          version: doc(Schema.Int, "The stamped version number, `vN`'s `N`."),
          revision: doc(Schema.Int, "The immutable revision the version stamped."),
          url: doc(
            Schema.String,
            "The version's address below the page's root, as `/versions/v2.html`.",
          ),
          ts: doc(Schema.String, "When the version was stamped."),
        }),
      ),
      "Each stamped version with its revision, address, and stamp time (`revisions.versionDescriptors`).",
    ),
    revision_labels: doc(
      Schema.Record(Schema.String, Schema.String),
      "Each revision's name, `vN` or an unpublished revision's, by revision number (`revisions.revisionLabels`).",
    ),
    seen: doc(
      Schema.NullOr(ServedRevision),
      "The newest revision a tab showed the user while they were there, posted as they left (`read-state.seenRevision`), from which the browser counts what changed since (host/since-seen.js). Null before any, and on a hosted copy, whose reader is not the page's user.",
    ),
    last_visit: doc(
      Schema.NullOr(ServedRevision),
      "The newest revision older than the live one that the user saw, from which the browser counts what changed where no version is stamped at or before it (host/since-seen.js). Null where there is none, and on a hosted copy.",
    ),
    source_error: doc(
      NullableString,
      "Why activating the page's authored source failed once handed over (`activity.sourceHandedOff`), or null while valid or before a live claimant hands the save over.",
    ),
    data: doc(
      Schema.Struct({
        version: Schema.String,
        sources: Schema.optionalKey(Schema.Record(Schema.String, DataSourceEntry)),
      }),
      "The page's data sources, each with its value (`data.readData`). A whole answer to a tab that names this `version` in `Leaf-Data-Version` leaves out `sources`, which the tab restores from the reading it holds; a `Delta` carries only the sources that changed.",
    ),
    files: doc(
      Schema.Record(Schema.String, Schema.Struct({ label: Schema.String })),
      "Each bound file, by binding (`page-inputs.boundFiles`): its label, the name the browser shows for it, an unreadable file's included. The file itself is the source under the binding's id in `data`, whose run moves with each write.",
    ),
    handoff: doc(
      Schema.Struct({
        ts: Schema.optionalKey(
          doc(
            Schema.String,
            "When the agent last handed the page off; absent before the first `handoff`.",
          ),
        ),
      }),
      "When the agent last handed the page off (`activity.handoff`), as `presence.ts` reads it; that module owns the presence fields below.",
    ),
    listening: doc(
      Schema.Boolean,
      "Whether a wait lease on the page is held: the active claimant session's, or the page's own where no session claims it.",
    ),
    unanswered_wake: doc(
      NullableString,
      "When the claimant's session was last woken, where it has gone idle again with no turn of Leaf's opened since (`sessions.unansweredWake`), or null.",
    ),
    session_alive: doc(
      Schema.NullOr(Schema.Boolean),
      "Whether the claimant's lifetime stands, or null where nothing claimed the page.",
    ),
    live_turn: doc(
      Schema.NullOr(
        Schema.Struct({
          state: Schema.Literals(["busy", "awaiting_user", "idle"]),
          since: Schema.String,
          cut: Schema.optionalKey(Schema.Literal(true)),
        }),
      ),
      "What the claimant's harness says of its turn now (`Harness.live_turn`), or null.",
    ),
    cursor: doc(
      Schema.Int,
      "The acknowledgement cursor, the greatest `through` an `ack` in the log holds: the updates through it reached their durable consumer.",
    ),
    user_unacknowledged: doc(
      Schema.Int,
      "How many of the user's events past the cursor the agent hasn't acknowledged.",
    ),
    agent: doc(Schema.String, "The agent's display name (`presence.pageAgent`)."),
    claim_session: doc(NullableString, "The claimant session, or null."),
    session_name: doc(
      NullableString,
      "What the claimant's harness calls its session now (`Harness.session_name`), or null where it names none.",
    ),
    turn: doc(
      NullableString,
      "The claimant's current turn, which an opened delivery names, or null. It and the two stamps after it are the claim's turn under the session record's names, which `sessions.isTurnOpen` and `sessions.isTurnClosed` read.",
    ),
    turn_closed: doc(
      NullableString,
      "When the claimant's current turn closed, or null while it is open or nothing claims the page.",
    ),
    turn_cut: doc(
      Schema.Boolean,
      "Whether that turn was cut short, by the user's interrupt or a request that failed.",
    ),
    turn_opened: doc(
      NullableString,
      "When that turn opened or was last renewed, or null where nothing claims the page.",
    ),
    session_began: doc(
      NullableString,
      "When the claimant's session's current generation began (`schemas.SESSION_LIFECYCLE`), from which on a start of its holds, or null where nothing claims the page.",
    ),
    claimed_at: doc(
      NullableString,
      "When the claimant took the page, which ended every start another session had written by then (`activity.ts`), or null where nothing claims the page.",
    ),
    turn_takes_input: doc(
      Schema.Boolean,
      "Whether an open turn of the claimant's takes new input before it ends (`Harness.turn_takes_input`).",
    ),
    input_wakes: doc(
      Schema.Boolean,
      "Whether the nudge the claimant's next input gets would start a turn of its session's, or a wake is already opening one (`Harness.input_wakes`).",
    ),
    session_cwd: doc(
      NullableString,
      "Where the claimant was working when it claimed the page, or null for a page nothing claimed.",
    ),
    activity: ServedActivity.annotateKey({
      description:
        "Where the agent's work on the whole page stands (`activity.ts`), which the floating panel reads.",
    }),
    workflows: doc(
      Schema.Array(ServedWorkflow),
      "The page's workflows, strongest first (`activity.servedWorkflows`).",
    ),
    browser: doc(
      Schema.NullOr(ServedBrowser),
      "The browser's reading of the shown and active revisions (`served-page.buildBrowserState`), or null before the first revision.",
    ),
    events: doc(
      Schema.Array(ServedEvent),
      "The events of the log a tab reads, as logged but for the `facts` only the server reads (`served-page.tabEvents`): each widget event and undo, which the view's applied stamp and terminal classification count, and each event carrying an `attempt` that the agent didn't write, the receipt of the event a tab sent with it. Every other fact of the log reaches a tab through the readings made of it, and the whole log through `GET /api/events`. The wire adds nothing, so the only vocabulary a page's frozen layer has to keep speaking is the log's own, which `$events` already stamps.",
    ),
    preview: Schema.optionalKey(
      doc(
        Schema.Struct({
          example: doc(
            Schema.String,
            "The name of the source file the preview serves, without its extension.",
          ),
          checkout: doc(Schema.String, "The checkout whose Leaf serves it."),
          interaction: doc(
            Schema.Literals(["user", "author"]),
            "`user` for a `--user` preview, whose presses reach the session that claimed it; `author` for a plain one.",
          ),
          started: doc(Schema.String, "When the preview started."),
          input: doc(
            Schema.Struct({ source: Schema.String, authored: Schema.String }),
            "The fixture publication the preview's watcher last applied.",
          ),
        }),
        "The identity a developer preview shows in browser chrome, as `leaf-dev preview` wrote it (`service-record.ts`); absent on a page that is not a preview.",
      ),
    ),
    publication: Schema.optionalKey(
      doc(
        Schema.Struct({ agent: doc(Schema.String, "Who answers the copy.") }),
        "On a host that answers every comment itself, such as leaf.page, who answers this copy of the page; absent elsewhere.",
      ),
    ),
  }),
  "One page's state as `served-page.buildServedReading` composes it from one transaction, before the serving route adds the layer it serves under and its token. Before the page has an active revision, `active` and `browser` are null.",
);
export type ServedReading = typeof ServedReading.Type;

export const ServedState = Schema.Struct({
  ...ServedReading.fields,
  layer: doc(
    Schema.Struct({
      identity: Schema.String,
      packages: Schema.optionalKey(Strings),
      producer: Schema.optionalKey(ServedProvenance),
    }),
    "The layer the shown revision runs under, or the page's before a revision exists (`layer-registry.md`): its selection, the identity a tab compares with each answer's, and the serving Leaf that composes it, its producer (`page-source.ts`).",
  ),
  reading: doc(
    Schema.String,
    "The token of the page's own facts this answer read (`page-inputs.joinFingerprint`), which the `reading` a freshness event names is compared with. No other page moves it.",
  ),
}).annotate({
  identifier: "State",
  title: "Served state",
  description:
    "The response `GET /api/state` serves a page's runtime, which a served document carries as its initial state (`data-lf-initial-state`, `assets.serveDocument`), the POST /api/event response carries as `state`, and leaf.page publishes as `/_leaf/state/*.json`: `Reading`, which `served-page.buildServedReading` composes, with what the serving route adds; a request naming a reading the tab holds may be answered with a `Delta` instead.",
});
export type ServedState = typeof ServedState.Type;

// --- Delta patches, endpoint responses, drafts, and neighbor listings ---

type ServedChange =
  | { readonly at: ReadonlyArray<string>; readonly value: unknown }
  | { readonly at: ReadonlyArray<string> }
  | {
      readonly at: ReadonlyArray<string>;
      readonly by: "id" | "event" | "self";
      readonly items?: ReadonlyArray<unknown>;
      readonly changed?: ReadonlyArray<readonly [string, ReadonlyArray<ServedChange>]>;
      readonly dropped?: ReadonlyArray<string>;
      readonly after?: ReadonlyArray<readonly [string, string | null]>;
    };

const ServedChange: Schema.Codec<ServedChange> = named(
  "Change",
  Schema.Union([
    doc(
      Schema.Struct({ at: Strings, value: Schema.Unknown }),
      "The value at `at` is now `value`, whole.",
    ),
    doc(
      Schema.Struct({ at: Strings }),
      "The object holding the last key of `at` no longer holds it.",
    ),
    doc(
      Schema.Struct({
        at: Strings,
        by: Schema.Literals(["id", "event", "self"]),
        items: Schema.optionalKey(Schema.Array(Schema.Unknown)),
        changed: Schema.optionalKey(
          Schema.Array(
            Schema.Tuple([
              Schema.String,
              Schema.Array(Schema.suspend(() => ServedChange)),
            ]),
          ),
        ),
        dropped: Schema.optionalKey(Strings),
        after: Schema.optionalKey(
          Schema.Array(Schema.Tuple([Schema.String, NullableString])),
        ),
      }),
      "The list at `at`, whose items are each named by its `id` (`by` `id`), its event's `id` (`event`) or itself, a string (`self`), changed: `items` holds its new items whole, `changed` pairs the name of each item it held that is now otherwise with the changes from that item to what it is now, `dropped` names those it no longer holds, and `after` pairs each item that is new or moved, in the list's order, with the name of the item now before it, or null for the first. Every other item keeps its place.",
    ),
  ]),
  "One change a `Delta` makes to the reading it starts from, at `at`, a path of keys through its objects from the root of what it changes: the reading, or for a change inside a list's item, that item (`delta.ts`).",
);

export const ServedDelta = named(
  "Delta",
  Schema.Struct({
    since: doc(
      Schema.Struct({ key: Schema.String }),
      "The reading the changes start from.",
    ),
    patch: doc(
      Schema.Array(ServedChange),
      "The changes from that reading to this one, in order, data sources included, each source's `value` only where its `revision` moved. They leave out `events`.",
    ),
    events: doc(
      Schema.Array(ServedEvent),
      "The events a whole answer's `events` holds that were logged after that reading's `through_seq`.",
    ),
  }),
  "What a page server sends a tab in place of a reading when the tab's request names, in `Leaf-State-Key`, the `browser.basis.key` of a reading it holds and the server still remembers that reading (`delta.ts`). The browser applies `patch` to the reading `since` names and completes the whole answer from it (`completeState` in `transport/server-client.js`).",
);
export type ServedDelta = typeof ServedDelta.Type;

export const ServedFinding = named(
  "Finding",
  Schema.Struct({
    code: Schema.String,
    severity: Schema.Literals(["error", "warning"]),
    at: Schema.optionalKey(Schema.String),
    values: Schema.optionalKey(AnyObject),
  }),
  "What a refusal refused on (`refusals.findingToJson`, less its words). The browser shows the refusal's `error` instead.",
);
export type ServedFinding = typeof ServedFinding.Type;

export const ServedStateOrDelta = Schema.Union([ServedState, ServedDelta]);
export type ServedStateOrDelta = typeof ServedStateOrDelta.Type;

export const ServedEventResponse = named(
  "EventResponse",
  Schema.Union([
    doc(
      Schema.Struct({
        ok: Schema.Literal(true),
        event: ServedEvent,
        needs_reply: doc(
          Schema.Boolean,
          "Whether a turn starts for the event: it owes the agent an answer, or its verb asks the agent to act (`event-endpoint.withState`).",
        ),
        state: ServedStateOrDelta,
      }),
      "Accepted, with the event the log holds for it and the page's state, which holds the event's receipt (`event-endpoint.withState`).",
    ),
    doc(
      Schema.Struct({
        ok: Schema.Literal(false),
        final: Schema.Literal(true),
        error: Schema.String,
        findings: Schema.Array(ServedFinding),
        attempt: Schema.optionalKey(Schema.Unknown).annotateKey({
          description: "The posted `attempt`, echoed as it came.",
        }),
        state: Schema.optionalKey(ServedStateOrDelta),
      }),
      "Refused, and final: nothing was appended. `error` is the words the tab shows its user. A refusal admission made carries `state`, which restores the tab from current truth; a gate's refusal (`page-server.ts`) carries none.",
    ),
    doc(
      Schema.Struct({
        ok: Schema.Literal(false),
        error: Schema.String,
        attempt: Schema.optionalKey(Schema.Unknown).annotateKey({
          description: "The posted `attempt`, echoed as it came.",
        }),
      }),
      "A fault that may have landed either side of the append, so the next identical request finds out (`event-endpoint.eventFault`).",
    ),
  ]),
  "The response `POST /api/event` gives once its gates pass (`event_endpoint`).",
);
export type ServedEventResponse = typeof ServedEventResponse.Type;

export const ServedSampleResponse = named(
  "SampleResponse",
  Schema.Struct({ url: Schema.String, page: Schema.String }),
  "The response `POST /api/samples` gives: the new live sample's address, and its interaction page (`samples.ts`).",
);
export type ServedSampleResponse = typeof ServedSampleResponse.Type;

export const ServedSampleReleaseResponse = named(
  "SampleReleaseResponse",
  Schema.Struct({ released: Schema.Literal(true) }),
  "The response `POST /api/samples/<segment>/api/release` gives once the sample is closed (`routes.ts`).",
);
export type ServedSampleReleaseResponse = typeof ServedSampleReleaseResponse.Type;

export const ServedMediaResponse = named(
  "MediaResponse",
  Schema.Struct({ path: Schema.String }),
  "The response `POST /api/media` gives: the stored image's page-relative path (`media.storeUploadedMedia`).",
);
export type ServedMediaResponse = typeof ServedMediaResponse.Type;

export const ServedFileSnapshot = named(
  "FileSnapshot",
  FileSnapshotSchema,
  "One bound file as `GET` and a successful `POST /api/files/<binding>` answer it (`file_bindings`): its name, its text with LF line endings, and the revision a save names.",
);
export type ServedFileSnapshot = typeof ServedFileSnapshot.Type;

export const ServedFileResponse = Schema.NullOr(ServedFileSnapshot);
export type ServedFileResponse = typeof ServedFileResponse.Type;

export const ServedStaleFile = named(
  "StaleFile",
  Schema.Struct({ error: Schema.String, current: ServedFileSnapshot }),
  "A save refused because the file changed since the revision it named, with the file as it is now.",
);
export type ServedStaleFile = typeof ServedStaleFile.Type;

export const ServedAnswerResponse = named(
  "AnswerResponse",
  Schema.Struct({ ok: Schema.Literal(true) }),
  "The response `POST /api/answer` and `POST /api/pages/<key>/answer` give once the choice is admitted (`answers.ts`).",
);
export type ServedAnswerResponse = typeof ServedAnswerResponse.Type;

export const ServedConnectionResponse = named(
  "ConnectionResponse",
  Schema.Struct({
    status: Schema.Int,
    headers: Schema.Record(Schema.String, Schema.String),
    body: Schema.String,
  }),
  "The response `POST /api/connections/<name>` gives from a granted HTTPS read (`connections.ts`).",
);
export type ServedConnectionResponse = typeof ServedConnectionResponse.Type;

export const ServedLlmResponse = named(
  "LlmResponse",
  Schema.Struct({
    value: Schema.Unknown,
    model: Schema.String,
    durationMs: Schema.Finite,
    apiDurationMs: Schema.optionalKey(Schema.Finite),
    costUsd: Schema.optionalKey(Schema.Finite),
    usage: Schema.Struct({
      inputTokens: NullableInt,
      outputTokens: NullableInt,
    }),
  }),
  "The response `POST /api/llm` gives from a structured widget inference call (`agents/inference/`).",
);
export type ServedLlmResponse = typeof ServedLlmResponse.Type;

const ServedPageListing = named(
  "PageListing",
  Schema.Struct({
    title: Schema.String,
    claim_session: doc(
      NullableString,
      "The claimant session's id in its harness, or null, by which a reader can tell which running session the page belongs to.",
    ),
    session_name: doc(
      NullableString,
      "What the claimant session's harness calls it (`Harness.session_name`), or null where the harness names it nothing, by which a reader can name the session.",
    ),
    session_cwd: doc(
      NullableString,
      "The claimant session's working directory, or null.",
    ),
    turn: doc(
      NullableString,
      "The id of the claimant session's latest turn, open or closed, or null before its first, by which a reader can tell whether the session has worked since it last looked.",
    ),
    agent: doc(Schema.String, "The agent's display name (`presence.pageAgent`)."),
    opened: doc(
      Schema.Boolean,
      "Whether a person has ever had the page open in a browser (`records/reader.ts`).",
    ),
    activity: ServedCompactActivity,
    questions: doc(
      Schema.Array(
        Schema.Struct({
          id: Schema.String,
          kind: Schema.String,
          title: NullableString,
          target: NullableString,
          thread: NullableString,
          offer: Schema.NullOr(OfferSchema),
        }),
      ),
      "Questions' rows in display order (`listing-publisher.questionRows`), empty on a developer preview. Each row names its question or task, source kind (`widget`, `message` or `update`), collapsed title when named, scroll target when on the page and thread when in one. `offer` holds the answers another page can give it (`records/choices.ts`), or is null where the question is answered only on its page.",
    ),
    threads: doc(
      ThreadsCountSchema,
      "The open threads and how many of them the user hasn't read (`thread_counts`).",
    ),
    unread_threads: doc(
      Schema.Array(UnreadThreadSchema),
      "Each open thread the user hasn't read, with its id, collapsed title when titled and the id of its newest unread message (`listing-publisher.unreadThreadHeaders`).",
    ),
  }),
  "What a serving page publishes for its neighbors (`listing-publisher.ts`). A neighbor substitutes its own default where the page runs a Leaf whose value for a field this one can't read (`presence.readPageListing`).",
);

const ServedLivePage = named(
  "LivePage",
  Schema.Struct({
    ...ServedPageListing.fields,
    page_key: Schema.String,
    url: BrowserUrl,
  }),
  "One of the machine's other live pages, with its published listing, stable key and current address (`presence.otherPages`).",
);

export const ServedFreshnessEvent = named(
  "FreshnessEvent",
  Schema.Struct({
    reading: Schema.String,
    drafts: Schema.Struct({ store: Schema.String, version: NonNegativeInt }),
  }),
  "The data of a `freshness` event on the stream `GET /api/stream` holds open (`sse.ts`), sent as the stream opens and whenever either reading moves: two readings the tab follows apart. `reading` names the page's own reading, the one an `/api/state` response carries; `drafts` names the store of the user's drafts `/api/drafts` responds with and its version (`drafts.ts`), which a keystroke moves without moving the page's reading.",
);

const ServedDraft = named(
  "Draft",
  Schema.Struct({
    attempt: Schema.String,
    text: Schema.String,
    parts: Schema.optionalKey(DraftPartsSchema),
    payload: Schema.optionalKey(AnyObject),
    held: Schema.optionalKey(Schema.String),
    heldAttempt: Schema.optionalKey(Schema.String),
    version: NonNegativeInt,
  }),
  "One draft the user is writing, the generation its last write made (`drafts.ts`): its attempt, words, which generations it was joined from (`browser/runtime/shared/draft-parts.ts`) and what its send depends on beside them, with the store's version at that write.",
);

export const ServedDraftsResponse = named(
  "DraftsResponse",
  Schema.Struct({
    store: Schema.String,
    version: NonNegativeInt,
    drafts: Schema.Record(Schema.String, ServedDraft),
  }),
  "The response `GET /api/drafts` gives, and what a served document carries of it (`lf-drafts`): every draft the user is writing on the page, by its context, with the store's identity and version. A sent or put-away draft is absent.",
);
export type ServedDraftsResponse = typeof ServedDraftsResponse.Type;

export const ServedDraftWriteResponse = named(
  "DraftWriteResponse",
  Schema.Struct({
    written: Schema.Boolean,
    settled: Schema.optionalKey(Schema.Literal(true)),
    store: Schema.String,
    version: NonNegativeInt,
    record: Schema.NullOr(ServedDraft),
  }),
  "The response `POST /api/draft` gives. The record is what the store now holds in the context. `written` says whether it took the write. `settled` says the offered generation was already put away.",
);
export type ServedDraftWriteResponse = typeof ServedDraftWriteResponse.Type;

export const ServedEventsResponse = named(
  "EventsResponse",
  Schema.Array(ServedEvent),
  "The response `GET /api/events` gives: the page's log as logged, for a reader that folds it itself, such as the render check or the agent journey. A tab reads the readings an `/api/state` response makes of it instead.",
);
export type ServedEventsResponse = typeof ServedEventsResponse.Type;

export const ServedTraceRow = named(
  "TraceRow",
  Schema.Union([
    Schema.Struct({
      type: Schema.Literal("on_screen"),
      ts: Schema.String,
      observed_at: doc(
        Schema.String,
        "When the stretch ended, by the clock of the browser that recorded it, which may have sent it later.",
      ),
      ms: doc(Schema.Finite, "How long the stretch lasted."),
      last_input_ms: Schema.optionalKey(
        doc(
          Schema.NullOr(Schema.Finite),
          "How far into it the user last pressed, typed or scrolled, absent or null where they did none.",
        ),
      ),
      focused: doc(Schema.Boolean, "Whether the page had the focus."),
      passages: Schema.optionalKey(
        doc(
          Schema.Array(Schema.Struct({ words: Schema.String, ms: Schema.Finite })),
          "Each passage shown in it, by the digest of its words, and for how long, which Unseen reads.",
        ),
      ),
    }),
    Schema.Struct({
      type: Schema.Literal("activity"),
      ts: Schema.String,
      presence: Schema.String,
      state: Schema.String,
      step: Schema.NullOr(Schema.String),
      turn_closed: doc(
        Schema.NullOr(Schema.String),
        "When the session's latest turn closed, null while it is open.",
      ),
      failed: Schema.optionalKey(Schema.NullOr(Schema.String)),
    }),
    Schema.Struct({
      type: Schema.Literal("server_exit"),
      ts: Schema.String,
      reason: Schema.String,
    }),
  ]),
  "One row of the page's private trace, with the fields a view reads: a stretch the page was on a screen (`browser/runtime/host/on-screen.ts`), a move of the agent's activity (`surroundings.ts`), or the page's server ending, after which nothing was recorded until it started again.",
);

export const ServedTraceResponse = named(
  "TraceResponse",
  Schema.Array(ServedTraceRow),
  "The response `GET /api/trace` gives (`trace.ts`), oldest first.",
);
export type ServedTraceResponse = typeof ServedTraceResponse.Type;

export const ServedPagesEvent = named(
  "PagesEvent",
  Schema.Struct({ reading: Schema.String, pages: Schema.Array(ServedLivePage) }),
  "The data of a `pages` event on the stream `GET /api/stream?pages=1` holds open (`sse.ts`), sent as the stream opens and whenever the machine's other live pages move: `pages` in title order (`listing-publisher.pagesFingerprint`), and `reading`, the token naming them. It holds no consistency with the page's own reading. A capture, such as an export or a render check's, and a sample list none.",
);

const ServedFoundPage = named(
  "FoundPage",
  Schema.Struct({
    page_key: Schema.String,
    title: Schema.String,
    ts: Schema.String,
    resume: Schema.NullOr(Schema.String),
    missing: NonNegativeInt,
    passage: Schema.Struct({
      voice: Schema.Literals(["title", "user", "agent", "heading", "page"]),
      text: Schema.String,
      ts: Schema.NullOr(Schema.String),
      target: Schema.NullOr(Schema.String),
      thread: Schema.NullOr(Schema.String),
    }),
  }),
  "A page of this machine, live or ended, or a session that never had one, that a search found (`pages/find.ts`): its key as a live page's listing gives it, its title, when the user or the agent last did something there, the command that goes back to a session with no page (null for a page), how many of the search's words it holds nowhere, and the passage that matches best. The passage says whose words it is, its text with U+0001 before and U+0002 after each matching word, when it was said, and the element or the thread to go to for it.",
);
export type ServedFoundPage = typeof ServedFoundPage.Type;

export const ServedFindResponse = named(
  "FindResponse",
  Schema.Struct({ pages: Schema.Array(ServedFoundPage) }),
  "The response `POST /api/find` gives, best match first.",
);

export const ServedOpenedPage = named(
  "OpenedPage",
  Schema.Struct({ url: BrowserUrl }),
  "The response `POST /api/pages/:key/open` gives: where a page with no server of its own is now served, until another is opened.",
);

export const ServedRefusal = named(
  "Refusal",
  Schema.Struct({ error: Schema.String }),
  "Any route's refusal of a request (`page-server.ts`): the words the page shows.",
);
export type ServedRefusal = typeof ServedRefusal.Type;

// --- JSON Schema projection for build tools and docs ---

/**
 * Point a reference to the state at the document's root, which it is, and put a
 * described `$ref` beside its description, where Effect wraps it in `allOf`.
 */
const settleRefs = (_key: string, value: unknown): unknown => {
  if (value === "#/$defs/State") return "#";
  if (!Predicate.isObject(value) || !Array.isArray(value["allOf"])) return value;
  const { allOf, ...rest } = value;
  return Object.assign(rest, ...allOf);
};

/** `child` as a reference to the `$defs` entry it extends, left open for it, and the fields it adds. */
const extending = (
  child: JsonSchemaObject,
  baseName: string,
  $defs: Record<string, JsonSchemaObject>,
): JsonSchemaObject => {
  const base = $defs[baseName]!;
  delete base["additionalProperties"];
  const { additionalProperties: _, properties, required, ...rest } = child;
  const added = Object.entries(properties as JsonSchemaObject).filter(
    ([key]) => !Object.hasOwn(base["properties"] as JsonSchemaObject, key),
  );
  return {
    ...rest,
    $ref: `#/$defs/${baseName}`,
    properties: Object.fromEntries(added),
    required: (required as ReadonlyArray<string>).filter((key) =>
      added.some(([name]) => name === key),
    ),
    unevaluatedProperties: false,
  };
};

/**
 * Compile the served-state schemas into one Draft 2020-12 JSON Schema document
 * (root `ServedState` + `$defs` in reading order) for `build/browser/server-schemas.ts`
 * and `dev/ts/lib/docs.ts`. Every `#` reference resolves in it, and `withLeafResources`
 * supplies the `leaf:` ones.
 */
export const servedStateJsonSchema = (): JsonSchemaObject => {
  const ordered = { Reading: ServedReading, ...definitions, Verb: ServedVerb };
  const { definitions: emitted } = JSON.parse(
    JSON.stringify(
      SchemaRepresentation.toJsonSchemaMultiDocument(
        SchemaRepresentation.toRepresentations([
          ServedState.ast,
          ...Object.values(ordered).map((schema) => schema.ast),
        ]),
        { onExcessProperty: "error" },
      ),
    ),
    settleRefs,
  ) as { definitions: Record<string, JsonSchemaObject> };
  const $defs = Object.fromEntries(
    Object.keys(ordered).map((name) => [name, emitted[name]!]),
  );
  $defs["LivePage"] = extending($defs["LivePage"]!, "PageListing", $defs);
  return { ...extending(emitted["State"]!, "Reading", $defs), $defs };
};
