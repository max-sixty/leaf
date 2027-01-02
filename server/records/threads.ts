/**
 * Pure folds over the append-only event log: withdrawals, `InForce` action
 * liveness, thread structure, `buildThreads`, closure history, summaries,
 * progress completions, settlement, thread memberships, and delivery digests.
 *
 * Pure functions, with no I/O and no Effect. A logged message's markup never changes, so
 * its parsed fragment is kept for as long as the log's reading keeps the event.
 */
import { Equal, Predicate } from "effect";
import { getOrInsert } from "../platform/util";
import {
  type LfElementRecord,
  type SourceDocument,
  parseSourceDocument,
} from "../source/html";
import { fieldValues } from "../../browser/runtime/shared/question";
import { SUGGESTION } from "../../browser/runtime/shared/suggestion";
import { isReactionChip } from "../../browser/runtime/shared/thread-readings";
import { drawnMarkup, enclosingIds } from "../source/passages";
import { type ComposedRegistry, kindsDeclaring, scriptRun } from "../source/registry";
import {
  type EventMap,
  type EventRecord,
  type FoldedEdit,
  type FoldedMessage,
  type ServedAnchor,
  withdrawnIds,
} from "./events";
import { type AdmissionFinding, makeFinding } from "./findings";

export type Coordinate = readonly [widget: string, unit: string, verb: string];

export const coordinateKey = (coordinate: Coordinate): string =>
  `${coordinate[0]}\0${coordinate[1]}\0${coordinate[2]}`;

export const eventCoordinate = (event: EventMap["action"]): Coordinate => [
  event.widget,
  event.meaning.unit,
  event.verb,
];

export const isAnswer = (event: EventRecord): boolean =>
  event.kind === "reply" &&
  event.author === "agent" &&
  event.responds !== undefined &&
  event.failure === undefined;

export interface FoldedThread {
  readonly id: string;
  readonly root: FoldedMessage;
  title: string | null;
  anchor: ServedAnchor | null;
  /** Every anchor the thread has had, with the revision that set it (`anchorAt`). */
  readonly anchors: Array<readonly [revision: number, anchor: ServedAnchor | null]>;
  readonly msgs: Array<FoldedMessage>;
  readonly edits: Array<FoldedEdit>;
  readonly turns: Array<EventRecord>;
  closings: Array<EventRecord>;
  resolved: EventRecord | null;
  answered_by: EventRecord | null;
}

const placeThread = (
  thread: FoldedThread,
  event: EventRecord,
  anchor: ServedAnchor | null,
): void => {
  thread.anchor = anchor;
  thread.anchors.push([event.revision ?? 0, anchor]);
};

/** Where a thread stands on `revision`: the last place no later revision set. */
export const anchorAt = (thread: FoldedThread, revision: number): ServedAnchor | null =>
  thread.anchors.findLast(([since]) => since <= revision)![1];

export const spokenMessages = (thread: FoldedThread): Array<FoldedMessage> =>
  thread.msgs.filter((m) => m.withdrawn === undefined);

const conversationTurns = (thread: FoldedThread): Array<FoldedMessage> =>
  spokenMessages(thread).filter((m) => !m.progress);

export const exchange = (thread: FoldedThread): Array<FoldedMessage | FoldedEdit> =>
  [...conversationTurns(thread), ...thread.edits].sort((a, b) => a.seq - b.seq);

/** Current content-version id of a folded message: its latest edit id, else its own. */
export const contentVersion = (message: FoldedMessage): string =>
  message.edited?.id ?? message.id;

// --- Undo eligibility (`UndoReading`) ---

export class UndoReading {
  readonly eventsById: ReadonlyMap<string, EventRecord>;
  readonly withdrawn: ReadonlySet<string>;
  readonly registry: ComposedRegistry;

  constructor(
    events: ReadonlyArray<EventRecord>,
    registry: ComposedRegistry,
    withdrawn?: ReadonlySet<string>,
  ) {
    this.registry = registry;
    const byId = new Map<string, EventRecord>();
    for (const event of events) {
      if (Predicate.isString(event.id)) byId.set(event.id, event);
    }
    this.eventsById = byId;
    this.withdrawn = withdrawn ?? withdrawnIds(events);
  }

  error(event: Readonly<Record<string, unknown>>): AdmissionFinding | null {
    const undoes = String(event["undoes"]);
    const target = this.eventsById.get(undoes);
    if (target === undefined) {
      return makeFinding("unknown-undo", { undoes });
    }
    const named = { undoes, target: target.kind };
    if (target.author !== "user") {
      return makeFinding("foreign-event", named);
    }
    if (this.withdrawn.has(target.id)) {
      return makeFinding("withdrawn-event", named);
    }
    const undoable = kindsDeclaring("undoable");
    if (!undoable.has(target.kind)) {
      return makeFinding("unundoable", { ...named, undoable: [...undoable].sort() });
    }
    // An undo doesn't take back what a press's script did.
    if (scriptRun(this.registry, target) !== null) {
      return makeFinding("ran-script", named);
    }
    return null;
  }
}

export const undoError = (
  event: Readonly<Record<string, unknown>>,
  events: ReadonlyArray<EventRecord>,
  registry: ComposedRegistry,
): AdmissionFinding | null => new UndoReading(events, registry).error(event);

// --- Standing withdrawn messages & thread structure ---

const retainedWithdrawn = (
  events: ReadonlyArray<EventRecord>,
  withdrawn: ReadonlySet<string>,
): Set<string> => {
  const standing = new Set<string>();
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]!;
    if (event.kind === "task" && event.subject.kind === "thread") {
      standing.add(event.subject.id);
    } else if (
      event.kind === "reply" &&
      !event.no_reply &&
      (standing.has(event.id) || (!withdrawn.has(event.id) && !event.progress))
    ) {
      standing.add(event.parent);
    }
  }
  const result = new Set<string>();
  for (const id of standing) {
    if (withdrawn.has(id)) result.add(id);
  }
  return result;
};

export const unshown = (
  events: ReadonlyArray<EventRecord>,
  withdrawn: ReadonlySet<string>,
): Set<string> => {
  const kept = retainedWithdrawn(events, withdrawn);
  const out = new Set<string>();
  for (const id of withdrawn) {
    if (!kept.has(id)) out.add(id);
  }
  return out;
};

