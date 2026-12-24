/**
 * Declaration-driven state projection, position ranking, retirement outcomes,
 * and replaced-revision records (`src/leaf/log/projection.py`,
 * `src/leaf/log/replaced_revisions.py`).
 *
 * Imports `authoredRank` and `byRank` directly from `browser/runtime/lib/rank.ts`.
 * Pure TypeScript functions with zero I/O, zero Effect, and zero global caches.
 */
import { Predicate } from "effect";
import { authoredRank, byRank } from "../../browser/runtime/lib/rank";
import type { LfElementRecord, SourceDocument } from "../source/html";
import {
  EMPTY_SPOKEN,
  type Passages,
  type Spoken,
  enclosingOf,
  pagePassages,
} from "../source/passages";
import {
  type SourceReading,
  createSourceReading,
  dataDocumentBindings,
} from "../source/reading";
import {
  type RecordSpec,
  type RegistryObject,
  type VerbSpec,
  decides,
  eventSpec,
  sameStateDefinition,
  sameStateOperation,
  stateDefinition,
  stateSpecs,
  verbWriters,
} from "../source/registry";
import { type JsonSchema, schemaError } from "../source/schema";
import { type EventRecord, agentName } from "./events";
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

export const NO_RECORD = Symbol("NO_RECORD");

export interface ProjectedEntry {
  readonly coordinate: Coordinate;
  readonly event: EventRecord;
  readonly spec: VerbSpec;
}

export class StateProjection {
  readonly actions: ReadonlyMap<string, ProjectedEntry>;
  readonly reports: ReadonlyMap<string, ReadonlyArray<ProjectedEntry>>;
  readonly desired: ReadonlyMap<string, ProjectedEntry>;
  readonly reportSettlements: ReadonlyMap<string, number>;
  readonly classified: ReadonlyMap<string, ProjectedEntry>;
  readonly inForce: Readonly<Record<string, EventRecord>>;
  readonly ranks: Readonly<Record<string, string>>;

  private _actionsByOwner?: Map<string, Map<string, ProjectedEntry>>;
  private _desiredByOwner?: Map<string, Array<ProjectedEntry>>;
  private _desiredByUnit?: Map<string, Array<ProjectedEntry>>;

  constructor(params: {
    readonly actions: ReadonlyMap<string, ProjectedEntry>;
    readonly reports: ReadonlyMap<string, ReadonlyArray<ProjectedEntry>>;
    readonly desired: ReadonlyMap<string, ProjectedEntry>;
    readonly reportSettlements: ReadonlyMap<string, number>;
    readonly classified: ReadonlyMap<string, ProjectedEntry>;
    readonly inForce: Readonly<Record<string, EventRecord>>;
    readonly ranks?: Readonly<Record<string, string>>;
  }) {
    this.actions = params.actions;
    this.reports = params.reports;
    this.desired = params.desired;
    this.reportSettlements = params.reportSettlements;
    this.classified = params.classified;
    this.inForce = params.inForce;
    this.ranks = params.ranks ?? {};
  }

  get actionsByOwner(): ReadonlyMap<string, ReadonlyMap<string, ProjectedEntry>> {
    if (this._actionsByOwner === undefined) {
      const index = new Map<string, Map<string, ProjectedEntry>>();
      for (const [key, held] of this.actions) {
        const owner = held.coordinate[0];
        let map = index.get(owner);
        if (map === undefined) {
          map = new Map();
          index.set(owner, map);
        }
        map.set(key, held);
      }
      this._actionsByOwner = index;
    }
    return this._actionsByOwner;
  }

  get desiredByOwner(): ReadonlyMap<string, ReadonlyArray<ProjectedEntry>> {
    if (this._desiredByOwner === undefined) {
      const index = new Map<string, Array<ProjectedEntry>>();
      for (const entry of this.desired.values()) {
        const owner = entry.coordinate[0];
        let list = index.get(owner);
        if (list === undefined) {
          list = [];
          index.set(owner, list);
        }
        list.push(entry);
      }
      this._desiredByOwner = index;
    }
    return this._desiredByOwner;
  }

