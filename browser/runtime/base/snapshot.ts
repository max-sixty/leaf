/**
 * Immutable values and the comparisons readers make of them.
 *
 * `immutable` freezes a value Leaf hands its readers, Map and Set mutators included, so
 * a reader can hold it without copying. `share` hands back, for a value built again,
 * each part equal to the one held before, for a reader that compares parts by identity;
 * `sameFields` compares two records field by field.
 */

export type Immutable<T> =
  T extends ReadonlyMap<infer K, infer V>
    ? ReadonlyMap<Immutable<K>, Immutable<V>>
    : T extends ReadonlySet<infer V>
      ? ReadonlySet<Immutable<V>>
      : T extends object
        ? { readonly [K in keyof T]: Immutable<T[K]> }
        : T;

// `immutable` takes ownership of the values it freezes; a subtree already secured needs
// no further traversal.
const secured: WeakSet<object> = new WeakSet();
export function immutable<T>(value: T): Immutable<T> {
  if (value !== null && typeof value === "object" && !secured.has(value)) {
    if (value instanceof Map) {
      for (const [key, child] of value) {
        immutable(key);
        immutable(child);
      }
    } else if (value instanceof Set) {
      for (const child of value) immutable(child);
    } else {
      for (const child of Object.values(value)) immutable(child);
    }
    if (value instanceof Map || value instanceof Set) {
      const refuse = () => {
        throw new TypeError("Leaf's state is read-only");
      };
      for (const name of value instanceof Map
        ? ["set", "delete", "clear"]
        : ["add", "delete", "clear"])
        Object.defineProperty(value, name, { value: refuse });
    }
    Object.freeze(value);
    secured.add(value);
  }
  return value as Immutable<T>;
}

const plain = (value: object) => {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

// Give `object` its own data property `key`, defined rather than assigned: a JSON field
// named `__proto__` is an own property, and assigning it would set the object's
// prototype instead.
export const defineOwn = (
  object: Record<string, unknown>,
  key: string,
  value: unknown,
) =>
  Object.defineProperty(object, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });

/** `next`, with every subtree deep-equal to the matching one in `prior` replaced by
 * `prior`'s. Plain objects, arrays, Maps and Sets compare by contents (a Map or Set by
 * its entries in order, an object by its keys in any order); anything else by identity.
 * An array's item that `prior`'s array holds at any index stays as it is, and a record
 * of a list whose records are named is compared with `prior`'s record of its name
 * rather than the one at its index (`pairedByName`). Returns `prior` itself when the
 * two are equal, and `next` itself when nothing in it could be shared, so neither
 * input is copied or mutated needlessly. A record `next` holds in several places comes
 * back as one object in all of them: the result its first place gave. An empty list,
 * map or object is no record, and a constant one, such as a frozen empty list handed
 * to many places, is shared at each place on its own. */
export function share<T>(prior: unknown, next: T): T {
  return sharedIn(prior, next, new Map());
}

/** `share` within one call, where `met` holds what each record of `next` met so far
 * came back as. */
function sharedIn<T>(prior: unknown, next: T, met: Map<object, unknown>): T {
  if (next === null || typeof next !== "object") return next;
  const known = met.get(next);
  if (known !== undefined) return known as T;
  const result =
    Object.is(prior, next) || prior === null || typeof prior !== "object"
      ? next
      : compared(prior, next, met);
  if (!empty(next)) met.set(next, result);
  return result;
}

// Whether a value holds nothing, asked without reading every key of one that holds many.
function empty(value: object) {
  if (Array.isArray(value)) return value.length === 0;
  if (value instanceof Map || value instanceof Set) return value.size === 0;
  if (!plain(value)) return false;
  for (const key in value) if (Object.hasOwn(value, key)) return false;
  return true;
}

/** Whether `a` and `b` are one value, or two objects with the same own fields that
 * hold the very same values (`Object.is`). Unlike `share`, it reads no deeper than the
 * fields, so it costs one comparison a field. */
export const sameFields = (a: object | null, b: object | null) => {
  if (a === b) return true;
  if (a === null || b === null) return false;
  const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
  const keys = Object.keys(x);
  return (
    keys.length === Object.keys(y).length &&
    keys.every((key) => Object.hasOwn(y, key) && Object.is(x[key], y[key]))
  );
};

// The names a list's records go by, by the rule the server's patch protocol names a
// list's items by (src/leaf/serving/served_state/tail.py, `_named`): each record's `id` where
// every record has a string one, else its event's `id` where every record holds an
// event with one, and only where no two records share a name.
const NAMINGS: readonly ((item: any) => unknown)[] = [
  (item) => item?.id,
  (item) => item?.event?.id,
];
// The records of `list` by the name each goes by under `name`, or null where one goes
// by none or two by one.
function byName(list: readonly unknown[], name: (item: unknown) => unknown) {
  const named: Map<unknown, unknown> = new Map();
  for (const item of list) {
    const each = name(item);
    if (typeof each !== "string" || named.has(each)) return null;
    named.set(each, item);
  }
  return named;
}
// Whether two records go by one name.
const sameName = (one: unknown, other: unknown) =>
  NAMINGS.some((name) => {
    const each = name(one);
    return typeof each === "string" && each === name(other);
  });
