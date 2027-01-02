/* Pure projection folding.

   Callers normalize server records and pending browser values at their boundaries.
   This module combines those values without consulting the DOM, registry, runtime
   state, or delivery state. Authored snapshots have the same shape captured by
   records/projection/authored.js: a map from widget id to `{state, specs}`. */

import { givesAnswer } from "../../shared/question.js";
import { byRank } from "../../lib/rank.js";
import type {
  ActionSpec,
  AuthoredMap,
  AuthoredWidget,
  PositionValue,
  Projection,
  ProjectionEntry,
  ProjectionInput,
} from "../../../types/domain.js";

// A state coordinate, `[owner, unit, verb]`, as the key the folds index it by. The
// server sends the tuple (server/records/projection.ts); the browser keys it here.
export const stateCoordinate = (owner: string, unit: string, verb: string) =>
  JSON.stringify([owner, unit, verb]);

// Whether one value says the same as another: values are JSON, and an
// attribute record's is a sorted list.
const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const compareProjected = (a: ProjectionEntry, b: ProjectionEntry) => {
  const aLogged = Number.isInteger(a.e.seq);
  const bLogged = Number.isInteger(b.e.seq);
  if (aLogged && bLogged) return (a.e.seq ?? 0) - (b.e.seq ?? 0);
  if (aLogged) return -1;
  if (bLogged) return 1;
  return (a.localOrder ?? 0) - (b.localOrder ?? 0);
};

/* Fold normalized durable entries and pending local gestures into the canonical
   projection views. Each entry carries `coordinate`, `e`, `unit`, `spec`, and `value`;
   it may also carry `invalidated`, `rank`, `inForce` or `scope`. Pending
   entries are already filtered for rejection and authoritative receipts by their
   delivery owner. An entry `undone` names leaves the same coordinate fold,
   revealing the newest surviving local action, the newest durable action the server
   says is in force (`inForce`), or authored state in that order. */
export function foldProjection({
  entries = [],
  pendingEntries = [],
  undone = new Map(),
}: ProjectionInput = {}): Projection {
  const classified: Map<string, ProjectionEntry> = new Map();
  const desired: Map<string, ProjectionEntry> = new Map();
  const pendingWithdrawals: Map<string, ProjectionEntry> = new Map();

  for (const entry of entries) {
    classified.set(entry.e.id, entry);
    if (entry.inForce) {
      const prev = desired.get(entry.coordinate);
      if (!prev || compareProjected(prev, entry) <= 0)
        desired.set(entry.coordinate, entry);
    }
  }

  const recompute = (coordinate: string) => {
    const local = pendingEntries
      .filter((entry) => entry.coordinate === coordinate && !undone.has(entry.e.id))
      .at(-1);
    const durable = [...classified.values()]
      .filter(
        (entry) =>
          entry.inForce && entry.coordinate === coordinate && !undone.has(entry.e.id),
      )
      .sort(compareProjected)
      .at(-1);
    const action = local ?? durable;
    if (action) desired.set(coordinate, action);
    else desired.delete(coordinate);
  };

  for (const entry of undone.size ? [...entries, ...pendingEntries] : [])
    if (undone.has(entry.e.id)) pendingWithdrawals.set(entry.e.id, entry);
  for (const { coordinate } of [...pendingEntries, ...pendingWithdrawals.values()])
    recompute(coordinate);

  return { classified, desired, pendingWithdrawals };
}

const authoredValue = (
  authoredSnapshots: AuthoredMap,
  { unit, e: { widget: owner, verb } }: ProjectionEntry,
) => {
  const authored = authoredSnapshots.get(owner);
  if (!authored) return undefined;
  const spec = authored.specs.get(verb);
  const state = authored.state[verb];
  if (!spec || !state) throw new Error(`Missing authored state for ${owner}/${verb}`);
  const record = spec.record;
  const value = state.value;
  if (record?.kind === "position" && "units" in state)
    return (
      Object.keys(state.value).find((container) =>
        state.value[container]?.includes(unit),
      ) ?? null
    );
  return value;
};

// Derive the durable provenance attached to each unit in force from the same values
// that render widget state. One unit has at most one reading for each origin.
export function projectionOrigins(
  authoredSnapshots: AuthoredMap,
  projection: Projection,
) {
  const origins: Map<string, { origin: "invalidated" | "user"; unit: string }> =
    new Map();
  const add = (origin: "invalidated" | "user", unit: string) => {
    const key = `${origin}:${unit}`;
    if (!origins.has(key)) origins.set(key, { origin, unit });
  };

  for (const entry of projection.classified.values())
    for (const unit of entry.invalidated ?? []) add("invalidated", unit);

  for (const entry of projection.desired.values()) {
    const { unit, spec, value } = entry;
    const overridesSource = spec.record
      ? !sameValue(value, authoredValue(authoredSnapshots, entry))
      : true;
    if (!overridesSource) continue;
    add("user", unit);
  }
  return [...origins.values()];
}

type AuthoredValue = Exclude<
  AuthoredWidget["state"][string],
  { units: Record<string, unknown> }
>;

export type FoldedWidget = {
  state: AuthoredWidget["state"];
  entries: ProjectionEntry[];
  specs: ReadonlyMap<string, ActionSpec>;
};