  get desiredByUnit(): ReadonlyMap<string, ReadonlyArray<ProjectedEntry>> {
    if (this._desiredByUnit === undefined) {
      const index = new Map<string, Array<ProjectedEntry>>();
      for (const entry of this.desired.values()) {
        const unit = entry.coordinate[1];
        let list = index.get(unit);
        if (list === undefined) {
          list = [];
          index.set(unit, list);
        }
        list.push(entry);
      }
      this._desiredByUnit = index;
    }
    return this._desiredByUnit;
  }
}

export interface PageReading {
  readonly reading: SourceReading;
  readonly revision: number;
  readonly events: ReadonlyArray<EventRecord>;
  readonly projection: StateProjection;
  readonly document: SourceDocument;
  readonly registry: RegistryObject;
  readonly spoken: Readonly<Record<string, Spoken>>;
  readonly within: Readonly<Record<string, ReadonlyArray<string>>>;
  readonly floors: Readonly<Record<string, number>>;
  readonly loggedWords: LoggedWords;
  readonly passages: () => Passages;
}

export interface ThreadMarkupReading {
  readonly structure: ThreadStructure;
  readonly spoken: Readonly<Record<string, Spoken>>;
  readonly threadByName: Readonly<Record<string, string>>;
  readonly threadByWidget: Readonly<Record<string, string>>;
  readonly projection: StateProjection;
  readonly byId: Readonly<Record<string, LfElementRecord>>;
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
  readonly ts: unknown;
  readonly revision: unknown;
  readonly seq: number;
  readonly agent: string | null;
  readonly session: unknown;
  readonly disposition: "effective" | "outranked" | "settled";
}

export const canonicalReports = (
  projection: StateProjection | null,
): Array<CanonicalReport> => {
  if (projection === null) return [];
  const unsettled = new Set<string>();
  for (const entries of projection.reports.values()) {
    for (const entry of entries) {
      unsettled.add(String(entry.event["id"]));
    }
  }
  const effective = new Set<string>();
  for (const entry of projection.desired.values()) {
    if (entry.event["kind"] === "report") {
      effective.add(String(entry.event["id"]));
    }
  }
  const reports: Array<CanonicalReport> = [];
  for (const { event } of projection.classified.values()) {
    if (event["kind"] !== "report") continue;
    const id = String(event["id"]);
    const detail = event["detail"] as Readonly<Record<string, unknown>>;
    reports.push({
      id,
      target: { kind: "widget", id: String(event["widget"]) },
      source: "report",
      verb: String(event["verb"]),
      detail,
      text: detail["text"] ?? null,
      ts: event["ts"],
      revision: event["revision"],
      seq: event.seq,
      agent: agentName(event),
      session: event["session"] ?? null,
      disposition: effective.has(id)
        ? "effective"
        : unsettled.has(id)
          ? "outranked"
          : "settled",
    });
  }
  return reports.sort((a, b) => a.seq - b.seq);
};