export interface ThreadStructure {
  readonly ids: ReadonlySet<string>;
  readonly byId: ReadonlyMap<string, LfElementRecord>;
  readonly fragments: ReadonlyMap<string, SourceDocument>;
  readonly messageByWidget: ReadonlyMap<string, string>;
  readonly withdrawn: ReadonlySet<string>;
  readonly holders: ReadonlyMap<string, string>;
  readonly wordedBy: ReadonlyMap<string, EventRecord>;
}

const fragments = new WeakMap<object, SourceDocument | null>();

export const loggedFragment = (event: {
  readonly kind?: unknown;
  readonly author?: unknown;
  readonly text?: unknown;
}): SourceDocument | null => {
  if (
    !(event.kind === "comment" || event.kind === "reply" || event.kind === "edit") ||
    event.author !== "agent" ||
    !Predicate.isString(event.text)
  ) {
    return null;
  }
  const kept = fragments.get(event);
  if (kept !== undefined) return kept;
  const markup = drawnMarkup(event.text);
  const fragment = markup.length > 0 ? parseSourceDocument(markup) : null;
  fragments.set(event, fragment);
  return fragment;
};

export const threadStructure = (
  events: ReadonlyArray<EventRecord>,
): ThreadStructure => {
  const withdrawn = withdrawnIds(events);
  const wordedBy = new Map<string, EventRecord>();
  const holders = new Map<string, string>();
  const latest = new Map<string, SourceDocument | null>();

  for (const e of events) {
    let message: string;
    if (e.kind === "edit") {
      if (!wordedBy.has(e.message)) continue;
      message = e.message;
    } else if (
      (e.kind === "comment" || e.kind === "reply") &&
      e.author === "agent" &&
      Predicate.isString(e.text)
    ) {
      message = e.id;
    } else {
      continue;
    }
    const fragment = loggedFragment(e);
    if (fragment !== null) {
      for (const identity of fragment.ids) {
        if (!holders.has(identity)) holders.set(identity, message);
      }
    }
    if (e.kind !== "edit" || !withdrawn.has(e.id)) {
      wordedBy.set(message, e);
      latest.delete(message);
      latest.set(message, fragment);
    }
  }

  const ids = new Set<string>();
  const byId = new Map<string, LfElementRecord>();
  const fragments = new Map<string, SourceDocument>();
  const messageByWidget = new Map<string, string>();

  for (const [message, fragment] of latest) {
    if (fragment === null) continue;
    fragments.set(message, fragment);
    for (const id of fragment.ids) ids.add(id);
    for (const [id, rec] of fragment.byId) {
      byId.set(id, rec);
      messageByWidget.set(id, message);
    }
  }

  return {
    ids,
    byId,
    fragments,
    messageByWidget,
    withdrawn,
    holders,
    wordedBy,
  };
};

// --- Retractions and `InForce` action liveness ---

export const retractions = (
  events: ReadonlyArray<EventRecord>,
  upto?: number | null,
): Map<string, number> => {
  const at = new Map<string, number>();
  for (const event of events) {
    if (
      event.invalidated !== undefined &&
      event.revision !== undefined &&
      (upto === undefined || upto === null || event.revision <= upto)
    ) {
      for (const named of event.invalidated) {
        at.set(named, Math.max(at.get(named) ?? 0, event.revision));
      }
    }
  }
  return at;
};

export const contents = (
  within: ReadonlyMap<string, ReadonlyArray<string>>,
): Map<string, Set<string>> => {
  const inside = new Map<string, Set<string>>();
  for (const [identity, around] of within) {
    for (const holder of around) {
      getOrInsert(inside, holder, () => new Set()).add(identity);
    }
  }
  return inside;
};

export const unsent = (action: EventRecord): boolean => action.facts?.sent === false;

/** Whether an act keeps what the user set in the widget, which a revision that asks its
 *  question again leaves them, where one that records a value rests on the words it was
 *  made on. */
export const keepsSettings = (action: EventMap["action"]): boolean =>
  unsent(action) && !action.meaning.state?.record;

const sends = (action: EventMap["action"]): boolean => {
  const state = action.meaning.state;
  return (
    state !== undefined &&
    action.meaning.unit === action.widget &&
    !(Boolean(state.record) || state.origin === SUGGESTION || unsent(action))
  );
};

const actionRestsOn = (
  event: EventMap["action"],
  inside: ReadonlyMap<string, ReadonlySet<string>>,
): Array<string> => {
  const held = inside.get(event.widget) ?? new Set<string>();
  const named = sends(event)
    ? held
    : event.meaning.depends.filter((id) => held.has(id));
  // A member the page no longer holds can still be taken back by a revision that held it.
  const gone = pickedMembers(event).filter((id) => !inside.has(id));
  return [...new Set([event.widget, ...named, ...gone])];
};

export const invalidatedUnder = (
  event: EventMap["action"],
  floors: ReadonlyMap<string, number>,
  inside: ReadonlyMap<string, ReadonlySet<string>>,
): Array<string> =>
  actionRestsOn(event, inside).filter((id) => (floors.get(id) ?? 0) > event.revision);

const filterStringMap = (
  raw: Readonly<Record<string, string>> | undefined,
  invalidated: ReadonlySet<string>,
): Record<string, string> => {
  if (raw === undefined) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!invalidated.has(k)) out[k] = v;
  }
  return out;
};

/** The members that `action` picks, where it records a set of them. */
export const pickedMembers = (action: EventMap["action"]): ReadonlyArray<string> =>
  action.meaning.state?.record?.["kind"] === "attribute"
    ? ((action.detail["value"] ?? []) as ReadonlyArray<string>)
    : [];

/** What each element `event` names was called when the user acted. */
export const actionNames = (event: EventMap["action"]): Map<string, string> =>
  new Map([
    ...Object.entries(event.facts?.excerpts ?? {}),
    ...Object.entries(event.facts?.names ?? {}),
  ]);

/** The members `action` picked that the page no longer holds, by id, with the name each
 *  had: a reading's own fact (`withRemoved`), which no logged action carries. */