// The record of `prior` a record of `next` goes by the same name as, where both lists
// name their records by one rule, or null where they don't.
function pairedByName(
  prior: readonly unknown[],
  next: readonly unknown[],
): ((child: unknown) => unknown) | null {
  const name = NAMINGS.find((each) => byName(next, each));
  const before = name && byName(prior, name);
  return name && before ? (child) => before.get(name(child)) : null;
}

/** `share` for two distinct objects. */
function compared<T extends object>(
  prior: object,
  next: T,
  met: Map<object, unknown>,
): T {
  if (Array.isArray(next)) {
    if (!Array.isArray(prior)) return next;
    // An item the prior list holds anywhere is already shared, so a list that gained,
    // lost or reordered items compares each item that moved by identity, not contents.
    // A record is compared with the prior list's record of its name where both lists
    // name their records (`pairedByName`), else with the one at its index: the records
    // after one a list gained or lost, such as an obligation leaving the user's, keep
    // their identity rather than each being compared with its neighbour's and made
    // anew. While every item stands for the prior one at its index, by identity or by
    // name, an item past the prior list's end is one the list gained, with no record to
    // compare it with, so sharing a log grown by an event builds no index of the log.
    let held: Set<unknown> | undefined;
    let pairs: ((child: unknown) => unknown) | null | undefined;
    let moved = false;
    const children = next.map((child, index) => {
      const at = prior[index];
      if (child === at || child === null || typeof child !== "object")
        return sharedIn(at, child, met);
      if (!moved && index >= prior.length) return sharedIn(undefined, child, met);
      if ((held ??= new Set(prior)).has(child)) {
        moved = true;
        return sharedIn(child, child, met);
      }
      if (sameName(child, at)) return sharedIn(at, child, met);
      moved = true;
      if (pairs === undefined) pairs = pairedByName(prior, next);
      return sharedIn(pairs ? pairs(child) : at, child, met);
    });
    if (
      prior.length === next.length &&
      children.every((child, index) => child === prior[index])
    )
      return prior as T;
    return (
      children.every((child, index) => child === next[index]) ? next : children
    ) as T;
  }
  if (next instanceof Map) {
    if (!(prior instanceof Map)) return next;
    const priorKeys = [...prior.keys()];
    const entries = [...next].map(
      ([key, child]) =>
        [
          key,
          sharedIn(prior.has(key) ? prior.get(key) : undefined, child, met),
        ] as const,
    );
    if (
      priorKeys.length === entries.length &&
      entries.every(
        ([key, child], index) => key === priorKeys[index] && child === prior.get(key),
      )
    )
      return prior as T;
    return (
      entries.every(([key, child]) => child === next.get(key)) ? next : new Map(entries)
    ) as T;
  }
  if (next instanceof Set) {
    if (!(prior instanceof Set)) return next;
    const priorMembers = [...prior];
    const members = [...next].map((child, index) =>
      sharedIn(priorMembers[index], child, met),
    );
    if (
      priorMembers.length === members.length &&
      members.every((child, index) => child === priorMembers[index])
    )
      return prior as T;
    return (members.every((child) => next.has(child)) ? next : new Set(members)) as T;
  }
  if (
    !plain(next) ||
    !plain(prior) ||
    Array.isArray(prior) ||
    prior instanceof Map ||
    prior instanceof Set
  )
    return next;
  const before = prior as Record<string, unknown>;
  const after = next as Record<string, unknown>;
  const keys = Object.keys(after);
  const priorValues = keys.map((key) =>
    Object.hasOwn(before, key) ? before[key] : undefined,
  );
  const nextValues = keys.map((key) => after[key]);
  const children = keys.map((key, index) =>
    sharedIn(
      Object.hasOwn(before, key) ? priorValues[index] : undefined,
      nextValues[index],
      met,
    ),
  );
  if (
    keys.length === Object.keys(before).length &&
    keys.every(
      (key, index) =>
        Object.hasOwn(before, key) && children[index] === priorValues[index],
    )
  )
    return prior as T;
  if (keys.every((_, index) => children[index] === nextValues[index])) return next;
  const copy: Record<string, unknown> =
    Object.getPrototypeOf(next) === null ? /* @__PURE__ */ Object.create(null) : {};
  keys.forEach((key, index) => defineOwn(copy, key, children[index]));
  return copy as T;
}
