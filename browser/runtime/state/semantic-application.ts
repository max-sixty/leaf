/** One semantic root for accepted state, authored values, and ordered local attempts.
 *
 * DOM capture transfers typed initial values; transport transfers complete admitted
 * readings. The existing pure folds derive every published projection synchronously.
 * Internal producers transfer ownership on publication and retain no mutable borrow.
 * Public widget values are copied at their package boundary.
 * Promises, rendering instances, and proof of presentation stay outside this owner.
 */
import {
  ended,
  hasSource,
  isTask,
  liveWidgetQuestions,
  questionContexts,
  questionPlaceNames,
  on,
  updateTask,
  type Question,
  type Task,
} from "./work/source.js";
import { VERB_WRITERS } from "./kernel-facts.js";
import { isUnheld } from "./unheld.js";
import { AtomRegistry } from "/vendor/effect-ui.js";
import { createApplicationPublisher } from "../base/snapshot.js";
import {
  foldProjection,
  foldedValue,
  foldWidgetStates,
  questionValue,
  stateCoordinate,
} from "./projection/model.js";
import { stampedState, sameStateDefinition } from "./registry-contract.js";
import {
  foldThreads,
  readThreadRecords,
  threadNames,
  type Undoing,
  versionKey,
} from "./thread/model.js";
import {
  threadForAttempt,
  editForAttempt,
  isThreadEvent,
  isTurnEvent,
  EVENT_FIELDS,
  nameAdmitted,
  namesEvent,
  namesPending,
  turnMessage,
} from "./pending/model.js";
import { PENDING } from "./thread/identity.js";

import type {
  AuthoredMap,
  Thread,
  Event,
  Command,
  LocalMessage,
  LocalEdit,
  ThreadGesture,
  ActionSpec,
  ProjectionEntry,
  ContentVersion,
  Workflow,
  ClassifiedEntry,
  Coverage,
  SourceReading,
} from "../../types/domain.js";
import type {
  CompleteUnion,
  ServedWorkListRow,
  ServedState,
  ServedView,
} from "../../types/contract.js";
import type { Immutable } from "../base/snapshot.js";
import type { StampedRegistry } from "./registry-contract.js";
import type { FoldedWidget } from "./projection/model.js";

type GestureState = "sending" | "sending:logged" | "accepted";

type Signal = "accept" | "log";

/* The lifecycle of one unresolved gesture, from the turn that makes it to the
 * publication that retires it.
 *
 * Two things happen to a gesture independently, and either can come first: its POST
 * answers, accepting or refusing it, and an adopted reading of the log comes to hold its
 * receipt. A state therefore names both: `sending` or `accepted`, and `:logged` once an
 * adopted reading holds the receipt.
 *
 * `sending` and `accepted` are drawn from the gesture; from `:logged` on, the log's
 * own event draws it. An accepted gesture leaves the ledger (`null` below) once a
 * reading logs it, in the same publication as that reading, or with its acceptance
 * where the reading came first. A refused gesture leaves in `refuse`, taking its
 * dependents with it so the browser returns to the server's state in one pass. Departing
 * entries move into `settled` (`FoldInputs.settled`). A signal a state has no edge for
 * leaves it where it is. */
const LIFECYCLE: Record<GestureState, Partial<Record<Signal, GestureState | null>>> = {
  sending: { accept: "accepted", log: "sending:logged" },
  "sending:logged": { accept: null },
  accepted: { log: null },
};

// Still waiting for its POST's answer: the delivery queue's and the traffic ledger's
// reading of the ledger.
const SENDING: Set<GestureState> = new Set(["sending", "sending:logged"]);
// Drawn from the gesture, because no adopted reading holds its receipt.
const DRAWN_LOCALLY: Set<GestureState> = new Set(["sending", "accepted"]);

/** One unresolved gesture. `admitted` is the log's event for it, known from the
 * POST's answer or from a reading, whichever came first. */
type LedgerEntry = {
  event: Command;
  localId: string;
  timestamp: string;
  order: number;
  /** What an action draws in its widget. */
  projection: ProjectionEntry | null;
  /** Where in its widget's state the gesture acts, an undo at its target's. */
  coordinate: string | null;
  /** What the gesture draws in a thread, as foldThreads reads it: its message,
   * or the user's rewrite of one of theirs. */
  thread: LocalMessage | LocalEdit | null;
  /** The attempt of the gesture an undo takes back. */
  undoes: string | null;
  /** What the gesture reopened, or the gesture this undo takes back did (`Undoing`). */
  closing: Undoing["closing"];
  /** Whether what an undo takes back was still being sent at the press. */
  unsent: boolean;
  state: GestureState;
  admitted: Event | null;
  /** Whether the server had to launch the page's agent before it could take the
   * gesture, as the tab read the server when it sent it. */
  launching: boolean;
  /** The widget whose question the gesture's word speaks for (`awaits`): an action's
   * own, or that of the action an undo takes back. */
  widget: string | null;
};

// The log's id for a gesture this tab sent: its ledger entry's while it stands, its
// receipt's, the logged event carrying its attempt, once it has left.
function admittedId(
  attempt: string | null | undefined,
  unresolved: readonly Immutable<LedgerEntry>[],
  events: readonly Immutable<Event>[],
) {
  if (!attempt) return null;
  return (
    unresolved.find((entry) => entry.event.attempt === attempt)?.admitted?.id ??
    events.findLast((event) => event.attempt === attempt)?.id ??
    null
  );
}

// `entry` after `signal`, or null once it leaves the ledger.
function advance(
  entry: LedgerEntry,
  signal: Signal,
  admitted: Event | null = null,
): LedgerEntry | null {
  const state = LIFECYCLE[entry.state][signal];
  if (state === undefined) return entry;
  if (state === null) return null;
  return { ...entry, state, admitted: entry.admitted ?? admitted };
}

export type Reach =
  | { reach: "reached" | "unreachable" | "refused" | "broken"; fault?: never }
  | { reach: "faulted"; fault: string };
/** The state the server serves (`server/serving/state.schema.json`), whose type the
 * build generates. The server answers `active` and `browser` null only before a page's
 * first revision, when it serves no document a runtime could run in
 * (server/serving/served-page.ts, `buildServedReading`), so every answer this runtime
 * reads has both. The names below select from it. */
type AuthoritativeState = ServedState & {
  active: NonNullable<ServedState["active"]>;
  browser: NonNullable<ServedState["browser"]>;
  data: { version: string; sources: Record<string, SourceReading> };
};
/** A server view with its basis, the transport identity, left off. */
type PageView = Omit<ServedView, "basis">;
export type { Question, Task };
/** The selections `readWork` publishes from a view's questions and tasks
 * (`standing.collection`). */
type WorkLists = {
  all: readonly (Question | Task)[];
  user: readonly (Question | Task)[];
  unanswered: readonly (Question | Task)[];
};

/** One row of Questions, Tasks or Done, as the server's `workLists`
 * (server/records/activity.ts) serves it or this tab places it: `owner` names the list
 * and `kind` its record's side. A row names its record by `id`, and `also` the other
 * questions the user answers at its place. `localWorkLists` joins the current record
 * before publication (`CurrentWorkListItem`), which says where the item stands: whether
 * the agent has it in hand, and how a done one ended. */