export const removedPicks = (
  action: EventMap["action"],
): Readonly<Record<string, string>> =>
  action.meaning.state?.record?.["kind"] === "attribute"
    ? ((action.detail["removed"] ?? {}) as Readonly<Record<string, string>>)
    : {};

const withoutMembers = (
  action: EventMap["action"],
  dropped: (member: string) => boolean,
): EventMap["action"] => {
  const value = pickedMembers(action);
  const gone = new Set(value.filter(dropped));
  if (gone.size === 0) return action;
  return {
    ...action,
    detail: {
      ...action.detail,
      value: value.filter((member) => !gone.has(member)),
    },
    meaning: {
      ...action.meaning,
      depends: action.meaning.depends.filter((id) => !gone.has(id)),
    },
    facts: {
      ...action.facts,
      excerpts: filterStringMap(action.facts?.excerpts, gone),
      names: filterStringMap(action.facts?.names, gone),
    },
  };
};

export const invalidatedReading = (
  action: EventMap["action"],
  invalidated: ReadonlySet<string>,
): EventMap["action"] | null => {
  if (action.meaning.state?.record?.["kind"] !== "attribute") {
    return null;
  }
  const reading = withoutMembers(action, (member) => invalidated.has(member));
  if (reading === action) return action;
  const value = reading.detail["value"] as ReadonlyArray<string>;
  const words = reading.detail["words"] as ReadonlyArray<string> | undefined;
  if (value.length === 0 && !words?.length) return null;
  return unanswered(reading);
};

/**
 * `action` on a page whose markup no longer holds every member it picked, as where a
 * revision renames an option. Each lost member stays in the pick under `detail.removed`,
 * apart from both the members the page holds and the user's own words. Where that leaves
 * neither, their answer names nothing the page offers, so the question asks again.
 */
const withRemoved = (
  action: EventMap["action"],
  held: ReadonlySet<string>,
): EventMap["action"] => {
  const reading = withoutMembers(action, (member) => !held.has(member));
  if (reading === action) return action;
  const names = actionNames(action);
  const lost = pickedMembers(action).filter((member) => !held.has(member));
  const kept = {
    ...reading,
    detail: {
      ...reading.detail,
      removed: Object.fromEntries(lost.map((id) => [id, names.get(id) ?? id])),
    },
  };
  const written = (action.detail["words"] ?? []) as ReadonlyArray<string>;
  return pickedMembers(reading).length === 0 && written.length === 0
    ? unanswered(kept)
    : kept;
};

/** `action` as a revision that asks its widget's question again leaves it: its state
 *  stands, and it answers no more. */
const unanswered = (action: EventMap["action"]): EventMap["action"] => {
  const { answer: _answer, ...meaning } = action.meaning;
  return { ...action, meaning };
};

const unsentReading = (
  action: EventMap["action"],
  sent: EventMap["action"] | null,
): EventMap["action"] => {
  const recordedField = fieldValues(action.meaning.state?.detail);
  const told =
    recordedField !== undefined && sent !== null
      ? sent.detail[recordedField]
      : undefined;
  if (!Predicate.isObject(told) || recordedField === undefined) {
    return action;
  }
  const currentMap = action.detail[recordedField] as Readonly<Record<string, unknown>>;
  const values: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(currentMap)) {
    if (!Object.hasOwn(told, name) || !Equal.equals(told[name], value)) {
      values[name] = value;
    }
  }
  return {
    ...action,
    detail: {
      ...action.detail,
      [recordedField]: values,
    },
  };
};

export interface Change {
  readonly coordinate: Coordinate;
  readonly before: EventMap["action"] | null;
  readonly after: EventMap["action"] | null;
}

/** A `Map` whose newest entry is read without walking the others. */
class LastMap<V> extends Map<string, V> {
  private readonly order: Array<string> = [];

  override set(key: string, value: V): this {
    if (!this.has(key)) this.order.push(key);
    return super.set(key, value);
  }

  last(): V | null {
    while (this.size > 0) {
      const key = this.order.at(-1)!;
      if (this.has(key)) return this.get(key)!;
      this.order.pop();
    }
    return null;
  }
}

const mapLast = <V>(map: LastMap<V> | undefined): V | null => map?.last() ?? null;

/**
 * Single authoritative walk of which actions stand in force at each
 * `(widget, unit, verb)` coordinate.
 */
export class InForce {
  private readonly within: ReadonlyMap<string, ReadonlyArray<string>>;
  readonly inside: ReadonlyMap<string, ReadonlySet<string>>;
  readonly floors = new Map<string, number>();
  /** The latest revision that invalidated a widget or anything in it. */
  private readonly askedAgain = new Map<string, number>();
  private readonly at = new Map<string, LastMap<EventMap["action"]>>();
  private readonly coordByKey = new Map<string, Coordinate>();
  private readonly coordOfId = new Map<string, string>();
  private readonly resting = new Map<string, Set<string>>();
  private readonly sent = new Map<string, LastMap<EventMap["action"]>>();
  /** The key each widget's answers stand at. */
  private readonly answersAt = new Map<string, string>();
  /** The `seq` of each standing act that changed what a widget's question is about
   *  (`meaning.reopens`), by that widget. */
  private readonly reopened = new Map<string, LastMap<number>>();

  constructor(within: ReadonlyMap<string, ReadonlyArray<string>>) {
    this.within = within;
    this.inside = contents(within);
  }

  has(identity: string): boolean {
    return this.coordOfId.has(identity);
  }

  winner(coordinate: Coordinate): EventMap["action"] | null {
    return this.onPage(mapLast(this.at.get(coordinateKey(coordinate))));
  }

  /** `action` as the page's own markup leaves it, once the log has had its say. An answer
   *  given before the user changed what its question is about answers it no more. */
  private onPage<A extends EventMap["action"] | null>(
    action: A,
  ): A | EventMap["action"] {
    if (action === null) return action;
    const held = this.inside.get(action.widget);
    const reading = held === undefined ? action : withRemoved(action, held);
    return action.meaning.answer !== undefined &&
      (mapLast(this.reopened.get(action.widget)) ?? 0) > action.seq
      ? unanswered(reading)
      : reading;
  }

