/**
 * Canonical Effect Schema and TypeScript types for every JSON payload Leaf's
 * server serves a page's runtime (`/api/state`, `/api/event`, `/api/view`,
 * `/api/events`, `/api/news`, `/api/drafts`, `/api/draft`, `/api/samples`,
 * `/api/media`, `/api/files/<binding>`) and publishes for neighbor listings.
 *
 * Leaf alone writes these payloads, so nothing decodes them in flight: server
 * contract tests decode real readings with `{ onExcessProperty: "error" }`, the
 * browser build derives its contract types here, and `dev/ts/lib/docs.ts`
 * renders `docs/data-structures.html` from `servedStateJsonSchema()`. It is not
 * part of the page protocol: the serving Leaf supplies the runtime that reads
 * it, so changes need no protocol bump.
 *
 * Logged event records stay canonically defined in `kernel-registry.json` and
 * are referenced through `logged()`, whose runtime check delegates to
 * `server/source/schema.ts`. Verbs reuse `VerbSpecSchema` directly.
 */
import { Schema, SchemaAST, SchemaRepresentation } from "effect";
import type { Event, EventMap } from "../../browser/types/contract";
import { VerbSpecSchema } from "../source/registry";
import {
  type JsonSchemaObject,
  type JsonSchemaValidator,
  LEAF_RESOURCES,
  jsonValidator,
  withLeafResources,
} from "../source/schema";

type EventKind = keyof EventMap;

const NullableString = Schema.NullOr(Schema.String);
const NullableInt = Schema.NullOr(Schema.Int);
const Strings = Schema.Array(Schema.String);
const AnyObject = Schema.Record(Schema.String, Schema.Unknown);
const NonNegInt = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)));
const BrowserUrl = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((value) => URL.canParse(value) || "must be a valid URI", {
      toJsonSchema: () => ({ format: "uri" }),
    }),
  ),
);

const doc = <S extends Schema.Top>(schema: S, description: string) =>
  schema.annotate({ description });

const definitions: Array<Schema.Top> = [];

const named = <S extends Schema.Top>(
  identifier: string,
  schema: S,
  description?: string,
) => {
  const annotated = schema.annotate(
    description !== undefined ? { identifier, description } : { identifier },
  );
  if (identifier !== "Verb" && identifier !== "State") {
    definitions.push(annotated);
  }
  return annotated;
};

/**
 * Reference kernel event records (or one event property) from
 * `kernel-registry.json`, optionally adding served fields and closing the
 * result with `unevaluatedProperties: false`. Runtime validation delegates
 * lazily to `server/source/schema.ts`; JSON Schema export emits `leaf:` refs.
 */
function logged(): Schema.Codec<Event>;
function logged<K extends EventKind, P extends keyof EventMap[K] & string>(
  kind: K,
  field: P,
): Schema.Codec<Exclude<EventMap[K][P], undefined>>;
function logged<K extends EventKind>(
  kinds: K | ReadonlyArray<K>,
): Schema.Codec<EventMap[K]>;
function logged<K extends EventKind, F extends Schema.Struct.Fields>(
  kinds: K | ReadonlyArray<K>,
  added: F,
  options?: { readonly message?: true },
): Schema.Codec<EventMap[K] & Schema.Struct<F>["Type"]>;
function logged(
  target?: EventKind | ReadonlyArray<EventKind>,
  second?: string | Schema.Struct.Fields,
  options?: { readonly message?: true },
): Schema.Codec<unknown> {
  let fragment: JsonSchemaObject;
  const extraDefs: Record<string, JsonSchemaObject> = {};

  if (target === undefined) {
    fragment = { $ref: "leaf:event", unevaluatedProperties: false };
    extraDefs["leaf:event"] = {
      $id: "leaf:event",
      anyOf: Object.keys(LEAF_RESOURCES)
        .sort()
        .map((id) => ({ $ref: id })),
    };
  } else if (typeof second === "string") {
    fragment = { $ref: `leaf:event/${target as EventKind}#/properties/${second}` };
  } else {
    const kinds = Array.isArray(target) ? target : [target];
    const prefix = options?.message ? "leaf:message" : "leaf:event";
    if (options?.message) {
      for (const kind of kinds) {
        const base = LEAF_RESOURCES[`leaf:event/${kind}`]!;
        extraDefs[`leaf:message/${kind}`] = {
          ...base,
          $id: `leaf:message/${kind}`,
          properties: {
            ...(base["properties"] as Record<string, unknown>),
            text: { type: "string" },
          },
        };
      }
    }
    const baseRef: JsonSchemaObject =
      kinds.length === 1
        ? { $ref: `${prefix}/${kinds[0]!}` }
        : { anyOf: kinds.map((kind) => ({ $ref: `${prefix}/${kind}` })) };
    if (second !== undefined) {
      const addedDoc = Schema.toJsonSchemaDocument(Schema.Struct(second), {
        onExcessProperty: "error",
      });
      const addedSchema = addedDoc.schema as JsonSchemaObject;
      Object.assign(
        extraDefs,
        addedDoc.definitions as Record<string, JsonSchemaObject>,
      );
      fragment = {
        ...baseRef,
        properties: addedSchema["properties"],
        ...(Array.isArray(addedSchema["required"]) && addedSchema["required"].length > 0
          ? { required: addedSchema["required"] }
          : {}),
        unevaluatedProperties: false,
      };
    } else {
      fragment = { ...baseRef, unevaluatedProperties: false };
    }
  }

  let validate: JsonSchemaValidator | undefined;
  const check = Schema.makeFilter(
    (input: unknown) => {
      validate ??= jsonValidator(
        withLeafResources(
          Object.keys(extraDefs).length > 0
            ? { ...fragment, $defs: extraDefs }
            : fragment,
        ),
      );
      const err = validate(input);
      return err === null
        ? undefined
        : `${err.path.length > 0 ? err.path.join(".") : "(root)"}: ${err.message}`;
    },
    { toJsonSchema: () => fragment },
  );
  return Schema.Any.pipe(Schema.check(check)) as unknown as Schema.Codec<unknown>;
}

// --- Core atoms and shared references ---

export const ServedVerb = named("Verb", VerbSpecSchema);
export type ServedVerb = typeof ServedVerb.Type;