export type WorkListItem = CompleteUnion<ServedWorkListRow>;
export type CurrentWorkListItem =
  | (Extract<WorkListItem, { kind: "question" }> & { record: Question })
  | (Extract<WorkListItem, { kind: "task" }> & { record: Task });

type WireWorkLists = {
  questions: readonly WorkListItem[];
  tasks: readonly WorkListItem[];
  done: readonly WorkListItem[];
};

export type SemanticDocument = {
  revision: number | null;
  stamp?: number | null;
  live?: boolean;
  registry: Record<
    string,
    {
      verbs?: Record<string, ActionSpec>;
      awaits?: { value?: string };
      [name: string]: unknown;
    }
  > & {
    $reactions?: { emoji: readonly string[] };
    $states: StampedRegistry["$states"];
  };
  authored: AuthoredMap;
  descriptors: ReadonlyMap<string, WidgetDescriptor>;
  messageBodies?: ReadonlyMap<
    string,
    ReadonlyMap<
      string,
      {
        text: string;
        version?: string;
        document?: { thread: string; message: string };
      }
    >
  >;
};

export type WidgetDescriptor = {
  id: string;
  tag: string;
  document:
    | { kind: "page"; revision: number | null }
    | { kind: "thread"; thread?: string; message?: string };
  declaration: SemanticDocument["registry"][string];
  parent: { id: string; tag: string } | null;
  ancestors: readonly { id: string; tag: string }[];
  quoted: boolean;
};

// An admitted entry as the folds read it.
const admittedEntry = (
  wire: PageView["document"]["projection"]["entries"][number],
) => ({
  coordinate: stateCoordinate(...wire.coordinate),
  e: wire.event,
  restated: wire.restated,
  rank: wire.rank,
  inForce: wire.in_force,
  scope: wire.scope,
  spec: wire.spec,
  unit: wire.coordinate[1],
  value: wire.value,
});
// The server classifies a view's page and thread entries alike under that revision's
// registry, so every entry is one the view's widgets can draw.
function normalizedProjection(
  projections: readonly (PageView["document"]["projection"] | undefined)[],
) {
  const entries = [];
  const actionIds = [];
  const desiredIds = [];
  for (const projection of projections) {
    if (!projection) continue;
    for (const wire of projection.entries) entries.push(admittedEntry(wire));
    actionIds.push(...projection.actions);
    desiredIds.push(...projection.desired);
  }
  return { entries, actionIds, desiredIds };
}

// Each widget event and undo in the log, with the coordinate the view's projections
// classify it at, an undo at its target's, or null where they classify none: what the
// page's applied stamp counts (`records/projection/presentation.js`), and what `foldProjection`
// keeps classified as terminal where the view draws nothing for it.
function logCoverage(
  pageProjection: PageView["document"]["projection"] | undefined,
  threadProjection: PageView["thread"]["projection"] | undefined,
  events: readonly Event[],
): Coverage[] {
  if (!pageProjection || !threadProjection) return [];
  const coordinates: Map<string, readonly string[]> = new Map();
  for (const projection of [pageProjection, threadProjection])
    for (const entry of projection.entries)
      coordinates.set(entry.event.id, entry.coordinate);
  return events.flatMap((event) => {
    const target =
      event.kind === "undo"
        ? event.undoes
        : Object.hasOwn(VERB_WRITERS, event.kind)
          ? event.id
          : null;
    return target === null
      ? []
      : [{ event, coordinate: coordinates.get(target) ?? null }];
  });
}

const NO_WITHDRAWALS: ProjectionEntry[] = [];

/** What a widget says of its question (`awaits`) as `next()`, the root a gesture of it
 * leaves, holds its state: true or false, or undefined from a widget that asks nothing.
 * `tag` is the widget's kind, where anything names it. The transition that takes the
 * gesture asks (`enqueue`), and folds that root only if the asker calls `next`. */
export type WidgetWord = (
  widget: string,
  tag: string | null,
  next: () => SemanticRoot,
) => boolean | undefined;

// What this tab's gestures the log has yet to read say of each widget's question: the
// word the newest of them carries, by widget.
const gestureAnswers = (
  local: readonly LedgerEntry[],
): ReadonlyMap<string, boolean> => {
  const said: Map<string, boolean> = new Map();
  for (const { widget, event } of local)
    if (widget !== null && typeof event.answered === "boolean")
      said.set(widget, event.answered);
  return said;
};

/* The admitted inventory owns membership. Whether a widget's question is answered is
 * the widget's own word, which its gesture carries (`awaits`), so a gesture this tab
 * has sent answers or reopens the question as it is drawn, before its POST settles
 * it: the deck moves on, and Questions lets the item go, in the press's task. The served
 * record takes over once the log holds the gesture, and a refusal leaves the served
 * record as it was. Widget values come from the same local-inclusive fold used by their
 * controls, so a partial answer is visible before its POST settles the question. */
// A widget's question as this tab reads it, from the served record, its
// widget's state, the verb it awaits, that widget's withdrawals and its gestures' word.
const widgetQuestion = (
  served: Extract<Question, { source: { kind: "widget" } }>,
  widget: FoldedWidget,
  verb: string,
  withdrawals: readonly ClassifiedEntry[],
  said: boolean | undefined,
): Question => {
  // An undo of the answer carries the widget's word for the state after it, so the
  // word, not the served record, says whether the answer still stands.
  const item = said === undefined ? served : saidAnswered(served, said);
  const { value, present } = questionValue(widget, verb, item.answered);
  const pendingValue =
    (widget.entries as { e: Event }[]).some(
      ({ e }) => e.verb === verb && !Number.isInteger(e.seq),
    ) ||
    withdrawals.some(({ e }) => e.verb === verb || e.id === item.answer?.event?.id);
  const answer = present
    ? { value, event: pendingValue ? null : (item.answer?.event ?? null) }
    : null;
  return { ...item, answer };
};

// A served widget record as the widget's gesture leaves it: answered, or open on the
// user again where the server had it answered. One the server withdrew stays withdrawn,
// and an open one keeps its next actor, which only the log decides.
const saidAnswered = <R extends Question>(item: R, said: boolean): R =>
  item.state === "ended" && item.outcome !== "done"
    ? item
    : said
      ? { ...item, ...ended("done"), answered: true }
      : item.answered
        ? { ...item, ...on("user"), answered: false }
        : item;

/** The served questions as this tab reads them. A widget's question keeps where the
 * server says it stands and its next actor, which only the log decides, apart from what
 * its widget's own gestures say of its answer.
 * @param said what this tab's gestures say of each widget's question
 *   (`gestureAnswers`) */