  /** What `apply` does to the answers whose questions are about what `action` changed. */
  private reopening(action: EventMap["action"], apply: () => void): Array<Change> {
    const keys = (action.meaning.reopens ?? []).flatMap(
      (widget) => this.answersAt.get(widget) ?? [],
    );
    const standing = () => keys.map((key) => this.onPage(mapLast(this.at.get(key))));
    const before = standing();
    apply();
    return standing().flatMap((after, at) =>
      after?.meaning.answer === before[at]?.meaning.answer
        ? []
        : [
            {
              coordinate: this.coordByKey.get(keys[at]!)!,
              before: before[at]!,
              after,
            },
          ],
    );
  }

  private changed(
    coordinate: Coordinate,
    before: EventMap["action"] | null,
    after: EventMap["action"] | null,
  ): Change {
    return { coordinate, before: this.onPage(before), after: this.onPage(after) };
  }

  winners(): Map<
    string,
    { readonly coordinate: Coordinate; readonly event: EventMap["action"] }
  > {
    const result = new Map<
      string,
      { readonly coordinate: Coordinate; readonly event: EventMap["action"] }
    >();
    for (const [key, actions] of this.at) {
      const last = mapLast(actions);
      if (last !== null) {
        result.set(key, {
          coordinate: this.coordByKey.get(key)!,
          event: this.onPage(last),
        });
      }
    }
    return result;
  }

  standing(): Map<string, EventMap["action"]> {
    const result = new Map<string, EventMap["action"]>();
    for (const [identity, key] of this.coordOfId) {
      const action = this.at.get(key)?.get(identity);
      if (action !== undefined) result.set(identity, this.onPage(action));
    }
    return result;
  }

  step(event: EventRecord): Array<Change> {
    if (event.kind === "action") return this.admit(event);
    if (event.kind === "undo") return this.withdraw(event.undoes);
    if (event.invalidated !== undefined && event.revision !== undefined) {
      return this.restate(event.revision, event.invalidated, event.kept);
    }
    return [];
  }

  private admit(action: EventMap["action"]): Array<Change> {
    if (sends(action)) {
      getOrInsert(this.sent, action.widget, () => new LastMap()).set(action.id, action);
    }
    const invalidatedList = invalidatedUnder(action, this.floors, this.inside);
    const kept =
      invalidatedList.length > 0
        ? this.reading(action, new Set(invalidatedList))
        : action;
    if (kept === null) return [];
    const asked = this.askedAgain.get(action.widget) ?? 0;
    const reading = asked > action.revision ? unanswered(kept) : kept;

    const coordinate = eventCoordinate(action);
    const key = coordinateKey(coordinate);
    const before = mapLast(this.at.get(key));
    const bucket = getOrInsert(this.at, key, () => {
      this.coordByKey.set(key, coordinate);
      return new LastMap();
    });
    bucket.set(action.id, reading);
    this.coordOfId.set(action.id, key);
    for (const identity of actionRestsOn(reading, this.inside)) {
      getOrInsert(this.resting, identity, () => new Set()).add(action.id);
    }
    if (action.meaning.answer !== undefined) this.answersAt.set(action.widget, key);
    const reopened = this.reopening(action, () => {
      for (const widget of action.meaning.reopens ?? []) {
        getOrInsert(this.reopened, widget, () => new LastMap()).set(
          action.id,
          action.seq,
        );
      }
    });
    return [this.changed(coordinate, before, reading), ...reopened];
  }

  private lastSent(widget: string): EventMap["action"] | null {
    return mapLast(this.sent.get(widget));
  }

  private waits(action: EventMap["action"]): boolean {
    const sent = this.lastSent(action.widget);
    return unsent(action) && (sent === null || sent.seq < action.seq);
  }

  private reading(
    action: EventMap["action"],
    invalidated: ReadonlySet<string>,
  ): EventMap["action"] | null {
    if (
      invalidated.size === 1 &&
      invalidated.has(action.widget) &&
      keepsSettings(action) &&
      this.waits(action)
    ) {
      return unsentReading(action, this.lastSent(action.widget));
    }
    return invalidatedReading(action, invalidated);
  }

  private withdraw(identity: string): Array<Change> {
    const key = this.coordOfId.get(identity);
    if (key === undefined) return [];
    const coordinate = this.coordByKey.get(key)!;
    const before = mapLast(this.at.get(key));
    const action = this.at.get(key)!.get(identity)!;
    this.remove(identity);
    this.sent.get(coordinate[0])?.delete(identity);
    const after = mapLast(this.at.get(key));
    const reopened = this.reopening(action, () => {
      for (const widget of action.meaning.reopens ?? []) {
        this.reopened.get(widget)?.delete(identity);
      }
    });
    return [
      ...(after !== before ? [this.changed(coordinate, before, after)] : []),
      ...reopened,
    ];
  }

  private restate(
    revision: number,
    invalidated: ReadonlyArray<string>,
    kept: EventRecord["kept"] = {},
  ): Array<Change> {
    const changes: Array<Change> = [];
    // The widgets round what was rewritten ask again, whatever their answers rest on.
    for (const widget of invalidated.flatMap((id) => this.within.get(id) ?? [id])) {
      this.askedAgain.set(widget, revision);
      for (const actionId of this.resting.get(widget) ?? []) {
        const key = this.coordOfId.get(actionId)!;
        const bucket = this.at.get(key)!;
        const action = bucket.get(actionId)!;
        if (action.meaning.answer === undefined || action.revision >= revision)
          continue;
        const after = unanswered(action);
        if (mapLast(bucket) === action) {
          changes.push(this.changed(this.coordByKey.get(key)!, action, after));
        }
        bucket.set(actionId, after);
      }
    }
    const hit = new Map<string, Map<string, Set<string>>>();
    for (const identity of invalidated) {
      this.floors.set(identity, Math.max(this.floors.get(identity) ?? 0, revision));
      const restingIds = this.resting.get(identity);
      if (restingIds === undefined) continue;
      for (const actionId of restingIds) {
        if (actionId === kept[identity]) continue;
        const key = this.coordOfId.get(actionId);
        if (key === undefined) continue;
        const current = this.at.get(key)?.get(actionId);
        if (current !== undefined && current.revision < revision) {
          const coordHits = getOrInsert(hit, key, () => new Map());
          getOrInsert(coordHits, actionId, () => new Set()).add(identity);
        }
      }
    }
    for (const [key, reached] of hit) {
      const coordinate = this.coordByKey.get(key)!;
      const bucket = this.at.get(key)!;
      const before = mapLast(bucket);
      for (const [actionId, ids] of reached) {
        const action = bucket.get(actionId);
        if (action === undefined) continue;
        const reading = this.reading(action, ids);
        if (reading === null) {
          // The actions it replaced go too, so none of them comes back.
          while (bucket.has(actionId)) this.remove(bucket.keys().next().value!);
        } else if (reading !== action) {
          bucket.set(actionId, reading);
          const stillResting = new Set(actionRestsOn(reading, this.inside));
          for (const id of ids) {
            if (!stillResting.has(id)) {
              this.resting.get(id)?.delete(actionId);
            }
          }
        }
      }
      const after = mapLast(bucket);
      if (after !== before) {
        changes.push(this.changed(coordinate, before, after));
      }
    }
    return changes;
  }

