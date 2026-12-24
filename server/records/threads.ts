/**
 * Pure folds over the append-only event log: withdrawals, `InForce` action
 * liveness, thread structure, `buildThreads`, closure history, summaries,
 * progress completions, settlement, thread memberships, and delivery digests
 * (`src/leaf/log/events.py`, `src/leaf/log/thread_context.py`).
 *
 * Pure TypeScript functions with zero I/O, zero Effect, and zero global caches.
 */
import { Predicate } from "effect";
import {
  type LfElementRecord,
  type SourceDocument,
  parseSourceDocument,
} from "../source/html";
import { drawnMarkup, enclosingIds } from "../source/passages";
import { kindsDeclaring } from "../source/registry";
import type { EventRecord } from "./events";
import { type AdmissionFinding, makeFinding } from "./findings";

export type Coordinate = readonly [widget: string, unit: string, verb: string];

export const coordinateKey = (coordinate: Coordinate): string =>
  `${coordinate[0]}\0${coordinate[1]}\0${coordinate[2]}`;

export const withdrawnIds = (events: ReadonlyArray<EventRecord>): Set<string> => {
  const ids = new Set<string>();
  for (const event of events) {
    if (Predicate.isString(event["undoes"]) && event["undoes"].length > 0) {
      ids.add(event["undoes"]);
    }
  }
  return ids;
};

export const eventCoordinate = (
  event: Readonly<Record<string, unknown>>,
): Coordinate => {
  const meaning = event["meaning"] as Readonly<Record<string, unknown>>;
  return [String(event["widget"]), String(meaning["unit"]), String(event["verb"])];
};

const documentIdentity = (
  scope: string,
  revision: number | null = null,
):
  | { readonly kind: "thread" }
  | { readonly kind: "page"; readonly revision: number | null } =>
  scope === "thread" ? { kind: "thread" } : { kind: "page", revision };

export const eventDocument = (event: Readonly<Record<string, unknown>>) => {
  const meaning = event["meaning"] as Readonly<Record<string, unknown>>;
  const rev = Predicate.isNumber(event["revision"]) ? event["revision"] : null;
  return documentIdentity(String(meaning["scope"]), rev);
};

export const isAnswer = (event: Readonly<Record<string, unknown>>): boolean =>
  event["kind"] === "reply" &&
  event["author"] === "agent" &&
  event["responds"] !== undefined &&
  event["responds"] !== null &&
  !Object.hasOwn(event, "failure");

export interface FoldedThread {
  readonly id: string;
  readonly root: EventRecord;
  title: string | null;
  anchor: Readonly<Record<string, unknown>> | null;
  readonly msgs: Array<EventRecord>;
  readonly edits: Array<EventRecord>;
  readonly turns: Array<EventRecord>;
  closings: Array<EventRecord>;
  resolved: EventRecord | null;
  answered_by: EventRecord | null;
  closed_by_user: boolean;
}

export const spokenMessages = (thread: FoldedThread): Array<EventRecord> =>
  thread.msgs.filter((m) => !Object.hasOwn(m, "withdrawn"));

const conversationTurns = (thread: FoldedThread): Array<EventRecord> =>
  spokenMessages(thread).filter((m) => !m["ephemeral"]);

export const exchange = (thread: FoldedThread): Array<EventRecord> =>
  [...conversationTurns(thread), ...thread.edits].sort((a, b) => a.seq - b.seq);

export const turnMessage = (turn: Readonly<Record<string, unknown>>): string =>
  turn["kind"] === "edit" ? String(turn["message"]) : String(turn["id"]);

/** Current content-version id of a folded message: its latest edit id, else its own. */
export const contentVersion = (message: Readonly<Record<string, unknown>>): string => {
  const edited = message["edited"];
  if (Predicate.isObject(edited) && Predicate.isString(edited["id"])) {
    return edited["id"];
  }
  return String(message["id"]);
};

export const isReactionChip = (
  turn: Readonly<Record<string, unknown>>,
  thread: FoldedThread,
): boolean =>
  turn["author"] !== "agent" &&
  Object.hasOwn(turn, "emoji") &&
  turn["id"] !== thread.root["id"];

// --- Undo eligibility (`UndoReading`) ---

export class UndoReading {
  readonly eventsById: ReadonlyMap<string, EventRecord>;
  readonly withdrawn: ReadonlySet<string>;

