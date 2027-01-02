/**
 * Declaration-driven state projection, position ranking, retirement outcomes,
 * and replaced-revision records.
 *
 * Imports `authoredRank` and `byRank` directly from `browser/runtime/shared/rank.ts`.
 * Pure TypeScript functions with zero I/O, zero Effect, and zero global caches.
 */
import { Equal, Predicate } from "effect";
import { foldedRecordValue, givesAnswer } from "../../browser/runtime/shared/question";
import { authoredRank, byRank, rankAt } from "../../browser/runtime/shared/rank";
import { SUGGESTION } from "../../browser/runtime/shared/suggestion";
import { getOrInsert } from "../platform/util";
import { dataDocumentReadings, mergeDataDocumentReadings } from "../source/data";
import type { LfElementRecord, SourceDocument } from "../source/html";
import {
  EMPTY_SPOKEN,
  type Passages,
  type Spoken,
  enclosingOf,
  pagePassages,
} from "../source/passages";
import { type SourceReading, createSourceReading } from "../source/reading";
import {
  type ComposedRegistry,
  type RecordSpec,
  type StateDefinition,
  type VerbSpec,
  clears,
  composedElements,
  elementDeclaration,
  sameStateOperation,
  stateDefinition,
  stateSpecs,
} from "../source/registry";
import { schemaError } from "../source/schema";
import { type EventMap, type EventRecord } from "./events";
import {
  type Coordinate,
  InForce,
  type ThreadStructure,
  coordinateKey,
  eventCoordinate,
  pickedMembers,
  retractions,
  threadNames,
  threadWidgets,
} from "./threads";

const NO_RECORD = Symbol("NO_RECORD");

export type WidgetEvent = EventMap["action"];

export interface ProjectedEntry {
  readonly coordinate: Coordinate;
  readonly event: WidgetEvent;
  readonly spec: VerbSpec;
}

export class StateProjection {
  readonly actions: ReadonlyMap<string, ProjectedEntry>;
  readonly classified: ReadonlyMap<string, ProjectedEntry>;
  readonly inForce: ReadonlyMap<string, EventMap["action"]>;
  readonly ranks: ReadonlyMap<string, string>;
  /** The user's latest actions that this layer's declarations no longer take. */
  readonly stopped: ReadonlyArray<EventMap["action"]>;
  /** The user's latest moves into a place, and picks of a member, that this document no
   *  longer holds, each as the log has it. */
  readonly unplaced: ReadonlyArray<EventMap["action"]>;

  private _actionsByOwner?: Map<string, Array<ProjectedEntry>>;
  private _actionsByUnit?: Map<string, Array<ProjectedEntry>>;

  constructor(params: {
    readonly actions: ReadonlyMap<string, ProjectedEntry>;
    readonly classified: ReadonlyMap<string, ProjectedEntry>;
    readonly inForce: ReadonlyMap<string, EventMap["action"]>;
    readonly ranks?: ReadonlyMap<string, string>;
    readonly stopped?: ReadonlyArray<EventMap["action"]>;
    readonly unplaced?: ReadonlyArray<EventMap["action"]>;
  }) {
    this.actions = params.actions;
    this.classified = params.classified;
    this.inForce = params.inForce;
    this.ranks = params.ranks ?? new Map();
    this.stopped = params.stopped ?? [];
    this.unplaced = params.unplaced ?? [];
  }

  /** Standing actions by owning widget. */
  get actionsByOwner(): ReadonlyMap<string, ReadonlyArray<ProjectedEntry>> {
    return (this._actionsByOwner ??= Map.groupBy(
      this.actions.values(),
      (entry) => entry.coordinate[0],
    ));
  }

  get actionsByUnit(): ReadonlyMap<string, ReadonlyArray<ProjectedEntry>> {
    return (this._actionsByUnit ??= Map.groupBy(
      this.actions.values(),
      (entry) => entry.coordinate[1],
    ));
  }
}