export const stateProjection = (
  events: ReadonlyArray<EventRecord>,
  byId: Readonly<Record<string, LfElementRecord>>,
  spoken: Readonly<Record<string, Spoken>>,
  registry: RegistryObject,
  upto: number | null,
): StateProjection => {
  const settled = reportSettlements(events, upto);
  const writers = verbWriters();
  const reports = new Map<string, Array<ProjectedEntry>>();
  const settlementVersions = new Map<string, number>();
  const classified = new Map<string, ProjectedEntry>();
  const inForce = new InForce(enclosingOf(spoken));
  const definitions = new Map<string, readonly [VerbSpec, RegistryObject] | null>();
  const ranks: Record<string, string> = {};

  for (const event of events) {
    const rev = Predicate.isNumber(event["revision"]) ? event["revision"] : 0;
    if (upto !== null && rev > upto) continue;

    if (
      Predicate.isObject(event["replaced"]) &&
      Predicate.isObject(event["replaced"]["ranks"])
    ) {
      for (const [moveId, rank] of Object.entries(
        event["replaced"]["ranks"] as Readonly<Record<string, unknown>>,
      )) {
        if (Predicate.isString(rank)) {
          ranks[moveId] = rank;
        }
      }
    }

    const kind = String(event["kind"]);
    if (!Object.hasOwn(writers, kind)) {
      inForce.step(event);
      continue;
    }

    const widget = String(event["widget"]);
    const rec = byId[widget];
    if (rec === undefined) continue;

    const verbKey = `${widget}\0${kind}\0${String(event["verb"])}`;
    let definition = definitions.get(verbKey);
    if (definition === undefined) {
      const regEntry = registry[rec.tag];
      const spec = Predicate.isObject(regEntry)
        ? eventSpec(regEntry as RegistryObject, event)
        : null;
      definition =
        spec === null
          ? null
          : [
              spec,
              stateDefinition(
                rec.tag,
                regEntry as RegistryObject,
                spec as unknown as RegistryObject,
                { attrs: rec.attrs, registry },
              ),
            ];
      definitions.set(verbKey, definition);
    }
    if (definition === null) continue;

    const [spec, current] = definition;
    const meaning = event["meaning"] as Readonly<Record<string, unknown>>;
    const recordedState = meaning["state"];
    if (!sameStateOperation(recordedState, current)) continue;
    const recordedDetail = Predicate.isObject(recordedState)
      ? recordedState["detail"]
      : undefined;
    if (
      !sameStateDefinition(recordedDetail, current["detail"]) &&
      schemaError(current["detail"] as JsonSchema, event["detail"]) !== null
    ) {
      continue;
    }

    const coordinate = eventCoordinate(event);
    const key = coordinateKey(coordinate);
    const entry: ProjectedEntry = { coordinate, event, spec };
    const id = String(event["id"]);
    classified.set(id, entry);

    if (kind === "action") {
      inForce.step(event);
    } else if (Object.hasOwn(settled, id)) {
      const settledAt = settled[id]!;
      settlementVersions.set(
        key,
        Math.max(settlementVersions.get(key) ?? 0, settledAt),
      );
    } else {
      let list = reports.get(key);
      if (list === undefined) {
        list = [];
        reports.set(key, list);
      }
      list.push(entry);
    }
  }

  const actions = new Map<string, ProjectedEntry>();
  for (const [key, { coordinate, event: winner }] of inForce.winners()) {
    const cls = classified.get(String(winner["id"]));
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
    inForce: inForce.standing(),
    ranks,
  });
};

export const threadMarkupReading = (
  events: ReadonlyArray<EventRecord>,
  registry: RegistryObject,
  structure: ThreadStructure,
): ThreadMarkupReading => {
  const byName = threadNames(events);
  const spoken: Record<string, Spoken> = {};
  for (const fragment of structure.fragments.values()) {
    Object.assign(spoken, createSourceReading(fragment, registry).spoken);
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
        return byWidget[subject.id] ?? null;
      }
      return null;
    },
  };
};

export const projectedActionHolders = (
  projection: StateProjection,
  byId: Readonly<Record<string, LfElementRecord>>,
  registry: RegistryObject,
): Record<string, LfElementRecord> => {
  const holders: Record<string, LfElementRecord> = {};
  for (const [unit, unitRec] of Object.entries(byId)) {
    const entries = projection.desiredByUnit.get(unit);
    if (entries === undefined) continue;
    for (const { event, spec } of entries) {
      if (spec.record?.kind !== "position") continue;
      const detail = event["detail"] as Readonly<Record<string, unknown>>;
      const target = byId[String(detail["value"])];
      if (target === undefined) continue;
      const holder = Object.hasOwn(registry, target.tag) ? target : target.holder;
      const unitEntry = registry[unitRec.tag];
      const permitted =
        Predicate.isObject(unitEntry) && Array.isArray(unitEntry["owners"])
          ? (unitEntry["owners"] as ReadonlyArray<string>)
          : [];
      if (holder !== null && permitted.includes(holder.tag)) {
        holders[unit] = holder;
      }
    }
  }
  return holders;
};

