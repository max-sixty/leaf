/**
 * Effect Schema for the parts of the served state that `server/records/` and
 * `server/source/` produce: events, revisions, activity, workflows, history rows,
 * messages, questions, tasks and work-list rows. `server/serving/served-state.ts`
 * composes them into the payloads a page is served, and `named()` puts each in the
 * `definitions` its JSON Schema lists, in the order they are declared.
 *
 * Logged event records stay canonically defined in `kernel-registry.json` and are
 * referenced through `logged()`, whose runtime check delegates to
 * `server/source/schema.ts`.
 */
import { Schema } from "effect";
import type { Event, EventMap } from "../../browser/types/kernel";
import { NonNegativeInt } from "../platform/util";
import {
  type JsonSchemaObject,
  type JsonSchemaValidator,
  jsonValidator,
  withLeafResources,
} from "../source/schema";

type EventKind = keyof EventMap;

export const NullableString = Schema.NullOr(Schema.String);
export const NullableInt = Schema.NullOr(Schema.Int);
export const Strings = Schema.Array(Schema.String);

export const ThreadsCountSchema = Schema.Struct({
  open: NonNegativeInt,
  unread: NonNegativeInt,
});

export const UnreadThreadSchema = Schema.Struct({
  id: Schema.String,
  title: NullableString,
  last_unread: Schema.String,
});

/** What a listed question offers a reader outside its page (`choices.ts`). */
export const OfferSchema = Schema.Struct({
  choices: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      name: Schema.String,
      recommended: Schema.Boolean,
    }),
  ),
  reading: Schema.String,
});

export const doc = <S extends Schema.Top>(schema: S, description: string) =>
  schema.annotate({ description });

export const definitions: Record<string, Schema.Top> = {};

export const named = <S extends Schema.Top>(
  identifier: string,
  schema: S,
  description?: string,
) =>
  (definitions[identifier] = schema.annotate({
    identifier,
    description,
  })) as S["Rebuild"];

/**
 * Reference kernel event records (or one event property) from
 * `kernel-registry.json`, optionally adding served fields and closing the
 * result with `unevaluatedProperties: false`. Runtime validation delegates
 * lazily to `server/source/schema.ts`; JSON Schema export emits `leaf:` refs.
 */
export function logged(): Schema.Codec<Event>;
export function logged<K extends EventKind, P extends keyof EventMap[K] & string>(
  kind: K,
  field: P,
): Schema.Codec<Exclude<EventMap[K][P], undefined>>;
export function logged<K extends EventKind>(
  kinds: K | ReadonlyArray<K>,
): Schema.Codec<EventMap[K]>;
export function logged<K extends EventKind, F extends Schema.Struct.Fields>(
  kinds: K | ReadonlyArray<K>,
  added: F,
  options?: { readonly message?: true },
): Schema.Codec<EventMap[K] & Schema.Struct<F>["Type"]>;
export function logged(
  target?: EventKind | ReadonlyArray<EventKind>,
  second?: string | Schema.Struct.Fields,
  options?: { readonly message?: true },
): Schema.Codec<unknown> {
  const $defs: Record<string, JsonSchemaObject> = {};
  let fragment: JsonSchemaObject;
  if (target === undefined) {
    fragment = { $ref: "leaf:event", unevaluatedProperties: false };
  } else if (typeof second === "string") {
    fragment = { $ref: `leaf:event/${target as EventKind}#/properties/${second}` };
  } else {
    const refs = [target].flat().map((kind) => ({
      $ref: `leaf:${options?.message ? "message" : "event"}/${kind}`,
    }));
    const added = Schema.toJsonSchemaDocument(Schema.Struct(second ?? {}), {
      onExcessProperty: "error",
    });
    Object.assign($defs, added.definitions);
    const { properties, required } = added.schema as JsonSchemaObject;
    fragment = {
      ...(refs.length === 1 ? refs[0] : { anyOf: refs }),
      ...(second && { properties, required: required ?? [] }),
      unevaluatedProperties: false,
    };
  }

  let validate: JsonSchemaValidator | undefined;
  const check = Schema.makeFilter(
    (input: unknown) => {
      validate ??= jsonValidator(withLeafResources({ ...fragment, $defs }));
      const refused = validate(input);
      return refused === null
        ? undefined
        : { path: refused.path, issue: refused.message };
    },
    { toJsonSchema: () => fragment },
  );
  return Schema.Any.pipe(Schema.check(check)) as unknown as Schema.Codec<unknown>;
}