function normalizedQuestions(
  questions: PageView["questions"] | undefined,
  widgets: ReadonlyMap<string, FoldedWidget>,
  descriptors: SemanticDocument["descriptors"],
  pendingWithdrawals: ReturnType<typeof foldProjection>["pendingWithdrawals"],
  said: ReadonlyMap<string, boolean>,
): Question[] {
  const withdrawing = Map.groupBy(
    pendingWithdrawals.values(),
    (withdrawal) => withdrawal.e.widget,
  );
  return (questions ?? []).map((item): Question => {
    if (!hasSource(item, "widget")) return item;
    const sourceId = item.source.id;
    const widget = widgets.get(sourceId);
    const declaration = descriptors.get(item.source.id)?.declaration.awaits;
    const verb = declaration?.value;
    const word = said.get(sourceId);
    if (!verb || !widget) return word === undefined ? item : saidAnswered(item, word);
    const withdrawals = withdrawing.get(sourceId) ?? NO_WITHDRAWALS;
    return widgetQuestion(item, widget, verb, withdrawals, word);
  });
}

// The selections a list of records publishes (`standing.collection`).
const collection = (all: readonly (Question | Task)[]): WorkLists => ({
  all,
  user: all.filter((item) => item.next_actor === "user"),
  unanswered: all.filter((item) => item.state !== "ended"),
});

const NO_WORK_LISTS: WireWorkLists = { questions: [], tasks: [], done: [] };

// Each question and task by its id, indexed as the reading arrives, so a reader asking
// for one does no walk of its own. Question ids name their source's kind and task ids
// an event, so the two never collide.
const recordIndex = (all: readonly (Question | Task)[]) =>
  new Map(all.map((item) => [item.id, item]));
// The thread each name names and the threads about each element, indexed as the
// threads arrive, so a reader asking any of them does no walk of its
// own. The names index holds a thread's place in the list rather than the record, so
// a record has one home and sharing the index against the last reading compares
// numbers.
const threadIndex = (
  threads: readonly ReturnType<typeof readThreadRecords>[number][],
) => {
  const placeOf = new Map(threads.map((thread, index) => [thread, index]));
  return new Map(
    [...threadNames(threads)].map(([name, thread]) => [name, placeOf.get(thread)!]),
  );
};
// The strongest workflow serving each record, the first in the published order, which
// a record's row reads.
const servingIndex = (workflows: readonly Workflow[]) => {
  const serving: Map<string, Workflow> = new Map();
  for (const workflow of workflows)
    if (workflow.task !== null && !serving.has(workflow.task))
      serving.set(workflow.task, workflow);
  return serving;
};

// A served view as the page reads it, less its basis.
const shownView = (served: ServedView | undefined): PageView | null =>
  served ? (({ basis: _basis, ...rest }) => rest)(served) : null;

/** Attribute-set owners depend on the members their total render paints, as well
 * as on the selected ids. Capture supplies authored parentage; the complete
 * position fold supplies current parentage for declared descendants. */
function currentWidgetRelations(
  descriptors: SemanticDocument["descriptors"],
  widgets: ReadonlyMap<string, FoldedWidget>,
) {
  const parents = new Map(
    [...descriptors].map(([id, descriptor]) => [id, descriptor.parent?.id]),
  );
  const owners: Map<string, Set<string>> = new Map();
  const memberships: Map<string, Record<string, string[]>> = new Map();
  // An owner's members under one attribute, which the first pass gave every owner.
  const members = (owner: string, attr: string) =>
    (memberships.get(owner) as Record<string, string[]>)[attr] as string[];
  for (const [id, widget] of widgets) {
    for (const [verb, spec] of widget.specs) {
      const record = spec.record;
      if (record?.kind === "attribute") {
        const named = owners.get(record.attr) ?? new Set<string>();
        named.add(id);
        owners.set(record.attr, named);
        const slots = memberships.get(id) ?? {};
        slots[record.attr] = [];
        memberships.set(id, slots);
      } else if (record?.kind === "position") {
        const state = widget.state[verb];
        if (state && "ranks" in state)
          for (const [container, units] of Object.entries(state.value))
            for (const unit of units) parents.set(unit, container);
      }
    }
  }
  for (const [attr, named] of owners) {
    for (const id of descriptors.keys()) {
      const seen = new Set([id]);
      for (let parent = parents.get(id); parent; parent = parents.get(parent)) {
        if (seen.has(parent)) break;
        seen.add(parent);
        if (!named.has(parent)) continue;
        members(parent, attr).push(id);
        break;
      }
    }
    for (const owner of named) members(owner, attr).sort();
  }
  return { parents, memberships };
}

/* What is on the user (Questions), what is on the agent (Tasks), and what is done:
 * the view's served rows (server/records/activity.ts, `workLists`) and a row for each
 * record this tab's sends publish (`localUpdates`), each on the list its record says
 * (`rowList`). A gesture moves a row only through its record: a widget's word answers
 * or reopens its own (`saidAnswered`), and a send publishes the answer it is owed,
 * which stands for every update open in its thread, as the server's reply to the newest
 * answers them all. Which other questions a send answers waits for the server's reading
 * of it. A row keeps the place the server gave it, and one that ended in this tab lists
 * first in Done, newest first as the server serves it. */
// The list a record's row stands on (server/records/activity.ts, `rowList`).
const rowList = (record: Question | Task): keyof WireWorkLists | null =>
  record.state === "ended"
    ? "done"
    : record.next_actor === "user"
      ? "questions"
      : record.next_actor === "agent" && isTask(record)
        ? "tasks"
        : null;
// A task this tab published, as the row the server would list it under.
const localRow = (item: Task): WorkListItem => ({
  kind: "task",
  id: item.id,
  owner: "agent",
  subject: item.source.subject,
  thread: item.thread,
  also: [],
});

/** Each row carries its record and the strongest workflow serving it.
 * @param records each question and task by its id, in the inventory's order
 * @param sendingIn the record a send this tab has in flight publishes, by its thread
 * @param serving the strongest workflow serving each record (`servingIndex`)
 * @param stands whether what a gesture opened stands, by the gesture's id */
function localWorkLists(
  served: WireWorkLists,
  local: readonly Task[],
  records: ReadonlyMap<string, Question | Task>,
  sendingIn: ReadonlyMap<string, string>,
  serving: ReadonlyMap<string, Workflow>,
  stands: (id: string) => boolean,
) {
  const inventoryAt = new Map([...records.keys()].map((id, at) => [id, at]));
  const ours = new Set<Question | Task>(local);
  const listed: Record<
    keyof WireWorkLists,
    (CurrentWorkListItem & { workflow: Workflow | null })[]
  > = { questions: [], tasks: [], done: [] };
  for (const item of [
    ...served.questions,
    ...served.tasks,
    ...local.map(localRow),
    ...served.done,
  ]) {
    const record = records.get(item.id);
    if (!stands(item.id)) continue;
    if (!record) throw new Error(`Work-list item ${item.id} names no question or task`);
    const list = rowList(record);
    // A served update open in a thread this tab is sending to is the send's to answer,
    // and the task the send publishes stands for it.
    const sentOver =
      list !== "done" &&
      record.source.kind === "update" &&
      record.thread !== null &&
      sendingIn.has(record.thread) &&
      !ours.has(record);
    if (list && !sentOver)
      listed[list].push({
        ...item,
        record,
        workflow: serving.get(item.id) ?? null,
      } as CurrentWorkListItem & { workflow: Workflow | null });
  }
  return {
    questions: listed.questions.toSorted(
      (a, b) =>
        questionsRank(a) - questionsRank(b) ||
        inventoryAt.get(a.id)! - inventoryAt.get(b.id)!,
    ),
    tasks: listed.tasks.toSorted((a, b) => Number(isOwnTask(a)) - Number(isOwnTask(b))),
    done: listed.done,
  };
}