export const recordedOwner = (
  unit: string,
  record: Readonly<{ readonly kind: string; readonly attr?: string | undefined }>,
  byId: Readonly<Record<string, LfElementRecord>>,
  registry: RegistryObject,
  holders?: Readonly<Record<string, LfElementRecord>>,
): string | null => {
  const overrides = holders ?? {};
  let node: LfElementRecord | null | undefined = byId[unit];
  while (node !== undefined && node !== null) {
    const nodeId: string | undefined = node.attrs.id;
    node = (nodeId !== undefined ? overrides[nodeId] : undefined) ?? node.holder;
    if (node === null || node === undefined) break;
    const entry = registry[node.tag];
    if (Predicate.isObject(entry)) {
      const matches = stateSpecs(entry as RegistryObject).some(
        ([, spec]) =>
          spec.record?.kind === record.kind &&
          (spec.record.attr ?? undefined) === (record.attr ?? undefined),
      );
      if (matches) {
        return node.attrs.id ?? null;
      }
    }
  }
  return null;
};

export const containerOwner = (
  container: string,
  byId: Readonly<Record<string, LfElementRecord>>,
  registry: RegistryObject,
  holders?: Readonly<Record<string, LfElementRecord>>,
): string | null => {
  const node = byId[container];
  if (node !== undefined) {
    const entry = registry[node.tag];
    if (
      Predicate.isObject(entry) &&
      stateSpecs(entry as RegistryObject).some(
        ([, spec]) => spec.record?.kind === "position",
      )
    ) {
      return container;
    }
  }
  return recordedOwner(container, { kind: "position" }, byId, registry, holders);
};

export const attributeMarks = (
  byId: Readonly<Record<string, LfElementRecord>>,
  spoken: Readonly<Record<string, Spoken>>,
  registry: RegistryObject,
): Record<string, Record<string, Array<string>>> => {
  const declared = new Set<string>();
  for (const [tag, entry] of Object.entries(registry)) {
    if (tag.startsWith("$") || !Predicate.isObject(entry)) continue;
    for (const [, spec] of stateSpecs(entry as RegistryObject)) {
      if (spec.record?.kind === "attribute" && spec.record.attr !== undefined) {
        declared.add(spec.record.attr);
      }
    }
  }

  const marks: Record<string, Record<string, Array<string>>> = {};
  for (const [oid, orec] of Object.entries(byId)) {
    for (const attr of declared) {
      if (!Object.hasOwn(orec.attrs, attr)) continue;
      const owner = recordedOwner(oid, { kind: "attribute", attr }, byId, registry);
      if (owner === null) continue;
      const within = (spoken[oid] ?? EMPTY_SPOKEN).within;
      if (within.slice(0, -1).includes(owner)) {
        const byOwner = (marks[attr] ??= {});
        (byOwner[owner] ??= []).push(oid);
      }
    }
  }
  for (const owners of Object.values(marks)) {
    for (const ids of Object.values(owners)) {
      ids.sort();
    }
  }
  return marks;
};

export const markupValue = (
  unit: string,
  spec: VerbSpec,
  byId: Readonly<Record<string, LfElementRecord>>,
  marks: Readonly<Record<string, Readonly<Record<string, ReadonlyArray<string>>>>>,
): unknown => {
  const record = spec.record;
  if (record === undefined) return NO_RECORD;
  if (record.kind === "position") {
    throw new Error("a position is read against the whole fold: foldedPositions");
  }
  if (record.kind === "attribute") {
    return [...(marks[record.attr!]?.[unit] ?? [])];
  }
  const rec = byId[unit];
  if (record.kind === "value") {
    return rec !== undefined && record.attr !== undefined
      ? (rec.attrs[record.attr] ?? null)
      : null;
  }
  return rec !== undefined ? rec.body : "";
};

export class AuthoredOrders {
  private readonly orders = new Map<string, Record<string, Array<string>>>();