export interface PageReading {
  readonly reading: SourceReading;
  readonly revision: number;
  readonly events: ReadonlyArray<EventRecord>;
  readonly projection: StateProjection;
  readonly document: SourceDocument;
  readonly registry: ComposedRegistry;
  readonly spoken: ReadonlyMap<string, Spoken>;
  readonly within: ReadonlyMap<string, ReadonlyArray<string>>;
  readonly floors: ReadonlyMap<string, number>;
  readonly loggedWords: LoggedWords;
  readonly passages: () => Passages;
}

export interface ThreadMarkupReading {
  readonly structure: ThreadStructure;
  readonly spoken: ReadonlyMap<string, Spoken>;
  readonly threadByName: ReadonlyMap<string, string>;
  readonly threadByWidget: ReadonlyMap<string, string>;
  readonly projection: StateProjection;
  readonly byId: ReadonlyMap<string, LfElementRecord>;
  readonly elements: ReadonlyArray<LfElementRecord>;
  readonly subjectThread: (
    subject: Readonly<{ readonly kind: string; readonly id?: unknown }>,
  ) => string | null;
}

export const stateProjection = (
  events: ReadonlyArray<EventRecord>,
  byId: ReadonlyMap<string, LfElementRecord>,
  spoken: ReadonlyMap<string, Spoken>,
  registry: ComposedRegistry,
  upto: number | null,
): StateProjection => {
  const classified = new Map<string, ProjectedEntry>();
  const inForce = new InForce(enclosingOf(spoken));
  const definitions = new Map<string, readonly [VerbSpec, StateDefinition] | null>();
  const ranks = new Map<string, string>();
  let live = 0;

  for (const event of events) {
    const rev = event.revision ?? 0;
    if (event.replaced !== undefined) live = rev;
    if (upto !== null && rev > upto) continue;

    if (event.replaced?.ranks !== undefined) {
      for (const [moveId, rank] of Object.entries(event.replaced.ranks)) {
        ranks.set(moveId, rank);
      }
    }
    // Its rank in the revision live as it arrived, which can be later than `upto`.
    if (
      event.kind === "action" &&
      event.meaning.rank !== undefined &&
      (upto === null || live <= upto)
    ) {
      ranks.set(event.id, event.meaning.rank);
    }

    if (event.kind !== "action") {
      inForce.step(event);
      continue;
    }

    const rec = byId.get(event.widget);
    if (rec === undefined) continue;

    inForce.step(event);

    const verbKey = `${event.widget}\0${event.verb}`;
    let definition = definitions.get(verbKey);
    if (definition === undefined) {
      const regEntry = elementDeclaration(registry, rec.tag);
      const spec = regEntry?.verbs?.[event.verb] ?? null;
      definition =
        spec === null || regEntry === undefined
          ? null
          : [spec, stateDefinition(rec.tag, regEntry, spec)];
      definitions.set(verbKey, definition);
    }
    if (definition === null) continue;

    const [spec, current] = definition;
    const recordedState = event.meaning.state;
    if (!sameStateOperation(recordedState, current)) continue;
    const recordedDetail = recordedState?.detail;
    if (
      !Equal.equals(recordedDetail, current.detail) &&
      !clears(elementDeclaration(registry, rec.tag)!, event) &&
      schemaError(current.detail, event.detail) !== null
    ) {
      continue;
    }

    const coordinate = eventCoordinate(event);
    classified.set(event.id, { coordinate, event, spec });
  }

  // A move stands only while the document holds both what moved and where to.
  let orders: AuthoredOrders | undefined;
  const ordered = ({ event, spec }: ProjectedEntry) =>
    (orders ??= new AuthoredOrders(byId, registry)).of(event.widget, spec.record!);
  const stands = (identity: string): boolean => {
    const entry = classified.get(identity);
    if (entry?.spec.record?.kind !== "position") return entry !== undefined;
    const order = ordered(entry);
    const from = byId.get(entry.coordinate[1])?.holder?.attrs.id ?? "";
    return order.has(from) && order.has(String(entry.event.detail["value"]));
  };

  // An action this document no longer takes leaves nothing standing at its
  // coordinate rather than reviving an earlier action the user replaced.
  const standingReversed: Array<readonly [string, EventMap["action"]]> = [];
  const refusedCoords = new Set<string>();
  const allStanding = [...inForce.standing().entries()];
  for (let i = allStanding.length - 1; i >= 0; i--) {
    const [identity, action] = allStanding[i]!;
    const key = coordinateKey(eventCoordinate(action));
    if (!stands(identity)) {
      refusedCoords.add(key);
    } else if (!refusedCoords.has(key)) {
      standingReversed.push([identity, action]);
    }
  }
  standingReversed.reverse();
  const standing = new Map<string, EventMap["action"]>(standingReversed);

  const actions = new Map<string, ProjectedEntry>();
  const stopped: Array<EventMap["action"]> = [];
  const unplaced: Array<EventMap["action"]> = [];
  for (const [key, { coordinate, event: winner }] of inForce.winners()) {
    const cls = classified.get(winner.id);
    if (cls === undefined) stopped.push(winner);
    else if (standing.has(winner.id)) {
      actions.set(key, { coordinate, event: winner, spec: cls.spec });
      const held = inForce.inside.get(winner.widget);
      if (held !== undefined && pickedMembers(cls.event).some((id) => !held.has(id))) {
        unplaced.push(cls.event);
      }
    } else if (!ordered(cls).has(String(winner.detail["value"]))) {
      unplaced.push(winner);
    }
  }

  return new StateProjection({
    actions,
    classified,
    inForce: standing,
    ranks,
    stopped,
    unplaced,
  });
};

