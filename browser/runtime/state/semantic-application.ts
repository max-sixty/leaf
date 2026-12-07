/** One semantic state for accepted readings, authored values, and ordered local attempts.
 *
 * The page's inputs are atoms: the accepted document, the server's reading, this tab's
 * gesture ledger (unresolved and settled), what it has marked read, the phase, whether a
 * host is available, data, and how the server last answered. A transition writes the
 * inputs it moves together, in one batch. Every reading is an atom derived through
 * `get` by the existing pure folds, from the inputs or from other readings, down to
 * each widget's fold and reading; the registry, not this module, tracks which readings
 * an input moves, and brings each up to date before anything reads it. DOM capture
 * transfers typed initial values; transport transfers complete admitted readings.
 * Public widget values are copied at their package boundary. Promises, rendering
 * instances, and proof of presentation stay outside this owner.
 */
import {
  hasObligationSource,
  obligationContexts,
  obligationPlaceNames,
} from "./obligations/source.js";
import { VERB_WRITERS } from "./kernel-facts.js";
import { Atom, AtomRegistry, Equal } from "/vendor/effect-ui.js";
import type { AtomRead } from "../base/state-atom.js";
import { batched } from "../base/batched.js";
import { immutable } from "../base/snapshot.js";
import {
  coordinateOf,
  entriesInForce,
  foldProjection,
  foldedValue,
  foldWidget,
  obligationValue,
  isProjectionEntry,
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
  ProjectionEntry,
  ContentVersion,
  Workflow,
  ClassifiedEntry,
  Coverage,
  SourceReading,
} from "../../types/domain.js";
import type {
  CompleteUnion,
  ServedObligation,
  ServedQueueRow,
  ServedState,
  ServedSubject,
  ServedView,
} from "../../types/contract.js";
import type { Immutable } from "../base/snapshot.js";
import type { StampedRegistry } from "./registry-contract.js";
import type { FoldedWidget } from "./projection/model.js";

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
 * the other records the user answers at its place. `localQueues` joins the current
 * obligation record before publication (`CurrentQueueItem`), which says where the item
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
const admittedEntry = (
  wire: PageView["document"]["projection"]["entries"][number],
) => ({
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

const NO_OBLIGATIONS = {
  all: [] as ObligationRecord[],
  user: [] as ObligationRecord[],
  unanswered: [] as ObligationRecord[],
};
const NO_WITHDRAWALS: ClassifiedEntry[] = [];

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

/* The admitted inventory owns membership. Whether a widget's obligation is answered is
 * the widget's own word, which its gesture carries (`awaits`), so a gesture this tab
 * has sent answers or reopens the obligation as it is drawn, before its POST settles
 * it: the deck moves on, and On Me lets the item go, in the press's task. The served
 * record takes over once the log holds the gesture, and a refusal leaves the served
 * record as it was. Widget values come from the same local-inclusive fold used by their
 * controls, so a partial answer is visible before its POST settles the obligation. */
// A widget's obligation record as this tab reads it, from the served record, its
// widget's state, the verb it awaits, that widget's withdrawals and its gestures' word.
const widgetObligation = (
  served: Extract<ObligationRecord, { source: { kind: "widget" } }>,
  widget: FoldedWidget,
  verb: string,
  withdrawals: readonly ClassifiedEntry[],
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
    withdrawals.some(({ e }) => e.action === verb || e.id === item.answer?.event?.id);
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

/** @param said what this tab's gestures say of each widget's obligation
 *   (`gestureAnswers`) */
function normalizedObligations(
  obligations: PageView["obligations"] | undefined,
  widgets: ReadonlyMap<string, FoldedWidget>,
  descriptors: SemanticDocument["descriptors"],
  pendingWithdrawals: ReturnType<typeof foldProjection>["pendingWithdrawals"],
  said: ReadonlyMap<string, boolean>,
): ObligationLists {
  const withdrawing = Map.groupBy(
    pendingWithdrawals.values(),
    (withdrawal) => withdrawal.e.widget,
  );
  const all = (obligations ?? []).map((item): ObligationRecord => {
    if (!hasObligationSource(item, "widget")) return item;
    const sourceId = item.source.id;
    const widget = widgets.get(sourceId);
    const declaration = descriptors.get(item.source.id)?.declaration.awaits;
    const verb = declaration?.value;
    const word = said.get(sourceId);
    if (!verb || !widget) return word === undefined ? item : saidAnswered(item, word);
    const withdrawals = withdrawing.get(sourceId) ?? NO_WITHDRAWALS;
    return widgetObligation(item, widget, verb, withdrawals, word);
  });
  // A widget's record keeps where the server says it stands and its next actor, which
  // only the log decides, apart from what its widget's own gestures say of its answer.
  return {
    all,
    user: all.filter((item) => item.next_actor === "user"),
    unanswered: all.filter((item) => item.state !== "done"),
  };
}

const NO_QUEUES: WireQueues = { on_user: [], on_agent: [], done: [] };

// The ids of the captured widgets that declare `awaits`, of the page's markup and of
// messages': whether a region's markup asks the user something, whatever the inventory
// says of its obligation (records/obligations/place.js, `asks`).
function askingWidgets(descriptors: SemanticDocument["descriptors"]) {
  const declaring = [...descriptors.values()].filter(
    ({ declaration }) => declaration.awaits !== undefined,
  );
  return {
    onPage: declaring
      .filter(({ document }) => document.kind === "page")
      .map(({ id }) => id),
    inMessages: declaring
      .filter(({ document }) => document.kind !== "page")
      .map(({ id }) => id),
  };
}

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

/** Attribute-set owners depend on the members their total render paints, as well
 * as on the selected ids. Capture supplies authored parentage; the complete
 * position fold supplies current parentage for declared descendants. Flat creates
 * supply additional members to their creator without becoming widget owners. */
function currentWidgetRelations(
  descriptors: SemanticDocument["descriptors"],
  widgets: ReadonlyMap<string, FoldedWidget>,
  desired: ReturnType<typeof foldProjection>["desired"],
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
    for (const { e, unit, spec } of desired.values())
      if (spec.creates && named.has(e.widget) && !descriptors.has(unit))
        members(e.widget, attr).push(unit);
    for (const owner of named) members(owner, attr).sort();
  }
  return { parents, memberships };
}

/* What is on the user (On Me), what is on the agent (On <agent>), and what is done:
 * the view's served lists (`served_state.queues`), with this tab's unresolved sends
 * placed against them. Every row names an obligation record, and only the
 * agent ends a to-do, so a send moves an item the server listed only where the record
 * is its own subject. What a send leaves anything else, such as which obligations in
 * its thread it answers, waits for the server's reading of it. This adds only the
 * records a send alone publishes (`localUpdates`): the answer it is owed, which stands
 * for every update the server listed open in its thread, and the resend a refused one
 * leaves. Nothing here selects a list again. */
// Each served item's row, with the record it carries.
const recordRow = (item: QueueItem, obligation: ObligationRecord) => ({
  ...item,
  obligation,
});
// A row with the strongest workflow serving its record, the first in the published
// order.
const servedRow = <T extends object>(item: T, workflow: Workflow | null) => ({
  ...item,
  workflow,
});

/** @param record each of `items` by its id */
function localQueues(
  served: WireQueues,
  workflows: readonly Workflow[],
  items: ObligationLists,
  local: readonly ObligationRecord[],
  record: ReadonlyMap<string, ObligationRecord>,
) {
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
  const obligationOf = (item: QueueItem) => {
    const current = record.get(item.id);
    if (!current) throw new Error(`Queue item ${item.id} names no obligation`);
    return current;
  };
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
  // A row carries this tab's record of its obligation.
  const current = (item: QueueItem): CurrentQueueItem =>
    recordRow(item, obligationOf(item));
  const reopenedFor = (owner: "user" | "agent") =>
    served.done.filter((item) => item.owner === owner && reopened(item));
  // A record this tab published, as the row the server would list it under.
  const localRow = (item: ObligationRecord): CurrentQueueItem => {
    const source = item.source as { kind: "update"; subject: ServedSubject };
    return current({
      kind: "update",
      id: item.id,
      owner: item.next_actor as "user" | "agent",
      subject: source.subject,
      thread: item.thread,
      also: [],
    });
  };
  return {
    on_user: [
      ...served.on_user.filter(standsOpen).map(current),
      ...reopenedFor("user").map(current),
      ...local.filter((item) => item.next_actor === "user").map(localRow),
    ].toSorted(
      (a, b) =>
        onUserRank(a) - onUserRank(b) ||
        inventoryAt.get(a.id)! - inventoryAt.get(b.id)!,
    ),
    on_agent: [
      ...served.on_agent
        .filter((item) => item.kind !== "todo" && standsOpen(item))
        .map(current),
      ...local.filter((item) => item.next_actor === "agent").map(localRow),
      ...served.on_agent
        .filter((item) => item.kind === "todo" && standsOpen(item))
        .map(current),
      ...reopenedFor("agent").map(current),
    ],
    // Newest first, as the server serves it: what ended in this tab has just ended.
    done: [
      ...[...served.on_user, ...served.on_agent].filter(endedHere).map(current),
      ...served.done.filter((item) => !reopened(item)).map(current),
    ],
  };
}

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

type FoldedProjection = ReturnType<typeof foldProjection>;
type MapValue<M> = M extends ReadonlyMap<unknown, infer V> ? V : never;
type WidgetEntries = {
  readonly desired: readonly MapValue<FoldedProjection["actions"]>[];
  readonly undo: readonly PageView["undo"][number]["event"][];
};
type WidgetGroup = {
  -readonly [K in keyof WidgetEntries]: WidgetEntries[K][number][];
};

// Every widget's share of the action entries, grouped once for every widget rather
// than filtered from the whole projection by each. Entries group by widget id alone:
// the selected server view already bounds page history to the captured revision and
// thread history to its thread markup, and widget ids are unique across both, so
// filtering again by the event's authored revision would discard carried decisions
// from an earlier revision.
function widgetGroups(
  projection: FoldedProjection,
  view: PageView | null,
): ReadonlyMap<string, WidgetEntries> {
  const byWidget: Map<string, WidgetGroup> = new Map();
  const group = (widget: string) => {
    let entries = byWidget.get(widget);
    if (!entries) byWidget.set(widget, (entries = { desired: [], undo: [] }));
    return entries;
  };
  for (const entry of projection.actions.values())
    group(entry.e.widget).desired.push(entry);
  for (const { event } of view?.undo ?? [])
    if (event.kind === "action" && !projection.pendingWithdrawals.has(event.id))
      group(event.widget).undo.push(event);
  return byWidget;
}

const NO_ENTRIES: WidgetEntries = { desired: [], undo: [] };
// The entries in force on a widget no action has touched.
const NO_ENTRIES_IN_FORCE: readonly ProjectionEntry[] = [];
const NO_EVENTS: readonly Event[] = [];
const NO_RECORDS: readonly ObligationRecord[] = [];

// Everything one widget's reading draws from.
type WidgetInputs = {
  registered: WidgetDescriptor | undefined;
  states: Record<string, { writer?: string }> | undefined;
  current: FoldedWidget | undefined;
  memberships: Record<string, string[]> | undefined;
  hostAvailable: boolean;
  ready: boolean;
  entries: WidgetEntries;
};

function widgetReading(inputs: WidgetInputs, descriptor: WidgetDescriptor) {
  const currentDescriptor = Equal.equals(inputs.registered, descriptor);
  // A live revision connects and prepares replacement nodes before their complete
  // document capture is adopted. An id shared with the outgoing node must not lend the
  // replacement its old semantic state during that preparation window.
  const current = currentDescriptor ? inputs.current : undefined;
  const actionSpecs = descriptor.declaration.verbs ?? {};
  const states = inputs.states ?? {};
  const desired = inputs.entries.desired;
  const durableUndo = inputs.entries.undo;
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
    memberships: currentDescriptor ? (inputs.memberships ?? {}) : {},
    actions,
  };
}

type SemanticPresentationPublication = object;

type PresentationLifecycle = {
  begin(): SemanticPresentationPublication;
  seal(publication: SemanticPresentationPublication): unknown;
};

/** The application's inputs, each an atom of its own that only a transition below
 * writes. */
type Inputs = {
  document: SemanticDocument;
  authoritative: AuthoritativeState | null;
  unresolved: LedgerEntry[];
  // The entries that left the ledger once a reading logged them. Each stays until the
  // first reading adopted after a document pass drew its receipt (`drawn`), so its
  // thread stays gestured through that pass, a failed one and its retry included, as it
  // was while the ledger held it.
  settled: LedgerEntry[];
  // Content versions this tab has marked read and the log has not yet answered for.
  // Marking read is bookkeeping, not a gesture, so it has no place in the ordered
  // `unresolved` ledger; each leaves once the answer carrying it is applied.
  markingRead: ContentVersion[];
  phase: string;
  // How the server answered the page's latest read: not yet (`waiting`), with a reading
  // the page adopted (`reached`), with nothing (`unreachable`, or `refused` where it
  // refused this tab's key), with an error of its own (`faulted`, whose words `fault`
  // keeps), or with one the page could not apply (`broken`). It is what the page's
  // status says about the server, and no reading depends on it.
  reach: Reach;
  hostAvailable: boolean;
  data: { version: string | null; sources: Record<string, SourceReading> };
};

const EMPTY_DOCUMENT: SemanticDocument = {
  revision: null,
  registry: { $states: {} },
  authored: new Map(),
  descriptors: new Map(),
};

/* The thread a gesture stands in, by the threads as this tab folds them (`named`). A
 * message stands in the thread that draws it, under its pending id or, once the log has
 * it, its attempt. Until one does, a comment opens the thread its own id names, and a
 * reply joins the thread holding its parent, or, where no thread holds it, the thread
 * its parent names: a comment of this tab's that the log refused, whose pending id
 * named its thread. A rewrite stands in its message's thread, a settlement in the
 * thread it settles, and an action in the thread whose markup froze its widget; a page
 * widget's action stands in none. */
function threadOfEntry(
  { event, thread: drawn, namedParent }: Immutable<LedgerEntry>,
  named: ReadonlyMap<string, { id: string }>,
  descriptors: SemanticDocument["descriptors"],
) {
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
      const held = descriptors.get(event.widget)?.document;
      return held?.kind === "thread" ? (held.thread ?? null) : null;
    }
    default:
      return null;
  }
}