// --- Core atoms and shared references ---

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
  "Where a Leaf payload came from (`layer.installProvenance`): its commit and dirty bit, and its age as `committed` or `installed`.",
);

export const ServedRevision = named(
  "Revision",
  Schema.Struct({
    revision: doc(Schema.Int, "The revision's number."),
    version: doc(
      NullableInt,
      "The version that stamped it, or null for an unpublished revision.",
    ),
    url: doc(
      Schema.String,
      "The revision's address below the page's root, as `/revisions/r2-<digest>.html`.",
    ),
    label: doc(
      Schema.String,
      "Its name, `vN` or an unpublished revision's (`revisions.revisionLabels`).",
    ),
    reload_digest: doc(
      Schema.String,
      "The capture's reload digest, independent of stamps, which a client compares with its delivered document.",
    ),
    activated_at: doc(Schema.String, "When it went live."),
  }),
  "One revision's live address, version or unpublished label, and captured identity (`revisions.revisionDescriptor`).",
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

export const ServedStallReason = named(
  "StallReason",
  Schema.Literals(["stopped", "quiet", "undelivered"]),
  "Why a `stalled` page activity stopped moving (`activity.ts`): `stopped`, `quiet`, or `undelivered`.",
);
export type ServedStallReason = typeof ServedStallReason.Type;

export const ServedWorkflowState = named(
  "WorkflowState",
  Schema.Literals(["waiting", "running", "stalled"]),
  "Where an open workflow stands (`work-status.ts`): `waiting` on the agent, `running` while a turn holds it, or `stalled` while nothing moves it.",
);
export type ServedWorkflowState = typeof ServedWorkflowState.Type;

export const ServedRecordState = named(
  "RecordState",
  Schema.Literals(["waiting", "running", "stalled", "later", "on_hold", "ended"]),
  "Where a question or task stands (`work-status.ts`): `waiting` on its next actor, `running` while the agent is observed at work on it, `stalled` while it is owed and nothing moves it, `later` when deferred, `on_hold` when waiting externally, or `ended` once it has ended, with its `outcome`. The log alone says `waiting`, `later`, `on_hold`, or `ended`; `activity.ts` is the one producer of `running` and `stalled`.",
);
export type ServedRecordState = typeof ServedRecordState.Type;

export const ServedWorkReason = named(
  "WorkReason",
  Schema.NullOr(
    Schema.Literals([
      "awaiting_user",
      "refused",
      "stopped",
      "quiet",
      "undelivered",
      "delivery_failed",
    ]),
  ),
  "What a state leaves out (`work-status.ts`). Under `running`: `awaiting_user`, the agent's turn waits on the user in its own window. Under `waiting`: `awaiting_user`, an update that turn has not started waits behind the same window; `refused`, the harness refused a call of the turn that took it in, which the user can ask for there; `delivery_failed`, the harness gave up and handed it back. Under `stalled`: `stopped`, the turn that took it in was seen to end before answering, or the start on it no longer holds since its session's generation ended or another session took the page; `quiet`, another session's start or a delivery nothing has renewed within the working grace; `undelivered`, no turn has taken it in past the delivery grace, or while the session is away.",
);
export type ServedWorkReason = typeof ServedWorkReason.Type;

export const ServedOutcome = named(
  "Outcome",
  Schema.NullOr(Schema.Literals(["done", "failed", "dropped"])),
  "How an `ended` piece of work ended, or null while it is open.",
);
export type ServedOutcome = typeof ServedOutcome.Type;

export const ServedCall = named(
  "Call",
  Schema.Struct({
    tool: Schema.String,
    purpose: Schema.optionalKey(Schema.String),
  }),
  "A tool call that waits for the user, by its tool and the agent's own words for its purpose, never its command.",
);
export type ServedCall = typeof ServedCall.Type;

export const ServedStep = named(
  "Step",
  Schema.Struct({
    kind: Schema.Literals(["working", "background", "awaiting_user"]),
    since: NullableString,
    call: Schema.optionalKey(ServedCall),
  }),
  "What the harness shows the session holding the page doing now: `working`, in the `background` once its turn has closed, or stopped at a dialog in its own window (`awaiting_user`), and where the harness says it, the `call` the dialog asks about. It is the session's, not the page's: no harness says which page or message a step is for, so every page the session holds carries the same one. The browser words each kind (`runtime/state/status-copy.js`).",
);
export type ServedStep = typeof ServedStep.Type;

// --- Activity & workflows ---

export const ServedDoing = named(
  "Doing",
  Schema.Struct({ text: Schema.String, since: Schema.String }),
  "What the agent said of a tool call, in its own words, and when it made the call.",
);
export type ServedDoing = typeof ServedDoing.Type;

export const ActivityCounts = Schema.Struct({
  running: Schema.Int,
  waiting: Schema.Int,
  stalled: Schema.Int,
  undelivered: Schema.Int,
});

export const ActivityDetailSource = Schema.NullOr(
  Schema.Struct({ event_id: Schema.String, item: Schema.String }),
);

const CompactActivityBase = {
  detail: Schema.String,
  doing: doc(
    Schema.optionalKey(Schema.NullOr(ServedDoing)),
    "While `running` and the session works, the described call it is making in its open turn, or made last while it makes no other, where it is newer than `detail`; then it says what the agent is doing in place of `detail`. Null otherwise, and where the harness keeps no record of its calls.",
  ),
  counts: doc(
    ActivityCounts,
    "The answers the agent owes, each counted once: as `undelivered` where no turn has taken its update in and nothing is at work on it, and otherwise by where its update stands.",
  ),
  ts: NullableString,
  next_transition_at: NullableString,
  step: Schema.NullOr(ServedStep),
  turn_ended: doc(
    Schema.optionalKey(Schema.NullOr(Schema.String)),
    "When the session's last turn ended, or null while one is open, before the first, and where nothing says. An item can stay in hand after it, such as one a command carries on, so a page reading `running` with no `step` has only the agent's word that work goes on, and where `command` says so, a command.",
  ),
  command: doc(
    Schema.optionalKey(Schema.Literal(true)),
    "Whether a command the session started still runs after its last turn ended, as Claude Code shows. It may be one the session waits on or a server that never ends, so it isn't a `step`. Absent, either nothing of its runs or the harness doesn't say.",
  ),
  refused: doc(
    Schema.optionalKey(Schema.NullOr(ServedCall)),
    "The call the harness refused in the last turn, while that turn owes an answer, or null.",
  ),
};

const compactActivityBranches = <F extends Schema.Struct.Fields>(extra: F) =>
  [
    Schema.Struct({
      presence: doc(
        Schema.Literals(["here", "away"]),
        "Whether anyone is there to take input: `here`, `away` between turns, or `gone` when no session holds the page.",
      ),
      state: doc(
        Schema.Literal("running"),
        "Where the page's agent work stands (`activity.ts`): `running` while the agent has an item of the page in hand, `stalled` while work is owed and nothing moves it, `waiting` while current work (an update or non-deferred own task) is owed and unstarted, or `idle` when no current work is owed (including pages with only `later` own tasks).",
      ),
      reason: Schema.Null,
      intervention: doc(
        Schema.Null,
        "Operational intervention the page asks of the user (`activity.ts`): `nudge` when the agent is away with a stranded update nothing will pick up, `reclaim` when no session holds the page while updates still await an answer, or null when none is needed.",
      ),
      ...CompactActivityBase,
      ...extra,
    }),
    Schema.Struct({
      presence: Schema.Literals(["here", "away", "gone"]),
      state: Schema.Literal("stalled"),
      reason: ServedStallReason,
      intervention: Schema.NullOr(Schema.Literals(["nudge", "reclaim"])),
      ...CompactActivityBase,
      ...extra,
    }),
    Schema.Struct({
      presence: Schema.Literals(["here", "away", "gone"]),
      state: Schema.Literal("waiting"),
      reason: Schema.Null,
      intervention: Schema.NullOr(Schema.Literal("reclaim")),
      ...CompactActivityBase,
      ...extra,
    }),
    Schema.Struct({
      presence: Schema.Literals(["here", "away", "gone"]),
      state: Schema.Literal("idle"),
      reason: Schema.Null,
      intervention: Schema.Null,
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
      detail_source: ActivityDetailSource,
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
    Schema.String,
    "The id of the task this update serves (`workflows.handedOver`): its own, or for an older input in a run of turns the newest's.",
  ),
  state: ServedWorkflowState,
  reason: ServedWorkReason,
  delivered: doc(
    Schema.Boolean,
    "Whether a turn of the agent's has taken it in: a harness opened it into one, handed it back, or the agent started or began answering it.",
  ),
  ts: NullableString,
  delivery_seq: NullableInt,
  delivery_session: NullableString,
  delivery_turn: NullableString,
  handed_seq: doc(
    NullableInt,
    "The first delivery that handed the input toward a session, queued or opened, which a start on it must come after (`activity.holdingStart`), or null before any.",
  ),
  agent: NullableString,
  session: NullableString,
  failure: Schema.NullOr(
    doc(
      Schema.Struct({ id: Schema.String }),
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
        text: NullableString,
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
    text: NullableString,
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
      form: Schema.Literal("verb"),
      verb: Schema.String,
    }),
  ]),
  "What an action did, in its record form's terms and its own document's words (`facts.ts`).",
);
export type ServedActionWords = typeof ServedActionWords.Type;