/* The tasks this tab's sends open before the server has read them, in the served
 * task's shape (server/records/tasks.ts, `updateTask`): the answer a message it is
 * sending is owed, one per thread for the newest, as the server's reply to the newest
 * answers every message before it. Each local workflow names the task it serves. */
function localUpdates(workflows: readonly Workflow[]) {
  const newest: Map<string | null, Workflow> = new Map();
  for (const workflow of workflows)
    if (workflow.local) newest.set(workflow.thread, workflow);
  const records: Task[] = [];
  const named = workflows.map((workflow): Workflow => {
    if (!workflow.local) return workflow;
    const owner = newest.get(workflow.thread)!;
    const id = owner.id;
    // The task stands where its workflow does (server/records/activity.ts,
    // `standRecords`).
    if (owner === workflow)
      records.push({
        ...updateTask(
          workflow.input,
          workflow.subject,
          workflow.thread,
          workflow.message,
        ),
        id,
        answered: false,
        workflow: workflow.id,
      });
    return { ...workflow, task: id };
  });
  return { workflows: named, records };
}

// The order the server lists Questions in: questions, then tasks to send again;
// records of a side among themselves in the order the view's inventory holds them.
const questionsRank = (item: WorkListItem) => (item.kind === "task" ? 1 : 0);
// Whether a row's task is one the agent opened itself, which Tasks lists after
// the updates' tasks.
const isOwnTask = (item: CurrentWorkListItem) => item.record.source.kind === "task";

export type SemanticRoot = ReturnType<
  ReturnType<typeof createSemanticApplication>["peek"]
>;
type RootProjection = SemanticRoot["effective"]["projection"];
type MapValue<M> = M extends ReadonlyMap<unknown, infer V> ? V : never;
type WidgetEntries = {
  readonly desired: readonly MapValue<RootProjection["actions"]>[];
  readonly undo: readonly NonNullable<
    SemanticRoot["effective"]["view"]
  >["undo"][number]["event"][];
};
type WidgetIndex = {
  readonly byWidget: ReadonlyMap<string, WidgetEntries>;
};
type WidgetGroup = {
  -readonly [K in keyof WidgetEntries]: WidgetEntries[K][number][];
};

// Every widget's share of the root's action entries, grouped once per
// publication rather than filtered from the whole projection by each widget. Entries
// group by widget id alone: the selected server view already bounds page history to the
// captured revision and thread history to its thread markup, and widget ids are unique
// across both, so filtering again by the event's authored revision would discard carried
// decisions from an earlier revision.
function widgetIndex(root: SemanticRoot): WidgetIndex {
  const projection = root.effective.projection;
  const byWidget: Map<string, WidgetGroup> = new Map();
  const group = (widget: string) => {
    let entries = byWidget.get(widget);
    if (!entries) byWidget.set(widget, (entries = { desired: [], undo: [] }));
    return entries;
  };
  for (const entry of projection.actions.values())
    group(entry.e.widget).desired.push(entry);
  for (const { event } of root.effective.view?.undo ?? [])
    if (event.kind === "action" && !projection.pendingWithdrawals.has(event.id))
      group(event.widget).undo.push(event);
  return { byWidget };
}

const NO_ENTRIES: WidgetEntries = { desired: [], undo: [] };

// The parts of the root any widget's reading draws from.
const widgetParts = (root: SemanticRoot) => ({
  descriptors: root.document.descriptors,
  states: root.document.registry.$states,
  widgets: root.effective.widgets,
  memberships: root.effective.memberships,
  hostAvailable: root.effective.hostAvailable,
  ready: root.effective.phase === "ready",
  index: widgetIndex(root),
});

function widgetReading(
  parts: ReturnType<typeof widgetParts>,
  descriptor: WidgetDescriptor,
) {
  const { id, tag } = descriptor;
  const currentDescriptor =
    JSON.stringify(parts.descriptors.get(id)) === JSON.stringify(descriptor);
  // A live revision connects and prepares replacement nodes before their complete
  // document capture is adopted. An id shared with the outgoing node must not lend the
  // replacement its old semantic state during that preparation window.
  const current = currentDescriptor ? parts.widgets.get(id) : undefined;
  const actionSpecs = descriptor.declaration.verbs ?? {};
  const states = parts.states[tag] ?? {};
  const entries = parts.index.byWidget.get(id) ?? NO_ENTRIES;
  const desired = entries.desired;
  const durableUndo = entries.undo;
  const localUndo = desired
    .map(({ e }) => e)
    .filter((event) => String(event.id).startsWith(PENDING));
  // The user acts only on the verbs they write; an agent's verb reaches this widget as
  // state and never as a control.
  const actions = Object.fromEntries(
    Object.entries(actionSpecs)
      .filter(([verb]) => states[verb]?.writer === "user")
      .map(([verb]) => [
        verb,
        {
          available:
            currentDescriptor &&
            parts.hostAvailable &&
            parts.ready &&
            !descriptor.quoted,
          inForce: desired
            .filter(({ e }) => e.verb === verb)
            .map(({ e, unit, value }) => ({ event: e, unit, value })),
          undo: parts.hostAvailable
            ? [...localUndo, ...durableUndo].filter((event) => event.verb === verb)
            : [],
        },
      ]),
  );
  return {
    state: current?.state ?? {},
    memberships: currentDescriptor ? (parts.memberships.get(id) ?? {}) : {},
    actions,
  };
}

// A widget's reading of `root`, read once, as its selection (`selectWidget`) reads the
// published root: for a root a transition is still computing (`WidgetWord`).
export const widgetReadingIn = (root: SemanticRoot, descriptor: WidgetDescriptor) =>
  widgetReading(widgetParts(root), descriptor);