  constructor(events: ReadonlyArray<EventRecord>, withdrawn?: ReadonlySet<string>) {
    const byId = new Map<string, EventRecord>();
    for (const event of events) {
      if (Predicate.isString(event["id"])) {
        byId.set(event["id"], event);
      }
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
    const targetKind = String(target["kind"]);
    const named = { undoes, target: targetKind };
    if (target["author"] !== "user") {
      return makeFinding("foreign-event", named);
    }
    const targetId = String(target["id"]);
    if (this.withdrawn.has(targetId)) {
      return makeFinding("withdrawn-event", named);
    }
    const undoable = kindsDeclaring("undoable");
    if (!undoable.has(targetKind)) {
      return makeFinding("unundoable", { ...named, undoable: [...undoable].sort() });
    }
    return null;
  }
}

export const undoError = (
  event: Readonly<Record<string, unknown>>,
  events: ReadonlyArray<EventRecord>,
): AdmissionFinding | null => new UndoReading(events).error(event);

// --- Standing withdrawn messages & thread structure ---

const standingWithdrawn = (
  events: ReadonlyArray<EventRecord>,
  withdrawn: ReadonlySet<string>,
): Set<string> => {
  const messageKinds = kindsDeclaring("message");
  const standing = new Set<string>();
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]!;
    if (
      event["kind"] === "task" &&
      Predicate.isObject(event["subject"]) &&
      event["subject"]["kind"] === "thread" &&
      Predicate.isString(event["subject"]["id"])
    ) {
      standing.add(event["subject"]["id"]);
    } else if (
      Predicate.isString(event["kind"]) &&
      messageKinds.has(event["kind"]) &&
      !event["no_reply"] &&
      Predicate.isString(event["parent"]) &&
      Predicate.isString(event["id"]) &&
      (!withdrawn.has(event["id"]) || standing.has(event["id"]))
    ) {
      standing.add(event["parent"]);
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
  const kept = standingWithdrawn(events, withdrawn);
  const out = new Set<string>();
  for (const id of withdrawn) {
    if (!kept.has(id)) out.add(id);
  }
  return out;
};

export interface ThreadStructure {
  readonly ids: ReadonlySet<string>;
  readonly byId: Readonly<Record<string, LfElementRecord>>;
  readonly fragments: ReadonlyMap<string, SourceDocument>;
  readonly messageByWidget: Readonly<Record<string, string>>;
  readonly withdrawn: ReadonlySet<string>;
  readonly holders: Readonly<Record<string, string>>;
  readonly wordedBy: Readonly<Record<string, EventRecord>>;
}

const loggedFragment = (
  event: Readonly<Record<string, unknown>>,
): SourceDocument | null => {
  const kind = event["kind"];
  if (
    (kind === "comment" || kind === "reply" || kind === "edit") &&
    event["author"] === "agent" &&
    Predicate.isString(event["text"])
  ) {
    const markup = drawnMarkup(event["text"]);
    return markup.length > 0 ? parseSourceDocument(markup) : null;
  }
  return null;
};

export const threadStructure = (
  events: ReadonlyArray<EventRecord>,
): ThreadStructure => {
  const withdrawn = withdrawnIds(events);
  const wordedBy: Record<string, EventRecord> = {};
  const holders: Record<string, string> = {};
  const latest = new Map<string, SourceDocument | null>();

  for (const e of events) {
    let message: string;
    if (e["kind"] === "edit") {
      const target = String(e["message"]);
      if (!Object.hasOwn(wordedBy, target)) continue;
      message = target;
    } else if (
      (e["kind"] === "comment" || e["kind"] === "reply") &&
      e["author"] === "agent" &&
      Predicate.isString(e["text"])
    ) {
      message = String(e["id"]);
    } else {
      continue;
    }
    const fragment = loggedFragment(e);
    if (fragment !== null) {
      for (const identity of fragment.ids) {
        if (!Object.hasOwn(holders, identity)) {
          holders[identity] = message;
        }
      }
    }
    if (e["kind"] !== "edit" || !withdrawn.has(String(e["id"]))) {
      wordedBy[message] = e;
      latest.delete(message);
      latest.set(message, fragment);
    }
  }

  const ids = new Set<string>();
  const byId: Record<string, LfElementRecord> = {};
  const fragments = new Map<string, SourceDocument>();
  const messageByWidget: Record<string, string> = {};

  for (const [message, fragment] of latest) {
    if (fragment === null) continue;
    fragments.set(message, fragment);
    for (const id of fragment.ids) ids.add(id);
    for (const [id, rec] of Object.entries(fragment.byId)) {
      byId[id] = rec;
      messageByWidget[id] = message;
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

// --- Retractions, settlements, and `InForce` action liveness ---

export const retractions = (
  events: ReadonlyArray<EventRecord>,
  upto?: number | null,
): Record<string, number> => {
  const at: Record<string, number> = {};
  for (const event of events) {
    if (
      Array.isArray(event["restated"]) &&
      Predicate.isNumber(event["revision"]) &&
      (upto === undefined || upto === null || event["revision"] <= upto)
    ) {
      for (const named of event["restated"]) {
        if (Predicate.isString(named)) {
          at[named] = Math.max(at[named] ?? 0, event["revision"]);
        }
      }
    }
  }
  return at;
};

export const reportSettlements = (
  events: ReadonlyArray<EventRecord>,
  upto?: number | null,
): Record<string, number> => {
  const at: Record<string, number> = {};
  for (const event of events) {
    if (
      event["kind"] === "version" &&
      Predicate.isNumber(event["revision"]) &&
      (upto === undefined || upto === null || event["revision"] <= upto) &&
      Array.isArray(event["settles"])
    ) {
      for (const identity of event["settles"]) {
        if (Predicate.isString(identity)) {
          at[identity] = Math.max(at[identity] ?? 0, event["revision"]);
        }
      }
    }
  }
  return at;
};

export const contents = (
  within: Readonly<Record<string, ReadonlyArray<string>>>,
): Readonly<Record<string, ReadonlyArray<string>>> => {
  const inside = new Map<string, Set<string>>();
  for (const [identity, around] of Object.entries(within)) {
    for (const holder of around) {
      let set = inside.get(holder);
      if (set === undefined) {
        set = new Set();
        inside.set(holder, set);
      }
      set.add(identity);
    }
  }
  const out: Record<string, ReadonlyArray<string>> = {};
  for (const [holder, ids] of inside) {
    out[holder] = [...ids];
  }
  return out;
};

export const unsent = (action: Readonly<Record<string, unknown>>): boolean => {
  const facts = action["facts"];
  return Predicate.isObject(facts) && facts["sent"] === false;
};

const actionRestsOn = (
  event: Readonly<Record<string, unknown>>,
  inside: Readonly<Record<string, ReadonlyArray<string>>>,
): Array<string> => {
  const widget = String(event["widget"]);
  const meaning = event["meaning"] as Readonly<Record<string, unknown>>;
  const state = Predicate.isObject(meaning["state"])
    ? (meaning["state"] as Readonly<Record<string, unknown>>)
    : undefined;
  const sends =
    state !== undefined &&
    meaning["unit"] === widget &&
    !(Boolean(state["record"]) || Boolean(state["decides"]) || unsent(event));
  const held = inside[widget] ?? [];
  const heldSet = new Set(held);
  const seen = new Set<string>([widget]);
  const out = [widget];
  const depends = Array.isArray(meaning["depends"])
    ? (meaning["depends"] as ReadonlyArray<string>)
    : [];
  const named = sends ? held : depends.filter((id) => heldSet.has(id));
  for (const id of named) {
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
};

export const restatedUnder = (
  event: Readonly<Record<string, unknown>>,
  floors: Readonly<Record<string, number>>,
  inside: Readonly<Record<string, ReadonlyArray<string>>>,
): Array<string> => {
  const rev = Predicate.isNumber(event["revision"]) ? event["revision"] : 0;
  return actionRestsOn(event, inside).filter((id) => (floors[id] ?? 0) > rev);
};

export const restatedReading = (
  action: EventRecord,
  restated: ReadonlySet<string>,
): EventRecord | null => {
  const meaning = action["meaning"] as Readonly<Record<string, unknown>>;
  const state = Predicate.isObject(meaning["state"])
    ? (meaning["state"] as Readonly<Record<string, unknown>>)
    : undefined;
  const record =
    state !== undefined && Predicate.isObject(state["record"])
      ? (state["record"] as Readonly<Record<string, unknown>>)
      : undefined;
  if (record?.["kind"] !== "attribute") {
    return null;
  }
  const detail = action["detail"] as Readonly<Record<string, unknown>>;
  const value = detail["value"] as ReadonlyArray<string>;
  if (!value.some((member) => restated.has(member))) {
    return action;
  }
  const { answer: _answer, ...restMeaning } = meaning;
  const facts = action["facts"] as Readonly<Record<string, unknown>>;
  const filterDict = (raw: unknown): Record<string, unknown> => {
    if (!Predicate.isObject(raw)) return {};
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (!restated.has(k)) out[k] = v;
    }
    return out;
  };
  return {
    ...action,
    detail: {
      ...detail,
      value: value.filter((member) => !restated.has(member)),
    },
    meaning: {
      ...restMeaning,
      depends: (meaning["depends"] as ReadonlyArray<string>).filter(
        (id) => !restated.has(id),
      ),
    },
    facts: {
      ...facts,
      says: filterDict(facts["says"]),
      names: filterDict(facts["names"]),
    },
  };
};

const unsentReading = (
  action: EventRecord,
  sent: EventRecord | null,
): EventRecord => {
  const meaning = action["meaning"] as Readonly<Record<string, unknown>>;
  const state = meaning["state"] as Readonly<Record<string, unknown>>;
  const detailSchema = state["detail"] as Readonly<Record<string, unknown>>;
  const properties = Predicate.isObject(detailSchema["properties"])
    ? (detailSchema["properties"] as Readonly<Record<string, unknown>>)
    : {};
  let recordedField: string | undefined;
  for (const [name, schema] of Object.entries(properties)) {
    if (Predicate.isObject(schema) && Object.hasOwn(schema, "propertyNames")) {
      recordedField = name;
      break;
    }
  }
  const sentDetail =
    sent !== null && Predicate.isObject(sent["detail"])
      ? (sent["detail"] as Readonly<Record<string, unknown>>)
      : undefined;
  const told =
    recordedField !== undefined && sentDetail !== undefined
      ? sentDetail[recordedField]
      : undefined;
  if (!Predicate.isObject(told) || recordedField === undefined) {
    return action;
  }
  const actionDetail = action["detail"] as Readonly<Record<string, unknown>>;
  const currentMap = actionDetail[recordedField] as Readonly<Record<string, unknown>>;
  const values: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(currentMap)) {
    if (!Object.hasOwn(told, name) || !deepEqualJson(told[name], value)) {
      values[name] = value;
    }
  }
  return {
    ...action,
    detail: {
      ...actionDetail,
      [recordedField]: values,
    },
  };
};

const deepEqualJson = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => deepEqualJson(v, b[i]));
  }
  if (
    Predicate.isObject(a) &&
    Predicate.isObject(b) &&
    !Array.isArray(a) &&
    !Array.isArray(b)
  ) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return (
      ka.length === kb.length &&
      ka.every((k) => Object.hasOwn(b, k) && deepEqualJson(a[k], b[k]))
    );
  }
  return false;
};

