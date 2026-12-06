/** One semantic root for accepted state, authored values, and ordered local attempts,
 * each captured widget's state in atoms of its own, and the atoms derived from them.
 *
 * DOM capture transfers typed initial values; transport transfers complete admitted
 * readings, which the server serves widget by widget. A publication writes those
 * inputs; the pure folds derive every reading of them in atoms, a widget's from that
 * widget's inputs alone, read once the publication's batch drains.
 * Internal producers transfer ownership on publication and retain no mutable borrow.
 * Public widget values are copied at their package boundary.
 * Promises, rendering instances, and proof of presentation stay outside this owner.
 */
import {
  hasObligationSource,
  obligationContexts,
  obligationPlaceNames,
} from "./obligations/source.js";
import { VERB_WRITERS } from "./kernel-facts.js";
import { Atom, AtomRegistry, Equal, Option } from "/vendor/effect-ui.js";
import type { AtomRead } from "../base/state-atom.js";
import { afterBatch, batched } from "../base/batched.js";
import {
  createApplicationPublisher,
  immutable,
  sameFields,
  share,
} from "../base/snapshot.js";
import {
  coordinateOf,
  entriesInForce,
  foldProjection,
  foldedValue,
  foldWidget,
  obligationValue,
  stateCoordinate,
} from "./projection/model.js";
import { stampedState, sameStateDefinition } from "./registry-contract.js";
import { foldThreads, readThreadRecords, threadNames } from "./thread/model.js";
import {
  threadForAttempt,
  editForAttempt,
  isThreadEvent,
  isTurnEvent,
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
  PendingProjection,
  Projection,
  ProjectionEntry,
  ContentVersion,
  Workflow,
  Coverage,
  SourceReading,
} from "../../types/domain.js";
import type {
  CompleteUnion,
  ServedObligation,
  ServedProjection,
  ServedProjectionSlice,
  ServedQueueRow,
  ServedState,
  ServedSubject,
  ServedView,
} from "../../types/contract.js";
import type { Immutable } from "../base/snapshot.js";
import type { StampedRegistry } from "./registry-contract.js";
import type { AuthoredWidgetOf, FoldedWidget } from "./projection/model.js";

type GestureState =
  | "sending"
  | "sending:logged"
  | "sending:presented"
  | "accepted"
  | "accepted:logged"
  | "accepted:presented"
  | "refused";

type Signal = "accept" | "refuse" | "log" | "present";

/* The lifecycle of one unresolved gesture, from the turn that makes it to the
 * publication that retires it.
 *
 * Two things happen to a gesture independently, and either can come first: its POST
 * answers, accepting or refusing it, and readings of the log come to hold its receipt,
 * first adopted and then presented. A state therefore names both: `sending` or
 * `accepted`, then `:logged` once an adopted reading holds the receipt and
 * `:presented` once the document pass carrying one has run. A refusal ends the log's
 * part, since a refused attempt has no receipt to read.
 *
 * `sending` and `accepted` are drawn from the gesture; from `:logged` on, the log's
 * own event draws it. An entry leaves in one of three ways. A refused one waits for
 * `release`, once the reading it restores is on the page. An accepted one other than
 * an action leaves on reaching `accepted:logged`, in the same publication as the
 * reading that logs it, or as the acceptance where the reading came first. The log
 * draws it from then on, so the page draws that reading in one pass, and `settled`
 * keeps its thread gestured until that pass has run. An accepted action waits for that pass,
 * since its widget can hold a reading past it (a deferred widget): it goes on to
 * `accepted:presented` and waits there for `release`, which its owner calls once
 * those regions have committed. A signal a state has no edge for leaves it where it
 * is, and `present` moves only actions. */
const LIFECYCLE: Record<GestureState, Partial<Record<Signal, GestureState>>> = {
  sending: {
    accept: "accepted",
    refuse: "refused",
    log: "sending:logged",
    present: "sending:presented",
  },
  "sending:logged": {
    accept: "accepted:logged",
    refuse: "refused",
    present: "sending:presented",
  },
  "sending:presented": { accept: "accepted:presented", refuse: "refused" },
  accepted: { log: "accepted:logged", present: "accepted:presented" },
  "accepted:logged": { present: "accepted:presented" },
  "accepted:presented": {},
  refused: {},
};

// Still waiting for its POST's answer: the delivery queue's and the traffic ledger's
// reading of the ledger.
const SENDING: Set<GestureState> = new Set([
  "sending",
  "sending:logged",
  "sending:presented",
]);
// Drawn from the gesture, because no adopted reading holds its receipt.
const DRAWN_LOCALLY: Set<GestureState> = new Set(["sending", "accepted"]);
// The states `release` retires.
const RELEASABLE: Set<GestureState> = new Set(["accepted:presented", "refused"]);
// Gestures still waiting for a document pass: either locally drawn before their
// receipt is logged, or logged in an adopted reading the page has not presented.
const UNPRESENTED: Set<GestureState> = new Set([
  "sending",
  "accepted",
  "sending:logged",
  "accepted:logged",
]);

/** One unresolved gesture. `admitted` is the log's event for it, known from the
 * POST's answer or from a reading, whichever came first. */
type LedgerEntry = {
  event: Command;
  localId: string;
  timestamp: string;
  order: number;
  projection: PendingProjection | null;
  /** What the gesture draws in a thread, as foldThreads reads it: its message,
   * or the user's rewrite of one of theirs. */
  thread: LocalMessage | LocalEdit | null;
  undoTarget: string | null;
  namedParent?: string;
  state: GestureState;
  admitted: Event | null;
  /** Whether the server had to launch the page's agent before it could take the
   * gesture, as the tab read the server when it sent it. */
  launching: boolean;
};

// The log's id for a gesture this tab sent: its ledger entry's while it stands, its
// receipt's, the logged event carrying its attempt, once released.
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
  const action = entry.event.kind === "action";
  if (signal === "present" && !action) return entry;
  const state = LIFECYCLE[entry.state][signal];
  if (!state) return entry;
  if (state === "accepted:logged" && !action) return null;
  return { ...entry, state, admitted: entry.admitted ?? admitted };
}

export type Reach =
  | { reach: "waiting"; fault?: never }
  | { reach: "reached" | "unreachable" | "refused" | "broken"; fault?: never }
  | { reach: "faulted"; fault: string };
/** The state the server serves (`served_state/state.schema.json`), whose type the
 * build generates. The server answers `active` and `browser` null only before a page's
 * first revision, when it serves no document a runtime could run in
 * (`http_routes.handle_get`), so every answer this runtime reads has both. The names below
 * select from it. */
type AuthoritativeState = ServedState & {
  active: NonNullable<ServedState["active"]>;
  browser: NonNullable<ServedState["browser"]>;
  data: { version: string; sources: Record<string, SourceReading> };
};
/** A server view with its basis, the transport identity, left off. */
type PageView = Omit<ServedView, "basis">;
export type ObligationRecord = ServedObligation;
/** The selections `readObligations` publishes from a view's one list of obligation
 * records. */
type ObligationLists = {
  all: readonly ObligationRecord[];
  user: readonly ObligationRecord[];
  unanswered: readonly ObligationRecord[];
};

/** One row of On Me, On <agent> or Done, as `served_state.queues` serves it or this
 * tab places it: `owner` names the list. A row names its record by `id`, and `also`
 * the other records the user answers at its place. Each row joins this tab's current
 * obligation record (`CurrentQueueItem`, `queueRow`), which says where the item
 * stands: whether the agent has it in hand, and how a done one ended. */
export type QueueItem = CompleteUnion<ServedQueueRow>;
export type CurrentQueueItem = QueueItem & { obligation: ObligationRecord };