  private remove(identity: string): void {
    const key = this.coordOfId.get(identity);
    if (key === undefined) return;
    this.coordOfId.delete(identity);
    const bucket = this.at.get(key)!;
    const action = bucket.get(identity)!;
    bucket.delete(identity);
    for (const rested of actionRestsOn(action, this.inside)) {
      this.resting.get(rested)?.delete(identity);
    }
  }
}

// --- Thread closure history and `buildThreads` ---

const resumes = (reply: EventMap["reply"]): boolean =>
  !(
    reply.failure !== undefined ||
    Boolean(reply.progress) ||
    Boolean(reply.no_reply) ||
    isReactionChip(reply)
  );

const usersResolve = (closing: EventRecord): boolean =>
  closing.kind === "resolve" && closing.author === "user";

interface ClosureEntry {
  readonly place: number;
  readonly id: string;
  readonly closes: boolean;
  readonly event: EventRecord;
}

class ClosureHistory {
  private readonly held = new Map<string, Array<ClosureEntry>>();
  private readonly threadByEvent = new Map<string, FoldedThread>();

  standing(thread: FoldedThread): EventRecord | null {
    const entries = this.held.get(thread.id);
    if (entries === undefined || entries.length === 0) return null;
    const last = entries[entries.length - 1]!;
    return last.closes ? last.event : null;
  }

  sinceOpen(thread: FoldedThread): Array<EventRecord> {
    const entries = this.held.get(thread.id) ?? [];
    const out: Array<EventRecord> = [];
    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i]!;
      if (!entry.closes) break;
      out.push(entry.event);
    }
    return out;
  }

  answering(thread: FoldedThread): EventRecord | null {
    return this.sinceOpen(thread).find((closing) => !usersResolve(closing)) ?? null;
  }

  closings(thread: FoldedThread): Array<EventRecord> {
    const entries = this.held.get(thread.id) ?? [];
    const found: Array<EventRecord> = [];
    let reopening: EventRecord | null = null;
    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i]!;
      if (!entry.closes) {
        reopening = entry.event.kind === "reopen" ? entry.event : null;
      } else if (
        reopening === null ||
        (reopening.author === "agent" && entry.event.author !== "agent")
      ) {
        found.push(entry.event);
      }
    }
    return found.reverse();
  }

  step(
    put: ReadonlyArray<readonly [FoldedThread, EventRecord, boolean]>,
    out: ReadonlyArray<string>,
  ): void {
    for (const identity of out) {
      const thread = this.threadByEvent.get(identity);
      if (thread !== undefined) {
        this.threadByEvent.delete(identity);
        const entries = this.held.get(thread.id)!;
        entries.splice(
          entries.findLastIndex((each) => each.id === identity),
          1,
        );
      }
    }
    for (const [thread, event, closes] of put) {
      const entries = getOrInsert(this.held, thread.id, () => []);
      const place = Predicate.isNumber(event.seq) ? event.seq : Infinity;
      const entry: ClosureEntry = { place, id: event.id, closes, event };
      const after = entries.findLastIndex((each) => each.place <= place);
      entries.splice(after + 1, 0, entry);
      this.threadByEvent.set(entry.id, thread);
    }
  }
}

const inHistory = (event: EventRecord, messages: ReadonlySet<string>): boolean => {
  if (messages.has(event.kind)) return !event.progress;
  return event.kind === "undo" || (event.kind === "edit" && event.author !== "agent");
};

const rewritten = (
  message: FoldedMessage,
  edit: EventMap["edit"],
): {
  readonly text: string;
  readonly edited: {
    readonly id: string;
    readonly seq: number;
    readonly ts: string;
    readonly was: string;
  };
} => ({
  text: edit.text,
  edited: {
    id: edit.id,
    seq: edit.seq,
    ts: edit.ts,
    was: Predicate.isString(message.text) ? message.text : "",
  },
});

const messageReading = (
  event: EventMap["comment"] | EventMap["reply"],
  undo: EventMap["undo"] | undefined,
): FoldedMessage => {
  if (undo === undefined) {
    return { ...event };
  }
  const was = Predicate.isString(event.emoji)
    ? event.emoji
    : Predicate.isString(event.text)
      ? event.text
      : "";
  const withdrawn = { id: undo.id, ts: undo.ts, was };
  if (event.kind === "comment") {
    const { text: _t, emoji: _e, drawing: _d, suggestion: _s, ...kept } = event;
    return { ...kept, text: "", withdrawn };
  }
  const { text: _t, emoji: _e, ...kept } = event;
  return { ...kept, text: "", withdrawn };
};