export const ServedEvent = named(
  "Event",
  logged(),
  "One logged event, exactly as `$events` declares its kind.",
);
export type ServedEvent = typeof ServedEvent.Type;

export const ServedEventReference = named(
  "EventReference",
  Schema.Struct({
    id: Schema.String,
    kind: Schema.String,
    seq: Schema.Int,
    ts: Schema.String,
    author: Schema.String,
  }),
  "The admitted event an answer or ending came from (`standing.eventReference`).",
);
export type ServedEventReference = typeof ServedEventReference.Type;

export const ServedProvenance = named(
  "Provenance",
  Schema.Struct({
    path: Schema.optionalKey(Schema.String),
    commit: Schema.optionalKey(Schema.String),
    dirty: Schema.optionalKey(Schema.Boolean),
    committed: Schema.optionalKey(Schema.String),
    installed: Schema.optionalKey(Schema.String),
  }),
  "Where a Leaf payload came from (`layer.payloadProvenance`): its commit and dirty bit, and its age as `committed` or `installed`.",
);
export type ServedProvenance = typeof ServedProvenance.Type;

export const ServedRevision = named(
  "Revision",
  Schema.Struct({
    revision: doc(Schema.Int, "The revision's number."),
    version: doc(NullableInt, "The version that stamped it, or null for a draft."),
    url: doc(
      Schema.String,
      "The revision's address below the page's root, as `/revisions/r2-<digest>.html`.",
    ),
    label: doc(
      Schema.String,
      "Its name, `vN` or a draft's (`revisions.revisionLabels`).",
    ),
    executable: doc(
      Schema.String,
      "The capture's executable identity, independent of stamps, which a client compares with its delivered document.",
    ),
    activated_at: doc(Schema.String, "When it went live."),
  }),
  "One revision's live address, stamp or draft label, and captured identity (`revisions.revisionDescriptor`).",
);
export type ServedRevision = typeof ServedRevision.Type;

export const ServedSubject = named(
  "Subject",
  Schema.Union([
    Schema.Struct({
      kind: Schema.Literals(["thread", "widget", "element"]),
      id: Schema.String,
    }),
    Schema.Struct({ kind: Schema.Literal("page") }),
  ]),
  "What a workflow or task stands on.",
);
export type ServedSubject = typeof ServedSubject.Type;

export const ServedWorkState = named(
  "WorkState",
  Schema.Literals(["waiting", "running", "stalled", "idle"]),
  "Where the page's agent work stands (`activity.ts`): `running` while the agent is observed at work on it, `stalled` while work is owed and nothing moves it, `waiting` while current work (an update or non-deferred own task) is owed and unstarted, or `idle` when no current work is owed (including pages with only `later` own tasks).",
);
export type ServedWorkState = typeof ServedWorkState.Type;

export const ServedStallReason = named(
  "StallReason",
  Schema.Literals(["stopped", "quiet", "undelivered"]),
  "Why a `stalled` page activity stopped moving (`activity.ts`): `stopped`, `quiet`, or `undelivered`.",
);
export type ServedStallReason = typeof ServedStallReason.Type;

export const ServedIntervention = named(
  "Intervention",
  Schema.NullOr(Schema.Literals(["terminal", "nudge", "reclaim"])),
  "Operational intervention the page asks of the user (`activity.ts`): `terminal` when a dialog in the agent's own window holds its turn, `nudge` when the agent is away with a stranded update nothing will pick up, `reclaim` when no session holds the page while updates still await an answer, or null when none is needed.",
);
export type ServedIntervention = typeof ServedIntervention.Type;

export const ServedWorkflowState = named(
  "WorkflowState",
  Schema.Literals(["waiting", "running", "stalled"]),
  "Where an open workflow stands (`standing.ts`): `waiting` on the agent, `running` while a turn holds it, or `stalled` while nothing moves it.",
);
export type ServedWorkflowState = typeof ServedWorkflowState.Type;

export const ServedRecordState = named(
  "RecordState",
  Schema.Literals(["waiting", "running", "stalled", "later", "on_hold", "ended"]),
  "Where a question or task stands (`standing.ts`): `waiting` on its next actor, `running` while the agent is observed at work on it, `stalled` while it is owed and nothing moves it, `later` when deferred, `on_hold` when waiting externally, or `ended` once it has ended, with its `outcome`. The log alone says `waiting`, `later`, `on_hold`, or `ended`; `activity.ts` is the one producer of `running` and `stalled`.",
);
export type ServedRecordState = typeof ServedRecordState.Type;

export const ServedWorkReason = named(
  "WorkReason",
  Schema.NullOr(
    Schema.Literals(["terminal", "stopped", "quiet", "undelivered", "handed_back"]),
  ),
  "What a state leaves out (`standing.ts`). Under `running`: `terminal`, the agent's turn waits on the user in its own window. Under `waiting`: `terminal`, an update that turn has not started waits behind the same window; `handed_back`, the harness gave up and handed it back. Under `stalled`: `stopped`, the turn that took it in was seen to end before answering, or the start on it no longer holds since its session's generation ended or another session took the page; `quiet`, another session's start or a pickup nothing has renewed within the working grace; `undelivered`, no turn has taken it in past the pickup grace.",
);
export type ServedWorkReason = typeof ServedWorkReason.Type;

export const ServedOutcome = named(
  "Outcome",
  Schema.NullOr(Schema.Literals(["done", "failed", "dropped"])),
  "How an `ended` piece of work ended, or null while it is open.",
);
export type ServedOutcome = typeof ServedOutcome.Type;

export const ServedWorkKind = named(
  "WorkKind",
  Schema.Literals(["working", "terminal"]),
  "The step a harness observed the agent taking: `working`, or `terminal`, waiting on the user in its own terminal in a dialog it does not name. The browser words each one (`runtime/state/activity-words.js`).",
);
export type ServedWorkKind = typeof ServedWorkKind.Type;

// --- Activity & workflows ---

const ActivityCounts = doc(
  Schema.Struct({
    running: Schema.Int,
    waiting: Schema.Int,
    stalled: Schema.Int,
    undelivered: Schema.Int,
  }),
  "The answers the agent owes, each counted once: as `undelivered` where no turn has taken its update in and nothing is at work on it, and otherwise by where its update stands.",
);