export const threadMarkupReading = (
  events: ReadonlyArray<EventRecord>,
  registry: ComposedRegistry,
  structure: ThreadStructure,
): ThreadMarkupReading => {
  const byName = threadNames(events);
  const spoken = new Map<string, Spoken>();
  for (const fragment of structure.fragments.values()) {
    for (const [id, said] of createSourceReading(fragment, registry).spoken) {
      spoken.set(id, said);
    }
  }
  const byWidget = threadWidgets(structure, byName);
  const projection = stateProjection(events, structure.byId, spoken, registry, null);
  const elements: Array<LfElementRecord> = [];
  for (const fragment of structure.fragments.values()) {
    for (const rec of fragment.lfElements) elements.push(rec);
  }
  return {
    structure,
    spoken,
    threadByName: byName,
    threadByWidget: byWidget,
    projection,
    byId: structure.byId,
    elements,
    subjectThread: (subject) => {
      if (subject.kind === "thread" && Predicate.isString(subject.id)) {
        return subject.id;
      }
      if (subject.kind === "widget" && Predicate.isString(subject.id)) {
        return byWidget.get(subject.id) ?? null;
      }
      return null;
    },
  };
};

export const projectedActionHolders = (
  projection: StateProjection,
  byId: ReadonlyMap<string, LfElementRecord>,
  registry: ComposedRegistry,
): Map<string, LfElementRecord> => {
  const holders = new Map<string, LfElementRecord>();
  for (const [unit, unitRec] of byId) {
    for (const { event, spec } of projection.actionsByUnit.get(unit) ?? []) {
      if (spec.record?.kind !== "position") continue;
      const target = byId.get(String(event.detail["value"]));
      if (target === undefined) continue;
      const holder =
        elementDeclaration(registry, target.tag) !== undefined ? target : target.holder;
      const permitted = elementDeclaration(registry, unitRec.tag)?.owners ?? [];
      if (holder !== null && permitted.includes(holder.tag)) {
        holders.set(unit, holder);
      }
    }
  }
  return holders;
};