/* A send this tab has not delivered, in the served workflow's shape, naming the record
 * it serves once `localUpdates` publishes it. A widget move owes no answer until the
 * server has read it, so only a refused one publishes a record: the resend it leaves. */
function localWorkflow(
  entry: Immutable<LedgerEntry>,
  rejected: boolean,
  thread: string | null,
  revision: number | null,
): Workflow | null {
  const turn = isTurnEvent(entry.event) ? entry.thread : null;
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
    message: turn ? turnMessage(turn as LocalMessage | LocalEdit) : null,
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
    revision: entry.event.revision ?? revision,
  };
}

const initialInputs: Inputs = {
  document: EMPTY_DOCUMENT,
  authoritative: null,
  unresolved: [],
  settled: [],
  markingRead: [],
  phase: "waiting",
  reach: { reach: "waiting" },
  hostAvailable: true,
  data: { version: null, sources: {} },
};
// An object whose property of each name reads that name's atom through `get` as it is
// read.
const reader = <T>(get: AtomRead, atoms: { [K in keyof T]: Atom.Atom<T[K]> }) =>
  Object.defineProperties(
    {},
    Object.fromEntries(
      Object.entries<Atom.Atom<unknown>>(atoms).map(([name, atom]) => [
        name,
        { enumerable: true, get: () => get(atom) },
      ]),
    ),
  ) as Immutable<T>;