// Compose complete verb values in memory. A position record places its unit at its
// rank, a coordinate of that unit's own (lib/rank.js): the one the server translated it
// to (`rank`) or else the one it names, so each container lists its units by rank once
// every placement in force is in. `foldedPositions` in
// server/records/projection.ts is the server's reading of the same rule.
export function foldWidgetStates(
  authoredSnapshots: AuthoredMap,
  projection: Projection,
) {
  const inForce = entriesInForce(projection);
  // What each widget's picks named that the page no longer holds, by its name then.
  const removed: Map<string, Record<string, string>> = new Map();
  for (const { e, spec } of projection.classified.values())
    if (spec.record?.kind === "attribute" && e.detail?.["removed"])
      removed.set(e.widget, {
        ...removed.get(e.widget),
        ...Object(e.detail["removed"]),
      });
  const states: Map<string, FoldedWidget> = new Map();
  for (const [id, authored] of authoredSnapshots)
    states.set(id, foldWidget(authored, inForce.get(id) ?? [], removed.get(id) ?? {}));
  return states;
}

// The entries in force on each widget, in the order the projection ranks them.
function entriesInForce(projection: Projection) {
  const inForce: Map<string, ProjectionEntry[]> = new Map();
  for (const entry of [...projection.desired.values()].sort(compareProjected)) {
    const entries = inForce.get(entry.e.widget);
    if (entries) entries.push(entry);
    else inForce.set(entry.e.widget, [entry]);
  }
  return inForce;
}

// Takes what the page no longer holds out of a pick and into `removed`. The server has
// done so for an act it has logged (`withRemoved` in server/records/threads.ts), while a
// gesture on its way there lists it beside the rest.
function setApart(pick: AuthoredValue, names: Readonly<Record<string, string>>) {
  const { removed, ...detail } = pick.detail as { removed?: Record<string, string> };
  const listed = pick.value as readonly string[];
  const gone = {
    ...removed,
    ...Object.fromEntries(
      listed.flatMap((id) => (names[id] === undefined ? [] : [[id, names[id]]])),
    ),
  };
  pick.value = listed.filter((id) => gone[id] === undefined);
  pick.detail = { ...detail, value: pick.value };
  if (Object.keys(gone).length) pick.removed = gone;
}

// One widget's state: its authored state with each entry in force on it applied, in
// the order the projection ranks them.
function foldWidget(
  authored: AuthoredMap extends ReadonlyMap<string, infer W> ? W : never,
  entries: readonly ProjectionEntry[],
  names: Readonly<Record<string, string>>,
): FoldedWidget {
  if (!entries.length)
    return {
      state: authored.state as AuthoredWidget["state"],
      entries: [],
      specs: authored.specs,
    };
  // structuredClone creates a mutable owned graph. Its library type preserves the
  // source's readonly modifiers, so remove them only at this native-copy boundary.
  const state = structuredClone(authored.state) as AuthoredWidget["state"];
  const place = (
    { value: containers, ranks }: PositionValue,
    unit: string,
    detail: Record<string, unknown>,
  ) => {
    const { value, rank } = detail as { value: string; rank: string };
    const destination = containers[value];
    // A later revision may remove a moved unit or its destination.
    if (!destination || !Object.values(containers).some((ids) => ids.includes(unit)))
      return;
    for (const ids of Object.values(containers)) {
      const index = ids.indexOf(unit);
      if (index >= 0) ids.splice(index, 1);
    }
    destination.push(unit);
    ranks[unit] = rank;
  };
  for (const entry of entries) {
    const { spec, e, unit } = entry;
    const record = spec.record;
    // A record stands at the entry's value, which a revision that rewrote a member of
    // the set it records narrows (`InForce` in server/records/threads.ts), so the
    // event's own detail is the gesture as the user made it.
    const current: AuthoredValue = {
      action: e.verb,
      value: record ? structuredClone(entry.value) : e.verb,
      detail: structuredClone(e.detail),
    };
    if (record?.kind === "attribute" && Array.isArray(current.value))
      setApart(current, names);
    else if (record) current.detail = { ...current.detail, value: current.value };
    const target = state[e.verb];
    if (target && "units" in target) {
      target.units[unit] = current;
      if ("ranks" in target)
        place(target, unit, { ...e.detail, rank: entry.rank ?? e.detail["rank"] });
    } else {
      if (spec.unit !== "widget")
        throw new Error(`Missing authored units for ${e.widget}/${e.verb}`);
      state[e.verb] = current;
    }
  }
  for (const position of Object.values(state))
    if ("ranks" in position)
      for (const ids of Object.values(position.value)) ids.sort(byRank(position.ranks));
  return { state, entries: [...entries], specs: authored.specs };
}

/** Whether `entry`, the act in force on the verb that answers its widget's question,
 *  answers it. The log says so of an act it holds (`meaning.answer`), which a revision
 *  that asks again takes away, and a gesture on its way there by what it gives. */
export const answers = ({ e }: Pick<ProjectionEntry, "e">) =>
  "answer" in e.meaning || (!Number.isInteger(e.seq) && givesAnswer(e.detail));