export const recordedOwner = (
  unit: string,
  record: Readonly<{ readonly kind: string; readonly attr?: string | undefined }>,
  byId: ReadonlyMap<string, LfElementRecord>,
  registry: ComposedRegistry,
  holders?: ReadonlyMap<string, LfElementRecord>,
): string | null => {
  let node: LfElementRecord | null | undefined = byId.get(unit);
  while (node !== undefined && node !== null) {
    const nodeId: string | undefined = node.attrs.id;
    node = (nodeId !== undefined ? holders?.get(nodeId) : undefined) ?? node.holder;
    if (node === null || node === undefined) break;
    const entry = elementDeclaration(registry, node.tag);
    if (entry !== undefined) {
      const matches = stateSpecs(entry).some(
        ([, spec]) =>
          spec.record?.kind === record.kind &&
          ("attr" in spec.record ? spec.record.attr : undefined) === record.attr,
      );
      if (matches) return node.attrs.id ?? null;
    }
  }
  return null;
};

export const containerOwner = (
  container: string,
  byId: ReadonlyMap<string, LfElementRecord>,
  registry: ComposedRegistry,
  holders?: ReadonlyMap<string, LfElementRecord>,
): string | null => {
  const node = byId.get(container);
  if (node !== undefined) {
    const entry = elementDeclaration(registry, node.tag);
    if (
      entry !== undefined &&
      stateSpecs(entry).some(([, spec]) => spec.record?.kind === "position")
    ) {
      return container;
    }
  }
  return recordedOwner(container, { kind: "position" }, byId, registry, holders);
};

export const attributeMarks = (
  byId: ReadonlyMap<string, LfElementRecord>,
  spoken: ReadonlyMap<string, Spoken>,
  registry: ComposedRegistry,
): Map<string, Map<string, Array<string>>> => {
  const declared = new Set<string>();
  for (const [, entry] of composedElements(registry)) {
    for (const [, spec] of stateSpecs(entry)) {
      if (spec.record?.kind === "attribute") {
        declared.add(spec.record.attr);
      }
    }
  }

  const marks = new Map<string, Map<string, Array<string>>>();
  for (const [oid, orec] of byId) {
    for (const attr of declared) {
      if (!Object.hasOwn(orec.attrs, attr)) continue;
      const owner = recordedOwner(oid, { kind: "attribute", attr }, byId, registry);
      if (owner === null) continue;
      const within = (spoken.get(oid) ?? EMPTY_SPOKEN).within;
      if (within.slice(0, -1).includes(owner)) {
        const byOwner = getOrInsert(marks, attr, () => new Map());
        getOrInsert(byOwner, owner, () => []).push(oid);
      }
    }
  }
  for (const owners of marks.values()) {
    for (const ids of owners.values()) ids.sort();
  }
  return marks;
};

export const markupValue = (
  unit: string,
  spec: VerbSpec,
  byId: ReadonlyMap<string, LfElementRecord>,
  marks: ReadonlyMap<string, ReadonlyMap<string, ReadonlyArray<string>>>,
): unknown => {
  const record = spec.record;
  if (record === undefined) return NO_RECORD;
  if (record.kind === "position") return byId.get(unit)?.holder?.attrs.id;
  if (record.kind === "attribute") {
    return [...(marks.get(record.attr!)?.get(unit) ?? [])];
  }
  const rec = byId.get(unit);
  if (record.kind === "value") {
    return rec !== undefined && record.attr !== undefined
      ? (rec.attrs[record.attr] ?? null)
      : null;
  }
  return rec !== undefined ? rec.body : "";
};

const EMPTY_ORDERS: ReadonlyMap<string, ReadonlyArray<string>> = new Map();

export class AuthoredOrders {
  private readonly orders = new Map<string, Map<string, Array<string>>>();

  constructor(byId: ReadonlyMap<string, LfElementRecord>, registry: ComposedRegistry) {
    const withinTags = new Set<string>();
    for (const [, entry] of composedElements(registry)) {
      for (const [, spec] of stateSpecs(entry)) {
        if (spec.record?.kind === "position") {
          withinTags.add(spec.record.within);
        }
      }
    }

    const containers = new Map<string, readonly [LfElementRecord, string]>();
    for (const [cid, rec] of byId) {
      if (!withinTags.has(rec.tag)) continue;
      const owner = containerOwner(cid, byId, registry);
      if (owner !== null) containers.set(cid, [rec, owner]);
    }

    for (const [cid, [rec, owner]] of containers) {
      getOrInsert(this.orders, `${owner}\0${rec.tag}`, () => new Map()).set(cid, []);
    }

    for (const [uid, rec] of byId) {
      const holder = rec.holder;
      const holderId = holder?.attrs.id;
      const held = holderId !== undefined ? containers.get(holderId) : undefined;
      if (held !== undefined && held[0] === holder && holderId !== undefined) {
        this.orders.get(`${held[1]}\0${holder.tag}`)!.get(holderId)!.push(uid);
      }
    }
  }

