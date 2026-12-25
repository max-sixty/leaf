/**
 * Incremental state tail diffing and `Leaf-Held-Basis` / `Leaf-Data-Version`
 * elision.
 *
 * Scoped `TailStore` (`Ref` holding an LRU of `REMEMBERED = 16`
 * content-addressed readings per server instance), producing the patch wire
 * shape consumed by `completeState` in `browser/runtime/transport/server-client.js`.
 */
import { Effect, Predicate, Ref } from "effect";

export const REMEMBERED = 16;

const textEncoder = new TextEncoder();

type Part =
  | {
      readonly kind: "scalar";
      readonly value: string | number | boolean | null;
      readonly token: string;
    }
  | { readonly kind: "value"; readonly json: string }
  | {
      readonly kind: "names";
      readonly names: ReadonlyArray<string>;
      readonly json: string;
    }
  | {
      readonly kind: "list";
      readonly digest: string;
      readonly by: "id" | "event";
      readonly names: ReadonlyArray<string>;
      readonly items: ReadonlyArray<string>;
    }
  | {
      readonly kind: "object";
      readonly digest: string;
      readonly children: ReadonlyMap<string, Part>;
    };

export type TailPatchOp =
  | { readonly at: ReadonlyArray<string>; readonly value: unknown }
  | { readonly at: ReadonlyArray<string> }
  | {
      readonly at: ReadonlyArray<string>;
      readonly by: "self" | "id" | "event";
      readonly items?: ReadonlyArray<unknown> | undefined;
      readonly changed?:
        | ReadonlyArray<readonly [string, ReadonlyArray<TailPatchOp>]>
        | undefined;
      readonly dropped?: ReadonlyArray<string> | undefined;
      readonly after?: ReadonlyArray<readonly [string, string | null]> | undefined;
    };

const isScalar = (value: unknown): value is string | number | boolean | null =>
  value === null ||
  typeof value === "string" ||
  typeof value === "number" ||
  typeof value === "boolean";

const scalarToken = (value: string | number | boolean | null): string =>
  typeof value === "number"
    ? Object.is(value, -0)
      ? "s-0"
      : `sn${value}`
    : `s${typeof value}:${JSON.stringify(value)}`;

const partToken = (part: Part): string => {
  switch (part.kind) {
    case "scalar":
      return part.token;
    case "value":
      return `v${part.json}`;
    case "names":
      return `n${part.json}`;
    case "list":
    case "object":
      return part.digest;
  }
};

const samePart = (held: Part, current: Part): boolean =>
  held === current ||
  (held.kind === current.kind && partToken(held) === partToken(current));

const hashParts = (seed: string, chunks: ReadonlyArray<string>): string => {
  const hasher = new Bun.CryptoHasher("blake2b256");
  if (seed.length > 0) hasher.update(textEncoder.encode(seed));
  for (const chunk of chunks) {
    const encoded = textEncoder.encode(chunk);
    hasher.update(textEncoder.encode(`${encoded.byteLength}:`));
    hasher.update(encoded);
  }
  return hasher.digest("hex").slice(0, 32);
};

const namedItems = (
  items: ReadonlyArray<unknown>,
): {
  readonly by: "self" | "id" | "event";
  readonly names: ReadonlyArray<string>;
} | null => {
  if (items.every(Predicate.isString)) {
    const unique = new Set(items);
    return unique.size === items.length ? { by: "self", names: items } : null;
  }
  if (
    items.every(
      (item): item is Readonly<Record<string, unknown>> =>
        Predicate.isObject(item) &&
        !Array.isArray(item) &&
        Object.hasOwn(item, "id") &&
        Predicate.isString(item["id"]),
    )
  ) {
    const names = items.map((item) => item["id"] as string);
    return new Set(names).size === names.length ? { by: "id", names } : null;
  }
  if (
    items.every(
      (item): item is Readonly<Record<string, unknown>> =>
        Predicate.isObject(item) &&
        !Array.isArray(item) &&
        Object.hasOwn(item, "event") &&
        Predicate.isObject(item["event"]) &&
        !Array.isArray(item["event"]) &&
        Object.hasOwn(item["event"], "id") &&
        Predicate.isString(item["event"]["id"]),
    )
  ) {
    const names = items.map(
      (item) => (item["event"] as Readonly<Record<string, unknown>>)["id"] as string,
    );
    return new Set(names).size === names.length ? { by: "event", names } : null;
  }
  return null;
};