  constructor(
    byId: Readonly<Record<string, LfElementRecord>>,
    registry: RegistryObject,
  ) {
    const withinTags = new Set<string>();
    for (const [tag, entry] of Object.entries(registry)) {
      if (tag.startsWith("$") || !Predicate.isObject(entry)) continue;
      for (const [, spec] of stateSpecs(entry as RegistryObject)) {
        if (spec.record?.kind === "position" && spec.record.within !== undefined) {
          withinTags.add(spec.record.within);
        }
      }
    }

    const containers = new Map<string, readonly [LfElementRecord, string]>();
    for (const [cid, rec] of Object.entries(byId)) {
      if (!withinTags.has(rec.tag)) continue;
      const owner = containerOwner(cid, byId, registry);
      if (owner !== null) {
        containers.set(cid, [rec, owner]);
      }
    }

    for (const [cid, [rec, owner]] of containers) {
      const key = `${owner}\0${rec.tag}`;
      let map = this.orders.get(key);
      if (map === undefined) {
        map = {};
        this.orders.set(key, map);
      }
      map[cid] = [];
    }

    for (const [uid, rec] of Object.entries(byId)) {
      const holder = rec.holder;
      const holderId = holder?.attrs.id;
      const held = holderId !== undefined ? containers.get(holderId) : undefined;
      if (held !== undefined && held[0] === holder && holderId !== undefined) {
        this.orders.get(`${held[1]}\0${holder.tag}`)![holderId]!.push(uid);
      }
    }
  }

  static read(reading: SourceReading): AuthoredOrders {
    return new AuthoredOrders(reading.document.byId, reading.registry);
  }