  static read(reading: SourceReading): AuthoredOrders {
    return new AuthoredOrders(reading.document.byId, reading.registry);
  }

  of(
    owner: string,
    record: RecordSpec | Readonly<{ readonly within?: string | undefined }>,
  ): ReadonlyMap<string, ReadonlyArray<string>> {
    const within = "within" in record ? (record.within ?? "") : "";
    return this.orders.get(`${owner}\0${within}`) ?? EMPTY_ORDERS;
  }
}

const compareRankPair = (
  aRank: string,
  aUnit: string,
  bRank: string,
  bUnit: string,
): number => {
  if (aRank !== bRank) return aRank < bRank ? -1 : 1;
  return aUnit < bUnit ? -1 : aUnit > bUnit ? 1 : 0;
};

export const translatedRanks = (
  previous: PageReading,
  current: SourceReading,
): Map<string, string> => {
  const projection = previous.projection;
  const thenOrders = AuthoredOrders.read(previous.reading);
  const nowOrders = AuthoredOrders.read(current);

  const placed = new Map<string, Set<string>>();
  for (const { coordinate, spec } of projection.actions.values()) {
    const [owner, unit, verb] = coordinate;
    if (spec.record?.kind !== "position") continue;
    getOrInsert(placed, `${owner}\0${verb}`, () => new Set()).add(unit);
  }

  const standing = new Map<
    string,
    {
      readonly owner: string;
      readonly verb: string;
      readonly record: RecordSpec;
      readonly into: Map<string, Array<WidgetEvent>>;
    }
  >();
  for (const identity of projection.inForce.keys()) {
    const cls = projection.classified.get(identity);
    if (cls === undefined || cls.spec.record?.kind !== "position") continue;
    const event = cls.event;
    const key = `${event.widget}\0${event.verb}`;
    const group = getOrInsert(standing, key, () => ({
      owner: event.widget,
      verb: event.verb,
      record: cls.spec.record!,
      into: new Map(),
    }));
    const dest = String(event.detail["value"]);
    getOrInsert(group.into, dest, () => []).push(event);
  }

  const ranks = new Map<string, string>();
  for (const [key, { owner, record, into }] of standing) {
    const before = thenOrders.of(owner, record);
    const after = nowOrders.of(owner, record);
    const moved = placed.get(key) ?? new Set<string>();

    for (const [container, events] of into) {
      const units = after.get(container);
      if (units === undefined) continue;
      const beforeUnits = before.get(container) ?? units;
      if (
        beforeUnits.length === units.length &&
        beforeUnits.every((u, i) => u === units[i])
      ) {
        continue;
      }
      const kept = new Map<string, number>();
      for (let i = 0; i < units.length; i++) {
        const unit = units[i]!;
        if (!moved.has(unit)) kept.set(unit, i);
      }
      const anchors: Array<readonly [string, string]> = [];
      for (let i = 0; i < beforeUnits.length; i++) {
        const unit = beforeUnits[i]!;
        if (kept.has(unit)) anchors.push([authoredRank(i), unit]);
      }
      const sortedMoves = events
        .map((event) => ({
          rank: projection.ranks.get(event.id) ?? String(event.detail["rank"]),
          unit: event.meaning.unit,
          seq: event.seq,
          id: event.id,
        }))
        .sort(
          (a, b) =>
            compareRankPair(a.rank, a.unit, b.rank, b.unit) ||
            a.seq - b.seq ||
            (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
        );

      let at = 0;
      let behind: string | null = null;
      let count = 0;
      for (const move of sortedMoves) {
        while (
          at < anchors.length &&
          compareRankPair(anchors[at]![0], anchors[at]![1], move.rank, move.unit) < 0
        ) {
          behind = anchors[at]![1];
          count = 0;
          at += 1;
        }
        const floor = behind === null ? "" : authoredRank(kept.get(behind)!);
        ranks.set(move.id, `${floor}0${authoredRank(count)}`);
        count += 1;
      }
    }
  }
  return ranks;
};

/** The units in each of a position verb's containers, in order, and each unit's rank. */
const rankedPositions = (
  owner: string,
  verb: string,
  record: RecordSpec,
  orders: AuthoredOrders,
  projection: StateProjection,
) => {
  const order = orders.of(owner, record);
  // Null-prototype map for `byRank` so element ids like "constructor" never collide.
  const ranks = Object.create(null) as Record<string, string>;
  const where = new Map<string, string>();
  for (const [container, units] of order) {
    for (let i = 0; i < units.length; i++) {
      const unit = units[i]!;
      ranks[unit] = authoredRank(i);
      where.set(unit, container);
    }
  }
  for (const { coordinate, event } of projection.actionsByOwner.get(owner) ?? []) {
    const [, unit, action] = coordinate;
    if (action !== verb) continue;
    const destination = String(event.detail["value"]);
    where.set(unit, destination);
    ranks[unit] = projection.ranks.get(event.id) ?? String(event.detail["rank"]);
  }
  const placed = new Map<string, Array<string>>();
  for (const container of order.keys()) placed.set(container, []);
  for (const [unit, container] of where) placed.get(container)!.push(unit);
  const cmp = byRank(ranks);
  for (const units of placed.values()) units.sort(cmp);
  return { placed, ranks };
};

export const foldedPositions = (
  ...read: Parameters<typeof rankedPositions>
): Map<string, Array<string>> => rankedPositions(...read).placed;

/**
 * The rank on `now` of a move made on `then`, a revision since replaced: after the
 * nearest unit above it there that the container still holds, or first. Undefined where
 * the widget no longer has that container.
 */
export const lateRank = (
  { widget, verb, detail, meaning: { unit } }: WidgetEvent,
  record: RecordSpec,
  then: PageReading,
  now: PageReading,
): string | undefined => {
  const container = String(detail["value"]);
  const [was, is] = [then, now].map((page) =>
    rankedPositions(
      widget,
      verb,
      record,
      AuthoredOrders.read(page.reading),
      page.projection,
    ),
  );
  const units = is!.placed.get(container)?.filter((id) => id !== unit);
  if (units === undefined) return undefined;
  const order = byRank({ ...was!.ranks, [unit]: String(detail["rank"]) });
  const above = was!.placed
    .get(container)!
    .findLast((id) => order(id, unit) < 0 && units.includes(id));
  const index = above === undefined ? 0 : units.indexOf(above) + 1;
  return rankAt(
    { value: { [container]: units }, ranks: is!.ranks },
    container,
    index,
    unit,
  );
};

export const foldedValue = (event: WidgetEvent, spec: VerbSpec): unknown =>
  spec.record === undefined ? NO_RECORD : foldedRecordValue(event.detail, spec.record);

export const rewrittenBodies = (
  actions: ReadonlyMap<string, ProjectedEntry>,
): Map<string, readonly [string, string]> => {
  const out = new Map<string, readonly [string, string]>();
  for (const { coordinate, event, spec } of actions.values()) {
    if (spec.record?.kind === "body" && givesAnswer(event.detail)) {
      out.set(coordinate[1], [event.verb, String(event.detail["value"])]);
    }
    // A change accepted in the user's own words says those.
    if (event.meaning.state?.origin === SUGGESTION && event.detail["wording"]) {
      out.set(coordinate[0], [event.verb, String(event.detail["wording"])]);
    }
  }
  return out;
};

export const retirementOutcomes = (
  actions: ReadonlyMap<string, ProjectedEntry>,
): Map<string, string> => {
  const out = new Map<string, string>();
  for (const { coordinate, event } of actions.values()) {
    if (event.meaning.state?.origin === SUGGESTION && givesAnswer(event.detail)) {
      out.set(coordinate[0], String(event.detail["outcome"]));
    }
  }
  return out;
};

export interface LoggedWords {
  readonly decided: Map<string, string>;
  readonly rewrites: Map<string, readonly [string, string]>;
}

export const loggedWords = (projection: StateProjection): LoggedWords => ({
  decided: retirementOutcomes(projection.actions),
  rewrites: rewrittenBodies(projection.actions),
});

export const recordMembers = (
  record: Readonly<{ readonly kind: string; readonly attr?: string | undefined }>,
  projection: StateProjection,
  byId: ReadonlyMap<string, LfElementRecord>,
  registry: ComposedRegistry,
): Map<string, Set<string>> => {
  const holders = projectedActionHolders(projection, byId, registry);
  const members = new Map<string, Set<string>>();
  for (const oid of byId.keys()) {
    const owner = recordedOwner(oid, record, byId, registry, holders);
    if (owner !== null) {
      getOrInsert(members, owner, () => new Set()).add(oid);
    }
  }
  return members;
};

export const pageReading = (
  reading: SourceReading,
  events: ReadonlyArray<EventRecord>,
  revision: number,
): PageReading => {
  const projection = stateProjection(
    events,
    reading.document.byId,
    reading.spoken,
    reading.registry,
    revision,
  );
  return {
    reading,
    revision,
    events,
    projection,
    document: reading.document,
    registry: reading.registry,
    spoken: reading.spoken,
    within: reading.within,
    get floors(): ReadonlyMap<string, number> {
      return retractions(events, revision);
    },
    get loggedWords(): LoggedWords {
      return loggedWords(projection);
    },
    passages: () => {
      const lw = loggedWords(projection);
      return pagePassages(reading.document, reading.registry, {
        decided: lw.decided,
        rewrites: lw.rewrites,
        popoversOpen: true,
      });
    },
  };
};

// --- Replaced revisions ---

export interface ReplacedRecord {
  readonly asked: ReadonlyArray<string>;
  readonly ids: ReadonlyArray<string>;
  readonly bindings: Readonly<Record<string, string>>;
  readonly ranks: Readonly<Record<string, string>>;
}

export const replaced = (
  previous: PageReading,
  current: SourceReading,
): ReplacedRecord => {
  const bindingsOf = ({ document, registry }: PageReading | SourceReading) =>
    mergeDataDocumentReadings(dataDocumentReadings(document, "index.html", registry))
      .bindings;
  const kept = bindingsOf(current);
  const prevBindings = bindingsOf(previous);
  const droppedBindings: Record<string, string> = {};
  for (const source of [...prevBindings.keys()].sort()) {
    if (!kept.has(source)) droppedBindings[source] = prevBindings.get(source)!;
  }
  return {
    asked: [...previous.reading.asks].filter((id) => !current.asks.has(id)).sort(),
    ids: [...previous.document.ids]
      .filter((id) => !current.document.ids.has(id))
      .sort(),
    bindings: droppedBindings,
    ranks: Object.fromEntries(translatedRanks(previous, current)),
  };
};

export const onceAsked = (
  events: ReadonlyArray<EventRecord>,
  revision: number | null = null,
): Set<string> => {
  const out = new Set<string>();
  for (const event of events) {
    if (event.replaced === undefined || event.revision === undefined) continue;
    if (revision !== null && event.revision > revision) continue;
    for (const widget of event.replaced.asked) out.add(widget);
  }
  return out;
};

export const replacedBindings = (
  events: ReadonlyArray<EventRecord>,
): Map<string, string> => {
  const out = new Map<string, string>();
  for (const event of events) {
    if (event.replaced === undefined) continue;
    for (const [source, contract] of Object.entries(event.replaced.bindings)) {
      out.set(source, contract);
    }
  }
  return out;
};
