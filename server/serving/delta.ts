/**
 * What a state answer leaves out for a tab that names what it holds: with
 * `Leaf-State-Key`, everything but the changes since the reading it names
 * (`ServedDelta` in `served-state.ts`, completed by `completeState` in
 * `browser/runtime/transport/server-client.ts`); with `Leaf-Data-Version`, the data
 * sources.
 *
 * Items of a list are matched by name, so an item that joins or moves near the front
 * of a long list sends that item. A diff by position, as Effect's `JsonPatch` makes,
 * sends every item after it too.
 *
 * A reading is remembered as the objects it was served from, so nothing may change a
 * state once it is built: a tab would never be sent the change.
 */
import { Predicate } from "effect";
import { randomBase64Url } from "../platform/util";

export const REMEMBERED = 16;

type Json = Readonly<Record<string, unknown>>;

export type DeltaPatchOp =
  | { readonly at: ReadonlyArray<string>; readonly value: unknown }
  | { readonly at: ReadonlyArray<string> }
  | {
      readonly at: ReadonlyArray<string>;
      readonly by: "self" | "id" | "event";
      readonly items?: ReadonlyArray<unknown> | undefined;
      readonly changed?:
        | ReadonlyArray<readonly [string, ReadonlyArray<DeltaPatchOp>]>
        | undefined;
      readonly dropped?: ReadonlyArray<string> | undefined;
      readonly after?: ReadonlyArray<readonly [string, string | null]> | undefined;
    };

const isJsonObject = (value: unknown): value is Json =>
  Predicate.isObject(value) && !Array.isArray(value);

const NAMES = {
  self: (item: unknown) => item,
  id: (item: unknown) => (isJsonObject(item) ? item["id"] : undefined),
  event: (item: unknown) =>
    isJsonObject(item) && isJsonObject(item["event"]) ? item["event"]["id"] : undefined,
};

/** The items by name, where `by` names each of them and no two alike. */
const itemsNamed = (items: ReadonlyArray<unknown>, by: keyof typeof NAMES) => {
  const named = new Map<string, unknown>();
  for (const item of items) {
    const name = NAMES[by](item);
    if (!Predicate.isString(name) || named.has(name)) return null;
    named.set(name, item);
  }
  return named;
};

const listChange = (
  held: ReadonlyArray<unknown>,
  now: ReadonlyArray<unknown>,
  at: ReadonlyArray<string>,
): ReadonlyArray<DeltaPatchOp> => {
  for (const by of ["self", "id", "event"] as const) {
    const before = itemsNamed(held, by);
    const after = itemsNamed(now, by);
    if (before === null || after === null) continue;
    const names = [...after.keys()];
    const kept = names.filter((name) => before.has(name));
    const dropped = [...before.keys()].filter((name) => !after.has(name));
    const changed = kept.flatMap((name) => {
      // Nearly every item is as it was, and this tells so far sooner than the walk does.
      if (Bun.deepEquals(before.get(name), after.get(name))) return [];
      const patch = changesBetween(before.get(name), after.get(name), []);
      return patch.length > 0 ? [[name, patch] as const] : [];
    });
    // Where the kept items changed order, every item is placed after the one before it.
    const stay = [...before.keys()].filter((name) => after.has(name));
    const reordered = kept.some((name, index) => name !== stay[index]);
    const placed = names.flatMap((name, index) =>
      reordered || !before.has(name) ? [[name, names[index - 1] ?? null] as const] : [],
    );
    if (placed.length + changed.length + dropped.length === 0) return [];
    const items = names.filter((name) => !before.has(name)).map((n) => after.get(n));
    return [
      {
        at,
        by,
        ...(items.length > 0 ? { items } : {}),
        ...(changed.length > 0 ? { changed } : {}),
        ...(dropped.length > 0 ? { dropped } : {}),
        ...(placed.length > 0 ? { after: placed } : {}),
      },
    ];
  }
  return JSON.stringify(held) === JSON.stringify(now) ? [] : [{ at, value: now }];
};

/** What `object` holds of its own at `key`, or undefined, which JSON leaves out. */
const own = (object: Json, key: string): unknown =>
  Object.hasOwn(object, key) ? object[key] : undefined;