export interface Change {
  readonly coordinate: Coordinate;
  readonly before: EventRecord | null;
  readonly after: EventRecord | null;
}

const mapLast = <V>(map: Map<string, V> | undefined): V | null => {
  if (map === undefined || map.size === 0) return null;
  let last: V | null = null;
  for (const value of map.values()) last = value;
  return last;
};

/**
 * Single authoritative walk of which actions stand in force at each
 * `(widget, unit, verb)` coordinate (`events.InForce`).
 */
export class InForce {
  readonly inside: Readonly<Record<string, ReadonlyArray<string>>>;
  readonly floors: Record<string, number> = {};
  private readonly at = new Map<string, Map<string, EventRecord>>();
  private readonly coordByKey = new Map<string, Coordinate>();
  private readonly coordOfId = new Map<string, string>();
  private readonly resting = new Map<string, Set<string>>();
  private readonly sent = new Map<string, Map<string, EventRecord>>();

  constructor(within: Readonly<Record<string, ReadonlyArray<string>>>) {
    this.inside = contents(within);
  }

  has(identity: string): boolean {
    return this.coordOfId.has(identity);
  }

  winner(coordinate: Coordinate): EventRecord | null {
    return mapLast(this.at.get(coordinateKey(coordinate)));
  }

  winners(): Map<
    string,
    { readonly coordinate: Coordinate; readonly event: EventRecord }
  > {
    const result = new Map<
      string,
      { readonly coordinate: Coordinate; readonly event: EventRecord }
    >();
    for (const [key, actions] of this.at) {
      const last = mapLast(actions);
      if (last !== null) {
        result.set(key, { coordinate: this.coordByKey.get(key)!, event: last });
      }
    }
    return result;
  }