const buildObjectPart = (children: ReadonlyMap<string, Part>): Part => {
  const chunks: Array<string> = [];
  for (const [key, child] of children) {
    chunks.push(key, partToken(child));
  }
  return {
    kind: "object",
    digest: hashParts("", chunks),
    children,
  };
};

const toParts = (value: unknown, earlier: Part | undefined): Part => {
  if (Predicate.isObject(value) && !Array.isArray(value)) {
    const sameKind = earlier !== undefined && earlier.kind === "object";
    const earlierChildren = sameKind ? earlier.children : undefined;
    const children = new Map<string, Part>();
    const keys = Object.keys(value);
    let unchanged = sameKind && keys.length === (earlierChildren?.size ?? 0);
    for (const key of keys) {
      const prev = earlierChildren?.get(key);
      const next = toParts(value[key], prev);
      children.set(key, next);
      if (next !== prev) unchanged = false;
    }
    if (unchanged && earlier !== undefined) return earlier;
    return buildObjectPart(children);
  }

  if (isScalar(value)) {
    const part: Part = { kind: "scalar", value, token: scalarToken(value) };
    return earlier !== undefined && samePart(earlier, part) ? earlier : part;
  }

  const named = Array.isArray(value) ? namedItems(value) : null;
  if (named === null) {
    const encoded = JSON.stringify(value);
    if (earlier !== undefined && earlier.kind === "value" && earlier.json === encoded) {
      return earlier;
    }
    return { kind: "value", json: encoded };
  }

  if (named.by === "self") {
    const encoded = JSON.stringify(named.names);
    if (earlier !== undefined && earlier.kind === "names" && earlier.json === encoded) {
      return earlier;
    }
    return { kind: "names", names: named.names, json: encoded };
  }

  const before = new Map<string, string>();
  if (earlier !== undefined && earlier.kind === "list" && earlier.by === named.by) {
    for (let i = 0; i < earlier.names.length; i++) {
      before.set(earlier.names[i]!, earlier.items[i]!);
    }
  }
  const encodedItems: Array<string> = [];
  const rawList = value as ReadonlyArray<unknown>;
  for (let i = 0; i < named.names.length; i++) {
    const name = named.names[i]!;
    const encoded = JSON.stringify(rawList[i]);
    const kept = before.get(name);
    encodedItems.push(kept === encoded ? kept : encoded);
  }

  if (
    earlier !== undefined &&
    earlier.kind === "list" &&
    earlier.by === named.by &&
    earlier.names.length === named.names.length &&
    earlier.names.every(
      (n, i) => n === named.names[i] && earlier.items[i] === encodedItems[i],
    )
  ) {
    return earlier;
  }

  const chunks: Array<string> = [];
  for (let i = 0; i < named.names.length; i++) {
    chunks.push(named.names[i]!, encodedItems[i]!);
  }
  return {
    kind: "list",
    digest: hashParts(named.by, chunks),
    by: named.by,
    names: named.names,
    items: encodedItems,
  };
};

/** Longest increasing subsequence of held positions. */
const stayingNames = (
  names: ReadonlyArray<string>,
  heldAt: ReadonlyMap<string, number>,
): ReadonlySet<string> => {
  const tails: Array<number> = [];
  const before: Array<number | null> = [];
  for (let index = 0; index < names.length; index++) {
    const position = heldAt.get(names[index]!)!;
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (heldAt.get(names[tails[mid]!]!)! < position) low = mid + 1;
      else high = mid;
    }
    before.push(low > 0 ? tails[low - 1]! : null);
    if (low === tails.length) tails.push(index);
    else tails[low] = index;
  }
  const staying = new Set<string>();
  let at: number | null = tails.length > 0 ? tails[tails.length - 1]! : null;
  while (at !== null) {
    staying.add(names[at]!);
    at = before[at]!;
  }
  return staying;
};