export function createSemanticApplication({
  presentation,
  registry = AtomRegistry.make(),
  claim = () => undefined,
}: {
  presentation?: PresentationLifecycle;
  registry?: AtomRegistry.AtomRegistry;
  // Run as each outermost publication that moved the state ends, before it seals: the
  // regions that claim a paint by reading the state as it now stands
  // (`regionPresenter`).
  claim?: () => void;
} = {}) {
  // Each input holds a frozen value, and a write of one equal to the value it holds
  // (`Equal.equals`) leaves it as it was.
  const inputs = Object.fromEntries(
    Object.entries(initialInputs).map(([name, initial]) => [
      name,
      Atom.make(immutable(initial) as unknown).pipe(
        Atom.withEquality(Equal.equals),
        Atom.keepAlive,
      ),
    ]),
  ) as { [K in keyof Inputs]: Atom.Writable<Inputs[K]> };
  const now = <A>(atom: Atom.Atom<A>) => registry.get(atom);

  // A reading derived from the inputs through `get`: frozen, and kept as the object it
  // was while what it derives comes out equal (`Equal.equals`), so a reader that
  // compares it by identity sees it move only when its contents do. The registry keeps
  // the application's readings while it stands (`kept`), and one widget's while
  // something reads it.
  const reading = <A>(read: (get: AtomRead) => A) =>
    Atom.make((get) => immutable(read(get)) as A).pipe(Atom.withEquality(Equal.equals));
  const kept = <A>(read: (get: AtomRead) => A) => reading(read).pipe(Atom.keepAlive);

  const revision = kept((get) => get(inputs.document).revision);
  const descriptors = kept((get) => get(inputs.document).descriptors);
  const authored = kept((get) => get(inputs.document).authored);
  const documentRegistry = kept((get) => get(inputs.document).registry);
  const ready = kept((get) => get(inputs.phase) === "ready");
  const events = kept((get) => get(inputs.authoritative)?.events ?? NO_EVENTS);
  // The shown revision's server view. Its basis is transport identity, which the
  // adoption boundary has already matched to the log reading, so the view leaves it
  // out: a read that only moved the log's sequence moves no view.
  const view = kept((get) =>
    shownView(get(inputs.authoritative)?.browser.views[String(get(revision))]),
  );
  const local = kept((get) =>
    get(inputs.unresolved).filter((entry) => DRAWN_LOCALLY.has(entry.state)),
  );
  const refused = kept((get) =>
    get(inputs.unresolved).filter((entry) => entry.state === "refused"),
  );
  const coverage = kept((get) => {
    const shown = get(view);
    return logCoverage(
      shown?.document.projection,
      shown?.thread.projection,
      get(events),
    );
  });
  const projection = kept((get) => {
    const shown = get(view);
    const unresolved = get(inputs.unresolved);
    const admitted = normalizedProjection([
      shown?.document.projection,
      shown?.thread.projection,
    ]);
    const classifiedIds = new Set(admitted.entries.map(({ e }) => e.id));
    // A revision may reuse a widget/verb with a different operation. Keep its pending
    // delivery, but stop drawing it against that new declaration. This tab wrote a
    // pending action's definition itself, so it draws while the shown declaration still
    // defines the same one; the server validates the durable payload. An undo draws
    // while its target draws: in the server's reading of this document, under the id
    // the log gave it, or as a pending action by the rule above, and withdraws it under
    // the id it draws under, so a target the log has answered but no reading holds yet
    // goes by its pending id.
    const drawsAction = (e: ProjectionEntry["e"]) => {
      const descriptor = get(descriptors).get(e.widget);
      const state =
        descriptor && stampedState(get(documentRegistry), descriptor.tag, e);
      return Boolean(state && sameStateDefinition(e.meaning.state, state.definition));
    };
    const pendingEntries = get(local).flatMap((entry): PendingProjection[] => {
      const projection = entry.projection;
      if (!projection) return [];
      if (projection.kind !== "undo")
        return drawsAction(projection.e) ? [projection] : [];
      const { target } = projection;
      const logged = admittedId(entry.undoTarget, unresolved, get(events));
      const targetId = logged !== null && classifiedIds.has(logged) ? logged : null;
      const pending = !Number.isInteger(target.e.seq);
      const draws =
        classifiedIds.has(targetId ?? target.e.id) ||
        (pending && drawsAction(target.e));
      return draws ? [pendingUndo(projection, targetId)] : [];
    });
    return foldProjection({ ...admitted, coverage: get(coverage), pendingEntries });
  });

  // Each widget's folded state is a reading of its own, from the widget's authored state
  // and the entries in force on it, so a transition about one widget folds that widget
  // alone, and every other keeps the very state it had. A widget the document no longer
  // captures is read no more, and the registry releases its readings.
  const inForce = kept((get) => entriesInForce(get(projection)));
  const authoredOf = Atom.family((id: string) =>
    Atom.make((get) => get(authored).get(id)),
  );
  const entriesOf = Atom.family((id: string) =>
    reading((get) => get(inForce).get(id) ?? NO_ENTRIES_IN_FORCE),
  );
  const foldOf = Atom.family((id: string) =>
    reading((get) => {
      const widget = get(authoredOf(id));
      return widget && foldWidget(widget, get(entriesOf(id)));
    }),
  );
  const widgets = kept(
    (get) =>
      new Map([...get(authored).keys()].map((id) => [id, get(foldOf(id))!] as const)),
  );
  const memberships = kept(
    (get) =>
      currentWidgetRelations(get(descriptors), get(widgets), get(projection).desired)
        .memberships,
  );
  const groups = kept((get) => widgetGroups(get(projection), get(view)));

  // The ledger's thread gestures, in the order the user made them, folded into the
  // served threads; and the thread each name names among them.
  const folded = kept((get) =>
    foldThreads(
      get(view)?.thread.threads ?? [],
      get(local).flatMap(({ event, thread, namedParent }): ThreadGesture[] =>
        thread
          ? [thread]
          : event.kind === "resolve" || event.kind === "unresolve"
            ? [{ ...event, ...(namedParent ? { localParent: namedParent } : {}) }]
            : event.kind === "undo"
              ? [event]
              : [],
      ),
    ),
  );
  const named = kept((get) => threadNames(get(folded)));
  const threadOf = (get: AtomRead) => (entry: Immutable<LedgerEntry>) =>
    threadOfEntry(entry, get(named), get(descriptors));

  // A local comment belongs to the shown document even before saved history arrives,
  // folded through the same ledger and receipt path in every phase. The obligations
  // need the log to say which of them the page still holds, so their inventory waits
  // for a ready reading.
  const servedItems = kept((get) =>
    get(ready)
      ? normalizedObligations(
          get(view)?.obligations,
          get(widgets),
          get(descriptors),
          get(projection).pendingWithdrawals,
          gestureAnswers(get(local)),
        )
      : NO_OBLIGATIONS,
  );
  const sends = kept((get) => {
    const thread = threadOf(get);
    const workflow = (entry: Immutable<LedgerEntry>, rejected: boolean) =>
      localWorkflow(entry, rejected, thread(entry), get(revision));
    return localUpdates([
      ...(get(inputs.authoritative)?.workflows ?? []),
      ...get(local).flatMap((entry) =>
        isTurnEvent(entry.event) ? (workflow(entry, false) ?? []) : [],
      ),
      // A refused message or widget move has a destination to send again. Other
      // gestures restore their own control when speculation ends.
      ...get(refused).flatMap((entry) => workflow(entry, true) ?? []),
    ]);
  });
  const workflows = kept((get) => get(sends).workflows);
  // The records this tab's sends publish join the served inventory once it is read.
  const localRecords = kept((get) => (get(ready) ? get(sends).records : NO_RECORDS));
  const items = kept((get): ObligationLists => {
    const served = get(servedItems);
    const records = get(localRecords);
    return {
      all: [...served.all, ...records],
      user: [...served.user, ...records.filter((item) => item.next_actor === "user")],
      unanswered: [...served.unanswered, ...records],
    };
  });
  const obligations = kept((get) => {
    const lists = get(items);
    return {
      phase: get(inputs.phase),
      ...lists,
      byId: new Map(lists.all.map((item) => [item.id, item])),
      placeNames: obligationPlaceNames(lists.all),
      contexts: obligationContexts(lists.all),
    };
  });

  const threads = kept((get) => {
    const thread = threadOf(get);
    // Thread attention is the server's reading, and two local facts adjust it. A
    // refused send hands a thread the server left with the agent back to the user,
    // whose Retry it is. And a thread this tab opened, which the server has yet to
    // read, stands by the record its newest send in flight publishes.
    const recovery: Map<string, string> = new Map();
    for (const entry of get(refused)) {
      if (!isTurnEvent(entry.event) && entry.event.kind !== "action") continue;
      const id = thread(entry);
      if (id) recovery.set(id, `rejected:${entry.event.attempt}`);
    }
    const served = get(servedItems);
    const servedIds = new Set(served.all.map((item) => item.id));
    const servedUsers = new Set(served.user.map((item) => item.id));
    const sendingIn = new Map(
      get(sends).records.flatMap((item) =>
        item.next_actor === "agent" && item.thread !== null
          ? [[item.thread, item.id]]
          : [],
      ),
    );
    const obligated = get(folded).map((each): Thread => {
      const retry = recovery.get(each.id);
      if (retry && !(each.attention && servedUsers.has(each.attention)))
        return { ...each, attention: `update:${retry}` };
      const sent = sendingIn.get(each.id);
      return sent &&
        each.attention !== null &&
        each.attention !== sent &&
        !servedIds.has(each.attention)
        ? { ...each, attention: sent }
        : each;
    });
    return readThreadRecords(
      obligated,
      get(inputs.document),
      get(widgets),
      get(workflows),
      get(items).all,
      get(inputs.markingRead),
      get(ready),
    );
  });
  // The threads the gestures this tab's ledger still holds concern, refused ones
  // included until the reading they restore is drawn, and those the adopted reading
  // settled (held-news.js, `gesturedOn`). Once a reading logs a gesture, that is the
  // log's own filing (the browser state's `thread_memberships`): every thread whose
  // history it changes, the one an answer closes and the one an earlier answer it
  // replaces or takes back had closed among them. Until then it is only what the page
  // draws from the gesture itself: the thread it stands in, or, for an undo, the threads
  // of the gesture it takes back, this tab's own entry or the log's.
  const gestured = kept((get) => {
    const unresolved = get(inputs.unresolved);
    const logged = get(inputs.authoritative)?.browser.thread_memberships ?? {};
    const thread = threadOf(get);
    const threadsOfEntry = (entry: Immutable<LedgerEntry>): readonly string[] => {
      const filed = entry.admitted ? logged[entry.admitted.id] : undefined;
      if (filed) return filed;
      const { event } = entry;
      if (event.kind === "undo") {
        const target = unresolved.find(
          (each) => each.localId === event.undoes || each.admitted?.id === event.undoes,
        );
        return target ? threadsOfEntry(target) : (logged[event.undoes] ?? []);
      }
      const id = thread(entry);
      return id ? [id] : [];
    };
    return [
      ...new Set([...unresolved, ...get(inputs.settled)].flatMap(threadsOfEntry)),
    ];
  });
  const thread = kept((get) => {
    const list = get(threads);
    return {
      // The thread each name names (`threadNames`), so a reader asking for one does no
      // walk of its own.
      named: threadNames(list),
      collection: { phase: get(inputs.phase), threads: list },
      gestured: get(gestured),
    };
  });
  // On Me (on the user), On <agent> (on the agent), and done: the served lists with
  // this tab's sends placed against them (`localQueues`).
  const queues = kept((get) => {
    const flows = get(workflows);
    const selected = localQueues(
      get(ready) ? (get(view)?.queues ?? NO_QUEUES) : NO_QUEUES,
      flows,
      get(items),
      get(localRecords),
      get(obligations).byId,
    );
    const serving = servingIndex(flows);
    const contextual = <T extends { id: string; kind: QueueItem["kind"] }>(
      rows: readonly T[],
    ) =>
      rows.map(
        (row) =>
          servedRow(row, serving.get(row.id) ?? null) as T & {
            workflow: Workflow | null;
          },
      );
    return {
      phase: get(inputs.phase),
      on_user: contextual(selected.on_user),
      on_agent: contextual(selected.on_agent),
      done: contextual(selected.done),
    };
  });
  const asking = kept((get) => askingWidgets(get(descriptors)));
  // The agent's plan in force, as the server read it (`plans.plan_reading`).
  const plan = kept((get) =>
    get(ready) ? (get(inputs.authoritative)?.browser.plan ?? null) : null,
  );
  // The attempts still waiting for their POST's answer, in ledger order.
  const sending = kept((get) =>
    get(inputs.unresolved)
      .filter((entry) => SENDING.has(entry.state))
      .map((entry) => entry.event.attempt),
  );
  const activity = kept((get) => get(inputs.authoritative)?.activity ?? null);

  // The readings `effective` names, which a transition folds before it stands
  // (`publish`).
  const readings = {
    hostAvailable: inputs.hostAvailable,
    projection,
    widgets,
    obligations,
    workflows,
    asking,
    thread,
    plan,
    queues,
    view,
    coverage,
    memberships,
    sending,
    activity,
  };
  type Readings = { [K in keyof typeof readings]: Atom.Type<(typeof readings)[K]> };

  // A widget's reading, by its captured descriptor: two successive elements can share
  // an id and differ in meaning, so the descriptor, compared by its contents, names the
  // reading. The registry keeps one while something reads it.
  const widgetReadingOf = Atom.family((descriptor: WidgetDescriptor) =>
    reading((get) =>
      widgetReading(
        {
          registered: get(descriptors).get(descriptor.id),
          states: get(documentRegistry).$states[descriptor.tag],
          current: get(foldOf(descriptor.id)),
          memberships: get(memberships).get(descriptor.id),
          hostAvailable: get(inputs.hostAvailable),
          ready: get(ready),
          entries: get(groups).get(descriptor.id) ?? NO_ENTRIES,
        },
        descriptor,
      ),
    ),
  );

  // The application's state as one object a reader names parts of, read through `get`:
  // each input, and each part of the reading under `effective`. Each part named reads
  // its own atom, so a derivation through `get` follows only the parts it names.
  const stateWith = (get: AtomRead) =>
    Object.assign(reader<Inputs>(get, inputs), {
      effective: reader<Readings>(get, readings),
    });

  let dataTaken = -Infinity;
  let order = 0;
  // The attempts of `settled` and of the ledger whose receipts a document pass has drawn
  // (`present`). A settled entry among them leaves `settled` with the next adoption,
  // since a transition of its own would repaint the threads to show nothing new.
  const drawn: Set<string> = new Set();
  let publicationDepth = 0;
  let activePresentation: SemanticPresentationPublication | null = null;

  if (presentation) presentation.seal(presentation.begin());

  // Write the inputs `changes` names, together. A transition that moves no input opens
  // no presentation, so nothing hears of it. One whose readings fail to fold, as on a
  // served queue row naming no obligation, puts back the inputs it wrote and throws, so
  // the page keeps the readings it had.
  function publish(changes: Partial<Inputs>) {
    const moved = Object.entries(changes).flatMap(([name, value]) => {
      const atom = inputs[name as keyof Inputs] as Atom.Writable<unknown>;
      const prior = now(atom);
      return atom.equals(prior, value) ? [] : [[atom, value, prior] as const];
    });
    if (!moved.length) return;
    publicationDepth += 1;
    try {
      batched(() => {
        if (presentation) activePresentation = presentation.begin();
        for (const [atom, value] of moved) registry.set(atom, immutable(value));
        try {
          for (const atom of Object.values(readings)) now(atom as Atom.Atom<unknown>);
        } catch (error) {
          for (const [atom, , prior] of moved) registry.set(atom, prior);
          throw error;
        }
      });
    } finally {
      publicationDepth -= 1;
      // A subscriber may publish again in the same stack, so only the outermost return
      // seals the newest barrier opened by that stack; sealing the older publication
      // cannot acknowledge its replacement. Subscribers hear a publication before
      // `publish` returns only where no other Atom batch holds it. Inside one, as in an
      // atom's listener, they hear it as that batch drains, after the seal, so a region
      // that must claim before the seal reads the state here (`claim`).
      if (presentation && publicationDepth === 0 && activePresentation) {
        const current = activePresentation;
        activePresentation = null;
        try {
          claim();
        } finally {
          presentation.seal(current);
        }
      }
    }
  }

  // An answer taken, read through, or activated before the one already adopted.
  const overtaken = (state: AuthoritativeState) => {
    const prior = now(inputs.authoritative);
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
    if (overtaken(state)) return false;
    const revision =
      typeof candidate === "number"
        ? candidate
        : (candidate?.revision ?? now(inputs.document).revision);
    const view = state.browser.views[String(revision)];
    return Boolean(
      view &&
      view.basis.revision === revision &&
      view.basis.through_seq === state.browser.basis.through_seq,
    );
  };

  const entry = (attempt: string) =>
    now(inputs.unresolved).find((item) => item.event.attempt === attempt);
  const update = (attempt: string, change: (entry: LedgerEntry) => LedgerEntry) =>
    publish({
      unresolved: now(inputs.unresolved).map((item) =>
        item.event.attempt === attempt ? change(item) : item,
      ),
    });
  // The ledger after `signal` reaches each attempt `admitted` names, with the log's
  // event for it (or null), the entries that left, with that event, and whether any
  // entry moved. The caller publishes it.
  const transition = (signal: Signal, admitted: Map<string, Event | null>) => {
    const left: LedgerEntry[] = [];
    let moved = false;
    const unresolved = now(inputs.unresolved).flatMap((item) => {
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
    // The state read once.
    peek: () => stateWith(now),
    /** A part of the state, derived through `get` from the parts `derive` names, and
     * kept as the object it was while it comes out equal (`Equal.equals`). A reader
     * follows its `.atom` through `get`, or reads it once, in the application's
     * registry. */
    select<T>(derive: (state: ReturnType<typeof stateWith>) => T) {
      const atom = Atom.make((get) => immutable(derive(stateWith(get)))).pipe(
        Atom.withEquality(Equal.equals),
      );
      return Object.freeze({
        atom,
        subscribe: (listener: (value: Atom.Type<typeof atom>) => unknown) =>
          registry.subscribe(atom, listener, { immediate: true }),
      });
    },
    // Whether a publication is under way, whose end claims the regions it moved
    // (`claim`), as a subscriber hearing it before then would claim too early.
    publishing: () => publicationDepth > 0,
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
    selectWidgets: () => now(widgets),
    // A widget's reading, derived from the parts it draws from.
    widgetReading: widgetReadingOf,
    entry,
    identify(revision: number | null, stamp: number | null = null, live = false) {
      publish({ document: { ...now(inputs.document), revision, stamp, live } });
    },
    setHostAvailable(hostAvailable: boolean) {
      publish({ hostAvailable });
    },
    markRead(items: ContentVersion[]) {
      publish({ markingRead: [...now(inputs.markingRead), ...items] });
    },
    settleMarkRead(items: ContentVersion[]) {
      publish({
        markingRead: now(inputs.markingRead).filter(
          (item) =>
            !items.some(
              (done) => done.message === item.message && done.version === item.version,
            ),
        ),
      });
    },
    captureDocument(document: SemanticDocument) {
      if (now(inputs.authoritative))
        throw new Error("an admitted document changes only through adopt");
      publish({ document });
    },
    setPhase(phase: string) {
      publish({ phase });
    },
    setReach(reach: Reach) {
      publish({ reach });
    },
    // Source revisions are digests with no order, so a reading's data is ordered by
    // the moment the server took it: an answer taken before the one already accepted
    // is older, whichever order the two arrive in.
    acceptData(data: Inputs["data"], taken: number) {
      if (taken < dataTaken) return false;
      dataTaken = taken;
      if (data.version === now(inputs.data).version) return false;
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
    // The two are one transition: written apart, every widget renders once against a
    // state holding no view of the revision the document now shows — an empty
    // projection, indistinguishable for many widgets from their authored condition,
    // so the second write changes nothing and never reaches them.
    adopt(state: AuthoritativeState, document: SemanticDocument | null = null) {
      if (!adoptable(state, document)) return false;
      // The reading and what it logs are one transition: the entries whose receipts it
      // holds stop drawing from the gesture as the log starts drawing them, and an
      // accepted one other than an action leaves with it.
      const { unresolved, left } = transition("log", byAttempt(state.events));
      const settled = [
        ...now(inputs.settled).filter((item) => !drawn.has(item.event.attempt)),
        ...left,
      ];
      for (const attempt of drawn)
        if (!unresolved.some((item) => item.event.attempt === attempt))
          drawn.delete(attempt);
      publish({
        document: document ?? now(inputs.document),
        authoritative: state,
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
      const ledger = now(inputs.unresolved);
      const document = now(inputs.document);
      const localId = PENDING + event.attempt;
      const thread = isThreadEvent(event)
        ? { ...threadForAttempt(event, timestamp), plainText }
        : event.kind === "edit"
          ? { ...editForAttempt(event, timestamp), plainText }
          : null;
      const undoTarget =
        event.kind === "undo"
          ? ledger.find((item) => item.localId === event.undoes)
          : null;
      const localTarget = undoTarget?.projection;
      const target =
        event.kind === "undo"
          ? ((localTarget?.kind !== "undo" ? localTarget : null) ??
            now(projection).classified.get(event.undoes))
          : null;
      const widget =
        event.kind === "action" ? document.authored.get(event.widget) : null;
      // The widget's own captured declaration, as its reading (`widgetReading`) and the
      // projection's meaning check read it.
      const declaration =
        event.kind === "action"
          ? document.descriptors.get(event.widget)?.declaration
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
      const projected: PendingProjection | null =
        event.kind === "undo" &&
        target &&
        isProjectionEntry(target) &&
        target.e.kind === "action"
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
                      document.registry.$states[widget.tag]?.[event.action]?.definition,
                  },
                },
                value: spec.record ? foldedValue(event, spec.record) : event.action,
              }
            : null;
      publish({
        unresolved: [
          ...ledger,
          {
            event: structuredClone(event),
            localId,
            timestamp,
            order: localOrder,
            projection: projected,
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
    // transition that follows draws the obligation answered or open and the POST
    // carries the word to the log (`awaits`). An undo speaks for the widget of the
    // action it takes back, found where this tab holds it: drawn, still sending, or in
    // the log. A gesture that concerns no widget that asks carries nothing.
    answer(
      attempt: string,
      read: (widget: string, tag: string | null) => boolean | undefined,
    ) {
      const held = entry(attempt);
      if (!held) return;
      const { event } = held;
      const actedOn = (): { widget: string; origin: string | null } | null => {
        if (event.kind === "action") return { widget: event.widget, origin: null };
        if (event.kind !== "undo") return null;
        if (held.projection?.kind === "undo") {
          return { widget: held.projection.target.e.widget, origin: null };
        }
        const sending = now(inputs.unresolved).find(
          (item) => item.localId === event.undoes || item.admitted?.id === event.undoes,
        )?.event;
        if (sending?.kind === "action") return { widget: sending.widget, origin: null };
        const logged = now(inputs.authoritative)?.events.find(
          ({ id }) => id === event.undoes,
        );
        return logged?.kind === "action"
          ? { widget: logged.widget, origin: logged.meaning.state?.origin ?? null }
          : null;
      };
      const acted = actedOn();
      if (!acted) return;
      const tag =
        now(inputs.document).descriptors.get(acted.widget)?.tag ?? acted.origin;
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
        ...(settled.length && {
          settled: [...now(inputs.settled), ...settled],
        }),
      });
    },
    // The POST refused `attempt`, or it can no longer be sent. What depends on it goes
    // with it: every gesture naming it by its pending id (`namesEvent`), such as an undo
    // of it, a reply to its message or a rewrite written over it, and so on down, since
    // a rewrite over that rewrite names only the one between. Returns those attempts.
    refuse(attempt: string) {
      const refusedEntry = entry(attempt);
      if (!refusedEntry) return [];
      const ledger = now(inputs.unresolved);
      const gone = [refusedEntry.localId];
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
    present(presented: readonly Event[]) {
      const attempts = byAttempt(presented);
      for (const item of [...now(inputs.settled), ...now(inputs.unresolved)])
        if (attempts.has(item.event.attempt)) drawn.add(item.event.attempt);
      const { unresolved: next, moved } = transition("present", attempts);
      if (moved) publish({ unresolved: next });
    },
    // The entries no document pass has presented yet, read through `get`.
    unpresented: (get: AtomRead) =>
      get(inputs.unresolved).filter((item) => UNPRESENTED.has(item.state)),
    // The entries `release` would retire now, in ledger order.
    releasable: () =>
      now(inputs.unresolved).filter((item) => RELEASABLE.has(item.state)),
    // Retire those of `attempts` still in a releasable state.
    release(attempts: Set<string>) {
      publish({
        unresolved: now(inputs.unresolved).filter(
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
        admittedId(
          pending,
          now(inputs.unresolved),
          now(inputs.authoritative)?.events ?? [],
        ),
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