  standing(): Record<string, EventRecord> {
    const result: Record<string, EventRecord> = {};
    for (const [identity, key] of this.coordOfId) {
      const action = this.at.get(key)?.get(identity);
      if (action !== undefined) {
        result[identity] = action;
      }
    }
    return result;
  }

  step(event: EventRecord): Array<Change> {
    if (event["kind"] === "action") return this.admit(event);
    if (event["kind"] === "undo") return this.withdraw(String(event["undoes"]));
    if (Array.isArray(event["restated"])) return this.restate(event);
    return [];
  }

  private admit(action: EventRecord): Array<Change> {
    const id = String(action["id"]);
    const widget = String(action["widget"]);
    if (!unsent(action)) {
      let widgetSent = this.sent.get(widget);
      if (widgetSent === undefined) {
        widgetSent = new Map();
        this.sent.set(widget, widgetSent);
      }
      widgetSent.set(id, action);
    }
    const restatedList = restatedUnder(action, this.floors, this.inside);
    const reading =
      restatedList.length > 0 ? this.reading(action, new Set(restatedList)) : action;
    if (reading === null) return [];

    const coordinate = eventCoordinate(action);
    const key = coordinateKey(coordinate);
    const before = mapLast(this.at.get(key));
    let bucket = this.at.get(key);
    if (bucket === undefined) {
      bucket = new Map();
      this.at.set(key, bucket);
      this.coordByKey.set(key, coordinate);
    }
    bucket.set(id, reading);
    this.coordOfId.set(id, key);
    for (const identity of actionRestsOn(reading, this.inside)) {
      let set = this.resting.get(identity);
      if (set === undefined) {
        set = new Set();
        this.resting.set(identity, set);
      }
      set.add(id);
    }
    return [{ coordinate, before, after: reading }];
  }

  private reading(
    action: EventRecord,
    restated: ReadonlySet<string>,
  ): EventRecord | null {
    const widget = String(action["widget"]);
    if (restated.size === 1 && restated.has(widget) && unsent(action)) {
      const lastSent = mapLast(this.sent.get(widget));
      if (lastSent === null || lastSent.seq < action.seq) {
        return unsentReading(action, lastSent);
      }
    }
    return restatedReading(action, restated);
  }

  private withdraw(identity: string): Array<Change> {
    const key = this.coordOfId.get(identity);
    if (key === undefined) return [];
    const coordinate = this.coordByKey.get(key)!;
    const before = mapLast(this.at.get(key));
    this.remove(identity);
    this.sent.get(coordinate[0])?.delete(identity);
    const after = mapLast(this.at.get(key));
    return after !== before ? [{ coordinate, before, after }] : [];
  }

  private restate(activating: EventRecord): Array<Change> {
    const revision = Number(activating["revision"]);
    const hit = new Map<string, Map<string, Set<string>>>();
    for (const identity of activating["restated"] as ReadonlyArray<string>) {
      this.floors[identity] = Math.max(this.floors[identity] ?? 0, revision);
      const restingIds = this.resting.get(identity);
      if (restingIds === undefined) continue;
      for (const actionId of restingIds) {
        const key = this.coordOfId.get(actionId);
        if (key === undefined) continue;
        const current = this.at.get(key)?.get(actionId);
        if (current !== undefined && Number(current["revision"]) < revision) {
          let coordHits = hit.get(key);
          if (coordHits === undefined) {
            coordHits = new Map();
            hit.set(key, coordHits);
          }
          let idSet = coordHits.get(actionId);
          if (idSet === undefined) {
            idSet = new Set();
            coordHits.set(actionId, idSet);
          }
          idSet.add(identity);
        }
      }
    }
    const changes: Array<Change> = [];
    for (const [key, reached] of hit) {
      const coordinate = this.coordByKey.get(key)!;
      const bucket = this.at.get(key)!;
      const before = mapLast(bucket);
      for (const [actionId, ids] of reached) {
        const action = bucket.get(actionId);
        if (action === undefined) continue;
        const reading = this.reading(action, ids);
        if (reading === null) {
          this.remove(actionId);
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
        changes.push({ coordinate, before, after });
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

const resumes = (reply: EventRecord): boolean =>
  !(
    Object.hasOwn(reply, "failure") ||
    Boolean(reply["ephemeral"]) ||
    Boolean(reply["unannounced"]) ||
    Boolean(reply["no_reply"]) ||
    (Object.hasOwn(reply, "emoji") && reply["author"] !== "agent")
  );

const usersResolve = (closing: EventRecord): boolean =>
  closing["kind"] === "resolve" && closing["author"] === "user";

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
        reopening = entry.event["kind"] === "reopen" ? entry.event : null;
      } else if (
        reopening === null ||
        (reopening["author"] === "agent" && entry.event["author"] !== "agent")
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
        const entries = this.held.get(thread.id);
        if (entries !== undefined) {
          for (let i = entries.length - 1; i >= 0; i--) {
            if (entries[i]!.id === identity) entries.splice(i, 1);
          }
        }
      }
    }
    for (const [thread, event, closes] of put) {
      let entries = this.held.get(thread.id);
      if (entries === undefined) {
        entries = [];
        this.held.set(thread.id, entries);
      }
      const place = Predicate.isNumber(event.seq) ? event.seq : Infinity;
      const entry: ClosureEntry = {
        place,
        id: String(event["id"]),
        closes,
        event,
      };
      // Stable insort_right by `place`.
      let lo = 0;
      let hi = entries.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (entries[mid]!.place <= place) lo = mid + 1;
        else hi = mid;
      }
      entries.splice(lo, 0, entry);
      this.threadByEvent.set(entry.id, thread);
    }
  }
}