type WireQueues = {
  on_user: readonly QueueItem[];
  on_agent: readonly QueueItem[];
  done: readonly QueueItem[];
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
        heldElsewhere?: string;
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
const admittedEntry = (wire: ServedProjectionSlice["entries"][number]) => ({
  coordinate: stateCoordinate(...wire.coordinate),
  e: wire.event,
  restated: wire.restated,
  absorbed: wire.absorbed,
  stands: wire.stands,
  scope: wire.scope,
  spec: wire.spec,
  unit: wire.coordinate[1],
  value: wire.value,
});
// One widget's slice of a served projection as the fold reads it.
const admittedSlice = (slice: ServedProjectionSlice | null) => ({
  entries: slice?.entries.map(admittedEntry) ?? [],
  actionIds: slice?.actions ?? [],
  desiredIds: slice?.desired ?? [],
});
// What `held`, an object a served reading keys by id, holds under `id`, or undefined: a
// widget's id is the author's, and may name a field every object inherits.
const own = <T>(held: Readonly<Record<string, T>> | undefined, id: string) =>
  held && Object.hasOwn(held, id) ? held[id] : undefined;
// A widget's slice of a view, from its page's projection or its threads'. The server
// classifies both under the view's registry, and a widget's id names one widget across
// them, so a widget has one slice.
const sliceIn = (view: PageView | null, id: string): ServedProjectionSlice | null =>
  own(view?.document.projection.widgets, id) ??
  own(view?.thread.projection.widgets, id) ??
  null;
// Every slice of the view's projections.
const slicesIn = (projections: readonly (ServedProjection | undefined)[]) =>
  projections.flatMap((projection) => Object.values(projection?.widgets ?? {}));

// Each widget event and undo in the log, with the coordinate the view's projections
// classify it at, an undo at its target's, or null where they classify none: what the
// page's applied stamp counts (`records/projection/presentation.js`).
function logCoverage(
  pageProjection: PageView["document"]["projection"] | undefined,
  threadProjection: PageView["thread"]["projection"] | undefined,
  events: readonly Event[],
): Coverage[] {
  if (!pageProjection || !threadProjection) return [];
  const coordinates: Map<string, readonly string[]> = new Map();
  for (const slice of slicesIn([pageProjection, threadProjection]))
    for (const entry of slice.entries)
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

// The widget an action concerns, or an undo of one: the only gestures that carry the
// widget's word on whether its obligation is answered (`awaits`).
const gestureWidget = ({
  event,
  projection,
}: Pick<LedgerEntry, "event" | "projection">): string | null =>
  event.kind === "action"
    ? event.widget
    : projection?.kind === "undo"
      ? projection.target.e.widget
      : null;

// What this tab's gestures the log has yet to read say of each widget's obligation: the
// word the newest of them carries, by widget.
const gestureAnswers = (
  local: readonly LedgerEntry[],
): ReadonlyMap<string, boolean> => {
  const said: Map<string, boolean> = new Map();
  for (const entry of local) {
    const widget = gestureWidget(entry);
    if (widget !== null && typeof entry.event.answered === "boolean")
      said.set(widget, entry.event.answered);
  }
  return said;
};

// A widget's obligation record as this tab reads it, from the served record, its
// widget's state, the verb it awaits, that widget's withdrawals and its gestures' word.
const widgetObligation = (
  served: Extract<ObligationRecord, { source: { kind: "widget" } }>,
  widget: FoldedWidget,
  withdrawals: Projection["pendingWithdrawals"],
  verb: string,
  said: boolean | undefined,
): ObligationRecord => {
  // An undo of the answer carries the widget's word for the state after it, so the
  // word, not the served record, says whether the answer still stands.
  const item = said === undefined ? served : saidAnswered(served, said);
  const { value, present } = obligationValue(widget, verb, item.answered);
  const pendingValue =
    (widget.entries as { e: Event }[]).some(
      ({ e }) => e.action === verb && !Number.isInteger(e.seq),
    ) ||
    [...withdrawals.values()].some(
      ({ e }) => e.action === verb || e.id === item.answer?.event?.id,
    );
  const answer = present
    ? { value, event: pendingValue ? null : (item.answer?.event ?? null) }
    : null;
  return { ...item, answer };
};

// A served widget record as the widget's gesture leaves it: answered, or open on the
// user again where the server had it answered. One the server withdrew stays withdrawn,
// and an open one keeps its next actor, which only the log decides.
const saidAnswered = <R extends ObligationRecord>(item: R, said: boolean): R => {
  if (item.state === "done" && item.outcome !== "done") return item;
  if (said)
    return {
      ...item,
      answered: true,
      state: "done",
      outcome: "done",
      next_actor: null,
      reason: null,
    };
  return item.answered
    ? {
        ...item,
        answered: false,
        state: "waiting",
        outcome: null,
        next_actor: "user",
        reason: null,
      }
    : item;
};

// The selections of a list of obligation records. A widget's record keeps where the
// server says it stands and its next actor, which only the log decides, apart from what
// its widget's own gestures say of its answer.
const obligationLists = (all: readonly ObligationRecord[]): ObligationLists => ({
  all,
  user: all.filter((item) => item.next_actor === "user"),
  unanswered: all.filter((item) => item.state !== "done"),
});

const NO_QUEUES: WireQueues = { on_user: [], on_agent: [], done: [] };

// Each obligation by its id, indexed as the reading arrives, so a reader asking for one
// does no walk of its own.
const obligationIndex = (all: readonly ObligationRecord[]) =>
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
    if (workflow.obligation !== null && !serving.has(workflow.obligation))
      serving.set(workflow.obligation, workflow);
  return serving;
};

// A pending undo with the id the log gave its target.
const pendingUndo = (
  projection: Extract<PendingProjection, { kind: "undo" }>,
  targetId: string | null,
) => ({ ...projection, targetId });

// A served view as the page reads it, less its basis.
const shownView = (served: ServedView | undefined): PageView | null =>
  served ? (({ basis: _basis, ...rest }) => rest)(served) : null;
// The shown revision's server view, of a root. Its basis is transport identity, which the
// adoption boundary has already matched to the log reading, so a read that moved only
// the log's sequence moves no view.
const viewOf = (root: {
  document: Pick<SemanticDocument, "revision">;
  authoritative: AuthoritativeState | null;
}) => shownView(root.authoritative?.browser.views[String(root.document.revision)]);

/* What is on the user (On Me), what is on the agent (On <agent>), and what is done:
 * the view's served lists (`served_state.queues`), with this tab's unresolved sends
 * placed against them. Every row names an obligation record, and only the
 * agent ends a to-do, so a send moves an item the server listed only where the record
 * is its own subject. What a send leaves anything else, such as which obligations in
 * its thread it answers, waits for the server's reading of it. This adds only the
 * records a send alone publishes (`localUpdates`): the answer it is owed, which stands
 * for every update the server listed open in its thread, and the resend a refused one
 * leaves. Nothing here selects a list again. */
// An item's row, with this tab's record of its obligation and the strongest workflow
// serving that record, the first in the published order.
const queueRow = (
  item: QueueItem,
  obligation: ObligationRecord,
  workflow: Workflow | null,
) => Object.freeze({ ...item, obligation, workflow });

/** @param record each of `items` by its id */
function localQueues(
  listed: WireQueues,
  workflows: readonly Workflow[],
  items: ObligationLists,
  local: readonly ObligationRecord[],
  record: ReadonlyMap<string, ObligationRecord>,
  reportFailure: (reason: unknown) => void,
) {
  // A row naming no record, which only an internal fault serves, is left out.
  const named = (rows: readonly QueueItem[]) =>
    rows.filter((item) => {
      if (record.has(item.id)) return true;
      reportFailure(new Error(`Queue item ${item.id} names no obligation`));
      return false;
    });
  const served = {
    on_user: named(listed.on_user),
    on_agent: named(listed.on_agent),
    done: named(listed.done),
  };
  const inventoryAt = new Map(items.all.map((item, at) => [item.id, at]));
  // The threads holding a send this tab has in flight.
  const sentIn = new Set(
    workflows.flatMap((workflow) =>
      workflow.local &&
      workflow.reason !== "handed_back" &&
      workflow.subject.kind === "thread"
        ? [workflow.thread]
        : [],
    ),
  );
  // Every served row names a record (`named`), and a local row its own.
  const obligationOf = (item: QueueItem) => record.get(item.id)!;
  const idOf = (item: QueueItem) => item.id;
  // Whether an item the server listed as open still stands open in this tab: a
  // record still on the list's side, unless it is an update in a thread this tab has
  // sent to since, whose own record stands for it.
  const standsOpen = (item: QueueItem) => {
    const current = obligationOf(item);
    return (
      current.next_actor === item.owner &&
      !(
        current.source.kind === "update" &&
        current.thread !== null &&
        sentIn.has(current.thread)
      )
    );
  };
  // Whether an item the server listed as done stands open again in this tab.
  const reopened = (item: QueueItem) =>
    obligationOf(item).state !== "done" && obligationOf(item).next_actor === item.owner;
  // Whether an item the server listed as open has ended in this tab.
  const endedHere = (item: QueueItem) => obligationOf(item).state === "done";
  const reopenedFor = (owner: "user" | "agent") =>
    served.done.filter((item) => item.owner === owner && reopened(item));
  const localRows = local.map(localRow);
  return {
    on_user: [
      ...served.on_user.filter(standsOpen),
      ...reopenedFor("user"),
      ...localRows.filter((item) => item.owner === "user"),
    ]
      .toSorted(
        (a, b) =>
          onUserRank(a) - onUserRank(b) ||
          inventoryAt.get(a.id)! - inventoryAt.get(b.id)!,
      )
      .map(idOf),
    on_agent: [
      ...served.on_agent.filter((item) => item.kind !== "todo" && standsOpen(item)),
      ...localRows.filter((item) => item.owner === "agent"),
      ...served.on_agent.filter((item) => item.kind === "todo" && standsOpen(item)),
      ...reopenedFor("agent"),
    ].map(idOf),
    // Newest first, as the server serves it: what ended in this tab has just ended.
    done: [
      ...[...served.on_user, ...served.on_agent].filter(endedHere),
      ...served.done.filter((item) => !reopened(item)),
    ].map(idOf),
  };
}

// A record this tab published, as the row the server would list it under.
const localRow = (item: ObligationRecord): QueueItem => {
  const source = item.source as { kind: "update"; subject: ServedSubject };
  return {
    kind: "update",
    id: item.id,
    owner: item.next_actor as "user" | "agent",
    subject: source.subject,
    thread: item.thread,
    also: [],
  };
};

/* The records this tab's sends publish before the server has read them, in the served
 * record's shape (`obligations.update_obligation`): the answer a message it is sending
 * is owed, one per thread for the newest, as the server's reply to the newest answers
 * every message before it; and the resend each refused message or widget move leaves.
 * Each local workflow names the record it serves. */
function localUpdates(workflows: readonly Workflow[]) {
  const newest: Map<string | null, Workflow> = new Map();
  for (const workflow of workflows)
    if (workflow.local && workflow.reason !== "handed_back")
      newest.set(workflow.thread, workflow);
  const records: ObligationRecord[] = [];
  const named = workflows.map((workflow): Workflow => {
    if (!workflow.local) return workflow;
    const refused = workflow.reason === "handed_back";
    const owner = refused ? workflow : newest.get(workflow.thread)!;
    const id = `update:${owner.id}`;
    if (owner === workflow)
      records.push({
        id,
        source: { kind: "update", id: workflow.input, subject: workflow.subject },
        thread: workflow.thread,
        message: workflow.message,
        prompt: {
          text: null,
          target: "id" in workflow.subject ? workflow.subject.id : workflow.input,
        },
        answer: null,
        end: null,
        next_actor: refused ? "user" : "agent",
        state: workflow.state,
        reason: workflow.reason,
        outcome: null,
        answered: false,
        seen: false,
        workflow: workflow.id,
      });
    return { ...workflow, obligation: id };
  });
  return { workflows: named, records };
}

// The order the server lists On Me in: obligations, then updates to send again;
// records of a kind among themselves in the order the view's inventory holds them.
const onUserRank = (item: QueueItem) => (item.kind === "update" ? 1 : 0);

export type SemanticRoot = ReturnType<
  ReturnType<typeof createSemanticApplication>["peek"]
>;

/** A widget's fold: its projection, of its slice of the served view and the gestures
 * this tab draws on it, and its state, its authored state with the entries in force on
 * it applied, or undefined for a widget the document doesn't capture. */
export type WidgetFold = { projection: Projection; widget: FoldedWidget | undefined };
type UndoEvent = Extract<Event, { kind: "action" }>;
// The parts of a root each widget's atoms are written from (`writeSources`).
type WidgetSources = Pick<SemanticRoot, "document" | "authoritative" | "unresolved">;
// What a widget no gesture has reached draws from.
const NO_LOCAL: readonly PendingProjection[] = Object.freeze([]);
const NO_UNDO: readonly UndoEvent[] = Object.freeze([]);
const NO_MEMBERS: Readonly<Record<string, readonly string[]>> = Object.freeze({});

// What a widget's reading reads besides its descriptor, each by identity.
type WidgetInputs = {
  registered: WidgetDescriptor | undefined;
  states: SemanticDocument["registry"]["$states"][string] | undefined;
  fold: WidgetFold;
  undo: readonly UndoEvent[];
  memberships: Readonly<Record<string, readonly string[]>>;
  hostAvailable: boolean;
  ready: boolean;
};

function widgetReading(inputs: WidgetInputs, descriptor: WidgetDescriptor) {
  const currentDescriptor =
    JSON.stringify(inputs.registered) === JSON.stringify(descriptor);
  // A live revision connects and prepares replacement nodes before their complete
  // document capture is adopted. An id shared with the outgoing node must not lend the
  // replacement its old semantic state during that preparation window.
  const current = currentDescriptor ? inputs.fold.widget : undefined;
  const actionSpecs = descriptor.declaration.verbs ?? {};
  const states = inputs.states ?? {};
  const { actions: inForce, pendingWithdrawals } = inputs.fold.projection;
  const desired = [...inForce.values()];
  const durableUndo = inputs.undo.filter((event) => !pendingWithdrawals.has(event.id));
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
            inputs.hostAvailable &&
            inputs.ready &&
            !descriptor.quoted,
          unavailable: inputs.hostAvailable ? null : "no agent or server is available",
          inForce: desired
            .filter(({ e }) => e.action === verb)
            .map(({ e, unit, value }) => ({ event: e, unit, value })),
          undo: inputs.hostAvailable
            ? [...localUndo, ...durableUndo].filter((event) => event.action === verb)
            : [],
        },
      ]),
  );
  return {
    state: current?.state ?? {},
    memberships: currentDescriptor ? inputs.memberships : NO_MEMBERS,
    actions,
  };
}