export const ServedAsk = Schema.Struct({
  events: doc(
    Strings,
    "The user's events that waited together, in the order they came.",
  ),
  settled: doc(
    NullableString,
    "The event that settled them: an answer, a `done`, what closed their thread for the agent, or the harness giving up.",
  ),
  stopped: doc(
    NullableString,
    "The user's resolve that took their thread off the list while the agent still owes them.",
  ),
});
export type ServedAsk = typeof ServedAsk.Type;

export const ServedTurnsResponse = named(
  "TurnsResponse",
  Schema.Struct({
    events: Schema.Record(
      Schema.String,
      Schema.Struct({
        thread: Schema.optionalKey(Schema.String),
        withdrawn: Schema.optionalKey(Schema.Literal(true)),
        action: Schema.optionalKey(ServedActionWords),
        version: Schema.optionalKey(Schema.String),
      }),
    ),
    asks: Schema.Array(ServedAsk),
  }),
  "The response `GET /api/turns` gives: what the server's folds make of the log that `GET /api/events` gives raw (`turns.ts`). Each event that is in a thread, was taken back, is an action or is a message since edited is in `events` by its id, with its thread, what the action did and the edit whose words the message now has (`contentVersion`). `asks` is each thing the agent was asked.",
);
export type ServedTurnsResponse = typeof ServedTurnsResponse.Type;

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
      kind: Schema.Literal("version"),
      version: Schema.Int,
      excerpt: NullableString,
    }),
  ]),
  "One logged event as a history feed reads it (`facts.history`). Which of the optional fields a row carries follows its kind.",
);
export type ServedHistoryRow = typeof ServedHistoryRow.Type;