const CompactActivityBase = {
  detail: Schema.String,
  counts: ActivityCounts,
  ts: NullableString,
  next_transition_at: NullableString,
};

const compactActivityBranches = <F extends Schema.Struct.Fields>(extra: F) =>
  [
    Schema.Struct({
      presence: doc(
        Schema.Literals(["here", "away"]),
        "Whether anyone is there to take input: `here`, `away` between turns, or `gone` when no session holds the page.",
      ),
      state: Schema.Literal("running"),
      reason: Schema.Null,
      intervention: Schema.NullOr(Schema.Literal("terminal")),
      observed: Schema.String,
      observed_kind: Schema.NullOr(ServedWorkKind),
      ...CompactActivityBase,
      ...extra,
    }),
    Schema.Struct({
      presence: Schema.Literals(["here", "away", "gone"]),
      state: Schema.Literal("stalled"),
      reason: ServedStallReason,
      intervention: Schema.NullOr(Schema.Literals(["nudge", "reclaim"])),
      observed: Schema.Literal(""),
      observed_kind: Schema.Null,
      ...CompactActivityBase,
      ...extra,
    }),
    Schema.Struct({
      presence: Schema.Literals(["here", "away", "gone"]),
      state: Schema.Literal("waiting"),
      reason: Schema.Null,
      intervention: Schema.NullOr(Schema.Literal("reclaim")),
      observed: Schema.Literal(""),
      observed_kind: Schema.Null,
      ...CompactActivityBase,
      ...extra,
    }),
    Schema.Struct({
      presence: Schema.Literals(["here", "away", "gone"]),
      state: Schema.Literal("idle"),
      reason: Schema.Null,
      intervention: Schema.Null,
      observed: Schema.Literal(""),
      observed_kind: Schema.Null,
      ...CompactActivityBase,
      ...extra,
    }),
  ] as const;

export const ServedCompactActivity = named(
  "CompactActivity",
  Schema.Union(compactActivityBranches({})),
  "The bounded page-status reading shared whole by served state (`Activity`) and published page listings (`PageListing.activity`): attendance (`presence`), a lossy agent headline the server owns (`state` + `reason` when stalled), and any operational `intervention` the user must take, kept independent of Questions and unread threads (`activity.canonicalActivity`).",
);
export type ServedCompactActivity = typeof ServedCompactActivity.Type;

export const ServedActivity = named(
  "Activity",
  Schema.Union(
    compactActivityBranches({
      detail_source: Schema.NullOr(
        Schema.Struct({ event_id: Schema.String, item: Schema.String }),
      ),
      answers: doc(
        Strings,
        "The ids of the tasks updates opened whose next actor is the agent: the answers it owes (`activity.canonicalActivity`).",
      ),
    }),
  ),
  "The page's one reading of where the agent's side of its work stands (`activity.canonicalActivity`), extending `CompactActivity` with local `detail_source` and `answers`.",
);
export type ServedActivity = typeof ServedActivity.Type;

const WorkflowLinePresent = {
  detail: Schema.String,
  detail_seq: doc(
    Schema.Int,
    "The log position of the start whose line `detail` is, which places the thread's working message among its messages.",
  ),
};
const WorkflowLineAbsent = { detail: Schema.Null, detail_seq: Schema.Null };

export const ServedWorkflowLine = named(
  "WorkflowLine",
  Schema.Union([Schema.Struct(WorkflowLinePresent), Schema.Struct(WorkflowLineAbsent)]),
  "A workflow's last explicit work line comes from a start record, so its text and log position arrive together (`workflows.ts`); a failed delivery has neither.",
);
export type ServedWorkflowLine = typeof ServedWorkflowLine.Type;

const WorkflowBase = {
  id: Schema.String,
  input: Schema.String,
  message: doc(
    NullableString,
    "The message a thread input is said in, which shows its delivery: its own, or for a revision the message it rewrote.",
  ),
  seq: Schema.Int,
  coordinate: Strings,
  task: doc(
    NullableString,
    "The id of the task this update serves (`workflows.handedOver`): its own, or for an older input in a run of turns the newest's; null for an update that owes nothing.",
  ),
  state: ServedWorkflowState,
  reason: ServedWorkReason,
  taken_in: doc(
    Schema.Boolean,
    "Whether a turn of the agent's has taken it in: a harness opened it into one, handed it back, or the agent started or began answering it.",
  ),
  ts: NullableString,
  delivery_seq: NullableInt,
  delivery_session: NullableString,
  delivery_turn: NullableString,
  handed_seq: doc(
    NullableInt,
    "The first pickup that handed the input toward a session, queued or opened, which a start on it must come after (`activity.holdingStart`), or null before any.",
  ),
  agent: NullableString,
  session: NullableString,
  failure: Schema.NullOr(
    doc(
      Schema.Struct({ id: Schema.String, attempt: NullableString }),
      "The failure record that answered the update, which the browser's news names it by.",
    ),
  ),
  started_by: doc(
    Schema.Array(
      Schema.Struct({
        item: Schema.String,
        session: NullableString,
        turn: NullableString,
        seq: Schema.Int,
        ts: Schema.String,
        text: Schema.String,
      }),
    ),
    "The starts that take the update in hand, each with its line, from which the hooks read whether one holds it now and what the agent has marked running (`activity.startHolds`).",
  ),
  thread: doc(
    NullableString,
    "The thread it stands in: a thread input's own, a widget in a message's thread, or null for a page widget.",
  ),
};

const WidgetSubjectFields = {
  subject: Schema.Struct({ kind: Schema.Literal("widget"), id: Schema.String }),
  revision: Schema.Int,
};
const ThreadSubjectFields = {
  subject: Schema.Struct({ kind: Schema.Literal("thread"), id: Schema.String }),
  revision: NullableInt,
};

export const ServedWorkflow = named(
  "Workflow",
  Schema.Union([
    Schema.Struct({ ...WorkflowBase, ...WidgetSubjectFields, ...WorkflowLinePresent }),
    Schema.Struct({ ...WorkflowBase, ...WidgetSubjectFields, ...WorkflowLineAbsent }),
    Schema.Struct({ ...WorkflowBase, ...ThreadSubjectFields, ...WorkflowLinePresent }),
    Schema.Struct({ ...WorkflowBase, ...ThreadSubjectFields, ...WorkflowLineAbsent }),
  ]),
  "One update the user handed over that has not settled, as its delivery (`workflows.ts`), standing where `activity.ts` reads it.",
);
export type ServedWorkflow = typeof ServedWorkflow.Type;