const inHistory = (event: EventRecord, messages: ReadonlySet<string>): boolean => {
  const kind = String(event["kind"]);
  if (messages.has(kind)) return !event["ephemeral"];
  return kind === "undo" || (kind === "edit" && event["author"] !== "agent");
};

const SAID_FIELDS: ReadonlySet<string> = new Set([
  "text",
  "emoji",
  "drawing",
  "suggestion",
]);

const rewritten = (
  message: EventRecord,
  edit: EventRecord,
): Record<string, unknown> => ({
  text: edit["text"],
  edited: {
    id: edit["id"],
    seq: edit.seq,
    ts: edit["ts"],
    was: message["text"],
  },
});

const messageReading = (
  event: EventRecord,
  undo: EventRecord | undefined,
): Record<string, unknown> & { readonly seq: number } => {
  if (undo === undefined) {
    return { ...event };
  }
  const kept: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(event)) {
    if (!SAID_FIELDS.has(key)) kept[key] = value;
  }
  const was = Predicate.isString(event["emoji"])
    ? event["emoji"]
    : Predicate.isString(event["text"])
      ? event["text"]
      : "";
  return {
    ...kept,
    seq: event.seq,
    text: "",
    withdrawn: { id: undo["id"], ts: undo["ts"], was },
  };
};

export const buildThreads = (
  events: ReadonlyArray<EventRecord>,
  within: Readonly<Record<string, ReadonlyArray<string>>>,
  structure?: ThreadStructure,
): Record<string, FoldedThread> => {
  const struct = structure ?? threadStructure(events);
  const withdrawn = struct.withdrawn;
  const messageKinds = kindsDeclaring("message");
  const standing = standingWithdrawn(events, withdrawn);
  const undos = new Map<string, EventRecord>();
  for (const e of events) {
    if (Predicate.isString(e["undoes"]) && standing.has(e["undoes"])) {
      undos.set(e["undoes"], e);
    }
  }

  const inForce = new InForce(within);
  const closures = new ClosureHistory();
  const threads: Record<string, FoldedThread> = {};
  const threadFor = new Map<string, FoldedThread>();
  const messages = new Map<
    string,
    Record<string, unknown> & { readonly seq: number }
  >();
  const saidIn = new Map<string, FoldedThread>();
  const rewrites = new Map<string, Array<string>>();
  const withdrawnSoFar = new Set<string>();

  for (const e of events) {
    const kind = String(e["kind"]);
    const id = String(e["id"]);
    const home =
      kind === "undo"
        ? saidIn.get(String(e["undoes"]))
        : threadFor.get(
            Predicate.isString(e["parent"])
              ? e["parent"]
              : Predicate.isString(e["message"])
                ? e["message"]
                : "",
          );
    if (home !== undefined && inHistory(e, messageKinds)) {
      home.turns.push(e);
      saidIn.set(id, home);
    }

    const put: Array<readonly [FoldedThread, EventRecord, boolean]> = [];
    const out: Array<string> = [];
    if (kind === "undo") {
      const undoes = String(e["undoes"]);
      withdrawnSoFar.add(undoes);
      out.push(undoes, ...(rewrites.get(undoes) ?? []));
    }
    for (const change of inForce.step(e)) {
      if (change.before !== null) {
        out.push(String(change.before["id"]));
      }
      const action = change.after;
      if (action === null) continue;
      const meaning = action["meaning"] as Readonly<Record<string, unknown>>;
      const answerThread = Predicate.isString(meaning["answer"])
        ? threads[meaning["answer"]]
        : undefined;
      if (answerThread !== undefined) {
        put.push([answerThread, action, true]);
      }
      const holdingMsg = struct.messageByWidget[String(action["widget"])];
      const widgetThread =
        holdingMsg !== undefined ? threadFor.get(holdingMsg) : undefined;
      if (widgetThread !== undefined) {
        widgetThread.turns.push(action === e ? action : { ...action, seq: e.seq });
        saidIn.set(String(action["id"]), widgetThread);
      }
    }

    if (kind === "resolve" || kind === "reopen") {
      const thread = threadFor.get(String(e["thread"]));
      if (thread !== undefined) {
        put.push([thread, e, kind === "resolve"]);
      }
    } else if (kind === "reply" && resumes(e)) {
      const thread = threadFor.get(String(e["parent"]));
      if (thread !== undefined) {
        put.push([thread, e, false]);
      }
    } else if (
      kind === "edit" &&
      e["author"] !== "agent" &&
      !withdrawnSoFar.has(String(e["message"]))
    ) {
      const msgId = String(e["message"]);
      const thread = threadFor.get(msgId);
      if (thread !== undefined) {
        put.push([thread, e, false]);
        let list = rewrites.get(msgId);
        if (list === undefined) {
          list = [];
          rewrites.set(msgId, list);
        }
        list.push(id);
      }
    }
    closures.step(put, out);

    if (Predicate.isObject(e["moved"])) {
      for (const [movedId, anchor] of Object.entries(
        e["moved"] as Readonly<Record<string, unknown>>,
      )) {
        const thread = threads[movedId];
        if (thread !== undefined) {
          thread.anchor = Predicate.isObject(anchor)
            ? (anchor as Readonly<Record<string, unknown>>)
            : null;
        }
      }
    }

    if (withdrawn.has(id) && !standing.has(id)) {
      if (kind === "reply" && Predicate.isString(e["parent"])) {
        const parentThread = threadFor.get(e["parent"]);
        if (parentThread !== undefined) {
          threadFor.set(id, parentThread);
        }
      }
      continue;
    }

    if (kind === "comment") {
      const message = messageReading(e, undos.get(id));
      messages.set(id, message);
      const thread: FoldedThread = {
        id,
        root: message,
        title: Predicate.isString(e["title"]) ? e["title"] : null,
        anchor: Predicate.isObject(message["anchor"])
          ? (message["anchor"] as Readonly<Record<string, unknown>>)
          : null,
        msgs: [message],
        edits: [],
        turns: [],
        closings: [],
        resolved: null,
        answered_by: null,
        closed_by_user: false,
      };
      threads[id] = thread;
      threadFor.set(id, thread);
      if (inHistory(e, messageKinds)) {
        thread.turns.push(e);
        saidIn.set(id, thread);
      }
      continue;
    }

    if (kind === "thread_title") {
      const thread = threads[String(e["thread"])];
      if (thread !== undefined && Predicate.isString(e["title"])) {
        thread.title = e["title"];
      }
      continue;
    }

    if (kind === "edit") {
      const msgId = String(e["message"]);
      const message = messages.get(msgId);
      if (message !== undefined && !Object.hasOwn(message, "withdrawn")) {
        if (e["author"] !== "agent") {
          const thread = threadFor.get(msgId)!;
          thread.edits.push({ ...e, was: message["text"] });
        }
        Object.assign(message, rewritten(message, e));
      }
      continue;
    }

    if (kind === "reply") {
      const thread = threadFor.get(String(e["parent"]));
      if (thread === undefined) continue;
      threadFor.set(id, thread);
      if (e["no_reply"]) {
        if (thread.title === null && Predicate.isString(e["title"])) {
          thread.title = e["title"];
        }
        continue;
      }
      const message = messageReading(e, undos.get(id));
      messages.set(id, message);
      thread.msgs.push(message);
      if (Object.hasOwn(message, "withdrawn")) continue;
      if (thread.title === null && Predicate.isString(e["title"])) {
        thread.title = e["title"];
      }
      if (Object.hasOwn(e, "anchor")) {
        thread.anchor = Predicate.isObject(e["anchor"])
          ? (e["anchor"] as Readonly<Record<string, unknown>>)
          : null;
      }
    }
  }

  for (const thread of Object.values(threads)) {
    thread.resolved = closures.standing(thread);
    thread.answered_by = closures.answering(thread);
    thread.closed_by_user = closures.sinceOpen(thread).some(usersResolve);
    thread.closings = closures.closings(thread);
  }
  return threads;
};