export const ServedHistoryPassage = named(
  "HistoryPassage",
  Schema.Struct({
    passage: doc(
      Schema.Int,
      "The passage's number, which it keeps as it is rewritten or moved.",
    ),
    tag: doc(Schema.String, "Its element's tag."),
    id: doc(NullableString, "The nearest authored id, its own where it has one."),
    words: doc(
      Schema.String,
      "Its words, apart from those of the passages inside it, which follow it in the list. Empty where they say everything.",
    ),
    says: Schema.optionalKey(
      doc(
        Schema.String,
        "All it says, on one that holds other passages. On any other, `words` is that.",
      ),
    ),
  }),
  "One passage of a revision (`source/page-history.ts`).",
);
export type ServedHistoryPassage = typeof ServedHistoryPassage.Type;

export const ServedHistoryRevision = named(
  "HistoryRevision",
  Schema.Struct({
    revision: doc(Schema.Int, "The revision's number."),
    activation: doc(Schema.String, "Its activation, `rN-<digest>`."),
    ts: doc(Schema.String, "When it went live."),
    splices: doc(
      Schema.Array(
        Schema.Struct({
          at: doc(
            Schema.Int,
            "The first place taken out or put in, in this revision's list.",
          ),
          drop: doc(Schema.Int, "How many passages it takes out there."),
          add: doc(
            Schema.Array(ServedHistoryPassage),
            "The passages it puts in their place.",
          ),
        }),
      ),
      "What turns the passages of the revision before into this one's, made in order. A passage both taken out and put in was rewritten, where its words differ, or else moved.",
    ),
  }),
  "One revision of the page, as a line of `GET /api/history`.",
);
export type ServedHistoryRevision = typeof ServedHistoryRevision.Type;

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