/** The changes that make the JSON value `held` into `now`, which stands at `at`. */
const changesBetween = (
  held: unknown,
  now: unknown,
  at: ReadonlyArray<string>,
): ReadonlyArray<DeltaPatchOp> => {
  if (held === now) return [];
  if (Array.isArray(held) && Array.isArray(now)) return listChange(held, now, at);
  if (!isJsonObject(held) || !isJsonObject(now)) return [{ at, value: now }];
  const changes: Array<DeltaPatchOp> = [];
  for (const [key, value] of Object.entries(now)) {
    const before = own(held, key);
    if (value !== undefined && value !== before)
      changes.push(...changesBetween(before, value, [...at, key]));
  }
  for (const key of Object.keys(held))
    if (held[key] !== undefined && own(now, key) === undefined)
      changes.push({ at: [...at, key] });
  return changes;
};

const sourcesOf = (state: Json): Json =>
  isJsonObject(state["data"]) && isJsonObject(state["data"]["sources"])
    ? state["data"]["sources"]
    : {};

/** `state` as readings are kept and compared: without its events, which a tail sends by
 *  `seq`, and with each data source's value, which may be large, as its revision. */
const compared = ({ events: _events, ...state }: Json): Json => {
  const revisions = Object.entries(sourcesOf(state)).map(([name, entry]) => [
    name,
    isJsonObject(entry) && "value" in entry
      ? { ...entry, value: entry["revision"] }
      : entry,
  ]);
  return revisions.length > 0
    ? {
        ...state,
        data: { ...(state["data"] as Json), sources: Object.fromEntries(revisions) },
      }
    : state;
};

/** `op` with the value of a data source in place of the revision it was compared by. */
const withSourceValue = (op: DeltaPatchOp, sources: Json): DeltaPatchOp => {
  const [root, field, name, part] = op.at;
  if (!("value" in op) || root !== "data" || field !== "sources") return op;
  const entry = sources[name!];
  if (part === undefined) return { at: op.at, value: entry };
  return part === "value" && isJsonObject(entry)
    ? { at: op.at, value: entry["value"] }
    : op;
};

export interface DeltaStore {
  /**
   * Name `state` in `browser.basis.key`, remember it, and return the changes since
   * the reading `stateKey` names while that is still among the last `REMEMBERED`,
   * or else the whole `state` (without its sources when `heldDataVersion` matches).
   */
  readonly formatDelivery: (
    state: Json,
    options?: {
      readonly stateKey?: string | undefined;
      readonly heldDataVersion?: string | undefined;
    },
  ) => Json;
}

/** `state` without the data that the tab already holds. */
export const withoutHeldData = (
  state: Json,
  heldDataVersion: string | undefined,
): Json => {
  const data = state["data"];
  return heldDataVersion !== undefined &&
    isJsonObject(data) &&
    data["version"] === heldDataVersion
    ? { ...state, data: { version: heldDataVersion } }
    : state;
};

/** Create one `DeltaStore` holding at most `REMEMBERED` readings. */
export const makeDeltaStore = (): DeltaStore => {
  const readings = new Map<string, { throughSeq: number; reading: Json }>();

  return {
    formatDelivery: (state, options) => {
      const { stateKey, heldDataVersion } = options ?? {};
      const browser = state["browser"];
      let whole = state;
      if (isJsonObject(browser) && isJsonObject(browser["basis"])) {
        const basis = browser["basis"];
        const key = randomBase64Url(16);
        whole = { ...state, browser: { ...browser, basis: { ...basis, key } } };

        const reading = compared(state);
        const held = stateKey !== undefined ? readings.get(stateKey) : undefined;
        if (stateKey !== undefined && held !== undefined) {
          readings.delete(stateKey);
          readings.set(stateKey, held);
        }
        readings.set(key, { throughSeq: Number(basis["through_seq"] ?? 0), reading });
        for (const oldest of readings.keys()) {
          if (readings.size <= REMEMBERED) break;
          readings.delete(oldest);
        }

        if (held !== undefined) {
          const patch = [
            ...changesBetween(held.reading, reading, []),
            { at: ["browser", "basis", "key"], value: key },
          ].map((op) => withSourceValue(op, sourcesOf(state)));
          const events = Array.isArray(state["events"]) ? state["events"] : [];
          return {
            since: { key: stateKey },
            patch,
            events: events.filter((event) => event.seq > held.throughSeq),
          };
        }
      }
      return withoutHeldData(whole, heldDataVersion);
    },
  };
};
