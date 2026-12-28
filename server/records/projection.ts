/**
 * Declaration-driven state projection, position ranking, retirement outcomes,
 * and replaced-revision records.
 *
 * Imports `authoredRank` and `byRank` directly from `browser/runtime/lib/rank.ts`.
 * Pure TypeScript functions with zero I/O, zero Effect, and zero global caches.
 */
import { Equal, Predicate } from "effect";
import { authoredRank, byRank } from "../../browser/runtime/lib/rank";
import { SUGGESTION } from "../../browser/runtime/lib/suggestion";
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
  composedElements,
  elementDeclaration,
  eventSpec,
  sameStateOperation,
  stateDefinition,
  stateSpecs,
} from "../source/registry";
import { schemaError } from "../source/schema";
import { type EventMap, type EventRecord, agentName, getOrInsert } from "./events";
import {
  type Coordinate,
  InForce,
  type ThreadStructure,
  coordinateKey,
  eventCoordinate,
  reportSettlements,
  retractions,
  threadNames,
  threadWidgets,
} from "./threads";

const NO_RECORD = Symbol("NO_RECORD");

export type WidgetEvent = EventMap["action"] | EventMap["report"];

export interface ProjectedEntry {
  readonly coordinate: Coordinate;
  readonly event: WidgetEvent;
  readonly spec: VerbSpec;
}

export class StateProjection {
  readonly actions: ReadonlyMap<string, ProjectedEntry>;
  readonly reports: ReadonlyMap<string, ReadonlyArray<ProjectedEntry>>;
  readonly desired: ReadonlyMap<string, ProjectedEntry>;
  readonly reportSettlements: ReadonlyMap<string, number>;
  readonly classified: ReadonlyMap<string, ProjectedEntry>;
  readonly inForce: ReadonlyMap<string, EventMap["action"]>;
  readonly ranks: ReadonlyMap<string, string>;
  readonly unsent: ReadonlyArray<EventMap["action"]>;
  /** The user's latest actions that this layer's declarations no longer take. */
  readonly stopped: ReadonlyArray<EventMap["action"]>;

  private _actionsByOwner?: Map<string, Array<ProjectedEntry>>;
  private _desiredByOwner?: Map<string, Array<ProjectedEntry>>;
  private _desiredByUnit?: Map<string, Array<ProjectedEntry>>;

  constructor(params: {
    readonly actions: ReadonlyMap<string, ProjectedEntry>;
    readonly reports: ReadonlyMap<string, ReadonlyArray<ProjectedEntry>>;
    readonly desired: ReadonlyMap<string, ProjectedEntry>;
    readonly reportSettlements: ReadonlyMap<string, number>;
    readonly classified: ReadonlyMap<string, ProjectedEntry>;
    readonly inForce: ReadonlyMap<string, EventMap["action"]>;
    readonly ranks?: ReadonlyMap<string, string>;
    readonly unsent?: ReadonlyArray<EventMap["action"]>;
    readonly stopped?: ReadonlyArray<EventMap["action"]>;
  }) {
    this.actions = params.actions;
    this.reports = params.reports;
    this.desired = params.desired;
    this.reportSettlements = params.reportSettlements;
    this.classified = params.classified;
    this.inForce = params.inForce;
    this.ranks = params.ranks ?? new Map();
    this.unsent = params.unsent ?? [];
    this.stopped = params.stopped ?? [];
  }

  /** Standing actions by owning widget. */
  get actionsByOwner(): ReadonlyMap<string, ReadonlyArray<ProjectedEntry>> {
    return (this._actionsByOwner ??= Map.groupBy(
      this.actions.values(),
      (entry) => entry.coordinate[0],
    ));
  }

  get desiredByOwner(): ReadonlyMap<string, ReadonlyArray<ProjectedEntry>> {
    return (this._desiredByOwner ??= Map.groupBy(
      this.desired.values(),
      (entry) => entry.coordinate[0],
    ));
  }