/** The threads of `events` on `page`, whose nesting says which actions `invalidated` takes back. */
export const buildThreads = (
  events: ReadonlyArray<EventRecord>,
  page: { readonly within: ReadonlyMap<string, ReadonlyArray<string>> },
  structure?: ThreadStructure,
): Map<string, FoldedThread> => {
  const struct = structure ?? threadStructure(events);
  const withdrawn = struct.withdrawn;
  const messageKinds = kindsDeclaring("message");
  const standing = retainedWithdrawn(events, withdrawn);
  const undos = new Map<string, EventMap["undo"]>();
  for (const e of events) {
    if (e.kind === "undo" && standing.has(e.undoes)) {
      undos.set(e.undoes, e);
    }
  }

  const inForce = new InForce(page.within);
  const closures = new ClosureHistory();
  const threads = new Map<string, FoldedThread>();
  const threadFor = new Map<string, FoldedThread>();
  const messages = new Map<string, FoldedMessage>();
  const saidIn = new Map<string, FoldedThread>();
  const rewrites = new Map<string, Array<string>>();
  const withdrawnSoFar = new Set<string>();

  for (const e of events) {
    const home =
      e.kind === "undo"
        ? saidIn.get(e.undoes)
        : threadFor.get(
            e.kind === "reply" ? e.parent : e.kind === "edit" ? e.message : "",
          );
    if (home !== undefined && inHistory(e, messageKinds)) {
      home.turns.push(e);
      saidIn.set(e.id, home);
    }

    const put: Array<readonly [FoldedThread, EventRecord, boolean]> = [];
    const out: Array<string> = [];
    if (e.kind === "undo") {
      withdrawnSoFar.add(e.undoes);
      out.push(e.undoes, ...(rewrites.get(e.undoes) ?? []));
    }
    for (const change of inForce.step(e)) {
      if (change.before !== null) out.push(change.before.id);
      const action = change.after;
      if (action === null) continue;
      const answerThread = Predicate.isString(action.meaning.answer)
        ? threads.get(action.meaning.answer)
        : undefined;
      if (answerThread !== undefined) {
        put.push([answerThread, action, true]);
      }
      const holdingMsg = struct.messageByWidget.get(action.widget);
      const widgetThread =
        holdingMsg !== undefined ? threadFor.get(holdingMsg) : undefined;
      if (widgetThread !== undefined) {
        widgetThread.turns.push(action === e ? action : { ...action, seq: e.seq });
        saidIn.set(action.id, widgetThread);
      }
    }

    if (e.kind === "resolve" || e.kind === "reopen") {
      const thread = threadFor.get(e.thread);
      if (thread !== undefined) {
        put.push([thread, e, e.kind === "resolve"]);
      }
    } else if (e.kind === "reply" && resumes(e)) {
      const thread = threadFor.get(e.parent);
      if (thread !== undefined) {
        put.push([thread, e, false]);
      }
    } else if (
      e.kind === "edit" &&
      e.author !== "agent" &&
      !withdrawnSoFar.has(e.message)
    ) {
      const thread = threadFor.get(e.message);
      if (thread !== undefined) {
        put.push([thread, e, false]);
        getOrInsert(rewrites, e.message, () => []).push(e.id);
      }
    }
    closures.step(put, out);

    if (e.moved !== undefined) {
      for (const [movedId, anchor] of Object.entries(e.moved)) {
        const thread = threads.get(movedId);
        if (thread !== undefined) {
          placeThread(thread, e, anchor);
        }
      }
    }

    if (withdrawn.has(e.id) && !standing.has(e.id)) {
      if (e.kind === "reply") {
        const parentThread = threadFor.get(e.parent);
        if (parentThread !== undefined) threadFor.set(e.id, parentThread);
      }
      continue;
    }

    if (e.kind === "comment") {
      const message = messageReading(e, undos.get(e.id));
      messages.set(e.id, message);
      const thread: FoldedThread = {
        id: e.id,
        root: message,
        title: e.title ?? null,
        anchor: message.anchor ?? null,
        anchors: [[0, message.anchor ?? null]],
        msgs: [message],
        edits: [],
        turns: [],
        closings: [],
        resolved: null,
        answered_by: null,
      };
      threads.set(e.id, thread);
      threadFor.set(e.id, thread);
      if (inHistory(e, messageKinds)) {
        thread.turns.push(e);
        saidIn.set(e.id, thread);
      }
      continue;
    }

    if (e.kind === "thread_title") {
      const thread = threads.get(e.thread);
      if (thread !== undefined) thread.title = e.title;
      continue;
    }

    if (e.kind === "edit") {
      const message = messages.get(e.message);
      if (message !== undefined && message.withdrawn === undefined) {
        if (e.author !== "agent") {
          const thread = threadFor.get(e.message)!;
          thread.edits.push({
            ...e,
            was: Predicate.isString(message.text) ? message.text : "",
          });
        }
        Object.assign(message, rewritten(message, e));
      }
      continue;
    }

    if (e.kind === "reply") {
      const thread = threadFor.get(e.parent);
      if (thread === undefined) continue;
      threadFor.set(e.id, thread);
      if (e.no_reply) {
        if (thread.title === null && e.title !== undefined) {
          thread.title = e.title;
        }
        continue;
      }
      const message = messageReading(e, undos.get(e.id));
      messages.set(e.id, message);
      thread.msgs.push(message);
      if (message.withdrawn !== undefined) continue;
      if (thread.title === null && e.title !== undefined) {
        thread.title = e.title;
      }
      if (Object.hasOwn(e, "anchor")) {
        placeThread(thread, e, e.anchor ?? null);
      }
    }
  }

  for (const thread of threads.values()) {
    thread.resolved = closures.standing(thread);
    thread.answered_by = closures.answering(thread);
    thread.closings = closures.closings(thread);
  }
  return threads;
};

// --- Active summaries, progress completions, settlement ---

export interface ActiveSummary {
  readonly id: string;
  readonly seq: number;
  readonly from: string;
  readonly through: string;
  readonly covers: ReadonlyArray<string>;
  readonly text: string;
  readonly label?: string;
}

const threadSummaries = (
  thread: FoldedThread,
  summaries: ReadonlyArray<EventMap["summary"]>,
): Array<ActiveSummary> => {
  if (summaries.length === 0) return [];
  const messageIds = thread.msgs.map((m) => m.id);
  const positions = new Map<string, number>();
  for (let i = 0; i < messageIds.length; i++) {
    positions.set(messageIds[i]!, i);
  }
  const ordered = [...summaries].sort(
    (a, b) => (positions.get(a.from) ?? -1) - (positions.get(b.from) ?? -1),
  );
  let covering: Array<{ readonly seq: number; readonly end: number }> = [];
  const kept: Array<readonly [number, number, EventMap["summary"]]> = [];
  for (const event of ordered) {
    const start = positions.get(event.from);
    const end = positions.get(event.through);
    if (start === undefined || end === undefined) continue;
    covering = covering.filter((each) => each.end >= start);
    covering.push({ seq: event.seq, end });
    if (covering.some((each) => each.seq > event.seq)) continue;
    if (kept.length > 0 && kept[kept.length - 1]![1] >= start) {
      kept.pop();
    }
    kept.push([start, end, event]);
  }
  return kept.map(([start, end, event]) => ({
    id: event.id,
    seq: event.seq,
    from: event.from,
    through: event.through,
    covers: messageIds.slice(start, end + 1),
    text: event.text,
    ...(event.label !== undefined ? { label: event.label } : {}),
  }));
};