export const ServedStart = named(
  "Start",
  Schema.Struct({
    id: Schema.String,
    item: Schema.String,
    text: Schema.String,
    seq: Schema.Int,
    ts: Schema.String,
    agent: NullableString,
    session: NullableString,
    turn: NullableString,
  }),
  "A start in force on an item (`tasks.startReading`): the line the agent said of it, when, by whom, and the turn it holds the item for.",
);
export type ServedStart = typeof ServedStart.Type;

// --- History, anchors, and messages ---

export const ServedAnchor = named(
  "Anchor",
  Schema.NullOr(logged("comment", "anchor")),
  "Where a thread stands on the page, as a comment, reply or revision places it, or null.",
);
export type ServedAnchor = typeof ServedAnchor.Type;

const ActionWordsOptional = {
  chosen: Schema.optionalKey(Strings),
  unit: Schema.optionalKey(Schema.String),
  to: Schema.optionalKey(Schema.String),
  value: Schema.optionalKey(Schema.Unknown),
  verb: Schema.optionalKey(Schema.String),
};

export const ServedActionWords = named(
  "ActionWords",
  Schema.Union([
    Schema.Struct({
      ...ActionWordsOptional,
      form: Schema.Literal("choice"),
      chosen: Strings,
    }),
    Schema.Struct({
      ...ActionWordsOptional,
      form: Schema.Literal("move"),
      unit: Schema.String,
    }),
    Schema.Struct({ ...ActionWordsOptional, form: Schema.Literal("edit") }),
    Schema.Struct({
      ...ActionWordsOptional,
      form: Schema.Literal("set"),
      value: Schema.Unknown,
    }),
    Schema.Struct({
      ...ActionWordsOptional,
      form: Schema.Literal("answer"),
      chosen: Strings,
    }),
    Schema.Struct({
      ...ActionWordsOptional,
      form: Schema.Literal("verb"),
      verb: Schema.String,
    }),
  ]),
  "What an action did, in its record form's terms and its own document's words (`facts.ts`).",
);
export type ServedActionWords = typeof ServedActionWords.Type;

const ThreadRef = Schema.NullOr(Schema.Struct({ id: Schema.String }));
const CommentAbout = Schema.NullOr(logged("comment", "about"));
const CommentHolds = Schema.NullOr(logged("comment", "holds"));

const HistoryRowBase = {
  id: Schema.String,
  ts: Schema.String,
  author: Schema.String,
  agent: NullableString,
  withdrawn: Schema.Boolean,
  thread: Schema.optionalKey(ThreadRef),
  anchor: Schema.optionalKey(ServedAnchor),
  about: Schema.optionalKey(CommentAbout),
  emoji: Schema.optionalKey(Schema.String),
  holds: Schema.optionalKey(CommentHolds),
  drawing: Schema.optionalKey(Schema.Boolean),
  excerpt: Schema.optionalKey(NullableString),
  widget: Schema.optionalKey(Schema.String),
  action: Schema.optionalKey(ServedActionWords),
  value: Schema.optionalKey(Schema.Unknown),
  version: Schema.optionalKey(Schema.Int),
};

export const ServedHistoryRow = named(
  "HistoryRow",
  Schema.Union([
    Schema.Struct({
      ...HistoryRowBase,
      kind: Schema.Literal("comment"),
      anchor: ServedAnchor,
      about: CommentAbout,
    }),
    Schema.Struct({
      ...HistoryRowBase,
      kind: Schema.Literals(["reply", "edit", "resolve", "reopen"]),
      thread: ThreadRef,
    }),
    Schema.Struct({
      ...HistoryRowBase,
      kind: Schema.Literal("action"),
      widget: Schema.String,
      action: ServedActionWords,
    }),
    Schema.Struct({
      ...HistoryRowBase,
      kind: Schema.Literal("report"),
      widget: Schema.String,
      value: Schema.Unknown,
      excerpt: NullableString,
    }),
    Schema.Struct({
      ...HistoryRowBase,
      kind: Schema.Literal("version"),
      version: Schema.Int,
      excerpt: NullableString,
    }),
  ]),
  "One logged event as a history feed reads it (`facts.history`). Which of the optional fields a row carries follows its kind.",
);
export type ServedHistoryRow = typeof ServedHistoryRow.Type;

export const ServedMessageEdited = named(
  "MessageEdited",
  Schema.Struct({
    id: Schema.String,
    seq: Schema.Int,
    ts: Schema.String,
    was: Schema.String,
  }),
  "The user's latest rewrite of a message, and the words it replaced (`threads.rewritten`).",
);
export type ServedMessageEdited = typeof ServedMessageEdited.Type;

export const ServedMessageWithdrawn = named(
  "MessageWithdrawn",
  Schema.Struct({ id: Schema.String, ts: Schema.String, was: Schema.String }),
  "The undo that took a message back while something still stood on it, and what it said; the message keeps its place with no words and no mark (`threads.messageReading`).",
);
export type ServedMessageWithdrawn = typeof ServedMessageWithdrawn.Type;

export const ServedMessage = named(
  "Message",
  logged(
    ["comment", "reply"],
    {
      agent: Schema.optionalKey(Schema.String),
      html: Schema.optionalKey(
        doc(
          Schema.Literal(true),
          "An agent's message whose current Markdown holds HTML (`threads.threadStructure`), which the browser draws as markup.",
        ),
      ),
      content_version: Schema.String,
      completed_by: Schema.optionalKey(
        doc(
          NullableString,
          "What ended this progress message (`activity.progressEnds`): the agent message that superseded it, which hides it only while that message is presented, or null where its work or session generation ended.",
        ),
      ),
      edited: Schema.optionalKey(ServedMessageEdited),
      withdrawn: Schema.optionalKey(ServedMessageWithdrawn),
    },
    { message: true },
  ),
  "A logged comment or reply as a served thread holds it, with its latest edit's words, and its current content version (`threads.contentVersion`), which the browser marks read once its words have been shown. An agent's message carries the name it is shown under as `agent` (`events.agentName`).",
);
export type ServedMessage = typeof ServedMessage.Type;