  of(
    owner: string,
    record: Readonly<{ readonly within?: string | undefined }>,
  ): Readonly<Record<string, ReadonlyArray<string>>> {
    return this.orders.get(`${owner}\0${record.within ?? ""}`) ?? {};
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
): Record<string, string> => {
  const projection = previous.projection;
  const thenOrders = AuthoredOrders.read(previous.reading);
  const nowOrders = AuthoredOrders.read(current);

  const placed = new Map<string, Set<string>>();
  for (const { coordinate, event, spec } of projection.actions.values()) {
    const [owner, unit, verb] = coordinate;
    if (spec.record?.kind !== "position") continue;
    const dest = String(
      (event["detail"] as Readonly<Record<string, unknown>>)["value"],
    );
    if (Object.hasOwn(thenOrders.of(owner, spec.record), dest)) {
      const key = `${owner}\0${verb}`;
      let set = placed.get(key);
      if (set === undefined) {
        set = new Set();
        placed.set(key, set);
      }
      set.add(unit);
    }
  }

  const standing = new Map<
    string,
    {
      readonly owner: string;
      readonly verb: string;
      readonly record: RecordSpec;
      readonly into: Map<string, Array<EventRecord>>;
    }
  >();
  for (const identity of Object.keys(projection.inForce)) {
    const cls = projection.classified.get(identity);
    if (cls === undefined || cls.spec.record?.kind !== "position") continue;
    const event = cls.event;
    const owner = String(event["widget"]);
    const verb = String(event["verb"]);
    const key = `${owner}\0${verb}`;
    let group = standing.get(key);
    if (group === undefined) {
      group = { owner, verb, record: cls.spec.record, into: new Map() };
      standing.set(key, group);
    }
    const dest = String(
      (event["detail"] as Readonly<Record<string, unknown>>)["value"],
    );
    let list = group.into.get(dest);
    if (list === undefined) {
      list = [];
      group.into.set(dest, list);
    }
    list.push(event);
  }

  const ranks: Record<string, string> = {};
  for (const [key, { owner, record, into }] of standing) {
    const before = thenOrders.of(owner, record);
    const after = nowOrders.of(owner, record);
    const moved = placed.get(key) ?? new Set<string>();

    for (const [container, events] of into) {
      const units = after[container];
      if (units === undefined) continue;
      const beforeUnits = before[container] ?? units;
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
        if (kept.has(unit)) {
          anchors.push([authoredRank(i), unit]);
        }
      }
      const sortedMoves = events
        .map((event) => {
          const id = String(event["id"]);
          const detail = event["detail"] as Readonly<Record<string, unknown>>;
          const meaning = event["meaning"] as Readonly<Record<string, unknown>>;
          return {
            rank: projection.ranks[id] ?? String(detail["rank"]),
            unit: String(meaning["unit"]),
            seq: event.seq,
            id,
          };
        })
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
        ranks[move.id] = `${floor}0${authoredRank(count)}`;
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
): Record<string, Array<string>> => {
  const order = orders.of(owner, record);
  const ranks: Record<string, string> = {};
  const where: Record<string, string> = {};
  for (const [container, units] of Object.entries(order)) {
    for (let i = 0; i < units.length; i++) {
      const unit = units[i]!;
      ranks[unit] = authoredRank(i);
      where[unit] = container;
    }
  }
  for (const { coordinate, event } of projection.desiredByOwner.get(owner) ?? []) {
    const [, unit, action] = coordinate;
    if (action !== verb) continue;
    const detail = event["detail"] as Readonly<Record<string, unknown>>;
    const destination = String(detail["value"]);
    if (!Object.hasOwn(order, destination) || !Object.hasOwn(ranks, unit)) continue;
    where[unit] = destination;
    ranks[unit] = projection.ranks[String(event["id"])] ?? String(detail["rank"]);
  }
  const placed: Record<string, Array<string>> = {};
  for (const container of Object.keys(order)) {
    placed[container] = [];
  }
  for (const [unit, container] of Object.entries(where)) {
    placed[container]!.push(unit);
  }
  const cmp = byRank(ranks);
  for (const units of Object.values(placed)) {
    units.sort(cmp);
  }
  return placed;
};

export const foldedValue = (event: EventRecord, spec: VerbSpec): unknown => {
  const record = spec.record;
  if (record === undefined) return NO_RECORD;
  const detail = event["detail"] as Readonly<Record<string, unknown>>;
  const value = detail["value"];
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
  byId: Readonly<Record<string, LfElementRecord>>,
  marks: Readonly<Record<string, Readonly<Record<string, ReadonlyArray<string>>>>>,
  orders: AuthoredOrders,
  projection: StateProjection,
  answered = false,
): readonly [unknown, boolean] => {
  const record = spec.record;
  const ownerActions = projection.actionsByOwner.get(owner);
  const actions: Array<ProjectedEntry> = [];
  if (ownerActions !== undefined) {
    for (const entry of ownerActions.values()) {
      if (entry.coordinate[2] === verb) actions.push(entry);
    }
  }

  let value: unknown;
  if (spec.unit === "widget") {
    const held = ownerActions?.get(coordinateKey([owner, owner, verb]));
    value =
      held !== undefined
        ? record !== undefined
          ? foldedValue(held.event, held.spec)
          : held.event["detail"]
        : markupValue(owner, spec, byId, marks);
  } else if (record?.kind === "position") {
    value = foldedPositions(owner, verb, record, orders, projection);
  } else {
    const sorted = [...actions].sort((a, b) => {
      const ua = a.coordinate[1];
      const ub = b.coordinate[1];
      return ua < ub ? -1 : ua > ub ? 1 : 0;
    });
    const map: Record<string, unknown> = {};
    for (const held of sorted) {
      map[held.coordinate[1]] =
        record !== undefined
          ? foldedValue(held.event, held.spec)
          : held.event["detail"];
    }
    value = map;
  }

  const present =
    value !== NO_RECORD &&
    value !== null &&
    (!isEmptyValue(value) || answered || actions.length > 0);
  return [value !== NO_RECORD ? value : null, present];
};

export const rewrittenBodies = (
  actions: ReadonlyMap<string, ProjectedEntry>,
): Record<string, readonly [string, string]> => {
  const out: Record<string, readonly [string, string]> = {};
  for (const { coordinate, event, spec } of actions.values()) {
    if (spec.record?.kind === "body") {
      const detail = event["detail"] as Readonly<Record<string, unknown>>;
      out[coordinate[1]] = [String(event["verb"]), String(detail["value"])];
    }
  }
  return out;
};

export const retirementOutcomes = (
  actions: ReadonlyMap<string, ProjectedEntry>,
): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const { coordinate, event, spec } of actions.values()) {
    if (decides(spec as unknown as Readonly<Record<string, unknown>>)) {
      const detail = event["detail"] as Readonly<Record<string, unknown>>;
      out[coordinate[0]] = String(detail["outcome"]);
    }
  }
  return out;
};