/**
 * The summaries in force in each thread, by thread id. An edit leaves a summary over it
 * standing. The maintainer chose to tell the agent of such an edit instead, because
 * only the agent can judge whether the summary still holds (`skills/leaf/SOUL.md`, "Let
 * the agent decide").
 */
export const activeSummaries = (
  events: ReadonlyArray<EventRecord>,
  threads: ReadonlyMap<string, FoldedThread>,
): Map<string, Array<ActiveSummary>> => {
  const written = new Map<string, Array<EventMap["summary"]>>();
  for (const event of events) {
    if (event.kind === "summary" && threads.has(event.thread)) {
      getOrInsert(written, event.thread, () => []).push(event);
    }
  }
  const result = new Map<string, Array<ActiveSummary>>();
  for (const [threadId, thread] of threads) {
    result.set(threadId, threadSummaries(thread, written.get(threadId) ?? []));
  }
  return result;
};

export const progressCompletions = (thread: FoldedThread): Map<string, EventRecord> => {
  let pending: string | null = null;
  let spokenAfter: Array<string> = [];
  const completed = new Map<string, EventRecord>();
  const timeline: Array<EventRecord> = [
    ...spokenMessages(thread),
    ...thread.turns.filter((turn) => Boolean(turn.no_reply)),
  ].sort((a, b) => a.seq - b.seq);

  for (const message of timeline) {
    if (message.author !== "agent") {
      if (pending !== null) spokenAfter.push(pending);
      pending = null;
      continue;
    }
    if (pending !== null) completed.set(pending, message);
    if (message.progress) {
      pending = message.id;
      continue;
    }
    for (const step of spokenAfter) completed.set(step, message);
    pending = null;
    spokenAfter = [];
  }
  return completed;
};

interface Settlement {
  readonly answer: EventRecord;
  readonly turns: ReadonlyArray<EventRecord>;
}

export interface Settled {
  readonly settlements: ReadonlyArray<Settlement>;
  readonly waiting: ReadonlyArray<EventRecord>;
  readonly places: ReadonlyMap<string, number>;
}

export const settle = (thread: FoldedThread): Settled => {
  const settled: Array<Settlement> = [];
  const waiting = new Map<string, EventRecord>();
  const places = new Map<string, number>();
  const rewrites = new Map<string, Array<string>>();

  for (const turn of thread.turns) {
    if (turn.kind === "undo") {
      const ids = [turn.undoes, ...(rewrites.get(turn.undoes) ?? [])];
      rewrites.delete(turn.undoes);
      for (const identity of ids) waiting.delete(identity);
    } else if (turn.author !== "agent") {
      if (waiting.has(turn.id)) {
        waiting.delete(turn.id);
      } else if (turn.kind === "edit") {
        getOrInsert(rewrites, turn.message, () => []).push(turn.id);
      }
      waiting.set(turn.id, turn);
      places.set(turn.id, turn.seq);
    } else if (turn.responds !== undefined && places.has(turn.responds)) {
      const cutoff = places.get(turn.responds)!;
      const taken: Array<EventRecord> = [];
      while (waiting.size > 0) {
        const firstKey = waiting.keys().next().value as string;
        if (places.get(firstKey)! > cutoff) break;
        taken.push(waiting.get(firstKey)!);
        waiting.delete(firstKey);
      }
      if (taken.length > 0) settled.push({ answer: turn, turns: taken });
    }
  }
  return { settlements: settled, waiting: [...waiting.values()], places };
};

/**
 * Waiting user turns in `thread` while open and before the agent has spoken
 * since the oldest of them.
 */
export const unlinedTurns = (
  thread: FoldedThread,
  through?: number,
): ReadonlyArray<EventRecord> => {
  if (thread.resolved !== null) return [];
  const waiting = unansweredUpdates(thread).filter(
    (turn) => through === undefined || turn.seq <= through,
  );
  if (waiting.length === 0 || waiting.every(isReactionChip)) {
    return [];
  }
  const oldestSeq = waiting[0]!.seq;
  for (const message of spokenMessages(thread)) {
    if (message.author !== "agent") continue;
    const moments =
      through === undefined ? [message.seq, message.edited?.seq ?? 0] : [message.seq];
    if (
      moments.some(
        (said) => oldestSeq < said && (through === undefined || said <= through),
      )
    ) {
      return [];
    }
  }
  return waiting;
};

export const unansweredUpdates = (
  thread: FoldedThread,
): Array<FoldedMessage | FoldedEdit> => {
  const waiting = new Set(settle(thread).waiting.map((t) => t.id));
  return exchange(thread).filter(
    (message) => message.author !== "agent" && waiting.has(message.id),
  );
};

export const unansweredAgentTurn = (thread: FoldedThread): EventRecord | null => {
  const owed = unansweredUpdates(thread);
  return owed.length > 0 ? owed[owed.length - 1]! : null;
};

export const updatesToAnswer = (
  thread: FoldedThread,
): Array<FoldedMessage | FoldedEdit> =>
  thread.answered_by !== null ? [] : unansweredUpdates(thread);

// --- Thread identity, memberships, subjects, and sampling ---

export const threadNames = (
  events: ReadonlyArray<EventRecord>,
): Map<string, string> => {
  const names = new Map<string, string>();
  for (const e of events) {
    if (e.kind === "comment") {
      names.set(e.id, e.id);
    } else if (e.kind === "reply") {
      const parentThread = names.get(e.parent);
      if (parentThread !== undefined) names.set(e.id, parentThread);
    }
  }
  return names;
};