  get desiredByUnit(): ReadonlyMap<string, ReadonlyArray<ProjectedEntry>> {
    return (this._desiredByUnit ??= Map.groupBy(
      this.desired.values(),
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

export interface CanonicalReport {
  readonly id: string;
  readonly target: { readonly kind: "widget"; readonly id: string };
  readonly source: "report";
  readonly verb: string;
  readonly detail: Readonly<Record<string, unknown>>;
  readonly text: unknown;
  readonly ts: string;
  readonly revision: number;
  readonly seq: number;
  readonly agent: string | null;
  readonly session: string | null;
  readonly disposition: "effective" | "outranked" | "settled";
}

export const canonicalReports = (
  projection: StateProjection | null,
): Array<CanonicalReport> => {
  if (projection === null) return [];
  const unsettled = new Set<string>();
  for (const entries of projection.reports.values()) {
    for (const entry of entries) unsettled.add(entry.event.id);
  }
  const effective = new Set<string>();
  for (const entry of projection.desired.values()) {
    if (entry.event.kind === "report") effective.add(entry.event.id);
  }
  const reports: Array<CanonicalReport> = [];
  for (const { event } of projection.classified.values()) {
    if (event.kind !== "report") continue;
    reports.push({
      id: event.id,
      target: { kind: "widget", id: event.widget },
      source: "report",
      verb: event.verb,
      detail: event.detail,
      text: event.detail["text"] ?? null,
      ts: event.ts,
      revision: event.revision,
      seq: event.seq,
      agent: agentName(event),
      session: event.session ?? null,
      disposition: effective.has(event.id)
        ? "effective"
        : unsettled.has(event.id)
          ? "outranked"
          : "settled",
    });
  }
  return reports.sort((a, b) => a.seq - b.seq);
};

export const stateProjection = (
  events: ReadonlyArray<EventRecord>,
  byId: ReadonlyMap<string, LfElementRecord>,
  spoken: ReadonlyMap<string, Spoken>,
  registry: ComposedRegistry,
  upto: number | null,
): StateProjection => {
  const settled = reportSettlements(events, upto);
  const reports = new Map<string, Array<ProjectedEntry>>();
  const settlementVersions = new Map<string, number>();
  const classified = new Map<string, ProjectedEntry>();
  const inForce = new InForce(enclosingOf(spoken));
  const definitions = new Map<string, readonly [VerbSpec, StateDefinition] | null>();
  const ranks = new Map<string, string>();

  for (const event of events) {
    const rev = event.revision ?? 0;
    if (upto !== null && rev > upto) continue;

    if (event.replaced?.ranks !== undefined) {
      for (const [moveId, rank] of Object.entries(event.replaced.ranks)) {
        ranks.set(moveId, rank);
      }
    }

    if (event.kind !== "action" && event.kind !== "report") {
      inForce.step(event);
      continue;
    }

    const rec = byId.get(event.widget);
    if (rec === undefined) continue;

    if (event.kind === "action") {
      inForce.step(event);
    }

    const verbKey = `${event.widget}\0${event.kind}\0${event.verb}`;
    let definition = definitions.get(verbKey);
    if (definition === undefined) {
      const regEntry = elementDeclaration(registry, rec.tag);
      const spec = regEntry !== undefined ? eventSpec(regEntry, event) : null;
      definition =
        spec === null || regEntry === undefined
          ? null
          : [
              spec,
              stateDefinition(rec.tag, regEntry, spec, { attrs: rec.attrs, registry }),
            ];
      definitions.set(verbKey, definition);
    }
    if (definition === null) continue;

    const [spec, current] = definition;
    const recordedState = event.meaning.state;
    if (!sameStateOperation(recordedState, current)) continue;
    const recordedDetail = recordedState?.detail;
    if (
      !Equal.equals(recordedDetail, current.detail) &&
      schemaError(current.detail, event.detail) !== null
    ) {
      continue;
    }

    const coordinate = eventCoordinate(event);
    const key = coordinateKey(coordinate);
    const entry: ProjectedEntry = { coordinate, event, spec };
    classified.set(event.id, entry);

    if (event.kind === "action") {
      continue;
    }
    const settledAt = settled.get(event.id);
    if (settledAt !== undefined) {
      settlementVersions.set(
        key,
        Math.max(settlementVersions.get(key) ?? 0, settledAt),
      );
    } else {
      getOrInsert(reports, key, () => []).push(entry);
    }
  }

  // An action this document no longer takes leaves nothing standing at its
  // coordinate rather than reviving an earlier action the user replaced.
  const standingReversed: Array<readonly [string, EventMap["action"]]> = [];
  const refusedCoords = new Set<string>();
  const allStanding = [...inForce.standing().entries()];
  for (let i = allStanding.length - 1; i >= 0; i--) {
    const [identity, action] = allStanding[i]!;
    const key = coordinateKey(eventCoordinate(action));
    if (!classified.has(identity)) {
      refusedCoords.add(key);
    } else if (!refusedCoords.has(key)) {
      standingReversed.push([identity, action]);
    }
  }
  standingReversed.reverse();
  const standing = new Map<string, EventMap["action"]>(standingReversed);

  const actions = new Map<string, ProjectedEntry>();
  const stopped: Array<EventMap["action"]> = [];
  for (const [key, { coordinate, event: winner }] of inForce.winners()) {
    if (!classified.has(winner.id)) stopped.push(winner);
    if (!standing.has(winner.id)) continue;
    const cls = classified.get(winner.id);
    if (cls !== undefined) {
      actions.set(key, { coordinate, event: winner, spec: cls.spec });
    }
  }

  const desired = new Map<string, ProjectedEntry>();
  for (const [key, entries] of reports) {
    desired.set(key, entries[entries.length - 1]!);
  }
  for (const [key, entry] of actions) {
    desired.set(key, entry);
  }

  return new StateProjection({
    actions,
    reports,
    desired,
    reportSettlements: settlementVersions,
    classified,
    inForce: standing,
    ranks,
    unsent: inForce.unsent().filter((action) => classified.has(action.id)),
    stopped,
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
    for (const { event, spec } of projection.desiredByUnit.get(unit) ?? []) {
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
  for (const { coordinate, event, spec } of projection.actions.values()) {
    const [owner, unit, verb] = coordinate;
    if (spec.record?.kind !== "position") continue;
    const dest = String(event.detail["value"]);
    if (thenOrders.of(owner, spec.record).has(dest)) {
      getOrInsert(placed, `${owner}\0${verb}`, () => new Set()).add(unit);
    }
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

export const foldedPositions = (
  owner: string,
  verb: string,
  record: RecordSpec,
  orders: AuthoredOrders,
  projection: StateProjection,
): Map<string, Array<string>> => {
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
  for (const { coordinate, event } of projection.desiredByOwner.get(owner) ?? []) {
    const [, unit, action] = coordinate;
    if (action !== verb) continue;
    const destination = String(event.detail["value"]);
    if (!order.has(destination) || !where.has(unit)) continue;
    where.set(unit, destination);
    ranks[unit] = projection.ranks.get(event.id) ?? String(event.detail["rank"]);
  }
  const placed = new Map<string, Array<string>>();
  for (const container of order.keys()) placed.set(container, []);
  for (const [unit, container] of where) placed.get(container)!.push(unit);
  const cmp = byRank(ranks);
  for (const units of placed.values()) units.sort(cmp);
  return placed;
};

export const foldedValue = (event: WidgetEvent, spec: VerbSpec): unknown => {
  const record = spec.record;
  if (record === undefined) return NO_RECORD;
  const value = event.detail["value"];
  if (record.kind === "attribute" && Array.isArray(value)) {
    return [...(value as ReadonlyArray<string>)].sort();
  }
  return value;
};

const isEmptyValue = (value: unknown): boolean => {
  if (value === "") return true;
  if (Array.isArray(value)) return value.length === 0;
  if (Predicate.isObject(value)) return Object.keys(value).length === 0;
  return false;
};

export const questionValue = (
  owner: string,
  verb: string,
  spec: VerbSpec,
  byId: ReadonlyMap<string, LfElementRecord>,
  marks: ReadonlyMap<string, ReadonlyMap<string, ReadonlyArray<string>>>,
  orders: AuthoredOrders,
  projection: StateProjection,
  answered = false,
): readonly [unknown, boolean] => {
  const record = spec.record;
  const actions = (projection.actionsByOwner.get(owner) ?? []).filter(
    (entry) => entry.coordinate[2] === verb,
  );

  let value: unknown;
  if (spec.unit === "widget") {
    const held = projection.actions.get(coordinateKey([owner, owner, verb]));
    value =
      held !== undefined
        ? record !== undefined
          ? foldedValue(held.event, held.spec)
          : held.event.detail
        : markupValue(owner, spec, byId, marks);
  } else if (record?.kind === "position") {
    value = Object.fromEntries(
      foldedPositions(owner, verb, record, orders, projection),
    );
  } else {
    const sorted = [...actions].sort((a, b) => {
      const ua = a.coordinate[1];
      const ub = b.coordinate[1];
      return ua < ub ? -1 : ua > ub ? 1 : 0;
    });
    value = Object.fromEntries(
      sorted.map((held) => [
        held.coordinate[1],
        record !== undefined ? foldedValue(held.event, held.spec) : held.event.detail,
      ]),
    );
  }

  const present =
    value !== NO_RECORD &&
    value !== null &&
    (!isEmptyValue(value) || answered || actions.length > 0);
  return [value !== NO_RECORD ? value : null, present];
};

export const rewrittenBodies = (
  actions: ReadonlyMap<string, ProjectedEntry>,
): Map<string, readonly [string, string]> => {
  const out = new Map<string, readonly [string, string]>();
  for (const { coordinate, event, spec } of actions.values()) {
    if (spec.record?.kind === "body") {
      out.set(coordinate[1], [event.verb, String(event.detail["value"])]);
    }
  }
  return out;
};

export const retirementOutcomes = (
  actions: ReadonlyMap<string, ProjectedEntry>,
): Map<string, string> => {
  const out = new Map<string, string>();
  for (const { coordinate, event } of actions.values()) {
    if (event.meaning.state?.origin === SUGGESTION) {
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
  const restated = retractions(events, revision);
  const out = new Set<string>();
  for (const event of events) {
    if (event.replaced === undefined || event.revision === undefined) continue;
    if (revision !== null && event.revision > revision) continue;
    for (const widget of event.replaced.asked) {
      if (event.revision > (restated.get(widget) ?? 0)) out.add(widget);
    }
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