named(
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

// --- Questions, tasks, and work lists ---

const ServedAnswer = named(
  "Answer",
  Schema.Struct({
    value: Schema.Unknown,
    words: Schema.optionalKey(
      doc(
        Strings,
        "What the user answered a widget's question with in their own words, beside what `value` records (`$verbs.words`).",
      ),
    ),
    removed: Schema.optionalKey(
      doc(
        Schema.Record(Schema.String, Schema.String),
        "What the user picked that a revision has since taken off the page: the name each had when they picked it, by its id.",
      ),
    ),
    summary: Schema.optionalKey(
      doc(
        Schema.String,
        "The answer in the words the user saw as they gave it: a widget's own for its press (`summary` on the action), or the words or emoji of a message.",
      ),
    ),
    event: Schema.NullOr(ServedEventReference),
  }),
);

const ServedPrompt = named(
  "Prompt",
  Schema.Struct({
    text: NullableString,
    target: doc(
      NullableString,
      "Where the user goes to answer: the id of the group the author declares round a widget, or of the widget itself, or of the thread or widget an update stands on; null for a message, whose thread supplies navigation.",
    ),
  }),
);

const ServedWidgetQuestionSource = named(
  "WidgetQuestionSource",
  Schema.Struct({
    kind: Schema.Literal("widget"),
    id: Schema.String,
    tag: Schema.String,
  }),
  "A widget asks the question, as its `question` declares: `id` is the widget's, `tag` its element's.",
);

const ServedMessageQuestionSource = named(
  "MessageQuestionSource",
  Schema.Struct({ kind: Schema.Literal("message"), id: Schema.String }),
  "An agent's message asks the question in words: `id` is the message that first asked it.",
);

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

const RecordStatusFields = {
  id: Schema.String,
  prompt: ServedPrompt,
  next_actor: Schema.NullOr(Schema.Literals(["user", "agent"])),
  state: ServedRecordState,
  reason: ServedWorkReason,
  outcome: ServedOutcome,
};

const QuestionBase = {
  ...RecordStatusFields,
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
  "A question on the user, which a widget or an agent's message asks (`questions.ts`). It says where it stands in the fields every record does (`work-status.ts`). The source owns the canonical value; its id includes its source's kind (`widget:<id>`, `message:<id>`) so authored ids and message ids cannot collide.",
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
  ...RecordStatusFields,
  thread: NullableString,
  end: TaskEnd,
  answered: doc(
    Schema.Boolean,
    "Whether the answer to its update stands on it (`work-status.answered`), and not an end the agent recorded.",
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
      delivered: doc(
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
      detail: doc(
        NullableString,
        "On an own task: the note for its current open status (such as what an `on_hold` task waits on), in the agent's words, or null.",
      ),
      blocks: doc(
        Strings,
        "On an own task: the ids of the questions it keeps out of Questions while open (`tasks`).",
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
  "A task on the agent, opened by an update the user handed over or by the agent itself (`tasks.ts`); `source` says which. It says where it stands in the fields every record does (`work-status.ts`). Its id is the event that opened it: the update, or the agent's `task` event or reply.",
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