export const ServedContentVersion = named(
  "ContentVersion",
  Schema.Struct({
    message: doc(Schema.String, "The message's event id."),
    version: doc(
      Schema.String,
      "The content version's id, which a `read` event names.",
    ),
  }),
  "One version of an agent message's content: the message, and its latest edit's id or else its own (`threads.contentVersion`).",
);
export type ServedContentVersion = typeof ServedContentVersion.Type;

// --- Questions, tasks, and work lists ---

export const ServedAnswer = named(
  "Answer",
  Schema.Struct({
    value: Schema.Unknown,
    words: Schema.optionalKey(
      doc(
        Strings,
        "What the user answered a widget's question with in their own words, beside what `value` records (`$verbs.words`).",
      ),
    ),
    event: Schema.NullOr(ServedEventReference),
  }),
);
export type ServedAnswer = typeof ServedAnswer.Type;

export const ServedPrompt = named(
  "Prompt",
  Schema.Struct({
    text: NullableString,
    target: doc(
      NullableString,
      "Where the user goes to answer: the id of the group the author declares round a widget, or of the widget itself, or of the thread or widget an update stands on; null for a message, whose thread supplies navigation.",
    ),
  }),
);
export type ServedPrompt = typeof ServedPrompt.Type;

export const ServedWidgetQuestionSource = named(
  "WidgetQuestionSource",
  Schema.Struct({
    kind: Schema.Literal("widget"),
    id: Schema.String,
    tag: Schema.String,
  }),
  "A widget asks the question, as its `awaits` declares: `id` is the widget's, `tag` its element's.",
);
export type ServedWidgetQuestionSource = typeof ServedWidgetQuestionSource.Type;

export const ServedMessageQuestionSource = named(
  "MessageQuestionSource",
  Schema.Struct({ kind: Schema.Literal("message"), id: Schema.String }),
  "An agent's message asks the question in words: `id` is the message that first asked it.",
);
export type ServedMessageQuestionSource = typeof ServedMessageQuestionSource.Type;

export const ServedUpdateTaskSource = named(
  "UpdateTaskSource",
  Schema.Struct({
    kind: Schema.Literal("update"),
    id: Schema.String,
    subject: ServedSubject,
  }),
  "An update the user handed over opened the task: `id` is the input's event, `subject` the thread or widget it stands on. A press on a page widget stands on no thread and is answered by `leaf task status … done`; any other is answered by a reply.",
);
export type ServedUpdateTaskSource = typeof ServedUpdateTaskSource.Type;

export const ServedOwnTaskSource = named(
  "OwnTaskSource",
  Schema.Struct({
    kind: Schema.Literal("task"),
    id: Schema.String,
    subject: ServedSubject,
  }),
  "The agent opened the task itself, by a `task` event or a reply carrying `task`: `id` is that event, `subject` what it stands on.",
);
export type ServedOwnTaskSource = typeof ServedOwnTaskSource.Type;

const RecordStandingFields = {
  id: Schema.String,
  prompt: ServedPrompt,
  next_actor: Schema.NullOr(Schema.Literals(["user", "agent"])),
  state: ServedRecordState,
  reason: ServedWorkReason,
  outcome: ServedOutcome,
};

const QuestionBase = {
  ...RecordStandingFields,
  end: doc(
    Schema.Null,
    "A question has no end of the agent's: its answer or its thread's closing ends it.",
  ),
  answered: doc(
    Schema.Boolean,
    "Whether the user's own answer stands on it (`standing.answered`).",
  ),
};

const MessageAnswer = Schema.Struct({
  ...ServedAnswer.fields,
  value: Schema.Struct({
    text: Schema.optionalKey(Schema.String),
    emoji: Schema.optionalKey(Schema.String),
  }),
});

export const ServedQuestion = named(
  "Question",
  Schema.Union([
    Schema.Struct({
      ...QuestionBase,
      source: ServedWidgetQuestionSource,
      thread: Schema.Null,
      message: Schema.Null,
      answer: Schema.NullOr(ServedAnswer),
    }),
    Schema.Struct({
      ...QuestionBase,
      source: ServedWidgetQuestionSource,
      thread: Schema.String,
      message: Schema.String,
      answer: Schema.NullOr(ServedAnswer),
    }),
    Schema.Struct({
      ...QuestionBase,
      source: ServedMessageQuestionSource,
      thread: Schema.String,
      message: Schema.String,
      answer: Schema.NullOr(MessageAnswer),
    }),
  ]),
  "A question on the user, which a widget or an agent's message asks (`questions.ts`). It says where it stands in the fields every record does (`standing.ts`). The source owns the canonical value; its id includes its source's kind (`widget:<id>`, `message:<id>`) so authored ids and message ids cannot collide.",
);
export type ServedQuestion = typeof ServedQuestion.Type;

const TaskEnd = doc(
  Schema.NullOr(
    Schema.Struct({
      detail: NullableString,
      event: doc(
        Schema.Struct({
          id: Schema.String,
          seq: Schema.Int,
          ts: Schema.String,
          author: Schema.String,
        }),
        "The ending's reference, which names no kind.",
      ),
    }),
  ),
  "On an own task: how the agent ended it, by `leaf task status ... done|failed|dropped`; where the result is, or why there is none.",
);

const TaskBase = {
  ...RecordStandingFields,
  thread: NullableString,
  end: TaskEnd,
  answered: doc(
    Schema.Boolean,
    "Whether the answer to its update stands on it (`standing.answered`), and not an end the agent recorded.",
  ),
};

const UpdateAnswer = Schema.Struct({ ...ServedAnswer.fields, value: Schema.Null });