const listChange = (
  path: ReadonlyArray<string>,
  by: "self" | "id" | "event",
  heldNames: ReadonlyArray<string>,
  names: ReadonlyArray<string>,
  items: ReadonlyArray<unknown>,
  diffItem: (beforeIdx: number, atIdx: number) => ReadonlyArray<TailPatchOp> | null,
): TailPatchOp | null => {
  const heldAt = new Map<string, number>();
  for (let i = 0; i < heldNames.length; i++) heldAt.set(heldNames[i]!, i);

  const whole: Array<unknown> = [];
  const changed: Array<readonly [string, ReadonlyArray<TailPatchOp>]> = [];
  for (let at = 0; at < names.length; at++) {
    const name = names[at]!;
    const before = heldAt.get(name);
    if (before === undefined) {
      whole.push(items[at]);
    } else {
      const inner = diffItem(before, at);
      if (inner !== null) changed.push([name, inner]);
    }
  }

  const currentSet = new Set(names);
  const dropped = heldNames.filter((name) => !currentSet.has(name));
  const staying = stayingNames(
    names.filter((name) => heldAt.has(name)),
    heldAt,
  );
  const after: Array<readonly [string, string | null]> = [];
  let previous: string | null = null;
  for (const name of names) {
    if (!staying.has(name)) after.push([name, previous]);
    previous = name;
  }

  if (
    whole.length === 0 &&
    changed.length === 0 &&
    dropped.length === 0 &&
    after.length === 0
  ) {
    return null;
  }
  return {
    at: path,
    by,
    ...(whole.length > 0 ? { items: whole } : {}),
    ...(changed.length > 0 ? { changed } : {}),
    ...(dropped.length > 0 ? { dropped } : {}),
    ...(after.length > 0 ? { after } : {}),
  };
};

const diffParts = (
  held: Part,
  current: Part,
  value: unknown,
  path: ReadonlyArray<string>,
  patch: Array<TailPatchOp>,
): void => {
  if (samePart(held, current)) return;
  if (
    held.kind !== current.kind ||
    current.kind === "scalar" ||
    current.kind === "value" ||
    (current.kind === "list" && held.kind === "list" && held.by !== current.by)
  ) {
    patch.push({ at: path, value });
    return;
  }

  if (current.kind === "object" && held.kind === "object") {
    const obj = value as Readonly<Record<string, unknown>>;
    for (const [key, child] of current.children) {
      const prev = held.children.get(key);
      if (prev !== undefined) {
        diffParts(prev, child, obj[key], [...path, key], patch);
      } else {
        patch.push({ at: [...path, key], value: obj[key] });
      }
    }
    for (const key of held.children.keys()) {
      if (!current.children.has(key)) {
        patch.push({ at: [...path, key] });
      }
    }
    return;
  }

  if (current.kind === "names" && held.kind === "names") {
    const change = listChange(
      path,
      "self",
      held.names,
      current.names,
      value as ReadonlyArray<unknown>,
      () => null,
    );
    if (change !== null) patch.push(change);
    return;
  }

  if (current.kind === "list" && held.kind === "list") {
    const rawList = value as ReadonlyArray<unknown>;
    const change = listChange(
      path,
      current.by,
      held.names,
      current.names,
      rawList,
      (beforeIdx, atIdx) => {
        if (held.items[beforeIdx] === current.items[atIdx]) return null;
        const inner: Array<TailPatchOp> = [];
        diffParts(
          toParts(JSON.parse(held.items[beforeIdx]!), undefined),
          toParts(rawList[atIdx], undefined),
          rawList[atIdx],
          [],
          inner,
        );
        return inner;
      },
    );
    if (change !== null) patch.push(change);
  }
};