export function createSemanticApplication({
  registry = AtomRegistry.make(),
}: {
  registry?: AtomRegistry.AtomRegistry;
} = {}) {
  // The parts of the root `derive` folds into `effective`.
  type FoldInputs = {
    document: SemanticDocument;
    authoritative: AuthoritativeState | null;
    unresolved: LedgerEntry[];
    // Entries that left the ledger via logging or refusal. Each stays until the next
    // folding publication after `markDrawn` records that the page drew it, so its
    // thread stays gestured through that drawing (and any retry of a logged reading).
    settled: LedgerEntry[];
    // Content versions this tab has marked read and the log has not yet answered for.
    // Marking read is bookkeeping, not a gesture, so it has no place in the ordered
    // `unresolved` ledger; each leaves once the answer carrying it is applied.
    markingRead: ContentVersion[];
    // How the server answered the page's latest read: with a reading the page adopted
    // (`reached`), with nothing (`unreachable`, as before its first answer, or `refused`
    // where it refused this tab's key), with an error of its own (`faulted`, whose
    // words `fault` keeps), or with one the page could not apply (`broken`). It is
    // what the page's status says about the server.
    reach: Reach;
    // Whether a try at sending has come back with its gesture neither logged nor refused,
    // or is still out after two seconds, and something has waited to be sent ever since.
    // Sends go in order, so none behind it has got through either.
    missed: boolean;
    hostAvailable: boolean;
    // The threads whose reply the user is in, by the name each reply gives its thread,
    // and those among them the log no longer holds (`goneFrom`).
    replying: readonly string[];
    gone: readonly Thread[];
  };
  const inputs: FoldInputs = {
    document: {
      revision: null,
      registry: { $states: {} },
      authored: new Map(),
      descriptors: new Map(),
    },
    authoritative: null,
    unresolved: [],
    settled: [],
    markingRead: [],
    reach: { reach: "unreachable" },
    missed: false,
    hostAvailable: true,
    replying: [],
    gone: [],
  };
  const initial = {
    ...inputs,
    data: {
      version: null as string | null,
      sources: {} as Record<string, SourceReading>,
    },
    effective: derive(inputs),
  };
  const publisher = createApplicationPublisher(initial, { registry });
  // Read by every widget's selection in place of the root, so a publication that moves
  // none of these parts, such as a comment's, reads no widget again.
  const parts = publisher.select(widgetParts);
  let dataTaken = -Infinity;
  let order = 0;
  // Attempts marked drawn by `markDrawn`, pruned from `settled` on the next fold.
  const drawn: Set<string> = new Set();

  function derive({
    document,
    authoritative: state,
    unresolved,
    settled,
    markingRead,
    reach,
    missed,
    hostAvailable,
    gone,
  }: FoldInputs) {
    const events = state?.events ?? [];
    const local = unresolved.filter((entry) => DRAWN_LOCALLY.has(entry.state));
    // What this tab's undos on their way take back, by each id it can go by here: the one
    // the undo names, its pending id and the log's.
    const undone: Map<string, Undoing> = new Map();
    for (const { event, undoes, unsent, closing } of local) {
      if (event.kind !== "undo") continue;
      const logged = admittedId(undoes, unresolved, events);
      for (const name of [event.undoes, undoes && PENDING + undoes, logged])
        if (name) undone.set(name, { unsent, closing });
    }
    // A gesture taken back before the log had it goes with the workflow and task it opens.
    const stands = (id: string) => !undone.get(id)?.unsent;
    // The shown revision's server view, resolved here once for every reader of this
    // document's page state. Its basis is transport identity, which the adoption
    // boundary has already matched to the log reading; left in, a read that only moved
    // the log's sequence would publish a changed effective reading.
    const served = state?.browser.views[String(document.revision)];
    const view = shownView(served);
    const pageProjection = view?.document.projection;
    const threadProjection = view?.thread.projection;
    const admitted = normalizedProjection([pageProjection, threadProjection]);
    const coverage = logCoverage(pageProjection, threadProjection, events);
    // A revision may reuse a widget/verb with a different operation. Keep its pending
    // delivery, but stop drawing it against that new declaration. This tab wrote a
    // pending action's definition itself, so it draws while the shown declaration
    // still defines the same one; the server validates the durable payload.
    const drawsAction = (e: ProjectionEntry["e"]) => {
      const descriptor = document.descriptors.get(e.widget);
      const state = descriptor && stampedState(document.registry, descriptor.tag, e);
      return Boolean(state && sameStateDefinition(e.meaning.state, state.definition));
    };
    const projection = foldProjection({
      ...admitted,
      coverage,
      pendingEntries: local.flatMap(({ projection }) =>
        projection && drawsAction(projection.e) ? [projection] : [],
      ),
      undone,
    });
    // A local comment belongs to the shown document even before saved history arrives.
    // Fold it through the same ledger and receipt path in every phase; collection.phase
    // still says whether this is a complete reading. The questions need the log to say which
    // of them the page still holds, so their inventory waits for that reading.
    const ready = state !== null;
    const phase = ready ? "ready" : "offline";
    // The ledger's thread gestures, in the order the user made them.
    const gestures = local.flatMap(
      ({ event, thread, localId, timestamp }): ThreadGesture[] =>
        thread
          ? [thread]
          : event.kind === "resolve" || event.kind === "reopen"
            ? [{ ...event, id: localId, ts: timestamp }]
            : [],
    );
    const folded = foldThreads(
      [...(view?.thread.threads ?? []), ...gone],
      gestures,
      undone,
      events,
    );
    const widgets = foldWidgetStates(document.authored, projection);
    const { memberships } = currentWidgetRelations(document.descriptors, widgets);
    const servedQuestions = ready
      ? normalizedQuestions(
          view?.questions,
          widgets,
          document.descriptors,
          projection.pendingWithdrawals,
          gestureAnswers(local),
        )
      : [];
    const servedTasks = ready ? (view?.tasks ?? []).filter(({ id }) => stands(id)) : [];
    const servedItems = recordIndex([...servedQuestions, ...servedTasks]);
    // The thread a gesture stands in. A message stands in the thread that draws it,
    // under its pending id or, once the log has it, its attempt. Until one does, a
    // comment opens the thread its own id names, and a reply joins the thread holding
    // its parent, or, where no thread holds it, the thread its parent names: a comment
    // of this tab's that the log refused, whose pending id named its thread. A rewrite
    // stands in its message's thread, a resolution in the thread it settles, and an
    // action in the thread whose markup froze its widget; a page widget's action stands
    // in none.
    const named = threadNames(folded);
    const threadOfEntry = ({ event, thread: drawn }: LedgerEntry) => {
      const drawnIn = drawn && named.get(drawn.id)?.id;
      if (drawnIn) return drawnIn;
      switch (event.kind) {
        case "comment":
          return drawn?.id ?? null;
        case "reply":
          return named.get(event.parent)?.id ?? event.parent;
        case "edit":
          return named.get(event.message)?.id ?? null;
        case "resolve":
        case "reopen":
          return named.get(event.thread)?.id ?? null;
        case "action": {
          const held = document.descriptors.get(event.widget)?.document;
          return held?.kind === "thread" ? (held.thread ?? null) : null;
        }
        default:
          return null;
      }
    };
    // Every thread a gesture concerns. Once a reading logs it, that is the log's own
    // filing (the browser state's `thread_memberships`): every thread whose history it
    // changes, the one an answer closes and the one an earlier answer it replaces or
    // takes back had closed among them. Until then it is only what the page draws from
    // the gesture itself: the thread it stands in, or, for an undo, the threads of the
    // gesture it takes back, this tab's own entry or the log's. A thread an answer
    // closes changes in the reading that logs the answer, and the gesture concerns it
    // from that reading on.
    const logged = state?.browser.thread_memberships ?? {};
    const trackedEntries = [...unresolved, ...settled];
    const threadsOfEntry = (entry: LedgerEntry): readonly string[] => {
      const filed = entry.admitted ? logged[entry.admitted.id] : undefined;
      if (filed) return filed;
      const { event } = entry;
      if (event.kind === "undo") {
        const target = trackedEntries.find(
          (each) => each.event.attempt === entry.undoes,
        );
        return target ? threadsOfEntry(target) : (logged[event.undoes] ?? []);
      }
      const thread = threadOfEntry(entry);
      return thread ? [thread] : [];
    };
    const unheld = isUnheld(state);
    // A send this tab has not delivered, in the served workflow's shape, naming the
    // record it serves once `localUpdates` publishes it.
    const localWorkflow = (entry: LedgerEntry): Workflow | null => {
      const turn = isTurnEvent(entry.event) ? entry.thread : null;
      const thread = threadOfEntry(entry);
      if (!turn || thread === null || !stands(turn.id)) return null;
      return {
        id: `pending:${entry.event.attempt}`,
        seq: entry.order,
        input: turn.id,
        message: turnMessage(turn),
        thread,
        local: true,
        coordinate: ["thread", thread],
        task: null,
        state: "waiting",
        reason: null,
        taken_in: false,
        ts: turn.ts ?? null,
        detail: null,
        detail_seq: null,
        agent: null,
        session: null,
        delivery_seq: null,
        delivery_session: null,
        delivery_turn: null,
        handed_seq: null,
        failure: null,
        started_by: [],
        launching: entry.launching,
        unheld,
        unsent:
          SENDING.has(entry.state) &&
          (reach.reach !== "reached" || (missed && !entry.launching)),
        subject: { kind: "thread", id: thread },
        revision: entry.event.revision ?? document.revision,
      };
    };
    const servedWorkflows = (state?.workflows ?? []).filter(({ input }) =>
      stands(input),
    );
    const sends = localUpdates([
      ...(unheld
        ? servedWorkflows.map((workflow) => ({ ...workflow, unheld: true }))
        : servedWorkflows),
      ...local.flatMap((entry) => localWorkflow(entry) ?? []),
    ]);
    const workflows = sends.workflows;
    // The record leading a thread is the server's reading, except that a thread this tab opened
    // before the server has read it stands by the record its newest send in flight
    // publishes.
    const sendingIn = new Map(
      sends.records.flatMap((item) =>
        item.next_actor === "agent" && item.thread !== null
          ? [[item.thread, item.id] as const]
          : [],
      ),
    );
    const sendsLed = folded.map((thread): Thread => {
      const served =
        thread.leading === null ? undefined : servedItems.get(thread.leading);
      const sent = sendingIn.get(thread.id);
      return sent && thread.leading !== null && thread.leading !== sent && !served
        ? { ...thread, leading: sent }
        : thread;
    });
    // The tasks this tab's sends open join the served inventory once it is read.
    const localRecords = ready ? sends.records : [];
    const tasks = [...servedTasks, ...localRecords];
    const items = collection([...servedQuestions, ...tasks]);
    const recordsById = recordIndex(items.all);
    const threads = readThreadRecords(
      sendsLed,
      document,
      widgets,
      workflows,
      servedQuestions,
      tasks,
      markingRead,
      ready,
    );
    const threadsNamed = threadIndex(threads);
    const workLists = {
      phase,
      ...localWorkLists(
        ready ? (view?.work_lists ?? NO_WORK_LISTS) : NO_WORK_LISTS,
        localRecords,
        recordsById,
        sendingIn,
        servingIndex(workflows),
        stands,
      ),
    };
    return {
      phase,
      hostAvailable,
      projection,
      widgets,
      work: {
        phase,
        ...items,
        byId: recordsById,
        placeNames: questionPlaceNames(items.all),
        contexts: questionContexts(items.all),
        liveWidgets: liveWidgetQuestions(items.all),
      },
      workflows,
      thread: {
        named: threadsNamed,
        collection: { phase, threads },
        // The threads the gestures this tab's ledger still holds concern, and those
        // settled by an adopted reading or a refusal until a pass draws that reading
        // (held-news.js, `decide`).
        gestured: [...new Set(trackedEntries.flatMap(threadsOfEntry))],
      },
      // Questions (on the user), Tasks (on the agent), and done: the served rows and
      // this tab's sends, each on its record's list (`localWorkLists`).
      work_lists: workLists,
      // Part of the effective reading, so a read that changes only the view's
      // reports, publication time, or undo list moves the reading and reaches its readers.
      view,
      undone,
      coverage,
      memberships,
      // The attempts still waiting for their POST's answer, in ledger order.
      sending: unresolved
        .filter((entry) => SENDING.has(entry.state))
        .map((entry) => entry.event.attempt),
      activity: state?.activity ?? null,
    };
  }

  // The threads an undo took from the log, from another device or as this one's got
  // through, while the user was in their reply box. Each stays, its messages going,
  // until they leave the reply or the log holds it, so the letters they type next don't
  // run as keys and a reply on its way keeps its thread.
  const goneFrom = (prior: Immutable<FoldInputs>, next: FoldInputs) => {
    const names = [
      ...next.replying,
      ...next.unresolved.flatMap(({ event }) =>
        event.kind === "reply" ? event.parent : [],
      ),
    ];
    if (!names.length) return [];
    const served = ({ authoritative, document }: Immutable<FoldInputs>) =>
      authoritative?.browser.views[String(document.revision)]?.thread.threads ?? [];
    const held = threadNames(served(next));
    const before = threadNames([...prior.gone, ...served(prior)]);
    const gone = names.flatMap((name) =>
      held.has(name) ? [] : (before.get(name) ?? []),
    );
    return [...new Set(gone)].map((thread) => ({
      ...thread,
      msgs: thread.msgs.map((message) => ({ ...message, withdrawing: true })),
    }));
  };

  // Publish what is no fold input, without running `derive`.
  function publishMeta(changes: Pick<Partial<typeof initial>, "data" | "replying">) {
    const prior = publisher.peek();
    return publisher.publish({ ...prior, ...changes } as typeof initial);
  }

  // Publish fold-input changes, pruning drawn entries from `settled` and re-deriving
  // `effective` only when a fold input moved.
  function publishFold(changes: Partial<FoldInputs>) {
    const prior = publisher.peek();
    const next = { ...prior, ...changes } as typeof initial;
    if (drawn.size) {
      const active = new Set(next.unresolved.map((item) => item.event.attempt));
      const remaining = next.settled.filter((item) => !drawn.has(item.event.attempt));
      if (remaining.length !== next.settled.length) next.settled = remaining;
      for (const attempt of drawn) if (!active.has(attempt)) drawn.delete(attempt);
    }
    next.gone = goneFrom(prior, next);
    next.effective = derive(next);
    // A publication that moves nothing tells no subscriber.
    return publisher.publish(next);
  }

  // An answer taken, read through, or activated before the one already adopted.
  const overtaken = (state: AuthoritativeState) => {
    const prior = publisher.peek().authoritative;
    return Boolean(
      prior &&
      (state.taken < prior.taken ||
        state.browser.basis.through_seq < prior.browser.basis.through_seq ||
        state.active.revision < prior.active.revision),
    );
  };

  // An answer this document can take on with `revision` showing: not overtaken, and
  // holding a view of the revision that would be current.
  const adoptable = (
    state: AuthoritativeState,
    candidate: SemanticDocument | number | null,
  ) => {
    const prior = publisher.peek();
    if (overtaken(state)) return false;
    const revision =
      typeof candidate === "number"
        ? candidate
        : (candidate?.revision ?? prior.document.revision);
    const view = state.browser.views[String(revision)];
    return Boolean(
      view &&
      view.basis.revision === revision &&
      view.basis.through_seq === state.browser.basis.through_seq,
    );
  };

  // The ledger's own readings select their parts, so a paint that reads one follows
  // the ledger and the log, whose events carrying an attempt are receipts, rather than
  // every publication.
  const unresolvedPart = publisher.select((root) => root.unresolved);
  const eventsPart = publisher.select((root) => root.authoritative?.events ?? []);
  const widgetsPart = publisher.select((root) => root.effective.widgets);
  const entry = (attempt: string) =>
    registry.get(unresolvedPart.atom).find((item) => item.event.attempt === attempt);
  const ledgerAndLog = () =>
    [registry.get(unresolvedPart.atom), registry.get(eventsPart.atom)] as const;
  const update = (attempt: string, change: (entry: LedgerEntry) => LedgerEntry) =>
    publishFold({
      unresolved: publisher
        .peek()
        .unresolved.map((item) =>
          item.event.attempt === attempt ? change(item) : item,
        ),
    });
  // The ledger after `signal` reaches each attempt `admitted` names, with the log's
  // event for it (or null), and the entries that left, with that event. The caller
  // publishes it.
  const transition = (signal: Signal, admitted: Map<string, Event | null>) => {
    const left: LedgerEntry[] = [];
    const unresolved = publisher.peek().unresolved.flatMap((item) => {
      if (!admitted.has(item.event.attempt)) return [item];
      const event = admitted.get(item.event.attempt) ?? null;
      const next = advance(item, signal, event);
      if (!next) left.push({ ...item, admitted: item.admitted ?? event });
      return next ? [next] : [];
    });
    return { unresolved, left };
  };
  // Whether what is left in the ledger still waits behind a miss. That one send was
  // taken or refused says nothing of whether the next gets through.
  const stillMissed = (missed: boolean, unresolved: readonly LedgerEntry[]) =>
    missed && unresolved.some((item) => SENDING.has(item.state));
  // Each receipt among `events`, by the attempt it carries.
  const byAttempt = (events: readonly Event[]): Map<string, Event | null> =>
    new Map(
      events.flatMap((receipt) =>
        receipt.attempt ? [[receipt.attempt, receipt] as const] : [],
      ),
    );

  return Object.freeze({
    atom: publisher.atom,
    peek: publisher.peek,
    select: publisher.select,
    // Version comparison receives a server projection already interpreted through the
    // requested revision's registry. Keep that admitted spec on the wire; the current
    // document contract must not reinterpret historical events.
    projectDocument(projection: ServedView["document"]["projection"]) {
      return foldProjection({
        ...normalizedProjection([projection]),
        pendingEntries: [],
      });
    },
    // Every widget's current state, which the replay render check reads.
    selectWidgets() {
      return registry.get(widgetsPart.atom);
    },
    // A widget's reading, compared by `Equal.equals` on the reading it returns so a
    // publication that moves another widget notifies neither this widget nor its Seat.
    selectWidget(descriptor: WidgetDescriptor) {
      return publisher.select((from) => widgetReading(from, descriptor), parts);
    },
    entry,
    identify(revision: number | null, stamp: number | null = null, live = false) {
      return publishFold({
        document: { ...publisher.peek().document, revision, stamp, live },
      });
    },
    setHostAvailable(hostAvailable: boolean) {
      return publishFold({ hostAvailable });
    },
    markRead(items: ContentVersion[]) {
      return publishFold({
        markingRead: [...publisher.peek().markingRead, ...items],
      });
    },
    settleMarkRead(items: ContentVersion[]) {
      const done = new Set(items.map(versionKey));
      return publishFold({
        markingRead: publisher
          .peek()
          .markingRead.filter((item) => !done.has(versionKey(item))),
      });
    },
    captureDocument(document: SemanticDocument) {
      if (publisher.peek().authoritative)
        throw new Error("an admitted document changes only through adopt");
      return publishFold({ document });
    },
    setReplying(replying: readonly string[]) {
      const now = publishMeta({ replying });
      return now.gone.length ? publishFold({}) : now;
    },
    setReach(reach: Reach) {
      const now = publisher.peek();
      if (now.reach.reach === reach.reach && now.reach.fault === reach.fault)
        return now;
      return publishFold({ reach });
    },
    // Source revisions are digests with no order, so a reading's data is ordered by
    // the moment the server took it: an answer taken before the one already accepted
    // is older, whichever order the two arrive in.
    acceptData(data: typeof initial.data, taken: number) {
      if (taken < dataTaken) return false;
      dataTaken = taken;
      if (data.version === publisher.peek().data.version) return false;
      publishMeta({ data });
      return true;
    },
    // Whether this answer could be adopted with `revision` showing, asked without
    // adopting it. A live activation patches the document before it adopts, and a patch
    // is not something to undo, so the candidate is judged before the user's page is
    // touched. One definition read from two places, because two would be one edit away
    // from a document patched to a revision the answer it was patched for declines to
    // speak for.
    canAdopt(
      state: AuthoritativeState,
      document: SemanticDocument | number | null = null,
    ) {
      return adoptable(state, document);
    },
    // Whether an answer is older than the one adopted, whichever revision it would
    // show. Transport drops such an answer before preparing anything for it.
    overtaken,
    // `revision` is the revision a live activation has just installed into this
    // document, and adopting the answer that named it is where its revision and stamp
    // become current.
    // The two are one reading: published apart, every widget renders once against a
    // state holding no view of the revision the document now shows — an empty
    // projection, indistinguishable for many widgets from their authored condition,
    // so the second publication changes nothing and never reaches them.
    adopt(state: AuthoritativeState, document: SemanticDocument | null = null) {
      const prior = publisher.peek();
      if (!adoptable(state, document)) return false;
      const authoritative = state;
      // The reading and what it logs are one publication: the entries whose receipts
      // it holds stop drawing from the gesture as the log starts drawing them, and an
      // accepted one leaves with it.
      const { unresolved, left } = transition("log", byAttempt(authoritative.events));
      publishFold({
        document: document ?? prior.document,
        authoritative,
        unresolved,
        ...(left.length && { settled: [...prior.settled, ...left] }),
        reach: { reach: "reached" },
      });
      return true;
    },
    // Take the user's gesture into the ledger, in one publication that draws it. An
    // action, or an undo of one, carries what its widget says of its question as the
    // gesture leaves the widget's state (`answered`), asked of the root this publication
    // installs before anyone reads it, so the same publication draws the question
    // answered or open and the POST carries the word to the log (`awaits`).
    enqueue(
      event: Command,
      timestamp: string,
      {
        plainText = event.text ?? event.emoji ?? "",
        launching = false,
        answered,
      }: {
        plainText?: string | undefined;
        launching?: boolean;
        answered?: WidgetWord;
      } = {},
    ) {
      if (entry(event.attempt)) return null;
      const before = publisher.peek();
      const localId = PENDING + event.attempt;
      const thread = isThreadEvent(event)
        ? { ...threadForAttempt(event, timestamp), plainText }
        : event.kind === "edit"
          ? { ...editForAttempt(event, timestamp), plainText }
          : null;
      const undoTarget =
        event.kind === "undo"
          ? before.unresolved.find((item) => item.localId === event.undoes)
          : null;
      const undone =
        undoTarget?.event ??
        before.authoritative?.events.find(({ id }) => id === event.undoes);
      const inThread = event.parent ?? event.message ?? event.thread;
      const { named, collection } = before.effective.thread;
      const resolved =
        collection.threads[named.get(inThread ?? "") ?? -1]?.resolved ?? null;
      const target =
        event.kind === "undo"
          ? (undoTarget?.projection ??
            before.effective.projection.classified.get(event.undoes))
          : null;
      const widget =
        event.kind === "action" ? before.document.authored.get(event.widget) : null;
      // The widget's own captured declaration, as its reading (`widgetReading`) and the
      // projection's meaning check read it.
      const declaration =
        event.kind === "action"
          ? before.document.descriptors.get(event.widget)?.declaration
          : null;
      const spec =
        event.kind === "action" && widget ? declaration?.verbs?.[event.verb] : null;
      const unit =
        event.kind === "action" && spec
          ? spec.unit === "widget"
            ? event.widget
            : event.detail[spec.unit]
          : null;
      const localOrder = ++order;
      const projection: ProjectionEntry | null =
        event.kind === "action" && widget && spec && typeof unit === "string"
          ? {
              unit,
              spec,
              coordinate: stateCoordinate(event.widget, unit, event.verb),
              localOrder,
              e: {
                ...event,
                id: localId,
                meaning: {
                  state:
                    before.document.registry.$states[widget.tag]?.[event.verb]
                      ?.definition,
                },
              },
              value: spec.record ? foldedValue(event, spec.record) : event.verb,
            }
          : null;
      // The action whose widget's question the gesture speaks for: the action itself,
      // or the one an undo takes back, drawn, still sending or in the log, whose
      // `origin` names the widget's kind where no captured descriptor does.
      const acted = event.kind === "undo" ? (target?.e ?? undone) : event;
      const concerned = acted?.kind === "action" ? acted.widget : null;
      const kind = concerned
        ? (before.document.descriptors.get(concerned)?.tag ??
          (acted && "meaning" in acted ? acted.meaning.state?.origin : null) ??
          null)
        : null;
      const added: LedgerEntry = {
        event: structuredClone(event),
        localId,
        timestamp,
        order: localOrder,
        projection,
        coordinate: (projection ?? target)?.coordinate ?? null,
        thread,
        undoes: undone?.attempt ?? null,
        closing: undoTarget
          ? undoTarget.closing
          : inThread && resolved && event.kind !== "resolve" && !event.emoji
            ? {
                thread: inThread,
                resolved: resolved as NonNullable<Thread["resolved"]>,
              }
            : null,
        unsent: Boolean(undoTarget),
        state: "sending",
        admitted: null,
        launching,
        widget: concerned,
      };
      if (added.event.kind === "action" && before.authoritative)
        added.event.through_seq = before.authoritative.browser.basis.through_seq;
      const unresolved = [...before.unresolved, added];
      const word = concerned
        ? answered?.(concerned, kind, () => {
            const next = { ...before, unresolved } as typeof initial;
            return { ...next, effective: derive(next) };
          })
        : undefined;
      // The entry is still this transition's own until it publishes.
      if (
        typeof word === "boolean" &&
        (added.event.kind === "action" || added.event.kind === "undo")
      )
        added.event.answered = word;
      publishFold({ unresolved });
      return added;
    },
    // The POST accepted `attempt` as the log's `accepted`.
    accept(attempt: string, accepted: Event) {
      if (!entry(attempt)) return;
      const { unresolved, left } = transition("accept", new Map([[attempt, accepted]]));
      const { missed, settled } = publisher.peek();
      publishFold({
        unresolved,
        missed: stillMissed(missed, unresolved),
        ...(left.length && { settled: [...settled, ...left] }),
      });
    },
    // A POST came back with its gesture neither logged nor refused, or hasn't come back
    // for two seconds.
    miss() {
      publishFold({ missed: true });
    },
    // The POST refused `attempt`, or it can no longer be sent. It and every gesture
    // naming it by its pending id (`namesEvent`) — and so on down, since a rewrite over
    // that rewrite names only the one between — leave the ledger into `settled`. Returns
    // the dependent attempts.
    refuse(attempt: string) {
      const refused = entry(attempt);
      if (!refused) return [];
      const prior = publisher.peek();
      const ledger = prior.unresolved;
      const gone = [refused.localId];
      const dependents: string[] = [];
      for (let grew = true; grew;) {
        grew = false;
        for (const item of ledger)
          if (
            item.event.attempt !== attempt &&
            !dependents.includes(item.event.attempt) &&
            gone.some((id) => namesEvent(item.event, id))
          ) {
            dependents.push(item.event.attempt);
            gone.push(item.localId);
            grew = true;
          }
      }
      const dropped = new Set([attempt, ...dependents]);
      const left = ledger.filter((item) => dropped.has(item.event.attempt));
      const unresolved = ledger.filter((item) => !dropped.has(item.event.attempt));
      publishFold({
        unresolved,
        missed: stillMissed(prior.missed, unresolved),
        settled: [...prior.settled, ...left],
      });
      return dependents;
    },
    // Record that the page has drawn these attempts, without publishing.
    markDrawn(attempts: Iterable<string>) {
      const seen = new Set(attempts);
      const { unresolved, settled } = publisher.peek();
      for (const item of [...settled, ...unresolved])
        if (seen.has(item.event.attempt)) drawn.add(item.event.attempt);
    },
    // Whether the page draws `entry` from the gesture, since no adopted reading logs it.
    drawnLocally: (entry: Pick<LedgerEntry, "state">) => DRAWN_LOCALLY.has(entry.state),
    // Just before a send, a gesture naming one this tab sent, by its pending id, names
    // it by the id the log gave it once the log has answered, in every field that names
    // an event (`nameAdmitted`): a reply's `parent`, a resolution's `thread`, the
    // revision an edit is written over (`base`), as a second rewrite over a first still
    // sending is, an undo's target. The ledger keeps the pending name of a `parent` or
    // `thread`, which finds the thread whether or not a reading holding it has arrived
    // (`threadNames`); the log's finds it only from that reading on. Returns the gesture
    // to send, or null for an undo still naming a gesture the log never took, since it
    // would take back nothing the log knows.
    nameEvents(sent: Command) {
      const logged = (pending: string) => admittedId(pending, ...ledgerAndLog());
      const event = nameAdmitted(sent, logged);
      const kept = nameAdmitted(sent, logged, EVENT_FIELDS);
      if (kept !== sent) update(sent.attempt, (item) => ({ ...item, event: kept }));
      return event.kind === "undo" && namesPending(event) ? null : event;
    },
  });
}