type SemanticPresentationPublication = object;

type PresentationLifecycle = {
  begin(): SemanticPresentationPublication;
  seal(publication: SemanticPresentationPublication): unknown;
};

export function createSemanticApplication({
  presentation,
  registry = AtomRegistry.make(),
  claim = () => undefined,
  reportFailure = (reason) =>
    console.error("leaf: a reading contradicts the page", reason),
}: {
  presentation?: PresentationLifecycle;
  registry?: AtomRegistry.AtomRegistry;
  // Run as each publication that moved the root seals, once the batch around it has
  // drained: the regions that claim a paint by reading what it moved (`regionPresenter`).
  claim?: () => void;
  // Told of a served reading that contradicts the document it is read against, which
  // fails only the widget, obligation or row it concerns.
  reportFailure?: (reason: unknown) => void;
} = {}) {
  // Each captured widget's state is atoms of its own. A publication writes what the
  // widget folds from (`writeSources`): its authored state, which the document keeps
  // while the widget's markup stands; its slice of the served view, which a reading
  // keeps while it doesn't change (transport/layer-client.js, `completeState`, and
  // `share` in `publish` for a whole one); the gestures this tab draws on it; and the
  // Undo the view offers on it. Each write's own change check
  // decides which widgets fold again, so a publication about one widget folds that
  // widget alone, and every other keeps the very state it had. They are written rather
  // than read by key from the root's parts, so the fold stands one level below what a
  // publication writes: a batch's drain reaches each widget's atoms ahead of the root's
  // derived part, which reads their folds and so is derived once (`effective`), and a
  // reader inside a batch still open after the publication, as a gesture's own word on
  // its question is read (host/widget-state.js), reads the fold the publication leaves,
  // since inside a batch a write marks only its atom's direct readers for rebuilding
  // (base/batched.js). A widget's atoms stay while the page
  // stands, as the document keeps every widget it captured, and one a revision drops
  // folds from nothing.
  const authoredOf = Atom.family((_id: string) =>
    Atom.make<AuthoredWidgetOf | undefined>(undefined).pipe(Atom.keepAlive),
  );
  const servedOf = Atom.family((_id: string) =>
    Atom.make<ServedProjectionSlice | null>(null).pipe(Atom.keepAlive),
  );
  const localOf = Atom.family((_id: string) =>
    Atom.make<readonly PendingProjection[]>(NO_LOCAL).pipe(
      Atom.withEquality((a, b) => Equal.equals(a, b)),
      Atom.keepAlive,
    ),
  );
  const undoOf = Atom.family((_id: string) =>
    Atom.make<readonly UndoEvent[]>(NO_UNDO).pipe(
      Atom.withEquality((a, b) => Equal.equals(a, b)),
      Atom.keepAlive,
    ),
  );
  // The widget's captured descriptor, and what the gestures this tab has sent on it
  // say of its obligation (`gestureAnswers`).
  const descriptorOf = Atom.family((_id: string) =>
    Atom.make<WidgetDescriptor | undefined>(undefined).pipe(Atom.keepAlive),
  );
  const answerOf = Atom.family((_id: string) =>
    Atom.make<boolean | undefined>(undefined).pipe(Atom.keepAlive),
  );
  // Each obligation record the shown view serves, by its id, written as the view moves.
  const servedObligationOf = Atom.family((_id: string) =>
    Atom.make<ObligationRecord | undefined>(undefined).pipe(Atom.keepAlive),
  );
  // A slice that contradicts the authored state, which only an internal fault serves,
  // fails this widget's fold alone: the failure is reported, and the widget keeps the
  // state it last folded, or its authored state, so it draws no state the user didn't
  // leave.
  const foldOf = Atom.family((id: string) =>
    Atom.make((get): WidgetFold => {
      const projection = foldProjection({
        ...admittedSlice(get(servedOf(id))),
        pendingEntries: get(localOf(id)),
      });
      const authored = get(authoredOf(id));
      try {
        return {
          projection,
          widget: authored && foldWidget(authored, entriesInForce(projection)),
        };
      } catch (error) {
        reportFailure(error);
        return Option.getOrElse(get.self<WidgetFold>(), () => ({
          projection: foldProjection(),
          widget: authored && foldWidget(authored, []),
        }));
      }
    }).pipe(Atom.keepAlive),
  );
  /* An obligation's record as this tab reads it. The admitted inventory owns
   * membership. Whether a widget's obligation is answered is the widget's own word,
   * which its gesture carries (`awaits`), so a gesture this tab has sent answers or
   * reopens the obligation as it is drawn, before its POST settles it: the deck moves
   * on, and On Me lets the item go, in the press's task. The served record takes over
   * once the log holds the gesture, and a refusal leaves the served record as it was.
   * The answer's value comes from the widget's fold, the one its controls draw, so a
   * partial answer is visible before its POST settles the obligation. A widget whose
   * state holds nothing at the verb it awaits keeps the record the server served, as
   * its gestures' word leaves it, and the failure is reported. */
  const obligationOf = Atom.family((id: string) =>
    Atom.make((get): ObligationRecord | undefined => {
      const item = get(servedObligationOf(id));
      if (!item || !hasObligationSource(item, "widget")) return item;
      const source = item.source.id;
      const verb = get(descriptorOf(source))?.declaration.awaits?.value;
      const word = get(answerOf(source));
      const served = word === undefined ? item : saidAnswered(item, word);
      const fold = verb ? get(foldOf(source)) : null;
      if (!verb || !fold?.widget) return served;
      try {
        return widgetObligation(
          item,
          fold.widget,
          fold.projection.pendingWithdrawals,
          verb,
          word,
        );
      } catch (error) {
        reportFailure(error);
        return served;
      }
    }).pipe(Atom.withEquality((a, b) => Equal.equals(a, b))),
  );
  // Write what each widget the document captures folds from, and each obligation the
  // view serves, for each of those that moved since the root `prior`: the document, the
  // shown view, and the ledger. A widget the document no longer captures folds from
  // nothing, so it holds no state, and an obligation the view no longer serves has no
  // record.
  function writeSources(next: WidgetSources, prior: WidgetSources) {
    const documentMoved = next.document !== prior.document;
    const view = shownView(
      next.authoritative?.browser.views[String(next.document.revision)],
    );
    const viewMoved = documentMoved || next.authoritative !== prior.authoritative;
    const local = drawnLocally(next, view);
    if (documentMoved)
      for (const id of prior.document.authored.keys())
        if (!next.document.authored.has(id)) {
          registry.set(authoredOf(id), undefined);
          registry.set(servedOf(id), null);
          registry.set(undoOf(id), NO_UNDO);
          registry.set(localOf(id), NO_LOCAL);
        }
    if (documentMoved) {
      for (const id of prior.document.descriptors.keys())
        if (!next.document.descriptors.has(id))
          registry.set(descriptorOf(id), undefined);
      for (const [id, descriptor] of next.document.descriptors)
        registry.set(descriptorOf(id), descriptor);
    }
    if (viewMoved) {
      const served = view?.obligations ?? [];
      const held = new Set(served.map(({ id }) => id));
      for (const { id } of viewOf(prior)?.obligations ?? [])
        if (!held.has(id)) registry.set(servedObligationOf(id), undefined);
      for (const item of served) registry.set(servedObligationOf(item.id), item);
    }
    const [said, saidBefore] = [next, prior].map(({ unresolved }) =>
      gestureAnswers(unresolved.filter((entry) => DRAWN_LOCALLY.has(entry.state))),
    );
    for (const id of saidBefore!.keys())
      if (!said!.has(id)) registry.set(answerOf(id), undefined);
    for (const [id, word] of said!) registry.set(answerOf(id), word);
    for (const [id, authored] of next.document.authored) {
      if (documentMoved) registry.set(authoredOf(id), authored);
      if (viewMoved) {
        registry.set(servedOf(id), sliceIn(view, id));
        const offered = own(view?.undo.widgets, id) ?? [];
        registry.set(
          undoOf(id),
          offered.map((event) => view!.undo.candidates[event]!.event as UndoEvent),
        );
      }
      registry.set(localOf(id), local.get(id) ?? NO_LOCAL);
    }
  }
  // The gestures this tab draws on each widget, from the root `next` showing `view`. A
  // revision may reuse a widget/verb with a different operation. Keep its pending
  // delivery, but stop drawing it against that new declaration. This tab wrote a
  // pending action's definition itself, so it draws while the shown declaration still
  // defines the same one; the server validates the durable payload. An undo draws while
  // its target draws: in the server's reading of this document, under the id the log
  // gave it, or as a pending action by the rule above, and withdraws it under the id it
  // draws under, so a target the log has answered but no reading holds yet goes by its
  // pending id.
  function drawnLocally(next: WidgetSources, view: PageView | null) {
    const { document, unresolved } = next;
    const events = next.authoritative?.events ?? [];
    const drawsAction = (e: ProjectionEntry["e"]) => {
      const descriptor = document.descriptors.get(e.widget);
      const state = descriptor && stampedState(document.registry, descriptor.tag, e);
      return Boolean(state && sameStateDefinition(e.meaning.state, state.definition));
    };
    const classified = (widget: string, id: string) =>
      Boolean(sliceIn(view, widget)?.entries.some(({ event }) => event.id === id));
    // What one entry of the ledger draws, if anything.
    const draws = (entry: LedgerEntry): PendingProjection[] => {
      const projection = entry.projection;
      if (!projection || !DRAWN_LOCALLY.has(entry.state)) return [];
      if (projection.kind !== "undo")
        return drawsAction(projection.e) ? [projection] : [];
      const { target } = projection;
      const logged = admittedId(entry.undoTarget, unresolved, events);
      const targetId =
        logged !== null && classified(target.e.widget, logged) ? logged : null;
      const pending = !Number.isInteger(target.e.seq);
      return classified(target.e.widget, targetId ?? target.e.id) ||
        (pending && drawsAction(target.e))
        ? [pendingUndo(projection, targetId)]
        : [];
    };
    return Map.groupBy(unresolved.flatMap(draws), (projection) =>
      projection.kind === "undo" ? projection.target.e.widget : projection.e.widget,
    );
  }
  const initial = {
    document: {
      revision: null,
      registry: { $states: {} },
      authored: new Map(),
      descriptors: new Map(),
    } as SemanticDocument,
    authoritative: null as AuthoritativeState | null,
    unresolved: [] as LedgerEntry[],
    // The entries that left the ledger once a reading logged them. Each stays until the
    // first reading adopted after a document pass drew its receipt (`drawn`), so its
    // thread stays gestured through that pass, a failed one and its retry included, as
    // it was while the ledger held it.
    settled: [] as LedgerEntry[],
    // Content versions this tab has marked read and the log has not yet answered for.
    // Marking read is bookkeeping, not a gesture, so it has no place in the ordered
    // `unresolved` ledger; each leaves once the answer carrying it is applied.
    markingRead: [] as ContentVersion[],
    phase: "waiting",
    // How the server answered the page's latest read: not yet (`waiting`), with a
    // reading the page adopted (`reached`), with nothing (`unreachable`, or `refused`
    // where it refused this tab's key), with an error of its own (`faulted`, whose
    // words `fault` keeps), or with one the page could not apply (`broken`). It is
    // what the page's status says about the server, and no semantic epoch.
    reach: { reach: "waiting" } as Reach,
    hostAvailable: true,
    data: {
      version: null as string | null,
      sources: {} as Record<string, SourceReading>,
    },
  };
  const publisher = createApplicationPublisher(initial, { registry });
  const viewPart = publisher.select(viewOf);
  const eventsPart = publisher.select((root) => root.authoritative?.events ?? []);
  const readingPart = publisher.select(
    (root) => root.phase !== "waiting" && root.authoritative !== null,
  );
  // What the page's applied stamp counts (`logCoverage`), or null before the server's
  // first reading. It follows the view and the log alone, so a gesture derives none of
  // it, and a reading that adds no widget event keeps the very records it had.
  const coverage = Atom.make((get) => {
    const view = get(viewPart.atom);
    return get(readingPart.atom)
      ? logCoverage(
          view?.document.projection,
          view?.thread.projection,
          get(eventsPart.atom),
        )
      : null;
  }).pipe(
    Atom.withEquality((a, b) => Equal.equals(a, b)),
    Atom.keepAlive,
  );
  // The attempts still waiting for their POST's answer, in ledger order.
  const sendingPart = publisher.select((root) =>
    root.unresolved
      .filter((entry) => SENDING.has(entry.state))
      .map((entry) => entry.event.attempt),
  );
  // The root's parts `derive` folds, which keep their identity while none of them
  // moves, so a publication that moves only the reach or the data derives nothing.
  const foldInputs = publisher.select(
    ({ document, authoritative, unresolved, settled, markingRead, phase }) => ({
      document,
      authoritative,
      unresolved,
      settled,
      markingRead,
      phase,
    }),
  );
  /* The root's derived part: obligations, workflows, threads and queues. It
   * is an atom derived from the root and the widgets' folds, so it is derived once the
   * batch that moves them drains, never inside it, and a reader hears it with the root
   * it is derived from. It is shared against its last value, so a part whose contents
   * did not move keeps its identity, which every selection of it compares, and a record
   * it holds in several places is one object in all of them (base/snapshot.js,
   * `share`). */
  type Effective = Immutable<ReturnType<typeof derive>>;
  const effectiveAtom = Atom.make((get) =>
    immutable(share(Option.getOrUndefined(get.self<Effective>()), derive(get))),
  ).pipe(Atom.keepAlive);
  const effective = Object.freeze({
    atom: effectiveAtom,
    subscribe: (listener: (value: Effective) => unknown) =>
      registry.subscribe(effectiveAtom, listener, { immediate: true }),
  });
  // What the page's report of the user's view follows (panel/user-view.js): every
  // reading of the root but the transport's own, each by identity.
  const semantic = Atom.make((get) => {
    const { data, phase, document, hostAvailable, authoritative } = get(publisher.atom);
    return {
      effective: get(effectiveAtom),
      view: get(viewPart.atom),
      coverage: get(coverage),
      sending: get(sendingPart.atom),
      descriptors: document.descriptors,
      revision: document.revision,
      activity: authoritative?.activity ?? null,
      plan: authoritative?.browser.plan ?? null,
      data,
      phase,
      hostAvailable,
    };
  }).pipe(Atom.withEquality(sameFields));
  /* Each queue row by its id: the item the view serves, or the row of a record this
   * tab's sends publish, with this tab's record of its obligation and the workflow
   * serving it, so a gesture that moves one record draws that row alone. The root's
   * derived part names each list's rows by id, and `queues` reads them. */
  const servedRowsPart = publisher.select(
    (view) =>
      new Map(
        [
          ...(view?.queues.on_user ?? []),
          ...(view?.queues.on_agent ?? []),
          ...(view?.queues.done ?? []),
        ].map((item) => [item.id, item]),
      ),
    viewPart,
  );
  const queueIdsPart = publisher.select((derived) => derived.queues, effective);
  const servingPart = publisher.select((derived) => derived.serving, effective);
  // The records as the derived part holds them, so a row's record is the very object
  // every other place holds (`share`).
  const recordsPart = publisher.select(
    (derived) => derived.obligations.byId,
    effective,
  );
  type QueueList = "on_user" | "on_agent" | "done";
  type QueueRow = NonNullable<Atom.Type<ReturnType<typeof rowOf>>>;
  const rowOf = Atom.family((id: string) =>
    Atom.make((get) => {
      // A row no list holds any more, which a reader of the lists left behind may read
      // as the batch that drops it drains, is null.
      const item = get(servedRowsPart.atom).get(id);
      if (!item) return get(queueIdsPart.atom).local.get(id) ?? null;
      return queueRow(
        item,
        get(recordsPart.atom).get(id)!,
        get(servingPart.atom).get(id) ?? null,
      );
    }).pipe(Atom.withEquality(sameFields)),
  );
  // Each list as rows, a list whose rows did not move keeping its identity.
  type Queues = { phase: string } & Record<QueueList, readonly QueueRow[]>;
  const queues = Atom.make((get): Queues => {
    const ids = get(queueIdsPart.atom);
    const prior = Option.getOrUndefined(get.self<Queues>());
    const rows = (list: QueueList) => {
      const next = ids[list].map((id) => get(rowOf(id))!);
      const held = prior?.[list];
      return held?.length === next.length && next.every((row, at) => row === held[at])
        ? held
        : Object.freeze(next);
    };
    return Object.freeze({
      phase: ids.phase,
      on_user: rows("on_user"),
      on_agent: rows("on_agent"),
      done: rows("done"),
    });
  }).pipe(Atom.keepAlive);
  // The parts of the root a widget's reading reads besides its own atoms.
  const descriptorsPart = publisher.select((root) => root.document.descriptors);
  const statesPart = publisher.select((root) => root.document.registry.$states);
  const hostAvailablePart = publisher.select((root) => root.hostAvailable);
  const readyPart = publisher.select((root) => root.phase === "ready");
  const authoredPart = publisher.select((root) => root.document.authored);
  /* An attribute set's owner draws its members' marks from its own state, so its
   * reading follows which members it holds, and a member moved into it draws again
   * with its new owner's marks. Capture supplies authored parentage; the position folds
   * in force move units between containers. The members follow the document and those
   * folds alone, so a gesture that moves no unit reads none of this. */
  const ownedMembers = Atom.make((get) => {
    const descriptors = get(descriptorsPart.atom);
    const parents = new Map(
      [...descriptors].map(([id, descriptor]) => [id, descriptor.parent?.id]),
    );
    const owners: Map<string, Set<string>> = new Map();
    for (const [id, { specs }] of get(authoredPart.atom))
      for (const [verb, { record }] of specs)
        if (record?.kind === "attribute")
          owners.set(record.attr, (owners.get(record.attr) ?? new Set()).add(id));
        else if (record?.kind === "position") {
          const state = get(foldOf(id)).widget?.state[verb];
          if (state && "ranks" in state)
            for (const [container, units] of Object.entries(state.value))
              for (const unit of units) parents.set(unit, container);
        }
    // Each attribute's owners' members, by attribute and then owner.
    const members: Map<string, Map<string, string[]>> = new Map();
    for (const [attr, named] of owners) {
      const held: Map<string, string[]> = new Map();
      members.set(attr, held);
      for (const id of descriptors.keys()) {
        const seen = new Set([id]);
        for (let parent = parents.get(id); parent; parent = parents.get(parent)) {
          if (seen.has(parent)) break;
          seen.add(parent);
          if (!named.has(parent)) continue;
          const ids = held.get(parent);
          if (ids) ids.push(id);
          else held.set(parent, [id]);
          break;
        }
      }
    }
    return { owners, members };
  });
  // The members each attribute the widget owns names, those its own creations add,
  // which no document captures yet, among them.
  const membershipsOf = Atom.family((id: string) =>
    Atom.make((get): Readonly<Record<string, readonly string[]>> => {
      const { owners, members } = get(ownedMembers);
      const descriptors = get(descriptorsPart.atom);
      const created = [...get(foldOf(id)).projection.desired.values()].flatMap(
        ({ spec, unit }) => (spec.creates && !descriptors.has(unit) ? [unit] : []),
      );
      return Object.fromEntries(
        [...owners].flatMap(([attr, named]) =>
          named.has(id)
            ? [[attr, [...(members.get(attr)?.get(id) ?? []), ...created].sort()]]
            : [],
        ),
      );
    }).pipe(Atom.withEquality((a, b) => Equal.equals(a, b))),
  );
  // A captured widget's reading, read through `get`: its fold, Undo and members, and
  // the few page-wide facts every reading reads.
  const readingWith = (get: AtomRead, descriptor: WidgetDescriptor) =>
    widgetReading(
      {
        registered: get(descriptorOf(descriptor.id)),
        states: get(statesPart.atom)[descriptor.tag],
        fold: get(foldOf(descriptor.id)),
        undo: get(undoOf(descriptor.id)),
        memberships: get(membershipsOf(descriptor.id)),
        hostAvailable: get(hostAvailablePart.atom),
        ready: get(readyPart.atom),
      },
      descriptor,
    );
  // That reading kept as an atom, as a widget's element draws it, which hears a gesture
  // on that widget alone.
  const readingOf = Atom.family((descriptor: WidgetDescriptor) =>
    Atom.make((get) => readingWith(get, descriptor)).pipe(
      Atom.withEquality((a, b) => Equal.equals(a, b)),
    ),
  );
  let dataTaken = -Infinity;
  let order = 0;
  // The attempts of `settled` and of the ledger whose receipts a document pass has drawn
  // (`present`). A settled entry among them leaves `settled` with the next adoption,
  // since a publication of its own would repaint the threads to show nothing new.
  const drawn: Set<string> = new Set();
  let activePresentation: SemanticPresentationPublication | null = null;

  if (presentation) presentation.seal(presentation.begin());

  // The root's derived part, read through `get`: what the root's fold inputs, the shown
  // view and the folds of the widgets its obligations and threads hold derive.
  function derive(get: AtomRead) {
    const {
      document,
      authoritative: state,
      unresolved,
      settled,
      markingRead,
      phase,
    } = get(foldInputs.atom);
    const local = unresolved.filter((entry) => DRAWN_LOCALLY.has(entry.state));
    const refused = unresolved.filter((entry) => entry.state === "refused");
    const view = get(viewPart.atom);
    // A local comment belongs to the shown document even before saved history arrives.
    // Fold it through the same ledger and receipt path in every phase; collection.phase
    // still says whether this is a complete reading. The obligations need the log to say which
    // of them the page still holds, so their inventory waits for that reading.
    const ready = phase === "ready";
    // The ledger's thread gestures, in the order the user made them.
    const gestures = local.flatMap(({ event, thread, namedParent }): ThreadGesture[] =>
      thread
        ? [thread]
        : event.kind === "resolve" || event.kind === "unresolve"
          ? [{ ...event, ...(namedParent ? { localParent: namedParent } : {}) }]
          : event.kind === "undo"
            ? [event]
            : [],
    );
    const folded = foldThreads(view?.thread.threads ?? [], gestures);
    const foldedWidget = (id: string) => get(foldOf(id));
    // The records of the obligations the view serves, as this tab reads them, once the
    // log says which of them the page still holds.
    const servedRecords = ready
      ? (view?.obligations ?? []).map(({ id }) => get(obligationOf(id))!)
      : [];
    // The thread a gesture stands in. A message stands in the thread that draws it,
    // under its pending id or, once the log has it, its attempt. Until one does, a
    // comment opens the thread its own id names, and a reply joins the thread holding
    // its parent, or, where no thread holds it, the thread its parent names: a comment
    // of this tab's that the log refused, whose pending id named its thread. A rewrite
    // stands in its message's thread, a settlement in the thread it settles, and an
    // action in the thread whose markup froze its widget; a page widget's action stands
    // in none.
    const named = threadNames(folded);
    const threadOfEntry = ({ event, thread: drawn, namedParent }: LedgerEntry) => {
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
        case "unresolve":
          return (
            named.get(event.parent)?.id ??
            (namedParent ? named.get(namedParent)?.id : null) ??
            null
          );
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
    const threadsOfEntry = (entry: LedgerEntry): readonly string[] => {
      const filed = entry.admitted ? logged[entry.admitted.id] : undefined;
      if (filed) return filed;
      const { event } = entry;
      if (event.kind === "undo") {
        const target = unresolved.find(
          (each) => each.localId === event.undoes || each.admitted?.id === event.undoes,
        );
        return target ? threadsOfEntry(target) : (logged[event.undoes] ?? []);
      }
      const thread = threadOfEntry(entry);
      return thread ? [thread] : [];
    };
    // A refused send or move is the user's to retry from the thread it stood in.
    const recovery: Map<string, string> = new Map();
    for (const entry of refused) {
      if (!isTurnEvent(entry.event) && entry.event.kind !== "action") continue;
      const thread = threadOfEntry(entry);
      if (thread) recovery.set(thread, `rejected:${entry.event.attempt}`);
    }
    // A send this tab has not delivered, in the served workflow's shape, naming the
    // record it serves once `localUpdates` publishes it. A widget move owes no answer
    // until the server has read it, so only a refused one publishes a record: the
    // resend it leaves.
    const localWorkflow = (entry: LedgerEntry, rejected: boolean): Workflow | null => {
      const turn = isTurnEvent(entry.event) ? entry.thread : null;
      const thread = threadOfEntry(entry);
      const subject =
        turn && thread !== null
          ? { kind: "thread", id: thread }
          : entry.event.kind === "action"
            ? { kind: "widget", id: entry.event.widget }
            : null;
      if (!subject) return null;
      const common: Omit<Workflow, "subject" | "revision" | "detail" | "detail_seq"> & {
        detail: null;
        detail_seq: null;
      } = {
        id: `${rejected ? "rejected" : "pending"}:${entry.event.attempt}`,
        seq: entry.order,
        input: turn?.id ?? entry.localId,
        message: turn ? turnMessage(turn) : null,
        thread,
        local: true,
        // The server's tuple, where the local fold keys a coordinate.
        coordinate: turn
          ? ["thread", thread]
          : entry.projection
            ? coordinateOf(entry.projection.coordinate)
            : null,
        obligation: null,
        state: "waiting",
        reason: rejected ? "handed_back" : null,
        seen: false,
        ts: turn?.ts ?? null,
        detail: null,
        detail_seq: null,
        agent: null,
        session: null,
        delivery_seq: null,
        delivery_session: null,
        delivery_turn: null,
        response: null,
        started_by: [],
        launching: entry.launching,
      };
      if (entry.event.kind === "action")
        return {
          ...common,
          subject: { kind: "widget", id: entry.event.widget },
          revision: entry.event.revision,
        };
      return {
        ...common,
        subject: { kind: "thread", id: subject.id },
        revision: entry.event.revision ?? document.revision,
      };
    };
    const sends = localUpdates([
      ...(state ? state.workflows : []),
      ...local.flatMap((entry) =>
        isTurnEvent(entry.event) ? (localWorkflow(entry, false) ?? []) : [],
      ),
      // A refused message or widget move has a destination to send again.
      // Other gestures restore their own control when speculation ends.
      ...refused.flatMap((entry) => localWorkflow(entry, true) ?? []),
    ]);
    const workflows = sends.workflows;
    // Thread attention is the server's reading, and two local facts adjust it. A
    // refused send hands a thread the server left with the agent back to the user,
    // whose Retry it is. And a thread this tab opened, which the server has yet to
    // read, stands by the record its newest send in flight publishes.
    const servedIds = new Set(servedRecords.map((item) => item.id));
    const servedUsers = new Set(
      servedRecords.flatMap((item) => (item.next_actor === "user" ? [item.id] : [])),
    );
    const sendingIn = new Map(
      sends.records.flatMap((item) =>
        item.next_actor === "agent" && item.thread !== null
          ? [[item.thread, item.id]]
          : [],
      ),
    );
    const obligated = folded.map((thread): Thread => {
      const retry = recovery.get(thread.id);
      if (retry && !(thread.attention && servedUsers.has(thread.attention)))
        return { ...thread, attention: `update:${retry}` };
      const sent = sendingIn.get(thread.id);
      return sent &&
        thread.attention !== null &&
        thread.attention !== sent &&
        !servedIds.has(thread.attention)
        ? { ...thread, attention: sent }
        : thread;
    });
    // The records this tab's sends publish join the served inventory once it is read.
    const localRecords = ready ? sends.records : [];
    const items = obligationLists([...servedRecords, ...localRecords]);
    const all = items.all;
    const obligationsById = obligationIndex(all);
    const threads = readThreadRecords(
      obligated,
      document,
      { get: (id) => foldedWidget(id).widget },
      workflows,
      items.all,
      markingRead,
      ready,
    );
    const threadsNamed = threadIndex(threads);
    const selectedQueues = localQueues(
      ready ? (view?.queues ?? NO_QUEUES) : NO_QUEUES,
      workflows,
      items,
      localRecords,
      obligationsById,
      reportFailure,
    );
    const serving = servingIndex(workflows);
    const queues = {
      phase,
      ...selectedQueues,
      // The rows of the records this tab's sends publish, which no served list holds.
      local: new Map(
        localRecords.map((item) => [
          item.id,
          queueRow(localRow(item), item, serving.get(item.id) ?? null),
        ]),
      ),
    };
    // Each list that holds records stands before the readings that hold the same records
    // again, the obligations and workflows before the threads and the queues, so
    // publication shares each record once, at its list, and every other place takes that
    // object (base/snapshot.js, `share`).
    return {
      obligations: {
        phase,
        ...items,
        byId: obligationsById,
        placeNames: obligationPlaceNames(all),
        contexts: obligationContexts(all),
      },
      workflows,
      thread: {
        named: threadsNamed,
        collection: { phase, threads },
        // The threads the gestures this tab's ledger still holds concern, refused ones
        // included until the reading they restore is drawn, and those the adopted
        // reading settled (held-news.js, `gesturedOn`).
        gestured: [...new Set([...unresolved, ...settled].flatMap(threadsOfEntry))],
      },
      // On Me (on the user), On <agent> (on the agent), and done, as ids: the served
      // lists with this tab's sends placed against them (`localQueues`). Each row is
      // its own atom (`rowOf`).
      queues,
      serving,
    };
  }

  /* A publication writes the root and what each widget folds from, in one batch, and
   * reads nothing derived from them: whoever reads a write hears the publication once,
   * as the batch drains, when every atom derived from its writes, however far, reads as
   * it leaves them (base/batched.js). The root's derived part is such an atom
   * (`effective`), and so is every reading of a widget. */
  function publish(changes: Partial<typeof initial>) {
    const prior = publisher.peek();
    const next = { ...prior, ...changes } as typeof initial;
    // The server's reading as the root holds it, so each record the new answer left
    // alone is the very object the root held.
    next.authoritative = share(prior.authoritative, next.authoritative);
    return batched(() => {
      if (
        next.document !== prior.document ||
        next.authoritative !== prior.authoritative ||
        next.unresolved !== prior.unresolved
      )
        writeSources(next, prior);
      // A publication that moves nothing opens no presentation, so its subscribers
      // hear nothing of it.
      return publisher.publish(next, () => {
        if (!presentation) return;
        activePresentation = presentation.begin();
        afterBatch(seal);
      });
    });
  }
  // A publication seals once the outermost batch around it has drained, so every atom
  // it moved reads as it leaves it, and every element it owes a pass has had it
  // (base/batched.js). The regions claim first (`claim`), each reading what it paints.
  // A subscriber may publish again in the same batch, so the seal is of the newest
  // barrier the batch opened; sealing an older one could not acknowledge its
  // replacement.
  function seal() {
    const current = activePresentation;
    if (!presentation || !current) return;
    try {
      claim();
    } finally {
      activePresentation = null;
      presentation.seal(current);
    }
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
  const entry = (attempt: string) =>
    registry.get(unresolvedPart.atom).find((item) => item.event.attempt === attempt);
  const ledgerAndLog = () =>
    [registry.get(unresolvedPart.atom), registry.get(eventsPart.atom)] as const;
  const update = (attempt: string, change: (entry: LedgerEntry) => LedgerEntry) =>
    publish({
      unresolved: publisher
        .peek()
        .unresolved.map((item) =>
          item.event.attempt === attempt ? change(item) : item,
        ),
    });
  // The ledger after `signal` reaches each attempt `admitted` names, with the log's
  // event for it (or null), the entries that left, with that event, and whether any
  // entry moved. The caller publishes it.
  const transition = (signal: Signal, admitted: Map<string, Event | null>) => {
    const left: LedgerEntry[] = [];
    let moved = false;
    const unresolved = publisher.peek().unresolved.flatMap((item) => {
      if (!admitted.has(item.event.attempt)) return [item];
      const event = admitted.get(item.event.attempt) ?? null;
      const next = advance(item, signal, event);
      if (next !== item) moved = true;
      if (!next) left.push({ ...item, admitted: item.admitted ?? event });
      return next ? [next] : [];
    });
    return { unresolved, left, moved };
  };
  // Each receipt among `events`, by the attempt it carries.
  const byAttempt = (events: readonly Event[]): Map<string, Event | null> =>
    new Map(
      events.flatMap((receipt) =>
        receipt.attempt ? [[receipt.attempt, receipt] as const] : [],
      ),
    );

  return Object.freeze({
    peek: publisher.peek,
    select: publisher.select,
    effective,
    view: viewPart,
    sending: sendingPart,
    semantic,
    queues,
    coverage,
    // Whether a publication is under way, whose end claims the regions it moved
    // (`claim`), as a subscriber hearing it before then would claim too early.
    publishing: () => activePresentation !== null,
    // A widget's slice of a served projection, folded. Version comparison receives a
    // server projection already interpreted through the requested revision's registry.
    // Keep that admitted spec on the wire; the current document contract must not
    // reinterpret historical events.
    projectSlice: (slice: ServedProjectionSlice | null) =>
      foldProjection(admittedSlice(slice)),
    foldOf,
    readingOf,
    readingWith,
    // Every captured widget's state, read once, as the replay render check and a
    // revision's comparison read the whole page.
    readFolds() {
      const folds: Map<string, FoldedWidget> = new Map();
      for (const id of publisher.peek().document.authored.keys()) {
        const { widget } = registry.get(foldOf(id));
        if (widget) folds.set(id, widget);
      }
      return folds;
    },
    entry,
    identify(revision: number | null, stamp: number | null = null, live = false) {
      return publish({
        document: { ...publisher.peek().document, revision, stamp, live },
      });
    },
    setHostAvailable(hostAvailable: boolean) {
      return publish({ hostAvailable });
    },
    markRead(items: ContentVersion[]) {
      return publish({
        markingRead: [...publisher.peek().markingRead, ...items],
      });
    },
    settleMarkRead(items: ContentVersion[]) {
      const remaining = publisher
        .peek()
        .markingRead.filter(
          (item) =>
            !items.some(
              (done) => done.message === item.message && done.version === item.version,
            ),
        );
      return publish({ markingRead: remaining });
    },
    captureDocument(document: SemanticDocument) {
      if (publisher.peek().authoritative)
        throw new Error("an admitted document changes only through adopt");
      return publish({ document });
    },
    setPhase(phase: string) {
      return publish({ phase });
    },
    setReach(reach: Reach) {
      const now = publisher.peek();
      if (now.reach.reach === reach.reach && now.reach.fault === reach.fault)
        return now;
      return publish({ reach });
    },
    // Source revisions are digests with no order, so a reading's data is ordered by
    // the moment the server took it: an answer taken before the one already accepted
    // is older, whichever order the two arrive in.
    acceptData(data: typeof initial.data, taken: number) {
      if (taken < dataTaken) return false;
      dataTaken = taken;
      if (data.version === publisher.peek().data.version) return false;
      publish({ data });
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
      // accepted one other than an action leaves with it.
      const { unresolved, left } = transition("log", byAttempt(authoritative.events));
      const settled = [
        ...prior.settled.filter((item) => !drawn.has(item.event.attempt)),
        ...left,
      ];
      for (const attempt of drawn)
        if (!unresolved.some((item) => item.event.attempt === attempt))
          drawn.delete(attempt);
      publish({
        document: document ?? prior.document,
        authoritative,
        unresolved,
        settled,
        phase: "ready",
        reach: { reach: "reached" },
      });
      return true;
    },
    enqueue(
      event: Command,
      timestamp: string,
      plainText: string = event.text ?? event.emoji ?? "",
      launching: boolean = false,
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
      const localTarget = undoTarget?.projection;
      // A logged target is one the view offers to take back, classified in its
      // widget's slice of that view, whether or not the document captures the widget,
      // as a message nobody has opened doesn't.
      const offered =
        event.kind === "undo" && !localTarget
          ? own(viewOf(before)?.undo.candidates, event.undoes)?.event
          : undefined;
      const classified =
        offered?.kind === "action"
          ? sliceIn(viewOf(before), offered.widget)?.entries.find(
              (entry) => entry.event.id === offered.id,
            )
          : undefined;
      const target =
        event.kind === "undo"
          ? ((localTarget?.kind !== "undo" ? localTarget : null) ??
            (classified && admittedEntry(classified)))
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
        event.kind === "action" && widget ? declaration?.verbs?.[event.action] : null;
      const unit =
        event.kind === "action" && spec
          ? spec.unit === "widget"
            ? event.widget
            : event.detail[spec.unit]
          : null;
      const localOrder = ++order;
      const projection: PendingProjection | null =
        event.kind === "undo" && target && target.e.kind === "action"
          ? {
              kind: "undo",
              target,
              coordinate: target.coordinate,
              localOrder,
            }
          : event.kind === "action" && widget && spec && typeof unit === "string"
            ? {
                unit,
                spec,
                coordinate: stateCoordinate(event.widget, unit, event.action),
                localOrder,
                e: {
                  ...event,
                  id: localId,
                  meaning: {
                    state:
                      before.document.registry.$states[widget.tag]?.[event.action]
                        ?.definition,
                  },
                },
                value: spec.record ? foldedValue(event, spec.record) : event.action,
              }
            : null;
      publish({
        unresolved: [
          ...before.unresolved,
          {
            event: structuredClone(event),
            localId,
            timestamp,
            order: localOrder,
            projection,
            thread,
            undoTarget: undoTarget?.event.attempt ?? null,
            state: "sending",
            admitted: null,
            launching,
          },
        ],
      });
      return entry(event.attempt);
    },
    // The gesture `attempt` carries what its widget says of its obligation once the
    // gesture is drawn (`read`: records/pending/dispatch.js), before it is sent, so the
    // publication that follows draws the obligation answered or open and the POST
    // carries the word to the log (`awaits`). An undo speaks for the widget of the
    // action it takes back, found where this tab holds it: drawn, still sending, or in
    // the log. A gesture that concerns no widget that asks carries nothing.
    answer(
      attempt: string,
      read: (widget: string, tag: string | null) => boolean | undefined,
    ) {
      const root = publisher.peek();
      const held = entry(attempt);
      if (!held) return;
      const { event } = held;
      const actedOn = (): { widget: string; origin: string | null } | null => {
        if (event.kind === "action") return { widget: event.widget, origin: null };
        if (event.kind !== "undo") return null;
        if (held.projection?.kind === "undo") {
          return { widget: held.projection.target.e.widget, origin: null };
        }
        const sending = root.unresolved.find(
          (item) => item.localId === event.undoes || item.admitted?.id === event.undoes,
        )?.event;
        if (sending?.kind === "action") return { widget: sending.widget, origin: null };
        const logged = root.authoritative?.events.find(({ id }) => id === event.undoes);
        return logged?.kind === "action"
          ? { widget: logged.widget, origin: logged.meaning.state?.origin ?? null }
          : null;
      };
      const acted = actedOn();
      if (!acted) return;
      const tag = root.document.descriptors.get(acted.widget)?.tag ?? acted.origin;
      const answered = read(acted.widget, tag);
      if (answered === undefined) return;
      update(attempt, (item) =>
        item.event.kind === "action" || item.event.kind === "undo"
          ? { ...item, event: { ...item.event, answered } }
          : item,
      );
    },
    // The POST accepted `attempt` as the log's `accepted`.
    accept(attempt: string, accepted: Event) {
      if (!entry(attempt)) return;
      const { unresolved, left } = transition("accept", new Map([[attempt, accepted]]));
      // A reading logged it first; it stays gestured unless a pass has drawn that.
      const settled = left.filter((item) => !drawn.delete(item.event.attempt));
      publish({
        unresolved,
        ...(settled.length && { settled: [...publisher.peek().settled, ...settled] }),
      });
    },
    // The POST refused `attempt`, or it can no longer be sent. What depends on it goes
    // with it: every gesture naming it by its pending id (`namesEvent`), such as an undo
    // of it, a reply to its message or a rewrite written over it, and so on down, since
    // a rewrite over that rewrite names only the one between. Returns those attempts.
    refuse(attempt: string) {
      const refused = entry(attempt);
      if (!refused) return [];
      const ledger = publisher.peek().unresolved;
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
      const { unresolved } = transition("refuse", new Map([[attempt, null]]));
      publish({
        unresolved: unresolved.filter(
          (item) => !dependents.includes(item.event.attempt),
        ),
      });
      return dependents;
    },
    // A document pass drawing these logged events has run, which moves only the actions
    // whose receipts are among them, and publishes only where one moved.
    present(events: readonly Event[]) {
      const { unresolved, settled } = publisher.peek();
      const attempts = byAttempt(events);
      for (const item of [...settled, ...unresolved])
        if (attempts.has(item.event.attempt)) drawn.add(item.event.attempt);
      const { unresolved: next, moved } = transition("present", attempts);
      if (moved) publish({ unresolved: next });
    },
    // The entries no document pass has presented yet, read through `get`.
    unpresented: (get: AtomRead) =>
      get(unresolvedPart.atom).filter((item) => UNPRESENTED.has(item.state)),
    // The entries `release` would retire now, in ledger order.
    releasable: () =>
      registry.get(unresolvedPart.atom).filter((item) => RELEASABLE.has(item.state)),
    // Retire those of `attempts` still in a releasable state.
    release(attempts: Set<string>) {
      return publish({
        unresolved: publisher
          .peek()
          .unresolved.filter(
            (item) => !(attempts.has(item.event.attempt) && RELEASABLE.has(item.state)),
          ),
      });
    },
    // Just before a send, a gesture naming one this tab sent, by its pending id, names
    // it by the id the log gave it once the log has answered, in every field that names
    // an event (`nameAdmitted`): a reply's `parent`, the revision an edit is written over
    // (`base`), as a second rewrite over a first still sending is, an undo's target. A
    // renamed `parent` is kept as `namedParent`, which still finds the thread the reply
    // was drawn in. Returns false for a gesture that cannot be sent: an undo still naming
    // a gesture the log never took, since it would take back nothing the log knows.
    nameEvents(attempt: string) {
      const item = entry(attempt);
      if (!item) return true;
      const event = nameAdmitted(item.event, (pending) =>
        admittedId(pending, ...ledgerAndLog()),
      );
      if (event !== item.event)
        update(attempt, (item) => ({
          ...item,
          ...(event.parent !== item.event.parent &&
          typeof item.event.parent === "string"
            ? { namedParent: item.event.parent }
            : {}),
          event,
        }));
      return !(event.kind === "undo" && namesPending(event));
    },
  });
}