const comparedReading = (
  reading: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> => {
  const data = reading["data"];
  if (
    !Predicate.isObject(data) ||
    Array.isArray(data) ||
    !Object.hasOwn(data, "sources") ||
    !Predicate.isObject(data["sources"]) ||
    Array.isArray(data["sources"])
  ) {
    return reading;
  }
  const sources: Record<string, unknown> = Object.create(null);
  for (const [name, entry] of Object.entries(data["sources"])) {
    if (
      Predicate.isObject(entry) &&
      !Array.isArray(entry) &&
      Object.hasOwn(entry, "value")
    ) {
      sources[name] = { ...entry, value: entry["revision"] };
    } else {
      sources[name] = entry;
    }
  }
  return { ...reading, data: { ...data, sources } };
};

interface RememberedReading {
  readonly throughSeq: number;
  readonly parts: Part;
}

export interface TailStore {
  /**
   * Name `state` in `browser.basis.key`, remember it in the bounded LRU, and
   * return either a `TailPatchAnswer` when `heldBasis` is still remembered or
   * the whole `state` (eliding `data.sources` when `heldDataVersion` matches).
   */
  readonly formatDelivery: (
    state: Readonly<Record<string, unknown>>,
    options?: {
      readonly heldBasis?: string | undefined;
      readonly heldDataVersion?: string | undefined;
      readonly remember?: boolean | undefined;
    },
  ) => Effect.Effect<Readonly<Record<string, unknown>>>;
}

/** Create one Effect-scoped `TailStore` holding at most `REMEMBERED` readings. */
export const makeTailStore = Effect.fn("tail.makeTailStore")(
  function* (): Effect.fn.Return<TailStore> {
    const readingsRef = yield* Ref.make(new Map<string, RememberedReading>());

    const formatDelivery: TailStore["formatDelivery"] = Effect.fn(
      "TailStore.formatDelivery",
    )(function* (state, options) {
      const heldBasis = options?.heldBasis;
      const heldDataVersion = options?.heldDataVersion;
      const remember = options?.remember !== false;

      let answer: Readonly<Record<string, unknown>> = state;

      if (
        remember &&
        Object.hasOwn(state, "browser") &&
        Predicate.isObject(state["browser"])
      ) {
        const browser = state["browser"];
        if (Object.hasOwn(browser, "basis") && Predicate.isObject(browser["basis"])) {
          const { key: _oldKey, ...basisWithoutKey } = browser["basis"];
          const throughSeq =
            typeof basisWithoutKey["through_seq"] === "number"
              ? basisWithoutKey["through_seq"]
              : 0;
          const { events: rawEvents, ...withoutEvents } = state;
          const patched: Record<string, unknown> = {
            ...withoutEvents,
            browser: { ...browser, basis: basisWithoutKey },
          };

          const snapshot = yield* Ref.get(readingsRef);
          const before = heldBasis !== undefined ? snapshot.get(heldBasis) : undefined;
          let latest: RememberedReading | undefined;
          for (const item of snapshot.values()) latest = item;

          const current = toParts(comparedReading(patched), (before ?? latest)?.parts);
          const key = current.kind === "object" ? current.digest : partToken(current);

          const nextBasis = { ...basisWithoutKey, key };
          const namedState: Record<string, unknown> = {
            ...state,
            browser: { ...browser, basis: nextBasis },
          };

          yield* Ref.update(readingsRef, (map) => {
            const next = new Map(map);
            if (heldBasis !== undefined && next.has(heldBasis)) {
              const kept = next.get(heldBasis)!;
              next.delete(heldBasis);
              next.set(heldBasis, kept);
            }
            next.delete(key);
            next.set(key, { throughSeq, parts: current });
            while (next.size > REMEMBERED) {
              const oldestKey = next.keys().next().value;
              if (oldestKey === undefined) break;
              next.delete(oldestKey);
            }
            return next;
          });

          if (before !== undefined && heldBasis !== undefined) {
            const patch: Array<TailPatchOp> = [];
            diffParts(before.parts, current, patched, [], patch);
            if (patch.length > 0) {
              patch.push({ at: ["browser", "basis", "key"], value: key });
            }
            const events = Array.isArray(rawEvents)
              ? rawEvents.filter(
                  (ev): ev is Readonly<Record<string, unknown>> =>
                    Predicate.isObject(ev) &&
                    typeof ev["seq"] === "number" &&
                    ev["seq"] > before.throughSeq,
                )
              : [];
            answer = {
              since: { key: heldBasis },
              patch,
              events,
            };
          } else {
            answer = namedState;
          }
        }
      }

      if (
        !Object.hasOwn(answer, "since") &&
        heldDataVersion !== undefined &&
        Object.hasOwn(answer, "data") &&
        Predicate.isObject(answer["data"]) &&
        answer["data"]["version"] === heldDataVersion
      ) {
        return { ...answer, data: { version: heldDataVersion } };
      }
      return answer;
    });

    return { formatDelivery };
  },
);