// --- Active summaries, progress completions, settlement, unlined ---

export interface ActiveSummary {
  readonly id: string;
  readonly seq: number;
  readonly from: string;
  readonly through: string;
  readonly covers: ReadonlyArray<string>;
  readonly text: string;
  readonly label?: string;
}

interface HeapItem {
  readonly negSeq: number;
  readonly end: number;
}

const heapPush = (heap: Array<HeapItem>, item: HeapItem): void => {
  heap.push(item);
  let i = heap.length - 1;
  while (i > 0) {
    const parent = (i - 1) >> 1;
    const p = heap[parent]!;
    if (p.negSeq < item.negSeq || (p.negSeq === item.negSeq && p.end <= item.end)) {
      break;
    }
    heap[i] = p;
    i = parent;
  }
  heap[i] = item;
};

const heapPop = (heap: Array<HeapItem>): void => {
  const last = heap.pop();
  if (heap.length === 0 || last === undefined) return;
  let i = 0;
  const n = heap.length;
  while (true) {
    const left = 2 * i + 1;
    const right = left + 1;
    let smallest = i;
    const cur = smallest === i ? last : heap[smallest]!;
    if (
      left < n &&
      (heap[left]!.negSeq < cur.negSeq ||
        (heap[left]!.negSeq === cur.negSeq && heap[left]!.end < cur.end))
    ) {
      smallest = left;
    }
    const best = smallest === i ? last : heap[smallest]!;
    if (
      right < n &&
      (heap[right]!.negSeq < best.negSeq ||
        (heap[right]!.negSeq === best.negSeq && heap[right]!.end < best.end))
    ) {
      smallest = right;
    }
    if (smallest === i) break;
    heap[i] = heap[smallest]!;
    i = smallest;
  }
  heap[i] = last;
};

const threadSummaries = (
  thread: FoldedThread,
  summaries: ReadonlyArray<EventRecord>,
): Array<ActiveSummary> => {
  if (summaries.length === 0) return [];
  const messageIds = thread.msgs.map((m) => String(m["id"]));
  const positions = new Map<string, number>();
  for (let i = 0; i < messageIds.length; i++) {
    positions.set(messageIds[i]!, i);
  }
  const ordered = [...summaries].sort(
    (a, b) =>
      (positions.get(String(a["from"])) ?? -1) -
      (positions.get(String(b["from"])) ?? -1),
  );
  const covering: Array<HeapItem> = [];
  const kept: Array<readonly [number, number, EventRecord]> = [];
  for (const event of ordered) {
    const start = positions.get(String(event["from"]));
    const end = positions.get(String(event["through"]));
    if (start === undefined || end === undefined) continue;
    while (covering.length > 0 && covering[0]!.end < start) {
      heapPop(covering);
    }
    heapPush(covering, { negSeq: -event.seq, end });
    if (-covering[0]!.negSeq !== event.seq) continue;
    if (kept.length > 0 && kept[kept.length - 1]![1] >= start) {
      kept.pop();
    }
    kept.push([start, end, event]);
  }
  return kept.map(([start, end, event]) => ({
    id: String(event["id"]),
    seq: event.seq,
    from: String(event["from"]),
    through: String(event["through"]),
    covers: messageIds.slice(start, end + 1),
    text: String(event["text"]),
    ...(Predicate.isString(event["label"]) ? { label: event["label"] } : {}),
  }));
};