export const threadWidgets = (
  structure: ThreadStructure,
  names: ReadonlyMap<string, string>,
): Map<string, string> => {
  const out = new Map<string, string>();
  for (const [widget, message] of structure.messageByWidget) {
    const thread = names.get(message);
    if (thread !== undefined) out.set(widget, thread);
  }
  return out;
};

export const eventThreads = (
  event: EventRecord,
  names: ReadonlyMap<string, string>,
  widgets: ReadonlyMap<string, string>,
): Array<string> => {
  let named: Array<string | undefined>;
  if (event.kind === "comment" || event.kind === "reply") {
    named = [names.get(event.id)];
  } else if (event.kind === "edit") {
    named = [names.get(event.message)];
  } else if (
    event.kind === "summary" ||
    event.kind === "thread_title" ||
    event.kind === "resolve" ||
    event.kind === "reopen"
  ) {
    named = [event.thread];
  } else if (event.kind === "action") {
    named = [
      widgets.get(event.widget),
      Predicate.isString(event.meaning.answer) ? event.meaning.answer : undefined,
    ];
  } else {
    return [];
  }
  const seen = new Set<string>();
  const out: Array<string> = [];
  for (const thread of named) {
    if (thread !== undefined && thread.length > 0 && !seen.has(thread)) {
      seen.add(thread);
      out.push(thread);
    }
  }
  return out;
};

export const threadMemberships = (
  events: ReadonlyArray<EventRecord>,
  names: ReadonlyMap<string, string>,
  widgets: ReadonlyMap<string, string>,
  within: ReadonlyMap<string, ReadonlyArray<string>>,
): Map<string, Array<string>> => {
  const memberships = new Map<string, Array<string>>();
  const inForce = new InForce(within);
  for (const event of events) {
    const named =
      event.kind === "undo"
        ? [...(memberships.get(event.undoes) ?? [])]
        : eventThreads(event, names, widgets);
    for (const change of inForce.step(event)) {
      for (const winner of [change.before, change.after]) {
        if (
          winner !== null &&
          Predicate.isString(winner.meaning.answer) &&
          winner.meaning.answer.length > 0
        ) {
          named.push(winner.meaning.answer);
        }
      }
    }
    memberships.set(event.id, [...new Set(named)]);
  }
  return memberships;
};

export const idSubject = (
  events: ReadonlyArray<EventRecord>,
  pageWidgets: ReadonlySet<string>,
  threadByWidget: ReadonlyMap<string, string>,
  within: ReadonlyMap<string, ReadonlyArray<string>>,
  name: string,
  precomputedNames?: ReadonlyMap<string, string>,
): { readonly kind: "widget" | "thread"; readonly id: string } | null => {
  if (pageWidgets.has(name)) {
    return { kind: "widget", id: name };
  }
  const names = precomputedNames ?? threadNames(events);
  let thread = names.get(name) ?? threadByWidget.get(name);
  if (thread === undefined) {
    const event = events.find((e) => e.id === name);
    if (event === undefined) return null;
    if (event.kind === "action" && pageWidgets.has(event.widget)) {
      return { kind: "widget", id: event.widget };
    }
    const named =
      event.kind === "undo"
        ? event.undoes
        : event.kind === "task" && "id" in event.subject
          ? event.subject.id
          : undefined;
    if (named !== undefined) {
      return idSubject(events, pageWidgets, threadByWidget, within, named, names);
    }
    const memberships = threadMemberships(events, names, threadByWidget, within);
    thread = memberships.get(name)?.[0];
  }
  return thread !== undefined ? { kind: "thread", id: thread } : null;
};

export const ACTION_FIELDS = [
  "id",
  "seq",
  "author",
  "widget",
  "verb",
  "detail",
] as const;

export const sampleEvents = (
  document: SourceDocument,
  events: ReadonlyArray<EventRecord>,
  selected: ReadonlySet<string>,
): Array<Readonly<Record<string, unknown>>> => {
  const names = threadNames(events);
  const within = enclosingIds(document);
  const memberships = threadMemberships(
    events,
    names,
    threadWidgets(threadStructure(events), names),
    within,
  );
  const intersectsSelected = (list: ReadonlyArray<string> | undefined): boolean =>
    list !== undefined && list.some((t) => selected.has(t));

  const coordinates = new Set<string>();
  for (const event of events) {
    if (event.kind === "action" && intersectsSelected(memberships.get(event.id))) {
      coordinates.add(coordinateKey(eventCoordinate(event)));
    }
  }

  const walk = new InForce(within);
  const withdrawn = new Set<string>();
  for (const event of events) {
    if (event.kind === "undo" && walk.has(event.undoes)) {
      withdrawn.add(event.undoes);
    }
    walk.step(event);
  }
  const standing = walk.standing();
  const kept = new Set<string>([...standing.keys(), ...withdrawn]);
  const copied = new Map<string, Readonly<Record<string, unknown>>>();

  for (const event of events) {
    if (event.kind === "action" && !kept.has(event.id)) continue;
    const include =
      event.kind !== "version" &&
      (event.kind === "undo"
        ? copied.has(event.undoes)
        : intersectsSelected(memberships.get(event.id)) ||
          (event.kind === "action" &&
            coordinates.has(coordinateKey(eventCoordinate(event)))));
    if (include) {
      copied.set(event.id, standing.get(event.id) ?? event);
    } else if (event.moved !== undefined) {
      const pickedMoved: Record<string, unknown> = {};
      let hasMoved = false;
      for (const [tid, anchor] of Object.entries(event.moved)) {
        if (selected.has(tid)) {
          pickedMoved[tid] = anchor;
          hasMoved = true;
        }
      }
      if (hasMoved) {
        copied.set(event.id, {
          id: event.id,
          ts: event.ts,
          revision: event.revision,
          moved: pickedMoved,
          kind: "activation",
          author: "page",
          attention: false,
        });
      }
    }
  }

  const OMIT = new Set(["seq", "activation", "replaced", "invalidated"]);
  const out: Array<Readonly<Record<string, unknown>>> = [];
  for (const event of copied.values()) {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(event)) {
      if (!OMIT.has(k)) clean[k] = v;
    }
    if (Object.hasOwn(event, "revision")) {
      clean["revision"] = 1;
    }
    out.push(clean);
  }
  return out;
};