export interface LoggedWords {
  readonly decided: Record<string, string>;
  readonly rewrites: Record<string, readonly [string, string]>;
}

export const loggedWords = (projection: StateProjection): LoggedWords => ({
  decided: retirementOutcomes(projection.actions),
  rewrites: rewrittenBodies(projection.actions),
});

export const recordMembers = (
  record: Readonly<{ readonly kind: string; readonly attr?: string | undefined }>,
  projection: StateProjection,
  byId: Readonly<Record<string, LfElementRecord>>,
  registry: RegistryObject,
): Record<string, Set<string>> => {
  const holders = projectedActionHolders(projection, byId, registry);
  const members: Record<string, Set<string>> = {};
  for (const oid of Object.keys(byId)) {
    const owner = recordedOwner(oid, record, byId, registry, holders);
    if (owner !== null) {
      (members[owner] ??= new Set()).add(oid);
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
    get floors(): Readonly<Record<string, number>> {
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

// --- Replaced revisions (`src/leaf/log/replaced_revisions.py`) ---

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
  const kept = dataDocumentBindings(current.document, current.registry);
  const prevBindings = dataDocumentBindings(previous.document, previous.registry);
  const droppedBindings: Record<string, string> = {};
  for (const source of Object.keys(prevBindings).sort()) {
    if (!Object.hasOwn(kept, source)) {
      droppedBindings[source] = prevBindings[source]!;
    }
  }
  const droppedAsked = [...previous.reading.asks]
    .filter((id) => !current.asks.has(id))
    .sort();
  const droppedIds = [...previous.document.ids]
    .filter((id) => !current.document.ids.has(id))
    .sort();
  return {
    asked: droppedAsked,
    ids: droppedIds,
    bindings: droppedBindings,
    ranks: translatedRanks(previous, current),
  };
};

export const onceAsked = (
  events: ReadonlyArray<EventRecord>,
  revision: number | null = null,
): Set<string> => {
  const restated = retractions(events, revision);
  const out = new Set<string>();
  for (const event of events) {
    if (
      !Predicate.isObject(event["replaced"]) ||
      !Array.isArray(event["replaced"]["asked"])
    ) {
      continue;
    }
    const rev = Number(event["revision"]);
    if (revision !== null && rev > revision) continue;
    for (const widget of event["replaced"]["asked"]) {
      if (Predicate.isString(widget) && rev > (restated[widget] ?? 0)) {
        out.add(widget);
      }
    }
  }
  return out;
};

export const replacedIds = (events: ReadonlyArray<EventRecord>): Set<string> => {
  const out = new Set<string>();
  for (const event of events) {
    if (
      Predicate.isObject(event["replaced"]) &&
      Array.isArray(event["replaced"]["ids"])
    ) {
      for (const id of event["replaced"]["ids"]) {
        if (Predicate.isString(id)) out.add(id);
      }
    }
  }
  return out;
};

export const replacedBindings = (
  events: ReadonlyArray<EventRecord>,
): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const event of events) {
    if (
      Predicate.isObject(event["replaced"]) &&
      Predicate.isObject(event["replaced"]["bindings"])
    ) {
      for (const [source, contract] of Object.entries(
        event["replaced"]["bindings"] as Readonly<Record<string, unknown>>,
      )) {
        if (Predicate.isString(contract)) out[source] = contract;
      }
    }
  }
  return out;
};