export const activeSummaries = (
  events: ReadonlyArray<EventRecord>,
  threads: Readonly<Record<string, FoldedThread>>,
): Record<string, Array<ActiveSummary>> => {
  const written = new Map<string, Array<EventRecord>>();
  for (const event of events) {
    if (event["kind"] === "summary") {
      const tid = String(event["thread"]);
      if (Object.hasOwn(threads, tid)) {
        let list = written.get(tid);
        if (list === undefined) {
          list = [];
          written.set(tid, list);
        }
        list.push(event);
      }
    }
  }
  const result: Record<string, Array<ActiveSummary>> = {};
  for (const [threadId, thread] of Object.entries(threads)) {
    result[threadId] = threadSummaries(thread, written.get(threadId) ?? []);
  }
  return result;
};

export const progressCompletions = (
  thread: FoldedThread,
): Record<string, EventRecord> => {
  let pending: string | null = null;
  let spokenAfter: Array<string> = [];
  const completed: Record<string, EventRecord> = {};
  const timeline = [
    ...spokenMessages(thread),
    ...thread.turns.filter((turn) => Boolean(turn["no_reply"])),
  ].sort((a, b) => a.seq - b.seq);

  for (const message of timeline) {
    if (message["author"] !== "agent") {
      if (pending !== null) spokenAfter.push(pending);
      pending = null;
      continue;
    }
    if (pending !== null) {
      completed[pending] = message;
    }
    if (message["ephemeral"]) {
      pending = String(message["id"]);
      continue;
    }
    for (const step of spokenAfter) {
      completed[step] = message;
    }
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
  readonly places: Readonly<Record<string, number>>;
}

export const settle = (thread: FoldedThread): Settled => {
  const settled: Array<Settlement> = [];
  const waiting = new Map<string, EventRecord>();
  const places: Record<string, number> = {};
  const rewrites = new Map<string, Array<string>>();

  for (const turn of thread.turns) {
    if (Object.hasOwn(turn, "undoes")) {
      const gone = String(turn["undoes"]);
      const ids = [gone, ...(rewrites.get(gone) ?? [])];
      rewrites.delete(gone);
      for (const identity of ids) {
        waiting.delete(identity);
      }
    } else if (turn["author"] !== "agent") {
      const id = String(turn["id"]);
      if (waiting.has(id)) {
        waiting.delete(id);
      } else if (turn["kind"] === "edit") {
        const msgId = String(turn["message"]);
        let list = rewrites.get(msgId);
        if (list === undefined) {
          list = [];
          rewrites.set(msgId, list);
        }
        list.push(id);
      }
      waiting.set(id, turn);
      places[id] = turn.seq;
    } else {
      const responds = turn["responds"];
      if (Predicate.isString(responds) && Object.hasOwn(places, responds)) {
        const cutoff = places[responds]!;
        const taken: Array<EventRecord> = [];
        while (waiting.size > 0) {
          const firstKey = waiting.keys().next().value as string;
          if (places[firstKey]! > cutoff) break;
          taken.push(waiting.get(firstKey)!);
          waiting.delete(firstKey);
        }
        if (taken.length > 0) {
          settled.push({ answer: turn, turns: taken });
        }
      }
    }
  }
  return { settlements: settled, waiting: [...waiting.values()], places };
};

const unansweredUpdates = (thread: FoldedThread): Array<EventRecord> => {
  const waiting = new Set(settle(thread).waiting.map((t) => String(t["id"])));
  return exchange(thread).filter(
    (message) => message["author"] !== "agent" && waiting.has(String(message["id"])),
  );
};

export const unansweredAgentTurn = (thread: FoldedThread): EventRecord | null => {
  const owed = unansweredUpdates(thread);
  return owed.length > 0 ? owed[owed.length - 1]! : null;
};

export const updatesToAnswer = (thread: FoldedThread): Array<EventRecord> =>
  thread.answered_by !== null ? [] : unansweredUpdates(thread);

export const unlined = (thread: FoldedThread, through?: number): Array<EventRecord> => {
  if (thread.resolved !== null) return [];
  const waiting = unansweredUpdates(thread).filter(
    (turn) => through === undefined || turn.seq <= through,
  );
  if (waiting.length === 0 || waiting.every((turn) => isReactionChip(turn, thread))) {
    return [];
  }
  const oldestSeq = waiting[0]!.seq;
  for (const message of spokenMessages(thread)) {
    if (message["author"] !== "agent") continue;
    const edited = message["edited"];
    const editSeq =
      Predicate.isObject(edited) && Predicate.isNumber(edited["seq"])
        ? edited["seq"]
        : 0;
    const seqs = through === undefined ? [message.seq, editSeq] : [message.seq];
    for (const said of seqs) {
      if (oldestSeq < said && (through === undefined || said <= through)) {
        return [];
      }
    }
  }
  return waiting;
};

export const threadOutlet = (thread: FoldedThread): string | null => {
  const anchor = thread.anchor;
  if (thread.root["about"] || anchor === null) return null;
  const keys = Object.keys(anchor);
  if (keys.length !== 1 || keys[0] !== "element") return null;
  return Predicate.isString(anchor["element"]) ? anchor["element"] : null;
};

// --- Thread identity, memberships, subjects, and sampling (`thread_context.py`) ---

export const threadNames = (
  events: ReadonlyArray<EventRecord>,
): Record<string, string> => {
  const names: Record<string, string> = {};
  for (const e of events) {
    if (e["kind"] === "comment") {
      const id = String(e["id"]);
      names[id] = id;
    } else if (e["kind"] === "reply") {
      const parent = String(e["parent"]);
      const parentThread = names[parent];
      if (parentThread !== undefined) {
        names[String(e["id"])] = parentThread;
      }
    }
  }
  return names;
};

export const threadWidgets = (
  structure: ThreadStructure,
  names: Readonly<Record<string, string>>,
): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [widget, message] of Object.entries(structure.messageByWidget)) {
    const thread = names[message];
    if (thread !== undefined) {
      out[widget] = thread;
    }
  }
  return out;
};