export const ServedTask = named(
  "Task",
  Schema.Union([
    Schema.Struct({
      ...TaskBase,
      source: ServedUpdateTaskSource,
      message: NullableString,
      answer: Schema.NullOr(UpdateAnswer),
      taken_in: doc(
        Schema.Boolean,
        "On an update's task: whether a turn of the agent's has taken it in.",
      ),
      workflow: doc(
        NullableString,
        "On an update's task: the id of the workflow it stands by, the strongest serving it, or null once nothing does.",
      ),
    }),
    Schema.Struct({
      ...TaskBase,
      source: ServedOwnTaskSource,
      message: Schema.Null,
      answer: Schema.Null,
      waiting_on: doc(
        NullableString,
        "On an own task: what its work waits on, in the agent's words, while `on_hold` (`tasks`), or null.",
      ),
      gates: doc(
        Strings,
        "On an own task: the widget question ids it explicitly gates out of Questions while open (`tasks`).",
      ),
      steps: doc(
        Strings,
        "On an own task: the ids of the questions and tasks opened under it, in order, which make it a goal (`goals.goalSteps`).",
      ),
      leading: doc(
        NullableString,
        "On an own task: the id of the open record under it that speaks for it, or null where it speaks for itself (`goals.goalLeads`).",
      ),
      start: doc(
        Schema.NullOr(ServedStart),
        "On an own task: the start in force on it, whose text is the line the agent last said of it, or null.",
      ),
      seq: Schema.Int,
      ts: Schema.String,
      agent: NullableString,
      session: NullableString,
      revision: NullableInt,
    }),
  ]),
  "A task on the agent, opened by an update the user handed over or by the agent itself (`tasks.ts`); `source` says which. It says where it stands in the fields every record does (`standing.ts`). Its id is the event that opened it: the update, or the agent's `task` event or reply.",
);
export type ServedTask = typeof ServedTask.Type;

const WorkListRowBase = {
  id: doc(
    Schema.String,
    "The question or task, whose record is the view's `questions` or `tasks` entry.",
  ),
  subject: ServedSubject,
  thread: doc(NullableString, "The thread it stands in, or null."),
  also: doc(
    Strings,
    "The other questions the user answers at the same place, each a view's `questions` entry: the further questions a thread's reply answers, and on a question's row those of a thread about it.",
  ),
};

export const ServedWorkListRow = named(
  "WorkListRow",
  Schema.Union([
    Schema.Struct({
      kind: doc(Schema.Literal("question"), "The record's side: `question` or `task`."),
      owner: doc(
        Schema.Literal("user"),
        "The list the row stands on, or stood on before Done.",
      ),
      ...WorkListRowBase,
    }),
    Schema.Struct({
      kind: Schema.Literal("task"),
      owner: Schema.Literals(["user", "agent"]),
      ...WorkListRowBase,
    }),
  ]),
  "One row of Questions, Tasks or Done (`activity.workLists`); `owner` names its list. It names its record by `id` and that record's side by `kind`: a `question`, the view's `questions` entry, or a `task`, the view's `tasks` entry, as a plan step's `item` does. The record says where it stands, whether the agent has it in hand and how a done one ended.",
);
export type ServedWorkListRow = typeof ServedWorkListRow.Type;

// --- Threads, projections, views, and browser reading ---

