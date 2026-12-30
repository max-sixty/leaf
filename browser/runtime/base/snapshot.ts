/**
 * One immutable snapshot publication primitive, independent of Leaf's folds.
 *
 * The application owner prepares complete, validated serializable candidates.
 * Publication takes ownership of those values, freezes them, and replaces one private
 * Effect Atom synchronously inside its `AtomRegistry` whenever the candidate differs
 * structurally from the current reading (`Equal.equals`). `Equal.equals` compares Maps and
 * Sets without regard to iteration order, so any order-bearing sequence must live in an
 * array. Producers leave Map/Set values extensible so this owner can secure their mutation
 * methods in place. This module does not derive activity, reconcile receipts, or perform
 * transport and rendering.
 *
 * Each selection is a derived Effect Atom compared structurally (`Atom.withEquality(Equal.equals)`),
 * so a reader subscribed to one part of the reading hears only that part change and keeps
 * the prior frozen value while it holds still. A selection derived from another selection
 * (`select`'s `from`) runs again only when that parent moves.
 */
import { Atom, AtomRegistry, Equal } from "/vendor/effect-ui.js";

export type Immutable<T> =
  T extends ReadonlyMap<infer K, infer V>
    ? ReadonlyMap<Immutable<K>, Immutable<V>>
    : T extends ReadonlySet<infer V>
      ? ReadonlySet<Immutable<V>>
      : T extends object
        ? { readonly [K in keyof T]: Immutable<T[K]> }
        : T;

type ApplicationSnapshot = {
  readonly document: unknown;
  readonly authoritative: unknown;
  readonly unresolved: readonly unknown[];
  readonly effective: unknown;
};

export type SnapshotReading<T> = {
  readonly atom: Atom.Atom<T>;
  subscribe(listener: (value: T) => unknown): () => void;
};

// Publications take ownership of mutable producer values; previously secured
// subtrees retain identity and need no further traversal.
const secured: WeakSet<object> = new WeakSet();
/** `value`, frozen with everything it holds, as a publication freezes its candidate. */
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
        throw new TypeError("Application snapshots are read-only");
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

/** Whether `a` and `b` are one value, or two objects with the same own fields that
 * hold the very same values (`Object.is`). Unlike `Equal.equals`, it reads no deeper
 * than the fields, so it costs one comparison a field. */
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

/** Whether two serializable values hold the same JSON content: another tab's write or a
 *  rebuilt reading arrives as new objects alike in content, their members in the order
 *  the same code gave them, which JSON keeps. */
export const alike = (a: unknown, b: unknown) =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

export function createApplicationPublisher<S extends ApplicationSnapshot>(
  initial: S,
  {
    registry = AtomRegistry.make(),
  }: { registry?: AtomRegistry.AtomRegistry | undefined } = {},
) {
  const rootAtom = Atom.make<Immutable<S>>(immutable(initial)).pipe(Atom.keepAlive);
  return Object.freeze({
    atom: rootAtom as Atom.Atom<Immutable<S>>,
    // The root without subscribing, for the owner computing what it publishes next and
    // for a reading made once.
    peek: (): Immutable<S> => registry.get(rootAtom),
    publish(candidate: S): Immutable<S> {
      const prior = registry.get(rootAtom);
      const next = immutable(candidate);
      if (Equal.equals(prior, next)) return prior;
      Atom.batch(() => registry.set(rootAtom, next));
      return registry.get(rootAtom);
    },
    /** A selection of the root, or of `from`, another selection, which it then reads in
     * the root's place, so it is derived again only when that one moves rather than on
     * every publication. */
    select<T, F = Immutable<S>>(
      derive: (snapshot: F) => T,
      from?: SnapshotReading<F>,
    ): SnapshotReading<Immutable<T>> {
      const selectedAtom: Atom.Atom<Immutable<T>> = Atom.make((get) =>
        immutable(derive(from ? get(from.atom) : (get(rootAtom) as F))),
      ).pipe(Atom.withEquality(Equal.equals));
      return Object.freeze({
        atom: selectedAtom,
        subscribe: (listener: (value: Immutable<T>) => void) =>
          registry.subscribe(selectedAtom, listener, { immediate: true }),
      });
    },
  });
}