export const eventThreads = (
  event: Readonly<Record<string, unknown>>,
  names: Readonly<Record<string, string>>,
  widgets: Readonly<Record<string, string>>,
): Array<string> => {
  const kind = String(event["kind"]);
  let named: Array<string | undefined>;
  if (kindsDeclaring("message").has(kind)) {
    named = [names[String(event["id"])]];
  } else if (kind === "edit") {
    named = [names[String(event["message"])]];
  } else if (
    kind === "summary" ||
    kind === "thread_title" ||
    kind === "resolve" ||
    kind === "reopen"
  ) {
    named = [Predicate.isString(event["thread"]) ? event["thread"] : undefined];
  } else if (kind === "action") {
    const meaning = Predicate.isObject(event["meaning"])
      ? (event["meaning"] as Readonly<Record<string, unknown>>)
      : undefined;
    named = [
      widgets[String(event["widget"])],
      meaning !== undefined && Predicate.isString(meaning["answer"])
        ? meaning["answer"]
        : undefined,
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
  names: Readonly<Record<string, string>>,
  widgets: Readonly<Record<string, string>>,
  within: Readonly<Record<string, ReadonlyArray<string>>>,
): Record<string, Array<string>> => {
  const memberships: Record<string, Array<string>> = {};
  const inForce = new InForce(within);
  for (const event of events) {
    const id = String(event["id"]);
    const named =
      event["kind"] === "undo"
        ? [...(memberships[String(event["undoes"])] ?? [])]
        : eventThreads(event, names, widgets);
    for (const change of inForce.step(event)) {
      for (const winner of [change.before, change.after]) {
        if (winner === null) continue;
        const meaning = winner["meaning"] as Readonly<Record<string, unknown>>;
        if (Predicate.isString(meaning["answer"]) && meaning["answer"].length > 0) {
          named.push(meaning["answer"]);
        }
      }
    }
    memberships[id] = [...new Set(named)];
  }
  return memberships;
};

export const idSubject = (
  events: ReadonlyArray<EventRecord>,
  pageWidgets: ReadonlySet<string>,
  threadByWidget: Readonly<Record<string, string>>,
  within: Readonly<Record<string, ReadonlyArray<string>>>,
  name: string,
  precomputedNames?: Readonly<Record<string, string>>,
): { readonly kind: "widget" | "thread"; readonly id: string } | null => {
  if (pageWidgets.has(name)) {
    return { kind: "widget", id: name };
  }
  const names = precomputedNames ?? threadNames(events);
  let thread = names[name] ?? threadByWidget[name];
  if (thread === undefined) {
    const event = events.find((e) => e["id"] === name);
    if (event === undefined) return null;
    if (Predicate.isString(event["widget"]) && pageWidgets.has(event["widget"])) {
      return { kind: "widget", id: event["widget"] };
    }
    const named = Predicate.isString(event["undoes"])
      ? event["undoes"]
      : Predicate.isObject(event["subject"]) &&
          Predicate.isString(event["subject"]["id"])
        ? event["subject"]["id"]
        : undefined;
    if (named !== undefined) {
      return idSubject(events, pageWidgets, threadByWidget, within, named, names);
    }
    const memberships = threadMemberships(events, names, threadByWidget, within);
    thread = memberships[name]?.[0];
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
    if (
      event["kind"] === "action" &&
      intersectsSelected(memberships[String(event["id"])])
    ) {
      coordinates.add(coordinateKey(eventCoordinate(event)));
    }
  }

  const walk = new InForce(within);
  const withdrawn = new Set<string>();
  for (const event of events) {
    if (event["kind"] === "undo" && walk.has(String(event["undoes"]))) {
      withdrawn.add(String(event["undoes"]));
    }
    walk.step(event);
  }
  const standing = walk.standing();
  const kept = new Set<string>([...Object.keys(standing), ...withdrawn]);
  const copied = new Map<string, Readonly<Record<string, unknown>>>();

  for (const event of events) {
    const kind = String(event["kind"]);
    const id = String(event["id"]);
    if (kind === "action" && !kept.has(id)) continue;
    const include =
      kind !== "version" &&
      (kind === "undo"
        ? copied.has(String(event["undoes"]))
        : intersectsSelected(memberships[id]) ||
          (kind === "action" &&
            coordinates.has(coordinateKey(eventCoordinate(event)))));
    if (include) {
      copied.set(id, standing[id] ?? event);
    } else if (Predicate.isObject(event["moved"])) {
      const moved = event["moved"] as Readonly<Record<string, unknown>>;
      const pickedMoved: Record<string, unknown> = {};
      let hasMoved = false;
      for (const [tid, anchor] of Object.entries(moved)) {
        if (selected.has(tid)) {
          pickedMoved[tid] = anchor;
          hasMoved = true;
        }
      }
      if (hasMoved) {
        copied.set(id, {
          id: event["id"],
          ts: event["ts"],
          revision: event["revision"],
          moved: pickedMoved,
          kind: "activation",
          author: "page",
          attention: false,
        });
      }
    }
  }

  const OMIT = new Set(["seq", "activation", "replaced", "restated"]);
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