export const ServedThread = named(
  "Thread",
  Schema.Struct({
    id: Schema.String,
    title: NullableString,
    anchor: ServedAnchor,
    gone_element: doc(
      Schema.NullOr(
        Schema.Struct({ tag: Schema.String, name: Schema.String, says: Schema.String }),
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
      "The widget whose outlet holds the thread, where its root names that widget and nothing else (`threads.threadOutlet`), or null.",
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

export const ServedProjection = named(
  "Projection",
  Schema.Struct({
    entries: doc(
      Schema.Array(
        Schema.Struct({
          event: logged(["action", "report"]),
          coordinate: Schema.Tuple([Schema.String, Schema.String, Schema.String]),
          spec: ServedVerb.annotateKey({
            description:
              "The operation the event was admitted under, by the immutable registry of the revision that interpreted it, which may differ from the active document's. Browser folds read this rather than reinterpreting history through whichever registry the current DOM selected.",
          }),
          value: doc(
            Schema.Unknown,
            "The record of the action as it stands, which the browser folds rather than the event's own detail: a revision that rewrote a member of the set an `attribute` record holds leaves the set without that member.",
          ),
          scope: Schema.Literals(["page", "thread"]),
          restated: Strings,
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
    desired: Strings,
  }),
  "One declared state projection (`served-page.browserProjection`).",
);
export type ServedProjection = typeof ServedProjection.Type;

export const ServedViewDocument = named(
  "ViewDocument",
  Schema.Struct({ revision: Schema.Int, projection: ServedProjection }),
  "A revision's document as a view serves it: its widget state's projection under the registry it captured (`served-page.browserDocument`).",
);
export type ServedViewDocument = typeof ServedViewDocument.Type;

export const ServedViewResponse = named(
  "ViewResponse",
  Schema.Struct({ document: ServedViewDocument }),
  "The response `GET /api/view` gives (`page-source.ts`): what a comparison folds of one revision at an exact log boundary.",
);
export type ServedViewResponse = typeof ServedViewResponse.Type;

export const ServedView = named(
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

export const ServedBrowser = named(
  "Browser",
  Schema.Struct({
    basis: doc(
      Schema.Struct({
        through_seq: Schema.Int,
        key: Schema.optionalKey(Schema.String),
      }),
      "The log position the reading was taken through, and, in an answer a page server sent, `key`, the reading's name, which a request sends back in `Leaf-Held-Basis` to be answered with only what changed since (`Tail`).",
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
  "One published source (`data.readSource`) or bound file (`data.fileSources`), with its metadata and value or error. Sources with neither are omitted by `read_data`.",
);

export const ServedReading = named(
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
        }),
      ),
      "Each stamped version with its revision and address (`revisions.versionDescriptors`).",
    ),
    revision_labels: doc(
      Schema.Record(Schema.String, Schema.String),
      "Each revision's name, `vN` or a draft's, by revision number (`revisions.revisionLabels`).",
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
      "Why activating the page's authored source failed once handed over (`activity.sourceHandedOver`), or null while valid or before a live claimant hands the save over.",
    ),
    data: doc(
      Schema.Struct({
        version: Schema.String,
        sources: Schema.optionalKey(Schema.Record(Schema.String, DataSourceEntry)),
      }),
      "The page's data sources, each with its value (`data.readData`). A whole answer to a tab that names this `version` in `Leaf-Data-Version` leaves out `sources`, which the tab restores from the reading it holds; a `Tail` carries only the sources that changed.",
    ),
    files: doc(
      Schema.Record(Schema.String, Schema.Struct({ label: Schema.String })),
      "Each bound file, by binding (`page-inputs.boundFiles`): its label, the name the browser shows for it, an unreadable file's included. The file itself is the source under the binding's id in `data`, whose run moves with each write.",
    ),
    handover: doc(
      Schema.Struct({
        ts: Schema.optionalKey(
          doc(
            Schema.String,
            "When the agent last handed the page over; absent before the first `handover`.",
          ),
        ),
      }),
      "When the agent last handed the page over (`activity.handover`), as `presence.ts` reads it; that module owns the presence fields below.",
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
          state: Schema.Literals(["busy", "terminal", "idle"]),
          since: Schema.String,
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
      "Whether the nudge the claimant's next input gets would start a turn of its session's (`Harness.input_wakes`).",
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
    "The token of the page's own facts this answer read (`page-inputs.joinReading`), which the `reading` a news answer names is compared with. No other page moves it.",
  ),
  release: Schema.optionalKey(
    doc(Schema.String, "The leaf.page release that served the page."),
  ),
}).annotate({
  identifier: "State",
  title: "Served state",
  description:
    "The response `GET /api/state` serves a page's runtime, which a served document carries as its first answer (`data-lf-first-answer`, `assets.serveDocument`), the POST /api/event response carries as `state`, and leaf.page publishes as `/_leaf/state/*.json`: `Reading`, which `served-page.buildServedReading` composes, with what the serving route adds; a request naming a reading the tab holds may be answered with a `Tail` instead.",
});
export type ServedState = typeof ServedState.Type;

// --- Tail patches, endpoint responses, drafts, and neighbor listings ---

export type ServedChange =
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

export const ServedChange: Schema.Codec<ServedChange> = named(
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
  "One change a `Tail` makes to the reading it starts from, at `at`, a path of keys through its objects from the root of what it changes: the reading, or for a change inside a list's item, that item (`tail.ts`).",
);

export const ServedTail = named(
  "Tail",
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
  "What a page server sends a tab in place of a reading when the tab's request names, in `Leaf-Held-Basis`, the `browser.basis.key` of a reading it holds and the server still remembers that reading (`tail.ts`). The browser applies `patch` to the reading `since` names and completes the whole answer from it (`completeState` in `transport/server-client.js`).",
);
export type ServedTail = typeof ServedTail.Type;

export const ServedFinding = named(
  "Finding",
  Schema.Struct({
    code: Schema.String,
    severity: Schema.Literals(["error", "advice"]),
    at: Schema.optionalKey(Schema.String),
    values: Schema.optionalKey(AnyObject),
  }),
  "What a refusal refused on (`refusals.findingToJson`, less its words). The browser shows the refusal's `error` instead.",
);
export type ServedFinding = typeof ServedFinding.Type;

const StateOrTail = Schema.Union([ServedState, ServedTail]);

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
        state: StateOrTail,
      }),
      "Accepted, with the event the log holds for it and the page's state, which holds the event's receipt (`event-endpoint.withState`).",
    ),
    doc(
      Schema.Struct({
        ok: Schema.Literal(false),
        final: Schema.Literal(true),
        error: Schema.String,
        findings: Schema.Array(ServedFinding),
        attempt: Schema.optionalKey(
          doc(Schema.Unknown, "The posted `attempt`, echoed as it came."),
        ),
        state: Schema.optionalKey(StateOrTail),
      }),
      "Refused, and final: nothing was appended. `error` is the words the tab shows its user. A refusal admission made carries `state`, which restores the tab from current truth; a gate's refusal (`page-server.ts`) carries none.",
    ),
    doc(
      Schema.Struct({
        ok: Schema.Literal(false),
        error: Schema.String,
        attempt: Schema.optionalKey(
          doc(Schema.Unknown, "The posted `attempt`, echoed as it came."),
        ),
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

export const ServedMediaResponse = named(
  "MediaResponse",
  Schema.Struct({ path: Schema.String }),
  "The response `POST /api/media` gives: the stored image's page-relative path (`media.storeUploadedMedia`).",
);
export type ServedMediaResponse = typeof ServedMediaResponse.Type;

export const ServedFileSnapshot = named(
  "FileSnapshot",
  Schema.Struct({ label: Schema.String, text: Schema.String, revision: Schema.String }),
  "One bound file as `GET` and a successful `POST /api/files/<binding>` answer it (`file_bindings`): its name, its text with LF line endings, and the revision a save names.",
);
export type ServedFileSnapshot = typeof ServedFileSnapshot.Type;

export const ServedStaleFile = named(
  "StaleFile",
  Schema.Struct({ error: Schema.String, current: ServedFileSnapshot }),
  "A save refused because the file changed since the revision it named, with the file as it is now.",
);
export type ServedStaleFile = typeof ServedStaleFile.Type;

const DEFAULT_COMPACT_ACTIVITY: ServedCompactActivity = {
  presence: "away",
  state: "idle",
  reason: null,
  intervention: null,
  detail: "",
  observed: "",
  observed_kind: null,
  counts: { running: 0, waiting: 0, stalled: 0, undelivered: 0 },
  ts: null,
  next_transition_at: null,
};

export const ServedPageListing = named(
  "PageListing",
  Schema.Struct({
    title: Schema.String.annotate({ default: "Untitled page" }),
    claim_session: NullableString.annotate({
      description:
        "The claimant session's id in its harness, or null, by which a reader can tell which running session the page belongs to.",
      default: null,
    }),
    session_name: NullableString.annotate({
      description:
        "What the claimant session's harness calls it (`Harness.session_name`), or null where the harness names it nothing, by which a reader can name the session.",
      default: null,
    }),
    session_cwd: NullableString.annotate({
      description: "The claimant session's working directory, or null.",
      default: null,
    }),
    agent: Schema.String.annotate({
      description: "The agent's display name (`presence.pageAgent`).",
      default: "Agent",
    }),
    activity: ServedCompactActivity.annotateKey({ default: DEFAULT_COMPACT_ACTIVITY }),
    questions: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        kind: Schema.String,
        title: NullableString,
        target: NullableString,
        thread: NullableString,
      }),
    ).annotate({
      description:
        "Questions' rows in display order (`listing-publisher.questionRows`), empty on a developer preview. Each row names its question or task, source kind (`widget`, `message` or `update`), collapsed title when named, scroll target when on the page and thread when in one.",
      default: [],
    }),
    threads: Schema.Struct({ open: NonNegInt, unread: NonNegInt }).annotate({
      description:
        "The open threads and how many of them the user hasn't read (`thread_counts`).",
      default: { open: 0, unread: 0 },
    }),
    unread_threads: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        title: NullableString,
        last_unread: Schema.String,
      }),
    ).annotate({
      description:
        "Each open thread the user hasn't read, with its id, collapsed title when titled and the id of its newest unread message (`listing-publisher.unreadThreadHeaders`).",
      default: [],
    }),
  }),
  "What a serving page publishes for its neighbors (`listing-publisher.ts`). A neighbor shows a field's `default` where the page runs a Leaf whose value for it this one can't read (`presence.readPageListing`).",
);
export type ServedPageListing = typeof ServedPageListing.Type;

export const ServedLivePage = named(
  "LivePage",
  Schema.Struct({
    ...ServedPageListing.fields,
    page_key: Schema.String,
    url: BrowserUrl,
  }),
  "One of the machine's other live pages, with its published listing, stable key and current address (`presence.otherPages`).",
);
export type ServedLivePage = typeof ServedLivePage.Type;

export const ServedNewsEvent = named(
  "NewsEvent",
  Schema.Struct({
    reading: Schema.String,
    drafts: Schema.Struct({ store: Schema.String, version: NonNegInt }),
  }),
  "The data of a `news` event on the stream `GET /api/news` holds open (`sse.ts`), sent as the stream opens and whenever either reading moves: two readings the tab follows apart. `reading` names the page's own reading, the one an `/api/state` response carries; `drafts` names the store of the user's drafts `/api/drafts` responds with and its version (`drafts.ts`), which a keystroke moves without moving the page's reading.",
);
export type ServedNewsEvent = typeof ServedNewsEvent.Type;

export const ServedDraft = named(
  "Draft",
  Schema.Struct({
    attempt: Schema.String,
    text: Schema.String,
    payload: Schema.optionalKey(AnyObject),
    held: Schema.optionalKey(Schema.String),
    heldAttempt: Schema.optionalKey(Schema.String),
    version: NonNegInt,
  }),
  "One draft the user is writing, the generation its last write made (`drafts.ts`): its attempt, words and what its send depends on beside them, with the store's version at that write.",
);
export type ServedDraft = typeof ServedDraft.Type;

export const ServedDraftsResponse = named(
  "DraftsResponse",
  Schema.Struct({
    store: Schema.String,
    version: NonNegInt,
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
    version: NonNegInt,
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

export const ServedPagesEvent = named(
  "PagesEvent",
  Schema.Struct({ reading: Schema.String, pages: Schema.Array(ServedLivePage) }),
  "The data of a `pages` event on the stream `GET /api/news?pages=1` holds open (`sse.ts`), sent as the stream opens and whenever the machine's other live pages move: `pages` in title order (`listing-publisher.pagesReading`), and `reading`, the token naming them. It holds no consistency with the page's own reading. A capture, such as an export or a render check's, and a sample list none.",
);
export type ServedPagesEvent = typeof ServedPagesEvent.Type;

export const ServedRefusal = named(
  "Refusal",
  Schema.Struct({ error: Schema.String }),
  "Any route's refusal of a request (`page-server.ts`): the words the page shows.",
);
export type ServedRefusal = typeof ServedRefusal.Type;

// --- JSON Schema projection for build tools and docs ---

const rewriteRefs = (node: unknown): unknown => {
  if (Array.isArray(node)) return node.map(rewriteRefs);
  if (typeof node !== "object" || node === null) return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === "$ref" && value === "#/$defs/State") out[key] = "#";
    else if (key === "$ref" && value === "#/$defs/Verb") out[key] = "leaf:verb";
    else out[key] = rewriteRefs(value);
  }
  return out;
};

const extendRef = (
  child: JsonSchemaObject,
  baseName: string,
  base: JsonSchemaObject,
): JsonSchemaObject => {
  const baseProps = (base["properties"] as Record<string, unknown>) ?? {};
  const childProps = (child["properties"] as Record<string, unknown>) ?? {};
  const ownProps = Object.fromEntries(
    Object.entries(childProps).filter(([key]) => !Object.hasOwn(baseProps, key)),
  );
  const ownRequired = ((child["required"] as ReadonlyArray<string>) ?? []).filter(
    (key) => !Object.hasOwn(baseProps, key),
  );
  const { additionalProperties: _, ...rest } = child;
  return {
    ...rest,
    $ref: `#/$defs/${baseName}`,
    properties: ownProps,
    required: ownRequired,
    unevaluatedProperties: false,
  };
};

/**
 * Compile the served-state schemas into one Draft 2020-12 JSON Schema document
 * (root `ServedState` + `$defs` in reading order) for `build/browser/server-schemas.mjs`
 * and `dev/ts/lib/docs.ts`.
 */
export const servedStateJsonSchema = (): JsonSchemaObject => {
  const ordered = [
    ServedReading,
    ...definitions.filter((schema) => schema !== ServedReading),
  ];
  const multi = SchemaRepresentation.toRepresentations([
    Schema.toCodecJson(ServedState).ast,
    ...ordered.map((schema) => Schema.toCodecJson(schema).ast),
  ]);
  const doc = SchemaRepresentation.toJsonSchemaMultiDocument(multi, {
    onExcessProperty: "error",
  });
  const emitted = doc.definitions as Record<string, JsonSchemaObject>;
  const orderedDefs: Record<string, JsonSchemaObject> = {};
  for (const schema of ordered) {
    const id = SchemaAST.resolveIdentifier(schema.ast);
    if (id !== undefined && emitted[id] !== undefined) {
      orderedDefs[id] = rewriteRefs(emitted[id]) as JsonSchemaObject;
    }
  }
  const root = extendRef(
    rewriteRefs(emitted["State"]!) as JsonSchemaObject,
    "Reading",
    orderedDefs["Reading"]!,
  );
  orderedDefs["LivePage"] = extendRef(
    orderedDefs["LivePage"]!,
    "PageListing",
    orderedDefs["PageListing"]!,
  );
  return { ...root, $defs: orderedDefs };
};
